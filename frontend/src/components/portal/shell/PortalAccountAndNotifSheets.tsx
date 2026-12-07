"use client";

import dynamic from "next/dynamic";
import Image from "next/image";
import Link from "next/link";
import { type ChangeEvent, FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { AccountProfileHero } from "@/components/ui/AccountProfileHero";
import { Mail, PublicIcon } from "@/components/ui/PublicIcon";
import { DetailArrowIcon } from "@/components/ui/DetailArrowIcon";
import { ConfirmDialog } from "@/components/ui/Modal";
import { toast } from "@/components/ui/Toast";
import {
  invalidateQueries,
  NOTIFICATIONS_PATH,
  optimisticMarkNotificationRead,
  portalPath,
} from "@/hooks/use-portal";
import { api, errorMessage } from "@/lib/api-client";
import { resetOverlayHistoryOnRouteLeave, usePersistedState } from "@/lib/back-navigation";
import { INTRO_PATH } from "@/lib/routes";
import type { AppNotification, PortalOverview, PortalProfile } from "@/types/portal";
import { formatDate, formatTime, groupNotificationsByDay } from "@/utils/format";
import { usePortalLang } from "../i18n";
import { RadialPngIcon } from "../RadialIcons";
import { BusyButton, InlineError } from "../shared/controls";
import { uploadPortalFile, validatePickedFile } from "../shared/media";
import {
  DrawerSummaryFooter,
  EmptyState,
  Field,
  Sheet,
  StateBlock,
  useIsDesktopViewport,
  useSheetClose,
} from "../ui";
import {
  formatHouseholdLocation,
  isSecurityWarningNotification,
  portalNotificationCategory,
  resolveNotificationIcon,
  resolvePortalActionLabel,
} from "./portal-shell-helpers";

const AvatarCropSheet = dynamic(() => import("@/components/ui/AvatarCropSheet"), { ssr: false });

function DrawerCloseCta({ label }: { label: string }) {
  const close = useSheetClose();
  return (
    <button
      type="button"
      className="pt-drawer-cta"
      onClick={() => close?.()}
    >
      <span>{label}</span>
    </button>
  );
}

export function PortalProfileDrawerSheet({
  profile,
  overview,
  displayName,
  initials,
  avatarUrl,
  linkedEmail,
  twoFactorEnabled,
  onAvatarOverrideChange,
  onClose,
  onOpenTwoFactor,
  onOpenSessions,
  onOpenEditAccount,
  onOpenChangePassword,
  onLogout,
}: {
  profile: PortalProfile | null | undefined;
  overview: PortalOverview | null | undefined;
  displayName: string;
  initials: string;
  avatarUrl: string | null;
  linkedEmail: string | null;
  twoFactorEnabled: boolean;
  onAvatarOverrideChange: (nextUrl: string | null) => void;
  onClose: () => void;
  onOpenTwoFactor: () => void;
  onOpenSessions: () => void;
  onOpenEditAccount: () => void;
  onOpenChangePassword: () => void;
  onLogout: () => void;
}) {
  const { lang, setLang, t } = usePortalLang();
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [loadingAdjustFile, setLoadingAdjustFile] = useState(false);
  const [avatarError, setAvatarError] = useState<string | null>(null);
  const [pendingAvatarFile, setPendingAvatarFile] = useState<File | null>(null);
  const [confirmRemoveAvatar, setConfirmRemoveAvatar] = useState(false);
  const [savingConsent, setSavingConsent] = useState(false);
  const [consentError, setConsentError] = useState<string | null>(null);
  const [localConsentOverride, setLocalConsentOverride] = useState<boolean | undefined>(undefined);
  const [revealedCccd, setRevealedCccd] = useState<string | null>(null);
  const [loadingCccd, setLoadingCccd] = useState(false);
  const avatarInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const clearSensitiveCccd = () => {
      setRevealedCccd(null);
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") clearSensitiveCccd();
    };
    window.addEventListener("pagehide", clearSensitiveCccd);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("pagehide", clearSensitiveCccd);
      document.removeEventListener("visibilitychange", onVisibility);
      clearSensitiveCccd();
    };
  }, []);

  const handleToggleRevealCccd = async () => {
    if (loadingCccd) return;
    if (revealedCccd) {
      setRevealedCccd(null);
      return;
    }
    setLoadingCccd(true);
    try {
      const res = await api.post<{ cccd: string | null }>("/portal/profile/reveal-cccd");
      if (res.cccd) {
        setRevealedCccd(res.cccd);
      } else {
        toast.error(t("Chưa có dữ liệu CCCD đầy đủ."));
      }
    } catch (err) {
      toast.error(errorMessage(err, "Không thể tải số CCCD đầy đủ. Vui lòng thử lại."));
    } finally {
      setLoadingCccd(false);
    }
  };

  const profHousehold = profile?.household ?? overview?.household;
  const publicTraceConsent =
    localConsentOverride !== undefined ? localConsentOverride : Boolean(profile?.household?.publicTraceConsent);

  const handleAvatarChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || uploadingAvatar) return;

    const validationError = validatePickedFile(file);
    if (validationError) {
      setAvatarError(validationError);
      return;
    }

    setAvatarError(null);
    setPendingAvatarFile(file);
  };

  const handleOpenAdjustCurrentAvatar = async () => {
    if (!avatarUrl || uploadingAvatar || loadingAdjustFile) return;
    setLoadingAdjustFile(true);
    setAvatarError(null);
    try {
      const res = await fetch(avatarUrl, { credentials: "include" });
      if (!res.ok) throw new Error("Không thể tải ảnh đại diện hiện tại để căn chỉnh.");
      const blob = await res.blob();
      const mime = blob.type && blob.type.startsWith("image/") ? blob.type : "image/jpeg";
      const ext = mime === "image/webp" ? "webp" : mime === "image/png" ? "png" : "jpg";
      setPendingAvatarFile(new File([blob], `avatar-hien-tai.${ext}`, { type: mime, lastModified: Date.now() }));
    } catch (err) {
      setAvatarError(errorMessage(err, "Không thể mở ảnh đại diện hiện tại để căn chỉnh."));
    } finally {
      setLoadingAdjustFile(false);
    }
  };

  const handleConfirmCroppedAvatar = async (croppedFile: File) => {
    if (uploadingAvatar) return;
    setUploadingAvatar(true);
    setAvatarError(null);
    try {
      const attachmentId = await uploadPortalFile(croppedFile, "avatar");
      const saved = await api.patch<{ avatarUrl: string | null }>("/portal/profile/avatar", {
        avatarId: attachmentId,
      });
      onAvatarOverrideChange(saved.avatarUrl);
      setPendingAvatarFile(null);
      invalidateQueries(portalPath("profile"));
      invalidateQueries(portalPath("overview"));
      toast.success(t("Đã cập nhật ảnh đại diện"));
    } catch (err) {
      setAvatarError(errorMessage(err, "Không thể tải ảnh đại diện lên. Vui lòng thử lại."));
    } finally {
      setUploadingAvatar(false);
    }
  };

  const handleRemoveAvatar = async () => {
    if (uploadingAvatar || !avatarUrl) return;
    setUploadingAvatar(true);
    setAvatarError(null);
    try {
      await api.patch<{ avatarUrl: string | null }>("/portal/profile/avatar", { avatarId: null });
      onAvatarOverrideChange(null);
      setConfirmRemoveAvatar(false);
      invalidateQueries(portalPath("profile"));
      invalidateQueries(portalPath("overview"));
      toast.success(t("Đã gỡ ảnh đại diện"));
    } catch (err) {
      setAvatarError(errorMessage(err, "Không thể gỡ ảnh đại diện."));
    } finally {
      setUploadingAvatar(false);
    }
  };

  const handleToggleTraceConsent = async (next: boolean) => {
    if (savingConsent) return;
    setSavingConsent(true);
    setConsentError(null);
    try {
      const saved = await api.patch<{ publicTraceConsent: boolean }>("/portal/profile/trace-consent", {
        publicTraceConsent: next,
      });
      setLocalConsentOverride(saved.publicTraceConsent);
      invalidateQueries(portalPath("profile"));
      toast.success(
        saved.publicTraceConsent
          ? t("Đã bật hiển thị công khai ảnh và tên hộ")
          : t("Đã tắt hiển thị công khai ảnh"),
      );
    } catch (err) {
      setConsentError(errorMessage(err, "Không thể cập nhật tùy chọn hiển thị công khai."));
    } finally {
      setSavingConsent(false);
    }
  };

  return (
    <Sheet
      variant="drawer"
      title={t("Thông tin tài khoản")}
      onClose={onClose}
      className="pt-profile-sheet"
    >
      <div id="portal-profile-dropdown" className="pt-profile-sheet-content">
        <input
          ref={avatarInputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          onChange={handleAvatarChange}
          style={{ display: "none" }}
          aria-hidden="true"
          tabIndex={-1}
        />

        {pendingAvatarFile && (
          <AvatarCropSheet
            key={`${pendingAvatarFile.name}-${pendingAvatarFile.size}-${pendingAvatarFile.lastModified}`}
            file={pendingAvatarFile}
            displayName={displayName}
            pending={uploadingAvatar}
            externalError={avatarError}
            labels={{
              title: t("Căn chỉnh ảnh đại diện"),
              hint: t("Kéo ảnh để chọn góc hiển thị đẹp nhất, bấm hoặc nhấn giữ nút cộng trừ để thu phóng."),
              zoomLabel: t("Thu phóng"),
              zoomOutLabel: t("Thu nhỏ ảnh"),
              zoomInLabel: t("Phóng to ảnh"),
              resetLabel: t("Đặt lại"),
              reselectLabel: t("Chọn ảnh khác"),
              removeLabel: t("Xóa ảnh"),
              cancelLabel: t("Hủy"),
              confirmLabel: t("Lưu ảnh đại diện"),
              busyLabel: t("Đang xử lý…"),
            }}
            onReselect={() => avatarInputRef.current?.click()}
            onRequestRemove={
              avatarUrl
                ? () => {
                    if (!uploadingAvatar) {
                      setPendingAvatarFile(null);
                      setConfirmRemoveAvatar(true);
                    }
                  }
                : undefined
            }
            onCancel={() => {
              if (!uploadingAvatar) {
                setPendingAvatarFile(null);
                setAvatarError(null);
              }
            }}
            onConfirm={handleConfirmCroppedAvatar}
          />
        )}

        <AccountProfileHero
          displayName={displayName}
          initials={initials}
          avatarUrl={avatarUrl}
          uploadingAvatar={uploadingAvatar}
          adjustingAvatar={loadingAdjustFile}
          publicConsent={publicTraceConsent}
          savingConsent={savingConsent}
          addAvatarLabel={t("Thêm ảnh đại diện")}
          changeAvatarLabel={t("Đổi ảnh đại diện")}
          uploadingAvatarLabel={t("Đang tải ảnh…")}
          publicConsentLabel={t("Hiển thị công khai ảnh")}
          publicConsentActiveLabel={t("Đang công khai ảnh")}
          savingConsentLabel={t("Đang lưu…")}
          adjustAvatarLabel={t("Chỉnh ảnh")}
          adjustingAvatarLabel={t("Đang mở…")}
          stageAriaLabel={t("Tải lên hoặc đổi ảnh đại diện hộ")}
          onPickAvatar={() => avatarInputRef.current?.click()}
          onTogglePublicConsent={() => void handleToggleTraceConsent(!publicTraceConsent)}
          onAdjustAvatar={() => void handleOpenAdjustCurrentAvatar()}
        />

        {confirmRemoveAvatar && (
          <ConfirmDialog
            title={t("Xóa ảnh đại diện")}
            message={t("Xác nhận xóa ảnh đại diện hiện tại của hộ nông dân?")}
            confirmLabel={t("Xóa ảnh")}
            cancelLabel={t("Hủy")}
            danger
            pending={uploadingAvatar}
            error={avatarError}
            onConfirm={() => void handleRemoveAvatar()}
            onClose={() => {
              if (!uploadingAvatar) setConfirmRemoveAvatar(false);
            }}
          />
        )}

        <div className="pt-profile-body">
          {avatarError && <InlineError message={avatarError} />}
          {consentError && <InlineError message={consentError} />}

          <section className="pt-profile-section">
            <h3 className="pt-profile-section-title">{t("Thông tin cá nhân")}</h3>
            <div className="pt-profile-details">
              <div className="pt-profile-row">
                <RadialPngIcon src="/qr-code.png" size={22} className="pt-profile-icon" />
                <div className="pt-profile-row-content">
                  <span className="pt-profile-label">{t("Mã hộ")}</span>
                  <strong className="pt-profile-val" data-no-translate={profHousehold?.code ? "true" : undefined}>
                    {profHousehold?.code || t("Chưa cập nhật")}
                  </strong>
                </div>
              </div>

              <div className="pt-profile-row">
                <RadialPngIcon
                  src={publicTraceConsent ? "/unlock.png" : "/lock.png"}
                  size={21}
                  className="pt-profile-icon"
                />
                <div className="pt-profile-row-content">
                  <span className="pt-profile-label">{t("Hiển thị công khai ảnh")}</span>
                  <strong className={`pt-profile-val ${publicTraceConsent ? "is-tone-ok" : ""}`.trim()}>
                    {publicTraceConsent ? t("Đang bật trên hồ sơ QR") : t("Đang ẩn mặc định")}
                  </strong>
                </div>
              </div>

              <div className="pt-profile-row">
                <RadialPngIcon src="/call.png" size={23} className="pt-profile-icon" />
                <div className="pt-profile-row-content">
                  <span className="pt-profile-label">{t("Số điện thoại")}</span>
                  <strong className="pt-profile-val" data-no-translate="true">
                    {profHousehold?.phone || t("Chưa cập nhật")}
                  </strong>
                </div>
              </div>

              <div className="pt-profile-row">
                <span className="pt-profile-icon" aria-hidden="true">
                  <Mail size={20} />
                </span>
                <div className="pt-profile-row-content">
                  <span className="pt-profile-label">{t("Email liên kết Google")}</span>
                  <strong className="pt-profile-val" data-no-translate={linkedEmail ? "true" : undefined}>
                    {linkedEmail || t("Chưa liên kết")}
                  </strong>
                </div>
              </div>

              {profile?.household?.cccdMasked && (
                <button
                  type="button"
                  className="pt-profile-row is-interactive"
                  onClick={() => void handleToggleRevealCccd()}
                  disabled={loadingCccd}
                  aria-pressed={Boolean(revealedCccd)}
                  title={revealedCccd ? t("Ẩn số") : t("Xem đủ số")}
                >
                  <RadialPngIcon src="/id-card.png" size={23} className="pt-profile-icon" />
                  <div className="pt-profile-row-content">
                    <span className="pt-profile-label">{t("CCCD chủ hộ")}</span>
                    <strong className="pt-profile-val" data-no-translate="true">
                      {loadingCccd ? t("Đang mở…") : revealedCccd || profile.household.cccdMasked}
                    </strong>
                  </div>
                </button>
              )}

              <div className="pt-profile-row">
                <RadialPngIcon src="/placeholder.png" size={23} className="pt-profile-icon" />
                <div className="pt-profile-row-content">
                  <span className="pt-profile-label">{t("Địa bàn")}</span>
                  <strong className="pt-profile-val">
                    {formatHouseholdLocation(profHousehold?.villageName, profHousehold?.communeLocation)}
                  </strong>
                </div>
              </div>

              {profHousehold?.villageLeader && (
                <div className="pt-profile-row">
                  <RadialPngIcon src="/leader.png" size={23} className="pt-profile-icon" />
                  <div className="pt-profile-row-content">
                    <span className="pt-profile-label">{t("Trưởng thôn")}</span>
                    <strong className="pt-profile-val" data-no-translate="true">{profHousehold.villageLeader}</strong>
                  </div>
                </div>
              )}

              <div className="pt-profile-row">
                <RadialPngIcon src="/scale.png" size={23} className="pt-profile-icon" />
                <div className="pt-profile-row-content">
                  <span className="pt-profile-label">{t("Quy mô vườn")}</span>
                  <strong className="pt-profile-val">
                    {profHousehold?.plotCount ?? 0} {t("thửa")},{" "}
                    {(profHousehold?.areaHa ?? 0).toLocaleString("vi-VN", { maximumFractionDigits: 2 })} ha
                  </strong>
                </div>
              </div>
            </div>
          </section>

          <section className="pt-profile-section">
            <h3 className="pt-profile-section-title">{t("Tài khoản và bảo mật")}</h3>
            <div className="pt-profile-action-card">
              <div className="pt-profile-lang-row" role="group" aria-label={t("Ngôn ngữ")}>
                <span className="pt-profile-action-icon" aria-hidden="true">
                  <RadialPngIcon src="/language.png" size={22} />
                </span>
                <span className="pt-profile-action-title">{t("Ngôn ngữ")}</span>
                <div className="pt-lang-seg" data-no-translate translate="no">
                  <button
                    type="button"
                    className={`pt-lang-seg-btn ${lang === "vi" ? "is-active" : ""}`}
                    onClick={() => setLang("vi")}
                    aria-pressed={lang === "vi"}
                  >
                    Tiếng Việt
                  </button>
                  <button
                    type="button"
                    className={`pt-lang-seg-btn ${lang === "en" ? "is-active" : ""}`}
                    onClick={() => setLang("en")}
                    aria-pressed={lang === "en"}
                  >
                    English
                  </button>
                  <button
                    type="button"
                    className={`pt-lang-seg-btn ${lang === "zh" ? "is-active" : ""}`}
                    onClick={() => setLang("zh")}
                    aria-pressed={lang === "zh"}
                  >
                    中文
                  </button>
                </div>
              </div>

              <button
                type="button"
                className="pt-profile-intro-btn"
                onClick={onOpenTwoFactor}
              >
                <span className="pt-profile-action-icon" aria-hidden="true">
                  <RadialPngIcon src="/face-id.png" size={22} />
                </span>
                <span className="pt-profile-action-title">
                  {twoFactorEnabled ? t("Xác thực 2 lớp (OTP) - Đang bật") : t("Xác thực 2 lớp (OTP)")}
                </span>
                <DetailArrowIcon size={20} className="pt-profile-intro-arrow" />
              </button>

              <button
                type="button"
                className="pt-profile-intro-btn"
                onClick={onOpenSessions}
              >
                <span className="pt-profile-action-icon" aria-hidden="true">
                  <RadialPngIcon src="/signal.png" size={22} />
                </span>
                <span className="pt-profile-action-title">{t("Phiên đăng nhập và đăng xuất từ xa")}</span>
                <DetailArrowIcon size={20} className="pt-profile-intro-arrow" />
              </button>

              <button
                type="button"
                className="pt-profile-intro-btn"
                onClick={onOpenEditAccount}
              >
                <span className="pt-profile-action-icon" aria-hidden="true">
                  <RadialPngIcon src="/update.png" size={21} />
                </span>
                <span className="pt-profile-action-title">{t("Cập nhật Email Google và Tài khoản")}</span>
                <DetailArrowIcon size={20} className="pt-profile-intro-arrow" />
              </button>

              <button
                type="button"
                className="pt-profile-intro-btn"
                onClick={onOpenChangePassword}
              >
                <span className="pt-profile-action-icon" aria-hidden="true">
                  <RadialPngIcon src="/key.png" size={22} />
                </span>
                <span className="pt-profile-action-title">{t("Đổi mật khẩu")}</span>
                <DetailArrowIcon size={20} className="pt-profile-intro-arrow" />
              </button>

              <Link
                href={INTRO_PATH}
                className="pt-profile-intro-btn"
                onClick={() => {
                  resetOverlayHistoryOnRouteLeave();
                }}
                title={t("Về trang giới thiệu HTX Cư Né")}
              >
                <span className="pt-profile-action-icon" aria-hidden="true">
                  <Image src="/newlogo.png" alt="" width={24} height={24} />
                </span>
                <span className="pt-profile-action-title">{t("Trang giới thiệu HTX")}</span>
                <DetailArrowIcon size={20} className="pt-profile-intro-arrow" />
              </Link>
            </div>
          </section>

          <button
            id="portal-logout"
            type="button"
            className="pt-profile-logout-btn"
            onClick={() => {
              onClose();
              toast.exit(t("Đã đăng xuất"));
              onLogout();
            }}
          >
            <RadialPngIcon src="/logout.png" size={20} />
            <span>{t("Đăng xuất")}</span>
          </button>
        </div>
      </div>
    </Sheet>
  );
}

