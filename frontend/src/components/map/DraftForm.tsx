import { CancelIcon, EditIcon, SaveIcon } from "@/components/ui/PublicIcon";
import type { PlotSource } from "@/types/geo";
import { formatAreaSqm, formatHa, formatPerimeterMeters } from "@/utils/plot-utils";
import type { DraftState, PlotForm, PreviewState } from "./map-types";

interface DraftFormProps {
  draft: DraftState;
  preview: PreviewState;
  form: PlotForm;
  saving: boolean;
  onChange: (form: PlotForm) => void;
  onResumeEdit?: () => void;
  onSave: () => void;
  onCancel: () => void;
}

export default function DraftForm({
  draft,
  preview,
  form,
  saving,
  onChange,
  onResumeEdit,
  onSave,
  onCancel,
}: DraftFormProps) {
  return (
    <>
      <div className="plotmap-metrics">
        <div>
          <span>Diện tích thực</span>
          <strong>{formatHa(draft.areaHa)}</strong>
          <small className="plotmap-metric-sub">{formatAreaSqm(draft.areaHa)}</small>
        </div>
        <div>
          <span>Ranh giới</span>
          <strong>{draft.vertexCount} đỉnh</strong>
          <small className="plotmap-metric-sub">Chu vi {formatPerimeterMeters(preview.perimeterKm)}</small>
        </div>
      </div>

      {onResumeEdit && (
        <div style={{ marginBottom: 10 }}>
          <button
            type="button"
            className="btn btn-outline plotmap-resume-btn"
            style={{ width: "100%", justifyContent: "center" }}
            onClick={onResumeEdit}
            disabled={saving}
          >
            <EditIcon size={14} aria-hidden="true" />
            <span>Sửa lại ranh giới</span>
          </button>
        </div>
      )}

      <div className="plotmap-form">
        <label className="map-field full">
          <span>Mã thửa</span>
          <input value={form.code} onChange={(event) => onChange({ ...form, code: event.target.value })} />
        </label>
        <label className="map-field">
          <span>Số tờ</span>
          <input value={form.sheet} onChange={(event) => onChange({ ...form, sheet: event.target.value })} />
        </label>
        <label className="map-field">
          <span>Số thửa</span>
          <input value={form.parcel} onChange={(event) => onChange({ ...form, parcel: event.target.value })} />
        </label>
        <label className="map-field full">
          <span>Chủ hộ</span>
          <input value={form.owner} onChange={(event) => onChange({ ...form, owner: event.target.value })} />
        </label>
        <label className="map-field">
          <span>Thôn</span>
          <input value={form.village} onChange={(event) => onChange({ ...form, village: event.target.value })} />
        </label>
        <label className="map-field">
          <span>Mã vùng</span>
          <input value={form.zone} onChange={(event) => onChange({ ...form, zone: event.target.value })} />
        </label>
        <label className="map-field full">
          <span>Giống</span>
          <input value={form.variety} onChange={(event) => onChange({ ...form, variety: event.target.value })} />
        </label>
        <label className="map-field">
          <span>Năm trồng</span>
          <input
            inputMode="numeric"
            value={form.year}
            onChange={(event) => onChange({ ...form, year: event.target.value.replace(/[^0-9]/g, "") })}
          />
        </label>
        <label className="map-field">
          <span>Nguồn đo</span>
          <select
            value={form.source}
            onChange={(event) => onChange({ ...form, source: event.target.value as PlotSource })}
          >
            <option value="declared">Hộ khai báo</option>
            <option value="measured">Cán bộ đo</option>
            <option value="cadastral">Địa chính</option>
          </select>
        </label>
      </div>
      <div className="plotmap-actions">
        <button type="button" className="btn btn-outline is-cancel-action" onClick={onCancel} disabled={saving}>
          <CancelIcon size={15} aria-hidden="true" />
          <span>Hủy</span>
        </button>
        <button type="button" className="btn btn-primary" onClick={onSave} disabled={saving}>
          {!saving && <SaveIcon size={15} aria-hidden="true" />}
          <span>{saving ? "Đang lưu…" : "Lưu thửa"}</span>
        </button>
      </div>
    </>
  );
}
