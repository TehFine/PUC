"use client";

import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  type ButtonHTMLAttributes,
  type CSSProperties,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { IosSpinner } from "@/components/ui/IosSpinner";
import { AdminHeaderSlotBoundary } from "@/components/admin/AdminHeaderSlots";
import { SheetCloseContext, useIsDesktopViewport, useSheetClose } from "@/components/portal/ui";
import { useSheetSwipe } from "@/components/portal/use-sheet-swipe";
import { CloseCircleIcon } from "@/components/ui/CloseCircleIcon";
import {
  AddIcon,
  CancelIcon,
  ChecklistIcon,
  DoneIcon,
  DownloadIcon,
  Send,
  TrashIcon,
  UnpublishIcon,
  UploadIcon,
} from "@/components/ui/PublicIcon";
import { useBackLayer } from "@/lib/back-navigation";
import { useDialogKeyboardViewport } from "@/lib/keyboard-scroll";
import { formatShortCountdownVi, useLiveCountdownText } from "@/lib/rate-limit-cooldown";
import {
  animatePopupExit,
  attachSmoothSheetSettle,
  isKeyboardModalityActive,
  resolvePopupExitKind,
  restoreFocusAfterOverlayClose,
  spawnExitCloneIfNeeded,
} from "@/lib/popup-motion";
import { lockRootScroll } from "@/lib/scroll-lock";

