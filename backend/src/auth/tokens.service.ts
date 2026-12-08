import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { JwtService } from "@nestjs/jwt";
import type { CookieOptions, Response } from "express";
import type { AppConfig } from "../config/configuration";

export const ACCESS_COOKIE = "htx_access";
export const REFRESH_COOKIE = "htx_refresh";
export const CSRF_COOKIE = "htx_csrf";
export const SESSION_HINT_COOKIE = "htx_sid";
export const JWT_ISSUER = "puc-krongbuk-api";
export const JWT_AUDIENCE = "puc-krongbuk-client";

export interface VerifiedAccessToken {
  userId: number;
  tokenVersion: number;
  sessionId: number;
}

@Injectable()
export class TokensService {
  private readonly jwtConfig: AppConfig["jwt"];
  private readonly cookieSecure: boolean;

  constructor(
    private readonly jwt: JwtService,
    config: ConfigService<AppConfig, true>,
  ) {
    this.jwtConfig = config.get("jwt", { infer: true });
    this.cookieSecure = config.get("cookieSecure", { infer: true });
  }

  signAccessToken(userId: number, tokenVersion: number, sessionId: number): Promise<string> {
    if (!Number.isInteger(sessionId) || sessionId <= 0) {
      throw new Error("Mã phiên đăng nhập (sid) hợp lệ là bắt buộc khi cấp access token.");
    }
    const claims: { ver: number; sid: number } = { ver: tokenVersion, sid: sessionId };
    return this.jwt.signAsync(claims, {
      subject: String(userId),
      algorithm: "HS256",
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
    });
  }

  /** Trả về id người dùng, phiên bản token và mã phiên bắt buộc (`sid > 0`) khi token hợp lệ, ngược lại null. */
  async verifyAccessToken(token: string): Promise<VerifiedAccessToken | null> {
    if (typeof token !== "string" || token.length < 16 || token.length > 4096) {
      return null;
    }
    try {
      const payload = await this.jwt.verifyAsync<{ sub?: string; ver?: number; sid?: number }>(token, {
        algorithms: ["HS256"],
        issuer: JWT_ISSUER,
        audience: JWT_AUDIENCE,
      });
      const userId = Number(payload.sub);
      const tokenVersion = payload.ver === undefined ? 0 : Number(payload.ver);
      const sid = payload.sid !== undefined ? Number(payload.sid) : NaN;
      if (
        !Number.isInteger(userId) ||
        userId <= 0 ||
        !Number.isInteger(tokenVersion) ||
        tokenVersion < 0 ||
        !Number.isInteger(sid) ||
        sid <= 0
      ) {
        return null;
      }
      return { userId, tokenVersion, sessionId: sid };
    } catch {
      return null;
    }
  }

  /** Refresh token là chuỗi ngẫu nhiên; chỉ lưu băm SHA-256 trong CSDL. */
  newRefreshToken(): { token: string; hash: string } {
    const token = randomBytes(48).toString("base64url");
    return { token, hash: this.hashToken(token) };
  }

  hashToken(token: string): string {
    return createHash("sha256").update(token).digest("hex");
  }

  /** Khóa ký HMAC gắn chặt với `(sessionId, userId)` dành riêng cho trình duyệt cùng nguồn (Same-Origin). */
  deriveCsrfSigningKey(userId: number, sessionId: number): string {
    return createHmac("sha256", this.jwtConfig.accessSecret)
      .update(`csrf:v1:${sessionId}:${userId}`, "utf8")
      .digest("hex");
  }

  /**
   * Ký dấu hiệu phiên nhẹ (`uid.sid.expSec.mac`) bằng HMAC-SHA256 để trình duyệt đã đăng nhập
   * vẫn nhận được `401` (kích hoạt tự làm mới phiên ngầm `/api/auth/refresh`) và mở được `/admin`
   * ngay cả sau khi `htx_access` (15 phút) hết hạn, trong khi khách vãng lai hoặc công cụ dò quét
   * không thể giả mạo cookie này để thăm dò danh sách endpoint nội bộ.
   */
  signSessionHint(userId: number, sessionId: number, expiresAtMs?: number): string {
    const expSec = Math.floor(
      (expiresAtMs ?? Date.now() + this.jwtConfig.refreshTtlDays * 24 * 60 * 60 * 1000) / 1000,
    );
    const payload = `${userId}.${sessionId}.${expSec}`;
    const mac = createHmac("sha256", this.jwtConfig.accessSecret)
      .update(`sid-hint:v1:${payload}`, "utf8")
      .digest("base64url");
    return `${payload}.${mac}`;
  }

