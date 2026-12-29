"use client";

import { useEffect, useState } from "react";
import { notifyCountsChanged, onCountsChanged } from "@/components/admin/shared/counts-events";
import { toast } from "@/components/ui/Toast";
import { refreshMountedApiQueries } from "@/hooks/use-api";
import {
  invalidateQueries,
  NOTIFICATIONS_PATH,
  optimisticMarkNotificationRead,
  portalPath,
  prependRealtimeNotification,
  type PortalKey,
} from "@/hooks/use-portal";
import {
  api,
  AUTH_EXPIRED_EVENT,
  AUTH_LOGOUT_EVENT,
  AUTH_SCOPE_CHANGED_EVENT,
  DATA_MUTATED_EVENT,
  DATA_SYNC_CHANNEL,
} from "@/lib/api-client";
import {
  isDiaryVerifiedNotification,
  isFarmerDiaryNotification,
  isPlotMapUpdateNotification,
  isSecurityWarningNotification,
} from "@/lib/notification-icons";
import { notifySystemAlertsChanged } from "@/lib/system-alert";
import type { NotificationKind } from "@/types/notifications";

interface RealtimeNotificationPayload {
  id: number;
  kind: NotificationKind;
  title: string;
  body: string | null;
  link: string | null;
  readAt: null;
  createdAt: string;
  householdId?: number | null;
  householdCode?: string | null;
  householdName?: string | null;
  householdAvatarUrl?: string | null;
  actorName?: string | null;
  actorAvatarUrl?: string | null;
  mediaUrl?: string | null;
}

export const SESSIONS_SYNC_EVENT = "puc:sessions-sync";
export const REPORTS_LIVE_SYNC_EVENT = "puc:reports-live-sync";

function emitReportsLiveSync(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(REPORTS_LIVE_SYNC_EVENT));
  }
}

type RealtimeStreamMessage =
  | { type: "notification"; item: RealtimeNotificationPayload }
  | { type: "notifications-sync"; readIds?: number[]; readAll?: boolean }
  | { type: "system-alert"; audience: "all" | "farmer" | "staff"; active: boolean }
  | { type: "data-sync"; tags: string[] }
  | { type: "system-alerts-sync" }
  | { type: "session-revoked"; reason?: "remote_logout" | "security"; sessionId?: number | null }
  | { type: "sessions-sync" };

const STREAM_URL = "/api/notifications/stream";
const SEEN_IDS_CAP = 120;
const ALL_PORTAL_PATHS: string[] = (
  [
    "overview",
    "profile",
    "plots",
    "care-protocol",
    "journal",
    "spray",
    "lab-tests",
    "schedule",
    "violations",
    "harvest",
    "harvest-notices",
    "harvest-declarations",
    "stamps",
    "approvals",
    "training",
  ] satisfies PortalKey[]
).map(portalPath);

let subscriberCount = 0;
let eventSource: EventSource | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let heartbeatWatchdogTimer: ReturnType<typeof setTimeout> | null = null;
let onlineCatchupTimers: Array<ReturnType<typeof setTimeout>> = [];
let lastStreamActivityAt = 0;
let reconnectAttempt = 0;
let hasOpenedOnce = false;
let lifecycleBound = false;
let lastAuthProbeAt = 0;
const SSE_WATCHDOG_TIMEOUT_MS = 38_000;
const toastedIds = new Set<number>();

function rememberToastedId(id: number): boolean {
  if (toastedIds.has(id)) return false;
  if (toastedIds.size >= SEEN_IDS_CAP) {
    const oldest = toastedIds.values().next().value;
    if (oldest !== undefined) toastedIds.delete(oldest);
  }
  toastedIds.add(id);
  return true;
}

function clearReconnectTimer(): void {
  if (reconnectTimer !== null) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
}

function clearHeartbeatWatchdog(): void {
  if (heartbeatWatchdogTimer !== null) {
    clearTimeout(heartbeatWatchdogTimer);
    heartbeatWatchdogTimer = null;
  }
}

