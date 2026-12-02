import type * as Leaflet from "leaflet";
import type { FeatureCollection, Polygon } from "geojson";
import type { PlotCollection, PlotFeature } from "@/types/geo";
import {
  findSelfIntersections,
  intersectionGeometry,
  simplifyTrackPoints,
  wgs84DistanceMeters,
} from "@/utils/plot-utils";
import {
  cleanLatLngPoints,
  formatEdgeMeters,
  previewFromLatLngs,
} from "./map-helpers";
import { MAX_MAP_ZOOM, type SmoothMapZoomHandle } from "./map-layers";
import type { DrawStyle, MessageTone, Mode, PreviewState } from "./map-types";

export interface PendingPlotAction {
  code: string;
  action: "inspect" | "edit" | "redraw";
  seq: number;
}

export interface MapViewProps {
  plots: PlotCollection | null;
  loading?: boolean;
  canEditShape?: boolean;
  onChanged?: () => void;
  pendingEditCode?: string | null;
  onPendingEditHandled?: () => void;
  pendingPlotAction?: PendingPlotAction | null;
  onPendingPlotActionHandled?: () => void;
  sidebarCollapsed?: boolean;
  onToggleSidebar?: () => void;
}

export const MAX_HISTORY_STEPS = 80;
export const TAP_ZOOM_STEP = 0.45;

export const DRAFT_CLOSING_LINE_STYLE: Leaflet.PolylineOptions = {
  color: "#fde047",
  weight: 2,
  opacity: 0.9,
  dashArray: "5 5",
  interactive: false,
};

export const SELF_INTERSECTION_MARKER_STYLE: Leaflet.CircleMarkerOptions = {
  radius: 5,
  color: "#ffffff",
  weight: 1.8,
  fillColor: "#dc2626",
  fillOpacity: 1,
  interactive: false,
};

export const SELF_INTERSECTION_EDGE_STYLE: Leaflet.PolylineOptions = {
  color: "#dc2626",
  weight: 3.4,
  opacity: 0.98,
  dashArray: "4 4",
  interactive: false,
};

export const FROZEN_VERTEX_MARKER_STYLE: Leaflet.CircleMarkerOptions = {
  radius: 3.8,
  color: "#0f172a",
  weight: 1.5,
  fillColor: "#fde047",
  fillOpacity: 1,
  interactive: false,
};

export const OFFSCREEN_VERTEX_MARKER_STYLE: Leaflet.CircleMarkerOptions = {
  radius: 3,
  color: "#0f172a",
  weight: 1.2,
  fillColor: "#ffffff",
  fillOpacity: 1,
  interactive: false,
};

export const COMPARE_INTERSECTION_STYLE: Leaflet.PathOptions = {
  color: "#9c3125",
  weight: 1.5,
  fillColor: "#c0392b",
  fillOpacity: 0.42,
  interactive: false,
};

export const EDIT_GHOST_TARGET_STYLE: Leaflet.PathOptions = {
  fillOpacity: 0,
  opacity: 0.42,
  weight: 1.5,
  dashArray: "5 5",
};

export const FREEHAND_STROKE_STYLE: Leaflet.PolylineOptions = {
  color: "#fef08a",
  weight: 2.8,
  opacity: 0.96,
  interactive: false,
};

export function resolveDraftColors(mode: Mode): { strokeColor: string; fillColor: string } {
  if (mode === "edit") {
    return { strokeColor: "#f59e0b", fillColor: "#f59e0b" };
  }
  if (mode === "compare") {
    return { strokeColor: "#ea580c", fillColor: "#c05621" };
  }
  return { strokeColor: "#22c55e", fillColor: "#16a34a" };
}

export function resolveNoteToneClass(tone: MessageTone): string {
  return tone === "ok" ? "plotmap-note-ok" : tone === "error" ? "plotmap-note-error" : "plotmap-note-info";
}

let leafletModulePromise: Promise<typeof import("leaflet")> | null = null;

export function loadLeaflet(): Promise<typeof import("leaflet")> {
  if (!leafletModulePromise) {
    leafletModulePromise = import("leaflet");
  }
  return leafletModulePromise;
}

export function createDraftEdgeDimensionIcon(
  L: typeof import("leaflet"),
  meters: number,
): Leaflet.DivIcon {
  return L.divIcon({
    className: "plot-edge-dim-wrap",
    html: `<span class="plot-edge-dim-badge is-draft">${formatEdgeMeters(meters)}</span>`,
    iconSize: [0, 0],
  });
}

export function createMidpointGripIcon(L: typeof import("leaflet")): Leaflet.DivIcon {
  return L.divIcon({
    className: "plot-edit-midpoint-icon",
    html: `<span class="plot-midpoint-grip" title="Bấm hoặc kéo để chèn thêm đỉnh mới trên cạnh này"></span>`,
    iconSize: [12, 12],
    iconAnchor: [6, 6],
  });
}

