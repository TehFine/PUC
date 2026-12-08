"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { IosSpinner } from "@/components/ui/IosSpinner";
import { PublicIcon } from "@/components/ui/PublicIcon";
import {
  extractCooldownFromText,
  onRateLimitHit,
  type ParsedCooldownMessage,
  renderParsedCooldownText,
} from "@/lib/rate-limit-cooldown";
import "./skeleton.css";

export type ToastTone = "success" | "error" | "info" | "exit" | "loading" | "offline";

interface QueuedToast {
  id: number;
  tone: ToastTone;
  message: string;
  ttl: number;
  createdAt: number;
  iconSrc?: string;
  iconColor?: string;
  countdownParsed?: ParsedCooldownMessage;
  countdownUntilMs?: number;
}

interface ToastItem extends QueuedToast {
  shownAt: number;
  leaving: boolean;
  quickExit?: boolean;
}

const MAX_PENDING_QUEUE = 8;
const EXIT_DURATION_MS = 240;
const QUICK_EXIT_DURATION_MS = 180;
const NEXT_TOAST_GAP_MS = 55;
const DEDUPE_WINDOW_MS = 800;
const LOADING_TOAST_ID = -1;
const NETWORK_TOAST_ID = -2;
const LOADING_SHOW_DELAY_MS = 120;
const LOADING_MAX_TTL_MS = 45_000;
const EMPTY_TOASTS: ToastItem[] = [];

let currentItem: ToastItem | null = null;
let pendingQueue: QueuedToast[] = [];
let loadingItem: ToastItem | null = null;
let networkItem: ToastItem | null = null;
let snapshotList: ToastItem[] = EMPTY_TOASTS;
let nextId = 1;
let nextLoaderId = 1;
const activeLoaders = new Map<number, string>();
let loadingShowTimer: number | undefined;
let loadingExitTimer: number | undefined;
let networkExitTimer: number | undefined;
let networkAutoHideTimer: number | undefined;
let autoDismissTimer: number | undefined;
let currentExitTimer: number | undefined;
let nextPopTimer: number | undefined;
let isCurrentPaused = false;
let pauseStartedAt = 0;
let accumulatedPauseMs = 0;
let loadingDismissedManually = false;

const listeners = new Set<() => void>();

/** Chỉ hiển thị tối đa 1 thông báo tại một thời điểm (không bao giờ xếp chồng làm đầy màn hình). */
const rebuildSnapshotAndEmit = () => {
  let activeSingle: ToastItem | null = null;
  if (currentItem) {
    activeSingle = currentItem;
  } else if (pendingQueue.length === 0 && nextPopTimer === undefined) {
    if (networkItem) {
      activeSingle = networkItem;
    } else if (loadingItem) {
      activeSingle = loadingItem;
    }
  }
  snapshotList = activeSingle ? [activeSingle] : EMPTY_TOASTS;
  listeners.forEach((listener) => listener());
};

/** Khi có thông báo mới xếp hàng chờ phía sau, thông báo đang hiện tự rút ngắn thời gian hiển thị để nhường chỗ lần lượt. */
function resolveTargetVisibleMs(item: ToastItem, queuedBehindCount: number): number {
  if (queuedBehindCount <= 0) return item.ttl;
  if (queuedBehindCount === 1) {
    return item.tone === "error" ? 1650 : 1150;
  }
  return item.tone === "error" ? 1300 : 900;
}

function clearCurrentAutoTimer() {
  if (autoDismissTimer !== undefined && typeof window !== "undefined") {
    window.clearTimeout(autoDismissTimer);
    autoDismissTimer = undefined;
  }
}

function popNextQueuedToast() {
  if (typeof window === "undefined") return;
  if (currentItem !== null || nextPopTimer !== undefined) return;
  const next = pendingQueue.shift();
  if (!next) {
    rebuildSnapshotAndEmit();
    return;
  }
  isCurrentPaused = false;
  pauseStartedAt = 0;
  accumulatedPauseMs = 0;
  currentItem = {
    ...next,
    shownAt: Date.now(),
    leaving: false,
    quickExit: false,
  };
  rebuildSnapshotAndEmit();
  scheduleCurrentAutoDismiss();
}

