import type { OfflineFieldDraft } from "@/lib/offline-sync";
import { daysSince, daysUntil, JOURNAL_ACTIVITIES, todayIso } from "@/lib/portal-labels";
import type { PortalJournalEntry, PortalSprayRecord } from "@/types/portal";
import { formatDate } from "@/utils/format";

export const SPRAY_ACTIVITY_NAME = "Phun thuốc BVTV";
export const FERTILIZE_ACTIVITY_NAME = "Bón phân";

export const JOURNAL_ACTIVITY_ICONS: Record<string, string> = {
  "Tưới nước": "/new_watering.png",
  "Bón phân": "/npk.png",
  "Phun thuốc BVTV": "/pest-control.png",
  "Làm đất & Cải tạo đất": "/gardening-tools.png",
  "Xử lý ra hoa & Nuôi đọt": "/flowerTakeCare.png",
  "Thụ phấn bổ sung": "/nectar.png",
  "Tỉa cành & Tỉa quả non": "/pruning-shears.png",
  "Bao trái sầu riêng": "/packaging.png",
  "Cắt cỏ & Dọn vườn": "/lawnmower.png",
  "Thu hoạch": "/harvesting.png",
  "Khác": "/note.png",
};

/**
 * Ảnh minh họa hoạt động dùng ở lưới chọn công việc (đã nén WebP, nằm trong `public/activities/`).
 * Công việc chưa có ảnh minh họa sẽ dùng icon nét đơn sắc ở `JOURNAL_ACTIVITY_ICONS`.
 */
export const JOURNAL_ACTIVITY_PICTURES: Record<string, string> = {
  "Tưới nước": "/activities/tuoinuoc.webp",
  "Bón phân": "/activities/bonphan.webp",
  "Phun thuốc BVTV": "/activities/xitthuoc.webp",
  "Thụ phấn bổ sung": "/activities/thuphan.webp",
  "Làm đất & Cải tạo đất": "/activities/lamdat.webp",
  "Xử lý ra hoa & Nuôi đọt": "/activities/xulyhoa.webp",
  "Bao trái sầu riêng": "/activities/cotqua.webp",
  "Tỉa cành & Tỉa quả non": "/activities/tiahoa.webp",
  "Cắt cỏ & Dọn vườn": "/activities/catco.webp",
  "Thu hoạch": "/activities/thuhoach.webp",
};

/** Bản thu nhỏ 224px của ảnh minh họa (nhẹ khoảng 1/3), dành cho máy cấu hình yếu hoặc màn hình mật độ thấp. */
export function activityPictureSmallSrc(src: string): string {
  return src.replace("/activities/", "/activities/s/");
}

export function resolveJournalActivityIcon(rawActivity: string | null | undefined): string {
  const trimmed = (rawActivity || "").trim();
  if (!trimmed) return "/note.png";
  if (JOURNAL_ACTIVITY_ICONS[trimmed]) return JOURNAL_ACTIVITY_ICONS[trimmed];

  const primary = trimmed.split(/\s*(?:,|và\s+\d+\s+việc\s+khác)\s*/i)[0]?.trim() || trimmed;
  if (JOURNAL_ACTIVITY_ICONS[primary]) return JOURNAL_ACTIVITY_ICONS[primary];

  const lower = primary.toLowerCase();
  if (lower.includes("phun thuốc") || lower.includes("bvtv") || lower.includes("sâu bệnh")) {
    return "/pest-control.png";
  }
  if (lower.includes("tưới")) return "/new_watering.png";
  if (lower.includes("bón phân")) return "/npk.png";
  if (lower.includes("làm đất") || lower.includes("cải tạo đất")) return "/gardening-tools.png";
  if (lower.includes("ra hoa") || lower.includes("nuôi đọt")) return "/flowerTakeCare.png";
  if (lower.includes("thụ phấn")) return "/nectar.png";
  if (lower.includes("tỉa")) return "/pruning-shears.png";
  if (lower.includes("bao trái")) return "/packaging.png";
  if (lower.includes("cắt cỏ") || lower.includes("dọn vườn")) return "/lawnmower.png";
  if (lower.includes("thu hoạch")) return "/harvesting.png";
  return "/note.png";
}

export function canDeleteEntry(entry: PortalJournalEntry): boolean {
  if (typeof entry.canDelete === "boolean") return entry.canDelete;
  if (entry.recorder !== "Chủ hộ") return false;
  if (!entry.createdAt) return false;
  const createdMs = new Date(entry.createdAt).getTime();
  if (!Number.isFinite(createdMs)) return false;
  return Date.now() - createdMs < 24 * 60 * 60 * 1000;
}

export function canDeleteSpray(record: PortalSprayRecord): boolean {
  if (typeof record.canDelete === "boolean") return record.canDelete;
  if (record.pesticideStatus === "banned") return false;
  if (!record.createdAt) return false;
  const createdMs = new Date(record.createdAt).getTime();
  if (!Number.isFinite(createdMs)) return false;
  return Date.now() - createdMs < 24 * 60 * 60 * 1000;
}

