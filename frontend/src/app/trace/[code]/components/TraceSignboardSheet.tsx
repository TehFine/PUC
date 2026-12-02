"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { isSafeMediaUrl, isSafeTraceCode } from "@/utils/url-safety";
import { splitCoopHeaderLines, type A4DossierSectionItem } from "../PaginatedA4Dossier";
import {
  DOSSIER_CONTRIBUTORS_COPY,
  DOSSIER_SHEET_COPY,
  HOUSEHOLD_COMMUNE_COPY,
  PLOT_DOSSIER_COPY,
  UNIT_DOSSIER_OVERRIDES,
} from "../trace-dossier-copy";
import {
  buildAuthorizedMapParcels,
  buildAuthHouseholdSlices,
  buildAuthPlotByCode,
  buildPackingSpecRows,
  buildPlotLinkByCode,
  computeFarmerMonogram,
} from "../trace-dossier-helpers";
import {
  TRACE_UI_COPY,
  formatTraceDate,
  formatTraceDateTime,
  formatTraceNumber,
  formatTracePlotsUnit,
  getTraceEmptyText,
  getTraceQrAlt,
  localizeAdminLocation,
  localizeCoopName,
  localizeGrowingZoneName,
  localizeLabName,
  localizeMarket,
  localizePackhouseName,
  localizeProductName,
  localizeTraceUnitLabel,
  localizeVariety,
  localizeVillageLabel,
  localizeZoneStatusLabel,
  rememberTraceKindHint,
  type TraceLang,
  type TraceTargetKind,
} from "../trace-i18n";
import { DOSSIER_EXTENDED_COPY } from "../trace-tier-copy";
import type {
  AuthorizedTraceParcel,
  AuthPlotLookupEntry,
  TraceAccessControl,
  TraceAuthorityHousehold,
  TraceAuthorityPlot,
  TraceData,
  TracePreviewMediaState,
  TracePublicData,
  TracePublicLabTest,
} from "../trace-types";
import {
  buildContributorsTableSection,
  buildLotTimelineTableRows,
  renderCommercialLotPartiesContent,
  renderCommercialLotSummaryKv,
} from "./TraceLotPublicSections";
import { buildAuthorityTierSections, buildEnterpriseTierSections } from "./TraceTierSections";

export interface PreparedDossierSheetModel {
  dossierMeasureKey: string;
  headerFullNode: ReactNode;
  headerContNode: ReactNode;
  dossierSections: A4DossierSectionItem[];
  renderPageFooter: (pageIdx: number, totalPages: number) => ReactNode;
  firstLab: TracePublicLabTest | null;
  authorizedMapParcels: AuthorizedTraceParcel[];
}