function clearOnlineCatchupTimers(): void {
  if (onlineCatchupTimers.length === 0) return;
  for (const timer of onlineCatchupTimers) {
    clearTimeout(timer);
  }
  onlineCatchupTimers = [];
}

function closeActiveStream(): void {
  clearReconnectTimer();
  clearHeartbeatWatchdog();
  if (eventSource) {
    eventSource.close();
    eventSource = null;
  }
}

function resetHeartbeatWatchdog(activeEs: EventSource): void {
  lastStreamActivityAt = Date.now();
  clearHeartbeatWatchdog();
  heartbeatWatchdogTimer = setTimeout(() => {
    heartbeatWatchdogTimer = null;
    if (eventSource !== activeEs) return;
    closeActiveStream();
    if (subscriberCount > 0 && (typeof navigator === "undefined" || navigator.onLine !== false)) {
      scheduleReconnect();
    }
  }, SSE_WATCHDOG_TIMEOUT_MS);
}

function syncRelatedLiveQueries(item: RealtimeNotificationPayload): void {
  const link = (item.link || "").toLowerCase();
  // Liên hệ có kênh cập nhật riêng, không tải lại bảng tin và tổng quan khi nhận chuông.
  if (link.includes("sub=inquiries")) return;

  invalidateQueries(NOTIFICATIONS_PATH);
  notifyCountsChanged();
  emitReportsLiveSync();

  if (
    item.kind === "protocol" ||
    item.kind === "violation" ||
    link.includes("journal") ||
    link.includes("spray") ||
    link.includes("diary")
  ) {
    refreshMountedApiQueries("/journal");
    refreshMountedApiQueries("/spray");
    refreshMountedApiQueries("/violations");
    refreshMountedApiQueries("/care-protocol");
    refreshMountedApiQueries("/households");
    refreshMountedApiQueries("/dashboard");
    invalidateQueries(
      portalPath("journal"),
      portalPath("spray"),
      portalPath("violations"),
      portalPath("care-protocol"),
      portalPath("overview"),
    );
    return;
  }

  if (item.kind === "training" || link.includes("learn") || link.includes("training")) {
    refreshMountedApiQueries("/training");
    refreshMountedApiQueries("/dashboard");
    invalidateQueries(
      portalPath("training"),
      portalPath("overview"),
      "/pesticides?pageSize=500",
      "/fertilizers?pageSize=500",
      "/varieties?pageSize=500",
    );
    return;
  }

  if (
    item.kind === "schedule" ||
    item.kind === "lab" ||
    link.includes("inspection") ||
    link.includes("minutes")
  ) {
    refreshMountedApiQueries("/schedule");
    refreshMountedApiQueries("/minutes");
    refreshMountedApiQueries("/testing");
    refreshMountedApiQueries("/dashboard");
    invalidateQueries(
      portalPath("schedule"),
      portalPath("lab-tests"),
      portalPath("overview"),
    );
    return;
  }

  if (item.kind === "harvest" || link.includes("harvest") || link.includes("stamp")) {
    refreshMountedApiQueries("/harvest");
    refreshMountedApiQueries("/stamp-allocations");
    refreshMountedApiQueries("/stamps");
    refreshMountedApiQueries("/dashboard");
    invalidateQueries(
      portalPath("harvest"),
      portalPath("harvest-notices"),
      portalPath("harvest-declarations"),
      portalPath("stamps"),
      portalPath("overview"),
    );
    return;
  }

  if (
    link.includes("trace-requests") ||
    link.includes("trace-logs") ||
    link.startsWith("/trace/")
  ) {
    refreshMountedApiQueries("/trace-requests");
    refreshMountedApiQueries("/harvest/trace-access-logs");
    refreshMountedApiQueries("/audit-log");
    refreshMountedApiQueries("/dashboard");
    return;
  }

  if (link.includes("deletions") || link.includes("deletion-requests")) {
    refreshMountedApiQueries("/deletion-requests");
    refreshMountedApiQueries("/households");
    refreshMountedApiQueries("/accounts");
    refreshMountedApiQueries("/audit-log");
    refreshMountedApiQueries("/dashboard");
    return;
  }

  if (link.includes("households") || link.includes("plot")) {
    refreshMountedApiQueries("/households");
    refreshMountedApiQueries("/plots");
    refreshMountedApiQueries("/accounts");
    refreshMountedApiQueries("/dashboard");
    invalidateQueries(portalPath("profile"), portalPath("plots"), portalPath("overview"));
    return;
  }

  if (item.kind === "approval" || link.includes("approval") || link.includes("registration")) {
    refreshMountedApiQueries("/approvals");
    refreshMountedApiQueries("/registrations");
    refreshMountedApiQueries("/trace-requests");
    refreshMountedApiQueries("/deletion-requests");
    refreshMountedApiQueries("/accounts");
    refreshMountedApiQueries("/audit-log");
    refreshMountedApiQueries("/dashboard");
    invalidateQueries(portalPath("approvals"), portalPath("overview"));
    return;
  }

  if (item.kind === "system") {
    refreshMountedApiQueries("/system-alerts");
    refreshMountedApiQueries("/audit-log");
    refreshMountedApiQueries("/households");
    refreshMountedApiQueries("/accounts");
    refreshMountedApiQueries("/registrations");
    refreshMountedApiQueries("/news");
    refreshMountedApiQueries("/dashboard");
    invalidateQueries(
      portalPath("overview"),
      portalPath("profile"),
      portalPath("plots"),
      "/pesticides?pageSize=500",
      "/fertilizers?pageSize=500",
      "/varieties?pageSize=500",
    );
    if (link.startsWith("#system-alert-")) {
      notifySystemAlertsChanged();
    }
  }
}

