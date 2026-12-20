"use client";

import { useEffect, useState } from "react";
import { useAuth } from "@/components/auth/AuthProvider";
import { refreshMountedApiQueries, useApiList } from "@/hooks/use-api";
import {
  ADMIN_LAST_URL_KEY,
  readInitialUrlSubTab,
  usePersistedEditableSelection,
  usePersistedRecordSelection,
  usePersistedState,
  useUrlSubTab,
} from "@/lib/back-navigation";
import {
  acknowledgeAdminEntity,
  acknowledgeAdminScope,
  useAdminNotificationBadges,
  useAutoAcknowledgeAdminScope,
} from "@/lib/notification-badges";
import { AcceptIcon, AddIcon, CancelIcon, EditIcon, EyeIcon, TrashIcon } from "@/components/ui/PublicIcon";
import { SearchFilterBar } from "@/components/ui/SearchFilterBar";
import {
  ADMIN_APPROVAL_TAB_EVENT,
  consumePendingApprovalTab,
  onCountsChanged,
} from "@/components/admin/shared/counts-events";
import DeleteDialog from "@/components/admin/shared/DeleteDialog";
import Pagination from "@/components/admin/shared/Pagination";
import TabBar, { type TabItem } from "@/components/admin/shared/TabBar";
import TableState from "@/components/admin/shared/TableState";
import {
  APPROVAL_STATUS,
  badgeOf,
  optionsOf,
  PRIORITY,
} from "@/components/admin/shared/labels";
import { useDebounced } from "@/components/admin/shared/use-debounced";
import ApprovalDetailModal, { ApprovalDecisionModal } from "@/components/admin/approvals/ApprovalDetailModal";
import ApprovalFormModal from "@/components/admin/approvals/ApprovalFormModal";
import Registrations from "@/components/sections/Registrations";
import { formatDate } from "@/utils/format";
import type { ApprovalRow } from "@/types/approvals";

type Tab = "pending" | "registrations";
const PAGE_SIZE = 25;

const APPROVAL_STATUS_OPTIONS = optionsOf(APPROVAL_STATUS);
const PRIORITY_OPTIONS = optionsOf(PRIORITY);

