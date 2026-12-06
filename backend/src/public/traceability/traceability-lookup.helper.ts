import { notFound } from "../../common/errors/app.exception";
import { camelRow, publicAttachmentUrlSql } from "../../common/sql/rows";
import { hasPublicColumn, hasPublicTable } from "../../common/sql/schema-cache";
import {
  hasActiveAuditPassToken,
  recordFailedAuditPassAttempt,
} from "./traceability-access.helper";
import { buildHouseholdTraceResponse } from "./traceability-household-dossier.helper";
import { buildLotTraceResponse } from "./traceability-lot-dossier.helper";
import { buildPlotTraceResponse } from "./traceability-signboard.helper";
import { buildFarmerStampTraceResponse } from "./traceability-stamp-dossier.helper";
import { normalizeTraceLookupCode } from "./traceability.helpers";
import {
  CCCD_MASKED_SQL,
  type TraceRequestContext,
  type TraceResponse,
  type TraceRuntimeDeps,
} from "./traceability.types";

/**
 * Định tuyến tra cứu mã QR / mã định danh qua 5 nhánh chuẩn hóa (Lô/Thùng, Tem nông hộ, Bảng QR Thửa đất, Mã hộ, Mã vùng PUC)
 * kèm chính sách chống dò quét tuần tự cho khách chưa đăng nhập.
 */
