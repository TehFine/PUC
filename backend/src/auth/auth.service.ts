import { Injectable, Optional } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import bcrypt from "bcryptjs";
import { AuditService } from "../audit/audit.service";
import { buildTwoFactorKeyring, type TwoFactorKeyring } from "../common/crypto/secret-box";
import { AppException, badRequest, notFound, unauthorized } from "../common/errors/app.exception";
import { publicAttachmentUrlSql } from "../common/sql/rows";
import type { AppConfig } from "../config/configuration";
import { DatabaseService } from "../database/database.service";
import { NotificationsService } from "../notifications/notifications.service";
import { UploadsService } from "../uploads/uploads.service";
import {
  constantTimeEqualStr,
  createOtpChallengeFlow,
  disableTwoFactorFlow,
  DUMMY_HASH,
  enableTwoFactorFlow,
  normalizePasswordInput,
  normalizePersonName,
  setupTwoFactorFlow,
  verifyOtpLoginFlow,
} from "./auth-crypto.helper";
import {
  ANONYMOUS_AUDIT_ACTOR,
  assertActiveEnterpriseIfRequired,
  AuthLockoutTracker,
  buildSessionResult,
  CCCD_LOCK_TIERS_MINUTES,
  CCCD_MAX_FAILED_ATTEMPTS,
  GLOBAL_DB_LOCK_FAILED_LOGINS,
  issueUserSession,
  listUserSessions,
  loadGoogleConfigHelper,
  LOCK_MINUTES,
  logoutUserSessionFlow,
  MAX_FAILED_LOGINS,
  RefreshRejected,
  refreshUserSessionFlow,
  revokeAllUserSessions,
  revokeOtherUserSessions,
  revokeSingleUserSession,
  rowToAuthUser,
  SYNTHETIC_EMAIL_RE,
  USER_AUTH_COLUMNS,
  verifyGoogleIdTokenHelper,
  type ClientMeta,
  type IssuedTokens,
  type LoginOutcome,
  type MfaChallengeResult,
  type SessionResult,
  type UserRow,
} from "./auth-session.helper";
import type { AuthUser } from "./auth-user";
import type {
  ChangePasswordDto,
  DisableTwoFactorDto,
  EnableTwoFactorDto,
  ForgotPasswordCccdDto,
  ForgotPasswordRequestDto,
  GoogleLoginDto,
  LoginDto,
  RegisterDto,
  UpdateProfileDto,
  VerifyOtpChallengeDto,
} from "./dto/auth.dto";
import { isManagementRole, type Role } from "./permissions";
import { TokensService } from "./tokens.service";

export {
  RefreshRejected,
  type ClientMeta,
  type IssuedTokens,
  type LoginOutcome,
  type MfaChallengeResult,
  type SessionResult,
};

@Injectable()
export class AuthService {
  private readonly refreshTtlDays: number;
  private readonly isProduction: boolean;
  private readonly googleClientId?: string;
  private readonly allowDevDemoLogin: boolean;
  private readonly lockout = new AuthLockoutTracker();
  private readonly twoFactorKeys: TwoFactorKeyring;

  constructor(
    private readonly db: DatabaseService,
    private readonly tokens: TokensService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    config: ConfigService<AppConfig, true>,
    @Optional() private readonly uploads?: UploadsService,
  ) {
    this.refreshTtlDays = config.get("jwt", { infer: true }).refreshTtlDays;
    this.isProduction = config.get("isProduction", { infer: true });
    this.googleClientId = config.get("googleClientId", { infer: true });
    this.allowDevDemoLogin = config.get("allowDevDemoLogin", { infer: true });
    this.twoFactorKeys = buildTwoFactorKeyring({
      totpEncryptionKey: config.get("totpEncryptionKey", { infer: true }),
      jwtAccessSecret: config.get("jwt", { infer: true }).accessSecret,
    });
  }

  private static readonly USER_AUTH_COLUMNS = USER_AUTH_COLUMNS;

  sessionOf(user: AuthUser): SessionResult {
    return buildSessionResult(user);
  }

  private createOtpChallenge(
    user: UserRow,
    authMethod: "password" | "google",
    meta: ClientMeta,
  ): Promise<MfaChallengeResult> {
    return createOtpChallengeFlow({ db: this.db, tokens: this.tokens, audit: this.audit }, user, authMethod, meta);
  }

