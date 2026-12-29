"use client";

import { useApi } from "@/hooks/use-api";
import type { Role } from "@/types/api";
import { isHiddenManagementRole, ROLES } from "./settings-data";

export default function RolesTab() {
  const accounts = useApi<Partial<Record<Role, number>>>("/accounts/role-counts");
  const countByRole = accounts.data ?? {};

  return (
    <div className="roles-grid">
      {ROLES.map((roleItem) => {
        const count = countByRole[roleItem.role] ?? 0;
        return (
          <div key={roleItem.role} className="role-card">
            <div className="role-card-header">
              <div>
                <div className="role-card-name">{roleItem.name}</div>
                <div className="role-card-count">
                  {isHiddenManagementRole(roleItem.role)
                    ? "Nhóm điều hành HTX"
                    : accounts.error ? "Không tải được số tài khoản"
                      : accounts.loading ? "Đang tính…" : `${count} tài khoản`}
                </div>
              </div>
            </div>
            {roleItem.perms.map((p, j) => (
              <div key={j} className="role-perm">
                <span style={{ minWidth: 0, color: p.ok ? "var(--text-primary)" : "var(--text-muted)" }}>{p.label}</span>
                <span
                  style={{
                    marginLeft: "auto",
                    flexShrink: 0,
                    whiteSpace: "nowrap",
                    textAlign: "right",
                    fontSize: 10.5,
                    fontWeight: 500,
                    color: p.ok ? "var(--green-700)" : "var(--text-muted)",
                  }}
                >
                  {p.ok ? "Có" : "Không"}
                </span>
              </div>
            ))}
          </div>
        );
      })}
    </div>
  );
}
