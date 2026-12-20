"use client";

import { type ChangeEvent, FormEvent, useRef, useState } from "react";
import { createPortal } from "react-dom";
import dynamic from "next/dynamic";
import Image from "next/image";
import Link from "next/link";
import { useAdminDesktopHeaderSlots } from "@/components/admin/AdminHeaderSlots";
import { AccountProfileHero } from "@/components/ui/AccountProfileHero";
import { ArrowLeft, CancelIcon, Mail, PublicIcon, SaveIcon } from "@/components/ui/PublicIcon";
import { useAuth } from "@/components/auth/AuthProvider";
import { AdminNotificationBell } from "@/components/admin/notifications/AdminNotificationsSheet";
import ChangePasswordModal from "@/components/admin/notifications/ChangePasswordModal";
import { RadialPngIcon } from "@/components/portal/RadialIcons";
import { BusyButton, InlineError } from "@/components/portal/shared/controls";
import { uploadPortalFile, validatePickedFile } from "@/components/portal/shared/media";
import { Field, Sheet } from "@/components/portal/ui";
import { DetailArrowIcon } from "@/components/ui/DetailArrowIcon";
import { ConfirmDialog } from "@/components/ui/Modal";
import { toast } from "@/components/ui/Toast";
import { ROLE_LABELS } from "@/constants/roles";
import { api, errorMessage } from "@/lib/api-client";
import { resetOverlayHistoryOnRouteLeave, usePersistedState } from "@/lib/back-navigation";
import { INTRO_PATH } from "@/lib/routes";

const QrScannerModal = dynamic(() => import("@/components/admin/harvest/QrScannerModal"), { ssr: false });
const AvatarCropSheet = dynamic(() => import("@/components/ui/AvatarCropSheet"), { ssr: false });
const ActiveSessionsSheet = dynamic(
  () => import("@/components/layout/UserSecuritySheets").then((m) => m.ActiveSessionsSheet),
  { ssr: false },
);
const TwoFactorSecuritySheet = dynamic(
  () => import("@/components/layout/UserSecuritySheets").then((m) => m.TwoFactorSecuritySheet),
  { ssr: false },
);

const initials = (name: string | null | undefined) =>
  (name ?? "")
    .split(/\s+/)
    .filter(Boolean)
    .slice(-2)
    .map((part) => part[0])
    .join("")
    .toUpperCase() || "HT";