export function buildPreparedDossierSheetModel(params: {
  data: TraceData;
  pub: TracePublicData;
  ac: TraceAccessControl;
  activeKind: TraceTargetKind;
  fallbackUnitSerial: string | null;
  lang: TraceLang;
  qrSrc: string;
  onPreviewMedia: (media: TracePreviewMediaState) => void;
  onOpenGisModal: (hh: TraceAuthorityHousehold, plot: TraceAuthorityPlot) => void;
}): PreparedDossierSheetModel {
  const {
    data,
    pub,
    ac,
    activeKind,
    fallbackUnitSerial,
    lang,
    qrSrc,
    onPreviewMedia,
    onOpenGisModal,
  } = params;

  const t = TRACE_UI_COPY[lang];
  const docCopy = DOSSIER_SHEET_COPY[lang];
  const plotCopy = PLOT_DOSSIER_COPY[lang];
  const hhCommuneCopy = HOUSEHOLD_COMMUNE_COPY[lang];
  const unitCopy = UNIT_DOSSIER_OVERRIDES[lang];
  const extCopy = DOSSIER_EXTENDED_COPY[lang];
  const contribCopy = DOSSIER_CONTRIBUTORS_COPY[lang];

  const isPlotDossier = activeKind === "plot";
  const isHouseholdDossier = activeKind === "household";
  const isOrchardOrHousehold = isPlotDossier || isHouseholdDossier;
  const isBoxDossier = activeKind === "box";
  const isFruitDossier = activeKind === "fruit";

  const plotSb = data.plotSignboard ?? null;
  const hhDossier = data.householdDossier ?? null;
  const farmerProf = data.farmerProfile ?? null;
  const communeContrib = data.communeLotContributions ?? null;

  const safeFarmerAvatarUrl = isSafeMediaUrl(farmerProf?.avatarUrl)
    ? (farmerProf!.avatarUrl as string)
    : null;
  const safeLotProductImageUrl = isSafeMediaUrl(pub.lotIdentity.productImageUrl)
    ? (pub.lotIdentity.productImageUrl as string)
    : null;

  const labs = pub.labTests;
  const firstLab = labs[0] ?? null;
  const anyLabFail = labs.some(
    (lt) =>
      lt.result !== "pass" ||
      Number(lt.cdMgKg) > 0.05 ||
      lt.yellowOPositive ||
      (lt.chlorpyrifosMgKg ?? 0) > 0.01,
  );
  const mb = pub.massBalanceSummary;

  const localizedVariety = localizeVariety(
    (isHouseholdDossier ? hhDossier?.varieties : isPlotDossier ? plotSb?.variety : null) ||
      pub.lotIdentity.variety,
    lang,
  );

  const householdCodeRef =
    hhDossier?.householdCode ||
    farmerProf?.householdCode ||
    (isHouseholdDossier ? fallbackUnitSerial || pub.lotIdentity.scannedCode : null);
  const plotCode = isHouseholdDossier
    ? householdCodeRef || pub.lotIdentity.scannedCode
    : plotSb?.plotCode || fallbackUnitSerial || pub.lotIdentity.scannedCode;
  const plotAreaHa = isHouseholdDossier
    ? hhDossier && hhDossier.totalAreaHa > 0
      ? hhDossier.totalAreaHa
      : (farmerProf?.totalAreaHa ?? mb?.totalAreaHa ?? 0)
    : plotSb && plotSb.areaHa > 0
      ? plotSb.areaHa
      : (mb?.totalAreaHa ?? 0);
  const plotTreeCount = isHouseholdDossier
    ? hhDossier?.totalTrees && hhDossier.totalTrees > 0
      ? hhDossier.totalTrees
      : farmerProf?.totalTrees && farmerProf.totalTrees > 0
        ? farmerProf.totalTrees
        : (mb?.totalTreeCount ?? 0)
    : plotSb?.treeCount && plotSb.treeCount > 0
      ? plotSb.treeCount
      : (mb?.totalTreeCount ?? 0);
  const hhPlotCount = hhDossier?.plotCount ?? farmerProf?.plotCount ?? 0;

  const displayPucCode = pub.growingZone.pucCode || getTraceEmptyText("notRegistered", lang);
  const displayPhcCode = pub.packhouse.code || getTraceEmptyText("notUpdated", lang);

  const sealDiaryTotal =
    pub.integritySeal &&
    pub.integritySeal.journalCount !== undefined &&
    pub.integritySeal.sprayCount !== undefined
      ? pub.integritySeal.journalCount + pub.integritySeal.sprayCount
      : (pub.integritySeal?.verifiedDiaryRecords ?? 0) +
        (pub.integritySeal?.selfDeclaredDiaryRecords ?? 0);
  const sealMinuteCount = pub.integritySeal?.minuteCount ?? 0;

  const rawVillageSource = isHouseholdDossier
    ? hhDossier?.villageName || farmerProf?.villageName
    : plotSb?.villageName || farmerProf?.villageName;
  const plotVillageText = rawVillageSource ? localizeVillageLabel(rawVillageSource, lang) : "";
  const plotPlantedYear = plotSb?.plantedYear ?? null;
  const plotLinkedLotCode =
    (isHouseholdDossier ? hhDossier?.linkedLotCode : plotSb?.linkedLotCode) ??
    communeContrib?.lots[0]?.lotCode ??
    (pub.lotIdentity.lotCode &&
    pub.lotIdentity.lotCode.toUpperCase() !== pub.growingZone.pucCode.toUpperCase()
      ? pub.lotIdentity.lotCode
      : null);

  const isPlotSuspended =
    pub.lotIdentity.status === "revoked" ||
    plotSb?.plotStatus === "violation" ||
    hhDossier?.householdStatus === "violation";
  const isPlotPending =
    pub.lotIdentity.status === "pending" ||
    pub.lotIdentity.status === "unverified" ||
    plotSb?.plotStatus === "pending" ||
    hhDossier?.householdStatus === "pending";
  const journalOk = !(pub.integritySeal && !pub.integritySeal.chainVerified);

  const hasNumericScale = isOrchardOrHousehold
    ? plotAreaHa > 0
    : pub.lotIdentity.itemWeightKg !== null || pub.lotIdentity.weightTons > 0;

  const scaleDisplay = isOrchardOrHousehold
    ? plotAreaHa > 0
      ? `${formatTraceNumber(plotAreaHa, lang)} ha`
      : plotCode
    : pub.lotIdentity.itemWeightKg !== null
      ? `${formatTraceNumber(pub.lotIdentity.itemWeightKg, lang)} kg`
      : pub.lotIdentity.weightTons > 0
        ? `${formatTraceNumber(pub.lotIdentity.weightTons * 1000, lang)} kg`
        : localizeTraceUnitLabel(pub.lotIdentity.traceUnit, pub.lotIdentity.traceUnitLabel, lang);

  const scaleSubline = isHouseholdDossier
    ? hhPlotCount > 0 && plotTreeCount > 0
      ? `${formatTracePlotsUnit(hhPlotCount, lang)}, ${formatTraceNumber(plotTreeCount, lang)} ${plotCopy.treesUnit}`
      : hhPlotCount > 0
        ? formatTracePlotsUnit(hhPlotCount, lang)
        : plotTreeCount > 0
          ? plotCopy.fruitingTreesFmt(formatTraceNumber(plotTreeCount, lang))
          : ""
    : isPlotDossier
      ? plotTreeCount > 0
        ? plotCopy.fruitingTreesFmt(formatTraceNumber(plotTreeCount, lang))
        : ""
      : pub.lotIdentity.itemGrade
        ? t.hero.gradeFmt(pub.lotIdentity.itemGrade)
        : pub.lotIdentity.itemWeightKg === null && pub.lotIdentity.weightTons > 0
          ? `${formatTraceNumber(pub.lotIdentity.weightTons, lang)} ${docCopy.tonsUnit}`
          : "";

  const lotStatusTone =
    pub.lotIdentity.status === "revoked"
      ? "is-danger"
      : pub.lotIdentity.status === "pending" || pub.lotIdentity.status === "unverified"
        ? "is-warn"
        : "is-ok";

  const coopDisplay = localizeCoopName(pub.producer.cooperativeName, lang);
  const coopLines = splitCoopHeaderLines(coopDisplay, lang);

  const orchardSteps = isOrchardOrHousehold
    ? plotCopy.buildSteps({
        plotCode,
        pucCode: pub.growingZone.pucCode,
        coopName: coopDisplay,
        areaText: plotAreaHa > 0 ? `${formatTraceNumber(plotAreaHa, lang)} ha` : plotCode,
        treesText:
          plotTreeCount > 0
            ? `${formatTraceNumber(plotTreeCount, lang)} ${plotCopy.treesUnit}`
            : null,
        assessedOn: mb?.assessedOn ?? null,
        lastCareOn: (isHouseholdDossier ? hhDossier?.lastCareOn : plotSb?.lastCareOn) ?? null,
        lastInspOn:
          (isHouseholdDossier ? hhDossier?.lastInspectionOn : plotSb?.lastInspectionOn) ?? null,
        minuteCode:
          (isHouseholdDossier ? hhDossier?.latestMinuteCode : plotSb?.latestMinuteCode) ?? null,
        minuteOfficer:
          (isHouseholdDossier ? hhDossier?.latestMinuteOfficer : plotSb?.latestMinuteOfficer) ??
          null,
        firstLabCode: firstLab?.code ?? null,
        firstLabName: firstLab ? localizeLabName(firstLab.lab, lang) : null,
        firstLabOn: firstLab?.sampledOn ?? null,
        anyLabFail,
        isSuspended: isPlotSuspended,
        isPending: isPlotPending,
        journalOk,
        journalCount: pub.integritySeal?.journalCount ?? 0,
        sprayCount: pub.integritySeal?.sprayCount ?? 0,
        isHousehold: isHouseholdDossier,
      })
    : [];

  const visibleLotTimelineSteps = !isOrchardOrHousehold
    ? (() => {
        const recorded = pub.timeline.filter(
          (st) => Boolean(st.date) || st.status === "completed" || st.status === "warning",
        );
        return recorded.length > 0 ? recorded : pub.timeline.slice(0, 1);
      })()
    : [];

  const unitPrimaryCode =
    fallbackUnitSerial ||
    (pub.lotIdentity.scannedCode !== pub.lotIdentity.qrToken
      ? pub.lotIdentity.scannedCode
      : pub.lotIdentity.lotCode);
  const hasDistinctParentLot = Boolean(
    pub.lotIdentity.lotCode &&
      pub.lotIdentity.lotCode.toUpperCase() !== unitPrimaryCode.toUpperCase() &&
      pub.lotIdentity.lotCode.toUpperCase() !== pub.growingZone.pucCode.toUpperCase(),
  );

  const activeDocTitle = isHouseholdDossier
    ? hhCommuneCopy.hhDocTitle
    : isPlotDossier
      ? plotCopy.docTitle
      : isBoxDossier
        ? unitCopy.boxDocTitle
        : isFruitDossier
          ? unitCopy.fruitDocTitle
          : docCopy.docTitle;

  const activePrimaryPrefix = isHouseholdDossier
    ? hhCommuneCopy.hhCodePrefix
    : isPlotDossier
      ? plotCopy.plotCodePrefix
      : isBoxDossier
        ? unitCopy.boxCodePrefix
        : isFruitDossier
          ? unitCopy.fruitCodePrefix
          : docCopy.lotNoPrefix;

  const activePrimaryCode = isOrchardOrHousehold
    ? plotCode
    : isBoxDossier || isFruitDossier
      ? unitPrimaryCode
      : pub.lotIdentity.lotCode;

  const contribRows = pub.producer.dossierContributors ?? [];
  const contribTier: "public" | "enterprise" | "authority" =
    pub.producer.dossierContributorsTier ??
    (ac.viewerTier === "authority"
      ? "authority"
      : ac.viewerTier === "enterprise" || ac.fieldAuditPass?.active
        ? "enterprise"
        : "public");
  const showContributorsTable = !isOrchardOrHousehold && !data.isFarmerStamp;
  const entData = data.enterpriseData ?? null;
  const authData = data.authorityData ?? null;
  const hasSeparateFieldAuditSheet = Boolean(isPlotDossier && data.fieldAuditData);

  const plotLinkByCode = buildPlotLinkByCode(entData);
  const authPlotByCode = buildAuthPlotByCode(authData);

  const showEntZones = Boolean(entData && entData.sourceZones.length > 1);
  const showEntQuota = Boolean(
    !hasSeparateFieldAuditSheet &&
      entData?.massBalance &&
      (entData.massBalance.plots.length > 0 || entData.massBalance.zoneMaxQuotaKg > 0),
  );
  const packingSpecRows = buildPackingSpecRows(entData, pub, lang);

  const authPrimaryHh =
    isOrchardOrHousehold && authData && authData.sourceHouseholds.length > 0
      ? authData.sourceHouseholds[0]
      : null;
  const authPrimaryPlotEntry = isPlotDossier
    ? (authPlotByCode.get(plotCode.trim().toUpperCase()) ??
      (authPrimaryHh && authPrimaryHh.plots.length > 0
        ? { hh: authPrimaryHh, plot: authPrimaryHh.plots[0] }
        : null))
    : null;

  const plotCadastralSheet =
    authPrimaryPlotEntry?.plot.sheetNo ?? data.fieldAuditData?.plotProfile.sheetNo ?? null;
  const plotCadastralParcel =
    authPrimaryPlotEntry?.plot.parcelNo ?? data.fieldAuditData?.plotProfile.parcelNo ?? null;
  const plotCenterLat = authPrimaryPlotEntry?.plot.lat ?? null;
  const plotCenterLng = authPrimaryPlotEntry?.plot.lng ?? null;
  const hasAuthPrimaryPlotGis = Boolean(
    authPrimaryPlotEntry &&
      (authPrimaryPlotEntry.plot.geometryJson ||
        (authPrimaryPlotEntry.plot.lat !== null && authPrimaryPlotEntry.plot.lng !== null)),
  );

  const authHouseholdPlots: AuthPlotLookupEntry[] = [];
  if (isHouseholdDossier && authData && authData.sourceHouseholds.length > 0) {
    for (const hh of authData.sourceHouseholds) {
      for (const p of hh.plots) {
        authHouseholdPlots.push({ hh, plot: p });
      }
    }
  }

  const authHhSlices = buildAuthHouseholdSlices(
    authData,
    showContributorsTable,
    isOrchardOrHousehold,
  );

  const resolvedDossierVerifiedOn =
    pub.lotIdentity.dossierVerifiedOn !== undefined
      ? pub.lotIdentity.dossierVerifiedOn
      : pub.verification.dossierVerifiedOn !== undefined
        ? pub.verification.dossierVerifiedOn
        : pub.lotIdentity.status === "pending" || pub.lotIdentity.status === "unverified"
          ? null
          : pub.phytosanitary.issuedOn ||
            pub.milestones.exportedOn ||
            pub.milestones.packedOn ||
            pub.milestones.harvestedOn ||
            mb?.assessedOn ||
            null;

  const dossierMeasureKey = [
    activeKind,
    activePrimaryCode,
    lang,
    ac.viewerTier,
    hasSeparateFieldAuditSheet ? "split-audit-a4" : "single-deck",
    isOrchardOrHousehold
      ? orchardSteps.map((s) => `${s.stepNo}:${s.detail.length}:${s.statusLabel}`).join(",")
      : visibleLotTimelineSteps
          .map(
            (s) => `${s.status}:${s.detail.length}:${s.eventCode || ""}:${s.recordedByName || ""}`,
          )
          .join(","),
    labs.map((l) => `${l.code}:${l.result}:${l.cdMgKg}:${l.yellowOPositive}`).join(","),
    contribTier,
    contribRows.length,
    contribRows
      .map(
        (r) =>
          `${r.index}:${r.visibilityLevel}:${r.weightKg ?? ""}:${r.sharePct}:${r.complianceStatus}:${r.householdCode || ""}`,
      )
      .join(","),
    communeContrib
      ? `${communeContrib.totalLots}:${communeContrib.totalContributedKg}:${communeContrib.lots.length}`
      : "no-cl",
    Boolean(safeFarmerAvatarUrl),
    Boolean(safeLotProductImageUrl),
    `${pub.lotIdentity.weightTons ?? ""}:${pub.lotIdentity.itemWeightKg ?? ""}:${pub.lotIdentity.avgBrix ?? ""}:${pub.lotIdentity.gradeAPct ?? ""}:${pub.lotIdentity.temperatureC ?? ""}:${pub.lotIdentity.vehiclePlate ?? ""}`,
    `${plotAreaHa}:${plotTreeCount}:${hhPlotCount}:${plotPlantedYear ?? ""}`,
    pub.lotIdentity.brandName || "",
    pub.lotIdentity.expiryOn || "",
    pub.lotIdentity.storageCondition || "",
    pub.lotIdentity.matchedEventCode || "",
    pub.growingZone.status || "",
    pub.growingZone.validUntil || "",
    pub.growingZone.gaccCode || "",
    pub.growingZone.geoCheck
      ? `${pub.growingZone.geoCheck.checkedPlotCount}:${pub.growingZone.geoCheck.mismatchPlotCount}`
      : "no-gc",
    pub.packhouse.status || "",
    pub.packhouse.gaccCode || "",
    pub.producer.coopTaxCode || "",
    pub.phytosanitary.certNo || "",
    pub.integritySeal
      ? `${pub.integritySeal.chainVerified}:${pub.integritySeal.totalSealedRecords}:${pub.integritySeal.verifiedDiaryRecords ?? ""}:${pub.integritySeal.selfDeclaredDiaryRecords ?? ""}`
      : "no-seal",
    mb ? `${mb.withinQuota}:${mb.cumulativeUsedKg}:${mb.zoneMaxQuotaKg}` : "no-mb",
    pub.lotIdentity.rawLotStatus || pub.lotIdentity.status,
    resolvedDossierVerifiedOn || "pending",
    Boolean(qrSrc),
    entData
      ? [
          showEntZones ? `${entData.sourceZones.length}:${entData.totalSourceWeightKg}` : 0,
          entData.massBalance
            ? `${entData.massBalance.withinQuota}:${entData.massBalance.cumulativeUsedKg}:${entData.massBalance.plots.length}`
            : "no-mb",
          entData.detailedLabTests.map((l) => `${l.code}:${l.result}:${l.cdMgKg}`).join(","),
          (entData.evidenceLogs ?? [])
            .map((d) => `${d.entryOn}:${d.verificationStatus || ""}:${d.detail?.length ?? 0}`)
            .join(","),
          packingSpecRows.map((r) => `${r.label}:${r.value}`).join("|"),
        ].join(";")
      : "no-ent",
    authData
      ? [
          authHhSlices.length,
          authHouseholdPlots.length,
          `${plotCadastralSheet || ""}:${plotCadastralParcel || ""}:${plotCenterLat ?? ""}:${plotCenterLng ?? ""}`,
          authData.cultivationDiaries
            .map((d) => `${d.entryOn}:${d.verificationStatus || ""}:${d.detail?.length ?? 0}`)
            .join(","),
          authData.inspectionMinutes.map((m) => `${m.code}:${m.result}`).join(","),
          authData.internalViolations.length,
          authData.immutableChangeLogs?.length ?? 0,
          authData.immutableChangeLogs?.[0]?.id ?? 0,
        ].join(";")
      : "no-auth",
  ].join("|");

  const headerFullNode = (
    <header className="tr-doc-head">
      <div className="tr-doc-brand">
        <div className="tr-doc-logo-box" aria-hidden="true">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/newlogo.png"
            alt=""
            width={26}
            height={26}
            className="tr-doc-logo-img"
            loading="lazy"
            decoding="async"
          />
        </div>
        <div className="tr-doc-brand-copy">
          <strong className="tr-doc-org-name">
            <span className="tr-doc-org-line">{coopLines.line1}</span>
            {coopLines.line2 && <span className="tr-doc-org-line">{coopLines.line2}</span>}
          </strong>
          <span className="tr-doc-org-sub">
            {localizeAdminLocation(pub.growingZone.adminLocation, lang)}
          </span>
        </div>
      </div>

      <div className="tr-doc-title-block">
        <h1 className="tr-doc-main-title">{activeDocTitle}</h1>
        <div className="tr-doc-date-line">
          {docCopy.verifiedDatePrefix}{" "}
          <span>
            {resolvedDossierVerifiedOn
              ? formatTraceDate(resolvedDossierVerifiedOn, lang)
              : docCopy.verifiedDatePending}
          </span>
        </div>
      </div>
    </header>
  );

  const headerContNode = (
    <header className="tr-doc-head-cont">
      <strong className="tr-doc-cont-org">{coopDisplay}</strong>
      <span className="tr-doc-cont-meta">
        {activeDocTitle} / {activePrimaryPrefix}: {activePrimaryCode}
      </span>
    </header>
  );

  const plotFinalStatusText = isHouseholdDossier
    ? isPlotSuspended
      ? hhCommuneCopy.hhStatusRevoked
      : isPlotPending
        ? hhCommuneCopy.hhStatusPending
        : hhCommuneCopy.hhStatusValid
    : isPlotSuspended
      ? plotCopy.plotStatusRevoked
      : isPlotPending
        ? plotCopy.plotStatusPending
        : plotCopy.plotStatusValid;

  const farmerDisplayTitle =
    farmerProf?.displayName ||
    (pub.producer.consentedHouseholds[0]
      ? pub.producer.consentedHouseholds[0]
      : householdCodeRef
        ? contribCopy.memberByCodeFmt(householdCodeRef)
        : t.producerPackhouse.representedByCoop);
  const farmerMonogram = computeFarmerMonogram(
    farmerDisplayTitle,
    farmerProf?.isAnonymized ?? pub.producer.consentedHouseholds.length === 0,
  );

  const partiesSection: A4DossierSectionItem = {
    key: "parties",
    content: isOrchardOrHousehold ? (
      <section className="tr-doc-parties" aria-label={t.zone.title}>
        <div className="tr-doc-party-col">
          <div className="tr-doc-farmer-card">
            <div className="tr-doc-farmer-avatar-frame">
              {safeFarmerAvatarUrl ? (
                <button
                  type="button"
                  className="tr-doc-farmer-avatar-btn"
                  onClick={() =>
                    onPreviewMedia({
                      urls: [safeFarmerAvatarUrl],
                      title: farmerDisplayTitle,
                      subtitle: householdCodeRef
                        ? `${hhCommuneCopy.hhCodePrefix}: ${householdCodeRef}`
                        : undefined,
                    })
                  }
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={safeFarmerAvatarUrl}
                    alt={farmerDisplayTitle}
                    className="tr-doc-farmer-avatar-img"
                    loading="eager"
                    decoding="async"
                  />
                </button>
              ) : (
                <div className="tr-doc-farmer-avatar-fallback" aria-hidden="true">
                  <span className="tr-doc-farmer-monogram">{farmerMonogram}</span>
                  <span className="tr-doc-farmer-monogram-sub">
                    {hhCommuneCopy.portraitFallbackSub}
                  </span>
                </div>
              )}
            </div>

            <div className="tr-doc-farmer-meta">
              <span className="tr-doc-party-kicker">
                {isHouseholdDossier
                  ? hhCommuneCopy.hhProfileKicker
                  : plotCopy.plotProfileHeading}
              </span>
              <strong className="tr-doc-party-name">
                {isHouseholdDossier ? farmerDisplayTitle : plotCopy.plotTitleFmt(plotCode)}
              </strong>
              <div className="tr-doc-party-lines">
                {isHouseholdDossier ? (
                  <span>
                    {extCopy.hhCodePrefix}: {plotCode}
                  </span>
                ) : (
                  <>
                    <span>
                      {hhCommuneCopy.ownerPrefix}: {farmerDisplayTitle}
                    </span>
                    {householdCodeRef && isSafeTraceCode(householdCodeRef) && (
                      <span>
                        {extCopy.hhCodePrefix}:{" "}
                        <Link
                          href={`/trace/${encodeURIComponent(householdCodeRef)}`}
                          className="tr-doc-code-link"
                          onClick={() => rememberTraceKindHint(householdCodeRef, "household")}
                        >
                          {householdCodeRef}
                        </Link>
                      </span>
                    )}
                  </>
                )}
                {plotVillageText &&
                  plotVillageText.trim().toLowerCase() !==
                    localizeAdminLocation(pub.growingZone.adminLocation, lang)
                      .trim()
                      .toLowerCase() && <span>{plotVillageText}</span>}
                <span>{plotCopy.cropVarietyYearFmt(localizedVariety, plotPlantedYear)}</span>
                {authPrimaryHh?.phone && (
                  <span>
                    {extCopy.phonePrefix}: {authPrimaryHh.phone}
                  </span>
                )}
                {authPrimaryHh?.cccdMasked && (
                  <span>
                    {extCopy.cccdPrefix}: {authPrimaryHh.cccdMasked}
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>

        <div className="tr-doc-party-col">
          <span className="tr-doc-party-kicker">{plotCopy.zoneOversightHeading}</span>
          <strong className="tr-doc-party-name">
            {localizeGrowingZoneName(pub.growingZone.name, lang)}
          </strong>
          <div className="tr-doc-party-lines">
            <span>{t.processPhyto.standardValue}</span>
            {pub.growingZone.validUntil && (
              <span>
                {docCopy.validUntilPrefix}: {formatTraceDate(pub.growingZone.validUntil, lang)}
              </span>
            )}
          </div>
          <div className="tr-doc-party-code">
            {docCopy.zoneCodeLabel}: {displayPucCode}
          </div>
          {pub.growingZone.pucCode && (
            <div
              className={`tr-doc-party-code-sub${pub.growingZone.status === "active" || !pub.growingZone.status ? " is-ok" : " is-warn"}`}
            >
              {docCopy.zoneStatusPrefix}:{" "}
              {localizeZoneStatusLabel(pub.growingZone.status, pub.growingZone.statusLabel, lang)}
            </div>
          )}
          {pub.growingZone.gaccCode && (
            <div className="tr-doc-party-code-sub">
              {docCopy.gaccPrefix}: {pub.growingZone.gaccCode}
            </div>
          )}
        </div>
      </section>
    ) : (
      renderCommercialLotPartiesContent({
        pub,
        lang,
        coopDisplay,
        displayPucCode,
        displayPhcCode,
        safeLotProductImageUrl,
        onPreviewMedia,
      })
    ),
  };

  const contributorsSections = buildContributorsTableSection({
    showContributorsTable,
    contribRows,
    contribTier,
    lang,
    pub,
    displayPucCode,
    plotLinkByCode,
    authPlotByCode,
    onOpenGisModal,
  });

  const hasEntDetailedLabs = Boolean(entData && entData.detailedLabTests.length > 0);
  const ledgerLeftMeta = isOrchardOrHousehold
    ? plotCopy.processSectionTitle
    : `${docCopy.productMetaPrefix}: ${localizeProductName(
        pub.lotIdentity.productName,
        pub.lotIdentity.traceUnit,
        lang,
      )}, ${docCopy.varietyMetaPrefix}: ${localizedVariety}`;
  const ledgerRightMeta = isOrchardOrHousehold
    ? undefined
    : isBoxDossier || isFruitDossier
      ? `${activePrimaryPrefix}: ${unitPrimaryCode}${
          hasDistinctParentLot ? ` / ${unitCopy.parentLotPrefix}: ${pub.lotIdentity.lotCode}` : ""
        }`
      : `${
          pub.lotIdentity.matchedEventCode
            ? `${docCopy.matchedEventPrefix}: ${pub.lotIdentity.matchedEventCode} / `
            : ""
        }${docCopy.lotNoPrefix}: ${pub.lotIdentity.lotCode}${
          fallbackUnitSerial &&
          fallbackUnitSerial.toUpperCase() !== pub.lotIdentity.lotCode.toUpperCase()
            ? ` / ${docCopy.unitSerialPrefix}: ${fallbackUnitSerial}`
            : ""
        }`;

  const ledgerSection: A4DossierSectionItem = {
    key: "ledger",
    kind: "table",
    table: {
      sectionClassName: "tr-doc-ledger",
      ariaLabel: t.timeline.ariaLabel,
      title: ledgerLeftMeta,
      partTitleFmt: (part, total) => `${ledgerLeftMeta}${extCopy.partSuffixFmt(part, total)}`,
      metaRight: ledgerRightMeta,
      tableClassName: "tr-doc-table",
      thead: (
        <tr>
          <th className="col-no">{docCopy.colNo}</th>
          <th className="col-desc">
            {isOrchardOrHousehold ? plotCopy.colStage : docCopy.colStage}
          </th>
          <th className="col-unit">{docCopy.colUnit}</th>
          <th className="col-date">{docCopy.colDate}</th>
          <th className="col-status">{docCopy.colResult}</th>
        </tr>
      ),
      rows: isOrchardOrHousehold
        ? orchardSteps.map((st) => ({
            key: `orchard-step-${st.stepNo}`,
            node: (
              <tr>
                <td className="col-no">{st.stepNo}</td>
                <td className="col-desc">
                  <strong className="tr-doc-item-title">{st.title}</strong>
                  <span className="tr-doc-item-sub">{st.detail}</span>
                </td>
                <td className="col-unit">{st.unit}</td>
                <td className="col-date">{formatTraceDate(st.date, lang)}</td>
                <td className={`col-status ${st.statusTone}`}>{st.statusLabel}</td>
              </tr>
            ),
          }))
        : buildLotTimelineTableRows({
            visibleLotTimelineSteps,
            pub,
            lang,
            hasEntDetailedLabs,
            labs,
          }),
    },
  };

  const summarySection: A4DossierSectionItem = {
    key: "summary",
    content: (
      <section className="tr-doc-summary-split">
        <div className="tr-doc-total-box">
          <span className="tr-doc-total-label">
            {isHouseholdDossier
              ? hhCommuneCopy.hhScaleHeading
              : isPlotDossier
                ? plotCopy.plotScaleHeading
                : isBoxDossier
                  ? unitCopy.boxScaleHeading
                  : isFruitDossier
                    ? unitCopy.fruitScaleHeading
                    : pub.lotIdentity.itemWeightKg !== null
                      ? docCopy.unitWeightHeading
                      : docCopy.lotScaleHeading}
          </span>
          <div className="tr-doc-hatch-box">
            <strong className={`tr-doc-hatch-val${hasNumericScale ? "" : " is-label-mode"}`}>
              {scaleDisplay}
            </strong>
            {scaleSubline ? <span className="tr-doc-hatch-sub">{scaleSubline}</span> : null}
          </div>
        </div>

        {isOrchardOrHousehold ? (
          <dl className="tr-doc-kv-totals">
            {isPlotDossier && (plotCadastralSheet || plotCadastralParcel) && (
              <div className="tr-doc-kv-row">
                <dt>{plotCopy.rowCadastral}</dt>
                <dd>{extCopy.cadastralFmt(plotCadastralSheet, plotCadastralParcel)}</dd>
              </div>
            )}
            {isPlotDossier && plotCenterLat !== null && plotCenterLng !== null && (
              <div className="tr-doc-kv-row">
                <dt>{plotCopy.rowParcelCoord}</dt>
                <dd>
                  <div className="tr-doc-kv-gis-wrap">
                    <span>
                      {extCopy.coordFmt(
                        Number(plotCenterLat).toFixed(5),
                        Number(plotCenterLng).toFixed(5),
                      )}
                    </span>
                    {hasAuthPrimaryPlotGis && authPrimaryPlotEntry && (
                      <button
                        type="button"
                        className="tr-doc-gis-btn no-print"
                        onClick={() =>
                          onOpenGisModal(authPrimaryPlotEntry.hh, authPrimaryPlotEntry.plot)
                        }
                      >
                        {extCopy.openGisBtn}
                      </button>
                    )}
                  </div>
                </dd>
              </div>
            )}
            {(pub.integritySeal?.totalSealedRecords ?? 0) > 0 &&
              (() => {
                const jInfo = !journalOk
                  ? { main: docCopy.journalReviewText, sub: null }
                  : pub.integritySeal!.verifiedDiaryRecords !== undefined
                    ? docCopy.journalBreakdownFmt(
                        sealDiaryTotal,
                        pub.integritySeal!.verifiedDiaryRecords,
                        pub.integritySeal!.selfDeclaredDiaryRecords ?? 0,
                        sealMinuteCount,
                      )
                    : {
                        main: hhCommuneCopy.sealedRecordsCountFmt(
                          pub.integritySeal!.totalSealedRecords,
                        ),
                        sub: null,
                      };
                return (
                  <div className="tr-doc-kv-row">
                    <dt>{plotCopy.rowCareJournal}</dt>
                    <dd>
                      <span>{jInfo.main}</span>
                      {jInfo.sub && <span className="tr-doc-kv-sub">{jInfo.sub}</span>}
                    </dd>
                  </div>
                );
              })()}
            {firstLab && !(entData && entData.detailedLabTests.length > 0) && (
              <div className="tr-doc-kv-row">
                <dt>{plotCopy.rowPlotSampleTest}</dt>
                <dd className={anyLabFail ? "is-danger" : ""}>
                  <span>{firstLab.code}</span>
                  <span className="tr-doc-kv-sub">
                    {anyLabFail ? docCopy.heavyMetalFailText : docCopy.heavyMetalPassText}
                  </span>
                </dd>
              </div>
            )}
            {communeContrib && communeContrib.totalLots > 0 && communeContrib.lots.length === 0 ? (
              <div className="tr-doc-kv-row">
                <dt>{hhCommuneCopy.rowCommuneContrib}</dt>
                <dd>
                  {hhCommuneCopy.communeLotsInlineFmt(
                    communeContrib.totalLots,
                    formatTraceNumber(communeContrib.totalContributedKg, lang),
                  )}
                </dd>
              </div>
            ) : (!communeContrib || communeContrib.totalLots === 0) && plotLinkedLotCode ? (
              <div className="tr-doc-kv-row">
                <dt>{plotCopy.rowLatestLot}</dt>
                <dd>{plotLinkedLotCode}</dd>
              </div>
            ) : null}
            <div className="tr-doc-kv-row is-grand">
              <dt>
                {isHouseholdDossier ? hhCommuneCopy.rowHhFinalStatus : plotCopy.rowPlotFinalStatus}
              </dt>
              <dd className={lotStatusTone}>{plotFinalStatusText}</dd>
            </div>
          </dl>
        ) : (
          renderCommercialLotSummaryKv({
            pub,
            lang,
            activeKind,
            isBoxDossier,
            isFruitDossier,
            firstLab,
            anyLabFail,
            sealDiaryTotal,
            sealMinuteCount,
            mb,
            visibleLotTimelineSteps,
            lotStatusTone,
          })
        )}
      </section>
    ),
  };

  const communeLotsSections: A4DossierSectionItem[] =
    isOrchardOrHousehold && communeContrib && communeContrib.lots.length > 0
      ? [
          (() => {
            const hasHhHigherTotal =
              isPlotDossier &&
              communeContrib.householdTotalContributedKg !== undefined &&
              communeContrib.householdTotalContributedKg > communeContrib.totalContributedKg;
            const communeMetaRight = `${hhCommuneCopy.communeContribTotalFmt(
              communeContrib.totalLots,
              formatTraceNumber(communeContrib.totalContributedKg, lang),
            )}${
              hasHhHigherTotal && communeContrib.householdTotalLots
                ? ` / ${hhCommuneCopy.communeHouseholdWideFmt(
                    communeContrib.householdTotalLots,
                    formatTraceNumber(communeContrib.householdTotalContributedKg!, lang),
                  )}`
                : ""
            }`;

            return {
              key: "commune-lots",
              kind: "table",
              table: {
                sectionClassName: "tr-doc-ledger tr-doc-ext-block",
                title: hhCommuneCopy.communeContribSectionTitle,
                partTitleFmt: (part, total) =>
                  `${hhCommuneCopy.communeContribSectionTitle}${extCopy.partSuffixFmt(part, total)}`,
                metaRight: communeMetaRight,
                tableClassName: "tr-doc-table is-commune-lots",
                thead: (
                  <tr>
                    <th className="col-no">{extCopy.colNo}</th>
                    <th className="col-lot-ref">{hhCommuneCopy.colLotAndPackhouse}</th>
                    <th className="col-plot-src">{hhCommuneCopy.colPlotOrZone}</th>
                    <th className="col-date">{hhCommuneCopy.colHarvestDate}</th>
                    <th className="col-contrib-share">{hhCommuneCopy.colContributed}</th>
                    <th className="col-status">{hhCommuneCopy.colLotStatus}</th>
                  </tr>
                ),
                rows: communeContrib.lots.map((cl, idx) => {
                  const rowNum = idx + 1;
                  const lotHref =
                    cl.qrToken && isSafeTraceCode(cl.qrToken)
                      ? `/t/${encodeURIComponent(cl.qrToken)}`
                      : isSafeTraceCode(cl.lotCode)
                        ? `/trace/${encodeURIComponent(cl.lotCode)}`
                        : null;
                  const plotHref =
                    isHouseholdDossier && cl.plotCode && isSafeTraceCode(cl.plotCode)
                      ? `/trace/${encodeURIComponent(cl.plotCode)}`
                      : null;
                  const lotStateLabel =
                    cl.status === "exported"
                      ? hhCommuneCopy.lotExported
                      : cl.status === "in_transit"
                        ? hhCommuneCopy.lotInTransit
                        : cl.status === "delivered"
                          ? hhCommuneCopy.lotDelivered
                          : hhCommuneCopy.lotSampling;
                  const lotStateTone = cl.status === "sampling" ? "is-muted" : "is-ok";

                  return {
                    key: `${cl.lotCode}-${rowNum}`,
                    node: (
                      <tr>
                        <td className="col-no">{String(rowNum).padStart(2, "0")}.</td>
                        <td className="col-lot-ref">
                          {lotHref ? (
                            <Link
                              href={lotHref}
                              className="tr-doc-item-title tr-doc-inline-link"
                              onClick={() => {
                                rememberTraceKindHint(cl.lotCode, "lot");
                                rememberTraceKindHint(cl.qrToken, "lot");
                              }}
                            >
                              {cl.lotCode}
                            </Link>
                          ) : (
                            <strong className="tr-doc-item-title">{cl.lotCode}</strong>
                          )}
                          <span className="tr-doc-item-sub">
                            {localizePackhouseName(cl.packhouseName, lang)}
                          </span>
                          <span className="tr-doc-item-sub">
                            {docCopy.marketPrefix}: {localizeMarket(cl.market, lang)}
                          </span>
                        </td>
                        <td className="col-plot-src">
                          {cl.plotCode ? (
                            plotHref ? (
                              <Link
                                href={plotHref}
                                className="tr-doc-code-link"
                                onClick={() => rememberTraceKindHint(cl.plotCode, "plot")}
                              >
                                {cl.plotCode}
                              </Link>
                            ) : (
                              <strong>{cl.plotCode}</strong>
                            )
                          ) : (
                            <span>{displayPucCode}</span>
                          )}
                        </td>
                        <td className="col-date is-tabular">
                          {formatTraceDate(cl.harvestedOn, lang)}
                        </td>
                        <td className="col-contrib-share">
                          <strong className="tr-doc-contrib-wt">
                            {formatTraceNumber(cl.contributedKg, lang)} kg
                          </strong>
                          <span className="tr-doc-item-sub">
                            {hhCommuneCopy.shareOfLotFmt(cl.sharePct)}
                          </span>
                        </td>
                        <td className={`col-status ${lotStateTone}`}>{lotStateLabel}</td>
                      </tr>
                    ),
                  };
                }),
              },
            } satisfies A4DossierSectionItem;
          })(),
        ]
      : [];

  const enterpriseSections = buildEnterpriseTierSections({
    entData,
    authData,
    lang,
    displayPucCode,
    isPlotDossier,
    isHouseholdDossier,
    hasSeparateFieldAuditSheet,
    showEntZones,
    showEntQuota,
    packingSpecRows,
    plotLinkByCode,
    onPreviewMedia,
  });

  const authoritySections = buildAuthorityTierSections({
    authData,
    lang,
    isHouseholdDossier,
    hasSeparateFieldAuditSheet,
    authHouseholdPlots,
    authHhSlices,
    onOpenGisModal,
    onPreviewMedia,
  });

  const attestationSection: A4DossierSectionItem = {
    key: "attestation",
    content: (
      <section className="tr-doc-attest-grid">
        <div className="tr-doc-attest-col is-bordered">
          <strong className="tr-doc-attest-heading">
            {isOrchardOrHousehold ? plotCopy.certColHeading : docCopy.certColHeading}
          </strong>
          <p>
            {docCopy.supervisionPrefix}: {docCopy.supervisionUnitValue}
          </p>
          {firstLab && (
            <p>
              {docCopy.labUnitPrefix}: {localizeLabName(firstLab.lab, lang)}
            </p>
          )}
          {!isOrchardOrHousehold &&
            firstLab &&
            !(entData && entData.detailedLabTests.length > 0) &&
            !visibleLotTimelineSteps.some(
              (st) => st.step === 4 || st.key.includes("lab") || st.key.includes("test"),
            ) && (
              <p>
                {docCopy.labCertPrefix}: {firstLab.code}
              </p>
            )}
        </div>

        <div className="tr-doc-attest-col">
          <strong className="tr-doc-attest-heading">
            {isOrchardOrHousehold ? plotCopy.termsColHeading : docCopy.termsColHeading}
          </strong>
          <p>{isOrchardOrHousehold ? plotCopy.assuranceLine1 : docCopy.assuranceLine1}</p>
        </div>

        <div className="tr-doc-sign-col">
          <span className="tr-doc-sign-kicker">
            {isOrchardOrHousehold ? plotCopy.issuerHeading : docCopy.issuerHeading}
          </span>
          <div className="tr-doc-qr-wrap">
            {qrSrc ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={qrSrc}
                alt={getTraceQrAlt(activePrimaryCode, activeKind, lang)}
                width={80}
                height={80}
                className="tr-doc-qr-img"
                loading="lazy"
                decoding="async"
              />
            ) : (
              <div className="tr-doc-qr-placeholder" aria-hidden="true" />
            )}
          </div>
          <strong className="tr-doc-sign-org">{coopDisplay}</strong>
          <span className="tr-doc-sign-code">{activePrimaryCode}</span>
        </div>
      </section>
    ),
  };

  const dossierSections: A4DossierSectionItem[] = [
    partiesSection,
    ...contributorsSections,
    ledgerSection,
    summarySection,
    ...communeLotsSections,
    ...enterpriseSections,
    ...authoritySections,
    attestationSection,
  ];

  const renderPageFooter = (pageIdx: number, totalPages: number) => {
    const isLastPage = pageIdx === totalPages - 1;
    return (
      <footer className="tr-doc-footer">
        <div className="tr-doc-footer-bar">
          <span>{t.footer.line2}</span>
          <span>
            {isLastPage
              ? t.hero.verifiedAtFmt(formatTraceDateTime(pub.verification.verifiedAt, lang))
              : docCopy.continuedLabel}
            {totalPages > 1 ? `, ${docCopy.pageIndicatorFmt(pageIdx + 1, totalPages)}` : ""}
          </span>
        </div>
      </footer>
    );
  };

  const authorizedMapParcels = buildAuthorizedMapParcels(data);

  return {
    dossierMeasureKey,
    headerFullNode,
    headerContNode,
    dossierSections,
    renderPageFooter,
    firstLab,
    authorizedMapParcels,
  };
}
