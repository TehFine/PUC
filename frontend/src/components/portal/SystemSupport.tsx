import { PublicIcon } from "@/components/ui/PublicIcon";
import { RadialPngIcon } from "./RadialIcons";
import { Sheet } from "./ui";

interface FaqItem {
  id: string;
  title: string;
  desc: string;
  nodeType: "active" | "warn" | "danger";
  cardClass: string;
}

const FAQ_ITEMS: FaqItem[] = [
  {
    id: "frequency",
    title: "Ghi khi mất mạng",
    desc: "Tự lưu vào máy, tự gửi khi có mạng.",
    nodeType: "active",
    cardClass: "pt-vietgap-card-frequency",
  },
  {
    id: "phi",
    title: "Sửa thông tin thửa",
    desc: "Báo cán bộ HTX hoặc Trưởng thôn cập nhật.",
    nodeType: "warn",
    cardClass: "pt-vietgap-card-phi",
  },
  {
    id: "banned",
    title: "Lấy lại mật khẩu",
    desc: "Bấm Quên mật khẩu ở màn hình đăng nhập hoặc báo cán bộ HTX.",
    nodeType: "danger",
    cardClass: "pt-vietgap-card-banned",
  },
];

export function SupportFooter({ onOpen }: { onOpen: () => void }) {
  return (
    <div className="pt-support-footer">
      <button
        type="button"
        className="pt-support-btn"
        onClick={onOpen}
      >
        <PublicIcon src="/headset.png" size={17} color="#ffffff" className="pt-support-icon" />
        <span>Cần hỗ trợ</span>
      </button>
    </div>
  );
}

export function SystemSupportModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  if (!open) return null;

  return (
    <Sheet title="Hỗ trợ nông hộ" onClose={onClose}>
      <div className="pt-support-content">
        <section className="pt-support-sec">
          <h3 className="pt-support-sec-title">Liên hệ HTX</h3>
          <div className="pt-support-box">
            <div className="pt-support-row pt-support-row-call">
              <span className="pt-support-label">Điện thoại HTX</span>
              <strong className="pt-support-val">
                <a
                  href="tel:0366663778"
                  className="pt-support-call-pill"
                  title="Gọi điện thoại HTX"
                >
                  <RadialPngIcon src="/call.png" size={14} />
                  <span>0366 663 778</span>
                </a>
              </strong>
            </div>
            <div className="pt-support-row">
              <span className="pt-support-label">Văn phòng HTX</span>
              <strong className="pt-support-val">Krông Búk, Đắk Lắk</strong>
            </div>
            <div className="pt-support-row">
              <span className="pt-support-label">Giờ hỗ trợ</span>
              <strong className="pt-support-val">7:30 - 17:00</strong>
            </div>
            <div className="pt-support-row">
              <span className="pt-support-label">Ngày làm việc</span>
              <strong className="pt-support-val">Thứ 2 đến Thứ 7</strong>
            </div>
          </div>
        </section>

        <section className="pt-support-sec">
          <h3 className="pt-support-sec-title">Thắc mắc thường gặp</h3>
          <div className="pt-vietgap-timeline" role="list">
            {FAQ_ITEMS.map((item) => (
              <div key={item.id} className="pt-vietgap-step" role="listitem">
                <div className="pt-vietgap-segment">
                  <div className={`pt-vietgap-content pt-vietgap-card ${item.cardClass}`}>
                    <h4 className="pt-timeline-title">{item.title}</h4>
                    <p className="pt-timeline-desc">{item.desc}</p>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>
    </Sheet>
  );
}
