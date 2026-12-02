"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import "leaflet/dist/leaflet.css";
import type * as Leaflet from "leaflet";
import {
  ADMIN_EDIT_PLOT_EVENT,
  consumePendingEditPlotCode,
  notifyCountsChanged,
} from "@/components/admin/shared/counts-events";
import { useSheetSwipe } from "@/components/portal/use-sheet-swipe";
import { CloseCircleIcon } from "@/components/ui/CloseCircleIcon";
import { LoadingToastBridge, toast } from "@/components/ui/Toast";
import { useBackLayer, usePersistedState } from "@/lib/back-navigation";
import {
  exitNativeFullscreen,
  getNativeFullscreenElement,
  requestNativeFullscreen,
  scheduleLeafletResize,
} from "@/lib/fullscreen";
import { isLowEndDevice } from "@/lib/network";
import { animatePopupExit } from "@/lib/popup-motion";
import {
  createPlot,
  importCadastral,
  saveMeasurement as saveMeasurementRequest,
  updatePlotGeometry,
} from "@/services/plots";
import type { PlotFeature, PlotSource } from "@/types/geo";
import {
  comparePolygons,
  findOverlaps,
  findSelfIntersections,
  polygonAreaHa,
  wgs84DistanceMeters,
  type PlotOverlap,
} from "@/utils/plot-utils";
import ComparisonResult from "./ComparisonResult";
import DraftForm from "./DraftForm";
import DrawHint from "./DrawHint";
import {
  cleanLatLngPoints,
  defaultForm,
  EMPTY_PREVIEW,
  panelHeading,
  plotStyle,
  polygonFromLatLngs,
  previewFromLatLngs,
  renderCadastralDimensions,
} from "./map-helpers";
import {
  attachSmoothMapZoom,
  createBaseLayers,
  createCrispCanvasRenderer,
  MAP_CENTER,
  MAX_MAP_ZOOM,
  preconnectMapTileOrigins,
  warmSatelliteTilesAt,
  type BaseLayers,
  type SmoothMapZoomHandle,
} from "./map-layers";
import type {
  BaseLayer,
  ComparisonState,
  DraftState,
  DrawStyle,
  MapMessage,
  Mode,
  PlotForm,
  PreviewState,
} from "./map-types";
import {
  attachDrawingKeyboardShortcuts,
  attachFreehandDrawController,
  cloneLatLngList,
  computePlotCollectionBounds,
  EDIT_GHOST_TARGET_STYLE,
  extractOpenRingLatLngs,
  findNearestEdgeInsertIndex,
  loadLeaflet,
  MAX_HISTORY_STEPS,
  parseGeoJsonFeatureCollectionText,
  renderComparisonOverlayAndFit,
  renderDraftOverlayLayers,
  resolveNoteToneClass,
  type MapViewProps,
  type PendingPlotAction,
} from "./map-view-helpers";
import MapToolbar from "./MapToolbar";
import MapZoomControls from "./MapZoomControls";
import PlotPopup from "./PlotPopup";
import { usePlotLayers } from "./use-plot-layers";

export type { MapViewProps, PendingPlotAction };

