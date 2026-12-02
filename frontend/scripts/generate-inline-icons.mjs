#!/usr/bin/env node
/**
 * Tự động quét toàn bộ icon giao diện được tham chiếu trong `src/`,
 * thu nhỏ và nén tối ưu (PNG palette 72px 3x Retina + SVG thu gọn),
 * sau đó xuất ra:
 *   1. `src/app/styles/00-inline-icons.css` (biến CSS `:root` dùng chung toàn cục, 0 lặp Base64 trong DOM/SSR)
 *   2. `src/lib/inline-icons.generated.ts` (bộ ánh xạ tên tệp sang biến CSS và Data URI cho thẻ `<img>`)
 *
 * Giữ nguyên URL tĩnh bên ngoài cho tài sản nhận diện thương hiệu / SEO / PWA
 * (`favicon.ico`, `icon*.png`, `apple-touch-icon.png`, `newlogo.png`) và ảnh nội dung danh mục.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const FRONTEND_ROOT = path.resolve(__dirname, "..");
const PUBLIC_DIR = path.join(FRONTEND_ROOT, "public");
const SRC_DIR = path.join(FRONTEND_ROOT, "src");

const OUT_CSS_PATH = path.join(SRC_DIR, "app", "styles", "00-inline-icons.css");
const OUT_TS_PATH = path.join(SRC_DIR, "lib", "inline-icons.generated.ts");

const EXCLUDED_PUBLIC_ROOT_PNGS = new Set([
  "/icon.png",
  "/icon-48.png",
  "/icon-192.png",
  "/apple-touch-icon.png",
  "/newlogo.png",
]);

const MAX_RASTER_ICON_PX = 72;

function toIconSlug(publicPath) {
  const withoutSlash = publicPath.replace(/^\/+/, "").replace(/\.(png|svg)$/i, "");
  return withoutSlash
    .replace(/\//g, "-")
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/[^a-zA-Z0-9-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .toLowerCase();
}

function buildPublicCandidateIndex() {
  const slugToPublicPath = new Map();
  const validPublicPaths = new Set();

  if (fs.existsSync(PUBLIC_DIR)) {
    for (const entry of fs.readdirSync(PUBLIC_DIR, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.toLowerCase().endsWith(".png")) continue;
      const pubPath = `/${entry.name}`;
      if (EXCLUDED_PUBLIC_ROOT_PNGS.has(pubPath)) continue;
      validPublicPaths.add(pubPath);
      slugToPublicPath.set(toIconSlug(pubPath), pubPath);
    }
  }

  const iconsDir = path.join(PUBLIC_DIR, "icons");
  if (fs.existsSync(iconsDir)) {
    for (const entry of fs.readdirSync(iconsDir, { withFileTypes: true })) {
      if (!entry.isFile() || !/\.(svg|png)$/i.test(entry.name)) continue;
      const pubPath = `/icons/${entry.name}`;
      validPublicPaths.add(pubPath);
      slugToPublicPath.set(toIconSlug(pubPath), pubPath);
    }
  }

  return { validPublicPaths, slugToPublicPath };
}

function walkSourceFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkSourceFiles(fullPath, out);
      continue;
    }
    if (!/\.(ts|tsx|css)$/i.test(entry.name)) continue;
    if (fullPath === OUT_CSS_PATH || fullPath === OUT_TS_PATH) continue;
    out.push(fullPath);
  }
  return out;
}

function scanReferencedIcons(validPublicPaths, slugToPublicPath) {
  const cssMaskOrBgPaths = new Set();
  const imgSrcPaths = new Set();

  const sourceFiles = walkSourceFiles(SRC_DIR);
  const directPathRegex = /(?:["'(])(\/(?:icons\/)?[A-Za-z0-9_-]+\.(?:png|svg))(?:\?[^"')\s]+)?(?:["')])/g;
  const cssVarRegex = /--puc-icon-([a-z0-9-]+)/g;
  const resolveImgCallRegex =
    /resolveInlineIconSrc\(\s*["'](\/(?:icons\/)?[A-Za-z0-9_-]+\.(?:png|svg))(?:\?[^"']*)?["']\s*\)/g;

  for (const filePath of sourceFiles) {
    const content = fs.readFileSync(filePath, "utf8");

    for (const match of content.matchAll(resolveImgCallRegex)) {
      const candidate = match[1];
      if (validPublicPaths.has(candidate)) {
        imgSrcPaths.add(candidate);
      }
    }

    // Kiểm tra xem tệp còn tham chiếu đường dẫn icon đó ở vị trí khác ngoài `resolveInlineIconSrc(...)` hay không
    const strippedImgCalls = content.replace(resolveImgCallRegex, "");
    for (const match of strippedImgCalls.matchAll(directPathRegex)) {
      const candidate = match[1];
      if (validPublicPaths.has(candidate)) {
        cssMaskOrBgPaths.add(candidate);
      }
    }

    for (const match of strippedImgCalls.matchAll(cssVarRegex)) {
      const resolvedPath = slugToPublicPath.get(match[1]);
      if (resolvedPath) {
        cssMaskOrBgPaths.add(resolvedPath);
      }
    }
  }

  return {
    cssMaskOrBgPaths: [...cssMaskOrBgPaths].sort(),
    imgSrcPaths: [...imgSrcPaths].sort(),
  };
}

function encodeSvgDataUri(rawSvg) {
  const minified = rawSvg
    .replace(/^\uFEFF/, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/>\s+</g, "><")
    .replace(/\s+/g, " ")
    .trim();

  const encoded = minified
    .replace(/%/g, "%25")
    .replace(/'/g, "%27")
    .replace(/"/g, "'")
    .replace(/#/g, "%23")
    .replace(/</g, "%3C")
    .replace(/>/g, "%3E")
    .replace(/\{/g, "%7B")
    .replace(/\}/g, "%7D");

  return `data:image/svg+xml,${encoded}`;
}

async function loadSharpOptional() {
  try {
    const mod = await import("sharp");
    return mod.default ?? mod;
  } catch {
    return null;
  }
}

function loadExistingEncodedPngMap() {
  const existing = new Map();
  if (fs.existsSync(OUT_CSS_PATH)) {
    const css = fs.readFileSync(OUT_CSS_PATH, "utf8");
    for (const m of css.matchAll(/--puc-icon-([a-z0-9-]+):\s*url\("(data:image\/png;base64,[^"]+)"\);/g)) {
      existing.set(`slug:${m[1]}`, m[2]);
    }
  }
  if (fs.existsSync(OUT_TS_PATH)) {
    const ts = fs.readFileSync(OUT_TS_PATH, "utf8");
    for (const m of ts.matchAll(/"(\/[^"]+\.png)":\s*"(data:image\/png;base64,[^"]+)"/g)) {
      existing.set(`path:${m[1]}`, m[2]);
    }
  }
  return existing;
}

async function encodePngDataUri(filePath, pubPath, sharpLib, existingMap) {
  if (!sharpLib) {
    const cached = existingMap.get(`path:${pubPath}`) ?? existingMap.get(`slug:${toIconSlug(pubPath)}`);
    if (cached) return cached;
    const rawBuffer = fs.readFileSync(filePath);
    return `data:image/png;base64,${rawBuffer.toString("base64")}`;
  }
  const rawBuffer = fs.readFileSync(filePath);

  const meta = await sharpLib(rawBuffer).metadata();
  const needsResize =
    (meta.width ?? 0) > MAX_RASTER_ICON_PX || (meta.height ?? 0) > MAX_RASTER_ICON_PX;

  let pipeline = sharpLib(rawBuffer);
  if (needsResize) {
    pipeline = pipeline.resize(MAX_RASTER_ICON_PX, MAX_RASTER_ICON_PX, {
      fit: "inside",
      withoutEnlargement: true,
    });
  }

  const [paletteBuffer, fullBuffer] = await Promise.all([
    pipeline.clone().png({ palette: true, quality: 92, compressionLevel: 9, effort: 10 }).toBuffer(),
    pipeline.clone().png({ compressionLevel: 9, effort: 10 }).toBuffer(),
  ]);

  let bestBuffer = paletteBuffer.length <= fullBuffer.length ? paletteBuffer : fullBuffer;
  if (!needsResize && rawBuffer.length < bestBuffer.length) {
    bestBuffer = rawBuffer;
  }

  return `data:image/png;base64,${bestBuffer.toString("base64")}`;
}

function writeFileIfChanged(targetPath, nextContent) {
  if (fs.existsSync(targetPath)) {
    const prevContent = fs.readFileSync(targetPath, "utf8");
    if (prevContent === nextContent) {
      return false;
    }
  }
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  fs.writeFileSync(targetPath, nextContent, "utf8");
  return true;
}

async function main() {
  const { validPublicPaths, slugToPublicPath } = buildPublicCandidateIndex();
  const { cssMaskOrBgPaths, imgSrcPaths } = scanReferencedIcons(validPublicPaths, slugToPublicPath);
  const allUniquePaths = [...new Set([...cssMaskOrBgPaths, ...imgSrcPaths])].sort();

  const sharpLib = await loadSharpOptional();
  const existingPngMap = sharpLib ? null : loadExistingEncodedPngMap();
  const encodedByPath = new Map();

  for (const pubPath of allUniquePaths) {
    const diskPath = path.join(PUBLIC_DIR, pubPath.replace(/^\/+/, ""));
    if (pubPath.toLowerCase().endsWith(".svg")) {
      const rawSvg = fs.readFileSync(diskPath, "utf8");
      encodedByPath.set(pubPath, encodeSvgDataUri(rawSvg));
    } else {
      encodedByPath.set(pubPath, await encodePngDataUri(diskPath, pubPath, sharpLib, existingPngMap));
    }
  }

  const cssLines = [
    "/*",
    " * Tệp sinh tự động bởi `scripts/generate-inline-icons.mjs` - không sửa tay.",
    " * Nhúng toàn bộ icon giao diện dưới dạng biến CSS toàn cục để triệt tiêu các request lẻ",
    " * trong DevTools Network và không lặp chuỗi Base64 trên từng phần tử DOM / SSR.",
    " */",
    ":root {",
  ];

  for (const pubPath of cssMaskOrBgPaths) {
    const slug = toIconSlug(pubPath);
    const dataUri = encodedByPath.get(pubPath);
    cssLines.push(`  --puc-icon-${slug}: url("${dataUri}");`);
  }
  cssLines.push("}", "");

  const tsLines = [
    "/*",
    " * Tệp sinh tự động bởi `scripts/generate-inline-icons.mjs` - không sửa tay.",
    " */",
    "",
    "const INLINE_ICON_CSS_VARS: Record<string, string> = {",
  ];

  for (const pubPath of cssMaskOrBgPaths) {
    const slug = toIconSlug(pubPath);
    tsLines.push(`  ${JSON.stringify(pubPath)}: "var(--puc-icon-${slug})",`);
  }
  tsLines.push("};", "");

  tsLines.push("const INLINE_IMG_DATA_URIS: Record<string, string> = {");
  for (const pubPath of imgSrcPaths) {
    const dataUri = encodedByPath.get(pubPath);
    tsLines.push(`  ${JSON.stringify(pubPath)}: ${JSON.stringify(dataUri)},`);
  }
  tsLines.push("};", "");

  tsLines.push(
    "function normalizePublicIconPath(src: string): string {",
    "  const qIdx = src.indexOf(\"?\");",
    "  const hIdx = src.indexOf(\"#\");",
    "  const cutIdx = qIdx === -1 ? hIdx : hIdx === -1 ? qIdx : Math.min(qIdx, hIdx);",
    "  return cutIdx === -1 ? src : src.slice(0, cutIdx);",
    "}",
    "",
    "/**",
    " * Chuyển đường dẫn icon trong `public/` sang biến CSS `var(--puc-icon-...)` dùng cho `mask-image` / `background-image`.",
    " */",
    "export function resolveInlineIconCssVar(src: string): string {",
    "  if (!src) return \"none\";",
    "  const clean = normalizePublicIconPath(src);",
    "  return INLINE_ICON_CSS_VARS[clean] ?? `url(${JSON.stringify(src)})`;",
    "}",
    "",
    "/**",
    " * Chuyển đường dẫn icon trong `public/` sang chuỗi Data URI đã nén tối ưu dùng cho thẻ `<img src={...} />`.",
    " */",
    "export function resolveInlineIconSrc(src: string): string {",
    "  if (!src) return src;",
    "  const clean = normalizePublicIconPath(src);",
    "  return INLINE_IMG_DATA_URIS[clean] ?? src;",
    "}",
    "",
  );

  const cssChanged = writeFileIfChanged(OUT_CSS_PATH, cssLines.join("\n"));
  const tsChanged = writeFileIfChanged(OUT_TS_PATH, tsLines.join("\n"));

  if (cssChanged || tsChanged) {
    console.log(
      `[icons] Updated inline icons (${cssMaskOrBgPaths.length} CSS vars, ${imgSrcPaths.length} <img> Data URIs).`,
    );
  }
}

main().catch((err) => {
  console.error("[icons] Failed to generate inline icons:", err);
  process.exit(1);
});
