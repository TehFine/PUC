"use client";

import { useDeferredValue, useMemo, useState } from "react";
import { CloseCircleIcon } from "@/components/ui/CloseCircleIcon";
import { DetailArrowIcon } from "@/components/ui/DetailArrowIcon";
import { Search } from "@/components/ui/PublicIcon";
import { usePersistedRecordSelection, usePersistedState } from "@/lib/back-navigation";
import { isSafeMediaUrl } from "@/utils/url-safety";
import {
  CARE_PROCESS_2026,
  DISEASES_AND_PESTS_2026,
  IPM_2026_PRINCIPLES,
  type DiseaseOrPestItem,
} from "../ipm-2026-data";
import { ProgressiveListFooter, useProgressiveCount } from "../shared/progressive-list";
import { Card, EmptyState, FadeFilterBar, Pill, Sheet, useSheetClose } from "../ui";

export function DiseaseDetailModal({
  item,
  onClose,
}: {
  item: DiseaseOrPestItem;
  onClose: () => void;
}) {
  const sheetClose = useSheetClose();
  const closeModal = sheetClose ?? onClose;
  const isDisease = item.kind === "disease";
  const isVeryCommon = item.prevalenceCode === "++++" || item.prevalenceCode === "+++";

  return (
    <div className="pt-pesticide-modal-body">
      {isSafeMediaUrl(item.image) && (
        <div className="pt-pesticide-showcase-wrap" style={{ padding: "4px 0 2px" }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={item.image}
            alt={`Hình ảnh thực tế ${item.name}`}
            loading="lazy"
            decoding="async"
            className="pt-pesticide-showcase-img"
            style={{
              width: "100%",
              height: 230,
              objectFit: "cover",
              borderRadius: 8,
            }}
          />
        </div>
      )}

      <div className="pt-pesticide-header-info" style={{ paddingTop: 4 }}>
        <div className="pt-modal-meta-stack">
          <span className={`pt-modal-meta-line ${isVeryCommon ? "is-danger" : "is-warn"}`}>
            Mức độ: {item.prevalenceCode} ({item.prevalenceLabel})
          </span>
          <span className="pt-modal-meta-sub">
            {isDisease ? "Bệnh hại sầu riêng" : "Sâu hại sầu riêng"}
          </span>
        </div>
        <h3 className="pt-pesticide-modal-title">{item.name}</h3>
        <p className="pt-pesticide-modal-mfg">
          Tác nhân khoa học: <em>{item.scientificName}</em>
        </p>
      </div>

      <div className="pt-pesticide-efficacy-card">
        <div className="pt-efficacy-row">
          <span className="pt-efficacy-label">Tổng quan mức độ nguy hại</span>
          <p className="pt-efficacy-desc">{item.summary}</p>
        </div>

        <div className="pt-efficacy-timing">
          <span>Bộ phận bị hại chính:</span>
          <strong>{item.affectedParts}</strong>
        </div>

        <div className="pt-efficacy-timing">
          <span>Thời điểm bùng phát mạnh:</span>
          <strong style={{ color: "#b45309" }}>{item.peakSeason}</strong>
        </div>

        <div className="pt-efficacy-row" style={{ marginTop: 6 }}>
          <span className="pt-efficacy-label">Triệu chứng nhận diện thực địa</span>
          <ul className="pt-efficacy-bullet-list">
            {item.symptoms.map((sym, idx) => (
              <li key={idx} className="pt-efficacy-bullet-item">
                {sym}
              </li>
            ))}
          </ul>
        </div>
      </div>

      <div className="pt-pesticide-efficacy-card">
        <div className="pt-efficacy-row">
          <span className="pt-efficacy-label" style={{ color: "#15803d" }}>
            1. Biện pháp Canh tác & Sinh học (Ưu tiên theo IPM 2026)
          </span>
          <ul className="pt-efficacy-bullet-list">
            {item.culturalAndBioControl.map((step, idx) => (
              <li key={idx} className="pt-efficacy-bullet-item">
                {step}
              </li>
            ))}
          </ul>
        </div>

        <div className="pt-efficacy-row" style={{ marginTop: 8 }}>
          <span className="pt-efficacy-label" style={{ color: "#1d4ed8" }}>
            2. Biện pháp Hóa học & Luân phiên hoạt chất (Nguyên tắc 4 đúng)
          </span>
          <ul className="pt-efficacy-bullet-list">
            {item.chemicalControl.map((step, idx) => (
              <li key={idx} className="pt-efficacy-bullet-item">
                {step}
              </li>
            ))}
          </ul>
        </div>
      </div>

      <div className="pt-pesticide-safety-tips">
        <h4 className="pt-pesticide-modal-section-title">Thuốc & Chế phẩm khuyến cáo trong danh mục</h4>
        <div className="pt-pesticide-recommended-pills">
          {item.recommendedProducts.map((prod) => (
            <Pill key={prod} tone="green">
              {prod}
            </Pill>
          ))}
        </div>
      </div>

      <div className="pt-training-modal-actions">
        <button
          type="button"
          className="pt-btn pt-btn-primary"
          style={{ width: "100%", justifyContent: "center" }}
          onClick={closeModal}
        >
          Đã hiểu & Đóng
        </button>
      </div>
    </div>
  );
}

const INDEXED_DISEASES_2026 = DISEASES_AND_PESTS_2026.map((item) => ({
  item,
  haystack: `${item.name} ${item.scientificName} ${item.affectedParts} ${item.summary} ${item.recommendedProducts.join(" ")}`.toLowerCase(),
}));

export function DiseasesAndCareView() {
  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);
  const [kindFilter, setKindFilter] = usePersistedState<"all" | "disease" | "pest" | "care">(
    "learn:disease:kind",
    "all",
  );
  const [selectedItem, setSelectedItem] = usePersistedRecordSelection(
    "learn:disease:selected",
    DISEASES_AND_PESTS_2026,
    (it) => it.name,
  );

  const counts = useMemo(
    () => ({
      all: DISEASES_AND_PESTS_2026.length,
      disease: DISEASES_AND_PESTS_2026.filter((d) => d.kind === "disease").length,
      pest: DISEASES_AND_PESTS_2026.filter((d) => d.kind === "pest").length,
      care: CARE_PROCESS_2026.length,
    }),
    [],
  );

  const shown = useMemo(() => {
    const q = deferredQuery.trim().toLowerCase();
    return INDEXED_DISEASES_2026.filter(({ item, haystack }) => {
      const matchesQ = !q || haystack.includes(q);
      const matchesKind =
        kindFilter === "all" || kindFilter === "care" || item.kind === kindFilter;
      return matchesQ && matchesKind;
    }).map((entry) => entry.item);
  }, [deferredQuery, kindFilter]);

  const progressive = useProgressiveCount(shown.length, 16, 16, `${deferredQuery}|${kindFilter}`);
  const visibleDiseases = shown.slice(0, progressive.visibleCount);

  return (
    <section className="pt-pest-section" aria-labelledby="ipm-heading">
      <div className="pt-pest-header">
        <h2 id="ipm-heading" className="pt-pest-title">
          Sâu bệnh hại & Quy trình IPM VietGAP 2026
        </h2>
      </div>

      <div className="pt-pest-wrap">
        <div className="pt-pest-search-box">
          <Search size={16} className="pt-pest-search-icon" aria-hidden="true" />
          <input
            className="pt-pest-search-input"
            type="search"
            placeholder="Tìm bệnh xì mủ, héo ngọn, rệp sáp, rầy nhảy, hoạt chất..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="Tìm kiếm sâu bệnh hại và quy trình IPM"
          />
          {query && (
            <button
              type="button"
              className="pt-pest-search-clear"
              onClick={() => setQuery("")}
              aria-label="Xóa từ khóa tìm kiếm"
            >
              <CloseCircleIcon size={20} />
            </button>
          )}
        </div>

        <FadeFilterBar ariaLabel="Lọc theo nhóm sâu bệnh và quy trình" activeKey={kindFilter}>
          <button
            type="button"
            className={`pt-pest-filter-chip ${kindFilter === "all" ? "is-active" : ""}`}
            onClick={() => setKindFilter("all")}
          >
            Tất cả <span className="pt-pest-filter-count">{counts.all}</span>
          </button>
          <button
            type="button"
            className={`pt-pest-filter-chip is-banned ${kindFilter === "disease" ? "is-active" : ""}`}
            onClick={() => setKindFilter("disease")}
          >
            10 Bệnh hại <span className="pt-pest-filter-count">{counts.disease}</span>
          </button>
          <button
            type="button"
            className={`pt-pest-filter-chip is-restricted ${kindFilter === "pest" ? "is-active" : ""}`}
            onClick={() => setKindFilter("pest")}
          >
            Sâu hại chính <span className="pt-pest-filter-count">{counts.pest}</span>
          </button>
          <button
            type="button"
            className={`pt-pest-filter-chip is-allowed ${kindFilter === "care" ? "is-active" : ""}`}
            onClick={() => setKindFilter("care")}
          >
            Quy trình chăm sóc & IPM <span className="pt-pest-filter-count">{counts.care}</span>
          </button>
        </FadeFilterBar>

        {(kindFilter === "all" || kindFilter === "care") && !query && (
          <section className="pt-ipm-inline-section" aria-labelledby="ipm-principles-heading">
            <h3 id="ipm-principles-heading" className="pt-ipm-inline-title">
              4 nguyên tắc IPM
            </h3>
            <div className="pt-ipm-inline-list">
              {IPM_2026_PRINCIPLES.map((p) => (
                <div key={p.no} className="pt-ipm-inline-item">
                  <strong>{p.title}</strong>
                  <p>{p.desc}</p>
                </div>
              ))}
            </div>
          </section>
        )}

        {kindFilter === "care" && (
          <Card title="Quy trình chăm sóc và vệ sinh vườn">
            <div className="pt-training-modules">
              {CARE_PROCESS_2026.map((step) => (
                <div key={step.phase} className="pt-training-module-item">
                  <div className="pt-training-module-text">
                    <strong>
                      {step.title} ({step.timing})
                    </strong>
                    <ul className="pt-efficacy-bullet-list" style={{ marginTop: 6 }}>
                      {step.actions.map((act, i) => (
                        <li key={i} className="pt-efficacy-bullet-item">
                          {act}
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              ))}
            </div>
          </Card>
        )}

        {kindFilter !== "care" && (
          <>
            <div className="pt-pest-list">
              {visibleDiseases.map((item) => {
                const isDisease = item.kind === "disease";
                const imgSrc = isSafeMediaUrl(item.image) ? item.image : "/pesticides/amber.png";
                return (
                  <article
                    key={item.id}
                    className={`pt-pest-card ${isDisease ? "pt-pest-card-restricted" : "pt-pest-card-allowed"}`}
                    onClick={() => setSelectedItem(item)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        setSelectedItem(item);
                      }
                    }}
                    title="Bấm để xem triệu chứng và phác đồ xử lý IPM 2026"
                  >
                    <div className="pt-pest-card-img-wrap">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={imgSrc}
                        alt={item.name}
                        loading="lazy"
                        decoding="async"
                        className="pt-pest-card-img"
                        style={{ objectFit: "cover", borderRadius: 6 }}
                      />
                    </div>
                    <div className="pt-pest-card-content">
                      <h3 className="pt-pest-card-name">{item.name}</h3>
                      <div style={{ fontSize: 12, color: "var(--text-secondary)", marginTop: 2 }}>
                        {item.affectedParts} - Mức độ {item.prevalenceCode}
                      </div>
                    </div>
                    <DetailArrowIcon className="pt-widget-item-arrow" size={22} />
                  </article>
                );
              })}
            </div>
            <ProgressiveListFooter
              hasMore={progressive.hasMore}
              remainingCount={progressive.remainingCount}
              sentinelRef={progressive.sentinelRef}
              onShowMore={progressive.showMore}
              unitLabel="mục sâu bệnh"
            />
          </>
        )}

        {kindFilter !== "care" && shown.length === 0 && (
          <EmptyState icon="search" variant="ipmShield">Không tìm thấy sâu bệnh hại phù hợp với từ khóa.</EmptyState>
        )}

        {selectedItem && (
          <Sheet
            title="Phác đồ Quản lý Dịch hại Tổng hợp (IPM 2026)"
            className="pt-learn-sheet"
            onClose={() => setSelectedItem(null)}
          >
            <DiseaseDetailModal item={selectedItem} onClose={() => setSelectedItem(null)} />
          </Sheet>
        )}
      </div>
    </section>
  );
}

export { DiseasesAndCareView as DiseaseAndIpmList };
