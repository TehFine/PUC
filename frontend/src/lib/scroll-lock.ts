import { blurNonTextTrigger, isKeyboardModalityActive } from "./popup-motion";

let lockCount = 0;
let lockedScrollX = 0;
let lockedScrollY = 0;
let lastTouchX = 0;
let lastTouchY = 0;
let touchStartX = 0;
let touchStartY = 0;
let touchStartTime = 0;
let multiTouchActiveUntil = 0;
let cleanupListeners: (() => void) | null = null;

const DIALOG_SELECTOR = '[role="dialog"], [aria-modal="true"], [data-scroll-lock-allow]';
const INTERACTIVE_KEY_SELECTOR =
  'input, textarea, select, button, a, summary, [contenteditable="true"], [role="textbox"], [role="combobox"], [role="listbox"], [role="slider"], [role="tab"], [role="radio"]';
const SCROLL_KEYS = new Set(["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "]);

function isScrollableOverflow(value: string): boolean {
  return value === "auto" || value === "scroll" || value === "overlay";
}

/**
 * Kiểm tra trình duyệt di động có đang ở trạng thái phóng to (pinch-zoom) hay không.
 * Khi `visualViewport.scale > 1.01`, tuyệt đối KHÔNG được chặn `touchmove` hay gọi `window.scrollTo(...)`,
 * vì `window.scrollTo` trên iOS Safari / Android Chrome sẽ ép `visualViewport.offsetTop = 0` làm nhảy về đầu trang và giật khung hình.
 */
function isPinchZoomed(): boolean {
  if (typeof window === "undefined") return false;
  const vv = window.visualViewport;
  return Boolean(vv && vv.scale > 1.01);
}

/**
 * Kiểm tra xem từ `target` đi ngược lên `dialogRoot` có vùng cuộn nào
 * còn dư hành trình theo hướng `(deltaX, deltaY)` hay không.
 */
function canScrollWithinDialog(
  target: Element,
  dialogRoot: Element,
  deltaX: number,
  deltaY: number,
): boolean {
  if (deltaX === 0 && deltaY === 0) return true;

  let el: Element | null = target;
  while (el && el !== document.body && el !== document.documentElement) {
    if (el instanceof HTMLElement) {
      const style = window.getComputedStyle(el);

      if (deltaY !== 0 && isScrollableOverflow(style.overflowY) && el.scrollHeight > el.clientHeight + 1) {
        if (deltaY < 0 && el.scrollTop > 0.5) return true;
        if (deltaY > 0 && el.scrollTop + el.clientHeight < el.scrollHeight - 1) return true;
      }

      if (deltaX !== 0 && isScrollableOverflow(style.overflowX) && el.scrollWidth > el.clientWidth + 1) {
        if (deltaX < 0 && el.scrollLeft > 0.5) return true;
        if (deltaX > 0 && el.scrollLeft + el.clientWidth < el.scrollWidth - 1) return true;
      }
    }

    if (el === dialogRoot) break;
    el = el.parentElement;
  }

  return false;
}

function hasScrollableAncestorInDialog(target: Element, dialogRoot: Element): boolean {
  let el: Element | null = target;
  while (el && el !== document.body && el !== document.documentElement) {
    if (el instanceof HTMLElement) {
      const style = window.getComputedStyle(el);
      if (isScrollableOverflow(style.overflowY) && el.scrollHeight > el.clientHeight + 1) {
        return true;
      }
    }
    if (el === dialogRoot) break;
    el = el.parentElement;
  }
  return false;
}

