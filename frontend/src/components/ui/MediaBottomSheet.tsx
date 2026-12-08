"use client";

import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { useSheetSwipe } from "@/components/portal/use-sheet-swipe";
import { CloseCircleIcon } from "@/components/ui/CloseCircleIcon";
import { useBackLayer } from "@/lib/back-navigation";
import {
  animatePopupExit,
  attachSmoothSheetSettle,
  spawnExitCloneIfNeeded,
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
  const titleId = useId();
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
  const [failedUrls, setFailedUrls] = useState<Record<string, boolean>>({});

  const panelRef = useRef<HTMLDivElement>(null);
  const backdropRef = useRef<HTMLDivElement>(null);
  const dragZoneRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const thumbsRef = useRef<HTMLDivElement>(null);
  const backdropDownRef = useRef(false);
  const isClosingRef = useRef(false);
  const onCloseRef = useRef(onClose);
  const onIndexChangeRef = useRef(onIndexChange);
  const scrollRafRef = useRef<number>(0);
  const animRafRef = useRef<number>(0);
  const programmaticTargetRef = useRef<number | null>(null);
  const safeIndexRef = useRef(0);
  const mouseDragRef = useRef<{
    active: boolean;
    moved: boolean;
    startX: number;
    lastX: number;
    lastTime: number;
    velocityX: number;
    startScrollLeft: number;
    dx: number;
  }>({
    active: false,
    moved: false,
    startX: 0,
    lastX: 0,
    lastTime: 0,
    velocityX: 0,
    startScrollLeft: 0,
    dx: 0,
  });

  const safeIndex = items.length > 0 ? Math.max(0, Math.min(index, items.length - 1)) : 0;
  const activeItem = items[safeIndex] ?? null;

  useEffect(() => {
    onCloseRef.current = onClose;
    onIndexChangeRef.current = onIndexChange;
  }, [onClose, onIndexChange]);

  useLayoutEffect(() => {
    safeIndexRef.current = safeIndex;
  }, [safeIndex]);

  const cancelTrackAnimation = useCallback(() => {
    if (animRafRef.current) {
      cancelAnimationFrame(animRafRef.current);
      animRafRef.current = 0;
    }
    programmaticTargetRef.current = null;
    if (trackRef.current && !mouseDragRef.current.active) {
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
      if (items.length === 0) return;
      const clamped = Math.max(0, Math.min(targetIdx, items.length - 1));
      safeIndexRef.current = clamped;
      setIndex(clamped);
      onIndexChangeRef.current?.(clamped);

      const track = trackRef.current;
      if (!track) return;
      const slideEl = track.children[clamped] as HTMLElement | undefined;
      const targetLeft = slideEl ? slideEl.offsetLeft : clamped * track.clientWidth;

      if (animRafRef.current) {
        cancelAnimationFrame(animRafRef.current);
        animRafRef.current = 0;
      }

      const startLeft = track.scrollLeft;
      const distance = targetLeft - startLeft;
      if (instant || Math.abs(distance) < 1.5) {
        programmaticTargetRef.current = null;
        track.style.scrollSnapType = "";
        track.scrollLeft = targetLeft;
        return;
      }

      programmaticTargetRef.current = clamped;
      track.style.scrollSnapType = "none";
      const durationMs = Math.min(340, Math.max(210, Math.abs(distance) * 0.36));
      const startTime = performance.now();

      const tick = (now: number) => {
        const elapsed = now - startTime;
        const t = Math.min(1, elapsed / durationMs);
        const eased = 1 - Math.pow(1 - t, 4);
        track.scrollLeft = startLeft + distance * eased;
        if (t < 1) {
          animRafRef.current = requestAnimationFrame(tick);
        } else {
          animRafRef.current = 0;
          programmaticTargetRef.current = null;
          track.scrollLeft = targetLeft;
          track.style.scrollSnapType = "";
        }
      };

      animRafRef.current = requestAnimationFrame(tick);
    },
    [items.length],
  );

  useLayoutEffect(() => {
    const track = trackRef.current;
    if (!track || items.length <= 1) return;
    const clamped = Math.max(0, Math.min(initialIndex, items.length - 1));
    const slideEl = track.children[clamped] as HTMLElement | undefined;
    track.scrollLeft = slideEl ? slideEl.offsetLeft : clamped * track.clientWidth;
    // Chỉ căn vị trí ban đầu ngay khi mở để không chớp hình 1 trước khi sang hình đang chọn
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const track = trackRef.current;
    if (!track || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      if (mouseDragRef.current.active || animRafRef.current) return;
      const cur = safeIndexRef.current;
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
      const videos = track.querySelectorAll("video");
      videos.forEach((vid, idx) => {
        if (idx !== safeIndex && !vid.paused) {
          vid.pause();
        }
      });
    }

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
          const preloader = new window.Image();
          preloader.src = neighbor.url;
        }
      }
    }
  }, [safeIndex, items]);

  useEffect(() => {
    return () => {
      if (scrollRafRef.current) cancelAnimationFrame(scrollRafRef.current);
      if (animRafRef.current) cancelAnimationFrame(animRafRef.current);
    };
  }, []);

  const goTo = useCallback(
    (next: number) => {
      animateTrackToSlide(next, false);
    },
    [animateTrackToSlide],
  );

  const stepSlide = useCallback(
    (delta: number) => {
      const base = programmaticTargetRef.current ?? safeIndex;
      animateTrackToSlide(base + delta, false);
    },
    [animateTrackToSlide, safeIndex],
  );

  const handleTrackScroll = useCallback(() => {
    if (scrollRafRef.current) return;
    scrollRafRef.current = requestAnimationFrame(() => {
      scrollRafRef.current = 0;
      const track = trackRef.current;
      if (!track || track.clientWidth <= 0) return;
      if (programmaticTargetRef.current !== null || mouseDragRef.current.active) return;

      const idx = resolveNearestSlide(track);
      if (idx === safeIndexRef.current) return;
      safeIndexRef.current = idx;
      setIndex(idx);
      onIndexChangeRef.current?.(idx);
    });
  }, [resolveNearestSlide]);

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

  useSheetSwipe({
    sheetRef: panelRef,
    handleRef: dragZoneRef,
    onDismiss: handleClose,
    enabled: true,
  });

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
        handleClose();
      } else if (ev.key === "ArrowLeft" && items.length > 1) {
        ev.preventDefault();
        stepSlide(-1);
      } else if (ev.key === "ArrowRight" && items.length > 1) {
        ev.preventDefault();
        stepSlide(1);
      }
    };

    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      unlockScroll();
    };
  }, [handleClose, items.length, stepSlide]);

  if (typeof document === "undefined" || items.length === 0 || !activeItem) return null;

  return createPortal(
    <div
      ref={backdropRef}
      className="pt-sheet-backdrop media-bottom-sheet-backdrop"
      onPointerDown={(e) => {
        backdropDownRef.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        const startedOnBackdrop = backdropDownRef.current;
        backdropDownRef.current = false;
        if (startedOnBackdrop && e.target === e.currentTarget) {
          handleClose();
        }
      }}
    >
      <div
        ref={panelRef}
        className="media-bottom-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
      >
        <div ref={dragZoneRef} className="media-bs-topbar">
          <div className="media-bs-header">
            <div className="media-bs-head-copy">
              <div className="media-bs-title-row">
                <h2 id={titleId} className="media-bs-title">
                  {title}
                </h2>
                {items.length > 1 && (
                  <span className="media-bs-counter">
                    {safeIndex + 1}/{items.length}
                  </span>
                )}
              </div>
              {subtitle && <p className="media-bs-subtitle">{subtitle}</p>}
            </div>
            <button
              type="button"
              className="media-bs-close"
              onClick={(e) => {
                e.stopPropagation();
                handleClose();
              }}
              onPointerDown={(e) => e.stopPropagation()}
              aria-label="Đóng"
            >
              <CloseCircleIcon size={28} />
            </button>
          </div>
        </div>

        <div className="media-bs-body">
          <div className="media-bs-stage" data-no-sheet-drag="true">
            <div
              ref={trackRef}
              className={`media-bs-track ${items.length > 1 ? "is-multi" : ""}`}
              data-no-sheet-drag="true"
              onScroll={handleTrackScroll}
              onTouchStart={() => cancelTrackAnimation()}
              onWheel={() => {
                if (animRafRef.current) cancelTrackAnimation();
              }}
              onPointerDown={(e) => {
                if (items.length <= 1) return;
                if (e.pointerType !== "mouse" || e.button !== 0) return;
                if ((e.target as HTMLElement | null)?.closest("video")) return;
                const track = trackRef.current;
                if (!track) return;
                cancelTrackAnimation();
                const now = performance.now();
                mouseDragRef.current = {
                  active: true,
                  moved: false,
                  startX: e.clientX,
                  lastX: e.clientX,
                  lastTime: now,
                  velocityX: 0,
                  startScrollLeft: track.scrollLeft,
                  dx: 0,
                };
              }}
              onPointerMove={(e) => {
                if (e.pointerType !== "mouse") return;
                const st = mouseDragRef.current;
                const track = trackRef.current;
                if (!st.active || !track) return;
                const dx = e.clientX - st.startX;
                const now = performance.now();
                const dt = Math.max(1, now - st.lastTime);
                st.velocityX = (e.clientX - st.lastX) / dt;
                st.lastX = e.clientX;
                st.lastTime = now;
                st.dx = dx;
                if (!st.moved && Math.abs(dx) > 6) {
                  st.moved = true;
                  track.style.scrollSnapType = "none";
                  track.classList.add("is-dragging");
                  e.currentTarget.setPointerCapture?.(e.pointerId);
                }
                if (st.moved) {
                  track.scrollLeft = st.startScrollLeft - dx;
                }
              }}
              onPointerUp={(e) => {
                if (e.pointerType !== "mouse") return;
                const st = mouseDragRef.current;
                const track = trackRef.current;
                if (!st.active) return;
                st.active = false;
                if (track) track.classList.remove("is-dragging");
                if (st.moved && track) {
                  const threshold = Math.min(72, Math.max(36, track.clientWidth * 0.1));
                  let target = resolveNearestSlide(track);
                  if (st.dx <= -threshold || st.velocityX <= -0.35) {
                    target = Math.min(items.length - 1, safeIndex + 1);
                  } else if (st.dx >= threshold || st.velocityX >= 0.35) {
                    target = Math.max(0, safeIndex - 1);
                  }
                  animateTrackToSlide(target, false);
                }
              }}
              onPointerCancel={(e) => {
                if (e.pointerType !== "mouse") return;
                mouseDragRef.current.active = false;
                const track = trackRef.current;
                if (track) {
                  track.classList.remove("is-dragging");
                  track.style.scrollSnapType = "";
                }
              }}
            >
              {items.map((item, idx) => {
                const isNear = Math.abs(idx - safeIndex) <= 1;
                return (
                  <div key={item.url} className="media-bs-slide">
                    {item.isVideo ? (
                      <video
                        src={item.url}
                        controls
                        autoPlay={idx === safeIndex}
                        playsInline
                        preload={isNear ? "metadata" : "none"}
                        className="media-bs-media"
                      />
                    ) : failedUrls[item.url] ? (
                      <div className="media-bs-missing">Không tải được ảnh minh chứng này.</div>
                    ) : (
                      // eslint-disable-next-line @next/next/no-img-element -- ảnh minh chứng người dùng tải lên (/api/uploads)
                      <img
                        src={item.url}
                        alt={`${title} ${idx + 1}`}
                        className="media-bs-media"
                        draggable={false}
                        loading={isNear ? "eager" : "lazy"}
                        decoding="async"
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
            <div className="media-bs-nav-row" data-no-sheet-drag="true">
              <div ref={thumbsRef} className="media-bs-thumbs">
                {items.map((item, idx) => (
                  <button
                    key={item.url}
                    type="button"
                    className={`media-bs-thumb ${idx === safeIndex ? "is-active" : ""}`}
                    onClick={() => goTo(idx)}
                    aria-label={`${item.isVideo ? "Video" : "Ảnh"} ${idx + 1}/${items.length}`}
                  >
                    {item.isVideo ? (
                      <span className="media-bs-thumb-video">Video</span>
                    ) : (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={item.url}
                        alt=""
                        decoding="async"
                      />
                    )}
                  </button>
                ))}
              </div>
              <div className="media-bs-nav-btns">
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  disabled={safeIndex <= 0}
                  onClick={() => stepSlide(-1)}
                >
                  Trước
                </button>
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  disabled={safeIndex >= items.length - 1}
                  onClick={() => stepSlide(1)}
                >
                  Tiếp
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}

