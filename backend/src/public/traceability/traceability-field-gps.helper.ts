import { createHash } from "node:crypto";
import { forbidden, notFound } from "../../common/errors/app.exception";
import { verifyPlotGpsProximity } from "../../common/geo/plot-proximity";
import { camelRows } from "../../common/sql/rows";
import { hasPublicTable } from "../../common/sql/schema-cache";
import {
  evaluateAccessAndScope,
  hasActiveAuditPassToken,
  recordFailedAuditPassAttempt,
  resolveApprovedAccessGrant,
  resolveEnterprisePlotOrStampScope,
  resolveFieldAuditPass,
} from "./traceability-access.helper";
import { queryScopedInspectionMinutes } from "./traceability-authority-queries.helper";
import { computeMassBalanceSummary } from "./traceability-pillars.helper";
import {
  normalizeEvidenceMediaRows,
  normalizeTraceLookupCode,
  resolveAdminLocation,
  safeFieldPhotoUrlsSql,
} from "./traceability.helpers";
import {
  NEUTRAL_FARMER_ACTOR_LABEL,
  TRACE_ROLE_LABELS_VN,
  type TraceRequestContext,
  type TraceRuntimeDeps,
} from "./traceability.types";

/**
 * Trụ cột 3: Hồ sơ Thẩm định Thực địa tại Vườn (Field Audit Mode) – đầy đủ đa giác GIS thửa đất,
 * hạn ngạch sản lượng, trạng thái cách ly PHI và sổ cái SHA-256 nhưng ẨN TUYỆT ĐỐI CCCD & SĐT cá nhân nông hộ.
 */
