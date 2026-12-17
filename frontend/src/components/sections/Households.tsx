"use client";

import dynamic from "next/dynamic";
import { useMemo, useState, useSyncExternalStore } from "react";
import { useAuth } from "@/components/auth/AuthProvider";
import { useApiList } from "@/hooks/use-api";
import BlockState from "@/components/admin/shared/BlockState";
import { requestSystemTab } from "@/components/admin/shared/counts-events";
import HouseholdAvatar from "@/components/admin/shared/HouseholdAvatar";
import Pagination from "@/components/admin/shared/Pagination";
import DeletionRequestModal from "@/components/settings/DeletionRequestModal";
import { HOUSEHOLD_STATUS, optionsOf } from "@/components/admin/shared/labels";
import { useVillageOptions } from "@/components/admin/shared/options";
import { useDebounced } from "@/components/admin/shared/use-debounced";
import { DetailArrowIcon } from "@/components/ui/DetailArrowIcon";
import { Bell, UploadIcon } from "@/components/ui/PublicIcon";
import { SearchFilterBar } from "@/components/ui/SearchFilterBar";
import { ALL_ZONES_THEME, getZoneColor, KNOWN_ZONES } from "@/components/zones/zone-data";
import {
  usePersistedEditableSelection,
  usePersistedRecordSelection,
  usePersistedState,
} from "@/lib/back-navigation";
import { lazyChunk } from "@/lib/lazy-chunk";
import type { DeletionRequestRecord } from "@/types/accounts";
import type { HouseholdRecord } from "@/types/households";

const BroadcastNoticeModal = dynamic(
  () => lazyChunk(() => import("@/components/admin/households/BroadcastNoticeModal")),
  { ssr: false },
);
const HouseholdAccountModal = dynamic(() => lazyChunk(() => import("@/components/admin/households/HouseholdAccountModal")), { ssr: false });
const HouseholdDetailModal = dynamic(() => lazyChunk(() => import("@/components/admin/households/HouseholdDetailModal")), { ssr: false });
const HouseholdFormModal = dynamic(() => lazyChunk(() => import("@/components/admin/households/HouseholdFormModal")), { ssr: false });
const HouseholdImportModal = dynamic(() => lazyChunk(() => import("@/components/admin/households/HouseholdImportModal")), { ssr: false });

const PAGE_SIZE = 25;
const STATUS_OPTIONS = optionsOf(HOUSEHOLD_STATUS);
const DESKTOP_ZONE_LEGEND_QUERY = "(min-width: 901px)";

function subscribeDesktopZoneLegend(onStoreChange: () => void): () => void {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return () => {};
  }
  const mql = window.matchMedia(DESKTOP_ZONE_LEGEND_QUERY);
  mql.addEventListener("change", onStoreChange);
  return () => mql.removeEventListener("change", onStoreChange);
}

function getDesktopZoneLegendSnapshot(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return true;
  }
  return window.matchMedia(DESKTOP_ZONE_LEGEND_QUERY).matches;
}

function getDesktopZoneLegendServerSnapshot(): boolean {
  return true;
}

function formatAreaLabel(villageName?: string | null, villageId?: number | null): string {
  const raw = (villageName || (villageId != null ? `Thôn #${villageId}` : "Chưa rõ địa bàn")).trim();
  return raw.replace(/\s*[—–]\s*/g, ", ");
}

