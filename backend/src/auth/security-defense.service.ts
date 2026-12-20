import { Injectable, Logger } from "@nestjs/common";
import type { Response } from "express";
import { AuditService } from "../audit/audit.service";
import { DatabaseService } from "../database/database.service";
import { NotificationsService } from "../notifications/notifications.service";
import { TokensService } from "./tokens.service";

export type IntegrityStrikeCode =
  | "INTEGRITY_REQUIRED"
  | "INTEGRITY_MALFORMED"
  | "PAYLOAD_TAMPERED"
  | "SIGNATURE_REQUIRED"
  | "INVALID_SIGNATURE"
  | "REPLAY_DETECTED";

interface StrikeBucket {
  score: number;
  count: number;
  windowStart: number;
  updatedAt: number;
}

interface QuarantineRecord {
  until: number;
  reason: string;
}

interface ReconBucket {
  paths: Set<string>;
  windowStart: number;
  updatedAt: number;
}

const STRIKE_WINDOW_MS = 60_000;
const STRIKE_THRESHOLD = 6; // Ví dụ: 3 lần sửa gói tin PAYLOAD_TAMPERED / INVALID_SIGNATURE (3 x 2 = 6) hoặc 6 lần phát lại gói tin trong 60 giây
const RECON_WINDOW_MS = 30_000;
const RECON_DISTINCT_PATH_THRESHOLD = 20; // Dò quét từ 20 đường dẫn khác nhau trong 30 giây sẽ tự động khóa thiết bị 15 phút
const QUARANTINE_TTL_MS = 15 * 60_000; // Khóa tạm thiết bị vi phạm trong 15 phút
const ALERT_COOLDOWN_MS = 5 * 60_000; // Chống dội thông báo trùng lặp trong 5 phút
const DEVTOOLS_ALERT_COOLDOWN_MS = 60_000; // Chống dội thông báo F12 liên tiếp trong 60 giây trên cùng phiên
const MAX_TRACKED_KEYS = 10_000;

const SCRIPTING_TOOL_PATTERNS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bpython(?:-requests|-httpx|-urllib|\/|\b)/i, "tool:python"],
  [/\bcurl\b/i, "tool:curl"],
  [/\bpostmanruntime\b|\bpostman\b/i, "tool:postman"],
  [/\binsomnia\b/i, "tool:insomnia"],
  [/\bgo-http-client\b/i, "tool:go-http"],
  [/\bnode-superagent\b|\bsuperagent\b/i, "tool:superagent"],
  [/\baxios\b/i, "tool:axios"],
  [/\bundici\b|\bnode-fetch\b/i, "tool:node"],
  [/\bwget\b/i, "tool:wget"],
  [/\bpowershell\b|\bwindows-powershell\b/i, "tool:powershell"],
  [/\bokhttp\b/i, "tool:okhttp"],
  [/\bjava\//i, "tool:java"],
  [/\bburp\b|\bportswigger\b/i, "tool:burp"],
];

/**
 * Rút trích dấu hiệu chuẩn hóa Hệ điều hành + Họ trình duyệt/công cụ từ `User-Agent`:
 * - Chấp nhận trình duyệt tự cập nhật phiên bản nhỏ/lớn (ví dụ Chrome 131 lên Chrome 132 trên Windows vẫn là `windows:chrome`).
 * - Phát hiện tức thì hành vi đánh cắp cookie từ trình duyệt dán sang công cụ khác (`python`, `curl`, `Postman`, hệ điều hành khác, trình duyệt khác).
 */
