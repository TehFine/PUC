"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import {
  ADMIN_NEWS_TAB_EVENT,
  consumePendingNewsTab,
  consumeInquiryId,
  type AdminNewsTabId,
} from "@/components/admin/shared/counts-events";
import TabBar from "@/components/admin/shared/TabBar";
import { useApi } from "@/hooks/use-api";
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

const InquiriesTab = dynamic(
  () => lazyChunk(() => import("@/components/admin/communications/InquiriesTab")),
  { ssr: false, loading: TabLoading },
);

type CommTab = AdminNewsTabId;

const isCommTab = (raw: string): raw is CommTab => raw === "articles" || raw === "notices" || raw === "inquiries";

export default function Communications() {
  const { can } = useAuth();
  const canNews = can("news", "read");
  const canNotices = can("system-alerts", "read");
  const canInquiries = can("partner-inquiries", "read");
  const pending = useApi<{ pending: number }>(canInquiries ? "/partner-inquiries/pending" : null);
  const [inquiryId, setInquiryId] = useState(consumeInquiryId);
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
        setInquiryId(consumeInquiryId());
        selectTab(nextTab);
      }
    };
    window.addEventListener(ADMIN_NEWS_TAB_EVENT, handler);
    return () => window.removeEventListener(ADMIN_NEWS_TAB_EVENT, handler);
  }, [selectTab]);

  const activeTab: CommTab =
    (tab === "articles" && canNews) || (tab === "notices" && canNotices) ||
    (tab === "inquiries" && canInquiries) ? tab : fallback;

  useAutoAcknowledgeAdminScope("news", activeTab);

  const tabs = [
    ...(canNews
      ? [{ id: "articles" as const, label: "Bản tin", pendingBadge: getSubBadge("news", "articles") }]
      : []),
    ...(canNotices
      ? [{ id: "notices" as const, label: "Thông báo", pendingBadge: getSubBadge("news", "notices") }]
      : []),
    ...(canInquiries
      ? [{ id: "inquiries" as const, label: "Liên hệ", pendingBadge: pending.data?.pending }]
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
      {activeTab === "articles" && <NewsAdmin />}
      {activeTab === "notices" && <FarmerNoticesTab />}
      {activeTab === "inquiries" && (
        <InquiriesTab
          pending={pending.data?.pending}
          selectedId={inquiryId}
          onSelect={setInquiryId}
        />
      )}
    </>
  );
}
