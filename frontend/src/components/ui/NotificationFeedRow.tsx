"use client";

import { type KeyboardEvent, memo, useState } from "react";
import HouseholdAvatar from "@/components/admin/shared/HouseholdAvatar";
import { PublicIcon } from "@/components/ui/PublicIcon";
import { getZoneColor } from "@/components/zones/zone-data";
import {
  isDiaryReminderNotification,
  isFarmerDiaryNotification,
  isPlotMapUpdateNotification,
  isSecurityWarningNotification,
  type NotificationIconMeta,
  resolveNotificationIcon,
} from "@/lib/notification-icons";
import { formatDate } from "@/utils/format";
import { isSafeMediaUrl } from "@/utils/url-safety";

export interface NotificationFeedItemLike {
  id: number;
  kind?: string | null;
  title: string;
  body: string | null;
  link: string | null;
  readAt: string | null;
  createdAt: string;
  householdId?: number | null;
  householdCode?: string | null;
  householdName?: string | null;
  householdAvatarUrl?: string | null;
  actorName?: string | null;
  actorAvatarUrl?: string | null;
  mediaUrl?: string | null;
}

export type NotificationLeadAvatar =
  | {
      kind: "person";
      name: string;
      avatarUrl: string | null;
      bg: string;
      fg: string;
    }
  | {
      kind: "emblem";
      icon: NotificationIconMeta;
    };

