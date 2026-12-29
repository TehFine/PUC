import { isStaffInCuneCoopScope } from "../common/crud/village-scope";
import type { AuditService } from "../audit/audit.service";
import { AppException, notFound, unauthorized } from "../common/errors/app.exception";
import { publicAttachmentUrlSql } from "../common/sql/rows";
import type { DatabaseService } from "../database/database.service";
import type { NotificationsService } from "../notifications/notifications.service";
import type { AuthUser } from "./auth-user";
import { permissionsFor, type Action, type Role } from "./permissions";
import { computeSessionAgentFingerprint, isSessionAgentCompatible } from "./security-defense.service";
import type { TokensService } from "./tokens.service";

export const MAX_FAILED_LOGINS = 5;
export const GLOBAL_DB_LOCK_FAILED_LOGINS = 20;
export const LOCK_MINUTES = 15;
export const REUSE_GRACE_MS = 2_000;
export const MAX_ACTIVE_SESSIONS_PER_USER = 10;
export const MAX_SESSION_FAMILY_DAYS = 30;
export const CCCD_MAX_FAILED_ATTEMPTS = 3;
export const CCCD_IP_MAX_FAILED_ATTEMPTS = 10;
export const CCCD_LOCK_TIERS_MINUTES = [30, 120, 1440] as const;
const MAX_TRACKED_RATE_KEYS = 10_000;
/** Khi vượt trần, dọn xuống còn 90% để không phải sắp xếp lại toàn bộ bảng ở mỗi lần ghi nhận lỗi. */
const PRUNE_TARGET_RATE_KEYS = Math.floor(MAX_TRACKED_RATE_KEYS * 0.9);

export const ANONYMOUS_AUDIT_ACTOR = { id: null, name: "Khách (chưa xác thực)" } as const;
export const SYNTHETIC_EMAIL_RE = /(?:^nongho\.[0-9]+@gmail\.com$|\.htxcune@gmail\.com$)/i;

export const USER_AUTH_COLUMNS = `
  u.id, u.full_name, u.username, u.email, u.google_sub, u.password_hash, u.role, u.status,
  u.village_id, u.household_id, u.enterprise_id, u.assigned_commune, u.assigned_region,
  u.coop_code, u.two_factor_enabled, u.two_factor_secret, u.two_factor_backup_codes,
  u.two_factor_last_used_step, u.two_factor_failed_count, u.failed_login_count, u.locked_until, u.token_version,
  ${publicAttachmentUrlSql("COALESCE(u.avatar_id, (SELECT h_av.avatar_id FROM households h_av WHERE h_av.id = u.household_id))")} AS avatar_url,
  COALESCE(
    CASE
      WHEN u.household_id IS NOT NULL THEN (SELECT h_av.public_trace_consent FROM households h_av WHERE h_av.id = u.household_id)
      ELSE u.public_avatar_consent
    END,
    false
  ) AS public_avatar_consent
`;

export interface LoginAttemptBucket {
  failures: number;
  lockedUntil: number;
  updatedAt: number;
}

export interface CccdCooldownBucket {
  failures: number;
  tier: number;
  lockedUntil: number;
  updatedAt: number;
}

export interface UserRow {
  id: number;
  full_name: string;
  username: string;
  email: string | null;
  google_sub: string | null;
  password_hash: string;
  role: Role;
  status: string;
  village_id: number | null;
  household_id: number | null;
  enterprise_id: number | null;
  assigned_commune: string | null;
  assigned_region: string | null;
  coop_code: string;
  two_factor_enabled: boolean;
  two_factor_secret: string | null;
  two_factor_backup_codes: unknown;
  two_factor_last_used_step: string | number | null;
  two_factor_failed_count: number;
  failed_login_count: number;
  locked_until: Date | null;
  token_version: number;
  avatar_url?: string | null;
  public_avatar_consent?: boolean;
}

export interface ClientMeta {
  ip?: string;
  userAgent?: string;
}

export interface SessionResult {
  user: AuthUser;
  permissions: Record<string, Action[]>;
}

export interface MfaChallengeResult {
  mfaRequired: true;
  challengeToken: string;
  username: string;
  fullName: string;
}

export interface IssuedTokens {
  accessToken: string;
  refreshToken: string;
  sessionId?: number;
}

export type LoginOutcome = (SessionResult & { tokens: IssuedTokens }) | MfaChallengeResult;

