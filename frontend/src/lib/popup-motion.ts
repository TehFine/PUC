export type PopupExitKind = "modal" | "drawer" | "sheet" | "floating-card";

export const POPUP_OPEN_MS = 380;
export const POPUP_CLOSE_EASE = "cubic-bezier(0.25, 1, 0.5, 1)";

const PARTIAL_MOBILE_SHEET_SELECTOR =
  ".modal-confirm-sheet, .pt-visual-picker-sheet, .batch-qr-modal, .media-bottom-sheet";

/**
 * Đồng bộ màu nền gốc (`<html>`, `<body>`) và thẻ `<meta name="theme-color">` với bề mặt thực tế
 * đang chiếm cạnh trên cùng của màn hình di động (`y = 0`), giúp thanh trạng thái trình duyệt / iOS
 * và phần đầu popup (như Hồ sơ nông hộ nền trắng `#ffffff` trên trang Quản trị `#eeeef2`) hòa làm một lớp liền mạch.
 */
export function syncViewportTopSurfaceColor(): void {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  const root = document.documentElement;
  const body = document.body;
  if (!root || !body) return;

  const isMobileSheetViewport = window.innerWidth < 760;
  const hasGroupedAppShell = Boolean(document.querySelector(".app-shell, .pt-app"));
  const basePageColor = hasGroupedAppShell ? "#eeeef2" : "#ffffff";
  let topColor = basePageColor;
  let activeSheetDragging = false;

  if (isMobileSheetViewport) {
    const backdrops = Array.from(
      document.querySelectorAll<HTMLElement>(
        ".pt-sheet-backdrop, .modal-overlay, .pt-radial-backdrop, .sw-drawer-backdrop",
      ),
    );
    for (let i = backdrops.length - 1; i >= 0; i--) {
      const bd = backdrops[i];
      if (bd.classList.contains("is-closing")) continue;
      const panel = bd.querySelector<HTMLElement>(
        ":scope > .modal, :scope > .pt-sheet, :scope > .pt-radial-sheet, :scope > .sw-side-drawer, :scope > .batch-qr-modal, :scope > .media-bottom-sheet",
      );
      if (!panel) continue;
      if (panel.classList.contains("is-closing") || panel.dataset.closing === "true") continue;
      if (panel.matches(PARTIAL_MOBILE_SHEET_SELECTOR)) continue;
      if (
        panel.classList.contains("qr-scanner-modal") &&
        !panel.classList.contains("has-dossier-result")
      ) {
        continue;
      }

      activeSheetDragging = panel.dataset.dragging === "true";
      if (panel.matches(".hh-profile-sheet, .broadcast-notice-modal, .sw-side-drawer")) {
        topColor = "#ffffff";
      } else if (panel.classList.contains("pt-profile-sheet")) {
        topColor = "#17362c";
      } else {
        topColor = "#eeeef2";
      }
      break;
    }
  }

  let metas = Array.from(document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]'));
  if (metas.length === 0 && document.head) {
    const created = document.createElement("meta");
    created.setAttribute("name", "theme-color");
    created.setAttribute("content", topColor);
    document.head.appendChild(created);
    metas = [created];
  } else {
    for (let i = 0; i < metas.length; i++) {
      if (metas[i].getAttribute("content") !== topColor) {
        metas[i].setAttribute("content", topColor);
      }
    }
  }

  if (isMobileSheetViewport) {
    const rootBg = activeSheetDragging ? basePageColor : topColor;
    if (root.style.backgroundColor !== rootBg) {
      root.style.backgroundColor = rootBg;
    }
    if (body.style.backgroundColor !== rootBg) {
      body.style.backgroundColor = rootBg;
    }
  } else {
    if (root.style.backgroundColor) root.style.removeProperty("background-color");
    if (body.style.backgroundColor) body.style.removeProperty("background-color");
  }
}

const NON_TEXT_INPUT_TYPES = new Set([
  "button",
  "submit",
  "reset",
  "checkbox",
  "radio",
  "file",
  "image",
]);

const KEYBOARD_MODALITY_KEYS = new Set([
  "Tab",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "Enter",
  " ",
  "Home",
  "End",
  "PageUp",
  "PageDown",
]);

let modalityTrackerAttached = false;
let lastInputWasKeyboard = false;

function ensureInputModalityTracker(): void {
  if (modalityTrackerAttached || typeof window === "undefined") return;
  modalityTrackerAttached = true;

  const markPointer = () => {
    lastInputWasKeyboard = false;
  };
  const markKeyboard = (event: KeyboardEvent) => {
    if (event.metaKey || event.altKey || event.ctrlKey) return;
    if (KEYBOARD_MODALITY_KEYS.has(event.key)) {
      lastInputWasKeyboard = true;
    }
  };

  window.addEventListener("pointerdown", markPointer, { capture: true, passive: true });
  window.addEventListener("touchstart", markPointer, { capture: true, passive: true });
  window.addEventListener("mousedown", markPointer, { capture: true, passive: true });
  window.addEventListener("keydown", markKeyboard, { capture: true });
}

