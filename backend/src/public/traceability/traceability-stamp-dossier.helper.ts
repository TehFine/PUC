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
  type TraceRequestContext,
  type TraceResponse,
  type TraceRuntimeDeps,
} from "./traceability.types";

/** Xây dựng phản hồi 3 cấp cho Tem nông hộ dòng cao cấp (farmer_stamps). */
export async function buildFarmerStampTraceResponse(
  deps: TraceRuntimeDeps,
  params: {
    cleanCode: string;
    rawStampRow: Record<string, unknown>;
    hasPlots: boolean;
    ctx: TraceRequestContext;
  },
): Promise<TraceResponse> {
  const { cleanCode, hasPlots, ctx } = params;
  const raw = camelRow<Record<string, unknown>>(params.rawStampRow);
  const householdId = Number(raw.householdId);
  const stampPlotCode = typeof raw.plotCode === "string" && raw.plotCode.trim() ? raw.plotCode.trim() : null;
  const isRevoked = raw.status === "revoked";
  const isDraftOrUnverified =
    raw.status === "allocated" || raw.plotStatus === "pending" || raw.householdStatus === "pending";
  const hasConsent =
    Boolean(raw.publicTraceConsent) && raw.householdStatus === "qualified" && !isDraftOrUnverified;

  const [latestLotRes, latestMinute] = await Promise.all([
    deps.db.query(
      `SELECT hl.id, hl.code, hl.qr_token, hl.enterprise_id, hl.coop_code, hl.harvested_on, hl.packed_on, hl.exported_on, hl.market, hl.status,
              hl.packhouse_code, COALESCE(hl.packhouse_name, e.name) AS packhouse_name,
              COALESCE(hl.packhouse_address, e.address) AS packhouse_address,
              hl.phytosanitary_cert_no, hl.phytosanitary_issued_on,
              hl.grade_a_pct::float8 AS grade_a_pct, hl.grade_b_pct::float8 AS grade_b_pct, hl.grade_c_pct::float8 AS grade_c_pct,
              hl.avg_brix::float8 AS avg_brix, hl.treatment_method, hl.transporter, hl.vehicle_plate,
              hl.temperature_c::float8 AS temperature_c, hl.departed_at, hl.estimated_arrival
       FROM harvest_contributions hc
       JOIN harvest_lots hl ON hl.id = hc.lot_id
       LEFT JOIN enterprises e ON e.id = hl.enterprise_id
       WHERE hl.status <> 'revoked'
         AND hc.household_id = $1
         AND ($2::text IS NULL OR COALESCE(btrim(hc.plot_code), '') = '' OR upper(btrim(hc.plot_code)) = upper(btrim($2)))
       ORDER BY (CASE WHEN $2::text IS NOT NULL AND upper(btrim(COALESCE(hc.plot_code, ''))) = upper(btrim($2)) THEN 0 ELSE 1 END),
                hl.harvested_on DESC, hc.id DESC
       LIMIT 1`,
      [householdId, stampPlotCode],
    ),
    queryLatestScopedMinute(deps, [householdId], stampPlotCode ? [stampPlotCode] : []),
  ]);

  const derivedZone = String(raw.householdCode || "").replace(/-(?:H|T)\d+$/i, "");
  const validDerivedStampZone =
    derivedZone && derivedZone !== raw.householdCode && /^(?:VN-|66-PUC-)/i.test(derivedZone)
      ? derivedZone
      : null;
  const rawStampZone =
    typeof raw.zoneCode === "string" && raw.zoneCode.trim()
      ? raw.zoneCode.trim()
      : validDerivedStampZone;
  const pucCode = rawStampZone || "";
  const stampRealZones = rawStampZone ? [rawStampZone] : [];
  const adminLocation = resolveAdminLocation(raw.villageName, pucCode);
  const linkedLot = latestLotRes.rows[0] ? camelRow<Record<string, unknown>>(latestLotRes.rows[0]) : null;
  const resolvedLinkedLotCode = linkedLot ? String(linkedLot.code) : null;
  const effectiveEnterpriseId = await resolveEnterprisePlotOrStampScope(deps.db, {
    user: ctx.user,
    householdId,
    plotCode: stampPlotCode,
    linkedLotEnterpriseId: linkedLot?.enterpriseId ? Number(linkedLot.enterpriseId) : null,
    pucCode,
  });

  const stampCoopCode = linkedLot?.coopCode ? String(linkedLot.coopCode) : "HTX-CUNE";
  const baseAccess = evaluateAccessAndScope(ctx, {
    targetKind: "farmer_stamp",
    enterpriseId: effectiveEnterpriseId,
    coopCode: stampCoopCode,
    villageIds: raw.villageId !== null && raw.villageId !== undefined ? [Number(raw.villageId)] : [],
    adminLocations: [adminLocation],
  });
  const temporaryGrant = await resolveApprovedAccessGrant(
    deps,
    ctx,
    {
      scannedCode: cleanCode,
      targetKind: "farmer_stamp",
      canonicalCodes: [
        raw.serialCode ? String(raw.serialCode) : null,
        raw.qrToken ? String(raw.qrToken) : null,
      ],
      resolvedLotCode: null,
      pucCode,
      coopCode: stampCoopCode,
      distinctZoneCodes: stampRealZones,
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

  const labTestsRes = await deps.db.query(
    `SELECT code, plot_code, sampled_on, cd_mg_kg::float8 AS cd_mg_kg, yellow_o_positive,
            residue_mg_kg::float8 AS residue_mg_kg, chlorpyrifos_mg_kg::float8 AS chlorpyrifos_mg_kg,
            result, lab, lab_accreditation_code, external_verify_code, external_verify_url,
            ${publicAttachmentUrlSql("scan_attachment_id")} AS scan_url
     FROM lab_tests
     WHERE household_id = $1 ${verifiedLabClause}
     ORDER BY (CASE WHEN $2::text IS NOT NULL AND upper(plot_code) = upper($2) THEN 0 ELSE 1 END),
              sampled_on DESC, id DESC
     LIMIT 4`,
    [householdId, stampPlotCode],
  );

  const initialStampPhcCode = String(linkedLot?.packhouseCode || "").trim();

  const live = await resolveLiveZoneAndPackhouseStatus(deps.db, {
    pucCode,
    enterpriseId: linkedLot?.enterpriseId ? Number(linkedLot.enterpriseId) : null,
    packhouseCode: initialStampPhcCode,
    hasPlotOrHouseholdViolation: raw.plotStatus === "violation" || raw.householdStatus === "violation",
    hasPendingSource: isDraftOrUnverified,
  });
  const packhouseName = String(linkedLot?.packhouseName || live.enterpriseName || "").trim();
  const packhouseCode = String(linkedLot?.packhouseCode || live.enterprisePackhouseCode || "").trim();
  const rawStampPhcAddress = String(linkedLot?.packhouseAddress || live.enterpriseAddress || "").trim();
  const packhouseAddress = rawStampPhcAddress ? normalizeKrongBukAdminText(rawStampPhcAddress) : "";
  const pucStatus = live.pucStatus;
  const hasRealtimeSuspension =
    live.pucStatus === "suspended" ||
    live.pucStatus === "revoked" ||
    live.packhouseStatus !== "active";

  const canonicalKey = String(raw.qrToken || raw.serialCode);
  const [verification, fieldAuditPass] = await Promise.all([
    recordScanAndVerify(deps, {
      scannedCode: cleanCode,
      canonicalKey,
      resolvedLotCode: resolvedLinkedLotCode,
      traceUnit: "fruit",
      isRevoked,
      hasRealtimeSuspension,
      access,
      ctx,
    }),
    temporaryGrant?.matchedViaToken
      ? Promise.resolve(null)
      : resolveFieldAuditPass(deps, ctx, pucCode, cleanCode, resolvedLinkedLotCode, true, stampRealZones),
  ]);

  const coarseMap = await resolveCoarseZoneMap(deps.db, hasPlots, pucCode, adminLocation);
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

  const harvestedOn = toIsoDateOnly(raw.harvestDate) || toIsoDateOnly(raw.activatedAt);
  const packedOn = toIsoDateOnly(linkedLot?.packedOn);
  const exportedOn = toIsoDateOnly(linkedLot?.exportedOn);
  const lastInspectionOn = toIsoDateOnly(latestMinute?.held_on);
  const latestMinuteCode = latestMinute?.code ?? null;
  const latestMinuteOfficer = latestMinute?.officer ?? null;

  const stampWeightKg =
    raw.fruitWeightKg !== null && raw.fruitWeightKg !== undefined ? Number(raw.fruitWeightKg) : null;
  const seasonYear = harvestedOn
    ? Number(harvestedOn.slice(0, 4)) || new Date().getFullYear()
    : new Date().getFullYear();

  const [integritySeal, massBalance] = await Promise.all([
    computeLedgerIntegritySummary(deps, [householdId], stampPlotCode ? [stampPlotCode] : [], harvestedOn),
    computeMassBalanceSummary(deps.db, {
      seasonYear,
      pucCode,
      lotId: linkedLot?.id ? Number(linkedLot.id) : null,
      thisLotWeightKg: stampWeightKg ?? 0,
      plotCodes: stampPlotCode ? [stampPlotCode] : [],
      householdIds: stampPlotCode ? [] : [householdId],
    }),
  ]);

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
    lotStatus: isRevoked ? "revoked" : raw.status === "activated" ? "exported" : "sampling",
    market: String(linkedLot?.market || "Dòng tuyển chọn cao cấp & Xuất khẩu"),
  });

  // Dữ liệu Cấp 2 (Doanh nghiệp, Cán bộ HTX, Đoàn Thẩm định hoặc chính Chủ hộ đang xem tem của mình)
  const isExplicitPublicStampView = ctx.requestedView?.trim().toLowerCase() === "public";
  const isStampOwnerFarmer =
    ctx.user?.role === "farmer" &&
    ctx.user.householdId !== null &&
    ctx.user.householdId !== undefined &&
    Number(ctx.user.householdId) === householdId;
  const canShowOwnerStampFields = !isExplicitPublicStampView && isStampOwnerFarmer;
  const canSeeStampLinkedLotSpecs =
    Boolean(linkedLot) &&
    (ctx.user?.role !== "enterprise" ||
      (linkedLot?.enterpriseId !== null &&
        linkedLot?.enterpriseId !== undefined &&
        Number(linkedLot.enterpriseId) === Number(ctx.user.enterpriseId)) ||
      Boolean(temporaryGrant?.active) ||
      Boolean(fieldAuditPass?.active));
  let enterpriseData: Record<string, unknown> | undefined;
  if (TIER_RANK[viewerTier] >= TIER_RANK.enterprise || fieldAuditPass?.active || canShowOwnerStampFields) {
    const visibleStampLabs =
      viewerTier !== "authority" && stampPlotCode
        ? rawLabs.filter(
            (lt) =>
              !lt.plotCode ||
              !lt.plotCode.trim() ||
              lt.plotCode.trim().toUpperCase() === stampPlotCode.toUpperCase(),
          )
        : rawLabs;
    const tier2EvidenceLogs =
      viewerTier !== "authority"
        ? await queryTier2CultivationEvidence(deps.db, {
            householdIds: [householdId],
            plotCodes: stampPlotCode ? [stampPlotCode] : [],
            restrictToPlotCodes: Boolean(stampPlotCode),
            canShowAllNames:
              canShowOwnerStampFields || (ctx.user?.role === "htx_officer" && access.staffInScope),
            limit: 20,
          })
        : undefined;
    enterpriseData = {
      sourceZones: [
        {
          zoneCode: pucCode,
          villageName: normalizeKrongBukAdminText(String(raw.villageName || "Xã Krông Búk")),
          householdCount: 1,
          areaHa: raw.areaHa !== null && raw.areaHa !== undefined ? Number(raw.areaHa) : 0,
          weightKg: stampWeightKg ?? 0,
          sharePct: 100,
          status: pucStatus === "active" ? "Đủ điều kiện" : "Cần rà soát",
        },
      ],
      totalSourceWeightKg: stampWeightKg ?? 0,
      massBalance: massBalance.enterpriseBreakdown,
      ...(tier2EvidenceLogs ? { evidenceLogs: tier2EvidenceLogs } : {}),
      detailedLabTests: visibleStampLabs.map((lt) => ({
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
        linkedLot && canSeeStampLinkedLotSpecs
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

  // Dữ liệu Cấp 3 (Cơ quan quản lý)
  let authorityData: Record<string, unknown> | undefined;
  if (viewerTier === "authority") {
    const [hasMilestoneTable, hasJournalVerifyCol, hasSprayVerifyCol] = await Promise.all([
      hasPublicTable(deps.db, "care_milestone_declarations"),
      hasPublicColumn(deps.db, "journal_entries", "verification_status"),
      hasPublicColumn(deps.db, "spray_records", "verification_status"),
    ]);
    const staffStampOfficerFilter = buildOfficerHouseholdFilter(ctx.user);
    const stampInStaffScope =
      !staffStampOfficerFilter ||
      staffStampOfficerFilter({
        villageId: raw.villageId !== null && raw.villageId !== undefined ? Number(raw.villageId) : null,
        adminLocations: [adminLocation],
      });
    const officerFilter =
      temporaryGrant?.active && temporaryGrant.grantedTier === "authority"
        ? null
        : staffStampOfficerFilter;
    const householdVisible =
      !officerFilter ||
      officerFilter({
        villageId: raw.villageId !== null && raw.villageId !== undefined ? Number(raw.villageId) : null,
        adminLocations: [adminLocation],
      });
    const canShowStampRawPii = isFullAuthorityStaff && stampInStaffScope;
    const scopedHouseholdIds = householdVisible ? [householdId] : [];
    const scopedPlotCodes = householdVisible && stampPlotCode ? [stampPlotCode] : [];
    const safeStampHouseholdName =
      canShowStampRawPii || hasConsent
        ? String(raw.householdName || "")
        : `Hộ thành viên ${String(raw.householdCode || "HTX")}`;
    const stampSrVerifyCols = hasSprayVerifyCol
      ? `COALESCE(sr.verification_status, 'self_declared') AS verification_status,
         sr.verified_at,
         CASE WHEN COALESCE(sr.verification_status, 'self_declared') = 'verified'
           THEN CASE WHEN $5::boolean THEN COALESCE(NULLIF(btrim(sr.verified_by_name), ''), 'Ban Kỹ thuật HTX') ELSE 'Ban Kỹ thuật HTX' END
           ELSE NULL END AS verified_by_name`
      : `'self_declared'::text AS verification_status, NULL::timestamptz AS verified_at, NULL::text AS verified_by_name`;
    const stampJeVerifyCols = hasJournalVerifyCol
      ? `COALESCE(je.verification_status, 'self_declared') AS verification_status,
         je.verified_at,
         CASE WHEN COALESCE(je.verification_status, 'self_declared') = 'verified'
           THEN CASE WHEN $5::boolean THEN COALESCE(NULLIF(btrim(je.verified_by_name), ''), 'Ban Kỹ thuật HTX') ELSE 'Ban Kỹ thuật HTX' END
           ELSE NULL END AS verified_by_name`
      : `'self_declared'::text AS verification_status, NULL::timestamptz AS verified_at, NULL::text AS verified_by_name`;
    const [diariesRes, minutesRows, violationRows, immutableChangeLogs, fallbackHhPlotsRes] =
      await Promise.all([
        householdVisible
          ? deps.db.query(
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
                        ${stampSrVerifyCols},
                        ${safeFieldPhotoUrlsSql("sr.photo_ids", "sr.photo_id", hasMilestoneTable)} AS photo_urls,
                        sr.id AS sort_id
                 FROM spray_records sr
                 JOIN pesticides p ON p.id = sr.pesticide_id
                 WHERE sr.household_id = $1
                   AND ($4::text IS NULL OR COALESCE(btrim(sr.plot_code), '') = '' OR upper(btrim(sr.plot_code)) = upper(btrim($4)))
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
                        ${stampJeVerifyCols},
                        ${safeFieldPhotoUrlsSql("je.photo_ids", "je.photo_id", hasMilestoneTable)} AS photo_urls,
                        je.id AS sort_id
                 FROM journal_entries je
                 WHERE je.household_id = $1
                   AND ($4::text IS NULL OR COALESCE(btrim(je.plot_code), '') = '' OR upper(btrim(je.plot_code)) = upper(btrim($4)))
               ) combined
               ORDER BY entry_on DESC, sort_id DESC
               LIMIT 20`,
              [
                householdId,
                safeStampHouseholdName,
                canShowStampRawPii || hasConsent,
                stampPlotCode,
                canShowStampRawPii,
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
          6,
        ),
        canReadViolations && stampInStaffScope
          ? queryScopedViolations(deps.db, scopedHouseholdIds, scopedPlotCodes, 6)
          : Promise.resolve([]),
        stampInStaffScope || Boolean(temporaryGrant?.active && temporaryGrant.grantedTier === "authority")
          ? queryScopedImmutableChangeLogs(deps.db, {
              householdIds: scopedHouseholdIds,
              plotCodes: scopedPlotCodes,
              restrictHouseholdLogsToPlots: Boolean(stampPlotCode),
              canShowActorPersonalName: canShowStampRawPii,
              canReadDraftLabs,
              limit: 20,
            })
          : Promise.resolve([]),
        !stampPlotCode && householdVisible && hasPlots
          ? deps.db.query<{
              code: string;
              zone_code: string | null;
              sheet_no: string | null;
              parcel_no: string | null;
              variety: string | null;
              planted_year: number | null;
              area_ha: number;
              status: string;
              source: string | null;
              geometry_json: string | null;
              lat: number | null;
              lng: number | null;
            }>(
              `SELECT p.code,
                      p.zone_code,
                      p.sheet_no,
                      p.parcel_no,
                      p.variety,
                      p.planted_year,
                      COALESCE(p.area_ha, 0)::float8 AS area_ha,
                      p.status,
                      p.source,
                      ST_AsGeoJSON(p.geom) AS geometry_json,
                      ST_Y(ST_Centroid(p.geom))::float8 AS lat,
                      ST_X(ST_Centroid(p.geom))::float8 AS lng
               FROM plots p
               WHERE p.household_id = $1
               ORDER BY (p.status = 'approved') DESC, p.id ASC`,
              [householdId],
            )
          : Promise.resolve({ rows: [] }),
      ]);

    authorityData = {
      sourceHouseholds: householdVisible
        ? [
            {
              householdCode: String(raw.householdCode),
              householdName: safeStampHouseholdName,
              avatarUrl:
                canShowStampRawPii || hasConsent
                  ? typeof raw.avatarUrl === "string" && raw.avatarUrl
                    ? raw.avatarUrl
                    : null
                  : null,
              villageName: String(raw.villageName || ""),
              phone: canShowStampRawPii
                ? String(raw.householdPhone || "")
                : maskFarmerPhone(raw.householdPhone),
              cccdMasked: String(raw.cccdMasked || ""),
              status: String(raw.householdStatus || "qualified"),
              publicTraceConsent: Boolean(raw.publicTraceConsent),
              contributedKg: stampWeightKg,
              contributedPlotCode: stampPlotCode ?? fallbackHhPlotsRes.rows[0]?.code ?? null,
              plots: stampPlotCode
                ? [
                    {
                      plotCode: stampPlotCode,
                      zoneCode: pucCode,
                      sheetNo: (raw.sheetNo as string | null) ?? null,
                      parcelNo: (raw.parcelNo as string | null) ?? null,
                      variety: (raw.variety as string | null) ?? null,
                      plantedYear:
                        raw.plantedYear !== null && raw.plantedYear !== undefined
                          ? Number(raw.plantedYear)
                          : null,
                      areaHa: raw.areaHa !== null && raw.areaHa !== undefined ? Number(raw.areaHa) : 0,
                      status: String(raw.plotStatus || "approved"),
                      source: (raw.plotSource as string | null) ?? null,
                      lat: raw.lat !== null && raw.lat !== undefined ? Number(raw.lat) : null,
                      lng: raw.lng !== null && raw.lng !== undefined ? Number(raw.lng) : null,
                      geometryJson: (raw.geometryJson as string | null) ?? null,
                    },
                  ]
                : fallbackHhPlotsRes.rows.map((p) => ({
                    plotCode: p.code,
                    zoneCode: p.zone_code || pucCode,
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
          ]
        : [],
      cultivationDiaries: normalizeEvidenceMediaRows(diariesRes.rows),
      inspectionMinutes: normalizeEvidenceMediaRows(minutesRows),
      internalViolations: violationRows,
      immutableChangeLogs,
    };
  }

  const resolvedQrToken = raw.qrToken ? String(raw.qrToken) : null;
  // (4f) Không lộ dữ liệu nháp hộ dân chưa duyệt trên trang công khai
  const hideUnverifiedStampFields =
    isDraftOrUnverified && viewerTier === "public" && !canShowOwnerStampFields;
  const sanitizedFarmerStamp = {
    serialCode: String(raw.serialCode),
    qrToken: resolvedQrToken,
    status: String(raw.status),
    activatedAt: raw.activatedAt ?? null,
    fruitWeightKg: hideUnverifiedStampFields ? null : stampWeightKg,
    grade: hideUnverifiedStampFields ? null : raw.grade ? String(raw.grade) : null,
    harvestDate: hideUnverifiedStampFields ? null : harvestedOn,
    ...(hasConsent || canShowOwnerStampFields ? { householdName: String(raw.householdName) } : {}),
  };

  const publicStampStatus = isRevoked ? "revoked" : isDraftOrUnverified ? "unverified" : "valid";
  const linkedLotVerifiedOn =
    linkedLot && linkedLot.status !== "sampling"
      ? maxIsoDate([linkedLot.phytosanitaryIssuedOn, linkedLot.exportedOn, linkedLot.packedOn])
      : null;
  const dossierVerifiedOn =
    isDraftOrUnverified && !isRevoked
      ? null
      : isRevoked
        ? maxIsoDate([raw.updatedAt, raw.activatedAt, linkedLotVerifiedOn, harvestedOn]) ||
          toIsoDateOnly(raw.createdAt)
        : linkedLotVerifiedOn ||
          toIsoDateOnly(raw.activatedAt) ||
          harvestedOn ||
          toIsoDateOnly(raw.updatedAt) ||
          toIsoDateOnly(raw.createdAt);

  return {
    verifiedAt: verification.verifiedAt,
    isFarmerStamp: true,
    farmerStamp: sanitizedFarmerStamp,
    lot: {
      code: linkedLot ? String(linkedLot.code) : String(raw.serialCode),
      qrCode: String(raw.serialCode),
      qrToken: resolvedQrToken,
      harvestedOn,
      packedOn,
      exportedOn,
      weightTons: stampWeightKg !== null ? Number((stampWeightKg / 1000).toFixed(4)) : 0,
      householdCount: 1,
      market: String(linkedLot?.market || "Hàng cao cấp thương hiệu riêng & Xuất khẩu"),
      status: isRevoked ? "revoked" : raw.status === "activated" ? "exported" : "sampling",
      packhouseCode,
    },
    accessControl: buildAccessControlPayload(access, ctx, fieldAuditPass, temporaryGrant),
    publicData: {
      lotIdentity: {
        productName: "Sầu riêng tuyển chọn thương hiệu HTX Cư Né",
        variety: String(raw.variety || "").trim(),
        lotCode: linkedLot ? String(linkedLot.code) : String(raw.serialCode),
        qrToken: resolvedQrToken,
        scannedCode: cleanCode,
        traceUnit: "fruit",
        traceUnitLabel: "Tem định danh từng quả (Dòng cao cấp / Thương hiệu riêng)",
        weightTons: stampWeightKg !== null ? Number((stampWeightKg / 1000).toFixed(4)) : 0,
        itemWeightKg: hideUnverifiedStampFields ? null : stampWeightKg,
        itemGrade: hideUnverifiedStampFields ? null : raw.grade ? String(raw.grade) : null,
        market: String(linkedLot?.market || "Dòng cao cấp & Xuất khẩu chính ngạch"),
        status: publicStampStatus,
        dossierVerifiedOn,
        statusLabel: isRevoked
          ? "Tem đã thu hồi - Không lưu thông"
          : isDraftOrUnverified
            ? "Chưa kiểm chứng - Bản khai chưa duyệt"
            : "Hợp lệ - Đã kích hoạt xuất vườn",
        revokedReason: isRevoked ? "Tem đã bị thu hồi trên hệ thống quản lý của Hợp tác xã." : null,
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
        groupName: "Nhóm vườn sầu riêng VietGAP HTX Cư Né",
        participatingHouseholdCount: 1,
        consentedHouseholds: hasConsent ? [String(raw.householdName)] : [],
        consentNote: hasConsent
          ? "Hộ thành viên đã đồng ý công khai tên trên tem truy xuất."
          : "Theo quy định bảo vệ dữ liệu cá nhân, thông tin hộ canh tác được đại diện bởi Hợp tác xã Cư Né.",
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
        allClear: !isRevoked && !hasRealtimeSuspension && publicStampStatus === "valid",
        hasSuspensionAlert: isRevoked || hasRealtimeSuspension,
        lotStatus: publicStampStatus,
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
          "Sản phẩm được thu hái từ vùng trồng áp dụng quy trình VietGAP và kiểm soát thời gian cách ly thuốc BVTV.",
        inspectionNote: lastInspectionOn
          ? `Vùng trồng đã được kiểm tra định kỳ (đợt gần nhất: ${lastInspectionOn}).`
          : "Vùng trồng được kiểm tra, giám sát định kỳ bởi Ban Kỹ thuật HTX Cư Né.",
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
          ? "Đã cấp giấy chứng nhận kiểm dịch thực vật theo lô"
          : "Áp dụng theo lô xuất khẩu của cơ sở đóng gói",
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
