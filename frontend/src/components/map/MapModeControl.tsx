"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { PublicIcon } from "@/components/ui/PublicIcon";
import { useBackLayer } from "@/lib/back-navigation";
import type { BaseLayer, Mode } from "./map-types";

interface MapModeOption {
  readonly id: Exclude<BaseLayer, "map">;
  readonly label: string;
  readonly description: string;
}

const MAP_MODE_OPTIONS: readonly MapModeOption[] = [
  {
    id: "satellite",
    label: "Vệ tinh mới",
    description: "Ảnh vệ tinh Maxar Vivid cập nhật mới nhất kèm tên đường và thôn buôn tiếng Việt",
  },
  {
    id: "satellite-google",
    label: "Google HD",
    description: "Ảnh vệ tinh Google hỗ trợ phóng sâu tới Z22 soi rõ tán cây",
  },
  {
    id: "streets",
    label: "Giao thông",
    description: "Bản đồ giao thông và địa hình chi tiết",
  },
];

interface DrawToolOption {
  readonly id: "draw" | "gps";
  readonly label: string;
  readonly description: string;
  readonly disabled: boolean;
  readonly onSelect: () => void;
}

type OpenMenuKind = "draw" | "layer" | null;

interface MapModeControlProps {
  baseLayer: BaseLayer;
  mode: Mode;
  ready: boolean;
  onBaseLayerChange: (layer: BaseLayer) => void;
  onDraw?: () => void;
  onGps?: () => void;
  onOpenDrawMenu?: () => void;
  onOpenOverview?: () => void;
}

