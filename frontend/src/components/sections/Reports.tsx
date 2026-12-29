"use client";

import { useEffect, useMemo, useState } from "react";
import { useAuth } from "@/components/auth/AuthProvider";
import { formatVn, todayIso } from "@/components/admin/catalog/form-utils";
import { ReportA4LivePreview } from "@/components/admin/reports/ReportA4LivePreview";
import { FormGrid, SelectField, TextField } from "@/components/ui/form/fields";
import { FormError, Modal } from "@/components/ui/Modal";
import { CancelIcon, ExcelIcon, PdfIcon } from "@/components/ui/PublicIcon";
import { toast } from "@/components/ui/Toast";
import { isCoopStaffRole } from "@/constants/roles";
import { useAllApiList } from "@/hooks/use-api";
import { api, errorMessage } from "@/lib/api-client";
import { usePersistedRecordSelection, usePersistedState } from "@/lib/back-navigation";
import { useAutoCenterDock } from "@/lib/dock-scroll";
import { formatShortCountdownVi, useLiveCountdownText } from "@/lib/rate-limit-cooldown";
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

type DiaryReportScope = "household-logbook" | "journal" | "spray";

const DIARY_SCOPE_OPTIONS: Array<{
  scope: DiaryReportScope;
  buttonLabel: string;
  exportTitle: string;
  docTitle: string;
  desc: string;
}> = [
  {
    scope: "household-logbook",
    buttonLabel: "Toàn bộ sổ",
    exportTitle: "Sổ nhật ký canh tác",
    docTitle: "Sổ nhật ký canh tác điện tử nông hộ theo VietGAP và GACC",
    desc: "Chăm sóc, bón phân và phun thuốc BVTV",
  },
  {
    scope: "journal",
    buttonLabel: "Chăm sóc, bón phân",
    exportTitle: "Nhật ký chăm sóc",
    docTitle: "Báo cáo nhật ký chăm sóc và bón phân",
    desc: "Tưới nước, tỉa cành, bón phân",
  },
  {
    scope: "spray",
    buttonLabel: "Phun thuốc BVTV",
    exportTitle: "Nhật ký phun thuốc",
    docTitle: "Báo cáo nhật ký phun thuốc BVTV",
    desc: "Thuốc BVTV, hoạt chất, liều pha và thời gian cách ly",
  },
];

