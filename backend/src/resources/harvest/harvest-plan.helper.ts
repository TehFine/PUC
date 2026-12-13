import type { PoolClient } from "pg";
import type { AuditService } from "../../audit/audit.service";
import type { AuthUser } from "../../auth/auth-user";
import {
  isStaffInCuneCoopScope,
  isStaffInParcelScope,
  resolveParcelAdminLocation,
} from "../../common/crud/village-scope";
import { badRequest, forbidden, notFound } from "../../common/errors/app.exception";
import { camelRows, todayVn } from "../../common/sql/rows";
import { hasPublicTable } from "../../common/sql/schema-cache";
import type { DatabaseService } from "../../database/database.service";
import type { NotificationsService } from "../../notifications/notifications.service";
import { assertPlotOwned, plotsTableExists } from "../../portal/common/portal-context";
import type { NotifyHarvestPlanDto } from "./harvest.dto";
import {
  addDaysIso,
  formatVnDate,
  resolveLotPrimaryPucCode,
  resolveMilestoneOffsetDays,
  resolveOfficerVillageName,
} from "./harvest-scope.helper";

/**
 * Kiểm tra phiếu kiểm nghiệm đã xác thực gần nhất và khóa an toàn thời gian cách ly thuốc BVTV (PHI Lock)
 * trên hộ & thửa nguồn khi ghi nhận đóng góp vào lô thu hoạch.
 */
export async function assertContributionLabAndPhiSafeInTx(
  client: PoolClient,
  householdId: number,
  resolvedPlotCode: string,
  lotHarvestedOn: string,
): Promise<void> {
  const labFail = resolvedPlotCode
    ? await client.query<{
        code: string;
        result: string;
        yellow_o_positive: boolean;
        cd_mg_kg: number;
      }>(
        `SELECT code, result, yellow_o_positive, cd_mg_kg::float8 AS cd_mg_kg
         FROM lab_tests
         WHERE household_id = $1
           AND record_status = 'verified'
           AND (
             plot_code IS NULL
             OR btrim(plot_code) = ''
             OR upper(btrim(plot_code)) = upper($2)
           )
         ORDER BY sampled_on DESC, id DESC
         LIMIT 1`,
        [householdId, resolvedPlotCode],
      )
    : await client.query<{
        code: string;
        result: string;
        yellow_o_positive: boolean;
        cd_mg_kg: number;
      }>(
        `SELECT code, result, yellow_o_positive, cd_mg_kg
         FROM (
           SELECT DISTINCT ON (COALESCE(upper(NULLIF(btrim(plot_code), '')), ''))
                  code, result, yellow_o_positive, cd_mg_kg::float8 AS cd_mg_kg, sampled_on, id
           FROM lab_tests
           WHERE household_id = $1
             AND record_status = 'verified'
           ORDER BY COALESCE(upper(NULLIF(btrim(plot_code), '')), ''), sampled_on DESC, id DESC
         ) latest_per_plot
         WHERE result = 'fail'
            OR yellow_o_positive = true
            OR COALESCE(cd_mg_kg, 0) > 0.05
         ORDER BY sampled_on DESC, id DESC
         LIMIT 1`,
        [householdId],
      );
  if (
    labFail.rows[0] &&
    (labFail.rows[0].result === "fail" ||
      labFail.rows[0].yellow_o_positive === true ||
      Number(labFail.rows[0].cd_mg_kg ?? 0) > 0.05)
  ) {
    throw badRequest(
      `Mẫu kiểm nghiệm gần nhất (${labFail.rows[0].code}) không đạt chuẩn an toàn (Cadimi hoặc Vàng O), hệ thống chặn đưa vào lô thu hoạch.`,
    );
  }

  const phiConflict = await client.query<{
    pesticide_name: string;
    safe_from: string;
    pesticide_status: string;
  }>(
    `SELECT p.name AS pesticide_name,
            to_char(s.sprayed_on + s.isolation_days, 'DD/MM/YYYY') AS safe_from,
            p.status AS pesticide_status
     FROM spray_records s
     JOIN pesticides p ON p.id = s.pesticide_id
     WHERE s.household_id = $1
       AND (
         $2 = ''
         OR s.plot_code IS NULL
         OR btrim(s.plot_code) = ''
         OR upper(btrim(s.plot_code)) = upper($2)
       )
       AND s.sprayed_on <= $3::date
       AND (
         (s.isolation_days > 0 AND (s.sprayed_on + s.isolation_days) > $3::date)
         OR (p.status = 'banned' AND s.sprayed_on >= ($3::date - 60))
       )
     ORDER BY (s.sprayed_on + s.isolation_days) DESC, s.id DESC
     LIMIT 1`,
    [householdId, resolvedPlotCode, lotHarvestedOn],
  );
  if (phiConflict.rows[0]) {
    const hit = phiConflict.rows[0];
    const parcelLabel = resolvedPlotCode ? `Thửa "${resolvedPlotCode}"` : `Hộ #${householdId}`;
    if (hit.pesticide_status === "banned") {
      throw badRequest(
        `Khóa an toàn PHI: ${parcelLabel} có ghi nhận sử dụng hoạt chất cấm (${hit.pesticide_name}), hệ thống tự động chặn đưa vào lô thu hoạch xuất khẩu.`,
      );
    }
    throw badRequest(
      `Khóa an toàn PHI: ${parcelLabel} đang trong thời gian cách ly thuốc BVTV (${hit.pesticide_name}), chỉ được phép thu hoạch từ ngày ${hit.safe_from}.`,
    );
  }
}

