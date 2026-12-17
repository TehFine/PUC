"use client";

import { useEffect, useState, type FormEvent } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { EmptyStateArt } from "@/components/ui/EmptyStateArt";
import { MediaBottomSheet } from "@/components/ui/MediaBottomSheet";
import {
  AlertTriangle,
  CheckCircle2,
  LinkIcon,
  Lock,
  PdfIcon,
  Search,
  ShieldAlert,
  ShieldCheck,
} from "@/components/ui/PublicIcon";
import { ROLE_LABELS } from "@/constants/roles";
import type { Role } from "@/types/api";
import { resetOverlayHistoryOnRouteLeave, useBackLayer } from "@/lib/back-navigation";
import { INTRO_PATH } from "@/lib/routes";
import { isSafeExternalHttpsUrl, isSafeMediaUrl } from "@/utils/url-safety";
import TraceAccessRequestBanner from "../TraceAccessRequestBanner";
import { DOSSIER_SHEET_COPY } from "../trace-dossier-copy";
import {
  TRACE_UI_COPY,
  formatTraceDate,
  formatTraceDateTime,
  getRevokedAlertCopy,
  getScanAnomalyAlertCopy,
  getScopeDeniedCopy,
  localizeAdminLocation,
  localizePackhouseStatusLabel,
  localizeZoneStatusLabel,
  type TraceLang,
  type TraceTargetKind,
} from "../trace-i18n";
import type {
  AuthorizedTraceParcel,
  ErrorKind,
  GisModalPlotTarget,
  TraceAccessControl,
  TraceData,
  TracePreviewMediaState,
  TracePublicData,
  TracePublicLabTest,
  ViewerTier,
} from "../trace-types";

const CoarseZoneOverviewMap = dynamic(() => import("../CoarseZoneOverviewMap"), {
  ssr: false,
});
const PlotMapModal = dynamic(() => import("@/components/portal/PlotMapModal"), {
  ssr: false,
});
const FieldAuditGpsCheckCard = dynamic(() => import("../FieldAuditGpsCheckCard"), {
  ssr: false,
});
const LabScanPdfPages = dynamic(
  () =>
    import("@/components/portal/certificate/LabScanPdfPages").then((m) => m.LabScanPdfPages),
  { ssr: false },
);

export function TraceTopbar({ lang }: { lang: TraceLang }) {
  const t = TRACE_UI_COPY[lang];
  return (
    <header className="tr-topbar">
      <div className="tr-wrap tr-topbar-inner">
        <Link
          href={INTRO_PATH}
          className="tr-brand"
          onClick={() => resetOverlayHistoryOnRouteLeave()}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/logo/newlogo.png"
            alt=""
            width={22}
            height={22}
            className="tr-brand-img"
            loading="lazy"
            decoding="async"
          />
          <span>{t.topbar.brand}</span>
        </Link>

        <div className="tr-topbar-actions">
          <Link
            href="/trace"
            className="tr-top-btn"
            onClick={() => resetOverlayHistoryOnRouteLeave()}
          >
            {t.topbar.lookupOther}
          </Link>
          <Link
            href={INTRO_PATH}
            className="tr-top-btn is-solid"
            onClick={() => resetOverlayHistoryOnRouteLeave()}
          >
            {t.topbar.home}
          </Link>
        </div>
      </div>
    </header>
  );
}

export function TraceLangSwitchBar({
  lang,
  onChangeLang,
}: {
  lang: TraceLang;
  onChangeLang: (nextLang: TraceLang) => void;
}) {
  const t = TRACE_UI_COPY[lang];
  return (
    <div className="tr-lang-bar no-print">
      <div className="tr-lang-switch" role="group" aria-label={t.langBar.label}>
        <button
          type="button"
          aria-pressed={lang === "vi"}
          className={`tr-lang-btn ${lang === "vi" ? "is-active" : ""}`}
          onClick={() => onChangeLang("vi")}
        >
          Tiếng Việt
        </button>
        <button
          type="button"
          aria-pressed={lang === "en"}
          className={`tr-lang-btn ${lang === "en" ? "is-active" : ""}`}
          onClick={() => onChangeLang("en")}
        >
          English
        </button>
        <button
          type="button"
          aria-pressed={lang === "zh"}
          className={`tr-lang-btn ${lang === "zh" ? "is-active" : ""}`}
          onClick={() => onChangeLang("zh")}
        >
          简体中文
        </button>
      </div>
    </div>
  );
}

