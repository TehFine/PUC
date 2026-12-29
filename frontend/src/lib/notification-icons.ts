export type NotificationIconSrc =
  | "/notifications_icon/bando.png"
  | "/notifications_icon/f12.png"
  | "/notifications_icon/loiserver.png"
  | "/notifications_icon/nhacnhoghinhatky.png"
  | "/notifications_icon/nhatky.png"
  | "/notifications_icon/phiendangnhap.png"
  | "/notifications_icon/qrcode.png"
  | "/warning.png"
  | "/approval.png"
  | "/harvest.png"
  | "/education.png"
  | "/report.png"
  | "/newspaper.png"
  | "/bell-header-wide.png";

export type NotificationIconMeta = {
  src: NotificationIconSrc;
  color: string;
  size?: number;
  detailSize?: number;
  isIllustration?: boolean;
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
  // Nội dung từ khách công khai không được phân loại thành cảnh báo hệ thống.
  if (item.link?.includes("sub=inquiries")) return false;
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
 * Nhận diện cảnh báo lỗi máy chủ (500), sự cố hệ thống hoặc bảo trì kỹ thuật máy chủ.
 */
function isServerErrorNotification(item: NotificationCandidate): boolean {
  const title = (item.title || "").toLowerCase();
  const body = (item.body || "").toLowerCase();
  return (
    title.includes("lỗi máy chủ") ||
    title.includes("sự cố máy chủ") ||
    title.includes("sự cố hệ thống") ||
    title.includes("(500)") ||
    title.includes("bảo trì kỹ thuật") ||
    title.includes("bảo trì định kỳ") ||
    title.includes("bảo trì hệ thống") ||
    body.includes("lỗi máy chủ") ||
    body.includes("sự cố máy chủ")
  );
}

/**
 * Nhận diện cảnh báo mở F12 / DevTools hoặc can thiệp gói tin API.
 */
function isDevtoolsOrInterceptionNotification(item: NotificationCandidate): boolean {
  const title = (item.title || "").toLowerCase();
  const body = (item.body || "").toLowerCase();
  return (
    title.includes("công cụ f12") ||
    title.includes("trình duyệt (f12)") ||
    title.includes("can thiệp gói tin") ||
    body.includes("công cụ kiểm tra trình duyệt (f12)") ||
    body.includes("devtools")
  );
}

/**
 * Nhận diện cảnh báo phiên đăng nhập, cookie, refresh token, thu hồi phiên hoặc xác thực 2 lớp.
 */
function isSessionCredentialNotification(item: NotificationCandidate): boolean {
  const link = (item.link || "").toLowerCase();
  const title = (item.title || "").toLowerCase();
  const body = (item.body || "").toLowerCase();
  return (
    link === "/login" ||
    title.includes("phiên đăng nhập") ||
    title.includes("đánh cắp cookie") ||
    title.includes("refresh token") ||
    title.includes("token phiên") ||
    title.includes("xác thực 2 lớp") ||
    title.includes("otp") ||
    body.includes("đánh cắp cookie") ||
    body.includes("token phiên") ||
    isSecurityWarningNotification(item)
  );
}

/**
 * Nhận diện các thông báo cấp quyền xem hồ sơ QR đột xuất và cấp phát/quản lý tem QR truy xuất.
 */
function isQrPermissionNotification(item: NotificationCandidate): boolean {
  const link = (item.link || "").toLowerCase();
  const title = (item.title || "").toLowerCase();
  return (
    link.includes("sub=trace-requests") ||
    link.includes("sub=stamps") ||
    link.includes("tab=stamps") ||
    link.startsWith("/trace/") ||
    link.startsWith("/t/") ||
    title.includes("cấp quyền qr") ||
    title.includes("hồ sơ qr") ||
    title.includes("yêu cầu qr") ||
    title.includes("mã qr") ||
    title.includes("truy xuất qr") ||
    title.includes("tem truy xuất") ||
    title.includes("tem quả") ||
    title.includes("cấp tem") ||
    title.includes("đợt tem")
  );
}

/**
 * Nhận diện thông báo cập nhật ranh giới / bản đồ thửa đất thành công gửi cho nông hộ.
 */
export function isPlotMapUpdateNotification(item: NotificationCandidate): boolean {
  if (item.link?.includes("sub=inquiries")) return false;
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
 * Nhận diện các thông báo nhắc nhở ghi nhật ký, đến lịch chăm sóc, khai báo chậm hoặc quá hạn nhật ký.
 */
export function isDiaryReminderNotification(item: NotificationCandidate): boolean {
  const kind = (item.kind || "").toLowerCase();
  const title = (item.title || "").toLowerCase();
  const body = (item.body || "").toLowerCase();

  if (kind === "journal") return true;

  return (
    title.includes("nhắc ghi nhật ký") ||
    title.includes("nhắc nhở ghi nhật ký") ||
    title.includes("nhắc khai báo") ||
    title.includes("đến lịch chăm sóc") ||
    title.includes("nhật ký khai báo chậm") ||
    title.includes("khai báo bù chậm") ||
    title.includes("chưa khai báo chăm sóc") ||
    title.includes("quá hạn khai báo quy trình") ||
    title.includes("chậm tiến độ") ||
    (title.includes("mốc chăm sóc") && (title.includes("trễ") || title.includes("quá hạn"))) ||
    title.includes("chưa ghi nhật ký") ||
    title.includes("không cập nhật nhật ký") ||
    body.includes("nhắc nhở ghi nhật ký")
  );
}

/**
 * Nhận diện thông báo khi Quản trị viên / Cán bộ HTX đã xác nhận hợp lệ bản ghi nhật ký của nông hộ.
 */
export function isDiaryVerifiedNotification(item: NotificationCandidate): boolean {
  if (item.link?.includes("sub=inquiries")) return false;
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
 * (ghi mới, chỉnh sửa, xóa, xác nhận hoặc cập nhật lộ trình chăm sóc).
 */
export function isFarmerDiaryNotification(item: NotificationCandidate): boolean {
  if (item.link?.includes("sub=inquiries")) return false;
  if (item.kind === "violation" || isDiaryReminderNotification(item)) return false;
  if (isDiaryVerifiedNotification(item)) return true;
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
    title.includes("lộ trình chăm sóc") ||
    title.includes("hoàn tất quy trình") ||
    (item.kind === "protocol" && (title.includes("nhật ký") || title.includes("phun thuốc")))
  );
}

export function resolveNotificationIcon(item: NotificationCandidate): NotificationIconMeta {
  const kind = (item.kind || "").toLowerCase();
  const link = (item.link || "").toLowerCase();

  if (link.includes("sub=inquiries")) return { src: "/newspaper.png", color: "#15803d", size: 21 };
  if (isServerErrorNotification(item)) {
    return {
      src: "/notifications_icon/loiserver.png",
      color: "#b91c1c",
      size: 42,
      detailSize: 28,
      isIllustration: true,
    };
  }
  if (isDevtoolsOrInterceptionNotification(item)) {
    return {
      src: "/notifications_icon/f12.png",
      color: "#b91c1c",
      size: 42,
      detailSize: 28,
      isIllustration: true,
    };
  }
  if (isQrPermissionNotification(item)) {
    return {
      src: "/notifications_icon/qrcode.png",
      color: "#15803d",
      size: 42,
      detailSize: 28,
      isIllustration: true,
    };
  }
  if (isSessionCredentialNotification(item)) {
    return {
      src: "/notifications_icon/phiendangnhap.png",
      color: "#b91c1c",
      size: 42,
      detailSize: 28,
      isIllustration: true,
    };
  }
  if (isPlotMapUpdateNotification(item)) {
    return {
      src: "/notifications_icon/bando.png",
      color: "#15803d",
      size: 42,
      detailSize: 28,
      isIllustration: true,
    };
  }
  if (isDiaryReminderNotification(item)) {
    return {
      src: "/notifications_icon/nhacnhoghinhatky.png",
      color: "#9a6712",
      size: 42,
      detailSize: 28,
      isIllustration: true,
    };
  }
  if (isDiaryVerifiedNotification(item) || isFarmerDiaryNotification(item)) {
    return {
      src: "/notifications_icon/nhatky.png",
      color: "#15803d",
      size: 42,
      detailSize: 28,
      isIllustration: true,
    };
  }
  if (kind === "violation" || link.includes("violation")) {
    return { src: "/warning.png", color: "#b91c1c", size: 22 };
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
  if (link.includes("section=news") || link === "/#tin-tuc" || link.includes("tin-tuc")) {
    return { src: "/newspaper.png", color: "#15803d", size: 21 };
  }
  return { src: "/bell-header-wide.png", color: "#14372f", size: 21 };
}