export async function buildFieldAuditPlotDossier(
  deps: TraceRuntimeDeps,
  params: {
    plotCode: string;
    qrToken: string | null;
    householdId: number | null;
    householdCode: string | null;
    consentedOwnerName: string | null;
    zoneCode: string;
    villageName: string;
    adminLocation: string;
    variety: string;
    plantedYear: number | null;
    areaHa: number;
    treeCount: number | null;
    status: string;
    sheetNo: string | null;
    parcelNo: string | null;
    centerLat: number | null;
    centerLng: number | null;
    geometryJson: string | null;
    precomputedMassBalance?: {
      publicSummary: {
        seasonYear: number;
        assessedBy: string;
      } | null;
      enterpriseBreakdown: {
        plots: Array<{
          plotCode: string;
          maxQuotaKg: number;
          usedKg: number;
          remainingKg: number;
          utilizationPct: number;
          withinQuota: boolean;
          assessedOn: string | null;
        }>;
      } | null;
    };
  },
) {
  const currentYear = new Date().getFullYear();
  const hasMilestoneTable = await hasPublicTable(deps.db, "care_milestone_declarations");
  const [
    { publicSummary: plotQuotaSummary, enterpriseBreakdown: plotQuotaDetail },
    sprayPhiRes,
    ledgerRes,
    minutesRes,
    lotsRes,
    checkinsRes,
  ] = await Promise.all([
    params.precomputedMassBalance
      ? Promise.resolve(params.precomputedMassBalance)
      : computeMassBalanceSummary(deps.db, {
          seasonYear: currentYear,
          pucCode: params.zoneCode,
          plotCodes: [params.plotCode],
          householdIds: [],
        }),
    deps.db.query<{
      active_safe_on: string | null;
      mrl_all_pass: boolean;
      last_spray_on: string | null;
      pesticide_name: string | null;
      active_ingredient: string | null;
    }>(
      `WITH plot_sprays AS (
         SELECT sr.id,
                sr.sprayed_on,
                sr.isolation_days,
                sr.mrl_status,
                p.name AS pesticide_name,
                p.active_ingredient
         FROM spray_records sr
         JOIN pesticides p ON p.id = sr.pesticide_id
         WHERE upper(btrim(COALESCE(sr.plot_code, ''))) = upper(btrim($1))
            OR ($2::bigint IS NOT NULL AND sr.household_id = $2 AND (sr.plot_code IS NULL OR btrim(sr.plot_code) = ''))
       ),
       agg AS (
         SELECT to_char(
                  MAX(sprayed_on + isolation_days)
                    FILTER (WHERE isolation_days > 0 AND (sprayed_on + isolation_days) > (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date),
                  'YYYY-MM-DD'
                ) AS active_safe_on,
                COALESCE(BOOL_AND(mrl_status = 'pass'), true) AS mrl_all_pass
         FROM plot_sprays
       ),
       latest AS (
         SELECT to_char(sprayed_on, 'YYYY-MM-DD') AS last_spray_on,
                pesticide_name,
                active_ingredient
         FROM plot_sprays
         ORDER BY sprayed_on DESC, id DESC
         LIMIT 1
       )
       SELECT agg.active_safe_on,
              agg.mrl_all_pass,
              latest.last_spray_on,
              latest.pesticide_name,
              latest.active_ingredient
       FROM agg
       LEFT JOIN latest ON true`,
      [params.plotCode, params.householdId],
    ),
    deps.db.query(
      `SELECT entry_on,
              kind,
              activity,
              detail,
              server_recorded_at,
              entry_delay_hours::float8 AS entry_delay_hours,
              is_late_entry,
              record_hash,
              gps_verified,
              gps_distance_m::float8 AS gps_distance_m,
              trust_level,
              trust_flags,
              offline_queued,
              signboard_qr_verified,
              photo_urls
       FROM (
         SELECT to_char(sr.sprayed_on, 'YYYY-MM-DD') AS entry_on,
                'spray'::text AS kind,
                ('Phun BVTV: ' || p.name) AS activity,
                ('Hoạt chất: ' || p.active_ingredient || ' | Liều: ' || sr.dose || ' | PHI: ' || sr.isolation_days || ' ngày') AS detail,
                sr.server_recorded_at,
                sr.entry_delay_hours,
                sr.is_late_entry,
                sr.record_hash,
                COALESCE(sr.gps_verified, false) AS gps_verified,
                sr.gps_distance_m,
                COALESCE(sr.trust_level, 2) AS trust_level,
                COALESCE(sr.trust_flags, '{}'::text[]) AS trust_flags,
                COALESCE(sr.offline_queued, false) AS offline_queued,
                COALESCE(sr.signboard_qr_verified, false) AS signboard_qr_verified,
                ${safeFieldPhotoUrlsSql("sr.photo_ids", "sr.photo_id", hasMilestoneTable)} AS photo_urls,
                sr.sprayed_on AS sort_date,
                sr.id AS sort_id
         FROM spray_records sr
         JOIN pesticides p ON p.id = sr.pesticide_id
         WHERE upper(btrim(COALESCE(sr.plot_code, ''))) = upper(btrim($1))
            OR ($2::bigint IS NOT NULL AND sr.household_id = $2 AND (sr.plot_code IS NULL OR btrim(sr.plot_code) = ''))
         UNION ALL
         SELECT to_char(je.entry_on, 'YYYY-MM-DD') AS entry_on,
                'journal'::text AS kind,
                je.activity,
                je.detail,
                je.server_recorded_at,
                je.entry_delay_hours,
                je.is_late_entry,
                je.record_hash,
                COALESCE(je.gps_verified, false) AS gps_verified,
                je.gps_distance_m,
                COALESCE(je.trust_level, 2) AS trust_level,
                COALESCE(je.trust_flags, '{}'::text[]) AS trust_flags,
                COALESCE(je.offline_queued, false) AS offline_queued,
                COALESCE(je.signboard_qr_verified, false) AS signboard_qr_verified,
                ${safeFieldPhotoUrlsSql("je.photo_ids", "je.photo_id", hasMilestoneTable)} AS photo_urls,
                je.entry_on AS sort_date,
                je.id AS sort_id
         FROM journal_entries je
         WHERE upper(btrim(COALESCE(je.plot_code, ''))) = upper(btrim($1))
            OR ($2::bigint IS NOT NULL AND je.household_id = $2 AND (je.plot_code IS NULL OR btrim(je.plot_code) = ''))
       ) combined
       ORDER BY sort_date DESC, sort_id DESC
       LIMIT 80`,
      [params.plotCode, params.householdId],
    ),
    queryScopedInspectionMinutes(
      deps,
      `im.code,
       to_char(im.held_on, 'YYYY-MM-DD') AS held_on,
       im.location,
       im.officer,
       im.result,
       im.gps_verified,
       im.gps_distance_m::float8 AS gps_distance_m,
       im.record_hash,
       ${safeFieldPhotoUrlsSql("im.photo_ids", "im.photo_id", false)} AS photo_urls`,
      params.householdId ? [params.householdId] : [],
      [params.plotCode],
      40,
    ),
    params.householdId
      ? deps.db.query(
          `SELECT hl.code AS lot_code,
                  hl.qr_token,
                  to_char(hl.harvested_on, 'YYYY-MM-DD') AS harvested_on,
                  hc.weight_kg::float8 AS contributed_kg,
                  hl.market,
                  hl.status
           FROM harvest_contributions hc
           JOIN harvest_lots hl ON hl.id = hc.lot_id
           WHERE (upper(COALESCE(hc.plot_code, '')) = upper($1))
              OR (hc.household_id = $2 AND hc.plot_code IS NULL)
           ORDER BY hl.harvested_on DESC, hl.id DESC
           LIMIT 40`,
          [params.plotCode, params.householdId],
        )
      : Promise.resolve({ rows: [] as Record<string, unknown>[] }),
    (await hasPublicTable(deps.db, "field_gps_checkins"))
      ? deps.db.query(
          `SELECT fc.checked_at,
                  CASE
                    WHEN (u.role = 'farmer' OR (fc.user_id IS NOT NULL AND u.id IS NULL))
                         AND fc.audit_pass_id IS NULL
                         AND NOT (COALESCE(h.public_trace_consent, false) AND h.status = 'qualified')
                      THEN $2::text
                    ELSE fc.actor_label
                  END AS actor_label,
                  fc.inside_polygon,
                  fc.distance_m::float8 AS distance_meters,
                  fc.verified
           FROM field_gps_checkins fc
           LEFT JOIN users u ON u.id = fc.user_id
           LEFT JOIN households h ON h.id = u.household_id
           WHERE upper(fc.plot_code) = upper($1)
           ORDER BY fc.checked_at DESC
           LIMIT 30`,
          [params.plotCode, NEUTRAL_FARMER_ACTOR_LABEL],
        )
      : Promise.resolve({ rows: [] as Record<string, unknown>[] }),
  ]);

  const exactPlotQuota =
    plotQuotaDetail?.plots.find((p) => p.plotCode.toUpperCase() === params.plotCode.toUpperCase()) ?? null;
  const phiSummaryRow = sprayPhiRes.rows[0] ?? null;
  const activeIsolationUntil = phiSummaryRow?.active_safe_on ?? null;
  const mrlAllPass = phiSummaryRow?.mrl_all_pass ?? true;

  return {
    plotProfile: {
      plotCode: params.plotCode,
      qrToken: params.qrToken,
      zoneCode: params.zoneCode,
      householdRefCode: params.householdCode || "Thành viên HTX Cư Né",
      ownerLabel: params.consentedOwnerName || `Hộ thành viên ${params.householdCode || "HTX Cư Né"}`,
      villageName: params.villageName,
      adminLocation: params.adminLocation,
      variety: params.variety,
      plantedYear: params.plantedYear,
      areaHa: params.areaHa,
      treeCount: params.treeCount,
      status: params.status,
      sheetNo: params.sheetNo,
      parcelNo: params.parcelNo,
      centerLat: params.centerLat,
      centerLng: params.centerLng,
      geometryJson: params.geometryJson,
    },
    quota: exactPlotQuota
      ? {
          seasonYear: plotQuotaSummary?.seasonYear ?? currentYear,
          maxQuotaKg: exactPlotQuota.maxQuotaKg,
          usedKg: exactPlotQuota.usedKg,
          remainingKg: exactPlotQuota.remainingKg,
          utilizationPct: exactPlotQuota.utilizationPct,
          withinQuota: exactPlotQuota.withinQuota,
          assessedBy: plotQuotaSummary?.assessedBy ?? "Tổ Giám sát Kỹ thuật UBND Xã Krông Búk",
          assessedOn: exactPlotQuota.assessedOn,
        }
      : null,
    phiSafety: {
      safeToHarvestToday: !activeIsolationUntil && mrlAllPass,
      activeIsolationUntil,
      lastSprayOn: phiSummaryRow?.last_spray_on ?? null,
      lastPesticideName: phiSummaryRow?.pesticide_name ?? null,
      lastActiveIngredient: phiSummaryRow?.active_ingredient ?? null,
      mrlAllPass,
    },
    sealedLedger: normalizeEvidenceMediaRows(ledgerRes.rows),
    inspectionHistory: normalizeEvidenceMediaRows(minutesRes),
    linkedLots: camelRows(lotsRes.rows),
    recentGpsCheckins: camelRows(checkinsRes.rows),
  };
}

