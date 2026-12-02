import type { AuthUser } from "../../auth/auth-user";
import { camelRows } from "../../common/sql/rows";
import { hasPublicColumn, hasPublicTable } from "../../common/sql/schema-cache";
import type { DatabaseService } from "../../database/database.service";
import {
  normalizeEvidenceMediaRows,
  safeFieldPhotoUrlsSql,
  toIsoDateOnly,
} from "./traceability.helpers";
import type {
  CommuneLotContributionItem,
  CommuneLotContributionsSummary,
  TraceRuntimeDeps,
} from "./traceability.types";

export async function getMinutesScopeCols(
  deps: TraceRuntimeDeps,
): Promise<{ hasHouseholdId: boolean; hasPlotCode: boolean }> {
  if (deps.minutesColsCache.value) return deps.minutesColsCache.value;
  const res = await deps.db.query<{ column_name: string }>(
    `SELECT column_name
     FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = 'inspection_minutes'
       AND column_name IN ('household_id', 'plot_code')`,
  );
  const cols = new Set(res.rows.map((r) => r.column_name));
  deps.minutesColsCache.value = {
    hasHouseholdId: cols.has("household_id"),
    hasPlotCode: cols.has("plot_code"),
  };
  return deps.minutesColsCache.value;
}

export async function resolveEffectivePlotCodesForMinutes(
  db: DatabaseService,
  householdIds: number[],
  plotCodes: string[],
): Promise<string[]> {
  const cleanPlots = [...new Set(plotCodes.map((c) => c.trim().toUpperCase()).filter(Boolean))];
  if (cleanPlots.length > 0 || householdIds.length === 0) return cleanPlots;
  if (!(await hasPublicTable(db, "plots"))) return cleanPlots;
  const pRes = await db.query<{ code: string }>(
    `SELECT DISTINCT upper(btrim(code)) AS code
     FROM plots
     WHERE household_id = ANY($1::bigint[])
       AND code IS NOT NULL AND btrim(code) <> ''`,
    [householdIds],
  );
  return pRes.rows.map((r) => r.code).filter(Boolean);
}

export async function queryScopedInspectionMinutes<T extends Record<string, unknown> = Record<string, unknown>>(
  deps: TraceRuntimeDeps,
  selectColumnsSql: string,
  householdIds: number[],
  plotCodes: string[],
  limit: number,
  orderBySql = "im.held_on DESC, im.id DESC",
): Promise<T[]> {
  const cleanHhIds = [...new Set(householdIds.filter((id) => Number.isFinite(id) && id > 0))];
  const effectivePlotCodes = await resolveEffectivePlotCodesForMinutes(deps.db, cleanHhIds, plotCodes);
  if (cleanHhIds.length === 0 && effectivePlotCodes.length === 0) {
    return [];
  }
  const cols = await getMinutesScopeCols(deps);
  if (cols.hasHouseholdId && cols.hasPlotCode) {
    const res = await deps.db.query<T>(
      `SELECT ${selectColumnsSql}
       FROM inspection_minutes im
       WHERE (
         (cardinality($1::bigint[]) > 0 AND im.household_id = ANY($1::bigint[])
          AND (cardinality($2::text[]) = 0 OR im.plot_code IS NULL OR btrim(im.plot_code) = '' OR upper(btrim(im.plot_code)) = ANY($2::text[])))
         OR (im.household_id IS NULL AND cardinality($2::text[]) > 0 AND upper(btrim(COALESCE(im.plot_code, ''))) = ANY($2::text[]))
       )
       ORDER BY ${orderBySql}
       LIMIT $3`,
      [cleanHhIds, effectivePlotCodes, limit],
    );
    return res.rows;
  }
  if (cols.hasHouseholdId) {
    if (cleanHhIds.length === 0) return [];
    const res = await deps.db.query<T>(
      `SELECT ${selectColumnsSql}
       FROM inspection_minutes im
       WHERE im.household_id = ANY($1::bigint[])
       ORDER BY ${orderBySql}
       LIMIT $2`,
      [cleanHhIds, limit],
    );
    return res.rows;
  }
  if (cols.hasPlotCode) {
    if (effectivePlotCodes.length === 0) return [];
    const res = await deps.db.query<T>(
      `SELECT ${selectColumnsSql}
       FROM inspection_minutes im
       WHERE upper(btrim(COALESCE(im.plot_code, ''))) = ANY($1::text[])
       ORDER BY ${orderBySql}
       LIMIT $2`,
      [effectivePlotCodes, limit],
    );
    return res.rows;
  }
  return [];
}

