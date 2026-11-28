import { ContextualEmptyBox } from "@/components/ui/EmptyStateArt";
import { usePersistedState } from "@/lib/back-navigation";
import { formatHa } from "@/utils/plot-utils";
import type { PlotFeature } from "@/types/geo";
import PlotRow from "./PlotRow";
import { getZoneColor, type ZoneRowData } from "./zone-data";

interface ZoneDetailCardProps {
  zone: ZoneRowData | null;
  plots: PlotFeature[];
  onSelectPlot?: (code: string) => void;
}

export default function ZoneDetailCard({ zone, plots, onSelectPlot }: ZoneDetailCardProps) {
  const zc = zone ? getZoneColor(zone.code) : null;
  const [selectedCode] = usePersistedState<string | null>(
    "admin:map:selected-plot",
    null,
    (v): v is string | null => v === null || typeof v === "string",
  );
  return (
    <aside className="card zones-sheet-card zones-sheet-zone">
      {zone && zc && (
        <>
          <div className="zones-sidebar-head">
            <div>
              <div className="zones-sidebar-kicker">Mã vùng</div>
              <div className="zones-sidebar-title" style={{ color: zc.text }}>
                {zone.code}
              </div>
            </div>
            <span className={`badge ${zone.cls}`}>{zone.status}</span>
          </div>

          <div className="zone-stats embedded">
            <div className="zs-item">
              <div className="zs-val">{zone.count}</div>
              <div className="zs-label">Thửa</div>
            </div>
            <div className="zs-item">
              <div className="zs-val">{formatHa(zone.area)}</div>
              <div className="zs-label">Diện tích</div>
            </div>
            <div className="zs-item">
              <div className="zs-val">{zone.village}</div>
              <div className="zs-label">Thôn</div>
            </div>
          </div>

          <div className="zones-sidebar-head zones-sidebar-head-sub">
            <span className="zones-sidebar-title">Thửa trong vùng</span>
            <span className="zones-sidebar-count">{plots.length}</span>
          </div>

          <div className="zones-zone-list">
            {plots.length === 0 && (
              <div className="zones-zone-list-empty">
                <ContextualEmptyBox variant="zonePin" compact>
                  Chưa có thửa trong vùng này
                </ContextualEmptyBox>
              </div>
            )}
            {plots.map((feature) => (
              <PlotRow
                key={feature.properties.code}
                feature={feature}
                selected={feature.properties.code === selectedCode}
                onSelect={onSelectPlot}
              />
            ))}
          </div>
        </>
      )}
    </aside>
  );
}
