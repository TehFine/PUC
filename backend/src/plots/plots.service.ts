import type { FeatureCollection } from "geojson";
import { Injectable, Optional } from "@nestjs/common";
import type { AuthUser } from "../auth/auth-user";
import { isManagementRole } from "../auth/permissions";
import {
  assertHouseholdInScope,
  CUNE_ADMIN_LOCATION,
  EAKHAL_ADMIN_LOCATION,
  EAKHAL_VILLAGE_SQL_REGEX,
  isStaffInCuneCoopScope,
  isStaffInParcelScope,
  matchesJurisdiction,
} from "../common/crud/village-scope";
import { badRequest, forbidden } from "../common/errors/app.exception";
import { hasPlotsTable, resolvePlotHouseholdId, syncHouseholdAndVillageStats } from "../common/sql/stats-sync";
import { DatabaseService } from "../database/database.service";
import { NotificationsService } from "../notifications/notifications.service";
import {
  asNumber,
  buildPortalPlotLink,
  cleanText,
  type CreatePlotInput,
  MAX_POINTS_PER_RING,
  type MeasurementResult,
  type MeasurementRow,
  normalizeCode,
  normalizeGeometry,
  normVillageCompare,
  parseCadastralImportFeatures,
  PlotInputError,
  type PlotRow,
  rowToFeature,
  safeParsePolygon,
  type StoredMeasurement,
  toProperties,
  validatePlotGeometry,
} from "./plot-geometry.helper";
import {
  createSignboardPlotFallback,
  listSignboardPlotsFallback,
  syncImportedSignboardsInTx,
  syncSignboardGeometryInTx,
  updateSignboardPlotGeometryInTx,
  upsertSignboardFromCreatedPlot,
} from "./plot-signboard.helper";
import type {
  CreatedPlot,
  ImportResult,
  MeasurementInput,
  PlotCollection,
} from "./plot.types";

export {
  type CreatePlotInput,
  type MeasurementResult,
  PlotInputError,
  type StoredMeasurement,
} from "./plot-geometry.helper";

@Injectable()
export class PlotsService {
  constructor(
    private readonly db: DatabaseService,
    @Optional() private readonly notifications?: NotificationsService,
  ) {}

  private hasPlotsTable(): Promise<boolean> {
    return hasPlotsTable(this.db);
  }

  /** Nếu là cán bộ thôn thì trả về tên thôn được phân công; các vai trò khác trả về null (không giới hạn thôn). */
  private async resolveScopedVillageName(user?: AuthUser): Promise<string | null> {
    if (!user || user.role !== "village_officer") return null;
    if (!user.villageId) return "";
    const { rows } = await this.db.query<{ name: string }>("SELECT name FROM villages WHERE id = $1", [user.villageId]);
    return (rows[0]?.name ?? "").replace(/\s+/g, " ").trim();
  }

