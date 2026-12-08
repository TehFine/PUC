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
 * Vỏ bọc cho một cụm skeleton: hiển thị đồng thời vòng xoay tải trực quan kèm các khối skeleton giữ chỗ bố cục,
 * đồng bộ trạng thái sang Toast toàn hệ thống.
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
      {showSpinner && (
        <>
          <LoadingToastBridge label={label} />
          <div className="sk-group-head" aria-hidden="true">
            <IosSpinner size={16} />
            <span>{label}</span>
          </div>
        </>
      )}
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

/** Khung tờ giấy A4 đang tải: kết hợp vòng xoay tải cùng khung giấy skeleton giữ chỗ chuẩn A4. */
export function SkeletonDocumentA4({
  label = "Đang tải tài liệu khổ A4…",
  rows = 5,
  showToast = false,
}: {
  label?: ReactNode;
  rows?: number;
  showToast?: boolean;
}) {
  return (
    <div className="sk-a4-wrap" role="status" aria-busy="true" aria-live="polite">
      {showToast && typeof label === "string" && <LoadingToastBridge label={label} />}
      <div className="ios-loading-row">
        <IosSpinner size={19} />
        <span className="ios-loading-label">{label}</span>
      </div>
      <div className="sk-a4-sheet" aria-hidden="true">
        <div className="sk-a4-head">
          <div className="sk-lines" style={{ flex: 1 }}>
            <Skeleton h={12} w="46%" r={4} />
            <Skeleton h={18} w="72%" r={4} />
            <Skeleton h={11} w="38%" r={4} />
          </div>
          <Skeleton w={56} h={56} r={4} />
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 10 }}>
          <Skeleton h={42} r={4} />
          <Skeleton h={42} r={4} />
          <Skeleton h={42} r={4} />
        </div>
        <div className="sk-a4-table">
          {Array.from({ length: rows }, (_, idx) => (
            <div key={idx} className="sk-a4-tr">
              <Skeleton h={11} w="70%" r={4} />
              <Skeleton h={11} w={idx % 2 === 0 ? "88%" : "74%"} r={4} />
              <Skeleton h={11} w={idx % 2 === 0 ? "68%" : "82%"} r={4} />
              <Skeleton h={18} w="100%" r={4} />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/** Khung bản đồ đang tải thư viện bản đồ: kết hợp vòng xoay chuẩn iOS và thanh công cụ, thẻ thông tin skeleton. */
export function MapSkeleton({ label = "Đang tải bản đồ…" }: { label?: string }) {
  return (
    <div className="sk-map" role="status" aria-busy="true" aria-live="polite">
      <div className="sk-map-toolbar" aria-hidden="true">
        <div style={{ display: "flex", gap: 8 }}>
          <Skeleton w={92} h={32} r={6} />
          <Skeleton w={108} h={32} r={6} />
        </div>
        <Skeleton w={76} h={32} r={6} />
      </div>
      <div className="sk-map-center">
        <IosSpinner size={28} />
        <span className="sk-page-ios-label">{label}</span>
      </div>
      <div className="sk-map-bottom" aria-hidden="true">
        <Skeleton h={15} w="58%" r={5} />
        <Skeleton h={11} w="84%" r={5} />
        <Skeleton h={11} w="44%" r={5} />
      </div>
    </div>
  );
}

/** Màn hình chờ toàn trang: hiển thị đồng thời vòng xoay tải và bộ khung skeleton bố cục trang. */
export function PageSkeleton({ label = "Đang tải trang…" }: { label?: string }) {
  return (
    <div className="sk-page" role="status" aria-busy="true" aria-live="polite">
      <div className="sk-page-status">
        <IosSpinner size={26} />
        <span className="sk-page-ios-label">{label}</span>
      </div>
      <div className="sk-page-frame" aria-hidden="true">
        <div className="sk-page-topbar">
          <div style={{ display: "flex", alignItems: "center", gap: 10, flex: 1 }}>
            <Skeleton w={34} h={34} r={6} />
            <div className="sk-lines" style={{ maxWidth: 220, flex: 1 }}>
              <Skeleton h={14} w="78%" />
              <Skeleton h={10} w="52%" />
            </div>
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <Skeleton w={72} h={30} r={6} />
            <Skeleton w={32} h={30} r={6} />
          </div>
        </div>
        <div className="sk-page-kpis">
          <div className="sk-card">
            <Skeleton h={11} w="54%" />
            <Skeleton h={22} w="42%" />
          </div>
          <div className="sk-card">
            <Skeleton h={11} w="62%" />
            <Skeleton h={22} w="48%" />
          </div>
          <div className="sk-card">
            <Skeleton h={11} w="50%" />
            <Skeleton h={22} w="38%" />
          </div>
        </div>
        <SkeletonCard avatar lines={3} />
        <SkeletonCard lines={2} />
      </div>
    </div>
  );
}
