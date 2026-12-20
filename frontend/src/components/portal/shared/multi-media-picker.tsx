"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ConfirmDialog } from "@/components/ui/Modal";
import {
  Camera,
  DiaryCameraIcon,
  FolderIcon,
  FolderTransferIcon,
  TrashIcon,
  VideoIcon,
  VideoOutlineIcon,
} from "@/components/ui/PublicIcon";
import {
  AUTH_EXPIRED_EVENT,
  AUTH_LOGOUT_EVENT,
  AUTH_SCOPE_CHANGED_EVENT,
  api,
  type UploadPurpose,
} from "@/lib/api-client";
import { getNetworkQualitySnapshot, isLowEndDevice } from "@/lib/network";
import {
  isDeviceOfflineNow,
  materializeOfflineSlotBlob,
  type OfflineMediaSlot,
} from "@/lib/offline-sync";
import { isSafeMediaUrl } from "@/utils/url-safety";
import { FieldCameraCaptureModal } from "./FieldEvidenceCapture";
import {
  ALLOWED_IMAGE_MIMES,
  computeBlobSha256Hex,
  encodedImageName,
  formatBytesCompact,
  inspectVideoFile,
  isSupportedImageFile,
  isSupportedVideoFile,
  purposeAllowsVideo,
  validatePickedFile,
} from "./media";
import { isVideoMediaUrl } from "./stored-media-gallery";

let cachedControlsWebpSupport: boolean | null = null;

function canEncodeWebp(): boolean {
  if (cachedControlsWebpSupport !== null) return cachedControlsWebpSupport;
  if (typeof document === "undefined") return false;
  let probe: HTMLCanvasElement | null = null;
  try {
    probe = document.createElement("canvas");
    probe.width = 2;
    probe.height = 2;
    const url = probe.toDataURL("image/webp", 0.75);
    cachedControlsWebpSupport = url.startsWith("data:image/webp");
    return cachedControlsWebpSupport;
  } catch {
    cachedControlsWebpSupport = false;
    return false;
  } finally {
    if (probe) {
      probe.width = 1;
      probe.height = 1;
      probe.width = 0;
      probe.height = 0;
    }
  }
}

function canvasToBlobAsync(canvas: HTMLCanvasElement, mime: string, quality: number): Promise<Blob | null> {
  return new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, mime, quality));
}

async function decodeImageSingleLowRam(
  file: Blob,
  maxDimension: number,
): Promise<{ source: CanvasImageSource; width: number; height: number; release: () => void }> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
      const scale = Math.min(1, maxDimension / Math.max(bitmap.width, bitmap.height));
      if (scale < 1) {
        const targetW = Math.max(1, Math.round(bitmap.width * scale));
        const targetH = Math.max(1, Math.round(bitmap.height * scale));
        try {
          const resized = await createImageBitmap(bitmap, {
            resizeWidth: targetW,
            resizeHeight: targetH,
            resizeQuality: "medium",
          });
          bitmap.close?.();
          return {
            source: resized,
            width: resized.width,
            height: resized.height,
            release: () => resized.close?.(),
          };
        } catch {
          // Trình duyệt không hỗ trợ resizeWidth/resizeHeight: thu nhỏ trên canvas bên dưới rồi đóng bitmap ngay.
        }
      }
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        release: () => bitmap.close?.(),
      };
    } catch {
      // Lùi về thẻ Image trên Android WebView / Safari đời cũ.
    }
  }

  const tempUrl = URL.createObjectURL(file);
  const image = await new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.decoding = "async";
    img.onload = () => {
      URL.revokeObjectURL(tempUrl);
      resolve(img);
    };
    img.onerror = (err) => {
      URL.revokeObjectURL(tempUrl);
      reject(err);
    };
    img.src = tempUrl;
  });

  return {
    source: image,
    width: image.naturalWidth || image.width,
    height: image.naturalHeight || image.height,
    release: () => {
      image.src = "";
    },
  };
}

/**
 * Nén tuần tự 1 ảnh hiện trường với mức tiêu thụ RAM tối thiểu cho điện thoại 2–3 GB RAM:
 * - Thiết bị yếu (`isLowEndDevice()`): cạnh dài tối đa 1280px, chất lượng 0.78.
 * - Thiết bị khá: cạnh dài tối đa 1440px, chất lượng 0.80.
 * - Thu hồi `blob:` URL ngay trong `onload`, đóng `ImageBitmap` ngay sau `drawImage`,
 *   và thu nhỏ `<canvas>` về `1x1` rồi `0x0` ngay sau `toBlob()` để giải phóng bộ nhớ GPU tức thì.
 */
