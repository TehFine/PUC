export type PopupExitKind = "modal" | "drawer" | "sheet" | "floating-card";

export const POPUP_OPEN_MS = 320;
export const POPUP_CLOSE_EASE = "cubic-bezier(0.25, 1, 0.5, 1)";

const PARTIAL_MOBILE_SHEET_SELECTOR =
  ".modal-confirm-sheet, .pt-visual-picker-sheet, .batch-qr-modal, .media-bottom-sheet, .cert-modal-container, .tr-req-modal-panel, .auth-google-dialog";

export const OVERLAY_BACKDROP_SELECTOR =
  ".pt-sheet-backdrop, .modal-overlay, .cert-modal-backdrop, .pt-radial-backdrop, .tr-req-modal-backdrop, .zones-sheet-backdrop, .auth-google-backdrop, .sw-side-backdrop, .sw-drawer-backdrop, .eh-drawer-backdrop";

export const TOP_SURFACE_WATCH_SELECTOR = `${OVERLAY_BACKDROP_SELECTOR}, .pt-mapmodal-fullscreen, .app-shell, .zones-page, .plotmap-shell`;

const PARTIAL_ONLY_BACKDROP_SELECTOR =
  ".zones-sheet-backdrop, .tr-req-modal-backdrop, .cert-modal-backdrop, .media-bottom-sheet-backdrop, .auth-google-backdrop, .sw-side-backdrop, .sw-drawer-backdrop, .eh-drawer-backdrop";

const DIRECT_PANEL_SELECTOR =
  ":scope > .modal, :scope > .pt-sheet, :scope > .pt-radial-sheet, :scope > .sw-side-drawer, :scope > .eh-drawer, :scope > .batch-qr-modal, :scope > .media-bottom-sheet, :scope > .cert-modal-container, :scope > .tr-req-modal-panel, :scope > .auth-google-dialog";

let lastAppliedTopState = "";
let pendingThemeFlushRaf = 0;
let lastTopSyncRaf = 0;
let topSyncDoneInCurrentFrame = false;

function parseCssRgba(raw: string | null | undefined): [number, number, number, number] | null {
  if (!raw || raw === "transparent") return [0, 0, 0, 0];
  const m = raw.match(
    /rgba?\(\s*([\d.]+)\s*(?:,|\s)\s*([\d.]+)\s*(?:,|\s)\s*([\d.]+)(?:\s*(?:,|\/)\s*([\d.]+%?))?\s*\)/i,
  );
  if (!m) return null;
  const r = Math.min(255, Math.max(0, Number.parseFloat(m[1]) || 0));
  const g = Math.min(255, Math.max(0, Number.parseFloat(m[2]) || 0));
  const b = Math.min(255, Math.max(0, Number.parseFloat(m[3]) || 0));
  let a = 1;
  if (m[4] !== undefined) {
    const rawA = m[4].trim();
    a = rawA.endsWith("%")
      ? (Number.parseFloat(rawA) || 0) / 100
      : Number.parseFloat(rawA);
  }
  if (!Number.isFinite(a)) a = 1;
  return [r, g, b, Math.min(1, Math.max(0, a))];
}

function rgbToHex(r: number, g: number, b: number): string {
  const clampByte = (n: number) => Math.min(255, Math.max(0, Math.round(n)));
  return `#${[clampByte(r), clampByte(g), clampByte(b)]
    .map((v) => v.toString(16).padStart(2, "0"))
    .join("")}`;
}

function resolveActiveFullBleedMapColor(): string {
  if (
    document.querySelector(
      '.pt-mapmodal-fullscreen:not(.is-closing)[data-layer-mode="streets"], .app-shell.is-zones .plotmap-shell[data-base-layer="streets"]',
    )
  ) {
    return "#f2f1ec";
  }
  return "#15221c";
}

function isFullBleedMapActive(viewportW: number): boolean {
  if (document.querySelector(".pt-mapmodal-fullscreen:not(.is-closing)")) {
    return true;
  }
  const zonesShell = document.querySelector(".app-shell.is-zones");
  if (!zonesShell) return false;
  if (viewportW <= 900) return true;
  return Boolean(zonesShell.querySelector(".zones-map-area"));
}

