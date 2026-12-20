"use client";

import dynamic from "next/dynamic";
import { useState } from "react";
import { FinderActionsPortal } from "@/components/admin/AdminHeaderSlots";
import ListStatusRow from "@/components/admin/catalog/ListStatusRow";
import { notifyCountsChanged } from "@/components/admin/shared/counts-events";
import { useAuth } from "@/components/auth/AuthProvider";
import { ConfirmDialog } from "@/components/ui/Modal";
import { AnnounceIcon, DoneIcon, UnpublishIcon } from "@/components/ui/PublicIcon";
import { toast } from "@/components/ui/Toast";
import { useApi, useMutation } from "@/hooks/use-api";
import { invalidateQueries, NOTIFICATIONS_PATH } from "@/hooks/use-portal";
import { api } from "@/lib/api-client";
import { lazyChunk } from "@/lib/lazy-chunk";
import { notifySystemAlertsChanged } from "@/lib/system-alert";
import type {
  SystemAlertAudience,
  SystemAlertListResponse,
  SystemAlertRecord,
  SystemAlertSeverity,
} from "@/types/notifications";
import { formatDate } from "@/utils/format";

const BroadcastNoticeModal = dynamic(
  () => lazyChunk(() => import("@/components/admin/communications/BroadcastNoticeModal")),
  { ssr: false },
);

const AUDIENCE_LABELS: Record<SystemAlertAudience, string> = {
  farmer: "Toàn thể nông hộ",
  staff: "Cán bộ quản trị",
  all: "Toàn bộ người dùng",
};

const SEVERITY_META: Record<
  SystemAlertSeverity,
  { label: string; bg: string; color: string }
> = {
  info: { label: "Thông báo chung", bg: "#f3f7ee", color: "#14372f" },
  warning: { label: "Bảo trì", bg: "#fff7ed", color: "#9a6712" },
  critical: { label: "Khẩn cấp", bg: "#fef2f2", color: "#b91c1c" },
};