export function PortalEditAccountSheet({
  initialFullName,
  linkedEmail,
  updateProfile,
  onClose,
}: {
  initialFullName: string;
  linkedEmail: string | null;
  updateProfile: (payload: { fullName?: string; email?: string | null; currentPassword?: string }) => Promise<void>;
  onClose: () => void;
}) {
  const { t } = usePortalLang();
  const [accountNameInput, setAccountNameInput] = useState(initialFullName);
  const [accountEmailInput, setAccountEmailInput] = useState(linkedEmail ?? "");
  const [accountPasswordInput, setAccountPasswordInput] = useState("");
  const [savingAccount, setSavingAccount] = useState(false);
  const [accountError, setAccountError] = useState<string | null>(null);

  const wipePassword = useCallback(() => {
    setAccountPasswordInput("");
  }, []);

  useEffect(() => {
    const onPageHide = () => {
      wipePassword();
    };
    window.addEventListener("pagehide", onPageHide);
    return () => {
      window.removeEventListener("pagehide", onPageHide);
      wipePassword();
    };
  }, [wipePassword]);

  const normalizedLinkedEmail = linkedEmail ? linkedEmail.trim().toLowerCase() : null;
  const normalizedAccountEmailInput = accountEmailInput.trim() ? accountEmailInput.trim().toLowerCase() : null;
  const accountEmailChanged = normalizedAccountEmailInput !== normalizedLinkedEmail;

  const handleClose = () => {
    wipePassword();
    onClose();
  };

  const handleSaveAccount = async (e: FormEvent) => {
    e.preventDefault();
    if (!accountNameInput.trim()) {
      setAccountError("Tên hiển thị không được để trống.");
      return;
    }
    if (accountEmailChanged && !accountPasswordInput) {
      setAccountError("Vui lòng nhập mật khẩu hiện tại để xác nhận thay đổi địa chỉ email liên kết.");
      return;
    }
    setSavingAccount(true);
    setAccountError(null);
    try {
      await updateProfile({
        fullName: accountNameInput.trim(),
        email: normalizedAccountEmailInput,
        ...(accountEmailChanged ? { currentPassword: accountPasswordInput } : {}),
      });
      wipePassword();
      invalidateQueries(portalPath("profile"), portalPath("overview"));
      onClose();
      toast.success(t("Đã lưu thông tin tài khoản"));
    } catch (err) {
      setAccountError(errorMessage(err, "Không thể cập nhật thông tin tài khoản."));
    } finally {
      setSavingAccount(false);
    }
  };

  return (
    <Sheet
      variant="drawer"
      title={t("Cập nhật Email Google và Tài khoản")}
      onClose={handleClose}
      className="pt-password-sheet"
    >
      <form className="pt-form" autoComplete="off" data-form-type="other" onSubmit={handleSaveAccount}>
        <Field label="Tên hiển thị tài khoản" htmlFor="pt-acc-name">
          <input
            id="pt-acc-name"
            type="text"
            autoComplete="off"
            value={accountNameInput}
            onChange={(e) => setAccountNameInput(e.target.value)}
            required
          />
        </Field>
        <Field label="Email liên kết đăng nhập Google" htmlFor="pt-acc-email">
          <input
            id="pt-acc-email"
            type="email"
            autoComplete="off"
            placeholder="vi-du@gmail.com"
            value={accountEmailInput}
            onChange={(e) => setAccountEmailInput(e.target.value)}
          />
        </Field>
        {accountEmailChanged && (
          <Field label="Mật khẩu hiện tại (xác nhận đổi email)" htmlFor="pt-acc-current-password">
            <input
              id="pt-acc-current-password"
              type="password"
              autoComplete="off"
              spellCheck={false}
              autoCorrect="off"
              autoCapitalize="off"
              data-lpignore="true"
              data-1p-ignore="true"
              placeholder="Nhập mật khẩu hiện tại của bạn"
              value={accountPasswordInput}
              onChange={(e) => setAccountPasswordInput(e.target.value)}
              required
            />
          </Field>
        )}
        <p className="pt-hint">
          Email này giúp bạn đăng nhập 1 chạm bằng nút <strong>Tiếp tục với Google</strong> trên màn hình đăng nhập. Các thông tin pháp lý hộ canh tác (CCCD, diện tích, thửa đất) do Ban quản trị HTX thiết lập và quản lý.
        </p>
        <InlineError message={accountError} />
        <div className="pt-form-actions">
          <button
            type="button"
            className="pt-btn pt-btn-ghost"
            onClick={handleClose}
            disabled={savingAccount}
          >
            Hủy
          </button>
          <BusyButton
            type="submit"
            className="pt-btn pt-btn-primary"
            busy={savingAccount}
            busyLabel="Đang lưu…"
          >
            Lưu thay đổi
          </BusyButton>
        </div>
      </form>
    </Sheet>
  );
}

