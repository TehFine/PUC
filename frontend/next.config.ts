import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { NextConfig } from "next";
import { buildContentSecurityPolicy, CSP_SCRIPT_HASHES_ENV } from "./src/lib/csp";
import { A4_PAGINATOR_SCRIPT } from "./src/lib/a4-paginator-script";
import { PERF_BOOTSTRAP_SCRIPT } from "./src/lib/perf-bootstrap";

const isDev = process.env.NODE_ENV === "development";
const enableOnlineTranslate = process.env.NEXT_PUBLIC_ENABLE_ONLINE_TRANSLATE === "true";

/** Mã băm SHA-256 của đúng chuỗi script khởi tạo hiệu năng và script dàn trang A4 (tính lúc nạp cấu hình). */
const perfBootstrapHash = `sha256-${createHash("sha256").update(PERF_BOOTSTRAP_SCRIPT, "utf8").digest("base64")}`;
const a4PaginatorHash = `sha256-${createHash("sha256").update(A4_PAGINATOR_SCRIPT, "utf8").digest("base64")}`;

/**
 * CSP tĩnh cho môi trường phát triển. Ở production, CSP được `src/proxy.ts` gắn cho từng request trang
 * (nonce ngẫu nhiên kết hợp mã băm script khởi tạo, không còn `'unsafe-inline'` trong `script-src`), nên không
 * phát thêm header CSP thứ hai ở đây (trình duyệt sẽ áp giao của hai chính sách và chặn script của Next.js).
 */
const devCsp = buildContentSecurityPolicy({ isDev: true, enableOnlineTranslate });

