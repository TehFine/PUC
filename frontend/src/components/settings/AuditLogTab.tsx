"use client";

import { useMemo, useState } from "react";
import { useDebounced } from "@/components/admin/shared/use-debounced";
import BlockState from "@/components/admin/shared/BlockState";
import Pagination from "@/components/admin/shared/Pagination";
import { DetailArrowIcon } from "@/components/ui/DetailArrowIcon";
import { Modal, ModalDismissButton } from "@/components/ui/Modal";
import { SearchFilterBar } from "@/components/ui/SearchFilterBar";
import { useApiList } from "@/hooks/use-api";
import { daysSince } from "@/lib/portal-labels";
import type { AuditLogRecord } from "@/types/accounts";
import type { Role } from "@/types/api";
import { formatDate } from "@/utils/format";
import { ROLE_LABELS } from "./settings-data";

const PAGE_SIZE = 20;

interface AuditDayGroup {
  date: string;
  label: string;
  items: AuditLogRecord[];
}

interface AuditDetailRow {
  label: string;
  value: string;
  tabular?: boolean;
}

const EXTRA_ROLE_LABELS: Record<string, string> = {
  ...ROLE_LABELS,
  delegation_guest: "Đoàn công tác",
  field_auditor: "Đoàn thẩm định thực địa",
};

const RAW_VALUE_TRANSLATIONS: Record<string, string> = {
  password: "Mật khẩu tài khoản",
  google: "Tài khoản Google",
  active: "Đang hoạt động",
  suspended: "Tạm dừng",
  revoked: "Đã thu hồi",
  pending: "Đang chờ duyệt",
  approved: "Đã phê duyệt",
  rejected: "Đã từ chối",
  box: "Tem thùng đóng gói",
  fruit: "Tem trái sầu riêng",
  record: "Theo hồ sơ quét",
  zone: "Theo mã vùng trồng",
  coop: "Toàn Hợp tác xã",
  single_target: "Theo hồ sơ quét",
  puc_zone: "Theo mã vùng trồng",
  registered: "Đã đăng ký",
  attended: "Có mặt",
  absent: "Vắng mặt",
  cancelled: "Đã hủy",
};

function resolveActionTone(action: string): string {
  if (/thất bại|cảnh báo|khóa|xóa|từ chối|thu hồi/i.test(action)) return "#b91c1c";
  if (/duyệt|tạo mới|bật|kích hoạt|mở/i.test(action)) return "#15803d";
  if (/cập nhật|đổi|đặt lại/i.test(action)) return "#14372f";
  return "#5f6d66";
}

function normalizeAuditActionDisplay(action: string): string {
  return action
    .replace(/\s*\(F12\)/gi, "")
    .replace(/\s*\(ngoài phạm vi\)/gi, " ngoài phạm vi")
    .replace(/\s*\(chờ duyệt\)/gi, " chờ duyệt")
    .replace(/\s*\(xác minh CCCD\)/gi, " qua xác minh CCCD")
    .replace(/\s*\(2FA\)/gi, " OTP")
    .replace(/\s*\(OTP\)/gi, " OTP")
    .replace(/\s*\(mã dự phòng\)/gi, " bằng mã dự phòng")
    .trim();
}

function normalizeAuditActorDisplay(actor: string | null | undefined): string {
  if (!actor || !actor.trim()) return "Hệ thống";
  return actor.replace(/Khách\s*\(chưa xác thực\)/i, "Khách chưa xác thực").trim();
}

function translateRawToken(val: string): string {
  const trimmed = val.trim();
  if (!trimmed) return trimmed;
  if (EXTRA_ROLE_LABELS[trimmed as Role] || EXTRA_ROLE_LABELS[trimmed]) {
    return EXTRA_ROLE_LABELS[trimmed];
  }
  const lower = trimmed.toLowerCase();
  if (RAW_VALUE_TRANSLATIONS[lower]) {
    return RAW_VALUE_TRANSLATIONS[lower];
  }
  return trimmed;
}

