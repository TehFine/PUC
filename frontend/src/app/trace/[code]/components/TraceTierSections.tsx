"use client";

import Link from "next/link";
import { isSafeExternalHttpsUrl, isSafeMediaUrl, isSafeTraceCode } from "@/utils/url-safety";
import type { A4DossierSectionItem } from "../PaginatedA4Dossier";
import { DOSSIER_SHEET_COPY, HOUSEHOLD_COMMUNE_COPY } from "../trace-dossier-copy";
import {
  buildDailyPrintEvidenceSection,
  formatTraceDiaryMediaBtnLabel,
  formatTraceDiaryMediaPrintSummary,
  getTraceMediaColHeader,
} from "./TraceDailyPrintEvidence";
import {
  countTraceMediaKinds,
  extractSafeMediaUrls,
  formatCompactDiaryEntry,
  formatImmutableDiffLines,
  localizeImmutableTableLabel,
} from "../trace-dossier-helpers";
import {
  formatTraceDate,
  formatTraceDateTime,
  formatTraceNumber,
  localizeVariety,
  localizeVillageLabel,
  rememberTraceKindHint,
  type TraceLang,
} from "../trace-i18n";
import { DOSSIER_EXTENDED_COPY } from "../trace-tier-copy";
import type {
  AuthHhSlice,
  AuthPlotLookupEntry,
  PackingSpecRow,
  PlotLinkEntry,
  TraceAuthorityData,
  TraceAuthorityHousehold,
  TraceAuthorityPlot,
  TraceEnterpriseData,
  TracePreviewMediaState,
} from "../trace-types";

