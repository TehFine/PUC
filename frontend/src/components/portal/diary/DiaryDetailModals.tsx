"use client";

import { useState } from "react";
import { toast } from "@/components/ui/Toast";
import { invalidatePortal } from "@/hooks/use-portal";
import { api, errorMessage } from "@/lib/api-client";
import { toNumber } from "@/lib/portal-labels";
import type { PortalJournalEntry, PortalSprayRecord } from "@/types/portal";
import { formatDate, formatDateTime, formatDiaryRole } from "@/utils/format";
import { formatMediaSubjectNoun } from "@/components/ui/MediaBottomSheet";
import { ConfirmButton, InlineError, StoredMediaGallery } from "../shared/controls";
import { describeFieldEvidence, FieldTrustBadge } from "../shared/FieldEvidenceCapture";
import { useSheetClose } from "../ui";
import { DiaryActivityVisual } from "./DiaryActivityVisual";
import {
  canDeleteEntry,
  canDeleteSpray,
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
          <h3 className="pt-detail-hero-title">{entry.activity}</h3>
        </div>
      </div>

      <dl className="pt-detail-grid">
        <div className="pt-detail-cell">
          <dt className="pt-detail-cell-label">Thửa canh tác</dt>
          <dd className="pt-detail-cell-value">Thửa {entry.plotCode}</dd>
        </div>
        <div className="pt-detail-cell">
          <dt className="pt-detail-cell-label">Ngày thực hiện tại vườn</dt>
          <dd className="pt-detail-cell-value" style={{ fontVariantNumeric: "tabular-nums" }}>
            {formatDate(entry.entryOn)}
          </dd>
        </div>
        <div className="pt-detail-cell">
          <dt className="pt-detail-cell-label">Thời điểm khai báo thực tế</dt>
          <dd className="pt-detail-cell-value" style={{ fontVariantNumeric: "tabular-nums" }}>
            {formatDateTime(entry.serverRecordedAt || entry.createdAt)}
          </dd>
        </div>
        <div className="pt-detail-cell">
          <dt className="pt-detail-cell-label">Độ trễ khai báo</dt>
          <dd
            className="pt-detail-cell-value"
            style={{
              fontVariantNumeric: "tabular-nums",
              color: (entry.lateDeclarationDays ?? 0) > 0 ? "#9a6712" : "#15803d",
            }}
          >
            {(entry.lateDeclarationDays ?? 0) > 0
              ? `Khai báo chậm ${entry.lateDeclarationDays} ngày`
              : "Khai báo đúng trong ngày"}
          </dd>
        </div>
        <div className="pt-detail-cell">
          <dt className="pt-detail-cell-label">Người ghi ban đầu</dt>
          <dd className="pt-detail-cell-value">{entry.recorder || "Chủ hộ"}</dd>
        </div>
        <div className="pt-detail-cell">
          <dt className="pt-detail-cell-label">Mã ghi nhận</dt>
          <dd className="pt-detail-cell-value" style={{ fontVariantNumeric: "tabular-nums" }}>#NK-{entry.id}</dd>
        </div>
        <div className="pt-detail-cell">
          <dt className="pt-detail-cell-label">Mức tin cậy thực địa</dt>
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
                <dt className="pt-detail-cell-label">Vai trò người sửa</dt>
                <dd className="pt-detail-cell-value">{formatDiaryRole(entry.updatedByRole)}</dd>
              </div>
            )}
            {(entry.editCount ?? 0) > 1 && (
              <div className="pt-detail-cell">
                <dt className="pt-detail-cell-label">Số lần chỉnh sửa</dt>
                <dd className="pt-detail-cell-value">{entry.editCount} lần</dd>
              </div>
            )}
            {entry.updatedAt && (
              <div className="pt-detail-cell">
                <dt className="pt-detail-cell-label">Thời điểm chỉnh sửa</dt>
                <dd className="pt-detail-cell-value" style={{ fontVariantNumeric: "tabular-nums" }}>
                  {formatDateTime(entry.updatedAt)}
                </dd>
              </div>
            )}
          </>
        )}
        {trustInfo.evidenceNotes.length > 0 && (
          <div className="pt-detail-cell">
            <dt className="pt-detail-cell-label">Chi tiết bằng chứng hiện trường</dt>
            <dd className="pt-detail-cell-value" style={{ fontSize: 13, lineHeight: 1.48 }}>
              {trustInfo.evidenceNotes.join(", ")}
            </dd>
          </div>
        )}
        {entry.lateReason && entry.lateReason !== "Khai báo bổ sung sau thời điểm thực hiện" && (
          <div className="pt-detail-cell">
            <dt className="pt-detail-cell-label">Lý do ghi bổ sung</dt>
            <dd className="pt-detail-cell-value">{entry.lateReason}</dd>
          </div>
        )}
        {hasRealCoords && (
          <>
            <div className="pt-detail-cell">
              <dt className="pt-detail-cell-label">Tọa độ GPS thực địa</dt>
              <dd className="pt-detail-cell-value" style={{ fontVariantNumeric: "tabular-nums" }}>
                {lat.toFixed(5)}, {lng.toFixed(5)}
              </dd>
            </div>
            {(entry.gpsVerified || entry.gpsDistanceM != null) && (
              <div className="pt-detail-cell">
                <dt className="pt-detail-cell-label">Đối chiếu ranh giới</dt>
                <dd
                  className="pt-detail-cell-value"
                  style={{ color: entry.gpsVerified ? "#15803d" : "#9a6712" }}
                >
                  {entry.gpsVerified
                    ? "Khớp ranh giới thửa vườn"
                    : `Cách ranh giới ${Math.round(Number(entry.gpsDistanceM))} m`}
                </dd>
              </div>
            )}
          </>
        )}
      </dl>

      <div className="pt-detail-section">
        <div className="pt-detail-section-header">
          <h4 className="pt-detail-section-title">Minh chứng hiện trường vườn</h4>
          {(entry.photoUrls?.length || entry.photoUrl) && (
            <span className="pt-detail-photo-tag">Đã xác thực thực địa</span>
          )}
        </div>
        {entry.photoUrls?.length || entry.photoUrl ? (
          <StoredMediaGallery
            urls={entry.photoUrls}
            fallbackUrl={entry.photoUrl}
            altPrefix={`Hiện trường ${entry.activity}`}
            caption={`Thửa ${entry.plotCode} - Ngày ${formatDate(entry.entryOn)}`}
          />
        ) : (
          <div className="pt-detail-no-photo">
            <span>Bản ghi này không có hình ảnh hoặc video đính kèm trên máy chủ.</span>
          </div>
        )}
      </div>

      <div className="pt-detail-section">
        <h4 className="pt-detail-section-title">Nội dung công việc & vật tư sử dụng</h4>
        <div className="pt-detail-content-box">
          {entry.detail ? (
            <p className="pt-detail-text">{entry.detail}</p>
          ) : (
            <p className="pt-detail-empty">Không có ghi chú thêm cho lần canh tác này.</p>
          )}
        </div>
      </div>

      <InlineError message={deleteError} />

      <div className="pt-detail-footer" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        {allowDelete && (
          <ConfirmButton
            label="Xóa bản ghi trong 24 giờ"
            title="Xóa nhật ký canh tác"
            question="Xác nhận xóa bản ghi nhật ký canh tác này? Thao tác không thể hoàn tác."
            confirmLabel="Xóa nhật ký"
            className="pt-btn pt-btn-danger pt-btn-block"
            busy={deleting}
            onConfirm={handleDelete}
          />
        )}
        <button type="button" className="pt-btn pt-btn-primary pt-btn-block" onClick={closeModal} disabled={deleting}>
          Đóng chi tiết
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
          <dt className="pt-detail-cell-label">Ngày phun tại vườn</dt>
          <dd className="pt-detail-cell-value" style={{ fontVariantNumeric: "tabular-nums" }}>
            {formatDate(record.sprayedOn)}
          </dd>
        </div>
        <div className="pt-detail-cell">
          <dt className="pt-detail-cell-label">Thời điểm khai báo thực tế</dt>
          <dd className="pt-detail-cell-value" style={{ fontVariantNumeric: "tabular-nums" }}>
            {formatDateTime(record.serverRecordedAt || record.createdAt)}
          </dd>
        </div>
        <div className="pt-detail-cell">
          <dt className="pt-detail-cell-label">Độ trễ khai báo</dt>
          <dd
            className="pt-detail-cell-value"
            style={{
              fontVariantNumeric: "tabular-nums",
              color: (record.lateDeclarationDays ?? 0) > 0 ? "#9a6712" : "#15803d",
            }}
          >
            {(record.lateDeclarationDays ?? 0) > 0
              ? `Khai báo chậm ${record.lateDeclarationDays} ngày`
              : "Khai báo đúng trong ngày"}
          </dd>
        </div>
        <div className="pt-detail-cell">
          <dt className="pt-detail-cell-label">Liều lượng sử dụng</dt>
          <dd className="pt-detail-cell-value">{record.dose}</dd>
        </div>
        <div className="pt-detail-cell">
          <dt className="pt-detail-cell-label">Diện tích phun</dt>
          <dd className="pt-detail-cell-value">
            {record.areaHa} ha{record.plotCode ? ` - Thửa ${record.plotCode}` : " - Toàn vườn"}
          </dd>
        </div>
        <div className="pt-detail-cell">
          <dt className="pt-detail-cell-label">Cách ly trước thu hoạch</dt>
          <dd className="pt-detail-cell-value">{record.isolationDays} ngày</dd>
        </div>
        <div className="pt-detail-cell">
          <dt className="pt-detail-cell-label">Được phép thu hái từ</dt>
          <dd className="pt-detail-cell-value" style={{ fontVariantNumeric: "tabular-nums" }}>
            {safeDateIso ? formatDate(safeDateIso) : formatDate(record.sprayedOn)}
          </dd>
        </div>
        <div className="pt-detail-cell">
          <dt className="pt-detail-cell-label">Mức tin cậy thực địa</dt>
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
        {record.recordedByRole && (
          <div className="pt-detail-cell">
            <dt className="pt-detail-cell-label">Người ghi ban đầu</dt>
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
                <dt className="pt-detail-cell-label">Vai trò người sửa</dt>
                <dd className="pt-detail-cell-value">{formatDiaryRole(record.updatedByRole)}</dd>
              </div>
            )}
            {(record.editCount ?? 0) > 1 && (
              <div className="pt-detail-cell">
                <dt className="pt-detail-cell-label">Số lần chỉnh sửa</dt>
                <dd className="pt-detail-cell-value">{record.editCount} lần</dd>
              </div>
            )}
            {record.updatedAt && (
              <div className="pt-detail-cell">
                <dt className="pt-detail-cell-label">Thời điểm chỉnh sửa</dt>
                <dd className="pt-detail-cell-value" style={{ fontVariantNumeric: "tabular-nums" }}>
                  {formatDateTime(record.updatedAt)}
                </dd>
              </div>
            )}
          </>
        )}
        {sprayTrustInfo.evidenceNotes.length > 0 && (
          <div className="pt-detail-cell">
            <dt className="pt-detail-cell-label">Chi tiết bằng chứng hiện trường</dt>
            <dd className="pt-detail-cell-value" style={{ fontSize: 13, lineHeight: 1.48 }}>
              {sprayTrustInfo.evidenceNotes.join(", ")}
            </dd>
          </div>
        )}
        {record.lateReason && record.lateReason !== "Khai báo bổ sung sau thời điểm thực hiện" && (
          <div className="pt-detail-cell">
            <dt className="pt-detail-cell-label">Lý do khai báo bổ sung</dt>
            <dd className="pt-detail-cell-value">{record.lateReason}</dd>
          </div>
        )}
        {hasSprayCoords && (
          <>
            <div className="pt-detail-cell">
              <dt className="pt-detail-cell-label">Tọa độ GPS thực địa</dt>
              <dd className="pt-detail-cell-value" style={{ fontVariantNumeric: "tabular-nums" }}>
                {sLat.toFixed(5)}, {sLng.toFixed(5)}
              </dd>
            </div>
            {(record.gpsVerified || record.gpsDistanceM != null) && (
              <div className="pt-detail-cell">
                <dt className="pt-detail-cell-label">Đối chiếu ranh giới</dt>
                <dd
                  className="pt-detail-cell-value"
                  style={{ color: record.gpsVerified ? "#15803d" : "#9a6712" }}
                >
                  {record.gpsVerified
                    ? "Khớp ranh giới thửa vườn"
                    : `Cách ranh giới ${Math.round(Number(record.gpsDistanceM))} m`}
                </dd>
              </div>
            )}
          </>
        )}
      </dl>

      <div className="pt-detail-section">
        <h4 className="pt-detail-section-title">Nguồn gốc và ghi chú</h4>
        <div className="pt-detail-content-box">
          <p className="pt-detail-text">
            {record.source ? `Đại lý cung cấp: ${record.source}` : "Chưa ghi nhận đại lý cung cấp"}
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
          <h4 className="pt-detail-section-title">Minh chứng hiện trường</h4>
          <StoredMediaGallery
            urls={record.photoUrls}
            fallbackUrl={record.photoUrl}
            altPrefix={`Hiện trường phun thuốc ${record.pesticide}`}
            caption={`${formatMediaSubjectNoun(record.photoUrls, record.photoUrl)} hiện trường phun thuốc ngày ${formatDate(record.sprayedOn)}`}
          />
        </div>
      )}

      <div className={`pt-detail-compliance-box ${isPass && !isBanned ? "is-safe" : "is-warning"}`}>
        <div className="pt-detail-compliance-title">
          {isBanned
            ? "Cảnh báo hoạt chất cấm xuất khẩu"
            : inIsolation
              ? `Đang trong thời gian cách ly, còn ${remainingPhiDays} ngày`
              : isPass
                ? "Đáp ứng tiêu chuẩn an toàn VietGAP & GACC"
                : "Cảnh báo an toàn dư lượng"}
        </div>
        <div className="pt-detail-compliance-desc">
          {isBanned
            ? "Hoạt chất nằm trong danh mục cấm sử dụng. Thông tin đã được chuyển tới cán bộ kỹ thuật HTX để hỗ trợ khoanh vùng xử lý."
            : inIsolation && safeDateIso
              ? `Tuyệt đối chưa thu hái hoặc kích hoạt tem quả trên thửa này trước ngày ${formatDate(safeDateIso)}.`
              : `Đã đảm bảo thời gian cách ly tối thiểu ${record.isolationDays} ngày trước thu hoạch.`}
        </div>
      </div>

      <InlineError message={deleteError} />

      <div className="pt-detail-footer" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        {allowDelete && (
          <ConfirmButton
            label="Xóa bản ghi trong 24 giờ"
            title="Xóa nhật ký phun thuốc"
            question="Xác nhận xóa bản ghi phun thuốc nhập nhầm này? Thao tác không thể hoàn tác."
            confirmLabel="Xóa bản ghi"
            className="pt-btn pt-btn-danger pt-btn-block"
            busy={deleting}
            onConfirm={handleDelete}
          />
        )}
        <button type="button" className="pt-btn pt-btn-primary pt-btn-block" onClick={closeModal} disabled={deleting}>
          Đóng chi tiết
        </button>
      </div>
    </div>
  );
}
