"use client";

import { useEffect, useMemo, useState } from "react";
import { formatVn } from "@/components/admin/catalog/form-utils";
import { ContextualEmptyBox } from "@/components/ui/EmptyStateArt";
import { SkeletonDocumentA4, SkeletonRows } from "@/components/ui/Skeleton";
import {
  buildPrintableReportHtml,
  type PrintableReportContextMeta,
  type PrintableReportDocSpec,
  type ReportDataPayload,
} from "@/utils/report-pdf";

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
  const [viewMode, setViewMode] = useState<"a4" | "table">(defaultView);
  const [trackedDefault, setTrackedDefault] = useState<"a4" | "table">(defaultView);
  const [pageCount, setPageCount] = useState<number | null>(null);

  if (trackedDefault !== defaultView) {
    setTrackedDefault(defaultView);
    setViewMode(defaultView);
  }

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onMessage = (ev: MessageEvent) => {
      if (ev.origin !== window.location.origin) return;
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

  const stats = previewData?.summaryStats ?? null;
  const coop = previewData?.coopMeta ?? null;
  const hh = previewData?.householdMeta ?? null;

  return (
    <div
      style={{
        marginTop: 12,
        border: "1px solid var(--border)",
        borderRadius: 6,
        overflow: "hidden",
        background: "#f8faf9",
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
          background: "#f1f5f3",
          fontVariantNumeric: "tabular-nums",
        }}
      >
        <span>
          {hh
            ? `Xem trước hồ sơ hộ ${hh.name} (${hh.code})`
            : "Xem trước báo cáo số liệu thực tế"}
        </span>

        <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
          <span style={{ color: "var(--text-secondary)", fontSize: 12 }}>
            {loading && !previewData
              ? "Đang tải..."
              : `Tổng cộng: ${formatVn(previewData?.total ?? 0, 0)} bản ghi${
                  viewMode === "a4" && pageCount ? `, ${pageCount} trang A4` : ""
                }`}
          </span>

          <div style={{ display: "inline-flex", border: "1px solid var(--border)", borderRadius: 4, overflow: "hidden" }}>
            <button
              type="button"
              onClick={() => setViewMode("a4")}
              style={{
                padding: "3px 9px",
                border: "none",
                borderRight: "1px solid var(--border)",
                background: viewMode === "a4" ? "#14372f" : "#ffffff",
                color: viewMode === "a4" ? "#ffffff" : "var(--ink)",
                fontFamily: "inherit",
                fontSize: 11.5,
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              Tờ A4
            </button>
            <button
              type="button"
              onClick={() => setViewMode("table")}
              style={{
                padding: "3px 9px",
                border: "none",
                background: viewMode === "table" ? "#14372f" : "#ffffff",
                color: viewMode === "table" ? "#ffffff" : "var(--ink)",
                fontFamily: "inherit",
                fontSize: 11.5,
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              Bảng dữ liệu
            </button>
          </div>
        </div>
      </div>

      {previewData && (stats || coop) && (
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(118px, 1fr))",
            borderBottom: "1px solid var(--border)",
            background: "#ffffff",
            fontVariantNumeric: "tabular-nums",
          }}
        >
          {stats ? (
            <>
              <div style={{ padding: "6px 10px", borderRight: "1px solid var(--border)" }}>
                <div style={{ fontSize: 10.5, color: "var(--text-muted)", fontWeight: 600 }}>
                  Bản ghi thực tế
                </div>
                <strong style={{ fontSize: 13, color: "var(--ink)" }}>
                  {formatVn(stats.totalRecords, 0)}
                </strong>
              </div>
              <div style={{ padding: "6px 10px", borderRight: "1px solid var(--border)" }}>
                <div style={{ fontSize: 10.5, color: "var(--text-muted)", fontWeight: 600 }}>
                  HTX đã xác minh
                </div>
                <strong style={{ fontSize: 13, color: "#15803d" }}>
                  {formatVn(stats.verifiedCount, 0)}
                </strong>
              </div>
              <div style={{ padding: "6px 10px", borderRight: "1px solid var(--border)" }}>
                <div style={{ fontSize: 10.5, color: "var(--text-muted)", fontWeight: 600 }}>
                  Tự khai báo
                </div>
                <strong style={{ fontSize: 13, color: "var(--ink)" }}>
                  {formatVn(stats.selfDeclaredCount, 0)}
                </strong>
              </div>
              <div style={{ padding: "6px 10px", borderRight: "1px solid var(--border)" }}>
                <div style={{ fontSize: 10.5, color: "var(--text-muted)", fontWeight: 600 }}>
                  Khớp GPS vườn
                </div>
                <strong style={{ fontSize: 13, color: "var(--ink)" }}>
                  {formatVn(stats.gpsVerifiedCount, 0)}
                </strong>
              </div>
              <div style={{ padding: "6px 10px" }}>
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
              <div style={{ padding: "6px 10px", borderRight: "1px solid var(--border)" }}>
                <div style={{ fontSize: 10.5, color: "var(--text-muted)", fontWeight: 600 }}>
                  Nông hộ phạm vi
                </div>
                <strong style={{ fontSize: 13, color: "var(--ink)" }}>
                  {formatVn(coop.activeHouseholdCount, 0)} hộ
                </strong>
              </div>
              <div style={{ padding: "6px 10px", borderRight: "1px solid var(--border)" }}>
                <div style={{ fontSize: 10.5, color: "var(--text-muted)", fontWeight: 600 }}>
                  Số thửa thực tế
                </div>
                <strong style={{ fontSize: 13, color: "var(--ink)" }}>
                  {formatVn(coop.totalPlotCount, 0)} thửa
                </strong>
              </div>
              <div style={{ padding: "6px 10px", borderRight: "1px solid var(--border)" }}>
                <div style={{ fontSize: 10.5, color: "var(--text-muted)", fontWeight: 600 }}>
                  Diện tích thực tế
                </div>
                <strong style={{ fontSize: 13, color: "var(--ink)" }}>
                  {formatVn(coop.totalAreaHa, 2)} ha
                </strong>
              </div>
              <div style={{ padding: "6px 10px" }}>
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
            title="Xem trước trang A4"
            srcDoc={previewHtml}
            sandbox="allow-same-origin allow-scripts"
            style={{
              width: "100%",
              height: 430,
              border: "none",
              display: "block",
              background: "#e9ecea",
            }}
          />
        ) : (
          <ContextualEmptyBox variant="reportChart" compact>
            Chưa có bản ghi nào trong khoảng thời gian và phạm vi đã chọn.
          </ContextualEmptyBox>
        )
      ) : viewMode === "a4" ? (
        <iframe
          title="Xem trước trang A4"
          srcDoc={previewHtml}
          sandbox="allow-same-origin allow-scripts"
          style={{
            width: "100%",
            height: 460,
            border: "none",
            display: "block",
            background: "#e9ecea",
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
                        borderBottom: "1px solid rgba(20,55,47,0.06)",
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

