"use client";

import dynamic from "next/dynamic";
import { useMemo, useState } from "react";
import ListStatusRow from "@/components/admin/catalog/ListStatusRow";
import { notifyCountsChanged } from "@/components/admin/shared/counts-events";
import { useAuth } from "@/components/auth/AuthProvider";
import { ConfirmDialog } from "@/components/ui/Modal";
import { AnnounceIcon, UnpublishIcon } from "@/components/ui/PublicIcon";
import { toast } from "@/components/ui/Toast";
import { useApi, useMutation } from "@/hooks/use-api";
import { invalidateQueries, NOTIFICATIONS_PATH } from "@/hooks/use-portal";
import { api } from "@/lib/api-client";
import { lazyChunk } from "@/lib/lazy-chunk";
import { notifySystemAlertsChanged } from "@/lib/system-alert";
import type { SystemAlertListResponse, SystemAlertRecord } from "@/types/notifications";
import { formatDate } from "@/utils/format";

const BroadcastNoticeModal = dynamic(
  () => lazyChunk(() => import("@/components/admin/communications/BroadcastNoticeModal")),
  { ssr: false },
);

/** Thông báo toàn HTX gửi nông hộ: soạn mới và theo dõi lịch sử gửi minh bạch giữa Trưởng, Phó HTX. */
export default function FarmerNoticesTab() {
  const { can } = useAuth();
  const canCreate = can("system-alerts", "create");
  const canResolve = can("system-alerts", "update");
  const { data, loading, error, refresh } = useApi<SystemAlertListResponse>("/system-alerts");
  const [composing, setComposing] = useState(false);
  const [unpublishing, setUnpublishing] = useState<SystemAlertRecord | null>(null);

  const rows = useMemo(
    () => (data?.data ?? []).filter((item) => item.audience === "farmer"),
    [data],
  );

  const resolveMut = useMutation((id: number) =>
    api.post(`/system-alerts/${id}/resolve`).then(() => true),
  );

  const handleUnpublish = async () => {
    if (!unpublishing) return;
    const ok = await resolveMut.run(unpublishing.id);
    if (!ok) return;
    toast.success("Đã gỡ thông báo khỏi màn hình nông hộ.");
    setUnpublishing(null);
    await refresh();
    invalidateQueries(NOTIFICATIONS_PATH);
    notifySystemAlertsChanged();
    notifyCountsChanged();
  };

  const colSpan = canResolve ? 5 : 4;

  return (
    <>
      {canCreate && (
        <div className="page-header">
          <div className="header-actions">
            <button type="button" className="btn btn-primary" onClick={() => setComposing(true)}>
              <AnnounceIcon size={15} aria-hidden="true" />
              <span>Soạn thông báo</span>
            </button>
          </div>
        </div>
      )}

      <div className="table-wrap">
        <table className="news-admin-table">
          <thead>
            <tr>
              <th scope="col" style={{ width: 120 }}>Ngày gửi</th>
              <th scope="col">Thông báo</th>
              <th scope="col" style={{ width: 170 }}>Người gửi</th>
              <th scope="col" style={{ width: 120 }}>Trạng thái</th>
              {canResolve && (
                <th scope="col" style={{ width: 96, textAlign: "right" }}>Thao tác</th>
              )}
            </tr>
          </thead>
          <tbody>
            <ListStatusRow
              colSpan={colSpan}
              loading={loading && !data}
              error={error}
              empty={rows.length === 0}
              emptyText="Chưa gửi thông báo nào"
              variant="megaphone"
              onRetry={refresh}
            />
            {rows.map((item) => (
              <tr key={item.id} className="news-admin-row">
                <td style={{ fontSize: 12.5, color: "var(--text-secondary)", fontVariantNumeric: "tabular-nums" }}>
                  {formatDate(item.createdAt)}
                </td>
                <td className="news-admin-main-cell">
                  <div className="news-admin-main-text">
                    <div className="news-admin-title-line">
                      <span style={{ fontWeight: 600, color: "#14372f" }}>{item.title}</span>
                    </div>
                    <div className="news-admin-excerpt">{item.message}</div>
                  </div>
                </td>
                <td style={{ fontSize: 12.5, color: "var(--text-secondary)" }}>
                  {item.createdByName || "Hệ thống"}
                </td>
                <td>
                  <span className={`badge ${item.active ? "badge-green" : "badge-gray"}`}>
                    {item.active ? "Đang hiển thị" : "Đã gỡ"}
                  </span>
                </td>
                {canResolve && (
                  <td className="news-admin-actions-cell">
                    {item.active ? (
                      <div className="news-admin-circle-actions">
                        <button
                          type="button"
                          className="news-admin-circle-btn"
                          aria-label={`Gỡ thông báo: ${item.title}`}
                          title="Gỡ thông báo"
                          onClick={() => setUnpublishing(item)}
                        >
                          <UnpublishIcon size={18} aria-hidden="true" />
                        </button>
                      </div>
                    ) : null}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {composing && (
        <BroadcastNoticeModal
          onClose={() => {
            setComposing(false);
            void refresh();
          }}
        />
      )}

      {unpublishing && (
        <ConfirmDialog
          title="Gỡ thông báo"
          message={
            <>
              Gỡ thông báo <strong>{unpublishing.title}</strong> khỏi màn hình nông hộ? Lịch sử gửi vẫn được giữ lại.
            </>
          }
          confirmLabel="Gỡ thông báo"
          pending={resolveMut.pending}
          error={resolveMut.error}
          onConfirm={() => void handleUnpublish()}
          onClose={() => setUnpublishing(null)}
        />
      )}
    </>
  );
}