function looksTabularValue(label: string, value: string): boolean {
  if (/mã|ip|phiên|ngày|thời|hiệu lực|số lượng|khối lượng|sản lượng|diện tích|số cây|dung lượng|seri|độ trễ/i.test(label)) {
    return true;
  }
  return /\d{2,}/.test(value);
}

function splitAuditObject(rawObject: string | null | undefined): {
  primaryObject: string;
  extraRows: AuditDetailRow[];
} {
  if (!rawObject || !rawObject.trim()) {
    return { primaryObject: "-", extraRows: [] };
  }
  const trimmed = rawObject.trim();
  const match = /^(.+?)\s*\(([^()]+)\)$/.exec(trimmed);
  if (!match) {
    return { primaryObject: trimmed, extraRows: [] };
  }
  const mainPart = match[1].trim();
  const parenPart = match[2].trim();
  if (!parenPart) {
    return { primaryObject: mainPart, extraRows: [] };
  }
  if (/^vụ\s+/i.test(parenPart)) {
    return {
      primaryObject: mainPart,
      extraRows: [{ label: "Mùa vụ", value: parenPart.replace(/^vụ\s+/i, "").trim(), tabular: true }],
    };
  }
  if (/^#\d+$/.test(parenPart)) {
    return {
      primaryObject: mainPart,
      extraRows: [{ label: "Mã bản ghi", value: parenPart, tabular: true }],
    };
  }
  return {
    primaryObject: mainPart,
    extraRows: [{ label: "Mã định danh", value: translateRawToken(parenPart), tabular: true }],
  };
}

