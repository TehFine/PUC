export const CERTIFICATE_MOBILE_CSS = `
/* ── RESPONSIVE MOBILE / TABLET NHỎ (< 760px): HIỂN THỊ 2 TỜ GIẤY ĐÚNG TỶ LỆ A4 (210 : 297) LIỀN MẠCH ── */
@media (max-width: 759px) {
  .cert-modal-backdrop {
    padding: 10px 8px 22px;
  }
  .cert-toolbar {
    padding: 6px 10px;
    gap: 8px;
    border-radius: var(--r-lg, 18px);
  }
  .cert-status-badge {
    min-width: 0;
    line-height: 1.25;
  }
  .cert-status-main {
    font-size: 13px;
    font-weight: 700;
    color: #ffffff;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .cert-toolbar-right {
    gap: 7px;
  }
  .cert-btn-action {
    padding: 7px 11px;
    font-size: 11.5px;
    border-radius: var(--r-btn, 9px);
    gap: 5px;
  }
  .cert-btn-text-desktop {
    display: none;
  }
  .cert-btn-text-mobile {
    display: inline;
  }
  .cert-btn-print {
    padding: 7px 11px;
    font-size: 11.5px;
  }
  .cert-btn-close {
    width: var(--close-btn-size, 34px);
    height: var(--close-btn-size, 34px);
    border-radius: 50%;
  }
  .cert-desktop-only {
    display: none;
  }
  .cert-mobile-a4-stack {
    display: flex;
    flex-direction: column;
    gap: 14px;
    width: 100%;
    max-width: 540px;
    margin: 0 auto;
  }
  .cert-mobile-a4-frame {
    position: relative;
    width: 100%;
    aspect-ratio: 210 / 297;
  }
  .cert-mobile-a4-canvas {
    position: absolute;
    top: 0;
    left: 0;
    width: 520px;
    height: 735.43px;
    transform: scale(var(--sheet-scale, 0.68));
    transform-origin: top left;
    background: #ffffff;
    color: #0f172a;
    border: 1px solid #d4d4d2;
    border-radius: 0;
    box-shadow: 0 4px 14px rgba(15, 23, 42, 0.14);
    padding: 22px 24px 16px;
    box-sizing: border-box;
    font-family: var(--font-body-stack), "Bai Jamjuree", Arial, Helvetica, sans-serif;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    overflow: hidden;
  }
  .cert-m-running-header {
    position: relative;
    z-index: 2;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding-bottom: 7px;
    border-bottom: 1px solid #cbd5e1;
    font-size: 9px;
    color: #475569;
  }
  .cert-m-running-title {
    font-weight: 800;
    color: #0f2942;
    letter-spacing: 0.02em;
  }
  .cert-m-running-title em {
    font-weight: 500;
    color: #64748b;
  }
  .cert-m-running-code {
    font-size: 8.8px;
    color: #475569;
    white-space: nowrap;
  }
  .cert-m-running-code strong {
    color: #0f2942;
    font-family: var(--font-num-stack, -apple-system, "Segoe UI", Arial, sans-serif);
    font-variant-numeric: tabular-nums;
  }
  .cert-m-top-group {
    position: relative;
    z-index: 2;
  }
  .cert-m-header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 10px;
  }
  .cert-m-org {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    flex: 1;
    min-width: 0;
  }
  .cert-m-org-text {
    display: flex;
    flex-direction: column;
    gap: 1.5px;
  }
  .cert-m-ministry {
    font-size: 8.8px;
    font-weight: 700;
    color: #475569;
    letter-spacing: 0.02em;
  }
  .cert-m-center {
    font-size: 10.3px;
    font-weight: 900;
    color: #0f2942;
    line-height: 1.22;
    text-transform: uppercase;
  }
  .cert-m-branch {
    font-size: 8.8px;
    font-style: italic;
    color: #64748b;
  }
  .cert-m-meta {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 1.5px;
    flex-shrink: 0;
  }
  .cert-m-doc {
    font-size: 9.2px;
    color: #334155;
    white-space: nowrap;
  }
  .cert-m-doc strong {
    color: #0f2942;
    font-family: var(--font-num-stack, -apple-system, "Segoe UI", Arial, sans-serif);
    font-variant-numeric: tabular-nums;
    font-size: 9.6px;
  }
  .cert-m-qr {
    display: flex;
    flex-direction: column;
    align-items: center;
    margin-top: 2px;
  }
  .cert-m-qr img {
    width: 40px;
    height: 40px;
    border: 1px solid #e2e8f0;
    padding: 1.5px;
    background: #ffffff;
  }
  .cert-m-qr span {
    font-size: 7.2px;
    color: #64748b;
    margin-top: 1px;
  }
  .cert-m-divider {
    height: 3px;
    border-top: 1.4px solid #0f2942;
    border-bottom: 0.8px solid #0f2942;
    margin: 8px 0 9px;
  }
  .cert-m-title-box {
    text-align: center;
  }
  .cert-m-main-title {
    font-size: 16px;
    font-weight: 900;
    color: #1e3a8a;
    letter-spacing: 0.03em;
    line-height: 1.2;
  }
  .cert-m-sub-title {
    font-size: 11px;
    font-weight: 800;
    color: #0f2942;
    margin-top: 2px;
    letter-spacing: 0.015em;
  }
  .cert-m-protocol {
    font-size: 8.8px;
    font-style: italic;
    color: #475569;
    margin-top: 2px;
  }
  .cert-m-info-grid {
    position: relative;
    z-index: 2;
    display: grid;
    grid-template-columns: 1fr 1fr;
    column-gap: 12px;
    row-gap: 4.5px;
    font-size: 9.8px;
    line-height: 1.34;
    background: rgba(248, 250, 252, 0.72);
    border: 1px solid #e2e8f0;
    border-radius: 6px;
    padding: 8px 10px;
  }
  .cert-m-info-item {
    display: flex;
    align-items: baseline;
    gap: 4px;
    min-width: 0;
  }
  .cert-m-full {
    grid-column: 1 / -1;
    padding-top: 2px;
    border-top: 1px dashed #e2e8f0;
  }
  .cert-m-lbl {
    font-weight: 600;
    color: #334155;
    flex-shrink: 0;
  }
  .cert-m-val {
    color: #0f172a;
  }
  .cert-m-table-wrap {
    position: relative;
    z-index: 2;
  }
  .cert-m-sec-heading {
    font-size: 10.5px;
    font-weight: 800;
    color: #0f2942;
    text-transform: uppercase;
    margin-bottom: 4px;
  }
  .cert-m-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 9.4px;
    border: 1px solid #334155;
    background: rgba(255, 255, 255, 0.85);
  }
  .cert-m-table th,
  .cert-m-table td {
    border: 1px solid #475569;
    padding: 4.5px 5px;
    vertical-align: middle;
    line-height: 1.25;
  }
  .cert-m-table th {
    background: #f1f5f9;
    color: #0f2942;
    font-weight: 800;
    text-align: center;
    font-size: 8.6px;
    letter-spacing: 0.01em;
  }
  .cert-m-note {
    font-size: 8.2px;
    color: #64748b;
    font-style: italic;
    margin-top: 1px;
  }
  .cert-m-sheet-footer {
    position: relative;
    z-index: 2;
    display: flex;
    align-items: center;
    justify-content: space-between;
    border-top: 1px solid #cbd5e1;
    padding-top: 6px;
    font-size: 8.8px;
    color: #64748b;
  }
  .cert-m-sheet-footer strong {
    color: #0f2942;
    font-weight: 800;
  }
  .cert-m-sps-section {
    position: relative;
    z-index: 2;
  }
  .cert-m-sps-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    border: 1px solid #cbd5e1;
    border-radius: 6px;
    background: #f8fafc;
    overflow: hidden;
  }
  .cert-m-sps-cell {
    padding: 7px 9px;
    border-right: 1px solid #e2e8f0;
    border-bottom: 1px solid #e2e8f0;
    display: flex;
    flex-direction: column;
    gap: 2px;
    font-size: 9.4px;
  }
  .cert-m-sps-cell:nth-child(2n) {
    border-right: none;
  }
  .cert-m-sps-cell:nth-child(n + 3) {
    border-bottom: none;
  }
  .cert-m-sps-lbl {
    font-size: 8.6px;
    color: #64748b;
    font-weight: 600;
  }
  .cert-m-sps-val {
    font-size: 9.6px;
    color: #0f2942;
  }
  .cert-m-conclusion-box {
    position: relative;
    z-index: 2;
    background: #f8fafc;
    border: 1px solid #cbd5e1;
    border-radius: 6px;
    padding: 10px 12px;
    font-size: 9.8px;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .cert-m-concl-line {
    font-size: 10.4px;
    line-height: 1.38;
  }
  .cert-m-protocol-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    border-top: 1px dashed #cbd5e1;
    padding-top: 5px;
    color: #334155;
    font-size: 9.4px;
  }
  .cert-m-notes {
    font-size: 9px;
    color: #64748b;
    line-height: 1.38;
  }
  .cert-m-dispatch {
    font-size: 9.4px;
    color: #334155;
  }
  .cert-m-signatures {
    position: relative;
    z-index: 2;
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 14px;
    align-items: end;
    padding: 4px 0;
  }
  .cert-m-sign-date {
    font-size: 9.2px;
    color: #475569;
    margin-bottom: 2px;
  }
  .cert-m-sign-role {
    font-size: 10.2px;
    font-weight: 800;
    color: #0f2942;
    text-transform: uppercase;
  }
  .cert-m-sign-hint {
    font-size: 8.8px;
    font-style: italic;
    color: #64748b;
  }
  .cert-m-handwritten {
    height: 62px;
    display: flex;
    align-items: center;
    justify-content: center;
    margin: 4px 0;
  }
  .cert-m-stamp-area {
    position: relative;
    height: 68px;
    width: 170px;
    display: flex;
    align-items: center;
    justify-content: center;
    margin: 4px 0;
  }
  .cert-m-red-stamp {
    position: absolute;
    top: -16px;
    left: 6px;
    z-index: 3;
    pointer-events: none;
    transform: rotate(-7deg);
    mix-blend-mode: multiply;
  }
  .cert-m-sign-name {
    font-size: 11.2px;
    font-weight: 800;
    color: #0f2942;
  }
  .cert-m-sign-title {
    font-size: 9.2px;
    color: #64748b;
  }
  .cert-m-footer {
    position: relative;
    z-index: 2;
    display: flex;
    align-items: flex-end;
    justify-content: space-between;
    border-top: 1px solid #cbd5e1;
    padding-top: 8px;
    font-size: 8.8px;
    color: #64748b;
  }
  .cert-m-barcode-val {
    font-family: var(--font-num-stack, -apple-system, "Segoe UI", Arial, sans-serif);
    font-variant-numeric: tabular-nums;
    font-size: 8.5px;
    letter-spacing: 0.08em;
    color: #0f2942;
  }
  .cert-m-hash {
    text-align: right;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .cert-m-hash code {
    background: #f1f5f9;
    padding: 1px 4px;
    border-radius: 3px;
    font-size: 8.5px;
    color: #0f2942;
  }
  .cert-m-hash-bottom {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 8px;
  }
  .cert-m-hash-bottom strong {
    color: #0f2942;
    font-weight: 800;
  }
}

/* Màn hình hẹp 320px–380px: thu gọn thanh công cụ để không tràn hoặc che nút tải PDF */
@media (max-width: 380px) {
  .cert-toolbar {
    padding: 8px 9px;
    gap: 6px;
  }
  .cert-toolbar-right {
    gap: 5px;
  }
  .cert-btn-action {
    padding: 6px 9px;
    font-size: 11px;
  }
  .cert-btn-print {
    padding: 6px 8px;
  }
}
`;
