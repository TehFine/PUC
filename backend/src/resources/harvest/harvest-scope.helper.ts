import type { AuditService } from "../../audit/audit.service";
import type { AuthUser } from "../../auth/auth-user";
import { isCoopStaffRole, isManagementRole } from "../../auth/permissions";
import {
  CUNE_ADMIN_LOCATION,
  EAKHAL_ADMIN_LOCATION,
  EAKHAL_VILLAGE_SQL_REGEX,
  isStaffInCuneCoopScope,
  matchesJurisdiction,
  resolveParcelAdminLocation,
  villageScope,
} from "../../common/crud/village-scope";
import { generateQrToken } from "../../common/crypto/qr-token";
import { badRequest, forbidden, notFound } from "../../common/errors/app.exception";
import { camelRow, camelRows } from "../../common/sql/rows";
import type { DatabaseService } from "../../database/database.service";
import { plotsTableExists } from "../../portal/common/portal-context";
import type {
  CreateFieldAuditPassDto,
  UpdateEndorsementConfigDto,
  UpdateGrowingZoneStatusDto,
} from "./harvest.dto";

export type SqlQueryable = { query: typeof DatabaseService.prototype.query };

export function addDaysIso(isoDate: string, days: number): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate);
  if (!m) return isoDate;
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + days));
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}

export function formatVnDate(isoDate: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate);
  if (!m) return isoDate;
  return `${m[3]}/${m[2]}/${m[1]}`;
}

export function resolveMilestoneOffsetDays(stage: string | null, variety: string | null): number {
  const v = (variety || "").toLowerCase();
  const isRi6 = v.includes("ri6") || v.includes("ri 6");
  const isMusang = v.includes("musang");

  if (stage === "bagging") return isRi6 ? 45 : isMusang ? 50 : 55;
  if (stage === "thinning") return isRi6 ? 75 : isMusang ? 80 : 90;
  if (stage === "pollination") return isRi6 ? 100 : isMusang ? 105 : 120;
  if (stage === "flowering") return isRi6 ? 130 : isMusang ? 135 : 150;
  return 30;
}

export function buildHarvestContributionScope(
  hcAlias: string,
  hhAlias: string,
  vAlias: string,
  user: AuthUser,
  params: unknown[],
): string | null {
  if (!isStaffInCuneCoopScope(user, true)) {
    return "1 = 0";
  }
  let inCune = true;
  let inEaKhal = true;
  if (user.role === "inspector") {
    const region = (user.assignedRegion || "Tỉnh Đắk Lắk").trim();
    inCune = inCune && matchesJurisdiction(region, [CUNE_ADMIN_LOCATION]);
    inEaKhal = inEaKhal && matchesJurisdiction(region, [EAKHAL_ADMIN_LOCATION]);
  }
  const commune = user.assignedCommune?.trim() || "";
  if (commune) {
    inCune = inCune && matchesJurisdiction(commune, [CUNE_ADMIN_LOCATION]);
    inEaKhal = inEaKhal && matchesJurisdiction(commune, [EAKHAL_ADMIN_LOCATION]);
  }
  if (!inCune && !inEaKhal) {
    return "1 = 0";
  }

  const hasSpecificVillage =
    user.role === "village_officer" && user.villageId !== null && user.villageId !== undefined;
  if (hasSpecificVillage) {
    const vClause = villageScope(`${hhAlias}.village_id`)(user, params);
    if (!vClause) return null;
    if (vClause === "1 = 0") return "1 = 0";
    if (inCune && !inEaKhal) {
      return `(${vClause} AND COALESCE(${hcAlias}.plot_code, '') !~* '^66-PUC-SR0001-')`;
    }
    return vClause;
  }

  if (inEaKhal && !inCune) {
    return `(${vAlias}.name ~* '${EAKHAL_VILLAGE_SQL_REGEX}' OR ${hcAlias}.plot_code ~* '^66-PUC-SR0001-')`;
  }

  if (inCune && !inEaKhal) {
    const vClause = villageScope(`${hhAlias}.village_id`)(user, params);
    if (vClause === "1 = 0") return "1 = 0";
    return `(${vClause ?? "true"} AND COALESCE(${hcAlias}.plot_code, '') !~* '^66-PUC-SR0001-')`;
  }

  return null;
}

