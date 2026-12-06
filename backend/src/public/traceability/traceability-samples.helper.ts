import type { AuthUser } from "../../auth/auth-user";
import { CUNE_ADMIN_LOCATION } from "../../common/crud/village-scope";
import { camelRows } from "../../common/sql/rows";
import { hasPublicTable } from "../../common/sql/schema-cache";
import type { DatabaseService } from "../../database/database.service";
import { evaluateAccessAndScope } from "./traceability-access.helper";
import { resolveAdminLocation } from "./traceability.helpers";
import { DEFAULT_COOP_NAME } from "./traceability.types";

async function queryPublicTraceSamples(db: DatabaseService) {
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
                  ${hasQuotas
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

/**
 * Danh sách hồ sơ mẫu trên `/trace`:
 * - Khách chưa đăng nhập: trả về danh sách mẫu công khai có `qr_token`.
 * - Người dùng đã đăng nhập: ưu tiên các mã lô, thửa vườn, tem trái và mã hộ thuộc đúng phạm vi vai trò
 *   để bấm vào mở ngay cấp quyền tương ứng trên hồ sơ A4.
 */
export async function queryTraceSamples(db: DatabaseService, user?: AuthUser) {
  if (!user) {
    return queryPublicTraceSamples(db);
  }

  const [hasPlots, hasSignboards] = await Promise.all([
    hasPublicTable(db, "plots"),
    hasPublicTable(db, "plot_signboard_tokens"),
  ]);

  if (user.role === "farmer") {
    const hid =
      user.householdId !== null && user.householdId !== undefined ? Number(user.householdId) : null;
    if (!hid) {
      return queryPublicTraceSamples(db);
    }

    const [lotsRes, boxesRes, stampsRes, plotsRes, hhRes] = await Promise.all([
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
         WHERE EXISTS (
           SELECT 1 FROM harvest_contributions hc WHERE hc.lot_id = hl.id AND hc.household_id = $2
         )
         ORDER BY (hl.qr_token IS NOT NULL) DESC, hl.harvested_on DESC, hl.id DESC
         LIMIT 6`,
        [DEFAULT_COOP_NAME, hid],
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
         WHERE hi.item_type = 'box'
           AND hi.status <> 'recalled'
           AND EXISTS (
             SELECT 1 FROM harvest_contributions hc WHERE hc.lot_id = hl.id AND hc.household_id = $2
           )
         ORDER BY (hi.qr_token IS NOT NULL) DESC, hi.id DESC
         LIMIT 3`,
        [DEFAULT_COOP_NAME, hid],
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
                ('Hộ ' || h.name || ' - HTX Cư Né') AS producer_label
         FROM farmer_stamps fs
         JOIN households h ON h.id = fs.household_id
         WHERE fs.household_id = $1 AND fs.status = 'activated'
         ORDER BY (fs.qr_token IS NOT NULL) DESC, fs.activated_at DESC NULLS LAST, fs.id DESC
         LIMIT 3`,
        [hid],
      ),
      hasPlots && hasSignboards
        ? db.query(
          `SELECT * FROM (
               SELECT p.code AS plot_code,
                      COALESCE(p.qr_token, pst.qr_token) AS qr_token,
                      COALESCE(p.zone_code, pst.zone_code) AS zone_code,
                      COALESCE(p.village, pst.village_name, v.name, 'Xã Krông Búk') AS village_name,
                      NULLIF(btrim(COALESCE(p.variety, pst.variety)), '') AS variety,
                      COALESCE(p.area_ha, pst.area_ha, 0)::float8 AS area_ha,
                      COALESCE(p.tree_count, pst.tree_count) AS tree_count,
                      NULL::float8 AS max_quota_kg,
                      ('Vườn hộ ' || COALESCE(h.name, p.owner_name, '') || ' - HTX Cư Né') AS producer_label
               FROM plots p
               LEFT JOIN plot_signboard_tokens pst ON upper(btrim(pst.plot_code)) = upper(btrim(p.code))
               LEFT JOIN households h ON h.id = COALESCE(p.household_id, pst.household_id)
               LEFT JOIN villages v ON v.id = h.village_id
               WHERE COALESCE(p.household_id, pst.household_id) = $1
               UNION ALL
               SELECT pst.plot_code,
                      pst.qr_token,
                      pst.zone_code,
                      COALESCE(pst.village_name, v.name, 'Xã Krông Búk') AS village_name,
                      NULLIF(btrim(pst.variety), '') AS variety,
                      COALESCE(pst.area_ha, 0)::float8 AS area_ha,
                      pst.tree_count,
                      NULL::float8 AS max_quota_kg,
                      ('Vườn hộ ' || COALESCE(h.name, '') || ' - HTX Cư Né') AS producer_label
               FROM plot_signboard_tokens pst
               LEFT JOIN households h ON h.id = pst.household_id
               LEFT JOIN villages v ON v.id = h.village_id
               WHERE pst.household_id = $1
                 AND NOT EXISTS (
                   SELECT 1 FROM plots p2 WHERE upper(btrim(p2.code)) = upper(btrim(pst.plot_code))
                 )
             ) combined_plots
             ORDER BY (qr_token IS NOT NULL) DESC, plot_code ASC
             LIMIT 6`,
          [hid],
        )
        : hasPlots
          ? db.query(
            `SELECT p.code AS plot_code,
                      p.qr_token,
                      p.zone_code,
                      COALESCE(p.village, v.name, 'Xã Krông Búk') AS village_name,
                      NULLIF(btrim(p.variety), '') AS variety,
                      COALESCE(p.area_ha, 0)::float8 AS area_ha,
                      p.tree_count,
                      NULL::float8 AS max_quota_kg,
                      ('Vườn hộ ' || COALESCE(h.name, p.owner_name, '') || ' - HTX Cư Né') AS producer_label
               FROM plots p
               LEFT JOIN households h ON h.id = p.household_id
               LEFT JOIN villages v ON v.id = h.village_id
               WHERE p.household_id = $1
               ORDER BY (p.qr_token IS NOT NULL) DESC, p.code ASC
               LIMIT 6`,
            [hid],
          )
          : hasSignboards
            ? db.query(
              `SELECT pst.plot_code,
                      pst.qr_token,
                      pst.zone_code,
                      COALESCE(pst.village_name, v.name, 'Xã Krông Búk') AS village_name,
                      NULLIF(btrim(pst.variety), '') AS variety,
                      pst.area_ha::float8 AS area_ha,
                      pst.tree_count,
                      NULL::float8 AS max_quota_kg,
                      ('Vườn hộ ' || COALESCE(h.name, '') || ' - HTX Cư Né') AS producer_label
               FROM plot_signboard_tokens pst
               LEFT JOIN households h ON h.id = pst.household_id
               LEFT JOIN villages v ON v.id = h.village_id
               WHERE pst.household_id = $1
               ORDER BY (pst.qr_token IS NOT NULL) DESC, pst.plot_code ASC
               LIMIT 6`,
              [hid],
            )
            : Promise.resolve({ rows: [] as Record<string, unknown>[] }),
      db.query(
        `SELECT h.code AS household_code,
                ('Hộ ' || h.name || ' - HTX Cư Né') AS producer_label
         FROM households h
         WHERE h.id = $1
         LIMIT 1`,
        [hid],
      ),
    ]);

    const farmerLots = camelRows(lotsRes.rows);
    const farmerStamps = [...camelRows(stampsRes.rows), ...camelRows(boxesRes.rows)].slice(0, 6);
    const farmerPlots = camelRows(plotsRes.rows);
    const farmerHouseholds = camelRows(hhRes.rows);

    if (
      farmerLots.length === 0 &&
      farmerStamps.length === 0 &&
      farmerPlots.length === 0 &&
      farmerHouseholds.length === 0
    ) {
      return queryPublicTraceSamples(db);
    }

    return {
      lots: farmerLots,
      stamps: farmerStamps,
      plots: farmerPlots,
      households: farmerHouseholds,
      demoAuditPass: null,
    };
  }

  if (user.role === "enterprise") {
    const entId =
      user.enterpriseId !== null && user.enterpriseId !== undefined
        ? Number(user.enterpriseId)
        : null;
    if (!entId) {
      return queryPublicTraceSamples(db);
    }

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
         WHERE hl.enterprise_id = $2
         ORDER BY (hl.qr_token IS NOT NULL) DESC, hl.harvested_on DESC, hl.id DESC
         LIMIT 6`,
        [DEFAULT_COOP_NAME, entId],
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
         WHERE hi.item_type = 'box'
           AND hi.status <> 'recalled'
           AND hl.enterprise_id = $2
         ORDER BY (hi.qr_token IS NOT NULL) DESC, hi.id DESC
         LIMIT 4`,
        [DEFAULT_COOP_NAME, entId],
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
         WHERE fs.status = 'activated'
           AND EXISTS (
             SELECT 1
             FROM harvest_contributions hc
             JOIN harvest_lots hl ON hl.id = hc.lot_id
             WHERE hl.status <> 'revoked'
               AND hl.enterprise_id = $2
               AND (
                 (fs.plot_code IS NOT NULL AND upper(btrim(COALESCE(hc.plot_code, ''))) = upper(btrim(fs.plot_code)))
                 OR (fs.plot_code IS NULL AND hc.household_id = fs.household_id)
                 OR (hc.household_id = fs.household_id AND COALESCE(btrim(hc.plot_code), '') = '')
               )
           )
         ORDER BY (fs.qr_token IS NOT NULL) DESC, fs.activated_at DESC NULLS LAST, fs.id DESC
         LIMIT 3`,
        [DEFAULT_COOP_NAME, entId],
      ),
      hasPlots && hasSignboards
        ? db.query(
          `SELECT * FROM (
               SELECT p.code AS plot_code,
                      COALESCE(p.qr_token, pst.qr_token) AS qr_token,
                      COALESCE(p.zone_code, pst.zone_code) AS zone_code,
                      COALESCE(p.village, pst.village_name, v.name, 'Xã Krông Búk') AS village_name,
                      NULLIF(btrim(COALESCE(p.variety, pst.variety)), '') AS variety,
                      COALESCE(p.area_ha, pst.area_ha, 0)::float8 AS area_ha,
                      COALESCE(p.tree_count, pst.tree_count) AS tree_count,
                      NULL::float8 AS max_quota_kg,
                      $1::text AS producer_label
               FROM plots p
               LEFT JOIN plot_signboard_tokens pst ON upper(btrim(pst.plot_code)) = upper(btrim(p.code))
               LEFT JOIN households h ON h.id = COALESCE(p.household_id, pst.household_id)
               LEFT JOIN villages v ON v.id = h.village_id
               WHERE EXISTS (
                 SELECT 1
                 FROM harvest_contributions hc
                 JOIN harvest_lots hl ON hl.id = hc.lot_id
                 WHERE hl.status <> 'revoked'
                   AND hl.enterprise_id = $2
                   AND (
                     upper(btrim(COALESCE(hc.plot_code, ''))) = upper(btrim(p.code))
                     OR (COALESCE(p.household_id, pst.household_id) IS NOT NULL
                         AND hc.household_id = COALESCE(p.household_id, pst.household_id)
                         AND COALESCE(btrim(hc.plot_code), '') = '')
                   )
               )
               UNION ALL
               SELECT pst.plot_code,
                      pst.qr_token,
                      pst.zone_code,
                      COALESCE(pst.village_name, v.name, 'Xã Krông Búk') AS village_name,
                      NULLIF(btrim(pst.variety), '') AS variety,
                      COALESCE(pst.area_ha, 0)::float8 AS area_ha,
                      pst.tree_count,
                      NULL::float8 AS max_quota_kg,
                      $1::text AS producer_label
               FROM plot_signboard_tokens pst
               LEFT JOIN households h ON h.id = pst.household_id
               LEFT JOIN villages v ON v.id = h.village_id
               WHERE NOT EXISTS (
                 SELECT 1 FROM plots p2 WHERE upper(btrim(p2.code)) = upper(btrim(pst.plot_code))
               )
                 AND EXISTS (
                   SELECT 1
                   FROM harvest_contributions hc
                   JOIN harvest_lots hl ON hl.id = hc.lot_id
                   WHERE hl.status <> 'revoked'
                     AND hl.enterprise_id = $2
                     AND (
                       upper(btrim(COALESCE(hc.plot_code, ''))) = upper(btrim(pst.plot_code))
                       OR (pst.household_id IS NOT NULL AND hc.household_id = pst.household_id AND COALESCE(btrim(hc.plot_code), '') = '')
                     )
                 )
             ) ent_plots
             ORDER BY (qr_token IS NOT NULL) DESC, plot_code ASC
             LIMIT 6`,
          [DEFAULT_COOP_NAME, entId],
        )
        : hasPlots
          ? db.query(
            `SELECT p.code AS plot_code,
                      p.qr_token,
                      p.zone_code,
                      COALESCE(p.village, v.name, 'Xã Krông Búk') AS village_name,
                      NULLIF(btrim(p.variety), '') AS variety,
                      COALESCE(p.area_ha, 0)::float8 AS area_ha,
                      p.tree_count,
                      NULL::float8 AS max_quota_kg,
                      $1::text AS producer_label
               FROM plots p
               LEFT JOIN households h ON h.id = p.household_id
               LEFT JOIN villages v ON v.id = h.village_id
               WHERE EXISTS (
                 SELECT 1
                 FROM harvest_contributions hc
                 JOIN harvest_lots hl ON hl.id = hc.lot_id
                 WHERE hl.status <> 'revoked'
                   AND hl.enterprise_id = $2
                   AND (
                     upper(btrim(COALESCE(hc.plot_code, ''))) = upper(btrim(p.code))
                     OR (p.household_id IS NOT NULL AND hc.household_id = p.household_id AND COALESCE(btrim(hc.plot_code), '') = '')
                   )
               )
               ORDER BY (p.qr_token IS NOT NULL) DESC, p.code ASC
               LIMIT 6`,
            [DEFAULT_COOP_NAME, entId],
          )
          : hasSignboards
            ? db.query(
              `SELECT pst.plot_code,
                      pst.qr_token,
                      pst.zone_code,
                      COALESCE(pst.village_name, v.name, 'Xã Krông Búk') AS village_name,
                      NULLIF(btrim(pst.variety), '') AS variety,
                      pst.area_ha::float8 AS area_ha,
                      pst.tree_count,
                      NULL::float8 AS max_quota_kg,
                      $1::text AS producer_label
               FROM plot_signboard_tokens pst
               LEFT JOIN households h ON h.id = pst.household_id
               LEFT JOIN villages v ON v.id = h.village_id
               WHERE EXISTS (
                 SELECT 1
                 FROM harvest_contributions hc
                 JOIN harvest_lots hl ON hl.id = hc.lot_id
                 WHERE hl.status <> 'revoked'
                   AND hl.enterprise_id = $2
                   AND (
                     upper(btrim(COALESCE(hc.plot_code, ''))) = upper(btrim(pst.plot_code))
                     OR (pst.household_id IS NOT NULL AND hc.household_id = pst.household_id AND COALESCE(btrim(hc.plot_code), '') = '')
                   )
               )
               ORDER BY (pst.qr_token IS NOT NULL) DESC, pst.plot_code ASC
               LIMIT 6`,
              [DEFAULT_COOP_NAME, entId],
            )
            : Promise.resolve({ rows: [] as Record<string, unknown>[] }),
    ]);

    const entLots = camelRows(lotsRes.rows);
    const entStamps = [...camelRows(boxesRes.rows), ...camelRows(stampsRes.rows)].slice(0, 6);
    const entPlots = camelRows(plotsRes.rows);

    if (entLots.length === 0 && entStamps.length === 0 && entPlots.length === 0) {
      return queryPublicTraceSamples(db);
    }

    return {
      lots: entLots,
      stamps: entStamps,
      plots: entPlots,
      demoAuditPass: null,
    };
  }

  // Nhóm vai trò Quản trị, Ban điều hành, Cán bộ HTX, Thanh tra và Cán bộ Thôn/Xã:
  // Lọc ứng viên trực tiếp qua cùng bộ quy tắc `evaluateAccessAndScope` của hồ sơ A4.
  const [candLotsRes, candBoxesRes, candStampsRes, candPlotsRes, candHhRes] = await Promise.all([
    db.query<{
      sample_type: string;
      code: string;
      qr_token: string | null;
      variety: string | null;
      harvested_on: string | null;
      weight_kg: number | null;
      packhouse_code: string | null;
      producer_label: string;
      market: string | null;
      status: string;
      enterprise_id: number | null;
      coop_code: string | null;
      village_ids: number[];
      village_names: string[];
      zone_codes: string[];
    }>(
      `SELECT 'lot'::text AS sample_type,
              hl.code,
              hl.qr_token,
              NULLIF(btrim(hl.variety), '') AS variety,
              hl.harvested_on,
              (hl.weight_tons * 1000)::float8 AS weight_kg,
              COALESCE(NULLIF(btrim(hl.packhouse_code), ''), NULLIF(btrim(e.packhouse_code), '')) AS packhouse_code,
              COALESCE(NULLIF(btrim(hl.packhouse_name), ''), NULLIF(btrim(e.name), ''), $1) AS producer_label,
              hl.market,
              hl.status,
              hl.enterprise_id,
              hl.coop_code,
              COALESCE(
                ARRAY(
                  SELECT DISTINCT h.village_id::int
                  FROM harvest_contributions hc
                  JOIN households h ON h.id = hc.household_id
                  WHERE hc.lot_id = hl.id AND h.village_id IS NOT NULL
                ),
                '{}'::int[]
              ) AS village_ids,
              COALESCE(
                ARRAY(
                  SELECT DISTINCT v.name
                  FROM harvest_contributions hc
                  JOIN households h ON h.id = hc.household_id
                  JOIN villages v ON v.id = h.village_id
                  WHERE hc.lot_id = hl.id AND v.name IS NOT NULL
                ),
                '{}'::text[]
              ) AS village_names,
              ${hasPlots
        ? `COALESCE(
                      ARRAY(
                        SELECT DISTINCT p.zone_code
                        FROM harvest_contributions hc
                        JOIN plots p ON upper(btrim(p.code)) = upper(btrim(COALESCE(hc.plot_code, '')))
                        WHERE hc.lot_id = hl.id AND p.zone_code IS NOT NULL AND btrim(p.zone_code) <> ''
                      ),
                      '{}'::text[]
                    )`
        : "'{}'::text[]"
      } AS zone_codes
       FROM harvest_lots hl
       LEFT JOIN enterprises e ON e.id = hl.enterprise_id
       ORDER BY (hl.qr_token IS NOT NULL) DESC, hl.harvested_on DESC, hl.id DESC
       LIMIT 24`,
      [DEFAULT_COOP_NAME],
    ),
    db.query<{
      unit_type: string;
      code: string;
      qr_token: string | null;
      weight_kg: number | null;
      grade: string | null;
      issued_at: string | null;
      lot_code: string;
      producer_label: string;
      enterprise_id: number | null;
      coop_code: string | null;
      village_ids: number[];
      village_names: string[];
    }>(
      `SELECT 'box'::text AS unit_type,
              hi.serial_code AS code,
              hi.qr_token,
              hi.weight_kg::float8 AS weight_kg,
              hi.grade,
              COALESCE(hi.printed_at::date::text, hl.packed_on::text, hl.harvested_on::text) AS issued_at,
              hl.code AS lot_code,
              $1::text AS producer_label,
              hl.enterprise_id,
              hl.coop_code,
              COALESCE(
                ARRAY(
                  SELECT DISTINCT h.village_id::int
                  FROM harvest_contributions hc
                  JOIN households h ON h.id = hc.household_id
                  WHERE hc.lot_id = hl.id AND h.village_id IS NOT NULL
                ),
                '{}'::int[]
              ) AS village_ids,
              COALESCE(
                ARRAY(
                  SELECT DISTINCT v.name
                  FROM harvest_contributions hc
                  JOIN households h ON h.id = hc.household_id
                  JOIN villages v ON v.id = h.village_id
                  WHERE hc.lot_id = hl.id AND v.name IS NOT NULL
                ),
                '{}'::text[]
              ) AS village_names
       FROM harvest_items hi
       JOIN harvest_lots hl ON hl.id = hi.lot_id
       WHERE hi.item_type = 'box' AND hi.status <> 'recalled'
       ORDER BY (hi.qr_token IS NOT NULL) DESC, hi.id DESC
       LIMIT 12`,
      [DEFAULT_COOP_NAME],
    ),
    db.query<{
      unit_type: string;
      code: string;
      qr_token: string | null;
      weight_kg: number | null;
      fruit_weight_kg: number | null;
      grade: string | null;
      issued_at: string | null;
      lot_code: string | null;
      producer_label: string;
      village_id: number | null;
      village_name: string | null;
      zone_code: string | null;
    }>(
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
              END AS producer_label,
              h.village_id,
              v.name AS village_name,
              ${hasSignboards ? "pst.zone_code" : "NULL::text"} AS zone_code
       FROM farmer_stamps fs
       JOIN households h ON h.id = fs.household_id
       LEFT JOIN villages v ON v.id = h.village_id
       ${hasSignboards ? "LEFT JOIN plot_signboard_tokens pst ON upper(btrim(pst.plot_code)) = upper(btrim(fs.plot_code))" : ""}
       WHERE fs.status = 'activated'
       ORDER BY (fs.qr_token IS NOT NULL) DESC, fs.activated_at DESC NULLS LAST, fs.id DESC
       LIMIT 12`,
      [DEFAULT_COOP_NAME],
    ),
    hasPlots && hasSignboards
      ? db.query<{
        plot_code: string;
        qr_token: string | null;
        zone_code: string | null;
        village_name: string;
        variety: string | null;
        area_ha: number;
        tree_count: number | null;
        max_quota_kg: number | null;
        producer_label: string;
        village_id: number | null;
      }>(
        `SELECT * FROM (
             SELECT p.code AS plot_code,
                    COALESCE(p.qr_token, pst.qr_token) AS qr_token,
                    COALESCE(p.zone_code, pst.zone_code) AS zone_code,
                    COALESCE(p.village, pst.village_name, v.name, vp.name, 'Xã Krông Búk') AS village_name,
                    NULLIF(btrim(COALESCE(p.variety, pst.variety)), '') AS variety,
                    COALESCE(p.area_ha, pst.area_ha, 0)::float8 AS area_ha,
                    COALESCE(p.tree_count, pst.tree_count) AS tree_count,
                    NULL::float8 AS max_quota_kg,
                    CASE
                      WHEN h.public_trace_consent = true AND h.status = 'qualified' THEN ('Vườn hộ ' || h.name || ' - HTX Cư Né')
                      ELSE $1::text
                    END AS producer_label,
                    COALESCE(h.village_id, vp.id) AS village_id
             FROM plots p
             LEFT JOIN plot_signboard_tokens pst ON upper(btrim(pst.plot_code)) = upper(btrim(p.code))
             LEFT JOIN households h ON h.id = COALESCE(p.household_id, pst.household_id)
             LEFT JOIN villages v ON v.id = h.village_id
             LEFT JOIN villages vp ON h.village_id IS NULL
               AND lower(btrim(vp.name)) = lower(btrim(COALESCE(p.village, pst.village_name, '')))
             UNION ALL
             SELECT pst.plot_code,
                    pst.qr_token,
                    pst.zone_code,
                    COALESCE(pst.village_name, v.name, vp.name, 'Xã Krông Búk') AS village_name,
                    NULLIF(btrim(pst.variety), '') AS variety,
                    COALESCE(pst.area_ha, 0)::float8 AS area_ha,
                    pst.tree_count,
                    NULL::float8 AS max_quota_kg,
                    CASE
                      WHEN h.public_trace_consent = true AND h.status = 'qualified' THEN ('Vườn hộ ' || h.name || ' - HTX Cư Né')
                      ELSE $1::text
                    END AS producer_label,
                    COALESCE(h.village_id, vp.id) AS village_id
             FROM plot_signboard_tokens pst
             LEFT JOIN households h ON h.id = pst.household_id
             LEFT JOIN villages v ON v.id = h.village_id
             LEFT JOIN villages vp ON h.village_id IS NULL
               AND lower(btrim(vp.name)) = lower(btrim(COALESCE(pst.village_name, '')))
             WHERE NOT EXISTS (
               SELECT 1 FROM plots p2 WHERE upper(btrim(p2.code)) = upper(btrim(pst.plot_code))
             )
           ) staff_plots
           ORDER BY (qr_token IS NOT NULL) DESC, plot_code ASC
           LIMIT 36`,
        [DEFAULT_COOP_NAME],
      )
      : hasPlots
        ? db.query<{
          plot_code: string;
          qr_token: string | null;
          zone_code: string | null;
          village_name: string;
          variety: string | null;
          area_ha: number;
          tree_count: number | null;
          max_quota_kg: number | null;
          producer_label: string;
          village_id: number | null;
        }>(
          `SELECT p.code AS plot_code,
                    p.qr_token,
                    p.zone_code,
                    COALESCE(p.village, v.name, vp.name, 'Xã Krông Búk') AS village_name,
                    NULLIF(btrim(p.variety), '') AS variety,
                    COALESCE(p.area_ha, 0)::float8 AS area_ha,
                    p.tree_count,
                    NULL::float8 AS max_quota_kg,
                    CASE
                      WHEN h.public_trace_consent = true AND h.status = 'qualified' THEN ('Vườn hộ ' || h.name || ' - HTX Cư Né')
                      ELSE $1::text
                    END AS producer_label,
                    COALESCE(h.village_id, vp.id) AS village_id
             FROM plots p
             LEFT JOIN households h ON h.id = p.household_id
             LEFT JOIN villages v ON v.id = h.village_id
             LEFT JOIN villages vp ON h.village_id IS NULL
               AND lower(btrim(vp.name)) = lower(btrim(COALESCE(p.village, '')))
             ORDER BY (p.qr_token IS NOT NULL) DESC, p.code ASC
             LIMIT 24`,
          [DEFAULT_COOP_NAME],
        )
        : hasSignboards
          ? db.query<{
            plot_code: string;
            qr_token: string | null;
            zone_code: string | null;
            village_name: string;
            variety: string | null;
            area_ha: number;
            tree_count: number | null;
            max_quota_kg: number | null;
            producer_label: string;
            village_id: number | null;
          }>(
            `SELECT pst.plot_code,
                    pst.qr_token,
                    pst.zone_code,
                    COALESCE(pst.village_name, v.name, vp.name, 'Xã Krông Búk') AS village_name,
                    NULLIF(btrim(pst.variety), '') AS variety,
                    pst.area_ha::float8 AS area_ha,
                    pst.tree_count,
                    NULL::float8 AS max_quota_kg,
                    CASE
                      WHEN h.public_trace_consent = true AND h.status = 'qualified' THEN ('Vườn hộ ' || h.name || ' - HTX Cư Né')
                      ELSE $1::text
                    END AS producer_label,
                    COALESCE(h.village_id, vp.id) AS village_id
             FROM plot_signboard_tokens pst
             LEFT JOIN households h ON h.id = pst.household_id
             LEFT JOIN villages v ON v.id = h.village_id
             LEFT JOIN villages vp ON h.village_id IS NULL
               AND lower(btrim(vp.name)) = lower(btrim(COALESCE(pst.village_name, '')))
             ORDER BY (pst.qr_token IS NOT NULL) DESC, pst.plot_code ASC
             LIMIT 24`,
            [DEFAULT_COOP_NAME],
          )
          : Promise.resolve({ rows: [] as Array<Record<string, unknown>> }),
    user.role === "village_officer"
      ? db.query<{
        household_code: string;
        producer_label: string;
        village_id: number | null;
        village_name: string | null;
      }>(
        `SELECT h.code AS household_code,
                  ('Hộ ' || h.name || ' - HTX Cư Né') AS producer_label,
                  h.village_id,
                  v.name AS village_name
           FROM households h
           LEFT JOIN villages v ON v.id = h.village_id
           WHERE ($1::bigint IS NULL OR h.village_id = $1)
           ORDER BY (h.status = 'qualified') DESC, h.id ASC
           LIMIT 8`,
        [user.villageId !== null && user.villageId !== undefined ? Number(user.villageId) : null],
      )
      : Promise.resolve({
        rows: [] as Array<{
          household_code: string;
          producer_label: string;
          village_id: number | null;
          village_name: string | null;
        }>,
      }),
  ]);

  const scopedLotRows = candLotsRes.rows
    .filter((row) => {
      const adminLocations = new Set<string>();
      for (const vn of row.village_names ?? []) adminLocations.add(resolveAdminLocation(vn, null));
      for (const zc of row.zone_codes ?? []) adminLocations.add(resolveAdminLocation(null, zc));
      if (adminLocations.size === 0) adminLocations.add(CUNE_ADMIN_LOCATION);
      const access = evaluateAccessAndScope(
        { user },
        {
          targetKind: "lot",
          enterpriseId: row.enterprise_id !== null ? Number(row.enterprise_id) : null,
          coopCode: String(row.coop_code || "HTX-CUNE"),
          villageIds: (row.village_ids ?? []).map(Number),
          adminLocations: [...adminLocations],
        },
      );
      return !access.scopeDenied && access.actualTier !== "public";
    })
    .slice(0, 6)
    .map(({ enterprise_id: _e, coop_code: _c, village_ids: _v, village_names: _vn, zone_codes: _z, ...rest }) => {
      void _e;
      void _c;
      void _v;
      void _vn;
      void _z;
      return rest;
    });

  const scopedBoxRows = candBoxesRes.rows
    .filter((row) => {
      const adminLocations = new Set<string>();
      for (const vn of row.village_names ?? []) adminLocations.add(resolveAdminLocation(vn, null));
      if (adminLocations.size === 0) adminLocations.add(CUNE_ADMIN_LOCATION);
      const access = evaluateAccessAndScope(
        { user },
        {
          targetKind: "box",
          enterpriseId: row.enterprise_id !== null ? Number(row.enterprise_id) : null,
          coopCode: String(row.coop_code || "HTX-CUNE"),
          villageIds: (row.village_ids ?? []).map(Number),
          adminLocations: [...adminLocations],
        },
      );
      return !access.scopeDenied && access.actualTier !== "public";
    })
    .slice(0, 4)
    .map(({ enterprise_id: _e, coop_code: _c, village_ids: _v, village_names: _vn, ...rest }) => {
      void _e;
      void _c;
      void _v;
      void _vn;
      return rest;
    });

  const scopedStampRows = candStampsRes.rows
    .filter((row) => {
      const adminLocation = resolveAdminLocation(row.village_name, row.zone_code);
      const access = evaluateAccessAndScope(
        { user },
        {
          targetKind: "farmer_stamp",
          enterpriseId: null,
          coopCode: "HTX-CUNE",
          villageIds: row.village_id !== null ? [Number(row.village_id)] : [],
          adminLocations: [adminLocation],
        },
      );
      return !access.scopeDenied && access.actualTier !== "public";
    })
    .slice(0, 3)
    .map(({ village_id: _vid, village_name: _vn, zone_code: _zc, ...rest }) => {
      void _vid;
      void _vn;
      void _zc;
      return rest;
    });

  const scopedPlotRows = (candPlotsRes.rows as Array<Record<string, unknown>>)
    .filter((row) => {
      const adminLocation = resolveAdminLocation(row.village_name, row.zone_code);
      const vid = row.village_id !== null && row.village_id !== undefined ? Number(row.village_id) : null;
      const access = evaluateAccessAndScope(
        { user },
        {
          targetKind: "plot",
          enterpriseId: null,
          coopCode: "HTX-CUNE",
          villageIds: vid !== null ? [vid] : [],
          adminLocations: [adminLocation],
        },
      );
      return !access.scopeDenied && access.actualTier !== "public";
    })
    .slice(0, 6)
    .map((row) => {
      const { village_id: _vid, ...rest } = row;
      void _vid;
      return rest;
    });

  const scopedHhRows = candHhRes.rows
    .filter((row) => {
      const adminLocation = resolveAdminLocation(row.village_name, null);
      const access = evaluateAccessAndScope(
        { user },
        {
          targetKind: "household",
          enterpriseId: null,
          coopCode: "HTX-CUNE",
          villageIds: row.village_id !== null ? [Number(row.village_id)] : [],
          adminLocations: [adminLocation],
        },
      );
      return !access.scopeDenied && access.actualTier !== "public";
    })
    .slice(0, 3)
    .map(({ village_id: _vid, village_name: _vn, ...rest }) => {
      void _vid;
      void _vn;
      return rest;
    });

  const combinedUnits = [...camelRows(scopedBoxRows), ...camelRows(scopedStampRows)].slice(0, 6);
  if (
    scopedLotRows.length === 0 &&
    combinedUnits.length === 0 &&
    scopedPlotRows.length === 0 &&
    scopedHhRows.length === 0
  ) {
    return queryPublicTraceSamples(db);
  }

  return {
    lots: camelRows(scopedLotRows),
    stamps: combinedUnits,
    plots: camelRows(scopedPlotRows),
    ...(scopedHhRows.length > 0 ? { households: camelRows(scopedHhRows) } : {}),
    demoAuditPass: null,
  };
}
