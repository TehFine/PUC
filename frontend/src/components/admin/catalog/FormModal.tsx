"use client";

import { useId, type FormEvent, type ReactNode } from "react";
import { FormError, Modal, ModalDismissButton } from "@/components/ui/Modal";
import { formatShortCountdownVi, useLiveCountdownText } from "@/lib/rate-limit-cooldown";

/**
 * Hộp thoại biểu mẫu chuẩn: nội dung là <form>, chân hộp thoại có nút Hủy / Lưu (nút Lưu hiện trạng thái đang lưu).
 * Lỗi máy chủ hiển thị ngay dưới biểu mẫu.
 */
export default function FormModal({
  title,
  onClose,
  onSubmit,
  pending,
  error,
  submitLabel = "Lưu",
  width = 620,
  extraActions,
  children,
}: {
  title: string;
  onClose: () => void;
  onSubmit: () => void;
  pending: boolean;
  error?: string | null;
  submitLabel?: string;
  width?: number | string;
  extraActions?: ReactNode;
  children: ReactNode;
}) {
  const formId = useId();
  const { remainingSeconds } = useLiveCountdownText(error);
  const isCoolingDown = !pending && remainingSeconds > 0;
  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!pending && !isCoolingDown) onSubmit();
  };

  return (
    <Modal
      title={title}
      onClose={pending ? () => undefined : onClose}
      width={width}
      closeOnBackdrop={!pending}
      footer={
        <>
          <ModalDismissButton
            className="btn btn-outline"
            onFallbackClose={onClose}
            disabled={pending}
          >
            Hủy
          </ModalDismissButton>
          {extraActions}
          <button
            type="submit"
            form={formId}
            className="btn btn-primary"
            disabled={pending || isCoolingDown}
            style={isCoolingDown ? { fontVariantNumeric: "tabular-nums" } : undefined}
          >
            {pending
              ? "Đang lưu…"
              : isCoolingDown
                ? `Chờ ${formatShortCountdownVi(remainingSeconds)}`
                : submitLabel}
          </button>
        </>
      }
    >
      <form id={formId} autoComplete="off" data-form-type="other" onSubmit={handleSubmit} noValidate>
        {children}
      </form>
      <FormError message={error} />
    </Modal>
  );
}