function preprocessAuditDetail(rawDetail: string): string {
  let s = rawDetail.trim();
  s = s
    .replace(/Công khai\s*\(Người tiêu dùng\s*&\s*Nhà nhập khẩu\)/gi, "Công khai")
    .replace(/Doanh nghiệp\s*\(Cơ sở đóng gói\s*&\s*Phân phối\)/gi, "Doanh nghiệp liên kết")
    .replace(/Cơ quan quản lý\s*\(Chi cục,\s*Xã\s*&\s*Thanh tra\)/gi, "Cơ quan quản lý");

  s = s.replace(/\(\s*vai trò\s*:\s*([^()]+)\)/gi, (_m, roleRaw: string) => {
    return ` - Vai trò: ${translateRawToken(roleRaw)}`;
  });

  s = s.replace(
    /Thuộc phạm vi Hợp tác xã\s*\(([^()]+)\)/gi,
    (_m, code: string) => `Thuộc phạm vi Hợp tác xã - Mã đơn vị: ${code.trim()}`,
  );
  s = s.replace(
    /Ngoài phạm vi Hợp tác xã quản lý\s*\(([^()]+)\)/gi,
    (_m, code: string) => `Ngoài phạm vi Hợp tác xã quản lý - Mã đơn vị: ${code.trim()}`,
  );
  s = s.replace(
    /(Thuộc địa bàn được giao|Ngoài địa bàn được giao|Ngoài địa bàn xã được phân công)\s*\(([^()]+)\)/gi,
    (_m, prefix: string, area: string) => `${prefix} - Địa bàn: ${area.trim()}`,
  );
  s = s.replace(/(?:^|\s-\s)Thuộc lô\s+([A-Za-z0-9_-]+)/gi, " - Mã lô hàng: $1");

  s = s.replace(
    /\(\s*(làm|phun)\s+([0-9-]+)\s*,\s*khai báo\s+([0-9-]+)\s*,\s*chậm\s+(\d+\s*ngày)\s*\)/gi,
    (_m, verb: string, doneOn: string, declaredOn: string, delay: string) => {
      const doneLabel = verb.toLowerCase() === "phun" ? "Ngày phun" : "Ngày thực hiện";
      return ` - ${doneLabel}: ${doneOn} - Ngày khai báo: ${declaredOn} - Độ trễ khai báo: ${delay}`;
    },
  );
  s = s.replace(
    /Thực làm\s+([0-9-]+)\s*,\s*khai báo\s+([0-9-]+)\s*\(\s*chậm\s+(\d+\s*ngày)\s*\)/gi,
    "Ngày thực hiện: $1 - Ngày khai báo: $2 - Độ trễ khai báo: $3",
  );
  s = s.replace(/\(\s*bắt đầu chu kỳ\s+([0-9-]+)\s*\)/gi, " - Bắt đầu chu kỳ: $1");
  s = s.replace(/\(\s*thửa\s+([^()]+)\)/gi, " - Mã thửa: $1");
  s = s.replace(
    /(\d+)\s*tem\s*\(\s*(box|fruit)\s*\)/gi,
    (_m, qty: string, kind: string) => `Số lượng: ${qty} tem - Loại tem: ${translateRawToken(kind)}`,
  );
  s = s.replace(
    /Trần:\s*([0-9.,]+\s*kg)\s*\(\s*([0-9.,]+\s*ha)\s*,\s*([0-9.,]+\s*cây)\s*\)/gi,
    "Trần sản lượng: $1 - Diện tích: $2 - Số cây: $3",
  );
  s = s.replace(
    /Đã lưu tệp minh chứng\s*\(\s*(\d+\s*KB)\s*\)/gi,
    "Nội dung: Đã lưu tệp minh chứng - Dung lượng: $1",
  );
  s = s.replace(
    /Hiệu lực\s*(\d+)\s*h\s*\(([^()]+)\)/gi,
    "Hiệu lực: $1 giờ - Phạm vi: $2",
  );
  s = s.replace(
    /Yêu cầu\s*(#\d+)\s*\(([^()]+)\)/gi,
    "Mã yêu cầu: $1 - Người yêu cầu: $2",
  );
  s = s.replace(
    /:\s*(\d+\s*tem)\s*\(\s*([A-Za-z0-9_-]+)\s+đến\s+([A-Za-z0-9_-]+)\s*\)/gi,
    " - Số lượng: $1 - Dải seri: $2 đến $3",
  );
  s = s.replace(/\(\s*mã quét\s*:\s*([^()]+)\)/gi, " - Mã quét: $1");
  s = s.replace(/\(\s*IP\s+([^()]+)\)/gi, " - IP ghi nhận: $1");
  s = s.replace(/\s*\(F12\)/gi, "");
  s = s.replace(
    /,\s*(phạm vi|hiệu lực|cập nhật|lỗi|khối lượng|hạng|ngày)\s*:?\s+/gi,
    (_m, key: string) => {
      const cap = key.charAt(0).toUpperCase() + key.slice(1);
      return ` - ${cap}: `;
    },
  );
  return s;
}

function parseAuditDetailRows(detail: string | null | undefined, extraFromObject: AuditDetailRow[]): AuditDetailRow[] {
  const rows: AuditDetailRow[] = [...extraFromObject];
  if (!detail) {
    return rows.length > 0 ? rows : [{ label: "Chi tiết", value: "-" }];
  }
  const trimmed = detail.trim();
  if (!trimmed) {
    return rows.length > 0 ? rows : [{ label: "Chi tiết", value: "-" }];
  }
  if (/^Trường\s*:/i.test(trimmed)) {
    rows.push({ label: "Chi tiết", value: "Đã cập nhật thông tin hồ sơ" });
    return rows;
  }
  if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
    rows.push({ label: "Phạm vi lọc", value: "Theo bộ lọc phạm vi quản lý" });
    return rows;
  }
  if (/bộ lọc:\s*\{.*\}$/i.test(trimmed)) {
    rows.push({ label: "Chế độ xuất", value: "Bản kiểm toán theo phạm vi quản lý" });
    return rows;
  }
  if (/^[a-z0-9.+-]+\/[a-z0-9.+-]+\s*\(\d+\s*bytes\)$/i.test(trimmed)) {
    rows.push({ label: "Chi tiết", value: "Đã lưu tệp minh chứng" });
    return rows;
  }

  const normalized = preprocessAuditDetail(trimmed);
  const rawSegments = normalized
    .split(/\s+(?:-|–)\s+/)
    .map((part) => part.trim().replace(/\.$/, ""))
    .filter(Boolean);

  if (rawSegments.length <= 1 && !/^[^:]{2,36}:\s+.+/.test(normalized)) {
    const singleParen = /^(.+?)\s*\(([^()]+)\)$/.exec(normalized.replace(/\.$/, ""));
    if (singleParen) {
      const mainVal = translateRawToken(singleParen[1].trim());
      const subVal = translateRawToken(singleParen[2].trim());
      rows.push({ label: "Nội dung", value: mainVal, tabular: looksTabularValue("Nội dung", mainVal) });
      if (subVal && subVal.toLowerCase() !== mainVal.toLowerCase()) {
        rows.push({ label: "Thông tin bổ sung", value: subVal, tabular: looksTabularValue("Mã", subVal) });
      }
      return rows;
    }
    rows.push({
      label: "Chi tiết",
      value: translateRawToken(normalized),
      tabular: looksTabularValue("Chi tiết", normalized),
    });
    return rows;
  }

  rawSegments.forEach((seg, idx) => {
    const kv = /^([^:]{2,36}):\s*(.+)$/.exec(seg);
    if (kv) {
      const rawLabel = kv[1].trim();
      const label = rawLabel.charAt(0).toUpperCase() + rawLabel.slice(1);
      const rawVal = kv[2].trim();
      const parenInVal = /^(.+?)\s*\(([^()]+)\)$/.exec(rawVal);
      if (parenInVal) {
        const cleanMain = translateRawToken(parenInVal[1].trim());
        const cleanSub = translateRawToken(parenInVal[2].trim());
        rows.push({ label, value: cleanMain, tabular: looksTabularValue(label, cleanMain) });
        if (cleanSub && cleanSub.toLowerCase() !== cleanMain.toLowerCase()) {
          rows.push({
            label: "Thông tin bổ sung",
            value: cleanSub,
            tabular: looksTabularValue("Mã", cleanSub),
          });
        }
      } else {
        const cleanVal = translateRawToken(rawVal);
        rows.push({ label, value: cleanVal, tabular: looksTabularValue(label, cleanVal) });
      }
      return;
    }

    const openMatch = /^Mở\s+(.+)$/i.exec(seg);
    if (openMatch) {
      const cleanVal = translateRawToken(openMatch[1].trim());
      rows.push({ label: "Cấp quyền", value: cleanVal });
      return;
    }

    const parenSeg = /^(.+?)\s*\(([^()]+)\)$/.exec(seg);
    if (parenSeg) {
      const firstPart = translateRawToken(parenSeg[1].trim());
      const secondPart = translateRawToken(parenSeg[2].trim());
      rows.push({
        label: idx === 0 ? "Đối tượng liên quan" : "Nội dung",
        value: firstPart,
        tabular: looksTabularValue("Nội dung", firstPart),
      });
      if (secondPart) {
        rows.push({
          label: idx === 0 ? "Đơn vị" : "Thông tin bổ sung",
          value: secondPart,
          tabular: looksTabularValue("Mã", secondPart),
        });
      }
      return;
    }

    const fallbackLabel = idx === 0 ? "Nội dung" : idx === rawSegments.length - 1 ? "Kết quả" : `Thông tin ${idx + 1}`;
    const cleanSeg = translateRawToken(seg);
    rows.push({
      label: fallbackLabel,
      value: cleanSeg,
      tabular: looksTabularValue(fallbackLabel, cleanSeg),
    });
  });

  return rows.length > 0 ? rows : [{ label: "Chi tiết", value: "-" }];
}

