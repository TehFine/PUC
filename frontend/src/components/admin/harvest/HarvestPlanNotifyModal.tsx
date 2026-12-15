"use client";

import { useState } from "react";
import FormModal from "@/components/admin/catalog/FormModal";
import { TextAreaField, TextField } from "@/components/ui/form/fields";
import { toast } from "@/components/ui/Toast";
import { useMutation } from "@/hooks/use-api";
import { api } from "@/lib/api-client";
import type { HarvestPlanRecord } from "@/types/harvest";

function todayIso(): string {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Ho_Chi_Minh",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

export default function HarvestPlanNotifyModal({
  plan,
  onClose,
  onDone,
}: {
  plan: HarvestPlanRecord;
  onClose: () => void;
  onDone: () => void;
}) {
  const [harvestDate, setHarvestDate] = useState(plan.computedHarvestOn || todayIso());
  const [estimatedYield, setEstimatedYield] = useState(String(plan.estimatedYieldKg || ""));
  const [note, setNote] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);

  const { run, pending, error } = useMutation(async () => {
    const yieldNum = estimatedYield.trim() ? Number(estimatedYield) : undefined;
    return api.post("/harvest-plan/notify", {
      householdId: plan.householdId,
      plotCode: plan.plotCode,
      harvestDate,
      estimatedYieldKg: yieldNum && Number.isFinite(yieldNum) && yieldNum > 0 ? yieldNum : undefined,
      note: note.trim() || undefined,
    });
  });

  const submit = async () => {
    if (!harvestDate) {
      setLocalError("Vui lòng chọn ngày thu hoạch dự kiến.");
      return;
    }
    if (plan.phiSafeOn && harvestDate < plan.phiSafeOn) {
      setLocalError(
        `Ngày thu hoạch phải từ ngày ${plan.phiSafeOn} trở đi để đảm bảo hết thời gian cách ly thuốc ${plan.lastPesticide || "BVTV"}.`,
      );
      return;
    }
    setLocalError(null);
    if ((await run()) !== undefined) {
      toast.success(`Đã gửi thông báo lịch thu hoạch tới hộ ${plan.householdName}.`);
      onDone();
    }
  };

  return (
    <FormModal
      title="Thông báo thu hoạch"
      onClose={onClose}
      onSubmit={() => void submit()}
      pending={pending}
      error={localError ?? error}
      submitLabel="Gửi thông báo"
      width={540}
    >
      <div className="admin-detail-list-card" style={{ marginBottom: 14 }}>
        <div className="admin-detail-list-row">
          <span className="admin-detail-list-label">Hộ canh tác</span>
          <div className="admin-detail-list-value">{plan.householdName}</div>
        </div>
        <div className="admin-detail-list-row">
          <span className="admin-detail-list-label">Mã hộ</span>
          <div className="admin-detail-list-value is-code">{plan.householdCode}</div>
        </div>
        <div className="admin-detail-list-row">
          <span className="admin-detail-list-label">Mã thửa</span>
          <div className="admin-detail-list-value is-code">{plan.plotCode}</div>
        </div>
        <div className="admin-detail-list-row">
          <span className="admin-detail-list-label">Giống cây</span>
          <div className="admin-detail-list-value">{plan.variety}</div>
        </div>
        <div className="admin-detail-list-row">
          <span className="admin-detail-list-label">Diện tích</span>
          <div className="admin-detail-list-value">{plan.areaHa} ha</div>
        </div>
        <div className="admin-detail-list-row">
          <span className="admin-detail-list-label">Căn cứ tính toán</span>
          <div className="admin-detail-list-value">{plan.calculationBasis}</div>
        </div>
        {plan.lastPesticide && (
          <div className="admin-detail-list-row">
            <span className="admin-detail-list-label">Thuốc phun gần nhất</span>
            <div className="admin-detail-list-value">{plan.lastPesticide}</div>
          </div>
        )}
        {plan.phiSafeOn && (
          <div className="admin-detail-list-row">
            <span className="admin-detail-list-label">Ngày hết cách ly</span>
            <div className={`admin-detail-list-value ${plan.inIsolation ? "is-warn" : "is-ok"}`}>
              {plan.phiSafeOn}
            </div>
          </div>
        )}
      </div>

      <TextField
        label="Ngày cắt dự kiến"
        type="date"
        required
        value={harvestDate}
        onChange={setHarvestDate}
      />

      <TextField
        label="Sản lượng dự kiến, kg"
        inputMode="numeric"
        value={estimatedYield}
        onChange={setEstimatedYield}
        placeholder="VD: 12000"
      />

      <TextAreaField
        label="Lời nhắn hộ dân"
        value={note}
        onChange={setNote}
        rows={3}
        placeholder="VD: Ngưng tưới nước trước ngày cắt 5 ngày…"
      />
    </FormModal>
  );
}

