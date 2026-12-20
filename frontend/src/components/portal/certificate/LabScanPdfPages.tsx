"use client";

import { useEffect, useState } from "react";
import { IosSpinner } from "@/components/ui/IosSpinner";
import { DownloadIcon, LinkIcon } from "@/components/ui/PublicIcon";
import { Skeleton } from "@/components/ui/Skeleton";
import { isLowEndDevice } from "@/lib/network";
import { triggerBlobDownload } from "@/utils/download";
import { convertImageBlobToA4PdfBlob } from "./certificate-pdf-export";

export interface RenderedPdfPageSheet {
  pageNumber: number;
  objectUrl: string;
  width: number;
  height: number;
}

export interface LabScanPdfPagesProps {
  scanUrl: string;
  safeCode: string;
  labName?: string | null;
  lang?: "vi" | "en" | "zh";
  onPdfBlobReady?: (blob: Blob | null) => void;
}

const MAX_INLINE_PDF_PAGES = 20;

const LAB_SCAN_PDF_DECK_CSS = `
.cert-scan-deck {
  width: 100%;
  max-width: 790px;
  margin: 4px auto 0;
  display: flex;
  flex-direction: column;
  gap: 14px;
  font-family: var(--font-bai-jamjuree), "Bai Jamjuree", Arial, Helvetica, sans-serif;
}
.cert-scan-deck-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px 14px;
  padding: 11px 15px;
  background: #1e293b;
  color: #ffffff;
  border-radius: var(--r-lg, 18px);
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.18);
}
.cert-scan-deck-titles {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.cert-scan-deck-kicker {
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.03em;
  color: #ffffff;
}
.cert-scan-deck-sub {
  font-size: 11.5px;
  color: rgba(255, 255, 255, 0.78);
  font-variant-numeric: tabular-nums;
}
.cert-scan-deck-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}
.cert-scan-deck-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  min-height: 36px;
  height: 36px;
  padding: 0 12px;
  border: 1px solid transparent;
  outline: none;
  border-radius: var(--r-btn, 9px);
  background: #ffffff;
  color: #0f172a;
  font-family: inherit;
  font-size: 12.5px;
  font-weight: 600;
  text-decoration: none;
  white-space: nowrap;
  cursor: pointer;
  transition: background-color 0.15s ease, color 0.15s ease, border-color 0.15s ease;
}
.cert-scan-deck-btn:hover {
  background: #f1f5f9;
}
.cert-scan-deck-btn.is-secondary {
  background: transparent;
  border-color: rgba(255, 255, 255, 0.32);
  color: #ffffff;
}
.cert-scan-deck-btn.is-secondary:hover {
  background: rgba(255, 255, 255, 0.1);
}
.cert-scan-loading-sheet,
.cert-scan-error-sheet {
  width: 100%;
  min-height: 240px;
  padding: 28px 20px;
  background: #ffffff;
  color: #1e293b;
  border: 1px solid #d4d4d2;
  border-radius: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  text-align: center;
  font-size: 13.5px;
  font-weight: 500;
}
.cert-scan-page-block {
  display: flex;
  flex-direction: column;
  gap: 6px;
  width: 100%;
}
.cert-scan-a4-sheet {
  width: 100%;
  background: #ffffff;
  border: 1px solid #d4d4d2;
  border-radius: 0;
  box-shadow: 0 8px 28px rgba(15, 23, 42, 0.18);
  overflow: hidden;
  display: flex;
  align-items: center;
  justify-content: center;
}
.cert-scan-a4-img {
  width: 100%;
  height: 100%;
  object-fit: contain;
  display: block;
  background: #ffffff;
}
.cert-scan-page-caption {
  text-align: center;
  font-size: 11.5px;
  font-weight: 600;
  color: rgba(255, 255, 255, 0.86);
  font-variant-numeric: tabular-nums;
}
.tr-doc-external-map .cert-scan-deck {
  max-width: 820px;
}
.tr-doc-external-map .cert-scan-page-caption {
  color: #3f3f3b;
}
@media (max-width: 759px) {
  .cert-modal-container .cert-scan-deck {
    max-width: 540px;
  }
  .cert-scan-deck-head {
    padding: 10px 12px;
  }
  .cert-scan-deck-btn {
    min-height: 36px;
    height: 36px;
    padding: 0 11px;
    font-size: 12px;
  }
}
`;

