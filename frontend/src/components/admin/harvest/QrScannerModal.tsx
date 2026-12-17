"use client";

import { ChangeEvent, FormEvent, useCallback, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import type { TraceData } from "@/app/trace/[code]/trace-types";
import {
  TRACE_BG_MIN_GAP_MS,
  TRACE_BG_POLL_INTERVAL_MS,
  buildStableTraceSignature,
  buildTracePrintFilename,
  resolveActiveTraceKind,
  resolveFallbackUnitSerial,
} from "@/app/trace/[code]/trace-dossier-helpers";
import { resolveInitialTraceKind } from "@/app/trace/[code]/trace-i18n";
import { ALLOWED_IMAGE_MIMES } from "@/components/portal/shared/media";
import { ContextualEmptyBox, EmptyStateArt } from "@/components/ui/EmptyStateArt";
import { IosLoadingRow, IosSpinner } from "@/components/ui/IosSpinner";
import { SkeletonCard, SkeletonStats } from "@/components/ui/Skeleton";
import { Modal } from "@/components/ui/Modal";
import {
  Camera,
  PdfIcon,
  QrCode,
  Search,
  UploadIcon,
  WritingIcon,
} from "@/components/ui/PublicIcon";
import { toast } from "@/components/ui/Toast";
import {
  DATA_MUTATED_EVENT,
  DATA_SYNC_CHANNEL,
  TRACE_MUTATED_STORAGE_KEY,
  TRACE_SYNC_CHANNEL,
  api,
  errorMessage,
} from "@/lib/api-client";
import { isSafeTraceCode, safeDecodeURIComponent } from "@/utils/url-safety";

const QrScannedDossierView = dynamic(() => import("./QrScannedDossierView"), {
  ssr: false,
});

interface BarcodeDetectorLike {
  detect: (source: ImageBitmapSource) => Promise<Array<{ rawValue?: string }>>;
}

type VideoWithFrameCallback = HTMLVideoElement & {
  requestVideoFrameCallback?: (cb: () => void) => number;
  cancelVideoFrameCallback?: (handle: number) => void;
};

/** Trích xuất token chống giả hoặc mã lô từ chuỗi nội dung QR (/t/<token>, /trace/<code> hoặc mã thuần). */
export function extractTraceTokenFromQrPayload(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || /^\.+$/.test(trimmed)) return null;

  const tokenMatch = /(?:^|\/)t\/([A-Za-z0-9_-]{4,80})(?:[/?#]|$)/.exec(trimmed);
  if (tokenMatch?.[1]) {
    const candidate = safeDecodeURIComponent(tokenMatch[1]).trim();
    return isSafeTraceCode(candidate) ? candidate : null;
  }

  const traceMatch = /(?:^|\/)trace\/([^/?#\s]+)(?:[/?#]|$)/.exec(trimmed);
  if (traceMatch?.[1]) {
    const candidate = safeDecodeURIComponent(traceMatch[1]).trim();
    return isSafeTraceCode(candidate) ? candidate : null;
  }

  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      const parts = parsed.pathname.split("/").filter(Boolean);
      const last = parts[parts.length - 1];
      if (!last) return null;
      const candidate = safeDecodeURIComponent(last).trim();
      return isSafeTraceCode(candidate) ? candidate : null;
    } catch {
      return null;
    }
  }

  const candidate = safeDecodeURIComponent(trimmed.slice(0, 80)).trim();
  return isSafeTraceCode(candidate) ? candidate : null;
}

async function generateDossierQrDataUrl(tokenOrCode: string, qrToken?: string | null): Promise<string> {
  const safeToken =
    qrToken && !/^\.+$/.test(qrToken) && isSafeTraceCode(qrToken) ? qrToken.trim() : null;
  const origin =
    typeof window !== "undefined" && window.location.origin
      ? window.location.origin
      : "https://krongbuk.puc.vn";
  const targetUrl = safeToken
    ? `${origin}/t/${encodeURIComponent(safeToken)}`
    : `${origin}/trace/${encodeURIComponent(tokenOrCode)}`;

  try {
    const mod = await import("qrcode");
    const QRCode = mod.default ?? mod;
    return await QRCode.toDataURL(targetUrl, {
      margin: 1,
      width: 320,
      color: {
        dark: "#000000",
        light: "#ffffff",
      },
      errorCorrectionLevel: "Q",
    });
  } catch {
    return "";
  }
}

export default function QrScannerModal({ onClose }: { onClose: () => void }) {
  const [mode, setMode] = useState<"camera" | "manual">("camera");
  const [manualInput, setManualInput] = useState("");
  const [cameraReady, setCameraReady] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [scannedToken, setScannedToken] = useState<string | null>(null);
  const [result, setResult] = useState<TraceData | null>(null);
  const [qrSrc, setQrSrc] = useState<string>("");
  const [exportingPdf, setExportingPdf] = useState(false);

  const dossierHostRef = useRef<HTMLDivElement | null>(null);
  const lastStableSigRef = useRef<string | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const scanTimerRef = useRef<number | null>(null);
  const busyLookupRef = useRef(false);

  // Tải nền sẵn phân hệ hiển thị tờ A4 ngay sau khi mở camera để quét xong hiển thị tức thì
  useEffect(() => {
    const idleId = window.setTimeout(() => {
      void import("./QrScannedDossierView");
    }, 180);
    return () => window.clearTimeout(idleId);
  }, []);

  const releaseCameraResources = useCallback(() => {
    if (scanTimerRef.current !== null) {
      window.clearInterval(scanTimerRef.current);
      scanTimerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  const stopCamera = useCallback(() => {
    releaseCameraResources();
    setCameraReady(false);
  }, [releaseCameraResources]);

  const fetchAuthenticatedTrace = useCallback(
    async (rawPayload: string) => {
      const token = extractTraceTokenFromQrPayload(rawPayload);
      if (!token) {
        setLookupError("Không đọc được mã hợp lệ từ nội dung vừa quét.");
        return;
      }
      if (busyLookupRef.current) return;
      busyLookupRef.current = true;
      stopCamera();
      setLoading(true);
      setLookupError(null);
      setScannedToken(token);

      try {
        const [, res] = await Promise.all([
          import("./QrScannedDossierView"),
          api.get<TraceData>(`/trace/${encodeURIComponent(token)}`),
        ]);
        const nextQrSrc = await generateDossierQrDataUrl(
          token,
          res.publicData?.lotIdentity?.qrToken ?? res.plotSignboard?.qrToken ?? null,
        );
        lastStableSigRef.current = buildStableTraceSignature(res);
        setQrSrc(nextQrSrc);
        setResult(res);
      } catch (err) {
        setResult(null);
        setQrSrc("");
        setLookupError(errorMessage(err, `Không tìm thấy hồ sơ truy xuất cho mã "${token}".`));
      } finally {
        setLoading(false);
        busyLookupRef.current = false;
      }
    },
    [stopCamera],
  );

  useEffect(() => {
    if (mode !== "camera" || result || loading) {
      releaseCameraResources();
      return;
    }
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      return;
    }

    let cancelled = false;
    let attachedVideoEl: VideoWithFrameCallback | null = null;
    let frameCallbackId: number | null = null;
    let rafRevealId: number | null = null;
    let jsQrDecodeFn: typeof import("jsqr").default | null = null;

    const commitCameraReady = () => {
      if (cancelled) return;
      const v = videoRef.current;
      if (v && v.videoWidth > 0 && v.videoHeight > 0) {
        setCameraError(null);
        setCameraReady(true);
      }
    };

    const scheduleFirstPaintedFrame = () => {
      if (cancelled) return;
      const v = videoRef.current as VideoWithFrameCallback | null;
      if (!v) return;
      if (typeof v.requestVideoFrameCallback === "function") {
        if (frameCallbackId !== null && typeof v.cancelVideoFrameCallback === "function") {
          v.cancelVideoFrameCallback(frameCallbackId);
        }
        frameCallbackId = v.requestVideoFrameCallback(() => {
          frameCallbackId = null;
          commitCameraReady();
        });
        return;
      }
      if (v.videoWidth > 0 && v.videoHeight > 0 && v.readyState >= 2) {
        if (rafRevealId !== null) window.cancelAnimationFrame(rafRevealId);
        rafRevealId = window.requestAnimationFrame(() => {
          rafRevealId = null;
          commitCameraReady();
        });
      }
    };

    let detector: BarcodeDetectorLike | null = null;
    if (typeof window !== "undefined" && "BarcodeDetector" in window) {
      try {
        const Ctor = (
          window as unknown as {
            BarcodeDetector: new (opts: { formats: string[] }) => BarcodeDetectorLike;
          }
        ).BarcodeDetector;
        detector = new Ctor({ formats: ["qr_code"] });
      } catch {
        detector = null;
      }
    }

    if (!detector) {
      void import("jsqr")
        .then((mod) => {
          jsQrDecodeFn = mod.default ?? mod;
        })
        .catch(() => { });
    }

    navigator.mediaDevices
      .getUserMedia({
        video: {
          facingMode: { ideal: "environment" },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
        audio: false,
      })
      .then(async (stream) => {
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        const video = videoRef.current as VideoWithFrameCallback | null;
        if (video) {
          video.playsInline = true;
          video.muted = true;
          video.setAttribute("playsinline", "true");
          video.setAttribute("webkit-playsinline", "true");
          video.addEventListener("playing", scheduleFirstPaintedFrame);
          video.addEventListener("timeupdate", commitCameraReady);
          video.addEventListener("resize", commitCameraReady);
          attachedVideoEl = video;
          video.srcObject = stream;
          scheduleFirstPaintedFrame();
          try {
            await video.play();
          } catch {
            // Một số trình duyệt mobile tự phát qua autoPlay + playsInline
          }
          scheduleFirstPaintedFrame();
        }
        setCameraError(null);

        scanTimerRef.current = window.setInterval(async () => {
          if (cancelled || busyLookupRef.current) return;
          const v = videoRef.current;
          const c = canvasRef.current;
          if (!v || !c || v.readyState < 2 || v.videoWidth === 0 || v.videoHeight === 0) return;

          if (detector) {
            try {
              const codes = await detector.detect(v);
              const firstVal = codes[0]?.rawValue?.trim();
              if (firstVal) {
                void fetchAuthenticatedTrace(firstVal);
                return;
              }
            } catch {
              // Chuyển sang giải mã bằng jsQR trên canvas
            }
          }

          if (!jsQrDecodeFn) {
            try {
              const mod = await import("jsqr");
              jsQrDecodeFn = mod.default ?? mod;
            } catch {
              return;
            }
          }

          const targetW = Math.min(640, v.videoWidth);
          const scale = targetW / v.videoWidth;
          const targetH = Math.max(1, Math.round(v.videoHeight * scale));
          c.width = targetW;
          c.height = targetH;
          const ctx = c.getContext("2d", { willReadFrequently: true });
          if (!ctx) return;
          ctx.drawImage(v, 0, 0, targetW, targetH);
          const imageData = ctx.getImageData(0, 0, targetW, targetH);
          const decoded = jsQrDecodeFn(imageData.data, imageData.width, imageData.height, {
            inversionAttempts: "dontInvert",
          });
          if (decoded?.data?.trim()) {
            void fetchAuthenticatedTrace(decoded.data);
          }
        }, 200);
      })
      .catch(() => {
        if (!cancelled) {
          setCameraError(
            "Chưa có quyền truy cập máy ảnh. Hãy cấp quyền trên trình duyệt hoặc chọn ảnh chụp mã QR.",
          );
        }
      });

    return () => {
      cancelled = true;
      if (rafRevealId !== null) {
        window.cancelAnimationFrame(rafRevealId);
      }
      if (attachedVideoEl) {
        if (
          frameCallbackId !== null &&
          typeof attachedVideoEl.cancelVideoFrameCallback === "function"
        ) {
          attachedVideoEl.cancelVideoFrameCallback(frameCallbackId);
        }
        attachedVideoEl.removeEventListener("playing", scheduleFirstPaintedFrame);
        attachedVideoEl.removeEventListener("timeupdate", commitCameraReady);
        attachedVideoEl.removeEventListener("resize", commitCameraReady);
      }
      releaseCameraResources();
    };
  }, [mode, result, loading, releaseCameraResources, fetchAuthenticatedTrace]);

  const handleImageFile = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    if (!ALLOWED_IMAGE_MIMES.has(file.type)) {
      setLookupError("Chỉ hỗ trợ ảnh chụp mã QR định dạng JPG, PNG hoặc WEBP.");
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      setLookupError("Ảnh chụp mã QR không được vượt quá 15 MB.");
      return;
    }

    setLookupError(null);
    const objectUrl = URL.createObjectURL(file);
    const img = new window.Image();
    img.onload = () => {
      void (async () => {
        try {
          if (typeof window !== "undefined" && "BarcodeDetector" in window) {
            try {
              const Ctor = (
                window as unknown as {
                  BarcodeDetector: new (opts: { formats: string[] }) => BarcodeDetectorLike;
                }
              ).BarcodeDetector;
              const detector = new Ctor({ formats: ["qr_code"] });
              const detected = await detector.detect(img);
              const nativeVal = detected[0]?.rawValue?.trim();
              if (nativeVal) {
                void fetchAuthenticatedTrace(nativeVal);
                return;
              }
            } catch {
              // Dự phòng sang jsQR đa tỷ lệ bên dưới
            }
          }

          const mod = await import("jsqr");
          const jsQR = mod.default ?? mod;
          const canvas = canvasRef.current ?? document.createElement("canvas");
          const ctx = canvas.getContext("2d", { willReadFrequently: true });
          if (!ctx) {
            setLookupError("Không khởi tạo được bộ đọc ảnh QR.");
            return;
          }

          for (const maxDim of [1600, 1000, 640]) {
            const ratio = Math.min(1, maxDim / Math.max(img.width, img.height, 1));
            const w = Math.max(1, Math.round(img.width * ratio));
            const h = Math.max(1, Math.round(img.height * ratio));
            canvas.width = w;
            canvas.height = h;
            ctx.drawImage(img, 0, 0, w, h);
            const imageData = ctx.getImageData(0, 0, w, h);
            const decoded = jsQR(imageData.data, w, h, { inversionAttempts: "attemptBoth" });
            if (decoded?.data?.trim()) {
              void fetchAuthenticatedTrace(decoded.data);
              return;
            }
          }

          setLookupError(
            "Không tìm thấy mã QR rõ nét trong bức ảnh đã chọn. Vui lòng chọn ảnh rõ hơn hoặc nhập mã trực tiếp.",
          );
        } finally {
          URL.revokeObjectURL(objectUrl);
        }
      })();
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      setLookupError("Không đọc được tệp hình ảnh đã chọn.");
    };
    img.src = objectUrl;
  };

  const handleManualSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!manualInput.trim()) {
      setLookupError("Vui lòng dán đường dẫn QR hoặc nhập mã lô hàng.");
      return;
    }
    void fetchAuthenticatedTrace(manualInput);
  };

  const handleResetScan = () => {
    lastStableSigRef.current = null;
    setResult(null);
    setQrSrc("");
    setLookupError(null);
    setCameraError(null);
    setCameraReady(false);
    setScannedToken(null);
  };

  const hasScannedResult = result !== null;

  // Đồng bộ thời gian thực cho hồ sơ đang mở trong màn hình Quét mã QR
  useEffect(() => {
    if (!scannedToken || !hasScannedResult || loading) return;
    let disposed = false;
    let inflight = false;
    let pendingRefresh = false;
    let lastAt = 0;
    let sseReconnectTimer: number | null = null;
    let es: EventSource | null = null;

    const refreshLiveDossier = async (forceTimestamp = false, bypassGap = false) => {
      if (disposed || typeof window === "undefined") return;
      if (document.visibilityState === "hidden") {
        pendingRefresh = true;
        return;
      }
      if (inflight) {
        pendingRefresh = true;
        return;
      }
      const now = Date.now();
      if (!bypassGap && !pendingRefresh && now - lastAt < TRACE_BG_MIN_GAP_MS) {
        return;
      }
      inflight = true;
      pendingRefresh = false;
      lastAt = now;
      try {
        const fresh = await api.get<TraceData>(
          `/trace/${encodeURIComponent(scannedToken)}?bg=1&_rt=${now}`,
        );
        if (disposed || !fresh) return;
        const nextSig = buildStableTraceSignature(fresh);
        if (forceTimestamp || lastStableSigRef.current !== nextSig) {
          lastStableSigRef.current = nextSig;
          setResult(fresh);
        }
      } catch {
        // Bỏ qua lỗi mạng tạm thời khi làm mới ngầm
      } finally {
        inflight = false;
        if (!disposed && pendingRefresh && document.visibilityState === "visible") {
          pendingRefresh = false;
          void refreshLiveDossier(true, true);
        }
      }
    };

    const connectSse = () => {
      if (disposed || typeof window === "undefined" || !("EventSource" in window)) return;
      if (es && es.readyState !== EventSource.CLOSED) return;
      try {
        es?.close();
      } catch {
        // ignore
      }
      try {
        const stream = new EventSource("/api/public/trace-stream");
        stream.onmessage = () => {
          void refreshLiveDossier(true, true);
        };
        stream.onerror = () => {
          if (disposed) return;
          if (stream.readyState === EventSource.CLOSED) {
            es = null;
            if (sseReconnectTimer === null) {
              sseReconnectTimer = window.setTimeout(() => {
                sseReconnectTimer = null;
                connectSse();
              }, 1_500);
            }
          }
        };
        es = stream;
      } catch {
        es = null;
      }
    };

    connectSse();

    let traceBc: BroadcastChannel | null = null;
    let dataBc: BroadcastChannel | null = null;
    if (typeof window !== "undefined" && "BroadcastChannel" in window) {
      try {
        traceBc = new BroadcastChannel(TRACE_SYNC_CHANNEL);
        traceBc.onmessage = () => void refreshLiveDossier(true, true);
      } catch {
        traceBc = null;
      }
      try {
        dataBc = new BroadcastChannel(DATA_SYNC_CHANNEL);
        dataBc.onmessage = () => void refreshLiveDossier(true, true);
      } catch {
        dataBc = null;
      }
    }

    const onMutated = () => void refreshLiveDossier(true, true);
    const onStorage = (e: StorageEvent) => {
      if (e.key === TRACE_MUTATED_STORAGE_KEY) {
        void refreshLiveDossier(true, true);
      }
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") {
        connectSse();
        void refreshLiveDossier(true, true);
      }
    };

    window.addEventListener(DATA_MUTATED_EVENT, onMutated);
    window.addEventListener("storage", onStorage);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    window.addEventListener("online", onVisible);

    const pollTimer = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        connectSse();
        void refreshLiveDossier(false);
      }
    }, TRACE_BG_POLL_INTERVAL_MS);

    return () => {
      disposed = true;
      if (sseReconnectTimer !== null) window.clearTimeout(sseReconnectTimer);
      es?.close();
      traceBc?.close();
      dataBc?.close();
      window.clearInterval(pollTimer);
      window.removeEventListener(DATA_MUTATED_EVENT, onMutated);
      window.removeEventListener("storage", onStorage);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
      window.removeEventListener("online", onVisible);
    };
  }, [scannedToken, hasScannedResult, loading]);

  const handleExportScannedPdf = async () => {
    if (!result?.publicData || exportingPdf) return;
    setExportingPdf(true);
    try {
      let activeData = result;
      if (scannedToken) {
        try {
          const fresh = await api.get<TraceData>(
            `/trace/${encodeURIComponent(scannedToken)}?bg=1&_rt=${Date.now()}`,
          );
          if (fresh?.publicData) {
            lastStableSigRef.current = buildStableTraceSignature(fresh);
            setResult(fresh);
            activeData = fresh;
            await new Promise<void>((resolve) =>
              window.requestAnimationFrame(() => window.requestAnimationFrame(() => resolve())),
            );
          }
        } catch {
          // Tiếp tục xuất từ dữ liệu đang mở nếu mạng tạm thời gián đoạn
        }
      }
      const effectiveCode = scannedToken || activeData.publicData?.lotIdentity.scannedCode || "";
      const activeKind = resolveActiveTraceKind(
        activeData,
        activeData.publicData,
        resolveInitialTraceKind(effectiveCode),
        effectiveCode,
      );
      const fileName = buildTracePrintFilename({
        activeKind,
        code: effectiveCode,
        data: activeData,
        pub: activeData.publicData,
        fallbackUnitSerial: resolveFallbackUnitSerial(activeData, activeData.publicData),
      });
      const pdfMod = await import("@/app/trace/[code]/trace-pdf-export");
      const res = await pdfMod.exportTraceDossierToA4Pdf(fileName, "vi", dossierHostRef.current);
      if (res.status === "needs_user_tap") {
        await pdfMod.savePreparedTracePdfBlob(res.blob, res.fileName);
        toast.success("Đã xuất tệp PDF khổ A4");
      } else if (res.status === "downloaded" || res.status === "shared") {
        toast.success("Đã xuất tệp PDF khổ A4");
      } else {
        toast.error("Không thể kết xuất tệp PDF lúc này");
      }
    } catch {
      toast.error("Không thể kết xuất tệp PDF lúc này");
    } finally {
      setExportingPdf(false);
    }
  };

  const effectiveCameraError =
    cameraError ??
    (typeof navigator !== "undefined" && !navigator.mediaDevices?.getUserMedia
      ? "Trình duyệt hoặc kết nối hiện tại không hỗ trợ mở camera trực tiếp. Bạn có thể chọn ảnh chụp mã QR hoặc nhập mã thủ công."
      : null);

  const isCameraStageActive = !result && mode === "camera" && !effectiveCameraError && !loading;

  return (
    <>
      <canvas ref={canvasRef} style={{ display: "none" }} />
      <input
        ref={fileInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        style={{ display: "none" }}
        onChange={handleImageFile}
      />

      <Modal
        title="Quét mã QR"
        className={`qr-scanner-modal ${result ? "has-dossier-result" : isCameraStageActive ? "is-camera-stage" : ""
          }`.trim()}
        onClose={() => {
          stopCamera();
          onClose();
        }}
        width={result ? 868 : 680}
        footer={
          <>
            {result && (
              <>
                <button
                  type="button"
                  className="btn btn-outline"
                  disabled={exportingPdf}
                  onClick={() => void handleExportScannedPdf()}
                >
                  <PdfIcon size={15} aria-hidden="true" />
                  <span>{exportingPdf ? "Đang xuất PDF…" : "Xuất PDF"}</span>
                </button>
                <button type="button" className="btn btn-outline" onClick={handleResetScan}>
                  <QrCode size={15} aria-hidden="true" />
                  <span>Quét tiếp</span>
                </button>
              </>
            )}
            <button
              type="button"
              className="btn btn-outline"
              onClick={() => {
                stopCamera();
                onClose();
              }}
            >
              Đóng
            </button>
          </>
        }
      >
        {!result && (
          <>
            {mode === "camera" ? (
              effectiveCameraError ? (
                <div className="qr-scanner-fallback">
                  <div
                    style={{
                      padding: "22px 20px 24px",
                      textAlign: "center",
                      color: "#334155",
                      width: "100%",
                      maxWidth: 380,
                      margin: "0 auto",
                      display: "flex",
                      flexDirection: "column",
                      alignItems: "center",
                    }}
                  >
                    <EmptyStateArt variant="qrCamera" compact />
                    <div style={{ fontSize: 13.5, lineHeight: 1.55, margin: "6px 0 16px" }}>
                      {effectiveCameraError}
                    </div>
                    <div
                      style={{
                        display: "grid",
                        gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
                        gap: 8,
                        width: "100%",
                      }}
                    >
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        style={{ width: "100%", minHeight: 40, justifyContent: "center", padding: "0 12px" }}
                        onClick={() => fileInputRef.current?.click()}
                      >
                        <UploadIcon size={14} aria-hidden="true" />
                        <span>Tải ảnh QR</span>
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-outline"
                        style={{
                          width: "100%",
                          minHeight: 40,
                          justifyContent: "center",
                          padding: "0 12px",
                          background: "#ffffff",
                        }}
                        onClick={() => setMode("manual")}
                      >
                        <WritingIcon size={14} aria-hidden="true" />
                        <span>Nhập mã</span>
                      </button>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="qr-scanner-stage">
                  <video
                    ref={videoRef}
                    playsInline
                    muted
                    autoPlay
                    disablePictureInPicture
                    controls={false}
                    className={`qr-scanner-video ${cameraReady ? "is-ready" : ""}`}
                  />
                  {!cameraReady ? (
                    <div className="qr-scanner-boot">
                      <IosSpinner size={24} color="#ffffff" />
                      <span>Đang mở máy ảnh…</span>
                    </div>
                  ) : (
                    <>
                      <div aria-hidden="true" className="qr-scanner-reticle" />
                      <div className="qr-scanner-caption">
                        Đưa mã QR vào khung
                      </div>
                    </>
                  )}
                </div>
              )
            ) : (
              <form
                autoComplete="off"
                onSubmit={handleManualSubmit}
                style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) auto", gap: 8, alignItems: "stretch" }}
              >
                <input
                  type="text"
                  autoComplete="off"
                  spellCheck={false}
                  className="filter-input"
                  style={{ width: "100%", minWidth: 0, minHeight: 42 }}
                  placeholder="Nhập mã lô hoặc dán liên kết QR…"
                  value={manualInput}
                  onChange={(e) => setManualInput(e.target.value)}
                />
                <button
                  type="submit"
                  className="btn btn-primary"
                  style={{ minHeight: 42, padding: "0 18px", whiteSpace: "nowrap" }}
                  disabled={loading}
                >
                  <Search size={15} aria-hidden="true" />
                  <span>{loading ? "Đang tra…" : "Tra cứu"}</span>
                </button>
              </form>
            )}

            <div className="qr-scanner-controls">
              <button
                type="button"
                className={`btn btn-sm btn-filter-toggle ${mode === "camera" ? "is-active" : ""}`}
                aria-pressed={mode === "camera"}
                style={{ width: "100%", minHeight: 42, justifyContent: "center", padding: "0 8px", whiteSpace: "nowrap" }}
                onClick={() => {
                  setLookupError(null);
                  setCameraError(null);
                  setCameraReady(false);
                  setMode("camera");
                }}
              >
                <Camera size={15} aria-hidden="true" />
                <span>Máy ảnh</span>
              </button>
              <button
                type="button"
                className={`btn btn-sm btn-filter-toggle ${mode === "manual" ? "is-active" : ""}`}
                aria-pressed={mode === "manual"}
                style={{ width: "100%", minHeight: 42, justifyContent: "center", padding: "0 8px", whiteSpace: "nowrap" }}
                onClick={() => {
                  stopCamera();
                  setLookupError(null);
                  setMode("manual");
                }}
              >
                <WritingIcon size={15} aria-hidden="true" />
                <span>Nhập mã</span>
              </button>
              <button
                type="button"
                className="btn btn-sm btn-filter-toggle"
                style={{ width: "100%", minHeight: 42, justifyContent: "center", padding: "0 8px", whiteSpace: "nowrap" }}
                onClick={() => fileInputRef.current?.click()}
              >
                <UploadIcon size={15} aria-hidden="true" />
                <span>Tải ảnh QR</span>
              </button>
            </div>
          </>
        )}

        {loading && (
          <div className="qr-scanner-feedback" style={{ padding: "14px 18px", display: "grid", gap: 12 }}>
            <div style={{ textAlign: "center" }}>
              <IosLoadingRow
                size={20}
                label={
                  <>
                    Đang tải hồ sơ truy xuất cho mã <strong>{scannedToken}</strong>…
                  </>
                }
              />
            </div>
            <SkeletonStats count={2} showSpinner={false} />
            <SkeletonCard avatar lines={3} />
          </div>
        )}

        {lookupError && !loading && (
          <div className="qr-scanner-feedback">
            <ContextualEmptyBox variant="qrNotFound" compact>
              <span role="alert" style={{ color: "#b91c1c", fontWeight: 500 }}>
                {lookupError}
              </span>
            </ContextualEmptyBox>
          </div>
        )}

        {result && (
          <div ref={dossierHostRef}>
            <QrScannedDossierView
              result={result}
              scannedToken={scannedToken}
              qrSrc={qrSrc}
            />
          </div>
        )}
      </Modal>
    </>
  );
}