/** Lấy danh sách thửa đất nhẹ của một hộ để chọn khi gom lô (4a: Lô và Thửa nguồn). */
export async function listHouseholdPlotsHelper(
  db: DatabaseService,
  householdId: number,
  user: AuthUser,
) {
  if (!isStaffInCuneCoopScope(user, true)) {
    return { data: [] };
  }
  const hhRes = await db.query<{
    id: number;
    code: string;
    village_id: number;
    village_name: string | null;
    area_ha: number;
  }>(
    `SELECT h.id, h.code, h.village_id, v.name AS village_name, h.area_ha::float8 AS area_ha
     FROM households h
     LEFT JOIN villages v ON v.id = h.village_id
     WHERE h.id = $1`,
    [householdId],
  );
  if (hhRes.rowCount === 0 || !hhRes.rows[0]) throw notFound("Không tìm thấy hộ nông dân.");
  const officerVillageName = await resolveOfficerVillageName(db, user);
  if (
    !isStaffInParcelScope(
      user,
      {
        villageId: hhRes.rows[0].village_id,
        villageName: hhRes.rows[0].village_name,
      },
      officerVillageName,
    )
  ) {
    return { data: [] };
  }

  if (await plotsTableExists(db)) {
    const { rows } = await db.query(
      `SELECT code AS plot_code, zone_code, variety, area_ha::float8 AS area_ha, status
       FROM plots
       WHERE household_id = $1
       ORDER BY (status = 'approved') DESC, id ASC`,
      [householdId],
    );
    if (rows.length > 0) return { data: camelRows(rows) };
  }

  const fallback = await db.query(
    `SELECT DISTINCT plot_code, NULL::text AS zone_code, NULL::text AS variety, NULL::float8 AS area_ha, 'approved'::text AS status
     FROM (
       SELECT plot_code FROM journal_entries WHERE household_id = $1 AND plot_code IS NOT NULL AND btrim(plot_code) <> ''
       UNION
       SELECT plot_code FROM spray_records WHERE household_id = $1 AND plot_code IS NOT NULL AND btrim(plot_code) <> ''
       UNION
       SELECT plot_code FROM lab_tests WHERE household_id = $1 AND plot_code IS NOT NULL AND btrim(plot_code) <> ''
     ) s
     ORDER BY plot_code ASC`,
    [householdId],
  );
  return { data: camelRows(fallback.rows) };
}

/**
 * Tính toán dự kiến ngày thu hoạch của từng thửa/hộ dựa trên nhật ký chăm sóc (ra hoa, thụ phấn,
 * tỉa quả, bao trái…) kết hợp kiểm tra thời gian cách ly thuốc BVTV (PHI) và trạng thái gửi thông báo.
 */
