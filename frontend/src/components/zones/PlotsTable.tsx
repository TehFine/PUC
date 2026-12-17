"use client";

import dynamic from "next/dynamic";
import { useMemo, useState } from "react";
import { EditIcon, QrCode, WritingIcon } from "@/components/ui/PublicIcon";
import { SOURCE_BADGE, STATUS_BADGE } from "@/constants/plot-badges";
import { ContextualEmptyBox } from "@/components/ui/EmptyStateArt";
import { Skeleton } from "@/components/ui/Skeleton";
import type { PlotFeature } from "@/types/geo";
import { SOURCE_LABELS, STATUS_LABELS } from "@/types/geo";
import type { PortalPlot } from "@/types/portal";
import { formatCoords, formatHa, plotCenterCoords } from "@/utils/plot-utils";
import { getZoneColor, plotArea, type PlotsSummary } from "./zone-data";

const GardenSignboardModal = dynamic(() => import("@/components/portal/GardenSignboardModal"), {
  ssr: false,
});

interface PlotsTableProps {
  features: PlotFeature[];
  loading: boolean;
  summary: PlotsSummary;
  onEditPlot?: (code: string) => void;
  onRedrawPlot?: (code: string) => void;
}

const emptyCellStyle = { textAlign: "center", padding: 28, color: "var(--text-muted)" } as const;

export default function PlotsTable({
  features,
  loading,
  summary,
  onEditPlot,
  onRedrawPlot,
}: PlotsTableProps) {
  const [signboardTarget, setSignboardTarget] = useState<{
    plot: PortalPlot;
    householdName: string;
  } | null>(null);

  const preparedRows = useMemo(
    () =>
      features.map((feature) => {
        const props = feature.properties;
        const areaNum = plotArea(feature);
        return {
          props,
          areaNum,
          areaText: formatHa(areaNum),
          center: plotCenterCoords(feature),
          zc: getZoneColor(props.zone || props.code),
        };
      }),
    [features],
  );

  return (
    <div className="card zones-list-card">
      <div className="card-header">
        <span>Thửa đất vùng trồng</span>
      </div>
      <div className="table-wrap zones-table">
        <table>
          <thead>
            <tr>
              <th>Mã thửa</th>
              <th>Số tờ</th>
              <th>Số thửa</th>
              <th>Chủ hộ</th>
              <th>Diện tích</th>
              <th>Tọa độ</th>
              <th>Mã vùng</th>
              <th>Giống</th>
              <th>Nguồn đo</th>
              <th>Trạng thái</th>
              <th>Thao tác</th>
            </tr>
          </thead>
          <tbody>
            {loading &&
              features.length === 0 &&
              [0, 1, 2, 3, 4].map((row) => (
                <tr key={`sk-${row}`} aria-hidden="true">
                  {Array.from({ length: 11 }, (_, cell) => (
                    <td key={cell}>
                      <Skeleton h={12} w={cell === 0 ? 70 : "80%"} />
                    </td>
                  ))}
                </tr>
              ))}
            {!loading && features.length === 0 && (
              <tr>
                <td colSpan={11} style={emptyCellStyle}>
                  <ContextualEmptyBox variant="parcelGrid">
                    Chưa có thửa đất
                  </ContextualEmptyBox>
                </td>
              </tr>
            )}
            {preparedRows.map(({ props, areaNum, areaText, center, zc }) => {
              return (
                <tr key={props.code} style={{ background: zc.rowTint }}>
                  <td>
                    <span
                      style={{
                        fontFamily: "var(--font-num-stack)",
                        fontVariantNumeric: "tabular-nums",
                        letterSpacing: "0.015em",
                        fontSize: 13,
                        fontWeight: 700,
                        color: zc.text,
                      }}
                    >
                      {props.code}
                    </span>
                  </td>
                  <td>{props.sheet || "-"}</td>
                  <td>{props.parcel || "-"}</td>
                  <td style={{ fontWeight: 600 }}>{props.owner || "-"}</td>
                  <td>{areaText}</td>
                  <td style={{ fontFamily: "var(--font-num-stack)", fontVariantNumeric: "tabular-nums", fontSize: 12.5, color: "var(--text-secondary)" }}>
                    {formatCoords(center?.lat, center?.lng)}
                  </td>
                  <td>
                    <span
                      style={{
                        fontFamily: "var(--font-num-stack)",
                        fontVariantNumeric: "tabular-nums",
                        letterSpacing: "0.015em",
                        fontSize: 12.5,
                        fontWeight: 600,
                        color: zc.text,
                      }}
                    >
                      {props.zone || "-"}
                    </span>
                  </td>
                  <td>{props.variety || "-"}</td>
                  <td>
                    <span className={`badge ${SOURCE_BADGE[props.source] ?? "badge-gray"}`}>
                      {SOURCE_LABELS[props.source] ?? "Khảo sát"}
                    </span>
                    {props.sourceRef && (
                      <div style={{ fontSize: 10, color: "var(--text-muted)", marginTop: 3 }}>
                        {props.sourceRef}
                      </div>
                    )}
                  </td>
                  <td>
                    <span className={`badge ${STATUS_BADGE[props.status] ?? "badge-gray"}`}>
                      {STATUS_LABELS[props.status] ?? "Chờ duyệt"}
                    </span>
                  </td>
                  <td>
                    <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        style={{ display: "inline-flex", alignItems: "center", gap: 4 }}
                        title="In biển định danh thửa vườn 3 ngôn ngữ (Việt - Trung - Anh) gắn mã QR"
                        onClick={() =>
                          setSignboardTarget({
                            plot: {
                              code: props.code,
                              sheet: props.sheet || null,
                              parcel: props.parcel || null,
                              village: props.village || "Xã Krông Búk",
                              zoneCode: props.zone || "VN-DLOR-0086",
                              variety: props.variety || "Ri6 / Dona",
                              plantedYear: props.year ?? null,
                              areaHa: Number((areaNum || props.areaHa || 0).toFixed(4)),
                              source: props.source,
                              status: props.status,
                              qrToken: props.qrToken ?? null,
                              treeCount: props.treeCount ?? null,
                              maxQuotaKg: props.seasonQuotaKg ?? null,
                              lat: center?.lat ?? props.lat ?? null,
                              lng: center?.lng ?? props.lng ?? null,
                            },
                            householdName: props.owner || "Hộ thành viên HTX Cư Né",
                          })
                        }
                      >
                        <QrCode size={13} />
                        <span>Biển QR</span>
                      </button>
                      {onRedrawPlot && (
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          onClick={() => onRedrawPlot(props.code)}
                          title="Mở bản đồ vệ tinh để vẽ lại ranh giới thửa đất"
                        >
                          <WritingIcon size={13} aria-hidden="true" />
                          <span>Vẽ lại thửa</span>
                        </button>
                      )}
                      {onEditPlot && (
                        <button
                          type="button"
                          className="btn btn-outline btn-sm"
                          onClick={() => onEditPlot(props.code)}
                          title="Mở bản đồ để chỉnh sửa các đỉnh ranh giới thửa đất"
                        >
                          <EditIcon size={13} aria-hidden="true" />
                          <span>Sửa ranh giới</span>
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="table-footer">
        <span>
          {features.length} thửa - {formatHa(summary.totalArea)}
        </span>
      </div>

      {signboardTarget && (
        <GardenSignboardModal
          plot={signboardTarget.plot}
          householdName={signboardTarget.householdName}
          onClose={() => setSignboardTarget(null)}
        />
      )}
    </div>
  );
}