export function buildEnterpriseTierSections(params: {
  entData: TraceEnterpriseData | null;
  authData: TraceAuthorityData | null;
  lang: TraceLang;
  displayPucCode: string;
  isPlotDossier: boolean;
  isHouseholdDossier: boolean;
  hasSeparateFieldAuditSheet: boolean;
  showEntZones: boolean;
  showEntQuota: boolean;
  packingSpecRows: PackingSpecRow[];
  plotLinkByCode: Map<string, PlotLinkEntry>;
  printMode?: boolean;
  onPreviewMedia: (media: TracePreviewMediaState) => void;
}): A4DossierSectionItem[] {
  const {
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
    printMode = false,
    onPreviewMedia,
  } = params;

  if (!entData) return [];

  const docCopy = DOSSIER_SHEET_COPY[lang];
  const hhCommuneCopy = HOUSEHOLD_COMMUNE_COPY[lang];
  const extCopy = DOSSIER_EXTENDED_COPY[lang];
  const hasRealPackingSpecs = packingSpecRows.length > 0;
  const sections: A4DossierSectionItem[] = [];

  if (showEntZones) {
    sections.push({
      key: "ent-zones",
      kind: "table",
      table: {
        sectionClassName: "tr-doc-ledger tr-doc-ext-block",
        title: extCopy.zonesTitle,
        partTitleFmt: (part, total) => `${extCopy.zonesTitle}${extCopy.partSuffixFmt(part, total)}`,
        metaRight: extCopy.zonesTotalFmt(formatTraceNumber(entData.totalSourceWeightKg, lang)),
        tableClassName: "tr-doc-table is-ent-zones",
        thead: (
          <tr>
            <th className="col-no">{extCopy.colNo}</th>
            <th className="col-puc">{extCopy.colPuc}</th>
            <th className="col-area-name">{extCopy.colVillage}</th>
            <th className="col-scale">{extCopy.colZoneScale}</th>
            <th className="col-wt">{extCopy.colContribWeight}</th>
            <th className="col-status">{extCopy.colStatus}</th>
          </tr>
        ),
        rows: entData.sourceZones.map((z, idx) => {
          const rowNum = idx + 1;
          const isQual = z.status === "Đủ điều kiện";
          return {
            key: `${z.zoneCode}-${rowNum}`,
            node: (
              <tr>
                <td className="col-no">{String(rowNum).padStart(2, "0")}.</td>
                <td className="col-puc is-tabular">
                  <strong>{z.zoneCode}</strong>
                </td>
                <td className="col-area-name">{localizeVillageLabel(z.villageName, lang)}</td>
                <td className="col-scale is-tabular">
                  {extCopy.zoneScaleFmt(
                    z.householdCount,
                    z.areaHa > 0 ? formatTraceNumber(z.areaHa, lang) : null,
                  )}
                </td>
                <td className="col-wt is-tabular">
                  <strong className="tr-doc-contrib-wt">
                    {formatTraceNumber(z.weightKg, lang)} kg
                  </strong>
                  <span className="tr-doc-item-sub">{z.sharePct}%</span>
                </td>
                <td className={`col-status ${isQual ? "is-ok" : "is-danger"}`}>
                  {isQual ? extCopy.statusQualified : extCopy.statusReview}
                </td>
              </tr>
            ),
          };
        }),
      },
    });
  }

  if (showEntQuota && entData.massBalance) {
    const emb = entData.massBalance;
    const quotaTitle = extCopy.quotaTitleFmt(emb.seasonYear);
    sections.push({
      key: "ent-quota",
      kind: "table",
      table: {
        sectionClassName: "tr-doc-ledger tr-doc-ext-block",
        title: quotaTitle,
        partTitleFmt: (part, total) => `${quotaTitle}${extCopy.partSuffixFmt(part, total)}`,
        metaRight: emb.withinQuota ? extCopy.quotaWithin : extCopy.quotaOver,
        metaRightClassName: `tr-doc-meta-right ${emb.withinQuota ? "is-ok-text" : "is-danger-text"}`,
        tableClassName: "tr-doc-table is-ent-quota",
        thead: (
          <tr>
            <th className="col-plot-code">{extCopy.colPlotCode}</th>
            <th className="col-orchard">{extCopy.colOrchardScale}</th>
            <th className="col-cap">{extCopy.colMaxQuota}</th>
            <th className="col-used">{extCopy.colUsed}</th>
            <th className="col-remain">{extCopy.colRemain}</th>
          </tr>
        ),
        rows:
          emb.plots.length === 0
            ? [
                {
                  key: "zone-quota-total",
                  node: (
                    <tr>
                      <td className="col-plot-code is-tabular">
                        <strong>{displayPucCode}</strong>
                      </td>
                      <td className="col-orchard">{extCopy.zoneTotalLabel}</td>
                      <td className="col-cap is-tabular">
                        {formatTraceNumber(emb.zoneMaxQuotaKg, lang)} kg
                      </td>
                      <td className="col-used is-tabular">
                        <strong>{formatTraceNumber(emb.cumulativeUsedKg, lang)} kg</strong>
                        <span className="tr-doc-item-sub">
                          {extCopy.quotaPctSubFmt(emb.utilizationPct)}
                        </span>
                      </td>
                      <td
                        className={`col-remain is-tabular ${emb.withinQuota ? "is-ok" : "is-danger"}`}
                      >
                        {formatTraceNumber(emb.remainingQuotaKg, lang)} kg
                      </td>
                    </tr>
                  ),
                },
              ]
            : emb.plots.map((pq) => {
                const pLink = plotLinkByCode.get(pq.plotCode.trim().toUpperCase());
                return {
                  key: pq.plotCode,
                  node: (
                    <tr>
                      <td className="col-plot-code is-tabular">
                        {pLink && !isPlotDossier ? (
                          <Link
                            href={pLink.href}
                            className="tr-doc-inline-link"
                            onClick={() => {
                              rememberTraceKindHint(pq.plotCode, "plot");
                              rememberTraceKindHint(pLink.qrToken, "plot");
                            }}
                          >
                            {pq.plotCode}
                          </Link>
                        ) : (
                          <strong>{pq.plotCode}</strong>
                        )}
                        {showEntZones && <span className="tr-doc-item-sub">{pq.zoneCode}</span>}
                      </td>
                      <td className="col-orchard is-tabular">
                        {extCopy.orchardScaleFmt(
                          formatTraceNumber(pq.areaHa, lang),
                          pq.treeCount > 0 ? formatTraceNumber(pq.treeCount, lang) : null,
                        )}
                      </td>
                      <td className="col-cap is-tabular">
                        {formatTraceNumber(pq.maxQuotaKg, lang)} kg
                      </td>
                      <td className="col-used is-tabular">
                        <strong>{formatTraceNumber(pq.usedKg, lang)} kg</strong>
                        <span className="tr-doc-item-sub">
                          {extCopy.quotaPctSubFmt(pq.utilizationPct)}
                        </span>
                      </td>
                      <td
                        className={`col-remain is-tabular ${pq.withinQuota ? "is-ok" : "is-danger"}`}
                      >
                        {formatTraceNumber(pq.remainingKg, lang)} kg
                      </td>
                    </tr>
                  ),
                };
              }),
      },
    });
  }

  if (entData.detailedLabTests.length > 0) {
    sections.push({
      key: "ent-labs",
      kind: "table",
      table: {
        sectionClassName: "tr-doc-ledger tr-doc-ext-block",
        title: extCopy.labsTitle,
        partTitleFmt: (part, total) => `${extCopy.labsTitle}${extCopy.partSuffixFmt(part, total)}`,
        tableClassName: "tr-doc-table is-ent-labs",
        thead: (
          <tr>
            <th className="col-cert">{extCopy.colLabCert}</th>
            <th className="col-date">{extCopy.colSampleDate}</th>
            <th className="col-num">{extCopy.colCd}</th>
            <th className="col-yo">{extCopy.colYellowO}</th>
            <th className="col-res">{extCopy.colResidue}</th>
            <th className="col-status">{docCopy.colResult}</th>
          </tr>
        ),
        rows: entData.detailedLabTests.map((lt) => {
          const passed = lt.result === "pass" && !lt.yellowOPositive;
          return {
            key: lt.code,
            node: (
              <tr>
                <td className="col-cert is-tabular">
                  {isSafeMediaUrl(lt.scanUrl) ? (
                    <a
                      href={lt.scanUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="tr-doc-inline-link"
                    >
                      {lt.code}
                    </a>
                  ) : (
                    <strong>{lt.code}</strong>
                  )}
                  {isSafeExternalHttpsUrl(lt.externalVerifyUrl) && (
                    <a
                      href={lt.externalVerifyUrl.trim()}
                      target="_blank"
                      rel="noopener noreferrer"
                      referrerPolicy="no-referrer"
                      className="tr-doc-sub-link"
                    >
                      {extCopy.labVerifySubLink}
                    </a>
                  )}
                </td>
                <td className="col-date is-tabular">{formatTraceDate(lt.sampledOn, lang)}</td>
                <td className="col-num is-tabular">{lt.cdMgKg} mg/kg</td>
                <td className="col-yo">
                  {lt.yellowOPositive ? extCopy.yellowOPos : extCopy.yellowONeg}
                </td>
                <td className="col-res is-tabular">{lt.residueMgKg} mg/kg</td>
                <td className={`col-status ${passed ? "is-ok" : "is-danger"}`}>
                  {passed ? extCopy.labPass : extCopy.labFail}
                </td>
              </tr>
            ),
          };
        }),
      },
    });
  }

  if (hasRealPackingSpecs) {
    sections.push({
      key: "ent-packing",
      kind: "table",
      table: {
        sectionClassName: "tr-doc-ledger tr-doc-ext-block",
        title: extCopy.packingTitle,
        partTitleFmt: (part, total) =>
          `${extCopy.packingTitle}${extCopy.partSuffixFmt(part, total)}`,
        tableClassName: "tr-doc-table is-packing-specs",
        thead: (
          <tr>
            <th className="col-no">{extCopy.colNo}</th>
            <th className="col-spec-name">{hhCommuneCopy.colPackingItem}</th>
            <th className="col-spec-val">{hhCommuneCopy.colPackingValue}</th>
          </tr>
        ),
        rows: packingSpecRows.map((row, idx) => ({
          key: row.label,
          node: (
            <tr>
              <td className="col-no">{String(idx + 1).padStart(2, "0")}.</td>
              <td className="col-spec-name">{row.label}</td>
              <td className={`col-spec-val${row.tabular ? " is-tabular" : ""}`}>{row.value}</td>
            </tr>
          ),
        })),
      },
    });
  }

  if (
    !hasSeparateFieldAuditSheet &&
    !authData &&
    entData.evidenceLogs &&
    entData.evidenceLogs.length > 0
  ) {
    sections.push({
      key: "ent-diaries",
      kind: "table",
      table: {
        sectionClassName: "tr-doc-ledger tr-doc-ext-block",
        title: hhCommuneCopy.tier2EvidenceTitle,
        partTitleFmt: (part, total) =>
          `${hhCommuneCopy.tier2EvidenceTitle}${extCopy.partSuffixFmt(part, total)}`,
        tableClassName: "tr-doc-table is-auth-diary",
        thead: (
          <tr>
            <th className="col-date">{extCopy.colDate}</th>
            <th className="col-hh-plot">{extCopy.colHhPlot}</th>
            <th className="col-act">{extCopy.colDiaryActivity}</th>
            <th className="col-status">{extCopy.colStatus}</th>
            <th className="col-media">{getTraceMediaColHeader(lang)}</th>
          </tr>
        ),
        rows: entData.evidenceLogs.map((d, idx) => {
          const mrlFailed = Boolean(d.mrlStatus && d.mrlStatus !== "pass");
          const compact = formatCompactDiaryEntry(d.activity, d.detail, lang);
          const mediaUrls = extractSafeMediaUrls(d.photoUrls, d.photoUrl);
          const hhHref =
            !isHouseholdDossier && d.householdCode && isSafeTraceCode(d.householdCode)
              ? `/trace/${encodeURIComponent(d.householdCode)}`
              : null;
          const isCoopVerified = d.verificationStatus === "verified";
          const isHighTrust = isCoopVerified || d.trustLevel === 1;
          const isReviewTrust = !isCoopVerified && d.trustLevel === 3;
          const statusTone = mrlFailed
            ? "is-danger"
            : d.isLateEntry || isReviewTrust
              ? "is-warn"
              : isHighTrust
                ? "is-ok"
                : "is-muted";
          const statusText = mrlFailed
            ? extCopy.diaryWarn
            : isCoopVerified
              ? extCopy.diaryHtxVerified
              : isReviewTrust
                ? extCopy.trustReviewShort
                : d.trustLevel === 1
                  ? extCopy.trustHighShort
                  : extCopy.diarySelfDeclared;
          const verifyMetaText =
            isCoopVerified && (d.verifiedByLabel || d.verifiedAt)
              ? extCopy.verifiedByFmt(
                  d.verifiedByLabel || extCopy.diaryHtxVerified,
                  d.verifiedAt ? formatTraceDate(d.verifiedAt, lang) : null,
                )
              : null;

          return {
            key: `ent-d-${d.entryOn}-${d.plotCode}-${idx}`,
            node: (
              <tr>
                <td className="col-date is-tabular">{formatTraceDate(d.entryOn, lang)}</td>
                <td className="col-hh-plot">
                  {hhHref ? (
                    <Link
                      href={hhHref}
                      className="tr-doc-item-title tr-doc-inline-link"
                      onClick={() => rememberTraceKindHint(d.householdCode, "household")}
                    >
                      {d.householdName || d.recorder || "-"}
                    </Link>
                  ) : (
                    <strong className="tr-doc-item-title">
                      {d.householdName || d.recorder || "-"}
                    </strong>
                  )}
                  {d.plotCode && (
                    <span className="tr-doc-item-sub is-tabular">
                      {extCopy.plotRefFmt(d.plotCode)}
                    </span>
                  )}
                </td>
                <td className="col-act">
                  <strong className="tr-doc-item-title">{compact.title}</strong>
                  {compact.subtitle && (
                    <span className="tr-doc-item-sub is-tabular">{compact.subtitle}</span>
                  )}
                </td>
                <td className={`col-status ${statusTone}`}>
                  <span>{statusText}</span>
                  {verifyMetaText && (
                    <span className="tr-doc-status-sub is-tabular">{verifyMetaText}</span>
                  )}
                  {d.isLateEntry ? (
                    <span className="tr-doc-status-sub">{extCopy.diaryLate}</span>
                  ) : d.offlineQueued ? (
                    <span className="tr-doc-status-sub">{extCopy.offlineSyncShort}</span>
                  ) : null}
                  {d.signboardQrVerified && (
                    <span className="tr-doc-status-sub">{extCopy.signboardShort}</span>
                  )}
                  {d.gpsVerified && <span className="tr-doc-status-sub">{extCopy.gpsShort}</span>}
                </td>
                <td className="col-media">
                  {mediaUrls.length > 0 ? (() => {
                    const { photoCount, videoCount } = countTraceMediaKinds(mediaUrls);
                    if (printMode) {
                      return (
                        <span className="tr-doc-media-print-val is-tabular">
                          {formatTraceDiaryMediaPrintSummary(photoCount, videoCount, lang)}
                        </span>
                      );
                    }
                    return (
                      <button
                        type="button"
                        className="tr-doc-media-btn no-print"
                        onClick={() =>
                          onPreviewMedia({
                            urls: mediaUrls,
                            title: d.householdName || hhCommuneCopy.tier2EvidenceTitle,
                            subtitle: `${formatTraceDate(d.entryOn, lang)}, ${compact.title}`,
                          })
                        }
                      >
                        {formatTraceDiaryMediaBtnLabel(photoCount, videoCount, lang)}
                      </button>
                    );
                  })() : (
                    <span className="tr-doc-media-empty">-</span>
                  )}
                </td>
              </tr>
            ),
          };
        }),
      },
    });

    if (printMode) {
      const entPrintMediaSec = buildDailyPrintEvidenceSection({
        sectionKey: "ent-diaries-print-photos",
        lang,
        entries: entData.evidenceLogs.map((d) => ({
          entryOn: d.entryOn,
          dateLabel: formatTraceDate(d.entryOn, lang),
          activityTitle: formatCompactDiaryEntry(d.activity, d.detail, lang).title,
          actorOrPlotLabel: d.plotCode
            ? `${d.householdName ? `${d.householdName}, ` : ""}${extCopy.plotRefFmt(d.plotCode)}`
            : d.householdName || null,
          mediaUrls: extractSafeMediaUrls(d.photoUrls, d.photoUrl),
        })),
      });
      if (entPrintMediaSec) {
        sections.push(entPrintMediaSec);
      }
    }
  }

  return sections;
}

export function buildAuthorityTierSections(params: {
  authData: TraceAuthorityData | null;
  lang: TraceLang;
  isHouseholdDossier: boolean;
  hasSeparateFieldAuditSheet: boolean;
  authHouseholdPlots: AuthPlotLookupEntry[];
  authHhSlices: AuthHhSlice[];
  printMode?: boolean;
  onOpenGisModal: (hh: TraceAuthorityHousehold, plot: TraceAuthorityPlot) => void;
  onPreviewMedia: (media: TracePreviewMediaState) => void;
}): A4DossierSectionItem[] {
  const {
    authData,
    lang,
    isHouseholdDossier,
    hasSeparateFieldAuditSheet,
    authHouseholdPlots,
    authHhSlices,
    printMode = false,
    onOpenGisModal,
    onPreviewMedia,
  } = params;

  if (!authData) return [];

  const hhCommuneCopy = HOUSEHOLD_COMMUNE_COPY[lang];
  const extCopy = DOSSIER_EXTENDED_COPY[lang];
  const sections: A4DossierSectionItem[] = [];

  if (authHouseholdPlots.length > 0) {
    sections.push({
      key: "auth-hh-plots",
      kind: "table",
      table: {
        sectionClassName: "tr-doc-ledger tr-doc-ext-block",
        title: extCopy.hhPlotsTitle,
        partTitleFmt: (part, total) =>
          `${extCopy.hhPlotsTitle}${extCopy.partSuffixFmt(part, total)}`,
        tableClassName: "tr-doc-table is-hh-plots",
        thead: (
          <tr>
            <th className="col-no">{extCopy.colNo}</th>
            <th className="col-plot-code">{extCopy.colPlotCode}</th>
            <th className="col-cadastral">{extCopy.colCadastralOnly}</th>
            <th className="col-scale">{extCopy.colOrchardScale}</th>
            <th className="col-coord">{extCopy.colCoordOnly}</th>
            <th className="col-status">{extCopy.colStatus}</th>
          </tr>
        ),
        rows: authHouseholdPlots.map(({ hh, plot: p }, pIdx) => {
          const pHref =
            p.plotCode && isSafeTraceCode(p.plotCode)
              ? `/trace/${encodeURIComponent(p.plotCode)}`
              : null;
          const hasGis = Boolean(p.geometryJson || (p.lat !== null && p.lng !== null));
          const isPlotOk =
            !p.status ||
            p.status === "active" ||
            p.status === "verified" ||
            p.status.toLowerCase().includes("đủ điều kiện");
          return {
            key: `hh-plot-${p.plotCode}-${pIdx}`,
            node: (
              <tr>
                <td className="col-no">{String(pIdx + 1).padStart(2, "0")}.</td>
                <td className="col-plot-code is-tabular">
                  {pHref ? (
                    <Link
                      href={pHref}
                      className="tr-doc-item-title tr-doc-inline-link"
                      onClick={() => rememberTraceKindHint(p.plotCode, "plot")}
                    >
                      {p.plotCode}
                    </Link>
                  ) : (
                    <strong className="tr-doc-item-title">{p.plotCode}</strong>
                  )}
                  {p.variety && (
                    <span className="tr-doc-item-sub">{localizeVariety(p.variety, lang)}</span>
                  )}
                </td>
                <td className="col-cadastral is-tabular">
                  {extCopy.cadastralFmt(p.sheetNo, p.parcelNo)}
                </td>
                <td className="col-scale is-tabular">
                  <strong>{formatTraceNumber(p.areaHa || 0, lang)} ha</strong>
                </td>
                <td className="col-coord is-tabular">
                  {p.lat !== null && p.lng !== null ? (
                    <span className="tr-doc-item-title is-tabular">
                      {extCopy.coordFmt(Number(p.lat).toFixed(5), Number(p.lng).toFixed(5))}
                    </span>
                  ) : (
                    <span className="tr-doc-item-sub">-</span>
                  )}
                  {hasGis && (
                    <button
                      type="button"
                      className="tr-doc-sub-btn no-print"
                      onClick={() => onOpenGisModal(hh, p)}
                    >
                      {extCopy.openGisBtn}
                    </button>
                  )}
                </td>
                <td className={`col-status ${isPlotOk ? "is-ok" : "is-danger"}`}>
                  {isPlotOk ? extCopy.statusQualified : extCopy.statusReview}
                </td>
              </tr>
            ),
          };
        }),
      },
    });
  }

  if (authHhSlices.length > 0) {
    sections.push({
      key: "auth-hh",
      kind: "table",
      table: {
        sectionClassName: "tr-doc-ledger tr-doc-ext-block",
        title: extCopy.authHhTitlePlot,
        partTitleFmt: (part, total) =>
          `${extCopy.authHhTitlePlot}${extCopy.partSuffixFmt(part, total)}`,
        tableClassName: "tr-doc-table is-auth-hh",
        thead: (
          <tr>
            <th className="col-no">{extCopy.colNo}</th>
            <th className="col-hh-id">{extCopy.colHhIdentity}</th>
            <th className="col-gis">{extCopy.colCadastralGis}</th>
            <th className="col-status">{extCopy.colStatus}</th>
          </tr>
        ),
        rows: authHhSlices.map((slice, sIdx) => {
          const { hh, hhNumber, plotsSlice, isContinuation } = slice;
          const idMeta = [
            `${extCopy.hhCodePrefix}: ${hh.householdCode}`,
            hh.villageName
              ? `${extCopy.areaLocPrefix}: ${localizeVillageLabel(hh.villageName, lang)}`
              : null,
            hh.phone ? `${extCopy.phonePrefix}: ${hh.phone}` : null,
            hh.cccdMasked ? `${extCopy.cccdPrefix}: ${hh.cccdMasked}` : null,
          ]
            .filter(Boolean)
            .join(", ");
          return {
            key: `${hh.householdCode}-${hhNumber}-${sIdx}`,
            node: (
              <tr>
                <td className="col-no">{String(hhNumber).padStart(2, "0")}.</td>
                <td className="col-hh-id">
                  {!isHouseholdDossier && hh.householdCode && isSafeTraceCode(hh.householdCode) ? (
                    <Link
                      href={`/trace/${encodeURIComponent(hh.householdCode)}`}
                      className="tr-doc-item-title tr-doc-inline-link"
                      onClick={() => rememberTraceKindHint(hh.householdCode, "household")}
                    >
                      {hh.householdName}
                      {isContinuation ? extCopy.continuedInlineSuffix : ""}
                    </Link>
                  ) : (
                    <strong className="tr-doc-item-title">
                      {hh.householdName}
                      {isContinuation ? extCopy.continuedInlineSuffix : ""}
                    </strong>
                  )}
                  <span className="tr-doc-item-sub is-tabular">{idMeta}</span>
                </td>
                <td className="col-gis">
                  {plotsSlice.length === 0 ? (
                    <span className="tr-doc-item-sub is-tabular">
                      {hh.contributedPlotCode
                        ? `${extCopy.colPlotCode}: ${hh.contributedPlotCode}`
                        : "-"}
                    </span>
                  ) : (
                    <div className="tr-doc-gis-plot-stack">
                      {plotsSlice.map((p) => {
                        const hasGis = Boolean(
                          p.geometryJson || (p.lat !== null && p.lng !== null),
                        );
                        return (
                          <div key={p.plotCode} className="tr-doc-gis-plot-line">
                            <div className="tr-doc-gis-plot-info is-tabular">
                              <strong>
                                {p.plotCode}, {formatTraceNumber(p.areaHa || 0, lang)} ha
                              </strong>
                              <span className="tr-doc-item-sub is-tabular">
                                {extCopy.cadastralFmt(p.sheetNo, p.parcelNo)}
                                {p.lat !== null && p.lng !== null
                                  ? `, ${extCopy.coordFmt(
                                      Number(p.lat).toFixed(5),
                                      Number(p.lng).toFixed(5),
                                    )}`
                                  : ""}
                              </span>
                            </div>
                            {hasGis && (
                              <button
                                type="button"
                                className="tr-doc-gis-btn no-print"
                                onClick={() => onOpenGisModal(hh, p)}
                              >
                                {extCopy.openGisBtn}
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </td>
                <td className="col-status is-ok">{extCopy.statusQualified}</td>
              </tr>
            ),
          };
        }),
      },
    });
  }

  if (!hasSeparateFieldAuditSheet && authData.cultivationDiaries.length > 0) {
    sections.push({
      key: "auth-diaries",
      kind: "table",
      table: {
        sectionClassName: "tr-doc-ledger tr-doc-ext-block",
        title: extCopy.diariesTitle,
        partTitleFmt: (part, total) =>
          `${extCopy.diariesTitle}${extCopy.partSuffixFmt(part, total)}`,
        tableClassName: "tr-doc-table is-auth-diary",
        thead: (
          <tr>
            <th className="col-date">{extCopy.colDate}</th>
            <th className="col-hh-plot">{extCopy.colHhPlot}</th>
            <th className="col-act">{extCopy.colDiaryActivity}</th>
            <th className="col-status">{extCopy.colStatus}</th>
            <th className="col-media">{getTraceMediaColHeader(lang)}</th>
          </tr>
        ),
        rows: authData.cultivationDiaries.map((d, idx) => {
          const mrlFailed = Boolean(d.mrlStatus && d.mrlStatus !== "pass");
          const compact = formatCompactDiaryEntry(d.activity, d.detail, lang);
          const hasDistinctRecorder = Boolean(
            d.recorder &&
              d.recorder.trim() &&
              d.recorder.trim() !== (d.householdName || "").trim(),
          );
          const hhSubParts = [
            d.plotCode ? extCopy.plotRefFmt(d.plotCode) : null,
            hasDistinctRecorder ? extCopy.recordedByFmt(d.recorder.trim()) : null,
          ].filter(Boolean);
          const isCoopVerified = d.verificationStatus === "verified";
          const isHighTrust = isCoopVerified || d.trustLevel === 1;
          const isReviewTrust = !isCoopVerified && d.trustLevel === 3;
          const statusTone = mrlFailed
            ? "is-danger"
            : d.isLateEntry || isReviewTrust
              ? "is-warn"
              : isHighTrust
                ? "is-ok"
                : "is-muted";
          const statusText = mrlFailed
            ? extCopy.diaryWarn
            : isCoopVerified
              ? extCopy.diaryHtxVerified
              : isReviewTrust
                ? extCopy.trustReviewShort
                : d.trustLevel === 1
                  ? extCopy.trustHighShort
                  : extCopy.diarySelfDeclared;
          const verifierDisplay = d.verifiedByName || d.verifiedByLabel;
          const verifyMetaText =
            isCoopVerified && (verifierDisplay || d.verifiedAt)
              ? extCopy.verifiedByFmt(
                  verifierDisplay || extCopy.diaryHtxVerified,
                  d.verifiedAt ? formatTraceDate(d.verifiedAt, lang) : null,
                )
              : null;
          const mediaUrls = extractSafeMediaUrls(d.photoUrls, d.photoUrl);

          return {
            key: `${d.entryOn}-${d.plotCode}-${idx}`,
            node: (
              <tr>
                <td className="col-date is-tabular">{formatTraceDate(d.entryOn, lang)}</td>
                <td className="col-hh-plot">
                  <strong className="tr-doc-item-title">
                    {d.householdName || d.recorder || "-"}
                  </strong>
                  {hhSubParts.length > 0 && (
                    <span className="tr-doc-item-sub is-tabular">{hhSubParts.join(", ")}</span>
                  )}
                </td>
                <td className="col-act">
                  <strong className="tr-doc-item-title">{compact.title}</strong>
                  {compact.subtitle && (
                    <span className="tr-doc-item-sub is-tabular">{compact.subtitle}</span>
                  )}
                </td>
                <td className={`col-status ${statusTone}`}>
                  <span>{statusText}</span>
                  {verifyMetaText && (
                    <span className="tr-doc-status-sub is-tabular">{verifyMetaText}</span>
                  )}
                  {d.isLateEntry ? (
                    <span className="tr-doc-status-sub">{extCopy.diaryLate}</span>
                  ) : d.offlineQueued ? (
                    <span className="tr-doc-status-sub">{extCopy.offlineSyncShort}</span>
                  ) : null}
                  {d.signboardQrVerified && (
                    <span className="tr-doc-status-sub">{extCopy.signboardShort}</span>
                  )}
                  {d.gpsVerified && <span className="tr-doc-status-sub">{extCopy.gpsShort}</span>}
                </td>
                <td className="col-media">
                  {mediaUrls.length > 0 ? (() => {
                    const { photoCount, videoCount } = countTraceMediaKinds(mediaUrls);
                    if (printMode) {
                      return (
                        <span className="tr-doc-media-print-val is-tabular">
                          {formatTraceDiaryMediaPrintSummary(photoCount, videoCount, lang)}
                        </span>
                      );
                    }
                    return (
                      <button
                        type="button"
                        className="tr-doc-media-btn no-print"
                        onClick={() =>
                          onPreviewMedia({
                            urls: mediaUrls,
                            title: d.householdName || extCopy.diariesTitle,
                            subtitle: `${formatTraceDate(d.entryOn, lang)}, ${compact.title}`,
                          })
                        }
                      >
                        {formatTraceDiaryMediaBtnLabel(photoCount, videoCount, lang)}
                      </button>
                    );
                  })() : (
                    <span className="tr-doc-media-empty">-</span>
                  )}
                </td>
              </tr>
            ),
          };
        }),
      },
    });

    if (printMode) {
      const authPrintMediaSec = buildDailyPrintEvidenceSection({
        sectionKey: "auth-diaries-print-photos",
        lang,
        entries: authData.cultivationDiaries.map((d) => ({
          entryOn: d.entryOn,
          dateLabel: formatTraceDate(d.entryOn, lang),
          activityTitle: formatCompactDiaryEntry(d.activity, d.detail, lang).title,
          actorOrPlotLabel: d.plotCode
            ? `${!isHouseholdDossier && d.householdName ? `${d.householdName}, ` : ""}${extCopy.plotRefFmt(d.plotCode)}`
            : !isHouseholdDossier
              ? d.householdName || null
              : null,
          mediaUrls: extractSafeMediaUrls(d.photoUrls, d.photoUrl),
        })),
      });
      if (authPrintMediaSec) {
        sections.push(authPrintMediaSec);
      }
    }
  }

  if (!hasSeparateFieldAuditSheet && authData.inspectionMinutes.length > 0) {
    sections.push({
      key: "auth-minutes",
      kind: "table",
      table: {
        sectionClassName: "tr-doc-ledger tr-doc-ext-block",
        title: extCopy.minutesTitle,
        partTitleFmt: (part, total) =>
          `${extCopy.minutesTitle}${extCopy.partSuffixFmt(part, total)}`,
        tableClassName: "tr-doc-table is-auth-minutes",
        thead: (
          <tr>
            <th className="col-min-code">{extCopy.colMinuteCode}</th>
            <th className="col-date">{extCopy.colDate}</th>
            <th className="col-inspector">{extCopy.colInspectorLoc}</th>
            <th className="col-plot-ref">{extCopy.colPlotCode}</th>
            <th className="col-status">{extCopy.colResult}</th>
          </tr>
        ),
        rows: authData.inspectionMinutes.map((m) => {
          const isFail = m.result === "fail" || m.result.toLowerCase().includes("không đạt");
          const locParts = [m.location || null, m.gpsVerified ? extCopy.gpsShort : null].filter(
            Boolean,
          );
          const minuteMediaUrls = extractSafeMediaUrls(m.photoUrls, m.photoUrl);
          return {
            key: m.code,
            node: (
              <tr>
                <td className="col-min-code is-tabular">
                  <strong>{m.code}</strong>
                </td>
                <td className="col-date is-tabular">{formatTraceDate(m.heldOn, lang)}</td>
                <td className="col-inspector">
                  <strong className="tr-doc-item-title">{m.officer}</strong>
                  {locParts.length > 0 && (
                    <span className="tr-doc-item-sub">{locParts.join(", ")}</span>
                  )}
                  {minuteMediaUrls.length > 0 && (() => {
                    const { photoCount, videoCount } = countTraceMediaKinds(minuteMediaUrls);
                    return (
                      <button
                        type="button"
                        className="tr-doc-sub-btn no-print"
                        onClick={() =>
                          onPreviewMedia({
                            urls: minuteMediaUrls,
                            title: m.code,
                            subtitle: m.location || undefined,
                          })
                        }
                      >
                        {hhCommuneCopy.viewMediaFmt(photoCount, videoCount)}
                      </button>
                    );
                  })()}
                </td>
                <td className="col-plot-ref is-tabular">{m.plotCode || "-"}</td>
                <td className={`col-status ${isFail ? "is-danger" : "is-ok"}`}>
                  {m.result === "pass"
                    ? extCopy.labPass
                    : m.result === "fail"
                      ? extCopy.labFail
                      : m.result}
                </td>
              </tr>
            ),
          };
        }),
      },
    });
  }

  if (authData.internalViolations.length > 0) {
    sections.push({
      key: "auth-violations",
      kind: "table",
      table: {
        sectionClassName: "tr-doc-ledger tr-doc-ext-block",
        title: extCopy.violationsTitle,
        partTitleFmt: (part, total) =>
          `${extCopy.violationsTitle}${extCopy.partSuffixFmt(part, total)}`,
        tableClassName: "tr-doc-table is-auth-violations",
        thead: (
          <tr>
            <th className="col-date">{extCopy.colDate}</th>
            <th className="col-vio-desc">{extCopy.colViolationDesc}</th>
            <th className="col-plot-ref">{extCopy.colPlotCode}</th>
            <th className="col-status">{extCopy.colSeverity}</th>
          </tr>
        ),
        rows: authData.internalViolations.map((v, idx) => {
          const isCrit = v.severity === "critical";
          return {
            key: `${v.detectedOn}-${idx}`,
            node: (
              <tr>
                <td className="col-date is-tabular">{formatTraceDate(v.detectedOn, lang)}</td>
                <td className="col-vio-desc">
                  <strong className="tr-doc-item-title">{v.title}</strong>
                  {v.description && <span className="tr-doc-item-sub">{v.description}</span>}
                </td>
                <td className="col-plot-ref is-tabular">{v.plotCode || v.householdLabel || "-"}</td>
                <td className={`col-status ${isCrit ? "is-danger" : "is-muted"}`}>
                  {isCrit ? extCopy.sevCritical : extCopy.sevWarning}
                </td>
              </tr>
            ),
          };
        }),
      },
    });
  }

  if (authData.immutableChangeLogs && authData.immutableChangeLogs.length > 0) {
    sections.push({
      key: "auth-immutable",
      kind: "table",
      table: {
        sectionClassName: "tr-doc-ledger tr-doc-ext-block",
        title: extCopy.immutableTitle,
        partTitleFmt: (part, total) =>
          `${extCopy.immutableTitle}${extCopy.partSuffixFmt(part, total)}`,
        tableClassName: "tr-doc-table is-auth-immutable",
        thead: (
          <tr>
            <th className="col-audit-time">{extCopy.colAuditTime}</th>
            <th className="col-audit-actor">{extCopy.colAuditActor}</th>
            <th className="col-audit-diff">{extCopy.colAuditDiff}</th>
            <th className="col-audit-hash">{extCopy.colAuditHash}</th>
          </tr>
        ),
        rows: authData.immutableChangeLogs.map((log) => {
          const diffLines = formatImmutableDiffLines(log, lang);
          const entityTitle = localizeImmutableTableLabel(log.tableName, log.tableLabel, lang);
          const isDelete = log.operation === "DELETE";
          return {
            key: `imm-${log.id}`,
            node: (
              <tr>
                <td className="col-audit-time is-tabular">
                  <span>{formatTraceDateTime(log.occurredAt, lang)}</span>
                  <span className="tr-doc-status-sub">
                    {isDelete ? extCopy.opDelete : extCopy.opUpdate}
                  </span>
                </td>
                <td className="col-audit-actor">
                  <strong className="tr-doc-item-title is-tabular">{entityTitle}</strong>
                  {log.plotCode && (
                    <span className="tr-doc-item-sub is-tabular">
                      {extCopy.plotRefFmt(log.plotCode)}
                    </span>
                  )}
                  <span className="tr-doc-item-sub">{log.actorLabel}</span>
                </td>
                <td className="col-audit-diff">
                  <div className="tr-doc-diff-list">
                    {diffLines.map((line, lIdx) => (
                      <span key={`${log.id}-d-${lIdx}`} className="tr-doc-diff-line">
                        {line}
                      </span>
                    ))}
                  </div>
                </td>
                <td
                  className={`col-audit-hash col-status is-tabular ${isDelete ? "is-danger" : "is-ok"}`}
                >
                  <span>#{log.id}</span>
                  <span className="tr-doc-status-sub is-tabular">
                    {log.entryHash.slice(0, 10)}...
                  </span>
                </td>
              </tr>
            ),
          };
        }),
      },
    });
  }

  return sections;
}
