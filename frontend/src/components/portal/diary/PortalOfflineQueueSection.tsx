"use client";

import { useState } from "react";
import { ConfirmDialog } from "@/components/ui/Modal";
import {
  formatSyncTimestamp,
  LocalSlotPreview,
  sanitizeOutboxError,
} from "@/components/ui/OfflineSyncBar";
import { toast } from "@/components/ui/Toast";
import { useNetworkQuality } from "@/lib/network";
import {
  type OfflineOutboxItem,
  removeOfflineOutboxItem,
  retryOfflineOutboxItem,
  triggerOfflineSyncNow,
  useOfflineSyncState,
} from "@/lib/offline-sync";
import { formatDate, formatTime } from "@/utils/format";
import { Sheet, useSheetClose } from "../ui";
import { DiaryActivityVisual } from "./DiaryActivityVisual";
import { SPRAY_ACTIVITY_NAME } from "./diary-helpers";

interface PendingDisplayInfo {
  activityForVisual: string;
  workTitle: string;
  plotLabel: string | null;
  workDateIso: string;
  detailText: string | null;
  lateReason: string | null;
  dosage: string | null;
  purpose: string | null;
}

function readTrimmedString(val: unknown): string | null {
  return typeof val === "string" && val.trim() ? val.trim() : null;
}

function resolvePendingDisplayInfo(item: OfflineOutboxItem): PendingDisplayInfo {
  const payload = item.submittedPayload ?? item.payload ?? {};
  const plotCode =
    (typeof item.plotCode === "string" && item.plotCode.trim()) ||
    readTrimmedString(payload.plotCode) ||
    null;
  const workDateIso =
    readTrimmedString(payload.entryOn) ||
    readTrimmedString(payload.sprayedOn) ||
    item.capturedDateVn;
  const lateReason = readTrimmedString(payload.lateReason);
  const dosage = readTrimmedString(payload.dosage);
  const purpose = readTrimmedString(payload.purpose);
  const detailText =
    readTrimmedString(payload.detail) ||
    readTrimmedString(payload.notes) ||
    null;

  if (item.kind === "portal-spray") {
    const cleanTitle = item.label.replace(/\s*-\s*Thửa\s+.+$/i, "").trim() || SPRAY_ACTIVITY_NAME;
    return {
      activityForVisual: SPRAY_ACTIVITY_NAME,
      workTitle: cleanTitle,
      plotLabel: plotCode ? `Thửa ${plotCode}` : null,
      workDateIso,
      detailText,
      lateReason,
      dosage,
      purpose,
    };
  }

  const rawActivity = readTrimmedString(payload.activity) ?? "";
  const cleanLabel = item.label
    .replace(/^Nhật ký\s+/i, "")
    .replace(/\s*-\s*Thửa\s+.+$/i, "")
    .trim();

  return {
    activityForVisual: rawActivity || cleanLabel || "Khác",
    workTitle: item.label.startsWith("Bón phân ")
      ? item.label.replace(/\s*-\s*Thửa\s+.+$/i, "").trim()
      : rawActivity || cleanLabel || item.label,
    plotLabel: plotCode ? `Thửa ${plotCode}` : null,
    workDateIso,
    detailText,
    lateReason,
    dosage,
    purpose,
  };
}

