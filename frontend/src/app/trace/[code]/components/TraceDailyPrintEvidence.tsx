import type { A4DossierSectionItem, A4DossierTableRowItem } from "../PaginatedA4Dossier";
import type { TraceLang } from "../trace-i18n";

const VIDEO_URL_RE = /\.(mp4|webm|mov|m4v|3gp)(\?|$)/i;
const PHOTOS_PER_PRINT_ROW = 3;

export function isTraceVideoMediaUrl(url: string): boolean {
  return VIDEO_URL_RE.test(url);
}

export function getTraceMediaColHeader(lang: TraceLang): string {
  if (lang === "zh") return "影像";
  if (lang === "en") return "MEDIA";
  return "HÌNH ẢNH";
}

export function formatTraceDiaryMediaBtnLabel(
  photoCount: number,
  videoCount: number,
  lang: TraceLang,
): string {
  if (videoCount > 0 && photoCount === 0) {
    if (lang === "zh") return videoCount > 1 ? `视频 (${videoCount})` : "查看视频";
    if (lang === "en") return videoCount > 1 ? `Videos (${videoCount})` : "View video";
    return videoCount > 1 ? `Xem video (${videoCount})` : "Xem video";
  }
  if (photoCount > 0 && videoCount === 0) {
    if (lang === "zh") return photoCount > 1 ? `照片 (${photoCount})` : "查看照片";
    if (lang === "en") return photoCount > 1 ? `Photos (${photoCount})` : "View photo";
    return photoCount > 1 ? `Xem ảnh (${photoCount})` : "Xem ảnh";
  }
  if (lang === "zh") return "照片与视频";
  if (lang === "en") return "Photo, video";
  return "Xem ảnh, video";
}

export function formatTraceDiaryMediaPrintSummary(
  photoCount: number,
  videoCount: number,
  lang: TraceLang,
): string {
  if (photoCount === 0 && videoCount === 0) return "-";
  if (videoCount > 0 && photoCount === 0) {
    if (lang === "zh") return "已拍视频";
    if (lang === "en") return "Video recorded";
    return "Đã quay video";
  }
  if (photoCount > 0 && videoCount === 0) {
    if (lang === "zh") return `${photoCount} 张照片`;
    if (lang === "en") return `${photoCount} photo${photoCount > 1 ? "s" : ""}`;
    return `${photoCount} ảnh`;
  }
  if (lang === "zh") return `${photoCount} 图, ${videoCount} 视频`;
  if (lang === "en") return `${photoCount}P, ${videoCount}V`;
  return `${photoCount} ảnh, ${videoCount} video`;
}

export interface TraceDailyPrintEvidenceEntry {
  entryOn: string;
  dateLabel: string;
  activityTitle: string;
  actorOrPlotLabel?: string | null;
  mediaUrls: string[];
}

interface DayPhotoItem {
  url: string;
  caption: string;
}

interface GroupedCultivationDay {
  dayKey: string;
  dateLabel: string;
  activities: string[];
  photos: DayPhotoItem[];
  videoCount: number;
}

