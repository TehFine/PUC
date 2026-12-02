import type { FeatureCollection, Polygon } from "geojson";
import { AppException, badRequest } from "../common/errors/app.exception";
import type { DatabaseService } from "../database/database.service";
import type {
  PlotFeature,
  PlotProperties,
  PlotSource,
  PlotStatus,
} from "./plot.types";
import { polygonAreaHa } from "./plot-utils";

export interface PlotRow {
  id: string | number;
  code: string;
  sheet: string | null;
  parcel: string | null;
  owner: string | null;
  village: string | null;
  zone: string | null;
  variety: string | null;
  year: number | null;
  area_ha: string | number | null;
  source: PlotSource;
  status: PlotStatus;
  source_ref: string | null;
  household_id?: string | number | null;
  hh_village_id?: string | number | null;
  hh_village_name?: string | null;
  qr_token?: string | null;
  tree_count?: string | number | null;
  season_quota_kg?: string | number | null;
  lat?: string | number | null;
  lng?: string | number | null;
  geometry_json: string;
}

export interface MeasurementRow {
  id: string | number;
  plot_code: string;
  measured_by: string;
  area_ha: string | number;
  note: string | null;
  created_at: string;
  geometry_json: string;
}

export interface CreatePlotInput {
  code?: string;
  sheet?: string;
  parcel?: string;
  owner?: string;
  village?: string;
  zone?: string;
  variety?: string;
  year?: number;
  householdId?: number;
  /** Giá trị lạ được chuẩn hóa về mặc định (declared / pending). */
  source?: string;
  status?: string;
  geometry: Polygon;
  sourceRef?: string;
}

export interface StoredMeasurement {
  id: string;
  plotCode: string;
  measuredBy: string;
  areaHa: number;
  note?: string;
  createdAt: string;
  geometry: Polygon;
  persisted: boolean;
}

export interface MeasurementResult {
  measurement: StoredMeasurement;
  persisted: boolean;
}

/** Dữ liệu thửa đất không hợp lệ (trả 400). */
export class PlotInputError extends AppException {
  constructor(message: string) {
    super(400, message, "BAD_REQUEST");
  }
}

export const MAX_RINGS_PER_POLYGON = 32;
export const MAX_POINTS_PER_RING = 5000;
export const VN_MIN_LNG = 102.0;
export const VN_MAX_LNG = 110.5;
export const VN_MIN_LAT = 8.0;
export const VN_MAX_LAT = 24.0;
const SAFE_PORTAL_PLOT_PARAM_RE = /^[A-Za-z0-9._-]{1,64}$/;

export function asNumber(value: string | number | null | undefined): number {
  if (typeof value === "number") return value;
  if (typeof value === "string") return Number.parseFloat(value) || 0;
  return 0;
}

export function safeParsePolygon(raw: string | null | undefined): Polygon {
  if (!raw || typeof raw !== "string") {
    return { type: "Polygon", coordinates: [] };
  }
  try {
    const parsed = JSON.parse(raw) as Polygon;
    if (parsed && parsed.type === "Polygon" && Array.isArray(parsed.coordinates)) {
      return parsed;
    }
  } catch {
    // Bỏ qua dữ liệu GeoJSON hỏng để không làm gãy tiến trình đọc danh sách.
  }
  return { type: "Polygon", coordinates: [] };
}

export function rowToFeature(row: PlotRow): PlotFeature {
  return {
    type: "Feature",
    geometry: safeParsePolygon(row.geometry_json),
    properties: {
      id: String(row.id),
      code: row.code,
      sheet: row.sheet ?? "",
      parcel: row.parcel ?? "",
      owner: row.owner ?? "",
      village: row.village ?? "",
      zone: row.zone ?? "",
      variety: row.variety ?? "",
      year: row.year ?? undefined,
      areaHa: asNumber(row.area_ha),
      source: row.source,
      status: row.status,
      sourceRef: row.source_ref ?? undefined,
      householdId: row.household_id != null ? Number(row.household_id) : undefined,
      qrToken: row.qr_token ?? undefined,
      treeCount: row.tree_count != null ? Number(row.tree_count) : undefined,
      seasonQuotaKg: row.season_quota_kg != null ? asNumber(row.season_quota_kg) : undefined,
      lat: row.lat != null ? asNumber(row.lat) : undefined,
      lng: row.lng != null ? asNumber(row.lng) : undefined,
      persisted: true,
    },
  };
}

