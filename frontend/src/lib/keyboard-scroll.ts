"use client";

import { usePathname } from "next/navigation";
import { useEffect, type RefObject } from "react";
import { isKeyboardModalityActive, syncViewportTopSurfaceColor } from "./popup-motion";

const PICKER_INPUT_TYPES = new Set([
  "date",
  "datetime-local",
  "month",
  "week",
  "time",
]);

const NON_TEXT_INPUT_TYPES = new Set([
  "checkbox",
  "radio",
  "button",
  "submit",
  "reset",
  "file",
  "range",
  "color",
  "hidden",
  "image",
  ...PICKER_INPUT_TYPES,
]);

/**
 * Kiểm tra phần tử có phải ô nhập liệu mở bàn phím ảo (input văn bản/số/tìm kiếm, textarea, contenteditable) hay không.
 * Lưu ý: `<select>` và `<input type="date" | "time" | ...>` mở bảng chọn gốc của hệ điều hành chứ không mở bàn phím gõ chữ,
 * nên tách riêng qua `isNativePickerElement` để không bật nhầm trạng thái `data-kb-open` gây đổi nền hộp thoại.
 */
export function isTextEntryElement(el: Element | null | undefined): el is HTMLElement {
  if (!(el instanceof HTMLElement)) return false;
  if (el.isContentEditable) return true;
  const tag = el.tagName;
  if (tag === "TEXTAREA") return true;
  if (tag === "INPUT") {
    const inputType = ((el as HTMLInputElement).type || "text").toLowerCase();
    return !NON_TEXT_INPUT_TYPES.has(inputType);
  }
  return false;
}

const STANDALONE_DISPLAY_MEDIA =
  "(display-mode: standalone), (display-mode: fullscreen), (display-mode: minimal-ui), (display-mode: window-controls-overlay)";

