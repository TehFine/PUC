"use client";

import { useDeferredValue, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import {
  FinderHeaderSearchControl,
  useAdminDesktopHeaderSlots,
} from "@/components/admin/AdminHeaderSlots";
import { DetailArrowIcon } from "@/components/ui/DetailArrowIcon";
import { CloseIcon, Search } from "@/components/ui/PublicIcon";
import { usePersistedRecordSelection, usePersistedState } from "@/lib/back-navigation";
import { isSafeMediaUrl } from "@/utils/url-safety";
import {
  CARE_PROCESS_2026,
  DISEASES_AND_PESTS_2026,
  IPM_2026_PRINCIPLES,
  type DiseaseOrPestItem,
} from "../ipm-2026-data";
import { CatalogImage } from "../shared/CatalogImage";
import { ProgressiveListFooter, useProgressiveCount } from "../shared/progressive-list";
import { EmptyState, FadeFilterBar, Pill, Sheet } from "../ui";

export function DiseaseDetailModal({
  item,
}: {
  item: DiseaseOrPestItem;
  onClose?: () => void;
}) {
  const isDisease = item.kind === "disease";
  const isVeryCommon = item.prevalenceCode === "++++" || item.prevalenceCode === "+++";

  return (
    <div className="pt-pesticide-modal-body">
      {isSafeMediaUrl(item.image) && (
        <div className="pt-pesticide-showcase-wrap" style={{ padding: "4px 0 2px" }}>
          <CatalogImage
            src={item.image}
            alt={`Hình ảnh thực tế ${item.name}`}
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
            {item.prevalenceLabel}
          </span>
          <span className="pt-modal-meta-sub">
            {isDisease ? "Bệnh hại sầu riêng" : "Sâu hại sầu riêng"}
          </span>
        </div>
        <h3 className="pt-pesticide-modal-title">{item.name}</h3>
        <p className="pt-pesticide-modal-mfg">
          Tên khoa học: <em>{item.scientificName}</em>
        </p>
      </div>

      <div className="pt-pesticide-efficacy-card">
        <div className="pt-efficacy-row">
          <span className="pt-efficacy-label">Mức độ gây hại</span>
          <p className="pt-efficacy-desc">{item.summary}</p>
        </div>

        <div className="pt-efficacy-timing">
          <span>Bộ phận bị hại:</span>
          <strong>{item.affectedParts}</strong>
        </div>

        <div className="pt-efficacy-timing">
          <span>Mùa bùng phát:</span>
          <strong style={{ color: "#b45309" }}>{item.peakSeason}</strong>
        </div>

        <div className="pt-efficacy-row" style={{ marginTop: 6 }}>
          <span className="pt-efficacy-label">Dấu hiệu nhận biết</span>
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
            Canh tác và sinh học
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
            Phun thuốc 4 đúng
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
        <h4 className="pt-pesticide-modal-section-title">Thuốc khuyên dùng</h4>
        <div className="pt-pesticide-recommended-pills">
          {item.recommendedProducts.map((prod) => (
            <Pill key={prod} tone="green">
              {prod}
            </Pill>
          ))}
        </div>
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

  const desktopSlots = useAdminDesktopHeaderSlots();
  const inFinderHeader = Boolean(desktopSlots?.searchEl);

  return (
    <section className="pt-pest-section" aria-labelledby={inFinderHeader ? undefined : "ipm-heading"} aria-label={inFinderHeader ? "Phòng trị sâu bệnh" : undefined}>
      {inFinderHeader && desktopSlots?.searchEl
        ? createPortal(
          <FinderHeaderSearchControl
            value={query}
            onChange={setQuery}
            placeholder="Tìm tên sâu bệnh..."
            ariaLabel="Tìm sâu bệnh hại"
          />,
          desktopSlots.searchEl,
        )
        : (
          <div className="pt-pest-header">
            <h2 id="ipm-heading" className="pt-pest-title">
              Phòng trị sâu bệnh
            </h2>
          </div>
        )}

      <div className="pt-pest-wrap">
        {!inFinderHeader && (
          <div className="pt-pest-search-box">
            <Search size={16} className="pt-pest-search-icon" aria-hidden="true" />
            <input
              className="pt-pest-search-input"
              type="search"
              placeholder="Tìm tên sâu bệnh..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label="Tìm sâu bệnh hại"
            />
            {query && (
              <button
                type="button"
                className="pt-pest-search-clear"
                onClick={() => setQuery("")}
                aria-label="Xóa từ khóa tìm kiếm"
              >
                <CloseIcon size={12} aria-hidden="true" />
              </button>
            )}
          </div>
        )}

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
            Bệnh hại <span className="pt-pest-filter-count">{counts.disease}</span>
          </button>
          <button
            type="button"
            className={`pt-pest-filter-chip is-restricted ${kindFilter === "pest" ? "is-active" : ""}`}
            onClick={() => setKindFilter("pest")}
          >
            Sâu hại <span className="pt-pest-filter-count">{counts.pest}</span>
          </button>
          <button
            type="button"
            className={`pt-pest-filter-chip is-allowed ${kindFilter === "care" ? "is-active" : ""}`}
            onClick={() => setKindFilter("care")}
          >
            Vệ sinh vườn <span className="pt-pest-filter-count">{counts.care}</span>
          </button>
        </FadeFilterBar>

        {(kindFilter === "all" || kindFilter === "care") && !query && (
          <section className="pt-ipm-inline-section" aria-labelledby="ipm-principles-heading">
            <h3 id="ipm-principles-heading" className="pt-ipm-inline-title">
              Nguyên tắc phòng bệnh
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
          <section className="pt-ipm-inline-section" aria-labelledby="ipm-care-process-heading">
            <h3 id="ipm-care-process-heading" className="pt-ipm-inline-title">
              Lịch vệ sinh vườn
            </h3>
            <div className="pt-ipm-inline-list">
              {CARE_PROCESS_2026.map((step) => (
                <div key={step.phase} className="pt-ipm-inline-item">
                  <strong>
                    {step.title}, {step.timing}
                  </strong>
                  <ul className="pt-efficacy-bullet-list" style={{ marginTop: 6 }}>
                    {step.actions.map((act, i) => (
                      <li key={i} className="pt-efficacy-bullet-item">
                        {act}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </section>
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
                      <CatalogImage
                        src={imgSrc}
                        alt={item.name}
                        className="pt-pest-card-img"
                        style={{ objectFit: "cover", borderRadius: 6 }}
                      />
                    </div>
                    <div className="pt-pest-card-content">
                      <h3 className="pt-pest-card-name">{item.name}</h3>
                      <div style={{ fontSize: 12, color: "var(--text-secondary)", marginTop: 2 }}>
                        {item.affectedParts} - {item.prevalenceLabel}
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
          <EmptyState icon="search" variant="ipmShield">Không thấy sâu bệnh</EmptyState>
        )}

        {selectedItem && (
          <Sheet
            title="Chi tiết sâu bệnh"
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
