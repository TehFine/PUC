import { isSafeMediaUrl } from "@/utils/url-safety";
import { ensureA4DocumentPaginated } from "./report-pdf-paginator";
import type { PreparedPhoto, ReportEvidencePhotoItem } from "./report-pdf.types";

const MAX_PHOTO_DIMENSION = 920;
const PHOTO_JPEG_QUALITY = 0.82;
const PHOTO_FETCH_CONCURRENCY = 4;

export function sanitizeTracePath(rawPath: string | null | undefined): string {
  const clean = typeof rawPath === "string" ? rawPath.trim() : "";
  return /^\/(?:t|trace)\/[A-Za-z0-9._%-]{1,120}$/.test(clean) ? clean : "/trace";
}

export function escapeHtml(text: unknown): string {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function formatIsoToVn(iso: string): string {
  if (!iso) return "";
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso;
}

export function truncateText(raw: string, maxLen: number): string {
  const clean = (raw || "").trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 3).trimEnd()}...`;
}

export function normalizeReportAdminText(raw: string): string {
  if (!raw || !raw.trim()) return raw;
  let res = raw
    .replace(/HỢP TÁC XÃ/g, "__PUC_HTX_UPPER__")
    .replace(/Hợp Tác Xã/g, "__PUC_HTX_TITLE2__")
    .replace(/Hợp tác xã/g, "__PUC_HTX_TITLE__")
    .replace(/hợp tác xã/g, "__PUC_HTX_LOWER__");

  res = res
    .replace(/(XÃ\s+EA\s+KH(?:Ă|A)L)\s*(?:[-–,])\s*(?:HUYỆN\s+EA\s+H'?LEO|HUYỆN\s+KR(?:Ô|O)NG\s+B(?:Ú|U)K|XÃ\s+KR(?:Ô|O)NG\s+B(?:Ú|U)K)/g, "$1")
    .replace(/((?:Xã|xã)\s+Ea\s+Kh(?:ă|a)l)\s*(?:[-–,])\s*(?:Huyện\s+Ea\s+H'?Leo|huyện\s+Ea\s+H'?Leo|Huyện\s+Kr(?:ô|o)ng\s+B(?:ú|u)k|huyện\s+Kr(?:ô|o)ng\s+B(?:ú|u)k|Xã\s+Kr(?:ô|o)ng\s+B(?:ú|u)k|xã\s+Kr(?:ô|o)ng\s+B(?:ú|u)k)/g, "$1")
    .replace(/XÃ\s+CƯ\s+NÉ\s*(?:[-–,]|VÀ)\s*(?:HUYỆN\s+)?KR(?:Ô|O)NG\s+B(?:Ú|U)K/g, "XÃ KRÔNG BÚK")
    .replace(/Xã\s+Cư\s+Né\s*(?:[-–,]|và)\s*(?:Huyện\s+|huyện\s+)?Kr(?:ô|o)ng\s+B(?:ú|u)k/g, "Xã Krông Búk")
    .replace(/xã\s+Cư\s+Né\s*(?:[-–,]|và)\s*(?:huyện\s+|Huyện\s+)?Kr(?:ô|o)ng\s+B(?:ú|u)k/g, "xã Krông Búk")
    .replace(/XÃ\s+CƯ\s+NÉ/g, "XÃ KRÔNG BÚK")
    .replace(/Xã\s+Cư\s+Né/g, "Xã Krông Búk")
    .replace(/xã\s+Cư\s+Né/g, "xã Krông Búk")
    .replace(/HUYỆN\s+KR(?:Ô|O)NG\s+B(?:Ú|U)K/g, "XÃ KRÔNG BÚK")
    .replace(/Huyện\s+Kr(?:ô|o)ng\s+B(?:ú|u)k/g, "Xã Krông Búk")
    .replace(/huyện\s+Kr(?:ô|o)ng\s+B(?:ú|u)k/g, "xã Krông Búk")
    .replace(/(Xã\s+Krông\s+Búk)(?:\s*[-–,]\s*Xã\s+Krông\s+Búk)+/gi, "$1");

  return res
    .replace(/__PUC_HTX_UPPER__/g, "HỢP TÁC XÃ")
    .replace(/__PUC_HTX_TITLE2__/g, "Hợp Tác Xã")
    .replace(/__PUC_HTX_TITLE__/g, "Hợp tác xã")
    .replace(/__PUC_HTX_LOWER__/g, "hợp tác xã");
}

export function splitCoopDisplayLines(coopText: string): { line1: string; line2: string | null } {
  const trimmed = (coopText || "").trim();
  const m = /^(Hợp\s+tác\s+xã|HTX)\s+(.+)$/i.exec(trimmed);
  if (m?.[1] && m[2]) {
    return { line1: m[1].trim(), line2: m[2].trim() };
  }
  return { line1: trimmed, line2: null };
}

export function collectSelfHostedFontCss(): string {
  if (typeof document === "undefined" || typeof window === "undefined") return "";
  const origin = window.location.origin;
  const rulesOut: string[] = [];
  for (const sheet of Array.from(document.styleSheets)) {
    let cssRules: CSSRuleList;
    try {
      cssRules = sheet.cssRules;
    } catch {
      continue;
    }
    for (const rule of Array.from(cssRules)) {
      if (!(rule instanceof CSSFontFaceRule)) continue;
      let text = rule.cssText.replace(
        /font-family:\s*['"]?[^;'"]+['"]?/i,
        'font-family: "Bai Jamjuree"',
      );
      text = text.replace(/url\(\s*(['"]?)(\/[^)'"]+)\1\s*\)/g, `url("${origin}$2")`);
      rulesOut.push(text);
    }
  }
  return rulesOut.join("\n");
}

/**
 * Mở trước cửa sổ in đồng bộ ngay trong sự kiện bấm của người dùng (tránh bị Safari/Mobile chặn popup)
 * và hiển thị trạng thái chuẩn bị dữ liệu gọn gàng theo đúng phông Bai Jamjuree.
 */
export function openPrintProgressWindow(docTitle: string): Window | null {
  if (typeof window === "undefined") return null;
  const win = window.open("", "_blank", "width=1080,height=820");
  if (!win) return null;
  try {
    const fontCss = collectSelfHostedFontCss();
    win.document.open();
    win.document.write(`<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(docTitle)}</title>
  <style>
    ${fontCss}
    body {
      margin: 0;
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      background: #f7f7f5;
      color: #14372f;
      font-family: "Bai Jamjuree", Arial, Helvetica, sans-serif;
      padding: 24px;
    }
    .prep-box {
      max-width: 440px;
      width: 100%;
      background: #ffffff;
      border: 1px solid #d4d4d2;
      border-radius: 8px;
      padding: 24px;
      text-align: center;
      box-shadow: 0 8px 24px rgba(20, 55, 47, 0.08);
    }
    .prep-spinner {
      width: 28px;
      height: 28px;
      margin: 0 auto 12px;
      display: block;
      color: #14372f;
    }
    .prep-spoke {
      fill: currentColor;
      animation: prep-ios-fade 0.8s linear infinite both;
    }
    .prep-spoke:nth-child(1) { animation-delay: -0.8s; }
    .prep-spoke:nth-child(2) { animation-delay: -0.7s; }
    .prep-spoke:nth-child(3) { animation-delay: -0.6s; }
    .prep-spoke:nth-child(4) { animation-delay: -0.5s; }
    .prep-spoke:nth-child(5) { animation-delay: -0.4s; }
    .prep-spoke:nth-child(6) { animation-delay: -0.3s; }
    .prep-spoke:nth-child(7) { animation-delay: -0.2s; }
    .prep-spoke:nth-child(8) { animation-delay: -0.1s; }
    @keyframes prep-ios-fade {
      0%, 3.5% { opacity: 1; }
      12.5% { opacity: 0.84; }
      25% { opacity: 0.68; }
      37.5% { opacity: 0.53; }
      50% { opacity: 0.4; }
      62.5% { opacity: 0.3; }
      75% { opacity: 0.22; }
      87.5%, 95.5% { opacity: 0.17; }
      100% { opacity: 1; }
    }
    .prep-title {
      font-size: 16px;
      font-weight: 700;
      margin: 0 0 8px;
    }
    .prep-desc {
      font-size: 13.5px;
      color: #5f6d66;
      margin: 0;
      line-height: 1.5;
      font-variant-numeric: tabular-nums;
    }
  </style>