function handleStreamData(raw: string): void {
  if (!raw) return;
  let parsed: RealtimeStreamMessage | null = null;
  try {
    parsed = JSON.parse(raw) as RealtimeStreamMessage;
  } catch {
    return;
  }
  if (!parsed || typeof parsed !== "object") return;

  if (parsed.type === "session-revoked") {
    closeActiveStream();
    if (typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent(AUTH_EXPIRED_EVENT, {
          detail: {
            code: "SESSION_REVOKED",
            reason: parsed.reason ?? "remote_logout",
            message:
              parsed.reason === "security"
                ? "Phiên đăng nhập đã được thu hồi để bảo vệ tài khoản."
                : "Phiên đăng nhập trên thiết bị này đã bị xóa từ xa.",
          },
        }),
      );
    }
    return;
  }

  if (parsed.type === "sessions-sync") {
    if (typeof window !== "undefined") {
      window.dispatchEvent(new Event(SESSIONS_SYNC_EVENT));
    }
    return;
  }

  if (parsed.type === "notification" && parsed.item) {
    prependRealtimeNotification(parsed.item);
    syncRelatedLiveQueries(parsed.item);
    if (
      typeof document !== "undefined" &&
      document.visibilityState === "visible" &&
      rememberToastedId(parsed.item.id)
    ) {
      if (isSecurityWarningNotification(parsed.item)) {
        toast.securityWarn(parsed.item.title);
      } else if (isPlotMapUpdateNotification(parsed.item)) {
        toast.plotChanges(parsed.item.title);
      } else if (isDiaryVerifiedNotification(parsed.item)) {
        toast.diaryConfirm(parsed.item.title);
      } else if (isFarmerDiaryNotification(parsed.item)) {
        toast.diaryNote(parsed.item.title);
      } else {
        toast.info(parsed.item.title);
      }
    }
    return;
  }

  if (parsed.type === "notifications-sync") {
    if (parsed.readAll) {
      optimisticMarkNotificationRead();
    } else if (Array.isArray(parsed.readIds) && parsed.readIds.length > 0) {
      optimisticMarkNotificationRead(parsed.readIds);
    }
    invalidateQueries(NOTIFICATIONS_PATH, portalPath("overview"));
    notifyCountsChanged();
    return;
  }

  if (parsed.type === "system-alerts-sync") {
    refreshMountedApiQueries("/system-alerts");
    return;
  }

  if (parsed.type === "system-alert") {
    notifySystemAlertsChanged();
    invalidateQueries(NOTIFICATIONS_PATH, portalPath("overview"));
    refreshMountedApiQueries("/system-alerts");
    return;
  }

  if (parsed.type === "data-sync" && Array.isArray(parsed.tags)) {
    const tagSet = new Set(parsed.tags);
    if (tagSet.delete("partner-inquiries") || tagSet.has("auth")) refreshMountedApiQueries("/partner-inquiries");
    if (tagSet.delete("audit-log")) refreshMountedApiQueries("/audit-log");
    if (tagSet.delete("trace-logs")) refreshMountedApiQueries("/harvest/trace-access-logs");
    // Ghi lịch sử xem không làm tải lại báo cáo, tránh lặp đọc và ghi.
    if (tagSet.size === 0) return;
    if (tagSet.has("dashboard") || tagSet.has("auth") || tagSet.has("portal")) {
      invalidateQueries(NOTIFICATIONS_PATH);
    }
    if (tagSet.has("dashboard")) {
      refreshMountedApiQueries("/dashboard");
      refreshMountedApiQueries("/trace-requests");
      refreshMountedApiQueries("/deletion-requests");
      refreshMountedApiQueries("/audit-log");
      refreshMountedApiQueries("/journal");
      refreshMountedApiQueries("/spray");
      refreshMountedApiQueries("/violations");
      refreshMountedApiQueries("/care-protocol");
      refreshMountedApiQueries("/approvals");
      refreshMountedApiQueries("/registrations");
      refreshMountedApiQueries("/harvest");
      refreshMountedApiQueries("/stamp-allocations");
      refreshMountedApiQueries("/testing");
      refreshMountedApiQueries("/schedule");
      refreshMountedApiQueries("/minutes");
      refreshMountedApiQueries("/households");
      refreshMountedApiQueries("/contracts");
      refreshMountedApiQueries("/enterprises");
      refreshMountedApiQueries("/reports");
      refreshMountedApiQueries("/system-alerts");
      notifyCountsChanged();
    }
    if (tagSet.has("auth")) {
      refreshMountedApiQueries("/accounts");
      refreshMountedApiQueries("/registrations");
      refreshMountedApiQueries("/deletion-requests");
      notifyCountsChanged();
    }
    if (tagSet.has("plots")) {
      refreshMountedApiQueries("/growing-zones");
      refreshMountedApiQueries("/plots");
      refreshMountedApiQueries("/households");
      refreshMountedApiQueries("/harvest");
      refreshMountedApiQueries("/contracts");
      invalidateQueries(portalPath("plots"), portalPath("overview"), portalPath("profile"));
    }
    if (tagSet.has("catalog")) {
      refreshMountedApiQueries("/households");
      refreshMountedApiQueries("/villages");
      refreshMountedApiQueries("/pesticides");
      refreshMountedApiQueries("/fertilizers");
      refreshMountedApiQueries("/varieties");
      refreshMountedApiQueries("/training");
      invalidateQueries(
        "/pesticides?pageSize=500",
        "/fertilizers?pageSize=500",
        "/varieties?pageSize=500",
        portalPath("training"),
        portalPath("overview"),
        portalPath("profile"),
      );
    }
    if (tagSet.has("news")) {
      refreshMountedApiQueries("/news");
    }
    if (tagSet.has("portal")) {
      invalidateQueries(...ALL_PORTAL_PATHS);
    }
    emitReportsLiveSync();
  }
}

