"use client";

import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { PublicIcon } from "@/components/ui/PublicIcon";
import { ContextualEmptyBox, type EmptyArtVariant } from "@/components/ui/EmptyStateArt";
import { CloseCircleIcon } from "@/components/ui/CloseCircleIcon";
import { SkeletonCards, SkeletonRows, SkeletonStats } from "@/components/ui/Skeleton";
import type { Tone } from "@/lib/portal-labels";
import { useBackLayer } from "@/lib/back-navigation";
import { useDialogKeyboardViewport } from "@/lib/keyboard-scroll";
import { useLiveCountdownText } from "@/lib/rate-limit-cooldown";
import {
  animatePopupExit,
  attachSmoothSheetSettle,
  resolvePopupExitKind,
  restoreFocusAfterOverlayClose,
  spawnExitCloneIfNeeded,
} from "@/lib/popup-motion";
import { lockRootScroll } from "@/lib/scroll-lock";
import { centerDockItem } from "@/lib/dock-scroll";
import { useSheetSwipe } from "./use-sheet-swipe";

export function Pill({ tone, children }: { tone: Tone; children: ReactNode }) {
  return <span className={`pt-pill pt-pill-${tone}`}>{children}</span>;
}

/** Đường kẻ mảnh phân tách các phần nội dung lớn trong một tab (chỉ hiện trên giao diện di động). */
export function SectionDivider() {
  return <hr className="pt-section-divider" aria-hidden="true" />;
}

export function Card({ title, action, children }: { title?: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="pt-card">
      {(title || action) && (
        <header className="pt-card-head">
          {title && <h2 className="pt-card-title">{title}</h2>}
          {action}
        </header>
      )}
      {children}
    </section>
  );
}

export type EmptyIconName =
  | "request"
  | "learn"
  | "search"
  | "diary"
  | "spray"
  | "map"
  | "plot"
  | "harvest"
  | "ok"
  | "calendar"
  | "lab"
  | "none"
  | "recyclebin"
  | "empty";

export function EmptyState({
  icon,
  variant,
  compact,
  children,
}: {
  icon: EmptyIconName;
  variant?: EmptyArtVariant;
  compact?: boolean;
  children: ReactNode;
}) {
  return (
    <ContextualEmptyBox variant={variant} iconHint={icon} compact={compact} className="pt-empty">
      {children}
    </ContextualEmptyBox>
  );
}

/** Hiển thị trạng thái tải (skeleton) / lỗi; trả về null khi đã có dữ liệu để nơi gọi tự vẽ nội dung. */
export function StateBlock({ loading, error, variant = "cards" }: { loading: boolean; error: string | null; variant?: "cards" | "rows" | "stats" }) {
  const { displayMessage } = useLiveCountdownText(error);
  if (loading) {
    if (variant === "rows") return <SkeletonRows count={4} />;
    if (variant === "stats") return <SkeletonStats />;
    return <SkeletonCards count={2} />;
  }
  if (displayMessage) {
    return (
      <div className="pt-state pt-state-error" role="alert" style={{ fontVariantNumeric: "tabular-nums" }}>
        {displayMessage}
      </div>
    );
  }
  return null;
}

export const SheetCloseContext = createContext<(() => void) | null>(null);
export const useSheetClose = () => useContext(SheetCloseContext);

/** Nhận diện màn hình lớn / laptop (>= 760px) và tự động đồng bộ khi thay đổi kích thước cửa sổ */
export function useIsDesktopViewport(minWidth = 760): boolean {
  const [matches, setMatches] = useState(() =>
    typeof window !== "undefined" ? window.matchMedia(`(min-width: ${minWidth}px)`).matches : false,
  );

  useEffect(() => {
    if (typeof window === "undefined") return;
    const mql = window.matchMedia(`(min-width: ${minWidth}px)`);
    const onChange = () => setMatches(mql.matches);
    onChange();
    mql.addEventListener("change", onChange);
    return () => mql.removeEventListener("change", onChange);
  }, [minWidth]);

  return matches;
}

export interface DrawerSummaryRow {
  label: string;
  value: ReactNode;
  tone?: "default" | "accent" | "danger";
}

/** Khung tổng kết & nút hành động ghim cố định ở chân Drawer màn hình lớn */
export function DrawerSummaryFooter({
  rows,
  actions,
}: {
  rows?: DrawerSummaryRow[];
  actions?: ReactNode;
}) {
  return (
    <div className="pt-drawer-summary">
      {rows && rows.length > 0 && (
        <div className="pt-drawer-summary-rows">
          {rows.map((row) => (
            <div key={row.label} className="pt-drawer-summary-row">
              <span className="pt-drawer-summary-label">{row.label}</span>
              <strong
                className={`pt-drawer-summary-val ${row.tone && row.tone !== "default" ? `is-${row.tone}` : ""}`.trim()}
              >
                {row.value}
              </strong>
            </div>
          ))}
        </div>
      )}
      {actions && <div className="pt-drawer-summary-actions">{actions}</div>}
    </div>
  );
}

