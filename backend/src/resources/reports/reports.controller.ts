import { Controller, Get, Ip, Param, Query, Res } from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import type { Response } from "express";
import type { AuthUser } from "../../auth/auth-user";
import { Authorize, CurrentUser } from "../../auth/auth.decorators";
import { RateLimitTier } from "../../common/throttler/rate-limit.policy";
import { parseBoolParam } from "./reports.helpers";
import { ReportsService } from "./reports.service";

@Controller("reports")
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get(":type")
  @Throttle(RateLimitTier.REPORT_EXPORT)
  @Authorize("reports", "read")
  async exportReport(
    @Param("type") type: string,
    @Query() query: Record<string, unknown>,
    @CurrentUser() user: AuthUser,
    @Ip() ip: string,
    @Res() res: Response,
  ) {
    if (query.format === "json") {
      const recordAudit =
        parseBoolParam(query.audit) || parseBoolParam(query.export);
      const data = await this.reports.getReportData(type, query, user, ip, recordAudit);
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.setHeader("Cache-Control", "no-store");
      res.status(200).json(data);
      return;
    }

    const { filename, csv } = await this.reports.exportCsv(type, query, user, ip);
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "no-store");
    res.status(200).send(csv);
  }
}
