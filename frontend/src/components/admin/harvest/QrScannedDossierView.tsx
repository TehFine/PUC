"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import {
  PaginatedA4Dossier,
  useDossierPrintMode,
} from "@/app/trace/[code]/PaginatedA4Dossier";
import { buildPreparedDossierSheetModel } from "@/app/trace/[code]/components/TraceSignboardSheet";
import { TraceOverlayModals } from "@/app/trace/[code]/components/TraceToolbarModals";
import {
  resolveActiveTraceKind,
  resolveFallbackUnitSerial,
  toGisModalTarget,
} from "@/app/trace/[code]/trace-dossier-helpers";
import {
  formatTraceDate,
  formatTraceDateTime,
  resolveInitialTraceKind,
} from "@/app/trace/[code]/trace-i18n";
import type {
  GisModalPlotTarget,
  TraceAuthorityHousehold,
  TraceAuthorityPlot,
  TraceData,
  TracePreviewMediaState,
} from "@/app/trace/[code]/trace-types";
import "@/app/trace/[code]/trace.css";
import { ROLE_LABELS } from "@/constants/roles";

const FieldAuditGpsCheckCard = dynamic(() => import("@/app/trace/[code]/FieldAuditGpsCheckCard"), {
  ssr: false,
});

export default function QrScannedDossierView({
  result,
  scannedToken,
  qrSrc,
}: {
  result: TraceData;
  scannedToken: string | null;
  qrSrc: string;
}) {
  const dossierWrapRef = useRef<HTMLDivElement | null>(null);
  const [gisModalPlot, setGisModalPlot] = useState<GisModalPlotTarget | null>(null);
  const [tracePreviewMedia, setTracePreviewMedia] = useState<TracePreviewMediaState | null>(null);

  useEffect(() => {
    if (!dossierWrapRef.current) return;
    const scrollHost = dossierWrapRef.current.closest(".modal-body");
    if (scrollHost) {
      scrollHost.scrollTop = 0;
    }
  }, [result]);

  const openAuthorityPlotGis = useCallback(
    (household: TraceAuthorityHousehold, plot: TraceAuthorityPlot) => {
      setGisModalPlot(toGisModalTarget(household, plot));
    },
    [],
  );

  const printMode = useDossierPrintMode();

  const dossierSheetModel = useMemo(() => {
    if (!result.publicData || !result.accessControl) return null;
    const effectiveCode = scannedToken || result.publicData.lotIdentity.scannedCode || "";
    const hintedKind = resolveInitialTraceKind(effectiveCode);
    const activeKind = resolveActiveTraceKind(
      result,
      result.publicData,
      hintedKind,
      effectiveCode,
    );
    const fallbackUnitSerial = resolveFallbackUnitSerial(result, result.publicData);
    return buildPreparedDossierSheetModel({
      data: result,
      pub: result.publicData,
      ac: result.accessControl,
      activeKind,
      fallbackUnitSerial,
      lang: "vi",
      qrSrc,
      printMode,
      onPreviewMedia: setTracePreviewMedia,
      onOpenGisModal: openAuthorityPlotGis,
    });
  }, [openAuthorityPlotGis, printMode, qrSrc, result, scannedToken]);

  if (!dossierSheetModel) return null;

  return (
    <>
      <div ref={dossierWrapRef} className="qr-scanner-dossier-view">
        {result.accessControl.scopeDenied && (
          <div role="alert" className="qr-scanner-scope-notice">
            <strong>
              {result.accessControl.scopeDeniedMessage || "Ngoài phạm vi địa bàn được phân công"}
            </strong>
            <span>
              Tài khoản {result.accessControl.viewerName}
              {result.accessControl.viewerRole ? `, vai trò ${ROLE_LABELS[result.accessControl.viewerRole]}` : ""} chỉ xem được tầng công khai của hồ sơ này.
            </span>
          </div>
        )}

        <div className="tr-root tr-embedded-modal" lang="vi">
          <PaginatedA4Dossier
            status={result.publicData.lotIdentity.status}
            measureKey={dossierSheetModel.dossierMeasureKey}
            headerFull={dossierSheetModel.headerFullNode}
            headerContinuation={dossierSheetModel.headerContNode}
            sections={dossierSheetModel.dossierSections}
            renderFooter={dossierSheetModel.renderPageFooter}
          />

          {result.fieldAuditData && (
            <div className="tr-doc-external-audit" style={{ marginTop: 16 }}>
              <FieldAuditGpsCheckCard
                data={result.fieldAuditData}
                coopName={result.publicData.producer.cooperativeName}
                hideLinkedLots={Boolean(
                  result.communeLotContributions &&
                  result.communeLotContributions.lots.length > 0,
                )}
                lang="vi"
                formatDate={formatTraceDate}
                formatDateTime={formatTraceDateTime}
              />
            </div>
          )}
        </div>
      </div>

      <TraceOverlayModals
        gisModalPlot={gisModalPlot}
        onCloseGisModal={() => setGisModalPlot(null)}
        tracePreviewMedia={tracePreviewMedia}
        onClosePreviewMedia={() => setTracePreviewMedia(null)}
      />
    </>
  );
}

