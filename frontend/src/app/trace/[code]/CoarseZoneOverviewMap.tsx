"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import "leaflet/dist/leaflet.css";
import type * as Leaflet from "leaflet";
import type { GeoJsonObject } from "geojson";
import {
  createLatestSatelliteLayer,
  preconnectMapTileOrigins,
  warmSatelliteTilesAt,
} from "@/components/map/map-layers";
import { useBackLayer } from "@/lib/back-navigation";
import {
  exitNativeFullscreen,
  getNativeFullscreenElement,
  requestNativeFullscreen,
  scheduleLeafletResize,
} from "@/lib/fullscreen";
import { isLowEndDevice } from "@/lib/network";
import { lockRootScroll } from "@/lib/scroll-lock";
import { TRACE_UI_COPY, type TraceLang } from "./trace-i18n";

export interface AuthorizedTraceParcel {
  plotCode: string;
  householdName?: string | null;
  areaHa?: number | null;
  variety?: string | null;
  sheetNo?: string | null;
  parcelNo?: string | null;
  status?: string | null;
  lat?: number | null;
  lng?: number | null;
  geometryJson?: string | null;
}

export interface CoarseZoneOverviewMapProps {
  centerLat: number;
  centerLng: number;
  radiusMeters: number;
  zoom?: number;
  label: string;
  pucCode: string;
  adminLocation?: string;
  lang?: TraceLang;
  authorizedParcels?: AuthorizedTraceParcel[];
}

