import type { Polygon } from "geojson";
import type { Pool, PoolClient } from "pg";
import type { AuthUser } from "../auth/auth-user";
import { isStaffInParcelScope } from "../common/crud/village-scope";
import { badRequest, forbidden } from "../common/errors/app.exception";
import { hasPublicTable } from "../common/sql/schema-cache";
import { syncHouseholdAndVillageStats } from "../common/sql/stats-sync";
import type { DatabaseService } from "../database/database.service";
import type { NotificationsService } from "../notifications/notifications.service";
import {
  asNumber,
  buildPortalPlotLink,
  PlotInputError,
  type PlotRow,
  polygonCentroid,
  rowToFeature,
} from "./plot-geometry.helper";
import type { CreatedPlot, PlotCollection, PlotProperties } from "./plot.types";

interface SignboardPlotRow {
  code: string;
  qr_token: string;
  household_id: string | number | null;
  zone: string | null;
  village: string | null;
  variety: string | null;
  year: number | null;
  area_ha: string | number | null;
  tree_count: string | number | null;
  lat: string | number | null;
  lng: string | number | null;
  geometry_json: string;
}

export async function listSignboardPlotsFallback(
  db: DatabaseService,
  user: AuthUser | undefined,
  scopedVillage: string | null,
  officerVillageName: string | null,
): Promise<PlotCollection> {
  const hasSign = await hasPublicTable(db, "plot_signboard_tokens");
  if (!hasSign) return { type: "FeatureCollection", features: [] };
  const paramsFb: unknown[] = [];
  const whereFb =
    scopedVillage !== null && scopedVillage !== ""
      ? (paramsFb.push(scopedVillage),
        "AND lower(regexp_replace(btrim(COALESCE(pst.village_name, v_hh.name, '')), '\\s+', ' ', 'g')) = lower(btrim($1))")
      : "";
  const { rows: fbRows } = await db.query<PlotRow>(
    `SELECT ROW_NUMBER() OVER (ORDER BY pst.plot_code)::int AS id,
            pst.plot_code AS code,
            ''::text AS sheet,
            ''::text AS parcel,
            COALESCE(h.name, '') AS owner,
            COALESCE(pst.village_name, v_hh.name, '') AS village,
            NULLIF(btrim(pst.zone_code), '') AS zone,
            NULLIF(btrim(pst.variety), '') AS variety,
            pst.planted_year AS year,
            pst.area_ha,
            'declared'::text AS source,
            'approved'::text AS status,
            NULL::text AS source_ref,
            pst.household_id,
            h.village_id AS hh_village_id,
            v_hh.name AS hh_village_name,
            pst.qr_token,
            COALESCE(NULLIF(psq.tree_count, 0), NULLIF(pst.tree_count, 0)) AS tree_count,
            psq.max_quota_kg AS season_quota_kg,
            pst.center_lat AS lat,
            pst.center_lng AS lng,
            pst.geometry_json
     FROM plot_signboard_tokens pst
     LEFT JOIN households h ON h.id = pst.household_id
     LEFT JOIN villages v_hh ON v_hh.id = h.village_id
     LEFT JOIN LATERAL (
       SELECT psq0.tree_count, psq0.max_quota_kg
       FROM plot_season_quotas psq0
       WHERE psq0.season_year = EXTRACT(YEAR FROM (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date)::int
         AND upper(btrim(psq0.plot_code)) = upper(btrim(pst.plot_code))
       ORDER BY (psq0.household_id = pst.household_id) DESC NULLS LAST, psq0.updated_at DESC, psq0.id DESC
       LIMIT 1
     ) psq ON true
     WHERE pst.geometry_json IS NOT NULL ${whereFb}
     ORDER BY pst.zone_code, pst.plot_code`,
    paramsFb,
  );
  const filteredFb = fbRows.filter((r) =>
    isStaffInParcelScope(
      user,
      {
        villageId: r.hh_village_id != null ? Number(r.hh_village_id) : null,
        villageName: r.village || r.hh_village_name,
        zoneCode: r.zone,
        plotCode: r.code,
      },
      officerVillageName,
    ),
  );
  return { type: "FeatureCollection", features: filteredFb.map(rowToFeature) };
}