/**
 * Đối chứng trực tiếp tọa độ GPS điện thoại của Đoàn thẩm định / Cán bộ với ranh giới đa giác GIS của thửa đất.
 */
export async function verifyLiveFieldGpsFlow(
  deps: TraceRuntimeDeps,
  rawCode: string,
  dto: { latitude: number; longitude: number; accuracyMeters?: number; auditPass?: string },
  ctx: TraceRequestContext,
) {
  const cleanCode = normalizeTraceLookupCode(rawCode);
  if (!cleanCode || cleanCode.length > 128 || !/^[A-Za-z0-9._/-]+$/.test(cleanCode)) {
    throw notFound("Không tìm thấy thửa đất cần đối chứng GPS.");
  }

  const effectivePassCtx = { ...ctx, auditPass: dto.auditPass || ctx.auditPass };
  const allowHumanCodeLookup =
    Boolean(ctx.user) || (await hasActiveAuditPassToken(deps, effectivePassCtx));

  const [hasPlots, hasSignboards] = await Promise.all([
    hasPublicTable(deps.db, "plots"),
    hasPublicTable(deps.db, "plot_signboard_tokens"),
  ]);

  let resolvedPlot: {
    plotCode: string;
    plotQrToken: string | null;
    zoneCode: string;
    rawZoneCode: string | null;
    householdId: number | null;
    villageId: number | null;
    villageName: string | null;
  } | null = null;

  if (hasPlots) {
    const pRes = await deps.db.query<{
      code: string;
      qr_token: string | null;
      zone_code: string | null;
      household_id: number | null;
      village_id: number | null;
      village: string | null;
    }>(
      allowHumanCodeLookup
        ? `SELECT p.code, COALESCE(p.qr_token, pst.qr_token) AS qr_token, COALESCE(p.zone_code, pst.zone_code) AS zone_code, p.household_id, h.village_id, COALESCE(p.village, v.name) AS village
           FROM plots p
           LEFT JOIN plot_signboard_tokens pst ON upper(pst.plot_code) = upper(p.code)
           LEFT JOIN households h ON h.id = p.household_id
           LEFT JOIN villages v ON v.id = h.village_id
           WHERE p.qr_token = $1 OR pst.qr_token = $1 OR upper(p.code) = upper($1)
           ORDER BY (p.qr_token = $1 OR pst.qr_token = $1) DESC
           LIMIT 1`
        : `SELECT p.code, COALESCE(p.qr_token, pst.qr_token) AS qr_token, COALESCE(p.zone_code, pst.zone_code) AS zone_code, p.household_id, h.village_id, COALESCE(p.village, v.name) AS village
           FROM plots p
           LEFT JOIN plot_signboard_tokens pst ON upper(pst.plot_code) = upper(p.code)
           LEFT JOIN households h ON h.id = p.household_id
           LEFT JOIN villages v ON v.id = h.village_id
           WHERE p.qr_token = $1 OR pst.qr_token = $1
           LIMIT 1`,
      [cleanCode],
    );
    if (pRes.rows[0]) {
      const cleanZone = pRes.rows[0].zone_code?.trim() || null;
      resolvedPlot = {
        plotCode: pRes.rows[0].code,
        plotQrToken: pRes.rows[0].qr_token,
        zoneCode: cleanZone || "",
        rawZoneCode: cleanZone,
        householdId: pRes.rows[0].household_id !== null ? Number(pRes.rows[0].household_id) : null,
        villageId: pRes.rows[0].village_id !== null ? Number(pRes.rows[0].village_id) : null,
        villageName: pRes.rows[0].village,
      };
    }
  }

  if (!resolvedPlot && hasSignboards) {
    const sbRes = await deps.db.query<{
      plot_code: string;
      qr_token: string | null;
      zone_code: string | null;
      household_id: number | null;
      village_id: number | null;
      village_name: string | null;
    }>(
      allowHumanCodeLookup
        ? `SELECT pst.plot_code, pst.qr_token, pst.zone_code, pst.household_id, h.village_id, COALESCE(pst.village_name, v.name) AS village_name
           FROM plot_signboard_tokens pst
           LEFT JOIN households h ON h.id = pst.household_id
           LEFT JOIN villages v ON v.id = h.village_id
           WHERE pst.qr_token = $1 OR upper(pst.plot_code) = upper($1)
           ORDER BY (pst.qr_token = $1) DESC
           LIMIT 1`
        : `SELECT pst.plot_code, pst.qr_token, pst.zone_code, pst.household_id, h.village_id, COALESCE(pst.village_name, v.name) AS village_name
           FROM plot_signboard_tokens pst
           LEFT JOIN households h ON h.id = pst.household_id
           LEFT JOIN villages v ON v.id = h.village_id
           WHERE pst.qr_token = $1
           LIMIT 1`,
      [cleanCode],
    );
    if (sbRes.rows[0]) {
      const cleanZone = sbRes.rows[0].zone_code?.trim() || null;
      resolvedPlot = {
        plotCode: sbRes.rows[0].plot_code,
        plotQrToken: sbRes.rows[0].qr_token,
        zoneCode: cleanZone || "",
        rawZoneCode: cleanZone,
        householdId: sbRes.rows[0].household_id !== null ? Number(sbRes.rows[0].household_id) : null,
        villageId: sbRes.rows[0].village_id !== null ? Number(sbRes.rows[0].village_id) : null,
        villageName: sbRes.rows[0].village_name,
      };
    }
  }

  if (!resolvedPlot) {
    if (effectivePassCtx.auditPass?.trim() && !allowHumanCodeLookup) {
      recordFailedAuditPassAttempt(deps.accessState, ctx.ip);
    }
    throw notFound("Không tìm thấy hồ sơ thửa đất tương ứng để đối chứng tọa độ GPS.");
  }

  const adminLocation = resolveAdminLocation(resolvedPlot.villageName, resolvedPlot.zoneCode);
  const realZones = resolvedPlot.rawZoneCode ? [resolvedPlot.rawZoneCode] : [];
  const tempGrant = await resolveApprovedAccessGrant(
    deps,
    effectivePassCtx,
    {
      scannedCode: cleanCode,
      targetKind: "plot",
      canonicalCodes: [resolvedPlot.plotCode, resolvedPlot.plotQrToken],
      resolvedLotCode: null,
      pucCode: resolvedPlot.zoneCode,
      distinctZoneCodes: realZones,
    },
    true,
  );
  const passCheck = tempGrant?.matchedViaToken
    ? null
    : await resolveFieldAuditPass(
        deps,
        effectivePassCtx,
        resolvedPlot.zoneCode,
        cleanCode,
        null,
        true,
        realZones,
      );

  let linkedEnterpriseId: number | null = null;
  let linkedCoopCode = "HTX-CUNE";
  const lotScopeRes = await deps.db.query<{ enterprise_id: number | null; coop_code: string | null }>(
    `SELECT hl.enterprise_id, hl.coop_code
     FROM harvest_contributions hc
     JOIN harvest_lots hl ON hl.id = hc.lot_id
     WHERE hl.status <> 'revoked'
       AND (
         upper(btrim(COALESCE(hc.plot_code, ''))) = upper(btrim($1))
         OR ($2::bigint IS NOT NULL AND hc.household_id = $2 AND COALESCE(btrim(hc.plot_code), '') = '')
       )
     ORDER BY (CASE WHEN upper(btrim(COALESCE(hc.plot_code, ''))) = upper(btrim($1)) THEN 0 ELSE 1 END),
              hl.harvested_on DESC, hc.id DESC
     LIMIT 1`,
    [resolvedPlot.plotCode, resolvedPlot.householdId],
  );
  if (lotScopeRes.rows[0]) {
    linkedEnterpriseId =
      lotScopeRes.rows[0].enterprise_id !== null ? Number(lotScopeRes.rows[0].enterprise_id) : null;
    if (lotScopeRes.rows[0].coop_code) {
      linkedCoopCode = lotScopeRes.rows[0].coop_code;
    }
  }
  const effectiveEnterpriseId = await resolveEnterprisePlotOrStampScope(deps.db, {
    user: ctx.user,
    householdId: resolvedPlot.householdId,
    plotCode: resolvedPlot.plotCode,
    linkedLotEnterpriseId: linkedEnterpriseId,
    pucCode: resolvedPlot.zoneCode,
  });

  const roleAccess = evaluateAccessAndScope(ctx, {
    targetKind: "plot",
    enterpriseId: effectiveEnterpriseId,
    coopCode: linkedCoopCode,
    villageIds: resolvedPlot.villageId ? [resolvedPlot.villageId] : [],
    adminLocations: [adminLocation],
  });
  const isOwnerFarmer =
    ctx.user?.role === "farmer" &&
    ctx.user.householdId !== null &&
    ctx.user.householdId !== undefined &&
    resolvedPlot.householdId !== null &&
    Number(ctx.user.householdId) === Number(resolvedPlot.householdId);
  const canSeeExactPlotGis =
    Boolean(passCheck?.active) ||
    Boolean(tempGrant?.active) ||
    (roleAccess.viewerTier === "authority" && roleAccess.staffInScope) ||
    isOwnerFarmer;
  const authorized =
    canSeeExactPlotGis || (roleAccess.viewerTier !== "public" && roleAccess.staffInScope);

  if (!authorized) {
    throw forbidden(
      passCheck?.invalidReason ||
        "Cần Thẻ Đoàn Thẩm định Thực địa đang hiệu lực hoặc tài khoản đối tác / cán bộ quản lý trong phạm vi để đối chứng tọa độ GPS thửa đất.",
    );
  }

  const gps = await verifyPlotGpsProximity(
    deps.db,
    resolvedPlot.plotCode,
    dto.latitude,
    dto.longitude,
    dto.accuracyMeters ?? null,
  );

  let farmerConsented = false;
  if (!passCheck?.active && ctx.user?.role === "farmer" && ctx.user.householdId) {
    const consentRes = await deps.db.query<{ public_trace_consent: boolean | null; status: string | null }>(
      "SELECT public_trace_consent, status FROM households WHERE id = $1",
      [Number(ctx.user.householdId)],
    );
    const hh = consentRes.rows[0];
    farmerConsented = Boolean(hh?.public_trace_consent) && hh?.status === "qualified";
  }

  // Chủ hộ chưa đồng ý công khai: lưu nhãn trung tính, không ghi họ tên vào nhật ký đối chứng GPS.
  const actorLabel = passCheck?.active
    ? `${passCheck.delegationName}, mã ${passCheck.code}`
    : ctx.user
      ? ctx.user.role === "farmer" && !farmerConsented
        ? NEUTRAL_FARMER_ACTOR_LABEL
        : `${TRACE_ROLE_LABELS_VN[ctx.user.role] || "Cán bộ"} ${ctx.user.fullName}`
      : "Đoàn Thẩm định Thực địa";

  const checkedAt = new Date().toISOString();
  const ipHash = createHash("sha256")
    .update(`puc-gps-v1:${ctx.ip || "local"}:${(ctx.userAgent || "").slice(0, 64)}`)
    .digest("hex")
    .slice(0, 24);

  if (await hasPublicTable(deps.db, "field_gps_checkins")) {
    await deps.db.query(
      `INSERT INTO field_gps_checkins
         (plot_code, audit_pass_id, user_id, actor_label, latitude, longitude, accuracy_m, inside_polygon, distance_m, verified, ip_hash)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [
        resolvedPlot.plotCode,
        passCheck?.active ? passCheck.id ?? null : null,
        ctx.user?.id ?? null,
        actorLabel,
        dto.latitude,
        dto.longitude,
        dto.accuracyMeters ?? null,
        gps.insidePolygon,
        gps.distanceMeters,
        gps.verified,
        ipHash,
      ],
    );
  }

  return {
    verified: gps.verified,
    insidePolygon: canSeeExactPlotGis ? gps.insidePolygon : null,
    distanceMeters: canSeeExactPlotGis ? gps.distanceMeters : null,
    accuracyMeters: dto.accuracyMeters ?? null,
    plotCode: resolvedPlot.plotCode,
    zoneCode: resolvedPlot.zoneCode,
    centerLat: canSeeExactPlotGis ? gps.centerLat : null,
    centerLng: canSeeExactPlotGis ? gps.centerLng : null,
    actorLabel,
    checkedAt,
  };
}
