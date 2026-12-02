"use client";

import type { FormEvent } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { EmptyStateArt } from "@/components/ui/EmptyStateArt";
import { MediaBottomSheet } from "@/components/ui/MediaBottomSheet";
import {
  AlertTriangle,
  Lock,
  Search,
  ShieldAlert,
  ShieldCheck,
} from "@/components/ui/PublicIcon";
import { ROLE_LABELS } from "@/constants/roles";
import { resetOverlayHistoryOnRouteLeave } from "@/lib/back-navigation";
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
            src="/newlogo.png"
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

export function TraceStatusAndTierBanners({
  lang,
  activeKind,
  data,
  ac,
  pub,
  switchingTier,
  onClearAuditPass,
  onSwitchAccount,
  onSelectTier,
  onOpenAccessRequestModal,
}: {
  lang: TraceLang;
  activeKind: TraceTargetKind;
  data: TraceData;
  ac: TraceAccessControl;
  pub: TracePublicData;
  switchingTier: boolean;
  onClearAuditPass: () => void;
  onSwitchAccount: () => void;
  onSelectTier: (tier: ViewerTier) => void;
  onOpenAccessRequestModal: () => void;
}) {
  const t = TRACE_UI_COPY[lang];
  const isFarmerViewer = ac.isAuthenticated && ac.viewerRole === "farmer";
  const farmerOwnDossierUnlocked =
    isFarmerViewer && Boolean(data.enterpriseData || data.fieldAuditData);
  const farmerOwnLotContribUnlocked =
    isFarmerViewer &&
    !farmerOwnDossierUnlocked &&
    Boolean(pub.producer.dossierContributors?.some((r) => r.visibilityLevel !== "public"));
  const farmerStatusNote = farmerOwnDossierUnlocked
    ? lang === "en"
      ? "Unlocked household cultivation diary, orchard boundary, and lab records"
      : lang === "zh"
        ? "已开启本户农事日志、地块边界与检测档案"
        : "Đã mở dữ liệu canh tác, ranh giới thửa và kiểm nghiệm của hộ"
    : farmerOwnLotContribUnlocked
      ? lang === "en"
        ? "Unlocked your household's plot and contributed weight in this lot"
        : lang === "zh"
          ? "已开启本户在此批次中的地块与交售产量明细"
          : "Đã mở thông tin thửa vườn và sản lượng đóng góp của hộ trên lô này"
      : lang === "en"
        ? "Viewing with member farmer account permissions"
        : lang === "zh"
          ? "已按合作社成员农户权限开启浏览"
          : "Đang mở quyền xem theo vai trò nông hộ thành viên";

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
            ac.viewerName || "Người dùng",
            ac.viewerRole ? ROLE_LABELS[ac.viewerRole] : ac.viewerTierLabel,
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
        <section
          className="tr-tier-bar no-print"
          aria-label="Thông tin tài khoản và cấp độ truy xuất"
        >
          <div className="tr-tier-bar-info">
            {ac.isAuthenticated && (
              <div className="tr-tier-role-line">
                <span>
                  Tài khoản: <strong>{ac.viewerName || "Người dùng"}</strong> (
                  {ac.viewerRole ? ROLE_LABELS[ac.viewerRole] : ac.viewerTierLabel})
                </span>
              </div>
            )}
            {isFarmerViewer && !ac.temporaryGrant?.active && (
              <span className="tr-tier-audit-note">{farmerStatusNote}</span>
            )}
            {ac.temporaryGrant?.active && (
              <div className="tr-tier-role-line is-tabular">
                <span>
                  {ac.isAuthenticated ? "Quyền tạm thời: " : "Đoàn kiểm tra: "}
                  <strong>{ac.temporaryGrant.requesterName}</strong> (
                  {ac.temporaryGrant.organization}, mã {ac.temporaryGrant.requestCode})
                </span>
              </div>
            )}
            {ac.temporaryGrant?.active && (
              <span className="tr-tier-audit-note is-tabular">
                Hiệu lực đến {formatTraceDateTime(ac.temporaryGrant.expiresAt, lang)}
                {ac.temporaryGrant.reviewedByName
                  ? `, duyệt bởi ${ac.temporaryGrant.reviewedByName}`
                  : ""}
              </span>
            )}
          </div>

          <div className="tr-tier-actions-right">
            {ac.actualTier !== "public" ? (
              <>
                <div className="tr-tier-switch" role="tablist" aria-label="Chọn chế độ hiển thị">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={ac.viewerTier === "public"}
                    disabled={switchingTier}
                    className={`tr-tier-btn ${ac.viewerTier === "public" ? "is-active" : ""}`}
                    onClick={() => onSelectTier("public")}
                  >
                    Công khai
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={ac.viewerTier === "enterprise"}
                    disabled={switchingTier}
                    className={`tr-tier-btn ${ac.viewerTier === "enterprise" ? "is-active" : ""}`}
                    onClick={() => onSelectTier("enterprise")}
                  >
                    Đối tác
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
                      Quản lý
                    </button>
                  )}
                </div>
                {ac.temporaryGrant?.active && (
                  <button
                    type="button"
                    className="tr-tier-sub-action-btn"
                    onClick={onClearAuditPass}
                  >
                    Thoát quyền tạm thời
                  </button>
                )}
                {ac.isAuthenticated && (
                  <button type="button" className="tr-tier-sub-action-btn" onClick={onSwitchAccount}>
                    {t.scopeAccess.switchAccountBtn}
                  </button>
                )}
              </>
            ) : isFarmerViewer ? (
              <>
                <Link
                  href="/portal"
                  className="tr-tier-sub-action-btn is-primary"
                  onClick={() => resetOverlayHistoryOnRouteLeave()}
                >
                  {lang === "en" ? "Farmer Portal" : lang === "zh" ? "农户门户" : "Cổng hộ dân"}
                </Link>
                <button type="button" className="tr-tier-sub-action-btn" onClick={onSwitchAccount}>
                  {t.scopeAccess.switchAccountBtn}
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  className="tr-tier-sub-action-btn is-primary"
                  onClick={onOpenAccessRequestModal}
                >
                  Yêu cầu cấp quyền
                </button>
                <button type="button" className="tr-tier-sub-action-btn" onClick={onSwitchAccount}>
                  {t.scopeAccess.switchAccountBtn}
                </button>
              </>
            )}
          </div>
        </section>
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
  openAccessReqCount,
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
  openAccessReqCount: number;
  onGrantActivated: (passToken: string, grantedTier: "enterprise" | "authority") => void;
  onDeviceBlocked: (retryAfterSeconds: number, blockedUntil?: string | null) => void;
}) {
  const t = TRACE_UI_COPY[lang];
  const docCopy = DOSSIER_SHEET_COPY[lang];
  const communeContrib = data.communeLotContributions ?? null;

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
        viewerRole={ac.viewerRole}
        fieldAuditPassActive={Boolean(ac.fieldAuditPass?.active)}
        loginHref={loginWithNextHref}
        defaultRequesterName={
          ac.isAuthenticated && ac.actualTier !== "authority" ? ac.viewerName : null
        }
        externalOpenTrigger={openAccessReqCount}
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
            privacyNote={pub.growingZone.coarseMap.privacyNote}
            pucCode={pub.growingZone.pucCode}
            adminLocation={localizeAdminLocation(pub.growingZone.adminLocation, lang)}
            lang={lang}
            authorizedParcels={authorizedMapParcels}
          />
        </div>
      )}

      <div className="tr-doc-external-bar no-print">
        <div className="tr-doc-ext-group">
          <button type="button" className="tr-doc-act-btn" onClick={onToggleZoneMap}>
            {mapToggleLabel}
          </button>
          {firstLab && isSafeMediaUrl(firstLab.scanUrl) && (
            <a
              href={firstLab.scanUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="tr-doc-act-btn"
            >
              {docCopy.viewLabScanLabel}
            </a>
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
            {exportingPdf ? t.actions.exportingPdf : t.actions.print}
          </button>
          <button type="button" className="tr-doc-act-btn" onClick={onShare}>
            {copied ? t.actions.copied : t.actions.share}
          </button>
        </div>
      </div>
    </>
  );
}

export function TraceOverlayModals({
  gisModalPlot,
  onCloseGisModal,
  tracePreviewMedia,
  onClosePreviewMedia,
}: {
  gisModalPlot: GisModalPlotTarget | null;
  onCloseGisModal: () => void;
  tracePreviewMedia: TracePreviewMediaState | null;
  onClosePreviewMedia: () => void;
}) {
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
    </>
  );
}