export function createVertexGripIcon(
  L: typeof import("leaflet"),
  opts: { isFirstClosable: boolean; isSelected: boolean; editMode: boolean; index: number },
): Leaflet.DivIcon {
  const gripClasses = [
    "plot-vertex-grip",
    opts.isFirstClosable ? "is-first" : "",
    opts.isSelected ? "is-selected" : "",
    opts.editMode ? "is-edit" : "",
  ]
    .filter(Boolean)
    .join(" ");

  const tooltipText = opts.isFirstClosable
    ? "Đỉnh đầu #1: Bấm để khép kín và hoàn tất, kéo để dời góc"
    : `Đỉnh #${opts.index + 1}: Kéo để dời vị trí, bấm để chọn, chuột phải để xóa`;

  const size = opts.isFirstClosable ? 16 : 13;
  const anchor = size / 2;
  return L.divIcon({
    className: "plot-edit-vertex-icon",
    html: `<span class="${gripClasses}" title="${tooltipText}"></span>`,
    iconSize: [size, size],
    iconAnchor: [anchor, anchor],
  });
}

export function extractOpenRingLatLngs(
  L: typeof import("leaflet"),
  feature: PlotFeature,
): Leaflet.LatLng[] {
  const ring = feature.geometry.coordinates[0] ?? [];
  if (ring.length === 0) return [];
  const first = ring[0];
  const last = ring[ring.length - 1];
  const openRing =
    ring.length > 1 && first[0] === last[0] && first[1] === last[1] ? ring.slice(0, -1) : ring;
  return openRing.map(([lng, lat]) => L.latLng(lat, lng));
}

export function cloneLatLngList(
  L: typeof import("leaflet"),
  pts: ReadonlyArray<Leaflet.LatLng>,
): Leaflet.LatLng[] {
  return pts.map((pt) => L.latLng(pt.lat, pt.lng));
}

/**
 * Tìm vị trí cạnh gần điểm bấm nhất trong đa giác khép kín (hệ tọa độ pixel màn hình) để chèn thêm đỉnh mới.
 */
export function findNearestEdgeInsertIndex(
  map: Leaflet.Map | null,
  ring: ReadonlyArray<Leaflet.LatLng>,
  latlng: Leaflet.LatLng,
): number {
  if (!map || ring.length < 2) return ring.length;
  const clickPx = map.latLngToContainerPoint(latlng);
  let insertAt = ring.length;
  let bestDistSq = Infinity;
  for (let i = 0; i < ring.length; i += 1) {
    const pA = map.latLngToContainerPoint(ring[i]);
    const pB = map.latLngToContainerPoint(ring[(i + 1) % ring.length]);
    const dx = pB.x - pA.x;
    const dy = pB.y - pA.y;
    const lenSq = dx * dx + dy * dy;
    const t =
      lenSq <= 1e-9
        ? 0
        : Math.max(0, Math.min(1, ((clickPx.x - pA.x) * dx + (clickPx.y - pA.y) * dy) / lenSq));
    const ex = clickPx.x - (pA.x + t * dx);
    const ey = clickPx.y - (pA.y + t * dy);
    const distSq = ex * ex + ey * ey;
    if (distSq < bestDistSq) {
      bestDistSq = distSq;
      insertAt = i + 1;
    }
  }
  return insertAt;
}

export function computePlotCollectionBounds(
  L: typeof import("leaflet"),
  plots: PlotCollection | null | undefined,
): Leaflet.LatLngBounds | null {
  if (!plots || plots.features.length === 0) return null;
  const bounds = L.latLngBounds([]);
  for (const f of plots.features) {
    const ring = f.geometry?.coordinates?.[0];
    if (!ring) continue;
    for (const pt of ring) {
      if (Array.isArray(pt) && pt.length >= 2 && Number.isFinite(pt[0]) && Number.isFinite(pt[1])) {
        bounds.extend([pt[1], pt[0]]);
      }
    }
  }
  return bounds.isValid() ? bounds : null;
}

export function renderComparisonOverlayAndFit(
  L: typeof import("leaflet"),
  compareGroup: Leaflet.LayerGroup | null,
  map: Leaflet.Map | null,
  target: PlotFeature,
  geometry: Polygon,
  cleanedPoints: ReadonlyArray<Leaflet.LatLng>,
): void {
  const intersection = intersectionGeometry(target.geometry, geometry);
  if (intersection && compareGroup) {
    compareGroup.clearLayers();
    L.geoJSON(intersection, {
      style: COMPARE_INTERSECTION_STYLE,
    }).addTo(compareGroup);
  }

  if (map) {
    const bounds = L.latLngBounds([]);
    target.geometry.coordinates[0].forEach(([lng, lat]) => bounds.extend([lat, lng]));
    cleanedPoints.forEach((point) => bounds.extend(point));
    if (bounds.isValid()) map.fitBounds(bounds.pad(0.35), { maxZoom: 18 });
  }
}

export function parseGeoJsonFeatureCollectionText(rawText: string): FeatureCollection {
  const parsed = JSON.parse(rawText) as unknown;
  if (!parsed || typeof parsed !== "object" || (parsed as { type?: string }).type !== "FeatureCollection") {
    throw new Error("Tệp phải là GeoJSON FeatureCollection.");
  }
  return parsed as FeatureCollection;
}

