export const REPORT_TYPES = [
  "household-logbook",
  "households",
  "journal",
  "spray",
  "lab-tests",
  "violations",
  "harvest",
  "training-registrations",
] as const;
export type ReportType = (typeof REPORT_TYPES)[number];

export const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const MAX_EXPORT_ROWS = 10_000;
export const PREVIEW_EXPORT_ROWS = 100;
export const MAX_EVIDENCE_PHOTOS = 300;

export const REPORT_LABELS_VN: Record<ReportType, string> = {
  "household-logbook": "Sổ nhật ký canh tác hộ dân",
  households: "Báo cáo hộ nông dân",
  journal: "Báo cáo nhật ký canh tác",
  spray: "Báo cáo nhật ký phun thuốc",
  "lab-tests": "Báo cáo kiểm nghiệm",
  violations: "Báo cáo vi phạm",
  harvest: "Báo cáo thu hoạch",
  "training-registrations": "Báo cáo tập huấn",
};

export const HOUSEHOLD_STATUS_VN: Record<string, string> = {
  qualified: "Đạt chuẩn",
  improve: "Cần cải thiện",
  pending: "Chờ duyệt",
  violation: "Vi phạm",
  warning: "Cảnh báo",
  revoked: "Thu hồi",
};

export const PLOT_STATUS_VN: Record<string, string> = {
  approved: "Đủ điều kiện",
  improve: "Cần cải thiện",
  violation: "Vi phạm",
  pending: "Chờ duyệt",
};

export const MRL_STATUS_VN: Record<string, string> = {
  pass: "Đạt",
  exceeded: "Vượt ngưỡng",
  warning: "Cảnh báo",
  fail: "Vượt ngưỡng",
};

export const LAB_RESULT_VN: Record<string, string> = {
  pass: "Đạt",
  warning: "Cảnh báo",
  fail: "Không đạt",
};

export const VIOLATION_SEVERITY_VN: Record<string, string> = {
  critical: "Nghiêm trọng",
  warning: "Cảnh báo",
  high: "Nghiêm trọng",
  medium: "Trung bình",
  low: "Nhẹ",
};

export const VIOLATION_STATUS_VN: Record<string, string> = {
  open: "Đang mở",
  resolved: "Đã khắc phục",
};

export const HARVEST_STATUS_VN: Record<string, string> = {
  exported: "Đã xuất khẩu",
  delivered: "Đã giao hàng",
  in_transit: "Đang vận chuyển",
  sampling: "Đang lấy mẫu",
  harvested: "Đã thu hoạch",
  inspecting: "Đang kiểm định",
  allocated: "Đã cấp mã",
};

export const TRAINING_REG_STATUS_VN: Record<string, string> = {
  registered: "Đã đăng ký",
  attended: "Có mặt",
  absent: "Vắng mặt",
  cancelled: "Đã hủy",
};

export const COMPLIANCE_STATUS_VN: Record<string, string> = {
  compliant: "Tuân thủ quy trình",
  warning: "Cần lưu ý",
  violation: "Sai lệch quy trình",
};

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
  zoneAddress: string;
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
  type: ReportType;
  filename: string;
  headers: string[];
  rows: string[][];
  total: number;
  mode: "summary" | "household_detail";
  householdMeta: ReportHouseholdMeta | null;
  coopMeta?: ReportCoopMeta;
  evidencePhotos: ReportEvidencePhotoItem[];
  videoOnlyEvidences?: ReportVideoOnlyEvidenceItem[];
  truncatedPhotoCount: number;
  summaryStats?: ReportSummaryStats;
}

export interface ReportFilter {
  from?: string;
  to?: string;
  villageId?: number;
  householdId?: number;
  includePhotos?: boolean;
  includeInvoices?: boolean;
}

export interface InternalBuildResult {
  headers: string[];
  rows: unknown[][];
  total: number;
  evidencePhotos: ReportEvidencePhotoItem[];
  videoOnlyEvidences?: ReportVideoOnlyEvidenceItem[];
  truncatedPhotoCount: number;
  summaryStats?: ReportSummaryStats;
}

export interface UnifiedLogItem {
  isoDate: string;
  createdMs: number;
  sortKind: number;
  plotCode: string;
  categoryText: string;
  workAndInputText: string;
  safetyText: string;
  gpsVerified: boolean;
  isVerified: boolean;
  verificationFullLabel: string;
  verificationShortLabel: string;
  recorder: string;
  photoCategoryLabel: string;
  activityTitle: string;
  detailSummary: string;
  fieldAttachmentIds: number[];
  invoiceAttachmentIds: number[];
}
