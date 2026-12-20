"use client";

import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import {
  ADMIN_SYSTEM_TAB_EVENT,
  consumePendingSystemTab,
  type AdminSystemTabId,
} from "@/components/admin/shared/counts-events";
import { useAuth } from "@/components/auth/AuthProvider";
import AccountsTab from "@/components/settings/AccountsTab";
import {
  ADMIN_LAST_URL_KEY,
  readInitialUrlSubTab,
  useUrlSubTab,
} from "@/lib/back-navigation";
import TabBar from "@/components/admin/shared/TabBar";
import {
  acknowledgeAdminScope,
  useAdminNotificationBadges,
  useAutoAcknowledgeAdminScope,
} from "@/lib/notification-badges";

const AuditLogTab = dynamic(() => import("@/components/settings/AuditLogTab"));
const DeletionRequestsTab = dynamic(() => import("@/components/settings/DeletionRequestsTab"));
const RolesTab = dynamic(() => import("@/components/settings/RolesTab"));
const TraceAccessLogsTab = dynamic(() => import("@/components/settings/TraceAccessLogsTab"));
const TraceAccessRequestsTab = dynamic(() => import("@/components/settings/TraceAccessRequestsTab"));

type Tab = AdminSystemTabId;

const isSystemTab = (raw: string): raw is Tab =>
  raw === "accounts" ||
  raw === "deletions" ||
  raw === "trace-requests" ||
  raw === "trace-logs" ||
  raw === "roles" ||
  raw === "audit";

export default function SystemSettings() {
  const { can } = useAuth();
  const canReadDeletionRequests = can("deletion-requests", "read");
  const canReadTraceRequests = can("trace-requests", "read");
  const canReadTraceLogs = can("approvals", "read");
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

  const tabs: { id: Tab; label: string; pendingBadge?: number }[] = [
    { id: "accounts", label: "Tài khoản", pendingBadge: getSubBadge("system", "accounts") },
    ...(canReadTraceRequests
      ? [
        {
          id: "trace-requests" as const,
          label: "Cấp quyền QR",
          pendingBadge: getSubBadge("system", "trace-requests"),
        },
      ]
      : []),
    ...(canReadTraceLogs
      ? [
        {
          id: "trace-logs" as const,
          label: "Nhật ký quét QR",
          pendingBadge: getSubBadge("system", "trace-logs"),
        },
      ]
      : []),
    ...(canReadDeletionRequests
      ? [
        {
          id: "deletions" as const,
          label: "Duyệt xóa",
          pendingBadge: getSubBadge("system", "deletions"),
        },
      ]
      : []),
    { id: "roles", label: "Phân quyền", pendingBadge: getSubBadge("system", "roles") },
    { id: "audit", label: "Nhật ký", pendingBadge: getSubBadge("system", "audit") },
  ];

  return (
    <>
      <TabBar
        tabs={tabs}
        active={tab}
        ariaLabel="Cài đặt hệ thống"
        onActivate={(id) => acknowledgeAdminScope("system", id)}
        onChange={selectTab}
      />

      {tab === "accounts" && <AccountsTab />}
      {tab === "trace-requests" && canReadTraceRequests && <TraceAccessRequestsTab />}
      {tab === "trace-logs" && canReadTraceLogs && <TraceAccessLogsTab />}
      {tab === "deletions" && <DeletionRequestsTab />}
      {tab === "roles" && <RolesTab />}
      {tab === "audit" && <AuditLogTab />}
    </>
  );
}
