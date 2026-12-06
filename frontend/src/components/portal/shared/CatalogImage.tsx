"use client";

import type { ImgHTMLAttributes } from "react";
import { resolveCatalogWebpSrc } from "@/lib/network";

export function CatalogImage({
  src,
  alt = "",
  loading = "lazy",
  decoding = "async",
  ...rest
}: Omit<ImgHTMLAttributes<HTMLImageElement>, "src"> & { src: string }) {
  const webpSrc = resolveCatalogWebpSrc(src);
  return (
    <picture style={{ display: "contents" }}>
      {webpSrc ? <source type="image/webp" srcSet={webpSrc} /> : null}
      <img src={src} alt={alt} loading={loading} decoding={decoding} {...rest} />
    </picture>
  );
}