/** Refresh token không dùng được; controller bắt lỗi này để xóa cookie rồi trả 401. */
export class RefreshRejected extends AppException {
  constructor() {
    super(401, "Chưa đăng nhập hoặc phiên đã hết hạn.", "UNAUTHORIZED");
  }
}

export class AuthLockoutTracker {
  private readonly loginFailuresByIpUser = new Map<string, LoginAttemptBucket>();
  private readonly cccdCooldownByKey = new Map<string, CccdCooldownBucket>();

  private loginPairKey(ip: string | undefined, username: string): string {
    const cleanIp = (ip || "unknown").trim().toLowerCase();
    const cleanUser = username.normalize("NFC").trim().toLowerCase();
    return `${cleanIp}|${cleanUser}`;
  }

  /**
   * Giới hạn bộ nhớ của bảng đếm lỗi: ưu tiên xóa mục hết hạn, rồi mục chưa bị khóa cũ nhất; chỉ khi toàn bộ còn lại
   * đang bị khóa mới xóa mục sắp hết hạn khóa nhất. Kẻ tấn công không thể xả khóa của nạn nhân bằng cách bơm khóa mới.
   */
  private pruneMap<T extends { updatedAt: number; lockedUntil: number }>(map: Map<string, T>, maxAgeMs: number): void {
    if (map.size <= MAX_TRACKED_RATE_KEYS) return;
    const now = Date.now();
    for (const [k, v] of map) {
      if (v.lockedUntil <= now && now - v.updatedAt > maxAgeMs) {
        map.delete(k);
      }
    }
    if (map.size <= PRUNE_TARGET_RATE_KEYS) return;

    const unlocked = [...map].filter(([, v]) => v.lockedUntil <= now).sort((a, b) => a[1].updatedAt - b[1].updatedAt);
    for (const [k] of unlocked) {
      if (map.size <= PRUNE_TARGET_RATE_KEYS) return;
      map.delete(k);
    }

    if (map.size <= MAX_TRACKED_RATE_KEYS) return;
    const locked = [...map].sort((a, b) => a[1].lockedUntil - b[1].lockedUntil);
    for (const [k] of locked) {
      if (map.size <= MAX_TRACKED_RATE_KEYS) return;
      map.delete(k);
    }
  }

  isLoginPairLocked(ip: string | undefined, username: string): boolean {
    const key = this.loginPairKey(ip, username);
    const bucket = this.loginFailuresByIpUser.get(key);
    if (!bucket) return false;
    const now = Date.now();
    if (bucket.lockedUntil > now) return true;
    if (now - bucket.updatedAt > LOCK_MINUTES * 60_000) {
      this.loginFailuresByIpUser.delete(key);
    }
    return false;
  }

  recordLoginPairFailure(ip: string | undefined, username: string): void {
    const key = this.loginPairKey(ip, username);
    const now = Date.now();
    const existing = this.loginFailuresByIpUser.get(key);
    if (existing && existing.lockedUntil > now) {
      this.loginFailuresByIpUser.set(key, {
        failures: 0,
        lockedUntil: existing.lockedUntil,
        updatedAt: now,
      });
      return;
    }
    const baseFailures =
      existing && now - existing.updatedAt <= LOCK_MINUTES * 60_000 ? existing.failures : 0;
    const nextFailures = baseFailures + 1;
    const shouldLock = nextFailures >= MAX_FAILED_LOGINS;
    this.loginFailuresByIpUser.set(key, {
      failures: shouldLock ? 0 : nextFailures,
      lockedUntil: shouldLock ? now + LOCK_MINUTES * 60_000 : 0,
      updatedAt: now,
    });
    this.pruneMap(this.loginFailuresByIpUser, LOCK_MINUTES * 60_000);
  }

  clearLoginPairFailures(ip: string | undefined, username: string): void {
    this.loginFailuresByIpUser.delete(this.loginPairKey(ip, username));
  }

  isCccdResetLocked(ip: string | undefined, username: string, userId?: number): boolean {
    const now = Date.now();
    const cleanIp = (ip || "unknown").trim().toLowerCase();
    const cleanUser = username.normalize("NFC").trim().toLowerCase();
    const keys = [`pair:${cleanIp}|${cleanUser}`, `ip:${cleanIp}`];
    if (userId !== undefined) {
      keys.push(`acct:${userId}`);
    } else {
      keys.push(`uname:${cleanUser}`);
    }
    for (const k of keys) {
      const bucket = this.cccdCooldownByKey.get(k);
      if (bucket && bucket.lockedUntil > now) return true;
    }
    return false;
  }

