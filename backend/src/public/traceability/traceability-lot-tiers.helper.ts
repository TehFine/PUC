import { hasPublicColumn, hasPublicTable } from "../../common/sql/schema-cache";
import {
  queryScopedImmutableChangeLogs,
  queryScopedInspectionMinutes,
  queryScopedViolations,
  queryTier2CultivationEvidence,
} from "./traceability-authority-queries.helper";
import {
  maskFarmerPhone,
  normalizeEvidenceMediaRows,
  safeFieldPhotoUrlsSql,
  toIsoDateOnly,
} from "./traceability.helpers";
import {
  TIER_RANK,
  type DossierContributorEntry,
  type EvaluatedTraceAccess,
  type MassBalanceResult,
  type ResolvedFieldAuditPass,
  type TraceRequestContext,
  type TraceRuntimeDeps,
  type ViewerTier,
  type ZoneLiveStatus,
} from "./traceability.types";

export interface LotContributorRow {
  household_id: number;
  household_name: string;
  household_code: string;
  phone: string;
  cccd_masked: string;
  household_status: string;
  public_trace_consent: boolean;
  village_id: number | null;
  village_name: string;
  area_ha: number;
  avatar_url: string | null;
  weight_kg: number;
  plot_code: string | null;
}

export interface LotSourcePlotRow {
  household_id: number;
  code: string;
  qr_token: string | null;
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
}

export interface LotRawLabTestRow {
  householdId: number | null;
  code: string;
  householdName: string;
  householdCode: string;
  plotCode: string;
  sampledOn: string;
  cdMgKg: number;
  yellowOPositive: boolean;
  residueMgKg: number;
  chlorpyrifosMgKg: number | null;
  result: string;
  lab: string;
  recordStatus: string;
  labAccreditationCode: string | null;
  externalVerifyCode: string | null;
  externalVerifyUrl: string | null;
  scanUrl: string | null;
}

