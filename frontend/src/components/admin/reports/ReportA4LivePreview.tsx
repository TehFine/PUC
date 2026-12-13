"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { formatVn } from "@/components/admin/catalog/form-utils";
import { ContextualEmptyBox } from "@/components/ui/EmptyStateArt";
import { SkeletonDocumentA4, SkeletonRows } from "@/components/ui/Skeleton";
import {
  buildPrintableReportHtml,
  type PrintableReportContextMeta,
  type PrintableReportDocSpec,
  type ReportDataPayload,
} from "@/utils/report-pdf";
import {
  ensureA4DocumentPaginated,
  syncA4DocumentScale,
} from "@/utils/report-pdf/report-pdf-paginator";

interface ReportA4LivePreviewProps {
  reportSpec: PrintableReportDocSpec;
  previewData: ReportDataPayload | null;
  loading: boolean;
  meta: PrintableReportContextMeta;
  defaultView?: "a4" | "table";
}

export function ReportA4LivePreview({
  reportSpec,
  previewData,
  loading,
  meta,
  defaultView = "a4",
}: ReportA4LivePreviewProps) {
  const viewMode = defaultView;
  const [pageCount, setPageCount] = useState<number | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);

  const handleMetricsUpdate = useCallback((count: number) => {
    if (typeof count === "number" && count > 0) {
      setPageCount(count);
    }
  }, []);

  const handleIframeLoad = useCallback(() => {
    const iframe = iframeRef.current;
    if (!iframe) return;
    const doc = iframe.contentDocument ?? iframe.contentWindow?.document ?? null;
    ensureA4DocumentPaginated(doc, handleMetricsUpdate);
  }, [handleMetricsUpdate]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onMessage = (ev: MessageEvent) => {
      const expectedSource = iframeRef.current?.contentWindow;
      const isTrustedOrigin = ev.origin === window.location.origin;
      const isOwnIframe = Boolean(expectedSource && ev.source === expectedSource);
      if (!isTrustedOrigin && !isOwnIframe) return;
      const payload = ev.data as { type?: string; pageCount?: unknown } | null;
      if (
        payload &&
        payload.type === "puc:a4-preview-metrics" &&
        typeof payload.pageCount === "number" &&
        payload.pageCount > 0
      ) {
        setPageCount(payload.pageCount);
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  const previewHtml = useMemo(() => {
    if (!previewData || viewMode !== "a4") return "";
    return buildPrintableReportHtml(reportSpec, previewData, meta, [], null, {
      previewOnly: true,
    });
  }, [reportSpec, previewData, meta, viewMode]);

  useEffect(() => {
    if (viewMode !== "a4" || !previewHtml) return;
    const iframe = iframeRef.current;
    if (!iframe) return;

    const timer = window.setTimeout(() => {
      const doc = iframe.contentDocument ?? iframe.contentWindow?.document ?? null;
      ensureA4DocumentPaginated(doc, handleMetricsUpdate);
    }, 60);

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(() => {
        const doc = iframe.contentDocument ?? iframe.contentWindow?.document ?? null;
        syncA4DocumentScale(doc);
      });
      observer.observe(iframe);
    }

    return () => {
      window.clearTimeout(timer);
      observer?.disconnect();
    };
  }, [previewHtml, viewMode, handleMetricsUpdate]);

  const stats = previewData?.summaryStats ?? null;
  const coop = previewData?.coopMeta ?? null;
  const hh = previewData?.householdMeta ?? null;

  const kpiCellStyle = {
    flex: "1 1 130px",
    padding: "7px 10px",
    background: "#ffffff",
    minWidth: 0,
  } as const;

  return (
    <div
      style={{
        marginTop: 12,
        border: "1px solid var(--border)",
        borderRadius: 6,
        overflow: "hidden",
        background: "#ffffff",
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          flexWrap: "wrap",
          gap: 8,
          padding: "8px 12px",
          borderBottom: "1px solid var(--border)",
          fontSize: 12.5,
          fontWeight: 600,
          color: "var(--ink)",
          background: "#f8f8f8",
          fontVariantNumeric: "tabular-nums",
        }}
      >
        <span>
          {hh
            ? `Xem trước hồ sơ hộ ${hh.name}, mã ${hh.code}`
            : "Xem trước báo cáo số liệu thực tế"}
        </span>

        <span style={{ color: "var(--text-secondary)", fontSize: 12 }}>
          {loading && !previewData
            ? "Đang tải..."
            : `Tổng cộng: ${formatVn(previewData?.total ?? 0, 0)} bản ghi${
                viewMode === "a4" && previewData && pageCount ? `, ${pageCount} trang A4` : ""
              }`}
        </span>
      </div>

      {previewData && (stats || coop) && (
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: 1,
            borderBottom: "1px solid var(--border)",
            background: "var(--border)",
            fontVariantNumeric: "tabular-nums",
          }}
        >
          {stats ? (
            <>
              <div style={kpiCellStyle}>
                <div style={{ fontSize: 10.5, color: "var(--text-muted)", fontWeight: 600 }}>
                  Bản ghi thực tế
                </div>
                <strong style={{ fontSize: 13, color: "var(--ink)" }}>
                  {formatVn(stats.totalRecords, 0)}
                </strong>
              </div>
              <div style={kpiCellStyle}>
                <div style={{ fontSize: 10.5, color: "var(--text-muted)", fontWeight: 600 }}>
                  HTX đã xác minh
                </div>
                <strong style={{ fontSize: 13, color: "#15803d" }}>
                  {formatVn(stats.verifiedCount, 0)}
                </strong>
              </div>
              <div style={kpiCellStyle}>
                <div style={{ fontSize: 10.5, color: "var(--text-muted)", fontWeight: 600 }}>
                  Tự khai báo
                </div>
                <strong style={{ fontSize: 13, color: "var(--ink)" }}>
                  {formatVn(stats.selfDeclaredCount, 0)}
                </strong>
              </div>
              <div style={kpiCellStyle}>
                <div style={{ fontSize: 10.5, color: "var(--text-muted)", fontWeight: 600 }}>
                  Khớp GPS vườn
                </div>
                <strong style={{ fontSize: 13, color: "var(--ink)" }}>
                  {formatVn(stats.gpsVerifiedCount, 0)}
                </strong>
              </div>
              <div style={kpiCellStyle}>
                <div style={{ fontSize: 10.5, color: "var(--text-muted)", fontWeight: 600 }}>
                  Tệp thực địa
                </div>
                <strong style={{ fontSize: 13, color: "var(--ink)" }}>
                  {stats.fieldPhotoCount === 0 && stats.videoCount > 0
                    ? `${formatVn(stats.videoCount, 0)} video`
                    : `${formatVn(stats.fieldPhotoCount, 0)} ảnh${
                        stats.videoCount > 0 ? `, ${formatVn(stats.videoCount, 0)} video` : ""
                      }`}
                </strong>
              </div>
            </>
          ) : coop ? (
            <>
              <div style={kpiCellStyle}>
                <div style={{ fontSize: 10.5, color: "var(--text-muted)", fontWeight: 600 }}>
                  Nông hộ phạm vi
                </div>
                <strong style={{ fontSize: 13, color: "var(--ink)" }}>
                  {formatVn(coop.activeHouseholdCount, 0)} hộ
                </strong>
              </div>
              <div style={kpiCellStyle}>
                <div style={{ fontSize: 10.5, color: "var(--text-muted)", fontWeight: 600 }}>
                  Số thửa thực tế
                </div>
                <strong style={{ fontSize: 13, color: "var(--ink)" }}>
                  {formatVn(coop.totalPlotCount, 0)} thửa
                </strong>
              </div>
              <div style={kpiCellStyle}>
                <div style={{ fontSize: 10.5, color: "var(--text-muted)", fontWeight: 600 }}>
                  Diện tích thực tế
                </div>
                <strong style={{ fontSize: 13, color: "var(--ink)" }}>
                  {formatVn(coop.totalAreaHa, 2)} ha
                </strong>
              </div>
              <div style={kpiCellStyle}>
                <div style={{ fontSize: 10.5, color: "var(--text-muted)", fontWeight: 600 }}>
                  Dòng báo cáo
                </div>
                <strong style={{ fontSize: 13, color: "var(--ink)" }}>
                  {formatVn(previewData.total, 0)}
                </strong>
              </div>
            </>
          ) : null}
        </div>
      )}

      {loading && !previewData ? (
        viewMode === "table" ? (
          <div style={{ padding: "14px 16px" }}>
            <SkeletonRows count={5} label="Đang tổng hợp dữ liệu báo cáo thực tế…" />
          </div>
        ) : (
          <SkeletonDocumentA4 label="Đang tổng hợp dữ liệu thực tế và dàn trang A4…" rows={5} />
        )
      ) : !previewData || previewData.rows.length === 0 ? (
        viewMode === "a4" && previewData ? (
          <iframe
            ref={iframeRef}
            title="Xem trước trang A4"
            srcDoc={previewHtml}
            onLoad={handleIframeLoad}
            sandbox="allow-same-origin allow-scripts"
            style={{
              width: "100%",
              height: "clamp(440px, 56vh, 520px)",
              border: "none",
              display: "block",
              background: "#f4f5f4",
            }}
          />
        ) : (
          <ContextualEmptyBox variant="reportChart" compact>
            Chưa có bản ghi nào trong khoảng thời gian và phạm vi đã chọn.
          </ContextualEmptyBox>
        )
      ) : viewMode === "a4" ? (
        <iframe
          ref={iframeRef}
          title="Xem trước trang A4"
          srcDoc={previewHtml}
          onLoad={handleIframeLoad}
          sandbox="allow-same-origin allow-scripts"
          style={{
            width: "100%",
            height: "clamp(480px, 60vh, 560px)",
            border: "none",
            display: "block",
            background: "#f4f5f4",
          }}
        />
      ) : (
        <div style={{ overflowX: "auto" }}>
          <table
            style={{
              width: "100%",
              borderCollapse: "collapse",
              fontSize: 12,
              fontVariantNumeric: "tabular-nums",
            }}
          >
            <thead>
              <tr>
                {previewData.headers.map((h) => (
                  <th
                    key={h}
                    style={{
                      padding: "7px 10px",
                      textAlign: "left",
                      borderBottom: "1px solid var(--border)",
                      background: "#ffffff",
                      whiteSpace: "nowrap",
                      fontWeight: 600,
                    }}
                  >
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {previewData.rows.slice(0, 10).map((row, rIdx) => (
                <tr key={rIdx}>
                  {row.map((cell, cIdx) => (
                    <td
                      key={cIdx}
                      style={{
                        padding: "6px 10px",
                        borderBottom: "1px solid var(--border)",
                        whiteSpace: "nowrap",
                        maxWidth: 220,
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                      }}
                      title={cell}
                    >
                      {cell || "-"}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {previewData && previewData.total > previewData.rows.length && (
        <div
          style={{
            padding: "6px 12px",
            fontSize: 11.5,
            color: "var(--text-muted)",
            borderTop: "1px solid var(--border)",
            background: "#ffffff",
            fontVariantNumeric: "tabular-nums",
          }}
        >
          Bản xem trước hiển thị {formatVn(previewData.rows.length, 0)} dòng đầu tiên để phản hồi tức thì. Khi bấm Xuất PDF hoặc Xuất Excel, hệ thống xuất đầy đủ toàn bộ {formatVn(previewData.total, 0)} bản ghi thực tế và tự động cắt trang A4.
        </div>
      )}
    </div>
  );
}
