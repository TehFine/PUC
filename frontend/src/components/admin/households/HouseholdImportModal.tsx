"use client";

import { useMemo, useRef, useState } from "react";
import { FormError } from "@/components/ui/Modal";
import { DownloadIcon, TrashIcon, UploadIcon } from "@/components/ui/PublicIcon";
import { toast } from "@/components/ui/Toast";
import { triggerBlobDownload } from "@/utils/download";
import { useMutation } from "@/hooks/use-api";
import { api } from "@/lib/api-client";
import { notifyCountsChanged } from "@/components/admin/shared/counts-events";
import type { VillageDto } from "@/types/api";
import type { HouseholdImportResult, HouseholdInput, HouseholdStatus } from "@/types/households";

const CSV_TEMPLATE_HEADER = "Mã hộ,Họ tên,CCCD,Số ĐT,Địa bàn,Số thửa,Diện tích,Trạng thái";

function splitCsvLine(line: string, delimiter: string): string[] {
  const cells: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      cells.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  cells.push(cur.trim());
  return cells;
}

function normalizeHeader(raw: string): string {
  return raw
    .replace(/^\uFEFF/, "")
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/[^a-z0-9]/g, "");
}

const VALID_STATUSES = new Set<HouseholdStatus>(["qualified", "improve", "pending", "violation"]);

function resolveStatus(val: string | undefined): HouseholdStatus | undefined {
  if (!val) return undefined;
  const clean = val.trim().toLowerCase();
  if (VALID_STATUSES.has(clean as HouseholdStatus)) return clean as HouseholdStatus;
  if (clean.includes("du chuan") || clean.includes("đủ chuẩn")) return "qualified";
  if (clean.includes("cai thien") || clean.includes("cải thiện")) return "improve";
  if (clean.includes("vi pham") || clean.includes("vi phạm")) return "violation";
  if (clean.includes("cho duyet") || clean.includes("chờ duyệt")) return "pending";
  return undefined;
}

const MAX_CSV_FILE_BYTES = 5 * 1024 * 1024;
const MAX_IMPORT_ROWS = 2000;

export function parseHouseholdsCsv(text: string, villages: VillageDto[]): Partial<HouseholdInput>[] {
  const lines = text
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) return [];

  const first = lines[0];
  const delimiter = first.includes("\t") ? "\t" : first.includes(";") && !first.includes(",") ? ";" : ",";
  const headers = splitCsvLine(first, delimiter).map(normalizeHeader);

  const idxOf = (...candidates: string[]) => headers.findIndex((h) => candidates.includes(h));
  const codeIdx = idxOf("code", "maho", "mavung", "mavungtrong", "ma");
  const nameIdx = idxOf("name", "hoten", "tenchuho", "ten", "hovaten");
  const cccdIdx = idxOf("cccd", "socccd", "cmnd");
  const phoneIdx = idxOf("phone", "sdt", "sodienthoai", "dienthoai", "sodt");
  const villageIdx = idxOf("villageid", "village", "thon", "thonto", "mathon", "diaban");
  const plotIdx = idxOf("plotcount", "plots", "sothua");
  const areaIdx = idxOf("areaha", "area", "dientich", "dientichha");
  const statusIdx = idxOf("status", "trangthai");

  const rows: Partial<HouseholdInput>[] = [];
  for (let i = 1; i < lines.length && rows.length < MAX_IMPORT_ROWS; i++) {
    const cols = splitCsvLine(lines[i], delimiter);
    if (cols.every((c) => !c)) continue;

    const get = (idx: number, fallbackIdx: number) => (idx >= 0 ? cols[idx] : cols[fallbackIdx])?.trim() ?? "";
    const code = get(codeIdx, 0);
    const name = get(nameIdx, 1);
    const cccd = get(cccdIdx, 2).replace(/\s+/g, "");
    const phone = get(phoneIdx, 3).replace(/[\s.-]/g, "");
    const rawVillage = get(villageIdx, 4);

    let villageId = Number(rawVillage);
    if (!Number.isFinite(villageId) || villageId <= 0) {
      const matched = villages.find((v) => v.name.toLowerCase() === rawVillage.toLowerCase());
      if (matched) {
        villageId = matched.id;
      } else {
        const digits = rawVillage.match(/\d+/)?.[0];
        villageId = digits ? Number(digits) : 1;
      }
    }

    const rawPlots = plotIdx >= 0 ? cols[plotIdx]?.trim() : cols[5]?.trim();
    const rawArea = areaIdx >= 0 ? cols[areaIdx]?.trim() : cols[6]?.trim();
    const rawStatus = statusIdx >= 0 ? cols[statusIdx]?.trim() : cols[7]?.trim();

    const row: Partial<HouseholdInput> = {
      code,
      name,
      cccd,
      phone,
      villageId,
    };
    if (rawPlots) {
      const n = Number(rawPlots.replace(",", "."));
      if (Number.isFinite(n)) row.plotCount = Math.round(n);
    }
    if (rawArea) {
      const n = Number(rawArea.replace(",", "."));
      if (Number.isFinite(n)) row.areaHa = n;
    }
    const st = resolveStatus(rawStatus);
    if (st) row.status = st;

    rows.push(row);
  }
  return rows;
}

