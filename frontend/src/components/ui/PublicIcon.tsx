import React, { type CSSProperties } from "react";
import { buildInlineSvgStyle, opticalScaleStyle } from "@/lib/inline-icon-style";
import { getInlineIconSvg } from "@/lib/inline-icons.generated";

export interface PublicIconProps extends Omit<React.HTMLAttributes<HTMLSpanElement>, "color"> {
  size?: number | string;
  strokeWidth?: number | string;
  color?: string;
}

export type LucideIcon = React.ComponentType<PublicIconProps>;

function toCssSize(value: number | string): string {
  return typeof value === "number" ? `${value}px` : value;
}

/**
 * Hiển thị icon tĩnh lấy từ thư mục `public/` dưới dạng thẻ `<svg>` nội tuyến thuần túy
 * để giữ nguyên khả năng đổi màu theo `currentColor` hoặc `color` mà không phát sinh mục nào trong tab Network.
 */
export function PublicIcon({
  src,
  size,
  strokeWidth,
  color,
  className,
  style,
  "aria-hidden": ariaHidden = true,
  ...rest
}: PublicIconProps & { src: string }) {
  const def = getInlineIconSvg(src);
  const mergedStyle: CSSProperties & Record<string, string | number | undefined> = {
    ...(size !== undefined ? { "--pub-icon-size": toCssSize(size) } : {}),
    ...(color ? { color } : {}),
    ...style,
  };

  const svgStyle = {
    ...buildInlineSvgStyle(
      def?.a,
      strokeWidth !== undefined && def?.a?.stroke ? { strokeWidth: String(strokeWidth) } : undefined,
    ),
    ...opticalScaleStyle(src),
  };

  return (
    <span
      className={className ? `pub-icon ${className}` : "pub-icon"}
      style={mergedStyle}
      aria-hidden={ariaHidden}
      {...rest}
    >
      {def ? (
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox={def.v}
          focusable="false"
          aria-hidden="true"
          style={svgStyle}
        >
          {def.c.map(([tag, attrs], idx) => React.createElement(tag, { key: idx, ...attrs }))}
        </svg>
      ) : (
        // Icon da mau giu lam anh tinh rieng (nam trong danh sach loai tru cua bo sinh icon): hien nguyen anh goc.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={src}
          alt=""
          loading="lazy"
          decoding="async"
          draggable={false}
          style={{ display: "block", width: "100%", height: "100%", objectFit: "contain" }}
        />
      )}
    </span>
  );
}

function createPublicIcon(src: string, displayName: string): LucideIcon {
  const IconComponent: LucideIcon = (props) => <PublicIcon src={src} {...props} />;
  IconComponent.displayName = displayName;
  return IconComponent;
}