  async login(dto: LoginDto, meta: ClientMeta): Promise<LoginOutcome> {
    const cleanUsername = dto.username.normalize("NFC").trim();
    const cleanPassword = normalizePasswordInput(dto.password);

    if (this.lockout.isLoginPairLocked(meta.ip, cleanUsername)) {
      throw new AppException(
        429,
        "Tài khoản tạm khóa do đăng nhập sai nhiều lần. Vui lòng thử lại sau.",
        "ACCOUNT_LOCKED",
      );
    }

    // So khớp tên đăng nhập không phân biệt hoa/thường: không có bí danh theo vai trò, không đăng nhập bằng SĐT của hộ.
    const { rows } = await this.db.query<UserRow>(
      `SELECT ${AuthService.USER_AUTH_COLUMNS}
       FROM users u
       WHERE lower(u.username) = lower($1)`,
      [cleanUsername],
    );
    const user = rows[0];

    if (user?.locked_until && user.locked_until.getTime() > Date.now()) {
      throw new AppException(
        429,
        "Tài khoản tạm khóa do đăng nhập sai nhiều lần. Vui lòng thử lại sau.",
        "ACCOUNT_LOCKED",
      );
    }

    const valid = await bcrypt.compare(cleanPassword, user?.password_hash ?? DUMMY_HASH);
    if (!user || !valid) {
      this.lockout.recordLoginPairFailure(meta.ip, cleanUsername);
      if (user) {
        // Giới hạn khóa tạm theo cặp (IP, tài khoản) ở bộ nhớ; chỉ đặt locked_until toàn cục trong DB khi vượt ngưỡng tấn công phân tán cao.
        await this.db.query(
          `UPDATE users
           SET failed_login_count = CASE WHEN failed_login_count + 1 >= $2 THEN 0 ELSE failed_login_count + 1 END,
               locked_until = CASE WHEN failed_login_count + 1 >= $2 THEN now() + make_interval(mins => $3) ELSE locked_until END
           WHERE id = $1`,
          [user.id, GLOBAL_DB_LOCK_FAILED_LOGINS, LOCK_MINUTES],
        );
        await this.audit.write(
          { ip: meta.ip },
          { action: "Đăng nhập thất bại", object: user.username },
          { id: user.id, name: user.full_name },
        );
      } else {
        await this.audit.write(
          { ip: meta.ip, user: undefined },
          { action: "Đăng nhập thất bại", object: cleanUsername },
          ANONYMOUS_AUDIT_ACTOR,
        );
      }
      throw unauthorized("Sai tài khoản hoặc mật khẩu.");
    }

    if (user.status === "pending") {
      throw new AppException(
        403,
        "Tài khoản đang chờ cán bộ HTX duyệt. Vui lòng quay lại sau khi được thông báo.",
        "ACCOUNT_PENDING",
      );
    }
    if (user.status !== "active") {
      throw new AppException(403, "Tài khoản đã bị khóa. Vui lòng liên hệ quản trị viên.", "ACCOUNT_DISABLED");
    }
    await assertActiveEnterpriseIfRequired(this.db, user);

    if (user.two_factor_enabled && user.two_factor_secret) {
      const stillUnlocked = await this.db.query(
        "SELECT 1 FROM users WHERE id = $1 AND (locked_until IS NULL OR locked_until <= now())",
        [user.id],
      );
      if (stillUnlocked.rowCount === 0) {
        throw new AppException(
          429,
          "Tài khoản tạm khóa do đăng nhập sai nhiều lần. Vui lòng thử lại sau.",
          "ACCOUNT_LOCKED",
        );
      }
      this.lockout.clearLoginPairFailures(meta.ip, cleanUsername);
      return this.createOtpChallenge(user, "password", meta);
    }

    const unlocked = await this.db.query(
      `UPDATE users
       SET failed_login_count = 0, locked_until = NULL, last_login_at = now()
       WHERE id = $1 AND (locked_until IS NULL OR locked_until <= now())`,
      [user.id],
    );
    if (unlocked.rowCount === 0) {
      throw new AppException(
        429,
        "Tài khoản tạm khóa do đăng nhập sai nhiều lần. Vui lòng thử lại sau.",
        "ACCOUNT_LOCKED",
      );
    }

    this.lockout.clearLoginPairFailures(meta.ip, cleanUsername);

    const tokens = await this.issueSession(user.id, meta, user.token_version);
    const authUser = rowToAuthUser(user, tokens.sessionId);
    await this.audit.write({ ip: meta.ip, user: authUser }, { action: "Đăng nhập", object: user.username });

    return { ...this.sessionOf(authUser), tokens };
  }

  private async verifyGoogleToken(credential: string): Promise<{ email: string; sub: string }> {
    return this.verifyGoogleIdToken(credential);
  }

  private async verifyGoogleIdToken(credential: string): Promise<{ email: string; sub: string }> {
    return verifyGoogleIdTokenHelper(this.googleClientId, credential);
  }

  async googleConfig() {
    return loadGoogleConfigHelper({
      db: this.db,
      googleClientId: this.googleClientId,
      isProduction: this.isProduction,
      allowDevDemoLogin: this.allowDevDemoLogin,
    });
  }