export async function compressImageLowRamSequential(file: File): Promise<File> {
  if (!isSupportedImageFile(file)) return file;
  const lowEnd = isLowEndDevice();
  const weakNet = getNetworkQualitySnapshot() !== "good";
  const maxDimension = weakNet ? 1080 : lowEnd ? 1280 : 1440;
  const primaryQuality = weakNet ? 0.7 : lowEnd ? 0.78 : 0.8;
  const secondPassThreshold = weakNet ? 190 * 1024 : lowEnd ? 240 * 1024 : 340 * 1024;
  const secondPassQuality = weakNet ? 0.56 : lowEnd ? 0.62 : 0.66;
  const targetMime = canEncodeWebp() ? "image/webp" : "image/jpeg";

  let canvas: HTMLCanvasElement | null = null;
  let ctx: CanvasRenderingContext2D | null = null;
  try {
    const { source, width, height, release } = await decodeImageSingleLowRam(file, maxDimension);
    const scale = Math.min(1, maxDimension / Math.max(width || 1, height || 1));
    const targetW = Math.max(1, Math.round((width || 1) * scale));
    const targetH = Math.max(1, Math.round((height || 1) * scale));

    canvas = document.createElement("canvas");
    canvas.width = targetW;
    canvas.height = targetH;
    ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) {
      release();
      return file;
    }

    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, targetW, targetH);
    try {
      ctx.drawImage(source, 0, 0, targetW, targetH);
    } finally {
      // Giải phóng bitmap giải mã ngay lập tức trước cả khi mã hóa sang WebP/JPEG
      release();
    }

    let blob = await canvasToBlobAsync(canvas, targetMime, primaryQuality);
    if (!blob || (targetMime === "image/webp" && blob.type !== "image/webp")) {
      blob = await canvasToBlobAsync(canvas, "image/jpeg", primaryQuality);
    }
    if (!blob) return file;

    if (blob.size > secondPassThreshold) {
      const tighter = await canvasToBlobAsync(canvas, blob.type || "image/jpeg", secondPassQuality);
      if (tighter && tighter.size < blob.size) {
        blob = tighter;
      }
    }

    if (blob.size >= file.size && ALLOWED_IMAGE_MIMES.has(file.type)) {
      return file;
    }

    const nextMime = blob.type || "image/jpeg";
    const nextName = encodedImageName(file.name, nextMime);
    return new File([blob], nextName, {
      type: nextMime,
      lastModified: file.lastModified,
    });
  } catch {
    return file;
  } finally {
    if (canvas) {
      canvas.width = 1;
      canvas.height = 1;
      ctx?.clearRect(0, 0, 1, 1);
      canvas.width = 0;
      canvas.height = 0;
    }
  }
}

/* ──────────────────────────── Chọn NHIỀU ảnh hiện trường + video ngắn tối ưu ──────────────────────────── */

export interface MultiMediaItem {
  key: string;
  name: string;
  isVideo: boolean;
  sizeBytes?: number;
  durationSec?: number | null;
  posterDataUrl?: string | null;
  previewUrl: string | null;
  revokeOnCleanup: boolean;
  file?: File;
  blob?: Blob;
  precompressed?: boolean;
  sha256?: string;
  captureSource?: "in_app_camera" | "camera" | "upload";
  capturedAtIso?: string;
  capturedPerfNow?: number;
  bgStatus?: "local" | "uploading" | "uploaded";
  uploadedId?: number;
  uploadedUrl?: string;
}

export interface UseMultiPhotoPickerOptions {
  maxFiles?: number;
  allowVideo?: boolean;
  initialItems?: Array<{ id: number; url: string }>;
  initialDraftSlots?: OfflineMediaSlot[];
  /** Tự động tải nền êm ái từng ảnh đã nén ngay khi người dùng còn đang điền biểu mẫu (mặc định bật). */
  enableBackgroundUpload?: boolean;
}