export function computeSessionAgentFingerprint(rawUa: string | null | undefined): string {
  const trimmed = typeof rawUa === "string" ? rawUa.trim() : "";
  if (!trimmed) return "empty";

  for (const [re, label] of SCRIPTING_TOOL_PATTERNS) {
    if (re.test(trimmed)) return label;
  }

  const lower = trimmed.toLowerCase();

  let os = "other-os";
  if (lower.includes("android")) {
    os = "android";
  } else if (lower.includes("iphone") || lower.includes("ipad") || lower.includes("ipod")) {
    os = "ios";
  } else if (lower.includes("windows")) {
    os = "windows";
  } else if (lower.includes("macintosh") || lower.includes("mac os x")) {
    os = "macos";
  } else if (lower.includes("cros")) {
    os = "cros";
  } else if (lower.includes("linux")) {
    os = "linux";
  }

  let browser = "other-ua";
  if (lower.includes("; wv)") || lower.includes("webview")) {
    browser = "webview";
  } else if (lower.includes("edg/") || lower.includes("edgios/") || lower.includes("edga/")) {
    browser = "edge";
  } else if (lower.includes("opr/") || lower.includes("opera")) {
    browser = "opera";
  } else if (lower.includes("samsungbrowser/")) {
    browser = "samsung";
  } else if (lower.includes("coc_coc_browser")) {
    browser = "coccoc";
  } else if (lower.includes("zalo")) {
    browser = "zalo";
  } else if (lower.includes("firefox/") || lower.includes("fxios/")) {
    browser = "firefox";
  } else if (lower.includes("chrome/") || lower.includes("crios/") || lower.includes("headlesschrome/")) {
    browser = "chrome";
  } else if (lower.includes("safari/")) {
    browser = "safari";
  }

  return `${os}:${browser}`;
}

export function isSessionAgentCompatible(
  boundUa: string | null | undefined,
  currentUa: string | null | undefined,
): boolean {
  const boundFp = computeSessionAgentFingerprint(boundUa);
  const currFp = computeSessionAgentFingerprint(currentUa);
  return boundFp === currFp;
}

function normalizeIp(ip: string | undefined): string {
  const raw = (ip || "unknown").trim().toLowerCase();
  const v4 = raw.startsWith("::ffff:") ? raw.slice(7) : raw;
  if (!v4.includes(":")) return v4;
  // IPv6: gom theo dải /64 (mỗi thuê bao thường được cấp trọn 1 dải /64) để công cụ dò quét không lách được bằng cách đổi địa chỉ trong cùng dải
  const [head] = v4.split("%");
  const halves = (head ?? "").split("::");
  const left = halves[0] ? halves[0].split(":") : [];
  const right = halves.length > 1 && halves[1] ? halves[1].split(":") : [];
  const missing = Math.max(0, 8 - left.length - right.length);
  const groups = halves.length > 1 ? [...left, ...Array<string>(missing).fill("0"), ...right] : left;
  const prefix = groups.slice(0, 4).map((g) => (g || "0").replace(/^0+(?=.)/, ""));
  return prefix.length === 4 ? `${prefix.join(":")}::/64` : v4;
}

/**
 * Chỉ đếm hành vi dò quét khi yêu cầu được gửi trực tiếp (công cụ dòng lệnh, thanh địa chỉ hoặc fetch cùng nguồn).
 * Loại bỏ yêu cầu nhúng chéo trang (`<img>`, `<script>` từ website khác) để kẻ xấu không thể mượn trình duyệt
 * của nông hộ dò quét hộ nhằm khóa chéo cả dải IP chung (Wi-Fi HTX, mạng di động CGNAT).
 */
export function isReconProbeCountable(fetchSite?: string | null, fetchDest?: string | null): boolean {
  const site = (fetchSite ?? "").trim().toLowerCase();
  if (site === "cross-site" || site === "same-site") return false;
  const dest = (fetchDest ?? "").trim().toLowerCase();
  if (dest && dest !== "empty" && dest !== "document") return false;
  return true;
}

/** C\u1ed5ng x\u00e1c th\u1ef1c (\u0111\u0103ng nh\u1eadp, l\u00e0m m\u1edbi phi\u00ean, OTP, qu\u00ean m\u1eadt kh\u1ea9u) kh\u00f4ng b\u1ecb kh\u00f3a l\u00e2y theo IP chung. */
export function isIpWideQuarantineExemptPath(rawPath: string | undefined): boolean {
  const cleanPath = ((rawPath || "").split("?")[0] || "/").toLowerCase();
  return cleanPath === "/api/auth" || cleanPath.startsWith("/api/auth/");
}

