import { useState } from "react";
import { ContextualEmptyBox } from "@/components/ui/EmptyStateArt";
import { PublicIcon } from "@/components/ui/PublicIcon";
import { formatHa } from "@/utils/plot-utils";
import { SmoothLineChart } from "@/components/ui/charts/KpiCharts";
import { getZoneColor, type PlotsSummary, type ZoneRowData } from "./zone-data";

interface ZonesOverviewCardProps {
  plotCount: number;
  summary: PlotsSummary;
  zoneRows: ZoneRowData[];
  isMobile: boolean;
  onOpenZone: (code: string) => void;
  onMinimize?: () => void;
}

export default function ZonesOverviewCard({
  plotCount,
  summary,
  zoneRows,
  isMobile,
  onOpenZone,
  onMinimize,
}: ZonesOverviewCardProps) {
  const [activeIdx, setActiveIdx] = useState<number | null>(null);

  const areaByZone = zoneRows
    .slice(0, 8)
    .map((zone) => {
      const match = zone.code.match(/VT-(\d+)/i);
      const pucTail = zone.code.match(/-(\d{4,5})$/);
      const shortLabel = match
        ? `VT-${parseInt(match[1], 10).toString().padStart(2, "0")}`
        : pucTail
          ? pucTail[1]
          : zone.code.replace(/^[A-Z]{2,4}-/, "");
      return {
        label: zone.code,
        shortLabel,
        value: Math.round(zone.area * 100) / 100,
      };
    });
  const formatArea = (v: number) => v.toLocaleString("vi-VN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  return (
    <aside className="card zones-sidebar">
      {!isMobile && (
        <div className="zones-sidebar-head">
          <div className="zones-sidebar-title">Tổng quan</div>
          {onMinimize && (
            <button
              type="button"
              className="zones-sidebar-minimize-btn"
              onClick={onMinimize}
              aria-label="Thu nhỏ bảng tổng quan"
              title="Thu nhỏ bảng tổng quan"
            >
              <PublicIcon src="/minimize.png" size={16} />
            </button>
          )}
        </div>
      )}

      <div className="zone-stats embedded">
        <div className="zs-item">
          <div className="zs-val">{plotCount}</div>
          <div className="zs-label">Số thửa</div>
        </div>
        <div className="zs-item">
          <div className="zs-val">{formatHa(summary.totalArea)}</div>
          <div className="zs-label">Diện tích</div>
        </div>
        <div className="zs-item">
          <div className="zs-val">{summary.zones}</div>
          <div className="zs-label">Mã vùng</div>
        </div>
      </div>

      {areaByZone.length > 1 && (
        <div className="zones-chart">
          <div className="zones-chart-title">Diện tích theo vùng</div>
          <SmoothLineChart
            data={areaByZone}
            tone="lime"
            unit=" ha"
            height={142}
            highlight="max"
            formatValue={formatArea}
            ariaLabel="Diện tích theo vùng"
            activeIndex={activeIdx}
            onActiveChange={setActiveIdx}
          />
        </div>
      )}

      <div className="zones-sidebar-head zones-sidebar-head-sub">
        <span className="zones-sidebar-title">Mã vùng trồng</span>
        <span className="zones-sidebar-count">{zoneRows.length}</span>
      </div>

      <div className="zones-zone-list">
        {zoneRows.length === 0 && (
          <div className="zones-zone-list-empty">
            <ContextualEmptyBox variant="mapCompass" compact>
              Chưa có vùng trồng
            </ContextualEmptyBox>
          </div>
        )}
        {zoneRows.map((zone, idx) => {
          const zc = getZoneColor(zone.code);
          return (
            <div
              key={zone.code}
              className="zg-item"
              onPointerEnter={() => setActiveIdx(idx)}
              onPointerLeave={() => setActiveIdx(null)}
              onClick={isMobile ? () => onOpenZone(zone.code) : () => setActiveIdx(idx)}
              role={isMobile ? "button" : undefined}
              tabIndex={isMobile ? 0 : undefined}
              onKeyDown={
                isMobile
                  ? (event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      onOpenZone(zone.code);
                    }
                  }
                  : undefined
              }
            >
              <span
                className="badge"
                style={{
                  fontFamily: "var(--font-num-stack)",
                  fontVariantNumeric: "tabular-nums",
                  letterSpacing: "0.01em",
                  fontSize: 12,
                  fontWeight: 700,
                  color: zc.text,
                }}
              >
                {zone.code}
              </span>
              <span className="zg-meta">
                {zone.village} - {zone.count} thửa - {formatHa(zone.area)}
              </span>
              <span className={`badge ${zone.cls}`}>
                {zone.status}
              </span>
            </div>
          );
        })}
      </div>
    </aside>
  );
}