const COPY = {
  vi: {
    sectionTitle: "TỆP PDF KẾT QUẢ KIỂM NGHIỆM GỐC ĐÍNH KÈM",
    loadingText: "Đang dựng trang tài liệu PDF kết quả kiểm nghiệm gốc...",
    errorText: "Không thể dựng trực tiếp trang PDF trên thiết bị này.",
    openTabBtn: "Mở tab PDF",
    downloadBtn: "Tải PDF gốc",
    convertedBadge: "Đã chuẩn hóa khổ PDF A4",
    pageCountFmt: (n: number) => `${n} trang PDF`,
    pageFooterFmt: (cur: number, total: number) =>
      `Bản PDF kết quả gốc đính kèm - Trang ${String(cur).padStart(2, "0")} / ${String(total).padStart(2, "0")}`,
    pageAltFmt: (cur: number, total: number) =>
      `Trang ${cur}/${total} bản PDF kết quả kiểm nghiệm gốc`,
  },
  en: {
    sectionTitle: "ATTACHED ORIGINAL LAB REPORT (PDF)",
    loadingText: "Rendering original PDF lab report pages...",
    errorText: "Unable to render PDF pages inline on this device.",
    openTabBtn: "Open PDF tab",
    downloadBtn: "Download original PDF",
    convertedBadge: "Standardized A4 PDF",
    pageCountFmt: (n: number) => `${n} PDF page${n > 1 ? "s" : ""}`,
    pageFooterFmt: (cur: number, total: number) =>
      `Original attached lab PDF - Page ${String(cur).padStart(2, "0")} / ${String(total).padStart(2, "0")}`,
    pageAltFmt: (cur: number, total: number) =>
      `Page ${cur} of ${total} from original lab PDF report`,
  },
  zh: {
    sectionTitle: "随附实验室原始检测报告 (PDF)",
    loadingText: "正在渲染实验室原始 PDF 检测报告页面...",
    errorText: "当前设备无法内嵌渲染此 PDF 文件。",
    openTabBtn: "新标签打开 PDF",
    downloadBtn: "下载原始 PDF",
    convertedBadge: "已标准化为 A4 PDF",
    pageCountFmt: (n: number) => `共 ${n} 页 PDF`,
    pageFooterFmt: (cur: number, total: number) =>
      `原始检测报告 PDF 附件 - 第 ${String(cur).padStart(2, "0")} / ${String(total).padStart(2, "0")} 页`,
    pageAltFmt: (cur: number, total: number) =>
      `实验室原始检测报告 PDF 第 ${cur}/${total} 页`,
  },
} as const;

async function hasPdfMagicHeader(blob: Blob): Promise<boolean> {
  if (blob.size < 5) return false;
  const bytes = new Uint8Array(await blob.slice(0, 5).arrayBuffer());
  return (
    bytes[0] === 0x25 && // %
    bytes[1] === 0x50 && // P
    bytes[2] === 0x44 && // D
    bytes[3] === 0x46 && // F
    bytes[4] === 0x2d // -
  );
}

