"use client";

import { type ChangeEvent, useRef, useState } from "react";
import { ConfirmDialog, FormError, Modal } from "@/components/ui/Modal";
import { CancelIcon, EyeIcon, RefreshIcon, SaveIcon, TrashIcon, UploadIcon } from "@/components/ui/PublicIcon";
import { toast } from "@/components/ui/Toast";
import { CheckboxField, FormGrid, NumberField, SelectField, TextField, type Option } from "@/components/ui/form/fields";
import { useMutation } from "@/hooks/use-api";
import { api, errorMessage } from "@/lib/api-client";
import { notifyCountsChanged } from "@/components/admin/shared/counts-events";
import { dateText, hasErrors, numberText, parseNumber, requireFields, todayIso } from "@/components/admin/shared/form-utils";
import { LAB_RESULT, optionsOf } from "@/components/admin/shared/labels";
import { convertImageBlobToA4PdfBlob } from "@/components/portal/certificate/certificate-pdf-export";
import { ALLOWED_IMAGE_MIMES, uploadOptimizedFile } from "@/components/portal/shared/media";
import type { LabRecordStatus, LabResult, LabTestRecord } from "@/types/testing";
import { isSafeMediaUrl } from "@/utils/url-safety";

const RESULT_OPTIONS = optionsOf(LAB_RESULT);
const RECORD_STATUS_OPTIONS: Option[] = [
  { value: "verified", label: "Công bố trên QR" },
  { value: "draft", label: "Bản nháp" },
];