export function buildLotDossierContributors(params: {
  contribHouseholds: LotContributorRow[];
  sourcePlots: LotSourcePlotRow[];
  primaryPucCode: string;
  totalContribKg: number;
  hasAuthorityView: boolean;
  hasEnterpriseView: boolean;
  isFullAuthorityStaff: boolean;
  officerFilter: ((h: { villageId: number | null; adminLocations: string[] }) => boolean) | null;
  staffOfficerFilter: ((h: { villageId: number | null; adminLocations: string[] }) => boolean) | null;
  scopedHouseholdIdSet: Set<number>;
  staffScopedHouseholdIdSet: Set<number>;
  ctx: TraceRequestContext;
  access: EvaluatedTraceAccess;
}): DossierContributorEntry[] {
  const {
    contribHouseholds,
    sourcePlots,
    primaryPucCode,
    totalContribKg,
    hasAuthorityView,
    hasEnterpriseView,
    isFullAuthorityStaff,
    officerFilter,
    staffOfficerFilter,
    scopedHouseholdIdSet,
    staffScopedHouseholdIdSet,
    ctx,
    access,
  } = params;

  return contribHouseholds.map((h, idx) => {
    const hid = Number(h.household_id);
    const inOfficerScope = !officerFilter || scopedHouseholdIdSet.has(hid);
    const hPlots = sourcePlots.filter((p) => Number(p.household_id) === hid);
    const exactPlot = h.plot_code
      ? sourcePlots.find((p) => p.code.toUpperCase() === h.plot_code!.toUpperCase())
      : undefined;
    const cadastralPlot = exactPlot ?? (hPlots.length === 1 ? hPlots[0] : null);
    const hhTotalPlotsArea =
      hPlots.length > 0
        ? Number(hPlots.reduce((sum, p) => sum + Number(p.area_ha || 0), 0).toFixed(2))
        : 0;
    const contribPlotCode = exactPlot?.code || h.plot_code || null;
    const contribAreaHa = exactPlot
      ? Number(exactPlot.area_ha)
      : hhTotalPlotsArea > 0
        ? hhTotalPlotsArea
        : Number(h.area_ha || 0);
    const rowPucCode =
      exactPlot?.zone_code || hPlots.find((p) => p.zone_code)?.zone_code || primaryPucCode;
    const isConsentedQualified =
      h.public_trace_consent === true && h.household_status === "qualified";
    const hasViolation =
      h.household_status === "violation" ||
      Boolean(exactPlot && exactPlot.status === "violation") ||
      (!exactPlot && hPlots.some((p) => p.status === "violation"));
    const sharePct =
      totalContribKg > 0
        ? Number(((Number(h.weight_kg || 0) / totalContribKg) * 100).toFixed(1))
        : contribHouseholds.length > 0
          ? Number((100 / contribHouseholds.length).toFixed(1))
          : 100;

    if (hasAuthorityView && inOfficerScope) {
      const cadastralLabel =
        cadastralPlot?.sheet_no || cadastralPlot?.parcel_no
          ? `Tờ ${cadastralPlot.sheet_no || "-"} / Thửa ${cadastralPlot.parcel_no || "-"}`
          : null;
      const canShowRawFarmerPii =
        isFullAuthorityStaff && (!staffOfficerFilter || staffScopedHouseholdIdSet.has(hid));
      const safeAuthorityName =
        canShowRawFarmerPii || isConsentedQualified
          ? h.household_name
          : `Hộ thành viên ${h.household_code}`;
      return {
        index: idx + 1,
        visibilityLevel: "authority",
        isAnonymized: !canShowRawFarmerPii && !isConsentedQualified,
        displayName: safeAuthorityName,
        avatarUrl: canShowRawFarmerPii || isConsentedQualified ? h.avatar_url || null : null,
        householdCode: h.household_code,
        villageName: h.village_name,
        pucCode: rowPucCode,
        sharePct,
        complianceStatus: hasViolation ? "review" : "valid",
        plotCode: contribPlotCode,
        areaHa: contribAreaHa,
        weightKg: Number(h.weight_kg || 0),
        phone: canShowRawFarmerPii ? h.phone || null : maskFarmerPhone(h.phone),
        cccdMasked: h.cccd_masked || null,
        cadastralLabel,
        publicConsent: Boolean(h.public_trace_consent),
      };
    }

    const isExplicitPublicView = ctx.requestedView?.trim().toLowerCase() === "public";
    const isOwnerFarmerRow =
      !isExplicitPublicView &&
      ctx.user?.role === "farmer" &&
      ctx.user.householdId !== null &&
      ctx.user.householdId !== undefined &&
      Number(ctx.user.householdId) === hid;

    if ((hasEnterpriseView && inOfficerScope) || isOwnerFarmerRow) {
      const isHtxOfficerInScope = ctx.user?.role === "htx_officer" && access.staffInScope;
      const canShowEntIdentity = isConsentedQualified || isHtxOfficerInScope || isOwnerFarmerRow;
      return {
        index: idx + 1,
        visibilityLevel: "enterprise",
        isAnonymized: !canShowEntIdentity,
        displayName: canShowEntIdentity ? h.household_name : null,
        avatarUrl: canShowEntIdentity ? h.avatar_url || null : null,
        householdCode: h.household_code,
        villageName: h.village_name,
        pucCode: rowPucCode,
        sharePct,
        complianceStatus: hasViolation ? "review" : "valid",
        plotCode: contribPlotCode,
        areaHa: contribAreaHa,
        weightKg: Number(h.weight_kg || 0),
        phone: null,
        cccdMasked: null,
        cadastralLabel: null,
        publicConsent: null,
      };
    }

    const allowPublicName = inOfficerScope && isConsentedQualified;
    return {
      index: idx + 1,
      visibilityLevel: "public",
      isAnonymized: !allowPublicName,
      displayName: allowPublicName ? h.household_name : null,
      avatarUrl: allowPublicName ? h.avatar_url || null : null,
      householdCode: h.household_code,
      villageName: h.village_name,
      pucCode: rowPucCode,
      sharePct,
      complianceStatus: hasViolation ? "review" : "valid",
      plotCode: null,
      areaHa: null,
      weightKg: null,
      phone: null,
      cccdMasked: null,
      cadastralLabel: null,
      publicConsent: null,
    };
  });
}