  async loginWithGoogle(dto: GoogleLoginDto, meta: ClientMeta): Promise<LoginOutcome> {
    let user: UserRow | undefined;
    let attemptedObject = dto.email?.trim().toLowerCase() || "Google OAuth";

    let verifiedGoogleSub: string | null = null;
    try {
      if (dto.credential) {
        const { email, sub } = await this.verifyGoogleToken(dto.credential);
        verifiedGoogleSub = sub;
        attemptedObject = email;
        if (SYNTHETIC_EMAIL_RE.test(email)) {
          throw unauthorized("Địa chỉ email giả định tự sinh không được phép dùng để đăng nhập OAuth.");
        }
        const { rows } = await this.db.query<UserRow>(
          `SELECT ${AuthService.USER_AUTH_COLUMNS}
           FROM users u
           WHERE (u.google_sub = $2 OR (LOWER(u.email) = $1 AND u.email IS NOT NULL))
           ORDER BY CASE WHEN u.google_sub = $2 THEN 0 ELSE 1 END,
                    CASE WHEN u.status = 'active' THEN 0 ELSE 1 END,
                    u.id ASC
           LIMIT 1`,
          [email, sub],
        );
        user = rows[0];
        if (user && user.google_sub && user.google_sub !== sub) {
          throw unauthorized("Định danh tài khoản Google không khớp với hộp thư đã liên kết.");
        }
        if (user && user.email && user.email.trim().toLowerCase() !== email) {
          throw unauthorized("Địa chỉ email Google không khớp với hộp thư đã liên kết.");
        }
      } else if (!this.isProduction && this.allowDevDemoLogin && !this.googleClientId) {
        // Chế độ trải nghiệm nhanh trên môi trường dev nội bộ (chỉ khi bật tường minh ALLOW_DEV_DEMO_LOGIN=true):
        // cho phép chọn tài khoản hộ nông dân theo email liên kết, tuyệt đối không cấp quyền quản trị viên.
        if (dto.email) {
          const cleanEmail = dto.email.trim().toLowerCase();
          attemptedObject = cleanEmail;
          const { rows } = await this.db.query<UserRow>(
            `SELECT ${AuthService.USER_AUTH_COLUMNS}
             FROM users u
             WHERE u.role = 'farmer' AND (LOWER(u.email) = $1 OR LOWER(u.username) = $1)
             LIMIT 1`,
            [cleanEmail],
          );
          user = rows[0];
        } else {
          const { rows } = await this.db.query<UserRow>(
            `SELECT ${AuthService.USER_AUTH_COLUMNS}
             FROM users u
             WHERE u.role = 'farmer' AND u.status = 'active' AND u.household_id IS NOT NULL
             ORDER BY u.id ASC
             LIMIT 1`,
          );
          user = rows[0];
        }
      } else {
        throw unauthorized("Vui lòng cung cấp thông tin xác thực Google hợp lệ.");
      }

      if (!user) {
        throw unauthorized("Địa chỉ email Google này chưa được liên kết với tài khoản nào trong hệ thống HTX Cư Né.");
      }

      if (user.locked_until && user.locked_until.getTime() > Date.now()) {
        throw new AppException(
          429,
          "Tài khoản tạm khóa do đăng nhập sai nhiều lần. Vui lòng thử lại sau.",
          "ACCOUNT_LOCKED",
        );
      }
      if (user.status === "pending") {
        throw new AppException(
          403,
          "Tài khoản đang chờ cán bộ HTX duyệt. Vui lòng quay lại sau khi được thông báo.",
          "ACCOUNT_PENDING",
        );
      }
      if (user.status !== "active") {
        throw new AppException(403, "Tài khoản đã bị khóa. Vui lòng liên hệ quản trị viên.", "ACCOUNT_DISABLED");
      }
      await assertActiveEnterpriseIfRequired(this.db, user);
    } catch (error) {
      await this.audit.write(
        { ip: meta.ip, user: undefined },
        {
          action: "Đăng nhập bằng Google thất bại",
          object: user?.username ?? attemptedObject,
          detail: error instanceof Error ? error.message : undefined,
        },
        user ? { id: user.id, name: user.full_name } : ANONYMOUS_AUDIT_ACTOR,
      );
      throw error;
    }

    if (verifiedGoogleSub && !user.google_sub) {
      await this.db
        .query("UPDATE users SET google_sub = $2 WHERE id = $1 AND google_sub IS NULL", [user.id, verifiedGoogleSub])
        .catch(() => undefined);
    }

    if (user.two_factor_enabled && user.two_factor_secret) {
      const stillUnlocked = await this.db.query(
        "SELECT 1 FROM users WHERE id = $1 AND (locked_until IS NULL OR locked_until <= now())",
        [user.id],
      );
      if (stillUnlocked.rowCount === 0) {
        throw new AppException(
          429,
          "Tài khoản tạm khóa do đăng nhập sai nhiều lần. Vui lòng thử lại sau.",
          "ACCOUNT_LOCKED",
        );
      }
      return this.createOtpChallenge(user, "google", meta);
    }

    const unlocked = await this.db.query(
      "UPDATE users SET failed_login_count = 0, locked_until = NULL, last_login_at = now() WHERE id = $1 AND (locked_until IS NULL OR locked_until <= now())",
      [user.id],
    );
    if (unlocked.rowCount === 0) {
      throw new AppException(
        429,
        "Tài khoản tạm khóa do đăng nhập sai nhiều lần. Vui lòng thử lại sau.",
        "ACCOUNT_LOCKED",
      );
    }

    const tokens = await this.issueSession(user.id, meta, user.token_version);
    const authUser = rowToAuthUser(user, tokens.sessionId);
    await this.audit.write({ ip: meta.ip, user: authUser }, { action: "Đăng nhập bằng Google", object: user.username });

    return { ...this.sessionOf(authUser), tokens };
  }

  /**
   * Hộ dân tự đăng ký. Tài khoản luôn là nông dân, trạng thái `pending`, chưa gắn hộ nên chưa đăng nhập
   * được cho tới khi cán bộ HTX duyệt và gắn vào một hộ (xem RegistrationsService).
   */
  async register(dto: RegisterDto, meta: ClientMeta): Promise<{ status: "pending" }> {
    const duplicate = new AppException(
      409,
      "Số điện thoại hoặc email này đã được đăng ký. Hãy đăng nhập hoặc liên hệ cán bộ HTX.",
      "CONFLICT",
    );
    const cleanPhone = dto.phone.trim().toLowerCase();
    const cleanPassword = normalizePasswordInput(dto.password);
    const cleanFullName = dto.fullName.normalize("NFC").trim();

    let villageName: string | null = null;
    if (dto.villageId) {
      const village = await this.db.query<{ name: string }>("SELECT name FROM villages WHERE id = $1", [dto.villageId]);
      if (village.rowCount === 0) throw badRequest("Thôn đã chọn không tồn tại.");
      villageName = village.rows[0]?.name ?? null;
    }
    const existingUsername = await this.db.query("SELECT 1 FROM users WHERE lower(username) = lower($1) LIMIT 1", [
      cleanPhone,
    ]);
    if (existingUsername.rowCount && existingUsername.rowCount > 0) {
      throw duplicate;
    }

    // Chỉ lưu email khi có Google ID Token hợp lệ chứng minh quyền sở hữu hộp thư. Email thô không kèm credential
    // bị bỏ qua (tương thích client cũ): nếu lưu, khi cán bộ duyệt hộ sẽ mở luôn quyền đăng nhập Google cho email lạ.
    // Kiểm tra OAuth & trùng lặp trước khi chạy bcrypt(12) để tránh tiêu tốn CPU khi đầu vào không hợp lệ.
    let cleanEmail: string | null = null;
    let googleSub: string | null = null;
    const requestedEmail = dto.email?.trim().toLowerCase() || null;
    if (requestedEmail && dto.googleCredential) {
      if (SYNTHETIC_EMAIL_RE.test(requestedEmail)) {
        throw badRequest("Địa chỉ email không hợp lệ.");
      }
      const verifiedGoogle = await this.verifyGoogleToken(dto.googleCredential);
      if (verifiedGoogle.email !== requestedEmail) {
        throw badRequest("Email trong Google Token không trùng khớp với địa chỉ email bạn muốn liên kết.");
      }
      cleanEmail = requestedEmail;
      googleSub = verifiedGoogle.sub;
    }
    if (cleanEmail) {
      const existingEmail = await this.db.query(
        "SELECT 1 FROM users WHERE (LOWER(email) = $1 OR ($2::text IS NOT NULL AND google_sub = $2)) AND status <> 'pending' LIMIT 1",
        [cleanEmail, googleSub],
      );
      if (existingEmail.rowCount && existingEmail.rowCount > 0) {
        throw duplicate;
      }
    }

    const passwordHash = await bcrypt.hash(cleanPassword, 12);
    let registeredUserId = 0;
    try {
      const ins = await this.db.query<{ id: number }>(
        `INSERT INTO users (full_name, username, email, google_sub, password_hash, role, status, village_id, register_note)
         VALUES ($1, $2, $3, $4, $5, 'farmer', 'pending', $6, $7)
         RETURNING id`,
        [cleanFullName, cleanPhone, cleanEmail, googleSub, passwordHash, dto.villageId ?? null, dto.note ?? null],
      );
      registeredUserId = Number(ins.rows[0]?.id ?? 0);
    } catch (error) {
      if ((error as { code?: string }).code === "23505") throw duplicate;
      throw error;
    }
    await this.audit.write(
      { ip: meta.ip, user: undefined },
      {
        action: "Đăng ký tài khoản chờ duyệt",
        object: cleanPhone,
        detail: `Họ tên khai báo: ${cleanFullName}`,
      },
      ANONYMOUS_AUDIT_ACTOR,
    );
    await this.notifications.notifyRolesForVillage(
      ["admin", "htx_head", "htx_deputy", "support_specialist", "htx_officer"],
      { villageId: dto.villageId ?? null, villageName },
      {
        kind: "approval",
        title: `Đăng ký tài khoản nông hộ chờ duyệt: ${cleanFullName}`,
        body: `Số điện thoại: ${cleanPhone}${dto.note?.trim() ? ` - Ghi chú: ${dto.note.trim().slice(0, 140)}` : " - Chờ đối chiếu và gắn hồ sơ hộ."}`,
        link:
          registeredUserId > 0
            ? `/admin?section=approval&sub=registrations&id=${registeredUserId}`
            : "/admin?section=approval&sub=registrations",
      },
    );
    return { status: "pending" };
  }

