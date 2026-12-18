"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { IosSpinner } from "@/components/ui/IosSpinner";
import { Camera, CancelIcon, DoneIcon, TrashIcon } from "@/components/ui/PublicIcon";
import { Sheet, useSheetClose } from "../ui";
import { formatBytesCompact } from "./media";

export interface CameraCapturedItem {
  key: string;
  name: string;
  previewUrl: string | null;
  sizeBytes?: number;
  capturedAtIso?: string;
  uploadedId?: number;
  bgStatus?: "local" | "uploading" | "uploaded";
}

function formatCaptureClock(iso?: string): string | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  const d = new Date(ms);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

const IOS_PWA_DISMISSED_KEY = "puc:ios-pwa-guide-dismissed:v1";
const PWA_GUIDE_DISMISSED_KEY = "puc:pwa-guide-dismissed:v1";
const OS_CAMERA_MAX_FRESH_AGE_MS = 3 * 60_000;

export interface TrustTierSummary {
  level: 1 | 2 | 3;
  shortLabel: string;
  fullLabel: string;
  tone: "ok" | "neutral" | "warn";
  evidenceNotes: string[];
}

const FLAG_LABELS_VI: Record<string, string> = {
  staff_verified: "Cán bộ đã duyệt",
  in_app_camera: "Chụp trực tiếp",
  signboard_qr: "Khớp biển QR vườn",
  inside_plot: "Đúng vị trí vườn",
  time_anchored: "Đúng giờ thực tế",
  offline_sync: "Lưu khi mất sóng",
  missing_gps: "Chưa có vị trí",
  low_gps_accuracy: "Tín hiệu GPS yếu",
  late_sync: "Gửi sau khi làm",
  outside_plot: "Ngoài ranh giới thửa",
  clock_skew: "Lệch giờ điện thoại",
  invalid_signboard_qr: "Lệch mã biển QR",
  gallery_upload: "Chọn từ thư viện",
};

/**
 * Chuẩn hóa mức tin cậy thực địa (1 / 2 / 3) và danh sách bằng chứng tiếng Việt rõ nghĩa,
 * tuyệt đối không lộ tên biến hay mã kỹ thuật nội bộ lên màn hình người dùng.
 */
export function describeFieldEvidence(input: {
  trustLevel?: number | null;
  trustFlags?: string[] | null;
  verificationStatus?: string | null;
  gpsVerified?: boolean | null;
  signboardQrVerified?: boolean | null;
  offlineQueued?: boolean | null;
  captureSource?: string | null;
}): TrustTierSummary {
  const isStaffVerified = input.verificationStatus === "verified";
  const rawLevel = Number(input.trustLevel);
  const level: 1 | 2 | 3 = isStaffVerified
    ? 1
    : rawLevel === 1 || rawLevel === 2 || rawLevel === 3
      ? rawLevel
      : input.gpsVerified || input.signboardQrVerified
        ? 1
        : 2;

  const rawFlags = Array.isArray(input.trustFlags) ? input.trustFlags : [];
  const seen = new Set<string>();
  const evidenceNotes: string[] = [];
  const pushNote = (text: string | undefined) => {
    if (!text || seen.has(text)) return;
    seen.add(text);
    evidenceNotes.push(text);
  };

  if (isStaffVerified) pushNote(FLAG_LABELS_VI.staff_verified);
  if (input.signboardQrVerified) pushNote(FLAG_LABELS_VI.signboard_qr);
  if (input.gpsVerified) pushNote(FLAG_LABELS_VI.inside_plot);
  if (input.captureSource === "in_app_camera") pushNote(FLAG_LABELS_VI.in_app_camera);
  if (input.offlineQueued) pushNote(FLAG_LABELS_VI.offline_sync);

  for (const flag of rawFlags) {
    pushNote(FLAG_LABELS_VI[flag]);
  }

  if (level === 1) {
    return {
      level: 1,
      shortLabel: "Độ tin cậy cao",
      fullLabel: "Độ tin cậy cao",
      tone: "ok",
      evidenceNotes,
    };
  }
  if (level === 3) {
    return {
      level: 3,
      shortLabel: "Chờ cán bộ duyệt",
      fullLabel: "Chờ cán bộ duyệt",
      tone: "warn",
      evidenceNotes,
    };
  }
  return {
    level: 2,
    shortLabel: "Đã ghi nhận",
    fullLabel: "Đã ghi nhận",
    tone: "neutral",
    evidenceNotes,
  };
}

