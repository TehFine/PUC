import type { ReportBackendType } from "./report-pdf.types";

/**
 * Kích thước chuẩn tờ giấy ISO A4 dọc (210mm x 297mm -> tỷ lệ 210:297 = 820px x 1160px).
 * Lề trong 38px trái/phải -> lòng trang rộng đúng 744px; lề trên 38px, dưới 32px -> lòng cao 1090px.
 */
export const A4_REPORT_SHEET_WIDTH_PX = 820;
export const A4_REPORT_SHEET_HEIGHT_PX = 1160;
export const A4_REPORT_PAD_X_PX = 38;
export const A4_REPORT_PAD_TOP_PX = 38;
export const A4_REPORT_PAD_BOTTOM_PX = 32;
export const A4_REPORT_INNER_WIDTH_PX = A4_REPORT_SHEET_WIDTH_PX - A4_REPORT_PAD_X_PX * 2; // 744px
export const A4_REPORT_INNER_HEIGHT_PX =
  A4_REPORT_SHEET_HEIGHT_PX - A4_REPORT_PAD_TOP_PX - A4_REPORT_PAD_BOTTOM_PX; // 1090px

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
      background: ${previewOnly ? "#e9ecea" : "#efefec"};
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
      background: #ffffff;
      border: 1px solid #d4d4d2;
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

/**
 * Script tự động đo chiều cao DOM thực tế tại đúng lòng giấy A4 (744px x 1090px)
 * và cắt bảng dữ liệu / phụ lục ảnh thành các tờ A4 liên tiếp (Trang 1 / N ... Trang N / N)
 * mà không bao giờ cắt đôi dòng bảng, thẻ ảnh hay khối chữ ký xác nhận.
 */
