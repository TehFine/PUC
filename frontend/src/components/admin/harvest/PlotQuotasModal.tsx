"use client";

import dynamic from "next/dynamic";
import { useState } from "react";
import { AddIcon, CancelIcon, EditIcon, QrCode, SaveIcon } from "@/components/ui/PublicIcon";
import ListStatusRow from "@/components/admin/catalog/ListStatusRow";
import { useDebounced } from "@/components/admin/shared/use-debounced";
import { dateText, hasErrors, numberText, parseNumber, requireFields, todayIso } from "@/components/admin/shared/form-utils";
import { useHouseholdOptions } from "@/components/admin/shared/options";
import { Modal, FormError } from "@/components/ui/Modal";
import { SearchFilterBar } from "@/components/ui/SearchFilterBar";
import { toast } from "@/components/ui/Toast";
import { FormGrid, NumberField, SelectField, TextField } from "@/components/ui/form/fields";
import { useApi, useMutation } from "@/hooks/use-api";
import { api } from "@/lib/api-client";
import type { PlotSeasonQuotaDto } from "@/types/api";
import type { PortalPlot } from "@/types/portal";

const GardenSignboardModal = dynamic(() => import("@/components/portal/GardenSignboardModal"), {
  ssr: false,
});

interface PlotQuotasResponse {
  seasonYear: number;
  summary: {
    plotCount: number;
    totalMaxQuotaKg: number;
    totalUsedKg: number;
    totalRemainingKg: number;
    utilizationPct: number;
  };
  data: PlotSeasonQuotaDto[];
}

