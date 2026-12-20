"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MediaBottomSheet } from "@/components/ui/MediaBottomSheet";
import {
  AUTH_EXPIRED_EVENT,
  AUTH_LOGOUT_EVENT,
  AUTH_SCOPE_CHANGED_EVENT,
} from "@/lib/api-client";
import { usePersistedState } from "@/lib/back-navigation";
import { ArrowLeft, ForwardIcon, PublicIcon } from "@/components/ui/PublicIcon";
import { preloadMediaImage, recordPreloadedImageDims } from "@/lib/media-preload";
import { isDeviceOfflineNow } from "@/lib/offline-sync";
import { isSafeMediaUrl } from "@/utils/url-safety";

export function isVideoMediaUrl(url: string): boolean {
  return /\.(mp4|webm|mov|m4v|3gp)(\?|$)/i.test(url);
}

/* ──────────────────────────── Hiển thị ảnh & video tối ưu (Zero-Bandwidth Video + Lightbox) ──────────────────────────── */

const MAX_VIDEO_THUMB_CACHE = 40;
const VIDEO_THUMB_TIMEOUT_MS = 5500;
const videoThumbnailCache = new Map<string, string>();
const inflightVideoThumbnails = new Map<string, Promise<string | null>>();
let videoThumbAuthCleanupInstalled = false;

function ensureVideoThumbAuthCleanup(): void {
  if (videoThumbAuthCleanupInstalled || typeof window === "undefined") return;
  videoThumbAuthCleanupInstalled = true;
  const clearCache = () => {
    videoThumbnailCache.clear();
    inflightVideoThumbnails.clear();
  };
  window.addEventListener(AUTH_LOGOUT_EVENT, clearCache);
  window.addEventListener(AUTH_EXPIRED_EVENT, clearCache);
  window.addEventListener(AUTH_SCOPE_CHANGED_EVENT, clearCache);
}

function rememberVideoThumbnail(url: string, dataUrl: string): void {
  if (videoThumbnailCache.has(url)) {
    videoThumbnailCache.delete(url);
  } else if (videoThumbnailCache.size >= MAX_VIDEO_THUMB_CACHE) {
    const oldestKey = videoThumbnailCache.keys().next().value;
    if (oldestKey) videoThumbnailCache.delete(oldestKey);
  }
  videoThumbnailCache.set(url, dataUrl);
}

function captureVideoFrameThumbnail(url: string): Promise<string | null> {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return Promise.resolve(null);
  }
  ensureVideoThumbAuthCleanup();

  const cached = videoThumbnailCache.get(url);
  if (cached) return Promise.resolve(cached);
  if (isDeviceOfflineNow()) return Promise.resolve(null);

  const existing = inflightVideoThumbnails.get(url);
  if (existing) return existing;

  const job = new Promise<string | null>((resolve) => {
    const video = document.createElement("video");
    let settled = false;
    let seekFallbackTimer: ReturnType<typeof setTimeout> | null = null;

    const cleanup = () => {
      if (seekFallbackTimer) {
        clearTimeout(seekFallbackTimer);
        seekFallbackTimer = null;
      }
      video.onloadedmetadata = null;
      video.onloadeddata = null;
      video.onseeked = null;
      video.onerror = null;
      try {
        video.pause();
        video.removeAttribute("src");
        video.load();
      } catch {
        // ignore
      }
    };

    const finish = (result: string | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutId);
      cleanup();
      if (result) {
        rememberVideoThumbnail(url, result);
      }
      resolve(result);
    };

    const captureCurrentFrame = () => {
      if (settled) return;
      const vw = video.videoWidth;
      const vh = video.videoHeight;
      if (!vw || !vh) {
        finish(null);
        return;
      }
      try {
        const scale = Math.min(1, 640 / vw);
        const targetW = Math.max(1, Math.round(vw * scale));
        const targetH = Math.max(1, Math.round(vh * scale));
        const canvas = document.createElement("canvas");
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          finish(null);
          return;
        }
        ctx.drawImage(video, 0, 0, targetW, targetH);
        const dataUrl = canvas.toDataURL("image/jpeg", 0.74);
        finish(dataUrl.startsWith("data:image/jpeg") && dataUrl.length > 256 ? dataUrl : null);
      } catch {
        finish(null);
      }
    };

    const timeoutId = setTimeout(() => finish(null), VIDEO_THUMB_TIMEOUT_MS);

    video.muted = true;
    video.playsInline = true;
    video.preload = "metadata";
    video.setAttribute("playsinline", "");
    video.setAttribute("webkit-playsinline", "");

    video.onloadedmetadata = () => {
      if (settled) return;
      video.preload = "auto";
      const targetTime = Number.isFinite(video.duration) && video.duration > 0.25 ? 0.15 : 0.01;
      try {
        video.currentTime = targetTime;
      } catch {
        // Đợi onloadeddata nếu trình duyệt chưa cho seek ngay
      }
    };

    video.onloadeddata = () => {
      if (settled) return;
      if (video.currentTime > 0 && video.readyState >= 2) {
        captureCurrentFrame();
        return;
      }
      if (!seekFallbackTimer) {
        seekFallbackTimer = setTimeout(() => {
          if (!settled && video.readyState >= 2) {
            captureCurrentFrame();
          }
        }, 700);
      }
    };

    video.onseeked = () => {
      if (video.readyState >= 2) {
        captureCurrentFrame();
      }
    };

    video.onerror = () => finish(null);

    try {
      video.src = url;
      video.load();
    } catch {
      finish(null);
    }
  }).finally(() => {
    inflightVideoThumbnails.delete(url);
  });

  inflightVideoThumbnails.set(url, job);
  return job;
}

