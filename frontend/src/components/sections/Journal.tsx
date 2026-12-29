"use client";

import { useEffect, useMemo, useState } from "react";
import { useAuth } from "@/components/auth/AuthProvider";
import { useApi, useApiList } from "@/hooks/use-api";
import {
  ADMIN_LAST_URL_KEY,
  readInitialUrlSubTab,
  usePersistedEditableSelection,
  usePersistedRecordSelection,
  usePersistedState,
  useUrlSubTab,
} from "@/lib/back-navigation";
import {
  acknowledgeAdminEntity,
  acknowledgeAdminScope,
  useAdminNotificationBadges,
  useAutoAcknowledgeAdminScope,
} from "@/lib/notification-badges";
import { daysSince } from "@/lib/portal-labels";
import BlockState from "@/components/admin/shared/BlockState";
import {
  AddIcon,
  ChecklistIcon,
  DetailIcon,
  EditIcon,
  EyeIcon,
  TrashIcon,
  UndoIcon,
} from "@/components/ui/PublicIcon";
import { SearchFilterBar } from "@/components/ui/SearchFilterBar";
import {
  ADMIN_JOURNAL_TAB_EVENT,
  consumePendingJournalReset,
  consumePendingJournalTab,
  type AdminJournalTabId,
} from "@/components/admin/shared/counts-events";
import DeleteDialog from "@/components/admin/shared/DeleteDialog";
import HouseholdAvatar from "@/components/admin/shared/HouseholdAvatar";
import Pagination from "@/components/admin/shared/Pagination";
import TabBar, { type TabItem } from "@/components/admin/shared/TabBar";
import { badgeOf, optionsOf, SEVERITY, VIOLATION_STATUS } from "@/components/admin/shared/labels";
import { useHouseholdOptions } from "@/components/admin/shared/options";
import { useDebounced } from "@/components/admin/shared/use-debounced";
import { getZoneColor } from "@/components/zones/zone-data";
import { JournalDetailModal } from "@/components/admin/journal/JournalModals";
import { SprayDetailModal } from "@/components/admin/journal/SprayFormModal";
import {
  ViolationDetailModal,
  ViolationFormModal,
  ViolationResolveModal,
} from "@/components/admin/journal/ViolationModals";
import {
  extractSafeMediaUrls,
  formatMediaPreviewButtonLabel,
  formatMediaSubjectNoun,
  MediaBottomSheet,
} from "@/components/ui/MediaBottomSheet";
import { preloadMediaUrls, scheduleIdleMediaWarmup } from "@/lib/media-preload";
import { formatDate, formatTime } from "@/utils/format";
import type { DashboardSummary } from "@/types/dashboard";
import type { JournalRow, SprayRow, ViolationRow } from "@/types/journal";

type Tab = AdminJournalTabId;
const PAGE_SIZE = 25;

const SEVERITY_OPTIONS = optionsOf(SEVERITY);
const VIOLATION_STATUS_OPTIONS = optionsOf(VIOLATION_STATUS);

type DiaryEntry = JournalRow & { kind: "journal" | "care" };
type DiaryEvent = {
  date: string;
  sprays: SprayRow[];
} & ({ kind: "journal" | "care"; entry: JournalRow } | { kind: "spray"; entry: null });

interface AdminDiaryDayGroup<T> {
  date: string;
  label: string;
  householdCount: number;
  items: T[];
}

function normalizeDayKey(raw: string | null | undefined): string {
  if (!raw) return "0000-00-00";
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(raw.trim());
  return m ? `${m[1]}-${m[2]}-${m[3]}` : raw.trim();
}

function formatAdminDayLabel(isoDate: string): string {
  if (isoDate === "0000-00-00") return "Chưa rõ ngày";
  const formatted = formatDate(isoDate);
  const diff = daysSince(isoDate);
  if (diff === 0) return `Hôm nay, ${formatted}`;
  if (diff === 1) return `Hôm qua, ${formatted}`;
  return formatted;
}

