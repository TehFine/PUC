"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { isSafeTraceCode } from "@/utils/url-safety";
import type { A4DossierSectionItem, A4DossierTableRowItem } from "../PaginatedA4Dossier";
import {
  DOSSIER_CONTRIBUTORS_COPY,
  DOSSIER_SHEET_COPY,
  HOUSEHOLD_COMMUNE_COPY,
  UNIT_DOSSIER_OVERRIDES,
} from "../trace-dossier-copy";
import { sanitizeTraceTextConnectors } from "../trace-dossier-helpers";
import {
  TRACE_UI_COPY,
  formatTraceDate,
  formatTraceNumber,
  localizeAddress,
  localizeAdminLocation,
  localizeCoopName,
  localizeLotStatusLabel,
  localizeMarket,
  localizePackhouseName,
  localizePackhouseStatusLabel,
  localizeProductName,
  localizeTimelineStep,
  localizeVillageLabel,
  localizeZoneStatusLabel,
  rememberTraceKindHint,
  type TraceLang,
  type TraceTargetKind,
} from "../trace-i18n";
import { DOSSIER_EXTENDED_COPY } from "../trace-tier-copy";
import type {
  AuthPlotLookupEntry,
  PlotLinkEntry,
  TraceAuthorityHousehold,
  TraceAuthorityPlot,
  TraceDossierContributor,
  TraceMassBalanceSummary,
  TracePreviewMediaState,
  TracePublicData,
  TracePublicLabTest,
  TraceTimelineStep,
} from "../trace-types";