/* ── Icon sẵn có tại gốc `public/*.png` ── */
export const AcceptIcon = createPublicIcon("/accept.png", "AcceptIcon");
export const AddIcon = createPublicIcon("/plus-circle.png", "AddIcon");
export const AnnounceIcon = createPublicIcon("/announce.png", "AnnounceIcon");
export const Bell = createPublicIcon("/bell-header-wide.png", "Bell");
export const BookOpen = createPublicIcon("/education.png", "BookOpen");
export const Camera = createPublicIcon("/camera.png", "Camera");
export const DiaryCameraIcon = createPublicIcon("/fill_icon/newCam.png", "DiaryCameraIcon");
export const CancelIcon = createPublicIcon("/close-circle.png", "CancelIcon");
export const ChangesIcon = createPublicIcon("/changes.png", "ChangesIcon");
export const CheckCircle2 = createPublicIcon("/check-circle.png", "CheckCircle2");
export const ChecklistIcon = createPublicIcon("/checklist.png", "ChecklistIcon");
export const CircleCheck = createPublicIcon("/check-circle.png", "CircleCheck");
export const ClipboardCheck = createPublicIcon("/approval.png", "ClipboardCheck");
export const CloseIcon = createPublicIcon("/close-iphone.png", "CloseIcon");
export const ConfirmIcon = createPublicIcon("/confirm.png", "ConfirmIcon");
export const DetailIcon = createPublicIcon("/detail.png", "DetailIcon");
export const DoneIcon = createPublicIcon("/check-circle.png", "DoneIcon");
export const Download = createPublicIcon("/download-circle.png", "Download");
export const DownloadIcon = Download;
export const EditIcon = createPublicIcon("/edit.png", "EditIcon");
export const ExcelIcon = createPublicIcon("/excel.png", "ExcelIcon");
export const ExpandIcon = createPublicIcon("/expand.png", "ExpandIcon");
export const EyeIcon = createPublicIcon("/eye.png", "EyeIcon");
export const FileCheck2 = createPublicIcon("/approval.png", "FileCheck2");
export const FolderIcon = createPublicIcon("/folder.png", "FolderIcon");
export const FoldersIcon = createPublicIcon("/folders.png", "FoldersIcon");
export const FolderTransferIcon = createPublicIcon("/fill_icon/folder-transferring.png", "FolderTransferIcon");
export const ForwardIcon = createPublicIcon("/forward.png", "ForwardIcon");
export const House = createPublicIcon("/home.png", "House");
export const KeyIcon = createPublicIcon("/key.png", "KeyIcon");
export const LinkIcon = createPublicIcon("/link.png", "LinkIcon");
export const LogoutIcon = createPublicIcon("/logout.png", "LogoutIcon");
export const Map = createPublicIcon("/trifold.png", "Map");
export const MapPin = createPublicIcon("/location-pin.png", "MapPin");
export const MinimizeIcon = createPublicIcon("/minimize.png", "MinimizeIcon");
export const NotebookPen = createPublicIcon("/diary.png", "NotebookPen");
export const Package = createPublicIcon("/harvest.png", "Package");
export const PdfIcon = createPublicIcon("/pdf.png", "PdfIcon");
export const PersonIcon = createPublicIcon("/person.png", "PersonIcon");
export const Printer = createPublicIcon("/printer.png", "Printer");
export const QrCode = createPublicIcon("/qr-code.png", "QrCode");
export const RefreshIcon = createPublicIcon("/update.png", "RefreshIcon");
export const Scale = createPublicIcon("/scale.png", "Scale");
export const SaveIcon = createPublicIcon("/archive.png", "SaveIcon");
export const Search = createPublicIcon("/search.png", "Search");
export const SlidersHorizontal = createPublicIcon("/filter.png", "SlidersHorizontal");
export const TrashIcon = createPublicIcon("/delete-tall.png", "TrashIcon");
export const TreePine = createPublicIcon("/land.png", "TreePine");
export const UndoIcon = createPublicIcon("/undo.png", "UndoIcon");
export const UnpublishIcon = createPublicIcon("/minus-circle.png", "UnpublishIcon");
export const UploadIcon = createPublicIcon("/upload-circle.png", "UploadIcon");
export const VideoIcon = createPublicIcon("/fill_icon/video-camera.png", "VideoIcon");
export const VideoOutlineIcon = createPublicIcon("/video.png", "VideoOutlineIcon");
export const VoteIcon = createPublicIcon("/vote.png", "VoteIcon");

/* ── Icon vector tĩnh tại `public/icons/*.svg` ── */
export const AlertTriangle = createPublicIcon("/icons/alert-triangle.svg", "AlertTriangle");
export const ArrowLeft = createPublicIcon("/back-iphone.png", "ArrowLeft");
export const ArrowUpRight = createPublicIcon("/icons/arrow-up-right.svg", "ArrowUpRight");
export const CalendarDays = createPublicIcon("/calendar.png", "CalendarDays");
export const Check = createPublicIcon("/check-circle.png", "Check");
export const ChevronDown = createPublicIcon("/icons/chevron-down.svg", "ChevronDown");
export const ChevronUp = createPublicIcon("/icons/chevron-up.svg", "ChevronUp");
export const Compass = createPublicIcon("/icons/compass.svg", "Compass");
export const ExternalLink = createPublicIcon("/icons/external-link.svg", "ExternalLink");
export const FlaskConical = createPublicIcon("/icons/flask.svg", "FlaskConical");
export const GraduationCap = createPublicIcon("/icons/graduation-cap.svg", "GraduationCap");
export const Lock = createPublicIcon("/icons/lock.svg", "Lock");
export const Mail = createPublicIcon("/icons/mail.svg", "Mail");
export const Microscope = createPublicIcon("/icons/microscope.svg", "Microscope");
export const Navigation = createPublicIcon("/icons/navigation.svg", "Navigation");
export const Send = createPublicIcon("/send.png", "Send");
export const ShieldAlert = createPublicIcon("/icons/shield-alert.svg", "ShieldAlert");
export const ShieldCheck = createPublicIcon("/icons/shield-check.svg", "ShieldCheck");
