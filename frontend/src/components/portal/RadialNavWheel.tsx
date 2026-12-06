"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CloseCircleIcon } from "@/components/ui/CloseCircleIcon";
import { PublicIcon } from "@/components/ui/PublicIcon";
import { useBackLayer } from "@/lib/back-navigation";
import { isLowEndDevice } from "@/lib/network";
import { animatePopupExit, attachSmoothSheetSettle } from "@/lib/popup-motion";
import { lockRootScroll } from "@/lib/scroll-lock";
import { usePortalLang } from "./i18n";
import type { PortalTabId } from "./PortalApp";
import {
  HouseCircleCheckIcon,
  LandLayerLocationIcon,
  DocumentWriterIcon,
  AuditIcon,
  BrainQuestionMarkIcon,
  QrTagIcon,
  type RadialIconProps,
} from "./RadialIcons";
import { useSheetSwipe } from "./use-sheet-swipe";

export interface NavItemConfig {
  id: PortalTabId;
  label: string;
  desc: string;
  icon: React.ComponentType<RadialIconProps>;
  color: string;
  activeColor: string;
  activeBg: string;
  activeBorder: string;
}

export const NAV_ITEMS: NavItemConfig[] = [
  {
    id: "home",
    label: "Trang chủ",
    desc: "Tổng quan nông hộ và nhắc nhở.",
    icon: HouseCircleCheckIcon,
    color: "#111827",
    activeColor: "#e05a2b",
    activeBg: "#fbe9e2",
    activeBorder: "transparent",
  },
  {
    id: "diary",
    label: "Nhật ký",
    desc: "Ghi chép canh tác và phun thuốc.",
    icon: DocumentWriterIcon,
    color: "#111827",
    activeColor: "#e05a2b",
    activeBg: "#fbe9e2",
    activeBorder: "transparent",
  },
  {
    id: "plots",
    label: "Thửa đất",
    desc: "Bản đồ ranh giới các thửa vườn.",
    icon: LandLayerLocationIcon,
    color: "#111827",
    activeColor: "#e05a2b",
    activeBg: "#fbe9e2",
    activeBorder: "transparent",
  },
  {
    id: "learn",
    label: "Kiến thức",
    desc: "Tra cứu thuốc BVTV, phân bón và giống cây.",
    icon: BrainQuestionMarkIcon,
    color: "#111827",
    activeColor: "#e05a2b",
    activeBg: "#fbe9e2",
    activeBorder: "transparent",
  },
  {
    id: "inspection",
    label: "Kiểm nghiệm",
    desc: "Lịch lấy mẫu và phiếu kiểm định.",
    icon: AuditIcon,
    color: "#111827",
    activeColor: "#e05a2b",
    activeBg: "#fbe9e2",
    activeBorder: "transparent",
  },
  {
    id: "stamps",
    label: "Thu hoạch",
    desc: "Theo dõi lô xuất kho và tem truy xuất.",
    icon: QrTagIcon,
    color: "#111827",
    activeColor: "#e05a2b",
    activeBg: "#fbe9e2",
    activeBorder: "transparent",
  },
];

interface RadialNavWheelProps {
  currentTab: PortalTabId;
  onSelectTab: (tab: PortalTabId) => void;
  badges?: Partial<Record<PortalTabId, number>>;
  open?: boolean;
  onClose?: () => void;
  showFloatingLauncher?: boolean;
}