  private bumpCccdBucket(key: string, threshold: number, now: number): number {
    const prev = this.cccdCooldownByKey.get(key);
    const stale = prev ? now - prev.updatedAt > 24 * 60 * 60_000 : true;
    const failures = (stale ? 0 : (prev?.failures ?? 0)) + 1;
    let tier = stale ? 0 : (prev?.tier ?? 0);
    let lockedUntil = prev?.lockedUntil && prev.lockedUntil > now ? prev.lockedUntil : 0;
    let lockMinutes = 0;

    if (failures >= threshold) {
      const tierIdx = Math.min(tier, CCCD_LOCK_TIERS_MINUTES.length - 1);
      lockMinutes = CCCD_LOCK_TIERS_MINUTES[tierIdx];
      lockedUntil = now + lockMinutes * 60_000;
      tier += 1;
      this.cccdCooldownByKey.set(key, { failures: 0, tier, lockedUntil, updatedAt: now });
    } else {
      this.cccdCooldownByKey.set(key, { failures, tier, lockedUntil, updatedAt: now });
    }
    return lockMinutes;
  }

  recordCccdResetFailure(ip: string | undefined, username: string, userId?: number): number {
    const now = Date.now();
    const cleanIp = (ip || "unknown").trim().toLowerCase();
    const cleanUser = username.normalize("NFC").trim().toLowerCase();
    const pairLock = this.bumpCccdBucket(`pair:${cleanIp}|${cleanUser}`, CCCD_MAX_FAILED_ATTEMPTS, now);
    const ipLock = this.bumpCccdBucket(`ip:${cleanIp}`, CCCD_IP_MAX_FAILED_ATTEMPTS, now);
    const acctLock = this.bumpCccdBucket(
      userId !== undefined ? `acct:${userId}` : `uname:${cleanUser}`,
      CCCD_MAX_FAILED_ATTEMPTS,
      now,
    );
    this.pruneMap(this.cccdCooldownByKey, 24 * 60 * 60_000);
    return Math.max(pairLock, ipLock, acctLock);
  }

  clearCccdResetFailures(ip: string | undefined, username: string, userId: number): void {
    const cleanIp = (ip || "unknown").trim().toLowerCase();
    const cleanUser = username.normalize("NFC").trim().toLowerCase();
    this.cccdCooldownByKey.delete(`pair:${cleanIp}|${cleanUser}`);
    this.cccdCooldownByKey.delete(`acct:${userId}`);
    this.cccdCooldownByKey.delete(`uname:${cleanUser}`);
  }
}

export async function assertActiveEnterpriseIfRequired(
  db: DatabaseService,
  user: { role: Role; enterprise_id: number | null },
): Promise<void> {
  if (user.role !== "enterprise" || !user.enterprise_id) return;
  const { rows } = await db.query<{ status: string }>(
    "SELECT status FROM enterprises WHERE id = $1 LIMIT 1",
    [user.enterprise_id],
  );
  if (rows[0]?.status !== "active") {
    throw new AppException(
      403,
      "Đơn vị doanh nghiệp liên kết hiện không còn hiệu lực hoạt động.",
      "ENTERPRISE_INACTIVE",
    );
  }
}

export function rowToAuthUser(user: UserRow, sessionId?: number | null): AuthUser {
  return {
    id: Number(user.id),
    fullName: user.full_name,
    username: user.username,
    email: user.email,
    role: user.role,
    villageId: user.village_id !== null && user.village_id !== undefined ? Number(user.village_id) : null,
    householdId: user.household_id !== null && user.household_id !== undefined ? Number(user.household_id) : null,
    enterpriseId: user.enterprise_id !== null && user.enterprise_id !== undefined ? Number(user.enterprise_id) : null,
    assignedCommune: user.assigned_commune ?? null,
    assignedRegion: user.assigned_region ?? null,
    coopCode: user.coop_code || "HTX-CUNE",
    twoFactorEnabled: Boolean(user.two_factor_enabled),
    avatarUrl: user.avatar_url ?? null,
    publicAvatarConsent: Boolean(user.public_avatar_consent),
    sessionId: sessionId ?? null,
  };
}