export function TraceBlockedErrorCard({
  lang,
  code,
  blockedCountdownText,
  blockedRemainingSec,
  onRetry,
}: {
  lang: TraceLang;
  code: string;
  blockedCountdownText: string;
  blockedRemainingSec: number;
  onRetry: () => void;
}) {
  const t = TRACE_UI_COPY[lang];
  return (
    <div className="tr-card tr-error-card tr-blocked-card" role="alert">
      <div className="tr-error-art">
        <EmptyStateArt variant="qrLocked" />
      </div>
      <h2 className="tr-error-title">{t.errorState.blockedTitle}</h2>
      <p className="tr-error-desc">{t.errorState.blockedDesc}</p>
      <div className="tr-block-countdown">
        <span className="tr-block-countdown-label">{t.errorState.blockedTimerLabel}</span>
        <strong className="tr-block-countdown-value">{blockedCountdownText}</strong>
      </div>
      <div className="tr-req-modal-contact tr-blocked-contact">
        <span className="tr-uac-contact-text">
          {lang === "zh"
            ? "联系合作社社长："
            : lang === "en"
              ? "Contact Cooperative Head:"
              : "Liên hệ Trưởng HTX:"}
        </span>
        <a href="tel:0982576648" className="tr-uac-contact-tel">
          0982576648
        </a>
      </div>
      {blockedRemainingSec <= 0 && code && (
        <div className="tr-error-actions">
          <button type="button" className="tr-home-btn" onClick={onRetry}>
            <span>{t.errorState.blockedRetryBtn}</span>
          </button>
        </div>
      )}
    </div>
  );
}

export function TraceLookupErrorCard({
  lang,
  errorKind,
  errorMessage,
  searchCode,
  onSearchCodeChange,
  onSearchSubmit,
}: {
  lang: TraceLang;
  errorKind: ErrorKind | null;
  errorMessage: string;
  searchCode: string;
  onSearchCodeChange: (val: string) => void;
  onSearchSubmit: (e: FormEvent) => void;
}) {
  const t = TRACE_UI_COPY[lang];
  return (
    <div className="tr-card tr-error-card">
      <div className="tr-error-art">
        <EmptyStateArt
          variant={
            errorKind === "timeout" || errorKind === "network" || errorKind === "server"
              ? "qrOffline"
              : "qrNotFound"
          }
        />
      </div>
      <h2 className="tr-error-title">{t.errorState.title}</h2>
      <p className="tr-error-desc">{errorMessage}</p>
      <form onSubmit={onSearchSubmit} className="tr-search-form">
        <input
          className="tr-search-input"
          placeholder={t.errorState.inputPlaceholder}
          value={searchCode}
          onChange={(e) => onSearchCodeChange(e.target.value)}
        />
        <button type="submit" className="tr-search-btn">
          <Search size={18} strokeWidth={2.2} aria-hidden="true" />
          <span>{t.errorState.searchBtn}</span>
        </button>
      </form>
    </div>
  );
}

