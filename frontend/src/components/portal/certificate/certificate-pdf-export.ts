import { isLowEndDevice } from "@/lib/network";
import { triggerBlobDownload } from "@/utils/download";
import { CERTIFICATE_MODAL_CSS } from "./certificate-styles";

/** Đóng gói mảng byte ảnh JPEG thành file PDF 1.4 khổ A4 chuẩn (595.28 x 841.89 pt). */
export function jpegBytesToA4PdfBlob(
  jpegBytes: Uint8Array,
  pixelWidth: number,
  pixelHeight: number,
): Blob {
  const pageW = "595.28";
  const pageH = "841.89";
  const encoder = new TextEncoder();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  const offsets: number[] = [0];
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

  offsets[2] = pos;
  pushStr("2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n");

  offsets[3] = pos;
  pushStr(
    `3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW} ${pageH}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>\nendobj\n`,
  );

  offsets[4] = pos;
  pushStr(
    `4 0 obj\n<< /Type /XObject /Subtype /Image /Width ${pixelWidth} /Height ${pixelHeight} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpegBytes.byteLength} >>\nstream\n`,
  );
  pushBytes(jpegBytes);
  pushStr("\nendstream\nendobj\n");

  const contentStream = `q\n${pageW} 0 0 ${pageH} 0 0 cm\n/Im0 Do\nQ\n`;
  offsets[5] = pos;
  pushStr(`5 0 obj\n<< /Length ${contentStream.length} >>\nstream\n${contentStream}endstream\nendobj\n`);

  const xrefPos = pos;
  pushStr("xref\n0 6\n0000000000 65535 f \n");
  for (let i = 1; i <= 5; i++) {
    pushStr(`${String(offsets[i]).padStart(10, "0")} 00000 n \n`);
  }
  pushStr(`trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`);

  return new Blob(chunks, { type: "application/pdf" });
}

/**
 * Chuẩn hóa tệp ảnh chụp bản scan phiếu kiểm nghiệm (JPG, PNG, WEBP) thành tệp PDF 1.4 chuẩn khổ A4 dọc,
 * căn giữa có lề trang trắng sạch mà không cắt mất chữ ký hay con dấu phòng Lab.
 */
