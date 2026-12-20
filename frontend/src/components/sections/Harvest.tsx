"use client";

import dynamic from "next/dynamic";
import { useEffect, useMemo, useState } from "react";
import {
  ADMIN_HARVEST_TAB_EVENT,
  consumePendingHarvestTab,
} from "@/components/admin/shared/counts-events";
import { useAuth } from "@/components/auth/AuthProvider";
import ConfirmAction from "@/components/admin/catalog/ConfirmAction";
import FormModal from "@/components/admin/catalog/FormModal";
import { dateInput, formatVn, toText } from "@/components/admin/catalog/form-utils";
import ListStatusRow from "@/components/admin/catalog/ListStatusRow";
import { FormGrid, SelectField, TextField } from "@/components/ui/form/fields";
import { useDebounced } from "@/components/admin/shared/use-debounced";
import { ContractFormModal, EnterpriseFormModal } from "@/components/admin/harvest/EnterpriseContractModals";
import HarvestLotFormModal, { LOT_STATUS_LABELS } from "@/components/admin/harvest/HarvestLotFormModal";
import HarvestPlanNotifyModal from "@/components/admin/harvest/HarvestPlanNotifyModal";
import IncidentTraceModal from "@/components/admin/harvest/IncidentTraceModal";
import LotContributionsModal from "@/components/admin/harvest/LotContributionsModal";
import { StampAllocationModal, StampListModal } from "@/components/admin/harvest/StampModals";
import { AddIcon, EditIcon, EyeIcon, PersonIcon, Printer, QrCode, Search, Send, TrashIcon, UnpublishIcon } from "@/components/ui/PublicIcon";
import { SearchFilterBar } from "@/components/ui/SearchFilterBar";
import { toast } from "@/components/ui/Toast";
import { api, errorMessage } from "@/lib/api-client";
import {
  ADMIN_LAST_URL_KEY,
  readInitialUrlSubTab,
  usePersistedEditableSelection,
  usePersistedRecordSelection,
  usePersistedState,
  useUrlSubTab,
} from "@/lib/back-navigation";
import TabBar, { type TabItem } from "@/components/admin/shared/TabBar";
import {
  acknowledgeAdminScope,
  useAdminNotificationBadges,
  useAutoAcknowledgeAdminScope,
} from "@/lib/notification-badges";

const BatchQrModal = dynamic(() => import("@/components/harvest/BatchQrModal"), { ssr: false });
const PlotQuotasModal = dynamic(() => import("@/components/admin/harvest/PlotQuotasModal"), { ssr: false });
import { useApi, useApiList } from "@/hooks/use-api";
import type {
  ContractRecord,
  ContractSummary,
  EnterpriseRecord,
  HarvestLotRecord,
  HarvestPlanRecord,
  HarvestPlanStatus,
  StampAllocationRecord,
  StampAllocationSummary,
} from "@/types/harvest";

interface GrowingZoneRow {
  code: string;
  name: string;
  commune: string;
  district: string;
  province: string;
  status: "active" | "suspended" | "revoked" | "pending";
  statusNote?: string | null;
  validUntil?: string | null;
  gaccCode?: string | null;
  mardApprovedOn?: string | null;
  gaccApprovedOn?: string | null;
}

const ENTERPRISE_STATUS_BADGE: Record<string, { label: string; cls: string }> = {
  active: { label: "Đang hoạt động", cls: "badge-green" },
  suspended: { label: "Tạm dừng đóng gói", cls: "badge-gold" },
  revoked: { label: "Đã thu hồi mã", cls: "badge-red" },
  inactive: { label: "Ngừng hoạt động", cls: "badge-gray" },
};

type HarvestTab = "lots" | "plans" | "stamps" | "contracts" | "enterprises";

const CONTRACT_STATUS_BADGE: Record<string, { label: string; cls: string }> = {
  active: { label: "Đang hiệu lực", cls: "badge-green" },
  completed: { label: "Đã hoàn thành", cls: "badge-blue" },
  expired: { label: "Hết hạn", cls: "badge-red" },
};

const PLAN_STATUS_BADGE: Record<HarvestPlanStatus, { label: string; cls: string }> = {
  ready: { label: "Sẵn sàng báo lịch", cls: "badge-gold" },
  notified: { label: "Đã báo hộ dân", cls: "badge-green" },
  missing_journal: { label: "Chưa có nhật ký", cls: "badge-gray" },
};

