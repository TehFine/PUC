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
import { buildFieldAuditPlotDossier, verifyLiveFieldGpsFlow } from "./traceability-field-gps.helper";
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

export { buildFieldAuditPlotDossier, verifyLiveFieldGpsFlow };

/** Xây dựng phản hồi 3 cấp + Chế độ Đoàn Thẩm định Thực địa khi quét Bảng QR Thửa Đất (plots / plot_signboard_tokens). */
export async function buildPlotTraceResponse(
  deps: TraceRuntimeDeps,
  params: {
    cleanCode: string;
    rawPlotRow: Record<string, unknown>;
    hasPlots: boolean;
    ctx: TraceRequestContext;
  },
): Promise<TraceResponse> {
  const { cleanCode, hasPlots, ctx } = params;
  const raw = camelRow<Record<string, unknown>>(params.rawPlotRow);
  const plotCode = String(raw.code);
  const plotQrToken = raw.plotQrToken ? String(raw.plotQrToken) : null;
  const plotHouseholdId =
    raw.householdId !== null && raw.householdId !== undefined ? Number(raw.householdId) : null;
  const isSuspended = raw.status === "violation" || raw.householdStatus === "violation";
  const isDraftOrUnverified = raw.status === "pending" || raw.householdStatus === "pending";
  const hasConsent =
    Boolean(raw.publicTraceConsent) &&
    !isDraftOrUnverified &&
    raw.status === "approved" &&
    raw.householdStatus === "qualified";

  const derivedZone = String(raw.householdCode || "").replace(/-(?:H|T)\d+$/i, "");
  const validDerivedPlotZone =
    derivedZone && derivedZone !== raw.householdCode && /^(?:VN-|66-PUC-)/i.test(derivedZone)
      ? derivedZone
      : null;
  const rawPlotZone =
    typeof raw.zoneCode === "string" && raw.zoneCode.trim()
      ? raw.zoneCode.trim()
      : validDerivedPlotZone;
  const pucCode = rawPlotZone || "";
  const plotRealZones = rawPlotZone ? [rawPlotZone] : [];
  const adminLocation = resolveAdminLocation(raw.village, pucCode);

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
         AND (
           upper(btrim(COALESCE(hc.plot_code, ''))) = upper(btrim($2))
           OR ($1::bigint IS NOT NULL AND hc.household_id = $1 AND COALESCE(btrim(hc.plot_code), '') = '')
         )
       ORDER BY (CASE WHEN upper(btrim(COALESCE(hc.plot_code, ''))) = upper(btrim($2)) THEN 0 ELSE 1 END),
                hl.harvested_on DESC, hc.id DESC
       LIMIT 1`,
      [plotHouseholdId, plotCode],
    ),
    queryLatestScopedMinute(deps, plotHouseholdId ? [plotHouseholdId] : [], [plotCode]),
  ]);

  const linkedLot = latestLotRes.rows[0] ? camelRow<Record<string, unknown>>(latestLotRes.rows[0]) : null;
  const resolvedLinkedLotCode = linkedLot ? String(linkedLot.code) : null;
  const effectiveEnterpriseId = await resolveEnterprisePlotOrStampScope(deps.db, {
    user: ctx.user,
    householdId: plotHouseholdId,
    plotCode,
    linkedLotEnterpriseId: linkedLot?.enterpriseId ? Number(linkedLot.enterpriseId) : null,
    pucCode,
  });
  const plotCoopCode = linkedLot?.coopCode ? String(linkedLot.coopCode) : "HTX-CUNE";
  const baseAccess = evaluateAccessAndScope(ctx, {
    targetKind: "plot",
    enterpriseId: effectiveEnterpriseId,
    coopCode: plotCoopCode,
    villageIds: raw.villageId !== null && raw.villageId !== undefined ? [Number(raw.villageId)] : [],
    adminLocations: [adminLocation],
  });
  const temporaryGrant = await resolveApprovedAccessGrant(
    deps,
    ctx,
    {
      scannedCode: cleanCode,
      targetKind: "plot",
      canonicalCodes: [plotCode, plotQrToken],
      resolvedLotCode: null,
      pucCode,
      coopCode: plotCoopCode,
      distinctZoneCodes: plotRealZones,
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

  const initialPlotPhcCode = String(linkedLot?.packhouseCode || "").trim();

  const [labTestsRes, live, coarseMap] = await Promise.all([
    deps.db.query(
      `SELECT code, plot_code, sampled_on, cd_mg_kg::float8 AS cd_mg_kg, yellow_o_positive,
              residue_mg_kg::float8 AS residue_mg_kg, chlorpyrifos_mg_kg::float8 AS chlorpyrifos_mg_kg,
              result, lab, lab_accreditation_code, external_verify_code, external_verify_url,
              ${publicAttachmentUrlSql("scan_attachment_id")} AS scan_url
       FROM lab_tests
       WHERE (
         upper(btrim(plot_code)) = upper(btrim($1))
         OR ($2::bigint IS NOT NULL AND household_id = $2)
       )
       ${verifiedLabClause}
       ORDER BY (CASE WHEN upper(btrim(plot_code)) = upper(btrim($1)) THEN 0 ELSE 1 END), sampled_on DESC, id DESC
       LIMIT 4`,
      [plotCode, plotHouseholdId],
    ),
    resolveLiveZoneAndPackhouseStatus(deps.db, {
      pucCode,
      enterpriseId: linkedLot?.enterpriseId ? Number(linkedLot.enterpriseId) : null,
      packhouseCode: initialPlotPhcCode,
      hasPlotOrHouseholdViolation: isSuspended,
      hasPendingSource: isDraftOrUnverified,
    }),
    resolveCoarseZoneMap(deps.db, hasPlots, pucCode, adminLocation),
  ]);
  const packhouseName = String(linkedLot?.packhouseName || live.enterpriseName || "").trim();
  const packhouseCode = String(linkedLot?.packhouseCode || live.enterprisePackhouseCode || "").trim();
  const rawPlotPhcAddress = String(linkedLot?.packhouseAddress || live.enterpriseAddress || "").trim();
  const packhouseAddress = rawPlotPhcAddress ? normalizeKrongBukAdminText(rawPlotPhcAddress) : "";
  const pucStatus = live.pucStatus;
  const hasRealtimeSuspension =
    live.pucStatus === "suspended" ||
    live.pucStatus === "revoked" ||
    live.packhouseStatus !== "active";

  const [verification, fieldAuditPass] = await Promise.all([
    recordScanAndVerify(deps, {
      scannedCode: cleanCode,
      canonicalKey: plotQrToken || plotCode,
      resolvedLotCode: resolvedLinkedLotCode,
      traceUnit: "puc_zone",
      isRevoked: isSuspended,
      hasRealtimeSuspension,
      access,
      ctx,
    }),
    temporaryGrant?.matchedViaToken
      ? Promise.resolve(null)
      : resolveFieldAuditPass(deps, ctx, pucCode, cleanCode, resolvedLinkedLotCode, true, plotRealZones),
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

  const contribKg = linkedLot?.contributedKg ? Number(linkedLot.contributedKg) : 0;
  const seasonYear = harvestedOn
    ? Number(harvestedOn.slice(0, 4)) || new Date().getFullYear()
    : new Date().getFullYear();

  const [integritySeal, massBalance, lastCareRes, approvedOn] = await Promise.all([
    computeLedgerIntegritySummary(deps, plotHouseholdId ? [plotHouseholdId] : [], [plotCode], harvestedOn),
    computeMassBalanceSummary(deps.db, {
      seasonYear,
      pucCode,
      lotId: linkedLot?.id ? Number(linkedLot.id) : null,
      thisLotWeightKg: contribKg,
      plotCodes: [plotCode],
      householdIds: [],
    }),
    deps.db.query<{ last_care_on: Date | string | null }>(
      `SELECT GREATEST(
         (SELECT MAX(je.entry_on) FROM journal_entries je
          WHERE upper(btrim(COALESCE(je.plot_code, ''))) = upper(btrim($2))
             OR ($1::bigint IS NOT NULL AND je.household_id = $1 AND (je.plot_code IS NULL OR btrim(je.plot_code) = ''))),
         (SELECT MAX(sr.sprayed_on) FROM spray_records sr
          WHERE upper(btrim(COALESCE(sr.plot_code, ''))) = upper(btrim($2))
             OR ($1::bigint IS NOT NULL AND sr.household_id = $1 AND (sr.plot_code IS NULL OR btrim(sr.plot_code) = '')))
       ) AS last_care_on`,
      [plotHouseholdId, plotCode],
    ),
    queryLatestApprovedOn(deps.db, plotHouseholdId, plotCode),
  ]);
  const lastCareOn = toIsoDateOnly(lastCareRes.rows[0]?.last_care_on);

  const phytoCertNo = linkedLot?.phytosanitaryCertNo ? String(linkedLot.phytosanitaryCertNo) : null;
  const governance = await buildGovernancePayload(deps.db, {
    pucCode,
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
    pucCode,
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
    lotStatus: isSuspended ? "revoked" : linkedLot ? String(linkedLot.status) : "sampling",
    market: String(linkedLot?.market || "Xuất khẩu chính ngạch & Nội địa"),
  });

  const isOwnerFarmer =
    ctx.user?.role === "farmer" &&
    ctx.user.householdId !== null &&
    ctx.user.householdId !== undefined &&
    plotHouseholdId !== null &&
    Number(ctx.user.householdId) === plotHouseholdId;
  const isHtxOfficerInScope = ctx.user?.role === "htx_officer" && access.staffInScope;
  const staffPlotOfficerFilter = buildOfficerHouseholdFilter(ctx.user);
  const plotInStaffScope =
    !staffPlotOfficerFilter ||
    staffPlotOfficerFilter({
      villageId: raw.villageId !== null && raw.villageId !== undefined ? Number(raw.villageId) : null,
      adminLocations: [adminLocation],
    });
  const plotOfficerFilter =
    temporaryGrant?.active && temporaryGrant.grantedTier === "authority"
      ? null
      : staffPlotOfficerFilter;
  const plotHouseholdInOfficerScope =
    !plotOfficerFilter ||
    plotOfficerFilter({
      villageId: raw.villageId !== null && raw.villageId !== undefined ? Number(raw.villageId) : null,
      adminLocations: [adminLocation],
    });
  const isExplicitPublicView = ctx.requestedView?.trim().toLowerCase() === "public";
  const canShowOwnerPlotFields = !isExplicitPublicView && isOwnerFarmer;
  const canShowPlotRawPii = viewerTier !== "public" && isFullAuthorityStaff && plotInStaffScope;
  const canViewPlotFarmerIdentity =
    hasConsent ||
    canShowOwnerPlotFields ||
    (viewerTier !== "public" && isHtxOfficerInScope) ||
    canShowPlotRawPii;
  const canSeePlotCadastral =
    canShowOwnerPlotFields ||
    (viewerTier === "authority" &&
      (canShowPlotRawPii || Boolean(temporaryGrant?.grantedTier === "authority" && temporaryGrant.active)));

  const canViewFieldAudit =
    Boolean(fieldAuditPass?.active) ||
    Boolean(temporaryGrant?.active) ||
    (viewerTier === "authority" && access.staffInScope) ||
    (!isExplicitPublicView && isHtxOfficerInScope && plotInStaffScope) ||
    canShowOwnerPlotFields;

  const plotDefaultCommune = /ea\s*kh[aă]l/i.test(adminLocation) ? "Xã Ea Khăl" : "Xã Krông Búk";
  const plotTreeCountVal: number | null =
    raw.treeCount !== null && raw.treeCount !== undefined && Number(raw.treeCount) > 0
      ? Number(raw.treeCount)
      : null;
  const plotVarietyVal = String(raw.variety || "").trim();

  const fieldAuditPromise = canViewFieldAudit
    ? buildFieldAuditPlotDossier(deps, {
        plotCode,
        qrToken: plotQrToken,
        householdId: plotHouseholdId,
        householdCode: raw.householdCode ? String(raw.householdCode) : null,
        consentedOwnerName: canViewPlotFarmerIdentity && raw.ownerName ? String(raw.ownerName) : null,
        zoneCode: pucCode,
        villageName: normalizeKrongBukAdminText(String(raw.village || plotDefaultCommune)),
        adminLocation,
        variety: plotVarietyVal,
        plantedYear: raw.plantedYear !== null && raw.plantedYear !== undefined ? Number(raw.plantedYear) : null,
        areaHa: raw.areaHa !== null && raw.areaHa !== undefined ? Number(raw.areaHa) : 0,
        treeCount: plotTreeCountVal,
        status: String(raw.status || "approved"),
        sheetNo: canSeePlotCadastral ? ((raw.sheetNo as string | null) ?? null) : null,
        parcelNo: canSeePlotCadastral ? ((raw.parcelNo as string | null) ?? null) : null,
        centerLat: raw.lat !== null && raw.lat !== undefined ? Number(raw.lat) : null,
        centerLng: raw.lng !== null && raw.lng !== undefined ? Number(raw.lng) : null,
        geometryJson: (raw.geometryJson as string | null) ?? null,
        precomputedMassBalance: seasonYear === new Date().getFullYear() ? massBalance : undefined,
      })
    : Promise.resolve(undefined);

  const communeLotContributionsPromise = queryCommuneLotContributions(deps.db, {
    householdId: plotHouseholdId,
    plotCode,
    viewerUser: ctx.user,
    canSeePlotCodes: true,
  });

  const canSeePlotLinkedLotSpecs =
    Boolean(linkedLot) &&
    (ctx.user?.role !== "enterprise" ||
      (linkedLot?.enterpriseId !== null &&
        linkedLot?.enterpriseId !== undefined &&
        Number(linkedLot.enterpriseId) === Number(ctx.user.enterpriseId)) ||
      Boolean(temporaryGrant?.active) ||
      Boolean(fieldAuditPass?.active));

  let enterpriseData: Record<string, unknown> | undefined;
  if (TIER_RANK[viewerTier] >= TIER_RANK.enterprise || fieldAuditPass?.active || canShowOwnerPlotFields) {
    const visiblePlotLabs =
      viewerTier !== "authority"
        ? rawLabs.filter(
            (lt) => !lt.plotCode || !lt.plotCode.trim() || lt.plotCode.trim().toUpperCase() === plotCode.toUpperCase(),
          )
        : rawLabs;
    const tier2EvidenceLogs =
      viewerTier !== "authority"
        ? await queryTier2CultivationEvidence(deps.db, {
            householdIds: plotHouseholdId ? [plotHouseholdId] : [],
            plotCodes: [plotCode],
            restrictToPlotCodes: true,
            canShowAllNames: canViewPlotFarmerIdentity,
            limit: 20,
          })
        : undefined;
    enterpriseData = {
      sourceZones: [
        {
          zoneCode: pucCode,
          villageName: normalizeKrongBukAdminText(String(raw.village || "Xã Krông Búk")),
          householdCount: 1,
          areaHa: raw.areaHa !== null && raw.areaHa !== undefined ? Number(raw.areaHa) : 0,
          weightKg: contribKg,
          sharePct: 100,
          status: pucStatus === "active" ? "Đủ điều kiện" : "Cần rà soát",
        },
      ],
      totalSourceWeightKg: contribKg,
      massBalance: massBalance.enterpriseBreakdown,
      ...(tier2EvidenceLogs ? { evidenceLogs: tier2EvidenceLogs } : {}),
      detailedLabTests: visiblePlotLabs.map((lt) => ({
        code: lt.code,
        zoneCode: pucCode,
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
      packingSpecs:
        linkedLot && canSeePlotLinkedLotSpecs
          ? {
              gradeAPct:
                linkedLot.gradeAPct !== null && linkedLot.gradeAPct !== undefined
                  ? Number(linkedLot.gradeAPct)
                  : null,
              gradeBPct:
                linkedLot.gradeBPct !== null && linkedLot.gradeBPct !== undefined
                  ? Number(linkedLot.gradeBPct)
                  : null,
              gradeCPct:
                linkedLot.gradeCPct !== null && linkedLot.gradeCPct !== undefined
                  ? Number(linkedLot.gradeCPct)
                  : null,
              avgBrix:
                linkedLot.avgBrix !== null && linkedLot.avgBrix !== undefined
                  ? Number(linkedLot.avgBrix)
                  : null,
              treatmentMethod: linkedLot.treatmentMethod ? String(linkedLot.treatmentMethod) : null,
              transporter: linkedLot.transporter ? String(linkedLot.transporter) : null,
              vehiclePlate: linkedLot.vehiclePlate ? String(linkedLot.vehiclePlate) : null,
              temperatureC:
                linkedLot.temperatureC !== null && linkedLot.temperatureC !== undefined
                  ? Number(linkedLot.temperatureC)
                  : null,
              departedAt: linkedLot.departedAt ? String(linkedLot.departedAt) : null,
              estimatedArrival: linkedLot.estimatedArrival ? String(linkedLot.estimatedArrival) : null,
            }
          : null,
    };
  }

  const authorityPromise = (async () => {
    if (viewerTier !== "authority") return undefined;
    const [hasMilestoneTable, hasJournalVerifyCol, hasSprayVerifyCol] = await Promise.all([
      hasPublicTable(deps.db, "care_milestone_declarations"),
      hasPublicColumn(deps.db, "journal_entries", "verification_status"),
      hasPublicColumn(deps.db, "spray_records", "verification_status"),
    ]);
    const householdVisible = plotHouseholdInOfficerScope;
    const scopedHouseholdIds = householdVisible && plotHouseholdId ? [plotHouseholdId] : [];
    const scopedPlotCodes = householdVisible ? [plotCode] : [];
    // Cán bộ xã/thôn: nhật ký theo mã thửa chỉ lấy bản ghi của hộ thuộc địa bàn (không lấy bản ghi hộ khác trùng mã thửa).
    const restrictToScopedHouseholds = plotOfficerFilter !== null;
    const safePlotOwnerName =
      canShowPlotRawPii || hasConsent
        ? String(raw.ownerName || "Chưa cập nhật")
        : `Hộ thành viên ${String(raw.householdCode || "HTX")}`;
    const plotSrVerifyCols = hasSprayVerifyCol
      ? `COALESCE(sr.verification_status, 'self_declared') AS verification_status,
         sr.verified_at,
         CASE WHEN COALESCE(sr.verification_status, 'self_declared') = 'verified'
           THEN CASE WHEN $7::boolean THEN COALESCE(NULLIF(btrim(sr.verified_by_name), ''), 'Ban Kỹ thuật HTX') ELSE 'Ban Kỹ thuật HTX' END
           ELSE NULL END AS verified_by_name`
      : `'self_declared'::text AS verification_status, NULL::timestamptz AS verified_at, NULL::text AS verified_by_name`;
    const plotJeVerifyCols = hasJournalVerifyCol
      ? `COALESCE(je.verification_status, 'self_declared') AS verification_status,
         je.verified_at,
         CASE WHEN COALESCE(je.verification_status, 'self_declared') = 'verified'
           THEN CASE WHEN $7::boolean THEN COALESCE(NULLIF(btrim(je.verified_by_name), ''), 'Ban Kỹ thuật HTX') ELSE 'Ban Kỹ thuật HTX' END
           ELSE NULL END AS verified_by_name`
      : `'self_declared'::text AS verification_status, NULL::timestamptz AS verified_at, NULL::text AS verified_by_name`;
    const [diariesRes, minutesRows, violationRows, immutableChangeLogs] = await Promise.all([
      householdVisible
        ? deps.db.query(
            `SELECT entry_on, plot_code, activity, detail, recorder, household_name, kind, mrl_status, isolation_days,
                    server_recorded_at, entry_delay_hours::float8 AS entry_delay_hours, is_late_entry, record_hash,
                    gps_verified, gps_distance_m::float8 AS gps_distance_m,
                    trust_level, trust_flags, offline_queued, signboard_qr_verified,
                    verification_status, verified_at, verified_by_name, photo_urls
             FROM (
               SELECT sr.sprayed_on AS entry_on,
                      COALESCE(sr.plot_code, $1::text) AS plot_code,
                      ('Phun thuốc BVTV: ' || p.name) AS activity,
                      ('Hoạt chất: ' || p.active_ingredient || ' | Liều lượng: ' || sr.dose || ' | Cách ly PHI: ' || sr.isolation_days || ' ngày') AS detail,
                      $3::text AS recorder,
                      $3::text AS household_name,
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
                      ${plotSrVerifyCols},
                      ${safeFieldPhotoUrlsSql("sr.photo_ids", "sr.photo_id", hasMilestoneTable)} AS photo_urls,
                      sr.id AS sort_id
               FROM spray_records sr
               JOIN pesticides p ON p.id = sr.pesticide_id
               WHERE (upper(btrim(COALESCE(sr.plot_code, ''))) = upper(btrim($1))
                      OR ($2::bigint IS NOT NULL AND sr.household_id = $2 AND (sr.plot_code IS NULL OR btrim(sr.plot_code) = '')))
                 AND (NOT $4::boolean OR sr.household_id = ANY($5::bigint[]))
               UNION ALL
               SELECT je.entry_on,
                      je.plot_code,
                      je.activity,
                      je.detail,
                      CASE WHEN $6::boolean THEN je.recorder ELSE 'Chủ hộ thành viên HTX' END AS recorder,
                      $3::text AS household_name,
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
                      ${plotJeVerifyCols},
                      ${safeFieldPhotoUrlsSql("je.photo_ids", "je.photo_id", hasMilestoneTable)} AS photo_urls,
                      je.id AS sort_id
               FROM journal_entries je
               WHERE (upper(btrim(COALESCE(je.plot_code, ''))) = upper(btrim($1))
                      OR ($2::bigint IS NOT NULL AND je.household_id = $2 AND (je.plot_code IS NULL OR btrim(je.plot_code) = '')))
                 AND (NOT $4::boolean OR je.household_id = ANY($5::bigint[]))
             ) combined
             ORDER BY entry_on DESC, sort_id DESC
             LIMIT 80`,
            [
              plotCode,
              plotHouseholdId,
              safePlotOwnerName,
              restrictToScopedHouseholds,
              scopedHouseholdIds,
              canShowPlotRawPii || hasConsent,
              canShowPlotRawPii,
            ],
          )
        : Promise.resolve({ rows: [] as Record<string, unknown>[] }),
      queryScopedInspectionMinutes(
        deps,
        `im.code, im.held_on, im.location, im.officer, im.result,
         im.plot_code, im.gps_verified, im.gps_distance_m::float8 AS gps_distance_m,
         im.record_hash, im.server_recorded_at,
         ${safeFieldPhotoUrlsSql("im.photo_ids", "im.photo_id", false)} AS photo_urls`,
        scopedHouseholdIds,
        scopedPlotCodes,
        40,
      ),
      canReadViolations && plotInStaffScope
        ? queryScopedViolations(deps.db, scopedHouseholdIds, scopedPlotCodes, 30)
        : Promise.resolve([]),
      plotInStaffScope || Boolean(temporaryGrant?.active && temporaryGrant.grantedTier === "authority")
        ? queryScopedImmutableChangeLogs(deps.db, {
            householdIds: scopedHouseholdIds,
            plotCodes: scopedPlotCodes,
            restrictHouseholdLogsToPlots: true,
            canShowActorPersonalName: canShowPlotRawPii,
            canReadDraftLabs,
            limit: 60,
          })
        : Promise.resolve([]),
    ]);

    return {
      sourceHouseholds: householdVisible
        ? [
            {
              householdCode: String(raw.householdCode || "Chưa gán mã hộ"),
              householdName: safePlotOwnerName,
              avatarUrl:
                canShowPlotRawPii || hasConsent
                  ? typeof raw.avatarUrl === "string" && raw.avatarUrl
                    ? raw.avatarUrl
                    : null
                  : null,
              villageName: String(raw.village || ""),
              phone: canShowPlotRawPii ? String(raw.householdPhone || "") : maskFarmerPhone(raw.householdPhone),
              cccdMasked: String(raw.cccdMasked || ""),
              status: String(raw.householdStatus || raw.status || "pending"),
              publicTraceConsent: Boolean(raw.publicTraceConsent),
              contributedKg: linkedLot?.contributedKg ? Number(linkedLot.contributedKg) : null,
              contributedPlotCode: plotCode,
              plots: [
                {
                  plotCode,
                  qrToken: plotQrToken,
                  zoneCode: pucCode,
                  sheetNo: (raw.sheetNo as string | null) ?? null,
                  parcelNo: (raw.parcelNo as string | null) ?? null,
                  variety: (raw.variety as string | null) ?? null,
                  plantedYear:
                    raw.plantedYear !== null && raw.plantedYear !== undefined ? Number(raw.plantedYear) : null,
                  areaHa: raw.areaHa !== null && raw.areaHa !== undefined ? Number(raw.areaHa) : 0,
                  status: String(raw.status || "pending"),
                  source: (raw.source as string | null) ?? null,
                  lat: raw.lat !== null && raw.lat !== undefined ? Number(raw.lat) : null,
                  lng: raw.lng !== null && raw.lng !== undefined ? Number(raw.lng) : null,
                  geometryJson: (raw.geometryJson as string | null) ?? null,
                },
              ],
            },
          ]
        : [],
      cultivationDiaries: normalizeEvidenceMediaRows(diariesRes.rows),
      inspectionMinutes: normalizeEvidenceMediaRows(minutesRows),
      internalViolations: violationRows,
      immutableChangeLogs,
    };
  })();

  const [fieldAuditData, authorityData, communeLotContributions] = await Promise.all([
    fieldAuditPromise,
    authorityPromise,
    communeLotContributionsPromise,
  ]);

  const publicPlotStatus = isSuspended ? "revoked" : isDraftOrUnverified ? "unverified" : "valid";
  const verifiedPlotLabOn =
    latestLab &&
    latestLab.result === "pass" &&
    latestLab.plotCode &&
    latestLab.plotCode.trim().toUpperCase() === plotCode.trim().toUpperCase()
      ? toIsoDateOnly(latestLab.sampledOn)
      : null;
  const dossierVerifiedOn =
    isDraftOrUnverified && !isSuspended
      ? null
      : maxIsoDate([
          approvedOn,
          lastInspectionOn,
          verifiedPlotLabOn,
          massBalance.publicSummary?.assessedOn,
        ]) ||
        toIsoDateOnly(raw.updatedAt) ||
        toIsoDateOnly(raw.createdAt);
  const resolvedQrToken = plotQrToken || (linkedLot?.qrToken ? String(linkedLot.qrToken) : null);
  const householdCodeVal = raw.householdCode ? String(raw.householdCode) : null;
  const farmerProfile: TraceFarmerProfile = {
    displayName:
      canViewPlotFarmerIdentity && raw.ownerName
        ? String(raw.ownerName)
        : householdCodeVal
          ? `Hộ thành viên ${householdCodeVal}`
          : "Hộ thành viên liên kết HTX Cư Né",
    isAnonymized: !canViewPlotFarmerIdentity,
    avatarUrl:
      canViewPlotFarmerIdentity && typeof raw.avatarUrl === "string" && raw.avatarUrl
        ? raw.avatarUrl
        : null,
    householdCode: householdCodeVal,
    villageName: normalizeKrongBukAdminText(String(raw.village || plotDefaultCommune)),
    adminLocation: live.pucAdminLocation || adminLocation,
    cooperativeName: DEFAULT_COOP_NAME,
    plotCount: 1,
    totalAreaHa: raw.areaHa !== null && raw.areaHa !== undefined ? Number(raw.areaHa) : 0,
    totalTrees: plotTreeCountVal,
    zoneCodes: pucCode ? [pucCode] : [],
    varieties: plotVarietyVal,
    complianceStatus: isSuspended ? "review" : isDraftOrUnverified ? "unverified" : "valid",
  };

  return {
    verifiedAt: verification.verifiedAt,
    isPlotSignboard: true,
    farmerProfile,
    communeLotContributions,
    plotSignboard: {
      plotCode,
      qrToken: plotQrToken,
      zoneCode: pucCode,
      villageName: normalizeKrongBukAdminText(String(raw.village || plotDefaultCommune)),
      variety: plotVarietyVal,
      plantedYear: raw.plantedYear !== null && raw.plantedYear !== undefined ? Number(raw.plantedYear) : null,
      areaHa: raw.areaHa !== null && raw.areaHa !== undefined ? Number(raw.areaHa) : 0,
      treeCount: plotTreeCountVal,
      plotStatus: String(raw.status || "approved"),
      lastCareOn,
      lastInspectionOn,
      latestMinuteCode,
      latestMinuteOfficer,
      linkedLotCode: resolvedLinkedLotCode,
    },
    accessControl: buildAccessControlPayload(access, ctx, fieldAuditPass, temporaryGrant),
    publicData: {
      lotIdentity: {
        productName: "Sầu riêng vùng trồng định danh (Durio zibethinus)",
        variety: plotVarietyVal,
        lotCode: linkedLot ? String(linkedLot.code) : pucCode || plotCode,
        qrToken: resolvedQrToken,
        scannedCode: cleanCode,
        traceUnit: "puc_zone",
        traceUnitLabel: pucCode
          ? `Bảng QR Thửa đất ${plotCode} (Vùng trồng ${pucCode})`
          : `Bảng QR Thửa đất ${plotCode}`,
        weightTons: linkedLot?.weightTons ? Number(linkedLot.weightTons) : 0,
        itemWeightKg: null,
        itemGrade: null,
        market: String(linkedLot?.market || "Xuất khẩu chính ngạch & Nội địa"),
        status: publicPlotStatus,
        dossierVerifiedOn,
        statusLabel: isSuspended
          ? "Tạm dừng hiệu lực vùng nguyên liệu"
          : isDraftOrUnverified
            ? "Chưa kiểm chứng - Hồ sơ thửa đang chờ duyệt"
            : "Vùng nguyên liệu hợp lệ",
        revokedReason: isSuspended ? "Đang tạm dừng hiệu lực để rà soát kỹ thuật canh tác." : null,
      },
      growingZone: {
        name: live.pucName || "Vùng trồng sầu riêng liên kết HTX Nông nghiệp Cư Né",
        pucCode,
        gaccCode: live.pucGaccCode,
        mardApprovedOn: live.pucMardApprovedOn,
        gaccApprovedOn: live.pucGaccApprovedOn,
        additionalZoneCount: 0,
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
        groupName: `Nhóm vườn liên kết ${normalizeKrongBukAdminText(
          String(raw.village || (/ea\s*kh[aă]l/i.test(adminLocation) ? "xã Ea Khăl" : "xã Krông Búk")),
        )} - HTX Cư Né`,
        participatingHouseholdCount: 1,
        consentedHouseholds: hasConsent && raw.ownerName ? [String(raw.ownerName)] : [],
        consentNote:
          hasConsent && raw.ownerName
            ? "Hộ thành viên đã đồng ý công khai tên trên hồ sơ vùng trồng."
            : "Theo quy định bảo vệ dữ liệu cá nhân, tọa độ thửa riêng lẻ và thông tin chủ hộ không hiển thị công khai.",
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
        allClear: !isSuspended && !hasRealtimeSuspension && publicPlotStatus === "valid",
        hasSuspensionAlert: isSuspended || hasRealtimeSuspension,
        lotStatus: publicPlotStatus,
        pucCode,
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
          rawLabs.length > 0 &&
          rawLabs.every((lt) => lt.result === "pass" && !lt.yellowOPositive) &&
          !integritySeal.phiViolatedBeforeHarvest,
        complianceNote:
          "Canh tác theo quy trình VietGAP của HTX Cư Né, kiểm soát chặt chẽ thời gian cách ly thuốc BVTV.",
        inspectionNote: lastInspectionOn
          ? `Vùng trồng đã được kiểm tra định kỳ (đợt gần nhất: ${lastInspectionOn}).`
          : "Vùng trồng đã được Ban Kỹ thuật HTX Cư Né kiểm tra và giám sát.",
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
          ? "Đã cấp giấy chứng nhận kiểm dịch thực vật cho lô liên kết"
          : "Cấp theo từng lô hàng xuất khẩu tại cơ sở đóng gói",
      },
      integritySeal,
      massBalanceSummary: massBalance.publicSummary,
      governance,
      verification: { ...verification, dossierVerifiedOn },
    },
    ...(fieldAuditData ? { fieldAuditData } : {}),
    ...(enterpriseData ? { enterpriseData } : {}),
    ...(authorityData ? { authorityData } : {}),
  };
}