export function buildHarvestLotScope(
  alias: string,
  user: AuthUser,
  params: unknown[],
  options?: { excludeRevoked?: boolean },
): string | null {
  const excludeRevoked = Boolean(options?.excludeRevoked);
  if (user.role === "enterprise") {
    if (!user.enterpriseId) return "1 = 0";
    params.push(user.enterpriseId);
    const entConds = [`${alias}.enterprise_id = $${params.length}`];
    if (excludeRevoked) entConds.push(`${alias}.status <> 'revoked'`);
    return entConds.join(" AND ");
  }

  if (!isStaffInCuneCoopScope(user, true)) {
    return "1 = 0";
  }

  let inCune = true;
  let inEaKhal = true;
  if (user.role === "inspector") {
    const region = (user.assignedRegion || "Tỉnh Đắk Lắk").trim();
    inCune = inCune && matchesJurisdiction(region, [CUNE_ADMIN_LOCATION]);
    inEaKhal = inEaKhal && matchesJurisdiction(region, [EAKHAL_ADMIN_LOCATION]);
  }
  const commune = user.assignedCommune?.trim() || "";
  if (commune) {
    inCune = inCune && matchesJurisdiction(commune, [CUNE_ADMIN_LOCATION]);
    inEaKhal = inEaKhal && matchesJurisdiction(commune, [EAKHAL_ADMIN_LOCATION]);
  }
  if (!inCune && !inEaKhal) {
    return "1 = 0";
  }

  const conds: string[] = [];
  if (isCoopStaffRole(user.role)) {
    params.push((user.coopCode || "HTX-CUNE").trim().toUpperCase());
    conds.push(`upper(COALESCE(${alias}.coop_code, 'HTX-CUNE')) = $${params.length}`);
  } else {
    conds.push(`upper(COALESCE(${alias}.coop_code, 'HTX-CUNE')) = 'HTX-CUNE'`);
  }
  if (excludeRevoked) {
    conds.push(`${alias}.status <> 'revoked'`);
  }

  const hasSpecificVillage =
    user.role === "village_officer" && user.villageId !== null && user.villageId !== undefined;

  if (hasSpecificVillage) {
    const vClause = villageScope("h_sc.village_id")(user, params);
    if (vClause === "1 = 0") return "1 = 0";
    if (vClause) {
      const extraKrongBuk =
        inCune && !inEaKhal ? " AND COALESCE(hc_sc.plot_code, '') !~* '^66-PUC-SR0001-'" : "";
      conds.push(
        `EXISTS (
          SELECT 1 FROM harvest_contributions hc_sc
          JOIN households h_sc ON h_sc.id = hc_sc.household_id
          WHERE hc_sc.lot_id = ${alias}.id AND ${vClause}${extraKrongBuk}
        )`,
      );
    }
  } else if (inEaKhal && !inCune) {
    conds.push(
      `EXISTS (
        SELECT 1 FROM harvest_contributions hc_sc
        LEFT JOIN households h_sc ON h_sc.id = hc_sc.household_id
        LEFT JOIN villages v_sc ON v_sc.id = h_sc.village_id
        WHERE hc_sc.lot_id = ${alias}.id
          AND (v_sc.name ~* '${EAKHAL_VILLAGE_SQL_REGEX}' OR hc_sc.plot_code ~* '^66-PUC-SR0001-')
      )`,
    );
  } else if (inCune && !inEaKhal) {
    const vClause = villageScope("h_sc.village_id")(user, params);
    if (vClause === "1 = 0") return "1 = 0";
    conds.push(
      `(
        NOT EXISTS (SELECT 1 FROM harvest_contributions hc0 WHERE hc0.lot_id = ${alias}.id)
        OR EXISTS (
          SELECT 1 FROM harvest_contributions hc_sc
          LEFT JOIN households h_sc ON h_sc.id = hc_sc.household_id
          WHERE hc_sc.lot_id = ${alias}.id
            AND (${vClause ?? "true"})
            AND COALESCE(hc_sc.plot_code, '') !~* '^66-PUC-SR0001-'
        )
      )`,
    );
  }

  return conds.length > 0 ? conds.join(" AND ") : null;
}

export async function resolveOfficerVillageName(
  db: DatabaseService,
  user?: AuthUser,
): Promise<string | null> {
  if (!user || user.role !== "village_officer" || user.villageId === null || user.villageId === undefined) {
    return null;
  }
  const { rows } = await db.query<{ name: string }>("SELECT name FROM villages WHERE id = $1", [user.villageId]);
  return rows[0]?.name ?? null;
}

