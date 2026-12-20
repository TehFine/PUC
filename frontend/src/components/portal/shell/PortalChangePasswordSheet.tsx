"use client";

import { PasswordVisibilityToggle } from "@/components/ui/PasswordVisibilityToggle";
import { CancelIcon } from "@/components/ui/PublicIcon";
import { FormEvent, useCallback, useEffect, useState } from "react";
import { api, errorMessage } from "@/lib/api-client";
import { usePortalLang } from "../i18n";
import { BusyButton, InlineError } from "../shared/controls";
import { Field, Sheet, useSheetClose } from "../ui";

function ChangePasswordForm({ onSuccess, onClose }: { onSuccess: () => void; onClose: () => void }) {
  const { t } = usePortalLang();
  const sheetClose = useSheetClose();
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const wipeSensitiveState = useCallback(() => {
    setCurrentPassword("");
    setNewPassword("");
    setConfirmPassword("");
    setShowPassword(false);
  }, []);

  useEffect(() => {
    const onPageHide = () => {
      wipeSensitiveState();
    };
    window.addEventListener("pagehide", onPageHide);
    return () => {
      window.removeEventListener("pagehide", onPageHide);
      wipeSensitiveState();
    };
  }, [wipeSensitiveState]);

  const handleClose = () => {
    wipeSensitiveState();
    if (sheetClose) sheetClose();
    else onClose();
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!currentPassword) {
      setError(t("Vui lòng nhập mật khẩu hiện tại."));
      return;
    }
    if (newPassword.length < 8) {
      setError(t("Mật khẩu mới phải có tối thiểu 8 ký tự."));
      return;
    }
    if (!/[A-Za-z]/.test(newPassword) || !/[0-9]/.test(newPassword)) {
      setError(t("Mật khẩu mới cần bao gồm cả chữ cái và chữ số."));
      return;
    }
    if (newPassword.length > 64 || new TextEncoder().encode(newPassword.normalize("NFC")).length > 72) {
      setError(t("Mật khẩu mới tối đa 64 ký tự."));
      return;
    }
    if (newPassword !== confirmPassword) {
      setError(t("Xác nhận mật khẩu mới chưa khớp."));
      return;
    }
    if (newPassword === currentPassword) {
      setError(t("Mật khẩu mới phải khác mật khẩu hiện tại."));
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await api.post("/auth/change-password", { currentPassword, newPassword });
      wipeSensitiveState();
      onSuccess();
    } catch (err) {
      setError(errorMessage(err, t("Không đổi được mật khẩu. Vui lòng kiểm tra lại mật khẩu hiện tại.")));
      setSaving(false);
    }
  };

  const inputType = showPassword ? "text" : "password";

  return (
    <form className="pt-form" autoComplete="off" data-form-type="other" onSubmit={submit} noValidate>
      <Field label={t("Mật khẩu hiện tại")} htmlFor="cp-current">
        <input
          id="cp-current"
          type={inputType}
          autoComplete="off"
          spellCheck={false}
          autoCorrect="off"
          autoCapitalize="off"
          data-lpignore="true"
          data-1p-ignore="true"
          data-password-field="true"
          value={currentPassword}
          onChange={(e) => {
            setCurrentPassword(e.target.value);
            if (error) setError(null);
          }}
          required
        />
      </Field>
      <Field label={t("Mật khẩu mới")} htmlFor="cp-new">
        <input
          id="cp-new"
          type={inputType}
          autoComplete="off"
          spellCheck={false}
          autoCorrect="off"
          autoCapitalize="off"
          data-lpignore="true"
          data-1p-ignore="true"
          data-password-field="true"
          minLength={8}
          placeholder={t("Từ 8 ký tự chữ, số")}
          value={newPassword}
          onChange={(e) => {
            setNewPassword(e.target.value);
            if (error) setError(null);
          }}
          required
        />
      </Field>
      <Field label={t("Nhập lại mật khẩu")} htmlFor="cp-confirm">
        <input
          id="cp-confirm"
          type={inputType}
          autoComplete="off"
          spellCheck={false}
          autoCorrect="off"
          autoCapitalize="off"
          data-lpignore="true"
          data-1p-ignore="true"
          data-password-field="true"
          minLength={8}
          value={confirmPassword}
          onChange={(e) => {
            setConfirmPassword(e.target.value);
            if (error) setError(null);
          }}
          required
        />
      </Field>
      <PasswordVisibilityToggle
        checked={showPassword}
        onChange={setShowPassword}
        label={t("Hiện mật khẩu")}
        style={{
          display: "inline-flex",
          alignItems: "center",
          gap: 8,
          minHeight: 40,
          paddingInline: 2,
          fontSize: 13,
          color: "#475569",
          cursor: "pointer",
          userSelect: "none",
        }}
      />
      <InlineError message={error} />
      <div className="pt-form-actions">
        <button type="button" className="pt-btn pt-btn-ghost is-cancel-action" onClick={handleClose} disabled={saving}>
          <CancelIcon size={15} aria-hidden="true" />
          <span>{t("Hủy")}</span>
        </button>
        <BusyButton
          type="submit"
          className="pt-btn pt-btn-primary"
          busy={saving}
          busyLabel={t("Đang cập nhật…")}
          disabled={!currentPassword || !newPassword || !confirmPassword}
        >
          {t("Lưu mật khẩu")}
        </BusyButton>
      </div>
    </form>
  );
}

export function PortalChangePasswordSheet({
  onSuccess,
  onClose,
}: {
  onSuccess: () => void;
  onClose: () => void;
}) {
  const { t } = usePortalLang();
  return (
    <Sheet
      variant="drawer"
      title={t("Đổi mật khẩu")}
      onClose={onClose}
      className="pt-password-sheet"
    >
      <ChangePasswordForm onSuccess={onSuccess} onClose={onClose} />
    </Sheet>
  );
}
