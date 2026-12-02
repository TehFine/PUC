import {
  BookOpen,
  ClipboardCheck,
  House,
  NotebookPen,
  Scale,
  TreePine,
  type LucideIcon,
} from "@/components/ui/PublicIcon";
import { PORTAL_LAST_URL_KEY, readWorkspaceUrl } from "@/lib/back-navigation";
import {
  isSecurityWarningNotification,
  resolveNotificationIcon,
} from "@/lib/notification-icons";
import { resolveValidPortalRoute } from "@/lib/route-validation";
import type { AppNotification } from "@/types/portal";
import type { PortalAction } from "../PortalSearch";

export { isSecurityWarningNotification, resolveNotificationIcon };

export type PortalTabId = "home" | "plots" | "diary" | "stamps" | "inspection" | "learn";

export const TABS: { id: PortalTabId; label: string; icon: LucideIcon }[] = [
  { id: "home", label: "Trang chủ", icon: House },
  { id: "diary", label: "Nhật ký", icon: NotebookPen },
  { id: "plots", label: "Thửa đất", icon: TreePine },
  { id: "learn", label: "Kiến thức", icon: BookOpen },
  { id: "inspection", label: "Kiểm nghiệm", icon: ClipboardCheck },
  { id: "stamps", label: "Thu hoạch", icon: Scale },
];

export const LEGACY_READ_NOTIFS_KEY = "puc_portal_read_notifs";
export const READ_NOTIFS_PREFIX = "puc_portal_read_notifs:";

export function buildReadNotifsStorageKey(userId: number | null | undefined): string | null {
  return typeof userId === "number" && Number.isInteger(userId) && userId > 0
    ? `${READ_NOTIFS_PREFIX}${userId}`
    : null;
}

export function formatHouseholdLocation(villageName?: string | null, communeLocation?: string | null): string {
  const v = (villageName ?? "").trim();
  const c = (communeLocation ?? "").trim();
  if (v && c) {
    const vNorm = v.toLowerCase();
    const cNorm = c.toLowerCase();
    const cFirst = cNorm.split(",")[0]?.trim() ?? "";
    if (cNorm.startsWith(vNorm) || vNorm === cFirst) return c;
    if (vNorm.includes(cNorm)) return v;
    return [v, c].join(", ");
  }
  return [v, c].filter(Boolean).join(", ") || "Chưa cập nhật";
}

export function computeDisplayInitials(displayName: string): string {
  return (
    displayName
      .split(" ")
      .filter(Boolean)
      .slice(-2)
      .map((w) => w[0])
      .join("")
      .toUpperCase() || "HD"
  );
}

/** Băm một chiều khóa nhắc nhở để không lưu nguyên văn tiêu đề vi phạm/nhắc việc trên thiết bị dùng chung. */
export function hashReminderReadKey(kind: string, title: string, date?: string | null): string {
  const input = `${kind}|${title}|${date ?? ""}`;
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `rem:${(h1 >>> 0).toString(36)}-${(h2 >>> 0).toString(36)}`;
}

export function loadScopedReadKeys(userId: number | null | undefined): string[] {
  if (typeof window === "undefined") return [];
  const storageKey = buildReadNotifsStorageKey(userId);
  if (!storageKey) return [];
  try {
    const raw = window.sessionStorage.getItem(storageKey);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed)
      ? parsed.filter((x): x is string => typeof x === "string" && (x.startsWith("api:") || x.startsWith("rem:")))
      : [];
  } catch {
    return [];
  }
}

export function clearAllReadNotifStorage(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(LEGACY_READ_NOTIFS_KEY);
  } catch {
    // ignore
  }
  try {
    for (let i = window.sessionStorage.length - 1; i >= 0; i--) {
      const k = window.sessionStorage.key(i);
      if (k && (k === LEGACY_READ_NOTIFS_KEY || k.startsWith(READ_NOTIFS_PREFIX))) {
        window.sessionStorage.removeItem(k);
      }
    }
  } catch {
    // ignore
  }
}

