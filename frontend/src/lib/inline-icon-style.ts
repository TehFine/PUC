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
 * Bù thị giác cho các icon PNG và SVG có lề trống lớn quanh hình hoặc tỷ lệ khung dẹt/hẹp,
 * đưa diện tích nét mực hiển thị thực tế về cùng ngưỡng ~92%-96% khung chứa để mọi icon
 * cân xứng đồng đều với nút đóng (X) và các icon lấp đầy khung.
 */
const ICON_OPTICAL_SCALE: Readonly<Record<string, number>> = {
  // Kính lúp và bộ lọc có nét gốc gần bằng nhau (43–45 px trên khung 512 px).
  // Giữ tỷ lệ gần nhau để nét tròn không đậm hơn các thanh ngang.
  "/search.png": 1.16,
  "/filter.png": 1.12,
  "/plus-circle.png": 1.06,
  "/minus-circle.png": 1.06,
  "/close-circle.png": 1.06,
  "/check-circle.png": 1.06,
  "/download-circle.png": 1.06,
  "/upload-circle.png": 1.06,
  "/calendar.png": 1.08,
  "/close-iphone.png": 1.08,
  "/back-iphone.png": 1.22,
  "/forward.png": 1.22,
  "/menu.png": 1.16,
  "/archive.png": 1.14,
  "/changes.png": 1.13,
  "/send.png": 1.07,
  "/vote.png": 1.1,
  "/confirm.png": 1.09,
  "/home.png": 1.08,
  "/update.png": 1.08,
  "/minimize.png": 1.08,
  "/expand.png": 1.08,
  "/language.png": 1.06,
  "/fill_icon/pendraw.png": 1.06,
  "/folder.png": 1.05,
  "/up-loading.png": 1.05,
  "/undo.png": 1.05,
  "/eye.png": 1.05,
  "/announce.png": 1.04,
  "/checklist.png": 1.04,
  "/camera.png": 1.04,
  "/detail.png": 1.04,
  "/edit.png": 1.04,
  "/link.png": 1.04,
  "/folders.png": 1.03,
  "/delete-tall.png": 1.03,
  "/bell-header-wide.png": 1.03,
  "/approval.png": 1.03,
  "/diary.png": 1.02,
  "/sort-za.png": 1.02,
  "/land.png": 1.03,
  "/person.png": 1.02,
  "/icons/arrow-up-right.svg": 1.35,
  "/icons/chevron-down.svg": 1.24,
  "/icons/chevron-up.svg": 1.24,
  "/icons/select-chevron.svg": 1.24,
  "/icons/plus.svg": 1.24,
  "/icons/minus.svg": 1.24,
  "/icons/check.svg": 1.22,
  "/icons/clock-input.svg": 1.14,
  "/icons/navigation.svg": 1.14,
  "/icons/compass.svg": 1.1,
  "/icons/lock.svg": 1.1,
  "/icons/mail.svg": 1.1,
  "/icons/download.svg": 1.1,
  "/icons/external-link.svg": 1.1,
};

export function opticalScaleStyle(src: string): CSSProperties | undefined {
  const scale = ICON_OPTICAL_SCALE[src];
  return scale ? { transform: `scale(${scale})` } : undefined;
}

/** Cỡ icon sau khi bù theo tỷ lệ màn hình (cùng công thức ngưỡng 30px với lớp `.pub-icon`). */
export function boostedIconSize(size: number): string {
  return `calc(${size}px + clamp(0px, (30px - ${size}px) * var(--icon-boost-rate, 0), var(--icon-boost-max, 0px)))`;
}

