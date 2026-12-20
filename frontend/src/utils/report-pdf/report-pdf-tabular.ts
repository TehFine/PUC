import { buildCultivationLogbookDossierHtml } from "./report-pdf-logbook";
import {
  buildQrDataUrl,
  collectSelfHostedFontCss,
  escapeHtml,
  formatIsoToVn,
  normalizeReportAdminText,
  prepareEvidencePhotos,
  printHtmlViaHiddenIframe,
  renderCellHtml,
  sanitizeTracePath,
  truncateText,
  updatePrintWindowStatus,
  waitForDocumentAssetsReady,
} from "./report-pdf-media";
import {
  buildA4ColgroupHtml,
  buildA4PaginatorScript,
  buildSharedA4SheetCss,
  chunkPhotosIntoPairs,
  ensureA4DocumentPaginated,
  getTableDensityClass,
  selectPdfColumns,
} from "./report-pdf-paginator";
import type {
  PreparedPhoto,
  PrintableReportContextMeta,
  PrintableReportDocSpec,
  PrintableReportRenderOptions,
  ReportDataPayload,
  ReportVideoOnlyEvidenceItem,
} from "./report-pdf.types";

function buildPhotoAppendixCardHtml(photo: PreparedPhoto): string {
  const isVerified =
    photo.verificationLabel.startsWith("HTX") || photo.verificationLabel.startsWith("Đạt");
  const verifyClass = isVerified ? "status-verified" : "status-declared";
  const detailLine = photo.detailSummary ? truncateText(photo.detailSummary, 135) : "";

  const mediaHtml = photo.failed
    ? `<div class="photo-fallback">Không tải được tệp ảnh gốc trên thiết bị này (${escapeHtml(photo.refCode)})</div>`
    : `<img src="${escapeHtml(photo.resolvedSrc)}" alt="${escapeHtml(`${photo.refCode} - ${photo.activityTitle}`)}" />`;

  return `<article class="evidence-card">
    <div class="evidence-card-head">
      <span class="evidence-ref">${escapeHtml(photo.refCode)}</span>
      <span class="evidence-date">Ngày ${escapeHtml(photo.date || "-")}, Thửa ${escapeHtml(photo.plotCode || "-")}</span>
    </div>
    <div class="evidence-frame">
      ${mediaHtml}
    </div>
    <div class="evidence-meta">
      <div class="evidence-activity">${escapeHtml(photo.activityTitle)}</div>
      ${detailLine ? `<div class="evidence-detail">${escapeHtml(detailLine)}</div>` : ""}
      <div class="evidence-row"><strong>Phân loại:</strong> ${escapeHtml(photo.categoryLabel)}</div>
      <div class="evidence-row"><strong>Định vị:</strong> ${escapeHtml(photo.gpsStatusLabel)}</div>
      <div class="evidence-row"><strong>Đối soát:</strong> <span class="${verifyClass}">${escapeHtml(photo.verificationLabel)}</span></div>
    </div>
  </article>`;
}

function buildPhotoPairsHtml(photos: PreparedPhoto[]): string {
  return chunkPhotosIntoPairs(photos)
    .map(
      (pair) =>
        `<div class="a4-photo-pair" data-photo-pair="1">${pair.map(buildPhotoAppendixCardHtml).join("")}</div>`,
    )
    .join("");
}

