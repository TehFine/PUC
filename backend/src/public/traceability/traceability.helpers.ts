import {
  rewritePublicFileUrlWithTicket,
  type MediaTicketAuthBinding,
} from "../../common/crypto/media-ticket";
import { CUNE_ADMIN_LOCATION, EAKHAL_ADMIN_LOCATION } from "../../common/crud/village-scope";
import { camelRow, formatDateIsoVn } from "../../common/sql/rows";
import {
  DEFAULT_COOP_NAME,
  type PackhouseLiveStatus,
  type ResolvedFieldAuditPass,
  type ResolvedTemporaryTraceGrant,
  type TimelineStep,
  type TraceRequestContext,
  type ZoneLiveStatus,
} from "./traceability.types";

/** Che số điện thoại cá nhân nông hộ khi mở quyền tạm thời không đăng nhập cán bộ (ví dụ `0905123456` -> `090*****56`). */
export function maskFarmerPhone(raw: unknown): string | null {
  const s = typeof raw === "string" ? raw.trim() : "";
  if (!s) return null;
  if (s.length <= 4) return "****";
  return `${s.slice(0, 3)}${"*".repeat(Math.max(3, s.length - 5))}${s.slice(-2)}`;
}

const TRACE_PREFIX_STRIP_RE =
  /^(?:mã\s*sự\s*kiện|ma\s*su\s*kien|sự\s*kiện|su\s*kien|mã\s*vùng|ma\s*vung|mã\s*thửa|ma\s*thua|mã\s*lô|ma\s*lo|mã\s*hộ|ma\s*ho|nông\s*hộ|nong\s*ho|thùng|thung|thửa|thua|lô|lo|hộ|ho|mã|ma|puc|phc|tem)(?:\s*[:#]\s*|\s+[-–]?\s*)/iu;

/** Chuẩn hóa mã tra cứu người dùng nhập hoặc dán (bỏ tiền tố tiếng Việt phổ biến có dấu phân cách và khoảng trắng thừa). */
export function normalizeTraceLookupCode(raw: string): string {
  return raw
    .slice(0, 256)
    .trim()
    .replace(TRACE_PREFIX_STRIP_RE, "")
    .replace(/\s+/g, "");
}

/**
 * Biểu thức SQL trả mảng JSON đường dẫn ảnh/video minh chứng hiện trường qua `public_token`,
 * loại trừ cứng các mục đích nội bộ và ảnh hóa đơn mua vật tư (`care_milestone_declarations.invoice_photo_*`).
 */
export function safeFieldPhotoUrlsSql(
  idsColumn: string,
  fallbackColumn: string,
  hasMilestoneInvoices: boolean,
): string {
  const excludeInvoicesClause = hasMilestoneInvoices
    ? `AND NOT EXISTS (
         SELECT 1 FROM care_milestone_declarations cmd_inv
         WHERE cmd_inv.invoice_photo_id = a_pub.id
            OR a_pub.id = ANY(cmd_inv.invoice_photo_ids)
       )`
    : "";
  return `COALESCE(
    (
      SELECT jsonb_agg(
        CASE
          WHEN a_pub.mime_type = 'video/webm' THEN '/api/public/files/' || a_pub.public_token || '/video.webm'
          WHEN a_pub.mime_type LIKE 'video/%' THEN '/api/public/files/' || a_pub.public_token || '/video.mp4'
          ELSE '/api/public/files/' || a_pub.public_token
        END
        ORDER BY u_pub.ord
      )
      FROM unnest(
        CASE
          WHEN cardinality(${idsColumn}) > 0 THEN ${idsColumn}
          WHEN ${fallbackColumn} IS NOT NULL THEN ARRAY[${fallbackColumn}]
          ELSE ARRAY[]::bigint[]
        END
      ) WITH ORDINALITY AS u_pub(att_id, ord)
      JOIN attachments a_pub ON a_pub.id = u_pub.att_id
      WHERE a_pub.purpose NOT IN ('approval', 'violation', 'harvest', 'stamp')
        ${excludeInvoicesClause}
    ),
    '[]'::jsonb
  )`;
}

export function normalizeEvidenceMediaRows<T extends Record<string, unknown> = Record<string, unknown>>(
  rows: Record<string, unknown>[],
): T[] {
  return rows.map((rawRow) => {
    const converted = camelRow<Record<string, unknown>>(rawRow);
    const rawUrls = Array.isArray(converted.photoUrls) ? converted.photoUrls : [];
    const cleanUrls = rawUrls
      .filter((u): u is string => typeof u === "string" && u.trim().length > 0)
      .map((u) => u.trim());
    const fallbackSingle =
      typeof converted.photoUrl === "string" && converted.photoUrl.trim().length > 0
        ? converted.photoUrl.trim()
        : null;
    if (cleanUrls.length === 0 && fallbackSingle) {
      cleanUrls.push(fallbackSingle);
    }
    converted.photoUrls = cleanUrls;
    converted.photoUrl = cleanUrls[0] ?? null;
    return converted as T;
  });
}

export function addDaysIso(isoDate: string | null | undefined, days: number): string | null {
  if (!isoDate) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(isoDate));
  if (!m) return null;
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + days));
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}

