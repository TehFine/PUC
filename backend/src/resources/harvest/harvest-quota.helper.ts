import type { PoolClient } from "pg";
import type { AuditService } from "../../audit/audit.service";
import type { AuthUser } from "../../auth/auth-user";
import { can, isCoopStaffRole } from "../../auth/permissions";
import {
  isStaffInCuneCoopScope,
  isStaffInParcelScope,
  villageScope,
} from "../../common/crud/village-scope";
import { generateQrToken } from "../../common/crypto/qr-token";
import { badRequest, forbidden, notFound } from "../../common/errors/app.exception";
import { camelRow, camelRows, todayVn } from "../../common/sql/rows";
import type { DatabaseService } from "../../database/database.service";
import { assertPlotOwned, plotsTableExists } from "../../portal/common/portal-context";
import type { GenerateItemsDto, UpsertPlotQuotaDto } from "./harvest.dto";
import {
  assertLotRowInScope,
  resolveLotPrimaryPucCode,
  resolveOfficerVillageName,
} from "./harvest-scope.helper";

/** Lấy danh sách tem truy xuất con (quả/thùng) của một lô kèm token ngẫu nhiên chống giả (kiểm tra phạm vi sở hữu lô). */
export async function getLotItemsHelper(
  db: DatabaseService,
  lotId: number,
  user?: AuthUser,
) {
  const lot = await db.query<{ id: number; code: string; enterprise_id: number | null; coop_code: string }>(
    "SELECT id, code, enterprise_id, coop_code FROM harvest_lots WHERE id = $1",
    [lotId],
  );
  if (lot.rowCount === 0 || !lot.rows[0]) {
    throw notFound(`Không tìm thấy lô hàng với ID ${lotId}`);
  }
  await assertLotRowInScope(db, lot.rows[0], user, `Không tìm thấy lô hàng với ID ${lotId}`);

  const [pucCode, res] = await Promise.all([
    resolveLotPrimaryPucCode(db, lotId),
    db.query(
      `SELECT id, lot_id, item_type, serial_code, qr_token, weight_kg, grade, printed_at, status, created_at
       FROM harvest_items
       WHERE lot_id = $1
       ORDER BY item_type DESC, id ASC`,
      [lotId],
    ),
  ]);
  return camelRows(res.rows).map((row) => ({ ...row, pucCode }));
}

/** Tự động sinh hàng loạt dải tem truy xuất nguồn gốc con (quả hoặc thùng) kèm qr_token ngẫu nhiên */
export async function generateLotItemsHelper(
  db: DatabaseService,
  audit: AuditService,
  label: string,
  lotId: number,
  dto: GenerateItemsDto,
  user: AuthUser,
  ip?: string,
) {
  const prefix = dto.itemType === "fruit" ? "Q" : "T";
  const padLen = dto.itemType === "fruit" ? 4 : 3;
  const pucCode = await resolveLotPrimaryPucCode(db, lotId);

  const createdItems: unknown[] = [];
  const client = await db.pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `SELECT set_config('puc.actor_user_id', $1, true),
              set_config('puc.actor_name', $2, true),
              set_config('puc.actor_role', $3, true)`,
      [String(user.id), user.fullName || "", user.role || ""],
    );
    const lotRes = await client.query<{
      id: number;
      code: string;
      status: string;
      coop_code: string | null;
      enterprise_id: number | null;
    }>(
      "SELECT id, code, status, coop_code, enterprise_id FROM harvest_lots WHERE id = $1 FOR UPDATE",
      [lotId],
    );
    if (lotRes.rowCount === 0 || !lotRes.rows[0]) {
      throw notFound(`Không tìm thấy lô hàng với ID ${lotId}`);
    }
    const lot = lotRes.rows[0];
    await assertLotRowInScope(client, lot, user, `Không tìm thấy lô hàng với ID ${lotId}`);
    if (lot.status === "revoked") {
      throw badRequest("Lô hàng đã bị thu hồi, không thể phát hành thêm tem truy xuất.");
    }

    const maxRes = await client.query<{ serial_code: string }>(
      `SELECT serial_code FROM harvest_items
       WHERE lot_id = $1 AND item_type = $2
       ORDER BY id DESC LIMIT 1`,
      [lotId, dto.itemType],
    );

    let startIdx = 1;
    if (maxRes.rowCount && maxRes.rows[0]) {
      const parts = maxRes.rows[0].serial_code.split(`-${prefix}`);
      if (parts.length > 1) {
        const lastNum = parseInt(parts[1], 10);
        if (!isNaN(lastNum)) startIdx = lastNum + 1;
      }
    }

    const serials: string[] = [];
    const qrTokens: string[] = [];
    const seenTokens = new Set<string>();
    for (let i = 0; i < dto.count; i++) {
      const num = (startIdx + i).toString().padStart(padLen, "0");
      serials.push(`${lot.code}-${prefix}${num}`);
      let tok = generateQrToken(14);
      while (seenTokens.has(tok)) {
        tok = generateQrToken(14);
      }
      seenTokens.add(tok);
      qrTokens.push(tok);
    }
    const weight = dto.weightKg ?? (dto.itemType === "fruit" ? 3.5 : 18.0);
    const grade = dto.grade ?? "A";

    if (serials.length > 0) {
      const insRes = await client.query(
        `INSERT INTO harvest_items (lot_id, item_type, serial_code, qr_token, weight_kg, grade, printed_at, status)
         SELECT $1, $2, u.serial_code, u.qr_token, $3, $4, now(), 'active'
         FROM UNNEST($5::text[], $6::text[]) WITH ORDINALITY AS u(serial_code, qr_token, ord)
         ORDER BY u.ord
         ON CONFLICT (serial_code) DO NOTHING
         RETURNING id, lot_id, item_type, serial_code, qr_token, weight_kg, grade, printed_at, status, created_at`,
        [lotId, dto.itemType, weight, grade, serials, qrTokens],
      );
      for (const row of camelRows(insRes.rows)) {
        createdItems.push({ ...row, pucCode });
      }
    }
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }

  const itemTypeLabel = dto.itemType === "fruit" ? "Tem trái sầu riêng" : "Tem thùng đóng gói";
  await audit.write(
    { ip, user },
    {
      action: "Sinh tem truy xuất",
      object: `${label} #${lotId}`,
      detail: `Số lượng: ${createdItems.length} tem - Loại tem: ${itemTypeLabel}`,
    },
  );

  return createdItems;
}

