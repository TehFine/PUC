"use client";

import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type RefObject,
} from "react";

export type InsightRangeKey = "1D" | "1W" | "1M" | "3M" | "6M" | "1Y";

export interface InsightRangeOption {
  key: InsightRangeKey;
  label: string;
}

export interface InsightPoint {
  label: string;
  /** Tổng số lượt khai báo (nhật ký canh tác + phun thuốc) tại mốc thời gian này — vẽ ở biểu đồ xung bên dưới */
  value: number;
  /** Số hộ nông dân tham gia khai báo tại mốc thời gian này — vẽ ở biểu đồ đường vùng bên trên */
  householdCount?: number;
  dateIso?: string;
  slot?: number;
  hour?: number;
  isFuture?: boolean;
  journalCount?: number;
  sprayCount?: number;
}

interface InsightLineChartProps {
  data: InsightPoint[];
  rangeKey: InsightRangeKey;
  ranges: readonly InsightRangeOption[];
  onRangeChange: (next: InsightRangeKey) => void;
  periodDeclarations: number;
  todayDeclarations: number;
  ariaLabel: string;
  height?: number;
}

const useIsomorphicLayoutEffect = typeof window !== "undefined" ? useLayoutEffect : useEffect;

const BAND_COUNT = 4;
const IMPULSE_TIERS = 3;
const NICE_STEPS = [
  1, 2, 3, 4, 5, 6, 8, 10, 12, 15, 20, 25, 30, 40, 50, 75, 100, 150, 200, 250, 500, 1000, 2000, 5000,
];
const MORPH_DURATION_MS = 280;

interface FinancialScale {
  yMin: number;
  yMax: number;
  step: number;
  bandLabels: number[];
}

function buildFinancialScale(values: readonly number[]): FinancialScale {
  if (values.length === 0) {
    return { yMin: 0, yMax: 4, step: 1, bandLabels: [4, 3, 2, 1] };
  }
  let minVal = Infinity;
  let maxVal = 0;
  for (const raw of values) {
    const v = Math.max(0, Number(raw) || 0);
    if (v < minVal) minVal = v;
    if (v > maxVal) maxVal = v;
  }
  if (!Number.isFinite(minVal)) minVal = 0;

  if (maxVal <= 0) {
    return { yMin: 0, yMax: 4, step: 1, bandLabels: [4, 3, 2, 1] };
  }

  let yMin = 0;
  if (minVal > 0 && maxVal - minVal >= BAND_COUNT) {
    yMin = Math.max(0, Math.floor(minVal - (maxVal - minVal) * 0.12));
  }

  const requiredSpan = Math.max((maxVal - yMin) * 1.04, BAND_COUNT);
  let chosenStep = NICE_STEPS[NICE_STEPS.length - 1];
  for (const step of NICE_STEPS) {
    if (step * BAND_COUNT >= requiredSpan) {
      chosenStep = step;
      break;
    }
  }

  const yMax = yMin + chosenStep * BAND_COUNT;
  const bandLabels: number[] = [];
  for (let b = 0; b < BAND_COUNT; b++) {
    bandLabels.push(yMax - b * chosenStep);
  }
  return { yMin, yMax, step: chosenStep, bandLabels };
}

function buildImpulseCeiling(values: readonly number[]): number {
  let maxVal = 0;
  for (const raw of values) {
    const v = Math.max(0, Number(raw) || 0);
    if (v > maxVal) maxVal = v;
  }
  if (maxVal <= 0) return 3;
  // Chọn mức trần khớp sát đỉnh thực tế để cột cao nhất vươn sát vạch chấm trên cùng giống mẫu tham chiếu
  if (maxVal <= 12) return Math.max(3, maxVal);
  for (const step of NICE_STEPS) {
    if (step * IMPULSE_TIERS >= maxVal) {
      return Math.min(step * IMPULSE_TIERS, Math.ceil(maxVal * 1.06));
    }
  }
  return Math.ceil(maxVal * 1.05);
}

function samplePolyline(arr: readonly number[], t: number): number {
  if (arr.length === 0) return 0;
  if (arr.length === 1) return arr[0];
  const clamped = Math.min(Math.max(t, 0), 1);
  const pos = clamped * (arr.length - 1);
  const idx = Math.floor(pos);
  const frac = pos - idx;
  if (idx >= arr.length - 1) return arr[arr.length - 1];
  return arr[idx] + (arr[idx + 1] - arr[idx]) * frac;
}

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function useAnimatedRatios(targetRatios: readonly number[]): { ratios: number[]; isMorphing: boolean } {
  const [ratios, setRatios] = useState<number[]>(() => [...targetRatios]);
  const [isMorphing, setIsMorphing] = useState(false);
  const currentRef = useRef<number[]>([...targetRatios]);
  const rafRef = useRef<number>(0);

  const signature = targetRatios.map((r) => r.toFixed(4)).join("|");

  useEffect(() => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    const prev = currentRef.current;
    const n = targetRatios.length;

    const startRatios =
      n === 0
        ? []
        : prev.length === 0
          ? [...targetRatios]
          : prev.length === n
            ? [...prev]
            : targetRatios.map((_, i) => samplePolyline(prev, n > 1 ? i / (n - 1) : 0));

    const maxDiff =
      n === 0
        ? 0
        : targetRatios.reduce(
            (acc, target, i) => Math.max(acc, Math.abs(target - (startRatios[i] ?? target))),
            0,
          );
    const skipAnim = n === 0 || maxDiff < 0.0005 || prefersReducedMotion();
    const startAt = performance.now();

    const step = (now: number) => {
      if (skipAnim) {
        rafRef.current = 0;
        const exact = [...targetRatios];
        currentRef.current = exact;
        setRatios(exact);
        setIsMorphing(false);
        return;
      }
      const elapsed = now - startAt;
      const p = Math.min(Math.max(elapsed / MORPH_DURATION_MS, 0), 1);
      const eased = 1 - Math.pow(1 - p, 4);
      const next = targetRatios.map((target, i) => {
        const from = startRatios[i] ?? target;
        return from + (target - from) * eased;
      });
      currentRef.current = next;
      setRatios(next);

      if (p < 1) {
        rafRef.current = requestAnimationFrame(step);
      } else {
        rafRef.current = 0;
        const finalArr = [...targetRatios];
        currentRef.current = finalArr;
        setRatios(finalArr);
        setIsMorphing(false);
      }
    };

    rafRef.current = requestAnimationFrame((now) => {
      if (!skipAnim) setIsMorphing(true);
      step(now);
    });
    return () => {
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = 0;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature]);

  return {
    ratios: ratios.length === targetRatios.length ? ratios : [...targetRatios],
    isMorphing,
  };
}

