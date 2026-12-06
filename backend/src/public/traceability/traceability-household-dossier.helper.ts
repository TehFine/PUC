import { camelRow, camelRows, publicAttachmentUrlSql } from "../../common/sql/rows";
import { hasPublicColumn, hasPublicTable } from "../../common/sql/schema-cache";
import {
  buildAccessControlPayload,
  buildOfficerHouseholdFilter,
  elevateAccessWithGrant,
  evaluateAccessAndScope,
  isInScopeAuthorityStaff,
  recordScanAndVerify,
  resolveApprovedAccessGrant,
  resolveEnterprisePlotOrStampScope,
  resolveFieldAuditPass,
  resolveSensitiveTracePermissions,
} from "./traceability-access.helper";
import {
  queryCommuneLotContributions,
  queryLatestApprovedOn,
  queryLatestScopedMinute,
  queryScopedImmutableChangeLogs,
  queryScopedInspectionMinutes,
  queryScopedViolations,
  queryTier2CultivationEvidence,
} from "./traceability-authority-queries.helper";
import {
  buildGovernancePayload,
  computeLedgerIntegritySummary,
  computeMassBalanceSummary,
  resolveCoarseZoneMap,
  resolveLiveZoneAndPackhouseStatus,
} from "./traceability-pillars.helper";
import {
  buildFiveStepTimeline,
  maskFarmerPhone,
  maxIsoDate,
  normalizeEvidenceMediaRows,
  normalizeKrongBukAdminText,
  resolveAdminLocation,
  safeFieldPhotoUrlsSql,
  toIsoDateOnly,
} from "./traceability.helpers";
import {
  DEFAULT_COOP_NAME,
  TIER_RANK,
  type TraceFarmerProfile,
  type TraceRequestContext,
  type TraceResponse,
  type TraceRuntimeDeps,
} from "./traceability.types";

/**
 * Xây dựng phản hồi 3 cấp cho Hồ sơ Nông hộ Liên kết khi tra cứu theo Mã hộ (`households.code`):
 * - Hiển thị thẻ định danh nông hộ trên khổ A4 (kèm ảnh profile khi được phép), lịch sử đóng góp sản lượng
 *   trong các lô hàng đã ghi nhận trên địa bàn xã, và hình ảnh minh chứng quá trình canh tác phân quyền theo 3 cấp.
 */