export function toIsoDateOnly(val: unknown): string | null {
  if (!val) return null;
  if (val instanceof Date) {
    if (Number.isNaN(val.getTime())) return null;
    return formatDateIsoVn(val);
  }
  const s = String(val).trim();
  const exactDate = /^(\d{4}-\d{2}-\d{2})$/.exec(s);
  if (exactDate) return exactDate[1];
  const parsed = new Date(s);
  if (!Number.isNaN(parsed.getTime())) {
    return formatDateIsoVn(parsed);
  }
  const prefixDate = /^(\d{4}-\d{2}-\d{2})/.exec(s);
  return prefixDate ? prefixDate[1] : null;
}

export function maxIsoDate(candidates: ReadonlyArray<unknown>): string | null {
  let best: string | null = null;
  for (const c of candidates) {
    const iso = toIsoDateOnly(c);
    if (iso && (!best || iso > best)) {
      best = iso;
    }
  }
  return best;
}

/**
 * Chuẩn hóa địa danh hành chính sau sáp nhập:
 * "Xã Cư Né, Huyện Krông Búk" / "Xã Cư Né" / "Huyện Krông Búk" -> "Xã Krông Búk",
 * đồng thời giữ nguyên danh xưng pháp nhân "Hợp tác xã ... Cư Né".
 */
