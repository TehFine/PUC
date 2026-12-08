import { isSafeMediaUrl } from "@/utils/url-safety";

export const CERT_CD_LIMIT_MG_KG = 0.05;
export const CERT_RESIDUE_LIMIT_MG_KG = 0.1;

export interface LabTestCertificateItem {
  id?: number;
  code: string;
  plotCode: string;
  sampledOn: string;
  cdMgKg: number;
  yellowOPositive: boolean;
  residueMgKg: number;
  chlorpyrifosMgKg: number | null;
  result: "pass" | "fail" | string;
  lab: string;
  householdName?: string;
  zoneCode?: string | null;
  pucCode?: string | null;
  communeAddress?: string | null;
  labAccreditationCode?: string | null;
  externalVerifyCode?: string | null;
  externalVerifyUrl?: string | null;
  scanUrl?: string | null;
  reportHash?: string | null;
}

export type CertificateViewMode = "both" | "system" | "original";

export interface LabTestCertificateModalProps {
  test: LabTestCertificateItem;
  initialViewMode?: CertificateViewMode;
  onClose: () => void;
}

export interface EvaluatedCertificateData {
  isPass: boolean;
  isCadmiumPass: boolean;
  isResiduePass: boolean;
  isChlorpyrifosPass: boolean;
  isYellowOPass: boolean;
  chlorpyrifosDisplay: string;
  yellowODisplay: string;
  householdName: string;
  plotCode: string;
  pucCodeDisplay: string;
  hasRealPuc: boolean;
  cultivationAddress: string;
  safeScanUrl: string | null;
  year: string;
  safeCode: string;
  watermarkCenterText: string;
}

export function evaluateCertificateData(test: LabTestCertificateItem): EvaluatedCertificateData {
  const isPass = test.result === "pass" || test.result === "Đạt";
  const isCadmiumPass = test.cdMgKg <= CERT_CD_LIMIT_MG_KG;
  const isResiduePass = test.residueMgKg <= CERT_RESIDUE_LIMIT_MG_KG;
  const isChlorpyrifosPass =
    test.chlorpyrifosMgKg === null ||
    test.chlorpyrifosMgKg === undefined ||
    test.chlorpyrifosMgKg === 0;
  const isYellowOPass = !test.yellowOPositive;

  const chlorpyrifosDisplay = isChlorpyrifosPass ? "KPH" : `${test.chlorpyrifosMgKg} mg/kg`;
  const yellowODisplay = test.yellowOPositive ? "Dương tính" : "Âm tính";

  const householdName = test.householdName || "Chưa cập nhật";
  const plotCode = test.plotCode || test.code || "-";
  const derivedZoneFromPlot =
    test.plotCode && /^(?:VN-|66-PUC-)/i.test(test.plotCode.trim())
      ? test.plotCode.trim().replace(/-(?:H|T)\d+$/i, "")
      : "";
  const pucCodeDisplay =
    test.zoneCode?.trim() ||
    test.pucCode?.trim() ||
    (derivedZoneFromPlot && derivedZoneFromPlot !== test.plotCode?.trim()
      ? derivedZoneFromPlot
      : "") ||
    "Chưa cập nhật";
  const hasRealPuc = pucCodeDisplay !== "Chưa cập nhật";
  const cultivationAddress =
    test.communeAddress?.trim() ||
    (/^66-PUC-SR0001-/i.test(pucCodeDisplay) || /^EK-/i.test(plotCode)
      ? "Xã Ea Khăl, Tỉnh Đắk Lắk"
      : "Xã Krông Búk, Tỉnh Đắk Lắk");
  const safeScanUrl = isSafeMediaUrl(test.scanUrl) ? test.scanUrl : null;

  const dateObj = test.sampledOn ? new Date(test.sampledOn) : new Date();
  const year = !Number.isNaN(dateObj.getFullYear())
    ? String(dateObj.getFullYear())
    : String(new Date().getFullYear());

  const safeCode = (test.code || "phieu").replace(/[^a-zA-Z0-9-_]+/g, "-");
  const watermarkCenterText =
    test.result === "fail" ? "KHÔNG ĐẠT CHUẨN" : "BẢN TRÍCH XUẤT HỆ THỐNG";

  return {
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
  };
}
