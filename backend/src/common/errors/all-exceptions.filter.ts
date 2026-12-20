import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Logger, Optional } from "@nestjs/common";
import { ThrottlerException } from "@nestjs/throttler";
import type { Request, Response } from "express";
import { readFetchMetadata, SecurityDefenseService } from "../../auth/security-defense.service";
import { NotificationsService } from "../../notifications/notifications.service";
import { RateLimitException } from "../throttler/rate-limit.policy";
import { AppException, ValidationException } from "./app.exception";

const INTERNAL_ERROR_MESSAGE = "Không xử lý được yêu cầu. Vui lòng thử lại.";
const DB_UNAVAILABLE_MESSAGE =
  "Kết nối máy chủ dữ liệu tạm thời gián đoạn. Vui lòng thử lại sau giây lát.";

const TRANSIENT_DB_CODES = new Set([
  "08000",
  "08001",
  "08003",
  "08004",
  "08006",
  "53300",
  "57P01",
  "57P02",
  "57P03",
  "ECONNREFUSED",
  "ECONNRESET",
  "ETIMEDOUT",
  "EPIPE",
  "ENETUNREACH",
  "EHOSTUNREACH",
  "EAI_AGAIN",
  "ENOTFOUND",
]);

const TRANSIENT_DB_MSG_RE =
  /Connection terminated due to connection timeout|timeout exceeded when trying to connect|Connection terminated unexpectedly|Client has encountered a connection error and is not queryable|EMAXCONNSESSION|max clients reached/i;

function isTransientDatabaseConnectivityError(exception: unknown): boolean {
  if (!exception || typeof exception !== "object") return false;
  const code = (exception as { code?: unknown }).code;
  if (typeof code === "string" && TRANSIENT_DB_CODES.has(code)) {
    return true;
  }
  const msg = exception instanceof Error ? exception.message : "";
  return Boolean(msg && TRANSIENT_DB_MSG_RE.test(msg));
}

const PG_MESSAGES: Record<string, { status: number; message: string }> = {
  "23505": { status: 409, message: "Dữ liệu đã tồn tại (trùng giá trị duy nhất)." },
  "23503": { status: 409, message: "Bản ghi liên quan không tồn tại hoặc đang được sử dụng." },
  "23514": { status: 400, message: "Dữ liệu vi phạm ràng buộc của hệ thống." },
  "23502": { status: 400, message: "Thiếu dữ liệu bắt buộc." },
  "22P02": { status: 400, message: "Giá trị không đúng định dạng." },
  "22007": { status: 400, message: "Ngày giờ không hợp lệ." },
  "22008": { status: 400, message: "Ngày giờ nằm ngoài phạm vi hợp lệ." },
  "22003": { status: 400, message: "Giá trị số nằm ngoài phạm vi cho phép." },
  "22001": { status: 400, message: "Chuỗi dữ liệu vượt quá độ dài cho phép." },
  "22021": { status: 400, message: "Chuỗi ký tự chứa mã hóa không hợp lệ." },
  "54000": { status: 400, message: "Dữ liệu vượt quá giới hạn xử lý của truy vấn." },
};

const STATUS_CODES: Record<number, string> = {
  400: "BAD_REQUEST",
  401: "UNAUTHORIZED",
  403: "FORBIDDEN",
  404: "NOT_FOUND",
  405: "METHOD_NOT_ALLOWED",
  413: "PAYLOAD_TOO_LARGE",
  429: "RATE_LIMITED",
};

interface ErrorBody {
  error: string;
  code?: string;
  details?: unknown;
  retryAfterSeconds?: number;
  blockedUntil?: string;
  strike?: number;
  maxStrikes?: number;
  existingStatus?: string;
  requestCode?: string;
  expiresAt?: string | null;
}