let leafletPromise: Promise<typeof import("leaflet")> | null = null;
function loadLeaflet() {
  if (!leafletPromise) {
    leafletPromise = import("leaflet");
  }
  return leafletPromise;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function resolveParcelColors(status?: string | null): { stroke: string; fill: string } {
  if (status === "violation") {
    return { stroke: "#ef4444", fill: "#dc2626" };
  }
  if (status === "pending" || status === "improve") {
    return { stroke: "#fbbf24", fill: "#d97706" };
  }
  return { stroke: "#4ade80", fill: "#22c55e" };
}

/**
 * Bản đồ vệ tinh thực địa trên hồ sơ truy xuất:
 * - Cấp 1 (Công khai) và Cấp 2 (Doanh nghiệp): chỉ khoanh phạm vi khái quát cấp vùng trồng
 *   (tọa độ làm tròn 2 chữ số thập phân) nhằm bảo mật vị trí vườn cá nhân nông hộ.
 * - Cấp 3 (Cơ quan thẩm quyền / Quản trị / Thanh tra thực địa được phê duyệt): vẽ trực tiếp
 *   đa giác ranh giới GIS thực tế của thửa đất nông hộ và tự động căn khung nhìn vào thửa đất.
 */
export default function CoarseZoneOverviewMap({
  centerLat,
  centerLng,
  radiusMeters,
  zoom = 14,
  label,
  pucCode,
  adminLocation,
  lang = "vi",
  authorizedParcels,
}: CoarseZoneOverviewMapProps) {
  const blockRef = useRef<HTMLDivElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<Leaflet.Map | null>(null);
  const parcelBoundsRef = useRef<Leaflet.LatLngBounds | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const exitFullscreen = useCallback(() => {
    setIsFullscreen(false);
    if (getNativeFullscreenElement()) {
      void exitNativeFullscreen();
    }
    scheduleLeafletResize(mapRef.current);
  }, []);

  const toggleFullscreen = useCallback(() => {
    setIsFullscreen((prev) => {
      const next = !prev;
      if (next) {
        if (blockRef.current) {
          void requestNativeFullscreen(blockRef.current);
        }
      } else if (getNativeFullscreenElement()) {
        void exitNativeFullscreen();
      }
      scheduleLeafletResize(mapRef.current);
      return next;
    });
  }, []);

  useBackLayer(isFullscreen, exitFullscreen);

  useEffect(() => {
    if (!isFullscreen || typeof document === "undefined") return;
    const unlock = lockRootScroll();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !getNativeFullscreenElement()) {
        e.stopPropagation();
        exitFullscreen();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      unlock();
      window.removeEventListener("keydown", onKey);
    };
  }, [isFullscreen, exitFullscreen]);

  useEffect(() => {
    if (typeof document === "undefined") return;
    const onFsChange = () => {
      if (!getNativeFullscreenElement()) {
        setIsFullscreen((prev) => (prev ? false : prev));
      }
      scheduleLeafletResize(mapRef.current);
    };
    const onViewportSync = () => {
      scheduleLeafletResize(mapRef.current);
    };
    document.addEventListener("fullscreenchange", onFsChange);
    document.addEventListener("webkitfullscreenchange", onFsChange);
    window.addEventListener("orientationchange", onViewportSync);
    window.visualViewport?.addEventListener("resize", onViewportSync);
    return () => {
      document.removeEventListener("fullscreenchange", onFsChange);
      document.removeEventListener("webkitfullscreenchange", onFsChange);
      window.removeEventListener("orientationchange", onViewportSync);
      window.visualViewport?.removeEventListener("resize", onViewportSync);
    };
  }, []);

  const t = TRACE_UI_COPY[lang].zone;

  const validParcels = useMemo(
    () =>
      (authorizedParcels ?? []).filter(
        (p) =>
          Boolean(p.geometryJson && p.geometryJson.trim()) ||
          (p.lat !== null &&
            p.lat !== undefined &&
            p.lng !== null &&
            p.lng !== undefined &&
            Number.isFinite(p.lat) &&
            Number.isFinite(p.lng)),
      ),
    [authorizedParcels],
  );

  const hasParcelBoundaries = validParcels.length > 0;
  const parcelsKey = useMemo(
    () =>
      validParcels
        .map(
          (p) =>
            `${p.plotCode}:${p.householdName || ""}:${p.areaHa ?? ""}:${p.status || ""}:${p.lat ?? ""},${p.lng ?? ""}:${(p.geometryJson || "").length}`,
        )
        .join("|"),
    [validParcels],
  );

  const safeLat = Number.isFinite(centerLat) ? Number(centerLat.toFixed(2)) : 13.12;
  const safeLng = Number.isFinite(centerLng) ? Number(centerLng.toFixed(2)) : 108.22;
  const safeRadius = Number.isFinite(radiusMeters) && radiusMeters > 0 ? radiusMeters : 2500;
  const initialZoom = Math.min(16, Math.max(12, Number.isFinite(zoom) ? Math.max(zoom, 14) : 14));

  const firstParcelLat =
    validParcels[0]?.lat !== null &&
    validParcels[0]?.lat !== undefined &&
    Number.isFinite(validParcels[0].lat)
      ? Number(validParcels[0].lat)
      : safeLat;
  const firstParcelLng =
    validParcels[0]?.lng !== null &&
    validParcels[0]?.lng !== undefined &&
    Number.isFinite(validParcels[0].lng)
      ? Number(validParcels[0].lng)
      : safeLng;

  const dirLat = lang === "vi" ? "B" : "N";
  const dirLng = lang === "vi" ? "Đ" : "E";
  const coordLabel = `${safeLat.toFixed(2)}°${dirLat}, ${safeLng.toFixed(2)}°${dirLng}`;

  const headerTitle = hasParcelBoundaries
    ? validParcels.length === 1
      ? lang === "zh"
        ? `地块卫星边界图 (${validParcels[0].plotCode}${validParcels[0].householdName ? ` - ${validParcels[0].householdName}` : ""})`
        : lang === "en"
          ? `Satellite Parcel Boundary Map (${validParcels[0].plotCode}${validParcels[0].householdName ? ` - ${validParcels[0].householdName}` : ""})`
          : `Bản đồ vệ tinh ranh giới thửa đất (${validParcels[0].plotCode}${validParcels[0].householdName ? ` - ${validParcels[0].householdName}` : ""})`
      : lang === "zh"
        ? `地块卫星边界图 (${validParcels.length} 个地块${pucCode ? ` - ${pucCode}` : ""})`
        : lang === "en"
          ? `Satellite Parcel Boundary Map (${validParcels.length} plots${pucCode ? ` - ${pucCode}` : ""})`
          : `Bản đồ vệ tinh ranh giới thửa đất (${validParcels.length} thửa${pucCode ? ` - ${pucCode}` : ""})`
    : t.coarseMapTitle(pucCode);

  const recenterLabel = hasParcelBoundaries
    ? validParcels.length === 1
      ? lang === "zh"
        ? "定位地块"
        : lang === "en"
          ? "Center Parcel"
          : "Về thửa đất"
      : lang === "zh"
        ? "定位全部地块"
        : lang === "en"
          ? "Fit Parcels"
          : "Về cụm thửa"
    : lang === "zh"
      ? "回到产区中心"
      : lang === "en"
        ? "Reset View"
        : "Về tâm vùng";

  const showSubMetaOnChip = validParcels.length <= 3;
  const enableParcelPopup = hasParcelBoundaries && !showSubMetaOnChip;

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof window === "undefined") return;

    let cancelled = false;
    let resizeObserver: ResizeObserver | null = null;
    parcelBoundsRef.current = null;

    preconnectMapTileOrigins({ chinaSafe: true });
    warmSatelliteTilesAt(
      hasParcelBoundaries ? firstParcelLat : safeLat,
      hasParcelBoundaries ? firstParcelLng : safeLng,
      hasParcelBoundaries ? 17 : initialZoom,
      { chinaSafe: true },
    );

    void loadLeaflet().then((mod) => {
      if (cancelled || !containerRef.current) return;
      const L = ((mod as unknown as { default?: typeof import("leaflet") }).default ??
        mod) as typeof import("leaflet");
      const lowEnd = isLowEndDevice();

      const map = L.map(containerRef.current, {
        center: [
          hasParcelBoundaries ? firstParcelLat : safeLat,
          hasParcelBoundaries ? firstParcelLng : safeLng,
        ],
        zoom: hasParcelBoundaries ? 17 : initialZoom,
        minZoom: 10,
        maxZoom: 19,
        zoomControl: false,
        attributionControl: false,
        preferCanvas: true,
      });
      mapRef.current = map;

      L.control.zoom({ position: "bottomright" }).addTo(map);

      const satLayer = createLatestSatelliteLayer(L, lowEnd, 19, 2, { chinaSafe: true });
      satLayer.addTo(map);

      if (hasParcelBoundaries) {
        const combinedBounds = L.latLngBounds([]);
        const showChipOnMap = validParcels.length <= 18;

        const buildPopupHtml = (p: AuthorizedTraceParcel) => {
          const ownerLbl = lang === "zh" ? "农户" : lang === "en" ? "Household" : "Chủ hộ";
          const areaLbl = lang === "zh" ? "面积" : lang === "en" ? "Area" : "Diện tích";
          const cadLbl = lang === "zh" ? "地籍" : lang === "en" ? "Cadastral" : "Địa chính";
          const varLbl = lang === "zh" ? "品种" : lang === "en" ? "Variety" : "Giống";
          const rows: string[] = [];
          if (p.householdName) {
            rows.push(`<div class="tr-parcel-popup-row"><span>${ownerLbl}</span><strong>${escapeHtml(p.householdName)}</strong></div>`);
          }
          if (p.areaHa !== null && p.areaHa !== undefined && p.areaHa > 0) {
            rows.push(`<div class="tr-parcel-popup-row"><span>${areaLbl}</span><strong>${escapeHtml(String(p.areaHa))} ha</strong></div>`);
          }
          if (p.sheetNo || p.parcelNo) {
            const cadVal =
              lang === "zh"
                ? `第 ${p.sheetNo || "-"} 图 / 第 ${p.parcelNo || "-"} 号`
                : lang === "en"
                  ? `Sheet ${p.sheetNo || "-"} / Parcel ${p.parcelNo || "-"}`
                  : `Tờ ${p.sheetNo || "-"}, Thửa ${p.parcelNo || "-"}`;
            rows.push(`<div class="tr-parcel-popup-row"><span>${cadLbl}</span><strong>${escapeHtml(cadVal)}</strong></div>`);
          }
          if (p.variety) {
            rows.push(`<div class="tr-parcel-popup-row"><span>${varLbl}</span><strong>${escapeHtml(p.variety)}</strong></div>`);
          }
          return `<div class="tr-parcel-popup">
            <div class="tr-parcel-popup-code">${escapeHtml(p.plotCode)}</div>
            <div class="tr-parcel-popup-rows">${rows.join("")}</div>
          </div>`;
        };

        for (const p of validParcels) {
          const { stroke, fill } = resolveParcelColors(p.status);
          const popupHtml = enableParcelPopup ? buildPopupHtml(p) : null;
          let labelPoint: Leaflet.LatLng | null = null;
          let drewPolygon = false;

          if (p.geometryJson && p.geometryJson.trim()) {
            try {
              const parsed = JSON.parse(p.geometryJson) as GeoJsonObject;
              const geoLayer = L.geoJSON(parsed, {
                interactive: enableParcelPopup,
                style: () => ({
                  color: stroke,
                  weight: 2.6,
                  opacity: 0.98,
                  fillColor: fill,
                  fillOpacity: 0.24,
                }),
              });
              const layerBounds = geoLayer.getBounds();
              if (layerBounds.isValid()) {
                if (popupHtml) {
                  geoLayer.bindPopup(popupHtml, {
                    className: "pt-balanced-popup",
                    maxWidth: 268,
                  });
                }
                geoLayer.addTo(map);
                combinedBounds.extend(layerBounds);
                labelPoint = layerBounds.getCenter();
                drewPolygon = true;
              }
            } catch {
              // Rơi về tọa độ tâm thửa nếu GeoJSON không hợp lệ
            }
          }

          if (
            !drewPolygon &&
            p.lat !== null &&
            p.lat !== undefined &&
            p.lng !== null &&
            p.lng !== undefined &&
            Number.isFinite(p.lat) &&
            Number.isFinite(p.lng)
          ) {
            const pt = L.latLng(Number(p.lat), Number(p.lng));
            const marker = L.circleMarker(pt, {
              radius: 9,
              color: stroke,
              weight: 2.5,
              fillColor: fill,
              fillOpacity: 0.42,
              interactive: enableParcelPopup,
            });
            if (popupHtml) {
              marker.bindPopup(popupHtml, {
                className: "pt-balanced-popup",
                maxWidth: 268,
              });
            }
            marker.addTo(map);
            combinedBounds.extend(pt);
            labelPoint = pt;
          }

          if (showChipOnMap && labelPoint) {
            const metaParts: string[] = [];
            if (showSubMetaOnChip && p.householdName) {
              metaParts.push(p.householdName);
            }
            if (showSubMetaOnChip && p.areaHa !== null && p.areaHa !== undefined && p.areaHa > 0) {
              metaParts.push(`${p.areaHa} ha`);
            }
            const subHtml =
              metaParts.length > 0
                ? `<span class="tr-sat-plaque-sub">${escapeHtml(metaParts.join(", "))}</span>`
                : "";
            const chipIcon = L.divIcon({
              className: "tr-sat-plaque-icon tr-parcel-chip-icon",
              iconSize: [0, 0],
              iconAnchor: [0, 0],
              html: `<div class="tr-sat-plaque-card is-parcel-chip">
                <strong class="tr-sat-plaque-code">${escapeHtml(p.plotCode)}</strong>
                ${subHtml}
              </div>`,
            });
            L.marker(labelPoint, { icon: chipIcon, interactive: false }).addTo(map);
          }
        }

        if (combinedBounds.isValid()) {
          parcelBoundsRef.current = combinedBounds;
          map.fitBounds(combinedBounds, { padding: [36, 36], maxZoom: 18, animate: false });
        }
      } else {
        L.circle([safeLat, safeLng], {
          radius: safeRadius,
          color: "#86efac",
          weight: 2,
          dashArray: "6 5",
          fillColor: "#22c55e",
          fillOpacity: 0.14,
          interactive: false,
        }).addTo(map);

        const subLine = adminLocation
          ? `${coordLabel} - ${adminLocation}`
          : `${coordLabel} (${t.coarseCenterTag})`;
        const plaqueIcon = L.divIcon({
          className: "tr-sat-plaque-icon",
          iconSize: [260, 48],
          iconAnchor: [130, 24],
          html: `<div class="tr-sat-plaque-card">
            <strong class="tr-sat-plaque-code">${escapeHtml(pucCode)}</strong>
            <span class="tr-sat-plaque-sub">${escapeHtml(subLine)}</span>
          </div>`,
        });
        L.marker([safeLat, safeLng], { icon: plaqueIcon, interactive: false }).addTo(map);
      }

      requestAnimationFrame(() => {
        if (!cancelled) {
          map.invalidateSize({ pan: false });
          if (parcelBoundsRef.current && parcelBoundsRef.current.isValid()) {
            map.fitBounds(parcelBoundsRef.current, {
              padding: [36, 36],
              maxZoom: 18,
              animate: false,
            });
          }
        }
      });

      if (typeof ResizeObserver !== "undefined" && containerRef.current) {
        resizeObserver = new ResizeObserver(() => {
          map.invalidateSize({ pan: false });
        });
        resizeObserver.observe(containerRef.current);
      }
    });

    return () => {
      cancelled = true;
      resizeObserver?.disconnect();
      parcelBoundsRef.current = null;
      if (mapRef.current) {
        mapRef.current.remove();
        mapRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    hasParcelBoundaries,
    parcelsKey,
    safeLat,
    safeLng,
    safeRadius,
    initialZoom,
    pucCode,
    adminLocation,
    coordLabel,
    lang,
    t.coarseCenterTag,
  ]);

  const handleRecenter = () => {
    const map = mapRef.current;
    if (!map) return;
    if (parcelBoundsRef.current && parcelBoundsRef.current.isValid()) {
      map.fitBounds(parcelBoundsRef.current, { padding: [36, 36], maxZoom: 18, animate: true });
      return;
    }
    map.setView([safeLat, safeLng], initialZoom, { animate: true });
  };

  const fullscreenLabel = isFullscreen
    ? lang === "zh"
      ? "退出全屏"
      : lang === "en"
        ? "Exit full screen"
        : "Thu gọn"
    : lang === "zh"
      ? "全屏查看"
      : lang === "en"
        ? "Full screen"
        : "Toàn màn hình";

  return (
    <div
      ref={blockRef}
      className={`tr-coarse-map-block${isFullscreen ? " is-fullscreen" : ""}`}
    >
      <div className="tr-coarse-map-head">
        <span className="tr-coarse-map-title">{headerTitle}</span>
        <div className="tr-coarse-map-controls">
          <button
            type="button"
            className="tr-coarse-map-reset"
            onClick={handleRecenter}
          >
            {recenterLabel}
          </button>
          <button
            type="button"
            className={`tr-coarse-map-reset${isFullscreen ? " is-active" : ""}`}
            onClick={toggleFullscreen}
          >
            {fullscreenLabel}
          </button>
        </div>
      </div>

      <div
        ref={containerRef}
        className="tr-coarse-map-canvas is-satellite-live"
        role="region"
        aria-label={headerTitle || label}
      />
    </div>
  );
}
