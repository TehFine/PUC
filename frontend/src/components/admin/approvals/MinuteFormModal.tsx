"use client";

import { useState } from "react";
import { FormError, Modal } from "@/components/ui/Modal";
import { AddIcon, CancelIcon, EditIcon, MapPin, SaveIcon } from "@/components/ui/PublicIcon";
import { toast } from "@/components/ui/Toast";
import { FormGrid, SelectField, TextField } from "@/components/ui/form/fields";
import { useMutation } from "@/hooks/use-api";
import { api, errorMessage } from "@/lib/api-client";
import { describeQueuedRecord, submitFieldRecordWithOfflineQueue } from "@/lib/offline-sync";
import { notifyCountsChanged } from "@/components/admin/shared/counts-events";
import { dateText, hasErrors, requireFields, todayIso } from "@/components/admin/shared/form-utils";
import { badgeOf, MINUTE_RESULT, optionsOf } from "@/components/admin/shared/labels";
import {
  MultiPhotoField,
  StoredMediaGallery,
  useMultiPhotoPicker,
} from "@/components/portal/shared/controls";
import { formatDate } from "@/utils/format";
import type { MinuteResult, MinuteRow } from "@/types/approvals";

const RESULT_OPTIONS = optionsOf(MINUTE_RESULT);

function diffDaysFromToday(isoDate: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate);
  if (!m) return 0;
  const targetUtc = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const today = todayIso();
  const tm = /^(\d{4})-(\d{2})-(\d{2})/.exec(today);
  if (!tm) return 0;
  const nowUtc = Date.UTC(Number(tm[1]), Number(tm[2]) - 1, Number(tm[3]));
  return Math.round((nowUtc - targetUtc) / (24 * 60 * 60 * 1000));
}

function extractInitialMediaItems(initial?: MinuteRow | null): Array<{ id: number; url: string }> {
  if (!initial) return [];
  const ids =
    initial.photoIds && initial.photoIds.length > 0
      ? initial.photoIds
      : initial.photoId
        ? [initial.photoId]
        : [];
  const urls =
    initial.photoUrls && initial.photoUrls.length > 0
      ? initial.photoUrls
      : initial.photoUrl
        ? [initial.photoUrl]
        : [];
  const out: Array<{ id: number; url: string }> = [];
  for (let i = 0; i < Math.min(ids.length, urls.length); i += 1) {
    if (ids[i] && urls[i]) {
      out.push({ id: Number(ids[i]), url: urls[i] });
    }
  }
  return out;
}

export function MinuteDetailModal({
  minute,
  onClose,
  onEdit,
}: {
  minute: MinuteRow;
  onClose: () => void;
  onEdit?: () => void;
}) {
  const resBadge = badgeOf(MINUTE_RESULT, minute.result);
  const hasCoords = typeof minute.latitude === "number" && typeof minute.longitude === "number";
  const hasMedia = Boolean(minute.photoUrls?.length || minute.photoUrl);

  return (
    <Modal
      title="Chi tiết biên bản"
      onClose={onClose}
      width={580}
      footer={
        onEdit ? (
          <button type="button" className="btn btn-outline" onClick={onEdit}>
            <EditIcon size={15} aria-hidden="true" />
            <span>Sửa biên bản</span>
          </button>
        ) : undefined
      }
    >
      <div style={{ display: "grid", gap: 12 }}>
        <div className="admin-detail-list-card" style={{ marginBottom: 0 }}>
          <div className="admin-detail-list-row">
            <span className="admin-detail-list-label">Số biên bản</span>
            <div className="admin-detail-list-value is-code">{minute.code}</div>
          </div>
          <div className="admin-detail-list-row">
            <span className="admin-detail-list-label">Ngày kiểm tra</span>
            <div className="admin-detail-list-value">{formatDate(minute.heldOn)}</div>
          </div>
          <div className="admin-detail-list-row">
            <span className="admin-detail-list-label">Địa điểm</span>
            <div className="admin-detail-list-value">{minute.location}</div>
          </div>
          <div className="admin-detail-list-row">
            <span className="admin-detail-list-label">Mã thửa</span>
            <div className="admin-detail-list-value is-code">{minute.plotCode || "Toàn vùng"}</div>
          </div>
          <div className="admin-detail-list-row">
            <span className="admin-detail-list-label">Cán bộ</span>
            <div className="admin-detail-list-value">{minute.officer}</div>
          </div>
          <div className="admin-detail-list-row">
            <span className="admin-detail-list-label">Kết luận</span>
            <div className="admin-detail-list-value">
              <span className={`badge ${resBadge.badge}`}>{resBadge.label}</span>
            </div>
          </div>
          <div className="admin-detail-list-row">
            <span className="admin-detail-list-label">Thời hạn nhập</span>
            <div className="admin-detail-list-value">
              {minute.isLateEntry ? (
                <span className="badge badge-gold">Nhập sau 48 giờ</span>
              ) : (
                <span className="badge badge-green">Ghi nhận đúng hạn</span>
              )}
            </div>
          </div>
          {hasCoords && (
            <>
              <div className="admin-detail-list-row">
                <span className="admin-detail-list-label">Tọa độ thực địa</span>
                <div className="admin-detail-list-value" style={{ fontVariantNumeric: "tabular-nums" }}>
                  {Number(minute.latitude).toFixed(5)}, {Number(minute.longitude).toFixed(5)}
                </div>
              </div>
              <div className="admin-detail-list-row">
                <span className="admin-detail-list-label">Đối chiếu ranh giới</span>
                <div className={`admin-detail-list-value ${minute.gpsVerified ? "is-ok" : ""}`}>
                  {minute.gpsVerified
                    ? "Khớp ranh giới thửa"
                    : minute.gpsDistanceM != null
                      ? `Cách ranh giới ${Math.round(minute.gpsDistanceM)} m`
                      : "Đã lưu tọa độ"}
                </div>
              </div>
            </>
          )}
        </div>

        {hasMedia && (
          <div>
            <div style={{ fontSize: 11.5, color: "var(--text-muted)", marginBottom: 6 }}>
              Ảnh, video thực địa
            </div>
            <StoredMediaGallery
              urls={minute.photoUrls}
              fallbackUrl={minute.photoUrl}
              altPrefix={`Hiện trường kiểm tra ${minute.code}`}
            />
          </div>
        )}
      </div>
    </Modal>
  );
}

