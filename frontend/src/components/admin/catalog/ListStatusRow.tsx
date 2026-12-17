"use client";

import { ContextualEmptyBox, type EmptyArtVariant } from "@/components/ui/EmptyStateArt";
import { IosLoadingRow } from "@/components/ui/IosSpinner";
import { RefreshIcon } from "@/components/ui/PublicIcon";
import { Skeleton } from "@/components/ui/Skeleton";
import { LoadingToastBridge } from "@/components/ui/Toast";
import { formatShortCountdownVi, useLiveCountdownText } from "@/lib/rate-limit-cooldown";

/**
 * Một hàng trạng thái trong <tbody>: đang tải (dòng skeleton giữ khung, thông báo nằm ở Toast) / lỗi / không có dữ liệu.
 * Trả về null khi đã có dữ liệu để hiển thị.
 */
export default function ListStatusRow({
  colSpan,
  loading,
  error,
  empty,
  emptyText = "Chưa có dữ liệu.",
  variant,
  onRetry,
}: {
  colSpan: number;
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
      <tr>
        <td colSpan={colSpan} className="empty-state">
          <div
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
        </td>
      </tr>
    );
  }
  if (loading && empty) {
    const widths = ["65%", "80%", "55%", "72%"];
    return (
      <>
        <LoadingToastBridge label="Đang tải dữ liệu…" />
        <tr>
          <td colSpan={colSpan} style={{ padding: "12px 14px 6px", borderBottom: "none" }}>
            <IosLoadingRow label="Đang tải dữ liệu…" size={16} />
          </td>
        </tr>
        {Array.from({ length: 4 }, (_, rowIdx) => (
          <tr key={`sk-${rowIdx}`} aria-hidden="true">
            {Array.from({ length: colSpan }, (__, colIdx) => (
              <td key={colIdx}>
                <Skeleton
                  h={13}
                  w={colIdx === 0 ? 68 : widths[(rowIdx + colIdx) % widths.length]}
                  r={6}
                />
              </td>
            ))}
          </tr>
        ))}
      </>
    );
  }
  if (empty) {
    return (
      <tr>
        <td colSpan={colSpan} className="empty-state">
          <ContextualEmptyBox variant={variant}>{emptyText}</ContextualEmptyBox>
        </td>
      </tr>
    );
  }
  return null;
}
