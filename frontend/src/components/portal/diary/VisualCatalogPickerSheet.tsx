"use client";

import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Search } from "@/components/ui/PublicIcon";
import { CloseCircleIcon } from "@/components/ui/CloseCircleIcon";
import { IosLoadingRow } from "@/components/ui/IosSpinner";
import { Skeleton } from "@/components/ui/Skeleton";
import { resolveCatalogWebpSrc } from "@/lib/network";
import { EmptyState, Sheet, useSheetClose } from "../ui";

export interface VisualPickerOption {
  id: string;
  name: string;
  imageSrc: string;
  metaText: string;
  tone: "ok" | "warn" | "danger" | "muted";
  searchText: string;
}

export interface VisualCatalogPickerProps {
  title: string;
  hint: string;
  searchPlaceholder: string;
  options: VisualPickerOption[];
  selectedId: string;
  loading?: boolean;
  onSelect: (id: string) => void;
  onClose: () => void;
}

function VisualCatalogPickerBody({
  title,
  hint,
  searchPlaceholder,
  options,
  selectedId,
  loading,
  onSelect,
  onClose,
}: VisualCatalogPickerProps) {
  const sheetClose = useSheetClose();
  const [query, setQuery] = useState("");
  const trackRef = useRef<HTMLDivElement | null>(null);
  const selectedCardRef = useRef<HTMLButtonElement | null>(null);
  const dragStateRef = useRef<{ down: boolean; startX: number; scrollLeft: number; moved: boolean }>({
    down: false,
    startX: 0,
    scrollLeft: 0,
    moved: false,
  });
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(true);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter((opt) => opt.searchText.includes(q));
  }, [options, query]);

  const syncScrollButtons = () => {
    const el = trackRef.current;
    if (!el) return;
    setCanScrollLeft(el.scrollLeft > 8);
    setCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 8);
  };

  useLayoutEffect(() => {
    const track = trackRef.current;
    const card = selectedCardRef.current;
    if (track && card) {
      const targetLeft = card.offsetLeft - (track.clientWidth - card.offsetWidth) / 2;
      const maxScroll = Math.max(0, track.scrollWidth - track.clientWidth);
      track.scrollLeft = Math.max(0, Math.min(maxScroll, targetLeft));
    }
    syncScrollButtons();
  }, [filtered.length, selectedId]);

  const scrollByStep = (dir: -1 | 1) => {
    const el = trackRef.current;
    if (!el) return;
    const step = Math.max(200, Math.round(el.clientWidth * 0.72));
    el.scrollBy({ left: dir * step, behavior: "smooth" });
  };

  return (
    <div className="pt-vpicker-body">
      <p className="pt-vpicker-hint">{hint}</p>

      <div className="pt-vpicker-search-wrap">
        <Search size={16} className="pt-vpicker-search-icon" aria-hidden="true" />
        <input
          type="search"
          className="pt-vpicker-search-input"
          placeholder={searchPlaceholder}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label={searchPlaceholder}
        />
        {query && (
          <button
            type="button"
            className="pt-vpicker-search-clear"
            onClick={() => setQuery("")}
            aria-label="Xóa từ khóa tìm kiếm"
          >
            <CloseCircleIcon size={18} />
          </button>
        )}
      </div>

      {loading && options.length === 0 ? (
        <div className="pt-vpicker-empty" style={{ display: "grid", gap: 14, width: "100%" }}>
          <div style={{ textAlign: "center" }}>
            <IosLoadingRow label="Đang tải danh mục hình ảnh…" size={18} />
          </div>
          <div
            aria-hidden="true"
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
              gap: 10,
              width: "100%",
            }}
          >
            {Array.from({ length: 3 }, (_, idx) => (
              <div
                key={idx}
                style={{
                  padding: 10,
                  borderRadius: 8,
                  background: "#ffffff",
                  border: "1px solid rgba(20, 55, 47, 0.08)",
                  display: "grid",
                  gap: 8,
                }}
              >
                <Skeleton h={84} r={6} />
                <Skeleton h={12} w="82%" r={4} />
                <Skeleton h={10} w="56%" r={4} />
              </div>
            ))}
          </div>
        </div>
      ) : filtered.length === 0 ? (
        <EmptyState icon="search" variant="catalogLens" compact>
          Không tìm thấy sản phẩm phù hợp với từ khóa.
        </EmptyState>
      ) : (
        <div className="pt-vpicker-carousel" data-no-sheet-drag="true">
          <button
            type="button"
            className="pt-vpicker-nav is-prev"
            onClick={() => scrollByStep(-1)}
            disabled={!canScrollLeft}
            aria-label="Cuộn sang trái"
          >
            <ChevronLeft size={18} strokeWidth={2.2} aria-hidden="true" />
          </button>

          <div
            ref={trackRef}
            className="pt-vpicker-track"
            role="listbox"
            aria-label={title}
            data-no-sheet-drag="true"
            onScroll={syncScrollButtons}
            onWheel={(e) => {
              const el = trackRef.current;
              if (!el) return;
              if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && el.scrollWidth > el.clientWidth) {
                e.preventDefault();
                el.scrollLeft += e.deltaY;
              }
            }}
            onMouseDown={(e) => {
              const el = trackRef.current;
              if (!el || e.button !== 0) return;
              dragStateRef.current = {
                down: true,
                startX: e.clientX,
                scrollLeft: el.scrollLeft,
                moved: false,
              };
            }}
            onMouseMove={(e) => {
              const st = dragStateRef.current;
              const el = trackRef.current;
              if (!st.down || !el) return;
              const dx = e.clientX - st.startX;
              if (Math.abs(dx) > 6) st.moved = true;
              if (st.moved) {
                el.scrollLeft = st.scrollLeft - dx;
              }
            }}
            onMouseUp={() => {
              dragStateRef.current.down = false;
            }}
            onMouseLeave={() => {
              dragStateRef.current.down = false;
            }}
          >
            {filtered.map((opt, idx) => {
              const isSelected = opt.id === selectedId;
              const isPriorityCard = isSelected || idx < 3;
              return (
                <button
                  key={opt.id}
                  ref={isSelected ? selectedCardRef : undefined}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  className={`pt-vpicker-card ${isSelected ? "is-selected" : ""}`}
                  onClick={() => {
                    if (dragStateRef.current.moved) {
                      dragStateRef.current.moved = false;
                      return;
                    }
                    onSelect(opt.id);
                    if (sheetClose) sheetClose();
                    else onClose();
                  }}
                >
                  <div className="pt-vpicker-img-frame">
                    <picture style={{ display: "contents" }}>
                      {resolveCatalogWebpSrc(opt.imageSrc) ? (
                        <source type="image/webp" srcSet={resolveCatalogWebpSrc(opt.imageSrc)!} />
                      ) : null}
                      <img
                        src={opt.imageSrc}
                        alt={opt.name}
                        width={120}
                        height={120}
                        loading={isPriorityCard ? "eager" : "lazy"}
                        fetchPriority={isPriorityCard ? undefined : "low"}
                        decoding="async"
                        draggable={false}
                        className="pt-vpicker-img"
                      />
                    </picture>
                  </div>
                  <div className="pt-vpicker-caption">
                    <span className="pt-vpicker-name">{opt.name}</span>
                    <span className={`pt-vpicker-meta tone-${opt.tone}`}>{opt.metaText}</span>
                    {isSelected && <span className="pt-vpicker-selected-label">Đang chọn</span>}
                  </div>
                </button>
              );
            })}
          </div>

          <button
            type="button"
            className="pt-vpicker-nav is-next"
            onClick={() => scrollByStep(1)}
            disabled={!canScrollRight}
            aria-label="Cuộn sang phải"
          >
            <ChevronRight size={18} strokeWidth={2.2} aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  );
}

export function VisualCatalogPickerSheet(props: VisualCatalogPickerProps) {
  return (
    <Sheet title={props.title} className="pt-visual-picker-sheet" onClose={props.onClose}>
      <VisualCatalogPickerBody {...props} />
    </Sheet>
  );
}
