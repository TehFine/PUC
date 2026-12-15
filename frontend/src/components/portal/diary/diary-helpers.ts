import type { OfflineFieldDraft } from "@/lib/offline-sync";
import { daysSince, daysUntil, JOURNAL_ACTIVITIES, todayIso } from "@/lib/portal-labels";
import type { PortalJournalEntry, PortalSprayRecord } from "@/types/portal";
import { formatDate } from "@/utils/format";

export const SPRAY_ACTIVITY_NAME = "Phun thuốc BVTV";
export const FERTILIZE_ACTIVITY_NAME = "Bón phân";

export const JOURNAL_ACTIVITY_ICONS: Record<string, string> = {
  "Tưới nước": "/fill_icon/watering.png",
  "Bón phân": "/fill_icon/npk.png",
  "Phun thuốc BVTV": "/fill_icon/pest-control.png",
  "Làm đất, cải tạo": "/fill_icon/gardening-tools.png",
  "Ra hoa, nuôi đọt": "/fill_icon/flowerTakeCare.png",
  "Thụ phấn": "/fill_icon/nectar.png",
  "Tỉa cành, tỉa trái": "/fill_icon/pruning-shears.png",
  "Bao trái": "/fill_icon/packaging.png",
  "Cắt cỏ, dọn vườn": "/fill_icon/lawnmower.png",
  "Thu hoạch": "/fill_icon/harvesting.png",
  "Khác": "/note.png",
  "Làm đất & Cải tạo đất": "/fill_icon/gardening-tools.png",
  "Xử lý ra hoa & Nuôi đọt": "/fill_icon/flowerTakeCare.png",
  "Tỉa cành & Tỉa quả non": "/fill_icon/pruning-shears.png",
  "Bao trái sầu riêng": "/fill_icon/packaging.png",
  "Cắt cỏ & Dọn vườn": "/fill_icon/lawnmower.png",
};

/**
 * Ảnh minh họa hoạt động dùng chung cho cả lưới chọn công việc bên trong biểu mẫu
 * lẫn danh sách nhật ký và chi tiết bản ghi bên ngoài (nằm trong `public/activities/`).
 * Nếu đổi đường dẫn ảnh hoặc xóa bớt mục để dùng icon tại `JOURNAL_ACTIVITY_ICONS`,
 * toàn bộ giao diện trong và ngoài sẽ tự động cập nhật đồng bộ theo nguồn duy nhất này.
 */
export const JOURNAL_ACTIVITY_PICTURES: Record<string, string> = {
  "Tưới nước": "/activities/voinuoc.webp?v=5",
  "Bón phân": "/activities/baophan.webp?v=5",
  "Phun thuốc BVTV": "/activities/binhxit.webp?v=5",
  "Làm đất, cải tạo": "/activities/quocxoi.webp?v=5",
  "Ra hoa, nuôi đọt": "/activities/bupdot.webp?v=5",
  "Thụ phấn": "/activities/quetphan.webp?v=5",
  "Tỉa cành, tỉa trái": "/activities/keoquanon.webp?v=5",
  "Bao trái": "/activities/cotqua.webp?v=5",
  "Cắt cỏ, dọn vườn": "/activities/catco.webp?v=5",
  "Thu hoạch": "/activities/xerua.webp?v=5",
  "Khác": "/activities/tonghop.webp?v=5",
  "Làm đất & Cải tạo đất": "/activities/quocxoi.webp?v=5",
  "Xử lý ra hoa & Nuôi đọt": "/activities/bupdot.webp?v=5",
  "Tỉa cành & Tỉa quả non": "/activities/keoquanon.webp?v=5",
  "Bao trái sầu riêng": "/activities/cotqua.webp?v=5",
  "Cắt cỏ & Dọn vườn": "/activities/catco.webp?v=5",
};

const PREBUILT_WEBP_ACTIVITY_BASENAMES = new Set([
  "voinuoc",
  "baophan",
  "binhxit",
  "quocxoi",
  "bupdot",
  "quetphan",
  "keoquanon",
  "cotqua",
  "catco",
  "xerua",
  "tonghop",
]);

const ACTIVITY_KEYWORD_RULES: ReadonlyArray<{ canonical: string; keywords: readonly string[] }> = [
  { canonical: SPRAY_ACTIVITY_NAME, keywords: ["phun thuốc", "bvtv", "sâu bệnh", "trừ sâu", "trừ nấm"] },
  { canonical: "Tưới nước", keywords: ["tưới"] },
  { canonical: FERTILIZE_ACTIVITY_NAME, keywords: ["bón phân"] },
  { canonical: "Làm đất, cải tạo", keywords: ["làm đất", "cải tạo"] },
  { canonical: "Ra hoa, nuôi đọt", keywords: ["ra hoa", "nuôi đọt"] },
  { canonical: "Thụ phấn", keywords: ["thụ phấn"] },
  { canonical: "Tỉa cành, tỉa trái", keywords: ["tỉa"] },
  { canonical: "Bao trái", keywords: ["bao trái", "cột quả", "cột trái"] },
  { canonical: "Cắt cỏ, dọn vườn", keywords: ["cắt cỏ", "dọn vườn", "làm cỏ"] },
  { canonical: "Thu hoạch", keywords: ["thu hoạch", "cắt sầu", "hái"] },
];

