import { replaceUrlPreservingState } from "@/lib/back-navigation";
import type { PlotStatus, PortalPlot } from "@/types/portal";
import {
  isSafeMediaUrl,
  isSafeTraceCode,
  safeDecodeURIComponent,
} from "@/utils/url-safety";
import {
  formatTraceDateTime,
  inferTraceKindFromCode,
  type TraceLang,
  type TraceTargetKind,
} from "./trace-i18n";
import {
  DOSSIER_EXTENDED_COPY,
  IMMUTABLE_FIELD_LABELS,
  SKIPPED_IMMUTABLE_DIFF_KEYS,
} from "./trace-tier-copy";
import type {
  AuthHhSlice,
  AuthorizedTraceParcel,
  AuthPlotLookupEntry,
  GisModalPlotTarget,
  PackingSpecRow,
  PlotLinkEntry,
  TraceAuthorityData,
  TraceAuthorityHousehold,
  TraceAuthorityPlot,
  TraceData,
  TraceEnterpriseData,
  TraceImmutableChangeLog,
  TracePublicData,
  ViewerTier,
} from "./trace-types";

export const AUDIT_PASS_SESSION_KEY = "puc_audit_pass";
export const TRACE_BG_POLL_INTERVAL_MS = 6_000;
export const TRACE_BG_MIN_GAP_MS = 400;

export function extractSafeMediaUrls(
  urls?: string[] | null,
  fallbackSingle?: string | null,
): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const candidate of urls ?? []) {
    if (isSafeMediaUrl(candidate) && !seen.has(candidate)) {
      seen.add(candidate);
      out.push(candidate);
    }
  }
  if (out.length === 0 && isSafeMediaUrl(fallbackSingle)) {
    out.push(fallbackSingle);
  }
  return out;
}

export function countTraceMediaKinds(urls: ReadonlyArray<string>): {
  photoCount: number;
  videoCount: number;
} {
  let videoCount = 0;
  for (const u of urls) {
    if (/\.(mp4|webm|mov|m4v|3gp)(\?|$)/i.test(u)) {
      videoCount += 1;
    }
  }
  return {
    photoCount: urls.length - videoCount,
    videoCount,
  };
}

export function computeFarmerMonogram(displayName: string, isAnonymized: boolean): string {
  if (isAnonymized) return "HTX";
  const words = displayName
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length >= 2) {
    const a = words[words.length - 2]?.[0] ?? "";
    const b = words[words.length - 1]?.[0] ?? "";
    const joined = `${a}${b}`.toUpperCase();
    if (joined) return joined;
  }
  if (words.length === 1 && words[0]) {
    return words[0].slice(0, 2).toUpperCase();
  }
  return "HTX";
}

export function sanitizeTraceTextConnectors(raw: string): string {
  return raw
    .replace(/\s*[–—]\s*/g, ", ")
    .replace(/\s*\+\s*/g, ", ")
    .replace(/\s*[•·]\s*/g, ", ")
    .replace(/,\s*,+/g, ", ")
    .trim();
}

