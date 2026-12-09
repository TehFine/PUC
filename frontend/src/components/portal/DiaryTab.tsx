"use client";

import { useEffect, useMemo, useState } from "react";
import { DetailArrowIcon } from "@/components/ui/DetailArrowIcon";
import { PublicIcon } from "@/components/ui/PublicIcon";
import { usePortal } from "@/hooks/use-portal";
import { usePersistedRecordSelection, usePersistedState } from "@/lib/back-navigation";
import { isConstrainedImageMemory } from "@/lib/network";
import { useOfflineSyncState } from "@/lib/offline-sync";
import type {
  PortalJournalEntry,
  PortalList,
  PortalPlots,
  PortalSprayRecord,
} from "@/types/portal";
import { formatDiaryEditor, formatTime } from "@/utils/format";
import { JournalDetailModal, SprayDetailModal } from "./diary/DiaryDetailModals";
import { DiaryActivityVisual } from "./diary/DiaryActivityVisual";
import { PortalOfflineQueueSection } from "./diary/PortalOfflineQueueSection";
import {
  buildCombinedDiaryItems,
  getSprayPhiStatus,
  groupDiaryItemsByDay,
  prefetchDiaryActivityVisuals,
  SPRAY_ACTIVITY_NAME,
} from "./diary/diary-helpers";
import { UnifiedDiaryForm } from "./diary/UnifiedDiaryForm";
import type { PortalAction } from "./PortalSearch";
import { ProgressiveListFooter, useProgressiveCount } from "./shared/controls";
import { EmptyState, Sheet, StateBlock } from "./ui";