export function LabScanPdfPages({
  scanUrl,
  safeCode,
  labName,
  lang = "vi",
  onPdfBlobReady,
}: LabScanPdfPagesProps) {
  const copy = COPY[lang];
  const [pages, setPages] = useState<RenderedPdfPageSheet[]>([]);
  const [pdfBlob, setPdfBlob] = useState<Blob | null>(null);
  const [wasStandardizedFromImage, setWasStandardizedFromImage] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const createdObjectUrls: string[] = [];

    const run = async () => {
      setLoading(true);
      setError(null);
      setPages([]);
      setPdfBlob(null);
      setWasStandardizedFromImage(false);
      onPdfBlobReady?.(null);

      try {
        const res = await fetch(scanUrl, { credentials: "same-origin" });
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const incomingBlob = await res.blob();
        if (cancelled) return;

        const isNativePdf = await hasPdfMagicHeader(incomingBlob);
        let workingPdfBlob: Blob;
        if (isNativePdf) {
          workingPdfBlob =
            incomingBlob.type === "application/pdf"
              ? incomingBlob
              : new Blob([incomingBlob], { type: "application/pdf" });
        } else {
          workingPdfBlob = await convertImageBlobToA4PdfBlob(incomingBlob);
          if (!cancelled) {
            setWasStandardizedFromImage(true);
          }
        }
        if (cancelled) return;

        setPdfBlob(workingPdfBlob);
        onPdfBlobReady?.(workingPdfBlob);

        const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
        if (typeof window !== "undefined") {
          pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.js";
        }

        const pdfBytes = new Uint8Array(await workingPdfBlob.arrayBuffer());
        const loadingTask = pdfjs.getDocument({
          data: pdfBytes,
          useSystemFonts: true,
        });
        const pdfDoc = await loadingTask.promise;
        if (cancelled) {
          await loadingTask.destroy();
          return;
        }

        const totalToRender = Math.min(pdfDoc.numPages, MAX_INLINE_PDF_PAGES);
        const targetPixelWidth = isLowEndDevice() ? 1120 : 1580;
        const rendered: RenderedPdfPageSheet[] = [];

        for (let pageNum = 1; pageNum <= totalToRender; pageNum += 1) {
          if (cancelled) break;
          const page = await pdfDoc.getPage(pageNum);
          const baseViewport = page.getViewport({ scale: 1 });
          const renderScale = Math.max(
            1,
            Math.min(2.6, targetPixelWidth / Math.max(1, baseViewport.width)),
          );
          const viewport = page.getViewport({ scale: renderScale });

          const canvas = document.createElement("canvas");
          canvas.width = Math.max(1, Math.round(viewport.width));
          canvas.height = Math.max(1, Math.round(viewport.height));

          try {
            const ctx = canvas.getContext("2d", { alpha: false });
            if (!ctx) throw new Error("Canvas unavailable");
            ctx.fillStyle = "#ffffff";
            ctx.fillRect(0, 0, canvas.width, canvas.height);

            await page.render({
              canvasContext: ctx,
              canvas,
              viewport,
            }).promise;

            const sheetBlob = await new Promise<Blob | null>((resolve) =>
              canvas.toBlob(resolve, "image/jpeg", 0.9),
            );
            if (!sheetBlob) throw new Error("Page encode failed");
            const objUrl = URL.createObjectURL(sheetBlob);
            createdObjectUrls.push(objUrl);
            rendered.push({
              pageNumber: pageNum,
              objectUrl: objUrl,
              width: Math.round(baseViewport.width),
              height: Math.round(baseViewport.height),
            });
          } finally {
            canvas.width = 0;
            canvas.height = 0;
            page.cleanup();
          }
        }

        await loadingTask.destroy();
        if (!cancelled) {
          setPages(rendered);
          setLoading(false);
        }
      } catch {
        if (!cancelled) {
          setError(copy.errorText);
          setLoading(false);
        }
      }
    };

    void run();

    return () => {
      cancelled = true;
      for (const u of createdObjectUrls) {
        URL.revokeObjectURL(u);
      }
    };
  }, [scanUrl, copy.errorText, onPdfBlobReady]);

  const handleDownloadOriginalPdf = () => {
    if (pdfBlob) {
      triggerBlobDownload(pdfBlob, `Phieu-kiem-nghiem-goc-${safeCode}.pdf`);
      return;
    }
    const sep = scanUrl.includes("?") ? "&" : "?";
    window.open(`${scanUrl}${sep}download=1`, "_blank", "noopener,noreferrer");
  };

  return (
    <section className="cert-scan-deck" aria-label={copy.sectionTitle}>
      <style>{LAB_SCAN_PDF_DECK_CSS}</style>
      <div className="cert-scan-deck-head no-print">
        <div className="cert-scan-deck-titles">
          <span className="cert-scan-deck-kicker">{copy.sectionTitle}</span>
          <span className="cert-scan-deck-sub">
            {labName ? `${labName} - ` : ""}
            {pages.length > 0 ? copy.pageCountFmt(pages.length) : `LAB-${safeCode}`}
            {wasStandardizedFromImage ? ` (${copy.convertedBadge})` : ""}
          </span>
        </div>

        <div className="cert-scan-deck-actions">
          <button
            type="button"
            className="cert-scan-deck-btn"
            onClick={handleDownloadOriginalPdf}
          >
            <DownloadIcon size={15} aria-hidden="true" />
            <span>{copy.downloadBtn}</span>
          </button>
          <a
            href={scanUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="cert-scan-deck-btn is-secondary"
          >
            <LinkIcon size={14} aria-hidden="true" />
            <span>{copy.openTabBtn}</span>
          </a>
        </div>
      </div>

      {loading && (
        <div className="cert-scan-loading-sheet no-print" role="status" aria-busy="true">
          <div style={{ display: "inline-flex", alignItems: "center", gap: 10 }}>
            <IosSpinner size={22} />
            <span>{copy.loadingText}</span>
          </div>
          <div
            aria-hidden="true"
            style={{
              width: "100%",
              maxWidth: 640,
              marginTop: 6,
              padding: "16px 18px",
              border: "1px solid #e2e5e3",
              display: "grid",
              gap: 12,
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", gap: 14, paddingBottom: 10, borderBottom: "1px solid #e2e5e3" }}>
              <div style={{ flex: 1, display: "grid", gap: 8 }}>
                <Skeleton h={11} w="42%" r={4} />
                <Skeleton h={17} w="74%" r={4} />
                <Skeleton h={10} w="36%" r={4} />
              </div>
              <Skeleton w={52} h={52} r={4} />
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 10 }}>
              <Skeleton h={36} r={4} />
              <Skeleton h={36} r={4} />
              <Skeleton h={36} r={4} />
            </div>
            <div style={{ display: "grid", gap: 8 }}>
              <Skeleton h={13} w="100%" r={4} />
              <Skeleton h={13} w="94%" r={4} />
              <Skeleton h={13} w="98%" r={4} />
              <Skeleton h={13} w="86%" r={4} />
              <Skeleton h={13} w="72%" r={4} />
            </div>
          </div>
        </div>
      )}

      {!loading && error && (
        <div className="cert-scan-error-sheet no-print">
          <p>{error}</p>
          <a
            href={scanUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="cert-scan-deck-btn"
          >
            <LinkIcon size={14} aria-hidden="true" />
            <span>{copy.openTabBtn}</span>
          </a>
        </div>
      )}

      {!loading &&
        pages.map((p) => (
          <div key={p.pageNumber} className="cert-scan-page-block">
            <div
              className="cert-scan-a4-sheet"
              style={{
                aspectRatio:
                  p.width > 0 && p.height > 0 ? `${p.width} / ${p.height}` : "210 / 297",
              }}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={p.objectUrl}
                alt={copy.pageAltFmt(p.pageNumber, pages.length)}
                className="cert-scan-a4-img"
              />
            </div>
            <div className="cert-scan-page-caption no-print">
              {copy.pageFooterFmt(p.pageNumber, pages.length)}
            </div>
          </div>
        ))}
    </section>
  );
}