function scheduleReconnect(): void {
  if (subscriberCount <= 0 || reconnectTimer !== null || typeof window === "undefined") return;
  if (typeof navigator !== "undefined" && navigator.onLine === false) return;
  const delay = Math.min(12_000, 800 * 2 ** Math.min(reconnectAttempt, 3));
  reconnectAttempt += 1;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    connectStreamIfNeeded();
  }, delay);
}

function connectStreamIfNeeded(): void {
  if (typeof window === "undefined" || typeof EventSource === "undefined") return;
  if (subscriberCount <= 0 || eventSource !== null) return;
  if (typeof navigator !== "undefined" && navigator.onLine === false) return;

  clearReconnectTimer();
  try {
    const es = new EventSource(STREAM_URL, { withCredentials: true });
    eventSource = es;

    es.onopen = () => {
      const wasReconnect = hasOpenedOnce || reconnectAttempt > 0;
      hasOpenedOnce = true;
      reconnectAttempt = 0;
      resetHeartbeatWatchdog(es);
      invalidateQueries(NOTIFICATIONS_PATH);
      notifyCountsChanged();
      if (wasReconnect) {
        invalidateQueries(...ALL_PORTAL_PATHS);
        refreshMountedApiQueries();
        emitReportsLiveSync();
      }
    };

    es.addEventListener("ping", () => {
      if (eventSource === es) {
        resetHeartbeatWatchdog(es);
      }
    });

    es.onmessage = (event) => {
      if (eventSource === es) {
        resetHeartbeatWatchdog(es);
      }
      if (typeof event.data === "string") {
        handleStreamData(event.data);
      }
    };

    es.onerror = () => {
      if (eventSource === es) {
        clearHeartbeatWatchdog();
        es.close();
        eventSource = null;
        if (
          subscriberCount > 0 &&
          (typeof navigator === "undefined" || navigator.onLine !== false) &&
          Date.now() - lastAuthProbeAt >= 2_500
        ) {
          lastAuthProbeAt = Date.now();
          void api.get("/auth/me").catch(() => undefined);
        }
        scheduleReconnect();
      }
    };
  } catch {
    scheduleReconnect();
  }
}

