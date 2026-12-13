import { randomBytes, timingSafeEqual } from "node:crypto";
import bcrypt from "bcryptjs";
import type { AuditService } from "../audit/audit.service";
import { isSealed, openString, sealString, type TwoFactorKeyring } from "../common/crypto/secret-box";
import {
  buildOtpAuthUrl,
  generateBackupCodes,
  generateTotpCode,
  generateTotpSecret,
  hashBackupCode,
  hashBackupCodeV2,
  verifyTotpCode,
} from "../common/crypto/totp";
import { AppException, badRequest, unauthorized } from "../common/errors/app.exception";
import type { DatabaseService } from "../database/database.service";
import type { NotificationsService } from "../notifications/notifications.service";
import type { AuthUser } from "./auth-user";
import type { DisableTwoFactorDto, EnableTwoFactorDto, VerifyOtpChallengeDto } from "./dto/auth.dto";
import { isSessionAgentCompatible } from "./security-defense.service";
import type { TokensService } from "./tokens.service";
import {
  LOCK_MINUTES,
  MAX_FAILED_LOGINS,
  USER_AUTH_COLUMNS,
  assertActiveEnterpriseIfRequired,
  type ClientMeta,
  type IssuedTokens,
  type MfaChallengeResult,
  type SessionResult,
  type UserRow,
} from "./auth-session.helper";

export const OTP_CHALLENGE_TTL_MIN = 5;
export const MAX_OTP_CHALLENGE_ATTEMPTS = 5;
/** Ngưỡng nhập sai OTP cấp người dùng (cộng dồn qua mọi phiên thử thách); mỗi lần chạm ngưỡng khóa lâu gấp đôi. */
export const MAX_OTP_USER_FAILURES = 5;
export const OTP_LOCK_MAX_MINUTES = 1440;
export const MAX_PASSWORD_UTF8_BYTES = 72;

// Băm giả để thời gian phản hồi không lộ việc tài khoản có tồn tại hay không.
export const DUMMY_HASH = bcrypt.hashSync("không-phải-mật-khẩu-thật", 12);

export function normalizePasswordInput(raw: string): string {
  const normalized = raw.normalize("NFC");
  if (Buffer.byteLength(normalized, "utf8") > MAX_PASSWORD_UTF8_BYTES) {
    throw badRequest("Mật khẩu tối đa 72 byte UTF-8.");
  }
  return normalized;
}

export function normalizePersonName(raw: string): string {
  return raw.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();
}

