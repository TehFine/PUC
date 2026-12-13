"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useAuth } from "@/components/auth/AuthProvider";
import InsightLineChart, {
  type InsightPoint,
  type InsightRangeKey,
  type InsightRangeOption,
} from "@/components/ui/charts/InsightLineChart";
import { SkeletonCards, SkeletonStats } from "@/components/ui/Skeleton";
import { refreshMountedApiQueries, revalidateMountedApiQueries, useApi } from "@/hooks/use-api";
import BlockState from "@/components/admin/shared/BlockState";
import {
  onCountsChanged,
  requestAdminNavigate,
  requestApprovalTab,
  requestTestingTab,
} from "@/components/admin/shared/counts-events";
import { formatVn, percent } from "@/components/admin/shared/form-utils";
import { badgeOf, SCHEDULE_KIND } from "@/components/admin/shared/labels";
import { getServerCalibratedDate } from "@/lib/api-client";
import { formatDate } from "@/utils/format";
import { getZoneColor } from "@/components/zones/zone-data";
import type { DashboardSummary } from "@/types/dashboard";
import type { HouseholdStatus } from "@/types/households";

const ACTIVITY_RANGES: readonly InsightRangeOption[] = [
  { key: "1D", label: "1 ngày" },
  { key: "1W", label: "1 tuần" },
  { key: "1M", label: "1 tháng" },
  { key: "3M", label: "3 tháng" },
  { key: "6M", label: "6 tháng" },
  { key: "1Y", label: "1 năm" },
];

const RANGE_DAY_COUNTS: Record<Exclude<InsightRangeKey, "1D">, number> = {
  "1W": 7,
  "1M": 30,
  "3M": 90,
  "6M": 180,
  "1Y": 365,
};

function readStatusCounts(
  raw: DashboardSummary["householdStatus"],
  fallbackQualified: number,
): Record<HouseholdStatus, number> {
  const counts: Record<HouseholdStatus, number> = {
    qualified: 0,
    improve: 0,
    pending: 0,
    violation: 0,
  };
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (item && item.status in counts) counts[item.status] = Number(item.count) || 0;
    }
  } else if (raw && typeof raw === "object") {
    for (const key of Object.keys(counts) as HouseholdStatus[]) {
      counts[key] = Number(raw[key]) || 0;
    }
  } else {
    counts.qualified = fallbackQualified;
  }
  return counts;
}

function buildFallbackDays(days: number): InsightPoint[] {
  const out: InsightPoint[] = [];
  const calibrated = getServerCalibratedDate();
  const fmt = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Ho_Chi_Minh",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
  for (let offset = days - 1; offset >= 0; offset--) {
    const d = new Date(calibrated.getTime() - offset * 86_400_000);
    const parts = fmt.formatToParts(d);
    const dd = parts.find((p) => p.type === "day")?.value ?? "01";
    const mm = parts.find((p) => p.type === "month")?.value ?? "01";
    const yyyy = parts.find((p) => p.type === "year")?.value ?? "2026";
    out.push({ label: `${dd}/${mm}`, dateIso: `${yyyy}-${mm}-${dd}`, value: 0 });
  }
  return out;
}

function buildFallbackHours(): InsightPoint[] {
  const calibrated = getServerCalibratedDate();
  const fmt = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Ho_Chi_Minh",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const parts = fmt.formatToParts(calibrated);
  const dd = parts.find((p) => p.type === "day")?.value ?? "01";
  const mm = parts.find((p) => p.type === "month")?.value ?? "01";
  const yyyy = parts.find((p) => p.type === "year")?.value ?? "2026";
  const curHour = Number(parts.find((p) => p.type === "hour")?.value ?? "12") || 12;
  const curMin = Number(parts.find((p) => p.type === "minute")?.value ?? "0") || 0;
  const curSlot = Math.min(95, Math.max(0, curHour * 4 + Math.floor(curMin / 15)));
  const dateIso = `${yyyy}-${mm}-${dd}`;
  const out: InsightPoint[] = [];
  for (let slot = 0; slot < 96; slot++) {
    const hr = Math.floor(slot / 4);
    const min = (slot % 4) * 15;
    out.push({
      label: `${String(hr).padStart(2, "0")}:${String(min).padStart(2, "0")}`,
      dateIso,
      slot,
      hour: hr,
      isFuture: slot > curSlot,
      value: 0,
      householdCount: 0,
    });
  }
  return out;
}