/** Khóa cứng cân đối hạn ngạch sản lượng đầu vụ (Mass-Balance Quota Lock) chống trộn hàng ngoài vùng. */
export async function assertPlotSeasonQuotaInTx(
  client: PoolClient,
  seasonYear: number,
  resolvedPlotCode: string,
  lotId: number,
  householdId: number,
  weightKg: number,
): Promise<void> {
  if (!resolvedPlotCode) return;
  const quotaRes = await client.query<{ max_quota_kg: number }>(
    `SELECT max_quota_kg::float8 AS max_quota_kg
     FROM plot_season_quotas
     WHERE season_year = $1 AND upper(plot_code) = upper($2)
     ORDER BY id ASC
     LIMIT 1
     FOR UPDATE`,
    [seasonYear, resolvedPlotCode],
  );
  if (!quotaRes.rows[0]) return;
  const maxQuotaKg = Number(quotaRes.rows[0].max_quota_kg);
  const usedRes = await client.query<{ used_kg: number }>(
    `SELECT COALESCE(SUM(hc.weight_kg), 0)::float8 AS used_kg
     FROM harvest_contributions hc
     JOIN harvest_lots hl ON hl.id = hc.lot_id
     WHERE EXTRACT(YEAR FROM hl.harvested_on)::int = $1
       AND hl.status <> 'revoked'
       AND (
         upper(btrim(hc.plot_code)) = upper($2)
         OR (btrim(hc.plot_code) = '' AND hc.household_id = $4)
       )
       AND NOT (hc.lot_id = $3 AND hc.household_id = $4 AND upper(btrim(hc.plot_code)) = upper($2))`,
    [seasonYear, resolvedPlotCode, lotId, householdId],
  );
  const usedOtherLotsKg = Number(usedRes.rows[0]?.used_kg ?? 0);
  if (usedOtherLotsKg + weightKg - maxQuotaKg > 1e-6) {
    const remainingKg = Math.max(0, Number((maxQuotaKg - usedOtherLotsKg).toFixed(1)));
    throw badRequest(
      `Vượt hạn ngạch sản lượng thẩm định đầu vụ của thửa "${resolvedPlotCode}" năm ${seasonYear} ` +
        `(Trần tối đa: ${maxQuotaKg.toLocaleString("vi-VN")} kg, đã xuất các lô khác: ${usedOtherLotsKg.toLocaleString("vi-VN")} kg, ` +
        `còn lại: ${remainingKg.toLocaleString("vi-VN")} kg). Hệ thống khóa tự động chống trộn hàng ngoài vùng!`,
    );
  }
}

/**
 * (4a) Truy vết sự cố hai chiều Lô và Thửa nguồn:
 * - Truyền `plotCode`: biết ngay thửa đất (ví dụ mẫu Cd không đạt) đã đóng góp vào những lô thu hoạch nào.
 * - Truyền `lotCode`: truy ngược từ một lô hàng (hoặc mã thùng/token QR) về toàn bộ các thửa nguồn và hộ nông dân.
 */