export function normalizeGeometry(geometry: unknown): Polygon {
  if (!geometry || typeof geometry !== "object") {
    throw new PlotInputError("Thiếu dữ liệu hình học của thửa.");
  }
  const candidate = geometry as Polygon;
  if (candidate.type !== "Polygon" || !Array.isArray(candidate.coordinates) || candidate.coordinates.length === 0) {
    throw new PlotInputError("Hình học phải là Polygon GeoJSON hợp lệ.");
  }
  if (candidate.coordinates.length > MAX_RINGS_PER_POLYGON) {
    throw new PlotInputError(`Polygon không được vượt quá ${MAX_RINGS_PER_POLYGON} vòng tọa độ.`);
  }

  let totalVertices = 0;
  const rings = candidate.coordinates.map((ring) => {
    if (!Array.isArray(ring) || ring.length < 3) {
      throw new PlotInputError("Polygon cần ít nhất 3 điểm.");
    }
    if (ring.length > MAX_POINTS_PER_RING) {
      throw new PlotInputError(`Mỗi vòng polygon không được vượt quá ${MAX_POINTS_PER_RING} điểm.`);
    }
    const rawPositions = ring.map((position) => {
      if (!Array.isArray(position) || position.length < 2) {
        throw new PlotInputError("Tọa độ polygon không hợp lệ.");
      }
      const lng = Number(position[0]);
      const lat = Number(position[1]);
      if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
        throw new PlotInputError("Tọa độ polygon không hợp lệ.");
      }
      if (lng < VN_MIN_LNG || lng > VN_MAX_LNG || lat < VN_MIN_LAT || lat > VN_MAX_LAT) {
        throw new PlotInputError("Tọa độ ranh giới thửa đất phải nằm trong phạm vi lãnh thổ Việt Nam.");
      }
      return [lng, lat];
    });
    // Loại bỏ các điểm bấm đúp trùng nhau liên tiếp (khoảng cách < ~1mm) để tránh gãy ST_IsValid
    const positions: number[][] = [];
    for (const pt of rawPositions) {
      const prev = positions[positions.length - 1];
      if (!prev || Math.abs(prev[0] - pt[0]) > 1e-8 || Math.abs(prev[1] - pt[1]) > 1e-8) {
        positions.push(pt);
      }
    }
    if (positions.length > 1) {
      const first = positions[0];
      const last = positions[positions.length - 1];
      if (Math.abs(first[0] - last[0]) <= 1e-8 && Math.abs(first[1] - last[1]) <= 1e-8) {
        positions[positions.length - 1] = [first[0], first[1]];
      } else {
        positions.push([first[0], first[1]]);
      }
    }
    if (positions.length < 4) {
      throw new PlotInputError("Polygon cần ít nhất 3 điểm phân biệt và phải khép kín.");
    }
    totalVertices += positions.length;
    if (totalVertices > MAX_POINTS_PER_RING) {
      throw new PlotInputError(`Polygon không được vượt quá ${MAX_POINTS_PER_RING} điểm tọa độ.`);
    }
    return positions;
  });

  return { type: "Polygon", coordinates: rings };
}

export function buildPortalPlotLink(code: string): string {
  return SAFE_PORTAL_PLOT_PARAM_RE.test(code)
    ? `/portal?tab=plots&plot=${encodeURIComponent(code)}`
    : "/portal?tab=plots";
}

export function polygonCentroid(geometry: Polygon): { lat: number; lng: number } {
  const ring = geometry.coordinates[0] ?? [];
  const count = ring.length > 1 ? ring.length - 1 : ring.length;
  if (count === 0) return { lat: 12.89, lng: 108.22 };
  let sumLng = 0;
  let sumLat = 0;
  let area2 = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < count; i += 1) {
    const [x0, y0] = ring[i];
    const [x1, y1] = ring[(i + 1) % count];
    sumLng += x0;
    sumLat += y0;
    const cross = x0 * y1 - x1 * y0;
    area2 += cross;
    cx += (x0 + x1) * cross;
    cy += (y0 + y1) * cross;
  }
  if (Math.abs(area2) > 1e-12) {
    return {
      lng: Number((cx / (3 * area2)).toFixed(6)),
      lat: Number((cy / (3 * area2)).toFixed(6)),
    };
  }
  return {
    lng: Number((sumLng / count).toFixed(6)),
    lat: Number((sumLat / count).toFixed(6)),
  };
}

