"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  FinderHeaderSearchControl,
  useAdminDesktopHeaderSlots,
} from "@/components/admin/AdminHeaderSlots";
import { Modal } from "@/components/ui/Modal";
import { CloseIcon, DoneIcon, Search, SlidersHorizontal } from "@/components/ui/PublicIcon";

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
 * trên điện thoại chỉ thu ô tìm kiếm khi có nút thêm mới, gom chip lọc vào nút lọc mở bảng chọn từ đáy màn hình.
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
  const desktopSlots = useAdminDesktopHeaderSlots();
  const [searchOpen, setSearchOpen] = useState(false);
  const [filterOpen, setFilterOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const collapsible = Boolean(action);
  const isSearchExpanded = collapsible && (searchOpen || query.length > 0);
  const filterActive = Boolean(filter && filter.value !== filter.allValue);
  const inFinderHeader = Boolean(desktopSlots?.searchEl);

  useEffect(() => {
    if (searchOpen) inputRef.current?.focus();
  }, [searchOpen]);

  const collapseSearch = () => {
    onQueryChange("");
    setSearchOpen(false);
  };

  return (
    <>
      {inFinderHeader ? (
        <>
          {desktopSlots?.actionsEl && (filter || action)
            ? createPortal(
                <>
                  {filter && (
                    <button
                      type="button"
                      className={`finder-tool-btn${filterActive ? " is-active" : ""}`}
                      onClick={() => setFilterOpen(true)}
                      aria-label={filter.title}
                      title={filter.title}
                      aria-haspopup="dialog"
                      aria-expanded={filterOpen}
                    >
                      <SlidersHorizontal size={15} className="finder-tool-glyph" aria-hidden="true" />
                      {filterActive && <span className="finder-tool-badge" aria-hidden="true">1</span>}
                    </button>
                  )}
                  {action}
                </>,
                desktopSlots.actionsEl,
              )
            : null}
          {desktopSlots?.searchEl
            ? createPortal(
                <FinderHeaderSearchControl
                  value={query}
                  onChange={onQueryChange}
                  placeholder={placeholder}
                  ariaLabel={searchAriaLabel}
                />,
                desktopSlots.searchEl,
              )
            : null}
        </>
      ) : (
        <>
          <div className={`admin-catalog-top${collapsible ? " is-collapsible" : ""}${isSearchExpanded ? " is-search-open" : ""}`}>
            <div className="pt-pest-search-box">
              <Search className="pt-pest-search-icon puc-sfb-filter-icon" color="#14372f" aria-hidden="true" />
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
                  <CloseIcon size={12} aria-hidden="true" />
                </button>
              )}
            </div>

            {collapsible && (
              <button
                type="button"
                className="puc-sfb-filter-btn catalog-tool-btn catalog-search-collapse-btn"
                onClick={collapseSearch}
                aria-label="Đóng tìm kiếm"
              >
                <CloseIcon size={13} aria-hidden="true" />
              </button>
            )}

            <div className="catalog-tool-group">
              {collapsible && (
                <button
                  type="button"
                  className="puc-sfb-filter-btn catalog-tool-btn"
                  onClick={() => setSearchOpen(true)}
                  aria-label={searchAriaLabel}
                >
                  <Search className="puc-sfb-filter-icon" aria-hidden="true" />
                </button>
              )}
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
        </>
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