/** Hộp thoại dạng ngăn kéo dọc cạnh phải trên màn hình lớn (mặc định `variant="drawer"`), hoặc Bottom Sheet trên di động */
export function Sheet({
  title,
  onClose,
  onBack,
  backLabel = "Quay lại",
  children,
  footer,
  variant = "drawer",
  closeOnBackdrop = true,
  hideCloseButton = false,
  className = "",
}: {
  title: string;
  onClose: () => void;
  onBack?: () => void;
  backLabel?: string;
  children: ReactNode;
  footer?: ReactNode;
  variant?: "modal" | "drawer";
  closeOnBackdrop?: boolean;
  hideCloseButton?: boolean;
  className?: string;
}) {
  const titleId = useId();
  const sheetRef = useRef<HTMLDivElement>(null);
  const backdropRef = useRef<HTMLDivElement>(null);
  const dragZoneRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const backdropDownRef = useRef(false);
  const isClosingRef = useRef(false);
  const onCloseRef = useRef(onClose);
  const onBackRef = useRef(onBack);
  const variantRef = useRef(variant);
  const isDesktop = useIsDesktopViewport(760);
  const isDesktopDrawer = variant === "drawer" && isDesktop;

  useEffect(() => {
    onCloseRef.current = onClose;
    onBackRef.current = onBack;
    variantRef.current = variant;
  }, [onClose, onBack, variant]);

  const hasSubBack = Boolean(onBack);
  useEffect(() => {
    if (hasSubBack && bodyRef.current) {
      bodyRef.current.scrollTop = 0;
    }
  }, [hasSubBack]);

  // Đóng dialog mượt mà trực tiếp từ vị trí hiện tại đồng bộ hoàn toàn với Modal khu quản trị
  const handleClose = useCallback(() => {
    if (isClosingRef.current) return;
    isClosingRef.current = true;

    const exitKind = resolvePopupExitKind(variantRef.current, 760);
    const closeDuration = animatePopupExit(sheetRef.current, backdropRef.current, exitKind);

    window.setTimeout(() => {
      onCloseRef.current();
    }, closeDuration);
  }, []);

  // Bảo toàn hiệu ứng thu gọn ngay cả khi thành phần cha đóng trực tiếp (setOpen(false))
  useLayoutEffect(() => {
    const backdropEl = backdropRef.current;
    const sheetEl = sheetRef.current;
    return () => {
      if (!isClosingRef.current) {
        spawnExitCloneIfNeeded(
          backdropEl,
          sheetEl,
          resolvePopupExitKind(variantRef.current, 760),
        );
      }
    };
  }, []);

  // Khóa cuộn ở tầng root (<html>), khôi phục focus & lắng nghe phím ESC (chỉ đóng lớp hộp thoại trên cùng)
  useEffect(() => {
    const previousFocus = document.activeElement as HTMLElement | null;
    const unlockScroll = lockRootScroll();

    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      const overlays = document.querySelectorAll(
        ".pt-sheet-backdrop, .modal-overlay, .cert-modal-backdrop, .pt-radial-backdrop",
      );
      if (overlays.length > 0 && overlays[overlays.length - 1] !== backdropRef.current) return;
      if (onBackRef.current) {
        event.stopPropagation();
        onBackRef.current();
        return;
      }
      if (!closeOnBackdrop) return;
      event.stopPropagation();
      handleClose();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      unlockScroll();
      restoreFocusAfterOverlayClose(previousFocus);
    };
  }, [handleClose, closeOnBackdrop]);

  // Chỉ gỡ animation & transform sau khi sự kiện `animationend` hoàn tất trọn vẹn pha giảm tốc
  // để popup trượt mượt hết hành trình trên di động và vẫn sắc nét khi người dùng zoom to
  useEffect(
    () => attachSmoothSheetSettle(sheetRef.current, backdropRef.current, isClosingRef),
    [],
  );

  useBackLayer(true, handleClose);
  // Đăng ký chi tiết sau danh sách, kể cả khi khôi phục cả hai sau khi tải lại.
  useBackLayer(hasSubBack, () => onBack?.());
  useDialogKeyboardViewport(backdropRef, sheetRef, isClosingRef);

  // Vuốt đóng trên mobile cho toàn bộ popup trượt từ cạnh dưới lên; giữ vuốt đóng cho màn hình hồ sơ ở mọi kích thước
  useSheetSwipe({
    sheetRef,
    handleRef: dragZoneRef,
    onDismiss: handleClose,
    enabled: (!isDesktop && !isDesktopDrawer) || className.includes("pt-profile-sheet"),
  });

  const sheetNode = (
    <SheetCloseContext.Provider value={handleClose}>
      <div
        ref={backdropRef}
        className={`pt-sheet-backdrop ${variant === "drawer" ? "is-drawer" : "is-confirm-overlay"}`.trim()}
        onPointerDown={(event) => {
          backdropDownRef.current = event.target === event.currentTarget;
        }}
        onClick={(event) => {
          const startedOnBackdrop = backdropDownRef.current;
          backdropDownRef.current = false;
          if (closeOnBackdrop && startedOnBackdrop && event.target === event.currentTarget) {
            handleClose();
          }
        }}
      >
        <div
          ref={sheetRef}
          className={`pt-sheet ${variant === "drawer" ? "is-drawer" : ""} ${className}`.trim()}
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          tabIndex={-1}
        >
          {/* Vùng tiêu đề (hỗ trợ kéo xuống để đóng) */}
          <div ref={dragZoneRef} className="pt-sheet-topbar">
            <header className={`pt-sheet-head ${onBack ? "has-step-back" : ""}`.trim()}>
              {onBack ? (
                <button
                  type="button"
                  className="pt-sheet-step-back-btn"
                  data-no-sheet-drag
                  onClick={(e) => {
                    e.stopPropagation();
                    onBack();
                  }}
                  onPointerDown={(e) => e.stopPropagation()}
                  aria-label={backLabel}
                  title={backLabel}
                >
                  <PublicIcon src="/icons/arrow-left.svg" size={20} color="#14372f" aria-hidden="true" />
                </button>
              ) : (
                variant === "drawer" && (
                  <button
                    type="button"
                    className="pt-drawer-back-btn"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleClose();
                    }}
                    onPointerDown={(e) => e.stopPropagation()}
                    aria-label="Thu gọn bảng"
                    title="Thu gọn"
                  >
                    <PublicIcon src="/down-arrow.png" size={15} aria-hidden="true" />
                  </button>
                )
              )}
              <h2 id={titleId}>{title}</h2>
              {!hideCloseButton && (
                <button
                  type="button"
                  className="pt-icon-btn pt-sheet-close-btn"
                  data-no-sheet-drag
                  onClick={(e) => {
                    e.stopPropagation();
                    handleClose();
                  }}
                  onPointerDown={(e) => e.stopPropagation()}
                  aria-label="Đóng"
                >
                  <CloseCircleIcon size={28} />
                </button>
              )}
              {variant === "drawer" && <span className="pt-drawer-head-spacer" aria-hidden="true" />}
            </header>
          </div>

          <div ref={bodyRef} className="pt-sheet-body">{children}</div>

          {footer && <footer className="pt-sheet-footer">{footer}</footer>}
        </div>
      </div>
    </SheetCloseContext.Provider>
  );

  return typeof document !== "undefined" ? createPortal(sheetNode, document.body) : sheetNode;
}