  /** Xoay vòng refresh token. Ném 401 (kèm `clear` để controller xóa cookie) khi token không dùng được. */
  async refresh(token: string | undefined, meta: ClientMeta): Promise<IssuedTokens> {
    return refreshUserSessionFlow(
      {
        db: this.db,
        tokens: this.tokens,
        audit: this.audit,
        notifications: this.notifications,
        refreshTtlDays: this.refreshTtlDays,
      },
      token,
      meta,
    );
  }

  async logout(refreshToken: string | undefined, accessToken?: string): Promise<void> {
    return logoutUserSessionFlow(
      { db: this.db, tokens: this.tokens, notifications: this.notifications },
      refreshToken,
      accessToken,
    );
  }

  async changePassword(user: AuthUser, dto: ChangePasswordDto, ip?: string): Promise<void> {
    const cleanCurrentPassword = normalizePasswordInput(dto.currentPassword);
    const cleanNewPassword = normalizePasswordInput(dto.newPassword);

    const { rows } = await this.db.query<{
      password_hash: string;
      failed_login_count: number;
      locked_until: Date | null;
    }>("SELECT password_hash, failed_login_count, locked_until FROM users WHERE id = $1", [user.id]);
    const current = rows[0];
    if (!current) throw unauthorized();
    if (current.locked_until && current.locked_until.getTime() > Date.now()) {
      throw new AppException(
        429,
        "Tài khoản tạm khóa do nhập sai mật khẩu nhiều lần. Vui lòng thử lại sau.",
        "ACCOUNT_LOCKED",
      );
    }

    if (!(await bcrypt.compare(cleanCurrentPassword, current.password_hash))) {
      const { rows: failRows } = await this.db.query<{ locked: boolean }>(
        `UPDATE users
         SET failed_login_count = CASE WHEN failed_login_count + 1 >= $2 THEN 0 ELSE failed_login_count + 1 END,
             locked_until = CASE WHEN failed_login_count + 1 >= $2 THEN now() + make_interval(mins => $3) ELSE locked_until END
         WHERE id = $1
         RETURNING (locked_until IS NOT NULL AND locked_until > now()) AS locked`,
        [user.id, MAX_FAILED_LOGINS, LOCK_MINUTES],
      );
      if (failRows[0]?.locked) {
        await this.revokeAllSessions(user.id);
      }
      await this.audit.write({ ip, user }, { action: "Đổi mật khẩu thất bại", object: user.username });
      throw badRequest("Mật khẩu hiện tại không đúng.");
    }
    if (cleanCurrentPassword === cleanNewPassword) throw badRequest("Mật khẩu mới phải khác mật khẩu hiện tại.");

    const updated = await this.db.query(
      `UPDATE users
       SET password_hash = $2, failed_login_count = 0, locked_until = NULL,
           credential_reset_by = NULL, credential_reset_at = NULL
       WHERE id = $1 AND (locked_until IS NULL OR locked_until <= now())`,
      [user.id, await bcrypt.hash(cleanNewPassword, 12)],
    );
    if (updated.rowCount === 0) {
      throw new AppException(
        429,
        "Tài khoản tạm khóa do nhập sai mật khẩu nhiều lần. Vui lòng thử lại sau.",
        "ACCOUNT_LOCKED",
      );
    }
    const [, clearedResets] = await Promise.all([
      this.revokeAllSessions(user.id),
      this.db.query<{ id: number }>(
        "DELETE FROM password_reset_requests WHERE user_id = $1 AND status = 'pending' RETURNING id",
        [user.id],
      ),
    ]);
    if (clearedResets.rows.length > 0) {
      await this.notifications.resolveByLinks(
        clearedResets.rows.map((r) => `/admin?section=registrations&id=${r.id}`),
      );
    }
    await this.audit.write({ ip, user }, { action: "Đổi mật khẩu", object: user.username });
  }