function dismissCurrentToastInternal(quick: boolean) {
  if (typeof window === "undefined") return;
  if (!currentItem || currentItem.leaving) return;
  clearCurrentAutoTimer();

  const useFastExit = quick || pendingQueue.length > 0;
  currentItem = {
    ...currentItem,
    leaving: true,
    quickExit: useFastExit,
  };
  rebuildSnapshotAndEmit();

  if (currentExitTimer !== undefined) {
    window.clearTimeout(currentExitTimer);
  }
  const exitMs = useFastExit ? QUICK_EXIT_DURATION_MS : EXIT_DURATION_MS;
  currentExitTimer = window.setTimeout(() => {
    currentExitTimer = undefined;
    currentItem = null;
    isCurrentPaused = false;
    pauseStartedAt = 0;
    accumulatedPauseMs = 0;

    if (pendingQueue.length > 0) {
      rebuildSnapshotAndEmit();
      if (nextPopTimer !== undefined) {
        window.clearTimeout(nextPopTimer);
      }
      nextPopTimer = window.setTimeout(() => {
        nextPopTimer = undefined;
        popNextQueuedToast();
      }, NEXT_TOAST_GAP_MS);
    } else {
      rebuildSnapshotAndEmit();
    }
  }, exitMs);
}

function scheduleCurrentAutoDismiss() {
  if (typeof window === "undefined") return;
  clearCurrentAutoTimer();
  if (!currentItem || currentItem.leaving || isCurrentPaused) return;

  const targetVisibleMs = resolveTargetVisibleMs(currentItem, pendingQueue.length);
  const elapsedVisible = Math.max(0, Date.now() - currentItem.shownAt - accumulatedPauseMs);
  const remainingMs = Math.max(0, targetVisibleMs - elapsedVisible);

  if (remainingMs <= 20) {
    dismissCurrentToastInternal(pendingQueue.length > 0);
    return;
  }

  autoDismissTimer = window.setTimeout(() => {
    autoDismissTimer = undefined;
    dismissCurrentToastInternal(pendingQueue.length > 0);
  }, remainingMs);
}

function setToastPaused(id: number, paused: boolean) {
  if (typeof window === "undefined") return;
  if (!currentItem || currentItem.id !== id || currentItem.leaving) return;
  if (paused === isCurrentPaused) return;

  const now = Date.now();
  if (paused) {
    isCurrentPaused = true;
    pauseStartedAt = now;
    clearCurrentAutoTimer();
  } else {
    if (pauseStartedAt > 0) {
      accumulatedPauseMs += Math.max(0, now - pauseStartedAt);
    }
    pauseStartedAt = 0;
    isCurrentPaused = false;
    scheduleCurrentAutoDismiss();
  }
}

function currentLoaderMessage(): string {
  let latest = "Đang tải dữ liệu…";
  for (const label of activeLoaders.values()) {
    if (label) latest = label;
  }
  return normalizeToastText(latest) || "Đang tải dữ liệu…";
}

function hideLoadingToastInternal(manual: boolean) {
  if (typeof window === "undefined") return;
  if (loadingShowTimer !== undefined) {
    window.clearTimeout(loadingShowTimer);
    loadingShowTimer = undefined;
  }
  if (manual && activeLoaders.size > 0) {
    loadingDismissedManually = true;
  }
  if (!loadingItem || loadingItem.leaving) return;

  loadingItem = { ...loadingItem, leaving: true };
  rebuildSnapshotAndEmit();

  if (loadingExitTimer !== undefined) {
    window.clearTimeout(loadingExitTimer);
  }
  loadingExitTimer = window.setTimeout(() => {
    loadingExitTimer = undefined;
    loadingItem = null;
    rebuildSnapshotAndEmit();
  }, EXIT_DURATION_MS);
}