function readHeaderValue(value: string | string[] | undefined): string | undefined {
  if (Array.isArray(value)) return value[0];
  return value;
}

/** \u0110\u1ecdc ti\u00eau \u0111\u1ec1 `Sec-Fetch-Site` / `Sec-Fetch-Dest` \u0111\u1ec3 ph\u00e2n bi\u1ec7t y\u00eau c\u1ea7u nh\u00fang ch\u00e9o trang v\u1edbi d\u00f2 qu\u00e9t tr\u1ef1c ti\u1ebfp. */
export function readFetchMetadata(headers: Record<string, string | string[] | undefined> | undefined): {
  fetchSite?: string;
  fetchDest?: string;
} {
  return {
    fetchSite: readHeaderValue(headers?.["sec-fetch-site"]),
    fetchDest: readHeaderValue(headers?.["sec-fetch-dest"]),
  };
}

function weightForStrike(code: IntegrityStrikeCode): number {
  switch (code) {
    case "PAYLOAD_TAMPERED":
    case "INVALID_SIGNATURE":
      return 2;
    case "SIGNATURE_REQUIRED":
    case "INTEGRITY_MALFORMED":
    case "REPLAY_DETECTED":
    case "INTEGRITY_REQUIRED":
      return 1;
  }
}

@Injectable()
export class SecurityDefenseService {
  private readonly logger = new Logger(SecurityDefenseService.name);
  private readonly strikes = new Map<string, StrikeBucket>();
  private readonly reconBuckets = new Map<string, ReconBucket>();
  private readonly quarantinedClients = new Map<string, QuarantineRecord>();
  private readonly lastAlertAt = new Map<string, number>();

  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly tokens: TokensService,
  ) { }

  clearState(): void {
    this.strikes.clear();
    this.reconBuckets.clear();
    this.quarantinedClients.clear();
    this.lastAlertAt.clear();
  }

  hasAuthenticSession(cookies: Record<string, unknown> | undefined): boolean {
    return this.tokens.hasAuthenticSessionPresence(cookies);
  }

  private clientKeyOf(ip: string | undefined, rawUa: string | undefined): string {
    return `${normalizeIp(ip)}|${computeSessionAgentFingerprint(rawUa)}`;
  }

  private pruneMaps(now: number): void {
    if (this.strikes.size > MAX_TRACKED_KEYS) {
      for (const [k, v] of this.strikes) {
        if (now - v.updatedAt > STRIKE_WINDOW_MS) {
          this.strikes.delete(k);
        }
      }
      if (this.strikes.size > MAX_TRACKED_KEYS) {
        const oldest = this.strikes.keys().next().value;
        if (oldest !== undefined) this.strikes.delete(oldest);
      }
    }

    if (this.reconBuckets.size > MAX_TRACKED_KEYS) {
      for (const [k, v] of this.reconBuckets) {
        if (now - v.updatedAt > RECON_WINDOW_MS) {
          this.reconBuckets.delete(k);
        }
      }
      if (this.reconBuckets.size > MAX_TRACKED_KEYS) {
        const oldest = this.reconBuckets.keys().next().value;
        if (oldest !== undefined) this.reconBuckets.delete(oldest);
      }
    }

    if (this.quarantinedClients.size > MAX_TRACKED_KEYS) {
      for (const [k, v] of this.quarantinedClients) {
        if (v.until <= now) {
          this.quarantinedClients.delete(k);
        }
      }
      if (this.quarantinedClients.size > MAX_TRACKED_KEYS) {
        const oldest = this.quarantinedClients.keys().next().value;
        if (oldest !== undefined) this.quarantinedClients.delete(oldest);
      }
    }

    if (this.lastAlertAt.size > MAX_TRACKED_KEYS) {
      for (const [k, ts] of this.lastAlertAt) {
        if (now - ts > ALERT_COOLDOWN_MS) {
          this.lastAlertAt.delete(k);
        }
      }
    }
  }

  private bumpStrike(key: string, weight: number, now: number): StrikeBucket {
    const prev = this.strikes.get(key);
    if (!prev || now - prev.windowStart > STRIKE_WINDOW_MS) {
      const fresh: StrikeBucket = { score: weight, count: 1, windowStart: now, updatedAt: now };
      this.strikes.set(key, fresh);
      return fresh;
    }
    const next: StrikeBucket = {
      score: prev.score + weight,
      count: prev.count + 1,
      windowStart: prev.windowStart,
      updatedAt: now,
    };
    this.strikes.set(key, next);
    return next;
  }

  private bumpReconBucket(key: string, normPath: string, now: number): ReconBucket {
    const prev = this.reconBuckets.get(key);
    if (!prev || now - prev.windowStart > RECON_WINDOW_MS) {
      const fresh: ReconBucket = {
        paths: new Set([normPath]),
        windowStart: now,
        updatedAt: now,
      };
      this.reconBuckets.set(key, fresh);
      return fresh;
    }
    if (prev.paths.size < RECON_DISTINCT_PATH_THRESHOLD * 2) {
      prev.paths.add(normPath);
    }
    prev.updatedAt = now;
    return prev;
  }

  /**
   * Ghi nhận hành vi dò quét danh mục đường dẫn nội bộ hoặc tệp cấu hình từ khách chưa đăng nhập
   * (ngay cả khi công cụ Kali Linux như `ffuf`, `gobuster`, `dirsearch` giả mạo `User-Agent` trình duyệt).
   * Khi vượt ngưỡng số lượng đường dẫn khác nhau trong 30 giây: tự động khóa tạm thiết bị/IP trong 15 phút,
   * lưu vết kiểm toán và gửi cảnh báo thời gian thực cho Quản trị viên.
   */
  async recordReconProbe(params: {
    ip?: string;
    userAgent?: string;
    path: string;
    fetchSite?: string | null;
    fetchDest?: string | null;
  }): Promise<{ lockedDown: boolean; retryAfterSec: number }> {
    if (!isReconProbeCountable(params.fetchSite, params.fetchDest)) {
      return { lockedDown: false, retryAfterSec: 0 };
    }
    const now = Date.now();
    this.pruneMaps(now);

    const rawNormPath =
      ((params.path || "/").split(/[?#]/)[0] || "/")
        .trim()
        .toLowerCase()
        .replace(/\/+$/, "")
        .slice(0, 160) || "/";
    const normPath = /^(?:\/api)?\/\.env(?:\..+)?$/i.test(rawNormPath) ? "/.env" : rawNormPath;

    const cleanIp = normalizeIp(params.ip);
    const clientKey = this.clientKeyOf(params.ip, params.userAgent);
    const scopedClientKey = `anon:${clientKey}`;
    const clientBucket = this.bumpReconBucket(`cli:${scopedClientKey}`, normPath, now);
    const ipBucket = this.bumpReconBucket(`ip:${cleanIp}`, normPath, now);

    const ipTriggered = ipBucket.paths.size >= RECON_DISTINCT_PATH_THRESHOLD * 2;
    if (clientBucket.paths.size < RECON_DISTINCT_PATH_THRESHOLD && !ipTriggered) {
      return { lockedDown: false, retryAfterSec: 0 };
    }

    const until = now + QUARANTINE_TTL_MS;
    this.quarantinedClients.set(scopedClientKey, { until, reason: "RECON_SCAN_DETECTED" });
    this.reconBuckets.delete(`cli:${scopedClientKey}`);
    if (ipTriggered) {
      this.quarantinedClients.set(`ip:${cleanIp}`, { until, reason: "RECON_SCAN_DETECTED" });
      this.reconBuckets.delete(`ip:${cleanIp}`);
    }

    const alertKey = `recon:ip:${cleanIp}`;
    if (this.canEmitAlert(alertKey, now)) {
      const agentFp = computeSessionAgentFingerprint(params.userAgent);
      await this.audit.write(
        { ip: params.ip },
        {
          action: "Chặn dò quét đường dẫn hệ thống",
          object: "Thiết bị chưa đăng nhập",
          detail: `Tạm khóa thiết bị 15 phút do phát hiện dò quét hàng loạt đường dẫn nội bộ - IP: ${cleanIp} - Thiết bị: ${agentFp}`,
        },
      );
      await this.notifications.notifyRoles(["admin", "htx_head"], {
        kind: "system",
        title: "Cảnh báo bảo mật: Chặn hành vi dò quét đường dẫn hệ thống",
        body: `Một thiết bị tại IP ${cleanIp} vừa bị khóa tạm 15 phút do liên tục dò quét hàng loạt đường dẫn nội bộ và cấu hình máy chủ.`,
        link: "/admin?section=system&sub=audit",
      });
    }

    return {
      lockedDown: true,
      retryAfterSec: Math.ceil(QUARANTINE_TTL_MS / 1000),
    };
  }

  private canEmitAlert(alertKey: string, now: number): boolean {
    const last = this.lastAlertAt.get(alertKey);
    if (last !== undefined && now - last < ALERT_COOLDOWN_MS) {
      return false;
    }
    this.lastAlertAt.set(alertKey, now);
    return true;
  }

  /**
   * Thời gian cách ly còn lại của thiết bị.
   * - Phiên đăng nhập thật (đã xác minh chữ ký): chỉ xét cách ly theo chính thiết bị đó, không bị khóa lây theo IP chung.
   * - `allowIpWide = false` (cổng đăng nhập/làm mới phiên): không áp khóa theo IP chung để một kẻ xấu cùng mạng
   *   không chặn được cả HTX đăng nhập (các cổng này đã có giới hạn tần suất và khóa tài khoản riêng).
   */
  getQuarantineRemainingSec(
    ip: string | undefined,
    rawUa: string | undefined,
    hasAuthCookie = false,
    allowIpWide = true,
  ): number {
    const cleanIp = normalizeIp(ip);
    const baseKey = this.clientKeyOf(ip, rawUa);
    const candidateKeys = hasAuthCookie
      ? [`auth:${baseKey}`]
      : allowIpWide
        ? [`anon:${baseKey}`, `auth:${baseKey}`, `ip:${cleanIp}`]
        : [`anon:${baseKey}`, `auth:${baseKey}`];
    const now = Date.now();
    let maxRemaining = 0;
    for (const key of candidateKeys) {
      const rec = this.quarantinedClients.get(key);
      if (!rec) continue;
      if (rec.until <= now) {
        this.quarantinedClients.delete(key);
        continue;
      }
      const rem = Math.max(1, Math.ceil((rec.until - now) / 1000));
      if (rem > maxRemaining) maxRemaining = rem;
    }
    return maxRemaining;
  }

  /**
   * Ghi nhận vi phạm toàn vẹn gói tin API (chỉnh sửa JSON/URL qua Burp Suite, giả mạo chữ ký, phát lại gói tin).
   * Khi vượt ngưỡng trong 60 giây: tự động thu hồi phiên đăng nhập ngay trong cơ sở dữ liệu, xóa cookie,
   * khóa tạm thiết bị 15 phút, ghi nhật ký kiểm toán; nếu phiên thuộc nông hộ thì chỉ thông báo cho nông hộ đó,
   * ngược lại đẩy cảnh báo thời gian thực tới Quản trị viên.
   */
  async recordIntegrityStrike(params: {
    ip?: string;
    userAgent?: string;
    path: string;
    method: string;
    code: IntegrityStrikeCode;
    sessionId?: number;
    userId?: number;
    res?: Response;
  }): Promise<{ lockedDown: boolean; retryAfterSec: number }> {
    const now = Date.now();
    this.pruneMaps(now);

    const weight = weightForStrike(params.code);
    const cleanIp = normalizeIp(params.ip);
    const clientKey = this.clientKeyOf(params.ip, params.userAgent);
    const scopedClientKey = params.sessionId !== undefined ? `auth:${clientKey}` : `anon:${clientKey}`;
    const clientBucket = this.bumpStrike(`cli:${scopedClientKey}`, weight, now);
    const ipBucket = this.bumpStrike(`ip:${cleanIp}`, weight, now);
    const sessionBucket =
      params.sessionId !== undefined
        ? this.bumpStrike(`sid:${params.sessionId}`, weight, now)
        : null;

    const ipTriggered = ipBucket.score >= STRIKE_THRESHOLD * 2;
    const maxScore = Math.max(clientBucket.score, sessionBucket?.score ?? 0);
    if (maxScore < STRIKE_THRESHOLD && !ipTriggered) {
      return { lockedDown: false, retryAfterSec: 0 };
    }

    const until = now + QUARANTINE_TTL_MS;
    this.quarantinedClients.set(scopedClientKey, { until, reason: params.code });
    this.strikes.delete(`cli:${scopedClientKey}`);
    if (ipTriggered) {
      this.quarantinedClients.set(`ip:${cleanIp}`, { until, reason: params.code });
      this.strikes.delete(`ip:${cleanIp}`);
    }
    if (params.sessionId !== undefined) {
      this.strikes.delete(`sid:${params.sessionId}`);
    }

    if (params.res) {
      this.tokens.clearAuthCookies(params.res);
    }

    let actorInfo: { id: number | null; name: string; username: string | null; role: string | null } = {
      id: null,
      name: "Khách (chưa xác thực)",
      username: null,
      role: null,
    };

    if (params.userId) {
      try {
        if (params.sessionId) {
          await this.db.query(
            `UPDATE refresh_tokens
             SET revoked_at = now(), revoked_reason = 'security'
             WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL`,
            [params.sessionId, params.userId],
          );
          this.notifications.disconnectUserStreams(params.userId, { onlySessionId: params.sessionId });
        }
        const uRes = await this.db.query<{ full_name: string; username: string; role: string }>(
          "SELECT full_name, username, role FROM users WHERE id = $1",
          [params.userId],
        );
        if (uRes.rows[0]) {
          actorInfo = {
            id: params.userId,
            name: uRes.rows[0].full_name,
            username: uRes.rows[0].username,
            role: uRes.rows[0].role,
          };
        }
      } catch (error) {
        this.logger.error(
          `Lỗi khi thu hồi phiên vi phạm toàn vẹn #${params.sessionId ?? 0}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }

    const alertKey = params.sessionId ? `tamper:sid:${params.sessionId}` : `tamper:cli:${clientKey}`;
    if (this.canEmitAlert(alertKey, now)) {
      const cleanIp = normalizeIp(params.ip);
      const targetLabel = actorInfo.username || "Thiết bị chưa đăng nhập";
      const detailText = params.sessionId
        ? `Thu hồi phiên #${params.sessionId} và tạm khóa thiết bị 15 phút do phát hiện can thiệp hoặc phát lại gói tin trái phép (${params.code}) tại IP ${cleanIp}.`
        : `Tạm khóa thiết bị 15 phút do phát hiện can thiệp hoặc phát lại gói tin trái phép (${params.code}) tại IP ${cleanIp}.`;

      await this.audit.write(
        { ip: params.ip },
        {
          action: "Chặn can thiệp gói tin API",
          object: targetLabel,
          detail: detailText,
        },
        actorInfo.id !== null ? { id: actorInfo.id, name: actorInfo.name } : undefined,
      );

      if (actorInfo.id !== null && actorInfo.role === "farmer") {
        await this.notifications.notifyUsers([actorInfo.id], {
          kind: "system",
          title: "Cảnh báo bảo mật: Đã thu hồi phiên đăng nhập bất thường",
          body: "Hệ thống phát hiện dữ liệu phiên làm việc có dấu hiệu bị can thiệp bất thường nên đã tự động đăng xuất và tạm khóa thiết bị 15 phút để bảo vệ tài khoản của bạn.",
          link: "/login",
        });
      } else {
        await this.notifications.notifyRoles(["admin", "htx_head"], {
          kind: "system",
          title: "Cảnh báo bảo mật: Chặn hành vi can thiệp gói tin API",
          body: actorInfo.username
            ? `Tài khoản ${actorInfo.name} (${actorInfo.username}) vừa bị thu hồi phiên #${params.sessionId} và khóa tạm 15 phút do sửa hoặc phát lại gói tin bất thường từ IP ${cleanIp}.`
            : `Một thiết bị tại IP ${cleanIp} vừa bị khóa tạm 15 phút do liên tục gửi gói tin API giả mạo hoặc phát lại trái phép.`,
          link: "/admin?section=system&sub=audit",
        });
      }
    }

    return {
      lockedDown: true,
      retryAfterSec: Math.ceil(QUARANTINE_TTL_MS / 1000),
    };
  }

  /**
   * Xử lý tức thời khi phát hiện cookie xác thực (`htx_access` / `htx_refresh`) của một phiên đang hoạt động
   * bị sao chép và mang sang công cụ/thiết bị khác (`curl`, `python`, `Postman`, trình duyệt hoặc hệ điều hành khác).
   */
  async handleSessionBindingViolation(params: {
    userId: number;
    username: string;
    fullName: string;
    role?: string;
    sessionId: number;
    ip?: string;
    expectedUa?: string | null;
    actualUa?: string | null;
    revokeAll?: boolean;
    res?: Response;
  }): Promise<void> {
    if (params.res) {
      this.tokens.clearAuthCookies(params.res);
    }

    let resolvedRole = params.role ?? null;
    try {
      if (params.revokeAll) {
        await Promise.all([
          this.db.query("UPDATE users SET token_version = token_version + 1 WHERE id = $1", [params.userId]),
          this.db.query(
            "UPDATE refresh_tokens SET revoked_at = now(), revoked_reason = 'security' WHERE user_id = $1 AND revoked_at IS NULL",
            [params.userId],
          ),
        ]);
        this.notifications.disconnectUserStreams(params.userId);
      } else {
        await this.db.query(
          `UPDATE refresh_tokens
           SET revoked_at = now(), revoked_reason = 'security'
           WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL`,
          [params.sessionId, params.userId],
        );
        this.notifications.disconnectUserStreams(params.userId, { onlySessionId: params.sessionId });
      }
      if (!resolvedRole) {
        const uRes = await this.db.query<{ role: string }>("SELECT role FROM users WHERE id = $1", [params.userId]);
        resolvedRole = uRes.rows[0]?.role ?? null;
      }
    } catch (error) {
      this.logger.error(
        `Lỗi thu hồi phiên nghi vấn đánh cắp #${params.sessionId}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }

    const now = Date.now();
    const alertKey = `bind:u:${params.userId}:s:${params.sessionId}`;
    if (!this.canEmitAlert(alertKey, now)) return;

    const cleanIp = normalizeIp(params.ip);
    const expectedFp = computeSessionAgentFingerprint(params.expectedUa);
    const actualFp = computeSessionAgentFingerprint(params.actualUa);

    await this.audit.write(
      { ip: params.ip },
      {
        action: "Chặn đánh cắp phiên đăng nhập",
        object: params.username,
        detail: `Đã thu hồi phiên #${params.sessionId} do dấu hiệu thiết bị chuyển bất thường từ ${expectedFp} sang ${actualFp} tại IP ${cleanIp}.`,
      },
      { id: params.userId, name: params.fullName },
    );

    const userNotice = {
      kind: "system" as const,
      title: "Đã thu hồi một phiên đăng nhập có dấu hiệu bất thường",
      body: "Hệ thống phát hiện phiên đăng nhập của bạn được sử dụng từ môi trường khác với lúc đăng nhập nên đã tự động hủy phiên để bảo vệ tài khoản.",
      link: "/login",
    };

    if (resolvedRole === "farmer") {
      await this.notifications.notifyUsers([params.userId], userNotice);
      return;
    }

    await Promise.all([
      this.notifications.notifyRoles(["admin", "htx_head"], {
        kind: "system",
        title: "Cảnh báo bảo mật: Chặn nghi vấn đánh cắp cookie phiên",
        body: `Phiên #${params.sessionId} của tài khoản ${params.fullName} (${params.username}) vừa bị thu hồi tự động do xuất hiện trên công cụ hoặc thiết bị lạ (${actualFp}) từ IP ${cleanIp}.`,
        link: "/admin?section=system&sub=audit",
      }),
      this.notifications.notifyUsers([params.userId], userNotice),
    ]);
  }

  /**
   * Ghi nhận sự kiện người dùng đang đăng nhập bấm mở công cụ kiểm tra trình duyệt (F12 / DevTools)
   * để lưu vết kiểm toán và gửi thông báo cảnh báo nguy cơ lộ cookie, token phiên.
   * Với tài khoản nông hộ, chỉ gửi thông báo nhắc nhở cho chính nông hộ đó, không gửi về Quản trị viên.
   */
  async recordClientDevToolsEvent(params: {
    userId: number;
    username: string;
    fullName: string;
    role: string;
    sessionId?: number | null;
    ip?: string;
    userAgent?: string | null;
    path?: string | null;
  }): Promise<{ ok: true; alerted: boolean }> {
    const now = Date.now();
    this.pruneMaps(now);

    const alertKey = `devtools:u:${params.userId}:s:${params.sessionId ?? 0}`;
    const last = this.lastAlertAt.get(alertKey);
    if (last !== undefined && now - last < DEVTOOLS_ALERT_COOLDOWN_MS) {
      return { ok: true, alerted: false };
    }
    this.lastAlertAt.set(alertKey, now);

    const cleanIp = normalizeIp(params.ip);
    const rawPath = typeof params.path === "string" ? params.path.split(/[?#]/)[0]?.trim() ?? "" : "";
    const safePath = rawPath.startsWith("/") && rawPath.length <= 120 ? rawPath : "/";
    const agentFp = computeSessionAgentFingerprint(params.userAgent);

    await this.audit.write(
      { ip: params.ip },
      {
        action: "Cảnh báo mở công cụ trình duyệt (F12)",
        object: params.username,
        detail: `Họ tên: ${params.fullName} - Tài khoản: ${params.username} - Trang đang xem: ${safePath} - Thiết bị: ${agentFp} - IP: ${cleanIp}`,
      },
      { id: params.userId, name: params.fullName },
    );

    if (params.role === "farmer") {
      await this.notifications.notifyUsers([params.userId], {
        kind: "system",
        title: "Cảnh báo bảo mật: Không chia sẻ cookie hoặc token phiên",
        body: "Bạn vừa mở công cụ kiểm tra trình duyệt (F12). Tuyệt đối không sao chép cookie, token hay dán mã lạ vào đây để bảo vệ tài khoản.",
        link: "/portal",
      });
      return { ok: true, alerted: true };
    }

    const tasks: Promise<unknown>[] = [
      this.notifications.notifyRoles(["admin", "htx_head", "support_specialist"], {
        kind: "system",
        title: "Cảnh báo bảo mật: Phát hiện mở công cụ F12 trên trình duyệt",
        body: `Tài khoản ${params.fullName} (${params.username}) vừa mở công cụ kiểm tra trình duyệt (F12) tại trang ${safePath} từ IP ${cleanIp}. Lưu ý bảo vệ cookie và token phiên.`,
        link: "/admin?section=system&sub=audit",
      }),
    ];

    if (
      params.role !== "admin" &&
      params.role !== "htx_head" &&
      params.role !== "support_specialist"
    ) {
      tasks.push(
        this.notifications.notifyUsers([params.userId], {
          kind: "system",
          title: "Cảnh báo bảo mật: Không chia sẻ cookie hoặc token phiên",
          body: "Bạn vừa mở công cụ kiểm tra trình duyệt (F12). Tuyệt đối không sao chép cookie, token hay dán mã lạ vào đây để bảo vệ tài khoản.",
          link: "/admin",
        }),
      );
    }

    await Promise.all(tasks);
    return { ok: true, alerted: true };
  }
}