export async function traceIncidentHelper(
  db: DatabaseService,
  query: { plotCode?: string; lotCode?: string },
  user: AuthUser,
) {
  const cleanPlot = (query.plotCode || "").trim();
  const cleanLot = (query.lotCode || "").trim();
  if (!cleanPlot && !cleanLot) {
    throw badRequest("Vui lòng nhập mã thửa nguồn (plotCode) hoặc mã lô hàng (lotCode) để truy vết.");
  }
  if ((cleanPlot && cleanPlot.length > 80) || (cleanLot && cleanLot.length > 80)) {
    throw badRequest("Mã tra cứu vượt quá độ dài cho phép.");
  }
  if (user.role !== "enterprise" && !isStaffInCuneCoopScope(user, true)) {
    throw notFound("Không tìm thấy dữ liệu truy vết trong phạm vi quản lý.");
  }

  const hasPlots = await plotsTableExists(db);
  const officerVillageName = await resolveOfficerVillageName(db, user);
  const canReadLabTests = can(user.role, "testing", "read");
  const canSeeDraftLabTests = canReadLabTests && can(user.role, "testing", "update");

  if (cleanPlot) {
    let plotInfo: Record<string, unknown> | null = null;
    let ownerHouseholdId: number | null = null;

    if (hasPlots) {
      const pRes = await db.query(
        `SELECT p.code AS plot_code, p.zone_code, p.variety, p.area_ha::float8 AS area_ha, p.status AS plot_status,
                h.id AS household_id, h.code AS household_code, h.name AS household_name,
                v.id AS village_id, COALESCE(v.name, p.village) AS village_name, h.status AS household_status
         FROM plots p
         LEFT JOIN households h ON h.id = p.household_id
         LEFT JOIN villages v ON v.id = h.village_id
         WHERE upper(p.code) = upper($1)
         LIMIT 1`,
        [cleanPlot],
      );
      if (pRes.rows[0]) {
        if (
          user.role !== "enterprise" &&
          !isStaffInParcelScope(
            user,
            {
              villageId: pRes.rows[0].village_id ? Number(pRes.rows[0].village_id) : null,
              villageName: pRes.rows[0].village_name,
              zoneCode: pRes.rows[0].zone_code,
              plotCode: pRes.rows[0].plot_code,
            },
            officerVillageName,
          )
        ) {
          throw notFound(`Không tìm thấy thửa "${cleanPlot}" trong phạm vi quản lý.`);
        }
        ownerHouseholdId = pRes.rows[0].household_id ? Number(pRes.rows[0].household_id) : null;
        plotInfo = camelRow(pRes.rows[0]);
      }
    }

    if (!plotInfo) {
      const sbRes = await db.query(
        `SELECT pst.plot_code, pst.zone_code, pst.variety, pst.area_ha::float8 AS area_ha,
                'approved'::text AS plot_status,
                h.id AS household_id, h.code AS household_code, h.name AS household_name,
                v.id AS village_id, COALESCE(v.name, pst.village_name) AS village_name, h.status AS household_status
         FROM plot_signboard_tokens pst
         LEFT JOIN households h ON h.id = pst.household_id
         LEFT JOIN villages v ON v.id = h.village_id
         WHERE upper(pst.plot_code) = upper($1)
         LIMIT 1`,
        [cleanPlot],
      );
      if (sbRes.rows[0]) {
        if (
          user.role !== "enterprise" &&
          !isStaffInParcelScope(
            user,
            {
              villageId: sbRes.rows[0].village_id ? Number(sbRes.rows[0].village_id) : null,
              villageName: sbRes.rows[0].village_name,
              zoneCode: sbRes.rows[0].zone_code,
              plotCode: sbRes.rows[0].plot_code,
            },
            officerVillageName,
          )
        ) {
          throw notFound(`Không tìm thấy thửa "${cleanPlot}" trong phạm vi quản lý.`);
        }
        ownerHouseholdId = sbRes.rows[0].household_id ? Number(sbRes.rows[0].household_id) : null;
        plotInfo = camelRow(sbRes.rows[0]);
      }
    }

    let labRows: Record<string, unknown>[] = [];
    if (canReadLabTests) {
      const labParams: unknown[] = [cleanPlot];
      let labScopeSql = canSeeDraftLabTests ? "" : "AND lt.record_status = 'verified'";
      if (user.role !== "enterprise") {
        const vScoped = villageScope("h.village_id")(user, labParams);
        if (vScoped) labScopeSql += ` AND (${vScoped})`;
      }
      if (user.role === "enterprise") {
        labParams.push(user.enterpriseId ?? -1);
        labScopeSql += ` AND EXISTS (
          SELECT 1 FROM harvest_contributions hc
          JOIN harvest_lots hl ON hl.id = hc.lot_id
          WHERE hc.household_id = lt.household_id AND hl.enterprise_id = $${labParams.length}
        )`;
      }
      const labsRes = await db.query(
        `SELECT lt.code, lt.plot_code, lt.sampled_on, lt.cd_mg_kg::float8 AS cd_mg_kg,
                lt.yellow_o_positive, lt.residue_mg_kg::float8 AS residue_mg_kg,
                lt.chlorpyrifos_mg_kg::float8 AS chlorpyrifos_mg_kg, lt.result, lt.lab, lt.record_status,
                h.id AS household_id, h.code AS household_code, h.name AS household_name,
                v.id AS village_id, v.name AS village_name
         FROM lab_tests lt
         JOIN households h ON h.id = lt.household_id
         JOIN villages v ON v.id = h.village_id
         WHERE upper(lt.plot_code) = upper($1) ${labScopeSql}
         ORDER BY lt.sampled_on DESC, lt.id DESC
         LIMIT 10`,
        labParams,
      );
      labRows = labsRes.rows;

      if (!plotInfo && labRows[0]) {
        const firstLab = labRows[0] as {
          village_id: number;
          village_name: string | null;
          plot_code: string;
          household_id: number;
          household_code: string;
          household_name: string;
        };
        if (
          user.role !== "enterprise" &&
          !isStaffInParcelScope(
            user,
            {
              villageId: Number(firstLab.village_id),
              villageName: firstLab.village_name,
              plotCode: firstLab.plot_code,
            },
            officerVillageName,
          )
        ) {
          throw notFound(`Không tìm thấy thửa "${cleanPlot}" trong phạm vi quản lý.`);
        }
        ownerHouseholdId = Number(firstLab.household_id);
        plotInfo = {
          plotCode: firstLab.plot_code,
          zoneCode: null,
          variety: null,
          areaHa: null,
          plotStatus: "approved",
          householdId: firstLab.household_id,
          householdCode: firstLab.household_code,
          householdName: firstLab.household_name,
          villageName: firstLab.village_name,
        };
      }
    }

    const lotParams: unknown[] = [cleanPlot, ownerHouseholdId];
    let lotScopeSql = "";
    if (user.role !== "enterprise") {
      const vScoped = villageScope("h.village_id")(user, lotParams);
      if (vScoped) lotScopeSql += ` AND (${vScoped})`;
    }
    if (user.role === "enterprise") {
      lotParams.push(user.enterpriseId ?? -1);
      lotScopeSql += ` AND hl.enterprise_id = $${lotParams.length}`;
    } else if (isCoopStaffRole(user.role)) {
      lotParams.push((user.coopCode || "HTX-CUNE").trim().toUpperCase());
      lotScopeSql += ` AND upper(COALESCE(hl.coop_code, 'HTX-CUNE')) = $${lotParams.length}`;
    }

    const affectedRes = await db.query(
      `SELECT hl.id AS lot_id, hl.code AS lot_code, hl.qr_token, hl.variety,
              hl.harvested_on, hl.packed_on, hl.exported_on,
              hl.weight_tons::float8 AS weight_tons, hl.market, hl.status,
              COALESCE(hl.packhouse_code, 'VN-DLPH-0089') AS packhouse_code,
              COALESCE(hl.packhouse_name, e.name) AS packhouse_name,
              hc.weight_kg::float8 AS contributed_kg,
              NULLIF(hc.plot_code, '') AS recorded_plot_code,
              h.code AS household_code, h.name AS household_name, v.name AS village_name,
              COALESCE(hi_agg.box_count, 0) AS box_count,
              COALESCE(hi_agg.fruit_stamp_count, 0) AS fruit_stamp_count
       FROM harvest_contributions hc
       JOIN harvest_lots hl ON hl.id = hc.lot_id
       JOIN households h ON h.id = hc.household_id
       JOIN villages v ON v.id = h.village_id
       LEFT JOIN enterprises e ON e.id = hl.enterprise_id
       LEFT JOIN (
         SELECT lot_id,
                count(*) FILTER (WHERE item_type = 'box')::int AS box_count,
                count(*) FILTER (WHERE item_type = 'fruit')::int AS fruit_stamp_count
         FROM harvest_items
         GROUP BY lot_id
       ) hi_agg ON hi_agg.lot_id = hl.id
       WHERE (
         upper(btrim(hc.plot_code)) = upper(btrim($1))
         OR (hc.plot_code = '' AND $2::bigint IS NOT NULL AND hc.household_id = $2)
       ) ${lotScopeSql}
       ORDER BY hl.harvested_on DESC, hl.id DESC`,
      lotParams,
    );

    return {
      direction: "plot_to_lots",
      queryCode: cleanPlot,
      plotInfo,
      labTests: canReadLabTests ? camelRows(labRows) : [],
      affectedLots: camelRows(affectedRes.rows),
    };
  }

  // Chiều ngược: Lô hàng / Thùng / Token QR -> Danh sách thửa nguồn & hộ nông dân
  let targetLotId: number | null = null;
  const itemLookup = await db.query<{ lot_id: number }>(
    `SELECT lot_id FROM harvest_items
     WHERE qr_token = $1 OR upper(serial_code) = upper($1)
     LIMIT 1`,
    [cleanLot],
  );
  if (itemLookup.rows[0]) {
    targetLotId = Number(itemLookup.rows[0].lot_id);
  }

  const lotLookup = await db.query(
    `SELECT hl.id, hl.code, hl.qr_token, hl.variety, hl.harvested_on, hl.packed_on, hl.exported_on,
            hl.weight_tons::float8 AS weight_tons, hl.household_count, hl.market, hl.status, hl.revoked_reason,
            hl.coop_code, hl.enterprise_id,
            COALESCE(hl.packhouse_code, 'VN-DLPH-0089') AS packhouse_code,
            COALESCE(hl.packhouse_name, e.name) AS packhouse_name
     FROM harvest_lots hl
     LEFT JOIN enterprises e ON e.id = hl.enterprise_id
     WHERE ${targetLotId ? "hl.id = $1" : "hl.qr_token = $1 OR upper(hl.code) = upper($1) OR upper(COALESCE(hl.qr_code, '')) = upper($1)"}
     LIMIT 1`,
    [targetLotId ?? cleanLot],
  );

  if (lotLookup.rowCount === 0 || !lotLookup.rows[0]) {
    throw notFound(`Không tìm thấy lô hàng hoặc mã thùng "${cleanLot}".`);
  }
  const lotRow = lotLookup.rows[0];
  await assertLotRowInScope(db, lotRow, user, `Không tìm thấy lô hàng hoặc mã thùng "${cleanLot}".`);
  const resolvedLotId = Number(lotRow.id);

  const srcParams: unknown[] = [resolvedLotId];
  let srcVillageSql = "";
  if (user.role !== "enterprise") {
    const vScoped = villageScope("h.village_id")(user, srcParams);
    if (vScoped) srcVillageSql = `AND (${vScoped})`;
  }
  const srcLabStatusSql = canSeeDraftLabTests ? "" : "AND lt.record_status = 'verified'";
  const srcLabJoinOn = canReadLabTests ? "true" : "false";

  const srcSql = hasPlots
    ? `SELECT hc.id AS contribution_id, hc.household_id,
              COALESCE(NULLIF(hc.plot_code, ''), p_auto.code) AS plot_code,
              COALESCE(p_exact.zone_code, p_auto.zone_code) AS zone_code,
              COALESCE(p_exact.variety, p_auto.variety) AS variety,
              COALESCE(p_exact.area_ha, p_auto.area_ha, h.area_ha)::float8 AS area_ha,
              COALESCE(p_exact.status, p_auto.status, 'approved') AS plot_status,
              hc.weight_kg::float8 AS weight_kg,
              h.code AS household_code, h.name AS household_name, h.phone, h.status AS household_status,
              v.name AS village_name,
              lt_last.code AS latest_lab_code, lt_last.sampled_on AS latest_lab_on,
              lt_last.cd_mg_kg::float8 AS latest_cd_mg_kg, lt_last.yellow_o_positive AS latest_yellow_o,
              lt_last.residue_mg_kg::float8 AS latest_residue_mg_kg, lt_last.result AS latest_lab_result
       FROM harvest_contributions hc
       JOIN households h ON h.id = hc.household_id
       JOIN villages v ON v.id = h.village_id
       LEFT JOIN plots p_exact ON hc.plot_code <> '' AND upper(p_exact.code) = upper(hc.plot_code) AND p_exact.household_id = hc.household_id
       LEFT JOIN LATERAL (
         SELECT code, zone_code, variety, area_ha, status
         FROM plots p2
         WHERE p2.household_id = hc.household_id
         ORDER BY (p2.status = 'approved') DESC, p2.id ASC
         LIMIT 1
       ) p_auto ON hc.plot_code = ''
       LEFT JOIN LATERAL (
         SELECT lt.code, lt.sampled_on, lt.cd_mg_kg, lt.yellow_o_positive, lt.residue_mg_kg, lt.result
         FROM lab_tests lt
         WHERE lt.household_id = hc.household_id
           AND (hc.plot_code = '' OR upper(lt.plot_code) = upper(hc.plot_code))
           ${srcLabStatusSql}
         ORDER BY lt.sampled_on DESC, lt.id DESC
         LIMIT 1
       ) lt_last ON ${srcLabJoinOn}
       WHERE hc.lot_id = $1 ${srcVillageSql}
       ORDER BY hc.weight_kg DESC, hc.id ASC`
    : `SELECT hc.id AS contribution_id, hc.household_id,
              NULLIF(hc.plot_code, '') AS plot_code,
              NULL::text AS zone_code, NULL::text AS variety,
              h.area_ha::float8 AS area_ha, 'approved'::text AS plot_status,
              hc.weight_kg::float8 AS weight_kg,
              h.code AS household_code, h.name AS household_name, h.phone, h.status AS household_status,
              v.name AS village_name,
              lt_last.code AS latest_lab_code, lt_last.sampled_on AS latest_lab_on,
              lt_last.cd_mg_kg::float8 AS latest_cd_mg_kg, lt_last.yellow_o_positive AS latest_yellow_o,
              lt_last.residue_mg_kg::float8 AS latest_residue_mg_kg, lt_last.result AS latest_lab_result
       FROM harvest_contributions hc
       JOIN households h ON h.id = hc.household_id
       JOIN villages v ON v.id = h.village_id
       LEFT JOIN LATERAL (
         SELECT lt.code, lt.sampled_on, lt.cd_mg_kg, lt.yellow_o_positive, lt.residue_mg_kg, lt.result
         FROM lab_tests lt
         WHERE lt.household_id = hc.household_id
           AND (hc.plot_code = '' OR upper(lt.plot_code) = upper(hc.plot_code))
           ${srcLabStatusSql}
         ORDER BY lt.sampled_on DESC, lt.id DESC
         LIMIT 1
       ) lt_last ON ${srcLabJoinOn}
       WHERE hc.lot_id = $1 ${srcVillageSql}
       ORDER BY hc.weight_kg DESC, hc.id ASC`;

  const sourcesRes = await db.query(srcSql, srcParams);

  const sourceParcels = camelRows(sourcesRes.rows);
  return {
    direction: "lot_to_plots",
    queryCode: cleanLot,
    lotInfo: camelRow(lotRow),
    sourceParcels,
    sourceContributions: sourceParcels,
  };
}