export function normalizeKrongBukAdminText(val: string): string {
  if (!val || !val.trim()) return val;
  if (/^(?:xã\s+)?cư\s+né$/i.test(val.trim())) return "Xã Krông Búk";
  let res = val
    .replace(/HỢP TÁC XÃ/g, "__PUC_HTX_UPPER__")
    .replace(/Hợp Tác Xã/g, "__PUC_HTX_TITLE2__")
    .replace(/Hợp tác xã/g, "__PUC_HTX_TITLE__")
    .replace(/hợp tác xã/g, "__PUC_HTX_LOWER__");

  res = res
    .replace(/(XÃ\s+EA\s+KH(?:Ă|A)L)\s*(?:[-–,])\s*(?:HUYỆN\s+|XÃ\s+)?KR(?:Ô|O)NG\s+B(?:Ú|U)K/g, "$1")
    .replace(/((?:Xã|xã)\s+Ea\s+Kh(?:ă|a)l)\s*(?:[-–,])\s*(?:Huyện\s+|huyện\s+|Xã\s+|xã\s+)?Kr(?:ô|o)ng\s+B(?:ú|u)k/g, "$1")
    .replace(/XÃ\s+CƯ\s+NÉ\s*(?:[-–,]|VÀ)\s*(?:HUYỆN\s+)?KR(?:Ô|O)NG\s+B(?:Ú|U)K/g, "XÃ KRÔNG BÚK")
    .replace(/Xã\s+Cư\s+Né\s*(?:[-–,]|và)\s*(?:Huyện\s+|huyện\s+)?Kr(?:ô|o)ng\s+B(?:ú|u)k/g, "Xã Krông Búk")
    .replace(/xã\s+Cư\s+Né\s*(?:[-–,]|và)\s*(?:huyện\s+|Huyện\s+)?Kr(?:ô|o)ng\s+B(?:ú|u)k/g, "xã Krông Búk")
    .replace(/xã\s+cư\s+né\s*(?:[-–,]|và)\s*(?:huyện\s+)?kr(?:ô|o)ng\s+b(?:ú|u)k/gi, "xã Krông Búk")
    .replace(/((?:Thôn|thôn|Buôn|buôn)\s+[^,;()\n]{1,40}?\s*[-–,]\s*)Cư\s+Né(?:\s*[-–,]\s*(?:Huyện\s+|huyện\s+|Xã\s+|xã\s+)?Kr(?:ô|o)ng\s+B(?:ú|u)k)?/g, "$1Xã Krông Búk")
    .replace(/(,\s*)Cư\s+Né(?:\s*,\s*(?:Huyện\s+|huyện\s+|Xã\s+|xã\s+)?Kr(?:ô|o)ng\s+B(?:ú|u)k)/g, "$1Xã Krông Búk")
    .replace(/(,\s*)Cư\s+Né(\s*,\s*(?:Tỉnh\s+|tỉnh\s+)?Đắk\s+Lắk)/g, "$1Xã Krông Búk$2")
    .replace(/XÃ\s+CƯ\s+NÉ/g, "XÃ KRÔNG BÚK")
    .replace(/Xã\s+Cư\s+Né/g, "Xã Krông Búk")
    .replace(/xã\s+Cư\s+Né/g, "xã Krông Búk")
    .replace(/xã\s+cư\s+né/gi, "xã Krông Búk")
    .replace(/HUYỆN\s+KR(?:Ô|O)NG\s+B(?:Ú|U)K/g, "XÃ KRÔNG BÚK")
    .replace(/Huyện\s+Kr(?:ô|o)ng\s+B(?:ú|u)k/g, "Xã Krông Búk")
    .replace(/huyện\s+Kr(?:ô|o)ng\s+B(?:ú|u)k/g, "xã Krông Búk")
    .replace(/Xã\s+Krong\s+Buk/g, "Xã Krông Búk")
    .replace(/xã\s+Krong\s+Buk/g, "xã Krông Búk")
    .replace(/(Xã\s+Krông\s+Búk)(?:\s*[-–,]\s*(?:Xã\s+)?Krông\s+Búk)+/gi, "$1");

  return res
    .replace(/__PUC_HTX_UPPER__/g, "HỢP TÁC XÃ")
    .replace(/__PUC_HTX_TITLE2__/g, "Hợp Tác Xã")
    .replace(/__PUC_HTX_TITLE__/g, "Hợp tác xã")
    .replace(/__PUC_HTX_LOWER__/g, "hợp tác xã");
}

/** Chuẩn hóa địa danh hành chính cấp xã/tỉnh (không bao giờ lộ địa chỉ nhà riêng của hộ). */
export function resolveAdminLocation(village?: unknown, zoneCode?: unknown): string {
  const v = typeof village === "string" ? village.trim() : "";
  const z = typeof zoneCode === "string" ? zoneCode.trim() : "";
  if (/ea\s*kh[aă]l|ea\s*k'?s[oô]/i.test(v) || /^66-PUC-SR0001-/i.test(z)) {
    return EAKHAL_ADMIN_LOCATION;
  }
  return CUNE_ADMIN_LOCATION;
}

