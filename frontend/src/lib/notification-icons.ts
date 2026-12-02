export type NotificationIconSrc =
  | "/warning.png"
  | "/edit.png"
  | "/changes.png"
  | "/confirm.png"
  | "/approval.png"
  | "/harvest.png"
  | "/qr-code.png"
  | "/education.png"
  | "/report.png"
  | "/newspaper.png"
  | "/face-id.png"
  | "/signal.png"
  | "/bell.png";

export type NotificationIconMeta = {
  src: NotificationIconSrc;
  color: string;
  size?: number;
};

export interface NotificationCandidate {
  kind?: string | null;
  title?: string | null;
  body?: string | null;
  link?: string | null;
}

/**
 * Nhận diện các cảnh báo bảo mật (nghi vấn đánh cắp cookie phiên, refresh token,
 * can thiệp gói tin API, thu hồi phiên bất thường hoặc bấm mở công cụ F12).
 */
export function isSecurityWarningNotification(item: NotificationCandidate): boolean {
  if (item.kind !== "system") return false;
  const title = (item.title || "").toLowerCase();
  const body = (item.body || "").toLowerCase();
  return (
    title.includes("cảnh báo bảo mật") ||
    title.includes("đánh cắp cookie") ||
    title.includes("refresh token") ||
    title.includes("token phiên") ||
    title.includes("can thiệp gói tin") ||
    title.includes("công cụ f12") ||
    title.includes("trình duyệt (f12)") ||
    title.includes("phiên đăng nhập có dấu hiệu bất thường") ||
    body.includes("đánh cắp cookie") ||
    body.includes("token phiên") ||
    body.includes("công cụ kiểm tra trình duyệt (f12)")
  );
}

/**
 * Nhận diện thông báo cập nhật ranh giới / bản đồ thửa đất thành công gửi cho nông hộ.
 */
export function isPlotMapUpdateNotification(item: NotificationCandidate): boolean {
  if (item.kind === "violation") return false;
  const link = (item.link || "").toLowerCase();
  const title = (item.title || "").toLowerCase();

  if (link.includes("tab=plots") || link.includes("section=map")) {
    return true;
  }

  return (
    title.includes("bản đồ thửa đất") ||
    title.includes("ranh giới thửa đất") ||
    title.includes("gắn mới thửa đất") ||
    (title.includes("cập nhật bản đồ") && title.includes("thửa đất"))
  );
}

/**
 * Nhận diện thông báo khi Quản trị viên / Cán bộ HTX đã xác nhận hợp lệ bản ghi nhật ký của nông hộ.
 */
export function isDiaryVerifiedNotification(item: NotificationCandidate): boolean {
  if (item.kind === "violation") return false;
  const title = (item.title || "").toLowerCase();
  return (
    (title.includes("nhật ký") || title.includes("phun thuốc")) &&
    (title.includes("đã được htx xác nhận") ||
      title.includes("đã được htx xác minh") ||
      title.includes("xác nhận nhật ký") ||
      title.includes("xác minh nhật ký"))
  );
}

/**
 * Nhận diện các thông báo về nhật ký canh tác và nhật ký phun thuốc của nông hộ
 * (ghi mới, chỉnh sửa, xóa hoặc khai báo chậm).
 */
export function isFarmerDiaryNotification(item: NotificationCandidate): boolean {
  if (item.kind === "violation" || isDiaryVerifiedNotification(item)) return false;
  const link = (item.link || "").toLowerCase();
  const title = (item.title || "").toLowerCase();

  if (
    link.includes("tab=diary") ||
    link.includes("section=spray") ||
    link.includes("sub=spray") ||
    (link.includes("section=journal") && !link.includes("sub=violations") && !link.includes("tab=protocol"))
  ) {
    return true;
  }

  return (
    title.includes("nhật ký canh tác") ||
    title.includes("nhật ký phun thuốc") ||
    title.includes("nhật ký khai báo chậm") ||
    (item.kind === "protocol" && (title.includes("nhật ký") || title.includes("phun thuốc")))
  );
}

export function resolveNotificationIcon(item: NotificationCandidate): NotificationIconMeta {
  const kind = (item.kind || "").toLowerCase();
  const link = (item.link || "").toLowerCase();
  const title = (item.title || "").toLowerCase();

  if (isSecurityWarningNotification(item) || kind === "violation" || link.includes("violation")) {
    return { src: "/warning.png", color: "#b91c1c", size: 22 };
  }
  if (isPlotMapUpdateNotification(item)) {
    return { src: "/changes.png", color: "#15803d", size: 21 };
  }
  if (isDiaryVerifiedNotification(item)) {
    return { src: "/confirm.png", color: "#15803d", size: 22 };
  }
  if (isFarmerDiaryNotification(item)) {
    return { src: "/edit.png", color: "#15803d", size: 20 };
  }
  if (
    link.includes("sub=trace-requests") ||
    link.includes("sub=stamps") ||
    link.includes("tab=stamps") ||
    link.startsWith("/trace/")
  ) {
    return { src: "/qr-code.png", color: "#14372f", size: 21 };
  }
  if (kind === "harvest" || link.includes("harvest")) {
    return { src: "/harvest.png", color: "#15803d", size: 22 };
  }
  if (kind === "training" || link.includes("tab=learn") || link.includes("section=catalog")) {
    return { src: "/education.png", color: "#15803d", size: 22 };
  }
  if (
    kind === "lab" ||
    kind === "schedule" ||
    link.includes("inspection") ||
    link.includes("section=testing") ||
    link.includes("schedule") ||
    link.includes("minutes")
  ) {
    return { src: "/report.png", color: "#14372f", size: 21 };
  }
  if (
    kind === "approval" ||
    link.includes("approval") ||
    link.includes("registration") ||
    link.includes("sub=deletions")
  ) {
    return { src: "/approval.png", color: "#14372f", size: 22 };
  }
  if (link.includes("section=news")) {
    return { src: "/newspaper.png", color: "#15803d", size: 21 };
  }
  if (title.includes("xác thực 2 lớp") || title.includes("otp")) {
    return { src: "/face-id.png", color: "#14372f", size: 21 };
  }
  if (link === "/login" || title.includes("phiên đăng nhập")) {
    return { src: "/signal.png", color: "#14372f", size: 21 };
  }
  return { src: "/bell.png", color: "#14372f", size: 21 };
}