export async function assertLotRowInScope(
  queryable: SqlQueryable,
  row: { id?: number; coop_code?: string | null; enterprise_id?: number | null },
  user?: AuthUser,
  notFoundMsg = "Không tìm thấy lô hàng.",
): Promise<void> {
  if (!user) return;
  if (user.role === "enterprise") {
    if (!user.enterpriseId || Number(row.enterprise_id) !== Number(user.enterpriseId)) {
      throw notFound(notFoundMsg);
    }
    return;
  }
  if (user.role === "inspector") {
    const region = (user.assignedRegion || "Tỉnh Đắk Lắk").trim();
    const allowedLocs = [CUNE_ADMIN_LOCATION, EAKHAL_ADMIN_LOCATION];
    if (!matchesJurisdiction(region, allowedLocs)) {
      throw notFound(notFoundMsg);
    }
    if (user.assignedCommune && !matchesJurisdiction(user.assignedCommune, allowedLocs)) {
      throw notFound(notFoundMsg);
    }
    return;
  }
  if (user.role === "village_officer") {
    const hasVillage = user.villageId !== null && user.villageId !== undefined;
    const hasCommune = Boolean(user.assignedCommune && user.assignedCommune.trim());
    if (!hasVillage && !hasCommune) {
      throw notFound(notFoundMsg);
    }
    if (hasCommune && !matchesJurisdiction(user.assignedCommune!, [CUNE_ADMIN_LOCATION, EAKHAL_ADMIN_LOCATION])) {
      throw notFound(notFoundMsg);
    }
    if (hasVillage) {
      if (!row.id) {
        throw notFound(notFoundMsg);
      }
      const contribCheck = await queryable.query(
        `SELECT 1
         FROM harvest_contributions hc
         JOIN households h ON h.id = hc.household_id
         WHERE hc.lot_id = $1 AND h.village_id = $2
         LIMIT 1`,
        [row.id, Number(user.villageId)],
      );
      if ((contribCheck.rowCount ?? 0) === 0) {
        throw notFound(notFoundMsg);
      }
    }
    return;
  }
  if (isCoopStaffRole(user.role)) {
    if (user.assignedCommune && !matchesJurisdiction(user.assignedCommune, [CUNE_ADMIN_LOCATION, EAKHAL_ADMIN_LOCATION])) {
      throw notFound(notFoundMsg);
    }
    const userCoop = (user.coopCode || "HTX-CUNE").trim().toUpperCase();
    const lotCoop = (row.coop_code || "HTX-CUNE").trim().toUpperCase();
    if (userCoop !== lotCoop) {
      throw notFound(notFoundMsg);
    }
  }
}

export async function resolveLotPrimaryPucCode(db: DatabaseService, lotId: number): Promise<string> {
  if (!(await plotsTableExists(db))) return "VN-DLOR-0086";
  const res = await db.query<{ zone_code: string | null }>(
    `SELECT p.zone_code
     FROM harvest_contributions hc
     JOIN plots p
       ON (hc.plot_code <> '' AND upper(p.code) = upper(hc.plot_code))
       OR (hc.plot_code = '' AND p.household_id = hc.household_id)
     WHERE hc.lot_id = $1 AND p.zone_code IS NOT NULL AND btrim(p.zone_code) <> ''
     ORDER BY (p.status = 'approved') DESC, hc.weight_kg DESC, p.id ASC
     LIMIT 1`,
    [lotId],
  );
  return res.rows[0]?.zone_code?.trim() || "VN-DLOR-0086";
}

export async function listGrowingZonesHelper(db: DatabaseService, user?: AuthUser) {
  if (user && user.role !== "enterprise" && !isStaffInCuneCoopScope(user, true)) {
    return { data: [] };
  }
  const { rows } = await db.query<{
    code: string;
    name: string;
    commune: string;
    district: string;
    province: string;
    status: string;
    status_note: string | null;
    valid_until: string | null;
    gacc_code: string | null;
    mard_approved_on: string | null;
    gacc_approved_on: string | null;
    updated_at: string;
  }>(
    `SELECT code, name, commune, district, province, status, status_note, valid_until,
            gacc_code, mard_approved_on, gacc_approved_on, updated_at
     FROM growing_zones
     ORDER BY code ASC`,
  );
  const filtered = rows.filter((r) => {
    if (!user || user.role === "enterprise") return true;
    const loc = `${r.commune || ""}, ${r.district || ""}, ${r.province || ""}`;
    if (user.role === "inspector") {
      const region = (user.assignedRegion || "Tỉnh Đắk Lắk").trim();
      if (!matchesJurisdiction(region, [loc])) return false;
    }
    if (user.assignedCommune && user.assignedCommune.trim()) {
      if (!matchesJurisdiction(user.assignedCommune, [loc])) return false;
    }
    return true;
  });
  return { data: camelRows(filtered) };
}

