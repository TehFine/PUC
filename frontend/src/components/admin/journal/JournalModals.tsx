"use client";

import { useEffect, useMemo, useState } from "react";
import { useAuth } from "@/components/auth/AuthProvider";
import { formatVn } from "@/components/admin/catalog/form-utils";
import { ReportA4LivePreview } from "@/components/admin/reports/ReportA4LivePreview";
import { CloseCircleIcon } from "@/components/ui/CloseCircleIcon";
import { Modal, FormError } from "@/components/ui/Modal";
import {
  ChangesIcon,
  ConfirmIcon,
  ExcelIcon,
  PdfIcon,
  Search,
  UndoIcon,
} from "@/components/ui/PublicIcon";
import { toast } from "@/components/ui/Toast";
import { FormGrid, SelectField, TextField, type Option } from "@/components/ui/form/fields";
import { isCoopStaffRole } from "@/constants/roles";
import { api, errorMessage } from "@/lib/api-client";
import { formatShortCountdownVi, useLiveCountdownText } from "@/lib/rate-limit-cooldown";
import { useLiveDataSyncTick } from "@/lib/realtime-notifications";
import { todayIso } from "@/components/admin/shared/form-utils";
import { StoredMediaGallery } from "@/components/portal/shared/controls";
import { describeFieldEvidence, FieldTrustBadge } from "@/components/portal/shared/FieldEvidenceCapture";
import { buildExcelXlsxBlob, triggerBlobDownload } from "@/utils/download";
import { formatDate, formatDateTime, formatDiaryRole } from "@/utils/format";
import {
  openPrintProgressWindow,
  renderPrintableReportAsync,
  type ReportDataPayload,
} from "@/utils/report-pdf";
import type { HouseholdRow } from "@/types/households";
import type { JournalRow } from "@/types/journal";

