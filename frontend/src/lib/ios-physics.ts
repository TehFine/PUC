"use client";

import { useEffect } from "react";
import { spring, type Spring } from "animejs/easings/spring";
import { waapi, type WAAPIAnimation } from "animejs/waapi";

/**
 * Hệ thống vật lý tương tác & phản hồi xúc giác chuẩn Apple iOS dựa trên Anime.js (animejs.com):
 *
 * 1. Bộ giải lò xo vi phân Apple WebKit / WWDC SwiftUI (`spring({ bounce, duration })` + vận tốc thực `velocity`):
 *    Biên dịch trực tiếp đường cong `linear()` chạy trên luồng phần cứng WAAPI GPU Compositor.
 * 2. Chuỗi Keyframe nhấn khựng xúc giác (Multi-Keyframe Press Detent -> Spring Release):
 *    Chỉ tác động lên đúng nút / thẻ đang được người dùng bấm vào (giữ sàn khựng 95ms rồi bung lò xo).
 * 3. Kháng lực dây thun `UIScrollView` & Hồi vị theo vận tốc vuốt (`Velocity-Aware Spring Rebound`):
 *    Vuốt chạm ranh giới sẽ khựng lại phi tuyến và bật hồi vị nhấp nhô theo đúng vận tốc thả tay,
 *    tự thu dọn 100% style nội tuyến (`self.revert()`) ngay khi dừng ở 0px.
 * 4. Kỷ luật hiển thị đồng bộ chuẩn iOS:
 *    Tuyệt đối không dùng MutationObserver hay stagger làm ẩn/hiện lệch nhịp từng thẻ hay từng nút trên dock;
 *    mọi thẻ và cụm nút trong cùng khung nhìn luôn xuất hiện đồng thời 100% ở ngay frame đầu tiên, không nháy.
 */

export interface ComputedAppleSpring {
  instance: Spring;
  cssLinear: string;
  settlingMs: number;
}

export function createAppleSpring(options: {
  bounce: number;
  duration: number;
  velocity?: number;
}): ComputedAppleSpring {
  const s = spring({
    bounce: options.bounce,
    duration: options.duration,
  });
  if (options.velocity && Number.isFinite(options.velocity) && Math.abs(options.velocity) > 0.01) {
    s.velocity = Math.max(-18, Math.min(18, options.velocity));
  }
  return {
    instance: s,
    cssLinear: waapi.convertEase(s.ease, 84),
    settlingMs: Math.max(160, Math.min(900, Math.round(s.settlingDuration || options.duration))),
  };
}

const SPRING_PRESS_ICON = spring({ bounce: 0.34, duration: 330 });
const SPRING_PRESS_BTN = spring({ bounce: 0.28, duration: 310 });
const SPRING_PRESS_CARD = spring({ bounce: 0.2, duration: 320 });
const SPRING_SHEET_OPEN = createAppleSpring({ bounce: 0, duration: 320 });
const SPRING_ALERT_OPEN = createAppleSpring({ bounce: 0.26, duration: 275 });
const SPRING_POPOVER_OPEN = createAppleSpring({ bounce: 0.24, duration: 250 });
const SPRING_DEFAULT_REBOUND = createAppleSpring({ bounce: 0.34, duration: 420 });

export const IOS_SPRING_REBOUND_FALLBACK = "cubic-bezier(0.22, 1.24, 0.36, 1)";

const PRESS_DETENT_HOLD_MS = 95;
const WHEEL_IDLE_RELEASE_MS = 85;
const TOUCH_SLOP_PX = 8;

const ICON_PRESS_SELECTOR = [
  ".pt-icon-btn",
  ".plotmap-mode-btn",
  ".admin-notif-btn",
  ".media-bs-close",
  ".media-bs-zoom-btn",
  ".pp-close",
  ".zones-sidebar-minimize-btn",
  ".pt-sheet-step-back-btn",
  ".header-avatar",
  ".pt-mapmodal-round-btn",
  ".pt-mapmodal-close-round-btn",
  ".puc-sfb-filter-btn",
  ".puc-sfb-clear",
  ".news-admin-circle-btn",
  ".pt-multi-media-btn",
].join(", ");

