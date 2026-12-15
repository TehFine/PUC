"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Bell, PublicIcon } from "@/components/ui/PublicIcon";
import { toast } from "@/components/ui/Toast";
import {
  notifyCountsChanged,
  requestAdminNavigate,
  requestApprovalTab,
  requestHarvestTab,
  requestJournalTab,
  requestSystemTab,
  requestTestingTab,
} from "@/components/admin/shared/counts-events";
import HouseholdAvatar from "@/components/admin/shared/HouseholdAvatar";
import { DrawerSummaryFooter, EmptyState, Sheet } from "@/components/portal/ui";
import { getZoneColor } from "@/components/zones/zone-data";
import { refreshMountedApiQueries } from "@/hooks/use-api";
import {
  invalidateQueries,
  NOTIFICATIONS_PATH,
  optimisticMarkNotificationRead,
  useSharedQuery,
} from "@/hooks/use-portal";
import { api } from "@/lib/api-client";
import { resetOverlayHistoryOnRouteLeave, usePersistedState } from "@/lib/back-navigation";
import { markNotificationsReadBatch } from "@/lib/notification-badges";
import {
  isDiaryReminderNotification,
  isFarmerDiaryNotification,
  isPlotMapUpdateNotification,
  isSecurityWarningNotification,
  resolveNotificationIcon,
} from "@/lib/notification-icons";
import type { Tone } from "@/lib/portal-labels";
import { isRealtimeStreamConnected, useRealtimeNotifications } from "@/lib/realtime-notifications";
import type { NotificationItem, NotificationList } from "@/types/notifications";
import { formatDate, formatTime, groupNotificationsByDay } from "@/utils/format";

function formatDiaryNotificationBody(item: NotificationItem): string | null {
  if (!item.body) return null;
  const lowerTitle = item.title.toLowerCase();
  const lowerLink = (item.link || "").toLowerCase();
  if (
    item.kind !== "protocol" &&
    !lowerTitle.includes("nhật ký") &&
    !lowerLink.includes("section=journal") &&
    !lowerLink.includes("spray")
  ) {
    return item.body;
  }
  const trimmed = item.body.trim();
  const createdDate = formatDate(item.createdAt);

  const trailingDateClock = /^(.*?)\s*\((\d{2}\/\d{2}\/\d{4})(?:\s+\d{1,2}:\d{2})?\)\.?$/.exec(trimmed);
  if (trailingDateClock) {
    const [, prefix, workDate] = trailingDateClock;
    return workDate === createdDate
      ? prefix.trim()
      : `${prefix.trim()}, ngày thực hiện ${workDate}`;
  }

  const backdatedClock = /^(.*?)\s*\((làm|phun)\s+(\d{2}\/\d{2}\/\d{4}),\s*cập nhật\s+\d{2}\/\d{2}\/\d{4}(?:\s+\d{1,2}:\d{2})?\)\.?$/i.exec(
    trimmed,
  );
  if (backdatedClock) {
    const [, prefix, verb, workDate] = backdatedClock;
    return `${prefix.trim()}, ${verb.toLowerCase()} ngày ${workDate}`;
  }

  const staffRecordedClock = /^(.*?)\s*\(([^()]+?),\s*(\d{2}\/\d{2}\/\d{4})(?:\s+\d{1,2}:\d{2})?\)\.?$/.exec(
    trimmed,
  );
  if (staffRecordedClock) {
    const [, prefix, recorderLabel, workDate] = staffRecordedClock;
    return workDate === createdDate
      ? `${prefix.trim()}, ${recorderLabel.trim()}`
      : `${prefix.trim()}, ${recorderLabel.trim()}, ngày ${workDate}`;
  }

  return trimmed;
}