/** Nút đóng/hủy bên trong chân Modal/Sheet tự động kích hoạt hiệu ứng thu gọn trước khi đóng */
export function ModalDismissButton({
  onFallbackClose,
  onClick,
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { onFallbackClose?: () => void }) {
  const sheetClose = useSheetClose();
  return (
    <button
      type="button"
      {...rest}
      onClick={(event) => {
        onClick?.(event);
        if (event.defaultPrevented) return;
        if (sheetClose) sheetClose();
        else onFallbackClose?.();
      }}
    >
      {children}
    </button>
  );
}

/**
 * Hộp thoại dùng chung cho khu quản trị — đồng bộ thiết kế ngăn kéo dọc cạnh phải trên màn hình lớn
 * (`variant="drawer"`), hộp thoại thu phóng trung tâm (`variant="modal"`) và Bottom Sheet trên di động
 * với Cổng hộ dân (`Sheet`).
 */
export function Modal({
  title,
  onClose,
  children,
  footer,
  width = 560,
  variant = "drawer",
  closeOnBackdrop = true,
  hideCloseButton = false,
  className = "",
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  width?: number | string;
  variant?: "drawer" | "modal";
  closeOnBackdrop?: boolean;
  hideCloseButton?: boolean;
  className?: string;
}) {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const backdropRef = useRef<HTMLDivElement>(null);
  const dragZoneRef = useRef<HTMLDivElement>(null);
  const backdropDownRef = useRef(false);
  const isClosingRef = useRef(false);
  const onCloseRef = useRef(onClose);
  const variantRef = useRef(variant);
  const isDesktop = useIsDesktopViewport(760);
  const isDesktopDrawer = variant === "drawer" && isDesktop;

  useEffect(() => {
    onCloseRef.current = onClose;
    variantRef.current = variant;
  }, [onClose, variant]);

  const handleClose = useCallback(() => {
    if (isClosingRef.current) return;
    isClosingRef.current = true;

    const exitKind = resolvePopupExitKind(variantRef.current, 760);
    const closeDuration = animatePopupExit(panelRef.current, backdropRef.current, exitKind);

    window.setTimeout(() => {
      onCloseRef.current();
    }, closeDuration);
  }, []);

  // Nếu thành phần cha đóng trực tiếp (ví dụ sau khi lưu biểu mẫu hoặc bấm nút Hủy/Đóng tùy biến),
  // vẫn giữ hiệu ứng thu gọn mượt mà nhờ bản sao giao diện tĩnh trước khi tháo khỏi DOM.
  useLayoutEffect(() => {
    const backdropEl = backdropRef.current;
    const panelEl = panelRef.current;
    return () => {
      if (!isClosingRef.current) {
        spawnExitCloneIfNeeded(
          backdropEl,
          panelEl,
          resolvePopupExitKind(variantRef.current, 760),
        );
      }
    };
  }, []);

  useEffect(() => {
    const previousFocus = document.activeElement as HTMLElement | null;
    const unlockScroll = lockRootScroll();

    const panel = panelRef.current;
    const focusable = () =>
      Array.from(
        panel?.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ) ?? [],
      );

    const focusRaf = window.requestAnimationFrame(() => {
      if (isClosingRef.current) return;
      if (window.visualViewport && window.visualViewport.scale > 1.01) return;
      const isCoarsePointer = window.matchMedia("(pointer: coarse)").matches;
      // Trên thiết bị cảm ứng, dời focus sang thời điểm popup đã trượt dừng hẳn để tránh khựng frame đầu
      if (isCoarsePointer) return;
      if (isKeyboardModalityActive()) {
        const items = focusable();
        const initial = items.find((el) => el.tagName !== "BUTTON") ?? items[0] ?? panel;
        initial?.focus({ preventScroll: true });
      } else {
        const explicitAutoFocus = panel?.querySelector<HTMLElement>("[autofocus]:not([disabled])");
        (explicitAutoFocus ?? panel)?.focus({ preventScroll: true });
      }
    });

    const onKey = (event: KeyboardEvent) => {
      const overlays = document.querySelectorAll(
        ".pt-sheet-backdrop, .modal-overlay, .cert-modal-backdrop, .pt-radial-backdrop",
      );
      if (overlays.length > 0 && overlays[overlays.length - 1] !== backdropRef.current) return;
      if (event.key === "Escape") {
        if (!closeOnBackdrop) return;
        event.stopPropagation();
        handleClose();
        return;
      }
      if (event.key !== "Tab") return;
      const items = focusable();
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus({ preventScroll: true });
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus({ preventScroll: true });
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      window.cancelAnimationFrame(focusRaf);
      document.removeEventListener("keydown", onKey);
      unlockScroll();
      restoreFocusAfterOverlayClose(previousFocus);
    };
  }, [handleClose, closeOnBackdrop]);

  useEffect(
    () =>
      attachSmoothSheetSettle(panelRef.current, backdropRef.current, isClosingRef, () => {
        if (window.visualViewport && window.visualViewport.scale > 1.01) return;
        if (window.matchMedia("(pointer: coarse)").matches) {
          panelRef.current?.focus({ preventScroll: true });
        }
      }),
    [],
  );

  useBackLayer(true, handleClose);
  useDialogKeyboardViewport(backdropRef, panelRef, isClosingRef);

  useSheetSwipe({
    sheetRef: panelRef,
    handleRef: dragZoneRef,
    onDismiss: handleClose,
    enabled: !isDesktop && !isDesktopDrawer && !className.includes("modal-confirm-sheet"),
  });

  const modalNode = (
    <SheetCloseContext.Provider value={handleClose}>
      <div
        ref={backdropRef}
        className={`modal-overlay pt-sheet-backdrop ${variant === "drawer" ? "is-drawer" : "is-confirm-overlay"}`.trim()}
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
          ref={panelRef}
          className={`modal pt-sheet ${variant === "drawer" ? "is-drawer" : ""} ${className}`.trim()}
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          tabIndex={-1}
          style={
            {
              "--modal-max-w": typeof width === "string" ? width : `${width}px`,
              ...(width
                ? { "--drawer-w": typeof width === "string" ? width : `${width}px` }
                : {}),
            } as CSSProperties
          }
        >
          <div ref={dragZoneRef} className="modal-topbar pt-sheet-topbar">
            <header className="modal-header pt-sheet-head">
              <h2 id={titleId}>{title}</h2>
              {!hideCloseButton && (
                <button
                  type="button"
                  className="pt-icon-btn pt-sheet-close-btn"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleClose();
                  }}
                  onPointerDown={(e) => e.stopPropagation()}
                  aria-label="Đóng"
                >
                  <CloseCircleIcon size={34} />
                </button>
              )}
            </header>
          </div>

          <div className="modal-body pt-sheet-body">
            <AdminHeaderSlotBoundary>{children}</AdminHeaderSlotBoundary>
          </div>
          {footer && (
            <div className="modal-footer">
              <AdminHeaderSlotBoundary>{footer}</AdminHeaderSlotBoundary>
            </div>
          )}
        </div>
      </div>
    </SheetCloseContext.Provider>
  );

  return typeof document !== "undefined" ? createPortal(modalNode, document.body) : modalNode;
}

