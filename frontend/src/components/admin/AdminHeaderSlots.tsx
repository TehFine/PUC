"use client";

import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { CloseIcon, Search } from "@/components/ui/PublicIcon";

export interface AdminDesktopHeaderSlots {
  subtabsEl: HTMLDivElement | null;
  actionsEl: HTMLDivElement | null;
  searchEl: HTMLDivElement | null;
  sidebarUtilityEl: HTMLDivElement | null;
  sidebarAccountEl: HTMLDivElement | null;
}

const AdminHeaderSlotContext = createContext<AdminDesktopHeaderSlots | null>(null);

export function AdminHeaderSlotProvider({
  slots,
  children,
}: {
  slots: AdminDesktopHeaderSlots | null;
  children: ReactNode;
}) {
  const [isLaptop, setIsLaptop] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mql = window.matchMedia("(min-width: 901px)");
    const sync = () => setIsLaptop(mql.matches);
    sync();
    mql.addEventListener("change", sync);
    return () => mql.removeEventListener("change", sync);
  }, []);

  return (
    <AdminHeaderSlotContext.Provider value={isLaptop ? slots : null}>
      {children}
    </AdminHeaderSlotContext.Provider>
  );
}

/**
 * Chặn các thanh tìm kiếm hoặc thanh tab bên trong Modal / Sheet tự động đẩy lên thanh Header trang nền.
 */
export function AdminHeaderSlotBoundary({ children }: { children: ReactNode }) {
  return (
    <AdminHeaderSlotContext.Provider value={null}>
      {children}
    </AdminHeaderSlotContext.Provider>
  );
}

export function useAdminDesktopHeaderSlots(): AdminDesktopHeaderSlots | null {
  return useContext(AdminHeaderSlotContext);
}

export function FinderSubTabsPortal({
  children,
  fallback,
}: {
  children: ReactNode;
  fallback?: ReactNode;
}) {
  const slots = useAdminDesktopHeaderSlots();
  if (slots?.subtabsEl) {
    return createPortal(children, slots.subtabsEl);
  }
  return <>{fallback !== undefined ? fallback : children}</>;
}

export function FinderActionsPortal({
  children,
  fallback = null,
}: {
  children: ReactNode;
  fallback?: ReactNode;
}) {
  const slots = useAdminDesktopHeaderSlots();
  if (slots?.actionsEl) {
    return createPortal(children, slots.actionsEl);
  }
  return <>{fallback}</>;
}

export function FinderSearchPortal({
  children,
  fallback = null,
}: {
  children: ReactNode;
  fallback?: ReactNode;
}) {
  const slots = useAdminDesktopHeaderSlots();
  if (slots?.searchEl) {
    return createPortal(children, slots.searchEl);
  }
  return <>{fallback}</>;
}

/**
 * Ô tìm kiếm đầy đủ trên thanh tiêu đề Laptop (luôn hiển thị sẵn, đặt ngay trước nút Lọc).
 */
export function FinderHeaderSearchControl({
  value,
  onChange,
  placeholder,
  ariaLabel,
}: {
  value: string;
  onChange: (next: string) => void;
  placeholder: string;
  ariaLabel?: string;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const label = ariaLabel ?? placeholder;

  return (
    <div className="finder-search-box">
      <Search size={14} className="finder-search-box-icon" aria-hidden="true" />
      <input
        ref={inputRef}
        type="text"
        className={`finder-search-box-input${value ? " has-value" : ""}`}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={label}
        autoComplete="off"
        spellCheck={false}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.stopPropagation();
            if (value) {
              onChange("");
            } else {
              inputRef.current?.blur();
            }
          }
        }}
      />
      {value ? (
        <button
          type="button"
          className="finder-search-box-clear"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            onChange("");
            inputRef.current?.focus();
          }}
          aria-label="Xóa từ khóa tìm kiếm"
          title="Xóa từ khóa"
        >
          <CloseIcon size={11} aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );
}

