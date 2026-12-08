import { isLowEndDevice } from "@/lib/network";
import { sanitizeDownloadFilename, triggerBlobDownload } from "@/utils/download";
import { setDossierPrintMode } from "./PaginatedA4Dossier";

const A4_WIDTH_PX = 820;
const A4_HEIGHT_PX = 1160;
const PDF_A4_WIDTH_PT = "595.28";
const PDF_A4_HEIGHT_PT = "841.89";

interface RenderedPdfPage {
  jpegBytes: Uint8Array;
  width: number;
  height: number;
}

export type TracePdfExportResult =
  | { status: "downloaded" }
  | { status: "shared" }
  | { status: "needs_user_tap"; blob: Blob; fileName: string }
  | { status: "failed" };

const assetDataUriCache = new Map<string, string>();
let cachedFontCssPromise: Promise<string> | null = null;

function rememberAssetDataUri(key: string, dataUri: string): void {
  if (assetDataUriCache.has(key)) {
    assetDataUriCache.delete(key);
  } else if (assetDataUriCache.size >= 160) {
    const oldest = assetDataUriCache.keys().next().value;
    if (oldest !== undefined) assetDataUriCache.delete(oldest);
  }
  assetDataUriCache.set(key, dataUri);
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") resolve(reader.result);
      else reject(new Error("Invalid FileReader result"));
    };
    reader.onerror = () => reject(reader.error ?? new Error("FileReader error"));
    reader.readAsDataURL(blob);
  });
}

function isIosOrIpadOs(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  return (
    /iPad|iPhone|iPod/i.test(ua) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)
  );
}

function isWebKitEngine(): boolean {
  if (typeof navigator === "undefined") return false;
  if (isIosOrIpadOs()) return true;
  const ua = navigator.userAgent || "";
  return /AppleWebKit/i.test(ua) && !/Chrome|Chromium|CriOS|Edg|OPR|Firefox|FxiOS/i.test(ua);
}

function isInAppQrWebView(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  return /\b(Zalo|MicroMessenger|WeChat|FBAN|FBAV|Instagram|Line\/)\b/i.test(ua);
}

function isStandaloneDisplayMode(): boolean {
  if (typeof window === "undefined") return false;
  const mediaStandalone = window.matchMedia?.("(display-mode: standalone)")?.matches ?? false;
  const navStandalone = Boolean((navigator as Navigator & { standalone?: boolean }).standalone);
  return mediaStandalone || navStandalone;
}

function hasActiveUserGesture(): boolean {
  if (typeof navigator === "undefined") return true;
  const uaState = (navigator as Navigator & { userActivation?: { isActive: boolean } })
    .userActivation;
  return uaState ? Boolean(uaState.isActive) : true;
}

function canWebShareFile(file: File): boolean {
  if (typeof navigator === "undefined" || typeof navigator.share !== "function") {
    return false;
  }
  if (typeof navigator.canShare === "function") {
    try {
      return navigator.canShare({ files: [file] });
    } catch {
      return false;
    }
  }
  return false;
}

/**
 * Dự phòng ngoại tuyến ngoài vườn: nếu phần tử `<img>` trên trang đã tải xong trong bộ nhớ trình duyệt
 * nhưng mạng bị rớt lúc bấm Xuất PDF, trích xuất trực tiếp dữ liệu ảnh từ phần tử DOM sống.
 */
