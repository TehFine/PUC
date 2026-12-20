"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { createPortal } from "react-dom";
import { CloseCircleIcon } from "@/components/ui/CloseCircleIcon";
import { IosSpinner } from "@/components/ui/IosSpinner";
import { PublicIcon } from "@/components/ui/PublicIcon";
import { useBackLayer } from "@/lib/back-navigation";
import {
  getPreloadedImageDims,
  preloadMediaImage,
  recordPreloadedImageDims,
} from "@/lib/media-preload";
import {
  appleRubberBand,
  resolveIosReboundMotion,
  triggerTactileDetent,
} from "@/lib/ios-physics";
import {
  animatePopupExit,
  attachSmoothSheetSettle,
  spawnExitCloneIfNeeded,
  syncViewportTopSurfaceColor,
} from "@/lib/popup-motion";
import { lockRootScroll } from "@/lib/scroll-lock";
import { isSafeMediaUrl } from "@/utils/url-safety";

export function isVideoMediaUrl(url: string): boolean {
  return /\.(mp4|webm|mov|m4v|3gp)(\?|$)/i.test(url);
}

function isVideoUrl(url: string): boolean {
  return isVideoMediaUrl(url);
}

export function classifyMediaUrls(
  urls?: ReadonlyArray<string | null | undefined> | null,
  fallbackUrl?: string | null,
): {
  urls: string[];
  photoCount: number;
  videoCount: number;
  allVideo: boolean;
  allPhoto: boolean;
  hasBoth: boolean;
} {
  const safe = extractSafeMediaUrls(urls, fallbackUrl);
  let videoCount = 0;
  for (const u of safe) {
    if (isVideoMediaUrl(u)) videoCount += 1;
  }
  const photoCount = safe.length - videoCount;
  return {
    urls: safe,
    photoCount,
    videoCount,
    allVideo: videoCount > 0 && photoCount === 0,
    allPhoto: photoCount > 0 && videoCount === 0,
    hasBoth: photoCount > 0 && videoCount > 0,
  };
}

export function formatMediaPreviewButtonLabel(
  urls?: ReadonlyArray<string | null | undefined> | null,
  fallbackUrl?: string | null,
): string {
  const { urls: safe, photoCount, videoCount, allVideo, allPhoto } = classifyMediaUrls(
    urls,
    fallbackUrl,
  );
  if (safe.length === 0) return "Xem minh chứng";
  if (allVideo) {
    return videoCount > 1 ? `Xem video (${videoCount})` : "Xem video";
  }
  if (allPhoto) {
    return photoCount > 1 ? `Xem ảnh (${photoCount})` : "Xem ảnh";
  }
  return `Xem ảnh, video (${safe.length})`;
}

export function formatMediaSubjectNoun(
  urls?: ReadonlyArray<string | null | undefined> | null,
  fallbackUrl?: string | null,
): string {
  const { allVideo, allPhoto } = classifyMediaUrls(urls, fallbackUrl);
  if (allVideo) return "Video";
  if (allPhoto) return "Ảnh";
  return "Ảnh, video";
}

export function extractSafeMediaUrls(
  urls?: ReadonlyArray<string | null | undefined> | null,
  fallbackUrl?: string | null,
): string[] {
  const raw =
    urls && urls.length > 0
      ? urls
      : fallbackUrl
        ? [fallbackUrl]
        : [];
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!isSafeMediaUrl(item)) continue;
    const canonical = item.replace(/\/video\.(mp4|webm)$/i, "");
    if (seen.has(canonical)) {
      if (isVideoUrl(item)) {
        const idx = unique.findIndex(
          (existing) => existing.replace(/\/video\.(mp4|webm)$/i, "") === canonical,
        );
        if (idx >= 0) unique[idx] = item;
      }
      continue;
    }
    seen.add(canonical);
    unique.push(item);
  }
  return unique;
}

export interface MediaBottomSheetProps {
  urls?: ReadonlyArray<string | null | undefined> | null;
  fallbackUrl?: string | null;
  initialIndex?: number;
  title: string;
  subtitle?: string | null;
  onClose: () => void;
  onIndexChange?: (index: number) => void;
}

/**
 * Hộp xem trực tiếp ảnh và video minh chứng bật lên từ cạnh dưới màn hình (Bottom Sheet)
 * trên cả di động lẫn máy tính, hỗ trợ vuốt ngang chuyển ảnh, vuốt xuống để đóng và không mở tab mới.
 */
