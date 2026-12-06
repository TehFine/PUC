// Kiểu dữ liệu chuẩn do backend trả về (camelCase, enum, ngày ISO, số là number).

export type Role =
  | "admin"
  | "htx_head"
  | "htx_deputy"
  | "support_specialist"
  | "htx_officer"
  | "inspector"
  | "village_officer"
  | "enterprise"
  | "farmer";
export type Action = "read" | "create" | "update" | "delete";

export interface AuthUser {
  id: number;
  fullName: string;
  username: string;
  email?: string | null;
  role: Role;
  villageId: number | null;
  householdId: number | null;
  enterpriseId?: number | null;
  assignedCommune?: string | null;
  assignedRegion?: string | null;
  coopCode?: string;
  twoFactorEnabled?: boolean;
  avatarUrl?: string | null;
  publicAvatarConsent?: boolean;
  sessionId?: number | null;
}

export interface AuthSession {
  user: AuthUser;
  permissions: Record<string, Action[]>;
}

export interface MfaChallengeResponse {
  mfaRequired: true;
  challengeToken: string;
  username: string;
  fullName: string;
}

export interface UserSessionItem {
  id: number;
  ip: string | null;
  userAgent: string | null;
  createdAt: string;
  lastUsedAt: string | null;
  expiresAt: string;
  isCurrent: boolean;
}

export interface TwoFactorSetupResponse {
  secret: string;
  otpauthUrl: string;
  issuer: string;
  accountName: string;
}

export interface TraceAccessLogDto {
  id: number;
  viewedAt: string;
  userId: number | null;
  username: string;
  fullName: string;
  userRole: Role | "field_auditor";
  viewerTier: "public" | "enterprise" | "authority" | "field_audit";
  scannedCode: string;
  lotCode: string | null;
  scopeGranted: boolean;
  scopeReason: string | null;
  ip: string | null;
}

export interface ListResponse<T> {
  data: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface HouseholdDto {
  id: number;
  code: string;
  name: string;
  cccd: string;
  phone: string;
  villageId: number;
  villageName: string;
  plotCount: number;
  areaHa: number;
  status: "qualified" | "improve" | "pending" | "violation";
  publicTraceConsent?: boolean;
  avatarUrl?: string | null;
  diaryCount?: number;
  plotCodesSummary?: string | null;
}

export interface PesticideDto {
  id: number;
  name: string;
  activeIngredient: string;
  concentration: string | null;
  manufacturer: string | null;
  mrlMgKg: number | null;
  isolationDays: number | null;
  status: "allowed" | "banned" | "restricted";
}

export interface VarietyDto {
  id: number;
  name: string;
  origin: string | null;
  weightRange: string | null;
  harvestYears: string | null;
  description: string | null;
  category?: "export" | "native" | "premium" | "new";
  fleshColor?: string;
  seedRate?: string;
  brix?: string;
  yieldPerHa?: string;
  status?: "allowed" | "encouraged" | "trial";
  image?: string;
  marketPotential?: string;
  morphology?: string[];
  farmingTechniques?: {
    density: string;
    pollination: string;
    thinning: string;
    specialNotes: string;
  };
}

export interface FertilizerDto {
  id: number;
  name: string;
  category: "organic" | "npk" | "foliar" | "microbial" | "restricted";
  formula: string;
  manufacturer: string;
  dosage: string;
  applicationMethod: string;
  status: "encouraged" | "allowed" | "warning";
  timing: string;
  image?: string;
  description?: string;
}

export interface VillageDto {
  id: number;
  name: string;
  leader: string | null;
  householdCount: number;
  plotCount: number;
  areaHa: number;
}

export interface PlotSeasonQuotaDto {
  id: number;
  seasonYear: number;
  householdId: number;
  householdCode: string;
  householdName: string;
  villageName: string | null;
  plotCode: string;
  plotQrToken: string | null;
  zoneCode: string;
  areaHa: number;
  treeCount: number;
  maxQuotaKg: number;
  usedKg: number;
  remainingKg: number;
  utilizationPct: number;
  assessedBy: string;
  assessedOn: string | null;
  note: string | null;
}

export interface FieldAuditPassDto {
  id: number;
  code: string;
  passToken?: string | null;
  delegationName: string;
  organization: string | null;
  allowedZoneCode: string | null;
  defaultLang: "vi" | "en" | "zh";
  expiresAt: string;
  status: "active" | "revoked" | "expired" | string;
  isValidNow: boolean;
  accessCount: number;
  lastAccessedAt: string | null;
  issuedByName: string;
  note: string | null;
  createdAt: string;
}

export interface EndorsementConfigDto {
  programTitle: string;
  directiveNo: string;
  communeAuthority: string;
  provincialAuthority: string;
  officialPortalUrl: string;
  officialDomain: string;
  inspectionUnit: string;
  coopLegalName?: string;
  coopTaxCode?: string | null;
  coopAddress?: string;
  updatedAt?: string;
}