function buildInitialPickerItems(options: UseMultiPhotoPickerOptions): MultiMediaItem[] {
  if (options.initialDraftSlots && options.initialDraftSlots.length > 0) {
    return options.initialDraftSlots.map((slot, idx) => {
      const liveBlob = materializeOfflineSlotBlob(slot) ?? undefined;
      let previewUrl: string | null = null;
      let revokeOnCleanup = false;
      if (slot.isVideo) {
        previewUrl = slot.posterDataUrl ?? null;
      } else if (liveBlob && typeof URL !== "undefined") {
        previewUrl = URL.createObjectURL(liveBlob);
        revokeOnCleanup = true;
      } else if (slot.uploadedUrl && isSafeMediaUrl(slot.uploadedUrl)) {
        previewUrl = slot.uploadedUrl;
      }
      const fileObj =
        liveBlob && typeof File !== "undefined"
          ? new File([liveBlob], slot.fileName || `anh-${idx + 1}.webp`, {
            type: slot.mimeType || (slot.isVideo ? "video/mp4" : "image/webp"),
          })
          : undefined;
      return {
        key: `draft-slot-${idx}-${slot.sha256 ?? slot.fileName}-${Math.random().toString(36).slice(2, 6)}`,
        name: slot.fileName || (slot.isVideo ? `Video hiện trường #${idx + 1}` : `Ảnh hiện trường #${idx + 1}`),
        isVideo: slot.isVideo,
        sizeBytes: slot.sizeBytes || liveBlob?.size,
        durationSec: slot.durationSec ?? null,
        posterDataUrl: slot.posterDataUrl ?? null,
        previewUrl,
        revokeOnCleanup,
        file: fileObj,
        blob: liveBlob,
        precompressed: !slot.isVideo,
        sha256: slot.sha256,
        captureSource: slot.captureSource,
        capturedAtIso: slot.capturedAtIso,
        bgStatus: slot.uploadedId ? "uploaded" : "local",
        uploadedId: slot.uploadedId,
        uploadedUrl: slot.uploadedUrl,
      };
    });
  }

  return (options.initialItems ?? [])
    .filter((it) => Number.isInteger(it.id) && it.id > 0 && isSafeMediaUrl(it.url))
    .map((it, idx) => ({
      key: `existing-${it.id}-${idx}`,
      name: isVideoMediaUrl(it.url) ? `Video hiện trường #${idx + 1}` : `Ảnh hiện trường #${idx + 1}`,
      isVideo: isVideoMediaUrl(it.url),
      previewUrl: isVideoMediaUrl(it.url) ? null : it.url,
      revokeOnCleanup: false,
      bgStatus: "uploaded" as const,
      uploadedId: it.id,
      uploadedUrl: it.url,
    }));
}

/**
 * Quản lý nhiều ảnh hiện trường (và tùy chọn video ngắn):
 * - Tách riêng nút "Chụp ảnh" (mở thẳng camera sau, bấm nhiều lần để chụp nhiều góc cây/trái)
 *   và nút "Chọn nhiều ảnh" (chọn hàng loạt từ thư viện điện thoại).
 * - Ảnh được nén tuần tự từng tấm ngay khi chọn (không bao giờ giải mã hàng loạt ảnh 12MP–48MP song song),
 *   giải phóng canvas 1x1 -> 0x0 và đóng ImageBitmap tức thì để điện thoại 2GB RAM không bao giờ văng ứng dụng.
 * - Tự động tải trước từng ảnh lên máy chủ ở nền ngay trong lúc người dùng đang nhập thông tin; nếu ở ngoài rẫy
 *   mất sóng thì giữ nguyên tệp WebP đã nén trong máy mà không bao giờ báo lỗi làm gián đoạn.
 */
