import { NextResponse, type NextRequest } from "next/server";
import { buildContentSecurityPolicy } from "./lib/csp";
import { hasPlausibleSessionCookies } from "./lib/route-validation";

const NO_STORE_CACHE_CONTROL = "private, no-store, no-cache, max-age=0, must-revalidate";
const NO_INDEX_ROBOTS_TAG = "noindex, nofollow, noarchive";

/**
 * Cấp nonce CSP ngẫu nhiên cho mỗi request trang ở production để bỏ hẳn `'unsafe-inline'` khỏi `script-src`,
 * đồng thời ẩn mù hoàn toàn phân vùng `/admin` (trả trang 404 chuẩn, không phát gói mã JS quản trị) đối với
 * mọi truy vấn không mang cookie phiên hợp lệ.
 */
export function proxy(request: NextRequest) {
  const hostHeader = request.headers.get("host") ?? "";
  if (hostHeader && (hostHeader.includes("\0") || /[^\x20-\x7e]/.test(hostHeader))) {
    return new NextResponse("Yêu cầu không hợp lệ.", { status: 400 });
  }
  const contentEncoding = (request.headers.get("content-encoding") ?? "").trim().toLowerCase();
  if (contentEncoding !== "" && contentEncoding !== "identity") {
    return new NextResponse("Không hỗ trợ nén thân yêu cầu HTTP.", { status: 415 });
  }

  const pathname = request.nextUrl.pathname;
  const isCloakedAdminPath =
    (pathname === "/admin" || pathname.startsWith("/admin/")) &&
    !hasPlausibleSessionCookies(request.cookies);

  if (process.env.NODE_ENV === "development") {
    const devHeaders = new Headers(request.headers);
    devHeaders.delete("x-nonce");
    if (isCloakedAdminPath) {
      const hiddenUrl = request.nextUrl.clone();
      hiddenUrl.pathname = "/__404__";
      hiddenUrl.search = "";
      const res = NextResponse.rewrite(hiddenUrl, { status: 404, request: { headers: devHeaders } });
      res.headers.set("Cache-Control", NO_STORE_CACHE_CONTROL);
      res.headers.set("X-Robots-Tag", NO_INDEX_ROBOTS_TAG);
      return res;
    }
    return NextResponse.next({ request: { headers: devHeaders } });
  }

  const nonce = btoa(crypto.randomUUID());
  const scriptHashes = (process.env.PUC_CSP_SCRIPT_HASHES ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  const csp = buildContentSecurityPolicy({
    isDev: false,
    enableOnlineTranslate: process.env.NEXT_PUBLIC_ENABLE_ONLINE_TRANSLATE === "true",
    scriptHashes,
    nonce,
  });

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);

  if (isCloakedAdminPath) {
    const hiddenUrl = request.nextUrl.clone();
    hiddenUrl.pathname = "/__404__";
    hiddenUrl.search = "";
    const res = NextResponse.rewrite(hiddenUrl, { status: 404, request: { headers: requestHeaders } });
    res.headers.set("Content-Security-Policy", csp);
    res.headers.set("Cache-Control", NO_STORE_CACHE_CONTROL);
    res.headers.set("X-Robots-Tag", NO_INDEX_ROBOTS_TAG);
    return res;
  }

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("Content-Security-Policy", csp);
  return response;
}

export const config = {
  matcher: [
    /*
     * Áp cho mọi trang giao diện (kể cả đường dẫn động /trace/*, /t/* chứa dấu chấm hoặc trang 404), chỉ bỏ qua:
     * - /api/* (proxy sang backend, đã có helmet)
     * - tệp tĩnh đã băm của Next.js, ảnh tối ưu, Service Worker, manifest và đúng các thư mục/tệp tĩnh thực sự trong public/
     */
    "/((?!api/|_next/static/|_next/image/|favicon\\.ico$|sw\\.js$|manifest\\.webmanifest$|robots\\.txt$|sitemap\\.xml$|(?:icon-48|icon-192|apple-touch-icon|newlogo)\\.(?:png|svg|webp|ico)$|(?:404|activities|diseases|pesticides|fertilizers|fill_icon|varieties|training|landing|logo|notifications_icon|stages|fonts|icons)/.+\\.(?:png|svg|webp|ico|jpg|jpeg|avif|woff2?)$).*)",
  ],
};