export default function PlotQuotasModal({
  canEdit,
  onClose,
}: {
  canEdit: boolean;
  onClose: () => void;
}) {
  const currentYear = new Date().getFullYear();
  const [seasonYear, setSeasonYear] = useState(String(currentYear));
  const [q, setQ] = useState("");
  const debouncedQ = useDebounced(q);
  const [editingQuota, setEditingQuota] = useState<PlotSeasonQuotaDto | "new" | null>(null);
  const [signboardTarget, setSignboardTarget] = useState<{
    plot: PortalPlot;
    householdName: string;
  } | null>(null);

  const queryParams = new URLSearchParams();
  queryParams.set("seasonYear", seasonYear);
  if (debouncedQ.trim()) queryParams.set("q", debouncedQ.trim());

  const quotasApi = useApi<PlotQuotasResponse>(`/harvest/plot-quotas?${queryParams.toString()}`);
  const rows = quotasApi.data?.data ?? [];
  const summary = quotasApi.data?.summary;
  const { options: householdOptions } = useHouseholdOptions(Boolean(editingQuota) && canEdit);

  const [householdId, setHouseholdId] = useState("");
  const [plotCode, setPlotCode] = useState("");
  const [zoneCode, setZoneCode] = useState("VN-DLOR-0086");
  const [areaHa, setAreaHa] = useState("1.0");
  const [treeCount, setTreeCount] = useState("150");
  const [maxQuotaKg, setMaxQuotaKg] = useState("18000");
  const [assessedBy, setAssessedBy] = useState("Tổ Giám sát Cộng đồng Xã Krông Búk & Ban Kỹ thuật HTX");
  const [assessedOn, setAssessedOn] = useState(todayIso());
  const [note, setNote] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string | undefined>>({});

  const openForm = (target: PlotSeasonQuotaDto | "new") => {
    setFieldErrors({});
    if (target === "new") {
      setHouseholdId(householdOptions[0]?.value ?? "");
      setPlotCode("");
      setZoneCode("VN-DLOR-0086");
      setAreaHa("1.0");
      setTreeCount("150");
      setMaxQuotaKg("18000");
      setAssessedBy("Tổ Giám sát Cộng đồng Xã Krông Búk & Ban Kỹ thuật HTX");
      setAssessedOn(todayIso());
      setNote("");
    } else {
      setHouseholdId(String(target.householdId));
      setPlotCode(target.plotCode);
      setZoneCode(target.zoneCode || "VN-DLOR-0086");
      setAreaHa(numberText(target.areaHa));
      setTreeCount(String(target.treeCount));
      setMaxQuotaKg(numberText(target.maxQuotaKg));
      setAssessedBy(target.assessedBy || "Tổ Giám sát Cộng đồng Xã Krông Búk & Ban Kỹ thuật HTX");
      setAssessedOn(dateText(target.assessedOn) || todayIso());
      setNote(target.note ?? "");
    }
    setEditingQuota(target);
  };

  const saveQuota = useMutation(async (payload: Record<string, unknown>) => {
    return api.put<PlotSeasonQuotaDto>("/harvest/plot-quotas", payload);
  });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const effectiveHhId = householdId || householdOptions[0]?.value || "";
    const errs = requireFields(
      { householdId: effectiveHhId, plotCode, areaHa, treeCount, maxQuotaKg },
      {
        householdId: "hộ nông dân",
        plotCode: "mã thửa",
        areaHa: "diện tích thửa",
        treeCount: "số cây kinh doanh",
        maxQuotaKg: "trần sản lượng đầu vụ",
      },
    );
    const parsedArea = parseNumber(areaHa);
    const parsedTrees = parseNumber(treeCount);
    const parsedMax = parseNumber(maxQuotaKg);
    if (parsedArea === undefined || parsedArea <= 0) errs.areaHa = "Diện tích phải lớn hơn 0.";
    if (parsedTrees === undefined || parsedTrees < 1) errs.treeCount = "Số cây phải từ 1 trở lên.";
    if (parsedMax === undefined || parsedMax <= 0) errs.maxQuotaKg = "Trần sản lượng phải lớn hơn 0.";

    setFieldErrors(errs);
    if (hasErrors(errs)) return;

    const res = await saveQuota.run({
      seasonYear: Number(seasonYear) || currentYear,
      householdId: Number(effectiveHhId),
      plotCode: plotCode.trim().toUpperCase(),
      zoneCode: zoneCode.trim() || "VN-DLOR-0086",
      areaHa: parsedArea,
      treeCount: Math.round(parsedTrees ?? 1),
      maxQuotaKg: parsedMax,
      assessedBy: assessedBy.trim() || undefined,
      assessedOn: assessedOn || undefined,
      note: note.trim() || undefined,
    });
    if (!res) return;
    toast.success(`Đã lưu trần sản lượng thẩm định cho thửa ${plotCode.trim().toUpperCase()}.`);
    setEditingQuota(null);
    void quotasApi.refresh();
  };

  return (
    <>
      <Modal
        title="Hạn ngạch thửa đất"
        onClose={onClose}
        width={940}
      >
        {summary && (
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))",
              gap: 10,
              marginBottom: 14,
              fontVariantNumeric: "tabular-nums",
            }}
          >
            <div style={{ padding: "10px 12px", border: "none", boxShadow: "none", borderRadius: "var(--r-md)", background: "var(--bg-card, #f8f8f8)" }}>
              <div style={{ fontSize: 11.5, color: "var(--text-muted)" }}>Thửa đã thẩm định</div>
              <strong style={{ fontSize: 16 }}>{summary.plotCount} thửa</strong>
            </div>
            <div style={{ padding: "10px 12px", border: "none", boxShadow: "none", borderRadius: "var(--r-md)", background: "var(--bg-card, #f8f8f8)" }}>
              <div style={{ fontSize: 11.5, color: "var(--text-muted)" }}>Trần sản lượng vụ</div>
              <strong style={{ fontSize: 16, color: "#15803d" }}>
                {(summary.totalMaxQuotaKg / 1000).toLocaleString("vi-VN", { maximumFractionDigits: 2 })} tấn
              </strong>
            </div>
            <div style={{ padding: "10px 12px", border: "none", boxShadow: "none", borderRadius: "var(--r-md)", background: "var(--bg-card, #f8f8f8)" }}>
              <div style={{ fontSize: 11.5, color: "var(--text-muted)" }}>Sản lượng đã xuất</div>
              <strong style={{ fontSize: 16 }}>
                {(summary.totalUsedKg / 1000).toLocaleString("vi-VN", { maximumFractionDigits: 2 })} tấn, {summary.utilizationPct}%
              </strong>
            </div>
            <div style={{ padding: "10px 12px", border: "none", boxShadow: "none", borderRadius: "var(--r-md)", background: "var(--bg-card, #f8f8f8)" }}>
              <div style={{ fontSize: 11.5, color: "var(--text-muted)" }}>Hạn ngạch còn lại</div>
              <strong style={{ fontSize: 16 }}>
                {(summary.totalRemainingKg / 1000).toLocaleString("vi-VN", { maximumFractionDigits: 2 })} tấn
              </strong>
            </div>
          </div>
        )}

        <SearchFilterBar
          collapseSearchOnMobile={false}
          value={q}
          onChange={setQ}
          placeholder="Tìm mã thửa, tên hộ, mã vùng…"
          filterModalTitle="Lọc hạn ngạch"
          filters={[
            {
              id: "seasonYear",
              label: "Mùa vụ",
              value: seasonYear,
              defaultValue: String(currentYear),
              options: [currentYear + 1, currentYear, currentYear - 1].map((yr) => ({
                value: String(yr),
                label: `Mùa vụ ${yr}`,
              })),
              onChange: setSeasonYear,
            },
          ]}
          trailing={
            canEdit ? (
              <button type="button" className="btn btn-primary" onClick={() => openForm("new")}>
                <AddIcon size={15} aria-hidden="true" />
                <span>Thêm hạn ngạch</span>
              </button>
            ) : undefined
          }
        />

        {editingQuota && canEdit && (
          <form
            data-surface="card"
            onSubmit={(e) => void handleSubmit(e)}
            style={{
              padding: 14,
              marginBottom: 14,
              borderRadius: "var(--r-md)",
              border: "none",
              background: "var(--bg-card, #f8f8f8)",
            }}
          >
            <div style={{ fontWeight: 700, fontSize: 13.5, marginBottom: 10 }}>
              {editingQuota === "new"
                ? `Thêm hạn ngạch mùa vụ ${seasonYear}`
                : `Sửa hạn ngạch thửa ${editingQuota.plotCode}`}
            </div>
            <FormGrid>
              <SelectField
                label="Nông hộ"
                required
                value={householdId || householdOptions[0]?.value || ""}
                onChange={setHouseholdId}
                options={householdOptions}
                error={fieldErrors.householdId}
              />
              <TextField
                label="Mã thửa"
                required
                value={plotCode}
                onChange={setPlotCode}
                placeholder="VD: TH1-001"
                maxLength={40}
                error={fieldErrors.plotCode}
              />
            </FormGrid>
            <FormGrid>
              <TextField
                label="Mã vùng trồng"
                value={zoneCode}
                onChange={setZoneCode}
                maxLength={50}
              />
              <NumberField
                label="Diện tích, ha"
                required
                value={areaHa}
                onChange={setAreaHa}
                min={0.05}
                step={0.01}
                error={fieldErrors.areaHa}
              />
            </FormGrid>
            <FormGrid>
              <NumberField
                label="Số cây cho trái"
                required
                value={treeCount}
                onChange={setTreeCount}
                min={1}
                step={1}
                error={fieldErrors.treeCount}
              />
              <NumberField
                label="Trần sản lượng, kg"
                required
                value={maxQuotaKg}
                onChange={setMaxQuotaKg}
                min={50}
                step={50}
                hint="Gợi ý: 100 - 130 kg mỗi cây"
                error={fieldErrors.maxQuotaKg}
              />
            </FormGrid>
            <FormGrid>
              <TextField
                label="Đơn vị thẩm định"
                value={assessedBy}
                onChange={setAssessedBy}
                maxLength={150}
              />
              <TextField
                label="Ngày thẩm định"
                type="date"
                value={assessedOn}
                onChange={setAssessedOn}
              />
            </FormGrid>
            <TextField
              label="Ghi chú thẩm định"
              value={note}
              onChange={setNote}
              placeholder="VD: Kiểm đếm thực tế vườn năm thứ 7"
              maxLength={280}
            />
            <FormError message={saveQuota.error} />
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 10 }}>
              <button
                type="button"
                className="btn btn-outline btn-sm is-cancel-action"
                onClick={() => setEditingQuota(null)}
                disabled={saveQuota.pending}
              >
                <CancelIcon size={15} aria-hidden="true" />
                <span>Hủy</span>
              </button>
              <button type="submit" className="btn btn-primary btn-sm" disabled={saveQuota.pending}>
                {!saveQuota.pending && <SaveIcon size={14} aria-hidden="true" />}
                <span>{saveQuota.pending ? "Đang lưu…" : "Lưu hạn ngạch"}</span>
              </button>
            </div>
          </form>
        )}

        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Mã thửa</th>
                <th>Hộ canh tác</th>
                <th>Mã vùng</th>
                <th>Quy mô</th>
                <th>Đã xuất và trần</th>
                <th>Tỷ lệ dùng</th>
                <th>Thao tác</th>
              </tr>
            </thead>
            <tbody>
              <ListStatusRow
                colSpan={7}
                loading={quotasApi.loading}
                error={quotasApi.error}
                empty={rows.length === 0}
                emptyText="Chưa có hạn ngạch thửa"
                variant="pucSignboard"
                onRetry={quotasApi.refresh}
              />
              {rows.map((r) => {
                const over = r.usedKg > r.maxQuotaKg;
                const high = r.utilizationPct >= 85;
                return (
                  <tr key={`${r.seasonYear}-${r.plotCode}`} style={{ fontVariantNumeric: "tabular-nums" }}>
                    <td style={{ fontWeight: 700, fontFamily: "monospace" }}>{r.plotCode}</td>
                    <td>
                      <div style={{ fontWeight: 600, fontSize: 12.5 }}>{r.householdName}</div>
                      <div style={{ fontSize: 11, color: "var(--text-muted)" }}>
                        {r.householdCode} {r.villageName ? `- ${r.villageName}` : ""}
                      </div>
                    </td>
                    <td style={{ fontFamily: "monospace", fontSize: 12 }}>{r.zoneCode}</td>
                    <td style={{ fontSize: 12.5 }}>
                      <div>{r.areaHa} ha</div>
                      <div style={{ fontSize: 11, color: "var(--text-muted)" }}>{r.treeCount} cây</div>
                    </td>
                    <td style={{ fontSize: 12.5 }}>
                      <strong>{r.usedKg.toLocaleString("vi-VN")}</strong> /{" "}
                      {r.maxQuotaKg.toLocaleString("vi-VN")} kg
                    </td>
                    <td>
                      <span className={`badge ${over ? "badge-red" : high ? "badge-gold" : "badge-green"}`}>
                        {r.utilizationPct}%
                      </span>
                    </td>
                    <td>
                      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                        <button
                          type="button"
                          className="btn btn-outline btn-sm"
                          style={{ display: "inline-flex", alignItems: "center", gap: 4 }}
                          onClick={() =>
                            setSignboardTarget({
                              householdName: r.householdName,
                              plot: {
                                code: r.plotCode,
                                village: r.villageName,
                                zoneCode: r.zoneCode,
                                variety: "Monthong Dona và Ri6",
                                plantedYear: 2019,
                                areaHa: r.areaHa,
                                source: "cadastral",
                                status: "approved",
                                qrToken: r.plotQrToken,
                                treeCount: r.treeCount,
                                maxQuotaKg: r.maxQuotaKg,
                              },
                            })
                          }
                        >
                          <QrCode size={13} />
                          <span>Biển QR Vườn</span>
                        </button>
                        {canEdit && (
                          <button
                            type="button"
                            className="btn btn-outline btn-sm"
                            onClick={() => openForm(r)}
                          >
                            <EditIcon size={13} aria-hidden="true" />
                            <span>Sửa trần</span>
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
      </Modal>

      {signboardTarget && (
        <GardenSignboardModal
          plot={signboardTarget.plot}
          householdName={signboardTarget.householdName}
          onClose={() => setSignboardTarget(null)}
        />
      )}
    </>
  );
}

