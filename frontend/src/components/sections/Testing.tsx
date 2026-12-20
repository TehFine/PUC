"use client";

import dynamic from "next/dynamic";
import { useEffect, useMemo, useState } from "react";
import {
  BarChart,
  Bar,
  Cell,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  ReferenceLine,
} from "recharts";
import { FinderActionsPortal } from "@/components/admin/AdminHeaderSlots";
import { useAuth } from "@/components/auth/AuthProvider";
import { AddIcon, EditIcon, EyeIcon, PdfIcon, TrashIcon } from "@/components/ui/PublicIcon";
import {
  ADMIN_LAST_URL_KEY,
  readInitialUrlSubTab,
  usePersistedEditableSelection,
  usePersistedRecordSelection,
  usePersistedState,
  useUrlSubTab,
} from "@/lib/back-navigation";
import { lazyChunk } from "@/lib/lazy-chunk";
import {
  acknowledgeAdminEntity,
  acknowledgeAdminScope,
  useAdminNotificationBadges,
  useAutoAcknowledgeAdminScope,
} from "@/lib/notification-badges";

const LabTestCertificateModal = dynamic(
  () => lazyChunk(() => import("@/components/portal/LabTestCertificateModal")),
  { ssr: false },
);
const LabTestFormModal = dynamic(
  () => lazyChunk(() => import("@/components/admin/testing/LabTestFormModal")),
  { ssr: false },
);
const ScheduleFormModal = dynamic(
  () => lazyChunk(() => import("@/components/admin/approvals/ScheduleFormModal")),
  { ssr: false },
);
const MinuteFormModal = dynamic(
  () => lazyChunk(() => import("@/components/admin/approvals/MinuteFormModal")),
  { ssr: false },
);
const MinuteDetailModal = dynamic(
  () =>
    lazyChunk(() =>
      import("@/components/admin/approvals/MinuteFormModal").then((mod) => mod.MinuteDetailModal),
    ),
  { ssr: false },
);
import BlockState from "@/components/admin/shared/BlockState";
import {
  ADMIN_TESTING_TAB_EVENT,
  consumePendingTestingTab,
  onCountsChanged,
} from "@/components/admin/shared/counts-events";
import { AXIS_TICK, GRID_STROKE, TOOLTIP_STYLE } from "@/components/ui/chart-theme";
import { AreaTrend, CapsuleDonutChart, type DonutItem } from "@/components/ui/charts/KpiCharts";
import { EmptyStateArt } from "@/components/ui/EmptyStateArt";
import { SearchFilterBar } from "@/components/ui/SearchFilterBar";
import { refreshMountedApiQueries, useApiList } from "@/hooks/use-api";
import DeleteDialog from "@/components/admin/shared/DeleteDialog";
import Pagination from "@/components/admin/shared/Pagination";
import TabBar, { type TabItem } from "@/components/admin/shared/TabBar";
import TableState from "@/components/admin/shared/TableState";
import { formatVn, percent } from "@/components/admin/shared/form-utils";
import {
  badgeOf,
  LAB_RESULT,
  MINUTE_RESULT,
  optionsOf,
  SCHEDULE_KIND,
} from "@/components/admin/shared/labels";
import { useHouseholdOptions } from "@/components/admin/shared/options";
import { useDebounced } from "@/components/admin/shared/use-debounced";
import { usePerformanceTier } from "@/lib/network";
import { formatDate } from "@/utils/format";
import { isSafeMediaUrl } from "@/utils/url-safety";
import type { MinuteRow, ScheduleRow } from "@/types/approvals";
import type { LabTestRecord, LabTestSummary } from "@/types/testing";

type Tab = "tests" | "schedule" | "minutes";
const PAGE_SIZE = 25;
const RESULT_OPTIONS = optionsOf(LAB_RESULT);
const SCHEDULE_KIND_OPTIONS = optionsOf(SCHEDULE_KIND);
const MINUTE_RESULT_OPTIONS = optionsOf(MINUTE_RESULT);