export function formatCompactDiaryEntry(
  rawActivity: string,
  rawDetail: string | null | undefined,
  lang: TraceLang,
): { title: string; subtitle: string } {
  let title = sanitizeTraceTextConnectors(rawActivity || "");
  if (lang === "vi") {
    title = title
      .replace(/^Phun thuốc BVTV:\s*Chế phẩm\s+/i, "Phun chế phẩm ")
      .replace(/^Phun thuốc BVTV:\s*/i, "Phun thuốc: ");
  }

  if (!rawDetail) {
    return { title, subtitle: "" };
  }

  const titleLower = title.toLowerCase();
  const segments = rawDetail
    .split(/\s*\|\s*|\s*,\s*(?=(?:Hoạt chất|Liều lượng|Cách ly)\b)/i)
    .map((s) => s.trim())
    .filter(Boolean);

  const kept: string[] = [];
  for (const seg of segments) {
    const activeMatch = /^Hoạt chất:\s*(.+)$/i.exec(seg);
    if (activeMatch) {
      const cleanedActive = sanitizeTraceTextConnectors(activeMatch[1])
        .replace(/\bspp\./gi, "")
        .replace(/\s{2,}/g, " ")
        .trim();
      const mainTokens = cleanedActive
        .split(/[,\s/()-]+/)
        .map((tk) => tk.trim().toLowerCase())
        .filter((tk) => tk.length >= 5);
      const isRedundantWithTitle =
        mainTokens.length > 0 && mainTokens.every((tk) => titleLower.includes(tk));
      if (!isRedundantWithTitle && cleanedActive) {
        kept.push(lang === "vi" ? `Hoạt chất: ${cleanedActive}` : cleanedActive);
      }
      continue;
    }

    const doseMatch = /^Liều lượng:\s*(.+)$/i.exec(seg);
    if (doseMatch) {
      let cleanedDose = sanitizeTraceTextConnectors(doseMatch[1]);
      cleanedDose = cleanedDose
        .replace(/\s+(?:tưới quanh|phun ướt|phun đều|rải đều|bón quanh)\b.*$/i, "")
        .trim();
      if (cleanedDose) {
        kept.push(lang === "vi" ? `Liều: ${cleanedDose}` : cleanedDose);
      }
      continue;
    }

    const phiMatch = /^Cách ly(?:\s*PHI)?:\s*(\d+)\s*ngày$/i.exec(seg);
    if (phiMatch) {
      const days = Number(phiMatch[1]);
      if (days > 0) {
        kept.push(
          lang === "en"
            ? `Withdrawal: ${days}d`
            : lang === "zh"
              ? `间隔期 ${days} 天`
              : `Cách ly ${days} ngày`,
        );
      }
      continue;
    }

    kept.push(sanitizeTraceTextConnectors(seg));
  }

  return {
    title,
    subtitle: kept.join(", "),
  };
}

export function formatImmutableScalar(val: unknown, key: string, lang: TraceLang): string {
  if (val === null || val === undefined || val === "") {
    return lang === "zh" ? "空" : lang === "en" ? "Empty" : "Trống";
  }
  if (typeof val === "boolean") {
    return val
      ? lang === "zh"
        ? "是"
        : lang === "en"
          ? "Yes"
          : "Có"
      : lang === "zh"
        ? "否"
        : lang === "en"
          ? "No"
          : "Không";
  }
  const str = String(val).trim();
  if (key === "verification_status") {
    if (str === "verified") {
      return lang === "zh"
        ? "合作社已核验"
        : lang === "en"
          ? "Coop verified"
          : "HTX đã xác minh";
    }
    if (str === "self_declared") {
      return lang === "zh"
        ? "自主申报"
        : lang === "en"
          ? "Self-declared"
          : "Tự khai báo";
    }
  }
  if (key === "product_image_id") {
    return lang === "zh" ? "已更新图片" : lang === "en" ? "Updated photo" : "Đã cập nhật ảnh";
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) {
    const [y, m, d] = str.split("-");
    return lang === "vi" ? `${d}/${m}/${y}` : str;
  }
  return str.length > 64 ? `${str.slice(0, 61)}...` : str;
}

export function localizeImmutableTableLabel(
  tableName: string,
  rawLabel: string,
  lang: TraceLang,
): string {
  if (lang === "vi") return rawLabel;
  switch (tableName) {
    case "harvest_lots":
      return lang === "zh" ? "出口批次" : "Shipment lot";
    case "harvest_contributions":
      return lang === "zh" ? "农户供货量" : "Lot contribution";
    case "journal_entries":
      return lang === "zh" ? "农事记录" : "Cultivation log";
    case "spray_records":
      return lang === "zh" ? "植保记录" : "Spray log";
    case "lab_tests":
      return lang === "zh" ? "检测报告" : "Lab report";
    case "plot_season_quotas":
      return lang === "zh" ? "产季定额" : "Season quota";
    default:
      return rawLabel;
  }
}

