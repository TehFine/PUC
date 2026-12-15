"use client";

import { Camera, PublicIcon } from "@/components/ui/PublicIcon";

export interface AccountProfileHeroProps {
  displayName: string;
  initials: string;
  avatarUrl: string | null;
  uploadingAvatar: boolean;
  adjustingAvatar?: boolean;
  showPublicConsent?: boolean;
  publicConsent?: boolean;
  savingConsent?: boolean;
  addAvatarLabel: string;
  changeAvatarLabel: string;
  uploadingAvatarLabel: string;
  publicConsentLabel?: string;
  publicConsentActiveLabel?: string;
  savingConsentLabel?: string;
  adjustAvatarLabel: string;
  adjustingAvatarLabel?: string;
  stageAriaLabel: string;
  onPickAvatar: () => void;
  onTogglePublicConsent?: () => void;
  onAdjustAvatar: () => void;
}

export function AccountProfileHero({
  displayName,
  initials,
  avatarUrl,
  uploadingAvatar,
  adjustingAvatar = false,
  showPublicConsent = true,
  publicConsent = false,
  savingConsent = false,
  addAvatarLabel,
  changeAvatarLabel,
  uploadingAvatarLabel,
  publicConsentLabel = "Hiển thị công khai ảnh",
  publicConsentActiveLabel = "Đang công khai ảnh",
  savingConsentLabel = "Đang lưu…",
  adjustAvatarLabel,
  adjustingAvatarLabel = "Đang mở…",
  stageAriaLabel,
  onPickAvatar,
  onTogglePublicConsent,
  onAdjustAvatar,
}: AccountProfileHeroProps) {
  return (
    <div className={`pt-profile-hero ${avatarUrl ? "has-photo" : "is-monogram"}`.trim()}>
      <button
        type="button"
        className="pt-profile-hero-stage"
        onClick={avatarUrl ? onAdjustAvatar : onPickAvatar}
        disabled={uploadingAvatar || adjustingAvatar}
        aria-label={stageAriaLabel}
        title={stageAriaLabel}
      >
        {avatarUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={avatarUrl}
            alt={displayName}
            className="pt-profile-hero-img"
            decoding="async"
            draggable={false}
          />
        ) : (
          <div className="pt-profile-hero-monogram" aria-hidden="true">
            <span className="pt-profile-hero-monogram-letters" data-no-translate="true">
              {initials}
            </span>
          </div>
        )}
      </button>

      <div className="pt-profile-hero-overlay">
        <div className="pt-profile-hero-identity">
          <strong className="pt-profile-hero-name" data-no-translate="true">
            {displayName}
          </strong>
        </div>

        <div className="pt-profile-hero-actions">
          <button
            type="button"
            className="pt-profile-hero-btn"
            onClick={onPickAvatar}
            disabled={uploadingAvatar || adjustingAvatar}
          >
            <span className="pt-profile-hero-btn-circle" aria-hidden="true">
              <Camera size={19} color="#ffffff" />
            </span>
            <span className="pt-profile-hero-btn-label">
              {uploadingAvatar
                ? uploadingAvatarLabel
                : avatarUrl
                  ? changeAvatarLabel
                  : addAvatarLabel}
            </span>
          </button>

          {showPublicConsent && onTogglePublicConsent && (
            <button
              type="button"
              className={`pt-profile-hero-btn ${publicConsent ? "is-active" : ""}`.trim()}
              onClick={onTogglePublicConsent}
              disabled={savingConsent}
              aria-pressed={publicConsent}
            >
              <span className="pt-profile-hero-btn-circle" aria-hidden="true">
                <PublicIcon
                  src={publicConsent ? "/fill_icon/unlock.png" : "/fill_icon/lock.png"}
                  size={19}
                  color={publicConsent ? "#14372f" : "#ffffff"}
                />
              </span>
              <span className="pt-profile-hero-btn-label">
                {savingConsent
                  ? savingConsentLabel
                  : publicConsent
                    ? publicConsentActiveLabel
                    : publicConsentLabel}
              </span>
            </button>
          )}

          {avatarUrl && (
            <button
              type="button"
              className="pt-profile-hero-btn"
              onClick={onAdjustAvatar}
              disabled={uploadingAvatar || adjustingAvatar}
            >
              <span className="pt-profile-hero-btn-circle" aria-hidden="true">
                <PublicIcon src="/adjust.png" size={19} color="#ffffff" />
              </span>
              <span className="pt-profile-hero-btn-label">
                {adjustingAvatar ? adjustingAvatarLabel : adjustAvatarLabel}
              </span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

