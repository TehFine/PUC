"use client";

import { useEffect, useMemo, useState } from "react";
import { useAuth } from "@/components/auth/AuthProvider";
import { formatVn, todayIso } from "@/components/admin/catalog/form-utils";
import { ReportA4LivePreview } from "@/components/admin/reports/ReportA4LivePreview";
import { FormGrid, SelectField, TextField } from "@/components/ui/form/fields";
import { FormError, Modal } from "@/components/ui/Modal";
import { toast } from "@/components/ui/Toast";
import { isCoopStaffRole } from "@/constants/roles";
import { useApiList } from "@/hooks/use-api";
import { api, errorMessage } from "@/lib/api-client";
import { usePersistedRecordSelection, usePersistedState } from "@/lib/back-navigation";
import { useLiveDataSyncTick } from "@/lib/realtime-notifications";
import type { HouseholdDto } from "@/types/api";
import type { VillageRecord } from "@/types/catalog";
import { buildExcelXlsxBlob, triggerBlobDownload } from "@/utils/download";
import {
  openPrintProgressWindow,
  renderPrintableReportAsync,
  type ReportBackendType,
  type ReportDataPayload,
} from "@/utils/report-pdf";

interface ReportSpec {
  id: string;
  type: ReportBackendType;
  title: string;
  docTitle: string;
  desc: string;
  formats: string[];
  supportsPhotoAppendix?: boolean;
}

const REPORTS: ReportSpec[] = [
  {
    id: "household-logbook",
    type: "household-logbook",
    title: "Sổ nhật ký hộ dân",
    docTitle: "Sổ nhật ký canh tác điện tử nông hộ (VietGAP / GACC)",
    desc: "Tổng hợp sổ nhật ký theo hộ kèm phụ lục ảnh thực địa chuẩn khổ A4 dọc.",
    formats: ["Xuất Excel", "Xuất PDF"],
    supportsPhotoAppendix: true,
  },
  {
    id: "households",
    type: "households",
    title: "Hộ vùng trồng",
    docTitle: "Báo cáo danh sách hộ vùng trồng (VietGAP / GACC)",
    desc: "Danh sách chủ hộ, số thửa thực tế, diện tích và đường dẫn hồ sơ số.",
    formats: ["Xuất Excel", "Xuất PDF"],
  },
  {
    id: "journal",
    type: "journal",
    title: "Nhật ký canh tác",
    docTitle: "Báo cáo nhật ký canh tác điện tử",
    desc: "Lịch sử chăm sóc, bón phân, tưới nước và trạng thái xác minh thực tế.",
    formats: ["Xuất Excel", "Xuất PDF"],
    supportsPhotoAppendix: true,
  },
  {
    id: "spray",
    type: "spray",
    title: "Nhật ký phun thuốc",
    docTitle: "Báo cáo nhật ký phun thuốc BVTV",
    desc: "Thuốc sử dụng, liều pha, ngày cách ly và minh chứng tại vườn.",
    formats: ["Xuất Excel", "Xuất PDF"],
    supportsPhotoAppendix: true,
  },
  {
    id: "lab-tests",
    type: "lab-tests",
    title: "Kiểm nghiệm mẫu",
    docTitle: "Báo cáo kết quả kiểm nghiệm an toàn thực phẩm",
    desc: "Kết quả tồn dư BVTV, Cadimi và Vàng O.",
    formats: ["Xuất Excel", "Xuất PDF"],
  },
  {
    id: "violations",
    type: "violations",
    title: "Vi phạm quy trình",
    docTitle: "Báo cáo vi phạm và kết quả khắc phục",
    desc: "Cảnh báo sai phạm, phản hồi hộ dân và ảnh khắc phục.",
    formats: ["Xuất Excel", "Xuất PDF"],
    supportsPhotoAppendix: true,
  },
  {
    id: "harvest",
    type: "harvest",
    title: "Lô hàng xuất khẩu",
    docTitle: "Báo cáo thống kê lô thu hoạch và xuất khẩu",
    desc: "Sản lượng thu mua, đóng gói và xuất khẩu thực tế.",
    formats: ["Xuất Excel", "Xuất PDF"],
  },
  {
    id: "training-registrations",
    type: "training-registrations",
    title: "Điểm danh tập huấn",
    docTitle: "Báo cáo đăng ký và điểm danh lớp tập huấn",
    desc: "Danh sách đăng ký và điểm danh tập huấn.",
    formats: ["Xuất Excel", "Xuất PDF"],
  },
];

