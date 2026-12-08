"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";

export interface ParsedCooldownMessage {
  initialSeconds: number;
  prefix: string;
  connector: string;
  suffix: string;
  isRateLimit: boolean;
}

export interface RateLimitHitPayload {
  method: string;
  path: string;
  retryAfterSeconds: number;
  message: string;
  untilMs: number;
}

const RATE_LIMIT_HINT_RE =
  /quá nhanh|thử lại sau|bấm lại|thực hiện lại|tạm khóa|tạm thời bị khóa|quá nhiều lần|giới hạn/i;

const MIN_SEC_PATTERN =
  /^(.*?\b)(sau\s+khoảng\s+|sau\s+|chờ\s+|còn\s+|tạm\s+khóa(?:\s+truy\s+cập)?\s+|khóa\s+truy\s+cập\s+)(\d+)\s*phút\s+(\d+)\s*giây(.*)$/i;

const SEC_ONLY_PATTERN =
  /^(.*?\b)(sau\s+|chờ\s+|còn\s+)(\d+)\s*giây(.*)$/i;

const MIN_ONLY_PATTERN =
  /^(.*?\b)(sau\s+khoảng\s+|sau\s+|chờ\s+|còn\s+|tạm\s+khóa(?:\s+truy\s+cập)?\s+|khóa\s+truy\s+cập\s+)(\d+)\s*phút(?!\s*\d+\s*giây)(.*)$/i;

export function formatCountdownVi(seconds: number): string {
  const safe = Math.max(1, Math.ceil(seconds));
  if (safe >= 60) {
    const mins = Math.floor(safe / 60);
    const secs = safe % 60;
    return `${mins} phút ${String(secs).padStart(2, "0")} giây`;
  }
  return `${safe} giây`;
}

export function formatShortCountdownVi(seconds: number): string {
  return formatCountdownVi(seconds);
}

function normalizeConnector(rawConnector: string): string {
  return rawConnector.replace(/sau\s+khoảng\s+/i, (m) =>
    m[0] === "S" ? "Sau " : "sau ",
  );
}

export function extractCooldownFromText(
  rawText: string | null | undefined,
): ParsedCooldownMessage | null {
  if (!rawText || typeof rawText !== "string") return null;
  const text = rawText.trim();
  if (!text) return null;

  const minSecMatch = MIN_SEC_PATTERN.exec(text);
  if (minSecMatch) {
    const mins = Number(minSecMatch[3]);
    const secs = Number(minSecMatch[4]);
    const total = mins * 60 + secs;
    if (Number.isFinite(total) && total > 0 && total <= 86_400) {
      return {
        initialSeconds: total,
        prefix: minSecMatch[1] ?? "",
        connector: normalizeConnector(minSecMatch[2] ?? ""),
        suffix: minSecMatch[5] ?? "",
        isRateLimit: RATE_LIMIT_HINT_RE.test(text),
      };
    }
  }

  const secMatch = SEC_ONLY_PATTERN.exec(text);
  if (secMatch) {
    const secs = Number(secMatch[3]);
    if (Number.isFinite(secs) && secs > 0 && secs <= 86_400) {
      return {
        initialSeconds: secs,
        prefix: secMatch[1] ?? "",
        connector: normalizeConnector(secMatch[2] ?? ""),
        suffix: secMatch[4] ?? "",
        isRateLimit: RATE_LIMIT_HINT_RE.test(text),
      };
    }
  }

  const minOnlyMatch = MIN_ONLY_PATTERN.exec(text);
  if (minOnlyMatch && RATE_LIMIT_HINT_RE.test(text)) {
    const mins = Number(minOnlyMatch[3]);
    const total = mins * 60;
    if (Number.isFinite(total) && total > 0 && total <= 86_400) {
      return {
        initialSeconds: total,
        prefix: minOnlyMatch[1] ?? "",
        connector: normalizeConnector(minOnlyMatch[2] ?? ""),
        suffix: minOnlyMatch[4] ?? "",
        isRateLimit: true,
      };
    }
  }

  return null;
}

export function renderParsedCooldownText(
  parsed: ParsedCooldownMessage,
  remainingSeconds: number,
): string {
  return `${parsed.prefix}${parsed.connector}${formatCountdownVi(remainingSeconds)}${parsed.suffix}`;
}

/* ──────────────────────────── Kho Theo dõi Đếm ngược Toàn cục (0 CPU khi nhàn rỗi) ──────────────────────────── */

const endpointDeadlines = new Map<string, number>();
let globalMutatingUntilMs = 0;
let sharedTickTimer: number | undefined;
const storeListeners = new Set<() => void>();
const hitListeners = new Set<(payload: RateLimitHitPayload) => void>();

function cleanEndpointPath(path: string): string {
  return (path.split("?")[0] || "/").trim();
}

function emitStoreChange(): void {
  storeListeners.forEach((fn) => fn());
}

function pruneExpiredDeadlines(now: number): boolean {
  let hasActive = false;
  for (const [key, until] of endpointDeadlines) {
    if (until <= now) {
      endpointDeadlines.delete(key);
    } else {
      hasActive = true;
    }
  }
  if (globalMutatingUntilMs > now) {
    hasActive = true;
  } else if (globalMutatingUntilMs !== 0) {
    globalMutatingUntilMs = 0;
  }
  return hasActive;
}

