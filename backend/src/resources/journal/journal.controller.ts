import { Body, Controller, Get, Query, HttpCode, Ip, Param, Post } from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import { RateLimitTier } from "../../common/throttler/rate-limit.policy";
import type { AuthUser } from "../../auth/auth-user";
import { Authorize, CurrentUser } from "../../auth/auth.decorators";
import { CrudController } from "../../common/crud/crud-controller.factory";
import { ParseRecordIdPipe, strictPipe } from "../../common/pipes/validation.pipes";
import { CreateJournalDto, DiaryQueryDto, UpdateJournalDto, VerifyJournalDto } from "./journal.dto";
import { JournalService } from "./journal.service";

@Controller("journal")
export class JournalController extends CrudController("journal", CreateJournalDto, UpdateJournalDto) {
  constructor(private readonly journalService: JournalService) {
    super(journalService);
  }

  @Get("diary")
  @Authorize("journal", "read")
  @Throttle(RateLimitTier.HOUSEHOLD_DIARY)
  diary(@CurrentUser() user: AuthUser, @Query(strictPipe(DiaryQueryDto)) query: DiaryQueryDto) {
    return this.journalService.diary(user, query);
  }

  @Post(":id/verify")
  @HttpCode(200)
  @Authorize("approvals", "read")
  verifyEntry(
    @Param("id", ParseRecordIdPipe) id: number,
    @Body(strictPipe(VerifyJournalDto)) dto: VerifyJournalDto,
    @CurrentUser() user: AuthUser,
    @Ip() ip: string,
  ) {
    return this.journalService.verifyEntry(id, dto, user, ip);
  }
}
