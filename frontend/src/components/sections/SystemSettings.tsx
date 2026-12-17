"use client";

import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import {
  ADMIN_SYSTEM_TAB_EVENT,
  consumePendingSystemTab,
  type AdminSystemTabId,
} from "@/components/admin/shared/counts-events";
import { useAuth } from "@/components/auth/AuthProvider";
import { AddIcon, QrCode } from "@/components/ui/PublicIcon";
import AccountsTab from "@/components/settings/AccountsTab";
import {
  ADMIN_LAST_URL_KEY,
  readInitialUrlSubTab,
  usePersistedState,
  useUrlSubTab,
} from "@/lib/back-navigation";
import { useAutoCenterDock } from "@/lib/dock-scroll";
import {
  acknowledgeAdminScope,
  useAdminNotificationBadges,
  useAutoAcknowledgeAdminScope,
} from "@/lib/notification-badges";

const AuditLogTab = dynamic(() => import("@/components/settings/AuditLogTab"));
const DeletionRequestsTab = dynamic(() => import("@/components/settings/DeletionRequestsTab"));
const RolesTab = dynamic(() => import("@/components/settings/RolesTab"));
const SystemAlertsTab = dynamic(() => import("@/components/settings/SystemAlertsTab"));
const TraceAccessRequestsTab = dynamic(() => import("@/components/settings/TraceAccessRequestsTab"));
const TraceAccessLogsModal = dynamic(() => import("@/components/settings/TraceAccessLogsModal"), { ssr: false });

type Tab = AdminSystemTabId;

const isSystemTab = (raw: string): raw is Tab =>
  raw === "accounts" ||
  raw === "deletions" ||
  raw === "trace-requests" ||
  raw === "roles" ||
  raw === "alerts" ||
  raw === "audit";

export default function SystemSettings() {
  const { can } = useAuth();
  const canCreateAccounts = can("accounts", "create");
  const canReadDeletionRequests = can("deletion-requests", "read");
  const canReadTraceRequests = can("trace-requests", "read");
  const canReadApprovals = can("approvals", "read");
  const { getSubBadge } = useAdminNotificationBadges();

  const [tab, setTab] = useState<Tab>(
    () =>
      consumePendingSystemTab() ??
      readInitialUrlSubTab("sub", "accounts", isSystemTab, ADMIN_LAST_URL_KEY),
  );
  const selectTab = useUrlSubTab<Tab>(
    "sub",
    tab,
    setTab,
    "accounts",
    isSystemTab,
  );
  const [createTrigger, setCreateTrigger] = useState(0);
  const [viewingTraceLogs, setViewingTraceLogs] = usePersistedState("admin:system:trace-logs", false);

  useAutoAcknowledgeAdminScope("system", tab);

  useEffect(() => {
    const handler = (event: Event) => {
      const storedTab = consumePendingSystemTab();
      const nextTab = (event as CustomEvent<string>).detail ?? storedTab;
      if (nextTab && isSystemTab(nextTab)) {
        selectTab(nextTab);
      }
    };
    window.addEventListener(ADMIN_SYSTEM_TAB_EVENT, handler);
    return () => window.removeEventListener(ADMIN_SYSTEM_TAB_EVENT, handler);
  }, [selectTab]);

  const tabBarRef = useAutoCenterDock<HTMLDivElement>(tab);

  const tabs: { id: Tab; label: string; badge?: number }[] = [
    { id: "accounts", label: "Tài khoản", badge: getSubBadge("system", "accounts") },
    ...(canReadTraceRequests
      ? [
        {
          id: "trace-requests" as const,
          label: "Cấp quyền QR",
          badge: getSubBadge("system", "trace-requests"),
        },
      ]
      : []),
    ...(canReadDeletionRequests
      ? [
        {
          id: "deletions" as const,
          label: "Duyệt xóa",
          badge: getSubBadge("system", "deletions"),
        },
      ]
      : []),
    { id: "roles", label: "Phân quyền", badge: getSubBadge("system", "roles") },
    { id: "alerts", label: "Thông báo", badge: getSubBadge("system", "alerts") },
    { id: "audit", label: "Nhật ký", badge: getSubBadge("system", "audit") },
  ];

  return (
    <>
      {((tab === "accounts" && canCreateAccounts) ||
        (tab === "trace-requests" && canReadTraceRequests && canReadApprovals)) && (
        <div className="page-header">
          <div className="header-actions">
            {tab === "accounts" && canCreateAccounts && (
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => setCreateTrigger((c) => c + 1)}
              >
                <AddIcon size={15} aria-hidden="true" />
                <span>Thêm tài khoản</span>
              </button>
            )}
            {tab === "trace-requests" && canReadTraceRequests && canReadApprovals && (
              <button
                type="button"
                className="btn btn-outline"
                onClick={() => setViewingTraceLogs(true)}
              >
                <QrCode size={15} aria-hidden="true" />
                <span>Nhật ký quét QR</span>
              </button>
            )}
          </div>
        </div>
      )}

      <div className="tab-bar" ref={tabBarRef}>
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            className={`tab-btn ${tab === t.id ? "active" : ""}`}
            onClick={() => {
              acknowledgeAdminScope("system", t.id);
              selectTab(t.id);
            }}
          >
            <span>{t.label}</span>
            {t.badge && t.badge > 0 ? (
              <span className="tab-badge">{t.badge > 99 ? "99+" : t.badge}</span>
            ) : null}
          </button>
        ))}
      </div>

      {tab === "accounts" && <AccountsTab createTrigger={createTrigger} />}
      {tab === "trace-requests" && canReadTraceRequests && <TraceAccessRequestsTab />}
      {tab === "deletions" && <DeletionRequestsTab />}
      {tab === "roles" && <RolesTab />}
      {tab === "alerts" && <SystemAlertsTab />}
      {tab === "audit" && <AuditLogTab />}
      {viewingTraceLogs && canReadTraceRequests && canReadApprovals && (
        <TraceAccessLogsModal onClose={() => setViewingTraceLogs(false)} />
      )}
    </>
  );
}
