"use client";

import type { CSSProperties, RefObject } from "react";
import { WatermarkStamp } from "@/components/ui/WatermarkStamp";
import { formatDate } from "@/utils/format";
import type { EvaluatedCertificateData, LabTestCertificateItem } from "./certificate.types";

interface CertificateMobileA4StackProps {
  mobileStackRef: RefObject<HTMLDivElement | null>;
  sheetScale: number;
  test: LabTestCertificateItem;
  evalData: EvaluatedCertificateData;
  qrDataUrl: string;
  onFocusOriginalPdf?: () => void;
}

export function CertificateMobileA4Stack({
  mobileStackRef,
  sheetScale,
  test,
  evalData,
  qrDataUrl,
  onFocusOriginalPdf,
}: CertificateMobileA4StackProps) {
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
    watermarkCenterText,
  } = evalData;

  return (
    <div
      ref={mobileStackRef}
      className="cert-mobile-a4-stack no-print"
      style={{ "--sheet-scale": sheetScale } as CSSProperties}
    >
      {/* ─── TỜ A4 SỐ 1 / 2: TIÊU ĐỀ, THÔNG TIN MẪU & BẢNG KẾT QUẢ 6 CỘT ─── */}
      <div className="cert-mobile-a4-frame">
        <div className="cert-mobile-a4-canvas">
          <div className="cert-watermark" aria-hidden="true">
            <WatermarkStamp
              topText="HTX NÔNG NGHIỆP CƯ NÉ"
              centerText={watermarkCenterText}
              bottomText="ĐỐI CHIẾU BẢN SCAN LAB"
            />
          </div>

          <div className="cert-m-top-group">
            <div className="cert-m-header">
              <div className="cert-m-org">
                <div className="cert-m-org-text">
                  <div className="cert-m-ministry">
                    HỆ THỐNG QUẢN LÝ VÙNG TRỒNG VÀ TRUY XUẤT NGUỒN GỐC PUC
                  </div>
                  <div className="cert-m-center">
                    HỢP TÁC XÃ NÔNG NGHIỆP CƯ NÉ - XÃ KRÔNG BÚK, TỈNH ĐẮK LẮK
                  </div>
                  <div className="cert-m-branch">
                    Đơn vị thử nghiệm thực hiện: {test.lab}
                    {test.labAccreditationCode ? `, ${test.labAccreditationCode}` : ""}
                  </div>
                </div>
              </div>

              <div className="cert-m-meta">
                <div className="cert-m-doc">
                  <span>Số hồ sơ: </span>
                  <strong>
                    LAB-{test.code}/PKN-{year}
                  </strong>
                </div>
                <div className="cert-m-doc">
                  <span>Mã PUC: </span>
                  <strong>{pucCodeDisplay}</strong>
                </div>
                {qrDataUrl && (
                  <a
                    href={`/trace/${encodeURIComponent(plotCode)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="cert-m-qr"
                    style={{ textDecoration: "none", color: "inherit", cursor: "pointer" }}
                    title={`Bấm vào mã QR để mở trang truy xuất nguồn gốc thửa ${plotCode}`}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={qrDataUrl} alt="Mã QR tra cứu truy xuất" />
                    <span>Quét tra cứu thửa</span>
                  </a>
                )}
              </div>
            </div>

            <div className="cert-m-divider" />

            <div className="cert-m-title-box">
              <div className="cert-m-main-title">PHIẾU TRÍCH XUẤT KẾT QUẢ KIỂM NGHIỆM</div>
              <div className="cert-m-sub-title">
                CHẤT LƯỢNG NÔNG SẢN VÀ DƯ LƯỢNG THUỐC BVTV
              </div>
              <div className="cert-m-protocol">
                (Theo Nghị định thư GACC Lệnh 248/249 và Quy chuẩn Kỹ thuật Quốc gia VietGAP)
              </div>
            </div>
          </div>

          {/* Thông tin mẫu thử 2 cột chuẩn A4 */}
          <div className="cert-m-info-grid">
            <div className="cert-m-info-item">
              <span className="cert-m-lbl">Tên chủ hộ sản xuất:</span>
              <strong className="cert-m-val">{householdName}</strong>
            </div>
            <div className="cert-m-info-item">
              <span className="cert-m-lbl">Mã vùng trồng và Thửa:</span>
              <strong className="cert-m-val">
                {hasRealPuc
                  ? `${pucCodeDisplay} - Thửa ${plotCode}`
                  : `Thửa ${plotCode} (Mã PUC: Chưa cập nhật)`}
              </strong>
            </div>

            <div className="cert-m-info-item">
              <span className="cert-m-lbl">Địa chỉ canh tác:</span>
              <span className="cert-m-val">{cultivationAddress}</span>
            </div>
            <div className="cert-m-info-item">
              <span className="cert-m-lbl">Đối tượng mẫu thử:</span>
              <span className="cert-m-val">
                Sầu riêng tươi (<em>Durio zibethinus</em> - Monthong, Ri6)
              </span>
            </div>

            <div className="cert-m-info-item">
              <span className="cert-m-lbl">Đơn vị quản lý gửi mẫu:</span>
              <span className="cert-m-val">Ban Kiểm soát Kỹ thuật HTX Nông nghiệp Cư Né</span>
            </div>
            <div className="cert-m-info-item">
              <span className="cert-m-lbl">Ngày lấy mẫu:</span>
              <strong className="cert-m-val">{formatDate(test.sampledOn)}</strong>
            </div>

            <div className="cert-m-info-item">
              <span className="cert-m-lbl">Đơn vị kiểm nghiệm (Lab):</span>
              <span className="cert-m-val">{test.lab}</span>
            </div>
            <div className="cert-m-info-item">
              <span className="cert-m-lbl">Mã nhận diện mẫu thử:</span>
              <span className="cert-m-val">Mẫu đại diện nguyên quả, mã hồ sơ {test.code}</span>
            </div>

            <div className="cert-m-info-item cert-m-full">
              <span className="cert-m-lbl">Chỉ tiêu theo dõi:</span>
              <span className="cert-m-val">
                Kim loại nặng Cadimi (Cd), Tổng dư lượng BVTV, Hoạt chất cấm Chlorpyrifos, Phẩm
                nhuộm Vàng O (Auramine O).
              </span>
            </div>

            <div className="cert-m-info-item cert-m-full">
              <span className="cert-m-lbl">Phương pháp phân tích tham chiếu:</span>
              <span className="cert-m-val">
                Sắc ký khí và lỏng khối phổ (GC-MS/MS, LC-MS/MS), Quang phổ hấp thụ nguyên tử AAS
                (AOAC 2007.01, TCVN 7602:2007).
              </span>
            </div>
          </div>

          {/* Bảng kết quả đủ 6 cột chuẩn A4 */}
          <div className="cert-m-table-wrap">
            <div className="cert-m-sec-heading">KẾT QUẢ THỬ NGHIỆM:</div>
            <table className="cert-m-table">
              <thead>
                <tr>
                  <th style={{ width: "6%" }}>STT</th>
                  <th style={{ width: "31%" }}>TÊN CHỈ TIÊU KIỂM NGHIỆM</th>
                  <th style={{ width: "22%" }}>PHƯƠNG PHÁP THỬ</th>
                  <th style={{ width: "10%" }}>ĐƠN VỊ</th>
                  <th style={{ width: "14%" }}>KẾT QUẢ</th>
                  <th style={{ width: "17%" }}>NGƯỠNG CHO PHÉP</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className="text-center">01</td>
                  <td>
                    <strong>Hàm lượng Cadimi (Cd)</strong>
                    <div className="cert-m-note">Kim loại nặng theo Lệnh 248/249</div>
                  </td>
                  <td>TCVN 7602:2007 (F-AAS)</td>
                  <td className="text-center">mg/kg</td>
                  <td className="text-center font-bold">
                    <span className={isCadmiumPass ? "val-ok" : "val-exceed"}>{test.cdMgKg}</span>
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
                    <div className="cert-m-note">Nhóm Phospho &amp; Cúc tổng hợp</div>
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
                    <div className="cert-m-note">Danh mục cấm theo TT 10/2024</div>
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
                    <div className="cert-m-note">Phẩm nhuộm công nghiệp cấm</div>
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

          {/* Chân trang Tờ 1 */}
          <div className="cert-m-sheet-footer">
            <span>
              Hồ sơ trích xuất: LAB-{test.code}/PKN-{year} - Xem tiếp kết luận và đối chiếu hồ sơ
              gốc tại Trang 02
            </span>
            <strong>Trang 01 / 02</strong>
          </div>
        </div>
      </div>

      {/* ─── TỜ A4 SỐ 2 / 2: ĐÁNH GIÁ KIỂM DỊCH, KẾT LUẬN & ĐỐI CHIẾU HỒ SƠ GỐC ─── */}
      <div className="cert-mobile-a4-frame">
        <div className="cert-mobile-a4-canvas is-continuation">
          <div className="cert-watermark" aria-hidden="true">
            <WatermarkStamp
              topText="HTX NÔNG NGHIỆP CƯ NÉ"
              centerText={watermarkCenterText}
              bottomText="ĐỐI CHIẾU BẢN SCAN LAB"
            />
          </div>

          {/* Running Header gọn gàng nối tiếp từ Trang 1 */}
          <div className="cert-m-running-header">
            <span className="cert-m-running-title">
              PHIẾU TRÍCH XUẤT KẾT QUẢ KIỂM NGHIỆM <em>(Tiếp theo Trang 01)</em>
            </span>
            <span className="cert-m-running-code">
              Số hồ sơ: <strong>LAB-{test.code}/PKN-{year}</strong> - Mã PUC:{" "}
              <strong>{pucCodeDisplay}</strong>
            </span>
          </div>

          {/* Bảng đánh giá cảm quan & kiểm dịch thực vật SPS/GACC */}
          <div className="cert-m-sps-section">
            <div className="cert-m-sec-heading">
              GHI NHẬN KIỂM SOÁT NỘI BỘ VÙNG TRỒNG (SPS VÀ LỆNH 248 GACC):
            </div>
            <div className="cert-m-sps-grid">
              <div className="cert-m-sps-cell">
                <span className="cert-m-sps-lbl">Độ chín và sinh lý mẫu quả:</span>
                <strong className="cert-m-sps-val val-ok">
                  Đạt chuẩn thu hoạch (Chất khô &ge; 32%)
                </strong>
              </div>
              <div className="cert-m-sps-cell">
                <span className="cert-m-sps-lbl">Kiểm dịch sinh vật gây hại:</span>
                <strong className="cert-m-sps-val val-ok">
                  KPH (Không có rệp sáp, sâu đục hạt)
                </strong>
              </div>
              <div className="cert-m-sps-cell">
                <span className="cert-m-sps-lbl">Ngoại quan vỏ và cuống quả:</span>
                <strong className="cert-m-sps-val">Nguyên vẹn, gai đều, không nấm mốc</strong>
              </div>
              <div className="cert-m-sps-cell">
                <span className="cert-m-sps-lbl">Truy xuất nhật ký canh tác:</span>
                <strong className="cert-m-sps-val">Đồng bộ nhật ký điện tử vùng trồng PUC</strong>
              </div>
            </div>
          </div>

          {/* Khối Kết luận & Đối chiếu Quy chuẩn */}
          <div className="cert-m-conclusion-box">
            <div className="cert-m-concl-line">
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

            <div className="cert-m-notes">
              <strong>Ghi chú: </strong>
              <em>
                (1) KPH: Không phát hiện (dưới giới hạn định lượng LOD = 0.01 mg/kg). (2) Số liệu
                trên được trích xuất nguyên trạng từ hồ sơ mẫu {test.code} ghi nhận trên hệ thống
                PUC của HTX Nông nghiệp Cư Né.
              </em>
            </div>

            <div className="cert-m-dispatch">
              <span>Ngày lấy mẫu ghi nhận: </span>
              <strong>
                {formatDate(test.sampledOn)} - Chủ hộ: {householdName} (Thửa {plotCode})
              </strong>
            </div>
          </div>

          {/* Khối xác thực hồ sơ gốc (không giả lập chữ ký và con dấu cơ quan nhà nước) */}
          <div className="cert-verify-summary-box is-mobile">
            <div className="cert-verify-summary-head">
              THÔNG TIN ĐỐI CHIẾU PHIẾU KẾT QUẢ GỐC CỦA PHÒNG THỬ NGHIỆM
            </div>
            <div className="cert-verify-summary-grid">
              <div className="cert-verify-summary-item">
                <span className="cert-verify-lbl">Đơn vị thử nghiệm thực hiện:</span>
                <strong className="cert-verify-val">
                  {test.lab}, {test.labAccreditationCode || "ISO/IEC 17025"}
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
              Tài liệu này là bản trích xuất dữ liệu hệ thống của HTX Nông nghiệp Cư Né, không thay
              thế chữ ký và con dấu pháp nhân trên phiếu kết quả gốc. Vui lòng đối chiếu trực tiếp
              bản PDF gốc của phòng thử nghiệm ISO/IEC 17025 khi làm thủ tục kiểm dịch
              {safeScanUrl && onFocusOriginalPdf ? (
                <>
                  {" "}(
                  <button
                    type="button"
                    onClick={onFocusOriginalPdf}
                    className="cert-verify-inline-link"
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

          {/* Chân trang hệ thống Trang 2 */}
          <div className="cert-m-footer">
            <div>HTX Nông nghiệp Cư Né - Xã Krông Búk, Tỉnh Đắk Lắk</div>

            <div className="cert-m-hash">
              <div className="cert-m-hash-bottom">
                <span>
                  Mã hồ sơ: LAB-{test.code}/PKN-{year}
                </span>
                <strong>Trang 02 / 02</strong>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
