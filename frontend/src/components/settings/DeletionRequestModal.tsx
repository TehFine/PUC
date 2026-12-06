"use client";

import { useState } from "react";
import { notifyCountsChanged } from "@/components/admin/shared/counts-events";
import { ConfirmDialog } from "@/components/ui/Modal";
import { toast } from "@/components/ui/Toast";
import { TextAreaField } from "@/components/ui/form/fields";
import { useMutation } from "@/hooks/use-api";
import { api } from "@/lib/api-client";
import type { DeletionTargetType } from "@/types/accounts";

export default function DeletionRequestModal({
  targetType,
  targetId,
  targetName,
  targetCode,
  onClose,
  onRequested,
}: {
  targetType: DeletionTargetType;
  targetId: number;
  targetName: string;
  targetCode: string;
  onClose: () => void;
  onRequested: () => void;
}) {
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState<string | null>(null);

  const targetKindLabel = targetType === "account" ? "tài khoản" : "hộ thành viên";

  const submitReq = useMutation(async (cleanReason: string) => {
    return api.post<{
      ok: boolean;
      pendingApproval: boolean;
      message?: string;
    }>("/deletion-requests", {
      targetType,
      targetId,
      reason: cleanReason,
    });
  });

  const handleSubmit = async () => {
    const trimmed = reason.trim();
    if (trimmed.length < 5) {
      setReasonError("Vui lòng nhập rõ lý do đề nghị xóa (tối thiểu 5 ký tự).");
      return;
    }
    setReasonError(null);

    const res = await submitReq.run(trimmed);
    if (!res) return;

    toast.success(res.message || "Đã gửi yêu cầu xóa đến Phó HTX để phê duyệt.");
    notifyCountsChanged();
    onRequested();
    onClose();
  };

  return (
    <ConfirmDialog
      width={400}
      title={`Đề nghị xóa ${targetKindLabel}`}
      message={
        <>
          Gửi yêu cầu xóa <strong>{targetName}</strong> (<code>{targetCode}</code>) đến Phó HTX phê duyệt?
        </>
      }
      confirmLabel="Gửi duyệt xóa"
      danger
      pending={submitReq.pending}
      error={submitReq.error}
      onConfirm={() => void handleSubmit()}
      onClose={onClose}
    >
      <TextAreaField
        label="Lý do đề nghị xóa"
        required
        rows={3}
        maxLength={500}
        value={reason}
        onChange={(val) => {
          setReason(val);
          if (reasonError) setReasonError(null);
        }}
        placeholder="Ghi rõ căn cứ hoặc lý do đề nghị xóa khỏi HTX..."
        error={reasonError}
      />
    </ConfirmDialog>
  );
}