function ensureSharedTicker(): void {
  if (typeof window === "undefined" || sharedTickTimer !== undefined) return;
  sharedTickTimer = window.setInterval(() => {
    const stillActive = pruneExpiredDeadlines(Date.now());
    emitStoreChange();
    if (!stillActive && sharedTickTimer !== undefined) {
      window.clearInterval(sharedTickTimer);
      sharedTickTimer = undefined;
    }
  }, 1_000);
}

export function recordRateLimitCooldown(input: {
  method: string;
  path: string;
  retryAfterSeconds: number;
  message: string;
  notifyToast?: boolean;
}): void {
  if (typeof window === "undefined") return;
  const safeSeconds = Math.max(1, Math.ceil(input.retryAfterSeconds));
  const now = Date.now();
  const untilMs = now + safeSeconds * 1_000;
  const normMethod = (input.method || "GET").toUpperCase();
  const cleanPath = cleanEndpointPath(input.path);
  const key = `${normMethod}:${cleanPath}`;

  const prev = endpointDeadlines.get(key) ?? 0;
  if (untilMs > prev) {
    endpointDeadlines.set(key, untilMs);
  }
  const isMutating = normMethod !== "GET" && normMethod !== "HEAD" && normMethod !== "OPTIONS";
  if (isMutating && !cleanPath.startsWith("/auth/")) {
    globalMutatingUntilMs = Math.max(globalMutatingUntilMs, untilMs);
  }

  ensureSharedTicker();
  emitStoreChange();

  if (input.notifyToast !== false) {
    const payload: RateLimitHitPayload = {
      method: normMethod,
      path: cleanPath,
      retryAfterSeconds: safeSeconds,
      message: input.message,
      untilMs,
    };
    hitListeners.forEach((fn) => fn(payload));
  }
}

export function onRateLimitHit(listener: (payload: RateLimitHitPayload) => void): () => void {
  hitListeners.add(listener);
  return () => {
    hitListeners.delete(listener);
  };
}

function subscribeCooldownStore(listener: () => void): () => void {
  storeListeners.add(listener);
  return () => {
    storeListeners.delete(listener);
  };
}

function getGlobalMutatingCooldownSnapshot(): number {
  if (globalMutatingUntilMs <= 0) return 0;
  const remain = Math.ceil((globalMutatingUntilMs - Date.now()) / 1_000);
  return remain > 0 ? remain : 0;
}

function getZeroServerSnapshot(): number {
  return 0;
}

export function useActiveWriteCooldownSeconds(): number {
  return useSyncExternalStore(
    subscribeCooldownStore,
    getGlobalMutatingCooldownSnapshot,
    getZeroServerSnapshot,
  );
}

export function useEndpointCooldownSeconds(method: string, path: string | null): number {
  const key = path ? `${method.toUpperCase()}:${cleanEndpointPath(path)}` : null;
  return useSyncExternalStore(
    subscribeCooldownStore,
    () => {
      if (!key) return 0;
      const until = endpointDeadlines.get(key) ?? 0;
      if (until <= 0) return 0;
      const remain = Math.ceil((until - Date.now()) / 1_000);
      return remain > 0 ? remain : 0;
    },
    getZeroServerSnapshot,
  );
}

/* ──────────────────────────── Hook Đếm ngược Trực tiếp cho Thông báo Lỗi & Nút Bấm ──────────────────────────── */

export function useLiveCountdownText(rawMessage: string | null | undefined): {
  displayMessage: string | null;
  remainingSeconds: number;
  isRateLimit: boolean;
  isExpired: boolean;
} {
  const normalizedRaw = rawMessage?.trim() ? rawMessage : null;
  const parsed = useMemo(() => extractCooldownFromText(normalizedRaw), [normalizedRaw]);
  const [tickState, setTickState] = useState<{ raw: string | null; elapsed: number }>({
    raw: null,
    elapsed: 0,
  });

  useEffect(() => {
    if (!normalizedRaw || !parsed) return;
    const startedAt = Date.now();
    const timer = window.setInterval(() => {
      const elapsedSec = Math.max(1, Math.floor((Date.now() - startedAt) / 1_000));
      setTickState({ raw: normalizedRaw, elapsed: elapsedSec });
      if (elapsedSec >= parsed.initialSeconds) {
        window.clearInterval(timer);
      }
    }, 1_000);
    return () => window.clearInterval(timer);
  }, [normalizedRaw, parsed]);

  if (!normalizedRaw) {
    return {
      displayMessage: null,
      remainingSeconds: 0,
      isRateLimit: false,
      isExpired: false,
    };
  }

  if (!parsed) {
    return {
      displayMessage: normalizedRaw,
      remainingSeconds: 0,
      isRateLimit: false,
      isExpired: false,
    };
  }

  const elapsedSeconds = tickState.raw === normalizedRaw ? tickState.elapsed : 0;
  const remainingSeconds = Math.max(0, parsed.initialSeconds - elapsedSeconds);
  if (remainingSeconds <= 0) {
    return {
      displayMessage: parsed.isRateLimit ? null : normalizedRaw,
      remainingSeconds: 0,
      isRateLimit: parsed.isRateLimit,
      isExpired: true,
    };
  }

  return {
    displayMessage: renderParsedCooldownText(parsed, remainingSeconds),
    remainingSeconds,
    isRateLimit: parsed.isRateLimit,
    isExpired: false,
  };
}

