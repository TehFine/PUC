"use client";

import { useState } from "react";
import Pagination from "@/components/admin/shared/Pagination";
import { useDebounced } from "@/components/admin/shared/use-debounced";
import { Modal } from "@/components/ui/Modal";
import { SearchFilterBar } from "@/components/ui/SearchFilterBar";
import { toast } from "@/components/ui/Toast";
import { refreshMountedApiQueries, useApi, useInquirySearch, useMutation } from "@/hooks/use-api";
import { api, ApiError } from "@/lib/api-client";
import { isRealtimeStreamConnected } from "@/lib/realtime-notifications";
import { usePersistedState } from "@/lib/back-navigation";
import { formatDateTime } from "@/utils/format";
import styles from "./InquiriesTab.module.css";

const statusLabels = {
  pending: "Chờ xử lý",
  contacted: "Đã liên hệ",
  completed: "Hoàn thành",
};
const options = Object.entries(statusLabels).map(([value, label]) => ({ value, label }));
type Status = keyof typeof statusLabels;

interface Inquiry {
  id: number;
  organization: string | null;
  senderEmail: string;
  createdAt: string;
  status: Status;
}
interface Row extends Inquiry {
  preview: string;
  assignee: string | null;
}
interface Draft {
  version: number;
  status: Status;
  resultNote: string;
  assigneeId: number | null;
}
interface Detail extends Inquiry, Draft {
  message: string;
  updatedBy: string | null;
  updatedAt: string | null;
  assignees: { id: number; fullName: string }[];
}

function InquiryDrawer({ id, onClose }: { id: number; onClose: () => void }) {
  const path = `/partner-inquiries/${id}`;
  const { data, error, refresh } = useApi<Detail>(path);
  const [draft, setDraft] = useState<Draft | null>(null);
  const save = useMutation(async (changes: Draft) => {
    try {
      return await api.patch<{ ok: true }>(path, changes);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) await refresh();
      throw err;
    }
  });

  if (!data) {
    return (
      <Modal title="Liên hệ hợp tác" onClose={onClose}>
        {error ? (
          <div role="alert">{error} <button className="btn" onClick={() => void refresh()}>Thử lại</button></div>
        ) : <p role="status">Đang tải liên hệ...</p>}
      </Modal>
    );
  }

  const current = draft ?? data;
  const stale = current.version !== data.version;
  const changed = current.status !== data.status || current.assigneeId !== data.assigneeId ||
    current.resultNote.trim() !== data.resultNote;
  const missingOwner = current.assigneeId !== null && !data.assignees.some((u) => u.id === current.assigneeId);
  function edit(changes: Partial<Draft>) {
    const { version, status, resultNote, assigneeId } = current;
    setDraft({ version, status, resultNote, assigneeId, ...changes });
    save.setError(null);
  }
  async function submit() {
    if (!draft || stale || !changed || missingOwner) return;
    const result = await save.run(draft);
    if (result?.ok) {
      if (!isRealtimeStreamConnected()) refreshMountedApiQueries("/partner-inquiries");
      toast.success("Đã cập nhật liên hệ");
      onClose();
    }
  }

  const recipient = encodeURIComponent(data.senderEmail).replace(/%40/gi, "@");
  return (
    <Modal
      title="Liên hệ hợp tác"
      onClose={onClose}
      width={560}
      footer={
        <button
          type="button" className="btn btn-primary"
          disabled={!changed || stale || missingOwner || save.pending || save.cooldownSeconds > 0}
          onClick={() => void submit()}
        >
          {save.pending ? "Đang lưu..." : "Lưu thay đổi"}
        </button>
      }
    >
      <div className={styles.detail}>
        <div>
          <strong>{data.organization || "Chưa cung cấp tên đơn vị"}</strong>
          <div>{data.senderEmail}</div>
          <time dateTime={data.createdAt}>{formatDateTime(data.createdAt)}</time>
        </div>
        <div className={styles.message}>{data.message}</div>
        <div className={styles.reply}>
          <a className="btn btn-primary" href={`mailto:${recipient}?subject=${encodeURIComponent("Phản hồi đề xuất hợp tác với HTX Cư Né")}`}>
            Phản hồi qua email
          </a>
          <small>Mở ứng dụng email. Sau khi gửi thư, chọn Đã liên hệ và lưu.</small>
        </div>
        <form autoComplete="off" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
          <label>
            Người phụ trách
            <select
              disabled={save.pending}
              value={current.assigneeId ?? ""}
              onChange={(e) => edit({ assigneeId: Number(e.target.value) || null })}
            >
              <option value="">Chưa phân công</option>
              {missingOwner && <option value={current.assigneeId!} disabled>Vui lòng chọn lại</option>}
              {data.assignees.map((user) => <option key={user.id} value={user.id}>{user.fullName}</option>)}
            </select>
          </label>
          <label>
            Trạng thái
            <select value={current.status} disabled={save.pending} onChange={(e) => edit({ status: e.target.value as Status })}>
              {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </label>
          <label className={styles.notes}>
            Ghi chú nội bộ
            <textarea
              rows={4} value={current.resultNote} maxLength={2000}
              disabled={save.pending} onChange={(e) => edit({ resultNote: e.target.value })}
              placeholder="Kết quả làm việc và việc cần theo dõi"
            />
          </label>
        </form>
        {data.updatedAt && (
          <small>Cập nhật {formatDateTime(data.updatedAt)}{data.updatedBy && ` bởi ${data.updatedBy}`}</small>
        )}
        {stale ? (
          <div className={styles.conflict} role="alert">
            <strong>Liên hệ vừa được cập nhật ở phiên khác</strong>
            <div>{statusLabels[data.status]}, {data.assignees.find((u) => u.id === data.assigneeId)?.fullName ?? "Chưa phân công"}</div>
            <div className={styles.message}>{data.resultNote || "Chưa có ghi chú"}</div>
            <button type="button" className="btn" onClick={() => { setDraft(null); save.setError(null); }}>
              Bỏ bản nháp và dùng bản mới
            </button>
          </div>
        ) : save.error && <div role="alert">{save.error}</div>}
      </div>
    </Modal>
  );
}