export function renderCommercialLotPartiesContent(params: {
  pub: TracePublicData;
  lang: TraceLang;
  coopDisplay: string;
  displayPucCode: string;
  displayPhcCode: string;
  safeLotProductImageUrl: string | null;
  onPreviewMedia: (media: TracePreviewMediaState) => void;
}): ReactNode {
  const {
    pub,
    lang,
    coopDisplay,
    displayPucCode,
    displayPhcCode,
    safeLotProductImageUrl,
    onPreviewMedia,
  } = params;
  const t = TRACE_UI_COPY[lang];
  const docCopy = DOSSIER_SHEET_COPY[lang];

  const localizedLegalCoop = pub.producer.coopLegalName
    ? localizeCoopName(pub.producer.coopLegalName, lang)
    : "";
  const hasDistinctLegalCoop = Boolean(
    localizedLegalCoop &&
      localizedLegalCoop.trim().toLowerCase() !== coopDisplay.trim().toLowerCase(),
  );
  const localizedAdminLoc = localizeAdminLocation(pub.growingZone.adminLocation, lang);
  const localizedCoopAddr = pub.producer.coopAddress
    ? localizeAddress(pub.producer.coopAddress, lang)
    : "";
  const hasDistinctCoopAddr = Boolean(
    localizedCoopAddr &&
      localizedCoopAddr.trim().toLowerCase() !== localizedAdminLoc.trim().toLowerCase(),
  );

  const hasOriginMetaLines = Boolean(
    hasDistinctLegalCoop ||
      pub.producer.coopTaxCode ||
      hasDistinctCoopAddr ||
      pub.growingZone.validUntil,
  );

  const originTextNode = (
    <div className="tr-doc-farmer-meta">
      <span className="tr-doc-party-kicker">{docCopy.originHeading}</span>
      {hasOriginMetaLines && (
        <div className="tr-doc-party-lines">
          {hasDistinctLegalCoop && (
            <span>
              {docCopy.producerEntityPrefix}: {localizedLegalCoop}
            </span>
          )}
          {pub.producer.coopTaxCode && (
            <span>
              {docCopy.taxCodePrefix}: {pub.producer.coopTaxCode}
            </span>
          )}
          {hasDistinctCoopAddr && <span>{localizedCoopAddr}</span>}
          {pub.growingZone.validUntil && (
            <span>
              {docCopy.validUntilPrefix}: {formatTraceDate(pub.growingZone.validUntil, lang)}
            </span>
          )}
        </div>
      )}
      <div className="tr-doc-party-code">
        {docCopy.zoneCodeLabel}: {displayPucCode}
        {pub.growingZone.additionalZoneCount > 0
          ? t.zone.linkedZonesSuffix(pub.growingZone.additionalZoneCount)
          : ""}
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
      {pub.growingZone.geoCheck && pub.growingZone.geoCheck.checkedPlotCount > 0 && (
        <div
          className={`tr-doc-party-code-sub${pub.growingZone.geoCheck.allPlotsMatchZone ? "" : " is-warn"}`}
        >
          {pub.growingZone.geoCheck.allPlotsMatchZone
            ? docCopy.geoCheckOkFmt(pub.growingZone.geoCheck.checkedPlotCount)
            : docCopy.geoCheckWarnFmt(
                pub.growingZone.geoCheck.mismatchPlotCount,
                pub.growingZone.geoCheck.checkedPlotCount,
              )}
        </div>
      )}
    </div>
  );

  return (
    <section
      className={`tr-doc-parties${safeLotProductImageUrl ? " has-portrait-card" : ""}`}
      aria-label={t.zone.title}
    >
      <div className="tr-doc-party-col">
        {safeLotProductImageUrl ? (
          <div className="tr-doc-farmer-card">
            <div className="tr-doc-farmer-avatar-frame">
              <button
                type="button"
                className="tr-doc-farmer-avatar-btn"
                onClick={() =>
                  onPreviewMedia({
                    urls: [safeLotProductImageUrl],
                    title: localizeProductName(
                      pub.lotIdentity.productName,
                      pub.lotIdentity.traceUnit,
                      lang,
                    ),
                    subtitle: `${docCopy.lotNoPrefix}: ${pub.lotIdentity.lotCode}`,
                  })
                }
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={safeLotProductImageUrl}
                  alt={localizeProductName(
                    pub.lotIdentity.productName,
                    pub.lotIdentity.traceUnit,
                    lang,
                  )}
                  className="tr-doc-farmer-avatar-img"
                  loading="eager"
                  decoding="async"
                />
              </button>
            </div>
            {originTextNode}
          </div>
        ) : (
          originTextNode
        )}
      </div>

      <div className="tr-doc-party-col">
        <span className="tr-doc-party-kicker">{docCopy.destinationHeading}</span>
        <strong className="tr-doc-party-name">
          {localizePackhouseName(pub.packhouse.name, lang)}
        </strong>
        <div className="tr-doc-party-lines">
          {pub.packhouse.address && <span>{localizeAddress(pub.packhouse.address, lang)}</span>}
          {pub.lotIdentity.brandName && (
            <span>
              {docCopy.brandPrefix}: {pub.lotIdentity.brandName}
            </span>
          )}
          <span>
            {docCopy.marketPrefix}: {localizeMarket(pub.lotIdentity.market, lang)}
          </span>
          <span>{t.processPhyto.standardValue}</span>
        </div>
        <div className="tr-doc-party-code">
          {docCopy.phcCodeLabel}: {displayPhcCode}
        </div>
        {pub.packhouse.code && (
          <div
            className={`tr-doc-party-code-sub${pub.packhouse.status === "active" || !pub.packhouse.status ? " is-ok" : " is-warn"}`}
          >
            {docCopy.phcStatusPrefix}:{" "}
            {localizePackhouseStatusLabel(
              pub.packhouse.status,
              pub.packhouse.statusLabel,
              lang,
            )}
          </div>
        )}
        {pub.packhouse.gaccCode && (
          <div className="tr-doc-party-code-sub">
            {docCopy.gaccPrefix}: {pub.packhouse.gaccCode}
          </div>
        )}
      </div>
    </section>
  );
}