function buildLinearPolylinePath(pts: readonly { x: number; y: number }[]): string {
  const n = pts.length;
  if (n === 0) return "";
  let d = `M${pts[0].x.toFixed(2)},${pts[0].y.toFixed(2)}`;
  for (let i = 1; i < n; i++) {
    d += ` L${pts[i].x.toFixed(2)},${pts[i].y.toFixed(2)}`;
  }
  return d;
}

function parseIsoParts(dateIso?: string): { year: number; month: number; day: number } | null {
  if (!dateIso) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateIso);
  if (!m) return null;
  return {
    year: Number(m[1]),
    month: Number(m[2]),
    day: Number(m[3]),
  };
}

function formatVietnameseCrosshairDate(pt: InsightPoint | undefined, rangeKey: InsightRangeKey): string {
  if (!pt) return "";
  const parts = parseIsoParts(pt.dateIso);
  if (parts) {
    const dateText = `ngày ${parts.day} thg ${parts.month}, ${parts.year}`;
    if (rangeKey === "1D" && pt.label) {
      return `${pt.label}, ${dateText}`;
    }
    if (rangeKey === "1D" && typeof pt.hour === "number") {
      return `${String(pt.hour).padStart(2, "0")}:00, ${dateText}`;
    }
    return dateText;
  }
  return pt.label;
}

function formatShortAxisPointLabel(pt: InsightPoint | undefined, rangeKey: InsightRangeKey): string {
  if (!pt) return "";
  if (rangeKey === "1D") {
    if (pt.label) return pt.label;
    if (typeof pt.hour === "number") return `${String(pt.hour).padStart(2, "0")}:00`;
    return "";
  }
  const parts = parseIsoParts(pt.dateIso);
  if (parts) {
    return `${String(parts.day).padStart(2, "0")}/${String(parts.month).padStart(2, "0")}`;
  }
  return pt.label;
}

interface XGridItem {
  index: number;
  x: number;
  label: string | null;
}

function buildXGridItems(
  data: readonly InsightPoint[],
  pts: readonly { x: number; y: number }[],
  rangeKey: InsightRangeKey,
  plotLeft: number,
  plotRight: number,
  isMobile: boolean,
): XGridItem[] {
  const n = data.length;
  if (n <= 1 || pts.length !== n) return [];
  const plotSpan = Math.max(plotRight - plotLeft, 1);
  const stepX = plotSpan / (n - 1);

  if (rangeKey === "1D" && n >= 48) {
    // Chuẩn 96 khung 15 phút: nhãn giờ nằm chính giữa ngay dưới cột 00:00, 06:00, 12:00, 18:00 và lưới phụ mỗi 3 giờ
    const items: XGridItem[] = [];
    const step3h = Math.max(1, Math.round(n / 8));
    for (let i = 0; i < n; i += step3h) {
      const x = pts[i]?.x ?? plotLeft;
      const isSixHourAnchor = i % (step3h * 2) === 0;
      const lbl = isSixHourAnchor ? (data[i]?.label ?? null) : null;
      items.push({ index: i, x, label: lbl });
    }
    return items;
  }

  if (rangeKey === "1W") {
    // Neo ngược từ mốc hôm nay (n - 1) để cột ngày hiện tại luôn có nhãn ngày nằm chính giữa ngay bên dưới
    const labelStride = stepX < (isMobile ? 48 : 56) ? 2 : 1;
    const items: XGridItem[] = [];
    for (let i = 0; i < n; i++) {
      const x = pts[i]?.x ?? plotLeft;
      const distFromLatest = n - 1 - i;
      const showLabel = distFromLatest % labelStride === 0;
      items.push({
        index: i,
        x,
        label: showLabel ? formatShortAxisPointLabel(data[i], rangeKey) : null,
      });
    }
    return items;
  }

  if (rangeKey === "1M") {
    // Bước lùi đều từ cột hôm nay (n - 1) để ngày cuối cùng (hôm nay) luôn hiển thị chuẩn dưới thanh cuối
    const stride = 5 * stepX < (isMobile ? 46 : 56) ? 7 : 5;
    const indices: number[] = [];
    for (let i = n - 1; i >= 0; i -= stride) {
      indices.push(i);
    }
    indices.reverse();
    return indices.map((idx) => ({
      index: idx,
      x: pts[idx]?.x ?? plotLeft,
      label: formatShortAxisPointLabel(data[idx], rangeKey),
    }));
  }

  const candidates: { index: number; label: string; isMajor: boolean }[] = [];

  if (rangeKey === "3M" || rangeKey === "6M" || rangeKey === "1Y") {
    let prevMonth = -1;
    for (let i = 0; i < n; i++) {
      const parsed = parseIsoParts(data[i].dateIso);
      if (!parsed) continue;
      if (i === 0) {
        prevMonth = parsed.month;
        if (parsed.day <= 3) {
          candidates.push({ index: i, label: `Tháng ${parsed.month}`, isMajor: true });
        }
        continue;
      }
      if (parsed.month !== prevMonth) {
        prevMonth = parsed.month;
        candidates.push({ index: i, label: `Tháng ${parsed.month}`, isMajor: true });
      } else if (rangeKey === "3M" && parsed.day === 15) {
        candidates.push({ index: i, label: "", isMajor: false });
      }
    }
  } else {
    const stride = n <= 10 ? 2 : 3;
    for (let i = n - 1; i >= 0; i -= stride) {
      candidates.push({ index: i, label: data[i].label, isMajor: true });
    }
    candidates.reverse();
  }

  const minGridGap = isMobile ? 32 : 42;
  const filteredGrid: { index: number; label: string; isMajor: boolean; x: number }[] = [];
  for (const c of candidates) {
    const x = pts[c.index]?.x ?? plotLeft;
    if (x < plotLeft - 0.5 || x > plotRight + 0.5) continue;
    const prev = filteredGrid[filteredGrid.length - 1];
    if (prev && x - prev.x < minGridGap) continue;
    filteredGrid.push({ ...c, x });
  }

  const minLabelGap =
    rangeKey === "3M" || rangeKey === "6M" || rangeKey === "1Y"
      ? isMobile
        ? 64
        : 78
      : isMobile
        ? 48
        : 58;

  let lastLabeledX = -Infinity;
  return filteredGrid.map((item) => {
    const canShowLabel =
      item.isMajor &&
      Boolean(item.label) &&
      item.x >= plotLeft - 0.5 &&
      item.x <= plotRight + 0.5 &&
      item.x - lastLabeledX >= minLabelGap;

    if (canShowLabel) {
      lastLabeledX = item.x;
      return { index: item.index, x: item.x, label: item.label };
    }
    return { index: item.index, x: item.x, label: null };
  });
}