export async function convertImageBlobToA4PdfBlob(imageBlob: Blob): Promise<Blob> {
  const a4W = 1240;
  const a4H = 1754;
  const margin = 36;
  const objectUrl = URL.createObjectURL(imageBlob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.decoding = "async";
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Không đọc được tệp ảnh scan."));
      el.src = objectUrl;
    });
    const srcW = img.naturalWidth || img.width;
    const srcH = img.naturalHeight || img.height;
    if (!srcW || !srcH) {
      throw new Error("Kích thước ảnh scan không hợp lệ.");
    }

    const canvas = document.createElement("canvas");
    canvas.width = a4W;
    canvas.height = a4H;
    try {
      const ctx = canvas.getContext("2d", { alpha: false });
      if (!ctx) throw new Error("Không khởi tạo được khung vẽ PDF A4.");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, a4W, a4H);

      const maxBoxW = a4W - margin * 2;
      const maxBoxH = a4H - margin * 2;
      const fitScale = Math.min(maxBoxW / srcW, maxBoxH / srcH);
      const drawW = Math.max(1, Math.round(srcW * fitScale));
      const drawH = Math.max(1, Math.round(srcH * fitScale));
      const drawX = Math.round((a4W - drawW) / 2);
      const drawY = Math.round((a4H - drawH) / 2);
      ctx.drawImage(img, drawX, drawY, drawW, drawH);

      const jpegBlob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, "image/jpeg", 0.88),
      );
      if (!jpegBlob) throw new Error("Không mã hóa được trang PDF A4.");
      const jpegBytes = new Uint8Array(await jpegBlob.arrayBuffer());
      return jpegBytesToA4PdfBlob(jpegBytes, a4W, a4H);
    } finally {
      canvas.width = 0;
      canvas.height = 0;
    }
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/** Thu thập quy tắc CSS an toàn cho foreignObject (bỏ @import / @font-face ngoài để không làm bẩn Canvas). */
export function collectEmbeddedCssForSvg(): string {
  const chunks: string[] = [
    CERTIFICATE_MODAL_CSS.replace(/url\s*\(\s*["']?(?!data:)[^)"']+["']?\s*\)/gi, "none"),
  ];

  for (const sheet of Array.from(document.styleSheets)) {
    let rules: CSSRuleList;
    try {
      rules = sheet.cssRules;
    } catch {
      continue;
    }
    for (const rule of Array.from(rules)) {
      if (rule instanceof CSSImportRule || rule instanceof CSSFontFaceRule) continue;
      const text = rule.cssText;
      if (/url\s*\(\s*["']?(?!data:)/i.test(text)) continue;
      chunks.push(text);
    }
  }

  for (const el of Array.from(document.querySelectorAll("style"))) {
    const raw = el.textContent ?? "";
    if (!raw.trim()) continue;
    const cleaned = raw.replace(/url\s*\(\s*["']?(?!data:)[^)"']+["']?\s*\)/gi, "none");
    chunks.push(cleaned);
  }

  return chunks.join("\n");
}

/** Kết xuất tờ giấy A4 (.cert-paper) sang file PDF độ phân giải cao và tải thẳng về máy, không cắt ngang bảng hay khung nội dung. */
export async function exportCertPaperToPdf(paperEl: HTMLElement, fileName: string): Promise<void> {
  const width = 790;
  const a4Height = 1117;
  const scale = isLowEndDevice() ? 1.5 : 2;
  const outW = Math.round(width * scale);
  const outH = Math.round(a4Height * scale);

  const clone = paperEl.cloneNode(true) as HTMLElement;
  clone.querySelectorAll(".no-print").forEach((node) => node.remove());

  // Đo chiều cao thực tế của nội dung tờ phiếu ở đúng bề rộng chuẩn 790px (kể cả khi đang mở trên thiết bị di động)
  let naturalHeight = a4Height;
  if (typeof document !== "undefined") {
    const measureHost = document.createElement("div");
    measureHost.style.cssText = `position:fixed;left:-99999px;top:0;width:${width}px;visibility:hidden;pointer-events:none;z-index:-1;background:#ffffff;`;
    const measureClone = clone.cloneNode(true) as HTMLElement;
    measureClone.style.width = `${width}px`;
    measureClone.style.minHeight = "0";
    measureClone.style.height = "auto";
    measureClone.style.maxHeight = "none";
    measureClone.style.overflow = "visible";
    measureHost.appendChild(measureClone);
    document.body.appendChild(measureHost);
    const measured = Math.ceil(measureClone.scrollHeight);
    document.body.removeChild(measureHost);
    if (measured > 0) {
      naturalHeight = Math.max(a4Height, measured);
    }
  }

  const renderH = Math.round(naturalHeight * scale);
  const styles = collectEmbeddedCssForSvg();

  const svgNS = "http://www.w3.org/2000/svg";
  const xhtmlNS = "http://www.w3.org/1999/xhtml";
  const svg = document.createElementNS(svgNS, "svg");
  svg.setAttribute("xmlns", svgNS);
  svg.setAttribute("width", String(outW));
  svg.setAttribute("height", String(renderH));
  svg.setAttribute("viewBox", `0 0 ${width} ${naturalHeight}`);

  const styleEl = document.createElementNS(svgNS, "style");
  styleEl.textContent = `${styles}
    .cert-paper {
      width: ${width}px !important;
      min-height: ${naturalHeight}px !important;
      height: ${naturalHeight}px !important;
      margin: 0 !important;
      border: none !important;
      box-shadow: none !important;
      clip-path: none !important;
      border-radius: 0 !important;
      background: #ffffff !important;
      box-sizing: border-box !important;
      overflow: visible !important;
    }
  `;
  svg.appendChild(styleEl);

  const fo = document.createElementNS(svgNS, "foreignObject");
  fo.setAttribute("x", "0");
  fo.setAttribute("y", "0");
  fo.setAttribute("width", String(width));
  fo.setAttribute("height", String(naturalHeight));

  const wrapper = document.createElementNS(xhtmlNS, "div");
  wrapper.setAttribute("xmlns", xhtmlNS);
  wrapper.setAttribute(
    "style",
    `width:${width}px;height:${naturalHeight}px;background:#ffffff;overflow:visible;margin:0;padding:0;`,
  );

  wrapper.appendChild(clone);
  fo.appendChild(wrapper);
  svg.appendChild(fo);

  const svgXml = new XMLSerializer().serializeToString(svg);
  const svgUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgXml)}`;

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = (err) => reject(err);
    image.src = svgUrl;
  });

  const canvas = document.createElement("canvas");
  canvas.width = outW;
  canvas.height = outH;
  try {
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) throw new Error("Canvas context unavailable");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, outW, outH);
    const fitRatio = naturalHeight > a4Height ? a4Height / naturalHeight : 1;
    const drawW = Math.round(outW * fitRatio);
    const drawH = Math.round(renderH * fitRatio);
    const offsetX = Math.round((outW - drawW) / 2);
    ctx.drawImage(img, offsetX, 0, drawW, drawH);

    const jpegBlob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", 0.92),
    );
    if (!jpegBlob) throw new Error("JPEG encoding failed");
    const jpegBytes = new Uint8Array(await jpegBlob.arrayBuffer());

    const pdfBlob = jpegBytesToA4PdfBlob(jpegBytes, outW, outH);
    triggerBlobDownload(pdfBlob, fileName);
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}