/** Danh sách hạn ngạch sản lượng đầu vụ từng thửa và mức sử dụng thực tế (Mass-Balance). */
export async function listPlotQuotasHelper(
  db: DatabaseService,
  params: { seasonYear?: number; q?: string },
  user: AuthUser,
) {
  const seasonYear =
    params.seasonYear && Number.isFinite(params.seasonYear) ? Number(params.seasonYear) : new Date().getFullYear();
  if (!isStaffInCuneCoopScope(user, true)) {
    return {
      seasonYear,
      summary: {
        plotCount: 0,
        totalMaxQuotaKg: 0,
        totalUsedKg: 0,
        totalRemainingKg: 0,
        utilizationPct: 0,
      },
      data: [],
    };
  }

  const values: unknown[] = [seasonYear];
  const extraWhere: string[] = [];
  if (user.role === "village_officer" && user.villageId !== null && user.villageId !== undefined) {
    values.push(Number(user.villageId));
    extraWhere.push(`AND h.village_id = $${values.length}`);
  }
  if (params.q && params.q.trim()) {
    values.push(`%${params.q.trim().slice(0, 100).replace(/[\\%_]/g, "\\$&")}%`);
    const ref = `$${values.length}`;
    extraWhere.push(`AND (psq.plot_code ILIKE ${ref} OR psq.zone_code ILIKE ${ref} OR h.name ILIKE ${ref} OR h.code ILIKE ${ref})`);
  }

  const { rows } = await db.query<{
    id: number;
    season_year: number;
    household_id: number;
    household_code: string;
    household_name: string;
    village_id: number | null;
    village_name: string | null;
    plot_code: string;
    zone_code: string | null;
    area_ha: number;
    tree_count: number;
    max_quota_kg: number;
    used_kg: number;
    remaining_kg: number;
    utilization_pct: number;
    assessed_by: string | null;
    assessed_on: string | null;
    note: string | null;
    plot_qr_token: string | null;
  }>(
    `SELECT psq.id,
            psq.season_year,
            psq.household_id,
            h.code AS household_code,
            h.name AS household_name,
            h.village_id,
            v.name AS village_name,
            psq.plot_code,
            psq.zone_code,
            psq.area_ha::float8 AS area_ha,
            psq.tree_count,
            psq.max_quota_kg::float8 AS max_quota_kg,
            COALESCE(used.used_kg, 0)::float8 AS used_kg,
            GREATEST(0, psq.max_quota_kg - COALESCE(used.used_kg, 0))::float8 AS remaining_kg,
            CASE
              WHEN psq.max_quota_kg > 0
                THEN ROUND(((COALESCE(used.used_kg, 0) / psq.max_quota_kg) * 100)::numeric, 1)::float8
              ELSE 0
            END AS utilization_pct,
            psq.assessed_by,
            psq.assessed_on::text AS assessed_on,
            psq.note,
            pst.qr_token AS plot_qr_token
     FROM plot_season_quotas psq
     JOIN households h ON h.id = psq.household_id
     LEFT JOIN villages v ON v.id = h.village_id
     LEFT JOIN plot_signboard_tokens pst
       ON upper(pst.plot_code) = upper(psq.plot_code)
      AND (pst.household_id IS NULL OR pst.household_id = psq.household_id)
     LEFT JOIN (
       SELECT upper(COALESCE(NULLIF(btrim(hc.plot_code), ''), psq_fb.plot_code)) AS plot_upper,
              SUM(hc.weight_kg) AS used_kg
       FROM harvest_contributions hc
       JOIN harvest_lots hl ON hl.id = hc.lot_id
       LEFT JOIN LATERAL (
         SELECT plot_code
         FROM plot_season_quotas q2
         WHERE q2.season_year = $1 AND q2.household_id = hc.household_id
         ORDER BY q2.id ASC
         LIMIT 1
       ) psq_fb ON btrim(hc.plot_code) = ''
       WHERE EXTRACT(YEAR FROM hl.harvested_on)::int = $1
         AND hl.status <> 'revoked'
         AND COALESCE(NULLIF(btrim(hc.plot_code), ''), psq_fb.plot_code) IS NOT NULL
       GROUP BY upper(COALESCE(NULLIF(btrim(hc.plot_code), ''), psq_fb.plot_code))
     ) used ON used.plot_upper = upper(psq.plot_code)
     WHERE psq.season_year = $1
     ${extraWhere.join("\n       ")}
     ORDER BY psq.zone_code ASC, psq.plot_code ASC`,
    values,
  );

  const officerVillageName = await resolveOfficerVillageName(db, user);
  const scopedRows = rows.filter((r) =>
    isStaffInParcelScope(
      user,
      {
        villageId: r.village_id,
        villageName: r.village_name,
        zoneCode: r.zone_code,
        plotCode: r.plot_code,
      },
      officerVillageName,
    ),
  );

  const mapped = camelRows<{
    maxQuotaKg: number;
    usedKg: number;
    remainingKg: number;
  }>(scopedRows);
  const totalMaxQuotaKg = Number(mapped.reduce((s, r) => s + Number(r.maxQuotaKg || 0), 0).toFixed(2));
  const totalUsedKg = Number(mapped.reduce((s, r) => s + Number(r.usedKg || 0), 0).toFixed(2));
  const totalRemainingKg = Number(
    mapped.reduce((acc, r) => acc + Math.max(0, Number(r.remainingKg || 0)), 0).toFixed(2),
  );

  return {
    seasonYear,
    summary: {
      plotCount: mapped.length,
      totalMaxQuotaKg,
      totalUsedKg,
      totalRemainingKg,
      utilizationPct: totalMaxQuotaKg > 0 ? Number(((totalUsedKg / totalMaxQuotaKg) * 100).toFixed(1)) : 0,
    },
    data: mapped,
  };
}