export function JournalDetailModal({
  entry,
  canVerify,
  onVerified,
  onClose,
  onExportHousehold,
}: {
  entry: JournalRow;
  canVerify?: boolean;
  onVerified?: () => void;
  onClose: () => void;
  onExportHousehold?: () => void;
}) {
  const hasMedia = Boolean(entry.photoUrls?.length || entry.photoUrl);
  const [verifying, setVerifying] = useState(false);
  const isVerified = entry.verificationStatus === "verified";
  const trustInfo = describeFieldEvidence({
    trustLevel: entry.trustLevel,
    trustFlags: entry.trustFlags,
    verificationStatus: entry.verificationStatus,
    gpsVerified: entry.gpsVerified,
    signboardQrVerified: entry.signboardQrVerified,
    offlineQueued: entry.offlineQueued,
    captureSource: entry.captureSource,
  });

  const handleToggleVerify = async () => {
    setVerifying(true);
    try {
      await api.post(`/journal/${entry.id}/verify`, { verified: !isVerified });
      if (!isVerified) {
        toast.diaryConfirm("Đã xác nhận bản ghi nhật ký canh tác");
      } else {
        toast.info("Đã chuyển về trạng thái tự khai báo");
      }
      onVerified?.();
    } catch (err) {
      toast.error(errorMessage(err, "Không thể cập nhật trạng thái xác minh nhật ký."));
    } finally {
      setVerifying(false);
    }
  };

  return (
    <Modal
      title="Nhật ký canh tác"
      onClose={onClose}
      width="clamp(620px, 50vw, 980px)"
      className="admin-diary-drawer"
      footer={
        <button type="button" className="btn btn-primary" onClick={onClose}>
          Đóng
        </button>
      }
    >
      <div className="admin-diary-media-lead">
        <div className="admin-diary-section-label">Minh chứng</div>
        {hasMedia ? (
          <StoredMediaGallery
            urls={entry.photoUrls}
            fallbackUrl={entry.photoUrl}
            altPrefix={`Hiện trường nhật ký ${entry.plotCode}`}
            eager
          />
        ) : entry.hasPhoto ? (
          <div className="admin-diary-empty-media">
            Ảnh lưu tại hồ sơ
          </div>
        ) : (
          <div className="admin-diary-empty-media">
            Chưa có ảnh, video
          </div>
        )}
      </div>

      <div style={{ marginBottom: 14 }}>
        <div className="admin-diary-section-label">Chi tiết công việc</div>
        <div className="admin-diary-note-box">
          {entry.detail || "Không có ghi chú."}
        </div>
      </div>

      <dl className="admin-detail-list-card" style={{ marginBottom: 0 }}>
        <div className="admin-detail-list-row">
          <dt className="admin-detail-list-label">Công việc</dt>
          <dd className="admin-detail-list-value">{entry.activity}</dd>
        </div>
        <div className="admin-detail-list-row">
          <dt className="admin-detail-list-label">Nông hộ</dt>
          <dd className="admin-detail-list-value">{entry.householdName}</dd>
        </div>
        <div className="admin-detail-list-row">
          <dt className="admin-detail-list-label">Mã thửa</dt>
          <dd className="admin-detail-list-value is-code">{entry.plotCode}</dd>
        </div>
        <div className="admin-detail-list-row">
          <dt className="admin-detail-list-label">Người ghi</dt>
          <dd className="admin-detail-list-value">{entry.recorder}</dd>
        </div>
        <div className="admin-detail-list-row">
          <dt className="admin-detail-list-label">Ngày thực hiện</dt>
          <dd className="admin-detail-list-value">{formatDate(entry.entryOn)}</dd>
        </div>
        {entry.serverRecordedAt && (
          <div className="admin-detail-list-row">
            <dt className="admin-detail-list-label">Lúc khai báo</dt>
            <dd className="admin-detail-list-value">{formatDateTime(entry.serverRecordedAt)}</dd>
          </div>
        )}
        <div className="admin-detail-list-row">
          <dt className="admin-detail-list-label">Độ trễ</dt>
          <dd className={`admin-detail-list-value ${(entry.lateDeclarationDays ?? 0) > 0 ? "is-warn" : "is-ok"}`}>
            {(entry.lateDeclarationDays ?? 0) > 0
              ? `Chậm ${entry.lateDeclarationDays} ngày`
              : "Đúng trong ngày"}
          </dd>
        </div>
        {(Boolean(entry.updatedByName) || (entry.editCount ?? 0) > 0) && (
          <>
            <div className="admin-detail-list-row">
              <dt className="admin-detail-list-label">Người sửa</dt>
              <dd className="admin-detail-list-value is-warn">
                {entry.updatedByName?.trim() || "Đã chỉnh sửa"}
              </dd>
            </div>
            {formatDiaryRole(entry.updatedByRole) && (
              <div className="admin-detail-list-row">
                <dt className="admin-detail-list-label">Vai trò sửa</dt>
                <dd className="admin-detail-list-value">{formatDiaryRole(entry.updatedByRole)}</dd>
              </div>
            )}
            {(entry.editCount ?? 0) > 1 && (
              <div className="admin-detail-list-row">
                <dt className="admin-detail-list-label">Số lần sửa</dt>
                <dd className="admin-detail-list-value">{entry.editCount} lần</dd>
              </div>
            )}
            {entry.updatedAt && (
              <div className="admin-detail-list-row">
                <dt className="admin-detail-list-label">Lúc chỉnh sửa</dt>
                <dd className="admin-detail-list-value" style={{ fontVariantNumeric: "tabular-nums" }}>
                  {formatDateTime(entry.updatedAt)}
                </dd>
              </div>
            )}
          </>
        )}
        {(entry.latitude != null || entry.longitude != null) && (
          <>
            <div className="admin-detail-list-row">
              <dt className="admin-detail-list-label">Tọa độ GPS</dt>
              <dd className="admin-detail-list-value" style={{ fontVariantNumeric: "tabular-nums" }}>
                {entry.latitude?.toFixed(5)}, {entry.longitude?.toFixed(5)}
              </dd>
            </div>
            {entry.gpsAccuracyM != null && (
              <div className="admin-detail-list-row">
                <dt className="admin-detail-list-label">Sai số GPS</dt>
                <dd className="admin-detail-list-value">{Math.round(entry.gpsAccuracyM)} m</dd>
              </div>
            )}
            {(entry.gpsVerified || entry.gpsDistanceM != null) && (
              <div className="admin-detail-list-row">
                <dt className="admin-detail-list-label">Ranh giới</dt>
                <dd className={`admin-detail-list-value ${entry.gpsVerified ? "is-ok" : "is-warn"}`}>
                  {entry.gpsVerified
                    ? "Khớp ranh giới"
                    : `Cách ${Math.round(entry.gpsDistanceM ?? 0)} m`}
                </dd>
              </div>
            )}
          </>
        )}
        <div className="admin-detail-list-row">
          <dt className="admin-detail-list-label">Xác minh</dt>
          <dd className={`admin-detail-list-value ${isVerified ? "is-ok" : ""}`}>
            {isVerified ? "Đã xác minh" : "Tự khai báo"}
          </dd>
        </div>
        {isVerified && entry.verifiedByName && (
          <div className="admin-detail-list-row">
            <dt className="admin-detail-list-label">Người xác minh</dt>
            <dd className="admin-detail-list-value">{entry.verifiedByName}</dd>
          </div>
        )}
        {isVerified && entry.verifiedAt && (
          <div className="admin-detail-list-row">
            <dt className="admin-detail-list-label">Lúc xác minh</dt>
            <dd className="admin-detail-list-value">{formatDateTime(entry.verifiedAt)}</dd>
          </div>
        )}
        <div className="admin-detail-list-row">
          <dt className="admin-detail-list-label">Mức tin cậy</dt>
          <dd className="admin-detail-list-value">
            <FieldTrustBadge
              trustLevel={entry.trustLevel}
              trustFlags={entry.trustFlags}
              verificationStatus={entry.verificationStatus}
              gpsVerified={entry.gpsVerified}
              signboardQrVerified={entry.signboardQrVerified}
              offlineQueued={entry.offlineQueued}
              captureSource={entry.captureSource}
            />
          </dd>
        </div>
        {trustInfo.evidenceNotes.length > 0 && (
          <div className="admin-detail-list-row">
            <dt className="admin-detail-list-label">Đối chiếu</dt>
            <dd className="admin-detail-list-value is-stacked">
              {trustInfo.evidenceNotes.map((note) => (
                <span key={note}>{note}</span>
              ))}
            </dd>
          </div>
        )}
      </dl>

      {(canVerify || onExportHousehold) && (
        <div className="diary-detail-sec-actions">
          {canVerify && (
            <button
              type="button"
              className={`btn ${isVerified ? "btn-outline" : "btn-primary"} account-detail-sec-btn`}
              onClick={() => void handleToggleVerify()}
              disabled={verifying}
            >
              {isVerified ? (
                <UndoIcon size={15} aria-hidden="true" />
              ) : (
                <ConfirmIcon size={17} aria-hidden="true" />
              )}
              <span>{verifying ? "Đang lưu…" : isVerified ? "Bỏ xác nhận" : "Xác nhận"}</span>
            </button>
          )}
          {onExportHousehold && (
            <button
              type="button"
              className="btn btn-outline account-detail-sec-btn"
              onClick={onExportHousehold}
              disabled={verifying}
            >
              <PdfIcon size={15} aria-hidden="true" />
              <span>Xuất PDF</span>
            </button>
          )}
        </div>
      )}
    </Modal>
  );
}