export function useHouseholdCsvImport({
  villages,
  onImported,
}: {
  villages: VillageDto[];
  onImported: () => void;
}) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [csvText, setCsvText] = useState("");
  const [fileName, setFileName] = useState<string | null>(null);
  const [result, setResult] = useState<HouseholdImportResult | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);

  const parsedRows = useMemo(
    () => (csvText.trim() ? parseHouseholdsCsv(csvText, villages) : []),
    [csvText, villages],
  );

  const uploader = useMutation(async (rows: Partial<HouseholdInput>[]) => {
    return api.post<HouseholdImportResult>("/households/import", { rows: rows.slice(0, MAX_IMPORT_ROWS) });
  });

  const handleFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (file.size > MAX_CSV_FILE_BYTES) {
      setFileName(null);
      setResult(null);
      setLocalError("Tệp CSV không được vượt quá 5 MB.");
      return;
    }
    setFileName(file.name);
    setResult(null);
    setLocalError(null);
    const text = await file.text();
    setCsvText(text);
  };

  const downloadSample = () => {
    const blob = new Blob([`\uFEFF${CSV_TEMPLATE_HEADER}\r\n`], { type: "text/csv;charset=utf-8;" });
    triggerBlobDownload(blob, "mau-nhap-ho-nong-dan.csv");
  };

  const clearCsv = () => {
    setFileName(null);
    setCsvText("");
    setResult(null);
    setLocalError(null);
  };

  const updateCsvText = (next: string) => {
    setCsvText(next);
    setResult(null);
    setLocalError(null);
  };

  const runImport = async () => {
    setLocalError(null);
    if (parsedRows.length === 0) {
      setLocalError("Chưa có dòng dữ liệu hợp lệ nào. Vui lòng chọn tệp CSV hoặc dán nội dung kèm dòng tiêu đề.");
      return;
    }
    const res = await uploader.run(parsedRows);
    if (!res) return;
    setResult(res);
    toast.success(`Nhập hộ hoàn tất: tạo mới ${res.created}, cập nhật ${res.updated}.`);
    notifyCountsChanged();
    onImported();
  };

  return {
    fileInputRef,
    csvText,
    fileName,
    result,
    parsedCount: parsedRows.length,
    pending: uploader.pending,
    errorMessage: localError || uploader.error,
    handleFile,
    downloadSample,
    clearCsv,
    updateCsvText,
    runImport,
  };
}

export type HouseholdCsvImportController = ReturnType<typeof useHouseholdCsvImport>;