const TRACE_ROLE_TITLES: Record<Role, Record<TraceLang, string>> = {
  farmer: {
    vi: "Nông hộ",
    en: "Farmer",
    zh: "农户",
  },
  htx_head: {
    vi: "Trưởng HTX",
    en: "Cooperative Head",
    zh: "合作社社长",
  },
  htx_deputy: {
    vi: "Phó HTX",
    en: "Cooperative Deputy Head",
    zh: "合作社副社长",
  },
  htx_officer: {
    vi: "Cán bộ HTX",
    en: "Cooperative Officer",
    zh: "合作社干部",
  },
  village_officer: {
    vi: "Cán bộ thôn",
    en: "Village Officer",
    zh: "村级管理员",
  },
  inspector: {
    vi: "Kiểm tra viên",
    en: "Inspector",
    zh: "稽查员",
  },
  enterprise: {
    vi: "Doanh nghiệp",
    en: "Enterprise Partner",
    zh: "合作企业",
  },
  support_specialist: {
    vi: "Chuyên viên hỗ trợ",
    en: "Support Specialist",
    zh: "系统支持专员",
  },
  admin: {
    vi: "Quản trị viên",
    en: "Administrator",
    zh: "系统管理员",
  },
};

function resolveTraceViewerRoleTitle(
  role: Role | null | undefined,
  fallbackLabel: string | undefined,
  lang: TraceLang,
): string {
  if (role && TRACE_ROLE_TITLES[role]) {
    return TRACE_ROLE_TITLES[role][lang];
  }
  if (role && ROLE_LABELS[role]) {
    return ROLE_LABELS[role];
  }
  if (fallbackLabel?.trim()) {
    return fallbackLabel.trim();
  }
  return lang === "en" ? "Account" : lang === "zh" ? "当前账号" : "Người dùng";
}

