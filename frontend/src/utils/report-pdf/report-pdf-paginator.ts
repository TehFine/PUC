import {
  A4_PAGINATOR_SCRIPT,
  A4_REPORT_INNER_HEIGHT_PX,
  A4_REPORT_INNER_WIDTH_PX,
  A4_REPORT_PAD_BOTTOM_PX,
  A4_REPORT_PAD_TOP_PX,
  A4_REPORT_PAD_X_PX,
  A4_REPORT_SHEET_HEIGHT_PX,
  A4_REPORT_SHEET_WIDTH_PX,
} from "@/lib/a4-paginator-script";
import type { ReportBackendType } from "./report-pdf.types";

export {
  A4_REPORT_INNER_HEIGHT_PX,
  A4_REPORT_INNER_WIDTH_PX,
  A4_REPORT_PAD_BOTTOM_PX,
  A4_REPORT_PAD_TOP_PX,
  A4_REPORT_PAD_X_PX,
  A4_REPORT_SHEET_HEIGHT_PX,
  A4_REPORT_SHEET_WIDTH_PX,
};

const A4_SAFETY_PX = 8;
const A4_HEADER_GAP_PX = 16;
const A4_FOOTER_GAP_PX = 14;
const A4_SECTION_GAP_PX = 16;

/**
 * Lọc bớt các cột định danh hộ bị lặp dư thừa khi xuất báo cáo chi tiết của 1 nông hộ đơn lẻ
 * (vì Họ tên chủ hộ, Mã hộ và Thôn/Tổ đã hiển thị nổi bật tại khối định danh đầu tờ A4).
 * Ở chế độ tổng hợp tất cả nông hộ, giữ nguyên 100% các cột để đối chiếu đầy đủ.
 */
export function selectPdfColumns(
  type: ReportBackendType,
  headers: string[],
  rows: string[][],
  isHouseholdDetail: boolean,
): { headers: string[]; rows: string[][] } {
  if (!isHouseholdDetail || type === "household-logbook" || type === "households" || type === "harvest") {
    return { headers, rows };
  }

  const redundantSet = new Set(["mã hộ", "hộ nông dân", "tên chủ hộ", "thôn / tổ", "điện thoại"]);
  const keepIndices: number[] = [];
  headers.forEach((h, idx) => {
    if (!redundantSet.has(h.trim().toLowerCase())) {
      keepIndices.push(idx);
    }
  });

  if (keepIndices.length === headers.length || keepIndices.length === 0) {
    return { headers, rows };
  }

  return {
    headers: keepIndices.map((idx) => headers[idx] ?? ""),
    rows: rows.map((r) => keepIndices.map((idx) => r[idx] ?? "")),
  };
}

function estimateColumnWeight(headerText: string): number {
  const h = headerText.trim().toLowerCase();
  if (h === "mã" || h === "số thửa") return 40;
  if (h === "vàng o" || h.includes("cách ly (ngày)") || h.includes("số hộ")) return 48;
  if (
    h.includes("diện tích") ||
    h.includes("khối lượng") ||
    h.includes("cadimi") ||
    h.includes("dư lượng") ||
    h.includes("chlorpyrifos") ||
    h === "kết quả mrl" ||
    h === "kết quả" ||
    h === "mức độ"
  ) {
    return 54;
  }
  if (h.includes("ngày") || h.includes("thời gian")) return 66;
  if (h === "mã thửa" || h === "người ghi" || h.includes("trạng thái")) return 62;
  if (h === "thôn / tổ" || h === "điện thoại") return 68;
  if (h === "mã minh chứng") return 96;
  if (h === "cccd" || h === "mã mẫu" || h.includes("nhật ký chăm sóc") || h.includes("nhật ký bvtv")) {
    return 68;
  }
  if (
    h === "mã hộ" ||
    h === "mã lô" ||
    h.includes("nhà đóng gói") ||
    h.includes("thị trường") ||
    h.includes("liều lượng") ||
    h.includes("phân loại")
  ) {
    return 82;
  }
  if (
    h.includes("chủ hộ") ||
    h.includes("hộ nông dân") ||
    h.includes("xác minh") ||
    h.includes("minh chứng") ||
    h.includes("cách ly và an toàn") ||
    h.includes("hồ sơ số") ||
    h.includes("hoạt chất") ||
    h.includes("hoạt động")
  ) {
    return 94;
  }
  if (
    h.includes("tên thuốc") ||
    h.includes("đơn vị") ||
    h.includes("tiêu đề") ||
    h.includes("phản hồi") ||
    h.includes("ghi chú")
  ) {
    return 112;
  }
  if (h.includes("công việc và vật tư") || h.includes("chi tiết") || h.includes("khóa tập huấn")) {
    return 190;
  }
  return 84;
}

