import { Body, Controller, Get, HttpCode, Ip, Patch, Post, Res } from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import { IsBoolean, IsInt, IsOptional, Min } from "class-validator";
import type { Response } from "express";
import type { AuthUser } from "../../auth/auth-user";
import { Authorize, CurrentUser } from "../../auth/auth.decorators";
import { RateLimitTier } from "../../common/throttler/rate-limit.policy";
import { ProfileService } from "./profile.service";

export class UpdateHouseholdAvatarDto {
  @IsOptional()
  @IsInt({ message: "Mã ảnh đại diện không hợp lệ." })
  @Min(1, { message: "Mã ảnh đại diện không hợp lệ." })
  avatarId?: number | null;
}

export class UpdateTraceConsentDto {
  @IsBoolean({ message: "Giá trị đồng ý hiển thị không hợp lệ." })
  publicTraceConsent!: boolean;
}

/** `GET /api/portal/profile`, `POST /api/portal/profile/reveal-cccd`, `PATCH /api/portal/profile/avatar` & `PATCH /api/portal/profile/trace-consent`. */
@Controller("portal")
export class ProfileController {
  constructor(private readonly service: ProfileService) {}

  @Get("profile")
  @Authorize("portal", "read")
  profile(@CurrentUser() user: AuthUser) {
    return this.service.profile(user);
  }

  @Post("profile/reveal-cccd")
  @HttpCode(200)
  @Throttle(RateLimitTier.AUTH_SENSITIVE_ACCOUNT)
  @Authorize("portal", "read")
  revealCccd(
    @CurrentUser() user: AuthUser,
    @Ip() ip: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    res.setHeader("Cache-Control", "private, no-store, max-age=0");
    return this.service.revealCccd(user, { ip });
  }

  @Patch("profile/avatar")
  @Authorize("portal", "create")
  updateAvatar(@Body() dto: UpdateHouseholdAvatarDto, @CurrentUser() user: AuthUser, @Ip() ip: string) {
    return this.service.updateAvatar(dto.avatarId ?? null, user, { ip });
  }

  @Patch("profile/trace-consent")
  @Authorize("portal", "create")
  updateTraceConsent(@Body() dto: UpdateTraceConsentDto, @CurrentUser() user: AuthUser, @Ip() ip: string) {
    return this.service.updateTraceConsent(dto.publicTraceConsent, user, { ip });
  }
}
