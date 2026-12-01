// Kiểu dữ liệu "chuẩn" do backend trả về (camelCase, enum, ngày ISO, số là number).
// Các mapper trong lib/mappers.ts chuyển sang kiểu hiển thị ở types/entities.ts.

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

export interface ApprovalDto {
  id: number;
  code: string;
  applicantName: string;
  requestType: string;
  submittedOn: string;
  docsCount: number;
  priority: "high" | "medium" | "low";
  status: "pending" | "approved" | "rejected";
}

export interface ScheduleDto {
  id: number;
  scheduledOn: string;
  title: string;
  officer: string;
  plotCount: number;
  kind: "periodic" | "sudden" | "recheck";
}

export interface MinuteDto {
  id: number;
  code: string;
  heldOn: string;
  location: string;
  officer: string;
  result: "pass" | "fail" | "improve";
  householdId?: number | null;
  householdName?: string | null;
  plotCode?: string | null;
  photoId?: number | null;
  photoUrl?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  gpsVerified?: boolean;
  gpsDistanceM?: number | null;
  serverRecordedAt?: string;
  entryDelayHours?: number;
  isLateEntry?: boolean;
  lateReason?: string | null;
  recordHash?: string | null;
}

export interface JournalDto {
  id: number;
  entryOn: string;
  householdId?: number;
  householdName: string;
  householdAvatarUrl?: string | null;
  plotCode: string;
  activity: string;
  detail: string | null;
  recorder: string;
  hasPhoto: boolean;
  photoUrl?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  gpsVerified?: boolean;
  gpsDistanceM?: number | null;
  captureSource?: "camera" | "upload" | "system";
  serverRecordedAt?: string;
  entryDelayHours?: number;
  isLateEntry?: boolean;
  lateReason?: string | null;
  recordHash?: string | null;
}

export interface ViolationDto {
  id: number;
  severity: "critical" | "warning";
  title: string;
  householdLabel: string;
  detectedOn: string;
  plotCode: string | null;
  description: string | null;
}

export interface SprayDto {
  id: number;
  sprayedOn: string;
  householdId?: number;
  householdName: string;
  householdAvatarUrl?: string | null;
  plotCode?: string | null;
  pesticideId?: number;
  pesticideName: string;
  source: string | null;
  dose: string;
  areaHa: number;
  isolationDays: number;
  mrlStatus: "pass" | "exceeded";
  serverRecordedAt?: string;
  entryDelayHours?: number;
  isLateEntry?: boolean;
  lateReason?: string | null;
  recordHash?: string | null;
}

export interface LabTestDto {
  id: number;
  code: string;
  householdId?: number;
  householdName: string;
  plotCode: string;
  sampledOn: string;
  cdMgKg: number;
  yellowOPositive: boolean;
  residueMgKg: number;
  chlorpyrifosMgKg: number | null;
  result: "pass" | "fail";
  lab: string;
  labAccreditationCode?: string | null;
  externalVerifyCode?: string | null;
  externalVerifyUrl?: string | null;
  recordStatus?: "draft" | "verified";
  scanAttachmentId?: number | null;
  scanUrl?: string | null;
}

export interface HarvestDto {
  id: number;
  code: string;
  variety?: string | null;
  harvestedOn: string;
  packedOn?: string | null;
  exportedOn?: string | null;
  weightTons: number;
  householdCount: number;
  buyer: string;
  market: string;
  qrCode: string | null;
  status: "exported" | "delivered" | "in_transit" | "sampling" | "revoked";
  revokedReason?: string | null;
  enterpriseId?: number;
  enterpriseName?: string;
  contractId?: number;
  contractCode?: string;
  packhouseCode?: string;
  packhouseName?: string | null;
  packhouseAddress?: string | null;
  phytosanitaryCertNo?: string | null;
  phytosanitaryIssuedOn?: string | null;
  gradeAPct?: number;
  gradeBPct?: number;
  gradeCPct?: number;
  avgBrix?: number;
  treatmentMethod?: string;
  transporter?: string;
  vehiclePlate?: string;
  temperatureC?: number;
  departedAt?: string;
  estimatedArrival?: string;
}

export interface EnterpriseDto {
  id: number;
  code: string;
  name: string;
  taxCode: string | null;
  representative: string | null;
  phone: string | null;
  address: string | null;
  packhouseCode: string | null;
  status: "active" | "suspended" | "revoked" | "inactive";
  createdAt: string;
}

export interface ContractDto {
  id: number;
  code: string;
  enterpriseId: number;
  enterpriseName: string;
  packhouseCode: string | null;
  title: string;
  signedOn: string;
  validUntil: string;
  targetTons: number;
  priceGuarantee: string | null;
  market: string;
  status: "active" | "completed" | "expired";
  notes: string | null;
  createdAt: string;
}

export interface HarvestItemDto {
  id: number;
  lotId: number;
  itemType: "fruit" | "box";
  serialCode: string;
  weightKg: number | null;
  grade: "A" | "B" | "C" | null;
  printedAt: string | null;
  status: string;
  createdAt: string;
}

export interface TrainingDto {
  id: number;
  title: string;
  heldOn: string | null;
  location: string | null;
  trainer: string | null;
  enrolled: number;
  capacity: number;
  completed: boolean;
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

export interface AccountDto {
  id: number;
  fullName: string;
  username: string;
  role: Role;
  status: "active" | "locked";
  villageName: string | null;
  lastLoginAt: string | null;
}

export interface AuditLogDto {
  id: number;
  occurredAt: string;
  userName: string | null;
  ip: string | null;
  action: string;
  object: string | null;
  detail: string | null;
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

export interface PlotSignboardDto {
  plotCode: string;
  qrToken: string;
  householdId: number | null;
  householdCode: string | null;
  householdName: string | null;
  villageName: string | null;
  zoneCode: string;
  variety: string;
  plantedYear: number | null;
  areaHa: number;
  treeCount: number;
  maxQuotaKg: number | null;
  centerLat: number | null;
  centerLng: number | null;
  geometryJson: string | null;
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