function ensureLifecycleListeners(): void {
  if (lifecycleBound || typeof window === "undefined") return;
  lifecycleBound = true;

  const onResetAuth = () => {
    toastedIds.clear();
    reconnectAttempt = 0;
    hasOpenedOnce = false;
    closeActiveStream();
    if (subscriberCount > 0) {
      connectStreamIfNeeded();
    }
  };

  const onOffline = () => {
    clearOnlineCatchupTimers();
    // Đóng ngay socket SSE cũ khi rớt mạng để khi có mạng lại không bị kẹt trên kết nối TCP half-open chết.
    closeActiveStream();
  };

  const onOnline = () => {
    reconnectAttempt = 0;
    clearOnlineCatchupTimers();
    if (subscriberCount > 0) {
      closeActiveStream();
      connectStreamIfNeeded();
      invalidateQueries(NOTIFICATIONS_PATH, ...ALL_PORTAL_PATHS);
      refreshMountedApiQueries();
      notifyCountsChanged();
      emitReportsLiveSync();
      // Đợt quét bù sau 3s và 7.5s: bắt trọn bản ghi ngoại tuyến từ nông hộ tải ảnh lên máy chủ ngay sau khi Wi-Fi/4G vừa khôi phục.
      for (const delayMs of [3_000, 7_500]) {
        onlineCatchupTimers.push(
          setTimeout(() => {
            if (subscriberCount <= 0 || (typeof navigator !== "undefined" && navigator.onLine === false)) return;
            if (eventSource === null) {
              connectStreamIfNeeded();
            }
            invalidateQueries(NOTIFICATIONS_PATH);
            refreshMountedApiQueries();
            notifyCountsChanged();
            emitReportsLiveSync();
          }, delayMs),
        );
      }
    }
  };

  const onVisibility = () => {
    if (document.visibilityState === "visible" && subscriberCount > 0) {
      const staleSocket =
        eventSource !== null &&
        (eventSource.readyState === EventSource.CLOSED ||
          (lastStreamActivityAt > 0 && Date.now() - lastStreamActivityAt > SSE_WATCHDOG_TIMEOUT_MS));
      if (staleSocket) {
        closeActiveStream();
      }
      connectStreamIfNeeded();
    }
  };

  const onLogoutOrExpired = () => {
    toastedIds.clear();
    reconnectAttempt = 0;
    hasOpenedOnce = false;
    lastStreamActivityAt = 0;
    clearOnlineCatchupTimers();
    closeActiveStream();
  };

  window.addEventListener(AUTH_LOGOUT_EVENT, onLogoutOrExpired);
  window.addEventListener(AUTH_EXPIRED_EVENT, onLogoutOrExpired);
  window.addEventListener(AUTH_SCOPE_CHANGED_EVENT, onResetAuth);
  window.addEventListener("offline", onOffline);
  window.addEventListener("online", onOnline);
  document.addEventListener("visibilitychange", onVisibility);
}

