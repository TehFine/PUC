"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { BusyButton, InlineError } from "@/components/portal/shared/controls";
import { encodedImageName } from "@/components/portal/shared/media";
import { Sheet } from "@/components/portal/ui";
import { ModalDismissButton } from "@/components/ui/Modal";
import { CancelIcon, FolderIcon, PublicIcon, TrashIcon, UndoIcon } from "@/components/ui/PublicIcon";
import { isLowEndDevice } from "@/lib/network";

const HERO_CROP_ASPECT = 4 / 3;
const MIN_ZOOM = 1;
const MAX_ZOOM = 3;
const TAP_ZOOM_STEP = 0.05;
const HOLD_DELAY_MS = 200;

export interface AvatarCropLabels {
  title: string;
  hint: string;
  zoomLabel: string;
  zoomOutLabel: string;
  zoomInLabel: string;
  resetLabel: string;
  reselectLabel: string;
  removeLabel: string;
  cancelLabel: string;
  confirmLabel: string;
  busyLabel: string;
}

const DEFAULT_LABELS: AvatarCropLabels = {
  title: "Chỉnh ảnh đại diện",
  hint: "Kéo ảnh để chọn góc hiển thị đẹp nhất, bấm hoặc nhấn giữ nút cộng trừ để thu phóng.",
  zoomLabel: "Thu phóng",
  zoomOutLabel: "Thu nhỏ ảnh",
  zoomInLabel: "Phóng to ảnh",
  resetLabel: "Đặt lại",
  reselectLabel: "Chọn ảnh khác",
  removeLabel: "Xóa ảnh",
  cancelLabel: "Hủy",
  confirmLabel: "Lưu ảnh đại diện",
  busyLabel: "Đang xử lý…",
};

