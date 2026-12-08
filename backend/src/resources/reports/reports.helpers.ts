import type { AuthUser } from "../../auth/auth-user";
import { isStaffInCuneCoopScope, villageScope } from "../../common/crud/village-scope";
import { badRequest } from "../../common/errors/app.exception";
import { ISO_DATE_RE, type ReportFilter } from "./reports.types";

export function maskReportCccd(value: unknown): string {
  if (value === null || value === undefined) return "";
  const clean = String(value).trim();
  if (!clean) return "";
  return `**********${clean.slice(-2)}`;
}

export function csvCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  const raw = value instanceof Date ? value.toISOString() : String(value);
  if (!raw) return "";
  const cleaned = raw.replace(/\r\n/g, "\n").replace(/[\r\u0000]/g, "");
  if (!cleaned) return "";
  const needsPrefix =
    /^\s*[=+\-@\t\r\n|]/.test(raw) || /(?:^|\n)\s*[=+\-@\t|]/.test(cleaned);
  const safe = needsPrefix ? `'${cleaned}` : cleaned;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function toCsv(headers: string[], rows: unknown[][]): string {
  const lines = [headers.map(csvCell).join(","), ...rows.map((row) => row.map(csvCell).join(","))];
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}

export function describeReportFilter(filter: ReportFilter, householdCode?: string | null): string {
  const parts: string[] = [];
  if (householdCode) {
    parts.push(`Hộ ${householdCode}`);
  }
  if (filter.from && filter.to) {
    parts.push(`Từ ${filter.from} đến ${filter.to}`);
  } else if (filter.from) {
    parts.push(`Từ ngày ${filter.from}`);
  } else if (filter.to) {
    parts.push(`Đến ngày ${filter.to}`);
  }
  if (filter.villageId !== undefined) {
    parts.push("Lọc theo địa bàn thôn");
  }
  if (filter.includePhotos && filter.householdId) {
    parts.push(filter.includeInvoices ? "Kèm ảnh thực địa và hóa đơn vật tư" : "Kèm phụ lục ảnh thực địa");
  }
  return parts.length > 0 ? parts.join(", ") : "Toàn bộ phạm vi quản lý";
}

export function formatDateVn(value: unknown): string {
  if (!value) return "";
  if (value instanceof Date) {
    const d = String(value.getDate()).padStart(2, "0");
    const m = String(value.getMonth() + 1).padStart(2, "0");
    const y = value.getFullYear();
    return `${d}/${m}/${y}`;
  }
  const s = String(value).trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (m) return `${m[3]}/${m[2]}/${m[1]}`;
  return s;
}