export function FieldTrustBadge({
  trustLevel,
  trustFlags,
  verificationStatus,
  gpsVerified,
  signboardQrVerified,
  offlineQueued,
  captureSource,
  compact = false,
}: {
  trustLevel?: number | null;
  trustFlags?: string[] | null;
  verificationStatus?: string | null;
  gpsVerified?: boolean | null;
  signboardQrVerified?: boolean | null;
  offlineQueued?: boolean | null;
  captureSource?: string | null;
  compact?: boolean;
}) {
  const info = describeFieldEvidence({
    trustLevel,
    trustFlags,
    verificationStatus,
    gpsVerified,
    signboardQrVerified,
    offlineQueued,
    captureSource,
  });

  const color =
    info.tone === "ok" ? "#15803d" : info.tone === "warn" ? "#9a6712" : "#121212";

  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        padding: 0,
        borderRadius: 0,
        border: "none",
        outline: "none",
        background: "transparent",
        color,
        fontSize: compact ? "inherit" : 14,
        fontWeight: 600,
        lineHeight: 1.35,
        fontVariantNumeric: "tabular-nums",
      }}
    >
      {compact ? info.shortLabel : info.fullLabel}
    </span>
  );
}

function InAppCameraBody({
  remainingSlots,
  currentCount,
  maxFiles,
  capturedItems,
  onCaptureFile,
  onRemoveItem,
  onClose,
}: {
  remainingSlots: number;
  currentCount: number;
  maxFiles: number;
  capturedItems?: CameraCapturedItem[];
  onCaptureFile: (file: File, source: "in_app_camera" | "camera") => Promise<void>;
  onRemoveItem?: (key: string) => void;
  onClose: () => void;
}) {
  const sheetClose = useSheetClose();
  const closeSheet = sheetClose ?? onClose;
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fallbackInputRef = useRef<HTMLInputElement | null>(null);
  const fallbackUrlsRef = useRef<string[]>([]);

  const [cameraReady, setCameraReady] = useState(false);
  const [cameraUnavailableReason, setCameraUnavailableReason] = useState<string | null>(() => {
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      return "Trình duyệt trên máy này không mở trực tiếp được ống kính trong trang. Bấm nút bên dưới để mở máy ảnh của điện thoại.";
    }
    return null;
  });
  const [capturing, setCapturing] = useState(false);
  const [capturedInSession, setCapturedInSession] = useState(0);
  const [fallbackCaptured, setFallbackCaptured] = useState<CameraCapturedItem[]>([]);
  const [confirmDeleteKey, setConfirmDeleteKey] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);

  const stopStream = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraReady(false);
  }, []);

  useEffect(() => {
    return () => {
      for (const url of fallbackUrlsRef.current) {
        URL.revokeObjectURL(url);
      }
      fallbackUrlsRef.current = [];
    };
  }, []);

  useEffect(() => {
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      return;
    }
    let cancelled = false;
    navigator.mediaDevices
      .getUserMedia({
        video: {
          facingMode: { ideal: "environment" },
          width: { ideal: 1600 },
          height: { ideal: 1200 },
        },
        audio: false,
      })
      .then(async (stream) => {
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        const video = videoRef.current;
        if (video) {
          video.srcObject = stream;
          try {
            await video.play();
          } catch {
            // Trình duyệt di động tự phát qua thuộc tính autoPlay + playsInline.
          }
        }
        setCameraUnavailableReason(null);
        setCameraReady(true);
      })
      .catch(() => {
        if (!cancelled) {
          setCameraUnavailableReason(
            "Chưa cấp quyền máy ảnh cho trình duyệt. Vui lòng cho phép quyền máy ảnh hoặc bấm nút mở máy ảnh điện thoại ngay bên dưới.",
          );
        }
      });

    return () => {
      cancelled = true;
      stopStream();
    };
  }, [stopStream]);

  const appendFallbackPreview = (file: File) => {
    if (capturedItems !== undefined) return;
    const url = URL.createObjectURL(file);
    fallbackUrlsRef.current.push(url);
    setFallbackCaptured((prev) => [
      ...prev,
      {
        key: `${file.name}-${Date.now()}-${prev.length}`,
        name: file.name,
        previewUrl: url,
        sizeBytes: file.size,
        capturedAtIso: new Date().toISOString(),
        bgStatus: "local",
      },
    ]);
  };

  const handleCaptureFrame = async () => {
    const video = videoRef.current;
    if (!video || video.readyState < 2 || !video.videoWidth || !video.videoHeight) {
      setLocalError("Ống kính đang lấy nét, vui lòng chờ 1 giây rồi bấm chụp.");
      return;
    }
    if (remainingSlots <= 0) {
      return;
    }

    setCapturing(true);
    setLocalError(null);
    let canvas: HTMLCanvasElement | null = null;
    let ctx: CanvasRenderingContext2D | null = null;
    try {
      const vw = video.videoWidth;
      const vh = video.videoHeight;
      const scale = Math.min(1, 1600 / Math.max(vw, vh));
      const targetW = Math.max(1, Math.round(vw * scale));
      const targetH = Math.max(1, Math.round(vh * scale));

      canvas = document.createElement("canvas");
      canvas.width = targetW;
      canvas.height = targetH;
      ctx = canvas.getContext("2d", { alpha: false });
      if (!ctx) {
        throw new Error("Không khởi tạo được bộ đệm ảnh hiện trường.");
      }
      ctx.drawImage(video, 0, 0, targetW, targetH);

      const blob = await new Promise<Blob | null>((resolve) =>
        canvas!.toBlob(resolve, "image/jpeg", 0.88),
      );
      if (!blob) {
        throw new Error("Không ghi nhận được khung hình từ máy ảnh.");
      }

      const now = Date.now();
      const file = new File([blob], `hien-truong-${now}.jpg`, {
        type: "image/jpeg",
        lastModified: now,
      });
      await onCaptureFile(file, "in_app_camera");
      appendFallbackPreview(file);
      setCapturedInSession((prev) => prev + 1);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : "Không chụp được ảnh hiện trường.");
    } finally {
      if (canvas) {
        canvas.width = 1;
        canvas.height = 1;
        ctx?.clearRect(0, 0, 1, 1);
        canvas.width = 0;
        canvas.height = 0;
      }
      setCapturing(false);
    }
  };

  const handleFallbackCameraInput = async (fileList: FileList | null) => {
    const picked = fileList?.[0];
    if (!picked) return;
    setLocalError(null);

    if (picked.lastModified > 0 && Math.abs(Date.now() - picked.lastModified) > OS_CAMERA_MAX_FRESH_AGE_MS) {
      setLocalError(
        "Ảnh này không phải vừa chụp trực tiếp tại vườn. Hệ thống chỉ nhận ảnh chụp mới tại hiện trường để đảm bảo minh bạch.",
      );
      return;
    }

    setCapturing(true);
    try {
      await onCaptureFile(picked, "camera");
      appendFallbackPreview(picked);
      setCapturedInSession((prev) => prev + 1);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : "Không lưu được ảnh vừa chụp.");
    } finally {
      setCapturing(false);
    }
  };

  const visiblePhotos = capturedItems ?? fallbackCaptured;
  const totalNow = Math.min(
    maxFiles,
    capturedItems !== undefined ? currentCount : currentCount + fallbackCaptured.length,
  );
  const donePhotoCount = visiblePhotos.length > 0 ? visiblePhotos.length : capturedInSession;
  const hasCapturedPhotos = donePhotoCount > 0;
  const orderedPhotosDesc = visiblePhotos
    .map((item, idx) => ({ item, order: idx + 1 }))
    .reverse();

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      {!cameraUnavailableReason ? (
        <div
          style={{
            position: "relative",
            width: "100%",
            aspectRatio: "4 / 3",
            maxHeight: visiblePhotos.length > 0 ? "42vh" : "52vh",
            borderRadius: "var(--r-md)",
            overflow: "hidden",
            border: "none",
            background: "#121212",
          }}
        >
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted
            style={{
              width: "100%",
              height: "100%",
              objectFit: "cover",
              display: "block",
            }}
          />
          {!cameraReady && (
            <div
              style={{
                position: "absolute",
                inset: 0,
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                justifyContent: "center",
                gap: 10,
                padding: 16,
                color: "#ffffff",
                fontSize: 13,
                textAlign: "center",
                background: "rgba(18, 18, 18, 0.72)",
              }}
            >
              <IosSpinner size={24} color="#ffffff" />
              <span>Đang mở máy ảnh…</span>
            </div>
          )}
          <div
            style={{
              position: "absolute",
              top: 6,
              right: 6,
              padding: "4px 10px",
              borderRadius: "var(--r-inset)",
              border: "none",
              background: "rgba(18, 18, 18, 0.72)",
              color: "#ffffff",
              fontSize: 12,
              fontWeight: 600,
              fontVariantNumeric: "tabular-nums",
            }}
          >
            {totalNow}/{maxFiles} ảnh
          </div>
        </div>
      ) : (
        <div
          style={{
            padding: "14px 16px",
            borderRadius: "var(--r-md)",
            border: "none",
            background: "var(--bg-card, #f8f8f8)",
            boxShadow: "none",
            color: "#14372f",
            fontSize: 13,
            lineHeight: 1.5,
          }}
        >
          <p style={{ margin: "0 0 10px" }}>{cameraUnavailableReason}</p>
          <label
            className="pt-btn pt-btn-primary"
            style={{
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              width: "100%",
              cursor: capturing || remainingSlots <= 0 ? "default" : "pointer",
            }}
          >
            <input
              ref={fallbackInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              capture="environment"
              disabled={capturing || remainingSlots <= 0}
              style={{ display: "none" }}
              onChange={(e) => {
                void handleFallbackCameraInput(e.target.files);
                e.target.value = "";
              }}
            />
            {remainingSlots > 0 && !capturing && <Camera size={16} aria-hidden="true" />}
            <span>
              {capturing
                ? "Đang xử lý ảnh..."
                : remainingSlots <= 0
                  ? `Đã đủ ${maxFiles}/${maxFiles} ảnh`
                  : hasCapturedPhotos
                    ? "Chụp thêm ảnh"
                    : "Mở máy ảnh"}
            </span>
          </label>
        </div>
      )}

      {localError && (
        <p className="pt-form-error" role="alert" style={{ margin: 0 }}>
          {localError}
        </p>
      )}

      {(hasCapturedPhotos || !cameraUnavailableReason) && (
        <div
          style={{
            display: "grid",
            gridTemplateColumns: hasCapturedPhotos && !cameraUnavailableReason ? "1fr 1fr" : "1fr",
            gap: 10,
            paddingTop: 4,
          }}
        >
          {hasCapturedPhotos && (
            <button
              type="button"
              className="pt-btn pt-btn-ghost pt-camera-done-btn"
              onClick={() => {
                stopStream();
                closeSheet();
              }}
              disabled={capturing}
            >
              <DoneIcon size={16} aria-hidden="true" />
              <span>{`Xong, ${donePhotoCount} ảnh`}</span>
            </button>
          )}

          {!cameraUnavailableReason && (
            <button
              type="button"
              className="pt-btn pt-btn-primary"
              onClick={() => void handleCaptureFrame()}
              disabled={!cameraReady || capturing || remainingSlots <= 0}
            >
              {remainingSlots > 0 && !capturing && <Camera size={16} aria-hidden="true" />}
              <span>
                {capturing
                  ? "Đang lưu ảnh..."
                  : remainingSlots <= 0
                    ? `Đã đủ ${maxFiles}/${maxFiles} ảnh`
                    : hasCapturedPhotos
                      ? "Chụp thêm"
                      : "Chụp ảnh"}
              </span>
            </button>
          )}
        </div>
      )}

      {orderedPhotosDesc.length > 0 && (
        <div className="pt-camera-captured-section" aria-live="polite">
          <div className="pt-camera-captured-head">
            <span className="pt-camera-captured-title">Ảnh đã chụp</span>
            <span className="pt-camera-captured-count">
              {visiblePhotos.length}/{maxFiles} ảnh
            </span>
          </div>
          <ul className="pt-camera-captured-list" role="list">
            {orderedPhotosDesc.map(({ item, order }) => {
              const orderLabel = `Ảnh ${String(order).padStart(2, "0")}`;
              const clockText = formatCaptureClock(item.capturedAtIso);
              const sizeText = item.sizeBytes ? formatBytesCompact(item.sizeBytes) : null;
              const storageText = item.uploadedId
                ? "đã tải sẵn"
                : item.bgStatus === "uploading"
                  ? "đang gửi"
                  : "đã lưu máy";
              const metaParts = [clockText, sizeText, storageText].filter(Boolean);
              const isConfirmingDelete = confirmDeleteKey === item.key;

              return (
                <li key={item.key} className="pt-camera-captured-row">
                  <div className="pt-camera-captured-thumb-wrap">
                    {item.previewUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element -- ảnh xem trước cục bộ vừa chụp từ ống kính
                      <img
                        src={item.previewUrl}
                        alt={`Ảnh hiện trường ${String(order).padStart(2, "0")}`}
                        className="pt-camera-captured-thumb"
                        decoding="async"
                      />
                    ) : (
                      <span className="pt-camera-captured-thumb-fallback">{orderLabel}</span>
                    )}
                  </div>

                  <div className="pt-camera-captured-info">
                    <div className="pt-camera-captured-main">
                      <strong className="pt-camera-captured-name">{orderLabel}</strong>
                      <span className="pt-camera-captured-status">Đã chụp thành công</span>
                    </div>
                    <span className="pt-camera-captured-meta">{metaParts.join(", ")}</span>
                  </div>

                  {onRemoveItem ? (
                    isConfirmingDelete ? (
                      <div className="pt-camera-captured-confirm">
                        <button
                          type="button"
                          className="pt-camera-captured-cancel"
                          onClick={() => setConfirmDeleteKey(null)}
                        >
                          <CancelIcon size={15} aria-hidden="true" />
                          <span>Hủy</span>
                        </button>
                        <button
                          type="button"
                          className="pt-camera-captured-confirm-del"
                          onClick={() => {
                            onRemoveItem(item.key);
                            setConfirmDeleteKey(null);
                          }}
                        >
                          <TrashIcon size={13} aria-hidden="true" />
                          <span>Xác nhận xóa</span>
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        className="pt-camera-captured-del"
                        onClick={() => setConfirmDeleteKey(item.key)}
                        aria-label={`Xóa ${orderLabel}`}
                      >
                        <TrashIcon size={13} aria-hidden="true" />
                        <span>Xóa</span>
                      </button>
                    )
                  ) : null}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}

export function FieldCameraCaptureModal({
  remainingSlots,
  currentCount,
  maxFiles,
  capturedItems,
  onCaptureFile,
  onRemoveItem,
  onClose,
}: {
  remainingSlots: number;
  currentCount: number;
  maxFiles: number;
  capturedItems?: CameraCapturedItem[];
  onCaptureFile: (file: File, source: "in_app_camera" | "camera") => Promise<void>;
  onRemoveItem?: (key: string) => void;
  onClose: () => void;
}) {
  return (
    <Sheet title="Chụp ảnh tại vườn" className="pt-diary-sheet" onClose={onClose}>
      <InAppCameraBody
        remainingSlots={remainingSlots}
        currentCount={currentCount}
        maxFiles={maxFiles}
        capturedItems={capturedItems}
        onCaptureFile={onCaptureFile}
        onRemoveItem={onRemoveItem}
        onClose={onClose}
      />
    </Sheet>
  );
}

/**
 * Thẻ hướng dẫn gọn cho nông hộ mở bằng trình duyệt di động (Android và iPhone/iPad, chưa ghim ra Màn hình chính):
 * giúp lưu an toàn dữ liệu nhật ký khi đi rẫy mất sóng và đồng bộ tự động khi có mạng lại.
 */
export function IosPwaInstallGuideBanner() {
  const [visible, setVisible] = useState(() => {
    if (typeof window === "undefined" || typeof navigator === "undefined") return false;
    try {
      if (
        window.localStorage.getItem(PWA_GUIDE_DISMISSED_KEY) === "1" ||
        window.localStorage.getItem(IOS_PWA_DISMISSED_KEY) === "1"
      ) {
        return false;
      }
    } catch {
      // ignore
    }
    const ua = navigator.userAgent || "";
    const isMobileBrowser =
      /Android|iPhone|iPad|iPod|Mobile/i.test(ua) ||
      (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    const isStandalone =
      window.matchMedia?.("(display-mode: standalone)")?.matches ||
      window.matchMedia?.("(display-mode: fullscreen)")?.matches ||
      Boolean((navigator as Navigator & { standalone?: boolean }).standalone) ||
      (typeof document !== "undefined" && document.referrer.startsWith("android-app://"));
    return Boolean(isMobileBrowser && !isStandalone);
  });

  if (!visible) return null;

  const dismiss = () => {
    setVisible(false);
    try {
      window.localStorage.setItem(PWA_GUIDE_DISMISSED_KEY, "1");
      window.localStorage.setItem(IOS_PWA_DISMISSED_KEY, "1");
    } catch {
      // ignore
    }
  };

  return (
    <section
      className="pt-pwa-guide-card"
      aria-label="Hướng dẫn ghim ứng dụng ra Màn hình chính"
    >
      <div className="pt-pwa-guide-head">
        <strong className="pt-pwa-guide-title">Ghim ra màn hình</strong>
        <button
          type="button"
          className="pt-pwa-guide-dismiss"
          onClick={dismiss}
        >
          <DoneIcon size={13} aria-hidden="true" />
          <span>Đã hiểu</span>
        </button>
      </div>
      <p className="pt-pwa-guide-desc">
        Mở menu trình duyệt, chọn Thêm vào màn hình chính để dùng khi mất sóng.
      </p>
    </section>
  );
}