  /** Tự cập nhật họ tên hiển thị và email Google liên kết của tài khoản đang đăng nhập. */
  async updateProfile(user: AuthUser, dto: UpdateProfileDto, ip?: string): Promise<SessionResult> {
    const nextName = dto.fullName !== undefined ? dto.fullName.normalize("NFC").trim() : user.fullName;
    if (!nextName) throw badRequest("Họ và tên không được để trống.");

    const { rows: userRows } = await this.db.query<{
      email: string | null;
      google_sub: string | null;
      password_hash: string;
      locked_until: Date | null;
    }>("SELECT email, google_sub, password_hash, locked_until FROM users WHERE id = $1", [user.id]);
    const current = userRows[0];
    if (!current) throw unauthorized();

    const currentEmail = current.email ? current.email.trim().toLowerCase() : null;
    const normalizedDtoEmail =
      dto.email === undefined
        ? undefined
        : typeof dto.email === "string"
          ? dto.email.trim().toLowerCase() || null
          : null;
    const nextEmail = normalizedDtoEmail !== undefined ? normalizedDtoEmail : currentEmail;
    const emailChanged = normalizedDtoEmail !== undefined && nextEmail !== currentEmail;
    let nextGoogleSub: string | null = emailChanged ? null : current.google_sub;

    if (emailChanged) {
      if (nextEmail && SYNTHETIC_EMAIL_RE.test(nextEmail)) {
        throw badRequest("Không được liên kết địa chỉ email giả định tự sinh.");
      }
      if (nextEmail && !dto.googleCredential) {
        throw badRequest("Vui lòng xác thực tài khoản Google để liên kết email.");
      }
      if (!dto.currentPassword) {
        throw badRequest("Vui lòng nhập mật khẩu hiện tại để xác nhận thay đổi hoặc gỡ địa chỉ email liên kết.");
      }
      const cleanCurrentPassword = normalizePasswordInput(dto.currentPassword);
      if (current.locked_until && current.locked_until.getTime() > Date.now()) {
        throw new AppException(
          429,
          "Tài khoản tạm khóa do nhập sai mật khẩu nhiều lần. Vui lòng thử lại sau.",
          "ACCOUNT_LOCKED",
        );
      }
      if (!(await bcrypt.compare(cleanCurrentPassword, current.password_hash))) {
        const { rows: failRows } = await this.db.query<{ locked: boolean }>(
          `UPDATE users
           SET failed_login_count = CASE WHEN failed_login_count + 1 >= $2 THEN 0 ELSE failed_login_count + 1 END,
               locked_until = CASE WHEN failed_login_count + 1 >= $2 THEN now() + make_interval(mins => $3) ELSE locked_until END
           WHERE id = $1
           RETURNING (locked_until IS NOT NULL AND locked_until > now()) AS locked`,
          [user.id, MAX_FAILED_LOGINS, LOCK_MINUTES],
        );
        if (failRows[0]?.locked) {
          await this.revokeAllSessions(user.id);
          await this.audit.write(
            { ip, user },
            {
              action: "Khóa tạm tài khoản",
              object: user.username,
              detail: "Nhập sai mật khẩu hiện tại quá số lần cho phép khi cập nhật hồ sơ.",
            },
          );
        } else {
          await this.audit.write(
            { ip, user },
            {
              action: "Cập nhật hồ sơ cá nhân thất bại",
              object: user.username,
              detail: "Sai mật khẩu hiện tại khi thay đổi email liên kết.",
            },
          );
        }
        throw badRequest("Mật khẩu hiện tại không đúng.");
      }
      if (nextEmail) {
        const verifiedGoogle = await this.verifyGoogleToken(dto.googleCredential!);
        if (verifiedGoogle.email.trim().toLowerCase() !== nextEmail) {
          throw badRequest("Email trong Google Token không trùng khớp với địa chỉ email bạn muốn liên kết.");
        }
        nextGoogleSub = verifiedGoogle.sub;
        await this.db.query(
          "UPDATE users SET email = NULL, google_sub = NULL WHERE status = 'pending' AND (LOWER(email) = $1 OR google_sub = $2)",
          [nextEmail, nextGoogleSub],
        );
      }
    }

    try {
      await this.db.query("UPDATE users SET full_name = $2, email = $3, google_sub = $4 WHERE id = $1", [
        user.id,
        nextName,
        nextEmail,
        nextGoogleSub,
      ]);
    } catch (error) {
      if ((error as { code?: string }).code === "23505") {
        throw new AppException(409, "Địa chỉ email Google này đã được liên kết với một tài khoản khác.", "CONFLICT");
      }
      throw error;
    }

    if (emailChanged) {
      await this.revokeOtherSessions(user, ip);
    }

    await this.audit.write(
      { ip, user },
      {
        action: "Cập nhật hồ sơ cá nhân",
        object: user.username,
        detail: emailChanged ? (nextEmail ? "Liên kết email Google mới" : "Gỡ liên kết email") : `Họ tên: ${nextName}`,
      },
    );

    return this.sessionOf({
      ...user,
      fullName: nextName,
      email: nextEmail,
    });
  }