function attachRootScrollLock(): () => void {
  lockedScrollX = window.scrollX;
  lockedScrollY = window.scrollY;
  multiTouchActiveUntil = 0;

  const onWheel = (event: WheelEvent) => {
    // Cho phép tổ hợp phóng to / thu nhỏ trình duyệt (Ctrl/Cmd + lăn chuột hoặc chụm 2 ngón trên trackpad)
    if (event.ctrlKey || event.metaKey || isPinchZoomed()) return;

    const target = event.target instanceof Element ? event.target : null;
    if (!target) {
      if (event.cancelable) event.preventDefault();
      return;
    }

    // Nhường hoàn toàn cho bản đồ tương tác Leaflet tự xử lý phóng to / thu nhỏ
    if (target.closest(".leaflet-container")) return;

    const dialogRoot = target.closest(DIALOG_SELECTOR);
    if (!dialogRoot) {
      if (event.cancelable) event.preventDefault();
      return;
    }

    if (!canScrollWithinDialog(target, dialogRoot, event.deltaX, event.deltaY)) {
      if (event.cancelable) event.preventDefault();
    }
  };

  const onTouchStart = (event: TouchEvent) => {
    if (event.touches.length > 1) {
      multiTouchActiveUntil = performance.now() + 450;
      return;
    }
    if (event.touches.length === 1) {
      touchStartTime = performance.now();
      touchStartX = event.touches[0].clientX;
      touchStartY = event.touches[0].clientY;
      lastTouchX = event.touches[0].clientX;
      lastTouchY = event.touches[0].clientY;
    }
  };

  const onTouchEnd = (event: TouchEvent) => {
    if (event.touches.length > 0) {
      multiTouchActiveUntil = performance.now() + 450;
    }
  };

  const onTouchMove = (event: TouchEvent) => {
    if (event.defaultPrevented) return;
    // Cho phép thao tác đa điểm (chụm 2 ngón phóng to) và di chuyển vùng nhìn khi đang zoom to (scale > 1)
    if (event.touches.length > 1) {
      multiTouchActiveUntil = performance.now() + 450;
      return;
    }
    if (performance.now() < multiTouchActiveUntil || isPinchZoomed()) {
      return;
    }

    const touch = event.touches[0];
    if (!touch) return;

    const target = event.target instanceof Element ? event.target : null;
    if (!target) {
      if (event.cancelable) event.preventDefault();
      return;
    }

    if (target.closest('.leaflet-container, input[type="range"]')) {
      lastTouchX = touch.clientX;
      lastTouchY = touch.clientY;
      return;
    }

    // Trong vùng hiển thị đúng tỷ lệ thực tế cho phép người dùng tự chụm 2 ngón phóng to (`[data-pinch-zoom-zone]`),
    // không chặn dao động nhỏ (< 12px) ở 160ms đầu khi ngón thứ nhất vừa chạm màn hình chờ ngón thứ hai hạ xuống.
    if (
      target.closest("[data-pinch-zoom-zone]") &&
      performance.now() - touchStartTime < 160 &&
      Math.hypot(touch.clientX - touchStartX, touch.clientY - touchStartY) < 12
    ) {
      return;
    }

    const dialogRoot = target.closest(DIALOG_SELECTOR);
    if (!dialogRoot) {
      if (event.cancelable) event.preventDefault();
      return;
    }

    const deltaX = lastTouchX - touch.clientX;
    const deltaY = lastTouchY - touch.clientY;
    if (Math.abs(deltaX) < 0.5 && Math.abs(deltaY) < 0.5) return;

    lastTouchX = touch.clientX;
    lastTouchY = touch.clientY;

    if (!canScrollWithinDialog(target, dialogRoot, deltaX, deltaY)) {
      if (event.cancelable) event.preventDefault();
    }
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
    if (!SCROLL_KEYS.has(event.key)) return;

    const target = event.target instanceof Element ? event.target : null;
    if (target?.closest(INTERACTIVE_KEY_SELECTOR)) return;

    const dialogRoot = target?.closest(DIALOG_SELECTOR);
    if (target && dialogRoot && hasScrollableAncestorInDialog(target, dialogRoot)) {
      return;
    }

    event.preventDefault();
  };

  const onWindowScroll = (event: Event) => {
    if (
      event.target !== document &&
      event.target !== document.documentElement &&
      event.target !== window
    ) {
      return;
    }
    // Khóa cứng cuộn trang nền (trừ khi đang chụm 2 ngón phóng to > 1x) để bàn phím di động không đẩy trôi trang nền phía sau popup
    if (performance.now() < multiTouchActiveUntil || isPinchZoomed()) {
      return;
    }
    if (window.scrollX !== lockedScrollX || window.scrollY !== lockedScrollY) {
      window.scrollTo({ left: lockedScrollX, top: lockedScrollY, behavior: "instant" });
    }
  };

  // Khi thu nhỏ về lại mức 1.0x hoặc khi bàn phím ảo thay đổi kích thước/cuộn khung nhìn, giữ cứng trang nền tại mốc cũ
  const vv = window.visualViewport;
  const onVisualViewportSync = () => {
    if (!vv || vv.scale > 1.01 || performance.now() < multiTouchActiveUntil) {
      return;
    }
    if (
      window.scrollX !== lockedScrollX ||
      window.scrollY !== lockedScrollY ||
      vv.offsetTop > 0.5
    ) {
      window.scrollTo({ left: lockedScrollX, top: lockedScrollY, behavior: "instant" });
    }
  };

  window.addEventListener("wheel", onWheel, { passive: false });
  window.addEventListener("touchstart", onTouchStart, { passive: true });
  window.addEventListener("touchend", onTouchEnd, { passive: true });
  window.addEventListener("touchcancel", onTouchEnd, { passive: true });
  window.addEventListener("touchmove", onTouchMove, { passive: false });
  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("scroll", onWindowScroll, { passive: true });
  vv?.addEventListener("resize", onVisualViewportSync);
  vv?.addEventListener("scroll", onVisualViewportSync);

  return () => {
    window.removeEventListener("wheel", onWheel);
    window.removeEventListener("touchstart", onTouchStart);
    window.removeEventListener("touchend", onTouchEnd);
    window.removeEventListener("touchcancel", onTouchEnd);
    window.removeEventListener("touchmove", onTouchMove);
    window.removeEventListener("keydown", onKeyDown);
    window.removeEventListener("scroll", onWindowScroll);
    vv?.removeEventListener("resize", onVisualViewportSync);
    vv?.removeEventListener("scroll", onVisualViewportSync);
    if (!isPinchZoomed() && (window.scrollX !== lockedScrollX || window.scrollY !== lockedScrollY)) {
      window.scrollTo({ left: lockedScrollX, top: lockedScrollY, behavior: "instant" });
    }
  };
}

export function resetLockedScrollPosition(x = 0, y = 0): void {
  lockedScrollX = x;
  lockedScrollY = y;
  if (typeof window !== "undefined") {
    window.scrollTo({ left: x, top: y, behavior: "instant" });
  }
}

/**
 * Khóa cuộn trang nền khi mở popup / sheet / modal mà KHÔNG gán `overflow: hidden` lên `<html>` hay `<body>`.
 */
export function lockRootScroll(): () => void {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return () => { };
  }

  const triggerEl = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  if (!isKeyboardModalityActive()) {
    blurNonTextTrigger(triggerEl);
  }

  if (lockCount === 0) {
    cleanupListeners = attachRootScrollLock();
  }
  lockCount += 1;

  let released = false;
  return () => {
    if (released || typeof window === "undefined") return;
    released = true;
    lockCount = Math.max(0, lockCount - 1);
    if (lockCount === 0 && cleanupListeners) {
      cleanupListeners();
      cleanupListeners = null;
    }
    if (!isKeyboardModalityActive()) {
      blurNonTextTrigger(triggerEl);
    }
  };
}
