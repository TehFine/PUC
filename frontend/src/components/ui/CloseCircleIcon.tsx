import React from 'react';
import { resolveInlineIconSrc } from '@/lib/inline-icons.generated';

export interface CloseCircleIconProps extends Omit<React.ImgHTMLAttributes<HTMLImageElement>, 'width' | 'height'> {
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
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={resolveInlineIconSrc("/close.png")}
      alt=""
      width={size}
      height={size}
      decoding="async"
      className={className}
      style={{
        width: size,
        height: size,
        objectFit: 'contain',
        display: 'block',
        flexShrink: 0,
        ...style,
      }}
      aria-hidden="true"
      {...props}
    />
  );
}
export default CloseCircleIcon;