export function TraceStatusAndTierBanners({
  lang,
  activeKind,
  ac,
  pub,
  switchingTier,
  onClearAuditPass,
  onSwitchAccount,
  onSelectTier,
}: {
  lang: TraceLang;
  activeKind: TraceTargetKind;
  ac: TraceAccessControl;
  pub: TracePublicData;
  switchingTier: boolean;
  onClearAuditPass: () => void;
  onSwitchAccount: () => void;
  onSelectTier: (tier: ViewerTier) => void;
}) {
  const t = TRACE_UI_COPY[lang];
  const viewerRoleTitle = resolveTraceViewerRoleTitle(ac.viewerRole, ac.viewerTierLabel, lang);
  const viewerDisplayName = ac.viewerName?.trim() || "";

  return (
    <>
      {ac.fieldAuditPass?.active && (
        <section className="tr-pass-banner is-active no-print" role="status">
          <div className="tr-pass-banner-main">
            <span className="tr-pass-banner-kicker">
              <ShieldCheck size={14} strokeWidth={2.2} aria-hidden="true" />
              <span>{t.fieldAudit.passBannerKicker}</span>
            </span>
            <strong className="tr-pass-banner-title">
              {t.fieldAudit.passBannerActiveFmt(
                ac.fieldAuditPass.delegationName || "Đoàn thẩm định thực địa",
                ac.fieldAuditPass.organization || ac.fieldAuditPass.code || "Đối tác",
                ac.fieldAuditPass.expiresAt
                  ? formatTraceDateTime(ac.fieldAuditPass.expiresAt, lang)
                  : "-",
              )}
            </strong>
          </div>
          <button type="button" className="tr-pass-exit-btn" onClick={onClearAuditPass}>
            {t.fieldAudit.passBannerExitBtn}
          </button>
        </section>
      )}

      {ac.fieldAuditPass && !ac.fieldAuditPass.active && (
        <section className="tr-alert-banner is-warn tr-scope-denied-banner no-print" role="alert">
          <div className="tr-scope-denied-main">
            <div className="tr-alert-banner-head">
              <AlertTriangle size={18} strokeWidth={2.2} aria-hidden="true" />
              <strong>{t.fieldAudit.passBannerKicker}</strong>
            </div>
            <p className="tr-alert-banner-desc">
              {lang === "vi" && ac.fieldAuditPass.invalidReason
                ? ac.fieldAuditPass.invalidReason
                : t.fieldAudit.passInvalidNote}
            </p>
          </div>
          <button type="button" className="tr-scope-switch-btn" onClick={onClearAuditPass}>
            {t.fieldAudit.passBannerExitBtn}
          </button>
        </section>
      )}

      {ac.isAuthenticated &&
        ac.scopeDenied &&
        (() => {
          const scopeCopy = getScopeDeniedCopy(
            activeKind,
            lang,
            viewerDisplayName || (lang === "en" ? "User" : lang === "zh" ? "用户" : "Người dùng"),
            viewerRoleTitle,
            lang === "vi" ? (ac.scopeReason ?? null) : null,
          );
          return (
            <section
              className="tr-alert-banner is-warn tr-scope-denied-banner no-print"
              role="status"
            >
              <div className="tr-scope-denied-main">
                <div className="tr-alert-banner-head">
                  <Lock size={18} strokeWidth={2.3} aria-hidden="true" />
                  <strong>
                    {lang === "vi" && ac.scopeDeniedMessage
                      ? ac.scopeDeniedMessage
                      : scopeCopy.title}
                  </strong>
                </div>
                <p className="tr-alert-banner-desc">{scopeCopy.desc}</p>
              </div>
              <button type="button" className="tr-scope-switch-btn" onClick={onSwitchAccount}>
                {t.scopeAccess.switchAccountBtn}
              </button>
            </section>
          );
        })()}

      {(ac.isAuthenticated || Boolean(ac.temporaryGrant?.active) || ac.actualTier !== "public") && (
        <div className="tr-tier-bar no-print" role="status">
          <div className="tr-tier-bar-info">
            {ac.isAuthenticated && (
              <div className="tr-tier-role-line">
                {lang === "en" ? (
                  <span>
                    {viewerRoleTitle}{" "}
                    {viewerDisplayName ? (
                      <>
                        <strong data-no-translate="true">{viewerDisplayName}</strong> is viewing
                        this dossier
                      </>
                    ) : (
                      "is viewing this dossier"
                    )}
                  </span>
                ) : lang === "zh" ? (
                  <span>
                    {viewerRoleTitle}
                    {viewerDisplayName ? (
                      <>
                        {" "}
                        <strong data-no-translate="true">{viewerDisplayName}</strong>{" "}
                      </>
                    ) : (
                      ""
                    )}
                    正在查看档案
                  </span>
                ) : (
                  <span>
                    {viewerRoleTitle}{" "}
                    {viewerDisplayName ? (
                      <>
                        <strong data-no-translate="true">{viewerDisplayName}</strong> đang xem hồ sơ
                      </>
                    ) : (
                      "đang xem hồ sơ"
                    )}
                  </span>
                )}
              </div>
            )}
            {ac.temporaryGrant?.active && (
              <div className="tr-tier-role-line is-tabular">
                {lang === "en" ? (
                  <span>
                    {ac.isAuthenticated ? "Temporary inspection access: " : "Inspection Delegation "}
                    <strong data-no-translate="true">{ac.temporaryGrant.requesterName}</strong> (
                    <span data-no-translate="true">{ac.temporaryGrant.organization}</span>, code{" "}
                    <span data-no-translate="true">{ac.temporaryGrant.requestCode}</span>)
                    {ac.isAuthenticated ? "" : " is viewing this dossier"}
                  </span>
                ) : lang === "zh" ? (
                  <span>
                    {ac.isAuthenticated ? "临时稽查授权：" : "检查团 "}
                    <strong data-no-translate="true">{ac.temporaryGrant.requesterName}</strong>（
                    <span data-no-translate="true">{ac.temporaryGrant.organization}</span>，编号{" "}
                    <span data-no-translate="true">{ac.temporaryGrant.requestCode}</span>）
                    {ac.isAuthenticated ? "" : "正在查看档案"}
                  </span>
                ) : (
                  <span>
                    {ac.isAuthenticated ? "Quyền tạm thời: " : "Đoàn kiểm tra "}
                    <strong data-no-translate="true">{ac.temporaryGrant.requesterName}</strong> (
                    <span data-no-translate="true">{ac.temporaryGrant.organization}</span>, mã{" "}
                    <span data-no-translate="true">{ac.temporaryGrant.requestCode}</span>)
                    {ac.isAuthenticated ? "" : " đang xem hồ sơ"}
                  </span>
                )}
              </div>
            )}
            {ac.temporaryGrant?.active && (
              <span className="tr-tier-audit-note is-tabular">
                {lang === "en" ? (
                  <>
                    Valid until {formatTraceDateTime(ac.temporaryGrant.expiresAt, lang)}
                    {ac.temporaryGrant.reviewedByName ? (
                      <>
                        , approved by{" "}
                        <span data-no-translate="true">{ac.temporaryGrant.reviewedByName}</span>
                      </>
                    ) : (
                      ""
                    )}
                  </>
                ) : lang === "zh" ? (
                  <>
                    有效期至 {formatTraceDateTime(ac.temporaryGrant.expiresAt, lang)}
                    {ac.temporaryGrant.reviewedByName ? (
                      <>
                        ，审批人{" "}
                        <span data-no-translate="true">{ac.temporaryGrant.reviewedByName}</span>
                      </>
                    ) : (
                      ""
                    )}
                  </>
                ) : (
                  <>
                    Hiệu lực đến {formatTraceDateTime(ac.temporaryGrant.expiresAt, lang)}
                    {ac.temporaryGrant.reviewedByName
                      ? `, duyệt bởi ${ac.temporaryGrant.reviewedByName}`
                      : ""}
                  </>
                )}
              </span>
            )}
          </div>

          {ac.actualTier !== "public" && (
            <div className="tr-tier-actions-right">
              <div
                className="tr-tier-switch"
                role="tablist"
                aria-label={
                  lang === "en"
                    ? "Select display tier"
                    : lang === "zh"
                      ? "选择展示层级"
                      : "Chọn chế độ hiển thị"
                }
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={ac.viewerTier === "public"}
                  disabled={switchingTier}
                  className={`tr-tier-btn ${ac.viewerTier === "public" ? "is-active" : ""}`}
                  onClick={() => onSelectTier("public")}
                >
                  {lang === "en" ? "Public" : lang === "zh" ? "公开" : "Công khai"}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={ac.viewerTier === "enterprise"}
                  disabled={switchingTier}
                  className={`tr-tier-btn ${ac.viewerTier === "enterprise" ? "is-active" : ""}`}
                  onClick={() => onSelectTier("enterprise")}
                >
                  {lang === "en" ? "Partner" : lang === "zh" ? "合作方" : "Đối tác"}
                </button>
                {ac.actualTier === "authority" && (
                  <button
                    type="button"
                    role="tab"
                    aria-selected={ac.viewerTier === "authority"}
                    disabled={switchingTier}
                    className={`tr-tier-btn ${ac.viewerTier === "authority" ? "is-active" : ""}`}
                    onClick={() => onSelectTier("authority")}
                  >
                    {lang === "en" ? "Authority" : lang === "zh" ? "监管" : "Quản lý"}
                  </button>
                )}
              </div>
              {ac.temporaryGrant?.active && (
                <button
                  type="button"
                  className="tr-tier-sub-action-btn"
                  onClick={onClearAuditPass}
                >
                  {lang === "en"
                    ? "Exit temporary access"
                    : lang === "zh"
                      ? "退出临时授权"
                      : "Thoát quyền tạm thời"}
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {pub.lotIdentity.status === "revoked" &&
        (() => {
          const revokedCopy = getRevokedAlertCopy(activeKind, lang);
          return (
            <section className="tr-alert-banner is-danger" role="alert">
              <div className="tr-alert-banner-head">
                <ShieldAlert size={19} strokeWidth={2.3} aria-hidden="true" />
                <strong>{revokedCopy.title}</strong>
              </div>
              <p className="tr-alert-banner-desc">
                {lang === "vi" && pub.lotIdentity.revokedReason
                  ? pub.lotIdentity.revokedReason
                  : revokedCopy.desc}
              </p>
            </section>
          );
        })()}

      {pub.realtimeStatus?.hasSuspensionAlert && pub.lotIdentity.status !== "revoked" && (
        <section className="tr-alert-banner is-danger" role="alert">
          <div className="tr-alert-banner-head">
            <ShieldAlert size={19} strokeWidth={2.3} aria-hidden="true" />
            <strong>{t.alerts.realtimeSuspendedTitle}</strong>
          </div>
          <p className="tr-alert-banner-desc">
            {t.alerts.realtimeSuspendedDesc({
              pucCode: pub.realtimeStatus.pucCode,
              pucStatusText: localizeZoneStatusLabel(
                pub.realtimeStatus.pucStatus,
                pub.realtimeStatus.pucStatusLabel,
                lang,
              ),
              packhouseCode: pub.realtimeStatus.packhouseCode,
              phcStatusText: localizePackhouseStatusLabel(
                pub.realtimeStatus.packhouseStatus,
                pub.realtimeStatus.packhouseStatusLabel,
                lang,
              ),
              note: lang === "vi" ? pub.realtimeStatus.pucNote : null,
            })}
          </p>
        </section>
      )}

      {pub.lotIdentity.status === "unverified" && (
        <section className="tr-alert-banner is-warn" role="status">
          <div className="tr-alert-banner-head">
            <AlertTriangle size={19} strokeWidth={2.3} aria-hidden="true" />
            <strong>{t.alerts.unverifiedTitle}</strong>
          </div>
          <p className="tr-alert-banner-desc">{t.alerts.unverifiedDesc}</p>
        </section>
      )}

      {(pub.verification.warningReason === "multi_country" ||
        pub.verification.warningReason === "high_frequency") &&
        (() => {
          const anomalyCopy = getScanAnomalyAlertCopy(
            pub.verification.warningReason,
            activeKind,
            lang,
          );
          return (
            <section className="tr-alert-banner is-warn" role="alert">
              <div className="tr-alert-banner-head">
                <AlertTriangle size={19} strokeWidth={2.3} aria-hidden="true" />
                <strong>{anomalyCopy.title}</strong>
              </div>
              <p className="tr-alert-banner-desc">{anomalyCopy.desc}</p>
            </section>
          );
        })()}
    </>
  );
}

export function TraceExternalToolsSection({
  code,
  lang,
  data,
  pub,
  ac,
  firstLab,
  authorizedMapParcels,
  showZoneMap,
  onToggleZoneMap,
  onPrint,
  exportingPdf = false,
  onShare,
  copied,
  auditPass,
  loginWithNextHref,
  onGrantActivated,
  onDeviceBlocked,
}: {
  code: string;
  lang: TraceLang;
  data: TraceData;
  pub: TracePublicData;
  ac: TraceAccessControl;
  firstLab: TracePublicLabTest | null;
  authorizedMapParcels: AuthorizedTraceParcel[];
  showZoneMap: boolean;
  onToggleZoneMap: () => void;
  onPrint: () => void;
  exportingPdf?: boolean;
  onShare: () => void;
  copied: boolean;
  auditPass: string | null;
  loginWithNextHref: string;
  onGrantActivated: (passToken: string, grantedTier: "enterprise" | "authority") => void;
  onDeviceBlocked: (retryAfterSeconds: number, blockedUntil?: string | null) => void;
}) {
  const t = TRACE_UI_COPY[lang];
  const docCopy = DOSSIER_SHEET_COPY[lang];
  const communeContrib = data.communeLotContributions ?? null;
  const [showLabScanPdf, setShowLabScanPdf] = useState(false);

  const mapToggleLabel =
    authorizedMapParcels.length > 0
      ? showZoneMap
        ? lang === "zh"
          ? "收起地块卫星图"
          : lang === "en"
            ? "Hide parcel map"
            : "Thu gọn bản đồ thửa đất"
        : lang === "zh"
          ? "查看地块卫星图"
          : lang === "en"
            ? "Show satellite parcel map"
            : "Xem bản đồ vệ tinh thửa đất"
      : showZoneMap
        ? docCopy.hideMapBtn
        : docCopy.showMapBtn;

  return (
    <>
      {data.fieldAuditData && (
        <div className="tr-doc-external-audit">
          <FieldAuditGpsCheckCard
            scannedCode={pub.lotIdentity.scannedCode || code}
            data={data.fieldAuditData}
            coopName={pub.producer.cooperativeName}
            auditPass={auditPass}
            isAuthenticated={ac.isAuthenticated}
            hideLinkedLots={Boolean(communeContrib && communeContrib.lots.length > 0)}
            lang={lang}
            formatDate={formatTraceDate}
            formatDateTime={formatTraceDateTime}
          />
        </div>
      )}

      <TraceAccessRequestBanner
        scannedCode={pub.lotIdentity.scannedCode || code}
        lang={lang}
        actualTier={ac.actualTier}
        isAuthenticated={ac.isAuthenticated}
        fieldAuditPassActive={Boolean(ac.fieldAuditPass?.active)}
        loginHref={loginWithNextHref}
        onGrantActivated={onGrantActivated}
        onDeviceBlocked={onDeviceBlocked}
      />

      {showZoneMap && (
        <div className="tr-doc-external-map no-print">
          <CoarseZoneOverviewMap
            centerLat={pub.growingZone.coarseMap.centerLat}
            centerLng={pub.growingZone.coarseMap.centerLng}
            radiusMeters={pub.growingZone.coarseMap.radiusMeters}
            zoom={pub.growingZone.coarseMap.zoom}
            label={pub.growingZone.coarseMap.label}
            pucCode={pub.growingZone.pucCode}
            adminLocation={localizeAdminLocation(pub.growingZone.adminLocation, lang)}
            lang={lang}
            authorizedParcels={authorizedMapParcels}
          />
        </div>
      )}

      {showLabScanPdf && firstLab && isSafeMediaUrl(firstLab.scanUrl) && (
        <div className="tr-doc-external-map no-print" style={{ marginBottom: 14 }}>
          <LabScanPdfPages
            scanUrl={firstLab.scanUrl}
            safeCode={(firstLab.code || "lab").replace(/[^a-zA-Z0-9-_]+/g, "-")}
            labName={firstLab.lab}
            lang={lang}
          />
        </div>
      )}

      <div className="tr-doc-external-bar no-print">
        <div className="tr-doc-ext-group">
          <button type="button" className="tr-doc-act-btn" onClick={onToggleZoneMap}>
            {mapToggleLabel}
          </button>
          {firstLab && isSafeMediaUrl(firstLab.scanUrl) && (
            <button
              type="button"
              className="tr-doc-act-btn"
              onClick={() => setShowLabScanPdf((prev) => !prev)}
            >
              {showLabScanPdf
                ? lang === "zh"
                  ? "收起原始 PDF 报告"
                  : lang === "en"
                    ? "Hide lab PDF report"
                    : "Thu gọn bản PDF Lab"
                : docCopy.viewLabScanLabel}
            </button>
          )}
          {firstLab &&
            !isSafeMediaUrl(firstLab.scanUrl) &&
            isSafeExternalHttpsUrl(firstLab.externalVerifyUrl) && (
              <a
                href={firstLab.externalVerifyUrl.trim()}
                target="_blank"
                rel="noopener noreferrer"
                referrerPolicy="no-referrer"
                className="tr-doc-act-btn"
              >
                {docCopy.verifyLabPortalLabel}
              </a>
            )}
        </div>

        <div className="tr-doc-actions">
          <button
            type="button"
            className="tr-doc-act-btn"
            disabled={exportingPdf}
            onClick={onPrint}
          >
            <PdfIcon size={15} aria-hidden="true" />
            <span>{exportingPdf ? t.actions.exportingPdf : t.actions.print}</span>
          </button>
          <button type="button" className="tr-doc-act-btn" onClick={onShare}>
            {copied ? (
              <CheckCircle2 size={15} aria-hidden="true" />
            ) : (
              <LinkIcon size={15} aria-hidden="true" />
            )}
            <span>{copied ? t.actions.copied : t.actions.share}</span>
          </button>
        </div>
      </div>
    </>
  );
}

export function TraceOverlayModals({
  lang = "vi",
  gisModalPlot,
  onCloseGisModal,
  tracePreviewMedia,
  onClosePreviewMedia,
  pendingPdfSave,
  onClosePendingPdfSave,
  onConfirmSavePdf,
}: {
  lang?: TraceLang;
  gisModalPlot: GisModalPlotTarget | null;
  onCloseGisModal: () => void;
  tracePreviewMedia: TracePreviewMediaState | null;
  onClosePreviewMedia: () => void;
  pendingPdfSave?: { blob: Blob; fileName: string } | null;
  onClosePendingPdfSave?: () => void;
  onConfirmSavePdf?: () => void;
}) {
  const hasPendingPdf = Boolean(pendingPdfSave);
  useBackLayer(hasPendingPdf, () => {
    onClosePendingPdfSave?.();
  });

  useEffect(() => {
    if (!hasPendingPdf) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClosePendingPdfSave?.();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [hasPendingPdf, onClosePendingPdfSave]);

  return (
    <>
      {gisModalPlot && (
        <PlotMapModal
          plot={gisModalPlot.plot}
          householdName={gisModalPlot.householdName}
          chinaSafe
          onClose={onCloseGisModal}
        />
      )}

      {tracePreviewMedia && (
        <MediaBottomSheet
          urls={tracePreviewMedia.urls}
          title={tracePreviewMedia.title}
          subtitle={tracePreviewMedia.subtitle}
          onClose={onClosePreviewMedia}
        />
      )}

      {pendingPdfSave && (
        <div
          className="tr-req-modal-backdrop no-print"
          role="dialog"
          aria-modal="true"
          aria-labelledby="tr-pdf-ready-heading"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              onClosePendingPdfSave?.();
            }
          }}
        >
          <div className="tr-req-modal-panel">
            <div className="tr-req-modal-head">
              <h2 id="tr-pdf-ready-heading" className="tr-req-modal-title">
                {lang === "en"
                  ? "PDF Dossier Ready"
                  : lang === "zh"
                    ? "PDF 档案已就绪"
                    : "Hồ sơ PDF đã sẵn sàng"}
              </h2>
              <p className="tr-req-modal-sub">
                {lang === "en"
                  ? "Tap Save PDF below to download or share this dossier on your device."
                  : lang === "zh"
                    ? "请点击下方保存 PDF 按钮以保存至设备或直接转发。"
                    : "Bấm Lưu tệp PDF bên dưới để tải về thiết bị hoặc chia sẻ trực tiếp."}
              </p>
              <button
                type="button"
                className="tr-req-modal-close"
                aria-label={lang === "en" ? "Close" : lang === "zh" ? "关闭" : "Đóng"}
                onClick={() => onClosePendingPdfSave?.()}
              >
                ×
              </button>
            </div>

            <div className="tr-req-modal-form">
              <div
                className="is-tabular"
                data-no-translate="true"
                style={{
                  fontSize: "13px",
                  fontWeight: 600,
                  color: "#14372f",
                  wordBreak: "break-all",
                }}
              >
                {pendingPdfSave.fileName}
              </div>

              <div className="tr-req-modal-actions">
                <button
                  type="button"
                  className="tr-req-btn-secondary"
                  onClick={() => onClosePendingPdfSave?.()}
                >
                  {lang === "en" ? "Close" : lang === "zh" ? "关闭" : "Đóng"}
                </button>
                <button
                  type="button"
                  className="tr-req-btn-primary"
                  onClick={() => onConfirmSavePdf?.()}
                >
                  <PdfIcon size={15} aria-hidden="true" />
                  <span>{lang === "en" ? "Save PDF" : lang === "zh" ? "保存 PDF" : "Lưu tệp PDF"}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