/** Chuẩn hóa mọi lỗi về dạng `{ error, code, details? }` mà frontend đang dùng. */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger("Exceptions");
  private recentInternalErrors: number[] = [];
  private lastInternalAlertAt = 0;

  constructor(
    @Optional() private readonly notifications?: NotificationsService,
    @Optional() private readonly defense?: SecurityDefenseService,
  ) { }

  async catch(exception: unknown, host: ArgumentsHost): Promise<void> {
    const http = host.switchToHttp();
    const response = http.getResponse<Response>();
    if (response.headersSent) {
      if (!response.writableEnded) response.end();
      return;
    }

    if (
      this.defense &&
      exception instanceof HttpException &&
      !(exception instanceof AppException) &&
      exception.getStatus() === 404
    ) {
      const request = http.getRequest<Request>();
      const hasSession = this.defense.hasAuthenticSession(
        request?.cookies as Record<string, unknown> | undefined,
      );
      if (!hasSession) {
        const rawUrl = request?.originalUrl || request?.url || "/";
        const probe = await this.defense.recordReconProbe({
          ip: request?.ip,
          userAgent: typeof request?.get === "function" ? request.get("user-agent") : undefined,
          path: rawUrl,
          ...readFetchMetadata(request?.headers),
        });
        if (probe.lockedDown) {
          response.setHeader("Cache-Control", "no-store");
          response.setHeader("Retry-After", String(probe.retryAfterSec));
          response.status(429).json({
            error:
              "Thiết bị tạm thời bị khóa truy cập 15 phút do phát hiện hành vi dò quét đường dẫn hệ thống trái phép.",
            code: "SECURITY_QUARANTINED",
          });
          return;
        }
      }
    }

    const { status, body } = this.toResponse(exception);
    if (status >= 500 && status !== 503) {
      this.recordInternalError();
    }
    if ((status === 429 || status === 503) && body.retryAfterSeconds && !response.getHeader("Retry-After")) {
      response.setHeader("Retry-After", String(body.retryAfterSeconds));
    }
    response.status(status).json(body);
  }

  private recordInternalError(): void {
    if (!this.notifications) return;
    const now = Date.now();
    this.recentInternalErrors = this.recentInternalErrors.filter((ts) => now - ts <= 120_000);
    this.recentInternalErrors.push(now);
    if (this.recentInternalErrors.length >= 3 && now - this.lastInternalAlertAt >= 30 * 60_000) {
      this.lastInternalAlertAt = now;
      this.recentInternalErrors = [];
      void this.notifications.notifyRoles(["admin", "htx_head", "support_specialist"], {
        kind: "system",
        title: "[KHẨN] Phát hiện sự cố lỗi máy chủ nội bộ (500)",
        body: "Hệ thống vừa ghi nhận nhiều lỗi xử lý 500 liên tiếp. Vui lòng kiểm tra trạng thái dịch vụ trong Quản trị hệ thống.",
        link: "/admin?section=system",
      });
    }
  }

  private toResponse(exception: unknown): { status: number; body: ErrorBody } {
    if (exception instanceof ValidationException) {
      return {
        status: 400,
        body: { error: exception.message, code: exception.code, details: exception.details },
      };
    }
    // Lỗi máy chủ (>= 500) dù được ném dưới dạng HttpException cũng không trả nguyên văn thông điệp gốc
    // (có thể chứa chi tiết nội bộ như tên bảng, đường dẫn, cấu hình); chỉ ghi log phía máy chủ.
    if (exception instanceof HttpException && exception.getStatus() >= 500) {
      this.logger.error(exception.stack ?? exception.message);
      return { status: exception.getStatus(), body: { error: INTERNAL_ERROR_MESSAGE, code: "INTERNAL" } };
    }
    if (exception instanceof AppException) {
      return {
        status: exception.getStatus(),
        body: {
          error: exception.message,
          code: exception.code,
          ...(exception.meta ?? {}),
        },
      };
    }
    if (exception instanceof RateLimitException) {
      return {
        status: 429,
        body: {
          error: exception.message,
          code: "RATE_LIMITED",
          retryAfterSeconds: exception.retryAfterSeconds,
        },
      };
    }
    if (exception instanceof ThrottlerException) {
      return {
        status: 429,
        body: {
          error: "Thao tác quá nhanh. Vui lòng thử lại sau.",
          code: "RATE_LIMITED",
        },
      };
    }
    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      if (status === 404) return { status, body: { error: "Không tìm thấy đường dẫn.", code: "NOT_FOUND" } };
      if (status === 413) {
        return {
          status: 413,
          body: { error: "Dữ liệu hoặc tệp tải lên vượt quá dung lượng cho phép.", code: "PAYLOAD_TOO_LARGE" },
        };
      }
      const rawMsg = exception.message || "";
      let localizedMsg = rawMsg;
      if (/file too large/i.test(rawMsg)) {
        localizedMsg = "Dữ liệu hoặc tệp tải lên vượt quá dung lượng cho phép.";
      } else if (/unexpected field/i.test(rawMsg)) {
        localizedMsg = "Trường tệp tải lên không hợp lệ.";
      } else if (/too many files/i.test(rawMsg)) {
        localizedMsg = "Số lượng tệp tải lên vượt quá giới hạn cho phép.";
      } else if (/multipart:\s*boundary not found/i.test(rawMsg)) {
        localizedMsg = "Định dạng dữ liệu biểu mẫu tải lên không hợp lệ.";
      } else if (/unexpected end of form|premature close/i.test(rawMsg)) {
        localizedMsg = "Tệp tải lên bị ngắt quãng giữa chừng do đường truyền yếu. Vui lòng thử gửi lại.";
      } else if (/^[A-Za-z0-9\s.,:'"()/_-]+$/.test(rawMsg)) {
        // Không lộ thông điệp mặc định bằng tiếng Anh của framework/middleware ra màn hình người dùng cuối
        localizedMsg =
          status === 401
            ? "Chưa đăng nhập hoặc phiên đã hết hạn."
            : status === 403
              ? "Không có quyền thực hiện thao tác này."
              : "Dữ liệu yêu cầu không hợp lệ.";
      }
      return { status, body: { error: localizedMsg || "Yêu cầu không hợp lệ.", code: STATUS_CODES[status] ?? "ERROR" } };
    }

    if ((exception as { name?: string })?.name === "MulterError") {
      const multerCode = (exception as { code?: string }).code;
      if (multerCode === "LIMIT_FILE_SIZE") {
        return {
          status: 413,
          body: { error: "Dữ liệu hoặc tệp tải lên vượt quá dung lượng cho phép.", code: "PAYLOAD_TOO_LARGE" },
        };
      }
      return {
        status: 400,
        body: { error: "Trường hoặc số lượng tệp tải lên không hợp lệ.", code: "BAD_REQUEST" },
      };
    }

    // Lỗi URL mã hóa phần trăm sai hoặc lỗi 4xx từ tầng Express / body-parser (không đẩy nhầm thành 500).
    if (exception instanceof URIError) {
      return { status: 400, body: { error: "Đường dẫn yêu cầu không hợp lệ.", code: "BAD_REQUEST" } };
    }
    const type = (exception as { type?: string })?.type;
    if (type === "entity.too.large") {
      return { status: 413, body: { error: "Dữ liệu gửi lên quá lớn.", code: "PAYLOAD_TOO_LARGE" } };
    }
    if (
      type === "entity.parse.failed" ||
      type === "charset.unsupported" ||
      type === "encoding.unsupported" ||
      type === "request.aborted" ||
      exception instanceof SyntaxError
    ) {
      return { status: 400, body: { error: "Dữ liệu gửi lên không hợp lệ.", code: "BAD_REQUEST" } };
    }
    const rawExpressStatus = Number(
      (exception as { status?: number; statusCode?: number })?.status ??
      (exception as { statusCode?: number })?.statusCode ??
      0,
    );
    if (Number.isInteger(rawExpressStatus) && rawExpressStatus >= 400 && rawExpressStatus < 500) {
      return {
        status: rawExpressStatus,
        body: {
          error: "Yêu cầu không hợp lệ.",
          code: STATUS_CODES[rawExpressStatus] ?? "BAD_REQUEST",
        },
      };
    }

    const pgCode = (exception as { code?: string })?.code;
    if (pgCode && PG_MESSAGES[pgCode]) {
      const { status, message } = PG_MESSAGES[pgCode];
      return {
        status,
        body: {
          error: message,
          code: status === 409 ? "CONFLICT" : STATUS_CODES[status] ?? "BAD_REQUEST",
        },
      };
    }

    if (isTransientDatabaseConnectivityError(exception)) {
      const shortReason = exception instanceof Error ? exception.message : String(exception);
      this.logger.warn(`Tạm thời gián đoạn kết nối CSDL: ${shortReason}`);
      return {
        status: 503,
        body: {
          error: DB_UNAVAILABLE_MESSAGE,
          code: "SERVICE_UNAVAILABLE",
          retryAfterSeconds: 3,
        },
      };
    }

    this.logger.error(exception instanceof Error ? (exception.stack ?? exception.message) : String(exception));
    return { status: 500, body: { error: INTERNAL_ERROR_MESSAGE, code: "INTERNAL" } };
  }
}
