"use client";

import { startTransition, useState } from "react";
import {
  PORTAL_LAST_URL_KEY,
  readInitialUrlSubTab,
  useUrlSubTab,
} from "@/lib/back-navigation";
import type { PortalAction } from "./PortalSearch";
import { SegmentedTabs } from "./ui";
import {
  CareProtocol2026List,
  CareProtocolDetailModal,
  Protocol2026View,
  ProtocolStageModal,
} from "./learn/care-protocol-catalog";
import {
  DiseaseAndIpmList,
  DiseaseDetailModal,
  DiseasesAndCareView,
} from "./learn/disease-ipm-catalog";
import {
  DEFAULT_FERTILIZERS,
  FertilizerDetailModal,
  FertilizersList,
  getFertilizerEfficacy,
  getFertilizerImage,
  type FertilizerEfficacy,
} from "./learn/fertilizer-catalog";
import {
  getPesticideEfficacy,
  getPesticideImage,
  PesticideDetailModal,
  PesticidesList,
  type PesticideEfficacy,
} from "./learn/pesticide-catalog";
import {
  DEFAULT_VARIETIES,
  enrichVariety,
  getVarietyImage,
  VarietiesList,
  VarietyDetailModal,
} from "./learn/variety-catalog";

export {
  CareProtocol2026List,
  CareProtocolDetailModal,
  DEFAULT_FERTILIZERS,
  DEFAULT_VARIETIES,
  DiseaseAndIpmList,
  DiseaseDetailModal,
  DiseasesAndCareView,
  enrichVariety,
  FertilizerDetailModal,
  FertilizersList,
  getFertilizerEfficacy,
  getFertilizerImage,
  getPesticideEfficacy,
  getPesticideImage,
  getVarietyImage,
  PesticideDetailModal,
  PesticidesList,
  Protocol2026View,
  ProtocolStageModal,
  VarietiesList,
  VarietyDetailModal,
  type FertilizerEfficacy,
  type PesticideEfficacy,
};

type View = "protocol" | "pesticides" | "fertilizers" | "varieties" | "diseases";

const LEARN_VIEW_BY_ACTION: Partial<Record<PortalAction, View>> = {
  "learn-protocol": "protocol",
  "learn-pesticides": "pesticides",
  "learn-fertilizers": "fertilizers",
  "learn-varieties": "varieties",
  "learn-diseases": "diseases",
};

const isLearnView = (raw: string): raw is View =>
  raw === "protocol" ||
  raw === "pesticides" ||
  raw === "fertilizers" ||
  raw === "varieties" ||
  raw === "diseases";

export default function LearnTab({
  initialAction,
}: {
  initialAction?: PortalAction;
} = {}) {
  // Mở sẵn Quy trình chăm sóc chuẩn 2026-2027 làm mặc định (hoặc khôi phục đúng mục đang xem / từ thanh tìm kiếm)
  const [view, setView] = useState<View>(
    () =>
      (initialAction && LEARN_VIEW_BY_ACTION[initialAction]) ||
      readInitialUrlSubTab("sub", "protocol", isLearnView, PORTAL_LAST_URL_KEY),
  );
  const selectView = useUrlSubTab<View>(
    "sub",
    view,
    setView,
    "protocol",
    isLearnView,
  );
  const items: { id: View; label: string }[] = [
    { id: "protocol", label: "Quy trình chăm sóc" },
    { id: "pesticides", label: "Thuốc BVTV" },
    { id: "fertilizers", label: "Phân bón" },
    { id: "varieties", label: "Giống cây" },
    { id: "diseases", label: "Sâu bệnh & IPM" },
  ];

  return (
    <div className="pt-stack">
      <SegmentedTabs ariaLabel="Kiến thức" activeKey={view}>
        {items.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={view === item.id}
            className={view === item.id ? "active" : ""}
            onClick={() => startTransition(() => selectView(item.id))}
          >
            {item.label}
          </button>
        ))}
      </SegmentedTabs>
      {view === "protocol" && <Protocol2026View />}
      {view === "pesticides" && <PesticidesList />}
      {view === "fertilizers" && <FertilizersList />}
      {view === "varieties" && <VarietiesList />}
      {view === "diseases" && <DiseasesAndCareView />}
    </div>
  );
}