/** Quản lý tập trung toàn bộ thông báo của Hợp tác xã (thông báo nông hộ, nội bộ cán bộ, bảo trì và khẩn cấp). */
export default function FarmerNoticesTab() {
  const { can } = useAuth();
  const canCreate = can("system-alerts", "create");
  const canResolve = can("system-alerts", "update");
  const { data, loading, error, refresh } = useApi<SystemAlertListResponse>("/system-alerts");
  const [composing, setComposing] = useState(false);
  const [unpublishing, setUnpublishing] = useState<SystemAlertRecord | null>(null);

  const activeAlert = data?.active ?? null;
  const rows = data?.data ?? [];

  const resolveMut = useMutation((id: number) =>
    api.post(`/system-alerts/${id}/resolve`).then(() => true),
  );

  const handleUnpublish = async () => {
    if (!unpublishing) return;
    const isInfo = unpublishing.severity === "info";
    const ok = await resolveMut.run(unpublishing.id);
    if (!ok) return;
    toast.success(isInfo ? "Đã gỡ thông báo đang hiển thị." : "Đã xác nhận khắc phục thông báo.");
    setUnpublishing(null);
    await refresh();
    invalidateQueries(NOTIFICATIONS_PATH);
    notifySystemAlertsChanged();
    notifyCountsChanged();
  };

  const colSpan = canResolve ? 7 : 6;

  return (
    <>
      {canCreate && (
        <FinderActionsPortal
          fallback={
            <div className="page-header">
              <div className="header-actions">
                <button type="button" className="btn btn-primary" onClick={() => setComposing(true)}>
                  <AnnounceIcon size={15} aria-hidden="true" />
                  <span>Soạn thông báo</span>
                </button>
              </div>
            </div>
          }
        >
          <button type="button" className="btn btn-primary" onClick={() => setComposing(true)}>
            <AnnounceIcon size={15} aria-hidden="true" />
            <span>Soạn thông báo</span>
          </button>
        </FinderActionsPortal>
      )}

      {activeAlert && (
        <div
          className="card"
          style={{
            marginBottom: 16,
            padding: "16px 20px",
            background: (SEVERITY_META[activeAlert.severity] ?? SEVERITY_META.info).bg,
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 14,
          }}
        >
          <div style={{ flex: 1, minWidth: 240 }}>
            <div
              style={{
                fontSize: 11.5,
                fontWeight: 600,
                textTransform: "uppercase",
                letterSpacing: "0.05em",
                color: (SEVERITY_META[activeAlert.severity] ?? SEVERITY_META.info).color,
                marginBottom: 4,
              }}
            >
              Đang phát - {AUDIENCE_LABELS[activeAlert.audience] ?? "Toàn thể nông hộ"}
            </div>
            <div style={{ fontSize: 15, fontWeight: 650, color: "#14372f", marginBottom: 3 }}>
              {activeAlert.title}
            </div>
            <div style={{ fontSize: 13.5, color: "#334155", lineHeight: 1.5 }}>
              {activeAlert.message}
            </div>
          </div>
          {canResolve && (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => setUnpublishing(activeAlert)}
            >
              {activeAlert.severity === "info" ? (
                <UnpublishIcon size={14} aria-hidden="true" />
              ) : (
                <DoneIcon size={14} aria-hidden="true" />
              )}
              <span>{activeAlert.severity === "info" ? "Gỡ thông báo" : "Đã khắc phục"}</span>
            </button>
          )}
        </div>
      )}

      <div className="table-wrap">
        <table className="news-admin-table">
          <thead>
            <tr>
              <th scope="col" style={{ width: 112 }}>Ngày gửi</th>
              <th scope="col" style={{ width: 132 }}>Mức độ</th>
              <th scope="col" style={{ width: 156 }}>Đối tượng</th>
              <th scope="col">Thông báo</th>
              <th scope="col" style={{ width: 156 }}>Người gửi</th>
              <th scope="col" style={{ width: 120 }}>Trạng thái</th>
              {canResolve && (
                <th scope="col" style={{ width: 154, textAlign: "right" }}>Thao tác</th>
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
            {rows.map((item) => {
              const sevMeta = SEVERITY_META[item.severity] ?? SEVERITY_META.info;
              const isInfo = item.severity === "info";
              const actionLabel = isInfo ? "Gỡ thông báo" : "Đã khắc phục";
              return (
                <tr key={item.id} className="news-admin-row">
                  <td style={{ fontSize: 12.5, color: "var(--text-secondary)", fontVariantNumeric: "tabular-nums" }}>
                    {formatDate(item.createdAt)}
                  </td>
                  <td>
                    <span style={{ fontSize: 12.5, fontWeight: 600, color: sevMeta.color }}>
                      {sevMeta.label}
                    </span>
                  </td>
                  <td style={{ fontSize: 12.5, color: "var(--text-secondary)" }}>
                    {AUDIENCE_LABELS[item.audience] ?? "Toàn thể nông hộ"}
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
                    <span
                      style={{
                        fontSize: 12.5,
                        fontWeight: 600,
                        color: item.active
                          ? isInfo
                            ? "#15803d"
                            : "#b91c1c"
                          : "#5f6d66",
                      }}
                    >
                      {item.active ? "Đang hiển thị" : isInfo ? "Đã gỡ" : "Đã khắc phục"}
                    </span>
                  </td>
                  {canResolve && (
                    <td className="news-admin-actions-cell">
                      {item.active ? (
                        <div className="news-admin-circle-actions">
                          <button
                            type="button"
                            className="news-admin-circle-btn"
                            aria-label={`${actionLabel}: ${item.title}`}
                            title={actionLabel}
                            onClick={() => setUnpublishing(item)}
                          >
                            {isInfo ? (
                              <UnpublishIcon size={16} aria-hidden="true" />
                            ) : (
                              <DoneIcon size={16} aria-hidden="true" />
                            )}
                            <span className="row-action-label">{actionLabel}</span>
                          </button>
                        </div>
                      ) : (
                        <span style={{ fontSize: 12, color: "var(--text-muted)" }}>-</span>
                      )}
                    </td>
                  )}
                </tr>
              );
            })}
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
          title={unpublishing.severity === "info" ? "Gỡ thông báo" : "Xác nhận khắc phục"}
          message={
            <>
              {unpublishing.severity === "info" ? "Gỡ thông báo" : "Đóng cảnh báo"}{" "}
              <strong>{unpublishing.title}</strong> khỏi màn hình người dùng? Lịch sử gửi vẫn được giữ lại.
            </>
          }
          confirmLabel={unpublishing.severity === "info" ? "Gỡ thông báo" : "Đã khắc phục"}
          pending={resolveMut.pending}
          error={resolveMut.error}
          onConfirm={() => void handleUnpublish()}
          onClose={() => setUnpublishing(null)}
        />
      )}
    </>
  );
}