export default function Testing() {
  const { can } = useAuth();
  const perfTier = usePerformanceTier();
  const canReadTesting = can("testing", "read");
  const canCreate = can("testing", "create");
  const canUpdate = can("testing", "update");
  const canDelete = can("testing", "delete");

  const canReadSchedule = can("schedule", "read");
  const canCreateSchedule = can("schedule", "create");
  const canUpdateSchedule = can("schedule", "update");
  const canDeleteSchedule = can("schedule", "delete");

  const canReadMinutes = can("minutes", "read");
  const canCreateMinute = can("minutes", "create");
  const canUpdateMinute = can("minutes", "update");
  const canDeleteMinute = can("minutes", "delete");

  const defaultTab: Tab = canReadTesting
    ? "tests"
    : canReadSchedule
      ? "schedule"
      : "minutes";

  const isTestingTab = (raw: string): raw is Tab =>
    raw === "tests" || raw === "schedule" || raw === "minutes";

  const [tab, setTab] = useState<Tab>(
    () => consumePendingTestingTab() ?? readInitialUrlSubTab("sub", defaultTab, isTestingTab, ADMIN_LAST_URL_KEY),
  );
  const selectTab = useUrlSubTab<Tab>(
    "sub",
    tab,
    setTab,
    defaultTab,
    isTestingTab,
  );
  const { getSubBadge } = useAdminNotificationBadges();

  useEffect(() => {
    const handler = (event: Event) => {
      const storedTab = consumePendingTestingTab();
      const nextTab = (event as CustomEvent<string>).detail ?? storedTab;
      if (nextTab === "tests" || nextTab === "schedule" || nextTab === "minutes") {
        selectTab(nextTab);
      }
    };
    window.addEventListener(ADMIN_TESTING_TAB_EVENT, handler);
    return () => window.removeEventListener(ADMIN_TESTING_TAB_EVENT, handler);
  }, [selectTab]);

  useEffect(() => {
    return onCountsChanged(() => {
      refreshMountedApiQueries("/testing");
      refreshMountedApiQueries("/schedule");
      refreshMountedApiQueries("/minutes");
      refreshMountedApiQueries("/dashboard");
    });
  }, []);

  const [search, setSearch] = useState("");
  const debouncedSearch = useDebounced(search);
  const [resultFilter, setResultFilter] = usePersistedState("admin:testing:result", "");
  const [page, setPage] = usePersistedState("admin:testing:page", 1);

  const [schedSearch, setSchedSearch] = useState("");
  const debouncedSchedSearch = useDebounced(schedSearch);
  const [schedKind, setSchedKind] = usePersistedState("admin:schedule:kind", "");
  const [schedPage, setSchedPage] = usePersistedState("admin:schedule:page", 1);

  const [minSearch, setMinSearch] = useState("");
  const debouncedMinSearch = useDebounced(minSearch);
  const [minResult, setMinResult] = usePersistedState("admin:minutes:result", "");
  const [minPage, setMinPage] = usePersistedState("admin:minutes:page", 1);

  const [deleting, setDeleting] = useState<LabTestRecord | null>(null);
  const [selectedViewMode, setSelectedViewMode] = useState<"both" | "original">("both");
  const [chartsReady, setChartsReady] = useState(false);

  useEffect(() => {
    let rafId = 0;
    let timerId = 0;
    if (perfTier === "lite") {
      timerId = window.setTimeout(() => setChartsReady(true), 48);
    } else {
      rafId = window.requestAnimationFrame(() => setChartsReady(true));
    }
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      if (timerId) window.clearTimeout(timerId);
    };
  }, [perfTier]);

  const list = useApiList<LabTestRecord, { summary?: LabTestSummary }>(canReadTesting ? "testing" : null, {
    q: debouncedSearch || undefined,
    result: resultFilter || undefined,
    page,
    pageSize: PAGE_SIZE,
  });

  const schedules = useApiList<ScheduleRow>(canReadSchedule ? "schedule" : null, {
    q: debouncedSchedSearch || undefined,
    kind: schedKind || undefined,
    page: schedPage,
    pageSize: PAGE_SIZE,
  });

  const minutes = useApiList<MinuteRow>(canReadMinutes ? "minutes" : null, {
    q: debouncedMinSearch || undefined,
    result: minResult || undefined,
    page: minPage,
    pageSize: PAGE_SIZE,
  });

  const [selectedTest, setSelectedTest] = usePersistedRecordSelection(
    "admin:testing:selected",
    list.rows,
    (r) => r.id,
    list.loading,
  );
  const [editing, setEditing] = usePersistedEditableSelection(
    "admin:testing:edit",
    list.rows,
    (r) => r.id,
    list.loading,
  );

  const [editingSchedule, setEditingSchedule] = usePersistedEditableSelection(
    "admin:schedule:edit",
    schedules.rows,
    (r) => r.id,
    schedules.loading,
  );
  const [deletingSchedule, setDeletingSchedule] = useState<ScheduleRow | null>(null);

  const [viewingMinute, setViewingMinute] = usePersistedRecordSelection(
    "admin:minutes:view",
    minutes.rows,
    (r) => r.id,
    minutes.loading,
  );
  const [editingMinute, setEditingMinute] = usePersistedEditableSelection(
    "admin:minutes:edit",
    minutes.rows,
    (r) => r.id,
    minutes.loading,
  );
  const [deletingMinute, setDeletingMinute] = useState<MinuteRow | null>(null);

  const { options: householdOptions } = useHouseholdOptions(Boolean(editing) && (canCreate || canUpdate));

  const cdData = useMemo(
    () =>
      list.rows.slice(0, 8).map((r) => ({
        plot: r.plotCode || r.code,
        cd: Number(r.cdMgKg) || 0,
      })),
    [list.rows],
  );

  const residuePoints = useMemo(() => {
    const base = list.rows.slice(0, 8).map((r) => ({
      label: r.plotCode || r.code,
      value: Number(r.residueMgKg) || 0,
    }));
    if (base.length === 1) return [base[0], { label: `${base[0].label} - 2`, value: base[0].value }];
    return base;
  }, [list.rows]);

  const summary = list.raw?.summary;
  const { passData, passRate, summaryTotal } = useMemo(() => {
    const passCount = summary
      ? Number(summary.passCount) || 0
      : list.rows.filter((r) => r.result === "pass").length;
    const failCount = summary
      ? Number(summary.failCount) || 0
      : list.rows.filter((r) => r.result === "fail").length;
    const denom = summary ? Number(summary.total) || 0 : list.rows.length;
    const items: DonutItem[] = [
      { name: "Đạt chuẩn", value: passCount, color: "#10b981" },
      { name: "Không đạt", value: failCount, color: "#ef4444" },
    ];
    return {
      passData: items,
      passRate: percent(passCount, denom),
      summaryTotal: denom,
    };
  }, [summary, list.rows]);

  const maxResidue = useMemo(
    () =>
      list.rows.reduce<{ code: string; val: number }>(
        (best, r) => (Number(r.residueMgKg) > best.val ? { code: r.plotCode || r.code, val: Number(r.residueMgKg) } : best),
        { code: "-", val: 0 },
      ),
    [list.rows],
  );

  const hasAnyFilter = Boolean(debouncedSearch || resultFilter);
  const isCompletelyEmpty = !list.loading && !list.error && list.total === 0 && !hasAnyFilter;

  const tabs: TabItem<Tab>[] = [
    ...(canReadTesting
      ? [
        {
          id: "tests" as const,
          label: "Kiểm nghiệm",
          badge: list.total,
          pendingBadge: getSubBadge("testing", "tests"),
        },
      ]
      : []),
    ...(canReadSchedule
      ? [
        {
          id: "schedule" as const,
          label: "Lịch kiểm tra",
          badge: schedules.total,
          pendingBadge: getSubBadge("testing", "schedule"),
        },
      ]
      : []),
    ...(canReadMinutes
      ? [
        {
          id: "minutes" as const,
          label: "Biên bản",
          badge: minutes.total,
          pendingBadge: getSubBadge("testing", "minutes"),
        },
      ]
      : []),
  ];

  const activeTab: Tab =
    (tab === "tests" && !canReadTesting) ||
      (tab === "schedule" && !canReadSchedule) ||
      (tab === "minutes" && !canReadMinutes)
      ? defaultTab
      : tab;

  useAutoAcknowledgeAdminScope("testing", activeTab);

  useEffect(() => {
    if (selectedTest?.id) {
      acknowledgeAdminEntity("testing", "tests", selectedTest.id);
    }
  }, [selectedTest?.id]);

  useEffect(() => {
    if (viewingMinute?.id) {
      acknowledgeAdminEntity("testing", "minutes", viewingMinute.id);
    }
  }, [viewingMinute?.id]);

  return (
    <>
      {tabs.length > 1 && (
        <TabBar
          tabs={tabs}
          active={activeTab}
          onChange={selectTab}
          onActivate={(id) => acknowledgeAdminScope("testing", id)}
        />
      )}

      {activeTab === "tests" && canReadTesting && (
        <>
          {isCompletelyEmpty ? (
            <section className="admin-empty-stage" aria-label="Trạng thái phiếu kiểm nghiệm">
              <EmptyStateArt variant="labFlask" />
              <h2 className="admin-empty-stage-title">Chưa có phiếu kiểm nghiệm</h2>
              {canCreate && (
                <FinderActionsPortal
                  fallback={
                    <div className="admin-empty-stage-actions">
                      <button type="button" className="btn btn-primary" onClick={() => setEditing("new")}>
                        <AddIcon size={15} aria-hidden="true" />
                        <span>Thêm phiếu</span>
                      </button>
                    </div>
                  }
                >
                  <button type="button" className="btn btn-primary" onClick={() => setEditing("new")}>
                    <AddIcon size={15} aria-hidden="true" />
                    <span>Thêm phiếu</span>
                  </button>
                </FinderActionsPortal>
              )}
            </section>
          ) : null}

          {list.rows.length > 0 && (
            <div className="charts-row-3">
              <div className="chart-card">
                <div className="chart-title">Cadimi, mg/kg</div>
                {chartsReady ? (
                  <ResponsiveContainer width="100%" height={180} debounce={120}>
                    <BarChart data={cdData} margin={{ left: -20, right: 12, top: 8, bottom: 0 }}>
                      <defs>
                        <linearGradient id="cdOkGrad" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor="#48bb78" stopOpacity={1} />
                          <stop offset="100%" stopColor="#2f855a" stopOpacity={0.88} />
                        </linearGradient>
                        <linearGradient id="cdBadGrad" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor="#f87171" stopOpacity={1} />
                          <stop offset="100%" stopColor="#e0674a" stopOpacity={0.92} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" stroke={GRID_STROKE} vertical={false} />
                      <XAxis dataKey="plot" tick={AXIS_TICK} axisLine={false} tickLine={false} />
                      <YAxis
                        domain={[0, 0.06]}
                        ticks={[0, 0.015, 0.03, 0.045, 0.06]}
                        tick={AXIS_TICK}
                        axisLine={false}
                        tickLine={false}
                        tickFormatter={(val) => (val === 0 ? "0" : String(val))}
                      />
                      <Tooltip
                        contentStyle={TOOLTIP_STYLE}
                        cursor={{ fill: "rgba(20, 55, 47, 0.04)", radius: 6 }}
                        formatter={(val: unknown) => [`${val} mg/kg`, "Hàm lượng Cd"]}
                        labelFormatter={(lbl) => `Khu vực: ${lbl}`}
                      />
                      <ReferenceLine
                        y={0.05}
                        stroke="#e0674a"
                        strokeDasharray="3 3"
                        strokeWidth={1.2}
                        strokeOpacity={0.75}
                      />
                      <Bar
                        dataKey="cd"
                        name="Cadimi, mg/kg"
                        barSize={14}
                        radius={[4, 4, 0, 0]}
                        background={{ fill: "rgba(20, 55, 47, 0.04)", radius: 4 }}
                        isAnimationActive={perfTier !== "lite"}
                      >
                        {cdData.map((e, i) => (
                          <Cell key={i} fill={e.cd > 0.05 ? "url(#cdBadGrad)" : "url(#cdOkGrad)"} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                ) : (
                  <div style={{ height: 180 }} aria-hidden="true" />
                )}
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    flexWrap: "wrap",
                    gap: 12,
                    fontSize: 10.5,
                    color: "var(--text-muted)",
                    marginTop: 8,
                  }}
                >
                  <span style={{ color: "#15803d", fontWeight: 500 }}>Đạt chuẩn</span>
                  <span style={{ color: "#b91c1c", fontWeight: 500 }}>Vượt ngưỡng</span>
                  <span style={{ color: "#9a6712", fontWeight: 500 }}>Ngưỡng 0,05 mg/kg</span>
                </div>
              </div>

              <div className="chart-card">
                <div className="chart-title">Dư lượng BVTV, ppm</div>
                {chartsReady ? (
                  <AreaTrend
                    data={residuePoints}
                    unit=" ppm"
                    formatValue={(v) => v.toFixed(2)}
                    highlight="max"
                    height={190}
                    caption={maxResidue.val > 0 ? `Cao nhất: ${maxResidue.code}` : undefined}
                    ariaLabel="Dư lượng thuốc BVTV theo mẫu hiển thị"
                  />
                ) : (
                  <div style={{ height: 190 }} aria-hidden="true" />
                )}
              </div>

              <div className="chart-card">
                <div className="chart-title">Tỷ lệ đạt chuẩn</div>
                {chartsReady ? (
                  <CapsuleDonutChart data={passData} unit=" mẫu" ariaLabel="Tỷ lệ mẫu kiểm nghiệm đạt chuẩn xuất khẩu" />
                ) : (
                  <div style={{ height: 156 }} aria-hidden="true" />
                )}
                <div
                  style={{
                    fontSize: 12,
                    color: summaryTotal > 0 ? "#15803d" : "var(--text-muted)",
                    textAlign: "center",
                    fontWeight: 600,
                    marginTop: 8,
                    fontVariantNumeric: "tabular-nums",
                  }}
                >
                  {summaryTotal > 0
                    ? `${formatVn(passRate, 1)}% đạt, ${summaryTotal} mẫu`
                    : "Chưa có mẫu"}
                </div>
              </div>
            </div>
          )}

          {!isCompletelyEmpty && (
            <>
              <SearchFilterBar
                value={search}
                onChange={(next) => {
                  setSearch(next);
                  setPage(1);
                }}
                placeholder="Tìm mã mẫu, tên hộ, mã thửa…"
                filterModalTitle="Lọc kiểm nghiệm"
                filters={[
                  {
                    id: "result",
                    label: "Kết quả",
                    value: resultFilter,
                    allLabel: "Mọi kết quả",
                    options: RESULT_OPTIONS,
                    onChange: (next) => {
                      setResultFilter(next);
                      setPage(1);
                    },
                  },
                ]}
                createAction={
                  canCreate ? (
                    <button type="button" className="btn btn-primary" onClick={() => setEditing("new")}>
                      <AddIcon size={15} aria-hidden="true" />
                      <span>Thêm phiếu</span>
                    </button>
                  ) : undefined
                }
              />

              <div className="card">
                <div className="card-header">
                  <div className="card-header-left">Phiếu kiểm nghiệm</div>
                  <span style={{ fontSize: 11.5, color: "var(--text-muted)" }}>{list.total} mẫu</span>
                </div>
                <div className="table-wrap" style={{ border: "none", borderRadius: 0, boxShadow: "none" }}>
                  <table>
                    <thead>
                      <tr>
                        <th>Mã mẫu</th>
                        <th>Hộ và thửa</th>
                        <th>Ngày mẫu</th>
                        <th>Cadimi, mg/kg</th>
                        <th>Vàng O</th>
                        <th>Dư lượng BVTV</th>
                        <th>Chlorpyrifos</th>
                        <th>Kết quả</th>
                        <th>Đơn vị kiểm nghiệm</th>
                        <th>Thao tác</th>
                      </tr>
                    </thead>
                    <tbody>
                      <TableState
                        colSpan={10}
                        loading={list.loading}
                        error={list.error}
                        empty={list.rows.length === 0}
                        emptyText="Không có phiếu kiểm nghiệm"
                        variant="labFlask"
                        onRetry={() => void list.refresh()}
                      />
                      {list.rows.map((t) => {
                        const resBadge = badgeOf(LAB_RESULT, t.result);
                        const chlorAbsent = t.chlorpyrifosMgKg === null || t.chlorpyrifosMgKg === undefined || Number(t.chlorpyrifosMgKg) === 0;
                        return (
                          <tr key={t.id}>
                            <td style={{ fontFamily: "var(--font-num-stack)", fontVariantNumeric: "tabular-nums", fontSize: 12.5, color: "#256b45", fontWeight: 600 }}>{t.code}</td>
                            <td style={{ fontSize: 12.5 }}>
                              <strong>{t.householdName}</strong> - <span style={{ fontFamily: "var(--font-num-stack)", fontVariantNumeric: "tabular-nums" }}>{t.plotCode}</span>
                            </td>
                            <td style={{ color: "var(--text-secondary)", whiteSpace: "nowrap" }}>{formatDate(t.sampledOn)}</td>
                            <td
                              style={{
                                textAlign: "center",
                                color: Number(t.cdMgKg) > 0.05 ? "#c0392b" : "#256b45",
                                fontWeight: 600,
                              }}
                            >
                              {formatVn(t.cdMgKg, 3)}
                            </td>
                            <td style={{ textAlign: "center" }}>
                              <span className={`badge ${!t.yellowOPositive ? "badge-green" : "badge-red"}`}>
                                {t.yellowOPositive ? "Dương tính" : "Âm tính"}
                              </span>
                            </td>
                            <td
                              style={{
                                textAlign: "center",
                                color: Number(t.residueMgKg) > 0.1 ? "#c0392b" : "var(--text-primary)",
                                fontWeight: 500,
                              }}
                            >
                              {formatVn(t.residueMgKg, 3)}
                            </td>
                            <td style={{ textAlign: "center" }}>
                              <span className={`badge ${chlorAbsent ? "badge-green" : "badge-red"}`}>
                                {chlorAbsent ? "Không có" : `${formatVn(t.chlorpyrifosMgKg, 3)}`}
                              </span>
                            </td>
                            <td>
                              <span className={`badge ${resBadge.badge}`}>{resBadge.label}</span>
                            </td>
                            <td style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                              <div>{t.lab}</div>
                              {t.labAccreditationCode && (
                                <div
                                  style={{
                                    fontSize: 10.5,
                                    color: "#166534",
                                    fontFamily: "var(--font-num-stack)",
                                    fontVariantNumeric: "tabular-nums",
                                    marginTop: 2,
                                  }}
                                >
                                  {t.labAccreditationCode}
                                </div>
                              )}
                            </td>
                            <td>
                              <div className="table-actions">
                                <button
                                  type="button"
                                  className="btn btn-outline btn-sm"
                                  aria-label="Xem phiếu kiểm nghiệm"
                                  title="Xem phiếu"
                                  onClick={() => {
                                    setSelectedViewMode("both");
                                    setSelectedTest(t);
                                  }}
                                >
                                  <EyeIcon size={14} aria-hidden="true" />
                                  <span>Xem phiếu</span>
                                </button>
                                {isSafeMediaUrl(t.scanUrl) && (
                                  <button
                                    type="button"
                                    className="btn btn-outline btn-sm"
                                    aria-label="Bản PDF gốc"
                                    title="Bản PDF gốc"
                                    onClick={() => {
                                      setSelectedViewMode("original");
                                      setSelectedTest(t);
                                    }}
                                  >
                                    <PdfIcon size={14} aria-hidden="true" />
                                    <span>Bản PDF gốc</span>
                                  </button>
                                )}
                                {canUpdate && (
                                  <button
                                    type="button"
                                    className="btn btn-outline btn-sm"
                                    aria-label="Sửa phiếu kiểm nghiệm"
                                    title="Sửa"
                                    onClick={() => setEditing(t)}
                                  >
                                    <EditIcon size={14} aria-hidden="true" />
                                    <span>Sửa</span>
                                  </button>
                                )}
                                {canDelete && (
                                  <button
                                    type="button"
                                    className="btn btn-danger btn-sm"
                                    aria-label="Xóa phiếu kiểm nghiệm"
                                    title="Xóa"
                                    onClick={() => setDeleting(t)}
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
                  <Pagination page={page} pageSize={PAGE_SIZE} total={list.total} unit="mẫu" onChange={setPage} />
                </div>
              </div>
            </>
          )}
        </>
      )}

      {activeTab === "schedule" && canReadSchedule && (
        <>
          <SearchFilterBar
            value={schedSearch}
            onChange={(next) => {
              setSchedSearch(next);
              setSchedPage(1);
            }}
            placeholder="Tìm tiêu đề lịch, cán bộ…"
            filterModalTitle="Lọc lịch kiểm tra"
            filters={[
              {
                id: "kind",
                label: "Hình thức",
                value: schedKind,
                allLabel: "Mọi hình thức",
                options: SCHEDULE_KIND_OPTIONS,
                onChange: (next) => {
                  setSchedKind(next);
                  setSchedPage(1);
                },
              },
            ]}
            createAction={
              canCreateSchedule ? (
                <button type="button" className="btn btn-primary" onClick={() => setEditingSchedule("new")}>
                  <AddIcon size={15} aria-hidden="true" />
                  <span>Lên lịch</span>
                </button>
              ) : undefined
            }
          />

          <BlockState
            loading={schedules.loading}
            error={schedules.error}
            empty={schedules.rows.length === 0}
            emptyText="Chưa có lịch kiểm tra"
            variant="schedule"
            onRetry={() => void schedules.refresh()}
          />

          {schedules.rows.length > 0 && (
            <>
              <div className="schedule-grid">
                {schedules.rows.map((s) => {
                  const kindBadge = badgeOf(SCHEDULE_KIND, s.kind);
                  return (
                    <div key={s.id} className="schedule-card">
                      <div className="schedule-card-body">
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
                          <div className="schedule-card-date" style={{ marginBottom: 0 }}>
                            {formatDate(s.scheduledOn)}
                          </div>
                          <span className={`badge ${kindBadge.badge}`}>{kindBadge.label}</span>
                        </div>
                        <div className="schedule-card-title">{s.title}</div>
                        <div className="schedule-card-meta">
                          Cán bộ: <strong>{s.officer}</strong>
                          <br />
                          Quy mô: <strong>{s.plotCount} thửa</strong>
                        </div>
                      </div>
                      {(canUpdateSchedule || canDeleteSchedule) && (
                        <footer className="dash-bento-footer schedule-card-footer">
                          {canUpdateSchedule && (
                            <button
                              type="button"
                              className="dash-bento-footer-btn"
                              aria-label={`Sửa lịch kiểm tra: ${s.title}`}
                              title="Sửa"
                              onClick={() => setEditingSchedule(s)}
                            >
                              <EditIcon size={14} aria-hidden="true" />
                              <span>Sửa</span>
                            </button>
                          )}
                          {canDeleteSchedule && (
                            <button
                              type="button"
                              className="dash-bento-footer-btn is-danger"
                              aria-label={`Xóa lịch kiểm tra: ${s.title}`}
                              title="Xóa"
                              onClick={() => setDeletingSchedule(s)}
                            >
                              <TrashIcon size={14} aria-hidden="true" />
                              <span>Xóa</span>
                            </button>
                          )}
                        </footer>
                      )}
                    </div>
                  );
                })}
              </div>
              <div className="admin-diary-pagination">
                <Pagination
                  page={schedPage}
                  pageSize={PAGE_SIZE}
                  total={schedules.total}
                  unit="lịch kiểm tra"
                  onChange={setSchedPage}
                />
              </div>
            </>
          )}
        </>
      )}

      {activeTab === "minutes" && canReadMinutes && (
        <>
          <SearchFilterBar
            value={minSearch}
            onChange={(next) => {
              setMinSearch(next);
              setMinPage(1);
            }}
            placeholder="Tìm số biên bản, địa điểm, cán bộ…"
            filterModalTitle="Lọc biên bản"
            filters={[
              {
                id: "result",
                label: "Kết quả",
                value: minResult,
                allLabel: "Mọi kết quả",
                options: MINUTE_RESULT_OPTIONS,
                onChange: (next) => {
                  setMinResult(next);
                  setMinPage(1);
                },
              },
            ]}
            createAction={
              canCreateMinute ? (
                <button type="button" className="btn btn-primary" onClick={() => setEditingMinute("new")}>
                  <AddIcon size={15} aria-hidden="true" />
                  <span>Tạo biên bản</span>
                </button>
              ) : undefined
            }
          />

          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Số biên bản</th>
                  <th>Ngày kiểm tra</th>
                  <th>Địa điểm</th>
                  <th>Cán bộ</th>
                  <th>Kết quả</th>
                  <th>Thao tác</th>
                </tr>
              </thead>
              <tbody>
                <TableState
                  colSpan={6}
                  loading={minutes.loading}
                  error={minutes.error}
                  empty={minutes.rows.length === 0}
                  emptyText="Chưa có biên bản"
                  variant="clipboard"
                  onRetry={() => void minutes.refresh()}
                />
                {minutes.rows.map((m) => {
                  const resBadge = badgeOf(MINUTE_RESULT, m.result);
                  return (
                    <tr key={m.id}>
                      <td style={{ fontFamily: "var(--font-num-stack)", fontVariantNumeric: "tabular-nums", fontSize: 12.5, color: "#256b45", fontWeight: 600 }}>{m.code}</td>
                      <td style={{ whiteSpace: "nowrap" }}>{formatDate(m.heldOn)}</td>
                      <td>{m.location}</td>
                      <td>{m.officer}</td>
                      <td>
                        <span className={`badge ${resBadge.badge}`}>{resBadge.label}</span>
                      </td>
                      <td className="table-actions-cell">
                        <div className="table-actions">
                          <button
                            type="button"
                            className="btn btn-outline btn-sm"
                            aria-label="Xem biên bản"
                            title="Xem"
                            onClick={() => setViewingMinute(m)}
                          >
                            <EyeIcon size={14} aria-hidden="true" />
                            <span>Xem</span>
                          </button>
                          {canUpdateMinute && (
                            <button
                              type="button"
                              className="btn btn-outline btn-sm"
                              aria-label="Sửa biên bản"
                              title="Sửa"
                              onClick={() => setEditingMinute(m)}
                            >
                              <EditIcon size={14} aria-hidden="true" />
                              <span>Sửa</span>
                            </button>
                          )}
                          {canDeleteMinute && (
                            <button
                              type="button"
                              className="btn btn-danger btn-sm"
                              aria-label="Xóa biên bản"
                              title="Xóa"
                              onClick={() => setDeletingMinute(m)}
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
            <Pagination page={minPage} pageSize={PAGE_SIZE} total={minutes.total} unit="biên bản" onChange={setMinPage} />
          </div>
        </>
      )}

      {selectedTest && (
        <LabTestCertificateModal
          test={selectedTest}
          initialViewMode={selectedViewMode}
          onClose={() => setSelectedTest(null)}
        />
      )}

      {editing && (
        <LabTestFormModal
          initial={editing === "new" ? null : editing}
          householdOptions={householdOptions}
          onClose={() => setEditing(null)}
          onSaved={() => void list.refresh()}
        />
      )}

      {deleting && (
        <DeleteDialog
          title="Xóa phiếu kiểm nghiệm"
          message={
            <>
              Xóa phiếu kiểm nghiệm <strong>{deleting.code}</strong> của hộ <strong>{deleting.householdName}</strong> (thửa{" "}
              <code>{deleting.plotCode}</code>)?
            </>
          }
          path={`/testing/${deleting.id}`}
          successMessage={`Đã xóa phiếu kiểm nghiệm ${deleting.code}.`}
          onClose={() => setDeleting(null)}
          onDeleted={() => void list.refresh()}
        />
      )}

      {editingSchedule && (
        <ScheduleFormModal
          initial={editingSchedule === "new" ? null : editingSchedule}
          onClose={() => setEditingSchedule(null)}
          onSaved={() => void schedules.refresh()}
        />
      )}

      {deletingSchedule && (
        <DeleteDialog
          title="Xóa lịch kiểm tra"
          message={
            <>
              Xóa lịch kiểm tra <strong>{deletingSchedule.title}</strong> ({formatDate(deletingSchedule.scheduledOn)})?
            </>
          }
          path={`/schedule/${deletingSchedule.id}`}
          successMessage="Đã xóa lịch kiểm tra."
          onClose={() => setDeletingSchedule(null)}
          onDeleted={() => void schedules.refresh()}
        />
      )}

      {viewingMinute && (
        <MinuteDetailModal
          minute={viewingMinute}
          onClose={() => setViewingMinute(null)}
          onEdit={
            canUpdateMinute
              ? () => {
                setEditingMinute(viewingMinute);
              }
              : undefined
          }
        />
      )}

      {editingMinute && (
        <MinuteFormModal
          initial={editingMinute === "new" ? null : editingMinute}
          onClose={() => setEditingMinute(null)}
          onSaved={() => void minutes.refresh()}
        />
      )}

      {deletingMinute && (
        <DeleteDialog
          title="Xóa biên bản"
          message={
            <>
              Xóa biên bản <strong>{deletingMinute.code}</strong> ({deletingMinute.location})?
            </>
          }
          path={`/minutes/${deletingMinute.id}`}
          successMessage={`Đã xóa biên bản ${deletingMinute.code}.`}
          onClose={() => setDeletingMinute(null)}
          onDeleted={() => void minutes.refresh()}
        />
      )}
    </>
  );
}
