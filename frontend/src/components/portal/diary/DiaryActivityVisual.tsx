"use client";

import { useState } from "react";
import { RadialPngIcon } from "../RadialIcons";
import { resolveDiaryActivityVisual } from "./diary-helpers";

export interface DiaryActivityVisualProps {
  activity: string | null | undefined;
  variant: "picker" | "list" | "detail" | "card";
  lowEndDevice?: boolean;
  priority?: boolean;
  eager?: boolean;
}

/**
 * Thành phần hiển thị hình minh họa / icon công việc canh tác dùng chung duy nhất
 * giữa lưới chọn công việc bên trong biểu mẫu (`picker`), danh sách nhật ký bên ngoài (`list`)
 * và hộp thoại xem chi tiết (`detail`).
 *
 * Phân tầng tối ưu song song cho cả máy RAM thấp ngoài vườn lẫn màn hình Retina / Desktop:
 * - Ưu tiên định dạng `WebP` nhẹ hơn ~40% kèm `JPEG` progressive 4:4:4 dự phòng.
 * - Màn chọn công việc (`picker`): tải bản chuẩn `480x480` sắc nét trên mọi trình duyệt (1x–3x DPR);
 *   riêng thiết bị RAM <= 2GB hoặc bật Tiết kiệm dữ liệu / mạng 2G tự chuyển sang bản `288x288` (~10 KB, ~330 KB RAM).
 * - Danh sách (`36x36`) và chi tiết (`44x44`): luôn dùng bản `288x288` (vượt chuẩn 6x–8x mật độ điểm ảnh, cực nhẹ RAM).
 */
export function DiaryActivityVisual({
  activity,
  variant,
  lowEndDevice = false,
  priority = false,
  eager = false,
}: DiaryActivityVisualProps) {
  const visual = resolveDiaryActivityVisual(activity);
  const [fallbackStage, setFallbackStage] = useState<0 | 1 | 2>(0);
  const [disableWebp, setDisableWebp] = useState(false);
  const [trackedKey, setTrackedKey] = useState(
    `${visual.pictureSrc ?? ""}|${visual.iconSrc}`,
  );

  const nextKey = `${visual.pictureSrc ?? ""}|${visual.iconSrc}`;
  if (trackedKey !== nextKey) {
    setTrackedKey(nextKey);
    setFallbackStage(0);
    setDisableWebp(false);
  }

  const hasDistinctSmall =
    Boolean(visual.pictureSrc && visual.smallPictureSrc) &&
    visual.smallPictureSrc !== visual.pictureSrc;

  const useFullRes = variant === "picker" && !lowEndDevice;

  const activePictureSrc = (() => {
    if (!visual.pictureSrc || fallbackStage === 2) return null;
    if (useFullRes) {
      if (fallbackStage === 0) return visual.pictureSrc;
      return visual.smallPictureSrc ?? visual.pictureSrc;
    }
    if (fallbackStage === 0 && visual.smallPictureSrc) {
      return visual.smallPictureSrc;
    }
    return visual.pictureSrc;
  })();

  const activeWebpSrc = (() => {
    if (disableWebp || !activePictureSrc) return null;
    const candidate =
      activePictureSrc === visual.pictureSrc
        ? visual.webpSrc
        : activePictureSrc === visual.smallPictureSrc
          ? visual.smallWebpSrc
          : null;
    return candidate && candidate !== activePictureSrc ? candidate : null;
  })();

  const handlePictureError = () => {
    if (!disableWebp && activeWebpSrc) {
      setDisableWebp(true);
      return;
    }
    setFallbackStage((prev) => {
      if (prev === 0 && hasDistinctSmall) return 1;
      return 2;
    });
  };

  const blendClass =
    !activeWebpSrc && activePictureSrc && /\.(?:jpe?g)(?:[?#]|$)/i.test(activePictureSrc)
      ? " is-blend-multiply"
      : "";

  if (variant === "picker") {
    const dim = useFullRes ? 480 : 288;
    return (
      <span className="pt-diary-task-chip" aria-hidden="true">
        {activePictureSrc ? (
          <picture className="pt-diary-picture-wrap">
            {activeWebpSrc ? <source type="image/webp" srcSet={activeWebpSrc} /> : null}
            <img
              className={`pt-diary-task-picture${blendClass}`}
              src={activePictureSrc}
              width={dim}
              height={dim}
              alt=""
              loading={priority || eager ? "eager" : "lazy"}
              fetchPriority={priority && !lowEndDevice ? "high" : undefined}
              decoding="async"
              draggable={false}
              onError={handlePictureError}
            />
          </picture>
        ) : (
          <span className="pt-diary-task-icon">
            <RadialPngIcon src={visual.iconSrc} size={80} />
          </span>
        )}
      </span>
    );
  }

  if (variant === "detail") {
    return (
      <div className="pt-detail-hero-icon-box" aria-hidden="true">
        {activePictureSrc ? (
          <picture className="pt-diary-picture-wrap">
            {activeWebpSrc ? <source type="image/webp" srcSet={activeWebpSrc} /> : null}
            <img
              className={`pt-detail-hero-picture${blendClass}`}
              src={activePictureSrc}
              width={44}
              height={44}
              alt=""
              decoding="async"
              draggable={false}
              onError={handlePictureError}
            />
          </picture>
        ) : (
          <RadialPngIcon
            src={visual.iconSrc}
            size={24}
            className="pt-detail-hero-icon"
          />
        )}
      </div>
    );
  }

  if (variant === "card") {
    return (
      <span className="pt-offline-feature-illust" aria-hidden="true">
        {activePictureSrc ? (
          <picture className="pt-diary-picture-wrap">
            {activeWebpSrc ? <source type="image/webp" srcSet={activeWebpSrc} /> : null}
            <img
              className={`pt-offline-feature-picture${blendClass}`}
              src={activePictureSrc}
              width={88}
              height={88}
              alt=""
              loading={priority || eager ? "eager" : "lazy"}
              decoding="async"
              draggable={false}
              onError={handlePictureError}
            />
          </picture>
        ) : (
          <RadialPngIcon
            src={visual.iconSrc}
            size={48}
            className="pt-offline-feature-fallback-icon"
          />
        )}
      </span>
    );
  }

  return (
    <span className="pt-diary-row-visual" aria-hidden="true">
      {activePictureSrc ? (
        <picture className="pt-diary-picture-wrap">
          {activeWebpSrc ? <source type="image/webp" srcSet={activeWebpSrc} /> : null}
          <img
            className={`pt-diary-row-picture${blendClass}`}
            src={activePictureSrc}
            width={36}
            height={36}
            alt=""
            loading={priority || eager ? "eager" : "lazy"}
            decoding="async"
            draggable={false}
            onError={handlePictureError}
          />
        </picture>
      ) : (
        <RadialPngIcon
          src={visual.iconSrc}
          size={22}
          className="pt-widget-note-icon"
        />
      )}
    </span>
  );
}
