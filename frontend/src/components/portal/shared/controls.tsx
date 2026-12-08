"use client";

import { useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import { ConfirmDialog } from "@/components/ui/Modal";
import { AppleSpinner } from "@/components/ui/Skeleton";
import {
  formatShortCountdownVi,
  useActiveWriteCooldownSeconds,
  useLiveCountdownText,
} from "@/lib/rate-limit-cooldown";
import { isSafeMediaUrl } from "@/utils/url-safety";

export { isSafeMediaUrl };
export { ProgressiveListFooter, useProgressiveCount } from "./progressive-list";
export {
  compressImageLowRamSequential,
  MultiPhotoField,
  useMultiPhotoPicker,
  type MultiMediaItem,
  type MultiPhotoPicker,
  type UseMultiPhotoPickerOptions,
} from "./multi-media-picker";
export { isVideoMediaUrl, StoredMediaGallery } from "./stored-media-gallery";

/* ──────────────────────────── Nút có trạng thái đang xử lý & thông báo nội tuyến ──────────────────────────── */

/** Nút bấm tự khóa và hiện vòng xoay khi `busy`, đồng thời hiển thị giây đếm ngược khi đang trong thời gian chờ chống bấm liên tục. */
export function BusyButton({
  busy = false,
  busyLabel,
  cooldownSeconds,
  children,
  className = "pt-btn pt-btn-primary",
  disabled,
  style,
  type = "button",
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  busy?: boolean;
  busyLabel?: ReactNode;
  cooldownSeconds?: number;
}) {
  const activeWriteCooldown = useActiveWriteCooldownSeconds();
  const effectiveCooldown = Math.max(cooldownSeconds ?? 0, activeWriteCooldown);
  const isCoolingDown = !busy && effectiveCooldown > 0;

  return (
    <button
      {...rest}
      type={type}
      className={className}
      disabled={busy || isCoolingDown || disabled}
      aria-busy={busy || undefined}
      style={isCoolingDown ? { fontVariantNumeric: "tabular-nums", ...style } : style}
    >
      {busy && <AppleSpinner size={15} />}
      {busy && busyLabel
        ? busyLabel
        : isCoolingDown
          ? `Chờ ${formatShortCountdownVi(effectiveCooldown)}`
          : children}
    </button>
  );
}

/** Lỗi nội tuyến dưới form (dùng class sẵn có của cổng hộ dân, tự đếm ngược giây khi là thông báo giới hạn thao tác). */
export function InlineError({ message }: { message: string | null | undefined }) {
  const { displayMessage } = useLiveCountdownText(message);
  if (!displayMessage) return null;
  return (
    <p className="pt-form-error" role="alert" style={{ fontVariantNumeric: "tabular-nums" }}>
      {displayMessage}
    </p>
  );
}

function formatShortVnDate(isoDate: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate);
  if (!m) return isoDate;
  return `${m[3]}/${m[2]}/${m[1]}`;
}

/**
 * Thẻ đối chiếu trực tiếp khi người dùng chọn khai báo lùi về ngày trước đó:
 * hiển thị đồng thời Ngày thực hiện muốn khai báo, Ngày khai báo thực tế (hôm nay) và Số ngày khai báo chậm.
 */
export function LateDeclarationNotice({
  selectedDate,
  todayDate,
  delayDays,
}: {
  selectedDate: string;
  todayDate: string;
  delayDays: number;
}) {
  if (delayDays <= 0) return null;

  return (
    <div className="pt-late-decl-box" role="status">
      <div className="pt-late-decl-grid">
        <div className="pt-late-decl-cell">
          <span>Ngày thực hiện muốn khai báo</span>
          <strong>{formatShortVnDate(selectedDate)}</strong>
        </div>
        <div className="pt-late-decl-cell">
          <span>Thời điểm khai báo thực tế</span>
          <strong>{formatShortVnDate(todayDate)} (hôm nay)</strong>
        </div>
        <div className="pt-late-decl-cell is-highlight">
          <span>Độ trễ khai báo</span>
          <strong>Chậm {delayDays} ngày</strong>
        </div>
      </div>
    </div>
  );
}

/**
 * Nút thao tác xóa / hủy mở hộp thoại xác nhận cân đối trước khi thực thi `onConfirm`.
 */
export function ConfirmButton({
  label,
  title = "Xác nhận xóa",
  question,
  confirmLabel = "Xóa",
  cancelLabel = "Hủy",
  busy = false,
  onConfirm,
  className = "pt-btn pt-btn-danger",
  disabled,
}: {
  label: ReactNode;
  title?: string;
  question: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  busy?: boolean;
  onConfirm: () => void | Promise<void>;
  className?: string;
  disabled?: boolean;
}) {
  const [asking, setAsking] = useState(false);

  const handleConfirm = async () => {
    try {
      await onConfirm();
      setAsking(false);
    } catch {
      // Giữ hộp thoại hoặc hiển thị lỗi từ component cha
    }
  };

  return (
    <>
      <button type="button" className={className} onClick={() => setAsking(true)} disabled={disabled || busy}>
        {label}
      </button>
      {asking && (
        <ConfirmDialog
          title={title}
          message={question}
          confirmLabel={confirmLabel}
          cancelLabel={cancelLabel}
          danger
          pending={busy}
          onConfirm={() => void handleConfirm()}
          onClose={() => {
            if (!busy) setAsking(false);
          }}
        />
      )}
    </>
  );
}
