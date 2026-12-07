import type { PlotFeature } from "@/types/geo";
import { polygonAreaHa } from "@/utils/plot-utils";

export interface ZoneMeta {
  code: string;
  village: string;
  status: string;
  cls: string;
}

export interface ZoneRowData extends ZoneMeta {
  count: number;
  area: number;
}

export interface PlotsSummary {
  totalArea: number;
  zones: number;
  sources: Record<string, number>;
  persisted: number;
}

export interface ZoneColorTheme {
  zoneCode: string;
  dot: string;
  solid: string;
  gradient: string;
  onGradient: string;
  bg: string;
  text: string;
  border: string;
  rowTint: string;
}

export const ALL_ZONES_THEME = {
  solid: "#1c574e",
  gradient: "linear-gradient(104deg var(--in-oklab), #213314 0%, #1b574e 52%, #256182 100%)",
  onGradient: "#ffffff",
} as const;

const ZONE_COLOR_PALETTE: Omit<ZoneColorTheme, "zoneCode">[] = [
  // 1. Deep Forest Pine -> Rich Emerald -> Vibrant Leaf Green (66-PUC-SR0001-00728)
  {
    dot: "#25852a",
    solid: "#145929",
    gradient: "linear-gradient(104deg var(--in-oklab), #072b1c 0%, #145929 54%, #3f750b 100%)",
    onGradient: "#ffffff",
    bg: "#e6f4ea",
    text: "#145929",
    border: "#8ad19c",
    rowTint: "#f2faf4",
  },
  // 2. Midnight Navy -> Royal Cobalt -> Electric Indigo (66-PUC-SR0001-00732)
  {
    dot: "#2f49c7",
    solid: "#1f3ba3",
    gradient: "linear-gradient(104deg var(--in-oklab), #111e4d 0%, #1f3ba3 54%, #3c52cf 100%)",
    onGradient: "#ffffff",
    bg: "#e6ebfc",
    text: "#1e3799",
    border: "#9fb0f2",
    rowTint: "#f2f5fd",
  },
  // 3. Deep Espresso Bronze -> Burnt Amber -> Golden Ochre (66-PUC-SR0001-00733)
  {
    dot: "#c27108",
    solid: "#8c4d06",
    gradient: "linear-gradient(104deg var(--in-oklab), #592c07 0%, #8c4d06 54%, #9c6704 100%)",
    onGradient: "#ffffff",
    bg: "#faeed8",
    text: "#874906",
    border: "#ebbf73",
    rowTint: "#fdf6ea",
  },
  // 4. Deep Royal Aubergine -> Vibrant Amethyst -> Orchid Magenta (66-PUC-SR0001-00762)
  {
    dot: "#7a2bc2",
    solid: "#622399",
    gradient: "linear-gradient(104deg var(--in-oklab), #2b1057 0%, #622399 54%, #8f399c 100%)",
    onGradient: "#ffffff",
    bg: "#f1e6fa",
    text: "#5e2094",
    border: "#cca6ed",
    rowTint: "#f8f2fc",
  },
  // 5. Deep Garnet Wine -> Crimson Berry -> Warm Terracotta Vermilion (VN-ĐLOR-0273)
  {
    dot: "#c23522",
    solid: "#942126",
    gradient: "linear-gradient(104deg var(--in-oklab), #4a101b 0%, #942126 52%, #bd4615 100%)",
    onGradient: "#ffffff",
    bg: "#fbe6e3",
    text: "#8f1f22",
    border: "#eda79d",
    rowTint: "#fdf1ef",
  },
  // 6. Midnight Indigo -> Cerulean Ocean -> Rich Jade Teal (fallback for future zones)
  {
    dot: "#0d786b",
    solid: "#0b5175",
    gradient: "linear-gradient(104deg var(--in-oklab), #191d59 0%, #0b5175 54%, #0a7868 100%)",
    onGradient: "#ffffff",
    bg: "#e3f3f2",
    text: "#0b5466",
    border: "#8ed0cf",
    rowTint: "#eff9f8",
  },
  // 7. Deep Plum -> Dusty Berry -> Warm Sunset Coral (fallback for future zones)
  {
    dot: "#9e354c",
    solid: "#852d53",
    gradient: "linear-gradient(104deg var(--in-oklab), #421b40 0%, #852d53 52%, #ad462b 100%)",
    onGradient: "#ffffff",
    bg: "#f8e6ed",
    text: "#7d2645",
    border: "#e3a6bd",
    rowTint: "#fcf2f6",
  },
  // 8. Moss Olive -> Pine Teal -> Steel Ocean Blue (fallback for future zones)
  {
    dot: "#22637a",
    solid: "#1c594e",
    gradient: "linear-gradient(104deg var(--in-oklab), #233614 0%, #1c594e 52%, #246182 100%)",
    onGradient: "#ffffff",
    bg: "#e4f0f4",
    text: "#1b5163",
    border: "#98c3d1",
    rowTint: "#f1f7f9",
  },
  // 9. Deep Mahogany -> Burnt Rust -> Warm Tangelo (fallback for future zones)
  {
    dot: "#b5480d",
    solid: "#8c3709",
    gradient: "linear-gradient(104deg var(--in-oklab), #471808 0%, #8c3709 52%, #ad5809 100%)",
    onGradient: "#ffffff",
    bg: "#fbe9df",
    text: "#873509",
    border: "#edb393",
    rowTint: "#fdf3ed",
  },
  // 10. Deep Cypress -> Jade Forest -> Meadow Olive (fallback for future zones)
  {
    dot: "#227544",
    solid: "#135c49",
    gradient: "linear-gradient(104deg var(--in-oklab), #0c2e2c 0%, #135c49 52%, #2e6e24 100%)",
    onGradient: "#ffffff",
    bg: "#e4f3eb",
    text: "#14573d",
    border: "#96cfb0",
    rowTint: "#f1f9f5",
  },
];

