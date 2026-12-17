"use client";

import { useState } from "react";
import { IosLoadingRow } from "@/components/ui/IosSpinner";
import { Skeleton } from "@/components/ui/Skeleton";
import { ConfirmDialog, FormError, Modal } from "@/components/ui/Modal";
import { AcceptIcon, LinkIcon } from "@/components/ui/PublicIcon";
import { toast } from "@/components/ui/Toast";
import { TextAreaField } from "@/components/ui/form/fields";
import { useApi, useMutation } from "@/hooks/use-api";
import { api } from "@/lib/api-client";
import { notifyCountsChanged } from "@/components/admin/shared/counts-events";
import { textOrNull } from "@/components/admin/shared/form-utils";
import { APPROVAL_STATUS, badgeOf, PRIORITY } from "@/components/admin/shared/labels";
import { formatDate } from "@/utils/format";
import { isSafeMediaUrl } from "@/utils/url-safety";
import type { ApprovalDetail, ApprovalRow } from "@/types/approvals";

export function ApprovalDecisionModal({
  approval,
  mode,
  onClose,
  onDone,
}: {
  approval: ApprovalRow;
  mode: "approve" | "reject";
  onClose: () => void;
  onDone: () => void;
}) {
  const [note, setNote] = useState("");
  const [noteError, setNoteError] = useState<string | null>(null);

  const act = useMutation(async () => {
    const cleanNote = textOrNull(note);
    if (mode === "approve") {
      return api.post(`/approvals/${approval.id}/approve`, { note: cleanNote });
    }
    return api.post(`/approvals/${approval.id}/reject`, { note: cleanNote ?? "" });
  });

  const submit = async () => {
    if (mode === "reject" && !note.trim()) {
      setNoteError("Vui lòng nhập lý do từ chối hồ sơ.");
      return;
    }
    setNoteError(null);
    const res = await act.run();
    if (res === undefined) return;
    toast.success(mode === "approve" ? `Đã duyệt hồ sơ ${approval.code}.` : `Đã từ chối hồ sơ ${approval.code}.`);
    notifyCountsChanged();
    onDone();
    onClose();
  };

  return (
    <ConfirmDialog
      width={400}
      title={mode === "approve" ? "Duyệt hồ sơ" : "Từ chối hồ sơ"}
      message={
        <div className="admin-detail-list-card" style={{ marginBottom: 4 }}>
          <div className="admin-detail-list-row">
            <span className="admin-detail-list-label">Mã hồ sơ</span>
            <div className="admin-detail-list-value is-code">{approval.code}</div>
          </div>
          <div className="admin-detail-list-row">
            <span className="admin-detail-list-label">Hộ nộp</span>
            <div className="admin-detail-list-value">{approval.applicantName}</div>
          </div>
          <div className="admin-detail-list-row">
            <span className="admin-detail-list-label">Loại yêu cầu</span>
            <div className="admin-detail-list-value">{approval.requestType}</div>
          </div>
        </div>
      }
      confirmLabel={mode === "approve" ? "Xác nhận duyệt" : "Xác nhận từ chối"}
      danger={mode === "reject"}
      pending={act.pending}
      error={act.error}
      onConfirm={() => void submit()}
      onClose={onClose}
    >
      <TextAreaField
        label={mode === "approve" ? "Ghi chú phản hồi" : "Lý do từ chối"}
        required={mode === "reject"}
        value={note}
        onChange={(val) => {
          setNote(val);
          if (noteError) setNoteError(null);
        }}
        rows={3}
        maxLength={1000}
        placeholder={
          mode === "approve"
            ? "VD: Hồ sơ hợp lệ, đã đối chiếu thực địa."
            : "VD: Thiếu ảnh chụp biên bản cam kết sử dụng thuốc BVTV."
        }
        error={noteError}
      />
    </ConfirmDialog>
  );
}

