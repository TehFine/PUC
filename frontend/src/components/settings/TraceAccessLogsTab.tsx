"use client";

import { useEffect, useMemo, useState } from "react";
import BlockState from "@/components/admin/shared/BlockState";
import { onCountsChanged } from "@/components/admin/shared/counts-events";
import Pagination from "@/components/admin/shared/Pagination";
import { useDebounced } from "@/components/admin/shared/use-debounced";
import { DetailArrowIcon } from "@/components/ui/DetailArrowIcon";
import { Modal } from "@/components/ui/Modal";
import { SearchFilterBar } from "@/components/ui/SearchFilterBar";
import { ROLE_LABELS } from "@/constants/roles";
import { refreshMountedApiQueries, useApi } from "@/hooks/use-api";
import { usePersistedState } from "@/lib/back-navigation";
import type { TraceAccessLogDto } from "@/types/api";

const PAGE_SIZE = 20;

function formatDateTimeVn(isoOrRaw: string | null | undefined): string {
  if (!isoOrRaw) return "-";
  const d = new Date(isoOrRaw);
  if (Number.isNaN(d.getTime())) return isoOrRaw;
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  const ss = String(d.getSeconds()).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  const mo = String(d.getMonth() + 1).padStart(2, "0");
  const yyyy = d.getFullYear();
  return `${hh}:${mm}:${ss}, ${dd}/${mo}/${yyyy}`;
}

function resolveRoleLabel(role: TraceAccessLogDto["userRole"]): string {
  if (role === "field_auditor") return "Đoàn thẩm định";
  return ROLE_LABELS[role] ?? role;
}

function resolveTierLabel(tier: TraceAccessLogDto["viewerTier"]): string {
  if (tier === "authority") return "Cấp 3, Quản lý";
  if (tier === "enterprise") return "Cấp 2, Đối tác";
  if (tier === "field_audit") return "Thẩm định thực địa";
  return "Cấp 1, Công khai";
}

function resolveTierShortLabel(tier: TraceAccessLogDto["viewerTier"]): string {
  if (tier === "authority") return "Cấp 3";
  if (tier === "enterprise") return "Cấp 2";
  if (tier === "field_audit") return "Thực địa";
  return "Cấp 1";
}