function buildTabularVideoOnlySectionHtml(
  items: ReportVideoOnlyEvidenceItem[],
  hasPhotoAppendix: boolean,
  subIdx: string,
): string {
  const baseTitle = hasPhotoAppendix
    ? `${subIdx} Danh mục mục nông hộ quay video minh chứng`
    : "Phần II. Phụ lục xác nhận video minh chứng thực địa";
  const contTitle = `${baseTitle} (tiếp theo)`;

  const rowsHtml = items
    .map((v, idx) => {
      const isVerified =
        v.verificationLabel.startsWith("HTX") || v.verificationLabel.startsWith("Đạt");
      const verifyClass = isVerified ? "status-verified" : "status-declared";
      const detailLine = v.detailSummary ? truncateText(v.detailSummary, 140) : "";
      const noteText =
        v.videoCount > 1
          ? `Nông hộ đã quay ${v.videoCount} video minh chứng`
          : "Nông hộ đã quay video minh chứng";
      return `<tr>
        <td class="col-stt">${idx + 1}</td>
        <td class="num">${escapeHtml(v.date || "-")}</td>
        <td class="num">${escapeHtml(v.plotCode || "-")}</td>
        <td>
          <strong>${escapeHtml(v.activityTitle)}</strong>
          ${detailLine ? `<div class="video-sub-note">${escapeHtml(detailLine)}</div>` : ""}
        </td>
        <td>
          <span class="${verifyClass}">${escapeHtml(v.verificationLabel)}</span>
          <div class="video-sub-note">${escapeHtml(v.gpsStatusLabel)}</div>
        </td>
        <td>
          <strong class="video-proof-note">${escapeHtml(noteText)}</strong>
          <div class="video-sub-note">Video lưu trên hồ sơ số</div>
        </td>
      </tr>`;
    })
    .join("");

  return `<section class="tab-ledger-sec" data-sec="table">
    <div class="part-heading-bar" data-sec-strip="1" data-cont-title="${escapeHtml(contTitle)}">
      <h2 class="part-heading" data-strip-title="1">${escapeHtml(baseTitle)}</h2>
      <span class="part-sub">${items.length} mục video minh chứng</span>
    </div>
    <table class="data-table is-regular">
      <colgroup>
        <col style="width:4.5%" />
        <col style="width:12.5%" />
        <col style="width:11%" />
        <col style="width:33%" />
        <col style="width:18%" />
        <col style="width:21%" />
      </colgroup>
      <thead>
        <tr>
          <th class="col-stt">STT</th>
          <th>Ngày ghi nhận</th>
          <th>Mã thửa</th>
          <th>Nội dung thực hiện</th>
          <th>Định vị và đối soát</th>
          <th>Ghi nhận minh chứng</th>
        </tr>
      </thead>
      <tbody>${rowsHtml}</tbody>
    </table>
  </section>
  <section data-sec="block">
    <p class="appendix-note">Ghi chú: Tệp video minh chứng không thể in thành hình ảnh tĩnh trên báo cáo giấy; video gốc được lưu trữ nguyên vẹn trên hệ thống điện tử để tra cứu đối chiếu trực tiếp.</p>
  </section>`;
}

