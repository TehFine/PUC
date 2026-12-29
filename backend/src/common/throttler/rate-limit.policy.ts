import { ThrottlerException } from "@nestjs/throttler";

const ONE_SECOND_MS = 1_000;
const ONE_MINUTE_MS = 60_000;
const FIFTEEN_MINUTES_MS = 15 * ONE_MINUTE_MS;
const ONE_HOUR_MS = 60 * ONE_MINUTE_MS;

export const THROTTLER_BURST_TTL_MS = 10 * ONE_SECOND_MS;
export const THROTTLER_DEFAULT_TTL_MS = ONE_MINUTE_MS;
export const THROTTLER_WRITE_TTL_MS = ONE_MINUTE_MS;

const TEST_RELAXED_LIMIT = 10_000;

/**
 * Đánh giá giới hạn tại thời điểm nhận request thay vì lúc nạp module:
 * - Khi chạy bộ kiểm thử tích hợp thông thường (`NODE_ENV=test`), tự nới rộng để không cản trở luồng nghiệp vụ.
 * - Khi bật `RATE_LIMIT_ENFORCE=true` (hoặc trên môi trường `development` / `production`), áp dụng đúng ngưỡng bảo vệ thực tế.
 */
export function resolveRateLimit(productionLimit: number): number {
  if (process.env.NODE_ENV === "test" && process.env.RATE_LIMIT_ENFORCE !== "true") {
    return TEST_RELAXED_LIMIT;
  }
  return productionLimit;
}

function slidingTier(limit: number, ttl: number) {
  return {
    default: {
      limit: () => resolveRateLimit(limit),
      ttl,
      blockDuration: 0,
    },
  };
}

function penaltyTier(limit: number, ttl: number) {
  return {
    default: {
      limit: () => resolveRateLimit(limit),
      ttl,
      blockDuration: ttl,
    },
  };
}

/**
 * Ma trận giới hạn tần suất phân tầng toàn hệ thống PUC:
 * - Nhóm xác thực nhạy cảm (`penaltyTier`) giữ khóa phạt hết chu kỳ chống dò mật khẩu / OTP.
 * - Nhóm thao tác nghiệp vụ (`slidingTier`, `blockDuration: 0`) trượt tự nhiên theo thời điểm yêu cầu cũ nhất hết hạn,
 *   tránh cộng dồn khóa cứng 60 giây lan sang các phân mục người dùng mới bấm lần đầu.
 */
