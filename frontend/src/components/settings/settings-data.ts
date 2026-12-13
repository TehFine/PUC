import type { Role } from "@/types/api";

export const ROLE_LABELS: Record<Role, string> = {
  admin: "Quản trị viên",
  htx_head: "Trưởng HTX",
  htx_deputy: "Phó HTX",
  support_specialist: "Chuyên viên hỗ trợ hệ thống",
  htx_officer: "Cán bộ HTX",
  inspector: "Kiểm tra viên",
  village_officer: "Cán bộ Thôn",
  enterprise: "Doanh nghiệp / CSĐG",
  farmer: "Nông dân",
};

export const HIDDEN_MANAGEMENT_ROLES: readonly Role[] = [
  "admin",
  "htx_head",
  "htx_deputy",
  "support_specialist",
];

export function isHiddenManagementRole(role?: string | null): boolean {
  return typeof role === "string" && (HIDDEN_MANAGEMENT_ROLES as readonly string[]).includes(role);
}

export type ManagedAccountRole = Exclude<
  Role,
  "admin" | "htx_head" | "htx_deputy" | "support_specialist"
>;

export const MANAGED_ACCOUNT_ROLE_OPTIONS: { value: ManagedAccountRole; label: string }[] = (
  Object.entries(ROLE_LABELS) as [Role, string][]
)
  .filter((entry): entry is [ManagedAccountRole, string] => !isHiddenManagementRole(entry[0]))
  .map(([value, label]) => ({ value, label }));

export const ROLES: {
  role: Role;
  name: string;
  perms: { label: string; ok: boolean }[];
}[] = [
    {
      role: "htx_head",
      name: "Trưởng HTX",
      perms: [
        { label: "Điều hành HTX, duyệt hồ sơ và khai báo thu hoạch", ok: true },
        { label: "Soạn thông báo gửi toàn thể nông hộ, đồng gửi Phó HTX", ok: true },
        { label: "Phê duyệt cấp quyền xem hồ sơ truy xuất đột xuất cho đoàn công tác", ok: true },
        { label: "Cấp tài khoản và phân quyền nhân sự cấp dưới", ok: true },
        { label: "Đề nghị xóa thành viên, cần Phó HTX phê duyệt chéo", ok: true },
        { label: "Xuất báo cáo kiểm toán và xem nhật ký hệ thống", ok: true },
      ],
    },
    {
      role: "htx_deputy",
      name: "Phó HTX",
      perms: [
        { label: "Điều hành nghiệp vụ vùng trồng và hộ dân", ok: true },
        { label: "Soạn thông báo gửi toàn thể nông hộ, đồng gửi Trưởng HTX", ok: true },
        { label: "Phê duyệt cấp quyền xem hồ sơ truy xuất đột xuất cho đoàn công tác", ok: true },
        { label: "Phê duyệt chéo yêu cầu xóa tài khoản và hộ thành viên", ok: true },
        { label: "Duyệt hồ sơ, lô hàng, cấp tem và lập biên bản kiểm tra", ok: true },
        { label: "Tự tạo hoặc tự xóa tài khoản không qua đề nghị", ok: false },
      ],
    },
    {
      role: "support_specialist",
      name: "Chuyên viên hỗ trợ hệ thống",
      perms: [
        { label: "Cấp tài khoản và hỗ trợ đặt lại mật khẩu", ok: true },
        { label: "Phê duyệt cấp quyền xem hồ sơ truy xuất đột xuất cho đoàn công tác", ok: true },
        { label: "Đề nghị xóa thành viên, cần Phó HTX phê duyệt chéo", ok: true },
        { label: "Hỗ trợ kỹ thuật hồ sơ và ranh giới thửa đất", ok: true },
        { label: "Phát thông báo khẩn và xử lý sự cố", ok: true },
        { label: "Xem nhật ký thao tác hệ thống", ok: true },
        { label: "Tự ý sửa hoặc xóa nhật ký của nông hộ", ok: false },
      ],
    },
    {
      role: "htx_officer",
      name: "Cán bộ HTX",
      perms: [
        { label: "Toàn quyền hệ thống", ok: false },
        { label: "Duyệt hồ sơ và khai báo", ok: true },
        { label: "Quản lý lô hàng và cấp tem", ok: true },
        { label: "Xuất báo cáo", ok: true },
        { label: "Quản lý tài khoản", ok: false },
      ],
    },
    {
      role: "inspector",
      name: "Kiểm tra viên",
      perms: [
        { label: "Toàn quyền hệ thống", ok: false },
        { label: "Tạo lịch và biên bản kiểm tra", ok: true },
        { label: "Cập nhật kết quả kiểm nghiệm", ok: true },
        { label: "Ghi nhận và đóng vi phạm", ok: true },
        { label: "Quản lý tài khoản", ok: false },
      ],
    },
    {
      role: "village_officer",
      name: "Cán bộ Thôn",
      perms: [
        { label: "Xem hộ trong thôn phụ trách", ok: true },
        { label: "Ghi nhật ký canh tác và phun thuốc", ok: true },
        { label: "Duyệt hồ sơ", ok: false },
        { label: "Xuất báo cáo", ok: true },
        { label: "Quản lý tài khoản", ok: false },
      ],
    },
    {
      role: "enterprise",
      name: "Doanh nghiệp / Cơ sở đóng gói",
      perms: [
        { label: "Quét QR mở rộng cấp doanh nghiệp gồm vùng nguồn và sản lượng", ok: true },
        { label: "Xem lô hàng xuất khẩu và hợp đồng liên kết", ok: true },
        { label: "Xem trạng thái kiểm nghiệm chi tiết", ok: true },
        { label: "Xem CCCD, SĐT và ranh giới từng thửa cá nhân", ok: false },
        { label: "Quản lý tài khoản và nhật ký hệ thống", ok: false },
      ],
    },
    {
      role: "farmer",
      name: "Nông dân tại Cổng hộ dân",
      perms: [
        { label: "Ghi nhật ký, tự đính chính trong 24h và khai báo thu hoạch", ok: true },
        { label: "Kích hoạt tem truy xuất QR", ok: true },
        { label: "Gửi hồ sơ đề nghị và phản hồi vi phạm", ok: true },
        { label: "Tra cứu thuốc BVTV, phân bón và giống", ok: true },
        { label: "Truy cập khu quản trị", ok: false },
      ],
    },
  ];