export function HouseholdImportPanel({ controller }: { controller: HouseholdCsvImportController }) {
  const {
    fileInputRef,
    csvText,
    fileName,
    result,
    parsedCount,
    pending,
    errorMessage,
    handleFile,
    downloadSample,
    clearCsv,
    updateCsvText,
  } = controller;

  return (
    <>
      <section id="hh-import-guide" className="hh-import-guide" aria-labelledby="hh-import-guide-title">
        <p id="hh-import-guide-title" className="hh-import-guide-title">
          Hướng dẫn nhập danh sách
        </p>
        <ol className="hh-import-steps">
          <li>
            Bấm <strong>Tải tệp mẫu</strong> về máy, mở bằng Excel và điền thông tin từng hộ theo đúng các cột có sẵn (giữ nguyên dòng tiêu đề đầu tiên).
          </li>
          <li>
            Lưu tệp rồi bấm <strong>Chọn tệp</strong> bên dưới để tải ngược lên hệ thống.
          </li>
          <li>
            Kiểm tra số hộ hợp lệ hệ thống nhận diện được và bấm nút nhập ở cuối hộp thoại.
          </li>
        </ol>
        <button
          type="button"
          className="hh-import-tool-btn"
          onClick={downloadSample}
          disabled={pending}
        >
          <DownloadIcon size={15} aria-hidden="true" />
          <span>Tải tệp mẫu</span>
        </button>
      </section>

      <div className="form-group">
        <label htmlFor="household-csv-file">Tệp danh sách tải lên (CSV)</label>
        <input
          ref={fileInputRef}
          id="household-csv-file"
          name="householdCsvFile"
          type="file"
          accept=".csv,.txt,text/csv"
          aria-describedby="hh-import-guide"
          hidden
          onChange={(e) => void handleFile(e)}
        />
        <div
          className="hh-import-file-box"
          onClick={() => {
            if (!pending) fileInputRef.current?.click();
          }}
        >
          <span className={`hh-import-file-name ${fileName ? "has-file" : ""}`}>
            {fileName ? `${fileName}, ${parsedCount} hộ` : "Chưa chọn tệp"}
          </span>
          <button
            type="button"
            className="hh-import-primary-btn"
            onClick={(e) => {
              e.stopPropagation();
              fileInputRef.current?.click();
            }}
            disabled={pending}
          >
            <UploadIcon size={15} aria-hidden="true" />
            <span>Chọn tệp</span>
          </button>
        </div>
      </div>

      <div className="form-group" style={{ marginBottom: 0 }}>
        <div className="hh-import-text-head">
          <label htmlFor="household-csv-text">Hoặc dán trực tiếp nội dung CSV</label>
          {csvText && (
            <button
              type="button"
              className="hh-import-clear-btn"
              onClick={clearCsv}
              disabled={pending}
            >
              <TrashIcon size={13} aria-hidden="true" />
              <span>Xóa nội dung</span>
            </button>
          )}
        </div>
        <textarea
          id="household-csv-text"
          name="householdCsvText"
          className="form-input mono hh-import-textarea"
          rows={4}
          wrap="off"
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck={false}
          aria-describedby="hh-import-guide"
          value={csvText}
          onChange={(e) => updateCsvText(e.target.value)}
          placeholder={"Mã hộ, Họ tên, CCCD, Số ĐT, Địa bàn\nKB-250, Nguyễn Văn Minh, 260123456780, 0912345670, 1"}
        />
        <small className="hh-import-count">
          Hợp lệ: <strong>{parsedCount}</strong> hộ
        </small>
      </div>

      {result && (
        <div role="status" className="hh-import-result">
          <div className="hh-import-result-summary">
            Kết quả: tạo mới <span className="is-ok">{result.created}</span>, cập nhật{" "}
            <span className="is-info">{result.updated}</span>, lỗi{" "}
            <span className={result.errors.length > 0 ? "is-err" : ""}>{result.errors.length}</span>
          </div>
          {result.errors.length > 0 && (
            <ul className="hh-import-result-errors">
              {result.errors.map((err, idx) => (
                <li key={idx}>
                  Dòng {err.row}: {err.message}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <FormError message={errorMessage} />
    </>
  );
}