function segmentsProperlyIntersect(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number,
): boolean {
  const cross = (px: number, py: number, qx: number, qy: number, rx: number, ry: number) =>
    (qx - px) * (ry - py) - (qy - py) * (rx - px);
  const onSegment = (px: number, py: number, qx: number, qy: number, rx: number, ry: number) =>
    qx >= Math.min(px, rx) - 1e-12 &&
    qx <= Math.max(px, rx) + 1e-12 &&
    qy >= Math.min(py, ry) - 1e-12 &&
    qy <= Math.max(py, ry) + 1e-12;

  const d1 = cross(ax, ay, bx, by, cx, cy);
  const d2 = cross(ax, ay, bx, by, dx, dy);
  const d3 = cross(cx, cy, dx, dy, ax, ay);
  const d4 = cross(cx, cy, dx, dy, bx, by);

  if (((d1 > 1e-12 && d2 < -1e-12) || (d1 < -1e-12 && d2 > 1e-12)) && ((d3 > 1e-12 && d4 < -1e-12) || (d3 < -1e-12 && d4 > 1e-12))) {
    return true;
  }
  if (Math.abs(d1) <= 1e-12 && onSegment(ax, ay, cx, cy, bx, by)) return true;
  if (Math.abs(d2) <= 1e-12 && onSegment(ax, ay, dx, dy, bx, by)) return true;
  if (Math.abs(d3) <= 1e-12 && onSegment(cx, cy, ax, ay, dx, dy)) return true;
  if (Math.abs(d4) <= 1e-12 && onSegment(cx, cy, bx, by, dx, dy)) return true;
  return false;
}

export function hasRingSelfIntersection(ring: number[][]): boolean {
  const segCount = ring.length - 1;
  if (segCount < 3) return true;
  for (let i = 0; i < segCount; i += 1) {
    const [ax, ay] = ring[i];
    const [bx, by] = ring[i + 1];
    for (let j = i + 2; j < segCount; j += 1) {
      if (i === 0 && j === segCount - 1) continue;
      const [cx, cy] = ring[j];
      const [dx, dy] = ring[j + 1];
      if (segmentsProperlyIntersect(ax, ay, bx, by, cx, cy, dx, dy)) {
        return true;
      }
    }
  }
  return false;
}

export function normalizeCode(value: unknown, fallback?: string): string {
  const code = String(value ?? fallback ?? "").trim();
  if (!code) throw new PlotInputError("Mã thửa không được để trống.");
  return code.slice(0, 64);
}

export function cleanText(value: unknown, max = 160): string {
  return String(value ?? "").trim().slice(0, max);
}

export function normVillageCompare(value: string | null | undefined): string {
  return (value ?? "").replace(/\s+/g, " ").trim().toLowerCase();
}

export function normalizeSource(value: unknown, fallback: PlotSource): PlotSource {
  return value === "declared" || value === "measured" || value === "cadastral" || value === "demo"
    ? value
    : fallback;
}

export function normalizeStatus(value: unknown, fallback: PlotStatus): PlotStatus {
  return value === "approved" || value === "improve" || value === "violation" || value === "pending"
    ? value
    : fallback;
}

export function toProperties(input: CreatePlotInput, geometry: Polygon): PlotProperties {
  return {
    code: normalizeCode(input.code),
    sheet: cleanText(input.sheet, 24),
    parcel: cleanText(input.parcel, 24),
    owner: cleanText(input.owner),
    village: cleanText(input.village, 80),
    zone: cleanText(input.zone, 48),
    variety: cleanText(input.variety, 80),
    year: input.year && Number.isFinite(input.year) ? Math.round(input.year) : undefined,
    areaHa: polygonAreaHa(geometry),
    source: normalizeSource(input.source, "declared"),
    status: normalizeStatus(input.status, "pending"),
    sourceRef: input.sourceRef ? cleanText(input.sourceRef, 240) : undefined,
  };
}