export function constantTimeEqualStr(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

export function generateSecureChallengeToken(): string {
  return randomBytes(32).toString("base64url");
}

export function totpAad(userId: number): string {
  return `puc-totp-secret:${Number(userId)}`;
}

/** Mã hóa khóa TOTP bằng khóa chính AES-256-GCM, ràng buộc với id người dùng. */
export function sealTotpSecret(keyring: TwoFactorKeyring, userId: number, secretBase32: string): string {
  return sealString(keyring.encryptionKeys[0], secretBase32, totpAad(userId));
}

/**
 * Giải mã khóa TOTP đã lưu; chấp nhận giá trị Base32 dạng rõ cũ (cần mã hóa lại) và bản mã của khóa dự phòng
 * (cần mã hóa lại bằng khóa chính). Trả null khi không giải mã được (sai khóa hoặc dữ liệu bị sửa đổi).
 */
export function openTotpSecret(
  keyring: TwoFactorKeyring,
  userId: number,
  stored: string | null,
): { secret: string; needsRewrap: boolean } | null {
  if (!stored) return null;
  if (!isSealed(stored)) {
    return /^[A-Z2-7]+=*$/i.test(stored.trim()) ? { secret: stored.trim(), needsRewrap: true } : null;
  }
  const keys = keyring.encryptionKeys;
  for (let i = 0; i < keys.length; i++) {
    try {
      return { secret: openString(keys[i], stored, totpAad(userId)), needsRewrap: i > 0 };
    } catch {
      // Thử khóa kế tiếp trong bộ khóa.
    }
  }
  return null;
}

export function matchTotpStep(
  secretBase32: string,
  rawCode: string,
  windowSteps = 1,
  nowMs = Date.now(),
): number | null {
  const clean = rawCode.replace(/\s+/g, "");
  if (!/^[0-9]{6}$/.test(clean)) return null;
  if (!verifyTotpCode(secretBase32, clean, windowSteps, nowMs)) return null;
  const baseStep = Math.floor(nowMs / 30_000);
  const candidateBuf = Buffer.from(clean, "utf8");
  let matchedStep: number | null = null;
  for (let delta = -windowSteps; delta <= windowSteps; delta++) {
    const step = baseStep + delta;
    const expected = generateTotpCode(secretBase32, step * 30_000);
    const expectedBuf = Buffer.from(expected, "utf8");
    if (expectedBuf.length === candidateBuf.length && timingSafeEqual(expectedBuf, candidateBuf)) {
      matchedStep = step;
    }
  }
  return matchedStep;
}

export function hashBackupCodeForUser(keyring: TwoFactorKeyring, userId: number, code: string): string {
  return hashBackupCodeV2(keyring.backupHmacKeys[0], Number(userId), code);
}

/** Mọi dạng băm hợp lệ của một mã dự phòng: HMAC v2 theo từng khóa trong bộ khóa và SHA-256 v1 cũ. */
export function backupCodeCandidates(keyring: TwoFactorKeyring, userId: number, code: string): string[] {
  return [
    ...keyring.backupHmacKeys.map((key) => hashBackupCodeV2(key, Number(userId), code)),
    hashBackupCode(code),
  ];
}

/** Mã hóa lại (lazy migration) khóa TOTP dạng rõ hoặc khóa cũ sau khi người dùng xác thực thành công. */
export async function rewrapTotpSecretInDb(
  db: DatabaseService,
  keyring: TwoFactorKeyring,
  userId: number,
  previousStored: string,
  secretBase32: string,
): Promise<void> {
  await db
    .query("UPDATE users SET two_factor_secret = $2 WHERE id = $1 AND two_factor_secret = $3", [
      userId,
      sealTotpSecret(keyring, userId, secretBase32),
      previousStored,
    ])
    .catch(() => undefined);
}

/**
 * Ghi nhận nhập sai OTP ở cấp người dùng (không phụ thuộc phiên thử thách). Mỗi lần chạm bội số ngưỡng sẽ đặt
 * `locked_until` với thời gian tăng gấp đôi (15, 30, 60 phút..., tối đa 24 giờ) và vô hiệu các thử thách đang mở.
 */
export async function recordOtpFailureInDb(db: DatabaseService, userId: number): Promise<boolean> {
  const { rows } = await db.query<{ locked: boolean }>(
    `UPDATE users
     SET two_factor_failed_count = two_factor_failed_count + 1,
         locked_until = CASE
           WHEN (two_factor_failed_count + 1) % $2::int = 0 THEN GREATEST(
             COALESCE(locked_until, now()),
             now() + make_interval(mins => LEAST(
               $4::int,
               $3::int * (2 ^ LEAST(10, ((two_factor_failed_count + 1) / $2::int) - 1))::int
             ))
           )
           ELSE locked_until
         END
     WHERE id = $1
     RETURNING (locked_until IS NOT NULL AND locked_until > now()) AS locked`,
    [userId, MAX_OTP_USER_FAILURES, LOCK_MINUTES, OTP_LOCK_MAX_MINUTES],
  );
  const locked = Boolean(rows[0]?.locked);
  if (locked) {
    await db.query(
      "UPDATE auth_otp_challenges SET consumed_at = now() WHERE user_id = $1 AND consumed_at IS NULL",
      [userId],
    );
  }
  return locked;
}

export async function createOtpChallengeFlow(
  deps: {
    db: DatabaseService;
    tokens: TokensService;
    audit: AuditService;
  },
  user: UserRow,
  authMethod: "password" | "google",
  meta: ClientMeta,
): Promise<MfaChallengeResult> {
  const rawToken = generateSecureChallengeToken();
  const tokenHash = deps.tokens.hashToken(rawToken);
  // Khóa theo dòng người dùng để hai lượt đăng nhập song song không thể cùng chèn 2 thử thách còn hiệu lực.
  const client = await deps.db.pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT 1 FROM users WHERE id = $1 FOR UPDATE", [user.id]);
    await client.query(`DELETE FROM auth_otp_challenges WHERE user_id = $1`, [user.id]);
    await client.query(
      `INSERT INTO auth_otp_challenges (challenge_token_hash, user_id, auth_method, expires_at, ip, user_agent)
       VALUES ($1, $2, $3, now() + make_interval(mins => $4), $5, $6)`,
      [tokenHash, user.id, authMethod, OTP_CHALLENGE_TTL_MIN, meta.ip ?? null, meta.userAgent?.slice(0, 300) ?? null],
    );
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
  await deps.audit.write(
    { ip: meta.ip },
    {
      action: "Yêu cầu xác thực 2 lớp OTP",
      object: user.username,
      detail: `Phương thức bước 1: ${authMethod === "google" ? "Tài khoản Google" : "Mật khẩu tài khoản"}`,
    },
    { id: user.id, name: user.full_name },
  );
  return {
    mfaRequired: true,
    challengeToken: rawToken,
    username: user.username,
    fullName: user.full_name,
  };
}

export async function verifyOtpLoginFlow(
  deps: {
    db: DatabaseService;
    tokens: TokensService;
    audit: AuditService;
    keyring: TwoFactorKeyring;
    issueSession: (userId: number, meta: ClientMeta, knownTokenVersion?: number) => Promise<IssuedTokens>;
    rowToAuthUser: (user: UserRow, sessionId?: number | null) => AuthUser;
    sessionOf: (user: AuthUser) => SessionResult;
  },
  dto: VerifyOtpChallengeDto,
  meta: ClientMeta,
): Promise<SessionResult & { tokens: IssuedTokens }> {
  const tokenHash = deps.tokens.hashToken(dto.challengeToken.trim());
  const { rows } = await deps.db.query<
    {
      challenge_id: number;
      expires_at: Date;
      attempts: number;
      consumed_at: Date | null;
      auth_method: string;
      challenge_ua: string | null;
    } & UserRow
  >(
    `SELECT c.id AS challenge_id, c.expires_at, c.attempts, c.consumed_at, c.auth_method,
            c.user_agent AS challenge_ua,
            ${USER_AUTH_COLUMNS}
     FROM auth_otp_challenges c
     JOIN users u ON u.id = c.user_id
     WHERE c.challenge_token_hash = $1
     LIMIT 1`,
    [tokenHash],
  );
  const row = rows[0];
  if (
    !row ||
    row.consumed_at !== null ||
    row.expires_at.getTime() <= Date.now() ||
    row.attempts >= MAX_OTP_CHALLENGE_ATTEMPTS
  ) {
    throw unauthorized("Phiên xác thực OTP đã hết hạn hoặc không hợp lệ. Vui lòng đăng nhập lại.");
  }
  if (row.challenge_ua && !isSessionAgentCompatible(row.challenge_ua, meta.userAgent)) {
    await deps.db.query("UPDATE auth_otp_challenges SET consumed_at = now() WHERE id = $1 AND consumed_at IS NULL", [
      row.challenge_id,
    ]);
    await deps.audit.write(
      { ip: meta.ip },
      {
        action: "Chặn đánh cắp phiên xác thực OTP",
        object: row.username,
        detail: "Phát hiện gửi mã OTP từ công cụ hoặc thiết bị khác với bước đăng nhập đầu tiên.",
      },
      { id: row.id, name: row.full_name },
    );
    throw unauthorized("Phiên xác thực OTP không khớp thiết bị khởi tạo. Vui lòng đăng nhập lại.");
  }
  if (row.locked_until && row.locked_until.getTime() > Date.now()) {
    throw new AppException(
      429,
      "Tài khoản tạm khóa do nhập sai mã xác thực nhiều lần. Vui lòng thử lại sau.",
      "ACCOUNT_LOCKED",
    );
  }
  if (row.status !== "active" || !row.two_factor_enabled || !row.two_factor_secret) {
    throw unauthorized("Tài khoản không khả dụng cho xác thực 2 lớp.");
  }
  await assertActiveEnterpriseIfRequired(deps.db, row);
  const opened = openTotpSecret(deps.keyring, row.id, row.two_factor_secret);
  if (!opened) {
    throw unauthorized(
      "Không đọc được khóa xác thực 2 lớp của tài khoản. Vui lòng liên hệ quản trị viên để đặt lại.",
    );
  }

  const cleanCode = dto.code.replace(/[\s-]/g, "").toUpperCase();
  let verified = false;
  let usedBackupCode = false;
  let usedTotpStep: number | null = null;
  let replayDetected = false;
  let challengeAlreadyConsumed = false;

  const client = await deps.db.pool.connect();
  try {
    await client.query("BEGIN");
    const lockedChallenge = await client.query<{
      consumed_at: Date | null;
      expires_at: Date;
      attempts: number;
    }>("SELECT consumed_at, expires_at, attempts FROM auth_otp_challenges WHERE id = $1 FOR UPDATE", [
      row.challenge_id,
    ]);
    const curChallenge = lockedChallenge.rows[0];
    if (
      !curChallenge ||
      curChallenge.consumed_at !== null ||
      curChallenge.expires_at.getTime() <= Date.now() ||
      curChallenge.attempts >= MAX_OTP_CHALLENGE_ATTEMPTS
    ) {
      challengeAlreadyConsumed = true;
    } else if (/^[0-9]{6}$/.test(cleanCode)) {
      const matchedStep = matchTotpStep(opened.secret, cleanCode, 1);
      const lastUsedStep =
        row.two_factor_last_used_step !== null && row.two_factor_last_used_step !== undefined
          ? Number(row.two_factor_last_used_step)
          : null;
      if (matchedStep !== null && (lastUsedStep === null || matchedStep > lastUsedStep)) {
        // Chiếm bước thời gian nguyên tử: hai yêu cầu song song cùng mã chỉ một yêu cầu thắng.
        const stepClaimed = await client.query(
          `UPDATE users
           SET two_factor_last_used_step = $2
           WHERE id = $1 AND (two_factor_last_used_step IS NULL OR two_factor_last_used_step < $2)`,
          [row.id, matchedStep],
        );
        if ((stepClaimed.rowCount ?? 0) > 0) {
          verified = true;
          usedTotpStep = matchedStep;
        } else {
          replayDetected = true;
        }
      } else if (matchedStep !== null) {
        replayDetected = true;
      }
    } else if (/^[0-9A-Z]{8}$/.test(cleanCode)) {
      // Tiêu thụ mã dự phòng một lần nguyên tử ngay trong SQL (jsonb - text[] kèm điều kiện ?|), trước khi cấp phiên:
      // hai yêu cầu song song dùng cùng một mã thì chỉ đúng một yêu cầu xóa được mã (rowCount = 1), không ghi đè mảng cũ.
      const consumedBackup = await client.query(
        `UPDATE users
         SET two_factor_backup_codes = two_factor_backup_codes - $2::text[]
         WHERE id = $1 AND two_factor_enabled = true AND two_factor_backup_codes ?| $2::text[]`,
        [row.id, backupCodeCandidates(deps.keyring, row.id, cleanCode)],
      );
      if ((consumedBackup.rowCount ?? 0) > 0) {
        verified = true;
        usedBackupCode = true;
      }
    }

    if (verified) {
      const consumed = await client.query(
        `UPDATE auth_otp_challenges SET consumed_at = now() WHERE id = $1 AND consumed_at IS NULL`,
        [row.challenge_id],
      );
      if ((consumed.rowCount ?? 0) === 0) {
        await client.query("ROLLBACK");
        challengeAlreadyConsumed = true;
        verified = false;
      } else {
        await client.query("COMMIT");
      }
    } else {
      await client.query("COMMIT");
    }
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }

  if (challengeAlreadyConsumed) {
    throw unauthorized("Phiên xác thực OTP đã hết hạn hoặc không hợp lệ. Vui lòng đăng nhập lại.");
  }

  if (!verified) {
    await deps.db.query(
      `UPDATE auth_otp_challenges
       SET attempts = attempts + 1,
           consumed_at = CASE WHEN attempts + 1 >= $2 THEN now() ELSE consumed_at END
       WHERE id = $1`,
      [row.challenge_id, MAX_OTP_CHALLENGE_ATTEMPTS],
    );
    const locked = await recordOtpFailureInDb(deps.db, row.id);
    await deps.audit.write(
      { ip: meta.ip },
      {
        action: "Xác thực OTP bước 2 thất bại",
        object: row.username,
        detail: locked
          ? "Nhập sai mã quá số lần cho phép; đã khóa tạm tài khoản."
          : replayDetected
            ? "Phát hiện phát lại mã OTP đã sử dụng."
            : undefined,
      },
      { id: row.id, name: row.full_name },
    );
    if (locked) {
      throw new AppException(
        429,
        "Tài khoản tạm khóa do nhập sai mã xác thực nhiều lần. Vui lòng thử lại sau.",
        "ACCOUNT_LOCKED",
      );
    }
    if (replayDetected) {
      throw unauthorized("Mã xác thực OTP này đã được sử dụng. Vui lòng đợi mã mới trên ứng dụng xác thực.");
    }
    throw unauthorized("Mã xác thực OTP không đúng hoặc đã được sử dụng. Vui lòng kiểm tra lại ứng dụng xác thực.");
  }

  await deps.db.query(
    `UPDATE users
     SET last_login_at = now(), two_factor_failed_count = 0, failed_login_count = 0, locked_until = NULL
     WHERE id = $1`,
    [row.id],
  );
  if (usedTotpStep !== null && opened.needsRewrap) {
    await rewrapTotpSecretInDb(deps.db, deps.keyring, row.id, row.two_factor_secret, opened.secret);
  }

  const tokens = await deps.issueSession(row.id, meta, row.token_version);
  const authUser = deps.rowToAuthUser(row, tokens.sessionId);
  await deps.audit.write(
    { ip: meta.ip, user: authUser },
    {
      action: usedBackupCode ? "Đăng nhập 2 lớp bằng mã dự phòng" : "Đăng nhập 2 lớp bằng mã OTP",
      object: row.username,
    },
  );

  return { ...deps.sessionOf(authUser), tokens };
}

export async function setupTwoFactorFlow(
  deps: { db: DatabaseService; keyring: TwoFactorKeyring },
  user: AuthUser,
) {
  const { rows } = await deps.db.query<{ two_factor_enabled: boolean }>(
    `SELECT two_factor_enabled FROM users WHERE id = $1`,
    [user.id],
  );
  if (!rows[0]) throw unauthorized();
  if (rows[0].two_factor_enabled) {
    throw badRequest("Tài khoản đã bật xác thực 2 lớp. Vui lòng tắt xác thực 2 lớp hiện tại trước khi thiết lập lại.");
  }

  const secret = generateTotpSecret();
  // Khóa chờ kích hoạt cũng được mã hóa AES-256-GCM khi lưu.
  const updated = await deps.db.query(
    `UPDATE users SET two_factor_pending_secret = $2 WHERE id = $1 AND two_factor_enabled = false`,
    [user.id, sealTotpSecret(deps.keyring, user.id, secret)],
  );
  if ((updated.rowCount ?? 0) === 0) {
    throw badRequest("Tài khoản đã bật xác thực 2 lớp. Vui lòng tắt xác thực 2 lớp hiện tại trước khi thiết lập lại.");
  }
  const otpauthUrl = buildOtpAuthUrl({
    secret,
    accountName: user.username,
    issuer: "HTX Cu Ne",
  });
  return {
    secret,
    otpauthUrl,
    issuer: "HTX Cu Ne",
    accountName: user.username,
  };
}

export async function enableTwoFactorFlow(
  deps: {
    db: DatabaseService;
    audit: AuditService;
    keyring: TwoFactorKeyring;
    revokeAllSessions: (userId: number) => Promise<void>;
    revokeOtherSessions: (user: AuthUser, ip?: string) => Promise<unknown>;
  },
  user: AuthUser,
  dto: EnableTwoFactorDto,
  ip?: string,
) {
  const { rows } = await deps.db.query<{
    password_hash: string;
    locked_until: Date | null;
    two_factor_enabled: boolean;
    two_factor_pending_secret: string | null;
  }>(
    `SELECT password_hash, locked_until, two_factor_enabled, two_factor_pending_secret FROM users WHERE id = $1`,
    [user.id],
  );
  const current = rows[0];
  if (!current) throw unauthorized();
  if (current.two_factor_enabled) {
    throw badRequest("Tài khoản đã bật xác thực 2 lớp. Vui lòng tắt xác thực 2 lớp hiện tại trước khi thiết lập lại.");
  }
  if (current.locked_until && current.locked_until.getTime() > Date.now()) {
    throw new AppException(
      429,
      "Tài khoản tạm khóa do nhập sai thông tin xác thực nhiều lần. Vui lòng thử lại sau.",
      "ACCOUNT_LOCKED",
    );
  }

  const cleanCurrentPassword = normalizePasswordInput(dto.currentPassword);
  if (!(await bcrypt.compare(cleanCurrentPassword, current.password_hash))) {
    const { rows: failRows } = await deps.db.query<{ locked: boolean }>(
      `UPDATE users
       SET failed_login_count = CASE WHEN failed_login_count + 1 >= $2 THEN 0 ELSE failed_login_count + 1 END,
           locked_until = CASE WHEN failed_login_count + 1 >= $2 THEN now() + make_interval(mins => $3) ELSE locked_until END
       WHERE id = $1
       RETURNING (locked_until IS NOT NULL AND locked_until > now()) AS locked`,
      [user.id, MAX_FAILED_LOGINS, LOCK_MINUTES],
    );
    if (failRows[0]?.locked) {
      await deps.revokeAllSessions(user.id);
    }
    await deps.audit.write(
      { ip, user },
      { action: "Bật xác thực 2 lớp thất bại", object: user.username, detail: "Sai mật khẩu hiện tại." },
    );
    throw badRequest("Mật khẩu hiện tại không đúng.");
  }

  const pending = openTotpSecret(deps.keyring, user.id, current.two_factor_pending_secret);
  if (!pending) {
    throw badRequest("Chưa khởi tạo khóa xác thực 2 lớp. Vui lòng bấm tạo mã QR thiết lập trước.");
  }
  const matchedStep = matchTotpStep(pending.secret, dto.code, 1);
  if (matchedStep === null) {
    throw badRequest("Mã OTP 6 chữ số không khớp. Vui lòng kiểm tra thời gian trên thiết bị và nhập lại.");
  }

  const { plainCodes, hashedCodes } = generateBackupCodes(8, (code) =>
    hashBackupCodeForUser(deps.keyring, user.id, code),
  );
  // Ghi nhận bước thời gian vừa dùng để mã kích hoạt không thể phát lại cho đăng nhập bước 2 hoặc tắt 2 lớp.
  const updated = await deps.db.query(
    `UPDATE users
     SET two_factor_enabled = true,
         two_factor_secret = $2,
         two_factor_pending_secret = NULL,
         two_factor_backup_codes = $3::jsonb,
         two_factor_last_used_step = $4,
         two_factor_failed_count = 0
     WHERE id = $1 AND two_factor_enabled = false AND two_factor_pending_secret = $5`,
    [
      user.id,
      sealTotpSecret(deps.keyring, user.id, pending.secret),
      JSON.stringify(hashedCodes),
      matchedStep,
      current.two_factor_pending_secret,
    ],
  );
  if ((updated.rowCount ?? 0) === 0) {
    throw badRequest("Khóa xác thực 2 lớp vừa thay đổi hoặc đã được bật. Vui lòng tải lại và thử lại.");
  }
  await deps.revokeOtherSessions(user, ip);
  await deps.audit.write({ ip, user }, { action: "Bật xác thực 2 lớp OTP", object: user.username });
  return { ok: true as const, enabled: true as const, backupCodes: plainCodes };
}

export async function disableTwoFactorFlow(
  deps: {
    db: DatabaseService;
    audit: AuditService;
    notifications: NotificationsService;
    keyring: TwoFactorKeyring;
    revokeAllSessions: (userId: number) => Promise<void>;
    revokeOtherSessions: (user: AuthUser, ip?: string) => Promise<unknown>;
  },
  user: AuthUser,
  dto: DisableTwoFactorDto,
  ip?: string,
) {
  const { rows } = await deps.db.query<{
    password_hash: string;
    locked_until: Date | null;
    two_factor_enabled: boolean;
    two_factor_secret: string | null;
    two_factor_last_used_step: string | number | null;
  }>(
    `SELECT password_hash, locked_until, two_factor_enabled, two_factor_secret, two_factor_last_used_step
     FROM users WHERE id = $1`,
    [user.id],
  );
  const row = rows[0];
  if (!row) throw unauthorized();
  if (!row.two_factor_enabled) {
    return { ok: true as const };
  }
  if (row.locked_until && row.locked_until.getTime() > Date.now()) {
    throw new AppException(
      429,
      "Tài khoản tạm khóa do nhập sai thông tin xác thực nhiều lần. Vui lòng thử lại sau.",
      "ACCOUNT_LOCKED",
    );
  }

  const cleanCurrentPassword = normalizePasswordInput(dto.currentPassword);
  if (!(await bcrypt.compare(cleanCurrentPassword, row.password_hash))) {
    const { rows: failRows } = await deps.db.query<{ locked: boolean }>(
      `UPDATE users
       SET failed_login_count = CASE WHEN failed_login_count + 1 >= $2 THEN 0 ELSE failed_login_count + 1 END,
           locked_until = CASE WHEN failed_login_count + 1 >= $2 THEN now() + make_interval(mins => $3) ELSE locked_until END
       WHERE id = $1
       RETURNING (locked_until IS NOT NULL AND locked_until > now()) AS locked`,
      [user.id, MAX_FAILED_LOGINS, LOCK_MINUTES],
    );
    if (failRows[0]?.locked) {
      await deps.revokeAllSessions(user.id);
    }
    await deps.audit.write(
      { ip, user },
      { action: "Tắt xác thực 2 lớp thất bại", object: user.username, detail: "Sai mật khẩu hiện tại." },
    );
    throw badRequest("Mật khẩu hiện tại không đúng.");
  }

  let otpConfirmed = false;
  const cleanCode = dto.code.replace(/[\s-]/g, "").toUpperCase();
  if (cleanCode && row.two_factor_secret) {
    if (/^[0-9]{6}$/.test(cleanCode)) {
      const opened = openTotpSecret(deps.keyring, user.id, row.two_factor_secret);
      const matchedStep = opened ? matchTotpStep(opened.secret, cleanCode, 1) : null;
      const lastUsedStep =
        row.two_factor_last_used_step !== null && row.two_factor_last_used_step !== undefined
          ? Number(row.two_factor_last_used_step)
          : null;
      if (matchedStep !== null && (lastUsedStep === null || matchedStep > lastUsedStep)) {
        const claimed = await deps.db.query(
          `UPDATE users
           SET two_factor_last_used_step = $2
           WHERE id = $1 AND (two_factor_last_used_step IS NULL OR two_factor_last_used_step < $2)`,
          [user.id, matchedStep],
        );
        if ((claimed.rowCount ?? 0) > 0) {
          otpConfirmed = true;
        }
      }
    } else if (/^[0-9A-Z]{8}$/.test(cleanCode)) {
      const consumedBackup = await deps.db.query(
        `UPDATE users
         SET two_factor_backup_codes = two_factor_backup_codes - $2::text[]
         WHERE id = $1 AND two_factor_enabled = true AND two_factor_backup_codes ?| $2::text[]`,
        [user.id, backupCodeCandidates(deps.keyring, user.id, cleanCode)],
      );
      if ((consumedBackup.rowCount ?? 0) > 0) {
        otpConfirmed = true;
      }
    }
  }

  if (!otpConfirmed) {
    const locked = await recordOtpFailureInDb(deps.db, user.id);
    if (locked) {
      await deps.revokeAllSessions(user.id);
    }
    await deps.audit.write(
      { ip, user },
      {
        action: "Tắt xác thực 2 lớp thất bại",
        object: user.username,
        detail: "Sai hoặc phát lại mã OTP / mã dự phòng.",
      },
    );
    throw badRequest("Mã OTP 6 chữ số hoặc mã dự phòng 8 ký tự không đúng hoặc đã được sử dụng.");
  }

  await Promise.all([
    deps.db.query(
      `UPDATE users
       SET two_factor_enabled = false,
           two_factor_secret = NULL,
           two_factor_pending_secret = NULL,
           two_factor_backup_codes = '[]'::jsonb,
           two_factor_last_used_step = NULL,
           two_factor_failed_count = 0
       WHERE id = $1`,
      [user.id],
    ),
    deps.db.query("DELETE FROM auth_otp_challenges WHERE user_id = $1", [user.id]),
  ]);
  await deps.revokeOtherSessions(user, ip);
  await deps.audit.write({ ip, user }, { action: "Tắt xác thực 2 lớp OTP", object: user.username });
  await deps.notifications.notifyUsers([user.id], {
    kind: "system",
    title: "Cảnh báo bảo mật: Đã tắt xác thực 2 lớp OTP",
    body: "Xác thực 2 lớp trên tài khoản của bạn vừa được tắt và các thiết bị khác đã được đăng xuất. Nếu không phải bạn thực hiện, vui lòng đổi mật khẩu ngay lập tức.",
    link: user.role === "farmer" ? "/portal" : "/admin",
  });
  return { ok: true as const };
}
