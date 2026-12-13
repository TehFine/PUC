import React from "react";
import { buildInlineSvgStyle } from "@/lib/inline-icon-style";
import { getInlineIconSvg } from "@/lib/inline-icons.generated";

export interface CloseCircleIconProps
  extends Omit<React.SVGAttributes<SVGSVGElement>, "width" | "height"> {
  size?: number | string;
  strokeWidth?: number | string;
}

export function CloseCircleIcon({
  size = 34,
  strokeWidth,
  className,
  style,
  ...props
}: CloseCircleIconProps) {
  void strokeWidth;
  const def = getInlineIconSvg("/close.png");
  const viewBox = def?.v ?? "0 0 128 128";
  const [, , rawW = 128, rawH = 128] = viewBox.split(/\s+/).map(Number);
  const cx = rawW / 2;
  const cy = rawH / 2;
  const numericSize =
    typeof size === "number" ? size : Number.parseFloat(String(size)) || 34;
  const pxInViewBox = Math.min(rawW, rawH) / Math.max(12, numericSize);
  const r = Math.max(1, Math.min(cx, cy) - pxInViewBox * 0.75);
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox={viewBox}
      width={size}
      height={size}
      focusable="false"
      className={className}
      style={{
        ...buildInlineSvgStyle(def?.a),
        width: size,
        height: size,
        ...style,
      }}
      aria-hidden="true"
      {...props}
    >
      <circle
        cx={cx}
        cy={cy}
        r={r}
        vectorEffect="non-scaling-stroke"
        style={{
          fill: "var(--close-circle-bg, rgba(18, 18, 18, 0.03))",
          stroke: "var(--close-circle-border, rgba(18, 18, 18, 0.14))",
          strokeWidth: "1px",
        }}
      />
      <g
        style={{ stroke: "none" }}
        transform={`translate(${cx} ${cy}) scale(0.615) translate(${-cx} ${-cy})`}
      >
        {def?.c.map(([tag, attrs], idx) => React.createElement(tag, { key: idx, ...attrs }))}
      </g>
    </svg>
  );
}

export default CloseCircleIcon;
