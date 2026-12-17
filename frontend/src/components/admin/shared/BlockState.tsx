"use client";

import { ContextualEmptyBox, type EmptyArtVariant } from "@/components/ui/EmptyStateArt";
import { RefreshIcon } from "@/components/ui/PublicIcon";
import { SkeletonCards } from "@/components/ui/Skeleton";
import { formatShortCountdownVi, useLiveCountdownText } from "@/lib/rate-limit-cooldown";

/** Hộp trạng thái cho vùng không phải bảng (lưới thẻ, danh sách): đang tải (Apple spinner + skeleton) / lỗi / trống. */
export default function BlockState({
  loading,
  error,
  empty,
  emptyText = "Chưa có dữ liệu",
  variant,
  onRetry,
}: {
  loading: boolean;
  error: string | null;
  empty: boolean;
  emptyText?: string;
  variant?: EmptyArtVariant;
  onRetry?: () => void;
}) {
  const { displayMessage, remainingSeconds } = useLiveCountdownText(error);
  if (displayMessage) {
    const isCoolingDown = remainingSeconds > 0;
    return (
      <div
        className="card empty-state"
        role="alert"
        style={{
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          gap: 10,
          color: "#b73c20",
          fontVariantNumeric: "tabular-nums",
        }}
      >
        <div>{displayMessage}</div>
        {onRetry && (
          <button
            type="button"
            className="btn btn-outline btn-sm"
            onClick={onRetry}
            disabled={isCoolingDown}
            style={{ fontVariantNumeric: "tabular-nums" }}
          >
            <RefreshIcon size={14} aria-hidden="true" />
            <span>{isCoolingDown ? `Thử lại sau ${formatShortCountdownVi(remainingSeconds)}` : "Thử lại"}</span>
          </button>
        )}
      </div>
    );
  }
  if (loading && empty) {
    return <SkeletonCards count={3} label="Đang tải dữ liệu…" />;
  }
  if (empty) {
    return (
      <div className="empty-state">
        <ContextualEmptyBox variant={variant}>{emptyText}</ContextualEmptyBox>
      </div>
    );
  }
  return null;
}
