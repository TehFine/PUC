"use client";

import { usePathname } from "next/navigation";
import { useEffect, type RefObject } from "react";
import { PUC_URL_SYNC_EVENT } from "./back-navigation";
import {
  isKeyboardModalityActive,
  TOP_SURFACE_WATCH_SELECTOR,
  syncViewportTopSurfaceColor,
} from "./popup-motion";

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
 * Đồng bộ thuộc tính môi trường hiển thị (`browser` so với ứng dụng `standalone` PWA) lên thẻ `<html>`.
 * Lưu ý: Trên iOS Standalone (`statusBarStyle: "default"`), phần chênh lệch 44px-54px giữa `screen.height`
 * và `window.innerHeight` nằm ở thanh trạng thái gốc phía trên cùng, còn `bottom: 0` của WebView đã chạm sát
 * mép đáy vật lý của màn hình — tuyệt đối không được gán `bottom` âm kẻo đẩy thanh nút chân popup tràn khỏi màn hình.
 */
function syncDisplayModeAttr(): boolean {
  if (typeof window === "undefined") return false;
  const root = document.documentElement;
  const standalone = isStandaloneDisplayMode();
  const nextMode = standalone ? "standalone" : "browser";
  if (root.dataset.displayMode !== nextMode) {
    root.dataset.displayMode = nextMode;
  }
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

let lastKnownClosedViewportHeight = 0;
let caretMirrorEl: HTMLDivElement | null = null;
let caretMarkerEl: HTMLSpanElement | null = null;

const MIRROR_STYLE_PROPS = [
  "direction",
  "fontFamily",
  "fontSize",
  "fontWeight",
  "fontStyle",
  "fontVariantNumeric",
  "letterSpacing",
  "lineHeight",
  "textTransform",
  "wordSpacing",
  "textIndent",
  "tabSize",
  "paddingTop",
  "paddingRight",
  "paddingBottom",
  "paddingLeft",
] as const;

function getCaretMirrorNodes(): { mirror: HTMLDivElement; marker: HTMLSpanElement } | null {
  if (typeof document === "undefined" || !document.body) return null;
  if (!caretMirrorEl || !caretMirrorEl.isConnected || !caretMarkerEl) {
    const mirror = document.createElement("div");
    mirror.setAttribute("aria-hidden", "true");
    mirror.style.position = "fixed";
    mirror.style.top = "0";
    mirror.style.left = "-9999px";
    mirror.style.visibility = "hidden";
    mirror.style.pointerEvents = "none";
    mirror.style.zIndex = "-1";
    mirror.style.boxSizing = "border-box";
    mirror.style.border = "0";
    mirror.style.margin = "0";
    mirror.style.whiteSpace = "pre-wrap";
    mirror.style.overflowWrap = "break-word";
    mirror.style.wordBreak = "break-word";
    mirror.style.overflow = "hidden";

    const marker = document.createElement("span");
    marker.style.display = "inline-block";
    marker.style.width = "0";
    marker.style.padding = "0";
    marker.style.border = "0";
    marker.textContent = "\u200b";

    document.body.appendChild(mirror);
    caretMirrorEl = mirror;
    caretMarkerEl = marker;
  }
  return { mirror: caretMirrorEl, marker: caretMarkerEl };
}

/**
 * Đo chính xác tọa độ pixel dòng con trỏ đang gõ bên trong `<textarea>`
 * (hỗ trợ cả dòng tự xuống hàng mềm lẫn ký tự xuống dòng `\n` và cuộn nội bộ của `<textarea>`).
 */
function measureTextareaCaretBand(
  field: HTMLTextAreaElement,
  rect: DOMRect,
  wrapTop: number,
): { top: number; bottom: number; caretOnly: boolean } | null {
  if (field.clientWidth <= 0) return null;
  const nodes = getCaretMirrorNodes();
  if (!nodes) return null;

  const { mirror, marker } = nodes;
  const cs = window.getComputedStyle(field);
  mirror.style.width = `${field.clientWidth}px`;
  for (let i = 0; i < MIRROR_STYLE_PROPS.length; i++) {
    const prop = MIRROR_STYLE_PROPS[i];
    mirror.style[prop] = cs[prop];
  }

  const val = field.value || "";
  const caretPos = typeof field.selectionEnd === "number" ? field.selectionEnd : val.length;
  mirror.textContent = val.slice(0, caretPos);
  marker.textContent = "\u200b";
  mirror.appendChild(marker);

  const caretOffsetTop = marker.offsetTop;
  const lineHeight =
    Number.parseFloat(cs.lineHeight) ||
    Math.round((Number.parseFloat(cs.fontSize) || 14.5) * 1.42);

  // Xóa trắng ngay nội dung đo tạm để không giữ dữ liệu người dùng trong DOM ẩn
  mirror.textContent = "";

  // Nếu bản thân `<textarea>` chạm ngưỡng max-height và có thanh cuộn riêng, giữ con trỏ luôn lộ rõ bên trong ô
  if (field.scrollHeight > field.clientHeight + 2) {
    const padBottom = Number.parseFloat(cs.paddingBottom) || 10;
    const minVisibleBottom = caretOffsetTop + lineHeight + padBottom;
    if (minVisibleBottom > field.scrollTop + field.clientHeight) {
      field.scrollTop = minVisibleBottom - field.clientHeight;
    } else if (caretOffsetTop < field.scrollTop + 6) {
      field.scrollTop = Math.max(0, caretOffsetTop - 6);
    }
  }

  const caretViewportTop = rect.top + field.clientTop + (caretOffsetTop - field.scrollTop);
  const caretViewportBottom = caretViewportTop + lineHeight;

  return {
    top: Math.max(wrapTop, caretViewportTop - 28),
    bottom: Math.min(rect.bottom + 10, caretViewportBottom + 14),
    caretOnly: true,
  };
}

/**
 * Xác định dải tọa độ dọc cần giữ trong vùng nhìn thấy phía trên bàn phím ảo.
 */
function resolveActiveTargetBand(
  field: HTMLElement,
  visibleHeight: number,
  mode: "focus" | "typing" | "pretap",
): { top: number; bottom: number; caretOnly: boolean } {
  const rect = field.getBoundingClientRect();
  const fieldWrap = field.closest(".form-group, .pt-field") as HTMLElement | null;
  const wrapTop = fieldWrap ? Math.min(fieldWrap.getBoundingClientRect().top, rect.top) : rect.top - 22;

  if (
    field instanceof HTMLTextAreaElement &&
    (mode === "typing" || rect.height > Math.max(104, visibleHeight * 0.52))
  ) {
    const measured = measureTextareaCaretBand(field, rect, wrapTop);
    if (measured) return measured;
  }

  return { top: wrapTop, bottom: rect.bottom, caretOnly: false };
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
    const safeBottom = Math.min(scrollerRect.bottom, screenBottom) - 18;
    const visibleHeight = safeBottom - safeTop;
    if (visibleHeight <= 44) return;

    const band = resolveActiveTargetBand(field, visibleHeight, mode);
    const fieldRect = field.getBoundingClientRect();

    // Trước khi bàn phím kịp đẩy khung cố định của trình duyệt di động lên:
    // đưa ngay ô nằm ở nửa dưới màn hình lên vùng 1/4 trên của thân popup một cách tức thời (instant).
    if (mode === "pretap") {
      if (fieldRect.bottom > screenTop + (screenBottom - screenTop) * 0.44) {
        const targetTop = safeTop + Math.min(24, Math.max(8, visibleHeight * 0.08));
        const delta = band.top - targetTop;
        if (delta > 4) {
          scroller.scrollTop += delta;
        }
      }
      return;
    }

    if (mode === "typing") {
      const typingBottomGuard = safeBottom - 18;
      if (band.bottom > typingBottomGuard) {
        scroller.scrollTop += band.bottom - typingBottomGuard + 14;
      } else if (band.top < safeTop && (band.caretOnly || fieldRect.height > visibleHeight * 0.62)) {
        scroller.scrollTop = Math.max(0, scroller.scrollTop - (safeTop - band.top + 10));
      }
      return;
    }

    if (kbOpen || isCoarse) {
      const comfortAnchor = safeTop + Math.min(24, Math.max(8, visibleHeight * 0.08));
      if (band.caretOnly) {
        if (band.bottom > safeBottom - 18) {
          scroller.scrollTop += band.bottom - (safeBottom - 26);
          return;
        }
        if (band.top < safeTop) {
          scroller.scrollTop = Math.max(0, scroller.scrollTop - (safeTop - band.top + 10));
          return;
        }
        if (fieldRect.top > safeTop + visibleHeight * 0.42 && fieldRect.height <= visibleHeight * 0.68) {
          const delta = fieldRect.top - comfortAnchor;
          if (delta > 3) scroller.scrollTop += delta;
        }
        return;
      }

      const tooLow = band.bottom > safeBottom - 14 || fieldRect.top > safeTop + visibleHeight * 0.42;
      if (tooLow) {
        const desiredDelta =
          fieldRect.height <= visibleHeight * 0.68
            ? band.top - comfortAnchor
            : band.bottom - (safeBottom - 22);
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

  const band = resolveActiveTargetBand(field, visibleHeight, mode);
  const fieldRect = field.getBoundingClientRect();

  if (mode === "typing") {
    if (band.bottom > safeBottom - 16) {
      window.scrollBy({ top: band.bottom - (safeBottom - 24), behavior: "auto" });
    } else if (band.top < safeTop && band.caretOnly) {
      window.scrollBy({ top: band.top - safeTop - 10, behavior: "auto" });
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
      lastKnownClosedViewportHeight,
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

    const isCenteredPopupPanel = () =>
      (panel.classList.contains("modal-confirm-sheet") &&
        !panel.classList.contains("broadcast-notice-modal")) ||
      (window.innerWidth >= 760 &&
        !panel.classList.contains("is-drawer") &&
        !panel.classList.contains("pt-visual-picker-sheet") &&
        !panel.classList.contains("broadcast-notice-modal"));

    const clearViewportStyles = () => {
      const hadKbAttr = kbOpen || backdrop.dataset.kbOpen === "true";
      kbOpen = false;
      delete backdrop.dataset.kbOpen;
      backdrop.style.removeProperty("--vv-height");
      backdrop.style.removeProperty("--vv-top");
      backdrop.style.removeProperty("--kb-full-height");
      backdrop.style.removeProperty("--kb-inset");
      backdrop.style.removeProperty("--kb-shift-y");
      if (hadKbAttr && !isCenteredPopupPanel()) {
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
        if (!isTextEntryElement(active)) {
          lastKnownClosedViewportHeight = Math.max(lastKnownClosedViewportHeight, baselineHeight);
        }
      } else {
        baselineHeight = Math.max(
          baselineHeight,
          lastKnownClosedViewportHeight,
          window.innerHeight,
          document.documentElement.clientHeight,
          vv.height,
        );
      }

      const kbInset = Math.max(0, Math.round(baselineHeight - vv.height));
      const heightDrop = Math.max(baselineHeight - vv.height, window.innerHeight - vv.height);
      const viewportShifted = vv.offsetTop > 2 || heightDrop > 88;
      const nextKbOpen = focusedInside && viewportShifted;
      syncDisplayModeAttr();

      if (nextKbOpen) {
        kbOpen = true;
        backdrop.dataset.kbOpen = "true";
        backdrop.style.removeProperty("--browser-bottom-occluded");
        backdrop.style.setProperty("--vv-height", `${Math.round(vv.height)}px`);
        backdrop.style.setProperty("--vv-top", `${Math.max(0, Math.round(vv.offsetTop))}px`);
        backdrop.style.setProperty("--kb-full-height", `${Math.round(baselineHeight)}px`);
        backdrop.style.setProperty("--kb-inset", `${kbInset}px`);

        if (isCenteredPopupPanel()) {
          const maxAllowedH = Math.max(160, Math.round(vv.height - 24));
          const naturalPanelH =
            panel.offsetHeight > 0
              ? Math.min(panel.offsetHeight, maxAllowedH)
              : Math.min(360, maxAllowedH);
          const unshiftedTop = (baselineHeight - naturalPanelH) / 2;
          const unshiftedBottom = unshiftedTop + naturalPanelH;
          const desiredMaxBottom = vv.height - 10;
          let shiftY = Math.min(0, Math.round(desiredMaxBottom - unshiftedBottom));
          if (unshiftedTop + shiftY < 12) {
            shiftY = Math.round(12 - unshiftedTop);
          }
          backdrop.style.setProperty("--kb-shift-y", `${shiftY}px`);
        } else {
          backdrop.style.removeProperty("--kb-shift-y");
        }
      } else {
        clearViewportStyles();
        if (!focusedInside && !isTextEntryElement(active)) {
          syncBrowserBottomOcclusion();
        }
      }

      if (focusedInside && isTextEntryElement(active)) {
        const bodyScroller = panel.querySelector<HTMLElement>(":scope > .modal-body, :scope > .pt-sheet-body");
        const skipNonOverflowingCentered =
          isCenteredPopupPanel() &&
          Boolean(bodyScroller && bodyScroller.scrollHeight <= bodyScroller.clientHeight + 2);
        if (!skipNonOverflowingCentered) {
          ensureFieldVisible(active, {
            boundary: panel,
            mode: "focus",
            keyboardOpen: nextKbOpen,
          });
        }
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
        if (!isCenteredPopupPanel()) {
          ensureFieldVisible(target, {
            boundary: panel,
            mode: "pretap",
            keyboardOpen: true,
          });
        }
      }
    };

    const onFocusIn = (event: FocusEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (!isTextEntryElement(target) || !panel.contains(target)) return;
      clearFocusTimers();
      if (!isCenteredPopupPanel()) {
        ensureFieldVisible(target, {
          boundary: panel,
          mode: "pretap",
          keyboardOpen: true,
        });
      }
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
              if (!isCenteredPopupPanel() || i === settleDelays.length - 1) {
                flushDialogSurfacePaint(panel);
              }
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

    const scheduleTypingEnsure = (target: HTMLElement) => {
      window.requestAnimationFrame(() => {
        if (document.activeElement !== target || isClosingRef?.current) return;
        ensureFieldVisible(target, {
          boundary: panel,
          mode: "typing",
          keyboardOpen: kbOpen,
        });
        // Chạy thêm 1 nhịp sau khi React useLayoutEffect / field-sizing cập nhật chiều cao <textarea>
        window.requestAnimationFrame(() => {
          if (document.activeElement !== target || isClosingRef?.current) return;
          ensureFieldVisible(target, {
            boundary: panel,
            mode: "typing",
            keyboardOpen: kbOpen,
          });
        });
      });
    };

    const onInput = (event: Event) => {
      const target = event.target instanceof Element ? event.target : null;
      if (!isTextEntryElement(target) || !panel.contains(target)) return;
      scheduleTypingEnsure(target);
    };

    const onKeyUp = (event: KeyboardEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (!(target instanceof HTMLTextAreaElement) || !panel.contains(target)) return;
      if (
        event.key === "Enter" ||
        event.key === "ArrowDown" ||
        event.key === "ArrowUp" ||
        event.key === "ArrowLeft" ||
        event.key === "ArrowRight"
      ) {
        scheduleTypingEnsure(target);
      }
    };

    const onOrientationChange = () => {
      baselineHeight = 0;
      lastKnownClosedViewportHeight = 0;
      window.setTimeout(() => {
        baselineHeight = Math.max(window.innerHeight, vv ? vv.height : 0);
        lastKnownClosedViewportHeight = baselineHeight;
        syncViewport();
      }, 180);
    };

    const isCoarsePointer =
      typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;
    if (isCoarsePointer || isTextEntryElement(document.activeElement)) {
      syncViewport();
    }
    const initViewportRaf =
      isCoarsePointer || isTextEntryElement(document.activeElement)
        ? window.requestAnimationFrame(syncViewport)
        : 0;

    const panelResizeObserver =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => {
          if (kbOpen && isCenteredPopupPanel()) {
            syncViewport();
          }
        })
        : null;
    panelResizeObserver?.observe(panel);

    panel.addEventListener("touchstart", onTouchStart, { passive: true });
    panel.addEventListener("touchend", onTouchEnd, { passive: true });
    panel.addEventListener("focusin", onFocusIn);
    panel.addEventListener("focusout", onFocusOut);
    panel.addEventListener("change", onPickerChange);
    panel.addEventListener("input", onInput);
    panel.addEventListener("keyup", onKeyUp);
    vv?.addEventListener("resize", syncViewport);
    vv?.addEventListener("scroll", syncViewport);
    window.addEventListener("resize", syncViewport);
    window.addEventListener("orientationchange", onOrientationChange);

    return () => {
      panelResizeObserver?.disconnect();
      window.cancelAnimationFrame(initViewportRaf);
      clearFocusTimers();
      panel.removeEventListener("touchstart", onTouchStart);
      panel.removeEventListener("touchend", onTouchEnd);
      panel.removeEventListener("focusin", onFocusIn);
      panel.removeEventListener("focusout", onFocusOut);
      panel.removeEventListener("change", onPickerChange);
      panel.removeEventListener("input", onInput);
      panel.removeEventListener("keyup", onKeyUp);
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
    syncViewportTopSurfaceColor(true);
    const raf = window.requestAnimationFrame(() => syncViewportTopSurfaceColor(true));
    return () => window.cancelAnimationFrame(raf);
  }, [pathname]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const vv = window.visualViewport;
    let maxViewportHeight = Math.max(window.innerHeight, vv ? vv.height : 0);
    let timers: number[] = [];
    let surfaceRaf = 0;
    let routeSettleTimer = 0;

    const scheduleTopSurfaceSync = (forceFlush = false) => {
      syncViewportTopSurfaceColor(forceFlush);
      if (surfaceRaf) window.cancelAnimationFrame(surfaceRaf);
      surfaceRaf = window.requestAnimationFrame(() => {
        surfaceRaf = 0;
        syncViewportTopSurfaceColor(forceFlush);
      });
    };

    const onRouteOrTabSync = () => {
      scheduleTopSurfaceSync(true);
      if (routeSettleTimer) window.clearTimeout(routeSettleTimer);
      routeSettleTimer = window.setTimeout(() => {
        routeSettleTimer = 0;
        syncViewportTopSurfaceColor(true);
      }, 120);
    };

    const isTopSurfaceWatchedNode = (node: Node): boolean =>
      node instanceof HTMLElement &&
      (node.matches(TOP_SURFACE_WATCH_SELECTOR) ||
        Boolean(node.querySelector(TOP_SURFACE_WATCH_SELECTOR)));

    const bodyChildObserver =
      typeof MutationObserver !== "undefined" && document.body
        ? new MutationObserver((mutations) => {
          let shouldSync = false;
          let forceFlush = false;
          for (let i = 0; i < mutations.length; i++) {
            const m = mutations[i];
            if (m.type === "attributes") {
              if (m.target instanceof HTMLElement && m.target.matches(TOP_SURFACE_WATCH_SELECTOR)) {
                shouldSync = true;
                if (
                  m.target.classList.contains("app-shell") ||
                  m.target.classList.contains("pt-mapmodal-fullscreen")
                ) {
                  forceFlush = true;
                }
                break;
              }
              continue;
            }
            if (m.target === document.body) {
              shouldSync = true;
              break;
            }
            for (let j = 0; j < m.addedNodes.length; j++) {
              if (isTopSurfaceWatchedNode(m.addedNodes[j])) {
                shouldSync = true;
                break;
              }
            }
            if (shouldSync) break;
            for (let j = 0; j < m.removedNodes.length; j++) {
              const removed = m.removedNodes[j];
              if (isTopSurfaceWatchedNode(removed)) {
                shouldSync = true;
                forceFlush = true;
                break;
              }
            }
            if (shouldSync) break;
          }
          if (shouldSync) {
            scheduleTopSurfaceSync(forceFlush);
          }
        })
        : null;
    if (bodyChildObserver && document.body) {
      bodyChildObserver.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["class", "data-base-layer", "data-layer-mode"],
      });
    }

    const clearTimers = () => {
      for (let i = 0; i < timers.length; i++) {
        window.clearTimeout(timers[i]);
      }
      timers = [];
    };

    const isInsideDialog = (el: Element) =>
      Boolean(el.closest('[role="dialog"], [aria-modal="true"], [data-scroll-lock-allow]'));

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
      syncDisplayModeAttr();
      const clientW = root.clientWidth || window.innerWidth;
      if (clientW > 0) {
        root.style.setProperty("--app-vw", `${Math.round(clientW)}px`);
      }
      if (!kbActive) {
        const visibleH = vv && vv.scale <= 1.02 ? vv.height : window.innerHeight;
        if (visibleH > 0) {
          lastKnownClosedViewportHeight = Math.max(lastKnownClosedViewportHeight, Math.round(visibleH));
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

      // Khi bấm thẳng vào vùng icon lịch sát mép trái trên Blink/WebKit, trình duyệt đã tự mở/đóng lịch gốc.
      if (event.detail > 0 && !/firefox/i.test(navigator.userAgent)) {
        const rect = input.getBoundingClientRect();
        if (rect.width > 64 && event.clientX <= rect.left + 40) {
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
    window.addEventListener("pageshow", onRouteOrTabSync);
    window.addEventListener("popstate", onRouteOrTabSync);
    window.addEventListener("hashchange", onRouteOrTabSync);
    window.addEventListener(PUC_URL_SYNC_EVENT, onRouteOrTabSync);
    window.addEventListener("orientationchange", onOrientationChange);

    return () => {
      clearTimers();
      if (surfaceRaf) window.cancelAnimationFrame(surfaceRaf);
      if (routeSettleTimer) window.clearTimeout(routeSettleTimer);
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
      window.removeEventListener("pageshow", onRouteOrTabSync);
      window.removeEventListener("popstate", onRouteOrTabSync);
      window.removeEventListener("hashchange", onRouteOrTabSync);
      window.removeEventListener(PUC_URL_SYNC_EVENT, onRouteOrTabSync);
      window.removeEventListener("orientationchange", onOrientationChange);
    };
  }, []);

  return null;
}