/**
 * Ghép đường nét cong tự do vào đa giác khép kín đang sửa:
 * thay thế cung ngắn hơn giữa hai đỉnh gần điểm đầu và điểm cuối nét vẽ nhất.
 */
export function spliceCurveIntoClosedRing(
  existing: Leaflet.LatLng[],
  stroke: Leaflet.LatLng[],
): Leaflet.LatLng[] {
  const n = existing.length;
  if (n < 3 || stroke.length < 2) return [...existing, ...stroke];

  const startPt = stroke[0];
  const endPt = stroke[stroke.length - 1];

  let iStart = 0;
  let bestStartDist = Infinity;
  let iEnd = 0;
  let bestEndDist = Infinity;

  for (let i = 0; i < n; i += 1) {
    const dS = wgs84DistanceMeters(existing[i].lat, existing[i].lng, startPt.lat, startPt.lng);
    if (dS < bestStartDist) {
      bestStartDist = dS;
      iStart = i;
    }
    const dE = wgs84DistanceMeters(existing[i].lat, existing[i].lng, endPt.lat, endPt.lng);
    if (dE < bestEndDist) {
      bestEndDist = dE;
      iEnd = i;
    }
  }

  if (iStart === iEnd) {
    const nextIdx = (iStart + 1) % n;
    const prevIdx = (iStart - 1 + n) % n;
    const dNext = wgs84DistanceMeters(existing[nextIdx].lat, existing[nextIdx].lng, endPt.lat, endPt.lng);
    const dPrev = wgs84DistanceMeters(existing[prevIdx].lat, existing[prevIdx].lng, endPt.lat, endPt.lng);
    if (dNext <= dPrev) {
      iEnd = nextIdx;
    } else {
      iEnd = prevIdx;
    }
  }

  const forwardSteps = (iEnd - iStart + n) % n;
  const backwardSteps = (iStart - iEnd + n) % n;

  if (forwardSteps <= backwardSteps) {
    // Giữ cung từ iEnd -> iStart, thay cung iStart -> iEnd bằng stroke (theo chiều thuận)
    const kept: Leaflet.LatLng[] = [];
    let cursor = iEnd;
    while (cursor !== iStart) {
      kept.push(existing[cursor]);
      cursor = (cursor + 1) % n;
    }
    kept.push(existing[iStart]);
    const innerStroke = bestStartDist < 1.0 ? stroke.slice(1) : stroke;
    const trimmedStroke =
      bestEndDist < 1.0 && innerStroke.length > 0 ? innerStroke.slice(0, -1) : innerStroke;
    return cleanLatLngPoints([...kept, ...trimmedStroke]);
  }

  // Thay cung ngược từ iStart -> iEnd (tức chiều thuận là iEnd -> iStart với stroke đảo chiều)
  const kept: Leaflet.LatLng[] = [];
  let cursor = iStart;
  while (cursor !== iEnd) {
    kept.push(existing[cursor]);
    cursor = (cursor + 1) % n;
  }
  kept.push(existing[iEnd]);
  const reversed = [...stroke].reverse();
  const innerStroke = bestEndDist < 1.0 ? reversed.slice(1) : reversed;
  const trimmedStroke =
    bestStartDist < 1.0 && innerStroke.length > 0 ? innerStroke.slice(0, -1) : innerStroke;
  return cleanLatLngPoints([...kept, ...trimmedStroke]);
}

export interface DraftOverlayRenderParams {
  L: typeof import("leaflet");
  group: Leaflet.LayerGroup;
  map: Leaflet.Map | null;
  points: Leaflet.LatLng[];
  frozen: boolean;
  verticesRef: { current: Leaflet.LatLng[] };
  modeRef: { current: Mode };
  selectedVertexRef: { current: number | null };
  pushHistorySnapshot: (snapshot: ReadonlyArray<Leaflet.LatLng>) => void;
  syncSelectedVertex: (idx: number | null) => void;
  redraw: (points: Leaflet.LatLng[], frozen?: boolean) => void;
  setPreview: (next: PreviewState) => void;
  finishDraft: () => void;
  onMinVerticesWarning: () => void;
}

