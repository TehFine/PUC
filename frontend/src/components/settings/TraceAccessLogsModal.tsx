"use client";

import { useState } from "react";
import ListStatusRow from "@/components/admin/catalog/ListStatusRow";
import { useDebounced } from "@/components/admin/shared/use-debounced";
import { Modal } from "@/components/ui/Modal";
import { SearchFilterBar } from "@/components/ui/SearchFilterBar";
import { ROLE_LABELS } from "@/constants/roles";
import { useApi } from "@/hooks/use-api";
import type { TraceAccessLogDto } from "@/types/api";

export default function TraceAccessLogsModal({
  initialLotCode = "",
  onClose,
}: {
  initialLotCode?: string;
  onClose: () => void;
}) {
  const [q, setQ] = useState(initialLotCode);
  const [scopeFilter, setScopeFilter] = useState<"" | "true" | "false">("");
  const debouncedQ = useDebounced(q);

  const queryParams = new URLSearchParams();
  if (debouncedQ.trim()) queryParams.set("q", debouncedQ.trim());
  if (scopeFilter) queryParams.set("scopeGranted", scopeFilter);
  queryParams.set("limit", "80");

  const logsApi = useApi<{ data?: TraceAccessLogDto[] }>(
    `/harvest/trace-access-logs?${queryParams.toString()}`,
  );
  const rows = logsApi.data?.data ?? [];

  return (
    <Modal
      title="Nhật ký quét QR"
      onClose={onClose}
      width={860}
      footer={
        <button type="button" className="btn btn-outline" onClick={onClose}>
          Đóng
        </button>
      }
    >
      <SearchFilterBar
        value={q}
        onChange={setQ}
        placeholder="Tìm mã lô, họ tên, tài khoản…"
        filterModalTitle="Lọc lượt quét QR"
        filters={[
          {
            id: "scopeGranted",
            label: "Kết quả phạm vi",
            value: scopeFilter,
            allLabel: "Mọi kết quả",
            options: [
              { value: "true", label: "Đúng phạm vi" },
              { value: "false", label: "Ngoài phạm vi" },
            ],
            onChange: (next) => setScopeFilter(next as "" | "true" | "false"),
          },
        ]}
      />

      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Thời điểm</th>
              <th>Người quét</th>
              <th>Vai trò</th>
              <th>Mã hồ sơ</th>
              <th>Mức hiển thị</th>
              <th>Kết quả</th>
            </tr>
          </thead>
          <tbody>
            <ListStatusRow
              colSpan={6}
              loading={logsApi.loading}
              error={logsApi.error}
              empty={rows.length === 0}
              emptyText="Chưa có lượt quét QR"
              variant="qrNotFound"
              onRetry={logsApi.refresh}
            />
            {rows.map((r) => (
              <tr key={r.id}>
                <td style={{ fontSize: 12, whiteSpace: "nowrap" }}>
                  {new Date(r.viewedAt).toLocaleString("vi-VN")}
                </td>
                <td>
                  <div style={{ fontWeight: 500, fontSize: 13 }}>{r.fullName}</div>
                  <div style={{ fontSize: 11.5, color: "var(--text-secondary)", fontVariantNumeric: "tabular-nums" }}>
                    {r.username}
                    {r.ip ? `, IP ${r.ip}` : ""}
                  </div>
                </td>
                <td style={{ fontSize: 12 }}>
                  {r.userRole === "field_auditor"
                    ? "Đoàn thẩm định"
                    : (ROLE_LABELS[r.userRole] ?? r.userRole)}
                </td>
                <td style={{ fontSize: 12.5 }}>
                  <strong>{r.lotCode || r.scannedCode}</strong>
                </td>
                <td style={{ fontSize: 12 }}>
                  {r.viewerTier === "authority"
                    ? "Cấp 3, Quản lý"
                    : r.viewerTier === "enterprise"
                      ? "Cấp 2, Đối tác"
                      : r.viewerTier === "field_audit"
                        ? "Thẩm định thực địa"
                        : "Cấp 1, Công khai"}
                </td>
                <td>
                  <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                    <span className={`badge ${r.scopeGranted ? "badge-green" : "badge-gold"}`}>
                      {r.scopeGranted ? "Đúng phạm vi" : "Ngoài phạm vi"}
                    </span>
                    {r.scopeReason && (
                      <span style={{ fontSize: 11.5, color: "var(--text-secondary)" }}>
                        {r.scopeReason}
                      </span>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Modal>
  );
}

