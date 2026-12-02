import { CUNE_ADMIN_LOCATION } from "../../common/crud/village-scope";
import { camelRow, camelRows, publicAttachmentUrlSql } from "../../common/sql/rows";
import { hasPublicTable } from "../../common/sql/schema-cache";
import {
  buildAccessControlPayload,
  buildOfficerHouseholdFilter,
  elevateAccessWithGrant,
  evaluateAccessAndScope,
  isInScopeAuthorityStaff,
  recordScanAndVerify,
  resolveApprovedAccessGrant,
  resolveFieldAuditPass,
  resolveSensitiveTracePermissions,
} from "./traceability-access.helper";
import { queryLatestScopedMinute } from "./traceability-authority-queries.helper";
import {
  buildLotDossierContributors,
  buildLotEnterpriseAndAuthorityTiers,
  type LotContributorRow,
  type LotRawLabTestRow,
  type LotSourcePlotRow,
} from "./traceability-lot-tiers.helper";
import {
  buildGovernancePayload,
  computeLedgerIntegritySummary,
  computeMassBalanceSummary,
  resolveCoarseZoneMap,
  resolveLiveZoneAndPackhouseStatus,
} from "./traceability-pillars.helper";
import {
  addDaysIso,
  buildFiveStepTimeline,
  maxIsoDate,
  normalizeKrongBukAdminText,
  resolveAdminLocation,
  toIsoDateOnly,
} from "./traceability.helpers";
import {
  CCCD_MASKED_SQL,
  DEFAULT_COOP_NAME,
  TIER_RANK,
  type TimelineStep,
  type TraceRequestContext,
  type TraceResponse,
  type TraceRuntimeDeps,
} from "./traceability.types";

