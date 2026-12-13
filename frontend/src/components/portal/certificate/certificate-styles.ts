import { CERTIFICATE_MOBILE_CSS } from "./certificate-mobile-styles";

export const CERTIFICATE_MODAL_CSS = `
/* ── Backdrop mờ nền đen (không dùng backdrop-filter để cuộn 60fps không nóng GPU) ── */
.cert-modal-backdrop {
  position: fixed;
  inset: 0;
  z-index: 9999;
  background: rgba(15, 23, 42, 0.82);
  overflow-y: auto;
  overflow-x: auto;
  overscroll-behavior: contain;
  -webkit-overflow-scrolling: touch;
  touch-action: pan-x pan-y pinch-zoom;
  padding: 24px 16px;
  display: flex;
  justify-content: center;
  align-items: flex-start;
  animation: none;
}
@keyframes certMobileSlideUp {
  from { transform: translate3d(0, 100%, 0); }
  to { transform: translate3d(0, 0, 0); }
}
.cert-modal-container {
  width: 100%;
  max-width: 790px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  margin: auto;
  backface-visibility: hidden;
  -webkit-backface-visibility: hidden;
  animation: certMobileSlideUp 0.38s cubic-bezier(0.16, 1, 0.3, 1) both;
}

/* ── Thanh điều khiển phía trên ── */
.cert-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px 12px;
  padding: 10px 14px;
  background: #1e293b;
  color: #ffffff;
  border-radius: var(--r-lg, 18px);
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.2);
}
.cert-view-mode-switch {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 3px;
  background: rgba(255, 255, 255, 0.1);
  border-radius: calc(var(--r-btn-sm, 7px) + 3px);
  max-width: 100%;
  overflow-x: auto;
  scrollbar-width: none;
}
.cert-view-mode-switch::-webkit-scrollbar {
  display: none;
}
.cert-view-mode-btn {
  height: 30px;
  padding: 0 11px;
  border: none;
  outline: none;
  border-radius: 5px;
  background: transparent;
  color: rgba(255, 255, 255, 0.82);
  font-family: inherit;
  font-size: 12.5px;
  font-weight: 600;
  white-space: nowrap;
  cursor: pointer;
  transition: background-color 0.15s ease, color 0.15s ease;
}
.cert-view-mode-btn:hover {
  color: #ffffff;
  background: rgba(255, 255, 255, 0.08);
}
.cert-view-mode-btn.is-active {
  background: #ffffff;
  color: #0f172a;
}
.cert-toolbar-left {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
  flex: 1;
}
.cert-drawer-back-btn {
  display: none;
}
.cert-status-badge {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  font-weight: 600;
  color: #34d399;
  min-width: 0;
}
.cert-toolbar-right {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-shrink: 0;
}
.cert-btn-action {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 7px 14px;
  background: #ffffff;
  color: #0084ff;
  border: none;
  outline: none;
  border-radius: var(--r-btn, 9px);
  font-size: 13px;
  font-weight: 600;
  white-space: nowrap;
  flex-shrink: 0;
  cursor: pointer;
  box-shadow: var(--shadow-card-sm);
  transition: background 0.15s ease, color 0.15s ease, box-shadow 0.15s ease;
}
.cert-btn-text-mobile {
  display: none;
}
.cert-btn-action:hover:not(:disabled) {
  background: #f5f9ff;
  color: #006ee6;
  box-shadow: var(--shadow-btn-hover, var(--shadow-card-sm));
}
.cert-btn-action:disabled {
  opacity: 0.72;
  cursor: wait;
}
.cert-btn-print {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 7px 12px;
  background: #ffffff;
  color: #0084ff;
  border: none;
  outline: none;
  border-radius: var(--r-btn, 9px);
  font-size: 13px;
  font-weight: 600;
  white-space: nowrap;
  flex-shrink: 0;
  cursor: pointer;
  box-shadow: var(--shadow-card-sm);
  transition: background 0.15s ease, color 0.15s ease, box-shadow 0.15s ease;
}
.cert-btn-print:hover {
  background: #f5f9ff;
  color: #006ee6;
  box-shadow: var(--shadow-btn-hover, var(--shadow-card-sm));
}
.cert-btn-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  padding: 0;
  flex-shrink: 0;
  border-radius: 50%;
  background: transparent;
  color: #ffffff;
  --close-circle-bg: rgba(18, 18, 18, 0.48);
  --close-circle-border: rgba(255, 255, 255, 0.28);
  border: none;
  cursor: pointer;
  transition: opacity 0.15s ease, transform 0.15s ease;
}
.cert-btn-close:hover {
  background: transparent;
  opacity: 0.78;
}

/* ── TỜ GIẤY CHUẨN A4 PHẲNG VUÔNG GÓC (DESKTOP) ── */
.cert-paper-shadow-wrap {
  position: relative;
}
.cert-paper {
  position: relative;
  width: 100%;
  max-width: 790px;
  min-height: 1117px;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  background: #ffffff;
  color: #0f172a;
  border: 1px solid #d4d4d2;
  border-radius: 0;
  box-shadow: 0 4px 16px rgba(15, 23, 42, 0.1);
  padding: 30px 38px 24px;
  font-family: var(--font-body-stack), "Bai Jamjuree", Arial, Helvetica, sans-serif;
  line-height: 1.42;
  overflow: hidden;
}
.cert-watermark {
  position: absolute;
  top: 52%;
  left: 50%;
  width: 340px;
  height: 302px;
  transform: translate(-50%, -50%) rotate(-16deg);
  pointer-events: none;
  user-select: none;
  color: #dc2626;
  opacity: 0.105;
  z-index: 1;
}
.cert-mobile-a4-canvas .cert-watermark {
  width: 228px;
  height: 202px;
}

/* 1. Header công văn */
.cert-header-row {
  position: relative;
  z-index: 2;
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
}
.cert-org-col {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  flex: 1;
}
.cert-crest {
  flex-shrink: 0;
  margin-top: 2px;
}
.cert-org-text {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.cert-ministry {
  font-size: 11px;
  font-weight: 700;
  color: #475569;
  letter-spacing: 0.03em;
}
.cert-center-name {
  font-size: 13.5px;
  font-weight: 900;
  color: #0f2942;
  letter-spacing: -0.01em;
  text-transform: uppercase;
}
.cert-lab-branch {
  font-size: 11px;
  font-style: italic;
  color: #64748b;
}
.cert-meta-col {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 2px;
  flex-shrink: 0;
}
.cert-doc-number,
.cert-puc-code {
  font-size: 11.5px;
  color: #334155;
}
.cert-doc-number strong,
.cert-puc-code strong {
  color: #0f2942;
  font-family: var(--font-num-stack, -apple-system, "Segoe UI", Arial, sans-serif);
  font-variant-numeric: tabular-nums;
  font-size: 12px;
}
.cert-qr-wrap {
  display: flex;
  flex-direction: column;
  align-items: center;
  margin-top: 4px;
}
.cert-qr-img {
  width: 52px;
  height: 52px;
  border: 1px solid #e2e8f0;
  padding: 2px;
  background: #ffffff;
}
.cert-qr-caption {
  font-size: 9px;
  color: #64748b;
  margin-top: 1px;
}
.cert-double-divider {
  position: relative;
  z-index: 2;
  height: 3px;
  border-top: 1.5px solid #0f2942;
  border-bottom: 0.8px solid #0f2942;
  margin: 10px 0 12px;
}

/* 2. Tiêu đề phiếu */
.cert-title-section {
  position: relative;
  z-index: 2;
  text-align: center;
  margin-bottom: 14px;
}
.cert-main-title {
  font-size: 19.5px;
  font-weight: 900;
  color: #1e3a8a;
  margin: 0;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  line-height: 1.22;
}
.cert-sub-title {
  font-size: 13.5px;
  font-weight: 750;
  color: #0f2942;
  margin: 3px 0 0;
  text-transform: uppercase;
  letter-spacing: 0.02em;
}
.cert-protocol-badge {
  display: inline-block;
  font-size: 10.5px;
  font-style: italic;
  color: #475569;
  margin-top: 3px;
}

/* 3. Khối thông tin mẫu */
.cert-info-block {
  position: relative;
  z-index: 2;
  margin-bottom: 14px;
  font-size: 12px;
  line-height: 1.4;
}
.cert-info-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  column-gap: 18px;
  row-gap: 4px;
}
.cert-col-full {
  grid-column: 1 / -1;
}
.cert-info-row {
  display: flex;
  align-items: baseline;
  gap: 6px;
}
.cert-lbl {
  font-weight: 600;
  color: #334155;
  flex-shrink: 0;
}
.cert-val {
  color: #0f172a;
}
.cert-bold {
  font-weight: 700;
}

/* 4. Bảng kết quả */
.cert-table-section {
  position: relative;
  z-index: 2;
  margin-bottom: 14px;
}
.cert-table-heading {
  font-size: 13px;
  font-weight: 800;
  color: #0f2942;
  text-transform: uppercase;
  margin-bottom: 5px;
}
.cert-table-wrapper {
  overflow-x: auto;
}
.cert-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 11.5px;
  border: 1px solid #334155;
}
.cert-table th,
.cert-table td {
  border: 1px solid #475569;
  padding: 5.5px 7px;
  vertical-align: middle;
  line-height: 1.32;
}
.cert-table th {
  background: #f1f5f9;
  color: #0f2942;
  font-weight: 800;
  text-align: center;
  font-size: 11px;
  letter-spacing: 0.02em;
}
.cert-sub-note {
  font-size: 10.5px;
  color: #64748b;
  font-style: italic;
  margin-top: 1px;
}
.cert-print-root .text-center,
.cert-paper .text-center {
  text-align: center;
}
.cert-print-root .font-bold,
.cert-paper .font-bold {
  font-weight: 700;
}
.cert-print-root .val-ok,
.cert-paper .val-ok {
  color: #15803d;
  font-size: 13px;
}
.cert-print-root .val-exceed,
.cert-paper .val-exceed {
  color: #dc2626;
  font-size: 13px;
}
.cert-tag-pass {
  display: inline-block;
  font-size: 9.5px;
  font-weight: 700;
  color: #15803d;
  background: #dcfce7;
  border-radius: 4px;
  padding: 1px 5px;
  margin-top: 2px;
}
.cert-tag-zero {
  display: inline-block;
  font-size: 9.5px;
  font-weight: 700;
  color: #475569;
  background: #f1f5f9;
  border-radius: 4px;
  padding: 1px 5px;
  margin-top: 2px;
}

/* 5. Khối kết luận */
.cert-conclusion-block {
  position: relative;
  z-index: 2;
  background: #f8fafc;
  border: 1px solid #cbd5e1;
  border-radius: 6px;
  padding: 10px 12px;
  margin-bottom: 12px;
  font-size: 11.5px;
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.cert-conclusion-line {
  font-size: 12px;
  line-height: 1.38;
}
.cert-concl-title {
  font-weight: 900;
  text-decoration: underline;
  color: #0f2942;
}
.cert-concl-pass {
  color: #15803d;
  font-weight: 750;
}
.cert-concl-fail {
  color: #dc2626;
  font-weight: 750;
}
.cert-protocol-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px;
  border-top: 1px dashed #cbd5e1;
  padding-top: 6px;
  color: #334155;
}
.cert-checkbox-group {
  display: inline-flex;
  gap: 10px;
}
.cert-box {
  font-family: var(--font-num-stack, -apple-system, "Segoe UI", Arial, sans-serif);
  font-variant-numeric: tabular-nums;
  font-size: 12px;
}
.cert-box.checked {
  color: #0f2942;
  font-weight: 700;
}
.cert-notes-line {
  font-size: 11px;
  color: #64748b;
  line-height: 1.4;
}
.cert-notes-lbl {
  font-weight: 700;
  color: #334155;
}
.cert-dispatch-time {
  font-size: 11.5px;
  color: #334155;
}

/* 6. Khối đối chiếu hồ sơ gốc phòng thử nghiệm */
.cert-verify-summary-box {
  position: relative;
  z-index: 2;
  margin-top: 0;
  margin-bottom: 12px;
  padding: 10px 12px;
  border: 1px solid #d4d4d2;
  border-radius: 6px;
  background: #f7f7f5;
  font-variant-numeric: tabular-nums;
}
.cert-verify-summary-head {
  font-size: 10.5px;
  font-weight: 700;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: #14372f;
  margin-bottom: 6px;
  padding-bottom: 5px;
  border-bottom: 1px solid #e2e5e3;
}
.cert-verify-summary-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 6px 14px;
  margin-bottom: 6px;
}
.cert-verify-summary-item {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.cert-verify-lbl {
  font-size: 10.5px;
  color: #5f6d66;
}
.cert-verify-val {
  font-size: 11.5px;
  font-weight: 600;
  color: #121212;
  word-break: break-word;
}
.cert-verify-code {
  font-family: var(--font-num-stack, monospace);
  font-variant-numeric: tabular-nums;
  font-size: 10.5px;
  color: #14372f;
  background: #ffffff;
  border: 1px solid #d4d4d2;
  border-radius: 4px;
  padding: 2px 6px;
  word-break: break-all;
}
.cert-verify-summary-note {
  font-size: 10.5px;
  line-height: 1.45;
  color: #5f5f5c;
}
.cert-verify-inline-link {
  color: #14372f;
  font-weight: 600;
  text-decoration: underline;
}
.cert-verify-summary-box.is-mobile {
  margin-top: 8px;
  margin-bottom: 10px;
  padding: 9px 11px;
}
.cert-verify-summary-box.is-mobile .cert-verify-summary-head {
  font-size: 9.2px;
  margin-bottom: 6px;
  padding-bottom: 4px;
}
.cert-verify-summary-box.is-mobile .cert-verify-lbl {
  font-size: 8.8px;
}
.cert-verify-summary-box.is-mobile .cert-verify-val {
  font-size: 9.5px;
}
.cert-verify-summary-box.is-mobile .cert-verify-code {
  font-size: 8.6px;
}
.cert-verify-summary-box.is-mobile .cert-verify-summary-note {
  font-size: 8.8px;
  line-height: 1.4;
}

/* 7. Chân trang hệ thống */
.cert-footer-row {
  position: relative;
  z-index: 2;
  margin-top: auto;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  border-top: 1px solid #d4d4d2;
  padding-top: 8px;
  font-size: 10.5px;
  color: #5f6d66;
  font-variant-numeric: tabular-nums;
}
.cert-security-hash {
  text-align: right;
  max-width: 320px;
}
.cert-security-hash code {
  background: #f7f7f5;
  border: 1px solid #d4d4d2;
  padding: 1px 5px;
  border-radius: 4px;
  font-size: 10px;
  color: #14372f;
}

/* ── BẢN 2 TRANG A4 LIỀN MẠCH TRÊN MOBILE (MẶC ĐỊNH ẨN TRÊN DESKTOP) ── */
.cert-mobile-a4-stack {
  display: none;
}

/* ── MÀN HÌNH LỚN / LAPTOP: BẬT THẲNG TỪ DƯỚI LÊN ── */
@media screen and (min-width: 760px) {
  .cert-modal-backdrop {
    padding: 0;
    justify-content: flex-end;
    align-items: stretch;
    overflow: hidden;
    background: rgba(15, 23, 42, 0.44);
    -webkit-backdrop-filter: none;
    backdrop-filter: none;
  }
  .cert-modal-container {
    width: clamp(856px, 50vw, 94vw);
    max-width: clamp(856px, 50vw, 94vw);
    height: 100vh;
    height: 100dvh;
    margin: 0;
    gap: 0;
    border-radius: var(--r-lg, 18px) 0 0 var(--r-lg, 18px);
    background: rgba(255, 255, 255, 0.996);
    box-shadow: -16px 0 48px rgba(15, 23, 42, 0.18), -1px 0 0 rgba(15, 23, 42, 0.06);
    overflow: hidden;
    animation: certMobileSlideUp 0.38s cubic-bezier(0.16, 1, 0.3, 1) both;
  }
  .cert-toolbar {
    flex-shrink: 0;
    padding: 16px 24px;
    background: transparent;
    color: #0f172a;
    border-radius: 0;
    border-top-left-radius: inherit;
    border-bottom: 1px solid rgba(15, 23, 42, 0.08);
    box-shadow: none;
  }
  .cert-toolbar .cert-btn-action,
  .cert-toolbar .cert-btn-print {
    background: #f8f8f8;
    box-shadow: none;
  }
  .cert-toolbar .cert-btn-action:hover:not(:disabled),
  .cert-toolbar .cert-btn-print:hover {
    background: #f0f0f0;
  }
  .cert-toolbar .cert-view-mode-switch {
    background: #e8e8e8;
  }
  .cert-toolbar .cert-view-mode-btn {
    color: #5f6d66;
  }
  .cert-toolbar .cert-view-mode-btn:hover {
    color: #0f172a;
    background: rgba(255, 255, 255, 0.5);
  }
  .cert-toolbar .cert-view-mode-btn.is-active {
    background: #ffffff;
    color: #0f172a;
  }
  .cert-drawer-back-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 40px;
    height: 40px;
    padding: 0;
    border: none;
    border-radius: 0;
    background: transparent;
    box-shadow: none;
    color: #111827;
    cursor: pointer;
    flex-shrink: 0;
    transition: opacity 0.16s ease;
  }
  .cert-drawer-back-btn svg {
    transition: transform 0.18s cubic-bezier(0.22, 1, 0.36, 1);
  }
  .cert-drawer-back-btn:hover {
    background: transparent;
    color: #0f172a;
    opacity: 0.72;
  }
  .cert-drawer-back-btn:hover svg {
    transform: translateX(2px);
  }
  .cert-drawer-back-btn:active {
    background: transparent;
    opacity: 0.52;
  }
  .cert-status-badge {
    font-size: 14px;
    color: #0f172a;
  }
  .cert-status-main {
    font-family: var(--font-display-stack, inherit);
    font-size: 16px;
    font-weight: 700;
    letter-spacing: 0.02em;
    text-transform: uppercase;
    color: #0f172a;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .cert-btn-close {
    display: inline-flex;
    color: #121212;
    --close-circle-bg: rgba(18, 18, 18, 0.03);
    --close-circle-border: rgba(18, 18, 18, 0.14);
  }
  .cert-paper-shadow-wrap.cert-desktop-only {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    overflow-x: auto;
    padding: 22px 24px 36px;
    display: flex;
    justify-content: center;
    align-items: flex-start;
    scrollbar-width: none;
  }
}

${CERTIFICATE_MOBILE_CSS}

/* Thiết bị yếu (data-perf="lite"): tắt drop-shadow và mix-blend-mode để cuộn mượt không nóng máy */
html[data-perf="lite"] .cert-paper-shadow-wrap,
html[data-perf="lite"] .cert-mobile-a4-frame {
  filter: none;
}
html[data-perf="lite"] .cert-red-stamp,
html[data-perf="lite"] .cert-m-red-stamp {
  mix-blend-mode: normal;
}

/* ── CHẾ ĐỘ IN ẤN CHUẨN A4 (PRINT MEDIA) ── */
@page {
  size: A4 portrait;
  margin: 10mm 12mm;
}

@media print {
  html,
  body {
    overflow: visible !important;
    height: auto !important;
    min-height: 0 !important;
    margin: 0 !important;
    padding: 0 !important;
    background: #ffffff !important;
  }
  body > *:not(.cert-print-root) {
    display: none !important;
  }
  .cert-modal-backdrop {
    position: static !important;
    inset: auto !important;
    z-index: auto !important;
    display: block !important;
    overflow: visible !important;
    padding: 0 !important;
    margin: 0 !important;
    background: none !important;
    -webkit-backdrop-filter: none !important;
    backdrop-filter: none !important;
    animation: none !important;
  }
  .cert-modal-container {
    display: block !important;
    width: 100% !important;
    max-width: none !important;
    height: auto !important;
    min-height: 0 !important;
    margin: 0 !important;
    padding: 0 !important;
    overflow: visible !important;
    border-radius: 0 !important;
    box-shadow: none !important;
    background: #ffffff !important;
    transform: none !important;
    animation: none !important;
  }
  .cert-print-root .no-print,
  .cert-mobile-a4-stack {
    display: none !important;
  }
  .cert-desktop-only,
  .cert-paper-shadow-wrap.cert-desktop-only {
    display: block !important;
    padding: 0 !important;
    margin: 0 !important;
    overflow: visible !important;
    filter: none !important;
  }
  .cert-paper {
    position: relative !important;
    display: block !important;
    width: 100% !important;
    max-width: none !important;
    min-height: 0 !important;
    height: auto !important;
    padding: 0 !important;
    margin: 0 !important;
    box-sizing: border-box !important;
    border: none !important;
    border-radius: 0 !important;
    box-shadow: none !important;
    clip-path: none !important;
    overflow: visible !important;
    background: #ffffff !important;
  }
  .cert-table-wrapper {
    overflow: visible !important;
  }
  .cert-table thead {
    display: table-header-group !important;
  }
  .cert-table-heading {
    break-after: avoid !important;
    page-break-after: avoid !important;
  }
  .cert-header-row,
  .cert-title-section,
  .cert-info-block,
  .cert-table-section,
  .cert-table,
  .cert-table tr,
  .cert-conclusion-block,
  .cert-verify-summary-box,
  .cert-footer-row {
    break-inside: avoid !important;
    page-break-inside: avoid !important;
  }
  .cert-footer-row {
    margin-top: 10px !important;
  }
  .cert-paper,
  .cert-paper * {
    -webkit-print-color-adjust: exact !important;
    print-color-adjust: exact !important;
  }
  .cert-scan-deck {
    max-width: none !important;
    margin: 0 !important;
    gap: 0 !important;
  }
  .cert-scan-page-block {
    break-before: page !important;
    page-break-before: always !important;
    break-inside: avoid !important;
    page-break-inside: avoid !important;
    margin: 0 !important;
  }
  .cert-scan-a4-sheet {
    border: none !important;
    box-shadow: none !important;
  }
}
`;
