"use client";

import { Suspense, useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { useAuth } from "@/components/auth/AuthProvider";
import { IosSpinner } from "@/components/ui/IosSpinner";
import { Modal, ModalDismissButton } from "@/components/ui/Modal";
import { toast } from "@/components/ui/Toast";
import {
  checkSystemHealth,
  clearRecoveredBanner,
  clearRuntimeIncident,
  useSystemAlertSnapshot,
} from "@/lib/system-alert";

const DISMISSED_STORAGE_KEY = "puc_dismissed_system_alert";
const AUTO_DISMISS_MS = 30_000;

function readDismissedId(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.sessionStorage.getItem(DISMISSED_STORAGE_KEY);
  } catch {
    return null;
  }
}

function saveDismissedId(key: string): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(DISMISSED_STORAGE_KEY, key);
  } catch {
    // Ignore storage restriction
  }
}

function SystemAlertDialog({
  alertKey,
  title,
  message,
  pauseAutoDismiss = false,
  onDismiss,
  footer,
}: {
  alertKey: string;
  title: string;
  message: string;
  pauseAutoDismiss?: boolean;
  onDismiss: () => void;
  footer: React.ReactNode;
}) {
  useEffect(() => {
    if (pauseAutoDismiss) return;
    const timer = window.setTimeout(() => {
      onDismiss();
    }, AUTO_DISMISS_MS);
    return () => window.clearTimeout(timer);
  }, [alertKey, pauseAutoDismiss, onDismiss]);

  return (
    <Modal
      key={alertKey}
      title={title}
      onClose={pauseAutoDismiss ? () => undefined : onDismiss}
      closeOnBackdrop={!pauseAutoDismiss}
      width={392}
      variant="modal"
      hideCloseButton
      className="modal-confirm-sheet sys-alert-dialog"
      footer={footer}
    >
      <div className="modal-confirm-message">{message}</div>
    </Modal>
  );
}

function SystemAlertBannerInner() {
  const { session } = useAuth();
  const pathname = usePathname() || "";
  const { runtimeIncident, broadcastAlert, recoveredAt, checking } = useSystemAlertSnapshot();
  const [dismissedKey, setDismissedKey] = useState<string | null>(() => readDismissedId());

  useEffect(() => {
    if (!recoveredAt) return;
    toast.success("Đã khôi phục kết nối ổn định");
    clearRecoveredBanner();
  }, [recoveredAt]);

  const role = session?.user.role;
  const matchesBroadcastAudience = (() => {
    if (!broadcastAlert || !broadcastAlert.active) return false;
    if (broadcastAlert.audience === "all") return true;
    if (broadcastAlert.audience === "farmer") {
      return role === "farmer" || pathname.startsWith("/portal");
    }
    if (broadcastAlert.audience === "staff") {
      return Boolean((role && role !== "farmer") || pathname.startsWith("/admin"));
    }
    return true;
  })();

  // Ưu tiên 1: Lỗi kết nối máy chủ / CSDL / phiên bản client ngay thời điểm hiện tại.
  if (runtimeIncident) {
    const incidentKey = `${runtimeIncident.id}-${Math.floor(runtimeIncident.occurredAt / 30_000)}`;
    if (dismissedKey !== incidentKey) {
      const isChunk = runtimeIncident.kind === "chunk_error";
      const dismissIncident = () => {
        setDismissedKey(incidentKey);
        clearRuntimeIncident();
      };
      return (
        <SystemAlertDialog
          alertKey={incidentKey}
          title={runtimeIncident.title}
          message={runtimeIncident.message}
          pauseAutoDismiss={checking}
          onDismiss={dismissIncident}
          footer={
            isChunk ? (
              <>
                <ModalDismissButton
                  className="btn btn-confirm-cancel"
                  onFallbackClose={dismissIncident}
                >
                  Đóng
                </ModalDismissButton>
                <button
                  type="button"
                  className="btn btn-confirm-primary"
                  onClick={() => window.location.reload()}
                >
                  Tải lại trang
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  className="btn btn-confirm-primary"
                  disabled={checking}
                  onClick={() => void checkSystemHealth()}
                >
                  {checking && <IosSpinner size={15} />}
                  <span>{checking ? "Đang thử lại…" : "Thử lại"}</span>
                </button>
                <a href="tel:0366663778" className="btn btn-confirm-cancel sys-alert-call-link">
                  Gọi hỗ trợ: 0366 663 778
                </a>
              </>
            )
          }
        />
      );
    }
  }

  // Ưu tiên 2: Thông báo từ Ban quản trị / cập nhật / bảo trì / khẩn cấp do HTX phát trên toàn hệ thống.
  if (matchesBroadcastAudience && broadcastAlert) {
    const alertKey = `broadcast-${broadcastAlert.id}-${broadcastAlert.createdAt}`;
    if (dismissedKey !== alertKey) {
      const isCritical = broadcastAlert.severity === "critical";
      const dismissBroadcast = () => {
        setDismissedKey(alertKey);
        saveDismissedId(alertKey);
      };
      return (
        <SystemAlertDialog
          alertKey={alertKey}
          title={broadcastAlert.title}
          message={broadcastAlert.message}
          onDismiss={dismissBroadcast}
          footer={
            isCritical ? (
              <>
                <ModalDismissButton
                  className="btn btn-confirm-cancel"
                  onFallbackClose={dismissBroadcast}
                >
                  Đã hiểu
                </ModalDismissButton>
                <a href="tel:0366663778" className="btn btn-confirm-primary sys-alert-call-link">
                  Gọi hỗ trợ: 0366 663 778
                </a>
              </>
            ) : (
              <ModalDismissButton
                className="btn btn-confirm-primary"
                onFallbackClose={dismissBroadcast}
              >
                Đã hiểu
              </ModalDismissButton>
            )
          }
        />
      );
    }
  }

  return null;
}

export default function SystemAlertBanner() {
  return (
    <Suspense fallback={null}>
      <SystemAlertBannerInner />
    </Suspense>
  );
}
