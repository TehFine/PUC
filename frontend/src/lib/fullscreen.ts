"use client";

import type * as Leaflet from "leaflet";

interface WebkitFullscreenDocument extends Document {
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
}

interface WebkitFullscreenElement extends HTMLElement {
  webkitRequestFullscreen?: () => Promise<void> | void;
}

export function getNativeFullscreenElement(): Element | null {
  if (typeof document === "undefined") return null;
  const doc = document as WebkitFullscreenDocument;
  return doc.fullscreenElement ?? doc.webkitFullscreenElement ?? null;
}

export function canUseNativeFullscreen(el?: HTMLElement | null): boolean {
  if (typeof document === "undefined") return false;
  const target = (el ?? document.documentElement) as WebkitFullscreenElement;
  return (
    typeof target.requestFullscreen === "function" ||
    typeof target.webkitRequestFullscreen === "function"
  );
}

export async function requestNativeFullscreen(el: HTMLElement): Promise<boolean> {
  const target = el as WebkitFullscreenElement;
  try {
    if (typeof target.requestFullscreen === "function") {
      await target.requestFullscreen();
      return true;
    }
    if (typeof target.webkitRequestFullscreen === "function") {
      await target.webkitRequestFullscreen();
      return true;
    }
  } catch {
    // Môi trường iOS Safari trên iPhone hoặc trình duyệt nhúng (Zalo/Facebook) chặn Fullscreen API trên thẻ div:
    // giao diện sẽ tự động chuyển sang chế độ phủ kín toàn khung nhìn CSS (100dvw x --app-vh).
  }
  return false;
}

export async function exitNativeFullscreen(): Promise<void> {
  if (typeof document === "undefined") return;
  const doc = document as WebkitFullscreenDocument;
  try {
    if (doc.fullscreenElement && typeof doc.exitFullscreen === "function") {
      await doc.exitFullscreen();
      return;
    }
    if (doc.webkitFullscreenElement && typeof doc.webkitExitFullscreen === "function") {
      await doc.webkitExitFullscreen();
    }
  } catch {
    // Bỏ qua nếu người dùng đã bấm phím Esc thoát trước đó.
  }
}

/**
 * Kích hoạt tính lại kích thước bản đồ Leaflet qua nhiều nhịp khung hình liên tiếp
 * để triệt tiêu hoàn toàn viền xám khi ẩn/hiện thanh địa chỉ di động, xoay ngang máy hoặc bật toàn màn hình.
 */
export function scheduleLeafletResize(map: Leaflet.Map | null | undefined): () => void {
  if (!map || typeof window === "undefined") return () => {};

  const safeInvalidate = () => {
    try {
      const container = map.getContainer?.();
      if (!container || !container.isConnected || container.classList.contains("is-map-zooming")) {
        return;
      }
      map.invalidateSize({ pan: false, animate: false });
    } catch {
      // Bỏ qua nếu bản đồ đã unmount.
    }
  };

  safeInvalidate();
  const rafId = window.requestAnimationFrame(safeInvalidate);
  const t1 = window.setTimeout(safeInvalidate, 140);
  const t2 = window.setTimeout(safeInvalidate, 340);

  return () => {
    window.cancelAnimationFrame(rafId);
    window.clearTimeout(t1);
    window.clearTimeout(t2);
  };
}

