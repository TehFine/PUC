/*
 * Hằng số kích thước tờ giấy ISO A4 dọc (210mm x 297mm -> tỷ lệ 210:297 = 820px x 1160px)
 * và mã nguồn script tự động cắt bảng dữ liệu / phụ lục ảnh thành các tờ A4 liên tiếp.
 *
 * Mô-đun thuần (không dùng alias đường dẫn, không gọi API trình duyệt ở mức nạp mô-đun):
 * được dùng chung bởi `next.config.ts` (tính mã băm SHA-256 đưa vào CSP `script-src` trên production)
 * và `src/utils/report-pdf/report-pdf-paginator.ts` (nhúng vào tài liệu xem trước `srcDoc` / cửa sổ in A4).
 */

export const A4_REPORT_SHEET_WIDTH_PX = 820;
export const A4_REPORT_SHEET_HEIGHT_PX = 1160;
export const A4_REPORT_PAD_X_PX = 38;
export const A4_REPORT_PAD_TOP_PX = 38;
export const A4_REPORT_PAD_BOTTOM_PX = 32;
export const A4_REPORT_INNER_WIDTH_PX = A4_REPORT_SHEET_WIDTH_PX - A4_REPORT_PAD_X_PX * 2; // 744px
export const A4_REPORT_INNER_HEIGHT_PX =
  A4_REPORT_SHEET_HEIGHT_PX - A4_REPORT_PAD_TOP_PX - A4_REPORT_PAD_BOTTOM_PX; // 1090px

export const A4_PAGINATOR_SCRIPT = `(function() {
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

  function notifyParentMetrics(totalPages) {
    try {
      if (window.parent && window.parent !== window) {
        var targetOrigin =
          typeof window.origin === "string" &&
          window.origin !== "null" &&
          window.origin.indexOf("http") === 0
            ? window.origin
            : "/";
        window.parent.postMessage(
          { type: "puc:a4-preview-metrics", pageCount: totalPages },
          targetOrigin
        );
      }
    } catch (e) {}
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
        if (bh <= 0) {
          if (!sec.children.length && !(sec.textContent || "").trim()) continue;
          bh = 96;
        }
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

    deck.setAttribute("data-paginated", String(totalPages));
    var badgeEl = document.getElementById("report-page-count-badge");
    if (badgeEl) {
      badgeEl.textContent = String(totalPages) + " trang A4";
    }
    updateScale();
    notifyParentMetrics(totalPages);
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

  paginateAll();
  if (typeof requestAnimationFrame === "function") {
    requestAnimationFrame(function() {
      updateScale();
    });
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
})();`;
