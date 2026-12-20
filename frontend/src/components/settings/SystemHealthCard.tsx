"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { RefreshIcon } from "@/components/ui/PublicIcon";
import { toast } from "@/components/ui/Toast";
import { checkSystemHealth } from "@/lib/system-alert";
import type { HealthCheckResponse } from "@/types/notifications";
import { formatDate } from "@/utils/format";

interface LiveHealthState {
  phase: "checking" | "healthy" | "db_down" | "unreachable" | "offline";
  apiLatencyMs: number | null;
  dbLatencyMs: number | null;
  checkedAt: string | null;
}

export default function SystemHealthCard() {
  const [liveHealth, setLiveHealth] = useState<LiveHealthState>({
    phase: "checking",
    apiLatencyMs: null,
    dbLatencyMs: null,
    checkedAt: null,
  });
  const checkingRef = useRef(false);

  const runLiveHealthProbe = useCallback(async (manual: boolean) => {
    if (checkingRef.current) return;
    checkingRef.current = true;
    if (manual) {
      setLiveHealth((prev) => ({ ...prev, phase: "checking" }));
    }

    const startedAt = performance.now();
    const minVisualDelay = manual
      ? new Promise<void>((r) => window.setTimeout(r, 240))
      : Promise.resolve();

    try {
      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        await minVisualDelay;
        setLiveHealth({
          phase: "offline",
          apiLatencyMs: null,
          dbLatencyMs: null,
          checkedAt: new Date().toISOString(),
        });
        if (manual) {
          toast.error("Thiết bị hiện đang ngoại tuyến. Vui lòng kiểm tra kết nối mạng.");
        }
        return;
      }

      const signal =
        typeof AbortSignal !== "undefined" && "timeout" in AbortSignal
          ? AbortSignal.timeout(6000)
          : undefined;
      const res = await fetch("/api/health", {
        method: "GET",
        cache: "no-store",
        credentials: "same-origin",
        signal,
      });
      const roundTripMs = Math.max(1, Math.round(performance.now() - startedAt));
      const payload = (await res.json().catch(() => null)) as HealthCheckResponse | null;
      await minVisualDelay;

      const checkedAt = payload?.checkedAt ?? new Date().toISOString();

      if (res.ok && payload?.status === "ok" && payload.database === "up") {
        const dbMs = payload.dbLatencyMs ?? null;
        setLiveHealth({
          phase: "healthy",
          apiLatencyMs: roundTripMs,
          dbLatencyMs: dbMs,
          checkedAt,
        });
        void checkSystemHealth();
        if (manual) {
          toast.success(
            dbMs !== null
              ? `Máy chủ (${roundTripMs} ms) và CSDL (${dbMs} ms) ổn định`
              : `Máy chủ phản hồi ổn định (${roundTripMs} ms)`,
          );
        }
        return;
      }

      if (res.status === 503 || payload?.database === "down") {
        setLiveHealth({
          phase: "db_down",
          apiLatencyMs: roundTripMs,
          dbLatencyMs: null,
          checkedAt,
        });
        void checkSystemHealth();
        if (manual) {
          toast.error("Máy chủ phản hồi nhưng kết nối cơ sở dữ liệu đang bị gián đoạn.");
        }
        return;
      }

      setLiveHealth({
        phase: "unreachable",
        apiLatencyMs: null,
        dbLatencyMs: null,
        checkedAt,
      });
      void checkSystemHealth();
      if (manual) {
        toast.error(`Máy chủ trả mã lỗi ${res.status}. Vui lòng kiểm tra lại dịch vụ.`);
      }
    } catch {
      await minVisualDelay;
      const isOfflineNow = typeof navigator !== "undefined" && navigator.onLine === false;
      setLiveHealth({
        phase: isOfflineNow ? "offline" : "unreachable",
        apiLatencyMs: null,
        dbLatencyMs: null,
        checkedAt: new Date().toISOString(),
      });
      void checkSystemHealth();
      if (manual) {
        toast.error(
          isOfflineNow
            ? "Thiết bị hiện đang mất kết nối mạng."
            : "Không kết nối được tới máy chủ ứng dụng.",
        );
      }
    } finally {
      checkingRef.current = false;
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void runLiveHealthProbe(false);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [runLiveHealthProbe]);

  const isChecking = liveHealth.phase === "checking";
  const isHealthy = liveHealth.phase === "healthy";

  return (
    <section
      className="card"
      aria-label="Trạng thái kết nối hệ thống"
      style={{
        marginBottom: 16,
        padding: "14px 18px",
        display: "flex",
        flexWrap: "wrap",
        alignItems: "center",
        justifyContent: "space-between",
        gap: "10px 16px",
      }}
    >
      <div style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 0 }}>
        <div
          style={{
            fontWeight: 700,
            fontSize: 14.5,
            lineHeight: 1.3,
            color: isChecking ? "#0f172a" : isHealthy ? "#14372f" : "#b91c1c",
          }}
        >
          {isChecking
            ? "Đang kiểm tra kết nối…"
            : isHealthy
              ? "Hệ thống ổn định"
              : liveHealth.phase === "db_down"
                ? "Lỗi kết nối dữ liệu"
                : liveHealth.phase === "offline"
                  ? "Mất kết nối mạng"
                  : "Mất kết nối máy chủ"}
        </div>
        {liveHealth.checkedAt && (
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              gap: "4px 14px",
              fontSize: 12.5,
              color: "#5f6d66",
              fontVariantNumeric: "tabular-nums",
            }}
          >
            <span>
              Kiểm tra lúc:{" "}
              <strong style={{ color: "#14372f" }}>
                {new Date(liveHealth.checkedAt).toLocaleTimeString("vi-VN", {
                  hour: "2-digit",
                  minute: "2-digit",
                  second: "2-digit",
                })}{" "}
                ngày {formatDate(liveHealth.checkedAt)}
              </strong>
            </span>
            {liveHealth.apiLatencyMs !== null && (
              <span>
                Máy chủ: <strong style={{ color: "#14372f" }}>{liveHealth.apiLatencyMs} ms</strong>
              </span>
            )}
            {liveHealth.dbLatencyMs !== null && (
              <span>
                Cơ sở dữ liệu:{" "}
                <strong style={{ color: "#14372f" }}>{liveHealth.dbLatencyMs} ms</strong>
              </span>
            )}
          </div>
        )}
      </div>

      <button
        type="button"
        className="btn btn-outline btn-sm"
        disabled={isChecking}
        onClick={() => void runLiveHealthProbe(true)}
      >
        <RefreshIcon size={14} aria-hidden="true" />
        <span>{isChecking ? "Đang kiểm tra…" : "Kiểm tra lại"}</span>
      </button>
    </section>
  );
}

