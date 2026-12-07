"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useAuth } from "@/components/auth/AuthProvider";
import InsightLineChart, {
  type InsightPoint,
  type InsightRangeKey,
  type InsightRangeOption,
} from "@/components/ui/charts/InsightLineChart";
import { ContextualEmptyBox } from "@/components/ui/EmptyStateArt";
import { SkeletonCards, SkeletonStats } from "@/components/ui/Skeleton";
import { refreshMountedApiQueries, revalidateMountedApiQueries, useApi } from "@/hooks/use-api";
import BlockState from "@/components/admin/shared/BlockState";
import {
  onCountsChanged,
  requestAdminNavigate,
  requestApprovalTab,
} from "@/components/admin/shared/counts-events";
import { formatVn, percent } from "@/components/admin/shared/form-utils";
import { badgeOf, SCHEDULE_KIND } from "@/components/admin/shared/labels";
import { getServerCalibratedDate } from "@/lib/api-client";
import { formatDate } from "@/utils/format";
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
  const canViewHarvestCard = canReadHarvest || canReadTesting;

  const [rangeKey, setRangeKey] = useState<InsightRangeKey>("6M");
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
    () => ACTIVITY_RANGES.find((r) => r.key === rangeKey)?.label ?? "6 tháng",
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
  const todayCount = useMemo(() => {
    const rawDaily = summary?.dailyActivity;
    if (rawDaily && rawDaily.length > 0) {
      return Number(rawDaily[rawDaily.length - 1]?.count) || 0;
    }
    return rangeKey === "1D" ? periodTotal : 0;
  }, [summary?.dailyActivity, rangeKey, periodTotal]);

  const periodActiveHouseholds = useMemo(() => {
    const fromBackend = summary?.activeHouseholdsByRange?.[rangeKey];
    if (typeof fromBackend === "number") return fromBackend;
    return activitySeries.reduce(
      (maxHh, pt) => Math.max(maxHh, pt.isFuture ? 0 : Number(pt.householdCount) || 0),
      0,
    );
  }, [summary?.activeHouseholdsByRange, rangeKey, activitySeries]);

  const smoothPeriodTotal = useSmoothNumber(periodTotal, 0);
  const smoothTodayCount = useSmoothNumber(todayCount, 0);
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
      const primaryMetric =
        areaHa > 0
          ? `${formatVn(areaHa, 2)} ha`
          : plots > 0
            ? `${formatVn(plots)} thửa`
            : `${formatVn(households)} hộ`;
      const secondaryMetric =
        areaHa > 0 && (households > 0 || plots > 0)
          ? `${formatVn(households)} hộ, ${formatVn(plots)} thửa`
          : areaHa <= 0 && households > 0 && plots > 0
            ? `${formatVn(households)} hộ`
            : "";
      return {
        id: v.id,
        cleanName,
        zoneCode,
        primaryMetric,
        secondaryMetric,
      };
    });
  }, [summary?.villages]);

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
                <header className="dash-insight-head">
                  <div className="dash-insight-heading-group">
                    <h2 className="dash-insight-title">Số hộ khai báo</h2>
                    <div className="dash-insight-hh-hero" aria-live="polite">
                      <strong className="dash-insight-hh-num">
                        {registeredHouseholds > 0
                          ? `${formatVn(smoothPeriodHouseholds)}/${formatVn(registeredHouseholds)}`
                          : formatVn(smoothPeriodHouseholds)}
                      </strong>
                      <span className="dash-insight-hh-unit">HỘ</span>
                    </div>
                  </div>
                </header>
                <InsightLineChart
                  data={activitySeries}
                  rangeKey={rangeKey}
                  ranges={ACTIVITY_RANGES}
                  onRangeChange={setRangeKey}
                  periodDeclarations={smoothPeriodTotal}
                  todayDeclarations={smoothTodayCount}
                  ariaLabel={`Biểu đồ số hộ khai báo và số lượng lượt khai báo trong ${activeRangeLabel}`}
                />
              </div>
            </section>
          )}

          {/* CÁC THẺ CHỈ SỐ THEO QUYỀN TRUY CẬP THỰC TẾ */}
          {(() => {
            const scaleCard = canReadHouseholds ? (
              <section key="scale" className="dash-bento-card">
                <div className="dash-bento-body">
                  <header className="dash-bento-head">
                    <h2 className="dash-bento-title">Quy mô vùng trồng</h2>
                  </header>

                  <div className="dash-bento-hero is-centered">
                    <div className="dash-bento-figure">
                      <span className="dash-bento-num">{formatVn(smoothAreaHa, 2)}</span>
                      <span className="dash-bento-unit">ha</span>
                    </div>
                  </div>

                  <div className="dash-bento-clean-list">
                    {zoneScaleRows.length === 0 ? (
                      <p className="dash-bento-footnote">Chưa có dữ liệu phân bổ vùng trồng.</p>
                    ) : (
                      zoneScaleRows.map((v) => (
                        <div key={v.id} className="dash-bento-clean-row dash-bento-zone-row">
                          <div className="dash-bento-zone-main">
                            <span className="dash-bento-zone-name">{v.cleanName}</span>
                            {v.zoneCode && <span className="dash-bento-zone-code">{v.zoneCode}</span>}
                          </div>
                          <div className="dash-bento-zone-stats">
                            <strong>{v.primaryMetric}</strong>
                            {v.secondaryMetric && <span>{v.secondaryMetric}</span>}
                          </div>
                        </div>
                      ))
                    )}
                  </div>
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
              </section>
            ) : null;

            const exportStandardCard = canReadHouseholds ? (
              <section key="standard" className="dash-bento-card">
                <div className="dash-bento-body">
                  <header className="dash-bento-head">
                    <h2 className="dash-bento-title">Chuẩn xuất khẩu</h2>
                    <span
                      className={`dash-bento-tag${registeredHouseholds === 0 ? "" : qualifiedPct >= 75 ? " is-ok" : " is-warn"
                        }`}
                    >
                      {formatVn(qualifiedHouseholds)}/{formatVn(registeredHouseholds)} hộ
                    </span>
                  </header>

                  <div className="dash-bento-hero is-centered">
                    <div className="dash-bento-figure">
                      <span className="dash-bento-num">{smoothQualifiedPct}</span>
                      <span className="dash-bento-unit">%</span>
                    </div>
                  </div>

                  <div className="dash-bento-clean-list" aria-label="Phân bổ trạng thái nông hộ">
                    <div className="dash-bento-clean-row">
                      <span>Đủ chuẩn</span>
                      <strong>{formatVn(statusCounts.qualified)}</strong>
                    </div>
                    <div className="dash-bento-clean-row">
                      <span>Chờ duyệt</span>
                      <strong>{formatVn(statusCounts.pending)}</strong>
                    </div>
                    <div className="dash-bento-clean-row">
                      <span>Khắc phục</span>
                      <strong>{formatVn(statusCounts.improve)}</strong>
                    </div>
                    <div className="dash-bento-clean-row">
                      <span>Vi phạm</span>
                      <strong className={statusCounts.violation > 0 ? "is-danger" : ""}>
                        {formatVn(statusCounts.violation)}
                      </strong>
                    </div>
                  </div>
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
              </section>
            ) : null;

            const harvestCard = (fullSpan: boolean) =>
              canViewHarvestCard ? (
                <section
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

                    <div className="dash-bento-hero is-centered">
                      <div className="dash-bento-figure">
                        {canReadHarvest ? (
                          <>
                            <span className="dash-bento-num">{formatVn(smoothHarvestTons, 1)}</span>
                            <span className="dash-bento-unit">tấn</span>
                          </>
                        ) : (
                          <>
                            <span className="dash-bento-num">{labPassPct ?? 0}</span>
                            <span className="dash-bento-unit">%</span>
                          </>
                        )}
                      </div>
                    </div>

                    <div className="dash-bento-clean-list">
                      {canReadHarvest && (
                        <div className="dash-bento-clean-row">
                          <span>Lô thu hoạch</span>
                          <strong>{formatVn(harvestLots)} lô</strong>
                        </div>
                      )}
                      {canReadTesting && (
                        <div className="dash-bento-clean-row">
                          <span>Tỷ lệ mẫu đạt MRL</span>
                          <strong>{labPassPct !== null ? `${labPassPct}%` : "Chưa có phiếu"}</strong>
                        </div>
                      )}
                      {canReadTesting && (
                        <div className="dash-bento-clean-row">
                          <span>Phiếu kiểm nghiệm đạt</span>
                          <strong>{labTotal > 0 ? `${formatVn(labPassed)}/${formatVn(labTotal)}` : "0"}</strong>
                        </div>
                      )}
                      {canReadViolations && (
                        <div className="dash-bento-clean-row">
                          <span>Vi phạm mở</span>
                          <strong className={openViolations > 0 ? "is-danger" : ""}>{formatVn(openViolations)}</strong>
                        </div>
                      )}
                    </div>
                  </div>

                  <footer className="dash-bento-footer">
                    {canReadTesting && (
                      <button
                        type="button"
                        className="dash-bento-footer-btn"
                        onClick={() => requestAdminNavigate("testing")}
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
                </section>
              ) : null;

            const scheduleCard = (fullSpan: boolean) =>
              canReadSchedule ? (
                <section
                  key="schedule"
                  className="dash-bento-card"
                  style={fullSpan ? { gridColumn: "1 / -1" } : undefined}
                >
                  <div className="dash-bento-body">
                    <header className="dash-bento-head">
                      <h2 className="dash-bento-title">Lịch kiểm tra thực địa</h2>
                      {canReadViolations && (
                        <span className={`dash-bento-tag ${openViolations === 0 ? "is-ok" : "is-danger"}`}>
                          {openViolations === 0 ? "Không vi phạm mở" : `${formatVn(openViolations)} vi phạm mở`}
                        </span>
                      )}
                    </header>

                    <div className="dash-bento-hero is-centered">
                      <div className="dash-bento-figure">
                        <span className="dash-bento-num">{formatVn(upcomingScheduleCount)}</span>
                        <span className="dash-bento-unit">đợt</span>
                      </div>
                    </div>

                    {upcomingSchedule.length === 0 ? (
                      <ContextualEmptyBox variant="fieldCalendar" compact className="dash-bento-empty">
                        Chưa có đợt kiểm tra thực địa mới trong danh sách sắp tới.
                      </ContextualEmptyBox>
                    ) : (
                      <div className="dash-bento-schedule-list">
                        {upcomingSchedule.slice(0, 4).map((s) => {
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
                    <button
                      type="button"
                      className="dash-bento-footer-btn"
                      onClick={() => requestApprovalTab("schedule")}
                    >
                      Xem lịch kiểm tra
                    </button>
                  </footer>
                </section>
              ) : null;

            const topRowCards = [scaleCard, exportStandardCard].filter(Boolean);
            const bottomRowCount = (canViewHarvestCard ? 1 : 0) + (canReadSchedule ? 1 : 0);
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
