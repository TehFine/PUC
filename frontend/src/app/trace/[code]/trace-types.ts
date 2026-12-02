import type { Role } from "@/types/api";
import type { PortalPlot } from "@/types/portal";
import type { AuthorizedTraceParcel } from "./CoarseZoneOverviewMap";
import type { FieldAuditDataPayload } from "./FieldAuditGpsCheckCard";

export type ViewerTier = "public" | "enterprise" | "authority";
export type ErrorKind = "invalid" | "not_found" | "server" | "timeout" | "network" | "blocked";

export interface TraceFieldAuditPassStatus {
  active: boolean;
  code?: string;
  delegationName?: string;
  organization?: string;
  allowedZoneCode?: string | null;
  defaultLang?: "vi" | "en" | "zh";
  expiresAt?: string;
  issuedByName?: string;
  invalidReason?: string | null;
}

export interface TraceTemporaryGrantStatus {
  active: boolean;
  requestCode: string;
  requesterName: string;
  organization: string;
  grantedTier: "enterprise" | "authority";
  scopeMode: string;
  expiresAt: string;
  reviewedByName: string | null;
}

export interface TraceAccessControl {
  viewerTier: ViewerTier;
  actualTier: ViewerTier;
  roleBaseTier?: ViewerTier;
  viewerTierLabel: string;
  isAuthenticated: boolean;
  viewerRole: Role | null;
  viewerName: string | null;
  scopeDenied?: boolean;
  scopeDeniedMessage?: string | null;
  scopeReason?: string | null;
  auditLogged: boolean;
  fieldAuditPass?: TraceFieldAuditPassStatus | null;
  temporaryGrant?: TraceTemporaryGrantStatus | null;
}

export interface TraceTimelineStep {
  step: number;
  key: string;
  eventCode?: string | null;
  title: string;
  date: string | null;
  responsibleUnit: string;
  recordedByName?: string | null;
  detail: string;
  status: "completed" | "current" | "upcoming" | "warning" | string;
}

export interface TracePublicLabTest {
  code: string;
  sampledOn: string;
  lab: string;
  labAccreditationCode?: string | null;
  externalVerifyCode?: string | null;
  externalVerifyUrl?: string | null;
  cdMgKg: number;
  yellowOPositive: boolean;
  residueMgKg: number;
  chlorpyrifosMgKg: number | null;
  result: string;
  scanUrl: string | null;
}

export interface TraceIntegritySeal {
  hashAlgorithm: string;
  chainVerified: boolean;
  totalSealedRecords: number;
  journalCount?: number;
  sprayCount?: number;
  minuteCount?: number;
  verifiedDiaryRecords?: number;
  selfDeclaredDiaryRecords?: number;
  verifiedRecords: number;
  tamperedRecords: number;
  onTimeRecords: number;
  lateRecordCount: number;
  onTimePct: number;
  avgDelayHours: number;
  gpsVerifiedRecords: number;
  latestLedgerHash: string | null;
  farmerBackdateCapDays: number;
  lateThresholdHours: number;
  phiAutoLockEnabled: boolean;
  massBalanceLockEnabled: boolean;
}