function clamp(value: number, min: number, max: number): number {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function computeCropBounds(
  nextZoom: number,
  nat: { w: number; h: number } | null,
  stg: { w: number; h: number },
) {
  if (!nat || nat.w <= 0 || nat.h <= 0 || stg.w <= 0 || stg.h <= 0) {
    return { minScale: 1, dispW: stg.w, dispH: stg.h, maxX: 0, maxY: 0 };
  }
  const minScale = Math.max(stg.w / nat.w, stg.h / nat.h);
  const dispW = nat.w * minScale * nextZoom;
  const dispH = nat.h * minScale * nextZoom;
  return {
    minScale,
    dispW,
    dispH,
    maxX: Math.max(0, (dispW - stg.w) / 2),
    maxY: Math.max(0, (dispH - stg.h) / 2),
  };
}

function supportsWebpCanvas(): boolean {
  if (typeof document === "undefined") return false;
  try {
    const probe = document.createElement("canvas");
    probe.width = 2;
    probe.height = 2;
    const ok = probe.toDataURL("image/webp", 0.8).startsWith("data:image/webp");
    probe.width = 0;
    probe.height = 0;
    return ok;
  } catch {
    return false;
  }
}

export default function AvatarCropSheet({
  file,
  displayName,
  pending = false,
  externalError = null,
  labels = DEFAULT_LABELS,
  onReselect,
  onRequestRemove,
  onCancel,
  onConfirm,
}: {
  file: File;
  displayName: string;
  pending?: boolean;
  externalError?: string | null;
  labels?: Partial<AvatarCropLabels>;
  onReselect: () => void;
  onRequestRemove?: () => void;
  onCancel: () => void;
  onConfirm: (croppedFile: File) => void | Promise<void>;
}) {
  const copy = { ...DEFAULT_LABELS, ...labels };
  const stageRef = useRef<HTMLDivElement | null>(null);
  const imgElRef = useRef<HTMLImageElement | null>(null);

  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [naturalSize, setNaturalSize] = useState<{ w: number; h: number } | null>(null);
  const [stageSize, setStageSize] = useState<{ w: number; h: number }>({ w: 360, h: 270 });
  const [zoom, setZoom] = useState<number>(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const zoomRef = useRef(zoom);
  const panRef = useRef(pan);
  const naturalRef = useRef(naturalSize);
  const stageSizeRef = useRef(stageSize);

  useEffect(() => {
    zoomRef.current = zoom;
  }, [zoom]);
  useEffect(() => {
    panRef.current = pan;
  }, [pan]);
  useEffect(() => {
    naturalRef.current = naturalSize;
  }, [naturalSize]);
  useEffect(() => {
    stageSizeRef.current = stageSize;
  }, [stageSize]);

  // Tạo URL xem trước an toàn và tự động thu hồi bộ nhớ khi đổi tệp hoặc đóng hộp thoại
  useEffect(() => {
    let cancelled = false;
    const url = URL.createObjectURL(file);
    void Promise.resolve().then(() => {
      if (!cancelled) {
        setPreviewUrl(url);
        setNaturalSize(null);
        setZoom(1);
        setPan({ x: 0, y: 0 });
        setLocalError(null);
      }
    });

    return () => {
      cancelled = true;
      URL.revokeObjectURL(url);
    };
  }, [file]);

  useEffect(() => {
    const el = stageRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const syncSize = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (w > 10 && h > 10) {
        setStageSize((prev) => (Math.abs(prev.w - w) < 0.5 && Math.abs(prev.h - h) < 0.5 ? prev : { w, h }));
      }
    };
    syncSize();
    const ro = new ResizeObserver(syncSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const applyZoom = useCallback((rawZoom: number) => {
    const nextZoom = clamp(rawZoom, MIN_ZOOM, MAX_ZOOM);
    const bounds = computeCropBounds(nextZoom, naturalRef.current, stageSizeRef.current);
    zoomRef.current = nextZoom;
    setZoom(nextZoom);
    setPan((prev) => ({
      x: clamp(prev.x, -bounds.maxX, bounds.maxX),
      y: clamp(prev.y, -bounds.maxY, bounds.maxY),
    }));
  }, []);

  const holdDelayTimerRef = useRef<number | null>(null);
  const holdRafRef = useRef<number | null>(null);
  const resetRafRef = useRef<number | null>(null);
  const [holdingDir, setHoldingDir] = useState<-1 | 0 | 1>(0);

  const cancelResetAnimation = useCallback(() => {
    if (resetRafRef.current !== null) {
      window.cancelAnimationFrame(resetRafRef.current);
      resetRafRef.current = null;
    }
  }, []);

  const stopContinuousZoom = useCallback(() => {
    if (holdDelayTimerRef.current !== null) {
      window.clearTimeout(holdDelayTimerRef.current);
      holdDelayTimerRef.current = null;
    }
    if (holdRafRef.current !== null) {
      window.cancelAnimationFrame(holdRafRef.current);
      holdRafRef.current = null;
    }
    setHoldingDir(0);
  }, []);

  const startContinuousZoom = useCallback(
    (direction: -1 | 1) => {
      if (!naturalRef.current) return;
      cancelResetAnimation();
      stopContinuousZoom();
      setHoldingDir(direction);
      applyZoom(zoomRef.current + direction * TAP_ZOOM_STEP);

      holdDelayTimerRef.current = window.setTimeout(() => {
        holdDelayTimerRef.current = null;
        const holdStartedAt = performance.now();
        let lastFrameAt = holdStartedAt;

        const tick = (now: number) => {
          const dt = Math.min(0.064, Math.max(0, (now - lastFrameAt) / 1000));
          lastFrameAt = now;
          const heldSec = (now - holdStartedAt) / 1000;
          // Tăng tốc êm từ 0.6x/giây lên 1.35x/giây khi nhấn giữ lâu
          const speed = 0.6 + Math.min(0.75, heldSec * 0.9);
          const next = clamp(zoomRef.current + direction * speed * dt, MIN_ZOOM, MAX_ZOOM);
          applyZoom(next);

          if ((direction > 0 && next >= MAX_ZOOM) || (direction < 0 && next <= MIN_ZOOM)) {
            stopContinuousZoom();
            return;
          }
          holdRafRef.current = window.requestAnimationFrame(tick);
        };

        holdRafRef.current = window.requestAnimationFrame(tick);
      }, HOLD_DELAY_MS);
    },
    [applyZoom, cancelResetAnimation, stopContinuousZoom],
  );

  useEffect(() => {
    const onRelease = () => stopContinuousZoom();
    window.addEventListener("pointerup", onRelease);
    window.addEventListener("pointercancel", onRelease);
    window.addEventListener("blur", onRelease);
    return () => {
      cancelResetAnimation();
      stopContinuousZoom();
      window.removeEventListener("pointerup", onRelease);
      window.removeEventListener("pointercancel", onRelease);
      window.removeEventListener("blur", onRelease);
    };
  }, [cancelResetAnimation, stopContinuousZoom]);

  // Tương tác kéo 1 ngón, chụm 2 ngón phóng to/thu nhỏ trên điện thoại và kéo chuột / lăn chuột trên máy tính
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;

    let mouseDown = false;
    let lastX = 0;
    let lastY = 0;
    let pinchStartDist = 0;
    let pinchStartZoom = 1;

    const movePanBy = (dx: number, dy: number) => {
      const bounds = computeCropBounds(zoomRef.current, naturalRef.current, stageSizeRef.current);
      setPan((prev) => ({
        x: clamp(prev.x + dx, -bounds.maxX, bounds.maxX),
        y: clamp(prev.y + dy, -bounds.maxY, bounds.maxY),
      }));
    };

    const onPointerDown = (e: PointerEvent) => {
      if (e.pointerType !== "mouse" || e.button !== 0) return;
      e.preventDefault();
      cancelResetAnimation();
      mouseDown = true;
      lastX = e.clientX;
      lastY = e.clientY;
      setDragging(true);
      window.addEventListener("pointermove", onPointerMove);
      window.addEventListener("pointerup", onPointerUp);
      window.addEventListener("pointercancel", onPointerUp);
    };

    const onPointerMove = (e: PointerEvent) => {
      if (!mouseDown) return;
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      lastX = e.clientX;
      lastY = e.clientY;
      movePanBy(dx, dy);
    };

    const onPointerUp = () => {
      mouseDown = false;
      setDragging(false);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerUp);
    };

    const touchDist = (t1: Touch, t2: Touch) =>
      Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);

    const onTouchStart = (e: TouchEvent) => {
      cancelResetAnimation();
      if (e.touches.length === 1) {
        lastX = e.touches[0].clientX;
        lastY = e.touches[0].clientY;
        pinchStartDist = 0;
        setDragging(true);
      } else if (e.touches.length === 2) {
        pinchStartDist = touchDist(e.touches[0], e.touches[1]);
        pinchStartZoom = zoomRef.current;
        setDragging(true);
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      if (!naturalRef.current) return;
      if (e.cancelable) e.preventDefault();
      if (e.touches.length === 1 && pinchStartDist === 0) {
        const dx = e.touches[0].clientX - lastX;
        const dy = e.touches[0].clientY - lastY;
        lastX = e.touches[0].clientX;
        lastY = e.touches[0].clientY;
        movePanBy(dx, dy);
      } else if (e.touches.length === 2) {
        const dist = touchDist(e.touches[0], e.touches[1]);
        if (pinchStartDist > 8) {
          applyZoom(pinchStartZoom * (dist / pinchStartDist));
        }
      }
    };

    const onTouchEnd = (e: TouchEvent) => {
      if (e.touches.length === 1) {
        lastX = e.touches[0].clientX;
        lastY = e.touches[0].clientY;
        pinchStartDist = 0;
      } else if (e.touches.length === 0) {
        pinchStartDist = 0;
        setDragging(false);
      }
    };

    const onWheel = (e: WheelEvent) => {
      if (!naturalRef.current) return;
      e.preventDefault();
      cancelResetAnimation();
      const delta = -e.deltaY * 0.0018;
      applyZoom(zoomRef.current + delta);
    };

    stage.addEventListener("pointerdown", onPointerDown);
    stage.addEventListener("touchstart", onTouchStart, { passive: true });
    stage.addEventListener("touchmove", onTouchMove, { passive: false });
    stage.addEventListener("touchend", onTouchEnd, { passive: true });
    stage.addEventListener("touchcancel", onTouchEnd, { passive: true });
    stage.addEventListener("wheel", onWheel, { passive: false });

    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerUp);
      stage.removeEventListener("pointerdown", onPointerDown);
      stage.removeEventListener("touchstart", onTouchStart);
      stage.removeEventListener("touchmove", onTouchMove);
      stage.removeEventListener("touchend", onTouchEnd);
      stage.removeEventListener("touchcancel", onTouchEnd);
      stage.removeEventListener("wheel", onWheel);
    };
  }, [applyZoom, cancelResetAnimation]);

  const handleReset = () => {
    stopContinuousZoom();
    cancelResetAnimation();

    const startZoom = zoomRef.current;
    const startBounds = computeCropBounds(startZoom, naturalRef.current, stageSizeRef.current);
    const startX = clamp(panRef.current.x, -startBounds.maxX, startBounds.maxX);
    const startY = clamp(panRef.current.y, -startBounds.maxY, startBounds.maxY);

    if (Math.abs(startZoom - 1) < 0.001 && Math.abs(startX) < 0.5 && Math.abs(startY) < 0.5) {
      zoomRef.current = 1;
      panRef.current = { x: 0, y: 0 };
      setZoom(1);
      setPan({ x: 0, y: 0 });
      return;
    }

    const durationMs = 220;
    const startedAt = performance.now();

    const step = (now: number) => {
      const progress = clamp((now - startedAt) / durationMs, 0, 1);
      const eased = 1 - Math.pow(1 - progress, 3);
      const nextZoom = startZoom + (1 - startZoom) * eased;
      const nextX = startX * (1 - eased);
      const nextY = startY * (1 - eased);

      zoomRef.current = nextZoom;
      panRef.current = { x: nextX, y: nextY };
      setZoom(nextZoom);
      setPan({ x: nextX, y: nextY });

      if (progress < 1) {
        resetRafRef.current = window.requestAnimationFrame(step);
      } else {
        resetRafRef.current = null;
        zoomRef.current = 1;
        panRef.current = { x: 0, y: 0 };
        setZoom(1);
        setPan({ x: 0, y: 0 });
      }
    };

    resetRafRef.current = window.requestAnimationFrame(step);
  };

  const handleConfirm = async () => {
    if (pending || exporting || !naturalSize) return;
    setExporting(true);
    setLocalError(null);

    let canvas: HTMLCanvasElement | null = null;
    let bitmap: ImageBitmap | null = null;
    try {
      const bounds = computeCropBounds(zoom, naturalSize, stageSize);
      const clampedX = clamp(pan.x, -bounds.maxX, bounds.maxX);
      const clampedY = clamp(pan.y, -bounds.maxY, bounds.maxY);

      let drawSource: CanvasImageSource | null = imgElRef.current;
      let sourceW = naturalSize.w;
      let sourceH = naturalSize.h;

      if (typeof createImageBitmap === "function") {
        try {
          bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
          drawSource = bitmap;
          sourceW = bitmap.width;
          sourceH = bitmap.height;
        } catch {
          // Lùi về thẻ <img> đã tải sẵn
        }
      }

      if (!drawSource || sourceW <= 0 || sourceH <= 0) {
        throw new Error("Không thể đọc dữ liệu ảnh để căn chỉnh.");
      }

      const effMinScale = Math.max(stageSize.w / sourceW, stageSize.h / sourceH);
      const effScale = effMinScale * zoom;
      const srcW = Math.min(sourceW, stageSize.w / effScale);
      const srcH = Math.min(sourceH, stageSize.h / effScale);
      const srcX = clamp(sourceW / 2 - srcW / 2 - clampedX / effScale, 0, Math.max(0, sourceW - srcW));
      const srcY = clamp(sourceH / 2 - srcH / 2 - clampedY / effScale, 0, Math.max(0, sourceH - srcH));

      const maxOutW = isLowEndDevice() ? 1080 : 1280;
      const outW = Math.min(maxOutW, Math.max(480, Math.round(srcW)));
      const outH = Math.max(360, Math.round(outW / HERO_CROP_ASPECT));

      canvas = document.createElement("canvas");
      canvas.width = outW;
      canvas.height = outH;
      const ctx = canvas.getContext("2d", { alpha: false });
      if (!ctx) {
        throw new Error("Thiết bị không hỗ trợ xử lý khung ảnh.");
      }
      ctx.fillStyle = "#17362c";
      ctx.fillRect(0, 0, outW, outH);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(drawSource, srcX, srcY, srcW, srcH, 0, 0, outW, outH);

      const targetMime = supportsWebpCanvas() ? "image/webp" : "image/jpeg";
      const quality = targetMime === "image/webp" ? 0.82 : 0.85;
      let blob = await new Promise<Blob | null>((resolve) => canvas!.toBlob(resolve, targetMime, quality));
      if (!blob || (targetMime === "image/webp" && blob.type !== "image/webp")) {
        blob = await new Promise<Blob | null>((resolve) => canvas!.toBlob(resolve, "image/jpeg", 0.85));
      }
      if (!blob) {
        throw new Error("Không thể xuất ảnh sau khi căn chỉnh.");
      }

      const outName = encodedImageName(file.name || "avatar.jpg", blob.type || "image/jpeg");
      const croppedFile = new File([blob], outName, {
        type: blob.type || "image/jpeg",
        lastModified: Date.now(),
      });
      await onConfirm(croppedFile);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : "Không thể căn chỉnh ảnh đại diện.");
    } finally {
      bitmap?.close();
      if (canvas) {
        canvas.width = 0;
        canvas.height = 0;
      }
      setExporting(false);
    }
  };

  const baseBounds = computeCropBounds(1, naturalSize, stageSize);
  const bounds = computeCropBounds(zoom, naturalSize, stageSize);
  const clampedX = clamp(pan.x, -bounds.maxX, bounds.maxX);
  const clampedY = clamp(pan.y, -bounds.maxY, bounds.maxY);
  const busy = pending || exporting;
  const zoomPercent = Math.round(zoom * 100);

  return (
    <Sheet
      variant="modal"
      title={copy.title}
      onClose={() => {
        if (!busy) onCancel();
      }}
      closeOnBackdrop={!busy}
      className="pt-avatar-crop-sheet"
    >
      <div className="pt-avatar-crop-wrap">
        <p className="pt-avatar-crop-hint">{copy.hint}</p>

        <div
          ref={stageRef}
          className={`pt-avatar-crop-stage ${dragging ? "is-dragging" : ""}`.trim()}
          data-no-sheet-drag
        >
          {previewUrl && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              ref={imgElRef}
              src={previewUrl}
              alt={displayName}
              draggable={false}
              decoding="async"
              className="pt-avatar-crop-img"
              onLoad={(e) => {
                const img = e.currentTarget;
                if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                  setNaturalSize({ w: img.naturalWidth, h: img.naturalHeight });
                }
              }}
              style={
                naturalSize
                  ? {
                      width: `${baseBounds.dispW}px`,
                      height: `${baseBounds.dispH}px`,
                      marginLeft: `${-baseBounds.dispW / 2}px`,
                      marginTop: `${-baseBounds.dispH / 2}px`,
                      transform: `translate3d(${clampedX}px, ${clampedY}px, 0) scale(${zoom})`,
                    }
                  : { opacity: 0 }
              }
            />
          )}

          <div className="pt-avatar-crop-grid" aria-hidden="true">
            <span className="is-v1" />
            <span className="is-v2" />
            <span className="is-h1" />
            <span className="is-h2" />
          </div>

          <div className="pt-avatar-crop-scrim-preview" aria-hidden="true">
            <strong className="pt-avatar-crop-preview-name" data-no-translate="true">
              {displayName}
            </strong>
          </div>
        </div>

        <div className="pt-avatar-crop-controls" data-no-sheet-drag>
          <div className="pt-avatar-crop-zoom-head">
            <span className="pt-avatar-crop-zoom-label">{copy.zoomLabel}</span>
            <span className="pt-avatar-crop-zoom-val">{zoomPercent}%</span>
          </div>

          <div className="pt-avatar-crop-stepper" role="group" aria-label={copy.zoomLabel}>
            <button
              type="button"
              className={`pt-avatar-crop-step-btn ${holdingDir === -1 ? "is-holding" : ""}`.trim()}
              aria-label={copy.zoomOutLabel}
              title={copy.zoomOutLabel}
              disabled={busy || !naturalSize || zoom <= MIN_ZOOM + 0.001}
              onContextMenu={(e) => e.preventDefault()}
              onPointerDown={(e) => {
                if (e.pointerType === "mouse" && e.button !== 0) return;
                e.preventDefault();
                startContinuousZoom(-1);
              }}
              onPointerUp={stopContinuousZoom}
              onPointerLeave={stopContinuousZoom}
              onPointerCancel={stopContinuousZoom}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  applyZoom(zoomRef.current - TAP_ZOOM_STEP);
                }
              }}
            >
              <PublicIcon src="/icons/minus.svg" size={20} strokeWidth={2.2} />
            </button>

            <button
              type="button"
              className="pt-avatar-crop-step-btn is-reset"
              aria-label={copy.resetLabel}
              title={copy.resetLabel}
              disabled={
                busy ||
                !naturalSize ||
                (zoom <= MIN_ZOOM + 0.001 && Math.abs(clampedX) < 0.5 && Math.abs(clampedY) < 0.5)
              }
              onPointerDown={(e) => {
                if (e.pointerType === "mouse" && e.button !== 0) return;
                e.preventDefault();
              }}
              onClick={handleReset}
            >
              <UndoIcon size={18} />
            </button>

            <button
              type="button"
              className={`pt-avatar-crop-step-btn ${holdingDir === 1 ? "is-holding" : ""}`.trim()}
              aria-label={copy.zoomInLabel}
              title={copy.zoomInLabel}
              disabled={busy || !naturalSize || zoom >= MAX_ZOOM - 0.001}
              onContextMenu={(e) => e.preventDefault()}
              onPointerDown={(e) => {
                if (e.pointerType === "mouse" && e.button !== 0) return;
                e.preventDefault();
                startContinuousZoom(1);
              }}
              onPointerUp={stopContinuousZoom}
              onPointerLeave={stopContinuousZoom}
              onPointerCancel={stopContinuousZoom}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  applyZoom(zoomRef.current + TAP_ZOOM_STEP);
                }
              }}
            >
              <PublicIcon src="/icons/plus.svg" size={20} strokeWidth={2.2} />
            </button>
          </div>
        </div>

        <InlineError message={localError || externalError} />

        <div className="pt-avatar-crop-actions">
          <button
            type="button"
            className="pt-btn pt-btn-ghost pt-avatar-crop-reselect-btn"
            onClick={onReselect}
            disabled={busy}
          >
            <FolderIcon size={15} aria-hidden="true" />
            <span>{copy.reselectLabel}</span>
          </button>
          <ModalDismissButton
            className="pt-btn pt-btn-ghost pt-avatar-crop-cancel-btn is-cancel-action"
            onFallbackClose={onCancel}
            disabled={busy}
          >
            <CancelIcon size={15} aria-hidden="true" />
            <span>{copy.cancelLabel}</span>
          </ModalDismissButton>
          {onRequestRemove && (
            <button
              type="button"
              className="pt-avatar-crop-remove-btn"
              onClick={onRequestRemove}
              disabled={busy}
            >
              <TrashIcon size={15} aria-hidden="true" />
              <span>{copy.removeLabel}</span>
            </button>
          )}
          <BusyButton
            type="button"
            className="pt-avatar-crop-save-btn"
            busy={busy}
            busyLabel={copy.busyLabel}
            disabled={!naturalSize}
            onClick={() => void handleConfirm()}
          >
            {copy.confirmLabel}
          </BusyButton>
        </div>
      </div>
    </Sheet>
  );
}