export default function RadialNavWheel({
  currentTab,
  onSelectTab,
  badges,
  open: propOpen,
  onClose: propOnClose,
  showFloatingLauncher = false,
}: RadialNavWheelProps) {
  const { t } = usePortalLang();
  const [isOpen, setIsOpen] = useState(false);
  const [selectedTab, setSelectedTab] = useState<PortalTabId>(currentTab);

  const sheetRef = useRef<HTMLDivElement>(null);
  const backdropRef = useRef<HTMLDivElement>(null);
  const backdropDownRef = useRef(false);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const selectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isClosingRef = useRef(false);

  // Vùng tiêu đề: chạm vào đây luôn kéo popup; trong danh sách thì cuộn tới đầu rồi kéo tiếp để đóng
  const headRef = useRef<HTMLDivElement>(null);

  const handleOpen = useCallback(() => {
    if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    if (selectTimerRef.current) clearTimeout(selectTimerRef.current);
    isClosingRef.current = false;
    setSelectedTab(currentTab);
    setIsOpen(true);
  }, [currentTab]);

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
      propOnClose?.();
    }, closeMs);
  }, [propOnClose]);

  useBackLayer(isOpen, handleClose);

  useEffect(() => {
    if (propOpen === undefined) return;
    const rafId = requestAnimationFrame(() => {
      if (propOpen && !isOpen) {
        handleOpen();
      } else if (!propOpen && isOpen && !isClosingRef.current) {
        handleClose();
      }
    });
    return () => cancelAnimationFrame(rafId);
  }, [propOpen, isOpen, handleOpen, handleClose]);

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

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") handleClose();
    };
    window.addEventListener("keydown", handleKeyDown);

    return () => {
      unlockScroll();
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen, handleClose]);

  // Khi người dùng chạm và thả tay vào một tab: cập nhật chọn ngay lập tức, chuyển tab và tự động thu popup lại mượt mà
  const handleSelectItem = (tabId: PortalTabId) => {
    if (isClosingRef.current) return;
    setSelectedTab(tabId);
    try {
      if (typeof navigator !== "undefined" && navigator.vibrate) {
        navigator.vibrate(10);
      }
    } catch {
      // ignore
    }

    if (selectTimerRef.current) clearTimeout(selectTimerRef.current);
    const delayMs = isLowEndDevice() ? 55 : 110;
    selectTimerRef.current = setTimeout(() => {
      onSelectTab(tabId);
      handleClose();
    }, delayMs);
  };

  // Vuốt kiểu khung bình luận TikTok / Facebook (dùng chung với các popup Sheet)
  useSheetSwipe({ sheetRef, handleRef: headRef, onDismiss: handleClose, enabled: isOpen });

  const drawerNode = isOpen ? (
    <div
      id="portal-radial-drawer"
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
      <div
        ref={sheetRef}
        className="pt-radial-sheet"
      >
        <div ref={headRef} className="pt-radial-sheet-head">
          <h2 className="pt-radial-sheet-title">{t("Điều hướng")}</h2>
          <button
            type="button"
            className="pt-radial-close-btn"
            data-no-sheet-drag
            onClick={(e) => {
              e.stopPropagation();
              handleClose();
            }}
            onPointerDown={(e) => e.stopPropagation()}
            aria-label={t("Đóng")}
          >
            <CloseCircleIcon size={28} />
          </button>
        </div>

        <div className="pt-radial-card-list" role="radiogroup" aria-label={t("Danh mục chức năng")}>
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = selectedTab === item.id;
            const badge = badges?.[item.id] ?? 0;
            return (
              <button
                key={item.id}
                type="button"
                role="radio"
                aria-checked={isActive}
                className={`pt-radial-option-card ${isActive ? "is-active" : ""}`}
                onClick={() => handleSelectItem(item.id)}
              >
                <div className="pt-radial-option-icon">
                  <Icon size={26} />
                </div>
                <div className="pt-radial-option-text">
                  <span className="pt-radial-option-title">
                    {t(item.label)}
                    {badge > 0 && (
                      <span className="pt-tab-badge is-drawer">{badge > 99 ? "99+" : badge}</span>
                    )}
                  </span>
                  <span className="pt-radial-option-desc">{t(item.desc)}</span>
                </div>
                <div className="pt-radial-option-radio" aria-hidden="true">
                  <span className="pt-radial-option-radio-dot" />
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  ) : null;

  return (
    <>
      {showFloatingLauncher && (
        <aside className="pt-radial-launcher-wrap" aria-label="Menu điều hướng di động">
          <button
            type="button"
            id="portal-radial-floating-toggle"
            className="pt-radial-launcher"
            onClick={handleOpen}
            aria-expanded={isOpen}
            aria-controls="portal-radial-drawer"
            title="Mở menu điều hướng"
          >
            <PublicIcon src="/menu.png" size={20} className="pt-radial-launcher-icon" />
            <span className="pt-radial-launcher-label">Điều hướng</span>
          </button>
        </aside>
      )}

      {drawerNode && (typeof document !== "undefined" ? createPortal(drawerNode, document.body) : drawerNode)}
    </>
  );
}
