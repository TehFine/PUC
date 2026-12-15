import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/seo";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: [
          "/",
          "/gioi-thieu",
          "/trace",
          "/favicon.ico",
          "/apple-touch-icon.png",
          "/logo/",
          "/manifest.webmanifest",
          "/landing/",
        ],
      },
    ],
    sitemap: `${SITE_URL}/sitemap.xml`,
    host: SITE_URL,
  };
}