const CARD_PRESS_SELECTOR = [
  ".pt-entry-card",
  ".pt-queue-item",
  ".pt-plot-card",
  ".pt-radial-option-card",
  ".pt-notif-item",
  ".admin-notif-card",
  ".notif-ig-row",
].join(", ");

const TAB_HOP_SELECTOR = [
  ".pt-tab",
  ".tab-btn",
  ".zone-view-tab",
  ".sheet-tab",
  ".pt-pest-filter-chip",
  ".dash-chart-tab",
  ".nav-item:not([aria-haspopup='dialog'])",
  "[role='tab']",
].join(", ");

const PRESSABLE_SELECTOR = [
  "button:not(:disabled):not([aria-disabled='true'])",
  "[role='button']:not([aria-disabled='true'])",
  "[role='tab']:not([aria-disabled='true'])",
  "[role='menuitemradio']:not(:disabled):not([aria-disabled='true'])",
  "[role='menuitem']:not(:disabled):not([aria-disabled='true'])",
  "a.nav-item",
  ".pt-multi-media-btn:not(.is-disabled)",
  CARD_PRESS_SELECTOR,
].join(", ");

const PRESS_SKIP_SELECTOR =
  ".leaflet-container, [data-no-ios-press], .modal-confirm-sheet .modal-footer > button";

const OVERSCROLL_SKIP_SELECTOR =
  ".leaflet-container, input[type='range'], .media-bottom-sheet, [data-no-overscroll]";

const HORIZONTAL_DOCK_SELECTOR = [
  ".tab-bar",
  ".pt-segmented-track",
  ".pt-pest-filter-bar",
  ".sheet-tabs",
  ".dash-chart-tabs",
  ".pt-notif-filter-group",
  ".tr-tier-switch",
  ".batch-qr-type-switch",
  ".format-btns",
  ".plotmap-zoom",
  ".table-wrap",
  "[role='tablist']",
].join(", ");

const MOBILE_SWIPE_SHEET_SELECTOR =
  ".pt-sheet:not(.modal-confirm-sheet), .pt-radial-sheet, .zones-left-col.sheet-open, .plotmap-popup, .plotmap-panel";

const PAGE_CONTENT_SELECTOR =
  ".pt-main, .app-shell:not(.is-zones) .content-area, .tr-page-wrap, .auth-shell, .auth-card";

let cachedLinearSupport: boolean | null = null;
let lastDetentAt = 0;
let lastBoundaryDetentAt = 0;

function supportsCssLinear(): boolean {
  if (cachedLinearSupport === null && typeof window !== "undefined") {
    cachedLinearSupport =
      typeof CSS !== "undefined" &&
      typeof CSS.supports === "function" &&
      CSS.supports("transition-timing-function", "linear(0, 1)");
  }
  return Boolean(cachedLinearSupport);
}

/**
 * Sinh thông số hồi vị lò xo (`ease` + `durationMs`) có xét tới vận tốc vuốt lúc thả tay (`velocityPxPerMs`),
 * dùng chung cho cả Bottom Sheet, MediaBottomSheet và bộ kháng lực biên.
 */
export function resolveIosReboundMotion(
  velocityPxPerMs = 0,
  options?: { bounce?: number; duration?: number },
): { ease: string; durationMs: number } {
  const bounce = options?.bounce ?? 0.3;
  const baseDuration = options?.duration ?? 410;
  if (!supportsCssLinear()) {
    return { ease: IOS_SPRING_REBOUND_FALLBACK, durationMs: baseDuration };
  }
  const normalizedVel = Math.max(-10, Math.min(10, velocityPxPerMs * 2.4));
  if (Math.abs(normalizedVel) < 0.08 && bounce === 0.34 && baseDuration === 420) {
    return {
      ease: SPRING_DEFAULT_REBOUND.cssLinear,
      durationMs: SPRING_DEFAULT_REBOUND.settlingMs,
    };
  }
  const computed = createAppleSpring({
    bounce,
    duration: baseDuration,
    velocity: normalizedVel,
  });
  return {
    ease: computed.cssLinear,
    durationMs: computed.settlingMs,
  };
}