export function renderDraftOverlayLayers({
  L,
  group,
  map,
  points,
  frozen,
  verticesRef,
  modeRef,
  selectedVertexRef,
  pushHistorySnapshot,
  syncSelectedVertex,
  redraw,
  setPreview,
  finishDraft,
  onMinVerticesWarning,
}: DraftOverlayRenderParams): void {
  group.clearLayers();
  if (points.length === 0) return;

  const currentMode = modeRef.current;
  const editMode = currentMode === "edit";
  const interactiveHandles = !frozen && currentMode !== "idle";
  const { strokeColor, fillColor } = resolveDraftColors(currentMode);

  let polyLayer: Leaflet.Polygon | null = null;
  let mainLineLayer: Leaflet.Polyline | null = null;
  let closingLineLayer: Leaflet.Polyline | null = null;

  if (points.length >= 3) {
    polyLayer = L.polygon(
      points.map((point) => [point.lat, point.lng] as Leaflet.LatLngTuple),
      {
        color: strokeColor,
        weight: editMode || frozen ? 2.6 : 0,
        opacity: editMode || frozen ? 0.95 : 0,
        fillColor,
        fillOpacity: editMode ? 0.24 : 0.2,
        interactive: false,
      },
    ).addTo(group);
  }

  if (points.length >= 2 && !editMode && !frozen) {
    mainLineLayer = L.polyline(
      points.map((point) => [point.lat, point.lng] as Leaflet.LatLngTuple),
      { color: strokeColor, weight: 2.6, opacity: 0.96, interactive: false },
    ).addTo(group);

    if (points.length >= 3) {
      closingLineLayer = L.polyline(
        [
          [points[points.length - 1].lat, points[points.length - 1].lng],
          [points[0].lat, points[0].lng],
        ],
        DRAFT_CLOSING_LINE_STYLE,
      ).addTo(group);
    }
  } else if (points.length === 2 && (editMode || frozen)) {
    mainLineLayer = L.polyline(
      points.map((point) => [point.lat, point.lng] as Leaflet.LatLngTuple),
      { color: strokeColor, weight: 2.6, opacity: 0.95, dashArray: "5 4", interactive: false },
    ).addTo(group);
  }

  // Tô đỏ trực quan các cặp cạnh bị tự cắt chéo nhau (nếu có)
  const intersections = points.length >= 4 ? findSelfIntersections(points) : [];
  if (intersections.length > 0) {
    const flaggedEdges = new Set<number>();
    for (const hit of intersections) {
      flaggedEdges.add(hit.edgeA);
      flaggedEdges.add(hit.edgeB);
      L.circleMarker([hit.lat, hit.lng], SELF_INTERSECTION_MARKER_STYLE).addTo(group);
    }
    flaggedEdges.forEach((edgeIdx) => {
      const pA = points[edgeIdx];
      const pB = points[(edgeIdx + 1) % points.length];
      L.polyline(
        [
          [pA.lat, pA.lng],
          [pB.lat, pB.lng],
        ],
        SELF_INTERSECTION_EDGE_STYLE,
      ).addTo(group);
    });
  }

  const paddedBounds = map ? map.getBounds().pad(0.25) : null;

  // Nhãn chiều dài thực tế từng cạnh (mét) tự động lọc theo khoảng cách pixel, không giới hạn 24 đỉnh
  if (points.length >= 2) {
    const edgeCount = points.length >= 3 ? points.length : points.length - 1;
    let shownBadges = 0;
    let lastBadgePx: Leaflet.Point | null = null;

    for (let i = 0; i < edgeCount && shownBadges < 120; i += 1) {
      const p1 = points[i];
      const p2 = points[(i + 1) % points.length];
      const mid = L.latLng((p1.lat + p2.lat) * 0.5, (p1.lng + p2.lng) * 0.5);
      if (paddedBounds && !paddedBounds.contains(mid)) continue;

      const meters = wgs84DistanceMeters(p1.lat, p1.lng, p2.lat, p2.lng);
      if (!Number.isFinite(meters) || meters < 1.2) continue;

      if (map) {
        const px1 = map.latLngToContainerPoint(p1);
        const px2 = map.latLngToContainerPoint(p2);
        if (px1.distanceTo(px2) < 42) continue;
        const midPx = map.latLngToContainerPoint(mid);
        if (lastBadgePx && midPx.distanceTo(lastBadgePx) < 38) continue;
        lastBadgePx = midPx;
      }

      const dimIcon = createDraftEdgeDimensionIcon(L, meters);
      L.marker(mid, { icon: dimIcon, interactive: false, keyboard: false }).addTo(group);
      shownBadges += 1;
    }
  }

  if (!interactiveHandles) {
    for (let i = 0; i < points.length; i += 1) {
      if (paddedBounds && points.length > 100 && !paddedBounds.contains(points[i])) continue;
      L.circleMarker(points[i], FROZEN_VERTEX_MARKER_STYLE).addTo(group);
    }
    return;
  }

  // 1. Tay nắm trung điểm trên mọi cạnh đủ độ rộng hiển thị để chẻ cạnh, uốn đường cong không giới hạn
  if (points.length >= 2) {
    const edgeCount = points.length >= 3 ? points.length : points.length - 1;
    for (let i = 0; i < edgeCount; i += 1) {
      const p1 = points[i];
      const p2 = points[(i + 1) % points.length];
      const mid = L.latLng((p1.lat + p2.lat) * 0.5, (p1.lng + p2.lng) * 0.5);
      if (paddedBounds && !paddedBounds.contains(mid)) continue;

      if (map) {
        const px1 = map.latLngToContainerPoint(p1);
        const px2 = map.latLngToContainerPoint(p2);
        if (px1.distanceTo(px2) < 26) continue;
      }

      const midIcon = createMidpointGripIcon(L);
      const midMarker = L.marker(mid, { draggable: true, icon: midIcon }).addTo(group);
      let beforeMidDrag: Leaflet.LatLng[] | null = null;
      let insertedDuringDrag = false;
      let midRaf = 0;

      midMarker.on("click", (ev) => {
        L.DomEvent.stopPropagation(ev);
        if (insertedDuringDrag) return;
        pushHistorySnapshot(verticesRef.current);
        const next = [...verticesRef.current];
        next.splice(i + 1, 0, mid);
        verticesRef.current = next;
        syncSelectedVertex(i + 1);
        redraw(next);
        setPreview(previewFromLatLngs(next));
      });

      midMarker.on("dragstart", () => {
        beforeMidDrag = cloneLatLngList(L, verticesRef.current);
        const next = [...verticesRef.current];
        next.splice(i + 1, 0, midMarker.getLatLng());
        verticesRef.current = next;
        insertedDuringDrag = true;
      });

      midMarker.on("drag", () => {
        if (!insertedDuringDrag) return;
        const pos = midMarker.getLatLng();
        const next = [...verticesRef.current];
        next[i + 1] = pos;
        verticesRef.current = next;
        const tuples = next.map((pt) => [pt.lat, pt.lng] as Leaflet.LatLngTuple);
        polyLayer?.setLatLngs(tuples);
        mainLineLayer?.setLatLngs(tuples);
        if (closingLineLayer && next.length >= 3) {
          closingLineLayer.setLatLngs([
            [next[next.length - 1].lat, next[next.length - 1].lng],
            [next[0].lat, next[0].lng],
          ]);
        }
        if (midRaf === 0) {
          midRaf = window.requestAnimationFrame(() => {
            midRaf = 0;
            setPreview(previewFromLatLngs(verticesRef.current, { skipIntersections: true }));
          });
        }
      });

      midMarker.on("dragend", () => {
        if (midRaf) {
          window.cancelAnimationFrame(midRaf);
          midRaf = 0;
        }
        if (beforeMidDrag) {
          pushHistorySnapshot(beforeMidDrag);
          beforeMidDrag = null;
        }
        syncSelectedVertex(i + 1);
        redraw(verticesRef.current);
        setPreview(previewFromLatLngs(verticesRef.current));
      });
    }
  }

  // 2. Tay nắm từng đỉnh: kéo thả tự do ở mọi chế độ, chạm để chọn, chuột phải để xóa, chạm đỉnh #1 để khép kín
  points.forEach((point, idx) => {
    if (paddedBounds && points.length > 160 && idx !== 0 && !paddedBounds.contains(point)) {
      L.circleMarker(point, OFFSCREEN_VERTEX_MARKER_STYLE).addTo(group);
      return;
    }

    const isFirstClosable = idx === 0 && points.length >= 3 && !editMode;
    const isSelected = selectedVertexRef.current === idx;
    const vertexIcon = createVertexGripIcon(L, {
      isFirstClosable,
      isSelected,
      editMode,
      index: idx,
    });

    const marker = L.marker(point, {
      draggable: true,
      icon: vertexIcon,
      zIndexOffset: isFirstClosable ? 300 : isSelected ? 200 : 100,
    }).addTo(group);

    let dragRaf = 0;
    let wasDragged = false;
    let beforeVertexDrag: Leaflet.LatLng[] | null = null;

    marker.on("dragstart", () => {
      wasDragged = true;
      beforeVertexDrag = cloneLatLngList(L, verticesRef.current);
    });

    marker.on("drag", () => {
      const pos = marker.getLatLng();
      const next = [...verticesRef.current];
      next[idx] = pos;
      verticesRef.current = next;
      const tuples = next.map((pt) => [pt.lat, pt.lng] as Leaflet.LatLngTuple);
      polyLayer?.setLatLngs(tuples);
      mainLineLayer?.setLatLngs(tuples);
      if (closingLineLayer && next.length >= 3) {
        closingLineLayer.setLatLngs([
          [next[next.length - 1].lat, next[next.length - 1].lng],
          [next[0].lat, next[0].lng],
        ]);
      }
      if (dragRaf === 0) {
        dragRaf = window.requestAnimationFrame(() => {
          dragRaf = 0;
          setPreview(previewFromLatLngs(verticesRef.current, { skipIntersections: true }));
        });
      }
    });

    marker.on("dragend", () => {
      if (dragRaf) {
        window.cancelAnimationFrame(dragRaf);
        dragRaf = 0;
      }
      if (beforeVertexDrag) {
        pushHistorySnapshot(beforeVertexDrag);
        beforeVertexDrag = null;
      }
      syncSelectedVertex(idx);
      redraw(verticesRef.current);
      setPreview(previewFromLatLngs(verticesRef.current));
      window.setTimeout(() => {
        wasDragged = false;
      }, 50);
    });

    marker.on("click", (ev) => {
      L.DomEvent.stopPropagation(ev);
      if (wasDragged) return;
      if (isFirstClosable) {
        finishDraft();
        return;
      }
      const nextSel = selectedVertexRef.current === idx ? null : idx;
      syncSelectedVertex(nextSel);
      redraw(verticesRef.current);
    });

    marker.on("contextmenu", (ev) => {
      L.DomEvent.stopPropagation(ev);
      if (modeRef.current === "edit" && verticesRef.current.length <= 3) {
        onMinVerticesWarning();
        return;
      }
      pushHistorySnapshot(verticesRef.current);
      const next = verticesRef.current.filter((_, itemIdx) => itemIdx !== idx);
      verticesRef.current = next;
      syncSelectedVertex(null);
      redraw(next);
      setPreview(previewFromLatLngs(next));
    });
  });
}