/** Nội suy số học êm ái (320ms) khi dữ liệu trực tiếp thay đổi, không gây giật bố cục. */
function useSmoothNumber(target: number, decimals = 0): number {
  const [display, setDisplay] = useState(target);
  const currentRef = useRef(target);
  const rafRef = useRef(0);

  useEffect(() => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    const from = currentRef.current;
    const eps = Math.pow(10, -(decimals + 2));
    const skipAnim =
      Math.abs(target - from) < eps ||
      typeof window === "undefined" ||
      (typeof window.matchMedia === "function" &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches);

    if (skipAnim && currentRef.current === target) {
      return;
    }

    const startAt = performance.now();
    const duration = 320;
    const factor = Math.pow(10, decimals);

    const tick = (now: number) => {
      if (skipAnim) {
        rafRef.current = 0;
        currentRef.current = target;
        setDisplay(target);
        return;
      }
      const p = Math.min(Math.max((now - startAt) / duration, 0), 1);
      const eased = 1 - Math.pow(1 - p, 3);
      const raw = from + (target - from) * eased;
      const rounded = decimals > 0 ? Math.round(raw * factor) / factor : Math.round(raw);
      currentRef.current = raw;
      setDisplay(rounded);
      if (p < 1) {
        rafRef.current = requestAnimationFrame(tick);
      } else {
        rafRef.current = 0;
        currentRef.current = target;
        setDisplay(target);
      }
    };

    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = 0;
      }
    };
  }, [target, decimals]);

  return display;
}