/**
 * Tính toán độ rộng `<colgroup>` theo tỷ lệ phần trăm chính xác để toàn bộ cột (kể cả STT)
 * luôn nằm trọn trong chiều rộng 744px của tờ giấy A4 dọc mà không bao giờ tràn ngang.
 */
export function buildA4ColgroupHtml(headers: string[]): string {
  const totalCols = headers.length + 1;
  const sttPx = totalCols >= 12 ? 25 : 28;
  const weights = headers.map(estimateColumnWeight);
  const weightSum = weights.reduce((acc, w) => acc + w, 0) || 1;
  const availPx = A4_REPORT_INNER_WIDTH_PX - sttPx;

  const colPcts: string[] = [((sttPx / A4_REPORT_INNER_WIDTH_PX) * 100).toFixed(3)];
  for (const w of weights) {
    const px = (w / weightSum) * availPx;
    colPcts.push(((px / A4_REPORT_INNER_WIDTH_PX) * 100).toFixed(3));
  }

  return `<colgroup>${colPcts.map((pct) => `<col style="width:${pct}%" />`).join("")}</colgroup>`;
}

export function getTableDensityClass(headerCount: number): string {
  const totalCols = headerCount + 1;
  if (totalCols >= 13) return "is-ultra-dense";
  if (totalCols >= 10) return "is-dense";
  return "is-regular";
}

/**
 * CSS nền tảng dùng chung cho mọi báo cáo A4 dọc (210mm x 297mm / 820px x 1160px):
 * - Cố định tỷ lệ 210:297 trên cả Laptop, Mobile (co giãn mượt theo `--a4-scale`) và Bản in PDF.
 * - Vuông cạnh tuyệt đối (`border-radius: 0`) trên tờ A4, thanh công cụ nằm ngoài khung giấy A4.
 */