</head>
<body>
  <div class="prep-box">
    <svg class="prep-spinner" viewBox="0 0 100 100" aria-hidden="true">
      <rect class="prep-spoke" x="43.65" y="4" width="12.7" height="30.2" rx="6.35" ry="6.35" opacity="1" />
      <rect class="prep-spoke" x="43.65" y="4" width="12.7" height="30.2" rx="6.35" ry="6.35" transform="rotate(45 50 50)" opacity="0.17" />
      <rect class="prep-spoke" x="43.65" y="4" width="12.7" height="30.2" rx="6.35" ry="6.35" transform="rotate(90 50 50)" opacity="0.22" />
      <rect class="prep-spoke" x="43.65" y="4" width="12.7" height="30.2" rx="6.35" ry="6.35" transform="rotate(135 50 50)" opacity="0.3" />
      <rect class="prep-spoke" x="43.65" y="4" width="12.7" height="30.2" rx="6.35" ry="6.35" transform="rotate(180 50 50)" opacity="0.4" />
      <rect class="prep-spoke" x="43.65" y="4" width="12.7" height="30.2" rx="6.35" ry="6.35" transform="rotate(225 50 50)" opacity="0.53" />
      <rect class="prep-spoke" x="43.65" y="4" width="12.7" height="30.2" rx="6.35" ry="6.35" transform="rotate(270 50 50)" opacity="0.68" />
      <rect class="prep-spoke" x="43.65" y="4" width="12.7" height="30.2" rx="6.35" ry="6.35" transform="rotate(315 50 50)" opacity="0.84" />
    </svg>
    <p class="prep-title">Đang khởi tạo hồ sơ bản in A4</p>
    <p id="prep-status-text" class="prep-desc">Đang tải dữ liệu và đối chiếu minh chứng...</p>
  </div>
