export type ReportBackendType =
  | "household-logbook"
  | "households"
  | "journal"
  | "spray"
  | "lab-tests"
  | "violations"
  | "harvest"
  | "training-registrations";

export interface ReportHouseholdPlotItem {
  plotCode: string;
  areaHa: number;
  variety: string | null;
  plantedYear: number | null;
  zoneCode: string | null;
  statusLabel: string;
}

export interface ReportHouseholdMeta {
  id: number;
  code: string;
  name: string;
  cccd: string;
  phone: string;
  villageId: number | null;
  villageName: string;
  plotCount: number;
  areaHa: number;
  status: string;
  statusLabel: string;
  pucCode: string;
  zoneName: string;
  zoneAddress?: string;
  gaccCode: string | null;
  coopLegalName: string;
  coopAddress: string;
  tracePath: string;
  plots: ReportHouseholdPlotItem[];
}

export interface ReportEvidencePhotoItem {
  refCode: string;
  attachmentId: number;
  url: string;
  mimeType: string;
  category: "field" | "violation_fix" | "invoice";
  categoryLabel: string;
  date: string;
  plotCode: string;
  activityTitle: string;
  detailSummary: string;
  gpsStatusLabel: string;
  verificationLabel: string;
  recorder: string;
}

export interface ReportVideoOnlyEvidenceItem {
  refCode: string;
  videoCount: number;
  category: "field" | "violation_fix";
  categoryLabel: string;
  date: string;
  plotCode: string;
  activityTitle: string;
  detailSummary: string;
  gpsStatusLabel: string;
  verificationLabel: string;
  recorder: string;
}

export interface ReportSummaryStats {
  totalRecords: number;
  verifiedCount: number;
  selfDeclaredCount: number;
  gpsVerifiedCount: number;
  fieldPhotoCount: number;
  videoCount: number;
  invoicePhotoCount: number;
}

export interface ReportCoopMeta {
  coopLegalName: string;
  coopAddress: string;
  activeHouseholdCount: number;
  totalPlotCount: number;
  totalAreaHa: number;
  generatedAtIso: string;
}

export interface ReportDataPayload {
  type: ReportBackendType;
  filename: string;
  headers: string[];
  rows: string[][];
  total: number;
  mode?: "summary" | "household_detail";
  householdMeta?: ReportHouseholdMeta | null;
  coopMeta?: ReportCoopMeta;
  evidencePhotos?: ReportEvidencePhotoItem[];
  videoOnlyEvidences?: ReportVideoOnlyEvidenceItem[];
  truncatedPhotoCount?: number;
  summaryStats?: ReportSummaryStats;
}

export interface PrintableReportRenderOptions {
  previewOnly?: boolean;
}

export interface PrintableReportDocSpec {
  title: string;
  docTitle: string;
  desc: string;
}

export interface PrintableReportContextMeta {
  from: string;
  to: string;
  villageName?: string;
}

export interface PreparedPhoto extends ReportEvidencePhotoItem {
  resolvedSrc: string;
  failed?: boolean;
}