export default function Reports() {
  const { session } = useAuth();
  const canExportAudit = isCoopStaffRole(session?.user.role);
  const liveSyncTick = useLiveDataSyncTick(Boolean(session));
  const [selectedReport, setSelectedReport] = usePersistedRecordSelection(
    "admin:reports:selected",
    REPORTS,
    (r) => r.id,
  );
  const villages = useApiList<VillageRecord>(session ? "villages" : null, {
    pageSize: 500,
  });
  const households = useApiList<HouseholdDto>(session ? "households" : null, {
    pageSize: 500,
  });
  const [from, setFrom] = usePersistedState<string>("admin:reports:from", "");
  const [to, setTo] = usePersistedState<string>("admin:reports:to-v2", "");
  const [villageId, setVillageId] = usePersistedState<string>("admin:reports:village", "");
  const [householdId, setHouseholdId] = usePersistedState<string>("admin:reports:household", "");
  const [includePhotos, setIncludePhotos] = usePersistedState<boolean>(
    "admin:reports:include-photos",
    true,
  );
  const [includeInvoices, setIncludeInvoices] = usePersistedState<boolean>(
    "admin:reports:include-invoices",
    false,
  );
  const [format, setFormat] = usePersistedState<"EXCEL" | "PDF">(
    "admin:reports:format",
    "EXCEL",
    (v): v is "EXCEL" | "PDF" => v === "EXCEL" || v === "PDF",
  );
  const [downloading, setDownloading] = useState(false);
  const [photoProgress, setPhotoProgress] = useState<{ done: number; total: number } | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewData, setPreviewData] = useState<ReportDataPayload | null>(null);
  const [error, setError] = useState<string | null>(null);

  const liveOverviewTotals = useMemo(() => {
    let plotSum = 0;
    let areaSum = 0;
    let diarySum = 0;
    for (const h of households.rows) {
      plotSum += Number(h.plotCount ?? 0);
      areaSum += Number(h.areaHa ?? 0);
      diarySum += Number(h.diaryCount ?? 0);
    }
    return {
      hhCount: households.rows.length,
      plotSum,
      areaSum: Math.round(areaSum * 100) / 100,
      diarySum,
    };
  }, [households.rows]);

  const filteredHouseholds = useMemo(() => {
    if (!villageId) return households.rows;
    return households.rows.filter((h) => String(h.villageId) === villageId);
  }, [households.rows, villageId]);

  const effectiveHouseholdId = useMemo(() => {
    if (!householdId) return "";
    if (households.loading && households.rows.length === 0) return householdId;
    return filteredHouseholds.some((h) => String(h.id) === householdId) ? householdId : "";
  }, [householdId, filteredHouseholds, households.loading, households.rows.length]);

  const selectedVillageName = useMemo(
    () => villages.rows.find((v) => String(v.id) === villageId)?.name || "Tất cả thôn / tổ",
    [villages.rows, villageId],
  );

  const handleVillageChange = (nextVillageId: string) => {
    setVillageId(nextVillageId);
    if (
      nextVillageId &&
      householdId &&
      !households.rows.some(
        (h) => String(h.id) === householdId && String(h.villageId) === nextVillageId,
      )
    ) {
      setHouseholdId("");
    }
  };

  const buildQueryString = (extra?: Record<string, string>) => {
    const params = new URLSearchParams();
    if (from) params.set("from", from);
    if (to) params.set("to", to);
    if (villageId) params.set("villageId", villageId);
    if (effectiveHouseholdId) params.set("householdId", effectiveHouseholdId);
    if (extra) {
      for (const [k, v] of Object.entries(extra)) {
        params.set(k, v);
      }
    }
    const q = params.toString();
    return q ? `?${q}` : "";
  };

  const dateRangeError =
    from && to && from > to ? "Ngày bắt đầu không được lớn hơn ngày kết thúc." : null;

  const previewKey =
    selectedReport && !dateRangeError
      ? `${selectedReport.type}|${from}|${to}|${villageId}|${effectiveHouseholdId}`
      : null;
  const [trackedPreviewKey, setTrackedPreviewKey] = useState<string | null>(previewKey);
  if (trackedPreviewKey !== previewKey) {
    setTrackedPreviewKey(previewKey);
    setPreviewData(null);
    setPreviewLoading(Boolean(previewKey));
    setError(null);
  }

  // Tự động tải dữ liệu xem trước khi mở hộp thoại, đổi bộ lọc hoặc nhận tín hiệu đồng bộ thời gian thực (SSE)
  useEffect(() => {
    if (!selectedReport || dateRangeError) return;
    let active = true;
    const params = new URLSearchParams();
    if (from) params.set("from", from);
    if (to) params.set("to", to);
    if (villageId) params.set("villageId", villageId);
    if (effectiveHouseholdId) params.set("householdId", effectiveHouseholdId);
    params.set("format", "json");
    params.set("preview", "1");

    api
      .get<ReportDataPayload>(`/reports/${selectedReport.type}?${params.toString()}`)
      .then((res) => {
        if (active) {
          setPreviewData(res);
          setError(null);
        }
      })
      .catch((err) => {
        if (active) {
          setPreviewData((prev) => prev ?? null);
          setError(errorMessage(err, "Không tải được dữ liệu báo cáo."));
        }
      })
      .finally(() => {
        if (active) setPreviewLoading(false);
      });

    return () => {
      active = false;
    };
  }, [selectedReport, from, to, villageId, effectiveHouseholdId, dateRangeError, liveSyncTick]);

  const handleExport = async (report: ReportSpec, targetFormat: "EXCEL" | "PDF") => {
    if (from && to && from > to) {
      setError("Ngày bắt đầu không được lớn hơn ngày kết thúc.");
      return;
    }
    setError(null);
    setPhotoProgress(null);
    setDownloading(true);

    const popupWin = targetFormat === "PDF" ? openPrintProgressWindow(report.docTitle) : null;
    try {
      const exportParams: Record<string, string> = {
        format: "json",
        export: "1",
      };
      if (canExportAudit) {
        exportParams.audit = "1";
      }
      const wantPhotos =
        targetFormat === "PDF" &&
        Boolean(effectiveHouseholdId) &&
        Boolean(report.supportsPhotoAppendix) &&
        includePhotos;
      if (wantPhotos) {
        exportParams.includePhotos = "1";
        if (canExportAudit && report.type === "household-logbook" && includeInvoices) {
          exportParams.includeInvoices = "1";
        }
      }

      const exportUrl = `/reports/${report.type}${buildQueryString(exportParams)}`;
      const fetchExportPayload = () => api.get<ReportDataPayload>(exportUrl);
      const data = await fetchExportPayload();

      if (targetFormat === "PDF") {
        const totalPhotos = data.evidencePhotos?.length ?? 0;
        if (totalPhotos > 0) {
          setPhotoProgress({ done: 0, total: totalPhotos });
        }
        await renderPrintableReportAsync(
          popupWin,
          report,
          data,
          {
            from,
            to,
            villageName: selectedVillageName,
          },
          (done, total) => setPhotoProgress({ done, total }),
          fetchExportPayload,
        );
        const photoNote = totalPhotos > 0 ? `, kèm ${totalPhotos} ảnh minh chứng` : "";
        toast.success(
          `Đã mở bản in PDF khổ A4 "${report.title}" (${formatVn(data.total, 0)} bản ghi${photoNote}).`,
        );
        setSelectedReport(null);
      } else {
        const hhSuffix = data.householdMeta ? `-${data.householdMeta.code.toLowerCase()}` : "";
        const blob = buildExcelXlsxBlob(data.headers, data.rows, report.title);
        triggerBlobDownload(blob, `bao-cao-${report.type}${hhSuffix}-${to || todayIso()}.xlsx`);

        toast.success(`Đã xuất Excel "${report.title}" (${formatVn(data.total, 0)} bản ghi).`);
        setSelectedReport(null);
      }
    } catch (err) {
      if (popupWin && !popupWin.closed) popupWin.close();
      const msg = errorMessage(err, "Không xuất được báo cáo.");
      setError(msg);
      toast.error(msg);
    } finally {
      setDownloading(false);
      setPhotoProgress(null);
    }
  };

  const householdOptions = useMemo(() => {
    const isDiaryReport =
      selectedReport?.type === "household-logbook" ||
      selectedReport?.type === "journal" ||
      selectedReport?.type === "spray";
    const ordered = isDiaryReport
      ? [...filteredHouseholds].sort((a, b) => {
          const aCnt = a.diaryCount ?? 0;
          const bCnt = b.diaryCount ?? 0;
          if ((aCnt > 0) !== (bCnt > 0)) return bCnt > 0 ? 1 : -1;
          if (bCnt !== aCnt) return bCnt - aCnt;
          return a.id - b.id;
        })
      : filteredHouseholds;
    return ordered.map((h) => {
      const plotPart = h.plotCodesSummary ? `, Thửa ${h.plotCodesSummary}` : "";
      const countPart = h.diaryCount !== undefined ? ` (${h.diaryCount} bản ghi)` : "";
      return {
        value: String(h.id),
        label: `${h.name}${plotPart}${countPart} - ${h.code}`,
      };
    });
  }, [filteredHouseholds, selectedReport?.type]);

  const previewContextMeta = useMemo(
    () => ({
      from,
      to,
      villageName: previewData?.householdMeta?.villageName || selectedVillageName,
    }),
    [from, to, previewData?.householdMeta?.villageName, selectedVillageName],
  );

  const exportButtonLabel = () => {
    if (downloading) {
      if (photoProgress && photoProgress.total > 0) {
        return `Đang chuẩn bị ảnh (${photoProgress.done}/${photoProgress.total})...`;
      }
      return "Đang xuất...";
    }
    return format === "PDF" ? "Xuất PDF khổ A4" : "Xuất Excel";
  };

  return (
    <>
      {!households.loading && households.rows.length > 0 && (
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))",
            border: "1px solid var(--border)",
            borderRadius: 6,
            background: "#ffffff",
            marginBottom: 14,
            overflow: "hidden",
            fontVariantNumeric: "tabular-nums",
          }}
        >
          <div style={{ padding: "10px 14px", borderRight: "1px solid var(--border)" }}>
            <div style={{ fontSize: 11.5, color: "var(--text-muted)", fontWeight: 600 }}>
              Nông hộ trong phạm vi
            </div>
            <strong style={{ fontSize: 17, color: "var(--ink)" }}>
              {formatVn(liveOverviewTotals.hhCount, 0)} hộ
            </strong>
          </div>
          <div style={{ padding: "10px 14px", borderRight: "1px solid var(--border)" }}>
            <div style={{ fontSize: 11.5, color: "var(--text-muted)", fontWeight: 600 }}>
              Tổng số thửa thực tế
            </div>
            <strong style={{ fontSize: 17, color: "var(--ink)" }}>
              {formatVn(liveOverviewTotals.plotSum, 0)} thửa
            </strong>
          </div>
          <div style={{ padding: "10px 14px", borderRight: "1px solid var(--border)" }}>
            <div style={{ fontSize: 11.5, color: "var(--text-muted)", fontWeight: 600 }}>
              Tổng diện tích thực tế
            </div>
            <strong style={{ fontSize: 17, color: "var(--ink)" }}>
              {formatVn(liveOverviewTotals.areaSum, 2)} ha
            </strong>
          </div>
          <div style={{ padding: "10px 14px" }}>
            <div style={{ fontSize: 11.5, color: "var(--text-muted)", fontWeight: 600 }}>
              Nhật ký điện tử thực tế
            </div>
            <strong style={{ fontSize: 17, color: "var(--ink)" }}>
              {formatVn(liveOverviewTotals.diarySum, 0)} bản ghi
            </strong>
          </div>
        </div>
      )}

      <div className="report-grid">
        {REPORTS.map((r) => (
          <article key={r.id} className="report-card">
            <div className="report-card-body">
              <div className="report-title">{r.title}</div>
              <div className="report-desc">{r.desc}</div>
            </div>
            <div className="report-formats">
              {r.formats.map((f) => {
                const isPdf = f.toLowerCase().includes("pdf");
                return (
                  <button
                    key={f}
                    type="button"
                    className={`report-format-btn${isPdf ? " is-pdf" : ""}`}
                    onClick={() => {
                      setError(null);
                      setFormat(isPdf ? "PDF" : "EXCEL");
                      setSelectedReport(r);
                    }}
                  >
                    {f}
                  </button>
                );
              })}
            </div>
          </article>
        ))}
      </div>

      {selectedReport && (
        <Modal
          title={selectedReport.title}
          onClose={() => !downloading && setSelectedReport(null)}
          width={760}
          footer={
            <>
              <button
                type="button"
                className="btn btn-outline"
                disabled={downloading}
                onClick={() => setSelectedReport(null)}
              >
                Hủy
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={downloading || (previewLoading && !previewData)}
                onClick={() => void handleExport(selectedReport, format)}
              >
                {exportButtonLabel()}
              </button>
            </>
          }
        >
          <div className="form-group">
            <label>Phạm vi thời gian</label>
            <div className="format-btns">
              <button
                type="button"
                className={`fmt-btn ${!from && !to ? "active" : ""}`}
                onClick={() => {
                  setFrom("");
                  setTo("");
                }}
              >
                Toàn thời gian
              </button>
              <button
                type="button"
                className={`fmt-btn ${Boolean(from || to) ? "active" : ""}`}
                onClick={() => {
                  if (!from && !to) setTo(todayIso());
                }}
              >
                Chọn ngày
              </button>
            </div>
          </div>
          {(from || to) && (
            <FormGrid>
              <TextField label="Từ ngày" type="date" value={from} onChange={setFrom} />
              <TextField label="Đến ngày" type="date" value={to} onChange={setTo} />
            </FormGrid>
          )}
          <FormGrid>
            <SelectField
              label="Thôn / Tổ"
              value={villageId}
              onChange={handleVillageChange}
              placeholder="Tất cả thôn / tổ"
              options={villages.rows.map((v) => ({ value: String(v.id), label: v.name }))}
            />
            <SelectField
              label="Phạm vi nông hộ"
              value={effectiveHouseholdId}
              onChange={setHouseholdId}
              placeholder="Tất cả nông hộ (Báo cáo tổng hợp)"
              options={householdOptions}
            />
          </FormGrid>

          {format === "PDF" && selectedReport.supportsPhotoAppendix && (
            <div className="report-photo-options">
              {effectiveHouseholdId ? (
                <>
                  <label className="report-photo-check">
                    <input
                      type="checkbox"
                      checked={includePhotos}
                      onChange={(e) => setIncludePhotos(e.target.checked)}
                    />
                    <span>
                      Đính kèm phụ lục hình ảnh minh chứng thực địa (Phần II tự động cắt trang trên khổ A4 dọc)
                    </span>
                  </label>
                  {canExportAudit && selectedReport.type === "household-logbook" && includePhotos && (
                    <label className="report-photo-check">
                      <input
                        type="checkbox"
                        checked={includeInvoices}
                        onChange={(e) => setIncludeInvoices(e.target.checked)}
                      />
                      <span>
                        Bao gồm ảnh chứng từ, hóa đơn vật tư lưu nội bộ HTX (chỉ dành cho kiểm toán nội bộ)
                      </span>
                    </label>
                  )}
                </>
              ) : (
                <div className="report-photo-mode-hint">
                  Đang ở chế độ tất cả nông hộ: tệp PDF dàn trang trên khổ giấy A4 dọc, tự động cắt trang khi danh sách dài và giữ đầy đủ đường dẫn hồ sơ số của từng hộ. Chọn một nông hộ cụ thể để xuất kèm phụ lục ảnh thực địa Phần II.
                </div>
              )}
            </div>
          )}

          <ReportA4LivePreview
            reportSpec={selectedReport}
            previewData={previewData}
            loading={previewLoading}
            meta={previewContextMeta}
            defaultView={format === "PDF" ? "a4" : "table"}
          />

          <FormError message={dateRangeError ?? error} />
        </Modal>
      )}
    </>
  );
}
