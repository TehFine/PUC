"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CloseCircleIcon } from "@/components/ui/CloseCircleIcon";
import { DownloadIcon, Printer } from "@/components/ui/PublicIcon";
import { toast } from "@/components/ui/Toast";
import { WatermarkStamp } from "@/components/ui/WatermarkStamp";
import { useBackLayer } from "@/lib/back-navigation";
import {
  animatePopupExit,
  attachSmoothSheetSettle,
  resolvePopupExitKind,
} from "@/lib/popup-motion";
import { lockRootScroll } from "@/lib/scroll-lock";
import { formatDate } from "@/utils/format";
import { CertificateMobileA4Stack } from "./certificate/CertificateMobileA4Stack";
import { exportCertPaperToPdf } from "./certificate/certificate-pdf-export";
import { CERTIFICATE_MODAL_CSS } from "./certificate/certificate-styles";
import {
  type CertificateViewMode,
  evaluateCertificateData,
  type LabTestCertificateItem,
  type LabTestCertificateModalProps,
} from "./certificate/certificate.types";
import { LabScanPdfPages } from "./certificate/LabScanPdfPages";
import { useIsDesktopViewport } from "./ui";
import { useSheetSwipe } from "./use-sheet-swipe";

export type { LabTestCertificateItem, LabTestCertificateModalProps };