export async function buildHouseholdTraceResponse(
  deps: TraceRuntimeDeps,
  params: {
    cleanCode: string;
    rawHouseholdRow: Record<string, unknown>;
    hasPlots: boolean;
    hasSignboards: boolean;
    ctx: TraceRequestContext;
  },
): Promise<TraceResponse> {
  const { cleanCode, hasPlots, hasSignboards, ctx } = params;
  const raw = camelRow<Record<string, unknown>>(params.rawHouseholdRow);
  const householdId = Number(raw.id);
  const householdCode = String(raw.code);
  const householdStatus = String(raw.status || "pending");
  const isSuspended = householdStatus === "violation";
  const isDraftOrUnverified = householdStatus === "pending";
  const hasConsent = Boolean(raw.publicTraceConsent) && householdStatus === "qualified";

  let hhPlots: Array<{
    code: string;
    qr_token: string | null;
    zone_code: string | null;
    sheet_no: string | null;
    parcel_no: string | null;
    variety: string | null;
    planted_year: number | null;
    area_ha: number;
    tree_count: number | null;
    status: string;
    source: string | null;
    geometry_json: string | null;
    lat: number | null;
    lng: number | null;
  }> = [];

  if (hasPlots) {
    hhPlots = (
      await deps.db.query<{
        code: string;
        qr_token: string | null;
        zone_code: string | null;
        sheet_no: string | null;
        parcel_no: string | null;
        variety: string | null;
        planted_year: number | null;
        area_ha: number;
        tree_count: number | null;
        status: string;
        source: string | null;
        geometry_json: string | null;
        lat: number | null;
        lng: number | null;
      }>(
        `SELECT p.code,
                ${hasSignboards ? "COALESCE(p.qr_token, pst.qr_token)" : "p.qr_token"} AS qr_token,
                ${hasSignboards ? "COALESCE(p.zone_code, pst.zone_code)" : "p.zone_code"} AS zone_code,
                p.sheet_no,
                p.parcel_no,
                ${hasSignboards ? "COALESCE(p.variety, pst.variety)" : "p.variety"} AS variety,
                ${hasSignboards ? "COALESCE(p.planted_year, pst.planted_year)" : "p.planted_year"} AS planted_year,
                COALESCE(p.area_ha, 0)::float8 AS area_ha,
                ${hasSignboards ? "COALESCE(p.tree_count, pst.tree_count)" : "p.tree_count"} AS tree_count,
                p.status,
                p.source,
                ST_AsGeoJSON(p.geom) AS geometry_json,
                ST_Y(ST_Centroid(p.geom))::float8 AS lat,
                ST_X(ST_Centroid(p.geom))::float8 AS lng
         FROM plots p
         ${hasSignboards ? "LEFT JOIN plot_signboard_tokens pst ON upper(pst.plot_code) = upper(p.code)" : ""}
         WHERE p.household_id = $1
         ORDER BY (p.status = 'approved') DESC, p.id ASC`,
        [householdId],
      )
    ).rows;
  }

  if (hhPlots.length === 0 && hasSignboards) {
    hhPlots = (
      await deps.db.query<{
        code: string;
        qr_token: string | null;
        zone_code: string | null;
        sheet_no: string | null;
        parcel_no: string | null;
        variety: string | null;
        planted_year: number | null;
        area_ha: number;
        tree_count: number | null;
        status: string;
        source: string | null;
        geometry_json: string | null;
        lat: number | null;
        lng: number | null;
      }>(
        `SELECT pst.plot_code AS code,
                pst.qr_token,
                pst.zone_code,
                NULL::text AS sheet_no,
                NULL::text AS parcel_no,
                pst.variety,
                pst.planted_year,
                COALESCE(pst.area_ha, 0)::float8 AS area_ha,
                pst.tree_count,
                CASE
                  WHEN $2::text = 'violation' THEN 'violation'
                  WHEN $2::text = 'pending' THEN 'pending'
                  ELSE 'approved'
                END AS status,
                'signboard'::text AS source,
                pst.geometry_json,
                pst.center_lat::float8 AS lat,
                pst.center_lng::float8 AS lng
         FROM plot_signboard_tokens pst
         WHERE pst.household_id = $1
         ORDER BY pst.plot_code ASC`,
        [householdId, householdStatus],
      )
    ).rows;
  }

  const hhPlotCodes = hhPlots.map((p) => p.code).filter(Boolean);
  const hasPlotViolation = hhPlots.some((p) => p.status === "violation");
  const effectiveSuspended = isSuspended || hasPlotViolation;
  const distinctZones = [
    ...new Set(hhPlots.map((p) => (p.zone_code ? p.zone_code.trim() : "")).filter(Boolean)),
  ];
  const derivedZone = householdCode.replace(/-(?:H|T)\d+$/i, "");
  const validDerivedHhZone =
    derivedZone && derivedZone !== householdCode && /^(?:VN-|66-PUC-)/i.test(derivedZone)
      ? derivedZone
      : null;
  const primaryPucCode = distinctZones[0] || validDerivedHhZone || "";
  const defaultHhCommune =
    /ea\s*kh[aă]l|ea\s*k'?s[oô]/i.test(String(raw.villageName || "")) ||
    /^66-PUC-SR0001-/i.test(primaryPucCode)
      ? "Xã Ea Khăl"
      : "Xã Krông Búk";
  const villageName = normalizeKrongBukAdminText(String(raw.villageName || defaultHhCommune));
  const adminLocation = resolveAdminLocation(villageName, primaryPucCode);
  const varietiesDisplay = [
    ...new Set(hhPlots.map((p) => (p.variety ? p.variety.trim() : "")).filter(Boolean)),
  ].join(", ");
  const computedAreaHa =
    hhPlots.length > 0
      ? Number(hhPlots.reduce((sum, p) => sum + Number(p.area_ha || 0), 0).toFixed(2))
      : Number(raw.areaHa || 0);
  const plotsWithTrees = hhPlots.filter(
    (p) => p.tree_count !== null && p.tree_count !== undefined && Number(p.tree_count) > 0,
  );
  const computedTrees: number | null =
    plotsWithTrees.length > 0
      ? plotsWithTrees.reduce((sum, p) => sum + Number(p.tree_count), 0)
      : null;
  const computedPlotCount = Math.max(hhPlots.length, Number(raw.plotCount || 0));

  const [latestLotRes, latestMinute] = await Promise.all([
    deps.db.query(
      `SELECT hl.id, hl.code, hl.qr_token, hl.enterprise_id, hl.coop_code, hl.harvested_on, hl.packed_on, hl.exported_on,
              hl.weight_tons::float8 AS weight_tons, hl.market, hl.status,
              hl.packhouse_code, COALESCE(hl.packhouse_name, e.name) AS packhouse_name,
              COALESCE(hl.packhouse_address, e.address) AS packhouse_address,
              hl.phytosanitary_cert_no, hl.phytosanitary_issued_on,
              hl.grade_a_pct::float8 AS grade_a_pct, hl.grade_b_pct::float8 AS grade_b_pct, hl.grade_c_pct::float8 AS grade_c_pct,
              hl.avg_brix::float8 AS avg_brix, hl.treatment_method, hl.transporter, hl.vehicle_plate,
              hl.temperature_c::float8 AS temperature_c, hl.departed_at, hl.estimated_arrival,
              hc.weight_kg::float8 AS contributed_kg
       FROM harvest_contributions hc
       JOIN harvest_lots hl ON hl.id = hc.lot_id
       LEFT JOIN enterprises e ON e.id = hl.enterprise_id
       WHERE hl.status <> 'revoked'
         AND hc.household_id = $1
       ORDER BY hl.harvested_on DESC NULLS LAST, hc.id DESC
       LIMIT 1`,
      [householdId],
    ),
    queryLatestScopedMinute(deps, [householdId], hhPlotCodes),
  ]);

  const linkedLot = latestLotRes.rows[0] ? camelRow<Record<string, unknown>>(latestLotRes.rows[0]) : null;
  const resolvedLinkedLotCode = linkedLot ? String(linkedLot.code) : null;
  const effectiveEnterpriseId = await resolveEnterprisePlotOrStampScope(deps.db, {
    user: ctx.user,
    householdId,
    plotCode: null,
    linkedLotEnterpriseId: linkedLot?.enterpriseId ? Number(linkedLot.enterpriseId) : null,
    pucCode: primaryPucCode,
  });

  const hhCoopCode = linkedLot?.coopCode ? String(linkedLot.coopCode) : "HTX-CUNE";
  const hhRealZones =
    distinctZones.length > 0 ? distinctZones : validDerivedHhZone ? [validDerivedHhZone] : [];
  const baseAccess = evaluateAccessAndScope(ctx, {
    targetKind: "household",
    enterpriseId: effectiveEnterpriseId,
    coopCode: hhCoopCode,
    villageIds: raw.villageId !== null && raw.villageId !== undefined ? [Number(raw.villageId)] : [],
    adminLocations: [adminLocation],
  });
  const temporaryGrant = await resolveApprovedAccessGrant(
    deps,
    ctx,
    {
      scannedCode: cleanCode,
      targetKind: "household",
      canonicalCodes: [householdCode],
      resolvedLotCode: null,
      pucCode: primaryPucCode,
      coopCode: hhCoopCode,
      distinctZoneCodes: hhRealZones,
    },
    true,
  );
  const access = elevateAccessWithGrant(baseAccess, ctx, temporaryGrant);
  const viewerTier = access.viewerTier;
  const isFullAuthorityStaff = isInScopeAuthorityStaff(ctx.user, access);
  const { canReadDraftLabs, canReadViolations } = resolveSensitiveTracePermissions(
    viewerTier,
    ctx.user,
    access,
  );
  const verifiedLabClause = canReadDraftLabs ? "" : "AND record_status = 'verified'";

  const initialHhPhcCode = String(linkedLot?.packhouseCode || "").trim();

  const [labTestsRes, live, coarseMap] = await Promise.all([
    deps.db.query(
      `SELECT code, plot_code, sampled_on, cd_mg_kg::float8 AS cd_mg_kg, yellow_o_positive,
              residue_mg_kg::float8 AS residue_mg_kg, chlorpyrifos_mg_kg::float8 AS chlorpyrifos_mg_kg,
              result, lab, lab_accreditation_code, external_verify_code, external_verify_url,
              ${publicAttachmentUrlSql("scan_attachment_id")} AS scan_url
       FROM lab_tests
       WHERE household_id = $1
       ${verifiedLabClause}
       ORDER BY sampled_on DESC, id DESC
       LIMIT 6`,
      [householdId],
    ),
    resolveLiveZoneAndPackhouseStatus(deps.db, {
      pucCode: primaryPucCode,
      enterpriseId: linkedLot?.enterpriseId ? Number(linkedLot.enterpriseId) : null,
      packhouseCode: initialHhPhcCode,
      hasPlotOrHouseholdViolation: effectiveSuspended,
      hasPendingSource: isDraftOrUnverified,
    }),
    resolveCoarseZoneMap(deps.db, hasPlots, primaryPucCode, adminLocation),
  ]);
  const packhouseName = String(linkedLot?.packhouseName || live.enterpriseName || "").trim();
  const packhouseCode = String(linkedLot?.packhouseCode || live.enterprisePackhouseCode || "").trim();
  const rawHhPhcAddress = String(linkedLot?.packhouseAddress || live.enterpriseAddress || "").trim();
  const packhouseAddress = rawHhPhcAddress ? normalizeKrongBukAdminText(rawHhPhcAddress) : "";

  const pucStatus = live.pucStatus;
  const hasRealtimeSuspension =
    live.pucStatus === "suspended" ||
    live.pucStatus === "revoked" ||
    live.packhouseStatus !== "active";

  const [verification, fieldAuditPass] = await Promise.all([
    recordScanAndVerify(deps, {
      scannedCode: cleanCode,
      canonicalKey: householdCode,
      resolvedLotCode: resolvedLinkedLotCode,
      traceUnit: "puc_zone",
      isRevoked: effectiveSuspended,
      hasRealtimeSuspension,
      access,
      ctx,
    }),
    temporaryGrant?.matchedViaToken
      ? Promise.resolve(null)
      : resolveFieldAuditPass(
          deps,
          ctx,
          primaryPucCode,
          cleanCode,
          resolvedLinkedLotCode,
          true,
          hhRealZones,
        ),
  ]);

  const rawLabs = camelRows<{
    code: string;
    plotCode: string;
    sampledOn: string;
    cdMgKg: number;
    yellowOPositive: boolean;
    residueMgKg: number;
    chlorpyrifosMgKg: number | null;
    result: string;
    lab: string;
    labAccreditationCode: string | null;
    externalVerifyCode: string | null;
    externalVerifyUrl: string | null;
    scanUrl: string | null;
  }>(labTestsRes.rows);
  const latestLab = rawLabs[0] ?? null;

  const harvestedOn = toIsoDateOnly(linkedLot?.harvestedOn);
  const packedOn = toIsoDateOnly(linkedLot?.packedOn);
  const exportedOn = toIsoDateOnly(linkedLot?.exportedOn);
  const lastInspectionOn = toIsoDateOnly(latestMinute?.held_on);
  const latestMinuteCode = latestMinute?.code ?? null;
  const latestMinuteOfficer = latestMinute?.officer ?? null;
  const seasonYear = harvestedOn
    ? Number(harvestedOn.slice(0, 4)) || new Date().getFullYear()
    : new Date().getFullYear();

  const isOwnerFarmer =
    ctx.user?.role === "farmer" &&
    ctx.user.householdId !== null &&
    ctx.user.householdId !== undefined &&
    Number(ctx.user.householdId) === householdId;
  const isHtxOfficerInScope = ctx.user?.role === "htx_officer" && access.staffInScope;
  const staffHhOfficerFilter = buildOfficerHouseholdFilter(ctx.user);
  const hhInStaffScope =
    !staffHhOfficerFilter ||
    staffHhOfficerFilter({
      villageId: raw.villageId !== null && raw.villageId !== undefined ? Number(raw.villageId) : null,
      adminLocations: [adminLocation],
    });
  const officerFilter =
    temporaryGrant?.active && temporaryGrant.grantedTier === "authority"
      ? null
      : staffHhOfficerFilter;
  const householdVisibleToOfficer =
    !officerFilter ||
    officerFilter({
      villageId: raw.villageId !== null && raw.villageId !== undefined ? Number(raw.villageId) : null,
      adminLocations: [adminLocation],
    });
  const isExplicitPublicHhView = ctx.requestedView?.trim().toLowerCase() === "public";
  const canShowOwnerHhFields = !isExplicitPublicHhView && isOwnerFarmer;
  const canShowHhRawPii = viewerTier !== "public" && isFullAuthorityStaff && hhInStaffScope;
  const canViewFarmerIdentity =
    hasConsent ||
    canShowOwnerHhFields ||
    (viewerTier !== "public" && isHtxOfficerInScope) ||
    canShowHhRawPii;
  const canSeePlotCodes =
    TIER_RANK[viewerTier] >= TIER_RANK.enterprise ||
    Boolean(fieldAuditPass?.active) ||
    canShowOwnerHhFields;

  const [integritySeal, massBalance, lastCareRes, communeLotContributions, approvedOn] =
    await Promise.all([
      computeLedgerIntegritySummary(deps, [householdId], hhPlotCodes, harvestedOn),
      computeMassBalanceSummary(deps.db, {
        seasonYear,
        pucCode: primaryPucCode,
        lotId: linkedLot?.id ? Number(linkedLot.id) : null,
        thisLotWeightKg: linkedLot?.contributedKg ? Number(linkedLot.contributedKg) : 0,
        plotCodes: hhPlotCodes,
        householdIds: [householdId],
      }),
      deps.db.query<{ last_care_on: Date | string | null }>(
        `SELECT GREATEST(
           (SELECT MAX(je.entry_on) FROM journal_entries je WHERE je.household_id = $1),
           (SELECT MAX(sr.sprayed_on) FROM spray_records sr WHERE sr.household_id = $1)
         ) AS last_care_on`,
        [householdId],
      ),
      queryCommuneLotContributions(deps.db, {
        householdId,
        plotCode: null,
        viewerUser: ctx.user,
        canSeePlotCodes,
      }),
      queryLatestApprovedOn(deps.db, householdId, null),
    ]);
  const lastCareOn = toIsoDateOnly(lastCareRes.rows[0]?.last_care_on);

  const phytoCertNo = linkedLot?.phytosanitaryCertNo ? String(linkedLot.phytosanitaryCertNo) : null;
  const governance = await buildGovernancePayload(deps.db, {
    pucCode: primaryPucCode,
    cooperativeName: DEFAULT_COOP_NAME,
    participatingHouseholdCount: 1,
    totalSealedRecords: integritySeal.totalSealedRecords,
    onTimePct: integritySeal.onTimePct,
    chainVerified: integritySeal.chainVerified,
    lastInspectionOn,
    latestMinuteCode,
    latestMinuteOfficer,
    adminLocation,
    latestLab: latestLab
      ? {
          code: latestLab.code,
          lab: latestLab.lab,
          sampledOn: toIsoDateOnly(latestLab.sampledOn),
          result: latestLab.result,
          labAccreditationCode: latestLab.labAccreditationCode,
        }
      : null,
    phytoCertNo,
  });

  const timeline = buildFiveStepTimeline({
    pucCode: primaryPucCode,
    pucStatus,
    packhouseStatus: live.packhouseStatus,
    lastFarmCheckOn: lastInspectionOn,
    harvestedOn,
    packedOn,
    packhouseName,
    packhouseCode,
    latestLabOn: toIsoDateOnly(latestLab?.sampledOn),
    latestLabName: latestLab?.lab ?? null,
    latestLabResult: latestLab?.result ?? null,
    exportedOn,
    lotStatus: effectiveSuspended ? "revoked" : linkedLot ? String(linkedLot.status) : "sampling",
    market: String(linkedLot?.market || "Xuất khẩu chính ngạch & Nội địa"),
  });

  let enterpriseData: Record<string, unknown> | undefined;
  if (TIER_RANK[viewerTier] >= TIER_RANK.enterprise || fieldAuditPass?.active || canShowOwnerHhFields) {
    const tier2EvidenceLogs =
      viewerTier !== "authority"
        ? await queryTier2CultivationEvidence(deps.db, {
            householdIds: [householdId],
            plotCodes: hhPlotCodes,
            restrictToPlotCodes: false,
            canShowAllNames: canViewFarmerIdentity,
            limit: 25,
          })
        : undefined;
    enterpriseData = {
      sourceZones: [
        {
          zoneCode: primaryPucCode,
          villageName,
          householdCount: 1,
          areaHa: computedAreaHa,
          weightKg: communeLotContributions.totalContributedKg,
          sharePct: 100,
          status: pucStatus === "active" ? "Đủ điều kiện" : "Cần rà soát",
        },
      ],
      totalSourceWeightKg: communeLotContributions.totalContributedKg,
      massBalance: massBalance.enterpriseBreakdown,
      ...(tier2EvidenceLogs ? { evidenceLogs: tier2EvidenceLogs } : {}),
      fieldAuditSourcePlots: hhPlots.slice(0, 12).map((p) => ({
        plotCode: p.code,
        qrToken: p.qr_token,
        zoneCode: p.zone_code || primaryPucCode,
        variety: p.variety || varietiesDisplay,
        areaHa: p.area_ha,
        status: p.status,
      })),
      detailedLabTests: rawLabs.map((lt) => ({
        code: lt.code,
        zoneCode: primaryPucCode,
        sampledOn: toIsoDateOnly(lt.sampledOn) || lt.sampledOn,
        lab: lt.lab,
        labAccreditationCode: lt.labAccreditationCode,
        externalVerifyCode: lt.externalVerifyCode,
        externalVerifyUrl: lt.externalVerifyUrl,
        cdMgKg: lt.cdMgKg,
        cdThresholdMgKg: 0.05,
        yellowOPositive: lt.yellowOPositive,
        residueMgKg: lt.residueMgKg,
        residueThresholdMgKg: 0.1,
        chlorpyrifosMgKg: lt.chlorpyrifosMgKg,
        result: lt.result,
        scanUrl: lt.scanUrl,
      })),
      packingSpecs: null,
    };
  }

  let authorityData: Record<string, unknown> | undefined;
  if (viewerTier === "authority" && householdVisibleToOfficer) {
    const [hasMilestoneTable, hasJournalVerifyCol, hasSprayVerifyCol] = await Promise.all([
      hasPublicTable(deps.db, "care_milestone_declarations"),
      hasPublicColumn(deps.db, "journal_entries", "verification_status"),
      hasPublicColumn(deps.db, "spray_records", "verification_status"),
    ]);
    const safeHhName =
      canShowHhRawPii || hasConsent
        ? String(raw.name || "Chưa cập nhật")
        : `Hộ thành viên ${householdCode}`;
    const hhSrVerifyCols = hasSprayVerifyCol
      ? `COALESCE(sr.verification_status, 'self_declared') AS verification_status,
         sr.verified_at,
         CASE WHEN COALESCE(sr.verification_status, 'self_declared') = 'verified'
           THEN CASE WHEN $4::boolean THEN COALESCE(NULLIF(btrim(sr.verified_by_name), ''), 'Ban Kỹ thuật HTX') ELSE 'Ban Kỹ thuật HTX' END
           ELSE NULL END AS verified_by_name`
      : `'self_declared'::text AS verification_status, NULL::timestamptz AS verified_at, NULL::text AS verified_by_name`;
    const hhJeVerifyCols = hasJournalVerifyCol
      ? `COALESCE(je.verification_status, 'self_declared') AS verification_status,
         je.verified_at,
         CASE WHEN COALESCE(je.verification_status, 'self_declared') = 'verified'
           THEN CASE WHEN $4::boolean THEN COALESCE(NULLIF(btrim(je.verified_by_name), ''), 'Ban Kỹ thuật HTX') ELSE 'Ban Kỹ thuật HTX' END
           ELSE NULL END AS verified_by_name`
      : `'self_declared'::text AS verification_status, NULL::timestamptz AS verified_at, NULL::text AS verified_by_name`;
    const [diariesRes, minutesRows, violationRows, immutableChangeLogs] = await Promise.all([
      deps.db.query(
        `SELECT entry_on, plot_code, activity, detail, recorder, household_name, kind, mrl_status, isolation_days,
                server_recorded_at, entry_delay_hours::float8 AS entry_delay_hours, is_late_entry, record_hash,
                gps_verified, gps_distance_m::float8 AS gps_distance_m,
                trust_level, trust_flags, offline_queued, signboard_qr_verified,
                verification_status, verified_at, verified_by_name, photo_urls
         FROM (
           SELECT sr.sprayed_on AS entry_on,
                  COALESCE(sr.plot_code, '') AS plot_code,
                  ('Phun thuốc BVTV: ' || p.name) AS activity,
                  ('Hoạt chất: ' || p.active_ingredient || ' | Liều lượng: ' || sr.dose || ' | Cách ly PHI: ' || sr.isolation_days || ' ngày') AS detail,
                  $2::text AS recorder,
                  $2::text AS household_name,
                  'spray'::text AS kind,
                  sr.mrl_status,
                  sr.isolation_days,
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
                  ${hhSrVerifyCols},
                  ${safeFieldPhotoUrlsSql("sr.photo_ids", "sr.photo_id", hasMilestoneTable)} AS photo_urls,
                  sr.id AS sort_id
           FROM spray_records sr
           JOIN pesticides p ON p.id = sr.pesticide_id
           WHERE sr.household_id = $1
           UNION ALL
           SELECT je.entry_on,
                  je.plot_code,
                  je.activity,
                  je.detail,
                  CASE WHEN $3::boolean THEN je.recorder ELSE 'Chủ hộ thành viên HTX' END AS recorder,
                  $2::text AS household_name,
                  'journal'::text AS kind,
                  NULL::text AS mrl_status,
                  NULL::int AS isolation_days,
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
                  ${hhJeVerifyCols},
                  ${safeFieldPhotoUrlsSql("je.photo_ids", "je.photo_id", hasMilestoneTable)} AS photo_urls,
                  je.id AS sort_id
           FROM journal_entries je
           WHERE je.household_id = $1
         ) combined
         ORDER BY entry_on DESC, sort_id DESC
         LIMIT 120`,
        [householdId, safeHhName, canShowHhRawPii || hasConsent, canShowHhRawPii],
      ),
      queryScopedInspectionMinutes(
        deps,
        `im.code, im.held_on, im.location, im.officer, im.result,
         im.plot_code, im.gps_verified, im.gps_distance_m::float8 AS gps_distance_m,
         im.record_hash, im.server_recorded_at,
         ${safeFieldPhotoUrlsSql("im.photo_ids", "im.photo_id", false)} AS photo_urls`,
        [householdId],
        hhPlotCodes,
        40,
      ),
      canReadViolations && hhInStaffScope
        ? queryScopedViolations(deps.db, [householdId], hhPlotCodes, 30)
        : Promise.resolve([]),
      hhInStaffScope || Boolean(temporaryGrant?.active && temporaryGrant.grantedTier === "authority")
        ? queryScopedImmutableChangeLogs(deps.db, {
            householdIds: [householdId],
            plotCodes: hhPlotCodes,
            restrictHouseholdLogsToPlots: false,
            canShowActorPersonalName: canShowHhRawPii,
            canReadDraftLabs,
            limit: 80,
          })
        : Promise.resolve([]),
    ]);

    authorityData = {
      sourceHouseholds: [
        {
          householdCode,
          householdName: safeHhName,
          avatarUrl:
            canShowHhRawPii || hasConsent
              ? typeof raw.avatarUrl === "string" && raw.avatarUrl
                ? raw.avatarUrl
                : null
              : null,
          villageName,
          phone: canShowHhRawPii ? String(raw.phone || "") : maskFarmerPhone(raw.phone),
          cccdMasked: String(raw.cccdMasked || ""),
          status: householdStatus,
          publicTraceConsent: Boolean(raw.publicTraceConsent),
          contributedKg: communeLotContributions.totalContributedKg,
          contributedPlotCode: hhPlotCodes[0] ?? null,
          plots: hhPlots.map((p) => ({
            plotCode: p.code,
            qrToken: p.qr_token,
            zoneCode: p.zone_code || primaryPucCode,
            sheetNo: p.sheet_no,
            parcelNo: p.parcel_no,
            variety: p.variety,
            plantedYear: p.planted_year,
            areaHa: p.area_ha,
            status: p.status,
            source: p.source,
            lat: p.lat,
            lng: p.lng,
            geometryJson: p.geometry_json,
          })),
        },
      ],
      cultivationDiaries: normalizeEvidenceMediaRows(diariesRes.rows),
      inspectionMinutes: normalizeEvidenceMediaRows(minutesRows),
      internalViolations: violationRows,
      immutableChangeLogs,
    };
  }

  const publicHhStatus = effectiveSuspended ? "revoked" : isDraftOrUnverified ? "unverified" : "valid";
  const verifiedHhLabOn =
    latestLab && latestLab.result === "pass" ? toIsoDateOnly(latestLab.sampledOn) : null;
  const dossierVerifiedOn =
    isDraftOrUnverified && !effectiveSuspended
      ? null
      : maxIsoDate([
          approvedOn,
          lastInspectionOn,
          verifiedHhLabOn,
          massBalance.publicSummary?.assessedOn,
        ]) ||
        toIsoDateOnly(raw.updatedAt) ||
        toIsoDateOnly(raw.createdAt);
  const farmerProfile: TraceFarmerProfile = {
    displayName:
      canViewFarmerIdentity && raw.name ? String(raw.name) : `Hộ thành viên ${householdCode}`,
    isAnonymized: !canViewFarmerIdentity,
    avatarUrl:
      canViewFarmerIdentity && typeof raw.avatarUrl === "string" && raw.avatarUrl
        ? raw.avatarUrl
        : null,
    householdCode,
    villageName,
    adminLocation: live.pucAdminLocation || adminLocation,
    cooperativeName: DEFAULT_COOP_NAME,
    plotCount: computedPlotCount,
    totalAreaHa: computedAreaHa,
    totalTrees: computedTrees,
    zoneCodes: distinctZones.length > 0 ? distinctZones : primaryPucCode ? [primaryPucCode] : [],
    varieties: varietiesDisplay,
    complianceStatus: effectiveSuspended ? "review" : isDraftOrUnverified ? "unverified" : "valid",
    ...(canSeePlotCodes && hhPlots.length > 0
      ? {
          plots: hhPlots.map((p) => ({
            plotCode: p.code,
            qrToken: p.qr_token,
            zoneCode: p.zone_code || primaryPucCode,
            areaHa: p.area_ha,
            treeCount:
              p.tree_count !== null && p.tree_count !== undefined && Number(p.tree_count) > 0
                ? Number(p.tree_count)
                : null,
            variety: p.variety,
            plantedYear: p.planted_year,
            status: p.status,
          })),
        }
      : {}),
  };

  return {
    verifiedAt: verification.verifiedAt,
    isHouseholdDossier: true,
    farmerProfile,
    communeLotContributions,
    householdDossier: {
      householdCode,
      villageName,
      zoneCode: primaryPucCode,
      varieties: varietiesDisplay,
      plotCount: computedPlotCount,
      totalAreaHa: computedAreaHa,
      totalTrees: computedTrees,
      householdStatus,
      lastCareOn,
      lastInspectionOn,
      latestMinuteCode,
      latestMinuteOfficer,
      linkedLotCode: resolvedLinkedLotCode,
    },
    accessControl: buildAccessControlPayload(access, ctx, fieldAuditPass, temporaryGrant),
    publicData: {
      lotIdentity: {
        productName: "Sầu riêng vùng trồng liên kết hộ thành viên (Durio zibethinus)",
        variety: varietiesDisplay,
        lotCode: resolvedLinkedLotCode || primaryPucCode || householdCode,
        qrToken: linkedLot?.qrToken ? String(linkedLot.qrToken) : null,
        scannedCode: cleanCode,
        traceUnit: "puc_zone",
        traceUnitLabel: primaryPucCode
          ? `Hồ sơ Nông hộ ${householdCode} (Vùng trồng ${primaryPucCode})`
          : `Hồ sơ Nông hộ ${householdCode}`,
        weightTons: Number((communeLotContributions.totalContributedKg / 1000).toFixed(3)),
        itemWeightKg: null,
        itemGrade: null,
        market: String(linkedLot?.market || "Xuất khẩu chính ngạch & Nội địa"),
        status: publicHhStatus,
        dossierVerifiedOn,
        statusLabel: effectiveSuspended
          ? "Tạm dừng liên kết thu hoạch để rà soát kỹ thuật"
          : isDraftOrUnverified
            ? "Chưa kiểm chứng - Hồ sơ hộ thành viên đang chờ duyệt"
            : "Nông hộ liên kết đủ điều kiện",
        revokedReason: effectiveSuspended
          ? "Đang tạm dừng tiếp nhận nguyên liệu thương mại để rà soát kỹ thuật canh tác."
          : null,
      },
      growingZone: {
        name: live.pucName || "Vùng trồng sầu riêng liên kết HTX Nông nghiệp Cư Né",
        pucCode: primaryPucCode,
        gaccCode: live.pucGaccCode,
        mardApprovedOn: live.pucMardApprovedOn,
        gaccApprovedOn: live.pucGaccApprovedOn,
        additionalZoneCount: Math.max(0, distinctZones.length - 1),
        adminLocation: live.pucAdminLocation || adminLocation,
        status: pucStatus,
        statusLabel: live.pucStatusLabel,
        statusNote: live.pucNote,
        validUntil: live.pucValidUntil,
        coarseMap,
      },
      producer: {
        cooperativeName: governance.governmentEndorsement.coopLegalName || DEFAULT_COOP_NAME,
        coopLegalName: governance.governmentEndorsement.coopLegalName,
        coopTaxCode: governance.governmentEndorsement.coopTaxCode,
        coopAddress: governance.governmentEndorsement.coopAddress,
        groupName: `Nhóm hộ liên kết ${villageName} - HTX Cư Né`,
        participatingHouseholdCount: 1,
        consentedHouseholds: hasConsent && raw.name ? [String(raw.name)] : [],
        consentNote:
          hasConsent && raw.name
            ? "Hộ thành viên đã đồng ý công khai thông tin đại diện trên hồ sơ truy xuất."
            : "Theo quy định bảo vệ dữ liệu cá nhân, số điện thoại, CCCD và tọa độ thửa riêng lẻ không hiển thị công khai.",
      },
      packhouse: {
        name: packhouseName,
        code: packhouseCode,
        address: packhouseAddress,
        gaccCode: live.packhouseGaccCode,
        mardApprovedOn: live.packhouseMardApprovedOn,
        gaccApprovedOn: live.packhouseGaccApprovedOn,
        status: live.packhouseStatus,
        statusLabel: live.packhouseStatusLabel,
      },
      realtimeStatus: {
        checkedAt: verification.verifiedAt,
        allClear: !effectiveSuspended && !hasRealtimeSuspension && publicHhStatus === "valid",
        hasSuspensionAlert: effectiveSuspended || hasRealtimeSuspension,
        lotStatus: publicHhStatus,
        pucCode: primaryPucCode,
        pucStatus: live.pucStatus,
        pucStatusLabel: live.pucStatusLabel,
        pucNote: live.pucNote,
        packhouseCode,
        packhouseStatus: live.packhouseStatus,
        packhouseStatusLabel: live.packhouseStatusLabel,
      },
      milestones: {
        harvestedOn,
        packedOn,
        exportedOn,
        sampledOn: toIsoDateOnly(latestLab?.sampledOn),
      },
      timeline,
      farmingProcess: {
        standard: "VietGAP và Nghị định thư Kiểm dịch thực vật Việt Nam - Trung Quốc (GACC)",
        complianceConfirmed:
          pucStatus === "active" &&
          !isDraftOrUnverified &&
          latestLab?.result !== "fail" &&
          !integritySeal.phiViolatedBeforeHarvest,
        complianceNote:
          "Canh tác theo quy trình VietGAP thống nhất của HTX Cư Né, ghi nhật ký điện tử niêm phong SHA-256 và tuân thủ thời gian cách ly thuốc BVTV.",
        inspectionNote: lastInspectionOn
          ? `Vườn của hộ đã được kiểm tra thực địa định kỳ (đợt gần nhất: ${lastInspectionOn}).`
          : "Vườn của hộ được Ban Kỹ thuật HTX Cư Né và Tổ Giám sát xã kiểm tra định kỳ.",
      },
      labTests: rawLabs.slice(0, 3).map((lt) => ({
        code: lt.code,
        sampledOn: toIsoDateOnly(lt.sampledOn) || lt.sampledOn,
        lab: lt.lab,
        labAccreditationCode: lt.labAccreditationCode,
        externalVerifyCode: lt.externalVerifyCode,
        externalVerifyUrl: lt.externalVerifyUrl,
        cdMgKg: lt.cdMgKg,
        yellowOPositive: lt.yellowOPositive,
        residueMgKg: lt.residueMgKg,
        chlorpyrifosMgKg: lt.chlorpyrifosMgKg,
        result: lt.result,
        scanUrl: lt.scanUrl,
      })),
      phytosanitary: {
        certNo: phytoCertNo,
        issuedOn: toIsoDateOnly(linkedLot?.phytosanitaryIssuedOn),
        authority: "Chi cục Kiểm dịch Thực vật Vùng / Cục Bảo vệ Thực vật",
        statusLabel: phytoCertNo
          ? "Đã cấp giấy chứng nhận kiểm dịch thực vật theo lô xuất khẩu liên kết"
          : "Cấp theo từng lô hàng xuất khẩu tại cơ sở đóng gói",
      },
      integritySeal,
      massBalanceSummary: massBalance.publicSummary,
      governance,
      verification: { ...verification, dossierVerifiedOn },
    },
    ...(enterpriseData ? { enterpriseData } : {}),
    ...(authorityData ? { authorityData } : {}),
  };
}
