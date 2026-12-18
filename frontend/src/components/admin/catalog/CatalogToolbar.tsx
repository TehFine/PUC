"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { CloseCircleIcon } from "@/components/ui/CloseCircleIcon";
import { Modal } from "@/components/ui/Modal";
import { DoneIcon, Search, SlidersHorizontal } from "@/components/ui/PublicIcon";

export interface CatalogFilterOption<T extends string> {
  value: T;
  label: string;
  count?: number;
  /** Lớp màu ngữ nghĩa sẵn có của chip lọc (ví dụ `is-allowed`, `is-banned`). */
  tone?: string;
}

export interface CatalogToolbarFilter<T extends string> {
  title: string;
  ariaLabel: string;
  value: T;
  allValue: T;
  options: CatalogFilterOption<T>[];
  onChange: (next: T) => void;
}

/**
 * Thanh công cụ danh mục: trên Laptop giữ ô tìm kiếm đầy đủ và hàng chip lọc;
 * trên điện thoại thu ô tìm kiếm thành nút kính lúp, gom chip lọc vào nút lọc mở bảng chọn từ đáy màn hình.
 */
export default function CatalogToolbar<T extends string>({
  query,
  onQueryChange,
  placeholder,
  searchAriaLabel,
  filter,
  action,
}: {
  query: string;
  onQueryChange: (next: string) => void;
  placeholder: string;
  searchAriaLabel: string;
  filter?: CatalogToolbarFilter<T>;
  action?: ReactNode;
}) {
  const [searchOpen, setSearchOpen] = useState(false);
  const [filterOpen, setFilterOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const isSearchExpanded = searchOpen || query.length > 0;
  const filterActive = Boolean(filter && filter.value !== filter.allValue);

  useEffect(() => {
    if (searchOpen) inputRef.current?.focus();
  }, [searchOpen]);

  const collapseSearch = () => {
    onQueryChange("");
    setSearchOpen(false);
  };

  return (
    <>
      <div className={`admin-catalog-top${isSearchExpanded ? " is-search-open" : ""}`}>
        <div className="pt-pest-search-box">
          <Search size={16} className="pt-pest-search-icon" aria-hidden="true" />
          <input
            ref={inputRef}
            className="pt-pest-search-input"
            type="search"
            placeholder={placeholder}
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            aria-label={searchAriaLabel}
            autoComplete="off"
            spellCheck={false}
          />
          {query && (
            <button
              type="button"
              className="pt-pest-search-clear"
              onClick={() => onQueryChange("")}
              aria-label="Xóa từ khóa tìm kiếm"
            >
              <CloseCircleIcon size={18} />
            </button>
          )}
        </div>

        <button
          type="button"
          className="puc-sfb-filter-btn catalog-tool-btn catalog-search-collapse-btn"
          onClick={collapseSearch}
          aria-label="Đóng tìm kiếm"
        >
          <CloseCircleIcon size={18} />
        </button>

        <div className="catalog-tool-group">
          <button
            type="button"
            className="puc-sfb-filter-btn catalog-tool-btn"
            onClick={() => setSearchOpen(true)}
            aria-label={searchAriaLabel}
          >
            <Search className="puc-sfb-filter-icon" aria-hidden="true" />
          </button>
          {filter && (
            <button
              type="button"
              className={`puc-sfb-filter-btn catalog-tool-btn${filterActive ? " is-active" : ""}`}
              onClick={() => setFilterOpen(true)}
              aria-label={filter.title}
              aria-haspopup="dialog"
              aria-expanded={filterOpen}
            >
              <SlidersHorizontal className="puc-sfb-filter-icon" aria-hidden="true" />
              {filterActive && <span className="puc-sfb-filter-badge" aria-hidden="true">1</span>}
            </button>
          )}
        </div>

        {action}
      </div>

      {filter && (
        <div className="pt-pest-filter-bar catalog-chip-bar" role="tablist" aria-label={filter.ariaLabel}>
          {filter.options.map((opt) => (
            <button
              key={opt.value}
              type="button"
              role="tab"
              aria-selected={filter.value === opt.value}
              className={`pt-pest-filter-chip${opt.tone ? ` ${opt.tone}` : ""}${filter.value === opt.value ? " is-active" : ""}`}
              onClick={() => filter.onChange(opt.value)}
            >
              {opt.label}
              {opt.count !== undefined && <span className="pt-pest-filter-count">{opt.count}</span>}
            </button>
          ))}
        </div>
      )}

      {filter && filterOpen && (
        <Modal title={filter.title} width={420} onClose={() => setFilterOpen(false)}>
          <div className="catalog-filter-options" role="radiogroup" aria-label={filter.ariaLabel}>
            {filter.options.map((opt) => {
              const selected = filter.value === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  className={`catalog-filter-option${selected ? " is-active" : ""}`}
                  onClick={() => {
                    filter.onChange(opt.value);
                    setFilterOpen(false);
                  }}
                >
                  <span className="catalog-filter-option-label">{opt.label}</span>
                  {opt.count !== undefined && (
                    <span className="catalog-filter-option-count">{opt.count}</span>
                  )}
                  <span className="catalog-filter-option-check" aria-hidden="true">
                    {selected ? <DoneIcon size={16} /> : null}
                  </span>
                </button>
              );
            })}
          </div>
        </Modal>
      )}
    </>
  );
}

