"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  FinderHeaderSearchControl,
  useAdminDesktopHeaderSlots,
} from "@/components/admin/AdminHeaderSlots";
import { Modal, ModalDismissButton } from "@/components/ui/Modal";
import { CloseIcon, DoneIcon, Search, SlidersHorizontal, UndoIcon } from "@/components/ui/PublicIcon";

export interface SearchFilterOption {
  value: string;
  label: string;
}

export interface SearchFilterField {
  id: string;
  label: string;
  value: string;
  defaultValue?: string;
  allLabel?: string;
  options: SearchFilterOption[];
  onChange: (nextValue: string) => void;
}

export interface SearchFilterBarProps {
  value: string;
  onChange: (nextValue: string) => void;
  placeholder: string;
  ariaLabel?: string;
  filters?: SearchFilterField[];
  filterModalTitle?: string;
  trailing?: ReactNode;
  /** Nút tạo mới hiển thị cùng thanh tìm kiếm ở mọi kích thước. */
  createAction?: ReactNode;
  /** Dùng khi nút tạo mới trên máy tính đã nằm trong tiêu đề trang. */
  mobileCreateAction?: ReactNode;
  compact?: boolean;
  className?: string;
}

export function SearchFilterBar({
  value,
  onChange,
  placeholder,
  ariaLabel,
  filters,
  filterModalTitle = "Bộ lọc",
  trailing,
  createAction,
  mobileCreateAction,
  compact = false,
  className = "",
}: SearchFilterBarProps) {
  const desktopSlots = useAdminDesktopHeaderSlots();
  const [filterOpen, setFilterOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const baseId = useId();
  const isSearchExpanded = searchOpen || value.length > 0;

  useEffect(() => {
    if (searchOpen) inputRef.current?.focus();
  }, [searchOpen]);

  const activeFilters = filters ?? [];
  const hasFilters = activeFilters.length > 0;
  const collapsible = Boolean(mobileCreateAction || createAction);
  const activeCount = activeFilters.reduce((acc, field) => {
    const def = field.defaultValue ?? "";
    return field.value !== def ? acc + 1 : acc;
  }, 0);

  const filterButtonLabel =
    activeCount > 0 ? `${filterModalTitle} (đang áp dụng ${activeCount})` : filterModalTitle;
  const desktopCreateAction = createAction ?? mobileCreateAction;
  const hasDesktopActions = Boolean(hasFilters || trailing || desktopCreateAction);
  const inFinderHeader = Boolean(desktopSlots?.searchEl);

  return (
    <>
      {inFinderHeader ? (
        <>
          {desktopSlots?.actionsEl && hasDesktopActions
            ? createPortal(
                <>
                  {hasFilters ? (
                    <button
                      type="button"
                      className={`finder-tool-btn ${activeCount > 0 ? "is-active" : ""}`.trim()}
                      onClick={() => setFilterOpen(true)}
                      aria-label={filterButtonLabel}
                      title={filterButtonLabel}
                      aria-haspopup="dialog"
                      aria-expanded={filterOpen}
                    >
                      <SlidersHorizontal size={15} className="finder-tool-glyph" aria-hidden="true" />
                      {activeCount > 0 ? (
                        <span className="finder-tool-badge" aria-hidden="true">
                          {activeCount}
                        </span>
                      ) : null}
                    </button>
                  ) : null}
                  {trailing}
                  {desktopCreateAction}
                </>,
                desktopSlots.actionsEl,
              )
            : null}
          {desktopSlots?.searchEl
            ? createPortal(
                <FinderHeaderSearchControl
                  value={value}
                  onChange={onChange}
                  placeholder={placeholder}
                  ariaLabel={ariaLabel}
                />,
                desktopSlots.searchEl,
              )
            : null}
        </>
      ) : (
        <div
          className={[
            "puc-sfb",
            compact ? "is-compact" : "",
            collapsible ? "is-collapsible" : "",
            collapsible && isSearchExpanded ? "is-search-open" : "",
            className,
          ]
            .filter(Boolean)
            .join(" ")}
        >
          {mobileCreateAction ? <div className="puc-sfb-leading">{mobileCreateAction}</div> : null}
          <div className="puc-sfb-box">
            <Search
              className="puc-sfb-icon"
              aria-hidden="true"
            />
            <input
              ref={inputRef}
              type="text"
              className={`puc-sfb-input ${value ? "has-value" : ""}`.trim()}
              placeholder={placeholder}
              aria-label={ariaLabel ?? placeholder}
              autoComplete="off"
              spellCheck={false}
              value={value}
              onChange={(e) => onChange(e.target.value)}
            />
            {value ? (
              <button
                type="button"
                className="puc-sfb-clear"
                onClick={() => onChange("")}
                aria-label="Xóa từ khóa tìm kiếm"
                title="Xóa từ khóa"
              >
                <CloseIcon size={12} aria-hidden="true" />
              </button>
            ) : null}
          </div>

          {collapsible ? (
            <>
              <button
                type="button"
                className="puc-sfb-filter-btn puc-sfb-search-btn"
                onClick={() => setSearchOpen(true)}
                aria-label={ariaLabel ?? placeholder}
              >
                <Search className="puc-sfb-filter-icon" aria-hidden="true" />
              </button>
              <button
                type="button"
                className="puc-sfb-filter-btn puc-sfb-collapse-btn"
                onClick={() => {
                  onChange("");
                  setSearchOpen(false);
                }}
                aria-label="Đóng tìm kiếm"
              >
                <CloseIcon size={13} aria-hidden="true" />
              </button>
            </>
          ) : null}

          {hasFilters ? (
            <button
              type="button"
              className={`puc-sfb-filter-btn ${activeCount > 0 ? "is-active" : ""}`.trim()}
              onClick={() => setFilterOpen(true)}
              aria-label={filterButtonLabel}
              title={filterButtonLabel}
              aria-haspopup="dialog"
              aria-expanded={filterOpen}
            >
              <SlidersHorizontal
                className="puc-sfb-filter-icon"
                aria-hidden="true"
              />
              {activeCount > 0 ? (
                <span className="puc-sfb-filter-badge" aria-hidden="true">
                  {activeCount}
                </span>
              ) : null}
            </button>
          ) : null}

          {trailing || createAction ? (
            <div className="puc-sfb-trailing">
              {trailing}
              {createAction}
            </div>
          ) : null}
        </div>
      )}

      {hasFilters && filterOpen ? (
        <Modal
          title={filterModalTitle}
          onClose={() => setFilterOpen(false)}
          width={440}
          footer={
            <>
              {activeCount > 0 ? (
                <button
                  type="button"
                  className="btn btn-outline"
                  onClick={() => {
                    for (const field of activeFilters) {
                      field.onChange(field.defaultValue ?? "");
                    }
                  }}
                >
                  <UndoIcon size={15} aria-hidden="true" />
                  <span>Đặt lại</span>
                </button>
              ) : null}
              <ModalDismissButton
                className="btn btn-primary"
                onFallbackClose={() => setFilterOpen(false)}
              >
                <DoneIcon size={15} aria-hidden="true" />
                <span>Xong</span>
              </ModalDismissButton>
            </>
          }
        >
          <div className="puc-sfb-modal-fields">
            {activeFilters.map((field) => {
              const selectId = `${baseId}-${field.id}`;
              return (
                <div key={field.id} className="form-group" style={{ marginBottom: 0 }}>
                  <label htmlFor={selectId}>{field.label}</label>
                  <select
                    id={selectId}
                    className="form-input"
                    value={field.value}
                    onChange={(e) => field.onChange(e.target.value)}
                  >
                    {field.allLabel !== undefined ? (
                      <option value="">{field.allLabel}</option>
                    ) : null}
                    {field.options.map((opt) => (
                      <option key={`${field.id}-${opt.value}`} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              );
            })}
          </div>
        </Modal>
      ) : null}
    </>
  );
}