interface DiaryHouseholdActorDisplay {
  name: string;
  avatarUrl: string | null;
  bg: string;
  fg: string;
  prefixText: string;
  messageText: string;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function stripLeadingHouseholdPrefix(raw: string): string {
  return raw.trim().replace(/^hộ\s+/i, "").trim();
}

function isAdminHouseholdDiaryNotification(item: NotificationItem): boolean {
  if (isSecurityWarningNotification(item) || isPlotMapUpdateNotification(item)) {
    return false;
  }
  const link = (item.link || "").toLowerCase();
  const title = (item.title || "").toLowerCase();
  if (
    link.includes("sub=trace-requests") ||
    link.includes("sub=deletions") ||
    link.includes("sub=stamps") ||
    link.includes("section=system") ||
    link.includes("section=news") ||
    link.includes("section=catalog") ||
    link.includes("section=harvest") ||
    link.includes("section=approval") ||
    link.includes("section=registrations") ||
    link.startsWith("/trace/")
  ) {
    return false;
  }
  return (
    isFarmerDiaryNotification(item) ||
    isDiaryReminderNotification(item) ||
    item.kind === "protocol" ||
    link.includes("section=journal") ||
    link.includes("section=spray") ||
    link.includes("sub=spray") ||
    title.includes("nhật ký canh tác") ||
    title.includes("nhật ký phun thuốc") ||
    title.includes("lộ trình chăm sóc")
  );
}

function extractFallbackHouseholdName(displayTitle: string, bodyText: string | null): string {
  const leadVerbMatch = /^(?:hộ\s+)?(.+?)\s+(?:mới cập nhật|vừa xóa|vừa cập nhật|đã phản hồi|trễ\s+\d+\s+ngày)\b/i.exec(
    displayTitle,
  );
  if (leadVerbMatch?.[1]) {
    return stripLeadingHouseholdPrefix(leadVerbMatch[1]);
  }
  const alertMatch = /^(?:cảnh báo|lưu ý)[^:]*:\s*(?:hộ\s+)?(.+?)\s+(?:khai báo|phun thuốc|ghi nhận|thực hiện|-)\b/i.exec(
    displayTitle,
  );
  if (alertMatch?.[1]) {
    return stripLeadingHouseholdPrefix(alertMatch[1]);
  }
  const parenMatch = /\(([^()]+)\)\s+đã hoàn tất quy trình/i.exec(displayTitle);
  if (parenMatch?.[1]) {
    return stripLeadingHouseholdPrefix(parenMatch[1]);
  }
  if (bodyText) {
    const bodyHouseholdMatch = /^hộ\s+(.+?)\s+(?:khai báo|phun thuốc|ghi nhận)\b/i.exec(bodyText);
    if (bodyHouseholdMatch?.[1]) {
      return stripLeadingHouseholdPrefix(bodyHouseholdMatch[1]);
    }
  }
  return "";
}

function resolveDiaryHouseholdActor(
  item: NotificationItem,
  displayTitle: string,
  bodyText: string | null,
): DiaryHouseholdActorDisplay | null {
  if (!isAdminHouseholdDiaryNotification(item)) {
    return null;
  }
  const cleanName = item.householdName
    ? stripLeadingHouseholdPrefix(item.householdName)
    : extractFallbackHouseholdName(displayTitle, bodyText);
  if (!cleanName) {
    return null;
  }

  const plotMatch = /\bthửa\s+([A-Za-z0-9_-]+)/i.exec(`${item.title} ${item.body ?? ""}`);
  const zc = getZoneColor(item.householdCode || plotMatch?.[1] || cleanName);

  const namePattern = new RegExp(`^(?:hộ\\s+)?${escapeRegExp(cleanName)}\\b\\s*`, "i");
  const alertPrefixPattern = new RegExp(
    `^((?:cảnh báo|lưu ý)[^:]*:\\s*)(?:hộ\\s+)?${escapeRegExp(cleanName)}\\b\\s*`,
    "i",
  );

  let prefixText = "";
  let actionPart = displayTitle.trim();

  if (namePattern.test(actionPart)) {
    actionPart = actionPart.replace(namePattern, "").trim();
  } else {
    const alertMatched = alertPrefixPattern.exec(actionPart);
    if (alertMatched) {
      prefixText = alertMatched[1].trim() + " ";
      actionPart = actionPart.slice(alertMatched[0].length).trim();
    }
  }

  let cleanBody = bodyText ? bodyText.replace(/\s+/g, " ").trim() : "";
  if (cleanBody) {
    const redundantBodyLead = new RegExp(`^(?:hộ\\s+)?${escapeRegExp(cleanName)}\\s*(?:[-,:]\\s*)`, "i");
    cleanBody = cleanBody.replace(redundantBodyLead, "").trim();
  }

  const normalizedAction = actionPart.replace(/[.!?]+$/, "").trim();
  const normalizedBody = cleanBody.replace(/[.]+$/, "").trim();

  let messageText = "";
  if (normalizedAction && normalizedBody) {
    messageText = `${normalizedAction}: ${normalizedBody}.`;
  } else if (normalizedAction) {
    messageText = `${normalizedAction}.`;
  } else if (normalizedBody) {
    messageText = `${normalizedBody}.`;
  }

  return {
    name: cleanName,
    avatarUrl: item.householdAvatarUrl ?? null,
    bg: zc.gradient,
    fg: zc.onGradient,
    prefixText,
    messageText,
  };
}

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
  if (link.includes("sub=alerts") || link.startsWith("#system-alert-")) {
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
  if (link.includes("sub=alerts") || link.startsWith("#system-alert-")) return "Thông báo hệ thống";
  if (link.includes("section=system")) return "Quản lý tài khoản";
  if (link.includes("section=zones") || link.includes("section=map") || isPlotMapUpdateNotification(item)) {
    return "Bản đồ vùng trồng";
  }
  if (link.includes("section=households")) return "Danh sách nông hộ";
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
    link.includes("sub=trace-requests") ||
    link.includes("sub=deletions") ||
    link.includes("section=system") ||
    link.startsWith("#system-alert-")
  ) {
    const idMatch = /[?&]id=(\d+)/i.exec(rawLink);
    const parsedId = idMatch?.[1] ? Number(idMatch[1]) : null;
    if (link.includes("sub=trace-requests")) {
      requestSystemTab("trace-requests", parsedId);
    } else if (link.includes("sub=deletions")) {
      requestSystemTab("deletions", parsedId);
    } else if (link.includes("sub=audit") || isSecurityWarningNotification(item)) {
      requestSystemTab("audit");
    } else if (link.includes("sub=alerts") || link.startsWith("#system-alert-")) {
      requestSystemTab("alerts");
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
    requestAdminNavigate("news");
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

export function AdminNotificationBell({ enabled }: { enabled: boolean }) {
  const router = useRouter();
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
  const items = rawItems ?? [];
  const newestNotifId = rawItems && rawItems.length > 0
    ? rawItems.reduce((max, n) => (n.id > max ? n.id : max), 0)
    : 0;
  const latestSeenNotifIdRef = useRef<number | null>(null);
  const selectedNotif = selectedNotifId !== null ? (items.find((n) => n.id === selectedNotifId) ?? null) : null;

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

  const unreadItems = items.filter((n) => !n.readAt);
  const readItems = items.filter((n) => Boolean(n.readAt));
  const unread =
    typeof notifications.data?.unread === "number"
      ? Math.max(unreadItems.length, notifications.data.unread)
      : unreadItems.length;
  const visibleItems = filter === "unread" ? unreadItems : readItems;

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

  const handleSelect = (item: NotificationItem) => {
    setSelectedNotifId(item.id);
    if (!item.readAt) {
      void markNotificationsReadBatch([item.id]);
    }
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
      <button
        type="button"
        className="admin-notif-btn"
        title="Thông báo"
        aria-label={unread > 0 ? `Thông báo (${unread} chưa đọc)` : "Thông báo"}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => {
          setOpen(true);
          invalidateQueries(NOTIFICATIONS_PATH);
        }}
      >
        <Bell size={17} />
        {unread > 0 && (
          <span className="admin-notif-badge">
            {unread > 99 ? "99+" : unread}
          </span>
        )}
      </button>

      {open && (() => {
        const selectedMeta = selectedNotif ? kindMeta(selectedNotif) : null;
        const selectedIcon = selectedNotif ? resolveNotificationIcon(selectedNotif) : null;
        const selectedBody = selectedNotif ? formatDiaryNotificationBody(selectedNotif) : null;
        const selectedDiaryActor = selectedNotif
          ? resolveDiaryHouseholdActor(selectedNotif, selectedNotif.title.trim(), selectedBody)
          : null;
        const selectedActionLabel = selectedNotif ? resolveAdminActionLabel(selectedNotif) : null;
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
            {selectedNotif && selectedMeta && selectedIcon ? (
              <article className="notif-detail-surface">
                <div className="notif-detail-head">
                  <span className="notif-detail-category" style={{ color: toneTextColor(selectedMeta.tone) }}>
                    {selectedDiaryActor ? (
                      <span className="notif-detail-avatar" aria-hidden="true">
                        <HouseholdAvatar
                          name={selectedDiaryActor.name}
                          avatarUrl={selectedDiaryActor.avatarUrl}
                          bg={selectedDiaryActor.bg}
                          fg={selectedDiaryActor.fg}
                        />
                      </span>
                    ) : (
                      <PublicIcon
                        src={selectedIcon.src}
                        size={selectedIcon.detailSize ?? 19}
                        color={selectedIcon.color}
                        aria-hidden="true"
                      />
                    )}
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
                  {selectedNotif.title}
                </h3>

                {selectedBody && <p className="notif-detail-body">{selectedBody}</p>}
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
                      style={{ width: "100%", justifyContent: "center", minHeight: 36, color: "#14372f" }}
                    >
                      {markingAll ? "Đang xử lý…" : "Đọc hết"}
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
                  <div className="admin-notif-day-list">
                    {groupNotificationsByDay(visibleItems).map((group) => (
                      <section key={group.dayKey} className="admin-notif-day-group" aria-label={group.heading}>
                        <div className="admin-notif-day-heading">{group.heading}</div>
                        <div className="admin-notif-card-list">
                          {group.items.map((item) => {
                            const meta = kindMeta(item);
                            const timeLabel = formatTime(item.createdAt);
                            const bodyText = formatDiaryNotificationBody(item);
                            const notifIcon = resolveNotificationIcon(item);
                            const rawTitle = item.title.trim();
                            const redundantPrefix = `${meta.label}:`;
                            const displayTitle =
                              rawTitle.toLowerCase().startsWith(redundantPrefix.toLowerCase()) &&
                                rawTitle.length > redundantPrefix.length
                                ? rawTitle.slice(redundantPrefix.length).trim()
                                : rawTitle;
                            const singleLinePreview = bodyText
                              ? bodyText.replace(/\s+/g, " ").trim()
                              : meta.label;
                            const diaryActor = resolveDiaryHouseholdActor(item, displayTitle, bodyText);
                            return (
                              <button
                                key={item.id}
                                type="button"
                                className={`admin-notif-card has-lead-icon${diaryActor ? " is-diary-actor" : ""} ${item.readAt ? "is-read" : "is-unread"
                                  }${isSecurityWarningNotification(item) ? " is-security" : ""}`}
                                onClick={() => handleSelect(item)}
                              >
                                {diaryActor ? (
                                  <span className="admin-notif-lead-slot is-avatar" aria-hidden="true">
                                    <HouseholdAvatar
                                      name={diaryActor.name}
                                      avatarUrl={diaryActor.avatarUrl}
                                      bg={diaryActor.bg}
                                      fg={diaryActor.fg}
                                    />
                                  </span>
                                ) : (
                                  <span
                                    className={`admin-notif-lead-slot${notifIcon.isIllustration ? " is-illustration" : ""}`}
                                    aria-hidden="true"
                                  >
                                    <PublicIcon
                                      src={notifIcon.src}
                                      size={notifIcon.size ?? 22}
                                      color={notifIcon.color}
                                      className="admin-notif-lead-icon"
                                    />
                                  </span>
                                )}
                                {diaryActor ? (
                                  <span className="admin-notif-card-content is-actor-flow">
                                    <p className="admin-notif-actor-copy">
                                      {diaryActor.prefixText && (
                                        <span className="admin-notif-actor-prefix">{diaryActor.prefixText}</span>
                                      )}
                                      <strong className="admin-notif-actor-name" data-no-translate="true">
                                        {diaryActor.name}
                                      </strong>
                                      {diaryActor.messageText ? ` ${diaryActor.messageText}` : ""}
                                      {timeLabel && (
                                        <>
                                          {" "}
                                          <span className="admin-notif-actor-time">{timeLabel}</span>
                                        </>
                                      )}
                                    </p>
                                  </span>
                                ) : (
                                  <span className="admin-notif-card-content">
                                    <span className="admin-notif-card-top">
                                      <strong className="admin-notif-card-title">{displayTitle}</strong>
                                      {timeLabel && <span className="admin-notif-card-time">{timeLabel}</span>}
                                    </span>
                                    <p className="admin-notif-card-body">{singleLinePreview}</p>
                                  </span>
                                )}
                              </button>
                            );
                          })}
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