export async function createSignboardPlotFallback(params: {
  db: DatabaseService;
  pool: Pool;
  notifications?: NotificationsService;
  properties: PlotProperties;
  geometry: Polygon;
  linkedHouseholdId: number | null;
}): Promise<CreatedPlot> {
  const { db, pool, notifications, properties, geometry, linkedHouseholdId } = params;
  if (!(await hasPublicTable(db, "plot_signboard_tokens"))) {
    throw badRequest("Cơ sở dữ liệu chưa khởi tạo bảng thửa đất.");
  }
  const center = polygonCentroid(geometry);
  const geomJson = JSON.stringify(geometry);
  const dup = await pool.query(
    "SELECT 1 FROM plot_signboard_tokens WHERE upper(btrim(plot_code)) = upper(btrim($1)) LIMIT 1",
    [properties.code],
  );
  if (dup.rows.length > 0) {
    throw new PlotInputError("Mã thửa đã tồn tại.");
  }
  try {
    const fbRes = await pool.query<SignboardPlotRow>(
      `INSERT INTO plot_signboard_tokens
         (plot_code, qr_token, household_id, zone_code, village_name, variety, planted_year, area_ha, tree_count, center_lat, center_lng, geometry_json)
       VALUES ($1, puc_random_qr_token(14), $2, COALESCE($3, ''), $4, $5, $6, $7, 0, $8, $9, $10)
       RETURNING plot_code AS code, qr_token, household_id, NULLIF(btrim(zone_code), '') AS zone,
                 village_name AS village, variety, planted_year AS year, area_ha, tree_count,
                 center_lat AS lat, center_lng AS lng, geometry_json`,
      [
        properties.code,
        linkedHouseholdId ?? null,
        properties.zone || "",
        properties.village || null,
        properties.variety || null,
        properties.year ?? null,
        properties.areaHa,
        center.lat,
        center.lng,
        geomJson,
      ],
    );
    const fbRow = fbRes.rows[0];
    if (linkedHouseholdId) {
      await pool.query(
        `UPDATE households
         SET plot_count = plot_count + 1,
             area_ha = ROUND((COALESCE(area_ha, 0) + $2::numeric)::numeric, 2),
             updated_at = now()
         WHERE id = $1`,
        [linkedHouseholdId, properties.areaHa],
      );
      await syncHouseholdAndVillageStats(pool, { hasPlots: false });
    }
    db.cache?.invalidateTags(["plots", "dashboard", "portal", "public-overview", "trace"], true);
    if (linkedHouseholdId) {
      await notifications?.notifyHousehold(linkedHouseholdId, {
        kind: "system",
        title: `Đã cập nhật bản đồ thửa đất ${fbRow.code} thành công`,
        body: `Thửa đất ${fbRow.code} (${properties.areaHa} ha) của gia đình đã được cập nhật thành công lên bản đồ vùng trồng.`,
        link: buildPortalPlotLink(fbRow.code),
      });
    }
    return {
      feature: rowToFeature({
        id: fbRow.code,
        code: fbRow.code,
        sheet: properties.sheet,
        parcel: properties.parcel,
        owner: properties.owner,
        village: fbRow.village ?? properties.village,
        zone: fbRow.zone ?? properties.zone,
        variety: fbRow.variety ?? properties.variety,
        year: fbRow.year ?? properties.year ?? null,
        area_ha: fbRow.area_ha,
        source: properties.source,
        status: properties.status,
        source_ref: properties.sourceRef ?? null,
        household_id: fbRow.household_id,
        qr_token: fbRow.qr_token,
        tree_count: fbRow.tree_count,
        lat: fbRow.lat,
        lng: fbRow.lng,
        geometry_json: fbRow.geometry_json,
      }),
      persisted: true,
    };
  } catch (error) {
    const errCode = (error as { code?: string }).code;
    if (errCode === "23505") throw new PlotInputError("Mã thửa đã tồn tại.");
    throw error;
  }
}

export async function upsertSignboardFromCreatedPlot(
  pool: Pool,
  row: PlotRow,
  linkedHouseholdId: number | null,
  properties: PlotProperties,
): Promise<void> {
  await pool
    .query(
      `INSERT INTO plot_signboard_tokens
         (plot_code, qr_token, household_id, zone_code, village_name, variety, planted_year, area_ha, tree_count, center_lat, center_lng, geometry_json)
       VALUES ($1, COALESCE($2, puc_random_qr_token(14)), $3, COALESCE($4, ''), $5, $6, $7, $8, 0, $9, $10, $11)
       ON CONFLICT (plot_code) DO UPDATE
         SET household_id = COALESCE(EXCLUDED.household_id, plot_signboard_tokens.household_id),
             zone_code = CASE WHEN EXCLUDED.zone_code <> '' THEN EXCLUDED.zone_code ELSE plot_signboard_tokens.zone_code END,
             variety = COALESCE(EXCLUDED.variety, plot_signboard_tokens.variety),
             planted_year = COALESCE(EXCLUDED.planted_year, plot_signboard_tokens.planted_year),
             area_ha = EXCLUDED.area_ha,
             center_lat = EXCLUDED.center_lat,
             center_lng = EXCLUDED.center_lng,
             geometry_json = EXCLUDED.geometry_json
       WHERE plot_signboard_tokens.household_id IS NULL
          OR EXCLUDED.household_id IS NULL
          OR plot_signboard_tokens.household_id = EXCLUDED.household_id`,
      [
        row.code,
        row.qr_token ?? null,
        linkedHouseholdId ?? null,
        properties.zone || "",
        properties.village || null,
        properties.variety || null,
        properties.year ?? null,
        properties.areaHa,
        row.lat ?? null,
        row.lng ?? null,
        row.geometry_json,
      ],
    )
    .catch(() => undefined);
}