export default function UserMenu({
  isZones = false,
  onBackFromZones,
  backTitle = "Quay lại trang trước",
}: {
  isZones?: boolean;
  onBackFromZones?: () => void;
  backTitle?: string;
} = {}) {
  const desktopSlots = useAdminDesktopHeaderSlots();
  const { session, logout, updateProfile, refreshSession } = useAuth();
  const [open, setOpen] = usePersistedState("admin:usermenu:open", false);
  const [scanningQr, setScanningQr] = usePersistedState("admin:usermenu:qr", false);
  const [managing2fa, setManaging2fa] = usePersistedState("admin:usermenu:2fa", false);
  const [managingSessions, setManagingSessions] = usePersistedState("admin:usermenu:sessions", false);
  const [changingPassword, setChangingPassword] = usePersistedState("admin:usermenu:password", false);
  const [editingProfile, setEditingProfile] = usePersistedState("admin:usermenu:edit-profile", false);
  const [fullNameInput, setFullNameInput] = useState(() => session?.user.fullName ?? "");
  const [emailInput, setEmailInput] = useState(() => session?.user.email ?? "");
  const [profilePasswordInput, setProfilePasswordInput] = useState("");
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [loadingAdjustFile, setLoadingAdjustFile] = useState(false);
  const [avatarError, setAvatarError] = useState<string | null>(null);
  const [pendingAvatarFile, setPendingAvatarFile] = useState<File | null>(null);
  const [confirmRemoveAvatar, setConfirmRemoveAvatar] = useState(false);
  const [avatarOverride, setAvatarOverride] = useState<{ userId: number; url: string | null } | null>(null);
  const avatarInputRef = useRef<HTMLInputElement | null>(null);

  if (!session) return null;
  const {
    id: userId,
    fullName,
    username,
    email,
    role,
    enterpriseId,
    assignedCommune,
    assignedRegion,
    coopCode,
    twoFactorEnabled,
    avatarUrl: sessionAvatarUrl,
  } = session.user;
  const effectiveAvatarUrl =
    avatarOverride && avatarOverride.userId === userId ? avatarOverride.url : (sessionAvatarUrl ?? null);
  const scopeSummary =
    role === "enterprise"
      ? enterpriseId
        ? `Doanh nghiệp mã ${enterpriseId}`
        : "Chưa gắn doanh nghiệp"
      : role === "village_officer"
        ? assignedCommune || "Xã Krông Búk"
        : role === "inspector"
          ? assignedRegion || "Tỉnh Đắk Lắk"
          : `${coopCode || "HTX-CUNE"}, HTX Cư Né`;
  const title = `${fullName} - ${ROLE_LABELS[role]}`;
  const normalizedCurrentEmail = email ? email.trim().toLowerCase() : null;
  const normalizedNextEmail = emailInput.trim() ? emailInput.trim().toLowerCase() : null;
  const emailChanged = normalizedNextEmail !== normalizedCurrentEmail;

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
    if (!effectiveAvatarUrl || uploadingAvatar || loadingAdjustFile) return;
    setLoadingAdjustFile(true);
    setAvatarError(null);
    try {
      const res = await fetch(effectiveAvatarUrl, { credentials: "include" });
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
      const saved = await api.patch<{ avatarUrl: string | null }>("/auth/profile/avatar", {
        avatarId: attachmentId,
      });
      setAvatarOverride({ userId, url: saved.avatarUrl });
      setPendingAvatarFile(null);
      void refreshSession();
      toast.success("Đã cập nhật ảnh đại diện");
    } catch (err) {
      setAvatarError(errorMessage(err, "Không thể tải ảnh đại diện lên. Vui lòng thử lại."));
    } finally {
      setUploadingAvatar(false);
    }
  };

  const handleRemoveAvatar = async () => {
    if (uploadingAvatar || !effectiveAvatarUrl) return;
    setUploadingAvatar(true);
    setAvatarError(null);
    try {
      await api.patch<{ avatarUrl: string | null }>("/auth/profile/avatar", { avatarId: null });
      setAvatarOverride({ userId, url: null });
      setConfirmRemoveAvatar(false);
      void refreshSession();
      toast.success("Đã gỡ ảnh đại diện");
    } catch (err) {
      setAvatarError(errorMessage(err, "Không thể gỡ ảnh đại diện."));
    } finally {
      setUploadingAvatar(false);
    }
  };

  const openEditProfile = () => {
    setFullNameInput(fullName);
    setEmailInput(email ?? "");
    setProfilePasswordInput("");
    setProfileError(null);
    setEditingProfile(true);
  };

  const handleSaveProfile = async (e: FormEvent) => {
    e.preventDefault();
    if (!fullNameInput.trim()) {
      setProfileError("Họ tên hiển thị không được để trống.");
      return;
    }
    if (emailChanged && !profilePasswordInput) {
      setProfileError("Vui lòng nhập mật khẩu hiện tại để xác nhận thay đổi địa chỉ email liên kết.");
      return;
    }
    setSavingProfile(true);
    setProfileError(null);
    try {
      await updateProfile({
        fullName: fullNameInput.trim(),
        email: normalizedNextEmail,
        ...(emailChanged ? { currentPassword: profilePasswordInput } : {}),
      });
      setProfilePasswordInput("");
      setEditingProfile(false);
      toast.success("Đã lưu thông tin tài khoản");
    } catch (err) {
      setProfileError(errorMessage(err, "Không thể cập nhật thông tin tài khoản."));
    } finally {
      setSavingProfile(false);
    }
  };

  const inSidebar = Boolean(desktopSlots?.sidebarUtilityEl && desktopSlots?.sidebarAccountEl);

  return (
    <>
      {inSidebar ? (
        <>
          {desktopSlots?.sidebarUtilityEl
            ? createPortal(
                <>
                  <AdminNotificationBell enabled={role !== "farmer"} variant="sidebar" />
                  {role !== "farmer" && (
                    <button
                      type="button"
                      className={`nav-item sidebar-utility-btn ${scanningQr ? "active" : ""}`}
                      title="Quét mã QR truy xuất nhanh bằng phiên đăng nhập hiện tại"
                      aria-label="Quét QR truy xuất"
                      onPointerEnter={() => void import("@/components/admin/harvest/QrScannerModal")}
                      onTouchStart={() => void import("@/components/admin/harvest/QrScannerModal")}
                      onClick={() => setScanningQr(true)}
                    >
                      <PublicIcon src="/qr-code.png" size={21} className="nav-item-icon" aria-hidden="true" />
                      <span className="nav-item-label">Quét QR</span>
                    </button>
                  )}
                </>,
                desktopSlots.sidebarUtilityEl,
              )
            : null}
          {desktopSlots?.sidebarAccountEl
            ? createPortal(
                <>
                  <div className="sidebar-group-label" aria-hidden="true">
                    Tài khoản
                  </div>
                  <button
                    type="button"
                    className={`sidebar-account-btn ${open ? "active" : ""}`}
                    aria-label={title}
                    title={title}
                    aria-haspopup="dialog"
                    aria-expanded={open}
                    onClick={() => setOpen((value) => !value)}
                  >
                    <span className="user-avatar">
                      {effectiveAvatarUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={effectiveAvatarUrl}
                          alt={fullName}
                          className="user-avatar-img"
                          loading="lazy"
                          decoding="async"
                        />
                      ) : (
                        initials(fullName)
                      )}
                    </span>
                    <span className="sidebar-account-meta">
                      <strong className="sidebar-account-name">{fullName}</strong>
                      <small className="sidebar-account-role">{ROLE_LABELS[role]}</small>
                    </span>
                  </button>
                </>,
                desktopSlots.sidebarAccountEl,
              )
            : null}
        </>
      ) : (
        <div className="user-menu">
          <AdminNotificationBell enabled={role !== "farmer"} />
          {role !== "farmer" && (
            <button
              type="button"
              className="admin-qr-btn"
              title="Quét mã QR truy xuất nhanh bằng phiên đăng nhập hiện tại"
              aria-label="Quét QR truy xuất"
              onPointerEnter={() => void import("@/components/admin/harvest/QrScannerModal")}
              onTouchStart={() => void import("@/components/admin/harvest/QrScannerModal")}
              onClick={() => setScanningQr(true)}
            >
              <PublicIcon src="/qr-code.png" size={17} />
              <span className="admin-qr-label">Quét QR</span>
            </button>
          )}
          {isZones && (
            <button
              className="header-avatar header-zones-back"
              type="button"
              aria-label={backTitle}
              title={backTitle}
              onClick={() => {
                setOpen(false);
                onBackFromZones?.();
              }}
            >
              <ArrowLeft size={20} />
            </button>
          )}
          <button
            className={`header-avatar header-avatar-account ${open ? "is-active" : ""}`}
            type="button"
            aria-label={title}
            title={title}
            aria-haspopup="dialog"
            aria-expanded={open}
            onClick={() => setOpen((value) => !value)}
          >
            <span className="user-avatar">
              {effectiveAvatarUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={effectiveAvatarUrl}
                  alt={fullName}
                  className="user-avatar-img"
                  loading="lazy"
                  decoding="async"
                />
              ) : (
                initials(fullName)
              )}
            </span>
          </button>
        </div>
      )}

      {open && (
        <Sheet
          variant="drawer"
          title="Thông tin tài khoản"
          onClose={() => setOpen(false)}
          className="pt-profile-sheet"
        >
          <div className="pt-profile-sheet-content">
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
                displayName={fullName}
                pending={uploadingAvatar}
                externalError={avatarError}
                onReselect={() => avatarInputRef.current?.click()}
                onRequestRemove={
                  effectiveAvatarUrl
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
              displayName={fullName}
              initials={initials(fullName)}
              avatarUrl={effectiveAvatarUrl}
              uploadingAvatar={uploadingAvatar}
              adjustingAvatar={loadingAdjustFile}
              showPublicConsent={false}
              addAvatarLabel="Thêm ảnh đại diện"
              changeAvatarLabel="Đổi ảnh đại diện"
              uploadingAvatarLabel="Đang tải ảnh…"
              adjustAvatarLabel="Chỉnh ảnh"
              adjustingAvatarLabel="Đang mở…"
              stageAriaLabel="Tải lên hoặc đổi ảnh đại diện tài khoản"
              onPickAvatar={() => avatarInputRef.current?.click()}
              onAdjustAvatar={() => void handleOpenAdjustCurrentAvatar()}
            />

            {confirmRemoveAvatar && (
              <ConfirmDialog
                title="Xóa ảnh đại diện"
                message="Xác nhận xóa ảnh đại diện hiện tại của tài khoản?"
                confirmLabel="Xóa ảnh"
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

              <section className="pt-profile-section">
                <h3 className="pt-profile-section-title">Thông tin cá nhân</h3>
                <div className="pt-profile-details">
                  <div className="pt-profile-row">
                    <RadialPngIcon src="/id-card.png" size={22} className="pt-profile-icon" />
                    <div className="pt-profile-row-content">
                      <span className="pt-profile-label">Tên đăng nhập</span>
                      <strong className="pt-profile-val">{username}</strong>
                    </div>
                  </div>

                  <div className="pt-profile-row">
                    <RadialPngIcon src="/leader.png" size={22} className="pt-profile-icon" />
                    <div className="pt-profile-row-content">
                      <span className="pt-profile-label">Vai trò</span>
                      <strong className="pt-profile-val">{ROLE_LABELS[role]}</strong>
                    </div>
                  </div>

                  <div className="pt-profile-row">
                    <RadialPngIcon src="/location-pin.png" size={22} className="pt-profile-icon" />
                    <div className="pt-profile-row-content">
                      <span className="pt-profile-label">Phạm vi quản lý</span>
                      <strong className="pt-profile-val">{scopeSummary}</strong>
                    </div>
                  </div>

                  <div className="pt-profile-row">
                    <span className="pt-profile-icon" aria-hidden="true">
                      <Mail size={20} />
                    </span>
                    <div className="pt-profile-row-content">
                      <span className="pt-profile-label">Email Google</span>
                      <strong className="pt-profile-val">{email || "Chưa liên kết"}</strong>
                    </div>
                  </div>

                  <div className="pt-profile-row">
                    <RadialPngIcon src="/face-id.png" size={22} className="pt-profile-icon" />
                    <div className="pt-profile-row-content">
                      <span className="pt-profile-label">Xác thực 2 lớp</span>
                      <strong className={`pt-profile-val ${twoFactorEnabled ? "is-tone-ok" : ""}`.trim()}>
                        {twoFactorEnabled ? "Đang bật" : "Chưa bật"}
                      </strong>
                    </div>
                  </div>
                </div>
              </section>

              <section className="pt-profile-section">
                <h3 className="pt-profile-section-title">Bảo mật tài khoản</h3>
                <div className="pt-profile-action-card">
                  <button
                    type="button"
                    className="pt-profile-intro-btn"
                    onClick={() => setManaging2fa(true)}
                  >
                    <span className="pt-profile-action-icon" aria-hidden="true">
                      <RadialPngIcon src="/face-id.png" size={22} />
                    </span>
                    <span className="pt-profile-action-title">Xác thực 2 lớp</span>
                    <DetailArrowIcon size={20} className="pt-profile-intro-arrow" />
                  </button>

                  <button
                    type="button"
                    className="pt-profile-intro-btn"
                    onClick={() => setManagingSessions(true)}
                  >
                    <span className="pt-profile-action-icon" aria-hidden="true">
                      <RadialPngIcon src="/signal.png" size={22} />
                    </span>
                    <span className="pt-profile-action-title">Phiên đăng nhập</span>
                    <DetailArrowIcon size={20} className="pt-profile-intro-arrow" />
                  </button>

                  <button
                    type="button"
                    className="pt-profile-intro-btn"
                    onClick={openEditProfile}
                  >
                    <span className="pt-profile-action-icon" aria-hidden="true">
                      <RadialPngIcon src="/edit.png" size={22} />
                    </span>
                    <span className="pt-profile-action-title">Cập nhật hồ sơ</span>
                    <DetailArrowIcon size={20} className="pt-profile-intro-arrow" />
                  </button>

                  <button
                    type="button"
                    className="pt-profile-intro-btn"
                    onClick={() => setChangingPassword(true)}
                  >
                    <span className="pt-profile-action-icon" aria-hidden="true">
                      <RadialPngIcon src="/key.png" size={22} />
                    </span>
                    <span className="pt-profile-action-title">Đổi mật khẩu</span>
                    <DetailArrowIcon size={20} className="pt-profile-intro-arrow" />
                  </button>

                  <Link
                    href={INTRO_PATH}
                    className="pt-profile-intro-btn"
                    onClick={() => {
                      resetOverlayHistoryOnRouteLeave();
                    }}
                    title="Về trang giới thiệu HTX Cư Né"
                  >
                    <span className="pt-profile-action-icon" aria-hidden="true">
                      <Image src="/logo/newlogo.png" alt="" width={24} height={24} />
                    </span>
                    <span className="pt-profile-action-title">Trang giới thiệu HTX</span>
                    <DetailArrowIcon size={20} className="pt-profile-intro-arrow" />
                  </Link>
                </div>
              </section>

              <button
                id="logout-button"
                type="button"
                className="pt-profile-logout-btn"
                onClick={() => {
                  setOpen(false);
                  toast.exit("Đã đăng xuất");
                  void logout();
                }}
              >
                <RadialPngIcon src="/logout.png" size={20} />
                <span>Đăng xuất</span>
              </button>
            </div>
          </div>
        </Sheet>
      )}

      {editingProfile && (
        <Sheet
          variant="drawer"
          title="Cập nhật tài khoản"
          onClose={() => {
            setProfilePasswordInput("");
            setEditingProfile(false);
          }}
          className="pt-password-sheet"
        >
          <form className="pt-form" autoComplete="off" data-form-type="other" onSubmit={handleSaveProfile}>
            <Field label="Họ tên hiển thị" htmlFor="um-fullname">
              <input
                id="um-fullname"
                type="text"
                autoComplete="off"
                value={fullNameInput}
                onChange={(e) => setFullNameInput(e.target.value)}
                required
              />
            </Field>
            <Field label="Email Google" htmlFor="um-email">
              <input
                id="um-email"
                type="email"
                autoComplete="off"
                placeholder="vi-du@gmail.com"
                value={emailInput}
                onChange={(e) => setEmailInput(e.target.value)}
              />
            </Field>
            {emailChanged && (
              <Field label="Mật khẩu hiện tại" htmlFor="um-current-password">
                <input
                  id="um-current-password"
                  type="password"
                  autoComplete="off"
                  spellCheck={false}
                  autoCorrect="off"
                  autoCapitalize="off"
                  data-lpignore="true"
                  data-1p-ignore="true"
                  placeholder="Nhập mật khẩu"
                  value={profilePasswordInput}
                  onChange={(e) => setProfilePasswordInput(e.target.value)}
                  required
                />
              </Field>
            )}
            <InlineError message={profileError} />
            <div className="pt-form-actions">
              <button
                type="button"
                className="pt-btn pt-btn-ghost is-cancel-action"
                onClick={() => {
                  setProfilePasswordInput("");
                  setEditingProfile(false);
                }}
                disabled={savingProfile}
              >
                <CancelIcon size={15} aria-hidden="true" />
                <span>Hủy</span>
              </button>
              <BusyButton
                type="submit"
                className="pt-btn pt-btn-primary"
                busy={savingProfile}
                busyLabel="Đang lưu…"
              >
                <SaveIcon size={15} aria-hidden="true" />
                <span>Lưu thay đổi</span>
              </BusyButton>
            </div>
          </form>
        </Sheet>
      )}

      {changingPassword && (
        <ChangePasswordModal
          onClose={() => setChangingPassword(false)}
          onSuccessLogout={async () => {
            setChangingPassword(false);
            setOpen(false);
            await logout();
          }}
        />
      )}

      {managing2fa && (
        <TwoFactorSecuritySheet
          enabled={Boolean(twoFactorEnabled)}
          onClose={() => setManaging2fa(false)}
          onChanged={refreshSession}
        />
      )}

      {managingSessions && (
        <ActiveSessionsSheet
          onClose={() => setManagingSessions(false)}
          onRevokedCurrent={async () => {
            setManagingSessions(false);
            setOpen(false);
            await logout();
          }}
        />
      )}

      {scanningQr && <QrScannerModal onClose={() => setScanningQr(false)} />}
    </>
  );
}