export default function TraceAccessLogsTab() {
  const [q, setQ] = useState("");
  const debouncedQ = useDebounced(q);
  const [scopeFilter, setScopeFilter] = usePersistedState<"" | "true" | "false">(
    "admin:tracelogs:scope",
    "",
  );
  const [page, setPage] = usePersistedState("admin:tracelogs:page", 1);
  const [viewing, setViewing] = useState<TraceAccessLogDto | null>(null);

  const queryString = useMemo(() => {
    const params = new URLSearchParams();
    if (debouncedQ.trim()) params.set("q", debouncedQ.trim());
    if (scopeFilter) params.set("scopeGranted", scopeFilter);
    params.set("limit", "200");
    return params.toString();
  }, [debouncedQ, scopeFilter]);

  const logsApi = useApi<{ data?: TraceAccessLogDto[] }>(
    `/harvest/trace-access-logs?${queryString}`,
  );
  const rows = useMemo(() => logsApi.data?.data ?? [], [logsApi.data?.data]);

  useEffect(() => {
    return onCountsChanged(() => {
      refreshMountedApiQueries("/harvest/trace-access-logs");
    });
  }, []);

  const totalPages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const safePage = Math.min(Math.max(1, page), totalPages);
  const pagedRows = useMemo(
    () => rows.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE),
    [rows, safePage],
  );

  return (
    <div className="trace-req-view">
      <SearchFilterBar
        value={q}
        onChange={(next) => {
          setQ(next);
          setPage(1);
        }}
        placeholder="Tìm mã lô, họ tên, tài khoản..."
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
            onChange: (next) => {
              setScopeFilter(next as "" | "true" | "false");
              setPage(1);
            },
          },
        ]}
      />

      <BlockState
        loading={logsApi.loading && rows.length === 0}
        error={logsApi.error}
        empty={!logsApi.loading && !logsApi.error && rows.length === 0}
        emptyText="Chưa có lượt quét QR"
        variant="qrNotFound"
        onRetry={logsApi.refresh}
      />

      {rows.length > 0 && (
        <>
          <div className="trace-req-list-card">
            <ul className="trace-req-list" role="list" aria-label="Danh sách nhật ký quét QR">
              {pagedRows.map((row) => {
                const recordCode = row.lotCode || row.scannedCode;
                return (
                  <li key={row.id}>
                    <button
                      type="button"
                      className="trace-req-row"
                      onClick={() => setViewing(row)}
                    >
                      <span className="trace-req-row-main">
                        <span className="trace-req-row-head">
                          <strong className="trace-req-row-name">{row.fullName}</strong>
                          <span className="trace-req-row-org">
                            {resolveRoleLabel(row.userRole)}
                          </span>
                        </span>
                        <span className="trace-req-row-sub">
                          Hồ sơ {recordCode}, {resolveTierShortLabel(row.viewerTier)},{" "}
                          {formatDateTimeVn(row.viewedAt)}
                        </span>
                      </span>
                      <span className="trace-req-row-right">
                        <span
                          className="trace-req-row-status"
                          style={{ color: row.scopeGranted ? "#15803d" : "#9a6712" }}
                        >
                          {row.scopeGranted ? "Đúng phạm vi" : "Ngoài phạm vi"}
                        </span>
                        <DetailArrowIcon className="admin-diary-arrow" size={18} />
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>

          <div className="admin-hh-pagination">
            <Pagination
              page={safePage}
              pageSize={PAGE_SIZE}
              total={rows.length}
              onChange={setPage}
              unit="lượt quét"
            />
          </div>
        </>
      )}

      {viewing && (
        <Modal
          title="Chi tiết lượt quét QR"
          onClose={() => setViewing(null)}
          width={520}
        >
          <div className="admin-detail-list-card" style={{ marginBottom: 0 }}>
            <div className="admin-detail-list-row">
              <span className="admin-detail-list-label">Thời điểm quét</span>
              <span
                className="admin-detail-list-value"
                style={{ fontVariantNumeric: "tabular-nums" }}
              >
                {formatDateTimeVn(viewing.viewedAt)}
              </span>
            </div>
            <div className="admin-detail-list-row">
              <span className="admin-detail-list-label">Người quét</span>
              <span className="admin-detail-list-value">{viewing.fullName}</span>
            </div>
            <div className="admin-detail-list-row">
              <span className="admin-detail-list-label">Tài khoản</span>
              <span
                className="admin-detail-list-value"
                style={{ fontVariantNumeric: "tabular-nums" }}
              >
                {viewing.username}
              </span>
            </div>
            <div className="admin-detail-list-row">
              <span className="admin-detail-list-label">Vai trò</span>
              <span className="admin-detail-list-value">
                {resolveRoleLabel(viewing.userRole)}
              </span>
            </div>
            {viewing.ip && (
              <div className="admin-detail-list-row">
                <span className="admin-detail-list-label">Địa chỉ IP</span>
                <span
                  className="admin-detail-list-value"
                  style={{ fontVariantNumeric: "tabular-nums" }}
                >
                  {viewing.ip}
                </span>
              </div>
            )}
            <div className="admin-detail-list-row">
              <span className="admin-detail-list-label">Mã hồ sơ</span>
              <span
                className="admin-detail-list-value"
                style={{ fontVariantNumeric: "tabular-nums" }}
              >
                {viewing.lotCode || viewing.scannedCode}
              </span>
            </div>
            {viewing.lotCode &&
              viewing.scannedCode &&
              viewing.scannedCode !== viewing.lotCode && (
                <div className="admin-detail-list-row">
                  <span className="admin-detail-list-label">Mã quét</span>
                  <span
                    className="admin-detail-list-value"
                    style={{ fontVariantNumeric: "tabular-nums" }}
                  >
                    {viewing.scannedCode}
                  </span>
                </div>
              )}
            <div className="admin-detail-list-row">
              <span className="admin-detail-list-label">Mức hiển thị</span>
              <span className="admin-detail-list-value">
                {resolveTierLabel(viewing.viewerTier)}
              </span>
            </div>
            <div className="admin-detail-list-row">
              <span className="admin-detail-list-label">Kết quả phạm vi</span>
              <span
                className="admin-detail-list-value"
                style={{ color: viewing.scopeGranted ? "#15803d" : "#9a6712" }}
              >
                {viewing.scopeGranted ? "Đúng phạm vi" : "Ngoài phạm vi"}
              </span>
            </div>
            {viewing.scopeReason && (
              <div className="admin-detail-list-row">
                <span className="admin-detail-list-label">Chi tiết phạm vi</span>
                <span className="admin-detail-list-value">{viewing.scopeReason}</span>
              </div>
            )}
          </div>
        </Modal>
      )}
    </div>
  );
}