export default function DiaryTab({
  initialAction,
  onConsumeAction,
}: {
  initialAction?: PortalAction;
  onConsumeAction?: () => void;
} = {}) {
  const sync = useOfflineSyncState();
  const journal = usePortal<PortalList<PortalJournalEntry>>("journal");
  const spray = usePortal<PortalList<PortalSprayRecord>>("spray");
  const plots = usePortal<PortalPlots>("plots");
  const [persistedFormOpen, setPersistedFormOpen] = usePersistedState("portal:diary:form-open", false);
  const [persistedFormActivity, setPersistedFormActivity] = usePersistedState<string | null>(
    "portal:diary:form-activity",
    null,
    (v): v is string | null => v === null || typeof v === "string",
  );
  const [actionActive, setActionActive] = useState(
    () => initialAction === "journal-add" || initialAction === "spray-add",
  );
  const formOpen = actionActive || persistedFormOpen;
  const formInitialActivity =
    actionActive && initialAction === "spray-add"
      ? SPRAY_ACTIVITY_NAME
      : (persistedFormActivity ?? undefined);
  const setFormOpen = (next: boolean) => {
    if (!next) {
      setActionActive(false);
      onConsumeAction?.();
    }
    setPersistedFormOpen(next);
  };
  const setFormInitialActivity = (next: string | undefined) => setPersistedFormActivity(next ?? null);

  const [selectedJournal, setSelectedJournal] = usePersistedRecordSelection(
    "portal:diary:journal",
    journal.data?.data,
    (it) => it.id,
    journal.loading && !journal.data,
  );
  const [selectedSpray, setSelectedSpray] = usePersistedRecordSelection(
    "portal:diary:spray",
    spray.data?.data,
    (it) => it.id,
    spray.loading && !spray.data,
  );
  const plotsList = plots.data?.available ? plots.data.data : [];
  const hasPendingOfflineItems = sync.items.some(
    (it) => it.kind === "portal-journal" || it.kind === "portal-spray",
  );

  const combinedItems = useMemo(
    () => buildCombinedDiaryItems(journal.data?.data, spray.data?.data),
    [journal.data, spray.data],
  );

  const isLoading = (journal.loading && !journal.data) || (spray.loading && !spray.data);
  const combinedError = !journal.data && !spray.data ? (journal.error ?? spray.error) : null;
  const hasLoadedOnce = Boolean(journal.data || spray.data);
  const progressive = useProgressiveCount(combinedItems.length, 16, 16);
  const visibleItems = useMemo(
    () => combinedItems.slice(0, progressive.visibleCount),
    [combinedItems, progressive.visibleCount],
  );

  const dayGroups = useMemo(() => groupDiaryItemsByDay(visibleItems), [visibleItems]);

  useEffect(() => {
    const constrained = isConstrainedImageMemory();
    const win = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (typeof win.requestIdleCallback === "function") {
      const idleId = win.requestIdleCallback(() => prefetchDiaryActivityVisuals(constrained), {
        timeout: 1500,
      });
      return () => win.cancelIdleCallback?.(idleId);
    }
    const timer = window.setTimeout(() => prefetchDiaryActivityVisuals(constrained), 400);
    return () => window.clearTimeout(timer);
  }, []);

  return (
    <div className="pt-stack">
      <section className="pt-diary-section" aria-label="Nhật ký canh tác">
        <div className="pt-diary-header">
          <button
            type="button"
            className="pt-diary-create-btn"
            onClick={() => {
              setFormInitialActivity(undefined);
              setFormOpen(true);
            }}
            title="Ghi công việc chăm sóc hoặc phun thuốc mới"
          >
            <PublicIcon src="/writing.png" size={16} aria-hidden="true" />
            <span>Ghi nhật ký mới</span>
          </button>
        </div>
      </section>

      <PortalOfflineQueueSection kinds={["portal-journal", "portal-spray"]} />

      <section className="pt-diary-history-section" aria-labelledby="diary-history-heading">
        <div className="pt-diary-history-head">
          <h2 id="diary-history-heading" className="pt-plots-title">
            Lịch sử nhật ký
          </h2>
        </div>

        <StateBlock loading={isLoading} error={combinedError} />

        {hasLoadedOnce && combinedItems.length === 0 && (
          <EmptyState icon="diary" variant="journal">
            {hasPendingOfflineItems
              ? "Chưa có bản ghi đã đồng bộ. Bản ghi trong hàng đợi sẽ tự chuyển xuống đây khi có mạng."
              : "Chưa có nhật ký nào. Bấm “Ghi nhật ký mới” để lưu công việc đầu tiên."}
          </EmptyState>
        )}

        {dayGroups.length > 0 && (
          <>
            <div className="pt-diary-day-groups">
              {dayGroups.map((group) => (
                <div key={group.date} className="pt-diary-day-group">
                  <div className="pt-diary-day-head">
                    <span className="pt-diary-day-label">{group.label}</span>
                  </div>
                  <ul className="pt-diary-day-card" role="list">
                    {group.items.map((item) => {
                      if (item.kind === "journal") {
                        const entry = item.entry;
                        const lateDays = entry.lateDeclarationDays ?? 0;
                        const declaredTime = formatTime(
                          entry.serverRecordedAt || entry.clientCapturedAt || entry.createdAt,
                        );
                        const subNotes: string[] = [];
                        if (entry.trustLevel === 3) subNotes.push("Cần cán bộ xác minh");
                        if (lateDays > 0) subNotes.push(`Khai chậm ${lateDays} ngày`);
                        if (entry.updatedByName) {
                          subNotes.push(`Đã sửa bởi ${formatDiaryEditor(entry.updatedByName, entry.updatedByRole)}`);
                        }

                        return (
                          <li key={item.key}>
                            <div
                              role="button"
                              tabIndex={0}
                              className="pt-widget-item pt-diary-day-row"
                              onClick={() => setSelectedJournal(entry)}
                              onKeyDown={(e) => {
                                if (e.key === "Enter" || e.key === " ") {
                                  e.preventDefault();
                                  setSelectedJournal(entry);
                                }
                              }}
                              title="Bấm để xem chi tiết nhật ký"
                            >
                              <DiaryActivityVisual activity={entry.activity} variant="list" />
                              <span className="pt-diary-item-body">
                                <span className="pt-diary-item-title">{entry.activity}</span>
                                {entry.plotCode && (
                                  <span className="pt-diary-item-plot-sub">Thửa {entry.plotCode}</span>
                                )}
                                {subNotes.length > 0 && (
                                  <span className="pt-diary-item-sub">{subNotes.join(", ")}</span>
                                )}
                              </span>
                              {declaredTime && (
                                <span className="pt-diary-item-plot">{declaredTime}</span>
                              )}
                              <DetailArrowIcon className="pt-widget-item-arrow" size={22} />
                            </div>
                          </li>
                        );
                      }

                      const record = item.record;
                      const { remainingPhiDays: remPhi, inIsolation: inPhi } = getSprayPhiStatus(record);
                      const lateDays = record.lateDeclarationDays ?? 0;
                      const declaredTime = formatTime(
                        record.serverRecordedAt || record.clientCapturedAt || record.createdAt,
                      );
                      const subNotes: string[] = [];
                      if (record.trustLevel === 3) subNotes.push("Cần cán bộ xác minh");
                      if (inPhi) {
                        subNotes.push(`Cách ly còn ${remPhi} ngày`);
                      } else if (lateDays > 0) {
                        subNotes.push(`Khai chậm ${lateDays} ngày`);
                      }
                      if (record.updatedByName) {
                        subNotes.push(`Đã sửa bởi ${formatDiaryEditor(record.updatedByName, record.updatedByRole)}`);
                      }

                      return (
                        <li key={item.key}>
                          <div
                            role="button"
                            tabIndex={0}
                            className="pt-widget-item pt-diary-day-row"
                            onClick={() => setSelectedSpray(record)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" || e.key === " ") {
                                e.preventDefault();
                                setSelectedSpray(record);
                              }
                            }}
                            title="Bấm để xem chi tiết lần phun thuốc"
                          >
                            <DiaryActivityVisual activity={SPRAY_ACTIVITY_NAME} variant="list" />
                            <span className="pt-diary-item-body">
                              <span className="pt-diary-item-title">Phun thuốc: {record.pesticide}</span>
                              <span className="pt-diary-item-plot-sub">
                                {record.plotCode ? `Thửa ${record.plotCode}` : "Toàn vườn"}
                              </span>
                              {subNotes.length > 0 && (
                                <span className="pt-diary-item-sub">{subNotes.join(", ")}</span>
                              )}
                            </span>
                            {declaredTime && (
                              <span className="pt-diary-item-plot">{declaredTime}</span>
                            )}
                            <DetailArrowIcon className="pt-widget-item-arrow" size={22} />
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ))}
            </div>
            <ProgressiveListFooter
              hasMore={progressive.hasMore}
              remainingCount={progressive.remainingCount}
              sentinelRef={progressive.sentinelRef}
              onShowMore={progressive.showMore}
              unitLabel="nhật ký"
            />
          </>
        )}
      </section>

      {formOpen && (
        <UnifiedDiaryForm
          plotsList={plotsList}
          initialActivity={formInitialActivity}
          initialDraft={sync.workingDraft}
          onDone={() => {
            setFormOpen(false);
          }}
          onClose={() => {
            setFormOpen(false);
          }}
        />
      )}

      {selectedJournal && (
        <Sheet title="Chi tiết nhật ký canh tác" className="pt-diary-sheet" onClose={() => setSelectedJournal(null)}>
          <JournalDetailModal
            entry={selectedJournal}
            onClose={() => setSelectedJournal(null)}
            onDeleted={() => setSelectedJournal(null)}
          />
        </Sheet>
      )}

      {selectedSpray && (
        <Sheet title="Chi tiết lần phun thuốc" className="pt-diary-sheet" onClose={() => setSelectedSpray(null)}>
          <SprayDetailModal
            record={selectedSpray}
            onClose={() => setSelectedSpray(null)}
            onDeleted={() => setSelectedSpray(null)}
          />
        </Sheet>
      )}
    </div>
  );
}