/** Bản thu nhỏ 288px của ảnh minh họa (~8–20 KB WebP, ~330 KB RAM giải mã), dành cho danh sách và máy RAM <= 2GB. */
export function activityPictureSmallSrc(src: string): string {
  const qIndex = src.indexOf("?");
  const pathname = qIndex >= 0 ? src.slice(0, qIndex) : src;
  const search = qIndex >= 0 ? src.slice(qIndex) : "";
  if (pathname.startsWith("/activities/") && !pathname.startsWith("/activities/s/")) {
    return `${pathname.replace("/activities/", "/activities/s/")}${search}`;
  }
  return src;
}

function activityPictureWebpSrc(src: string): string | null {
  const qIndex = src.indexOf("?");
  const pathname = qIndex >= 0 ? src.slice(0, qIndex) : src;
  if (/\.webp$/i.test(pathname)) {
    return src;
  }
  const search = qIndex >= 0 ? src.slice(qIndex) : "";
  const match = /^\/activities\/(?:s\/)?([^/]+)\.(?:jpe?g|png)$/i.exec(pathname);
  if (!match || !PREBUILT_WEBP_ACTIVITY_BASENAMES.has(match[1].toLowerCase())) {
    return null;
  }
  return `${pathname.replace(/\.(?:jpe?g|png)$/i, ".webp")}${search}`;
}

export function resolveCanonicalDiaryActivityName(rawActivity: string | null | undefined): string {
  const trimmed = (rawActivity || "").trim();
  if (!trimmed) return "Khác";
  if (JOURNAL_ACTIVITY_PICTURES[trimmed] || JOURNAL_ACTIVITY_ICONS[trimmed]) {
    return trimmed;
  }

  const primary =
    trimmed
      .replace(/\s*(?:\(cùng\s+\d+\s+việc\)|,\s*thêm\s+\d+\s+việc)\s*$/i, "")
      .split(/\s*(?:,|và\s+\d+\s+việc\s+khác)\s*/i)[0]
      ?.trim() || trimmed;

  if (JOURNAL_ACTIVITY_PICTURES[primary] || JOURNAL_ACTIVITY_ICONS[primary]) {
    return primary;
  }

  const lowerPrimary = primary.toLowerCase();
  for (const rule of ACTIVITY_KEYWORD_RULES) {
    if (rule.keywords.some((kw) => lowerPrimary.includes(kw))) {
      return rule.canonical;
    }
  }

  const lowerFull = trimmed.toLowerCase();
  for (const rule of ACTIVITY_KEYWORD_RULES) {
    if (rule.keywords.some((kw) => lowerFull.includes(kw))) {
      return rule.canonical;
    }
  }

  return "Khác";
}

export interface DiaryActivityVisualResolved {
  canonicalName: string;
  pictureSrc: string | null;
  smallPictureSrc: string | null;
  webpSrc: string | null;
  smallWebpSrc: string | null;
  iconSrc: string;
}

export function resolveDiaryActivityVisual(
  rawActivity: string | null | undefined,
): DiaryActivityVisualResolved {
  const canonicalName = resolveCanonicalDiaryActivityName(rawActivity);
  const pictureSrc = JOURNAL_ACTIVITY_PICTURES[canonicalName] ?? null;
  const smallPictureSrc = pictureSrc ? activityPictureSmallSrc(pictureSrc) : null;
  const webpSrc = pictureSrc ? activityPictureWebpSrc(pictureSrc) : null;
  const smallWebpSrc = smallPictureSrc ? activityPictureWebpSrc(smallPictureSrc) : null;
  const iconSrc =
    JOURNAL_ACTIVITY_ICONS[canonicalName] ?? JOURNAL_ACTIVITY_ICONS["Khác"] ?? "/note.png";

  return {
    canonicalName,
    pictureSrc,
    smallPictureSrc,
    webpSrc,
    smallWebpSrc,
    iconSrc,
  };
}

const warmedDiskAssetUrls = new Set<string>();
let fallbackDiskFetchChain: Promise<void> = Promise.resolve();

/**
 * Lấy danh sách URL ảnh minh họa công việc cần đệm xuống ổ đĩa:
 * - Luôn ưu tiên 11 bản thu gọn `288x288` (`/activities/s/*.webp`, tổng chỉ ~137 KB) lên đầu cho danh sách và máy RAM ít / sóng 2G-3G.
 * - Với máy cấu hình khá và mạng tốt (`includeFullRes = true`), nối tiếp thêm 11 bản `480x480` (`~328 KB`).
 */
export function getDiaryActivityPreloadUrls(includeFullRes: boolean): string[] {
  const pictures = Array.from(new Set(Object.values(JOURNAL_ACTIVITY_PICTURES)));
  const smallUrls = pictures.map((src) => {
    const small = activityPictureSmallSrc(src);
    return activityPictureWebpSrc(small) ?? small;
  });
  if (!includeFullRes) return smallUrls;
  const fullUrls = pictures.map((src) => activityPictureWebpSrc(src) ?? src);
  return Array.from(new Set([...smallUrls, ...fullUrls]));
}