function normalizePersonKey(raw: string): string {
  return raw
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function cleanVillageLabel(raw: string | null | undefined): string {
  return String(raw || "")
    .replace(/\s*[–—]\s*/g, ", ")
    .trim();
}

export function HouseholdLogbookExportModal({
  householdOptions,
  households,
  initialHouseholdId = "",
  onClose,
}: {
  householdOptions: Option[];
  households?: HouseholdRow[];
  initialHouseholdId?: string;
  onClose: () => void;
}) {
  const { session } = useAuth();
  const canExportAudit = isCoopStaffRole(session?.user.role);
  const liveSyncTick = useLiveDataSyncTick(true);
  const [householdId, setHouseholdId] = useState(
    initialHouseholdId || (householdOptions.length === 1 ? householdOptions[0].value : ""),
  );
  const [hhQuery, setHhQuery] = useState("");
  const [timeScope, setTimeScope] = useState<"all" | "range">("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState(todayIso());
  const [includePhotos, setIncludePhotos] = useState(true);
  const [includeInvoices, setIncludeInvoices] = useState(false);
  const [busyMode, setBusyMode] = useState<"PDF" | "EXCEL" | null>(null);
  const [photoProgress, setPhotoProgress] = useState<{ done: number; total: number } | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewData, setPreviewData] = useState<ReportDataPayload | null>(null);
  const [error, setError] = useState<string | null>(null);

  const sortedExportOptions = useMemo<Option[]>(() => {
    if (!households || households.length === 0) {
      return householdOptions;
    }
    const qNorm = normalizePersonKey(hhQuery);
    const list = [...households]
      .sort((a, b) => {
        const aCnt = a.diaryCount ?? 0;
        const bCnt = b.diaryCount ?? 0;
        if ((aCnt > 0) !== (bCnt > 0)) return bCnt > 0 ? 1 : -1;
        if (bCnt !== aCnt) return bCnt - aCnt;
        return a.id - b.id;
      })
      .filter((h) => {
        if (!qNorm) return true;
        if (String(h.id) === householdId) return true;
        const hay = normalizePersonKey(
          `${h.name} ${h.code} ${h.plotCodesSummary ?? ""} ${h.villageName ?? ""} ${h.phone ?? ""}`,
        );
        return hay.includes(qNorm);
      });

    return list.map((h) => {
      const cnt = h.diaryCount ?? 0;
      const plotText = h.plotCodesSummary ? `, Thửa ${h.plotCodesSummary}` : "";
      const villageText = h.villageName ? `, ${cleanVillageLabel(h.villageName)}` : "";
      const countText = cnt > 0 ? `${cnt} bản ghi` : "0 bản ghi";
      return {
        value: String(h.id),
        label: `${h.name}${plotText}, ${countText} - ${h.code}${villageText}`,
      };
    });
  }, [householdOptions, households, hhQuery, householdId]);

  const selectedHousehold = useMemo(
    () => households?.find((h) => String(h.id) === householdId) ?? null,
    [households, householdId],
  );

  const sameNameAlternativeWithLogs = useMemo(() => {
    if (!selectedHousehold || !households || (selectedHousehold.diaryCount ?? 0) > 0) {
      return null;
    }
    const targetName = normalizePersonKey(selectedHousehold.name);
    return (
      households.find(
        (h) =>
          h.id !== selectedHousehold.id &&
          normalizePersonKey(h.name) === targetName &&
          (h.diaryCount ?? 0) > 0,
      ) ?? null
    );
  }, [households, selectedHousehold]);

  const effectiveFrom = timeScope === "range" ? from : "";
  const effectiveTo = timeScope === "range" ? to : "";
  const dateRangeError =
    effectiveFrom && effectiveTo && effectiveFrom > effectiveTo
      ? "Ngày bắt đầu không được lớn hơn ngày kết thúc."
      : null;

  const logbookDocSpec = useMemo(
    () => ({
      title: "Sổ nhật ký hộ dân",
      docTitle: "Sổ nhật ký canh tác điện tử nông hộ theo VietGAP và GACC",
      desc: "Tổng hợp sổ nhật ký theo hộ kèm phụ lục ảnh thực địa chuẩn khổ A4 dọc.",
    }),
    [],
  );

  const previewKey = !dateRangeError ? `${householdId}|${effectiveFrom}|${effectiveTo}` : null;
  const [trackedPreviewKey, setTrackedPreviewKey] = useState<string | null>(previewKey);
  if (trackedPreviewKey !== previewKey) {
    setTrackedPreviewKey(previewKey);
    setPreviewData(null);
    setPreviewLoading(Boolean(previewKey));
  }

  useEffect(() => {
    if (dateRangeError) return;
    let active = true;
    const params = new URLSearchParams();
    params.set("format", "json");
    params.set("preview", "1");
    if (effectiveFrom) params.set("from", effectiveFrom);
    if (effectiveTo) params.set("to", effectiveTo);
    if (householdId) params.set("householdId", householdId);

    const debounceTimer = window.setTimeout(() => {
      api
        .get<ReportDataPayload>(`/reports/household-logbook?${params.toString()}`)
        .then((res) => {
          if (active) setPreviewData(res);
        })
        .catch(() => {
          if (active) setPreviewData((prev) => prev ?? null);
        })
        .finally(() => {
          if (active) setPreviewLoading(false);
        });
    }, 150);

    return () => {
      active = false;
      window.clearTimeout(debounceTimer);
    };
  }, [householdId, effectiveFrom, effectiveTo, dateRangeError, liveSyncTick]);

  const previewMeta = useMemo(
    () => ({
      from: effectiveFrom,
      to: effectiveTo,
      villageName: previewData?.householdMeta?.villageName || "Tất cả thôn tổ",
    }),
    [effectiveFrom, effectiveTo, previewData?.householdMeta?.villageName],
  );

  const handleExport = async (mode: "PDF" | "EXCEL") => {
    if (effectiveFrom && effectiveTo && effectiveFrom > effectiveTo) {
      setError("Ngày bắt đầu không được lớn hơn ngày kết thúc.");
      return;
    }
    setError(null);
    setPhotoProgress(null);
    setBusyMode(mode);

    const popupWin = mode === "PDF" ? openPrintProgressWindow(logbookDocSpec.docTitle) : null;

    try {
      const params = new URLSearchParams();
      params.set("format", "json");
      params.set("export", "1");
      if (canExportAudit) {
        params.set("audit", "1");
      }
      if (effectiveFrom) params.set("from", effectiveFrom);
      if (effectiveTo) params.set("to", effectiveTo);
      if (householdId) params.set("householdId", householdId);

      const wantPhotos = mode === "PDF" && Boolean(householdId) && includePhotos;
      if (wantPhotos) {
        params.set("includePhotos", "1");
        if (canExportAudit && includeInvoices) {
          params.set("includeInvoices", "1");
        }
      }

      const exportUrl = `/reports/household-logbook?${params.toString()}`;
      const fetchExportPayload = () => api.get<ReportDataPayload>(exportUrl);
      const data = await fetchExportPayload();

      if (mode === "PDF") {
        const totalPhotos = data.evidencePhotos?.length ?? 0;
        if (totalPhotos > 0) {
          setPhotoProgress({ done: 0, total: totalPhotos });
        }
        await renderPrintableReportAsync(
          popupWin,
          logbookDocSpec,
          data,
          {
            from: effectiveFrom,
            to: effectiveTo,
            villageName: data.householdMeta?.villageName || "Tất cả thôn tổ",
          },
          (done, total) => setPhotoProgress({ done, total }),
          fetchExportPayload,
        );
        toast.success(`Đã mở bản in sổ nhật ký khổ A4 với ${formatVn(data.total, 0)} bản ghi`);
        onClose();
      } else {
        const hhSuffix = data.householdMeta ? `-${data.householdMeta.code.toLowerCase()}` : "";
        const dateSuffix = effectiveTo || todayIso();
        const blob = buildExcelXlsxBlob(data.headers, data.rows, "Sổ nhật ký hộ dân");
        triggerBlobDownload(blob, `so-nhat-ky${hhSuffix}-${dateSuffix}.xlsx`);
        toast.success(`Đã xuất Excel sổ nhật ký với ${formatVn(data.total, 0)} bản ghi`);
        onClose();
      }
    } catch (err) {
      if (popupWin && !popupWin.closed) popupWin.close();
      const msg = errorMessage(err, "Không xuất được sổ nhật ký canh tác.");
      setError(msg);
      toast.error(msg);
    } finally {
      setBusyMode(null);
      setPhotoProgress(null);
    }
  };

  const { remainingSeconds: cooldownSeconds } = useLiveCountdownText(error);
  const isCoolingDown = busyMode === null && cooldownSeconds > 0;

  const pdfBtnLabel =
    busyMode === "PDF"
      ? photoProgress && photoProgress.total > 0
        ? `Đang nạp ảnh ${photoProgress.done}/${photoProgress.total}…`
        : "Đang tạo PDF…"
      : isCoolingDown
        ? `Chờ ${formatShortCountdownVi(cooldownSeconds)}`
        : "Xuất PDF";

  return (
    <Modal
      title="Xuất sổ nhật ký"
      onClose={busyMode ? () => undefined : onClose}
      width={740}
      footer={
        <>
          <button type="button" className="btn btn-outline" onClick={onClose} disabled={busyMode !== null}>
            Hủy
          </button>
          <button
            type="button"
            className="btn btn-outline"
            onClick={() => void handleExport("EXCEL")}
            disabled={busyMode !== null || isCoolingDown}
            style={isCoolingDown ? { fontVariantNumeric: "tabular-nums" } : undefined}
          >
            <ExcelIcon size={15} aria-hidden="true" />
            <span>
              {busyMode === "EXCEL"
                ? "Đang xuất..."
                : isCoolingDown
                  ? `Chờ ${formatShortCountdownVi(cooldownSeconds)}`
                  : "Xuất Excel"}
            </span>
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => void handleExport("PDF")}
            disabled={busyMode !== null || isCoolingDown}
            style={isCoolingDown ? { fontVariantNumeric: "tabular-nums" } : undefined}
          >
            <PdfIcon size={15} aria-hidden="true" />
            <span>{pdfBtnLabel}</span>
          </button>
        </>
      }
    >
      {(households?.length ?? householdOptions.length) > 5 && (
        <div className="form-group">
          <label htmlFor="logbook-export-hh-search">Tìm hộ, mã thửa</label>
          <div className="puc-sfb-box">
            <Search className="puc-sfb-icon" aria-hidden="true" />
            <input
              id="logbook-export-hh-search"
              type="search"
              className={`puc-sfb-input ${hhQuery ? "has-value" : ""}`.trim()}
              value={hhQuery}
              onChange={(e) => {
                const val = e.target.value;
                setHhQuery(val);
                const qNorm = normalizePersonKey(val);
                if (qNorm && households) {
                  const matches = households.filter((h) =>
                    normalizePersonKey(
                      `${h.name} ${h.code} ${h.plotCodesSummary ?? ""} ${h.villageName ?? ""}`,
                    ).includes(qNorm),
                  );
                  const withLogs = matches.filter((h) => (h.diaryCount ?? 0) > 0);
                  if (withLogs.length === 1) {
                    setHouseholdId(String(withLogs[0].id));
                  } else if (matches.length === 1) {
                    setHouseholdId(String(matches[0].id));
                  }
                }
              }}
              placeholder="Tên hộ, mã thửa, mã hộ…"
              autoComplete="off"
              spellCheck={false}
              disabled={busyMode !== null}
            />
            {hhQuery && busyMode === null ? (
              <button
                type="button"
                className="puc-sfb-clear"
                onClick={() => setHhQuery("")}
                aria-label="Xóa từ khóa tìm kiếm"
                title="Xóa từ khóa"
              >
                <CloseCircleIcon size={21} />
              </button>
            ) : null}
          </div>
        </div>
      )}

      <SelectField
        label="Chọn nông hộ"
        value={householdId}
        onChange={setHouseholdId}
        placeholder="Tất cả nông hộ"
        options={sortedExportOptions}
      />

      {selectedHousehold && sameNameAlternativeWithLogs && (
        <div
          style={{
            marginTop: -4,
            marginBottom: 12,
            padding: "9px 12px",
            border: "none",
            outline: "none",
            borderRadius: "var(--r-md)",
            background: "#fdf8ee",
            boxShadow: "none",
            color: "#9a6712",
            fontSize: 12.5,
            lineHeight: 1.48,
            fontVariantNumeric: "tabular-nums",
          }}
        >
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
            <span>
              Hộ đang chọn chưa có nhật ký. Hộ trùng tên{" "}
              <strong>
                {sameNameAlternativeWithLogs.plotCodesSummary
                  ? `Thửa ${sameNameAlternativeWithLogs.plotCodesSummary}`
                  : sameNameAlternativeWithLogs.code}
              </strong>{" "}
              có <strong>{sameNameAlternativeWithLogs.diaryCount} bản ghi</strong>.
            </span>
            <button
              type="button"
              className="btn btn-primary"
              style={{ height: 30, padding: "0 10px", fontSize: 12 }}
              onClick={() => setHouseholdId(String(sameNameAlternativeWithLogs.id))}
            >
              <ChangesIcon size={14} aria-hidden="true" />
              <span>Đổi sang hộ này</span>
            </button>
          </div>
        </div>
      )}

      <div className="form-group">
        <label>Phạm vi thời gian</label>
        <div className="format-btns">
          <button
            type="button"
            className={`fmt-btn ${timeScope === "all" ? "active" : ""}`}
            onClick={() => setTimeScope("all")}
            disabled={busyMode !== null}
          >
            Toàn thời gian
          </button>
          <button
            type="button"
            className={`fmt-btn ${timeScope === "range" ? "active" : ""}`}
            onClick={() => {
              setTimeScope("range");
              if (!to) setTo(todayIso());
            }}
            disabled={busyMode !== null}
          >
            Chọn ngày
          </button>
        </div>
      </div>

      {timeScope === "range" && (
        <FormGrid>
          <TextField
            label="Từ ngày"
            type="date"
            max={to || todayIso()}
            value={from}
            onChange={setFrom}
            disabled={busyMode !== null}
          />
          <TextField
            label="Đến ngày"
            type="date"
            max={todayIso()}
            value={to}
            onChange={setTo}
            disabled={busyMode !== null}
          />
        </FormGrid>
      )}

      {Boolean(householdId) && (
        <div className="report-photo-options" style={{ marginTop: 4 }}>
          <label className="report-photo-check">
            <input
              type="checkbox"
              checked={includePhotos}
              onChange={(e) => setIncludePhotos(e.target.checked)}
              disabled={busyMode !== null}
            />
            <span>
              Kèm phụ lục minh chứng
            </span>
          </label>
          {canExportAudit && includePhotos && (
            <label className="report-photo-check">
              <input
                type="checkbox"
                checked={includeInvoices}
                onChange={(e) => setIncludeInvoices(e.target.checked)}
                disabled={busyMode !== null}
              />
              <span>
                Kèm hóa đơn nội bộ
              </span>
            </label>
          )}
        </div>
      )}

      <ReportA4LivePreview
        reportSpec={logbookDocSpec}
        previewData={previewData}
        loading={previewLoading}
        meta={previewMeta}
        defaultView="a4"
      />

      <FormError message={dateRangeError ?? error} />
    </Modal>
  );
}