const FIXED_ZONE_INDEX: Record<string, number> = {
  "66-PUC-SR0001-00728": 0,
  "66-PUC-SR0001-00732": 1,
  "66-PUC-SR0001-00733": 2,
  "66-PUC-SR0001-00762": 3,
  "VN-ĐLOR-0273": 4,
};

export const KNOWN_ZONES: { code: string; label: string }[] = [
  { code: "66-PUC-SR0001-00728", label: "Thôn 2, Ea Khăl 10" },
  { code: "66-PUC-SR0001-00732", label: "Thôn Ea K'Sô, Ea Khăl 12" },
  { code: "66-PUC-SR0001-00733", label: "Thôn 4, Ea Khăl 11" },
  { code: "66-PUC-SR0001-00762", label: "Thôn Ea K'Sô, Ea Ksô 01" },
  { code: "VN-ĐLOR-0273", label: "Tổ Sầu Riêng Sáu Bảy" },
];

/**
 * Chuẩn hóa mã hộ (VD: 66-PUC-SR0001-00728-H01) hoặc mã thửa (VD: 66-PUC-SR0001-00728-T01)
 * về đúng mã vùng trồng gốc (66-PUC-SR0001-00728) để các hộ và thửa cùng vùng luôn có cùng màu.
 */
export function normalizeZoneCode(codeOrZone?: string | null): string {
  if (!codeOrZone) return "";
  return codeOrZone.trim().replace(/-(?:H|T)\d+$/i, "");
}

export function getZoneColor(codeOrZone?: string | null): ZoneColorTheme {
  const zoneCode = normalizeZoneCode(codeOrZone);
  if (!zoneCode) {
    return {
      zoneCode: "",
      ...ZONE_COLOR_PALETTE[0],
    };
  }
  const fixedIdx = FIXED_ZONE_INDEX[zoneCode];
  if (fixedIdx !== undefined) {
    return {
      zoneCode,
      ...ZONE_COLOR_PALETTE[fixedIdx],
    };
  }
  let hash = 0;
  for (let i = 0; i < zoneCode.length; i += 1) {
    hash = (hash * 31 + zoneCode.charCodeAt(i)) >>> 0;
  }
  const paletteIdx = 5 + (hash % (ZONE_COLOR_PALETTE.length - 5));
  return {
    zoneCode,
    ...ZONE_COLOR_PALETTE[paletteIdx],
  };
}

export function plotArea(feature: PlotFeature): number {
  return feature.properties.areaHa || polygonAreaHa(feature.geometry);
}

export function summarizePlots(features: PlotFeature[]): PlotsSummary {
  const totalArea = features.reduce((sum, feature) => sum + plotArea(feature), 0);
  const zones = new Set(features.map((feature) => feature.properties.zone).filter(Boolean));
  const sources = features.reduce<Record<string, number>>((acc, feature) => {
    const source = feature.properties.source;
    acc[source] = (acc[source] ?? 0) + 1;
    return acc;
  }, {});
  const persisted = features.filter((feature) => feature.properties.persisted).length;
  return { totalArea, zones: zones.size, sources, persisted };
}

function deriveZoneStatus(items: PlotFeature[]): { status: string; cls: string } {
  if (items.length === 0) return { status: "Chờ duyệt", cls: "badge-gray" };
  if (items.some((item) => item.properties.status === "violation")) {
    return { status: "Chưa đạt", cls: "badge-red" };
  }
  if (items.some((item) => item.properties.status === "improve")) {
    return { status: "Cần cải thiện", cls: "badge-gold" };
  }
  if (items.some((item) => item.properties.status === "pending")) {
    return { status: "Chờ duyệt", cls: "badge-gray" };
  }
  return { status: "Đủ chuẩn", cls: "badge-green" };
}

export function buildZoneRows(features: PlotFeature[]): ZoneRowData[] {
  const codes = Array.from(
    new Set(features.map((feature) => feature.properties.zone).filter(Boolean)),
  ).sort();

  return codes.map((code) => {
    const items = features.filter((feature) => feature.properties.zone === code);
    const area = items.reduce((sum, feature) => sum + plotArea(feature), 0);
    const village = items.find((item) => item.properties.village)?.properties.village || "Chưa gán thôn";
    const { status, cls } = deriveZoneStatus(items);
    return {
      code,
      village,
      status,
      cls,
      count: items.length,
      area,
    };
  });
}
