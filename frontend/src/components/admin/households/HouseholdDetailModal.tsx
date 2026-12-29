"use client";

import dynamic from "next/dynamic";
import { useMemo, useState } from "react";
import { useAuth } from "@/components/auth/AuthProvider";
import { getHouseholdInitials } from "@/components/admin/shared/HouseholdAvatar";
import {
  extractSafeMediaUrls,
  formatMediaPreviewButtonLabel,
  formatMediaSubjectNoun,
  MediaBottomSheet,
} from "@/components/ui/MediaBottomSheet";
import { Modal } from "@/components/ui/Modal";
import { EditIcon, EyeIcon, MapPin, PersonIcon, QrCode, VoteIcon } from "@/components/ui/PublicIcon";
import { toast } from "@/components/ui/Toast";
import { useApiList } from "@/hooks/use-api";
import { usePlots } from "@/hooks/use-plots";
import Pagination from "@/components/admin/shared/Pagination";
import TabBar, { type TabItem } from "@/components/admin/shared/TabBar";
import TableState from "@/components/admin/shared/TableState";
import { requestShowPlotOnMap } from "@/components/admin/shared/counts-events";
import { formatVn } from "@/components/admin/shared/form-utils";
import { badgeOf, HOUSEHOLD_STATUS, LAB_RESULT, SEVERITY, VIOLATION_STATUS } from "@/components/admin/shared/labels";
import { getZoneColor, plotArea } from "@/components/zones/zone-data";
import { lazyChunk } from "@/lib/lazy-chunk";
import { preloadMediaUrls } from "@/lib/media-preload";
import { formatDate, formatDiaryEditor } from "@/utils/format";
import { formatCoords, plotCenterCoords } from "@/utils/plot-utils";
import { isSafeMediaUrl } from "@/utils/url-safety";
import type { PlotFeature } from "@/types/geo";
import type { HouseholdRow } from "@/types/households";
import type { JournalRow, ViolationRow } from "@/types/journal";
import type { PortalPlot } from "@/types/portal";
import type { LabTestRow } from "@/types/testing";

const GardenSignboardModal = dynamic(
  () => lazyChunk(() => import("@/components/portal/GardenSignboardModal")),
  { ssr: false },
);

const DIARY_PAGE_SIZE = 20;
type DiaryEntry = Pick<JournalRow,
  "id" | "entryOn" | "activity" | "detail" | "recorder" | "photoUrls" | "updatedByName" | "updatedByRole"
> & {
  kind: "journal" | "spray" | "care";
  plotCode: string | null;
  hasPhoto: boolean | null;
};

type DetailTab = "plots" | "journal" | "violations" | "testing";

function featureToPortalPlot(feature: PlotFeature, fallbackZone: string, fallbackVillage: string): PortalPlot {
  const props = feature.properties;
  const center = plotCenterCoords(feature);
  const areaNum = plotArea(feature);
  return {
    code: props.code,
    sheet: props.sheet || null,
    parcel: props.parcel || null,
    village: props.village || fallbackVillage || "Xã Krông Búk",
    zoneCode: props.zone || fallbackZone || "VN-DLOR-0086",
    variety: props.variety || "Ri6 / Dona",
    plantedYear: props.year ?? null,
    areaHa: Number((areaNum || props.areaHa || 0).toFixed(4)),
    source: props.source,
    status: props.status,
    qrToken: props.qrToken ?? null,
    treeCount: props.treeCount ?? null,
    maxQuotaKg: props.seasonQuotaKg ?? null,
    lat: center?.lat ?? props.lat ?? null,
    lng: center?.lng ?? props.lng ?? null,
  };
}