export function isKeyboardModalityActive(): boolean {
  ensureInputModalityTracker();
  return lastInputWasKeyboard;
}

export function isTextEditableElement(el: Element | null): boolean {
  if (!el || !(el instanceof HTMLElement)) return false;
  if (el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) return true;
  if (el instanceof HTMLInputElement) {
    return !NON_TEXT_INPUT_TYPES.has((el.type || "text").toLowerCase());
  }
  return el.isContentEditable;
}

export function blurNonTextTrigger(extra?: HTMLElement | null): void {
  if (typeof document === "undefined") return;
  const active = document.activeElement;
  if (
    active instanceof HTMLElement &&
    active.tagName !== "BODY" &&
    active.tagName !== "HTML" &&
    !isTextEditableElement(active)
  ) {
    active.blur();
  }
  if (
    extra &&
    extra instanceof HTMLElement &&
    document.activeElement === extra &&
    !isTextEditableElement(extra)
  ) {
    extra.blur();
  }
}

/**
 * Khôi phục tiêu điểm sau khi đóng popup/sheet/modal theo đúng phương thức thao tác:
 * - Điều hướng bằng bàn phím (`Tab` / phím mũi tên): trả `focus` về nút kích hoạt ban đầu (chuẩn WCAG 2.4.3).
 * - Thao tác bằng cảm ứng hoặc chuột: dọn sạch `focus` trên thẻ/nút kích hoạt để không bị lưu màu nền hay trạng thái bấm sau khi thoát popup.
 */
export function restoreFocusAfterOverlayClose(previousFocus: HTMLElement | null): void {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  if (isKeyboardModalityActive()) {
    if (previousFocus && previousFocus.isConnected) {
      previousFocus.focus({ preventScroll: true });
    }
    return;
  }
  blurNonTextTrigger(previousFocus);
}

export function resolvePopupExitKind(
  _variant?: "drawer" | "modal",
  _desktopBreakpoint = 760,
): PopupExitKind {
  void _variant;
  void _desktopBreakpoint;
  return "sheet";
}

function readCurrentTranslateY(el: HTMLElement): number {
  const raw = window.getComputedStyle(el).transform;
  if (!raw || raw === "none") return 0;
  try {
    return new DOMMatrixReadOnly(raw).m42;
  } catch {
    const m3d = raw.match(/matrix3d\(([^)]+)\)/);
    if (m3d) {
      const parts = m3d[1].split(",").map((s) => parseFloat(s.trim()));
      return Number.isFinite(parts[13]) ? parts[13] : 0;
    }
    const m2d = raw.match(/matrix\(([^)]+)\)/);
    if (m2d) {
      const parts = m2d[1].split(",").map((s) => parseFloat(s.trim()));
      return Number.isFinite(parts[5]) ? parts[5] : 0;
    }
    return 0;
  }
}

/**
 * Giữ lớp ghép phần cứng GPU (`data-animating="true"`) suốt quá trình popup trượt từ cạnh dưới lên,
 * và chỉ gỡ `animation` / `transform` khi popup thực sự đang mở yên (tuyệt đối không can thiệp khi đang kéo hoặc đóng).
 */
export function attachSmoothSheetSettle(
  panel: HTMLElement | null,
  backdrop: HTMLElement | null,
  isClosingRef?: { current: boolean },
  onSettled?: () => void,
): () => void {
  if (!panel || typeof window === "undefined") {
    return () => { };
  }

  let settled = false;
  delete panel.dataset.closing;
  panel.dataset.animating = "true";
  syncViewportTopSurfaceColor();

  if (backdrop) {
    backdrop.style.setProperty("animation", "none", "important");
    backdrop.style.opacity = "1";
  }

  const settle = () => {
    if (settled) return;
    settled = true;
    panel.removeEventListener("animationend", handleAnimationEnd);
    window.clearTimeout(fallbackTimer);
    delete panel.dataset.animating;

    if (
      isClosingRef?.current ||
      panel.dataset.dragging === "true" ||
      panel.dataset.closing === "true"
    ) {
      syncViewportTopSurfaceColor();
      return;
    }

    panel.style.setProperty("animation", "none", "important");
    panel.style.transform = "";
    panel.style.willChange = "auto";
    panel.style.backfaceVisibility = "visible";
    panel.style.setProperty("-webkit-backface-visibility", "visible");

    if (backdrop) {
      backdrop.style.setProperty("animation", "none", "important");
      backdrop.style.opacity = "1";
    }

    syncViewportTopSurfaceColor();
    onSettled?.();
  };

  const handleAnimationEnd = (event: AnimationEvent) => {
    if (event.target !== panel) return;
    settle();
  };

  panel.addEventListener("animationend", handleAnimationEnd);
  const fallbackTimer = window.setTimeout(settle, POPUP_OPEN_MS + 160);

  return () => {
    settled = true;
    panel.removeEventListener("animationend", handleAnimationEnd);
    window.clearTimeout(fallbackTimer);
    delete panel.dataset.animating;
  };
}