/** Biên bản kiểm tra mới nhất trong phạm vi hộ/thửa nguồn (không lấy biên bản toàn HTX). */
export async function queryLatestScopedMinute(
  deps: TraceRuntimeDeps,
  householdIds: number[],
  plotCodes: string[],
) {
  const rows = await queryScopedInspectionMinutes<{ code: string; officer: string; held_on: string }>(
    deps,
    "im.code, im.officer, im.held_on::text AS held_on",
    householdIds,
    plotCodes,
    1,
  );
  return rows[0] ?? null;
}

/**
 * Vi phạm nội bộ khớp chính xác theo `household_id` (không dò chuỗi ILIKE trên nhãn hộ).
 * Bản ghi cũ chưa gắn hộ chỉ được khớp khi trùng chính xác mã thửa thuộc phạm vi.
 */
export async function queryScopedViolations(
  db: DatabaseService,
  householdIds: number[],
  plotCodes: string[],
  limit: number,
) {
  const cleanHhIds = [...new Set(householdIds.filter((id) => Number.isFinite(id) && id > 0))];
  const cleanPlots = [...new Set(plotCodes.map((c) => c.trim().toUpperCase()).filter(Boolean))];
  if (cleanHhIds.length === 0 && cleanPlots.length === 0) return [];
  const res = await db.query(
    `SELECT v.severity, v.title, v.household_label, v.detected_on, v.plot_code, v.description, v.status
     FROM violations v
     WHERE v.household_id = ANY($1::bigint[])
        OR (v.household_id IS NULL AND cardinality($2::text[]) > 0 AND upper(btrim(COALESCE(v.plot_code, ''))) = ANY($2::text[]))
     ORDER BY v.detected_on DESC, v.id DESC
     LIMIT $3`,
    [cleanHhIds, cleanPlots, limit],
  );
  return camelRows(res.rows);
}

/** Ngày phê duyệt hồ sơ gần nhất của hộ hoặc thửa đất trên bảng `approvals` (trạng thái `approved`). */
export async function queryLatestApprovedOn(
  db: DatabaseService,
  householdId: number | null,
  plotCode?: string | null,
): Promise<string | null> {
  const cleanPlot = plotCode ? plotCode.trim() : null;
  if (!householdId && !cleanPlot) return null;
  if (!(await hasPublicTable(db, "approvals"))) return null;

  if (cleanPlot) {
    const res = await db.query<{ approved_on: string | null }>(
      `SELECT MAX(COALESCE((reviewed_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date, submitted_on))::text AS approved_on
       FROM approvals
       WHERE status = 'approved'
         AND (
           upper(btrim(COALESCE(plot_code, ''))) = upper(btrim($2))
           OR ($1::bigint IS NOT NULL AND household_id = $1 AND COALESCE(btrim(plot_code), '') = '')
         )`,
      [householdId, cleanPlot],
    );
    return toIsoDateOnly(res.rows[0]?.approved_on);
  }

  const res = await db.query<{ approved_on: string | null }>(
    `SELECT MAX(COALESCE((reviewed_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date, submitted_on))::text AS approved_on
     FROM approvals
     WHERE status = 'approved'
       AND household_id = $1`,
    [householdId],
  );
  return toIsoDateOnly(res.rows[0]?.approved_on);
}