export default function MapModeControl({
  baseLayer,
  mode,
  ready,
  onBaseLayerChange,
  onDraw,
  onGps,
  onOpenDrawMenu,
  onOpenOverview,
}: MapModeControlProps) {
  const [openMenu, setOpenMenu] = useState<OpenMenuKind>(null);
  const stackRef = useRef<HTMLDivElement>(null);
  const drawTriggerRef = useRef<HTMLButtonElement>(null);
  const layerTriggerRef = useRef<HTMLButtonElement>(null);
  const drawItemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const layerItemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const drawMenuId = useId();
  const layerMenuId = useId();

  const drawOptions = useMemo<readonly DrawToolOption[]>(() => {
    const opts: DrawToolOption[] = [];
    if (onDraw) {
      opts.push({
        id: "draw",
        label: "Vẽ thửa",
        description: "Chấm điểm hoặc vẽ ranh giới thửa đất mới trên bản đồ",
        disabled: !ready,
        onSelect: onDraw,
      });
    }
    if (onGps) {
      opts.push({
        id: "gps",
        label: "Đo GPS",
        description: "Đo ranh giới thực địa theo vị trí GPS của thiết bị",
        disabled: !ready,
        onSelect: onGps,
      });
    }
    return opts;
  }, [onDraw, onGps, ready]);

  const closeMenu = useCallback((restoreTarget: OpenMenuKind = null) => {
    setOpenMenu(null);
    if (restoreTarget) {
      window.requestAnimationFrame(() => {
        const trigger =
          restoreTarget === "draw" ? drawTriggerRef.current : layerTriggerRef.current;
        trigger?.focus({ preventScroll: true });
      });
    }
  }, []);

  useBackLayer(openMenu !== null, () => setOpenMenu(null));

  useEffect(() => {
    if (!openMenu) return;

    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Node && stackRef.current && !stackRef.current.contains(target)) {
        setOpenMenu(null);
      }
    };

    const handleFocusIn = (event: FocusEvent) => {
      const target = event.target;
      if (target instanceof Node && stackRef.current && !stackRef.current.contains(target)) {
        setOpenMenu(null);
      }
    };

    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("focusin", handleFocusIn);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("focusin", handleFocusIn);
    };
  }, [openMenu]);

  const focusEnabledItem = useCallback(
    (refs: Array<HTMLButtonElement | null>, startIndex: number, step: 1 | -1) => {
      const count = refs.length;
      if (count === 0) return;
      for (let offset = 0; offset < count; offset++) {
        const idx = (((startIndex + offset * step) % count) + count) % count;
        const el = refs[idx];
        if (el && !el.disabled) {
          el.focus({ preventScroll: true });
          return;
        }
      }
    },
    [],
  );

  const activeLayerOption =
    MAP_MODE_OPTIONS.find((opt) => opt.id === baseLayer) ?? MAP_MODE_OPTIONS[0];
  const activeDrawOption =
    mode === "draw" || mode === "gps"
      ? drawOptions.find((opt) => opt.id === mode) ?? null
      : null;

  const toggleDrawMenu = () => {
    setOpenMenu((prev) => {
      const next = prev === "draw" ? null : "draw";
      if (next === "draw") {
        onOpenDrawMenu?.();
      }
      return next;
    });
  };

  const handleTriggerKeyDown = (
    kind: Exclude<OpenMenuKind, null>,
    event: React.KeyboardEvent<HTMLButtonElement>,
  ) => {
    const isThisOpen = openMenu === kind;
    const refs = kind === "draw" ? drawItemRefs.current : layerItemRefs.current;

    if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      event.preventDefault();
      const step: 1 | -1 = event.key === "ArrowDown" ? 1 : -1;
      const defaultIdx =
        kind === "layer"
          ? Math.max(
              0,
              MAP_MODE_OPTIONS.findIndex((opt) => opt.id === baseLayer),
            )
          : Math.max(
              0,
              drawOptions.findIndex((opt) => opt.id === mode),
            );
      const startIdx = isThisOpen
        ? step === 1
          ? 0
          : (kind === "layer" ? MAP_MODE_OPTIONS.length : drawOptions.length) - 1
        : defaultIdx;
      if (kind === "draw" && !isThisOpen) {
        onOpenDrawMenu?.();
      }
      setOpenMenu(kind);
      window.requestAnimationFrame(() => {
        focusEnabledItem(refs, startIdx, step);
      });
    } else if (event.key === "Escape" && isThisOpen) {
      event.preventDefault();
      event.stopPropagation();
      closeMenu(kind);
    }
  };

  const handleMenuKeyDown = (
    kind: Exclude<OpenMenuKind, null>,
    event: React.KeyboardEvent<HTMLDivElement>,
  ) => {
    const refs = kind === "draw" ? drawItemRefs.current : layerItemRefs.current;
    const count = kind === "draw" ? drawOptions.length : MAP_MODE_OPTIONS.length;
    const currentIndex = refs.findIndex((el) => el === document.activeElement);

    if (event.key === "ArrowDown") {
      event.preventDefault();
      focusEnabledItem(refs, currentIndex < 0 ? 0 : currentIndex + 1, 1);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      focusEnabledItem(refs, currentIndex < 0 ? count - 1 : currentIndex - 1, -1);
    } else if (event.key === "Home") {
      event.preventDefault();
      focusEnabledItem(refs, 0, 1);
    } else if (event.key === "End") {
      event.preventDefault();
      focusEnabledItem(refs, count - 1, -1);
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      closeMenu(kind);
    } else if (event.key === "Tab") {
      setOpenMenu(null);
    }
  };

  const drawOpen = openMenu === "draw";
  const layerOpen = openMenu === "layer";

  return (
    <div ref={stackRef} className="plotmap-mode-stack">
      {onOpenOverview && (
        <div className="plotmap-mode-wrap is-overview-trigger">
          <button
            type="button"
            className="plotmap-mode-btn"
            aria-label="Mở tổng quan vùng trồng"
            title="Tổng quan vùng trồng"
            onClick={() => {
              setOpenMenu(null);
              onOpenOverview();
            }}
          >
            <PublicIcon src="/fill_icon/pie-chart.png" size={20} />
          </button>
        </div>
      )}

      {drawOptions.length > 0 && (
        <div className={`plotmap-mode-wrap${drawOpen ? " is-open" : ""}`}>
          <button
            ref={drawTriggerRef}
            type="button"
            className={`plotmap-mode-btn${drawOpen || activeDrawOption ? " active" : ""}`}
            aria-label={
              activeDrawOption
                ? `Công cụ vẽ và đo thửa đất, đang bật ${activeDrawOption.label}`
                : "Công cụ vẽ và đo thửa đất"
            }
            aria-haspopup="menu"
            aria-expanded={drawOpen}
            aria-controls={drawOpen ? drawMenuId : undefined}
            title={
              activeDrawOption
                ? `Đang bật: ${activeDrawOption.label}`
                : "Công cụ vẽ và đo thửa đất"
            }
            onClick={toggleDrawMenu}
            onKeyDown={(e) => handleTriggerKeyDown("draw", e)}
          >
            <PublicIcon src="/fill_icon/pendraw.png" size={20} />
          </button>

          {drawOpen && (
            <div
              id={drawMenuId}
              className="plotmap-mode-menu"
              role="menu"
              aria-label="Công cụ vẽ và đo thửa đất"
              onKeyDown={(e) => handleMenuKeyDown("draw", e)}
            >
              {drawOptions.map((option, index) => {
                const checked = mode === option.id;
                return (
                  <button
                    key={option.id}
                    ref={(el) => {
                      drawItemRefs.current[index] = el;
                    }}
                    type="button"
                    role="menuitemradio"
                    aria-checked={checked}
                    disabled={option.disabled}
                    className={`plotmap-mode-option${checked ? " active" : ""}`}
                    title={option.description}
                    onClick={() => {
                      option.onSelect();
                      setOpenMenu(null);
                    }}
                  >
                    <span className="plotmap-mode-option-label">{option.label}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      <div className={`plotmap-mode-wrap${layerOpen ? " is-open" : ""}`}>
        <button
          ref={layerTriggerRef}
          type="button"
          className={`plotmap-mode-btn${layerOpen ? " active" : ""}`}
          aria-label={`Chọn chế độ bản đồ, đang dùng ${activeLayerOption.label}`}
          aria-haspopup="menu"
          aria-expanded={layerOpen}
          aria-controls={layerOpen ? layerMenuId : undefined}
          title={`Chế độ bản đồ: ${activeLayerOption.label}`}
          onClick={() => setOpenMenu((prev) => (prev === "layer" ? null : "layer"))}
          onKeyDown={(e) => handleTriggerKeyDown("layer", e)}
        >
          <PublicIcon src="/fill_icon/mapmode.png" size={20} />
        </button>

        {layerOpen && (
          <div
            id={layerMenuId}
            className="plotmap-mode-menu"
            role="menu"
            aria-label="Chế độ nền bản đồ"
            onKeyDown={(e) => handleMenuKeyDown("layer", e)}
          >
            {MAP_MODE_OPTIONS.map((option, index) => {
              const checked = baseLayer === option.id;
              return (
                <button
                  key={option.id}
                  ref={(el) => {
                    layerItemRefs.current[index] = el;
                  }}
                  type="button"
                  role="menuitemradio"
                  aria-checked={checked}
                  className={`plotmap-mode-option${checked ? " active" : ""}`}
                  title={option.description}
                  onClick={() => {
                    onBaseLayerChange(option.id);
                    setOpenMenu(null);
                  }}
                >
                  <span className="plotmap-mode-option-label">{option.label}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