export async function listHarvestPlanHelper(
  db: DatabaseService,
  user: AuthUser,
  query: { q?: string; status?: string } = {},
) {
  if (!isStaffInCuneCoopScope(user, true)) {
    return { data: [], total: 0, page: 1, pageSize: 500 };
  }
  const hasPlots = await plotsTableExists(db);

  const villageFilter =
    user.role === "village_officer" && user.villageId !== null && user.villageId !== undefined
      ? Number(user.villageId)
      : null;
  const params: unknown[] = villageFilter !== null ? [villageFilter] : [];
  const whereScope = villageFilter !== null ? "WHERE h.village_id = $1" : "";

  const baseUnitsSql = hasPlots
    ? `SELECT h.id AS household_id,
              h.name AS household_name,
              h.code AS household_code,
              h.village_id,
              v.name AS village_name,
              COALESCE(p.code, h.code) AS plot_code,
              p.zone_code,
              COALESCE(p.variety, 'Đô Na') AS variety,
              COALESCE(p.area_ha, h.area_ha, 0)::float8 AS area_ha
       FROM households h
       LEFT JOIN villages v ON v.id = h.village_id
       LEFT JOIN plots p ON p.household_id = h.id
       ${whereScope}`
    : `SELECT h.id AS household_id,
              h.name AS household_name,
              h.code AS household_code,
              h.village_id,
              v.name AS village_name,
              h.code AS plot_code,
              NULL::text AS zone_code,
              'Đô Na'::text AS variety,
              COALESCE(h.area_ha, 0)::float8 AS area_ha
       FROM households h
       LEFT JOIN villages v ON v.id = h.village_id
       ${whereScope}`;

  const { rows } = await db.query<{
    household_id: number;
    household_name: string;
    household_code: string;
    village_id: number | null;
    village_name: string | null;
    plot_code: string;
    zone_code: string | null;
    variety: string | null;
    area_ha: number;
    has_account: boolean;
    journal_count: number;
    last_journal_on: string | null;
    last_activity: string | null;
    milestone_stage: string | null;
    milestone_activity: string | null;
    milestone_on: string | null;
    phi_safe_on: string | null;
    last_pesticide: string | null;
    notified_at: string | null;
    notified_body: string | null;
  }>(
    `WITH units AS (${baseUnitsSql})
     SELECT u.household_id,
            u.household_name,
            u.household_code,
            u.village_id,
            u.village_name,
            u.plot_code,
            u.zone_code,
            u.variety,
            u.area_ha,
            EXISTS (
              SELECT 1 FROM users usr
              WHERE usr.household_id = u.household_id AND usr.status = 'active'
            ) AS has_account,
            COALESCE(j_stats.journal_count, 0)::int AS journal_count,
            j_stats.last_journal_on::text AS last_journal_on,
            j_stats.last_activity,
            j_mile.stage AS milestone_stage,
            j_mile.activity AS milestone_activity,
            j_mile.entry_on::text AS milestone_on,
            s_stats.phi_safe_on::text AS phi_safe_on,
            s_stats.last_pesticide,
            n_last.created_at::text AS notified_at,
            n_last.body AS notified_body
     FROM units u
     LEFT JOIN LATERAL (
       SELECT COUNT(*)::int AS journal_count,
              MAX(je.entry_on) AS last_journal_on,
              (ARRAY_AGG(je.activity ORDER BY je.entry_on DESC, je.id DESC))[1] AS last_activity
       FROM journal_entries je
       WHERE je.household_id = u.household_id
         AND (je.plot_code IS NULL OR je.plot_code = '' OR upper(je.plot_code) = upper(u.plot_code))
     ) j_stats ON true
     LEFT JOIN LATERAL (
       SELECT CASE
                WHEN lower(je.activity) LIKE '%bao trái%' THEN 'bagging'
                WHEN lower(je.activity) LIKE '%tỉa quả%' OR lower(je.activity) LIKE '%đậu trái%' THEN 'thinning'
                WHEN lower(je.activity) LIKE '%thụ phấn%' OR lower(je.activity) LIKE '%xổ nhụy%' THEN 'pollination'
                WHEN lower(je.activity) LIKE '%ra hoa%' OR lower(je.activity) LIKE '%mắt cua%' THEN 'flowering'
                ELSE NULL
              END AS stage,
              je.activity,
              je.entry_on
       FROM journal_entries je
       WHERE je.household_id = u.household_id
         AND (je.plot_code IS NULL OR je.plot_code = '' OR upper(je.plot_code) = upper(u.plot_code))
         AND je.entry_on >= current_date - 240
         AND (
           lower(je.activity) LIKE '%bao trái%'
           OR lower(je.activity) LIKE '%tỉa quả%'
           OR lower(je.activity) LIKE '%đậu trái%'
           OR lower(je.activity) LIKE '%thụ phấn%'
           OR lower(je.activity) LIKE '%xổ nhụy%'
           OR lower(je.activity) LIKE '%ra hoa%'
           OR lower(je.activity) LIKE '%mắt cua%'
         )
       ORDER BY CASE
                  WHEN lower(je.activity) LIKE '%bao trái%' THEN 1
                  WHEN lower(je.activity) LIKE '%tỉa quả%' OR lower(je.activity) LIKE '%đậu trái%' THEN 2
                  WHEN lower(je.activity) LIKE '%thụ phấn%' OR lower(je.activity) LIKE '%xổ nhụy%' THEN 3
                  ELSE 4
                END ASC,
                je.entry_on DESC,
                je.id DESC
       LIMIT 1
     ) j_mile ON true
     LEFT JOIN LATERAL (
       SELECT MAX(sr.sprayed_on + sr.isolation_days) AS phi_safe_on,
              (ARRAY_AGG(pes.name ORDER BY (sr.sprayed_on + sr.isolation_days) DESC, sr.id DESC))[1] AS last_pesticide
       FROM spray_records sr
       JOIN pesticides pes ON pes.id = sr.pesticide_id
       WHERE sr.household_id = u.household_id
         AND sr.isolation_days > 0
         AND (sr.plot_code IS NULL OR sr.plot_code = '' OR upper(sr.plot_code) = upper(u.plot_code))
     ) s_stats ON true
     LEFT JOIN LATERAL (
       SELECT n.created_at, n.body
       FROM notifications n
       JOIN users usr ON usr.id = n.user_id
       WHERE usr.household_id = u.household_id
         AND n.kind = 'harvest'
         AND (
           strpos(COALESCE(n.link, ''), 'plot=' || u.plot_code) > 0
           OR strpos(COALESCE(n.title, ''), u.plot_code) > 0
         )
       ORDER BY n.created_at DESC, n.id DESC
       LIMIT 1
     ) n_last ON true
     ORDER BY (j_stats.journal_count > 0) DESC, u.household_name ASC, u.plot_code ASC`,
    params,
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

  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Ho_Chi_Minh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());

  const computed = scopedRows.map((r) => {
    let computedHarvestOn: string | null = null;
    let calculationBasis = "Chưa có nhật ký chăm sóc";
    let phiAdjusted = false;

    if (r.milestone_stage && r.milestone_on) {
      const offsetDays = resolveMilestoneOffsetDays(r.milestone_stage, r.variety);
      computedHarvestOn = addDaysIso(r.milestone_on, offsetDays);
      calculationBasis = `${r.milestone_activity} (${formatVnDate(r.milestone_on)}) + ${offsetDays} ngày`;
    } else if (r.journal_count > 0 && r.last_journal_on) {
      const candidate = addDaysIso(r.last_journal_on, 30);
      computedHarvestOn = candidate < today ? addDaysIso(today, 14) : candidate;
      calculationBasis = `${r.last_activity || "Nhật ký chăm sóc"} (${formatVnDate(r.last_journal_on)}) - ${r.journal_count} lượt ghi`;
    }

    if (computedHarvestOn && r.phi_safe_on && r.phi_safe_on > computedHarvestOn) {
      computedHarvestOn = r.phi_safe_on;
      phiAdjusted = true;
      calculationBasis += ` - Lùi sau cách ly PHI (${formatVnDate(r.phi_safe_on)})`;
    }

    const inIsolation = Boolean(r.phi_safe_on && r.phi_safe_on > today);
    const estimatedYieldKg = Math.max(500, Math.round((Number(r.area_ha) || 0.5) * 12_000));
    const planStatus: "notified" | "ready" | "missing_journal" = r.notified_at
      ? "notified"
      : computedHarvestOn
        ? "ready"
        : "missing_journal";

    return {
      id: `${r.household_id}-${r.plot_code}`,
      householdId: r.household_id,
      householdName: r.household_name,
      householdCode: r.household_code,
      villageName: r.village_name,
      plotCode: r.plot_code,
      variety: r.variety || "Đô Na",
      areaHa: Number(r.area_ha || 0),
      hasAccount: Boolean(r.has_account),
      journalCount: Number(r.journal_count || 0),
      lastJournalOn: r.last_journal_on,
      lastActivity: r.last_activity,
      milestoneActivity: r.milestone_activity,
      milestoneOn: r.milestone_on,
      phiSafeOn: r.phi_safe_on,
      lastPesticide: r.last_pesticide,
      inIsolation,
      phiAdjusted,
      computedHarvestOn,
      estimatedYieldKg,
      calculationBasis,
      planStatus,
      notifiedAt: r.notified_at,
      notifiedBody: r.notified_body,
    };
  });

  const qNorm = (query.q || "").trim().slice(0, 100).toLowerCase();
  const statusFilter = (query.status || "").trim().slice(0, 40);

  const filtered = computed.filter((item) => {
    if (statusFilter && item.planStatus !== statusFilter) return false;
    if (!qNorm) return true;
    const hay = `${item.householdName} ${item.householdCode} ${item.villageName || ""} ${item.plotCode} ${item.variety}`.toLowerCase();
    return hay.includes(qNorm);
  });

  return {
    data: filtered,
    total: filtered.length,
    page: 1,
    pageSize: 500,
  };
}

