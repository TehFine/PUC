"use client";

import { useState } from "react";
import { isSafeMediaUrl } from "@/utils/url-safety";

export function getHouseholdInitials(name?: string | null): string {
  return (
    (name ?? "")
      .split(/\s+/)
      .filter(Boolean)
      .slice(-2)
      .map((part) => part[0])
      .join("")
      .toUpperCase() || "HD"
  );
}

export default function HouseholdAvatar({
  name,
  avatarUrl,
  bg,
  fg,
}: {
  name: string;
  avatarUrl?: string | null;
  bg: string;
  fg: string;
}) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const safeUrl = isSafeMediaUrl(avatarUrl) && failedUrl !== avatarUrl ? avatarUrl : null;

  return (
    <span
      className="admin-hh-avatar"
      style={safeUrl ? undefined : { background: bg, color: fg }}
      aria-hidden="true"
    >
      {safeUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={safeUrl}
          alt=""
          className="admin-hh-avatar-img"
          loading="lazy"
          decoding="async"
          onError={() => setFailedUrl(safeUrl)}
        />
      ) : (
        getHouseholdInitials(name)
      )}
    </span>
  );
}