export function PortalNotificationsDrawerSheet({
  notifItems,
  unreadNotifItems,
  readNotifItems,
  unreadCount,
  readCount: readCountProp,
  apiNotifItems,
  fallbackNotifItems,
  loading,
  error,
  selectedNotif,
  onSelectNotif,
  onOpenNotifDetail,
  onNavigateNotifTarget,
  rememberLocalReadKeys,
  onClose,
}: {
  notifItems: Array<AppNotification & { _readKey?: string }>;
  unreadNotifItems: Array<AppNotification & { _readKey?: string }>;
  readNotifItems: Array<AppNotification & { _readKey?: string }>;
  unreadCount: number;
  readCount?: number;
  apiNotifItems: AppNotification[];
  fallbackNotifItems: Array<AppNotification & { _readKey: string }>;
  loading: boolean;
  error: string | null;
  selectedNotif: AppNotification | null;
  onSelectNotif: (next: AppNotification | null) => void;
  onOpenNotifDetail: (item: AppNotification & { _readKey?: string }) => void | Promise<void>;
  onNavigateNotifTarget: (item: AppNotification) => void;
  rememberLocalReadKeys: (keys: string[]) => void;
  onClose: () => void;
}) {
  const { lang, t } = usePortalLang();
  const isDesktopDrawer = useIsDesktopViewport(760);
  const [markingAll, setMarkingAll] = useState(false);
  const [notifFilter, setNotifFilter] = usePersistedState<"unread" | "read">(
    "portal:notif-filter",
    "unread",
    (v): v is "unread" | "read" => v === "unread" || v === "read",
  );

  const readCount = typeof readCountProp === "number" ? readCountProp : readNotifItems.length;
  const visibleNotifItems = notifFilter === "unread" ? unreadNotifItems : readNotifItems;
  const selectedActionLabel = selectedNotif ? resolvePortalActionLabel(selectedNotif) : null;
  const selectedCategory = selectedNotif ? portalNotificationCategory(selectedNotif) : null;
  const selectedIcon = selectedNotif ? resolveNotificationIcon(selectedNotif) : null;
  const selectedTime = selectedNotif ? formatTime(selectedNotif.createdAt) : "";
  const selectedDate = selectedNotif ? formatDate(selectedNotif.createdAt) : "";

  const handleMarkAllRead = async () => {
    setMarkingAll(true);
    try {
      if (apiNotifItems.length === 0 && fallbackNotifItems.length > 0) {
        rememberLocalReadKeys(fallbackNotifItems.map((n) => n._readKey));
      } else {
        rememberLocalReadKeys(apiNotifItems.map((n) => `api:${n.id}`));
        optimisticMarkNotificationRead();
        await api.post("/notifications/read-all");
        invalidateQueries(NOTIFICATIONS_PATH, portalPath("overview"));
      }
      toast.success(t("Đã đánh dấu đã đọc tất cả"));
    } catch {
      // Ignore
    } finally {
      setMarkingAll(false);
    }
  };

  return (
    <Sheet
      variant="drawer"
      title={selectedNotif ? t("Chi tiết thông báo") : t("Thông báo")}
      onBack={selectedNotif ? () => onSelectNotif(null) : undefined}
      backLabel={t("Quay lại danh sách")}
      onClose={() => {
        onSelectNotif(null);
        onClose();
      }}
      className={`pt-notif-sheet ${selectedNotif ? "is-detail-open" : ""}`.trim()}
      footer={
        selectedNotif ? (
          selectedActionLabel ? (
            <DrawerSummaryFooter
              actions={
                <div className="pt-notif-detail-actions">
                  <button
                    type="button"
                    className="pt-btn pt-btn-primary"
                    onClick={() => onNavigateNotifTarget(selectedNotif)}
                  >
                    {t(selectedActionLabel)}
                  </button>
                </div>
              }
            />
          ) : undefined
        ) : (
          <DrawerSummaryFooter
            actions={
              unreadCount > 0 ? (
                <BusyButton
                  type="button"
                  className="pt-drawer-cta"
                  busy={markingAll}
                  busyLabel={t("Đang đánh dấu…")}
                  onClick={() => void handleMarkAllRead()}
                >
                  <span>{t("Đánh dấu đọc hết")}</span>
                </BusyButton>
              ) : (
                <DrawerCloseCta label={t("Đã nắm thông tin")} />
              )
            }
          />
        )
      }
    >
      {selectedNotif && selectedCategory && selectedIcon ? (
        <article className="notif-detail-surface">
          <div className="notif-detail-head">
            <span className="notif-detail-category" style={{ color: selectedCategory.color }}>
              <PublicIcon
                src={selectedIcon.src}
                size={selectedIcon.detailSize ?? 19}
                color={selectedIcon.color}
                aria-hidden="true"
              />
              <span>{t(selectedCategory.label)}</span>
            </span>
            <span className="notif-detail-timestamp" data-no-translate="true">
              {selectedTime ? `${selectedTime}, ${selectedDate}` : selectedDate}
            </span>
          </div>

          <h3
            className={`notif-detail-title ${
              isSecurityWarningNotification(selectedNotif) ? "is-danger" : ""
            }`.trim()}
          >
            {selectedNotif.title}
          </h3>

          <p className="notif-detail-body">
            {selectedNotif.body ||
              t("Thông báo từ Hợp tác xã Nông nghiệp Công nghệ cao Cư Né. Bạn có thể bấm nút bên dưới để mở trực tiếp mục liên quan.")}
          </p>
        </article>
      ) : (
        <div className="pt-stack" style={{ gap: 14 }}>
          {notifItems.length > 0 && (
            <div className="pt-notif-toolbar">
              <div className="pt-notif-filter-group">
                <button
                  type="button"
                  className={`pt-btn pt-btn-sm ${notifFilter === "unread" ? "pt-btn-primary is-active" : "pt-btn-ghost"}`}
                  aria-pressed={notifFilter === "unread"}
                  onClick={() => setNotifFilter("unread")}
                >
                  Chưa đọc ({unreadCount})
                </button>
                <button
                  type="button"
                  className={`pt-btn pt-btn-sm ${notifFilter === "read" ? "pt-btn-primary is-active" : "pt-btn-ghost"}`}
                  aria-pressed={notifFilter === "read"}
                  onClick={() => setNotifFilter("read")}
                >
                  Đã đọc ({readCount})
                </button>
              </div>
              {!isDesktopDrawer && notifFilter === "unread" && unreadCount > 0 && (
                <div className="pt-notif-action-group">
                  <BusyButton
                    type="button"
                    className="pt-btn pt-btn-ghost pt-btn-sm pt-notif-markall-btn"
                    busy={markingAll}
                    busyLabel="Đang đánh dấu…"
                    onClick={() => void handleMarkAllRead()}
                  >
                    <span>Đọc hết</span>
                  </BusyButton>
                </div>
              )}
            </div>
          )}

          <StateBlock loading={loading} error={error} variant="rows" />

          {!loading && visibleNotifItems.length === 0 && (
            <EmptyState
              icon="none"
              variant={notifItems.length > 0 && notifFilter === "read" ? "inboxRead" : "notify"}
            >
              {notifItems.length === 0
                ? t("Hiện chưa có thông báo mới nào từ HTX.")
                : notifFilter === "unread"
                  ? t("Bạn đã đọc hết tất cả thông báo.")
                  : t("Chưa có thông báo nào đã đọc.")}
            </EmptyState>
          )}

          {visibleNotifItems.length > 0 && (
            <div className="pt-notif-day-list">
              {groupNotificationsByDay(visibleNotifItems, lang).map((group) => (
                <section key={group.dayKey} className="pt-notif-day-group" aria-label={group.heading}>
                  <div className="pt-notif-day-heading" data-no-translate="true">
                    {group.heading}
                  </div>
                  <ul className="pt-notif-list">
                    {group.items.map((item) => {
                      const isUnread = !item.readAt;
                      const timeLabel = formatTime(item.createdAt);
                      const notifIcon = resolveNotificationIcon(item);
                      const isSecurity = isSecurityWarningNotification(item);
                      const category = portalNotificationCategory(item);
                      const singleLinePreview = item.body
                        ? item.body.replace(/\s+/g, " ").trim()
                        : t(category.label);
                      return (
                        <li
                          key={item.id}
                          className={`pt-notif-item ${isUnread ? "is-unread" : "is-read"} ${isSecurity ? "is-system" : ""}`.trim()}
                          role="button"
                          tabIndex={0}
                          onClick={() => void onOpenNotifDetail(item)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              void onOpenNotifDetail(item);
                            }
                          }}
                        >
                          <span
                            className={`pt-notif-lead-slot${notifIcon.isIllustration ? " is-illustration" : ""}`}
                            aria-hidden="true"
                          >
                            <PublicIcon
                              src={notifIcon.src}
                              size={notifIcon.size ?? 22}
                              color={notifIcon.color}
                              className="pt-notif-lead-icon"
                            />
                          </span>
                          <div className="pt-notif-content">
                            <div className="pt-notif-head">
                              <strong>{item.title}</strong>
                              {timeLabel && (
                                <span className="pt-notif-time" data-no-translate="true">
                                  {timeLabel}
                                </span>
                              )}
                            </div>
                            <p className="pt-notif-body">{singleLinePreview}</p>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              ))}
            </div>
          )}
        </div>
      )}
    </Sheet>
  );
}