export async function resolveTraceLookupFlow(
  deps: TraceRuntimeDeps,
  rawCode: string,
  ctx: TraceRequestContext,
): Promise<TraceResponse> {
  const cleanCode = normalizeTraceLookupCode(rawCode);
  if (!cleanCode || cleanCode.length > 128 || !/^[A-Za-z0-9._/-]+$/.test(cleanCode)) {
    throw notFound(
      "Không tìm thấy hồ sơ truy xuất. Vui lòng quét trực tiếp tem mã QR trên sản phẩm hoặc bảng QR đầu thửa vườn.",
    );
  }

  // Chính sách chống dò quét tuần tự: khách chưa đăng nhập và không mang thẻ thẩm định còn hiệu lực
  // CHỈ được mở hồ sơ bằng mã qr_token ngẫu nhiên; mọi mã định danh tuần tự đều bị chặn.
  const allowHumanCodeLookup =
    Boolean(ctx.user) || (await hasActiveAuditPassToken(deps, ctx));

  const [hasPlots, hasSignboards, hasGrowingZones] = await Promise.all([
    hasPublicTable(deps.db, "plots"),
    hasPublicTable(deps.db, "plot_signboard_tokens"),
    hasPublicTable(deps.db, "growing_zones"),
  ]);

  // ─── NHÁNH A: QUÉT TOKEN NGẪU NHIÊN /t/:token (VÀ MÃ SỰ KIỆN / MÃ LÔ / MÃ THÙNG CHO PHIÊN ĐÃ XÁC THỰC) ───
  let scannedItem: Record<string, unknown> | null = null;
  let lotId: number | null = null;
  let matchedEventCode: string | null = null;

  const itemRes = await deps.db.query(
    allowHumanCodeLookup
      ? `SELECT lot_id, item_type, serial_code, qr_token, weight_kg::float8 AS weight_kg, grade, printed_at, created_at, status
         FROM harvest_items
         WHERE qr_token = $1 OR upper(serial_code) = upper($1)
         ORDER BY (qr_token = $1) DESC
         LIMIT 1`
      : `SELECT lot_id, item_type, serial_code, qr_token, weight_kg::float8 AS weight_kg, grade, printed_at, created_at, status
         FROM harvest_items
         WHERE qr_token = $1
         LIMIT 1`,
    [cleanCode],
  );
  if (itemRes.rowCount && itemRes.rows[0]) {
    const rawItem = camelRow<Record<string, unknown>>(itemRes.rows[0]);
    lotId = Number(rawItem.lotId);
    const { lotId: _omitLotId, ...publicItem } = rawItem;
    void _omitLotId;
    scannedItem = publicItem;
  }

  if (allowHumanCodeLookup && lotId === null && (await hasPublicTable(deps.db, "supply_chain_events"))) {
    const evRes = await deps.db.query<{ lot_id: number; event_code: string }>(
      `SELECT lot_id, event_code
       FROM supply_chain_events
       WHERE upper(event_code) = upper($1)
       LIMIT 1`,
      [cleanCode],
    );
    if (evRes.rows[0]) {
      lotId = Number(evRes.rows[0].lot_id);
      matchedEventCode = evRes.rows[0].event_code;
    } else {
      const evtPattern = /^EVT-(.+)-0[1-6]-(?:PUC|HARV|PACK|LAB|EXP|REV)$/i.exec(cleanCode);
      if (evtPattern?.[1]) {
        const fallbackEvLot = await deps.db.query<{ id: number }>(
          `SELECT id FROM harvest_lots WHERE upper(regexp_replace(btrim(code), '[^A-Za-z0-9_-]', '-', 'g')) = upper($1) LIMIT 1`,
          [evtPattern[1]],
        );
        if (fallbackEvLot.rows[0]) {
          lotId = Number(fallbackEvLot.rows[0].id);
          matchedEventCode = cleanCode.toUpperCase();
        }
      }
    }
  }

  const hasLotNd37Cols = await hasPublicColumn(deps.db, "harvest_lots", "brand_name");
  const lotNd37ColsSql = hasLotNd37Cols
    ? `, l.brand_name, l.expiry_on, l.storage_condition, ${publicAttachmentUrlSql("l.product_image_id")} AS product_image_url`
    : `, NULL::text AS brand_name, NULL::date AS expiry_on, NULL::text AS storage_condition, NULL::text AS product_image_url`;

  const lotWhereSql = lotId
    ? "l.id = $1"
    : allowHumanCodeLookup
      ? "l.qr_token = $1 OR upper(l.code) = upper($1) OR (l.qr_code IS NOT NULL AND btrim(l.qr_code) <> '' AND upper(btrim(l.qr_code)) = upper(btrim($1)))"
      : "l.qr_token = $1";
  const lotOrderSql = lotId
    ? "l.id ASC"
    : allowHumanCodeLookup
      ? "(l.qr_token = $1) DESC, l.id DESC"
      : "l.id DESC";

  const lotRes = await deps.db.query(
    `SELECT l.id, l.code, l.qr_token, l.enterprise_id, l.coop_code, l.variety, l.qr_code, l.harvested_on, l.packed_on, l.exported_on,
            l.weight_tons::float8 AS weight_tons, l.household_count, l.market, l.status, l.revoked_reason,
            e.name AS enterprise_name, e.address AS enterprise_address, e.packhouse_code AS enterprise_packhouse_code,
            l.packhouse_code, l.packhouse_name, l.packhouse_address,
            l.phytosanitary_cert_no, l.phytosanitary_issued_on,
            l.grade_a_pct::float8 AS grade_a_pct, l.grade_b_pct::float8 AS grade_b_pct,
            l.grade_c_pct::float8 AS grade_c_pct, l.avg_brix::float8 AS avg_brix, l.treatment_method,
            l.transporter, l.vehicle_plate, l.temperature_c::float8 AS temperature_c, l.departed_at, l.estimated_arrival,
            l.created_at, l.updated_at${lotNd37ColsSql}
     FROM harvest_lots l
     LEFT JOIN enterprises e ON e.id = l.enterprise_id
     WHERE ${lotWhereSql}
     ORDER BY ${lotOrderSql}
     LIMIT 1`,
    [lotId ?? cleanCode],
  );

  if (lotRes.rowCount && lotRes.rows[0]) {
    return buildLotTraceResponse(deps, {
      cleanCode,
      rawLotRow: lotRes.rows[0],
      scannedItem,
      matchedEventCode,
      hasPlots,
      ctx,
    });
  }

  // ─── NHÁNH B: QUÉT TEM NÔNG HỘ DÒNG CAO CẤP / THƯƠNG HIỆU RIÊNG (farmer_stamps) ───
  const stampWhereSql = allowHumanCodeLookup
    ? "WHERE fs.qr_token = $1 OR upper(fs.serial_code) = upper($1) ORDER BY (fs.qr_token = $1) DESC"
    : "WHERE fs.qr_token = $1";
  const farmerStampSql = hasPlots
    ? `SELECT fs.household_id, fs.plot_code, fs.serial_code, fs.qr_token, fs.status,
              fs.activated_at, fs.fruit_weight_kg::float8 AS fruit_weight_kg, fs.grade, fs.harvest_date,
              fs.created_at, fs.updated_at,
              h.name AS household_name, h.status AS household_status, h.public_trace_consent,
              h.code AS household_code, h.phone AS household_phone, h.village_id,
              ${CCCD_MASKED_SQL} AS cccd_masked,
              COALESCE(v.name, '') AS village_name,
              ${publicAttachmentUrlSql("h.avatar_id")} AS avatar_url,
              ${hasSignboards ? "COALESCE(p.zone_code, pst.zone_code)" : "p.zone_code"} AS zone_code,
              ${hasSignboards ? "COALESCE(p.variety, pst.variety)" : "p.variety"} AS variety,
              ${hasSignboards ? "COALESCE(p.area_ha, pst.area_ha, h.area_ha)::float8" : "COALESCE(p.area_ha, h.area_ha)::float8"} AS area_ha,
              ${hasSignboards ? "COALESCE(p.planted_year, pst.planted_year)" : "p.planted_year"} AS planted_year,
              p.sheet_no, p.parcel_no, p.source AS plot_source, p.status AS plot_status,
              ${hasSignboards ? "COALESCE(ST_AsGeoJSON(p.geom), pst.geometry_json)" : "ST_AsGeoJSON(p.geom)"} AS geometry_json,
              ${hasSignboards ? "COALESCE(ST_Y(ST_Centroid(p.geom))::float8, pst.center_lat::float8)" : "ST_Y(ST_Centroid(p.geom))::float8"} AS lat,
              ${hasSignboards ? "COALESCE(ST_X(ST_Centroid(p.geom))::float8, pst.center_lng::float8)" : "ST_X(ST_Centroid(p.geom))::float8"} AS lng
       FROM farmer_stamps fs
       JOIN households h ON h.id = fs.household_id
       LEFT JOIN villages v ON v.id = h.village_id
       LEFT JOIN plots p ON upper(btrim(p.code)) = upper(btrim(fs.plot_code))
       ${hasSignboards ? "LEFT JOIN plot_signboard_tokens pst ON upper(btrim(pst.plot_code)) = upper(btrim(fs.plot_code))" : ""}
       ${stampWhereSql}
       LIMIT 1`
    : hasSignboards
      ? `SELECT fs.household_id, fs.plot_code, fs.serial_code, fs.qr_token, fs.status,
                fs.activated_at, fs.fruit_weight_kg::float8 AS fruit_weight_kg, fs.grade, fs.harvest_date,
                fs.created_at, fs.updated_at,
                h.name AS household_name, h.status AS household_status, h.public_trace_consent,
                h.code AS household_code, h.phone AS household_phone, h.village_id,
                ${CCCD_MASKED_SQL} AS cccd_masked,
                COALESCE(v.name, '') AS village_name,
                ${publicAttachmentUrlSql("h.avatar_id")} AS avatar_url,
                pst.zone_code, pst.variety, COALESCE(pst.area_ha, h.area_ha)::float8 AS area_ha, pst.planted_year,
                NULL::text AS sheet_no, NULL::text AS parcel_no, 'signboard'::text AS plot_source, 'approved'::text AS plot_status,
                pst.geometry_json, pst.center_lat::float8 AS lat, pst.center_lng::float8 AS lng
         FROM farmer_stamps fs
         JOIN households h ON h.id = fs.household_id
         LEFT JOIN villages v ON v.id = h.village_id
         LEFT JOIN plot_signboard_tokens pst ON upper(pst.plot_code) = upper(fs.plot_code)
         ${stampWhereSql}
         LIMIT 1`
      : `SELECT fs.household_id, fs.plot_code, fs.serial_code, fs.qr_token, fs.status,
                fs.activated_at, fs.fruit_weight_kg::float8 AS fruit_weight_kg, fs.grade, fs.harvest_date,
                fs.created_at, fs.updated_at,
                h.name AS household_name, h.status AS household_status, h.public_trace_consent,
                h.code AS household_code, h.phone AS household_phone, h.village_id,
                ${CCCD_MASKED_SQL} AS cccd_masked,
                COALESCE(v.name, '') AS village_name,
                ${publicAttachmentUrlSql("h.avatar_id")} AS avatar_url,
                NULL::text AS zone_code, NULL::text AS variety, h.area_ha::float8 AS area_ha, NULL::int AS planted_year,
                NULL::text AS sheet_no, NULL::text AS parcel_no, NULL::text AS plot_source, NULL::text AS plot_status,
                NULL::text AS geometry_json, NULL::float8 AS lat, NULL::float8 AS lng
         FROM farmer_stamps fs
         JOIN households h ON h.id = fs.household_id
         LEFT JOIN villages v ON v.id = h.village_id
         ${stampWhereSql}
         LIMIT 1`;

  const farmerStampRes = await deps.db.query(farmerStampSql, [cleanCode]);
  if (farmerStampRes.rowCount && farmerStampRes.rows[0]) {
    return buildFarmerStampTraceResponse(deps, {
      cleanCode,
      rawStampRow: farmerStampRes.rows[0],
      hasPlots,
      ctx,
    });
  }

  // ─── NHÁNH C: QUÉT BẢNG QR THỬA ĐẤT / BIỂN VƯỜN (plots + plot_signboard_tokens) ───
  if (hasPlots) {
    const plotWhereSql = allowHumanCodeLookup
      ? "WHERE p.qr_token = $1 OR pst.qr_token = $1 OR upper(btrim(p.code)) = upper(btrim($1)) ORDER BY (p.qr_token = $1 OR pst.qr_token = $1) DESC"
      : "WHERE p.qr_token = $1 OR pst.qr_token = $1";
    const plotRes = await deps.db.query(
      `SELECT COALESCE(p.household_id, pst.household_id) AS household_id,
              p.code,
              COALESCE(p.qr_token, pst.qr_token) AS plot_qr_token,
              p.sheet_no,
              p.parcel_no,
              p.source,
              COALESCE(p.owner_name, h.name) AS owner_name,
              COALESCE(p.village, pst.village_name, v.name, vp.name) AS village,
              COALESCE(p.zone_code, pst.zone_code) AS zone_code,
              COALESCE(p.variety, pst.variety) AS variety,
              COALESCE(p.planted_year, pst.planted_year) AS planted_year,
              COALESCE(p.area_ha, pst.area_ha, 0)::float8 AS area_ha,
              COALESCE(p.tree_count, pst.tree_count) AS tree_count,
              p.status,
              p.created_at,
              p.updated_at,
              h.code AS household_code,
              h.status AS household_status,
              h.phone AS household_phone,
              COALESCE(h.village_id, vp.id) AS village_id,
              COALESCE(h.public_trace_consent, false) AS public_trace_consent,
              ${CCCD_MASKED_SQL} AS cccd_masked,
              ${publicAttachmentUrlSql("h.avatar_id")} AS avatar_url,
              COALESCE(ST_AsGeoJSON(p.geom), pst.geometry_json) AS geometry_json,
              COALESCE(ST_Y(ST_Centroid(p.geom))::float8, pst.center_lat::float8) AS lat,
              COALESCE(ST_X(ST_Centroid(p.geom))::float8, pst.center_lng::float8) AS lng
       FROM plots p
       LEFT JOIN plot_signboard_tokens pst ON upper(btrim(pst.plot_code)) = upper(btrim(p.code))
       LEFT JOIN households h ON h.id = COALESCE(p.household_id, pst.household_id)
       LEFT JOIN villages v ON v.id = h.village_id
       LEFT JOIN villages vp ON h.village_id IS NULL
         AND lower(btrim(vp.name)) = lower(btrim(COALESCE(p.village, pst.village_name, '')))
       ${plotWhereSql}
       LIMIT 1`,
      [cleanCode],
    );

    if (plotRes.rowCount && plotRes.rows[0]) {
      return buildPlotTraceResponse(deps, {
        cleanCode,
        rawPlotRow: plotRes.rows[0],
        hasPlots,
        ctx,
      });
    }
  }

  if (hasSignboards) {
    const sbWhereSql = allowHumanCodeLookup
      ? "WHERE pst.qr_token = $1 OR upper(pst.plot_code) = upper($1) ORDER BY (pst.qr_token = $1) DESC"
      : "WHERE pst.qr_token = $1";
    const sbPlotRes = await deps.db.query(
      `SELECT pst.household_id,
              pst.plot_code AS code,
              pst.qr_token AS plot_qr_token,
              NULL::text AS sheet_no,
              NULL::text AS parcel_no,
              'signboard'::text AS source,
              h.name AS owner_name,
              COALESCE(pst.village_name, v.name, vp.name) AS village,
              pst.zone_code,
              pst.variety,
              pst.planted_year,
              pst.area_ha::float8 AS area_ha,
              pst.tree_count,
              CASE
                WHEN h.status = 'violation' THEN 'violation'
                WHEN h.status = 'pending' THEN 'pending'
                ELSE 'approved'
              END AS status,
              pst.created_at AS updated_at,
              h.code AS household_code,
              h.status AS household_status,
              h.phone AS household_phone,
              COALESCE(h.village_id, vp.id) AS village_id,
              COALESCE(h.public_trace_consent, false) AS public_trace_consent,
              ${CCCD_MASKED_SQL} AS cccd_masked,
              ${publicAttachmentUrlSql("h.avatar_id")} AS avatar_url,
              pst.geometry_json,
              pst.center_lat::float8 AS lat,
              pst.center_lng::float8 AS lng
       FROM plot_signboard_tokens pst
       LEFT JOIN households h ON h.id = pst.household_id
       LEFT JOIN villages v ON v.id = h.village_id
       LEFT JOIN villages vp ON h.village_id IS NULL
         AND lower(btrim(vp.name)) = lower(btrim(COALESCE(pst.village_name, '')))
       ${sbWhereSql}
       LIMIT 1`,
      [cleanCode],
    );

    if (sbPlotRes.rowCount && sbPlotRes.rows[0]) {
      return buildPlotTraceResponse(deps, {
        cleanCode,
        rawPlotRow: sbPlotRes.rows[0],
        hasPlots,
        ctx,
      });
    }
  }

  if (!allowHumanCodeLookup) {
    if (ctx.auditPass?.trim()) {
      recordFailedAuditPassAttempt(deps.accessState, ctx.ip);
    }
    throw notFound(
      "Không tìm thấy hồ sơ truy xuất. Vui lòng quét trực tiếp tem mã QR trên sản phẩm hoặc bảng QR đầu thửa vườn.",
    );
  }

  // ─── NHÁNH D: TRA CỨU TRỰC TIẾP THEO MÃ ĐỊNH DANH NÔNG HỘ (CHỈ CHO PHIÊN ĐÃ XÁC THỰC / CÓ THẺ THẨM ĐỊNH) ───
  const hhLookupRes = await deps.db.query(
    `SELECT h.id,
            h.code,
            h.name,
            h.phone,
            ${CCCD_MASKED_SQL} AS cccd_masked,
            h.status,
            COALESCE(h.public_trace_consent, false) AS public_trace_consent,
            h.village_id,
            v.name AS village_name,
            h.plot_count,
            COALESCE(h.area_ha, 0)::float8 AS area_ha,
            ${publicAttachmentUrlSql("h.avatar_id")} AS avatar_url,
            h.created_at,
            h.updated_at
     FROM households h
     LEFT JOIN villages v ON v.id = h.village_id
     WHERE upper(btrim(h.code)) = upper(btrim($1))
     LIMIT 1`,
    [cleanCode],
  );
  if (hhLookupRes.rowCount && hhLookupRes.rows[0]) {
    return buildHouseholdTraceResponse(deps, {
      cleanCode,
      rawHouseholdRow: hhLookupRes.rows[0],
      hasPlots,
      hasSignboards,
      ctx,
    });
  }

  // ─── NHÁNH E: TRA CỨU TRỰC TIẾP THEO MÃ SỐ VÙNG TRỒNG PUC (growing_zones / zone_code) ───
  let matchedZoneCode: string | null = null;
  if (hasGrowingZones) {
    const gzRes = await deps.db.query<{ code: string }>(
      `SELECT code FROM growing_zones WHERE upper(code) = upper($1) LIMIT 1`,
      [cleanCode],
    );
    if (gzRes.rows[0]?.code) {
      matchedZoneCode = gzRes.rows[0].code.trim();
    }
  }
  if (!matchedZoneCode && hasPlots) {
    const pzRes = await deps.db.query<{ zone_code: string }>(
      `SELECT zone_code FROM plots WHERE zone_code IS NOT NULL AND upper(btrim(zone_code)) = upper($1) LIMIT 1`,
      [cleanCode],
    );
    if (pzRes.rows[0]?.zone_code) {
      matchedZoneCode = pzRes.rows[0].zone_code.trim();
    }
  }
  if (!matchedZoneCode && hasSignboards) {
    const szRes = await deps.db.query<{ zone_code: string }>(
      `SELECT zone_code FROM plot_signboard_tokens WHERE zone_code IS NOT NULL AND upper(btrim(zone_code)) = upper($1) LIMIT 1`,
      [cleanCode],
    );
    if (szRes.rows[0]?.zone_code) {
      matchedZoneCode = szRes.rows[0].zone_code.trim();
    }
  }

  if (matchedZoneCode) {
    const preferHouseholdId =
      ctx.user?.role === "farmer" &&
      ctx.user.householdId !== null &&
      ctx.user.householdId !== undefined
        ? Number(ctx.user.householdId)
        : null;
    const preferVillageId =
      ctx.user?.role === "village_officer" &&
      ctx.user.villageId !== null &&
      ctx.user.villageId !== undefined
        ? Number(ctx.user.villageId)
        : null;

    if (hasPlots) {
      const zonePlotRes = await deps.db.query(
        `SELECT COALESCE(p.household_id, pst.household_id) AS household_id,
                p.code,
                COALESCE(p.qr_token, pst.qr_token) AS plot_qr_token,
                p.sheet_no,
                p.parcel_no,
                p.source,
                COALESCE(p.owner_name, h.name) AS owner_name,
                COALESCE(p.village, pst.village_name, v.name, vp.name) AS village,
                COALESCE(p.zone_code, pst.zone_code) AS zone_code,
                COALESCE(p.variety, pst.variety) AS variety,
                COALESCE(p.planted_year, pst.planted_year) AS planted_year,
                COALESCE(p.area_ha, pst.area_ha, 0)::float8 AS area_ha,
                COALESCE(p.tree_count, pst.tree_count) AS tree_count,
                p.status,
                p.created_at,
                p.updated_at,
                h.code AS household_code,
                h.status AS household_status,
                h.phone AS household_phone,
                COALESCE(h.village_id, vp.id) AS village_id,
                COALESCE(h.public_trace_consent, false) AS public_trace_consent,
                ${CCCD_MASKED_SQL} AS cccd_masked,
                ${publicAttachmentUrlSql("h.avatar_id")} AS avatar_url,
                COALESCE(ST_AsGeoJSON(p.geom), pst.geometry_json) AS geometry_json,
                COALESCE(ST_Y(ST_Centroid(p.geom))::float8, pst.center_lat::float8) AS lat,
                COALESCE(ST_X(ST_Centroid(p.geom))::float8, pst.center_lng::float8) AS lng
         FROM plots p
         LEFT JOIN plot_signboard_tokens pst ON upper(pst.plot_code) = upper(p.code)
         LEFT JOIN households h ON h.id = COALESCE(p.household_id, pst.household_id)
         LEFT JOIN villages v ON v.id = h.village_id
         LEFT JOIN villages vp ON h.village_id IS NULL
           AND lower(btrim(vp.name)) = lower(btrim(COALESCE(p.village, pst.village_name, '')))
         WHERE upper(btrim(COALESCE(p.zone_code, pst.zone_code, ''))) = upper($1)
         ORDER BY
           ($2::bigint IS NOT NULL AND COALESCE(p.household_id, pst.household_id) = $2) DESC,
           ($3::bigint IS NOT NULL AND COALESCE(h.village_id, vp.id) = $3) DESC,
           (p.status = 'approved') DESC,
           p.id ASC
         LIMIT 1`,
        [matchedZoneCode, preferHouseholdId, preferVillageId],
      );
      if (zonePlotRes.rowCount && zonePlotRes.rows[0]) {
        return buildPlotTraceResponse(deps, {
          cleanCode: matchedZoneCode,
          rawPlotRow: zonePlotRes.rows[0],
          hasPlots,
          ctx,
        });
      }
    }

    if (hasSignboards) {
      const zoneSbRes = await deps.db.query(
        `SELECT pst.household_id,
                pst.plot_code AS code,
                pst.qr_token AS plot_qr_token,
                NULL::text AS sheet_no,
                NULL::text AS parcel_no,
                'signboard'::text AS source,
                h.name AS owner_name,
                COALESCE(pst.village_name, v.name, vp.name) AS village,
                pst.zone_code,
                pst.variety,
                pst.planted_year,
                pst.area_ha::float8 AS area_ha,
                pst.tree_count,
                CASE
                  WHEN h.status = 'violation' THEN 'violation'
                  WHEN h.status = 'pending' THEN 'pending'
                  ELSE 'approved'
                END AS status,
                pst.created_at AS updated_at,
                h.code AS household_code,
                h.status AS household_status,
                h.phone AS household_phone,
                COALESCE(h.village_id, vp.id) AS village_id,
                COALESCE(h.public_trace_consent, false) AS public_trace_consent,
                ${CCCD_MASKED_SQL} AS cccd_masked,
                ${publicAttachmentUrlSql("h.avatar_id")} AS avatar_url,
                pst.geometry_json,
                pst.center_lat::float8 AS lat,
                pst.center_lng::float8 AS lng
         FROM plot_signboard_tokens pst
         LEFT JOIN households h ON h.id = pst.household_id
         LEFT JOIN villages v ON v.id = h.village_id
         LEFT JOIN villages vp ON h.village_id IS NULL
           AND lower(btrim(vp.name)) = lower(btrim(COALESCE(pst.village_name, '')))
         WHERE upper(btrim(COALESCE(pst.zone_code, ''))) = upper($1)
         ORDER BY
           ($2::bigint IS NOT NULL AND pst.household_id = $2) DESC,
           ($3::bigint IS NOT NULL AND COALESCE(h.village_id, vp.id) = $3) DESC,
           pst.plot_code ASC
         LIMIT 1`,
        [matchedZoneCode, preferHouseholdId, preferVillageId],
      );
      if (zoneSbRes.rowCount && zoneSbRes.rows[0]) {
        return buildPlotTraceResponse(deps, {
          cleanCode: matchedZoneCode,
          rawPlotRow: zoneSbRes.rows[0],
          hasPlots,
          ctx,
        });
      }
    }
  }

  throw notFound(
    `Không tìm thấy hồ sơ truy xuất cho mã "${cleanCode}". Vui lòng kiểm tra lại mã lô, mã thùng, tem QR, mã thửa hoặc mã hộ.`,
  );
}
