import React from "react";
import { boostedIconSize, buildInlineSvgStyle, opticalScaleStyle } from "@/lib/inline-icon-style";
import { getInlineIconSvg } from "@/lib/inline-icons.generated";

export interface RadialIconProps {
  size?: number;
  className?: string;
}

export function RadialPngIcon({
  src,
  size = 24,
  className,
}: RadialIconProps & { src: string }) {
  const def = getInlineIconSvg(src);
  const box = boostedIconSize(size);
  return (
    <span
      className={className}
      style={{
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        width: box,
        height: box,
        flexShrink: 0,
        pointerEvents: "none",
        userSelect: "none",
      }}
      aria-hidden="true"
    >
      {def ? (
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox={def.v}
          focusable="false"
          aria-hidden="true"
          style={{ ...buildInlineSvgStyle(def.a), ...opticalScaleStyle(src) }}
        >
          {def.c.map(([tag, attrs], idx) => React.createElement(tag, { key: idx, ...attrs }))}
        </svg>
      ) : (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={src}
          alt=""
          aria-hidden="true"
          loading="lazy"
          decoding="async"
          draggable={false}
          style={{
            display: "block",
            width: "100%",
            height: "100%",
            objectFit: "contain",
          }}
        />
      )}
    </span>
  );
}

/** 1. Trang chủ - /home.png */
export function HouseCircleCheckIcon({ size = 24, className }: RadialIconProps) {
  return <RadialPngIcon src="/home.png" size={size} className={className} />;
}

/** 2. Thửa đất - /land.png */
export function LandLayerLocationIcon({ size = 24, className }: RadialIconProps) {
  return <RadialPngIcon src="/land.png" size={size} className={className} />;
}

/** 3. Nhật ký - /diary.png */
export function DocumentWriterIcon({ size = 24, className }: RadialIconProps) {
  return <RadialPngIcon src="/diary.png" size={size} className={className} />;
}

/** 4. Thu hoạch - /harvest.png */
export function QrTagIcon({ size = 24, className }: RadialIconProps) {
  return <RadialPngIcon src="/harvest.png" size={size} className={className} />;
}

/** 5. Kiểm nghiệm - /approval.png */
export function AuditIcon({ size = 24, className }: RadialIconProps) {
  return <RadialPngIcon src="/approval.png" size={size} className={className} />;
}

/** 6. Kiến thức - /education.png */
export function BrainQuestionMarkIcon({ size = 24, className }: RadialIconProps) {
  return <RadialPngIcon src="/education.png" size={size} className={className} />;
}