function registerActiveLoader(loaderId: number, rawLabel: string) {
  if (typeof window === "undefined") return;
  activeLoaders.set(loaderId, rawLabel);
  if (loadingDismissedManually) return;

  const message = currentLoaderMessage();
  if (loadingExitTimer !== undefined) {
    window.clearTimeout(loadingExitTimer);
    loadingExitTimer = undefined;
  }

  if (loadingItem) {
    if (loadingItem.leaving || loadingItem.message !== message) {
      loadingItem = {
        ...loadingItem,
        message,
        leaving: false,
      };
      rebuildSnapshotAndEmit();
    }
    return;
  }

  if (loadingShowTimer === undefined) {
    loadingShowTimer = window.setTimeout(() => {
      loadingShowTimer = undefined;
      if (activeLoaders.size === 0 || loadingDismissedManually) return;
      const now = Date.now();
      loadingItem = {
        id: LOADING_TOAST_ID,
        tone: "loading",
        message: currentLoaderMessage(),
        ttl: LOADING_MAX_TTL_MS,
        createdAt: now,
        shownAt: now,
        leaving: false,
      };
      rebuildSnapshotAndEmit();
    }, LOADING_SHOW_DELAY_MS);
  }
}

function unregisterActiveLoader(loaderId: number) {
  if (typeof window === "undefined") return;
  activeLoaders.delete(loaderId);
  if (activeLoaders.size === 0) {
    loadingDismissedManually = false;
    hideLoadingToastInternal(false);
    return;
  }
  if (loadingItem && !loadingItem.leaving) {
    const nextMsg = currentLoaderMessage();
    if (nextMsg !== loadingItem.message) {
      loadingItem = { ...loadingItem, message: nextMsg };
      rebuildSnapshotAndEmit();
    }
  }
}

/** Cầu nối tự động đẩy trạng thái "Đang tải dữ liệu…" lên Toast khi khung Skeleton đang hiển thị. */
export function LoadingToastBridge({ label = "Đang tải dữ liệu…" }: { label?: string }) {
  useEffect(() => {
    const loaderId = nextLoaderId++;
    registerActiveLoader(loaderId, label);
    return () => {
      unregisterActiveLoader(loaderId);
    };
  }, [label]);
  return null;
}

function hideNetworkToastInternal() {
  if (typeof window === "undefined") return;
  if (networkAutoHideTimer !== undefined) {
    window.clearTimeout(networkAutoHideTimer);
    networkAutoHideTimer = undefined;
  }
  if (!networkItem || networkItem.leaving) return;
  networkItem = { ...networkItem, leaving: true, quickExit: true };
  rebuildSnapshotAndEmit();

  if (networkExitTimer !== undefined) {
    window.clearTimeout(networkExitTimer);
  }
  networkExitTimer = window.setTimeout(() => {
    networkExitTimer = undefined;
    networkItem = null;
    rebuildSnapshotAndEmit();
  }, QUICK_EXIT_DURATION_MS);
}

/** Đồng bộ thông báo trạng thái mạng (chậm / mất mạng / kết nối lại) vào chung Toast dock. */
export function setNetworkStatusToast(
  state: { kind: "slow" | "offline" | "ok"; text: string } | null,
) {
  if (typeof window === "undefined") return;
  if (!state) {
    hideNetworkToastInternal();
    return;
  }
  if (state.kind === "ok") {
    if (networkAutoHideTimer !== undefined) {
      window.clearTimeout(networkAutoHideTimer);
      networkAutoHideTimer = undefined;
    }
    if (networkExitTimer !== undefined) {
      window.clearTimeout(networkExitTimer);
      networkExitTimer = undefined;
    }
    networkItem = null;
    push("success", state.text, 2600);
    return;
  }
  if (networkExitTimer !== undefined) {
    window.clearTimeout(networkExitTimer);
    networkExitTimer = undefined;
  }
  if (networkAutoHideTimer !== undefined) {
    window.clearTimeout(networkAutoHideTimer);
    networkAutoHideTimer = undefined;
  }
  const now = Date.now();
  const ttl = state.kind === "offline" ? 86_400_000 : 7_000;
  networkItem = {
    id: NETWORK_TOAST_ID,
    tone: state.kind === "offline" ? "offline" : "loading",
    message: normalizeToastText(state.text),
    ttl,
    createdAt: now,
    shownAt: now,
    leaving: false,
  };
  if (state.kind === "slow") {
    networkAutoHideTimer = window.setTimeout(() => {
      networkAutoHideTimer = undefined;
      hideNetworkToastInternal();
    }, ttl);
  }
  rebuildSnapshotAndEmit();
}