/** Cập nhật hoặc thêm mới hạn ngạch sản lượng thẩm định đầu vụ cho một thửa đất. */
export async function upsertPlotQuotaHelper(
  db: DatabaseService,
  audit: AuditService,
  dto: UpsertPlotQuotaDto,
  user: AuthUser,
  ip?: string,
) {
  if (!isStaffInCuneCoopScope(user, true)) {
    throw forbidden("Bạn không có quyền thẩm định hạn ngạch sản lượng ngoài phạm vi đơn vị.");
  }
  const hhRes = await db.query<{
    id: number;
    name: string;
    village_id: number;
    village_name: string | null;
  }>(
    `SELECT h.id, h.name, h.village_id, v.name AS village_name
     FROM households h
     LEFT JOIN villages v ON v.id = h.village_id
     WHERE h.id = $1`,
    [dto.householdId],
  );
  if (!hhRes.rows[0]) throw badRequest("Hộ nông dân không tồn tại.");

  const ownedPlot = await assertPlotOwned(db, dto.householdId, dto.plotCode);
  const cleanPlotCode = (ownedPlot || dto.plotCode).trim().toUpperCase();
  const zoneCode = dto.zoneCode && dto.zoneCode.trim() ? dto.zoneCode.trim().toUpperCase() : "VN-DLOR-0086";

  const officerVillageName = await resolveOfficerVillageName(db, user);
  if (
    !isStaffInParcelScope(
      user,
      {
        villageId: hhRes.rows[0].village_id,
        villageName: hhRes.rows[0].village_name,
        zoneCode,
        plotCode: cleanPlotCode,
      },
      officerVillageName,
    )
  ) {
    throw forbidden("Thửa đất không thuộc địa bàn quản lý của bạn.");
  }

  const [conflictQuota, conflictSignboard] = await Promise.all([
    db.query(
      "SELECT 1 FROM plot_season_quotas WHERE upper(plot_code) = upper($1) AND household_id <> $2 LIMIT 1",
      [cleanPlotCode, dto.householdId],
    ),
    db.query(
      "SELECT 1 FROM plot_signboard_tokens WHERE upper(plot_code) = upper($1) AND household_id IS NOT NULL AND household_id <> $2 LIMIT 1",
      [cleanPlotCode, dto.householdId],
    ),
  ]);
  if (conflictQuota.rowCount || conflictSignboard.rowCount) {
    throw badRequest(
      `Mã thửa "${cleanPlotCode}" đã gắn với hộ nông dân khác, không thể ghi đè hạn ngạch hoặc bảng định danh.`,
    );
  }

  const assessedBy =
    dto.assessedBy && dto.assessedBy.trim() ? dto.assessedBy.trim() : `Tổ Giám sát Kỹ thuật UBND Xã (${user.fullName})`;
  const assessedOn = dto.assessedOn && dto.assessedOn.trim() ? dto.assessedOn.trim() : todayVn();

  const { rows } = await db.withActorTransaction(user, (client) =>
    client.query(
      `INSERT INTO plot_season_quotas
         (season_year, household_id, plot_code, zone_code, area_ha, tree_count, max_quota_kg, assessed_by, assessed_on, note)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::date, $10)
       ON CONFLICT (season_year, plot_code) DO UPDATE
         SET zone_code = EXCLUDED.zone_code,
             area_ha = EXCLUDED.area_ha,
             tree_count = EXCLUDED.tree_count,
             max_quota_kg = EXCLUDED.max_quota_kg,
             assessed_by = EXCLUDED.assessed_by,
             assessed_on = EXCLUDED.assessed_on,
             note = EXCLUDED.note,
             updated_at = now()
         WHERE plot_season_quotas.household_id = EXCLUDED.household_id
       RETURNING id, season_year, household_id, plot_code, zone_code, area_ha::float8 AS area_ha,
                 tree_count, max_quota_kg::float8 AS max_quota_kg, assessed_by, assessed_on::text AS assessed_on, note`,
      [
        dto.seasonYear,
        dto.householdId,
        cleanPlotCode,
        zoneCode,
        dto.areaHa,
        dto.treeCount,
        dto.maxQuotaKg,
        assessedBy,
        assessedOn,
        dto.note ?? null,
      ],
    ),
  );
  if (!rows[0]) {
    throw badRequest(
      `Mã thửa "${cleanPlotCode}" đã gắn với hộ nông dân khác, không thể ghi đè hạn ngạch.`,
    );
  }

  // Đảm bảo thửa này cũng có token QR định danh bảng đầu vườn trong `plot_signboard_tokens`
  await db.query(
    `INSERT INTO plot_signboard_tokens (plot_code, household_id, zone_code, area_ha, tree_count)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (plot_code) DO UPDATE
       SET household_id = EXCLUDED.household_id,
           zone_code = EXCLUDED.zone_code,
           area_ha = EXCLUDED.area_ha,
           tree_count = EXCLUDED.tree_count
       WHERE plot_signboard_tokens.household_id IS NULL
          OR plot_signboard_tokens.household_id = EXCLUDED.household_id`,
    [cleanPlotCode, dto.householdId, zoneCode, dto.areaHa, dto.treeCount],
  );

  await audit.write(
    { ip, user },
    {
      action: "Thẩm định hạn ngạch sản lượng thửa",
      object: `Thửa ${cleanPlotCode}`,
      detail: `Nông hộ: ${hhRes.rows[0].name} - Mùa vụ: ${dto.seasonYear} - Trần sản lượng: ${dto.maxQuotaKg} kg - Diện tích: ${dto.areaHa} ha - Số cây: ${dto.treeCount} cây`,
    },
  );

  return camelRow(rows[0]);
}