export function addIsoDays(isoDate: string, days: number): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate);
  if (!m) return null;
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + days));
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}

export function diffDaysFromToday(isoDate: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate);
  const tm = /^(\d{4})-(\d{2})-(\d{2})/.exec(todayIso());
  if (!m || !tm) return 0;
  const targetUtc = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const nowUtc = Date.UTC(Number(tm[1]), Number(tm[2]) - 1, Number(tm[3]));
  return Math.round((nowUtc - targetUtc) / (24 * 60 * 60 * 1000));
}

export function getSprayPhiStatus(record: Pick<PortalSprayRecord, "sprayedOn" | "isolationDays" | "isolationEndsOn">): {
  safeDateIso: string | null;
  remainingPhiDays: number | null;
  inIsolation: boolean;
} {
  const safeDateIso =
    record.isolationEndsOn ??
    (record.isolationDays > 0 ? addIsoDays(record.sprayedOn, record.isolationDays) : null);
  const remainingPhiDays = safeDateIso ? daysUntil(safeDateIso) : null;
  const inIsolation = remainingPhiDays !== null && remainingPhiDays > 0;
  return { safeDateIso, remainingPhiDays, inIsolation };
}

export function resolveInitialActivities(
  draft?: OfflineFieldDraft | null,
  initialActivity?: string,
): string[] {
  if (draft?.activities && draft.activities.length > 0) {
    return draft.activities;
  }
  if (draft?.activity?.trim()) {
    const parts = draft.activity
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const matched = parts.filter((p) => JOURNAL_ACTIVITIES.includes(p));
    return matched.length > 0 ? matched : [draft.activity.trim()];
  }
  if (initialActivity) {
    return [initialActivity];
  }
  return [];
}

export function summarizeSelectedActivities(activities: string[]): {
  title: string;
  overflowNote: string | null;
} {
  const clean = activities.map((a) => a.trim()).filter(Boolean);
  if (clean.length === 0) {
    return { title: JOURNAL_ACTIVITIES[0], overflowNote: null };
  }
  const fullJoined = clean.join(", ");
  if (fullJoined.length <= 100) {
    return { title: fullJoined, overflowNote: null };
  }
  const kept: string[] = [];
  for (const item of clean) {
    const nextStr = [...kept, item].join(", ");
    const remaining = clean.length - (kept.length + 1);
    const suffix = remaining > 0 ? ` (cùng ${remaining} việc)` : "";
    if (nextStr.length + suffix.length <= 100 || kept.length === 0) {
      kept.push(item);
    } else {
      break;
    }
  }
  const restCount = clean.length - kept.length;
  const title =
    restCount > 0 ? `${kept.join(", ")} (cùng ${restCount} việc)`.slice(0, 100) : kept.join(", ").slice(0, 100);
  return {
    title,
    overflowNote: restCount > 0 ? `Công việc thực hiện: ${fullJoined}` : null,
  };
}

export type CombinedDiaryItem =
  | { kind: "journal"; key: string; date: string; recordedAt: number; entry: PortalJournalEntry }
  | { kind: "spray"; key: string; date: string; recordedAt: number; record: PortalSprayRecord };

export interface DiaryDayGroup {
  date: string;
  label: string;
  items: CombinedDiaryItem[];
}

export function formatDiaryDayHeading(isoDate: string): string {
  const diff = daysSince(isoDate);
  if (diff === 0) return "Hôm nay";
  if (diff === 1) return "Hôm qua";
  return formatDate(isoDate);
}

export function buildCombinedDiaryItems(
  journalEntries: PortalJournalEntry[] | undefined,
  sprayRecords: PortalSprayRecord[] | undefined,
): CombinedDiaryItem[] {
  const out: CombinedDiaryItem[] = [];
  for (const entry of journalEntries ?? []) {
    const ts = new Date(entry.serverRecordedAt || entry.createdAt || `${entry.entryOn}T00:00:00Z`).getTime();
    out.push({
      kind: "journal",
      key: `j-${entry.id}`,
      date: entry.entryOn,
      recordedAt: Number.isFinite(ts) ? ts : 0,
      entry,
    });
  }
  for (const record of sprayRecords ?? []) {
    const ts = new Date(record.serverRecordedAt || record.createdAt || `${record.sprayedOn}T00:00:00Z`).getTime();
    out.push({
      kind: "spray",
      key: `s-${record.id}`,
      date: record.sprayedOn,
      recordedAt: Number.isFinite(ts) ? ts : 0,
      record,
    });
  }
  out.sort((a, b) => {
    if (b.date !== a.date) return b.date.localeCompare(a.date);
    return b.recordedAt - a.recordedAt;
  });
  return out;
}

export function groupDiaryItemsByDay(items: CombinedDiaryItem[]): DiaryDayGroup[] {
  const groups: DiaryDayGroup[] = [];
  for (const item of items) {
    const last = groups[groups.length - 1];
    if (last && last.date === item.date) {
      last.items.push(item);
    } else {
      groups.push({
        date: item.date,
        label: formatDiaryDayHeading(item.date),
        items: [item],
      });
    }
  }
  return groups;
}