/** Dùng cùng biểu tượng cho thao tác gốc và bước xác nhận. */
function resolveConfirmIcon(label: string): ReactNode {
  const normalized = label.trim().toLocaleLowerCase("vi");
  if (/^(xóa|gỡ ảnh)( |$)/.test(normalized)) {
    return <TrashIcon size={15} aria-hidden="true" />;
  }
  if (/^(thu hồi|gỡ|ẩn)( |$)/.test(normalized)) {
    return <UnpublishIcon size={15} aria-hidden="true" />;
  }
  if (/^hủy( |$)/.test(normalized)) return <CancelIcon size={15} />;
  if (/^(thử )?gửi( |$)/.test(normalized)) return <Send size={15} />;
  if (/^thêm( |$)/.test(normalized)) return <AddIcon size={15} />;
  if (/^(xong|hoàn tất|hoàn thành)( |$)/.test(normalized)) {
    return <DoneIcon size={15} aria-hidden="true" />;
  }
  if (/^xử lý( |$)/.test(normalized)) {
    return <ChecklistIcon size={15} aria-hidden="true" />;
  }
  if (/^(tải lên|đăng bài|đăng tin|nhập)( |$)/.test(normalized)) {
    return <UploadIcon size={15} aria-hidden="true" />;
  }
  if (/^(tải xuống|tải về)( |$)/.test(normalized)) {
    return <DownloadIcon size={15} aria-hidden="true" />;
  }
  return null;
}

/** Hộp thoại xác nhận (xóa, từ chối...). `onConfirm` có thể là async; hộp thoại tự hiện trạng thái đang xử lý. */
export function ConfirmDialog({
  title,
  message,
  confirmLabel = "Xác nhận",
  cancelLabel = "Hủy",
  danger = false,
  pending = false,
  error,
  width = 360,
  onConfirm,
  onClose,
  children,
}: {
  title: string;
  message: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  pending?: boolean;
  error?: string | null;
  width?: number | string;
  onConfirm: () => void;
  onClose: () => void;
  children?: ReactNode;
}) {
  const { remainingSeconds } = useLiveCountdownText(error);
  const isCoolingDown = !pending && remainingSeconds > 0;

  return (
    <Modal
      title={title}
      onClose={pending ? () => undefined : onClose}
      closeOnBackdrop={!pending}
      width={width}
      variant="modal"
      hideCloseButton
      className="modal-confirm-sheet"
      footer={
        <>
          <ModalDismissButton
            className={`btn btn-confirm-cancel${danger ? "" : " is-cancel-action"}`}
            onFallbackClose={onClose}
            disabled={pending}
          >
            <CancelIcon size={15} aria-hidden="true" />
            <span>{cancelLabel}</span>
          </ModalDismissButton>
          <button
            type="button"
            className={`btn ${danger ? "btn-danger" : "btn-confirm-primary"}`}
            onClick={onConfirm}
            disabled={pending || isCoolingDown}
            style={isCoolingDown ? { fontVariantNumeric: "tabular-nums" } : undefined}
          >
            {pending ? <IosSpinner size={15} /> : !isCoolingDown ? resolveConfirmIcon(confirmLabel) : null}
            <span>
              {pending
                ? "Đang xử lý…"
                : isCoolingDown
                  ? `Chờ ${formatShortCountdownVi(remainingSeconds)}`
                  : confirmLabel}
            </span>
          </button>
        </>
      }
    >
      <div className="modal-confirm-message">{message}</div>
      {children ? <div className="modal-confirm-extra">{children}</div> : null}
      <FormError message={error} />
    </Modal>
  );
}

export function FormError({ message }: { message?: string | null }) {
  const { displayMessage } = useLiveCountdownText(message);
  if (!displayMessage) return null;
  return (
    <div
      role="alert"
      className="form-error pt-form-error"
      style={{ marginTop: 12, fontVariantNumeric: "tabular-nums" }}
    >
      {displayMessage}
    </div>
  );
}
