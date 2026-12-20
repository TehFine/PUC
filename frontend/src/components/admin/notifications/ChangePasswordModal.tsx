"use client";

import { useState, type FormEvent } from "react";
import { BusyButton, InlineError } from "@/components/portal/shared/controls";
import { Field, Sheet, useSheetClose } from "@/components/portal/ui";
import { PasswordVisibilityToggle } from "@/components/ui/PasswordVisibilityToggle";
import { CancelIcon, SaveIcon } from "@/components/ui/PublicIcon";
import { toast } from "@/components/ui/Toast";
import { api, errorMessage } from "@/lib/api-client";

function ChangePasswordFormContent({
  onSuccess,
  onClose,
}: {
  onSuccess: () => void;
  onClose: () => void;
}) {
  const sheetClose = useSheetClose();
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!currentPassword || !newPassword || !confirmPassword) {
      setError("Vui lòng nhập đầy đủ mật khẩu hiện tại và mật khẩu mới.");
      return;
    }
    if (newPassword.length < 8) {
      setError("Mật khẩu mới cần tối thiểu 8 ký tự.");
      return;
    }
    if (!/[A-Za-z]/.test(newPassword) || !/[0-9]/.test(newPassword)) {
      setError("Mật khẩu mới cần bao gồm cả chữ cái và chữ số.");
      return;
    }
    if (newPassword.length > 64 || new TextEncoder().encode(newPassword.normalize("NFC")).length > 72) {
      setError("Mật khẩu mới tối đa 64 ký tự.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("Mật khẩu xác nhận không khớp với mật khẩu mới.");
      return;
    }
    if (newPassword === currentPassword) {
      setError("Mật khẩu mới cần khác mật khẩu hiện tại.");
      return;
    }

    setSaving(true);
    setError(null);
    try {
      await api.post<{ ok: boolean }>("/auth/change-password", {
        currentPassword,
        newPassword,
      });
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      onSuccess();
    } catch (err) {
      setError(errorMessage(err, "Không đổi được mật khẩu. Vui lòng kiểm tra lại mật khẩu hiện tại."));
      setSaving(false);
    }
  };

  const inputType = showPassword ? "text" : "password";

  return (
    <form className="pt-form" autoComplete="off" data-form-type="other" onSubmit={(e) => void submit(e)} noValidate>
      <Field label="Mật khẩu hiện tại" htmlFor="admin-cp-current">
        <input
          id="admin-cp-current"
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
      <Field label="Mật khẩu mới" htmlFor="admin-cp-new">
        <input
          id="admin-cp-new"
          type={inputType}
          autoComplete="off"
          spellCheck={false}
          autoCorrect="off"
          autoCapitalize="off"
          data-lpignore="true"
          data-1p-ignore="true"
          data-password-field="true"
          minLength={8}
          placeholder="Tối thiểu 8 ký tự, gồm chữ và số"
          value={newPassword}
          onChange={(e) => {
            setNewPassword(e.target.value);
            if (error) setError(null);
          }}
          required
        />
      </Field>
      <Field label="Xác nhận mật khẩu" htmlFor="admin-cp-confirm">
        <input
          id="admin-cp-confirm"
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
        label="Hiện mật khẩu"
        style={{
          display: "inline-flex",
          alignItems: "center",
          gap: 7,
          fontSize: 13,
          color: "#475569",
          cursor: "pointer",
          userSelect: "none",
        }}
      />
      <InlineError message={error} />
      <div className="pt-form-actions">
        <button type="button" className="pt-btn pt-btn-ghost is-cancel-action" onClick={sheetClose ?? onClose} disabled={saving}>
          <CancelIcon size={15} aria-hidden="true" />
          <span>Hủy</span>
        </button>
        <BusyButton
          type="submit"
          className="pt-btn pt-btn-primary"
          busy={saving}
          busyLabel="Đang cập nhật…"
          disabled={!currentPassword || !newPassword || !confirmPassword}
        >
          <SaveIcon size={15} aria-hidden="true" />
          <span>Lưu mật khẩu</span>
        </BusyButton>
      </div>
    </form>
  );
}

export default function ChangePasswordModal({
  onClose,
  onSuccessLogout,
}: {
  onClose: () => void;
  onSuccessLogout: () => Promise<void>;
}) {
  return (
    <Sheet variant="drawer" title="Đổi mật khẩu" onClose={onClose} className="pt-password-sheet">
      <ChangePasswordFormContent
        onClose={onClose}
        onSuccess={() => {
          toast.exit("Đã đổi mật khẩu, vui lòng đăng nhập lại");
          onClose();
          void onSuccessLogout();
        }}
      />
    </Sheet>
  );
}
