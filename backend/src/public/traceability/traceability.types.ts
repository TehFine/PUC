import type { AuditService } from "../../audit/audit.service";
import type { AuthUser } from "../../auth/auth-user";
import type { DatabaseService } from "../../database/database.service";

export const UNIFORM_AUDIT_PASS_ERR =
  "Thẻ đoàn thẩm định không hợp lệ, đã hết hạn hoặc không thuộc phạm vi vùng trồng này.";
export const AUDIT_PASS_WINDOW_MS = 60_000;
export const AUDIT_PASS_MAX_FAILS = process.env.NODE_ENV === "test" ? 25 : 10;

export type ViewerTier = "public" | "enterprise" | "authority";

export const TIER_RANK: Record<ViewerTier, number> = {
  public: 1,
  enterprise: 2,
  authority: 3,
};

export const TIER_LABELS: Record<ViewerTier, string> = {
  public: "Công khai",
  enterprise: "Doanh nghiệp liên kết",
  authority: "Cơ quan quản lý",
};

export const TRACE_ROLE_LABELS_VN: Record<string, string> = {
  admin: "Quản trị viên",
  htx_head: "Trưởng HTX",
  htx_deputy: "Phó HTX",
  support_specialist: "Chuyên viên hỗ trợ",
  htx_officer: "Cán bộ HTX",
  inspector: "Kiểm tra viên",
  village_officer: "Cán bộ thôn",
  enterprise: "Doanh nghiệp liên kết",
  farmer: "Nông hộ",
  delegation_guest: "Đoàn công tác",
  field_auditor: "Đoàn thẩm định thực địa",
};

export const DEFAULT_ZONE_CENTER = { lat: 13.13, lng: 108.19 };
export const DEFAULT_COOP_NAME = "Hợp tác xã Kinh doanh - Dịch vụ Tổng hợp Cư Né";

/** Che CCCD thống nhất: chỉ giữ 2 số cuối (ví dụ `**********89`), NULL khi hộ chưa khai CCCD. */
export const CCCD_MASKED_SQL =
  "CASE WHEN h.cccd IS NOT NULL AND btrim(h.cccd) <> '' THEN '**********' || right(btrim(h.cccd), 2) ELSE NULL END";

/** Nhãn trung tính cho lượt đối chứng GPS của chủ hộ chưa đồng ý công khai tên (Nghị định 13/2023/NĐ-CP). */
export const NEUTRAL_FARMER_ACTOR_LABEL = "Chủ hộ thành viên HTX";

export const MAX_TRACE_STREAMS_PER_IP = 12;
export const MAX_TOTAL_TRACE_STREAMS = 500;
export const TRACE_SYNC_DEBOUNCE_MS = 40;
export const BG_REFRESH_VERIFIED_TTL_MS = 15 * 60_000;
export const MAX_VERIFIED_BG_KEYS = 10_000;

export interface TraceRequestContext {
  user?: AuthUser;
  ip?: string;
  userAgent?: string;
  requestedView?: string;
  auditPass?: string;
  countryCode?: string;
  isBackgroundRefresh?: boolean;
  suppressTemporaryGrant?: boolean;
}

export interface ResolvedFieldAuditPass {
  active: boolean;
  id?: number;
  code?: string;
  passToken?: string;
  delegationName?: string;
  organization?: string | null;
  allowedZoneCode?: string | null;
  defaultLang?: "vi" | "en" | "zh";
  expiresAt?: string;
  issuedByName?: string;
  invalidReason?: string | null;
}

export interface ResolvedTemporaryTraceGrant {
  active: boolean;
  id: number;
  requestCode: string;
  requesterName: string;
  organization: string;
  grantedTier: "enterprise" | "authority";
  scopeMode: "record" | "zone" | "coop";
  expiresAt: string;
  reviewedByName: string | null;
  matchedViaToken: boolean;
}

export type ZoneLiveStatus = "active" | "suspended" | "revoked" | "pending";
export type PackhouseLiveStatus = "active" | "suspended" | "revoked" | "inactive";
export type ScanWarningReason = "revoked" | "realtime_suspended" | "multi_country" | "high_frequency" | null;

export interface ResourceScopeTarget {
  targetKind?: "lot" | "box" | "fruit" | "farmer_stamp" | "plot" | "household";
  enterpriseId: number | null;
  coopCode: string;
  villageIds: number[];
  adminLocations: string[];
}

export interface EvaluatedTraceAccess {
  roleBaseTier: ViewerTier;
  actualTier: ViewerTier;
  viewerTier: ViewerTier;
  staffInScope: boolean;
  scopeDenied: boolean;
  scopeDeniedMessage: string | null;
  scopeReason: string | null;
}

export interface DossierContributorEntry {
  index: number;
  visibilityLevel: "public" | "enterprise" | "authority";
  isAnonymized: boolean;
  displayName: string | null;
  avatarUrl?: string | null;
  householdCode: string | null;
  villageName: string;
  pucCode: string;
  sharePct: number;
  complianceStatus: "valid" | "review";
  plotCode: string | null;
  areaHa: number | null;
  weightKg: number | null;
  phone: string | null;
  cccdMasked: string | null;
  cadastralLabel: string | null;
  publicConsent: boolean | null;
}

export interface TraceFarmerProfile {
  displayName: string;
  isAnonymized: boolean;
  avatarUrl: string | null;
  householdCode: string | null;
  villageName: string;
  adminLocation: string;
  cooperativeName: string;
  plotCount: number;
  totalAreaHa: number;
  totalTrees: number | null;
  zoneCodes: string[];
  varieties: string;
  complianceStatus: "valid" | "review" | "unverified";
  plots?: Array<{
    plotCode: string;
    qrToken: string | null;
    zoneCode: string;
    areaHa: number;
    treeCount: number | null;
    variety: string | null;
    plantedYear: number | null;
    status: string;
  }>;
}

