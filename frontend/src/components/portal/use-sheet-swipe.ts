"use client";

import { useEffect, useRef, type RefObject } from "react";
import {
  appleRubberBand,
  resolveIosReboundMotion,
  triggerTactileDetent,
} from "@/lib/ios-physics";
import { syncViewportTopSurfaceColor } from "@/lib/popup-motion";

/**
 * Thao tác vuốt cho các popup dạng bảng trượt từ dưới lên, lấy cảm hứng từ khung bình luận TikTok / Facebook:
 *
 * - Vuốt trên thanh tiêu đề (handle) → kéo popup xuống ngay.
 * - Vuốt trong phần nội dung:
 *     + Nếu nội dung còn cuộn được lên trên → cuộn nội dung bình thường.
 *     + Khi nội dung đã cuộn lên tới đầu (scrollTop = 0) mà ngón tay vẫn tiếp tục kéo xuống
 *       → chuyển ngay sang kéo cả popup xuống (kể cả giữa chừng một lần vuốt), thả tay để đóng.
 *     + Đang kéo popup mà đẩy ngược lên quá vị trí ban đầu → trả lại quyền cuộn cho nội dung.
 * - Thả tay: đóng nếu kéo đủ xa hoặc vuốt nhanh (flick); ngược lại popup bật về vị trí cũ.
 *
 * Toàn bộ xử lý dùng listener gốc (touchmove non-passive để có thể chặn cuộn) và cập nhật transform trực tiếp
 * trên DOM, không setState trong lúc kéo để giữ 60–120 FPS trên máy yếu.
 */

interface SheetSwipeOptions {
  /** Phần tử popup sẽ được dịch chuyển khi kéo. */
  sheetRef: RefObject<HTMLElement | null>;
  /** Vùng thanh cầm / tiêu đề: chạm vào đây luôn kéo popup (không cuộn nội dung). */
  handleRef?: RefObject<HTMLElement | null>;
  /** Gọi khi người dùng vuốt đủ để đóng; hàm này tự chạy hiệu ứng trượt xuống từ vị trí hiện tại. */
  onDismiss: () => void;
  /** Bật/tắt (ví dụ popup chưa mở). Thay đổi giá trị sẽ gắn lại listener. */
  enabled?: boolean;
}

type Mode = "idle" | "pending" | "scroll" | "drag" | "ignore";

/** Các phần tử không nhận thao tác kéo popup (bản đồ, thanh trượt, ô nhập liệu…). */
const NO_DRAG_SELECTOR =
  "input, textarea, select, [contenteditable='true'], .leaflet-container, [data-no-sheet-drag]";

const START_SLOP = 6; // px: ngưỡng phân biệt chạm nhẹ với vuốt

const KNOWN_SCROLL_CLASSES = [
  "pt-sheet-body",
  "pt-radial-card-list",
  "pt-search-scroll",
  "zones-left-col",
  "pp-body",
  "plotmap-panel-body",
];

/** Tìm vùng cuộn dọc gần nhất của phần tử được chạm, tính cả bản thân khung popup (boundary). */
function findVerticalScroller(target: EventTarget | null, boundary: HTMLElement): HTMLElement | null {
  let el = target instanceof Element ? (target as HTMLElement) : null;
  while (el) {
    if (el.scrollHeight > el.clientHeight + 1) {
      for (let i = 0; i < KNOWN_SCROLL_CLASSES.length; i++) {
        if (el.classList.contains(KNOWN_SCROLL_CLASSES[i])) return el;
      }
      const overflowY = getComputedStyle(el).overflowY;
      if (overflowY === "auto" || overflowY === "scroll") return el;
    }
    if (el === boundary) break;
    el = el.parentElement;
  }
  const parent = boundary.parentElement;
  if (parent && parent.scrollHeight > parent.clientHeight + 1) {
    const overflowY = getComputedStyle(parent).overflowY;
    if (overflowY === "auto" || overflowY === "scroll") return parent;
  }
  return null;
}