/**
 * Tổng hợp lịch sử đóng góp sản lượng của thửa vườn hoặc nông hộ trong các lô hàng đã ghi nhận trên địa bàn xã.
 */
export async function queryCommuneLotContributions(
  db: DatabaseService,
  params: {
    householdId: number | null;
    plotCode?: string | null;
    viewerUser?: AuthUser;
    canSeePlotCodes: boolean;
  },
): Promise<CommuneLotContributionsSummary> {
  const currentYear = new Date().getFullYear();
  const cleanPlot = params.plotCode ? params.plotCode.trim() : null;
  if (!params.householdId && !cleanPlot) {
    return {
      scopeLabel: cleanPlot ? "plot" : "household",
      totalLots: 0,
      totalContributedKg: 0,
      currentSeasonYear: currentYear,
      currentSeasonKg: 0,
      lots: [],
    };
  }

  const res = await db.query<{
    lot_id: number;
    lot_code: string;
    qr_token: string | null;
    enterprise_id: number | null;
    harvested_on: unknown;
    packed_on: unknown;
    exported_on: unknown;
    plot_code: string | null;
    contributed_kg: number;
    lot_weight_tons: number;
    lot_contrib_total_kg: number;
    packhouse_name: string | null;
    market: string | null;
    status: string | null;
  }>(
    cleanPlot
      ? `SELECT hl.id AS lot_id,
                hl.code AS lot_code,
                hl.qr_token,
                hl.enterprise_id,
                hl.harvested_on,
                hl.packed_on,
                hl.exported_on,
                NULLIF(btrim(hc.plot_code), '') AS plot_code,
                hc.weight_kg::float8 AS contributed_kg,
                COALESCE(hl.weight_tons, 0)::float8 AS lot_weight_tons,
                (SELECT COALESCE(SUM(hc2.weight_kg), 0)::float8 FROM harvest_contributions hc2 WHERE hc2.lot_id = hl.id) AS lot_contrib_total_kg,
                COALESCE(hl.packhouse_name, e.name) AS packhouse_name,
                hl.market,
                hl.status
         FROM harvest_contributions hc
         JOIN harvest_lots hl ON hl.id = hc.lot_id
         LEFT JOIN enterprises e ON e.id = hl.enterprise_id
         WHERE hl.status <> 'revoked'
           AND (
             upper(btrim(COALESCE(hc.plot_code, ''))) = upper(btrim($2))
             OR ($1::bigint IS NOT NULL AND hc.household_id = $1 AND COALESCE(btrim(hc.plot_code), '') = '')
           )
         ORDER BY hl.harvested_on DESC NULLS LAST, hl.id DESC
         LIMIT 50`
      : `SELECT hl.id AS lot_id,
                hl.code AS lot_code,
                hl.qr_token,
                hl.enterprise_id,
                hl.harvested_on,
                hl.packed_on,
                hl.exported_on,
                NULLIF(btrim(hc.plot_code), '') AS plot_code,
                hc.weight_kg::float8 AS contributed_kg,
                COALESCE(hl.weight_tons, 0)::float8 AS lot_weight_tons,
                (SELECT COALESCE(SUM(hc2.weight_kg), 0)::float8 FROM harvest_contributions hc2 WHERE hc2.lot_id = hl.id) AS lot_contrib_total_kg,
                COALESCE(hl.packhouse_name, e.name) AS packhouse_name,
                hl.market,
                hl.status
         FROM harvest_contributions hc
         JOIN harvest_lots hl ON hl.id = hc.lot_id
         LEFT JOIN enterprises e ON e.id = hl.enterprise_id
         WHERE hl.status <> 'revoked'
           AND hc.household_id = $1
         ORDER BY hl.harvested_on DESC NULLS LAST, hl.id DESC
         LIMIT 50`,
    cleanPlot ? [params.householdId, cleanPlot] : [params.householdId],
  );

  const distinctLotIds = new Set<number>();
  let totalContributedKg = 0;
  let currentSeasonKg = 0;
  const viewerEntId =
    params.viewerUser?.role === "enterprise" && params.viewerUser.enterpriseId
      ? Number(params.viewerUser.enterpriseId)
      : null;

  const lots: CommuneLotContributionItem[] = res.rows.map((r) => {
    distinctLotIds.add(Number(r.lot_id));
    const contributedKg = Number(Number(r.contributed_kg || 0).toFixed(1));
    totalContributedKg += contributedKg;
    const harvestedOn = toIsoDateOnly(r.harvested_on);
    if (harvestedOn && Number(harvestedOn.slice(0, 4)) === currentYear) {
      currentSeasonKg += contributedKg;
    }
    const denomKg =
      Number(r.lot_contrib_total_kg || 0) > 0
        ? Number(r.lot_contrib_total_kg)
        : Number(r.lot_weight_tons || 0) * 1000;
    const sharePct =
      denomKg > 0 ? Number(Math.min(100, (contributedKg / denomKg) * 100).toFixed(1)) : 100;
    const isOtherEnterprise =
      viewerEntId !== null && r.enterprise_id !== null && Number(r.enterprise_id) !== viewerEntId;
    const packhouseName = isOtherEnterprise
      ? "Cơ sở đóng gói liên kết trên địa bàn"
      : String(r.packhouse_name || "").trim();

    return {
      lotCode: r.lot_code,
      qrToken: r.qr_token ? String(r.qr_token) : null,
      harvestedOn,
      packedOn: toIsoDateOnly(r.packed_on),
      exportedOn: toIsoDateOnly(r.exported_on),
      plotCode: params.canSeePlotCodes ? (r.plot_code ?? cleanPlot) : null,
      contributedKg,
      lotWeightTons:
        Number(r.lot_weight_tons || 0) > 0
          ? Number(r.lot_weight_tons)
          : Number((denomKg / 1000).toFixed(3)),
      sharePct,
      packhouseName,
      market: String(r.market || "Xuất khẩu chính ngạch"),
      status: String(r.status || "exported"),
    };
  });

  let householdTotalLots: number | undefined;
  let householdTotalContributedKg: number | undefined;
  if (cleanPlot && params.householdId) {
    const hhTotalRes = await db.query<{ total_lots: number; total_kg: number }>(
      `SELECT COUNT(DISTINCT hl.id)::int AS total_lots,
              COALESCE(SUM(hc.weight_kg), 0)::float8 AS total_kg
       FROM harvest_contributions hc
       JOIN harvest_lots hl ON hl.id = hc.lot_id
       WHERE hl.status <> 'revoked'
         AND hc.household_id = $1`,
      [params.householdId],
    );
    if (hhTotalRes.rows[0]) {
      householdTotalLots = Number(hhTotalRes.rows[0].total_lots || 0);
      householdTotalContributedKg = Number(Number(hhTotalRes.rows[0].total_kg || 0).toFixed(1));
    }
  }

  return {
    scopeLabel: cleanPlot ? "plot" : "household",
    totalLots: distinctLotIds.size,
    totalContributedKg: Number(totalContributedKg.toFixed(1)),
    currentSeasonYear: currentYear,
    currentSeasonKg: Number(currentSeasonKg.toFixed(1)),
    ...(householdTotalLots !== undefined ? { householdTotalLots } : {}),
    ...(householdTotalContributedKg !== undefined ? { householdTotalContributedKg } : {}),
    lots,
  };
}