  /**
   * Khôi phục mật khẩu tức thì chỉ dành riêng cho tài khoản nông hộ đã gắn hồ sơ hộ (`role = 'farmer'` & `household_id IS NOT NULL`)
   * thông qua số CCCD 12 chữ số của chính hộ đó; tuyệt đối không áp dụng cho quản trị viên/cán bộ và không suy diễn theo SĐT.
   */
  async resetPasswordWithCccd(dto: ForgotPasswordCccdDto, meta: ClientMeta): Promise<{ ok: true; mode: "instant" }> {
    const cleanUsername = dto.username.normalize("NFC").trim();
    const cleanCccd = dto.cccd.trim();
    const cleanNewPassword = normalizePasswordInput(dto.newPassword);
    const cleanFullName = typeof dto.fullName === "string" ? dto.fullName.normalize("NFC").trim() : "";
    const genericMismatchMessage =
      "Số điện thoại/tên đăng nhập hoặc số CCCD 12 chữ số không khớp với hồ sơ hộ nông dân đang hoạt động.";
    const lockedError = () =>
      new AppException(
        429,
        "Tài khoản đang tạm khóa do xác thực sai nhiều lần. Vui lòng thử lại sau hoặc gửi yêu cầu nhờ cán bộ HTX duyệt.",
        "ACCOUNT_LOCKED",
      );

    // Chặn sớm theo cặp IP/tài khoản trước khi truy vấn CSDL hoặc băm bcrypt(12) để chống cạn kiệt CPU.
    if (this.lockout.isCccdResetLocked(meta.ip, cleanUsername)) {
      throw lockedError();
    }

    const { rows } = await this.db.query<{
      id: number;
      full_name: string;
      username: string;
      role: Role;
      status: string;
      household_id: number | null;
      locked_until: Date | null;
      cccd_reset_locked_until: Date | null;
      household_cccd: string | null;
      household_name: string | null;
    }>(
      `SELECT u.id, u.full_name, u.username, u.role, u.status, u.household_id,
              u.locked_until, u.cccd_reset_locked_until,
              h1.cccd AS household_cccd, h1.name AS household_name
       FROM users u
       LEFT JOIN households h1 ON h1.id = u.household_id
       WHERE lower(u.username) = lower($1)
       LIMIT 1`,
      [cleanUsername],
    );
    const user = rows[0];
    const now = Date.now();

    // Kiểm tra khóa đồng nhất cho mọi vai trò TRƯỚC khi rẽ nhánh, để phản hồi 400/429 không lộ tài khoản nào là cán bộ/quản trị.
    if (
      this.lockout.isCccdResetLocked(meta.ip, cleanUsername, user?.id) ||
      (user?.cccd_reset_locked_until && user.cccd_reset_locked_until.getTime() > now) ||
      (user?.locked_until && user.locked_until.getTime() > now)
    ) {
      throw lockedError();
    }

    // Chỉ nông hộ đang hoạt động đã gắn hồ sơ hộ mới được khôi phục bằng CCCD; vai trò khác luôn bị coi là không khớp.
    const eligible =
      user && user.role === "farmer" && user.household_id !== null && user.status === "active" ? user : null;
    const cccdMatches =
      eligible !== null &&
      Boolean(eligible.household_cccd) &&
      constantTimeEqualStr((eligible.household_cccd ?? "").trim(), cleanCccd);
    const fullNameMatches =
      eligible !== null &&
      cleanFullName.length > 0 &&
      Boolean(eligible.household_name) &&
      normalizePersonName(cleanFullName) === normalizePersonName(eligible.household_name ?? "");

    if (!eligible || !cccdMatches || !fullNameMatches) {
      const lockMinutes = this.lockout.recordCccdResetFailure(meta.ip, cleanUsername, user?.id);
      if (user) {
        // Khóa thử lại CCCD lưu ở cột riêng: không chạm users.locked_until nên không chặn đăng nhập mật khẩu/Google của chủ tài khoản thật.
        await this.db.query(
          `UPDATE users
           SET cccd_reset_failed_count = CASE WHEN cccd_reset_failed_count + 1 >= $2 THEN 0 ELSE cccd_reset_failed_count + 1 END,
               cccd_reset_locked_until = CASE
                 WHEN $3::int > 0 OR cccd_reset_failed_count + 1 >= $2
                   THEN GREATEST(COALESCE(cccd_reset_locked_until, now()), now() + make_interval(mins => GREATEST($3::int, $4::int)))
                 ELSE cccd_reset_locked_until
               END
           WHERE id = $1`,
          [user.id, CCCD_MAX_FAILED_ATTEMPTS, lockMinutes, CCCD_LOCK_TIERS_MINUTES[0]],
        );
        await this.audit.write(
          { ip: meta.ip },
          { action: "Khôi phục mật khẩu bằng CCCD thất bại", object: user.username },
          { id: user.id, name: user.full_name },
        );
      } else {
        await this.audit.write(
          { ip: meta.ip, user: undefined },
          { action: "Khôi phục mật khẩu bằng CCCD thất bại", object: cleanUsername },
          ANONYMOUS_AUDIT_ACTOR,
        );
      }
      throw badRequest(genericMismatchMessage);
    }

    const passwordHash = await bcrypt.hash(cleanNewPassword, 12);
    const updated = await this.db.query(
      `UPDATE users
       SET password_hash = $2, email = NULL, google_sub = NULL, failed_login_count = 0,
           cccd_reset_failed_count = 0, cccd_reset_locked_until = NULL,
           credential_reset_by = NULL, credential_reset_at = NULL
       WHERE id = $1 AND role = 'farmer' AND household_id IS NOT NULL AND status = 'active'
         AND (locked_until IS NULL OR locked_until <= now())
         AND (cccd_reset_locked_until IS NULL OR cccd_reset_locked_until <= now())`,
      [eligible.id, passwordHash],
    );
    if (updated.rowCount === 0) {
      throw lockedError();
    }

    this.lockout.clearCccdResetFailures(meta.ip, cleanUsername, eligible.id);
    this.lockout.clearLoginPairFailures(meta.ip, cleanUsername);
    const clearedResets = await this.db.query<{ id: number }>(
      "DELETE FROM password_reset_requests WHERE user_id = $1 AND status = 'pending' RETURNING id",
      [eligible.id],
    );
    if (clearedResets.rows.length > 0) {
      await this.notifications.resolveByLinks(
        clearedResets.rows.map((r) => `/admin?section=registrations&id=${r.id}`),
      );
    }
    await this.revokeAllSessions(eligible.id);
    await this.audit.write(
      { ip: meta.ip },
      {
        action: "Đặt lại mật khẩu qua xác minh CCCD",
        object: eligible.username,
        detail: "Đã thu hồi phiên và gỡ email liên kết OAuth",
      },
      { id: eligible.id, name: eligible.full_name },
    );

    // CCCD không phải bí mật tuyệt đối (in trên giấy tờ photo, cán bộ xem được): luôn báo cho chủ tài khoản
    // và Ban điều hành để phát hiện sớm trường hợp người khác chiếm quyền tài khoản nông hộ.
    const resetAtLabel = new Date().toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" });
    await Promise.all([
      this.notifications.notifyUsers([eligible.id], {
        kind: "system",
        title: "Mật khẩu tài khoản vừa được đặt lại",
        body: `Mật khẩu của bạn đã được đặt lại bằng số CCCD lúc ${resetAtLabel}. Nếu không phải bạn thực hiện, hãy báo ngay cho cán bộ HTX để khóa tài khoản.`,
        link: "/portal",
      }),
      this.notifications.notifyRoles(["admin", "htx_head", "htx_deputy"], {
        kind: "system",
        title: "Nông hộ tự đặt lại mật khẩu bằng CCCD",
        body: `Tài khoản ${eligible.full_name} (${eligible.username}) vừa tự đặt lại mật khẩu bằng CCCD lúc ${resetAtLabel}. Liên hệ xác nhận với hộ nếu có dấu hiệu bất thường.`,
        link: "/admin?section=system&sub=audit",
      }),
    ]).catch(() => undefined);

    return { ok: true, mode: "instant" };
  }

