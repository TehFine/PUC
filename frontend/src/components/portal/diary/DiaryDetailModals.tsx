"use client";

import { useState } from "react";
import { TrashIcon } from "@/components/ui/PublicIcon";
import { toast } from "@/components/ui/Toast";
import { invalidatePortal } from "@/hooks/use-portal";
import { api, errorMessage } from "@/lib/api-client";
import { toNumber } from "@/lib/portal-labels";
import type { PortalJournalEntry, PortalSprayRecord } from "@/types/portal";
import { formatDate, formatDateTime, formatDiaryRole } from "@/utils/format";
import { ConfirmButton, InlineError, StoredMediaGallery } from "../shared/controls";
import { describeFieldEvidence, FieldTrustBadge } from "../shared/FieldEvidenceCapture";
import { useSheetClose } from "../ui";
import { DiaryActivityVisual } from "./DiaryActivityVisual";
import {
  canDeleteEntry,
  canDeleteSpray,
  formatDiaryActivityDisplay,
  getSprayPhiStatus,
  SPRAY_ACTIVITY_NAME,
} from "./diary-helpers";

export function JournalDetailModal({
  entry,
  onClose,
  onDeleted,
}: {
  entry: PortalJournalEntry;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const sheetClose = useSheetClose();
  const closeModal = sheetClose ?? onClose;
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const lat = toNumber(entry.latitude);
  const lng = toNumber(entry.longitude);
  const hasRealCoords = lat !== null && lng !== null;
  const allowDelete = canDeleteEntry(entry);
  const trustInfo = describeFieldEvidence({
    trustLevel: entry.trustLevel,
    trustFlags: entry.trustFlags,
    gpsVerified: entry.gpsVerified,
    signboardQrVerified: entry.signboardQrVerified,
    offlineQueued: entry.offlineQueued,
    captureSource: entry.captureSource,
  });

  const handleDelete = async () => {
    setDeleting(true);
    setDeleteError(null);
    try {
      await api.delete(`/portal/journal/${entry.id}`);
      // Xóa nhật ký có thể làm mất bằng chứng khắc phục vi phạm: làm mới cả danh sách vi phạm
      invalidatePortal("journal", "spray", "violations", "overview");
      toast.success("Đã xóa nhật ký canh tác");
      onDeleted();
    } catch (err) {
      setDeleteError(errorMessage(err, "Không xóa được bản ghi nhật ký."));
      setDeleting(false);
    }
  };

  return (
    <div className="pt-diary-detail-body">
      <div className="pt-detail-hero">
        <DiaryActivityVisual activity={entry.activity} variant="detail" />
        <div className="pt-detail-hero-info">
          <h3 className="pt-detail-hero-title">{formatDiaryActivityDisplay(entry.activity)}</h3>
        </div>
      </div>

      <dl className="pt-detail-grid">
        <div className="pt-detail-cell">
          <dt className="pt-detail-cell-label">Thửa đất</dt>
          <dd className="pt-detail-cell-value">Thửa {entry.plotCode}</dd>
        </div>
        <div className="pt-detail-cell">
          <dt className="pt-detail-cell-label">Ngày thực hiện</dt>
          <dd className="pt-detail-cell-value" style={{ fontVariantNumeric: "tabular-nums" }}>
            {formatDate(entry.entryOn)}
          </dd>
        </div>
        <div className="pt-detail-cell">
          <dt className="pt-detail-cell-label">Giờ ghi sổ</dt>
          <dd className="pt-detail-cell-value" style={{ fontVariantNumeric: "tabular-nums" }}>
            {formatDateTime(entry.serverRecordedAt || entry.createdAt)}
          </dd>
        </div>
        <div className="pt-detail-cell">
          <dt className="pt-detail-cell-label">Tiến độ ghi</dt>
          <dd
            className="pt-detail-cell-value"
            style={{
              fontVariantNumeric: "tabular-nums",
              color: (entry.lateDeclarationDays ?? 0) > 0 ? "#9a6712" : "#15803d",
            }}
          >
            {(entry.lateDeclarationDays ?? 0) > 0
              ? `Chậm ${entry.lateDeclarationDays} ngày`
              : "Đúng ngày"}
          </dd>
        </div>
        <div className="pt-detail-cell">
          <dt className="pt-detail-cell-label">Người ghi</dt>
          <dd className="pt-detail-cell-value">{entry.recorder || "Chủ hộ"}</dd>
        </div>
        <div className="pt-detail-cell">
          <dt className="pt-detail-cell-label">Mã nhật ký</dt>
          <dd className="pt-detail-cell-value" style={{ fontVariantNumeric: "tabular-nums" }}>NK-{entry.id}</dd>
        </div>
        {(Boolean(entry.updatedByName) || (entry.editCount ?? 0) > 0) && (
          <>
            <div className="pt-detail-cell">
              <dt className="pt-detail-cell-label">Người chỉnh sửa</dt>
              <dd className="pt-detail-cell-value" style={{ color: "#9a6712", fontWeight: 600 }}>
                {entry.updatedByName?.trim() || "Đã chỉnh sửa"}
              </dd>
            </div>
            {formatDiaryRole(entry.updatedByRole) && (
              <div className="pt-detail-cell">
                <dt className="pt-detail-cell-label">Vai trò</dt>
                <dd className="pt-detail-cell-value">{formatDiaryRole(entry.updatedByRole)}</dd>
              </div>
            )}
            {(entry.editCount ?? 0) > 1 && (
              <div className="pt-detail-cell">
                <dt className="pt-detail-cell-label">Số lần sửa</dt>
                <dd className="pt-detail-cell-value">{entry.editCount} lần</dd>
              </div>
            )}
            {entry.updatedAt && (
              <div className="pt-detail-cell">
                <dt className="pt-detail-cell-label">Giờ chỉnh sửa</dt>
                <dd className="pt-detail-cell-value" style={{ fontVariantNumeric: "tabular-nums" }}>
                  {formatDateTime(entry.updatedAt)}
                </dd>
              </div>
            )}
          </>
        )}
        {entry.lateReason && entry.lateReason !== "Khai báo bổ sung sau thời điểm thực hiện" && (
          <div className="pt-detail-cell">
            <dt className="pt-detail-cell-label">Lý do ghi muộn</dt>
            <dd className="pt-detail-cell-value">{entry.lateReason}</dd>
          </div>
        )}
        {hasRealCoords && (
          <>
            <div className="pt-detail-cell">
              <dt className="pt-detail-cell-label">Tọa độ GPS</dt>
              <dd className="pt-detail-cell-value" style={{ fontVariantNumeric: "tabular-nums" }}>
                {lat.toFixed(5)}, {lng.toFixed(5)}
              </dd>
            </div>
            {(entry.gpsVerified || entry.gpsDistanceM != null) && (
              <div className="pt-detail-cell">
                <dt className="pt-detail-cell-label">Vị trí vườn</dt>
                <dd
                  className="pt-detail-cell-value"
                  style={{ color: entry.gpsVerified ? "#15803d" : "#9a6712" }}
                >
                  {entry.gpsVerified
                    ? "Trong ranh giới thửa"
                    : `Cách ranh giới ${Math.round(Number(entry.gpsDistanceM))} m`}
                </dd>
              </div>
            )}
          </>
        )}
        <div className="pt-detail-cell">
          <dt className="pt-detail-cell-label">Độ tin cậy</dt>
          <dd className="pt-detail-cell-value">
            <FieldTrustBadge
              trustLevel={entry.trustLevel}
              trustFlags={entry.trustFlags}
              gpsVerified={entry.gpsVerified}
              signboardQrVerified={entry.signboardQrVerified}
              offlineQueued={entry.offlineQueued}
              captureSource={entry.captureSource}
              compact
            />
          </dd>
        </div>
        {trustInfo.evidenceNotes.length > 0 && (
          <div className="pt-detail-cell">
            <dt className="pt-detail-cell-label">Đối chiếu</dt>
            <dd className="pt-detail-cell-value is-stacked">
              {trustInfo.evidenceNotes.map((note) => (
                <span key={note}>{note}</span>
              ))}
            </dd>
          </div>
        )}
      </dl>

      <div className="pt-detail-section">
        <div className="pt-detail-section-header">
          <h4 className="pt-detail-section-title">Hình ảnh tại vườn</h4>
        </div>
        {entry.photoUrls?.length || entry.photoUrl ? (
          <StoredMediaGallery
            urls={entry.photoUrls}
            fallbackUrl={entry.photoUrl}
            altPrefix={`Tại vườn ${formatDiaryActivityDisplay(entry.activity)}`}
            caption={`Thửa ${entry.plotCode} - Ngày ${formatDate(entry.entryOn)}`}
          />
        ) : (
          <div className="pt-detail-no-photo">
            <span>Chưa có hình ảnh</span>
          </div>
        )}
      </div>

      <div className="pt-detail-section">
        <h4 className="pt-detail-section-title">Ghi chú công việc</h4>
        <div className="pt-detail-content-box">
          {entry.detail ? (
            <p className="pt-detail-text">{entry.detail}</p>
          ) : (
            <p className="pt-detail-empty">Không có ghi chú</p>
          )}
        </div>
      </div>

      <InlineError message={deleteError} />

      <div className="pt-detail-footer" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        {allowDelete && (
          <ConfirmButton
            label={
              <>
                <TrashIcon size={15} aria-hidden="true" />
                <span>Xóa nhật ký</span>
              </>
            }
            title="Xóa nhật ký"
            question="Xóa bản ghi nhật ký này? Thao tác không thể hoàn tác."
            confirmLabel="Xóa nhật ký"
            className="pt-btn pt-btn-danger pt-btn-block"
            busy={deleting}
            onConfirm={handleDelete}
          />
        )}
        <button type="button" className="pt-btn pt-btn-primary pt-btn-block" onClick={closeModal} disabled={deleting}>
          Đóng
        </button>
      </div>
    </div>
  );
}

export function SprayDetailModal({
  record,
  onClose,
  onDeleted,
}: {
  record: PortalSprayRecord;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const sheetClose = useSheetClose();
  const closeModal = sheetClose ?? onClose;
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const isPass = record.mrlStatus === "pass";
  const isBanned = record.pesticideStatus === "banned";
  const allowDelete = canDeleteSpray(record);
  const sLat = toNumber(record.latitude);
  const sLng = toNumber(record.longitude);
  const hasSprayCoords = sLat !== null && sLng !== null;
  const sprayTrustInfo = describeFieldEvidence({
    trustLevel: record.trustLevel,
    trustFlags: record.trustFlags,
    gpsVerified: record.gpsVerified,
    signboardQrVerified: record.signboardQrVerified,
    offlineQueued: record.offlineQueued,
    captureSource: record.captureSource,
  });

  const { safeDateIso, remainingPhiDays, inIsolation } = getSprayPhiStatus(record);

  const handleDelete = async () => {
    setDeleting(true);
    setDeleteError(null);
    try {
      await api.delete(`/portal/spray/${record.id}`);
      invalidatePortal("spray", "journal", "overview", "violations");
      toast.success("Đã xóa bản ghi phun thuốc");
      onDeleted();
    } catch (err) {
      setDeleteError(errorMessage(err, "Không xóa được bản ghi phun thuốc."));
      setDeleting(false);
    }
  };

  return (
    <div className="pt-diary-detail-body">
      <div className="pt-detail-hero">
        <DiaryActivityVisual activity={SPRAY_ACTIVITY_NAME} variant="detail" />
        <div className="pt-detail-hero-info">
          <h3 className="pt-detail-hero-title">{record.pesticide}</h3>
        </div>
      </div>

      <dl className="pt-detail-grid">
        <div className="pt-detail-cell">
          <dt className="pt-detail-cell-label">Ngày phun</dt>
          <dd className="pt-detail-cell-value" style={{ fontVariantNumeric: "tabular-nums" }}>
            {formatDate(record.sprayedOn)}
          </dd>
        </div>
        <div className="pt-detail-cell">
          <dt className="pt-detail-cell-label">Giờ ghi sổ</dt>
          <dd className="pt-detail-cell-value" style={{ fontVariantNumeric: "tabular-nums" }}>
            {formatDateTime(record.serverRecordedAt || record.createdAt)}
          </dd>
        </div>
        <div className="pt-detail-cell">
          <dt className="pt-detail-cell-label">Tiến độ ghi</dt>
          <dd
            className="pt-detail-cell-value"
            style={{
              fontVariantNumeric: "tabular-nums",
              color: (record.lateDeclarationDays ?? 0) > 0 ? "#9a6712" : "#15803d",
            }}
          >
            {(record.lateDeclarationDays ?? 0) > 0
              ? `Chậm ${record.lateDeclarationDays} ngày`
              : "Đúng ngày"}
          </dd>
        </div>
        <div className="pt-detail-cell">
          <dt className="pt-detail-cell-label">Thửa đất</dt>
          <dd className="pt-detail-cell-value">
            {record.plotCode ? `Thửa ${record.plotCode}` : "Toàn vườn"}
          </dd>
        </div>
        <div className="pt-detail-cell">
          <dt className="pt-detail-cell-label">Liều lượng</dt>
          <dd className="pt-detail-cell-value">{record.dose}</dd>
        </div>
        <div className="pt-detail-cell">
          <dt className="pt-detail-cell-label">Diện tích phun</dt>
          <dd className="pt-detail-cell-value">{record.areaHa} ha</dd>
        </div>
        <div className="pt-detail-cell">
          <dt className="pt-detail-cell-label">Thời gian cách ly</dt>
          <dd className="pt-detail-cell-value">{record.isolationDays} ngày</dd>
        </div>
        <div className="pt-detail-cell">
          <dt className="pt-detail-cell-label">Ngày được thu hái</dt>
          <dd className="pt-detail-cell-value" style={{ fontVariantNumeric: "tabular-nums" }}>
            {safeDateIso ? formatDate(safeDateIso) : formatDate(record.sprayedOn)}
          </dd>
        </div>
        {record.recordedByRole && (
          <div className="pt-detail-cell">
            <dt className="pt-detail-cell-label">Người ghi</dt>
            <dd className="pt-detail-cell-value">{formatDiaryRole(record.recordedByRole) || "Chủ hộ"}</dd>
          </div>
        )}
        {(Boolean(record.updatedByName) || (record.editCount ?? 0) > 0) && (
          <>
            <div className="pt-detail-cell">
              <dt className="pt-detail-cell-label">Người chỉnh sửa</dt>
              <dd className="pt-detail-cell-value" style={{ color: "#9a6712", fontWeight: 600 }}>
                {record.updatedByName?.trim() || "Đã chỉnh sửa"}
              </dd>
            </div>
            {formatDiaryRole(record.updatedByRole) && (
              <div className="pt-detail-cell">
                <dt className="pt-detail-cell-label">Vai trò</dt>
                <dd className="pt-detail-cell-value">{formatDiaryRole(record.updatedByRole)}</dd>
              </div>
            )}
            {(record.editCount ?? 0) > 1 && (
              <div className="pt-detail-cell">
                <dt className="pt-detail-cell-label">Số lần sửa</dt>
                <dd className="pt-detail-cell-value">{record.editCount} lần</dd>
              </div>
            )}
            {record.updatedAt && (
              <div className="pt-detail-cell">
                <dt className="pt-detail-cell-label">Giờ chỉnh sửa</dt>
                <dd className="pt-detail-cell-value" style={{ fontVariantNumeric: "tabular-nums" }}>
                  {formatDateTime(record.updatedAt)}
                </dd>
              </div>
            )}
          </>
        )}
        {record.lateReason && record.lateReason !== "Khai báo bổ sung sau thời điểm thực hiện" && (
          <div className="pt-detail-cell">
            <dt className="pt-detail-cell-label">Lý do ghi muộn</dt>
            <dd className="pt-detail-cell-value">{record.lateReason}</dd>
          </div>
        )}
        {hasSprayCoords && (
          <>
            <div className="pt-detail-cell">
              <dt className="pt-detail-cell-label">Tọa độ GPS</dt>
              <dd className="pt-detail-cell-value" style={{ fontVariantNumeric: "tabular-nums" }}>
                {sLat.toFixed(5)}, {sLng.toFixed(5)}
              </dd>
            </div>
            {(record.gpsVerified || record.gpsDistanceM != null) && (
              <div className="pt-detail-cell">
                <dt className="pt-detail-cell-label">Vị trí vườn</dt>
                <dd
                  className="pt-detail-cell-value"
                  style={{ color: record.gpsVerified ? "#15803d" : "#9a6712" }}
                >
                  {record.gpsVerified
                    ? "Trong ranh giới thửa"
                    : `Cách ranh giới ${Math.round(Number(record.gpsDistanceM))} m`}
                </dd>
              </div>
            )}
          </>
        )}
        <div className="pt-detail-cell">
          <dt className="pt-detail-cell-label">Độ tin cậy</dt>
          <dd className="pt-detail-cell-value">
            <FieldTrustBadge
              trustLevel={record.trustLevel}
              trustFlags={record.trustFlags}
              gpsVerified={record.gpsVerified}
              signboardQrVerified={record.signboardQrVerified}
              offlineQueued={record.offlineQueued}
              captureSource={record.captureSource}
              compact
            />
          </dd>
        </div>
        {sprayTrustInfo.evidenceNotes.length > 0 && (
          <div className="pt-detail-cell">
            <dt className="pt-detail-cell-label">Đối chiếu</dt>
            <dd className="pt-detail-cell-value is-stacked">
              {sprayTrustInfo.evidenceNotes.map((note) => (
                <span key={note}>{note}</span>
              ))}
            </dd>
          </div>
        )}
      </dl>

      <div className="pt-detail-section">
        <h4 className="pt-detail-section-title">Nơi mua, ghi chú</h4>
        <div className="pt-detail-content-box">
          <p className="pt-detail-text">
            {record.source ? `Nơi mua: ${record.source}` : "Chưa ghi nơi mua"}
          </p>
          {record.note && (
            <p className="pt-detail-text" style={{ marginTop: 6 }}>
              Ghi chú: {record.note}
            </p>
          )}
        </div>
      </div>

      {(record.photoUrls?.length || record.photoUrl) && (
        <div className="pt-detail-section">
          <h4 className="pt-detail-section-title">Hình ảnh tại vườn</h4>
          <StoredMediaGallery
            urls={record.photoUrls}
            fallbackUrl={record.photoUrl}
            altPrefix={`Tại vườn phun thuốc ${record.pesticide}`}
          />
        </div>
      )}

      <div className={`pt-detail-compliance-box ${isPass && !isBanned ? "is-safe" : "is-warning"}`}>
        <div className="pt-detail-compliance-title">
          {isBanned
            ? "Cảnh báo thuốc cấm"
            : inIsolation
              ? `Cách ly còn ${remainingPhiDays} ngày`
              : isPass
                ? "Đạt chuẩn an toàn"
                : "Cảnh báo dư lượng"}
        </div>
        <div className="pt-detail-compliance-desc">
          {isBanned
            ? "Thuốc cấm sử dụng, đã báo cán bộ HTX hỗ trợ xử lý."
            : inIsolation && safeDateIso
              ? `Chưa thu hái trên thửa này trước ngày ${formatDate(safeDateIso)}.`
              : `Đảm bảo cách ly tối thiểu ${record.isolationDays} ngày trước thu hoạch.`}
        </div>
      </div>

      <InlineError message={deleteError} />

      <div className="pt-detail-footer" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        {allowDelete && (
          <ConfirmButton
            label={
              <>
                <TrashIcon size={15} aria-hidden="true" />
                <span>Xóa bản ghi</span>
              </>
            }
            title="Xóa nhật ký phun thuốc"
            question="Xóa bản ghi phun thuốc này? Thao tác không thể hoàn tác."
            confirmLabel="Xóa bản ghi"
            className="pt-btn pt-btn-danger pt-btn-block"
            busy={deleting}
            onConfirm={handleDelete}
          />
        )}
        <button type="button" className="pt-btn pt-btn-primary pt-btn-block" onClick={closeModal} disabled={deleting}>
          Đóng
        </button>
      </div>
    </div>
  );
}
