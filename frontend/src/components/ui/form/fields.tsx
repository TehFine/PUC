"use client";

import { useCallback, useId, useLayoutEffect, useRef, type ReactNode } from "react";

/** Các ô nhập dùng class `.form-group` / `.form-input` của khu quản trị. */

interface BaseProps {
  label: string;
  required?: boolean;
  hint?: ReactNode;
  error?: string | null;
}

function Wrap({ id, label, required, hint, error, children }: BaseProps & { id: string; children: ReactNode }) {
  return (
    <div className="form-group">
      <label htmlFor={id}>
        {label}
        {required && <span aria-hidden="true" className="form-required-mark"> *</span>}
      </label>
      {children}
      {hint && !error && <small className="form-field-hint">{hint}</small>}
      {error && <small role="alert" className="form-field-error">{error}</small>}
    </div>
  );
}

export function TextField({
  value,
  onChange,
  type = "text",
  placeholder,
  maxLength,
  min,
  max,
  autoComplete,
  inputMode,
  disabled,
  spellCheck,
  isPasswordField,
  ...base
}: BaseProps & {
  value: string;
  onChange: (value: string) => void;
  type?: "text" | "tel" | "email" | "password" | "date" | "time" | "url";
  placeholder?: string;
  maxLength?: number;
  min?: string;
  max?: string;
  autoComplete?: string;
  inputMode?: "text" | "numeric" | "decimal" | "tel";
  disabled?: boolean;
  spellCheck?: boolean;
  isPasswordField?: boolean;
}) {
  const id = useId();
  const isPwd = Boolean(isPasswordField || type === "password");
  const isNoAutofill = isPwd || autoComplete === "off";
  return (
    <Wrap id={id} {...base}>
      <input
        id={id}
        className="form-input"
        type={type}
        value={value}
        placeholder={placeholder}
        maxLength={maxLength}
        min={min}
        max={max}
        disabled={disabled}
        required={base.required}
        autoComplete={autoComplete ?? (isPwd ? "off" : undefined)}
        spellCheck={spellCheck ?? (isNoAutofill ? false : undefined)}
        autoCorrect={isNoAutofill ? "off" : undefined}
        autoCapitalize={isNoAutofill ? "off" : undefined}
        data-lpignore={isNoAutofill ? "true" : undefined}
        data-1p-ignore={isNoAutofill ? "true" : undefined}
        data-form-type={isNoAutofill ? "other" : undefined}
        data-password-field={isPwd ? "true" : undefined}
        inputMode={inputMode}
        aria-invalid={base.error ? true : undefined}
        onChange={(event) => onChange(event.target.value)}
      />
    </Wrap>
  );
}

export function NumberField({
  value,
  onChange,
  min,
  max,
  step = "any",
  placeholder,
  ...base
}: BaseProps & {
  value: string;
  onChange: (value: string) => void;
  min?: number;
  max?: number;
  step?: number | "any";
  placeholder?: string;
}) {
  const id = useId();
  return (
    <Wrap id={id} {...base}>
      <input
        id={id}
        className="form-input"
        type="number"
        inputMode="decimal"
        value={value}
        min={min}
        max={max}
        step={step}
        placeholder={placeholder}
        required={base.required}
        aria-invalid={base.error ? true : undefined}
        onChange={(event) => onChange(event.target.value)}
      />
    </Wrap>
  );
}

export interface Option {
  value: string;
  label: string;
}

export function SelectField({
  value,
  onChange,
  options,
  placeholder,
  ...base
}: BaseProps & {
  value: string;
  onChange: (value: string) => void;
  options: Option[];
  placeholder?: string;
}) {
  const id = useId();
  return (
    <Wrap id={id} {...base}>
      <select
        id={id}
        className="form-input"
        value={value}
        required={base.required}
        aria-invalid={base.error ? true : undefined}
        onChange={(event) => onChange(event.target.value)}
      >
        {placeholder !== undefined && <option value="">{placeholder}</option>}
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </Wrap>
  );
}

const SUPPORTS_NATIVE_FIELD_SIZING =
  typeof CSS !== "undefined" &&
  typeof CSS.supports === "function" &&
  CSS.supports("field-sizing", "content");

export function TextAreaField({
  value,
  onChange,
  rows = 3,
  maxLength,
  placeholder,
  autoGrow = true,
  ...base
}: BaseProps & {
  value: string;
  onChange: (value: string) => void;
  rows?: number;
  maxLength?: number;
  placeholder?: string;
  autoGrow?: boolean;
}) {
  const id = useId();
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const minHeight = Math.max(76, rows * 24 + 22);

  const syncHeight = useCallback(() => {
    const el = textareaRef.current;
    if (!el || !autoGrow || SUPPORTS_NATIVE_FIELD_SIZING) return;
    const isCompactViewport = typeof window !== "undefined" && window.innerWidth < 760;
    const maxHeight = isCompactViewport ? 240 : 340;
    const scroller = el.closest(".modal-body, .pt-sheet-body") as HTMLElement | null;
    const prevScrollTop = scroller ? scroller.scrollTop : null;
    el.style.height = "auto";
    const nextHeight = Math.min(maxHeight, Math.max(minHeight, el.scrollHeight));
    el.style.height = `${nextHeight}px`;
    el.style.overflowY = el.scrollHeight > maxHeight ? "auto" : "hidden";
    if (scroller && prevScrollTop !== null) {
      scroller.scrollTop = prevScrollTop;
    }
  }, [autoGrow, minHeight]);

  useLayoutEffect(() => {
    syncHeight();
  }, [value, syncHeight]);

  return (
    <Wrap id={id} {...base}>
      <textarea
        ref={textareaRef}
        id={id}
        className={`form-input${autoGrow ? " is-autogrow" : ""}`}
        rows={rows}
        value={value}
        maxLength={maxLength}
        placeholder={placeholder}
        required={base.required}
        aria-invalid={base.error ? true : undefined}
        style={{
          resize: "vertical",
          minHeight: autoGrow ? `${minHeight}px` : undefined,
        }}
        onChange={(event) => onChange(event.target.value)}
      />
    </Wrap>
  );
}

export function CheckboxField({ label, checked, onChange }: { label: string; checked: boolean; onChange: (checked: boolean) => void }) {
  const id = useId();
  return (
    <div className="form-group form-checkbox-group">
      <input id={id} type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} />
      <label htmlFor={id}>{label}</label>
    </div>
  );
}

/** Lưới 2 cột cho biểu mẫu (tự xuống 1 cột trên màn hình hẹp). */
export function FormGrid({ children }: { children: ReactNode }) {
  return <div className="admin-form-grid">{children}</div>;
}