function isIosStandaloneWebApp(): boolean {
  if (typeof navigator === "undefined") return false;
  return (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

export function isStandaloneDisplayMode(): boolean {
  if (typeof window === "undefined") return false;
  if (isIosStandaloneWebApp()) return true;
  return typeof window.matchMedia === "function" && window.matchMedia(STANDALONE_DISPLAY_MEDIA).matches;
}

/**
 * Đồng bộ trạng thái môi trường hiển thị (`browser` so với ứng dụng `standalone` PWA)
 * và bù trừ lỗi hụt chiều cao `innerHeight` trên iOS WebKit Standalone lúc vừa mở từ màn hình chính
 * (khi `window.innerHeight` bị cắt hụt 20px-34px so với chiều cao vật lý của khung màn hình).
 */
function syncDisplayAndBottomEdgeVars(keyboardOpen: boolean): boolean {
  if (typeof window === "undefined") return false;
  const root = document.documentElement;
  const standalone = isStandaloneDisplayMode();
  const nextMode = standalone ? "standalone" : "browser";
  if (root.dataset.displayMode !== nextMode) {
    root.dataset.displayMode = nextMode;
  }

  const vv = window.visualViewport;
  if (!keyboardOpen && isIosStandaloneWebApp() && (!vv || vv.scale <= 1.02)) {
    const scrW = window.screen?.width || 0;
    const scrH = window.screen?.height || 0;
    if (scrW > 0 && scrH > 0) {
      const isPortrait =
        (typeof window.matchMedia === "function" && window.matchMedia("(orientation: portrait)").matches) ||
        window.innerHeight >= window.innerWidth;
      const expectedW = isPortrait ? Math.min(scrW, scrH) : Math.max(scrW, scrH);
      const expectedH = isPortrait ? Math.max(scrW, scrH) : Math.min(scrW, scrH);
      const shortfall = Math.round(expectedH - window.innerHeight);
      if (Math.abs(window.innerWidth - expectedW) <= 2 && shortfall >= 18 && shortfall <= 48) {
        root.style.setProperty("--pwa-bottom-bleed", `${shortfall}px`);
        return standalone;
      }
    }
  }

  root.style.setProperty("--pwa-bottom-bleed", "0px");
  return standalone;
}

function isNativePickerElement(el: Element | null | undefined): el is HTMLElement {
  if (!(el instanceof HTMLElement)) return false;
  if (el.tagName === "SELECT") return true;
  if (el.tagName === "INPUT") {
    const inputType = ((el as HTMLInputElement).type || "").toLowerCase();
    return PICKER_INPUT_TYPES.has(inputType);
  }
  return false;
}

function flushDialogSurfacePaint(panel: HTMLElement): void {
  if (!panel.isConnected) return;
  if (
    panel.dataset.animating === "true" ||
    panel.dataset.dragging === "true" ||
    panel.dataset.closing === "true"
  ) {
    return;
  }
  panel.style.transform = "";
  panel.style.willChange = "auto";
  panel.style.backfaceVisibility = "visible";
  panel.style.setProperty("-webkit-backface-visibility", "visible");
  void panel.offsetHeight;
}

function isScrollableY(el: HTMLElement): boolean {
  const overflowY = window.getComputedStyle(el).overflowY;
  return overflowY === "auto" || overflowY === "scroll" || overflowY === "overlay";
}

function findNearestScrollContainer(target: HTMLElement, boundary?: HTMLElement | null): HTMLElement | null {
  let el: HTMLElement | null = target.parentElement;
  while (el && el !== document.body && el !== document.documentElement) {
    if (
      ((el.classList.contains("modal-body") || el.classList.contains("pt-sheet-body")) && isScrollableY(el)) ||
      (isScrollableY(el) && el.scrollHeight > el.clientHeight + 1)
    ) {
      return el;
    }
    if (boundary && el === boundary) break;
    el = el.parentElement;
  }
  return null;
}

/**
 * Ước lượng tọa độ dọc của con trỏ soạn thảo bên trong `<textarea>` nhiều dòng
 * để khi người dùng gõ văn bản dài, dòng đang gõ luôn nằm trong vùng nhìn thấy.
 */
function resolveActiveTargetBand(field: HTMLElement, visibleHeight: number): { top: number; bottom: number } {
  const rect = field.getBoundingClientRect();
  const fieldWrap = field.closest(".form-group, .pt-field") as HTMLElement | null;
  const wrapTop = fieldWrap ? Math.min(fieldWrap.getBoundingClientRect().top, rect.top) : rect.top - 22;

  if (field instanceof HTMLTextAreaElement && rect.height > Math.max(110, visibleHeight * 0.56)) {
    const val = field.value || "";
    const caretPos = typeof field.selectionEnd === "number" ? field.selectionEnd : val.length;
    const beforeCaret = val.slice(0, caretPos);
    const currentLine = beforeCaret.split("\n").length - 1;
    const totalLines = Math.max(1, val.split("\n").length);
    const ratio = Math.min(1, Math.max(0, (currentLine + 0.85) / totalLines));
    const caretY = rect.top + Math.max(26, Math.min(rect.height - 8, ratio * rect.height));
    return {
      top: Math.max(wrapTop, caretY - 48),
      bottom: Math.min(rect.bottom + 8, caretY + 24),
    };
  }

  return { top: wrapTop, bottom: rect.bottom };
}

/**
 * Cuộn vùng chứa bên trong hộp thoại (hoặc trang chính) sao cho ô nhập liệu đang focus
 * nằm gọn trong khung nhìn phía trên bàn phím ảo, giữ nguyên thanh tiêu đề và thanh nút chân popup.
 */
export function ensureFieldVisible(
  field: HTMLElement,
  options?: {
    boundary?: HTMLElement | null;
    mode?: "focus" | "typing" | "pretap";
    keyboardOpen?: boolean;
  },
): void {
  if (typeof window === "undefined" || !field.isConnected) return;
  const vv = window.visualViewport;
  if (vv && vv.scale > 1.02) return;

  const mode = options?.mode ?? "focus";
  const isCoarse = window.matchMedia("(pointer: coarse)").matches;
  const kbOpen = Boolean(options?.keyboardOpen);

  const screenTop = vv ? vv.offsetTop : 0;
  const screenBottom = vv ? vv.offsetTop + vv.height : window.innerHeight;
  const scroller = findNearestScrollContainer(field, options?.boundary);

  if (scroller) {
    const scrollerRect = scroller.getBoundingClientRect();
    const siblingTopbar = scroller.parentElement?.querySelector(
      ":scope > .modal-topbar, :scope > .pt-sheet-topbar, :scope > .batch-qr-topbar",
    ) as HTMLElement | null;
    const effectiveScrollerTop = siblingTopbar
      ? Math.max(scrollerRect.top, siblingTopbar.getBoundingClientRect().bottom)
      : scrollerRect.top;
    const safeTop = Math.max(effectiveScrollerTop, screenTop) + 12;
    const safeBottom = Math.min(scrollerRect.bottom, screenBottom) - 14;
    const visibleHeight = safeBottom - safeTop;
    if (visibleHeight <= 44) return;

    const band = resolveActiveTargetBand(field, visibleHeight);
    const fieldRect = field.getBoundingClientRect();

    // Trước khi bàn phím kịp đẩy khung cố định của trình duyệt di động lên:
    // đưa ngay ô nằm ở nửa dưới màn hình lên vùng 1/4 trên của thân popup một cách tức thời (instant).
    if (mode === "pretap") {
      if (fieldRect.bottom > screenTop + (screenBottom - screenTop) * 0.44) {
        const targetTop = safeTop + Math.min(28, Math.max(8, visibleHeight * 0.08));
        const delta = band.top - targetTop;
        if (delta > 4) {
          scroller.scrollTop += delta;
        }
      }
      return;
    }

    if (mode === "typing") {
      if (band.bottom > safeBottom) {
        scroller.scrollTop += band.bottom - safeBottom + 16;
      } else if (band.top < safeTop && fieldRect.height > visibleHeight * 0.68) {
        scroller.scrollTop -= safeTop - band.top + 12;
      }
      return;
    }

    if (kbOpen || isCoarse) {
      const comfortAnchor = safeTop + Math.min(28, Math.max(8, visibleHeight * 0.1));
      const tooLow = band.bottom > safeBottom - 12 || fieldRect.top > safeTop + visibleHeight * 0.46;
      if (tooLow) {
        const desiredDelta =
          fieldRect.height <= visibleHeight * 0.72
            ? band.top - comfortAnchor
            : band.bottom - (safeBottom - 16);
        if (desiredDelta > 3) {
          scroller.scrollTop += desiredDelta;
        }
        return;
      }
    } else if (band.bottom > safeBottom - 12) {
      const delta = band.bottom - (safeBottom - 44);
      if (delta > 4) {
        scroller.scrollTo({ top: scroller.scrollTop + delta, behavior: "smooth" });
      }
      return;
    }

    if (band.top < safeTop) {
      const delta = safeTop - band.top + 8;
      if (delta > 3) {
        if (kbOpen || isCoarse) {
          scroller.scrollTop = Math.max(0, scroller.scrollTop - delta);
        } else {
          scroller.scrollTo({ top: Math.max(0, scroller.scrollTop - delta), behavior: "smooth" });
        }
      }
    }
    return;
  }

  // Biểu mẫu nằm trực tiếp trên trang chính (ngoài Modal/Sheet)
  const headerOffset = 68;
  const safeTop = screenTop + headerOffset;
  const safeBottom = screenBottom - 24;
  const visibleHeight = safeBottom - safeTop;
  if (visibleHeight <= 60) return;

  const band = resolveActiveTargetBand(field, visibleHeight);
  const fieldRect = field.getBoundingClientRect();

  if (mode === "typing") {
    if (band.bottom > safeBottom) {
      window.scrollBy({ top: band.bottom - safeBottom + 20, behavior: "auto" });
    }
    return;
  }

  if (kbOpen || isCoarse) {
    const comfortAnchor = safeTop + Math.min(36, Math.max(10, visibleHeight * 0.14));
    if (band.bottom > safeBottom - 16 || fieldRect.top > safeTop + visibleHeight * 0.52) {
      const delta =
        fieldRect.height <= visibleHeight * 0.72
          ? band.top - comfortAnchor
          : band.bottom - (safeBottom - 24);
      if (delta > 4) {
        window.scrollBy({ top: delta, behavior: "auto" });
      }
      return;
    }
  } else if (band.bottom > safeBottom - 12) {
    window.scrollBy({ top: band.bottom - (safeBottom - 48), behavior: "smooth" });
    return;
  }

  if (band.top < safeTop) {
    window.scrollBy({ top: band.top - safeTop - 10, behavior: kbOpen ? "auto" : "smooth" });
  }
}

/**
 * Neo chặt hộp thoại (Modal / Drawer / Bottom Sheet) khớp chính xác với khung hiển thị thực tế (`visualViewport`)
 * phía trên bàn phím di động:
 * - Ngăn trình duyệt di động đẩy trôi cả khối popup lên cao làm lộ trang nền phía sau.
 * - Giữ thanh tiêu đề ở cạnh trên và thanh nút hành động (`.modal-footer`) nằm ngay sát trên bàn phím.
 * - Đưa ô nhập liệu ở cuối biểu mẫu (như Khuyến cáo nhà nông) vào giữa vùng thân cuộn của popup.
 */
export function useDialogKeyboardViewport(
  backdropRef: RefObject<HTMLElement | null>,
  panelRef: RefObject<HTMLElement | null>,
  isClosingRef?: RefObject<boolean>,
): void {
  useEffect(() => {
    if (typeof window === "undefined") return;
    const backdrop = backdropRef.current;
    const panel = panelRef.current;
    if (!backdrop || !panel) return;

    const vv = window.visualViewport;
    // Theo dõi chiều cao chuẩn khi chưa mở bàn phím; tự động cập nhật lại khi không còn focus ô gõ chữ
    // để việc thu phóng cửa sổ hoặc ẩn/hiện thanh địa chỉ không làm kẹt trạng thái bàn phím.
    let baselineHeight = Math.max(
      window.innerHeight,
      document.documentElement.clientHeight,
      vv ? vv.height : 0,
    );
    let kbOpen = false;
    let focusTimers: number[] = [];
    let settleRaf = 0;
    let touchStartPos: { x: number; y: number; target: HTMLElement | null } | null = null;

    const clearFocusTimers = () => {
      for (let i = 0; i < focusTimers.length; i++) {
        window.clearTimeout(focusTimers[i]);
      }
      focusTimers = [];
      if (settleRaf) {
        window.cancelAnimationFrame(settleRaf);
        settleRaf = 0;
      }
    };

    const clearViewportStyles = () => {
      const hadKbAttr = kbOpen || backdrop.dataset.kbOpen === "true";
      kbOpen = false;
      delete backdrop.dataset.kbOpen;
      backdrop.style.removeProperty("--vv-height");
      backdrop.style.removeProperty("--vv-top");
      backdrop.style.removeProperty("--kb-full-height");
      backdrop.style.removeProperty("--kb-inset");
      if (hadKbAttr) {
        flushDialogSurfacePaint(panel);
      }
    };

    const syncBrowserBottomOcclusion = () => {
      if (!vv || vv.scale > 1.02 || isStandaloneDisplayMode()) {
        backdrop.style.removeProperty("--browser-bottom-occluded");
        return;
      }
      const isCoarse = typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;
      if (!isCoarse) {
        backdrop.style.removeProperty("--browser-bottom-occluded");
        return;
      }
      const prevOccluded = Number.parseFloat(backdrop.style.getPropertyValue("--browser-bottom-occluded")) || 0;
      const rect = backdrop.getBoundingClientRect();
      if (rect.height <= 0) return;
      const rawFixedBottom = rect.bottom + prevOccluded;
      const visibleBottom = vv.offsetTop + vv.height;
      const occluded = Math.round(rawFixedBottom - visibleBottom);
      if (occluded >= 4 && occluded <= 84) {
        backdrop.style.setProperty("--browser-bottom-occluded", `${occluded}px`);
      } else if (prevOccluded !== 0) {
        backdrop.style.removeProperty("--browser-bottom-occluded");
      }
    };

    const syncViewport = () => {
      if (isClosingRef?.current || panel.dataset.closing === "true") return;
      if (!vv || vv.scale > 1.02) {
        if (kbOpen || backdrop.dataset.kbOpen === "true") clearViewportStyles();
        backdrop.style.removeProperty("--browser-bottom-occluded");
        return;
      }

      const active = document.activeElement;
      const focusedInside = isTextEntryElement(active) && panel.contains(active);

      if (!focusedInside && vv.offsetTop <= 1) {
        baselineHeight = Math.max(
          window.innerHeight,
          document.documentElement.clientHeight,
          vv.height,
        );
      } else {
        baselineHeight = Math.max(
          baselineHeight,
          window.innerHeight,
          document.documentElement.clientHeight,
          vv.height,
        );
      }

      const kbInset = Math.max(0, Math.round(baselineHeight - vv.height));
      const heightDrop = Math.max(baselineHeight - vv.height, window.innerHeight - vv.height);
      const viewportShifted = vv.offsetTop > 2 || heightDrop > 88;
      const nextKbOpen = focusedInside && viewportShifted;
      syncDisplayAndBottomEdgeVars(nextKbOpen);

      if (nextKbOpen) {
        kbOpen = true;
        backdrop.dataset.kbOpen = "true";
        backdrop.style.removeProperty("--browser-bottom-occluded");
        backdrop.style.setProperty("--vv-height", `${Math.round(vv.height)}px`);
        backdrop.style.setProperty("--vv-top", `${Math.max(0, Math.round(vv.offsetTop))}px`);
        backdrop.style.setProperty("--kb-full-height", `${Math.round(baselineHeight)}px`);
        backdrop.style.setProperty("--kb-inset", `${kbInset}px`);
      } else {
        clearViewportStyles();
        if (!focusedInside) {
          syncBrowserBottomOcclusion();
        }
      }

      if (focusedInside && isTextEntryElement(active)) {
        ensureFieldVisible(active, {
          boundary: panel,
          mode: "focus",
          keyboardOpen: nextKbOpen,
        });
      }
    };

    // Theo dõi liên tục từng khung hình trong 380ms lúc bàn phím di động đang trượt lên
    const startFrameTracking = (target: HTMLElement) => {
      const startMs = performance.now();
      const tick = (now: number) => {
        if (isClosingRef?.current || document.activeElement !== target) {
          settleRaf = 0;
          return;
        }
        syncViewport();
        if (now - startMs < 400) {
          settleRaf = window.requestAnimationFrame(tick);
        } else {
          settleRaf = 0;
        }
      };
      if (settleRaf) window.cancelAnimationFrame(settleRaf);
      settleRaf = window.requestAnimationFrame(tick);
    };

    // Chặn trước hành vi tự đẩy trôi toàn bộ popup của iOS Safari / Android khi chạm vào ô cuối trang:
    // Ngay khoảnh khắc nhấc ngón tay chạm nhẹ (tap < 8px) vào ô nhập liệu ở nửa dưới màn hình,
    // cuộn tức thời thân `.modal-body` đưa ô đó lên nửa trên TRƯỚC KHI sự kiện `focus` kích hoạt bàn phím!
    const onTouchStart = (event: TouchEvent) => {
      if (event.touches.length !== 1) {
        touchStartPos = null;
        return;
      }
      const rawTarget = event.target instanceof Element ? event.target : null;
      const field = rawTarget?.closest('input, textarea, select, [contenteditable="true"]') ?? null;
      if (isTextEntryElement(field) && panel.contains(field)) {
        touchStartPos = {
          x: event.touches[0].clientX,
          y: event.touches[0].clientY,
          target: field,
        };
      } else {
        touchStartPos = null;
      }
    };

    const onTouchEnd = (event: TouchEvent) => {
      if (!touchStartPos || !touchStartPos.target) return;
      const changed = event.changedTouches[0];
      const { x, y, target } = touchStartPos;
      touchStartPos = null;
      if (!changed) return;
      if (Math.abs(changed.clientX - x) < 9 && Math.abs(changed.clientY - y) < 9) {
        ensureFieldVisible(target, {
          boundary: panel,
          mode: "pretap",
          keyboardOpen: true,
        });
      }
    };

    const onFocusIn = (event: FocusEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (!isTextEntryElement(target) || !panel.contains(target)) return;
      clearFocusTimers();
      ensureFieldVisible(target, {
        boundary: panel,
        mode: "pretap",
        keyboardOpen: true,
      });
      syncViewport();
      startFrameTracking(target);

      const delays = [120, 260, 440];
      for (let i = 0; i < delays.length; i++) {
        focusTimers.push(
          window.setTimeout(() => {
            if (document.activeElement !== target || isClosingRef?.current) return;
            syncViewport();
          }, delays[i]),
        );
      }
    };

    const onFocusOut = () => {
      clearFocusTimers();
      const settleDelays = [80, 240, 420];
      for (let i = 0; i < settleDelays.length; i++) {
        focusTimers.push(
          window.setTimeout(() => {
            if (isClosingRef?.current) return;
            const active = document.activeElement;
            if (!isTextEntryElement(active) || !panel.contains(active)) {
              clearViewportStyles();
              flushDialogSurfacePaint(panel);
            } else {
              syncViewport();
            }
          }, settleDelays[i]),
        );
      }
    };

    const onPickerChange = (event: Event) => {
      const target = event.target instanceof Element ? event.target : null;
      if (!isNativePickerElement(target) || !panel.contains(target)) return;
      if (!isKeyboardModalityActive()) {
        window.requestAnimationFrame(() => {
          if (document.activeElement === target && !isClosingRef?.current) {
            target.blur();
          }
          clearViewportStyles();
          flushDialogSurfacePaint(panel);
        });
      }
    };

    const onInput = (event: Event) => {
      const target = event.target instanceof Element ? event.target : null;
      if (!isTextEntryElement(target) || !panel.contains(target)) return;
      window.requestAnimationFrame(() => {
        ensureFieldVisible(target, {
          boundary: panel,
          mode: "typing",
          keyboardOpen: kbOpen,
        });
      });
    };

    const onOrientationChange = () => {
      baselineHeight = 0;
      window.setTimeout(() => {
        baselineHeight = Math.max(window.innerHeight, vv ? vv.height : 0);
        syncViewport();
      }, 180);
    };

    syncViewport();
    const initViewportRaf = window.requestAnimationFrame(syncViewport);

    panel.addEventListener("touchstart", onTouchStart, { passive: true });
    panel.addEventListener("touchend", onTouchEnd, { passive: true });
    panel.addEventListener("focusin", onFocusIn);
    panel.addEventListener("focusout", onFocusOut);
    panel.addEventListener("change", onPickerChange);
    panel.addEventListener("input", onInput);
    vv?.addEventListener("resize", syncViewport);
    vv?.addEventListener("scroll", syncViewport);
    window.addEventListener("resize", syncViewport);
    window.addEventListener("orientationchange", onOrientationChange);

    return () => {
      window.cancelAnimationFrame(initViewportRaf);
      clearFocusTimers();
      panel.removeEventListener("touchstart", onTouchStart);
      panel.removeEventListener("touchend", onTouchEnd);
      panel.removeEventListener("focusin", onFocusIn);
      panel.removeEventListener("focusout", onFocusOut);
      panel.removeEventListener("change", onPickerChange);
      panel.removeEventListener("input", onInput);
      vv?.removeEventListener("resize", syncViewport);
      vv?.removeEventListener("scroll", syncViewport);
      window.removeEventListener("resize", syncViewport);
      window.removeEventListener("orientationchange", onOrientationChange);
      backdrop.style.removeProperty("--browser-bottom-occluded");
      clearViewportStyles();
    };
  }, [backdropRef, panelRef, isClosingRef]);
}

/**
 * Bảo vệ tự động cho các biểu mẫu nằm trực tiếp trên trang chính (ngoài Modal/Sheet),
 * đảm bảo các ô nhập liệu ở cuối trang luôn cuộn lên trên bàn phím ảo khi bấm vào hoặc đang gõ.
 */
export function KeyboardScrollGuard() {
  const pathname = usePathname();

  useEffect(() => {
    syncViewportTopSurfaceColor();
    const raf = window.requestAnimationFrame(syncViewportTopSurfaceColor);
    return () => window.cancelAnimationFrame(raf);
  }, [pathname]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const vv = window.visualViewport;
    let maxViewportHeight = Math.max(window.innerHeight, vv ? vv.height : 0);
    let timers: number[] = [];
    let surfaceRaf = 0;

    const scheduleTopSurfaceSync = () => {
      syncViewportTopSurfaceColor();
      if (surfaceRaf) window.cancelAnimationFrame(surfaceRaf);
      surfaceRaf = window.requestAnimationFrame(() => {
        surfaceRaf = 0;
        syncViewportTopSurfaceColor();
      });
    };

    const bodyChildObserver =
      typeof MutationObserver !== "undefined" && document.body
        ? new MutationObserver(() => {
            scheduleTopSurfaceSync();
          })
        : null;
    if (bodyChildObserver && document.body) {
      bodyChildObserver.observe(document.body, { childList: true });
    }

    const clearTimers = () => {
      for (let i = 0; i < timers.length; i++) {
        window.clearTimeout(timers[i]);
      }
      timers = [];
    };

    const isInsideDialog = (el: Element) =>
      Boolean(el.closest('[role="dialog"], [aria-modal="true"]'));

    const isKbOpenNow = () => {
      if (!vv || vv.scale > 1.02) return false;
      const active = document.activeElement;
      const textFocused = isTextEntryElement(active);
      const currentMax = Math.max(window.innerHeight, vv.height);
      if (!textFocused && vv.offsetTop <= 1 && Math.abs(window.innerHeight - vv.height) <= 12) {
        maxViewportHeight = currentMax;
        return false;
      }
      maxViewportHeight = Math.max(maxViewportHeight, currentMax);
      return textFocused && Math.max(maxViewportHeight - vv.height, window.innerHeight - vv.height) > 85;
    };

    const onFocusIn = (event: FocusEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (!isTextEntryElement(target) || isInsideDialog(target)) return;
      clearTimers();
      const delays = [60, 200, 360];
      for (let i = 0; i < delays.length; i++) {
        timers.push(
          window.setTimeout(() => {
            if (document.activeElement !== target) return;
            ensureFieldVisible(target, { mode: "focus", keyboardOpen: isKbOpenNow() });
          }, delays[i]),
        );
      }
    };

    const onFocusOut = () => {
      clearTimers();
      timers.push(
        window.setTimeout(() => {
          syncRootViewportVars();
        }, 320),
      );
    };

    const onInput = (event: Event) => {
      const target = event.target instanceof Element ? event.target : null;
      if (!isTextEntryElement(target) || isInsideDialog(target)) return;
      window.requestAnimationFrame(() => {
        ensureFieldVisible(target, { mode: "typing", keyboardOpen: isKbOpenNow() });
      });
    };

    const syncRootViewportVars = () => {
      const root = document.documentElement;
      const kbActive = isKbOpenNow();
      syncDisplayAndBottomEdgeVars(kbActive);
      const clientW = root.clientWidth || window.innerWidth;
      if (clientW > 0) {
        root.style.setProperty("--app-vw", `${Math.round(clientW)}px`);
      }
      if (!kbActive) {
        const visibleH = vv && vv.scale <= 1.02 ? vv.height : window.innerHeight;
        if (visibleH > 0) {
          root.style.setProperty("--app-vh", `${Math.round(visibleH)}px`);
        }
      }
      syncViewportTopSurfaceColor();
    };

    const standaloneMql =
      typeof window.matchMedia === "function" ? window.matchMedia(STANDALONE_DISPLAY_MEDIA) : null;
    const onDisplayModeChange = () => {
      syncRootViewportVars();
    };
    standaloneMql?.addEventListener?.("change", onDisplayModeChange);

    syncRootViewportVars();
    const initRaf = window.requestAnimationFrame(syncRootViewportVars);
    const settleTimerA = window.setTimeout(syncRootViewportVars, 150);
    const settleTimerB = window.setTimeout(syncRootViewportVars, 380);

    const onViewportResize = () => {
      if (vv && vv.scale <= 1.02) {
        maxViewportHeight = Math.max(maxViewportHeight, window.innerHeight, vv.height);
      }
      syncRootViewportVars();
      const active = document.activeElement;
      if (!isTextEntryElement(active) || isInsideDialog(active)) return;
      ensureFieldVisible(active, { mode: "focus", keyboardOpen: isKbOpenNow() });
    };

    const onOrientationChange = () => {
      maxViewportHeight = 0;
      syncRootViewportVars();
      window.setTimeout(() => {
        maxViewportHeight = Math.max(window.innerHeight, vv ? vv.height : 0);
        syncRootViewportVars();
      }, 180);
      window.setTimeout(syncRootViewportVars, 380);
    };

    const onPickerInputClick = (event: MouseEvent) => {
      if (event.defaultPrevented) return;
      const rawTarget = event.target instanceof Element ? event.target : null;
      const input = rawTarget?.closest("input") as HTMLInputElement | null;
      if (!input || input.disabled || input.readOnly) return;
      const inputType = (input.type || "").toLowerCase();
      if (!PICKER_INPUT_TYPES.has(inputType)) return;
      if (typeof input.showPicker !== "function") return;

      // Khi bấm thẳng vào vùng icon lịch sát mép phải, trình duyệt đã tự mở/đóng lịch gốc.
      if (event.detail > 0) {
        const rect = input.getBoundingClientRect();
        if (rect.width > 64 && event.clientX >= rect.right - 30) {
          return;
        }
      }

      try {
        input.showPicker();
      } catch {
        // Bỏ qua nếu môi trường WebView không hỗ trợ showPicker()
      }
    };

    document.addEventListener("click", onPickerInputClick);
    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("focusout", onFocusOut);
    document.addEventListener("input", onInput);
    document.addEventListener("fullscreenchange", syncRootViewportVars);
    document.addEventListener("webkitfullscreenchange", syncRootViewportVars);
    vv?.addEventListener("resize", onViewportResize);
    window.addEventListener("resize", syncRootViewportVars);
    window.addEventListener("pageshow", syncRootViewportVars);
    window.addEventListener("orientationchange", onOrientationChange);

    return () => {
      clearTimers();
      if (surfaceRaf) window.cancelAnimationFrame(surfaceRaf);
      bodyChildObserver?.disconnect();
      window.cancelAnimationFrame(initRaf);
      window.clearTimeout(settleTimerA);
      window.clearTimeout(settleTimerB);
      standaloneMql?.removeEventListener?.("change", onDisplayModeChange);
      document.removeEventListener("click", onPickerInputClick);
      document.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("focusout", onFocusOut);
      document.removeEventListener("input", onInput);
      document.removeEventListener("fullscreenchange", syncRootViewportVars);
      document.removeEventListener("webkitfullscreenchange", syncRootViewportVars);
      vv?.removeEventListener("resize", onViewportResize);
      window.removeEventListener("resize", syncRootViewportVars);
      window.removeEventListener("pageshow", syncRootViewportVars);
      window.removeEventListener("orientationchange", onOrientationChange);
    };
  }, []);

  return null;
}