export async function buildLotEnterpriseAndAuthorityTiers(
  deps: TraceRuntimeDeps,
  params: {
    internalLotId: number;
    lotRow: Record<string, unknown>;
    viewerTier: ViewerTier;
    fieldAuditPass: ResolvedFieldAuditPass | null;
    ctx: TraceRequestContext;
    access: EvaluatedTraceAccess;
    isFullAuthorityStaff: boolean;
    canReadDraftLabs: boolean;
    canReadViolations: boolean;
    pucStatus: ZoneLiveStatus;
    primaryPucCode: string;
    varietyDisplay: string;
    participatingHouseholdCount: number;
    contribHouseholds: LotContributorRow[];
    scopedContribHouseholds: LotContributorRow[];
    sourcePlots: LotSourcePlotRow[];
    effectivePlots: LotSourcePlotRow[];
    rawLabTests: LotRawLabTestRow[];
    massBalance: MassBalanceResult;
    totalContribKg: number;
    scopedTotalContribKg: number;
    contribPlotCodes: string[];
    scopedPlotCodes: string[];
    contribPlotCodeSet: Set<string>;
    scopedPlotCodeSet: Set<string>;
    scopedHouseholdIds: number[];
    scopedHouseholdIdSet: Set<number>;
    staffScopedHouseholdIds: number[];
    staffScopedHouseholdIdSet: Set<number>;
    unpinnedContribHouseholdIds: number[];
    unpinnedContribHouseholdIdSet: Set<number>;
    officerFilter: ((h: { villageId: number | null; adminLocations: string[] }) => boolean) | null;
    staffOfficerFilter: ((h: { villageId: number | null; adminLocations: string[] }) => boolean) | null;
    isPlotInOfficerScope: (p: { household_id: number; code: string }) => boolean;
  },
): Promise<{
  enterpriseData?: Record<string, unknown>;
  authorityData?: Record<string, unknown>;
}> {
  const {
    internalLotId,
    lotRow,
    viewerTier,
    fieldAuditPass,
    ctx,
    access,
    isFullAuthorityStaff,
    canReadDraftLabs,
    canReadViolations,
    pucStatus,
    primaryPucCode,
    varietyDisplay,
    participatingHouseholdCount,
    contribHouseholds,
    scopedContribHouseholds,
    sourcePlots,
    effectivePlots,
    rawLabTests,
    massBalance,
    totalContribKg,
    scopedTotalContribKg,
    contribPlotCodes,
    scopedPlotCodes,
    contribPlotCodeSet,
    scopedPlotCodeSet,
    scopedHouseholdIds,
    scopedHouseholdIdSet,
    staffScopedHouseholdIds,
    staffScopedHouseholdIdSet,
    unpinnedContribHouseholdIds,
    unpinnedContribHouseholdIdSet,
    officerFilter,
    staffOfficerFilter,
    isPlotInOfficerScope,
  } = params;

  let enterpriseData: Record<string, unknown> | undefined;
  if (TIER_RANK[viewerTier] >= TIER_RANK.enterprise || fieldAuditPass?.active) {
    const visibleContribHouseholds = officerFilter ? scopedContribHouseholds : contribHouseholds;
    const visibleTotalContribKg = officerFilter ? scopedTotalContribKg : totalContribKg;
    const zoneMap = new Map<
      string,
      {
        zoneCode: string;
        villageName: string;
        householdIds: Set<number>;
        areaHa: number;
        weightKg: number;
        status: string;
      }
    >();

    if (visibleContribHouseholds.length > 0) {
      for (const h of visibleContribHouseholds) {
        const hPlots = sourcePlots.filter((p) => Number(p.household_id) === Number(h.household_id));
        const exactPlot = h.plot_code
          ? hPlots.find((p) => p.code.toUpperCase() === h.plot_code!.toUpperCase())
          : undefined;
        const zCode = exactPlot?.zone_code || hPlots.find((p) => p.zone_code)?.zone_code || primaryPucCode;
        const key = `${zCode}__${h.village_name}`;
        const cur = zoneMap.get(key) ?? {
          zoneCode: zCode,
          villageName: h.village_name,
          householdIds: new Set<number>(),
          areaHa: 0,
          weightKg: 0,
          status: pucStatus === "active" ? "Đủ điều kiện" : "Cần rà soát",
        };
        const hid = Number(h.household_id);
        if (exactPlot) {
          cur.areaHa = Number((cur.areaHa + Number(exactPlot.area_ha || 0)).toFixed(2));
        } else if (!cur.householdIds.has(hid)) {
          cur.areaHa = Number((cur.areaHa + Number(h.area_ha || 0)).toFixed(2));
        }
        cur.householdIds.add(hid);
        cur.weightKg = Number((cur.weightKg + Number(h.weight_kg || 0)).toFixed(1));
        if (h.household_status === "violation" || hPlots.some((p) => p.status === "violation")) {
          cur.status = "Cần rà soát";
        }
        zoneMap.set(key, cur);
      }
    } else if (!officerFilter) {
      zoneMap.set(primaryPucCode, {
        zoneCode: primaryPucCode,
        villageName: "Vùng liên kết HTX Cư Né",
        householdIds: new Set<number>(),
        areaHa: 0,
        weightKg: Number((Number(lotRow.weightTons || 0) * 1000).toFixed(1)),
        status: pucStatus === "active" ? "Đủ điều kiện" : "Cần rà soát",
      });
    }

    const sourceZones = [...zoneMap.values()].map((z) => ({
      zoneCode: z.zoneCode,
      villageName: z.villageName,
      householdCount: z.householdIds.size || (officerFilter ? 0 : participatingHouseholdCount),
      areaHa: z.areaHa,
      weightKg: z.weightKg,
      status: z.status,
      sharePct:
        visibleTotalContribKg > 0 ? Number(((z.weightKg / visibleTotalContribKg) * 100).toFixed(1)) : 100,
    }));

    const visibleLabTests = rawLabTests.filter((lt) => {
      const hid = lt.householdId !== null && lt.householdId !== undefined ? Number(lt.householdId) : 0;
      const pUpper = lt.plotCode ? lt.plotCode.trim().toUpperCase() : "";
      if (officerFilter) {
        if (!scopedHouseholdIdSet.has(hid) && (!pUpper || !scopedPlotCodeSet.has(pUpper))) {
          return false;
        }
      }
      if (lt.recordStatus !== "verified" && staffOfficerFilter && !staffScopedHouseholdIdSet.has(hid)) {
        return false;
      }
      if (viewerTier !== "authority" && contribPlotCodeSet.size > 0 && !unpinnedContribHouseholdIdSet.has(hid)) {
        if (pUpper && !contribPlotCodeSet.has(pUpper)) {
          return false;
        }
      }
      return true;
    });

    const effectiveTier2PlotCodes = officerFilter ? scopedPlotCodes : contribPlotCodes;
    const allVisiblePinnedToPlots =
      effectiveTier2PlotCodes.length > 0 &&
      visibleContribHouseholds.every((h) => Boolean(h.plot_code && h.plot_code.trim()));
    const tier2EvidenceLogs =
      viewerTier !== "authority"
        ? await queryTier2CultivationEvidence(deps.db, {
            householdIds: [...new Set(visibleContribHouseholds.map((h) => Number(h.household_id)))],
            plotCodes: effectiveTier2PlotCodes,
            restrictToPlotCodes: allVisiblePinnedToPlots,
            strictHouseholdScope: Boolean(officerFilter),
            canShowAllNames: ctx.user?.role === "htx_officer" && access.staffInScope,
            canShowVerifierPersonalName: ctx.user?.role === "htx_officer" && access.staffInScope,
            limit: 100,
          })
        : undefined;

    const scopedEffectivePlots = effectivePlots.filter(isPlotInOfficerScope);
    const scopedMismatchedPlots = scopedEffectivePlots.filter(
      (p) => (p.zone_code || primaryPucCode).trim().toUpperCase() !== primaryPucCode.trim().toUpperCase(),
    );

    enterpriseData = {
      sourceZones,
      totalSourceWeightKg: visibleTotalContribKg,
      massBalance: massBalance.enterpriseBreakdown,
      zoneGeoCheck: {
        primaryZoneCode: primaryPucCode,
        allPlotsMatchZone: scopedMismatchedPlots.length === 0,
        checkedPlotCount: scopedEffectivePlots.length,
        mismatchPlotCount: scopedMismatchedPlots.length,
        mismatchedPlotCodes: scopedMismatchedPlots.map((p) => p.code),
      },
      ...(tier2EvidenceLogs ? { evidenceLogs: tier2EvidenceLogs } : {}),
      fieldAuditSourcePlots: scopedEffectivePlots.slice(0, 12).map((p) => ({
        plotCode: p.code,
        qrToken: p.qr_token,
        zoneCode: p.zone_code || primaryPucCode,
        variety: p.variety || varietyDisplay,
        areaHa: p.area_ha,
        status: p.status,
      })),
      detailedLabTests: visibleLabTests.map((lt) => {
        const matchedPlot = sourcePlots.find((p) => p.code.toUpperCase() === lt.plotCode.toUpperCase());
        return {
          code: lt.code,
          zoneCode: matchedPlot?.zone_code || primaryPucCode,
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
        };
      }),
      packingSpecs: {
        gradeAPct: lotRow.gradeAPct ?? null,
        gradeBPct: lotRow.gradeBPct ?? null,
        gradeCPct: lotRow.gradeCPct ?? null,
        avgBrix: lotRow.avgBrix ?? null,
        treatmentMethod: lotRow.treatmentMethod ? String(lotRow.treatmentMethod) : null,
        transporter: lotRow.transporter ? String(lotRow.transporter) : null,
        vehiclePlate: lotRow.vehiclePlate ? String(lotRow.vehiclePlate) : null,
        temperatureC: lotRow.temperatureC ?? null,
        departedAt: lotRow.departedAt ? String(lotRow.departedAt) : null,
        estimatedArrival: lotRow.estimatedArrival ? String(lotRow.estimatedArrival) : null,
      },
    };
  }

  let authorityData: Record<string, unknown> | undefined;
  if (viewerTier === "authority") {
    const [hasMilestoneTable, hasJournalVerifyCol, hasSprayVerifyCol] = await Promise.all([
      hasPublicTable(deps.db, "care_milestone_declarations"),
      hasPublicColumn(deps.db, "journal_entries", "verification_status"),
      hasPublicColumn(deps.db, "spray_records", "verification_status"),
    ]);
    const diaryPlotCodes = officerFilter ? scopedPlotCodes : contribPlotCodes;
    const filterDiariesByPlot = diaryPlotCodes.length > 0;
    const hasStaffSubScope = Boolean(staffOfficerFilter);
    const violationHhIds = staffOfficerFilter ? staffScopedHouseholdIds : scopedHouseholdIds;
    const srVerifyCols = hasSprayVerifyCol
      ? `COALESCE(sr.verification_status, 'self_declared') AS verification_status,
         sr.verified_at,
         CASE
           WHEN COALESCE(sr.verification_status, 'self_declared') = 'verified' THEN
             CASE
               WHEN ($2::boolean AND (NOT $6::boolean OR sr.household_id = ANY($7::bigint[])))
                 THEN COALESCE(NULLIF(btrim(sr.verified_by_name), ''), 'Ban Kỹ thuật HTX')
               ELSE 'Ban Kỹ thuật HTX'
             END
           ELSE NULL
         END AS verified_by_name`
      : `'self_declared'::text AS verification_status, NULL::timestamptz AS verified_at, NULL::text AS verified_by_name`;
    const jeVerifyCols = hasJournalVerifyCol
      ? `COALESCE(je.verification_status, 'self_declared') AS verification_status,
         je.verified_at,
         CASE
           WHEN COALESCE(je.verification_status, 'self_declared') = 'verified' THEN
             CASE
               WHEN ($2::boolean AND (NOT $6::boolean OR je.household_id = ANY($7::bigint[])))
                 THEN COALESCE(NULLIF(btrim(je.verified_by_name), ''), 'Ban Kỹ thuật HTX')
               ELSE 'Ban Kỹ thuật HTX'
             END
           ELSE NULL
         END AS verified_by_name`
      : `'self_declared'::text AS verification_status, NULL::timestamptz AS verified_at, NULL::text AS verified_by_name`;
    const [diariesRes, minutesRows, violationRows, immutableChangeLogs] = await Promise.all([
      scopedHouseholdIds.length > 0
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
                      CASE
                        WHEN ($2::boolean AND (NOT $6::boolean OR sr.household_id = ANY($7::bigint[])))
                             OR (COALESCE(h.public_trace_consent, false) AND h.status = 'qualified')
                          THEN h.name
                        ELSE ('Hộ thành viên ' || h.code)
                      END AS recorder,
                      CASE
                        WHEN ($2::boolean AND (NOT $6::boolean OR sr.household_id = ANY($7::bigint[])))
                             OR (COALESCE(h.public_trace_consent, false) AND h.status = 'qualified')
                          THEN h.name
                        ELSE ('Hộ thành viên ' || h.code)
                      END AS household_name,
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
                      ${srVerifyCols},
                      ${safeFieldPhotoUrlsSql("sr.photo_ids", "sr.photo_id", hasMilestoneTable)} AS photo_urls,
                      sr.id AS sort_id
               FROM spray_records sr
               JOIN pesticides p ON p.id = sr.pesticide_id
               JOIN households h ON h.id = sr.household_id
               WHERE sr.household_id = ANY($1::bigint[])
                 AND (
                   NOT $3::boolean
                   OR sr.household_id = ANY($4::bigint[])
                   OR COALESCE(btrim(sr.plot_code), '') = ''
                   OR upper(btrim(sr.plot_code)) = ANY($5::text[])
                 )
               UNION ALL
               SELECT je.entry_on,
                      je.plot_code,
                      je.activity,
                      je.detail,
                      CASE
                        WHEN ($2::boolean AND (NOT $6::boolean OR je.household_id = ANY($7::bigint[])))
                             OR (COALESCE(h.public_trace_consent, false) AND h.status = 'qualified')
                          THEN je.recorder
                        ELSE 'Chủ hộ thành viên HTX'
                      END AS recorder,
                      CASE
                        WHEN ($2::boolean AND (NOT $6::boolean OR je.household_id = ANY($7::bigint[])))
                             OR (COALESCE(h.public_trace_consent, false) AND h.status = 'qualified')
                          THEN h.name
                        ELSE ('Hộ thành viên ' || h.code)
                      END AS household_name,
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
                      ${jeVerifyCols},
                      ${safeFieldPhotoUrlsSql("je.photo_ids", "je.photo_id", hasMilestoneTable)} AS photo_urls,
                      je.id AS sort_id
               FROM journal_entries je
               JOIN households h ON h.id = je.household_id
               WHERE je.household_id = ANY($1::bigint[])
                 AND (
                   NOT $3::boolean
                   OR je.household_id = ANY($4::bigint[])
                   OR COALESCE(btrim(je.plot_code), '') = ''
                   OR upper(btrim(je.plot_code)) = ANY($5::text[])
                 )
             ) combined
             ORDER BY entry_on DESC, sort_id DESC
             LIMIT 120`,
            [
              scopedHouseholdIds,
              isFullAuthorityStaff,
              filterDiariesByPlot,
              unpinnedContribHouseholdIds,
              diaryPlotCodes,
              hasStaffSubScope,
              staffScopedHouseholdIds,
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
        50,
      ),
      canReadViolations ? queryScopedViolations(deps.db, violationHhIds, scopedPlotCodes, 50) : Promise.resolve([]),
      queryScopedImmutableChangeLogs(deps.db, {
        lotId: officerFilter ? null : internalLotId,
        householdIds: officerFilter ? staffScopedHouseholdIds : scopedHouseholdIds,
        plotCodes: diaryPlotCodes,
        unpinnedHouseholdIds: unpinnedContribHouseholdIds,
        restrictHouseholdLogsToPlots: filterDiariesByPlot,
        canShowActorPersonalName: isFullAuthorityStaff && !staffOfficerFilter,
        canReadDraftLabs,
        limit: 80,
      }),
    ]);

    authorityData = {
      sourceHouseholds: scopedContribHouseholds.map((h) => {
        const hid = Number(h.household_id);
        const canShowRawPiiForHh =
          isFullAuthorityStaff && (!staffOfficerFilter || staffScopedHouseholdIdSet.has(hid));
        const isConsentedQualified = h.public_trace_consent === true && h.household_status === "qualified";
        return {
          householdCode: h.household_code,
          householdName:
            canShowRawPiiForHh || isConsentedQualified
              ? h.household_name
              : `Hộ thành viên ${h.household_code}`,
          avatarUrl: canShowRawPiiForHh || isConsentedQualified ? h.avatar_url || null : null,
          villageName: h.village_name,
          phone: canShowRawPiiForHh ? h.phone : maskFarmerPhone(h.phone),
          cccdMasked: h.cccd_masked,
          status: h.household_status,
          publicTraceConsent: h.public_trace_consent,
          contributedKg: h.weight_kg,
          contributedPlotCode: h.plot_code || null,
          plots: sourcePlots
            .filter((p) =>
              h.plot_code
                ? p.code.toUpperCase() === h.plot_code.toUpperCase()
                : Number(p.household_id) === Number(h.household_id),
            )
            .filter(isPlotInOfficerScope)
            .map((p) => ({
              plotCode: p.code,
              qrToken: p.qr_token,
              zoneCode: p.zone_code,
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
        };
      }),
      cultivationDiaries: normalizeEvidenceMediaRows(diariesRes.rows),
      inspectionMinutes: normalizeEvidenceMediaRows(minutesRows),
      internalViolations: violationRows,
      immutableChangeLogs,
    };
  }

  return { enterpriseData, authorityData };
}
