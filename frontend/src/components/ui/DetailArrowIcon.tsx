import React from "react";
import { buildInlineSvgStyle } from "@/lib/inline-icon-style";
import { getInlineIconSvg } from "@/lib/inline-icons.generated";

export interface DetailArrowIconProps extends React.HTMLAttributes<HTMLSpanElement> {
  size?: number | string;
  strokeWidth?: number | string;
}

/**
 * Icon mũi tên sang phải dẫn vào chi tiết từng mục (dùng vector `/forward.png`, không khung tròn bao ngoài).
 */
export function DetailArrowIcon({
  size = 20,
  strokeWidth: _strokeWidth,
  className,
  style,
  ...props
}: DetailArrowIconProps) {
  void _strokeWidth;
  const pxSize = typeof size === "number" ? `${size}px` : size;
  const def = getInlineIconSvg("/forward.png");
  return (
    <span
      className={className}
      aria-hidden="true"
      style={{
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        width: pxSize,
        height: pxSize,
        flexShrink: 0,
        color: "var(--detail-arrow-fg, #c5cbc8)",
        ...style,
      }}
      {...props}
    >
      {def ? (
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox={def.v}
          focusable="false"
          aria-hidden="true"
          style={{
            ...buildInlineSvgStyle(def.a),
            width: "76%",
            height: "76%",
          }}
        >
          {def.c.map(([tag, attrs], idx) => React.createElement(tag, { key: idx, ...attrs }))}
        </svg>
      ) : (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src="/forward.png"
          alt=""
          loading="lazy"
          decoding="async"
          draggable={false}
          style={{ display: "block", width: "76%", height: "76%", objectFit: "contain" }}
        />
      )}
    </span>
  );
}

export default DetailArrowIcon;

