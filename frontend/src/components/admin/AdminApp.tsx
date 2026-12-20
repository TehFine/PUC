"use client";

import { startTransition, useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { notFound, useRouter } from "next/navigation";
import {
  AdminHeaderSlotProvider,
  type AdminDesktopHeaderSlots,
} from "@/components/admin/AdminHeaderSlots";
import { hasPendingServerLogout, useAuth } from "@/components/auth/AuthProvider";
import { hasPendingShowPlotCode } from "@/components/admin/shared/counts-events";
import { WORKSPACE_ACTIVE_SESSION_KEY } from "@/components/landing/AutoEnter";
import Sidebar from "@/components/layout/Sidebar";
import UserMenu from "@/components/layout/UserMenu";
import {
  isDataSaverNetwork,
  MAP_CENTER,
  preconnectMapTileOrigins,
  warmSatelliteTilesAt,
} from "@/components/map/map-layers";
import Dashboard from "@/components/sections/Dashboard";
import OfflineSyncBar from "@/components/ui/OfflineSyncBar";
import ResponsiveTables from "@/components/ui/ResponsiveTables";
import { MapSkeleton, PageSkeleton, SkeletonCards, SkeletonStats } from "@/components/ui/Skeleton";
import { prefetchApi } from "@/hooks/use-api";
import {
  ADMIN_LAST_URL_KEY,
  clearPersistedUiValue,
  ensureRootEntryBeforeSubPage,
  PUC_URL_SYNC_EVENT,
  pushUrlNavigation,
  readWorkspaceUrl,
  replaceUrlPreservingState,
  saveWorkspaceUrl,
} from "@/lib/back-navigation";
import { lazyChunk } from "@/lib/lazy-chunk";
import { acknowledgeAdminScope, useAutoAcknowledgeAdminScope } from "@/lib/notification-badges";
import { useRealtimeNotifications } from "@/lib/realtime-notifications";
import { resolveValidAdminRoute, type SectionId } from "@/lib/route-validation";
import { syncViewportTopSurfaceColor } from "@/lib/popup-motion";
import { resetLockedScrollPosition } from "@/lib/scroll-lock";
import "@/components/portal/portal.css";

const TabLoading = () => (
  <div style={{ padding: "8px 0" }}>
    <SkeletonStats count={4} label="Đang tải dữ liệu…" />
    <div style={{ height: 14 }} />
    <SkeletonCards count={2} showSpinner={false} />
  </div>
);

const Households = dynamic(() => lazyChunk(() => import("@/components/sections/Households")), { loading: TabLoading });
const Approval = dynamic(() => lazyChunk(() => import("@/components/sections/Approval")), { loading: TabLoading });
const Journal = dynamic(() => lazyChunk(() => import("@/components/sections/Journal")), { loading: TabLoading });
const Testing = dynamic(() => lazyChunk(() => import("@/components/sections/Testing")), { loading: TabLoading });
const Harvest = dynamic(() => lazyChunk(() => import("@/components/sections/Harvest")), { loading: TabLoading });
const Catalog = dynamic(() => lazyChunk(() => import("@/components/sections/Catalog")), { loading: TabLoading });
const SystemSettings = dynamic(() => lazyChunk(() => import("@/components/sections/SystemSettings")), { loading: TabLoading });

const Zones = dynamic(() => lazyChunk(() => import("@/components/sections/Zones")), {
  ssr: false,
  loading: () => <MapSkeleton />,
});
const Communications = dynamic(() => lazyChunk(() => import("@/components/sections/Communications")), { ssr: false, loading: TabLoading });
const Reports = dynamic(() => lazyChunk(() => import("@/components/sections/Reports")), { ssr: false, loading: TabLoading });

const SECTION_TITLES: Record<SectionId, string> = {
  dashboard: "Tổng quan",
  households: "Nông hộ",
  zones: "Vùng trồng",
  approval: "Hồ sơ",
  journal: "Nhật ký",
  testing: "Kiểm nghiệm",
  harvest: "Lô hàng",
  reports: "Báo cáo",
  catalog: "Danh mục",
  system: "Hệ thống",
  news: "Truyền thông",
};

const SECTION_RESOURCE: Record<SectionId, string> = {
  dashboard: "dashboard",
  households: "households",
  zones: "plots",
  approval: "approvals",
  journal: "journal",
  testing: "testing",
  harvest: "harvest",
  reports: "reports",
  catalog: "pesticides",
  system: "accounts",
  news: "news",
};

const ALL_SECTIONS: SectionId[] = [
  "dashboard",
  "households",
  "zones",
  "journal",
  "reports",
  "testing",
  "harvest",
  "news",
  "approval",
  "catalog",
  "system",
];

const LAST_NON_ZONES_SECTION_KEY = "puc:admin-last-non-zones";

function isSectionId(raw: string | null): raw is SectionId {
  return Boolean(raw && Object.prototype.hasOwnProperty.call(SECTION_TITLES, raw));
}

function resolveClientAdminSection(serverSection: SectionId, userId?: number | null): SectionId {
  if (typeof window === "undefined") return serverSection;
  const sp = new URLSearchParams(window.location.search);
  const parsed = resolveValidAdminRoute(sp);
  if (!parsed) return serverSection;
  if (sp.has("section") || sp.has("sub") || sp.has("tab")) {
    return parsed.section;
  }
  const savedUrl = readWorkspaceUrl(ADMIN_LAST_URL_KEY, userId);
  if (savedUrl) {
    const qIdx = savedUrl.indexOf("?");
    const savedSearch = qIdx >= 0 ? savedUrl.slice(qIdx) : "";
    const savedParsed = resolveValidAdminRoute(new URLSearchParams(savedSearch));
    if (savedParsed) {
      return savedParsed.section;
    }
  }
  return parsed.section;
}

export default function AdminApp({ initialSection }: { initialSection: SectionId }) {
  const router = useRouter();
  const { status, session, can } = useAuth();
  const [subtabsEl, setSubtabsEl] = useState<HTMLDivElement | null>(null);
  const [actionsEl, setActionsEl] = useState<HTMLDivElement | null>(null);
  const [searchEl, setSearchEl] = useState<HTMLDivElement | null>(null);
  const [sidebarUtilityEl, setSidebarUtilityEl] = useState<HTMLDivElement | null>(null);
  const [sidebarAccountEl, setSidebarAccountEl] = useState<HTMLDivElement | null>(null);
  const headerSlots = useMemo<AdminDesktopHeaderSlots>(
    () => ({ subtabsEl, actionsEl, searchEl, sidebarUtilityEl, sidebarAccountEl }),
    [subtabsEl, actionsEl, searchEl, sidebarUtilityEl, sidebarAccountEl],
  );
  const [active, setActive] = useState<SectionId>(() =>
    resolveClientAdminSection(initialSection, session?.user.id),
  );
  const [lastNonZones, setLastNonZones] = useState<SectionId>(() => {
    const resolved = resolveClientAdminSection(initialSection, session?.user.id);
    if (resolved !== "zones") return resolved;
    if (typeof window !== "undefined") {
      try {
        const saved = window.sessionStorage.getItem(LAST_NON_ZONES_SECTION_KEY);
        if (isSectionId(saved) && saved !== "zones") return saved;
      } catch {
        // ignore
      }
    }
    return "dashboard";
  });
  const [invalidClientUrl, setInvalidClientUrl] = useState<boolean>(() =>
    typeof window !== "undefined"
      ? resolveValidAdminRoute(new URLSearchParams(window.location.search)) === null
      : false,
  );
  const activeRef = useRef<SectionId>(active);
  const lastNonZonesRef = useRef<SectionId>(lastNonZones);
  const activeUserId = session?.user.id ?? null;
  const isFarmer = session?.user.role === "farmer";
  useRealtimeNotifications(status === "authenticated" && !isFarmer);
  const canReadAdminSection = useCallback(
    (sec: SectionId): boolean => {
      if (sec === "testing") {
        return can("testing", "read") || can("schedule", "read") || can("minutes", "read");
      }
      if (sec === "approval") {
        return can("approvals", "read") || can("registrations", "read");
      }
      if (sec === "news") {
        return can("news", "read") || can("system-alerts", "read");
      }
      const res = SECTION_RESOURCE[sec];
      return !res || can(res, "read");
    },
    [can],
  );
  const directSectionScope: SectionId | null =
    active === "households" ||
      active === "zones" ||
      active === "news" ||
      active === "reports"
      ? active
      : null;
  useAutoAcknowledgeAdminScope(directSectionScope);

  useEffect(() => {
    activeRef.current = active;
    if (active !== "zones") {
      lastNonZonesRef.current = active;
      try {
        window.sessionStorage.setItem(LAST_NON_ZONES_SECTION_KEY, active);
      } catch {
        // ignore
      }
    }
  }, [active]);

  useEffect(() => {
    if (status !== "authenticated" || isFarmer || typeof window === "undefined") return;
    if (active === "zones") {
      resetLockedScrollPosition(0, 0);
    }
    syncViewportTopSurfaceColor(true);
    const raf = window.requestAnimationFrame(() => {
      if (active === "zones") {
        resetLockedScrollPosition(0, 0);
      }
      syncViewportTopSurfaceColor(true);
    });
    return () => window.cancelAnimationFrame(raf);
  }, [status, isFarmer, active]);

  useEffect(() => {
    if (status === "anonymous") {
      if (hasPendingServerLogout()) return;
      if (typeof window !== "undefined" && window.location.pathname.startsWith("/admin")) {
        const directUrl = `${window.location.pathname}${window.location.search}`;
        const targetNext = directUrl !== "/admin" ? directUrl : null;
        router.replace(targetNext ? `/login?next=${encodeURIComponent(targetNext)}` : "/login");
      } else {
        router.replace("/login");
      }
    } else if (status === "authenticated" && isFarmer) {
      router.replace("/portal");
    }
  }, [status, isFarmer, router]);

  useEffect(() => {
    if (status !== "authenticated" || isFarmer || typeof window === "undefined") return;
    try {
      window.sessionStorage.setItem(WORKSPACE_ACTIVE_SESSION_KEY, "1");
    } catch {
      // ignore
    }

    const sp = new URLSearchParams(window.location.search);
    const parsed = resolveValidAdminRoute(sp);
    if (!parsed) {
      return;
    }

    const hasExplicitRouteParam = sp.has("section") || sp.has("sub") || sp.has("tab");
    let effectiveSection = parsed.section;
    let effectiveUrl = window.location.pathname + window.location.search + window.location.hash;

    if (!hasExplicitRouteParam) {
      const savedUrl = readWorkspaceUrl(ADMIN_LAST_URL_KEY, activeUserId);
      if (savedUrl) {
        const qIdx = savedUrl.indexOf("?");
        const savedSearch = qIdx >= 0 ? savedUrl.slice(qIdx) : "";
        const savedParsed = resolveValidAdminRoute(new URLSearchParams(savedSearch));
        if (savedParsed && (savedParsed.section !== "dashboard" || savedParsed.sub)) {
          effectiveSection = savedParsed.section;
          effectiveUrl = savedUrl;
          replaceUrlPreservingState(savedUrl);
        }
      }
    }

    saveWorkspaceUrl(ADMIN_LAST_URL_KEY, effectiveUrl, activeUserId);

    if (effectiveSection !== activeRef.current) {
      startTransition(() => {
        setActive(effectiveSection);
        if (effectiveSection !== "zones") {
          setLastNonZones(effectiveSection);
        }
      });
    }

    if (effectiveSection !== "dashboard") {
      ensureRootEntryBeforeSubPage("/admin", effectiveUrl);
    }

    const onSync = () => {
      const nextParsed = resolveValidAdminRoute(new URLSearchParams(window.location.search));
      if (!nextParsed) {
        setInvalidClientUrl(true);
        return;
      }
      const syncedUrl = window.location.pathname + window.location.search + window.location.hash;
      saveWorkspaceUrl(ADMIN_LAST_URL_KEY, syncedUrl, activeUserId);
      if (nextParsed.section !== activeRef.current) {
        if (
          (activeRef.current === "zones" && nextParsed.section !== "zones") ||
          (nextParsed.section === "zones" && !hasPendingShowPlotCode())
        ) {
          clearPersistedUiValue("admin:map:selected-plot");
          clearPersistedUiValue("admin:zones:sheet");
          clearPersistedUiValue("admin:zones:active-zone");
        }
        startTransition(() => {
          setActive(nextParsed.section);
          if (nextParsed.section !== "zones") {
            setLastNonZones(nextParsed.section);
          }
        });
        resetLockedScrollPosition(0, 0);
      }
    };

    window.addEventListener(PUC_URL_SYNC_EVENT, onSync);
    return () => window.removeEventListener(PUC_URL_SYNC_EVENT, onSync);
  }, [status, isFarmer, activeUserId]);

  const navigate = useCallback(
    (id: SectionId) => {
      if (
        id === "households" ||
        id === "zones" ||
        id === "news" ||
        id === "reports"
      ) {
        acknowledgeAdminScope(id);
      }
      if (
        (activeRef.current === "zones" && id !== "zones") ||
        (id === "zones" && !hasPendingShowPlotCode())
      ) {
        clearPersistedUiValue("admin:map:selected-plot");
        clearPersistedUiValue("admin:zones:sheet");
        clearPersistedUiValue("admin:zones:active-zone");
      }
      const nextUrl = id === "dashboard" ? "/admin" : `/admin?section=${encodeURIComponent(id)}`;
      const currentUrl =
        typeof window !== "undefined"
          ? `${window.location.pathname}${window.location.search}${window.location.hash}`
          : "";
      if (id !== activeRef.current || (currentUrl && nextUrl !== currentUrl)) {
        pushUrlNavigation(nextUrl);
      } else {
        replaceUrlPreservingState(nextUrl);
      }
      saveWorkspaceUrl(ADMIN_LAST_URL_KEY, nextUrl, activeUserId);
      startTransition(() => {
        setActive(id);
        if (id !== "zones") {
          setLastNonZones(id);
        }
      });
      resetLockedScrollPosition(0, 0);
    },
    [activeUserId],
  );

  const handleBackFromZones = useCallback(() => {
    const target = lastNonZonesRef.current !== "zones" ? lastNonZonesRef.current : "dashboard";
    navigate(target);
  }, [navigate]);

  useEffect(() => {
    if (status !== "authenticated" || isFarmer || typeof window === "undefined") return;
    if (!can("plots", "read")) return;
    preconnectMapTileOrigins();
    if (isDataSaverNetwork()) return;

    const timer = window.setTimeout(() => {
      prefetchApi("/plots");
      void import("@/components/sections/Zones");
      void import("@/components/sections/Reports");
      void import("@/components/sections/Households");
      void import("@/components/sections/Journal");
      void import("@/components/sections/Testing");
      void import("@/components/sections/Harvest");
      void import("@/components/sections/Catalog");
      warmSatelliteTilesAt(MAP_CENTER[0], MAP_CENTER[1], 13);
    }, 450);
    return () => window.clearTimeout(timer);
  }, [status, isFarmer, can]);

  const renderSection = () => {
    if (!canReadAdminSection(active)) {
      const fallbackSection =
        ALL_SECTIONS.find((sec) => canReadAdminSection(sec)) ?? "dashboard";
      return (
        <div
          className="card"
          style={{
            maxWidth: 520,
            margin: "28px auto",
            padding: "24px",
            textAlign: "center",
            borderRadius: "var(--r-lg)",
            border: "none",
          }}
        >
          <h2 style={{ fontSize: 16, fontWeight: 600, color: "#14372f", margin: "0 0 14px" }}>
            Không có quyền xem
          </h2>
          <div style={{ display: "flex", justifyContent: "center" }}>
            <button type="button" className="btn btn-primary" onClick={() => navigate(fallbackSection)}>
              Về {SECTION_TITLES[fallbackSection]}
            </button>
          </div>
        </div>
      );
    }

    switch (active) {
      case "dashboard":
        return <Dashboard />;
      case "households":
        return <Households />;
      case "zones":
        return <Zones />;
      case "approval":
        return <Approval />;
      case "journal":
        return <Journal />;
      case "testing":
        return <Testing />;
      case "harvest":
        return <Harvest />;
      case "reports":
        return <Reports />;
      case "catalog":
        return <Catalog />;
      case "system":
        return <SystemSettings />;
      case "news":
        return <Communications />;
    }
  };

  if (invalidClientUrl) {
    notFound();
  }

  if (status === "loading") {
    return <PageSkeleton label="Đang tải trang…" />;
  }

  if (status !== "authenticated" || isFarmer) {
    return null;
  }

  return (
    <AdminHeaderSlotProvider slots={headerSlots}>
      <div className={`app-shell${active === "zones" ? " is-zones" : ""}`}>
        <ResponsiveTables />
        <div className="app-header">
          <Sidebar
            active={active}
            onNavigate={navigate}
            onSidebarUtilityRef={setSidebarUtilityEl}
            onSidebarAccountRef={setSidebarAccountEl}
          />
          <div className="finder-header-bar">
            <div className="finder-header-left">
              <h1 className="finder-header-title">{SECTION_TITLES[active] ?? "Tổng quan"}</h1>
            </div>

            <div className="finder-header-toolbar">
              <div ref={setSearchEl} className="finder-slot finder-slot-search" />
              <div ref={setActionsEl} className="finder-slot finder-slot-actions" />
              <UserMenu
                isZones={active === "zones"}
                onBackFromZones={handleBackFromZones}
                backTitle={`Quay lại ${SECTION_TITLES[lastNonZones] ?? "trang trước"}`}
              />
            </div>
          </div>

          <div className="mobile-header-title is-scrolled" aria-live="polite">
            <span>{SECTION_TITLES[active] ?? "Tổng quan"}</span>
          </div>
        </div>
        <div className="main-content">
          <div className="content-area">
            <div ref={setSubtabsEl} className="finder-subtabs-dock" />
            <OfflineSyncBar />
            {renderSection()}
          </div>
        </div>
      </div>
    </AdminHeaderSlotProvider>
  );
}
