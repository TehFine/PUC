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
import { Sheet } from "../ui";
import { DiaryActivityVisual } from "./DiaryActivityVisual";
import { SPRAY_ACTIVITY_NAME } from "./diary-helpers";

interface PendingDisplayInfo {
  activityForVisual: string;
  workTitle: string;
  plotLabel: string | null;
}

function resolvePendingDisplayInfo(item: OfflineOutboxItem): PendingDisplayInfo {
  const plotCode =
    (typeof item.plotCode === "string" && item.plotCode.trim()) ||
    (typeof item.payload?.plotCode === "string" && item.payload.plotCode.trim()) ||
    null;

  if (item.kind === "portal-spray") {
    const cleanTitle = item.label.replace(/\s*-\s*Thửa\s+.+$/i, "").trim() || SPRAY_ACTIVITY_NAME;
    return {
      activityForVisual: SPRAY_ACTIVITY_NAME,
      workTitle: cleanTitle,
      plotLabel: plotCode ? `Thửa ${plotCode}` : null,
    };
  }

  const rawActivity =
    typeof item.payload?.activity === "string" && item.payload.activity.trim()
      ? item.payload.activity.trim()
      : "";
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
  };
}

/**
 * Khu vực Hàng đợi ngoại tuyến hợp nhất duy nhất cho nông hộ trong màn Nhật ký canh tác:
 * - Chỉ xuất hiện khi có bản ghi chưa gửi lên máy chủ (người dùng bấm lưu lúc sóng yếu hoặc mất mạng).
 * - Khi chỉ có 1 bản ghi chưa gửi: hiển thị trực tiếp hình minh họa công việc, tiêu đề công việc và ảnh chụp hiện trường ngay bên ngoài thẻ.
 * - Kèm nút Xem bản ghi gắn vòng tròn đỏ đếm số lượng bản ghi chưa gửi để mở danh sách chi tiết.
 */
