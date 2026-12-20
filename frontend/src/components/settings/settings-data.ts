import type { Role } from "@/types/api";

export const ROLE_LABELS: Record<Role, string> = {
  admin: "Quản trị viên",
  htx_head: "Trưởng HTX",
  htx_deputy: "Phó HTX",
  support_specialist: "Chuyên viên hỗ trợ",
  htx_officer: "Cán bộ HTX",
  inspector: "Kiểm tra viên",
  village_officer: "Cán bộ thôn",
  enterprise: "Đối tác thu mua",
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
        { label: "Điều hành chung HTX", ok: true },
        { label: "Phát thông báo chung", ok: true },
        { label: "Cấp quyền xem QR", ok: true },
        { label: "Quản lý tài khoản", ok: true },
        { label: "Đề nghị xóa thành viên", ok: true },
        { label: "Xem báo cáo, nhật ký", ok: true },
      ],
    },
    {
      role: "htx_deputy",
      name: "Phó HTX",
      perms: [
        { label: "Quản lý vùng trồng", ok: true },
        { label: "Phát thông báo chung", ok: true },
        { label: "Cấp quyền xem QR", ok: true },
        { label: "Duyệt xóa thành viên", ok: true },
        { label: "Duyệt hồ sơ, lô hàng", ok: true },
        { label: "Tự tạo, xóa tài khoản", ok: false },
      ],
    },
    {
      role: "support_specialist",
      name: "Chuyên viên hỗ trợ",
      perms: [
        { label: "Cấp tài khoản, mật khẩu", ok: true },
        { label: "Cấp quyền xem QR", ok: true },
        { label: "Đề nghị xóa thành viên", ok: true },
        { label: "Hỗ trợ kỹ thuật thửa", ok: true },
        { label: "Phát cảnh báo sự cố", ok: true },
        { label: "Xem nhật ký thao tác", ok: true },
        { label: "Sửa, xóa nhật ký hộ", ok: false },
      ],
    },
    {
      role: "htx_officer",
      name: "Cán bộ HTX",
      perms: [
        { label: "Toàn quyền hệ thống", ok: false },
        { label: "Duyệt hồ sơ, khai báo", ok: true },
        { label: "Quản lý lô, cấp tem", ok: true },
        { label: "Xuất báo cáo", ok: true },
        { label: "Quản lý tài khoản", ok: false },
      ],
    },
    {
      role: "inspector",
      name: "Kiểm tra viên",
      perms: [
        { label: "Toàn quyền hệ thống", ok: false },
        { label: "Lập lịch, biên bản", ok: true },
        { label: "Cập nhật kiểm nghiệm", ok: true },
        { label: "Xử lý vi phạm", ok: true },
        { label: "Quản lý tài khoản", ok: false },
      ],
    },
    {
      role: "village_officer",
      name: "Cán bộ thôn",
      perms: [
        { label: "Xem hộ, thửa trong thôn", ok: true },
        { label: "Xem nhật ký, lịch kiểm tra", ok: true },
        { label: "Duyệt hồ sơ", ok: false },
        { label: "Xuất báo cáo", ok: false },
        { label: "Quản lý tài khoản", ok: false },
      ],
    },
    {
      role: "enterprise",
      name: "Đối tác thu mua",
      perms: [
        { label: "Tra cứu QR đối tác", ok: true },
        { label: "Xem lô, hợp đồng", ok: true },
        { label: "Xem phiếu kiểm nghiệm", ok: true },
        { label: "Xem hồ sơ cá nhân", ok: false },
        { label: "Quản lý tài khoản", ok: false },
      ],
    },
    {
      role: "farmer",
      name: "Hộ nông dân",
      perms: [
        { label: "Ghi nhật ký canh tác", ok: true },
        { label: "Kích hoạt tem QR", ok: true },
        { label: "Gửi hồ sơ đề nghị", ok: true },
        { label: "Tra cứu vật tư, giống", ok: true },
        { label: "Truy cập khu quản trị", ok: false },
      ],
    },
  ];