export function resolveNotificationTarget(item: AppNotification): { tab: PortalTabId; action?: PortalAction } {
  const kind = (item.kind || "").toLowerCase();
  const rawLink = (item.link || "").trim();
  const link = rawLink.toLowerCase();
  const title = (item.title || "").toLowerCase();

  const inferLearnAction = (): PortalAction | undefined => {
    if (link.includes("sub=pesticides") || title.includes("thuốc bvtv") || title.includes("thuốc bảo vệ")) {
      return "learn-pesticides";
    }
    if (link.includes("sub=fertilizers") || title.includes("phân bón")) {
      return "learn-fertilizers";
    }
    if (link.includes("sub=varieties") || title.includes("giống")) {
      return "learn-varieties";
    }
    if (link.includes("sub=diseases") || title.includes("sâu bệnh")) {
      return "learn-diseases";
    }
    if (link.includes("sub=protocol")) {
      return "learn-protocol";
    }
    return undefined;
  };

  if (rawLink.startsWith("/portal")) {
    const qIdx = rawLink.indexOf("?");
    if (qIdx >= 0) {
      const parsed = resolveValidPortalRoute(new URLSearchParams(rawLink.slice(qIdx)));
      if (parsed) {
        return {
          tab: parsed.tab,
          action: parsed.tab === "learn" ? inferLearnAction() : undefined,
        };
      }
    }
    return { tab: "home" };
  }

  if (kind === "protocol" || link.includes("view=protocol") || link.includes("care-protocol")) {
    return { tab: "diary" };
  }
  if (kind === "violation" || kind === "journal" || kind === "spray") return { tab: "diary" };
  if (kind === "harvest") return { tab: "stamps" };
  if (kind === "schedule" || kind === "lab") return { tab: "inspection" };
  if (kind === "training") return { tab: "learn" };

  if (link.includes("plot")) return { tab: "plots" };
  if (link.includes("diary") || link.includes("journal") || link.includes("spray") || link.includes("violation")) {
    return { tab: "diary" };
  }
  if (link.includes("stamp") || link.includes("harvest")) return { tab: "stamps" };
  if (link.includes("inspect") || link.includes("lab") || link.includes("schedule")) {
    return { tab: "inspection" };
  }
  if (link.includes("learn") || link.includes("training")) {
    return { tab: "learn", action: inferLearnAction() };
  }

  return { tab: "home" };
}

export function portalNotificationCategory(item: AppNotification): { label: string; color: string } {
  if (isSecurityWarningNotification(item)) {
    return { label: "Cảnh báo bảo mật", color: "#b91c1c" };
  }
  const kind = (item.kind || "").toLowerCase();
  const link = (item.link || "").toLowerCase();
  if (kind === "violation" || link.includes("violation")) {
    return { label: "Cảnh báo canh tác", color: "#b91c1c" };
  }
  if (kind === "protocol" || link.includes("diary") || link.includes("journal") || link.includes("spray")) {
    return { label: "Nhật ký canh tác", color: "#15803d" };
  }
  if (link.includes("plot")) {
    return { label: "Bản đồ thửa đất", color: "#15803d" };
  }
  if (kind === "harvest" || link.includes("harvest") || link.includes("stamp")) {
    return { label: "Thu hoạch và tem QR", color: "#15803d" };
  }
  if (kind === "schedule" || kind === "lab" || link.includes("inspection")) {
    return { label: "Kiểm tra và kiểm nghiệm", color: "#14372f" };
  }
  if (kind === "training" || link.includes("learn")) {
    return { label: "Tập huấn kỹ thuật", color: "#15803d" };
  }
  if (kind === "approval") {
    return { label: "Phê duyệt hồ sơ", color: "#14372f" };
  }
  return { label: "Thông báo từ Hợp tác xã", color: "#14372f" };
}