function doesPanelCoverFullTopEdge(
  bd: HTMLElement,
  panel: HTMLElement | null,
  viewportW: number,
  anyKbOpen: boolean,
): boolean {
  if (!panel) return false;
  if (panel.dataset.dragging === "true") return false;
  if (viewportW >= 760) return false;
  if (panel.matches(PARTIAL_MOBILE_SHEET_SELECTOR)) return false;
  if (bd.matches(PARTIAL_ONLY_BACKDROP_SELECTOR)) return false;

  if (
    bd.classList.contains("is-confirm-overlay") &&
    !panel.matches(
      ".pt-avatar-crop-sheet, .broadcast-notice-modal, .hh-profile-sheet, .qr-scanner-modal",
    )
  ) {
    return false;
  }

  if (panel.dataset.animating !== "true" && !anyKbOpen && bd.dataset.kbOpen !== "true") {
    const vvTop =
      typeof window !== "undefined" && window.visualViewport ? window.visualViewport.offsetTop : 0;
    const rect = panel.getBoundingClientRect();
    if (rect.height > 0 && (rect.top - vvTop > 2 || rect.width < viewportW - 4)) {
      return false;
    }
  }

  return true;
}

function applyThemeColorMetaTags(
  targetColor: string | null,
  forceWebKitFlush: boolean,
  mapFlushColor = "#15221c",
): void {
  if (typeof document === "undefined") return;
  if (pendingThemeFlushRaf && typeof window !== "undefined") {
    window.cancelAnimationFrame(pendingThemeFlushRaf);
    pendingThemeFlushRaf = 0;
  }

  let metas = Array.from(document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]'));

  // Khi đang ở màn hình bản đồ tràn toàn khung nhìn (không có popup đè lên trên):
  // ghi đè màu nền bản đồ hiện hành trước khi xóa `content` + gắn `media="not all"` (không tháo node để giữ nguyên cây React <head>)
  // buộc WebKit / iOS Safari hủy tức thì màu `#ffffff` đã lưu đệm và không dựng dải mờ trắng phía trên bản đồ.
  if (targetColor === null) {
    for (let i = 0; i < metas.length; i++) {
      const m = metas[i];
      if (m.dataset.pucMuted !== "1") {
        m.dataset.pucOrigMedia = m.getAttribute("media") ?? "";
        m.dataset.pucMuted = "1";
      }
      if (m.dataset.pucMapFlush !== mapFlushColor || m.hasAttribute("content")) {
        if (m.getAttribute("media") === "not all") {
          m.removeAttribute("media");
        }
        m.setAttribute("content", mapFlushColor);
        m.dataset.pucMapFlush = mapFlushColor;
        m.removeAttribute("content");
      }
      if (m.getAttribute("media") !== "not all") {
        m.setAttribute("media", "not all");
      }
    }
    return;
  }

  if (metas.length === 0 && document.head) {
    const created = document.createElement("meta");
    created.setAttribute("name", "theme-color");
    created.setAttribute("content", targetColor);
    document.head.appendChild(created);
    metas = [created];
  }

  const unmuteAndWrite = (colorValue: string) => {
    for (let i = 0; i < metas.length; i++) {
      const m = metas[i];
      if (m.dataset.pucMuted === "1") {
        const origMedia = m.dataset.pucOrigMedia ?? "";
        if (origMedia) {
          m.setAttribute("media", origMedia);
        } else {
          m.removeAttribute("media");
        }
        delete m.dataset.pucMuted;
        delete m.dataset.pucOrigMedia;
        delete m.dataset.pucMapFlush;
      }
      if (m.getAttribute("content") !== colorValue) {
        m.setAttribute("content", colorValue);
      }
    }
  };

  if (forceWebKitFlush && targetColor === "#ffffff") {
    unmuteAndWrite("#fefefe");
    if (typeof window !== "undefined") {
      pendingThemeFlushRaf = window.requestAnimationFrame(() => {
        pendingThemeFlushRaf = 0;
        const freshMetas = document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]');
        for (let i = 0; i < freshMetas.length; i++) {
          freshMetas[i].setAttribute("content", "#ffffff");
        }
      });
    }
    return;
  }

  unmuteAndWrite(targetColor);
}

/**
 * Đồng bộ màu nền gốc (`<html>`) và thẻ `<meta name="theme-color">` với bề mặt thực tế
 * đang chiếm cạnh trên cùng của màn hình (`y = 0`):
 * - Ở tab bản đồ tràn viền (không có popup phủ mờ): tắt khối màu cố định cạnh trên để bản đồ tràn toàn màn hình liền mạch.
 * - Khi bật popup nền mờ: phủ mờ đồng nhất cả cạnh trên khớp với backdrop.
 * - Khi chuyển về các tab nền trắng: ép làm mới tức thì về `#ffffff`, không kẹt màu cũ.
 */
