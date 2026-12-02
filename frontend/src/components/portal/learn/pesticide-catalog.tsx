"use client";

import { useDeferredValue, useMemo, useState } from "react";
import { CloseCircleIcon } from "@/components/ui/CloseCircleIcon";
import { DetailArrowIcon } from "@/components/ui/DetailArrowIcon";
import { Search } from "@/components/ui/PublicIcon";
import { useSharedQuery } from "@/hooks/use-portal";
import { usePersistedRecordSelection, usePersistedState } from "@/lib/back-navigation";
import { PESTICIDE_STATUS } from "@/lib/portal-labels";
import type { ListResponse, PesticideDto } from "@/types/api";
import { isSafeMediaUrl } from "@/utils/url-safety";
import { ProgressiveListFooter, useProgressiveCount } from "../shared/progressive-list";
import { EmptyState, FadeFilterBar, Sheet, useSheetClose } from "../ui";

type StatusFilter = "all" | "allowed" | "restricted" | "banned";

const FALLBACK_ALLOWED_PESTICIDE_IMAGES = [
  "/pesticides/blue.png",
  "/pesticides/green.png",
  "/pesticides/cat-bio-wp.jpg",
  "/pesticides/cat-fungicide-wg.jpg",
  "/pesticides/cat-systemic-od.jpg",
  "/pesticides/cat-phosphonate-sl.jpg",
  "/pesticides/antracol-70wp.jpg",
  "/pesticides/nativo-750wg.jpg",
  "/pesticides/anvil-5sc.jpg",
  "/pesticides/penalty-40wp.jpg",
  "/pesticides/sida-20wp.jpg",
  "/pesticides/ascend-20sp.jpg",
] as const;

export function getPesticideImage(item: {
  status: string;
  name?: string;
  activeIngredient?: string | null;
  id?: number;
  image?: string | null;
  imageUrl?: string | null;
}): string {
  if (isSafeMediaUrl(item.image)) return item.image;
  if (isSafeMediaUrl(item.imageUrl)) return item.imageUrl;

  const name = (item.name ?? "").toLowerCase();
  const active = (item.activeIngredient ?? "").toLowerCase();
  const hay = `${name} ${active}`;

  if (item.status === "banned") {
    if (hay.includes("auramine") || hay.includes("vàng o")) return "/pesticides/cat-banned-auramine.jpg";
    if (hay.includes("cadimi") || hay.includes("cadmium")) return "/pesticides/cat-banned-cadmium.jpg";
    return "/pesticides/red.png";
  }
  if (item.status === "restricted") return "/pesticides/amber.png";

  // Đối chiếu 1-1 ảnh bao bì chuyên biệt cho từng sản phẩm trong danh mục
  if (name.includes("abt 2wp")) return "/pesticides/cat-bio-wp.jpg";
  if (name.includes("trắng xanh") || hay.includes("beauveria")) return "/pesticides/trang-xanh-wp.jpg";
  if (name.includes("bitadin") || hay.includes("granulosis")) return "/pesticides/bitadin-wp.jpg";
  if (hay.includes("trichoderma") || hay.includes("streptomyces") || name.includes("vi sinh")) {
    return "/pesticides/cat-microbial-jar.jpg";
  }
  if (name.includes("acrobat") || hay.includes("dimethomorph")) return "/pesticides/acrobat-mz.jpg";
  if (name.includes("agri-fos") || hay.includes("phosphorous")) return "/pesticides/cat-phosphonate-sl.jpg";
  if (name.includes("ridomil") || hay.includes("metalaxyl")) return "/pesticides/ridomil-gold.jpg";
  if (name.includes("anvil") || name.includes("huivil") || hay.includes("hexaconazole")) {
    return "/pesticides/anvil-5sc.jpg";
  }
  if (name.includes("nativo") || hay.includes("trifloxystrobin")) return "/pesticides/nativo-750wg.jpg";
  if (name.includes("antracol") || hay.includes("propineb")) return "/pesticides/antracol-70wp.jpg";
  if (name.includes("movento") || hay.includes("spirotetramat")) return "/pesticides/cat-systemic-od.jpg";
  if (name.includes("penalty")) return "/pesticides/penalty-40wp.jpg";
  if (name.includes("sida") || hay.includes("dinotefuran")) return "/pesticides/sida-20wp.jpg";
  if (name.includes("confidor") || name.includes("enspray") || hay.includes("dầu khoáng")) {
    return "/pesticides/cat-mineral-oil.jpg";
  }
  if (name.includes("ascend")) return "/pesticides/ascend-20sp.jpg";
  if (name.includes("acnipyram") || name.includes("nitensuper") || name.includes("applaud") || hay.includes("nitenpyram")) {
    return "/pesticides/acnipyram-applaud.jpg";
  }
  if (name.includes("buprofezin 400sc") || (hay.includes("buprofezin") && !hay.includes("acetamiprid"))) {
    return "/pesticides/green.png";
  }
  if (name.includes("abamectin 1.8") || (hay.includes("abamectin") && !hay.includes("kurstaki"))) {
    return "/pesticides/abamectin-18ec.jpg";
  }
  if (name.includes("imidacloprid 70wg") || hay.includes("imidacloprid")) {
    return "/pesticides/cat-fungicide-wg.jpg";
  }
  if (name.includes("emamectin") || hay.includes("emamectin")) {
    return "/pesticides/emamectin-19ec.jpg";
  }

  // Dự phòng băm ổn định cho sản phẩm mới phát sinh để không trùng lặp 1 ảnh duy nhất
  let hash = typeof item.id === "number" ? item.id : 0;
  for (let i = 0; i < name.length; i++) {
    hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  }
  return FALLBACK_ALLOWED_PESTICIDE_IMAGES[hash % FALLBACK_ALLOWED_PESTICIDE_IMAGES.length];
}

export interface PesticideEfficacy {
  usage: string;
  targets: string[];
  stage?: string;
  dosage: string;
  instructions: string[];
}