export function buildSharedA4SheetCss(previewOnly = false): string {
  return `
    @page {
      size: A4 portrait;
      margin: 0;
    }
    * {
      box-sizing: border-box;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    html, body {
      margin: 0;
      padding: 0;
      font-family: "Bai Jamjuree", Arial, Helvetica, sans-serif;
      font-variant-numeric: tabular-nums;
      color: #18181b;
      background: ${previewOnly ? "#f4f5f4" : "#ffffff"};
      font-size: 12px;
      line-height: 1.44;
      -webkit-text-size-adjust: none;
      text-size-adjust: none;
    }
    body {
      padding: ${previewOnly ? "12px 10px 18px" : "18px 14px 36px"};
    }
    .num {
      font-variant-numeric: tabular-nums;
    }
    .print-toolbar {
      width: 100%;
      max-width: ${A4_REPORT_SHEET_WIDTH_PX}px;
      margin: 0 auto 14px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap;
      gap: 10px 14px;
      padding: 10px 14px;
      background: #f8f8f8;
      border: none;
      border-radius: 0;
    }
    .print-toolbar-info {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 6px 10px;
      font-size: 12.5px;
      color: #575752;
      font-weight: 600;
      font-variant-numeric: tabular-nums;
    }
    .print-page-pill {
      display: inline-block;
      padding: 2px 8px;
      border: 1px solid #d4d4d2;
      background: #f7f7f5;
      color: #14372f;
      font-size: 11.5px;
      font-weight: 700;
      font-variant-numeric: tabular-nums;
    }
    .print-live-notice {
      display: none;
      padding: 2px 8px;
      border: 1px solid #d4d4d2;
      background: #f3f7ee;
      color: #15803d;
      font-size: 11.5px;
      font-weight: 600;
    }
    .print-live-notice.is-visible {
      display: inline-block;
    }
    .print-toolbar-actions {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 8px;
    }
    .print-btn {
      padding: 7px 14px;
      border-radius: 0;
      border: 1px solid #14372f;
      background: #14372f;
      color: #ffffff;
      font-family: "Bai Jamjuree", Arial, Helvetica, sans-serif;
      font-weight: 600;
      font-size: 12.5px;
      cursor: pointer;
      outline: none;
    }
    .print-btn.secondary {
      background: #ffffff;
      color: #18181b;
      border-color: #cfcfc9;
    }
    .print-btn.refresh {
      display: none;
      background: #ffffff;
      color: #14372f;
      border-color: #14372f;
    }
    .print-btn.refresh.is-visible {
      display: inline-block;
    }
    .a4-deck {
      position: relative;
      width: 100%;
      max-width: ${A4_REPORT_SHEET_WIDTH_PX}px;
      margin: 0 auto;
      display: flex;
      flex-direction: column;
      gap: ${previewOnly ? "14px" : "22px"};
      touch-action: pan-x pan-y pinch-zoom;
    }
    @media (max-width: 640px) {
      body {
        padding: ${previewOnly ? "8px 6px 12px" : "10px 8px 24px"};
      }
      .a4-deck {
        gap: 12px;
      }
    }
    .a4-page-frame {
      position: relative;
      width: 100%;
      max-width: ${A4_REPORT_SHEET_WIDTH_PX}px;
      aspect-ratio: ${A4_REPORT_SHEET_WIDTH_PX} / ${A4_REPORT_SHEET_HEIGHT_PX};
      overflow: hidden;
      background: #ffffff;
      border: 1px solid #d4d4d2;
      outline: none;
      border-radius: 0;
      box-shadow: 0 2px 6px rgba(15, 23, 42, 0.05), 0 16px 36px -12px rgba(15, 23, 42, 0.11);
    }
    .a4-page-sheet {
      position: absolute;
      top: 0;
      left: 0;
      width: ${A4_REPORT_SHEET_WIDTH_PX}px;
      min-width: ${A4_REPORT_SHEET_WIDTH_PX}px;
      max-width: ${A4_REPORT_SHEET_WIDTH_PX}px;
      height: ${A4_REPORT_SHEET_HEIGHT_PX}px;
      min-height: ${A4_REPORT_SHEET_HEIGHT_PX}px;
      max-height: ${A4_REPORT_SHEET_HEIGHT_PX}px;
      padding: ${A4_REPORT_PAD_TOP_PX}px ${A4_REPORT_PAD_X_PX}px ${A4_REPORT_PAD_BOTTOM_PX}px;
      margin: 0;
      overflow: hidden;
      display: flex;
      flex-direction: column;
      background: #ffffff;
      border: none;
      border-radius: 0;
      transform-origin: top left;
      transform: scale(var(--a4-scale, 1));
      -webkit-text-size-adjust: none;
      text-size-adjust: none;
    }
    .a4-page-sheet *,
    .a4-measure-sandbox * {
      -webkit-text-size-adjust: none;
      text-size-adjust: none;
    }
    .a4-page-body {
      margin-top: 16px;
      margin-bottom: 14px;
      display: flex;
      flex-direction: column;
      gap: 16px;
      flex: 1 1 auto;
      min-height: 0;
    }
    .a4-page-slot {
      min-width: 0;
    }
    .a4-sheet-footer {
      margin-top: auto;
      padding-top: 8px;
      border-top: 1px solid #e4e4df;
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 12px;
      font-size: 10px;
      color: #6b6b66;
      font-variant-numeric: tabular-nums;
      flex-shrink: 0;
    }
    .a4-sheet-footer-left {
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .a4-sheet-footer-page {
      font-weight: 700;
      color: #18181b;
      white-space: nowrap;
      font-variant-numeric: tabular-nums;
    }
    .a4-measure-sandbox {
      position: fixed;
      left: -9999px;
      top: 0;
      width: ${A4_REPORT_INNER_WIDTH_PX}px;
      min-width: ${A4_REPORT_INNER_WIDTH_PX}px;
      max-width: ${A4_REPORT_INNER_WIDTH_PX}px;
      padding: 0;
      margin: 0;
      visibility: hidden;
      pointer-events: none;
      z-index: -1;
    }
    .a4-measure-item {
      width: ${A4_REPORT_INNER_WIDTH_PX}px;
      min-width: ${A4_REPORT_INNER_WIDTH_PX}px;
      max-width: ${A4_REPORT_INNER_WIDTH_PX}px;
    }
    .a4-photo-pair {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 12px;
      margin-bottom: 12px;
      align-items: stretch;
    }
    .a4-photo-pair:last-child {
      margin-bottom: 0;
    }
    @media print {
      html, body {
        background: #ffffff !important;
        margin: 0 !important;
        padding: 0 !important;
      }
      .no-print,
      .print-toolbar,
      .a4-measure-sandbox {
        display: none !important;
      }
      .a4-deck {
        width: 210mm !important;
        max-width: 210mm !important;
        margin: 0 auto !important;
        gap: 0 !important;
      }
      .a4-page-frame {
        position: relative !important;
        width: 210mm !important;
        max-width: 210mm !important;
        height: 296.8mm !important;
        min-height: 296.8mm !important;
        max-height: 296.8mm !important;
        margin: 0 !important;
        aspect-ratio: auto !important;
        overflow: hidden !important;
        border: none !important;
        box-shadow: none !important;
        break-after: page;
        page-break-after: always;
        break-inside: avoid;
        page-break-inside: avoid;
      }
      .a4-page-frame:last-child {
        break-after: auto;
        page-break-after: auto;
      }
      .a4-page-sheet {
        position: absolute !important;
        top: 0 !important;
        left: 0 !important;
        width: ${A4_REPORT_SHEET_WIDTH_PX}px !important;
        min-width: ${A4_REPORT_SHEET_WIDTH_PX}px !important;
        max-width: ${A4_REPORT_SHEET_WIDTH_PX}px !important;
        height: ${A4_REPORT_SHEET_HEIGHT_PX}px !important;
        min-height: ${A4_REPORT_SHEET_HEIGHT_PX}px !important;
        max-height: ${A4_REPORT_SHEET_HEIGHT_PX}px !important;
        padding: ${A4_REPORT_PAD_TOP_PX}px ${A4_REPORT_PAD_X_PX}px ${A4_REPORT_PAD_BOTTOM_PX}px !important;
        overflow: hidden !important;
        transform-origin: top left !important;
        transform: scale(0.967) !important;
        border: none !important;
        box-shadow: none !important;
      }
      .trace-link {
        text-decoration: none !important;
      }
    }
  `;
}

