"use client";

import { useEffect, useState } from "react";
import { FormError, Modal, ModalDismissButton } from "@/components/ui/Modal";
import { AddIcon, CancelIcon, SaveIcon, UploadIcon } from "@/components/ui/PublicIcon";
import { toast } from "@/components/ui/Toast";
import { CheckboxField, FormGrid, NumberField, SelectField, TextField, type Option } from "@/components/ui/form/fields";
import { useMutation } from "@/hooks/use-api";
import { api } from "@/lib/api-client";
import { notifyCountsChanged } from "@/components/admin/shared/counts-events";
import { hasErrors, numberText, parseNumber, requireFields } from "@/components/admin/shared/form-utils";
import { HOUSEHOLD_STATUS, optionsOf } from "@/components/admin/shared/labels";
import type { VillageDto } from "@/types/api";
import type { HouseholdInput, HouseholdRow, HouseholdStatus } from "@/types/households";
import { HouseholdImportPanel, useHouseholdCsvImport } from "./HouseholdImportModal";

const STATUS_OPTIONS = optionsOf(HOUSEHOLD_STATUS);
type CreateHouseholdMode = "single" | "import";

export default function HouseholdFormModal({
  initial,
  villages = [],
  villageOptions,
  onClose,
  onSaved,
}: {
  initial?: HouseholdRow | null;
  villages?: VillageDto[];
  villageOptions: Option[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const isEdit = Boolean(initial);
  const [createMode, setCreateMode] = useState<CreateHouseholdMode>("single");
  const [code, setCode] = useState(initial?.code ?? "");
  const [name, setName] = useState(initial?.name ?? "");
  const [cccd, setCccd] = useState(initial?.cccd ?? "");
  const [phone, setPhone] = useState(initial?.phone ?? "");
  const [villageId, setVillageId] = useState(initial?.villageId ? String(initial.villageId) : (villageOptions[0]?.value ?? ""));
  const [plotCount, setPlotCount] = useState(numberText(initial?.plotCount ?? 1));
  const [areaHa, setAreaHa] = useState(numberText(initial?.areaHa ?? 0.5));
  const [status, setStatus] = useState<HouseholdStatus>(initial?.status ?? "pending");
  const [publicTraceConsent, setPublicTraceConsent] = useState(Boolean(initial?.publicTraceConsent));
  const [fieldErrors, setFieldErrors] = useState<Record<string, string | undefined>>({});

  useEffect(() => {
    const wipe = () => setCccd("");
    window.addEventListener("pagehide", wipe);
    return () => {
      window.removeEventListener("pagehide", wipe);
      wipe();
    };
  }, []);

  const save = useMutation(async (payload: Partial<HouseholdInput>) => {
    if (initial) {
      return api.patch<HouseholdRow>(`/households/${initial.id}`, payload);
    }
    return api.post<HouseholdRow>("/households", payload);
  });

  const csvImport = useHouseholdCsvImport({
    villages,
    onImported: onSaved,
  });

  const isImportMode = !isEdit && createMode === "import";
  const isBusy = save.pending || csvImport.pending;

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const errs: Record<string, string | undefined> = requireFields(
      { code, name, phone, villageId, ...(isEdit && cccd.includes("*") ? {} : { cccd }) },
      {
        code: "mã vùng trồng / mã hộ",
        name: "họ và tên chủ hộ",
        cccd: "số CCCD",
        phone: "số điện thoại",
        villageId: "thôn / tổ",
      },
    );

    const trimmedCccd = cccd.trim();
    const shouldSendCccd = !isEdit || !trimmedCccd.includes("*");
    if (shouldSendCccd && trimmedCccd && !/^\d{12}$/.test(trimmedCccd)) {
      errs.cccd = "CCCD phải gồm đúng 12 chữ số.";
    }
    const cleanPhone = phone.trim().replace(/[\s.-]/g, "");
    if (cleanPhone && !/^0\d{9,10}$/.test(cleanPhone)) {
      errs.phone = "Số điện thoại phải bắt đầu bằng 0 và gồm 10–11 chữ số.";
    }

    const parsedPlots = parseNumber(plotCount);
    if (plotCount.trim() && (parsedPlots === undefined || parsedPlots < 0 || !Number.isInteger(parsedPlots))) {
      errs.plotCount = "Số thửa phải là số nguyên không âm.";
    }
    const parsedArea = parseNumber(areaHa);
    if (areaHa.trim() && (parsedArea === undefined || parsedArea < 0)) {
      errs.areaHa = "Diện tích phải là số không âm.";
    }

    setFieldErrors(errs);
    if (hasErrors(errs)) return;

    const payload: Partial<HouseholdInput> = {
      code: code.trim(),
      name: name.trim(),
      phone: cleanPhone,
      villageId: Number(villageId),
      plotCount: parsedPlots ?? 0,
      areaHa: parsedArea ?? 0,
      status,
      ...(publicTraceConsent === false ? { publicTraceConsent: false } : {}),
    };
    if (shouldSendCccd) {
      payload.cccd = trimmedCccd;
    }

    const res = await save.run(payload);
    if (!res) return;
    toast.success(isEdit ? "Đã cập nhật thông tin hộ nông dân." : "Đã thêm hộ nông dân mới.");
    notifyCountsChanged();
    onSaved();
    onClose();
  };

  return (
    <Modal
      title={isEdit ? "Sửa hồ sơ hộ" : "Thêm nông hộ"}
      onClose={isBusy ? () => undefined : onClose}
      closeOnBackdrop={!isBusy}
      width={600}
      footer={
        isImportMode ? (
          <>
            <ModalDismissButton
              className="btn btn-outline is-cancel-action"
              onFallbackClose={onClose}
              disabled={csvImport.pending}
            >
              <CancelIcon size={15} aria-hidden="true" />
              <span>Hủy</span>
            </ModalDismissButton>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => void csvImport.runImport()}
              disabled={csvImport.pending || csvImport.parsedCount === 0}
            >
              <UploadIcon size={15} aria-hidden="true" />
              <span>
                {csvImport.pending
                  ? "Đang nhập…"
                  : csvImport.parsedCount > 0
                    ? `Nhập ${csvImport.parsedCount} hộ`
                    : "Nhập dữ liệu"}
              </span>
            </button>
          </>
        ) : (
          <>
            <ModalDismissButton
              className="btn btn-outline is-cancel-action"
              onFallbackClose={onClose}
              disabled={save.pending}
            >
              <CancelIcon size={15} aria-hidden="true" />
              <span>Hủy</span>
            </ModalDismissButton>
            <button type="submit" form="household-form" className="btn btn-primary" disabled={save.pending}>
              {!save.pending && (isEdit ? <SaveIcon size={15} aria-hidden="true" /> : <AddIcon size={15} aria-hidden="true" />)}
              <span>{save.pending ? "Đang lưu…" : isEdit ? "Lưu thay đổi" : "Thêm hộ mới"}</span>
            </button>
          </>
        )
      }
    >
      {!isEdit && (
        <div
          className="tab-bar"
          role="tablist"
          aria-label="Phương thức thêm nông hộ"
          style={{ display: "grid", gridTemplateColumns: "1fr 1fr", width: "100%", marginBottom: 16 }}
        >
          <button
            id="hh-add-tab-single"
            type="button"
            role="tab"
            aria-selected={createMode === "single"}
            className={`tab-btn ${createMode === "single" ? "active" : ""}`}
            style={{ justifyContent: "center" }}
            disabled={isBusy}
            onClick={() => setCreateMode("single")}
          >
            <span>Thêm từng hộ</span>
          </button>
          <button
            id="hh-add-tab-import"
            type="button"
            role="tab"
            aria-selected={createMode === "import"}
            className={`tab-btn ${createMode === "import" ? "active" : ""}`}
            style={{ justifyContent: "center" }}
            disabled={isBusy}
            onClick={() => setCreateMode("import")}
          >
            <span>Nhập danh sách</span>
          </button>
        </div>
      )}

      {isImportMode ? (
        <div role="tabpanel" aria-labelledby="hh-add-tab-import">
          <HouseholdImportPanel controller={csvImport} />
        </div>
      ) : (
        <div role={isEdit ? undefined : "tabpanel"} aria-labelledby={isEdit ? undefined : "hh-add-tab-single"}>
          <form id="household-form" autoComplete="off" data-form-type="other" onSubmit={(e) => void submit(e)} noValidate>
        <FormGrid>
          <TextField
            label="Mã nông hộ"
            required
            value={code}
            onChange={setCode}
            placeholder="VD: KB-001"
            maxLength={40}
            error={fieldErrors.code}
          />
          <TextField
            label="Họ tên chủ hộ"
            required
            value={name}
            onChange={setName}
            placeholder="Nguyễn Văn A"
            maxLength={100}
            error={fieldErrors.name}
          />
        </FormGrid>

        <FormGrid>
          <TextField
            label="Số CCCD"
            required={!isEdit}
            value={cccd}
            onChange={setCccd}
            placeholder="260123456789"
            maxLength={12}
            inputMode="numeric"
            autoComplete="off"
            hint={isEdit && cccd.includes("*") ? "Giữ nguyên nếu không đổi" : undefined}
            error={fieldErrors.cccd}
          />
          <TextField
            label="Số điện thoại"
            required
            type="tel"
            inputMode="tel"
            autoComplete="off"
            value={phone}
            onChange={setPhone}
            placeholder="0912345678"
            maxLength={11}
            error={fieldErrors.phone}
          />
        </FormGrid>

        <FormGrid>
          <SelectField
            label="Địa bàn thôn"
            required
            value={villageId}
            onChange={setVillageId}
            options={villageOptions}
            placeholder="Chọn thôn"
            error={fieldErrors.villageId}
          />
          <SelectField
            label="Trạng thái"
            value={status}
            onChange={(val) => setStatus(val as HouseholdStatus)}
            options={STATUS_OPTIONS}
          />
        </FormGrid>

        <FormGrid>
          <NumberField
            label="Số thửa"
            value={plotCount}
            onChange={setPlotCount}
            min={0}
            step={1}
            error={fieldErrors.plotCount}
          />
          <NumberField
            label="Diện tích, ha"
            value={areaHa}
            onChange={setAreaHa}
            min={0}
            step={0.01}
            error={fieldErrors.areaHa}
          />
        </FormGrid>

        {initial?.publicTraceConsent ? (
          <CheckboxField
            label="Hiện tên chủ hộ trên hồ sơ QR công khai"
            checked={publicTraceConsent}
            onChange={setPublicTraceConsent}
          />
        ) : null}

        <FormError message={save.error} />
          </form>
        </div>
      )}
    </Modal>
  );
}
