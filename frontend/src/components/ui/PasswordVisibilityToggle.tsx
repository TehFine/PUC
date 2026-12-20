"use client";

import {
  useCallback,
  useLayoutEffect,
  useRef,
  type CSSProperties,
  type ReactNode,
} from "react";
import { isKeyboardModalityActive } from "@/lib/popup-motion";

interface PasswordCaretSnapshot {
  el: HTMLInputElement;
  start: number;
  end: number;
}

function readInputCaret(el: HTMLInputElement): PasswordCaretSnapshot {
  const len = el.value.length;
  let start = len;
  let end = len;
  try {
    if (typeof el.selectionStart === "number") start = el.selectionStart;
    if (typeof el.selectionEnd === "number") end = el.selectionEnd;
  } catch {
    // Một số trình duyệt giới hạn đọc selectionStart trên một vài loại input đặc biệt
  }
  const safeStart = Math.min(Math.max(0, start), len);
  const safeEnd = Math.min(Math.max(safeStart, end), len);
  return { el, start: safeStart, end: safeEnd };
}

function restorePasswordCaret(snapshot: PasswordCaretSnapshot | null): void {
  if (!snapshot) return;
  const { el, start, end } = snapshot;
  if (!el.isConnected || el.disabled) return;

  if (document.activeElement !== el) {
    el.focus({ preventScroll: true });
  }

  const len = el.value.length;
  const safeStart = Math.min(Math.max(0, start), len);
  const safeEnd = Math.min(Math.max(safeStart, end), len);
  try {
    el.setSelectionRange(safeStart, safeEnd);
  } catch {
    // Bỏ qua an toàn nếu trình duyệt không hỗ trợ setSelectionRange ở thời điểm chuyển type
  }
}

function resolvePasswordScope(anchor: HTMLElement | null): HTMLElement | null {
  if (!anchor) return null;
  return (
    anchor.closest("form") ??
    anchor.closest('[role="dialog"], .auth-card, .modal-body, .pt-sheet-body') ??
    anchor.parentElement
  );
}

/**
 * Nút tích "Hiện mật khẩu" dùng chung toàn hệ thống với đúng 2 tình huống tự nhiên:
 * 1. Người dùng ĐANG đặt con trỏ nhập trong một ô mật khẩu: giữ nguyên tiêu điểm và đúng vị trí con trỏ
 *    ở ngay ô đó sau khi đổi ẩn/hiện để gõ tiếp liền mạch mà không phải bấm lại.
 * 2. Người dùng CHƯA đặt con trỏ vào ô mật khẩu (chỉ bấm xem mật khẩu): chỉ đổi hiển thị mật khẩu,
 *    tuyệt đối không tự bật con trỏ nhấp nháy hay bàn phím ảo trong ô mật khẩu.
 */
export function PasswordVisibilityToggle({
  id,
  checked,
  onChange,
  label = "Hiện mật khẩu",
  className,
  style,
  bareText = false,
}: {
  id?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  label?: ReactNode;
  className?: string;
  style?: CSSProperties;
  bareText?: boolean;
}) {
  const labelRef = useRef<HTMLLabelElement>(null);
  const gestureCaretRef = useRef<PasswordCaretSnapshot | null>(null);
  const layoutCaretRef = useRef<PasswordCaretSnapshot | null>(null);
  const capturedAtRef = useRef(0);
  const pointerActiveRef = useRef(false);

  const captureActivePasswordSnapshot = useCallback((): PasswordCaretSnapshot | null => {
    const scope = resolvePasswordScope(labelRef.current);
    if (!scope) return null;

    const active = document.activeElement;
    if (
      active instanceof HTMLInputElement &&
      active.dataset.passwordField === "true" &&
      !active.disabled &&
      scope.contains(active)
    ) {
      return readInputCaret(active);
    }

    return null;
  }, []);

  const handleGestureStart = useCallback(() => {
    const now = typeof performance !== "undefined" ? performance.now() : Date.now();
    pointerActiveRef.current = true;
    if (now - capturedAtRef.current < 80) {
      return;
    }
    capturedAtRef.current = now;
    gestureCaretRef.current = captureActivePasswordSnapshot();
  }, [captureActivePasswordSnapshot]);

  useLayoutEffect(() => {
    const pending = layoutCaretRef.current;
    if (!pending) return;
    layoutCaretRef.current = null;
    restorePasswordCaret(pending);

    const rafId = window.requestAnimationFrame(() => {
      if (document.activeElement === pending.el) {
        restorePasswordCaret(pending);
      }
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [checked]);

  return (
    <label
      ref={labelRef}
      className={className}
      htmlFor={id}
      style={style}
      onPointerDownCapture={handleGestureStart}
      onTouchStartCapture={handleGestureStart}
      onMouseDown={(event) => {
        // Ngăn trình duyệt chuyển focus khỏi ô đang gõ (hoặc nhảy focus vào ô checkbox) khi bấm chuột / bàn di
        event.preventDefault();
      }}
    >
      <input
        id={id}
        type="checkbox"
        checked={checked}
        onChange={(event) => {
          const wasPointer = pointerActiveRef.current;
          pointerActiveRef.current = false;
          capturedAtRef.current = 0;

          const targetSnap =
            wasPointer || !isKeyboardModalityActive() ? gestureCaretRef.current : null;
          gestureCaretRef.current = null;
          layoutCaretRef.current = targetSnap;

          onChange(event.target.checked);

          if (targetSnap) {
            restorePasswordCaret(targetSnap);
          } else if (wasPointer && document.activeElement === event.currentTarget) {
            event.currentTarget.blur();
          }
        }}
      />
      {bareText ? label : <span>{label}</span>}
    </label>
  );
}