export default function LabTestCertificateModal({
  test,
  initialViewMode = "both",
  onClose,
}: LabTestCertificateModalProps) {
  const [qrDataUrl, setQrDataUrl] = useState<string>("");
  const [downloading, setDownloading] = useState<boolean>(false);
  const backdropRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const scanSectionRef = useRef<HTMLDivElement>(null);
  const backdropDownRef = useRef<boolean>(false);
  const closingRef = useRef<boolean>(false);
  const onCloseRef = useRef(onClose);
  const paperRef = useRef<HTMLDivElement>(null);
  const mobileStackRef = useRef<HTMLDivElement>(null);
  const [sheetScale, setSheetScale] = useState<number>(0.68);
  const isDesktop = useIsDesktopViewport(760);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  const handleClose = useCallback(() => {
    if (closingRef.current) return;
    closingRef.current = true;
    const exitKind = resolvePopupExitKind("drawer", 760);
    const closeDuration = animatePopupExit(containerRef.current, backdropRef.current, exitKind);
    if (closeDuration <= 0) {
      onCloseRef.current();
      return;
    }
    window.setTimeout(() => {
      onCloseRef.current();
    }, closeDuration);
  }, []);

  useSheetSwipe({
    sheetRef: containerRef,
    handleRef: toolbarRef,
    onDismiss: handleClose,
    enabled: !isDesktop,
  });

  useEffect(
    () => attachSmoothSheetSettle(containerRef.current, backdropRef.current, closingRef),
    [],
  );

  const evalData = useMemo(() => evaluateCertificateData(test), [test]);
  const {
    isPass,
    isCadmiumPass,
    isResiduePass,
    isChlorpyrifosPass,
    isYellowOPass,
    chlorpyrifosDisplay,
    yellowODisplay,
    householdName,
    plotCode,
    pucCodeDisplay,
    hasRealPuc,
    cultivationAddress,
    safeScanUrl,
    year,
    safeCode,
    watermarkCenterText,
  } = evalData;

  const [viewMode, setViewMode] = useState<CertificateViewMode>(() =>
    safeScanUrl ? initialViewMode : "system",
  );
  const effectiveViewMode: CertificateViewMode = safeScanUrl ? viewMode : "system";
  const showSystemA4 = effectiveViewMode === "both" || effectiveViewMode === "system";
  const showOriginalPdf = Boolean(safeScanUrl) && (effectiveViewMode === "both" || effectiveViewMode === "original");

  const scrollToOriginalPdf = useCallback(() => {
    if (!safeScanUrl) return;
    if (viewMode === "system") {
      setViewMode("both");
      window.setTimeout(() => {
        scanSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      }, 60);
      return;
    }
    scanSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [safeScanUrl, viewMode]);

  // Tạo URL QR Code truy xuất hồ sơ kiểm nghiệm gốc (lazy-load thư viện qrcode)
  useEffect(() => {
    let active = true;
    const qrTargetCode = test.plotCode || test.code || "";
    const traceUrl =
      typeof window !== "undefined" && qrTargetCode
        ? `${window.location.origin}/trace/${encodeURIComponent(qrTargetCode)}`
        : "";
    if (traceUrl) {
      void import("qrcode")
        .then((mod) =>
          (mod.default ?? mod).toDataURL(traceUrl, {
            margin: 1,
            width: 140,
            color: { dark: "#0f2942", light: "#ffffff" },
          }),
        )
        .then((url) => {
          if (active) setQrDataUrl(url);
        })
        .catch(() => { });
    }
    return () => {
      active = false;
    };
  }, [test.plotCode, test.code]);

  // Tự động đo chiều rộng khung mobile để scale tờ giấy chuẩn xác tỷ lệ A4 (520 x 735.43)
  useEffect(() => {
    if (isDesktop) return;
    const el = mobileStackRef.current;
    if (!el) return;
    let rafId = 0;
    const measure = () => {
      rafId = 0;
      const w = el.clientWidth;
      if (w > 0) {
        const next = w / 520;
        setSheetScale((prev) => (Math.abs(prev - next) < 0.002 ? prev : next));
      }
    };
    const scheduleMeasure = () => {
      if (rafId) return;
      rafId = window.requestAnimationFrame(measure);
    };
    measure();
    if (typeof ResizeObserver !== "undefined") {
      const ro = new ResizeObserver(scheduleMeasure);
      ro.observe(el);
      return () => {
        if (rafId) window.cancelAnimationFrame(rafId);
        ro.disconnect();
      };
    }
    window.addEventListener("resize", scheduleMeasure, { passive: true });
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      window.removeEventListener("resize", scheduleMeasure);
    };
  }, [isDesktop, showSystemA4]);

  useBackLayer(true, handleClose);

  // Phím ESC đóng modal
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") handleClose();
    };
    window.addEventListener("keydown", handleKey);
    const unlockScroll = lockRootScroll();
    return () => {
      window.removeEventListener("keydown", handleKey);
      unlockScroll();
    };
  }, [handleClose]);

  // In trực tiếp ra máy in khổ A4
  const handlePrint = () => {
    const previousTitle = document.title;
    document.title = `Phieu-kiem-nghiem-${safeCode}`;
    const restoreTitle = () => {
      document.title = previousTitle;
      window.removeEventListener("afterprint", restoreTitle);
    };
    window.addEventListener("afterprint", restoreTitle);
    window.print();
    setTimeout(restoreTitle, 1500);
  };

  // Tải thẳng file PDF khổ A4 về thiết bị (không cần qua hộp thoại chọn máy in)
  const handleDownloadPdf = async () => {
    if (downloading || !paperRef.current) return;
    setDownloading(true);
    try {
      await exportCertPaperToPdf(paperRef.current, `Phieu-kiem-nghiem-${safeCode}.pdf`);
      toast.success("Đã tải PDF phiếu kiểm nghiệm");
    } catch {
      handlePrint();
    } finally {
      setDownloading(false);
    }
  };

  // Gắn trực tiếp dưới <body>: khi in chỉ còn phiếu, không bị nội dung trang phía sau đẩy sang trang trắng
  return createPortal(
    <div
      ref={backdropRef}
      className="cert-modal-backdrop cert-print-root"
      onPointerDown={(e) => {
        backdropDownRef.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        const startedOnBackdrop = backdropDownRef.current;
        backdropDownRef.current = false;
        if (startedOnBackdrop && e.target === e.currentTarget) handleClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label="Phiếu trả kết quả kiểm nghiệm"
    >
      <div ref={containerRef} className="cert-modal-container">
        {/* THANH ĐIỀU KHIỂN THAO TÁC NGOÀI TỜ GIẤY (NO-PRINT) */}
        <div ref={toolbarRef} className="cert-toolbar no-print">
          {safeScanUrl ? (
            <div className="cert-view-mode-switch" role="group" aria-label="Chế độ hiển thị phiếu kiểm nghiệm">
              <button
                type="button"
                className={`cert-view-mode-btn ${effectiveViewMode === "both" ? "is-active" : ""}`}
                onClick={() => setViewMode("both")}
              >
                Xem cả 2 bản
              </button>
              <button
                type="button"
                className={`cert-view-mode-btn ${effectiveViewMode === "system" ? "is-active" : ""}`}
                onClick={() => setViewMode("system")}
              >
                Phiếu điện tử
              </button>
              <button
                type="button"
                className={`cert-view-mode-btn ${effectiveViewMode === "original" ? "is-active" : ""}`}
                onClick={() => setViewMode("original")}
              >
                Bản chụp gốc
              </button>
            </div>
          ) : (
            <div className="cert-toolbar-left" />
          )}

          <div className="cert-toolbar-right">
            {showSystemA4 && (
              <button
                type="button"
                className="cert-btn-action"
                onClick={() => void handleDownloadPdf()}
                disabled={downloading}
                title="Tải phiếu PDF khổ A4"
              >
                <DownloadIcon size={15} aria-hidden="true" />
                <span>{downloading ? "Đang tải…" : "Tải phiếu PDF"}</span>
              </button>
            )}
            <button
              type="button"
              className="cert-btn-print"
              onClick={handlePrint}
              title="In phiếu kiểm nghiệm khổ A4"
              aria-label="In phiếu"
            >
              <Printer size={15} />
              <span className="cert-btn-print-label">In</span>
            </button>
            <button
              type="button"
              className="cert-btn-close"
              onClick={handleClose}
              title="Đóng"
              aria-label="Đóng"
            >
              <CloseCircleIcon size={34} />
            </button>
          </div>
        </div>

        {/* 1. BẢN DESKTOP & PRINT: 1 TỜ GIẤY A4 CHUẨN PHẲNG (790 x 1117) */}
        {showSystemA4 && (
          <div className="cert-paper-shadow-wrap cert-desktop-only">
            <div ref={paperRef} className="cert-paper">
              <div className="cert-watermark" aria-hidden="true">
                <WatermarkStamp
                  topText="HTX NÔNG NGHIỆP CƯ NÉ"
                  centerText={watermarkCenterText}
                  bottomText="ĐỐI CHIẾU BẢN SCAN LAB"
                />
              </div>

              <div className="cert-header-row">
                <div className="cert-org-col">
                  <div className="cert-org-text">
                    <div className="cert-ministry">
                      HỆ THỐNG QUẢN LÝ VÙNG TRỒNG VÀ TRUY XUẤT NGUỒN GỐC PUC
                    </div>
                    <div className="cert-center-name">
                      HỢP TÁC XÃ NÔNG NGHIỆP CƯ NÉ - XÃ KRÔNG BÚK, TỈNH ĐẮK LẮK
                    </div>
                    <div className="cert-lab-branch">
                      Đơn vị thử nghiệm thực hiện: {test.lab}
                      {test.labAccreditationCode ? `, ${test.labAccreditationCode}` : ""}
                    </div>
                  </div>
                </div>

                <div className="cert-meta-col">
                  <div className="cert-doc-number">
                    <span>Số hồ sơ: </span>
                    <strong>
                      LAB-{test.code}/PKN-{year}
                    </strong>
                  </div>
                  <div className="cert-puc-code">
                    <span>Mã PUC: </span>
                    <strong>{pucCodeDisplay}</strong>
                  </div>
                  {qrDataUrl && (
                    <a
                      href={`/trace/${encodeURIComponent(plotCode)}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="cert-qr-wrap"
                      style={{ textDecoration: "none", color: "inherit", cursor: "pointer" }}
                      title={`Bấm vào mã QR để mở trang truy xuất nguồn gốc thửa ${plotCode}`}
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={qrDataUrl} alt="Mã QR tra cứu truy xuất" className="cert-qr-img" />
                      <span className="cert-qr-caption">Quét tra cứu thửa</span>
                    </a>
                  )}
                </div>
              </div>

              <div className="cert-double-divider" />

              <div className="cert-title-section">
                <h1 className="cert-main-title">PHIẾU TRÍCH XUẤT KẾT QUẢ KIỂM NGHIỆM</h1>
                <h2 className="cert-sub-title">CHẤT LƯỢNG NÔNG SẢN VÀ DƯ LƯỢNG THUỐC BVTV</h2>
                <div className="cert-protocol-badge">
                  (Theo Nghị định thư GACC Lệnh 248/249 và Quy chuẩn Kỹ thuật Quốc gia VietGAP)
                </div>
              </div>

              <div className="cert-info-block">
                <div className="cert-info-grid">
                  <div className="cert-info-row">
                    <span className="cert-lbl">Tên chủ hộ sản xuất:</span>
                    <span className="cert-val cert-bold">{householdName}</span>
                  </div>
                  <div className="cert-info-row">
                    <span className="cert-lbl">Mã số vùng trồng (PUC) và Thửa:</span>
                    <span className="cert-val cert-bold">
                      {hasRealPuc
                        ? `${pucCodeDisplay} - Thửa ${plotCode}`
                        : `Thửa ${plotCode} (Mã PUC: Chưa cập nhật)`}
                    </span>
                  </div>

                  <div className="cert-info-row">
                    <span className="cert-lbl">Địa chỉ canh tác:</span>
                    <span className="cert-val">{cultivationAddress}</span>
                  </div>
                  <div className="cert-info-row">
                    <span className="cert-lbl">Đối tượng mẫu thử:</span>
                    <span className="cert-val">
                      Quả sầu riêng tươi (<em>Durio zibethinus</em> - Monthong, Ri6)
                    </span>
                  </div>

                  <div className="cert-info-row">
                    <span className="cert-lbl">Đơn vị quản lý gửi mẫu:</span>
                    <span className="cert-val">Ban Kiểm soát Kỹ thuật HTX Nông nghiệp Cư Né</span>
                  </div>
                  <div className="cert-info-row">
                    <span className="cert-lbl">Ngày lấy mẫu:</span>
                    <span className="cert-val cert-bold">{formatDate(test.sampledOn)}</span>
                  </div>

                  <div className="cert-info-row">
                    <span className="cert-lbl">Đơn vị kiểm nghiệm (Lab):</span>
                    <span className="cert-val">{test.lab}</span>
                  </div>
                  <div className="cert-info-row">
                    <span className="cert-lbl">Mã nhận diện mẫu thử:</span>
                    <span className="cert-val">Mẫu đại diện nguyên quả, mã hồ sơ {test.code}</span>
                  </div>

                  <div className="cert-info-row cert-col-full">
                    <span className="cert-lbl">Chỉ tiêu theo dõi:</span>
                    <span className="cert-val">
                      Kim loại nặng Cadimi (Cd), Tổng dư lượng BVTV, Hoạt chất cấm Chlorpyrifos, Phẩm
                      nhuộm Vàng O (Auramine O).
                    </span>
                  </div>

                  <div className="cert-info-row cert-col-full">
                    <span className="cert-lbl">Phương pháp phân tích tham chiếu:</span>
                    <span className="cert-val">
                      Sắc ký khí và lỏng khối phổ (GC-MS/MS, LC-MS/MS), Quang phổ hấp thụ nguyên tử
                      AAS (AOAC 2007.01, TCVN 7602:2007).
                    </span>
                  </div>
                </div>
              </div>

              <div className="cert-table-section">
                <div className="cert-table-heading">
                  <strong>KẾT QUẢ THỬ NGHIỆM:</strong>
                </div>

                <div className="cert-table-wrapper">
                  <table className="cert-table">
                    <thead>
                      <tr>
                        <th style={{ width: "5%" }}>STT</th>
                        <th style={{ width: "32%" }}>TÊN CHỈ TIÊU KIỂM NGHIỆM</th>
                        <th style={{ width: "23%" }}>PHƯƠNG PHÁP THỬ</th>
                        <th style={{ width: "10%" }}>ĐƠN VỊ</th>
                        <th style={{ width: "14%" }}>KẾT QUẢ</th>
                        <th style={{ width: "16%" }}>NGƯỠNG CHO PHÉP</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr>
                        <td className="text-center">01</td>
                        <td>
                          <strong>Hàm lượng Cadimi (Cd)</strong>
                          <div className="cert-sub-note">Kim loại nặng theo Lệnh 248/249</div>
                        </td>
                        <td>TCVN 7602:2007 (F-AAS)</td>
                        <td className="text-center">mg/kg</td>
                        <td className="text-center font-bold">
                          <span className={isCadmiumPass ? "val-ok" : "val-exceed"}>
                            {test.cdMgKg}
                          </span>
                        </td>
                        <td className="text-center">
                          &le; 0.05 mg/kg
                          <div className="cert-tag-pass">&le; GACC</div>
                        </td>
                      </tr>

                      <tr>
                        <td className="text-center">02</td>
                        <td>
                          <strong>Tổng dư lượng hóa chất BVTV</strong>
                          <div className="cert-sub-note">Nhóm Phospho &amp; Cúc tổng hợp</div>
                        </td>
                        <td>AOAC 2007.01 (LC-MS/MS)</td>
                        <td className="text-center">mg/kg</td>
                        <td className="text-center font-bold">
                          <span className={isResiduePass ? "val-ok" : "val-exceed"}>
                            {test.residueMgKg}
                          </span>
                        </td>
                        <td className="text-center">
                          &le; 0.10 mg/kg
                          <div className="cert-tag-pass">VietGAP</div>
                        </td>
                      </tr>

                      <tr>
                        <td className="text-center">03</td>
                        <td>
                          <strong>Hoạt chất Chlorpyrifos Ethyl</strong>
                          <div className="cert-sub-note">Danh mục cấm theo TT 10/2024</div>
                        </td>
                        <td>TCVN 8938:2011 (GC-MS)</td>
                        <td className="text-center">mg/kg</td>
                        <td className="text-center font-bold">
                          <span className={isChlorpyrifosPass ? "val-ok" : "val-exceed"}>
                            {chlorpyrifosDisplay}
                          </span>
                        </td>
                        <td className="text-center">
                          KPH (Cấm tuyệt đối)
                          <div className="cert-tag-zero">LOD: 0.01</div>
                        </td>
                      </tr>

                      <tr>
                        <td className="text-center">04</td>
                        <td>
                          <strong>Chất cấm Vàng O (Auramine O)</strong>
                          <div className="cert-sub-note">Phẩm nhuộm công nghiệp cấm</div>
                        </td>
                        <td>Phương pháp LC-MS/MS</td>
                        <td className="text-center">Định tính</td>
                        <td className="text-center font-bold">
                          <span className={isYellowOPass ? "val-ok" : "val-exceed"}>
                            {yellowODisplay}
                          </span>
                        </td>
                        <td className="text-center">
                          Âm tính (Cấm tuyệt đối)
                          <div className="cert-tag-zero">Zero-tolerance</div>
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="cert-conclusion-block">
                <div className="cert-conclusion-line">
                  <span className="cert-concl-title">KẾT LUẬN ĐỐI CHIẾU NGƯỠNG: </span>
                  {isPass ? (
                    <strong className="cert-concl-pass">
                      Mẫu sầu riêng ĐẠT NGƯỠNG AN TOÀN VỆ SINH THỰC PHẨM theo tiêu chí theo dõi vùng
                      trồng xuất khẩu sang thị trường Trung Quốc (Lệnh 248/249 GACC và tiêu chuẩn
                      VietGAP).
                    </strong>
                  ) : (
                    <strong className="cert-concl-fail">
                      MẪU KIỂM NGHIỆM KHÔNG ĐẠT NGƯỠNG AN TOÀN. Tồn tại chỉ số vượt mức cho phép, tạm
                      dừng thu hoạch tại thửa {plotCode} để xử lý khoanh vùng.
                    </strong>
                  )}
                </div>

                <div className="cert-notes-line">
                  <span className="cert-notes-lbl">Ghi chú: </span>
                  <em>
                    (1) KPH: Không phát hiện (dưới giới hạn định lượng LOD = 0.01 mg/kg). (2) Số liệu
                    trên được trích xuất nguyên trạng từ hồ sơ mẫu {test.code} ghi nhận trên hệ thống
                    PUC của HTX Nông nghiệp Cư Né.
                  </em>
                </div>

                <div className="cert-dispatch-time">
                  <span>Ngày lấy mẫu ghi nhận: </span>
                  <strong>{formatDate(test.sampledOn)}</strong>
                </div>
              </div>

              <div className="cert-verify-summary-box">
                <div className="cert-verify-summary-head">
                  THÔNG TIN ĐỐI CHIẾU PHIẾU KẾT QUẢ GỐC CỦA PHÒNG THỬ NGHIỆM
                </div>
                <div className="cert-verify-summary-grid">
                  <div className="cert-verify-summary-item">
                    <span className="cert-verify-lbl">Đơn vị thử nghiệm thực hiện:</span>
                    <strong className="cert-verify-val">
                      {test.lab}
                      {test.labAccreditationCode ? `, ${test.labAccreditationCode}` : ""}
                    </strong>
                  </div>
                  <div className="cert-verify-summary-item">
                    <span className="cert-verify-lbl">Ngày lấy mẫu kiểm định:</span>
                    <strong className="cert-verify-val">{formatDate(test.sampledOn)}</strong>
                  </div>
                  <div className="cert-verify-summary-item">
                    <span className="cert-verify-lbl">Mã đối chiếu phòng Lab:</span>
                    <strong className="cert-verify-val">
                      {test.externalVerifyCode || "Đối chiếu theo số phiếu gốc"}
                    </strong>
                  </div>
                </div>
                <div className="cert-verify-summary-note">
                  Tài liệu này là bản trích xuất dữ liệu từ Hệ thống Quản lý Vùng trồng PUC của HTX
                  Nông nghiệp Cư Né, không thay thế chữ ký và con dấu pháp nhân trên phiếu kết quả
                  gốc. Khi làm thủ tục kiểm dịch hoặc thông quan, vui lòng đối chiếu trực tiếp bản
                  scan PDF gốc do phòng thử nghiệm ISO/IEC 17025 phát hành
                  {safeScanUrl ? (
                    <>
                      {" "}(
                      <button
                        type="button"
                        onClick={scrollToOriginalPdf}
                        className="cert-verify-inline-link no-print"
                        style={{
                          border: "none",
                          background: "none",
                          padding: 0,
                          font: "inherit",
                          cursor: "pointer",
                        }}
                      >
                        xem bản PDF gốc đính kèm bên dưới
                      </button>
                      ).
                    </>
                  ) : (
                    "."
                  )}
                </div>
              </div>

              <div className="cert-footer-row">
                <div>
                  Đơn vị quản lý hồ sơ:{" "}
                  <strong>HTX Nông nghiệp Cư Né - Xã Krông Búk, Tỉnh Đắk Lắk</strong>
                </div>
                <div className="cert-security-hash">
                  <span>Mã hồ sơ: </span>
                  <code>
                    LAB-{test.code}/PKN-{year}
                  </code>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* 2. BẢN MOBILE (< 760PX): 2 TỜ GIẤY CHUẨN TỶ LỆ A4 (210 : 297) LIỀN MẠCH */}
        {!isDesktop && showSystemA4 && (
          <CertificateMobileA4Stack
            mobileStackRef={mobileStackRef}
            sheetScale={sheetScale}
            test={test}
            evalData={evalData}
            qrDataUrl={qrDataUrl}
            onFocusOriginalPdf={safeScanUrl ? scrollToOriginalPdf : undefined}
          />
        )}

        {/* 3. BẢN PDF KẾT QUẢ GỐC ĐÍNH KÈM HIỂN THỊ TRỰC TIẾP TRÊN GIAO DIỆN */}
        {showOriginalPdf && safeScanUrl && (
          <div ref={scanSectionRef}>
            <LabScanPdfPages
              scanUrl={safeScanUrl}
              safeCode={safeCode}
              labName={test.lab}
            />
          </div>
        )}
      </div>

      <style>{CERTIFICATE_MODAL_CSS}</style>
    </div>,
    document.body,
  );
}