/** Kiểm định hình học PostGIS (hoặc dự phòng WGS84 khi chạy DB không có PostGIS): ST_IsValid, ST_NPoints <= MAX_POINTS_PER_RING và diện tích trong [0.005, 500] ha. */
export async function validatePlotGeometry(
  queryable: { query: typeof DatabaseService.prototype.query },
  geometry: Polygon,
  hasPlots: boolean,
): Promise<number> {
  if (!hasPlots) {
    let totalPoints = 0;
    for (const ring of geometry.coordinates) {
      totalPoints += ring.length;
      if (hasRingSelfIntersection(ring)) {
        throw badRequest("Hình học ranh giới thửa đất không hợp lệ (tự cắt hoặc đảo chiều vòng).");
      }
    }
    if (totalPoints > MAX_POINTS_PER_RING) {
      throw badRequest(`Hình học thửa đất không được vượt quá ${MAX_POINTS_PER_RING} điểm tọa độ.`);
    }
    const fallbackAreaHa = polygonAreaHa(geometry);
    if (!Number.isFinite(fallbackAreaHa) || fallbackAreaHa < 0.005 || fallbackAreaHa > 500) {
      throw badRequest("Diện tích thửa đất tính theo ranh giới thực địa phải nằm trong khoảng 0.005 đến 500 ha.");
    }
    return Number(fallbackAreaHa.toFixed(4));
  }

  let row: { is_valid: boolean; n_points: number; area_ha: number } | undefined;
  try {
    const res = await queryable.query<{ is_valid: boolean; n_points: number; area_ha: number }>(
      `WITH g AS (
         SELECT ST_SetSRID(ST_GeomFromGeoJSON($1), 4326) AS geom
       )
       SELECT ST_IsValid(geom) AS is_valid,
              ST_NPoints(geom)::int AS n_points,
              (ST_Area(geom::geography) / 10000.0)::float8 AS area_ha
       FROM g`,
      [JSON.stringify(geometry)],
    );
    row = res.rows[0];
  } catch {
    throw badRequest("Hình học ranh giới thửa đất không hợp lệ (tự cắt hoặc đảo chiều vòng).");
  }
  if (!row || !row.is_valid) {
    throw badRequest("Hình học ranh giới thửa đất không hợp lệ (tự cắt hoặc đảo chiều vòng).");
  }
  if (Number(row.n_points) > MAX_POINTS_PER_RING) {
    throw badRequest(`Hình học thửa đất không được vượt quá ${MAX_POINTS_PER_RING} điểm tọa độ.`);
  }
  const areaHa = Number(row.area_ha);
  if (!Number.isFinite(areaHa) || areaHa < 0.005 || areaHa > 500) {
    throw badRequest("Diện tích thửa đất tính theo ranh giới thực địa phải nằm trong khoảng 0.005 đến 500 ha.");
  }
  return Number(areaHa.toFixed(4));
}

export function parseCadastralImportFeatures(
  collection: FeatureCollection,
  importSource?: string,
): PlotFeature[] {
  return collection.features.map((feature, index) => {
    const geometry = normalizeGeometry(feature.geometry);
    const raw = (feature.properties ?? {}) as Record<string, unknown>;
    const props = toProperties(
      {
        code: String(raw.code ?? raw.ma_thua ?? raw.MA_THUA ?? `CAD-${Date.now()}-${index + 1}`),
        sheet: String(raw.sheet ?? raw.so_to ?? raw.SO_TO ?? ""),
        parcel: String(raw.parcel ?? raw.so_thua ?? raw.SO_THUA ?? ""),
        owner: String(raw.owner ?? raw.chu_ho ?? raw.CHU_HO ?? ""),
        village: String(raw.village ?? raw.thon ?? raw.THON ?? ""),
        zone: String(raw.zone ?? raw.ma_vung ?? raw.MA_VUNG ?? ""),
        variety: String(raw.variety ?? raw.giong ?? raw.GIONG ?? ""),
        year: Number(raw.year ?? raw.nam_trong ?? raw.NAM_TRONG) || undefined,
        source: "cadastral",
        status: "pending",
        geometry,
      },
      geometry,
    );
    return {
      type: "Feature" as const,
      geometry,
      properties: { ...props, source: "cadastral" as const, sourceRef: importSource },
    };
  });
}
