import { Body, Controller, Get, Header, HttpCode, Ip, Param, Patch, Post } from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import type { AuthUser } from "../../auth/auth-user";
import { Authorize, CurrentUser } from "../../auth/auth.decorators";
import { ParseRecordIdPipe } from "../../common/pipes/validation.pipes";
import { RateLimitTier } from "../../common/throttler/rate-limit.policy";
import { SearchInquiriesDto, UpdateInquiryDto } from "./partner-inquiries.dto";
import { PartnerInquiriesService } from "./partner-inquiries.service";

@Controller("partner-inquiries")
export class PartnerInquiriesController {
  constructor(private readonly inquiries: PartnerInquiriesService) {}

  @Get("pending")
  @Authorize("partner-inquiries", "read")
  @Throttle(RateLimitTier.ADMIN_LOOKUP)
  @Header("Cache-Control", "private, no-store")
  pending(@CurrentUser() user: AuthUser) {
    return this.inquiries.pending(user);
  }

  // Từ khóa có thể chứa email. Chỉ nhận qua thân yêu cầu để tránh lưu trong URL.
  @Post("search")
  @HttpCode(200)
  @Authorize("partner-inquiries", "read")
  @Throttle(RateLimitTier.ADMIN_LOOKUP)
  @Header("Cache-Control", "private, no-store")
  search(@CurrentUser() user: AuthUser, @Body() dto: SearchInquiriesDto) {
    return this.inquiries.search(user, dto);
  }

  @Get(":id")
  @Authorize("partner-inquiries", "read")
  @Throttle(RateLimitTier.ADMIN_LOOKUP)
  @Header("Cache-Control", "private, no-store")
  detail(@CurrentUser() user: AuthUser, @Param("id", ParseRecordIdPipe) id: number) {
    return this.inquiries.detail(user, id);
  }

  @Patch(":id")
  @Authorize("partner-inquiries", "update")
  @Throttle(RateLimitTier.INQUIRY_UPDATE)
  @Header("Cache-Control", "private, no-store")
  update(
    @CurrentUser() user: AuthUser,
    @Param("id", ParseRecordIdPipe) id: number,
    @Body() dto: UpdateInquiryDto,
    @Ip() ip: string,
  ) {
    return this.inquiries.update(user, id, dto, ip);
  }
}
