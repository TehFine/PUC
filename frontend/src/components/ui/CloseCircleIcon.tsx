import React from "react";
import { boostedIconSize, buildInlineSvgStyle } from "@/lib/inline-icon-style";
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
  const def = getInlineIconSvg("/close-iphone.png");
  const viewBox = def?.v ?? "0 0 128 128";
  const [, , rawW = 128, rawH = 128] = viewBox.split(/\s+/).map(Number);
  const cx = rawW / 2;
  const cy = rawH / 2;
  const r = Math.max(1, Math.min(cx, cy) - 2);
  // Cỡ 34 là nút đóng đầu popup: theo biến --close-btn-size (38px trên di động, 34px trên máy tính); cỡ khác bù theo công thức icon chung.
  const box =
    size === 34
      ? "var(--close-btn-size, 34px)"
      : typeof size === "number"
        ? boostedIconSize(size)
        : size;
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
        width: box,
        height: box,
        ...style,
      }}
      aria-hidden="true"
      {...props}
    >
      <circle
        cx={cx}
        cy={cy}
        r={r}
        style={{
          fill: "var(--close-circle-bg, rgba(18, 18, 18, 0.06))",
          stroke: "none",
        }}
      />
      <g
        style={{ stroke: "none" }}
        transform={`translate(${cx} ${cy}) scale(0.52) translate(${-cx} ${-cy})`}
      >
        {def?.c.map(([tag, attrs], idx) => React.createElement(tag, { key: idx, ...attrs }))}
      </g>
    </svg>
  );
}

export default CloseCircleIcon;