export function Field({ label, htmlFor, children }: { label: string; htmlFor: string; children: ReactNode }) {
  return (
    <div className="pt-field">
      <label htmlFor={htmlFor}>{label}</label>
      {children}
    </div>
  );
}

/**
 * Tự động trượt mượt đưa nút tab / nhãn lọc đang chọn về vùng trung tâm khi bấm.
 */
function useCenterActiveDockTab(
  trackRef: React.RefObject<HTMLDivElement | null>,
  activeKey?: string,
) {
  const hasMountedRef = useRef(false);

  useEffect(() => {
    const el = trackRef.current;
    if (!el) return;
    const isFirst = !hasMountedRef.current;
    hasMountedRef.current = true;

    const rafId = requestAnimationFrame(() => {
      const track = trackRef.current;
      if (!track) return;
      const overflow = Math.max(0, track.scrollWidth - track.clientWidth);
      if (overflow > 2) {
        const activeBtn = track.querySelector<HTMLElement>(
          '[aria-selected="true"], button.active, button.is-active',
        );
        if (activeBtn) {
          const preferInstant =
            isFirst ||
            (typeof document !== "undefined" && document.documentElement.dataset.perf === "lite");
          centerDockItem(track, activeBtn, preferInstant ? "auto" : "smooth");
        }
      }
    });

    return () => cancelAnimationFrame(rafId);
  }, [activeKey, trackRef]);
}

/** Thanh chứa các nút tab con trượt ngang mượt mà. */
export function SegmentedTabs({
  ariaLabel,
  activeKey,
  className = "",
  children,
}: {
  ariaLabel: string;
  activeKey?: string;
  className?: string;
  children: ReactNode;
}) {
  const trackRef = useRef<HTMLDivElement>(null);
  useCenterActiveDockTab(trackRef, activeKey);

  return (
    <div className={`pt-segmented ${className}`.trim()}>
      <div className="pt-segmented-viewport">
        <div
          ref={trackRef}
          className="pt-segmented-track"
          role="tablist"
          aria-label={ariaLabel}
        >
          {children}
        </div>
      </div>
    </div>
  );
}

/** Thanh bộ lọc chip ngang trượt mượt mà khi tràn màn hình. */
export function FadeFilterBar({
  ariaLabel,
  activeKey,
  className = "",
  children,
}: {
  ariaLabel: string;
  activeKey?: string;
  className?: string;
  children: ReactNode;
}) {
  const trackRef = useRef<HTMLDivElement>(null);
  useCenterActiveDockTab(trackRef, activeKey);

  return (
    <div
      ref={trackRef}
      className={`pt-pest-filter-bar ${className}`.trim()}
      role="tablist"
      aria-label={ariaLabel}
    >
      {children}
    </div>
  );
}