export function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/**
 * Công thức kháng lực dây thun nguyên bản của Apple UIScrollView:
 * Càng kéo xa khỏi ranh giới, tỷ lệ dịch chuyển trên mỗi pixel ngón tay càng giảm mạnh ("khựng lại").
 */
export function appleRubberBand(distance: number, dimension: number, constant = 0.4): number {
  const abs = Math.abs(distance);
  if (abs < 0.01 || dimension <= 0) return 0;
  const damped = (abs * dimension * constant) / (dimension + constant * abs);
  return distance < 0 ? -damped : damped;
}

/**
 * Phát xung phản hồi xúc giác siêu ngắn (Taptic micro-tick) khi thiết bị hỗ trợ và đã có thao tác người dùng.
 */
export function triggerTactileDetent(kind: "tap" | "boundary" | "snap" = "tap"): void {
  if (typeof navigator === "undefined" || prefersReducedMotion()) return;
  const now = performance.now();
  if (kind === "boundary") {
    if (now - lastBoundaryDetentAt < 220) return;
    lastBoundaryDetentAt = now;
  } else if (now - lastDetentAt < 45) {
    return;
  }
  lastDetentAt = now;

  try {
    const nav = navigator as Navigator & {
      userActivation?: { isActive?: boolean; hasBeenActive?: boolean };
    };
    if (nav.userActivation && nav.userActivation.hasBeenActive === false) return;
    if (typeof nav.vibrate === "function") {
      nav.vibrate(kind === "tap" ? 5 : 8);
    }
  } catch {
    // Bỏ qua an toàn trên trình duyệt khóa API rung
  }
}

function isPinchZoomed(): boolean {
  if (typeof window === "undefined") return false;
  return Boolean(window.visualViewport && window.visualViewport.scale > 1.01);
}

function isScrollableOverflow(val: string): boolean {
  return val === "auto" || val === "scroll" || val === "overlay";
}

interface OverscrollTarget {
  el: HTMLElement;
  scroller: HTMLElement | null;
  axis: "x" | "y";
  mode: "self" | "children";
}

const activeOverscrollAnims = new WeakMap<HTMLElement, WAAPIAnimation>();
const activePressAnims = new WeakMap<HTMLElement, WAAPIAnimation>();

function stopAnim(map: WeakMap<HTMLElement, WAAPIAnimation>, el: HTMLElement): void {
  const prev = map.get(el);
  if (prev) {
    map.delete(el);
    try {
      prev.revert();
    } catch {
      // Bỏ qua nếu phần tử đã tách khỏi DOM
    }
  }
}

function resetOverscrollDom(el: HTMLElement): void {
  stopAnim(activeOverscrollAnims, el);
  delete el.dataset.iosOverscroll;
  delete el.dataset.iosOverscrollSelf;
  el.style.removeProperty("--ios-ox");
  el.style.removeProperty("--ios-oy");
  el.style.transition = "";
  el.style.translate = "";
}

function applyOverscrollOffset(target: OverscrollTarget, dx: number, dy: number): void {
  const { el, mode } = target;
  stopAnim(activeOverscrollAnims, el);
  const rx = Math.abs(dx) < 0.05 ? 0 : Number(dx.toFixed(2));
  const ry = Math.abs(dy) < 0.05 ? 0 : Number(dy.toFixed(2));

  el.style.setProperty("--ios-ox", `${rx}px`);
  el.style.setProperty("--ios-oy", `${ry}px`);

  if (mode === "children") {
    el.dataset.iosOverscroll = "active";
  } else {
    el.dataset.iosOverscrollSelf = "active";
    el.style.transition = "none";
    el.style.translate = rx === 0 && ry === 0 ? "none" : `${rx}px ${ry}px`;
  }
}