  async listPlots(user?: AuthUser): Promise<PlotCollection> {
    if (user && !isStaffInCuneCoopScope(user, true)) {
      return { type: "FeatureCollection", features: [] };
    }
    const scopeKey = user
      ? [
          user.role,
          `c=${(user.coopCode || "HTX-CUNE").trim().toUpperCase()}`,
          `ar=${encodeURIComponent((user.assignedRegion ?? "").trim())}`,
          `ac=${encodeURIComponent((user.assignedCommune ?? "").trim())}`,
          `v=${user.villageId ?? "none"}`,
        ].join(":")
      : "system";
    const loadCollection = async (): Promise<PlotCollection> => {
      const scopedVillage = await this.resolveScopedVillageName(user);
      if (user?.role === "village_officer" && !scopedVillage && !user.assignedCommune?.trim()) {
        return { type: "FeatureCollection", features: [] };
      }
      const officerVillageName = scopedVillage || null;
      const hasPlots = await this.hasPlotsTable();
      if (!hasPlots) {
        return listSignboardPlotsFallback(this.db, user, scopedVillage, officerVillageName);
      }
      const params: unknown[] = [];
      const where =
        scopedVillage !== null && scopedVillage !== ""
          ? (params.push(scopedVillage),
            "WHERE lower(regexp_replace(btrim(COALESCE(p.village, v_hh.name, '')), '\\s+', ' ', 'g')) = lower(btrim($1))")
          : "";
      const { rows } = await this.db.query<PlotRow>(
        `
          SELECT p.id, p.code, p.sheet_no AS sheet, p.parcel_no AS parcel, p.owner_name AS owner,
                 COALESCE(NULLIF(btrim(p.village), ''), v_hh.name, p.village) AS village,
                 p.zone_code AS zone, p.variety, p.planted_year AS year, p.area_ha,
                 p.source, p.status, p.source_ref, p.household_id,
                 h.village_id AS hh_village_id,
                 v_hh.name AS hh_village_name,
                 COALESCE(p.qr_token, pst.qr_token) AS qr_token,
                 COALESCE(NULLIF(psq.tree_count, 0), NULLIF(p.tree_count, 0), NULLIF(pst.tree_count, 0)) AS tree_count,
                 COALESCE(psq.max_quota_kg, p.season_quota_kg) AS season_quota_kg,
                 ST_Y(ST_Centroid(p.geom)) AS lat, ST_X(ST_Centroid(p.geom)) AS lng,
                 ST_AsGeoJSON(p.geom) AS geometry_json
          FROM plots p
          LEFT JOIN households h ON h.id = p.household_id
          LEFT JOIN villages v_hh ON v_hh.id = h.village_id
          LEFT JOIN LATERAL (
            SELECT pst0.qr_token, pst0.tree_count
            FROM plot_signboard_tokens pst0
            WHERE upper(btrim(pst0.plot_code)) = upper(btrim(p.code))
            ORDER BY (pst0.household_id = p.household_id) DESC NULLS LAST, pst0.created_at DESC
            LIMIT 1
          ) pst ON true
          LEFT JOIN LATERAL (
            SELECT psq0.tree_count, psq0.max_quota_kg
            FROM plot_season_quotas psq0
            WHERE psq0.season_year = EXTRACT(YEAR FROM (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date)::int
              AND upper(btrim(psq0.plot_code)) = upper(btrim(p.code))
            ORDER BY (psq0.household_id = p.household_id) DESC NULLS LAST, psq0.updated_at DESC, psq0.id DESC
            LIMIT 1
          ) psq ON true
          ${where}
          ORDER BY p.zone_code, p.code
        `,
        params,
      );
      const filteredRows = rows.filter((r) =>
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
      return { type: "FeatureCollection", features: filteredRows.map(rowToFeature) };
    };

    if (!this.db.cache) return loadCollection();
    return this.db.cache.getOrLoad(`plots:list:${scopeKey}`, 30_000, ["plots"], loadCollection);
  }

  async createPlot(input: CreatePlotInput, user?: AuthUser): Promise<CreatedPlot> {
    if (user && !isStaffInCuneCoopScope(user, true)) {
      throw forbidden("Bạn không có quyền tạo thửa đất ngoài phạm vi quản lý.");
    }
    if (!input || typeof input !== "object") throw new PlotInputError("Thiếu dữ liệu thửa đất.");
    const geometry = normalizeGeometry(input.geometry);
    const hasPlots = await this.hasPlotsTable();
    const pgAreaHa = await validatePlotGeometry(this.db, geometry, hasPlots);
    const properties = toProperties(input, geometry);
    properties.areaHa = pgAreaHa;
    const scopedVillage = await this.resolveScopedVillageName(user);
    const officerVillageName = scopedVillage || null;
    if (scopedVillage !== null) {
      if (!scopedVillage && !user?.assignedCommune?.trim()) {
        throw forbidden("Tài khoản cán bộ thôn chưa được gắn thôn phụ trách.");
      }
      if (scopedVillage && properties.village && normVillageCompare(properties.village) !== normVillageCompare(scopedVillage)) {
        throw forbidden("Cán bộ thôn chỉ được tạo thửa đất thuộc thôn mình phụ trách.");
      }
      if (scopedVillage) {
        properties.village = scopedVillage;
      }
      properties.status = "pending";
    }

    if (input.householdId !== undefined && input.householdId !== null) {
      if (user) {
        await assertHouseholdInScope(this.db, { householdId: input.householdId }, user);
      }
      const hhCheck = await this.db.query<{ id: number; name: string; village_id: number | null; village_name: string | null }>(
        `SELECT h.id, h.name, h.village_id, v.name AS village_name
         FROM households h
         LEFT JOIN villages v ON v.id = h.village_id
         WHERE h.id = $1`,
        [input.householdId],
      );
      const hhRow = hhCheck.rows[0];
      if (!hhRow) {
        throw badRequest("Hộ nông dân liên kết không tồn tại.");
      }
      if (hhRow.village_name) {
        if (properties.village && normVillageCompare(properties.village) !== normVillageCompare(hhRow.village_name)) {
          throw badRequest("Tên thôn của thửa đất không khớp với thôn của hộ nông dân được gắn.");
        }
        properties.village = hhRow.village_name;
      }
      if (!properties.owner) {
        properties.owner = hhRow.name;
      }
    }

    const pool = this.db.pool;
    let linkedHouseholdId = await resolvePlotHouseholdId(pool, {
      householdId: input.householdId,
      ownerName: properties.owner,
      villageName: properties.village,
    });

    if (linkedHouseholdId !== null) {
      const hhMeta = await this.db.query<{ village_id: number | null; village_name: string | null }>(
        `SELECT h.village_id, v.name AS village_name
         FROM households h
         LEFT JOIN villages v ON v.id = h.village_id
         WHERE h.id = $1`,
        [linkedHouseholdId],
      );
      const hm = hhMeta.rows[0];
      if (hm) {
        if (
          user &&
          !isStaffInParcelScope(
            user,
            {
              villageId: hm.village_id,
              villageName: hm.village_name,
              zoneCode: properties.zone,
              plotCode: properties.code,
            },
            officerVillageName,
          )
        ) {
          if (input.householdId !== undefined && input.householdId !== null) {
            throw forbidden("Hộ nông dân này không thuộc phạm vi quản lý của bạn.");
          }
          linkedHouseholdId = null;
        } else if (hm.village_name) {
          properties.village = hm.village_name;
        }
      }
    }

    if (
      user &&
      !isStaffInParcelScope(
        user,
        {
          villageName: properties.village,
          zoneCode: properties.zone,
          plotCode: properties.code,
        },
        officerVillageName,
      )
    ) {
      throw forbidden("Bạn không có quyền tạo thửa đất ngoài địa bàn quản lý.");
    }

    if (!hasPlots) {
      return createSignboardPlotFallback({
        db: this.db,
        pool,
        notifications: this.notifications,
        properties,
        geometry,
        linkedHouseholdId,
      });
    }

    try {
      const { rows } = await pool.query<PlotRow>(
        `
          INSERT INTO plots (
            code, sheet_no, parcel_no, owner_name, village, zone_code, variety,
            planted_year, area_ha, source, status, source_ref, household_id, geom
          )
          VALUES (
            $1, $2, $3, $4, $5, $6, $7,
            $8, $9, $10, $11, $12, $13,
            ST_SetSRID(ST_GeomFromGeoJSON($14), 4326)
          )
          RETURNING id, code, sheet_no AS sheet, parcel_no AS parcel, owner_name AS owner,
                    village, zone_code AS zone, variety, planted_year AS year, area_ha,
                    source, status, source_ref, household_id, qr_token,
                    ST_Y(ST_Centroid(geom)) AS lat, ST_X(ST_Centroid(geom)) AS lng,
                    ST_AsGeoJSON(geom) AS geometry_json
        `,
        [
          properties.code,
          properties.sheet,
          properties.parcel,
          properties.owner,
          properties.village,
          properties.zone,
          properties.variety,
          properties.year ?? null,
          properties.areaHa,
          properties.source,
          properties.status,
          properties.sourceRef ?? null,
          linkedHouseholdId,
          JSON.stringify(geometry),
        ],
      );

      await upsertSignboardFromCreatedPlot(pool, rows[0], linkedHouseholdId, properties);

      await syncHouseholdAndVillageStats(pool, {
        householdIds: linkedHouseholdId ? [linkedHouseholdId] : [],
        hasPlots: true,
      });
      this.db.cache?.invalidateTags(["plots", "dashboard", "portal", "public-overview", "trace"], true);
      if (linkedHouseholdId) {
        await this.notifications?.notifyHousehold(linkedHouseholdId, {
          kind: "system",
          title: `Đã cập nhật bản đồ thửa đất ${rows[0].code} thành công`,
          body: `Thửa đất ${rows[0].code} (${properties.areaHa} ha) của gia đình đã được cập nhật thành công lên bản đồ vùng trồng.`,
          link: buildPortalPlotLink(rows[0].code),
        });
      }

      return { feature: rowToFeature(rows[0]), persisted: true };
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (code === "23505") throw new PlotInputError("Mã thửa đã tồn tại.");
      throw error;
    }
  }

  async updatePlotGeometry(
    codeInput: string,
    geometryInput: unknown,
    updateArea = false,
    user?: AuthUser,
  ): Promise<CreatedPlot> {
    if (user && !isStaffInCuneCoopScope(user, true)) {
      throw forbidden("Bạn không có quyền chỉnh sửa thửa đất ngoài phạm vi quản lý.");
    }
    const code = normalizeCode(codeInput);
    const geometry = normalizeGeometry(geometryInput);
    const scopedVillage = await this.resolveScopedVillageName(user);
    const officerVillageName = scopedVillage || null;
    const hasPlots = await this.hasPlotsTable();
    const pool = this.db.pool;
    const client = await pool.connect();

    try {
      await client.query("BEGIN");
      const computedAreaHa = await validatePlotGeometry(client, geometry, hasPlots);

      if (!hasPlots) {
        return await updateSignboardPlotGeometryInTx({
          db: this.db,
          client,
          notifications: this.notifications,
          code,
          geometry,
          updateArea,
          computedAreaHa,
          user,
          officerVillageName,
        });
      }

      const existing = await client.query<{
        id: string | number;
        owner_name: string | null;
        village: string | null;
        zone_code: string | null;
        household_id: string | number | null;
        pst_household_id: string | number | null;
        hh_village_id: number | null;
        hh_village_name: string | null;
      }>(
        `SELECT p.id, p.owner_name, p.village, p.zone_code, p.household_id,
                (
                  SELECT pst0.household_id
                  FROM plot_signboard_tokens pst0
                  WHERE upper(btrim(pst0.plot_code)) = upper(btrim(p.code))
                    AND pst0.household_id IS NOT NULL
                  ORDER BY pst0.created_at DESC
                  LIMIT 1
                ) AS pst_household_id,
                h.village_id AS hh_village_id, v.name AS hh_village_name
         FROM plots p
         LEFT JOIN households h ON h.id = p.household_id
         LEFT JOIN villages v ON v.id = h.village_id
         WHERE upper(btrim(p.code)) = upper(btrim($1))
         FOR UPDATE OF p`,
        [code],
      );
      if (existing.rows.length === 0) {
        throw new PlotInputError(`Không tìm thấy thửa đất có mã ${code}.`);
      }
      const exRow = existing.rows[0];
      if (
        user &&
        !isStaffInParcelScope(
          user,
          {
            villageId: exRow.hh_village_id,
            villageName: exRow.village || exRow.hh_village_name,
            zoneCode: exRow.zone_code,
            plotCode: code,
          },
          officerVillageName,
        )
      ) {
        throw forbidden("Bạn không có quyền chỉnh sửa thửa đất ngoài địa bàn quản lý.");
      }

      const { rows } = await client.query<PlotRow>(
        `
          UPDATE plots
          SET geom = ST_SetSRID(ST_GeomFromGeoJSON($2), 4326),
              area_ha = CASE WHEN $3::boolean THEN $4::numeric ELSE area_ha END,
              updated_at = now()
          WHERE id = $1
          RETURNING id, code, sheet_no AS sheet, parcel_no AS parcel, owner_name AS owner,
                    village, zone_code AS zone, variety, planted_year AS year, area_ha,
                    source, status, source_ref, household_id, qr_token,
                    ST_Y(ST_Centroid(geom)) AS lat, ST_X(ST_Centroid(geom)) AS lng,
                    ST_AsGeoJSON(geom) AS geometry_json
        `,
        [exRow.id, JSON.stringify(geometry), Boolean(updateArea), computedAreaHa],
      );

      await syncSignboardGeometryInTx(client, rows[0], Boolean(updateArea), computedAreaHa);

      let resolvedHouseholdId =
        exRow.household_id != null
          ? Number(exRow.household_id)
          : exRow.pst_household_id != null
            ? Number(exRow.pst_household_id)
            : null;
      if (resolvedHouseholdId === null && exRow.owner_name) {
        resolvedHouseholdId = await resolvePlotHouseholdId(client, {
          ownerName: exRow.owner_name,
          villageName: exRow.village || exRow.hh_village_name || undefined,
        });
      }
      if (exRow.household_id == null && resolvedHouseholdId !== null) {
        await client.query("UPDATE plots SET household_id = $2 WHERE id = $1 AND household_id IS NULL", [
          exRow.id,
          resolvedHouseholdId,
        ]);
      }

      if (updateArea) {
        await syncHouseholdAndVillageStats(client, {
          householdIds: resolvedHouseholdId ? [resolvedHouseholdId] : [],
          hasPlots: true,
        });
      }

      await client.query("COMMIT");
      this.db.cache?.invalidateTags(["plots", "dashboard", "portal", "public-overview", "trace"], true);
      if (resolvedHouseholdId) {
        await this.notifications?.notifyHousehold(resolvedHouseholdId, {
          kind: "system",
          title: `Đã cập nhật bản đồ thửa đất ${rows[0].code} thành công`,
          body: updateArea
            ? `Ranh giới bản đồ và diện tích thửa đất ${rows[0].code} (${asNumber(rows[0].area_ha)} ha) của gia đình đã được cập nhật thành công.`
            : `Ranh giới bản đồ thửa đất ${rows[0].code} của gia đình đã được cập nhật thành công.`,
          link: buildPortalPlotLink(rows[0].code),
        });
      }
      return { feature: rowToFeature(rows[0]), persisted: true };
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async importCadastral(
    collection: FeatureCollection,
    sourceRef?: string,
    user?: AuthUser,
  ): Promise<ImportResult> {
    if (user?.role === "village_officer") {
      throw forbidden("Chỉ quản trị viên hoặc cán bộ HTX/kiểm tra mới có quyền nhập dữ liệu địa chính hàng loạt.");
    }
    if (user && !isStaffInCuneCoopScope(user, true)) {
      throw forbidden("Bạn không có quyền nhập dữ liệu địa chính ngoài phạm vi quản lý.");
    }
    if (!collection || collection.type !== "FeatureCollection" || !Array.isArray(collection.features)) {
      throw new PlotInputError("Tệp phải là GeoJSON FeatureCollection.");
    }
    const importSource = sourceRef ? cleanText(sourceRef, 240) : undefined;
    if (collection.features.length === 0) throw new PlotInputError("Tệp GeoJSON không có thửa đất nào.");
    if (collection.features.length > 2000) throw new PlotInputError("Mỗi lần chỉ nhập tối đa 2.000 thửa.");

    const features = parseCadastralImportFeatures(collection, importSource);

    const byCode = new Map<string, (typeof features)[number]>();
    for (const feature of features) {
      if (
        user &&
        !isStaffInParcelScope(
          user,
          {
            villageName: feature.properties.village,
            zoneCode: feature.properties.zone,
            plotCode: feature.properties.code,
          },
          null,
        )
      ) {
        throw forbidden("Tệp địa chính chứa thửa đất nằm ngoài địa bàn quản lý của bạn.");
      }
      byCode.set(feature.properties.code, feature);
    }
    const uniqueFeatures = Array.from(byCode.values());
    const BATCH_SIZE = 200;

    const communeRaw = user?.assignedCommune?.trim() || "";
    const inCune = communeRaw ? matchesJurisdiction(communeRaw, [CUNE_ADMIN_LOCATION]) : true;
    const inEaKhal = communeRaw ? matchesJurisdiction(communeRaw, [EAKHAL_ADMIN_LOCATION]) : true;
    if (communeRaw && !inCune && !inEaKhal) {
      throw forbidden("Bạn không có quyền nhập dữ liệu địa chính ngoài phạm vi quản lý.");
    }
    const existingCommuneGuardSql =
      communeRaw && inEaKhal && !inCune
        ? `AND (COALESCE(plots.village, '') ~* '${EAKHAL_VILLAGE_SQL_REGEX}' OR COALESCE(plots.zone_code, '') ~* '^66-PUC-SR0001-' OR plots.code ~* '^66-PUC-SR0001-')`
        : communeRaw && inCune && !inEaKhal
          ? `AND COALESCE(plots.village, '') !~* '${EAKHAL_VILLAGE_SQL_REGEX}' AND COALESCE(plots.zone_code, '') !~* '^66-PUC-SR0001-' AND plots.code !~* '^66-PUC-SR0001-'`
          : "";
    const autoLinkCommuneSql =
      communeRaw && inEaKhal && !inCune
        ? `AND v.name ~* '${EAKHAL_VILLAGE_SQL_REGEX}'`
        : communeRaw && inCune && !inEaKhal
          ? `AND v.name !~* '${EAKHAL_VILLAGE_SQL_REGEX}'`
          : "";

    const pool = this.db.pool;
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const savedCodes: string[] = [];

      for (let offset = 0; offset < uniqueFeatures.length; offset += BATCH_SIZE) {
        const chunk = uniqueFeatures.slice(offset, offset + BATCH_SIZE);

        let valRes: { rows: Array<{ is_valid: boolean; n_points: number; area_ha: number }> };
        try {
          valRes = await client.query<{ is_valid: boolean; n_points: number; area_ha: number }>(
            `SELECT ST_IsValid(g.geom) AS is_valid,
                    ST_NPoints(g.geom)::int AS n_points,
                    (ST_Area(g.geom::geography) / 10000.0)::float8 AS area_ha
             FROM UNNEST($1::text[]) WITH ORDINALITY AS u(geom_json, ord)
             CROSS JOIN LATERAL (SELECT ST_SetSRID(ST_GeomFromGeoJSON(u.geom_json), 4326) AS geom) g
             ORDER BY u.ord`,
            [chunk.map((f) => JSON.stringify(f.geometry))],
          );
        } catch {
          throw badRequest("Hình học ranh giới thửa đất không hợp lệ (tự cắt hoặc đảo chiều vòng).");
        }

        for (let i = 0; i < valRes.rows.length; i++) {
          const vr = valRes.rows[i];
          if (!vr || !vr.is_valid) {
            throw badRequest("Hình học ranh giới thửa đất không hợp lệ (tự cắt hoặc đảo chiều vòng).");
          }
          if (Number(vr.n_points) > MAX_POINTS_PER_RING) {
            throw badRequest(`Hình học thửa đất không được vượt quá ${MAX_POINTS_PER_RING} điểm tọa độ.`);
          }
          const aHa = Number(vr.area_ha);
          if (!Number.isFinite(aHa) || aHa < 0.005 || aHa > 500) {
            throw badRequest("Diện tích thửa đất tính theo ranh giới thực địa phải nằm trong khoảng 0.005 đến 500 ha.");
          }
          chunk[i].properties.areaHa = Number(aHa.toFixed(4));
        }

        const upserted = await client.query<{ code: string }>(
          `
            INSERT INTO plots (
              code, sheet_no, parcel_no, owner_name, village, zone_code, variety,
              planted_year, area_ha, source, status, source_ref, geom
            )
            SELECT
              u.code, u.sheet_no, u.parcel_no, u.owner_name, u.village, u.zone_code, u.variety,
              u.planted_year, u.area_ha, 'cadastral', u.status, $11,
              ST_SetSRID(ST_GeomFromGeoJSON(u.geom_json), 4326)
            FROM UNNEST(
              $1::text[], $2::text[], $3::text[], $4::text[], $5::text[],
              $6::text[], $7::text[], $8::int[], $9::numeric[], $10::text[], $12::text[]
            ) AS u(
              code, sheet_no, parcel_no, owner_name, village,
              zone_code, variety, planted_year, area_ha, status, geom_json
            )
            ON CONFLICT (code) DO UPDATE SET
              sheet_no = EXCLUDED.sheet_no,
              parcel_no = EXCLUDED.parcel_no,
              owner_name = EXCLUDED.owner_name,
              village = EXCLUDED.village,
              zone_code = EXCLUDED.zone_code,
              variety = EXCLUDED.variety,
              planted_year = EXCLUDED.planted_year,
              area_ha = EXCLUDED.area_ha,
              source = 'cadastral',
              source_ref = EXCLUDED.source_ref,
              geom = EXCLUDED.geom,
              updated_at = now()
            WHERE plots.source NOT IN ('measured')
              AND plots.status NOT IN ('approved', 'violation')
              AND $13::boolean
              ${existingCommuneGuardSql}
            RETURNING code
          `,
          [
            chunk.map((f) => f.properties.code),
            chunk.map((f) => f.properties.sheet),
            chunk.map((f) => f.properties.parcel),
            chunk.map((f) => f.properties.owner),
            chunk.map((f) => f.properties.village),
            chunk.map((f) => f.properties.zone),
            chunk.map((f) => f.properties.variety),
            chunk.map((f) => f.properties.year ?? null),
            chunk.map((f) => f.properties.areaHa),
            chunk.map((f) => f.properties.status),
            importSource ?? null,
            chunk.map((f) => JSON.stringify(f.geometry)),
            !user || isManagementRole(user.role),
          ],
        );
        for (const r of upserted.rows) {
          savedCodes.push(r.code);
        }
      }

      let importedByHousehold: Array<{ householdId: number; codes: string[] }> = [];
      if (savedCodes.length > 0) {
        // Tự gắn household_id khi tên chủ thửa trùng duy nhất trong cùng thôn (hoặc trong phạm vi xã của cán bộ khi thửa chưa khai thôn), đồng thời đồng bộ tên thôn.
        await client.query(
          `UPDATE plots p
           SET household_id = m.household_id,
               village = m.village_name
           FROM (
             SELECT DISTINCT ON (p0.id) p0.id AS plot_id, h.id AS household_id, v.name AS village_name
             FROM plots p0
             JOIN households h ON lower(btrim(h.name)) = lower(btrim(p0.owner_name))
             JOIN villages v ON v.id = h.village_id
             WHERE p0.code = ANY($1::text[])
               AND p0.household_id IS NULL
               AND btrim(COALESCE(p0.owner_name, '')) <> ''
               ${autoLinkCommuneSql}
               AND (
                 (
                   btrim(COALESCE(p0.village, '')) <> ''
                   AND lower(btrim(v.name)) = lower(btrim(p0.village))
                   AND (
                     SELECT count(*)
                     FROM households h2
                     JOIN villages v2 ON v2.id = h2.village_id
                     WHERE lower(btrim(h2.name)) = lower(btrim(p0.owner_name))
                       AND lower(btrim(v2.name)) = lower(btrim(p0.village))
                   ) = 1
                 )
                 OR (
                   btrim(COALESCE(p0.village, '')) = ''
                   AND (
                     SELECT count(*)
                     FROM households h3
                     JOIN villages v3 ON v3.id = h3.village_id
                     WHERE lower(btrim(h3.name)) = lower(btrim(p0.owner_name))
                       ${autoLinkCommuneSql.replace(/\bv\.name\b/g, "v3.name")}
                   ) = 1
                 )
               )
             ORDER BY p0.id, (lower(btrim(v.name)) = lower(btrim(COALESCE(p0.village, '')))) DESC
           ) m
           WHERE p.id = m.plot_id`,
          [savedCodes],
        );

        const affectedHh = await client.query<{ household_id: number | string; codes: string[] }>(
          `SELECT household_id, array_agg(code ORDER BY code) AS codes
           FROM plots
           WHERE code = ANY($1::text[]) AND household_id IS NOT NULL
           GROUP BY household_id`,
          [savedCodes],
        );
        importedByHousehold = affectedHh.rows.map((r) => ({
          householdId: Number(r.household_id),
          codes: Array.isArray(r.codes) ? r.codes : [],
        }));
        await syncHouseholdAndVillageStats(client, {
          householdIds: importedByHousehold.map((r) => r.householdId),
          hasPlots: true,
        });

        await syncImportedSignboardsInTx(client, savedCodes);
      }

      await client.query("COMMIT");
      this.db.cache?.invalidateTags(["plots", "dashboard", "portal", "public-overview", "trace"], true);
      if (importedByHousehold.length > 0 && this.notifications) {
        await Promise.all(
          importedByHousehold.map(({ householdId, codes }) => {
            if (!householdId || codes.length === 0) return Promise.resolve();
            const isSingle = codes.length === 1;
            const previewCodes =
              codes.length > 4
                ? `${codes.slice(0, 4).join(", ")} và ${codes.length - 4} thửa khác`
                : codes.join(", ");
            return this.notifications!.notifyHousehold(householdId, {
              kind: "system",
              title: isSingle
                ? `Đã cập nhật bản đồ thửa đất ${codes[0]} thành công`
                : `Đã cập nhật bản đồ ${codes.length} thửa đất thành công`,
              body: isSingle
                ? `Ranh giới bản đồ thửa đất ${codes[0]} của gia đình đã được cập nhật thành công.`
                : `Ranh giới bản đồ các thửa ${previewCodes} của gia đình đã được cập nhật thành công.`,
              link: isSingle ? buildPortalPlotLink(codes[0]) : "/portal?tab=plots",
            });
          }),
        );
      }
      return { imported: savedCodes.length, persisted: true };
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async addMeasurement(input: MeasurementInput, user?: AuthUser): Promise<MeasurementResult> {
    if (user && !isStaffInCuneCoopScope(user, true)) {
      throw forbidden("Bạn không có quyền thêm kết quả đo ngoài phạm vi quản lý.");
    }
    if (!input || typeof input !== "object") throw new PlotInputError("Thiếu dữ liệu kết quả đo.");
    const geometry = normalizeGeometry(input.geometry);
    const hasPlots = await this.hasPlotsTable();
    const areaHa = await validatePlotGeometry(this.db, geometry, hasPlots);
    let plotCode = cleanText(input.plotCode, 64);
    if (!plotCode) throw new PlotInputError("Thiếu mã thửa cần đối chiếu.");

    const scopedVillage = await this.resolveScopedVillageName(user);
    const officerVillageName = scopedVillage || null;
    const pool = this.db.pool;

    let plotId: number | null = null;
    let plotVillage: string | null = null;
    let plotZone: string | null = null;
    let hhVillageId: number | null = null;
    const rawPlotId = input.plotId !== undefined && input.plotId !== null ? String(input.plotId).trim() : "";
    if (rawPlotId !== "") {
      if (!/^\d+$/.test(rawPlotId)) {
        throw badRequest("Định danh thửa đất (plotId) không hợp lệ.");
      }
      const found = await pool.query<{
        id: string | number;
        code: string;
        village: string | null;
        zone_code: string | null;
        hh_village_id: number | null;
        hh_village_name: string | null;
      }>(
        `SELECT p.id, p.code, p.village, p.zone_code,
                h.village_id AS hh_village_id, v.name AS hh_village_name
         FROM plots p
         LEFT JOIN households h ON h.id = p.household_id
         LEFT JOIN villages v ON v.id = h.village_id
         WHERE p.id = $1`,
        [Number(rawPlotId)],
      );
      if (found.rows.length > 0) {
        if (String(found.rows[0].code).trim().toUpperCase() !== plotCode.toUpperCase()) {
          throw badRequest("Mã thửa (plotCode) không khớp với thửa đất được chọn (plotId).");
        }
        plotId = Number(found.rows[0].id);
        plotCode = found.rows[0].code;
        plotVillage = found.rows[0].village || found.rows[0].hh_village_name;
        plotZone = found.rows[0].zone_code;
        hhVillageId = found.rows[0].hh_village_id;
      }
    } else {
      const found = await pool.query<{
        id: string | number;
        code: string;
        village: string | null;
        zone_code: string | null;
        hh_village_id: number | null;
        hh_village_name: string | null;
      }>(
        `SELECT p.id, p.code, p.village, p.zone_code,
                h.village_id AS hh_village_id, v.name AS hh_village_name
         FROM plots p
         LEFT JOIN households h ON h.id = p.household_id
         LEFT JOIN villages v ON v.id = h.village_id
         WHERE upper(p.code) = upper($1)`,
        [plotCode],
      );
      if (found.rows.length > 0) {
        plotId = Number(found.rows[0].id);
        plotCode = found.rows[0].code;
        plotVillage = found.rows[0].village || found.rows[0].hh_village_name;
        plotZone = found.rows[0].zone_code;
        hhVillageId = found.rows[0].hh_village_id;
      }
    }
    if (!plotId) throw new PlotInputError("Không tìm thấy thửa để lưu kết quả đo.");
    if (
      user &&
      !isStaffInParcelScope(
        user,
        {
          villageId: hhVillageId,
          villageName: plotVillage,
          zoneCode: plotZone,
          plotCode,
        },
        officerVillageName,
      )
    ) {
      throw forbidden("Bạn không có quyền thêm kết quả đo cho thửa đất ngoài địa bàn quản lý.");
    }

    const { rows } = await pool.query<MeasurementRow>(
      `
        INSERT INTO plot_measurements (plot_id, plot_code, measured_by, area_ha, note, geom)
        VALUES ($1, $2, $3, $4, $5, ST_SetSRID(ST_GeomFromGeoJSON($6), 4326))
        RETURNING id, plot_code, measured_by, area_ha, note, created_at,
                  ST_AsGeoJSON(geom) AS geometry_json
      `,
      [
        plotId,
        plotCode,
        cleanText(input.measuredBy, 120) || "Cán bộ đo",
        areaHa,
        input.note ? cleanText(input.note, 500) : null,
        JSON.stringify(geometry),
      ],
    );

    const row = rows[0];
    this.db.cache?.invalidateTags(["plots", "dashboard", "portal", "trace"], true);
    return {
      measurement: {
        id: String(row.id),
        plotCode: row.plot_code,
        measuredBy: row.measured_by,
        areaHa: asNumber(row.area_ha),
        note: row.note ?? undefined,
        createdAt: row.created_at,
        geometry: safeParsePolygon(row.geometry_json),
        persisted: true,
      },
      persisted: true,
    };
  }

  async listMeasurements(plotCode: string, user?: AuthUser): Promise<StoredMeasurement[]> {
    if (user && !isStaffInCuneCoopScope(user, true)) {
      return [];
    }
    const code = cleanText(plotCode, 64);
    if (!code) return [];
    if (!(await this.hasPlotsTable())) {
      return [];
    }
    const scopedVillage = await this.resolveScopedVillageName(user);
    const officerVillageName = scopedVillage || null;
    const pool = this.db.pool;
    const found = await pool.query<{
      village: string | null;
      zone_code: string | null;
      hh_village_id: number | null;
      hh_village_name: string | null;
    }>(
      `SELECT p.village, p.zone_code, h.village_id AS hh_village_id, v.name AS hh_village_name
       FROM plots p
       LEFT JOIN households h ON h.id = p.household_id
       LEFT JOIN villages v ON v.id = h.village_id
       WHERE upper(p.code) = upper($1)
       LIMIT 1`,
      [code],
    );
    if (found.rows.length === 0) {
      return [];
    }
    const meta = found.rows[0];
    if (
      user &&
      !isStaffInParcelScope(
        user,
        {
          villageId: meta.hh_village_id,
          villageName: meta.village || meta.hh_village_name,
          zoneCode: meta.zone_code,
          plotCode: code,
        },
        officerVillageName,
      )
    ) {
      return [];
    }

    const { rows } = await pool.query<MeasurementRow>(
      `
        SELECT id, plot_code, measured_by, area_ha, note, created_at,
               ST_AsGeoJSON(geom) AS geometry_json
        FROM plot_measurements
        WHERE upper(plot_code) = upper($1)
        ORDER BY created_at DESC
      `,
      [code],
    );

    return rows.map((row) => ({
      id: String(row.id),
      plotCode: row.plot_code,
      measuredBy: row.measured_by,
      areaHa: asNumber(row.area_ha),
      note: row.note ?? undefined,
      createdAt: row.created_at,
      geometry: safeParsePolygon(row.geometry_json),
      persisted: true,
    }));
  }
}
