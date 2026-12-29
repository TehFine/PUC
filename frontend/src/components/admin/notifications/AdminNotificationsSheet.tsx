"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAuth } from "@/components/auth/AuthProvider";
import { Bell, CheckCircle2 } from "@/components/ui/PublicIcon";
import {
  formatNotificationBodyForFeed,
  NotificationDetailAvatarBadge,
  NotificationDetailMedia,
  NotificationFeedRow,
  resolveNotificationFeedPresentation,
  sanitizeNotificationText,
} from "@/components/ui/NotificationFeedRow";
import { toast } from "@/components/ui/Toast";
import {
  notifyCountsChanged,
  requestAdminNavigate,
  requestApprovalTab,
  requestHarvestTab,
  requestJournalTab,
  requestNewsTab,
  requestSystemTab,
  requestTestingTab,
} from "@/components/admin/shared/counts-events";
import { DrawerSummaryFooter, EmptyState, Sheet } from "@/components/portal/ui";
import { refreshMountedApiQueries } from "@/hooks/use-api";
import {
  invalidateQueries,
  NOTIFICATIONS_PATH,
  optimisticMarkNotificationRead,
  revalidateNotificationsAfterDrawerOpen,
  useSharedQuery,
} from "@/hooks/use-portal";
import { api } from "@/lib/api-client";
import { resetOverlayHistoryOnRouteLeave, usePersistedState } from "@/lib/back-navigation";
import {
  canStaffSeeTarget,
  classifyAdminNotification,
  markNotificationsReadBatch,
} from "@/lib/notification-badges";
import {
  isPlotMapUpdateNotification,
  isSecurityWarningNotification,
} from "@/lib/notification-icons";
import type { Tone } from "@/lib/portal-labels";
import { isRealtimeStreamConnected, useRealtimeNotifications } from "@/lib/realtime-notifications";
import type { NotificationItem, NotificationList } from "@/types/notifications";
import { formatDate, formatTime, groupNotificationsByDay } from "@/utils/format";

function kindMeta(item: NotificationItem): { label: string; tone: Tone } {
  if (isSecurityWarningNotification(item)) {
    return { label: "Cảnh báo bảo mật", tone: "red" };
  }
  if (isPlotMapUpdateNotification(item)) {
    return { label: "Bản đồ thửa đất", tone: "green" };
  }
  const link = (item.link || "").toLowerCase();
  if (link.includes("sub=trace-requests")) {
    const isHandled =
      item.title.startsWith("Đã duyệt") ||
      item.title.startsWith("Đã cấp quyền") ||
      item.title.startsWith("Từ chối") ||
      item.title.startsWith("Đã thu hồi");
    return { label: "Quyền truy xuất QR", tone: isHandled ? "blue" : "gold" };
  }
  if (link.includes("sub=deletions")) {
    const isResolved = item.title.startsWith("Đã duyệt") || item.title.startsWith("Từ chối");
    return { label: "Duyệt xóa hộ", tone: isResolved ? "blue" : "red" };
  }
  if (
    link.includes("sub=alerts") ||
    link.includes("sub=notices") ||
    link.startsWith("#system-alert-")
  ) {
    return { label: "Thông báo điều hành", tone: "blue" };
  }
  if (link.includes("sub=registrations") || link.includes("section=registrations")) {
    return { label: "Tài khoản chờ duyệt", tone: "gold" };
  }
  if (link.includes("sub=stamps")) {
    return { label: "Tem truy xuất QR", tone: "green" };
  }
  if (link.includes("section=households")) {
    return { label: "Hồ sơ nông hộ", tone: "blue" };
  }
  if (link.includes("section=news")) {
    if (link.includes("sub=inquiries")) return { label: "Liên hệ hợp tác", tone: "blue" };
    return { label: "Bản tin HTX", tone: "green" };
  }
  if (item.kind === "training") {
    return { label: "Tập huấn kỹ thuật", tone: "green" };
  }
  if (item.kind === "violation") return { label: "Cảnh báo vi phạm", tone: "red" };
  if (item.kind === "protocol") {
    if (link.includes("sub=spray") || link.includes("section=spray")) {
      return { label: "Nhật ký phun thuốc", tone: "green" };
    }
    if (link.includes("section=journal") && !link.includes("tab=protocol")) {
      return { label: "Nhật ký canh tác", tone: "green" };
    }
    return { label: "Quy trình 2026-2027", tone: "gold" };
  }
  if (item.kind === "approval") return { label: "Hồ sơ chờ duyệt", tone: "blue" };
  if (item.kind === "harvest") return { label: "Khai báo thu hoạch", tone: "green" };
  if (item.kind === "lab" || item.kind === "schedule") return { label: "Kiểm tra, kiểm nghiệm", tone: "blue" };
  return { label: "Hệ thống", tone: "gray" };
}