export function formatImmutableDiffLines(
  log: TraceImmutableChangeLog,
  lang: TraceLang,
): string[] {
  const ext = DOSSIER_EXTENDED_COPY[lang];
  if (log.operation === "DELETE" || !log.newData) {
    const summaryKeys = [
      "code",
      "plot_code",
      "activity",
      "weight_kg",
      "weight_tons",
      "max_quota_kg",
    ];
    const parts: string[] = [];
    for (const k of summaryKeys) {
      if (log.oldData[k] !== undefined && log.oldData[k] !== null && log.oldData[k] !== "") {
        const label = IMMUTABLE_FIELD_LABELS[k]?.[lang] ?? k;
        parts.push(`${label}: ${formatImmutableScalar(log.oldData[k], k, lang)}`);
      }
    }
    return [
      parts.length > 0
        ? ext.deletedSnapshotFmt(parts.slice(0, 3).join(", "))
        : ext.opDelete,
    ];
  }

  const lines: string[] = [];
  const candidateKeys =
    log.changedFields.length > 0 ? log.changedFields : Object.keys(log.newData);
  for (const key of candidateKeys) {
    if (SKIPPED_IMMUTABLE_DIFF_KEYS.has(key)) continue;
    const labelMap = IMMUTABLE_FIELD_LABELS[key];
    if (!labelMap) continue;
    const oldText = formatImmutableScalar(log.oldData[key], key, lang);
    const newText = formatImmutableScalar(log.newData[key], key, lang);
    if (oldText === newText) continue;
    lines.push(`${labelMap[lang]}: ${oldText} -> ${newText}`);
    if (lines.length >= 4) break;
  }
  return lines.length > 0 ? lines : [ext.opUpdate];
}

function extractPreservedUrlSuffix(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl, "https://puc.local");
    const qs = new URLSearchParams();
    const lang = parsed.searchParams.get("lang");
    if (lang === "vi" || lang === "en" || lang === "zh") {
      qs.set("lang", lang);
    }
    const hashParams = new URLSearchParams(parsed.hash.replace(/^#/, ""));
    const pass = hashParams.get("auditPass");
    const safeHash =
      pass && /^[A-Za-z0-9_-]{4,80}$/.test(pass.trim())
        ? `#auditPass=${encodeURIComponent(pass.trim())}`
        : "";
    return `${qs.toString() ? `?${qs.toString()}` : ""}${safeHash}`;
  } catch {
    return "";
  }
}