/** Gửi thông báo lịch thu hoạch dự kiến từ HTX đến tài khoản hộ dân. */
export async function notifyHarvestPlanHelper(
  db: DatabaseService,
  notifications: NotificationsService,
  audit: AuditService,
  dto: NotifyHarvestPlanDto,
  user: AuthUser,
  ip?: string,
) {
  if (!isStaffInCuneCoopScope(user, true)) {
    throw forbidden("Bạn không có quyền gửi thông báo lịch thu hoạch ngoài phạm vi đơn vị.");
  }
  const hhRes = await db.query<{
    id: number;
    name: string;
    code: string;
    village_id: number;
    village_name: string | null;
  }>(
    `SELECT h.id, h.name, h.code, h.village_id, v.name AS village_name
     FROM households h
     LEFT JOIN villages v ON v.id = h.village_id
     WHERE h.id = $1`,
    [dto.householdId],
  );
  if (hhRes.rowCount === 0 || !hhRes.rows[0]) {
    throw notFound("Không tìm thấy hộ nông dân.");
  }
  const hh = hhRes.rows[0];

  let plotCode = dto.plotCode.trim();
  if (plotCode.toUpperCase() !== hh.code.trim().toUpperCase()) {
    const owned = await assertPlotOwned(db, dto.householdId, plotCode);
    plotCode = (owned || plotCode).trim();
  }
  const officerVillageName = await resolveOfficerVillageName(db, user);
  if (
    !isStaffInParcelScope(
      user,
      {
        villageId: hh.village_id,
        villageName: hh.village_name,
        plotCode,
      },
      officerVillageName,
    )
  ) {
    throw forbidden("Hộ nông dân hoặc thửa đất không thuộc địa bàn quản lý của bạn.");
  }

  // Kiểm tra an toàn thời gian cách ly thuốc BVTV (PHI) trước ngày dự kiến thu hoạch
  const phiRes = await db.query<{ pesticide_name: string; safe_on: string }>(
    `SELECT p.name AS pesticide_name, (sr.sprayed_on + sr.isolation_days)::text AS safe_on
     FROM spray_records sr
     JOIN pesticides p ON p.id = sr.pesticide_id
     WHERE sr.household_id = $1
       AND sr.isolation_days > 0
       AND (sr.plot_code IS NULL OR sr.plot_code = '' OR upper(sr.plot_code) = upper($2))
       AND sr.sprayed_on <= $3::date
       AND (sr.sprayed_on + sr.isolation_days) > $3::date
     ORDER BY (sr.sprayed_on + sr.isolation_days) DESC
     LIMIT 1`,
    [dto.householdId, plotCode, dto.harvestDate],
  );
  if (phiRes.rowCount && phiRes.rows[0]) {
    const { pesticide_name, safe_on } = phiRes.rows[0];
    throw badRequest(
      `Ngày thu hoạch ${formatVnDate(dto.harvestDate)} nằm trong thời gian cách ly thuốc "${pesticide_name}". Vui lòng chọn từ ngày ${formatVnDate(safe_on)} trở đi.`,
    );
  }

  const formattedDate = formatVnDate(dto.harvestDate);
  const yieldPart =
    dto.estimatedYieldKg && dto.estimatedYieldKg > 0
      ? ` - Sản lượng dự kiến ~${Math.round(dto.estimatedYieldKg).toLocaleString("vi-VN")} kg`
      : "";
  const notePart = dto.note && dto.note.trim() ? ` - Ghi chú: ${dto.note.trim()}` : "";

  const title = `Thông báo lịch thu hoạch dự kiến - Thửa ${plotCode}`;
  const body = `HTX dự kiến thu hoạch thửa ${plotCode} vào ngày ${formattedDate} (tính toán từ nhật ký chăm sóc và thời gian cách ly PHI)${yieldPart}${notePart}.`;
  const link = `/portal?tab=stamps&plot=${encodeURIComponent(plotCode)}`;

  await notifications.notifyHousehold(dto.householdId, {
    kind: "harvest",
    title,
    body,
    link,
  });

  await audit.write(
    { ip, user },
    {
      action: "Thông báo lịch thu hoạch",
      object: hh.name,
      detail: `Mã thửa: ${plotCode} - Ngày dự kiến: ${formattedDate}${yieldPart ? ` - ${yieldPart.replace(/^,\s*/, "")}` : ""}`,
    },
  );

  return {
    ok: true,
    householdId: dto.householdId,
    plotCode,
    harvestDate: dto.harvestDate,
    title,
    body,
  };
}

