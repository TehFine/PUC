import React from "react";
import { getInlineIconSvg } from "@/lib/inline-icons.generated";

export interface CloseCircleIconProps
  extends Omit<React.SVGAttributes<SVGSVGElement>, "width" | "height"> {
  size?: number | string;
  strokeWidth?: number | string;
}

export function CloseCircleIcon({
  size = 28,
  strokeWidth,
  className,
  style,
  ...props
}: CloseCircleIconProps) {
  void strokeWidth;
  const def = getInlineIconSvg("/close.png");
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox={def?.v ?? "0 0 128 128"}
      width={size}
      height={size}
      focusable="false"
      className={className}
      style={{
        width: size,
        height: size,
        display: "block",
        flexShrink: 0,
        ...style,
      }}
      aria-hidden="true"
      {...def?.a}
      {...props}
    >
      {def?.c.map(([tag, attrs], idx) => React.createElement(tag, { key: idx, ...attrs }))}
    </svg>
  );
}

export default CloseCircleIcon;