export function getPesticideEfficacy(item: PesticideDto): PesticideEfficacy {
  const name = (item.name || "").toLowerCase();
  const active = (item.activeIngredient || "").toLowerCase();

  if (name.includes("abt 2wp") || (active.includes("abamectin") && active.includes("kurstaki"))) {
    return {
      usage:
        "Thuốc BVTV sinh học phối hợp hoạt chất sinh học Abamectin 9g/kg và vi khuẩn Bacillus thuringiensis var. kurstaki 11g/kg theo quy trình IPM Viện Bảo vệ Thực vật (2026), diệt trừ hiệu quả cả nhóm chích hút và sâu đục quả mà an toàn cho thiên địch.",
      targets: [
        "Rệp sáp bột hai tua dài (Ferrisia virgata)",
        "Rầy nhảy hại búp và lá non (Allocaridara malayensis)",
        "Sâu đục quả sầu riêng (Conogethes punctiferalis)",
        "Nhện đỏ, bọ vòi voi và sâu ăn bông",
      ],
      stage: "Giai đoạn cây ra lộc non (tháng 6–9) và giai đoạn ra hoa, đậu quả, nuôi quả (tháng 3–8)",
      dosage: "Pha theo khuyến cáo nhà sản xuất (15 – 25 g cho bình 25 lít nước; 150 – 200 g cho phuy 200 lít)",
      instructions: [
        "Phun sớm ngay khi mới phát hiện các ổ rệp sáp bột hai tua dài trên chùm hoa/quả non hoặc khi rầy nhảy chớm xuất hiện ở đọt non.",
        "Phun ướt đều mặt dưới lá non, chùm hoa và kẽ quả vào lúc sáng sớm hoặc chiều mát.",
        "Bảo tồn quần thể thiên địch tự nhiên (bọ mắt vàng, bọ rùa, nhện bắt mồi, ong ký sinh sâu non).",
      ],
    };
  }
  if (name.includes("trắng xanh") || active.includes("beauveria") || active.includes("metarhizium")) {
    return {
      usage:
        "Chế phẩm nấm ký sinh côn trùng sinh học (Nấm trắng Beauveria bassiana 1×10⁹ bào tử/g + Nấm xanh Metarhizium anisopliae 0,5×10⁹ bào tử/g); bào tử nấm bám vào cơ thể sâu rầy, nảy mầm xuyên qua vỏ kitin gây chết tự nhiên và lây nhiễm sang cá thể khác.",
      targets: [
        "Rệp sáp bột hai tua dài (Ferrisia virgata) & Rệp sáp mềm (Pseudococcus sp.)",
        "Rầy nhảy hại đọt non (Allocaridara malayensis)",
        "Sâu đục quả sầu riêng (Conogethes punctiferalis)",
        "Nhện đỏ, bọ vòi voi và mọt đục cành",
      ],
      stage: "Phun phòng định kỳ hoặc phun luân phiên/phối trộn giai đoạn ra lộc, ra hoa và đậu quả (tháng 3–9)",
      dosage: "Pha 25 – 50 g cho bình 25 lít nước (200 – 400 g cho phuy 200 lít nước sạch)",
      instructions: [
        "Phun vào chiều mát hoặc ngày trời râm mát có độ ẩm cao để bào tử nấm phát triển mạnh nhất.",
        "Theo Tài liệu IPM 2026, có thể sử dụng luân phiên khi phối trộn với Dinotefuran ≥ 89% (Sida 20WP) hoặc Acetamiprid ≥ 97% (Ascend 20SP) để tăng hiệu lực dập dịch rệp sáp và rầy nhảy.",
        "Không pha chung với thuốc trừ nấm hóa học; cách ly tối thiểu 7–10 ngày nếu trước đó có phun thuốc trừ bệnh.",
      ],
    };
  }
  if (name.includes("bitadin") || active.includes("granulosis")) {
    return {
      usage:
        "Chế phẩm sinh học thế hệ mới kết hợp vi khuẩn Bacillus thuringiensis var. kurstaki (16.000 IU) và virus nhân đa diện Granulosis virus (10⁸ PIB), gây nhiễm trùng đường ruột và tiêu diệt chuyên biệt sâu non bộ cánh phấn đục quả.",
      targets: [
        "Sâu đục quả sầu riêng (Conogethes punctiferalis)",
        "Sâu róm sầu riêng (Euproctis subnota) & Sâu róm đường chỉ đỏ (E. scintillans)",
        "Sâu khoang (Spodoptera litura) & Sâu cuốn lá",
        "Hỗ trợ quản lý nhện đỏ và bọ vòi voi",
      ],
      stage: "Giai đoạn cây ra hoa và đậu quả (tháng 3 đến tháng 8), phun ngay khi sâu non mới nở chưa đục sâu vào vỏ quả",
      dosage: "Pha 20 – 30 g cho bình 25 lít nước (200 g cho phuy 200 lít nước)",
      instructions: [
        "Phun ướt kỹ bề mặt chùm quả non, kẽ tiếp giáp giữa các quả trong chùm vào chiều mát.",
        "Theo Tài liệu IPM 2026, khuyến cáo sử dụng luân phiên khi phối trộn: Spirotetramat ≥ 96% (Movento 150OD) + Bitadin WP để quản lý đồng thời sâu đục quả, rệp sáp và rầy nhảy.",
        "An toàn tuyệt đối cho ong thụ phấn, thiên địch và không để lại dư lượng hóa học trên quả.",
      ],
    };
  }
  if (name.includes("trichoderma") || active.includes("streptomyces") || active.includes("bacillus spp")) {
    return {
      usage:
        "Tổ hợp 3 nhóm vi sinh vật đối kháng mật độ cao (Nấm Trichoderma spp. ≥ 10⁸ bào tử/g + Vi khuẩn Bacillus spp. ≥ 10⁸ bào tử/g + Xạ khuẩn Streptomyces spp. ≥ 10⁸ bào tử/g) dùng phun phòng bệnh héo ngọn và ủ phân chuồng kiểm soát bệnh xì mủ, vàng lá thối rễ.",
      targets: [
        "Bệnh héo ngọn / chết ngược cành (Diaporthe durionigena, Lasiodiplodia theobromae)",
        "Bệnh xì mủ thân, cành (Phytophthora palmivora)",
        "Bệnh vàng lá thối rễ (Phytopythium vexans, Phytophthora palmivora, Fusarium sp.)",
        "Bệnh đốm lá (Phomopsis durionis) & Thán thư (Colletotrichum siamense)",
      ],
      stage: "Phun lá cuối mùa mưa (tháng 11) phòng héo ngọn; ủ phân chuồng bón gốc trước mùa mưa (tháng 4 – đầu tháng 5)",
      dosage: "Phun lá: Pha tỷ lệ 1:1000 với nước sạch - Ủ phân chuồng: 3 kg chế phẩm / 1 tấn phân chuồng hoai mục",
      instructions: [
        "Phòng bệnh héo ngọn: Pha chế phẩm với nước sạch tỷ lệ 1:1000 sao cho tan đều, phun ướt đều mặt lá vào chiều mát khi trời khô ráo vào cuối mùa mưa (tháng 11).",
        "Phòng bệnh xì mủ & thối rễ: Ủ trộn 3 kg chế phẩm/tấn phân chuồng hoai mục trước khi bón 7–10 ngày ở độ ẩm 50–60% (bóp chặt tay thấy nước rỉ qua kẽ tay), phủ kín bạt tới khi bón vào vùng rễ theo hình chiếu tán cây.",
        "Áp dụng đồng bộ cho cả vườn chưa biểu hiện bệnh và vườn đang có cây bị bệnh xì mủ.",
      ],
    };
  }
  if (name.includes("acrobat") || active.includes("dimethomorph")) {
    return {
      usage:
        "Thuốc trừ bệnh hỗn hợp nội hấp và tiếp xúc (Dimethomorph 90g/kg + Mancozeb 600g/kg), phá hủy quá trình hình thành vách tế bào nấm bệnh, đặc trị bệnh héo ngọn và bệnh xì mủ trên sầu riêng theo phác đồ Viện BVTV 2026.",
      targets: [
        "Bệnh héo ngọn / chết ngược cành (Diaporthe durionigena)",
        "Bệnh xì mủ thân, cành (Phytophthora palmivora)",
        "Bệnh tàn rụi lá & Bệnh thối nâu quả (Phytophthora palmivora)",
      ],
      stage: "Bệnh héo ngọn: Tháng 11 – tháng 2 (khi tỷ lệ bệnh ≥ 5%) - Bệnh xì mủ: Mùa mưa (tháng 5 – tháng 11)",
      dosage: "Phun lá: Pha theo khuyến cáo nhà sản xuất tùy tuổi cây - Quét thân: Pha đậm đặc quét lên vết bệnh đã cạo",
      instructions: [
        "Đối với bệnh héo ngọn: Khi thấy rụng lá và khô đầu cành từ đỉnh ngọn xuống với tỷ lệ bệnh ≥ 5%, cắt bỏ cành bệnh nặng và phun ướt đều mặt lá vào sáng sớm hoặc chiều mát 2 lần cách nhau 7 – 10 ngày.",
        "Đối với bệnh xì mủ: Cạo sạch lớp vỏ ngoài ở vị trí xì mủ (loại bỏ toàn bộ mô bệnh chết, thối mục), sau đó quét thuốc lên phần mặt đã cạo kết hợp tiêm thân Agri-Fos 400SL.",
        "Tuân thủ thời gian cách ly tối thiểu 14 ngày trước khi thu hoạch.",
      ],
    };
  }
  if (name.includes("agri-fos") || active.includes("phosphorous acid")) {
    return {
      usage:
        "Thuốc trừ bệnh lưu dẫn 2 chiều (lên ngọn và xuống rễ) chứa hoạt chất Phosphorous acid 400 g/l, trực tiếp tiêu diệt sợi nấm Phytophthora và kích hoạt hệ thống kháng bệnh chủ động của cây sầu riêng.",
      targets: [
        "Bệnh xì mủ thân, cành (Phytophthora palmivora)",
        "Bệnh vàng lá thối rễ (Phytophthora palmivora, Phytopythium vexans)",
        "Bệnh thối nâu quả & Bệnh tàn rụi",
      ],
      stage: "Mùa mưa (tháng 5 – tháng 11) hoặc ngay khi phát hiện vết nứt chảy nhựa trên thân chính, cành cấp 1",
      dosage: "Tiêm trực tiếp vào thân cây theo liều lượng khuyến cáo của nhà sản xuất (chỉ tiêm cây đường kính thân ≥ 15 cm)",
      instructions: [
        "Chỉ áp dụng tiêm thân đối với những cây sầu riêng có đường kính thân ≥ 15 cm; tiêm 2 lần cách nhau 15 ngày và bắt buộc tiêm vào ngày khô ráo.",
        "Kết hợp cạo sạch vết bệnh xì mủ trên vỏ thân và quét thuốc Metalaxyl-M + Mancozeb hoặc Acrobat MZ 90/600 WP bên ngoài.",
        "Đối với những vườn sầu riêng có tỷ lệ bệnh xì mủ cao hơn 30%, cần tiêm Agri-Fos 400SL vào thân đối với cả cây bị bệnh và cây chưa bị bệnh.",
      ],
    };
  }
  if (name.includes("ridomil") || active.includes("metalaxyl")) {
    return {
      usage:
        "Thuốc trừ nấm bệnh phổ rộng kết hợp hoạt chất nội hấp cực mạnh Metalaxyl-M (40g/kg) và tiếp xúc bảo vệ Mancozeb (640g/kg), chuyên dùng quét vết bệnh xì mủ và phun luân phiên trừ bệnh đốm lá, thán thư.",
      targets: [
        "Bệnh xì mủ thân, gốc rễ (Phytophthora palmivora)",
        "Bệnh đốm lá (Phomopsis durionis) & Bệnh thán thư (Colletotrichum siamense)",
        "Bệnh tàn rụi lá & Bệnh thối nâu quả",
      ],
      stage: "Quét thân mùa mưa (tháng 5–11) hoặc phun luân phiên lần 1, lần 2 khi cây ra lá non phòng đốm lá, thán thư",
      dosage: "Phun tán lá: 400 – 500 g / phuy 200 lít nước - Quét vết bệnh: Pha 25 – 30 g / 1 lít nước quét lên vết cạo",
      instructions: [
        "Khi xử lý xì mủ: Cạo sạch vỏ bệnh thối mục, quét dung dịch thuốc lên mặt vết cạo vào ngày tạnh ráo.",
        "Khi phòng trừ đốm lá, thán thư: Phun luân phiên trong phác đồ 3 lần (cách nhau 7–10 ngày) cùng với Propineb, Metiram complex và Trifloxystrobin + Tebuconazole.",
        "Ngừng sử dụng tối thiểu 14 ngày trước khi thu hoạch để đảm bảo an toàn dư lượng xuất khẩu.",
      ],
    };
  }
  if (name.includes("anvil") || name.includes("huivil") || active.includes("hexaconazole")) {
    return {
      usage:
        "Thuốc trừ nấm nội hấp nhóm Triazole (Hexaconazole ≥ 85%), thấm sâu nhanh và kìm hãm tổng hợp ergosterol màng tế bào nấm, đặc trị bệnh héo ngọn (chết ngược cành), đốm lá, thán thư và nấm hồng.",
      targets: [
        "Bệnh héo ngọn / chết ngược cành (Diaporthe durionigena, Lasiodiplodia theobromae)",
        "Bệnh đốm lá (Phomopsis durionis) & Bệnh thán thư (Colletotrichum siamense)",
        "Bệnh nấm hồng hại cành (Corticium salmonicolor) & Bệnh thối đen quả",
      ],
      stage: "Giai đoạn bệnh héo ngọn phát triển mạnh (tháng 11 – tháng 2) hoặc lần phun thứ 3 trừ bệnh đốm lá, thán thư",
      dosage: "Pha 200 – 300 ml cho phuy 200 lít nước (25 – 35 ml / bình 25 lít), phun ướt đều 2 mặt lá và cành",
      instructions: [
        "Đối với bệnh héo ngọn: Khi tỷ lệ cành rụng lá, khô ngọn ≥ 5%, cắt bỏ cành bệnh nặng và phun 2 lần cách nhau 7–10 ngày vào sáng sớm hoặc chiều mát.",
        "Đối với bệnh đốm lá, thán thư: Sử dụng ở lần phun thứ 3 (sau 2 lần phun Propineb / Mancozeb+Metalaxyl-M) để khóa chặt mầm bệnh giúp bộ lá bánh tẻ xanh dày.",
      ],
    };
  }
  if (name.includes("nativo") || active.includes("trifloxystrobin") || active.includes("tebuconazole")) {
    return {
      usage:
        "Thuốc trừ nấm thế hệ mới phối hợp hai hoạt chất Trifloxystrobin và Tebuconazole, tác động kép vừa bảo vệ bề mặt vừa nội hấp diệt trừ tận gốc nấm gây bệnh đốm lá, thán thư và thối đen quả.",
      targets: [
        "Bệnh đốm lá sầu riêng (Phomopsis durionis)",
        "Bệnh thán thư lá non (Colletotrichum siamense)",
        "Bệnh thối đen quả (Lasiodiplodia theobromae) & Héo ngọn",
      ],
      stage: "Phun luân phiên 3 lần (cách nhau 7–10 ngày) giai đoạn cây ra cơi đọt non và dưỡng bộ lá",
      dosage: "Pha 100 – 120 g cho phuy 200 lít nước (12 – 15 g / bình 25 lít nước)",
      instructions: [
        "Sử dụng luân phiên trong quy trình 3 lần phun phòng trừ bệnh đốm lá và thán thư theo hướng dẫn của Viện BVTV 2026.",
        "Lưu ý ở lần phun thứ 2 khi cây đang ra đọt non: Nên kết hợp phun trừ thêm nhóm côn trùng chích hút (Nitenpyram + Buprofezin) để bảo vệ đọt toàn diện.",
      ],
    };
  }
  if (name.includes("antracol") || active.includes("propineb") || active.includes("metiram")) {
    return {
      usage:
        "Thuốc trừ nấm tiếp xúc phổ rộng chứa hoạt chất Propineb (và vi lượng kẽm Zn++ dễ tiêu), tạo lớp màng áo giáp bảo vệ lá non chống lại sự nảy mầm của bào tử nấm đốm lá và thán thư.",
      targets: [
        "Bệnh đốm lá (Phomopsis durionis)",
        "Bệnh thán thư lá (Colletotrichum siamense)",
        "Bệnh đốm rong và bổ sung vi lượng Kẽm giúp lá xanh dày",
      ],
      stage: "Phun ở Lần 1 và Lần 2 (cách nhau 7–10 ngày) khi cây vừa mở lá non",
      dosage: "Pha 400 – 500 g cho phuy 200 lít nước (50 g / bình 25 lít nước)",
      instructions: [
        "Phun ướt đều 2 mặt lá non ở lần 1 và lần 2; đến lần 3 chuyển sang phun Hexaconazole hoặc Trifloxystrobin + Tebuconazole.",
        "Không pha chung với các loại thuốc có tính kiềm mạnh (như dung dịch Bordeaux hoặc vôi).",
      ],
    };
  }
  if (name.includes("movento") || active.includes("spirotetramat")) {
    return {
      usage:
        "Thuốc trừ sâu rầy lưu dẫn 2 chiều duy nhất hiện nay (Spirotetramat ≥ 96%), vận chuyển qua cả mạch gỗ và mạch nhựa đến tận các kẽ quả, chùm hoa và rễ để tiêu diệt triệt để rệp sáp, rầy nhảy và sâu đục quả.",
      targets: [
        "Rệp sáp bột hai tua dài (Ferrisia virgata) & Rệp sáp mềm (Pseudococcus sp.)",
        "Rầy nhảy hại búp và lá non (Allocaridara malayensis)",
        "Sâu đục quả sầu riêng (Conogethes punctiferalis)",
        "Bọ trĩ hại hoa và đọt non (Scirtothrips dorsalis)",
      ],
      stage: "Giai đoạn ra lộc non (tháng 6–9) và giai đoạn ra hoa, đậu quả (tháng 3–8) ngay khi phát hiện ổ rệp/sâu",
      dosage: "Pha 150 – 200 ml cho phuy 200 lít nước (20 ml / bình 25 lít nước)",
      instructions: [
        "Theo Tài liệu IPM 2026: Sử dụng luân phiên với Penalty 40WP (Acetamiprid + Buprofezin) và Sida 20WP (Dinotefuran).",
        "Công thức phối trộn sinh học – hóa học khuyến cáo: Spirotetramat ≥ 96% (Movento 150OD) + Bacillus thuringiensis var. kurstaki 16.000 IU + Granulosis virus 10⁸ PIB (Bitadin WP).",
        "Có thể kết hợp với dầu khoáng để tăng độ bám dính và hiệu quả diệt rệp sáp ẩn trong rãnh gai quả.",
      ],
    };
  }
  if (name.includes("penalty") || (active.includes("acetamiprid") && active.includes("buprofezin"))) {
    return {
      usage:
        "Thuốc đặc trị rầy rệp và sâu đục quả kết hợp hoàn hảo 2 hoạt chất: Acetamiprid 20% (lưu dẫn, tiếp xúc hạ gục nhanh thành trùng) và Buprofezin 20% (ức chế lột xác diệt ấu trùng và làm ung trứng).",
      targets: [
        "Rệp sáp bột hai tua dài (Ferrisia virgata)",
        "Rầy nhảy hại sầu riêng (Allocaridara malayensis)",
        "Sâu đục quả sầu riêng (Conogethes punctiferalis)",
        "Rầy xanh, bọ trĩ và rệp muội",
      ],
      stage: "Giai đoạn cây ra lộc non và giai đoạn ra hoa, đậu quả (tháng 3 đến tháng 8)",
      dosage: "Pha 150 – 200 g cho phuy 200 lít nước (20 – 25 g / bình 25 lít nước)",
      instructions: [
        "Phun sớm khi thấy xuất hiện các ổ rệp sáp trên cuống quả non hoặc khi rầy nhảy xuất hiện ở mặt dưới lá non.",
        "Luân phiên với Movento 150OD (Spirotetramat) và Sida 20WP (Dinotefuran) để ngăn ngừa tính kháng thuốc của quần thể sâu hại.",
      ],
    };
  }
  if (name.includes("sida") || active.includes("dinotefuran")) {
    return {
      usage:
        "Thuốc trừ sâu rầy nội hấp thế hệ thứ 3 (Dinotefuran ≥ 89%), thấm sâu cực nhanh qua lá và vỏ quả, tác động mạnh lên hệ thần kinh côn trùng chích hút và sâu đục quả.",
      targets: [
        "Rệp sáp bột hai tua dài (Ferrisia virgata)",
        "Rầy nhảy hại búp và lá non (Allocaridara malayensis)",
        "Sâu đục quả sầu riêng (Conogethes punctiferalis)",
        "Bọ trĩ và rầy xanh",
      ],
      stage: "Giai đoạn cây ra lộc non và giai đoạn ra hoa, nuôi quả (tháng 3 – tháng 8)",
      dosage: "Pha 100 – 150 g cho phuy 200 lít nước (15 – 20 g / bình 25 lít nước)",
      instructions: [
        "Công thức phối trộn sinh học – hóa học theo Tài liệu IPM 2026: Dinotefuran ≥ 89% (Sida 20WP) + Beauveria bassiana 1×10⁹ bào tử/g + Metarhizium anisopliae 0,5×10⁹ bào tử/g (Trắng xanh WP).",
        "Phun vào sáng sớm hoặc chiều mát, tránh phun khi hoa đang xả nhụy để bảo vệ thiên địch và côn trùng thụ phấn.",
      ],
    };
  }
  if (name.includes("enspray") || active.includes("petroleum") || name.includes("confidor")) {
    return {
      usage:
        "Phác đồ phối hợp thuốc nội hấp Imidacloprid ≥ 96% (Confidor 200SL) với Dầu khoáng tinh chế (Petroleum spray oil – SK Enspray 99EC) giúp làm ngạt thở rệp sáp, nhện đỏ, tăng bám dính và giảm lượng thuốc hóa học.",
      targets: [
        "Rệp sáp bột hai tua dài (Ferrisia virgata)",
        "Rầy nhảy (Allocaridara malayensis) & Rầy xanh",
        "Bọ trĩ (Scirtothrips dorsalis) & Nhện đỏ (Eutetranychus sp.)",
      ],
      stage: "Giai đoạn cây ra đọt non hoặc chớm xuất hiện ổ rệp sáp, nhện đỏ trên tán lá và quả non",
      dosage: "Confidor 200SL (100–150 ml) + Dầu khoáng SK Enspray 99EC (300–400 ml) cho phuy 200 lít nước",
      instructions: [
        "Pha thuốc Imidacloprid tan đều trước, sau đó mới cho dầu khoáng vào khuấy đều và phun ngay.",
        "Không phun khi trời nắng nóng trên 33°C hoặc khi cây đang bị suy kiệt, thiếu nước.",
      ],
    };
  }
  if (name.includes("ascend") || active.includes("acetamiprid")) {
    return {
      usage:
        "Hoạt chất Acetamiprid ≥ 97% có khả năng thấm sâu và lưu dẫn mạnh, diệt trừ nhanh nhóm côn trùng chích hút kháng thuốc trên đọt non và quả sầu riêng.",
      targets: [
        "Rệp sáp bột hai tua dài (Ferrisia virgata)",
        "Rầy nhảy hại búp và lá non (Allocaridara malayensis)",
        "Bọ trĩ và rệp muội",
      ],
      stage: "Giai đoạn cây bung lộc non và giai đoạn nuôi quả non",
      dosage: "Pha 100 – 150 g cho phuy 200 lít nước (15 – 20 g / bình 25 lít)",
      instructions: [
        "Theo Tài liệu IPM 2026, khuyến cáo phối trộn luân phiên: Acetamiprid ≥ 97% (Ascend 20SP) + Beauveria bassiana 1×10⁹ bào tử/g + Metarhizium anisopliae 0,5×10⁹ bào tử/g (Trắng xanh WP).",
        "Phun ướt đều mặt dưới lá non và vùng cuống quả.",
      ],
    };
  }
  if (name.includes("acnipyram") || name.includes("nitensuper") || active.includes("nitenpyram")) {
    return {
      usage:
        "Tổ hợp hoạt chất Nitenpyram (hạ gục tức thời rầy trưởng thành) và Buprofezin (diệt ấu trùng, ung trứng), chuyên dùng bảo vệ cơi đọt non kết hợp trong phác đồ phòng bệnh đốm lá, thán thư.",
      targets: [
        "Rầy nhảy hại đọt non (Allocaridara malayensis)",
        "Rầy xanh (Cicadellidae sp.) & Rệp muội (Aphis sp.)",
        "Rệp sáp trên cành và lá non",
      ],
      stage: "Giai đoạn cây ra đọt non (kết hợp trong lần phun thứ 2 của phác đồ trừ bệnh đốm lá, thán thư)",
      dosage: "Pha 100 – 150 g cho phuy 200 lít nước (15 g / bình 25 lít nước)",
      instructions: [
        "Theo Tài liệu IPM 2026: Ở lần phun thứ 2 phòng trừ bệnh đốm lá, thán thư khi cây đang ra đọt non, phun kết hợp nhóm Nitenpyram (Acnipyram/Nitensuper) + Buprofezin (Applaud/Butyl) để bảo vệ trọn vẹn cơi lá.",
      ],
    };
  }
  if (active.includes("buprofezin") || name.includes("buprofezin")) {
    return {
      usage: "Ức chế tổng hợp chitin, ngăn cản côn trùng lột xác, làm ung trứng và triệt tiêu lứa rầy non tiếp theo.",
      targets: [
        "Rầy nhảy (Allocaridara malayensis)",
        "Rệp sáp bột hai tua dài (Ferrisia virgata)",
        "Rệp sáp mềm nhiều tua dài (Pseudococcus sp.)",
        "Rầy xanh (Cicadellidae sp.)",
      ],
      stage: "Phun khi rầy non mới nở (tuổi 1–3) hoặc giai đoạn cây nhú đọt non, mở lá bàng, mắt cua",
      dosage: "Pha 100 – 150 ml cho phuy 200 lít nước (10 – 15 ml / bình 25 lít)",
      instructions: [
        "Lượng nước phun 400 – 600 lít/ha tùy theo độ lớn tán cây sầu riêng.",
        "Phun ướt đều 2 mặt lá, ngọn non và chùm quả nơi rầy rệp đang trú ẩn.",
        "Thuốc ức chế lột xác nên đạt hiệu lực diệt trừ triệt để nhất sau 3 – 5 ngày.",
        "Luân phiên hoặc phối hợp hoạt chất khi mật độ rầy trưởng thành cao để cắt đứt vòng đời sâu hại.",
      ],
    };
  }
  if (active.includes("abamectin") || name.includes("abamectin")) {
    return {
      usage: "Trừ sâu sinh học phổ rộng chiết xuất từ xạ khuẩn, tác động vị độc & tiếp xúc, thấm sâu cực nhanh vào biểu bì lá.",
      targets: [
        "Nhện đỏ hại lá (Tetranychus sp. / Eutetranychus sp.)",
        "Bọ trĩ hại hoa (Scirtothrips dorsalis)",
        "Rầy nhảy hại búp và lá non (Allocaridara malayensis)",
        "Sâu ăn bông & sâu cuốn lá",
      ],
      stage: "Phun sớm khi nhện đỏ chớm xuất hiện mùa khô hoặc giai đoạn cây nhú đọt, chùm hoa non",
      dosage: "Pha 15 – 25 ml cho bình 25 lít nước (150 – 200 ml cho phuy 200 lít)",
      instructions: [
        "Chỉnh béc phun sương thật mịn, phun kỹ và ướt đều mặt dưới lá và các đọt non.",
        "Phun vào lúc sáng sớm (khi ráo sương) hoặc chiều mát; tránh phun lúc nắng gắt vì hoạt chất dễ bị quang hóa phân hủy.",
        "Không phun quá 2 lần liên tiếp cùng một hoạt chất trong một vụ canh tác để tránh nhện đỏ kháng thuốc.",
        "Ngừng phun trước khi thu hoạch tối thiểu 7 ngày để đảm bảo dư lượng an toàn VietGAP.",
      ],
    };
  }
  if (active.includes("imidacloprid") || name.includes("imidacloprid")) {
    return {
      usage: "Thuốc lưu dẫn nội hấp cực mạnh (hai chiều), hấp thu nhanh qua rễ và tán lá, bảo vệ toàn diện các cơi đọt non mới bung.",
      targets: [
        "Rầy nhảy (Allocaridara malayensis)",
        "Bọ trĩ hại hoa và lá non (Scirtothrips dorsalis)",
        "Rệp sáp bột hai tua dài (Ferrisia virgata)",
        "Rệp muội (Aphis sp.)",
      ],
      stage: "Phun phòng ngừa khi cây bắt đầu nhú mắt cua hoặc vừa bung đọt non mới",
      dosage: "Pha 20 – 30 g cho bình 25 lít nước (hoặc 100 g cho phuy 200 lít nước)",
      instructions: [
        "Kết hợp với dầu khoáng (SK Enspray 99EC) theo khuyến cáo của Viện BVTV 2026 để tăng hiệu quả diệt trừ nhóm sâu chích hút và giảm lượng thuốc hóa học.",
        "Không phun trực tiếp khi sầu riêng đang bung hoa nở rộ (xả nhụy) để bảo vệ ong mật thụ phấn.",
        "Thời gian cách ly an toàn tối thiểu 14 ngày trước khi thu hoạch theo tiêu chuẩn xuất khẩu GACC.",
      ],
    };
  }
  if (active.includes("emamectin") || name.includes("emamectin")) {
    return {
      usage: "Thuốc trừ sâu sinh học thế hệ mới diệt sâu miệng nhai kháng thuốc, tác động tiếp xúc và vị độc cực mạnh, an toàn xuất khẩu.",
      targets: [
        "Sâu đục quả sầu riêng (Conogethes punctiferalis)",
        "Sâu róm sầu riêng (Euproctis subnota) & Sâu róm đường chỉ đỏ (E. scintillans)",
        "Sâu khoang (Spodoptera litura)",
        "Sâu cuốn lá (Tortricidae sp.)",
      ],
      stage: "Phun khi sâu non mới xuất hiện (tuổi 1–2) hoặc thời điểm định kỳ trái bằng quả trứng gà",
      dosage: "Pha 15 – 20 ml cho bình 25 lít nước (150 – 200 ml cho phuy 200 lít nước)",
      instructions: [
        "Phun ướt đẫm và kỹ vào bề mặt chùm trái non, kẽ trái, cuống trái nơi sâu hay đẻ trứng và đục vào.",
        "Phun sớm khi sâu non chưa đục sâu vào bên trong cơm sầu riêng để đạt hiệu quả 100%.",
        "Kết hợp tỉa bớt trái méo, tạo chùm trái thông thoáng để hạn chế sâu tấn công.",
        "Thời gian cách ly ngắn (7 – 10 ngày), phù hợp cho các đợt xử lý bảo vệ trái trước thu hoạch.",
      ],
    };
  }
  if (active.includes("chlorpyrifos") || name.includes("chlorpyrifos")) {
    return {
      usage: "Thuốc trừ sâu gốc lân hữu cơ tác động tiếp xúc, vị độc và xông hơi cực mạnh. NẰM TRONG DANH MỤC KIỂM SOÁT ĐẶC BIỆT CỦA BỘ NN-PTNT.",
      targets: [
        "Rệp sáp rễ & rệp đất",
        "Tuyến trùng hại rễ tơ sầu riêng",
        "Mối hại gốc và cổ rễ",
        "Mọt đục cành già mùa khô",
      ],
      stage: "Chỉ dùng tưới vùng gốc rễ khi dịch hại bùng phát nghiêm trọng ngoài tầm kiểm soát sinh học",
      dosage: "Pha 200 – 250 ml cho phuy 200 lít nước (tưới 5 – 10 lít dung dịch/gốc)",
      instructions: [
        "TUYỆT ĐỐI CẤM PHUN LÊN TRÁI VÀ TÁN LÁ SẦU RIÊNG XUẤT KHẨU vì nguy cơ tồn dư vượt ngưỡng MRL của Hải quan GACC.",
        "Chỉ được phép tưới xử lý vùng rễ khi có văn bản hướng dẫn và giám sát của cán bộ kỹ thuật HTX.",
        "Ngừng sử dụng tối thiểu 21 ngày trước thu hoạch; bắt buộc kiểm nghiệm mẫu đất và quả trước khi cấp phép xuất khẩu.",
      ],
    };
  }
  if (active.includes("carbaryl") || name.includes("carbaryl") || item.status === "banned") {
    return {
      usage: "HOẠT CHẤT ĐỘC HẠI BỊ CẤM HOÀN TOÀN THEO NGHỊ ĐỊNH THƯ GACC VÀ THÔNG TƯ 10/2024/TT-BNNPTNT.",
      targets: [
        "Hoạt chất độc thần kinh Carbamate bị cấm tuyệt đối",
        "Cấm dùng trên sầu riêng và mọi loại cây ăn trái xuất khẩu",
        "GACC đình chỉ ngay mã vùng trồng nếu phát hiện tồn dư",
      ],
      stage: "Nghiêm cấm tuyệt đối ở mọi giai đoạn sinh trưởng của cây",
      dosage: "0 g (TUYỆT ĐỐI KHÔNG SỬ DỤNG)",
      instructions: [
        "Cấm mua bán, tàng trữ và sử dụng trong toàn bộ vùng trồng được cấp mã số PUC.",
        "Mọi lô hàng sầu riêng phát hiện tồn dư Carbaryl sẽ bị Hải quan cửa khẩu từ chối thông quan và tịch thu tiêu hủy.",
        "Bà con nông hộ sử dụng hoạt chất cấm sẽ bị đình chỉ tư cách xã viên HTX và thu hồi mã vùng trồng liên kết.",
      ],
    };
  }

  return {
    usage: "Đặc trị sâu bệnh hại sầu riêng theo danh mục thuốc BVTV được phép sử dụng ở Việt Nam và quy trình IPM VietGAP 2026.",
    targets: ["Bệnh xì mủ, héo ngọn, đốm lá, thán thư", "Rệp sáp bột hai tua dài, rầy nhảy, sâu đục quả, nhện đỏ"],
    stage: "Sử dụng theo ngưỡng kinh tế và nguyên tắc 4 đúng (đúng thuốc, đúng lúc, đúng liều lượng, đúng cách)",
    dosage: "Pha theo tỷ lệ khuyến cáo in trên nhãn bao bì của nhà sản xuất",
    instructions: [
      "Trang bị đầy đủ đồ bảo hộ khi pha chế và phun thuốc.",
      "Phun ướt đều mặt lá vào sáng sớm hoặc chiều mát.",
      "Tuân thủ nghiêm ngặt thời gian cách ly trước thu hoạch (PHI).",
    ],
  };
}