export function buildContributorsTableSection(params: {
  showContributorsTable: boolean;
  contribRows: TraceDossierContributor[];
  contribTier: "public" | "enterprise" | "authority";
  lang: TraceLang;
  pub: TracePublicData;
  displayPucCode: string;
  plotLinkByCode: Map<string, PlotLinkEntry>;
  authPlotByCode: Map<string, AuthPlotLookupEntry>;
  onOpenGisModal: (hh: TraceAuthorityHousehold, plot: TraceAuthorityPlot) => void;
}): A4DossierSectionItem[] {
  const {
    showContributorsTable,
    contribRows,
    contribTier,
    lang,
    pub,
    displayPucCode,
    plotLinkByCode,
    authPlotByCode,
    onOpenGisModal,
  } = params;

  if (!showContributorsTable || contribRows.length === 0) return [];

  const docCopy = DOSSIER_SHEET_COPY[lang];
  const hhCommuneCopy = HOUSEHOLD_COMMUNE_COPY[lang];
  const extCopy = DOSSIER_EXTENDED_COPY[lang];
  const contribCopy = DOSSIER_CONTRIBUTORS_COPY[lang];

  const hasUnlockedRow =
    contribTier !== "public" || contribRows.some((r) => r.visibilityLevel !== "public");

  return [
    {
      key: "contributors",
      kind: "table",
      table: {
        sectionClassName: "tr-doc-ledger tr-doc-contributors",
        ariaLabel: contribCopy.sectionTitle,
        title: contribCopy.sectionTitle,
        partTitleFmt: (part, total) =>
          part === 1
            ? `${contribCopy.sectionTitle}${extCopy.partSuffixFmt(1, total)}`
            : contribCopy.continuedTitleFmt(part, total),
        tableClassName: `tr-doc-table is-contributors is-tier-${contribTier}`,
        thead: (
          <tr>
            <th className="col-no">{contribCopy.colNo}</th>
            <th className="col-hh">{contribCopy.colHousehold}</th>
            <th className="col-plot">
              {hasUnlockedRow ? contribCopy.colPlot : contribCopy.colZonePublic}
            </th>
            <th className="col-share">
              {hasUnlockedRow ? contribCopy.colWeightShare : contribCopy.colSharePublic}
            </th>
            <th className="col-status">{contribCopy.colCompliance}</th>
          </tr>
        ),
        rows: contribRows.map((row: TraceDossierContributor) => {
          const villageText = localizeVillageLabel(row.villageName, lang);
          const areaText =
            row.areaHa !== null && row.areaHa > 0 ? formatTraceNumber(row.areaHa, lang) : null;
          const isCompliant = row.complianceStatus !== "review";
          const plotKey = row.plotCode ? row.plotCode.trim().toUpperCase() : "";
          const plotLink = plotKey ? plotLinkByCode.get(plotKey) : undefined;
          const authPlotEntry =
            contribTier === "authority" && plotKey ? authPlotByCode.get(plotKey) : undefined;
          const hasAuthGis = Boolean(
            authPlotEntry &&
              (authPlotEntry.plot.geometryJson ||
                (authPlotEntry.plot.lat !== null && authPlotEntry.plot.lng !== null)),
          );

          let primaryHhTitle: string;
          let hhCodeSubLine: string | null = null;
          let secondaryHhLine: string;

          if (contribTier === "authority") {
            if (row.visibilityLevel === "authority" && row.displayName) {
              primaryHhTitle = row.displayName;
              hhCodeSubLine = row.householdCode
                ? hhCommuneCopy.hhLookupHintFmt(row.householdCode)
                : null;
              const idParts = [
                row.phone ? `${contribCopy.phonePrefix}: ${row.phone}` : null,
                row.cccdMasked ? `${contribCopy.cccdPrefix}: ${row.cccdMasked}` : null,
                villageText || null,
              ].filter(Boolean);
              secondaryHhLine = idParts.join(", ");
            } else {
              primaryHhTitle = contribCopy.outOfVillageFmt(row.index);
              secondaryHhLine = villageText;
            }
          } else if (contribTier === "enterprise") {
            if (row.displayName && row.householdCode) {
              primaryHhTitle = row.displayName;
              hhCodeSubLine = hhCommuneCopy.hhLookupHintFmt(row.householdCode);
            } else if (row.householdCode) {
              primaryHhTitle = contribCopy.memberByCodeFmt(row.householdCode);
            } else {
              primaryHhTitle = row.displayName || contribCopy.anonGrowerFmt(row.index);
            }
            secondaryHhLine = villageText;
          } else {
            primaryHhTitle = row.displayName || contribCopy.anonGrowerFmt(row.index);
            hhCodeSubLine = row.householdCode
              ? hhCommuneCopy.hhLookupHintFmt(row.householdCode)
              : null;
            secondaryHhLine = villageText;
          }

          const plotTitleLabel = row.plotCode ? contribCopy.plotAreaFmt(row.plotCode, areaText) : "";
          const hasDistinctRowPuc = Boolean(
            row.pucCode &&
              row.pucCode.trim().toUpperCase() !==
                (pub.growingZone.pucCode || "").trim().toUpperCase(),
          );
          const plotSubLine = [
            areaText ? contribCopy.plotAreaSubFmt(areaText) : null,
            row.cadastralLabel || null,
            hasDistinctRowPuc ? `${docCopy.zoneCodeLabel}: ${row.pucCode}` : null,
          ]
            .filter(Boolean)
            .join(", ");
          const rowIsUnlocked = row.visibilityLevel !== "public";
          const fallbackPlotHref =
            !plotLink && rowIsUnlocked && row.plotCode && isSafeTraceCode(row.plotCode)
              ? `/trace/${encodeURIComponent(row.plotCode)}`
              : null;
          const effectivePlotHref = plotLink?.href ?? fallbackPlotHref;

          const hhTraceHref =
            row.householdCode && isSafeTraceCode(row.householdCode)
              ? `/trace/${encodeURIComponent(row.householdCode)}`
              : null;

          return {
            key: `contrib-${row.index}`,
            node: (
              <tr>
                <td className="col-no">{String(row.index).padStart(2, "0")}.</td>
                <td className="col-hh">
                  {hhTraceHref ? (
                    <Link
                      href={hhTraceHref}
                      className="tr-doc-item-title tr-doc-inline-link"
                      onClick={() => rememberTraceKindHint(row.householdCode, "household")}
                    >
                      {primaryHhTitle}
                    </Link>
                  ) : (
                    <strong className="tr-doc-item-title">{primaryHhTitle}</strong>
                  )}
                  {hhCodeSubLine && (
                    <span className="tr-doc-item-sub is-tabular">
                      {hhTraceHref && !rowIsUnlocked ? (
                        <Link
                          href={hhTraceHref}
                          className="tr-doc-code-link"
                          onClick={() => rememberTraceKindHint(row.householdCode, "household")}
                        >
                          {hhCodeSubLine}
                        </Link>
                      ) : (
                        hhCodeSubLine
                      )}
                    </span>
                  )}
                  {secondaryHhLine && <span className="tr-doc-item-sub">{secondaryHhLine}</span>}
                </td>
                <td className="col-plot">
                  {!rowIsUnlocked || !row.plotCode ? (
                    <span className="tr-doc-contrib-mono">{row.pucCode || displayPucCode}</span>
                  ) : (
                    <>
                      {effectivePlotHref ? (
                        <Link
                          href={effectivePlotHref}
                          className="tr-doc-item-title tr-doc-inline-link"
                          onClick={() => {
                            rememberTraceKindHint(row.plotCode, "plot");
                            rememberTraceKindHint(plotLink?.qrToken, "plot");
                          }}
                        >
                          {plotTitleLabel}
                        </Link>
                      ) : (
                        <strong className="tr-doc-item-title">{plotTitleLabel}</strong>
                      )}
                      {plotSubLine && (
                        <span className="tr-doc-item-sub is-tabular">{plotSubLine}</span>
                      )}
                      {hasAuthGis && authPlotEntry && (
                        <button
                          type="button"
                          className="tr-doc-sub-btn no-print"
                          onClick={() => onOpenGisModal(authPlotEntry.hh, authPlotEntry.plot)}
                        >
                          {extCopy.openGisBtn}
                        </button>
                      )}
                    </>
                  )}
                </td>
                <td className="col-share">
                  {row.weightKg !== null && rowIsUnlocked ? (
                    <>
                      <strong className="tr-doc-contrib-wt">
                        {formatTraceNumber(row.weightKg, lang)} kg
                      </strong>
                      <span className="tr-doc-item-sub">{row.sharePct}%</span>
                    </>
                  ) : (
                    <strong className="tr-doc-contrib-wt">{row.sharePct}%</strong>
                  )}
                </td>
                <td className={`col-status ${isCompliant ? "is-ok" : "is-danger"}`}>
                  {isCompliant ? contribCopy.statusValid : contribCopy.statusReview}
                </td>
              </tr>
            ),
          };
        }),
      },
    },
  ];
}

