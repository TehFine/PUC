import { camelRows } from "../../common/sql/rows";
import { hasPublicTable } from "../../common/sql/schema-cache";
import type { DatabaseService } from "../../database/database.service";
import { DEFAULT_COOP_NAME } from "./traceability.types";

/** Danh sách hồ sơ mẫu trên `/trace`: kèm qr_token ngẫu nhiên (/t/:token), mã lô chữ dự phòng và Bảng QR Thửa Đất mẫu. */
export async function queryTraceSamples(db: DatabaseService) {
  const [hasSignboards, hasQuotas] = await Promise.all([
    hasPublicTable(db, "plot_signboard_tokens"),
    hasPublicTable(db, "plot_season_quotas"),
  ]);

  const [lotsRes, boxesRes, stampsRes, plotsRes] = await Promise.all([
    db.query(
      `SELECT 'lot'::text AS sample_type,
              hl.code,
              hl.qr_token,
              NULLIF(btrim(hl.variety), '') AS variety,
              hl.harvested_on,
              (hl.weight_tons * 1000)::float8 AS weight_kg,
              COALESCE(NULLIF(btrim(hl.packhouse_code), ''), NULLIF(btrim(e.packhouse_code), '')) AS packhouse_code,
              COALESCE(NULLIF(btrim(hl.packhouse_name), ''), NULLIF(btrim(e.name), ''), $1) AS producer_label,
              hl.market,
              hl.status
       FROM harvest_lots hl
       LEFT JOIN enterprises e ON e.id = hl.enterprise_id
       WHERE hl.qr_token IS NOT NULL
       ORDER BY hl.harvested_on DESC, hl.id DESC
       LIMIT 6`,
      [DEFAULT_COOP_NAME],
    ),
    db.query(
      `SELECT 'box'::text AS unit_type,
              hi.serial_code AS code,
              hi.qr_token,
              hi.weight_kg::float8 AS weight_kg,
              hi.grade,
              COALESCE(hi.printed_at::date::text, hl.packed_on::text, hl.harvested_on::text) AS issued_at,
              hl.code AS lot_code,
              $1::text AS producer_label
       FROM harvest_items hi
       JOIN harvest_lots hl ON hl.id = hi.lot_id
       WHERE hi.item_type = 'box' AND hi.status <> 'recalled' AND hi.qr_token IS NOT NULL
       ORDER BY hi.id DESC
       LIMIT 4`,
      [DEFAULT_COOP_NAME],
    ),
    db.query(
      `SELECT 'fruit'::text AS unit_type,
              fs.serial_code AS code,
              fs.qr_token,
              fs.fruit_weight_kg::float8 AS weight_kg,
              fs.fruit_weight_kg::float8 AS fruit_weight_kg,
              fs.grade,
              COALESCE(fs.harvest_date::text, fs.activated_at::date::text) AS issued_at,
              NULL::text AS lot_code,
              CASE
                WHEN h.public_trace_consent = true AND h.status = 'qualified' THEN ('Hộ ' || h.name || ' - HTX Cư Né')
                ELSE $1::text
              END AS producer_label
       FROM farmer_stamps fs
       JOIN households h ON h.id = fs.household_id
       WHERE fs.status = 'activated' AND fs.qr_token IS NOT NULL
       ORDER BY fs.activated_at DESC NULLS LAST, fs.id DESC
       LIMIT 3`,
      [DEFAULT_COOP_NAME],
    ),
    hasSignboards
      ? db.query(
          `SELECT pst.plot_code,
                  pst.qr_token,
                  pst.zone_code,
                  COALESCE(pst.village_name, v.name, 'Xã Krông Búk') AS village_name,
                  NULLIF(btrim(pst.variety), '') AS variety,
                  pst.area_ha::float8 AS area_ha,
                  pst.tree_count,
                  ${
                    hasQuotas
                      ? `(SELECT q.max_quota_kg::float8 FROM plot_season_quotas q
                          WHERE upper(q.plot_code) = upper(pst.plot_code)
                            AND (pst.household_id IS NULL OR q.household_id = pst.household_id)
                          ORDER BY q.season_year DESC LIMIT 1)`
                      : "NULL::float8"
                  } AS max_quota_kg,
                  CASE
                    WHEN h.public_trace_consent = true AND h.status = 'qualified' THEN ('Vườn hộ ' || h.name || ' - HTX Cư Né')
                    ELSE $1::text
                  END AS producer_label
           FROM plot_signboard_tokens pst
           LEFT JOIN households h ON h.id = pst.household_id
           LEFT JOIN villages v ON v.id = h.village_id
           WHERE pst.qr_token IS NOT NULL
           ORDER BY pst.plot_code ASC
           LIMIT 6`,
          [DEFAULT_COOP_NAME],
        )
      : Promise.resolve({ rows: [] as Record<string, unknown>[] }),
  ]);

  const combinedUnits = [...camelRows(boxesRes.rows), ...camelRows(stampsRes.rows)].slice(0, 6);

  return {
    lots: camelRows(lotsRes.rows),
    stamps: combinedUnits,
    plots: camelRows(plotsRes.rows),
    demoAuditPass: null,
  };
}