export default function ApprovalDetailModal({
  approval,
  canUpdate,
  onClose,
  onApprove,
  onReject,
}: {
  approval: ApprovalRow;
  canUpdate: boolean;
  onClose: () => void;
  onApprove: () => void;
  onReject: () => void;
}) {
  const { data: detail, loading, error } = useApi<ApprovalDetail>(`/approvals/${approval.id}`);
  const record: ApprovalDetail = detail ?? approval;
  const st = badgeOf(APPROVAL_STATUS, record.status);
  const pr = badgeOf(PRIORITY, record.priority);
  const attachments = record.attachments ?? [];

  return (
    <Modal
      title="Chi tiết hồ sơ"
      onClose={onClose}
      width={620}
      footer={
        <>
          {canUpdate && record.status === "pending" && (
            <>
              <button type="button" className="btn btn-danger" onClick={onReject}>
                Từ chối
              </button>
              <button type="button" className="btn btn-primary" onClick={onApprove}>
                <AcceptIcon size={15} aria-hidden="true" />
                <span>Duyệt hồ sơ</span>
              </button>
            </>
          )}
          <button type="button" className="btn btn-outline" onClick={onClose}>
            Đóng
          </button>
        </>
      }
    >
      <div className="admin-detail-list-card" style={{ marginBottom: 16 }}>
        <div className="admin-detail-list-row">
          <span className="admin-detail-list-label">Mã hồ sơ</span>
          <div className="admin-detail-list-value is-code">{record.code}</div>
        </div>
        <div className="admin-detail-list-row">
          <span className="admin-detail-list-label">Người nộp</span>
          <div className="admin-detail-list-value">{record.applicantName}</div>
        </div>
        <div className="admin-detail-list-row">
          <span className="admin-detail-list-label">Loại yêu cầu</span>
          <div className="admin-detail-list-value">{record.requestType}</div>
        </div>
        <div className="admin-detail-list-row">
          <span className="admin-detail-list-label">Ngày nộp</span>
          <div className="admin-detail-list-value">{formatDate(record.submittedOn)}</div>
        </div>
        <div className="admin-detail-list-row">
          <span className="admin-detail-list-label">Mã thửa</span>
          <div className="admin-detail-list-value is-code">{record.plotCode || "Chưa gắn thửa"}</div>
        </div>
        <div className="admin-detail-list-row">
          <span className="admin-detail-list-label">Mức ưu tiên</span>
          <div className="admin-detail-list-value">
            <span className={`badge ${pr.badge}`}>{pr.label}</span>
          </div>
        </div>
        <div className="admin-detail-list-row">
          <span className="admin-detail-list-label">Trạng thái</span>
          <div className="admin-detail-list-value">
            <span className={`badge ${st.badge}`}>{st.label}</span>
          </div>
        </div>
      </div>

      <div style={{ marginBottom: 14 }}>
        <div style={{ fontSize: 12, fontWeight: 600, color: "var(--text-secondary)", marginBottom: 4 }}>
          Ghi chú hộ dân
        </div>
        <div
          style={{
            padding: "10px 14px",
            borderRadius: "var(--r-md)",
            background: "var(--bg-input)",
            fontSize: 13.5,
            lineHeight: 1.5,
          }}
        >
          {record.note || "Không có ghi chú."}
        </div>
      </div>

      {record.reviewNote && (
        <div style={{ marginBottom: 14 }}>
          <div style={{ fontSize: 12, fontWeight: 600, color: "var(--text-secondary)", marginBottom: 4 }}>
            Nhận xét xét duyệt
          </div>
          <div
            style={{
              padding: "10px 14px",
              borderRadius: "var(--r-md)",
              background: record.status === "rejected" ? "#fbe0d8" : "#eef8e3",
              fontSize: 13.5,
              lineHeight: 1.5,
            }}
          >
            {record.reviewNote}
          </div>
        </div>
      )}

      <div>
        <div style={{ fontSize: 12, fontWeight: 600, color: "var(--text-secondary)", marginBottom: 6 }}>
          Tệp đính kèm
        </div>
        {loading && (
          <div style={{ padding: "6px 0", display: "grid", gap: 10 }}>
            <IosLoadingRow label="Đang tải danh sách tệp đính kèm…" size={16} />
            <div aria-hidden="true" style={{ display: "grid", gap: 8 }}>
              <Skeleton h={46} r={6} />
              <Skeleton h={46} r={6} />
            </div>
          </div>
        )}
        {error && <FormError message={error} />}
        {!loading && attachments.length === 0 && (
          <div style={{ fontSize: 13, color: "var(--text-muted)" }}>Không có tệp đính kèm</div>
        )}
        {attachments.length > 0 && (
          <div style={{ display: "grid", gap: 10 }}>
            {attachments
              .filter((att) => isSafeMediaUrl(att.url))
              .map((att) => {
                const isImage = att.mimeType?.startsWith("image/") ?? /\.(png|jpe?g|webp|gif)$/i.test(att.url);
                const isVideo = att.mimeType?.startsWith("video/") ?? /\.(mp4|webm)$/i.test(att.url);
                return (
                  <div
                    key={att.id}
                    data-surface="card"
                    style={{
                      padding: 8,
                      borderRadius: "var(--r-md)",
                      border: "none",
                      background: "var(--bg-card, #f8f8f8)",
                      boxShadow: "none",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 12,
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
                      {isImage && (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={att.url}
                          alt={att.originalName || `Tệp #${att.id}`}
                          loading="lazy"
                          decoding="async"
                          style={{ width: 52, height: 52, objectFit: "cover", borderRadius: "var(--r-inset)", flexShrink: 0 }}
                        />
                      )}
                      {isVideo && (
                        <video
                          src={att.url}
                          preload="metadata"
                          playsInline
                          muted
                          style={{ width: 52, height: 52, objectFit: "cover", borderRadius: "var(--r-inset)", flexShrink: 0 }}
                        />
                      )}
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontWeight: 600, fontSize: 13, overflow: "hidden", textOverflow: "ellipsis" }}>
                          {att.originalName || `Tệp đính kèm #${att.id}`}
                        </div>
                        <div style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
                          {att.mimeType || "Tệp"}
                          {att.sizeBytes ? ` - ${Math.round(att.sizeBytes / 1024)} KB` : ""}
                        </div>
                      </div>
                    </div>
                    <a href={att.url} target="_blank" rel="noopener noreferrer" className="btn btn-outline btn-sm">
                      <LinkIcon size={13} aria-hidden="true" />
                      <span>Mở tệp</span>
                    </a>
                  </div>
                );
              })}
          </div>
        )}
      </div>
    </Modal>
  );
}