/**
 * Nhật ký canh tác và hình ảnh minh chứng hiện trường dành cho Cấp 2 (Doanh nghiệp thu mua, Cán bộ HTX,
 * Đoàn thẩm định thực địa, Yêu cầu cấp quyền Cấp 2) và chính chủ hộ.
 */
export async function queryTier2CultivationEvidence(
  db: DatabaseService,
  params: {
    householdIds: number[];
    plotCodes?: string[];
    restrictToPlotCodes?: boolean;
    strictHouseholdScope?: boolean;
    canShowAllNames?: boolean;
    canShowVerifierPersonalName?: boolean;
    limit?: number;
  },
) {
  const cleanHhIds = [...new Set(params.householdIds.filter((id) => Number.isFinite(id) && id > 0))];
  const cleanPlots = [
    ...new Set((params.plotCodes ?? []).map((c) => c.trim().toUpperCase()).filter(Boolean)),
  ];
  if (params.strictHouseholdScope && cleanHhIds.length === 0) {
    return [];
  }
  if (cleanHhIds.length === 0 && cleanPlots.length === 0) {
    return [];
  }
  const [hasMilestoneTable, hasJournalVerifyCol, hasSprayVerifyCol] = await Promise.all([
    hasPublicTable(db, "care_milestone_declarations"),
    hasPublicColumn(db, "journal_entries", "verification_status"),
    hasPublicColumn(db, "spray_records", "verification_status"),
  ]);
  const restrictPlots = Boolean(params.restrictToPlotCodes && cleanPlots.length > 0);
  const strictHh = Boolean(params.strictHouseholdScope);
  const showVerifierName = Boolean(params.canShowVerifierPersonalName);
  const limit = params.limit ?? 20;

  const srVerifySql = hasSprayVerifyCol
    ? `COALESCE(sr.verification_status, 'self_declared') AS verification_status,
       sr.verified_at,
       CASE
         WHEN COALESCE(sr.verification_status, 'self_declared') = 'verified' THEN
           CASE WHEN $7::boolean THEN COALESCE(NULLIF(btrim(sr.verified_by_name), ''), 'Ban Kỹ thuật HTX') ELSE 'Ban Kỹ thuật HTX' END
         ELSE NULL
       END AS verified_by_label`
    : `'self_declared'::text AS verification_status, NULL::timestamptz AS verified_at, NULL::text AS verified_by_label`;

  const jeVerifySql = hasJournalVerifyCol
    ? `COALESCE(je.verification_status, 'self_declared') AS verification_status,
       je.verified_at,
       CASE
         WHEN COALESCE(je.verification_status, 'self_declared') = 'verified' THEN
           CASE WHEN $7::boolean THEN COALESCE(NULLIF(btrim(je.verified_by_name), ''), 'Ban Kỹ thuật HTX') ELSE 'Ban Kỹ thuật HTX' END
         ELSE NULL
       END AS verified_by_label`
    : `'self_declared'::text AS verification_status, NULL::timestamptz AS verified_at, NULL::text AS verified_by_label`;

  const res = await db.query(
    `SELECT entry_on,
            plot_code,
            household_code,
            household_name,
            recorder,
            kind,
            activity,
            detail,
            mrl_status,
            isolation_days,
            server_recorded_at,
            is_late_entry,
            record_hash,
            gps_verified,
            gps_distance_m::float8 AS gps_distance_m,
            trust_level,
            trust_flags,
            offline_queued,
            signboard_qr_verified,
            verification_status,
            verified_at,
            verified_by_label,
            photo_urls
     FROM (
       SELECT to_char(sr.sprayed_on, 'YYYY-MM-DD') AS entry_on,
              COALESCE(sr.plot_code, '') AS plot_code,
              h.code AS household_code,
              CASE
                WHEN $3::boolean OR (COALESCE(h.public_trace_consent, false) AND h.status = 'qualified')
                  THEN h.name
                ELSE ('Hộ thành viên ' || h.code)
              END AS household_name,
              CASE
                WHEN $3::boolean OR (COALESCE(h.public_trace_consent, false) AND h.status = 'qualified')
                  THEN h.name
                ELSE ('Hộ thành viên ' || h.code)
              END AS recorder,
              'spray'::text AS kind,
              ('Phun thuốc BVTV: ' || p.name) AS activity,
              ('Hoạt chất: ' || p.active_ingredient || ' | Liều lượng: ' || sr.dose || ' | Cách ly PHI: ' || sr.isolation_days || ' ngày') AS detail,
              sr.mrl_status,
              sr.isolation_days,
              sr.server_recorded_at,
              sr.is_late_entry,
              sr.record_hash,
              COALESCE(sr.gps_verified, false) AS gps_verified,
              sr.gps_distance_m,
              COALESCE(sr.trust_level, 2) AS trust_level,
              COALESCE(sr.trust_flags, '{}'::text[]) AS trust_flags,
              COALESCE(sr.offline_queued, false) AS offline_queued,
              COALESCE(sr.signboard_qr_verified, false) AS signboard_qr_verified,
              ${srVerifySql},
              ${safeFieldPhotoUrlsSql("sr.photo_ids", "sr.photo_id", hasMilestoneTable)} AS photo_urls,
              sr.sprayed_on AS sort_date,
              sr.id AS sort_id
       FROM spray_records sr
       JOIN pesticides p ON p.id = sr.pesticide_id
       JOIN households h ON h.id = sr.household_id
       WHERE (
         (cardinality($1::bigint[]) > 0 AND sr.household_id = ANY($1::bigint[]))
         OR (NOT $6::boolean AND cardinality($2::text[]) > 0 AND upper(btrim(COALESCE(sr.plot_code, ''))) = ANY($2::text[]))
       )
       AND (
         NOT $4::boolean
         OR COALESCE(btrim(sr.plot_code), '') = ''
         OR upper(btrim(sr.plot_code)) = ANY($2::text[])
       )
       UNION ALL
       SELECT to_char(je.entry_on, 'YYYY-MM-DD') AS entry_on,
              COALESCE(je.plot_code, '') AS plot_code,
              h.code AS household_code,
              CASE
                WHEN $3::boolean OR (COALESCE(h.public_trace_consent, false) AND h.status = 'qualified')
                  THEN h.name
                ELSE ('Hộ thành viên ' || h.code)
              END AS household_name,
              CASE
                WHEN $3::boolean OR (COALESCE(h.public_trace_consent, false) AND h.status = 'qualified')
                  THEN je.recorder
                ELSE 'Chủ hộ thành viên HTX'
              END AS recorder,
              'journal'::text AS kind,
              je.activity,
              je.detail,
              NULL::text AS mrl_status,
              NULL::int AS isolation_days,
              je.server_recorded_at,
              je.is_late_entry,
              je.record_hash,
              COALESCE(je.gps_verified, false) AS gps_verified,
              je.gps_distance_m,
              COALESCE(je.trust_level, 2) AS trust_level,
              COALESCE(je.trust_flags, '{}'::text[]) AS trust_flags,
              COALESCE(je.offline_queued, false) AS offline_queued,
              COALESCE(je.signboard_qr_verified, false) AS signboard_qr_verified,
              ${jeVerifySql},
              ${safeFieldPhotoUrlsSql("je.photo_ids", "je.photo_id", hasMilestoneTable)} AS photo_urls,
              je.entry_on AS sort_date,
              je.id AS sort_id
       FROM journal_entries je
       JOIN households h ON h.id = je.household_id
       WHERE (
         (cardinality($1::bigint[]) > 0 AND je.household_id = ANY($1::bigint[]))
         OR (NOT $6::boolean AND cardinality($2::text[]) > 0 AND upper(btrim(COALESCE(je.plot_code, ''))) = ANY($2::text[]))
       )
       AND (
         NOT $4::boolean
         OR COALESCE(btrim(je.plot_code), '') = ''
         OR upper(btrim(je.plot_code)) = ANY($2::text[])
       )
     ) combined
     ORDER BY sort_date DESC, sort_id DESC
     LIMIT $5`,
    [cleanHhIds, cleanPlots, Boolean(params.canShowAllNames), restrictPlots, limit, strictHh, showVerifierName],
  );

  return normalizeEvidenceMediaRows(res.rows);
}