function readActiveCspNonce(): string {
  if (typeof document === "undefined") return "";
  for (const scriptEl of Array.from(document.scripts)) {
    const nonce = scriptEl.nonce;
    if (nonce && /^[A-Za-z0-9+/=_-]{16,128}$/.test(nonce)) {
      return nonce;
    }
  }
  return "";
}

/**
 * Script tự động đo chiều cao DOM thực tế tại đúng lòng giấy A4 (744px x 1090px)
 * và cắt bảng dữ liệu / phụ lục ảnh thành các tờ A4 liên tiếp (Trang 1 / N ... Trang N / N)
 * mà không bao giờ cắt đôi dòng bảng, thẻ ảnh hay khối chữ ký xác nhận.
 *
 * Chuỗi bên trong `<script>...</script>` khớp chính xác byte-for-byte với `A4_PAGINATOR_SCRIPT`
 * đã băm SHA-256 trong CSP `script-src`, đồng thời gắn kèm `nonce` của phiên trang hiện tại nếu có.
 */
export function buildA4PaginatorScript(): string {
  const nonce = readActiveCspNonce();
  const nonceAttr = nonce ? ` nonce="${nonce}"` : "";
  return `<script${nonceAttr}>${A4_PAGINATOR_SCRIPT}</script>`;
}

function measureBoxHeight(el: Element | null): number {
  if (!el) return 0;
  const rect = el.getBoundingClientRect();
  if (rect.height > 0) return Math.ceil(rect.height);
  return el instanceof HTMLElement ? el.offsetHeight || 0 : 0;
}

export function syncA4DocumentScale(doc: Document | null | undefined): void {
  if (!doc) return;
  const deck = doc.getElementById("a4-deck");
  if (!deck || deck.getAttribute("data-printing") === "1") return;
  const width = deck.clientWidth || 0;
  if (width <= 0) return;
  const scale = width >= A4_REPORT_SHEET_WIDTH_PX ? 1 : Number((width / A4_REPORT_SHEET_WIDTH_PX).toFixed(6));
  deck.style.setProperty("--a4-scale", String(scale));
}

function bindA4WindowScaleEvents(doc: Document, deck: HTMLElement): void {
  if (deck.getAttribute("data-scale-bound") === "1") return;
  const win = doc.defaultView;
  if (!win) return;
  deck.setAttribute("data-scale-bound", "1");

  win.addEventListener("resize", () => syncA4DocumentScale(doc));
  win.addEventListener("beforeprint", () => {
    deck.setAttribute("data-printing", "1");
    deck.style.setProperty("--a4-scale", "1");
  });
  win.addEventListener("afterprint", () => {
    deck.removeAttribute("data-printing");
    syncA4DocumentScale(doc);
  });
}