export function syncViewportTopSurfaceColor(forceFlush = false): void {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  const root = document.documentElement;
  const body = document.body;
  if (!root || !body) return;

  if (!forceFlush && topSyncDoneInCurrentFrame) {
    return;
  }
  topSyncDoneInCurrentFrame = true;
  if (!lastTopSyncRaf) {
    lastTopSyncRaf = window.requestAnimationFrame(() => {
      lastTopSyncRaf = 0;
      topSyncDoneInCurrentFrame = false;
    });
  }

  const viewportW = window.innerWidth || 0;
  const basePageColor = "#ffffff";
  const mapBleedActive = isFullBleedMapActive(viewportW);

  let r = 255;
  let g = 255;
  let b = 255;
  let coveredByOpaqueSheet = false;

  const rawBackdrops = Array.from(
    document.querySelectorAll<HTMLElement>(OVERLAY_BACKDROP_SELECTOR),
  );

  const activeLayers: Array<{
    bd: HTMLElement;
    panel: HTMLElement | null;
    cs: CSSStyleDeclaration;
    opacity: number;
    zIndex: number;
    domOrder: number;
  }> = [];

  for (let i = 0; i < rawBackdrops.length; i++) {
    const bd = rawBackdrops[i];
    if (bd.classList.contains("is-closing") || bd.dataset.closing === "true") continue;
    if (bd.classList.contains("eh-drawer-backdrop") && !bd.classList.contains("is-open")) continue;

    const cs = window.getComputedStyle(bd);
    if (cs.display === "none" || cs.visibility === "hidden") continue;
    const opacity = Number.parseFloat(cs.opacity || "1");
    if (!Number.isFinite(opacity) || opacity <= 0.05) continue;

    const panel = bd.querySelector<HTMLElement>(DIRECT_PANEL_SELECTOR);
    if (panel && (panel.classList.contains("is-closing") || panel.dataset.closing === "true")) {
      continue;
    }

    const parsedZ = Number.parseInt(cs.zIndex, 10);
    activeLayers.push({
      bd,
      panel,
      cs,
      opacity: Math.min(1, Math.max(0, opacity)),
      zIndex: Number.isFinite(parsedZ) ? parsedZ : 0,
      domOrder: i,
    });
  }

  activeLayers.sort((a, bLayer) =>
    a.zIndex !== bLayer.zIndex ? a.zIndex - bLayer.zIndex : a.domOrder - bLayer.domOrder,
  );

  const anyKbOpen = activeLayers.some((layer) => layer.bd.dataset.kbOpen === "true");
  let isDimmedAtTop = false;
  for (let i = 0; i < activeLayers.length; i++) {
    const layer = activeLayers[i];
    if (doesPanelCoverFullTopEdge(layer.bd, layer.panel, viewportW, anyKbOpen)) {
      const panelRgba = layer.panel
        ? parseCssRgba(window.getComputedStyle(layer.panel).backgroundColor)
        : null;
      if (panelRgba && panelRgba[3] > 0.01) {
        const pa = panelRgba[3];
        r = r * (1 - pa) + panelRgba[0] * pa;
        g = g * (1 - pa) + panelRgba[1] * pa;
        b = b * (1 - pa) + panelRgba[2] * pa;
      } else {
        r = 255;
        g = 255;
        b = 255;
      }
      coveredByOpaqueSheet = true;
      isDimmedAtTop = false;
    } else {
      const bdRgba = parseCssRgba(layer.cs.backgroundColor);
      const effAlpha = bdRgba ? Math.min(1, Math.max(0, bdRgba[3] * layer.opacity)) : 0;
      if (bdRgba && effAlpha > 0.01) {
        r = r * (1 - effAlpha) + bdRgba[0] * effAlpha;
        g = g * (1 - effAlpha) + bdRgba[1] * effAlpha;
        b = b * (1 - effAlpha) + bdRgba[2] * effAlpha;
        isDimmedAtTop = true;
      }
    }
  }

  if (mapBleedActive && !isDimmedAtTop && !coveredByOpaqueSheet) {
    const mapSurfaceColor = resolveActiveFullBleedMapColor();
    lastAppliedTopState = `map-bleed:${mapSurfaceColor}`;
    delete root.dataset.topDimmed;
    root.dataset.mapBleed = "true";
    applyThemeColorMetaTags(null, false, mapSurfaceColor);
    if (root.style.backgroundColor) root.style.removeProperty("background-color");
    if (body.style.backgroundColor) body.style.removeProperty("background-color");
    return;
  }

  delete root.dataset.mapBleed;

  // Trên màn hình lớn / Laptop (không ở chế độ bản đồ tràn viền): không đổi màu nền gốc <html>/<body>
  // khi đóng mở ngăn kéo để tránh ép trình duyệt tính lại style và vẽ lại toàn bộ khung nền 1920px ở Frame 0.
  if (viewportW >= 760 && !mapBleedActive) {
    const wasMapBleed = lastAppliedTopState.startsWith("map-bleed:");
    const wasNonWhite = Boolean(lastAppliedTopState && lastAppliedTopState !== basePageColor);
    lastAppliedTopState = basePageColor;
    if (wasMapBleed || wasNonWhite || forceFlush) {
      applyThemeColorMetaTags(basePageColor, false);
    }
    if (root.dataset.topDimmed) delete root.dataset.topDimmed;
    if (root.style.backgroundColor) root.style.removeProperty("background-color");
    if (body.style.backgroundColor) body.style.removeProperty("background-color");
    return;
  }

  const topColor = isDimmedAtTop ? rgbToHex(r, g, b) : basePageColor;
  const wasNonWhite = Boolean(lastAppliedTopState && lastAppliedTopState !== "#ffffff");
  const stateChanged = topColor !== lastAppliedTopState;
  lastAppliedTopState = topColor;

  applyThemeColorMetaTags(topColor, topColor === "#ffffff" && (forceFlush || (wasNonWhite && stateChanged)));

  if (isDimmedAtTop) {
    root.dataset.topDimmed = "true";
    if (root.style.backgroundColor !== topColor) {
      root.style.backgroundColor = topColor;
    }
    if (body.style.backgroundColor !== basePageColor) {
      body.style.backgroundColor = basePageColor;
    }
  } else {
    delete root.dataset.topDimmed;
    if (viewportW < 760) {
      if (root.style.backgroundColor !== basePageColor) {
        root.style.backgroundColor = basePageColor;
      }
      if (body.style.backgroundColor !== basePageColor) {
        body.style.backgroundColor = basePageColor;
      }
    } else {
      if (root.style.backgroundColor) root.style.removeProperty("background-color");
      if (body.style.backgroundColor) body.style.removeProperty("background-color");
    }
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
  panel.style.willChange = "transform";
  panel.style.backfaceVisibility = "hidden";
  panel.style.setProperty("-webkit-backface-visibility", "hidden");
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
      if ((window.innerWidth || 0) < 760) {
        syncViewportTopSurfaceColor();
      }
      return;
    }

    panel.style.setProperty("animation", "none", "important");
    panel.style.transform = "";
    panel.style.willChange = "auto";
    panel.style.backfaceVisibility = "";
    panel.style.removeProperty("-webkit-backface-visibility");

    if (backdrop) {
      backdrop.style.setProperty("animation", "none", "important");
      backdrop.style.opacity = "1";
    }

    if ((window.innerWidth || 0) < 760) {
      syncViewportTopSurfaceColor();
    }
    onSettled?.();
  };

  const handleAnimationEnd = (event: AnimationEvent) => {
    if (event.target !== panel) return;
    const anim = (event as AnimationEvent & { animation?: Animation }).animation;
    if (anim?.effect && "pseudoElement" in anim.effect && anim.effect.pseudoElement) {
      return;
    }
    settle();
  };

  panel.addEventListener("animationend", handleAnimationEnd);
  const fallbackTimer = window.setTimeout(() => {
    if (
      typeof panel.getAnimations === "function" &&
      panel.getAnimations().some((anim) => anim.playState === "running")
    ) {
      window.setTimeout(settle, 180);
      return;
    }
    settle();
  }, POPUP_OPEN_MS + 340);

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
    const startY = Math.round(readCurrentTranslateY(panel));
    panel.style.transition = "none";
    panel.style.opacity = "1";
    panel.style.transform = `translate3d(0, ${startY}px, 0)`;
    void panel.offsetWidth;
    panel.style.setProperty(
      "transition",
      `opacity ${durationMs}ms ease, transform ${durationMs}ms ease`,
      "important",
    );
    panel.style.opacity = "0";
    panel.style.transform = `translate3d(0, ${startY + 6}px, 0)`;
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