export function buildSessionResult(user: AuthUser): SessionResult {
  const permissions = permissionsFor(user.role);
  if (permissions["partner-inquiries"] && !isStaffInCuneCoopScope(user)) {
    delete permissions["partner-inquiries"];
  }
  return {
    user: {
      id: user.id,
      fullName: user.fullName,
      username: user.username,
      email: user.email ?? null,
      role: user.role,
      villageId: user.villageId,
      householdId: user.householdId,
      enterpriseId: user.enterpriseId ?? null,
      assignedCommune: user.assignedCommune ?? null,
      assignedRegion: user.assignedRegion ?? null,
      coopCode: user.coopCode || "HTX-CUNE",
      twoFactorEnabled: Boolean(user.twoFactorEnabled),
      avatarUrl: user.avatarUrl ?? null,
      publicAvatarConsent: Boolean(user.publicAvatarConsent),
      sessionId: user.sessionId ?? null,
    },
    permissions,
  };
}

export async function verifyGoogleIdTokenHelper(
  googleClientId: string | undefined,
  credential: string,
): Promise<{ email: string; sub: string }> {
  if (!googleClientId) {
    throw unauthorized("Đăng nhập Google chưa được kích hoạt trên hệ thống.");
  }
  const trimmed = typeof credential === "string" ? credential.trim() : "";
  if (!/^[A-Za-z0-9_-]{10,1024}\.[A-Za-z0-9_-]{10,2048}\.[A-Za-z0-9_-]{32,1024}$/.test(trimmed)) {
    throw unauthorized("Token Google không hợp lệ.");
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5_000);
  timer.unref?.();
  try {
    const url = `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(trimmed)}`;
    const res = await fetch(url, {
      method: "GET",
      headers: {
        Accept: "application/json",
        "Accept-Encoding": "gzip, deflate",
      },
      signal: controller.signal,
    });
    if (!res.ok) {
      throw unauthorized("Token đăng nhập Google không hợp lệ hoặc đã hết hạn.");
    }
    const payload = (await res.json()) as {
      sub?: string;
      iss?: string;
      aud?: string;
      azp?: string;
      iat?: string;
      exp?: string;
      email?: string;
      email_verified?: string | boolean;
    };
    if (payload.iss !== "https://accounts.google.com" && payload.iss !== "accounts.google.com") {
      throw unauthorized("Nguồn phát hành token Google không hợp lệ.");
    }
    if (payload.aud !== googleClientId) {
      throw unauthorized("Token Google không khớp ứng dụng (client_id).");
    }
    if (payload.azp && payload.azp !== googleClientId) {
      throw unauthorized("Token Google không hợp lệ.");
    }
    const expSec = Number(payload.exp ?? 0);
    if (!Number.isFinite(expSec) || expSec * 1000 <= Date.now()) {
      throw unauthorized("Token đăng nhập Google đã hết hạn.");
    }
    if (payload.iat !== undefined) {
      const iatSec = Number(payload.iat);
      if (!Number.isFinite(iatSec) || iatSec * 1000 > Date.now() + 120_000) {
        throw unauthorized("Thời điểm phát hành token Google không hợp lệ.");
      }
    }
    const cleanSub = typeof payload.sub === "string" ? payload.sub.trim() : "";
    if (!cleanSub || cleanSub.length > 128) {
      throw unauthorized("Token Google thiếu định danh tài khoản.");
    }
    const emailVerified = payload.email_verified === true || payload.email_verified === "true";
    if (!payload.email || !emailVerified) {
      throw unauthorized("Tài khoản Google chưa xác minh địa chỉ email.");
    }
    return { email: payload.email.trim().toLowerCase(), sub: cleanSub };
  } catch (error) {
    if (error instanceof AppException) throw error;
    throw unauthorized("Không xác thực được thông tin đăng nhập với Google.");
  } finally {
    clearTimeout(timer);
  }
}