function toneTextColor(tone: Tone): string {
  if (tone === "red") return "#b91c1c";
  if (tone === "gold") return "#9a6712";
  if (tone === "green") return "#15803d";
  if (tone === "blue") return "#14372f";
  return "#5f6d66";
}

function resolveAdminActionLabel(item: NotificationItem): string | null {
  const rawLink = (item.link || "").trim();
  const link = rawLink.toLowerCase();
  if (rawLink.startsWith("/trace/")) return "Hồ sơ truy xuất";
  if (link.includes("sub=trace-requests")) return "Yêu cầu truy xuất";
  if (link.includes("sub=deletions")) return "Yêu cầu xóa hộ";
  if (link.includes("sub=audit") || isSecurityWarningNotification(item)) return "Nhật ký bảo mật";
  if (
    link.includes("sub=alerts") ||
    link.includes("sub=notices") ||
    link.startsWith("#system-alert-")
  ) {
    return "Thông báo điều hành";
  }
  if (link.includes("section=system")) return "Quản lý tài khoản";
  if (link.includes("section=zones") || link.includes("section=map") || isPlotMapUpdateNotification(item)) {
    return "Bản đồ vùng trồng";
  }
  if (link.includes("section=households")) return "Danh sách nông hộ";
  if (link.includes("sub=inquiries")) return "Xem liên hệ";
  if (link.includes("section=news")) return "Bản tin HTX";
  if (item.kind === "training" || link.includes("section=catalog")) return "Danh mục tập huấn";
  if (link.includes("sub=spray") || link.includes("section=spray")) return "Nhật ký phun thuốc";
  if (item.kind === "violation" || link.includes("violation")) return "Danh sách vi phạm";
  if (item.kind === "protocol" || link.includes("tab=protocol") || link.includes("section=journal")) {
    return "Nhật ký canh tác";
  }
  if (link.includes("registration")) return "Duyệt tài khoản";
  if (link.includes("schedule")) return "Lịch kiểm tra";
  if (link.includes("minutes")) return "Biên bản kiểm tra";
  if (link.includes("section=approval") || item.kind === "approval") return "Hồ sơ chờ duyệt";
  if (link.includes("sub=stamps")) return "Cấp phát tem QR";
  if (link.includes("sub=plans")) return "Lịch thu hoạch";
  if (link.includes("section=harvest") || item.kind === "harvest") return "Quản lý lô hàng";
  if (link.includes("section=testing") || item.kind === "lab") return "Phiếu kiểm nghiệm";
  return rawLink ? "Mở mục này" : null;
}

