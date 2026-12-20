"use client";

import { useState } from "react";
import { notifyCountsChanged } from "@/components/admin/shared/counts-events";
import { FormError, Modal, ModalDismissButton } from "@/components/ui/Modal";
import { CancelIcon, Send } from "@/components/ui/PublicIcon";
import { toast } from "@/components/ui/Toast";
import { FormGrid, SelectField, TextAreaField, TextField } from "@/components/ui/form/fields";
import { refreshMountedApiQueries, useMutation } from "@/hooks/use-api";
import { invalidateQueries, NOTIFICATIONS_PATH } from "@/hooks/use-portal";
import { api } from "@/lib/api-client";
import { notifySystemAlertsChanged } from "@/lib/system-alert";
import type { SystemAlertAudience, SystemAlertSeverity } from "@/types/notifications";

const QUICK_TEMPLATES: {
  label: string;
  severity: SystemAlertSeverity;
  audience: SystemAlertAudience;
  title: string;
  message: string;
}[] = [
  {
    label: "Nhắc ghi nhật ký",
    severity: "info",
    audience: "farmer",
    title: "Đề nghị cập nhật đầy đủ nhật ký canh tác và phun thuốc",
    message:
      "Đề nghị các hộ kiểm tra và cập nhật đầy đủ các đợt bón phân, tưới nước, phun thuốc BVTV trong tuần lên sổ nhật ký điện tử.",
  },
  {
    label: "Lịch họp xã viên",
    severity: "info",
    audience: "farmer",
    title: "Thông báo lịch họp toàn thể hộ thành viên HTX",
    message:
      "Mời đại diện các hộ vùng trồng tham dự buổi họp triển khai kế hoạch mùa vụ và phổ biến quy trình canh tác mới tại văn phòng HTX.",
  },
  {
    label: "Lấy mẫu kiểm nghiệm",
    severity: "info",
    audience: "farmer",
    title: "Thông báo chuẩn bị đợt lấy mẫu kiểm nghiệm an toàn trước thu hoạch",
    message:
      "Tổ kỹ thuật sẽ phối hợp lấy mẫu kiểm tra chỉ tiêu Cadimi, Vàng O và dư lượng BVTV. Đề nghị các hộ tuân thủ nghiêm thời gian cách ly thuốc.",
  },
  {
    label: "Bảo trì định kỳ",
    severity: "warning",
    audience: "all",
    title: "Hệ thống bảo trì ngắn trong 15 phút",
    message: "Vui lòng lưu lại nội dung đang nhập và quay lại sau ít phút.",
  },
  {
    label: "Tạm ngưng cấp tem",
    severity: "critical",
    audience: "farmer",
    title: "Tạm ngưng cấp mã tem mới để rà soát",
    message: "Hộ cần xuất lô gấp vui lòng gọi hỗ trợ HTX theo số điện thoại trực.",
  },
];

const SEVERITY_OPTIONS = [
  { value: "info", label: "Thông báo chung" },
  { value: "warning", label: "Cảnh báo bảo trì" },
  { value: "critical", label: "Sự cố khẩn cấp" },
];

const AUDIENCE_OPTIONS = [
  { value: "farmer", label: "Toàn thể nông hộ" },
  { value: "staff", label: "Cán bộ quản trị" },
  { value: "all", label: "Toàn bộ người dùng" },
];

export default function BroadcastNoticeModal({
  onClose,
}: {
  onClose: () => void;
}) {
  const [severity, setSeverity] = useState<SystemAlertSeverity>("info");
  const [audience, setAudience] = useState<SystemAlertAudience>("farmer");
  const [title, setTitle] = useState("");
  const [message, setMessage] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);

  const sendMut = useMutation(async () => {
    return api.post("/system-alerts", {
      severity,
      audience,
      title: title.trim(),
      message: message.trim(),
    });
  });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !message.trim()) {
      setLocalError("Vui lòng nhập đầy đủ tiêu đề và nội dung thông báo.");
      return;
    }
    setLocalError(null);

    const res = await sendMut.run();
    if (!res) return;

    setTitle("");
    setMessage("");
    toast.success("Đã gửi thông báo thành công");
    refreshMountedApiQueries("/system-alerts");
    invalidateQueries(NOTIFICATIONS_PATH);
    notifySystemAlertsChanged();
    notifyCountsChanged();
    onClose();
  };

  return (
    <Modal
      variant="modal"
      width={920}
      className="broadcast-notice-modal"
      title="Soạn thông báo"
      onClose={sendMut.pending ? () => undefined : onClose}
      footer={
        <>
          <ModalDismissButton
            className="btn btn-outline is-cancel-action"
            disabled={sendMut.pending}
            onFallbackClose={onClose}
          >
            <CancelIcon size={15} aria-hidden="true" />
            <span>Hủy</span>
          </ModalDismissButton>
          <button
            type="submit"
            form="broadcast-household-notice-form"
            className="btn btn-primary"
            disabled={sendMut.pending}
          >
            {!sendMut.pending && <Send size={15} aria-hidden="true" />}
            <span>{sendMut.pending ? "Đang gửi..." : "Gửi thông báo"}</span>
          </button>
        </>
      }
    >
      <form
        id="broadcast-household-notice-form"
        className="broadcast-notice-form"
        autoComplete="off"
        onSubmit={(e) => void handleSubmit(e)}
        noValidate
      >
        <div className="broadcast-tpl-section">
          <span className="broadcast-tpl-label">Mẫu điền nhanh</span>
          <div className="broadcast-tpl-grid">
            {QUICK_TEMPLATES.map((tpl) => {
              const isSelected =
                title === tpl.title &&
                message === tpl.message &&
                severity === tpl.severity &&
                audience === tpl.audience;
              return (
                <button
                  key={tpl.label}
                  type="button"
                  className={`broadcast-tpl-btn${isSelected ? " is-active" : ""}`}
                  disabled={sendMut.pending}
                  onClick={() => {
                    setSeverity(tpl.severity);
                    setAudience(tpl.audience);
                    setTitle(tpl.title);
                    setMessage(tpl.message);
                    if (localError) setLocalError(null);
                  }}
                >
                  {tpl.label}
                </button>
              );
            })}
          </div>
        </div>

        <FormGrid>
          <SelectField
            label="Loại thông báo"
            value={severity}
            options={SEVERITY_OPTIONS}
            onChange={(v) => setSeverity(v as SystemAlertSeverity)}
          />
          <SelectField
            label="Đối tượng nhận"
            value={audience}
            options={AUDIENCE_OPTIONS}
            onChange={(v) => setAudience(v as SystemAlertAudience)}
          />
        </FormGrid>

        <TextField
          label="Tiêu đề thông báo"
          required
          maxLength={160}
          value={title}
          onChange={(v) => {
            setTitle(v);
            if (localError) setLocalError(null);
          }}
          placeholder="Ví dụ: Lịch họp xã viên"
        />

        <TextAreaField
          label="Nội dung thông báo"
          required
          rows={5}
          maxLength={600}
          value={message}
          onChange={(v) => {
            setMessage(v);
            if (localError) setLocalError(null);
          }}
          placeholder="Nhập nội dung gửi tới người dùng…"
        />

        <FormError message={localError ?? sendMut.error} />
      </form>
    </Modal>
  );
}