/** Kiểm tra nhanh xem luồng SSE thời gian thực hiện đang kết nối mở (`OPEN`) hay không. */
export function isRealtimeStreamConnected(): boolean {
  return typeof EventSource !== "undefined" && eventSource !== null && eventSource.readyState === EventSource.OPEN;
}

/**
 * Kết nối kênh nhận thông báo thời gian thực (SSE `/api/notifications/stream`) dùng chung toàn tab.
 * Tự động đồng bộ chuông thông báo, dải băng hệ thống và làm mới bảng dữ liệu liên quan ngay khi có sự kiện mới.
 */
export function useRealtimeNotifications(enabled: boolean): void {
  useEffect(() => {
    if (!enabled || typeof window === "undefined") return;
    ensureLifecycleListeners();
    subscriberCount += 1;
    connectStreamIfNeeded();

    return () => {
      subscriberCount = Math.max(0, subscriberCount - 1);
      if (subscriberCount === 0) {
        closeActiveStream();
      }
    };
  }, [enabled]);
}

/**
 * Hook lắng nghe sự kiện biến động dữ liệu thời gian thực (SSE, thao tác ghi cùng tab,
 * BroadcastChannel đa tab, quay lại màn hình và khôi phục mạng) với cơ chế gộp xung 180ms,
 * phục vụ làm mới ngầm báo cáo và khung xem trước A4 mà không làm giật hay trôi cuộn.
 */
export function useLiveDataSyncTick(enabled: boolean): number {
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!enabled || typeof window === "undefined") return;

    let timer: ReturnType<typeof setTimeout> | null = null;
    const scheduleBump = () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        setTick((prev) => prev + 1);
      }, 180);
    };

    const offCounts = onCountsChanged(scheduleBump);
    window.addEventListener(REPORTS_LIVE_SYNC_EVENT, scheduleBump);
    window.addEventListener(DATA_MUTATED_EVENT, scheduleBump);
    window.addEventListener("online", scheduleBump);

    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        scheduleBump();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);

    let bc: BroadcastChannel | null = null;
    if (typeof BroadcastChannel !== "undefined") {
      try {
        bc = new BroadcastChannel(DATA_SYNC_CHANNEL);
        bc.addEventListener("message", scheduleBump);
      } catch {
        bc = null;
      }
    }

    return () => {
      if (timer !== null) clearTimeout(timer);
      offCounts();
      window.removeEventListener(REPORTS_LIVE_SYNC_EVENT, scheduleBump);
      window.removeEventListener(DATA_MUTATED_EVENT, scheduleBump);
      window.removeEventListener("online", scheduleBump);
      document.removeEventListener("visibilitychange", onVisibility);
      bc?.close();
    };
  }, [enabled]);

  return tick;
}

