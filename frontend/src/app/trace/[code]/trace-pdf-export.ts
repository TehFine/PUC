import { isLowEndDevice } from "@/lib/network";
import { triggerBlobDownload } from "@/utils/download";

const A4_WIDTH_PX = 820;
const A4_HEIGHT_PX = 1160;
const PDF_A4_WIDTH_PT = "595.28";
const PDF_A4_HEIGHT_PT = "841.89";

interface RenderedPdfPage {
  jpegBytes: Uint8Array;
  width: number;
  height: number;
}

const assetDataUriCache = new Map<string, string>();
let cachedFontCssPromise: Promise<string> | null = null;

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
      cache: "force-cache",
      signal,
    });
    if (!res.ok) return null;
    const blob = await res.blob();
    if (blob.size <= 0) return null;
    const dataUrl = await blobToDataUrl(blob);
    if (assetDataUriCache.size >= 160) {
      const oldest = assetDataUriCache.keys().next().value;
      if (oldest !== undefined) assetDataUriCache.delete(oldest);
    }
    assetDataUriCache.set(trimmed, dataUrl);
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

  cachedFontCssPromise = (async () => {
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

        let replacedAny = false;
        for (const m of matches) {
          const rawUrl = m[2]?.trim() ?? "";
          if (!rawUrl) continue;
          if (rawUrl.startsWith("data:")) {
            replacedAny = true;
            continue;
          }
          const dataUri = await fetchAsDataUri(rawUrl, 4000);
          if (dataUri) {
            cssText = cssText.replace(m[0], `url("${dataUri}")`);
            replacedAny = true;
          }
        }
        if (replacedAny && !/url\(\s*['"]?(?!data:)/i.test(cssText)) {
          outRules.push(cssText);
        }
      }
    }

    return outRules.join("\n");
  })();

  return cachedFontCssPromise;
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

async function inlineCloneMediaToDataUris(clone: HTMLElement): Promise<void> {
  const htmlImgs = Array.from(clone.querySelectorAll<HTMLImageElement>("img"));
  const svgImages = Array.from(clone.querySelectorAll<SVGImageElement>("image"));

  const tasks: Array<() => Promise<void>> = [];

  for (const img of htmlImgs) {
    img.removeAttribute("srcset");
    img.removeAttribute("loading");
    const rawSrc = img.getAttribute("src") || img.currentSrc || "";
    if (!rawSrc || rawSrc.startsWith("data:")) continue;
    tasks.push(async () => {
      const dataUri = await fetchAsDataUri(rawSrc);
      if (dataUri) {
        img.setAttribute("src", dataUri);
      } else {
        img.removeAttribute("src");
        img.style.display = "none";
      }
    });
  }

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

function loadSvgIntoImage(svgXml: string): Promise<HTMLImageElement> {
  const cleanXml = svgXml.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "");
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const svgBlob = new Blob([cleanXml], { type: "image/svg+xml;charset=utf-8" });
    const blobUrl = URL.createObjectURL(svgBlob);
    const img = new Image();
    img.decoding = "sync";
    img.onload = () => {
      URL.revokeObjectURL(blobUrl);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(blobUrl);
      const fallbackImg = new Image();
      fallbackImg.onload = () => resolve(fallbackImg);
      fallbackImg.onerror = (err) => reject(err);
      fallbackImg.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(cleanXml)}`;
    };
    img.src = blobUrl;
  });
}

async function rasterizeSheetToA4Page(
  sheetEl: HTMLElement,
  combinedCss: string,
  langAttr: string,
  scale: number,
): Promise<RenderedPdfPage> {
  const outW = Math.round(A4_WIDTH_PX * scale);
  const outH = Math.round(A4_HEIGHT_PX * scale);

  const clone = sheetEl.cloneNode(true) as HTMLElement;
  clone.querySelectorAll(".no-print").forEach((node) => node.remove());
  await inlineCloneMediaToDataUris(clone);

  const svgNS = "http://www.w3.org/2000/svg";
  const xhtmlNS = "http://www.w3.org/1999/xhtml";
  const svg = document.createElementNS(svgNS, "svg");
  svg.setAttribute("xmlns", svgNS);
  svg.setAttribute("width", String(outW));
  svg.setAttribute("height", String(outH));
  svg.setAttribute("viewBox", `0 0 ${A4_WIDTH_PX} ${A4_HEIGHT_PX}`);

  const styleEl = document.createElementNS(svgNS, "style");
  styleEl.textContent = `${combinedCss}
    .tr-pdf-export-host.tr-root {
      min-height: ${A4_HEIGHT_PX}px !important;
      height: ${A4_HEIGHT_PX}px !important;
      width: ${A4_WIDTH_PX}px !important;
      margin: 0 !important;
      padding: 0 !important;
      background: #ffffff !important;
      overflow: hidden !important;
    }
    .tr-pdf-export-host .tr-doc-sheet {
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
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, outW, outH);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, 0, 0, outW, outH);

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

export async function exportTraceDossierToA4Pdf(fileNameBase: string, langAttr = "vi"): Promise<boolean> {
  if (typeof document === "undefined" || typeof window === "undefined") return false;

  if (document.fonts?.ready) {
    await Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 1000))]);
  }

  const sheetNodes = Array.from(
    document.querySelectorAll<HTMLElement>(".tr-main .tr-doc-a4-page-frame > .tr-doc-sheet"),
  );
  if (sheetNodes.length === 0) return false;

  const [fontCss, docCss] = await Promise.all([
    collectEmbeddedFontCss(),
    Promise.resolve(collectSafeDocumentCss()),
  ]);
  const combinedCss = `${fontCss}\n${docCss}`;
  const scale = isLowEndDevice() ? 1.6 : 2;

  const renderedPages: RenderedPdfPage[] = [];
  for (let i = 0; i < sheetNodes.length; i += 1) {
    if (i > 0) {
      await new Promise((r) => setTimeout(r, 0));
    }
    const rendered = await rasterizeSheetToA4Page(sheetNodes[i]!, combinedCss, langAttr, scale);
    renderedPages.push(rendered);
  }

  const pdfBlob = buildMultiPageA4PdfBlob(renderedPages);
  const normalizedName = fileNameBase.toLowerCase().endsWith(".pdf")
    ? fileNameBase
    : `${fileNameBase}.pdf`;
  triggerBlobDownload(pdfBlob, normalizedName);
  return true;
}