/**
 * Dàn trang trực tiếp trên DOM của `iframe.contentDocument` hoặc cửa sổ `window.open` từ gói mã chính (`'self'`).
 * Đóng vai trò lớp bảo đảm 100% hiển thị ngay cả trên trình duyệt/WebView chặn thực thi script trong `srcDoc`.
 */
export function paginateA4DocumentDom(doc: Document): number | null {
  const deck = doc.getElementById("a4-deck");
  const tplFull = doc.getElementById("tpl-head-full");
  const tplCont = doc.getElementById("tpl-head-cont");
  const tplFoot = doc.getElementById("tpl-foot");
  const secWrap = doc.getElementById("a4-sections");
  if (!deck || !tplFull || !tplCont || !tplFoot || !secWrap) return null;

  const hFull = measureBoxHeight(tplFull) || 58;
  const hCont = measureBoxHeight(tplCont) || 32;
  const hFoot = measureBoxHeight(tplFoot) || 28;

  const budgetFor = (pageIndex: number): number => {
    const headerH = pageIndex === 0 ? hFull : hCont;
    return Math.max(
      240,
      A4_REPORT_INNER_HEIGHT_PX - A4_SAFETY_PX - headerH - A4_HEADER_GAP_PX - A4_FOOTER_GAP_PX - hFoot,
    );
  };

  const pages: Node[][] = [];
  let curSlots: Node[] = [];
  let usedH = 0;

  const flushPage = () => {
    if (curSlots.length > 0) {
      pages.push(curSlots);
      curSlots = [];
      usedH = 0;
    }
  };

  const secNodes = Array.from(secWrap.children);
  for (const sec of secNodes) {
    const kind = sec.getAttribute("data-sec") || "block";
    const forceBreak = sec.getAttribute("data-break-before") === "1";

    if (forceBreak && curSlots.length > 0) {
      flushPage();
    }

    if (kind === "block") {
      let bh = measureBoxHeight(sec);
      if (bh <= 0) {
        if (sec.children.length === 0 && !(sec.textContent ?? "").trim()) continue;
        bh = 96;
      }
      const bBudget = budgetFor(pages.length);
      let bGap = curSlots.length > 0 ? A4_SECTION_GAP_PX : 0;
      if (curSlots.length > 0 && usedH + bGap + bh > bBudget) {
        flushPage();
        bGap = 0;
      }
      curSlots.push(sec.cloneNode(true));
      usedH += bGap + bh;
      continue;
    }

    if (kind === "table") {
      const stripEl = sec.querySelector("[data-sec-strip='1']");
      const tableEl = sec.querySelector("table");
      const tbodyEl = tableEl?.querySelector("tbody") ?? null;
      if (!tableEl || !tbodyEl) continue;

      const theadEl = tableEl.querySelector("thead");
      const colgroupEl = tableEl.querySelector("colgroup");
      const trList = Array.from(tbodyEl.children);
      if (trList.length === 0) continue;

      const stripH = stripEl ? measureBoxHeight(stripEl) + 2 : 0;
      const theadH = theadEl ? measureBoxHeight(theadEl) + 2 : 28;
      const chromeH = stripH + theadH + 2;
      const rowHeights = trList.map((tr) => Math.max(22, measureBoxHeight(tr) || 30));

      let cursor = 0;
      let sliceIdx = 0;
      while (cursor < trList.length) {
        let tBudget = budgetFor(pages.length);
        let tGap = curSlots.length > 0 ? A4_SECTION_GAP_PX : 0;
        let tAvail = tBudget - usedH - tGap;
        const firstNeed = chromeH + rowHeights[cursor];

        if (curSlots.length > 0 && firstNeed > tAvail) {
          flushPage();
          tBudget = budgetFor(pages.length);
          tGap = 0;
          tAvail = tBudget;
        }

        let end = cursor + 1;
        let accH = chromeH + rowHeights[cursor];
        while (end < trList.length) {
          if (accH + rowHeights[end] > tAvail) break;
          accH += rowHeights[end];
          end += 1;
        }

        const sliceWrap = doc.createElement("section");
        sliceWrap.className = (sec as HTMLElement).className;
        if (stripEl) {
          const clonedStrip = stripEl.cloneNode(true) as HTMLElement;
          if (sliceIdx > 0) {
            const leftTitleEl = clonedStrip.querySelector("[data-strip-title='1']");
            const contTitle = stripEl.getAttribute("data-cont-title") || "";
            if (leftTitleEl && contTitle) {
              leftTitleEl.textContent = contTitle;
            }
          }
          sliceWrap.appendChild(clonedStrip);
        }

        const clonedTable = doc.createElement("table");
        clonedTable.className = tableEl.className;
        if (colgroupEl) clonedTable.appendChild(colgroupEl.cloneNode(true));
        if (theadEl) clonedTable.appendChild(theadEl.cloneNode(true));
        const newTbody = doc.createElement("tbody");
        for (let r = cursor; r < end; r += 1) {
          newTbody.appendChild(trList[r].cloneNode(true));
        }
        clonedTable.appendChild(newTbody);
        sliceWrap.appendChild(clonedTable);

        curSlots.push(sliceWrap);
        usedH += tGap + accH;
        cursor = end;
        sliceIdx += 1;

        if (cursor < trList.length) {
          flushPage();
        }
      }
      continue;
    }

    if (kind === "photo-grid") {
      const pStripEl = sec.querySelector("[data-sec-strip='1']");
      const pSubEl = sec.querySelector("[data-photo-subhead='1']");
      const pairList = Array.from(sec.querySelectorAll("[data-photo-pair='1']"));
      if (pairList.length === 0) continue;

      const pStripH = pStripEl ? measureBoxHeight(pStripEl) + 4 : 0;
      const pSubH = pSubEl ? measureBoxHeight(pSubEl) + 6 : 0;
      const pChromeBase = pStripH + pSubH + 2;
      const pairHeights = pairList.map((pair) => Math.max(180, measureBoxHeight(pair) || 280));

      let pCursor = 0;
      let pSliceIdx = 0;
      while (pCursor < pairList.length) {
        let pBudget = budgetFor(pages.length);
        let pGap = curSlots.length > 0 ? A4_SECTION_GAP_PX : 0;
        let pAvail = pBudget - usedH - pGap;
        const pNeed = pChromeBase + pairHeights[pCursor];

        if (curSlots.length > 0 && pNeed > pAvail) {
          flushPage();
          pBudget = budgetFor(pages.length);
          pGap = 0;
          pAvail = pBudget;
        }

        let pEnd = pCursor + 1;
        let pAccH = pChromeBase + pairHeights[pCursor];
        while (pEnd < pairList.length) {
          if (pAccH + 12 + pairHeights[pEnd] > pAvail) break;
          pAccH += 12 + pairHeights[pEnd];
          pEnd += 1;
        }

        const pWrap = doc.createElement("section");
        pWrap.className = (sec as HTMLElement).className;
        if (pStripEl) {
          const cPStrip = pStripEl.cloneNode(true) as HTMLElement;
          if (pSliceIdx > 0) {
            const pTitleEl = cPStrip.querySelector("[data-strip-title='1']");
            const pContTitle = pStripEl.getAttribute("data-cont-title") || "";
            if (pTitleEl && pContTitle) {
              pTitleEl.textContent = pContTitle;
            }
          }
          pWrap.appendChild(cPStrip);
        }
        if (pSubEl) {
          const cPSub = pSubEl.cloneNode(true) as HTMLElement;
          if (pSliceIdx > 0) {
            const subCont = pSubEl.getAttribute("data-cont-subhead") || "";
            if (subCont) cPSub.textContent = subCont;
          }
          pWrap.appendChild(cPSub);
        }
        for (let pIdx = pCursor; pIdx < pEnd; pIdx += 1) {
          pWrap.appendChild(pairList[pIdx].cloneNode(true));
        }

        curSlots.push(pWrap);
        usedH += pGap + pAccH;
        pCursor = pEnd;
        pSliceIdx += 1;

        if (pCursor < pairList.length) {
          flushPage();
        }
      }
    }
  }

  if (curSlots.length > 0) {
    pages.push(curSlots);
  }
  if (pages.length === 0) {
    pages.push([]);
  }

  deck.textContent = "";
  const totalPages = pages.length;
  for (let pg = 0; pg < totalPages; pg += 1) {
    const frame = doc.createElement("div");
    frame.className = "a4-page-frame";

    const sheet = doc.createElement("article");
    sheet.className = "a4-page-sheet";

    const headNode = (pg === 0 ? tplFull : tplCont).cloneNode(true) as HTMLElement;
    headNode.removeAttribute("id");
    sheet.appendChild(headNode);

    const bodyNode = doc.createElement("div");
    bodyNode.className = "a4-page-body";
    for (const slotItem of pages[pg]) {
      const slotWrap = doc.createElement("div");
      slotWrap.className = "a4-page-slot";
      slotWrap.appendChild(slotItem);
      bodyNode.appendChild(slotWrap);
    }
    sheet.appendChild(bodyNode);

    const foot = tplFoot.cloneNode(true) as HTMLElement;
    foot.removeAttribute("id");
    const pgEl = foot.querySelector("[data-page-slot='1']");
    if (pgEl) {
      pgEl.textContent = `Trang ${pg + 1} / ${totalPages}`;
    }
    sheet.appendChild(foot);

    frame.appendChild(sheet);
    deck.appendChild(frame);
  }

  deck.setAttribute("data-paginated", String(totalPages));
  const badgeEl = doc.getElementById("report-page-count-badge");
  if (badgeEl) {
    badgeEl.textContent = `${totalPages} trang A4`;
  }
  bindA4WindowScaleEvents(doc, deck);
  syncA4DocumentScale(doc);
  return totalPages;
}