export function PesticideDetailModal({
  item,
  onClose,
}: {
  item: PesticideDto;
  onClose: () => void;
}) {
  const sheetClose = useSheetClose();
  const closeModal = sheetClose ?? onClose;
  const status = PESTICIDE_STATUS[item.status];
  const isAllowed = item.status === "allowed";
  const isRestricted = item.status === "restricted";
  const imgSrc = getPesticideImage(item);
  const efficacy = getPesticideEfficacy(item);

  return (
    <div className="pt-pesticide-modal-body">
      <div className="pt-pesticide-showcase-wrap">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={imgSrc}
          alt={item.name}
          loading="lazy"
          decoding="async"
          className="pt-pesticide-showcase-img"
        />
      </div>

      <div className="pt-pesticide-header-info">
        <div className="pt-modal-meta-stack">
          <span
            className={`pt-modal-meta-line ${item.status === "banned"
              ? "is-danger"
              : item.status === "restricted"
                ? "is-warn"
                : "is-ok"
              }`}
          >
            {status.label}
          </span>
        </div>
        <h3 className="pt-pesticide-modal-title">{item.name}</h3>
        <p className="pt-pesticide-modal-mfg">
          Nhà sản xuất: <strong>{item.manufacturer ?? "Map Pacific / Cục BVTV"}</strong>
        </p>
      </div>

      <div className="pt-pesticide-efficacy-card">
        <div className="pt-efficacy-row">
          <span className="pt-efficacy-label">Công dụng chính</span>
          <p className="pt-efficacy-desc">{efficacy.usage}</p>
        </div>

        <div className="pt-efficacy-row">
          <span className="pt-efficacy-label">Đối tượng phòng trừ & Bệnh hại</span>
          <ul className="pt-efficacy-bullet-list">
            {efficacy.targets.map((target) => (
              <li key={target} className="pt-efficacy-bullet-item">
                {target}
              </li>
            ))}
          </ul>
        </div>

        {efficacy.stage && (
          <div className="pt-efficacy-timing">
            <span>Thời điểm khuyến nghị:</span>
            <strong>{efficacy.stage}</strong>
          </div>
        )}

        <div className="pt-efficacy-row" style={{ marginTop: "6px" }}>
          <span className="pt-efficacy-label">Hướng dẫn sử dụng & Liều lượng pha phun</span>
          <div className="pt-instruction-dosage-box">
            <span className="pt-instruction-dosage-label">Liều lượng khuyến cáo:</span>
            <strong className="pt-instruction-dosage-val">{efficacy.dosage}</strong>
          </div>
          <ul className="pt-efficacy-bullet-list">
            {efficacy.instructions.map((ins, idx) => (
              <li key={idx} className="pt-efficacy-bullet-item">
                {ins}
              </li>
            ))}
          </ul>
        </div>
      </div>

      <div className="pt-pesticide-modal-specs">
        <h4 className="pt-pesticide-modal-section-title">Thông số kỹ thuật & Tiêu chuẩn</h4>
        <div className="pt-pesticide-specs-grid">
          <div className="pt-pesticide-spec-card">
            <span className="pt-pesticide-spec-label">Hoạt chất chính</span>
            <strong className="pt-pesticide-spec-value">{item.activeIngredient}</strong>
            <span className="pt-pesticide-spec-hint">Hàm lượng: {item.concentration ?? "Đạt chuẩn đăng ký"}</span>
          </div>

          <div className="pt-pesticide-spec-card">
            <span className="pt-pesticide-spec-label">Thời gian cách ly (PHI)</span>
            <strong className="pt-pesticide-spec-value pt-spec-highlight">
              {item.isolationDays != null ? `${item.isolationDays} ngày` : "Không áp dụng"}
            </strong>
            <span className="pt-pesticide-spec-hint">Ngừng phun trước khi thu hoạch</span>
          </div>

          <div className="pt-pesticide-spec-card">
            <span className="pt-pesticide-spec-label">Mức dư lượng tối đa (MRL)</span>
            <strong className="pt-pesticide-spec-value">
              {item.mrlMgKg != null ? `${item.mrlMgKg} mg/kg` : "—"}
            </strong>
            <span className="pt-pesticide-spec-hint">Chuẩn VietGAP & Nghị định thư GACC</span>
          </div>

          <div className="pt-pesticide-spec-card">
            <span className="pt-pesticide-spec-label">Tình trạng kiểm soát</span>
            <strong className="pt-pesticide-spec-value">
              {isAllowed ? "Được phép sử dụng" : isRestricted ? "Kiểm soát đặc biệt" : "Cấm lưu hành"}
            </strong>
            <span className="pt-pesticide-spec-hint">Thông tư 10/2024/TT-BNNPTNT</span>
          </div>
        </div>
      </div>

      <div className={`pt-pesticide-alert-box pt-pesticide-alert-${item.status}`}>
        <div className="pt-pesticide-alert-content">
          <strong>
            {isAllowed
              ? "Quy định canh tác an toàn sinh học VietGAP"
              : isRestricted
                ? "Cảnh báo kiểm soát dư lượng nghiêm ngặt"
                : "Cảnh báo đỏ: Nghiêm cấm tuyệt đối"}
          </strong>
          <p>
            {isAllowed
              ? "Thuốc nằm trong danh mục được phép sử dụng phòng trừ sâu rầy trên sầu riêng. Bà con cần tuân thủ đúng liều lượng khuyến cáo, ghi chép nhật ký phun và đảm bảo đủ thời gian cách ly trước ngày thu hoạch."
              : isRestricted
                ? "Hoạt chất có nguy cơ tồn dư kéo dài. Chỉ sử dụng khi dịch hại bùng phát mạnh và có sự đồng ý của cán bộ kỹ thuật HTX hoặc Chi cục Trồng trọt & BVTV."
                : "Hoạt chất Carbaryl đã bị Hải quan Trung Quốc (GACC) và Bộ Nông nghiệp & PTNT cấm hoàn toàn. Bất kỳ lô hàng nào phát hiện tồn dư sẽ bị tiêu hủy và đình chỉ mã vùng trồng."}
          </p>
        </div>
      </div>

      <div className="pt-pesticide-safety-tips">
        <h4 className="pt-pesticide-modal-section-title">Nguyên tắc an toàn & bảo vệ môi trường</h4>
        <ul className="pt-pesticide-safety-list">
          <li>Trang bị đầy đủ khẩu trang, kính chắn giọt bắn, găng tay và ủng bảo hộ khi pha chế và phun thuốc.</li>
          <li>Không phun ngược hướng gió, không phun vào những ngày nắng gắt trên 35°C hoặc khi trời sắp có mưa.</li>
          <li>Vỏ chai, bao bì sau khi dùng phải súc rửa 3 lần, thu gom về đúng bể chứa rác nguy hại của thôn/xã.</li>
        </ul>
      </div>

      <div className="pt-training-modal-actions">
        <button
          type="button"
          className="pt-btn pt-btn-primary"
          style={{ width: "100%", justifyContent: "center" }}
          onClick={closeModal}
        >
          Đã hiểu & Đóng
        </button>
      </div>
    </div>
  );
}