/**
 * Truy vấn Nhật ký kiểm toán thay đổi bất biến (`immutable_change_logs`) CHỈ dành cho Tầng 3 (`authority`)
 * trong đúng phạm vi địa bàn quản lý.
 */
export async function queryScopedImmutableChangeLogs(
  db: DatabaseService,
  params: {
    lotId?: number | null;
    householdIds: number[];
    plotCodes?: string[];
    unpinnedHouseholdIds?: number[];
    restrictHouseholdLogsToPlots?: boolean;
    canShowActorPersonalName: boolean;
    canReadDraftLabs: boolean;
    limit?: number;
  },
) {
  if (!(await hasPublicTable(db, "immutable_change_logs"))) {
    return [];
  }
  const lotId = params.lotId && params.lotId > 0 ? Number(params.lotId) : null;
  const cleanHhIds = [...new Set(params.householdIds.filter((id) => Number.isFinite(id) && id > 0))];
  const cleanPlots = [...new Set((params.plotCodes ?? []).map((c) => c.trim().toUpperCase()).filter(Boolean))];
  const cleanUnpinnedHh = [
    ...new Set((params.unpinnedHouseholdIds ?? []).filter((id) => Number.isFinite(id) && id > 0)),
  ];
  if (lotId === null && cleanHhIds.length === 0) {
    return [];
  }

  const restrictPlots = Boolean(params.restrictHouseholdLogsToPlots && cleanPlots.length > 0);
  const limit = Math.min(40, Math.max(5, params.limit ?? 25));

  const res = await db.query<{
    id: number;
    occurred_at: Date | string;
    table_name: string;
    record_id: number;
    operation: "UPDATE" | "DELETE";
    household_id: number | null;
    lot_id: number | null;
    plot_code: string | null;
    actor_name: string | null;
    actor_role: string | null;
    changed_fields: string[] | null;
    old_data: Record<string, unknown> | null;
    new_data: Record<string, unknown> | null;
    entry_hash: string;
  }>(
    `SELECT icl.id,
            icl.occurred_at,
            icl.table_name,
            icl.record_id,
            icl.operation,
            icl.household_id,
            icl.lot_id,
            icl.plot_code,
            icl.actor_name,
            icl.actor_role,
            icl.changed_fields,
            icl.old_data,
            icl.new_data,
            icl.entry_hash
     FROM immutable_change_logs icl
     WHERE (
       ($1::bigint IS NOT NULL AND icl.lot_id = $1)
       OR (
         cardinality($2::bigint[]) > 0
         AND icl.household_id = ANY($2::bigint[])
         AND (
           NOT $3::boolean
           OR icl.household_id = ANY($4::bigint[])
           OR icl.plot_code IS NULL
           OR btrim(icl.plot_code) = ''
           OR upper(btrim(icl.plot_code)) = ANY($5::text[])
         )
       )
     )
     AND (
       $6::boolean
       OR icl.table_name <> 'lab_tests'
       OR COALESCE(icl.new_data ->> 'record_status', icl.old_data ->> 'record_status', '') = 'verified'
     )
     ORDER BY icl.occurred_at DESC, icl.id DESC
     LIMIT $7`,
    [
      lotId,
      cleanHhIds,
      restrictPlots,
      cleanUnpinnedHh,
      cleanPlots,
      params.canReadDraftLabs,
      limit,
    ],
  );

  const strippedKeys = new Set([
    "id",
    "qr_token",
    "buyer",
    "coop_code",
    "enterprise_id",
    "contract_id",
    "household_id",
    "pesticide_id",
    "lot_id",
    "latitude",
    "longitude",
    "photo_id",
    "photo_ids",
    "scan_attachment_id",
    "product_image_id",
    "external_verify_url",
    "prev_hash",
    "record_hash",
    "created_at",
    "updated_at",
    "server_recorded_at",
    "entry_delay_hours",
    "edit_count",
    "updated_by_user_id",
    "updated_by_name",
    "updated_by_role",
    "verified_by_user_id",
    "created_by_user_id",
    "household_count",
    ...(params.canShowActorPersonalName ? [] : ["recorder", "verified_by_name", "assessed_by"]),
  ]);

  const tableLabels: Record<string, string> = {
    harvest_lots: "Lô hàng xuất xưởng",
    harvest_contributions: "Sản lượng hộ đóng góp",
    journal_entries: "Nhật ký canh tác",
    spray_records: "Nhật ký phun thuốc",
    lab_tests: "Phiếu kiểm nghiệm",
    plot_season_quotas: "Hạn ngạch đầu vụ",
  };

  const roleLabels: Record<string, string> = {
    admin: "Quản trị viên HTX",
    htx_head: "Trưởng HTX",
    htx_deputy: "Phó HTX",
    support_specialist: "Chuyên viên hệ thống",
    htx_officer: "Cán bộ kỹ thuật HTX",
    inspector: "Cán bộ kiểm tra",
    village_officer: "Cán bộ thôn",
    farmer: "Chủ hộ thành viên",
  };

  const sanitizeSnapshot = (raw: Record<string, unknown> | null): Record<string, unknown> | null => {
    if (!raw || typeof raw !== "object") return null;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(raw)) {
      if (strippedKeys.has(k)) continue;
      out[k] = v;
    }
    return out;
  };

  const formatted: Array<{
    id: number;
    occurredAt: string;
    tableName: string;
    tableLabel: string;
    recordId: number;
    operation: "UPDATE" | "DELETE";
    plotCode: string | null;
    actorLabel: string;
    actorRole: string | null;
    changedFields: string[];
    oldData: Record<string, unknown>;
    newData: Record<string, unknown> | null;
    entryHash: string;
  }> = [];

  for (const row of res.rows) {
    const oldClean = sanitizeSnapshot(row.old_data) ?? {};
    const newClean = row.operation === "DELETE" ? null : (sanitizeSnapshot(row.new_data) ?? {});
    const changedFields =
      row.operation === "DELETE"
        ? Object.keys(oldClean).sort()
        : [...new Set([...Object.keys(oldClean), ...Object.keys(newClean ?? {})])]
            .filter((k) => JSON.stringify(oldClean[k] ?? null) !== JSON.stringify((newClean ?? {})[k] ?? null))
            .sort();
    if (changedFields.length === 0) continue;

    const oldDiff: Record<string, unknown> = {};
    const newDiff: Record<string, unknown> | null = row.operation === "DELETE" ? null : {};
    for (const field of changedFields) {
      oldDiff[field] = oldClean[field] ?? null;
      if (newDiff && newClean) {
        newDiff[field] = newClean[field] ?? null;
      }
    }

    const roleText = row.actor_role ? (roleLabels[row.actor_role] || "Cán bộ quản lý") : "Hệ thống quản trị HTX";
    const actorLabel = params.canShowActorPersonalName
      ? row.actor_name?.trim()
        ? row.actor_role && roleLabels[row.actor_role]
          ? `${row.actor_name.trim()} (${roleLabels[row.actor_role]})`
          : row.actor_name.trim()
        : roleText
      : roleText;

    formatted.push({
      id: Number(row.id),
      occurredAt: new Date(row.occurred_at).toISOString(),
      tableName: row.table_name,
      tableLabel: tableLabels[row.table_name] || row.table_name,
      recordId: Number(row.record_id),
      operation: row.operation,
      plotCode: row.plot_code?.trim() || null,
      actorLabel,
      actorRole: row.actor_role || null,
      changedFields,
      oldData: oldDiff,
      newData: newDiff,
      entryHash: row.entry_hash,
    });
  }

  return formatted;
}
