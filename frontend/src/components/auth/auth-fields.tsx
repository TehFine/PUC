"use client";

import type { InputHTMLAttributes, ReactNode } from "react";
import { PasswordVisibilityToggle } from "@/components/ui/PasswordVisibilityToggle";

/** Một ô nhập có nhãn phía trên và dòng gợi ý (tùy chọn) phía dưới. */
export function AuthField({
  id,
  label,
  optional,
  hint,
  children,
}: {
  id: string;
  label: string;
  optional?: boolean;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div className="auth-field">
      <label htmlFor={id}>
        {label}
        {optional && <span className="auth-opt"> (không bắt buộc)</span>}
      </label>
      {children}
      {hint && <p className="auth-hint">{hint}</p>}
    </div>
  );
}

/** Ô mật khẩu: loại ô (ẩn/hiện) do trang điều khiển để một ô tích có thể áp dụng cho nhiều ô mật khẩu. */
export function PasswordInput({
  show,
  className,
  isError,
  autoComplete = "off",
  ...props
}: { show: boolean; isError?: boolean } & Omit<InputHTMLAttributes<HTMLInputElement>, "type">) {
  const fullClass = ["auth-input", isError ? "is-error" : "", className].filter(Boolean).join(" ");
  return (
    <input
      {...props}
      autoComplete={autoComplete}
      spellCheck={false}
      autoCorrect="off"
      autoCapitalize="off"
      data-lpignore="true"
      data-1p-ignore="true"
      data-form-type="other"
      data-password-field="true"
      className={fullClass}
      type={show ? "text" : "password"}
    />
  );
}

/** Ô tích "Hiện mật khẩu" góc vuông dễ quan sát cho bà con nông hộ. */
export function ShowPasswordCheck({
  id,
  checked,
  onChange,
}: {
  id: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <PasswordVisibilityToggle
      id={id}
      className="auth-check"
      checked={checked}
      onChange={onChange}
      label="Hiện mật khẩu"
      bareText
    />
  );
}

import { useLiveCountdownText } from "@/lib/rate-limit-cooldown";

/** Thông báo lỗi viền mảnh tinh gọn chuẩn kiến trúc (tự đếm ngược giây khi là giới hạn thao tác). */
export function AuthError({ children }: { children: ReactNode }) {
  const textChild = typeof children === "string" ? children : null;
  const { displayMessage } = useLiveCountdownText(textChild);
  if (textChild !== null && !displayMessage) return null;
  return (
    <p className="auth-error" role="alert" style={{ fontVariantNumeric: "tabular-nums" }}>
      {textChild !== null ? displayMessage : children}
    </p>
  );
}
