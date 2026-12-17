"use client";

import { useState } from "react";
import { Modal } from "@/components/ui/Modal";
import { ConfirmIcon, PdfIcon, UndoIcon } from "@/components/ui/PublicIcon";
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
      title="Nhật ký phun thuốc"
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
            urls={record.photoUrls}
            fallbackUrl={record.photoUrl}
            altPrefix={`Hiện trường phun thuốc ${record.pesticideName}`}
            eager
          />
        ) : (
          <div className="admin-diary-empty-media">
            Chưa có ảnh, video
          </div>
        )}
      </div>

      <div style={{ marginBottom: 14 }}>
        <div className="admin-diary-section-label">Vật tư, ghi chú</div>
        <div className="admin-diary-note-box">
          <div>{record.source ? `Đại lý: ${record.source}` : "Chưa rõ đại lý"}</div>
          {record.note && <div style={{ marginTop: 6 }}>Ghi chú: {record.note}</div>}
        </div>
      </div>

      <dl className="admin-detail-list-card" style={{ marginBottom: 0 }}>
        <div className="admin-detail-list-row">
          <dt className="admin-detail-list-label">Thuốc BVTV</dt>
          <dd className="admin-detail-list-value">{record.pesticideName}</dd>
        </div>
        <div className="admin-detail-list-row">
          <dt className="admin-detail-list-label">Liều lượng</dt>
          <dd className="admin-detail-list-value">{record.dose}</dd>
        </div>
        <div className="admin-detail-list-row">
          <dt className="admin-detail-list-label">Diện tích phun</dt>
          <dd className="admin-detail-list-value">{record.areaHa} ha</dd>
        </div>
        <div className="admin-detail-list-row">
          <dt className="admin-detail-list-label">Ngày cách ly</dt>
          <dd className="admin-detail-list-value is-warn">{record.isolationDays ?? 0} ngày</dd>
        </div>
        <div className="admin-detail-list-row">
          <dt className="admin-detail-list-label">Dư lượng</dt>
          <dd className="admin-detail-list-value">
            <span className={`badge ${mrl.badge}`}>{mrl.label}</span>
          </dd>
        </div>
        <div className="admin-detail-list-row">
          <dt className="admin-detail-list-label">Nông hộ</dt>
          <dd className="admin-detail-list-value">{record.householdName}</dd>
        </div>
        <div className="admin-detail-list-row">
          <dt className="admin-detail-list-label">Mã thửa</dt>
          <dd className="admin-detail-list-value is-code">{record.plotCode || "Toàn vườn"}</dd>
        </div>
        {record.recordedByRole && (
          <div className="admin-detail-list-row">
            <dt className="admin-detail-list-label">Người ghi</dt>
            <dd className="admin-detail-list-value">{formatDiaryRole(record.recordedByRole) || record.recordedByRole}</dd>
          </div>
        )}
        <div className="admin-detail-list-row">
          <dt className="admin-detail-list-label">Ngày phun</dt>
          <dd className="admin-detail-list-value">{formatDate(record.sprayedOn)}</dd>
        </div>
        {record.serverRecordedAt && (
          <div className="admin-detail-list-row">
            <dt className="admin-detail-list-label">Lúc khai báo</dt>
            <dd className="admin-detail-list-value">{formatDateTime(record.serverRecordedAt)}</dd>
          </div>
        )}
        <div className="admin-detail-list-row">
          <dt className="admin-detail-list-label">Độ trễ</dt>
          <dd className={`admin-detail-list-value ${(record.lateDeclarationDays ?? 0) > 0 ? "is-warn" : "is-ok"}`}>
            {(record.lateDeclarationDays ?? 0) > 0
              ? `Chậm ${record.lateDeclarationDays} ngày`
              : "Đúng trong ngày"}
          </dd>
        </div>
        {(Boolean(record.updatedByName) || (record.editCount ?? 0) > 0) && (
          <>
            <div className="admin-detail-list-row">
              <dt className="admin-detail-list-label">Người sửa</dt>
              <dd className="admin-detail-list-value is-warn">
                {record.updatedByName?.trim() || "Đã chỉnh sửa"}
              </dd>
            </div>
            {formatDiaryRole(record.updatedByRole) && (
              <div className="admin-detail-list-row">
                <dt className="admin-detail-list-label">Vai trò sửa</dt>
                <dd className="admin-detail-list-value">{formatDiaryRole(record.updatedByRole)}</dd>
              </div>
            )}
            {(record.editCount ?? 0) > 1 && (
              <div className="admin-detail-list-row">
                <dt className="admin-detail-list-label">Số lần sửa</dt>
                <dd className="admin-detail-list-value">{record.editCount} lần</dd>
              </div>
            )}
            {record.updatedAt && (
              <div className="admin-detail-list-row">
                <dt className="admin-detail-list-label">Lúc chỉnh sửa</dt>
                <dd className="admin-detail-list-value" style={{ fontVariantNumeric: "tabular-nums" }}>
                  {formatDateTime(record.updatedAt)}
                </dd>
              </div>
            )}
          </>
        )}
        {(record.latitude != null || record.longitude != null) && (
          <>
            <div className="admin-detail-list-row">
              <dt className="admin-detail-list-label">Tọa độ GPS</dt>
              <dd className="admin-detail-list-value" style={{ fontVariantNumeric: "tabular-nums" }}>
                {record.latitude?.toFixed(5)}, {record.longitude?.toFixed(5)}
              </dd>
            </div>
            {record.gpsAccuracyM != null && (
              <div className="admin-detail-list-row">
                <dt className="admin-detail-list-label">Sai số GPS</dt>
                <dd className="admin-detail-list-value">{Math.round(record.gpsAccuracyM)} m</dd>
              </div>
            )}
            {(record.gpsVerified || record.gpsDistanceM != null) && (
              <div className="admin-detail-list-row">
                <dt className="admin-detail-list-label">Ranh giới</dt>
                <dd className={`admin-detail-list-value ${record.gpsVerified ? "is-ok" : "is-warn"}`}>
                  {record.gpsVerified
                    ? "Khớp ranh giới"
                    : `Cách ${Math.round(record.gpsDistanceM ?? 0)} m`}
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
        {isVerified && record.verifiedByName && (
          <div className="admin-detail-list-row">
            <dt className="admin-detail-list-label">Người xác minh</dt>
            <dd className="admin-detail-list-value">{record.verifiedByName}</dd>
          </div>
        )}
        {isVerified && record.verifiedAt && (
          <div className="admin-detail-list-row">
            <dt className="admin-detail-list-label">Lúc xác minh</dt>
            <dd className="admin-detail-list-value">{formatDateTime(record.verifiedAt)}</dd>
          </div>
        )}
        <div className="admin-detail-list-row">
          <dt className="admin-detail-list-label">Mức tin cậy</dt>
          <dd className="admin-detail-list-value">
            <FieldTrustBadge
              trustLevel={record.trustLevel}
              trustFlags={record.trustFlags}
              verificationStatus={record.verificationStatus}
              gpsVerified={record.gpsVerified}
              signboardQrVerified={record.signboardQrVerified}
              offlineQueued={record.offlineQueued}
              captureSource={record.captureSource}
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