const TRACE_LOOKUP_PREFIX_RE =
  /^(?:mã\s*sự\s*kiện|ma\s*su\s*kien|mã\s*vùng|ma\s*vung|mã\s*thửa|ma\s*thua|mã\s*lô|ma\s*lo|mã\s*hộ|ma\s*ho|nông\s*hộ|nong\s*ho|thùng|thung|thửa|thua|lô|lo|hộ|ho|mã|ma|puc|phc|tem)(?:\s*[:#]\s*|\s+[-–]?\s*)/iu;

export function normalizeLookupCandidate(raw: string): string {
  return safeDecodeURIComponent(raw.slice(0, 256))
    .trim()
    .replace(TRACE_LOOKUP_PREFIX_RE, "")
    .replace(/\s+/g, "");
}

export function resolveSearchNavigationHref(rawInput: string): string | null {
  const trimmed = rawInput.trim();
  if (!trimmed || /^\.+$/.test(trimmed)) return null;

  const preservedSuffix = /[?#]/.test(trimmed) ? extractPreservedUrlSuffix(trimmed) : "";

  const tokenPathMatch = /(?:^|\/)t\/([A-Za-z0-9_-]{6,64})(?:[/?#]|$)/.exec(trimmed);
  if (tokenPathMatch?.[1] && !/^\.+$/.test(tokenPathMatch[1]) && isSafeTraceCode(tokenPathMatch[1])) {
    return `/t/${encodeURIComponent(tokenPathMatch[1])}${preservedSuffix}`;
  }

  const tracePathMatch = /(?:^|\/)trace\/([^/?#\s]+)(?:[/?#]|$)/.exec(trimmed);
  if (tracePathMatch?.[1]) {
    const extracted = normalizeLookupCandidate(tracePathMatch[1]);
    if (!extracted || /^\.+$/.test(extracted) || !isSafeTraceCode(extracted)) return null;
    return `/trace/${encodeURIComponent(extracted)}${preservedSuffix}`;
  }

  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      const parts = parsed.pathname.split("/").filter(Boolean);
      const last = parts[parts.length - 1];
      if (!last) return null;
      const extracted = normalizeLookupCandidate(last);
      if (!extracted || /^\.+$/.test(extracted) || !isSafeTraceCode(extracted)) return null;
      return `/trace/${encodeURIComponent(extracted)}${preservedSuffix}`;
    } catch {
      return null;
    }
  }

  const candidate = normalizeLookupCandidate(trimmed);
  if (!candidate || /^\.+$/.test(candidate)) return null;

  if (
    /^[A-Za-z0-9]{12,24}$/.test(candidate) &&
    /[a-z]/.test(candidate) &&
    /[A-Z0-9]/.test(candidate)
  ) {
    return isSafeTraceCode(candidate) ? `/t/${encodeURIComponent(candidate)}` : null;
  }

  if (!isSafeTraceCode(candidate)) return null;
  return `/trace/${encodeURIComponent(candidate)}`;
}

export function buildStableTraceSignature(payload: TraceData | null): string {
  if (!payload) return "";
  return JSON.stringify(payload, (key, value) => {
    if (key === "verifiedAt" || key === "checkedAt") return undefined;
    return value;
  });
}

export function readInitialViewParam(): ViewerTier | null {
  if (typeof window === "undefined") return null;
  const raw = new URLSearchParams(window.location.search).get("view");
  if (raw === "public" || raw === "enterprise" || raw === "authority") {
    return raw;
  }
  return null;
}

export function readInitialAuditPass(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ""));
    const fromHash = hashParams.get("auditPass")?.trim();
    if (fromHash && /^[A-Za-z0-9_-]{4,80}$/.test(fromHash)) {
      window.sessionStorage.setItem(AUDIT_PASS_SESSION_KEY, fromHash);
      return fromHash;
    }
    const fromSession = window.sessionStorage.getItem(AUDIT_PASS_SESSION_KEY)?.trim();
    if (fromSession && /^[A-Za-z0-9_-]{4,80}$/.test(fromSession)) {
      return fromSession;
    }
  } catch {
    // Bỏ qua nếu trình duyệt chặn sessionStorage
  }
  return null;
}

export function scrubAuditPassFromBrowserUrl(): void {
  if (typeof window === "undefined") return;
  try {
    const nextUrl = new URL(window.location.href);
    const hashParams = new URLSearchParams(nextUrl.hash.replace(/^#/, ""));
    const hadQuery = nextUrl.searchParams.has("auditPass");
    const hadHash = hashParams.has("auditPass");
    if (!hadQuery && !hadHash) return;
    nextUrl.searchParams.delete("auditPass");
    hashParams.delete("auditPass");
    const qs = nextUrl.searchParams.toString();
    const hs = hashParams.toString();
    replaceUrlPreservingState(`${nextUrl.pathname}${qs ? `?${qs}` : ""}${hs ? `#${hs}` : ""}`);
  } catch {
    // Bỏ qua nếu trình duyệt chặn History API
  }
}

export function resolveFallbackUnitSerial(
  data: TraceData | null,
  pub: TracePublicData | undefined,
): string | null {
  if (!pub) return null;
  return (
    data?.item?.serialCode ||
    data?.farmerStamp?.serialCode ||
    (pub.lotIdentity.scannedCode.toUpperCase() !== pub.lotIdentity.lotCode.toUpperCase() &&
    pub.lotIdentity.scannedCode !== pub.lotIdentity.qrToken
      ? pub.lotIdentity.scannedCode
      : null)
  );
}

export function resolveActiveTraceKind(
  data: TraceData | null,
  pub: TracePublicData | undefined,
  hintedKind: TraceTargetKind | null,
  code: string,
): TraceTargetKind {
  if (data && pub) {
    if (data.isHouseholdDossier) return "household";
    if (data.isPlotSignboard || pub.lotIdentity.traceUnit === "puc_zone") return "plot";
    if (
      data.isFarmerStamp ||
      pub.lotIdentity.traceUnit === "fruit" ||
      data.item?.itemType === "fruit"
    ) {
      return "fruit";
    }
    if (pub.lotIdentity.traceUnit === "box" || data.item?.itemType === "box") return "box";
    return "lot";
  }
  return hintedKind ?? inferTraceKindFromCode(code);
}

export function buildTraceDocumentTitle(params: {
  activeKind: TraceTargetKind;
  code: string;
  data: TraceData | null;
  pub: TracePublicData | undefined;
  fallbackUnitSerial: string | null;
  lang: TraceLang;
}): string {
  const { activeKind, code, data, pub, fallbackUnitSerial, lang } = params;
  const displayRef =
    activeKind === "household"
      ? data?.householdDossier?.householdCode ||
        fallbackUnitSerial ||
        pub?.lotIdentity.scannedCode ||
        code
      : activeKind === "plot"
        ? data?.plotSignboard?.plotCode ||
          fallbackUnitSerial ||
          pub?.lotIdentity.scannedCode ||
          code
        : activeKind === "box" || activeKind === "fruit"
          ? fallbackUnitSerial ||
            pub?.lotIdentity.scannedCode ||
            pub?.lotIdentity.lotCode ||
            code
          : pub?.lotIdentity.lotCode || code;

  if (lang === "zh") {
    const zhPrefix =
      activeKind === "household"
        ? "成员农户溯源"
        : activeKind === "plot"
          ? "果园地块溯源"
          : activeKind === "box"
            ? "包装箱溯源"
            : activeKind === "fruit"
              ? "单果溯源"
              : activeKind === "lot"
                ? "批次溯源"
                : "产地溯源";
    return `${zhPrefix} ${displayRef} | Cư Né 合作社`;
  }
  if (lang === "en") {
    const enPrefix =
      activeKind === "household"
        ? "Grower Household"
        : activeKind === "plot"
          ? "Orchard Plot"
          : activeKind === "box"
            ? "Carton Box"
            : activeKind === "fruit"
              ? "Durian Fruit"
              : activeKind === "lot"
                ? "Shipment Lot"
                : "Traceability";
    return `${enPrefix} ${displayRef} | Cư Né Cooperative`;
  }
  const viPrefix =
    activeKind === "household"
      ? "Truy xuất nông hộ"
      : activeKind === "plot"
        ? "Truy xuất thửa đất"
        : activeKind === "box"
          ? "Truy xuất thùng đóng gói"
          : activeKind === "fruit"
            ? "Truy xuất trái sầu riêng"
            : activeKind === "lot"
              ? "Truy xuất lô hàng"
              : "Truy xuất nguồn gốc";
  return `${viPrefix} ${displayRef} | HTX Cư Né`;
}

export function buildTracePrintFilename(params: {
  activeKind: TraceTargetKind;
  code: string;
  data: TraceData | null;
  pub: TracePublicData | undefined;
  fallbackUnitSerial: string | null;
}): string {
  const { activeKind, code, data, pub, fallbackUnitSerial } = params;
  const refLabel =
    activeKind === "household"
      ? data?.householdDossier?.householdCode ||
        fallbackUnitSerial ||
        pub?.lotIdentity.scannedCode ||
        code ||
        "PUC"
      : activeKind === "plot"
        ? data?.plotSignboard?.plotCode ||
          fallbackUnitSerial ||
          pub?.lotIdentity.scannedCode ||
          code ||
          "PUC"
        : activeKind === "box" || activeKind === "fruit"
          ? fallbackUnitSerial ||
            pub?.lotIdentity.scannedCode ||
            pub?.lotIdentity.lotCode ||
            code ||
            "PUC"
          : pub?.lotIdentity?.lotCode || code || "PUC";
  const safeCode = refLabel.replace(/[^a-zA-Z0-9_-]+/g, "-");
  const filePrefix =
    activeKind === "household"
      ? "Ho-so-nong-ho"
      : activeKind === "plot"
        ? "Ho-so-thua-dat"
        : activeKind === "box"
          ? "Ho-so-thung-dong-goi"
          : activeKind === "fruit"
            ? "Ho-so-trai-sau-rieng"
            : "Ho-so-lo-hang";
  return `${filePrefix}-${safeCode}`;
}

export function toGisModalTarget(
  household: TraceAuthorityHousehold,
  p: TraceAuthorityPlot,
): GisModalPlotTarget {
  const validStatus: PlotStatus =
    p.status === "approved" ||
    p.status === "improve" ||
    p.status === "violation" ||
    p.status === "pending"
      ? p.status
      : "approved";

  const validSource: PortalPlot["source"] =
    p.source === "declared" ||
    p.source === "measured" ||
    p.source === "cadastral" ||
    p.source === "demo"
      ? p.source
      : "cadastral";

  return {
    householdName: household.householdName,
    plot: {
      code: p.plotCode,
      sheet: p.sheetNo ?? null,
      parcel: p.parcelNo ?? null,
      village: household.villageName || null,
      zoneCode: p.zoneCode ?? null,
      variety: p.variety ?? null,
      plantedYear: p.plantedYear ?? null,
      areaHa: Number(p.areaHa || 0),
      source: validSource,
      status: validStatus,
      lat: p.lat ?? null,
      lng: p.lng ?? null,
      geometryJson: p.geometryJson ?? null,
    },
  };
}

export function buildPlotLinkByCode(
  entData: TraceEnterpriseData | null,
): Map<string, PlotLinkEntry> {
  const plotLinkByCode = new Map<string, PlotLinkEntry>();
  if (entData?.fieldAuditSourcePlots) {
    for (const sp of entData.fieldAuditSourcePlots) {
      const key = sp.plotCode.trim().toUpperCase();
      if (!key) continue;
      const href =
        sp.qrToken && !/^\.+$/.test(sp.qrToken) && isSafeTraceCode(sp.qrToken)
          ? `/t/${encodeURIComponent(sp.qrToken)}`
          : !/^\.+$/.test(sp.plotCode) && isSafeTraceCode(sp.plotCode)
            ? `/trace/${encodeURIComponent(sp.plotCode)}`
            : "";
      if (href) {
        plotLinkByCode.set(key, { href, qrToken: sp.qrToken ?? null });
      }
    }
  }
  return plotLinkByCode;
}

export function buildAuthPlotByCode(
  authData: TraceAuthorityData | null,
): Map<string, AuthPlotLookupEntry> {
  const authPlotByCode = new Map<string, AuthPlotLookupEntry>();
  if (authData) {
    for (const hh of authData.sourceHouseholds) {
      for (const p of hh.plots) {
        const key = p.plotCode.trim().toUpperCase();
        if (key && !authPlotByCode.has(key)) {
          authPlotByCode.set(key, { hh, plot: p });
        }
      }
    }
  }
  return authPlotByCode;
}

export function buildAuthHouseholdSlices(
  authData: TraceAuthorityData | null,
  showContributorsTable: boolean,
  isOrchardOrHousehold: boolean,
): AuthHhSlice[] {
  const slices: AuthHhSlice[] = [];
  if (
    authData &&
    !showContributorsTable &&
    !isOrchardOrHousehold &&
    authData.sourceHouseholds.length > 0
  ) {
    authData.sourceHouseholds.forEach((hh, idx) => {
      if (hh.plots.length <= 3) {
        slices.push({
          hh,
          hhNumber: idx + 1,
          plotsSlice: hh.plots,
          isContinuation: false,
        });
      } else {
        for (let pIdx = 0; pIdx < hh.plots.length; pIdx += 3) {
          slices.push({
            hh,
            hhNumber: idx + 1,
            plotsSlice: hh.plots.slice(pIdx, pIdx + 3),
            isContinuation: pIdx > 0,
          });
        }
      }
    });
  }
  return slices;
}

export function buildPackingSpecRows(
  entData: TraceEnterpriseData | null,
  pub: TracePublicData,
  lang: TraceLang,
): PackingSpecRow[] {
  const extCopy = DOSSIER_EXTENDED_COPY[lang];
  const rows: PackingSpecRow[] = [];
  if (
    entData?.zoneGeoCheck &&
    entData.zoneGeoCheck.checkedPlotCount > 0 &&
    (!pub.growingZone.geoCheck || pub.growingZone.geoCheck.checkedPlotCount === 0)
  ) {
    const gc = entData.zoneGeoCheck;
    rows.push({
      label: extCopy.specZoneGeoCheck,
      value: gc.allPlotsMatchZone
        ? extCopy.zoneGeoMatchFmt(gc.checkedPlotCount, gc.primaryZoneCode)
        : extCopy.zoneGeoMismatchFmt(gc.mismatchedPlotCodes),
      tabular: true,
    });
  }
  if (entData?.packingSpecs) {
    const ps = entData.packingSpecs;
    if (ps.gradeAPct !== null) {
      rows.push({
        label: extCopy.specGradeRatio,
        value: `${ps.gradeAPct}% / ${ps.gradeBPct ?? 0}% / ${ps.gradeCPct ?? 0}%`,
        tabular: true,
      });
    }
    if (ps.avgBrix !== null) {
      rows.push({
        label: extCopy.specAvgBrix,
        value: `${ps.avgBrix}° Brix`,
        tabular: true,
      });
    }
    if (ps.treatmentMethod && ps.treatmentMethod.trim()) {
      rows.push({
        label: extCopy.specTreatment,
        value: sanitizeTraceTextConnectors(ps.treatmentMethod.trim()),
      });
    }
    if (
      (ps.transporter && ps.transporter.trim()) ||
      (ps.vehiclePlate && ps.vehiclePlate.trim())
    ) {
      rows.push({
        label: extCopy.specTransport,
        value: [ps.transporter?.trim(), ps.vehiclePlate?.trim()].filter(Boolean).join(" - "),
        tabular: true,
      });
    }
    if (ps.temperatureC !== null) {
      rows.push({
        label: extCopy.specTemp,
        value: `${ps.temperatureC}°C`,
        tabular: true,
      });
    }
    const scheduleParts = [
      ps.departedAt ? formatTraceDateTime(ps.departedAt, lang) : null,
      ps.estimatedArrival ? formatTraceDateTime(ps.estimatedArrival, lang) : null,
    ].filter(Boolean);
    if (scheduleParts.length > 0) {
      rows.push({
        label: extCopy.specSchedule,
        value: scheduleParts.join(" / "),
        tabular: true,
      });
    }
  }
  return rows;
}

export function buildAuthorizedMapParcels(data: TraceData): AuthorizedTraceParcel[] {
  const seenCodes = new Set<string>();
  const list: AuthorizedTraceParcel[] = [];

  if (data.accessControl.actualTier === "authority" && data.authorityData?.sourceHouseholds) {
    for (const hh of data.authorityData.sourceHouseholds) {
      for (const p of hh.plots) {
        const key = (p.plotCode || "").trim().toUpperCase();
        if (!key || seenCodes.has(key)) continue;
        if (!p.geometryJson && (p.lat === null || p.lng === null)) continue;
        seenCodes.add(key);
        list.push({
          plotCode: p.plotCode,
          householdName: hh.householdName || null,
          areaHa: p.areaHa,
          variety: p.variety,
          sheetNo: p.sheetNo,
          parcelNo: p.parcelNo,
          status: p.status,
          lat: p.lat,
          lng: p.lng,
          geometryJson: p.geometryJson,
        });
      }
    }
  }

  if (list.length === 0 && data.fieldAuditData?.plotProfile) {
    const fp = data.fieldAuditData.plotProfile;
    if (fp.geometryJson || (fp.centerLat !== null && fp.centerLng !== null)) {
      list.push({
        plotCode: fp.plotCode,
        householdName: fp.ownerLabel || null,
        areaHa: fp.areaHa,
        variety: fp.variety,
        sheetNo: fp.sheetNo,
        parcelNo: fp.parcelNo,
        status: fp.status,
        lat: fp.centerLat,
        lng: fp.centerLng,
        geometryJson: fp.geometryJson,
      });
    }
  }

  return list;
}