function OfflineQueueDetailBody({
  item,
  isOffline,
  isSyncing,
  manualBusy,
  onSyncNow,
  onRequestCancel,
  onClose,
}: {
  item: OfflineOutboxItem;
  isOffline: boolean;
  isSyncing: boolean;
  manualBusy: boolean;
  onSyncNow: () => void;
  onRequestCancel: () => void;
  onClose: () => void;
}) {
  const sheetClose = useSheetClose();
  const closeModal = sheetClose ?? onClose;
  const info = resolvePendingDisplayInfo(item);
  const uploadedCount = item.mediaSlots.filter((m) => Boolean(m.uploadedId)).length;
  const totalMedia = item.mediaSlots.length;

  return (
    <div className="pt-diary-detail-body">
      <div className="pt-detail-hero">
        <DiaryActivityVisual activity={info.activityForVisual} variant="detail" />
        <div className="pt-detail-hero-info">
          <h3 className="pt-detail-hero-title">{info.workTitle}</h3>
        </div>
      </div>

      <dl className="pt-detail-grid">
        <div className="pt-detail-cell">
          <dt className="pt-detail-cell-label">Thửa canh tác</dt>
          <dd className="pt-detail-cell-value">{info.plotLabel ?? "Toàn vườn"}</dd>
        </div>
        <div className="pt-detail-cell">
          <dt className="pt-detail-cell-label">Ngày thực hiện tại vườn</dt>
          <dd className="pt-detail-cell-value" style={{ fontVariantNumeric: "tabular-nums" }}>
            {formatDate(info.workDateIso)}
          </dd>
        </div>
        <div className="pt-detail-cell">
          <dt className="pt-detail-cell-label">Thời điểm lưu trên máy</dt>
          <dd className="pt-detail-cell-value" style={{ fontVariantNumeric: "tabular-nums" }}>
            {formatSyncTimestamp(item.capturedAtIso)}
          </dd>
        </div>
        <div className="pt-detail-cell">
          <dt className="pt-detail-cell-label">Trạng thái đồng bộ</dt>
          <dd
            className="pt-detail-cell-value"
            style={{
              fontWeight: 600,
              color:
                item.status === "failed"
                  ? "#b91c1c"
                  : item.status === "syncing"
                    ? "#14372f"
                    : "#9a6712",
            }}
          >
            {item.status === "failed"
              ? "Cần kiểm tra kết nối"
              : item.status === "syncing"
                ? "Đang gửi lên máy chủ"
                : "Đang chờ mạng để tự động gửi"}
          </dd>
        </div>
        {info.dosage && (
          <div className="pt-detail-cell">
            <dt className="pt-detail-cell-label">Liều lượng pha phun</dt>
            <dd className="pt-detail-cell-value" style={{ fontVariantNumeric: "tabular-nums" }}>
              {info.dosage}
            </dd>
          </div>
        )}
        {info.purpose && (
          <div className="pt-detail-cell">
            <dt className="pt-detail-cell-label">Đối tượng phòng trừ</dt>
            <dd className="pt-detail-cell-value">{info.purpose}</dd>
          </div>
        )}
        {info.lateReason && info.lateReason !== "Khai báo bổ sung sau thời điểm thực hiện" && (
          <div className="pt-detail-cell">
            <dt className="pt-detail-cell-label">Lý do ghi bổ sung</dt>
            <dd className="pt-detail-cell-value">{info.lateReason}</dd>
          </div>
        )}
      </dl>

      {item.lastError && (
        <p className="offline-queue-error" role="alert">
          {sanitizeOutboxError(item.lastError)}
        </p>
      )}

      <div className="pt-detail-section">
        <div className="pt-detail-section-header">
          <h4 className="pt-detail-section-title">Minh chứng hiện trường vườn</h4>
          {totalMedia > 0 && (
            <span className="pt-detail-photo-tag" style={{ fontVariantNumeric: "tabular-nums" }}>
              {uploadedCount > 0 ? `${uploadedCount}/${totalMedia} tệp đã tải sẵn` : `${totalMedia} tệp lưu trong máy`}
            </span>
          )}
        </div>
        {totalMedia > 0 ? (
          <div className="offline-thumb-row">
            {item.mediaSlots.map((slot, sIdx) => (
              <LocalSlotPreview
                key={`${item.id}-${sIdx}`}
                slot={slot}
                className="offline-thumb-box is-featured"
              />
            ))}
          </div>
        ) : (
          <div className="pt-detail-no-photo">
            <span>Bản ghi này không có hình ảnh hoặc video đính kèm.</span>
          </div>
        )}
      </div>

      <div className="pt-detail-section">
        <h4 className="pt-detail-section-title">Nội dung công việc & vật tư sử dụng</h4>
        <div className="pt-detail-content-box">
          {info.detailText ? (
            <p className="pt-detail-text">{info.detailText}</p>
          ) : (
            <p className="pt-detail-empty">Không có ghi chú thêm cho bản ghi này.</p>
          )}
        </div>
      </div>

      <div className="pt-detail-footer" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        {!isOffline && item.status !== "syncing" && (
          <button
            type="button"
            className="pt-btn pt-btn-primary pt-btn-block"
            disabled={isSyncing || manualBusy}
            onClick={onSyncNow}
          >
            {isSyncing || manualBusy
              ? "Đang gửi..."
              : item.status === "failed"
                ? "Thử gửi lại"
                : "Gửi lên máy chủ ngay"}
          </button>
        )}
        <button
          type="button"
          className="pt-btn pt-btn-danger pt-btn-block"
          disabled={item.status === "syncing" || isSyncing}
          onClick={onRequestCancel}
        >
          Hủy bản chờ
        </button>
        <button
          type="button"
          className="pt-btn pt-btn-ghost pt-btn-block"
          onClick={closeModal}
        >
          Đóng chi tiết
        </button>
      </div>
    </div>
  );
}

/**
 * Khu vực Hàng đợi ngoại tuyến hợp nhất cho nông hộ trong màn Nhật ký canh tác:
 * - Hiển thị trực tiếp thành các thẻ đơn đồng bộ giao diện với Lịch sử nhật ký bên dưới (không lồng thẻ bao quanh).
 * - Bấm vào từng thẻ đơn sẽ mở chi tiết bản ghi chờ gửi kèm ảnh minh chứng và nút Hủy bản chờ.
 */
