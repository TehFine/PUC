"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FinderActionsPortal } from "@/components/admin/AdminHeaderSlots";
import { useAuth } from "@/components/auth/AuthProvider";
import { ADMIN_SHOW_PLOT_EVENT, hasPendingShowPlotCode } from "@/components/admin/shared/counts-events";
import MapView, { type PendingPlotAction } from "@/components/map/MapView";
import { useSheetSwipe } from "@/components/portal/use-sheet-swipe";
import { CloseCircleIcon } from "@/components/ui/CloseCircleIcon";
import AllPlotsCard from "@/components/zones/AllPlotsCard";
import PlotsTable from "@/components/zones/PlotsTable";
import ZoneDetailCard from "@/components/zones/ZoneDetailCard";
import ZoneSourceCard from "@/components/zones/ZoneSourceCard";
import ZonesOverviewCard from "@/components/zones/ZonesOverviewCard";
import { buildZoneRows, summarizePlots } from "@/components/zones/zone-data";
import { canRedrawPlotShapeByRole } from "@/constants/roles";
import { usePlots } from "@/hooks/use-plots";
import {
  ADMIN_LAST_URL_KEY,
  clearPersistedUiValue,
  readInitialUrlSubTab,
  useBackLayer,
  usePersistedState,
  useUrlSubTab,
} from "@/lib/back-navigation";
import { animatePopupExit } from "@/lib/popup-motion";
import { useAutoCenterDock } from "@/lib/dock-scroll";
import { lockRootScroll } from "@/lib/scroll-lock";

type ZoneView = "map" | "list";
type SheetMode = "overview" | "zone" | "list" | null;
const isZoneView = (raw: string): raw is ZoneView => raw === "map" || raw === "list";