  /**
   * Gửi yêu cầu cấp lại mật khẩu chờ Cán bộ HTX / Quản trị viên duyệt.
   * Tuyệt đối không lưu mật khẩu từ phía người gửi ẩn danh và không tiết lộ trạng thái tài khoản.
   */
  async requestPasswordReset(
    dto: ForgotPasswordRequestDto,
    meta: ClientMeta,
  ): Promise<{ ok: true; requested: true; mode: "request"; message: string }> {
    const cleanUsername = dto.username.normalize("NFC").trim();
    const cleanFullName = dto.fullName.normalize("NFC").trim();
    const cleanNote = dto.note?.normalize("NFC").trim() || null;
    const genericResponse = {
      ok: true as const,
      requested: true as const,
      mode: "request" as const,
      message: "Nếu thông tin tài khoản hợp lệ, yêu cầu cấp lại mật khẩu đã được ghi nhận để cán bộ đối chiếu.",
    };

    const { rows } = await this.db.query<{
      id: number;
      full_name: string;
      username: string;
      role: Role;
      status: string;
    }>("SELECT id, full_name, username, role, status FROM users WHERE lower(username) = lower($1) LIMIT 1", [
      cleanUsername,
    ]);
    const user = rows[0];

    if (
      !user ||
      user.status === "pending" ||
      isManagementRole(user.role) ||
      normalizePersonName(cleanFullName) !== normalizePersonName(user.full_name ?? "")
    ) {
      return genericResponse;
    }

    // Hủy tự động các yêu cầu quá hạn trước khi kiểm tra yêu cầu đang chờ duyệt
    await this.db.query(
      "UPDATE password_reset_requests SET status = 'rejected' WHERE user_id = $1 AND status = 'pending' AND expires_at <= now()",
      [user.id],
    );

    const existing = await this.db.query<{ id: number }>(
      "SELECT id FROM password_reset_requests WHERE user_id = $1 AND status = 'pending' AND expires_at > now() LIMIT 1",
      [user.id],
    );
    if (existing.rows[0]) {
      return genericResponse;
    }

    let resetId = 0;
    try {
      const ins = await this.db.query<{ id: number }>(
        `INSERT INTO password_reset_requests (user_id, username, full_name, new_password_hash, note, status, request_ip, expires_at)
         VALUES ($1, $2, $3, NULL, $4, 'pending', $5, now() + interval '24 hours')
         ON CONFLICT (user_id) WHERE status = 'pending' DO NOTHING
         RETURNING id`,
        [user.id, user.username, cleanFullName, cleanNote, meta.ip ?? null],
      );
      if ((ins.rowCount ?? 0) === 0) {
        return genericResponse;
      }
      resetId = Number(ins.rows[0]?.id ?? 0);
    } catch (error) {
      if ((error as { code?: string }).code === "23505") {
        return genericResponse;
      }
      throw error;
    }

    const recipientRoles =
      user.role === "farmer" && user.status === "active"
        ? ["admin", "htx_head", "htx_deputy", "support_specialist", "htx_officer"]
        : ["admin", "htx_head", "support_specialist"];
    await this.notifications.notifyRoles(recipientRoles, {
      kind: "system",
      title: `Yêu cầu cấp lại mật khẩu: ${cleanFullName} (${user.username})`,
      body: cleanNote ? `Ghi chú: ${cleanNote}` : "Chờ đối chiếu và phê duyệt.",
      link: resetId > 0 ? `/admin?section=registrations&id=${resetId}` : "/admin?section=registrations",
    });

    await this.audit.write(
      { ip: meta.ip, user: undefined },
      {
        action: "Gửi yêu cầu cấp lại mật khẩu",
        object: user.username,
        detail: cleanNote ? `Người khai: ${cleanFullName} - Ghi chú: ${cleanNote}` : `Người khai: ${cleanFullName}`,
      },
      ANONYMOUS_AUDIT_ACTOR,
    );

    return genericResponse;
  }

  /** Xác minh mã OTP bước 2 (TOTP 6 chữ số hoặc mã dự phòng một lần) và cấp phiên đăng nhập. */
  async verifyOtpLogin(
    dto: VerifyOtpChallengeDto,
    meta: ClientMeta,
  ): Promise<SessionResult & { tokens: IssuedTokens }> {
    return verifyOtpLoginFlow(
      {
        db: this.db,
        tokens: this.tokens,
        audit: this.audit,
        keyring: this.twoFactorKeys,
        issueSession: (userId, clientMeta, knownTokenVersion) =>
          this.issueSession(userId, clientMeta, knownTokenVersion),
        rowToAuthUser,
        sessionOf: (authUser) => this.sessionOf(authUser),
      },
      dto,
      meta,
    );
  }

  /** Khởi tạo khóa bí mật TOTP mới để người dùng quét mã QR trên ứng dụng xác thực trước khi kích hoạt. */
  async setupTwoFactor(user: AuthUser) {
    return setupTwoFactorFlow({ db: this.db, keyring: this.twoFactorKeys }, user);
  }

