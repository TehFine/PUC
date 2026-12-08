"use client";

import { useEffect, useRef, useState } from "react";
import { useParams, usePathname, useRouter } from "next/navigation";
import { useAuth } from "@/components/auth/AuthProvider";
import { SkeletonCards } from "@/components/ui/Skeleton";
import { toast } from "@/components/ui/Toast";
import {
  AUTH_EXPIRED_EVENT,
  AUTH_LOGOUT_EVENT,
  DATA_MUTATED_EVENT,
  DATA_SYNC_CHANNEL,
  TRACE_MUTATED_STORAGE_KEY,
  TRACE_SYNC_CHANNEL,
  refreshSession,
  syncServerClockFromHeader,
} from "@/lib/api-client";
import {
  PUC_URL_SYNC_EVENT,
  pushUrlNavigation,
  replaceUrlPreservingState,
} from "@/lib/back-navigation";
import { reportRequestTime } from "@/lib/network";
import { isSafeTraceCode, safeDecodeURIComponent } from "@/utils/url-safety";
import { buildPreparedDossierSheetModel } from "./components/TraceSignboardSheet";
import {
  TraceBlockedErrorCard,
  TraceExternalToolsSection,
  TraceLangSwitchBar,
  TraceLookupErrorCard,
  TraceOverlayModals,
  TraceStatusAndTierBanners,
  TraceTopbar,
} from "./components/TraceToolbarModals";
import {
  PaginatedA4Dossier,
  setDossierPrintMode,
  useDossierPrintMode,
} from "./PaginatedA4Dossier";
import {
  AUDIT_PASS_SESSION_KEY,
  TRACE_BG_MIN_GAP_MS,
  TRACE_BG_POLL_INTERVAL_MS,
  buildStableTraceSignature,
  buildTraceDocumentTitle,
  buildTracePrintFilename,
  readInitialAuditPass,
  readInitialViewParam,
  resolveActiveTraceKind,
  resolveFallbackUnitSerial,
  resolveSearchNavigationHref,
  scrubAuditPassFromBrowserUrl,
  toGisModalTarget,
} from "./trace-dossier-helpers";
import {
  TRACE_UI_COPY,
  detectInitialTraceLang,
  getTraceLoadingLabel,
  persistTraceLang,
  rememberTraceKindHint,
  resolveInitialTraceKind,
  type TraceLang,
  type TraceTargetKind,
} from "./trace-i18n";
import type {
  ErrorKind,
  GisModalPlotTarget,
  TraceAuthorityHousehold,
  TraceAuthorityPlot,
  TraceData,
  TracePreviewMediaState,
  ViewerTier,
} from "./trace-types";
import "./trace.css";

export type * from "./trace-types";

function hasLikelyActiveAuthOnBrowser(): boolean {
  if (typeof window === "undefined") return false;
  try {
    if (/(?:^|;\s*)htx_csrf=/.test(document.cookie || "")) return true;
    if (window.localStorage.getItem("puc:has-auth-session-hint:v1") === "1") return true;
  } catch {
    // Bỏ qua nếu trình duyệt chặn cookie hoặc localStorage
  }
  return false;
}

async function fetchTraceEndpointWithRefresh(params: {
  encodedCode: string;
  querySuffix: string;
  preferAuth: boolean;
  headers?: HeadersInit;
  signal: AbortSignal;
}): Promise<Response> {
  const { encodedCode, querySuffix, preferAuth, headers, signal } = params;
  if (!preferAuth) {
    const pubRes = await fetch(`/api/public/trace/${encodedCode}${querySuffix}`, {
      credentials: "include",
      headers,
      cache: "no-store",
      signal,
    });
    syncServerClockFromHeader(pubRes.headers.get("date"));
    return pubRes;
  }

  const authUrl = `/api/trace/${encodedCode}${querySuffix}`;
  let res = await fetch(authUrl, {
    credentials: "include",
    headers,
    cache: "no-store",
    signal,
  });
  syncServerClockFromHeader(res.headers.get("date"));

  if (res.status === 401 && !signal.aborted) {
    const refreshed = await refreshSession();
    if (refreshed && !signal.aborted) {
      res = await fetch(authUrl, {
        credentials: "include",
        headers,
        cache: "no-store",
        signal,
      });
      syncServerClockFromHeader(res.headers.get("date"));
    }
  }

  if (res.status === 401 && !signal.aborted) {
    const fallbackRes = await fetch(`/api/public/trace/${encodedCode}${querySuffix}`, {
      credentials: "include",
      headers,
      cache: "no-store",
      signal,
    });
    syncServerClockFromHeader(fallbackRes.headers.get("date"));
    return fallbackRes;
  }

  return res;
}

