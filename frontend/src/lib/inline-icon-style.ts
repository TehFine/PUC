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