function navigateAdminNotification(
  item: NotificationItem,
  pushRoute: (href: string) => void,
) {
  const rawLink = item.link || "";
  const link = rawLink.toLowerCase();
  if (rawLink.startsWith("/trace/")) {
    resetOverlayHistoryOnRouteLeave();
    pushRoute(rawLink);
    return;
  }
  if (
    link.includes("sub=alerts") ||
    link.includes("sub=notices") ||
    link.startsWith("#system-alert-")
  ) {
    requestNewsTab("notices");
    return;
  }
  if (
    link.includes("sub=trace-requests") ||
    link.includes("sub=deletions") ||
    link.includes("section=system")
  ) {
    const idMatch = /[?&]id=(\d+)/i.exec(rawLink);
    const parsedId = idMatch?.[1] ? Number(idMatch[1]) : null;
    if (link.includes("sub=trace-requests")) {
      requestSystemTab("trace-requests", parsedId);
    } else if (link.includes("sub=deletions")) {
      requestSystemTab("deletions", parsedId);
    } else if (link.includes("sub=audit") || isSecurityWarningNotification(item)) {
      requestSystemTab("audit");
    } else {
      requestSystemTab("accounts");
    }
    return;
  }
  if (link.includes("section=zones") || link.includes("section=map") || isPlotMapUpdateNotification(item)) {
    requestAdminNavigate("zones");
    return;
  }
  if (link.includes("section=households")) {
    requestAdminNavigate("households");
    return;
  }
  if (link.includes("section=news")) {
    if (link.includes("sub=inquiries")) {
      const match = /#inquiry-([1-9]\d{0,14})$/.exec(link);
      requestNewsTab("inquiries", match ? Number(match[1]) : null);
    } else {
      requestNewsTab("articles");
    }
    return;
  }
  if (item.kind === "training" || link.includes("section=catalog")) {
    requestAdminNavigate("catalog");
    return;
  }
  if (link.includes("sub=spray") || link.includes("section=spray")) {
    requestJournalTab("journal", { resetFilters: true });
    return;
  }
  if (item.kind === "protocol" || link.includes("tab=protocol")) {
    requestJournalTab("journal", { resetFilters: true });
    return;
  }
  if (item.kind === "violation" || link.includes("violation")) {
    requestJournalTab("violations");
    return;
  }
  if (
    link.includes("section=schedule") ||
    link.includes("sub=schedule") ||
    (item.kind === "schedule" && !link.includes("minutes"))
  ) {
    requestTestingTab("schedule");
    return;
  }
  if (link.includes("section=minutes") || link.includes("sub=minutes") || link.includes("minutes")) {
    requestTestingTab("minutes");
    return;
  }
  if (
    link.includes("section=registrations") ||
    link.includes("section=approval") ||
    item.kind === "approval"
  ) {
    if (link.includes("registration")) requestApprovalTab("registrations");
    else requestApprovalTab("pending");
    return;
  }
  if (link.includes("section=harvest") || item.kind === "harvest") {
    if (link.includes("sub=stamps")) requestHarvestTab("stamps");
    else if (link.includes("sub=plans")) requestHarvestTab("plans");
    else requestAdminNavigate("harvest");
    return;
  }
  if (link.includes("section=testing") || item.kind === "lab") {
    requestTestingTab("tests");
    return;
  }
  if (link.includes("section=journal")) {
    requestJournalTab("journal", { resetFilters: true });
    return;
  }
  requestAdminNavigate("dashboard");
}