export async function loadGoogleConfigHelper(opts: {
  db: DatabaseService;
  googleClientId?: string;
  isProduction: boolean;
  allowDevDemoLogin: boolean;
}) {
  if (opts.googleClientId) {
    return {
      mode: "oauth" as const,
      clientId: opts.googleClientId,
      demoAccounts: [],
    };
  }
  if (!opts.isProduction && opts.allowDevDemoLogin) {
    const { rows } = await opts.db.query<{
      id: number;
      full_name: string;
      username: string;
      email: string;
      village_name: string | null;
      household_code: string | null;
    }>(
      `SELECT u.id, u.full_name, u.username, u.email,
              v.name AS village_name, h.code AS household_code
       FROM users u
       LEFT JOIN households h ON h.id = u.household_id
       LEFT JOIN villages v ON v.id = COALESCE(u.village_id, h.village_id)
       WHERE u.role = 'farmer' AND u.status = 'active' AND u.household_id IS NOT NULL AND u.email IS NOT NULL
       ORDER BY u.id ASC
       LIMIT 6`,
    );
    return {
      mode: "demo" as const,
      clientId: null,
      demoAccounts: rows.map((r) => ({
        id: r.id,
        fullName: r.full_name,
        username: r.username,
        email: r.email,
        villageName: r.village_name,
        householdCode: r.household_code,
      })),
    };
  }
  return {
    mode: "disabled" as const,
    clientId: null,
    demoAccounts: [],
  };
}

export async function revokeAllUserSessions(
  db: DatabaseService,
  notifications: NotificationsService,
  userId: number,
): Promise<void> {
  await Promise.all([
    db.query("UPDATE users SET token_version = token_version + 1 WHERE id = $1", [userId]),
    db.query(
      "UPDATE refresh_tokens SET revoked_at = now(), revoked_reason = 'security' WHERE user_id = $1 AND revoked_at IS NULL",
      [userId],
    ),
  ]);
  notifications.disconnectUserStreams(userId);
}

export async function issueUserSession(
  deps: {
    db: DatabaseService;
    tokens: TokensService;
    refreshTtlDays: number;
    notifications?: NotificationsService;
  },
  userId: number,
  meta: ClientMeta,
  knownTokenVersion?: number,
  familyStartedAt?: Date,
): Promise<IssuedTokens> {
  const refresh = deps.tokens.newRefreshToken();
  let tokenVersion = knownTokenVersion;
  if (tokenVersion === undefined) {
    const vRes = await deps.db.query<{ token_version: number }>(
      "SELECT token_version FROM users WHERE id = $1",
      [userId],
    );
    tokenVersion = vRes.rows[0]?.token_version ?? 0;
  }
  // Chỉ dọn các dòng hết hạn tự nhiên: giữ refresh token đã thu hồi tới hết TTL để còn phát hiện dùng lại token bị đánh cắp.
  await deps.db.query(
    `DELETE FROM refresh_tokens
     WHERE user_id = $1 AND expires_at < now()`,
    [userId],
  );
  const ins = await deps.db.query<{ id: number }>(
    `INSERT INTO refresh_tokens (user_id, token_hash, family_started_at, expires_at, user_agent, ip, last_used_at)
     VALUES (
       $1,
       $2,
       COALESCE($6::timestamptz, now()),
       LEAST(
         COALESCE($6::timestamptz, now()) + make_interval(days => $7),
         now() + make_interval(days => $3)
       ),
       $4,
       $5,
       now()
     )
     RETURNING id`,
    [
      userId,
      refresh.hash,
      deps.refreshTtlDays,
      meta.userAgent?.slice(0, 300) ?? null,
      meta.ip ?? null,
      familyStartedAt ?? null,
      MAX_SESSION_FAMILY_DAYS,
    ],
  );
  const sessionId = Number(ins.rows[0].id);

  // Giới hạn tối đa 10 phiên đang hoạt động trên mỗi tài khoản; thu hồi các phiên cũ nhất vượt ngưỡng.
  const overflowRevoked = await deps.db.query<{ id: number }>(
    `UPDATE refresh_tokens
     SET revoked_at = now(), revoked_reason = 'logout'
     WHERE user_id = $1
       AND revoked_at IS NULL
       AND expires_at > now()
       AND id NOT IN (
         SELECT id
         FROM refresh_tokens
         WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > now()
         ORDER BY last_used_at DESC, id DESC
         LIMIT $2
       )
     RETURNING id`,
    [userId, MAX_ACTIVE_SESSIONS_PER_USER],
  );
  if (deps.notifications) {
    for (const r of overflowRevoked.rows) {
      deps.notifications.disconnectUserStreams(userId, {
        onlySessionId: Number(r.id),
        reason: "remote_logout",
      });
    }
    if (!familyStartedAt) {
      deps.notifications.emitSessionsSync(userId, { excludeSessionId: sessionId });
    }
  }

  return {
    accessToken: await deps.tokens.signAccessToken(userId, tokenVersion, sessionId),
    refreshToken: refresh.token,
    sessionId,
  };
}