export async function updateSignboardPlotGeometryInTx(params: {
  db: DatabaseService;
  client: PoolClient;
  notifications?: NotificationsService;
  code: string;
  geometry: Polygon;
  updateArea: boolean;
  computedAreaHa: number;
  user?: AuthUser;
  officerVillageName: string | null;
}): Promise<CreatedPlot> {
  const {
    db,
    client,
    notifications,
    code,
    geometry,
    updateArea,
    computedAreaHa,
    user,
    officerVillageName,
  } = params;
  if (!(await hasPublicTable(db, "plot_signboard_tokens"))) {
    throw badRequest("Cơ sở dữ liệu chưa khởi tạo bảng thửa đất.");
  }
  const fbEx = await client.query<{
    code: string;
    household_id: string | number | null;
    area_ha: string | number | null;
    village_name: string | null;
    zone_code: string | null;
    owner_name: string | null;
    hh_village_id: number | null;
    hh_village_name: string | null;
  }>(
    `SELECT pst.plot_code AS code, pst.household_id, pst.area_ha, pst.village_name, pst.zone_code,
            h.name AS owner_name, h.village_id AS hh_village_id, v.name AS hh_village_name
     FROM plot_signboard_tokens pst
     LEFT JOIN households h ON h.id = pst.household_id
     LEFT JOIN villages v ON v.id = h.village_id
     WHERE upper(btrim(pst.plot_code)) = upper(btrim($1))
     FOR UPDATE OF pst`,
    [code],
  );
  if (fbEx.rows.length === 0) {
    throw new PlotInputError(`Không tìm thấy thửa đất có mã ${code}.`);
  }
  const fbExRow = fbEx.rows[0];
  if (
    user &&
    !isStaffInParcelScope(
      user,
      {
        villageId: fbExRow.hh_village_id,
        villageName: fbExRow.village_name || fbExRow.hh_village_name,
        zoneCode: fbExRow.zone_code,
        plotCode: code,
      },
      officerVillageName,
    )
  ) {
    throw forbidden("Bạn không có quyền chỉnh sửa thửa đất ngoài địa bàn quản lý.");
  }
  const center = polygonCentroid(geometry);
  const geomJson = JSON.stringify(geometry);
  const fbUpd = await client.query<SignboardPlotRow>(
    `UPDATE plot_signboard_tokens
     SET geometry_json = $2,
         center_lat = $3,
         center_lng = $4,
         area_ha = CASE WHEN $5::boolean THEN $6::numeric ELSE area_ha END
     WHERE upper(btrim(plot_code)) = upper(btrim($1))
     RETURNING plot_code AS code, qr_token, household_id, NULLIF(btrim(zone_code), '') AS zone,
               village_name AS village, variety, planted_year AS year, area_ha, tree_count,
               center_lat AS lat, center_lng AS lng, geometry_json`,
    [fbExRow.code, geomJson, center.lat, center.lng, Boolean(updateArea), computedAreaHa],
  );
  const fbRow = fbUpd.rows[0];
  const fbHhId = fbRow.household_id != null ? Number(fbRow.household_id) : null;
  if (updateArea && fbHhId) {
    const oldAreaHa = asNumber(fbExRow.area_ha);
    await client.query(
      `UPDATE households
       SET area_ha = GREATEST(0, ROUND((COALESCE(area_ha, 0) + ($2::numeric - $3::numeric))::numeric, 2)),
           updated_at = now()
       WHERE id = $1`,
      [fbHhId, computedAreaHa, oldAreaHa],
    );
    await syncHouseholdAndVillageStats(client, { hasPlots: false });
  }
  await client.query("COMMIT");
  db.cache?.invalidateTags(["plots", "dashboard", "portal", "public-overview", "trace"], true);
  if (fbHhId) {
    await notifications?.notifyHousehold(fbHhId, {
      kind: "system",
      title: `Đã cập nhật bản đồ thửa đất ${fbRow.code} thành công`,
      body: updateArea
        ? `Ranh giới bản đồ và diện tích thửa đất ${fbRow.code} (${asNumber(fbRow.area_ha)} ha) của gia đình đã được cập nhật thành công.`
        : `Ranh giới bản đồ thửa đất ${fbRow.code} của gia đình đã được cập nhật thành công.`,
      link: buildPortalPlotLink(fbRow.code),
    });
  }
  return {
    feature: rowToFeature({
      id: fbRow.code,
      code: fbRow.code,
      sheet: "",
      parcel: "",
      owner: fbExRow.owner_name ?? "",
      village: fbRow.village ?? fbExRow.hh_village_name ?? "",
      zone: fbRow.zone,
      variety: fbRow.variety,
      year: fbRow.year,
      area_ha: fbRow.area_ha,
      source: "declared",
      status: "approved",
      source_ref: null,
      household_id: fbRow.household_id,
      qr_token: fbRow.qr_token,
      tree_count: fbRow.tree_count,
      lat: fbRow.lat,
      lng: fbRow.lng,
      geometry_json: fbRow.geometry_json,
    }),
    persisted: true,
  };
}