  verifySessionHint(raw: unknown): { userId: number; sessionId: number } | null {
    if (typeof raw !== "string" || raw.length < 48 || raw.length > 160) {
      return null;
    }
    const parts = raw.split(".");
    if (parts.length !== 4) return null;
    const [uidStr, sidStr, expStr, macProvided] = parts;
    if (!uidStr || !sidStr || !expStr || !macProvided) return null;
    if (
      !/^[1-9]\d{0,11}$/.test(uidStr) ||
      !/^[1-9]\d{0,14}$/.test(sidStr) ||
      !/^\d{10,12}$/.test(expStr) ||
      !/^[A-Za-z0-9_-]{43}$/.test(macProvided)
    ) {
      return null;
    }
    const expSec = Number(expStr);
    if (!Number.isSafeInteger(expSec) || expSec * 1000 <= Date.now()) {
      return null;
    }
    const payload = `${uidStr}.${sidStr}.${expStr}`;
    const expectedBuf = createHmac("sha256", this.jwtConfig.accessSecret)
      .update(`sid-hint:v1:${payload}`, "utf8")
      .digest();
    const providedBuf = Buffer.from(macProvided, "base64url");
    if (providedBuf.length !== expectedBuf.length || !timingSafeEqual(providedBuf, expectedBuf)) {
      return null;
    }
    return { userId: Number(uidStr), sessionId: Number(sidStr) };
  }

  /**
   * Kiểm tra nhanh (đồng bộ, không chạm CSDL) xem yêu cầu có mang dấu vết phiên từng được máy chủ ký thật hay không
   * (`htx_sid` còn hạn hoặc `htx_access` có chữ ký máy chủ hợp lệ kể cả khi vừa hết hạn 15 phút).
   */
  hasAuthenticSessionPresence(cookies: Record<string, unknown> | undefined): boolean {
    if (!cookies) return false;
    if (this.verifySessionHint(cookies[SESSION_HINT_COOKIE]) !== null) {
      return true;
    }
    const rawAccess = cookies[ACCESS_COOKIE];
    if (typeof rawAccess !== "string" || rawAccess.length < 16 || rawAccess.length > 4096) {
      return false;
    }
    try {
      const payload = this.jwt.verify<{ sub?: string; sid?: number }>(rawAccess, {
        algorithms: ["HS256"],
        issuer: JWT_ISSUER,
        audience: JWT_AUDIENCE,
        ignoreExpiration: true,
      });
      const uid = Number(payload.sub);
      const sid = payload.sid !== undefined ? Number(payload.sid) : NaN;
      return Number.isInteger(uid) && uid > 0 && Number.isInteger(sid) && sid > 0;
    } catch {
      return false;
    }
  }

  private baseCookie(): CookieOptions {
    return { httpOnly: true, secure: this.cookieSecure, sameSite: "lax" };
  }

  private csrfCookieOptions(): CookieOptions {
    return { httpOnly: false, secure: this.cookieSecure, sameSite: "lax", path: "/" };
  }

  setAuthCookies(res: Response, accessToken: string, refreshToken: string): void {
    const accessMaxAge = this.jwtConfig.accessTtlMin * 60 * 1000;
    const refreshMaxAge = this.jwtConfig.refreshTtlDays * 24 * 60 * 60 * 1000;
    res.cookie(ACCESS_COOKIE, accessToken, {
      ...this.baseCookie(),
      path: "/",
      maxAge: accessMaxAge,
    });
    res.cookie(REFRESH_COOKIE, refreshToken, {
      ...this.baseCookie(),
      path: "/api/auth",
      maxAge: refreshMaxAge,
    });
    const decoded = this.jwt.decode(accessToken) as { sub?: string; sid?: number } | null;
    const uid = decoded?.sub ? Number(decoded.sub) : NaN;
    const sid = decoded?.sid !== undefined ? Number(decoded.sid) : NaN;
    if (Number.isInteger(uid) && uid > 0 && Number.isInteger(sid) && sid > 0) {
      res.cookie(CSRF_COOKIE, this.deriveCsrfSigningKey(uid, sid), {
        ...this.csrfCookieOptions(),
        maxAge: accessMaxAge,
      });
      res.cookie(SESSION_HINT_COOKIE, this.signSessionHint(uid, sid, Date.now() + refreshMaxAge), {
        ...this.baseCookie(),
        path: "/",
        maxAge: refreshMaxAge,
      });
    }
  }

  clearAuthCookies(res: Response): void {
    res.clearCookie(ACCESS_COOKIE, { ...this.baseCookie(), path: "/" });
    res.clearCookie(REFRESH_COOKIE, { ...this.baseCookie(), path: "/api/auth" });
    res.clearCookie(CSRF_COOKIE, this.csrfCookieOptions());
    res.clearCookie(SESSION_HINT_COOKIE, { ...this.baseCookie(), path: "/" });
  }
}