export default function Dashboard() {
  const { can } = useAuth();
  const canViewActivityChart = can("journal", "read") || can("spray", "read");
  const canReadHouseholds = can("households", "read");
  const canReadPlots = can("plots", "read");
  const canReadHarvest = can("harvest", "read");
  const canReadTesting = can("testing", "read");
  const canReadViolations = can("violations", "read");
  const canReadSchedule = can("schedule", "read");
  const canReadApprovals = can("approvals", "read");
  const canReadRegistrations = can("registrations", "read");
  const canReadTraceRequests = can("trace-requests", "read");
  const canReadTraining = can("training", "read");
  const canViewHarvestCard = canReadHarvest || canReadTesting;
  const canViewScheduleCard = canReadSchedule || canReadApprovals || canReadRegistrations;

  const [rangeKey, setRangeKey] = useState<InsightRangeKey>("1M");
  const { data: summary, loading, error, refresh } = useApi<DashboardSummary>("/dashboard/summary");

  // Đồng bộ tức thì khi có sự kiện thay đổi số đếm quản trị (ngoài luồng SSE data-sync tự động)
  useEffect(() => onCountsChanged(() => refreshMountedApiQueries("/dashboard")), []);

  // Nhịp đối chiếu nền êm ái (20 giây khi tab đang mở, giữ ETag 304 0-byte nếu không đổi)
  // đảm bảo cập nhật cả khung 15 phút hiện tại (1 ngày) lẫn khi CSDL được ghi trực tiếp từ bên ngoài.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const interval = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        revalidateMountedApiQueries("/dashboard");
      }
    }, 20_000);
    return () => window.clearInterval(interval);
  }, []);

  const counts = summary?.counts ?? {};
  const totalAreaHa = counts.areaHa ?? 0;
  const qualifiedHouseholds = counts.qualifiedHouseholds ?? 0;
  const openViolations = counts.openViolations ?? 0;
  const harvestTons = counts.harvestTons ?? summary?.harvest?.tons ?? 0;
  const harvestLots = summary?.harvest?.lots ?? 0;
  const labTotal = counts.labTests ?? summary?.labTests?.total ?? 0;
  const labPassed = counts.labTestsPassed ?? summary?.labTests?.pass ?? 0;
  const labFailed = summary?.labTests?.fail ?? Math.max(0, labTotal - labPassed);
  const pendingApprovals = counts.pendingApprovals ?? 0;
  const pendingRegistrations =
    counts.pendingRegistrations ?? (counts.pendingSignups ?? 0) + (counts.pendingPasswordResets ?? 0);
  const pendingTraceRequests = counts.pendingTraceRequests ?? 0;
  const journalLast30Days = counts.journalLast30Days ?? 0;
  const trainingCourses = counts.trainingCourses ?? 0;

  const statusCounts = useMemo(
    () => readStatusCounts(summary?.householdStatus, qualifiedHouseholds),
    [summary?.householdStatus, qualifiedHouseholds],
  );
  const statusTotal =
    statusCounts.qualified + statusCounts.improve + statusCounts.pending + statusCounts.violation;
  const registeredHouseholds = counts.registeredHouseholds ?? statusTotal;

  const qualifiedPct =
    registeredHouseholds > 0 ? Math.round(percent(qualifiedHouseholds, registeredHouseholds)) : 0;
  const labPassPct = labTotal > 0 ? Math.round(percent(labPassed, labTotal)) : null;

  const smoothAreaHa = useSmoothNumber(totalAreaHa, 2);
  const smoothQualifiedPct = useSmoothNumber(qualifiedPct, 0);
  const smoothHarvestTons = useSmoothNumber(harvestTons, 1);

  const activeRangeLabel = useMemo(
    () => ACTIVITY_RANGES.find((r) => r.key === rangeKey)?.label ?? "1 tháng",
    [rangeKey],
  );

  const activitySeries = useMemo<InsightPoint[]>(() => {
    if (rangeKey === "1D") {
      const hourly = summary?.hourlyActivity;
      if (hourly && hourly.length >= 2) {
        return hourly.map((item) => ({
          label: item.label,
          dateIso: item.date,
          slot: typeof item.slot === "number" ? item.slot : undefined,
          hour: Number(item.hour),
          isFuture: Boolean(item.isFuture),
          value: Number(item.count) || 0,
          journalCount: Number(item.journalCount ?? item.count) || 0,
          sprayCount: Number(item.sprayCount) || 0,
          householdCount: Number(item.householdCount) || 0,
        }));
      }
      return buildFallbackHours();
    }

    const targetDays = RANGE_DAY_COUNTS[rangeKey];
    const raw = summary?.dailyActivity;
    if (raw && raw.length >= 2) {
      const sliced = raw.length > targetDays ? raw.slice(raw.length - targetDays) : raw;
      return sliced.map((item) => ({
        label: item.label,
        dateIso: item.date,
        value: Number(item.count) || 0,
        journalCount: Number(item.journalCount ?? item.count) || 0,
        sprayCount: Number(item.sprayCount) || 0,
        householdCount: Number(item.householdCount) || 0,
      }));
    }
    return buildFallbackDays(targetDays);
  }, [summary?.dailyActivity, summary?.hourlyActivity, rangeKey]);

  const periodTotal = useMemo(
    () => activitySeries.reduce((sum, pt) => sum + (pt.isFuture ? 0 : Number(pt.value) || 0), 0),
    [activitySeries],
  );

  const periodActiveHouseholds = useMemo(() => {
    const fromBackend = summary?.activeHouseholdsByRange?.[rangeKey];
    if (typeof fromBackend === "number") return fromBackend;
    return activitySeries.reduce(
      (maxHh, pt) => Math.max(maxHh, pt.isFuture ? 0 : Number(pt.householdCount) || 0),
      0,
    );
  }, [summary?.activeHouseholdsByRange, rangeKey, activitySeries]);

  const smoothPeriodTotal = useSmoothNumber(periodTotal, 0);
  const smoothPeriodHouseholds = useSmoothNumber(periodActiveHouseholds, 0);

  const zoneScaleRows = useMemo(() => {
    const list = [...(summary?.villages ?? [])];
    list.sort((a, b) => {
      const areaDiff = (Number(b.areaHa) || 0) - (Number(a.areaHa) || 0);
      if (Math.abs(areaDiff) > 0.001) return areaDiff;
      const plotDiff = (Number(b.plots) || 0) - (Number(a.plots) || 0);
      if (plotDiff !== 0) return plotDiff;
      return (Number(b.households) || 0) - (Number(a.households) || 0);
    });
    return list.map((v) => {
      const plots = Number(v.plots ?? 0);
      const households = Number(v.households ?? 0);
      const areaHa = Number(v.areaHa ?? 0);
      const cleanName = String(v.name ?? "").replace(/\s*[—–]\s*/g, ", ").trim();
      const zoneCode = v.zoneCode?.trim() || "";
      const metricValue =
        areaHa > 0 ? formatVn(areaHa, 2) : plots > 0 ? formatVn(plots) : formatVn(households);
      const metricUnit = areaHa > 0 ? "HA" : plots > 0 ? "THỬA" : "HỘ";
      return {
        id: v.id,
        cleanName,
        zoneCode,
        plots,
        metricValue,
        metricUnit,
      };
    });
  }, [summary?.villages]);

  const totalPlots = useMemo(() => {
    if (typeof counts.plots === "number") return counts.plots;
    return zoneScaleRows.reduce((sum, z) => sum + z.plots, 0);
  }, [counts.plots, zoneScaleRows]);

  const upcomingSchedule = summary?.upcomingSchedule ?? [];
  const upcomingScheduleCount = counts.upcomingScheduleCount ?? upcomingSchedule.length;

  return (
    <>
      {error && !summary && (
        <BlockState loading={loading} error={error} empty={false} onRetry={() => void refresh()} />
      )}

      {loading && !summary ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <SkeletonStats count={3} label="Đang tải số liệu tổng quan…" />
          <SkeletonCards count={2} showSpinner={false} />
        </div>
      ) : (
        <div className="dash-bento">
          {/* BIỂU ĐỒ XU HƯỚNG HOẠT ĐỘNG CANH TÁC & PHUN THUỐC THỜI GIAN THỰC */}
          {canViewActivityChart && (
            <section className="dash-bento-card dash-insight-card">
              <div className="dash-insight-body">
                <InsightLineChart
                  data={activitySeries}
                  rangeKey={rangeKey}
                  ranges={ACTIVITY_RANGES}
                  onRangeChange={setRangeKey}
                  periodHouseholds={smoothPeriodHouseholds}
                  registeredHouseholds={registeredHouseholds}
                  periodDeclarations={smoothPeriodTotal}
                  ariaLabel={`Biểu đồ số hộ khai báo và số lượng lượt khai báo trong ${activeRangeLabel}`}
                />
              </div>
            </section>
          )}

          {/* CÁC THẺ CHỈ SỐ THEO BỐ CỤC LƯỚI 2 CỘT ĐỒNG BỘ MÀU SẮC */}
          {(() => {
            type MetricTone = "is-gold" | "is-blue" | "is-crimson" | "is-green" | "is-cyan";
            interface MetricCell {
              key: string;
              label: string;
              value: string;
              unit: string;
              tone: MetricTone;
              customColor?: string;
            }

            const renderMetricGrid = (cells: MetricCell[], ariaLabel: string) => (
              <div className="dash-fit-grid" aria-label={ariaLabel}>
                {cells.map((cell) => (
                  <div key={cell.key} className="dash-fit-cell">
                    <span className="dash-fit-label" title={cell.label}>
                      {cell.label}
                    </span>
                    <div
                      className={`dash-fit-metric ${cell.tone}`}
                      style={cell.customColor ? { color: cell.customColor } : undefined}
                    >
                      <strong className="dash-fit-val">{cell.value}</strong>
                      <span
                        className={`dash-fit-unit${cell.unit === "%" ? " is-tight" : ""}`}
                      >
                        {cell.unit}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            );

            const zoneTones: readonly MetricTone[] = [
              "is-blue",
              "is-blue",
              "is-cyan",
              "is-green",
              "is-green",
            ];

            const scaleCells: MetricCell[] = [
              {
                key: "total-area",
                label: "Tổng diện tích",
                value: formatVn(smoothAreaHa, 2),
                unit: "HA",
                tone: "is-gold",
              },
            ];

            if (zoneScaleRows.length === 0) {
              scaleCells.push(
                {
                  key: "total-plots",
                  label: "Tổng số thửa",
                  value: formatVn(totalPlots),
                  unit: "THỬA",
                  tone: "is-blue",
                },
                {
                  key: "total-hh",
                  label: "Hộ canh tác",
                  value: formatVn(registeredHouseholds),
                  unit: "HỘ",
                  tone: "is-green",
                },
                {
                  key: "zone-count",
                  label: "Mã vùng trồng",
                  value: "0",
                  unit: "MÃ",
                  tone: "is-cyan",
                },
              );
            } else {
              if ((1 + zoneScaleRows.length) % 2 !== 0) {
                scaleCells.push({
                  key: "total-plots",
                  label: "Tổng số thửa",
                  value: formatVn(totalPlots),
                  unit: "THỬA",
                  tone: "is-cyan",
                });
              }
              if (zoneScaleRows.length === 1) {
                scaleCells.push(
                  {
                    key: "total-plots",
                    label: "Tổng số thửa",
                    value: formatVn(totalPlots),
                    unit: "THỬA",
                    tone: "is-blue",
                  },
                  {
                    key: "total-hh",
                    label: "Hộ canh tác",
                    value: formatVn(registeredHouseholds),
                    unit: "HỘ",
                    tone: "is-cyan",
                  },
                );
              }
              zoneScaleRows.forEach((v, idx) => {
                scaleCells.push({
                  key: `zone-${v.id}`,
                  label: v.cleanName,
                  value: v.metricValue,
                  unit: v.metricUnit,
                  tone: zoneTones[idx % zoneTones.length],
                  customColor: v.zoneCode ? getZoneColor(v.zoneCode).dot : undefined,
                });
              });
            }

            const standardRateTone: MetricTone =
              registeredHouseholds === 0
                ? "is-cyan"
                : qualifiedPct >= 75
                  ? "is-green"
                  : qualifiedPct >= 50
                    ? "is-gold"
                    : "is-crimson";

            const standardCells: MetricCell[] = [
              {
                key: "qual-pct",
                label: "Tỷ lệ đạt chuẩn",
                value: String(smoothQualifiedPct),
                unit: "%",
                tone: standardRateTone,
              },
              {
                key: "reg-hh",
                label: "Tổng hộ đăng ký",
                value: formatVn(registeredHouseholds),
                unit: "HỘ",
                tone: "is-blue",
              },
              {
                key: "qual-hh",
                label: "Hộ đủ chuẩn",
                value: formatVn(statusCounts.qualified),
                unit: "HỘ",
                tone: "is-green",
              },
              {
                key: "pend-hh",
                label: "Chờ thẩm định",
                value: formatVn(statusCounts.pending),
                unit: "HỘ",
                tone: "is-cyan",
              },
              {
                key: "imp-hh",
                label: "Đang khắc phục",
                value: formatVn(statusCounts.improve),
                unit: "HỘ",
                tone: "is-gold",
              },
              {
                key: "vio-hh",
                label: "Đang vi phạm",
                value: formatVn(statusCounts.violation),
                unit: "HỘ",
                tone: "is-crimson",
              },
            ];

            const harvestCells: MetricCell[] = [];
            if (canReadHarvest) {
              harvestCells.push(
                {
                  key: "harv-tons",
                  label: "Sản lượng thu hoạch",
                  value: formatVn(smoothHarvestTons, 1),
                  unit: "TẤN",
                  tone: "is-gold",
                },
                {
                  key: "harv-lots",
                  label: "Lô thu hoạch",
                  value: formatVn(harvestLots),
                  unit: "LÔ",
                  tone: "is-blue",
                },
              );
            }
            if (canReadTesting) {
              harvestCells.push(
                {
                  key: "lab-total",
                  label: "Phiếu kiểm nghiệm",
                  value: formatVn(labTotal),
                  unit: "PHIẾU",
                  tone: "is-cyan",
                },
                {
                  key: "lab-pass",
                  label: "Mẫu đạt chuẩn MRL",
                  value: labPassPct !== null ? String(labPassPct) : "0",
                  unit: labPassPct !== null ? "%" : "PHIẾU",
                  tone: labPassPct !== null && labPassPct < 75 ? "is-gold" : "is-green",
                },
                {
                  key: "lab-fail",
                  label: "Mẫu vượt ngưỡng",
                  value: formatVn(labFailed),
                  unit: "PHIẾU",
                  tone: "is-crimson",
                },
              );
            }
            if (canReadViolations) {
              harvestCells.push({
                key: "open-vio",
                label: "Vi phạm đang mở",
                value: formatVn(openViolations),
                unit: "VỤ",
                tone: "is-crimson",
              });
            }

            const scheduleCells: MetricCell[] = [];
            if (canReadSchedule) {
              scheduleCells.push({
                key: "sched-upcoming",
                label: "Đợt kiểm tra sắp tới",
                value: formatVn(upcomingScheduleCount),
                unit: "ĐỢT",
                tone: "is-blue",
              });
            }
            if (canReadPlots || canReadHouseholds) {
              scheduleCells.push({
                key: "sched-plots",
                label: "Tổng thửa giám sát",
                value: formatVn(totalPlots),
                unit: "THỬA",
                tone: "is-cyan",
              });
            }
            if (canReadApprovals) {
              scheduleCells.push({
                key: "pend-appr",
                label: "Hồ sơ chờ duyệt",
                value: formatVn(pendingApprovals),
                unit: "HỒ SƠ",
                tone: "is-gold",
              });
            }
            if (canReadRegistrations) {
              scheduleCells.push({
                key: "pend-reg",
                label: "Tài khoản chờ duyệt",
                value: formatVn(pendingRegistrations),
                unit: "ĐƠN",
                tone: "is-gold",
              });
            }
            if (canViewActivityChart) {
              scheduleCells.push({
                key: "journal-30d",
                label: "Khai báo 30 ngày",
                value: formatVn(journalLast30Days),
                unit: "LƯỢT",
                tone: "is-green",
              });
            }
            if (canReadTraceRequests) {
              scheduleCells.push({
                key: "trace-req",
                label: "Thanh tra truy xuất",
                value: formatVn(pendingTraceRequests),
                unit: "ĐƠN",
                tone: "is-crimson",
              });
            } else if (canReadTraining) {
              scheduleCells.push({
                key: "training-cnt",
                label: "Chuyên đề tập huấn",
                value: formatVn(trainingCourses),
                unit: "KHÓA",
                tone: "is-green",
              });
            } else if (canReadViolations && !canViewHarvestCard) {
              scheduleCells.push({
                key: "sched-vio",
                label: "Vi phạm cần hậu kiểm",
                value: formatVn(openViolations),
                unit: "VỤ",
                tone: "is-crimson",
              });
            }

            const scaleCard = canReadHouseholds ? (
              <article key="scale" className="dash-bento-card">
                <div className="dash-bento-body">
                  <header className="dash-bento-head">
                    <h2 className="dash-bento-title">Quy mô vùng trồng</h2>
                  </header>
                  {renderMetricGrid(scaleCells, "Thống kê quy mô vùng trồng")}
                </div>

                {canReadPlots && (
                  <footer className="dash-bento-footer">
                    <button
                      type="button"
                      className="dash-bento-footer-btn"
                      onClick={() => requestAdminNavigate("zones")}
                    >
                      Bản đồ vùng trồng
                    </button>
                  </footer>
                )}
              </article>
            ) : null;

            const exportStandardCard = canReadHouseholds ? (
              <article key="standard" className="dash-bento-card">
                <div className="dash-bento-body">
                  <header className="dash-bento-head">
                    <h2 className="dash-bento-title">Chuẩn xuất khẩu</h2>
                  </header>
                  {renderMetricGrid(standardCells, "Phân bổ trạng thái nông hộ đạt chuẩn xuất khẩu")}
                </div>

                <footer className="dash-bento-footer">
                  <button
                    type="button"
                    className="dash-bento-footer-btn"
                    onClick={() => requestAdminNavigate("households")}
                  >
                    Danh sách nông hộ
                  </button>
                </footer>
              </article>
            ) : null;

            const harvestCard = (fullSpan: boolean) =>
              canViewHarvestCard ? (
                <article
                  key="harvest"
                  className="dash-bento-card"
                  style={fullSpan ? { gridColumn: "1 / -1" } : undefined}
                >
                  <div className="dash-bento-body">
                    <header className="dash-bento-head">
                      <h2 className="dash-bento-title">
                        {canReadHarvest && canReadTesting
                          ? "Sản lượng và kiểm nghiệm"
                          : canReadHarvest
                            ? "Sản lượng thu hoạch"
                            : "Kiểm nghiệm an toàn"}
                      </h2>
                    </header>
                    {renderMetricGrid(harvestCells, "Thống kê sản lượng thu hoạch và kiểm nghiệm")}
                  </div>

                  <footer className="dash-bento-footer">
                    {canReadTesting && (
                      <button
                        type="button"
                        className="dash-bento-footer-btn"
                        onClick={() => requestTestingTab("tests")}
                      >
                        Kiểm nghiệm
                      </button>
                    )}
                    {canReadHarvest && (
                      <button
                        type="button"
                        className="dash-bento-footer-btn is-primary"
                        onClick={() => requestAdminNavigate("harvest")}
                      >
                        Lô hàng
                      </button>
                    )}
                  </footer>
                </article>
              ) : null;

            const scheduleCard = (fullSpan: boolean) =>
              canViewScheduleCard ? (
                <article
                  key="schedule"
                  className="dash-bento-card"
                  style={fullSpan ? { gridColumn: "1 / -1" } : undefined}
                >
                  <div className="dash-bento-body">
                    <header className="dash-bento-head">
                      <h2 className="dash-bento-title">Lịch kiểm tra thực địa</h2>
                    </header>

                    {renderMetricGrid(scheduleCells, "Thống kê kiểm tra thực địa và xét duyệt")}

                    {canReadSchedule && upcomingSchedule.length > 0 && (
                      <div className="dash-bento-schedule-list">
                        {upcomingSchedule.slice(0, 3).map((s) => {
                          const kind = badgeOf(SCHEDULE_KIND, s.kind);
                          return (
                            <div key={s.id} className="dash-bento-schedule-row">
                              <div className="dash-bento-schedule-main">
                                <strong>{s.title}</strong>
                                <span>
                                  {s.officer ? `${s.officer}, ` : ""}
                                  {s.plotCount ? `${formatVn(s.plotCount)} thửa` : kind.label}
                                </span>
                              </div>
                              <span className="dash-bento-schedule-date">{formatDate(s.scheduledOn)}</span>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  <footer className="dash-bento-footer">
                    {canReadApprovals && (
                      <button
                        type="button"
                        className="dash-bento-footer-btn"
                        onClick={() => requestApprovalTab("pending")}
                      >
                        Hồ sơ duyệt
                      </button>
                    )}
                    {canReadSchedule && (
                      <button
                        type="button"
                        className="dash-bento-footer-btn is-primary"
                        onClick={() => requestTestingTab("schedule")}
                      >
                        {canReadApprovals ? "Lịch kiểm tra" : "Xem lịch kiểm tra"}
                      </button>
                    )}
                  </footer>
                </article>
              ) : null;

            const topRowCards = [scaleCard, exportStandardCard].filter(Boolean);
            const bottomRowCount = (canViewHarvestCard ? 1 : 0) + (canViewScheduleCard ? 1 : 0);
            const totalVisible = topRowCards.length + bottomRowCount;

            if (totalVisible === 3) {
              const allThree = [
                ...topRowCards,
                harvestCard(false),
                scheduleCard(false),
              ].filter(Boolean);
              return <div className="dash-bento-top">{allThree}</div>;
            }

            if (totalVisible <= 2) {
              const single = totalVisible === 1;
              const compactCards = [
                ...topRowCards,
                harvestCard(single),
                scheduleCard(single),
              ].filter(Boolean);
              return compactCards.length > 0 ? (
                <div className="dash-bento-bottom">{compactCards}</div>
              ) : null;
            }

            if (topRowCards.length === 2 && bottomRowCount === 2) {
              return (
                <>
                  <div className="dash-bento-bottom">{topRowCards}</div>
                  <div className="dash-bento-bottom">
                    {harvestCard(false)}
                    {scheduleCard(false)}
                  </div>
                </>
              );
            }

            const bottomSingle = bottomRowCount === 1;
            return (
              <>
                {topRowCards.length > 0 && <div className="dash-bento-top">{topRowCards}</div>}
                {bottomRowCount > 0 && (
                  <div className="dash-bento-bottom">
                    {harvestCard(bottomSingle)}
                    {scheduleCard(bottomSingle)}
                  </div>
                )}
              </>
            );
          })()}
        </div>
      )}
    </>
  );
}
