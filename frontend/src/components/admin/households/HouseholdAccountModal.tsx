"use client";

import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";
import { FormError, Modal } from "@/components/ui/Modal";
import { PasswordVisibilityToggle } from "@/components/ui/PasswordVisibilityToggle";
import { CancelIcon, DoneIcon, EyeIcon, PersonIcon, RefreshIcon, UnpublishIcon } from "@/components/ui/PublicIcon";
import { toast } from "@/components/ui/Toast";
import { api } from "@/lib/api-client";
import { copySensitiveWithAutoClear } from "@/lib/request-security";
import type { HouseholdRecord } from "@/types/households";

const UPPER = "ABCDEFGHJKLMNPQRSTUVWXYZ";
const LOWER = "abcdefghijkmnopqrstuvwxyz";
const DIGITS = "23456789";
const SYMBOLS = "@#$!";
const ALL_CHARS = UPPER + LOWER + DIGITS + SYMBOLS;

const WEAK_EXACT_PASSWORDS = new Set([
  "password1",
  "password123",
  "qwerty123",
  "qwertyui1",
  "abc12345",
  "abcd1234",
  "admin123",
  "admin1234",
  "htxcune1",
  "htxcune123",
  "saurieng1",
  "saurieng123",
  "nongdan1",
  "nongdan123",
]);

function csprngInt(maxExclusive: number): number {
  if (typeof crypto === "undefined" || typeof crypto.getRandomValues !== "function") {
    throw new Error("Trình duyệt không hỗ trợ bộ sinh số ngẫu nhiên mật mã học.");
  }
  const limit = Math.floor(0x100000000 / maxExclusive) * maxExclusive;
  const buf = new Uint32Array(1);
  let val = 0;
  do {
    crypto.getRandomValues(buf);
    val = buf[0];
  } while (val >= limit);
  return val % maxExclusive;
}

function pickRandomChar(charset: string): string {
  return charset[csprngInt(charset.length)];
}

/** Sinh mật khẩu ngẫu nhiên mật mã học 12 ký tự (Web Crypto CSPRNG không lệch modulo). */
function generateSecurePassword(): string {
  const chars = [
    pickRandomChar(UPPER),
    pickRandomChar(LOWER),
    pickRandomChar(DIGITS),
    pickRandomChar(SYMBOLS),
  ];
  for (let i = 4; i < 12; i += 1) {
    chars.push(pickRandomChar(ALL_CHARS));
  }
  for (let i = chars.length - 1; i > 0; i -= 1) {
    const j = csprngInt(i + 1);
    const tmp = chars[i];
    chars[i] = chars[j];
    chars[j] = tmp;
  }
  return chars.join("");
}