export function resolvePortalActionLabel(item: AppNotification): string | null {
  const rawLink = (item.link || "").trim();
  const lowerTitle = (item.title || "").toLowerCase();
  if (item.kind === "system") {
    if (lowerTitle.includes("xác thực 2 lớp") || lowerTitle.includes("otp")) {
      return "Cài đặt xác thực 2 lớp";
    }
    if (rawLink === "/login" || lowerTitle.includes("phiên đăng nhập")) {
      return "Quản lý phiên đăng nhập";
    }
    if (rawLink.startsWith("/#") || rawLink.startsWith("/gioi-thieu")) {
      return "Xem trang giới thiệu";
    }
    if (rawLink.startsWith("/portal")) {
      const target = resolveNotificationTarget(item);
      if (target.tab === "diary") return "Mở Nhật ký";
      if (target.tab === "plots") return "Mở Thửa đất";
      if (target.tab === "stamps") return "Mở Thu hoạch";
      if (target.tab === "inspection") return "Mở Kiểm nghiệm";
      if (target.tab === "learn") return "Mở Kiến thức";
      return null;
    }
    const shortcut = inferBroadcastShortcut(item);
    return shortcut ? shortcut.label : null;
  }

  const target = resolveNotificationTarget(item);
  if (target.tab === "diary") return "Mở Nhật ký";
  if (target.tab === "plots") return "Mở Thửa đất";
  if (target.tab === "stamps") return "Mở Thu hoạch";
  if (target.tab === "inspection") return "Mở Kiểm nghiệm";
  if (target.tab === "learn") return "Mở Kiến thức";
  return rawLink ? "Về Trang chủ" : null;
}

export function inferBroadcastShortcut(item: AppNotification): { tab: PortalTabId; label: string } | null {
  const combined = `${item.title || ""} ${item.body || ""}`.toLowerCase();
  if (
    combined.includes("nhật ký") ||
    combined.includes("phun thuốc") ||
    combined.includes("bón phân") ||
    combined.includes("tưới nước") ||
    combined.includes("bvtv")
  ) {
    return { tab: "diary", label: "Mở Nhật ký" };
  }
  if (combined.includes("kiểm nghiệm") || combined.includes("lấy mẫu") || combined.includes("kiểm tra thực địa")) {
    return { tab: "inspection", label: "Mở Kiểm nghiệm" };
  }
  if (combined.includes("thu hoạch") || combined.includes("tem truy xuất") || combined.includes("mã qr")) {
    return { tab: "stamps", label: "Mở Thu hoạch" };
  }
  if (combined.includes("tập huấn") || combined.includes("quy trình chăm sóc")) {
    return { tab: "learn", label: "Mở Kiến thức" };
  }
  if (combined.includes("thửa đất") || combined.includes("ranh giới")) {
    return { tab: "plots", label: "Mở Thửa đất" };
  }
  return null;
}

export function buildPortalTabUrl(nextTab: PortalTabId, action?: PortalAction): string {
  const sp = new URLSearchParams();
  if (nextTab !== "home") {
    sp.set("tab", nextTab);
  }
  if (action === "learn-pesticides") sp.set("sub", "pesticides");
  else if (action === "learn-fertilizers") sp.set("sub", "fertilizers");
  else if (action === "learn-varieties") sp.set("sub", "varieties");
  else if (action === "learn-diseases") sp.set("sub", "diseases");
  const qs = sp.toString();
  return qs ? `/portal?${qs}` : "/portal";
}

export function resolveClientPortalTab(serverTab: PortalTabId, userId?: number | null): PortalTabId {
  if (typeof window === "undefined") return serverTab;
  const sp = new URLSearchParams(window.location.search);
  const parsed = resolveValidPortalRoute(sp);
  if (!parsed) return serverTab;
  if (sp.has("tab") || sp.has("sub") || sp.has("view")) {
    return parsed.tab;
  }
  const savedUrl = readWorkspaceUrl(PORTAL_LAST_URL_KEY, userId);
  if (savedUrl) {
    const qIdx = savedUrl.indexOf("?");
    const savedSearch = qIdx >= 0 ? savedUrl.slice(qIdx) : "";
    const savedParsed = resolveValidPortalRoute(new URLSearchParams(savedSearch));
    if (savedParsed) {
      return savedParsed.tab;
    }
  }
  return parsed.tab;
}