export default function MapView({
  plots,
  loading = false,
  canEditShape = false,
  onChanged,
  pendingEditCode,
  onPendingEditHandled,
  pendingPlotAction,
  onPendingPlotActionHandled,
  sidebarCollapsed = false,
  onToggleSidebar,
}: MapViewProps) {
  const mapElementRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<Leaflet.Map | null>(null);
  const leafletRef = useRef<typeof import("leaflet") | null>(null);
  const baseLayersRef = useRef<Partial<BaseLayers>>({});
  const plotGroupRef = useRef<Leaflet.FeatureGroup | null>(null);
  const dimensionGroupRef = useRef<Leaflet.LayerGroup | null>(null);
  const draftGroupRef = useRef<Leaflet.LayerGroup | null>(null);
  const compareGroupRef = useRef<Leaflet.LayerGroup | null>(null);
  const plotLayersRef = useRef<Map<string, Leaflet.Path>>(new Map());

  const verticesRef = useRef<Leaflet.LatLng[]>([]);
  const draftVerticesRef = useRef<Leaflet.LatLng[]>([]);
  const hasDraftFormInitRef = useRef(false);
  const historyRef = useRef<Leaflet.LatLng[][]>([]);
  const redoRef = useRef<Leaflet.LatLng[][]>([]);

  const modeRef = useRef<Mode>("idle");
  const drawStyleRef = useRef<DrawStyle>("point");
  const selectedVertexRef = useRef<number | null>(null);
  const draftSourceRef = useRef<PlotSource>("declared");
  const compareTargetRef = useRef<PlotFeature | null>(null);
  const editTargetRef = useRef<PlotFeature | null>(null);
  const watchIdRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const hoverLatLngRef = useRef<Leaflet.LatLng | null>(null);
  const keyZoomHoldingRef = useRef(false);
  const defaultZoomSnapRef = useRef(0);
  const smoothZoomRef = useRef<SmoothMapZoomHandle | null>(null);

  const [ready, setReady] = useState(false);
  const [mode, setMode] = useState<Mode>("idle");
  const [drawStyle, setDrawStyle] = useState<DrawStyle>("point");
  const [selectedVertexIndex, setSelectedVertexIndex] = useState<number | null>(null);
  const [historyCounts, setHistoryCounts] = useState<{ undo: number; redo: number }>({
    undo: 0,
    redo: 0,
  });
  const [baseLayer, setBaseLayer] = usePersistedState<BaseLayer>(
    "admin:map:base-layer",
    "satellite",
    (v): v is BaseLayer =>
      v === "satellite" || v === "satellite-google" || v === "streets",
  );
  const [zoomLevel, setZoomLevel] = useState<number>(15);
  const initialPlotsRef = useRef(plots);
  useEffect(() => {
    initialPlotsRef.current = plots;
  }, [plots]);
  const [selectedCode, setSelectedCode] = usePersistedState<string | null>(
    "admin:map:selected-plot",
    null,
    (v): v is string | null => v === null || typeof v === "string",
  );
  const [draft, setDraft] = useState<DraftState | null>(null);
  const [comparison, setComparison] = useState<ComparisonState | null>(null);
  const [preview, setPreview] = useState<PreviewState>(EMPTY_PREVIEW);
  const [form, setForm] = useState<PlotForm>(() => defaultForm("declared"));
  const [message, setMessage] = useState<MapMessage | null>(null);
  const [saving, setSaving] = useState(false);
  const [importing, setImporting] = useState(false);
  const [measureSaved, setMeasureSaved] = useState(false);
  const [measuredBy, setMeasuredBy] = useState("Cán bộ đo");
  const [gpsAccuracy, setGpsAccuracy] = useState<number | null>(null);
  const [updateAreaOnEdit, setUpdateAreaOnEdit] = useState(true);

  const selectedFeature = useMemo(
    () => plots?.features.find((feature) => feature.properties.code === selectedCode) ?? null,
    [plots, selectedCode],
  );

  const [overlapState, setOverlapState] = useState<{ code: string; items: PlotOverlap[] } | null>(null);

  useEffect(() => {
    if (!selectedFeature) return;
    let cancelled = false;
    const code = selectedFeature.properties.code;
    const timer = window.setTimeout(() => {
      if (!cancelled) {
        setOverlapState({ code, items: findOverlaps(selectedFeature, plots) });
      }
    }, 0);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [selectedFeature, plots]);

  const overlaps =
    selectedFeature && overlapState?.code === selectedFeature.properties.code ? overlapState.items : [];

  const selectedCodeRef = useRef<string | null>(selectedCode);
  const draftRef = useRef<DraftState | null>(draft);
  const comparisonRef = useRef<ComparisonState | null>(comparison);
  const selectRef = useRef<(feature: PlotFeature) => void>(() => undefined);
  const addVertexRef = useRef<(latlng: Leaflet.LatLng) => void>(() => undefined);
  const redrawDraftRef = useRef<(points: Leaflet.LatLng[], frozen?: boolean) => void>(() => undefined);
  const finishDraftRef = useRef<() => void>(() => undefined);

  useEffect(() => {
    selectedCodeRef.current = selectedCode;
  }, [selectedCode]);

  useEffect(() => {
    draftRef.current = draft;
  }, [draft]);

  useEffect(() => {
    comparisonRef.current = comparison;
  }, [comparison]);

  const syncSelectedVertex = useCallback((idx: number | null) => {
    selectedVertexRef.current = idx;
    setSelectedVertexIndex(idx);
  }, []);

  const pushHistorySnapshot = useCallback((snapshot: ReadonlyArray<Leaflet.LatLng>) => {
    const L = leafletRef.current;
    if (!L) return;
    const nextHist = [...historyRef.current, cloneLatLngList(L, snapshot)];
    if (nextHist.length > MAX_HISTORY_STEPS) {
      nextHist.shift();
    }
    historyRef.current = nextHist;
    redoRef.current = [];
    setHistoryCounts({ undo: nextHist.length, redo: 0 });
  }, []);

  const clearHistory = useCallback(() => {
    historyRef.current = [];
    redoRef.current = [];
    setHistoryCounts({ undo: 0, redo: 0 });
  }, []);

  const changeMode = useCallback((next: Mode) => {
    modeRef.current = next;
    setMode(next);
    if (next === "idle") {
      drawStyleRef.current = "point";
      setDrawStyle("point");
      mapRef.current?.dragging.enable();
    }
  }, []);

  const changeDrawStyle = useCallback((next: DrawStyle) => {
    drawStyleRef.current = next;
    setDrawStyle(next);
    const map = mapRef.current;
    if (!map) return;
    if (modeRef.current !== "idle" && next === "freehand") {
      map.dragging.disable();
    } else {
      map.dragging.enable();
    }
  }, []);

  const stopGps = useCallback(() => {
    if (watchIdRef.current !== null && typeof navigator !== "undefined" && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchIdRef.current);
    }
    watchIdRef.current = null;
    setGpsAccuracy(null);
  }, []);

  const redrawDraft = useCallback(
    (points: Leaflet.LatLng[], frozen: boolean = false) => {
      const L = leafletRef.current;
      const group = draftGroupRef.current;
      if (!L || !group) return;
      renderDraftOverlayLayers({
        L,
        group,
        map: mapRef.current,
        points,
        frozen,
        verticesRef,
        modeRef,
        selectedVertexRef,
        pushHistorySnapshot,
        syncSelectedVertex,
        redraw: (pts, isFrozen) => redrawDraftRef.current(pts, isFrozen),
        setPreview,
        finishDraft: () => finishDraftRef.current(),
        onMinVerticesWarning: () => {
          setMessage({
            tone: "info",
            text: "Cần tối thiểu 3 đỉnh. Bấm Xóa vẽ lại nếu muốn vẽ mới.",
          });
        },
      });
    },
    [pushHistorySnapshot, syncSelectedVertex],
  );

  useEffect(() => {
    redrawDraftRef.current = redrawDraft;
  }, [redrawDraft]);

  const addVertex = useCallback(
    (latlng: Leaflet.LatLng) => {
      if (
        modeRef.current !== "draw" &&
        modeRef.current !== "gps" &&
        modeRef.current !== "compare" &&
        modeRef.current !== "edit"
      ) {
        return;
      }
      const current = verticesRef.current;
      const last = current[current.length - 1];
      if (last && wgs84DistanceMeters(last.lat, last.lng, latlng.lat, latlng.lng) < 0.15) {
        return;
      }

      pushHistorySnapshot(current);

      // Trong chế độ sửa hình khép kín đã có >= 3 đỉnh: chèn đỉnh mới vào cạnh gần vị trí bấm nhất
      if (modeRef.current === "edit" && current.length >= 3) {
        const insertAt = findNearestEdgeInsertIndex(mapRef.current, current, latlng);
        const next = [...current];
        next.splice(insertAt, 0, latlng);
        verticesRef.current = next;
        syncSelectedVertex(insertAt);
        redrawDraftRef.current(next);
        setPreview(previewFromLatLngs(next));
        setMessage(null);
        return;
      }

      const next = [...current, latlng];
      verticesRef.current = next;
      syncSelectedVertex(next.length - 1);
      redrawDraftRef.current(next);
      setPreview(previewFromLatLngs(next));
      setMessage(null);
    },
    [pushHistorySnapshot, syncSelectedVertex],
  );

  useEffect(() => {
    addVertexRef.current = addVertex;
  }, [addVertex]);

  const restoreTargetLayerStyle = useCallback(
    (target: PlotFeature | null, isSelected: boolean) => {
      if (!target) return;
      const layer = plotLayersRef.current.get(target.properties.code);
      const map = mapRef.current;
      if (!layer) return;
      const baseStyle = plotStyle(
        target.properties.source,
        isSelected,
        target.properties.zone || target.properties.code,
        map?.getZoom() ?? 16,
        baseLayer,
      );
      layer.setStyle({ ...baseStyle, dashArray: undefined });
    },
    [baseLayer],
  );

  const resetDraftState = useCallback(() => {
    stopGps();
    if (editTargetRef.current) {
      restoreTargetLayerStyle(editTargetRef.current, selectedCodeRef.current === editTargetRef.current.properties.code);
    }
    verticesRef.current = [];
    draftVerticesRef.current = [];
    hasDraftFormInitRef.current = false;
    clearHistory();
    syncSelectedVertex(null);
    draftGroupRef.current?.clearLayers();
    compareGroupRef.current?.clearLayers();
    compareTargetRef.current = null;
    editTargetRef.current = null;
    setDraft(null);
    setComparison(null);
    setPreview(EMPTY_PREVIEW);
    setMeasureSaved(false);
  }, [clearHistory, restoreTargetLayerStyle, stopGps, syncSelectedVertex]);

  const finishDraft = useCallback(() => {
    const L = leafletRef.current;
    const cleaned = cleanLatLngPoints(verticesRef.current);
    if (cleaned.length < 3) {
      setMessage({ tone: "error", text: "Cần ít nhất 3 đỉnh để tạo ranh giới." });
      return;
    }

    const selfHits = findSelfIntersections(cleaned);
    if (selfHits.length > 0) {
      setMessage({
        tone: "error",
        text: "Có cạnh cắt chéo nhau, hãy kéo chỉnh lại đỉnh.",
      });
      return;
    }

    const geometry = polygonFromLatLngs(cleaned);
    const currentMode = modeRef.current;
    const map = mapRef.current;

    if (currentMode === "compare") {
      const target = compareTargetRef.current;
      if (!target) return;
      stopGps();
      const result = comparePolygons(target.geometry, geometry);
      setComparison({ target, geometry, result });
      setMeasureSaved(false);
      changeMode("idle");
      syncSelectedVertex(null);
      setPreview(previewFromLatLngs(cleaned));
      redrawDraftRef.current(cleaned, true);
      verticesRef.current = [];
      setMessage(null);

      if (L) {
        renderComparisonOverlayAndFit(L, compareGroupRef.current, map, target, geometry, cleaned);
      }
      return;
    }

    if (currentMode === "draw" || currentMode === "gps") {
      stopGps();
      if (L) {
        draftVerticesRef.current = cloneLatLngList(L, cleaned);
      }
      if (!hasDraftFormInitRef.current) {
        setForm(defaultForm(draftSourceRef.current));
        hasDraftFormInitRef.current = true;
      }
      setDraft({
        geometry,
        areaHa: polygonAreaHa(geometry),
        vertexCount: cleaned.length,
      });
      setPreview(previewFromLatLngs(cleaned));
      setMessage(null);
      syncSelectedVertex(null);
      changeMode("idle");
      redrawDraftRef.current(cleaned, true);
      verticesRef.current = [];
      return;
    }

    if (currentMode === "edit") {
      const target = editTargetRef.current;
      if (!target) return;
      stopGps();
      setSaving(true);
      updatePlotGeometry(target.properties.code, {
        geometry,
        updateArea: updateAreaOnEdit,
      })
        .then((res) => {
          draftGroupRef.current?.clearLayers();
          editTargetRef.current = null;
          verticesRef.current = [];
          clearHistory();
          syncSelectedVertex(null);
          setPreview(EMPTY_PREVIEW);
          changeMode("idle");
          setSelectedCode(res.feature.properties.code);
          setMessage({
            tone: "ok",
            text: `Đã cập nhật ranh giới (${cleaned.length} đỉnh) cho thửa ${res.feature.properties.code}.`,
          });
          toast.plotChanges(`Đã cập nhật bản đồ thửa đất ${res.feature.properties.code} thành công`);
          notifyCountsChanged();
          onChanged?.();
        })
        .catch((err) => {
          setMessage({
            tone: "error",
            text: err instanceof Error ? err.message : "Không lưu được hình dạng thửa đất.",
          });
        })
        .finally(() => {
          setSaving(false);
        });
    }
  }, [changeMode, clearHistory, onChanged, setSelectedCode, stopGps, syncSelectedVertex, updateAreaOnEdit]);

  useEffect(() => {
    finishDraftRef.current = finishDraft;
  }, [finishDraft]);

  const resumeDraftEdit = useCallback(() => {
    const L = leafletRef.current;
    if (!L || draftVerticesRef.current.length === 0) return;
    const restored = cloneLatLngList(L, draftVerticesRef.current);
    setDraft(null);
    setMessage(null);
    verticesRef.current = restored;
    syncSelectedVertex(null);
    changeMode("draw");
    redrawDraftRef.current(restored);
    setPreview(previewFromLatLngs(restored));
  }, [changeMode, syncSelectedVertex]);

  const handleUndo = useCallback(() => {
    const L = leafletRef.current;
    if (!L || historyRef.current.length === 0) return;
    const prevList = [...historyRef.current];
    const targetState = prevList.pop();
    if (!targetState) return;
    const nextRedo = [...redoRef.current, cloneLatLngList(L, verticesRef.current)];
    historyRef.current = prevList;
    redoRef.current = nextRedo;
    setHistoryCounts({ undo: prevList.length, redo: nextRedo.length });

    verticesRef.current = targetState;
    if (selectedVertexRef.current !== null && selectedVertexRef.current >= targetState.length) {
      syncSelectedVertex(null);
    }
    redrawDraftRef.current(targetState);
    setPreview(previewFromLatLngs(targetState));
    setMessage(null);
  }, [syncSelectedVertex]);

  const handleRedo = useCallback(() => {
    const L = leafletRef.current;
    if (!L || redoRef.current.length === 0) return;
    const nextRedo = [...redoRef.current];
    const targetState = nextRedo.pop();
    if (!targetState) return;
    const nextHist = [...historyRef.current, cloneLatLngList(L, verticesRef.current)];
    historyRef.current = nextHist;
    redoRef.current = nextRedo;
    setHistoryCounts({ undo: nextHist.length, redo: nextRedo.length });

    verticesRef.current = targetState;
    redrawDraftRef.current(targetState);
    setPreview(previewFromLatLngs(targetState));
    setMessage(null);
  }, []);

  const handleDeleteSelectedVertex = useCallback(() => {
    const idx = selectedVertexRef.current;
    if (idx === null) return;
    if (modeRef.current === "edit" && verticesRef.current.length <= 3) {
      setMessage({
        tone: "info",
        text: "Thửa đất cần tối thiểu 3 đỉnh. Chọn Xóa vẽ lại nếu muốn chấm mới toàn bộ.",
      });
      return;
    }
    pushHistorySnapshot(verticesRef.current);
    const next = verticesRef.current.filter((_, i) => i !== idx);
    verticesRef.current = next;
    syncSelectedVertex(null);
    redrawDraftRef.current(next);
    setPreview(previewFromLatLngs(next));
  }, [pushHistorySnapshot, syncSelectedVertex]);

  const handleClearVertices = useCallback(() => {
    if (verticesRef.current.length === 0) return;
    pushHistorySnapshot(verticesRef.current);
    verticesRef.current = [];
    syncSelectedVertex(null);
    redrawDraftRef.current([]);
    setPreview(EMPTY_PREVIEW);
    setMessage({
      tone: "info",
      text: "Đã làm trống các đỉnh. Hãy chấm từng góc hoặc vẽ nét cong để tạo ranh giới mới.",
    });
  }, [pushHistorySnapshot, syncSelectedVertex]);

  const resetEditOriginal = useCallback(() => {
    const L = leafletRef.current;
    const target = editTargetRef.current;
    if (modeRef.current !== "edit" || !L || !target) return;
    pushHistorySnapshot(verticesRef.current);
    const initialPoints = extractOpenRingLatLngs(L, target);
    verticesRef.current = initialPoints;
    syncSelectedVertex(null);
    redrawDraftRef.current(initialPoints);
    setPreview(previewFromLatLngs(initialPoints));
    setMessage({
      tone: "info",
      text: "Đã khôi phục ranh giới ban đầu của thửa đất.",
    });
  }, [pushHistorySnapshot, syncSelectedVertex]);

  const handleFlyToCoord = useCallback(
    (lat: number, lng: number, shouldAddPoint: boolean) => {
      const L = leafletRef.current;
      const map = mapRef.current;
      if (!L || !map) return;
      const targetLatLng = L.latLng(lat, lng);
      map.setView(targetLatLng, Math.max(map.getZoom(), 20), { animate: true });
      if (shouldAddPoint) {
        addVertexRef.current(targetLatLng);
      }
    },
    [],
  );

  const handleSelect = useCallback(
    (feature: PlotFeature) => {
      if (modeRef.current !== "idle") return;
      if (draft || comparison) {
        setMessage({
          tone: "info",
          text: "Lưu hoặc đóng kết quả đang làm trước khi chọn thửa khác.",
        });
        return;
      }
      const firstPt = feature.geometry.coordinates[0]?.[0];
      if (firstPt && firstPt.length >= 2) {
        warmSatelliteTilesAt(firstPt[1], firstPt[0], 18);
      }
      setSelectedCode(feature.properties.code);
      setMessage(null);
    },
    [comparison, draft, setSelectedCode],
  );

  useEffect(() => {
    selectRef.current = handleSelect;
  }, [handleSelect]);

  // Khởi tạo bản đồ Leaflet + bộ điều khiển thu phóng mượt 60-120 FPS
  useEffect(() => {
    let disposed = false;
    let resizeObserver: ResizeObserver | null = null;
    let resizeTimer: ReturnType<typeof setTimeout> | null = null;
    let smoothZoom: SmoothMapZoomHandle | null = null;

    preconnectMapTileOrigins();
    warmSatelliteTilesAt(MAP_CENTER[0], MAP_CENTER[1], 15);

    const init = async () => {
      const imported = (await loadLeaflet()) as unknown as {
        default?: typeof import("leaflet");
      };
      const L = imported.default ?? (imported as unknown as typeof import("leaflet"));
      if (disposed || !mapElementRef.current) return;

      leafletRef.current = L;
      const initialZoomSnap = 0;
      defaultZoomSnapRef.current = initialZoomSnap;
      const map = L.map(mapElementRef.current, {
        zoomControl: false,
        attributionControl: false,
        minZoom: 9,
        maxZoom: MAX_MAP_ZOOM,
        zoomSnap: initialZoomSnap,
        zoomDelta: 0.75,
        scrollWheelZoom: false,
        fadeAnimation: true,
        zoomAnimation: true,
        zoomAnimationThreshold: 10,
        inertia: true,
        inertiaDeceleration: 2800,
        inertiaMaxSpeed: 2400,
        preferCanvas: true,
        renderer: createCrispCanvasRenderer(L, 0.65),
        doubleClickZoom: false,
      });

      const seedBounds = computePlotCollectionBounds(L, initialPlotsRef.current);
      if (seedBounds) {
        map.fitBounds(seedBounds.pad(0.08), { animate: false });
      } else {
        map.setView(MAP_CENTER, 15, { animate: false });
      }
      setZoomLevel(Math.round(map.getZoom() * 10) / 10);

      mapRef.current = map;
      smoothZoom = attachSmoothMapZoom(L, map);
      smoothZoomRef.current = smoothZoom;
      L.control.scale({ imperial: false, metric: true, position: "bottomleft" }).addTo(map);
      const layers = createBaseLayers(L);
      baseLayersRef.current = layers;
      layers.satellite.addTo(map);

      plotGroupRef.current = L.featureGroup().addTo(map);
      dimensionGroupRef.current = L.layerGroup().addTo(map);
      draftGroupRef.current = L.layerGroup().addTo(map);
      compareGroupRef.current = L.layerGroup().addTo(map);

      const refreshActiveOverlay = () => {
        if (keyZoomHoldingRef.current) return;
        const roundedZoom = Math.round(map.getZoom() * 10) / 10;
        setZoomLevel((prev) => (Math.abs(prev - roundedZoom) >= 0.1 ? roundedZoom : prev));
        if (modeRef.current !== "idle" && verticesRef.current.length > 0) {
          redrawDraftRef.current(verticesRef.current);
        } else if (draftRef.current && draftVerticesRef.current.length > 0) {
          redrawDraftRef.current(draftVerticesRef.current, true);
        }
      };

      map.on("zoomend", refreshActiveOverlay);
      map.on("mousemove", (event) => {
        hoverLatLngRef.current = event.latlng;
      });
      map.getContainer().addEventListener("mouseleave", () => {
        hoverLatLngRef.current = null;
      });
      map.on("moveend", () => {
        if (modeRef.current !== "idle" && verticesRef.current.length > 40) {
          redrawDraftRef.current(verticesRef.current);
        }
      });

      map.on("click", (event) => {
        if (drawStyleRef.current === "freehand" && modeRef.current !== "idle") {
          return;
        }
        const latlng = L.latLng(event.latlng.lat, event.latlng.lng);
        if (
          modeRef.current === "draw" ||
          modeRef.current === "gps" ||
          modeRef.current === "compare" ||
          modeRef.current === "edit"
        ) {
          addVertexRef.current(latlng);
          return;
        }
        if (modeRef.current === "idle" && !draftRef.current && !comparisonRef.current) {
          setSelectedCode(null);
          setMessage(null);
        }
      });

      let lastW = mapElementRef.current.clientWidth;
      let lastH = mapElementRef.current.clientHeight;
      resizeObserver = new ResizeObserver((entries) => {
        const entry = entries[0];
        if (!entry) return;
        const { width, height } = entry.contentRect;
        if (Math.abs(width - lastW) < 2 && Math.abs(height - lastH) < 2) return;
        lastW = width;
        lastH = height;
        if (resizeTimer) clearTimeout(resizeTimer);
        resizeTimer = setTimeout(() => {
          const activeMap = mapRef.current;
          if (!disposed && activeMap && !activeMap.getContainer().classList.contains("is-map-zooming")) {
            activeMap.invalidateSize({ pan: false, animate: false });
          }
        }, 140);
      });
      resizeObserver.observe(mapElementRef.current);
      setReady(true);
    };

    void init();

    return () => {
      disposed = true;
      if (resizeTimer) clearTimeout(resizeTimer);
      smoothZoom?.destroy();
      smoothZoomRef.current = null;
      resizeObserver?.disconnect();
      if (mapRef.current) {
        mapRef.current.stop();
        mapRef.current.remove();
        mapRef.current = null;
      }
      plotGroupRef.current = null;
      dimensionGroupRef.current = null;
      draftGroupRef.current = null;
      compareGroupRef.current = null;
      setReady(false);
    };
  }, [setSelectedCode]);

  // Chỉ gắn bộ lắng nghe cảm ứng non-passive khi ĐANG BẬT chế độ vẽ nét cong tự do
  useEffect(() => {
    const L = leafletRef.current;
    const map = mapRef.current;
    if (!ready || !L || !map || mode === "idle" || drawStyle !== "freehand") return;

    return attachFreehandDrawController({
      L,
      map,
      draftGroupRef,
      verticesRef,
      modeRef,
      drawStyleRef,
      addVertex: (latlng) => addVertexRef.current(latlng),
      pushHistorySnapshot,
      syncSelectedVertex,
      redraw: (pts) => redrawDraftRef.current(pts),
      setPreview,
      clearMessage: () => setMessage(null),
    });
  }, [ready, mode, drawStyle, pushHistorySnapshot, syncSelectedVertex]);

  // Phím tắt thao tác nhanh trên máy tính khi đang vẽ / chỉnh sửa thửa đất (F1 phóng to, F2 thu nhỏ, F3 hoàn tác)
  useEffect(() => {
    if (mode === "idle") return;
    return attachDrawingKeyboardShortcuts({
      mapRef,
      modeRef,
      verticesRef,
      hoverLatLngRef,
      keyZoomHoldingRef,
      defaultZoomSnapRef,
      smoothZoomRef,
      saving,
      setZoomLevel,
      redraw: (pts) => redrawDraftRef.current(pts),
      onUndo: handleUndo,
      onRedo: handleRedo,
      onFinish: () => finishDraftRef.current(),
    });
  }, [mode, saving, handleUndo, handleRedo]);

  // Vẽ mốc đỉnh địa chính và chiều dài cạnh khi phóng sát (Z >= 17) vào thửa đang chọn
  useEffect(() => {
    const L = leafletRef.current;
    const dimGroup = dimensionGroupRef.current;
    if (!ready || !L || !dimGroup) return;

    if (mode !== "idle" || draft || comparison || !selectedFeature || zoomLevel < 17) {
      dimGroup.clearLayers();
      return;
    }

    const timer = window.setTimeout(() => {
      if (!mapRef.current || !dimensionGroupRef.current) return;
      dimensionGroupRef.current.clearLayers();
      renderCadastralDimensions(L, dimensionGroupRef.current, selectedFeature.geometry, isLowEndDevice(), mapRef.current);
    }, 110);

    return () => window.clearTimeout(timer);
  }, [ready, selectedFeature, mode, draft, comparison, zoomLevel]);

  useEffect(() => {
    return () => {
      if (watchIdRef.current !== null && typeof navigator !== "undefined" && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchIdRef.current);
      }
    };
  }, []);

  usePlotLayers({
    ready,
    plots,
    selectedCode,
    editingCode: mode === "edit" ? selectedCode : null,
    drawingActive: mode !== "idle",
    baseLayer,
    refs: {
      leaflet: leafletRef,
      map: mapRef,
      plotGroup: plotGroupRef,
      plotLayers: plotLayersRef,
      baseLayers: baseLayersRef,
      mode: modeRef,
      selectedCode: selectedCodeRef,
      select: selectRef,
    },
  });

  const startDraw = () => {
    if (mode === "draw") {
      cancelDraft();
      return;
    }
    if (draft || comparison) {
      setMessage({ tone: "info", text: "Lưu hoặc đóng kết quả đang làm trước khi vẽ thửa mới." });
      return;
    }
    resetDraftState();
    setSelectedCode(null);
    draftSourceRef.current = "declared";
    changeDrawStyle("point");
    changeMode("draw");
    setMessage(null);
  };

  const startGps = () => {
    if (mode === "gps") {
      cancelDraft();
      return;
    }
    if (!navigator.geolocation) {
      setMessage({ tone: "error", text: "Trình duyệt không hỗ trợ định vị GPS." });
      return;
    }
    if (draft || comparison) {
      setMessage({ tone: "info", text: "Lưu hoặc đóng kết quả đang làm trước khi đo GPS." });
      return;
    }

    resetDraftState();
    setSelectedCode(null);
    draftSourceRef.current = "measured";
    changeDrawStyle("point");
    changeMode("gps");
    setMessage(null);

    const L = leafletRef.current;
    const map = mapRef.current;
    if (!L) return;

    watchIdRef.current = navigator.geolocation.watchPosition(
      (position) => {
        const next = L.latLng(position.coords.latitude, position.coords.longitude);
        const points = verticesRef.current;
        const last = points[points.length - 1];
        if (!last || wgs84DistanceMeters(last.lat, last.lng, next.lat, next.lng) >= 1.8) {
          pushHistorySnapshot(points);
          verticesRef.current = [...points, next];
          redrawDraftRef.current(verticesRef.current);
          setPreview(previewFromLatLngs(verticesRef.current));
          if (points.length === 0) map?.setView(next, 18.5);
        }
        setGpsAccuracy(Math.round(position.coords.accuracy));
      },
      (error) => {
        setGpsAccuracy(null);
        setMessage({
          tone: "error",
          text:
            error.code === 1
              ? "Cần cấp quyền định vị cho trình duyệt."
              : "Tín hiệu GPS yếu, có thể chấm trực tiếp trên bản đồ.",
        });
      },
      { enableHighAccuracy: true, maximumAge: 1000, timeout: 15000 },
    );
  };

  const startCompare = () => {
    if (mode === "compare") {
      cancelDraft();
      return;
    }
    if (!selectedFeature) {
      setMessage({ tone: "info", text: "Chọn một thửa trên bản đồ trước khi đối chiếu." });
      return;
    }
    if (draft) {
      setMessage({ tone: "info", text: "Lưu hoặc hủy thửa vừa vẽ trước khi đối chiếu." });
      return;
    }

    resetDraftState();
    compareTargetRef.current = selectedFeature;
    changeDrawStyle("point");
    changeMode("compare");
    setMessage(null);
  };

  const startEditShape = useCallback(
    (targetFeature?: PlotFeature | null, clearForRedraw = false) => {
      if (!canEditShape) return;
      const feature = targetFeature ?? selectedFeature;
      if (modeRef.current === "edit" && !targetFeature) {
        resetDraftState();
        changeMode("idle");
        setMessage(null);
        return;
      }
      if (!feature) {
        setMessage({
          tone: "info",
          text: "Chọn một thửa đất trên bản đồ trước khi sửa.",
        });
        return;
      }
      const L = leafletRef.current;
      const map = mapRef.current;
      if (!L) return;

      resetDraftState();
      setSelectedCode(feature.properties.code);
      editTargetRef.current = feature;
      setUpdateAreaOnEdit(true);
      changeDrawStyle("point");
      changeMode("edit");

      // Ẩn nền màu đa giác cũ và đóng nhãn giữa thửa để nhìn rõ tán cây sầu riêng trên ảnh vệ tinh khi vẽ lại hoặc sửa
      const targetLayer = plotLayersRef.current.get(feature.properties.code);
      if (targetLayer) {
        targetLayer.setStyle(EDIT_GHOST_TARGET_STYLE);
        targetLayer.closeTooltip();
      }

      const initialPoints = extractOpenRingLatLngs(L, feature);
      if (map && initialPoints.length > 0) {
        const bounds = L.latLngBounds(initialPoints);
        if (bounds.isValid()) {
          const shouldAnimate = map.getZoom() >= 16.5;
          map.fitBounds(bounds.pad(0.42), {
            maxZoom: baseLayer === "satellite" ? 18.6 : 19.5,
            animate: shouldAnimate,
          });
        }
      }

      if (clearForRedraw) {
        if (initialPoints.length > 0) {
          pushHistorySnapshot(initialPoints);
        }
        verticesRef.current = [];
        redrawDraftRef.current([]);
        setPreview(EMPTY_PREVIEW);
        setMessage({
          tone: "info",
          text: `Đang vẽ lại thửa ${feature.properties.code}. Chấm các góc thửa trên bản đồ.`,
        });
      } else {
        verticesRef.current = initialPoints;
        redrawDraftRef.current(initialPoints);
        setPreview(previewFromLatLngs(initialPoints));
        setMessage(null);
      }
    },
    [baseLayer, canEditShape, changeDrawStyle, changeMode, pushHistorySnapshot, resetDraftState, selectedFeature, setSelectedCode],
  );

  const inspectPlotOnMap = useCallback(
    (feature: PlotFeature) => {
      const L = leafletRef.current;
      const map = mapRef.current;
      resetDraftState();
      changeMode("idle");
      setSelectedCode(feature.properties.code);
      setMessage(null);
      if (L && map) {
        const pts = extractOpenRingLatLngs(L, feature);
        if (pts.length > 0) {
          const bounds = L.latLngBounds(pts);
          if (bounds.isValid()) {
            map.fitBounds(bounds.pad(0.45), { maxZoom: 19 });
          }
        }
      }
    },
    [changeMode, resetDraftState, setSelectedCode],
  );

  useEffect(() => {
    if (!ready || !plots || plots.features.length === 0) return;
    if (pendingPlotAction) {
      const target = plots.features.find((f) => f.properties.code === pendingPlotAction.code);
      const timer = window.setTimeout(() => {
        if (target) {
          if (pendingPlotAction.action === "redraw" && canEditShape) {
            startEditShape(target, true);
          } else if (pendingPlotAction.action === "edit" && canEditShape) {
            startEditShape(target, false);
          } else {
            inspectPlotOnMap(target);
          }
        }
        onPendingPlotActionHandled?.();
      }, 0);
      return () => window.clearTimeout(timer);
    }
    const storedEditCode = consumePendingEditPlotCode();
    const codeToEdit = pendingEditCode || storedEditCode;
    if (!codeToEdit) return;
    const target = plots.features.find((f) => f.properties.code === codeToEdit);
    if (!target) return;
    const timer = window.setTimeout(() => {
      if (canEditShape) {
        startEditShape(target, false);
      } else {
        inspectPlotOnMap(target);
      }
      onPendingEditHandled?.();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [
    ready,
    plots,
    canEditShape,
    pendingPlotAction,
    onPendingPlotActionHandled,
    pendingEditCode,
    onPendingEditHandled,
    startEditShape,
    inspectPlotOnMap,
  ]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onEditEvent = (event: Event) => {
      const storedEditCode = consumePendingEditPlotCode();
      const code = (event as CustomEvent<string>).detail || storedEditCode;
      if (!code || !plots) return;
      const target = plots.features.find((f) => f.properties.code === code);
      if (target) {
        if (canEditShape) startEditShape(target, false);
        else inspectPlotOnMap(target);
      }
    };
    window.addEventListener(ADMIN_EDIT_PLOT_EVENT, onEditEvent);
    return () => window.removeEventListener(ADMIN_EDIT_PLOT_EVENT, onEditEvent);
  }, [canEditShape, inspectPlotOnMap, plots, startEditShape]);

  const cancelDraft = useCallback(() => {
    resetDraftState();
    changeMode("idle");
    setMessage(null);
  }, [changeMode, resetDraftState]);

  const closePanel = useCallback(() => {
    cancelDraft();
    setSelectedCode(null);
  }, [cancelDraft, setSelectedCode]);

  const zoomIn = () => {
    if (smoothZoomRef.current) smoothZoomRef.current.zoomBy(0.85);
    else mapRef.current?.zoomIn(0.85);
  };
  const zoomOut = () => {
    if (smoothZoomRef.current) smoothZoomRef.current.zoomBy(-0.85);
    else mapRef.current?.zoomOut(0.85);
  };

  const focusSelectedPlot = useCallback(() => {
    const L = leafletRef.current;
    const map = mapRef.current;
    if (!L || !map || !selectedFeature) return;
    const pts = extractOpenRingLatLngs(L, selectedFeature);
    if (pts.length === 0) return;
    const bounds = L.latLngBounds(pts);
    if (bounds.isValid()) {
      map.fitBounds(bounds.pad(0.32), { maxZoom: 19.5 });
    }
  }, [selectedFeature]);

  const fitPlots = () => {
    const map = mapRef.current;
    const group = plotGroupRef.current;
    if (!map || !group) return;
    const bounds = group.getBounds();
    if (bounds.isValid()) map.fitBounds(bounds.pad(0.08));
  };

  const savePlot = async () => {
    if (!draft) return;
    if (!form.code.trim()) {
      setMessage({ tone: "error", text: "Nhập mã thửa trước khi lưu." });
      return;
    }

    setSaving(true);
    try {
      const data = await createPlot({
        ...form,
        year: form.year ? Number(form.year) : undefined,
        geometry: draft.geometry,
      });

      setDraft(null);
      draftVerticesRef.current = [];
      hasDraftFormInitRef.current = false;
      draftGroupRef.current?.clearLayers();
      setComparison(null);
      compareGroupRef.current?.clearLayers();
      setPreview(EMPTY_PREVIEW);
      changeMode("idle");
      setSelectedCode(data.feature.properties.code);
      setMessage({
        tone: "ok",
        text: data.persisted
          ? "Đã lưu thông tin ranh giới thửa đất."
          : "Đã lưu tạm ranh giới thửa đất trong phiên hiện tại.",
      });
      toast.plotChanges(`Đã cập nhật bản đồ thửa đất ${data.feature.properties.code} thành công`);
      onChanged?.();
    } catch (error) {
      setMessage({
        tone: "error",
        text: error instanceof Error ? error.message : "Không lưu được thửa đất.",
      });
    } finally {
      setSaving(false);
    }
  };

  const saveMeasurement = async () => {
    if (!comparison) return;
    setSaving(true);
    try {
      const data = await saveMeasurementRequest({
        plotId: comparison.target.properties.id,
        plotCode: comparison.target.properties.code,
        measuredBy,
        geometry: comparison.geometry,
      });

      setMeasureSaved(true);
      setMessage({
        tone: "ok",
        text: data.persisted
          ? "Đã lưu kết quả đo đạc thực địa."
          : "Đã lưu tạm kết quả đo đạc trong phiên hiện tại.",
      });
      toast.success("Đã lưu kết quả đo đạc thực địa");
      onChanged?.();
    } catch (error) {
      setMessage({
        tone: "error",
        text: error instanceof Error ? error.message : "Không lưu được kết quả đo.",
      });
    } finally {
      setSaving(false);
    }
  };

  const applyComparisonToPlot = async () => {
    if (!comparison || saving) return;
    const plotCode = comparison.target.properties.code;
    setSaving(true);
    try {
      const res = await updatePlotGeometry(plotCode, {
        geometry: comparison.geometry,
        updateArea: true,
      });
      compareGroupRef.current?.clearLayers();
      compareTargetRef.current = null;
      setComparison(null);
      setMeasureSaved(false);
      setSelectedCode(res.feature.properties.code);
      setMessage({
        tone: "ok",
        text: `Đã áp dụng ranh giới mới cho thửa ${res.feature.properties.code}.`,
      });
      toast.plotChanges(`Đã cập nhật bản đồ thửa đất ${res.feature.properties.code} thành công`);
      notifyCountsChanged();
      onChanged?.();
    } catch (error) {
      setMessage({
        tone: "error",
        text: error instanceof Error ? error.message : "Không áp dụng được ranh giới mới.",
      });
    } finally {
      setSaving(false);
    }
  };

  const handleImportFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    if (file.size > 10 * 1024 * 1024) {
      setMessage({
        tone: "error",
        text: "Tệp GeoJSON không được vượt quá 10 MB.",
      });
      return;
    }

    setImporting(true);
    try {
      const text = await file.text();
      const collection = parseGeoJsonFeatureCollectionText(text);
      const data = await importCadastral(collection, file.name);

      setMessage({
        tone: "ok",
        text: `Đã nhập ${data.imported ?? 0} thửa từ ${file.name}${data.persisted ? " thành công." : " (lưu tạm trong phiên hiện tại)."
          }`,
      });
      toast.success(`Đã nhập ${data.imported ?? 0} thửa đất`);
      onChanged?.();
    } catch (error) {
      setMessage({
        tone: "error",
        text: error instanceof Error ? error.message : "Không nhập được tệp GeoJSON.",
      });
    } finally {
      setImporting(false);
    }
  };

  const showPopup = Boolean(selectedFeature) && !draft && !comparison && mode === "idle";
  const showPanel = mode === "idle" && Boolean(draft || comparison || (message && !selectedFeature));

  const panelRef = useRef<HTMLElement>(null);
  const panelHeadRef = useRef<HTMLDivElement>(null);
  const shellRef = useRef<HTMLDivElement>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const exitFullscreenMode = useCallback(() => {
    setIsFullscreen(false);
    if (getNativeFullscreenElement()) {
      void exitNativeFullscreen();
    }
    scheduleLeafletResize(mapRef.current);
  }, []);

  const toggleFullscreenMode = useCallback(() => {
    setIsFullscreen((prev) => {
      const next = !prev;
      if (next) {
        if (shellRef.current) {
          void requestNativeFullscreen(shellRef.current);
        }
      } else if (getNativeFullscreenElement()) {
        void exitNativeFullscreen();
      }
      scheduleLeafletResize(mapRef.current);
      return next;
    });
  }, []);

  useEffect(() => {
    if (typeof document === "undefined") return;
    const onFsChange = () => {
      const activeFsEl = getNativeFullscreenElement();
      if (!activeFsEl && shellRef.current) {
        setIsFullscreen((prev) => (prev ? false : prev));
      }
      scheduleLeafletResize(mapRef.current);
    };
    const onViewportSync = () => {
      scheduleLeafletResize(mapRef.current);
    };
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape" && isFullscreen && !getNativeFullscreenElement()) {
        e.stopPropagation();
        exitFullscreenMode();
      }
    };
    document.addEventListener("fullscreenchange", onFsChange);
    document.addEventListener("webkitfullscreenchange", onFsChange);
    window.addEventListener("orientationchange", onViewportSync);
    window.visualViewport?.addEventListener("resize", onViewportSync);
    window.addEventListener("keydown", onEsc);
    return () => {
      document.removeEventListener("fullscreenchange", onFsChange);
      document.removeEventListener("webkitfullscreenchange", onFsChange);
      window.removeEventListener("orientationchange", onViewportSync);
      window.visualViewport?.removeEventListener("resize", onViewportSync);
      window.removeEventListener("keydown", onEsc);
    };
  }, [isFullscreen, exitFullscreenMode]);

  const handleDismissPanel = useCallback(() => {
    const el = panelRef.current;
    if (el) {
      const closeDuration = animatePopupExit(el, null, "sheet");
      if (closeDuration <= 0) {
        closePanel();
        return;
      }
      window.setTimeout(() => {
        closePanel();
      }, closeDuration);
      return;
    }
    closePanel();
  }, [closePanel]);

  useEffect(() => {
    if (!showPanel || !panelRef.current) return;
    const el = panelRef.current;
    delete el.dataset.closing;
    el.style.removeProperty("animation");
    el.style.removeProperty("transition");
    el.style.removeProperty("transform");
    el.style.removeProperty("opacity");
    el.style.removeProperty("pointer-events");
  }, [showPanel]);

  useSheetSwipe({
    sheetRef: panelRef,
    handleRef: panelHeadRef,
    onDismiss: handleDismissPanel,
    enabled: showPanel,
  });

  const closeSelectedPopup = useCallback(() => {
    setSelectedCode(null);
  }, [setSelectedCode]);

  useBackLayer(Boolean(showPopup && selectedFeature), closeSelectedPopup);
  useBackLayer(Boolean(draft || comparison), handleDismissPanel);
  useBackLayer(mode !== "idle", cancelDraft);
  useBackLayer(isFullscreen, exitFullscreenMode);

  const { kicker: panelKicker, title: panelTitle } = panelHeading({
    mode,
    draft,
    comparison,
    selectedFeature,
    formCode: form.code,
  });

  return (
    <div
      ref={shellRef}
      className={`plotmap-shell ${mode !== "idle" ? "drawing" : ""} ${mode !== "idle" && drawStyle === "freehand" ? "is-freehand" : ""
        } ${isFullscreen ? "is-immersive-fullscreen" : ""}`}
      data-base-layer={baseLayer}
    >
      <div ref={mapElementRef} className="plotmap-canvas" />

      <MapToolbar
        baseLayer={baseLayer}
        mode={mode}
        ready={ready}
        canCompare={Boolean(selectedFeature || comparison)}
        canEditShape={canEditShape && Boolean(selectedFeature)}
        importing={importing}
        sidebarCollapsed={sidebarCollapsed}
        onToggleSidebar={!isFullscreen ? onToggleSidebar : undefined}
        onBaseLayerChange={setBaseLayer}
        onDraw={startDraw}
        onGps={startGps}
        onCompare={startCompare}
        onEditShape={canEditShape ? () => startEditShape() : undefined}
        onImport={() => fileInputRef.current?.click()}
      />

      <MapZoomControls
        onZoomIn={zoomIn}
        onZoomOut={zoomOut}
        onFit={fitPlots}
        onFocusSelected={selectedFeature && mode === "idle" ? focusSelectedPlot : undefined}
        zoomLevel={ready ? zoomLevel : undefined}
        drawingActive={mode !== "idle"}
        isFullscreen={isFullscreen}
        onToggleFullscreen={toggleFullscreenMode}
      />

      {mode !== "idle" && (
        <DrawHint
          mode={mode}
          plotCode={selectedFeature?.properties.code}
          ownerName={selectedFeature?.properties.owner}
          drawStyle={drawStyle}
          onDrawStyleChange={changeDrawStyle}
          preview={preview}
          declaredAreaHa={selectedFeature?.properties.areaHa}
          updateArea={updateAreaOnEdit}
          onUpdateAreaChange={setUpdateAreaOnEdit}
          gpsAccuracy={gpsAccuracy}
          saving={saving}
          canUndo={historyCounts.undo > 0}
          canRedo={historyCounts.redo > 0}
          selectedVertexIndex={selectedVertexIndex}
          message={message}
          onFinish={finishDraft}
          onCancel={cancelDraft}
          onUndo={handleUndo}
          onRedo={handleRedo}
          onDeleteSelectedVertex={handleDeleteSelectedVertex}
          onClearVertices={handleClearVertices}
          onResetOriginal={mode === "edit" ? resetEditOriginal : undefined}
          onFlyToCoord={handleFlyToCoord}
        />
      )}

      {loading && <LoadingToastBridge label="Đang tải dữ liệu thửa…" />}

      {showPanel && (
        <aside ref={panelRef} className="plotmap-panel">
          <div ref={panelHeadRef} className="pt-sheet-topbar">
            <div className="plotmap-panel-head">
              <div>
                <div className="plotmap-kicker">{panelKicker}</div>
                <div className="plotmap-title">{panelTitle}</div>
              </div>
              <button type="button" className="pp-close" onClick={handleDismissPanel} aria-label="Đóng">
                <CloseCircleIcon size={28} />
              </button>
            </div>
          </div>

          <div className="plotmap-panel-body">
            {message && <div className={`plotmap-note ${resolveNoteToneClass(message.tone)}`}>{message.text}</div>}

            {draft && (
              <DraftForm
                draft={draft}
                preview={preview}
                form={form}
                saving={saving}
                onChange={setForm}
                onResumeEdit={draft.vertexCount >= 3 ? resumeDraftEdit : undefined}
                onSave={savePlot}
                onCancel={cancelDraft}
              />
            )}

            {comparison && !draft && (
              <ComparisonResult
                comparison={comparison}
                measuredBy={measuredBy}
                saving={saving}
                saved={measureSaved}
                onMeasuredByChange={setMeasuredBy}
                onSave={saveMeasurement}
                onApplyToPlot={canEditShape ? applyComparisonToPlot : undefined}
                onRedraw={startCompare}
                onClose={closePanel}
              />
            )}
          </div>
        </aside>
      )}

      {showPopup && selectedFeature && (
        <PlotPopup
          feature={selectedFeature}
          overlaps={overlaps}
          onEditShape={canEditShape ? () => startEditShape(selectedFeature, false) : undefined}
          onRedrawShape={canEditShape ? () => startEditShape(selectedFeature, true) : undefined}
          onClose={() => setSelectedCode(null)}
        />
      )}

      <input
        ref={fileInputRef}
        type="file"
        accept=".geojson,application/geo+json,application/json"
        className="plotmap-file"
        onChange={handleImportFile}
      />
    </div>
  );
}