const PAGE_SIZE = 25;

export default function InquiriesTab({ pending, selectedId, onSelect }: {
  pending?: number;
  selectedId: number | null;
  onSelect: (id: number | null) => void;
}) {
  const [search, setSearch] = useState("");
  const [status, setStatus] = usePersistedState("admin:inquiries:status", "");
  const pendingOnly = status === "pending" && !search;
  const q = useDebounced(search.trim());
  const [page, setPage] = usePersistedState("admin:inquiries:page", 1);
  const [filters, setFilters] = useState({ q, status });
  if (filters.q !== q || filters.status !== status) {
    setFilters({ q, status });
    setPage(1);
  }
  const { data, error, refresh } = useInquirySearch<Row>({ page, pageSize: PAGE_SIZE, q, status });
  if (data && page > 1 && !data.data.length) {
    const lastPage = Math.max(1, Math.ceil(data.total / PAGE_SIZE));
    if (page > lastPage) setPage(lastPage);
  }

  return (
    <>
      <SearchFilterBar
        value={search} onChange={(s) => setSearch(s.slice(0, 160))}
        placeholder="Tìm email, đơn vị, nội dung" filterModalTitle="Lọc liên hệ"
        filters={[{ id: "status", label: "Trạng thái", value: status, allLabel: "Mọi trạng thái", options, onChange: setStatus }]}
      />
      <section className={`table-wrap ${styles.list}`} aria-label="Liên hệ hợp tác">
        <div className={styles.summary}>
          <span>{data && `${data.total} liên hệ${q || status ? " phù hợp" : ""}`}</span>
          {pending !== undefined && (
            <button
              type="button"
              className={`btn btn-filter-toggle${pendingOnly ? " is-active" : ""}`}
              aria-pressed={pendingOnly}
              onClick={() => { setSearch(""); setStatus(pendingOnly ? "" : "pending"); }}
            >
              {pending} chờ xử lý
            </button>
          )}
        </div>
        {error ? (
          <div className={styles.empty} role="alert">{error} <button className="btn" onClick={() => void refresh()}>Thử lại</button></div>
        ) : !data ? <p className={styles.empty} role="status">Đang tải liên hệ...</p>
          : !data.total ? <p className={styles.empty}>{q || status ? "Không tìm thấy liên hệ phù hợp" : "Chưa có liên hệ"}</p>
          : data.data.map((row) => (
            <button key={row.id} type="button" className={styles.row} onClick={() => onSelect(row.id)}>
              <span className={styles.sender}>
                <strong>{row.organization || row.senderEmail}</strong>
                {row.organization && <span>{row.senderEmail}</span>}
              </span>
              <span className={styles.preview}>{row.preview}</span>
              <span className={styles.assignment}>
                <strong>{statusLabels[row.status]}</strong>
                <span>{row.assignee || "Chưa phân công"}</span>
              </span>
              <time dateTime={row.createdAt}>{formatDateTime(row.createdAt)}</time>
            </button>
          ))}
      </section>
      {data && data.total > PAGE_SIZE && (
        <Pagination page={page} pageSize={PAGE_SIZE} total={data.total} onChange={setPage} unit="liên hệ" />
      )}
      {selectedId && <InquiryDrawer key={selectedId} id={selectedId} onClose={() => onSelect(null)} />}
    </>
  );
}