export function dismissToast(id: number) {
  if (typeof window === "undefined") return;
  if (id === LOADING_TOAST_ID) {
    hideLoadingToastInternal(true);
    return;
  }
  if (id === NETWORK_TOAST_ID) {
    hideNetworkToastInternal();
    return;
  }
  if (currentItem && currentItem.id === id) {
    dismissCurrentToastInternal(true);
    return;
  }
  pendingQueue = pendingQueue.filter((it) => it.id !== id);
}

function normalizeToastText(raw: string): string {
  const clean = raw.trim().replace(/\s+/g, " ");
  if (clean.endsWith(".") && !clean.endsWith("...")) {
    return clean.slice(0, -1);
  }
  return clean;
}

function push(
  tone: ToastTone,
  rawMessage: string,
  ttl: number,
  options?: { iconSrc?: string; iconColor?: string; untilMs?: number },
) {
  if (typeof window === "undefined") return;
  const message = normalizeToastText(rawMessage);
  if (!message) return;

  const now = Date.now();
  const parsedCooldown = extractCooldownFromText(message);
  const isRateLimitCountdown = Boolean(parsedCooldown?.isRateLimit);
  const resolvedUntilMs =
    isRateLimitCountdown && parsedCooldown
      ? Math.max(options?.untilMs ?? 0, now + parsedCooldown.initialSeconds * 1_000)
      : undefined;
  const effectiveTtl =
    isRateLimitCountdown && parsedCooldown && resolvedUntilMs
      ? parsedCooldown.initialSeconds <= 30
        ? Math.max(ttl, resolvedUntilMs - now + 1_300)
        : Math.max(ttl, 9_500)
      : ttl;

  // Nếu đang hiển thị thông báo đếm ngược giới hạn thao tác, cập nhật trực tiếp tại chỗ thay vì xếp chồng nhiều thông báo
  if (
    isRateLimitCountdown &&
    parsedCooldown &&
    resolvedUntilMs &&
    currentItem &&
    !currentItem.leaving &&
    currentItem.countdownUntilMs !== undefined
  ) {
    pendingQueue = pendingQueue.filter((q) => q.countdownUntilMs === undefined);
    currentItem = {
      ...currentItem,
      tone,
      message,
      ttl: effectiveTtl,
      createdAt: now,
      shownAt: now,
      iconSrc: options?.iconSrc ?? currentItem.iconSrc,
      iconColor: options?.iconColor ?? currentItem.iconColor,
      countdownParsed: parsedCooldown,
      countdownUntilMs: Math.max(currentItem.countdownUntilMs, resolvedUntilMs),
    };
    accumulatedPauseMs = 0;
    if (isCurrentPaused) {
      pauseStartedAt = now;
    }
    rebuildSnapshotAndEmit();
    scheduleCurrentAutoDismiss();
    return;
  }

  if (
    currentItem &&
    !currentItem.leaving &&
    currentItem.tone === tone &&
    currentItem.message === message &&
    now - currentItem.createdAt < DEDUPE_WINDOW_MS
  ) {
    return;
  }
  if (isRateLimitCountdown) {
    pendingQueue = pendingQueue.filter((q) => q.countdownUntilMs === undefined);
  } else if (pendingQueue.some((q) => q.tone === tone && q.message === message)) {
    return;
  }

  const entry: QueuedToast = {
    id: nextId++,
    tone,
    message,
    ttl: effectiveTtl,
    createdAt: now,
    iconSrc: options?.iconSrc,
    iconColor: options?.iconColor,
    countdownParsed: isRateLimitCountdown && parsedCooldown ? parsedCooldown : undefined,
    countdownUntilMs: resolvedUntilMs,
  };

  // Nếu đang trống hoàn toàn thì hiển thị ngay (dọn thẻ loading tạm nếu đang hiện để không chồng 2 thẻ)
  if (currentItem === null && nextPopTimer === undefined) {
    if (loadingShowTimer !== undefined) {
      window.clearTimeout(loadingShowTimer);
      loadingShowTimer = undefined;
    }
    if (loadingExitTimer !== undefined) {
      window.clearTimeout(loadingExitTimer);
      loadingExitTimer = undefined;
    }
    loadingItem = null;
    isCurrentPaused = false;
    pauseStartedAt = 0;
    accumulatedPauseMs = 0;
    currentItem = {
      ...entry,
      shownAt: now,
      leaving: false,
      quickExit: false,
    };
    rebuildSnapshotAndEmit();
    scheduleCurrentAutoDismiss();
    return;
  }

  // Đang có thông báo hiển thị trên màn hình: xếp vào hàng đợi tuần tự và rút ngắn thời gian chờ của thông báo trước đó
  if (pendingQueue.length >= MAX_PENDING_QUEUE) {
    const dropIdx = pendingQueue.findIndex((q) => q.tone !== "error");
    if (dropIdx >= 0) {
      pendingQueue.splice(dropIdx, 1);
    } else {
      pendingQueue.shift();
    }
  }
  pendingQueue.push(entry);
  scheduleCurrentAutoDismiss();
}

