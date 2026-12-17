"use client";

import { useState } from "react";
import { Modal } from "@/components/ui/Modal";
import { ConfirmIcon, UndoIcon } from "@/components/ui/PublicIcon";
import { toast } from "@/components/ui/Toast";
import { api, errorMessage } from "@/lib/api-client";
import { StoredMediaGallery } from "@/components/portal/shared/controls";
import { describeFieldEvidence, FieldTrustBadge } from "@/components/portal/shared/FieldEvidenceCapture";
import { formatDate, formatDateTime, formatDiaryRole } from "@/utils/format";
import type { JournalRow } from "@/types/journal";

export function JournalDetailModal({
  entry,
  canVerify,
  onVerified,
  onClose,
}: {
  entry: JournalRow;
  canVerify?: boolean;
  onVerified?: () => void;
  onClose: () => void;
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
        canVerify ? (
          <button
            type="button"
            className={`btn ${isVerified ? "btn-outline" : "btn-primary"}`}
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
        ) : undefined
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
    </Modal>
  );
}
