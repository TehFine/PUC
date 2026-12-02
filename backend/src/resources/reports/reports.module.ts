import { Module } from "@nestjs/common";
import { ReportsController } from "./reports.controller";
import { ReportsService } from "./reports.service";

@Module({
  controllers: [ReportsController],
  providers: [ReportsService],
  exports: [ReportsService],
})
export class ReportsModule {}

export { ReportsController } from "./reports.controller";
export { ReportsService } from "./reports.service";
export {
  REPORT_TYPES,
  type ReportDataPayload,
  type ReportEvidencePhotoItem,
  type ReportFilter,
  type ReportHouseholdMeta,
  type ReportHouseholdPlotItem,
  type ReportSummaryStats,
  type ReportType,
} from "./reports.types";