export async function syncSignboardGeometryInTx(
  client: PoolClient,
  row: PlotRow,
  updateArea: boolean,
  computedAreaHa: number,
): Promise<void> {
  await client.query("SAVEPOINT sp_sync_signboard");
  try {
    const updSb = await client.query(
      `UPDATE plot_signboard_tokens
       SET geometry_json = $2,
           center_lat = $3,
           center_lng = $4,
           area_ha = CASE WHEN $5::boolean THEN $6::numeric ELSE area_ha END
       WHERE upper(btrim(plot_code)) = upper(btrim($1))`,
      [
        row.code,
        row.geometry_json,
        row.lat ?? null,
        row.lng ?? null,
        Boolean(updateArea),
        computedAreaHa,
      ],
    );
    if ((updSb.rowCount ?? 0) === 0) {
      await client.query(
        `INSERT INTO plot_signboard_tokens
           (plot_code, qr_token, household_id, zone_code, village_name, variety, planted_year, area_ha, tree_count, center_lat, center_lng, geometry_json)
         VALUES ($1, COALESCE($2, puc_random_qr_token(14)), $3, COALESCE($4, ''), $5, $6, $7, $8, 0, $9, $10, $11)
         ON CONFLICT (plot_code) DO UPDATE
           SET geometry_json = EXCLUDED.geometry_json,
               center_lat = EXCLUDED.center_lat,
               center_lng = EXCLUDED.center_lng,
               area_ha = EXCLUDED.area_ha`,
        [
          row.code,
          row.qr_token ?? null,
          row.household_id != null ? Number(row.household_id) : null,
          row.zone || "",
          row.village || null,
          row.variety || null,
          row.year ?? null,
          asNumber(row.area_ha),
          row.lat ?? null,
          row.lng ?? null,
          row.geometry_json,
        ],
      );
    }
    await client.query("RELEASE SAVEPOINT sp_sync_signboard");
  } catch {
    await client.query("ROLLBACK TO SAVEPOINT sp_sync_signboard");
  }
}

export async function syncImportedSignboardsInTx(
  client: PoolClient,
  savedCodes: string[],
): Promise<void> {
  await client.query("SAVEPOINT sp_sync_import_signboard");
  try {
    await client.query(
      `UPDATE plot_signboard_tokens pst
       SET geometry_json = ST_AsGeoJSON(p.geom),
           center_lat = ST_Y(ST_Centroid(p.geom)),
           center_lng = ST_X(ST_Centroid(p.geom)),
           area_ha = COALESCE(p.area_ha, pst.area_ha),
           household_id = COALESCE(p.household_id, pst.household_id),
           zone_code = CASE WHEN COALESCE(btrim(p.zone_code), '') <> '' THEN p.zone_code ELSE pst.zone_code END,
           village_name = COALESCE(NULLIF(btrim(p.village), ''), pst.village_name),
           variety = COALESCE(NULLIF(btrim(p.variety), ''), pst.variety),
           planted_year = COALESCE(p.planted_year, pst.planted_year)
       FROM plots p
       WHERE p.code = ANY($1::text[])
         AND upper(btrim(pst.plot_code)) = upper(btrim(p.code))`,
      [savedCodes],
    );
    await client.query("RELEASE SAVEPOINT sp_sync_import_signboard");
  } catch {
    await client.query("ROLLBACK TO SAVEPOINT sp_sync_import_signboard");
  }
}