/**
 * Bảo đảm tài liệu báo cáo A4 luôn được dàn trang và cập nhật tỷ lệ `--a4-scale`:
 * - Nếu script nội tuyến trong tài liệu đã chạy, chỉ đồng bộ lại tỷ lệ và đọc tổng số trang.
 * - Nếu chưa có trang nào trong `#a4-deck`, dàn trang trực tiếp từ luồng cha ngay lập tức và tinh chỉnh lại sau khi phông chữ/ảnh nạp xong.
 */
export function ensureA4DocumentPaginated(
  doc: Document | null | undefined,
  onMetrics?: (pageCount: number) => void,
): number | null {
  if (!doc) return null;
  const deck = doc.getElementById("a4-deck");
  if (!deck) return null;

  const existingCount = deck.querySelectorAll(".a4-page-frame").length;
  if (existingCount > 0) {
    bindA4WindowScaleEvents(doc, deck);
    syncA4DocumentScale(doc);
    if (typeof requestAnimationFrame === "function") {
      requestAnimationFrame(() => syncA4DocumentScale(doc));
    }
    onMetrics?.(existingCount);
    return existingCount;
  }

  const initialCount = paginateA4DocumentDom(doc);
  if (initialCount && initialCount > 0) {
    onMetrics?.(initialCount);
  }

  const fontReady = doc.fonts?.ready
    ? Promise.race([doc.fonts.ready, new Promise((resolve) => setTimeout(resolve, 1500))])
    : Promise.resolve();
  const sandboxImgs = Array.from(doc.querySelectorAll<HTMLImageElement>("#a4-sandbox img"));
  const imgReady =
    sandboxImgs.length > 0
      ? Promise.race([
          Promise.all(
            sandboxImgs.map((img) => {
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
          new Promise((resolve) => setTimeout(resolve, 3500)),
        ])
      : Promise.resolve();

  const readyPromise = Promise.all([fontReady, imgReady]).then(() => {
    if (!doc.getElementById("a4-deck")) return;
    const settledCount = paginateA4DocumentDom(doc);
    if (settledCount && settledCount > 0) {
      onMetrics?.(settledCount);
    }
  });

  const win = doc.defaultView as (Window & {
    __pucRepaginate?: () => void;
    __pucPaginateReady?: Promise<void>;
  }) | null;
  if (win) {
    if (typeof win.__pucRepaginate !== "function") {
      win.__pucRepaginate = () => {
        const nextCount = paginateA4DocumentDom(doc);
        if (nextCount && nextCount > 0) {
          onMetrics?.(nextCount);
        }
      };
    }
    if (!win.__pucPaginateReady) {
      win.__pucPaginateReady = readyPromise;
    }
  }

  return initialCount;
}

export function chunkPhotosIntoPairs<T>(items: T[]): T[][] {
  const pairs: T[][] = [];
  for (let i = 0; i < items.length; i += 2) {
    pairs.push(items.slice(i, i + 2));
  }
  return pairs;
}