export default function TraceView() {
  const params = useParams();
  const rawRouteParam =
    typeof params.token === "string"
      ? params.token
      : typeof params.code === "string"
        ? params.code
        : "";
  const decodedRouteParam = rawRouteParam ? safeDecodeURIComponent(rawRouteParam).trim() : "";
  const code =
    decodedRouteParam && !/^\.+$/.test(decodedRouteParam) && isSafeTraceCode(decodedRouteParam)
      ? decodedRouteParam
      : "";

  const router = useRouter();
  const pathname = usePathname();
  const { status: authStatus, session, logout } = useAuth();
  const [lang, setLang] = useState<TraceLang>("vi");
  const [hintedKind, setHintedKind] = useState<TraceTargetKind | null>(null);
  const [data, setData] = useState<TraceData | null>(null);
  const [selectedView, setSelectedView] = useState<ViewerTier | null>(() => readInitialViewParam());
  const [auditPass, setAuditPass] = useState<string | null>(() => readInitialAuditPass());
  const [suppressTempGrant, setSuppressTempGrant] = useState(false);
  const [loading, setLoading] = useState(() => Boolean(code));
  const [switchingTier, setSwitchingTier] = useState(false);
  const [errorKind, setErrorKind] = useState<ErrorKind | null>(() => (code ? null : "invalid"));
  const [blockedUntilMs, setBlockedUntilMs] = useState<number | null>(null);
  const [nowTickMs, setNowTickMs] = useState<number>(() => Date.now());
  const [reloadNonce, setReloadNonce] = useState(0);
  const [searchCode, setSearchCode] = useState(code);
  const [copied, setCopied] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [pendingPdfSave, setPendingPdfSave] = useState<{
    blob: Blob;
    fileName: string;
  } | null>(null);
  const savePdfFnRef = useRef<
    ((pdfBlob: Blob, rawFileName: string) => Promise<"downloaded" | "shared">) | null
  >(null);
  const refreshBeforeExportRef = useRef<(() => Promise<boolean>) | null>(null);
  const [qrSrc, setQrSrc] = useState<string>("");
  const [gisModalPlot, setGisModalPlot] = useState<GisModalPlotTarget | null>(null);

  // Tự động chọn ngôn ngữ theo trình duyệt người quét ngay sau khi mount và ẩn auditPass khỏi URL
  useEffect(() => {
    const syncFromUrl = () => {
      const detectedLang = detectInitialTraceLang();
      setLang((prev) => (prev === detectedLang ? prev : detectedLang));
      const nextKindHint = resolveInitialTraceKind(code);
      setHintedKind((prev) => (prev === nextKindHint ? prev : nextKindHint));
      const pass = readInitialAuditPass();
      setAuditPass((prev) => (prev === pass ? prev : pass));
      const nextView = readInitialViewParam();
      setSelectedView((prev) => (prev === nextView ? prev : nextView));
      scrubAuditPassFromBrowserUrl();
    };
    const rafId = window.requestAnimationFrame(syncFromUrl);
    scrubAuditPassFromBrowserUrl();

    const onAuthEnded = () => {
      try {
        window.sessionStorage.removeItem(AUDIT_PASS_SESSION_KEY);
        window.sessionStorage.removeItem("puc_trace_access_req_v1");
      } catch {
        // Bỏ qua nếu trình duyệt chặn sessionStorage
      }
      setAuditPass(null);
      setSelectedView(null);
      setGisModalPlot(null);
    };

    window.addEventListener(PUC_URL_SYNC_EVENT, syncFromUrl);
    window.addEventListener("hashchange", syncFromUrl);
    window.addEventListener(AUTH_LOGOUT_EVENT, onAuthEnded);
    window.addEventListener(AUTH_EXPIRED_EVENT, onAuthEnded);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener(PUC_URL_SYNC_EVENT, syncFromUrl);
      window.removeEventListener("hashchange", syncFromUrl);
      window.removeEventListener(AUTH_LOGOUT_EVENT, onAuthEnded);
      window.removeEventListener(AUTH_EXPIRED_EVENT, onAuthEnded);
    };
  }, [pathname, code]);

  const handleChangeLang = (nextLang: TraceLang) => {
    setLang(nextLang);
    persistTraceLang(nextLang);
  };

  const handleDeviceBlocked = (retryAfterSeconds: number, blockedUntil?: string | null) => {
    const parsedUntil = blockedUntil ? new Date(blockedUntil).getTime() : Number.NaN;
    const targetMs = !Number.isNaN(parsedUntil)
      ? parsedUntil
      : Date.now() + Math.max(1, retryAfterSeconds) * 1000;
    setNowTickMs(Date.now());
    setBlockedUntilMs(targetMs);
    setData(null);
    setErrorKind("blocked");
  };

  useEffect(() => {
    if (blockedUntilMs === null) return;
    const timer = window.setInterval(() => {
      const current = Date.now();
      setNowTickMs(current);
      if (current >= blockedUntilMs) {
        window.clearInterval(timer);
        setBlockedUntilMs(null);
        setErrorKind(null);
        if (code) {
          setLoading(true);
          setReloadNonce((n) => n + 1);
        }
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [blockedUntilMs, code]);

  const handleGrantActivated = (
    passToken: string,
    grantedTier: "enterprise" | "authority",
  ) => {
    try {
      window.sessionStorage.setItem(AUDIT_PASS_SESSION_KEY, passToken);
    } catch {
      // Bỏ qua lỗi lưu sessionStorage
    }
    setSwitchingTier(true);
    setSuppressTempGrant(false);
    setAuditPass(passToken);
    setSelectedView(grantedTier);
    toast.success(
      lang === "en"
        ? "Extended dossier unlocked"
        : lang === "zh"
          ? "已开启详细档案权限"
          : "Đã mở quyền xem hồ sơ chi tiết",
    );
  };

  const handleClearAuditPass = () => {
    try {
      window.sessionStorage.removeItem(AUDIT_PASS_SESSION_KEY);
      window.sessionStorage.removeItem("puc_trace_access_req_v1");
      if (typeof window !== "undefined") {
        const nextUrl = new URL(window.location.href);
        if (nextUrl.searchParams.has("auditPass") || nextUrl.searchParams.has("view")) {
          nextUrl.searchParams.delete("auditPass");
          nextUrl.searchParams.delete("view");
          replaceUrlPreservingState(nextUrl.pathname + nextUrl.search + nextUrl.hash);
        }
      }
    } catch {
      // Bỏ qua lỗi xóa sessionStorage
    }
    setSwitchingTier(true);
    setSuppressTempGrant(true);
    setAuditPass(null);
    setSelectedView(null);
    toast.exit(
      lang === "en"
        ? "Audit pass cleared"
        : lang === "zh"
          ? "已退出核验卡模式"
          : "Đã thoát chế độ thẻ thẩm định",
    );
  };

  const [prevCode, setPrevCode] = useState(code);
  const [showZoneMap, setShowZoneMap] = useState(false);
  const [tracePreviewMedia, setTracePreviewMedia] = useState<TracePreviewMediaState | null>(null);
  if (prevCode !== code) {
    setPrevCode(code);
    setHintedKind(null);
    setShowZoneMap(false);
    setSelectedView(readInitialViewParam());
    setSuppressTempGrant(false);
    setData(null);
    setQrSrc("");
    setLoading(Boolean(code));
    setErrorKind(code ? null : "invalid");
    setSearchCode(code);
    setGisModalPlot(null);
  }

  const rawQrToken =
    data?.publicData?.lotIdentity?.qrToken || data?.plotSignboard?.qrToken || null;
  const resolvedQrToken =
    rawQrToken && !/^\.+$/.test(rawQrToken) && isSafeTraceCode(rawQrToken) ? rawQrToken : null;

  // Sinh mã QR đường dẫn token ngẫu nhiên chống giả /t/{token} với độ tương phản tuyệt đối và sửa lỗi mức Q
  useEffect(() => {
    if (!code) return;
    let active = true;
    const origin =
      typeof window !== "undefined" && window.location.origin
        ? window.location.origin
        : "https://krongbuk.puc.vn";
    const targetUrl = resolvedQrToken
      ? `${origin}/t/${encodeURIComponent(resolvedQrToken)}`
      : `${origin}/trace/${encodeURIComponent(code)}`;

    void import("qrcode")
      .then((mod) =>
        mod.default.toDataURL(targetUrl, {
          margin: 1,
          width: 320,
          color: {
            dark: "#000000",
            light: "#ffffff",
          },
          errorCorrectionLevel: "Q",
        }),
      )
      .then((url) => {
        if (active) setQrSrc(url);
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, [code, resolvedQrToken]);

  const isAuthenticated = authStatus === "authenticated";
  const authUserId = session?.user?.id ?? null;
  const authUserIdRef = useRef<number | null>(authUserId);
  const retryingAuthKeyRef = useRef<string | null>(null);
  const preferAuthenticatedEndpoint =
    isAuthenticated || (authStatus === "loading" && hasLikelyActiveAuthOnBrowser());
  const isAuthenticatedRef = useRef<boolean>(preferAuthenticatedEndpoint);
  const lastStableSigRef = useRef<string | null>(null);

  const [prevAuthUserId, setPrevAuthUserId] = useState<number | null>(authUserId);
  if (prevAuthUserId !== authUserId) {
    const hadPrevAuth = prevAuthUserId !== null;
    setPrevAuthUserId(authUserId);
    if (authUserId !== null) {
      if (!readInitialViewParam()) {
        setSelectedView(null);
        setSuppressTempGrant(false);
      }
      if (
        hadPrevAuth ||
        (data !== null && !data.accessControl?.isAuthenticated) ||
        errorKind === "not_found"
      ) {
        if (errorKind === "not_found") {
          setErrorKind(null);
          setLoading(true);
        }
        setReloadNonce((n) => n + 1);
      }
    }
  }

  useEffect(() => {
    isAuthenticatedRef.current = preferAuthenticatedEndpoint;
  }, [preferAuthenticatedEndpoint]);

  useEffect(() => {
    authUserIdRef.current = authUserId;
    if (authUserId === null) {
      retryingAuthKeyRef.current = null;
    }
  }, [authUserId]);

  useEffect(() => {
    retryingAuthKeyRef.current = null;
  }, [code]);

  useEffect(() => {
    if (!code) return;
    let active = true;
    let scheduledAuthRetry = false;
    const start = performance.now();
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 20_000);

    const qs = new URLSearchParams();
    if (selectedView) qs.set("view", selectedView);
    if (suppressTempGrant) qs.set("noGrant", "1");
    const querySuffix = qs.toString() ? `?${qs.toString()}` : "";
    const encodedCode = encodeURIComponent(code);
    const reqHeaders: HeadersInit | undefined = auditPass
      ? { "x-audit-pass": auditPass }
      : undefined;

    fetchTraceEndpointWithRefresh({
      encodedCode,
      querySuffix,
      preferAuth: preferAuthenticatedEndpoint,
      headers: reqHeaders,
      signal: controller.signal,
    })
      .then(async (res) => {
        reportRequestTime(performance.now() - start);
        if (!res.ok) {
          if (res.status === 429) {
            const errJson = (await res.json().catch(() => null)) as {
              code?: string;
              retryAfterSeconds?: number;
              blockedUntil?: string;
            } | null;
            const headerRetry = Number(res.headers.get("retry-after") || "0");
            const retrySec = errJson?.retryAfterSeconds || (headerRetry > 0 ? headerRetry : 300);
            const parsedUntil = errJson?.blockedUntil
              ? new Date(errJson.blockedUntil).getTime()
              : Number.NaN;
            const untilMs = !Number.isNaN(parsedUntil)
              ? parsedUntil
              : Date.now() + retrySec * 1000;
            const blockedErr = new Error(`blocked:${untilMs}`);
            blockedErr.name = "TraceBlockedError";
            throw blockedErr;
          }
          const httpErr = new Error(res.status === 404 ? "not_found" : "server");
          httpErr.name = "TraceHttpError";
          throw httpErr;
        }
        return res.json();
      })
      .then((payload: TraceData) => {
        if (!active) return;
        const liveUserId = authUserIdRef.current;
        if (liveUserId !== null && !payload.accessControl?.isAuthenticated) {
          const retryKey = `${code}:${liveUserId}`;
          if (retryingAuthKeyRef.current !== retryKey) {
            retryingAuthKeyRef.current = retryKey;
            scheduledAuthRetry = true;
            setReloadNonce((n) => n + 1);
            return;
          }
        }
        if (payload.accessControl?.isAuthenticated) {
          retryingAuthKeyRef.current = null;
        }
        lastStableSigRef.current = buildStableTraceSignature(payload);
        setData(payload);
        setErrorKind(null);
        setBlockedUntilMs(null);
        const passInfo = payload.accessControl?.fieldAuditPass;
        const tempGrantInfo = payload.accessControl?.temporaryGrant;
        if (auditPass && !passInfo?.active && !tempGrantInfo?.active) {
          try {
            window.sessionStorage.removeItem(AUDIT_PASS_SESSION_KEY);
          } catch {
            // Bỏ qua nếu không xóa được sessionStorage
          }
          setAuditPass(null);
        }
        if (passInfo?.active && passInfo.defaultLang) {
          try {
            const hasManualLang = Boolean(window.localStorage.getItem("puc_trace_lang"));
            const hasUrlLang = Boolean(new URLSearchParams(window.location.search).get("lang"));
            if (!hasManualLang && !hasUrlLang) {
              setLang(passInfo.defaultLang);
            }
          } catch {
            // Bỏ qua nếu không đọc được localStorage
          }
        }
      })
      .catch((err: unknown) => {
        if (!active) return;
        const liveUserId = authUserIdRef.current;
        if (
          !preferAuthenticatedEndpoint &&
          liveUserId !== null &&
          err instanceof Error &&
          err.name === "TraceHttpError" &&
          err.message === "not_found"
        ) {
          const retryKey = `${code}:${liveUserId}`;
          if (retryingAuthKeyRef.current !== retryKey) {
            retryingAuthKeyRef.current = retryKey;
            scheduledAuthRetry = true;
            setReloadNonce((n) => n + 1);
            return;
          }
        }
        if (err instanceof Error && err.name === "TraceBlockedError") {
          const untilMs = Number(err.message.split(":")[1]) || Date.now() + 300_000;
          setNowTickMs(Date.now());
          setBlockedUntilMs(untilMs);
          setData(null);
          setErrorKind("blocked");
        } else if (err instanceof Error && err.name === "TraceHttpError") {
          setErrorKind(err.message === "not_found" ? "not_found" : "server");
        } else if (err instanceof Error && err.name === "AbortError") {
          setErrorKind("timeout");
        } else {
          setErrorKind("network");
        }
      })
      .finally(() => {
        window.clearTimeout(timeoutId);
        if (active && !scheduledAuthRetry) {
          setLoading(false);
          setSwitchingTier(false);
        }
      });

    return () => {
      active = false;
      window.clearTimeout(timeoutId);
      controller.abort();
    };
  }, [code, selectedView, auditPass, suppressTempGrant, preferAuthenticatedEndpoint, reloadNonce]);

  // Đồng bộ ngầm thời gian thực (SSE tự nối lại + BroadcastChannel liên tab + khi quay lại tab / có mạng + kiểm tra định kỳ nhanh)
  useEffect(() => {
    if (!code || loading) return;
    let disposed = false;
    let inflightController: AbortController | null = null;
    let lastRefreshAt = 0;
    let pendingRealtimeRefresh = false;
    let followupTimer: number | null = null;
    let sseReconnectTimer: number | null = null;
    let eventSource: EventSource | null = null;

    const applyFreshPayload = (
      nextPayload: TraceData,
      forceApplyTimestamp: boolean,
    ): boolean => {
      if (
        auditPass &&
        !nextPayload.accessControl?.fieldAuditPass?.active &&
        !nextPayload.accessControl?.temporaryGrant?.active
      ) {
        try {
          window.sessionStorage.removeItem(AUDIT_PASS_SESSION_KEY);
        } catch {
          // Bỏ qua nếu không xóa được sessionStorage
        }
        setAuditPass(null);
      }
      const nextSig = buildStableTraceSignature(nextPayload);
      const prevSig = lastStableSigRef.current;
      const changed = forceApplyTimestamp || prevSig === null || prevSig !== nextSig;
      lastStableSigRef.current = nextSig;
      if (changed) {
        setData(nextPayload);
      }
      setErrorKind(null);
      return changed;
    };

    const refreshBeforeExport = async (): Promise<boolean> => {
      if (disposed || typeof window === "undefined") return false;
      const controller = new AbortController();
      const timeoutId = window.setTimeout(() => controller.abort(), 1_400);
      try {
        const qs = new URLSearchParams();
        if (selectedView) qs.set("view", selectedView);
        if (suppressTempGrant) qs.set("noGrant", "1");
        qs.set("bg", "1");
        qs.set("_rt", String(Date.now()));
        const res = await fetchTraceEndpointWithRefresh({
          encodedCode: encodeURIComponent(code),
          querySuffix: `?${qs.toString()}`,
          preferAuth: isAuthenticatedRef.current,
          headers: auditPass ? { "x-audit-pass": auditPass } : undefined,
          signal: controller.signal,
        });
        if (!res.ok) return false;
        const fresh = (await res.json()) as TraceData;
        if (disposed || !fresh) return false;
        lastRefreshAt = Date.now();
        return applyFreshPayload(fresh, true);
      } catch {
        return false;
      } finally {
        window.clearTimeout(timeoutId);
      }
    };
    refreshBeforeExportRef.current = refreshBeforeExport;

    const refreshSilently = (forceApplyTimestamp = false, bypassThrottle = false) => {
      if (disposed || typeof window === "undefined") return;
      if (document.visibilityState === "hidden") {
        if (forceApplyTimestamp || bypassThrottle) {
          pendingRealtimeRefresh = true;
        }
        return;
      }
      const now = Date.now();
      if (inflightController) {
        if (forceApplyTimestamp || bypassThrottle) {
          pendingRealtimeRefresh = true;
        }
        return;
      }
      if (!bypassThrottle && !pendingRealtimeRefresh && now - lastRefreshAt < TRACE_BG_MIN_GAP_MS) {
        if (forceApplyTimestamp && followupTimer === null) {
          const waitMs = Math.max(60, TRACE_BG_MIN_GAP_MS - (now - lastRefreshAt));
          followupTimer = window.setTimeout(() => {
            followupTimer = null;
            refreshSilently(true, true);
          }, waitMs);
        }
        return;
      }
      pendingRealtimeRefresh = false;
      lastRefreshAt = now;

      const controller = new AbortController();
      inflightController = controller;
      const timeoutId = window.setTimeout(() => controller.abort(), 15_000);

      const qs = new URLSearchParams();
      if (selectedView) qs.set("view", selectedView);
      if (suppressTempGrant) qs.set("noGrant", "1");
      qs.set("bg", "1");
      qs.set("_rt", String(now));
      const querySuffix = `?${qs.toString()}`;
      const encodedCode = encodeURIComponent(code);
      const preferAuth = isAuthenticatedRef.current;
      const reqHeaders: HeadersInit | undefined = auditPass
        ? { "x-audit-pass": auditPass }
        : undefined;

      fetchTraceEndpointWithRefresh({
        encodedCode,
        querySuffix,
        preferAuth,
        headers: reqHeaders,
        signal: controller.signal,
      })
        .then(async (res) => {
          if (res.status === 429) {
            const errJson = (await res.json().catch(() => null)) as {
              code?: string;
              retryAfterSeconds?: number;
              blockedUntil?: string;
            } | null;
            if (errJson?.code === "TRACE_DEVICE_BLOCKED") {
              const parsedUntil = errJson.blockedUntil
                ? new Date(errJson.blockedUntil).getTime()
                : Number.NaN;
              const untilMs = !Number.isNaN(parsedUntil)
                ? parsedUntil
                : Date.now() + (errJson.retryAfterSeconds || 300) * 1000;
              if (!disposed) {
                setNowTickMs(Date.now());
                setBlockedUntilMs(untilMs);
                setData(null);
                setErrorKind("blocked");
              }
            }
            return null;
          }
          return res.ok ? ((await res.json()) as TraceData) : null;
        })
        .then((nextPayload) => {
          if (disposed || !nextPayload) return;
          applyFreshPayload(nextPayload, forceApplyTimestamp);
        })
        .catch(() => {
          // Làm mới ngầm: tuyệt đối không làm gián đoạn màn hình đang xem nếu mạng chập chờn
        })
        .finally(() => {
          window.clearTimeout(timeoutId);
          if (inflightController === controller) {
            inflightController = null;
          }
          if (!disposed && pendingRealtimeRefresh && document.visibilityState === "visible") {
            pendingRealtimeRefresh = false;
            refreshSilently(true, true);
          }
        });
    };

    const connectEventSource = () => {
      if (disposed || typeof window === "undefined" || !("EventSource" in window)) return;
      if (eventSource && eventSource.readyState !== EventSource.CLOSED) return;
      try {
        eventSource?.close();
      } catch {
        // ignore
      }
      try {
        const es = new EventSource("/api/public/trace-stream");
        es.onmessage = () => {
          refreshSilently(true, true);
        };
        es.onerror = () => {
          if (disposed) return;
          if (es.readyState === EventSource.CLOSED) {
            eventSource = null;
            if (sseReconnectTimer === null) {
              sseReconnectTimer = window.setTimeout(() => {
                sseReconnectTimer = null;
                connectEventSource();
              }, 1_500);
            }
          }
        };
        eventSource = es;
      } catch {
        eventSource = null;
      }
    };

    connectEventSource();

    let traceChannel: BroadcastChannel | null = null;
    let dataSyncChannel: BroadcastChannel | null = null;
    if (typeof window !== "undefined" && "BroadcastChannel" in window) {
      try {
        traceChannel = new BroadcastChannel(TRACE_SYNC_CHANNEL);
        traceChannel.onmessage = () => {
          refreshSilently(true, true);
        };
      } catch {
        traceChannel = null;
      }
      try {
        dataSyncChannel = new BroadcastChannel(DATA_SYNC_CHANNEL);
        dataSyncChannel.onmessage = () => {
          refreshSilently(true, true);
        };
      } catch {
        dataSyncChannel = null;
      }
    }

    const handleLocalMutation = () => {
      refreshSilently(true, true);
    };

    const handleStorageSignal = (e: StorageEvent) => {
      if (e.key === TRACE_MUTATED_STORAGE_KEY) {
        refreshSilently(true, true);
      }
    };

    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === "visible") {
        connectEventSource();
        refreshSilently(true, true);
      }
    };

    const handlePageShow = () => {
      connectEventSource();
      refreshSilently(true, true);
    };

    const handleOnline = () => {
      connectEventSource();
      refreshSilently(true, true);
    };

    window.addEventListener(DATA_MUTATED_EVENT, handleLocalMutation);
    window.addEventListener("storage", handleStorageSignal);
    document.addEventListener("visibilitychange", handleVisibilityOrFocus);
    window.addEventListener("focus", handleVisibilityOrFocus);
    window.addEventListener("pageshow", handlePageShow);
    window.addEventListener("online", handleOnline);

    const pollTimer = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        connectEventSource();
        refreshSilently(false);
      }
    }, TRACE_BG_POLL_INTERVAL_MS);

    return () => {
      disposed = true;
      if (refreshBeforeExportRef.current === refreshBeforeExport) {
        refreshBeforeExportRef.current = null;
      }
      if (followupTimer !== null) {
        window.clearTimeout(followupTimer);
      }
      if (sseReconnectTimer !== null) {
        window.clearTimeout(sseReconnectTimer);
      }
      inflightController?.abort();
      eventSource?.close();
      traceChannel?.close();
      dataSyncChannel?.close();
      window.clearInterval(pollTimer);
      window.removeEventListener(DATA_MUTATED_EVENT, handleLocalMutation);
      window.removeEventListener("storage", handleStorageSignal);
      document.removeEventListener("visibilitychange", handleVisibilityOrFocus);
      window.removeEventListener("focus", handleVisibilityOrFocus);
      window.removeEventListener("pageshow", handlePageShow);
      window.removeEventListener("online", handleOnline);
    };
  }, [code, loading, selectedView, auditPass, suppressTempGrant]);

  const handleSelectTier = (tier: ViewerTier) => {
    if (!data) return;
    if (tier === data.accessControl.viewerTier && selectedView === tier) return;
    setSwitchingTier(true);
    setSelectedView(tier);
    if (typeof window !== "undefined") {
      const nextUrl = new URL(window.location.href);
      nextUrl.searchParams.set("view", tier);
      pushUrlNavigation(nextUrl.pathname + nextUrl.search + nextUrl.hash);
    }
  };

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    const nextHref = resolveSearchNavigationHref(searchCode);
    if (nextHref) {
      router.push(nextHref);
    } else if (searchCode.trim()) {
      setErrorKind("invalid");
    }
  };

  const handleShare = async () => {
    if (typeof window === "undefined") return;
    const origin = window.location.origin;
    const url = resolvedQrToken
      ? `${origin}/t/${encodeURIComponent(resolvedQrToken)}`
      : `${origin}/trace/${encodeURIComponent(code)}`;
    let ok = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
        ok = true;
      }
    } catch {
      ok = false;
    }
    if (!ok) {
      try {
        const ta = document.createElement("textarea");
        ta.value = url;
        ta.setAttribute("readonly", "true");
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        ok = document.execCommand("copy");
        document.body.removeChild(ta);
      } catch {
        ok = false;
      }
    }
    if (ok) {
      setCopied(true);
      toast.success(
        lang === "en"
          ? "Traceability link copied"
          : lang === "zh"
            ? "已复制溯源链接"
            : "Đã sao chép liên kết truy xuất",
      );
      setTimeout(() => setCopied(false), 2500);
    }
  };

  const t = TRACE_UI_COPY[lang];
  const pub = data?.publicData;
  const ac = data?.accessControl;

  const fallbackUnitSerial = resolveFallbackUnitSerial(data, pub);
  const activeKind = resolveActiveTraceKind(data, pub, hintedKind, code);

  useEffect(() => {
    if (!data || !pub || activeKind === "generic") return;
    rememberTraceKindHint(code, activeKind);
    rememberTraceKindHint(pub.lotIdentity.qrToken, activeKind);
    rememberTraceKindHint(pub.lotIdentity.scannedCode, activeKind);
    if (activeKind === "household") {
      rememberTraceKindHint(data.householdDossier?.householdCode, "household");
    } else if (activeKind === "plot") {
      rememberTraceKindHint(data.plotSignboard?.plotCode, "plot");
    } else if (activeKind === "lot") {
      rememberTraceKindHint(pub.lotIdentity.lotCode, "lot");
    }
  }, [activeKind, code, data, pub]);

  useEffect(() => {
    if (typeof document === "undefined" || !code) return;
    document.title = buildTraceDocumentTitle({
      activeKind,
      code,
      data,
      pub,
      fallbackUnitSerial,
      lang,
    });
  }, [activeKind, code, data, fallbackUnitSerial, lang, pub]);

  const handlePrint = async () => {
    if (typeof window === "undefined" || exportingPdf) return;
    const fileName = buildTracePrintFilename({
      activeKind,
      code,
      data,
      pub,
      fallbackUnitSerial,
    });
    setExportingPdf(true);
    try {
      const [pdfMod, didRefreshDom] = await Promise.all([
        import("./trace-pdf-export"),
        refreshBeforeExportRef.current ? refreshBeforeExportRef.current() : Promise.resolve(false),
      ]);
      if (didRefreshDom) {
        await new Promise<void>((resolve) =>
          window.requestAnimationFrame(() => window.requestAnimationFrame(() => resolve())),
        );
      }
      savePdfFnRef.current = pdfMod.savePreparedTracePdfBlob;
      const result = await pdfMod.exportTraceDossierToA4Pdf(
        fileName,
        lang === "zh" ? "zh-CN" : lang,
      );
      if (result.status === "downloaded" || result.status === "shared") {
        toast.success(
          lang === "en"
            ? "Exported A4 PDF dossier"
            : lang === "zh"
              ? "已导出 A4 格式 PDF 档案"
              : "Đã xuất tệp PDF khổ A4",
        );
        return;
      }
      if (result.status === "needs_user_tap") {
        setPendingPdfSave({ blob: result.blob, fileName: result.fileName });
        return;
      }
    } catch {
      // Dự phòng hộp thoại in chuẩn khổ A4 của trình duyệt nếu môi trường chặn kết xuất Canvas
    } finally {
      setExportingPdf(false);
    }

    setDossierPrintMode(true);
    await new Promise<void>((resolve) =>
      window.requestAnimationFrame(() => window.requestAnimationFrame(() => resolve())),
    );
    const printImgs = Array.from(
      document.querySelectorAll<HTMLImageElement>(".tr-doc-sheet img.tr-doc-print-photo-img"),
    );
    if (printImgs.length > 0) {
      await Promise.race([
        Promise.allSettled(
          printImgs.map((img) =>
            img.complete
              ? Promise.resolve()
              : new Promise<void>((res) => {
                  img.addEventListener("load", () => res(), { once: true });
                  img.addEventListener("error", () => res(), { once: true });
                }),
          ),
        ),
        new Promise<void>((res) => window.setTimeout(res, 2500)),
      ]);
    }

    const prevTitle = document.title;
    document.title = fileName;
    const restore = () => {
      document.title = prevTitle;
      setDossierPrintMode(false);
      window.removeEventListener("afterprint", restore);
    };
    window.addEventListener("afterprint", restore);
    window.print?.();
    setTimeout(restore, 1500);
  };

  const openAuthorityPlotGis = (household: TraceAuthorityHousehold, p: TraceAuthorityPlot) => {
    setGisModalPlot(toGisModalTarget(household, p));
  };

  const blockedRemainingSec =
    errorKind === "blocked" && blockedUntilMs !== null
      ? Math.max(0, Math.ceil((blockedUntilMs - nowTickMs) / 1000))
      : 0;
  const blockedCountdownText = `${String(Math.floor(blockedRemainingSec / 60)).padStart(2, "0")}:${String(
    blockedRemainingSec % 60,
  ).padStart(2, "0")}`;

  const errorMessage = errorKind
    ? errorKind === "blocked"
      ? t.errorState.blockedDesc
      : errorKind === "invalid"
        ? t.errorState.invalidCode
        : errorKind === "not_found"
          ? t.errorState.notFound(code)
          : errorKind === "timeout"
            ? t.errorState.timeoutError
            : errorKind === "network"
              ? t.errorState.networkError
              : t.errorState.serverError
    : null;

  const baseReturnPath =
    pathname ||
    (resolvedQrToken
      ? `/t/${encodeURIComponent(resolvedQrToken)}`
      : `/trace/${encodeURIComponent(code)}`);
  const returnNextPath =
    lang !== "vi" ? `${baseReturnPath}?lang=${encodeURIComponent(lang)}` : baseReturnPath;
  const loginWithNextHref = `/login?next=${encodeURIComponent(returnNextPath)}`;

  const handleSwitchAccount = async () => {
    if (typeof window !== "undefined") {
      try {
        window.sessionStorage.removeItem(AUDIT_PASS_SESSION_KEY);
      } catch {
        // Bỏ qua lỗi xóa sessionStorage
      }
    }
    toast.exit(
      lang === "en" ? "Signed out" : lang === "zh" ? "已退出登录" : "Đã đăng xuất",
    );
    try {
      await logout();
    } catch {
      // Bỏ qua lỗi mạng khi đăng xuất
    }
    router.replace(loginWithNextHref);
  };

  const printMode = useDossierPrintMode();

  const dossierSheetModel =
    data && pub && ac
      ? buildPreparedDossierSheetModel({
          data,
          pub,
          ac,
          activeKind,
          fallbackUnitSerial,
          lang,
          qrSrc,
          printMode,
          onPreviewMedia: setTracePreviewMedia,
          onOpenGisModal: openAuthorityPlotGis,
        })
      : null;

  return (
    <div className="tr-root" lang={lang === "zh" ? "zh-CN" : lang}>
      <TraceTopbar lang={lang} />

      <main className="tr-wrap tr-main">
        <TraceLangSwitchBar lang={lang} onChangeLang={handleChangeLang} />

        {loading ? (
          <SkeletonCards count={3} label={getTraceLoadingLabel(activeKind, lang)} />
        ) : errorKind === "blocked" ? (
          <TraceBlockedErrorCard
            lang={lang}
            code={code}
            blockedCountdownText={blockedCountdownText}
            blockedRemainingSec={blockedRemainingSec}
            onRetry={() => {
              setBlockedUntilMs(null);
              setErrorKind(null);
              setLoading(true);
              setReloadNonce((n) => n + 1);
            }}
          />
        ) : errorMessage ? (
          <TraceLookupErrorCard
            lang={lang}
            errorKind={errorKind}
            errorMessage={errorMessage}
            searchCode={searchCode}
            onSearchCodeChange={setSearchCode}
            onSearchSubmit={handleSearch}
          />
        ) : data && pub && ac && dossierSheetModel ? (
          <>
            <TraceStatusAndTierBanners
              lang={lang}
              activeKind={activeKind}
              ac={ac}
              pub={pub}
              switchingTier={switchingTier}
              onClearAuditPass={handleClearAuditPass}
              onSwitchAccount={() => void handleSwitchAccount()}
              onSelectTier={handleSelectTier}
            />

            <PaginatedA4Dossier
              status={pub.lotIdentity.status}
              measureKey={dossierSheetModel.dossierMeasureKey}
              headerFull={dossierSheetModel.headerFullNode}
              headerContinuation={dossierSheetModel.headerContNode}
              sections={dossierSheetModel.dossierSections}
              renderFooter={dossierSheetModel.renderPageFooter}
            />

            <TraceExternalToolsSection
              code={code}
              lang={lang}
              data={data}
              pub={pub}
              ac={ac}
              firstLab={dossierSheetModel.firstLab}
              authorizedMapParcels={dossierSheetModel.authorizedMapParcels}
              showZoneMap={showZoneMap}
              onToggleZoneMap={() => setShowZoneMap((v) => !v)}
              onPrint={() => void handlePrint()}
              exportingPdf={exportingPdf}
              onShare={() => void handleShare()}
              copied={copied}
              auditPass={auditPass}
              loginWithNextHref={loginWithNextHref}
              onGrantActivated={handleGrantActivated}
              onDeviceBlocked={handleDeviceBlocked}
            />
          </>
        ) : null}
      </main>

      <TraceOverlayModals
        lang={lang}
        gisModalPlot={gisModalPlot}
        onCloseGisModal={() => setGisModalPlot(null)}
        tracePreviewMedia={tracePreviewMedia}
        onClosePreviewMedia={() => setTracePreviewMedia(null)}
        pendingPdfSave={pendingPdfSave}
        onClosePendingPdfSave={() => setPendingPdfSave(null)}
        onConfirmSavePdf={() => {
          if (!pendingPdfSave) return;
          const target = pendingPdfSave;
          setPendingPdfSave(null);
          const notifyDone = () => {
            toast.success(
              lang === "en"
                ? "Exported A4 PDF dossier"
                : lang === "zh"
                  ? "已导出 A4 格式 PDF 档案"
                  : "Đã xuất tệp PDF khổ A4",
            );
          };
          if (savePdfFnRef.current) {
            void savePdfFnRef.current(target.blob, target.fileName).then(notifyDone);
          } else {
            void import("./trace-pdf-export").then(({ savePreparedTracePdfBlob }) =>
              savePreparedTracePdfBlob(target.blob, target.fileName).then(notifyDone),
            );
          }
        }}
      />
    </div>
  );
}
