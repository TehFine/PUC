"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { SectionId } from "@/lib/route-validation";
import { useAuth } from "@/components/auth/AuthProvider";
import { onAdminNavigate } from "@/components/admin/shared/counts-events";
import { CloseCircleIcon } from "@/components/ui/CloseCircleIcon";
import { PublicIcon } from "@/components/ui/PublicIcon";
import { RadialPngIcon } from "@/components/portal/RadialIcons";
import { useSheetSwipe } from "@/components/portal/use-sheet-swipe";
import { useBackLayer } from "@/lib/back-navigation";
import { animatePopupExit, attachSmoothSheetSettle } from "@/lib/popup-motion";
import { useAdminNotificationBadges } from "@/lib/notification-badges";
import { lockRootScroll } from "@/lib/scroll-lock";

interface NavItem {
  id: SectionId;
  label: string;
  desc: string;
  iconSrc: string;
  badge?: number;
  badgeType?: "red" | "warn";
  /** Tài nguyên cần quyền đọc để thấy mục này; bỏ trống = ai cũng thấy. */
  resource?: string;
}

const bottomItems: NavItem[] = [
  {
    id: "system",
    label: "Hệ thống",
    desc: "Phân quyền tài khoản và nhật ký hoạt động.",
    iconSrc: "/gear.png",
    resource: "accounts",
  },
];

interface Props {
  active: SectionId;
  onNavigate: (id: SectionId) => void;
}