export function toIsoDateStr(value: unknown): string {
  if (!value) return "";
  if (value instanceof Date) {
    const y = value.getFullYear();
    const m = String(value.getMonth() + 1).padStart(2, "0");
    const d = String(value.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }
  const s = String(value).trim();
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(s);
  return m ? m[1] : s;
}

export function parseBoolParam(value: unknown): boolean {
  return value === "1" || value === "true" || value === true;
}

export function extractUniqueAttachmentIds(primaryId: unknown, arrayIds: unknown): number[] {
  const out: number[] = [];
  const seen = new Set<number>();
  const pushOne = (raw: unknown) => {
    if (raw === null || raw === undefined || raw === "") return;
    const n = Number(raw);
    if (Number.isInteger(n) && n > 0 && !seen.has(n)) {
      seen.add(n);
      out.push(n);
    }
  };
  pushOne(primaryId);
  if (Array.isArray(arrayIds)) {
    for (const item of arrayIds) pushOne(item);
  }
  return out;
}

export function formatVerificationLabel(status: unknown, verifiedByName?: unknown): string {
  if (String(status) === "verified") {
    const verifier = typeof verifiedByName === "string" ? verifiedByName.trim() : "";
    return verifier ? `HTX đã xác minh (${verifier})` : "HTX đã xác minh";
  }
  return "Nông hộ tự khai báo";
}

export function formatShortVerificationLabel(status: unknown): string {
  return String(status) === "verified" ? "HTX đã xác minh" : "Tự khai báo";
}

export function formatGpsStatusLabel(gpsVerified: unknown): string {
  return gpsVerified === true ? "Đã khớp tọa độ GPS tại vườn" : "Chưa gắn tọa độ GPS";
}

export function formatVideoOnlyEvidenceNote(videoCount: number): string {
  if (videoCount <= 1) return "Nông hộ đã quay video minh chứng";
  return `Nông hộ đã quay ${videoCount} video minh chứng`;
}

export function summarizeMediaCounts(
  ids: number[],
  mimeMap: Map<number, string>,
  gpsVerified?: boolean,
): { imageIds: number[]; videoCount: number; summaryText: string } {
  const imageIds: number[] = [];
  let videoCount = 0;
  for (const id of ids) {
    const mime = mimeMap.get(id) ?? "";
    if (mime.startsWith("image/")) {
      imageIds.push(id);
    } else if (mime.startsWith("video/")) {
      videoCount += 1;
    }
  }
  const parts: string[] = [];
  if (imageIds.length > 0) {
    parts.push(`${imageIds.length} ảnh thực địa`);
    if (videoCount > 0) parts.push(`kèm ${videoCount} video minh chứng`);
  } else if (videoCount > 0) {
    parts.push(formatVideoOnlyEvidenceNote(videoCount));
  }
  if (gpsVerified) parts.push("GPS tại vườn");
  return {
    imageIds,
    videoCount,
    summaryText: parts.length > 0 ? parts.join(", ") : "Chưa đính kèm",
  };
}

export function parseDateOnlyFilter(raw: Record<string, unknown>): Pick<ReportFilter, "from" | "to"> {
  const filter: Pick<ReportFilter, "from" | "to"> = {};
  if (raw.from !== undefined && raw.from !== "") {
    if (typeof raw.from !== "string" || !ISO_DATE_RE.test(raw.from)) {
      throw badRequest("Tham số from phải có dạng YYYY-MM-DD.");
    }
    filter.from = raw.from;
  }
  if (raw.to !== undefined && raw.to !== "") {
    if (typeof raw.to !== "string" || !ISO_DATE_RE.test(raw.to)) {
      throw badRequest("Tham số to phải có dạng YYYY-MM-DD.");
    }
    filter.to = raw.to;
  }
  if (filter.from && filter.to && filter.from > filter.to) {
    throw badRequest("Ngày bắt đầu không được lớn hơn ngày kết thúc.");
  }
  return filter;
}

export function parseReportFilter(raw: Record<string, unknown>, user: AuthUser): ReportFilter {
  const filter: ReportFilter = {
    ...parseDateOnlyFilter(raw),
  };
  if (user.role === "village_officer") {
    if (user.villageId !== null && user.villageId !== undefined) {
      filter.villageId = user.villageId;
    }
  } else if (raw.villageId !== undefined && raw.villageId !== "") {
    const id = Number(raw.villageId);
    if (!Number.isInteger(id) || id <= 0) throw badRequest("Tham số villageId không hợp lệ.");
    filter.villageId = id;
  }
  if (raw.householdId !== undefined && raw.householdId !== "") {
    const hhId = Number(raw.householdId);
    if (!Number.isInteger(hhId) || hhId <= 0) {
      throw badRequest("Tham số householdId không hợp lệ.");
    }
    filter.householdId = hhId;
  }
  filter.includePhotos = parseBoolParam(raw.includePhotos);
  filter.includeInvoices = parseBoolParam(raw.includeInvoices);
  return filter;
}

export function buildDateVillageWhere(
  dateCol: string,
  villageCol: string | null,
  householdCol: string | null,
  filter: ReportFilter,
  user: AuthUser,
): { where: string; params: unknown[] } {
  const params: unknown[] = [];
  const conds: string[] = [];
  if (!isStaffInCuneCoopScope(user, true)) {
    conds.push("1 = 0");
  } else if (villageCol) {
    const scoped = villageScope(villageCol)(user, params);
    if (scoped) conds.push(scoped);
  }
  if (filter.from) {
    params.push(filter.from);
    conds.push(`${dateCol} >= $${params.length}::date`);
  }
  if (filter.to) {
    params.push(filter.to);
    conds.push(`${dateCol} <= $${params.length}::date`);
  }
  if (villageCol && filter.villageId) {
    params.push(filter.villageId);
    conds.push(`${villageCol} = $${params.length}`);
  }
  if (householdCol && filter.householdId) {
    params.push(filter.householdId);
    conds.push(`${householdCol} = $${params.length}`);
  }
  return { where: conds.length ? `WHERE ${conds.join(" AND ")}` : "", params };
}