/** Danh sách Bảng QR Định Danh Thửa Đất phục vụ in bảng gắn đầu vườn cho xã / HTX. */
export async function listPlotSignboardsHelper(
  db: DatabaseService,
  params: { q?: string },
  user: AuthUser,
) {
  if (!isStaffInCuneCoopScope(user, true)) {
    return { data: [] };
  }
  const values: unknown[] = [];
  const conditions: string[] = [];
  if (user.role === "village_officer" && user.villageId !== null && user.villageId !== undefined) {
    values.push(Number(user.villageId));
    conditions.push(`h.village_id = $${values.length}`);
  }
  if (params.q && params.q.trim()) {
    values.push(`%${params.q.trim().slice(0, 100).replace(/[\\%_]/g, "\\$&")}%`);
    const ref = `$${values.length}`;
    conditions.push(`(pst.plot_code ILIKE ${ref} OR pst.zone_code ILIKE ${ref} OR COALESCE(h.name, '') ILIKE ${ref})`);
  }
  const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
  const { rows } = await db.query<{
    plot_code: string;
    qr_token: string;
    household_id: number | null;
    household_code: string | null;
    household_name: string;
    village_id: number | null;
    village_name: string;
    zone_code: string | null;
    variety: string | null;
    planted_year: number | null;
    area_ha: number | null;
    tree_count: number | null;
    max_quota_kg: number | null;
    center_lat: number | null;
    center_lng: number | null;
    geometry_json: string | null;
  }>(
    `SELECT pst.plot_code,
            pst.qr_token,
            pst.household_id,
            h.code AS household_code,
            COALESCE(h.name, 'Hộ thành viên HTX Cư Né') AS household_name,
            h.village_id,
            COALESCE(pst.village_name, v.name, 'Xã Krông Búk') AS village_name,
            pst.zone_code,
            pst.variety,
            pst.planted_year,
            pst.area_ha::float8 AS area_ha,
            COALESCE(psq.tree_count, pst.tree_count) AS tree_count,
            psq.max_quota_kg::float8 AS max_quota_kg,
            pst.center_lat::float8 AS center_lat,
            pst.center_lng::float8 AS center_lng,
            pst.geometry_json
     FROM plot_signboard_tokens pst
     LEFT JOIN households h ON h.id = pst.household_id
     LEFT JOIN villages v ON v.id = h.village_id
     LEFT JOIN plot_season_quotas psq
       ON psq.season_year = EXTRACT(YEAR FROM now())::int
      AND upper(psq.plot_code) = upper(pst.plot_code)
      AND (pst.household_id IS NULL OR psq.household_id = pst.household_id)
     ${whereSql}
     ORDER BY pst.zone_code ASC, pst.plot_code ASC`,
    values,
  );

  const officerVillageName = await resolveOfficerVillageName(db, user);
  const scoped = rows.filter((r) =>
    isStaffInParcelScope(
      user,
      {
        villageId: r.village_id,
        villageName: r.village_name,
        zoneCode: r.zone_code,
        plotCode: r.plot_code,
      },
      officerVillageName,
    ),
  );
  return { data: camelRows(scoped) };
}