export default function MinuteFormModal({
  initial,
  onClose,
  onSaved,
}: {
  initial?: MinuteRow | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const isEdit = Boolean(initial);
  const [code, setCode] = useState(initial?.code ?? "");
  const [heldOn, setHeldOn] = useState(dateText(initial?.heldOn) || todayIso());
  const [location, setLocation] = useState(initial?.location ?? "");
  const [plotCode, setPlotCode] = useState(initial?.plotCode ?? "");
  const [officer, setOfficer] = useState(initial?.officer ?? "");
  const [result, setResult] = useState<MinuteResult>(initial?.result ?? "pass");
  const [lateReason, setLateReason] = useState(initial?.lateReason ?? "");
  const media = useMultiPhotoPicker("inspection", {
    maxFiles: 8,
    allowVideo: true,
    initialItems: extractInitialMediaItems(initial),
  });
  const [uploadingMedia, setUploadingMedia] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [latitude, setLatitude] = useState<number | null>(initial?.latitude ?? null);
  const [longitude, setLongitude] = useState<number | null>(initial?.longitude ?? null);
  const [locating, setLocating] = useState(false);
  const [gpsStatus, setGpsStatus] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string | undefined>>({});

  const isBackdatedOver48h = diffDaysFromToday(heldOn) > 2;
  const busy = uploadingMedia;

  const save = useMutation(async (payload: Record<string, unknown>) => {
    if (initial) return api.patch<MinuteRow>(`/minutes/${initial.id}`, payload);
    return api.post<MinuteRow>("/minutes", payload);
  });

  const handleCaptureGps = () => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setGpsStatus("Trình duyệt không hỗ trợ định vị GPS.");
      return;
    }
    setLocating(true);
    setGpsStatus(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(6));
        const lng = Number(pos.coords.longitude.toFixed(6));
        setLatitude(lat);
        setLongitude(lng);
        setGpsStatus(`Đã định vị: ${lat.toFixed(5)}, ${lng.toFixed(5)}`);
        setLocating(false);
      },
      () => {
        setLocating(false);
        setGpsStatus("Không lấy được tọa độ GPS từ thiết bị.");
      },
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 60000 },
    );
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const errs = requireFields(
      { code, heldOn, location, officer },
      {
        code: "số biên bản",
        heldOn: "ngày kiểm tra",
        location: "địa điểm và phạm vi",
        officer: "cán bộ kiểm tra",
      },
    );
    setFieldErrors(errs);
    if (hasErrors(errs)) return;

    setUploadError(null);
    if (!isEdit) {
      setUploadingMedia(true);
      try {
        const basePayload: Record<string, unknown> = {
          code: code.trim(),
          heldOn,
          location: location.trim(),
          plotCode: plotCode.trim() || null,
          officer: officer.trim(),
          result,
          latitude,
          longitude,
          lateReason: lateReason.trim() || null,
        };
        const outcome = await submitFieldRecordWithOfflineQueue<MinuteRow>({
          kind: "admin-minute",
          label: `Biên bản kiểm tra ${code.trim()}`,
          plotCode: plotCode.trim() || undefined,
          endpoint: "/minutes",
          payload: basePayload,
          mediaGroups: media.hasFiles
            ? [
              {
                slotKey: "photos",
                purpose: "inspection",
                items: media.items,
                binding: { arrayField: "photoIds", primaryField: "photoId" },
              },
            ]
            : [],
          onProgress: media.setUploadProgress,
        });
        setUploadingMedia(false);
        if (outcome.mode === "queued") {
          toast.info(describeQueuedRecord("Biên bản", outcome.reason));
          onClose();
          return;
        }
        toast.success("Đã tạo biên bản kiểm tra");
        notifyCountsChanged();
        onSaved();
        onClose();
        return;
      } catch (err) {
        setUploadingMedia(false);
        setUploadError(errorMessage(err, "Không thể lưu biên bản kiểm tra hiện trường."));
        return;
      }
    }

    setUploadingMedia(true);
    let photoIds: number[] = [];
    try {
      photoIds = media.hasFiles ? await media.ensureUploadedAll() : [];
    } catch (err) {
      setUploadError(errorMessage(err, "Không thể tải ảnh hoặc video hiện trường lên máy chủ."));
      setUploadingMedia(false);
      return;
    }
    setUploadingMedia(false);

    const payload: Record<string, unknown> = {
      code: code.trim(),
      heldOn,
      location: location.trim(),
      plotCode: plotCode.trim() || null,
      officer: officer.trim(),
      result,
      photoId: photoIds[0] ?? null,
      photoIds,
      latitude,
      longitude,
      lateReason: lateReason.trim() || null,
    };

    const res = await save.run(payload);
    if (!res) return;
    toast.success(isEdit ? "Đã cập nhật biên bản kiểm tra." : "Đã tạo biên bản kiểm tra mới.");
    notifyCountsChanged();
    onSaved();
    onClose();
  };

  return (
    <Modal
      title={isEdit ? "Sửa biên bản" : "Lập biên bản"}
      onClose={save.pending || busy ? () => undefined : onClose}
      width={600}
      footer={
        <>
          <button type="button" className="btn btn-outline is-cancel-action" onClick={onClose} disabled={save.pending || busy}>
            <CancelIcon size={15} aria-hidden="true" />
            <span>Hủy</span>
          </button>
          <button type="submit" form="minute-form" className="btn btn-primary" disabled={save.pending || busy}>
            {!busy && !save.pending && (isEdit ? <SaveIcon size={15} aria-hidden="true" /> : <AddIcon size={15} aria-hidden="true" />)}
            <span>{busy ? "Đang tải tệp…" : save.pending ? "Đang lưu…" : isEdit ? "Lưu thay đổi" : "Tạo biên bản"}</span>
          </button>
        </>
      }
    >
      <form id="minute-form" onSubmit={(e) => void submit(e)} noValidate>
        <FormGrid>
          <TextField
            label="Số biên bản"
            required
            value={code}
            onChange={setCode}
            maxLength={40}
            error={fieldErrors.code}
          />
          <TextField
            label="Ngày kiểm tra"
            required
            type="date"
            value={heldOn}
            onChange={setHeldOn}
            error={fieldErrors.heldOn}
          />
        </FormGrid>

        <FormGrid>
          <TextField
            label="Địa điểm"
            required
            value={location}
            onChange={setLocation}
            placeholder="Ví dụ: Thôn 2, 12 hộ vùng trồng"
            maxLength={200}
            error={fieldErrors.location}
          />
          <TextField
            label="Mã thửa"
            value={plotCode}
            onChange={setPlotCode}
            placeholder="Ví dụ: CN-T1-01"
            maxLength={40}
          />
        </FormGrid>

        <FormGrid>
          <TextField
            label="Cán bộ kiểm tra"
            required
            value={officer}
            onChange={setOfficer}
            placeholder="Ví dụ: KS. Trần Quốc Bảo"
            maxLength={100}
            error={fieldErrors.officer}
          />
          <SelectField
            label="Kết quả"
            value={result}
            onChange={(val) => setResult(val as MinuteResult)}
            options={RESULT_OPTIONS}
          />
        </FormGrid>

        {isBackdatedOver48h && (
          <TextField
            label="Lý do nhập muộn"
            value={lateReason}
            onChange={setLateReason}
            placeholder="Ví dụ: Nhập lại từ biên bản giấy do mất sóng"
            maxLength={250}
          />
        )}

        <div className="admin-gps-field-row">
          <div className="admin-gps-field-info">
            <div className="admin-gps-field-title">Tọa độ GPS</div>
            <div
              className={`admin-gps-field-status ${latitude !== null && longitude !== null ? "has-coords" : ""}`}
            >
              {latitude !== null && longitude !== null
                ? `${latitude.toFixed(5)}, ${longitude.toFixed(5)}`
                : gpsStatus || "Chưa định vị"}
            </div>
          </div>
          <button
            type="button"
            className="admin-gps-field-btn"
            onClick={handleCaptureGps}
            disabled={locating || save.pending || busy}
          >
            <MapPin size={15} aria-hidden="true" />
            <span>{locating ? "Đang lấy GPS..." : latitude !== null ? "Cập nhật GPS" : "Lấy tọa độ GPS"}</span>
          </button>
        </div>

        <div className="admin-media-field-section">
          <MultiPhotoField
            id="minute-field-photos"
            label="Ảnh, video thực địa"
            picker={media}
            cameraLabel="Chụp ảnh"
            galleryLabel="Chọn nhiều ảnh"
            videoLabel="Thêm video"
            disabled={save.pending || busy}
          />
        </div>

        <FormError message={uploadError || save.error} />
      </form>
    </Modal>
  );
}