function compactAlphaNum(input: string): string {
  return input.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function validateIssuedPassword(
  rawPassword: string,
  context: { username: string; phone?: string | null; householdCode?: string | null; email?: string | null },
): string | null {
  const pwd = rawPassword.normalize("NFC");
  if (!pwd) {
    return "Vui lòng nhập mật khẩu ban hành.";
  }
  if (/[\s\u0000-\u001F\u007F]/.test(pwd)) {
    return "Mật khẩu không được chứa khoảng trắng.";
  }
  if (pwd.length < 8) {
    return "Mật khẩu cần tối thiểu 8 ký tự.";
  }
  if (pwd.length > 64 || new TextEncoder().encode(pwd).length > 72) {
    return "Mật khẩu tối đa 64 ký tự.";
  }
  if (!/[A-Za-z]/.test(pwd) || !/[0-9]/.test(pwd)) {
    return "Mật khẩu cần có cả chữ cái và chữ số.";
  }
  if (/(.)\1{3,}/.test(pwd) || new Set(pwd.toLowerCase()).size < 4) {
    return "Mật khẩu quá đơn giản do lặp lại ký tự nhiều lần.";
  }

  const compact = compactAlphaNum(pwd);
  if (
    WEAK_EXACT_PASSWORDS.has(compact) ||
    /^(?:1234567|12345678|123456789|1234567890|87654321|0987654321)[a-z]*$/.test(compact) ||
    /^[a-z]*(?:1234567|12345678|123456789|1234567890)$/.test(compact)
  ) {
    return "Mật khẩu quá dễ đoán, vui lòng tạo mật khẩu mạnh hơn.";
  }

  const forbiddenTokens = [
    compactAlphaNum(context.username),
    context.phone ? compactAlphaNum(context.phone) : "",
    context.householdCode ? compactAlphaNum(context.householdCode) : "",
    context.email ? compactAlphaNum(context.email.split("@")[0] ?? "") : "",
  ].filter((tok, idx) => (idx === 1 ? tok.length >= 6 : tok.length >= 4));

  if (forbiddenTokens.some((tok) => compact.includes(tok))) {
    return "Mật khẩu không được chứa tên đăng nhập, số điện thoại hoặc mã hộ.";
  }

  return null;
}

export default function HouseholdAccountModal({
  household,
  onClose,
  onIssued,
}: {
  household: HouseholdRecord;
  onClose: () => void;
  onIssued: () => void;
}) {
  const uid = useId();
  const formId = `${uid}-issue-form`;
  const pwdHintId = `${uid}-pwd-hint`;

  const usernameRef = useRef<HTMLInputElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);

  const hasExisting = Boolean(household.accountId);
  const [username, setUsername] = useState(household.accountUsername || household.phone || "");
  const [email, setEmail] = useState(household.accountEmail || "");
  const [password, setPassword] = useState(() => generateSecurePassword());
  const [passwordTouched, setPasswordTouched] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [showIssuedPassword, setShowIssuedPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [issuedResult, setIssuedResult] = useState<{
    username: string;
    password: string;
    email: string | null;
  } | null>(null);

  useEffect(() => {
    const wipe = () => {
      setPassword("");
      setIssuedResult(null);
    };
    window.addEventListener("pagehide", wipe);
    return () => {
      window.removeEventListener("pagehide", wipe);
      wipe();
    };
  }, []);

  const passwordIssue = useMemo(
    () =>
      validateIssuedPassword(password, {
        username: username.trim(),
        phone: household.phone,
        householdCode: household.code,
        email: email.trim(),
      }),
    [password, username, household.phone, household.code, email],
  );

  const submit = async (e?: FormEvent) => {
    if (e) e.preventDefault();
    if (busy) return;

    const cleanUser = username.trim().replace(/\s+/g, "");
    if (!cleanUser) {
      setError("Vui lòng nhập tên đăng nhập.");
      usernameRef.current?.focus();
      return;
    }
    if (!/^[0-9A-Za-z._-]{3,64}$/.test(cleanUser)) {
      setError("Tên đăng nhập gồm 3 đến 64 ký tự chữ, số, dấu chấm, gạch dưới hoặc gạch ngang.");
      usernameRef.current?.focus();
      return;
    }

    const cleanEmail = email.trim() ? email.trim().toLowerCase() : null;
    if (cleanEmail) {
      if (cleanEmail.length > 120 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail)) {
        setError("Địa chỉ Email Google không hợp lệ.");
        emailRef.current?.focus();
        return;
      }
      if (/(?:^nongho\.[0-9]+@gmail\.com$|\.htxcune@gmail\.com$)/i.test(cleanEmail)) {
        setError("Không dùng email tự sinh giả định. Vui lòng nhập Gmail thực tế hoặc để trống.");
        emailRef.current?.focus();
        return;
      }
    }

    const normalizedPassword = password.normalize("NFC");
    const pwdErr = validateIssuedPassword(normalizedPassword, {
      username: cleanUser,
      phone: household.phone,
      householdCode: household.code,
      email: cleanEmail,
    });
    if (pwdErr) {
      setPasswordTouched(true);
      setError(pwdErr);
      passwordRef.current?.focus();
      return;
    }

    setBusy(true);
    setError(null);
    try {
      const res = await api.post<{
        username: string;
        email: string | null;
      }>(`/households/${household.id}/issue-account`, {
        username: cleanUser,
        password: normalizedPassword,
        email: cleanEmail,
      });
      toast.success(
        hasExisting
          ? `Đã cấp lại tài khoản hộ ${household.name}`
          : `Đã cấp tài khoản hộ ${household.name}`,
      );
      setIssuedResult({
        username: res.username,
        password: normalizedPassword,
        email: res.email,
      });
      setPassword("");
      onIssued();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Không ban hành được tài khoản cho hộ nông dân này.");
    } finally {
      setBusy(false);
    }
  };

  const copyCredentials = async () => {
    if (!issuedResult) return;
    const text = [
      "PHIẾU BÀN GIAO TÀI KHOẢN CỔNG HỘ DÂN, HTX SẦU RIÊNG CƯ NÉ",
      `Chủ hộ: ${household.name}`,
      `Mã hộ: ${household.code}`,
      `Địa bàn: ${(household.villageName || `Thôn #${household.villageId}`).replace(/\s*[—–]\s*/g, ", ")}`,
      `Tên đăng nhập: ${issuedResult.username}`,
      `Mật khẩu khởi tạo: ${issuedResult.password}`,
      issuedResult.email ? `Email Google: ${issuedResult.email}` : null,
    ]
      .filter(Boolean)
      .join("\n");

    if (await copySensitiveWithAutoClear(text)) {
      toast.success("Đã sao chép phiếu bàn giao, tự xóa sau 45 giây");
    } else {
      toast.error("Không sao chép tự động được.");
    }
  };

  if (issuedResult) {
    const maskedBullets = "*".repeat(Math.min(Math.max(issuedResult.password.length, 8), 16));
    return (
      <Modal
        title="Bàn giao tài khoản"
        onClose={() => {
          setIssuedResult(null);
          onClose();
        }}
        width={500}
        footer={
          <>
            <button type="button" className="btn btn-outline" onClick={() => void copyCredentials()}>
              Sao chép phiếu
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                setIssuedResult(null);
                onClose();
              }}
            >
              <DoneIcon size={15} aria-hidden="true" />
              <span>Hoàn tất</span>
            </button>
          </>
        }
      >
        <div className="hh-acc-slip">
          <div className="hh-acc-slip-row">
            <span>Chủ hộ</span>
            <strong>{household.name}</strong>
          </div>
          <div className="hh-acc-slip-row">
            <span>Mã hộ</span>
            <strong className="is-num">{household.code}</strong>
          </div>
          <div className="hh-acc-slip-row">
            <span>Tên đăng nhập</span>
            <strong className="is-num is-accent">{issuedResult.username}</strong>
          </div>
          <div className="hh-acc-slip-row">
            <span>Mật khẩu</span>
            <span className="hh-acc-slip-pwd">
              <strong className="is-num is-pwd">
                {showIssuedPassword ? issuedResult.password : maskedBullets}
              </strong>
              <button
                type="button"
                className="hh-acc-gen-btn"
                aria-pressed={showIssuedPassword}
                onClick={() => setShowIssuedPassword((v) => !v)}
              >
                {showIssuedPassword ? <UnpublishIcon size={14} /> : <EyeIcon size={14} />}
                <span>{showIssuedPassword ? "Ẩn" : "Hiện"}</span>
              </button>
            </span>
          </div>
          {issuedResult.email && (
            <div className="hh-acc-slip-row">
              <span>Email Google</span>
              <strong className="is-num">{issuedResult.email}</strong>
            </div>
          )}
        </div>
      </Modal>
    );
  }

  const showPwdInvalid = passwordTouched && Boolean(passwordIssue);

  return (
    <Modal
      title={hasExisting ? "Cấp lại tài khoản" : "Cấp tài khoản"}
      onClose={busy ? () => undefined : onClose}
      width={500}
      footer={
        <>
          <button type="button" className="btn btn-outline is-cancel-action" onClick={onClose} disabled={busy}>
            <CancelIcon size={15} aria-hidden="true" />
            <span>Hủy</span>
          </button>
          <button type="submit" form={formId} className="btn btn-primary" disabled={busy}>
            <PersonIcon size={15} aria-hidden="true" />
            <span>{busy ? "Đang xử lý…" : hasExisting ? "Cấp lại tài khoản" : "Cấp tài khoản"}</span>
          </button>
        </>
      }
    >
      <form
        id={formId}
        autoComplete="off"
        data-form-type="other"
        noValidate
        onSubmit={(e) => void submit(e)}
      >
        <div className="admin-detail-list-card" style={{ marginBottom: 14 }}>
          <div className="admin-detail-list-row">
            <span className="admin-detail-list-label">Chủ hộ</span>
            <div className="admin-detail-list-value">{household.name}</div>
          </div>
          <div className="admin-detail-list-row">
            <span className="admin-detail-list-label">Mã hộ</span>
            <div className="admin-detail-list-value is-code">{household.code}</div>
          </div>
        </div>

        <div className="form-group">
          <label htmlFor="issue-acc-username">Tên đăng nhập</label>
          <input
            ref={usernameRef}
            id="issue-acc-username"
            name="issued_username"
            className="form-input hh-acc-num-input"
            autoComplete="off"
            spellCheck={false}
            autoCorrect="off"
            autoCapitalize="none"
            data-lpignore="true"
            data-1p-ignore="true"
            maxLength={64}
            value={username}
            disabled={busy}
            onChange={(e) => {
              setUsername(e.target.value);
              if (error) setError(null);
            }}
            placeholder="Số điện thoại chủ hộ"
          />
        </div>

        <div className="form-group">
          <label htmlFor="issue-acc-email">Email Google</label>
          <input
            ref={emailRef}
            id="issue-acc-email"
            name="issued_email"
            type="email"
            className="form-input"
            autoComplete="off"
            spellCheck={false}
            autoCorrect="off"
            autoCapitalize="none"
            data-lpignore="true"
            data-1p-ignore="true"
            maxLength={120}
            value={email}
            disabled={busy}
            onChange={(e) => {
              setEmail(e.target.value);
              if (error) setError(null);
            }}
            placeholder="Để trống nếu chủ hộ chưa có Gmail"
          />
        </div>

        <div className="form-group" style={{ marginBottom: 0 }}>
          <div className="hh-acc-pwd-head">
            <label htmlFor="issue-acc-password">Mật khẩu khởi tạo</label>
            <button
              type="button"
              className="hh-acc-gen-btn"
              disabled={busy}
              onClick={() => {
                setPassword(generateSecurePassword());
                setPasswordTouched(false);
                setError(null);
              }}
            >
              <RefreshIcon size={13} aria-hidden="true" />
              <span>Tạo mới</span>
            </button>
          </div>

          <input
            ref={passwordRef}
            id="issue-acc-password"
            name="issued_password"
            type={showPassword ? "text" : "password"}
            className="form-input hh-acc-pwd-input"
            autoComplete="off"
            spellCheck={false}
            autoCorrect="off"
            autoCapitalize="none"
            data-lpignore="true"
            data-1p-ignore="true"
            data-form-type="other"
            data-password-field="true"
            minLength={8}
            maxLength={64}
            aria-invalid={showPwdInvalid}
            aria-describedby={pwdHintId}
            value={password}
            disabled={busy}
            onChange={(e) => {
              const next = e.target.value;
              setPassword(next);
              if (error) setError(null);
            }}
            onBlur={() => setPasswordTouched(true)}
            placeholder="Nhập hoặc tạo mật khẩu mới"
          />

          <div className="hh-acc-pwd-foot">
            <span
              id={pwdHintId}
              className={`hh-acc-pwd-hint${showPwdInvalid ? " is-err" : !passwordIssue ? " is-ok" : ""}`}
            >
              {showPwdInvalid ? passwordIssue : "Tối thiểu 8 ký tự chữ và số"}
            </span>

            <PasswordVisibilityToggle
              className="hh-acc-show-pwd"
              checked={showPassword}
              onChange={setShowPassword}
              label="Hiện mật khẩu"
            />
          </div>
        </div>

        <FormError message={error} />
      </form>
    </Modal>
  );
}
