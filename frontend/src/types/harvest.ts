// Kiểu dữ liệu thô (DTO) cho khu quản trị "Chuỗi cung ứng & Lô hàng".
// Khớp backend: resources/harvest, enterprises, contracts, harvest-declarations, stamps.

export type HarvestLotStatus = "exported" | "delivered" | "in_transit" | "sampling" | "revoked";

export interface HarvestLotRecord {
  id: number;
  code: string;
  qrToken?: string | null;
  variety?: string | null;
  harvestedOn: string;
  packedOn?: string | null;
  exportedOn?: string | null;
  weightTons: number;
  householdCount: number;
  buyer: string;
  market: string;
  qrCode: string | null;
  status: HarvestLotStatus;
  revokedReason?: string | null;
  enterpriseId: number | null;
  enterpriseName: string | null;
  contractId: number | null;
  contractCode: string | null;
  packhouseCode: string | null;
  packhouseName?: string | null;
  packhouseAddress?: string | null;
  phytosanitaryCertNo?: string | null;
  phytosanitaryIssuedOn?: string | null;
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
  brandName?: string | null;
  expiryOn?: string | null;
  storageCondition?: string | null;
  productImageId?: number | null;
  productImageUrl?: string | null;
}

export interface HarvestContributionRecord {
  id: number;
  lotId: number;
  householdId: number;
  plotCode?: string | null;
  zoneCode?: string | null;
  variety?: string | null;
  plotStatus?: string | null;
  householdCode?: string | null;
  householdName?: string | null;
  villageName?: string | null;
  weightKg: number;
  createdAt?: string;
}

export interface HouseholdPlotOption {
  plotCode: string;
  zoneCode?: string | null;
  variety?: string | null;
  areaHa?: number | null;
  status?: string | null;
}

export interface HarvestItem {
  id: number;
  lotId: number;
  itemType: "fruit" | "box";
  serialCode: string;
  qrToken?: string | null;
  pucCode?: string | null;
  weightKg?: number;
  grade?: "A" | "B" | "C";
  printedAt?: string;
  status: string;
  createdAt: string;
}

export type HarvestPlanStatus = "ready" | "notified" | "missing_journal";

export interface HarvestPlanRecord {
  id: string;
  householdId: number;
  householdName: string;
  householdCode: string;
  villageName: string | null;
  plotCode: string;
  variety: string;
  areaHa: number;
  hasAccount: boolean;
  journalCount: number;
  lastJournalOn: string | null;
  lastActivity: string | null;
  milestoneActivity: string | null;
  milestoneOn: string | null;
  phiSafeOn: string | null;
  lastPesticide: string | null;
  inIsolation: boolean;
  phiAdjusted: boolean;
  computedHarvestOn: string | null;
  estimatedYieldKg: number;
  calculationBasis: string;
  planStatus: HarvestPlanStatus;
  notifiedAt: string | null;
  notifiedBody: string | null;
}

export type StampAllocationStatus = "active" | "revoked" | "completed";

export interface StampAllocationRecord {
  id: number;
  allocationCode: string;
  householdId: number;
  householdName: string | null;
  householdCode: string | null;
  plotCode?: string | null;
  allocatedOn: string;
  season: string;
  maxQuotaStamps?: number | null;
  quantityAllocated: number;
  activatedCount: number;
  fromSerial: string;
  toSerial: string;
  status: StampAllocationStatus;
  notes: string | null;
}

export interface FarmerStampRecord {
  id: number;
  serialCode: string;
  qrToken?: string | null;
  plotCode: string | null;
  status: "allocated" | "activated" | "revoked";
  activatedAt: string | null;
  fruitWeightKg: number | null;
  grade: "A" | "B" | "C" | null;
  photoUrl: string | null;
  harvestDate: string | null;
}

export type EnterpriseStatus = "active" | "suspended" | "revoked" | "inactive";

export interface EnterpriseRecord {
  id: number;
  code: string;
  name: string;
  taxCode: string | null;
  representative: string | null;
  phone: string | null;
  address: string | null;
  packhouseCode: string | null;
  gaccCode?: string | null;
  mardApprovedOn?: string | null;
  gaccApprovedOn?: string | null;
  status: EnterpriseStatus;
  createdAt?: string;
}

export interface ContractRecord {
  id: number;
  code: string;
  enterpriseId: number;
  enterpriseName: string;
  packhouseCode: string | null;
  title: string;
  signedOn: string;
  validUntil: string;
  targetTons: number | null;
  priceGuarantee: string | null;
  market: string | null;
  status: "active" | "completed" | "expired";
  notes: string | null;
  createdAt?: string;
}

export interface StampAllocationSummary {
  activeAllocations: number;
  issuedStamps: number;
  activatedStamps: number;
}

export interface ContractSummary {
  totalCount: number;
  activeCount: number;
  activeTargetTons: number;
}

/** Bản ghi hộ dùng cho ô chọn hộ (GET /households). */
export interface HouseholdOption {
  id: number;
  code: string;
  name: string;
  villageName: string | null;
}