export function useMultiPhotoPicker(purpose: UploadPurpose, options: UseMultiPhotoPickerOptions = {}) {
  const maxFiles = options.maxFiles ?? 8;
  const allowVideo = options.allowVideo ?? purposeAllowsVideo(purpose);
  const enableBackgroundUpload = options.enableBackgroundUpload ?? true;

  const [items, setItems] = useState<MultiMediaItem[]>(() => buildInitialPickerItems(options));
  const [error, setError] = useState<string | null>(null);
  const [compressing, setCompressing] = useState<{ done: number; total: number } | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const itemsRef = useRef<MultiMediaItem[]>(items);
  const bgRunningRef = useRef(false);
  const bgFailedKeysRef = useRef<Set<string>>(new Set());
  const bgAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    itemsRef.current = items;
  }, [items]);

  const pumpBackgroundUpload = useCallback(async () => {
    if (!enableBackgroundUpload || bgRunningRef.current || isDeviceOfflineNow()) return;
    bgRunningRef.current = true;
    try {
      while (!isDeviceOfflineNow()) {
        const candidate = itemsRef.current.find(
          (it) =>
            !it.uploadedId &&
            !it.isVideo &&
            Boolean(it.file) &&
            !bgFailedKeysRef.current.has(it.key),
        );
        if (!candidate?.file) break;

        const targetKey = candidate.key;
        setItems((prev) =>
          prev.map((it) => (it.key === targetKey && !it.uploadedId ? { ...it, bgStatus: "uploading" } : it)),
        );

        const controller = new AbortController();
        bgAbortRef.current = controller;
        const timer = window.setTimeout(() => controller.abort(), 14_000);
        try {
          const sha = candidate.sha256 ?? (await computeBlobSha256Hex(candidate.file));
          const res = await api.upload(candidate.file, purpose, candidate.file.name, {
            sha256: sha,
            signal: controller.signal,
          });
          if (!itemsRef.current.some((it) => it.key === targetKey)) continue;
          const nextList = itemsRef.current.map((it) =>
            it.key === targetKey
              ? {
                ...it,
                sha256: sha ?? it.sha256,
                uploadedId: res.id,
                uploadedUrl: res.url,
                bgStatus: "uploaded" as const,
              }
              : it,
          );
          itemsRef.current = nextList;
          setItems(nextList);
        } catch {
          // Mạng ngoài rẫy yếu hoặc đứt quãng: lặng lẽ trả về trạng thái lưu trong máy, chờ bấm Lưu hoặc có sóng lại.
          bgFailedKeysRef.current.add(targetKey);
          if (itemsRef.current.some((it) => it.key === targetKey)) {
            const resetList = itemsRef.current.map((it) =>
              it.key === targetKey && !it.uploadedId ? { ...it, bgStatus: "local" as const } : it,
            );
            itemsRef.current = resetList;
            setItems(resetList);
          }
          break;
        } finally {
          window.clearTimeout(timer);
          if (bgAbortRef.current === controller) bgAbortRef.current = null;
        }
      }
    } finally {
      bgRunningRef.current = false;
    }
  }, [enableBackgroundUpload, purpose]);

  useEffect(() => {
    // Trong React Strict Mode (khi phát triển), lần hủy giả lập đầu tiên sẽ thu hồi blobUrl khởi tạo từ useState;
    // tự động cấp lại blobUrl sống ngay khi remount để ảnh xem trước không bao giờ hiện biểu tượng gãy.
    if (typeof URL !== "undefined") {
      const needsRefresh = itemsRef.current.some(
        (it) => it.revokeOnCleanup && !it.previewUrl && Boolean(it.blob),
      );
      if (needsRefresh) {
        const refreshed = itemsRef.current.map((it) => {
          if (it.revokeOnCleanup && !it.previewUrl && it.blob) {
            return { ...it, previewUrl: URL.createObjectURL(it.blob) };
          }
          return it;
        });
        itemsRef.current = refreshed;
        setItems(refreshed);
      }
    }

    const abortBg = () => {
      bgAbortRef.current?.abort();
      bgAbortRef.current = null;
    };
    const onOnline = () => {
      bgFailedKeysRef.current.clear();
      void pumpBackgroundUpload();
    };
    window.addEventListener("online", onOnline);
    window.addEventListener(AUTH_LOGOUT_EVENT, abortBg);
    window.addEventListener(AUTH_EXPIRED_EVENT, abortBg);
    window.addEventListener(AUTH_SCOPE_CHANGED_EVENT, abortBg);
    void pumpBackgroundUpload();
    return () => {
      abortBg();
      window.removeEventListener("online", onOnline);
      window.removeEventListener(AUTH_LOGOUT_EVENT, abortBg);
      window.removeEventListener(AUTH_EXPIRED_EVENT, abortBg);
      window.removeEventListener(AUTH_SCOPE_CHANGED_EVENT, abortBg);
      const cleared = itemsRef.current.map((it) => {
        if (it.revokeOnCleanup && it.previewUrl) {
          URL.revokeObjectURL(it.previewUrl);
          return { ...it, previewUrl: null };
        }
        return it;
      });
      itemsRef.current = cleared;
    };
  }, [pumpBackgroundUpload]);

  const addFiles = useCallback(
    async (
      fileList: FileList | File[] | null | undefined,
      sourceMode: "in_app_camera" | "camera" | "upload" = "upload",
    ) => {
      if (!fileList) return;
      const incoming = Array.from(fileList);
      if (incoming.length === 0) return;

      const currentCount = itemsRef.current.length;
      if (currentCount >= maxFiles) {
        setError(`Đã đạt giới hạn tối đa ${maxFiles} tệp cho mục này.`);
        return;
      }

      const remainingSlots = maxFiles - currentCount;
      const batch = incoming.slice(0, remainingSlots);
      let lastProblem: string | null = null;

      if (incoming.length > remainingSlots) {
        lastProblem = `Chỉ thêm được tối đa ${maxFiles} tệp (đã lấy ${remainingSlots} tệp đầu tiên).`;
      }

      const totalBatch = batch.length;
      if (totalBatch > 1) {
        setCompressing({ done: 0, total: totalBatch });
      }

      const batchCapturedAtIso = new Date().toISOString();
      const batchCapturedPerfNow = typeof performance !== "undefined" ? performance.now() : undefined;

      try {
        // Nén tuần tự từng tệp một (tuyệt đối không Promise.all) để giữ đỉnh bộ nhớ RAM thấp nhất trên điện thoại cũ
        let processed = 0;
        for (const rawFile of batch) {
          const problem = validatePickedFile(rawFile, { allowVideo });
          if (problem) {
            lastProblem = `${rawFile.name}: ${problem}`;
            processed += 1;
            if (totalBatch > 1) setCompressing({ done: processed, total: totalBatch });
            continue;
          }

          if (isSupportedVideoFile(rawFile)) {
            const meta = await inspectVideoFile(rawFile);
            if (meta.error) {
              lastProblem = `${rawFile.name}: ${meta.error}`;
              processed += 1;
              if (totalBatch > 1) setCompressing({ done: processed, total: totalBatch });
              continue;
            }
            const sha256 = rawFile.size <= 20 * 1024 * 1024 ? await computeBlobSha256Hex(rawFile) : undefined;
            const nextItem: MultiMediaItem = {
              key: `vid-${rawFile.name}-${rawFile.size}-${rawFile.lastModified}-${Math.random().toString(36).slice(2, 7)}`,
              name: rawFile.name,
              isVideo: true,
              sizeBytes: rawFile.size,
              durationSec: meta.durationSec,
              posterDataUrl: meta.posterUrl,
              previewUrl: meta.posterUrl,
              revokeOnCleanup: false,
              file: rawFile,
              blob: rawFile,
              sha256,
              captureSource: sourceMode,
              capturedAtIso: batchCapturedAtIso,
              capturedPerfNow: batchCapturedPerfNow,
              bgStatus: "local",
            };
            if (itemsRef.current.length < maxFiles) {
              const nextList = [...itemsRef.current, nextItem].slice(0, maxFiles);
              itemsRef.current = nextList;
              setItems(nextList);
            }
          } else {
            const compressedFile = await compressImageLowRamSequential(rawFile);
            const sha256 = await computeBlobSha256Hex(compressedFile);
            const blobUrl = URL.createObjectURL(compressedFile);
            const nextItem: MultiMediaItem = {
              key: `img-${rawFile.name}-${rawFile.size}-${rawFile.lastModified}-${Math.random().toString(36).slice(2, 7)}`,
              name: rawFile.name,
              isVideo: false,
              sizeBytes: compressedFile.size,
              previewUrl: blobUrl,
              revokeOnCleanup: true,
              file: compressedFile,
              blob: compressedFile,
              precompressed: true,
              sha256,
              captureSource: sourceMode,
              capturedAtIso: batchCapturedAtIso,
              capturedPerfNow: batchCapturedPerfNow,
              bgStatus: "local",
            };
            if (itemsRef.current.length < maxFiles) {
              const nextList = [...itemsRef.current, nextItem].slice(0, maxFiles);
              itemsRef.current = nextList;
              setItems(nextList);
              void pumpBackgroundUpload();
            } else {
              URL.revokeObjectURL(blobUrl);
            }
          }

          processed += 1;
          if (totalBatch > 1) setCompressing({ done: processed, total: totalBatch });
        }
      } finally {
        setCompressing(null);
      }

      setError(lastProblem);
    },
    [allowVideo, maxFiles, pumpBackgroundUpload],
  );

  const removeKey = useCallback((key: string) => {
    const target = itemsRef.current.find((it) => it.key === key);
    if (target?.revokeOnCleanup && target.previewUrl) {
      URL.revokeObjectURL(target.previewUrl);
    }
    const nextList = itemsRef.current.filter((it) => it.key !== key);
    itemsRef.current = nextList;
    setItems(nextList);
    setError(null);
  }, []);

  const clearAll = useCallback(() => {
    for (const it of itemsRef.current) {
      if (it.revokeOnCleanup && it.previewUrl) {
        URL.revokeObjectURL(it.previewUrl);
      }
    }
    itemsRef.current = [];
    setItems([]);
    setError(null);
    setCompressing(null);
    setProgress(null);
  }, []);

  /**
   * Tải lên tuần tự trên máy yếu / mạng chậm (hoặc tối đa 2 luồng mạng khi ảnh đã nén sẵn trên máy mạnh),
   * không bao giờ giải mã đồng thời nhiều ảnh trên bộ nhớ.
   */
  const ensureUploadedAll = useCallback(async (): Promise<number[]> => {
    const snapshot = itemsRef.current;
    if (snapshot.length === 0) return [];

    const pendingIndices: number[] = [];
    snapshot.forEach((it, idx) => {
      if (!it.uploadedId && it.file) {
        pendingIndices.push(idx);
      }
    });

    if (pendingIndices.length === 0) {
      return snapshot.map((it) => it.uploadedId!).filter((id) => Number.isInteger(id) && id > 0);
    }

    const total = pendingIndices.length;
    let done = 0;
    let cursor = 0;
    setProgress({ done: 0, total });

    const uploadedByKey = new Map<string, { id: number; url: string }>();
    const allPrecompressed = pendingIndices.every((i) => snapshot[i]?.precompressed || snapshot[i]?.isVideo);
    const maxConcurrency = isLowEndDevice() || !allPrecompressed ? 1 : Math.min(2, pendingIndices.length);

    async function worker() {
      while (true) {
        const step = cursor;
        cursor += 1;
        if (step >= pendingIndices.length) return;
        const item = snapshot[pendingIndices[step]];
        if (!item?.file) continue;
        let res: { id: number; url: string };
        if (item.precompressed || item.isVideo) {
          const sha = item.sha256 ?? (await computeBlobSha256Hex(item.file));
          res = await api.upload(item.file, purpose, item.file.name, { sha256: sha });
        } else {
          const compressed = isSupportedImageFile(item.file)
            ? await compressImageLowRamSequential(item.file)
            : item.file;
          const sha = await computeBlobSha256Hex(compressed);
          res = await api.upload(compressed, purpose, compressed.name, { sha256: sha });
        }
        uploadedByKey.set(item.key, { id: res.id, url: res.url });
        done += 1;
        setProgress({ done, total });
      }
    }

    try {
      const workers = Array.from({ length: maxConcurrency }, () => worker());
      await Promise.all(workers);

      const merged = snapshot.map((it) => {
        const fresh = uploadedByKey.get(it.key);
        return fresh ? { ...it, uploadedId: fresh.id, uploadedUrl: fresh.url } : it;
      });
      itemsRef.current = merged;
      setItems(merged);
      setProgress(null);

      return merged.map((it) => it.uploadedId!).filter((id) => Number.isInteger(id) && id > 0);
    } catch (err) {
      // Giữ lại các tệp đã tải thành công để bấm gửi lại không phải tải lại từ đầu
      if (uploadedByKey.size > 0) {
        const partial = snapshot.map((it) => {
          const fresh = uploadedByKey.get(it.key);
          return fresh ? { ...it, uploadedId: fresh.id, uploadedUrl: fresh.url } : it;
        });
        itemsRef.current = partial;
        setItems(partial);
      }
      setProgress(null);
      throw err;
    }
  }, [purpose]);

  const primaryCaptureSource = useMemo<"in_app_camera" | "camera" | "upload">(() => {
    if (items.length === 0) return "camera";
    if (items.some((it) => it.captureSource === "upload")) return "upload";
    if (items.every((it) => it.captureSource === "in_app_camera")) return "in_app_camera";
    return "camera";
  }, [items]);

  const firstCapturedMeta = useMemo(() => {
    const first = items.find((it) => it.capturedAtIso || typeof it.capturedPerfNow === "number");
    return {
      capturedAtIso: first?.capturedAtIso ?? null,
      capturedPerfNow: first?.capturedPerfNow ?? null,
    };
  }, [items]);

  return {
    items,
    count: items.length,
    hasFiles: items.length > 0,
    maxFiles,
    allowVideo,
    primaryCaptureSource,
    firstCapturedMeta,
    error,
    compressing,
    progress,
    setUploadProgress: setProgress,
    setPickerError: setError,
    addFiles,
    removeKey,
    clearAll,
    ensureUploadedAll,
  };
}