function releaseOverscrollTarget(target: OverscrollTarget | null, velocityPxPerMs = 0): void {
  if (!target) return;
  const { el, mode } = target;
  stopAnim(activeOverscrollAnims, el);

  if (prefersReducedMotion()) {
    resetOverscrollDom(el);
    return;
  }

  const curX = Number.parseFloat(el.style.getPropertyValue("--ios-ox") || "0") || 0;
  const curY = Number.parseFloat(el.style.getPropertyValue("--ios-oy") || "0") || 0;
  if (Math.abs(curX) < 0.4 && Math.abs(curY) < 0.4) {
    resetOverscrollDom(el);
    return;
  }

  const normalizedVel = Math.max(-9, Math.min(9, Math.abs(velocityPxPerMs) * 2.2));
  const reboundSpring = createAppleSpring({
    bounce: 0.35,
    duration: 425,
    velocity: normalizedVel,
  });

  const fromTranslate = `${curX.toFixed(2)}px ${curY.toFixed(2)}px`;
  const animTargets =
    mode === "children"
      ? (Array.from(el.children).filter((c): c is HTMLElement => c instanceof HTMLElement) as HTMLElement[])
      : [el];

  if (animTargets.length === 0) {
    resetOverscrollDom(el);
    return;
  }

  delete el.dataset.iosOverscroll;
  el.style.removeProperty("--ios-ox");
  el.style.removeProperty("--ios-oy");
  if (mode === "self") {
    el.dataset.iosOverscrollSelf = "rebound";
  }

  const anim = waapi.animate(animTargets, {
    translate: [fromTranslate, "0px 0px"],
    ease: reboundSpring.instance,
    onComplete: (self) => {
      if (activeOverscrollAnims.get(el) === self) {
        activeOverscrollAnims.delete(el);
      }
      self.revert();
      resetOverscrollDom(el);
    },
  });

  activeOverscrollAnims.set(el, anim);
}

function resolveModeForContainer(el: HTMLElement, preferSelf = false): "self" | "children" {
  if (preferSelf) return "self";
  const count = el.childElementCount;
  return count > 0 && count <= 24 ? "children" : "self";
}

function findHorizontalTarget(start: Element): OverscrollTarget | null {
  const dock = start.closest<HTMLElement>(HORIZONTAL_DOCK_SELECTOR);
  if (!dock) return null;
  return {
    el: dock,
    scroller: dock,
    axis: "x",
    mode: resolveModeForContainer(dock, dock.classList.contains("plotmap-zoom")),
  };
}

function findVerticalTarget(start: Element): OverscrollTarget | null {
  let cur: Element | null = start;
  while (cur && cur !== document.body && cur !== document.documentElement) {
    if (cur instanceof HTMLElement) {
      const style = window.getComputedStyle(cur);
      if (isScrollableOverflow(style.overflowY) && cur.scrollHeight > cur.clientHeight + 1) {
        return {
          el: cur,
          scroller: cur,
          axis: "y",
          mode: resolveModeForContainer(cur),
        };
      }
    }
    cur = cur.parentElement;
  }

  const hasOpenOverlay = Boolean(
    document.querySelector(
      ".modal-overlay:not(.is-closing), .pt-sheet-backdrop:not(.is-closing), .pt-radial-backdrop:not(.is-closing), .cert-modal-backdrop",
    ),
  );
  if (hasOpenOverlay) {
    const insideDialog = start.closest<HTMLElement>(".modal-body, .pt-sheet-body");
    if (insideDialog) {
      return {
        el: insideDialog,
        scroller: insideDialog,
        axis: "y",
        mode: resolveModeForContainer(insideDialog),
      };
    }
    return null;
  }

  const pageContent = document.querySelector<HTMLElement>(PAGE_CONTENT_SELECTOR);
  if (!pageContent) return null;
  return {
    el: pageContent,
    scroller: null,
    axis: "y",
    mode: "self",
  };
}

function isAtBoundary(target: OverscrollTarget, pullDelta: number): boolean {
  if (pullDelta === 0) return false;
  if (target.axis === "x") {
    const sc = target.scroller;
    if (!sc) return false;
    const maxX = Math.max(0, sc.scrollWidth - sc.clientWidth);
    if (pullDelta > 0) return sc.scrollLeft <= 0.5;
    return sc.scrollLeft >= maxX - 1;
  }

  const sc = target.scroller;
  if (!sc) {
    const root = document.scrollingElement || document.documentElement;
    const scrollY = window.scrollY || root.scrollTop || 0;
    const maxY = Math.max(0, root.scrollHeight - window.innerHeight);
    if (pullDelta > 0) return scrollY <= 0.5;
    return scrollY >= maxY - 1.5;
  }

  if (
    pullDelta > 0 &&
    window.innerWidth < 760 &&
    sc.closest(MOBILE_SWIPE_SHEET_SELECTOR)
  ) {
    return false;
  }

  const maxY = Math.max(0, sc.scrollHeight - sc.clientHeight);
  if (pullDelta > 0) return sc.scrollTop <= 0.5;
  return sc.scrollTop >= maxY - 1.5;
}

