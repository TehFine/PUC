import type { CSSProperties, ReactNode } from "react";
import { IosLoadingRow, IosSpinner } from "@/components/ui/IosSpinner";
import { LoadingToastBridge } from "@/components/ui/Toast";
import "./skeleton.css";

export { IosLoadingRow, IosSpinner };

type Size = number | string;
const px = (value: Size) => (typeof value === "number" ? `${value}px` : value);

/** Vòng tải 8 thanh cố định chuẩn iOS (sáng lần lượt từng thanh và nhạt dần về phía sau). */
export function AppleSpinner({
  size = 18,
  color,
  className = "",
}: {
  size?: number;
  color?: string;
  className?: string;
}) {
  return <IosSpinner size={size} color={color} className={className} />;
}

/** Một khối giữ chỗ có nhịp sáng. Chỉ trang trí nên ẩn khỏi trình đọc màn hình. */
export function Skeleton({ w, h, r, circle, className = "" }: { w?: Size; h?: Size; r?: Size; circle?: boolean; className?: string }) {
  const style = {
    ...(w !== undefined && { "--sk-w": px(w) }),
    ...(h !== undefined && { "--sk-h": px(h) }),
    ...(r !== undefined && { "--sk-r": px(r) }),
  } as CSSProperties;
  return <span className={`sk${circle ? " sk-circle" : ""} ${className}`.trim()} style={style} aria-hidden="true" />;
}

/** Các dòng chữ giữ chỗ; dòng cuối ngắn hơn cho giống đoạn văn thật. */
export function SkeletonLines({ lines = 3, h = 13 }: { lines?: number; h?: Size }) {
  return (
    <div className="sk-lines" aria-hidden="true">
      {Array.from({ length: lines }, (_, index) => (
        <Skeleton key={index} h={h} />
      ))}
    </div>
  );
}

/**
 * Vỏ bọc cho một cụm skeleton: trên nền chỉ giữ khối skeleton giữ chỗ bố cục,
 * còn thông báo trạng thái đang tải được đưa sang Toast toàn hệ thống.
 */
export function SkeletonGroup({
  label = "Đang tải dữ liệu…",
  showSpinner = true,
  className = "",
  children,
}: {
  label?: string;
  showSpinner?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={`sk-group ${className}`.trim()} role="status" aria-busy="true" aria-live="polite">
      <span className="sk-sr">{label}</span>
      {showSpinner && <LoadingToastBridge label={label} />}
      {children}
    </div>
  );
}

/** Thẻ nội dung giữ chỗ: tiêu đề + vài dòng chữ. */
export function SkeletonCard({ lines = 2, avatar = false }: { lines?: number; avatar?: boolean }) {
  return (
    <div className="sk-card" aria-hidden="true">
      <div className="sk-card-head">
        {avatar && <Skeleton w={40} h={40} circle />}
        <div className="sk-lines">
          <Skeleton h={16} w="55%" />
          <Skeleton h={11} w="35%" />
        </div>
      </div>
      <SkeletonLines lines={lines} />
    </div>
  );
}

/** Danh sách thẻ giữ chỗ dùng cho các tab của cổng hộ dân và quản trị. */
export function SkeletonCards({
  count = 3,
  label,
  showSpinner = true,
}: {
  count?: number;
  label?: string;
  showSpinner?: boolean;
}) {
  return (
    <SkeletonGroup label={label} showSpinner={showSpinner}>
      {Array.from({ length: count }, (_, index) => (
        <SkeletonCard key={index} avatar={index === 0} />
      ))}
    </SkeletonGroup>
  );
}

/** Các dòng của bảng/danh sách giữ chỗ. */
export function SkeletonRows({
  count = 5,
  label,
  showSpinner = true,
}: {
  count?: number;
  label?: string;
  showSpinner?: boolean;
}) {
  return (
    <SkeletonGroup label={label} showSpinner={showSpinner}>
      <div aria-hidden="true">
        {Array.from({ length: count }, (_, index) => (
          <div key={index} className="sk-row">
            <Skeleton w={36} h={36} r={8} />
            <div className="sk-lines">
              <Skeleton h={13} w="60%" />
              <Skeleton h={11} w="38%" />
            </div>
            <Skeleton w={56} h={22} r={6} />
          </div>
        ))}
      </div>
    </SkeletonGroup>
  );
}

/** Ô số liệu giữ chỗ (2 cột) cho thẻ thống kê. */
export function SkeletonStats({
  count = 4,
  label,
  showSpinner = true,
}: {
  count?: number;
  label?: string;
  showSpinner?: boolean;
}) {
  return (
    <SkeletonGroup label={label} showSpinner={showSpinner}>
      <div className="sk-stats" aria-hidden="true">
        {Array.from({ length: count }, (_, index) => (
          <div key={index} className="sk-card">
            <Skeleton h={22} w="50%" />
            <Skeleton h={11} w="70%" />
          </div>
        ))}
      </div>
    </SkeletonGroup>
  );
}

/** Khung bản đồ đang tải thư viện bản đồ với vòng tải 8 thanh chuẩn iOS ở chính giữa. */
export function MapSkeleton({ label = "Đang tải bản đồ…" }: { label?: string }) {
  return (
    <div className="sk-map" role="status" aria-busy="true" aria-live="polite">
      <IosSpinner size={28} />
      <span className="sk-page-ios-label">{label}</span>
    </div>
  );
}

/** Màn hình chờ toàn trang theo chuẩn iOS dùng khi đang kiểm tra phiên hoặc mở phân hệ. */
export function PageSkeleton({ label = "Đang tải trang…" }: { label?: string }) {
  return (
    <div className="sk-page" role="status" aria-busy="true" aria-live="polite">
      <IosSpinner size={32} />
      <span className="sk-page-ios-label">{label}</span>
    </div>
  );
}