export const RateLimitTier = {
  /** Đăng nhập mật khẩu / Google OAuth: 20 lần / 15 phút mỗi IP. */
  AUTH_LOGIN: penaltyTier(20, FIFTEEN_MINUTES_MS),
  /** Xác thực mã OTP 2FA: 12 lần / 15 phút. */
  AUTH_OTP: penaltyTier(12, FIFTEEN_MINUTES_MS),
  /** Đăng ký tài khoản mới: 5 lần / 60 phút mỗi IP. */
  AUTH_REGISTER: penaltyTier(5, ONE_HOUR_MS),
  /** Quên mật khẩu / đối chiếu CCCD: 8 lần / 15 phút mỗi IP. */
  AUTH_FORGOT_PASSWORD: penaltyTier(8, FIFTEEN_MINUTES_MS),
  /** Đổi mật khẩu / thiết lập hoặc tắt 2FA: 10 lần / 15 phút. */
  AUTH_SENSITIVE_ACCOUNT: penaltyTier(10, FIFTEEN_MINUTES_MS),
  /** Cập nhật thông tin hồ sơ cá nhân, ảnh đại diện, xem CCCD của chính chủ hộ: 20 lần / phút. */
  ACCOUNT_PROFILE: slidingTier(20, ONE_MINUTE_MS),
  /** Làm mới phiên / đăng xuất: 30 lần / phút mỗi IP. */
  AUTH_SESSION: slidingTier(30, ONE_MINUTE_MS),

  /** Dữ liệu trang giới thiệu công khai, danh mục, danh sách thôn, cấu hình OAuth, health check: 60 lần / phút mỗi IP. */
  PUBLIC_READ: slidingTier(60, ONE_MINUTE_MS),
  /** Đọc bài viết bản tin công khai: 90 lần / phút mỗi IP. */
  PUBLIC_ARTICLE: slidingTier(90, ONE_MINUTE_MS),
  /** Tra cứu hồ sơ QR công khai (chống quét dò token ngẫu nhiên): 30 lần / phút mỗi IP. */
  PUBLIC_TRACE: slidingTier(30, ONE_MINUTE_MS),
  /** Tra cứu QR nội bộ đã xác thực (cán bộ / đối tác quét tại kho): 60 lần / phút mỗi tài khoản. */
  AUTH_TRACE: slidingTier(60, ONE_MINUTE_MS),
  /** Đối chứng tọa độ GPS thực địa: 10 lần / phút. */
  GPS_VERIFY: slidingTier(10, ONE_MINUTE_MS),

  /** Tải tệp minh chứng lên máy chủ (`POST /api/uploads`): 30 tệp / phút mỗi tài khoản. */
  UPLOAD_WRITE: slidingTier(30, ONE_MINUTE_MS),
  /** Xem tệp nội bộ đã đăng nhập hoặc kiểm tra SHA-256 trước khi tải (`GET /api/uploads/*`): 180 lượt / phút mỗi tài khoản. */
  MEDIA_READ: slidingTier(180, ONE_MINUTE_MS),
  /** Xem tệp công khai qua token (`GET /api/public/files/:token`): 120 lượt / phút mỗi IP. */
  PUBLIC_MEDIA_READ: slidingTier(120, ONE_MINUTE_MS),

  /** Tự động đánh dấu đã đọc thông báo khi chuyển mục và dịch giao diện theo lô: 90 lần / phút mỗi tài khoản. */
  NOTIFICATION_ACK: slidingTier(90, ONE_MINUTE_MS),
  PORTAL_TRANSLATE: slidingTier(90, ONE_MINUTE_MS),

  INQUIRY_UPDATE: slidingTier(30, ONE_MINUTE_MS),
  ADMIN_LOOKUP: slidingTier(120, ONE_MINUTE_MS),
  HOUSEHOLD_DIARY: slidingTier(120, ONE_MINUTE_MS),
  /** Nhập dữ liệu hàng loạt (GeoJSON địa chính, danh sách hộ, phát cảnh báo toàn hệ thống): 10 lần / phút. */
  BULK_MUTATION: slidingTier(10, ONE_MINUTE_MS),
  /** Cấp hoặc đặt lại tài khoản hộ dân: 20 lần / phút. */
  ACCOUNT_ISSUE: slidingTier(20, ONE_MINUTE_MS),
  /** Xem trước trực tiếp bảng báo cáo khổ A4 (`preview=1`): 120 lần / phút mỗi tài khoản. */
  REPORT_PREVIEW: slidingTier(120, ONE_MINUTE_MS),
  /** Xuất tệp báo cáo CSV / PDF kiểm toán chính thức: 20 lần / phút. */
  REPORT_EXPORT: slidingTier(20, ONE_MINUTE_MS),
  /** Quét toàn bộ lộ trình chăm sóc để sinh cảnh báo / vi phạm: 4 lần / phút. */
  PROTOCOL_SCAN: slidingTier(4, ONE_MINUTE_MS),
} as const;

export function formatRetryDurationVi(retryAfterSeconds: number): string {
  const safeSeconds = Math.max(1, Math.ceil(retryAfterSeconds));
  if (safeSeconds >= 60) {
    const minutes = Math.floor(safeSeconds / 60);
    const remainSeconds = safeSeconds % 60;
    return `${minutes} phút ${String(remainSeconds).padStart(2, "0")} giây`;
  }
  return `${safeSeconds} giây`;
}

export function formatRetryAfterMessage(retryAfterSeconds: number): string {
  return `Thao tác quá nhanh. Vui lòng chờ ${formatRetryDurationVi(retryAfterSeconds)} để bấm lại.`;
}

export class RateLimitException extends ThrottlerException {
  readonly retryAfterSeconds: number;

  constructor(retryAfterSeconds: number, customMessage?: string) {
    const safeSeconds = Math.max(1, Math.ceil(retryAfterSeconds));
    super(customMessage ?? formatRetryAfterMessage(safeSeconds));
    this.retryAfterSeconds = safeSeconds;
  }
}