export type MultiPhotoPicker = ReturnType<typeof useMultiPhotoPicker>;

/**
 * Khung chọn nhiều ảnh hiện trường (và video ngắn tùy chọn) dùng chung cho Cổng hộ dân và Quản trị.
 */
export function MultiPhotoField({
  id,
  label,
  picker,
  required = false,
  cameraOnly = false,
  liveCamera = false,
  description,
  cameraLabel = "Chụp ảnh",
  galleryLabel = "Chọn ảnh",
  videoLabel = "Quay video",
  farmerDiaryIcons = false,
  disabled = false,
}: {
  id: string;
  label: string;
  picker: MultiPhotoPicker;
  required?: boolean;
  /** Khi bật: ẩn nút chọn từ bộ sưu tập, chỉ cho phép chụp trực tiếp. */
  cameraOnly?: boolean;
  /** Mở khung chụp máy ảnh trực tiếp trên ứng dụng đồng thời vẫn hiển thị nút chọn từ bộ sưu tập thiết bị. */
  liveCamera?: boolean;
  description?: string;
  cameraLabel?: string;
  galleryLabel?: string;
  videoLabel?: string;
  /** Dành riêng cho màn hình ghi nhật ký nông hộ: giữ nguyên bộ icon đặc thù, không dùng `/folder.png`. */
  farmerDiaryIcons?: boolean;
  disabled?: boolean;
}) {
  const [removingItem, setRemovingItem] = useState<MultiMediaItem | null>(null);
  const [liveCameraOpen, setLiveCameraOpen] = useState(false);
  const canAddMore = picker.count < picker.maxFiles;
  const useLiveCameraModal = cameraOnly || liveCamera;
  const CameraGlyph = farmerDiaryIcons ? DiaryCameraIcon : Camera;
  const GalleryGlyph = farmerDiaryIcons ? FolderTransferIcon : FolderIcon;
  const VideoGlyph = farmerDiaryIcons ? VideoIcon : VideoOutlineIcon;
  const glyphSize = farmerDiaryIcons ? 30 : 28;

  return (
    <div className="pt-multi-media-field">
      <div className="pt-journal-photo-header">
        <label className="pt-journal-photo-label" htmlFor={`${id}-gallery`}>
          {label}
        </label>
        <span
          className={required && picker.count === 0 ? "pt-journal-photo-required" : "pt-photo-optional"}
          style={{ fontVariantNumeric: "tabular-nums" }}
        >
          {picker.count > 0
            ? `${picker.count}/${picker.maxFiles} tệp`
            : required
              ? "Bắt buộc *"
              : "Không bắt buộc"}
        </span>
      </div>

      {description && <p className="pt-multi-media-desc">{description}</p>}

      {picker.items.length > 0 && (
        <div className="pt-multi-media-grid">
          {picker.items.map((item, idx) => (
            <div key={item.key} className="pt-multi-media-card">
              <div className="pt-multi-media-thumb-box">
                {item.previewUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element -- ảnh xem trước cục bộ hoặc URL máy chủ
                  <img
                    src={item.previewUrl}
                    alt={item.name}
                    className="pt-multi-media-thumb"
                    loading="lazy"
                    decoding="async"
                  />
                ) : (
                  <div className="pt-multi-media-video-placeholder">
                    <strong>{item.isVideo ? "Video tại vườn" : "Ảnh đính kèm"}</strong>
                    {item.durationSec ? (
                      <span style={{ fontVariantNumeric: "tabular-nums" }}>{Math.round(item.durationSec)} giây</span>
                    ) : null}
                  </div>
                )}
                <span className="pt-multi-media-index" style={{ fontVariantNumeric: "tabular-nums" }}>
                  {item.isVideo
                    ? item.durationSec
                      ? `Video ${Math.round(item.durationSec)}s`
                      : "Video"
                    : `Ảnh ${String(idx + 1).padStart(2, "0")}`}
                </span>
              </div>

              <div className="pt-multi-media-foot">
                <span className="pt-multi-media-meta" style={{ fontVariantNumeric: "tabular-nums" }}>
                  {item.uploadedId
                    ? "Đã tải sẵn"
                    : item.bgStatus === "uploading"
                      ? "Đang gửi..."
                      : item.sizeBytes
                        ? `${formatBytesCompact(item.sizeBytes)}, lưu máy`
                        : "Lưu trong máy"}
                </span>
                <button
                  type="button"
                  className="pt-multi-media-remove"
                  onClick={() => setRemovingItem(item)}
                  disabled={disabled}
                  aria-label={`Xóa ${item.name}`}
                >
                  <TrashIcon size={12} aria-hidden="true" />
                  <span>Xóa</span>
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {canAddMore && (
        <div className="pt-multi-media-actions">
          {useLiveCameraModal ? (
            <button
              type="button"
              className={`pt-multi-media-btn is-primary ${disabled ? "is-disabled" : ""}`.trim()}
              disabled={disabled}
              onClick={() => setLiveCameraOpen(true)}
            >
              <span className="pt-multi-media-icon-circle" aria-hidden="true">
                <CameraGlyph size={glyphSize} aria-hidden="true" />
              </span>
              <span className="pt-multi-media-btn-label">{picker.count > 0 ? "Chụp thêm" : cameraLabel}</span>
            </button>
          ) : (
            <label className={`pt-multi-media-btn is-primary ${disabled ? "is-disabled" : ""}`.trim()} htmlFor={`${id}-camera`}>
              <input
                id={`${id}-camera`}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                capture="environment"
                disabled={disabled}
                onChange={(event) => {
                  void picker.addFiles(event.target.files, "camera");
                  event.target.value = "";
                }}
              />
              <span className="pt-multi-media-icon-circle" aria-hidden="true">
                <CameraGlyph size={glyphSize} aria-hidden="true" />
              </span>
              <span className="pt-multi-media-btn-label">{picker.count > 0 ? "Chụp thêm" : cameraLabel}</span>
            </label>
          )}

          {!cameraOnly && (
            <label className={`pt-multi-media-btn is-tinted ${disabled ? "is-disabled" : ""}`.trim()} htmlFor={`${id}-gallery`}>
              <input
                id={`${id}-gallery`}
                type="file"
                multiple
                accept="image/jpeg,image/png,image/webp"
                disabled={disabled}
                onChange={(event) => {
                  void picker.addFiles(event.target.files, "upload");
                  event.target.value = "";
                }}
              />
              <span className="pt-multi-media-icon-circle" aria-hidden="true">
                <GalleryGlyph size={glyphSize} aria-hidden="true" />
              </span>
              <span className="pt-multi-media-btn-label">{galleryLabel}</span>
            </label>
          )}

          {picker.allowVideo && (
            <label className={`pt-multi-media-btn is-gray ${disabled ? "is-disabled" : ""}`.trim()} htmlFor={`${id}-video`}>
              <input
                id={`${id}-video`}
                type="file"
                accept="video/mp4,video/webm,video/quicktime"
                capture="environment"
                disabled={disabled}
                onChange={(event) => {
                  const files = event.target.files;
                  // Nút mở thẳng máy quay ở chế độ video; máy tính không có máy quay sẽ mở hộp chọn tệp thay thế,
                  // nên chỉ coi là quay trực tiếp khi tệp vừa được tạo trong 5 phút gần nhất.
                  const first = files?.[0];
                  const recordedNow =
                    !!first && (first.lastModified <= 0 || Math.abs(Date.now() - first.lastModified) <= 5 * 60_000);
                  if (cameraOnly && first) {
                    const f = first;
                    if (f.lastModified > 0 && Math.abs(Date.now() - f.lastModified) > 5 * 60_000) {
                      picker.setPickerError(
                        "Chỉ nhận video vừa quay trực tiếp tại vườn, không nhận video cũ từ thư viện máy.",
                      );
                      event.target.value = "";
                      return;
                    }
                  }
                  void picker.addFiles(files, recordedNow ? "camera" : "upload");
                  event.target.value = "";
                }}
              />
              <span className="pt-multi-media-icon-circle" aria-hidden="true">
                <VideoGlyph size={glyphSize} aria-hidden="true" />
              </span>
              <span className="pt-multi-media-btn-label">{videoLabel}</span>
            </label>
          )}
        </div>
      )}

      {liveCameraOpen && useLiveCameraModal && (
        <FieldCameraCaptureModal
          remainingSlots={Math.max(0, picker.maxFiles - picker.count)}
          currentCount={picker.count}
          maxFiles={picker.maxFiles}
          capturedItems={picker.items.filter((it) => !it.isVideo)}
          onCaptureFile={async (file, source) => {
            await picker.addFiles([file], source);
          }}
          onRemoveItem={(key) => {
            picker.removeKey(key);
          }}
          onClose={() => setLiveCameraOpen(false)}
        />
      )}

      {picker.compressing && !picker.progress && (
        <div className="pt-multi-media-progress" role="status" style={{ fontVariantNumeric: "tabular-nums" }}>
          Đang xử lý ảnh {picker.compressing.done}/{picker.compressing.total}...
        </div>
      )}

      {picker.progress && (
        <div className="pt-multi-media-progress" role="status" style={{ fontVariantNumeric: "tabular-nums" }}>
          Đang gửi {picker.progress.done}/{picker.progress.total} tệp...
        </div>
      )}

      {picker.error ? (
        <p className="pt-form-error" role="alert">
          {picker.error}
        </p>
      ) : null}

      {removingItem && (
        <ConfirmDialog
          title="Xóa hình ảnh"
          message="Xóa hình này khỏi nhật ký?"
          confirmLabel="Xóa"
          danger
          onConfirm={() => {
            picker.removeKey(removingItem.key);
            setRemovingItem(null);
          }}
          onClose={() => setRemovingItem(null)}
        />
      )}
    </div>
  );
}
