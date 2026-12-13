"use client";

import { useState } from "react";
import { Modal } from "@/components/ui/Modal";
import { toast } from "@/components/ui/Toast";
import { api, errorMessage } from "@/lib/api-client";
import { badgeOf, MRL_STATUS } from "@/components/admin/shared/labels";
import { StoredMediaGallery } from "@/components/portal/shared/controls";
import { describeFieldEvidence, FieldTrustBadge } from "@/components/portal/shared/FieldEvidenceCapture";
import { formatDate, formatDateTime, formatDiaryRole } from "@/utils/format";
import type { SprayRow } from "@/types/journal";

export function SprayDetailModal({
  record,
  canVerify,
  onVerified,
  onClose,
  onExportHousehold,
}: {
  record: SprayRow;
  canVerify?: boolean;
  onVerified?: () => void;
  onClose: () => void;
  onExportHousehold?: () => void;
}) {
  const mrl = badgeOf(MRL_STATUS, record.mrlStatus);
  const hasMedia = Boolean(record.photoUrls?.length || record.photoUrl);
  const [verifying, setVerifying] = useState(false);
  const isVerified = record.verificationStatus === "verified";
  const trustInfo = describeFieldEvidence({
    trustLevel: record.trustLevel,
    trustFlags: record.trustFlags,
    verificationStatus: record.verificationStatus,
    gpsVerified: record.gpsVerified,
    signboardQrVerified: record.signboardQrVerified,
    offlineQueued: record.offlineQueued,
    captureSource: record.captureSource,
  });

  const handleToggleVerify = async () => {
    setVerifying(true);
    try {
      await api.post(`/spray/${record.id}/verify`, { verified: !isVerified });
      if (!isVerified) {
        toast.diaryConfirm("Đã xác nhận bản ghi phun thuốc");
      } else {
        toast.info("Đã chuyển về trạng thái tự khai báo");
      }
      onVerified?.();
    } catch (err) {
      toast.error(errorMessage(err, "Không thể cập nhật trạng thái xác minh nhật ký phun thuốc."));
    } finally {
      setVerifying(false);
    }
  };

  return (
    <Modal
      title={`Nhật ký phun thuốc: ${record.householdName}`}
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
        <div className="admin-diary-section-label">Minh chứng hiện trường</div>
        {hasMedia ? (
          <StoredMediaGallery
            urls={record.photoUrls}
            fallbackUrl={record.photoUrl}
            altPrefix={`Hiện trường phun thuốc ${record.pesticideName}`}
            eager
          />
        ) : (
          <div className="admin-diary-empty-media">
            Chưa đính kèm hình ảnh hoặc video hiện trường.
          </div>
        )}
      </div>

      <div style={{ marginBottom: 14 }}>
        <div className="admin-diary-section-label">Nguồn gốc vật tư và ghi chú</div>
        <div className="admin-diary-note-box">
          <div>{record.source ? `Đại lý cung cấp: ${record.source}` : "Chưa ghi nhận đại lý cung cấp."}</div>
          {record.note && <div style={{ marginTop: 6 }}>Ghi chú: {record.note}</div>}
        </div>
      </div>

      <div className="admin-detail-list-card" style={{ marginBottom: 0 }}>
        <div className="admin-detail-list-row">
          <span className="admin-detail-list-label">Trạng thái kiểm chứng</span>
          <div className={`admin-detail-list-value ${isVerified ? "is-ok" : ""}`}>
            {isVerified ? "HTX đã xác minh" : "Nông hộ tự khai báo"}
          </div>
        </div>
        {isVerified && record.verifiedByName && (
          <div className="admin-detail-list-row">
            <span className="admin-detail-list-label">Người xác minh</span>
            <div className="admin-detail-list-value">{record.verifiedByName}</div>
          </div>
        )}
        {isVerified && record.verifiedAt && (
          <div className="admin-detail-list-row">
            <span className="admin-detail-list-label">Thời điểm xác minh</span>
            <div className="admin-detail-list-value">{formatDateTime(record.verifiedAt)}</div>
          </div>
        )}
        <div className="admin-detail-list-row">
          <span className="admin-detail-list-label">Mức tin cậy thực địa</span>
          <div className="admin-detail-list-value">
            <FieldTrustBadge
              trustLevel={record.trustLevel}
              trustFlags={record.trustFlags}
              verificationStatus={record.verificationStatus}
              gpsVerified={record.gpsVerified}
              signboardQrVerified={record.signboardQrVerified}
              offlineQueued={record.offlineQueued}
              captureSource={record.captureSource}
            />
          </div>
        </div>
        {trustInfo.evidenceNotes.length > 0 && (
          <div className="admin-detail-list-row">
            <span className="admin-detail-list-label">Bằng chứng đối chiếu</span>
            <div className="admin-detail-list-value">{trustInfo.evidenceNotes.join(", ")}</div>
          </div>
        )}
        <div className="admin-detail-list-row">
          <span className="admin-detail-list-label">Ngày phun tại vườn</span>
          <div className="admin-detail-list-value">{formatDate(record.sprayedOn)}</div>
        </div>
        {record.serverRecordedAt && (
          <div className="admin-detail-list-row">
            <span className="admin-detail-list-label">Thời điểm khai báo thực tế</span>
            <div className="admin-detail-list-value">{formatDateTime(record.serverRecordedAt)}</div>
          </div>
        )}
        <div className="admin-detail-list-row">
          <span className="admin-detail-list-label">Độ trễ khai báo</span>
          <div className={`admin-detail-list-value ${(record.lateDeclarationDays ?? 0) > 0 ? "is-warn" : "is-ok"}`}>
            {(record.lateDeclarationDays ?? 0) > 0
              ? `Khai báo chậm ${record.lateDeclarationDays} ngày`
              : "Đúng trong ngày"}
          </div>
        </div>
        <div className="admin-detail-list-row">
          <span className="admin-detail-list-label">Hộ nông dân</span>
          <div className="admin-detail-list-value">{record.householdName}</div>
        </div>
        <div className="admin-detail-list-row">
          <span className="admin-detail-list-label">Mã thửa</span>
          <div className="admin-detail-list-value is-code">{record.plotCode || "Toàn vườn"}</div>
        </div>
        <div className="admin-detail-list-row">
          <span className="admin-detail-list-label">Loại thuốc BVTV</span>
          <div className="admin-detail-list-value">{record.pesticideName}</div>
        </div>
        <div className="admin-detail-list-row">
          <span className="admin-detail-list-label">Liều lượng pha phun</span>
          <div className="admin-detail-list-value">{record.dose}</div>
        </div>
        <div className="admin-detail-list-row">
          <span className="admin-detail-list-label">Diện tích phun</span>
          <div className="admin-detail-list-value">{record.areaHa} ha</div>
        </div>
        <div className="admin-detail-list-row">
          <span className="admin-detail-list-label">Thời gian cách ly</span>
          <div className="admin-detail-list-value is-warn">{record.isolationDays ?? 0} ngày</div>
        </div>
        <div className="admin-detail-list-row">
          <span className="admin-detail-list-label">Trạng thái dư lượng</span>
          <div className="admin-detail-list-value">
            <span className={`badge ${mrl.badge}`}>{mrl.label}</span>
          </div>
        </div>
        {record.recordedByRole && (
          <div className="admin-detail-list-row">
            <span className="admin-detail-list-label">Người ghi ban đầu</span>
            <div className="admin-detail-list-value">{formatDiaryRole(record.recordedByRole) || record.recordedByRole}</div>
          </div>
        )}
        {(Boolean(record.updatedByName) || (record.editCount ?? 0) > 0) && (
          <>
            <div className="admin-detail-list-row">
              <span className="admin-detail-list-label">Người chỉnh sửa</span>
              <div className="admin-detail-list-value is-warn">
                {record.updatedByName?.trim() || "Đã chỉnh sửa"}
              </div>
            </div>
            {formatDiaryRole(record.updatedByRole) && (
              <div className="admin-detail-list-row">
                <span className="admin-detail-list-label">Vai trò người sửa</span>
                <div className="admin-detail-list-value">{formatDiaryRole(record.updatedByRole)}</div>
              </div>
            )}
            {(record.editCount ?? 0) > 1 && (
              <div className="admin-detail-list-row">
                <span className="admin-detail-list-label">Số lần chỉnh sửa</span>
                <div className="admin-detail-list-value">{record.editCount} lần</div>
              </div>
            )}
            {record.updatedAt && (
              <div className="admin-detail-list-row">
                <span className="admin-detail-list-label">Thời điểm chỉnh sửa</span>
                <div className="admin-detail-list-value" style={{ fontVariantNumeric: "tabular-nums" }}>
                  {formatDateTime(record.updatedAt)}
                </div>
              </div>
            )}
          </>
        )}
        {(record.latitude != null || record.longitude != null) && (
          <>
            <div className="admin-detail-list-row">
              <span className="admin-detail-list-label">Tọa độ GPS</span>
              <div className="admin-detail-list-value" style={{ fontVariantNumeric: "tabular-nums" }}>
                {record.latitude?.toFixed(5)}, {record.longitude?.toFixed(5)}
              </div>
            </div>
            {record.gpsAccuracyM != null && (
              <div className="admin-detail-list-row">
                <span className="admin-detail-list-label">Sai số định vị</span>
                <div className="admin-detail-list-value">{Math.round(record.gpsAccuracyM)} m</div>
              </div>
            )}
            {(record.gpsVerified || record.gpsDistanceM != null) && (
              <div className="admin-detail-list-row">
                <span className="admin-detail-list-label">Đối chiếu ranh giới</span>
                <div className={`admin-detail-list-value ${record.gpsVerified ? "is-ok" : "is-warn"}`}>
                  {record.gpsVerified
                    ? "Khớp ranh giới thửa"
                    : `Cách ranh giới ${Math.round(record.gpsDistanceM ?? 0)} m`}
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {(canVerify || onExportHousehold) && (
        <div className="diary-detail-sec-actions">
          {canVerify && (
            <button
              type="button"
              className={`btn ${isVerified ? "btn-outline" : "btn-primary"} account-detail-sec-btn`}
              onClick={() => void handleToggleVerify()}
              disabled={verifying}
            >
              {verifying ? "Đang lưu…" : isVerified ? "Bỏ xác nhận" : "Xác nhận"}
            </button>
          )}
          {onExportHousehold && (
            <button
              type="button"
              className="btn btn-outline account-detail-sec-btn"
              onClick={onExportHousehold}
              disabled={verifying}
            >
              Xuất PDF
            </button>
          )}
        </div>
      )}
    </Modal>
  );
}