export function AdminNotificationBell({
  enabled,
  variant = "header",
}: {
  enabled: boolean;
  variant?: "header" | "sidebar";
}) {
  const router = useRouter();
  const { can } = useAuth();
  const [open, setOpen] = usePersistedState("admin:notif:open", false);
  const [selectedNotifId, setSelectedNotifId] = usePersistedState<number | null>(
    "admin:notif:selected-id",
    null,
    (v): v is number | null => v === null || (typeof v === "number" && Number.isInteger(v)),
  );
  const [filter, setFilter] = usePersistedState<"unread" | "read">(
    "admin:notif:filter",
    "unread",
    (v): v is "unread" | "read" => v === "unread" || v === "read",
  );
  const [markingAll, setMarkingAll] = useState(false);

  useRealtimeNotifications(enabled);
  const notifications = useSharedQuery<NotificationList>(enabled ? NOTIFICATIONS_PATH : null);
  const rawItems = notifications.data?.data;
  const items = useMemo(() => rawItems ?? [], [rawItems]);
  const newestNotifId = useMemo(
    () => (items.length > 0 ? items.reduce((max, n) => (n.id > max ? n.id : max), 0) : 0),
    [items],
  );
  const latestSeenNotifIdRef = useRef<number | null>(null);
  const selectedNotif = useMemo(
    () => (selectedNotifId !== null ? (items.find((n) => n.id === selectedNotifId) ?? null) : null),
    [items, selectedNotifId],
  );

  useEffect(() => {
    if (!enabled || newestNotifId <= 0) return;
    if (latestSeenNotifIdRef.current === null) {
      latestSeenNotifIdRef.current = newestNotifId;
      return;
    }
    if (newestNotifId > latestSeenNotifIdRef.current) {
      latestSeenNotifIdRef.current = newestNotifId;
      refreshMountedApiQueries();
      notifyCountsChanged();
    }
  }, [enabled, newestNotifId]);

  const { unreadItems, readItems } = useMemo(() => {
    const nextUnread: NotificationItem[] = [];
    const nextRead: NotificationItem[] = [];
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (item.readAt) nextRead.push(item);
      else nextUnread.push(item);
    }
    return { unreadItems: nextUnread, readItems: nextRead };
  }, [items]);

  const unread =
    typeof notifications.data?.unread === "number"
      ? Math.max(unreadItems.length, notifications.data.unread)
      : unreadItems.length;
  const visibleItems = filter === "unread" ? unreadItems : readItems;

  const handleSelect = useCallback(
    (item: NotificationItem) => {
      setSelectedNotifId(item.id);
      if (!item.readAt) {
        void markNotificationsReadBatch([item.id]);
      }
    },
    [setSelectedNotifId],
  );

  const preparedGroups = useMemo(() => {
    if (!open || selectedNotif !== null || visibleItems.length === 0) return [];
    return groupNotificationsByDay(visibleItems).map((group) => ({
      dayKey: group.dayKey,
      heading: group.heading,
      rows: group.items.map((item) => {
        const meta = kindMeta(item);
        return {
          id: item.id,
          timeLabel: formatTime(item.createdAt),
          isRead: Boolean(item.readAt),
          isSecurity: isSecurityWarningNotification(item),
          presentation: resolveNotificationFeedPresentation(item, {
            viewer: "admin",
            redundantCategoryPrefix: meta.label,
          }),
          onSelect: () => handleSelect(item),
        };
      }),
    }));
  }, [open, selectedNotif, visibleItems, handleSelect]);

  useEffect(() => {
    if (!enabled) return;
    let lastTriggerAt = 0;
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      const now = Date.now();
      if (now - lastTriggerAt < 3_000) return;
      lastTriggerAt = now;
      invalidateQueries(NOTIFICATIONS_PATH);
    };
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible" && !isRealtimeStreamConnected()) {
        invalidateQueries(NOTIFICATIONS_PATH);
      }
    }, 60_000);
    window.addEventListener("focus", onVisible);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", onVisible);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [enabled]);

  if (!enabled) return null;

  const handleOpenDrawer = () => {
    setOpen(true);
    revalidateNotificationsAfterDrawerOpen(isRealtimeStreamConnected());
  };

  const handleOpenDestination = (item: NotificationItem) => {
    const rawLink = (item.link || "").trim();
    refreshMountedApiQueries();
    notifyCountsChanged();
    if (rawLink.startsWith("/trace/")) {
      navigateAdminNotification(item, (href) => router.push(href));
      return;
    }
    setSelectedNotifId(null);
    setOpen(false);
    navigateAdminNotification(item, (href) => router.push(href));
  };

  const handleMarkAll = async () => {
    setMarkingAll(true);
    optimisticMarkNotificationRead();
    try {
      await api.post("/notifications/read-all");
      invalidateQueries(NOTIFICATIONS_PATH);
      notifyCountsChanged();
      toast.success("Đã đánh dấu đã đọc tất cả");
    } catch {
      invalidateQueries(NOTIFICATIONS_PATH);
    } finally {
      setMarkingAll(false);
    }
  };

  return (
    <>
      {variant === "sidebar" ? (
        <button
          type="button"
          className={`nav-item sidebar-utility-btn ${open ? "active" : ""}`}
          title="Thông báo"
          aria-label={unread > 0 ? `Thông báo (${unread} chưa đọc)` : "Thông báo"}
          aria-expanded={open}
          aria-haspopup="dialog"
          onClick={handleOpenDrawer}
        >
          <Bell size={21} className="nav-item-icon" aria-hidden="true" />
          <span className="nav-item-label">Thông báo</span>
          {unread > 0 && (
            <span className="nav-badge">
              {unread > 99 ? "99+" : unread}
            </span>
          )}
        </button>
      ) : (
        <button
          type="button"
          className="admin-notif-btn"
          title="Thông báo"
          aria-label={unread > 0 ? `Thông báo (${unread} chưa đọc)` : "Thông báo"}
          aria-expanded={open}
          aria-haspopup="dialog"
          onClick={handleOpenDrawer}
        >
          <Bell size={19} />
          {unread > 0 && (
            <span className="admin-notif-badge">
              {unread > 99 ? "99+" : unread}
            </span>
          )}
        </button>
      )}

      {open && (() => {
        const selectedMeta = selectedNotif ? kindMeta(selectedNotif) : null;
        const selectedBody = selectedNotif ? formatNotificationBodyForFeed(selectedNotif) : null;
        const selectedPresentation = selectedNotif
          ? resolveNotificationFeedPresentation(selectedNotif, {
            viewer: "admin",
            redundantCategoryPrefix: selectedMeta?.label,
          })
          : null;
        const canOpenSelectedDestination = selectedNotif
          ? (() => {
            const rawLink = (selectedNotif.link || "").trim();
            if (!rawLink) return false;
            if (rawLink.startsWith("/trace/")) return true;
            const target = classifyAdminNotification(selectedNotif);
            return target ? canStaffSeeTarget(target, can) : true;
          })()
          : false;
        const selectedActionLabel =
          selectedNotif && canOpenSelectedDestination ? resolveAdminActionLabel(selectedNotif) : null;
        const selectedTime = selectedNotif ? formatTime(selectedNotif.createdAt) : "";
        const selectedDate = selectedNotif ? formatDate(selectedNotif.createdAt) : "";

        return (
          <Sheet
            variant="drawer"
            title={selectedNotif ? "Chi tiết thông báo" : "Thông báo"}
            onBack={selectedNotif ? () => setSelectedNotifId(null) : undefined}
            backLabel="Quay lại danh sách thông báo"
            onClose={() => {
              setSelectedNotifId(null);
              setOpen(false);
            }}
            className={`pt-notif-sheet ${selectedNotif ? "is-detail-open" : ""}`.trim()}
            footer={
              selectedNotif && selectedActionLabel ? (
                <DrawerSummaryFooter
                  actions={
                    <div className="pt-notif-detail-actions">
                      <button
                        type="button"
                        className="pt-btn pt-btn-primary"
                        onClick={() => handleOpenDestination(selectedNotif)}
                      >
                        {selectedActionLabel}
                      </button>
                    </div>
                  }
                />
              ) : undefined
            }
          >
            {selectedNotif && selectedMeta && selectedPresentation ? (
              <article className="notif-detail-surface">
                <div className="notif-detail-head">
                  <span className="notif-detail-category" style={{ color: toneTextColor(selectedMeta.tone) }}>
                    <NotificationDetailAvatarBadge avatar={selectedPresentation.avatar} />
                    <span>{selectedMeta.label}</span>
                  </span>
                  <span className="notif-detail-timestamp">
                    {selectedTime ? `${selectedTime}, ${selectedDate}` : selectedDate}
                  </span>
                </div>

                <h3
                  className={`notif-detail-title ${isSecurityWarningNotification(selectedNotif) ? "is-danger" : ""
                    }`.trim()}
                >
                  {sanitizeNotificationText(selectedNotif.title)}
                </h3>

                {selectedBody && <p className="notif-detail-body">{selectedBody}</p>}

                <NotificationDetailMedia mediaUrl={selectedNotif.mediaUrl} />
              </article>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 8 }}>
                  <div className="tab-bar" role="tablist" aria-label="Bộ lọc thông báo" style={{ marginBottom: 0 }}>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={filter === "unread"}
                      className={`tab-btn ${filter === "unread" ? "active" : ""}`}
                      onClick={() => setFilter("unread")}
                    >
                      Chưa đọc
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={filter === "read"}
                      className={`tab-btn ${filter === "read" ? "active" : ""}`}
                      onClick={() => setFilter("read")}
                    >
                      Đã đọc
                    </button>
                  </div>

                  {filter === "unread" && unread > 0 && (
                    <button
                      type="button"
                      className="btn btn-sm btn-filter-toggle"
                      onClick={() => void handleMarkAll()}
                      disabled={markingAll}
                      style={{ width: "100%", justifyContent: "center", minHeight: 36 }}
                    >
                      <CheckCircle2 size={14} aria-hidden="true" />
                      <span>{markingAll ? "Đang xử lý…" : "Đọc hết"}</span>
                    </button>
                  )}
                </div>

                {visibleItems.length === 0 ? (
                  <EmptyState
                    icon="ok"
                    variant={items.length > 0 && filter === "read" ? "inboxRead" : "notify"}
                  >
                    {items.length === 0
                      ? "Chưa có thông báo"
                      : filter === "unread"
                        ? "Không có tin mới"
                        : "Chưa có tin đã đọc"}
                  </EmptyState>
                ) : (
                  <div className="notif-ig-day-list admin-notif-day-list">
                    {preparedGroups.map((group) => (
                      <section key={group.dayKey} className="notif-ig-day-group admin-notif-day-group" aria-label={group.heading}>
                        <div className="notif-ig-day-heading admin-notif-day-heading">{group.heading}</div>
                        <div className="notif-ig-list admin-notif-card-list">
                          {group.rows.map((row) => (
                            <NotificationFeedRow
                              key={row.id}
                              as="button"
                              presentation={row.presentation}
                              timeLabel={row.timeLabel}
                              isRead={row.isRead}
                              isSecurity={row.isSecurity}
                              extraClassName="admin-notif-card"
                              onSelect={row.onSelect}
                            />
                          ))}
                        </div>
                      </section>
                    ))}
                  </div>
                )}
              </div>
            )}
          </Sheet>
        );
      })()}
    </>
  );
}