export interface CommuneLotContributionItem {
  lotCode: string;
  qrToken: string | null;
  harvestedOn: string | null;
  packedOn: string | null;
  exportedOn: string | null;
  plotCode: string | null;
  contributedKg: number;
  lotWeightTons: number;
  sharePct: number;
  packhouseName: string;
  market: string;
  status: string;
}

export interface CommuneLotContributionsSummary {
  scopeLabel: "plot" | "household";
  totalLots: number;
  totalContributedKg: number;
  currentSeasonYear: number;
  currentSeasonKg: number;
  householdTotalLots?: number;
  householdTotalContributedKg?: number;
  lots: CommuneLotContributionItem[];
}

export interface TraceRealtimeEvent {
  type: "trace-updated";
  epoch: number;
  ts: string;
}

export interface TraceStreamSubscriber {
  ipKey: string;
  send: (event: TraceRealtimeEvent) => void;
  close?: () => void;
}

export interface TimelineStep {
  step: number;
  key: string;
  eventCode: string;
  title: string;
  date: string | null;
  responsibleUnit: string;
  detail: string;
  status: string;
  recordedByName?: string | null;
}

export interface AccessControlPayload {
  viewerTier: ViewerTier;
  actualTier: ViewerTier;
  roleBaseTier: ViewerTier;
  viewerTierLabel: string;
  isAuthenticated: boolean;
  viewerRole: string | null;
  viewerName: string | null;
  scopeDenied: boolean;
  scopeDeniedMessage: string | null;
  scopeReason: string | null;
  auditLogged: boolean;
  fieldAuditPass: ResolvedFieldAuditPass | null;
  temporaryGrant: ResolvedTemporaryTraceGrant | null;
}

export interface TraceVerificationResult {
  verifiedAt: string;
  totalScans: number;
  scansLast24h: number;
  distinctSources24h: number;
  distinctCountries24h: number;
  countries24h: string[];
  isAbnormal: boolean;
  warningReason: ScanWarningReason;
  warningMessage: string | null;
  nationalStandardNote: string;
}

export interface LiveZoneAndPackhouseStatus {
  pucStatus: ZoneLiveStatus;
  pucStatusLabel: string;
  pucValidUntil: string | null;
  pucNote: string | null;
  pucName: string | null;
  pucAdminLocation: string | null;
  pucGaccCode: string | null;
  pucMardApprovedOn: string | null;
  pucGaccApprovedOn: string | null;
  packhouseStatus: PackhouseLiveStatus;
  packhouseStatusLabel: string;
  enterpriseName: string | null;
  enterpriseAddress: string | null;
  enterprisePackhouseCode: string | null;
  packhouseGaccCode: string | null;
  packhouseMardApprovedOn: string | null;
  packhouseGaccApprovedOn: string | null;
}

export interface LedgerIntegritySummary {
  hashAlgorithm: string;
  chainVerified: boolean;
  totalSealedRecords: number;
  journalCount: number;
  sprayCount: number;
  minuteCount: number;
  verifiedRecords: number;
  tamperedRecords: number;
  onTimeRecords: number;
  lateRecordCount: number;
  onTimePct: number;
  avgDelayHours: number;
  gpsVerifiedRecords: number;
  verifiedDiaryRecords: number;
  selfDeclaredDiaryRecords: number;
  latestLedgerHash: string | null;
  farmerBackdateCapDays: number;
  lateThresholdHours: number;
  phiAutoLockEnabled: boolean;
  massBalanceLockEnabled: boolean;
  phiViolatedBeforeHarvest: boolean;
}

export interface MassBalancePlotItem {
  plotCode: string;
  zoneCode: string;
  areaHa: number;
  treeCount: number;
  maxQuotaKg: number;
  usedKg: number;
  remainingKg: number;
  utilizationPct: number;
  withinQuota: boolean;
  assessedOn: string | null;
}

export interface MassBalancePublicSummary {
  seasonYear: number;
  pucCode: string;
  assessedPlotCount: number;
  totalAreaHa: number;
  totalTreeCount: number;
  zoneMaxQuotaKg: number;
  cumulativeUsedKg: number;
  remainingQuotaKg: number;
  utilizationPct: number;
  withinQuota: boolean;
  assessedBy: string;
  assessedOn: string | null;
}

export interface MassBalanceEnterpriseBreakdown extends MassBalancePublicSummary {
  thisLotWeightKg: number;
  usedBeforeThisLotKg: number;
  plots: MassBalancePlotItem[];
}

export interface MassBalanceResult {
  publicSummary: MassBalancePublicSummary | null;
  enterpriseBreakdown: MassBalanceEnterpriseBreakdown | null;
}

export interface TraceResponse {
  verifiedAt: string;
  accessControl: AccessControlPayload;
  publicData: Record<string, unknown>;
  enterpriseData?: Record<string, unknown>;
  authorityData?: Record<string, unknown>;
  fieldAuditData?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface MinutesScopeColsCache {
  value: { hasHouseholdId: boolean; hasPlotCode: boolean } | null;
}

export interface TraceAccessMemoryState {
  failedAuditPassByIp: Map<string, number[]>;
  grantFingerprints: Map<number, Set<string>>;
  recentLoggedAccesses: Map<string, number>;
}

export interface TraceRuntimeDeps {
  db: DatabaseService;
  audit: AuditService;
  accessState: TraceAccessMemoryState;
  minutesColsCache: MinutesScopeColsCache;
}