export default function Harvest() {
  const { can } = useAuth();
  const canReadHouseholds = can("households", "read");
  const canReadStamps = can("stamps", "read");
  const canCreateHarvest = can("harvest", "create");
  const canUpdateHarvest = can("harvest", "update");
  const canDeleteHarvest = can("harvest", "delete");
  const canReadContracts = can("contracts", "read");
  const canCreateContract = can("contracts", "create");
  const canUpdateContract = can("contracts", "update");
  const canDeleteContract = can("contracts", "delete");
  const canReadEnterprises = can("enterprises", "read");
  const canCreateEnterprise = can("enterprises", "create");
  const canUpdateEnterprise = can("enterprises", "update");
  const canDeleteEnterprise = can("enterprises", "delete");
  const canCreateStamps = can("stamps", "create");
  const canUpdateStamps = can("stamps", "update");

  const isHarvestTab = (raw: string): raw is HarvestTab =>
    raw === "lots" ||
    raw === "plans" ||
    raw === "stamps" ||
    raw === "contracts" ||
    raw === "enterprises";

  const [tab, setTab] = useState<HarvestTab>(
    () =>
      consumePendingHarvestTab() ??
      readInitialUrlSubTab("sub", "lots", isHarvestTab, ADMIN_LAST_URL_KEY),
  );
  const selectTab = useUrlSubTab<HarvestTab>(
    "sub",
    tab,
    setTab,
    "lots",
    isHarvestTab,
  );
  const activeTab: HarvestTab =
    (tab === "plans" && !canReadHouseholds) ||
    (tab === "stamps" && !canReadStamps) ||
    (tab === "contracts" && !canReadContracts) ||
    (tab === "enterprises" && !canReadEnterprises)
      ? "lots"
      : tab;
  const { getSubBadge } = useAdminNotificationBadges();
  useAutoAcknowledgeAdminScope("harvest", activeTab);

  useEffect(() => {
    const handler = (event: Event) => {
      const storedTab = consumePendingHarvestTab();
      const nextTab = (event as CustomEvent<string>).detail ?? storedTab;
      if (nextTab && isHarvestTab(nextTab)) {
        selectTab(nextTab);
      }
    };
    window.addEventListener(ADMIN_HARVEST_TAB_EVENT, handler);
    return () => window.removeEventListener(ADMIN_HARVEST_TAB_EVENT, handler);
  }, [selectTab]);

  // 1. Lô thu hoạch
  const [lotQ, setLotQ] = useState("");
  const [lotMarket, setLotMarket] = usePersistedState("admin:harvest:market", "");
  const [lotStatus, setLotStatus] = usePersistedState("admin:harvest:status", "");
  const debouncedLotQ = useDebounced(lotQ);
  const hasLotFilter = Boolean(debouncedLotQ || lotMarket || lotStatus);
  const allLots = useApiList<HarvestLotRecord>("harvest", { pageSize: 500 });
  const filteredLots = useApiList<HarvestLotRecord>(hasLotFilter ? "harvest" : null, {
    q: debouncedLotQ,
    market: lotMarket,
    status: lotStatus,
    pageSize: 500,
  });
  const lots = hasLotFilter ? filteredLots : allLots;
  const [editingLot, setEditingLot] = usePersistedEditableSelection(
    "admin:harvest:edit-lot",
    allLots.rows,
    (r) => r.id,
    allLots.loading,
  );
  const [deletingLot, setDeletingLot] = useState<HarvestLotRecord | null>(null);
  const [contribLot, setContribLot] = usePersistedRecordSelection(
    "admin:harvest:contrib-lot",
    allLots.rows,
    (r) => r.id,
    allLots.loading,
  );
  const [printingLot, setPrintingLot] = usePersistedRecordSelection(
    "admin:harvest:print-lot",
    allLots.rows,
    (r) => r.id,
    allLots.loading,
  );
  const [incidentLotCode, setIncidentLotCode] = usePersistedState<string | null>(
    "admin:harvest:incident-code",
    null,
    (v): v is string | null => v === null || typeof v === "string",
  );
  const [viewingPlotQuotas, setViewingPlotQuotas] = usePersistedState("admin:harvest:plot-quotas", false);
  const harvestTabs: TabItem<HarvestTab>[] = [
    { id: "lots", label: "Lô hàng", pendingBadge: getSubBadge("harvest", "lots") },
    ...(canReadHouseholds
      ? [{ id: "plans" as const, label: "Lịch thu hoạch", pendingBadge: getSubBadge("harvest", "plans") }]
      : []),
    ...(canReadStamps
      ? [{ id: "stamps" as const, label: "Cấp tem", pendingBadge: getSubBadge("harvest", "stamps") }]
      : []),
    ...(canReadContracts
      ? [{ id: "contracts" as const, label: "Hợp đồng", pendingBadge: getSubBadge("harvest", "contracts") }]
      : []),
    ...(canReadEnterprises
      ? [{ id: "enterprises" as const, label: "Đối tác đóng gói", pendingBadge: getSubBadge("harvest", "enterprises") }]
      : []),
  ];

  // 2. Dự báo & tính lịch thu hoạch từ nhật ký chăm sóc
  const [planQ, setPlanQ] = useState("");
  const [planStatus, setPlanStatus] = usePersistedState("admin:harvest:plan-status", "");
  const debouncedPlanQ = useDebounced(planQ);
  const harvestPlans = useApiList<HarvestPlanRecord>(canReadHouseholds ? "harvest-plan" : null, {
    q: debouncedPlanQ,
    status: planStatus,
  });
  const [notifyingPlan, setNotifyingPlan] = usePersistedRecordSelection(
    "admin:harvest:notify-plan",
    harvestPlans.rows,
    (r) => r.householdId,
    harvestPlans.loading,
  );

  // 3. Cấp phát tem nông hộ
  const [stampQ, setStampQ] = useState("");
  const debouncedStampQ = useDebounced(stampQ);
  const hasStampFilter = Boolean(debouncedStampQ);
  const allStampAllocations = useApiList<
    StampAllocationRecord,
    { summary?: StampAllocationSummary }
  >(canReadStamps ? "stamp-allocations" : null, { pageSize: 500 });
  const filteredStampAllocations = useApiList<
    StampAllocationRecord,
    { summary?: StampAllocationSummary }
  >(canReadStamps && hasStampFilter ? "stamp-allocations" : null, {
    q: debouncedStampQ,
    pageSize: 500,
  });
  const stampAllocations = hasStampFilter ? filteredStampAllocations : allStampAllocations;
  const [creatingStampAllocation, setCreatingStampAllocation] = usePersistedState("admin:harvest:create-stamp", false);
  const [revokingAllocation, setRevokingAllocation] = useState<StampAllocationRecord | null>(null);
  const [viewingStampsAllocation, setViewingStampsAllocation] = usePersistedRecordSelection(
    "admin:harvest:view-stamp",
    allStampAllocations.rows,
    (r) => r.id,
    allStampAllocations.loading,
  );

  // 4. Hợp đồng & Doanh nghiệp
  const [contractQ, setContractQ] = useState("");
  const debouncedContractQ = useDebounced(contractQ);
  const hasContractFilter = Boolean(debouncedContractQ);
  const allContracts = useApiList<ContractRecord, { summary?: ContractSummary }>(
    canReadContracts ? "contracts" : null,
    { pageSize: 500 },
  );
  const filteredContracts = useApiList<ContractRecord, { summary?: ContractSummary }>(
    canReadContracts && hasContractFilter ? "contracts" : null,
    {
      q: debouncedContractQ,
      pageSize: 500,
    },
  );
  const contracts = hasContractFilter ? filteredContracts : allContracts;
  const [editingContract, setEditingContract] = usePersistedEditableSelection(
    "admin:harvest:edit-contract",
    allContracts.rows,
    (r) => r.id,
    allContracts.loading,
  );
  const [deletingContract, setDeletingContract] = useState<ContractRecord | null>(null);

  const [entQ, setEntQ] = useState("");
  const debouncedEntQ = useDebounced(entQ);
  const hasEntFilter = Boolean(debouncedEntQ);
  const allEnterprises = useApiList<EnterpriseRecord>(
    canReadEnterprises ? "enterprises" : null,
    { pageSize: 500 },
  );
  const filteredEnterprises = useApiList<EnterpriseRecord>(
    canReadEnterprises && hasEntFilter ? "enterprises" : null,
    {
      q: debouncedEntQ,
      pageSize: 500,
    },
  );
  const enterprises = hasEntFilter ? filteredEnterprises : allEnterprises;
  const [editingEnterprise, setEditingEnterprise] = usePersistedEditableSelection(
    "admin:harvest:edit-enterprise",
    allEnterprises.rows,
    (r) => r.id,
    allEnterprises.loading,
  );
  const [deletingEnterprise, setDeletingEnterprise] = useState<EnterpriseRecord | null>(null);
  const growingZones = useApi<{ data?: GrowingZoneRow[] }>(
    activeTab === "enterprises" && canReadEnterprises ? "/growing-zones" : null,
  );
  const zoneRows = growingZones.data?.data ?? [];
  const [editingZone, setEditingZone] = useState<GrowingZoneRow | null>(null);
  const [zoneSaving, setZoneSaving] = useState(false);

  const handleZoneStatusChange = async (code: string, nextStatus: GrowingZoneRow["status"]) => {
    try {
      await api.patch(`/growing-zones/${encodeURIComponent(code)}`, { status: nextStatus });
      toast.success(`Đã cập nhật trạng thái mã vùng ${code}`);
      await growingZones.refresh();
    } catch (err) {
      toast.error(errorMessage(err, "Không thể cập nhật trạng thái mã vùng trồng."));
    }
  };

  const handleSaveZoneMetadata = async (payload: {
    code: string;
    status: GrowingZoneRow["status"];
    statusNote: string | null;
    gaccCode: string | null;
    mardApprovedOn: string | null;
    gaccApprovedOn: string | null;
    validUntil: string | null;
  }) => {
    setZoneSaving(true);
    try {
      await api.patch(`/growing-zones/${encodeURIComponent(payload.code)}`, {
        status: payload.status,
        statusNote: payload.statusNote,
        gaccCode: payload.gaccCode,
        mardApprovedOn: payload.mardApprovedOn,
        gaccApprovedOn: payload.gaccApprovedOn,
        validUntil: payload.validUntil,
      });
      toast.success(`Đã lưu hồ sơ mã vùng ${payload.code}`);
      setEditingZone(null);
      await growingZones.refresh();
    } catch (err) {
      toast.error(errorMessage(err, "Không thể cập nhật hồ sơ mã vùng trồng."));
    } finally {
      setZoneSaving(false);
    }
  };

  // Tính KPI thực từ dữ liệu backend (không bị biến dạng bởi ô tìm kiếm và loại trừ các lô/tem đã thu hồi, hợp đồng hết hạn)
  const stampSummary = allStampAllocations.raw?.summary ?? stampAllocations.raw?.summary;
  const contractSummary = allContracts.raw?.summary ?? contracts.raw?.summary;
  const kpis = useMemo(() => {
    const validLots = allLots.rows.filter((l) => l.status !== "revoked");
    const totalTons = validLots.reduce((sum, l) => sum + Number(l.weightTons || 0), 0);
    const exportedCount = validLots.filter(
      (l) => l.status === "exported" || l.status === "delivered",
    ).length;
    const activeContracts = allContracts.rows.filter((c) => c.status === "active");
    const activeContractCount = contractSummary
      ? Number(contractSummary.activeCount) || 0
      : activeContracts.length;
    const activeContractTons = contractSummary
      ? Number(contractSummary.activeTargetTons) || 0
      : activeContracts.reduce((sum, c) => sum + Number(c.targetTons || 0), 0);
    const validStampRows = allStampAllocations.rows.filter((s) => s.status !== "revoked");
    const totalStamps = stampSummary
      ? Number(stampSummary.issuedStamps) || 0
      : validStampRows.reduce((sum, s) => sum + Number(s.quantityAllocated || 0), 0);
    const activatedStamps = stampSummary
      ? Number(stampSummary.activatedStamps) || 0
      : validStampRows.reduce((sum, s) => sum + Number(s.activatedCount || 0), 0);

    return [
      {
        num: formatVn(totalTons, 1),
        unit: "tấn",
        label: "Tổng sản lượng lô",
        sub: `${validLots.length} lô hợp lệ`,
      },
      {
        num: String(validLots.length),
        unit: "lô",
        label: "Số lô hợp lệ",
        sub: `${exportedCount} lô đã xuất`,
      },
      ...(canReadContracts
        ? [
            {
              num: String(activeContractCount),
              unit: "hợp đồng",
              label: "Hợp đồng bao tiêu",
              sub: `${formatVn(activeContractTons, 0)} tấn cam kết`,
            },
          ]
        : []),
      ...(canReadStamps
        ? [
            {
              num: formatVn(totalStamps, 0),
              unit: "tem",
              label: "Tem đã cấp phát",
              sub: `${formatVn(activatedStamps, 0)} đã kích hoạt`,
            },
          ]
        : []),
    ];
  }, [
    allLots.rows,
    allContracts.rows,
    allStampAllocations.rows,
    canReadContracts,
    canReadStamps,
    contractSummary,
    stampSummary,
  ]);

  return (
    <>
      <section className="news-summary-card" aria-label="Thống kê thu hoạch và truy xuất">
        {kpis.map(({ num, unit, label, sub }) => (
          <div key={label} className="news-summary-row">
            <div className="news-summary-meta">
              <span className="news-summary-label">{label}</span>
              <span className="news-summary-sub">{sub}</span>
            </div>
            <strong className="news-summary-val">
              <span className="news-summary-num">{num}</span>
              {unit && <span className="news-summary-unit">{unit}</span>}
            </strong>
          </div>
        ))}
      </section>

      {/* Thanh chuyển tab quy trình chuỗi liên kết */}
      <TabBar
        tabs={harvestTabs}
        active={activeTab}
        ariaLabel="Phân mục lô hàng"
        style={{ marginTop: 20, marginBottom: 16 }}
        onActivate={(id) => acknowledgeAdminScope("harvest", id)}
        onChange={selectTab}
      />

      {/* ─── TAB 1: DANH SÁCH LÔ THU HOẠCH ─── */}
      {activeTab === "lots" && (
        <>
          <SearchFilterBar
            value={lotQ}
            onChange={setLotQ}
            placeholder="Tìm mã lô, đơn vị mua…"
            filterModalTitle="Lọc lô hàng"
            filters={[
              {
                id: "market",
                label: "Thị trường",
                value: lotMarket,
                allLabel: "Mọi thị trường",
                options: [
                  { value: "Trung Quốc", label: "Trung Quốc" },
                  { value: "Nội địa", label: "Nội địa" },
                  { value: "Nhật Bản", label: "Nhật Bản" },
                  { value: "Hàn Quốc", label: "Hàn Quốc" },
                  { value: "EU", label: "EU" },
                ],
                onChange: setLotMarket,
              },
              {
                id: "status",
                label: "Trạng thái lô",
                value: lotStatus,
                allLabel: "Mọi trạng thái",
                options: [
                  { value: "exported", label: "Đã xuất khẩu" },
                  { value: "delivered", label: "Đã giao hàng" },
                  { value: "in_transit", label: "Đang vận chuyển" },
                  { value: "sampling", label: "Đang lấy mẫu" },
                  { value: "revoked", label: "Đã thu hồi" },
                ],
                onChange: setLotStatus,
              },
            ]}
            trailing={
              canReadHouseholds ? (
                <button type="button" className="btn btn-outline" onClick={() => setIncidentLotCode("")}>
                  <Search size={15} aria-hidden="true" />
                  <span>Truy vết sự cố</span>
                </button>
              ) : null
            }
            createAction={
              canCreateHarvest ? (
                <button type="button" className="btn btn-primary" onClick={() => setEditingLot("new")}>
                  <AddIcon size={15} aria-hidden="true" />
                  <span>Tạo lô mới</span>
                </button>
              ) : null
            }
          />
          <div className="card">
            <div className="card-header">
              <div className="card-header-left">Lô thu hoạch</div>
              <span style={{ fontSize: 11.5, color: "var(--text-muted)", fontVariantNumeric: "tabular-nums" }}>
                {lots.rows.length} lô
              </span>
            </div>
          <div className="table-wrap" style={{ border: "none", borderRadius: 0, boxShadow: "none" }}>
            <table>
              <thead>
                <tr>
                  <th>Mã lô</th>
                  <th>Ngày thu</th>
                  <th>Khối lượng</th>
                  <th>Số hộ</th>
                  <th>Đơn vị thu mua</th>
                  <th>Mã đóng gói</th>
                  <th>Thị trường</th>
                  <th>Tem QR lô</th>
                  <th>Trạng thái</th>
                  <th>Thao tác</th>
                </tr>
              </thead>
              <tbody>
                <ListStatusRow
                  colSpan={10}
                  loading={lots.loading}
                  error={lots.error}
                  empty={lots.rows.length === 0}
                  emptyText="Chưa có lô thu hoạch"
                  variant="box"
                  onRetry={lots.refresh}
                />
                {lots.rows.map((h) => {
                  const st = LOT_STATUS_LABELS[h.status] ?? LOT_STATUS_LABELS.sampling;
                  const tons = Number(h.weightTons || 0);
                  const kg = Math.round(tons * 1000);
                  return (
                    <tr key={h.id}>
                      <td style={{ fontFamily: "var(--font-num-stack)", fontVariantNumeric: "tabular-nums", fontSize: 12.5, color: "#256b45", fontWeight: 700 }}>{h.code}</td>
                      <td>{h.harvestedOn ? h.harvestedOn.slice(0, 10) : "-"}</td>
                      <td style={{ fontWeight: 600 }}>
                        {formatVn(tons, 2)} tấn
                        <div style={{ fontSize: 11, color: "var(--text-muted)", fontWeight: 400 }}>{formatVn(kg, 0)} kg</div>
                      </td>
                      <td style={{ fontWeight: 600, fontVariantNumeric: "tabular-nums", color: "var(--ink)" }}>
                        {formatVn(h.householdCount ?? 0, 0)} hộ
                      </td>
                      <td style={{ fontSize: 12 }}>
                        <strong style={{ color: "#14372f" }}>{h.enterpriseName || h.buyer}</strong>
                        {h.contractCode && <div style={{ fontSize: 11, color: "#64748b" }}>Hợp đồng: {h.contractCode}</div>}
                      </td>
                      <td
                        style={{
                          fontSize: 12.5,
                          fontWeight: 600,
                          color: "#166534",
                          fontFamily: "var(--font-num-stack)",
                          fontVariantNumeric: "tabular-nums",
                        }}
                      >
                        {h.packhouseCode || "VN-DLPH-0089"}
                      </td>
                      <td
                        style={{
                          fontSize: 12.5,
                          fontWeight: 600,
                          color: h.market === "Trung Quốc" ? "#8a6415" : "#235f92",
                        }}
                      >
                        {h.market}
                      </td>
                      <td>
                        <a
                          href={h.qrToken ? `/t/${encodeURIComponent(h.qrToken)}` : `/trace/${encodeURIComponent(h.code)}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="btn btn-outline btn-sm"
                          title="Xem trang quét mã QR truy xuất bằng token ngẫu nhiên chống giả"
                          style={{
                            textDecoration: "none",
                            display: "inline-flex",
                            alignItems: "center",
                            fontWeight: 600,
                            color: "#166534",
                          }}
                        >
                          <QrCode size={13} aria-hidden="true" />
                          <span>{h.qrCode || h.code}</span>
                        </a>
                      </td>
                      <td>
                        <span className={`badge ${st.badge}`}>{st.label}</span>
                      </td>
                      <td className="table-actions-cell">
                        <div className="table-actions">
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            aria-label="In dải tem"
                            title="In dải tem"
                            onClick={() => setPrintingLot(h)}
                          >
                            <Printer size={14} aria-hidden="true" />
                            <span>In dải tem</span>
                          </button>
                          {canReadHouseholds && (
                            <button
                              type="button"
                              className="btn btn-outline btn-sm"
                              aria-label="Hộ đóng góp"
                              title="Hộ đóng góp"
                              onClick={() => setContribLot(h)}
                            >
                              <PersonIcon size={14} aria-hidden="true" />
                              <span>Hộ đóng góp</span>
                            </button>
                          )}
                          {canUpdateHarvest && (
                            <button
                              type="button"
                              className="btn btn-outline btn-sm"
                              aria-label="Sửa lô hàng"
                              title="Sửa"
                              onClick={() => setEditingLot(h)}
                            >
                              <EditIcon size={14} aria-hidden="true" />
                              <span>Sửa</span>
                            </button>
                          )}
                          {canDeleteHarvest && (
                            <button
                              type="button"
                              className="btn btn-danger btn-sm"
                              aria-label="Xóa lô hàng"
                              title="Xóa"
                              onClick={() => setDeletingLot(h)}
                            >
                              <TrashIcon size={14} aria-hidden="true" />
                              <span>Xóa</span>
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
        </>
      )}

      {/* ─── TAB 2: LỊCH THU HOẠCH DỰ KIẾN ─── */}
      {activeTab === "plans" && canReadHouseholds && (
        <>
          <SearchFilterBar
            value={planQ}
            onChange={setPlanQ}
            placeholder="Tìm hộ, mã thửa, thôn…"
            filterModalTitle="Lọc lịch thu hoạch"
            filters={[
              {
                id: "status",
                label: "Trạng thái",
                value: planStatus,
                allLabel: "Mọi trạng thái",
                options: [
                  { value: "ready", label: "Sẵn sàng báo lịch" },
                  { value: "notified", label: "Đã báo hộ dân" },
                  { value: "missing_journal", label: "Chưa có nhật ký" },
                ],
                onChange: setPlanStatus,
              },
            ]}
            trailing={
              <button type="button" className="btn btn-outline" onClick={() => setViewingPlotQuotas(true)}>
                <span>Hạn ngạch vườn</span>
              </button>
            }
          />
          <div className="card">
            <div className="card-header">
              <div className="card-header-left">Lịch thu hoạch dự kiến</div>
              <span style={{ fontSize: 11.5, color: "var(--text-muted)", fontVariantNumeric: "tabular-nums" }}>
                {harvestPlans.rows.length} thửa
              </span>
            </div>
          <div className="table-wrap" style={{ border: "none", borderRadius: 0, boxShadow: "none" }}>
            <table>
              <thead>
                <tr>
                  <th>Nông hộ</th>
                  <th>Thôn</th>
                  <th>Thửa và giống</th>
                  <th>Căn cứ nhật ký</th>
                  <th>Cách ly thuốc</th>
                  <th>Ngày cắt dự kiến</th>
                  <th>Sản lượng dự kiến</th>
                  <th>Trạng thái</th>
                  {canUpdateHarvest && <th>Thao tác</th>}
                </tr>
              </thead>
              <tbody>
                <ListStatusRow
                  colSpan={canUpdateHarvest ? 9 : 8}
                  loading={harvestPlans.loading}
                  error={harvestPlans.error}
                  empty={harvestPlans.rows.length === 0}
                  emptyText="Chưa có lịch thu hoạch"
                  variant="harvestCalendar"
                  onRetry={harvestPlans.refresh}
                />
                {harvestPlans.rows.map((p) => {
                  const st = PLAN_STATUS_BADGE[p.planStatus] ?? PLAN_STATUS_BADGE.missing_journal;
                  return (
                    <tr key={p.id}>
                      <td>
                        <strong style={{ color: "#14372f" }}>{p.householdName}</strong>
                        <div style={{ fontSize: 11, color: "var(--text-muted)" }}>{p.householdCode}</div>
                      </td>
                      <td>{p.villageName || "-"}</td>
                      <td>
                        <div style={{ fontFamily: "var(--font-num-stack)", fontVariantNumeric: "tabular-nums", fontSize: 12.5, fontWeight: 700, color: "#14372f" }}>
                          {p.plotCode}
                        </div>
                        <div style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
                          {p.variety} - {formatVn(p.areaHa, 2)} ha
                        </div>
                      </td>
                      <td style={{ fontSize: 12, maxWidth: 260 }}>
                        <div>{p.calculationBasis}</div>
                        <div style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 2 }}>
                          {p.journalCount} nhật ký
                        </div>
                      </td>
                      <td style={{ fontSize: 12 }}>
                        {p.phiSafeOn ? (
                          <span style={{ color: p.inIsolation ? "#b45309" : "#166534", fontWeight: 600 }}>
                            {p.inIsolation ? `Cách ly đến ${p.phiSafeOn}` : `An toàn sau ${p.phiSafeOn}`}
                          </span>
                        ) : (
                          <span style={{ color: "#166534" }}>Không vướng cách ly</span>
                        )}
                      </td>
                      <td style={{ fontFamily: "var(--font-num-stack)", fontVariantNumeric: "tabular-nums", fontWeight: 700, color: p.computedHarvestOn ? "#166534" : "var(--text-muted)" }}>
                        {p.computedHarvestOn || "Chưa đủ dữ liệu"}
                      </td>
                      <td style={{ fontWeight: 600 }}>
                        ~{formatVn(p.estimatedYieldKg, 0)} kg
                      </td>
                      <td>
                        <span className={`badge ${st.cls}`}>{st.label}</span>
                        {p.notifiedAt && (
                          <div style={{ fontSize: 10.5, color: "var(--text-muted)", marginTop: 3 }}>
                            Gửi: {p.notifiedAt.slice(0, 10)}
                          </div>
                        )}
                      </td>
                      {canUpdateHarvest && (
                        <td className="table-actions-cell">
                          <div className="table-actions">
                            <button
                              type="button"
                              className={`btn ${p.planStatus === "notified" ? "btn-outline" : "btn-primary"} btn-sm`}
                              onClick={() => setNotifyingPlan(p)}
                              title="Tính toán hoặc điều chỉnh ngày thu hoạch và gửi thông báo tới tài khoản hộ dân"
                            >
                              <Send size={14} />
                              <span>{p.planStatus === "notified" ? "Gửi lại lịch" : "Báo lịch cắt"}</span>
                            </button>
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
        </>
      )}

      {/* ─── TAB 3: CẤP PHÁT TEM NÔNG HỘ ─── */}
      {activeTab === "stamps" && canReadStamps && (
        <>
          <SearchFilterBar
            value={stampQ}
            onChange={setStampQ}
            placeholder="Tìm mã đợt, hộ dân, vụ mùa…"
            createAction={
              canCreateStamps ? (
                <button type="button" className="btn btn-primary" onClick={() => setCreatingStampAllocation(true)}>
                  <AddIcon size={15} aria-hidden="true" />
                  <span>Cấp dải tem</span>
                </button>
              ) : undefined
            }
          />
          <div className="card">
            <div className="card-header">
              <div className="card-header-left">Đợt cấp phát tem</div>
              <span style={{ fontSize: 11.5, color: "var(--text-muted)", fontVariantNumeric: "tabular-nums" }}>
                {stampAllocations.rows.length} đợt
              </span>
            </div>
          <div className="table-wrap" style={{ border: "none", borderRadius: 0, boxShadow: "none" }}>
            <table>
              <thead>
                <tr>
                  <th>Mã cấp phát</th>
                  <th>Ngày cấp</th>
                  <th>Nông hộ</th>
                  <th>Mã thửa</th>
                  <th>Vụ mùa</th>
                  <th>Số lượng cấp</th>
                  <th>Đã kích hoạt</th>
                  <th>Dải mã</th>
                  <th>Trạng thái</th>
                  <th>Thao tác</th>
                </tr>
              </thead>
              <tbody>
                <ListStatusRow
                  colSpan={10}
                  loading={stampAllocations.loading}
                  error={stampAllocations.error}
                  empty={stampAllocations.rows.length === 0}
                  emptyText="Chưa có đợt cấp tem"
                  variant="tickets"
                  onRetry={stampAllocations.refresh}
                />
                {stampAllocations.rows.map((s) => (
                  <tr key={s.id}>
                    <td style={{ fontFamily: "var(--font-num-stack)", fontVariantNumeric: "tabular-nums", fontSize: 12.5, fontWeight: 700, color: "#166534" }}>
                      {s.allocationCode}
                    </td>
                    <td>{s.allocatedOn ? s.allocatedOn.slice(0, 10) : "-"}</td>
                    <td>
                      <strong>{s.householdName || `#${s.householdId}`}</strong>
                      {s.householdCode && <div style={{ fontSize: 11, color: "var(--text-muted)" }}>{s.householdCode}</div>}
                    </td>
                    <td>{s.plotCode || "-"}</td>
                    <td>{s.season}</td>
                    <td style={{ fontWeight: 600, textAlign: "center" }}>{formatVn(s.quantityAllocated, 0)} tem</td>
                    <td style={{ textAlign: "center" }}>
                      <strong>{s.activatedCount ?? 0}</strong> / {s.quantityAllocated}
                    </td>
                    <td style={{ fontFamily: "var(--font-num-stack)", fontVariantNumeric: "tabular-nums", fontSize: 12 }}>
                      {s.fromSerial} đến {s.toSerial}
                    </td>
                    <td>
                      <span
                        className={`badge ${s.status === "active" ? "badge-green" : s.status === "revoked" ? "badge-red" : "badge-blue"
                          }`}
                      >
                        {s.status === "active" ? "Đang hiệu lực" : s.status === "revoked" ? "Đã thu hồi" : "Hoàn tất"}
                      </span>
                    </td>
                    <td className="table-actions-cell">
                      <div className="table-actions">
                        <button
                          type="button"
                          className="btn btn-outline btn-sm"
                          aria-label="Xem dải tem"
                          title="Xem dải tem"
                          onClick={() => setViewingStampsAllocation(s)}
                        >
                          <EyeIcon size={14} aria-hidden="true" />
                          <span>Xem dải tem</span>
                        </button>
                        {s.status === "active" && canUpdateStamps && (
                          <button
                            type="button"
                            className="btn btn-danger btn-sm"
                            aria-label="Thu hồi dải tem"
                            title="Thu hồi"
                            onClick={() => setRevokingAllocation(s)}
                          >
                            <UnpublishIcon size={14} aria-hidden="true" />
                            <span>Thu hồi</span>
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
        </>
      )}

      {/* ─── TAB 4: HỢP ĐỒNG LIÊN KẾT BAO TIÊU ─── */}
      {activeTab === "contracts" && canReadContracts && (
        <>
          <SearchFilterBar
            value={contractQ}
            onChange={setContractQ}
            placeholder="Tìm số hợp đồng, tiêu đề…"
            createAction={
              canCreateContract ? (
                <button type="button" className="btn btn-primary" onClick={() => setEditingContract("new")}>
                  <AddIcon size={15} aria-hidden="true" />
                  <span>Thêm hợp đồng</span>
                </button>
              ) : undefined
            }
          />
          <div className="card">
            <div className="card-header">
              <div className="card-header-left">Hợp đồng bao tiêu</div>
              <span style={{ fontSize: 11.5, color: "var(--text-muted)", fontVariantNumeric: "tabular-nums" }}>
                {contracts.rows.length} hợp đồng
              </span>
            </div>
          <div className="table-wrap" style={{ border: "none", borderRadius: 0, boxShadow: "none" }}>
            <table>
              <thead>
                <tr>
                  <th>Số hợp đồng</th>
                  <th>Nội dung hợp đồng</th>
                  <th>Đối tác thu mua</th>
                  <th>Mã đóng gói</th>
                  <th>Ngày ký</th>
                  <th>Thời hạn</th>
                  <th>Sản lượng cam kết</th>
                  <th>Đơn giá cam kết</th>
                  <th>Thị trường</th>
                  <th>Trạng thái</th>
                  <th>Thao tác</th>
                </tr>
              </thead>
              <tbody>
                <ListStatusRow
                  colSpan={11}
                  loading={contracts.loading}
                  error={contracts.error}
                  empty={contracts.rows.length === 0}
                  emptyText="Chưa có hợp đồng bao tiêu"
                  variant="contractDoc"
                  onRetry={contracts.refresh}
                />
                {contracts.rows.map((c) => {
                  const b = CONTRACT_STATUS_BADGE[c.status] || { label: c.status, cls: "badge-green" };
                  return (
                    <tr key={c.id}>
                      <td style={{ fontFamily: "var(--font-num-stack)", fontVariantNumeric: "tabular-nums", fontSize: 12.5, fontWeight: 700, color: "#1e3a8a" }}>{c.code}</td>
                      <td>
                        <strong style={{ display: "block", color: "#14372f", fontSize: 13 }}>{c.title}</strong>
                        {c.notes && <small style={{ color: "#64748b" }}>{c.notes}</small>}
                      </td>
                      <td>
                        <strong style={{ color: "#166534" }}>{c.enterpriseName}</strong>
                      </td>
                      <td
                        style={{
                          fontSize: 12.5,
                          fontWeight: 600,
                          color: "#166534",
                          fontFamily: "var(--font-num-stack)",
                          fontVariantNumeric: "tabular-nums",
                        }}
                      >
                        {c.packhouseCode || "VN-DLPH-0089"}
                      </td>
                      <td>{c.signedOn ? c.signedOn.slice(0, 10) : "-"}</td>
                      <td>{c.validUntil ? c.validUntil.slice(0, 10) : "-"}</td>
                      <td style={{ fontWeight: 600, color: "#0f172a" }}>{formatVn(c.targetTons, 1)} tấn</td>
                      <td style={{ color: "#b45309", fontWeight: 600 }}>{c.priceGuarantee || "Thỏa thuận"}</td>
                      <td>{c.market || "-"}</td>
                      <td>
                        <span className={`badge ${b.cls}`}>{b.label}</span>
                      </td>
                      <td className="table-actions-cell">
                        <div className="table-actions">
                          {canUpdateContract && (
                            <button
                              type="button"
                              className="btn btn-outline btn-sm"
                              aria-label="Sửa hợp đồng"
                              title="Sửa"
                              onClick={() => setEditingContract(c)}
                            >
                              <EditIcon size={14} aria-hidden="true" />
                              <span>Sửa</span>
                            </button>
                          )}
                          {canDeleteContract && (
                            <button
                              type="button"
                              className="btn btn-danger btn-sm"
                              aria-label="Xóa hợp đồng"
                              title="Xóa"
                              onClick={() => setDeletingContract(c)}
                            >
                              <TrashIcon size={14} aria-hidden="true" />
                              <span>Xóa</span>
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
        </>
      )}

      {/* ─── TAB 5: DOANH NGHIỆP & CƠ SỞ ĐÓNG GÓI PHC + MÃ VÙNG PUC THỜI GIAN THỰC ─── */}
      {activeTab === "enterprises" && canReadEnterprises && (
        <>
          <div className="card" style={{ marginBottom: 18 }}>
            <div className="card-header" style={{ flexWrap: "wrap", gap: 10 }}>
              <div className="card-header-left">
                Mã số vùng trồng
              </div>
            </div>
            <div className="table-wrap" style={{ border: "none", borderRadius: 0, boxShadow: "none" }}>
              <table>
                <thead>
                  <tr>
                    <th>Mã vùng trồng</th>
                    <th>Mã đăng ký GACC</th>
                    <th>Tên vùng</th>
                    <th>Địa bàn</th>
                    <th>Hiệu lực đến</th>
                    <th>Trạng thái</th>
                    {canUpdateHarvest && <th>Thao tác</th>}
                  </tr>
                </thead>
                <tbody>
                  <ListStatusRow
                    colSpan={canUpdateHarvest ? 7 : 6}
                    loading={growingZones.loading}
                    error={growingZones.error}
                    empty={!growingZones.loading && !growingZones.error && zoneRows.length === 0}
                    emptyText="Chưa có mã vùng trồng"
                    variant="pucSignboard"
                  />
                  {!growingZones.loading &&
                    !growingZones.error &&
                    zoneRows.map((z) => (
                      <tr key={z.code}>
                        <td style={{ fontFamily: "var(--font-num-stack)", fontVariantNumeric: "tabular-nums", fontWeight: 700, color: "#166534" }}>{z.code}</td>
                        <td style={{ fontFamily: "var(--font-num-stack)", fontVariantNumeric: "tabular-nums", fontSize: 12.5 }}>
                          {z.gaccCode ? (
                            <strong>{z.gaccCode}</strong>
                          ) : (
                            <span style={{ color: "var(--text-muted)" }}>Chưa cập nhật</span>
                          )}
                        </td>
                        <td style={{ fontWeight: 600 }}>{z.name}</td>
                        <td style={{ fontSize: 12.5 }}>
                          {z.commune}, {z.district}, {z.province}
                        </td>
                        <td style={{ fontVariantNumeric: "tabular-nums" }}>{z.validUntil ? String(z.validUntil).slice(0, 10) : "2027-12-31"}</td>
                        <td>
                          <span
                            className={`badge ${z.status === "active"
                              ? "badge-green"
                              : z.status === "suspended"
                                ? "badge-gold"
                                : z.status === "revoked"
                                  ? "badge-red"
                                  : "badge-gray"
                              }`}
                          >
                            {z.status === "active"
                              ? "Còn hiệu lực"
                              : z.status === "suspended"
                                ? "Tạm dừng hiệu lực"
                                : z.status === "revoked"
                                  ? "Đã thu hồi mã"
                                  : "Đang thẩm định"}
                          </span>
                        </td>
                        {canUpdateHarvest && (
                          <td>
                            <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                              <select
                                className="filter-select"
                                style={{ minWidth: 155 }}
                                value={z.status}
                                onChange={(ev) =>
                                  void handleZoneStatusChange(z.code, ev.target.value as GrowingZoneRow["status"])
                                }
                              >
                                <option value="active">Còn hiệu lực</option>
                                <option value="suspended">Tạm dừng hiệu lực</option>
                                <option value="revoked">Đã thu hồi</option>
                                <option value="pending">Đang thẩm định</option>
                              </select>
                              <button
                                type="button"
                                className="btn btn-outline btn-sm"
                                aria-label="Sửa mã GACC"
                                title="Mã GACC"
                                onClick={() => setEditingZone(z)}
                              >
                                <EditIcon size={14} aria-hidden="true" />
                                <span>Mã GACC</span>
                              </button>
                            </div>
                          </td>
                        )}
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </div>

          <SearchFilterBar
            value={entQ}
            onChange={setEntQ}
            placeholder="Tìm mã đơn vị, tên đối tác…"
            createAction={
              canCreateEnterprise ? (
                <button type="button" className="btn btn-primary" onClick={() => setEditingEnterprise("new")}>
                  <AddIcon size={15} aria-hidden="true" />
                  <span>Thêm doanh nghiệp</span>
                </button>
              ) : undefined
            }
          />

          <div className="card">
            <div className="card-header">
              <div className="card-header-left">Hồ sơ đối tác đóng gói</div>
              <span style={{ fontSize: 11.5, color: "var(--text-muted)", fontVariantNumeric: "tabular-nums" }}>
                {enterprises.rows.length} đơn vị
              </span>
            </div>
            <div className="table-wrap" style={{ border: "none", borderRadius: 0, boxShadow: "none" }}>
              <table>
                <thead>
                  <tr>
                    <th>Mã đơn vị</th>
                    <th>Tên doanh nghiệp</th>
                    <th>Mã số thuế</th>
                    <th>Người đại diện</th>
                    <th>Điện thoại</th>
                    <th>Mã đóng gói</th>
                    <th>Địa chỉ cơ sở</th>
                    <th>Trạng thái</th>
                    <th>Thao tác</th>
                  </tr>
                </thead>
                <tbody>
                  <ListStatusRow
                    colSpan={9}
                    loading={enterprises.loading}
                    error={enterprises.error}
                    empty={enterprises.rows.length === 0}
                    emptyText="Chưa có hồ sơ đối tác"
                    variant="packhouse"
                    onRetry={enterprises.refresh}
                  />
                  {enterprises.rows.map((e) => {
                    const eb = ENTERPRISE_STATUS_BADGE[e.status] ?? ENTERPRISE_STATUS_BADGE.inactive;
                    return (
                      <tr key={e.id}>
                        <td style={{ fontFamily: "var(--font-num-stack)", fontVariantNumeric: "tabular-nums", fontSize: 12.5, fontWeight: 700, color: "#166534" }}>{e.code}</td>
                        <td>
                          <strong style={{ color: "#14372f", fontSize: 13.5 }}>{e.name}</strong>
                        </td>
                        <td style={{ fontFamily: "var(--font-num-stack)", fontVariantNumeric: "tabular-nums" }}>{e.taxCode || "-"}</td>
                        <td>{e.representative || "-"}</td>
                        <td>{e.phone || "-"}</td>
                        <td
                          style={{
                            fontSize: 12.5,
                            fontWeight: 700,
                            color: "#065f46",
                            fontFamily: "var(--font-num-stack)",
                            fontVariantNumeric: "tabular-nums",
                          }}
                        >
                          <div>{e.packhouseCode || "VN-DLPH-0089"}</div>
                          {e.gaccCode && (
                            <div style={{ fontSize: 11, fontWeight: 500, color: "var(--text-muted)" }}>
                              GACC: {e.gaccCode}
                            </div>
                          )}
                        </td>
                        <td style={{ fontSize: 12, color: "#475569", maxWidth: 260 }}>{e.address || "-"}</td>
                        <td>
                          <span className={`badge ${eb.cls}`}>{eb.label}</span>
                        </td>
                        <td className="table-actions-cell">
                          <div className="table-actions">
                            {canUpdateEnterprise && (
                              <button
                                type="button"
                                className="btn btn-outline btn-sm"
                                aria-label="Sửa doanh nghiệp"
                                title="Sửa"
                                onClick={() => setEditingEnterprise(e)}
                              >
                                <EditIcon size={14} aria-hidden="true" />
                                <span>Sửa</span>
                              </button>
                            )}
                            {canDeleteEnterprise && (
                              <button
                                type="button"
                                className="btn btn-danger btn-sm"
                                aria-label="Xóa doanh nghiệp"
                                title="Xóa"
                                onClick={() => setDeletingEnterprise(e)}
                              >
                                <TrashIcon size={14} aria-hidden="true" />
                                <span>Xóa</span>
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {/* Modals Lô thu hoạch */}
      {editingLot && (editingLot === "new" ? canCreateHarvest : canUpdateHarvest) && (
        <HarvestLotFormModal
          initial={editingLot === "new" ? null : editingLot}
          enterprises={allEnterprises.rows}
          contracts={allContracts.rows}
          onClose={() => setEditingLot(null)}
          onSaved={() => {
            setEditingLot(null);
            void lots.refresh();
            void allLots.refresh();
          }}
        />
      )}
      {deletingLot && canDeleteHarvest && (
        <ConfirmAction
          title="Xóa lô hàng"
          message={
            <>
              Bạn có chắc chắn muốn xóa lô <strong>{deletingLot.code}</strong>?
            </>
          }
          path={`/harvest/${deletingLot.id}`}
          successMessage="Đã xóa lô thu hoạch."
          onClose={() => setDeletingLot(null)}
          onDone={() => {
            setDeletingLot(null);
            void lots.refresh();
            void allLots.refresh();
          }}
        />
      )}
      {contribLot && canReadHouseholds && (
        <LotContributionsModal
          lot={contribLot}
          onClose={() => setContribLot(null)}
          onChanged={() => {
            void lots.refresh();
            void allLots.refresh();
          }}
        />
      )}
      {printingLot && <BatchQrModal lot={printingLot} onClose={() => setPrintingLot(null)} />}
      {incidentLotCode !== null && canReadHouseholds && (
        <IncidentTraceModal
          initialLotCode={incidentLotCode || undefined}
          onClose={() => setIncidentLotCode(null)}
        />
      )}

      {/* Modal thông báo lịch thu hoạch tới hộ dân */}
      {notifyingPlan && canUpdateHarvest && (
        <HarvestPlanNotifyModal
          plan={notifyingPlan}
          onClose={() => setNotifyingPlan(null)}
          onDone={() => {
            setNotifyingPlan(null);
            void harvestPlans.refresh();
          }}
        />
      )}

      {/* Modals Cấp phát tem nông hộ */}
      {creatingStampAllocation && canCreateStamps && (
        <StampAllocationModal
          onClose={() => setCreatingStampAllocation(false)}
          onSaved={() => {
            setCreatingStampAllocation(false);
            void allStampAllocations.refresh();
            if (hasStampFilter) void filteredStampAllocations.refresh();
          }}
        />
      )}
      {revokingAllocation && canUpdateStamps && (
        <ConfirmAction
          title="Thu hồi dải tem"
          message={
            <>
              Bạn có chắc chắn muốn thu hồi dải tem <strong>{revokingAllocation.allocationCode}</strong> của hộ{" "}
              <strong>{revokingAllocation.householdName || revokingAllocation.householdCode}</strong>? Các tem chưa kích hoạt sẽ bị vô hiệu hóa.
            </>
          }
          path={`/stamp-allocations/${revokingAllocation.id}/revoke`}
          method="post"
          confirmLabel="Thu hồi dải tem"
          successMessage="Đã thu hồi dải tem."
          onClose={() => setRevokingAllocation(null)}
          onDone={() => {
            setRevokingAllocation(null);
            void allStampAllocations.refresh();
            if (hasStampFilter) void filteredStampAllocations.refresh();
          }}
        />
      )}
      {viewingStampsAllocation && canReadStamps && (
        <StampListModal allocation={viewingStampsAllocation} onClose={() => setViewingStampsAllocation(null)} />
      )}

      {/* Modals Hợp đồng */}
      {editingContract && (editingContract === "new" ? canCreateContract : canUpdateContract) && (
        <ContractFormModal
          initial={editingContract === "new" ? null : editingContract}
          enterprises={allEnterprises.rows}
          onClose={() => setEditingContract(null)}
          onSaved={() => {
            setEditingContract(null);
            void allContracts.refresh();
            if (hasContractFilter) void filteredContracts.refresh();
          }}
        />
      )}
      {deletingContract && canDeleteContract && (
        <ConfirmAction
          title="Xóa hợp đồng"
          message={
            <>
              Bạn có chắc chắn muốn xóa hợp đồng <strong>{deletingContract.code}</strong>?
            </>
          }
          path={`/contracts/${deletingContract.id}`}
          successMessage="Đã xóa hợp đồng."
          onClose={() => setDeletingContract(null)}
          onDone={() => {
            setDeletingContract(null);
            void allContracts.refresh();
            if (hasContractFilter) void filteredContracts.refresh();
          }}
        />
      )}

      {/* Modals Doanh nghiệp */}
      {editingEnterprise && (editingEnterprise === "new" ? canCreateEnterprise : canUpdateEnterprise) && (
        <EnterpriseFormModal
          initial={editingEnterprise === "new" ? null : editingEnterprise}
          onClose={() => setEditingEnterprise(null)}
          onSaved={() => {
            setEditingEnterprise(null);
            void allEnterprises.refresh();
            if (hasEntFilter) void filteredEnterprises.refresh();
          }}
        />
      )}
      {deletingEnterprise && canDeleteEnterprise && (
        <ConfirmAction
          title="Xóa doanh nghiệp"
          message={
            <>
              Bạn có chắc chắn muốn xóa doanh nghiệp <strong>{deletingEnterprise.name}</strong>?
            </>
          }
          path={`/enterprises/${deletingEnterprise.id}`}
          successMessage="Đã xóa doanh nghiệp."
          onClose={() => setDeletingEnterprise(null)}
          onDone={() => {
            setDeletingEnterprise(null);
            void allEnterprises.refresh();
            if (hasEntFilter) void filteredEnterprises.refresh();
          }}
        />
      )}

      {viewingPlotQuotas && canReadHouseholds && (
        <PlotQuotasModal canEdit={canUpdateHarvest} onClose={() => setViewingPlotQuotas(false)} />
      )}
      {editingZone && (
        <GrowingZoneEditModal
          zone={editingZone}
          pending={zoneSaving}
          onClose={() => {
            if (!zoneSaving) setEditingZone(null);
          }}
          onSave={handleSaveZoneMetadata}
        />
      )}
    </>
  );
}

function GrowingZoneEditModal({
  zone,
  pending,
  onClose,
  onSave,
}: {
  zone: GrowingZoneRow;
  pending: boolean;
  onClose: () => void;
  onSave: (payload: {
    code: string;
    status: GrowingZoneRow["status"];
    statusNote: string | null;
    gaccCode: string | null;
    mardApprovedOn: string | null;
    gaccApprovedOn: string | null;
    validUntil: string | null;
  }) => Promise<void>;
}) {
  const [status, setStatus] = useState<GrowingZoneRow["status"]>(zone.status);
  const [gaccCode, setGaccCode] = useState(zone.gaccCode ?? "");
  const [mardApprovedOn, setMardApprovedOn] = useState(dateInput(zone.mardApprovedOn));
  const [gaccApprovedOn, setGaccApprovedOn] = useState(dateInput(zone.gaccApprovedOn));
  const [validUntil, setValidUntil] = useState(dateInput(zone.validUntil) || "2027-12-31");
  const [statusNote, setStatusNote] = useState(zone.statusNote ?? "");

  return (
    <FormModal
      title="Hồ sơ vùng trồng"
      onClose={onClose}
      onSubmit={() =>
        void onSave({
          code: zone.code,
          status,
          statusNote: toText(statusNote) ?? null,
          gaccCode: toText(gaccCode) ?? null,
          mardApprovedOn: toText(mardApprovedOn) ?? null,
          gaccApprovedOn: toText(gaccApprovedOn) ?? null,
          validUntil: toText(validUntil) ?? null,
        })
      }
      pending={pending}
      error={null}
      width={560}
    >
      <FormGrid>
        <SelectField
          label="Trạng thái hiệu lực"
          value={status}
          onChange={(v) => setStatus(v as GrowingZoneRow["status"])}
          options={[
            { value: "active", label: "Còn hiệu lực" },
            { value: "suspended", label: "Tạm dừng hiệu lực" },
            { value: "revoked", label: "Đã thu hồi" },
            { value: "pending", label: "Đang thẩm định" },
          ]}
        />
        <TextField
          label="Mã đăng ký GACC"
          value={gaccCode}
          onChange={setGaccCode}
          maxLength={60}
          placeholder="Nhập mã GACC được duyệt"
        />
        <TextField label="Ngày duyệt trong nước" type="date" value={mardApprovedOn} onChange={setMardApprovedOn} />
        <TextField label="Ngày duyệt GACC" type="date" value={gaccApprovedOn} onChange={setGaccApprovedOn} />
        <TextField label="Hiệu lực đến ngày" type="date" value={validUntil} onChange={setValidUntil} />
        <TextField label="Ghi chú trạng thái" value={statusNote} onChange={setStatusNote} maxLength={300} />
      </FormGrid>
    </FormModal>
  );
}