export function buildTabularManagementReportHtml(
  report: PrintableReportDocSpec,
  data: ReportDataPayload,
  meta: PrintableReportContextMeta,
  preparedPhotos: PreparedPhoto[],
  qrDataUrl: string | null,
  options?: PrintableReportRenderOptions,
): string {
  const previewOnly = Boolean(options?.previewOnly);
  const origin = typeof window !== "undefined" ? window.location.origin : "https://htxcune.com";
  const fontFaceCss = collectSelfHostedFontCss();
  const now = new Date();
  const day = String(now.getDate()).padStart(2, "0");
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const year = now.getFullYear();
  const hours = String(now.getHours()).padStart(2, "0");
  const minutes = String(now.getMinutes()).padStart(2, "0");
  const exportedAtLabel = `${hours}:${minutes} ngày ${day}/${month}/${year}`;

  const isHouseholdDetail = data.mode === "household_detail" && Boolean(data.householdMeta);
  const hh = data.householdMeta ?? null;
  const coop = data.coopMeta ?? null;

  const dateRangeLabel =
    meta.from && meta.to
      ? `Từ ngày ${formatIsoToVn(meta.from)} đến ngày ${formatIsoToVn(meta.to)}`
      : meta.from
        ? `Từ ngày ${formatIsoToVn(meta.from)} đến nay`
        : meta.to
          ? `Tính đến ngày ${formatIsoToVn(meta.to)}`
          : "Toàn bộ thời gian canh tác";

  const coopLegalRaw =
    hh?.coopLegalName ||
    coop?.coopLegalName ||
    "Hợp tác xã Kinh doanh - Dịch vụ Tổng hợp Cư Né";
  const coopUpperName = coopLegalRaw.toUpperCase();
  const coopSubLine = normalizeReportAdminText(
    hh?.coopAddress || coop?.coopAddress || "Xã Krông Búk, Tỉnh Đắk Lắk",
  );

  const pdfTable = selectPdfColumns(data.type, data.headers, data.rows, isHouseholdDetail);
  const colgroupHtml = buildA4ColgroupHtml(pdfTable.headers);
  const densityClass = getTableDensityClass(pdfTable.headers.length);

  const theadHtml = pdfTable.headers.map((h) => `<th>${escapeHtml(h)}</th>`).join("");
  const tbodyHtml =
    pdfTable.rows.length === 0
      ? `<tr><td colspan="${pdfTable.headers.length + 1}" class="empty-cell">Chưa có dữ liệu phù hợp trong khoảng thời gian đã chọn.</td></tr>`
      : pdfTable.rows
        .map(
          (row, idx) =>
            `<tr><td class="col-stt">${idx + 1}</td>${row
              .map((cell) => `<td>${renderCellHtml(cell, origin)}</td>`)
              .join("")}</tr>`,
        )
        .join("");

  const stats = data.summaryStats;
  const statsStripHtml = stats
    ? `<section class="stats-strip" data-sec="block">
        <div class="stat-cell">
          <span class="stat-label">Tổng mục thực tế</span>
          <strong class="stat-val">${stats.totalRecords}</strong>
        </div>
        <div class="stat-cell">
          <span class="stat-label">HTX đã xác minh</span>
          <strong class="stat-val status-verified">${stats.verifiedCount}</strong>
        </div>
        <div class="stat-cell">
          <span class="stat-label">Nông hộ tự khai báo</span>
          <strong class="stat-val">${stats.selfDeclaredCount}</strong>
        </div>
        <div class="stat-cell">
          <span class="stat-label">Khớp tọa độ GPS vườn</span>
          <strong class="stat-val">${stats.gpsVerifiedCount}</strong>
        </div>
        <div class="stat-cell">
          <span class="stat-label">${stats.fieldPhotoCount === 0 && stats.videoCount > 0 ? "Minh chứng thực địa" : "Ảnh hiện trường"}</span>
          <strong class="stat-val">${stats.fieldPhotoCount === 0 && stats.videoCount > 0 ? `${stats.videoCount} video` : `${stats.fieldPhotoCount}${stats.videoCount > 0 ? ` (${stats.videoCount} video)` : ""}`}</strong>
        </div>
        ${stats.invoicePhotoCount > 0
      ? `<div class="stat-cell">
                 <span class="stat-label">Chứng từ vật tư</span>
                 <strong class="stat-val">${stats.invoicePhotoCount}</strong>
               </div>`
      : ""
    }
      </section>`
    : coop && !hh
      ? `<section class="stats-strip" data-sec="block">
          <div class="stat-cell">
            <span class="stat-label">Nông hộ trong phạm vi</span>
            <strong class="stat-val">${coop.activeHouseholdCount} hộ</strong>
          </div>
          <div class="stat-cell">
            <span class="stat-label">Tổng thửa thực tế</span>
            <strong class="stat-val">${coop.totalPlotCount} thửa</strong>
          </div>
          <div class="stat-cell">
            <span class="stat-label">Tổng diện tích thực tế</span>
            <strong class="stat-val">${coop.totalAreaHa} ha</strong>
          </div>
          <div class="stat-cell">
            <span class="stat-label">Tổng bản ghi báo cáo</span>
            <strong class="stat-val">${Number(data.total) || 0}</strong>
          </div>
        </section>`
      : "";

  let householdProfileHtml = "";
  if (hh) {
    const safeTracePath = sanitizeTracePath(hh.tracePath);
    const fullTraceUrl = `${origin}${safeTracePath}`;
    const plotsLine =
      hh.plots.length > 0
        ? hh.plots
          .map(
            (p) =>
              `${p.plotCode} (${p.areaHa} ha${p.variety ? `, ${p.variety}` : ""}${p.plantedYear ? `, trồng ${p.plantedYear}` : ""})`,
          )
          .join("; ")
        : `Tổng ${hh.plotCount} thửa (${hh.areaHa} ha)`;

    householdProfileHtml = `<section class="hh-dossier-box" data-sec="block">
      <div class="hh-dossier-main">
        <div class="hh-section-heading">Thông tin định danh nông hộ và vùng trồng</div>
        <div class="hh-info-grid">
          <div><strong>Chủ hộ canh tác:</strong> ${escapeHtml(hh.name)}</div>
          <div><strong>Mã hộ thành viên:</strong> <span class="num">${escapeHtml(hh.code)}</span></div>
          <div><strong>Địa bàn thôn / tổ:</strong> ${escapeHtml(normalizeReportAdminText(hh.villageName))}</div>
          <div><strong>Điện thoại, CCCD:</strong> <span class="num">${escapeHtml(hh.phone || "-")}, ${escapeHtml(hh.cccd || "-")}</span></div>
          <div><strong>Mã vùng trồng (PUC):</strong> <span class="num">${escapeHtml(hh.pucCode)}</span></div>
          <div><strong>Mã Hải quan TQ (GACC):</strong> <span class="num">${escapeHtml(hh.gaccCode || "Theo hồ sơ vùng trồng")}</span></div>
          <div><strong>Quy mô thực tế:</strong> <span class="num">${escapeHtml(String(hh.plotCount ?? 0))} thửa, ${escapeHtml(String(hh.areaHa ?? 0))} ha</span></div>
          <div><strong>Trạng thái thẩm định:</strong> ${escapeHtml(hh.statusLabel)}</div>
          <div class="hh-info-span-all"><strong>Đơn vị vùng trồng:</strong> ${escapeHtml(hh.zoneName)}</div>
          <div class="hh-info-span-all"><strong>Chi tiết thửa vườn:</strong> <span class="num">${escapeHtml(plotsLine)}</span></div>
        </div>
      </div>
      <div class="hh-dossier-qr">
        ${qrDataUrl
        ? `<img src="${escapeHtml(qrDataUrl)}" alt="Mã QR hồ sơ số" class="hh-qr-img" />`
        : `<div class="hh-qr-placeholder">QR HỒ SƠ SỐ</div>`
      }
        <div class="hh-qr-caption">Hồ sơ truy xuất trực tuyến</div>
        <a href="${escapeHtml(fullTraceUrl)}" target="_blank" rel="noopener noreferrer" class="hh-qr-path">${escapeHtml(hh.code)}</a>
      </div>
    </section>`;
  }

  const fieldPhotos = preparedPhotos.filter((p) => p.category !== "invoice");
  const invoicePhotos = preparedPhotos.filter((p) => p.category === "invoice");
  const hasPhotoAppendix = fieldPhotos.length > 0 || invoicePhotos.length > 0;
  const videoOnlyItems = isHouseholdDetail ? (data.videoOnlyEvidences ?? []) : [];
  const hasVideoOnlyAppendix = videoOnlyItems.length > 0;
  const hasAnyAppendix = hasPhotoAppendix || hasVideoOnlyAppendix;

  const tableSectionTitle = hasAnyAppendix
    ? "Phần I. Bảng kê hồ sơ theo trình tự thời gian"
    : "Bảng kê dữ liệu chi tiết";
  const tableContTitle = `${tableSectionTitle} (tiếp theo)`;

  const tableSectionHtml = `<section class="tab-ledger-sec" data-sec="table">
    <div class="part-heading-bar" data-sec-strip="1" data-cont-title="${escapeHtml(tableContTitle)}">
      <h2 class="part-heading" data-strip-title="1">${escapeHtml(tableSectionTitle)}</h2>
      <span class="part-sub">Tổng số bản ghi thực tế: ${Number(data.total) || 0}</span>
    </div>
    <table class="data-table ${densityClass}">
      ${colgroupHtml}
      <thead>
        <tr>
          <th class="col-stt">STT</th>
          ${theadHtml}
        </tr>
      </thead>
      <tbody>
        ${tbodyHtml}
      </tbody>
    </table>
  </section>`;

  const appendixSectionsHtml: string[] = [];
  if (hasPhotoAppendix) {
    const truncatedCount = Number(data.truncatedPhotoCount ?? 0);
    if (fieldPhotos.length > 0) {
      const subheadHtml =
        invoicePhotos.length > 0
          ? `<h3 class="appendix-subhead" data-photo-subhead="1" data-cont-subhead="1. Hình ảnh hiện trường khắc phục và giám sát (tiếp theo)">1. Hình ảnh hiện trường khắc phục và giám sát (${fieldPhotos.length} ảnh)</h3>`
          : "";
      appendixSectionsHtml.push(`<section class="appendix-section" data-sec="photo-grid" data-break-before="1">
        <div class="part-heading-bar" data-sec-strip="1" data-cont-title="Phần II. Phụ lục hình ảnh minh chứng thực địa (tiếp theo)">
          <h2 class="part-heading" data-strip-title="1">Phần II. Phụ lục hình ảnh minh chứng thực địa</h2>
          <span class="part-sub">Đối chiếu trực tiếp với Phần I (${preparedPhotos.length} ảnh)</span>
        </div>
        ${subheadHtml}
        ${buildPhotoPairsHtml(fieldPhotos)}
      </section>`);
    }
    if (invoicePhotos.length > 0) {
      const invIdx = fieldPhotos.length > 0 ? "2." : "1.";
      appendixSectionsHtml.push(`<section class="appendix-section" data-sec="photo-grid"${fieldPhotos.length === 0 ? ' data-break-before="1"' : ""}>
        <h3 class="appendix-subhead" data-photo-subhead="1" data-cont-subhead="${invIdx} Chứng từ và hóa đơn vật tư lưu nội bộ (tiếp theo)">${invIdx} Chứng từ và hóa đơn vật tư lưu nội bộ (${invoicePhotos.length} ảnh)</h3>
        ${buildPhotoPairsHtml(invoicePhotos)}
      </section>`);
    }
    if (truncatedCount > 0) {
      appendixSectionsHtml.push(
        `<section data-sec="block"><p class="appendix-note">Ghi chú: Còn ${truncatedCount} hình ảnh bổ sung của hộ được lưu trữ nguyên bản trên hệ thống điện tử.</p></section>`,
      );
    }
  }
  if (hasVideoOnlyAppendix) {
    const subIdx =
      fieldPhotos.length > 0 && invoicePhotos.length > 0
        ? "3."
        : fieldPhotos.length > 0 || invoicePhotos.length > 0
          ? "2."
          : "1.";
    appendixSectionsHtml.push(
      buildTabularVideoOnlySectionHtml(videoOnlyItems, hasPhotoAppendix, subIdx),
    );
  }

  const summaryBlockHtml = `<section class="doc-summary-block" data-sec="block">
    <div class="doc-summary">Tổng số bản ghi thực tế: ${Number(data.total) || 0}${hasPhotoAppendix ? `, tổng số hình ảnh phụ lục: ${preparedPhotos.length}` : ""
    }${hasVideoOnlyAppendix ? `, mục nông hộ quay video minh chứng: ${videoOnlyItems.length}` : ""
    }</div>
    ${!isHouseholdDetail
      ? `<p class="summary-mode-note">Ghi chú: Dữ liệu báo cáo được trích xuất trực tiếp từ cơ sở dữ liệu thời gian thực của Hợp tác xã trên chuẩn khổ giấy A4 dọc.</p>`
      : ""
    }
  </section>`;

  const leftSigRole = isHouseholdDetail ? "Đại diện Nông hộ canh tác" : "Người lập biểu";
  const leftSigName = hh ? escapeHtml(hh.name) : "";
  const docFullLabel = `${report.docTitle}${hh ? ` - ${hh.code}` : ""} - HTX Cư Né`;

  const closingBlockHtml = `<section class="doc-signatures" data-sec="block">
    <div class="sig-box">
      <div class="sig-date">&nbsp;</div>
      <div class="sig-role">${escapeHtml(leftSigRole)}</div>
      <div class="sig-note">(Ký, ghi rõ họ tên)</div>
      ${leftSigName ? `<div class="sig-name">${leftSigName}</div>` : ""}
    </div>
    <div class="sig-box">
      <div class="sig-date">Ngày ${day} tháng ${month} năm ${year}</div>
      <div class="sig-role">TM. Ban Giám đốc HTX Cư Né</div>
      <div class="sig-note">(Ký tên, đóng dấu xác nhận)</div>
    </div>
  </section>`;

  const contRightMeta = hh
    ? `${report.title.toUpperCase()} / MÃ HỘ: ${hh.code}`
    : `${report.title.toUpperCase()} / ${normalizeReportAdminText(meta.villageName || "TOÀN VÙNG TRỒNG")}`;

  const toolbarHtml = previewOnly
    ? ""
    : `<div class="print-toolbar no-print">
    <div class="print-toolbar-info">
      <span>${isHouseholdDetail
      ? `Hồ sơ chi tiết nông hộ ${escapeHtml(hh?.code || "")} (${Number(data.total) || 0} bản ghi${hasPhotoAppendix ? `, kèm ${preparedPhotos.length} ảnh` : ""}${hasVideoOnlyAppendix ? `, ${videoOnlyItems.length} mục video minh chứng` : ""})`
      : `${escapeHtml(report.title)} (${Number(data.total) || 0} bản ghi)`
    }</span>
      <span id="report-page-count-badge" class="print-page-pill">Đang dàn trang A4...</span>
      <span id="report-live-notice" class="print-live-notice">Có dữ liệu mới vừa cập nhật</span>
    </div>
    <div class="print-toolbar-actions">
      <button type="button" id="report-btn-refresh" class="print-btn refresh">Cập nhật số liệu mới</button>
      <button type="button" id="report-btn-print" class="print-btn">In báo cáo / Lưu PDF</button>
      <button type="button" id="report-btn-close" class="print-btn secondary">Đóng cửa sổ</button>
    </div>
  </div>`;

  return `<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(docFullLabel)}</title>
  <style>
    ${fontFaceCss}
    ${buildSharedA4SheetCss(previewOnly)}

    .doc-full-head {
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    .doc-header {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 16px;
      padding-bottom: 9px;
      border-bottom: 1px solid #d4d4d2;
    }
    .doc-org {
      max-width: 55%;
    }
    .doc-nation {
      text-align: right;
    }
    .doc-org strong, .doc-nation strong {
      display: block;
      font-size: 11.2px;
      text-transform: uppercase;
      letter-spacing: 0.02em;
      color: #14372f;
    }
    .doc-org span, .doc-nation span {
      display: inline-block;
      font-size: 10.8px;
      color: #5f6d66;
      margin-top: 2px;
    }
    .doc-nation span {
      font-weight: 600;
      color: #121212;
    }
    .doc-title-wrap {
      text-align: center;
      padding-top: 2px;
    }
    .doc-title {
      font-size: 16.5px;
      font-weight: 700;
      text-transform: uppercase;
      margin: 0 0 4px;
      color: #14372f;
      letter-spacing: -0.01em;
    }
    .doc-meta {
      font-size: 11px;
      color: #5f6d66;
      margin: 2px 0;
    }
    .doc-head-cont {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 14px;
      padding-bottom: 8px;
      border-bottom: 1px solid #d4d4d2;
    }
    .doc-cont-org {
      font-size: 11px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.03em;
      color: #14372f;
    }
    .doc-cont-meta {
      font-size: 10px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.035em;
      color: #5f6d66;
      text-align: right;
    }
    .hh-dossier-box {
      display: flex;
      justify-content: space-between;
      align-items: stretch;
      gap: 14px;
      border: 1px solid #d4d4d2;
      border-radius: 0;
      padding: 11px 13px;
      background: #f7f7f5;
    }
    .hh-dossier-main {
      flex: 1;
      min-width: 0;
    }
    .hh-section-heading {
      font-size: 10.8px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.035em;
      color: #14372f;
      margin-bottom: 5px;
      padding-bottom: 4px;
      border-bottom: 1px solid #e2e5e3;
    }
    .hh-info-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 3px 12px;
      font-size: 11px;
      color: #121212;
    }
    .hh-info-span-all {
      grid-column: 1 / -1;
    }
    .hh-dossier-qr {
      width: 112px;
      flex-shrink: 0;
      border: 1px solid #e2e5e3;
      border-radius: 0;
      background: #ffffff;
      padding: 7px;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      text-align: center;
    }
    .hh-qr-img {
      width: 76px;
      height: 76px;
      display: block;
    }
    .hh-qr-placeholder {
      width: 76px;
      height: 76px;
      display: flex;
      align-items: center;
      justify-content: center;
      border: 1px solid #d4d4d2;
      font-size: 9.5px;
      font-weight: 700;
      color: #5f6d66;
    }
    .hh-qr-caption {
      font-size: 9.2px;
      font-weight: 600;
      color: #5f6d66;
      margin-top: 4px;
      line-height: 1.25;
    }
    .hh-qr-path, .trace-link {
      font-size: 9.5px;
      color: #14372f;
      text-decoration: underline;
      overflow-wrap: anywhere;
      margin-top: 2px;
    }
    .trace-link {
      font-size: inherit;
      font-weight: 600;
    }
    .stats-strip {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(110px, 1fr));
      border: 1px solid #d4d4d2;
      border-radius: 0;
      background: #ffffff;
      overflow: hidden;
    }
    .stat-cell {
      padding: 6.5px 9px;
      border-right: 1px solid #e2e5e3;
      display: flex;
      flex-direction: column;
      gap: 2px;
    }
    .stat-cell:last-child {
      border-right: none;
    }
    .stat-label {
      font-size: 10px;
      color: #5f6d66;
      font-weight: 600;
    }
    .stat-val {
      font-size: 13px;
      font-weight: 700;
      color: #14372f;
      font-variant-numeric: tabular-nums;
    }
    .part-heading-bar {
      display: flex;
      justify-content: space-between;
      align-items: baseline;
      gap: 10px;
      margin: 0 0 6px;
      padding-bottom: 4px;
      border-bottom: 1px solid #14372f;
    }
    .part-heading {
      font-size: 11.5px;
      font-weight: 700;
      text-transform: uppercase;
      color: #14372f;
      margin: 0;
      letter-spacing: 0.02em;
    }
    .part-sub {
      font-size: 10.2px;
      font-weight: 600;
      color: #5f6d66;
      white-space: nowrap;
      font-variant-numeric: tabular-nums;
    }
    table.data-table {
      width: 100%;
      table-layout: fixed;
      border-collapse: collapse;
      font-family: "Bai Jamjuree", Arial, Helvetica, sans-serif;
      font-variant-numeric: tabular-nums;
      background: #ffffff;
    }
    .data-table th,
    .data-table td {
      border: 0.75px solid #c8cecb;
      text-align: left;
      vertical-align: top;
      overflow-wrap: anywhere;
    }
    .data-table th {
      background: #f3f5f4;
      color: #14372f;
      font-weight: 700;
      text-align: left;
      vertical-align: middle;
      text-transform: uppercase;
    }
    .data-table.is-regular th {
      padding: 6px 5.5px;
      font-size: 9.6px;
    }
    .data-table.is-regular td {
      padding: 6px 5.5px;
      font-size: 10.4px;
      line-height: 1.38;
    }
    .data-table.is-dense th {
      padding: 5px 4px;
      font-size: 8.7px;
    }
    .data-table.is-dense td {
      padding: 5px 4px;
      font-size: 9.4px;
      line-height: 1.34;
    }
    .data-table.is-ultra-dense th {
      padding: 4.5px 3px;
      font-size: 8px;
    }
    .data-table.is-ultra-dense td {
      padding: 4.5px 3px;
      font-size: 8.9px;
      line-height: 1.3;
    }
    .data-table tbody tr:nth-child(even) {
      background: #fafbfa;
    }
    .data-table th.col-stt,
    .data-table td.col-stt {
      padding-left: 2px;
      padding-right: 2px;
      text-align: center;
      white-space: nowrap;
      overflow-wrap: normal;
      font-weight: 600;
    }
    .empty-cell {
      text-align: center !important;
      padding: 18px !important;
      color: #5f6d66;
    }
    .doc-summary {
      font-size: 11.2px;
      font-weight: 700;
      color: #14372f;
    }
    .summary-mode-note, .appendix-note {
      margin: 6px 0 0;
      font-size: 10.4px;
      color: #5f6d66;
      line-height: 1.44;
    }
    .appendix-subhead {
      font-size: 10.8px;
      font-weight: 700;
      color: #14372f;
      margin: 4px 0 8px;
    }
    .evidence-card {
      border: 1px solid #d4d4d2;
      border-radius: 0;
      background: #ffffff;
      overflow: hidden;
      display: flex;
      flex-direction: column;
      height: 100%;
    }
    .evidence-card-head {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 8px;
      padding: 5.5px 9px;
      background: #f7f7f5;
      border-bottom: 1px solid #e2e5e3;
      font-size: 10px;
    }
    .evidence-ref {
      font-weight: 700;
      color: #14372f;
      font-variant-numeric: tabular-nums;
    }
    .evidence-date {
      color: #5f6d66;
      font-weight: 600;
      font-variant-numeric: tabular-nums;
      text-align: right;
    }
    .evidence-frame {
      height: 172px;
      background: #f7f7f5;
      border-bottom: 1px solid #e2e5e3;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 5px;
      overflow: hidden;
    }
    .evidence-frame img {
      max-width: 100%;
      max-height: 100%;
      width: auto;
      height: auto;
      object-fit: contain;
      display: block;
    }
    .photo-fallback {
      font-size: 10.5px;
      color: #5f6d66;
      text-align: center;
      padding: 12px;
    }
    .evidence-meta {
      padding: 7px 9px;
      font-size: 10.2px;
      line-height: 1.4;
      display: flex;
      flex-direction: column;
      gap: 2px;
      flex: 1 1 auto;
    }
    .evidence-activity {
      font-weight: 700;
      color: #121212;
      font-size: 10.8px;
    }
    .evidence-detail {
      color: #5f6d66;
      margin-bottom: 2px;
    }
    .evidence-row {
      color: #121212;
    }
    .status-verified {
      color: #15803d;
      font-weight: 700;
    }
    .status-declared {
      color: #9a6712;
      font-weight: 600;
    }
    .video-proof-note {
      color: #14372f;
      font-weight: 700;
    }
    .video-sub-note {
      margin-top: 2px;
      font-size: 9.6px;
      color: #5f6d66;
      line-height: 1.35;
    }
    .doc-signatures {
      display: flex;
      justify-content: space-between;
      padding-top: 12px;
      border-top: 1px solid #e2e5e3;
    }
    .sig-box {
      width: 45%;
      text-align: center;
    }
    .sig-date {
      font-style: italic;
      font-size: 10.8px;
      color: #5f6d66;
      margin-bottom: 3px;
    }
    .sig-role {
      font-weight: 700;
      text-transform: uppercase;
      font-size: 11px;
      color: #14372f;
    }
    .sig-note {
      font-size: 10.2px;
      color: #5f6d66;
      margin-bottom: 48px;
    }
    .sig-name {
      font-size: 11.2px;
      font-weight: 700;
      color: #121212;
    }
  </style>
</head>
<body>
  ${toolbarHtml}
  <main id="a4-deck" class="a4-deck"></main>

  <div id="a4-sandbox" class="a4-measure-sandbox no-print" aria-hidden="true">
    <div id="tpl-head-full" class="doc-full-head a4-measure-item">
      <header class="doc-header">
        <div class="doc-org">
          <strong>${escapeHtml(coopUpperName)}</strong>
          <span>${escapeHtml(coopSubLine)}</span>
        </div>
        <div class="doc-nation">
          <strong>CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM</strong>
          <span>Độc lập - Tự do - Hạnh phúc</span>
        </div>
      </header>
      <div class="doc-title-wrap">
        <h1 class="doc-title">${escapeHtml(report.docTitle)}</h1>
        <div class="doc-meta">
          ${hh
      ? `<strong>Hộ thành viên:</strong> ${escapeHtml(hh.name)} (${escapeHtml(hh.code)}), <strong>Kỳ trích xuất:</strong> ${escapeHtml(dateRangeLabel)}`
      : `<strong>Phạm vi địa bàn:</strong> ${escapeHtml(normalizeReportAdminText(meta.villageName || "Tất cả thôn / tổ"))}, <strong>Kỳ báo cáo:</strong> ${escapeHtml(dateRangeLabel)}`
    }
        </div>
        <div class="doc-meta">${escapeHtml(report.desc)}</div>
      </div>
    </div>

    <header id="tpl-head-cont" class="doc-head-cont a4-measure-item">
      <strong class="doc-cont-org">${escapeHtml(coopUpperName)}</strong>
      <span class="doc-cont-meta">${escapeHtml(contRightMeta)}</span>
    </header>

    <footer id="tpl-foot" class="a4-sheet-footer a4-measure-item">
      <span class="a4-sheet-footer-left">${escapeHtml(docFullLabel)} - Xuất lúc ${escapeHtml(exportedAtLabel)}</span>
      <span class="a4-sheet-footer-page" data-page-slot="1">Trang 1 / 1</span>
    </footer>

    <div id="a4-sections" class="a4-measure-item">
      ${householdProfileHtml}
      ${statsStripHtml}
      ${tableSectionHtml}
      ${summaryBlockHtml}
      ${appendixSectionsHtml.join("\n")}
      ${closingBlockHtml}
    </div>
  </div>

  ${buildA4PaginatorScript()}
</body>
</html>`;
}

