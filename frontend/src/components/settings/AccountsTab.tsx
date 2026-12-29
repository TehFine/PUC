"use client";

import { useMemo, useState } from "react";
import ConfirmAction from "@/components/admin/catalog/ConfirmAction";
import { useDebounced } from "@/components/admin/shared/use-debounced";
import BlockState from "@/components/admin/shared/BlockState";
import { requestSystemTab } from "@/components/admin/shared/counts-events";
import Pagination from "@/components/admin/shared/Pagination";
import { useAuth } from "@/components/auth/AuthProvider";
import { DetailArrowIcon } from "@/components/ui/DetailArrowIcon";
import { Modal } from "@/components/ui/Modal";
import { AddIcon, EditIcon, UndoIcon, UnpublishIcon, VoteIcon } from "@/components/ui/PublicIcon";
import { SearchFilterBar } from "@/components/ui/SearchFilterBar";
import { toast } from "@/components/ui/Toast";
import { isCoopStaffRole } from "@/constants/roles";
import { useAllApiList, useApiList, useMutation } from "@/hooks/use-api";
import { api } from "@/lib/api-client";
import { usePersistedEditableSelection, usePersistedState } from "@/lib/back-navigation";
import type { AccountRecord, DeletionRequestRecord } from "@/types/accounts";
import AccountFormModal from "./AccountFormModal";
import DeletionRequestModal from "./DeletionRequestModal";
import {
  isHiddenManagementRole,
  MANAGED_ACCOUNT_ROLE_OPTIONS,
  ROLE_LABELS,
} from "./settings-data";

const PAGE_SIZE = 20;

function cleanScopeText(raw: string): string {
  return raw.replace(/\s*[—–]\s*/g, ", ");
}

function formatAccountScope(a: AccountRecord): string {
  if (a.role === "enterprise") {
    if (a.enterpriseName) {
      return cleanScopeText(a.enterpriseName);
    }
    return "Chưa gắn doanh nghiệp";
  }
  if (a.role === "village_officer") {
    if (a.villageName && a.assignedCommune) {
      return cleanScopeText(`${a.villageName}, ${a.assignedCommune}`);
    }
    return cleanScopeText(a.villageName || a.assignedCommune || "Xã Krông Búk");
  }
  if (a.role === "inspector") {
    return cleanScopeText(a.assignedRegion || "Tỉnh Đắk Lắk");
  }
  if (isCoopStaffRole(a.role)) {
    return a.coopCode || "HTX-CUNE";
  }
  return a.villageName ? cleanScopeText(a.villageName) : "-";
}

