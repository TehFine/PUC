"use client";

import type { CSSProperties } from "react";
import { createPortal } from "react-dom";
import { useAdminDesktopHeaderSlots } from "@/components/admin/AdminHeaderSlots";
import { useAutoCenterDock } from "@/lib/dock-scroll";

export interface TabItem<T extends string> {
  id: T;
  label: string;
  badge?: number | null;
  pendingBadge?: number | null;
}

/** Thanh tab dùng class `.tab-bar` / `.tab-btn` trên di động và đẩy lên thanh phân đoạn Finder trên Laptop. */
export default function TabBar<T extends string>({
  tabs,
  active,
  onChange,
  onActivate,
  ariaLabel,
  style,
}: {
  tabs: TabItem<T>[];
  active: T;
  onChange: (id: T) => void;
  onActivate?: (id: T) => void;
  ariaLabel?: string;
  style?: CSSProperties;
}) {
  const slots = useAdminDesktopHeaderSlots();
  const barRef = useAutoCenterDock<HTMLDivElement>(active);

  if (slots?.subtabsEl) {
    return createPortal(
      <div className="finder-seg-pill" role="tablist" aria-label={ariaLabel}>
        {tabs.map(({ id, label, badge, pendingBadge }) => {
          const count = pendingBadge ?? badge ?? 0;
          return (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={active === id}
              className={`finder-seg-btn ${active === id ? "active" : ""}`}
              onClick={() => {
                onActivate?.(id);
                onChange(id);
              }}
            >
              <span>{label}</span>
              {count > 0 ? (
                <span className="finder-seg-badge">{count > 99 ? "99+" : count}</span>
              ) : null}
            </button>
          );
        })}
      </div>,
      slots.subtabsEl,
    );
  }

  return (
    <div ref={barRef} className="tab-bar" role="tablist" aria-label={ariaLabel} style={style}>
      {tabs.map(({ id, label, badge, pendingBadge }) => {
        const count = pendingBadge ?? badge ?? 0;
        return (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={active === id}
            className={`tab-btn ${active === id ? "active" : ""}`}
            onClick={() => {
              onActivate?.(id);
              onChange(id);
            }}
          >
            <span>{label}</span>
            {count > 0 ? (
              <span className="tab-badge">{count > 99 ? "99+" : count}</span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}
