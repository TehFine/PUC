"use client";

import { useState } from "react";
import { formatVn } from "@/components/admin/catalog/form-utils";
import { ContextualEmptyBox } from "@/components/ui/EmptyStateArt";
import { FormError, Modal } from "@/components/ui/Modal";
import { QrCode, Search } from "@/components/ui/PublicIcon";
import { api, errorMessage } from "@/lib/api-client";

interface AffectedLotRow {
  lotId: number;
  lotCode: string;
  qrToken?: string | null;
  variety?: string | null;
  harvestedOn?: string | null;
  packedOn?: string | null;
  exportedOn?: string | null;
  weightTons: number;
  market: string;
  status: string;
  packhouseCode: string;
  packhouseName?: string | null;
  contributedKg: number;
  recordedPlotCode?: string | null;
  householdCode: string;
  householdName: string;
  villageName: string;
  boxCount: number;
  fruitStampCount: number;
}

interface SourceParcelRow {
  contributionId: number;
  householdId: number;
  plotCode?: string | null;
  zoneCode?: string | null;
  variety?: string | null;
  areaHa?: number | null;
  plotStatus?: string | null;
  weightKg: number;
  householdCode: string;
  householdName: string;
  phone?: string | null;
  householdStatus?: string | null;
  villageName: string;
  latestLabCode?: string | null;
  latestLabOn?: string | null;
  latestCdMgKg?: number | null;
  latestYellowO?: boolean | null;
  latestResidueMgKg?: number | null;
  latestLabResult?: string | null;
}

interface PlotIncidentResponse {
  direction: "plot_to_lots";
  queryCode: string;
  plotInfo: {
    plotCode: string;
    zoneCode?: string | null;
    variety?: string | null;
    areaHa?: number | null;
    plotStatus?: string | null;
    householdCode?: string | null;
    householdName?: string | null;
    villageName?: string | null;
  } | null;
  labTests: Array<{
    code: string;
    sampledOn: string;
    cdMgKg: number;
    yellowOPositive: boolean;
    residueMgKg: number;
    result: string;
    lab: string;
  }>;
  affectedLots: AffectedLotRow[];
}

interface LotIncidentResponse {
  direction: "lot_to_plots";
  queryCode: string;
  lotInfo: {
    id: number;
    code: string;
    qrToken?: string | null;
    variety?: string | null;
    harvestedOn?: string | null;
    weightTons: number;
    market: string;
    status: string;
    packhouseCode: string;
  };
  sourceParcels: SourceParcelRow[];
}