export function PortalOfflineQueueSection({
  kinds = ["portal-journal", "portal-spray"],
}: {
  kinds?: Array<OfflineOutboxItem["kind"]>;
}) {
  const sync = useOfflineSyncState();
  const netQuality = useNetworkQuality();
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [deletingItem, setDeletingItem] = useState<OfflineOutboxItem | null>(null);
  const [manualBusy, setManualBusy] = useState(false);

  const pendingItems = sync.items.filter((it) => kinds.includes(it.kind));
  const selectedItem = selectedItemId
    ? (pendingItems.find((it) => it.id === selectedItemId) ?? null)
    : null;

  if (selectedItemId && !selectedItem) {
    setSelectedItemId(null);
  }
  if (deletingItem && !pendingItems.some((it) => it.id === deletingItem.id)) {
    setDeletingItem(null);
  }

  if (pendingItems.length === 0) {
    return null;
  }

  const isOffline = netQuality === "offline";

  const handleSyncItemNow = (item: OfflineOutboxItem) => {
    if (manualBusy || sync.isSyncing) return;
    setManualBusy(true);
    const task =
      item.status === "failed"
        ? retryOfflineOutboxItem(item.id).then((res) => {
          if (res === "retrying") {
            toast.info("Đang thử gửi lại bản ghi");
          }
        })
        : triggerOfflineSyncNow(true, { manual: true });
    void task.finally(() => {
      window.setTimeout(() => setManualBusy(false), 600);
    });
  };

  return (
    <section className="pt-offline-section" aria-labelledby="portal-offline-queue-heading">
      <div className="pt-offline-section-head">
        <h2 id="portal-offline-queue-heading" className="pt-plots-title">
          Hàng đợi ngoại tuyến
        </h2>
      </div>

      <div className="pt-offline-single-cards">
        {pendingItems.map((item) => {
          const info = resolvePendingDisplayInfo(item);
          const capturedTime = formatTime(item.capturedAtIso);
          const primarySlot = item.mediaSlots[0] ?? null;
          const totalMedia = item.mediaSlots.length;
          const metaParts: string[] = [];
          if (info.plotLabel) {
            metaParts.push(info.plotLabel);
          }
          if (capturedTime) {
            metaParts.push(info.plotLabel ? `lưu lúc ${capturedTime}` : `Lưu lúc ${capturedTime}`);
          }
          if (totalMedia > 1) {
            metaParts.push(`${totalMedia} tệp minh chứng`);
          }
          const metaLine = metaParts.join(", ");
          const statusNote =
            item.status === "failed"
              ? "Chưa gửi được, bấm để kiểm tra hoặc gửi lại."
              : item.status === "syncing"
                ? "Đang tự động gửi lên hệ thống..."
                : "Tự động gửi lên hệ thống khi có mạng.";
          const statusClass =
            item.status === "failed"
              ? " is-error"
              : item.status === "syncing"
                ? " is-syncing"
                : "";

          return (
            <article
              key={item.id}
              className={`pt-offline-feature-card${primarySlot ? " has-photo" : " has-illust"}`}
            >
              <button
                type="button"
                className="pt-offline-feature-hit"
                onClick={() => setSelectedItemId(item.id)}
                title="Bấm để xem chi tiết bản ghi chờ gửi"
              >
                <span className="pt-offline-feature-copy">
                  <strong className="pt-offline-feature-title">{info.workTitle}</strong>
                  {metaLine && (
                    <span className="pt-offline-feature-meta">{metaLine}</span>
                  )}
                  <span className={`pt-offline-feature-status${statusClass}`}>
                    {statusNote}
                  </span>
                </span>

                <span className="pt-offline-feature-media" aria-hidden="true">
                  {primarySlot ? (
                    <LocalSlotPreview
                      slot={primarySlot}
                      className="pt-offline-feature-thumb"
                    />
                  ) : (
                    <DiaryActivityVisual
                      activity={info.activityForVisual}
                      variant="card"
                    />
                  )}
                </span>
              </button>
            </article>
          );
        })}
      </div>

      {selectedItem && (
        <Sheet
          title="Chi tiết bản ghi chờ gửi"
          className="pt-diary-sheet"
          onClose={() => setSelectedItemId(null)}
        >
          <OfflineQueueDetailBody
            item={selectedItem}
            isOffline={isOffline}
            isSyncing={sync.isSyncing}
            manualBusy={manualBusy}
            onSyncNow={() => handleSyncItemNow(selectedItem)}
            onRequestCancel={() => setDeletingItem(selectedItem)}
            onClose={() => setSelectedItemId(null)}
          />
        </Sheet>
      )}

      {deletingItem && (
        <ConfirmDialog
          title="Hủy bản ghi chưa được gửi"
          message={
            <>
              Bạn có chắc chắn muốn xóa <strong>{deletingItem.label}</strong> đang lưu trên điện thoại? Hình ảnh đính kèm của bản ghi này sẽ không được tải lên máy chủ.
            </>
          }
          confirmLabel="Xóa bản ghi"
          danger
          onConfirm={() => {
            const id = deletingItem.id;
            setDeletingItem(null);
            if (selectedItemId === id) {
              setSelectedItemId(null);
            }
            void removeOfflineOutboxItem(id).then((res) => {
              if (res === "removed") {
                toast.success("Đã xóa bản ghi chờ gửi");
              }
            });
          }}
          onClose={() => setDeletingItem(null)}
        />
      )}
    </section>
  );
}