const REPORTS: ReportSpec[] = [
  {
    id: "household-logbook",
    type: "household-logbook",
    title: "Nhật ký canh tác",
    docTitle: "Sổ nhật ký canh tác điện tử nông hộ theo VietGAP và GACC",
    desc: "Chăm sóc, bón phân, phun thuốc",
    formats: ["Xuất Excel", "Xuất PDF"],
    supportsPhotoAppendix: true,
  },
  {
    id: "households",
    type: "households",
    title: "Hộ vùng trồng",
    docTitle: "Báo cáo danh sách hộ vùng trồng theo VietGAP và GACC",
    desc: "Hồ sơ, diện tích hộ",
    formats: ["Xuất Excel", "Xuất PDF"],
  },
  {
    id: "lab-tests",
    type: "lab-tests",
    title: "Kiểm nghiệm mẫu",
    docTitle: "Báo cáo kết quả kiểm nghiệm an toàn thực phẩm",
    desc: "Cadimi, Vàng O, BVTV",
    formats: ["Xuất Excel", "Xuất PDF"],
  },
  {
    id: "violations",
    type: "violations",
    title: "Vi phạm quy trình",
    docTitle: "Báo cáo vi phạm và kết quả khắc phục",
    desc: "Cảnh báo, khắc phục",
    formats: ["Xuất Excel", "Xuất PDF"],
    supportsPhotoAppendix: true,
  },
  {
    id: "harvest",
    type: "harvest",
    title: "Lô hàng xuất khẩu",
    docTitle: "Báo cáo thống kê lô thu hoạch và xuất khẩu",
    desc: "Thu mua, xuất khẩu",
    formats: ["Xuất Excel", "Xuất PDF"],
  },
  {
    id: "training-registrations",
    type: "training-registrations",
    title: "Điểm danh tập huấn",
    docTitle: "Báo cáo đăng ký và điểm danh lớp tập huấn",
    desc: "Đăng ký, điểm danh",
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
  const villages = useAllApiList<VillageRecord>(session ? "villages" : null, {
    pageSize: 500,
  });
  const households = useAllApiList<HouseholdDto>(session ? "households" : null, {
    pageSize: 500,
  });
  const [diaryScope, setDiaryScope] = usePersistedState<DiaryReportScope>(
    "admin:reports:diary-scope",
    "household-logbook",
    (v): v is DiaryReportScope =>
      v === "household-logbook" || v === "journal" || v === "spray",
  );
  const diaryScopeDockRef = useAutoCenterDock<HTMLDivElement>(
    `${selectedReport?.id ?? ""}:${diaryScope}`,
  );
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
  const { remainingSeconds: cooldownSeconds } = useLiveCountdownText(error);
  const isCoolingDown = !downloading && cooldownSeconds > 0;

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
    () => villages.rows.find((v) => String(v.id) === villageId)?.name || "Tất cả thôn tổ",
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

  const isUnifiedDiaryCard = selectedReport?.id === "household-logbook";

  const activeReport = useMemo<ReportSpec | null>(() => {
    if (!selectedReport) return null;
    if (selectedReport.id !== "household-logbook") return selectedReport;
    const scopeMeta =
      DIARY_SCOPE_OPTIONS.find((opt) => opt.scope === diaryScope) ?? DIARY_SCOPE_OPTIONS[0];
    return {
      ...selectedReport,
      type: scopeMeta.scope,
      title: scopeMeta.exportTitle,
      docTitle: scopeMeta.docTitle,
      desc: scopeMeta.desc,
    };
  }, [selectedReport, diaryScope]);

  const dateRangeError =
    from && to && from > to ? "Ngày bắt đầu không được lớn hơn ngày kết thúc." : null;

  const previewKey =
    activeReport && !dateRangeError
      ? `${activeReport.type}|${from}|${to}|${villageId}|${effectiveHouseholdId}`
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
    if (!activeReport || dateRangeError) return;
    let active = true;
    const params = new URLSearchParams();
    if (from) params.set("from", from);
    if (to) params.set("to", to);
    if (villageId) params.set("villageId", villageId);
    if (effectiveHouseholdId) params.set("householdId", effectiveHouseholdId);
    params.set("format", "json");
    params.set("preview", "1");

    const debounceTimer = window.setTimeout(() => {
      api
        .get<ReportDataPayload>(`/reports/${activeReport.type}?${params.toString()}`)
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
    }, 150);

    return () => {
      active = false;
      window.clearTimeout(debounceTimer);
    };
  }, [activeReport, from, to, villageId, effectiveHouseholdId, dateRangeError, liveSyncTick]);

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
        const totalVideoOnly = data.videoOnlyEvidences?.length ?? 0;
        const appendixParts: string[] = [];
        if (totalPhotos > 0) appendixParts.push(`${totalPhotos} ảnh minh chứng`);
        if (totalVideoOnly > 0) appendixParts.push(`${totalVideoOnly} mục video minh chứng`);
        const photoNote = appendixParts.length > 0 ? `, kèm ${appendixParts.join(" và ")}` : "";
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
    const ordered = isUnifiedDiaryCard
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
      const countPart = h.diaryCount !== undefined ? `, ${h.diaryCount} bản ghi` : "";
      return {
        value: String(h.id),
        label: `${h.name}${plotPart}${countPart} - ${h.code}`,
      };
    });
  }, [filteredHouseholds, isUnifiedDiaryCard]);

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
        return `Đang nạp ảnh ${photoProgress.done}/${photoProgress.total}…`;
      }
      return "Đang xuất…";
    }
    return format === "PDF" ? "Xuất PDF" : "Xuất Excel";
  };

  return (
    <>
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
                    {isPdf ? (
                      <PdfIcon size={16} aria-hidden="true" />
                    ) : (
                      <ExcelIcon size={16} aria-hidden="true" />
                    )}
                    <span>{f}</span>
                  </button>
                );
              })}
            </div>
          </article>
        ))}
      </div>

      {selectedReport && activeReport && (
        <Modal
          title={selectedReport.title}
          onClose={() => !downloading && setSelectedReport(null)}
          width={760}
          footer={
            <>
              <button
                type="button"
                className="btn btn-outline is-cancel-action"
                disabled={downloading}
                onClick={() => setSelectedReport(null)}
              >
                <CancelIcon size={15} aria-hidden="true" />
                <span>Hủy</span>
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={downloading || isCoolingDown || (previewLoading && !previewData)}
                style={isCoolingDown ? { fontVariantNumeric: "tabular-nums" } : undefined}
                onClick={() => void handleExport(activeReport, format)}
              >
                {format === "PDF" ? (
                  <PdfIcon size={15} aria-hidden="true" />
                ) : (
                  <ExcelIcon size={15} aria-hidden="true" />
                )}
                <span>
                  {isCoolingDown ? `Chờ ${formatShortCountdownVi(cooldownSeconds)}` : exportButtonLabel()}
                </span>
              </button>
            </>
          }
        >
          {isUnifiedDiaryCard && (
            <div className="form-group">
              <label id="report-diary-scope-label">Loại dữ liệu</label>
              <div
                ref={diaryScopeDockRef}
                className="format-btns"
                role="tablist"
                aria-labelledby="report-diary-scope-label"
              >
                {DIARY_SCOPE_OPTIONS.map((opt) => {
                  const isActive = diaryScope === opt.scope;
                  return (
                    <button
                      key={opt.scope}
                      type="button"
                      role="tab"
                      aria-selected={isActive}
                      className={`fmt-btn ${isActive ? "active" : ""}`}
                      onClick={() => setDiaryScope(opt.scope)}
                    >
                      {opt.buttonLabel}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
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
              label="Địa bàn thôn"
              value={villageId}
              onChange={handleVillageChange}
              placeholder="Tất cả thôn tổ"
              options={villages.rows.map((v) => ({ value: String(v.id), label: v.name }))}
            />
            <SelectField
              label="Nông hộ"
              value={effectiveHouseholdId}
              onChange={setHouseholdId}
              placeholder="Tất cả nông hộ"
              options={householdOptions}
            />
          </FormGrid>

          {format === "PDF" && activeReport.supportsPhotoAppendix && Boolean(effectiveHouseholdId) && (
            <div className="report-photo-options">
              <label className="report-photo-check">
                <input
                  type="checkbox"
                  checked={includePhotos}
                  onChange={(e) => setIncludePhotos(e.target.checked)}
                />
                <span>
                  Kèm phụ lục minh chứng
                </span>
              </label>
              {canExportAudit && activeReport.type === "household-logbook" && includePhotos && (
                <label className="report-photo-check">
                  <input
                    type="checkbox"
                    checked={includeInvoices}
                    onChange={(e) => setIncludeInvoices(e.target.checked)}
                  />
                  <span>
                    Kèm hóa đơn nội bộ
                  </span>
                </label>
              )}
            </div>
          )}

          <ReportA4LivePreview
            reportSpec={activeReport}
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