/**
 * Đệm danh sách ảnh tĩnh xuống bộ nhớ đĩa (Service Worker `STATIC_CACHE` hoặc HTTP Disk Cache)
 * mà KHÔNG tạo đối tượng `new Image()`, giữ mức tiêu thụ RAM giải mã = 0 MB trên máy cấu hình yếu.
 */
export function warmStaticAssetUrlsOnDisk(urls: readonly string[]): void {
  if (typeof window === "undefined" || typeof navigator === "undefined") return;
  if (navigator.onLine === false) return;
  const pending = urls.filter((u) => Boolean(u) && !warmedDiskAssetUrls.has(u));
  if (pending.length === 0) return;
  for (const u of pending) {
    warmedDiskAssetUrls.add(u);
  }

  if ("serviceWorker" in navigator) {
    const controller = navigator.serviceWorker.controller;
    if (controller) {
      controller.postMessage({ type: "WARM_STATIC_ASSETS", urls: pending });
      return;
    }
    void navigator.serviceWorker.ready
      .then((reg) => {
        reg.active?.postMessage({ type: "WARM_STATIC_ASSETS", urls: pending });
      })
      .catch(() => undefined);
  }

  // Lần truy cập đầu tiên khi Service Worker chưa kịp điều khiển trang (hoặc môi trường dev):
  // tải tuần tự độ ưu tiên thấp vào HTTP Disk Cache, không giải mã bitmap lên RAM.
  fallbackDiskFetchChain = fallbackDiskFetchChain
    .catch(() => undefined)
    .then(async () => {
      for (const url of pending) {
        if (navigator.onLine === false) break;
        try {
          await fetch(url, {
            method: "GET",
            credentials: "same-origin",
            cache: "default",
            priority: "low",
          } as RequestInit);
        } catch {
          // Mạng chập chờn: bỏ qua êm để tiếp tục các tệp nhỏ tiếp theo.
        }
        await new Promise((r) => window.setTimeout(r, 45));
      }
    });
}

/** Làm ấm bộ đệm ảnh công việc ngay sau đăng nhập hoặc lúc trình duyệt rảnh để mở popup Ghi nhật ký hiện tức thì (0ms, 0 MB RAM giải mã). */
export function prefetchDiaryActivityVisuals(constrainedMemory: boolean): void {
  warmStaticAssetUrlsOnDisk(getDiaryActivityPreloadUrls(!constrainedMemory));
}

export function resolveJournalActivityIcon(rawActivity: string | null | undefined): string {
  return resolveDiaryActivityVisual(rawActivity).iconSrc;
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

const LEGACY_ACTIVITY_MAP: Record<string, string> = {
  "Thụ phấn bổ sung": "Thụ phấn",
  "Làm đất & Cải tạo đất": "Làm đất, cải tạo",
  "Xử lý ra hoa & Nuôi đọt": "Ra hoa, nuôi đọt",
  "Tỉa cành & Tỉa quả non": "Tỉa cành, tỉa trái",
  "Bao trái sầu riêng": "Bao trái",
  "Cắt cỏ & Dọn vườn": "Cắt cỏ, dọn vườn",
};

export function normalizeLegacyDiaryActivityLabel(label: string): string {
  return LEGACY_ACTIVITY_MAP[label] ?? label;
}

export function formatDiaryActivityDisplay(rawActivity: string): string {
  const trimmed = rawActivity.trim();
  if (!trimmed) return rawActivity;
  const normalized = trimmed.replace(/\s*\(cùng\s+(\d+)\s+việc\)\s*$/i, ", thêm $1 việc");
  return normalized
    .split(/\s*,\s*/)
    .map((part) => LEGACY_ACTIVITY_MAP[part] ?? part)
    .join(", ");
}

export function resolveInitialActivities(
  draft?: OfflineFieldDraft | null,
  initialActivity?: string,
): string[] {
  if (draft?.activities && draft.activities.length > 0) {
    return draft.activities.map((a) => normalizeLegacyDiaryActivityLabel(a.trim())).filter(Boolean);
  }
  if (draft?.activity?.trim()) {
    const parts = draft.activity
      .split(",")
      .map((s) => normalizeLegacyDiaryActivityLabel(s.trim()))
      .filter(Boolean);
    const matched = parts.filter((p) => JOURNAL_ACTIVITIES.includes(p));
    return matched.length > 0 ? matched : [normalizeLegacyDiaryActivityLabel(draft.activity.trim())];
  }
  if (initialActivity) {
    return [normalizeLegacyDiaryActivityLabel(initialActivity.trim())];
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
    const suffix = remaining > 0 ? `, thêm ${remaining} việc` : "";
    if (nextStr.length + suffix.length <= 100 || kept.length === 0) {
      kept.push(item);
    } else {
      break;
    }
  }
  const restCount = clean.length - kept.length;
  const title =
    restCount > 0 ? `${kept.join(", ")}, thêm ${restCount} việc`.slice(0, 100) : kept.join(", ").slice(0, 100);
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