</body>
</html>`);
    win.document.close();
  } catch {
    // Ignore cross-window write errors if any
  }
  return win;
}

export function updatePrintWindowStatus(win: Window | null, text: string): void {
  if (!win || win.closed) return;
  try {
    const el = win.document.getElementById("prep-status-text");
    if (el) el.textContent = text;
  } catch {
    // Ignore
  }
}

async function downscaleBlobToJpegDataUrl(blob: Blob): Promise<string | null> {
  if (typeof document === "undefined") return null;
  const objectUrl = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.decoding = "async";
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Image decode error"));
      el.src = objectUrl;
    });
    const srcW = img.naturalWidth || img.width;
    const srcH = img.naturalHeight || img.height;
    if (!srcW || !srcH) return null;

    const scale = Math.min(1, MAX_PHOTO_DIMENSION / Math.max(srcW, srcH));
    const targetW = Math.max(1, Math.round(srcW * scale));
    const targetH = Math.max(1, Math.round(srcH * scale));

    const canvas = document.createElement("canvas");
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;

    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.drawImage(img, 0, 0, targetW, targetH);
    const dataUrl = canvas.toDataURL("image/jpeg", PHOTO_JPEG_QUALITY);
    canvas.width = 0;
    canvas.height = 0;
    return dataUrl;
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function prepareEvidencePhotos(
  photos: ReportEvidencePhotoItem[],
  onProgress?: (done: number, total: number) => void,
): Promise<PreparedPhoto[]> {
  if (!photos || photos.length === 0 || typeof window === "undefined") return [];
  const origin = window.location.origin;
  const results: PreparedPhoto[] = new Array(photos.length);
  let cursor = 0;
  let completed = 0;

  const worker = async () => {
    while (cursor < photos.length) {
      const index = cursor;
      cursor += 1;
      const item = photos[index];
      const safePath = isSafeMediaUrl(item.url) ? item.url.trim() : null;
      if (!safePath || !safePath.startsWith("/")) {
        results[index] = {
          ...item,
          resolvedSrc: "",
          failed: true,
        };
        completed += 1;
        onProgress?.(completed, photos.length);
        continue;
      }
      const fullUrl = `${origin}${safePath}`;
      let resolvedSrc = fullUrl;
      let failed = false;
      try {
        const res = await fetch(fullUrl, { credentials: "same-origin" });
        if (res.ok) {
          const blob = await res.blob();
          const compressed = await downscaleBlobToJpegDataUrl(blob);
          if (compressed) {
            resolvedSrc = compressed;
          }
        } else {
          failed = true;
        }
      } catch {
        failed = true;
      }
      results[index] = {
        ...item,
        resolvedSrc,
        failed,
      };
      completed += 1;
      onProgress?.(completed, photos.length);
    }
  };

  const workers = Array.from(
    { length: Math.min(PHOTO_FETCH_CONCURRENCY, photos.length) },
    () => worker(),
  );
  await Promise.all(workers);
  return results;
}

export async function buildQrDataUrl(targetUrl: string): Promise<string | null> {
  try {
    const qrMod = await import("qrcode");
    const QRCode = qrMod.default ?? qrMod;
    return await QRCode.toDataURL(targetUrl, {
      margin: 1,
      width: 240,
      errorCorrectionLevel: "M",
      color: { dark: "#14372f", light: "#ffffff" },
    });
  } catch {
    return null;
  }
}

export function formatCompactTraceLabel(path: string): string {
  const m = /^\/t\/([A-Za-z0-9._%-]+)$/.exec(path);
  if (m && m[1].length > 14) {
    const tok = m[1];
    return `/t/${tok.slice(0, 6)}...${tok.slice(-4)}`;
  }
  return path;
}

export function renderCellHtml(cell: string, origin: string): string {
  const trimmed = (cell || "").trim();
  if (!trimmed) return "-";
  if (/^\/(t|trace)\/[A-Za-z0-9._%-]+$/.test(trimmed)) {
    const fullHref = `${origin}${trimmed}`;
    const visibleLabel = formatCompactTraceLabel(trimmed);
    return `<a href="${escapeHtml(fullHref)}" target="_blank" rel="noopener noreferrer" class="trace-link" title="${escapeHtml(trimmed)}">${escapeHtml(visibleLabel)}</a>`;
  }
  return escapeHtml(trimmed);
}

export async function waitForDocumentAssetsReady(doc: Document): Promise<void> {
  const win = doc.defaultView as (Window & { __pucPaginateReady?: Promise<void> }) | null;
  if (win?.__pucPaginateReady) {
    try {
      await Promise.race([
        win.__pucPaginateReady,
        new Promise((resolve) => setTimeout(resolve, 5000)),
      ]);
      return;
    } catch {
      // Fall through to standard font/image wait
    }
  }
  try {
    if (doc.fonts?.ready) {
      await Promise.race([
        doc.fonts.ready,
        new Promise((resolve) => setTimeout(resolve, 1500)),
      ]);
    }
  } catch {
    // Ignore
  }
  const images = Array.from(doc.images || []);
  if (images.length > 0) {
    await Promise.race([
      Promise.all(
        images.map((img) => {
          if (img.complete && img.naturalWidth > 0) return Promise.resolve();
          if (typeof img.decode === "function") {
            return img.decode().catch(() => undefined);
          }
          return new Promise<void>((resolve) => {
            img.addEventListener("load", () => resolve(), { once: true });
            img.addEventListener("error", () => resolve(), { once: true });
          });
        }),
      ),
      new Promise((resolve) => setTimeout(resolve, 4000)),
    ]);
  }
  await new Promise((resolve) => setTimeout(resolve, 120));
}

/** Dự phòng in qua iframe ẩn khi trình duyệt di động hoặc WebView chặn mở cửa sổ mới. */
export function printHtmlViaHiddenIframe(html: string): void {
  const iframe = document.createElement("iframe");
  iframe.style.position = "fixed";
  iframe.style.right = "0";
  iframe.style.bottom = "0";
  iframe.style.width = "0";
  iframe.style.height = "0";
  iframe.style.border = "0";
  iframe.setAttribute("aria-hidden", "true");
  document.body.appendChild(iframe);

  const cleanup = () => {
    setTimeout(() => {
      iframe.remove();
    }, 60_000);
  };

  iframe.onload = () => {
    const targetDoc = iframe.contentDocument ?? iframe.contentWindow?.document;
    const runPrint = async () => {
      if (targetDoc) {
        ensureA4DocumentPaginated(targetDoc);
        await waitForDocumentAssetsReady(targetDoc);
      }
      try {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
      } finally {
        cleanup();
      }
    };
    void runPrint();
  };

  const doc = iframe.contentDocument ?? iframe.contentWindow?.document;
  if (doc) {
    doc.open();
    doc.write(html);
    doc.close();
  } else {
    iframe.remove();
  }
}