function groupDiaryRowsByDay<T>(
  rows: T[],
  getDate: (row: T) => string,
  getHouseholdKey: (row: T) => number | string,
): AdminDiaryDayGroup<T>[] {
  const buckets = new Map<string, { items: T[]; households: Set<number | string> }>();
  for (const row of rows) {
    const key = normalizeDayKey(getDate(row));
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = { items: [], households: new Set() };
      buckets.set(key, bucket);
    }
    bucket.items.push(row);
    bucket.households.add(getHouseholdKey(row));
  }
  return Array.from(buckets.entries())
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([date, bucket]) => ({
      date,
      label: formatAdminDayLabel(date),
      householdCount: bucket.households.size,
      items: bucket.items,
    }));
}

export default function Journal() {
  const { can } = useAuth();
  const canReadJournal = can("journal", "read");
  const canReadSpray = can("spray", "read");
  const canReadViolations = can("violations", "read");
  const canVerifyDiary = can("approvals", "read");

  const canCreateViolation = can("violations", "create");
  const canUpdateViolation = can("violations", "update");
  const canDeleteViolation = can("violations", "delete");

  const isJournalTab = (raw: string): raw is Tab =>
    raw === "journal" || raw === "violations";

  const [tab, setTab] = useState<Tab>(
    () => consumePendingJournalTab() ?? readInitialUrlSubTab("sub", "journal", isJournalTab, ADMIN_LAST_URL_KEY),
  );

  const selectTab = useUrlSubTab<Tab>(
    "sub",
    tab,
    setTab,
    "journal",
    isJournalTab,
  );

  // Filters & pagination for unified Cultivation & Spray Journal
  const [jSearch, setJSearch] = useState("");
  const debouncedJSearch = useDebounced(jSearch);
  const [jHouseholdId, setJHouseholdId] = usePersistedState("admin:journal:hh", "");
  const [jPage, setJPage] = usePersistedState("admin:journal:page", 1);

  // Filters & pagination for Violations
  const [vSearch, setVSearch] = useState("");
  const debouncedVSearch = useDebounced(vSearch);
  const [vSeverity, setVSeverity] = usePersistedState("admin:violations:severity", "");
  const [vStatus, setVStatus] = usePersistedState("admin:violations:status", "");
  const [vPage, setVPage] = usePersistedState("admin:violations:page", 1);

  const diary = useApiList<DiaryEvent>(canReadJournal && canReadSpray ? "journal/diary" : null, {
    q: debouncedJSearch || undefined,
    householdId: jHouseholdId || undefined,
    page: jPage,
    pageSize: PAGE_SIZE,
  });
  const safeJPage = Math.max(1, Math.min(jPage, Math.ceil(diary.total / PAGE_SIZE)));
  if (diary.raw && safeJPage !== jPage) setJPage(safeJPage);
  const journalRows = useMemo(() => diary.rows.flatMap<DiaryEntry>((event) =>
    event.entry ? [{ ...event.entry, kind: event.kind }] : []), [diary.rows]);
  const sprayRows = useMemo(() => diary.rows.flatMap((event) => event.sprays), [diary.rows]);

  const violationsList = useApiList<ViolationRow>(canReadViolations ? "violations" : null, {
    q: debouncedVSearch || undefined,
    severity: vSeverity || undefined,
    status: vStatus || undefined,
    page: vPage,
    pageSize: PAGE_SIZE,
  });

  useEffect(() => {
    const applyReset = () => {
      setJSearch("");
      setJHouseholdId("");
      setJPage(1);
      void diary.refresh();
    };
    if (consumePendingJournalReset()) {
      queueMicrotask(applyReset);
    }
    const onTab = (event: Event) => {
      const storedTab = consumePendingJournalTab();
      const shouldReset = consumePendingJournalReset();
      const next = (event as CustomEvent<Tab>).detail ?? storedTab;
      if (shouldReset) {
        applyReset();
      }
      if (next) selectTab(next);
    };
    window.addEventListener(ADMIN_JOURNAL_TAB_EVENT, onTab);
    return () => window.removeEventListener(ADMIN_JOURNAL_TAB_EVENT, onTab);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectTab]);

  const [viewingSpray, setViewingSpray] = usePersistedRecordSelection(
    "admin:spray:view",
    sprayRows,
    (r) => r.id,
    diary.loading,
  );

  // Options for selectors
  const { households, options: householdOptions } = useHouseholdOptions();
  const householdById = useMemo(
    () => new Map(households.map((h) => [Number(h.id), h])),
    [households],
  );

  // Dashboard summary
  const { data: summary, refresh: refreshSummary } = useApi<DashboardSummary>("/dashboard/summary");

  const openViolations =
    summary?.counts?.openViolations ??
    (canReadViolations ? violationsList.rows.filter((v) => v.status === "open").length : 0);

  // Modals for Journal
  const [viewingJournal, setViewingJournal] = usePersistedRecordSelection(
    "admin:journal:view",
    journalRows,
    (r) => `${r.kind}-${r.id}`,
    diary.loading,
  );

  // Modals for Violations
  const [viewingViolation, setViewingViolation] = usePersistedRecordSelection(
    "admin:violations:view",
    violationsList.rows,
    (r) => r.id,
    violationsList.loading,
  );
  const [resolvingViolation, setResolvingViolation] = usePersistedRecordSelection(
    "admin:violations:resolve",
    violationsList.rows,
    (r) => r.id,
    violationsList.loading,
  );
  const [editingViolation, setEditingViolation] = usePersistedEditableSelection(
    "admin:violations:edit",
    violationsList.rows,
    (r) => r.id,
    violationsList.loading,
  );
  const [deletingViolation, setDeletingViolation] = useState<ViolationRow | null>(null);
  const [previewMedia, setPreviewMedia] = usePersistedState<{
    urls: string[];
    title: string;
    subtitle?: string;
  } | null>(
    "admin:journal:preview-media",
    null,
    (v): v is { urls: string[]; title: string; subtitle?: string } | null =>
      v === null || (typeof v === "object" && v !== null && Array.isArray((v as { urls?: unknown }).urls)),
  );

  const { getSubBadge } = useAdminNotificationBadges();

  const tabs: TabItem<Tab>[] = [
    {
      id: "journal",
      label: "Canh tác",
      badge: diary.total,
      pendingBadge: getSubBadge("journal", "journal"),
    },
    ...(canReadViolations
      ? [
        {
          id: "violations" as const,
          label: "Vi phạm",
          badge: openViolations || violationsList.total,
          pendingBadge: getSubBadge("journal", "violations"),
        },
      ]
      : []),
  ];

  const activeTab: Tab = !canReadViolations && tab === "violations" ? "journal" : tab;

  useAutoAcknowledgeAdminScope("journal", activeTab);

  useEffect(() => {
    const activeViolationId = viewingViolation?.id ?? resolvingViolation?.id;
    if (activeViolationId) {
      acknowledgeAdminEntity("journal", "violations", activeViolationId);
    }
  }, [viewingViolation?.id, resolvingViolation?.id]);

  useEffect(() => {
    if (viewingJournal?.id || viewingSpray?.id) {
      acknowledgeAdminScope("journal", "journal");
    }
  }, [viewingJournal?.id, viewingSpray?.id]);

  const journalDayGroups = useMemo(
    () => groupDiaryRowsByDay(diary.rows, (r) => r.date, (r) => r.entry?.householdId ?? r.sprays[0].householdId),
    [diary.rows],
  );

  useEffect(() => {
    if (activeTab !== "journal" || !diary.rows.length) return;
    const urls = [...journalRows, ...sprayRows].flatMap((row) => extractSafeMediaUrls(row.photoUrls, row.photoUrl));
    return scheduleIdleMediaWarmup(urls);
  }, [activeTab, diary.rows, journalRows, sprayRows]);

  return (
    <>
      {tabs.length > 1 && (
        <TabBar
          tabs={tabs}
          active={activeTab}
          onChange={selectTab}
          onActivate={(id) => acknowledgeAdminScope("journal", id)}
        />
      )}

      {activeTab === "journal" && (
        <>
          <SearchFilterBar
            value={jSearch}
            onChange={(next) => {
              setJSearch(next);
              setJPage(1);
            }}
            placeholder="Tìm hộ, mã thửa, công việc…"
            filterModalTitle="Lọc nhật ký"
            filters={[
              {
                id: "household",
                label: "Nông hộ",
                value: jHouseholdId,
                allLabel: "Tất cả nông hộ",
                options: householdOptions,
                onChange: (next) => {
                  setJHouseholdId(next);
                  setJPage(1);
                },
              },
            ]}
          />

          {jHouseholdId ? (
            <div className="admin-diary-active-filter">
              <span className="admin-diary-active-filter-text">
                Lọc theo hộ:{" "}
                <strong>
                  {householdById.get(Number(jHouseholdId))?.name ?? `Mã hộ ${jHouseholdId}`}
                </strong>
              </span>
              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={() => {
                  setJHouseholdId("");
                  setJPage(1);
                }}
              >
                <UndoIcon size={14} aria-hidden="true" />
                <span>Bỏ lọc hộ</span>
              </button>
            </div>
          ) : null}

          <BlockState
            loading={diary.loading}
            error={diary.error}
            empty={diary.rows.length === 0}
            emptyText="Chưa có nhật ký"
            variant="journal"
            onRetry={diary.refresh}
          />

          {journalDayGroups.length > 0 && (
            <>
              <div className="admin-diary-day-groups">
                {journalDayGroups.map((group) => (
                  <section key={group.date} className="admin-diary-day-group" aria-label={`Nhật ký ngày ${group.label}`}>
                    <div className="admin-diary-day-head">
                      <span className="admin-diary-day-label">{group.label}</span>
                      <span className="admin-diary-day-count">
                        {group.householdCount > 1
                          ? `${group.householdCount} hộ, ${group.items.length} bản ghi`
                          : `${group.items.length} bản ghi`}
                      </span>
                    </div>
                    <ul className="admin-diary-day-card" role="list">
                      {group.items.map((item) => {
                        if (item.entry) {
                          const j = item.entry;
                          const hhInfo = householdById.get(Number(j.householdId));
                          const zc = getZoneColor(j.plotCode);
                          const declaredTime = formatTime(j.serverRecordedAt || j.clientCapturedAt) || "Trong ngày";
                          const avatarUrl = j.householdAvatarUrl ?? hhInfo?.avatarUrl;
                          const lateDays = j.lateDeclarationDays ?? 0;
                          const execDay = normalizeDayKey(j.entryOn);
                          const isBackdatedGroup = execDay !== "0000-00-00" && execDay !== item.date;
                          const isVerified = j.verificationStatus === "verified" || j.trustLevel === 1;
                          const isNeedCheck = j.verificationStatus !== "verified" && (j.trustLevel === 3 || lateDays > 2);
                          const plotAndTask = [
                            j.plotCode ? `Thửa ${j.plotCode}` : "",
                            j.activity || "",
                          ]
                            .filter(Boolean)
                            .join(", ");

                          return (
                            <li key={`${item.kind}-${j.id}`}>
                              <button
                                type="button"
                                className="admin-diary-row admin-diary-ledger-row"
                                onPointerEnter={() => preloadMediaUrls(j.photoUrls, j.photoUrl, 1)}
                                onTouchStart={() => preloadMediaUrls(j.photoUrls, j.photoUrl, 1)}
                                onFocus={() => preloadMediaUrls(j.photoUrls, j.photoUrl, 1)}
                                onClick={() => setViewingJournal({ ...j, kind: item.kind })}
                              >
                                <HouseholdAvatar
                                  name={j.householdName}
                                  avatarUrl={avatarUrl}
                                  bg={zc.gradient}
                                  fg={zc.onGradient}
                                />
                                <span className="admin-diary-ledger-body">
                                  <span className="admin-diary-main">
                                    <strong className="admin-diary-hh">{j.householdName}</strong>
                                    <span className="admin-diary-plot">
                                      {isBackdatedGroup
                                        ? `${plotAndTask}, làm ${formatDate(j.entryOn)}`
                                        : plotAndTask}
                                    </span>
                                  </span>
                                  <span
                                    className={`admin-diary-meta-stack ${isVerified ? "is-verified" : isNeedCheck ? "is-warn" : ""
                                      }`.trim()}
                                  >
                                    <span className="admin-diary-time">{declaredTime}</span>
                                    <span
                                      className={`admin-diary-verify-sub ${isVerified ? "is-verified" : isNeedCheck ? "is-warn" : ""
                                        }`.trim()}
                                    >
                                      {j.verificationStatus === "verified"
                                        ? "Đã xác minh"
                                        : j.trustLevel === 3
                                          ? lateDays > 0
                                            ? `Cần xác minh, chậm ${lateDays} ngày`
                                            : "Cần xác minh"
                                          : j.trustLevel === 1
                                            ? lateDays > 0
                                              ? `Xác thực cao, chậm ${lateDays} ngày`
                                              : "Xác thực cao"
                                            : lateDays > 0
                                              ? `Tự khai báo, chậm ${lateDays} ngày`
                                              : "Tự khai báo"}
                                    </span>
                                  </span>
                                </span>
                              </button>
                              {item.sprays.map((spray) => (
                                <button
                                  key={spray.id}
                                  type="button"
                                  className="btn btn-outline btn-sm admin-diary-linked-spray"
                                  onClick={() => setViewingSpray(spray)}
                                >
                                  Xem phun thuốc, {spray.pesticideName}
                                </button>
                              ))}
                            </li>
                          );
                        }

                        const s = item.sprays[0];
                        const hhInfo = householdById.get(Number(s.householdId));
                        const firstHhPlot = hhInfo?.plotCodesSummary?.split(",")[0]?.trim();
                        const zc = getZoneColor(s.plotCode || firstHhPlot || hhInfo?.villageName || String(s.householdId));
                        const declaredTime = formatTime(s.serverRecordedAt || s.clientCapturedAt) || "Trong ngày";
                        const avatarUrl = s.householdAvatarUrl ?? hhInfo?.avatarUrl;
                        const lateDays = s.lateDeclarationDays ?? 0;
                        const execDay = normalizeDayKey(s.sprayedOn);
                        const isBackdatedGroup = execDay !== "0000-00-00" && execDay !== item.date;
                        const isVerified = s.verificationStatus === "verified" || s.trustLevel === 1;
                        const isNeedCheck = s.verificationStatus !== "verified" && (s.trustLevel === 3 || lateDays > 2);
                        const sprayPlotAndTask = [
                          s.plotCode ? `Thửa ${s.plotCode}` : "Toàn vườn",
                          s.pesticideName ? `Phun thuốc: ${s.pesticideName}` : "Phun thuốc",
                        ].join(", ");

                        return (
                          <li key={`spray-${s.id}`}>
                            <button
                              type="button"
                              className="admin-diary-row admin-diary-ledger-row"
                              onPointerEnter={() => preloadMediaUrls(s.photoUrls, s.photoUrl, 1)}
                              onTouchStart={() => preloadMediaUrls(s.photoUrls, s.photoUrl, 1)}
                              onFocus={() => preloadMediaUrls(s.photoUrls, s.photoUrl, 1)}
                              onClick={() => setViewingSpray(s)}
                            >
                              <HouseholdAvatar
                                name={s.householdName}
                                avatarUrl={avatarUrl}
                                bg={zc.gradient}
                                fg={zc.onGradient}
                              />
                              <span className="admin-diary-ledger-body">
                                <span className="admin-diary-main">
                                  <strong className="admin-diary-hh">{s.householdName}</strong>
                                  <span className="admin-diary-plot">
                                    {isBackdatedGroup
                                      ? `${sprayPlotAndTask}, phun ${formatDate(s.sprayedOn)}`
                                      : sprayPlotAndTask}
                                  </span>
                                </span>
                                <span
                                  className={`admin-diary-meta-stack ${isVerified ? "is-verified" : isNeedCheck ? "is-warn" : ""
                                    }`.trim()}
                                >
                                  <span className="admin-diary-time">{declaredTime}</span>
                                  <span
                                    className={`admin-diary-verify-sub ${isVerified ? "is-verified" : isNeedCheck ? "is-warn" : ""
                                      }`.trim()}
                                  >
                                    {s.verificationStatus === "verified"
                                      ? "Đã xác minh"
                                      : s.trustLevel === 3
                                        ? lateDays > 0
                                          ? `Cần xác minh, chậm ${lateDays} ngày`
                                          : "Cần xác minh"
                                        : s.trustLevel === 1
                                          ? lateDays > 0
                                            ? `Xác thực cao, chậm ${lateDays} ngày`
                                            : "Xác thực cao"
                                          : lateDays > 0
                                            ? `Tự khai báo, chậm ${lateDays} ngày`
                                            : "Tự khai báo"}
                                  </span>
                                </span>
                              </span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </section>
                ))}
              </div>
              <div className="admin-diary-pagination">
                <Pagination
                  page={safeJPage}
                  pageSize={PAGE_SIZE}
                  total={diary.total}
                  unit="bản ghi"
                  onChange={setJPage}
                />
              </div>
            </>
          )}
        </>
      )}

      {activeTab === "violations" && canReadViolations && (
        <>
          <SearchFilterBar
            value={vSearch}
            onChange={(next) => {
              setVSearch(next);
              setVPage(1);
            }}
            placeholder="Tìm vi phạm, hộ, mã thửa…"
            filterModalTitle="Lọc vi phạm"
            filters={[
              {
                id: "severity",
                label: "Mức độ",
                value: vSeverity,
                allLabel: "Mọi mức độ",
                options: SEVERITY_OPTIONS,
                onChange: (next) => {
                  setVSeverity(next);
                  setVPage(1);
                },
              },
              {
                id: "status",
                label: "Trạng thái",
                value: vStatus,
                allLabel: "Mọi trạng thái",
                options: VIOLATION_STATUS_OPTIONS,
                onChange: (next) => {
                  setVStatus(next);
                  setVPage(1);
                },
              },
            ]}
            createAction={
              canCreateViolation ? (
                <button type="button" className="btn btn-primary" onClick={() => setEditingViolation("new")}>
                  <AddIcon size={15} aria-hidden="true" />
                  <span>Báo vi phạm</span>
                </button>
              ) : undefined
            }
          />

          <BlockState
            loading={violationsList.loading}
            error={violationsList.error}
            empty={violationsList.rows.length === 0}
            emptyText="Không có vi phạm"
            variant="warningFlag"
            onRetry={() => void violationsList.refresh()}
          />

          {violationsList.rows.length > 0 && (
            <>
              <div>
                {violationsList.rows.map((v) => {
                  const sev = badgeOf(SEVERITY, v.severity);
                  const st = badgeOf(VIOLATION_STATUS, v.status);
                  return (
                    <div key={v.id} className={`violation-item ${v.severity}`}>
                      <div className="violation-body">
                        <div className="violation-head">
                          <div className="violation-badges">
                            <span className={`badge ${sev.badge}`}>{sev.label}</span>
                            <span className={`badge ${st.badge}`}>{st.label}</span>
                          </div>
                          <div className="violation-title">{v.title}</div>
                        </div>
                        {v.description && <div className="violation-desc">{v.description}</div>}
                        {v.farmerResponse && (
                          <div
                            style={{
                              marginTop: 8,
                              padding: "8px 12px",
                              borderRadius: "var(--r-md)",
                              background: "#f3f7ee",
                              border: "none",
                              outline: "none",
                              fontSize: 12.5,
                            }}
                          >
                            <strong>Giải trình của hộ:</strong> {v.farmerResponse}
                            {(() => {
                              const respUrls = extractSafeMediaUrls(v.farmerResponsePhotoUrls, v.farmerResponsePhotoUrl);
                              if (respUrls.length === 0) return null;
                              return (
                                <button
                                  type="button"
                                  style={{ marginLeft: 8, gap: 4, cursor: "pointer", border: "none", fontFamily: "inherit" }}
                                  className="badge badge-blue"
                                  onPointerEnter={() => preloadMediaUrls(respUrls, null, 1)}
                                  onTouchStart={() => preloadMediaUrls(respUrls, null, 1)}
                                  onFocus={() => preloadMediaUrls(respUrls, null, 1)}
                                  onClick={() =>
                                    setPreviewMedia({
                                      urls: respUrls,
                                      title: v.householdLabel,
                                      subtitle: `${formatMediaSubjectNoun(respUrls)} giải trình ngày ${formatDate(v.detectedOn)}`,
                                    })
                                  }
                                >
                                  <EyeIcon size={13} aria-hidden="true" />
                                  <span>{formatMediaPreviewButtonLabel(respUrls)}</span>
                                </button>
                              );
                            })()}
                          </div>
                        )}
                        {v.resolutionNotes && (
                          <div style={{ marginTop: 6, fontSize: 12.5, color: "#277a48" }}>
                            <strong>Xử lý ngày {formatDate(v.resolvedOn)}:</strong> {v.resolutionNotes}
                          </div>
                        )}
                        <div className="violation-meta">
                          <span>Hộ: {v.householdLabel}</span>
                          <span>Ngày: {formatDate(v.detectedOn)}</span>
                          <span>Thửa: {v.plotCode || "-"}</span>
                        </div>
                      </div>
                      <div className="violation-actions">
                        <button
                          type="button"
                          className="btn btn-outline btn-sm"
                          aria-label="Chi tiết vi phạm"
                          title="Chi tiết"
                          onClick={() => setViewingViolation(v)}
                        >
                          <DetailIcon size={14} aria-hidden="true" />
                          <span>Chi tiết</span>
                        </button>
                        {canUpdateViolation && v.status === "open" && (
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            aria-label="Xử lý vi phạm"
                            title="Xử lý"
                            onClick={() => setResolvingViolation(v)}
                          >
                            <ChecklistIcon size={15} aria-hidden="true" />
                            <span>Xử lý</span>
                          </button>
                        )}
                        {canUpdateViolation && (
                          <button
                            type="button"
                            className="btn btn-outline btn-sm"
                            aria-label="Sửa vi phạm"
                            title="Sửa"
                            onClick={() => setEditingViolation(v)}
                          >
                            <EditIcon size={14} aria-hidden="true" />
                            <span>Sửa</span>
                          </button>
                        )}
                        {canDeleteViolation && (
                          <button
                            type="button"
                            className="btn btn-danger btn-sm"
                            aria-label="Xóa vi phạm"
                            title="Xóa"
                            onClick={() => setDeletingViolation(v)}
                          >
                            <TrashIcon size={14} aria-hidden="true" />
                            <span>Xóa</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
              <div className="admin-diary-pagination">
                <Pagination
                  page={vPage}
                  pageSize={PAGE_SIZE}
                  total={violationsList.total}
                  unit="vi phạm"
                  onChange={setVPage}
                />
              </div>
            </>
          )}
        </>
      )}

      {viewingJournal && (
        <JournalDetailModal
          entry={viewingJournal}
          canVerify={canVerifyDiary && viewingJournal.kind === "journal"}
          onVerified={() => void diary.refresh()}
          onClose={() => setViewingJournal(null)}
        />
      )}

      {viewingSpray && (
        <SprayDetailModal
          record={viewingSpray}
          canVerify={canVerifyDiary}
          onVerified={() => void diary.refresh()}
          onClose={() => setViewingSpray(null)}
        />
      )}

      {viewingViolation && (
        <ViolationDetailModal
          violation={viewingViolation}
          canUpdate={canUpdateViolation}
          onClose={() => setViewingViolation(null)}
          onResolve={() => {
            setResolvingViolation(viewingViolation);
          }}
          onEdit={() => {
            setEditingViolation(viewingViolation);
          }}
        />
      )}

      {resolvingViolation && (
        <ViolationResolveModal
          violation={resolvingViolation}
          onClose={() => setResolvingViolation(null)}
          onResolved={() => {
            void violationsList.refresh();
            void refreshSummary();
          }}
        />
      )}

      {editingViolation && (
        <ViolationFormModal
          initial={editingViolation === "new" ? null : editingViolation}
          households={households}
          householdOptions={householdOptions}
          onClose={() => setEditingViolation(null)}
          onSaved={() => {
            void violationsList.refresh();
            void refreshSummary();
          }}
        />
      )}

      {deletingViolation && (
        <DeleteDialog
          title="Xóa vi phạm"
          message={
            <>
              Xóa vi phạm <strong>{deletingViolation.title}</strong> của {deletingViolation.householdLabel}?
            </>
          }
          path={`/violations/${deletingViolation.id}`}
          successMessage="Đã xóa cảnh báo vi phạm."
          onClose={() => setDeletingViolation(null)}
          onDeleted={() => {
            setViewingViolation(null);
            void violationsList.refresh();
            void refreshSummary();
          }}
        />
      )}

      {previewMedia && (
        <MediaBottomSheet
          urls={previewMedia.urls}
          title={previewMedia.title}
          subtitle={previewMedia.subtitle}
          onClose={() => setPreviewMedia(null)}
        />
      )}
    </>
  );
}
