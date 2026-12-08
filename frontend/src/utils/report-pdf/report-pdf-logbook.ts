import {
    collectSelfHostedFontCss,
    escapeHtml,
    formatIsoToVn,
    normalizeReportAdminText,
    renderCellHtml,
    sanitizeTracePath,
    splitCoopDisplayLines,
    truncateText,
} from "./report-pdf-media";
import {
    buildA4ColgroupHtml,
    buildA4PaginatorScript,
    buildSharedA4SheetCss,
    chunkPhotosIntoPairs,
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

function buildDossierPhotoCardHtml(photo: PreparedPhoto): string {
    const isVerified =
        photo.verificationLabel.startsWith("HTX") || photo.verificationLabel.startsWith("Đạt");
    const verifyClass = isVerified ? "dos-status-ok" : "dos-status-muted";
    const detailLine = photo.detailSummary ? truncateText(photo.detailSummary, 135) : "";

    const mediaHtml = photo.failed
        ? `<div class="dos-photo-fallback">Không tải được tệp ảnh gốc trên thiết bị này (${escapeHtml(photo.refCode)})</div>`
        : `<img src="${escapeHtml(photo.resolvedSrc)}" alt="${escapeHtml(`${photo.refCode} - ${photo.activityTitle}`)}" />`;

    return `<article class="dos-evidence-card">
    <div class="dos-evidence-head">
      <span class="dos-evidence-ref">${escapeHtml(photo.refCode)}</span>
      <span class="dos-evidence-date">Ngày ${escapeHtml(photo.date || "-")}, Thửa ${escapeHtml(photo.plotCode || "-")}</span>
    </div>
    <div class="dos-evidence-frame">
      ${mediaHtml}
    </div>
    <div class="dos-evidence-meta">
      <strong class="dos-evidence-activity">${escapeHtml(photo.activityTitle)}</strong>
      ${detailLine ? `<div class="dos-evidence-detail">${escapeHtml(detailLine)}</div>` : ""}
      <div class="dos-evidence-row"><span>Phân loại:</span> ${escapeHtml(photo.categoryLabel)}</div>
      <div class="dos-evidence-row"><span>Định vị:</span> ${escapeHtml(photo.gpsStatusLabel)}</div>
      <div class="dos-evidence-row"><span>Đối soát:</span> <span class="${verifyClass}">${escapeHtml(photo.verificationLabel)}</span></div>
    </div>
  </article>`;
}

function buildPhotoPairsHtml(photos: PreparedPhoto[]): string {
    return chunkPhotosIntoPairs(photos)
        .map(
            (pair) =>
                `<div class="a4-photo-pair" data-photo-pair="1">${pair.map(buildDossierPhotoCardHtml).join("")}</div>`,
        )
        .join("");
}

function buildDossierVideoOnlySectionHtml(
    items: ReportVideoOnlyEvidenceItem[],
    hasPhotoAppendix: boolean,
    subIndexLabel: string,
): string {
    const baseTitle = hasPhotoAppendix
        ? `${subIndexLabel} Danh mục ngày nông hộ quay video minh chứng thực địa`
        : "Phần II / Phụ lục xác nhận video minh chứng thực địa";
    const contTitle = `${baseTitle} (tiếp theo)`;
    const rightLabel = `${items.length} mục video minh chứng`;

    const rowsHtml = items
        .map((v, idx) => {
            const isVerified =
                v.verificationLabel.startsWith("HTX") || v.verificationLabel.startsWith("Đạt");
            const verifyClass = isVerified ? "dos-status-ok" : "dos-status-muted";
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
            <strong class="dos-video-act">${escapeHtml(v.activityTitle)}</strong>
            ${detailLine ? `<div class="dos-video-sub">${escapeHtml(detailLine)}</div>` : ""}
          </td>
          <td>
            <span class="${verifyClass}">${escapeHtml(v.verificationLabel)}</span>
            <div class="dos-video-sub">${escapeHtml(v.gpsStatusLabel)}</div>
          </td>
          <td>
            <span class="dos-video-note">${escapeHtml(noteText)}</span>
            <div class="dos-video-sub">Video lưu trên hồ sơ số</div>
          </td>
        </tr>`;
        })
        .join("");

    return `<section class="dos-ledger dos-video-appendix" data-sec="table">
      <div class="dos-meta-strip" data-sec-strip="1" data-cont-title="${escapeHtml(contTitle)}">
        <span class="dos-meta-left" data-strip-title="1">${escapeHtml(baseTitle)}</span>
        <span class="dos-meta-right">${escapeHtml(rightLabel)}</span>
      </div>
      <table class="dos-table is-regular">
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
            <th>Ngày thực hiện</th>
            <th>Mã thửa</th>
            <th>Công việc thực hiện</th>
            <th>Định vị và đối soát</th>
            <th>Ghi nhận minh chứng</th>
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>
    </section>
    <section class="dos-trunc-wrap" data-sec="block">
      <p class="dos-summary-note">Ghi chú: Tệp video minh chứng không thể in thành hình ảnh tĩnh trên báo cáo giấy. Toàn bộ video gốc đã được lưu trữ toàn vẹn trên hệ thống và có thể xem trực tiếp khi quét mã QR hồ sơ số của nông hộ ở cuối báo cáo.</p>
    </section>`;
}

/**
 * Mẫu A4 dọc chuẩn tỷ lệ 210:297 đồng bộ Hồ sơ Truy xuất Nguồn gốc (Swiss Editorial A4):
 * - Luôn cố định khổ A4 dọc (210mm x 297mm / 820px x 1160px) cho cả chế độ tất cả nông hộ và 1 hộ đơn lẻ.
 * - Tự động đo chiều cao DOM thực tế và cắt trang thành nhiều tờ A4 liên tiếp có đánh số Trang X / Y.
 */
export function buildCultivationLogbookDossierHtml(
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
            ? `Từ ${formatIsoToVn(meta.from)} đến ${formatIsoToVn(meta.to)}`
            : meta.from
                ? `Từ ${formatIsoToVn(meta.from)} đến nay`
                : meta.to
                    ? `Đến ${formatIsoToVn(meta.to)}`
                    : "Toàn bộ thời gian canh tác";

    const coopLegalRaw =
        hh?.coopLegalName ||
        coop?.coopLegalName ||
        "Hợp tác xã Kinh doanh - Dịch vụ Tổng hợp Cư Né";
    const coopLines = splitCoopDisplayLines(coopLegalRaw);
    const coopSubLine = normalizeReportAdminText(
        hh?.coopAddress || coop?.coopAddress || "Xã Krông Búk, Tỉnh Đắk Lắk",
    );

    const shortMainTitle =
        data.type === "spray"
            ? "NHẬT KÝ PHUN THUỐC"
            : data.type === "journal" && !isHouseholdDetail
                ? "NHẬT KÝ CANH TÁC"
                : "SỔ NHẬT KÝ CANH TÁC";

    const pdfTable = selectPdfColumns(data.type, data.headers, data.rows, isHouseholdDetail);
    const colgroupHtml = buildA4ColgroupHtml(pdfTable.headers);
    const densityClass = getTableDensityClass(pdfTable.headers.length);

    const theadHtml = pdfTable.headers.map((h) => `<th>${escapeHtml(h)}</th>`).join("");
    const tbodyHtml =
        pdfTable.rows.length === 0
            ? `<tr><td colspan="${pdfTable.headers.length + 1}" class="dos-empty-cell">Chưa có bản ghi nhật ký phù hợp trong khoảng thời gian đã chọn.</td></tr>`
            : pdfTable.rows
                .map((row, rIdx) => {
                    const tds = row
                        .map((cell) => {
                            const rawTrim = (cell || "").trim();
                            let statusTone = "";
                            if (
                                /^HTX đã xác minh/i.test(rawTrim) ||
                                rawTrim === "Đạt" ||
                                rawTrim === "Đạt chuẩn" ||
                                rawTrim === "Đạt mốc kỹ thuật"
                            ) {
                                statusTone = " dos-status-ok";
                            } else if (/vượt ngưỡng|vi phạm|bị cấm|sai lệch/i.test(rawTrim)) {
                                statusTone = " dos-status-danger";
                            } else if (/^Nông hộ đã quay\b/i.test(rawTrim)) {
                                statusTone = " dos-video-cell";
                            }
                            return `<td${statusTone ? ` class="${statusTone.trim()}"` : ""}>${renderCellHtml(cell, origin)}</td>`;
                        })
                        .join("");
                    return `<tr><td class="col-stt">${rIdx + 1}</td>${tds}</tr>`;
                })
                .join("");

    let partiesHtml = "";
    if (hh) {
        const plotsLine =
            hh.plots.length > 0
                ? hh.plots
                    .map(
                        (p) =>
                            `${p.plotCode} (${p.areaHa} ha${p.variety ? `, ${p.variety}` : ""}${p.plantedYear ? `, trồng ${p.plantedYear}` : ""})`,
                    )
                    .join("; ")
                : `Tổng ${hh.plotCount} thửa (${hh.areaHa} ha)`;

        partiesHtml = `<section class="dos-parties" data-sec="block">
      <div class="dos-party-col">
        <span class="dos-party-kicker">Nông hộ canh tác định danh</span>
        <strong class="dos-party-name">${escapeHtml(hh.name)}</strong>
        <div class="dos-party-lines">
          <span>Địa bàn: ${escapeHtml(normalizeReportAdminText(hh.villageName))}</span>
          <span class="num">Điện thoại, CCCD: ${escapeHtml(hh.phone || "-")}, ${escapeHtml(hh.cccd || "-")}</span>
          <span class="num">Quy mô thực tế: ${hh.plotCount} thửa (${hh.areaHa} ha)</span>
          <span class="num">Thửa vườn: ${escapeHtml(plotsLine)}</span>
        </div>
        <div class="dos-party-code">Mã hộ: ${escapeHtml(hh.code)} (${escapeHtml(hh.statusLabel)})</div>
      </div>
      <div class="dos-party-col">
        <span class="dos-party-kicker">Vùng trồng và quy chuẩn áp dụng</span>
        <strong class="dos-party-name">${escapeHtml(hh.zoneName)}</strong>
        <div class="dos-party-lines">
          <span>${escapeHtml(
            normalizeReportAdminText(
                hh.zoneAddress ||
                (/^66-PUC-SR0001-/i.test(hh.pucCode) || /ea\s*kh[aă]l/i.test(hh.zoneName)
                    ? "Xã Ea Khăl, Tỉnh Đắk Lắk"
                    : coopSubLine),
            ),
        )}</span>
          <span>Tiêu chuẩn: VietGAP và Nghị định thư GACC</span>
          <span class="num">Kỳ trích xuất: ${escapeHtml(dateRangeLabel)}</span>
        </div>
        <div class="dos-party-code">PUC: ${escapeHtml(hh.pucCode)}</div>
        ${hh.gaccCode ? `<div class="dos-party-code-sub">Mã GACC: ${escapeHtml(hh.gaccCode)}</div>` : ""}
      </div>
    </section>`;
    } else {
        const scaleLine = coop
            ? `Quy mô thực tế: ${coop.activeHouseholdCount} hộ, ${coop.totalPlotCount} thửa (${coop.totalAreaHa} ha)`
            : null;

        partiesHtml = `<section class="dos-parties" data-sec="block">
      <div class="dos-party-col">
        <span class="dos-party-kicker">Đơn vị quản lý vùng trồng</span>
        <strong class="dos-party-name">${escapeHtml(coopLegalRaw)}</strong>
        <div class="dos-party-lines">
          <span>${escapeHtml(coopSubLine)}</span>
          <span>Phạm vi địa bàn: ${escapeHtml(normalizeReportAdminText(meta.villageName || "Tất cả thôn / tổ"))}</span>
          ${scaleLine ? `<span class="num">${escapeHtml(scaleLine)}</span>` : ""}
          <span>Tiêu chuẩn: VietGAP và Nghị định thư GACC</span>
        </div>
      </div>
      <div class="dos-party-col">
        <span class="dos-party-kicker">Thông số kỳ báo cáo</span>
        <strong class="dos-party-name">${escapeHtml(report.docTitle)}</strong>
        <div class="dos-party-lines">
          <span>${escapeHtml(report.desc)}</span>
          <span class="num">Kỳ báo cáo: ${escapeHtml(dateRangeLabel)}</span>
        </div>
        <div class="dos-party-code">Tổng dòng thực tế: ${Number(data.total) || 0}</div>
      </div>
    </section>`;
    }

    const fieldPhotos = preparedPhotos.filter((p) => p.category !== "invoice");
    const invoicePhotos = preparedPhotos.filter((p) => p.category === "invoice");
    const hasPhotoAppendix = fieldPhotos.length > 0 || invoicePhotos.length > 0;
    const videoOnlyItems = isHouseholdDetail ? (data.videoOnlyEvidences ?? []) : [];
    const hasVideoOnlyAppendix = videoOnlyItems.length > 0;
    const hasAnyAppendix = hasPhotoAppendix || hasVideoOnlyAppendix;

    const stats = data.summaryStats;
    const summaryModeNoteHtml = !isHouseholdDetail
        ? `<p class="dos-summary-note">Ghi chú: Báo cáo tổng hợp toàn vùng hiển thị đầy đủ chỉ số nhật ký và đường dẫn hồ sơ số của từng hộ trên khổ A4 dọc. Chọn một nông hộ cụ thể để xuất kèm phụ lục minh chứng thực địa Phần II.</p>`
        : "";

    const hatchSubLabel =
        hasPhotoAppendix && hasVideoOnlyAppendix
            ? `Kèm ${preparedPhotos.length} hình ảnh và ${videoOnlyItems.length} mục video minh chứng`
            : hasPhotoAppendix
                ? `Kèm ${preparedPhotos.length} hình ảnh phụ lục đối chiếu`
                : hasVideoOnlyAppendix
                    ? `Kèm ${videoOnlyItems.length} mục nông hộ đã quay video minh chứng`
                    : "Đồng bộ trực tiếp từ cơ sở dữ liệu HTX";

    const formatMediaTotalsDd = (st: NonNullable<typeof stats>): string => {
        const parts: string[] = [];
        if (st.fieldPhotoCount > 0) parts.push(`${st.fieldPhotoCount} ảnh`);
        if (st.videoCount > 0) {
            parts.push(
                st.fieldPhotoCount === 0 ? `${st.videoCount} video minh chứng` : `${st.videoCount} video`,
            );
        }
        if (st.invoicePhotoCount > 0) parts.push(`${st.invoicePhotoCount} chứng từ`);
        return parts.length > 0 ? parts.join(", ") : "0 tệp";
    };

    const summaryBlockHtml = `<section class="dos-summary-wrap" data-sec="block">
    <div class="dos-summary-split">
      <div class="dos-total-box">
        <span class="dos-total-label">Tổng hợp hồ sơ nhật ký thực tế</span>
        <div class="dos-hatch-box">
          <strong class="dos-hatch-val">${stats ? stats.totalRecords : Number(data.total) || 0} bản ghi</strong>
          <span class="dos-hatch-sub">${escapeHtml(hatchSubLabel)}</span>
        </div>
      </div>
      ${stats
            ? `<dl class="dos-kv-totals">
               <div class="dos-kv-row">
                 <dt>HTX đã xác minh</dt>
                 <dd class="${stats.verifiedCount > 0 ? "dos-status-ok" : ""}">${stats.verifiedCount} bản ghi</dd>
               </div>
               <div class="dos-kv-row">
                 <dt>Nông hộ tự khai báo</dt>
                 <dd>${stats.selfDeclaredCount} bản ghi</dd>
               </div>
               <div class="dos-kv-row">
                 <dt>Khớp tọa độ GPS tại vườn</dt>
                 <dd>${stats.gpsVerifiedCount} bản ghi</dd>
               </div>
               <div class="dos-kv-row is-grand">
                 <dt>Tệp minh chứng thực địa</dt>
                 <dd>${escapeHtml(formatMediaTotalsDd(stats))}</dd>
               </div>
             </dl>`
            : `<div class="dos-summary-note-wrap">
               <p class="dos-summary-note">Dữ liệu nhật ký được ghi nhận thời gian thực trên hệ thống quản lý vùng trồng của Hợp tác xã Cư Né.</p>
             </div>`
        }
    </div>
    ${summaryModeNoteHtml}
  </section>`;

    const ledgerBaseTitle = hasAnyAppendix
        ? "Phần I / Bảng kê nhật ký canh tác theo trình tự thời gian"
        : isHouseholdDetail
            ? "Bảng kê nhật ký canh tác theo trình tự thời gian"
            : "Bảng tổng hợp nhật ký canh tác các hộ vùng trồng";
    const ledgerContTitle = `${ledgerBaseTitle} (tiếp theo)`;

    const ledgerSectionHtml = `<section class="dos-ledger" data-sec="table">
    <div class="dos-meta-strip" data-sec-strip="1" data-cont-title="${escapeHtml(ledgerContTitle)}">
      <span class="dos-meta-left" data-strip-title="1">${escapeHtml(ledgerBaseTitle)}</span>
      <span class="dos-meta-right">Tổng cộng: ${Number(data.total) || 0} bản ghi</span>
    </div>
    <table class="dos-table ${densityClass}">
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
                    ? `<div class="dos-appendix-subhead" data-photo-subhead="1" data-cont-subhead="1. Hình ảnh hiện trường chăm sóc và bảo vệ thực vật (tiếp theo)">1. Hình ảnh hiện trường chăm sóc và bảo vệ thực vật (${fieldPhotos.length} ảnh)</div>`
                    : "";
            appendixSectionsHtml.push(`<section class="dos-appendix" data-sec="photo-grid" data-break-before="1">
        <div class="dos-meta-strip" data-sec-strip="1" data-cont-title="Phần II / Phụ lục hình ảnh minh chứng thực địa (tiếp theo)">
          <span class="dos-meta-left" data-strip-title="1">Phần II / Phụ lục hình ảnh minh chứng thực địa</span>
          <span class="dos-meta-right">Đối chiếu mã MC tại Phần I (${preparedPhotos.length} ảnh)</span>
        </div>
        ${subheadHtml}
        ${buildPhotoPairsHtml(fieldPhotos)}
      </section>`);
        }
        if (invoicePhotos.length > 0) {
            const invIndex = fieldPhotos.length > 0 ? "2." : "1.";
            const stripIfFirst =
                fieldPhotos.length === 0
                    ? `<div class="dos-meta-strip" data-sec-strip="1" data-cont-title="Phần II / Phụ lục hình ảnh chứng từ vật tư (tiếp theo)">
               <span class="dos-meta-left" data-strip-title="1">Phần II / Phụ lục hình ảnh chứng từ vật tư</span>
               <span class="dos-meta-right">Đối chiếu mã HD tại Phần I (${invoicePhotos.length} ảnh)</span>
             </div>`
                    : "";
            appendixSectionsHtml.push(`<section class="dos-appendix" data-sec="photo-grid"${fieldPhotos.length === 0 ? ' data-break-before="1"' : ""}>
        ${stripIfFirst}
        <div class="dos-appendix-subhead" data-photo-subhead="1" data-cont-subhead="${invIndex} Chứng từ và hóa đơn vật tư nông nghiệp lưu nội bộ (tiếp theo)">${invIndex} Chứng từ và hóa đơn vật tư nông nghiệp lưu nội bộ (${invoicePhotos.length} ảnh)</div>
        ${buildPhotoPairsHtml(invoicePhotos)}
      </section>`);
        }
        if (truncatedCount > 0) {
            appendixSectionsHtml.push(
                `<section class="dos-trunc-wrap" data-sec="block"><p class="dos-summary-note">Ghi chú: Còn ${truncatedCount} hình ảnh bổ sung của hộ được lưu trữ nguyên bản trên hệ thống điện tử. Quét mã QR cuối hồ sơ để tra cứu toàn bộ ảnh độ phân giải gốc.</p></section>`,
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
            buildDossierVideoOnlySectionHtml(videoOnlyItems, hasPhotoAppendix, subIdx),
        );
    }

    const leftSigRole = isHouseholdDetail ? "Đại diện Nông hộ canh tác" : "Người lập biểu";
    const leftSigName = hh ? escapeHtml(hh.name) : "";
    const docFullLabel = `${report.docTitle}${hh ? ` - ${hh.code}` : ""} - HTX Cư Né`;
    const fullTraceUrl = hh ? `${origin}${sanitizeTracePath(hh.tracePath)}` : "";

    const closingBlockHtml = `<section class="dos-attest-grid${hh ? "" : " is-two-cols"}" data-sec="block">
    <div class="dos-attest-col is-bordered">
      <strong class="dos-attest-heading">${escapeHtml(leftSigRole)}</strong>
      <p>${isHouseholdDetail
            ? "Xác nhận ghi chép trung thực nhật ký canh tác, vật tư sử dụng và tuân thủ thời gian cách ly an toàn trước thu hoạch."
            : "Tổng hợp đầy đủ từ cơ sở dữ liệu nhật ký điện tử thời gian thực của các hộ thành viên trong kỳ báo cáo."
        }</p>
      <div class="dos-sig-space">(Ký, ghi rõ họ tên)</div>
      ${leftSigName ? `<strong class="dos-sig-name">${leftSigName}</strong>` : ""}
    </div>
    <div class="dos-attest-col${hh ? " is-bordered" : ""}">
      <strong class="dos-attest-heading">TM. Ban Giám đốc HTX Cư Né</strong>
      <p>Ngày ${day} tháng ${month} năm ${year}, kiểm tra đối chiếu và lưu trữ hồ sơ quản lý vùng trồng.</p>
      <div class="dos-sig-space">(Ký tên, đóng dấu xác nhận)</div>
    </div>
    ${hh
            ? `<div class="dos-sign-col">
             <span class="dos-sign-kicker">Hồ sơ số trực tuyến</span>
             <div class="dos-qr-wrap">
               ${qrDataUrl
                ? `<img src="${escapeHtml(qrDataUrl)}" alt="Mã QR hồ sơ số" class="dos-qr-img" />`
                : `<div class="dos-qr-placeholder"></div>`
            }
             </div>
             <strong class="dos-sign-org">HTX Cư Né</strong>
             <a href="${escapeHtml(fullTraceUrl)}" target="_blank" rel="noopener noreferrer" class="dos-sign-code">${escapeHtml(hh.code)}</a>
           </div>`
            : ""
        }
  </section>`;

    const contRightMeta = hh
        ? `${shortMainTitle} / MÃ HỘ: ${hh.code}`
        : `${shortMainTitle} / ${normalizeReportAdminText(meta.villageName || "TOÀN VÙNG TRỒNG")}`;

    const toolbarHtml = previewOnly
        ? ""
        : `<div class="print-toolbar no-print">
    <div class="print-toolbar-info">
      <span>${isHouseholdDetail
            ? `Sổ nhật ký nông hộ ${escapeHtml(hh?.code || "")} (${Number(data.total) || 0} bản ghi${hasPhotoAppendix ? `, kèm ${preparedPhotos.length} ảnh` : ""}${hasVideoOnlyAppendix ? `, ${videoOnlyItems.length} mục video minh chứng` : ""})`
            : `${escapeHtml(report.title)} (${Number(data.total) || 0} bản ghi)`
        }</span>
      <span id="report-page-count-badge" class="print-page-pill">Đang dàn trang A4...</span>
      <span id="report-live-notice" class="print-live-notice">Có dữ liệu mới vừa cập nhật</span>
    </div>
    <div class="print-toolbar-actions">
      <button type="button" id="report-btn-refresh" class="print-btn refresh">Cập nhật số liệu mới</button>
      <button type="button" id="report-btn-print" class="print-btn">In sổ / Lưu PDF</button>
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

    .dos-head {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 20px;
    }
    .dos-brand-copy {
      display: flex;
      flex-direction: column;
      gap: 2px;
      min-width: 0;
      flex: 1 1 auto;
    }
    .dos-org-name {
      display: flex;
      flex-direction: column;
      font-size: 13.5px;
      font-weight: 800;
      text-transform: uppercase;
      letter-spacing: 0.02em;
      color: #121212;
      line-height: 1.25;
    }
    .dos-org-line {
      display: block;
    }
    .dos-org-sub {
      font-size: 9.8px;
      font-weight: 500;
      text-transform: uppercase;
      letter-spacing: 0.07em;
      color: #7c7c76;
      line-height: 1.3;
      margin-top: 1px;
    }
    .dos-title-block {
      text-align: right;
      flex-shrink: 0;
    }
    .dos-main-title {
      margin: 0;
      font-size: 21px;
      font-weight: 800;
      text-transform: uppercase;
      letter-spacing: 0.03em;
      line-height: 1.1;
      color: #121212;
    }
    .dos-date-line {
      margin-top: 4px;
      font-size: 10px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: #2c2c2a;
      font-variant-numeric: tabular-nums;
    }
    .dos-head-cont {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 14px;
      padding-bottom: 8px;
      border-bottom: 1px solid #e4e4df;
    }
    .dos-cont-org {
      font-size: 11px;
      font-weight: 800;
      text-transform: uppercase;
      letter-spacing: 0.035em;
      color: #121212;
    }
    .dos-cont-meta {
      font-size: 10px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: #575752;
      font-variant-numeric: tabular-nums;
      text-align: right;
    }
    .dos-parties {
      background: #f4f4f2;
      padding: 15px 18px;
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 22px;
      border-radius: 0;
    }
    .dos-party-col {
      display: flex;
      flex-direction: column;
      min-width: 0;
    }
    .dos-party-kicker {
      font-size: 10px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: #121212;
      margin-bottom: 5px;
    }
    .dos-party-name {
      font-size: 13px;
      font-weight: 700;
      color: #121212;
      line-height: 1.32;
      margin-bottom: 4px;
    }
    .dos-party-lines {
      display: flex;
      flex-direction: column;
      gap: 2px;
      font-size: 11px;
      color: #575752;
      line-height: 1.44;
    }
    .dos-party-code {
      margin-top: 7px;
      font-size: 11px;
      font-weight: 600;
      color: #18181b;
      font-variant-numeric: tabular-nums;
    }
    .dos-party-code-sub {
      margin-top: 2px;
      font-size: 10.5px;
      font-weight: 600;
      color: #3f3f3b;
      font-variant-numeric: tabular-nums;
    }
    .dos-meta-strip {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 12px;
      padding-bottom: 6px;
    }
    .dos-meta-left {
      font-size: 10px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.035em;
      color: #5f5f5c;
    }
    .dos-meta-right {
      font-size: 10.5px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.03em;
      color: #121212;
      font-variant-numeric: tabular-nums;
      text-align: right;
      white-space: nowrap;
    }
    table.dos-table {
      width: 100%;
      table-layout: fixed;
      border-collapse: collapse;
      border-top: 1px solid #cfcfc9;
      border-bottom: 1px solid #cfcfc9;
      border-left: 0.75px solid #e6e6e1;
      border-right: 0.75px solid #e6e6e1;
      font-family: "Bai Jamjuree", Arial, Helvetica, sans-serif;
      font-variant-numeric: tabular-nums;
      background: #ffffff;
    }
    .dos-table th {
      font-weight: 700;
      text-transform: uppercase;
      color: #18181b;
      background: #fafaf8;
      text-align: left;
      vertical-align: middle;
      line-height: 1.28;
      border-bottom: 1px solid #dfdfd9;
      border-right: 0.75px solid #e6e6e1;
      overflow-wrap: anywhere;
    }
    .dos-table td {
      color: #3f3f3b;
      text-align: left;
      vertical-align: top;
      overflow-wrap: anywhere;
      border-top: 0.75px solid #ebeae5;
      border-right: 0.75px solid #e6e6e1;
      background: #ffffff;
    }
    .dos-table.is-regular th {
      padding: 6.5px 5.5px;
      font-size: 9.6px;
      letter-spacing: 0.025em;
    }
    .dos-table.is-regular td {
      padding: 6.5px 5.5px;
      font-size: 10.5px;
      line-height: 1.4;
    }
    .dos-table.is-dense th {
      padding: 5.5px 4px;
      font-size: 8.7px;
      letter-spacing: 0.015em;
    }
    .dos-table.is-dense td {
      padding: 5px 4px;
      font-size: 9.5px;
      line-height: 1.34;
    }
    .dos-table.is-ultra-dense th {
      padding: 4.5px 3px;
      font-size: 8px;
      letter-spacing: 0.01em;
    }
    .dos-table.is-ultra-dense td {
      padding: 4.5px 3px;
      font-size: 8.9px;
      line-height: 1.3;
    }
    .dos-table tbody tr:first-child td {
      border-top: none;
    }
    .dos-table th:last-child,
    .dos-table td:last-child {
      border-right: none;
    }
    .dos-table th.col-stt,
    .dos-table td.col-stt {
      padding-left: 2px;
      padding-right: 2px;
      text-align: center;
      white-space: nowrap;
      overflow-wrap: normal;
      font-weight: 600;
      color: #575752;
    }
    .dos-empty-cell {
      text-align: center !important;
      padding: 18px 12px !important;
      color: #6b6b66 !important;
    }
    .trace-link {
      font-size: inherit;
      color: #14372f;
      font-weight: 600;
      text-decoration: underline;
      text-underline-offset: 2px;
      overflow-wrap: anywhere;
    }
    .dos-status-ok {
      color: #15803d !important;
      font-weight: 600;
    }
    .dos-status-danger {
      color: #b91c1c !important;
      font-weight: 600;
    }
    .dos-status-muted {
      color: #575752;
      font-weight: 600;
    }
    .dos-video-cell,
    .dos-video-note {
      color: #14372f !important;
      font-weight: 700;
    }
    .dos-video-act {
      display: block;
      color: #121212;
      font-weight: 700;
    }
    .dos-video-sub {
      margin-top: 2px;
      font-size: 9.6px;
      color: #666662;
      line-height: 1.35;
    }
    .dos-summary-split {
      display: grid;
      grid-template-columns: 224px minmax(0, 1fr);
      gap: 26px;
      align-items: start;
    }
    .dos-total-box {
      display: flex;
      flex-direction: column;
      min-width: 0;
    }
    .dos-total-label {
      font-size: 10px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.045em;
      color: #2c2c2a;
    }
    .dos-hatch-box {
      margin-top: 6px;
      width: 100%;
      padding: 11px 14px;
      background: repeating-linear-gradient(
        -45deg,
        #f3f3f0,
        #f3f3f0 3px,
        #ffffff 3px,
        #ffffff 7px
      );
      border: 1px solid #ecece8;
      border-radius: 0;
      display: flex;
      flex-direction: column;
      gap: 2px;
    }
    .dos-hatch-val {
      font-size: 19px;
      font-weight: 700;
      color: #121212;
      line-height: 1.16;
      letter-spacing: -0.02em;
      font-variant-numeric: tabular-nums;
    }
    .dos-hatch-sub {
      font-size: 10.5px;
      font-weight: 500;
      color: #575752;
    }
    .dos-kv-totals {
      margin: 0;
      width: 100%;
      display: flex;
      flex-direction: column;
      gap: 5.5px;
    }
    .dos-kv-row {
      display: grid;
      grid-template-columns: auto minmax(0, 1fr);
      align-items: baseline;
      gap: 12px;
      font-size: 10.8px;
    }
    .dos-kv-row dt {
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.025em;
      color: #2c2c2a;
      white-space: nowrap;
    }
    .dos-kv-row dd {
      margin: 0;
      text-align: right;
      font-weight: 600;
      color: #18181b;
      font-variant-numeric: tabular-nums;
    }
    .dos-kv-row.is-grand {
      margin-top: 2px;
      padding-top: 5px;
      border-top: 1px solid #e4e4df;
      font-size: 11px;
    }
    .dos-kv-row.is-grand dd {
      font-weight: 700;
    }
    .dos-summary-note {
      margin: 8px 0 0;
      font-size: 10.5px;
      color: #6b6b66;
      line-height: 1.44;
    }
    .dos-appendix-subhead {
      font-size: 10.5px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.03em;
      color: #18181b;
      margin: 4px 0 8px;
    }
    .dos-evidence-card {
      border: 0.75px solid #dfdfd9;
      border-radius: 0;
      background: #ffffff;
      display: flex;
      flex-direction: column;
      height: 100%;
    }
    .dos-evidence-head {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 8px;
      padding: 5.5px 9px;
      background: #f4f4f2;
      border-bottom: 0.75px solid #e6e6e1;
      font-size: 10px;
    }
    .dos-evidence-ref {
      font-weight: 700;
      color: #121212;
      letter-spacing: 0.03em;
    }
    .dos-evidence-date {
      color: #575752;
      font-weight: 500;
      text-align: right;
    }
    .dos-evidence-frame {
      height: 176px;
      background: #fafaf8;
      border-bottom: 0.75px solid #e6e6e1;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 5px;
      overflow: hidden;
    }
    .dos-evidence-frame img {
      max-width: 100%;
      max-height: 100%;
      width: auto;
      height: auto;
      object-fit: contain;
      display: block;
    }
    .dos-photo-fallback {
      font-size: 10.5px;
      color: #6b6b66;
      text-align: center;
      padding: 12px;
    }
    .dos-evidence-meta {
      padding: 7px 9px;
      font-size: 10.2px;
      line-height: 1.4;
      display: flex;
      flex-direction: column;
      gap: 2px;
      color: #3f3f3b;
      flex: 1 1 auto;
    }
    .dos-evidence-activity {
      font-size: 10.8px;
      font-weight: 700;
      color: #121212;
      margin-bottom: 1px;
    }
    .dos-evidence-detail {
      color: #666662;
      margin-bottom: 2px;
    }
    .dos-evidence-row span:first-child {
      color: #6b6b66;
      font-weight: 600;
    }
    .dos-attest-grid {
      padding-top: 14px;
      border-top: 1px solid #e4e4df;
      display: grid;
      grid-template-columns: 1fr 1.08fr 138px;
      gap: 18px;
      align-items: start;
    }
    .dos-attest-grid.is-two-cols {
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 24px;
    }
    .dos-attest-col {
      display: flex;
      flex-direction: column;
      gap: 4px;
      min-width: 0;
    }
    .dos-attest-col.is-bordered {
      padding-right: 14px;
      border-right: 1px solid #e2e2dd;
    }
    .dos-attest-heading {
      font-size: 10.5px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.035em;
      color: #121212;
    }
    .dos-attest-col p {
      margin: 0;
      font-size: 10.2px;
      color: #575752;
      line-height: 1.44;
    }
    .dos-sig-space {
      margin-top: 2px;
      margin-bottom: 44px;
      font-size: 10px;
      color: #8a8a84;
    }
    .dos-sig-name {
      font-size: 11px;
      font-weight: 700;
      color: #121212;
    }
    .dos-sign-col {
      width: 138px;
      display: flex;
      flex-direction: column;
      align-items: center;
      text-align: center;
      justify-self: end;
    }
    .dos-sign-kicker {
      font-size: 9px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.055em;
      color: #2c2c2a;
      margin-bottom: 4px;
    }
    .dos-qr-wrap {
      padding: 4px;
      border: 1px solid #dfdfd9;
      background: #ffffff;
      margin-bottom: 4px;
    }
    .dos-qr-img {
      width: 72px;
      height: 72px;
      display: block;
    }
    .dos-qr-placeholder {
      width: 72px;
      height: 72px;
      background: #f4f4f2;
    }
    .dos-sign-org {
      font-size: 10px;
      font-weight: 800;
      text-transform: uppercase;
      letter-spacing: 0.03em;
      color: #121212;
    }
    .dos-sign-code {
      margin-top: 1px;
      font-size: 9.5px;
      font-weight: 600;
      color: #575752;
      text-decoration: underline;
      text-underline-offset: 2px;
      word-break: break-all;
    }
  </style>
</head>
<body>
  ${toolbarHtml}
  <main id="a4-deck" class="a4-deck"></main>

  <div id="a4-sandbox" class="a4-measure-sandbox no-print" aria-hidden="true">
    <header id="tpl-head-full" class="dos-head a4-measure-item">
      <div class="dos-brand-copy">
        <strong class="dos-org-name">
          <span class="dos-org-line">${escapeHtml(coopLines.line1)}</span>
          ${coopLines.line2 ? `<span class="dos-org-line">${escapeHtml(coopLines.line2)}</span>` : ""}
        </strong>
        <span class="dos-org-sub">${escapeHtml(coopSubLine)}</span>
      </div>
      <div class="dos-title-block">
        <h1 class="dos-main-title">${escapeHtml(shortMainTitle)}</h1>
        <div class="dos-date-line">Ngày xuất hồ sơ: <span>${day}/${month}/${year}</span></div>
      </div>
    </header>

    <header id="tpl-head-cont" class="dos-head-cont a4-measure-item">
      <strong class="dos-cont-org">${escapeHtml(coopLegalRaw)}</strong>
      <span class="dos-cont-meta">${escapeHtml(contRightMeta)}</span>
    </header>

    <footer id="tpl-foot" class="a4-sheet-footer a4-measure-item">
      <span class="a4-sheet-footer-left">${escapeHtml(coopLegalRaw)} (${escapeHtml(coopSubLine)}) - Xuất lúc ${escapeHtml(exportedAtLabel)}</span>
      <span class="a4-sheet-footer-page" data-page-slot="1">Trang 1 / 1</span>
    </footer>

    <div id="a4-sections" class="a4-measure-item">
      ${partiesHtml}
      ${ledgerSectionHtml}
      ${summaryBlockHtml}
      ${appendixSectionsHtml.join("\n")}
      ${closingBlockHtml}
    </div>
  </div>

  ${buildA4PaginatorScript()}
</body>
</html>`;
}