export interface TraceMassBalanceSummary {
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

export interface TraceRealtimeStatus {
  checkedAt: string;
  allClear: boolean;
  hasSuspensionAlert: boolean;
  lotStatus: string;
  pucCode: string;
  pucStatus: "active" | "suspended" | "revoked" | "pending" | string;
  pucStatusLabel: string;
  pucNote: string | null;
  packhouseCode: string;
  packhouseStatus: "active" | "suspended" | "revoked" | "inactive" | string;
  packhouseStatusLabel: string;
}

export interface TraceDossierContributor {
  index: number;
  visibilityLevel: "public" | "enterprise" | "authority";
  isAnonymized: boolean;
  displayName: string | null;
  avatarUrl?: string | null;
  householdCode: string | null;
  villageName: string;
  pucCode: string;
  sharePct: number;
  complianceStatus: "valid" | "review" | string;
  plotCode: string | null;
  areaHa: number | null;
  weightKg: number | null;
  phone: string | null;
  cccdMasked: string | null;
  cadastralLabel: string | null;
  publicConsent: boolean | null;
}

export interface TracePublicData {
  lotIdentity: {
    productName: string;
    brandName?: string | null;
    productImageUrl?: string | null;
    expiryOn?: string | null;
    storageCondition?: string | null;
    variety: string;
    lotCode: string;
    qrToken?: string | null;
    scannedCode: string;
    matchedEventCode?: string | null;
    traceUnit: "lot" | "box" | "fruit" | "puc_zone" | string;
    traceUnitLabel: string;
    weightTons: number;
    itemWeightKg: number | null;
    itemGrade: string | null;
    market: string;
    status: "valid" | "revoked" | "pending" | "unverified" | string;
    rawLotStatus?: string | null;
    dossierVerifiedOn?: string | null;
    avgBrix?: number | null;
    gradeAPct?: number | null;
    treatmentMethod?: string | null;
    transporter?: string | null;
    vehiclePlate?: string | null;
    temperatureC?: number | null;
    statusLabel: string;
    revokedReason: string | null;
  };
  growingZone: {
    name: string;
    pucCode: string;
    gaccCode?: string | null;
    mardApprovedOn?: string | null;
    gaccApprovedOn?: string | null;
    additionalZoneCount: number;
    adminLocation: string;
    status: "active" | "suspended" | "revoked" | "pending" | string;
    statusLabel: string;
    statusNote?: string | null;
    validUntil: string | null;
    geoCheck?: {
      allPlotsMatchZone: boolean;
      checkedPlotCount: number;
      mismatchPlotCount: number;
    } | null;
    coarseMap: {
      centerLat: number;
      centerLng: number;
      radiusMeters: number;
      zoom: number;
      label: string;
      privacyNote: string;
    };
  };
  producer: {
    cooperativeName: string;
    coopLegalName?: string | null;
    coopTaxCode?: string | null;
    coopAddress?: string | null;
    groupName: string;
    participatingHouseholdCount: number;
    consentedHouseholds: string[];
    dossierContributorsTier?: "public" | "enterprise" | "authority";
    dossierContributors?: TraceDossierContributor[];
    consentNote: string;
  };
  packhouse: {
    name: string;
    code: string;
    gaccCode?: string | null;
    mardApprovedOn?: string | null;
    gaccApprovedOn?: string | null;
    address: string;
    status?: "active" | "suspended" | "revoked" | "inactive" | string;
    statusLabel?: string;
  };
  realtimeStatus?: TraceRealtimeStatus;
  milestones: {
    harvestedOn: string | null;
    packedOn: string | null;
    exportedOn: string | null;
    sampledOn: string | null;
  };
  timeline: TraceTimelineStep[];
  farmingProcess: {
    standard: string;
    complianceConfirmed: boolean;
    complianceNote: string;
    inspectionNote: string;
  };
  labTests: TracePublicLabTest[];
  phytosanitary: {
    certNo: string | null;
    issuedOn: string | null;
    authority: string;
    statusLabel: string;
  };
  integritySeal?: TraceIntegritySeal | null;
  massBalanceSummary?: TraceMassBalanceSummary | null;
  verification: {
    verifiedAt: string;
    dossierVerifiedOn?: string | null;
    totalScans: number;
    scansLast24h: number;
    distinctSources24h?: number;
    distinctCountries24h?: number;
    countries24h?: string[];
    isAbnormal: boolean;
    warningReason?: "revoked" | "realtime_suspended" | "multi_country" | "high_frequency" | null;
    warningMessage: string | null;
    nationalStandardNote: string;
  };
}

export interface TraceEnterpriseSourceZone {
  zoneCode: string;
  villageName: string;
  householdCount: number;
  areaHa: number;
  weightKg: number;
  sharePct: number;
  status: string;
}

export interface TraceEnterpriseDetailedLab {
  code: string;
  zoneCode: string;
  sampledOn: string;
  lab: string;
  labAccreditationCode?: string | null;
  externalVerifyCode?: string | null;
  externalVerifyUrl?: string | null;
  cdMgKg: number;
  cdThresholdMgKg: number;
  yellowOPositive: boolean;
  residueMgKg: number;
  residueThresholdMgKg: number;
  chlorpyrifosMgKg: number | null;
  result: string;
  scanUrl: string | null;
}

export interface TraceEnterprisePlotQuotaRow {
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

export interface TraceEnterpriseMassBalance extends TraceMassBalanceSummary {
  thisLotWeightKg: number;
  usedBeforeThisLotKg: number;
  plots: TraceEnterprisePlotQuotaRow[];
}

export interface TraceFieldAuditSourcePlot {
  plotCode: string;
  qrToken: string | null;
  zoneCode: string;
  variety: string | null;
  areaHa: number;
  status: string;
}

export interface TraceDiaryEntry {
  kind?: "spray" | "journal";
  entryOn: string;
  plotCode: string;
  householdCode?: string | null;
  activity: string;
  detail: string | null;
  recorder: string;
  householdName?: string;
  mrlStatus?: string | null;
  isolationDays?: number | null;
  verificationStatus?: "self_declared" | "verified" | string;
  verifiedAt?: string | null;
  verifiedByLabel?: string | null;
  verifiedByName?: string | null;
  serverRecordedAt?: string | null;
  entryDelayHours?: number;
  isLateEntry?: boolean;
  recordHash?: string | null;
  gpsVerified?: boolean;
  gpsDistanceM?: number | null;
  trustLevel?: number | null;
  trustFlags?: string[] | null;
  offlineQueued?: boolean;
  signboardQrVerified?: boolean;
  photoUrl?: string | null;
  photoUrls?: string[] | null;
}

export interface TraceEnterpriseData {
  sourceZones: TraceEnterpriseSourceZone[];
  totalSourceWeightKg: number;
  zoneGeoCheck?: {
    primaryZoneCode: string;
    allPlotsMatchZone: boolean;
    checkedPlotCount: number;
    mismatchPlotCount: number;
    mismatchedPlotCodes: string[];
  } | null;
  massBalance?: TraceEnterpriseMassBalance | null;
  evidenceLogs?: TraceDiaryEntry[];
  fieldAuditSourcePlots?: TraceFieldAuditSourcePlot[];
  detailedLabTests: TraceEnterpriseDetailedLab[];
  packingSpecs: {
    gradeAPct: number | null;
    gradeBPct: number | null;
    gradeCPct: number | null;
    avgBrix: number | null;
    treatmentMethod: string | null;
    transporter: string | null;
    vehiclePlate: string | null;
    temperatureC: number | null;
    departedAt: string | null;
    estimatedArrival: string | null;
  } | null;
}

export interface TraceAuthorityPlot {
  plotCode: string;
  zoneCode: string | null;
  sheetNo: string | null;
  parcelNo: string | null;
  variety: string | null;
  plantedYear: number | null;
  areaHa: number;
  status: string;
  source: "declared" | "measured" | "cadastral" | "demo" | string | null;
  lat: number | null;
  lng: number | null;
  geometryJson: string | null;
}

export interface TraceAuthorityHousehold {
  householdCode: string;
  householdName: string;
  avatarUrl?: string | null;
  villageName: string;
  phone: string;
  cccdMasked: string;
  status: string;
  publicTraceConsent: boolean;
  contributedKg: number | null;
  contributedPlotCode?: string | null;
  plots: TraceAuthorityPlot[];
}

export interface TraceImmutableChangeLog {
  id: number;
  occurredAt: string;
  tableName: string;
  tableLabel: string;
  recordId: number;
  operation: "UPDATE" | "DELETE" | string;
  plotCode: string | null;
  actorLabel: string;
  actorRole: string | null;
  changedFields: string[];
  oldData: Record<string, unknown>;
  newData: Record<string, unknown> | null;
  entryHash: string;
}

export interface TraceInspectionMinute {
  code: string;
  heldOn: string;
  location: string;
  officer: string;
  result: string;
  plotCode?: string | null;
  gpsVerified?: boolean;
  gpsDistanceM?: number | null;
  recordHash?: string | null;
  photoUrl?: string | null;
  photoUrls?: string[] | null;
}

export interface TraceInternalViolation {
  severity: "critical" | "warning" | string;
  title: string;
  householdLabel?: string;
  detectedOn: string;
  plotCode?: string | null;
  description?: string | null;
  status?: string;
}

export interface TraceAuthorityData {
  sourceHouseholds: TraceAuthorityHousehold[];
  cultivationDiaries: TraceDiaryEntry[];
  inspectionMinutes: TraceInspectionMinute[];
  internalViolations: TraceInternalViolation[];
  immutableChangeLogs?: TraceImmutableChangeLog[];
}

export interface TracePlotSignboardInfo {
  plotCode: string;
  qrToken?: string | null;
  zoneCode: string;
  villageName?: string | null;
  variety?: string | null;
  plantedYear?: number | null;
  areaHa: number;
  treeCount: number | null;
  plotStatus?: "approved" | "pending" | "violation" | string;
  lastCareOn?: string | null;
  lastInspectionOn?: string | null;
  latestMinuteCode?: string | null;
  latestMinuteOfficer?: string | null;
  linkedLotCode?: string | null;
}

export interface TraceHouseholdDossierInfo {
  householdCode: string;
  villageName?: string | null;
  zoneCode: string;
  varieties?: string | null;
  plotCount: number;
  totalAreaHa: number;
  totalTrees: number | null;
  householdStatus?: "qualified" | "pending" | "violation" | string;
  lastCareOn?: string | null;
  lastInspectionOn?: string | null;
  latestMinuteCode?: string | null;
  latestMinuteOfficer?: string | null;
  linkedLotCode?: string | null;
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
  complianceStatus: "valid" | "review" | "unverified" | string;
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

export interface TraceCommuneLotItem {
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

export interface TraceCommuneLotContributions {
  scopeLabel: "plot" | "household";
  totalLots: number;
  totalContributedKg: number;
  currentSeasonYear: number;
  currentSeasonKg: number;
  householdTotalLots?: number;
  householdTotalContributedKg?: number;
  lots: TraceCommuneLotItem[];
}

export interface TraceData {
  verifiedAt: string;
  accessControl: TraceAccessControl;
  isFarmerStamp?: boolean;
  isPlotSignboard?: boolean;
  isHouseholdDossier?: boolean;
  plotSignboard?: TracePlotSignboardInfo | null;
  householdDossier?: TraceHouseholdDossierInfo | null;
  farmerProfile?: TraceFarmerProfile | null;
  communeLotContributions?: TraceCommuneLotContributions | null;
  item?: {
    serialCode?: string;
    itemType?: string;
    weightKg?: number | null;
    grade?: string | null;
  } | null;
  farmerStamp?: {
    serialCode?: string;
    variety?: string;
  } | null;
  publicData: TracePublicData;
  enterpriseData?: TraceEnterpriseData;
  authorityData?: TraceAuthorityData;
  fieldAuditData?: FieldAuditDataPayload;
}

export interface OrchardPlotStepCopy {
  stepNo: string;
  title: string;
  unit: string;
  detail: string;
  date: string | null;
  statusLabel: string;
  statusTone: "is-ok" | "is-danger" | "is-muted";
}

export interface PackingSpecRow {
  label: string;
  value: string;
  tabular?: boolean;
}

export interface PlotLinkEntry {
  href: string;
  qrToken: string | null;
}

export interface AuthPlotLookupEntry {
  hh: TraceAuthorityHousehold;
  plot: TraceAuthorityPlot;
}

export interface AuthHhSlice {
  hh: TraceAuthorityHousehold;
  hhNumber: number;
  plotsSlice: TraceAuthorityPlot[];
  isContinuation: boolean;
}

export interface GisModalPlotTarget {
  plot: PortalPlot;
  householdName: string;
}

export interface TracePreviewMediaState {
  urls: string[];
  title: string;
  subtitle?: string;
}

export type { AuthorizedTraceParcel };