export function buildLotTimelineTableRows(params: {
  visibleLotTimelineSteps: TraceTimelineStep[];
  pub: TracePublicData;
  lang: TraceLang;
  hasEntDetailedLabs: boolean;
  labs: TracePublicLabTest[];
}): A4DossierTableRowItem[] {
  const { visibleLotTimelineSteps, pub, lang, hasEntDetailedLabs, labs } = params;
  const t = TRACE_UI_COPY[lang];
  const docCopy = DOSSIER_SHEET_COPY[lang];

  return visibleLotTimelineSteps.map((st, stIdx) => {
    const statusLabel =
      st.status === "completed"
        ? t.timeline.statusCompleted
        : st.status === "warning"
          ? t.timeline.statusWarning
          : st.status === "current"
            ? t.timeline.statusCurrent
            : t.timeline.statusUpcoming;
    const statusTone =
      st.status === "completed" ? "is-ok" : st.status === "warning" ? "is-danger" : "is-muted";
    const localizedStep = localizeTimelineStep(st, {
      pucCode: pub.growingZone.pucCode,
      packhouseCode: pub.packhouse.code,
      packhouseName: pub.packhouse.name,
      market: pub.lotIdentity.market,
      lang,
      participatingHouseholdCount: pub.producer.participatingHouseholdCount,
      weightTons: pub.lotIdentity.weightTons,
      avgBrix: pub.lotIdentity.avgBrix,
      gradeAPct: pub.lotIdentity.gradeAPct,
      vehiclePlate: pub.lotIdentity.vehiclePlate,
      temperatureC: pub.lotIdentity.temperatureC,
      rawLotStatus: pub.lotIdentity.rawLotStatus,
    });
    const isLabStep = st.step === 4 || st.key.includes("lab") || st.key.includes("test");
    const isExportStep = st.step === 5 || st.key.includes("export") || st.key.includes("phyto");
    const isMatchedEventRow = Boolean(
      pub.lotIdentity.matchedEventCode &&
        st.eventCode &&
        pub.lotIdentity.matchedEventCode.toUpperCase() === st.eventCode.toUpperCase(),
    );

    return {
      key: st.key,
      node: (
        <tr className={isMatchedEventRow ? "is-matched-event" : undefined}>
          <td className="col-no">{String(stIdx + 1).padStart(2, "0")}.</td>
          <td className="col-desc">
            <strong className="tr-doc-item-title">{localizedStep.title}</strong>
            <span className="tr-doc-item-sub">{localizedStep.detail}</span>
            {st.eventCode && isSafeTraceCode(st.eventCode) && (
              <span className="tr-doc-event-code">
                {docCopy.eventCodePrefix}:{" "}
                <Link
                  href={`/trace/${encodeURIComponent(st.eventCode)}`}
                  className="tr-doc-code-link"
                  onClick={() => rememberTraceKindHint(st.eventCode, "lot")}
                >
                  {st.eventCode}
                </Link>
                {st.recordedByName
                  ? `, ${docCopy.recordedByStaffPrefix}: ${st.recordedByName}`
                  : ""}
              </span>
            )}

            {isLabStep && !hasEntDetailedLabs && labs.length > 0 && (
              <div className="tr-doc-lab-proofs">
                {labs.map((lt) => {
                  const ltPassed =
                    lt.result === "pass" &&
                    !lt.yellowOPositive &&
                    Number(lt.cdMgKg) <= 0.05 &&
                    (lt.chlorpyrifosMgKg ?? 0) <= 0.01;
                  return (
                    <div key={lt.code} className="tr-doc-lab-line">
                      <span>{docCopy.labReportLineFmt(lt.code, ltPassed)}</span>
                    </div>
                  );
                })}
              </div>
            )}

            {isExportStep && pub.phytosanitary.certNo && (
              <span className="tr-doc-item-proof">
                {t.processPhyto.phytoLabel}: {pub.phytosanitary.certNo}
                {pub.phytosanitary.issuedOn
                  ? `, ${docCopy.issuedDatePrefix} ${formatTraceDate(pub.phytosanitary.issuedOn, lang)}`
                  : ""}
              </span>
            )}
          </td>
          <td className="col-unit">{localizedStep.responsibleUnit}</td>
          <td className="col-date">{formatTraceDate(st.date, lang)}</td>
          <td className={`col-status ${statusTone}`}>{statusLabel}</td>
        </tr>
      ),
    };
  });
}

