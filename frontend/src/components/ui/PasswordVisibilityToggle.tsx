"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  type CSSProperties,
  type ReactNode,
} from "react";
import { isKeyboardModalityActive } from "@/lib/popup-motion";

const PASSWORD_FIELD_SELECTOR = 'input[data-password-field="true"]:not(:disabled)';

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
 * Nút tích "Hiện mật khẩu" dùng chung toàn hệ thống:
 * Khi bấm bằng chuột, bàn di hoặc chạm cảm ứng, giữ nguyên tiêu điểm và đúng vị trí con trỏ nhấp nháy
 * trong ô mật khẩu đang nhập (hoặc đặt con trỏ vào ô mật khẩu đầu tiên nếu chưa chọn ô nào),
 * giúp người dùng gõ tiếp ngay lập tức mà không cần bấm lại vào ô nhập.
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
  const lastCaretRef = useRef<PasswordCaretSnapshot | null>(null);
  const pendingCaretRef = useRef<PasswordCaretSnapshot | null>(null);
  const pointerActiveRef = useRef(false);

  useEffect(() => {
    const scope = resolvePasswordScope(labelRef.current);
    if (!scope) return;

    const recordFromTarget = (target: EventTarget | null) => {
      if (!(target instanceof HTMLInputElement)) return;
      if (target.dataset.passwordField !== "true" || target.disabled) return;
      if (!scope.contains(target)) return;
      lastCaretRef.current = readInputCaret(target);
    };

    const onFocusIn = (e: FocusEvent) => recordFromTarget(e.target);
    const onCaretEvent = (e: Event) => recordFromTarget(e.target);

    scope.addEventListener("focusin", onFocusIn);
    scope.addEventListener("keyup", onCaretEvent);
    scope.addEventListener("mouseup", onCaretEvent);
    scope.addEventListener("touchend", onCaretEvent, { passive: true });
    scope.addEventListener("input", onCaretEvent);
    scope.addEventListener("select", onCaretEvent);

    return () => {
      scope.removeEventListener("focusin", onFocusIn);
      scope.removeEventListener("keyup", onCaretEvent);
      scope.removeEventListener("mouseup", onCaretEvent);
      scope.removeEventListener("touchend", onCaretEvent);
      scope.removeEventListener("input", onCaretEvent);
      scope.removeEventListener("select", onCaretEvent);
    };
  }, []);

  const captureTargetSnapshot = useCallback((): PasswordCaretSnapshot | null => {
    const scope = resolvePasswordScope(labelRef.current);
    if (!scope) return null;

    const active = document.activeElement;
    if (
      active instanceof HTMLInputElement &&
      active.dataset.passwordField === "true" &&
      !active.disabled &&
      scope.contains(active)
    ) {
      const snap = readInputCaret(active);
      lastCaretRef.current = snap;
      return snap;
    }

    const last = lastCaretRef.current;
    if (last && last.el.isConnected && !last.el.disabled && scope.contains(last.el)) {
      const len = last.el.value.length;
      return {
        el: last.el,
        start: Math.min(last.start, len),
        end: Math.min(last.end, len),
      };
    }

    const first = scope.querySelector<HTMLInputElement>(PASSWORD_FIELD_SELECTOR);
    if (first) {
      const len = first.value.length;
      return { el: first, start: len, end: len };
    }

    return null;
  }, []);

  useLayoutEffect(() => {
    const pending = pendingCaretRef.current;
    if (!pending) return;
    pendingCaretRef.current = null;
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
      onPointerDownCapture={() => {
        pointerActiveRef.current = true;
        pendingCaretRef.current = captureTargetSnapshot();
      }}
      onTouchStartCapture={() => {
        pointerActiveRef.current = true;
        if (!pendingCaretRef.current) {
          pendingCaretRef.current = captureTargetSnapshot();
        }
      }}
      onMouseDown={(event) => {
        // Ngăn trình duyệt chuyển focus sang ô checkbox khi bấm chuột / trackpad
        event.preventDefault();
      }}
    >
      <input
        id={id}
        type="checkbox"
        checked={checked}
        onChange={(event) => {
          const shouldKeepInputFocus = pointerActiveRef.current || !isKeyboardModalityActive();
          pointerActiveRef.current = false;
          const targetSnap = shouldKeepInputFocus
            ? (pendingCaretRef.current ?? captureTargetSnapshot())
            : null;
          pendingCaretRef.current = targetSnap;
          onChange(event.target.checked);
          if (targetSnap) {
            restorePasswordCaret(targetSnap);
          }
        }}
      />
      {bareText ? label : <span>{label}</span>}
    </label>
  );
}