/** Thông báo nổi sau mỗi thao tác: trên Mobile thả xuống cỡ banner iPhone ở đỉnh màn hình, trên Laptop hiển thị gọn ở góc dưới bên phải. */
export const toast = {
  success: (message: string) => push("success", message, 3000),
  error: (message: string) => push("error", message, 4800),
  info: (message: string) => push("info", message, 3200),
  exit: (message: string) => push("exit", message, 3000),
  securityWarn: (message: string) =>
    push("error", message, 5200, { iconSrc: "/warning.png", iconColor: "#b91c1c" }),
  diaryNote: (message: string) =>
    push("info", message, 3600, { iconSrc: "/edit.png", iconColor: "#15803d" }),
  diaryConfirm: (message: string) =>
    push("success", message, 3800, { iconSrc: "/confirm.png", iconColor: "#15803d" }),
  plotChanges: (message: string) =>
    push("success", message, 3800, { iconSrc: "/changes.png", iconColor: "#15803d" }),
};

function isMobileToastViewport(): boolean {
  return typeof window !== "undefined" && window.innerWidth <= 768;
}

function ToastCard({ item }: { item: ToastItem }) {
  const [dragOffset, setDragOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const [isSnapping, setIsSnapping] = useState(false);
  const [isHovered, setIsHovered] = useState(false);
  const [isFocused, setIsFocused] = useState(false);
  const [tickNowMs, setTickNowMs] = useState<number>(() => Date.now());

  const isDraggingRef = useRef(false);
  const dragOffsetRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const pointerStartRef = useRef<{ x: number; y: number; time: number; mobile: boolean } | null>(
    null,
  );
  const snapTimerRef = useRef<number | undefined>(undefined);

  const userInteracting = isDragging || isHovered || isFocused;

  useEffect(() => {
    if (!item.countdownUntilMs || !item.countdownParsed) return;
    const until = item.countdownUntilMs;
    const timer = window.setInterval(() => {
      const current = Date.now();
      setTickNowMs(current);
      if (current >= until + 1_500) {
        window.clearInterval(timer);
      }
    }, 1_000);
    return () => window.clearInterval(timer);
  }, [item.countdownUntilMs, item.countdownParsed]);

  useEffect(() => {
    if (item.id <= 0) return;
    setToastPaused(item.id, userInteracting);
    return () => {
      setToastPaused(item.id, false);
    };
  }, [item.id, userInteracting]);

  useEffect(() => {
    if (item.id !== LOADING_TOAST_ID) return;
    if (userInteracting || item.leaving) return;
    const timer = window.setTimeout(() => {
      dismissToast(LOADING_TOAST_ID);
    }, item.ttl);
    return () => window.clearTimeout(timer);
  }, [item.id, item.ttl, item.leaving, userInteracting]);

  useEffect(() => {
    return () => {
      if (snapTimerRef.current !== undefined) {
        window.clearTimeout(snapTimerRef.current);
      }
    };
  }, []);

  const triggerDismiss = useCallback(() => {
    isDraggingRef.current = false;
    setIsDragging(false);
    dismissToast(item.id);
  }, [item.id]);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || item.leaving) return;
    if (snapTimerRef.current !== undefined) {
      window.clearTimeout(snapTimerRef.current);
      snapTimerRef.current = undefined;
    }
    pointerStartRef.current = {
      x: e.clientX,
      y: e.clientY,
      time: performance.now(),
      mobile: isMobileToastViewport(),
    };
    isDraggingRef.current = true;
    setIsDragging(true);
    setIsSnapping(false);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Bỏ qua nếu thiết bị không hỗ trợ pointer capture
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const start = pointerStartRef.current;
    if (!isDraggingRef.current || !start || item.leaving) return;
    const deltaX = e.clientX - start.x;
    const deltaY = e.clientY - start.y;

    let nextX = 0;
    let nextY = 0;
    if (start.mobile) {
      // Mobile (ở đỉnh màn hình): vuốt lên để đóng
      nextY = deltaY < 0 ? deltaY : Math.min(8, deltaY * 0.14);
    } else {
      // Laptop (ở góc dưới bên phải): kéo xuống hoặc sang phải để đóng
      nextX = deltaX > 0 ? deltaX : Math.max(-8, deltaX * 0.12);
      nextY = deltaY > 0 ? deltaY : Math.max(-8, deltaY * 0.12);
    }

    const next = { x: nextX, y: nextY };
    dragOffsetRef.current = next;
    setDragOffset(next);
  };

  const finishGesture = (e: React.PointerEvent<HTMLDivElement>, cancelled: boolean) => {
    if (!isDraggingRef.current) return;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Bỏ qua
    }

    const start = pointerStartRef.current;
    const current = dragOffsetRef.current;
    isDraggingRef.current = false;
    setIsDragging(false);
    pointerStartRef.current = null;

    if (!cancelled && start) {
      const rawDeltaX = e.clientX - start.x;
      const rawDeltaY = e.clientY - start.y;
      const duration = Math.max(1, performance.now() - start.time);
      const velocityX = rawDeltaX / duration;
      const velocityY = rawDeltaY / duration;
      const isTap = Math.abs(rawDeltaX) < 6 && Math.abs(rawDeltaY) < 6 && duration < 350;

      const isDismissSwipe = start.mobile
        ? current.y <= -18 || (rawDeltaY < -8 && velocityY < -0.22)
        : current.y >= 18 ||
        current.x >= 28 ||
        (rawDeltaY > 8 && velocityY > 0.22) ||
        (rawDeltaX > 12 && velocityX > 0.25);

      if (isDismissSwipe || isTap) {
        triggerDismiss();
        return;
      }
    }

    setIsSnapping(true);
    const zero = { x: 0, y: 0 };
    setDragOffset(zero);
    dragOffsetRef.current = zero;
    snapTimerRef.current = window.setTimeout(() => {
      setIsSnapping(false);
    }, 240);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape" || e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      triggerDismiss();
    }
  };

  const dismissDistance =
    dragOffset.y < 0
      ? Math.abs(dragOffset.y)
      : Math.max(0, dragOffset.y, dragOffset.x * 0.75);

  const inlineGestureStyle: React.CSSProperties | undefined = item.leaving
    ? undefined
    : isDragging
      ? {
        transform: `translate3d(${dragOffset.x}px, ${dragOffset.y}px, 0)`,
        opacity: dismissDistance > 0 ? Math.max(0.18, 1 - dismissDistance / 92) : 1,
        transition: "none",
      }
      : isSnapping
        ? {
          transform: "translate3d(0, 0, 0)",
          opacity: 1,
          transition: "transform 0.24s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.18s ease",
        }
        : undefined;

  const hasCountdown = Boolean(item.countdownParsed && item.countdownUntilMs);
  const remainingCooldownSec =
    hasCountdown && item.countdownUntilMs
      ? Math.max(0, Math.ceil((item.countdownUntilMs - tickNowMs) / 1_000))
      : 0;
  const countdownFinished = hasCountdown && remainingCooldownSec <= 0;
  const effectiveTone: ToastTone = countdownFinished ? "success" : item.tone;
  const displayMessage =
    hasCountdown && item.countdownParsed
      ? remainingCooldownSec > 0
        ? renderParsedCooldownText(item.countdownParsed, remainingCooldownSec)
        : "Đã hết thời gian chờ, bạn có thể bấm thao tác lại"
      : item.message;

  const isSpinner = effectiveTone === "loading" || effectiveTone === "offline";
  const iconColor =
    countdownFinished
      ? "#15803d"
      : item.iconColor ??
        (effectiveTone === "error" || effectiveTone === "offline"
          ? "#b91c1c"
          : effectiveTone === "info" || effectiveTone === "loading" || effectiveTone === "exit"
            ? "#14372f"
            : "#15803d");
  const iconSrc =
    countdownFinished
      ? "/accept.png"
      : item.iconSrc ??
        (effectiveTone === "error"
          ? "/icons/alert-triangle.svg"
          : effectiveTone === "exit"
            ? "/logout.png"
            : "/accept.png");

  return (
    <div
      role={effectiveTone === "error" || effectiveTone === "offline" ? "alert" : "status"}
      tabIndex={0}
      aria-label={`${item.message}. Bấm hoặc kéo để đóng.`}
      title="Bấm hoặc kéo để đóng"
      className={`puc-toast is-${effectiveTone}${item.leaving ? " is-leaving" : ""}${
        item.quickExit ? " is-leaving-fast" : ""
      }${isDragging ? " is-dragging" : ""}${isSnapping ? " is-snapping" : ""}`}
      style={inlineGestureStyle}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={(e) => finishGesture(e, false)}
      onPointerCancel={(e) => finishGesture(e, true)}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
      onFocus={() => setIsFocused(true)}
      onBlur={() => setIsFocused(false)}
      onKeyDown={handleKeyDown}
    >
      <span className="puc-toast-icon" aria-hidden="true">
        {isSpinner ? (
          <IosSpinner color={iconColor} />
        ) : (
          <PublicIcon src={iconSrc} color={iconColor} />
        )}
      </span>
      <span className="puc-toast-text">{displayMessage}</span>
    </div>
  );
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
const getSnapshot = () => snapshotList;
const getServerSnapshot = () => EMPTY_TOASTS;

/** Đặt một lần ở layout gốc. */
export function Toaster() {
  useEffect(() => {
    return onRateLimitHit((payload) => {
      push("error", payload.message, 4800, { untilMs: payload.untilMs });
    });
  }, []);

  const list = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  if (list.length === 0) return null;

  return (
    <div
      role="region"
      aria-label="Thông báo hệ thống"
      className="puc-toast-dock"
      aria-live="polite"
      aria-relevant="additions"
    >
      {list.map((item) => (
        <ToastCard key={item.id} item={item} />
      ))}
    </div>
  );
}
