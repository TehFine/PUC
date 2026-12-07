"use client";

import { useCallback, useState, useSyncExternalStore } from "react";
import { ConfirmDialog, Modal } from "@/components/ui/Modal";
import { toast } from "@/components/ui/Toast";
import { useNetworkQuality } from "@/lib/network";
import {
  materializeOfflineSlotBlob,
  type OfflineMediaSlot,
  type OfflineOutboxItem,
  removeOfflineOutboxItem,
  retryOfflineOutboxItem,
  triggerOfflineSyncNow,
  useOfflineSyncState,
} from "@/lib/offline-sync";
import { isSafeMediaUrl, isSafeRasterDataUrl } from "@/utils/url-safety";

export function sanitizeOutboxError(message: string | null): string | null {
  if (!message) return null;
  if (message.includes("X-Idempotency-Key")) {
    return "Bản ghi đang chờ xác nhận đối soát với máy chủ. Bấm Thử gửi lại để hoàn tất hoặc Hủy bản chờ.";
  }
  return message;
}

export function formatSyncTimestamp(iso: string): string {
  try {
    return new Intl.DateTimeFormat("vi-VN", {
      timeZone: "Asia/Ho_Chi_Minh",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(new Date(iso));
  } catch {
    return iso.slice(0, 16).replace("T", " ");
  }
}

interface ManagedBlobUrlEntry {
  url: string;
  refs: number;
  revokeTimer: ReturnType<typeof setTimeout> | null;
}

const slotBlobUrlCache = new WeakMap<OfflineMediaSlot, ManagedBlobUrlEntry>();

function retainSlotBlobUrl(slot: OfflineMediaSlot): string | null {
  if (slot.isVideo || typeof URL === "undefined") return null;
  const existing = slotBlobUrlCache.get(slot);
  if (existing) {
    if (existing.revokeTimer !== null) {
      clearTimeout(existing.revokeTimer);
      existing.revokeTimer = null;
    }
    existing.refs += 1;
    return existing.url;
  }
  const liveBlob = materializeOfflineSlotBlob(slot);
  if (!liveBlob) return null;
  const created: ManagedBlobUrlEntry = {
    url: URL.createObjectURL(liveBlob),
    refs: 1,
    revokeTimer: null,
  };
  slotBlobUrlCache.set(slot, created);
  return created.url;
}

function releaseSlotBlobUrl(slot: OfflineMediaSlot): void {
  const existing = slotBlobUrlCache.get(slot);
  if (!existing) return;
  existing.refs = Math.max(0, existing.refs - 1);
  if (existing.refs === 0 && existing.revokeTimer === null) {
    existing.revokeTimer = setTimeout(() => {
      const latest = slotBlobUrlCache.get(slot);
      if (latest && latest.refs === 0) {
        URL.revokeObjectURL(latest.url);
        slotBlobUrlCache.delete(slot);
      }
    }, 250);
  }
}

function useSlotObjectUrl(slot: OfflineMediaSlot): string | null {
  const subscribe = useCallback(
    (onStoreChange: () => void) => {
      const before = slotBlobUrlCache.get(slot)?.url ?? null;
      const after = retainSlotBlobUrl(slot);
      if (before !== after) {
        onStoreChange();
      }
      return () => {
        releaseSlotBlobUrl(slot);
      };
    },
    [slot],
  );
  const getSnapshot = useCallback(() => slotBlobUrlCache.get(slot)?.url ?? null, [slot]);
  return useSyncExternalStore(subscribe, getSnapshot, () => null);
}

export function LocalSlotPreview({
  slot,
  className = "offline-thumb-box",
}: {
  slot: OfflineMediaSlot;
  className?: string;
}) {
  const blobUrl = useSlotObjectUrl(slot);
  const slotIdentity = `${slot.sha256 ?? ""}:${slot.fileName}:${slot.sizeBytes}`;
  const [brokenIdentity, setBrokenIdentity] = useState<string | null>(null);
  const imgBroken = brokenIdentity === slotIdentity;

  const imgSrc = !imgBroken
    ? blobUrl ?? (!slot.isVideo && isSafeMediaUrl(slot.uploadedUrl) ? slot.uploadedUrl : null)
    : null;

  if (slot.isVideo) {
    if (isSafeRasterDataUrl(slot.posterDataUrl) && !imgBroken) {
      return (
        <div className={className} title={slot.fileName}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={slot.posterDataUrl}
            alt={slot.fileName}
            className="offline-thumb-img"
            loading="lazy"
            decoding="async"
            onError={() => setBrokenIdentity(slotIdentity)}
          />
        </div>
      );
    }
    return (
      <div className={`${className} is-video`} title={slot.fileName}>
        <span>VIDEO</span>
        <small>{slot.uploadedId ? "Đã tải" : "Trong máy"}</small>
      </div>
    );
  }

  if (imgSrc) {
    return (
      <div className={className} title={slot.fileName}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={imgSrc}
          alt={slot.fileName}
          className="offline-thumb-img"
          onError={() => setBrokenIdentity(slotIdentity)}
        />
      </div>
    );
  }

  return (
    <div className={`${className} is-video`} title={slot.fileName}>
      <span>ẢNH</span>
      <small>{slot.uploadedId ? "Đã tải" : imgBroken ? "Cần chọn lại" : "Trong máy"}</small>
    </div>
  );
}

/**
 * Thanh thông báo và hộp thoại quản lý hàng đợi đồng bộ ngoại tuyến dùng chung cho Cổng hộ dân và Khu quản trị.
 * Ẩn hoàn toàn khi không có bản ghi chờ đồng bộ.
 */
export default function OfflineSyncBar() {
  const sync = useOfflineSyncState();
  const netQuality = useNetworkQuality();
  const [detailOpen, setDetailOpen] = useState(false);
  const [deletingItem, setDeletingItem] = useState<OfflineOutboxItem | null>(null);
  const [manualBusy, setManualBusy] = useState(false);

  const totalPending = sync.queuedCount + sync.failedCount;
  if (detailOpen && totalPending === 0 && !sync.isSyncing) {
    setDetailOpen(false);
  }
  if (deletingItem && !sync.items.some((it) => it.id === deletingItem.id)) {
    setDeletingItem(null);
  }

  const showBanner = totalPending > 0 || sync.isSyncing || sync.recentSyncedCount > 0;

  if (!showBanner && !detailOpen) {
    return null;
  }

  const handleManualSync = () => {
    if (manualBusy || sync.isSyncing) return;
    setManualBusy(true);
    void triggerOfflineSyncNow(true, { manual: true }).finally(() => {
      window.setTimeout(() => setManualBusy(false), 600);
    });
  };

  const isOffline = netQuality === "offline";

  let statusTag = "ĐỒNG BỘ TỰ ĐỘNG";
  let headline = "";
  let subline = "";
  let toneClass = "is-neutral";

  if (sync.isSyncing) {
    statusTag = "ĐANG TẢI LÊN";
    const mediaStep = sync.activeMediaProgress
      ? `, tệp ${sync.activeMediaProgress.done}/${sync.activeMediaProgress.total}`
      : "";
    headline = `Đang cập nhật dữ liệu hiện trường lên máy chủ (${sync.queuedCount} bản ghi${mediaStep})`;
    subline = sync.activeItemLabel ?? "Vui lòng giữ trang mở trong giây lát để hoàn tất truyền tải.";
    toneClass = "is-syncing";
  } else if (sync.failedCount > 0) {
    statusTag = "CẦN KIỂM TRA";
    headline = `Có ${sync.failedCount} bản ghi ngoại tuyến chưa đồng bộ được lên máy chủ`;
    subline = "Mở danh sách chờ để xem chi tiết nguyên nhân, thử gửi lại hoặc hủy bản ghi.";
    toneClass = "is-warning";
  } else if (sync.queuedCount > 0) {
    statusTag = isOffline ? "LƯU TRÊN THIẾT BỊ" : "CHỜ SÓNG ỔN ĐỊNH";
    const fileText = sync.pendingMediaCount > 0 ? ` kèm ${sync.pendingMediaCount} tệp minh chứng` : "";
    headline = `Đã lưu an toàn ${sync.queuedCount} bản ghi${fileText} ngay trên điện thoại`;
    subline = isOffline
      ? "Khi di chuyển tới khu vực có sóng 4G hoặc Wi-Fi ổn định, hệ thống sẽ tự động cập nhật đầy đủ lên máy chủ."
      : "Hệ thống đang kiểm tra chất lượng đường truyền để tự động tải lên máy chủ.";
    toneClass = "is-queued";
  } else if (sync.recentSyncedCount > 0) {
    statusTag = "HOÀN TẤT";
    headline = `Đã cập nhật đầy đủ ${sync.recentSyncedCount} bản ghi hiện trường lên hệ thống`;
    subline = "Toàn bộ hình ảnh minh chứng và thông tin khai báo đã được lưu trữ trên máy chủ.";
    toneClass = "is-done";
  }

  return (
    <>
      {showBanner && (
        <section className={`offline-sync-bar ${toneClass}`} aria-live="polite">
          <div className="offline-sync-copy">
            <span className="offline-sync-eyebrow">{statusTag}</span>
            <strong className="offline-sync-title">{headline}</strong>
            {subline && <p className="offline-sync-sub">{subline}</p>}
          </div>

          {totalPending > 0 && (
            <div className="offline-sync-actions">
              {!isOffline && !sync.isSyncing && (
                <button
                  type="button"
                  className="offline-sync-btn is-primary"
                  disabled={manualBusy}
                  onClick={handleManualSync}
                >
                  {manualBusy ? "Đang kiểm tra..." : "Đồng bộ ngay"}
                </button>
              )}
              <button
                type="button"
                className="offline-sync-btn"
                onClick={() => setDetailOpen(true)}
              >
                Hàng đợi ({totalPending})
              </button>
            </div>
          )}
        </section>
      )}

      {detailOpen && (
        <Modal
          title="Hàng đợi đồng bộ dữ liệu hiện trường"
          onClose={() => setDetailOpen(false)}
          width={620}
          footer={
            <>
              <button type="button" className="btn btn-outline" onClick={() => setDetailOpen(false)}>
                Đóng
              </button>
              {sync.queuedCount > 0 && !isOffline && (
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={sync.isSyncing || manualBusy}
                  onClick={handleManualSync}
                >
                  {sync.isSyncing || manualBusy ? "Đang đồng bộ..." : "Đồng bộ tất cả ngay"}
                </button>
              )}
            </>
          }
        >
          {sync.items.length === 0 ? (
            <p style={{ margin: 0, fontSize: 14, color: "#526059" }}>
              Toàn bộ bản ghi và ảnh chụp hiện trường trên thiết bị đã được cập nhật đầy đủ lên máy chủ.
            </p>
          ) : (
            <div className="offline-queue-list">
              {sync.items.map((item, idx) => {
                const uploadedCount = item.mediaSlots.filter((m) => Boolean(m.uploadedId)).length;
                const totalMedia = item.mediaSlots.length;
                return (
                  <article key={item.id} className="offline-queue-card">
                    <div className="offline-queue-head">
                      <span className="offline-queue-idx">{String(idx + 1).padStart(2, "0")}</span>
                      <div className="offline-queue-meta">
                        <strong>{item.label}</strong>
                        <span>
                          Ghi nhận lúc {formatSyncTimestamp(item.capturedAtIso)}
                          {totalMedia > 0 ? `, tệp minh chứng: ${uploadedCount}/${totalMedia} đã tải` : ""}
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
                          ? "Đang tải lên"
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

                    <div className="offline-queue-foot">
                      {item.status === "failed" && (
                        <button
                          type="button"
                          className="btn btn-outline btn-sm"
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
                        className="btn btn-danger btn-sm"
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
          )}
        </Modal>
      )}

      {deletingItem && (
        <ConfirmDialog
          title="Hủy bản ghi chờ đồng bộ"
          message={
            <>
              Bạn có chắc chắn muốn xóa <strong>{deletingItem.label}</strong> đang lưu trên thiết bị? Hình ảnh đính kèm
              của bản ghi này sẽ không được tải lên máy chủ.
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
    </>
  );
}