export function buildFiveStepTimeline(params: {
  eventCodePrefix?: string | null;
  pucCode: string;
  pucStatus: ZoneLiveStatus;
  packhouseStatus: PackhouseLiveStatus;
  lastFarmCheckOn: string | null;
  latestMinuteCode?: string | null;
  participatingHouseholdCount?: number;
  harvestedOn: string | null;
  weightTons?: number | null;
  avgBrix?: number | null;
  packedOn: string | null;
  packhouseName: string;
  packhouseCode: string;
  gradeAPct?: number | null;
  treatmentMethod?: string | null;
  latestLabOn: string | null;
  latestLabName: string | null;
  latestLabResult: string | null;
  latestLabCode?: string | null;
  latestLabCdMgKg?: number | null;
  latestLabResidueMgKg?: number | null;
  latestLabYellowO?: boolean | null;
  exportedOn: string | null;
  lotStatus: string;
  market: string;
  revokedReason?: string | null;
  phytoCertNo?: string | null;
  transporter?: string | null;
  vehiclePlate?: string | null;
  temperatureC?: number | null;
}): TimelineStep[] {
  const cleanEvtPrefix = (params.eventCodePrefix || params.pucCode || "PUC")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, "-")
    .replace(/-{2,}/g, "-")
    .slice(0, 48);
  const isRevoked = params.lotStatus === "revoked";
  const isExported = params.lotStatus === "exported";
  const isDelivered = params.lotStatus === "delivered";
  const isInTransit = params.lotStatus === "in_transit";
  const pucWarn = params.pucStatus === "suspended" || params.pucStatus === "revoked";
  const phcWarn = params.packhouseStatus !== "active";

  const hhNote =
    params.participatingHouseholdCount && params.participatingHouseholdCount > 0
      ? `, liên kết ${params.participatingHouseholdCount} hộ thành viên`
      : "";
  const minuteNote = params.latestMinuteCode ? ` (Biên bản gần nhất: ${params.latestMinuteCode})` : "";
  const isPackedCompleted =
    Boolean(params.packedOn) ||
    isExported ||
    isDelivered ||
    isInTransit ||
    (params.gradeAPct !== null && params.gradeAPct !== undefined && Number(params.gradeAPct) > 0) ||
    Boolean(params.treatmentMethod && params.treatmentMethod.trim());

  const harvestParts: string[] = [];
  if (params.weightTons && params.weightTons > 0) {
    harvestParts.push(`sản lượng ${Number(params.weightTons.toFixed(3))} tấn`);
  }
  if (params.avgBrix !== null && params.avgBrix !== undefined && Number(params.avgBrix) > 0) {
    harvestParts.push(`độ ngọt bình quân ${params.avgBrix}° Brix`);
  }
  const harvestMetricsSuffix = harvestParts.length > 0 ? ` (${harvestParts.join(", ")})` : "";

  const packingParts: string[] = [];
  if (params.treatmentMethod && params.treatmentMethod.trim()) {
    packingParts.push(params.treatmentMethod.trim());
  } else {
    packingParts.push("Làm sạch, phân hạng trái thương phẩm, đóng thùng định danh lô");
  }
  if (params.gradeAPct !== null && params.gradeAPct !== undefined && Number(params.gradeAPct) > 0) {
    packingParts.push(`tỷ lệ Hạng A đạt ${params.gradeAPct}%`);
  }

  const labMetricsParts: string[] = [];
  if (params.latestLabCdMgKg !== null && params.latestLabCdMgKg !== undefined) {
    labMetricsParts.push(`Cd ${params.latestLabCdMgKg} mg/kg`);
  }
  if (params.latestLabYellowO !== null && params.latestLabYellowO !== undefined) {
    labMetricsParts.push(params.latestLabYellowO ? "Phát hiện Vàng O" : "Không Vàng O");
  }
  if (params.latestLabResidueMgKg !== null && params.latestLabResidueMgKg !== undefined) {
    labMetricsParts.push(`dư lượng BVTV ${params.latestLabResidueMgKg} mg/kg`);
  }
  const labMetricsText = labMetricsParts.length > 0 ? ` (${labMetricsParts.join(", ")})` : "";

  const coldChainParts: string[] = [];
  if (params.transporter) {
    coldChainParts.push(
      params.vehiclePlate ? `${params.transporter} (${params.vehiclePlate})` : params.transporter,
    );
  } else if (params.vehiclePlate) {
    coldChainParts.push(`Xe ${params.vehiclePlate}`);
  }
  if (params.temperatureC !== null && params.temperatureC !== undefined) {
    coldChainParts.push(`bảo quản ${params.temperatureC}°C`);
  }
  const coldChainSuffix = coldChainParts.length > 0 ? ` - Vận chuyển: ${coldChainParts.join(", ")}` : "";

  const pucLabel = params.pucCode || "chưa đăng ký";
  const packhouseUnit =
    params.packhouseName && params.packhouseCode
      ? `${params.packhouseName} (${params.packhouseCode})`
      : params.packhouseName || params.packhouseCode || "Chưa cập nhật cơ sở đóng gói";
  const exportUnit = params.packhouseName
    ? `${params.packhouseName} và Cơ quan Kiểm dịch thực vật`
    : "Cơ quan Kiểm dịch thực vật";

  return [
    {
      step: 1,
      key: "orchard",
      eventCode: `EVT-${cleanEvtPrefix}-01-PUC`,
      title: "Vườn trồng",
      date: params.lastFarmCheckOn,
      responsibleUnit: DEFAULT_COOP_NAME,
      detail: pucWarn
        ? `Cảnh báo: Mã vùng trồng ${pucLabel} hiện đang ở trạng thái tạm dừng hoặc thu hồi hiệu lực`
        : `Mã vùng trồng ${pucLabel}${hhNote}, theo dõi nhật ký VietGAP và thời gian cách ly an toàn${minuteNote}`,
      status: pucWarn ? "warning" : "completed",
    },
    {
      step: 2,
      key: "harvest",
      eventCode: `EVT-${cleanEvtPrefix}-02-HARV`,
      title: "Thu hoạch",
      date: params.harvestedOn,
      responsibleUnit: "Tổ thu hoạch và Kỹ thuật HTX Cư Né",
      detail: params.harvestedOn
        ? `Thu hái đúng độ chín tự nhiên, phân loại sơ bộ và gom lô nguyên liệu tại vườn${harvestMetricsSuffix}`
        : "Chưa ghi nhận mốc thu hoạch lô thương phẩm",
      status: params.harvestedOn ? "completed" : "upcoming",
    },
    {
      step: 3,
      key: "packing",
      eventCode: `EVT-${cleanEvtPrefix}-03-PACK`,
      title: "Đóng gói",
      date: params.packedOn,
      responsibleUnit: packhouseUnit,
      detail: phcWarn
        ? `Cảnh báo: Cơ sở đóng gói ${params.packhouseCode || "liên kết"} hiện đang tạm dừng hoặc ngừng hoạt động`
        : isPackedCompleted
          ? `${packingParts.join(", ")} và dán tem mã QR truy xuất`
          : "Đang chờ tiếp nhận sơ chế và đóng thùng tại cơ sở đóng gói",
      status: phcWarn ? "warning" : isPackedCompleted ? "completed" : params.harvestedOn ? "current" : "upcoming",
    },
    {
      step: 4,
      key: "testing",
      eventCode: `EVT-${cleanEvtPrefix}-04-LAB`,
      title: "Kiểm nghiệm",
      date: params.latestLabOn,
      responsibleUnit: params.latestLabName || "Phòng kiểm nghiệm độc lập chỉ định",
      detail: params.latestLabResult
        ? params.latestLabResult === "pass"
          ? `Đạt chuẩn an toàn thực phẩm${labMetricsText}`
          : `Mẫu kiểm nghiệm phát hiện chỉ tiêu không đạt${labMetricsText} - Tạm dừng xuất xưởng`
        : "Đang chờ cập nhật phiếu kết quả phân tích mẫu của lô",
      status:
        params.latestLabResult === "fail"
          ? "warning"
          : params.latestLabResult === "pass"
            ? "completed"
            : isPackedCompleted
              ? "current"
              : "upcoming",
    },
    {
      step: 5,
      key: "export",
      eventCode: `EVT-${cleanEvtPrefix}-05-EXP`,
      title: "Xuất xưởng / Lưu thông",
      date: params.exportedOn,
      responsibleUnit: exportUnit,
      detail: isRevoked
        ? params.revokedReason
          ? `Lô hàng đã thu hồi: ${params.revokedReason}`
          : "Lô hàng đã thu hồi và ngừng lưu thông trên hệ thống"
        : isExported
          ? `Hoàn tất kiểm dịch và thông quan xuất khẩu phục vụ thị trường: ${params.market}${coldChainSuffix}`
          : isDelivered
            ? `Đã bàn giao lô hàng hợp lệ phục vụ thị trường: ${params.market}${coldChainSuffix}`
            : isInTransit
              ? `Đang vận chuyển lưu thông phục vụ thị trường: ${params.market}${coldChainSuffix}`
              : "Đang hoàn tất thủ tục kiểm định trước khi xuất xưởng",
      status: isRevoked
        ? "warning"
        : isExported || isDelivered
          ? "completed"
          : isInTransit
            ? "current"
            : "upcoming",
    },
  ];
}

