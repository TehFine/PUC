"use client";

import { useCallback, useEffect, useRef, useState, type RefObject } from "react";

/**
 * Hook dựng dần (windowed progressive rendering) cho danh sách dài (thuốc BVTV, phân bón, sâu bệnh, nhật ký):
 * - Lần đầu mở tab hoặc đổi bộ lọc chỉ gắn `initialBatch` (16) thẻ vào DOM (< 12ms trên máy cũ).
 * - Khi người dùng cuộn gần cuối (`rootMargin: "320px"`), tự động nối thêm `step` (16) thẻ mượt mà.
 * - Toàn bộ tìm kiếm và đếm số lượng vẫn chạy trên 100% tập dữ liệu trong bộ nhớ.
 */
export function useProgressiveCount(
  totalCount: number,
  initialBatch = 16,
  step = 16,
  resetKey = "",
) {
  const [windowState, setWindowState] = useState<{ key: string; count: number }>(() => ({
    key: resetKey,
    count: initialBatch,
  }));

  const rawCount = windowState.key === resetKey ? windowState.count : initialBatch;
  const visibleCount = Math.min(totalCount, rawCount);
  const hasMore = visibleCount < totalCount;
  const remainingCount = Math.max(0, totalCount - visibleCount);
  const sentinelRef = useRef<HTMLDivElement | null>(null);

  const showMore = useCallback(() => {
    setWindowState((prev) => {
      const base = prev.key === resetKey ? prev.count : initialBatch;
      const next = Math.min(totalCount, base + step);
      if (prev.key === resetKey && prev.count === next) return prev;
      return { key: resetKey, count: next };
    });
  }, [initialBatch, resetKey, step, totalCount]);

  useEffect(() => {
    if (!hasMore) return;
    const el = sentinelRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          showMore();
        }
      },
      { rootMargin: "320px 0px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [hasMore, showMore, visibleCount]);

  return {
    visibleCount,
    hasMore,
    remainingCount,
    sentinelRef,
    showMore,
  };
}

export function ProgressiveListFooter({
  hasMore,
  remainingCount,
  sentinelRef,
  onShowMore,
  unitLabel = "mục",
}: {
  hasMore: boolean;
  remainingCount: number;
  sentinelRef: RefObject<HTMLDivElement | null>;
  onShowMore: () => void;
  unitLabel?: string;
}) {
  if (!hasMore) return null;
  return (
    <div
      ref={sentinelRef}
      style={{
        display: "flex",
        justifyContent: "center",
        padding: "10px 0 4px",
      }}
    >
      <button
        type="button"
        onClick={onShowMore}
        style={{
          minHeight: 40,
          padding: "8px 16px",
          borderRadius: "var(--r-btn)",
          border: "none",
          outline: "none",
          background: "var(--btn-surface-bg, #f8f8f8)",
          boxShadow: "var(--btn-surface-shadow, none)",
          color: "#14372f",
          fontSize: 13,
          fontWeight: 600,
          fontVariantNumeric: "tabular-nums",
          cursor: "pointer",
        }}
      >
        Xem thêm (còn {remainingCount} {unitLabel})
      </button>
    </div>
  );
}
