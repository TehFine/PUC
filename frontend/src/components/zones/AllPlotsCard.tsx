"use client";

import { useMemo, useState } from "react";
import { CloseCircleIcon } from "@/components/ui/CloseCircleIcon";
import { ContextualEmptyBox } from "@/components/ui/EmptyStateArt";
import { Search } from "@/components/ui/PublicIcon";
import { usePersistedState } from "@/lib/back-navigation";
import type { PlotFeature } from "@/types/geo";
import PlotRow from "./PlotRow";

interface AllPlotsCardProps {
  features: PlotFeature[];
  zoneCount: number;
  onSelectPlot?: (code: string) => void;
}

function foldSearch(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/gi, "d")
    .toLowerCase()
    .trim();
}

export default function AllPlotsCard({ features, zoneCount, onSelectPlot }: AllPlotsCardProps) {
  const [query, setQuery] = useState("");
  const [selectedCode] = usePersistedState<string | null>(
    "admin:map:selected-plot",
    null,
    (v): v is string | null => v === null || typeof v === "string",
  );

  const filtered = useMemo(() => {
    const q = foldSearch(query);
    if (!q) return features;
    return features.filter((feature) => {
      const p = feature.properties;
      const haystack = foldSearch(
        `${p.owner || ""} ${p.code || ""} ${p.village || ""} ${p.zone || ""} ${p.parcel || ""}`,
      );
      return haystack.includes(q);
    });
  }, [features, query]);

  return (
    <aside className="card zones-sheet-card zones-sheet-list">
      <div className="zones-sidebar-head zones-sheet-list-head">
        <span className="zones-sheet-list-count">
          {filtered.length}/{features.length} thửa
        </span>
        <span className="zones-sheet-list-zones">
          {zoneCount} mã vùng
        </span>
      </div>

      <div className="zones-sheet-search-wrap">
        <div className="zones-sheet-search-box">
          <Search size={15} className="zones-sheet-search-icon" aria-hidden="true" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Tìm theo tên hộ, mã thửa, thôn..."
            className={`zones-sheet-search-input${query ? " has-value" : ""}`}
            aria-label="Tìm hộ hoặc mã thửa"
            autoComplete="off"
            spellCheck={false}
          />
          {query ? (
            <button
              type="button"
              className="zones-sheet-search-clear"
              onClick={() => setQuery("")}
              aria-label="Xóa từ khóa tìm kiếm"
              title="Xóa từ khóa"
            >
              <CloseCircleIcon size={20} />
            </button>
          ) : null}
        </div>
      </div>

      <div className="zones-zone-list">
        {filtered.length === 0 ? (
          <div className="zones-zone-list-empty">
            <ContextualEmptyBox variant="searchLens" compact>
              Không tìm thấy hộ hoặc thửa đất phù hợp.
            </ContextualEmptyBox>
          </div>
        ) : (
          filtered.map((feature) => (
            <PlotRow
              key={feature.properties.code}
              feature={feature}
              selected={feature.properties.code === selectedCode}
              onSelect={onSelectPlot}
            />
          ))
        )}
      </div>
    </aside>
  );
}