export default function HouseholdDetailModal({
  household,
  onClose,
  onEdit,
  onIssueAccount,
  onDelete,
  hasPendingDeletion = false,
  onViewPendingDeletion,
}: {
  household: HouseholdRow;
  onClose: () => void;
  onEdit?: () => void;
  onIssueAccount?: () => void;
  onDelete?: () => void;
  hasPendingDeletion?: boolean;
  onViewPendingDeletion?: () => void;
}) {
  const { can } = useAuth();
  const canReadViolations = can("violations", "read");
  const canReadTesting = can("testing", "read");
  const canReadPlots = can("plots", "read");
  const [tab, setTab] = useState<DetailTab>("plots");
  const [failedAvatarUrl, setFailedAvatarUrl] = useState<string | null>(null);
  const [signboardPlot, setSignboardPlot] = useState<PortalPlot | null>(null);
  const [signboardPickerOpen, setSignboardPickerOpen] = useState(false);
  const [previewMedia, setPreviewMedia] = useState<{
    urls: string[];
    title: string;
    subtitle?: string;
  } | null>(null);

  const { plots: allPlots, loading: plotsLoading, error: plotsError, refresh: refreshPlots } = usePlots();
  const householdPlots = useMemo(() => {
    const features = allPlots?.features ?? [];
    const zonePrefix = household.code.replace(/-H\d+$/i, "");
    return features.filter(
      (f) =>
        f.properties.householdId === household.id ||
        (f.properties.householdId == null && f.properties.owner === household.name && f.properties.zone === zonePrefix),
    );
  }, [allPlots, household.id, household.name, household.code]);

  const [diaryPage, setDiaryPage] = useState(1);
  const journal = useApiList<DiaryEntry>(tab === "journal" ? `households/${household.id}/diary` : null, {
    page: diaryPage,
    pageSize: DIARY_PAGE_SIZE,
  });
  if (journal.raw && diaryPage > 1 && !journal.rows.length) {
    setDiaryPage(Math.max(1, Math.ceil(journal.total / DIARY_PAGE_SIZE)));
  }
  const [violationPage, setViolationPage] = useState(1);
  const [testPage, setTestPage] = useState(1);
  const violations = useApiList<ViolationRow>(canReadViolations ? "violations" : null, {
    householdId: household.id,
    page: violationPage,
    pageSize: 20,
  });
  if (violations.raw && violationPage > 1 && !violations.rows.length) {
    setViolationPage(Math.max(1, Math.ceil(violations.total / 20)));
  }
  const labTests = useApiList<LabTestRow>(canReadTesting ? "testing" : null, {
    householdId: household.id,
    page: testPage,
    pageSize: 20,
  });
  if (labTests.raw && testPage > 1 && !labTests.rows.length) {
    setTestPage(Math.max(1, Math.ceil(labTests.total / 20)));
  }

  const statusBadge = badgeOf(HOUSEHOLD_STATUS, household.status);
  const zc = getZoneColor(household.code);
  const areaLabel = (household.villageName || `Thôn #${household.villageId}`).replace(/\s*[—–]\s*/g, ", ");
  const safeAvatarUrl =
    isSafeMediaUrl(household.avatarUrl) && failedAvatarUrl !== household.avatarUrl ? household.avatarUrl : null;
  const plotCountDisplay = plotsLoading ? household.plotCount : Math.max(household.plotCount, householdPlots.length);
  const journalCountDisplay = journal.raw?.total ?? household.diaryCount ?? 0;
  const hasProfileActions = Boolean(onEdit || onIssueAccount);

  const zonePrefix = household.code.replace(/-H\d+$/i, "");

  const handleOpenSignboard = () => {
    if (plotsLoading) return;
    if (householdPlots.length === 0) {
      toast.info("Nông hộ này chưa có thửa đất nào được gán để tạo biển QR.");
      return;
    }
    if (householdPlots.length === 1) {
      setSignboardPlot(featureToPortalPlot(householdPlots[0], zonePrefix, areaLabel));
      return;
    }
    setSignboardPickerOpen(true);
  };

  const tabs: TabItem<DetailTab>[] = [
    { id: "plots", label: "Thửa đất", badge: householdPlots.length },
    { id: "journal", label: "Nhật ký", badge: journalCountDisplay },
    ...(canReadViolations ? [{ id: "violations" as const, label: "Vi phạm", badge: violations.total }] : []),
    ...(canReadTesting ? [{ id: "testing" as const, label: "Kiểm nghiệm", badge: labTests.total }] : []),
  ];
  const activeTab: DetailTab =
    (tab === "violations" && !canReadViolations) || (tab === "testing" && !canReadTesting)
      ? "plots"
      : tab;

  const hasDeleteFooterBtn = Boolean((hasPendingDeletion && onViewPendingDeletion) || onDelete);
  const hasFooter = hasDeleteFooterBtn || canReadPlots;

  return (
    <Modal
      title="Hồ sơ nông hộ"
      onClose={onClose}
      width={780}
      className="hh-profile-sheet"
      footer={
        hasFooter ? (
          <>
            {hasPendingDeletion && onViewPendingDeletion ? (
              <button type="button" className="btn btn-outline" onClick={onViewPendingDeletion}>
                <VoteIcon size={15} aria-hidden="true" />
                <span>Xem yêu cầu xóa</span>
              </button>
            ) : (
              onDelete && (
                <button type="button" className="btn btn-danger" onClick={onDelete}>
                  <VoteIcon size={15} aria-hidden="true" />
                  <span>Yêu cầu xóa</span>
                </button>
              )
            )}
            {canReadPlots && (
              <button
                type="button"
                className="btn btn-outline"
                onClick={handleOpenSignboard}
                disabled={plotsLoading}
              >
                <QrCode size={15} aria-hidden="true" />
                <span>{plotsLoading ? "Đang tải…" : "Biển QR"}</span>
              </button>
            )}
          </>
        ) : undefined
      }
    >
      <section className="hh-profile-header" aria-label="Thông tin tổng quan nông hộ">
        <div className="hh-profile-top">
          <div
            className="hh-profile-avatar"
            style={
              safeAvatarUrl
                ? undefined
                : { backgroundColor: zc.solid, backgroundImage: zc.gradient, color: zc.onGradient }
            }
            aria-hidden="true"
          >
            {safeAvatarUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={safeAvatarUrl}
                alt=""
                className="hh-profile-avatar-img"
                decoding="async"
                onError={() => setFailedAvatarUrl(safeAvatarUrl)}
              />
            ) : (
              <span className="hh-profile-avatar-initials" data-no-translate="true">
                {getHouseholdInitials(household.name)}
              </span>
            )}
          </div>

          <div className="hh-profile-summary">
            <div className="hh-profile-identity">
              <h3 className="hh-profile-name" data-no-translate="true">
                {household.name}
              </h3>
              <p className="hh-profile-area" data-no-translate="true">
                {areaLabel}
              </p>
            </div>

            <div className="hh-profile-stats" role="list" aria-label="Chỉ số canh tác">
              <div className="hh-profile-stat" role="listitem">
                <strong className="hh-profile-stat-val">{plotCountDisplay}</strong>
                <span className="hh-profile-stat-lbl">thửa đất</span>
              </div>
              <div className="hh-profile-stat" role="listitem">
                <strong className="hh-profile-stat-val">{formatVn(household.areaHa, 2)} ha</strong>
                <span className="hh-profile-stat-lbl">diện tích</span>
              </div>
              <div className="hh-profile-stat" role="listitem">
                <strong className="hh-profile-stat-val">{journalCountDisplay}</strong>
                <span className="hh-profile-stat-lbl">nhật ký</span>
              </div>
            </div>
          </div>
        </div>

        <div className="hh-profile-bio">
          <div className="hh-profile-code" style={{ color: zc.text }} data-no-translate="true">
            {household.code}
          </div>
          <div className="hh-profile-status-line">
            <span className={`badge ${statusBadge.badge}`}>{statusBadge.label}</span>
          </div>
          {hasPendingDeletion && (
            <p className="hh-profile-pending">Đang chờ duyệt xóa</p>
          )}
        </div>

        <dl className="hh-profile-meta-grid">
          <div className="hh-profile-meta-item">
            <dt>Số điện thoại</dt>
            <dd className="is-num">{household.phone || "Chưa cập nhật"}</dd>
          </div>
          <div className="hh-profile-meta-item">
            <dt>Số CCCD</dt>
            <dd className="is-num">{household.cccd || "Chưa cập nhật"}</dd>
          </div>
          <div className="hh-profile-meta-item">
            <dt>Tài khoản</dt>
            <dd className={`is-num ${household.accountId ? "is-ok" : "is-warn"}`.trim()}>
              {household.accountId ? household.accountUsername || "Đã cấp" : "Chưa cấp"}
            </dd>
          </div>
          <div className="hh-profile-meta-item">
            <dt>Tên trên QR</dt>
            <dd className={household.publicTraceConsent ? "is-consent" : "is-muted"}>
              {household.publicTraceConsent ? "Công khai" : "Ẩn danh"}
            </dd>
          </div>
        </dl>

        {hasProfileActions && (
          <div className="hh-profile-actions">
            {onEdit && (
              <button type="button" className="hh-profile-action-btn" onClick={onEdit}>
                <EditIcon size={14} aria-hidden="true" />
                <span>Sửa hồ sơ</span>
              </button>
            )}
            {onIssueAccount && (
              <button
                type="button"
                className={`hh-profile-action-btn ${household.accountId ? "" : "is-primary"}`.trim()}
                onClick={onIssueAccount}
              >
                <PersonIcon size={14} aria-hidden="true" />
                <span>{household.accountId ? "Cấp lại tài khoản" : "Cấp tài khoản"}</span>
              </button>
            )}
          </div>
        )}
      </section>

      <TabBar tabs={tabs} active={activeTab} onChange={setTab} />

      {activeTab === "plots" && (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Mã thửa</th>
                <th>Số thửa</th>
                <th>Số tờ</th>
                <th>Diện tích</th>
                <th>Giống</th>
                <th>Tọa độ</th>
                <th>Bản đồ</th>
              </tr>
            </thead>
            <tbody>
              <TableState
                colSpan={7}
                loading={plotsLoading}
                error={plotsError}
                empty={householdPlots.length === 0}
                emptyText="Chưa gán thửa đất"
                variant="parcelGrid"
                onRetry={() => void refreshPlots()}
              />
              {householdPlots.map((f) => {
                const p = f.properties;
                const center = plotCenterCoords(f);
                return (
                  <tr key={p.code}>
                    <td style={{ fontFamily: "var(--font-num-stack)", fontVariantNumeric: "tabular-nums", fontWeight: 700, color: zc.text, whiteSpace: "nowrap" }}>{p.code}</td>
                    <td style={{ fontVariantNumeric: "tabular-nums" }}>{p.parcel || "-"}</td>
                    <td style={{ fontVariantNumeric: "tabular-nums" }}>{p.sheet || "-"}</td>
                    <td style={{ fontWeight: 600, fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>{formatVn(p.areaHa, 2)} ha</td>
                    <td>{p.variety || "-"}</td>
                    <td style={{ fontFamily: "var(--font-num-stack)", fontVariantNumeric: "tabular-nums", fontSize: 12.5, whiteSpace: "nowrap" }}>
                      {formatCoords(center?.lat, center?.lng)}
                    </td>
                    <td>
                      <div style={{ display: "inline-flex", gap: 6, flexWrap: "nowrap", alignItems: "center" }}>
                        <button
                          type="button"
                          className="hh-profile-inline-link is-action"
                          onClick={() => {
                            onClose();
                            requestShowPlotOnMap(p.code);
                          }}
                          title="Mở bản đồ xem ranh giới thửa này"
                        >
                          <EyeIcon size={13} aria-hidden="true" />
                          <span>Ranh giới</span>
                        </button>
                        {center && (
                          <a
                            href={`https://www.google.com/maps?q=${center.lat},${center.lng}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="hh-profile-inline-link"
                          >
                            <MapPin size={13} aria-hidden="true" />
                            <span>Vị trí</span>
                          </a>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {activeTab === "journal" && (
        <div className="table-wrap">
          <table className="responsive-table hh-diary-table">
            <thead>
              <tr>
                <th>Ngày làm</th>
                <th>Mã thửa</th>
                <th>Công việc</th>
                <th>Chi tiết</th>
                <th>Người ghi</th>
                <th>Minh chứng</th>
              </tr>
            </thead>
            <tbody>
              <TableState
                colSpan={6}
                loading={journal.loading}
                error={journal.error}
                empty={journal.rows.length === 0}
                emptyText="Chưa có nhật ký"
                variant="journal"
                onRetry={() => void journal.refresh()}
              />
              {journal.rows.map((j) => (
                <tr key={`${j.kind}-${j.id}`}>
                  <td data-label="Ngày làm" style={{ fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>{formatDate(j.entryOn)}</td>
                  <td data-label="Mã thửa" style={{ fontFamily: "var(--font-num-stack)", fontVariantNumeric: "tabular-nums", fontWeight: 600, color: "#256b45", whiteSpace: "nowrap" }}>{j.plotCode || "-"}</td>
                  <td data-label="Công việc">{j.activity}</td>
                  <td data-label="Chi tiết" className="cell-wrap" style={{ fontSize: 12.5, color: "var(--text-secondary)" }}>{j.detail || "-"}</td>
                  <td data-label="Người ghi" style={{ fontSize: 12.5 }}>
                    <div>{j.recorder}</div>
                    {j.updatedByName && (
                      <div style={{ fontSize: 11.5, color: "#9a6712", fontWeight: 500, marginTop: 2 }}>
                        Đã sửa: {formatDiaryEditor(j.updatedByName, j.updatedByRole)}
                      </div>
                    )}
                  </td>
                  <td data-label="Minh chứng">
                    {(() => {
                      const rowUrls = extractSafeMediaUrls(j.photoUrls);
                      if (rowUrls.length > 0) {
                        return (
                          <button
                            type="button"
                            className="hh-profile-inline-link"
                            onPointerEnter={() => preloadMediaUrls(rowUrls, null, 1)}
                            onTouchStart={() => preloadMediaUrls(rowUrls, null, 1)}
                            onFocus={() => preloadMediaUrls(rowUrls, null, 1)}
                            onClick={() =>
                              setPreviewMedia({
                                urls: rowUrls,
                                title: household.name,
                                subtitle: [formatDate(j.entryOn), j.plotCode, j.activity].filter(Boolean).join(", "),
                              })
                            }
                          >
                            <span>{formatMediaPreviewButtonLabel(rowUrls)}</span>
                          </button>
                        );
                      }
                      if (j.hasPhoto) {
                        return <span className="badge badge-blue">Có minh chứng</span>;
                      }
                      return <span style={{ color: "var(--text-muted)" }}>-</span>;
                    })()}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {journal.total > DIARY_PAGE_SIZE && (
            <Pagination
              page={diaryPage}
              pageSize={DIARY_PAGE_SIZE}
              total={journal.total}
              unit="nhật ký"
              onChange={setDiaryPage}
            />
          )}
        </div>
      )}

      {activeTab === "violations" && canReadViolations && (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Ngày ghi</th>
                <th>Mức độ</th>
                <th>Nội dung</th>
                <th>Mã thửa</th>
                <th>Trạng thái</th>
              </tr>
            </thead>
            <tbody>
              <TableState
                colSpan={5}
                loading={violations.loading}
                error={violations.error}
                empty={violations.rows.length === 0}
                emptyText="Không có vi phạm"
                variant="warningFlag"
                onRetry={() => void violations.refresh()}
              />
              {violations.rows.map((v) => {
                const sev = badgeOf(SEVERITY, v.severity);
                const st = badgeOf(VIOLATION_STATUS, v.status);
                return (
                  <tr key={v.id}>
                    <td style={{ fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>{formatDate(v.detectedOn)}</td>
                    <td>
                      <span className={`badge ${sev.badge}`}>{sev.label}</span>
                    </td>
                    <td className="cell-wrap">
                      <div style={{ fontWeight: 600 }}>{v.title}</div>
                      {v.description && (
                        <div style={{ fontSize: 12, color: "var(--text-secondary)", marginTop: 2 }}>{v.description}</div>
                      )}
                      {(() => {
                        const respUrls = extractSafeMediaUrls(v.farmerResponsePhotoUrls, v.farmerResponsePhotoUrl);
                        if (respUrls.length === 0) return null;
                        return (
                          <div style={{ marginTop: 6 }}>
                            <button
                              type="button"
                              className="hh-profile-inline-link"
                              onPointerEnter={() => preloadMediaUrls(respUrls, null, 1)}
                              onTouchStart={() => preloadMediaUrls(respUrls, null, 1)}
                              onFocus={() => preloadMediaUrls(respUrls, null, 1)}
                              onClick={() =>
                                setPreviewMedia({
                                  urls: respUrls,
                                  title: household.name,
                                  subtitle: `${formatMediaSubjectNoun(respUrls)} giải trình ngày ${formatDate(v.detectedOn)}`,
                                })
                              }
                            >
                              <EyeIcon size={14} aria-hidden="true" />
                              <span>{formatMediaPreviewButtonLabel(respUrls)}</span>
                            </button>
                          </div>
                        );
                      })()}
                    </td>
                    <td style={{ fontFamily: "var(--font-num-stack)", fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>{v.plotCode || "-"}</td>
                    <td>
                      <span className={`badge ${st.badge}`}>{st.label}</span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {violations.total > 20 && (
            <Pagination page={violationPage} pageSize={20} total={violations.total} unit="vi phạm" onChange={setViolationPage} />
          )}
        </div>
      )}

      {activeTab === "testing" && canReadTesting && (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Mã mẫu</th>
                <th>Mã thửa</th>
                <th>Ngày mẫu</th>
                <th>Cadimi</th>
                <th>Dư lượng</th>
                <th>Vàng O</th>
                <th>Kết quả</th>
              </tr>
            </thead>
            <tbody>
              <TableState
                colSpan={7}
                loading={labTests.loading}
                error={labTests.error}
                empty={labTests.rows.length === 0}
                emptyText="Chưa có kiểm nghiệm"
                variant="labFlask"
                onRetry={() => void labTests.refresh()}
              />
              {labTests.rows.map((t) => {
                const resBadge = badgeOf(LAB_RESULT, t.result);
                return (
                  <tr key={t.id}>
                    <td style={{ fontFamily: "var(--font-num-stack)", fontVariantNumeric: "tabular-nums", fontWeight: 600, color: "#256b45", whiteSpace: "nowrap" }}>{t.code}</td>
                    <td style={{ fontFamily: "var(--font-num-stack)", fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>{t.plotCode}</td>
                    <td style={{ fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>{formatDate(t.sampledOn)}</td>
                    <td style={{ fontVariantNumeric: "tabular-nums" }}>{formatVn(t.cdMgKg, 3)}</td>
                    <td style={{ fontVariantNumeric: "tabular-nums" }}>{formatVn(t.residueMgKg, 3)}</td>
                    <td>
                      <span className={`badge ${t.yellowOPositive ? "badge-red" : "badge-green"}`}>
                        {t.yellowOPositive ? "Dương tính" : "Âm tính"}
                      </span>
                    </td>
                    <td>
                      <span className={`badge ${resBadge.badge}`}>{resBadge.label}</span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {labTests.total > 20 && (
            <Pagination page={testPage} pageSize={20} total={labTests.total} unit="mẫu" onChange={setTestPage} />
          )}
        </div>
      )}

      {previewMedia && (
        <MediaBottomSheet
          urls={previewMedia.urls}
          title={previewMedia.title}
          subtitle={previewMedia.subtitle}
          onClose={() => setPreviewMedia(null)}
        />
      )}

      {signboardPickerOpen && (
        <Modal
          title="Chọn thửa xuất QR"
          onClose={() => setSignboardPickerOpen(false)}
          width={440}
          variant="modal"
        >
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {householdPlots.map((f) => {
              const p = f.properties;
              return (
                <button
                  key={p.code}
                  type="button"
                  className="hh-profile-action-btn"
                  style={{ justifyContent: "space-between", height: 42, padding: "0 14px" }}
                  onClick={() => {
                    setSignboardPickerOpen(false);
                    setSignboardPlot(featureToPortalPlot(f, zonePrefix, areaLabel));
                  }}
                >
                  <span style={{ fontFamily: "var(--font-num-stack)", fontVariantNumeric: "tabular-nums", fontWeight: 700, color: zc.text }}>
                    {p.code}
                  </span>
                  <span style={{ fontVariantNumeric: "tabular-nums", color: "var(--text-secondary)", fontWeight: 500 }}>
                    {formatVn(p.areaHa, 2)} ha{p.variety ? `, ${p.variety}` : ""}
                  </span>
                </button>
              );
            })}
          </div>
        </Modal>
      )}

      {signboardPlot && (
        <GardenSignboardModal
          plot={signboardPlot}
          householdName={household.name}
          onClose={() => setSignboardPlot(null)}
        />
      )}
    </Modal>
  );
}