export async function refreshUserSessionFlow(
  deps: {
    db: DatabaseService;
    tokens: TokensService;
    audit: AuditService;
    notifications: NotificationsService;
    refreshTtlDays: number;
  },
  token: string | undefined,
  meta: ClientMeta,
): Promise<IssuedTokens> {
  if (!token || typeof token !== "string" || token.length < 16 || token.length > 512) {
    throw new RefreshRejected();
  }

  const { rows } = await deps.db.query<{
    id: number;
    user_id: number;
    expires_at: Date;
    revoked_at: Date | null;
    revoked_reason: string | null;
    reuse_handled: boolean;
    family_started_at: Date;
    ip: string | null;
    user_agent: string | null;
    status: string;
    role: Role;
    enterprise_id: number | null;
    enterprise_status: string | null;
    token_version: number;
    full_name: string;
    username: string;
  }>(
    `SELECT rt.id, rt.user_id, rt.expires_at, rt.revoked_at, rt.revoked_reason,
            rt.reuse_handled, rt.family_started_at, rt.ip, rt.user_agent,
            u.status, u.role, u.enterprise_id, ent.status AS enterprise_status,
            u.token_version, u.full_name, u.username
     FROM refresh_tokens rt
     JOIN users u ON u.id = rt.user_id
     LEFT JOIN enterprises ent ON ent.id = u.enterprise_id
     WHERE rt.token_hash = $1`,
    [deps.tokens.hashToken(token)],
  );
  const row = rows[0];
  if (!row) throw new RefreshRejected();

  if (row.revoked_at) {
    // Chỉ phát hiện đánh cắp chuỗi xoay vòng khi token bị thu hồi do chính cơ chế 'rotated'.
    // Các phiên kết thúc chủ động ('logout', 'security' hoặc dữ liệu cũ NULL) trả 401 bình thường, tránh khóa oan các thiết bị khác.
    if (row.revoked_reason !== "rotated") {
      throw new RefreshRejected();
    }
    const withinGrace =
      Date.now() - new Date(row.revoked_at).getTime() <= REUSE_GRACE_MS &&
      Boolean(row.ip) &&
      Boolean(meta.ip) &&
      row.ip === meta.ip;
    if (!withinGrace && !row.reuse_handled) {
      const claimed = await deps.db.query<{ id: number }>(
        "UPDATE refresh_tokens SET reuse_handled = true WHERE id = $1 AND reuse_handled = false RETURNING id",
        [row.id],
      );
      if ((claimed.rowCount ?? 0) > 0) {
        await revokeAllUserSessions(deps.db, deps.notifications, row.user_id);
        await deps.audit.write(
          { ip: meta.ip },
          {
            action: "Cảnh báo bảo mật",
            object: "Phiên đăng nhập",
            detail: "Phát hiện dùng lại refresh token đã thu hồi; đã thu hồi toàn bộ phiên.",
          },
          { id: row.user_id, name: row.full_name },
        );
        const reuseUserNotice = {
          kind: "system" as const,
          title: "Cảnh báo bảo mật: Đã thu hồi phiên đăng nhập bất thường",
          body: "Hệ thống phát hiện mã phiên đăng nhập cũ bị sử dụng lại bất thường nên đã tự động đăng xuất toàn bộ thiết bị để bảo vệ tài khoản của bạn.",
          link: "/login",
        };
        if (row.role === "farmer") {
          await deps.notifications.notifyUsers([row.user_id], reuseUserNotice);
        } else {
          const reuseTasks: Promise<unknown>[] = [
            deps.notifications.notifyRoles(["admin", "htx_head"], {
              kind: "system",
              title: "Cảnh báo bảo mật: Phát hiện dùng lại refresh token đã thu hồi",
              body: `Tài khoản ${row.full_name} (${row.username}) vừa được thu hồi toàn bộ phiên do phát hiện dùng lại refresh token cũ ngoài cửa sổ cho phép.`,
              link: "/admin?section=system&sub=audit",
            }),
          ];
          if (row.role !== "admin" && row.role !== "htx_head") {
            reuseTasks.push(deps.notifications.notifyUsers([row.user_id], reuseUserNotice));
          }
          await Promise.all(reuseTasks);
        }
      }
    }
    throw new RefreshRejected();
  }

  const familyStartedAt = new Date(row.family_started_at);
  const maxAbsoluteExpires = new Date(familyStartedAt.getTime() + MAX_SESSION_FAMILY_DAYS * 24 * 60 * 60_000);
  const now = Date.now();
  if (maxAbsoluteExpires.getTime() <= now) {
    await deps.db.query(
      "UPDATE refresh_tokens SET revoked_at = now(), revoked_reason = 'logout' WHERE id = $1 AND revoked_at IS NULL",
      [row.id],
    );
    throw new RefreshRejected();
  }
  if (
    new Date(row.expires_at).getTime() <= now ||
    row.status !== "active" ||
    (row.role === "enterprise" && row.enterprise_id !== null && row.enterprise_status !== "active")
  ) {
    throw new RefreshRejected();
  }

  if (!isSessionAgentCompatible(row.user_agent, meta.userAgent)) {
    await revokeAllUserSessions(deps.db, deps.notifications, row.user_id);
    const actualFp = computeSessionAgentFingerprint(meta.userAgent);
    await deps.audit.write(
      { ip: meta.ip },
      {
        action: "Chặn đánh cắp phiên đăng nhập",
        object: row.username,
        detail: `Thu hồi toàn bộ phiên do refresh token bị sử dụng từ thiết bị khác - Thiết bị: ${actualFp}`,
      },
      { id: row.user_id, name: row.full_name },
    );
    const mismatchUserNotice = {
      kind: "system" as const,
      title: "Cảnh báo bảo mật: Đã thu hồi phiên đăng nhập bất thường",
      body: "Hệ thống phát hiện phiên đăng nhập của bạn được làm mới từ môi trường khác với lúc đăng nhập nên đã tự động đăng xuất toàn bộ thiết bị để bảo vệ tài khoản.",
      link: "/login",
    };
    if (row.role === "farmer") {
      await deps.notifications.notifyUsers([row.user_id], mismatchUserNotice);
    } else {
      const mismatchTasks: Promise<unknown>[] = [
        deps.notifications.notifyRoles(["admin", "htx_head"], {
          kind: "system",
          title: "Cảnh báo bảo mật: Chặn nghi vấn đánh cắp refresh token",
          body: `Tài khoản ${row.full_name} (${row.username}) vừa được thu hồi toàn bộ phiên do phát hiện làm mới phiên từ môi trường lạ (${actualFp}).`,
          link: "/admin?section=system&sub=audit",
        }),
      ];
      if (row.role !== "admin" && row.role !== "htx_head") {
        mismatchTasks.push(deps.notifications.notifyUsers([row.user_id], mismatchUserNotice));
      }
      await Promise.all(mismatchTasks);
    }
    throw new RefreshRejected();
  }

  const revoked = await deps.db.query(
    "UPDATE refresh_tokens SET revoked_at = now(), revoked_reason = 'rotated' WHERE id = $1 AND revoked_at IS NULL",
    [row.id],
  );
  if (revoked.rowCount === 0) {
    throw new RefreshRejected();
  }
  const issued = await issueUserSession(deps, row.user_id, meta, row.token_version, familyStartedAt);
  if (issued.sessionId) {
    deps.notifications.rotateUserStreamSession(Number(row.user_id), Number(row.id), issued.sessionId);
  }
  return issued;
}

