"use client";

import dynamic from "next/dynamic";
import { useState } from "react";
import { useAuth } from "@/components/auth/AuthProvider";
import TabBar from "@/components/admin/shared/TabBar";
import { SkeletonCards } from "@/components/ui/Skeleton";
import { ADMIN_LAST_URL_KEY, readInitialUrlSubTab, useUrlSubTab } from "@/lib/back-navigation";
import { lazyChunk } from "@/lib/lazy-chunk";

const TabLoading = () => <SkeletonCards count={2} label="Đang tải dữ liệu…" />;

const NewsAdmin = dynamic(() => lazyChunk(() => import("@/components/sections/NewsAdmin")), {
  ssr: false,
  loading: TabLoading,
});
const FarmerNoticesTab = dynamic(
  () => lazyChunk(() => import("@/components/admin/communications/FarmerNoticesTab")),
  { ssr: false, loading: TabLoading },
);

type CommTab = "articles" | "notices";

const isCommTab = (raw: string): raw is CommTab => raw === "articles" || raw === "notices";

/** Phân mục Truyền thông: Bản tin đăng trang công khai và Thông báo gửi toàn thể nông hộ. */
export default function Communications() {
  const { can } = useAuth();
  const canNews = can("news", "read");
  const canNotices = can("system-alerts", "read");
  const fallback: CommTab = canNews ? "articles" : "notices";

  const [tab, setTab] = useState<CommTab>(() =>
    readInitialUrlSubTab("sub", fallback, isCommTab, ADMIN_LAST_URL_KEY),
  );
  const selectTab = useUrlSubTab<CommTab>("sub", tab, setTab, fallback, isCommTab);

  const tabs = [
    ...(canNews ? [{ id: "articles" as const, label: "Bản tin" }] : []),
    ...(canNotices ? [{ id: "notices" as const, label: "Thông báo" }] : []),
  ];
  const activeTab: CommTab =
    (tab === "articles" && canNews) || (tab === "notices" && canNotices) ? tab : fallback;

  return (
    <>
      {tabs.length > 1 && <TabBar tabs={tabs} active={activeTab} onChange={selectTab} />}
      {activeTab === "articles" ? <NewsAdmin /> : <FarmerNoticesTab />}
    </>
  );
}