export function useSheetSwipe({ sheetRef, handleRef, onDismiss, enabled = true }: SheetSwipeOptions) {
  // Giữ tham chiếu mới nhất của onDismiss mà không phải gắn lại listener mỗi lần render.
  const dismissRef = useRef(onDismiss);
  useEffect(() => {
    dismissRef.current = onDismiss;
  }, [onDismiss]);

  useEffect(() => {
    if (!enabled) return;
    const sheet = sheetRef.current;
    if (!sheet) return;

    let mode: Mode = "idle";
    let startX = 0;
    let startY = 0;
    let lastY = 0;
    let originY = 0; // Mốc ngón tay tại thời điểm bắt đầu kéo popup
    let offset = 0; // Khoảng dịch chuyển hiện tại của popup
    let inHandle = false;
    let scroller: HTMLElement | null = null;
    let lockedScroller: HTMLElement | null = null;
    let samples: { y: number; t: number }[] = [];
    let snapTimer: ReturnType<typeof setTimeout> | null = null;
    let boundaryTicked = false;
    let dismissDetentTicked = false;

    const isPinchZoomed = () =>
      typeof window !== "undefined" && Boolean(window.visualViewport && window.visualViewport.scale > 1.02);

    const setTransform = (px: number) => {
      sheet.style.transform = px === 0 ? "" : `translate3d(0, ${px}px, 0)`;
    };

    const lockScroller = () => {
      // Khóa cuộn nội dung trong lúc kéo popup để nội dung không trôi theo ngón tay
      // (cần thiết khi trình duyệt đã bắt đầu cuộn và touchmove không còn chặn được).
      if (scroller && !lockedScroller) {
        lockedScroller = scroller;
        scroller.style.overflowY = "hidden";
      }
    };

    const unlockScroller = () => {
      if (lockedScroller) {
        lockedScroller.style.overflowY = "";
        lockedScroller = null;
      }
    };

    const cancelActiveDragForZoom = () => {
      if (snapTimer) {
        clearTimeout(snapTimer);
        snapTimer = null;
      }
      unlockScroller();
      delete sheet.dataset.dragging;
      sheet.style.willChange = "auto";
      sheet.style.backfaceVisibility = "visible";
      sheet.style.setProperty("-webkit-backface-visibility", "visible");
      if (offset !== 0) {
        sheet.style.transition = "";
        sheet.style.transform = "";
      }
      offset = 0;
      samples = [];
      mode = "ignore";
    };

    const startDrag = (y: number) => {
      if (snapTimer) {
        clearTimeout(snapTimer);
        snapTimer = null;
      }
      mode = "drag";
      originY = y;
      offset = 0;
      boundaryTicked = false;
      dismissDetentTicked = false;
      samples = [{ y, t: performance.now() }];
      delete sheet.dataset.animating;
      sheet.dataset.dragging = "true";
      syncViewportTopSurfaceColor();
      sheet.style.willChange = "transform";
      sheet.style.backfaceVisibility = "hidden";
      sheet.style.setProperty("-webkit-backface-visibility", "hidden");
      sheet.style.setProperty("animation", "none", "important");
      sheet.style.transition = "none";
      lockScroller();
    };

    const snapBack = (releaseVelocity = 0) => {
      const { ease, durationMs } = resolveIosReboundMotion(releaseVelocity, {
        bounce: 0.28,
        duration: 400,
      });
      sheet.style.transition = `transform ${durationMs}ms ${ease}`;
      sheet.style.transform = "translate3d(0, 0, 0)";
      snapTimer = setTimeout(() => {
        delete sheet.dataset.dragging;
        sheet.style.willChange = "auto";
        sheet.style.backfaceVisibility = "visible";
        sheet.style.setProperty("-webkit-backface-visibility", "visible");
        sheet.style.transition = "";
        sheet.style.transform = "";
        snapTimer = null;
        syncViewportTopSurfaceColor();
      }, durationMs + 24);
    };

    const finishDrag = (cancelled: boolean) => {
      unlockScroller();
      const now = performance.now();
      // Vận tốc tính trên ~100ms cuối để nhận diện cú vuốt nhanh (flick) và nạp vào lò xo Anime.js
      const recent = samples.filter((s) => now - s.t <= 100);
      const first = recent[0] ?? samples[0];
      const last = samples[samples.length - 1];
      const velocity = first && last && last.t > first.t ? (last.y - first.y) / (last.t - first.t) : 0;
      const distanceThreshold = Math.min(140, sheet.offsetHeight * 0.28);

      if (!cancelled && (offset > distanceThreshold || (velocity > 0.45 && offset > 16))) {
        delete sheet.dataset.dragging;
        dismissRef.current();
      } else if (offset !== 0) {
        snapBack(velocity);
      } else {
        delete sheet.dataset.dragging;
        sheet.style.willChange = "auto";
        sheet.style.backfaceVisibility = "visible";
        sheet.style.setProperty("-webkit-backface-visibility", "visible");
        sheet.style.transition = "";
      }
      offset = 0;
      samples = [];
    };

    let touchMoveAttached = false;
    const detachTouchMove = () => {
      if (touchMoveAttached) {
        sheet.removeEventListener("touchmove", onTouchMove);
        touchMoveAttached = false;
      }
    };

    const onTouchStart = (e: TouchEvent) => {
      detachTouchMove();
      if (e.touches.length !== 1 || sheet.style.pointerEvents === "none" || isPinchZoomed()) {
        cancelActiveDragForZoom();
        return;
      }
      const target = e.target as Element | null;
      if (target?.closest(NO_DRAG_SELECTOR)) {
        mode = "ignore";
        return;
      }
      const touch = e.touches[0];
      startX = touch.clientX;
      startY = touch.clientY;
      lastY = touch.clientY;
      inHandle = !!(handleRef?.current && target && handleRef.current.contains(target));
      scroller = inHandle ? null : findVerticalScroller(target, sheet);
      // Khi danh sách đang ở lưng chừng (scrollTop > 4) và không chạm vào thanh tiêu đề:
      // nhường 100% cho bộ cuộn phần cứng của trình duyệt (không gắn non-passive touchmove) để máy yếu không bị nóng/giật.
      if (!inHandle && scroller && scroller.scrollTop > 4) {
        mode = "ignore";
        scroller = null;
        return;
      }
      mode = "pending";
      sheet.addEventListener("touchmove", onTouchMove, { passive: false });
      touchMoveAttached = true;
    };

    const onTouchMove = (e: TouchEvent) => {
      if (mode === "idle" || mode === "ignore") return;
      if (e.touches.length > 1 || isPinchZoomed()) {
        cancelActiveDragForZoom();
        detachTouchMove();
        return;
      }
      const touch = e.touches[0];
      if (!touch) return;
      const y = touch.clientY;
      const stepY = y - lastY;

      if (mode === "pending") {
        const dx = touch.clientX - startX;
        const dy = y - startY;
        if (Math.abs(dx) < START_SLOP && Math.abs(dy) < START_SLOP) return;
        if (Math.abs(dx) > Math.abs(dy)) {
          // Vuốt ngang (ví dụ thanh tab cuộn ngang): nhường hoàn toàn cho trình duyệt
          mode = "ignore";
          return;
        }
        const atTop = !scroller || scroller.scrollTop <= 1;
        if (inHandle || (atTop && dy > 0)) {
          startDrag(y);
        } else {
          mode = "scroll";
        }
      } else if (mode === "scroll") {
        // Đang cuộn nội dung: khi đã chạm đầu danh sách mà ngón tay vẫn kéo xuống → chuyển sang kéo popup
        if (stepY > 0 && (!scroller || scroller.scrollTop <= 1)) {
          startDrag(y);
        }
      }

      if (mode === "drag") {
        let next = y - originY;
        if (next < 0) {
          const canScrollContent = !!scroller && scroller.scrollHeight > scroller.clientHeight + 1;
          if (canScrollContent && !inHandle) {
            // Đẩy popup ngược lên quá vị trí ban đầu: trả lại quyền cuộn cho nội dung
            setTransform(0);
            offset = 0;
            unlockScroller();
            mode = "scroll";
            lastY = y;
            return;
          }
          next = appleRubberBand(next, 220, 0.24); // Kháng lực dây thun iOS khi kéo ngược lên kịch trần
          if (!boundaryTicked && next <= -6) {
            boundaryTicked = true;
            triggerTactileDetent("boundary");
          }
        } else {
          const distanceThreshold = Math.min(140, sheet.offsetHeight * 0.28);
          if (!dismissDetentTicked && next >= distanceThreshold) {
            dismissDetentTicked = true;
            triggerTactileDetent("snap");
          } else if (dismissDetentTicked && next < distanceThreshold - 12) {
            dismissDetentTicked = false;
          }
        }
        offset = next;
        setTransform(next);
        samples.push({ y, t: performance.now() });
        if (samples.length > 12) samples.shift();
        if (e.cancelable) e.preventDefault();
      }

      lastY = y;
    };

    const onTouchEnd = (e: TouchEvent) => {
      detachTouchMove();
      if (mode === "drag") finishDrag(e.type === "touchcancel");
      mode = "idle";
      scroller = null;
    };

    // Kéo bằng chuột / touchpad trên cả thanh tiêu đề lẫn phần thân popup (khi danh sách đã ở đầu trang)
    let mouseActive = false;
    let suppressNextClick = false;
    const detachWindowPointer = () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerUp);
    };
    const onPointerDown = (e: PointerEvent) => {
      if (e.pointerType !== "mouse" || e.button !== 0 || sheet.style.pointerEvents === "none") return;
      const target = e.target as Element | null;
      if (!target || target.closest(NO_DRAG_SELECTOR)) return;
      inHandle = !!(handleRef?.current && handleRef.current.contains(target));
      if (inHandle && target.closest("button, a")) return;
      scroller = inHandle ? null : findVerticalScroller(target, sheet);
      if (!inHandle && scroller && scroller.scrollTop > 4) {
        scroller = null;
        return;
      }
      mouseActive = true;
      startX = e.clientX;
      startY = e.clientY;
      lastY = e.clientY;
      mode = "pending";
      window.addEventListener("pointermove", onPointerMove, { passive: true });
      window.addEventListener("pointerup", onPointerUp, { passive: true });
      window.addEventListener("pointercancel", onPointerUp, { passive: true });
    };
    const onPointerMove = (e: PointerEvent) => {
      if (!mouseActive || mode === "idle" || mode === "ignore") return;
      const y = e.clientY;
      const stepY = y - lastY;

      if (mode === "pending") {
        const dx = e.clientX - startX;
        const dy = y - startY;
        if (Math.abs(dx) < START_SLOP && Math.abs(dy) < START_SLOP) return;
        if (Math.abs(dx) > Math.abs(dy)) {
          mode = "ignore";
          return;
        }
        const atTop = !scroller || scroller.scrollTop <= 1;
        if (inHandle || (atTop && dy > 0)) {
          suppressNextClick = true;
          startDrag(y);
        } else {
          mode = "scroll";
        }
      } else if (mode === "scroll") {
        if (stepY > 0 && (!scroller || scroller.scrollTop <= 1)) {
          suppressNextClick = true;
          startDrag(y);
        }
      }

      if (mode === "drag") {
        const next = y - originY;
        offset = next < 0 ? appleRubberBand(next, 220, 0.24) : next;
        setTransform(offset);
        samples.push({ y, t: performance.now() });
        if (samples.length > 12) samples.shift();
      }
      lastY = y;
    };
    const onPointerUp = () => {
      detachWindowPointer();
      if (!mouseActive) return;
      mouseActive = false;
      if (mode === "drag") finishDrag(false);
      mode = "idle";
      scroller = null;
      if (suppressNextClick) {
        setTimeout(() => {
          suppressNextClick = false;
        }, 50);
      }
    };
    const onClickCapture = (e: MouseEvent) => {
      if (suppressNextClick) {
        suppressNextClick = false;
        e.preventDefault();
        e.stopPropagation();
      }
    };

    sheet.addEventListener("touchstart", onTouchStart, { passive: true });
    sheet.addEventListener("touchend", onTouchEnd, { passive: true });
    sheet.addEventListener("touchcancel", onTouchEnd, { passive: true });
    sheet.addEventListener("pointerdown", onPointerDown, { passive: true });
    sheet.addEventListener("click", onClickCapture, true);

    return () => {
      if (snapTimer) clearTimeout(snapTimer);
      detachTouchMove();
      detachWindowPointer();
      unlockScroller();
      sheet.removeEventListener("touchstart", onTouchStart);
      sheet.removeEventListener("touchend", onTouchEnd);
      sheet.removeEventListener("touchcancel", onTouchEnd);
      sheet.removeEventListener("pointerdown", onPointerDown);
      sheet.removeEventListener("click", onClickCapture, true);
    };
  }, [enabled, sheetRef, handleRef]);
}