const commonHeaders = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=(self), payment=()" },
  { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
  { key: "X-Permitted-Cross-Domain-Policies", value: "none" },
  ...(isDev ? [] : [{ key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" }]),
];

const securityHeaders = [
  ...(isDev ? [{ key: "Content-Security-Policy", value: devCsp }] : []),
  { key: "Cross-Origin-Opener-Policy", value: "same-origin-allow-popups" },
  ...commonHeaders,
];

const projectRoot = path.dirname(fileURLToPath(import.meta.url));

const nextConfig: NextConfig = {
  /* config options here */
  output: isDev ? undefined : "standalone",
  outputFileTracingRoot: projectRoot,
  distDir: process.env.NODE_ENV === "development" ? ".next-dev" : ".next",
  devIndicators: false,
  poweredByHeader: false,
  // Không phát hành tệp .map mã nguồn trên bản build production và dọn log console dư thừa.
  productionBrowserSourceMaps: false,
  compiler: {
    removeConsole: isDev ? false : { exclude: ["warn"] },
  },
  env: {
    [CSP_SCRIPT_HASHES_ENV]: [perfBootstrapHash, a4PaginatorHash].join(","),
  },
  experimental: {
    // Kiểm tra kiểu bằng API TypeScript khi môi trường build giới hạn IPC của tiến trình con.
    useTypeScriptCli: false,
    optimizePackageImports: ["lucide-react", "recharts"],
  },
  images: {
    formats: ["image/avif", "image/webp"],
    deviceSizes: [360, 480, 640, 750, 828, 1080, 1200, 1920],
    imageSizes: [16, 32, 48, 64, 96, 128, 256, 384],
    minimumCacheTTL: 86400,
  },
  async headers() {
    const immutableAssetHeaders = [
      ...securityHeaders,
      { key: "Cache-Control", value: "public, max-age=31536000, immutable" },
    ];
    const noStoreHeader = {
      key: "Cache-Control",
      value: "private, no-store, no-cache, max-age=0, must-revalidate",
    };
    const noReferrerHeader = {
      key: "Referrer-Policy",
      value: "no-referrer",
    };
    const noIndexHeader = {
      key: "X-Robots-Tag",
      value: "noindex, nofollow, noarchive",
    };
    const privatePageHeaders = [noStoreHeader, noReferrerHeader, noIndexHeader];
    // Các đường dẫn /api/* được proxy sang backend (đã có helmet và X-Robots-Tag), nên chỉ áp cho trang giao diện.
    return [
      { source: "/((?!api/).*)", headers: securityHeaders },
      { source: "/admin", headers: privatePageHeaders },
      { source: "/admin/:path*", headers: privatePageHeaders },
      { source: "/portal", headers: privatePageHeaders },
      { source: "/portal/:path*", headers: privatePageHeaders },
      { source: "/trace", headers: [noStoreHeader, noReferrerHeader] },
      { source: "/trace/:path+", headers: privatePageHeaders },
      { source: "/t/:path*", headers: privatePageHeaders },
      // Trang đăng nhập, đăng ký và khôi phục mật khẩu không được lưu bộ đệm trình duyệt/CDN và không cho máy tìm kiếm lập chỉ mục.
      { source: "/login", headers: privatePageHeaders },
      { source: "/login/:path*", headers: privatePageHeaders },
      { source: "/register", headers: privatePageHeaders },
      { source: "/register/:path*", headers: privatePageHeaders },
      { source: "/forgot-password", headers: privatePageHeaders },
      { source: "/forgot-password/:path*", headers: privatePageHeaders },
      {
        source: "/sw.js",
        headers: [
          ...commonHeaders,
          {
            key: "Content-Security-Policy",
            value:
              "default-src 'self'; script-src 'self'; connect-src 'self' https://mt0.google.com https://mt1.google.com https://mt2.google.com https://mt3.google.com https://server.arcgisonline.com https://services.arcgisonline.com; worker-src 'self'",
          },
          { key: "Cache-Control", value: "public, max-age=0, must-revalidate" },
          { key: "Service-Worker-Allowed", value: "/" },
        ],
      },
      {
        source: "/manifest.webmanifest",
        headers: [
          ...commonHeaders,
          { key: "Cache-Control", value: "public, max-age=86400, stale-while-revalidate=86400" },
        ],
      },
      {
        source: "/:folder(404|diseases|pesticides|fertilizers|fill_icon|notifications_icon|varieties|training|stages|fonts|icons|activities)/:path*",
        headers: immutableAssetHeaders,
      },
      {
        source: "/landing/:path*",
        headers: [
          ...immutableAssetHeaders.filter((h) => h.key !== "Cross-Origin-Resource-Policy"),
          { key: "Cross-Origin-Resource-Policy", value: "cross-origin" },
        ],
      },
      {
        source: "/logo/:path*",
        headers: [
          ...securityHeaders.filter((h) => h.key !== "Cross-Origin-Resource-Policy"),
          { key: "Cross-Origin-Resource-Policy", value: "cross-origin" },
          { key: "Cache-Control", value: "public, max-age=604800, stale-while-revalidate=86400" },
        ],
      },
      {
        source: "/:asset([^/]+\\.(?:png|svg|webp|ico))",
        headers: [
          ...securityHeaders,
          { key: "Cache-Control", value: "public, max-age=604800, stale-while-revalidate=86400" },
        ],
      },
      {
        source: "/:brand(favicon\\.ico|icon\\.png|icon-48\\.png|icon-192\\.png|apple-touch-icon\\.png|newlogo\\.png)",
        headers: [
          ...securityHeaders.filter((h) => h.key !== "Cross-Origin-Resource-Policy"),
          { key: "Cross-Origin-Resource-Policy", value: "cross-origin" },
          { key: "Cache-Control", value: "public, max-age=604800, stale-while-revalidate=86400" },
        ],
      },
    ];
  },
  async redirects() {
    return [{ source: "/landing", destination: "/", permanent: true }];
  },
  async rewrites() {
    const rawApiUrl =
      process.env.API_URL || process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000";
    const normalizedApiUrl = rawApiUrl.trim().replace(/\/+$/, "").replace(/\/api$/i, "");
    return [
      { source: "/api/:path*", destination: `${normalizedApiUrl}/api/:path*` },
      {
        source: "/:brand(favicon\\.ico|icon\\.png|icon-48\\.png|icon-192\\.png|apple-touch-icon\\.png|newlogo\\.png)",
        destination: "/logo/:brand",
      },
    ];
  },
};

export default nextConfig;