const DEFAULT_PESTICIDES: PesticideDto[] = [
  {
    id: 1,
    name: "ABT 2WP (Sinh học Bt + Abamectin)",
    activeIngredient: "Abamectin 9g/kg + Bacillus thuringiensis var. kurstaki 11g/kg",
    concentration: "9 g/kg + 11 g/kg",
    manufacturer: "Viện Bảo vệ thực vật / Sinh học VN",
    mrlMgKg: 0.01,
    isolationDays: 5,
    status: "allowed",
  },
  {
    id: 2,
    name: "Trắng xanh WP (Nấm xanh – Nấm trắng)",
    activeIngredient: "Beauveria bassiana 1×10⁹ bào tử/g + Metarhizium anisopliae 0,5×10⁹ bào tử/g",
    concentration: "1,5×10⁹ bào tử/g",
    manufacturer: "Viện Bảo vệ thực vật (PPRI)",
    mrlMgKg: null,
    isolationDays: 3,
    status: "allowed",
  },
  {
    id: 3,
    name: "Bitadin WP (Sinh học Bt + Granulosis virus)",
    activeIngredient: "Bacillus thuringiensis var. kurstaki 16.000 IU + Granulosis virus 10⁸ PIB",
    concentration: "16.000 IU + 10⁸ PIB",
    manufacturer: "Viện Bảo vệ thực vật (PPRI)",
    mrlMgKg: null,
    isolationDays: 3,
    status: "allowed",
  },
  {
    id: 4,
    name: "Chế phẩm Vi sinh Trichoderma – Bacillus – Streptomyces",
    activeIngredient: "Trichoderma spp. + Bacillus spp. + Streptomyces spp.",
    concentration: "≥ 10⁸ bào tử/g(ml)",
    manufacturer: "Viện Khoa học Nông nghiệp Việt Nam (VAAS)",
    mrlMgKg: null,
    isolationDays: 0,
    status: "allowed",
  },
  {
    id: 5,
    name: "Acrobat MZ 90/600 WP",
    activeIngredient: "Dimethomorph 90g/kg + Mancozeb 600g/kg",
    concentration: "90 g/kg + 600 g/kg",
    manufacturer: "BASF",
    mrlMgKg: 0.05,
    isolationDays: 14,
    status: "allowed",
  },
  {
    id: 6,
    name: "Agri-Fos 400SL",
    activeIngredient: "Phosphorous acid",
    concentration: "400 g/l",
    manufacturer: "Agrichem (Úc)",
    mrlMgKg: 2.0,
    isolationDays: 7,
    status: "allowed",
  },
  {
    id: 7,
    name: "Ridomil Gold 68WG",
    activeIngredient: "Metalaxyl-M 40g/kg + Mancozeb 640g/kg",
    concentration: "40 g/kg + 640 g/kg",
    manufacturer: "Syngenta",
    mrlMgKg: 0.05,
    isolationDays: 14,
    status: "allowed",
  },
  {
    id: 8,
    name: "Anvil 5SC (Huivil)",
    activeIngredient: "Hexaconazole ≥ 85%",
    concentration: "50 g/l",
    manufacturer: "Syngenta",
    mrlMgKg: 0.05,
    isolationDays: 14,
    status: "allowed",
  },
  {
    id: 9,
    name: "Nativo 750WG",
    activeIngredient: "Trifloxystrobin + Tebuconazole",
    concentration: "750 g/kg",
    manufacturer: "Bayer CropScience",
    mrlMgKg: 0.05,
    isolationDays: 14,
    status: "allowed",
  },
  {
    id: 10,
    name: "Antracol 70WP",
    activeIngredient: "Propineb (Metiram complex)",
    concentration: "700 g/kg",
    manufacturer: "Bayer CropScience",
    mrlMgKg: 0.1,
    isolationDays: 10,
    status: "allowed",
  },
  {
    id: 11,
    name: "Movento 150OD",
    activeIngredient: "Spirotetramat ≥ 96%",
    concentration: "150 g/l",
    manufacturer: "Bayer CropScience",
    mrlMgKg: 0.05,
    isolationDays: 14,
    status: "allowed",
  },
  {
    id: 12,
    name: "Penalty 40WP",
    activeIngredient: "Acetamiprid 20% + Buprofezin 20%",
    concentration: "20% + 20% (400 g/kg)",
    manufacturer: "Nihon Nohyaku / Map Pacific",
    mrlMgKg: 0.05,
    isolationDays: 14,
    status: "allowed",
  },
  {
    id: 13,
    name: "Sida 20WP",
    activeIngredient: "Dinotefuran ≥ 89%",
    concentration: "200 g/kg",
    manufacturer: "Mitsui Chemicals / BVTV",
    mrlMgKg: 0.05,
    isolationDays: 14,
    status: "allowed",
  },
  {
    id: 14,
    name: "Confidor 200SL + Dầu khoáng SK Enspray 99EC",
    activeIngredient: "Imidacloprid ≥ 96% + Petroleum spray oil",
    concentration: "200 g/l + 99% EC",
    manufacturer: "Bayer / SK Energy",
    mrlMgKg: 0.05,
    isolationDays: 14,
    status: "allowed",
  },
  {
    id: 15,
    name: "Ascend 20SP",
    activeIngredient: "Acetamiprid ≥ 97%",
    concentration: "200 g/kg",
    manufacturer: "Nisso / BVTV",
    mrlMgKg: 0.05,
    isolationDays: 14,
    status: "allowed",
  },
  {
    id: 16,
    name: "Acnipyram / Nitensuper + Applaud / Butyl",
    activeIngredient: "Nitenpyram + Buprofezin",
    concentration: "500 g/kg",
    manufacturer: "Nihon Nohyaku / BVTV",
    mrlMgKg: 0.05,
    isolationDays: 14,
    status: "allowed",
  },
  {
    id: 17,
    name: "Buprofezin 400SC",
    activeIngredient: "Buprofezin",
    concentration: "400 g/l",
    manufacturer: "Map Pacific",
    mrlMgKg: 0.05,
    isolationDays: 14,
    status: "allowed",
  },
  {
    id: 18,
    name: "Abamectin 1.8EC",
    activeIngredient: "Abamectin",
    concentration: "1.8%",
    manufacturer: "Syngenta",
    mrlMgKg: 0.01,
    isolationDays: 7,
    status: "allowed",
  },
  {
    id: 19,
    name: "Imidacloprid 70WG",
    activeIngredient: "Imidacloprid",
    concentration: "70%",
    manufacturer: "Bayer",
    mrlMgKg: 0.05,
    isolationDays: 14,
    status: "allowed",
  },
  {
    id: 20,
    name: "Emamectin 1.9EC",
    activeIngredient: "Emamectin benzoate",
    concentration: "1.9%",
    manufacturer: "Rotam",
    mrlMgKg: 0.02,
    isolationDays: 10,
    status: "allowed",
  },
  {
    id: 21,
    name: "Chlorpyrifos 40EC",
    activeIngredient: "Chlorpyrifos",
    concentration: "40%",
    manufacturer: "Dow AgroSciences",
    mrlMgKg: 0.05,
    isolationDays: 21,
    status: "restricted",
  },
  {
    id: 22,
    name: "Carbaryl 80WP",
    activeIngredient: "Carbaryl",
    concentration: "80%",
    manufacturer: "Various",
    mrlMgKg: null,
    isolationDays: null,
    status: "banned",
  },
];

