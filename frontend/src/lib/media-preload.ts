"use client";

import {
  AUTH_EXPIRED_EVENT,
  AUTH_LOGOUT_EVENT,
  AUTH_SCOPE_CHANGED_EVENT,
} from "@/lib/api-client";
import { isSafeMediaUrl } from "@/utils/url-safety";

const VIDEO_MEDIA_RE = /\.(mp4|webm|mov|m4v|3gp)(\?|$)/i;
const MAX_PRELOADED_IMAGES = 36;

interface PreloadedImageEntry {
  img: HTMLImageElement;
  w: number;
  h: number;
}

const preloadedImages = new Map<string, PreloadedImageEntry>();
const inflightUrls = new Set<string>();

function touchLru(url: string, entry: PreloadedImageEntry): void {
  preloadedImages.delete(url);
  preloadedImages.set(url, entry);
  while (preloadedImages.size > MAX_PRELOADED_IMAGES) {
    const oldestKey = preloadedImages.keys().next().value;
    if (oldestKey === undefined) break;
    preloadedImages.delete(oldestKey);
  }
}

export function clearPreloadedMediaImages(): void {
  preloadedImages.clear();
  inflightUrls.clear();
}

if (typeof window !== "undefined") {
  window.addEventListener(AUTH_LOGOUT_EVENT, clearPreloadedMediaImages);
  window.addEventListener(AUTH_EXPIRED_EVENT, clearPreloadedMediaImages);
  window.addEventListener(AUTH_SCOPE_CHANGED_EVENT, clearPreloadedMediaImages);
}

export function getPreloadedImageDims(url: string): { w: number; h: number } | undefined {
  const hit = preloadedImages.get(url);
  if (!hit || hit.w <= 0 || hit.h <= 0) return undefined;
  return { w: hit.w, h: hit.h };
}

export function recordPreloadedImageDims(
  url: string,
  w: number,
  h: number,
  sourceImg?: HTMLImageElement,
): void {
  if (!url || !w || !h || !Number.isFinite(w) || !Number.isFinite(h)) return;
  const existing = preloadedImages.get(url);
  if (existing) {
    existing.w = w;
    existing.h = h;
    touchLru(url, existing);
    return;
  }
  if (typeof window === "undefined") return;
  const img = sourceImg ?? new window.Image();
  if (!sourceImg) {
    img.decoding = "async";
    img.src = url;
  }
  touchLru(url, { img, w, h });
}

export function preloadMediaImage(url: string | null | undefined): void {
  if (typeof window === "undefined" || !url) return;
  if (!isSafeMediaUrl(url) || VIDEO_MEDIA_RE.test(url)) return;
  if (preloadedImages.has(url) || inflightUrls.has(url)) return;

  inflightUrls.add(url);
  const img = new window.Image();
  img.decoding = "async";

  const finalize = () => {
    inflightUrls.delete(url);
    const w = img.naturalWidth;
    const h = img.naturalHeight;
    if (w > 0 && h > 0) {
      touchLru(url, { img, w, h });
    }
  };

  img.onload = () => {
    if (typeof img.decode === "function") {
      img.decode().then(finalize, finalize);
    } else {
      finalize();
    }
  };
  img.onerror = () => {
    inflightUrls.delete(url);
  };
  img.src = url;
}

export function preloadMediaUrls(
  urls?: ReadonlyArray<string | null | undefined> | null,
  fallbackUrl?: string | null,
  limit = 1,
): void {
  if (typeof window === "undefined" || limit <= 0) return;
  const list = urls && urls.length > 0 ? urls : fallbackUrl ? [fallbackUrl] : [];
  let count = 0;
  for (const raw of list) {
    if (!raw || !isSafeMediaUrl(raw) || VIDEO_MEDIA_RE.test(raw)) continue;
    preloadMediaImage(raw);
    count += 1;
    if (count >= limit) break;
  }
}

/**
 * Làm nóng nhẹ ảnh đầu tiên của các dòng nhật ký đang hiển thị khi mạng tốt và máy không ở chế độ tiết kiệm (`data-perf="lite"`).
 * Tải tuần tự từng ảnh trong thời gian rỗi để không tranh băng thông với API chính.
 */
export function scheduleIdleMediaWarmup(
  candidates: ReadonlyArray<string | null | undefined>,
  maxCount = 6,
): () => void {
  if (typeof window === "undefined") return () => {};
  const root = document.documentElement;
  if (root.dataset.perf === "lite" || (root.dataset.net && root.dataset.net !== "good")) {
    return () => {};
  }

  const queue: string[] = [];
  const seen = new Set<string>();
  for (const raw of candidates) {
    if (!raw || seen.has(raw) || !isSafeMediaUrl(raw) || VIDEO_MEDIA_RE.test(raw)) continue;
    if (preloadedImages.has(raw)) continue;
    seen.add(raw);
    queue.push(raw);
    if (queue.length >= maxCount) break;
  }
  if (queue.length === 0) return () => {};

  let cancelled = false;
  let timerId = 0;
  let idleId = 0;
  const ric = (
    window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    }
  ).requestIdleCallback;
  const cic = (
    window as Window & {
      cancelIdleCallback?: (id: number) => void;
    }
  ).cancelIdleCallback;

  let cursor = 0;
  const step = () => {
    if (cancelled || cursor >= queue.length) return;
    preloadMediaImage(queue[cursor]);
    cursor += 1;
    if (cursor < queue.length) {
      timerId = window.setTimeout(() => {
        if (cancelled) return;
        if (typeof ric === "function") {
          idleId = ric(step, { timeout: 1200 });
        } else {
          step();
        }
      }, 140);
    }
  };

  if (typeof ric === "function") {
    idleId = ric(step, { timeout: 900 });
  } else {
    timerId = window.setTimeout(step, 180);
  }

  return () => {
    cancelled = true;
    if (timerId) window.clearTimeout(timerId);
    if (idleId && typeof cic === "function") cic(idleId);
  };
}