function resolveRestingTrendTone(values: readonly number[]): "up" | "down" | "neutral" {
  if (values.length < 2) return "neutral";
  let maxVal = 0;
  let firstActiveVal: number | null = null;
  for (let i = 0; i < values.length; i++) {
    const v = Number(values[i]) || 0;
    if (v > maxVal) maxVal = v;
    if (firstActiveVal === null && v > 0) firstActiveVal = v;
  }
  if (maxVal <= 0) return "neutral";
  const baseline = (Number(values[0]) || 0) > 0 ? Number(values[0]) || 0 : (firstActiveVal ?? 0);
  const latest = Number(values[values.length - 1]) || 0;
  return latest < baseline ? "down" : "up";
}

function useTouchScrubBinding(
  stageRef: RefObject<HTMLDivElement | null>,
  geomRef: RefObject<{ plotLeft: number; stepX: number; maxIdx: number; rangeKey: InsightRangeKey }>,
  setHoverState: React.Dispatch<React.SetStateAction<{ rangeKey: InsightRangeKey; index: number } | null>>,
  setIsScrubbing: React.Dispatch<React.SetStateAction<boolean>>,
  touchModeRef: RefObject<"idle" | "undecided" | "scrub" | "scroll">,
  cachedLeftRef: RefObject<number | null>,
) {
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    let startX = 0;
    let startY = 0;

    const applyClientX = (clientX: number, forceMeasure = false) => {
      const { plotLeft: pLeft, stepX: sX, maxIdx, rangeKey: curRange } = geomRef.current;
      if (maxIdx < 0 || sX <= 0) return;
      if (forceMeasure || cachedLeftRef.current === null) {
        cachedLeftRef.current = el.getBoundingClientRect().left;
      }
      const relX = clientX - cachedLeftRef.current - pLeft;
      const nextIdx = Math.round(relX / sX);
      const clamped = Math.min(Math.max(nextIdx, 0), maxIdx);
      setHoverState((prev) =>
        prev && prev.rangeKey === curRange && prev.index === clamped
          ? prev
          : { rangeKey: curRange, index: clamped },
      );
    };

    const onTouchStart = (ev: TouchEvent) => {
      if (ev.touches.length !== 1) {
        touchModeRef.current = "idle";
        setIsScrubbing(false);
        setHoverState(null);
        return;
      }
      const t = ev.touches[0];
      startX = t.clientX;
      startY = t.clientY;
      touchModeRef.current = "undecided";
      applyClientX(t.clientX, true);
    };

    const onTouchMove = (ev: TouchEvent) => {
      if (ev.touches.length !== 1 || touchModeRef.current === "idle" || touchModeRef.current === "scroll") {
        return;
      }
      const t = ev.touches[0];
      const absX = Math.abs(t.clientX - startX);
      const absY = Math.abs(t.clientY - startY);

      if (touchModeRef.current === "undecided") {
        if (absX >= 5 && absX >= absY * 0.75) {
          touchModeRef.current = "scrub";
          setIsScrubbing(true);
        } else if (absY > 9 && absY > absX * 1.25) {
          touchModeRef.current = "scroll";
          setIsScrubbing(false);
          setHoverState(null);
          return;
        }
      }

      if (touchModeRef.current === "scrub") {
        if (ev.cancelable) ev.preventDefault();
        applyClientX(t.clientX);
      } else if (absX >= absY) {
        applyClientX(t.clientX);
      }
    };

    const endTouch = () => {
      touchModeRef.current = "idle";
      cachedLeftRef.current = null;
      setIsScrubbing(false);
      setHoverState(null);
    };

    el.addEventListener("touchstart", onTouchStart, { passive: true });
    el.addEventListener("touchmove", onTouchMove, { passive: false });
    el.addEventListener("touchend", endTouch, { passive: true });
    el.addEventListener("touchcancel", endTouch, { passive: true });
    return () => {
      el.removeEventListener("touchstart", onTouchStart);
      el.removeEventListener("touchmove", onTouchMove);
      el.removeEventListener("touchend", endTouch);
      el.removeEventListener("touchcancel", endTouch);
    };
  }, [stageRef, geomRef, setHoverState, setIsScrubbing, touchModeRef, cachedLeftRef]);
}