export function IosPhysicsGuard() {
  useEffect(() => {
    if (typeof window === "undefined" || typeof document === "undefined") return;

    // Cung cấp sẵn các đường cong lò xo Apple được Anime.js giải tích lên :root để CSS áp ngay trước khi vẽ Frame 0 (không nháy)
    const root = document.documentElement;
    if (supportsCssLinear()) {
      root.style.setProperty("--ios-sheet-spring", SPRING_SHEET_OPEN.cssLinear);
      root.style.setProperty("--ios-sheet-ms", `${SPRING_SHEET_OPEN.settlingMs}ms`);
      root.style.setProperty("--ios-alert-spring", SPRING_ALERT_OPEN.cssLinear);
      root.style.setProperty("--ios-alert-ms", `${SPRING_ALERT_OPEN.settlingMs}ms`);
      root.style.setProperty("--ios-popover-spring", SPRING_POPOVER_OPEN.cssLinear);
      root.style.setProperty("--ios-popover-ms", `${SPRING_POPOVER_OPEN.settlingMs}ms`);
    }

    // ─── 1. CHUỖI KEYFRAME NHẤN KHỰNG 3 ĐIỂM & BẬT LÒ XO KHI NHẢ (ANIME.JS WAAPI) ───
    let pressedEl: HTMLElement | null = null;
    let pressedAt = 0;
    let pressedFloorScale = 0.966;
    let pressedTier: "icon" | "card" | "btn" = "btn";
    let pressStartX = 0;
    let pressStartY = 0;
    const releaseTimers = new WeakMap<HTMLElement, number>();

    const runReleaseSpring = (
      el: HTMLElement,
      floorScale: number,
      tier: "icon" | "card" | "btn",
      animateHop: boolean,
    ) => {
      delete el.dataset.iosPress;
      if (!el.isConnected || prefersReducedMotion()) {
        stopAnim(activePressAnims, el);
        return;
      }

      stopAnim(activePressAnims, el);
      const releaseSpring =
        tier === "icon"
          ? SPRING_PRESS_ICON
          : tier === "card"
            ? SPRING_PRESS_CARD
            : SPRING_PRESS_BTN;

      const peakScale = tier === "icon" ? 1.028 : tier === "card" ? 1.006 : 1.016;
      const releaseAnim = waapi.animate(el, {
        scale: [floorScale, peakScale, 1],
        ease: releaseSpring,
        onComplete: (self) => {
          if (activePressAnims.get(el) === self) {
            activePressAnims.delete(el);
          }
          self.revert();
        },
      });
      activePressAnims.set(el, releaseAnim);

      if (animateHop && el.matches(TAB_HOP_SELECTOR)) {
        const iconEl = el.querySelector<HTMLElement>(".pub-icon, svg");
        if (iconEl) {
          stopAnim(activePressAnims, iconEl);
          const hopAnim = waapi.animate(iconEl, {
            translate: ["0px 0px", "0px -2.5px", "0px 0px"],
            scale: [1, 1.075, 1],
            duration: 280,
            ease: "outBack(1.65)",
            onComplete: (self) => {
              if (activePressAnims.get(iconEl) === self) {
                activePressAnims.delete(iconEl);
              }
              self.revert();
            },
          });
          activePressAnims.set(iconEl, hopAnim);
        }
      }
    };

    const clearPressedElement = (cancelled: boolean) => {
      if (!pressedEl) return;
      const el = pressedEl;
      const floorScale = pressedFloorScale;
      const tier = pressedTier;
      pressedEl = null;

      const prevTimer = releaseTimers.get(el);
      if (prevTimer) {
        window.clearTimeout(prevTimer);
        releaseTimers.delete(el);
      }

      if (cancelled || prefersReducedMotion()) {
        delete el.dataset.iosPress;
        stopAnim(activePressAnims, el);
        return;
      }

      const elapsed = performance.now() - pressedAt;
      const remaining = Math.max(0, PRESS_DETENT_HOLD_MS - elapsed);
      if (remaining <= 4) {
        runReleaseSpring(el, floorScale, tier, true);
      } else {
        const timer = window.setTimeout(() => {
          releaseTimers.delete(el);
          runReleaseSpring(el, floorScale, tier, true);
        }, remaining);
        releaseTimers.set(el, timer);
      }
    };

    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0 && e.pointerType === "mouse") return;
      if (prefersReducedMotion()) return;
      const target = e.target instanceof Element ? e.target : null;
      if (!target || target.closest(PRESS_SKIP_SELECTOR)) return;

      const control = target.closest<HTMLElement>(PRESSABLE_SELECTOR);
      if (!control) return;

      if (pressedEl && pressedEl !== control) {
        clearPressedElement(true);
      }

      const pendingTimer = releaseTimers.get(control);
      if (pendingTimer) {
        window.clearTimeout(pendingTimer);
        releaseTimers.delete(control);
      }

      const tier: "icon" | "card" | "btn" = control.matches(ICON_PRESS_SELECTOR)
        ? "icon"
        : control.matches(CARD_PRESS_SELECTOR)
          ? "card"
          : "btn";

      const dipScale = tier === "icon" ? 0.902 : tier === "card" ? 0.979 : 0.954;
      const floorScale = tier === "icon" ? 0.918 : tier === "card" ? 0.985 : 0.966;

      pressedEl = control;
      pressedAt = performance.now();
      pressedFloorScale = floorScale;
      pressedTier = tier;
      pressStartX = e.clientX;
      pressStartY = e.clientY;
      control.dataset.iosPress = "true";
      triggerTactileDetent("tap");

      stopAnim(activePressAnims, control);
      const pressAnim = waapi.animate(control, {
        scale: [1, dipScale, floorScale],
        duration: 92,
        ease: "outCubic",
        persist: true,
      });
      activePressAnims.set(control, pressAnim);
    };

    const onPointerMove = (e: PointerEvent) => {
      if (!pressedEl) return;
      if (Math.hypot(e.clientX - pressStartX, e.clientY - pressStartY) > 10) {
        clearPressedElement(true);
      }
    };

    const onPointerUpOrCancel = (e: PointerEvent) => {
      if (!pressedEl) return;
      clearPressedElement(e.type === "pointercancel");
    };

    // ─── 2. KHÁNG LỰC BIÊN & LÒ XO HỒI VỊ THEO VẬN TỐC VUỐT (TOUCH RUBBER-BAND) ───
    let touchState: "idle" | "pending" | "scrolling" | "overscroll" | "ignore" = "idle";
    let startX = 0;
    let startY = 0;
    let lastX = 0;
    let lastY = 0;
    let anchorCoord = 0;
    let activeTarget: OverscrollTarget | null = null;
    let boundaryTicked = false;
    let touchSamples: Array<{ c: number; t: number }> = [];

    const computeTouchVelocity = (): number => {
      const now = performance.now();
      const recent = touchSamples.filter((s) => now - s.t <= 95);
      const first = recent[0] ?? touchSamples[0];
      const last = touchSamples[touchSamples.length - 1];
      if (!first || !last || last.t <= first.t) return 0;
      return (last.c - first.c) / (last.t - first.t);
    };

    const abortTouchOverscroll = () => {
      if (activeTarget) {
        releaseOverscrollTarget(activeTarget, 0);
        activeTarget = null;
      }
      touchState = "idle";
      boundaryTicked = false;
      touchSamples = [];
    };

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1 || prefersReducedMotion() || isPinchZoomed()) {
        abortTouchOverscroll();
        touchState = "ignore";
        return;
      }
      const target = e.target instanceof Element ? e.target : null;
      if (!target || target.closest(OVERSCROLL_SKIP_SELECTOR)) {
        touchState = "ignore";
        return;
      }

      if (activeTarget) {
        activeTarget = null;
      }

      const t = e.touches[0];
      startX = t.clientX;
      startY = t.clientY;
      lastX = t.clientX;
      lastY = t.clientY;
      boundaryTicked = false;
      touchSamples = [];
      touchState = "pending";
    };

    const onTouchMove = (e: TouchEvent) => {
      if (touchState === "idle" || touchState === "ignore") return;
      if (e.touches.length !== 1 || isPinchZoomed()) {
        abortTouchOverscroll();
        touchState = "ignore";
        return;
      }

      const target = e.target instanceof Element ? e.target : null;
      if (!target) return;
      if (target.closest("[data-dragging='true'], [data-closing='true']")) {
        abortTouchOverscroll();
        touchState = "ignore";
        return;
      }

      const t = e.touches[0];
      const dxTotal = t.clientX - startX;
      const dyTotal = t.clientY - startY;
      const stepX = t.clientX - lastX;
      const stepY = t.clientY - lastY;
      lastX = t.clientX;
      lastY = t.clientY;

      if (touchState === "pending") {
        if (Math.hypot(dxTotal, dyTotal) < TOUCH_SLOP_PX) return;

        if (Math.abs(dxTotal) > Math.abs(dyTotal) * 1.15) {
          const hTarget = findHorizontalTarget(target);
          if (!hTarget) {
            touchState = "ignore";
            return;
          }
          activeTarget = hTarget;
          if (isAtBoundary(hTarget, dxTotal)) {
            touchState = "overscroll";
            anchorCoord = t.clientX;
          } else {
            touchState = "scrolling";
          }
        } else {
          const vTarget = findVerticalTarget(target);
          if (!vTarget) {
            touchState = "ignore";
            return;
          }
          activeTarget = vTarget;
          if (isAtBoundary(vTarget, dyTotal)) {
            touchState = "overscroll";
            anchorCoord = t.clientY;
          } else {
            touchState = "scrolling";
          }
        }
      } else if (touchState === "scrolling" && activeTarget) {
        const step = activeTarget.axis === "x" ? stepX : stepY;
        if (step !== 0 && isAtBoundary(activeTarget, step)) {
          touchState = "overscroll";
          anchorCoord = activeTarget.axis === "x" ? t.clientX : t.clientY;
          boundaryTicked = false;
          touchSamples = [];
        }
      }

      if (touchState === "overscroll" && activeTarget) {
        const coord = activeTarget.axis === "x" ? t.clientX : t.clientY;
        const rawPull = coord - anchorCoord;

        if (rawPull === 0 || !isAtBoundary(activeTarget, rawPull)) {
          applyOverscrollOffset(activeTarget, 0, 0);
          resetOverscrollDom(activeTarget.el);
          touchState = "scrolling";
          boundaryTicked = false;
          touchSamples = [];
          return;
        }

        touchSamples.push({ c: coord, t: performance.now() });
        if (touchSamples.length > 12) touchSamples.shift();

        if (activeTarget.axis === "x") {
          const dimX = Math.min(activeTarget.el.clientWidth || 220, 200);
          const dampedX = appleRubberBand(rawPull, dimX, 0.25);
          applyOverscrollOffset(activeTarget, dampedX, 0);
          if (!boundaryTicked && Math.abs(dampedX) >= 5) {
            boundaryTicked = true;
            triggerTactileDetent("boundary");
          }
        } else {
          const baseH = activeTarget.scroller
            ? activeTarget.scroller.clientHeight
            : window.innerHeight || 640;
          const dimY = Math.min(Math.max(baseH, 180), 420);
          const dampedY = appleRubberBand(rawPull, dimY, 0.34);
          applyOverscrollOffset(activeTarget, 0, dampedY);
          if (!boundaryTicked && Math.abs(dampedY) >= 7) {
            boundaryTicked = true;
            triggerTactileDetent("boundary");
          }
        }

        if (e.cancelable) {
          e.preventDefault();
        }
      }
    };

    const onTouchEnd = () => {
      if (touchState === "overscroll" && activeTarget) {
        releaseOverscrollTarget(activeTarget, computeTouchVelocity());
      }
      activeTarget = null;
      touchState = "idle";
      boundaryTicked = false;
      touchSamples = [];
    };

    // ─── 3. KHÁNG LỰC BIÊN & NHẤP NHÔ TRACKPAD / CON LĂN CHUỘT TRÊN LAPTOP ───
    let wheelTarget: OverscrollTarget | null = null;
    let wheelRawPull = 0;
    let wheelLastVel = 0;
    let wheelReleaseTimer = 0;

    const releaseWheelOverscroll = () => {
      if (wheelReleaseTimer) {
        window.clearTimeout(wheelReleaseTimer);
        wheelReleaseTimer = 0;
      }
      if (wheelTarget) {
        releaseOverscrollTarget(wheelTarget, wheelLastVel);
        wheelTarget = null;
      }
      wheelRawPull = 0;
      wheelLastVel = 0;
    };

    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey || prefersReducedMotion() || isPinchZoomed()) return;
      const target = e.target instanceof Element ? e.target : null;
      if (!target || target.closest(OVERSCROLL_SKIP_SELECTOR)) return;

      const absX = Math.abs(e.deltaX);
      const absY = Math.abs(e.deltaY);
      if (absX < 1 && absY < 1) return;

      const isHoriz = absX > absY * 1.2;
      const resolved = isHoriz ? findHorizontalTarget(target) : findVerticalTarget(target);
      if (!resolved) return;

      const pullStep = -(isHoriz ? e.deltaX : e.deltaY);

      if (wheelTarget && wheelTarget.el !== resolved.el) {
        releaseWheelOverscroll();
      }

      if (!isAtBoundary(resolved, pullStep)) {
        if (wheelTarget && wheelTarget.el === resolved.el && wheelRawPull !== 0) {
          if (Math.sign(pullStep) !== Math.sign(wheelRawPull)) {
            resetOverscrollDom(wheelTarget.el);
            wheelTarget = null;
            wheelRawPull = 0;
            wheelLastVel = 0;
            if (wheelReleaseTimer) {
              window.clearTimeout(wheelReleaseTimer);
              wheelReleaseTimer = 0;
            }
          }
        }
        return;
      }

      const clampedStep = Math.max(-42, Math.min(42, pullStep * 0.46));
      wheelLastVel = Math.max(-3.5, Math.min(3.5, clampedStep / 18));
      if (wheelRawPull !== 0 && Math.sign(clampedStep) !== Math.sign(wheelRawPull)) {
        wheelRawPull = clampedStep;
      } else {
        wheelRawPull = Math.max(-180, Math.min(180, wheelRawPull + clampedStep));
      }

      wheelTarget = resolved;
      if (resolved.axis === "x") {
        const dampedX = appleRubberBand(wheelRawPull, 120, 0.22);
        applyOverscrollOffset(resolved, dampedX, 0);
      } else {
        const dampedY = appleRubberBand(wheelRawPull, 150, 0.25);
        applyOverscrollOffset(resolved, 0, dampedY);
      }

      if (wheelReleaseTimer) {
        window.clearTimeout(wheelReleaseTimer);
      }
      wheelReleaseTimer = window.setTimeout(releaseWheelOverscroll, WHEEL_IDLE_RELEASE_MS);
    };

    document.addEventListener("pointerdown", onPointerDown, { passive: true, capture: true });
    document.addEventListener("pointermove", onPointerMove, { passive: true, capture: true });
    document.addEventListener("pointerup", onPointerUpOrCancel, { passive: true, capture: true });
    document.addEventListener("pointercancel", onPointerUpOrCancel, { passive: true, capture: true });

    document.addEventListener("touchstart", onTouchStart, { passive: true });
    document.addEventListener("touchmove", onTouchMove, { passive: false });
    document.addEventListener("touchend", onTouchEnd, { passive: true });
    document.addEventListener("touchcancel", onTouchEnd, { passive: true });

    document.addEventListener("wheel", onWheel, { passive: true });

    return () => {
      clearPressedElement(true);
      abortTouchOverscroll();
      releaseWheelOverscroll();
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("pointermove", onPointerMove, true);
      document.removeEventListener("pointerup", onPointerUpOrCancel, true);
      document.removeEventListener("pointercancel", onPointerUpOrCancel, true);
      document.removeEventListener("touchstart", onTouchStart);
      document.removeEventListener("touchmove", onTouchMove);
      document.removeEventListener("touchend", onTouchEnd);
      document.removeEventListener("touchcancel", onTouchEnd);
      document.removeEventListener("wheel", onWheel);
    };
  }, []);

  return null;
}
