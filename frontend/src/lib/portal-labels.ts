import { getServerCalibratedDate } from "@/lib/api-client";
import type { HouseholdStatus, PlotStatus, PortalHarvest, PortalScheduleItem } from "@/types/portal";

export type Tone = "green" | "gold" | "red" | "blue" | "gray";

export const HOUSEHOLD_STATUS: Record<HouseholdStatus, { label: string; tone: Tone }> = {
  qualified: { label: "Đủ chuẩn xuất khẩu", tone: "green" },
  improve: { label: "Cần cải thiện", tone: "gold" },
  pending: { label: "Chờ duyệt", tone: "blue" },
  violation: { label: "Có vi phạm", tone: "red" },
};

export const PLOT_STATUS: Record<PlotStatus, { label: string; tone: Tone }> = {
  approved: { label: "Đã duyệt", tone: "green" },
  improve: { label: "Cần cải thiện", tone: "gold" },
  violation: { label: "Vi phạm", tone: "red" },
  pending: { label: "Chờ duyệt", tone: "blue" },
};

export const SCHEDULE_KIND: Record<PortalScheduleItem["kind"], string> = {
  periodic: "Định kỳ",
  sudden: "Đột xuất",
  recheck: "Phúc tra",
};

export const HARVEST_STATUS: Record<PortalHarvest["status"], { label: string; tone: Tone }> = {
  exported: { label: "Đã xuất", tone: "green" },
  delivered: { label: "Đã giao", tone: "green" },
  in_transit: { label: "Đang vận chuyển", tone: "blue" },
  sampling: { label: "Đang lấy mẫu", tone: "gold" },
  revoked: { label: "Đã thu hồi", tone: "red" },
};

export const APPROVAL_STATUS = {
  pending: { label: "Đang chờ duyệt", tone: "blue" },
  approved: { label: "Đã duyệt", tone: "green" },
  rejected: { label: "Bị từ chối", tone: "red" },
  cancelled: { label: "Đã hủy", tone: "gray" },
} as const satisfies Record<string, { label: string; tone: Tone }>;

export const PESTICIDE_STATUS = {
  allowed: { label: "Được phép", tone: "green" },
  restricted: { label: "Hạn chế", tone: "gold" },
  banned: { label: "Bị cấm", tone: "red" },
} as const satisfies Record<string, { label: string; tone: Tone }>;

export const JOURNAL_ACTIVITIES = [
  "Tưới nước",
  "Bón phân",
  "Phun thuốc BVTV",
  "Làm đất & Cải tạo đất",
  "Xử lý ra hoa & Nuôi đọt",
  "Thụ phấn bổ sung",
  "Tỉa cành & Tỉa quả non",
  "Bao trái sầu riêng",
  "Cắt cỏ & Dọn vườn",
  "Thu hoạch",
  "Khác",
];

/** Số ngày từ `iso` (YYYY-MM-DD) đến hôm nay theo giờ Việt Nam; null nếu không có ngày. */
export function daysSince(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!match) return null;
  const then = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  const [y, m, d] = todayIso().split("-").map(Number);
  const today = Date.UTC(y, m - 1, d);
  return Math.round((today - then) / 86_400_000);
}

/** Ngày hôm nay (YYYY-MM-DD) theo giờ Việt Nam chuẩn máy chủ, không phụ thuộc đồng hồ máy người dùng bị chỉnh lệch và không dùng `toISOString()` (UTC). */
export const todayIso = (): string => {
  const now = getServerCalibratedDate();
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  } catch {
    const pad = (value: number) => String(value).padStart(2, "0");
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  }
};

/** Số ngày từ hôm nay tới `iso` (dương = tương lai); null nếu không đọc được ngày. */
export function daysUntil(iso: string | null | undefined): number | null {
  const since = daysSince(iso);
  return since === null ? null : -since;
}

/** Chuẩn hóa chuỗi ngày từ máy chủ (`YYYY-MM-DD` hoặc ISO) về `YYYY-MM-DD`; mặc định hôm nay nếu rỗng. */
export function normalizePortalDayIso(raw: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(raw ?? "");
  return m ? `${m[1]}-${m[2]}-${m[3]}` : todayIso();
}

/** Tiêu đề ngày đặt phía trên nhóm thẻ (Hôm nay, Ngày mai, Hôm qua hoặc DD/MM/YYYY). */
export function formatPortalDayHeading(isoDate: string): string {
  const clean = normalizePortalDayIso(isoDate);
  const diff = daysSince(clean);
  if (diff === 0) return "Hôm nay";
  if (diff === -1) return "Ngày mai";
  if (diff === 1) return "Hôm qua";
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(clean);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : clean;
}

/** Chuyển giá trị số có thể là chuỗi (NUMERIC của PostgreSQL) sang number; null nếu rỗng. */
export const toNumber = (value: number | string | null | undefined): number | null => {
  if (value === null || value === undefined || value === "") return null;
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};

export const formatKg = (kg: number): string =>
  kg >= 1000 ? `${(kg / 1000).toLocaleString("vi-VN", { maximumFractionDigits: 2 })} tấn` : `${kg.toLocaleString("vi-VN", { maximumFractionDigits: 1 })} kg`;
