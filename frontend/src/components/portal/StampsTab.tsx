"use client";

import { usePortal } from "@/hooks/use-portal";
import { usePersistedRecordSelection } from "@/lib/back-navigation";
import { formatDate } from "@/utils/format";
import type {
  PortalHarvest,
  PortalHarvestNotice,
  PortalList,
  PortalOverview,
  PortalPlot,
  PortalPlots,
} from "@/types/portal";
import { HarvestAssetTagCard, HarvestLotQrModal } from "./harvest/HarvestLotTicket";
import { EmptyState, SectionDivider, StateBlock } from "./ui";

interface Props {
  overview?: PortalOverview | null;
  plots?: PortalPlot[];
}

function formatNoticeDateVn(value: string | null | undefined): string {
  if (!value) return "";
  const trimmed = value.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return formatDate(trimmed);
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return formatDate(trimmed);
  try {
    const vnIso = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Ho_Chi_Minh",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(parsed);
    return formatDate(vnIso);
  } catch {
    return formatDate(trimmed);
  }
}

export default function StampsTab({ overview, plots = [] }: Props) {
  const plotsData = usePortal<PortalPlots>("plots");
  const harvest = usePortal<PortalList<PortalHarvest>>("harvest");
  const noticesQuery = usePortal<PortalList<PortalHarvestNotice>>("harvest-notices");

  const effectivePlots = plots.length > 0 ? plots : (plotsData.data?.data ?? []);
  const householdZoneCode =
    overview?.household?.zoneCode?.trim() ||
    Array.from(
      new Set(
        effectivePlots
          .map((p) => p.zoneCode?.trim())
          .filter((z): z is string => Boolean(z)),
      ),
    ).join(", ") ||
    null;

  const resolveLotZoneCode = (lot: PortalHarvest): string | null => {
    if (lot.plotCode) {
      const lotCodes = new Set(
        lot.plotCode
          .split(",")
          .map((c) => c.trim().toUpperCase())
          .filter(Boolean),
      );
      const matchedZones = Array.from(
        new Set(
          effectivePlots
            .filter((p) => lotCodes.has(p.code.trim().toUpperCase()))
            .map((p) => p.zoneCode?.trim())
            .filter((z): z is string => Boolean(z)),
        ),
      );
      if (matchedZones.length > 0) {
        return matchedZones.join(", ");
      }
    }
    return householdZoneCode;
  };

  const notices = noticesQuery.data?.data ?? [];
  const [selectedLotForQr, setSelectedLotForQr] = usePersistedRecordSelection(
    "portal:stamps:lot-qr",
    harvest.data?.data,
    (lot) => lot.id,
    harvest.loading && !harvest.data,
  );

  return (
    <div className="portal-tab-content">
      {/* ─── THÔNG BÁO LỊCH THU HOẠCH DỰ KIẾN TỪ HTX (NẾU CÓ) ─── */}
      {notices.length > 0 && (
        <>
          <section className="pt-harvest-notices-section" aria-labelledby="harvest-notices-heading">
            <div className="pt-schedule-header pt-harvest-lots-header">
              <h2 id="harvest-notices-heading" className="pt-schedule-title">
                Lịch thu hoạch HTX
              </h2>
              <span className="pt-harvest-lots-count">{notices.length} thông báo</span>
            </div>
            <div className="pt-harvest-notice-list">
              {notices.map((item) => (
                <article key={item.id} className="pt-harvest-notice-card">
                  <div className="pt-harvest-notice-body">
                    <div className="pt-harvest-notice-top">
                      <h3 className="pt-harvest-notice-title">{item.title}</h3>
                      <span className="pt-harvest-notice-date">
                        {formatNoticeDateVn(item.createdAt)}
                      </span>
                    </div>
                    {item.body && <p className="pt-harvest-notice-desc">{item.body}</p>}
                  </div>
                </article>
              ))}
            </div>
          </section>

          <SectionDivider />
        </>
      )}

      {/* ─── LÔ HÀNG ĐÃ XUẤT KHO & TEM QR ─── */}
      <section className="pt-harvest-lots-section" aria-labelledby="harvest-lots-heading">
        <div className="pt-schedule-header pt-harvest-lots-header">
          <h2 id="harvest-lots-heading" className="pt-schedule-title">
            Lô hàng xuất kho
          </h2>
          {harvest.data && harvest.data.data.length > 0 && (
            <span className="pt-harvest-lots-count">{harvest.data.data.length} lô</span>
          )}
        </div>

        <div className="pt-harvest-lots-view">
          <StateBlock loading={harvest.loading} error={harvest.error} />
          {harvest.data && harvest.data.data.length === 0 && (
            <EmptyState icon="harvest" variant="box">
              Chưa có lô hàng
            </EmptyState>
          )}
          {harvest.data && harvest.data.data.length > 0 && (
            <div className="pt-asset-card-grid">
              {harvest.data.data.map((lot) => (
                <HarvestAssetTagCard
                  key={lot.lotId ?? lot.id}
                  lot={lot}
                  pucCode={resolveLotZoneCode(lot)}
                  onOpenModal={() => setSelectedLotForQr(lot)}
                />
              ))}
            </div>
          )}
        </div>
      </section>

      {/* ─── MODAL TICKET VOUCHER CHI TIẾT TEM ĐIỆN TỬ ─── */}
      {selectedLotForQr && (
        <HarvestLotQrModal
          lot={selectedLotForQr}
          pucCode={resolveLotZoneCode(selectedLotForQr)}
          onClose={() => setSelectedLotForQr(null)}
        />
      )}

      <style jsx>{`
        .portal-tab-content {
          width: 100%;
          max-width: 100%;
          box-sizing: border-box;
          overflow-x: hidden;
        }
        .pt-harvest-notices-section {
          margin-bottom: 24px;
        }
        @media (max-width: 640px) {
          .pt-harvest-notices-section {
            margin-bottom: 20px;
          }
        }
        .pt-harvest-notice-list {
          display: flex;
          flex-direction: column;
          gap: 12px;
        }
        .pt-harvest-notice-card {
          display: flex;
          align-items: flex-start;
          gap: 12px;
          padding: 14px 16px;
          border-radius: var(--r-lg);
          border: none;
          outline: none;
          background: var(--bg-card, #f8f8f8);
          box-shadow: var(--shadow-card);
        }
        .pt-harvest-notice-body {
          flex: 1;
          min-width: 0;
        }
        .pt-harvest-notice-top {
          display: flex;
          align-items: baseline;
          justify-content: space-between;
          gap: 10px;
          flex-wrap: wrap;
        }
        .pt-harvest-notice-title {
          margin: 0;
          font-size: 15px;
          font-weight: 600;
          color: #121212;
          line-height: 1.35;
        }
        .pt-harvest-notice-date {
          font-size: 12px;
          font-weight: 500;
          color: #5f6d66;
          white-space: nowrap;
          font-variant-numeric: tabular-nums;
        }
        .pt-harvest-notice-desc {
          margin: 5px 0 0;
          font-size: 13.5px;
          line-height: 1.5;
          color: #5f6d66;
        }
        .pt-harvest-rules-section {
          max-width: 720px;
          margin-bottom: 22px;
          padding: 0 0 4px;
        }
        .portal-tab-content > :global(.pt-section-divider) {
          margin: 0 auto 22px;
        }
        .pt-harvest-rules-section .pt-schedule-header,
        .pt-harvest-lots-header {
          padding: 0 0 12px;
        }
        .pt-harvest-rules-section .pt-schedule-title,
        .pt-harvest-lots-header .pt-schedule-title {
          font-size: 1.35rem;
          font-weight: 750;
          line-height: 1.25;
          color: var(--ink);
          margin: 0;
          letter-spacing: -0.02em;
        }
        @media (max-width: 640px) {
          .pt-harvest-rules-section .pt-schedule-title,
          .pt-harvest-lots-header .pt-schedule-title {
            font-size: 1.25rem;
          }
        }
        .pt-harvest-lots-count {
          display: inline-flex;
          align-items: center;
          padding: 3px 8px;
          border-radius: 4px;
          border: none;
          background: var(--bg-card, #f8f8f8);
          color: var(--text-secondary);
          font-size: 12px;
          font-weight: 600;
          line-height: 1.2;
          font-variant-numeric: tabular-nums;
        }
        .pt-harvest-lots-section {
          width: 100%;
        }
      `}</style>
    </div>
  );
}