export async function logoutUserSessionFlow(
  deps: {
    db: DatabaseService;
    tokens: TokensService;
    notifications: NotificationsService;
  },
  refreshToken: string | undefined,
  accessToken?: string,
): Promise<void> {
  if (refreshToken && typeof refreshToken === "string" && refreshToken.length >= 16 && refreshToken.length <= 512) {
    const revoked = await deps.db.query<{ id: number; user_id: number }>(
      "UPDATE refresh_tokens SET revoked_at = now(), revoked_reason = 'logout' WHERE token_hash = $1 AND revoked_at IS NULL RETURNING id, user_id",
      [deps.tokens.hashToken(refreshToken)],
    );
    if (revoked.rows[0]) {
      deps.notifications.disconnectUserStreams(Number(revoked.rows[0].user_id), {
        onlySessionId: Number(revoked.rows[0].id),
        reason: "self_logout",
      });
    }
  }

  if (accessToken && typeof accessToken === "string" && accessToken.length >= 16 && accessToken.length <= 4096) {
    const verified = await deps.tokens.verifyAccessToken(accessToken);
    if (verified?.sessionId) {
      await deps.db.query(
        "UPDATE refresh_tokens SET revoked_at = now(), revoked_reason = 'logout' WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL",
        [verified.sessionId, verified.userId],
      );
      deps.notifications.disconnectUserStreams(verified.userId, {
        onlySessionId: verified.sessionId,
        reason: "self_logout",
      });
    }
  }
}