export function buildDailyPrintEvidenceSection(params: {
  sectionKey: string;
  entries: readonly TraceDailyPrintEvidenceEntry[];
  lang: TraceLang;
}): A4DossierSectionItem | null {
  const { sectionKey, entries, lang } = params;

  const dayMap = new Map<string, GroupedCultivationDay>();
  const dayOrder: GroupedCultivationDay[] = [];

  for (const entry of entries) {
    if (!entry.mediaUrls || entry.mediaUrls.length === 0) continue;
    const rawKey = (entry.entryOn || entry.dateLabel || "").trim() || "unknown";
    let group = dayMap.get(rawKey);
    if (!group) {
      group = {
        dayKey: rawKey,
        dateLabel: entry.dateLabel,
        activities: [],
        photos: [],
        videoCount: 0,
      };
      dayMap.set(rawKey, group);
      dayOrder.push(group);
    }

    const actClean = entry.activityTitle.trim();
    const fullContext = entry.actorOrPlotLabel
      ? `${actClean} (${entry.actorOrPlotLabel})`
      : actClean;
    if (fullContext && !group.activities.includes(fullContext)) {
      group.activities.push(fullContext);
    }

    for (const url of entry.mediaUrls) {
      if (isTraceVideoMediaUrl(url)) {
        group.videoCount += 1;
      } else if (!group.photos.some((p) => p.url === url)) {
        group.photos.push({
          url,
          caption: fullContext,
        });
      }
    }
  }

  if (dayOrder.length === 0) return null;

  const sectionTitle =
    lang === "zh"
      ? "按农事日期排列的现场影像凭证"
      : lang === "en"
        ? "FIELD EVIDENCE PHOTOS BY CULTIVATION DATE"
        : "HÌNH ẢNH MINH CHỨNG THEO NGÀY CANH TÁC";

  const partSuffix = (part: number, total: number) =>
    lang === "zh"
      ? `，第 ${part}/${total} 部分`
      : lang === "en"
        ? `, PART ${part}/${total}`
        : `, PHẦN ${part}/${total}`;

  const metaRight =
    lang === "zh"
      ? `共 ${dayOrder.length} 个农事日`
      : lang === "en"
        ? `${dayOrder.length} cultivation day${dayOrder.length > 1 ? "s" : ""}`
        : `${dayOrder.length} ngày canh tác`;

  const videoOnlyNote =
    lang === "zh"
      ? "农户已于该农事日录制现场视频凭证（视频文件存储于电子档案）。"
      : lang === "en"
        ? "Grower recorded on-site video evidence for this cultivation date (stored in digital dossier)."
        : "Nông hộ đã quay video minh chứng hiện trường cho ngày canh tác này (lưu trữ trên hồ sơ điện tử).";

  const rows: A4DossierTableRowItem[] = [];

  for (const day of dayOrder) {
    const showPerPhotoCaption = day.activities.length > 1;
    const dayPrefix =
      lang === "zh"
        ? `农事日 ${day.dateLabel}`
        : lang === "en"
          ? `Date ${day.dateLabel}`
          : `Ngày ${day.dateLabel}`;
    const summaryTasks = day.activities.join(", ");

    if (day.photos.length === 0) {
      const rightSummary = formatTraceDiaryMediaPrintSummary(0, day.videoCount, lang);
      rows.push({
        key: `${sectionKey}-day-${day.dayKey}-video`,
        node: (
          <tr className="tr-doc-print-day-tr">
            <td className="tr-doc-print-day-td">
              <div className="tr-doc-print-day-head">
                <div className="tr-doc-print-day-title">
                  <strong className="tr-doc-print-day-date is-tabular">{dayPrefix}</strong>
                  {summaryTasks ? (
                    <span className="tr-doc-print-day-tasks">{summaryTasks}</span>
                  ) : null}
                </div>
                <span className="tr-doc-print-day-count is-tabular">{rightSummary}</span>
              </div>
              <div className="tr-doc-print-video-note">{videoOnlyNote}</div>
            </td>
          </tr>
        ),
      });
      continue;
    }

    const totalChunks = Math.ceil(day.photos.length / PHOTOS_PER_PRINT_ROW);
    for (let cIdx = 0; cIdx < totalChunks; cIdx += 1) {
      const chunk = day.photos.slice(
        cIdx * PHOTOS_PER_PRINT_ROW,
        (cIdx + 1) * PHOTOS_PER_PRINT_ROW,
      );
      const contTag =
        cIdx > 0
          ? lang === "zh"
            ? "（续）"
            : lang === "en"
              ? " (cont.)"
              : " (tiếp)"
          : "";
      const rightSummary =
        cIdx === 0
          ? formatTraceDiaryMediaPrintSummary(day.photos.length, day.videoCount, lang)
          : `${cIdx * PHOTOS_PER_PRINT_ROW + 1}-${cIdx * PHOTOS_PER_PRINT_ROW + chunk.length}/${day.photos.length}`;

      rows.push({
        key: `${sectionKey}-day-${day.dayKey}-c${cIdx}`,
        node: (
          <tr className="tr-doc-print-day-tr">
            <td className="tr-doc-print-day-td">
              <div className="tr-doc-print-day-head">
                <div className="tr-doc-print-day-title">
                  <strong className="tr-doc-print-day-date is-tabular">
                    {dayPrefix}
                    {contTag}
                  </strong>
                  {summaryTasks ? (
                    <span className="tr-doc-print-day-tasks">{summaryTasks}</span>
                  ) : null}
                </div>
                <span className="tr-doc-print-day-count is-tabular">{rightSummary}</span>
              </div>
              <div className="tr-doc-print-photo-grid">
                {chunk.map((photo, pIdx) => (
                  <figure
                    key={`${day.dayKey}-${cIdx}-${pIdx}`}
                    className="tr-doc-print-photo-card"
                  >
                    <div className="tr-doc-print-photo-frame">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={photo.url}
                        alt={`${dayPrefix} - ${photo.caption}`}
                        className="tr-doc-print-photo-img"
                        loading="eager"
                        decoding="sync"
                      />
                    </div>
                    {showPerPhotoCaption && photo.caption ? (
                      <figcaption className="tr-doc-print-photo-cap">{photo.caption}</figcaption>
                    ) : null}
                  </figure>
                ))}
              </div>
            </td>
          </tr>
        ),
      });
    }
  }

  return {
    key: sectionKey,
    kind: "table",
    table: {
      sectionClassName: "tr-doc-ledger tr-doc-ext-block tr-doc-print-media-sec",
      ariaLabel: sectionTitle,
      title: sectionTitle,
      partTitleFmt: (part, total) => `${sectionTitle}${partSuffix(part, total)}`,
      metaRight,
      tableClassName: "tr-doc-table is-print-daily-media",
      rows,
    },
  };
}