export function renderCommercialLotSummaryKv(params: {
  pub: TracePublicData;
  lang: TraceLang;
  activeKind: TraceTargetKind;
  isBoxDossier: boolean;
  isFruitDossier: boolean;
  firstLab: TracePublicLabTest | null;
  anyLabFail: boolean;
  sealDiaryTotal: number;
  sealMinuteCount: number;
  mb: TraceMassBalanceSummary | null | undefined;
  visibleLotTimelineSteps: TraceTimelineStep[];
  lotStatusTone: string;
}): ReactNode {
  const {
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
  } = params;
  const docCopy = DOSSIER_SHEET_COPY[lang];
  const hhCommuneCopy = HOUSEHOLD_COMMUNE_COPY[lang];
  const unitCopy = UNIT_DOSSIER_OVERRIDES[lang];

  return (
    <dl className="tr-doc-kv-totals">
      {pub.lotIdentity.expiryOn && (
        <div className="tr-doc-kv-row">
          <dt>{docCopy.rowExpiryDate}</dt>
          <dd>{formatTraceDate(pub.lotIdentity.expiryOn, lang)}</dd>
        </div>
      )}
      {pub.lotIdentity.storageCondition && (
        <div className="tr-doc-kv-row">
          <dt>{docCopy.rowStorageCondition}</dt>
          <dd>{sanitizeTraceTextConnectors(pub.lotIdentity.storageCondition)}</dd>
        </div>
      )}
      {firstLab && (
        <>
          <div className="tr-doc-kv-row">
            <dt>{docCopy.rowHeavyMetalYellowO}</dt>
            <dd className={anyLabFail ? "is-danger" : ""}>
              {firstLab.yellowOPositive || Number(firstLab.cdMgKg) > 0.05
                ? docCopy.heavyMetalFailText
                : docCopy.heavyMetalPassText}
            </dd>
          </div>
          <div className="tr-doc-kv-row">
            <dt>{docCopy.rowPesticideSafety}</dt>
            <dd className={anyLabFail ? "is-danger" : ""}>
              {firstLab.result !== "pass" || (firstLab.chlorpyrifosMgKg ?? 0) > 0.01
                ? docCopy.pesticideFailText
                : docCopy.pesticidePassText}
            </dd>
          </div>
        </>
      )}
      {(pub.integritySeal?.totalSealedRecords ?? 0) > 0 &&
        (() => {
          const jInfo = !pub.integritySeal!.chainVerified
            ? { main: docCopy.journalReviewText, sub: null }
            : pub.integritySeal!.verifiedDiaryRecords !== undefined
              ? docCopy.journalBreakdownFmt(
                  sealDiaryTotal,
                  pub.integritySeal!.verifiedDiaryRecords,
                  pub.integritySeal!.selfDeclaredDiaryRecords ?? 0,
                  sealMinuteCount,
                )
              : {
                  main: hhCommuneCopy.sealedRecordsCountFmt(pub.integritySeal!.totalSealedRecords),
                  sub: null,
                };
          return (
            <div className="tr-doc-kv-row">
              <dt>{docCopy.rowFarmJournal}</dt>
              <dd>
                <span>{jInfo.main}</span>
                {jInfo.sub && <span className="tr-doc-kv-sub">{jInfo.sub}</span>}
              </dd>
            </div>
          );
        })()}
      {mb && mb.zoneMaxQuotaKg > 0 && (
        <div className="tr-doc-kv-row">
          <dt>{docCopy.rowYieldCheck}</dt>
          <dd className={!mb.withinQuota ? "is-danger" : ""}>
            {!mb.withinQuota ? docCopy.overQuotaText : docCopy.withinQuotaText}
          </dd>
        </div>
      )}
      {pub.phytosanitary.certNo &&
        !visibleLotTimelineSteps.some(
          (st) => st.step === 5 || st.key.includes("export") || st.key.includes("phyto"),
        ) && (
          <div className="tr-doc-kv-row">
            <dt>{docCopy.rowPhytosanitary}</dt>
            <dd>{pub.phytosanitary.certNo}</dd>
          </div>
        )}
      <div className="tr-doc-kv-row is-grand">
        <dt>
          {isBoxDossier
            ? unitCopy.rowBoxFinalStatus
            : isFruitDossier
              ? unitCopy.rowFruitFinalStatus
              : docCopy.rowFinalStatus}
        </dt>
        <dd className={lotStatusTone}>
          {localizeLotStatusLabel(
            pub.lotIdentity.status,
            pub.lotIdentity.statusLabel,
            lang,
            activeKind,
            pub.lotIdentity.rawLotStatus,
          )}
        </dd>
      </div>
    </dl>
  );
}