export async function updateGrowingZoneStatusHelper(
  db: DatabaseService,
  audit: AuditService,
  code: string,
  dto: UpdateGrowingZoneStatusDto,
  user: AuthUser,
  ip?: string,
) {
  const cleanCode = code.trim();
  if (!cleanCode || cleanCode.length > 60) throw badRequest("Mã số vùng trồng không hợp lệ.");
  if (!isStaffInCuneCoopScope(user, true)) {
    throw forbidden("Bạn không có quyền cập nhật trạng thái mã số vùng trồng ngoài phạm vi đơn vị.");
  }

  const existingZone = await db.query<{
    commune: string;
    district: string;
    province: string;
    gacc_code: string | null;
    mard_approved_on: string | null;
    gacc_approved_on: string | null;
    valid_until: string | null;
  }>(
    `SELECT commune, district, province, gacc_code,
            mard_approved_on::text AS mard_approved_on,
            gacc_approved_on::text AS gacc_approved_on,
            valid_until::text AS valid_until
     FROM growing_zones
     WHERE upper(code) = upper($1)
     LIMIT 1`,
    [cleanCode],
  );
  const curZone = existingZone.rows[0];
  const zoneLoc = curZone
    ? `${curZone.commune}, ${curZone.district}, ${curZone.province}`
    : resolveParcelAdminLocation(null, cleanCode);
  if (user.role === "inspector" && !matchesJurisdiction((user.assignedRegion || "Tỉnh Đắk Lắk").trim(), [zoneLoc])) {
    throw forbidden("Mã số vùng trồng không thuộc địa bàn quản lý của bạn.");
  }
  if (user.assignedCommune && user.assignedCommune.trim() && !matchesJurisdiction(user.assignedCommune, [zoneLoc])) {
    throw forbidden("Mã số vùng trồng không thuộc xã quản lý của bạn.");
  }

  const nextGaccCode =
    dto.gaccCode !== undefined
      ? dto.gaccCode && dto.gaccCode.trim()
        ? dto.gaccCode.trim()
        : null
      : (curZone?.gacc_code ?? null);
  const nextMardApprovedOn =
    dto.mardApprovedOn !== undefined ? (dto.mardApprovedOn || null) : (curZone?.mard_approved_on?.slice(0, 10) ?? null);
  const nextGaccApprovedOn =
    dto.gaccApprovedOn !== undefined ? (dto.gaccApprovedOn || null) : (curZone?.gacc_approved_on?.slice(0, 10) ?? null);
  const nextValidUntil =
    dto.validUntil !== undefined ? (dto.validUntil || null) : (curZone?.valid_until?.slice(0, 10) ?? "2027-12-31");

  const updated = await db.query(
    `INSERT INTO growing_zones (code, name, status, status_note, gacc_code, mard_approved_on, gacc_approved_on, valid_until)
     VALUES ($1, 'Vùng trồng sầu riêng liên kết HTX Nông nghiệp Cư Né', $2, $3, $4, $5::date, $6::date, $7::date)
     ON CONFLICT (code) DO UPDATE
     SET status = EXCLUDED.status,
         status_note = EXCLUDED.status_note,
         gacc_code = EXCLUDED.gacc_code,
         mard_approved_on = EXCLUDED.mard_approved_on,
         gacc_approved_on = EXCLUDED.gacc_approved_on,
         valid_until = EXCLUDED.valid_until,
         updated_at = now()
     RETURNING code, name, commune, district, province, status, status_note, valid_until,
               gacc_code, mard_approved_on, gacc_approved_on, updated_at`,
    [cleanCode, dto.status, dto.statusNote ?? null, nextGaccCode, nextMardApprovedOn, nextGaccApprovedOn, nextValidUntil],
  );

  const zoneStatusLabels: Record<string, string> = {
    active: "Đang hoạt động",
    suspended: "Tạm dừng",
    revoked: "Đã thu hồi",
    pending: "Chờ thẩm định",
  };
  await audit.write(
    { ip, user },
    {
      action: "Cập nhật trạng thái mã vùng trồng",
      object: `PUC ${cleanCode}`,
      detail: `Trạng thái: ${zoneStatusLabels[dto.status] || dto.status}${dto.statusNote ? ` - Ghi chú: ${dto.statusNote}` : ""}`,
    },
  );

  return camelRow(updated.rows[0]);
}