export default function IncidentTraceModal({
  initialLotCode,
  onClose,
}: {
  initialLotCode?: string;
  onClose: () => void;
}) {
  const [mode, setMode] = useState<"plot" | "lot">(initialLotCode ? "lot" : "plot");
  const [queryInput, setQueryInput] = useState(initialLotCode ?? "");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [plotResult, setPlotResult] = useState<PlotIncidentResponse | null>(null);
  const [lotResult, setLotResult] = useState<LotIncidentResponse | null>(null);

  const runSearch = async (overrideMode?: "plot" | "lot", overrideCode?: string) => {
    const activeMode = overrideMode ?? mode;
    const clean = (overrideCode ?? queryInput).trim();
    if (!clean) {
      setError(
        activeMode === "plot"
          ? "Vui lòng nhập mã thửa nguồn để kiểm tra các lô bị ảnh hưởng."
          : "Vui lòng nhập mã lô hàng, mã thùng hoặc token QR để truy ngược thửa nguồn.",
      );
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const param = activeMode === "plot" ? `plotCode=${encodeURIComponent(clean)}` : `lotCode=${encodeURIComponent(clean)}`;
      const res = await api.get<PlotIncidentResponse | LotIncidentResponse>(`/harvest/incident-trace?${param}`);
      if (res.direction === "plot_to_lots") {
        setPlotResult(res);
        setLotResult(null);
      } else {
        setLotResult(res);
        setPlotResult(null);
      }
    } catch (err) {
      setError(errorMessage(err, "Không thể thực hiện truy vết sự cố."));
      setPlotResult(null);
      setLotResult(null);
    } finally {
      setLoading(false);
    }
  };

  return (
    <Modal
      title="Truy vết sự cố"
      onClose={onClose}
      width={840}
      footer={
        <button type="button" className="btn btn-primary" onClick={onClose}>
          Đóng
        </button>
      }
    >
      <div className="incident-trace-controls">
        <div className="incident-trace-modes" role="group" aria-label="Chiều truy vết sự cố">
          <button
            type="button"
            className={`btn btn-sm btn-filter-toggle incident-trace-mode-btn ${mode === "plot" ? "is-active" : ""}`}
            aria-pressed={mode === "plot"}
            onClick={() => {
              setMode("plot");
              setError(null);
            }}
          >
            <span>Từ thửa sang lô</span>
          </button>
          <button
            type="button"
            className={`btn btn-sm btn-filter-toggle incident-trace-mode-btn ${mode === "lot" ? "is-active" : ""}`}
            aria-pressed={mode === "lot"}
            onClick={() => {
              setMode("lot");
              setError(null);
            }}
          >
            <span>Từ lô về thửa</span>
          </button>
        </div>

        <form
          className="incident-trace-form"
          onSubmit={(e) => {
            e.preventDefault();
            void runSearch();
          }}
        >
          <input
            type="text"
            className="filter-input incident-trace-input"
            value={queryInput}
            onChange={(e) => setQueryInput(e.target.value)}
            placeholder={
              mode === "plot"
                ? "Nhập mã thửa nguồn..."
                : "Nhập mã lô, mã thùng hoặc mã QR..."
            }
          />
          <button type="submit" className="btn btn-primary incident-trace-submit" disabled={loading}>
            <Search size={15} aria-hidden="true" />
            <span>{loading ? "Đang truy vết…" : "Truy vết ngay"}</span>
          </button>
        </form>
        <FormError message={error} />
      </div>

      {plotResult && (
        <div>
          <div className="admin-detail-list-card" style={{ marginBottom: 14 }}>
            <div className="admin-detail-list-row">
              <span className="admin-detail-list-label">Thửa tra cứu</span>
              <div className="admin-detail-list-value is-code">{plotResult.queryCode}</div>
            </div>
            {plotResult.plotInfo?.householdName && (
              <div className="admin-detail-list-row">
                <span className="admin-detail-list-label">Chủ hộ</span>
                <div className="admin-detail-list-value">{plotResult.plotInfo.householdName}</div>
              </div>
            )}
            {plotResult.plotInfo?.villageName && (
              <div className="admin-detail-list-row">
                <span className="admin-detail-list-label">Địa bàn</span>
                <div className="admin-detail-list-value">{plotResult.plotInfo.villageName}</div>
              </div>
            )}
            <div className="admin-detail-list-row">
              <span className="admin-detail-list-label">Kết quả đối chiếu</span>
              <div
                className={`admin-detail-list-value ${plotResult.affectedLots.length > 0 ? "is-warn" : "is-ok"}`}
              >
                {plotResult.affectedLots.length > 0
                  ? `${plotResult.affectedLots.length} lô liên quan`
                  : "Chưa có lô liên quan"}
              </div>
            </div>
          </div>

          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Lô ảnh hưởng</th>
                  <th>Ngày thu</th>
                  <th>Sản lượng góp</th>
                  <th>Khối lượng lô</th>
                  <th>Thị trường</th>
                  <th>Tem đã in</th>
                  <th>Trạng thái</th>
                  <th>Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {plotResult.affectedLots.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="empty-state">
                      <ContextualEmptyBox variant="box" compact>
                        Không có lô bị ảnh hưởng
                      </ContextualEmptyBox>
                    </td>
                  </tr>
                ) : (
                  plotResult.affectedLots.map((l) => (
                    <tr key={`${l.lotId}-${l.recordedPlotCode || ""}`}>
                      <td style={{ fontWeight: 700, color: "#14372f", fontFamily: "var(--font-num-stack)" }}>{l.lotCode}</td>
                      <td>{l.harvestedOn ? String(l.harvestedOn).slice(0, 10) : "-"}</td>
                      <td style={{ fontWeight: 600 }}>{formatVn(l.contributedKg, 1)} kg</td>
                      <td>{formatVn(l.weightTons, 2)} tấn</td>
                      <td>{l.market}</td>
                      <td style={{ fontSize: 12 }}>
                        {l.boxCount} thùng, {l.fruitStampCount} quả
                      </td>
                      <td>
                        <span className={`badge ${l.status === "revoked" ? "badge-red" : "badge-green"}`}>
                          {l.status === "revoked" ? "Đã thu hồi" : l.status}
                        </span>
                      </td>
                      <td>
                        <div style={{ display: "flex", gap: 6 }}>
                          <button
                            type="button"
                            className="btn btn-outline btn-sm"
                            onClick={() => {
                              setMode("lot");
                              setQueryInput(l.lotCode);
                              void runSearch("lot", l.lotCode);
                            }}
                          >
                            Xem mọi thửa
                          </button>
                          <a
                            href={l.qrToken ? `/t/${encodeURIComponent(l.qrToken)}` : `/trace/${encodeURIComponent(l.lotCode)}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="btn btn-outline btn-sm"
                            style={{ textDecoration: "none", display: "inline-flex", alignItems: "center", justifyContent: "center" }}
                          >
                            <QrCode size={13} aria-hidden="true" />
                            <span>Xem QR</span>
                          </a>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {lotResult && (
        <div>
          <div className="admin-detail-list-card" style={{ marginBottom: 14 }}>
            <div className="admin-detail-list-row">
              <span className="admin-detail-list-label">Mã lô hàng</span>
              <div className="admin-detail-list-value is-code">{lotResult.lotInfo.code}</div>
            </div>
            <div className="admin-detail-list-row">
              <span className="admin-detail-list-label">Khối lượng lô</span>
              <div className="admin-detail-list-value">{formatVn(lotResult.lotInfo.weightTons, 2)} tấn</div>
            </div>
            <div className="admin-detail-list-row">
              <span className="admin-detail-list-label">Thị trường</span>
              <div className="admin-detail-list-value">{lotResult.lotInfo.market}</div>
            </div>
            <div className="admin-detail-list-row">
              <span className="admin-detail-list-label">Cơ sở đóng gói</span>
              <div className="admin-detail-list-value is-code">{lotResult.lotInfo.packhouseCode}</div>
            </div>
            <div className="admin-detail-list-row">
              <span className="admin-detail-list-label">Số thửa nguồn</span>
              <div className="admin-detail-list-value is-ok">{lotResult.sourceParcels.length} thửa nguồn</div>
            </div>
          </div>

          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Thửa nguồn</th>
                  <th>Mã vùng</th>
                  <th>Hộ canh tác</th>
                  <th>Thôn</th>
                  <th>Sản lượng góp</th>
                  <th>Kiểm nghiệm gần nhất</th>
                  <th>Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {lotResult.sourceParcels.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="empty-state">
                      <ContextualEmptyBox variant="parcelGrid" compact>
                        Chưa ghi nhận thửa nguồn
                      </ContextualEmptyBox>
                    </td>
                  </tr>
                ) : (
                  lotResult.sourceParcels.map((p) => (
                    <tr key={p.contributionId}>
                      <td style={{ fontWeight: 700, color: "#166534", fontFamily: "var(--font-num-stack)" }}>
                        {p.plotCode || "Chưa gán mã thửa"}
                      </td>
                      <td style={{ fontSize: 12, fontFamily: "var(--font-num-stack)" }}>{p.zoneCode || "VN-DLOR-0086"}</td>
                      <td>
                        <strong>{p.householdName}</strong>
                        <div style={{ fontSize: 11, color: "var(--text-muted)" }}>{p.householdCode}</div>
                      </td>
                      <td>{p.villageName}</td>
                      <td style={{ fontWeight: 600 }}>{formatVn(p.weightKg, 1)} kg</td>
                      <td style={{ fontSize: 12 }}>
                        {p.latestLabCode ? (
                          <span style={{ color: p.latestLabResult === "fail" ? "#b91c1c" : "#166534", fontWeight: 600 }}>
                            Cd: {p.latestLabCode ? (p.latestCdMgKg ?? "-") : "-"} mg/kg, Vàng O: {p.latestYellowO ? "Dương tính" : "Âm tính"},{" "}
                            {p.latestLabResult === "fail" ? "Không đạt" : "Đạt"}
                          </span>
                        ) : (
                          <span style={{ color: "var(--text-muted)" }}>Chưa có mẫu riêng</span>
                        )}
                      </td>
                      <td>
                        {p.plotCode && (
                          <button
                            type="button"
                            className="btn btn-outline btn-sm"
                            onClick={() => {
                              setMode("plot");
                              setQueryInput(p.plotCode || "");
                              void runSearch("plot", p.plotCode || "");
                            }}
                          >
                            Truy xuôi thửa
                          </button>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </Modal>
  );
}