function LazyVideoCard({ url, caption }: { url: string; caption?: string }) {
  const [playing, setPlaying] = useState(false);
  const [thumbState, setThumbState] = useState<{ url: string; dataUrl: string | null }>(() => ({
    url,
    dataUrl: videoThumbnailCache.get(url) ?? null,
  }));
  const thumbUrl = thumbState.url === url ? thumbState.dataUrl : (videoThumbnailCache.get(url) ?? null);

  useEffect(() => {
    if (playing || thumbUrl) return;
    let cancelled = false;

    const attemptCapture = () => {
      void captureVideoFrameThumbnail(url).then((captured) => {
        if (!cancelled && captured) {
          setThumbState({ url, dataUrl: captured });
        }
      });
    };

    attemptCapture();
    window.addEventListener("online", attemptCapture);
    return () => {
      cancelled = true;
      window.removeEventListener("online", attemptCapture);
    };
  }, [url, playing, thumbUrl]);

  if (!playing) {
    return (
      <div className="pt-lazy-video-card">
        {thumbUrl ? (
          <button
            type="button"
            className="pt-lazy-video-thumb-wrap"
            onClick={() => setPlaying(true)}
            aria-label={caption ? `Phát ${caption}` : "Phát video minh chứng hiện trường"}
          >
            {/* eslint-disable-next-line @next/next/no-img-element -- ảnh chụp khung hình tạm thời dạng Data URL */}
            <img
              src={thumbUrl}
              alt={caption || "Video tại vườn"}
              className="pt-lazy-video-thumb"
              draggable={false}
              decoding="async"
            />
            {caption && <span className="pt-lazy-video-thumb-caption">{caption}</span>}
          </button>
        ) : (
          <button
            type="button"
            className="pt-lazy-video-copy"
            onClick={() => setPlaying(true)}
            aria-label={caption ? `Phát ${caption}` : "Phát video tại vườn"}
          >
            <PublicIcon
              src="/video.png"
              size={34}
              color="#000000"
              className="pt-lazy-video-fallback-icon"
            />
            <strong>Video tại vườn</strong>
            {caption && <span className="pt-lazy-video-caption">{caption}</span>}
          </button>
        )}
        <div className="pt-lazy-video-actions">
          <button type="button" className="pt-lazy-video-play-btn" onClick={() => setPlaying(true)}>
            Phát video
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="pt-lazy-video-card is-playing">
      <video
        src={url}
        controls
        autoPlay
        playsInline
        preload="metadata"
        className="pt-lazy-video-player"
      />
      {caption && (
        <div className="pt-lazy-video-playing-caption">
          <span>{caption}</span>
        </div>
      )}
    </div>
  );
}

function MissingStoredImageCard({ caption }: { caption?: string }) {
  return (
    <div
      style={{
        padding: "12px 14px",
        borderRadius: "var(--r-md)",
        border: "none",
        outline: "none",
        background: "var(--bg-card, #f8f8f8)",
        boxShadow: "none",
        display: "flex",
        flexDirection: "column",
        gap: 4,
      }}
    >
      <strong style={{ fontSize: 13.5, fontWeight: 600, color: "#14372f" }}>
        Ảnh cũ không còn
      </strong>
      {caption && <span style={{ fontSize: 12, color: "#8a968f" }}>{caption}</span>}
    </div>
  );
}

function VideoThumbTile({ url, label }: { url: string; label: string }) {
  const [thumbState, setThumbState] = useState<{ url: string; dataUrl: string | null }>(() => ({
    url,
    dataUrl: videoThumbnailCache.get(url) ?? null,
  }));
  const thumbUrl = thumbState.url === url ? thumbState.dataUrl : (videoThumbnailCache.get(url) ?? null);

  useEffect(() => {
    if (thumbUrl) return;
    let cancelled = false;
    void captureVideoFrameThumbnail(url).then((captured) => {
      if (!cancelled && captured) {
        setThumbState({ url, dataUrl: captured });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [url, thumbUrl]);

  if (thumbUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- ảnh chụp khung hình tạm thời dạng Data URL
      <img src={thumbUrl} alt={label} className="pt-stored-gallery-img" decoding="async" />
    );
  }
  return (
    <span className="pt-stored-video-thumb-fallback" aria-hidden="true">
      <PublicIcon src="/video.png" size={22} color="#000000" />
    </span>
  );
}

/**
 * Bộ sưu tập nhiều ảnh và video hiện trường đã lưu:
 * - Tự động gom chung cả ảnh và video theo đúng thứ tự đính kèm.
 * - Hỗ trợ vuốt ngang trực tiếp trên khung ảnh/video (cả ở màn hình chi tiết nhật ký lẫn hộp thoại xem phóng to)
 *   để chuyển mượt sang ảnh mới hoặc video kế bên.
 */
export function StoredMediaGallery({
  urls,
  fallbackUrl,
  altPrefix,
  caption,
  compact = false,
  eager = false,
}: {
  urls?: string[] | null;
  fallbackUrl?: string | null;
  altPrefix: string;
  caption?: string;
  compact?: boolean;
  eager?: boolean;
}) {
  const safeUrls = useMemo(() => {
    const raw = urls && urls.length > 0 ? urls : fallbackUrl ? [fallbackUrl] : [];
    const unique: string[] = [];
    const seen = new Set<string>();
    for (const u of raw) {
      if (!isSafeMediaUrl(u)) continue;
      // Chuẩn hóa khóa khử trùng lặp giữa '/api/uploads/12' và '/api/uploads/12/video.mp4'
      const canonical = u.replace(/\/video\.(mp4|webm)$/i, "");
      if (seen.has(canonical)) {
        // Ưu tiên bản có hậu tố video rõ ràng nếu trùng ID
        if (isVideoMediaUrl(u)) {
          const idx = unique.findIndex((item) => item.replace(/\/video\.(mp4|webm)$/i, "") === canonical);
          if (idx >= 0) unique[idx] = u;
        }
        continue;
      }
      seen.add(canonical);
      unique.push(u);
    }
    return unique;
  }, [urls, fallbackUrl]);

  const galleryStorageKey = `media-viewer:${safeUrls[0] ?? altPrefix}`;
  const [brokenImages, setBrokenImages] = useState<Record<string, boolean>>({});
  const [activeSlide, setActiveSlide] = useState(0);
  const [rawViewerIndex, setViewerIndex] = usePersistedState<number | null>(
    galleryStorageKey,
    null,
    (v): v is number | null => v === null || (typeof v === "number" && Number.isInteger(v) && v >= 0),
  );
  const viewerIndex =
    rawViewerIndex !== null && rawViewerIndex >= 0 && rawViewerIndex < safeUrls.length ? rawViewerIndex : null;
  const carouselTrackRef = useRef<HTMLDivElement | null>(null);
  const thumbStripRef = useRef<HTMLDivElement | null>(null);
  const scrollRafRef = useRef<number>(0);
  const animRafRef = useRef<number>(0);
  const programmaticTargetRef = useRef<number | null>(null);
  const didCarouselDragRef = useRef(false);
  const carouselDragRef = useRef<{
    active: boolean;
    startX: number;
    startScrollLeft: number;
    dx: number;
    moved: boolean;
  }>({ active: false, startX: 0, startScrollLeft: 0, dx: 0, moved: false });

  const allImageCount = useMemo(
    () => safeUrls.filter((u) => !isVideoMediaUrl(u)).length,
    [safeUrls],
  );
  const mediaItems = useMemo(
    () =>
      safeUrls
        .filter((u) => isVideoMediaUrl(u) || !brokenImages[u])
        .map((u) => ({ url: u, isVideo: isVideoMediaUrl(u) })),
    [safeUrls, brokenImages],
  );
  const brokenCount = allImageCount - mediaItems.filter((m) => !m.isVideo).length;

  const safeSlide = mediaItems.length > 0 ? Math.min(activeSlide, mediaItems.length - 1) : 0;
  const safeSlideRef = useRef(safeSlide);
  useEffect(() => {
    safeSlideRef.current = safeSlide;
  }, [safeSlide]);
  const safeViewerIndex =
    viewerIndex !== null && mediaItems.length > 0
      ? Math.max(0, Math.min(viewerIndex, mediaItems.length - 1))
      : null;

  const centerActiveThumb = useCallback(
    (idx: number, instant = false) => {
      const strip = thumbStripRef.current;
      const count = mediaItems.length;
      if (!strip || count <= 1) return;
      const cs = window.getComputedStyle(strip);
      const pad = Number.parseFloat(cs.getPropertyValue("--strip-pad")) || 7;
      const gap = Number.parseFloat(cs.getPropertyValue("--strip-gap")) || 7;
      const inactiveW = Number.parseFloat(cs.getPropertyValue("--thumb-w")) || 56;
      const activeW = Number.parseFloat(cs.getPropertyValue("--thumb-active-w")) || 78;
      const totalWidth = pad * 2 + (count - 1) * (inactiveW + gap) + activeW;
      const clientW = strip.clientWidth;
      if (totalWidth <= clientW) return;
      const activeLeft = pad + idx * (inactiveW + gap);
      const targetLeft = Math.max(
        0,
        Math.min(totalWidth - clientW, activeLeft - (clientW - activeW) / 2),
      );
      strip.scrollTo({ left: targetLeft, behavior: instant ? "auto" : "smooth" });
    },
    [mediaItems.length],
  );

  const resolveNearestSlideIndex = useCallback((track: HTMLDivElement): number => {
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

  const cancelCarouselAnim = useCallback(() => {
    if (animRafRef.current) {
      cancelAnimationFrame(animRafRef.current);
      animRafRef.current = 0;
    }
    programmaticTargetRef.current = null;
    if (carouselTrackRef.current && !carouselDragRef.current.active) {
      carouselTrackRef.current.style.scrollSnapType = "";
    }
  }, []);

  const scrollToSlide = useCallback(
    (idx: number, instant = false) => {
      if (mediaItems.length === 0) return;
      const clamped = Math.max(0, Math.min(idx, mediaItems.length - 1));
      safeSlideRef.current = clamped;
      setActiveSlide(clamped);
      centerActiveThumb(clamped, instant);

      const track = carouselTrackRef.current;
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

      // Khóa đồng bộ ngược từ sự kiện onScroll trong lúc lướt mượt để khung hình nhỏ bên dưới không bị nháy qua các hình trung gian.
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
    [mediaItems.length, centerActiveThumb],
  );

  const stepSlide = useCallback(
    (delta: number) => {
      const base = programmaticTargetRef.current ?? safeSlide;
      scrollToSlide(base + delta);
    },
    [safeSlide, scrollToSlide],
  );

  const handleCarouselScroll = useCallback(() => {
    if (scrollRafRef.current) return;
    scrollRafRef.current = requestAnimationFrame(() => {
      scrollRafRef.current = 0;
      const track = carouselTrackRef.current;
      if (!track || track.clientWidth <= 0) return;
      if (programmaticTargetRef.current !== null || carouselDragRef.current.active) return;

      const idx = resolveNearestSlideIndex(track);
      if (idx === safeSlideRef.current) return;
      safeSlideRef.current = idx;
      setActiveSlide(idx);
      centerActiveThumb(idx);
    });
  }, [resolveNearestSlideIndex, centerActiveThumb]);

  useEffect(() => {
    return () => {
      if (scrollRafRef.current) cancelAnimationFrame(scrollRafRef.current);
      if (animRafRef.current) cancelAnimationFrame(animRafRef.current);
    };
  }, []);

  if (safeUrls.length === 0) return null;

  return (
    <div className="pt-stored-gallery-wrap">
      {brokenCount > 0 && mediaItems.length === 0 && <MissingStoredImageCard caption={caption} />}

      {mediaItems.length === 1 && !compact && (
        mediaItems[0].isVideo ? (
          <LazyVideoCard url={mediaItems[0].url} caption={caption} />
        ) : (
          <button
            type="button"
            className="pt-detail-photo-frame pt-gallery-single-btn"
            onClick={() => setViewerIndex(0)}
            title="Bấm để xem ảnh cỡ lớn"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={mediaItems[0].url}
              alt={`${altPrefix} 1`}
              className="pt-detail-photo-img"
              loading={eager ? "eager" : "lazy"}
              fetchPriority={eager ? "high" : undefined}
              decoding={eager ? "sync" : "async"}
              onLoad={(e) => {
                const img = e.currentTarget;
                if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                  recordPreloadedImageDims(mediaItems[0].url, img.naturalWidth, img.naturalHeight, img);
                }
              }}
              onError={() => setBrokenImages((prev) => ({ ...prev, [mediaItems[0].url]: true }))}
            />
            {caption && (
              <div className="pt-detail-photo-overlay">
                <span>{caption}</span>
              </div>
            )}
          </button>
        )
      )}

      {mediaItems.length > 1 && !compact && (
        <div className="pt-media-carousel" data-no-sheet-drag="true">
          <div
            ref={carouselTrackRef}
            className="pt-media-carousel-track"
            onScroll={handleCarouselScroll}
            onTouchStart={() => cancelCarouselAnim()}
            onWheel={() => {
              if (animRafRef.current) cancelCarouselAnim();
            }}
            data-no-sheet-drag="true"
            onClickCapture={(e) => {
              if (didCarouselDragRef.current) {
                e.preventDefault();
                e.stopPropagation();
                didCarouselDragRef.current = false;
              }
            }}
            onPointerDown={(e) => {
              if (e.pointerType !== "mouse" || e.button !== 0) return;
              if ((e.target as HTMLElement | null)?.closest("video")) return;
              const track = carouselTrackRef.current;
              if (!track) return;
              cancelCarouselAnim();
              didCarouselDragRef.current = false;
              carouselDragRef.current = {
                active: true,
                startX: e.clientX,
                startScrollLeft: track.scrollLeft,
                dx: 0,
                moved: false,
              };
            }}
            onPointerMove={(e) => {
              if (e.pointerType !== "mouse") return;
              const st = carouselDragRef.current;
              const track = carouselTrackRef.current;
              if (!st.active || !track) return;
              const dx = e.clientX - st.startX;
              st.dx = dx;
              if (!st.moved && Math.abs(dx) > 8) {
                st.moved = true;
                didCarouselDragRef.current = true;
                track.style.scrollSnapType = "none";
                e.currentTarget.setPointerCapture?.(e.pointerId);
              }
              if (st.moved) {
                track.scrollLeft = st.startScrollLeft - dx;
              }
            }}
            onPointerUp={(e) => {
              if (e.pointerType !== "mouse") return;
              const st = carouselDragRef.current;
              const track = carouselTrackRef.current;
              if (!st.active) return;
              st.active = false;
              if (st.moved && track) {
                track.style.scrollSnapType = "";
                const target =
                  st.dx <= -40
                    ? safeSlide + 1
                    : st.dx >= 40
                      ? safeSlide - 1
                      : resolveNearestSlideIndex(track);
                scrollToSlide(target);
                window.setTimeout(() => {
                  didCarouselDragRef.current = false;
                }, 0);
              }
            }}
            onPointerCancel={(e) => {
              if (e.pointerType !== "mouse") return;
              carouselDragRef.current.active = false;
              if (carouselTrackRef.current) {
                carouselTrackRef.current.style.scrollSnapType = "";
              }
              didCarouselDragRef.current = false;
            }}
          >
            {mediaItems.map((item, idx) => (
              <div key={item.url} className="pt-media-carousel-slide">
                {item.isVideo ? (
                  <LazyVideoCard
                    url={item.url}
                    caption={`Video ${idx + 1}/${mediaItems.length}`}
                  />
                ) : (
                  <button
                    type="button"
                    className="pt-detail-photo-frame pt-gallery-single-btn"
                    onClick={() => setViewerIndex(idx)}
                    title={`Bấm để phóng to (${idx + 1}/${mediaItems.length})`}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={item.url}
                      alt={`${altPrefix} ${idx + 1}`}
                      className="pt-detail-photo-img"
                      draggable={false}
                      loading={idx === 0 || idx === safeSlide ? "eager" : "lazy"}
                      fetchPriority={idx === 0 && eager ? "high" : undefined}
                      decoding={idx === 0 && eager ? "sync" : "async"}
                      onLoad={(e) => {
                        const img = e.currentTarget;
                        if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                          recordPreloadedImageDims(item.url, img.naturalWidth, img.naturalHeight, img);
                        }
                        if (idx === 0 && eager && mediaItems[1] && !mediaItems[1].isVideo) {
                          preloadMediaImage(mediaItems[1].url);
                        }
                      }}
                      onError={() => setBrokenImages((prev) => ({ ...prev, [item.url]: true }))}
                    />
                  </button>
                )}
              </div>
            ))}
          </div>

          <div className="pt-media-carousel-bar">
            <span className="pt-media-carousel-count" style={{ fontVariantNumeric: "tabular-nums" }}>
              {mediaItems[safeSlide]?.isVideo ? "Video" : "Ảnh"} {safeSlide + 1}/{mediaItems.length}
            </span>
            <div className="pt-media-carousel-nav">
              <button
                type="button"
                className="pt-media-carousel-btn"
                disabled={safeSlide <= 0}
                onClick={() => stepSlide(-1)}
              >
                <ArrowLeft size={11} aria-hidden="true" />
                <span>Trước</span>
              </button>
              <button
                type="button"
                className="pt-media-carousel-btn"
                disabled={safeSlide >= mediaItems.length - 1}
                onClick={() => stepSlide(1)}
              >
                <span>Tiếp</span>
                <ForwardIcon size={11} aria-hidden="true" />
              </button>
            </div>
          </div>

          <div ref={thumbStripRef} className="pt-media-thumb-strip" data-no-sheet-drag="true">
            {mediaItems.map((item, idx) => (
              <button
                key={item.url}
                type="button"
                className={`pt-media-thumb-item ${idx === safeSlide ? "is-active" : ""}`.trim()}
                onClick={() => scrollToSlide(idx)}
                aria-label={`${item.isVideo ? "Video" : "Ảnh"} ${idx + 1}/${mediaItems.length}`}
              >
                {item.isVideo ? (
                  <VideoThumbTile url={item.url} label={`${altPrefix} ${idx + 1}`} />
                ) : (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={item.url}
                    alt={`${altPrefix} ${idx + 1}`}
                    className="pt-stored-gallery-img"
                    loading="lazy"
                    fetchPriority="low"
                    decoding="async"
                    onError={() => setBrokenImages((prev) => ({ ...prev, [item.url]: true }))}
                  />
                )}
                <span className="pt-stored-gallery-badge" style={{ fontVariantNumeric: "tabular-nums" }}>
                  {item.isVideo ? `Video` : `${idx + 1}/${mediaItems.length}`}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {compact && mediaItems.length > 0 && (
        <div className="pt-stored-gallery-grid is-compact">
          {mediaItems.map((item, idx) => (
            <button
              key={item.url}
              type="button"
              className="pt-stored-gallery-cell"
              onPointerEnter={() => !item.isVideo && preloadMediaImage(item.url)}
              onTouchStart={() => !item.isVideo && preloadMediaImage(item.url)}
              onClick={() => setViewerIndex(idx)}
              title={`Xem (${idx + 1}/${mediaItems.length})`}
            >
              {item.isVideo ? (
                <VideoThumbTile url={item.url} label={`${altPrefix} ${idx + 1}`} />
              ) : (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={item.url}
                  alt={`${altPrefix} ${idx + 1}`}
                  className="pt-stored-gallery-img"
                  loading="lazy"
                  decoding="async"
                  onLoad={(e) => {
                    const img = e.currentTarget;
                    if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                      recordPreloadedImageDims(item.url, img.naturalWidth, img.naturalHeight, img);
                    }
                  }}
                  onError={() => setBrokenImages((prev) => ({ ...prev, [item.url]: true }))}
                />
              )}
              {mediaItems.length > 1 || item.isVideo ? (
                <span className="pt-stored-gallery-badge" style={{ fontVariantNumeric: "tabular-nums" }}>
                  {item.isVideo ? "Video" : `${idx + 1}/${mediaItems.length}`}
                </span>
              ) : null}
            </button>
          ))}
        </div>
      )}

      {caption && (mediaItems.length > 1 || compact) && (
        <div className="pt-stored-gallery-caption">{caption}</div>
      )}

      {safeViewerIndex !== null && (
        <MediaBottomSheet
          urls={mediaItems.map((m) => m.url)}
          initialIndex={safeViewerIndex}
          title={altPrefix}
          subtitle={caption}
          onClose={() => setViewerIndex(null)}
          onIndexChange={(nextIdx) => scrollToSlide(nextIdx, true)}
        />
      )}
    </div>
  );
}