export interface NotificationFeedPresentation {
  avatar: NotificationLeadAvatar;
  alertPrefix: string;
  leadText: string;
  leadNoTranslate: boolean;
  messageText: string;
  safeMediaUrl: string | null;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function stripLeadingHouseholdPrefix(raw: string): string {
  return raw.trim().replace(/^hộ\s+/i, "").trim();
}

export function sanitizeNotificationText(raw: string): string {
  return raw
    .replace(/\s+[·•]\s+/g, ", ")
    .replace(/[·•]/g, " ")
    .replace(/\s+[—–]\s+/g, " - ")
    .replace(/[—–]/g, "-")
    .replace(/\s+\+\s+/g, " và ")
    .replace(/\s+/g, " ")
    .trim();
}

export function formatNotificationBodyForFeed(item: NotificationFeedItemLike): string | null {
  if (!item.body) return null;
  const lowerTitle = (item.title || "").toLowerCase();
  const lowerLink = (item.link || "").toLowerCase();
  const rawTrimmed = item.body.trim();
  if (!rawTrimmed) return null;

  if (
    item.kind !== "protocol" &&
    !lowerTitle.includes("nhật ký") &&
    !lowerLink.includes("section=journal") &&
    !lowerLink.includes("spray")
  ) {
    return sanitizeNotificationText(rawTrimmed);
  }

  const createdDate = formatDate(item.createdAt);

  const trailingDateClock = /^(.*?)\s*\((\d{2}\/\d{2}\/\d{4})(?:\s+\d{1,2}:\d{2})?\)\.?$/.exec(rawTrimmed);
  if (trailingDateClock) {
    const [, prefix, workDate] = trailingDateClock;
    const formatted =
      workDate === createdDate
        ? prefix.trim()
        : `${prefix.trim()}, ngày thực hiện ${workDate}`;
    return sanitizeNotificationText(formatted);
  }

  const backdatedClock =
    /^(.*?)\s*\((làm|phun)\s+(\d{2}\/\d{2}\/\d{4}),\s*cập nhật\s+\d{2}\/\d{2}\/\d{4}(?:\s+\d{1,2}:\d{2})?\)\.?$/i.exec(
      rawTrimmed,
    );
  if (backdatedClock) {
    const [, prefix, verb, workDate] = backdatedClock;
    return sanitizeNotificationText(`${prefix.trim()}, ${verb.toLowerCase()} ngày ${workDate}`);
  }

  const staffRecordedClock = /^(.*?)\s*\(([^()]+?),\s*(\d{2}\/\d{2}\/\d{4})(?:\s+\d{1,2}:\d{2})?\)\.?$/.exec(
    rawTrimmed,
  );
  if (staffRecordedClock) {
    const [, prefix, recorderLabel, workDate] = staffRecordedClock;
    const formatted =
      workDate === createdDate
        ? `${prefix.trim()}, ${recorderLabel.trim()}`
        : `${prefix.trim()}, ${recorderLabel.trim()}, ngày ${workDate}`;
    return sanitizeNotificationText(formatted);
  }

  return sanitizeNotificationText(rawTrimmed);
}

function canExtractAdminHouseholdActor(item: NotificationFeedItemLike): boolean {
  if (isSecurityWarningNotification(item) || isPlotMapUpdateNotification(item)) {
    return false;
  }
  const link = (item.link || "").toLowerCase();
  if (
    link.includes("sub=trace-requests") ||
    link.includes("section=news") ||
    link.includes("section=catalog") ||
    link.startsWith("/trace/")
  ) {
    return false;
  }
  if (item.householdName && item.householdName.trim().length > 0) {
    return true;
  }
  const title = (item.title || "").toLowerCase();
  return (
    isFarmerDiaryNotification(item) ||
    isDiaryReminderNotification(item) ||
    item.kind === "protocol" ||
    item.kind === "harvest" ||
    item.kind === "violation" ||
    link.includes("section=journal") ||
    link.includes("section=spray") ||
    link.includes("sub=spray") ||
    link.includes("section=harvest") ||
    title.includes("nhật ký canh tác") ||
    title.includes("nhật ký phun thuốc") ||
    title.includes("khai báo thu hái") ||
    title.includes("đã phản hồi vi phạm")
  );
}

function extractFallbackHouseholdName(displayTitle: string, bodyText: string | null): string {
  const leadVerbMatch =
    /^(?:hộ\s+)?(.+?)\s+(?:mới cập nhật|vừa xóa|vừa cập nhật|đã phản hồi|khai báo thu hái|đã rút khai báo|trễ\s+\d+\s+ngày)\b/i.exec(
      displayTitle,
    );
  if (leadVerbMatch?.[1]) {
    return stripLeadingHouseholdPrefix(leadVerbMatch[1]);
  }
  const alertMatch =
    /^(?:cảnh báo|lưu ý)[^:]*:\s*(?:hộ\s+)?(.+?)\s+(?:khai báo|phun thuốc|ghi nhận|thực hiện|-)\b/i.exec(
      displayTitle,
    );
  if (alertMatch?.[1]) {
    return stripLeadingHouseholdPrefix(alertMatch[1]);
  }
  const parenMatch = /\(([^()]+)\)\s+đã hoàn tất quy trình/i.exec(displayTitle);
  if (parenMatch?.[1]) {
    return stripLeadingHouseholdPrefix(parenMatch[1]);
  }
  if (bodyText) {
    const bodyHouseholdMatch = /^hộ\s+(.+?)\s+(?:khai báo|phun thuốc|ghi nhận)\b/i.exec(bodyText);
    if (bodyHouseholdMatch?.[1]) {
      return stripLeadingHouseholdPrefix(bodyHouseholdMatch[1]);
    }
  }
  return "";
}

function ensureTerminalPeriod(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return "";
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

export function resolveNotificationFeedPresentation(
  item: NotificationFeedItemLike,
  options: {
    viewer: "admin" | "portal";
    redundantCategoryPrefix?: string;
  },
): NotificationFeedPresentation {
  const notifIcon = resolveNotificationIcon(item);
  const rawTitle = sanitizeNotificationText(item.title || "");
  const prefixCandidate = options.redundantCategoryPrefix
    ? `${options.redundantCategoryPrefix.trim()}:`
    : "";
  const displayTitle =
    prefixCandidate &&
    rawTitle.toLowerCase().startsWith(prefixCandidate.toLowerCase()) &&
    rawTitle.length > prefixCandidate.length
      ? rawTitle.slice(prefixCandidate.length).trim()
      : rawTitle;

  const bodyText = formatNotificationBodyForFeed(item);
  const safeMediaUrl = isSafeMediaUrl(item.mediaUrl) ? item.mediaUrl!.trim() : null;

  if (options.viewer === "admin" && canExtractAdminHouseholdActor(item)) {
    const cleanHouseholdName = item.householdName
      ? stripLeadingHouseholdPrefix(item.householdName)
      : extractFallbackHouseholdName(displayTitle, bodyText);

    if (cleanHouseholdName) {
      const plotMatch = /\bthửa\s+([A-Za-z0-9_-]+)/i.exec(`${item.title} ${item.body ?? ""}`);
      const zc = getZoneColor(item.householdCode || plotMatch?.[1] || cleanHouseholdName);

      const namePattern = new RegExp(`^(?:hộ\\s+)?${escapeRegExp(cleanHouseholdName)}\\b\\s*(?:[-,:]\\s*)?`, "i");
      const alertPrefixPattern = new RegExp(
        `^((?:cảnh báo|lưu ý)[^:]*:\\s*)(?:hộ\\s+)?${escapeRegExp(cleanHouseholdName)}\\b\\s*(?:[-,:]\\s*)?`,
        "i",
      );

      let alertPrefix = "";
      let actionPart = displayTitle;

      if (namePattern.test(actionPart)) {
        actionPart = actionPart.replace(namePattern, "").trim();
      } else {
        const alertMatched = alertPrefixPattern.exec(actionPart);
        if (alertMatched) {
          alertPrefix = `${alertMatched[1].trim()} `;
          actionPart = actionPart.slice(alertMatched[0].length).trim();
        }
      }

      let cleanBody = bodyText ? bodyText.trim() : "";
      if (cleanBody) {
        const redundantBodyLead = new RegExp(
          `^(?:hộ\\s+)?${escapeRegExp(cleanHouseholdName)}\\b(?:\\s*[-,:]\\s*|\\s+-\\s+[^-,:]+\\s*-\\s*)?`,
          "i",
        );
        cleanBody = cleanBody.replace(redundantBodyLead, "").trim();
      }

      const normalizedAction = actionPart.replace(/[.!?]+$/, "").trim();
      const normalizedBody = cleanBody.replace(/[.]+$/, "").trim();

      let messageText = "";
      if (normalizedAction && normalizedBody) {
        const sep = /[:!?]$/.test(normalizedAction) ? " " : ": ";
        messageText = ensureTerminalPeriod(`${normalizedAction}${sep}${normalizedBody}`);
      } else if (normalizedAction) {
        messageText = ensureTerminalPeriod(normalizedAction);
      } else if (normalizedBody) {
        messageText = ensureTerminalPeriod(normalizedBody);
      }

      return {
        avatar: {
          kind: "person",
          name: cleanHouseholdName,
          avatarUrl: item.householdAvatarUrl ?? item.actorAvatarUrl ?? null,
          bg: zc.gradient,
          fg: zc.onGradient,
        },
        alertPrefix,
        leadText: cleanHouseholdName,
        leadNoTranslate: true,
        messageText,
        safeMediaUrl,
      };
    }
  }

  let avatar: NotificationLeadAvatar;
  const cleanActorName = (item.actorName || "").trim();
  if (
    !isSecurityWarningNotification(item) &&
    !isPlotMapUpdateNotification(item) &&
    (cleanActorName.length > 0 || isSafeMediaUrl(item.actorAvatarUrl))
  ) {
    const fallbackName = cleanActorName || "HTX";
    const zc = getZoneColor(fallbackName);
    avatar = {
      kind: "person",
      name: fallbackName,
      avatarUrl: item.actorAvatarUrl ?? null,
      bg: zc.gradient,
      fg: zc.onGradient,
    };
  } else {
    avatar = {
      kind: "emblem",
      icon: notifIcon,
    };
  }

  const cleanBody = bodyText ? bodyText.trim() : "";
  const hasDistinctBody =
    cleanBody.length > 0 && cleanBody.toLowerCase() !== displayTitle.toLowerCase();

  return {
    avatar,
    alertPrefix: "",
    leadText: hasDistinctBody ? ensureTerminalPeriod(displayTitle) : ensureTerminalPeriod(displayTitle),
    leadNoTranslate: false,
    messageText: hasDistinctBody ? ensureTerminalPeriod(cleanBody) : "",
    safeMediaUrl,
  };
}

export function NotificationDetailAvatarBadge({ avatar }: { avatar: NotificationLeadAvatar }) {
  if (avatar.kind === "person") {
    return (
      <span className="notif-detail-avatar" aria-hidden="true">
        <HouseholdAvatar
          name={avatar.name}
          avatarUrl={avatar.avatarUrl}
          bg={avatar.bg}
          fg={avatar.fg}
        />
      </span>
    );
  }
  return (
    <PublicIcon
      src={avatar.icon.src}
      size={avatar.icon.detailSize ?? 19}
      color={avatar.icon.color}
      aria-hidden="true"
    />
  );
}

export function NotificationDetailMedia({ mediaUrl }: { mediaUrl?: string | null }) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const safeUrl = isSafeMediaUrl(mediaUrl) && failedUrl !== mediaUrl ? mediaUrl!.trim() : null;
  if (!safeUrl) return null;

  return (
    <div className="notif-detail-media-wrap">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={safeUrl}
        alt=""
        className="notif-detail-media-img"
        loading="lazy"
        decoding="async"
        onError={() => setFailedUrl(safeUrl)}
      />
    </div>
  );
}

export const NotificationFeedRow = memo(function NotificationFeedRow({
  as = "button",
  presentation,
  timeLabel,
  isRead,
  isSecurity,
  extraClassName = "",
  onSelect,
}: {
  as?: "button" | "li";
  presentation: NotificationFeedPresentation;
  timeLabel: string;
  isRead: boolean;
  isSecurity: boolean;
  extraClassName?: string;
  onSelect: () => void;
}) {
  const [failedMediaUrl, setFailedMediaUrl] = useState<string | null>(null);
  const activeThumbUrl =
    presentation.safeMediaUrl && failedMediaUrl !== presentation.safeMediaUrl
      ? presentation.safeMediaUrl
      : null;

  const rowClassName = [
    "notif-ig-row",
    isRead ? "is-read" : "is-unread",
    isSecurity ? "is-security is-system" : "",
    extraClassName,
  ]
    .filter(Boolean)
    .join(" ");

  const innerContent = (
    <>
      <span className="notif-ig-avatar-slot" aria-hidden="true">
        {presentation.avatar.kind === "person" ? (
          <HouseholdAvatar
            name={presentation.avatar.name}
            avatarUrl={presentation.avatar.avatarUrl}
            bg={presentation.avatar.bg}
            fg={presentation.avatar.fg}
          />
        ) : (
          <span
            className={`notif-ig-emblem-circle${
              presentation.avatar.icon.isIllustration ? " is-illustration" : ""
            }`}
          >
            <PublicIcon
              src={presentation.avatar.icon.src}
              size={presentation.avatar.icon.isIllustration ? 34 : 24}
              color={presentation.avatar.icon.color}
              className="notif-ig-emblem-icon"
            />
          </span>
        )}
      </span>

      <span className="notif-ig-body">
        <span className="notif-ig-copy">
          {presentation.alertPrefix ? (
            <span className="notif-ig-alert-prefix">{presentation.alertPrefix}</span>
          ) : null}
          <strong
            className="notif-ig-lead"
            data-no-translate={presentation.leadNoTranslate ? "true" : undefined}
          >
            {presentation.leadText}
          </strong>
          {presentation.messageText ? ` ${presentation.messageText}` : ""}
          {timeLabel ? (
            <>
              {" "}
              <span className="notif-ig-time" data-no-translate="true">
                {timeLabel}
              </span>
            </>
          ) : null}
        </span>
      </span>

      {activeThumbUrl ? (
        <span className="notif-ig-thumb" aria-hidden="true">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={activeThumbUrl}
            alt=""
            width={44}
            height={56}
            loading="lazy"
            decoding="async"
            className="notif-ig-thumb-img"
            onError={() => setFailedMediaUrl(activeThumbUrl)}
          />
        </span>
      ) : null}
    </>
  );

  if (as === "li") {
    const handleKeyDown = (e: KeyboardEvent<HTMLLIElement>) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        onSelect();
      }
    };
    return (
      <li
        className={rowClassName}
        role="button"
        tabIndex={0}
        onClick={onSelect}
        onKeyDown={handleKeyDown}
      >
        {innerContent}
      </li>
    );
  }

  return (
    <button type="button" className={rowClassName} onClick={onSelect}>
      {innerContent}
    </button>
  );
});