export default function InsightLineChart({
  data,
  rangeKey,
  ranges,
  onRangeChange,
  periodDeclarations,
  todayDeclarations,
  ariaLabel,
  height = 216,
}: InsightLineChartProps) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const upperStageRef = useRef<HTMLDivElement>(null);
  const lowerStageRef = useRef<HTMLDivElement>(null);
  const cachedLeftRef = useRef<number | null>(null);
  const touchModeRef = useRef<"idle" | "undecided" | "scrub" | "scroll">("idle");

  const [width, setWidth] = useState(0);
  const [hoverState, setHoverState] = useState<{ rangeKey: InsightRangeKey; index: number } | null>(null);
  const [isScrubbing, setIsScrubbing] = useState(false);

  useIsomorphicLayoutEffect(() => {
    const el = upperStageRef.current;
    if (!el) return;
    let rafId = 0;
    const initial = Math.round(el.clientWidth);
    if (initial > 0) setWidth(initial);

    const ro = new ResizeObserver(([entry]) => {
      const nextW = Math.round(entry?.contentRect?.width ?? 0);
      if (nextW > 0) {
        if (rafId) window.cancelAnimationFrame(rafId);
        rafId = window.requestAnimationFrame(() => {
          rafId = 0;
          setWidth((prev) => (Math.abs(prev - nextW) > 1 ? nextW : prev));
        });
      }
    });
    ro.observe(el);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, []);

  const n = data.length;
  const lastElapsedIdx = useMemo(() => {
    if (n === 0) return 0;
    if (rangeKey !== "1D") return n - 1;
    for (let i = n - 1; i >= 0; i--) {
      if (!data[i].isFuture) return i;
    }
    return n - 1;
  }, [data, n, rangeKey]);

  const rawHoverIdx = hoverState && hoverState.rangeKey === rangeKey ? hoverState.index : null;
  const isInspecting = rawHoverIdx !== null && n > 0;
  const activeIdx =
    n > 0 ? Math.min(Math.max(rawHoverIdx ?? lastElapsedIdx, 0), lastElapsedIdx) : 0;

  const setHoverIdxForCurrentRange = (next: number | null | ((prev: number | null) => number | null)) => {
    setHoverState((prev) => {
      const prevIdx = prev && prev.rangeKey === rangeKey ? prev.index : null;
      const resolved = typeof next === "function" ? next(prevIdx) : next;
      if (resolved === null) return null;
      const clamped = Math.min(Math.max(resolved, 0), Math.max(0, lastElapsedIdx));
      if (prev && prev.rangeKey === rangeKey && prev.index === clamped) return prev;
      return { rangeKey, index: clamped };
    });
  };

  // Biểu đồ đường vùng phía trên: Số hộ khai báo (householdCount)
  const householdValues = useMemo(
    () => data.map((item) => Math.max(0, Number(item.householdCount) || 0)),
    [data],
  );
  const elapsedHouseholdValues = useMemo(
    () => householdValues.slice(0, lastElapsedIdx + 1),
    [householdValues, lastElapsedIdx],
  );
  const hhScale = useMemo(() => buildFinancialScale(elapsedHouseholdValues), [elapsedHouseholdValues]);
  const hhSpanY = Math.max(hhScale.yMax - hhScale.yMin, 1);

  const hhTargetRatios = useMemo(
    () => householdValues.map((v) => Math.min(Math.max((v - hhScale.yMin) / hhSpanY, 0), 1)),
    [householdValues, hhScale.yMin, hhSpanY],
  );
  const { ratios: animatedHhRatios, isMorphing: hhMorphing } = useAnimatedRatios(hhTargetRatios);

  // Biểu đồ xung nhịp phía dưới: Số lượng khai báo (value = journalCount + sprayCount + mốc quy trình độc lập)
  const declarationValues = useMemo(
    () => data.map((item) => Math.max(0, Number(item.value) || 0)),
    [data],
  );
  const elapsedDeclarationValues = useMemo(
    () => declarationValues.slice(0, lastElapsedIdx + 1),
    [declarationValues, lastElapsedIdx],
  );
  const peakDeclarations = useMemo(
    () => elapsedDeclarationValues.reduce((m, v) => Math.max(m, v), 0),
    [elapsedDeclarationValues],
  );
  const impulseCeiling = useMemo(
    () => buildImpulseCeiling(elapsedDeclarationValues),
    [elapsedDeclarationValues],
  );
  const declTargetRatios = useMemo(
    () => declarationValues.map((v) => Math.min(Math.max(v / Math.max(impulseCeiling, 1), 0), 1)),
    [declarationValues, impulseCeiling],
  );
  const { ratios: animatedDeclRatios, isMorphing: declMorphing } = useAnimatedRatios(declTargetRatios);
  const isMorphing = hhMorphing || declMorphing;

  const isMobile = width > 0 && width < 540;
  const upperSvgHeight = isMobile ? Math.min(height, 198) : height;
  const plotTop = 8;
  const plotBottom = upperSvgHeight - (isMobile ? 25 : 27);
  const plotHeight = Math.max(plotBottom - plotTop, 1);

  const lowerSvgHeight = isMobile ? 96 : 106;
  const barTop = 6;
  const barBottom = lowerSvgHeight - (isMobile ? 22 : 24);
  const barPlotHeight = Math.max(barBottom - barTop, 1);

  const formattedBandLabels = useMemo(
    () => hhScale.bandLabels.map((val) => val.toLocaleString("vi-VN")),
    [hhScale.bandLabels],
  );
  const maxYChars = useMemo(
    () => formattedBandLabels.reduce((m, s) => Math.max(m, s.length), 2),
    [formattedBandLabels],
  );
  const yAxisColWidth = isMobile
    ? Math.max(38, Math.round(maxYChars * 7.2 + 14))
    : Math.max(48, Math.round(maxYChars * 7.8 + 18));

  const gridLeft = isMobile ? 10 : 12;
  const gridRight = Math.max(gridLeft + 60, width - yAxisColWidth);
  const plotLeft = gridLeft;
  const plotRight = gridRight;
  const plotSpan = Math.max(plotRight - plotLeft, 1);
  const stepX = n > 1 ? plotSpan / (n - 1) : 0;

  const geomRef = useRef<{ plotLeft: number; stepX: number; maxIdx: number; rangeKey: InsightRangeKey }>({
    plotLeft,
    stepX,
    maxIdx: lastElapsedIdx,
    rangeKey,
  });
  useIsomorphicLayoutEffect(() => {
    geomRef.current = { plotLeft, stepX, maxIdx: lastElapsedIdx, rangeKey };
  }, [plotLeft, stepX, lastElapsedIdx, rangeKey]);

  useTouchScrubBinding(upperStageRef, geomRef, setHoverState, setIsScrubbing, touchModeRef, cachedLeftRef);
  useTouchScrubBinding(lowerStageRef, geomRef, setHoverState, setIsScrubbing, touchModeRef, cachedLeftRef);

  const hhPts = useMemo(
    () =>
      data.map((_, i) => ({
        x: plotLeft + i * stepX,
        y: plotBottom - (animatedHhRatios[i] ?? 0) * plotHeight,
      })),
    [data, animatedHhRatios, plotLeft, stepX, plotBottom, plotHeight],
  );

  const elapsedHhPts = useMemo(
    () => hhPts.slice(0, lastElapsedIdx + 1),
    [hhPts, lastElapsedIdx],
  );

  const polylinePath = useMemo(() => buildLinearPolylinePath(elapsedHhPts), [elapsedHhPts]);
  const areaPath = useMemo(() => {
    if (elapsedHhPts.length < 2 || !polylinePath) return "";
    const lastPt = elapsedHhPts[elapsedHhPts.length - 1];
    const firstPt = elapsedHhPts[0];
    return `${polylinePath} L${lastPt.x.toFixed(2)},${plotBottom.toFixed(2)} L${firstPt.x.toFixed(2)},${plotBottom.toFixed(2)} Z`;
  }, [polylinePath, elapsedHhPts, plotBottom]);

  const xGridItems = useMemo(
    () => buildXGridItems(data, hhPts, rangeKey, plotLeft, plotRight, isMobile),
    [data, hhPts, rangeKey, plotLeft, plotRight, isMobile],
  );

  // Hạt chấm tròn chân biểu đồ xung nhịp bên dưới: giữ đúng mật độ hạt rời sắc nét kiểu Apple Fitness
  const baselineDots = useMemo(() => {
    if (n <= 0) return [];
    const maxReadableDots = Math.max(16, Math.floor(plotSpan / (isMobile ? 3.5 : 3.9)));
    if (n <= maxReadableDots) {
      return hhPts.map((p) => p.x);
    }
    const count = Math.min(96, maxReadableDots);
    const arr: number[] = [];
    for (let k = 0; k < count; k++) {
      arr.push(plotLeft + (k / Math.max(count - 1, 1)) * plotSpan);
    }
    return arr;
  }, [n, hhPts, plotLeft, plotSpan, isMobile]);

  const barStrokeWidth = useMemo(() => {
    if (n <= 8) return isMobile ? 5 : 6.2;
    if (n <= 32) return isMobile ? 3.4 : 4.4;
    if (n <= 100) return isMobile ? 2.25 : 2.85;
    if (n <= 190) return isMobile ? 1.65 : 2.2;
    return isMobile ? 1.25 : 1.75;
  }, [n, isMobile]);

  const restingTone = useMemo(() => resolveRestingTrendTone(elapsedHouseholdValues), [elapsedHouseholdValues]);
  const visualMode: "inspect" | "up" | "down" | "neutral" = isInspecting ? "inspect" : restingTone;

  const palette =
    visualMode === "inspect"
      ? {
          stroke: "#1da1f2",
          gradTop: "#1da1f2",
          gradTopOpacity: "0.31",
          gradMidOpacity: "0.12",
          gradBotOpacity: "0.015",
        }
      : visualMode === "down"
        ? {
            stroke: "#e03120",
            gradTop: "#e03120",
            gradTopOpacity: "0.25",
            gradMidOpacity: "0.095",
            gradBotOpacity: "0.012",
          }
        : visualMode === "up"
          ? {
              stroke: "#168a42",
              gradTop: "#168a42",
              gradTopOpacity: "0.23",
              gradMidOpacity: "0.085",
              gradBotOpacity: "0.012",
            }
          : {
              stroke: "#1da1f2",
              gradTop: "#1da1f2",
              gradTopOpacity: "0.14",
              gradMidOpacity: "0.05",
              gradBotOpacity: "0.008",
            };

  if (n === 0) {
    return null;
  }

  const activePoint = hhPts[activeIdx] ?? { x: plotLeft, y: plotBottom };
  const activeData = data[activeIdx];
  const activeHouseholds = Math.max(0, Number(activeData?.householdCount) || 0);
  const activeDeclarations = Math.max(0, Number(activeData?.value) || 0);
  const activeJournalCnt = Math.max(0, Number(activeData?.journalCount) || 0);
  const activeSprayCnt = Math.max(0, Number(activeData?.sprayCount) || 0);

  const activeBarRatio = animatedDeclRatios[activeIdx] ?? 0;
  const activeBarTopY =
    activeDeclarations > 0
      ? Math.min(barBottom - 3.5, barBottom - activeBarRatio * barPlotHeight)
      : barBottom;

  const crosshairDateText = formatVietnameseCrosshairDate(activeData, rangeKey);
  const activeAxisLabel = formatShortAxisPointLabel(activeData, rangeKey);
  const formattedActiveHh = activeHouseholds.toLocaleString("vi-VN");
  const formattedActiveDecl = activeDeclarations.toLocaleString("vi-VN");

  const readoutHalfW = rangeKey === "1D" ? (isMobile ? 92 : 102) : isMobile ? 70 : 78;
  const maxAnchorRight = Math.max(plotLeft + 40, width - 4);
  const clampedReadoutX =
    width > 0
      ? Math.min(Math.max(activePoint.x, readoutHalfW + 2), Math.max(readoutHalfW + 2, maxAnchorRight - readoutHalfW))
      : activePoint.x;
  const activeLabelCollisionGap = isMobile ? 46 : 54;

  const selectAtClientX = (el: HTMLDivElement, clientX: number, forceMeasure = false) => {
    if (lastElapsedIdx < 0 || stepX <= 0) return;
    if (forceMeasure || cachedLeftRef.current === null) {
      cachedLeftRef.current = el.getBoundingClientRect().left;
    }
    const relX = clientX - cachedLeftRef.current - plotLeft;
    const nextIdx = Math.round(relX / stepX);
    const clamped = Math.min(Math.max(nextIdx, 0), lastElapsedIdx);
    setHoverIdxForCurrentRange(clamped);
  };

  const handlePointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "touch") {
      if (touchModeRef.current === "idle") {
        selectAtClientX(e.currentTarget, e.clientX, true);
      }
      return;
    }
    cachedLeftRef.current = e.currentTarget.getBoundingClientRect().left;
    selectAtClientX(e.currentTarget, e.clientX);
  };

  const handlePointerEnter = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "touch") return;
    cachedLeftRef.current = e.currentTarget.getBoundingClientRect().left;
    selectAtClientX(e.currentTarget, e.clientX);
  };

  const handlePointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "touch") {
      if (touchModeRef.current === "scroll") return;
      selectAtClientX(e.currentTarget, e.clientX);
      return;
    }
    selectAtClientX(e.currentTarget, e.clientX);
  };

  const handlePointerLeave = (e: PointerEvent<HTMLDivElement>) => {
    cachedLeftRef.current = null;
    if (e.pointerType !== "touch") setHoverState(null);
  };

  const handlePointerCancel = () => {
    cachedLeftRef.current = null;
    setIsScrubbing(false);
    setHoverState(null);
  };

  const handleClick = (e: MouseEvent<HTMLDivElement>) => {
    if ("ontouchstart" in window && touchModeRef.current === "idle") return;
    selectAtClientX(e.currentTarget, e.clientX, true);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "ArrowRight") {
      setHoverIdxForCurrentRange((prev) => Math.min((prev ?? lastElapsedIdx) + 1, lastElapsedIdx));
    } else if (e.key === "ArrowLeft") {
      setHoverIdxForCurrentRange((prev) => Math.max((prev ?? lastElapsedIdx) - 1, 0));
    } else if (e.key === "Home") {
      setHoverIdxForCurrentRange(0);
    } else if (e.key === "End") {
      setHoverIdxForCurrentRange(lastElapsedIdx);
    } else if (e.key === "Escape") {
      setHoverIdxForCurrentRange(null);
    } else {
      return;
    }
    e.preventDefault();
  };

  const crispLeft = Math.round(gridLeft) + 0.5;
  const crispRight = Math.round(gridRight) + 0.5;
  const crispBottom = Math.round(plotBottom) + 0.5;
  const crispActiveX = Math.round(activePoint.x) + 0.5;

  const displayedImpulseNumber = isInspecting ? activeDeclarations : periodDeclarations;
  const impulseSubDetail = isInspecting
    ? activeDeclarations > 0 && activeSprayCnt > 0 && activeJournalCnt > 0
      ? `${activeJournalCnt.toLocaleString("vi-VN")} canh tác, ${activeSprayCnt.toLocaleString("vi-VN")} phun thuốc`
      : activeDeclarations > 0 && activeSprayCnt > 0 && activeJournalCnt === 0
        ? `${activeSprayCnt.toLocaleString("vi-VN")} lần phun thuốc`
        : activeDeclarations > 0
          ? `${formattedActiveHh} hộ tham gia, ${activeJournalCnt.toLocaleString("vi-VN")} canh tác`
          : "Chưa có khai báo tại mốc này"
    : rangeKey !== "1D"
      ? `Hôm nay: ${todayDeclarations.toLocaleString("vi-VN")} lượt`
      : peakDeclarations > 0
        ? `Cao nhất khung 15 phút: ${peakDeclarations.toLocaleString("vi-VN")} lượt`
        : "Chưa có khai báo hôm nay";

  return (
    <div className="dash-fin-wrap">
      {/* Dải điều khiển phía trên lưới: bình thường hiện 6 mốc thời gian, khi trỏ/vuốt hiện ngày và cặp chỉ số Hộ - Lượt cùng trục tâm */}
      <div className={`dash-fin-topstrip${isInspecting ? " is-inspecting" : ""}`}>
        {isInspecting && width > 0 ? (
          <div className="dash-fin-readout" aria-hidden="true">
            <div className="dash-fin-readout-group" style={{ left: clampedReadoutX }}>
              <span className="dash-fin-readout-date">{crosshairDateText}</span>
              <span className="dash-fin-readout-pair">
                <strong className="dash-fin-readout-hh">{formattedActiveHh} hộ</strong>
                <strong className="dash-fin-readout-decl">{formattedActiveDecl} lượt</strong>
              </span>
            </div>
          </div>
        ) : (
          <div className="dash-insight-range" role="group" aria-label="Khung thời gian biểu đồ">
            {ranges.map((opt) => {
              const active = rangeKey === opt.key;
              return (
                <button
                  key={opt.key}
                  type="button"
                  className={`dash-insight-range-btn${active ? " is-active" : ""}`}
                  aria-pressed={active}
                  onClick={() => {
                    setHoverState(null);
                    setIsScrubbing(false);
                    onRangeChange(opt.key);
                  }}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* TẦNG 1: Biểu đồ đường vùng tài chính thể hiện SỐ HỘ KHAI BÁO */}
      <div
        ref={upperStageRef}
        className={`dash-insight-stage${isMorphing ? " is-morphing" : ""}${isScrubbing ? " is-scrubbing" : ""}`}
        style={{ minHeight: upperSvgHeight }}
        role="img"
        aria-label={`${ariaLabel}: ${crosshairDateText}, ${formattedActiveHh} hộ khai báo với ${formattedActiveDecl} lượt khai báo`}
        tabIndex={0}
        onPointerDown={handlePointerDown}
        onPointerEnter={handlePointerEnter}
        onPointerMove={handlePointerMove}
        onPointerLeave={handlePointerLeave}
        onPointerCancel={handlePointerCancel}
        onClick={handleClick}
        onBlur={() => setHoverState(null)}
        onKeyDown={handleKeyDown}
      >
        {width > 0 && (
          <svg width={width} height={upperSvgHeight} className="dash-insight-svg" aria-hidden="true">
            <defs>
              <linearGradient id={`${uid}-area`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={palette.gradTop} stopOpacity={palette.gradTopOpacity} />
                <stop offset="62%" stopColor={palette.gradTop} stopOpacity={palette.gradMidOpacity} />
                <stop offset="100%" stopColor={palette.gradTop} stopOpacity={palette.gradBotOpacity} />
              </linearGradient>
            </defs>

            {/* Lưới ngang 4 dải đều + nhãn số hộ nằm dọc cột bên phải */}
            {Array.from({ length: BAND_COUNT + 1 }, (_, b) => {
              const rawY = plotTop + (b / BAND_COUNT) * plotHeight;
              const crispY = Math.round(rawY) + 0.5;
              const isBaseline = b === BAND_COUNT;
              const labelText = !isBaseline ? formattedBandLabels[b] : null;
              return (
                <g key={`h-${b}`}>
                  <line
                    x1={crispLeft}
                    y1={crispY}
                    x2={isBaseline ? Math.max(crispRight, width - 1) : crispRight}
                    y2={crispY}
                    stroke={isBaseline ? "#d5d8de" : "#eaecf0"}
                    strokeWidth={1}
                  />
                  {labelText !== null && (
                    <text
                      x={gridRight + (isMobile ? 8 : 11)}
                      y={rawY + (isMobile ? 11 : 12)}
                      textAnchor="start"
                      dominantBaseline="central"
                      className="dash-insight-y-label"
                    >
                      {labelText}
                    </text>
                  )}
                </g>
              );
            })}

            <line x1={crispLeft} y1={plotTop} x2={crispLeft} y2={crispBottom} stroke="#eaecf0" strokeWidth={1} />
            <line x1={crispRight} y1={plotTop} x2={crispRight} y2={crispBottom} stroke="#eaecf0" strokeWidth={1} />

            {xGridItems.map((item) => {
              const crispX = Math.round(item.x) + 0.5;
              const hasLabel = item.label !== null;
              const hideForActive =
                isInspecting && Boolean(activeAxisLabel) && Math.abs(item.x - activePoint.x) < activeLabelCollisionGap;
              return (
                <g key={`v-${item.index}`}>
                  {Math.abs(crispX - crispLeft) > 1.5 && Math.abs(crispX - crispRight) > 1.5 && (
                    <line
                      x1={crispX}
                      y1={plotTop}
                      x2={crispX}
                      y2={crispBottom}
                      stroke="#eaecf0"
                      strokeWidth={1}
                    />
                  )}
                  {hasLabel && (
                    <>
                      <line
                        x1={crispX}
                        y1={crispBottom}
                        x2={crispX}
                        y2={crispBottom + 5}
                        stroke="#cfd4dc"
                        strokeWidth={1}
                      />
                      {!hideForActive && (
                        <text
                          x={item.x}
                          y={plotBottom + (isMobile ? 16 : 18)}
                          textAnchor="middle"
                          className="dash-insight-x-label"
                        >
                          {item.label}
                        </text>
                      )}
                    </>
                  )}
                </g>
              );
            })}

            {areaPath && <path d={areaPath} fill={`url(#${uid}-area)`} />}

            {polylinePath && (
              <path
                d={polylinePath}
                fill="none"
                stroke={palette.stroke}
                strokeWidth={isInspecting ? 2 : 1.85}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            )}

            {isInspecting && (
              <g className="dash-fin-crosshair">
                <line
                  x1={crispActiveX}
                  y1={Math.max(0, plotTop - 6)}
                  x2={crispActiveX}
                  y2={Math.min(upperSvgHeight, plotBottom + 5)}
                  stroke="#1da1f2"
                  strokeWidth={1.5}
                />
                <circle
                  cx={activePoint.x}
                  cy={activePoint.y}
                  r={isMobile ? 5.75 : 6.25}
                  fill="#38bdf8"
                  stroke="#121212"
                  strokeWidth={2}
                />
                {activeAxisLabel && (
                  <text
                    x={activePoint.x}
                    y={plotBottom + (isMobile ? 16 : 18)}
                    textAnchor="middle"
                    className="dash-insight-x-label is-active"
                  >
                    {activeAxisLabel}
                  </text>
                )}
              </g>
            )}
          </svg>
        )}
      </div>

      {/* TẦNG 2: Biểu đồ xung nhịp lồng bên dưới thể hiện SỐ LƯỢNG KHAI BÁO (1 hộ có thể khai báo nhiều lần/ngày) */}
      <div className="dash-impulse-panel">
        <div className="dash-impulse-head">
          <div className="dash-impulse-title-block">
            <span className="dash-impulse-label">
              {isInspecting ? `Số lượng khai báo (${crosshairDateText})` : "Số lượng khai báo"}
            </span>
            <div className="dash-impulse-hero">
              <strong className="dash-impulse-num">{displayedImpulseNumber.toLocaleString("vi-VN")}</strong>
              <span className="dash-impulse-unit">LƯỢT</span>
            </div>
          </div>
          <span className="dash-impulse-meta">{impulseSubDetail}</span>
        </div>

        <div
          ref={lowerStageRef}
          className={`dash-impulse-stage${isScrubbing ? " is-scrubbing" : ""}`}
          style={{ minHeight: lowerSvgHeight }}
          onPointerDown={handlePointerDown}
          onPointerEnter={handlePointerEnter}
          onPointerMove={handlePointerMove}
          onPointerLeave={handlePointerLeave}
          onPointerCancel={handlePointerCancel}
          onClick={handleClick}
        >
          {width > 0 && (
            <svg width={width} height={lowerSvgHeight} className="dash-insight-svg" aria-hidden="true">
              {/* 3 đường chấm ngang mảnh chia tầng tham chiếu + nhãn trần đỉnh sát góc trái trên */}
              {Array.from({ length: IMPULSE_TIERS }, (_, t) => {
                const rawY = barTop + (t / IMPULSE_TIERS) * barPlotHeight;
                const crispY = Math.round(rawY) + 0.5;
                return (
                  <line
                    key={`imp-tier-${t}`}
                    x1={crispLeft}
                    y1={crispY}
                    x2={crispRight}
                    y2={crispY}
                    stroke="#c8cdd5"
                    strokeWidth={1}
                    strokeDasharray="1.4 2.6"
                  />
                );
              })}

              <text
                x={plotLeft}
                y={barTop + (isMobile ? 11 : 12)}
                textAnchor="start"
                dominantBaseline="central"
                className="dash-impulse-scale-label"
              >
                {impulseCeiling.toLocaleString("vi-VN")} LƯỢT
              </text>

              {/* Chuỗi hạt chấm tròn mảnh dọc đường đáy chuẩn biểu đồ xung nhịp */}
              {baselineDots.map((dotX, idx) => (
                <circle
                  key={`bdot-${idx}`}
                  cx={dotX}
                  cy={barBottom}
                  r={isMobile ? 1.15 : 1.25}
                  fill="#fa114f"
                  fillOpacity={isInspecting ? 0.45 : 0.82}
                />
              ))}

              {/* Các thanh xung dọc đầu tròn biểu diễn tổng số lượt khai báo tại từng mốc */}
              {data.map((pt, i) => {
                const declVal = Math.max(0, Number(pt.value) || 0);
                if (declVal <= 0 || pt.isFuture) return null;
                const x = hhPts[i]?.x ?? plotLeft;
                const ratio = animatedDeclRatios[i] ?? 0;
                const topY = Math.min(barBottom - 3.5, barBottom - ratio * barPlotHeight);
                const isSelectedBar = isInspecting && i === activeIdx;
                return (
                  <line
                    key={`bar-${pt.dateIso ?? i}-${pt.slot ?? i}`}
                    x1={x}
                    y1={barBottom}
                    x2={x}
                    y2={topY}
                    stroke="#fa114f"
                    strokeOpacity={isInspecting && !isSelectedBar ? 0.36 : 1}
                    strokeWidth={isSelectedBar ? barStrokeWidth + 0.9 : barStrokeWidth}
                    strokeLinecap="round"
                  />
                );
              })}

              {/* Trục gióng dọc đồng bộ từ biểu đồ số hộ bên trên xuyên thẳng xuống thanh số lượt khai báo */}
              {isInspecting && (
                <g className="dash-impulse-crosshair">
                  <line
                    x1={crispActiveX}
                    y1={0}
                    x2={crispActiveX}
                    y2={barBottom + 5}
                    stroke="#fa114f"
                    strokeOpacity={0.55}
                    strokeWidth={1.25}
                  />
                  <circle
                    cx={activePoint.x}
                    cy={activeBarTopY}
                    r={isMobile ? 4.5 : 5}
                    fill="#fa114f"
                    stroke="#121212"
                    strokeWidth={1.85}
                  />
                  {activeAxisLabel && (
                    <text
                      x={activePoint.x}
                      y={barBottom + (isMobile ? 16 : 18)}
                      textAnchor="middle"
                      className="dash-impulse-x-label is-active"
                    >
                      {activeAxisLabel}
                    </text>
                  )}
                </g>
              )}

              {/* Nhãn mốc thời gian căn chính giữa ngay dưới vị trí từng cột biểu đồ */}
              {xGridItems.map((item) => {
                if (item.label === null) return null;
                const crispX = Math.round(item.x) + 0.5;
                const hideForActive =
                  isInspecting && Boolean(activeAxisLabel) && Math.abs(item.x - activePoint.x) < activeLabelCollisionGap;
                return (
                  <g key={`imp-x-${item.index}`}>
                    <line
                      x1={crispX}
                      y1={barBottom + 2}
                      x2={crispX}
                      y2={barBottom + 6}
                      stroke="#cfd4dc"
                      strokeWidth={1}
                    />
                    {!hideForActive && (
                      <text
                        x={item.x}
                        y={barBottom + (isMobile ? 16 : 18)}
                        textAnchor="middle"
                        className="dash-impulse-x-label"
                      >
                        {item.label}
                      </text>
                    )}
                  </g>
                );
              })}
            </svg>
          )}
        </div>
      </div>
    </div>
  );
}