export function MediaBottomSheet({
  urls,
  fallbackUrl,
  initialIndex = 0,
  title,
  subtitle,
  onClose,
  onIndexChange,
}: MediaBottomSheetProps) {
  void subtitle;
  const items = useMemo(
    () =>
      extractSafeMediaUrls(urls, fallbackUrl).map((url) => ({
        url,
        isVideo: isVideoUrl(url),
      })),
    [urls, fallbackUrl],
  );

  const [index, setIndex] = useState(() =>
    items.length > 0 ? Math.max(0, Math.min(initialIndex, items.length - 1)) : 0,
  );
  const [fittedIndex, setFittedIndex] = useState(() =>
    items.length > 0 ? Math.max(0, Math.min(initialIndex, items.length - 1)) : 0,
  );
  const [zoomState, setZoomState] = useState<{ slide: number; pct: number }>({
    slide: 0,
    pct: 100,
  });
  const [panSlideIndex, setPanSlideIndex] = useState<number | null>(null);
  const [liveStatus, setLiveStatus] = useState("");
  const [failedUrls, setFailedUrls] = useState<Record<string, boolean>>({});
  const [dimsByUrl, setDimsByUrl] = useState<Record<string, { w: number; h: number }>>(() => {
    const initial: Record<string, { w: number; h: number }> = {};
    for (const item of items) {
      if (item.isVideo) continue;
      const preloaded = getPreloadedImageDims(item.url);
      if (preloaded) {
        initial[item.url] = preloaded;
      }
    }
    return initial;
  });
  const [vpSize, setVpSize] = useState<{ vw: number; vh: number }>(() => {
    if (typeof window === "undefined") return { vw: 390, vh: 844 };
    return {
      vw: window.innerWidth,
      vh: Math.round(window.visualViewport?.height ?? window.innerHeight),
    };
  });

  const panelRef = useRef<HTMLDivElement>(null);
  const backdropRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const thumbsRef = useRef<HTMLDivElement>(null);
  const zoomOutBtnRef = useRef<HTMLButtonElement>(null);
  const zoomPctBtnRef = useRef<HTMLButtonElement>(null);
  const zoomInBtnRef = useRef<HTMLButtonElement>(null);
  const zoomRef = useRef<{ z: number; x: number; y: number }>({ z: 1, x: 0, y: 0 });
  const zoomSmoothTimerRef = useRef<number>(0);
  const zoomStateCommitTimerRef = useRef<number>(0);
  const wheelRafRef = useRef<number>(0);
  const pendingWheelRef = useRef<{ targetZ: number; clientX: number; clientY: number } | null>(null);
  const lastTapRef = useRef<{ time: number; x: number; y: number }>({ time: 0, x: 0, y: 0 });
  const backdropDownRef = useRef(false);
  const suppressBackdropClickRef = useRef(false);
  const isClosingRef = useRef(false);
  const onCloseRef = useRef(onClose);
  const onIndexChangeRef = useRef(onIndexChange);
  const itemsRef = useRef(items);
  const scrollRafRef = useRef<number>(0);
  const animRafRef = useRef<number>(0);
  const settleTimerRef = useRef<number>(0);
  const snapBackTimerRef = useRef<number>(0);
  const edgeSnapTimerRef = useRef<number>(0);
  const programmaticTargetRef = useRef<number | null>(null);
  const safeIndexRef = useRef(0);
  const fittedIndexRef = useRef(0);
  const announcedIndexRef = useRef(-1);
  const isUserTouchingRef = useRef(false);
  const isNativeScrollingRef = useRef(false);
  const isMouseDraggingTrackRef = useRef(false);

  const safeIndex = items.length > 0 ? Math.max(0, Math.min(index, items.length - 1)) : 0;
  const safeFittedIndex =
    items.length > 0 ? Math.max(0, Math.min(fittedIndex, items.length - 1)) : 0;
  const activeItem = items[safeIndex] ?? null;
  const fittedItem = items[safeFittedIndex] ?? activeItem;
  const zoomPct = zoomState.slide === safeIndex ? zoomState.pct : 100;
  const isPanningZoom = panSlideIndex === safeIndex;

  const recordMediaDimensions = useCallback((url: string, w: number, h: number, sourceImg?: HTMLImageElement) => {
    if (!w || !h || !Number.isFinite(w) || !Number.isFinite(h)) return;
    recordPreloadedImageDims(url, w, h, sourceImg);
    setDimsByUrl((prev) => {
      const cur = prev[url];
      if (cur && cur.w === w && cur.h === h) return prev;
      return { ...prev, [url]: { w, h } };
    });
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const syncViewport = () => {
      setVpSize({
        vw: window.innerWidth,
        vh: Math.round(window.visualViewport?.height ?? window.innerHeight),
      });
    };
    syncViewport();
    window.addEventListener("resize", syncViewport);
    window.visualViewport?.addEventListener("resize", syncViewport);
    return () => {
      window.removeEventListener("resize", syncViewport);
      window.visualViewport?.removeEventListener("resize", syncViewport);
    };
  }, []);

  useLayoutEffect(() => {
    const track = trackRef.current;
    if (!track) return;
    const imgs = track.querySelectorAll<HTMLImageElement>("img.media-bs-media");
    imgs.forEach((img) => {
      const url = img.dataset.mediaUrl;
      if (url && img.complete && img.naturalWidth > 0 && img.naturalHeight > 0) {
        recordMediaDimensions(url, img.naturalWidth, img.naturalHeight, img);
      }
    });
  }, [items, recordMediaDimensions]);

  useEffect(() => {
    onCloseRef.current = onClose;
    onIndexChangeRef.current = onIndexChange;
  }, [onClose, onIndexChange]);

  useLayoutEffect(() => {
    itemsRef.current = items;
    safeIndexRef.current = safeIndex;
    fittedIndexRef.current = safeFittedIndex;
  }, [items, safeIndex, safeFittedIndex]);

  const getActiveZoomImg = useCallback((): HTMLImageElement | null => {
    const track = trackRef.current;
    if (!track) return null;
    const slide = track.children[safeIndexRef.current] as HTMLElement | undefined;
    if (!slide) return null;
    return slide.querySelector<HTMLImageElement>("img.media-bs-media");
  }, []);

  const syncZoomDockDom = useCallback((pct: number) => {
    const isNowZoomed = pct > 101;
    if (zoomPctBtnRef.current) {
      const nextLabel = `${pct}%`;
      if (zoomPctBtnRef.current.textContent !== nextLabel) {
        zoomPctBtnRef.current.textContent = nextLabel;
      }
    }
    if (zoomOutBtnRef.current) {
      zoomOutBtnRef.current.disabled = pct <= 100;
    }
    if (zoomInBtnRef.current) {
      zoomInBtnRef.current.disabled = pct >= 400;
    }
    panelRef.current?.classList.toggle("is-zoomed", isNowZoomed);
  }, []);

  const applyZoomTransform = useCallback(
    (nextZ: number, nextX: number, nextY: number, smooth = false, commitNow = false) => {
      const clampedZ = nextZ <= 1.02 ? 1 : Math.min(4, Math.max(1, nextZ));
      const stage = stageRef.current;
      const sw = stage?.clientWidth ?? 0;
      const sh = stage?.clientHeight ?? 0;
      const maxX = clampedZ > 1 && sw > 0 ? ((clampedZ - 1) * sw) / 2 : 0;
      const maxY = clampedZ > 1 && sh > 0 ? ((clampedZ - 1) * sh) / 2 : 0;
      const clampedX = clampedZ === 1 ? 0 : Math.max(-maxX, Math.min(maxX, nextX));
      const clampedY = clampedZ === 1 ? 0 : Math.max(-maxY, Math.min(maxY, nextY));

      zoomRef.current = { z: clampedZ, x: clampedX, y: clampedY };

      const img = getActiveZoomImg();
      if (img) {
        if (zoomSmoothTimerRef.current) {
          window.clearTimeout(zoomSmoothTimerRef.current);
          zoomSmoothTimerRef.current = 0;
        }
        if (smooth) {
          img.style.transition = "transform 220ms cubic-bezier(0.22, 1, 0.36, 1)";
          zoomSmoothTimerRef.current = window.setTimeout(() => {
            zoomSmoothTimerRef.current = 0;
            const latestImg = getActiveZoomImg();
            if (latestImg) latestImg.style.transition = "";
          }, 240);
        } else {
          img.style.transition = "none";
        }
        img.style.transform =
          clampedZ === 1
            ? ""
            : `translate3d(${clampedX.toFixed(2)}px, ${clampedY.toFixed(2)}px, 0) scale(${clampedZ.toFixed(4)})`;
      }

      const track = trackRef.current;
      if (track) {
        if (clampedZ > 1) {
          track.style.overflowX = "hidden";
        } else if (!panelRef.current?.dataset.dragging) {
          track.style.overflowX = "";
        }
      }

      const pct = Math.round(clampedZ * 100);
      const curSlide = safeIndexRef.current;
      syncZoomDockDom(pct);

      if (zoomStateCommitTimerRef.current) {
        window.clearTimeout(zoomStateCommitTimerRef.current);
        zoomStateCommitTimerRef.current = 0;
      }

      if (commitNow || smooth || pct === 100) {
        setZoomState((prev) =>
          prev.slide === curSlide && prev.pct === pct ? prev : { slide: curSlide, pct },
        );
      } else {
        zoomStateCommitTimerRef.current = window.setTimeout(() => {
          zoomStateCommitTimerRef.current = 0;
          const settledSlide = safeIndexRef.current;
          const settledPct = Math.round(zoomRef.current.z * 100);
          setZoomState((prev) =>
            prev.slide === settledSlide && prev.pct === settledPct
              ? prev
              : { slide: settledSlide, pct: settledPct },
          );
        }, 140);
      }
    },
    [getActiveZoomImg, syncZoomDockDom],
  );

  const zoomAtPoint = useCallback(
    (targetZ: number, focalClientX?: number, focalClientY?: number, smooth = true) => {
      const curItem = itemsRef.current[safeIndexRef.current];
      if (!curItem || curItem.isVideo) return;
      const stage = stageRef.current;
      const cur = zoomRef.current;
      const nextZ = targetZ <= 1.02 ? 1 : Math.min(4, Math.max(1, targetZ));
      if (!stage || nextZ === 1) {
        applyZoomTransform(1, 0, 0, smooth);
        return;
      }
      const rect = stage.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const relX = focalClientX !== undefined ? focalClientX - cx : 0;
      const relY = focalClientY !== undefined ? focalClientY - cy : 0;
      const nextX = relX - ((relX - cur.x) / cur.z) * nextZ;
      const nextY = relY - ((relY - cur.y) / cur.z) * nextZ;
      applyZoomTransform(nextZ, nextX, nextY, smooth);
    },
    [applyZoomTransform],
  );

  const stepZoom = useCallback(
    (delta: number) => {
      const next = Math.round((zoomRef.current.z + delta) * 100) / 100;
      zoomAtPoint(next, undefined, undefined, true);
    },
    [zoomAtPoint],
  );

  const resetZoom = useCallback(
    (smooth = false) => {
      if (zoomRef.current.z === 1 && zoomRef.current.x === 0 && zoomRef.current.y === 0) return;
      applyZoomTransform(1, 0, 0, smooth);
    },
    [applyZoomTransform],
  );

  const announceSlide = useCallback((settledIdx: number) => {
    const list = itemsRef.current;
    if (list.length <= 1) return;
    if (announcedIndexRef.current === settledIdx) return;
    announcedIndexRef.current = settledIdx;
    const target = list[settledIdx];
    if (!target) return;
    setLiveStatus(`${target.isVideo ? "Video" : "Ảnh"} ${settledIdx + 1} trên ${list.length}`);
  }, []);

  const cancelTrackAnimation = useCallback(() => {
    if (animRafRef.current) {
      cancelAnimationFrame(animRafRef.current);
      animRafRef.current = 0;
    }
    programmaticTargetRef.current = null;
    if (trackRef.current && !isMouseDraggingTrackRef.current) {
      trackRef.current.style.scrollSnapType = "";
    }
  }, []);

  const resolveNearestSlide = useCallback((track: HTMLDivElement): number => {
    const count = track.children.length;
    if (count === 0) return 0;
    const scrollLeft = track.scrollLeft;
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < count; i++) {
      const child = track.children[i] as HTMLElement;
      const dist = Math.abs(child.offsetLeft - scrollLeft);
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = i;
      }
    }
    return bestIdx;
  }, []);

  const animateTrackToSlide = useCallback(
    (targetIdx: number, instant = false) => {
      const list = itemsRef.current;
      if (list.length === 0) return;
      const clamped = Math.max(0, Math.min(targetIdx, list.length - 1));
      if (settleTimerRef.current) {
        window.clearTimeout(settleTimerRef.current);
        settleTimerRef.current = 0;
      }
      isNativeScrollingRef.current = false;
      safeIndexRef.current = clamped;
      fittedIndexRef.current = clamped;
      setIndex(clamped);
      setFittedIndex(clamped);
      onIndexChangeRef.current?.(clamped);

      const track = trackRef.current;
      if (!track) return;
      const slideEl = track.children[clamped] as HTMLElement | undefined;
      const targetLeft = slideEl ? slideEl.offsetLeft : clamped * track.clientWidth;

      if (animRafRef.current) {
        cancelAnimationFrame(animRafRef.current);
        animRafRef.current = 0;
      }

      const reducedMotion =
        typeof window !== "undefined" &&
        typeof window.matchMedia === "function" &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches;

      const startLeft = track.scrollLeft;
      const distance = targetLeft - startLeft;
      if (instant || reducedMotion || Math.abs(distance) < 1.5) {
        programmaticTargetRef.current = null;
        track.style.scrollSnapType = "";
        track.scrollLeft = targetLeft;
        announceSlide(clamped);
        return;
      }

      programmaticTargetRef.current = clamped;
      track.style.scrollSnapType = "none";
      const durationMs = Math.min(320, Math.max(200, Math.abs(distance) * 0.34));
      const startTime = performance.now();

      const tick = (now: number) => {
        const elapsed = now - startTime;
        const t = Math.min(1, elapsed / durationMs);
        const eased = 1 - Math.pow(1 - t, 4);
        const liveTarget = slideEl ? slideEl.offsetLeft : clamped * track.clientWidth;
        track.scrollLeft = startLeft + (liveTarget - startLeft) * eased;
        if (t < 1) {
          animRafRef.current = requestAnimationFrame(tick);
        } else {
          animRafRef.current = 0;
          programmaticTargetRef.current = null;
          track.scrollLeft = liveTarget;
          track.style.scrollSnapType = "";
          announceSlide(clamped);
        }
      };

      animRafRef.current = requestAnimationFrame(tick);
    },
    [announceSlide],
  );

  useLayoutEffect(() => {
    const track = trackRef.current;
    const clamped = items.length > 0 ? Math.max(0, Math.min(initialIndex, items.length - 1)) : 0;
    announcedIndexRef.current = clamped;
    if (!track || items.length <= 1) return;
    const slideEl = track.children[clamped] as HTMLElement | undefined;
    track.scrollLeft = slideEl ? slideEl.offsetLeft : clamped * track.clientWidth;
    // Chỉ căn vị trí ban đầu ngay khi mở để không chớp hình 1 trước khi sang hình đang chọn
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const track = trackRef.current;
    if (!track || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      if (
        isMouseDraggingTrackRef.current ||
        isUserTouchingRef.current ||
        isNativeScrollingRef.current ||
        animRafRef.current ||
        programmaticTargetRef.current !== null
      ) {
        return;
      }
      const cur = fittedIndexRef.current;
      const slideEl = track.children[cur] as HTMLElement | undefined;
      if (slideEl) {
        track.scrollLeft = slideEl.offsetLeft;
      }
    });
    ro.observe(track);
    return () => ro.disconnect();
  }, [items.length]);

  useEffect(() => {
    const track = trackRef.current;
    if (track) {
      const allImgs = track.querySelectorAll<HTMLImageElement>("img.media-bs-media");
      allImgs.forEach((img) => {
        img.style.transition = "";
        img.style.transform = "";
      });
      track.style.overflowX = "";
      const videos = track.querySelectorAll("video");
      videos.forEach((vid, idx) => {
        if (idx !== safeIndex && !vid.paused) {
          vid.pause();
        }
      });
    }
    zoomRef.current = { z: 1, x: 0, y: 0 };
    if (wheelRafRef.current) {
      cancelAnimationFrame(wheelRafRef.current);
      wheelRafRef.current = 0;
    }
    pendingWheelRef.current = null;
    if (zoomStateCommitTimerRef.current) {
      window.clearTimeout(zoomStateCommitTimerRef.current);
      zoomStateCommitTimerRef.current = 0;
    }
    syncZoomDockDom(100);

    const strip = thumbsRef.current;
    if (strip && items.length > 1) {
      const cs = window.getComputedStyle(strip);
      const pad = Number.parseFloat(cs.getPropertyValue("--strip-pad")) || 7;
      const gap = Number.parseFloat(cs.getPropertyValue("--strip-gap")) || 6;
      const inactiveW = Number.parseFloat(cs.getPropertyValue("--thumb-w")) || 48;
      const activeW = Number.parseFloat(cs.getPropertyValue("--thumb-active-w")) || 68;
      const totalWidth = pad * 2 + (items.length - 1) * (inactiveW + gap) + activeW;
      const clientW = strip.clientWidth;
      if (totalWidth > clientW) {
        const activeLeft = pad + safeIndex * (inactiveW + gap);
        const targetLeft = Math.max(
          0,
          Math.min(totalWidth - clientW, activeLeft - (clientW - activeW) / 2),
        );
        strip.scrollTo({ left: targetLeft, behavior: "smooth" });
      }
    }

    if (typeof window !== "undefined") {
      for (const neighborIdx of [safeIndex - 1, safeIndex + 1]) {
        const neighbor = items[neighborIdx];
        if (neighbor && !neighbor.isVideo) {
          preloadMediaImage(neighbor.url);
        }
      }
    }
  }, [safeIndex, items, syncZoomDockDom]);

  useEffect(() => {
    return () => {
      if (scrollRafRef.current) cancelAnimationFrame(scrollRafRef.current);
      if (animRafRef.current) cancelAnimationFrame(animRafRef.current);
      if (wheelRafRef.current) cancelAnimationFrame(wheelRafRef.current);
      if (settleTimerRef.current) window.clearTimeout(settleTimerRef.current);
      if (snapBackTimerRef.current) window.clearTimeout(snapBackTimerRef.current);
      if (edgeSnapTimerRef.current) window.clearTimeout(edgeSnapTimerRef.current);
      if (zoomSmoothTimerRef.current) window.clearTimeout(zoomSmoothTimerRef.current);
      if (zoomStateCommitTimerRef.current) window.clearTimeout(zoomStateCommitTimerRef.current);
    };
  }, []);

  const commitSettledTrackSlide = useCallback(() => {
    if (settleTimerRef.current) {
      window.clearTimeout(settleTimerRef.current);
      settleTimerRef.current = 0;
    }
    const track = trackRef.current;
    if (!track || track.clientWidth <= 0) return;
    if (
      programmaticTargetRef.current !== null ||
      isMouseDraggingTrackRef.current ||
      isUserTouchingRef.current
    ) {
      return;
    }
    isNativeScrollingRef.current = false;
    const settledIdx = resolveNearestSlide(track);
    if (settledIdx !== safeIndexRef.current) {
      safeIndexRef.current = settledIdx;
      setIndex(settledIdx);
      onIndexChangeRef.current?.(settledIdx);
    }
    if (settledIdx !== fittedIndexRef.current) {
      fittedIndexRef.current = settledIdx;
      setFittedIndex(settledIdx);
    }
    announceSlide(settledIdx);
  }, [announceSlide, resolveNearestSlide]);

  const scheduleTrackSettle = useCallback(() => {
    if (settleTimerRef.current) {
      window.clearTimeout(settleTimerRef.current);
    }
    settleTimerRef.current = window.setTimeout(() => {
      settleTimerRef.current = 0;
      commitSettledTrackSlide();
    }, 130);
  }, [commitSettledTrackSlide]);

  useEffect(() => {
    const track = trackRef.current;
    if (!track || items.length <= 1) return;
    const onScrollEnd = () => {
      commitSettledTrackSlide();
    };
    track.addEventListener("scrollend", onScrollEnd);
    return () => {
      track.removeEventListener("scrollend", onScrollEnd);
    };
  }, [commitSettledTrackSlide, items.length]);

  const goTo = useCallback(
    (next: number) => {
      animateTrackToSlide(next, false);
    },
    [animateTrackToSlide],
  );

  const stepSlide = useCallback(
    (delta: number) => {
      const base = programmaticTargetRef.current ?? safeIndexRef.current;
      animateTrackToSlide(base + delta, false);
    },
    [animateTrackToSlide],
  );

  const handleTrackScroll = useCallback(() => {
    if (programmaticTargetRef.current === null && !isMouseDraggingTrackRef.current) {
      isNativeScrollingRef.current = true;
      scheduleTrackSettle();
    }
    if (scrollRafRef.current) return;
    scrollRafRef.current = requestAnimationFrame(() => {
      scrollRafRef.current = 0;
      const track = trackRef.current;
      if (!track || track.clientWidth <= 0) return;
      if (programmaticTargetRef.current !== null || isMouseDraggingTrackRef.current) return;

      const idx = resolveNearestSlide(track);
      if (idx === safeIndexRef.current) return;
      safeIndexRef.current = idx;
      setIndex(idx);
      onIndexChangeRef.current?.(idx);
    });
  }, [resolveNearestSlide, scheduleTrackSettle]);

  const handleClose = useCallback(() => {
    if (isClosingRef.current) return;
    isClosingRef.current = true;
    const duration = animatePopupExit(panelRef.current, backdropRef.current, "sheet");
    window.setTimeout(() => {
      onCloseRef.current();
    }, duration);
  }, []);

  useLayoutEffect(() => {
    const backdropEl = backdropRef.current;
    const panelEl = panelRef.current;
    return () => {
      if (!isClosingRef.current) {
        spawnExitCloneIfNeeded(backdropEl, panelEl, "sheet");
      }
    };
  }, []);

  useBackLayer(true, handleClose);

  // Bộ điều phối cử chỉ hợp nhất 2 trục (vuốt xuống đóng popup, vuốt trái/phải chuyển ảnh) cho cả cảm ứng và chuột
  useEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;

    type GestureAxis =
      | "idle"
      | "pending"
      | "vertical"
      | "horizontal"
      | "horizontal-edge"
      | "zoom-pan"
      | "pinch"
      | "ignore";
    const TOUCH_SLOP_PX = 10;
    const MOUSE_SLOP_PX = 7;

    let axis: GestureAxis = "idle";
    let startX = 0;
    let startY = 0;
    let originX = 0;
    let originY = 0;
    let panBaseX = 0;
    let panBaseY = 0;
    let pinchStartDist = 0;
    let pinchStartZ = 1;
    let pinchBaseX = 0;
    let pinchBaseY = 0;
    let pinchStartRelX = 0;
    let pinchStartRelY = 0;
    let touchMoved = false;
    let startScrollLeft = 0;
    let startSlideIdx = 0;
    let verticalOffset = 0;
    let edgeOffsetX = 0;
    let startedInThumbBar = false;
    let samplesY: { y: number; t: number }[] = [];
    let samplesX: { x: number; t: number }[] = [];

    const isPinchZoomed = () =>
      typeof window !== "undefined" &&
      Boolean(window.visualViewport && window.visualViewport.scale > 1.02);

    const isPhotoActive = () => {
      const cur = itemsRef.current[safeIndexRef.current];
      return Boolean(cur && !cur.isVideo);
    };

    const shouldIgnoreStart = (target: EventTarget | null, clientY: number, isMouse: boolean): boolean => {
      if (isClosingRef.current || panel.style.pointerEvents === "none") return true;
      const el = target instanceof Element ? target : null;
      if (!el) return true;
      if (
        el.closest(
          ".media-bs-close, .media-bs-zoom-bar, input, textarea, select, [contenteditable='true']",
        )
      ) {
        return true;
      }
      if (isMouse && el.closest(".media-bs-floating-nav")) {
        return true;
      }
      const videoEl = el.closest("video");
      if (videoEl) {
        const rect = videoEl.getBoundingClientRect();
        // Nhường thanh điều khiển gốc ở đáy video (tua, âm lượng, toàn màn hình)
        if (clientY >= rect.bottom - 64) {
          return true;
        }
      }
      return false;
    };

    const clearSnapTimer = () => {
      if (snapBackTimerRef.current) {
        window.clearTimeout(snapBackTimerRef.current);
        snapBackTimerRef.current = 0;
      }
    };

    const setVerticalVisuals = (dy: number) => {
      panel.style.transform = dy === 0 ? "" : `translate3d(0, ${dy}px, 0)`;
      const bd = backdropRef.current;
      if (bd) {
        const denom = Math.max(260, panel.offsetHeight * 0.78);
        const progress = Math.max(0, Math.min(1, dy / denom));
        bd.style.opacity = dy <= 0 ? "1" : (1 - progress * 0.62).toFixed(3);
      }
    };

    const beginVerticalDrag = (currentY: number) => {
      clearSnapTimer();
      axis = "vertical";
      originY = currentY;
      verticalOffset = 0;
      samplesY = [{ y: currentY, t: performance.now() }];
      delete panel.dataset.animating;
      panel.dataset.dragging = "true";
      syncViewportTopSurfaceColor();
      panel.style.willChange = "transform";
      panel.style.backfaceVisibility = "hidden";
      panel.style.setProperty("-webkit-backface-visibility", "hidden");
      panel.style.setProperty("animation", "none", "important");
      panel.style.transition = "none";
      const bd = backdropRef.current;
      if (bd) {
        bd.style.setProperty("animation", "none", "important");
        bd.style.transition = "none";
      }
      const track = trackRef.current;
      if (track) {
        track.style.overflowX = "hidden";
      }
    };

    const updateVerticalDrag = (currentY: number) => {
      const raw = currentY - originY;
      verticalOffset = raw < 0 ? appleRubberBand(raw, 200, 0.24) : raw;
      setVerticalVisuals(verticalOffset);
      samplesY.push({ y: currentY, t: performance.now() });
      if (samplesY.length > 12) samplesY.shift();
    };

    const abortVerticalDrag = () => {
      clearSnapTimer();
      const track = trackRef.current;
      if (track) track.style.overflowX = "";
      delete panel.dataset.dragging;
      panel.style.willChange = "auto";
      panel.style.backfaceVisibility = "visible";
      panel.style.setProperty("-webkit-backface-visibility", "visible");
      panel.style.transition = "";
      panel.style.transform = "";
      const bd = backdropRef.current;
      if (bd) {
        bd.style.transition = "";
        bd.style.opacity = "1";
      }
      verticalOffset = 0;
      samplesY = [];
      axis = "ignore";
      syncViewportTopSurfaceColor();
    };

    const snapVerticalBack = (releaseVelocity = 0) => {
      const { ease, durationMs } = resolveIosReboundMotion(releaseVelocity, {
        bounce: 0.28,
        duration: 395,
      });
      panel.style.transition = `transform ${durationMs}ms ${ease}`;
      panel.style.transform = "translate3d(0, 0, 0)";
      const bd = backdropRef.current;
      if (bd) {
        bd.style.transition = `opacity ${Math.min(280, durationMs)}ms ease`;
        bd.style.opacity = "1";
      }
      snapBackTimerRef.current = window.setTimeout(() => {
        snapBackTimerRef.current = 0;
        delete panel.dataset.dragging;
        panel.style.willChange = "auto";
        panel.style.backfaceVisibility = "visible";
        panel.style.setProperty("-webkit-backface-visibility", "visible");
        panel.style.transition = "";
        panel.style.transform = "";
        if (bd) {
          bd.style.transition = "";
          bd.style.opacity = "1";
        }
        syncViewportTopSurfaceColor();
      }, durationMs + 24);
    };

    const finishVerticalDrag = (cancelled: boolean) => {
      const track = trackRef.current;
      if (track) track.style.overflowX = "";
      const now = performance.now();
      const recent = samplesY.filter((s) => now - s.t <= 100);
      const first = recent[0] ?? samplesY[0];
      const last = samplesY[samplesY.length - 1];
      const velocityY =
        first && last && last.t > first.t ? (last.y - first.y) / (last.t - first.t) : 0;
      const dismissDistance = Math.min(115, Math.max(56, panel.offsetHeight * 0.2));

      if (
        !cancelled &&
        (verticalOffset > dismissDistance || (velocityY > 0.36 && verticalOffset > 14))
      ) {
        delete panel.dataset.dragging;
        handleClose();
      } else if (verticalOffset !== 0) {
        snapVerticalBack(velocityY);
      } else {
        abortVerticalDrag();
      }
      verticalOffset = 0;
      samplesY = [];
    };

    const clearEdgeSnapTimer = () => {
      if (edgeSnapTimerRef.current) {
        window.clearTimeout(edgeSnapTimerRef.current);
        edgeSnapTimerRef.current = 0;
      }
    };

    const setTrackEdgeOffset = (px: number) => {
      const track = trackRef.current;
      if (!track) return;
      clearEdgeSnapTimer();
      track.style.transition = "none";
      edgeOffsetX = px;
      track.style.transform = px === 0 ? "" : `translate3d(${px.toFixed(1)}px, 0, 0)`;
    };

    const snapTrackEdgeBack = (releaseVelocity = 0) => {
      const track = trackRef.current;
      if (!track || edgeOffsetX === 0) {
        edgeOffsetX = 0;
        return;
      }
      clearEdgeSnapTimer();
      const { ease, durationMs } = resolveIosReboundMotion(releaseVelocity, {
        bounce: 0.32,
        duration: 385,
      });
      track.style.transition = `transform ${durationMs}ms ${ease}`;
      track.style.transform = "translate3d(0, 0, 0)";
      edgeOffsetX = 0;
      edgeSnapTimerRef.current = window.setTimeout(() => {
        edgeSnapTimerRef.current = 0;
        if (trackRef.current) {
          trackRef.current.style.transition = "";
          trackRef.current.style.transform = "";
        }
      }, durationMs + 24);
    };

    // 1. Luồng cảm ứng trên điện thoại & máy tính bảng
    let touchMoveAttached = false;
    const detachTouchMove = () => {
      if (touchMoveAttached) {
        panel.removeEventListener("touchmove", onTouchMove);
        touchMoveAttached = false;
      }
    };

    const beginPinchGesture = (t0: Touch, t1: Touch) => {
      const stage = stageRef.current;
      if (!stage || !isPhotoActive()) return false;
      const dist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
      if (dist < 8) return false;
      const rect = stage.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const midX = (t0.clientX + t1.clientX) / 2;
      const midY = (t0.clientY + t1.clientY) / 2;
      pinchStartDist = dist;
      pinchStartZ = zoomRef.current.z;
      pinchBaseX = zoomRef.current.x;
      pinchBaseY = zoomRef.current.y;
      pinchStartRelX = midX - cx;
      pinchStartRelY = midY - cy;
      axis = "pinch";
      touchMoved = true;
      return true;
    };

    const onTouchStart = (e: TouchEvent) => {
      detachTouchMove();
      isUserTouchingRef.current = true;
      cancelTrackAnimation();
      if (edgeOffsetX !== 0) setTrackEdgeOffset(0);

      if (e.touches.length === 2 && !isPinchZoomed()) {
        if (axis === "vertical") abortVerticalDrag();
        if (beginPinchGesture(e.touches[0], e.touches[1])) {
          panel.addEventListener("touchmove", onTouchMove, { passive: false });
          touchMoveAttached = true;
          return;
        }
      }

      if (e.touches.length !== 1 || isPinchZoomed()) {
        if (axis === "vertical") abortVerticalDrag();
        axis = "ignore";
        return;
      }
      const touch = e.touches[0];
      if (!touch || shouldIgnoreStart(e.target, touch.clientY, false)) {
        axis = "ignore";
        return;
      }
      const el = e.target instanceof Element ? e.target : null;
      startedInThumbBar = Boolean(el?.closest(".media-bs-floating-nav"));
      startX = touch.clientX;
      startY = touch.clientY;
      touchMoved = false;

      if (!startedInThumbBar && zoomRef.current.z > 1.01 && isPhotoActive()) {
        axis = "zoom-pan";
        originX = touch.clientX;
        originY = touch.clientY;
        panBaseX = zoomRef.current.x;
        panBaseY = zoomRef.current.y;
      } else {
        axis = "pending";
      }
      panel.addEventListener("touchmove", onTouchMove, { passive: false });
      touchMoveAttached = true;
    };

    const onTouchMove = (e: TouchEvent) => {
      if (axis === "idle" || axis === "ignore" || axis === "horizontal") return;

      if (e.touches.length === 2 && !isPinchZoomed()) {
        if (axis !== "pinch") {
          if (axis === "vertical") abortVerticalDrag();
          else if (axis === "horizontal-edge") snapTrackEdgeBack();
          if (!beginPinchGesture(e.touches[0], e.touches[1])) {
            axis = "ignore";
            detachTouchMove();
            return;
          }
        }
        const stage = stageRef.current;
        if (stage) {
          const t0 = e.touches[0];
          const t1 = e.touches[1];
          const curDist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
          const rect = stage.getBoundingClientRect();
          const cx = rect.left + rect.width / 2;
          const cy = rect.top + rect.height / 2;
          const midRelX = (t0.clientX + t1.clientX) / 2 - cx;
          const midRelY = (t0.clientY + t1.clientY) / 2 - cy;
          const rawZ = Math.min(4, Math.max(1, pinchStartZ * (curDist / Math.max(8, pinchStartDist))));
          const nextX = midRelX - ((pinchStartRelX - pinchBaseX) / pinchStartZ) * rawZ;
          const nextY = midRelY - ((pinchStartRelY - pinchBaseY) / pinchStartZ) * rawZ;
          applyZoomTransform(rawZ, nextX, nextY, false);
          if (e.cancelable) e.preventDefault();
        }
        return;
      }

      if (e.touches.length > 1 || isPinchZoomed()) {
        if (axis === "vertical") abortVerticalDrag();
        else if (axis === "horizontal-edge") snapTrackEdgeBack();
        else axis = "ignore";
        detachTouchMove();
        return;
      }
      const touch = e.touches[0];
      if (!touch) return;

      if (Math.hypot(touch.clientX - startX, touch.clientY - startY) > 8) {
        touchMoved = true;
      }

      if (axis === "zoom-pan") {
        const dx = touch.clientX - originX;
        const dy = touch.clientY - originY;
        applyZoomTransform(zoomRef.current.z, panBaseX + dx, panBaseY + dy, false);
        if (e.cancelable) e.preventDefault();
        return;
      }

      if (axis === "pending") {
        const dx = touch.clientX - startX;
        const dy = touch.clientY - startY;
        if (Math.hypot(dx, dy) < TOUCH_SLOP_PX) return;

        const hasMulti = itemsRef.current.length > 1;
        if ((hasMulti || startedInThumbBar) && Math.abs(dx) >= Math.abs(dy) * 0.85) {
          const track = trackRef.current;
          const maxScroll = track ? Math.max(0, track.scrollWidth - track.clientWidth) : 0;
          const atStartEdge = !track || track.scrollLeft <= 1;
          const atEndEdge = !track || track.scrollLeft >= maxScroll - 1;
          if (!startedInThumbBar && ((dx > 0 && atStartEdge) || (dx < 0 && atEndEdge))) {
            // Đang ở ảnh đầu hoặc ảnh cuối mà vuốt vượt biên -> tạo kháng lực dây thun iOS Photos
            axis = "horizontal-edge";
            originX = touch.clientX;
            triggerTactileDetent("boundary");
          } else {
            // Khóa sang trục ngang: nhường 100% cho cuộn phần cứng scroll-snap của trình duyệt
            axis = "horizontal";
            detachTouchMove();
            return;
          }
        } else if (!hasMulti && !startedInThumbBar && Math.abs(dx) > Math.abs(dy) * 1.45) {
          // Bản ghi chỉ có 1 ảnh: phản hồi đàn hồi dây thun sang ngang để báo hết danh sách ảnh
          axis = "horizontal-edge";
          originX = touch.clientX;
          triggerTactileDetent("boundary");
        } else {
          const verticalRatio = startedInThumbBar ? 1.35 : hasMulti ? 1.08 : 0.68;
          if (dy > 0 && dy >= Math.abs(dx) * verticalRatio) {
            beginVerticalDrag(touch.clientY);
          } else {
            axis = "ignore";
            detachTouchMove();
            return;
          }
        }
      }

      if (axis === "vertical") {
        updateVerticalDrag(touch.clientY);
        if (e.cancelable) e.preventDefault();
      } else if (axis === "horizontal-edge") {
        const pullDx = touch.clientX - originX;
        const track = trackRef.current;
        if (itemsRef.current.length > 1 && track) {
          const maxScroll = Math.max(0, track.scrollWidth - track.clientWidth);
          const canScrollRight = pullDx < 0 && track.scrollLeft < maxScroll - 1;
          const canScrollLeft = pullDx > 0 && track.scrollLeft > 1;
          if (canScrollRight || canScrollLeft) {
            setTrackEdgeOffset(0);
            axis = "horizontal";
            detachTouchMove();
            return;
          }
        }
        const elastic = appleRubberBand(pullDx, 180, 0.28);
        setTrackEdgeOffset(elastic);
        if (e.cancelable) e.preventDefault();
      }
    };

    const onTouchEnd = (e: TouchEvent) => {
      if (axis === "pinch") {
        if (e.touches.length === 1) {
          // Chuyển mượt từ thu phóng 2 ngón sang kéo xem 1 ngón nếu ảnh vẫn đang phóng to
          const t0 = e.touches[0];
          if (t0 && zoomRef.current.z > 1.02) {
            axis = "zoom-pan";
            originX = t0.clientX;
            originY = t0.clientY;
            panBaseX = zoomRef.current.x;
            panBaseY = zoomRef.current.y;
            return;
          }
        }
        if (zoomRef.current.z <= 1.03) {
          applyZoomTransform(1, 0, 0, true);
        }
      }

      if (e.touches.length === 0) {
        isUserTouchingRef.current = false;
        detachTouchMove();

        // Chạm đúp 1 ngón để phóng to 2.2x hoặc thu về 1x
        const changed = e.changedTouches[0];
        if (
          e.type === "touchend" &&
          !touchMoved &&
          !startedInThumbBar &&
          changed &&
          isPhotoActive() &&
          axis !== "pinch"
        ) {
          const now = performance.now();
          const prev = lastTapRef.current;
          if (
            now - prev.time < 280 &&
            Math.hypot(changed.clientX - prev.x, changed.clientY - prev.y) < 26
          ) {
            lastTapRef.current = { time: 0, x: 0, y: 0 };
            const targetZ = zoomRef.current.z > 1.02 ? 1 : 2.2;
            zoomAtPoint(targetZ, changed.clientX, changed.clientY, true);
            axis = "idle";
            startedInThumbBar = false;
            return;
          }
          lastTapRef.current = { time: now, x: changed.clientX, y: changed.clientY };
        }

        if (axis === "vertical") {
          finishVerticalDrag(e.type === "touchcancel");
        } else if (axis === "horizontal-edge") {
          snapTrackEdgeBack();
        } else if (axis !== "zoom-pan" && axis !== "pinch" && itemsRef.current.length > 1) {
          scheduleTrackSettle();
        }
        axis = "idle";
        startedInThumbBar = false;
      }
    };

    // 2. Luồng chuột / bút cảm ứng trên Laptop & Desktop (kéo ngang chuyển ảnh, kéo xuống đóng popup)
    let pointerActive = false;
    let suppressNextClick = false;

    const detachWindowPointer = () => {
      window.removeEventListener("pointermove", onWindowPointerMove);
      window.removeEventListener("pointerup", onWindowPointerUp);
      window.removeEventListener("pointercancel", onWindowPointerUp);
    };

    const onPointerDown = (e: PointerEvent) => {
      if (e.pointerType === "touch" || e.button !== 0) return;
      if (shouldIgnoreStart(e.target, e.clientY, true)) return;

      pointerActive = true;
      startX = e.clientX;
      startY = e.clientY;
      startScrollLeft = trackRef.current?.scrollLeft ?? 0;
      startSlideIdx = safeIndexRef.current;
      samplesX = [{ x: e.clientX, t: performance.now() }];

      if (zoomRef.current.z > 1.01 && isPhotoActive()) {
        axis = "zoom-pan";
        originX = e.clientX;
        originY = e.clientY;
        panBaseX = zoomRef.current.x;
        panBaseY = zoomRef.current.y;
        setPanSlideIndex(safeIndexRef.current);
      } else {
        axis = "pending";
      }

      window.addEventListener("pointermove", onWindowPointerMove, { passive: true });
      window.addEventListener("pointerup", onWindowPointerUp, { passive: true });
      window.addEventListener("pointercancel", onWindowPointerUp, { passive: true });
    };

    const onWindowPointerMove = (e: PointerEvent) => {
      if (!pointerActive || axis === "idle" || axis === "ignore") return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;

      if (axis === "zoom-pan") {
        if (Math.hypot(dx, dy) > 4) {
          suppressNextClick = true;
          suppressBackdropClickRef.current = true;
          backdropDownRef.current = false;
        }
        applyZoomTransform(
          zoomRef.current.z,
          panBaseX + (e.clientX - originX),
          panBaseY + (e.clientY - originY),
          false,
        );
        return;
      }

      if (axis === "pending") {
        if (Math.hypot(dx, dy) < MOUSE_SLOP_PX) return;
        const hasMulti = itemsRef.current.length > 1;

        if (hasMulti && Math.abs(dx) >= Math.abs(dy) * 0.9) {
          axis = "horizontal";
          originX = e.clientX;
          suppressNextClick = true;
          suppressBackdropClickRef.current = true;
          backdropDownRef.current = false;
          cancelTrackAnimation();
          if (edgeOffsetX !== 0) setTrackEdgeOffset(0);
          isMouseDraggingTrackRef.current = true;
          samplesX = [{ x: e.clientX, t: performance.now() }];
          const track = trackRef.current;
          if (track) {
            startScrollLeft = track.scrollLeft;
            track.style.scrollSnapType = "none";
            track.classList.add("is-dragging");
          }
        } else if (!hasMulti && Math.abs(dx) > Math.abs(dy) * 1.45) {
          axis = "horizontal-edge";
          originX = e.clientX;
          suppressNextClick = true;
          suppressBackdropClickRef.current = true;
          backdropDownRef.current = false;
        } else if (dy > 0 && dy >= Math.abs(dx) * (hasMulti ? 1.0 : 0.68)) {
          suppressNextClick = true;
          suppressBackdropClickRef.current = true;
          backdropDownRef.current = false;
          beginVerticalDrag(e.clientY);
        } else {
          axis = "ignore";
          return;
        }
      }

      if (axis === "horizontal") {
        const track = trackRef.current;
        if (!track) return;
        const moveDx = e.clientX - originX;
        const maxScroll = Math.max(0, track.scrollWidth - track.clientWidth);
        const rawScroll = startScrollLeft - moveDx;
        if (rawScroll < 0) {
          track.scrollLeft = 0;
          setTrackEdgeOffset(appleRubberBand(-rawScroll, 180, 0.28));
        } else if (rawScroll > maxScroll) {
          track.scrollLeft = maxScroll;
          setTrackEdgeOffset(appleRubberBand(-(rawScroll - maxScroll), 180, 0.28));
        } else {
          if (edgeOffsetX !== 0) setTrackEdgeOffset(0);
          track.scrollLeft = rawScroll;
        }
        samplesX.push({ x: e.clientX, t: performance.now() });
        if (samplesX.length > 12) samplesX.shift();

        const liveIdx = resolveNearestSlide(track);
        if (liveIdx !== safeIndexRef.current) {
          safeIndexRef.current = liveIdx;
          setIndex(liveIdx);
          onIndexChangeRef.current?.(liveIdx);
        }
      } else if (axis === "horizontal-edge") {
        setTrackEdgeOffset(appleRubberBand(e.clientX - originX, 180, 0.28));
      } else if (axis === "vertical") {
        updateVerticalDrag(e.clientY);
      }
    };

    const onWindowPointerUp = (e: PointerEvent) => {
      detachWindowPointer();
      if (!pointerActive) return;
      pointerActive = false;

      if (axis === "zoom-pan") {
        setPanSlideIndex(null);
      } else if (axis === "horizontal") {
        isMouseDraggingTrackRef.current = false;
        const track = trackRef.current;
        if (track) {
          track.classList.remove("is-dragging");
        }
        snapTrackEdgeBack();
        const totalDx = e.clientX - originX;
        const now = performance.now();
        const recent = samplesX.filter((s) => now - s.t <= 100);
        const first = recent[0] ?? samplesX[0];
        const last = samplesX[samplesX.length - 1];
        const velocityX =
          first && last && last.t > first.t ? (last.x - first.x) / (last.t - first.t) : 0;
        const threshold = Math.min(72, Math.max(36, (track?.clientWidth ?? 360) * 0.12));
        const maxIdx = Math.max(0, itemsRef.current.length - 1);

        let target = track ? resolveNearestSlide(track) : startSlideIdx;
        if (e.type !== "pointercancel") {
          if (totalDx <= -threshold || (velocityX <= -0.32 && totalDx < -12)) {
            target = Math.min(maxIdx, startSlideIdx + 1);
          } else if (totalDx >= threshold || (velocityX >= 0.32 && totalDx > 12)) {
            target = Math.max(0, startSlideIdx - 1);
          }
        }
        samplesX = [];
        animateTrackToSlide(target, false);
      } else if (axis === "horizontal-edge") {
        snapTrackEdgeBack();
      } else if (axis === "vertical") {
        finishVerticalDrag(e.type === "pointercancel");
      }

      axis = "idle";
      if (suppressNextClick) {
        window.setTimeout(() => {
          suppressNextClick = false;
          suppressBackdropClickRef.current = false;
        }, 60);
      }
    };

    const onClickCapture = (e: MouseEvent) => {
      if (suppressNextClick) {
        suppressNextClick = false;
        e.preventDefault();
        e.stopPropagation();
      }
    };

    // 3. Lăn con lăn chuột hoặc chụm 2 ngón trên bàn di chuột Laptop để phóng to / thu nhỏ ảnh quanh vị trí con trỏ
    const onWheel = (e: WheelEvent) => {
      if (!isPhotoActive()) return;
      const el = e.target instanceof Element ? e.target : null;
      if (el?.closest(".media-bs-floating-nav, .media-bs-zoom-bar")) return;

      // Chừa lại thao tác vuốt ngang 2 ngón trên bàn di chuột để chuyển ảnh khi đang ở tỷ lệ 100%
      if (
        !e.ctrlKey &&
        zoomRef.current.z <= 1.01 &&
        itemsRef.current.length > 1 &&
        Math.abs(e.deltaX) > Math.abs(e.deltaY) * 1.15
      ) {
        if (animRafRef.current) cancelTrackAnimation();
        return;
      }

      if (Math.abs(e.deltaY) < 0.5) return;
      e.preventDefault();
      if (animRafRef.current) cancelTrackAnimation();

      const rawStep = e.deltaMode === 1 ? e.deltaY * 18 : e.deltaY;
      const sensitivity = e.ctrlKey ? 0.011 : 0.0024;
      const factor = Math.exp(-rawStep * sensitivity);
      const baseZ = pendingWheelRef.current ? pendingWheelRef.current.targetZ : zoomRef.current.z;
      const targetZ = Math.min(4, Math.max(1, baseZ * factor));
      pendingWheelRef.current = { targetZ, clientX: e.clientX, clientY: e.clientY };
      if (!wheelRafRef.current) {
        wheelRafRef.current = requestAnimationFrame(() => {
          wheelRafRef.current = 0;
          const pending = pendingWheelRef.current;
          pendingWheelRef.current = null;
          if (!pending) return;
          zoomAtPoint(pending.targetZ, pending.clientX, pending.clientY, false);
        });
      }
    };

    const onDoubleClick = (e: MouseEvent) => {
      if (!isPhotoActive()) return;
      const el = e.target instanceof Element ? e.target : null;
      if (el?.closest(".media-bs-close, .media-bs-floating-nav, .media-bs-zoom-bar, video")) return;
      e.preventDefault();
      const targetZ = zoomRef.current.z > 1.02 ? 1 : 2.2;
      zoomAtPoint(targetZ, e.clientX, e.clientY, true);
    };

    panel.addEventListener("touchstart", onTouchStart, { passive: true });
    panel.addEventListener("touchend", onTouchEnd, { passive: true });
    panel.addEventListener("touchcancel", onTouchEnd, { passive: true });
    panel.addEventListener("pointerdown", onPointerDown, { passive: true });
    panel.addEventListener("wheel", onWheel, { passive: false });
    panel.addEventListener("dblclick", onDoubleClick);
    panel.addEventListener("click", onClickCapture, true);

    return () => {
      clearSnapTimer();
      clearEdgeSnapTimer();
      detachTouchMove();
      detachWindowPointer();
      isUserTouchingRef.current = false;
      isMouseDraggingTrackRef.current = false;
      panel.removeEventListener("touchstart", onTouchStart);
      panel.removeEventListener("touchend", onTouchEnd);
      panel.removeEventListener("touchcancel", onTouchEnd);
      panel.removeEventListener("pointerdown", onPointerDown);
      panel.removeEventListener("wheel", onWheel);
      panel.removeEventListener("dblclick", onDoubleClick);
      panel.removeEventListener("click", onClickCapture, true);
    };
  }, [
    animateTrackToSlide,
    applyZoomTransform,
    cancelTrackAnimation,
    handleClose,
    resolveNearestSlide,
    scheduleTrackSettle,
    zoomAtPoint,
  ]);

  useEffect(
    () => attachSmoothSheetSettle(panelRef.current, backdropRef.current, isClosingRef),
    [],
  );

  useEffect(() => {
    const unlockScroll = lockRootScroll();

    const onKeyDown = (ev: KeyboardEvent) => {
      const overlays = document.querySelectorAll(
        ".pt-sheet-backdrop, .modal-overlay, .cert-modal-backdrop, .pt-radial-backdrop",
      );
      if (overlays.length > 0 && overlays[overlays.length - 1] !== backdropRef.current) return;

      if (ev.key === "Escape") {
        ev.stopPropagation();
        if (zoomRef.current.z > 1.02) {
          resetZoom(true);
        } else {
          handleClose();
        }
      } else if (ev.key === "ArrowLeft" && items.length > 1) {
        ev.preventDefault();
        stepSlide(-1);
      } else if (ev.key === "ArrowRight" && items.length > 1) {
        ev.preventDefault();
        stepSlide(1);
      } else if (ev.key === "+" || ev.key === "=") {
        ev.preventDefault();
        stepZoom(0.4);
      } else if (ev.key === "-" || ev.key === "_") {
        ev.preventDefault();
        stepZoom(-0.4);
      } else if (ev.key === "0") {
        ev.preventDefault();
        resetZoom(true);
      }
    };

    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      unlockScroll();
    };
  }, [handleClose, items.length, resetZoom, stepSlide, stepZoom]);

  if (typeof document === "undefined" || items.length === 0 || !activeItem || !fittedItem) {
    return null;
  }

  const isFailedFitted = Boolean(failedUrls[fittedItem.url]);
  const fittedDims = isFailedFitted
    ? undefined
    : dimsByUrl[fittedItem.url] ?? (fittedItem.isVideo ? { w: 16, h: 9 } : undefined);

  const isDesktop = vpSize.vw >= 760;
  const isZoomed = zoomPct > 101;
  const canZoomActive = !activeItem.isVideo && !failedUrls[activeItem.url];
  let sheetStyle: CSSProperties | undefined;
  let isFitted = false;

  if (fittedDims && fittedDims.w > 0 && fittedDims.h > 0) {
    const ar = fittedDims.w / fittedDims.h;
    if (isDesktop) {
      // Trên Laptop: chừa viền khung trắng mỏng 7px + đường kẻ 1px bốn cạnh (tổng 16px mỗi chiều) và khoảng thở trên dưới
      const frameExtra = 16;
      const maxImgW = Math.max(300, Math.min(860, vpSize.vw - 64 - frameExtra));
      const maxImgH = Math.max(220, vpSize.vh - 56 - frameExtra);
      const baseW = Math.min(maxImgW, Math.max(fittedDims.w, 480));
      const baseH = baseW / ar;
      const scale = Math.min(1, maxImgW / baseW, maxImgH / baseH);
      const imgW = Math.max(240, Math.round(baseW * scale));
      const imgH = Math.max(180, Math.round(baseH * scale));
      sheetStyle = { width: `${imgW + frameExtra}px`, height: `${imgH + frameExtra}px` };
      isFitted = true;
    } else {
      const maxH = Math.max(220, Math.min(Math.round(vpSize.vh * 0.94), vpSize.vh - 12));
      const naturalRenderedH = Math.round(vpSize.vw / ar);
      const boxH = Math.max(160, Math.min(maxH, naturalRenderedH));
      sheetStyle = { width: "100%", height: `${boxH}px` };
      isFitted = true;
    }
  }

  return createPortal(
    <div
      ref={backdropRef}
      className="pt-sheet-backdrop media-bottom-sheet-backdrop"
      onPointerDown={(e) => {
        backdropDownRef.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (suppressBackdropClickRef.current) {
          suppressBackdropClickRef.current = false;
          backdropDownRef.current = false;
          return;
        }
        const startedOnBackdrop = backdropDownRef.current;
        backdropDownRef.current = false;
        if (startedOnBackdrop && e.target === e.currentTarget) {
          handleClose();
        }
      }}
    >
      <div
        ref={panelRef}
        className={`media-bottom-sheet${items.length > 1 ? " is-multi" : " is-single"}${isFitted ? " is-fitted" : ""}${isZoomed ? " is-zoomed" : ""}${isPanningZoom ? " is-panning-zoom" : ""}`}
        style={sheetStyle}
        role="dialog"
        aria-modal="true"
        aria-roledescription={items.length > 1 ? "bộ sưu tập ảnh" : undefined}
        aria-label={title}
        tabIndex={-1}
      >
        {canZoomActive && (
          <div className="media-bs-zoom-bar" role="toolbar" aria-label="Thu phóng hình ảnh">
            <button
              ref={zoomOutBtnRef}
              type="button"
              className="media-bs-zoom-btn"
              onClick={() => stepZoom(-0.4)}
              disabled={zoomPct <= 100}
              aria-label="Thu nhỏ ảnh"
              title="Thu nhỏ"
            >
              <PublicIcon src="/icons/minus.svg" size={15} strokeWidth={2} aria-hidden="true" />
            </button>
            <button
              ref={zoomPctBtnRef}
              type="button"
              className="media-bs-zoom-pct"
              onClick={() =>
                zoomRef.current.z > 1.01
                  ? resetZoom(true)
                  : zoomAtPoint(2, undefined, undefined, true)
              }
              aria-label={isZoomed ? `Đang phóng ${zoomPct}%, bấm để đặt lại 100%` : "Bấm để phóng to 200%"}
              title={isZoomed ? "Đặt lại 100%" : "Phóng to 200%"}
            >
              {zoomPct}%
            </button>
            <button
              ref={zoomInBtnRef}
              type="button"
              className="media-bs-zoom-btn"
              onClick={() => stepZoom(0.4)}
              disabled={zoomPct >= 400}
              aria-label="Phóng to ảnh"
              title="Phóng to"
            >
              <PublicIcon src="/icons/plus.svg" size={15} strokeWidth={2} aria-hidden="true" />
            </button>
          </div>
        )}

        <button
          type="button"
          className="media-bs-close"
          data-no-sheet-drag="true"
          onClick={(e) => {
            e.stopPropagation();
            handleClose();
          }}
          onPointerDown={(e) => e.stopPropagation()}
          aria-label="Đóng"
        >
          <CloseCircleIcon size={34} />
        </button>

        <div className="media-bs-body">
          <div ref={stageRef} className="media-bs-stage">
            {!activeItem.isVideo && !failedUrls[activeItem.url] && !dimsByUrl[activeItem.url] && (
              <div className="media-bs-loading" aria-hidden="true">
                <IosSpinner size={24} color="#ffffff" />
              </div>
            )}
            <div
              ref={trackRef}
              className={`media-bs-track ${items.length > 1 ? "is-multi" : ""}`}
              role={items.length > 1 ? "group" : undefined}
              aria-label={items.length > 1 ? "Danh sách hình ảnh minh chứng" : undefined}
              onScroll={handleTrackScroll}
            >
              {items.map((item, idx) => {
                const isNear = Math.abs(idx - safeIndex) <= 1;
                const isActiveSlide = idx === safeIndex;
                const isFittedSlide = idx === safeFittedIndex;
                return (
                  <div
                    key={item.url}
                    role={items.length > 1 ? "group" : undefined}
                    aria-roledescription={items.length > 1 ? "trang ảnh" : undefined}
                    aria-label={items.length > 1 ? `${idx + 1} trên ${items.length}` : undefined}
                    className={`media-bs-slide${isActiveSlide ? " is-active" : ""}${isFittedSlide ? " is-fitted-slide" : ""}`}
                  >
                    {item.isVideo ? (
                      <video
                        src={item.url}
                        controls
                        autoPlay={isActiveSlide}
                        playsInline
                        preload={isNear ? "metadata" : "none"}
                        className="media-bs-media is-video"
                        onLoadedMetadata={(e) => {
                          const v = e.currentTarget;
                          if (v.videoWidth > 0 && v.videoHeight > 0) {
                            recordMediaDimensions(item.url, v.videoWidth, v.videoHeight);
                          }
                        }}
                      />
                    ) : failedUrls[item.url] ? (
                      <div className="media-bs-missing">Không tải được ảnh minh chứng này.</div>
                    ) : (
                      // eslint-disable-next-line @next/next/no-img-element -- ảnh minh chứng người dùng tải lên (/api/uploads)
                      <img
                        src={item.url}
                        data-media-url={item.url}
                        alt={`${title} ${idx + 1}`}
                        className="media-bs-media"
                        draggable={false}
                        loading={isNear ? "eager" : "lazy"}
                        fetchPriority={isActiveSlide ? "high" : isNear ? "low" : undefined}
                        decoding={isActiveSlide ? "sync" : "async"}
                        onLoad={(e) => {
                          const img = e.currentTarget;
                          if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                            recordMediaDimensions(item.url, img.naturalWidth, img.naturalHeight, img);
                          }
                        }}
                        onError={() =>
                          setFailedUrls((prev) => ({ ...prev, [item.url]: true }))
                        }
                      />
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {items.length > 1 && (
            <>
              <p className="media-bs-sr-only" role="status" aria-live="polite">
                {liveStatus}
              </p>
              <nav className="media-bs-floating-nav" aria-label="Chọn ảnh minh chứng">
                <div ref={thumbsRef} className="media-bs-thumbs">
                  {items.map((item, idx) => (
                    <button
                      key={item.url}
                      type="button"
                      className={`media-bs-thumb ${idx === safeIndex ? "is-active" : ""}`}
                      aria-current={idx === safeIndex ? "true" : undefined}
                      onClick={() => goTo(idx)}
                      aria-label={`${item.isVideo ? "Video" : "Ảnh"} ${idx + 1} trên ${items.length}`}
                    >
                      {item.isVideo ? (
                        <span className="media-bs-thumb-video">Video</span>
                      ) : (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={item.url}
                          alt=""
                          draggable={false}
                          loading="lazy"
                          fetchPriority="low"
                          decoding="async"
                        />
                      )}
                    </button>
                  ))}
                </div>
              </nav>
            </>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}