export default function Approval() {
  const { can } = useAuth();
  const canReadApprovals = can("approvals", "read");
  const canCreateApproval = can("approvals", "create");
  const canUpdateApproval = can("approvals", "update");
  const canDeleteApproval = can("approvals", "delete");
  const canReadRegistrations = can("registrations", "read");

  const defaultTab: Tab = canReadApprovals ? "pending" : "registrations";

  const isApprovalTab = (raw: string): raw is Tab =>
    raw === "pending" || raw === "registrations";

  const [tab, setTab] = useState<Tab>(
    () => consumePendingApprovalTab() ?? readInitialUrlSubTab("sub", defaultTab, isApprovalTab, ADMIN_LAST_URL_KEY),
  );
  const selectTab = useUrlSubTab<Tab>(
    "sub",
    tab,
    setTab,
    defaultTab,
    isApprovalTab,
  );
  const { getSubBadge } = useAdminNotificationBadges();

  useEffect(() => {
    const handler = (event: Event) => {
      const storedTab = consumePendingApprovalTab();
      const nextTab = (event as CustomEvent<string>).detail ?? storedTab;
      if (nextTab === "pending" || nextTab === "registrations") {
        selectTab(nextTab);
      }
    };
    window.addEventListener(ADMIN_APPROVAL_TAB_EVENT, handler);
    return () => window.removeEventListener(ADMIN_APPROVAL_TAB_EVENT, handler);
  }, [selectTab]);

  useEffect(() => {
    return onCountsChanged(() => {
      refreshMountedApiQueries("/registrations");
      refreshMountedApiQueries("/approvals");
      refreshMountedApiQueries("/dashboard");
    });
  }, []);

  // Filters & pagination for Approvals
  const [appSearch, setAppSearch] = useState("");
  const debouncedAppSearch = useDebounced(appSearch);
  const [appStatus, setAppStatus] = usePersistedState("admin:approval:status", "");
  const [appPriority, setAppPriority] = usePersistedState("admin:approval:priority", "");
  const [appPage, setAppPage] = usePersistedState("admin:approval:page", 1);

  const approvals = useApiList<ApprovalRow>(canReadApprovals ? "approvals" : null, {
    q: debouncedAppSearch || undefined,
    status: appStatus || undefined,
    priority: appPriority || undefined,
    page: appPage,
    pageSize: PAGE_SIZE,
  });

  // Modals for Approvals
  const [viewingApproval, setViewingApproval] = usePersistedRecordSelection(
    "admin:approval:view",
    approvals.rows,
    (r) => r.id,
    approvals.loading,
  );
  const [editingApproval, setEditingApproval] = usePersistedEditableSelection(
    "admin:approval:edit",
    approvals.rows,
    (r) => r.id,
    approvals.loading,
  );
  const [decisionTarget, setDecisionTarget] = useState<{ row: ApprovalRow; mode: "approve" | "reject" } | null>(null);
  const [deletingApproval, setDeletingApproval] = useState<ApprovalRow | null>(null);

  const tabs: TabItem<Tab>[] = [
    ...(canReadApprovals
      ? [
        {
          id: "pending" as const,
          label: "Duyệt hồ sơ",
          badge: approvals.total,
          pendingBadge: getSubBadge("approval", "pending"),
        },
      ]
      : []),
    ...(canReadRegistrations
      ? [
        {
          id: "registrations" as const,
          label: "Cấp mật khẩu",
          pendingBadge: getSubBadge("approval", "registrations"),
        },
      ]
      : []),
  ];

  const activeTab: Tab =
    (tab === "pending" && !canReadApprovals) ||
      (tab === "registrations" && !canReadRegistrations)
      ? defaultTab
      : tab;

  useAutoAcknowledgeAdminScope("approval", activeTab);

  useEffect(() => {
    const activeEntityId = viewingApproval?.id ?? decisionTarget?.row.id;
    if (activeEntityId) {
      acknowledgeAdminEntity("approval", "pending", activeEntityId);
    }
  }, [viewingApproval?.id, decisionTarget?.row.id]);

  return (
    <>
      <TabBar
        tabs={tabs}
        active={activeTab}
        onChange={selectTab}
        onActivate={(id) => acknowledgeAdminScope("approval", id)}
      />

      {activeTab === "pending" && canReadApprovals && (
        <>
          <SearchFilterBar
            value={appSearch}
            onChange={(next) => {
              setAppSearch(next);
              setAppPage(1);
            }}
            placeholder="Tìm mã hồ sơ, tên hộ, yêu cầu…"
            filterModalTitle="Lọc hồ sơ"
            filters={[
              {
                id: "status",
                label: "Trạng thái",
                value: appStatus,
                allLabel: "Mọi trạng thái",
                options: APPROVAL_STATUS_OPTIONS,
                onChange: (next) => {
                  setAppStatus(next);
                  setAppPage(1);
                },
              },
              {
                id: "priority",
                label: "Mức ưu tiên",
                value: appPriority,
                allLabel: "Mọi mức ưu tiên",
                options: PRIORITY_OPTIONS,
                onChange: (next) => {
                  setAppPriority(next);
                  setAppPage(1);
                },
              },
            ]}
            createAction={
              canCreateApproval ? (
                <button type="button" className="btn btn-primary" onClick={() => setEditingApproval("new")}>
                  <AddIcon size={15} aria-hidden="true" />
                  <span>Thêm hồ sơ</span>
                </button>
              ) : undefined
            }
          />

          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Mã hồ sơ</th>
                  <th>Nông hộ</th>
                  <th>Loại yêu cầu</th>
                  <th>Mã thửa</th>
                  <th>Ngày nộp</th>
                  <th>Tài liệu</th>
                  <th>Ưu tiên</th>
                  <th>Trạng thái</th>
                  <th>Thao tác</th>
                </tr>
              </thead>
              <tbody>
                <TableState
                  colSpan={9}
                  loading={approvals.loading}
                  error={approvals.error}
                  empty={approvals.rows.length === 0}
                  emptyText="Không có hồ sơ"
                  variant="stampSeal"
                  onRetry={() => void approvals.refresh()}
                />
                {approvals.rows.map((p) => {
                  const pr = badgeOf(PRIORITY, p.priority);
                  const st = badgeOf(APPROVAL_STATUS, p.status);
                  return (
                    <tr key={p.id}>
                      <td style={{ fontFamily: "var(--font-num-stack)", fontVariantNumeric: "tabular-nums", fontSize: 12.5, color: "#256b45", fontWeight: 600 }}>{p.code}</td>
                      <td style={{ fontWeight: 500 }}>{p.applicantName}</td>
                      <td>{p.requestType}</td>
                      <td style={{ fontFamily: "var(--font-num-stack)", fontVariantNumeric: "tabular-nums", fontSize: 12.5 }}>{p.plotCode || "-"}</td>
                      <td style={{ color: "var(--text-secondary)", whiteSpace: "nowrap" }}>{formatDate(p.submittedOn)}</td>
                      <td style={{ textAlign: "center", fontVariantNumeric: "tabular-nums", fontWeight: 500 }}>
                        {p.docsCount} tệp
                      </td>
                      <td>
                        <span className={`badge ${pr.badge}`}>{pr.label}</span>
                      </td>
                      <td>
                        <span className={`badge ${st.badge}`}>{st.label}</span>
                      </td>
                      <td className="table-actions-cell">
                        <div className="table-actions">
                          <button
                            type="button"
                            className="btn btn-outline btn-sm"
                            aria-label="Xem hồ sơ"
                            title="Xem"
                            onClick={() => setViewingApproval(p)}
                          >
                            <EyeIcon size={14} aria-hidden="true" />
                            <span>Xem</span>
                          </button>
                          {canUpdateApproval && p.status === "pending" && (
                            <>
                              <button
                                type="button"
                                className="btn btn-primary btn-sm"
                                aria-label="Duyệt hồ sơ"
                                title="Duyệt"
                                onClick={() => setDecisionTarget({ row: p, mode: "approve" })}
                              >
                                <AcceptIcon size={14} aria-hidden="true" />
                                <span>Duyệt</span>
                              </button>
                              <button
                                type="button"
                                className="btn btn-danger btn-sm"
                                aria-label="Từ chối hồ sơ"
                                title="Từ chối"
                                onClick={() => setDecisionTarget({ row: p, mode: "reject" })}
                              >
                                <CancelIcon size={14} aria-hidden="true" />
                                <span>Từ chối</span>
                              </button>
                            </>
                          )}
                          {canUpdateApproval && (
                            <button
                              type="button"
                              className="btn btn-outline btn-sm"
                              aria-label="Sửa hồ sơ"
                              title="Sửa"
                              onClick={() => setEditingApproval(p)}
                            >
                              <EditIcon size={14} aria-hidden="true" />
                              <span>Sửa</span>
                            </button>
                          )}
                          {canDeleteApproval && (
                            <button
                              type="button"
                              className="btn btn-danger btn-sm"
                              aria-label="Xóa hồ sơ"
                              title="Xóa"
                              onClick={() => setDeletingApproval(p)}
                            >
                              <TrashIcon size={14} aria-hidden="true" />
                              <span>Xóa</span>
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <Pagination page={appPage} pageSize={PAGE_SIZE} total={approvals.total} unit="hồ sơ" onChange={setAppPage} />
          </div>
        </>
      )}

      {activeTab === "registrations" && canReadRegistrations && <Registrations />}

      {viewingApproval && (
        <ApprovalDetailModal
          approval={viewingApproval}
          canUpdate={canUpdateApproval}
          onClose={() => setViewingApproval(null)}
          onApprove={() => {
            setDecisionTarget({ row: viewingApproval, mode: "approve" });
          }}
          onReject={() => {
            setDecisionTarget({ row: viewingApproval, mode: "reject" });
          }}
        />
      )}

      {decisionTarget && (
        <ApprovalDecisionModal
          approval={decisionTarget.row}
          mode={decisionTarget.mode}
          onClose={() => setDecisionTarget(null)}
          onDone={() => {
            setViewingApproval(null);
            void approvals.refresh();
          }}
        />
      )}

      {editingApproval && (
        <ApprovalFormModal
          initial={editingApproval === "new" ? null : editingApproval}
          onClose={() => setEditingApproval(null)}
          onSaved={() => void approvals.refresh()}
        />
      )}

      {deletingApproval && (
        <DeleteDialog
          title="Xóa hồ sơ"
          message={
            <>
              Bạn có chắc chắn muốn xóa hồ sơ <strong>{deletingApproval.code}</strong> của hộ{" "}
              <strong>{deletingApproval.applicantName}</strong>?
            </>
          }
          path={`/approvals/${deletingApproval.id}`}
          successMessage={`Đã xóa hồ sơ ${deletingApproval.code}.`}
          onClose={() => setDeletingApproval(null)}
          onDeleted={() => void approvals.refresh()}
        />
      )}
    </>
  );
}
