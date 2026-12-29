"use client";

import { useCallback, useEffect, useState } from "react";
import {
  ApiError,
  AUTH_EXPIRED_EVENT,
  AUTH_LOGOUT_EVENT,
  AUTH_SCOPE_CHANGED_EVENT,
  api,
  errorMessage,
  getAuthScopeUserId,
} from "@/lib/api-client";
import {
  isDeviceOfflineNow,
  isTransientNetworkError,
  loadOfflineReadSnapshot,
  registerOfflinePortalInvalidator,
  saveOfflineReadSnapshot,
  saveServerTimeAnchor,
} from "@/lib/offline-sync";
import type { ListResponse } from "@/types/api";
import type { NotificationItem, NotificationList, UnreadTarget } from "@/types/notifications";

/*
 * Bộ nhớ đệm dùng chung cho cổng hộ dân.
 * - Mỗi khóa lưu đệm gắn với tài khoản đang hoạt động (`<userId>:<path>`).
 * - Nhiều component cùng dùng một khóa sẽ chia sẻ dữ liệu và một request đang chạy.
 * - `refreshPortal(...)` báo cho MỌI component đang hiển thị khóa đó tải lại (sửa lỗi overview cũ sau khi ghi).
 */

type Listener = () => void;

interface SharedCacheEntry {
  data: unknown;
  timestamp: number;
}

const MAX_CACHE_ENTRIES = 60;
const DYNAMIC_FRESH_MS = 25_000;
const CATALOG_FRESH_MS = 600_000;
const EMPTY_ARRAY: never[] = [];

const cache = new Map<string, SharedCacheEntry>();
const inflight = new Map<string, Promise<unknown>>();
const keyEpoch = new Map<string, number>();
const listeners = new Map<string, Set<Listener>>();
const cacheSyncListeners = new Map<string, Set<Listener>>();
const authResetListeners = new Set<(mode: "logout" | "scope") => void>();
let portalAuthEpoch = 0;

function getKeyEpoch(cacheKey: string): number {
  return keyEpoch.get(cacheKey) ?? 0;
}

function bumpKeyEpoch(cacheKey: string): number {
  const next = getKeyEpoch(cacheKey) + 1;
  if (keyEpoch.size >= MAX_CACHE_ENTRIES * 4 && !keyEpoch.has(cacheKey)) {
    const oldest = keyEpoch.keys().next().value;
    if (oldest !== undefined) keyEpoch.delete(oldest);
  }
  keyEpoch.set(cacheKey, next);
  return next;
}

function scopedPortalKey(key: string): string {
  return `${getAuthScopeUserId() ?? "anon"}:${key}`;
}

function getFreshMs(key: string): number {
  if (key.startsWith("/pesticides") || key.startsWith("/varieties") || key.startsWith("/fertilizers")) {
    return CATALOG_FRESH_MS;
  }
  return DYNAMIC_FRESH_MS;
}

