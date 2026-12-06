"use client";

import dynamic from "next/dynamic";
import Image from "next/image";
import Link from "next/link";
import { notFound, useRouter } from "next/navigation";
import { startTransition, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { hasPendingServerLogout, useAuth } from "@/components/auth/AuthProvider";
import { WORKSPACE_ACTIVE_SESSION_KEY } from "@/components/landing/AutoEnter";
import OfflineSyncBar from "@/components/ui/OfflineSyncBar";
import { PublicIcon } from "@/components/ui/PublicIcon";
import { PageSkeleton } from "@/components/ui/Skeleton";
import { toast } from "@/components/ui/Toast";
import {
  invalidateQueries,
  NOTIFICATIONS_PATH,
  peekPortalCachedData,
  portalPath,
  useSharedQuery,
  warmPortalEssentialOfflineCache,
} from "@/hooks/use-portal";
import {
  AUTH_EXPIRED_EVENT,
  AUTH_LOGOUT_EVENT,
  AUTH_SCOPE_CHANGED_EVENT,
} from "@/lib/api-client";
import {
  ensureRootEntryBeforeSubPage,
  PORTAL_LAST_URL_KEY,
  PUC_URL_SYNC_EVENT,
  pushUrlNavigation,
  readWorkspaceUrl,
  replaceUrlPreservingState,
  resetOverlayHistoryOnRouteLeave,
  saveWorkspaceUrl,
  usePersistedState,
} from "@/lib/back-navigation";
import { lazyChunk } from "@/lib/lazy-chunk";
import { isConstrainedImageMemory, isLowEndDevice, resolveCatalogWebpSrc } from "@/lib/network";
import { classifyPortalNotification, markNotificationsReadBatch } from "@/lib/notification-badges";
import { isRealtimeStreamConnected, useRealtimeNotifications } from "@/lib/realtime-notifications";
import { resolveValidPortalRoute } from "@/lib/route-validation";
import { INTRO_PATH } from "@/lib/routes";
import type { FertilizerDto, ListResponse, PesticideDto } from "@/types/api";
import type { AppNotification, NotificationList, PortalOverview, PortalProfile } from "@/types/portal";
import { isSafeMediaUrl } from "@/utils/url-safety";
import "./portal.css";
import {
  getDiaryActivityPreloadUrls,
  warmStaticAssetUrlsOnDisk,
} from "./diary/diary-helpers";
import HomeTab from "./HomeTab";
import { PortalLangProvider, usePortalLang } from "./i18n";
import type { PortalAction, PortalSearchTarget } from "./PortalSearch";
import { RadialPngIcon } from "./RadialIcons";
import RadialNavWheel from "./RadialNavWheel";
import {
  PortalEditAccountSheet,
  PortalNotificationsDrawerSheet,
  PortalProfileDrawerSheet,
} from "./shell/PortalAccountAndNotifSheets";
import { PortalChangePasswordSheet } from "./shell/PortalChangePasswordSheet";
import {
  buildPortalTabUrl,
  buildReadNotifsStorageKey,
  clearAllReadNotifStorage,
  computeDisplayInitials,
  hashReminderReadKey,
  inferBroadcastShortcut,
  LEGACY_READ_NOTIFS_KEY,
  loadScopedReadKeys,
  resolveClientPortalTab,
  resolveNotificationTarget,
  TABS,
  type PortalTabId,
} from "./shell/portal-shell-helpers";
import { SupportFooter, SystemSupportModal } from "./SystemSupport";
import { StateBlock } from "./ui";

export type { PortalTabId };

const ActiveSessionsSheet = dynamic(
  () => import("@/components/layout/UserSecuritySheets").then((m) => m.ActiveSessionsSheet),
  { ssr: false },
);
const TwoFactorSecuritySheet = dynamic(
  () => import("@/components/layout/UserSecuritySheets").then((m) => m.TwoFactorSecuritySheet),
  { ssr: false },
);

const PortalTabLoading = () => <StateBlock loading error={null} />;
const PortalSearchDialog = dynamic(() => lazyChunk(() => import("./PortalSearch")), { ssr: false });

const DiaryTab = dynamic(() => lazyChunk(() => import("./DiaryTab")), { loading: PortalTabLoading });
const InspectionTab = dynamic(() => lazyChunk(() => import("./InspectionTab")), { loading: PortalTabLoading });
const LearnTab = dynamic(() => lazyChunk(() => import("./LearnTab")), { loading: PortalTabLoading });
const PlotsTab = dynamic(() => lazyChunk(() => import("./PlotsTab")), { loading: PortalTabLoading });
const StampsTab = dynamic(() => lazyChunk(() => import("./StampsTab")), { loading: PortalTabLoading });

/** Cổng dành cho hộ dân (tài khoản vai trò Nông dân). Cán bộ được chuyển về trang quản trị. */
export default function PortalApp({ initialTab = "home" }: { initialTab?: PortalTabId } = {}) {
  return (
    <PortalLangProvider>
      <PortalAppContent initialTab={initialTab} />
    </PortalLangProvider>
  );
}

function PortalAppContent({ initialTab }: { initialTab: PortalTabId }) {
  const router = useRouter();
  const { lang, t } = usePortalLang();
  const { status, session, logout, updateProfile, refreshSession } = useAuth();
  const isFarmerAuth = status === "authenticated" && session?.user.role === "farmer";
  const { data: overview } = useSharedQuery<PortalOverview>(isFarmerAuth ? portalPath("overview") : null);
  const { data: profile } = useSharedQuery<PortalProfile>(isFarmerAuth ? portalPath("profile") : null);
  const notifications = useSharedQuery<NotificationList>(isFarmerAuth ? NOTIFICATIONS_PATH : null);

  const [tab, setTab] = useState<PortalTabId>(() =>
    resolveClientPortalTab(initialTab, session?.user.id),
  );
  const [invalidClientUrl, setInvalidClientUrl] = useState<boolean>(() =>
    typeof window !== "undefined"
      ? resolveValidPortalRoute(new URLSearchParams(window.location.search)) === null
      : false,
  );
  const [profileOpen, setProfileOpen] = usePersistedState("portal:profile-open", false);
  const [supportOpen, setSupportOpen] = usePersistedState("portal:support-open", false);
  const [searchOpen, setSearchOpen] = usePersistedState("portal:search-open", false);
  const pendingSearchTargetRef = useRef<PortalSearchTarget | null>(null);
  const [navWheelOpen, setNavWheelOpen] = usePersistedState("portal:nav-open", false);
  const [notifOpen, setNotifOpen] = usePersistedState("portal:notif-open", false);
  const [selectedNotifId, setSelectedNotifId] = usePersistedState<number | null>(
    "portal:notif-selected-id",
    null,
    (v): v is number | null => v === null || (typeof v === "number" && Number.isInteger(v)),
  );
  const [selectedNotifSnapshot, setSelectedNotifSnapshot] = useState<AppNotification | null>(null);
  const setSelectedNotif = useCallback(
    (next: AppNotification | null) => {
      setSelectedNotifSnapshot(next);
      setSelectedNotifId(next ? next.id : null);
    },
    [setSelectedNotifId],
  );
  const [passwordOpen, setPasswordOpen] = usePersistedState("portal:password-open", false);
  const [twoFactorOpen, setTwoFactorOpen] = usePersistedState("portal:2fa-open", false);
  const [sessionsOpen, setSessionsOpen] = usePersistedState("portal:sessions-open", false);
  const [editAccountOpen, setEditAccountOpen] = usePersistedState("portal:edit-account-open", false);
  const [localAvatarOverride, setLocalAvatarOverride] = useState<string | null | undefined>(undefined);

  const activeUserId = session?.user.id ?? null;
  const [readKeysState, setReadKeysState] = useState<{ userId: number | null; keys: string[] }>(() => ({
    userId: activeUserId,
    keys: loadScopedReadKeys(activeUserId),
  }));
  const localReadKeys = useMemo(
    () => (readKeysState.userId === activeUserId ? readKeysState.keys : loadScopedReadKeys(activeUserId)),
    [activeUserId, readKeysState],
  );

  useEffect(() => {
    try {
      window.localStorage.removeItem(LEGACY_READ_NOTIFS_KEY);
    } catch {
      // ignore
    }
    const onClearAuth = () => {
      clearAllReadNotifStorage();
      setReadKeysState({ userId: null, keys: [] });
    };
    window.addEventListener(AUTH_LOGOUT_EVENT, onClearAuth);
    window.addEventListener(AUTH_EXPIRED_EVENT, onClearAuth);
    window.addEventListener(AUTH_SCOPE_CHANGED_EVENT, onClearAuth);
    return () => {
      window.removeEventListener(AUTH_LOGOUT_EVENT, onClearAuth);
      window.removeEventListener(AUTH_EXPIRED_EVENT, onClearAuth);
      window.removeEventListener(AUTH_SCOPE_CHANGED_EVENT, onClearAuth);
    };
  }, []);

  const rememberLocalReadKeys = useCallback(
    (keysToAdd: string[]) => {
      if (keysToAdd.length === 0 || !activeUserId) return;
      setReadKeysState((prev) => {
        const base = prev.userId === activeUserId ? prev.keys : loadScopedReadKeys(activeUserId);
        const merged = Array.from(new Set([...base, ...keysToAdd])).slice(-200);
        const storageKey = buildReadNotifsStorageKey(activeUserId);
        if (storageKey) {
          try {
            window.sessionStorage.setItem(storageKey, JSON.stringify(merged));
          } catch {
            // ignore storage quota errors
          }
        }
        return { userId: activeUserId, keys: merged };
      });
    },
    [activeUserId],
  );

  const openSupport = useCallback(() => setSupportOpen(true), [setSupportOpen]);
  const closeSupport = useCallback(() => setSupportOpen(false), [setSupportOpen]);

  const currentTabItem = useMemo(() => TABS.find((tItem) => tItem.id === tab) || TABS[0], [tab]);

  // Thao tác được yêu cầu từ ô tìm kiếm (ví dụ mở sẵn biểu mẫu ghi nhật ký). `nonce` tăng mỗi lần chọn
  // để tab được dựng lại và nhận thao tác mới, kể cả khi đang ở đúng tab đó.
  const [intent, setIntent] = useState<{ action?: PortalAction; nonce: number }>({ nonce: 0 });
  const tabRef = useRef<PortalTabId>(tab);

  useEffect(() => {
    tabRef.current = tab;
  }, [tab]);

  useEffect(() => {
    if (status !== "authenticated" || session?.user.role !== "farmer" || typeof window === "undefined") {
      return;
    }
    try {
      window.sessionStorage.setItem(WORKSPACE_ACTIVE_SESSION_KEY, "1");
    } catch {
      // ignore
    }
    const sp = new URLSearchParams(window.location.search);
    const initialParsed = resolveValidPortalRoute(sp);
    if (!initialParsed) {
      return;
    }

    const hasExplicitRouteParam = sp.has("tab") || sp.has("sub") || sp.has("view");
    let effectiveTab: PortalTabId = initialParsed.tab;
    let effectiveUrl = window.location.pathname + window.location.search + window.location.hash;

    if (!hasExplicitRouteParam) {
      const savedUrl = readWorkspaceUrl(PORTAL_LAST_URL_KEY, activeUserId);
      if (savedUrl) {
        const qIdx = savedUrl.indexOf("?");
        const savedSearch = qIdx >= 0 ? savedUrl.slice(qIdx) : "";
        const savedParsed = resolveValidPortalRoute(new URLSearchParams(savedSearch));
        if (savedParsed && (savedParsed.tab !== "home" || savedParsed.sub)) {
          effectiveTab = savedParsed.tab;
          effectiveUrl = savedUrl;
          replaceUrlPreservingState(savedUrl);
        }
      }
    }

    saveWorkspaceUrl(PORTAL_LAST_URL_KEY, effectiveUrl, activeUserId);

    if (effectiveTab !== tabRef.current) {
      startTransition(() => {
        setTab(effectiveTab);
      });
    }

    if (effectiveTab !== "home") {
      ensureRootEntryBeforeSubPage("/portal", effectiveUrl);
    }

    const onSync = () => {
      const parsed = resolveValidPortalRoute(new URLSearchParams(window.location.search));
      if (!parsed) {
        setInvalidClientUrl(true);
        return;
      }
      const syncedUrl = window.location.pathname + window.location.search + window.location.hash;
      saveWorkspaceUrl(PORTAL_LAST_URL_KEY, syncedUrl, activeUserId);
      const resolved: PortalTabId = parsed.tab;
      if (resolved !== tabRef.current) {
        startTransition(() => {
          setTab(resolved);
        });
        window.scrollTo({ top: 0, left: 0, behavior: "auto" });
      }
    };

    window.addEventListener(PUC_URL_SYNC_EVENT, onSync);
    return () => window.removeEventListener(PUC_URL_SYNC_EVENT, onSync);
  }, [status, session?.user.role, activeUserId]);

  const clearIntentAction = useCallback(() => {
    setIntent((prev) => (prev.action ? { nonce: prev.nonce } : prev));
  }, []);

  const navigate = useCallback(
    (next: PortalTabId, action?: PortalAction) => {
      setNavWheelOpen(false);
      const nextUrl = buildPortalTabUrl(next, action);
      const currentUrl =
        typeof window !== "undefined"
          ? `${window.location.pathname}${window.location.search}${window.location.hash}`
          : "";
      if (next !== tabRef.current || action || (currentUrl && nextUrl !== currentUrl)) {
        pushUrlNavigation(nextUrl);
      } else {
        replaceUrlPreservingState(nextUrl);
      }
      saveWorkspaceUrl(PORTAL_LAST_URL_KEY, nextUrl, activeUserId);
      setIntent((prev) =>
        action ? { action, nonce: prev.nonce + 1 } : prev.action ? { nonce: prev.nonce } : prev,
      );
      startTransition(() => {
        setTab(next);
      });
      window.scrollTo({ top: 0, left: 0, behavior: "auto" });
    },
    [activeUserId, setNavWheelOpen],
  );

  const handleSearchPick = useCallback(
    (target: PortalSearchTarget) => {
      if (target.kind === "global") {
        if (target.action === "notifications") setNotifOpen(true);
        else if (target.action === "profile") setProfileOpen(true);
        else if (target.action === "password") setPasswordOpen(true);
        else setSupportOpen(true);
        return;
      }
      setNavWheelOpen(false);
      const nextUrl = buildPortalTabUrl(target.tab, target.action);
      pushUrlNavigation(nextUrl);
      saveWorkspaceUrl(PORTAL_LAST_URL_KEY, nextUrl, activeUserId);
      setIntent((prev) => ({ action: target.action, nonce: prev.nonce + 1 }));
      startTransition(() => {
        setTab(target.tab);
      });
      window.scrollTo({ top: 0, left: 0, behavior: "auto" });
    },
    [activeUserId, setNavWheelOpen, setNotifOpen, setPasswordOpen, setProfileOpen, setSupportOpen],
  );

  const closeProfile = useCallback(() => {
    setProfileOpen(false);
  }, [setProfileOpen]);

  const toggleProfile = useCallback(() => {
    setProfileOpen((prev) => !prev);
  }, [setProfileOpen]);

  useEffect(() => {
    if (status === "anonymous") {
      if (hasPendingServerLogout()) return;
      if (typeof window !== "undefined" && window.location.pathname.startsWith("/portal")) {
        const directUrl = `${window.location.pathname}${window.location.search}`;
        const targetNext = directUrl !== "/portal" ? directUrl : null;
        router.replace(targetNext ? `/login?next=${encodeURIComponent(targetNext)}` : "/login");
      } else {
        router.replace("/login");
      }
    } else if (status === "authenticated" && session?.user.role !== "farmer") {
      router.replace("/admin");
    }
  }, [status, session, router]);

  useEffect(() => {
    document.documentElement.classList.remove("is-scrolling-down");
    document.documentElement.classList.add("pt-html");
    document.body.classList.add("pt-body");
    return () => {
      document.documentElement.classList.remove("pt-html", "is-scrolling-down");
      document.body.classList.remove("pt-body");
    };
  }, []);

  useRealtimeNotifications(status === "authenticated" && session?.user.role === "farmer");

  useEffect(() => {
    if (status !== "authenticated" || session?.user.role !== "farmer") return;
    let lastTriggerAt = 0;
    const onFocusOrVisible = () => {
      if (document.visibilityState !== "visible") return;
      const now = Date.now();
      if (now - lastTriggerAt < 3_000) return;
      lastTriggerAt = now;
      invalidateQueries(NOTIFICATIONS_PATH, portalPath("overview"));
    };
    const pollMs = isLowEndDevice() ? 90_000 : 60_000;
    const interval = window.setInterval(() => {
      if (document.visibilityState === "visible" && !isRealtimeStreamConnected()) {
        invalidateQueries(NOTIFICATIONS_PATH);
      }
    }, pollMs);
    window.addEventListener("focus", onFocusOrVisible);
    document.addEventListener("visibilitychange", onFocusOrVisible);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("focus", onFocusOrVisible);
      document.removeEventListener("visibilitychange", onFocusOrVisible);
    };
  }, [status, session?.user.role]);

  useEffect(() => {
    if (status !== "authenticated" || session?.user.role !== "farmer") return;
    const lowEnd = isLowEndDevice();
    const constrainedImg = isConstrainedImageMemory();

    // Ưu tiên nạp ngay gói Nhật ký (gồm biểu mẫu Ghi nhật ký + bộ chọn vật tư) và Thửa đất lên đầu,
    // sau đó nạp tuần tự từng tab còn lại lúc nhàn rỗi để mọi thiết bị (kể cả RAM ít) đều mở được ngoại tuyến.
    const loaders = [
      () => import("./DiaryTab"),
      () => import("./PlotsTab"),
      () => import("./StampsTab"),
      () => import("./InspectionTab"),
      () => import("./LearnTab"),
      () => import("./PlotMapModal"),
      () => import("./PortalSearch"),
    ];
    let cancelled = false;
    let timerId = 0;
    let idleId = 0;
    const ric =
      typeof window !== "undefined" && "requestIdleCallback" in window
        ? (window as Window & { requestIdleCallback: (cb: () => void, opts?: { timeout: number }) => number })
          .requestIdleCallback
        : null;
    const cic =
      typeof window !== "undefined" && "cancelIdleCallback" in window
        ? (window as Window & { cancelIdleCallback: (id: number) => void }).cancelIdleCallback
        : null;

    const warmCatalogThumbnailsFromCache = async () => {
      if (cancelled) return;
      const nav = navigator as Navigator & { connection?: { saveData?: boolean } };
      if (nav.connection?.saveData === true) return;
      try {
        const [{ getPesticideImage }, { DEFAULT_FERTILIZERS, getFertilizerImage }] = await Promise.all([
          import("./learn/pesticide-catalog"),
          import("./learn/fertilizer-catalog"),
        ]);
        if (cancelled) return;
        const pestPayload = peekPortalCachedData<ListResponse<PesticideDto> | PesticideDto[]>(
          "/pesticides?pageSize=500",
        );
        const fertPayload = peekPortalCachedData<ListResponse<FertilizerDto> | FertilizerDto[]>(
          "/fertilizers?pageSize=500",
        );
        const pestRows = Array.isArray(pestPayload) ? pestPayload : (pestPayload?.data ?? []);
        const fertRowsRaw = Array.isArray(fertPayload) ? fertPayload : (fertPayload?.data ?? []);
        const fertRows = fertRowsRaw.length > 0 ? fertRowsRaw : DEFAULT_FERTILIZERS;
        const catalogUrls = new Set<string>();
        for (const p of pestRows) {
          const raw = getPesticideImage(p);
          catalogUrls.add(resolveCatalogWebpSrc(raw) ?? raw);
        }
        for (const f of fertRows) {
          const raw = getFertilizerImage(f);
          catalogUrls.add(resolveCatalogWebpSrc(raw) ?? raw);
        }
        if (catalogUrls.size > 0) {
          warmStaticAssetUrlsOnDisk(Array.from(catalogUrls));
        }
      } catch {
        // Bỏ qua êm khi mạng chập chờn.
      }
    };

    const runStep = (idx: number) => {
      if (cancelled || idx >= loaders.length) return;
      if (typeof navigator !== "undefined" && navigator.onLine === false) return;
      const exec = () => {
        if (cancelled) return;
        loaders[idx]()
          .catch(() => { })
          .finally(() => {
            if (!cancelled) {
              timerId = window.setTimeout(() => runStep(idx + 1), lowEnd ? 480 : 240);
            }
          });
      };
      if (idx < 2) {
        exec();
      } else if (ric) {
        idleId = ric(exec, { timeout: 2200 });
      } else {
        timerId = window.setTimeout(exec, lowEnd ? 480 : 240);
      }
    };

    // Ngay sau khi khung Trang chủ vừa vẽ xong (~350ms):
    // 1. Lưu khung HTML /portal vào Service Worker SHELL_CACHE (phòng trường hợp vừa chuyển SPA từ /login sang và rớt mạng).
    // 2. Đệm trước 11 hình minh họa công việc xuống ổ đĩa (0 MB RAM giải mã; ưu tiên bản 288x288 tổng ~137 KB lên đầu).
    // 3. Kéo dữ liệu thông tin thiết yếu xuống IndexedDB + đệm tiếp ảnh vật tư BVTV / phân bón + nạp sẵn các gói JS tab.
    timerId = window.setTimeout(() => {
      if (cancelled) return;
      if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
        void navigator.serviceWorker.ready
          .then((reg) => {
            reg.active?.postMessage({ type: "WARM_PORTAL_SHELL" });
          })
          .catch(() => undefined);
      }
      warmStaticAssetUrlsOnDisk(getDiaryActivityPreloadUrls(!constrainedImg));
      runStep(0);
      void warmPortalEssentialOfflineCache().finally(() => {
        void warmCatalogThumbnailsFromCache();
      });
    }, lowEnd ? 450 : 300);

    return () => {
      cancelled = true;
      if (timerId) window.clearTimeout(timerId);
      if (idleId && cic) cic(idleId);
    };
  }, [status, session?.user.role]);

  const rawApiNotifItems = notifications.data?.data;
  const locallyMarkedUnreadCount = useMemo(() => {
    if (!rawApiNotifItems) return 0;
    return rawApiNotifItems.filter((n) => !n.readAt && localReadKeys.includes(`api:${n.id}`)).length;
  }, [rawApiNotifItems, localReadKeys]);
  const apiNotifItems = useMemo<AppNotification[]>(() => {
    const rawItems = rawApiNotifItems ?? [];
    return rawItems.map((n) =>
      n.readAt || !localReadKeys.includes(`api:${n.id}`)
        ? n
        : { ...n, readAt: new Date().toISOString() },
    );
  }, [rawApiNotifItems, localReadKeys]);
  const fallbackNotifItems = useMemo<Array<AppNotification & { _readKey: string }>>(() => {
    if (apiNotifItems.length > 0) return [];
    const reminders = (overview?.reminders ?? []).filter((r) => r.kind !== "training");
    return reminders.map((r, idx) => {
      const id = -(idx + 1);
      const readKey = hashReminderReadKey(r.kind, r.title, r.date);
      const isRead = localReadKeys.includes(readKey);
      const prefix =
        r.kind === "violation" || r.kind === "journal"
          ? "Cảnh báo vi phạm: "
          : r.kind === "schedule"
            ? "Lịch kiểm tra: "
            : "";
      const title = prefix && !r.title.startsWith(prefix) ? `${prefix}${r.title}` : r.title;
      return {
        id,
        _readKey: readKey,
        kind: (r.kind === "journal" || r.kind === "isolation" ? "violation" : r.kind) as AppNotification["kind"],
        title,
        body: r.detail ?? null,
        link: `/portal?tab=${r.tab}`,
        readAt: isRead ? new Date().toISOString() : null,
        createdAt: r.date ?? new Date().toISOString(),
      };
    });
  }, [apiNotifItems.length, overview?.reminders, localReadKeys]);

  const notifItems = useMemo<Array<AppNotification & { _readKey?: string }>>(
    () => (apiNotifItems.length > 0 ? apiNotifItems : fallbackNotifItems),
    [apiNotifItems, fallbackNotifItems],
  );
  const selectedNotif = useMemo<AppNotification | null>(() => {
    if (selectedNotifId === null) return null;
    return (
      notifItems.find((n) => n.id === selectedNotifId) ??
      (selectedNotifSnapshot?.id === selectedNotifId ? selectedNotifSnapshot : null)
    );
  }, [notifItems, selectedNotifId, selectedNotifSnapshot]);
  const unreadNotifItems = useMemo(() => notifItems.filter((n) => !n.readAt), [notifItems]);
  const readNotifItems = useMemo(() => notifItems.filter((n) => Boolean(n.readAt)), [notifItems]);
  const portalTabBadges = useMemo<Partial<Record<PortalTabId, number>>>(() => {
    const counts: Partial<Record<PortalTabId, number>> = {};
    for (const item of unreadNotifItems) {
      const targetTab = classifyPortalNotification(item);
      if (!targetTab) continue;
      counts[targetTab] = (counts[targetTab] ?? 0) + 1;
    }
    return counts;
  }, [unreadNotifItems]);

  const acknowledgePortalTab = useCallback(
    (targetTab: PortalTabId) => {
      const localKeys: string[] = [];
      const apiIds: number[] = [];
      for (const item of unreadNotifItems) {
        if (classifyPortalNotification(item) !== targetTab) continue;
        if (item.id < 0) {
          if (item._readKey) localKeys.push(item._readKey);
        } else {
          localKeys.push(`api:${item.id}`);
          apiIds.push(item.id);
        }
      }
      if (localKeys.length > 0) {
        rememberLocalReadKeys(localKeys);
      }
      if (apiIds.length > 0) {
        void markNotificationsReadBatch(apiIds, { syncPortalOverview: true });
      }
    },
    [unreadNotifItems, rememberLocalReadKeys],
  );

  const acknowledgedPortalTabRef = useRef<PortalTabId | null>(null);
  const acknowledgePortalTabRef = useRef(acknowledgePortalTab);
  useEffect(() => {
    acknowledgePortalTabRef.current = acknowledgePortalTab;
  }, [acknowledgePortalTab]);

  useEffect(() => {
    acknowledgedPortalTabRef.current = null;
  }, [tab]);

  const hasLoadedPortalNotifs = notifications.data !== null || Boolean(overview);
  useEffect(() => {
    if (!isFarmerAuth || !hasLoadedPortalNotifs) return;
    const tryAck = () => {
      if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
      if (acknowledgedPortalTabRef.current === tab) return;
      acknowledgedPortalTabRef.current = tab;
      acknowledgePortalTabRef.current(tab);
    };
    tryAck();
    if (acknowledgedPortalTabRef.current === tab || typeof document === "undefined") return;
    document.addEventListener("visibilitychange", tryAck);
    window.addEventListener("focus", tryAck);
    return () => {
      document.removeEventListener("visibilitychange", tryAck);
      window.removeEventListener("focus", tryAck);
    };
  }, [isFarmerAuth, hasLoadedPortalNotifs, tab]);

  if (invalidClientUrl) {
    notFound();
  }

  if (status === "loading") {
    return <PageSkeleton label="Đang kiểm tra phiên đăng nhập…" />;
  }

  if (status !== "authenticated" || session?.user.role !== "farmer") {
    return null;
  }

  const profHousehold = profile?.household ?? overview?.household;
  const profAccount = profile?.account;
  const displayName = profHousehold?.name || profAccount?.fullName || session?.user.fullName || "Hộ thành viên";
  const linkedEmail = profAccount?.email ?? session?.user.email ?? null;
  const serverAvatarUrl = profile?.household?.avatarUrl ?? overview?.household?.avatarUrl ?? null;
  const rawAvatarUrl = localAvatarOverride !== undefined ? localAvatarOverride : serverAvatarUrl;
  const avatarUrl = isSafeMediaUrl(rawAvatarUrl) ? rawAvatarUrl : null;
  const initials = computeDisplayInitials(displayName);

  const unreadCount =
    apiNotifItems.length > 0 && typeof notifications.data?.unread === "number"
      ? Math.max(unreadNotifItems.length, notifications.data.unread - locallyMarkedUnreadCount)
      : !notifications.data && typeof overview?.stats?.unreadNotifications === "number"
        ? overview.stats.unreadNotifications
        : unreadNotifItems.length;

  const readCount =
    apiNotifItems.length > 0 && typeof notifications.data?.read === "number"
      ? Math.max(readNotifItems.length, notifications.data.read + locallyMarkedUnreadCount)
      : readNotifItems.length;

  const handleOpenNotificationDetail = (item: AppNotification & { _readKey?: string }) => {
    if (!item.readAt) {
      if (item.id < 0) {
        if (item._readKey) rememberLocalReadKeys([item._readKey]);
      } else {
        rememberLocalReadKeys([`api:${item.id}`]);
        void markNotificationsReadBatch([item.id], { syncPortalOverview: true });
      }
    }
    setSelectedNotif(item);
  };

  const handleNavigateNotificationTarget = (item: AppNotification) => {
    const rawLink = (item.link || "").trim();
    if (item.kind === "system") {
      const lowerTitle = (item.title || "").toLowerCase();
      if (lowerTitle.includes("xác thực 2 lớp") || lowerTitle.includes("otp")) {
        setTwoFactorOpen(true);
        return;
      }
      if (rawLink === "/login" || lowerTitle.includes("phiên đăng nhập")) {
        setSessionsOpen(true);
        return;
      }
      if (rawLink.startsWith("/portal")) {
        setSelectedNotif(null);
        setNotifOpen(false);
        const target = resolveNotificationTarget(item);
        navigate(target.tab, target.action);
        return;
      }
      if (rawLink.startsWith("/#") || rawLink.startsWith("/gioi-thieu")) {
        resetOverlayHistoryOnRouteLeave();
        const introTarget = rawLink.startsWith("/#")
          ? `${INTRO_PATH}${rawLink.slice(1)}`
          : rawLink;
        router.push(introTarget);
        return;
      }
      const shortcut = inferBroadcastShortcut(item);
      if (shortcut) {
        setSelectedNotif(null);
        setNotifOpen(false);
        navigate(shortcut.tab);
      }
      return;
    }
    const target = resolveNotificationTarget(item);
    setSelectedNotif(null);
    setNotifOpen(false);
    navigate(target.tab, target.action);
  };

  return (
    <div className="pt-app">
      <header className="pt-topbar">
        <div className="pt-topbar-inner">
          <Link
            href={INTRO_PATH}
            className="pt-brand"
            aria-label="HTX Cư Né - về trang giới thiệu"
            title="Về trang giới thiệu"
            onClick={() => resetOverlayHistoryOnRouteLeave()}
          >
            <span className="pt-brand-mark" aria-hidden="true">
              <Image src="/newlogo.png" alt="" width={32} height={32} />
            </span>
            <div className="pt-brand-text">
              <strong>HTX Cư Né</strong>
              <span>Cổng hộ dân</span>
            </div>
          </Link>

          <div className="pt-mobile-tab-title" aria-live="polite">
            <span className="pt-mobile-tab-name">{t(currentTabItem.label)}</span>
          </div>

          <nav className="pt-tabs" aria-label={t("Chức năng")}>
            {TABS.map((item) => {
              const Icon = item.icon;
              const tabBadge = portalTabBadges[item.id] ?? 0;
              return (
                <button
                  key={item.id}
                  id={`portal-tab-${item.id}`}
                  type="button"
                  className={`pt-tab ${tab === item.id ? "active" : ""}`}
                  aria-current={tab === item.id ? "page" : undefined}
                  onClick={() => {
                    acknowledgePortalTab(item.id);
                    navigate(item.id);
                  }}
                >
                  <Icon aria-hidden="true" />
                  <span>{t(item.label)}</span>
                  {tabBadge > 0 && (
                    <span className="pt-tab-badge">{tabBadge > 99 ? "99+" : tabBadge}</span>
                  )}
                </button>
              );
            })}
          </nav>

          <div className="pt-topbar-profile" style={{ gap: 8 }}>
            <button
              id="portal-notifications-toggle"
              type="button"
              className="pt-notif-btn"
              onClick={() => {
                setSelectedNotif(null);
                setNotifOpen(true);
                invalidateQueries(NOTIFICATIONS_PATH);
              }}
              aria-expanded={notifOpen}
              aria-haspopup="dialog"
              aria-label={unreadCount > 0 ? `Thông báo (${unreadCount} chưa đọc)` : "Thông báo"}
              title="Thông báo"
            >
              <RadialPngIcon src="/bell.png" size={18} />
              {unreadCount > 0 && (
                <span className="pt-notif-badge">{unreadCount > 99 ? "99+" : unreadCount}</span>
              )}
            </button>

            <button
              id="portal-search-toggle"
              type="button"
              className="pt-notif-btn pt-search-btn is-desktop"
              onClick={() => setSearchOpen(true)}
              aria-expanded={searchOpen}
              aria-haspopup="dialog"
              aria-label={t("Tìm chức năng")}
              title={t("Tìm chức năng")}
            >
              <RadialPngIcon src="/search.png" size={18} />
            </button>

            <button
              id="portal-profile-toggle"
              type="button"
              className={`pt-avatar-btn ${profileOpen ? "is-active" : ""}`}
              onClick={toggleProfile}
              aria-expanded={profileOpen}
              aria-haspopup="dialog"
              title={`Hồ sơ: ${displayName}`}
              data-no-translate="true"
            >
              <span className="pt-avatar">
                {avatarUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={avatarUrl} alt={displayName} className="pt-avatar-img" loading="lazy" decoding="async" />
                ) : (
                  initials
                )}
              </span>
            </button>
          </div>

          <div className="pt-topbar-nav">
            <button
              id="portal-search-toggle-mobile"
              type="button"
              className="pt-notif-btn pt-search-btn is-mobile"
              onClick={() => setSearchOpen(true)}
              aria-expanded={searchOpen}
              aria-haspopup="dialog"
              aria-label={t("Tìm chức năng")}
              title={t("Tìm chức năng")}
            >
              <RadialPngIcon src="/search.png" size={18} />
            </button>
            <button
              id="portal-radial-toggle"
              type="button"
              className={`pt-nav-btn ${navWheelOpen ? "is-active" : ""}`}
              onClick={() => setNavWheelOpen((value) => !value)}
              aria-expanded={navWheelOpen}
              aria-controls="portal-radial-drawer"
              title="Mở menu điều hướng"
              aria-label="Mở menu điều hướng"
            >
              <PublicIcon src="/menu.png" size={20} className="pt-nav-icon pt-nav-menu-icon" />
            </button>
          </div>
        </div>
      </header>

      <main className="pt-main">
        <OfflineSyncBar />
        <div key={`${tab}-${intent.nonce}-${lang}`} className="pt-tab-pane is-active">
          {tab === "home" && <HomeTab onNavigate={navigate} />}
          {tab === "plots" && <PlotsTab />}
          {tab === "diary" && (
            <DiaryTab initialAction={intent.action} onConsumeAction={clearIntentAction} />
          )}
          {tab === "stamps" && <StampsTab overview={overview} />}
          {tab === "inspection" && <InspectionTab />}
          {tab === "learn" && <LearnTab initialAction={intent.action} />}
          <SupportFooter onOpen={openSupport} />
        </div>
      </main>

      {searchOpen && (
        <PortalSearchDialog
          onClose={() => {
            setSearchOpen(false);
            const target = pendingSearchTargetRef.current;
            pendingSearchTargetRef.current = null;
            if (target) handleSearchPick(target);
          }}
          onPick={(target) => {
            if (target.kind === "global") {
              handleSearchPick(target);
              return;
            }
            pendingSearchTargetRef.current = target;
          }}
        />
      )}

      {profileOpen && (
        <PortalProfileDrawerSheet
          profile={profile}
          overview={overview}
          displayName={displayName}
          initials={initials}
          avatarUrl={avatarUrl}
          linkedEmail={linkedEmail}
          twoFactorEnabled={Boolean(session?.user.twoFactorEnabled)}
          onAvatarOverrideChange={setLocalAvatarOverride}
          onClose={closeProfile}
          onOpenTwoFactor={() => setTwoFactorOpen(true)}
          onOpenSessions={() => setSessionsOpen(true)}
          onOpenEditAccount={() => setEditAccountOpen(true)}
          onOpenChangePassword={() => setPasswordOpen(true)}
          onLogout={() => void logout()}
        />
      )}

      {notifOpen && (
        <PortalNotificationsDrawerSheet
          notifItems={notifItems}
          unreadNotifItems={unreadNotifItems}
          readNotifItems={readNotifItems}
          unreadCount={unreadCount}
          readCount={readCount}
          apiNotifItems={apiNotifItems}
          fallbackNotifItems={fallbackNotifItems}
          loading={notifications.loading}
          error={notifications.error}
          selectedNotif={selectedNotif}
          onSelectNotif={setSelectedNotif}
          onOpenNotifDetail={handleOpenNotificationDetail}
          onNavigateNotifTarget={handleNavigateNotificationTarget}
          rememberLocalReadKeys={rememberLocalReadKeys}
          onClose={() => setNotifOpen(false)}
        />
      )}

      {editAccountOpen && (
        <PortalEditAccountSheet
          initialFullName={profAccount?.fullName || session?.user.fullName || displayName}
          linkedEmail={linkedEmail}
          updateProfile={updateProfile}
          onClose={() => setEditAccountOpen(false)}
        />
      )}

      {twoFactorOpen && (
        <TwoFactorSecuritySheet
          enabled={Boolean(session?.user.twoFactorEnabled)}
          onClose={() => setTwoFactorOpen(false)}
          onChanged={refreshSession}
        />
      )}

      {sessionsOpen && (
        <ActiveSessionsSheet
          onClose={() => setSessionsOpen(false)}
          onRevokedCurrent={async () => {
            setSessionsOpen(false);
            setProfileOpen(false);
            setNotifOpen(false);
            setSearchOpen(false);
            await logout();
          }}
        />
      )}

      {passwordOpen && (
        <PortalChangePasswordSheet
          onSuccess={() => {
            toast.exit(t("Đã đổi mật khẩu, vui lòng đăng nhập lại"));
            setPasswordOpen(false);
            setProfileOpen(false);
            setSearchOpen(false);
            void logout();
          }}
          onClose={() => setPasswordOpen(false)}
        />
      )}

      <SystemSupportModal
        open={supportOpen}
        onClose={closeSupport}
      />

      <RadialNavWheel
        currentTab={tab}
        badges={portalTabBadges}
        onSelectTab={(nextTab) => {
          acknowledgePortalTab(nextTab);
          navigate(nextTab);
        }}
        open={navWheelOpen}
        onClose={() => setNavWheelOpen(false)}
      />
    </div>
  );
}