/**
 * Trượt thẳng popup xuống khỏi cạnh dưới từ đúng vị trí ngón tay hiện tại rồi đóng dứt khoát,
 * tuyệt đối không nảy ngược, không nháy sáng hay sinh hoạt ảnh phụ.
 */
export function animatePopupExit(
  panel: HTMLElement | null,
  backdrop: HTMLElement | null,
  _kind?: PopupExitKind,
): number {
  void _kind;
  const reducedMotion =
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  if (reducedMotion || !panel || typeof window === "undefined") {
    if (panel) panel.style.opacity = "0";
    if (backdrop) backdrop.style.opacity = "0";
    return 0;
  }

  delete panel.dataset.animating;
  delete panel.dataset.dragging;
  panel.dataset.closing = "true";
  syncViewportTopSurfaceColor();
  panel.style.pointerEvents = "none";
  panel.style.backfaceVisibility = "hidden";
  panel.style.setProperty("-webkit-backface-visibility", "hidden");
  panel.style.setProperty("animation", "none", "important");

  if (panel.classList.contains("modal-confirm-sheet")) {
    const durationMs = 150;
    panel.style.transition = "none";
    panel.style.opacity = "1";
    panel.style.transform = "translate3d(0, 0, 0)";
    void panel.offsetWidth;
    panel.style.setProperty(
      "transition",
      `opacity ${durationMs}ms ease, transform ${durationMs}ms ease`,
      "important",
    );
    panel.style.opacity = "0";
    panel.style.transform = "translate3d(0, 6px, 0)";
    if (backdrop) {
      backdrop.style.setProperty("animation", "none", "important");
      backdrop.style.pointerEvents = "none";
      backdrop.style.setProperty("transition", `opacity ${durationMs}ms linear`, "important");
      backdrop.style.opacity = "0";
    }
    return durationMs;
  }

  const currentY = readCurrentTranslateY(panel);
  const rect = panel.getBoundingClientRect();
  const viewportH = window.innerHeight || 900;
  const remainingPx = viewportH - rect.top + 24;

  // Nếu người dùng đã kéo popup tụt hẳn xuống dưới mép màn hình -> đóng tức thì không chờ
  if (remainingPx <= 0) {
    panel.style.transition = "none";
    panel.style.opacity = "0";
    if (backdrop) {
      backdrop.style.setProperty("animation", "none", "important");
      backdrop.style.transition = "none";
      backdrop.style.opacity = "0";
    }
    return 0;
  }

  const baseHeight = Math.max(rect.height, 280);
  const durationMs = Math.max(110, Math.min(230, Math.round((remainingPx / baseHeight) * 230)));
  const targetY = Math.ceil(currentY + remainingPx);

  // Khóa vị trí hiện tại trước khi gắn transition để không bao giờ giật ngược về 0
  panel.style.transition = "none";
  panel.style.transform = `translate3d(0, ${Math.round(currentY)}px, 0)`;
  panel.style.willChange = "transform";
  void panel.offsetWidth;

  panel.style.setProperty("transition", `transform ${durationMs}ms ${POPUP_CLOSE_EASE}`, "important");
  panel.style.transform = `translate3d(0, ${targetY}px, 0)`;

  if (backdrop) {
    backdrop.style.setProperty("animation", "none", "important");
    backdrop.style.pointerEvents = "none";
    backdrop.style.setProperty("transition", `opacity ${durationMs}ms linear`, "important");
    backdrop.style.opacity = "0";
  }

  return durationMs;
}

/**
 * Đã vô hiệu hóa hoàn toàn cơ chế nhân bản DOM khi tháo popup để tránh hiện tượng
 * nháy sáng bật ngược lên một lần nữa sau khi popup đã trượt đóng xong.
 */
export function spawnExitCloneIfNeeded(
  _rootNode: HTMLElement | null,
  _panelNode: HTMLElement | null,
  _kind?: PopupExitKind,
): void {
  void _rootNode;
  void _panelNode;
  void _kind;
}
