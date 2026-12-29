import { Body, Controller, Get, HttpCode, Ip, Param, Post, Query } from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import type { AuthUser } from "../../auth/auth-user";
import { Authorize, CurrentUser } from "../../auth/auth.decorators";
import { CrudController } from "../../common/crud/crud-controller.factory";
import { ParseRecordIdPipe, strictPipe } from "../../common/pipes/validation.pipes";
import { RateLimitTier } from "../../common/throttler/rate-limit.policy";
import {
  CreateHouseholdDto,
  HouseholdDiaryQueryDto,
  ImportHouseholdsDto,
  IssueHouseholdAccountDto,
  ListHouseholdsQueryDto,
  UpdateHouseholdDto,
} from "./households.dto";
import { HouseholdsService } from "./households.service";

@Controller("households")
export class HouseholdsController extends CrudController("households", CreateHouseholdDto, UpdateHouseholdDto) {
  constructor(private readonly households: HouseholdsService) {
    super(households);
  }

  @Get()
  @Authorize("households", "read")
  override list(@CurrentUser() user: AuthUser, @Query() query: ListHouseholdsQueryDto) {
    return this.households.list(user, query as ListHouseholdsQueryDto & Record<string, unknown>);
  }

  @Get(":id/diary")
  @Throttle(RateLimitTier.HOUSEHOLD_DIARY)
  @Authorize("households", "read")
  diary(
    @Param("id", ParseRecordIdPipe) id: number,
    @CurrentUser() user: AuthUser,
    @Query(strictPipe(HouseholdDiaryQueryDto)) query: HouseholdDiaryQueryDto,
  ) {
    return this.households.diary(id, user, query);
  }

  /** Nhập danh sách hộ (cập nhật theo `code`): `{ created, updated, errors: [{ row, message }] }`. */
  @Post("import")
  @Throttle(RateLimitTier.BULK_MUTATION)
  @HttpCode(200)
  @Authorize("households", "create")
  import(@Body() dto: ImportHouseholdsDto, @CurrentUser() user: AuthUser, @Ip() ip: string) {
    return this.households.import(dto.rows, user, ip);
  }

  /** Ban hành hoặc cấp lại tài khoản đăng nhập cho hộ nông dân sau khi đã thiết lập hồ sơ hộ. */
  @Post(":id/issue-account")
  @Throttle(RateLimitTier.ACCOUNT_ISSUE)
  @HttpCode(200)
  @Authorize("households", "update")
  issueAccount(
    @Param("id", ParseRecordIdPipe) id: number,
    @Body() dto: IssueHouseholdAccountDto,
    @CurrentUser() user: AuthUser,
    @Ip() ip: string,
  ) {
    return this.households.issueAccount(id, dto, user, ip);
  }
}
