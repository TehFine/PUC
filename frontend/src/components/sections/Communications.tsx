"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import {
  ADMIN_NEWS_TAB_EVENT,
  consumePendingNewsTab,
  type AdminNewsTabId,
} from "@/components/admin/shared/counts-events";
import TabBar from "@/components/admin/shared/TabBar";
import { useAuth } from "@/components/auth/AuthProvider";
import { SkeletonCards } from "@/components/ui/Skeleton";
import { ADMIN_LAST_URL_KEY, readInitialUrlSubTab, useUrlSubTab } from "@/lib/back-navigation";
import { lazyChunk } from "@/lib/lazy-chunk";
import {
  acknowledgeAdminScope,
  useAdminNotificationBadges,
  useAutoAcknowledgeAdminScope,
} from "@/lib/notification-badges";

const TabLoading = () => <SkeletonCards count={2} label="Đang tải dữ liệu…" />;

const NewsAdmin = dynamic(() => lazyChunk(() => import("@/components/sections/NewsAdmin")), {
  ssr: false,
  loading: TabLoading,
});
const FarmerNoticesTab = dynamic(
  () => lazyChunk(() => import("@/components/admin/communications/FarmerNoticesTab")),
  { ssr: false, loading: TabLoading },
);

type CommTab = AdminNewsTabId;

const isCommTab = (raw: string): raw is CommTab => raw === "articles" || raw === "notices";

/** Phân mục Truyền thông: Bản tin công khai và Thông báo điều hành toàn hệ thống. */
export default function Communications() {
  const { can } = useAuth();
  const canNews = can("news", "read");
  const canNotices = can("system-alerts", "read");
  const fallback: CommTab = canNews ? "articles" : "notices";
  const { getSubBadge } = useAdminNotificationBadges();

  const [tab, setTab] = useState<CommTab>(
    () =>
      consumePendingNewsTab() ??
      readInitialUrlSubTab("sub", fallback, isCommTab, ADMIN_LAST_URL_KEY),
  );
  const selectTab = useUrlSubTab<CommTab>("sub", tab, setTab, fallback, isCommTab);

  useEffect(() => {
    const handler = (event: Event) => {
      const storedTab = consumePendingNewsTab();
      const nextTab = (event as CustomEvent<string>).detail ?? storedTab;
      if (nextTab && isCommTab(nextTab)) {
        selectTab(nextTab);
      }
    };
    window.addEventListener(ADMIN_NEWS_TAB_EVENT, handler);
    return () => window.removeEventListener(ADMIN_NEWS_TAB_EVENT, handler);
  }, [selectTab]);

  const activeTab: CommTab =
    (tab === "articles" && canNews) || (tab === "notices" && canNotices) ? tab : fallback;

  useAutoAcknowledgeAdminScope("news", activeTab);

  const tabs = [
    ...(canNews
      ? [{ id: "articles" as const, label: "Bản tin", pendingBadge: getSubBadge("news", "articles") }]
      : []),
    ...(canNotices
      ? [{ id: "notices" as const, label: "Thông báo", pendingBadge: getSubBadge("news", "notices") }]
      : []),
  ];

  return (
    <>
      {tabs.length > 1 && (
        <TabBar
          tabs={tabs}
          active={activeTab}
          ariaLabel="Phân mục truyền thông"
          onActivate={(id) => acknowledgeAdminScope("news", id)}
          onChange={selectTab}
        />
      )}
      {activeTab === "articles" ? <NewsAdmin /> : <FarmerNoticesTab />}
    </>
  );
}