export async function listUserSessions(db: DatabaseService, user: AuthUser) {
  const { rows } = await db.query<{
    id: number;
    ip: string | null;
    user_agent: string | null;
    created_at: Date;
    last_used_at: Date;
    expires_at: Date;
  }>(
    `SELECT id, ip, user_agent, created_at, last_used_at, expires_at
     FROM refresh_tokens
     WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > now()
     ORDER BY (id = COALESCE($2::bigint, -1)) DESC, last_used_at DESC, id DESC
     LIMIT 30`,
    [user.id, user.sessionId ?? null],
  );
  return {
    data: rows.map((r) => ({
      id: Number(r.id),
      ip: r.ip,
      userAgent: r.user_agent,
      createdAt: r.created_at,
      lastUsedAt: r.last_used_at,
      expiresAt: r.expires_at,
      isCurrent: user.sessionId !== undefined && user.sessionId !== null && Number(r.id) === Number(user.sessionId),
    })),
  };
}

export async function revokeSingleUserSession(
  deps: {
    db: DatabaseService;
    audit: AuditService;
    notifications: NotificationsService;
  },
  user: AuthUser,
  sessionId: number,
  ip?: string,
) {
  const res = await deps.db.query<{ ip: string | null; user_agent: string | null }>(
    `UPDATE refresh_tokens
     SET revoked_at = now(), revoked_reason = 'logout'
     WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL
     RETURNING ip, user_agent`,
    [sessionId, user.id],
  );
  if ((res.rowCount ?? 0) === 0) {
    throw notFound("Phiên đăng nhập không tồn tại hoặc đã kết thúc.");
  }
  const revokedCurrent =
    user.sessionId !== undefined && user.sessionId !== null && Number(sessionId) === Number(user.sessionId);
  deps.notifications.disconnectUserStreams(user.id, {
    onlySessionId: sessionId,
    reason: revokedCurrent ? "self_logout" : "remote_logout",
  });
  await deps.audit.write(
    { ip, user },
    {
      action: "Đăng xuất từ xa thiết bị",
      object: `Phiên #${sessionId}`,
      detail: res.rows[0]?.ip ? `IP thiết bị: ${res.rows[0].ip}` : undefined,
    },
  );
  return {
    ok: true as const,
    revokedCurrent,
  };
}

export async function revokeOtherUserSessions(
  deps: {
    db: DatabaseService;
    audit: AuditService;
    notifications: NotificationsService;
  },
  user: AuthUser,
  ip?: string,
) {
  if (!user.sessionId) {
    const res = await deps.db.query(
      `UPDATE refresh_tokens SET revoked_at = now(), revoked_reason = 'security' WHERE user_id = $1 AND revoked_at IS NULL`,
      [user.id],
    );
    deps.notifications.disconnectUserStreams(user.id, { reason: "remote_logout" });
    return { ok: true as const, revokedCount: res.rowCount ?? 0 };
  }
  const res = await deps.db.query(
    `UPDATE refresh_tokens
     SET revoked_at = now(), revoked_reason = 'security'
     WHERE user_id = $1 AND id <> $2 AND revoked_at IS NULL`,
    [user.id, user.sessionId],
  );
  deps.notifications.disconnectUserStreams(user.id, {
    exceptSessionId: user.sessionId,
    reason: "remote_logout",
  });
  await deps.audit.write(
    { ip, user },
    { action: "Đăng xuất từ xa các thiết bị khác", object: user.username, detail: `${res.rowCount ?? 0} phiên` },
  );
  return { ok: true as const, revokedCount: res.rowCount ?? 0 };
}
