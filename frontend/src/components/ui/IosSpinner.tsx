import type { CSSProperties, ReactNode } from "react";
import "./skeleton.css";

/**
 * 8 thanh capsule bố trí cố định mỗi góc 45° theo chuẩn UIActivityIndicatorView trên iOS.
 * Các thanh đứng yên tại vị trí gốc, lần lượt sáng theo chiều kim đồng hồ và nhạt dần ở các thanh phía sau.
 */
const IOS_SPOKES: ReadonlyArray<{ angle: number; fallbackOpacity: number }> = [
  { angle: 0, fallbackOpacity: 1 },
  { angle: 45, fallbackOpacity: 0.17 },
  { angle: 90, fallbackOpacity: 0.22 },
  { angle: 135, fallbackOpacity: 0.3 },
  { angle: 180, fallbackOpacity: 0.4 },
  { angle: 225, fallbackOpacity: 0.53 },
  { angle: 270, fallbackOpacity: 0.68 },
  { angle: 315, fallbackOpacity: 0.84 },
];

export interface IosSpinnerProps {
  size?: number | string;
  color?: string;
  className?: string;
  style?: CSSProperties;
}

export function IosSpinner({
  size,
  color,
  className = "",
  style,
}: IosSpinnerProps) {
  const resolvedSize =
    size === undefined ? undefined : typeof size === "number" ? `${size}px` : size;
  const mergedStyle: CSSProperties | undefined =
    resolvedSize !== undefined || color || style
      ? ({
          ...(resolvedSize !== undefined ? { "--ios-spinner-size": resolvedSize } : undefined),
          ...(color ? { color } : undefined),
          ...style,
        } as CSSProperties)
      : undefined;

  return (
    <svg
      viewBox="0 0 100 100"
      className={`ios-spinner ${className}`.trim()}
      style={mergedStyle}
      aria-hidden="true"
      focusable="false"
    >
      {IOS_SPOKES.map(({ angle, fallbackOpacity }, idx) => (
        <rect
          key={angle}
          className={`ios-spinner-spoke ios-spinner-spoke-${idx}`}
          x="43.65"
          y="4"
          width="12.7"
          height="30.2"
          rx="6.35"
          ry="6.35"
          opacity={fallbackOpacity}
          transform={angle === 0 ? undefined : `rotate(${angle} 50 50)`}
        />
      ))}
    </svg>
  );
}

export function IosLoadingRow({
  label = "Đang tải dữ liệu…",
  size = 20,
  vertical = false,
  className = "",
  style,
}: {
  label?: ReactNode;
  size?: number;
  vertical?: boolean;
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <div
      className={`ios-loading-row${vertical ? " is-vertical" : ""} ${className}`.trim()}
      style={style}
      role="status"
      aria-busy="true"
      aria-live="polite"
    >
      <IosSpinner size={size} />
      <span className="ios-loading-label">{label}</span>
    </div>
  );
}