export async function listTraceAccessLogsHelper(
  db: DatabaseService,
  params: { lotCode?: string; q?: string; scopeGranted?: string; limit?: number; page?: number },
  user?: AuthUser,
) {
  const conditions: string[] = [];
  const values: unknown[] = [];

  if (user) {
    if (user.role === "enterprise") {
      if (!user.enterpriseId) return { data: [] };
      values.push(user.enterpriseId);
      conditions.push(
        `EXISTS (
           SELECT 1 FROM harvest_lots hl
           WHERE upper(hl.code) = upper(COALESCE(trace_detail_access_logs.lot_code, ''))
             AND hl.enterprise_id = $${values.length}
         )`,
      );
    } else {
      if (!isStaffInCuneCoopScope(user, true)) {
        return { data: [] };
      }
      if (isCoopStaffRole(user.role)) {
        values.push((user.coopCode || "HTX-CUNE").trim().toUpperCase());
        conditions.push(
          `(trace_detail_access_logs.lot_code IS NULL OR EXISTS (
             SELECT 1 FROM harvest_lots hl
             WHERE upper(hl.code) = upper(trace_detail_access_logs.lot_code)
               AND upper(COALESCE(hl.coop_code, 'HTX-CUNE')) = $${values.length}
           ))`,
        );
      }
      if (user.role === "inspector") {
        const region = (user.assignedRegion || "Tỉnh Đắk Lắk").trim();
        const inCune = matchesJurisdiction(region, [CUNE_ADMIN_LOCATION]);
        const inEaKhal = matchesJurisdiction(region, [EAKHAL_ADMIN_LOCATION]);
        if (inEaKhal && !inCune) {
          conditions.push(
            `EXISTS (
               SELECT 1
               FROM harvest_lots hl
               JOIN harvest_contributions hc ON hc.lot_id = hl.id
               JOIN households h ON h.id = hc.household_id
               JOIN villages v ON v.id = h.village_id
               WHERE upper(hl.code) = upper(COALESCE(trace_detail_access_logs.lot_code, ''))
                 AND (v.name ~* 'ea\\s*kh[aă]l|ea\\s*k''?s[oô]' OR hc.plot_code ~* '^66-PUC-SR0001-')
             )`,
          );
        } else if (inCune && !inEaKhal) {
          conditions.push(
            `(trace_detail_access_logs.lot_code IS NULL OR NOT EXISTS (
               SELECT 1
               FROM harvest_lots hl
               JOIN harvest_contributions hc ON hc.lot_id = hl.id
               JOIN households h ON h.id = hc.household_id
               JOIN villages v ON v.id = h.village_id
               WHERE upper(hl.code) = upper(trace_detail_access_logs.lot_code)
                 AND (v.name ~* 'ea\\s*kh[aă]l|ea\\s*k''?s[oô]' OR hc.plot_code ~* '^66-PUC-SR0001-')
             ))`,
          );
        }
      }
      if (user.role === "village_officer") {
        if (user.villageId !== null && user.villageId !== undefined) {
          values.push(Number(user.villageId));
          conditions.push(
            `EXISTS (
               SELECT 1
               FROM harvest_lots hl
               JOIN harvest_contributions hc ON hc.lot_id = hl.id
               JOIN households h ON h.id = hc.household_id
               WHERE upper(hl.code) = upper(COALESCE(trace_detail_access_logs.lot_code, ''))
                 AND h.village_id = $${values.length}
             )`,
          );
        }
        if (
          user.assignedCommune &&
          user.assignedCommune.trim() &&
          !matchesJurisdiction(user.assignedCommune, [CUNE_ADMIN_LOCATION])
        ) {
          conditions.push(
            `EXISTS (
               SELECT 1
               FROM harvest_lots hl
               JOIN harvest_contributions hc ON hc.lot_id = hl.id
               JOIN households h ON h.id = hc.household_id
               JOIN villages v ON v.id = h.village_id
               WHERE upper(hl.code) = upper(COALESCE(trace_detail_access_logs.lot_code, ''))
                 AND (v.name ~* 'ea\\s*kh[aă]l|ea\\s*k''?s[oô]' OR hc.plot_code ~* '^66-PUC-SR0001-')
             )`,
          );
        }
      } else if (
        user.assignedCommune &&
        user.assignedCommune.trim() &&
        !matchesJurisdiction(user.assignedCommune, [CUNE_ADMIN_LOCATION])
      ) {
        return { data: [] };
      }
    }
  }

  if (params.lotCode && params.lotCode.trim()) {
    values.push(params.lotCode.trim().slice(0, 100).toUpperCase());
    conditions.push(`(upper(COALESCE(lot_code, '')) = $${values.length} OR upper(scanned_code) = $${values.length})`);
  }
  if (params.scopeGranted === "true" || params.scopeGranted === "false") {
    values.push(params.scopeGranted === "true");
    conditions.push(`scope_granted = $${values.length}`);
  }
  if (params.q && params.q.trim()) {
    values.push(`%${params.q.trim().slice(0, 100).replace(/[\\%_]/g, "\\$&")}%`);
    const ref = `$${values.length}`;
    conditions.push(`(full_name ILIKE ${ref} OR username ILIKE ${ref} OR COALESCE(lot_code, '') ILIKE ${ref} OR scanned_code ILIKE ${ref})`);
  }

  const canSeeRawClientMeta = !user || isManagementRole(user.role);
  if (!canSeeRawClientMeta) conditions.push("lot_code IS NOT NULL");
  const limit = Math.min(200, Math.max(1, Number(params.limit || 60)));
  const page = Math.max(1, Number(params.page || 1));
  const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
  const { rows } = await db.query(
    `SELECT id, viewed_at, user_id, username, full_name, user_role, viewer_tier,
            scanned_code, lot_code, scope_granted, scope_reason, ip, count(*) OVER()::int AS total
     FROM trace_detail_access_logs ${where}
     ORDER BY viewed_at DESC, id DESC LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
    [...values, limit, (page - 1) * limit],
  );
  const total = rows[0]?.total ?? (page === 1 ? 0 : (await db.query(
    `SELECT count(*)::int AS total FROM trace_detail_access_logs ${where}`, values,
  )).rows[0].total);
  const sanitized = rows.map(({ total: _total, ...r }) => {
      if (canSeeRawClientMeta) return r;
      const rawIp = typeof r.ip === "string" ? r.ip.trim() : "";
      const maskedIp = rawIp.includes(".")
        ? `${rawIp.split(".").slice(0, 3).join(".")}.***`
        : rawIp.includes(":")
          ? `${rawIp.split(":").slice(0, 3).join(":")}:*`
          : null;
      return {
        ...r,
        ip: maskedIp,
        username: typeof r.username === "string" && r.username.length > 4 ? `******${r.username.slice(-4)}` : null,
      };
    });
  return { data: camelRows(sanitized), total };
}

export async function listFieldAuditPassesHelper(db: DatabaseService, user?: AuthUser) {
  if (user && !isStaffInCuneCoopScope(user, true)) {
    return { data: [] };
  }
  const { rows } = await db.query<{
    id: number;
    code: string;
    pass_token: string | null;
    delegation_name: string;
    organization: string | null;
    allowed_zone_code: string | null;
    default_lang: string;
    expires_at: string;
    status: string;
    issued_by_name: string | null;
    access_count: number;
    last_accessed_at: string | null;
    note: string | null;
    created_at: string;
    is_valid_now: boolean;
  }>(
    `SELECT id, code, pass_token, delegation_name, organization, allowed_zone_code,
            default_lang, expires_at, status, issued_by_name, access_count, last_accessed_at, note, created_at,
            (status = 'active' AND expires_at > now()) AS is_valid_now
     FROM field_audit_passes
     ORDER BY created_at DESC, id DESC
     LIMIT 100`,
  );

  const scoped = rows.filter((r) => {
    if (!user) return true;
    if (
      user.assignedCommune &&
      user.assignedCommune.trim() &&
      !matchesJurisdiction(user.assignedCommune, [CUNE_ADMIN_LOCATION])
    ) {
      if (!r.allowed_zone_code) return false;
      const zoneLoc = resolveParcelAdminLocation(null, r.allowed_zone_code);
      return matchesJurisdiction(user.assignedCommune, [zoneLoc]);
    }
    return true;
  });

  const maskedData = scoped.map((r) => {
    const rawToken = typeof r.pass_token === "string" ? r.pass_token : "";
    const passTokenMasked =
      rawToken.length >= 8 ? `${rawToken.slice(0, 4)}********${rawToken.slice(-3)}` : rawToken ? "********" : null;
    const { pass_token: _secret, ...safeRow } = r;
    return {
      ...camelRow(safeRow),
      passTokenMasked,
    };
  });

  return { data: maskedData };
}

export async function createFieldAuditPassHelper(
  db: DatabaseService,
  audit: AuditService,
  dto: CreateFieldAuditPassDto,
  user: AuthUser,
  ip?: string,
) {
  if (!isStaffInCuneCoopScope(user, true)) {
    throw forbidden("Bạn không có quyền cấp thẻ đoàn thẩm định ngoài phạm vi đơn vị.");
  }
  const durationHours = dto.durationHours && dto.durationHours > 0 ? dto.durationHours : 48;
  const passToken = generateQrToken(24);
  const year = new Date().getFullYear();
  const randSuffix = generateQrToken(4).toUpperCase();
  const code = `AUDIT-${year}-${randSuffix}`;
  const zoneCode = dto.allowedZoneCode && dto.allowedZoneCode.trim() ? dto.allowedZoneCode.trim().toUpperCase() : null;
  const defaultLang = dto.defaultLang ?? "zh";

  if (!isManagementRole(user.role) && !zoneCode) {
    throw forbidden("Cán bộ kỹ thuật khi cấp thẻ đoàn thẩm định bắt buộc phải chỉ định cụ thể mã vùng trồng (allowedZoneCode).");
  }

  if (user.assignedCommune && user.assignedCommune.trim()) {
    if (!zoneCode) {
      throw forbidden("Tài khoản gắn xã phân công bắt buộc chỉ định mã vùng trồng thuộc xã quản lý khi cấp thẻ đoàn thẩm định.");
    }
    const zoneLoc = resolveParcelAdminLocation(null, zoneCode);
    if (!matchesJurisdiction(user.assignedCommune, [zoneLoc])) {
      throw forbidden("Mã vùng trồng không thuộc xã quản lý của bạn.");
    }
  }

  const { rows } = await db.query(
    `INSERT INTO field_audit_passes
       (code, pass_token, delegation_name, organization, allowed_zone_code, default_lang, expires_at, status, issued_by_user_id, issued_by_name, note)
     VALUES ($1, $2, $3, $4, $5, $6, now() + ($7::int || ' hours')::interval, 'active', $8, $9, $10)
     RETURNING id, code, pass_token, delegation_name, organization, allowed_zone_code,
               default_lang, expires_at, status, issued_by_name, access_count, last_accessed_at, note, created_at,
               true AS is_valid_now`,
    [
      code,
      passToken,
      dto.delegationName.trim(),
      dto.organization?.trim() || null,
      zoneCode,
      defaultLang,
      durationHours,
      user.id,
      user.fullName,
      dto.note?.trim() || null,
    ],
  );

  await audit.write(
    { ip, user },
    {
      action: "Cấp thẻ Đoàn thẩm định thực địa",
      object: code,
      detail: `Đoàn thẩm định: ${dto.delegationName.trim()} - Hiệu lực: ${durationHours} giờ - Phạm vi: ${zoneCode || "Toàn xã"}`,
    },
  );

  db.cache?.invalidateTags(["trace"], true);
  return camelRow(rows[0]);
}

export async function revokeFieldAuditPassHelper(
  db: DatabaseService,
  audit: AuditService,
  id: number,
  user: AuthUser,
  ip?: string,
) {
  if (!isStaffInCuneCoopScope(user, true)) {
    throw forbidden("Bạn không có quyền thu hồi thẻ đoàn thẩm định ngoài phạm vi đơn vị.");
  }
  const checkRes = await db.query<{
    allowed_zone_code: string | null;
    issued_by_user_id: number | null;
  }>("SELECT allowed_zone_code, issued_by_user_id FROM field_audit_passes WHERE id = $1", [id]);
  if (!checkRes.rows[0]) throw notFound("Không tìm thấy thẻ thẩm định thực địa.");

  if (
    !isManagementRole(user.role) &&
    Number(checkRes.rows[0].issued_by_user_id ?? 0) !== Number(user.id)
  ) {
    throw forbidden("Cán bộ kỹ thuật chỉ được thu hồi thẻ thẩm định thực địa do chính mình cấp.");
  }

  if (user.assignedCommune && user.assignedCommune.trim()) {
    const zoneCode = checkRes.rows[0].allowed_zone_code;
    if (!zoneCode || !matchesJurisdiction(user.assignedCommune, [resolveParcelAdminLocation(null, zoneCode)])) {
      throw forbidden("Bạn không có quyền thu hồi thẻ thẩm định thuộc địa bàn khác.");
    }
  }

  const { rows } = await db.query<{ id: number; code: string; delegation_name: string }>(
    `UPDATE field_audit_passes
     SET status = 'revoked'
     WHERE id = $1
     RETURNING id, code, delegation_name`,
    [id],
  );
  if (!rows[0]) throw notFound("Không tìm thấy thẻ thẩm định thực địa.");

  await audit.write(
    { ip, user },
    {
      action: "Thu hồi thẻ Đoàn thẩm định thực địa",
      object: rows[0].code,
      detail: rows[0].delegation_name,
    },
  );

  db.cache?.invalidateTags(["trace"], true);
  return { ok: true, id: rows[0].id, code: rows[0].code, status: "revoked" };
}

export async function getEndorsementConfigHelper(db: DatabaseService, user?: AuthUser) {
  if (user && user.role !== "enterprise" && !isStaffInCuneCoopScope(user, false)) {
    throw forbidden("Bạn không có quyền truy cập cấu hình bảo chứng ngoài phạm vi đơn vị.");
  }
  const { rows } = await db.query(
    `SELECT program_title, directive_no, commune_authority, provincial_authority,
            official_portal_url, official_domain, inspection_unit,
            coop_legal_name, coop_tax_code, coop_address, updated_at
     FROM commune_endorsement_config
     WHERE id = 1`,
  );
  if (!rows[0]) {
    return {
      programTitle: "Mô hình điểm Truy xuất nguồn gốc Sầu riêng cấp Xã theo chỉ đạo của Tỉnh Đắk Lắk",
      directiveNo: "Đề án Chuyển đổi số Nông nghiệp & Chuẩn hóa Mã số Vùng trồng Xuất khẩu Tỉnh Đắk Lắk",
      communeAuthority: "Ủy ban Nhân dân Xã Krông Búk",
      provincialAuthority: "Ủy ban Nhân dân Tỉnh Đắk Lắk - Sở Nông nghiệp và Môi trường",
      officialPortalUrl: "https://daklak.gov.vn",
      officialDomain: "truyxuat.cune-krongbuk.gov.vn",
      inspectionUnit: "Tổ Giám sát Cộng đồng Xã Krông Búk & Ban Kỹ thuật HTX Nông nghiệp Cư Né",
      coopLegalName: "Hợp tác xã Kinh doanh - Dịch vụ Tổng hợp Cư Né",
      coopTaxCode: null,
      coopAddress: "Xã Krông Búk, Tỉnh Đắk Lắk",
    };
  }
  return camelRow(rows[0]);
}

export async function updateEndorsementConfigHelper(
  db: DatabaseService,
  audit: AuditService,
  dto: UpdateEndorsementConfigDto,
  user: AuthUser,
  ip?: string,
) {
  if (!isCoopStaffRole(user.role) || !isStaffInCuneCoopScope(user, false)) {
    throw forbidden("Chỉ Quản trị viên hoặc Ban quản trị thuộc đơn vị mới được phép cập nhật thông tin bảo chứng chính thức.");
  }
  if (!/^https:\/\/[^\s<>"'`]+$/i.test(dto.officialPortalUrl.trim())) {
    throw badRequest("Đường dẫn Cổng thông tin chính thức của Tỉnh/Xã phải bắt đầu bằng https:// hợp lệ.");
  }

  const curCfg = await db.query<{
    coop_legal_name: string | null;
    coop_tax_code: string | null;
    coop_address: string | null;
  }>("SELECT coop_legal_name, coop_tax_code, coop_address FROM commune_endorsement_config WHERE id = 1");
  const prev = curCfg.rows[0];
  const coopLegalName =
    dto.coopLegalName !== undefined
      ? dto.coopLegalName && dto.coopLegalName.trim()
        ? dto.coopLegalName.trim()
        : "Hợp tác xã Kinh doanh - Dịch vụ Tổng hợp Cư Né"
      : prev?.coop_legal_name || "Hợp tác xã Kinh doanh - Dịch vụ Tổng hợp Cư Né";
  const coopTaxCode =
    dto.coopTaxCode !== undefined
      ? dto.coopTaxCode && dto.coopTaxCode.trim()
        ? dto.coopTaxCode.trim()
        : null
      : (prev?.coop_tax_code ?? null);
  const coopAddress =
    dto.coopAddress !== undefined
      ? dto.coopAddress && dto.coopAddress.trim()
        ? dto.coopAddress.trim()
        : "Xã Krông Búk, Tỉnh Đắk Lắk"
      : prev?.coop_address || "Xã Krông Búk, Tỉnh Đắk Lắk";

  const { rows } = await db.query(
    `INSERT INTO commune_endorsement_config
       (id, program_title, directive_no, commune_authority, provincial_authority, official_portal_url, official_domain, inspection_unit, coop_legal_name, coop_tax_code, coop_address, updated_at)
     VALUES (1, $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, now())
     ON CONFLICT (id) DO UPDATE
       SET program_title = EXCLUDED.program_title,
           directive_no = EXCLUDED.directive_no,
           commune_authority = EXCLUDED.commune_authority,
           provincial_authority = EXCLUDED.provincial_authority,
           official_portal_url = EXCLUDED.official_portal_url,
           official_domain = EXCLUDED.official_domain,
           inspection_unit = EXCLUDED.inspection_unit,
           coop_legal_name = EXCLUDED.coop_legal_name,
           coop_tax_code = EXCLUDED.coop_tax_code,
           coop_address = EXCLUDED.coop_address,
           updated_at = now()
     RETURNING program_title, directive_no, commune_authority, provincial_authority,
               official_portal_url, official_domain, inspection_unit,
               coop_legal_name, coop_tax_code, coop_address, updated_at`,
    [
      dto.programTitle.trim(),
      dto.directiveNo.trim(),
      dto.communeAuthority.trim(),
      dto.provincialAuthority.trim(),
      dto.officialPortalUrl.trim(),
      dto.officialDomain.trim(),
      dto.inspectionUnit.trim(),
      coopLegalName,
      coopTaxCode,
      coopAddress,
    ],
  );

  await audit.write(
    { ip, user },
    {
      action: "Cập nhật cấu hình bảo chứng Tỉnh & Xã",
      object: "Bảo chứng mô hình điểm cấp xã",
      detail: `${dto.officialDomain.trim()} -> ${dto.officialPortalUrl.trim()}`,
    },
  );

  return camelRow(rows[0]);
}