export function PesticidesList() {
  const { data: apiData } = useSharedQuery<ListResponse<PesticideDto> | PesticideDto[]>("/pesticides?pageSize=500");
  const data = useMemo(() => {
    const rows = Array.isArray(apiData) ? apiData : (apiData?.data ?? []);
    return rows.length > 0 ? rows : DEFAULT_PESTICIDES;
  }, [apiData]);
  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);
  const [statusFilter, setStatusFilter] = usePersistedState<StatusFilter>("learn:pest:status", "all");
  const [selectedPesticide, setSelectedPesticide] = usePersistedRecordSelection(
    "learn:pest:selected",
    data,
    (it) => it.id,
  );

  const counts = useMemo(() => {
    return {
      all: data.length,
      allowed: data.filter((d) => d.status === "allowed").length,
      restricted: data.filter((d) => d.status === "restricted").length,
      banned: data.filter((d) => d.status === "banned").length,
    };
  }, [data]);

  const indexedData = useMemo(
    () =>
      data.map((item) => ({
        item,
        haystack: `${item.name} ${item.activeIngredient} ${item.manufacturer ?? ""}`.toLowerCase(),
      })),
    [data],
  );

  const shown = useMemo(() => {
    const q = deferredQuery.trim().toLowerCase();
    return indexedData
      .filter(({ item, haystack }) => {
        const matchesQuery = !q || haystack.includes(q);
        const matchesStatus = statusFilter === "all" || item.status === statusFilter;
        return matchesQuery && matchesStatus;
      })
      .map((entry) => entry.item);
  }, [indexedData, deferredQuery, statusFilter]);

  const progressive = useProgressiveCount(shown.length, 16, 16, `${deferredQuery}|${statusFilter}`);
  const visiblePesticides = shown.slice(0, progressive.visibleCount);

  return (
    <section className="pt-pest-section" aria-labelledby="pesticide-heading">
      <div className="pt-pest-header">
        <h2 id="pesticide-heading" className="pt-pest-title">
          Danh mục thuốc BVTV
        </h2>
      </div>

      <div className="pt-pest-wrap">
        <div className="pt-pest-search-box">
          <Search size={16} className="pt-pest-search-icon" aria-hidden="true" />
          <input
            className="pt-pest-search-input"
            type="search"
            placeholder="Tìm theo tên thuốc, hoạt chất hoặc hãng..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="Tìm kiếm thuốc bảo vệ thực vật"
          />
          {query && (
            <button
              type="button"
              className="pt-pest-search-clear"
              onClick={() => setQuery("")}
              aria-label="Xóa từ khóa tìm kiếm"
            >
              <CloseCircleIcon size={20} />
            </button>
          )}
        </div>

        <FadeFilterBar ariaLabel="Lọc theo trạng thái thuốc" activeKey={statusFilter}>
          <button
            type="button"
            className={`pt-pest-filter-chip ${statusFilter === "all" ? "is-active" : ""}`}
            onClick={() => setStatusFilter("all")}
          >
            Tất cả <span className="pt-pest-filter-count">{counts.all}</span>
          </button>
          <button
            type="button"
            className={`pt-pest-filter-chip is-allowed ${statusFilter === "allowed" ? "is-active" : ""}`}
            onClick={() => setStatusFilter("allowed")}
          >
            Được phép <span className="pt-pest-filter-count">{counts.allowed}</span>
          </button>
          <button
            type="button"
            className={`pt-pest-filter-chip is-restricted ${statusFilter === "restricted" ? "is-active" : ""}`}
            onClick={() => setStatusFilter("restricted")}
          >
            Hạn chế <span className="pt-pest-filter-count">{counts.restricted}</span>
          </button>
          <button
            type="button"
            className={`pt-pest-filter-chip is-banned ${statusFilter === "banned" ? "is-active" : ""}`}
            onClick={() => setStatusFilter("banned")}
          >
            Bị cấm <span className="pt-pest-filter-count">{counts.banned}</span>
          </button>
        </FadeFilterBar>

        <div className="pt-pest-list">
          {visiblePesticides.map((item) => {
            const imgSrc = getPesticideImage(item);

            return (
              <article
                key={item.id}
                className={`pt-pest-card pt-pest-card-${item.status}`}
                onClick={() => setSelectedPesticide(item)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    setSelectedPesticide(item);
                  }
                }}
                title="Bấm để xem chi tiết thuốc BVTV"
              >
                <div className="pt-pest-card-img-wrap">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={imgSrc}
                    alt={item.name}
                    loading="lazy"
                    decoding="async"
                    className="pt-pest-card-img"
                  />
                </div>

                <div className="pt-pest-card-content">
                  <h3 className="pt-pest-card-name">{item.name}</h3>
                </div>
                <DetailArrowIcon className="pt-widget-item-arrow" size={22} />
              </article>
            );
          })}
        </div>

        <ProgressiveListFooter
          hasMore={progressive.hasMore}
          remainingCount={progressive.remainingCount}
          sentinelRef={progressive.sentinelRef}
          onShowMore={progressive.showMore}
          unitLabel="thuốc"
        />

        {shown.length === 0 && (
          <EmptyState icon="search" variant="pesticide">Không tìm thấy thuốc phù hợp với tiêu chí lọc.</EmptyState>
        )}

        {selectedPesticide && (
          <Sheet
            title="Chi tiết thuốc BVTV"
            className="pt-learn-sheet"
            onClose={() => setSelectedPesticide(null)}
          >
            <PesticideDetailModal
              item={selectedPesticide}
              onClose={() => setSelectedPesticide(null)}
            />
          </Sheet>
        )}
      </div>
    </section>
  );
}