export default function Sidebar({ active, onNavigate }: Props) {
  const { can } = useAuth();
  const { getSectionBadge } = useAdminNotificationBadges();
  const [isOpen, setIsOpen] = useState(false);
  const [selectedTab, setSelectedTab] = useState<SectionId>(active);

  const sheetRef = useRef<HTMLDivElement>(null);
  const backdropRef = useRef<HTMLDivElement>(null);
  const headRef = useRef<HTMLDivElement>(null);
  const backdropDownRef = useRef(false);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const selectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isClosingRef = useRef(false);

  const handleOpen = useCallback(() => {
    if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    if (selectTimerRef.current) clearTimeout(selectTimerRef.current);
    isClosingRef.current = false;
    setSelectedTab(active);
    setIsOpen(true);
  }, [active]);

  const handleClose = useCallback(() => {
    if (isClosingRef.current) return;
    isClosingRef.current = true;
    if (selectTimerRef.current) {
      clearTimeout(selectTimerRef.current);
      selectTimerRef.current = null;
    }
    if (closeTimerRef.current) clearTimeout(closeTimerRef.current);

    const closeMs = animatePopupExit(sheetRef.current, backdropRef.current, "sheet");

    closeTimerRef.current = setTimeout(() => {
      setIsOpen(false);
      isClosingRef.current = false;
    }, closeMs);
  }, []);

  useBackLayer(isOpen, handleClose);

  useEffect(
    () =>
      onAdminNavigate((section) => {
        const target =
          section === "registrations"
            ? "approval"
            : section === "schedule" || section === "minutes"
              ? "testing"
              : (section as SectionId);
        onNavigate(target);
        handleClose();
      }),
    [onNavigate, handleClose],
  );

  useEffect(() => {
    if (!isOpen) return;
    return attachSmoothSheetSettle(sheetRef.current, backdropRef.current, isClosingRef);
  }, [isOpen]);

  useEffect(() => {
    return () => {
      if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
      if (selectTimerRef.current) clearTimeout(selectTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!isOpen) return;

    const unlockScroll = lockRootScroll();

    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") handleClose();
    };
    window.addEventListener("keydown", onKey);

    return () => {
      unlockScroll();
      window.removeEventListener("keydown", onKey);
    };
  }, [isOpen, handleClose]);

  useEffect(() => {
    const query = window.matchMedia("(min-width: 901px)");
    const closeOnDesktop = () => {
      if (query.matches && isOpen) handleClose();
    };
    query.addEventListener("change", closeOnDesktop);
    return () => query.removeEventListener("change", closeOnDesktop);
  }, [isOpen, handleClose]);

  const topItems = useMemo<NavItem[]>(
    () => [
      {
        id: "dashboard",
        label: "Tổng quan",
        desc: "Số liệu thống kê và tình hình vùng trồng.",
        iconSrc: "/growth.png",
        resource: "dashboard",
      },
      {
        id: "households",
        label: "Nông hộ",
        desc: "Danh sách hộ thành viên và chuẩn xuất khẩu.",
        iconSrc: "/group.png",
        resource: "households",
      },
      {
        id: "zones",
        label: "Vùng trồng",
        desc: "Bản đồ ranh giới thửa đất và chỉ số canh tác.",
        iconSrc: "/map.png",
        resource: "plots",
      },
      {
        id: "journal",
        label: "Nhật ký",
        desc: "Theo dõi nhật ký canh tác, phun thuốc và vi phạm.",
        iconSrc: "/diary.png",
        resource: "journal",
      },
      {
        id: "reports",
        label: "Báo cáo",
        desc: "Tổng hợp số liệu định kỳ và xuất báo cáo.",
        iconSrc: "/report.png",
        resource: "reports",
      },
      {
        id: "testing",
        label: "Kiểm nghiệm",
        desc: "Lịch kiểm tra, biên bản thực địa và phiếu phân tích mẫu.",
        iconSrc: "/approval.png",
        resource: "testing",
      },
      {
        id: "harvest",
        label: "Lô hàng",
        desc: "Quản lý lô thu hoạch, tem truy xuất và hợp đồng.",
        iconSrc: "/package.png",
        resource: "harvest",
      },
      {
        id: "news",
        label: "Bản tin",
        desc: "Đăng tải thông báo và tin tức nông nghiệp.",
        iconSrc: "/newspaper.png",
        resource: "news",
      },
      {
        id: "approval",
        label: "Hồ sơ",
        desc: "Tiếp nhận, xét duyệt hồ sơ và cấp lại mật khẩu tài khoản.",
        iconSrc: "/folder.png",
        resource: "approvals",
      },
      {
        id: "catalog",
        label: "Danh mục",
        desc: "Quản lý thuốc BVTV, phân bón, giống và thôn tổ.",
        iconSrc: "/sort.png",
        resource: "pesticides",
      },
    ],
    [],
  );

  const allowed = (item: NavItem) => {
    if (!item.resource) return true;
    if (item.id === "testing") {
      return can("testing", "read") || can("schedule", "read") || can("minutes", "read");
    }
    if (item.id === "approval") {
      return can("approvals", "read") || can("registrations", "read");
    }
    return can(item.resource, "read");
  };
  const resolvedTopItems = useMemo<NavItem[]>(
    () =>
      topItems.filter(allowed).map((item) => ({
        ...item,
        badge: getSectionBadge(item.id),
      })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [topItems, can, getSectionBadge],
  );
  const resolvedBottomItems = useMemo<NavItem[]>(
    () =>
      bottomItems.filter(allowed).map((item) => ({
        ...item,
        badge: getSectionBadge(item.id),
      })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [can, getSectionBadge],
  );
  const allAllowedItems = useMemo(
    () => [...resolvedTopItems, ...resolvedBottomItems],
    [resolvedTopItems, resolvedBottomItems],
  );

  const go = (id: SectionId) => {
    if (isOpen) handleClose();
    onNavigate(id);
  };

  const handleSelectItem = (id: SectionId) => {
    if (isClosingRef.current) return;
    setSelectedTab(id);
    try {
      if (typeof navigator !== "undefined" && navigator.vibrate) {
        navigator.vibrate(10);
      }
    } catch {
      // ignore
    }

    if (selectTimerRef.current) clearTimeout(selectTimerRef.current);
    selectTimerRef.current = setTimeout(() => {
      handleClose();
      if (id !== active) {
        onNavigate(id);
      }
    }, 110);
  };

  useSheetSwipe({ sheetRef, handleRef: headRef, onDismiss: handleClose, enabled: isOpen });

  return (
    <>
      <button
        type="button"
        className={`nav-toggle${isOpen ? " open" : ""}`}
        aria-label={isOpen ? "Đóng menu điều hướng" : "Mở menu điều hướng"}
        aria-expanded={isOpen}
        aria-controls="admin-radial-drawer"
        onClick={() => (isOpen ? handleClose() : handleOpen())}
      >
        <PublicIcon src="/menu.png" size={21} className="nav-toggle-icon" />
      </button>

      <nav
        id="main-nav"
        className="sidebar"
        aria-label="Điều hướng chính"
        onWheel={(e) => {
          const el = e.currentTarget;
          if (el.scrollWidth > el.clientWidth && Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
            el.scrollLeft += e.deltaY;
          }
        }}
      >
        {resolvedTopItems.map(({ id, label, badge, badgeType }) => (
          <button
            key={id}
            type="button"
            className={`nav-item ${active === id ? "active" : ""}`}
            data-label={label}
            aria-current={active === id ? "page" : undefined}
            onClick={() => go(id)}
          >
            {label}
            {!!badge && badge > 0 && (
              <span className={`nav-badge ${badgeType === "warn" ? "warn" : ""}`}>
                {badge > 99 ? "99+" : badge}
              </span>
            )}
          </button>
        ))}

        {resolvedBottomItems.map(({ id, label, badge, badgeType }) => (
          <button
            key={id}
            type="button"
            className={`nav-item nav-sep ${active === id ? "active" : ""}`}
            data-label={label}
            aria-current={active === id ? "page" : undefined}
            onClick={() => go(id)}
          >
            {label}
            {!!badge && badge > 0 && (
              <span className={`nav-badge ${badgeType === "warn" ? "warn" : ""}`}>
                {badge > 99 ? "99+" : badge}
              </span>
            )}
          </button>
        ))}
      </nav>

      {isOpen &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            id="admin-radial-drawer"
            ref={backdropRef}
            className="pt-radial-backdrop"
            onPointerDown={(e) => {
              backdropDownRef.current = e.target === e.currentTarget;
            }}
            onClick={(e) => {
              const startedOnBackdrop = backdropDownRef.current;
              backdropDownRef.current = false;
              if (startedOnBackdrop && e.target === e.currentTarget) handleClose();
            }}
            role="dialog"
            aria-modal="true"
            aria-label="Điều hướng chức năng"
          >
            <div ref={sheetRef} className="pt-radial-sheet">
              <div ref={headRef} className="pt-radial-sheet-head">
                <h2 className="pt-radial-sheet-title">Điều hướng</h2>
                <button
                  type="button"
                  className="pt-radial-close-btn"
                  data-no-sheet-drag
                  onClick={(e) => {
                    e.stopPropagation();
                    handleClose();
                  }}
                  onPointerDown={(e) => e.stopPropagation()}
                  aria-label="Đóng"
                >
                  <CloseCircleIcon size={32} />
                </button>
              </div>

              <div className="pt-radial-card-list" role="radiogroup" aria-label="Danh mục chức năng">
                {allAllowedItems.map((item) => {
                  const isActive = selectedTab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="radio"
                      aria-checked={isActive}
                      className={`pt-radial-option-card ${isActive ? "is-active" : ""}`}
                      onClick={() => handleSelectItem(item.id)}
                    >
                      <div className="pt-radial-option-icon" aria-hidden="true">
                        <RadialPngIcon src={item.iconSrc} size={25} />
                      </div>
                      <div className="pt-radial-option-text">
                        <span className="pt-radial-option-title">
                          {item.label}
                          {!!item.badge && item.badge > 0 && (
                            <span className={`nav-badge ${item.badgeType === "warn" ? "warn" : ""}`} style={{ marginLeft: 8 }}>
                              {item.badge > 99 ? "99+" : item.badge}
                            </span>
                          )}
                        </span>
                        <span className="pt-radial-option-desc">{item.desc}</span>
                      </div>
                      <div className="pt-radial-option-radio" aria-hidden="true">
                        <span className="pt-radial-option-radio-dot" />
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