/**
 * Đồng bộ bảng Sự kiện theo dõi trọng yếu `supply_chain_events` (TCVN 12850 / GS1 EPCIS)
 * gắn mã sự kiện độc lập (`EVT-<LOT_CODE>-01-PUC`..`05-EXP`) có thể tra cứu trực tiếp.
 */
export async function syncLotSupplyChainEventsHelper(
  db: DatabaseService,
  lotId: number,
  actor?: AuthUser,
): Promise<void> {
  if (!(await hasPublicTable(db, "supply_chain_events"))) return;
  const lotRes = await db.query<{
    id: number;
    code: string;
    status: string;
    revoked_reason: string | null;
    harvested_on: string | null;
    packed_on: string | null;
    exported_on: string | null;
    departed_at: string | null;
    market: string | null;
    weight_tons: number | null;
    household_count: number | null;
    avg_brix: number | null;
    grade_a_pct: number | null;
    treatment_method: string | null;
    packhouse_code: string | null;
    packhouse_name: string | null;
    phytosanitary_cert_no: string | null;
    transporter: string | null;
    vehicle_plate: string | null;
    temperature_c: number | null;
    enterprise_name: string | null;
    enterprise_packhouse_code: string | null;
  }>(
    `SELECT l.id, l.code, l.status, l.revoked_reason,
            l.harvested_on::text AS harvested_on,
            l.packed_on::text AS packed_on,
            l.exported_on::text AS exported_on,
            l.departed_at::text AS departed_at,
            l.market,
            l.weight_tons::float8 AS weight_tons,
            l.household_count,
            l.avg_brix::float8 AS avg_brix,
            l.grade_a_pct::float8 AS grade_a_pct,
            l.treatment_method,
            l.packhouse_code,
            l.packhouse_name,
            l.phytosanitary_cert_no,
            l.transporter,
            l.vehicle_plate,
            l.temperature_c::float8 AS temperature_c,
            e.name AS enterprise_name,
            e.packhouse_code AS enterprise_packhouse_code
     FROM harvest_lots l
     LEFT JOIN enterprises e ON e.id = l.enterprise_id
     WHERE l.id = $1
     LIMIT 1`,
    [lotId],
  );
  const lot = lotRes.rows[0];
  if (!lot) return;

  const pucCode = await resolveLotPrimaryPucCode(db, lotId);
  const [contribStatsRes, labRes, minuteRes] = await Promise.all([
    db.query<{ hh_count: number; total_kg: number }>(
      `SELECT COUNT(DISTINCT household_id)::int AS hh_count,
              COALESCE(SUM(weight_kg), 0)::float8 AS total_kg
       FROM harvest_contributions
       WHERE lot_id = $1`,
      [lotId],
    ),
    db.query<{
      code: string;
      lab: string;
      sampled_on: string | null;
      result: string;
    }>(
      `SELECT lt.code, lt.lab, lt.sampled_on::text AS sampled_on, lt.result
       FROM lab_tests lt
       WHERE lt.record_status = 'verified'
         AND EXISTS (
           SELECT 1 FROM harvest_contributions hc
           WHERE hc.lot_id = $1
             AND (
               hc.household_id = lt.household_id
               OR (hc.plot_code <> '' AND upper(btrim(lt.plot_code)) = upper(btrim(hc.plot_code)))
             )
         )
       ORDER BY lt.sampled_on DESC, lt.id DESC
       LIMIT 1`,
      [lotId],
    ),
    (await hasPublicTable(db, "inspection_minutes"))
      ? db.query<{ code: string; held_on: string | null }>(
          `SELECT im.code, im.held_on::text AS held_on
           FROM inspection_minutes im
           WHERE EXISTS (
             SELECT 1 FROM harvest_contributions hc
             WHERE hc.lot_id = $1
               AND (
                 im.household_id = hc.household_id
                 OR (hc.plot_code <> '' AND upper(btrim(COALESCE(im.plot_code, ''))) = upper(btrim(hc.plot_code)))
               )
           )
           ORDER BY im.held_on DESC, im.id DESC
           LIMIT 1`,
          [lotId],
        )
      : Promise.resolve({ rows: [] as Array<{ code: string; held_on: string | null }> }),
  ]);

  const lotCodeClean = lot.code
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, "-")
    .replace(/-{2,}/g, "-")
    .slice(0, 48);
  const harvestedOn = lot.harvested_on ? lot.harvested_on.slice(0, 10) : null;
  const hasProgressed =
    lot.status === "in_transit" || lot.status === "delivered" || lot.status === "exported";
  const packedOn =
    (lot.packed_on ? lot.packed_on.slice(0, 10) : null) ||
    (hasProgressed && harvestedOn ? addDaysIso(harvestedOn, 1) : null);
  const departedText =
    typeof lot.departed_at === "string"
      ? lot.departed_at.trim()
      : lot.departed_at
        ? new Date(lot.departed_at as unknown as Date).toISOString()
        : "";
  const departedIso = /^\d{4}-\d{2}-\d{2}/.test(departedText) ? departedText.slice(0, 10) : null;
  const exportedOn =
    (lot.exported_on ? lot.exported_on.slice(0, 10) : null) ||
    departedIso ||
    ((lot.status === "exported" || lot.status === "delivered") && (packedOn || harvestedOn)
      ? addDaysIso((packedOn || harvestedOn)!, 1)
      : null);

  const hhCount = Math.max(Number(lot.household_count || 0), Number(contribStatsRes.rows[0]?.hh_count || 0));
  const weightTons =
    Number(lot.weight_tons || 0) > 0
      ? Number(lot.weight_tons)
      : Number(contribStatsRes.rows[0]?.total_kg || 0) > 0
        ? Number((Number(contribStatsRes.rows[0]!.total_kg) / 1000).toFixed(3))
        : 0;
  const packhouseCode = String(
    lot.packhouse_code || lot.enterprise_packhouse_code || "VN-DLPH-0089",
  );
  const packhouseName = String(
    lot.packhouse_name || lot.enterprise_name || "Cơ sở Đóng gói - Sơ chế Liên kết HTX Cư Né",
  );
  const latestLab = labRes.rows[0] ?? null;
  const latestMinute = minuteRes.rows[0] ?? null;
  const farmDate =
    (latestMinute?.held_on ? latestMinute.held_on.slice(0, 10) : null) ||
    (harvestedOn ? addDaysIso(harvestedOn, -15) : null);
  const isRevoked = lot.status === "revoked";
  const market = String(lot.market || "Xuất khẩu chính ngạch");

  const events: Array<{
    stepOrder: number;
    eventType: "farm_inspection" | "harvest" | "packing" | "lab_testing" | "export_release" | "revocation";
    suffix: string;
    occurredOn: string | null;
    locationCode: string | null;
    locationName: string | null;
    actorUnit: string;
    summary: string;
    evidenceRef: string | null;
    status: "completed" | "current" | "upcoming" | "warning";
  }> = [
    {
      stepOrder: 1,
      eventType: "farm_inspection",
      suffix: "01-PUC",
      occurredOn: farmDate,
      locationCode: pucCode,
      locationName: resolveParcelAdminLocation(null, pucCode),
      actorUnit: "Hợp tác xã Kinh doanh - Dịch vụ Tổng hợp Cư Né",
      summary: `Giám sát vùng trồng ${pucCode}${hhCount > 0 ? `, liên kết ${hhCount} hộ thành viên` : ""}`,
      evidenceRef: latestMinute?.code || pucCode,
      status: "completed",
    },
    {
      stepOrder: 2,
      eventType: "harvest",
      suffix: "02-HARV",
      occurredOn: harvestedOn,
      locationCode: pucCode,
      locationName: resolveParcelAdminLocation(null, pucCode),
      actorUnit: "Tổ thu hoạch và Kỹ thuật HTX Cư Né",
      summary: harvestedOn
        ? `Thu hái và gom lô nguyên liệu tại vườn${weightTons > 0 ? ` (${weightTons} tấn)` : ""}`
        : "Chưa ghi nhận mốc thu hoạch lô thương phẩm",
      evidenceRef: lot.code,
      status: harvestedOn ? "completed" : "upcoming",
    },
    {
      stepOrder: 3,
      eventType: "packing",
      suffix: "03-PACK",
      occurredOn: packedOn,
      locationCode: packhouseCode,
      locationName: packhouseName,
      actorUnit: `${packhouseName} (${packhouseCode})`,
      summary: packedOn
        ? `${lot.treatment_method?.trim() || "Làm sạch, phân hạng trái thương phẩm, đóng thùng định danh lô"}`
        : "Đang chờ tiếp nhận sơ chế và đóng thùng tại cơ sở đóng gói",
      evidenceRef: packhouseCode,
      status: packedOn ? "completed" : harvestedOn ? "current" : "upcoming",
    },
    {
      stepOrder: 4,
      eventType: "lab_testing",
      suffix: "04-LAB",
      occurredOn: latestLab?.sampled_on ? latestLab.sampled_on.slice(0, 10) : null,
      locationCode: latestLab?.code || null,
      locationName: latestLab?.lab || "Phòng kiểm nghiệm độc lập chỉ định",
      actorUnit: latestLab?.lab || "Phòng kiểm nghiệm độc lập chỉ định",
      summary: latestLab
        ? latestLab.result === "pass"
          ? `Phiếu ${latestLab.code} đạt chuẩn an toàn thực phẩm`
          : `Phiếu ${latestLab.code} phát hiện chỉ tiêu không đạt`
        : "Đang chờ cập nhật phiếu kết quả phân tích mẫu của lô",
      evidenceRef: latestLab?.code || null,
      status:
        latestLab?.result === "fail"
          ? "warning"
          : latestLab?.result === "pass"
            ? "completed"
            : packedOn
              ? "current"
              : "upcoming",
    },
    {
      stepOrder: 5,
      eventType: "export_release",
      suffix: "05-EXP",
      occurredOn: exportedOn,
      locationCode: packhouseCode,
      locationName: market,
      actorUnit: `${packhouseName} và Cơ quan Kiểm dịch thực vật`,
      summary: isRevoked
        ? lot.revoked_reason?.trim() || "Lô hàng đã thu hồi và ngừng lưu thông"
        : lot.status === "exported"
          ? `Hoàn tất kiểm dịch và thông quan xuất khẩu phục vụ thị trường: ${market}`
          : lot.status === "delivered"
            ? `Đã bàn giao lô hàng hợp lệ phục vụ thị trường: ${market}`
            : lot.status === "in_transit"
              ? `Đang vận chuyển lưu thông phục vụ thị trường: ${market}`
              : "Đang hoàn tất thủ tục kiểm định trước khi xuất xưởng",
      evidenceRef: lot.phytosanitary_cert_no || null,
      status: isRevoked
        ? "warning"
        : lot.status === "exported" || lot.status === "delivered"
          ? "completed"
          : lot.status === "in_transit"
            ? "current"
            : "upcoming",
    },
  ];

  if (isRevoked) {
    events.push({
      stepOrder: 6,
      eventType: "revocation",
      suffix: "06-REV",
      occurredOn: todayVn(),
      locationCode: lot.code,
      locationName: packhouseName,
      actorUnit: "Ban Quản trị Hợp tác xã Cư Né",
      summary: lot.revoked_reason?.trim() || "Thu hồi lô hàng theo quyết định kiểm soát chất lượng",
      evidenceRef: lot.code,
      status: "warning",
    });
  } else {
    await db.query(
      "DELETE FROM supply_chain_events WHERE lot_id = $1 AND event_type = 'revocation'",
      [lotId],
    );
  }

  for (const ev of events) {
    const eventCode = `EVT-${lotCodeClean}-${ev.suffix}`;
    await db.query(
      `INSERT INTO supply_chain_events
         (event_code, lot_id, step_order, event_type, occurred_on, location_code, location_name,
          actor_unit, recorded_by_user_id, recorded_by_name, summary, evidence_ref, status)
       VALUES ($1, $2, $3, $4, $5::date, $6, $7, $8, $9, $10, $11, $12, $13)
       ON CONFLICT (lot_id, event_type) DO UPDATE
         SET event_code = EXCLUDED.event_code,
             step_order = EXCLUDED.step_order,
             occurred_on = EXCLUDED.occurred_on,
             location_code = EXCLUDED.location_code,
             location_name = EXCLUDED.location_name,
             actor_unit = EXCLUDED.actor_unit,
             recorded_by_user_id = COALESCE(EXCLUDED.recorded_by_user_id, supply_chain_events.recorded_by_user_id),
             recorded_by_name = COALESCE(EXCLUDED.recorded_by_name, supply_chain_events.recorded_by_name),
             summary = EXCLUDED.summary,
             evidence_ref = EXCLUDED.evidence_ref,
             status = EXCLUDED.status,
             updated_at = now()`,
      [
        eventCode,
        lotId,
        ev.stepOrder,
        ev.eventType,
        ev.occurredOn,
        ev.locationCode,
        ev.locationName,
        ev.actorUnit,
        actor?.id ?? null,
        actor?.fullName ?? null,
        ev.summary,
        ev.evidenceRef,
        ev.status,
      ],
    );
  }
}