export const buildTimelineSteps = buildFiveStepTimeline;

export function rewriteNestedMediaUrls<T>(
  node: T,
  binding: MediaTicketAuthBinding,
  mediaTicketSecret: string,
  nowMs: number,
): T {
  if (typeof node === "string") {
    if (node.startsWith("/api/public/files/")) {
      return rewritePublicFileUrlWithTicket(node, binding, mediaTicketSecret, nowMs) as unknown as T;
    }
    return node;
  }
  if (Array.isArray(node)) {
    return node.map((item) => rewriteNestedMediaUrls(item, binding, mediaTicketSecret, nowMs)) as unknown as T;
  }
  if (node && typeof node === "object" && !(node instanceof Date)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
      out[k] = rewriteNestedMediaUrls(v, binding, mediaTicketSecret, nowMs);
    }
    return out as T;
  }
  return node;
}

export function signRestrictedTraceMediaUrls<T extends Record<string, unknown>>(
  payload: T,
  ctx: TraceRequestContext,
  mediaTicketSecret: string,
): T {
  const ac = payload.accessControl as
    | {
        fieldAuditPass?: ResolvedFieldAuditPass | null;
        temporaryGrant?: (ResolvedTemporaryTraceGrant & { expiresAt?: string | null }) | null;
      }
    | undefined;

  let binding: MediaTicketAuthBinding | null = null;
  if (ac?.fieldAuditPass?.active && ac.fieldAuditPass.id) {
    const expMs = ac.fieldAuditPass.expiresAt
      ? new Date(ac.fieldAuditPass.expiresAt).getTime()
      : NaN;
    binding = {
      kind: "pass",
      id: Number(ac.fieldAuditPass.id),
      maxExpSec: Number.isFinite(expMs) ? Math.floor(expMs / 1000) : null,
    };
  } else if (ac?.temporaryGrant?.active && ac.temporaryGrant.id) {
    const expMs = ac.temporaryGrant.expiresAt
      ? new Date(ac.temporaryGrant.expiresAt).getTime()
      : NaN;
    binding = {
      kind: "grant",
      id: Number(ac.temporaryGrant.id),
      maxExpSec: Number.isFinite(expMs) ? Math.floor(expMs / 1000) : null,
    };
  } else if (ctx.user?.id) {
    binding = {
      kind: "user",
      id: Number(ctx.user.id),
    };
  }

  if (!binding) return payload;
  const nowMs = Date.now();
  const signed: Record<string, unknown> = { ...payload };
  for (const tierKey of ["enterpriseData", "authorityData", "fieldAuditData"] as const) {
    if (signed[tierKey]) {
      signed[tierKey] = rewriteNestedMediaUrls(signed[tierKey], binding, mediaTicketSecret, nowMs);
    }
  }
  return signed as T;
}