function captureLoadedImgAsDataUri(origImg: HTMLImageElement | undefined): string | null {
  if (!origImg || !origImg.complete || origImg.naturalWidth <= 0 || origImg.naturalHeight <= 0) {
    return null;
  }
  const canvas = document.createElement("canvas");
  canvas.width = Math.min(origImg.naturalWidth, 1600);
  canvas.height = Math.min(
    origImg.naturalHeight,
    Math.max(1, Math.round((origImg.naturalHeight * canvas.width) / origImg.naturalWidth)),
  );
  try {
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(origImg, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/png");
  } catch {
    return null;
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

async function fetchAsDataUri(rawUrl: string, timeoutMs = 4500): Promise<string | null> {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("data:")) return trimmed;

  const cached = assetDataUriCache.get(trimmed);
  if (cached) return cached;

  let resolvedUrl: URL;
  try {
    resolvedUrl = new URL(trimmed, window.location.origin);
  } catch {
    return null;
  }

  const isSameOrigin = resolvedUrl.origin === window.location.origin;
  const supportsTimeoutSignal =
    typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function";
  const fallbackController = supportsTimeoutSignal ? null : new AbortController();
  const timer = fallbackController
    ? window.setTimeout(() => fallbackController.abort(), timeoutMs)
    : undefined;
  const signal = supportsTimeoutSignal
    ? AbortSignal.timeout(timeoutMs)
    : fallbackController!.signal;

  try {
    const res = await fetch(resolvedUrl.href, {
      mode: isSameOrigin ? "same-origin" : "cors",
      credentials: isSameOrigin ? "include" : "omit",
      cache: "default",
      signal,
    });
    if (!res.ok) return null;
    const blob = await res.blob();
    if (blob.size <= 0) return null;
    const dataUrl = await blobToDataUrl(blob);
    rememberAssetDataUri(trimmed, dataUrl);
    return dataUrl;
  } catch {
    return null;
  } finally {
    if (timer !== undefined) window.clearTimeout(timer);
  }
}

async function collectEmbeddedFontCss(): Promise<string> {
  if (typeof document === "undefined" || typeof window === "undefined") return "";
  if (cachedFontCssPromise) return cachedFontCssPromise;

  const pending = (async () => {
    const outRules: string[] = [];
    const fontUrlRe = /url\(\s*(['"]?)([^)'"]+)\1\s*\)/g;

    for (const sheet of Array.from(document.styleSheets)) {
      let rules: CSSRuleList;
      try {
        rules = sheet.cssRules;
      } catch {
        continue;
      }
      for (const rule of Array.from(rules)) {
        if (!(rule instanceof CSSFontFaceRule)) continue;
        let cssText = rule.cssText;
        const matches = Array.from(cssText.matchAll(fontUrlRe));
        if (matches.length === 0) continue;

        let hasEmbeddedSource = false;
        for (const m of matches) {
          const fullToken = m[0];
          const rawUrl = m[2]?.trim() ?? "";
          if (!rawUrl) continue;
          if (rawUrl.startsWith("data:")) {
            hasEmbeddedSource = true;
            continue;
          }
          const dataUri = await fetchAsDataUri(rawUrl, 4000);
          if (dataUri) {
            cssText = cssText.replace(fullToken, () => `url("${dataUri}")`);
            hasEmbeddedSource = true;
          }
        }

        if (!hasEmbeddedSource) continue;

        // Loại bỏ mọi nguồn url(...) phụ chưa nhúng được để không còn bất kỳ URL ngoài nào làm bẩn Canvas trên Safari
        cssText = cssText
          .replace(/,\s*url\(\s*['"]?(?!data:)[^)'"]+['"]?\s*\)\s*(?:format\([^)]*\))?/gi, "")
          .replace(/url\(\s*['"]?(?!data:)[^)'"]+['"]?\s*\)\s*(?:format\([^)]*\))?\s*,?/gi, "");

        if (!/url\(\s*['"]?(?!data:)/i.test(cssText)) {
          outRules.push(cssText);
        }
      }
    }

    return outRules.join("\n");
  })();

  cachedFontCssPromise = pending;
  const built = await pending;
  if (!built) {
    cachedFontCssPromise = null;
  }
  return built;
}

function collectSafeDocumentCss(): string {
  if (typeof document === "undefined") return "";
  const chunks: string[] = [];

  const bodyStyles = getComputedStyle(document.body);
  const rootStyles = getComputedStyle(document.documentElement);
  const baiVar =
    bodyStyles.getPropertyValue("--font-bai-jamjuree").trim() ||
    rootStyles.getPropertyValue("--font-bai-jamjuree").trim();
  if (baiVar) {
    chunks.push(`:root, body, .tr-root { --font-bai-jamjuree: ${baiVar}; }`);
  }

  for (const sheet of Array.from(document.styleSheets)) {
    let rules: CSSRuleList;
    try {
      rules = sheet.cssRules;
    } catch {
      continue;
    }
    for (const rule of Array.from(rules)) {
      if (rule instanceof CSSImportRule || rule instanceof CSSFontFaceRule) continue;
      if (typeof CSSKeyframesRule !== "undefined" && rule instanceof CSSKeyframesRule) continue;
      if (typeof CSSMediaRule !== "undefined" && rule instanceof CSSMediaRule) {
        if (/\bprint\b/i.test(rule.conditionText || rule.media?.mediaText || "")) {
          continue;
        }
      }
      const text = rule.cssText;
      if (/url\s*\(\s*["']?(?!data:)/i.test(text)) {
        chunks.push(text.replace(/url\s*\(\s*["']?(?!data:)[^)"']+["']?\s*\)/gi, "none"));
      } else {
        chunks.push(text);
      }
    }
  }

  for (const styleTag of Array.from(document.querySelectorAll("style"))) {
    const raw = styleTag.textContent ?? "";
    if (!raw.trim()) continue;
    chunks.push(raw.replace(/url\s*\(\s*["']?(?!data:)[^)"']+["']?\s*\)/gi, "none"));
  }

  return chunks.join("\n");
}

async function inlineStyleUrlsOnElement(el: HTMLElement): Promise<void> {
  const rawStyle = el.getAttribute("style");
  if (!rawStyle || !/url\s*\(/i.test(rawStyle)) return;
  const matches = Array.from(rawStyle.matchAll(/url\(\s*(['"]?)([^)'"]+)\1\s*\)/gi));
  if (matches.length === 0) return;

  let nextStyle = rawStyle;
  for (const m of matches) {
    const fullMatch = m[0];
    const urlCandidate = m[2]?.trim() ?? "";
    if (!urlCandidate || urlCandidate.startsWith("data:")) continue;
    const dataUri = await fetchAsDataUri(urlCandidate);
    nextStyle = nextStyle.replace(fullMatch, () => (dataUri ? `url("${dataUri}")` : "none"));
  }
  el.setAttribute("style", nextStyle);
}

async function inlineCloneMediaToDataUris(
  origSheet: HTMLElement,
  clone: HTMLElement,
): Promise<void> {
  const origCanvases = Array.from(origSheet.querySelectorAll<HTMLCanvasElement>("canvas"));
  const cloneCanvases = Array.from(clone.querySelectorAll<HTMLCanvasElement>("canvas"));
  cloneCanvases.forEach((clonedCanvas, idx) => {
    const origCanvas = origCanvases[idx];
    if (!origCanvas || origCanvas.width <= 0 || origCanvas.height <= 0) {
      clonedCanvas.remove();
      return;
    }
    try {
      const dataUrl = origCanvas.toDataURL("image/png");
      const replacementImg = document.createElement("img");
      replacementImg.src = dataUrl;
      replacementImg.className = clonedCanvas.className;
      replacementImg.setAttribute("style", clonedCanvas.getAttribute("style") || "");
      clonedCanvas.replaceWith(replacementImg);
    } catch {
      clonedCanvas.remove();
    }
  });

  const origImgs = Array.from(origSheet.querySelectorAll<HTMLImageElement>("img"));
  const htmlImgs = Array.from(clone.querySelectorAll<HTMLImageElement>("img"));
  const svgImages = Array.from(clone.querySelectorAll<SVGImageElement>("image"));
  const styledNodes: HTMLElement[] = [
    ...(clone.hasAttribute("style") ? [clone] : []),
    ...Array.from(clone.querySelectorAll<HTMLElement>("[style]")),
  ];

  const tasks: Array<() => Promise<void>> = [];

  htmlImgs.forEach((img, idx) => {
    const origImg = origImgs[idx];
    img.removeAttribute("srcset");
    img.removeAttribute("loading");
    img.removeAttribute("decoding");
    const rawSrc = img.getAttribute("src") || origImg?.currentSrc || origImg?.src || "";
    if (!rawSrc) {
      img.style.display = "none";
      return;
    }
    if (rawSrc.startsWith("data:")) return;

    tasks.push(async () => {
      const dataUri = (await fetchAsDataUri(rawSrc)) ?? captureLoadedImgAsDataUri(origImg);
      if (dataUri) {
        img.setAttribute("src", dataUri);
      } else {
        img.removeAttribute("src");
        img.style.display = "none";
      }
    });
  });

  for (const svgImg of svgImages) {
    const rawHref =
      svgImg.getAttribute("href") ||
      svgImg.getAttributeNS("http://www.w3.org/1999/xlink", "href") ||
      "";
    if (!rawHref || rawHref.startsWith("data:")) continue;
    tasks.push(async () => {
      const dataUri = await fetchAsDataUri(rawHref);
      svgImg.removeAttributeNS("http://www.w3.org/1999/xlink", "href");
      if (dataUri) {
        svgImg.setAttribute("href", dataUri);
      } else {
        svgImg.removeAttribute("href");
        svgImg.style.display = "none";
      }
    });
  }

  for (const styledEl of styledNodes) {
    tasks.push(() => inlineStyleUrlsOnElement(styledEl));
  }

  const concurrency = 8;
  let cursor = 0;
  const workers = Array.from({ length: Math.min(concurrency, tasks.length) }, async () => {
    while (cursor < tasks.length) {
      const idx = cursor;
      cursor += 1;
      await tasks[idx]?.();
    }
  });
  await Promise.all(workers);
}

/**
 * Nạp SVG `<foreignObject>` qua `data:image/svg+xml;base64,...` thay vì `blob:` URL:
 * Trên nhân WebKit (iPhone, iPad, macOS Safari), nguồn `blob:` chứa `<foreignObject>` làm bẩn (taint) `<canvas>`
 * khiến `canvas.toBlob()` ném `SecurityError`, trong khi `data:` URI đã nhúng kín tài nguyên giữ sạch hoàn toàn `<canvas>`.
 */
async function loadSvgIntoImage(svgXml: string): Promise<HTMLImageElement> {
  const cleanXml = svgXml.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, "");
  const svgBlob = new Blob([cleanXml], { type: "image/svg+xml;charset=utf-8" });
  const base64DataUrl = await blobToDataUrl(svgBlob);

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const primary = new Image();
    primary.crossOrigin = "anonymous";
    primary.onload = () => resolve(primary);
    primary.onerror = () => {
      const fallback = new Image();
      fallback.crossOrigin = "anonymous";
      fallback.onload = () => resolve(fallback);
      fallback.onerror = (err) => reject(err);
      fallback.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(cleanXml)}`;
    };
    primary.src = base64DataUrl;
  });

  if (typeof img.decode === "function") {
    await img.decode().catch(() => undefined);
  }
  return img;
}

async function rasterizeSheetToA4Page(
  sheetEl: HTMLElement,
  combinedCss: string,
  langAttr: string,
  scale: number,
  needsWebKitWarmup: boolean,
): Promise<RenderedPdfPage> {
  const outW = Math.round(A4_WIDTH_PX * scale);
  const outH = Math.round(A4_HEIGHT_PX * scale);

  const clone = sheetEl.cloneNode(true) as HTMLElement;
  clone.style.removeProperty("transform");
  clone.style.setProperty("--a4-scale", "1");
  clone.querySelectorAll(".no-print, script, iframe, video, audio").forEach((node) => node.remove());
  await inlineCloneMediaToDataUris(sheetEl, clone);

  // Giữ khung SVG và <foreignObject> ở đúng kích thước logic 1:1 (820 x 1160, không lệch viewBox)
  // để tránh lỗi RenderSVGForeignObject trên iOS Safari / WebKit bỏ qua tỷ lệ phóng viewBox (chỉ vẽ 50% góc trái trên),
  // sau đó phóng nét lên độ phân giải cao (outW x outH) trực tiếp trên ngữ cảnh 2D của <canvas>.
  const svgNS = "http://www.w3.org/2000/svg";
  const xhtmlNS = "http://www.w3.org/1999/xhtml";
  const svg = document.createElementNS(svgNS, "svg");
  svg.setAttribute("xmlns", svgNS);
  svg.setAttribute("width", String(A4_WIDTH_PX));
  svg.setAttribute("height", String(A4_HEIGHT_PX));
  svg.setAttribute("viewBox", `0 0 ${A4_WIDTH_PX} ${A4_HEIGHT_PX}`);

  const styleEl = document.createElementNS(svgNS, "style");
  styleEl.textContent = `${combinedCss}
    .tr-pdf-export-host,
    .tr-pdf-export-host *,
    .tr-pdf-export-host *::before,
    .tr-pdf-export-host *::after {
      box-sizing: border-box !important;
      animation: none !important;
      transition: none !important;
      content-visibility: visible !important;
      contain-intrinsic-size: none !important;
      -webkit-text-size-adjust: none !important;
      text-size-adjust: none !important;
    }
    .tr-pdf-export-host.tr-root {
      --a4-scale: 1 !important;
      position: relative !important;
      top: 0 !important;
      left: 0 !important;
      min-height: ${A4_HEIGHT_PX}px !important;
      height: ${A4_HEIGHT_PX}px !important;
      max-height: ${A4_HEIGHT_PX}px !important;
      min-width: ${A4_WIDTH_PX}px !important;
      width: ${A4_WIDTH_PX}px !important;
      max-width: ${A4_WIDTH_PX}px !important;
      margin: 0 !important;
      padding: 0 !important;
      transform: none !important;
      background: #ffffff !important;
      overflow: hidden !important;
    }
    .tr-pdf-export-host .tr-doc-sheet {
      --a4-scale: 1 !important;
      position: relative !important;
      top: 0 !important;
      left: 0 !important;
      width: ${A4_WIDTH_PX}px !important;
      min-width: ${A4_WIDTH_PX}px !important;
      max-width: ${A4_WIDTH_PX}px !important;
      height: ${A4_HEIGHT_PX}px !important;
      min-height: ${A4_HEIGHT_PX}px !important;
      max-height: ${A4_HEIGHT_PX}px !important;
      transform: none !important;
      margin: 0 !important;
      border: none !important;
      border-radius: 0 !important;
      box-shadow: none !important;
      background: #ffffff !important;
      overflow: hidden !important;
    }
  `;
  svg.appendChild(styleEl);

  const fo = document.createElementNS(svgNS, "foreignObject");
  fo.setAttribute("x", "0");
  fo.setAttribute("y", "0");
  fo.setAttribute("width", String(A4_WIDTH_PX));
  fo.setAttribute("height", String(A4_HEIGHT_PX));

  const host = document.createElementNS(xhtmlNS, "div");
  host.setAttribute("xmlns", xhtmlNS);
  host.setAttribute("class", "tr-root tr-pdf-export-host");
  host.setAttribute("lang", langAttr);
  host.appendChild(clone);

  fo.appendChild(host);
  svg.appendChild(fo);

  const svgXml = new XMLSerializer().serializeToString(svg);
  const img = await loadSvgIntoImage(svgXml);

  const canvas = document.createElement("canvas");
  canvas.width = outW;
  canvas.height = outH;
  try {
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) throw new Error("Canvas 2D unavailable");

    // Trên Safari/WebKit, lượt vẽ mồi kích hoạt bộ giải mã phông chữ và ảnh lồng trong foreignObject
    if (needsWebKitWarmup) {
      ctx.drawImage(img, 0, 0, 8, 8);
      await new Promise((r) => setTimeout(r, 44));
    }

    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, outW, outH);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.save();
    ctx.scale(scale, scale);
    ctx.drawImage(img, 0, 0, A4_WIDTH_PX, A4_HEIGHT_PX);
    ctx.restore();

    const jpegBlob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", 0.92),
    );
    if (!jpegBlob) throw new Error("JPEG encoding failed");
    const jpegBytes = new Uint8Array(await jpegBlob.arrayBuffer());
    return { jpegBytes, width: outW, height: outH };
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

/** Đóng gói nhiều trang ảnh độ phân giải cao thành tệp PDF 1.4 nhiều trang chuẩn khổ giấy ISO A4 (210 x 297 mm). */
export function buildMultiPageA4PdfBlob(pages: readonly RenderedPdfPage[]): Blob {
  const encoder = new TextEncoder();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  const totalObjects = 2 + pages.length * 3 + 1;
  const offsets: number[] = new Array(totalObjects).fill(0);
  let pos = 0;

  const pushStr = (str: string) => {
    const buf = encoder.encode(str) as Uint8Array<ArrayBuffer>;
    chunks.push(buf);
    pos += buf.byteLength;
  };
  const pushBytes = (buf: Uint8Array) => {
    const copy = new Uint8Array(buf.byteLength);
    copy.set(buf);
    chunks.push(copy);
    pos += copy.byteLength;
  };

  pushStr("%PDF-1.4\n%\xFF\xFF\xFF\xFF\n");

  offsets[1] = pos;
  pushStr("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");

  const kidsRefs = pages.map((_, idx) => `${3 + idx * 3} 0 R`).join(" ");
  offsets[2] = pos;
  pushStr(`2 0 obj\n<< /Type /Pages /Kids [${kidsRefs}] /Count ${pages.length} >>\nendobj\n`);

  const contentStream = `q\n${PDF_A4_WIDTH_PT} 0 0 ${PDF_A4_HEIGHT_PT} 0 0 cm\n/Im0 Do\nQ\n`;

  pages.forEach((page, idx) => {
    const pageObjId = 3 + idx * 3;
    const imgObjId = pageObjId + 1;
    const contentObjId = pageObjId + 2;

    offsets[pageObjId] = pos;
    pushStr(
      `${pageObjId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PDF_A4_WIDTH_PT} ${PDF_A4_HEIGHT_PT}] /Resources << /XObject << /Im0 ${imgObjId} 0 R >> >> /Contents ${contentObjId} 0 R >>\nendobj\n`,
    );

    offsets[imgObjId] = pos;
    pushStr(
      `${imgObjId} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${page.width} /Height ${page.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${page.jpegBytes.byteLength} >>\nstream\n`,
    );
    pushBytes(page.jpegBytes);
    pushStr("\nendstream\nendobj\n");

    offsets[contentObjId] = pos;
    pushStr(
      `${contentObjId} 0 obj\n<< /Length ${contentStream.length} >>\nstream\n${contentStream}endstream\nendobj\n`,
    );
  });

  const xrefPos = pos;
  pushStr(`xref\n0 ${totalObjects}\n0000000000 65535 f \n`);
  for (let id = 1; id < totalObjects; id += 1) {
    pushStr(`${String(offsets[id]).padStart(10, "0")} 00000 n \n`);
  }
  pushStr(`trailer\n<< /Size ${totalObjects} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`);

  return new Blob(chunks, { type: "application/pdf" });
}

/**
 * Lưu hoặc mở hộp chia sẻ tệp PDF ngay trong một cú chạm trực tiếp (0ms user gesture),
 * đảm bảo hoạt động ổn định trên iOS Safari, ứng dụng PWA màn hình chính và WebView của Zalo / WeChat.
 */
export async function savePreparedTracePdfBlob(
  pdfBlob: Blob,
  rawFileName: string,
): Promise<"downloaded" | "shared"> {
  const safeName = sanitizeDownloadFilename(
    rawFileName.toLowerCase().endsWith(".pdf") ? rawFileName : `${rawFileName}.pdf`,
    "Ho-so-truy-xuat.pdf",
  );
  const inApp = isInAppQrWebView();
  const standalone = isStandaloneDisplayMode();

  if ((inApp || standalone) && typeof File !== "undefined") {
    try {
      const pdfFile = new File([pdfBlob], safeName, { type: "application/pdf" });
      if (canWebShareFile(pdfFile)) {
        await navigator.share({ files: [pdfFile], title: safeName });
        return "shared";
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        return "shared";
      }
    }
  }

  if (inApp && pdfBlob.size <= 8 * 1024 * 1024) {
    try {
      const dataUrl = await blobToDataUrl(pdfBlob);
      if (dataUrl.startsWith("data:application/pdf")) {
        const link = document.createElement("a");
        link.href = dataUrl;
        link.download = safeName;
        link.rel = "noopener";
        link.style.display = "none";
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        return "downloaded";
      }
    } catch {
      // Dự phòng xuống triggerBlobDownload bên dưới
    }
  }

  triggerBlobDownload(pdfBlob, safeName);
  return "downloaded";
}

export async function exportTraceDossierToA4Pdf(
  fileNameBase: string,
  langAttr = "vi",
  scopeRoot?: ParentNode | null,
): Promise<TracePdfExportResult> {
  if (typeof document === "undefined" || typeof window === "undefined") {
    return { status: "failed" };
  }

  if (document.fonts?.ready) {
    await Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 1000))]);
  }

  setDossierPrintMode(true);
  let renderedPages: RenderedPdfPage[] = [];
  try {
    await new Promise<void>((resolve) =>
      window.requestAnimationFrame(() => window.requestAnimationFrame(() => resolve())),
    );

    const queryRoot = scopeRoot ?? document.querySelector(".tr-main") ?? document;
    const sheetNodes = Array.from(
      queryRoot.querySelectorAll<HTMLElement>(".tr-doc-a4-page-frame > .tr-doc-sheet"),
    );
    if (sheetNodes.length === 0) {
      return { status: "failed" };
    }

    const [fontCss, docCss] = await Promise.all([
      collectEmbeddedFontCss(),
      Promise.resolve(collectSafeDocumentCss()),
    ]);
    const combinedCss = `${fontCss}\n${docCss}`;
    const scale = isLowEndDevice() ? 1.6 : 2;
    const webKit = isWebKitEngine();

    renderedPages = [];
    for (let i = 0; i < sheetNodes.length; i += 1) {
      if (i > 0) {
        await new Promise((r) => setTimeout(r, 0));
      }
      const rendered = await rasterizeSheetToA4Page(
        sheetNodes[i]!,
        combinedCss,
        langAttr,
        scale,
        webKit,
      );
      renderedPages.push(rendered);
    }
  } finally {
    setDossierPrintMode(false);
  }

  const pdfBlob = buildMultiPageA4PdfBlob(renderedPages);
  const safeName = sanitizeDownloadFilename(
    fileNameBase.toLowerCase().endsWith(".pdf") ? fileNameBase : `${fileNameBase}.pdf`,
    "Ho-so-truy-xuat.pdf",
  );

  const inApp = isInAppQrWebView();
  const ios = isIosOrIpadOs();
  const standalone = isStandaloneDisplayMode();
  const gestureAlive = hasActiveUserGesture();

  // Trên iOS / PWA màn hình chính / trình duyệt quét QR trong Zalo hoặc WeChat:
  // Nếu cử chỉ chạm ban đầu đã hết thời hạn sau khi kết xuất hồ sơ dài, hoặc WebView chặn tự tải ngầm,
  // trả tệp PDF đã dựng sẵn để mở nút Lưu tệp PDF phản hồi tức thì (0ms gesture) thay vì bị chặn im lặng.
  if ((ios || inApp || standalone) && !gestureAlive) {
    return { status: "needs_user_tap", blob: pdfBlob, fileName: safeName };
  }

  if (inApp || standalone) {
    if (typeof File !== "undefined") {
      try {
        const pdfFile = new File([pdfBlob], safeName, { type: "application/pdf" });
        if (canWebShareFile(pdfFile)) {
          await navigator.share({ files: [pdfFile], title: safeName });
          return { status: "shared" };
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") {
          return { status: "shared" };
        }
      }
    }
    return { status: "needs_user_tap", blob: pdfBlob, fileName: safeName };
  }

  triggerBlobDownload(pdfBlob, safeName);
  return { status: "downloaded" };
}