export function buildPrintableReportHtml(
  report: PrintableReportDocSpec,
  data: ReportDataPayload,
  meta: PrintableReportContextMeta,
  preparedPhotos: PreparedPhoto[],
  qrDataUrl: string | null,
  options?: PrintableReportRenderOptions,
): string {
  if (
    data.type === "household-logbook" ||
    data.type === "journal" ||
    data.type === "spray"
  ) {
    return buildCultivationLogbookDossierHtml(
      report,
      data,
      meta,
      preparedPhotos,
      qrDataUrl,
      options,
    );
  }
  return buildTabularManagementReportHtml(
    report,
    data,
    meta,
    preparedPhotos,
    qrDataUrl,
    options,
  );
}

async function writeAndBindReportWindow(
  win: Window,
  report: PrintableReportDocSpec,
  data: ReportDataPayload,
  meta: PrintableReportContextMeta,
  onPhotoProgress?: (done: number, total: number) => void,
  refreshFetcher?: () => Promise<ReportDataPayload>,
  autoTriggerPrint = true,
): Promise<void> {
  const rawPhotos = data.evidencePhotos ?? [];
  if (rawPhotos.length > 0) {
    updatePrintWindowStatus(
      win,
      `Đang tối ưu hình ảnh minh chứng thực địa (0/${rawPhotos.length})...`,
    );
  } else {
    updatePrintWindowStatus(win, "Đang dàn trang hồ sơ chuẩn A4...");
  }

  const origin = typeof window !== "undefined" ? window.location.origin : "https://htxcune.com";
  const [preparedPhotos, qrDataUrl] = await Promise.all([
    prepareEvidencePhotos(rawPhotos, (done, total) => {
      updatePrintWindowStatus(win, `Đang tối ưu hình ảnh minh chứng thực địa (${done}/${total})...`);
      onPhotoProgress?.(done, total);
    }),
    data.householdMeta
      ? buildQrDataUrl(`${origin}${sanitizeTracePath(data.householdMeta.tracePath)}`)
      : Promise.resolve(null),
  ]);

  const html = buildPrintableReportHtml(report, data, meta, preparedPhotos, qrDataUrl);
  if (win.closed) return;

  const prevScrollY = win.scrollY || 0;
  win.document.open();
  win.document.write(html);
  win.document.close();
  ensureA4DocumentPaginated(win.document);

  const typedWin = win as Window & { __pucRefreshReport?: () => void };
  if (refreshFetcher) {
    typedWin.__pucRefreshReport = () => {
      const btn = win.document.getElementById("report-btn-refresh") as HTMLButtonElement | null;
      if (btn) {
        btn.disabled = true;
        btn.textContent = "Đang cập nhật...";
      }
      void refreshFetcher()
        .then((freshData) =>
          writeAndBindReportWindow(win, report, freshData, meta, undefined, refreshFetcher, false),
        )
        .catch(() => {
          if (btn) {
            btn.disabled = false;
            btn.textContent = "Cập nhật số liệu mới";
          }
        });
    };
  }

  win.document.getElementById("report-btn-refresh")?.addEventListener("click", () => {
    typedWin.__pucRefreshReport?.();
  });
  win.document.getElementById("report-btn-print")?.addEventListener("click", () => {
    win.focus();
    win.print();
  });
  win.document.getElementById("report-btn-close")?.addEventListener("click", () => {
    win.close();
  });

  await waitForDocumentAssetsReady(win.document);
  if (!autoTriggerPrint && prevScrollY > 0 && !win.closed) {
    win.scrollTo(0, prevScrollY);
  }
  if (autoTriggerPrint && !win.closed) {
    win.focus();
    win.print();
  }
}

export async function renderPrintableReportAsync(
  win: Window | null,
  report: PrintableReportDocSpec,
  data: ReportDataPayload,
  meta: PrintableReportContextMeta,
  onPhotoProgress?: (done: number, total: number) => void,
  refreshFetcher?: () => Promise<ReportDataPayload>,
): Promise<void> {
  if (win && !win.closed) {
    await writeAndBindReportWindow(win, report, data, meta, onPhotoProgress, refreshFetcher, true);
    return;
  }

  const rawPhotos = data.evidencePhotos ?? [];
  const origin = typeof window !== "undefined" ? window.location.origin : "https://htxcune.com";
  const [preparedPhotos, qrDataUrl] = await Promise.all([
    prepareEvidencePhotos(rawPhotos, onPhotoProgress),
    data.householdMeta
      ? buildQrDataUrl(`${origin}${sanitizeTracePath(data.householdMeta.tracePath)}`)
      : Promise.resolve(null),
  ]);
  const html = buildPrintableReportHtml(report, data, meta, preparedPhotos, qrDataUrl);
  printHtmlViaHiddenIframe(html);
}