/** Xây dựng phản hồi 3 cấp cho Lô hàng / Thùng hàng / Tem con của lô. */
export async function buildLotTraceResponse(
  deps: TraceRuntimeDeps,
  params: {
    cleanCode: string;
    rawLotRow: Record<string, unknown>;
    scannedItem: Record<string, unknown> | null;
    matchedEventCode?: string | null;
    hasPlots: boolean;
    ctx: TraceRequestContext;
  },
): Promise<TraceResponse> {
  const { cleanCode, scannedItem, matchedEventCode, hasPlots, ctx } = params;
  const lotRow = camelRow<Record<string, unknown>>(params.rawLotRow);
  const internalLotId = Number(lotRow.id);
  const lotCode = String(lotRow.code);

  const isItemRecalled = scannedItem?.status === "recalled";
  const isRevoked = lotRow.status === "revoked" || isItemRecalled;
  const traceUnit: "lot" | "box" | "fruit" = scannedItem
    ? scannedItem.itemType === "fruit"
      ? "fruit"
      : "box"
    : "lot";

  // (4a) Truy vấn danh sách hộ & thửa nguồn đóng góp vào lô (lot_id <-> household_id + plot_code)
  const contribsRes = await deps.db.query<LotContributorRow>(
    `SELECT h.id AS household_id, h.name AS household_name, h.code AS household_code,
            h.phone, ${CCCD_MASKED_SQL} AS cccd_masked,
            h.status AS household_status, h.public_trace_consent,
            h.village_id, COALESCE(v.name, '') AS village_name, h.area_ha::float8 AS area_ha,
            ${publicAttachmentUrlSql("h.avatar_id")} AS avatar_url,
            hc.weight_kg::float8 AS weight_kg,
            NULLIF(hc.plot_code, '') AS plot_code
     FROM harvest_contributions hc
     JOIN households h ON h.id = hc.household_id
     LEFT JOIN villages v ON v.id = h.village_id
     WHERE hc.lot_id = $1
     ORDER BY hc.weight_kg DESC, hc.id ASC`,
    [internalLotId],
  );

  const contribHouseholds = contribsRes.rows;
  const contribHouseholdIds = [...new Set(contribHouseholds.map((h) => Number(h.household_id)))];
  const contribVillageIds = [
    ...new Set(
      contribHouseholds
        .map((h) => (h.village_id !== null && h.village_id !== undefined ? Number(h.village_id) : 0))
        .filter((vid) => vid > 0),
    ),
  ];
  const contribPlotCodes = [
    ...new Set(
      contribHouseholds
        .map((h) => (h.plot_code ? h.plot_code.trim().toUpperCase() : ""))
        .filter(Boolean),
    ),
  ];

  // Lấy thông tin thửa nguồn của các hộ/thửa đóng góp (ưu tiên plots PostGIS, dự phòng plot_signboard_tokens)
  const hasSignboards = await hasPublicTable(deps.db, "plot_signboard_tokens");
  let sourcePlots: LotSourcePlotRow[] = [];

  if (hasPlots && (contribHouseholdIds.length > 0 || contribPlotCodes.length > 0)) {
    sourcePlots = (
      await deps.db.query<LotSourcePlotRow>(
        `SELECT p.household_id, p.code,
                ${hasSignboards ? "COALESCE(p.qr_token, pst.qr_token)" : "p.qr_token"} AS qr_token,
                p.zone_code, p.sheet_no, p.parcel_no,
                p.variety, p.planted_year, p.area_ha::float8 AS area_ha,
                p.status, p.source,
                ST_AsGeoJSON(p.geom) AS geometry_json,
                ST_Y(ST_Centroid(p.geom))::float8 AS lat,
                ST_X(ST_Centroid(p.geom))::float8 AS lng
         FROM plots p
         ${hasSignboards ? "LEFT JOIN plot_signboard_tokens pst ON upper(pst.plot_code) = upper(p.code)" : ""}
         WHERE p.household_id = ANY($1::bigint[])
            OR (cardinality($2::text[]) > 0 AND upper(p.code) = ANY($2::text[]))
         ORDER BY p.id ASC`,
        [contribHouseholdIds, contribPlotCodes],
      )
    ).rows;
  } else if (hasSignboards && (contribHouseholdIds.length > 0 || contribPlotCodes.length > 0)) {
    sourcePlots = (
      await deps.db.query<LotSourcePlotRow>(
        `SELECT COALESCE(pst.household_id, 0)::bigint AS household_id,
                pst.plot_code AS code,
                pst.qr_token,
                pst.zone_code,
                NULL::text AS sheet_no,
                NULL::text AS parcel_no,
                pst.variety,
                pst.planted_year,
                pst.area_ha::float8 AS area_ha,
                'approved'::text AS status,
                'signboard'::text AS source,
                pst.geometry_json,
                pst.center_lat::float8 AS lat,
                pst.center_lng::float8 AS lng
         FROM plot_signboard_tokens pst
         WHERE pst.household_id = ANY($1::bigint[])
            OR (cardinality($2::text[]) > 0 AND upper(pst.plot_code) = ANY($2::text[]))
         ORDER BY pst.plot_code ASC`,
        [contribHouseholdIds, contribPlotCodes],
      )
    ).rows;
  }

  const exactSourcePlots =
    contribPlotCodes.length > 0
      ? sourcePlots.filter((p) => contribPlotCodes.includes(p.code.toUpperCase()))
      : sourcePlots;
  const effectivePlots = exactSourcePlots.length > 0 ? exactSourcePlots : sourcePlots;

  const allSourceAdminLocations = new Set<string>();
  for (const h of contribHouseholds) {
    allSourceAdminLocations.add(resolveAdminLocation(h.village_name, null));
  }
  for (const p of effectivePlots) {
    allSourceAdminLocations.add(resolveAdminLocation(null, p.zone_code));
  }
  if (allSourceAdminLocations.size === 0) {
    allSourceAdminLocations.add(CUNE_ADMIN_LOCATION);
  }

  const candidateZones = [
    ...new Set(
      effectivePlots
        .map((p) => (p.zone_code ? p.zone_code.trim() : ""))
        .filter(Boolean),
    ),
  ];
  const prelimPucCode = candidateZones[0] || "";

  const baseAccess = evaluateAccessAndScope(ctx, {
    targetKind: traceUnit,
    enterpriseId:
      lotRow.enterpriseId !== null && lotRow.enterpriseId !== undefined
        ? Number(lotRow.enterpriseId)
        : null,
    coopCode: String(lotRow.coopCode || "HTX-CUNE"),
    villageIds: contribVillageIds,
    adminLocations: [...allSourceAdminLocations],
  });
  const temporaryGrant = await resolveApprovedAccessGrant(
    deps,
    ctx,
    {
      scannedCode: cleanCode,
      targetKind: traceUnit,
      canonicalCodes: [
        lotCode,
        lotRow.qrToken ? String(lotRow.qrToken) : null,
        scannedItem?.serialCode ? String(scannedItem.serialCode) : null,
        scannedItem?.qrToken ? String(scannedItem.qrToken) : null,
      ],
      resolvedLotCode: lotCode,
      pucCode: prelimPucCode,
      coopCode: String(lotRow.coopCode || "HTX-CUNE"),
      distinctZoneCodes: candidateZones,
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

  const verifiedPlots = effectivePlots.filter((p) => p.status === "approved");
  const displayPlots = viewerTier === "public" && verifiedPlots.length > 0 ? verifiedPlots : effectivePlots;

  const distinctZoneCodes = [
    ...new Set(
      displayPlots
        .map((p) => (p.zone_code ? p.zone_code.trim() : ""))
        .filter((z) => z.length > 0),
    ),
  ];
  const primaryPucCode = distinctZoneCodes[0] || "";
  const primaryVillage = contribHouseholds[0]?.village_name || null;
  const fallbackAdminLocation = resolveAdminLocation(primaryVillage, primaryPucCode);

  const hasSuspendedPlot =
    effectivePlots.some((p) => p.status === "violation") ||
    contribHouseholds.some((h) => h.household_status === "violation");

  const initialPackhouseCode = String(
    lotRow.packhouseCode || lotRow.enterprisePackhouseCode || "",
  ).trim();

  const effectivePlotCodesForMinutes =
    contribPlotCodes.length > 0 ? contribPlotCodes : effectivePlots.map((p) => p.code);

  // (4f) Phiếu kiểm nghiệm nháp chỉ dành cho vai trò có quyền `testing:read`; còn lại chỉ lấy phiếu "đã kiểm chứng" (verified).
  const verifiedLabClause = canReadDraftLabs ? "" : "AND lt.record_status = 'verified'";
  const [labTestsRes, latestMinute, live] = await Promise.all([
    contribHouseholdIds.length > 0 || contribPlotCodes.length > 0
      ? deps.db.query(
          `SELECT lt.household_id, lt.code, h.name AS household_name, h.code AS household_code, lt.plot_code, lt.sampled_on,
                  lt.cd_mg_kg::float8 AS cd_mg_kg, lt.yellow_o_positive,
                  lt.residue_mg_kg::float8 AS residue_mg_kg, lt.chlorpyrifos_mg_kg::float8 AS chlorpyrifos_mg_kg,
                  lt.result, lt.lab, lt.record_status,
                  lt.lab_accreditation_code, lt.external_verify_code, lt.external_verify_url,
                  ${publicAttachmentUrlSql("lt.scan_attachment_id")} AS scan_url
           FROM lab_tests lt
           JOIN households h ON h.id = lt.household_id
           WHERE (
             lt.household_id = ANY($1::bigint[])
             OR (cardinality($2::text[]) > 0 AND upper(btrim(lt.plot_code)) = ANY($2::text[]))
           )
           ${verifiedLabClause}
           ORDER BY (CASE WHEN cardinality($2::text[]) > 0 AND upper(btrim(lt.plot_code)) = ANY($2::text[]) THEN 0 ELSE 1 END),
                    lt.sampled_on DESC, lt.id DESC
           LIMIT 30`,
          [contribHouseholdIds, contribPlotCodes],
        )
      : Promise.resolve({ rows: [] as Record<string, unknown>[] }),
    queryLatestScopedMinute(deps, contribHouseholdIds, effectivePlotCodesForMinutes),
    resolveLiveZoneAndPackhouseStatus(deps.db, {
      pucCode: primaryPucCode,
      enterpriseId: lotRow.enterpriseId ? Number(lotRow.enterpriseId) : null,
      packhouseCode: initialPackhouseCode,
      hasPlotOrHouseholdViolation: hasSuspendedPlot,
      hasPendingSource: lotRow.status === "sampling",
    }),
  ]);

  const rawLabTests = camelRows<LotRawLabTestRow>(labTestsRes.rows);

  const lastInspectionOn = toIsoDateOnly(latestMinute?.held_on);
  const latestMinuteCode = latestMinute?.code ?? null;
  const latestMinuteOfficer = latestMinute?.officer ?? null;
  const adminLocation = live.pucAdminLocation || fallbackAdminLocation;
  const packhouseName = String(
    lotRow.packhouseName || live.enterpriseName || lotRow.enterpriseName || "",
  ).trim();
  const packhouseCode = String(
    lotRow.packhouseCode || live.enterprisePackhouseCode || lotRow.enterprisePackhouseCode || "",
  ).trim();
  const rawPackhouseAddress = String(
    lotRow.packhouseAddress || live.enterpriseAddress || lotRow.enterpriseAddress || "",
  ).trim();
  const packhouseAddress = rawPackhouseAddress ? normalizeKrongBukAdminText(rawPackhouseAddress) : "";
  const pucStatus = live.pucStatus;
  const hasRealtimeSuspension =
    live.pucStatus === "suspended" ||
    live.pucStatus === "revoked" ||
    live.packhouseStatus !== "active";

  const canonicalKey = String(scannedItem?.qrToken || lotRow.qrToken || lotCode);
  const [verification, fieldAuditPass, coarseMap] = await Promise.all([
    recordScanAndVerify(deps, {
      scannedCode: cleanCode,
      canonicalKey,
      resolvedLotCode: lotCode,
      traceUnit,
      isRevoked,
      hasRealtimeSuspension,
      access,
      ctx,
    }),
    temporaryGrant?.matchedViaToken
      ? Promise.resolve(null)
      : resolveFieldAuditPass(deps, ctx, primaryPucCode, cleanCode, lotCode, true, candidateZones),
    resolveCoarseZoneMap(deps.db, hasPlots, primaryPucCode, adminLocation),
  ]);

  const rawLotStatus = String(lotRow.status || "sampling");
  const harvestedOn = toIsoDateOnly(lotRow.harvestedOn);
  const packedOn = toIsoDateOnly(lotRow.packedOn);
  const exportedOn = toIsoDateOnly(lotRow.exportedOn) || toIsoDateOnly(lotRow.departedAt);

  const latestLab = rawLabTests[0] ?? null;
  const latestLabSampledOn = toIsoDateOnly(latestLab?.sampledOn);
  const varietyDisplay = String(
    lotRow.variety ||
      [...new Set(displayPlots.map((p) => p.variety).filter(Boolean))].join(", ") ||
      "",
  ).trim();

  // (Mục 1 + 4f) Chỉ hiển thị hộ ĐỒNG Ý công khai VÀ đã duyệt đủ điều kiện ("qualified")
  const consentedHouseholdNames = [
    ...new Set(
      contribHouseholds
        .filter((h) => h.public_trace_consent === true && h.household_status === "qualified")
        .map((h) => h.household_name),
    ),
  ];

  const participatingHouseholdCount =
    contribHouseholdIds.length > 0 ? contribHouseholdIds.length : Number(lotRow.householdCount || 0);

  const totalContribKg =
    contribHouseholds.reduce((s, h) => s + Number(h.weight_kg || 0), 0) ||
    Number(lotRow.weightTons || 0) * 1000;
  const seasonYear = harvestedOn
    ? Number(harvestedOn.slice(0, 4)) || new Date().getFullYear()
    : new Date().getFullYear();

  const staffOfficerFilter = buildOfficerHouseholdFilter(ctx.user);
  const staffScopedHouseholdIds = staffOfficerFilter
    ? [
        ...new Set(
          contribHouseholds
            .filter((h) => {
              const hid = Number(h.household_id);
              const hhPlots = sourcePlots.filter(
                (p) =>
                  Number(p.household_id) === hid ||
                  (h.plot_code ? p.code.toUpperCase() === h.plot_code.toUpperCase() : false),
              );
              const adminLocations = [
                resolveAdminLocation(h.village_name, null),
                ...hhPlots.filter((p) => p.zone_code).map((p) => resolveAdminLocation(null, p.zone_code)),
              ];
              return staffOfficerFilter({
                villageId: h.village_id !== null ? Number(h.village_id) : null,
                adminLocations,
              });
            })
            .map((h) => Number(h.household_id)),
        ),
      ]
    : contribHouseholdIds;
  const staffScopedHouseholdIdSet = new Set(staffScopedHouseholdIds);
  const officerFilter =
    temporaryGrant?.active && temporaryGrant.grantedTier === "authority"
      ? null
      : staffOfficerFilter;
  const scopedContribHouseholds = officerFilter
    ? contribHouseholds.filter((h) => {
        const hid = Number(h.household_id);
        const hhPlots = sourcePlots.filter(
          (p) =>
            Number(p.household_id) === hid ||
            (h.plot_code ? p.code.toUpperCase() === h.plot_code.toUpperCase() : false),
        );
        const adminLocations = [
          resolveAdminLocation(h.village_name, null),
          ...hhPlots.filter((p) => p.zone_code).map((p) => resolveAdminLocation(null, p.zone_code)),
        ];
        return officerFilter({
          villageId: h.village_id !== null ? Number(h.village_id) : null,
          adminLocations,
        });
      })
    : contribHouseholds;
  const scopedHouseholdIds = [...new Set(scopedContribHouseholds.map((h) => Number(h.household_id)))];
  const scopedHouseholdIdSet = new Set(scopedHouseholdIds);
  const scopedPlotCodes = [
    ...new Set(
      scopedContribHouseholds
        .map((h) => (h.plot_code ? h.plot_code.trim().toUpperCase() : ""))
        .filter(Boolean),
    ),
  ];
  const scopedPlotCodeSet = new Set(scopedPlotCodes);
  const isPlotInOfficerScope = (p: { household_id: number; code: string }) =>
    !officerFilter ||
    scopedHouseholdIdSet.has(Number(p.household_id)) ||
    (!Number(p.household_id) && scopedPlotCodeSet.has(p.code.toUpperCase()));
  const scopedTotalContribKg = officerFilter
    ? scopedContribHouseholds.reduce((s, h) => s + Number(h.weight_kg || 0), 0)
    : totalContribKg;

  const unpinnedContribHouseholdIds = [
    ...new Set(
      contribHouseholds
        .filter((h) => !h.plot_code || !h.plot_code.trim())
        .map((h) => Number(h.household_id)),
    ),
  ];
  const unpinnedContribHouseholdIdSet = new Set(unpinnedContribHouseholdIds);
  const contribPlotCodeSet = new Set(contribPlotCodes.map((c) => c.trim().toUpperCase()));

  // Bảng hộ thành viên đóng góp vào lô trên tờ A4: phân tầng dữ liệu nghiêm ngặt theo vai trò & phạm vi trên máy chủ
  const hasEnterpriseView =
    TIER_RANK[viewerTier] >= TIER_RANK.enterprise || Boolean(fieldAuditPass?.active);
  const hasAuthorityView = viewerTier === "authority";
  const dossierContributors = buildLotDossierContributors({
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
  });

  const [integritySeal, massBalance] = await Promise.all([
    computeLedgerIntegritySummary(deps, contribHouseholdIds, contribPlotCodes, harvestedOn),
    computeMassBalanceSummary(deps.db, {
      seasonYear,
      pucCode: primaryPucCode,
      lotId: internalLotId,
      thisLotWeightKg: totalContribKg,
      scopedThisLotWeightKg: scopedTotalContribKg,
      plotCodes:
        contribPlotCodes.length > 0 ? contribPlotCodes : effectivePlots.map((p) => p.code),
      householdIds: unpinnedContribHouseholdIds,
      allowedPlotFilter: officerFilter
        ? (r) =>
            scopedHouseholdIdSet.has(Number(r.householdId)) ||
            (!Number(r.householdId) && scopedPlotCodeSet.has(r.plotCode.toUpperCase()))
        : undefined,
    }),
  ]);

  const phytoCertNo = lotRow.phytosanitaryCertNo ? String(lotRow.phytosanitaryCertNo) : null;
  const phytoIssuedOn = toIsoDateOnly(lotRow.phytosanitaryIssuedOn);

  const governance = await buildGovernancePayload(deps.db, {
    pucCode: primaryPucCode,
    cooperativeName: DEFAULT_COOP_NAME,
    participatingHouseholdCount,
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
          sampledOn: latestLabSampledOn,
          result: latestLab.result,
          labAccreditationCode: latestLab.labAccreditationCode,
        }
      : null,
    phytoCertNo,
  });

  // Kiểm nghiệm công khai: KHÔNG lộ tên chủ hộ và mã thửa riêng lẻ, có kèm mã đối chiếu gốc ISO/IEC 17025
  const publicLabTests = rawLabTests.slice(0, 3).map((lt) => ({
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
  }));

  const effectiveWeightTons =
    Number(lotRow.weightTons || 0) > 0
      ? Number(lotRow.weightTons)
      : totalContribKg > 0
        ? Number((totalContribKg / 1000).toFixed(3))
        : 0;
  const avgBrixVal =
    lotRow.avgBrix !== null && lotRow.avgBrix !== undefined ? Number(lotRow.avgBrix) : null;
  const gradeAPctVal =
    lotRow.gradeAPct !== null && lotRow.gradeAPct !== undefined ? Number(lotRow.gradeAPct) : null;
  const treatmentMethodVal = lotRow.treatmentMethod ? String(lotRow.treatmentMethod).trim() : null;
  const transporterVal = lotRow.transporter ? String(lotRow.transporter).trim() : null;
  const vehiclePlateVal = lotRow.vehiclePlate ? String(lotRow.vehiclePlate).trim() : null;
  const temperatureCVal =
    lotRow.temperatureC !== null && lotRow.temperatureC !== undefined
      ? Number(lotRow.temperatureC)
      : null;

  const rawTimeline = buildFiveStepTimeline({
    eventCodePrefix: lotCode,
    pucCode: primaryPucCode,
    pucStatus,
    packhouseStatus: live.packhouseStatus,
    lastFarmCheckOn: lastInspectionOn,
    latestMinuteCode,
    participatingHouseholdCount,
    harvestedOn,
    weightTons: effectiveWeightTons,
    avgBrix: avgBrixVal,
    packedOn,
    packhouseName,
    packhouseCode,
    gradeAPct: gradeAPctVal,
    treatmentMethod: treatmentMethodVal,
    latestLabOn: latestLabSampledOn,
    latestLabName: latestLab?.lab ?? null,
    latestLabResult: latestLab?.result ?? null,
    latestLabCode: latestLab?.code ?? null,
    latestLabCdMgKg: latestLab?.cdMgKg ?? null,
    latestLabResidueMgKg: latestLab?.residueMgKg ?? null,
    latestLabYellowO: latestLab?.yellowOPositive ?? null,
    exportedOn,
    lotStatus: isRevoked ? "revoked" : rawLotStatus,
    market: String(lotRow.market || "Xuất khẩu chính ngạch"),
    revokedReason: isRevoked && lotRow.revokedReason ? String(lotRow.revokedReason) : null,
    phytoCertNo,
    transporter: transporterVal,
    vehiclePlate: vehiclePlateVal,
    temperatureC: temperatureCVal,
  });

  // Đọc mã sự kiện chuẩn TCVN 12850 / GS1 EPCIS từ bảng `supply_chain_events` (không ghi DB trên truy vấn GET); chỉ lộ `recordedByName` ở Cấp 3 nội bộ.
  let timeline: TimelineStep[] = rawTimeline;
  if (await hasPublicTable(deps.db, "supply_chain_events")) {
    const evRows = (
      await deps.db.query<{
        step_order: number;
        event_code: string;
        recorded_by_name: string | null;
      }>(
        `SELECT step_order, event_code, recorded_by_name
         FROM supply_chain_events
         WHERE lot_id = $1
         ORDER BY step_order ASC`,
        [internalLotId],
      )
    ).rows;

    const evByStep = new Map(evRows.map((r) => [Number(r.step_order), r]));
    timeline = rawTimeline.map((st) => {
      const persisted = evByStep.get(st.step);
      return {
        ...st,
        eventCode: persisted?.event_code || st.eventCode,
        ...(isFullAuthorityStaff && !staffOfficerFilter && persisted?.recorded_by_name
          ? { recordedByName: persisted.recorded_by_name }
          : {}),
      };
    });
  }

  // Đối chiếu chéo ranh giới mã số vùng trồng (chống mượn mã PUC gán cho thửa ngoài vùng)
  const mismatchedPlots = effectivePlots.filter((p) => {
    if (!primaryPucCode) return false;
    const pz = (p.zone_code || "").trim().toUpperCase();
    return Boolean(pz) && pz !== primaryPucCode.trim().toUpperCase();
  });
  const publicZoneGeoCheck = {
    allPlotsMatchZone: mismatchedPlots.length === 0,
    checkedPlotCount: effectivePlots.length,
    mismatchPlotCount: mismatchedPlots.length,
  };

  // Kiểm tra tuân thủ cách ly PHI và phiếu kiểm nghiệm đã xác thực của lô
  const verifiedLabTests = rawLabTests.filter((lt) => !lt.recordStatus || lt.recordStatus === "verified");
  const allVerifiedLabsPass =
    verifiedLabTests.length > 0 &&
    verifiedLabTests.every(
      (lt) =>
        lt.result === "pass" &&
        !lt.yellowOPositive &&
        Number(lt.cdMgKg) <= 0.05 &&
        (lt.chlorpyrifosMgKg === null ||
          lt.chlorpyrifosMgKg === undefined ||
          Number(lt.chlorpyrifosMgKg) <= 0.01),
    );
  const complianceConfirmed =
    pucStatus === "active" &&
    !hasSuspendedPlot &&
    allVerifiedLabsPass &&
    !integritySeal.phiViolatedBeforeHarvest;

  const { enterpriseData, authorityData } = await buildLotEnterpriseAndAuthorityTiers(deps, {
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
  });

  const publicLotStatus = isRevoked ? "revoked" : lotRow.status === "sampling" ? "pending" : "valid";
  const legacyExportedFallbackOn =
    (rawLotStatus === "exported" || rawLotStatus === "delivered") && !packedOn && !exportedOn
      ? addDaysIso(harvestedOn, 2)
      : null;
  const dossierVerifiedOn =
    publicLotStatus === "pending"
      ? null
      : isRevoked
        ? maxIsoDate([lotRow.updatedAt, phytoIssuedOn, exportedOn, packedOn, harvestedOn]) ||
          toIsoDateOnly(lotRow.createdAt)
        : maxIsoDate([phytoIssuedOn, exportedOn, packedOn]) ||
          legacyExportedFallbackOn ||
          harvestedOn ||
          toIsoDateOnly(scannedItem?.printedAt) ||
          toIsoDateOnly(lotRow.updatedAt) ||
          toIsoDateOnly(lotRow.createdAt);
  const resolvedQrToken = String(scannedItem?.qrToken || lotRow.qrToken || "").trim() || null;

  return {
    verifiedAt: verification.verifiedAt,
    accessControl: buildAccessControlPayload(access, ctx, fieldAuditPass, temporaryGrant),
    // Trường tương thích ngược đã khử hoàn toàn thông tin nhạy cảm
    lot: {
      code: lotCode,
      qrCode: String(lotRow.qrCode || lotCode),
      qrToken: resolvedQrToken,
      harvestedOn,
      packedOn,
      exportedOn,
      weightTons: effectiveWeightTons,
      householdCount: participatingHouseholdCount,
      market: String(lotRow.market || "Xuất khẩu chính ngạch"),
      status: isRevoked ? "revoked" : rawLotStatus,
      packhouseCode,
    },
    item: scannedItem,
    // 9 nhóm thông tin chuẩn Mục 1 (Công khai) + trạng thái thời gian thực (4c) + 5 trụ cột bảo chứng minh bạch
    publicData: {
      lotIdentity: {
        productName: "Sầu riêng tươi nguyên trái (Durio zibethinus)",
        variety: varietyDisplay,
        brandName: lotRow.brandName ? String(lotRow.brandName).trim() : null,
        productImageUrl: lotRow.productImageUrl ? String(lotRow.productImageUrl).trim() : null,
        expiryOn: toIsoDateOnly(lotRow.expiryOn),
        storageCondition: lotRow.storageCondition ? String(lotRow.storageCondition).trim() : null,
        matchedEventCode: matchedEventCode ?? null,
        lotCode,
        qrToken: resolvedQrToken,
        scannedCode: cleanCode,
        traceUnit,
        traceUnitLabel:
          traceUnit === "box"
            ? "Thùng đóng gói định danh lô"
            : traceUnit === "fruit"
              ? "Tem định danh quả (Dòng cao cấp)"
              : "Lô hàng xuất xưởng / xuất khẩu",
        weightTons: effectiveWeightTons,
        itemWeightKg: scannedItem?.weightKg !== undefined ? Number(scannedItem.weightKg) : null,
        itemGrade: scannedItem?.grade ? String(scannedItem.grade) : null,
        market: String(lotRow.market || "Xuất khẩu chính ngạch"),
        status: publicLotStatus,
        rawLotStatus: isRevoked ? "revoked" : rawLotStatus,
        dossierVerifiedOn,
        avgBrix: avgBrixVal,
        gradeAPct: gradeAPctVal,
        treatmentMethod: treatmentMethodVal,
        transporter: transporterVal,
        vehiclePlate: vehiclePlateVal,
        temperatureC: temperatureCVal,
        statusLabel: isRevoked
          ? "Đã thu hồi - Không lưu thông"
          : rawLotStatus === "sampling"
            ? "Đang lấy mẫu kiểm định trước xuất"
            : rawLotStatus === "in_transit"
              ? "Lô hợp lệ - Đang vận chuyển lưu thông"
              : rawLotStatus === "delivered"
                ? "Lô hợp lệ - Đã bàn giao phân phối"
                : rawLotStatus === "exported"
                  ? "Lô hợp lệ - Đã thông quan xuất khẩu"
                  : "Lô hợp lệ - Đủ điều kiện lưu thông",
        revokedReason: isRevoked
          ? String(
              lotRow.revokedReason ||
                "Thu hồi theo quyết định kiểm soát chất lượng của đơn vị quản lý.",
            )
          : null,
      },
      growingZone: {
        name: live.pucName || "Vùng trồng sầu riêng liên kết HTX Nông nghiệp Cư Né",
        pucCode: primaryPucCode,
        gaccCode: live.pucGaccCode,
        mardApprovedOn: live.pucMardApprovedOn,
        gaccApprovedOn: live.pucGaccApprovedOn,
        geoCheck: publicZoneGeoCheck,
        additionalZoneCount: Math.max(0, distinctZoneCodes.length - 1),
        adminLocation,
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
        groupName: (() => {
          const communeLbl = /ea\s*kh[aă]l/i.test(adminLocation) ? "xã Ea Khăl" : "xã Krông Búk";
          return participatingHouseholdCount > 0
            ? `Liên tổ sản xuất sầu riêng VietGAP ${communeLbl} (${participatingHouseholdCount} hộ thành viên liên kết)`
            : `Liên tổ sản xuất sầu riêng VietGAP ${communeLbl}`;
        })(),
        participatingHouseholdCount,
        consentedHouseholds: consentedHouseholdNames,
        dossierContributorsTier: hasAuthorityView
          ? "authority"
          : hasEnterpriseView
            ? "enterprise"
            : "public",
        dossierContributors,
        consentNote:
          consentedHouseholdNames.length > 0
            ? "Chỉ hiển thị tên các hộ thành viên đã xác nhận đồng ý công khai thông tin trên mã QR."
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
        allClear: !isRevoked && !hasRealtimeSuspension && publicLotStatus === "valid",
        hasSuspensionAlert: isRevoked || hasRealtimeSuspension,
        lotStatus: publicLotStatus,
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
        sampledOn: latestLabSampledOn,
      },
      timeline,
      farmingProcess: {
        standard: "VietGAP và Nghị định thư Kiểm dịch thực vật Việt Nam - Trung Quốc (GACC)",
        complianceConfirmed,
        complianceNote: complianceConfirmed
          ? "Xác nhận tuân thủ quy trình canh tác thống nhất và đảm bảo thời gian cách ly thuốc BVTV an toàn trước ngày thu hoạch."
          : "Đang trong diện rà soát bổ sung hồ sơ tuân thủ quy trình kỹ thuật.",
        inspectionNote: lastInspectionOn
          ? `Vùng trồng đã được kiểm tra, giám sát định kỳ (đợt kiểm tra gần nhất: ${lastInspectionOn}).`
          : "Vùng trồng được Ban Kỹ thuật HTX Cư Né và cơ quan chuyên môn kiểm tra định kỳ trong vụ.",
      },
      labTests: publicLabTests,
      phytosanitary: {
        certNo: phytoCertNo,
        issuedOn: phytoIssuedOn,
        authority: "Chi cục Kiểm dịch Thực vật Vùng / Cục Bảo vệ Thực vật",
        statusLabel: phytoCertNo
          ? "Đã cấp giấy chứng nhận kiểm dịch thực vật"
          : "Cập nhật khi hoàn tất hồ sơ thông quan xuất khẩu",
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