  /** Xác nhận lại mật khẩu hiện tại cùng mã TOTP 6 chữ số đầu tiên rồi bật xác thực 2 lớp kèm bộ 8 mã dự phòng. */
  async enableTwoFactor(user: AuthUser, dto: EnableTwoFactorDto, ip?: string) {
    return enableTwoFactorFlow(
      {
        db: this.db,
        audit: this.audit,
        keyring: this.twoFactorKeys,
        revokeAllSessions: (userId) => this.revokeAllSessions(userId),
        revokeOtherSessions: (authUser, reqIp) => this.revokeOtherSessions(authUser, reqIp),
      },
      user,
      dto,
      ip,
    );
  }

  /** Tắt xác thực 2 lớp sau khi đối chiếu đồng thời mật khẩu hiện tại VÀ mã OTP 6 chữ số hoặc mã dự phòng 8 ký tự. */
  async disableTwoFactor(user: AuthUser, dto: DisableTwoFactorDto, ip?: string) {
    return disableTwoFactorFlow(
      {
        db: this.db,
        audit: this.audit,
        notifications: this.notifications,
        keyring: this.twoFactorKeys,
        revokeAllSessions: (userId) => this.revokeAllSessions(userId),
        revokeOtherSessions: (authUser, reqIp) => this.revokeOtherSessions(authUser, reqIp),
      },
      user,
      dto,
      ip,
    );
  }

  /** Danh sách các phiên đăng nhập còn hiệu lực của tài khoản để quản lý & đăng xuất từ xa. */
  async listSessions(user: AuthUser) {
    return listUserSessions(this.db, user);
  }

  /** Đăng xuất từ xa một phiên cụ thể theo id (hủy tức thì cả refresh token và access token gắn sid). */
  async revokeSession(user: AuthUser, sessionId: number, ip?: string) {
    return revokeSingleUserSession(
      { db: this.db, audit: this.audit, notifications: this.notifications },
      user,
      sessionId,
      ip,
    );
  }

  /** Đăng xuất từ xa toàn bộ các thiết bị khác (giữ lại phiên hiện tại). */
  async revokeOtherSessions(user: AuthUser, ip?: string) {
    return revokeOtherUserSessions(
      { db: this.db, audit: this.audit, notifications: this.notifications },
      user,
      ip,
    );
  }

  /** Cập nhật hoặc gỡ ảnh đại diện của tài khoản đang đăng nhập (đồng bộ sang hộ nếu là nông hộ). */
  async updateAvatar(user: AuthUser, avatarId: number | null, ip?: string): Promise<{ avatarUrl: string | null }> {
    let nextAvatarId: number | null = null;
    if (avatarId !== null && avatarId !== undefined) {
      if (this.uploads) {
        const [validId] = await this.uploads.assertUsable([avatarId], user, "avatar", user.householdId, {
          imagesOnly: true,
        });
        nextAvatarId = validId ?? null;
      } else {
        const { rows } = await this.db.query<{ id: number; mime_type: string }>(
          `SELECT id, mime_type
           FROM attachments
           WHERE id = $1 AND owner_user_id = $2 AND purpose = 'avatar'
           LIMIT 1`,
          [avatarId, user.id],
        );
        const att = rows[0];
        if (!att || !att.mime_type.startsWith("image/")) {
          throw badRequest("Tệp ảnh đại diện không hợp lệ hoặc không thuộc về bạn.");
        }
        nextAvatarId = Number(att.id);
      }
    }

    const updated = await this.db.query<{ avatar_url: string | null }>(
      `UPDATE users u
       SET avatar_id = $1
       WHERE u.id = $2
       RETURNING ${publicAttachmentUrlSql("u.avatar_id")} AS avatar_url`,
      [nextAvatarId, user.id],
    );
    if (updated.rowCount === 0) throw notFound("Không tìm thấy tài khoản.");

    if (user.role === "farmer" && user.householdId !== null) {
      await this.db.query("UPDATE households SET avatar_id = $1 WHERE id = $2", [nextAvatarId, user.householdId]);
    }

    await this.audit.write(
      { ip, user },
      {
        action: nextAvatarId ? "Cập nhật ảnh đại diện" : "Gỡ ảnh đại diện",
        object: user.username,
        detail: nextAvatarId ? `Ảnh đính kèm #${nextAvatarId}` : "Xóa ảnh đại diện tài khoản",
      },
    );

    return { avatarUrl: updated.rows[0]?.avatar_url ?? null };
  }

  /** Bật/tắt tùy chọn hiển thị công khai ảnh đại diện của tài khoản (đồng bộ với quyền QR của hộ nếu là nông hộ). */
  async updateAvatarConsent(
    user: AuthUser,
    publicAvatarConsent: boolean,
    ip?: string,
  ): Promise<{ publicAvatarConsent: boolean }> {
    const updated = await this.db.query<{ public_avatar_consent: boolean }>(
      `UPDATE users
       SET public_avatar_consent = $1
       WHERE id = $2
       RETURNING public_avatar_consent`,
      [publicAvatarConsent, user.id],
    );
    if (updated.rowCount === 0) throw notFound("Không tìm thấy tài khoản.");

    if (user.role === "farmer" && user.householdId !== null) {
      await this.db.query("UPDATE households SET public_trace_consent = $1 WHERE id = $2", [
        publicAvatarConsent,
        user.householdId,
      ]);
    }

    await this.audit.write(
      { ip, user },
      {
        action: "Cập nhật quyền hiển thị công khai ảnh đại diện",
        object: user.username,
        detail: publicAvatarConsent
          ? "Cho phép hiển thị công khai ảnh đại diện"
          : "Tắt hiển thị công khai ảnh đại diện",
      },
    );

    return { publicAvatarConsent: Boolean(updated.rows[0]?.public_avatar_consent) };
  }

  private async revokeAllSessions(userId: number) {
    await revokeAllUserSessions(this.db, this.notifications, userId);
  }

  private async issueSession(
    userId: number,
    meta: ClientMeta,
    knownTokenVersion?: number,
    familyStartedAt?: Date,
  ): Promise<IssuedTokens> {
    return issueUserSession(
      {
        db: this.db,
        tokens: this.tokens,
        refreshTtlDays: this.refreshTtlDays,
        notifications: this.notifications,
      },
      userId,
      meta,
      knownTokenVersion,
      familyStartedAt,
    );
  }
}