export function buildA4PaginatorScript(): string {
  return `<script>
(function() {
  var SHEET_W = ${A4_REPORT_SHEET_WIDTH_PX};
  var INNER_H = ${A4_REPORT_INNER_HEIGHT_PX};
  var SAFETY_PX = 8;
  var HEADER_GAP = 16;
  var FOOTER_GAP = 14;
  var SECTION_GAP = 16;
  var printing = false;

  function boxH(el) {
    if (!el) return 0;
    var r = el.getBoundingClientRect();
    return r.height > 0 ? Math.ceil(r.height) : (el.offsetHeight || 0);
  }

  function updateScale() {
    var deck = document.getElementById("a4-deck");
    if (!deck || printing) return;
    var w = deck.clientWidth || 0;
    if (w <= 0) return;
    var sc = w >= SHEET_W ? 1 : Number((w / SHEET_W).toFixed(6));
    deck.style.setProperty("--a4-scale", String(sc));
  }

  function buildFooter(tplFoot, pageIdx, totalPages) {
    var foot = tplFoot.cloneNode(true);
    foot.removeAttribute("id");
    var pgEl = foot.querySelector("[data-page-slot='1']");
    if (pgEl) {
      pgEl.textContent = "Trang " + String(pageIdx + 1) + " / " + String(totalPages);
    }
    return foot;
  }

  function paginateAll() {
    var deck = document.getElementById("a4-deck");
    var tplFull = document.getElementById("tpl-head-full");
    var tplCont = document.getElementById("tpl-head-cont");
    var tplFoot = document.getElementById("tpl-foot");
    var secWrap = document.getElementById("a4-sections");
    if (!deck || !tplFull || !tplCont || !tplFoot || !secWrap) return;

    var hFull = boxH(tplFull) || 58;
    var hCont = boxH(tplCont) || 32;
    var hFoot = boxH(tplFoot) || 28;

    function budgetFor(pageIndex) {
      var hh = pageIndex === 0 ? hFull : hCont;
      return Math.max(240, INNER_H - SAFETY_PX - hh - HEADER_GAP - FOOTER_GAP - hFoot);
    }

    var pages = [];
    var curSlots = [];
    var usedH = 0;

    function flushPage() {
      if (curSlots.length > 0) {
        pages.push(curSlots);
        curSlots = [];
        usedH = 0;
      }
    }

    var secNodes = Array.prototype.slice.call(secWrap.children);
    for (var s = 0; s < secNodes.length; s++) {
      var sec = secNodes[s];
      var kind = sec.getAttribute("data-sec") || "block";
      var forceBreak = sec.getAttribute("data-break-before") === "1";

      if (forceBreak && curSlots.length > 0) {
        flushPage();
      }

      if (kind === "block") {
        var bh = boxH(sec);
        if (bh <= 0) continue;
        var bBudget = budgetFor(pages.length);
        var bGap = curSlots.length > 0 ? SECTION_GAP : 0;
        if (curSlots.length > 0 && usedH + bGap + bh > bBudget) {
          flushPage();
          bGap = 0;
        }
        curSlots.push(sec.cloneNode(true));
        usedH += bGap + bh;
        continue;
      }

      if (kind === "table") {
        var stripEl = sec.querySelector("[data-sec-strip='1']");
        var tableEl = sec.querySelector("table");
        var tbodyEl = tableEl ? tableEl.querySelector("tbody") : null;
        if (!tableEl || !tbodyEl) continue;

        var theadEl = tableEl.querySelector("thead");
        var colgroupEl = tableEl.querySelector("colgroup");
        var trList = Array.prototype.slice.call(tbodyEl.children);
        if (trList.length === 0) continue;

        var stripH = stripEl ? boxH(stripEl) + 2 : 0;
        var theadH = theadEl ? boxH(theadEl) + 2 : 28;
        var chromeH = stripH + theadH + 2;
        var rowHeights = trList.map(function(tr) {
          return Math.max(22, boxH(tr) || 30);
        });

        var cursor = 0;
        var sliceIdx = 0;
        while (cursor < trList.length) {
          var tBudget = budgetFor(pages.length);
          var tGap = curSlots.length > 0 ? SECTION_GAP : 0;
          var tAvail = tBudget - usedH - tGap;
          var firstNeed = chromeH + rowHeights[cursor];

          if (curSlots.length > 0 && firstNeed > tAvail) {
            flushPage();
            tBudget = budgetFor(pages.length);
            tGap = 0;
            tAvail = tBudget;
          }

          var end = cursor + 1;
          var accH = chromeH + rowHeights[cursor];
          while (end < trList.length) {
            if (accH + rowHeights[end] > tAvail) break;
            accH += rowHeights[end];
            end++;
          }

          var sliceWrap = document.createElement("section");
          sliceWrap.className = sec.className;
          if (stripEl) {
            var clonedStrip = stripEl.cloneNode(true);
            if (sliceIdx > 0) {
              var leftTitleEl = clonedStrip.querySelector("[data-strip-title='1']");
              var contTitle = stripEl.getAttribute("data-cont-title") || "";
              if (leftTitleEl && contTitle) {
                leftTitleEl.textContent = contTitle;
              }
            }
            sliceWrap.appendChild(clonedStrip);
          }

          var clonedTable = document.createElement("table");
          clonedTable.className = tableEl.className;
          if (colgroupEl) clonedTable.appendChild(colgroupEl.cloneNode(true));
          if (theadEl) clonedTable.appendChild(theadEl.cloneNode(true));
          var newTbody = document.createElement("tbody");
          for (var r = cursor; r < end; r++) {
            newTbody.appendChild(trList[r].cloneNode(true));
          }
          clonedTable.appendChild(newTbody);
          sliceWrap.appendChild(clonedTable);

          curSlots.push(sliceWrap);
          usedH += tGap + accH;
          cursor = end;
          sliceIdx++;

          if (cursor < trList.length) {
            flushPage();
          }
        }
        continue;
      }

      if (kind === "photo-grid") {
        var pStripEl = sec.querySelector("[data-sec-strip='1']");
        var pSubEl = sec.querySelector("[data-photo-subhead='1']");
        var pairList = Array.prototype.slice.call(sec.querySelectorAll("[data-photo-pair='1']"));
        if (pairList.length === 0) continue;

        var pStripH = pStripEl ? boxH(pStripEl) + 4 : 0;
        var pSubH = pSubEl ? boxH(pSubEl) + 6 : 0;
        var pChromeBase = pStripH + pSubH + 2;
        var pairHeights = pairList.map(function(pair) {
          return Math.max(180, boxH(pair) || 280);
        });

        var pCursor = 0;
        var pSliceIdx = 0;
        while (pCursor < pairList.length) {
          var pBudget = budgetFor(pages.length);
          var pGap = curSlots.length > 0 ? SECTION_GAP : 0;
          var pAvail = pBudget - usedH - pGap;
          var pNeed = pChromeBase + pairHeights[pCursor];

          if (curSlots.length > 0 && pNeed > pAvail) {
            flushPage();
            pBudget = budgetFor(pages.length);
            pGap = 0;
            pAvail = pBudget;
          }

          var pEnd = pCursor + 1;
          var pAccH = pChromeBase + pairHeights[pCursor];
          while (pEnd < pairList.length) {
            if (pAccH + 12 + pairHeights[pEnd] > pAvail) break;
            pAccH += 12 + pairHeights[pEnd];
            pEnd++;
          }

          var pWrap = document.createElement("section");
          pWrap.className = sec.className;
          if (pStripEl) {
            var cPStrip = pStripEl.cloneNode(true);
            if (pSliceIdx > 0) {
              var pTitleEl = cPStrip.querySelector("[data-strip-title='1']");
              var pContTitle = pStripEl.getAttribute("data-cont-title") || "";
              if (pTitleEl && pContTitle) {
                pTitleEl.textContent = pContTitle;
              }
            }
            pWrap.appendChild(cPStrip);
          }
          if (pSubEl) {
            var cPSub = pSubEl.cloneNode(true);
            if (pSliceIdx > 0) {
              var subCont = pSubEl.getAttribute("data-cont-subhead") || "";
              if (subCont) cPSub.textContent = subCont;
            }
            pWrap.appendChild(cPSub);
          }
          for (var pIdx = pCursor; pIdx < pEnd; pIdx++) {
            pWrap.appendChild(pairList[pIdx].cloneNode(true));
          }

          curSlots.push(pWrap);
          usedH += pGap + pAccH;
          pCursor = pEnd;
          pSliceIdx++;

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

    deck.innerHTML = "";
    var totalPages = pages.length;
    for (var pg = 0; pg < totalPages; pg++) {
      var frame = document.createElement("div");
      frame.className = "a4-page-frame";

      var sheet = document.createElement("article");
      sheet.className = "a4-page-sheet";

      var headNode = (pg === 0 ? tplFull : tplCont).cloneNode(true);
      headNode.removeAttribute("id");
      sheet.appendChild(headNode);

      var bodyNode = document.createElement("div");
      bodyNode.className = "a4-page-body";
      var slotItems = pages[pg];
      for (var k = 0; k < slotItems.length; k++) {
        var slotWrap = document.createElement("div");
        slotWrap.className = "a4-page-slot";
        slotWrap.appendChild(slotItems[k]);
        bodyNode.appendChild(slotWrap);
      }
      sheet.appendChild(bodyNode);
      sheet.appendChild(buildFooter(tplFoot, pg, totalPages));

      frame.appendChild(sheet);
      deck.appendChild(frame);
    }

    var badgeEl = document.getElementById("report-page-count-badge");
    if (badgeEl) {
      badgeEl.textContent = String(totalPages) + " trang A4";
    }
    updateScale();

    try {
      if (window.parent && window.parent !== window) {
        window.parent.postMessage(
          { type: "puc:a4-preview-metrics", pageCount: totalPages },
          window.location.origin
        );
      }
    } catch (e) {}
  }

  function waitImagesAndFonts() {
    var fontP = (document.fonts && document.fonts.ready)
      ? Promise.race([document.fonts.ready, new Promise(function(r) { setTimeout(r, 1500); })])
      : Promise.resolve();
    var imgs = Array.prototype.slice.call(document.querySelectorAll("#a4-sandbox img"));
    var imgP = imgs.length > 0
      ? Promise.race([
          Promise.all(imgs.map(function(img) {
            if (img.complete && img.naturalWidth > 0) return Promise.resolve();
            if (typeof img.decode === "function") {
              return img.decode().catch(function() {});
            }
            return new Promise(function(r) {
              img.addEventListener("load", r, { once: true });
              img.addEventListener("error", r, { once: true });
            });
          })),
          new Promise(function(r) { setTimeout(r, 3500); })
        ])
      : Promise.resolve();
    return Promise.all([fontP, imgP]);
  }

  window.__pucRepaginate = paginateAll;
  window.__pucPaginateReady = waitImagesAndFonts().then(function() {
    paginateAll();
    return new Promise(function(r) { setTimeout(r, 60); });
  });

  window.addEventListener("resize", updateScale);
  window.addEventListener("beforeprint", function() {
    printing = true;
    var deck = document.getElementById("a4-deck");
    if (deck) deck.style.setProperty("--a4-scale", "1");
  });
  window.addEventListener("afterprint", function() {
    printing = false;
    updateScale();
  });

  if (typeof BroadcastChannel !== "undefined") {
    try {
      var bc = new BroadcastChannel("puc:data-sync");
      bc.addEventListener("message", function() {
        var notice = document.getElementById("report-live-notice");
        var refreshBtn = document.getElementById("report-btn-refresh");
        if (notice) notice.classList.add("is-visible");
        if (refreshBtn && typeof window.__pucRefreshReport === "function") {
          refreshBtn.classList.add("is-visible");
        }
      });
    } catch (e) {}
  }
})();
</script>`;
}

export function chunkPhotosIntoPairs<T>(items: T[]): T[][] {
  const pairs: T[][] = [];
  for (let i = 0; i < items.length; i += 2) {
    pairs.push(items.slice(i, i + 2));
  }
  return pairs;
}