export interface FreehandControllerParams {
  L: typeof import("leaflet");
  map: Leaflet.Map;
  draftGroupRef: { current: Leaflet.LayerGroup | null };
  verticesRef: { current: Leaflet.LatLng[] };
  modeRef: { current: Mode };
  drawStyleRef: { current: DrawStyle };
  addVertex: (latlng: Leaflet.LatLng) => void;
  pushHistorySnapshot: (snapshot: ReadonlyArray<Leaflet.LatLng>) => void;
  syncSelectedVertex: (idx: number | null) => void;
  redraw: (points: Leaflet.LatLng[]) => void;
  setPreview: (next: PreviewState) => void;
  clearMessage: () => void;
}

export function attachFreehandDrawController({
  L,
  map,
  draftGroupRef,
  verticesRef,
  modeRef,
  drawStyleRef,
  addVertex,
  pushHistorySnapshot,
  syncSelectedVertex,
  redraw,
  setPreview,
  clearMessage,
}: FreehandControllerParams): () => void {
  const container = map.getContainer();
  let strokeActive = false;
  let strokePoints: Leaflet.LatLng[] = [];
  let lastPx: Leaflet.Point | null = null;
  let startPx: Leaflet.Point | null = null;
  let tempStrokeLine: Leaflet.Polyline | null = null;

  const cancelStroke = () => {
    strokeActive = false;
    strokePoints = [];
    lastPx = null;
    startPx = null;
    if (tempStrokeLine) {
      tempStrokeLine.remove();
      tempStrokeLine = null;
    }
  };

  const getClientPoint = (clientX: number, clientY: number): Leaflet.Point => {
    const rect = container.getBoundingClientRect();
    return L.point(clientX - rect.left, clientY - rect.top);
  };

  const beginStroke = (clientX: number, clientY: number, target: EventTarget | null) => {
    if (modeRef.current === "idle" || drawStyleRef.current !== "freehand") return false;
    const el = target as HTMLElement | null;
    if (el?.closest(".leaflet-marker-icon, .leaflet-control")) return false;
    const group = draftGroupRef.current;
    if (!group) return false;

    const pt = getClientPoint(clientX, clientY);
    const latlng = map.containerPointToLatLng(pt);
    strokeActive = true;
    startPx = pt;
    lastPx = pt;
    strokePoints = [latlng];
    tempStrokeLine = L.polyline([[latlng.lat, latlng.lng]], FREEHAND_STROKE_STYLE).addTo(group);
    return true;
  };

  const moveStroke = (clientX: number, clientY: number) => {
    if (!strokeActive || !lastPx || !tempStrokeLine) return;
    const pt = getClientPoint(clientX, clientY);
    if (pt.distanceTo(lastPx) < 4) return;
    const latlng = map.containerPointToLatLng(pt);
    const prevLatLng = strokePoints[strokePoints.length - 1];
    if (prevLatLng && wgs84DistanceMeters(prevLatLng.lat, prevLatLng.lng, latlng.lat, latlng.lng) < 0.45) {
      return;
    }
    lastPx = pt;
    strokePoints.push(latlng);
    tempStrokeLine.addLatLng(latlng);
  };

  const finishStroke = (clientX?: number, clientY?: number) => {
    if (!strokeActive) return;
    const rawStroke = [...strokePoints];
    const originPx = startPx;
    const endPx =
      clientX !== undefined && clientY !== undefined ? getClientPoint(clientX, clientY) : lastPx;
    cancelStroke();

    if (rawStroke.length === 0) return;

    if (rawStroke.length < 2 || (originPx && endPx && originPx.distanceTo(endPx) < 6)) {
      addVertex(rawStroke[0]);
      return;
    }

    let simplified = simplifyTrackPoints(rawStroke, 0.35);
    if (simplified.length < 2) {
      addVertex(rawStroke[0]);
      return;
    }

    const existing = verticesRef.current;
    pushHistorySnapshot(existing);

    if (modeRef.current === "edit" && existing.length >= 3) {
      const merged = spliceCurveIntoClosedRing(existing, simplified);
      verticesRef.current = merged;
      syncSelectedVertex(null);
      redraw(merged);
      setPreview(previewFromLatLngs(merged));
      clearMessage();
      return;
    }

    if (existing.length === 0 && simplified.length >= 5) {
      const firstPx = map.latLngToContainerPoint(simplified[0]);
      const tailPx = map.latLngToContainerPoint(simplified[simplified.length - 1]);
      if (firstPx.distanceTo(tailPx) <= 18) {
        simplified = simplified.slice(0, -1);
      }
    } else if (existing.length > 0) {
      const lastExisting = existing[existing.length - 1];
      if (
        wgs84DistanceMeters(lastExisting.lat, lastExisting.lng, simplified[0].lat, simplified[0].lng) <
        0.8
      ) {
        simplified = simplified.slice(1);
      }
    }

    const combined = cleanLatLngPoints([...existing, ...simplified]);
    verticesRef.current = combined;
    syncSelectedVertex(combined.length > 0 ? combined.length - 1 : null);
    redraw(combined);
    setPreview(previewFromLatLngs(combined));
    clearMessage();
  };

  const onMouseDown = (ev: MouseEvent) => {
    if (ev.button !== 0) return;
    if (beginStroke(ev.clientX, ev.clientY, ev.target)) {
      ev.preventDefault();
    }
  };
  const onMouseMove = (ev: MouseEvent) => {
    if (!strokeActive) return;
    ev.preventDefault();
    moveStroke(ev.clientX, ev.clientY);
  };
  const onMouseUp = (ev: MouseEvent) => {
    if (!strokeActive) return;
    finishStroke(ev.clientX, ev.clientY);
  };

  const onTouchStart = (ev: TouchEvent) => {
    if (ev.touches.length > 1) {
      cancelStroke();
      return;
    }
    const touch = ev.touches[0];
    if (!touch) return;
    if (beginStroke(touch.clientX, touch.clientY, ev.target) && ev.cancelable) {
      ev.preventDefault();
    }
  };
  const onTouchMove = (ev: TouchEvent) => {
    if (ev.touches.length > 1) {
      cancelStroke();
      return;
    }
    if (!strokeActive) return;
    const touch = ev.touches[0];
    if (!touch) return;
    if (ev.cancelable) ev.preventDefault();
    moveStroke(touch.clientX, touch.clientY);
  };
  const onTouchEnd = (ev: TouchEvent) => {
    if (!strokeActive) return;
    const touch = ev.changedTouches[0];
    finishStroke(touch?.clientX, touch?.clientY);
  };

  container.addEventListener("mousedown", onMouseDown);
  window.addEventListener("mousemove", onMouseMove);
  window.addEventListener("mouseup", onMouseUp);
  container.addEventListener("touchstart", onTouchStart, { passive: false });
  container.addEventListener("touchmove", onTouchMove, { passive: false });
  window.addEventListener("touchend", onTouchEnd);

  return () => {
    cancelStroke();
    container.removeEventListener("mousedown", onMouseDown);
    window.removeEventListener("mousemove", onMouseMove);
    window.removeEventListener("mouseup", onMouseUp);
    container.removeEventListener("touchstart", onTouchStart);
    container.removeEventListener("touchmove", onTouchMove);
    window.removeEventListener("touchend", onTouchEnd);
  };
}