export function PortalOfflineQueueSection({
  kinds = ["portal-journal", "portal-spray"],
}: {
  kinds?: Array<OfflineOutboxItem["kind"]>;
}) {
  const sync = useOfflineSyncState();
  const netQuality = useNetworkQuality();
  const [listOpen, setListOpen] = useState(false);
  const [deletingItem, setDeletingItem] = useState<OfflineOutboxItem | null>(null);
  const [manualBusy, setManualBusy] = useState(false);

  const pendingItems = sync.items.filter((it) => kinds.includes(it.kind));

  if (listOpen && pendingItems.length === 0) {
    setListOpen(false);
  }
  if (deletingItem && !pendingItems.some((it) => it.id === deletingItem.id)) {
    setDeletingItem(null);
  }

  if (pendingItems.length === 0) {
    return null;
  }

  const isOffline = netQuality === "offline";
  const singleItem = pendingItems.length === 1 ? pendingItems[0] : null;
  const singleInfo = singleItem ? resolvePendingDisplayInfo(singleItem) : null;

  const handleManualSync = () => {
    if (manualBusy || sync.isSyncing) return;
    setManualBusy(true);
    void triggerOfflineSyncNow(true, { manual: true }).finally(() => {
      window.setTimeout(() => setManualBusy(false), 600);
    });
  };

  return (
    <section className="pt-offline-section" aria-labelledby="portal-offline-queue-heading">
      <div className="pt-offline-section-head">
        <h2 id="portal-offline-queue-heading" className="pt-plots-title">
          Hàng đợi ngoại tuyến
        </h2>
        <p className="pt-offline-section-sub">Sẽ tự động gửi khi có Wi-Fi hoặc 4G</p>
      </div>

      <article className="pt-offline-card">
        <div className="pt-offline-card-head">
          <div className="pt-offline-card-title-wrap">
            <h3 className="pt-offline-card-title">Bản ghi chưa được gửi</h3>
            {pendingItems.length > 1 && (
              <span className="pt-offline-card-subcount">
                Đang lưu an toàn {pendingItems.length} bản ghi trên điện thoại
              </span>
            )}
          </div>
        </div>

        {singleItem && singleInfo && (
          <div
            className="pt-offline-single-preview"
            role="button"
            tabIndex={0}
            onClick={() => setListOpen(true)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                setListOpen(true);
              }
            }}
          >
            <div className="pt-offline-single-work">
              <DiaryActivityVisual activity={singleInfo.activityForVisual} variant="detail" />
              <div className="pt-offline-single-info">
                <strong className="pt-offline-single-title">{singleInfo.workTitle}</strong>
                <span className="pt-offline-single-meta">
                  {singleInfo.plotLabel ? `${singleInfo.plotLabel}, ` : ""}
                  lưu lúc {formatSyncTimestamp(singleItem.capturedAtIso)}
                  {singleItem.status === "syncing"
                    ? ", đang gửi lên..."
                    : singleItem.status === "failed"
                      ? ", cần kiểm tra"
                      : ""}
                </span>
              </div>
            </div>

            {singleItem.mediaSlots.length > 0 && (
              <div className="pt-offline-single-media">
                {singleItem.mediaSlots.map((slot, sIdx) => (
                  <LocalSlotPreview
                    key={`${singleItem.id}-preview-${sIdx}`}
                    slot={slot}
                    className="offline-thumb-box is-featured"
                  />
                ))}
              </div>
            )}
          </div>
        )}

        <footer className="pt-offline-card-foot">
          <button
            type="button"
            className="pt-offline-view-btn"
            onClick={() => setListOpen(true)}
          >
            <span>Xem bản ghi</span>
            <span
              className="pt-offline-count-badge"
              aria-label={`${pendingItems.length} bản ghi chưa được gửi`}
            >
              {pendingItems.length}
            </span>
          </button>
        </footer>
      </article>

      {listOpen && (
        <Sheet
          title="Bản ghi chưa được gửi"
          className="pt-diary-sheet is-detail-open"
          onClose={() => setListOpen(false)}
          footer={
            <div className="pt-offline-sheet-footer">
              <button
                type="button"
                className="pt-btn pt-btn-ghost"
                onClick={() => setListOpen(false)}
              >
                Đóng
              </button>
              {!isOffline && pendingItems.some((it) => it.status !== "syncing") && (
                <button
                  type="button"
                  className="pt-btn pt-btn-primary"
                  disabled={sync.isSyncing || manualBusy}
                  onClick={handleManualSync}
                >
                  {sync.isSyncing || manualBusy ? "Đang gửi..." : "Gửi tất cả ngay"}
                </button>
              )}
            </div>
          }
        >
          <div className="pt-offline-sheet-list">
            {pendingItems.map((item) => {
              const info = resolvePendingDisplayInfo(item);
              const uploadedCount = item.mediaSlots.filter((m) => Boolean(m.uploadedId)).length;
              const totalMedia = item.mediaSlots.length;
              return (
                <article key={item.id} className="pt-offline-sheet-item">
                  <div className="pt-offline-sheet-item-head">
                    <DiaryActivityVisual activity={info.activityForVisual} variant="list" />
                    <div className="pt-offline-single-info">
                      <strong className="pt-offline-single-title">{info.workTitle}</strong>
                      <span className="pt-offline-single-meta">
                        {info.plotLabel ? `${info.plotLabel}, ` : ""}
                        lưu lúc {formatSyncTimestamp(item.capturedAtIso)}
                        {totalMedia > 0 ? `, minh chứng ${uploadedCount}/${totalMedia} tệp` : ""}
                      </span>
                    </div>
                    <span
                      className={`offline-queue-badge ${
                        item.status === "failed"
                          ? "is-failed"
                          : item.status === "syncing"
                            ? "is-syncing"
                            : "is-queued"
                      }`}
                    >
                      {item.status === "failed"
                        ? "Cần kiểm tra"
                        : item.status === "syncing"
                          ? "Đang gửi lên"
                          : "Chờ mạng"}
                    </span>
                  </div>

                  {item.mediaSlots.length > 0 && (
                    <div className="offline-thumb-row">
                      {item.mediaSlots.map((slot, sIdx) => (
                        <LocalSlotPreview key={`${item.id}-${sIdx}`} slot={slot} />
                      ))}
                    </div>
                  )}

                  {item.lastError && (
                    <p className="offline-queue-error">{sanitizeOutboxError(item.lastError)}</p>
                  )}

                  <div className="pt-offline-sheet-item-actions">
                    {item.status === "failed" && (
                      <button
                        type="button"
                        className="pt-btn pt-btn-ghost pt-btn-sm"
                        disabled={sync.isSyncing || manualBusy}
                        onClick={() => {
                          void retryOfflineOutboxItem(item.id).then((res) => {
                            if (res === "retrying") {
                              toast.info("Đang thử gửi lại bản ghi");
                            }
                          });
                        }}
                      >
                        Thử gửi lại
                      </button>
                    )}
                    <button
                      type="button"
                      className="pt-btn pt-btn-danger-solid pt-btn-sm"
                      disabled={item.status === "syncing" || sync.isSyncing}
                      onClick={() => setDeletingItem(item)}
                    >
                      Hủy bản chờ
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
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