export default function LabTestFormModal({
  initial,
  householdOptions,
  onClose,
  onSaved,
}: {
  initial?: LabTestRecord | null;
  householdOptions: Option[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const isEdit = Boolean(initial);
  const scanInputRef = useRef<HTMLInputElement | null>(null);
  const [code, setCode] = useState(initial?.code ?? "");
  const [householdId, setHouseholdId] = useState(
    initial?.householdId ? String(initial.householdId) : (householdOptions[0]?.value ?? ""),
  );
  const [plotCode, setPlotCode] = useState(initial?.plotCode ?? "");
  const [sampledOn, setSampledOn] = useState(dateText(initial?.sampledOn) || todayIso());
  const [cdMgKg, setCdMgKg] = useState(initial ? numberText(initial.cdMgKg) : "");
  const [residueMgKg, setResidueMgKg] = useState(initial ? numberText(initial.residueMgKg) : "");
  const [chlorpyrifosMgKg, setChlorpyrifosMgKg] = useState(numberText(initial?.chlorpyrifosMgKg));
  const [yellowOPositive, setYellowOPositive] = useState(Boolean(initial?.yellowOPositive));
  const [result, setResult] = useState<LabResult>(initial?.result ?? "pass");
  const [recordStatus, setRecordStatus] = useState<LabRecordStatus>(initial?.recordStatus ?? "verified");
  const [lab, setLab] = useState(initial?.lab ?? "");
  const [labAccreditationCode, setLabAccreditationCode] = useState(
    initial?.labAccreditationCode ?? "",
  );
  const [scanAttachmentId, setScanAttachmentId] = useState<number | null>(initial?.scanAttachmentId ?? null);
  const [scanUrl, setScanUrl] = useState<string | null>(initial?.scanUrl ?? null);
  const [uploadingScan, setUploadingScan] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [confirmRemoveScan, setConfirmRemoveScan] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string | undefined>>({});

  const save = useMutation(async (payload: Record<string, unknown>) => {
    if (initial) return api.patch<LabTestRecord>(`/testing/${initial.id}`, payload);
    return api.post<LabTestRecord>("/testing", payload);
  });

  const handleScanPick = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || uploadingScan) return;
    const isPdf = file.type === "application/pdf" || (!file.type && /\.pdf$/i.test(file.name));
    if (!isPdf && !ALLOWED_IMAGE_MIMES.has(file.type)) {
      setUploadError("Chỉ nhận tệp PDF hoặc ảnh JPG, PNG, WEBP.");
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setUploadError("Tệp kết quả kiểm nghiệm không được vượt quá 10 MB.");
      return;
    }
    setUploadingScan(true);
    setUploadError(null);
    try {
      let uploadTarget: File = file;
      if (!isPdf) {
        const pdfBlob = await convertImageBlobToA4PdfBlob(file);
        const cleanStem =
          (file.name || "phieu-kiem-nghiem")
            .replace(/\.[a-z0-9]+$/i, "")
            .replace(/[^A-Za-z0-9_-]+/g, "-")
            .replace(/^-+|-+$/g, "") || "phieu-kiem-nghiem";
        uploadTarget = new File([pdfBlob], `${cleanStem}-a4.pdf`, {
          type: "application/pdf",
        });
      }
      const uploaded = await uploadOptimizedFile(uploadTarget, "lab");
      setScanAttachmentId(uploaded.id);
      setScanUrl(uploaded.url);
      toast.success(
        isPdf
          ? "Đã tải lên tệp PDF kết quả kiểm nghiệm gốc."
          : "Đã chuẩn hóa ảnh scan sang định dạng PDF khổ A4 và tải lên.",
      );
    } catch (err) {
      setUploadError(errorMessage(err, "Không thể tải tệp kết quả kiểm nghiệm lên máy chủ."));
    } finally {
      setUploadingScan(false);
    }
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const errs: Record<string, string | undefined> = requireFields(
      { code, householdId, plotCode, sampledOn, cdMgKg, residueMgKg, lab },
      {
        code: "mã mẫu",
        householdId: "hộ nông dân",
        plotCode: "mã thửa",
        sampledOn: "ngày lấy mẫu",
        cdMgKg: "hàm lượng Cadmium (Cd)",
        residueMgKg: "dư lượng thuốc BVTV",
        lab: "đơn vị kiểm nghiệm",
      },
    );

    const parsedCd = parseNumber(cdMgKg);
    if (cdMgKg.trim() && (parsedCd === undefined || parsedCd < 0)) {
      errs.cdMgKg = "Hàm lượng Cd phải là số không âm.";
    }
    const parsedResidue = parseNumber(residueMgKg);
    if (residueMgKg.trim() && (parsedResidue === undefined || parsedResidue < 0)) {
      errs.residueMgKg = "Dư lượng phải là số không âm.";
    }
    const parsedChlor = parseNumber(chlorpyrifosMgKg);
    if (chlorpyrifosMgKg.trim() && (parsedChlor === undefined || parsedChlor < 0)) {
      errs.chlorpyrifosMgKg = "Giá trị Chlorpyrifos phải là số không âm.";
    }

    setFieldErrors(errs);
    if (hasErrors(errs)) return;

    const payload: Record<string, unknown> = {
      code: code.trim(),
      householdId: Number(householdId),
      plotCode: plotCode.trim(),
      sampledOn,
      cdMgKg: parsedCd ?? 0,
      residueMgKg: parsedResidue ?? 0,
      chlorpyrifosMgKg: chlorpyrifosMgKg.trim() ? (parsedChlor ?? null) : null,
      yellowOPositive,
      result,
      recordStatus,
      lab: lab.trim(),
      labAccreditationCode: labAccreditationCode.trim() || null,
      scanAttachmentId,
    };

    const res = await save.run(payload);
    if (!res) return;
    toast.success(isEdit ? "Đã cập nhật phiếu kiểm nghiệm." : "Đã thêm phiếu kiểm nghiệm mới.");
    notifyCountsChanged();
    onSaved();
    onClose();
  };

  return (
    <Modal
      title={isEdit ? "Sửa phiếu" : "Thêm phiếu"}
      onClose={save.pending || uploadingScan ? () => undefined : onClose}
      width={600}
      footer={
        <>
          <button type="button" className="btn btn-outline is-cancel-action" onClick={onClose} disabled={save.pending || uploadingScan}>
            <CancelIcon size={15} aria-hidden="true" />
            <span>Hủy</span>
          </button>
          <button type="submit" form="testing-form" className="btn btn-primary" disabled={save.pending || uploadingScan}>
            {!save.pending && <SaveIcon size={15} aria-hidden="true" />}
            <span>{save.pending ? "Đang lưu…" : isEdit ? "Lưu thay đổi" : "Lưu phiếu"}</span>
          </button>
        </>
      }
    >
      <form id="testing-form" onSubmit={(e) => void submit(e)} noValidate>
        <FormGrid>
          <TextField
            label="Mã mẫu"
            required
            value={code}
            onChange={setCode}
            maxLength={40}
            error={fieldErrors.code}
          />
          <TextField
            label="Ngày lấy mẫu"
            required
            type="date"
            value={sampledOn}
            onChange={setSampledOn}
            error={fieldErrors.sampledOn}
          />
        </FormGrid>

        <FormGrid>
          <SelectField
            label="Hộ nông dân"
            required
            value={householdId}
            onChange={setHouseholdId}
            options={householdOptions}
            placeholder="Chọn hộ"
            error={fieldErrors.householdId}
          />
          <TextField
            label="Mã thửa"
            required
            value={plotCode}
            onChange={setPlotCode}
            placeholder="VD: EK10-01"
            maxLength={40}
            error={fieldErrors.plotCode}
          />
        </FormGrid>

        <FormGrid>
          <NumberField
            label="Cadimi, mg/kg"
            required
            value={cdMgKg}
            onChange={setCdMgKg}
            min={0}
            step={0.001}
            hint="Ngưỡng ≤ 0,05"
            error={fieldErrors.cdMgKg}
          />
          <NumberField
            label="Dư lượng BVTV, mg/kg"
            required
            value={residueMgKg}
            onChange={setResidueMgKg}
            min={0}
            step={0.001}
            hint="Ngưỡng ≤ 0,10"
            error={fieldErrors.residueMgKg}
          />
        </FormGrid>

        <FormGrid>
          <NumberField
            label="Chlorpyrifos, mg/kg"
            value={chlorpyrifosMgKg}
            onChange={setChlorpyrifosMgKg}
            min={0}
            step={0.001}
            placeholder="Để trống nếu không có"
            error={fieldErrors.chlorpyrifosMgKg}
          />
          <SelectField
            label="Kết luận"
            value={result}
            onChange={(val) => setResult(val as LabResult)}
            options={RESULT_OPTIONS}
          />
        </FormGrid>

        <FormGrid>
          <TextField
            label="Đơn vị kiểm nghiệm"
            required
            value={lab}
            onChange={setLab}
            maxLength={100}
            error={fieldErrors.lab}
          />
          <TextField
            label="Mã số công nhận"
            value={labAccreditationCode}
            onChange={setLabAccreditationCode}
            placeholder="VD: VILAS 238"
            maxLength={140}
          />
        </FormGrid>

        <SelectField
          label="Trạng thái công bố"
          value={recordStatus}
          onChange={(val) => setRecordStatus(val as LabRecordStatus)}
          options={RECORD_STATUS_OPTIONS}
        />

        <div className="form-group">
          <label>Tệp phiếu gốc PDF</label>
          <input
            ref={scanInputRef}
            type="file"
            accept="application/pdf,image/jpeg,image/png,image/webp"
            onChange={(e) => void handleScanPick(e)}
            disabled={uploadingScan}
            style={{ display: "none" }}
          />
          {!scanUrl ? (
            <button
              type="button"
              className="btn btn-outline"
              disabled={uploadingScan}
              onClick={() => scanInputRef.current?.click()}
              style={{
                width: "100%",
                height: 44,
                minHeight: 44,
                justifyContent: "center",
                borderRadius: "var(--r-btn)",
                fontWeight: 600,
                fontSize: 14,
              }}
            >
              <UploadIcon size={16} aria-hidden="true" />
              <span>{uploadingScan ? "Đang tải tệp lên…" : "Tải tệp lên"}</span>
            </button>
          ) : (
            <div className={`admin-scan-actions ${isSafeMediaUrl(scanUrl) ? "has-view" : ""}`}>
              {isSafeMediaUrl(scanUrl) && (
                <a
                  href={scanUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn btn-outline"
                  style={{
                    height: 42,
                    minHeight: 42,
                    justifyContent: "center",
                    borderRadius: "var(--r-btn)",
                    fontWeight: 600,
                    textDecoration: "none",
                  }}
                >
                  <EyeIcon size={15} aria-hidden="true" />
                  <span>Xem bản PDF</span>
                </a>
              )}
              <button
                type="button"
                className="btn btn-outline"
                disabled={uploadingScan}
                onClick={() => scanInputRef.current?.click()}
                style={{
                  height: 42,
                  minHeight: 42,
                  justifyContent: "center",
                  borderRadius: "var(--r-btn)",
                  fontWeight: 600,
                }}
              >
                <RefreshIcon size={15} aria-hidden="true" />
                <span>{uploadingScan ? "Đang tải…" : "Đổi tệp"}</span>
              </button>
              <button
                type="button"
                className="btn btn-danger"
                disabled={uploadingScan}
                onClick={() => setConfirmRemoveScan(true)}
                style={{
                  height: 42,
                  minHeight: 42,
                  justifyContent: "center",
                  borderRadius: "var(--r-btn)",
                  fontWeight: 600,
                }}
              >
                <TrashIcon size={15} aria-hidden="true" />
                <span>Xóa tệp</span>
              </button>
            </div>
          )}
          {confirmRemoveScan && (
            <ConfirmDialog
              title="Xóa tệp đính kèm"
              message="Xác nhận xóa tệp đã đính kèm khỏi phiếu kiểm nghiệm này?"
              confirmLabel="Xóa tệp"
              danger
              onConfirm={() => {
                setScanAttachmentId(null);
                setScanUrl(null);
                setConfirmRemoveScan(false);
              }}
              onClose={() => setConfirmRemoveScan(false)}
            />
          )}
          {uploadError && (
            <small role="alert" style={{ display: "block", marginTop: 6, color: "#b73c20", fontSize: 12 }}>
              {uploadError}
            </small>
          )}
        </div>

        <CheckboxField label="Dương tính Vàng O" checked={yellowOPositive} onChange={setYellowOPositive} />

        <FormError message={save.error} />
      </form>
    </Modal>
  );
}