export interface DrawingKeyboardShortcutParams {
  mapRef: { current: Leaflet.Map | null };
  modeRef: { current: Mode };
  verticesRef: { current: Leaflet.LatLng[] };
  hoverLatLngRef: { current: Leaflet.LatLng | null };
  keyZoomHoldingRef: { current: boolean };
  defaultZoomSnapRef: { current: number };
  smoothZoomRef: { current: SmoothMapZoomHandle | null };
  saving: boolean;
  setZoomLevel: (z: number) => void;
  redraw: (points: Leaflet.LatLng[]) => void;
  onUndo: () => void;
  onRedo: () => void;
  onFinish: () => void;
}

export function attachDrawingKeyboardShortcuts({
  mapRef,
  modeRef,
  verticesRef,
  hoverLatLngRef,
  keyZoomHoldingRef,
  defaultZoomSnapRef,
  smoothZoomRef,
  saving,
  setZoomLevel,
  redraw,
  onUndo,
  onRedo,
  onFinish,
}: DrawingKeyboardShortcutParams): () => void {
  let activeZoomKey: "F1" | "F2" | null = null;
  let holdDelayTimer: number | null = null;
  let holdRafId = 0;
  let holdStartMs = 0;
  let lastFrameMs = 0;
  let lastUiSyncMs = 0;
  let currentHoldZoom = 0;
  let pendingTargetZoom: number | null = null;
  let pendingTargetUntilMs = 0;
  let lastUndoRepeatMs = 0;

  const clampZoom = (z: number, map: Leaflet.Map) => {
    const minZ = map.getMinZoom() || 9;
    const maxZ = map.getMaxZoom() || MAX_MAP_ZOOM;
    return Math.min(maxZ, Math.max(minZ, z));
  };

  const stopKeyZoom = () => {
    if (holdDelayTimer !== null) {
      window.clearTimeout(holdDelayTimer);
      holdDelayTimer = null;
    }
    if (holdRafId) {
      window.cancelAnimationFrame(holdRafId);
      holdRafId = 0;
    }
    const wasHolding = keyZoomHoldingRef.current;
    keyZoomHoldingRef.current = false;
    activeZoomKey = null;

    const map = mapRef.current;
    if (map) {
      map.options.zoomSnap = defaultZoomSnapRef.current;
      if (wasHolding) {
        setZoomLevel(map.getZoom());
        if (modeRef.current !== "idle" && verticesRef.current.length > 0) {
          redraw(verticesRef.current);
        }
      }
    }
  };

  const startHoldZoomLoop = (key: "F1" | "F2") => {
    const map = mapRef.current;
    if (!map || holdRafId) return;
    const dir = key === "F1" ? 1 : -1;
    smoothZoomRef.current?.cancel();
    (map as unknown as { _stop?: () => void })._stop?.();
    map.options.zoomSnap = 0;
    keyZoomHoldingRef.current = true;
    currentHoldZoom = map.getZoom();
    const now = performance.now();
    holdStartMs = now;
    lastFrameMs = now;
    lastUiSyncMs = now;

    const step = (frameNow: number) => {
      const activeMap = mapRef.current;
      if (!activeMap || activeZoomKey !== key) {
        stopKeyZoom();
        return;
      }
      const dt = Math.min(0.05, Math.max(0, (frameNow - lastFrameMs) / 1000));
      lastFrameMs = frameNow;
      const heldSec = (frameNow - holdStartMs) / 1000;
      const speedPerSec = Math.min(3.8, 1.75 + heldSec * 1.35);
      const nextZoom = clampZoom(currentHoldZoom + dir * speedPerSec * dt, activeMap);
      if (Math.abs(nextZoom - currentHoldZoom) > 0.0001) {
        currentHoldZoom = nextZoom;
        const anchor = hoverLatLngRef.current ?? activeMap.getCenter();
        activeMap.setZoomAround(anchor, currentHoldZoom, { animate: false });
        if (frameNow - lastUiSyncMs >= 90) {
          lastUiSyncMs = frameNow;
          setZoomLevel(currentHoldZoom);
        }
      }
      holdRafId = window.requestAnimationFrame(step);
    };

    holdRafId = window.requestAnimationFrame(step);
  };

  const onKeyDown = (ev: KeyboardEvent) => {
    if (document.querySelector('.modal-overlay, [role="dialog"][aria-modal="true"]')) return;

    if ((ev.key === "F1" || ev.key === "F2") && !ev.ctrlKey && !ev.altKey && !ev.metaKey) {
      ev.preventDefault();
      ev.stopPropagation();
      const map = mapRef.current;
      if (!map) return;

      if (ev.repeat) {
        if (activeZoomKey === ev.key && !holdRafId) {
          if (holdDelayTimer !== null) {
            window.clearTimeout(holdDelayTimer);
            holdDelayTimer = null;
          }
          startHoldZoomLoop(ev.key);
        }
        return;
      }

      if (activeZoomKey && activeZoomKey !== ev.key) {
        stopKeyZoom();
      }
      activeZoomKey = ev.key;
      const dir = ev.key === "F1" ? 1 : -1;
      const now = performance.now();
      const baseZoom =
        pendingTargetZoom !== null && now < pendingTargetUntilMs ? pendingTargetZoom : map.getZoom();
      const nextZoom = clampZoom(baseZoom + dir * TAP_ZOOM_STEP, map);
      pendingTargetZoom = nextZoom;
      pendingTargetUntilMs = now + 260;

      map.options.zoomSnap = 0;
      const anchor = hoverLatLngRef.current ?? map.getCenter();
      map.setZoomAround(anchor, nextZoom, { animate: true });

      if (holdDelayTimer !== null) window.clearTimeout(holdDelayTimer);
      holdDelayTimer = window.setTimeout(() => {
        holdDelayTimer = null;
        if (activeZoomKey === ev.key) {
          startHoldZoomLoop(ev.key);
        }
      }, 165);
      return;
    }

    if (ev.key === "F3" && !ev.ctrlKey && !ev.altKey && !ev.metaKey) {
      ev.preventDefault();
      ev.stopPropagation();
      if (saving) return;
      const now = performance.now();
      if (ev.repeat && now - lastUndoRepeatMs < 180) return;
      lastUndoRepeatMs = now;
      onUndo();
      return;
    }

    const target = ev.target as HTMLElement | null;
    if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;

    if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === "z") {
      ev.preventDefault();
      if (ev.shiftKey) {
        onRedo();
      } else {
        onUndo();
      }
      return;
    }
    if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === "y") {
      ev.preventDefault();
      onRedo();
      return;
    }
    if (ev.key === "Backspace") {
      ev.preventDefault();
      onUndo();
      return;
    }
    if (ev.key === "Enter" && verticesRef.current.length >= 3 && !saving) {
      ev.preventDefault();
      onFinish();
    }
  };

  const onKeyUp = (ev: KeyboardEvent) => {
    if ((ev.key === "F1" || ev.key === "F2") && activeZoomKey === ev.key) {
      ev.preventDefault();
      stopKeyZoom();
    }
  };

  window.addEventListener("keydown", onKeyDown, { capture: true });
  window.addEventListener("keyup", onKeyUp, { capture: true });
  window.addEventListener("blur", stopKeyZoom);
  return () => {
    stopKeyZoom();
    window.removeEventListener("keydown", onKeyDown, { capture: true });
    window.removeEventListener("keyup", onKeyUp, { capture: true });
    window.removeEventListener("blur", stopKeyZoom);
  };
}