export default function Households() {
  const { can } = useAuth();
  const canCreate = can("households", "create");
  const canUpdate = can("households", "update");
  const canDelete = can("households", "delete");
  const canReadDeletionRequests = can("deletion-requests", "read");
  const canBroadcastNotice = can("system-alerts", "create");

  const [search, setSearch] = useState("");
  const [zoneFilter, setZoneFilter] = usePersistedState("admin:households:zone", "");
  const isLaptopOrLarger = useSyncExternalStore(
    subscribeDesktopZoneLegend,
    getDesktopZoneLegendSnapshot,
    getDesktopZoneLegendServerSnapshot,
  );
  const effectiveZoneFilter = isLaptopOrLarger ? zoneFilter : "";
  const debouncedSearch = useDebounced(search);
  const [villageId, setVillageId] = usePersistedState("admin:households:village", "");
  const [status, setStatus] = usePersistedState("admin:households:status", "");
  const [page, setPage] = usePersistedState("admin:households:page", 1);

  const { villages, options: villageOptions } = useVillageOptions();
  const list = useApiList<HouseholdRecord>("households", {
    q: debouncedSearch.trim() || undefined,
    zone: effectiveZoneFilter || undefined,
    villageId: villageId || undefined,
    status: status || undefined,
    page,
    pageSize: PAGE_SIZE,
  });

  const [viewing, setViewing] = usePersistedRecordSelection(
    "admin:households:view",
    list.rows,
    (r) => r.id,
    list.loading,
  );
  const [editing, setEditing] = usePersistedEditableSelection(
    "admin:households:edit",
    list.rows,
    (r) => r.id,
    list.loading,
  );
  const [issuingAccount, setIssuingAccount] = usePersistedRecordSelection(
    "admin:households:account",
    list.rows,
    (r) => r.id,
    list.loading,
  );
  const [deleting, setDeleting] = useState<HouseholdRecord | null>(null);
  const [importing, setImporting] = usePersistedState("admin:households:import", false);
  const [broadcasting, setBroadcasting] = useState(false);

  const pendingDelList = useApiList<DeletionRequestRecord>(
    canReadDeletionRequests ? "deletion-requests" : null,
    {
      status: "pending",
      targetType: "household",
      pageSize: 200,
    },
  );

  const pendingReqByHhId = useMemo(() => {
    const map = new Map<number, DeletionRequestRecord>();
    for (const r of pendingDelList.rows) {
      map.set(Number(r.targetId), r);
    }
    return map;
  }, [pendingDelList.rows]);

  return (
    <>
      {(canCreate || canBroadcastNotice) && (
        <div className="page-header">
          <div className="header-actions">
            {canBroadcastNotice && (
              <button type="button" className="btn btn-outline" onClick={() => setBroadcasting(true)}>
                <Bell size={15} aria-hidden="true" />
                <span>Thông báo toàn hộ</span>
              </button>
            )}
            {canCreate && (
              <>
                <button type="button" className="btn btn-outline" onClick={() => setImporting(true)}>
                  <UploadIcon size={15} aria-hidden="true" />
                  <span>Nhập danh sách</span>
                </button>
                <button type="button" className="btn btn-primary" onClick={() => setEditing("new")}>
                  Thêm hộ mới
                </button>
              </>
            )}
          </div>
        </div>
      )}

      <SearchFilterBar
        value={search}
        onChange={(next) => {
          setSearch(next);
          setPage(1);
        }}
        placeholder="Tìm tên, CCCD, mã vùng…"
        filterModalTitle="Lọc nông hộ"
        filters={[
          {
            id: "village",
            label: "Địa bàn",
            value: villageId,
            allLabel: "Tất cả địa bàn",
            options: villageOptions.map((v) => ({
              value: v.value,
              label: v.label.replace(/\s*[—–]\s*/g, ", "),
            })),
            onChange: (next) => {
              setVillageId(next);
              setPage(1);
            },
          },
          {
            id: "status",
            label: "Trạng thái",
            value: status,
            allLabel: "Mọi trạng thái",
            options: STATUS_OPTIONS,
            onChange: (next) => {
              setStatus(next);
              setPage(1);
            },
          },
        ]}
      />

      {isLaptopOrLarger && (
        <div className="zone-legend-card">
          <div className="zone-legend-title">Lọc theo mã vùng</div>
          <div className="zone-legend-grid">
            <button
              type="button"
              className={`zone-legend-item ${zoneFilter === "" ? "is-active" : ""}`}
              aria-pressed={zoneFilter === ""}
              onClick={() => {
                setZoneFilter("");
                setPage(1);
              }}
              style={{
                backgroundColor: ALL_ZONES_THEME.solid,
                backgroundImage: ALL_ZONES_THEME.gradient,
                color: ALL_ZONES_THEME.onGradient,
              }}
            >
              <span className="zone-legend-code">Tất cả vùng</span>
              <span className="zone-legend-sub">Toàn bộ nông hộ</span>
            </button>
            {KNOWN_ZONES.map((z) => {
              const zc = getZoneColor(z.code);
              const active = zoneFilter === z.code;
              const cleanZoneLabel = z.label.replace(/\s*[—–]\s*/g, ", ");
              return (
                <button
                  key={z.code}
                  type="button"
                  className={`zone-legend-item ${active ? "is-active" : ""}`}
                  aria-pressed={active}
                  onClick={() => {
                    setZoneFilter(active ? "" : z.code);
                    setPage(1);
                  }}
                  title={`Lọc hộ vùng ${z.code}, ${cleanZoneLabel}`}
                  style={{
                    backgroundColor: zc.solid,
                    backgroundImage: zc.gradient,
                    color: zc.onGradient,
                  }}
                >
                  <span className="zone-legend-code">{z.code}</span>
                  <span className="zone-legend-sub">{cleanZoneLabel}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      <BlockState
        loading={list.loading}
        error={list.error}
        empty={list.rows.length === 0}
        emptyText="Không có hộ phù hợp"
        variant="folder"
        onRetry={() => void list.refresh()}
      />

      {list.rows.length > 0 && (
        <>
          <ul className="admin-hh-list" role="list" aria-label="Danh sách hộ nông dân">
            {list.rows.map((h) => {
              const zc = getZoneColor(h.code);
              const areaLabel = formatAreaLabel(h.villageName, h.villageId);
              const areaParts = areaLabel
                .split(",")
                .map((part) => part.trim())
                .filter(Boolean);
              const primaryArea = areaParts[0] || areaLabel;
              const subArea = areaParts.length > 1 ? areaParts.slice(1).join(", ") : "";
              const pendingDel = pendingReqByHhId.get(Number(h.id));
              return (
                <li key={h.id}>
                  <button
                    type="button"
                    className="admin-diary-row admin-hh-row"
                    onClick={() => setViewing(h)}
                  >
                    <span className="admin-hh-identity">
                      <HouseholdAvatar
                        name={h.name}
                        avatarUrl={h.avatarUrl}
                        bg={zc.gradient}
                        fg={zc.onGradient}
                      />
                      <span className="admin-audit-row-main">
                        <strong className="admin-diary-hh">{h.name}</strong>
                        <span className="admin-hh-subarea">
                          <span className="admin-hh-subarea-primary" style={{ color: zc.text }}>
                            {primaryArea}
                          </span>
                          {subArea ? `, ${subArea}` : ""}
                        </span>
                      </span>
                    </span>
                    <span className="admin-diary-right">
                      {pendingDel ? (
                        <span className="admin-hh-pending-del">Chờ duyệt xóa</span>
                      ) : null}
                      <DetailArrowIcon className="admin-diary-arrow" size={20} />
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          <div className="admin-hh-pagination">
            <Pagination page={page} pageSize={PAGE_SIZE} total={list.total} unit="hộ" onChange={setPage} />
          </div>
        </>
      )}

      {viewing && (
        <HouseholdDetailModal
          household={viewing}
          onClose={() => setViewing(null)}
          onEdit={
            canUpdate
              ? () => {
                  setEditing(viewing);
                }
              : undefined
          }
          onIssueAccount={
            canUpdate
              ? () => {
                  setIssuingAccount(viewing);
                }
              : undefined
          }
          onDelete={
            canDelete
              ? () => {
                  setDeleting(viewing);
                }
              : undefined
          }
          hasPendingDeletion={pendingReqByHhId.has(Number(viewing.id))}
          onViewPendingDeletion={
            canReadDeletionRequests && pendingReqByHhId.has(Number(viewing.id))
              ? () => {
                  const req = pendingReqByHhId.get(Number(viewing.id));
                  setViewing(null);
                  requestSystemTab("deletions", req?.id ?? null);
                }
              : undefined
          }
        />
      )}

      {editing && (
        <HouseholdFormModal
          initial={editing === "new" ? null : editing}
          villageOptions={villageOptions}
          onClose={() => setEditing(null)}
          onSaved={() => void list.refresh()}
        />
      )}

      {issuingAccount && (
        <HouseholdAccountModal
          household={issuingAccount}
          onClose={() => setIssuingAccount(null)}
          onIssued={() => void list.refresh()}
        />
      )}

      {deleting && (
        <DeletionRequestModal
          targetType="household"
          targetId={deleting.id}
          targetName={deleting.name}
          targetCode={deleting.code}
          onClose={() => setDeleting(null)}
          onRequested={() => {
            setDeleting(null);
            void pendingDelList.refresh();
            void list.refresh();
          }}
        />
      )}

      {importing && (
        <HouseholdImportModal
          villages={villages}
          onClose={() => setImporting(false)}
          onImported={() => void list.refresh()}
        />
      )}

      {broadcasting && (
        <BroadcastNoticeModal onClose={() => setBroadcasting(false)} />
      )}
    </>
  );
}