function formatLastLogin(isoOrRaw: string | null | undefined): string {
  if (!isoOrRaw) return "Chưa đăng nhập";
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

export default function AccountsTab() {
  const { session, can } = useAuth();
  const currentUser = session?.user;
  const canCreateAccount = can("accounts", "create");
  const canUpdateAccount = can("accounts", "update");
  const canDeleteAccount = can("accounts", "delete");
  const canReadDeletionRequests = can("deletion-requests", "read");
  const [q, setQ] = useState("");
  const [rawRole, setRole] = usePersistedState("admin:accounts:role", "");
  const role = isHiddenManagementRole(rawRole) ? "" : rawRole;
  const [status, setStatus] = usePersistedState("admin:accounts:status", "");
  const [page, setPage] = usePersistedState("admin:accounts:page", 1);
  const debouncedQ = useDebounced(q);

  const list = useApiList<AccountRecord>("accounts", {
    q: debouncedQ,
    role,
    status,
    page,
    pageSize: PAGE_SIZE,
  });
  const visibleRows = useMemo(
    () => list.rows.filter((a) => !isHiddenManagementRole(a.role)),
    [list.rows],
  );

  const pendingDelList = useAllApiList<DeletionRequestRecord>(
    canReadDeletionRequests ? "deletion-requests" : null,
    {
      status: "pending",
      targetType: "account",
      pageSize: 200,
    },
  );

  const pendingReqByAccountId = useMemo(() => {
    const map = new Map<number, DeletionRequestRecord>();
    for (const r of pendingDelList.rows) {
      map.set(Number(r.targetId), r);
    }
    return map;
  }, [pendingDelList.rows]);

  const [viewingSnapshot, setViewingSnapshot] = useState<AccountRecord | null>(null);
  const viewing =
    viewingSnapshot != null && !isHiddenManagementRole(viewingSnapshot.role)
      ? (visibleRows.find((r) => r.id === viewingSnapshot.id) ?? viewingSnapshot)
      : null;

  const [editing, setEditing] = usePersistedEditableSelection(
    "admin:accounts:edit",
    visibleRows,
    (r) => r.id,
    list.loading,
  );
  const [deleting, setDeleting] = useState<AccountRecord | null>(null);
  const [revokingAccount, setRevokingAccount] = useState<AccountRecord | null>(null);
  const [resetting2faAccount, setResetting2faAccount] = useState<AccountRecord | null>(null);

  const toggleStatus = useMutation(async (account: AccountRecord) => {
    const nextStatus = account.status === "active" ? "locked" : "active";
    await api.patch(`/accounts/${account.id}`, { status: nextStatus });
    return nextStatus;
  });

  const handleToggleLock = async (account: AccountRecord) => {
    const nextStatus = await toggleStatus.run(account);
    if (nextStatus) {
      setViewingSnapshot((prev) =>
        prev && prev.id === account.id ? { ...prev, status: nextStatus } : prev,
      );
      toast.success(
        nextStatus === "locked"
          ? `Đã khóa tài khoản ${account.username}.`
          : `Đã mở khóa tài khoản ${account.username}.`,
      );
      void list.refresh();
    } else if (toggleStatus.error) {
      toast.error(toggleStatus.error);
    }
  };

  return (
    <>
      <SearchFilterBar
        value={q}
        onChange={(next) => {
          setQ(next);
          setPage(1);
        }}
        placeholder="Tìm theo họ tên, tên đăng nhập..."
        filterModalTitle="Lọc tài khoản"
        filters={[
          {
            id: "role",
            label: "Vai trò",
            value: role,
            allLabel: "Mọi vai trò",
            options: MANAGED_ACCOUNT_ROLE_OPTIONS,
            onChange: (next) => {
              setRole(isHiddenManagementRole(next) ? "" : next);
              setPage(1);
            },
          },
          {
            id: "status",
            label: "Trạng thái",
            value: status,
            allLabel: "Mọi trạng thái",
            options: [
              { value: "active", label: "Hoạt động" },
              { value: "locked", label: "Đã khóa" },
            ],
            onChange: (next) => {
              setStatus(next);
              setPage(1);
            },
          },
        ]}
        createAction={
          canCreateAccount ? (
            <button type="button" className="btn btn-primary" onClick={() => setEditing("new")}>
              <AddIcon size={15} aria-hidden="true" />
              <span>Thêm tài khoản</span>
            </button>
          ) : undefined
        }
      />

      <BlockState
        loading={list.loading}
        error={list.error}
        empty={visibleRows.length === 0}
        emptyText="Không tìm thấy tài khoản phù hợp."
        variant="cards"
        onRetry={() => void list.refresh()}
      />

      {visibleRows.length > 0 && (
        <>
          <ul className="admin-hh-list" role="list" aria-label="Danh sách tài khoản">
            {visibleRows.map((a) => {
              const isLocked = a.status !== "active";
              const pendingDel = pendingReqByAccountId.get(Number(a.id));
              return (
                <li key={a.id}>
                  <button
                    type="button"
                    className="admin-diary-row admin-hh-row"
                    onClick={() => setViewingSnapshot(a)}
                  >
                    <span className="admin-audit-row-main">
                      <strong className="admin-diary-hh">{a.fullName}</strong>
                      <span className="admin-audit-row-sub">
                        {a.username}
                        {isLocked ? ", Đã khóa" : ""}
                        {pendingDel ? ", Chờ duyệt xóa" : ""}
                      </span>
                    </span>
                    <span className="admin-diary-right admin-hh-right">
                      <span
                        className="admin-hh-area"
                        style={{ color: isLocked ? "#b91c1c" : "#256b45" }}
                      >
                        {ROLE_LABELS[a.role] ?? a.role}
                      </span>
                      <DetailArrowIcon className="admin-diary-arrow" size={20} />
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          <div className="admin-hh-pagination">
            <Pagination
              page={page}
              pageSize={PAGE_SIZE}
              total={list.total}
              unit="tài khoản"
              onChange={setPage}
            />
          </div>
        </>
      )}

      {viewing && (
        <Modal
          title={viewing.fullName}
          onClose={() => setViewingSnapshot(null)}
          width={560}
          footer={
            pendingReqByAccountId.has(Number(viewing.id)) ||
              (canDeleteAccount && Number(viewing.id) !== Number(currentUser?.id)) ||
              canUpdateAccount ? (
              <>
                {pendingReqByAccountId.has(Number(viewing.id)) ? (
                  <button
                    type="button"
                    className="btn btn-outline"
                    onClick={() => {
                      const req = pendingReqByAccountId.get(Number(viewing.id));
                      setViewingSnapshot(null);
                      requestSystemTab("deletions", req?.id ?? null);
                    }}
                  >
                    <VoteIcon size={15} aria-hidden="true" />
                    <span>Xem yêu cầu xóa</span>
                  </button>
                ) : (
                  canDeleteAccount &&
                  Number(viewing.id) !== Number(currentUser?.id) && (
                    <button
                      type="button"
                      className="btn btn-danger"
                      onClick={() => {
                        const target = viewing;
                        setViewingSnapshot(null);
                        setDeleting(target);
                      }}
                    >
                      <VoteIcon size={15} aria-hidden="true" />
                      <span>Yêu cầu xóa</span>
                    </button>
                  )
                )}
                {canUpdateAccount && (
                  <button
                    type="button"
                    className="btn btn-outline"
                    onClick={() => {
                      const target = viewing;
                      setViewingSnapshot(null);
                      setEditing(target);
                    }}
                  >
                    <EditIcon size={15} aria-hidden="true" />
                    <span>Sửa</span>
                  </button>
                )}
              </>
            ) : undefined
          }
        >
          <div className="admin-detail-list-card">
            <div className="admin-detail-list-row">
              <span className="admin-detail-list-label">Họ và tên</span>
              <div className="admin-detail-list-value" style={{ fontWeight: 600 }}>
                {viewing.fullName}
              </div>
            </div>
            <div className="admin-detail-list-row">
              <span className="admin-detail-list-label">Tên đăng nhập</span>
              <div
                className="admin-detail-list-value"
                style={{ fontFamily: "var(--font-num-stack)", fontVariantNumeric: "tabular-nums", fontWeight: 600 }}
              >
                {viewing.username}
              </div>
            </div>
            {viewing.email && (
              <div className="admin-detail-list-row">
                <span className="admin-detail-list-label">Email</span>
                <div className="admin-detail-list-value">{viewing.email}</div>
              </div>
            )}
            <div className="admin-detail-list-row">
              <span className="admin-detail-list-label">Vai trò</span>
              <div className="admin-detail-list-value" style={{ fontWeight: 600, color: "#256b45" }}>
                {ROLE_LABELS[viewing.role] ?? viewing.role}
              </div>
            </div>
            <div className="admin-detail-list-row">
              <span className="admin-detail-list-label">Phạm vi truy xuất</span>
              <div className="admin-detail-list-value">{formatAccountScope(viewing)}</div>
            </div>
            {viewing.role === "enterprise" && viewing.enterprisePackhouseCode && (
              <div className="admin-detail-list-row">
                <span className="admin-detail-list-label">Mã cơ sở đóng gói</span>
                <div className="admin-detail-list-value is-code">{viewing.enterprisePackhouseCode}</div>
              </div>
            )}
            <div className="admin-detail-list-row">
              <span className="admin-detail-list-label">Xác thực 2 lớp</span>
              <div
                className="admin-detail-list-value"
                style={{ fontWeight: 600, color: viewing.twoFactorEnabled ? "#15803d" : "#5f6d66" }}
              >
                {viewing.twoFactorEnabled ? "Đã bật OTP" : "Chưa bật"}
              </div>
            </div>
            <div className="admin-detail-list-row">
              <span className="admin-detail-list-label">Phiên đang mở</span>
              <div
                className="admin-detail-list-value"
                style={{ fontFamily: "var(--font-num-stack)", fontVariantNumeric: "tabular-nums" }}
              >
                {viewing.activeSessionCount ?? 0} phiên
              </div>
            </div>
            <div className="admin-detail-list-row">
              <span className="admin-detail-list-label">Đăng nhập cuối</span>
              <div
                className="admin-detail-list-value"
                style={{ fontFamily: "var(--font-num-stack)", fontVariantNumeric: "tabular-nums" }}
              >
                {formatLastLogin(viewing.lastLoginAt)}
              </div>
            </div>
            <div className="admin-detail-list-row">
              <span className="admin-detail-list-label">Trạng thái</span>
              <div className="admin-detail-list-value">
                <span className={`badge ${viewing.status === "active" ? "badge-green" : "badge-red"}`}>
                  {viewing.status === "active" ? "Hoạt động" : "Đã khóa"}
                </span>
              </div>
            </div>
          </div>

          {canUpdateAccount && (
            <div className="account-detail-sec-actions">
              <button
                type="button"
                className={`btn ${viewing.status === "active" ? "btn-danger is-lock-danger" : "btn-outline"} account-detail-sec-btn`}
                disabled={toggleStatus.pending}
                onClick={() => void handleToggleLock(viewing)}
              >
                {viewing.status === "active" ? "Khóa tài khoản" : "Mở khóa tài khoản"}
              </button>
              {(viewing.activeSessionCount ?? 0) > 0 && (
                <button
                  type="button"
                  className="btn btn-danger is-lock-danger account-detail-sec-btn"
                  onClick={() => setRevokingAccount(viewing)}
                >
                  <UnpublishIcon size={15} aria-hidden="true" />
                  <span>Thu hồi mọi phiên</span>
                </button>
              )}
              {viewing.twoFactorEnabled && (
                <button
                  type="button"
                  className="btn btn-outline account-detail-sec-btn"
                  onClick={() => setResetting2faAccount(viewing)}
                >
                  <UndoIcon size={15} aria-hidden="true" />
                  <span>Đặt lại mã OTP</span>
                </button>
              )}
            </div>
          )}
        </Modal>
      )}

      {editing && (
        <AccountFormModal
          initial={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void list.refresh();
          }}
        />
      )}

      {deleting && (
        <DeletionRequestModal
          targetType="account"
          targetId={deleting.id}
          targetName={deleting.fullName}
          targetCode={deleting.username}
          onClose={() => setDeleting(null)}
          onRequested={() => {
            setDeleting(null);
            void pendingDelList.refresh();
            void list.refresh();
          }}
        />
      )}

      {revokingAccount && (
        <ConfirmAction
          title="Đăng xuất mọi phiên"
          message={
            <>
              Xác nhận thu hồi toàn bộ phiên đăng nhập của tài khoản <strong>{revokingAccount.fullName}</strong>, tên đăng nhập{" "}
              <code>{revokingAccount.username}</code>?
            </>
          }
          path={`/accounts/${revokingAccount.id}/revoke-sessions`}
          method="post"
          confirmLabel="Thu hồi phiên"
          danger
          optimistic
          successMessage={`Đã đăng xuất từ xa các phiên của tài khoản ${revokingAccount.username}.`}
          onClose={() => setRevokingAccount(null)}
          onDone={() => {
            const targetId = revokingAccount.id;
            setViewingSnapshot((prev) =>
              prev && prev.id === targetId ? { ...prev, activeSessionCount: 0 } : prev,
            );
            setRevokingAccount(null);
          }}
          onOptimisticSettled={() => {
            void list.refresh();
          }}
          onOptimisticError={() => {
            const prevCount = revokingAccount.activeSessionCount ?? 1;
            const targetId = revokingAccount.id;
            setViewingSnapshot((prev) =>
              prev && prev.id === targetId ? { ...prev, activeSessionCount: prevCount } : prev,
            );
            void list.refresh();
          }}
        />
      )}

      {resetting2faAccount && (
        <ConfirmAction
          title="Đặt lại mã OTP"
          message={
            <>
              Xác nhận xóa cấu hình xác thực 2 lớp hiện tại của tài khoản <strong>{resetting2faAccount.fullName}</strong>, tên đăng nhập{" "}
              <code>{resetting2faAccount.username}</code>?
            </>
          }
          path={`/accounts/${resetting2faAccount.id}/reset-2fa`}
          method="post"
          confirmLabel="Xóa 2FA"
          danger
          successMessage={`Đã đặt lại xác thực 2 lớp cho tài khoản ${resetting2faAccount.username}.`}
          onClose={() => setResetting2faAccount(null)}
          onDone={() => {
            setViewingSnapshot((prev) =>
              prev && prev.id === resetting2faAccount.id ? { ...prev, twoFactorEnabled: false } : prev,
            );
            setResetting2faAccount(null);
            void list.refresh();
          }}
        />
      )}
    </>
  );
}