function setCacheEntry(cacheKey: string, data: unknown, timestamp = Date.now()) {
  if (cache.has(cacheKey)) {
    cache.delete(cacheKey);
  } else if (cache.size >= MAX_CACHE_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(cacheKey, { data, timestamp });
}

function areNotificationListsEqual(prev: unknown, next: unknown): boolean {
  if (prev === next) return true;
  if (!prev || !next || typeof prev !== "object" || typeof next !== "object") return false;
  const a = prev as Partial<NotificationList>;
  const b = next as Partial<NotificationList>;
  if ((a.unread ?? 0) !== (b.unread ?? 0) || (a.read ?? 0) !== (b.read ?? 0)) return false;
  if (a.unreadTargets?.length !== b.unreadTargets?.length || a.unreadTargets?.some((t, i) => {
    const other = b.unreadTargets?.[i];
    return t.id !== other?.id || t.link !== other.link || t.kind !== other.kind;
  })) return false;
  if (!Array.isArray(a.data) || !Array.isArray(b.data) || a.data.length !== b.data.length) {
    return false;
  }
  for (let i = 0; i < a.data.length; i++) {
    const x = a.data[i];
    const y = b.data[i];
    if (
      x.id !== y.id ||
      x.readAt !== y.readAt ||
      x.title !== y.title ||
      x.body !== y.body ||
      x.createdAt !== y.createdAt ||
      x.link !== y.link ||
      x.mediaUrl !== y.mediaUrl ||
      x.householdAvatarUrl !== y.householdAvatarUrl ||
      x.actorAvatarUrl !== y.actorAvatarUrl
    ) {
      return false;
    }
  }
  return true;
}

function fetchShared<T>(key: string): Promise<T> {
  const cacheKey = scopedPortalKey(key);
  const running = inflight.get(cacheKey);
  if (running) return running as Promise<T>;
  const requestEpoch = portalAuthEpoch;
  const startGen = getKeyEpoch(cacheKey);
  const request = api
    .get<T>(key)
    .then((result) => {
      if (
        requestEpoch === portalAuthEpoch &&
        scopedPortalKey(key) === cacheKey &&
        getKeyEpoch(cacheKey) === startGen
      ) {
        const prevEntry = cache.get(cacheKey);
        if (
          key === NOTIFICATIONS_PATH &&
          prevEntry !== undefined &&
          areNotificationListsEqual(prevEntry.data, result)
        ) {
          prevEntry.timestamp = Date.now();
          return prevEntry.data as T;
        }
        setCacheEntry(cacheKey, result);
        void saveOfflineReadSnapshot(key, result);
        if (key === "/portal/overview" && result && typeof result === "object") {
          const maybeAnchor = (result as { timeAnchor?: { token?: string; serverTimeMs?: number } }).timeAnchor;
          if (maybeAnchor?.token) {
            saveServerTimeAnchor(maybeAnchor);
          }
        }
      }
      return result;
    })
    .catch(async (err) => {
      if (isTransientNetworkError(err)) {
        const snapshot = await loadOfflineReadSnapshot<T>(key);
        if (
          snapshot !== null &&
          requestEpoch === portalAuthEpoch &&
          scopedPortalKey(key) === cacheKey &&
          getKeyEpoch(cacheKey) === startGen
        ) {
          setCacheEntry(cacheKey, snapshot, 0);
          return snapshot;
        }
      }
      throw err;
    })
    .finally(() => {
      if (inflight.get(cacheKey) === request) {
        inflight.delete(cacheKey);
      }
    });
  inflight.set(cacheKey, request);
  return request;
}

function subscribe(key: string, listener: Listener) {
  const set = listeners.get(key) ?? new Set<Listener>();
  listeners.set(key, set);
  set.add(listener);
  return () => {
    set.delete(listener);
    if (set.size === 0) listeners.delete(key);
  };
}

function subscribeCacheSync(key: string, listener: Listener) {
  const set = cacheSyncListeners.get(key) ?? new Set<Listener>();
  cacheSyncListeners.set(key, set);
  set.add(listener);
  return () => {
    set.delete(listener);
    if (set.size === 0) cacheSyncListeners.delete(key);
  };
}

function emitCacheSync(key: string) {
  cacheSyncListeners.get(key)?.forEach((listener) => listener());
}

/** Yêu cầu mọi nơi đang dùng các khóa (đường dẫn API đầy đủ) tải lại tức thì, hủy hiệu lực request cũ đang bay để dữ liệu trước thay đổi không ghi đè dữ liệu mới. */
export function invalidateQueries(...keys: string[]) {
  for (const key of new Set(keys)) {
    const cacheKey = scopedPortalKey(key);
    bumpKeyEpoch(cacheKey);
    inflight.delete(cacheKey);
    const existing = cache.get(cacheKey);
    if (existing) existing.timestamp = 0;
    const set = listeners.get(key);
    if (set && set.size > 0) {
      set.forEach((listener) => listener());
    } else {
      cache.delete(cacheKey);
    }
  }
}

/** Khóa con của `/api/portal/*`. */
export type PortalKey =
  | "overview"
  | "profile"
  | "plots"
  | "care-protocol"
  | "journal"
  | "spray"
  | "lab-tests"
  | "schedule"
  | "violations"
  | "harvest"
  | "harvest-notices"
  | "harvest-declarations"
  | "stamps"
  | "approvals"
  | "training";

export const portalPath = (key: PortalKey) => `/portal/${key}`;
export const NOTIFICATIONS_PATH = "/notifications";

let deferredNotifRefreshTimer: number | null = null;

/**
 * Đối chiếu thông báo sau khi ngăn kéo đã trượt mở êm hoàn toàn:
 * - Nếu chưa có dữ liệu đệm nào -> tải ngay để không chờ trống.
 * - Nếu kênh SSE thời gian thực đang nối thông và bộ nhớ đệm vừa cập nhật (< 20 giây) -> không cần gọi mạng lặp lại.
 * - Các trường hợp còn lại -> dời việc gọi API & ghi IndexedDB sang sau khi hoạt ảnh mở ngăn kéo kết thúc (~360ms),
 *   tránh tranh chấp luồng chính làm khựng khung hình lúc đang trượt.
 */
export function revalidateNotificationsAfterDrawerOpen(isSseConnected: boolean): void {
  if (typeof window === "undefined") return;
  const cacheKey = scopedPortalKey(NOTIFICATIONS_PATH);
  const existing = cache.get(cacheKey);
  if (!existing) {
    invalidateQueries(NOTIFICATIONS_PATH);
    return;
  }
  const ageMs = existing.timestamp > 0 ? Date.now() - existing.timestamp : Number.POSITIVE_INFINITY;
  if (ageMs < (isSseConnected ? 20_000 : 5_000)) {
    return;
  }
  if (deferredNotifRefreshTimer !== null) {
    window.clearTimeout(deferredNotifRefreshTimer);
  }
  deferredNotifRefreshTimer = window.setTimeout(() => {
    deferredNotifRefreshTimer = null;
    invalidateQueries(NOTIFICATIONS_PATH);
  }, 360);
}

/** Chèn tức thì (0ms) thông báo vừa nhận qua SSE vào đầu bộ nhớ đệm để thẻ thông báo đang mở hiển thị ngay lập tức không cần đợi vòng HTTP. */
export function prependRealtimeNotification(item: NotificationItem): void {
  if (getAuthScopeUserId() === null) return;
  const cacheKey = scopedPortalKey(NOTIFICATIONS_PATH);
  bumpKeyEpoch(cacheKey);
  inflight.delete(cacheKey);
  const current = cache.get(cacheKey)?.data as NotificationList | undefined;
  const existingItems = Array.isArray(current?.data) ? current.data : [];
  if (existingItems.some((n) => Number(n.id) === Number(item.id)) ||
      current?.unreadTargets?.some((target) => target.id === item.id)) {
    return;
  }
  const merged = [item, ...existingItems].slice(0, 200);
  const unreadCount = current
    ? Math.max(merged.filter((n) => !n.readAt).length, (current.unread ?? 0) + (item.readAt ? 0 : 1))
    : item.readAt
      ? 0
      : 1;
  const prevRead =
    typeof current?.read === "number"
      ? current.read
      : existingItems.filter((n) => Boolean(n.readAt)).length;
  const readCount = Math.max(
    merged.filter((n) => Boolean(n.readAt)).length,
    prevRead + (item.readAt ? 1 : 0),
  );
  setCacheEntry(
    cacheKey,
    {
      data: merged, unread: unreadCount, read: readCount,
      unreadTargets: current?.unreadTargets && !item.readAt
        ? [{ id: item.id, kind: item.kind, link: item.link }, ...current.unreadTargets]
        : current?.unreadTargets,
    } satisfies NotificationList,
    0,
  );
  emitCacheSync(NOTIFICATIONS_PATH);
}

/** Danh sách đích chưa đọc bao gồm cả các thông báo ngoài trang đang xem. */
export function getCachedUnreadTargets(): UnreadTarget[] {
  if (getAuthScopeUserId() === null) return EMPTY_ARRAY;
  const current = cache.get(scopedPortalKey(NOTIFICATIONS_PATH))?.data as NotificationList | undefined;
  return current?.unreadTargets ?? current?.data.filter((item) => !item.readAt) ?? EMPTY_ARRAY;
}

/** Đánh dấu đã đọc tức thì (một, nhiều hoặc toàn bộ) trên bộ nhớ đệm thông báo trước khi đối chiếu nền với máy chủ. */
export function optimisticMarkNotificationRead(ids?: number | number[]): void {
  if (getAuthScopeUserId() === null) return;
  const cacheKey = scopedPortalKey(NOTIFICATIONS_PATH);
  const current = cache.get(cacheKey)?.data as NotificationList | undefined;
  if (!current || !Array.isArray(current.data)) return;
  const idSet =
    ids === undefined
      ? null
      : new Set(
          (Array.isArray(ids) ? ids : [ids])
            .map((v) => Number(v))
            .filter((v) => Number.isFinite(v)),
        );
  if (idSet !== null && idSet.size === 0) return;

  bumpKeyEpoch(cacheKey);
  inflight.delete(cacheKey);
  const nowIso = new Date().toISOString();
  let newlyMarkedCount = 0;
  const nextData = current.data.map((n) => {
    if (idSet === null || idSet.has(Number(n.id))) {
      if (!n.readAt) {
        newlyMarkedCount += 1;
        return { ...n, readAt: nowIso };
      }
      return n;
    }
    return n;
  });
  const remainingTargets = current.unreadTargets?.filter((item) => idSet !== null && !idSet.has(item.id));
  if (current.unreadTargets && remainingTargets) {
    newlyMarkedCount = current.unreadTargets.length - remainingTargets.length;
  }
  if (idSet !== null && newlyMarkedCount === 0) return;
  const prevUnread =
    typeof current.unread === "number" ? current.unread : current.data.filter((n) => !n.readAt).length;
  const prevRead =
    typeof current.read === "number"
      ? current.read
      : current.data.filter((n) => Boolean(n.readAt)).length;
  const movedToRead = idSet === null ? Math.max(prevUnread, newlyMarkedCount) : newlyMarkedCount;
  const nextUnread =
    idSet === null
      ? 0
      : Math.max(nextData.filter((n) => !n.readAt).length, Math.max(0, prevUnread - newlyMarkedCount));
  const nextRead = Math.max(
    nextData.filter((n) => Boolean(n.readAt)).length,
    prevRead + movedToRead,
  );
  setCacheEntry(
    cacheKey,
    { data: nextData, unread: nextUnread, read: nextRead, unreadTargets: remainingTargets } satisfies NotificationList,
    0,
  );
  emitCacheSync(NOTIFICATIONS_PATH);
}

/** Làm mới các danh sách portal vừa bị thay đổi, LUÔN kèm `overview` (thống kê/nhắc việc) và thông báo. */
export function refreshPortal(...keys: PortalKey[]) {
  invalidateQueries(...[...keys, "overview" as const].map(portalPath), NOTIFICATIONS_PATH);
}

export const invalidatePortal = refreshPortal;

registerOfflinePortalInvalidator((keys) => {
  refreshPortal(...(keys as PortalKey[]));
});

/** Xóa toàn bộ bộ nhớ đệm cổng hộ dân khi đăng xuất, hết phiên hoặc đổi tài khoản. */
export function clearPortalQueryCache(mode: "logout" | "scope" = "scope"): void {
  portalAuthEpoch += 1;
  if (deferredNotifRefreshTimer !== null && typeof window !== "undefined") {
    window.clearTimeout(deferredNotifRefreshTimer);
    deferredNotifRefreshTimer = null;
  }
  cache.clear();
  inflight.clear();
  keyEpoch.clear();
  for (const listener of authResetListeners) {
    listener(mode);
  }
}

// Đăng xuất / hết phiên / đổi tài khoản: tăng thế hệ phiên và xóa toàn bộ dữ liệu của hộ khỏi bộ nhớ để tài khoản khác không thấy.
if (typeof window !== "undefined") {
  const onLogoutOrExpired = () => clearPortalQueryCache("logout");
  const onScopeChanged = () => clearPortalQueryCache("scope");
  window.addEventListener(AUTH_LOGOUT_EVENT, onLogoutOrExpired);
  window.addEventListener(AUTH_EXPIRED_EVENT, onLogoutOrExpired);
  window.addEventListener(AUTH_SCOPE_CHANGED_EVENT, onScopeChanged);
}

/**
 * Tải dữ liệu theo đường dẫn API đầy đủ (dùng cache chung, tự tải lại khi bị `invalidateQueries`).
 * `key = null` để chưa tải.
 */
export function useSharedQuery<T>(key: string | null) {
  const cacheKey = key ? scopedPortalKey(key) : null;
  const [data, setData] = useState<T | null>(() =>
    cacheKey ? ((cache.get(cacheKey)?.data as T | undefined) ?? null) : null,
  );
  const [loading, setLoading] = useState(() => (cacheKey ? !cache.has(cacheKey) : false));
  const [error, setError] = useState<string | null>(null);
  const [prevKey, setPrevKey] = useState<string | null>(cacheKey);

  if (prevKey !== cacheKey) {
    setPrevKey(cacheKey);
    const cached = cacheKey ? cache.get(cacheKey) : undefined;
    setData(cached ? (cached.data as T) : null);
    setLoading(cacheKey ? !cached : false);
    setError(null);
  }

  const load = useCallback(
    async (silent: boolean) => {
      if (!key) return;
      const expectedCacheKey = scopedPortalKey(key);
      const callGen = getKeyEpoch(expectedCacheKey);
      if (!silent) setLoading(true);
      setError(null);
      try {
        const result = await fetchShared<T>(key);
        if (scopedPortalKey(key) !== expectedCacheKey || getKeyEpoch(expectedCacheKey) !== callGen) {
          return;
        }
        setData((prev) =>
          prev === result || (key === NOTIFICATIONS_PATH && areNotificationListsEqual(prev, result))
            ? prev
            : result,
        );
      } catch (err) {
        if (err instanceof ApiError && err.status === 401 && getAuthScopeUserId() === null) {
          return;
        }
        if (err instanceof ApiError && err.status === 429 && typeof window !== "undefined") {
          const waitMs = Math.min(30_000, Math.max(1_000, (err.retryAfterSeconds ?? 3) * 1_000)) + 250;
          window.setTimeout(() => {
            if (scopedPortalKey(key) === expectedCacheKey) {
              invalidateQueries(key);
            }
          }, waitMs);
        }
        // Giữ dữ liệu cũ nếu đã có; chỉ báo lỗi khi chưa có gì để hiển thị.
        if (!cache.has(expectedCacheKey)) setError(errorMessage(err, "Không tải được dữ liệu."));
      } finally {
        setLoading(false);
      }
    },
    [key],
  );

  useEffect(() => {
    if (!key || !cacheKey) return;
    let active = true;
    const cached = cache.get(cacheKey);
    const isFresh = cached !== undefined && Date.now() - cached.timestamp < getFreshMs(key);
    if (!cached) {
      // Dựng tức thì dữ liệu từ IndexedDB (< 10ms) khi mở ứng dụng ở vùng rẫy sóng yếu/mất sóng,
      // trong khi mạng vẫn đối chiếu lại ở nền nếu có kết nối.
      void loadOfflineReadSnapshot<T>(key).then((snapshot) => {
        if (!active || snapshot === null || scopedPortalKey(key) !== cacheKey) return;
        if (!cache.has(cacheKey)) {
          setCacheEntry(cacheKey, snapshot, 0);
          setData((prev) => prev ?? snapshot);
          setLoading(false);
          setError(null);
        }
      });
    }
    if (!isFresh) {
      const mountGen = getKeyEpoch(cacheKey);
      fetchShared<T>(key)
        .then((result) => {
          if (!active || scopedPortalKey(key) !== cacheKey || getKeyEpoch(cacheKey) !== mountGen) return;
          setData((prev) =>
            prev === result || (key === NOTIFICATIONS_PATH && areNotificationListsEqual(prev, result))
              ? prev
              : result,
          );
          setError(null);
        })
        .catch((err) => {
          if (!active) return;
          if (err instanceof ApiError && err.status === 401 && getAuthScopeUserId() === null) return;
          if (err instanceof ApiError && err.status === 429 && typeof window !== "undefined") {
            const waitMs = Math.min(30_000, Math.max(1_000, (err.retryAfterSeconds ?? 3) * 1_000)) + 250;
            window.setTimeout(() => {
              if (active && scopedPortalKey(key) === cacheKey) {
                void load(true);
              }
            }, waitMs);
          }
          if (!cache.has(cacheKey)) setError(errorMessage(err, "Không tải được dữ liệu."));
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    }
    const unsubscribe = subscribe(key, () => {
      void load(true);
    });
    const unsubscribeSync = subscribeCacheSync(key, () => {
      const synced = cache.get(scopedPortalKey(key));
      if (synced !== undefined) {
        setData(synced.data as T);
        setLoading(false);
        setError(null);
      }
    });
    return () => {
      active = false;
      unsubscribe();
      unsubscribeSync();
    };
  }, [key, cacheKey, load]);

  useEffect(() => {
    const onAuthReset = (mode: "logout" | "scope") => {
      setData(null);
      setError(null);
      if (mode === "scope" && key !== null && getAuthScopeUserId() !== null) {
        void load(false);
      } else {
        setLoading(false);
      }
    };
    authResetListeners.add(onAuthReset);
    return () => {
      authResetListeners.delete(onAuthReset);
    };
  }, [key, load]);

  /** Tải lại khóa này ở mọi nơi đang dùng. */
  const refresh = useCallback(async () => {
    if (!key) return;
    const currentCacheKey = scopedPortalKey(key);
    bumpKeyEpoch(currentCacheKey);
    const existing = cache.get(currentCacheKey);
    if (existing) existing.timestamp = 0;
    inflight.delete(currentCacheKey);
    const set = listeners.get(key);
    set?.forEach((listener) => listener());
    if (!set || set.size === 0) await load(true);
  }, [key, load]);

  const setCachedData = useCallback(
    (next: T | null | ((prev: T | null) => T | null)) => {
      setData((prev) => {
        const resolved = typeof next === "function" ? (next as (prev: T | null) => T | null)(prev) : next;
        if (key && resolved !== null) {
          setCacheEntry(scopedPortalKey(key), resolved);
        }
        return resolved;
      });
    },
    [key],
  );

  return {
    data: key ? data : null,
    loading: key ? loading : false,
    error: key ? error : null,
    refresh,
    setData: setCachedData,
  };
}

/** Tải dữ liệu từ `/api/portal/<path>`; cache chung giữa các tab nên chuyển tab không nháy loading. */
export function usePortal<T>(path: PortalKey) {
  return useSharedQuery<T>(portalPath(path));
}

/** Danh mục dùng chung (`/api/pesticides`, `/api/varieties`, `/api/fertilizers`), trả mảng bản ghi. */
export function useCatalog<T>(resource: "pesticides" | "varieties" | "fertilizers", enabled = true) {
  const state = useSharedQuery<ListResponse<T> | T[]>(enabled ? `/${resource}?pageSize=500` : null);
  const rows = Array.isArray(state.data) ? state.data : (state.data?.data ?? (EMPTY_ARRAY as T[]));
  return { rows, loaded: state.data !== null, loading: state.loading, error: state.error, refresh: state.refresh };
}

const PRIORITY_ORCHARD_PATHS = [
  "/portal/overview",
  "/portal/profile",
  "/notifications",
  "/portal/plots",
  "/portal/journal",
  "/portal/spray",
  "/pesticides?pageSize=500",
  "/fertilizers?pageSize=500",
] as const;

const SECONDARY_PORTAL_PATHS = [
  "/portal/care-protocol",
  "/portal/schedule",
  "/portal/violations",
  "/portal/lab-tests",
  "/portal/harvest",
  "/portal/harvest-notices",
  "/portal/harvest-declarations",
  "/portal/stamps",
  "/portal/approvals",
  "/varieties?pageSize=500",
  "/portal/training",
] as const;

let lastWarmUserId: number | null = null;
let lastWarmAt = 0;
let warmInFlight: Promise<void> | null = null;
let warmRetryTimer: ReturnType<typeof setTimeout> | null = null;

function clearWarmRetryTimer(): void {
  if (warmRetryTimer !== null) {
    clearTimeout(warmRetryTimer);
    warmRetryTimer = null;
  }
}

// Reset bộ đánh dấu làm ấm khi đăng xuất hoặc đổi tài khoản để phiên đăng nhập mới luôn nạp ngay dữ liệu mới nhất.
if (typeof window !== "undefined") {
  const resetWarmState = () => {
    lastWarmUserId = null;
    lastWarmAt = 0;
    clearWarmRetryTimer();
  };
  window.addEventListener(AUTH_LOGOUT_EVENT, resetWarmState);
  window.addEventListener(AUTH_EXPIRED_EVENT, resetWarmState);
  window.addEventListener(AUTH_SCOPE_CHANGED_EVENT, resetWarmState);
  window.addEventListener("online", () => {
    if (getAuthScopeUserId() !== null) {
      void warmPortalEssentialOfflineCache(true);
    }
  });
}

/** Đọc dữ liệu đã nằm sẵn trong bộ nhớ đệm phiên hiện tại (phục vụ trích xuất ảnh danh mục không cần gọi lại API). */
export function peekPortalCachedData<T>(path: string): T | null {
  if (getAuthScopeUserId() === null) return null;
  return (cache.get(scopedPortalKey(path))?.data as T | undefined) ?? null;
}

/**
 * Làm ấm toàn bộ dữ liệu thông tin thiết yếu cho nông hộ ngay sau khi đăng nhập thành công:
 * - Đợt 1 (tức thì): vé neo thời gian máy chủ, hồ sơ hộ, thửa đất kèm mã QR biển vườn, nhật ký, phun thuốc, danh mục thuốc BVTV & phân bón.
 * - Đợt 2 (nền tuần tự): quy trình canh tác, lịch kiểm tra, kiểm nghiệm, thu hoạch, tem QR, giống và tài liệu tập huấn.
 * - Tự động thử lại êm nếu mạng 3G/4G chập chờn giữa chừng hoặc vừa có sóng trở lại.
 */
export async function warmPortalEssentialOfflineCache(forceRetryMissing = false): Promise<void> {
  const uid = getAuthScopeUserId();
  if (!uid || isDeviceOfflineNow()) return;
  if (warmInFlight) return warmInFlight;
  if (!forceRetryMissing && lastWarmUserId === uid && Date.now() - lastWarmAt < 10 * 60_000) {
    return;
  }

  clearWarmRetryTimer();
  const run = (async () => {
    let hadTransientFailure = false;

    try {
      const anchor = await api.get<{ token?: string; serverTimeMs?: number }>("/portal/time-anchor");
      if (anchor?.token) {
        saveServerTimeAnchor(anchor);
      }
    } catch {
      hadTransientFailure = true;
    }

    const warmGroup = async (paths: readonly string[], gapMs: number) => {
      for (const path of paths) {
        if (getAuthScopeUserId() !== uid || isDeviceOfflineNow()) {
          hadTransientFailure = true;
          return;
        }
        const cacheKey = scopedPortalKey(path);
        const existing = cache.get(cacheKey);
        if (existing && existing.timestamp > 0) continue;
        try {
          await fetchShared(path);
        } catch {
          hadTransientFailure = true;
        }
        await new Promise((r) => setTimeout(r, gapMs));
      }
    };

    await warmGroup(PRIORITY_ORCHARD_PATHS, 110);
    await warmGroup(SECONDARY_PORTAL_PATHS, 220);

    if (!hadTransientFailure && getAuthScopeUserId() === uid) {
      lastWarmUserId = uid;
      lastWarmAt = Date.now();
    } else if (getAuthScopeUserId() === uid && typeof window !== "undefined") {
      clearWarmRetryTimer();
      warmRetryTimer = setTimeout(() => {
        warmRetryTimer = null;
        void warmPortalEssentialOfflineCache(true);
      }, 6_000);
    }
  })().finally(() => {
    warmInFlight = null;
  });

  warmInFlight = run;
  return run;
}
