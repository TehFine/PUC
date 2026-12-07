"use client";

import { useEffect, useRef } from "react";
import { useAuth } from "@/components/auth/AuthProvider";
import { toast } from "@/components/ui/Toast";
import { invalidateQueries, NOTIFICATIONS_PATH } from "@/hooks/use-portal";
import { api } from "@/lib/api-client";
import { isRealtimeStreamConnected } from "@/lib/realtime-notifications";

const LOCAL_TOAST_COOLDOWN_MS = 4_000;
const REQUEST_COOLDOWN_MS = 60_000;

function isDevToolsShortcut(event: KeyboardEvent): boolean {
  if (event.key === "F12" || event.keyCode === 123) {
    return true;
  }
  const upperKey = typeof event.key === "string" ? event.key.toUpperCase() : "";
  if (upperKey !== "I" && upperKey !== "J" && upperKey !== "C") {
    return false;
  }
  const isWinLinuxDevTools = event.ctrlKey && event.shiftKey && !event.altKey && !event.metaKey;
  const isMacDevTools = event.metaKey && event.altKey && !event.ctrlKey;
  return isWinLinuxDevTools || isMacDevTools;
}

function emitConsoleSelfXssWarning(): void {
  try {
    // Cảnh báo trực tiếp trên tab Console khi mở F12 để ngăn tấn công Self-XSS đánh cắp cookie/token
    console.warn(
      "%cCẢNH BÁO BẢO MẬT HTX CƯ NÉ\n%cTuyệt đối không sao chép cookie, token hoặc dán bất kỳ đoạn mã lạ nào vào cửa sổ này để tránh bị chiếm quyền tài khoản.",
      "color:#b91c1c;font-size:18px;font-weight:700;",
      "color:#14372f;font-size:13px;font-weight:600;",
    );
  } catch {
    // Bỏ qua nếu môi trường chặn console
  }
}

export default function DevToolsSecurityGuard() {
  const { status, session } = useAuth();
  const statusRef = useRef(status);
  const roleRef = useRef<string | null>(session?.user.role ?? null);
  const userIdRef = useRef<number | null>(session?.user.id ?? null);
  const lastLocalToastAtRef = useRef(0);
  const lastServerReportAtRef = useRef(0);

  useEffect(() => {
    statusRef.current = status;
    roleRef.current = session?.user.role ?? null;
    const nextUserId = session?.user.id ?? null;
    if (userIdRef.current !== nextUserId) {
      userIdRef.current = nextUserId;
      lastServerReportAtRef.current = 0;
    }
  }, [status, session?.user.id, session?.user.role]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.repeat || !isDevToolsShortcut(event)) return;

      emitConsoleSelfXssWarning();

      const now = Date.now();
      if (statusRef.current !== "authenticated") {
        if (now - lastLocalToastAtRef.current >= LOCAL_TOAST_COOLDOWN_MS) {
          lastLocalToastAtRef.current = now;
          toast.securityWarn(
            "Cảnh báo bảo mật: Không sao chép cookie, token hoặc dán mã lạ vào công cụ F12",
          );
        }
        return;
      }

      if (now - lastServerReportAtRef.current < REQUEST_COOLDOWN_MS) {
        if (now - lastLocalToastAtRef.current >= LOCAL_TOAST_COOLDOWN_MS) {
          lastLocalToastAtRef.current = now;
          toast.securityWarn(
            "Cảnh báo bảo mật: Tuyệt đối không sao chép cookie hoặc token phiên trong F12",
          );
        }
        return;
      }

      lastServerReportAtRef.current = now;
      const currentPath = typeof window !== "undefined" ? window.location.pathname : "/";
      void api
        .post<{ ok: boolean; alerted: boolean }>("/auth/security-event", {
          event: "devtools_f12",
          path: currentPath,
        })
        .then((res) => {
          invalidateQueries(NOTIFICATIONS_PATH);
          if (!res?.alerted || !isRealtimeStreamConnected()) {
            const doneNow = Date.now();
            if (doneNow - lastLocalToastAtRef.current >= LOCAL_TOAST_COOLDOWN_MS) {
              lastLocalToastAtRef.current = doneNow;
              toast.securityWarn(
                roleRef.current === "farmer"
                  ? "Cảnh báo bảo mật: Không chia sẻ cookie hoặc token phiên"
                  : "Cảnh báo bảo mật: Phát hiện mở công cụ F12 trên trình duyệt",
              );
            }
          }
        })
        .catch(() => {
          const errNow = Date.now();
          if (errNow - lastLocalToastAtRef.current >= LOCAL_TOAST_COOLDOWN_MS) {
            lastLocalToastAtRef.current = errNow;
            toast.securityWarn(
              "Cảnh báo bảo mật: Tuyệt đối không sao chép cookie hoặc token phiên trong F12",
            );
          }
        });
    };

    window.addEventListener("keydown", onKeyDown, { capture: true });
    return () => {
      window.removeEventListener("keydown", onKeyDown, { capture: true });
    };
  }, []);

  return null;
}