function formatSafeAuditSummary(detail: string | null | undefined): string {
  if (!detail) return "-";
  const rows = parseAuditDetailRows(detail, []);
  const first = rows[0];
  if (!first || first.value === "-") return "-";
  if (first.label === "Chi tiết" || first.label === "Nội dung") return first.value;
  return `${first.label}: ${first.value}`;
}

function toLocalDayKey(isoOrRaw: string | null | undefined): string {
  if (!isoOrRaw) return "0000-00-00";
  const d = new Date(isoOrRaw);
  if (Number.isNaN(d.getTime())) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoOrRaw.trim());
    return m ? `${m[1]}-${m[2]}-${m[3]}` : "0000-00-00";
  }
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function formatAuditDayLabel(isoDate: string): string {
  if (isoDate === "0000-00-00") return "Chưa rõ ngày";
  const formatted = formatDate(isoDate);
  const diff = daysSince(isoDate);
  if (diff === 0) return `Hôm nay, ${formatted}`;
  if (diff === 1) return `Hôm qua, ${formatted}`;
  return formatted;
}

function formatTimeShort(isoOrRaw: string | null | undefined): string {
  if (!isoOrRaw) return "";
  const d = new Date(isoOrRaw);
  if (Number.isNaN(d.getTime())) return "";
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

function formatFullAuditTime(isoOrRaw: string | null | undefined): string {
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

export default function AuditLogTab() {
  const [q, setQ] = useState("");
  const [action, setAction] = useState("");
  const [page, setPage] = useState(1);
  const [viewingLog, setViewingLog] = useState<AuditLogRecord | null>(null);
  const debouncedQ = useDebounced(q);

  const list = useApiList<AuditLogRecord>("audit-log", {
    q: debouncedQ,
    action,
    page,
    pageSize: PAGE_SIZE,
  });

  const dayGroups = useMemo<AuditDayGroup[]>(() => {
    const buckets = new Map<string, AuditLogRecord[]>();
    for (const row of list.rows) {
      const key = toLocalDayKey(row.occurredAt);
      const arr = buckets.get(key);
      if (arr) arr.push(row);
      else buckets.set(key, [row]);
    }
    return Array.from(buckets.entries())
      .sort((a, b) => b[0].localeCompare(a[0]))
      .map(([date, items]) => ({
        date,
        label: formatAuditDayLabel(date),
        items,
      }));
  }, [list.rows]);

  return (
    <div className="audit-log-view">
      <SearchFilterBar
        value={q}
        onChange={(next) => {
          setQ(next);
          setPage(1);
        }}
        placeholder="Tìm người dùng, thao tác, đối tượng..."
        filterModalTitle="Lọc nhật ký thao tác"
        filters={[
          {
            id: "action",
            label: "Nhóm hành động",
            value: action,
            allLabel: "Mọi hành động",
            options: [
              { value: "Đăng nhập", label: "Đăng nhập" },
              { value: "Tạo mới", label: "Tạo mới" },
              { value: "Cập nhật", label: "Cập nhật" },
              { value: "Phê duyệt", label: "Phê duyệt" },
              { value: "Thu hồi", label: "Thu hồi" },
              { value: "Xóa", label: "Xóa" },
              { value: "Cảnh báo", label: "Cảnh báo" },
            ],
            onChange: (next) => {
              setAction(next);
              setPage(1);
            },
          },
        ]}
      />

      <BlockState
        loading={list.loading}
        error={list.error}
        empty={list.rows.length === 0}
        emptyText="Chưa có nhật ký thao tác nào phù hợp."
        variant="vault"
        onRetry={() => void list.refresh()}
      />

      {dayGroups.length > 0 && (
        <>
          <div className="admin-diary-day-groups">
            {dayGroups.map((group) => (
              <section
                key={group.date}
                className="admin-diary-day-group"
                aria-label={`Nhật ký thao tác ngày ${group.label}`}
              >
                <div className="admin-diary-day-head">
                  <span className="admin-diary-day-label">{group.label}</span>
                  <span className="admin-diary-day-count">{group.items.length} thao tác</span>
                </div>
                <ul className="admin-diary-day-card" role="list">
                  {group.items.map((log) => {
                    const timeStr = formatTimeShort(log.occurredAt);
                    const actorLabel = normalizeAuditActorDisplay(log.userName);
                    const cleanAction = normalizeAuditActionDisplay(log.action);
                    const { primaryObject } = splitAuditObject(log.object);
                    const summaryTarget =
                      primaryObject !== "-" ? primaryObject : formatSafeAuditSummary(log.detail);
                    const subText =
                      summaryTarget && summaryTarget !== "-"
                        ? `${actorLabel}, ${summaryTarget}`
                        : actorLabel;

                    return (
                      <li key={log.id}>
                        <button
                          type="button"
                          className="admin-diary-row audit-log-row"
                          onClick={() => setViewingLog(log)}
                        >
                          <span className="admin-audit-row-main">
                            <strong
                              className="audit-log-action-title"
                              style={{ color: resolveActionTone(log.action) }}
                            >
                              {cleanAction}
                            </strong>
                            <span className="admin-audit-row-sub">{subText}</span>
                          </span>
                          <span className="audit-log-row-right">
                            {timeStr && <span className="audit-log-time">{timeStr}</span>}
                            <DetailArrowIcon className="admin-diary-arrow" size={18} />
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}
          </div>
          <div className="admin-diary-pagination">
            <Pagination
              page={page}
              pageSize={PAGE_SIZE}
              total={list.total}
              unit="thao tác"
              onChange={setPage}
            />
          </div>
        </>
      )}

      {viewingLog && (() => {
        const cleanAction = normalizeAuditActionDisplay(viewingLog.action);
        const actorLabel = normalizeAuditActorDisplay(viewingLog.userName);
        const { primaryObject, extraRows } = splitAuditObject(viewingLog.object);
        const detailRows = parseAuditDetailRows(viewingLog.detail, extraRows);

        return (
          <Modal
            title="Chi tiết nhật ký thao tác"
            onClose={() => setViewingLog(null)}
            width={540}
            footer={
              <ModalDismissButton className="btn btn-primary" onFallbackClose={() => setViewingLog(null)}>
                Đóng
              </ModalDismissButton>
            }
          >
            <div className="admin-detail-list-card audit-log-detail-card">
              <div className="admin-detail-list-row">
                <span className="admin-detail-list-label">Thời gian</span>
                <div
                  className="admin-detail-list-value"
                  style={{ fontVariantNumeric: "tabular-nums" }}
                >
                  {formatFullAuditTime(viewingLog.occurredAt)}
                </div>
              </div>
              <div className="admin-detail-list-row">
                <span className="admin-detail-list-label">Người thực hiện</span>
                <div className="admin-detail-list-value" style={{ fontWeight: 600 }}>
                  {actorLabel}
                </div>
              </div>
              <div className="admin-detail-list-row">
                <span className="admin-detail-list-label">Hành động</span>
                <div
                  className="admin-detail-list-value"
                  style={{ fontWeight: 600, color: resolveActionTone(viewingLog.action) }}
                >
                  {cleanAction}
                </div>
              </div>
              <div className="admin-detail-list-row">
                <span className="admin-detail-list-label">Đối tượng</span>
                <div
                  className="admin-detail-list-value"
                  style={{ color: "#256b45", fontWeight: 600, fontVariantNumeric: "tabular-nums" }}
                >
                  {primaryObject}
                </div>
              </div>
              <div className="admin-detail-list-row">
                <span className="admin-detail-list-label">Địa chỉ IP</span>
                <div
                  className="admin-detail-list-value"
                  style={{ fontVariantNumeric: "tabular-nums" }}
                >
                  {viewingLog.ip || "-"}
                </div>
              </div>
              {detailRows.map((row, index) => (
                <div key={`${row.label}-${index}`} className="admin-detail-list-row">
                  <span className="admin-detail-list-label">{row.label}</span>
                  <div
                    className="admin-detail-list-value"
                    style={row.tabular ? { fontVariantNumeric: "tabular-nums" } : undefined}
                  >
                    {row.value}
                  </div>
                </div>
              ))}
            </div>
          </Modal>
        );
      })()}
    </div>
  );
}
