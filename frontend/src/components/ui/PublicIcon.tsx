import React, { type CSSProperties } from "react";
import { buildInlineSvgStyle } from "@/lib/inline-icon-style";
import { getInlineIconSvg } from "@/lib/inline-icons.generated";

export interface PublicIconProps extends Omit<React.HTMLAttributes<HTMLSpanElement>, "color"> {
  size?: number | string;
  strokeWidth?: number | string;
  color?: string;
}

export type LucideIcon = React.ComponentType<PublicIconProps>;

function toCssSize(value: number | string): string {
  return typeof value === "number" ? `${value}px` : value;
}

/**
 * Hiển thị icon tĩnh lấy từ thư mục `public/` dưới dạng thẻ `<svg>` nội tuyến thuần túy
 * để giữ nguyên khả năng đổi màu theo `currentColor` hoặc `color` mà không phát sinh mục nào trong tab Network.
 */
export function PublicIcon({
  src,
  size,
  strokeWidth,
  color,
  className,
  style,
  "aria-hidden": ariaHidden = true,
  ...rest
}: PublicIconProps & { src: string }) {
  const def = getInlineIconSvg(src);
  const mergedStyle: CSSProperties & Record<string, string | number | undefined> = {
    ...(size !== undefined ? { "--pub-icon-size": toCssSize(size) } : {}),
    ...(color ? { color } : {}),
    ...style,
  };

  const svgStyle = buildInlineSvgStyle(
    def?.a,
    strokeWidth !== undefined && def?.a?.stroke ? { strokeWidth: String(strokeWidth) } : undefined,
  );

  return (
    <span
      className={className ? `pub-icon ${className}` : "pub-icon"}
      style={mergedStyle}
      aria-hidden={ariaHidden}
      {...rest}
    >
      {def ? (
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox={def.v}
          focusable="false"
          aria-hidden="true"
          style={svgStyle}
        >
          {def.c.map(([tag, attrs], idx) => React.createElement(tag, { key: idx, ...attrs }))}
        </svg>
      ) : (
        // Icon da mau giu lam anh tinh rieng (nam trong danh sach loai tru cua bo sinh icon): hien nguyen anh goc.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={src}
          alt=""
          loading="lazy"
          decoding="async"
          draggable={false}
          style={{ display: "block", width: "100%", height: "100%", objectFit: "contain" }}
        />
      )}
    </span>
  );
}

function createPublicIcon(src: string, displayName: string): LucideIcon {
  const IconComponent: LucideIcon = (props) => <PublicIcon src={src} {...props} />;
  IconComponent.displayName = displayName;
  return IconComponent;
}

/* ── Icon sẵn có tại gốc `public/*.png` ── */
export const Bell = createPublicIcon("/bell.png", "Bell");
export const BookOpen = createPublicIcon("/education.png", "BookOpen");
export const Camera = createPublicIcon("/photo-camera.png", "Camera");
export const CheckCircle2 = createPublicIcon("/check-mark.png", "CheckCircle2");
export const CircleCheck = createPublicIcon("/check-mark.png", "CircleCheck");
export const ClipboardCheck = createPublicIcon("/approval.png", "ClipboardCheck");
export const FileCheck2 = createPublicIcon("/approval.png", "FileCheck2");
export const House = createPublicIcon("/home.png", "House");
export const Map = createPublicIcon("/trifold.png", "Map");
export const MapPin = createPublicIcon("/location-pin.png", "MapPin");
export const NotebookPen = createPublicIcon("/diary.png", "NotebookPen");
export const Package = createPublicIcon("/harvest.png", "Package");
export const Scale = createPublicIcon("/scale.png", "Scale");
export const Search = createPublicIcon("/icons/search.svg", "Search");
export const SlidersHorizontal = createPublicIcon("/icons/sliders-horizontal.svg", "SlidersHorizontal");
export const TreePine = createPublicIcon("/land.png", "TreePine");

/* ── Icon vector tĩnh tại `public/icons/*.svg` ── */
export const AlertTriangle = createPublicIcon("/icons/alert-triangle.svg", "AlertTriangle");
export const ArrowLeft = createPublicIcon("/icons/arrow-left.svg", "ArrowLeft");
export const ArrowUpRight = createPublicIcon("/icons/arrow-up-right.svg", "ArrowUpRight");
export const CalendarDays = createPublicIcon("/icons/calendar.svg", "CalendarDays");
export const Check = createPublicIcon("/icons/check.svg", "Check");
export const ChevronDown = createPublicIcon("/icons/chevron-down.svg", "ChevronDown");
export const ChevronUp = createPublicIcon("/icons/chevron-up.svg", "ChevronUp");
export const Compass = createPublicIcon("/icons/compass.svg", "Compass");
export const Download = createPublicIcon("/icons/download.svg", "Download");
export const ExternalLink = createPublicIcon("/icons/external-link.svg", "ExternalLink");
export const FlaskConical = createPublicIcon("/icons/flask.svg", "FlaskConical");
export const Globe = createPublicIcon("/icons/globe.svg", "Globe");
export const GraduationCap = createPublicIcon("/icons/graduation-cap.svg", "GraduationCap");
export const Lock = createPublicIcon("/icons/lock.svg", "Lock");
export const Mail = createPublicIcon("/icons/mail.svg", "Mail");
export const Microscope = createPublicIcon("/icons/microscope.svg", "Microscope");
export const Navigation = createPublicIcon("/icons/navigation.svg", "Navigation");
export const Printer = createPublicIcon("/icons/printer.svg", "Printer");
export const QrCode = createPublicIcon("/icons/qr-code.svg", "QrCode");
export const Send = createPublicIcon("/icons/send.svg", "Send");
export const ShieldAlert = createPublicIcon("/icons/shield-alert.svg", "ShieldAlert");
export const ShieldCheck = createPublicIcon("/icons/shield-check.svg", "ShieldCheck");
