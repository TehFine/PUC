import type { CSSProperties } from "react";

/**
 * Kiểu cố định cho thẻ `<svg>` nằm trong khung icon: luôn lấp đầy đúng khung chứa, không nhận lại
 * lề, kích thước, hiệu ứng dịch chuyển hay độ dày nét của các quy tắc CSS nhắm vào `svg` ở từng màn hình
 * (những quy tắc ấy vốn viết cho khung icon bên ngoài nên áp lên cả khung lẫn thẻ bên trong sẽ bị nhân đôi và đè lên nhau).
 */
const SVG_FILL_FRAME_STYLE: CSSProperties = {
  display: "block",
  width: "100%",
  height: "100%",
  minWidth: 0,
  minHeight: 0,
  maxWidth: "none",
  maxHeight: "none",
  margin: 0,
  padding: 0,
  border: 0,
  position: "static",
  inset: "auto",
  transform: "none",
  opacity: 1,
  filter: "none",
  flexShrink: 0,
  pointerEvents: "none",
  overflow: "visible",
};

export function buildInlineSvgStyle(
  rootAttrs: Readonly<Record<string, string>> | undefined,
  overrides?: Readonly<Record<string, string>>,
): CSSProperties {
  return {
    ...SVG_FILL_FRAME_STYLE,
    ...(rootAttrs as CSSProperties | undefined),
    ...(overrides as CSSProperties | undefined),
  };
}

/**
 * Bù thị giác cho các icon PNG có lề trống lớn quanh hình (hình chỉ chiếm khoảng 2/3 khung),
 * để kính lúp và dấu X trông cân bằng với các icon lấp đầy khung khác cùng kích thước.
 */
const ICON_OPTICAL_SCALE: Readonly<Record<string, number>> = {
  "/search.png": 1.24,
  "/close.png": 1.24,
};

export function opticalScaleStyle(src: string): CSSProperties | undefined {
  const scale = ICON_OPTICAL_SCALE[src];
  return scale ? { transform: `scale(${scale})` } : undefined;
}

/** Cỡ icon sau khi bù theo tỷ lệ màn hình (cùng công thức với lớp `.pub-icon`). */
export function boostedIconSize(size: number): string {
  return `calc(${size}px + clamp(0px, (28px - ${size}px) * var(--icon-boost-rate, 0), var(--icon-boost-max, 0px)))`;
}

