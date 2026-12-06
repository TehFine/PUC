"use client";

import { useId, useState, type ReactNode } from "react";
import { CloseCircleIcon } from "@/components/ui/CloseCircleIcon";
import { Modal, ModalDismissButton } from "@/components/ui/Modal";
import { PublicIcon } from "@/components/ui/PublicIcon";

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
  compact?: boolean;
  className?: string;
}

export function SearchFilterBar({
  value,
  onChange,
  placeholder,
  ariaLabel,
  filters,
  filterModalTitle = "Bộ lọc danh sách",
  trailing,
  compact = false,
  className = "",
}: SearchFilterBarProps) {
  const [filterOpen, setFilterOpen] = useState(false);
  const baseId = useId();

  const activeFilters = filters ?? [];
  const hasFilters = activeFilters.length > 0;
  const activeCount = activeFilters.reduce((acc, field) => {
    const def = field.defaultValue ?? "";
    return field.value !== def ? acc + 1 : acc;
  }, 0);

  const filterButtonLabel =
    activeCount > 0 ? `${filterModalTitle} (đang áp dụng ${activeCount})` : filterModalTitle;

  return (
    <>
      <div
        className={`puc-sfb ${compact ? "is-compact" : ""} ${className}`.trim()}
      >
        <div className="puc-sfb-box">
          <PublicIcon
            src="/icons/search.svg"
            size={compact ? 16 : 17}
            strokeWidth={2}
            className="puc-sfb-icon"
            aria-hidden="true"
          />
          <input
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
              <CloseCircleIcon size={18} />
            </button>
          ) : null}
        </div>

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
            <PublicIcon
              src="/icons/sliders-horizontal.svg"
              size={compact ? 17 : 18}
              strokeWidth={2}
              aria-hidden="true"
            />
            {activeCount > 0 ? (
              <span className="puc-sfb-filter-badge" aria-hidden="true">
                {activeCount}
              </span>
            ) : null}
          </button>
        ) : null}

        {trailing ? <div className="puc-sfb-trailing">{trailing}</div> : null}
      </div>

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
                  Đặt lại
                </button>
              ) : null}
              <ModalDismissButton
                className="btn btn-primary"
                onFallbackClose={() => setFilterOpen(false)}
              >
                Xong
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