export default function Zones() {
  const { session, can } = useAuth();
  const canCreatePlot = can("plots", "create");
  const canEditPlotShape = canRedrawPlotShapeByRole(session?.user.role) && can("plots", "update");
  const { plots, loading, error, refresh } = usePlots();
  const [view, setView] = useState<ZoneView>(() =>
    hasPendingShowPlotCode() ? "map" : readInitialUrlSubTab("sub", "map", isZoneView, ADMIN_LAST_URL_KEY),
  );
  const [sheet, setSheet] = usePersistedState<SheetMode>(
    "admin:zones:sheet",
    null,
    (v): v is SheetMode => v === null || v === "overview" || v === "zone" || v === "list",
  );
  const [activeZone, setActiveZone] = usePersistedState<string | null>(
    "admin:zones:active-zone",
    null,
    (v): v is string | null => v === null || typeof v === "string",
  );
  const [sidebarCollapsed, setSidebarCollapsed] = usePersistedState<boolean>(
    "admin:zones:sidebar-collapsed",
    false,
    (v): v is boolean => typeof v === "boolean",
  );
  const [pendingPlotAction, setPendingPlotAction] = useState<PendingPlotAction | null>(null);
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia("(max-width: 900px)").matches
      : false,
  );
  const sheetRef = useRef<HTMLDivElement>(null);
  const sheetBackdropRef = useRef<HTMLDivElement>(null);
  const sheetHeadRef = useRef<HTMLDivElement>(null);
  const sheetTabsRef = useAutoCenterDock<HTMLDivElement>(sheet ?? "");
  const backdropDownRef = useRef(false);
  const isClosingSheetRef = useRef(false);
  const features = useMemo(() => plots?.features ?? [], [plots]);

  const closeSheet = useCallback(() => {
    if (isClosingSheetRef.current) return;
    const el = sheetRef.current;
    if (el && isMobile) {
      isClosingSheetRef.current = true;
      const closeDuration = animatePopupExit(el, sheetBackdropRef.current, "sheet");
      window.setTimeout(() => {
        isClosingSheetRef.current = false;
        setSheet(null);
      }, closeDuration);
      return;
    }
    setSheet(null);
  }, [isMobile, setSheet]);

  useEffect(() => {
    if (!isMobile || !sheet) return;
    const unlockScroll = lockRootScroll();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        closeSheet();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      unlockScroll();
    };
  }, [isMobile, sheet, closeSheet]);

  const selectZoneView = useUrlSubTab<ZoneView>(
    "sub",
    view,
    setView,
    "map",
    (raw): raw is ZoneView => raw === "map" || raw === "list",
  );
  useBackLayer(Boolean(isMobile && sheet), closeSheet);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onShowPlot = () => {
      setSheet(null);
      if (view !== "map") {
        selectZoneView("map");
      }
    };
    window.addEventListener(ADMIN_SHOW_PLOT_EVENT, onShowPlot);
    return () => window.removeEventListener(ADMIN_SHOW_PLOT_EVENT, onShowPlot);
  }, [selectZoneView, setSheet, view]);

  useEffect(() => {
    const el = sheetRef.current;
    if (!el) return;
    delete el.dataset.closing;
    el.style.removeProperty("animation");
    el.style.removeProperty("transition");
    el.style.removeProperty("transform");
    el.style.removeProperty("opacity");
    el.style.removeProperty("pointer-events");
    if (isMobile && sheet) {
      el.scrollTop = 0;
    }
  }, [isMobile, sheet]);

  useSheetSwipe({
    sheetRef,
    handleRef: sheetHeadRef,
    onDismiss: closeSheet,
    enabled: isMobile && Boolean(sheet),
  });

  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const query = window.matchMedia("(max-width: 900px)");
    const sync = () => setIsMobile(query.matches);
    sync();
    query.addEventListener("change", sync);
    return () => query.removeEventListener("change", sync);
  }, []);

  const summary = useMemo(() => summarizePlots(features), [features]);
  const zoneRows = useMemo(() => buildZoneRows(features), [features]);

  useEffect(() => {
    if (!isMobile || view !== "list") return;
    selectZoneView("map");
    if (!sheet) {
      setSheet("list");
    }
  }, [isMobile, view, sheet, selectZoneView, setSheet]);

  const listActive = !isMobile && view === "list";

  const activeZoneRow = useMemo(
    () => zoneRows.find((zone) => zone.code === activeZone) ?? null,
    [zoneRows, activeZone],
  );

  const activeZonePlots = useMemo(
    () => features.filter((feature) => feature.properties.zone === activeZone),
    [features, activeZone],
  );

  const openZone = (code: string) => {
    setActiveZone(code);
    setSheet("zone");
  };

  const openPlotOnMap = useCallback(
    (code: string, action: PendingPlotAction["action"] = "inspect") => {
      setPendingPlotAction({ code, action, seq: Date.now() });
      setSheet(null);
      if (view !== "map") {
        selectZoneView("map");
      }
    },
    [selectZoneView, setSheet, view],
  );

  return (
    <div className={`zones-page${!isMobile && view === "map" && sidebarCollapsed ? " is-sidebar-collapsed" : ""}`}>
      {error && <div className="plotmap-note plotmap-note-error">{error}</div>}

      {!isMobile && (
        <FinderActionsPortal
          fallback={
            <div className="zones-topbar" role="navigation" aria-label="Chế độ xem vùng trồng">
              <div className="zone-view-tabs">
                <button
                  type="button"
                  className={`zone-view-tab ${listActive ? "" : "active"}`}
                  aria-pressed={!listActive}
                  onClick={() => {
                    clearPersistedUiValue("admin:map:selected-plot");
                    selectZoneView("map");
                    setSheet(null);
                  }}
                >
                  Bản đồ
                </button>
                <button
                  type="button"
                  className={`zone-view-tab ${listActive ? "active" : ""}`}
                  aria-pressed={listActive}
                  onClick={() => {
                    setSheet(null);
                    selectZoneView("list");
                  }}
                >
                  Danh sách thửa
                  <span className="zone-view-count">{features.length}</span>
                </button>
              </div>
            </div>
          }
        >
          <div className="finder-seg-pill" role="tablist" aria-label="Chế độ xem vùng trồng">
            <button
              type="button"
              role="tab"
              aria-selected={!listActive}
              className={`finder-seg-btn ${listActive ? "" : "active"}`}
              onClick={() => {
                clearPersistedUiValue("admin:map:selected-plot");
                selectZoneView("map");
                setSheet(null);
              }}
            >
              <span>Bản đồ</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={listActive}
              className={`finder-seg-btn ${listActive ? "active" : ""}`}
              onClick={() => {
                setSheet(null);
                selectZoneView("list");
              }}
            >
              <span>Danh sách thửa</span>
              <span className="finder-seg-count">{features.length}</span>
            </button>
          </div>
        </FinderActionsPortal>
      )}

      {isMobile || view === "map" ? (
        <div className="zones-workspace">
          {isMobile && sheet && (
            <div
              ref={sheetBackdropRef}
              className="zones-sheet-backdrop"
              aria-hidden="true"
              onPointerDown={(e) => {
                backdropDownRef.current = e.target === e.currentTarget;
              }}
              onClick={(e) => {
                const startedOnBackdrop = backdropDownRef.current;
                backdropDownRef.current = false;
                if (startedOnBackdrop && e.target === e.currentTarget) {
                  closeSheet();
                }
              }}
            />
          )}
          <div
            ref={sheetRef}
            className={`zones-left-col${sheet ? " sheet-open" : ""}`}
            data-sheet={sheet ?? "none"}
            role={isMobile && sheet ? "dialog" : undefined}
            aria-modal={isMobile && sheet ? "true" : undefined}
            aria-label={
              isMobile && sheet
                ? sheet === "list"
                  ? "Danh sách thửa"
                  : sheet === "zone"
                    ? activeZoneRow?.code ?? "Chi tiết vùng"
                    : "Tổng quan vùng trồng"
                : undefined
            }
            data-scroll-lock-allow={isMobile && sheet ? "" : undefined}
            onWheel={isMobile && sheet ? (e) => e.stopPropagation() : undefined}
          >
            {sheet && (
              <div ref={sheetHeadRef} className="sheet-head pt-sheet-topbar">
                <div className="sheet-head-row">
                  <div
                    ref={sheetTabsRef}
                    className="sheet-tabs"
                    role="tablist"
                    aria-label="Nội dung bảng điều khiển"
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={sheet === "overview"}
                      className={`sheet-tab ${sheet === "overview" ? "active" : ""}`}
                      onClick={() => setSheet("overview")}
                    >
                      Tổng quan
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={sheet === "list"}
                      className={`sheet-tab ${sheet === "list" ? "active" : ""}`}
                      onClick={() => setSheet("list")}
                    >
                      Danh sách
                    </button>
                    {activeZoneRow && (
                      <button
                        type="button"
                        role="tab"
                        aria-selected={sheet === "zone"}
                        className={`sheet-tab ${sheet === "zone" ? "active" : ""}`}
                        onClick={() => setSheet("zone")}
                      >
                        Vùng
                      </button>
                    )}
                  </div>
                  <button type="button" className="pp-close" onClick={closeSheet} aria-label="Đóng">
                    <CloseCircleIcon size={34} />
                  </button>
                </div>
              </div>
            )}

            <ZonesOverviewCard
              plotCount={features.length}
              summary={summary}
              zoneRows={zoneRows}
              isMobile={isMobile}
              onOpenZone={openZone}
              onMinimize={!isMobile ? () => setSidebarCollapsed(true) : undefined}
            />
            <ZoneSourceCard sources={summary.sources} zoneRows={zoneRows} />
            {isMobile && sheet === "zone" && (
              <ZoneDetailCard
                zone={activeZoneRow}
                plots={activeZonePlots}
                onSelectPlot={(code) => openPlotOnMap(code, "inspect")}
              />
            )}
            {isMobile && sheet === "list" && (
              <AllPlotsCard
                features={features}
                zoneCount={summary.zones}
                onSelectPlot={(code) => openPlotOnMap(code, "inspect")}
              />
            )}
          </div>

          {!isMobile && sidebarCollapsed && (
            <button
              type="button"
              className="map-sheet-btn is-desktop-restore"
              onClick={() => setSidebarCollapsed(false)}
              aria-label="Hiện bảng tổng quan vùng trồng"
              title="Hiện lại bảng tổng quan vùng trồng"
            >
              Tổng quan
            </button>
          )}

          <div className="zones-map-area">
            <MapView
              plots={plots}
              loading={loading}
              canCreatePlot={canCreatePlot}
              canEditShape={canEditPlotShape}
              interactionLocked={isMobile && Boolean(sheet)}
              onChanged={refresh}
              pendingPlotAction={pendingPlotAction}
              onPendingPlotActionHandled={() => setPendingPlotAction(null)}
              onOpenOverview={isMobile && !sheet ? () => setSheet("overview") : undefined}
            />
          </div>
        </div>
      ) : (
        <PlotsTable
          features={features}
          loading={loading}
          summary={summary}
          onEditPlot={canEditPlotShape ? (code) => openPlotOnMap(code, "edit") : undefined}
          onRedrawPlot={canEditPlotShape ? (code) => openPlotOnMap(code, "redraw") : undefined}
        />
      )}
    </div>
  );
}
