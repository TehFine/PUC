#!/usr/bin/env node
/**
 * Tự động quét toàn bộ icon giao diện được tham chiếu trong `src/`,
 * chuyển đổi cả icon vector (`public/icons/*.svg`) lẫn icon raster (`public/*.png`)
 * thành định nghĩa đường dẫn `<svg>` nội tuyến thuần túy (không dùng `url()` hay thẻ `<img>`,
 * không phát sinh yêu cầu mạng hay mục tài nguyên nào trong DevTools Network).
 *
 * Giữ nguyên URL tĩnh bên ngoài cho tài sản nhận diện thương hiệu / SEO / PWA
 * (`favicon.ico`, `icon*.png`, `apple-touch-icon.png`, `newlogo.png`) và ảnh nội dung danh mục.
 */

import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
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
  "/new_watering.png",
]);

const MAX_TRACE_DIM = 128;
const TRACE_ISO = 127.5;
const RDP_EPSILON = 0.34;

const SVG_ATTR_TO_REACT = {
  "stroke-width": "strokeWidth",
  "stroke-linecap": "strokeLinecap",
  "stroke-linejoin": "strokeLinejoin",
  "stroke-miterlimit": "strokeMiterlimit",
  "stroke-dasharray": "strokeDasharray",
  "stroke-dashoffset": "strokeDashoffset",
  "stroke-opacity": "strokeOpacity",
  "fill-rule": "fillRule",
  "clip-rule": "clipRule",
  "fill-opacity": "fillOpacity",
};

function buildPublicCandidateSet() {
  const validPublicPaths = new Set();

  if (fs.existsSync(PUBLIC_DIR)) {
    for (const entry of fs.readdirSync(PUBLIC_DIR, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.toLowerCase().endsWith(".png")) continue;
      const pubPath = `/${entry.name}`;
      if (EXCLUDED_PUBLIC_ROOT_PNGS.has(pubPath)) continue;
      validPublicPaths.add(pubPath);
    }
  }

  const iconsDir = path.join(PUBLIC_DIR, "icons");
  if (fs.existsSync(iconsDir)) {
    for (const entry of fs.readdirSync(iconsDir, { withFileTypes: true })) {
      if (!entry.isFile() || !/\.(svg|png)$/i.test(entry.name)) continue;
      validPublicPaths.add(`/icons/${entry.name}`);
    }
  }

  const fillIconDir = path.join(PUBLIC_DIR, "fill_icon");
  if (fs.existsSync(fillIconDir)) {
    for (const entry of fs.readdirSync(fillIconDir, { withFileTypes: true })) {
      if (!entry.isFile() || !/\.(svg|png)$/i.test(entry.name)) continue;
      validPublicPaths.add(`/fill_icon/${entry.name}`);
    }
  }

  return validPublicPaths;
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

function scanReferencedIcons(validPublicPaths) {
  const referenced = new Set();
  const sourceFiles = walkSourceFiles(SRC_DIR);
  const directPathRegex = /(?:["'(])(\/(?:(?:icons|fill_icon)\/)?[A-Za-z0-9_-]+\.(?:png|svg))(?:\?[^"')\s]+)?(?:["')])/g;

  for (const filePath of sourceFiles) {
    const content = fs.readFileSync(filePath, "utf8");
    for (const match of content.matchAll(directPathRegex)) {
      const candidate = match[1];
      if (validPublicPaths.has(candidate)) {
        referenced.add(candidate);
      }
    }
  }

  return [...referenced].sort();
}

function parseXmlAttributes(attrText, isRoot = false) {
  const attrs = {};
  const attrRegex = /([a-zA-Z_:][a-zA-Z0-9_.:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  for (const m of attrText.matchAll(attrRegex)) {
    const rawKey = m[1];
    const val = m[2] ?? m[3] ?? "";
    if (rawKey === "xmlns" || rawKey === "class") {
      continue;
    }
    // Chi bo width/height cua the goc `<svg>`; hinh con (`<rect width height>`) phai giu nguyen kich thuoc.
    if (isRoot && (rawKey === "width" || rawKey === "height")) {
      continue;
    }
    const reactKey = SVG_ATTR_TO_REACT[rawKey] ?? rawKey;
    attrs[reactKey] = val;
  }
  return attrs;
}

function convertSvgFileToDef(rawSvg) {
  const clean = rawSvg
    .replace(/^\uFEFF/, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .trim();

  // Kiểm tra xem SVG có chứa màu sắc thương hiệu riêng ngoài #000000 / #000 / none không
  const colorMentions = [...clean.matchAll(/(?:fill|stroke)\s*=\s*["']([^"']+)["']/gi)].map((m) =>
    m[1].trim().toLowerCase(),
  );
  const isMonochromeBlack = colorMentions.every(
    (c) => c === "none" || c === "currentcolor" || c === "#000000" || c === "#000" || c === "black",
  );

  const normalizeColor = (val) => {
    if (!isMonochromeBlack || !val) return val;
    const lower = val.trim().toLowerCase();
    if (lower === "#000000" || lower === "#000" || lower === "black") {
      return "currentColor";
    }
    return val;
  };

  const svgOpenMatch = clean.match(/<svg\b([^>]*)>([\s\S]*?)<\/svg>/i);
  if (!svgOpenMatch) {
    throw new Error("Invalid SVG root element");
  }

  const rootRawAttrs = parseXmlAttributes(svgOpenMatch[1], true);
  const viewBox = rootRawAttrs.viewBox || "0 0 24 24";
  delete rootRawAttrs.viewBox;

  for (const k of Object.keys(rootRawAttrs)) {
    if (k === "fill" || k === "stroke") {
      rootRawAttrs[k] = normalizeColor(rootRawAttrs[k]);
    }
  }

  const body = svgOpenMatch[2];
  const children = [];
  const childRegex = /<(path|circle|rect|polygon|polyline|line|ellipse)\b([^>]*?)\/?\s*>/gi;
  for (const m of body.matchAll(childRegex)) {
    const tag = m[1].toLowerCase();
    const childAttrs = parseXmlAttributes(m[2]);
    for (const k of Object.keys(childAttrs)) {
      if (k === "fill" || k === "stroke") {
        childAttrs[k] = normalizeColor(childAttrs[k]);
      }
    }
    children.push([tag, childAttrs]);
  }

  const def = { v: viewBox, c: children };
  if (Object.keys(rootRawAttrs).length > 0) {
    def.a = rootRawAttrs;
  }
  return def;
}

function paethPredictor(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function decodePngBuffer(buf) {
  let pos = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 8;
  let colorType = 6;
  let palette = null;
  let trns = null;
  const idats = [];

  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString("ascii", pos + 4, pos + 8);
    const chunk = buf.subarray(pos + 8, pos + 8 + len);
    pos += 12 + len;

    if (type === "IHDR") {
      width = chunk.readUInt32BE(0);
      height = chunk.readUInt32BE(4);
      bitDepth = chunk[8];
      colorType = chunk[9];
    } else if (type === "PLTE") {
      palette = chunk;
    } else if (type === "tRNS") {
      trns = chunk;
    } else if (type === "IDAT") {
      idats.push(chunk);
    } else if (type === "IEND") {
      break;
    }
  }

  const raw = zlib.inflateSync(Buffer.concat(idats));
  const channels = colorType === 6 ? 4 : colorType === 2 ? 3 : colorType === 4 ? 2 : 1;
  const bpp = Math.max(1, Math.ceil((channels * bitDepth) / 8));
  const stride = Math.ceil((width * channels * bitDepth) / 8);
  const recon = Buffer.alloc(height * stride);

  let inOff = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[inOff++];
    const rowStart = y * stride;
    const prevStart = (y - 1) * stride;
    for (let x = 0; x < stride; x++) {
      const byte = raw[inOff++];
      const a = x >= bpp ? recon[rowStart + x - bpp] : 0;
      const b = y > 0 ? recon[prevStart + x] : 0;
      const c = x >= bpp && y > 0 ? recon[prevStart + x - bpp] : 0;
      let val = byte;
      if (filter === 1) val = (byte + a) & 255;
      else if (filter === 2) val = (byte + b) & 255;
      else if (filter === 3) val = (byte + ((a + b) >> 1)) & 255;
      else if (filter === 4) val = (byte + paethPredictor(a, b, c)) & 255;
      recon[rowStart + x] = val;
    }
  }

  const rgba = new Float32Array(width * height * 4);
  const maxSample = (1 << bitDepth) - 1;

  const readSample = (rowOff, sampleIdx) => {
    if (bitDepth === 8) return recon[rowOff + sampleIdx];
    if (bitDepth === 16) return recon[rowOff + sampleIdx * 2];
    const samplesPerByte = 8 / bitDepth;
    const byteIdx = rowOff + Math.floor(sampleIdx / samplesPerByte);
    const shift = (samplesPerByte - 1 - (sampleIdx % samplesPerByte)) * bitDepth;
    return (recon[byteIdx] >> shift) & maxSample;
  };

  for (let y = 0; y < height; y++) {
    const rowOff = y * stride;
    for (let x = 0; x < width; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 255;

      if (colorType === 6) {
        r = (readSample(rowOff, x * 4) * 255) / maxSample;
        g = (readSample(rowOff, x * 4 + 1) * 255) / maxSample;
        b = (readSample(rowOff, x * 4 + 2) * 255) / maxSample;
        a = (readSample(rowOff, x * 4 + 3) * 255) / maxSample;
      } else if (colorType === 2) {
        r = (readSample(rowOff, x * 3) * 255) / maxSample;
        g = (readSample(rowOff, x * 3 + 1) * 255) / maxSample;
        b = (readSample(rowOff, x * 3 + 2) * 255) / maxSample;
        if (trns && trns.length >= 6) {
          const tr = (trns.readUInt16BE(0) & maxSample) * (255 / maxSample);
          const tg = (trns.readUInt16BE(2) & maxSample) * (255 / maxSample);
          const tb = (trns.readUInt16BE(4) & maxSample) * (255 / maxSample);
          if (r === tr && g === tg && b === tb) a = 0;
        }
      } else if (colorType === 4) {
        const lum = (readSample(rowOff, x * 2) * 255) / maxSample;
        r = lum;
        g = lum;
        b = lum;
        a = (readSample(rowOff, x * 2 + 1) * 255) / maxSample;
      } else if (colorType === 0) {
        const rawLum = readSample(rowOff, x);
        const lum = (rawLum * 255) / maxSample;
        r = lum;
        g = lum;
        b = lum;
        if (trns && trns.length >= 2 && rawLum === (trns.readUInt16BE(0) & maxSample)) {
          a = 0;
        }
      } else if (colorType === 3) {
        const idx = readSample(rowOff, x);
        r = palette[idx * 3] ?? 0;
        g = palette[idx * 3 + 1] ?? 0;
        b = palette[idx * 3 + 2] ?? 0;
        a = trns && idx < trns.length ? trns[idx] : 255;
      }

      const outIdx = (y * width + x) * 4;
      rgba[outIdx] = r;
      rgba[outIdx + 1] = g;
      rgba[outIdx + 2] = b;
      rgba[outIdx + 3] = a;
    }
  }

  return { width, height, rgba };
}

function downsampleRgbaIfNeeded(img) {
  const { width, height, rgba } = img;
  if (width <= MAX_TRACE_DIM && height <= MAX_TRACE_DIM) {
    return img;
  }

  const scale = Math.min(MAX_TRACE_DIM / width, MAX_TRACE_DIM / height);
  const dstW = Math.max(16, Math.round(width * scale));
  const dstH = Math.max(16, Math.round(height * scale));
  const out = new Float32Array(dstW * dstH * 4);

  const rx = width / dstW;
  const ry = height / dstH;

  for (let dy = 0; dy < dstH; dy++) {
    const sy0 = dy * ry;
    const sy1 = (dy + 1) * ry;
    const iy0 = Math.floor(sy0);
    const iy1 = Math.min(height - 1, Math.ceil(sy1) - 1);

    for (let dx = 0; dx < dstW; dx++) {
      const sx0 = dx * rx;
      const sx1 = (dx + 1) * rx;
      const ix0 = Math.floor(sx0);
      const ix1 = Math.min(width - 1, Math.ceil(sx1) - 1);

      let sumW = 0;
      let sumA = 0;
      let sumPR = 0;
      let sumPG = 0;
      let sumPB = 0;

      for (let sy = iy0; sy <= iy1; sy++) {
        const wy = Math.min(sy + 1, sy1) - Math.max(sy, sy0);
        if (wy <= 0) continue;
        for (let sx = ix0; sx <= ix1; sx++) {
          const wx = Math.min(sx + 1, sx1) - Math.max(sx, sx0);
          if (wx <= 0) continue;
          const w = wx * wy;
          const idx = (sy * width + sx) * 4;
          const a = rgba[idx + 3];
          sumW += w;
          sumA += a * w;
          sumPR += rgba[idx] * a * w;
          sumPG += rgba[idx + 1] * a * w;
          sumPB += rgba[idx + 2] * a * w;
        }
      }

      const outIdx = (dy * dstW + dx) * 4;
      const avgA = sumW > 0 ? sumA / sumW : 0;
      out[outIdx + 3] = avgA;
      if (sumA > 1e-5) {
        out[outIdx] = sumPR / sumA;
        out[outIdx + 1] = sumPG / sumA;
        out[outIdx + 2] = sumPB / sumA;
      }
    }
  }

  return { width: dstW, height: dstH, rgba: out };
}

function pointToSegmentDistSq(p, a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-9) {
    const px = p[0] - a[0];
    const py = p[1] - a[1];
    return px * px + py * py;
  }
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / lenSq));
  const projX = a[0] + t * dx;
  const projY = a[1] + t * dy;
  const ex = p[0] - projX;
  const ey = p[1] - projY;
  return ex * ex + ey * ey;
}

function rdpOpen(points, epsSq) {
  if (points.length <= 2) return points;
  let maxDistSq = -1;
  let splitIdx = -1;
  const first = points[0];
  const last = points[points.length - 1];

  for (let i = 1; i < points.length - 1; i++) {
    const dSq = pointToSegmentDistSq(points[i], first, last);
    if (dSq > maxDistSq) {
      maxDistSq = dSq;
      splitIdx = i;
    }
  }

  if (maxDistSq > epsSq && splitIdx !== -1) {
    const left = rdpOpen(points.slice(0, splitIdx + 1), epsSq);
    const right = rdpOpen(points.slice(splitIdx), epsSq);
    return [...left.slice(0, -1), ...right];
  }
  return [first, last];
}

function simplifyClosedRing(ring, epsilon) {
  if (ring.length <= 4) return ring;
  // Chọn 2 điểm đối diện xa nhau nhất trên vòng khép kín làm điểm neo chia đôi RDP
  let anchorA = 0;
  let bestDistA = -1;
  for (let i = 1; i < ring.length; i++) {
    const dx = ring[i][0] - ring[0][0];
    const dy = ring[i][1] - ring[0][1];
    const d = dx * dx + dy * dy;
    if (d > bestDistA) {
      bestDistA = d;
      anchorA = i;
    }
  }

  let anchorB = 0;
  let bestDistB = -1;
  for (let i = 0; i < ring.length; i++) {
    const dx = ring[i][0] - ring[anchorA][0];
    const dy = ring[i][1] - ring[anchorA][1];
    const d = dx * dx + dy * dy;
    if (d > bestDistB) {
      bestDistB = d;
      anchorB = i;
    }
  }

  if (anchorA === anchorB) return ring;
  const rotated = [...ring.slice(anchorA), ...ring.slice(0, anchorA)];
  const split = (anchorB - anchorA + ring.length) % ring.length;

  const epsSq = epsilon * epsilon;
  const half1 = rdpOpen(rotated.slice(0, split + 1), epsSq);
  const half2 = rdpOpen([...rotated.slice(split), rotated[0]], epsSq);
  const merged = [...half1.slice(0, -1), ...half2.slice(0, -1)];
  return merged.length >= 3 ? merged : rotated.slice(0, 3);
}

function fmtNum(n) {
  const rounded = Math.round(n * 10) / 10;
  if (Object.is(rounded, -0)) return "0";
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1).replace(/\.0$/, "");
}

function traceScalarFieldToSvgPath(width, height, field, iso = TRACE_ISO) {
  const gw = width + 2;
  const gh = height + 2;
  const grid = new Float32Array(gw * gh);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      grid[(y + 1) * gw + (x + 1)] = field[y * width + x];
    }
  }

  const edgeCoords = new Map();
  const nextEdge = new Map();

  const clampCoord = (v, max) => Math.max(0, Math.min(max, v));

  const getHorizontalEdge = (i, j) => {
    const key = `H:${i}:${j}`;
    if (!edgeCoords.has(key)) {
      const v0 = grid[j * gw + i];
      const v1 = grid[j * gw + (i + 1)];
      const denom = v1 - v0;
      const t = Math.abs(denom) < 1e-6 ? 0.5 : Math.max(0, Math.min(1, (iso - v0) / denom));
      edgeCoords.set(key, [clampCoord(i - 0.5 + t, width), clampCoord(j - 0.5, height)]);
    }
    return key;
  };

  const getVerticalEdge = (i, j) => {
    const key = `V:${i}:${j}`;
    if (!edgeCoords.has(key)) {
      const v0 = grid[j * gw + i];
      const v1 = grid[(j + 1) * gw + i];
      const denom = v1 - v0;
      const t = Math.abs(denom) < 1e-6 ? 0.5 : Math.max(0, Math.min(1, (iso - v0) / denom));
      edgeCoords.set(key, [clampCoord(i - 0.5, width), clampCoord(j - 0.5 + t, height)]);
    }
    return key;
  };

  const addDirectedSegment = (fromKey, toKey) => {
    nextEdge.set(fromKey, toKey);
  };

  for (let j = 0; j < gh - 1; j++) {
    for (let i = 0; i < gw - 1; i++) {
      const tl = grid[j * gw + i];
      const tr = grid[j * gw + (i + 1)];
      const br = grid[(j + 1) * gw + (i + 1)];
      const bl = grid[(j + 1) * gw + i];

      const mask =
        (tl >= iso ? 1 : 0) |
        (tr >= iso ? 2 : 0) |
        (br >= iso ? 4 : 0) |
        (bl >= iso ? 8 : 0);

      if (mask === 0 || mask === 15) continue;

      const top = () => getHorizontalEdge(i, j);
      const right = () => getVerticalEdge(i + 1, j);
      const bottom = () => getHorizontalEdge(i, j + 1);
      const left = () => getVerticalEdge(i, j);

      switch (mask) {
        case 1:
          addDirectedSegment(top(), left());
          break;
        case 2:
          addDirectedSegment(right(), top());
          break;
        case 3:
          addDirectedSegment(right(), left());
          break;
        case 4:
          addDirectedSegment(bottom(), right());
          break;
        case 5: {
          const center = 0.25 * (tl + tr + br + bl);
          if (center >= iso) {
            addDirectedSegment(top(), right());
            addDirectedSegment(bottom(), left());
          } else {
            addDirectedSegment(top(), left());
            addDirectedSegment(bottom(), right());
          }
          break;
        }
        case 6:
          addDirectedSegment(bottom(), top());
          break;
        case 7:
          addDirectedSegment(bottom(), left());
          break;
        case 8:
          addDirectedSegment(left(), bottom());
          break;
        case 9:
          addDirectedSegment(top(), bottom());
          break;
        case 10: {
          const center = 0.25 * (tl + tr + br + bl);
          if (center >= iso) {
            addDirectedSegment(right(), bottom());
            addDirectedSegment(left(), top());
          } else {
            addDirectedSegment(right(), top());
            addDirectedSegment(left(), bottom());
          }
          break;
        }
        case 11:
          addDirectedSegment(right(), bottom());
          break;
        case 12:
          addDirectedSegment(left(), right());
          break;
        case 13:
          addDirectedSegment(top(), right());
          break;
        case 14:
          addDirectedSegment(left(), top());
          break;
      }
    }
  }

  const visited = new Set();
  const subpaths = [];

  for (const startKey of nextEdge.keys()) {
    if (visited.has(startKey)) continue;
    const ring = [];
    let cur = startKey;
    while (cur && !visited.has(cur)) {
      visited.add(cur);
      const pt = edgeCoords.get(cur);
      if (pt) ring.push(pt);
      cur = nextEdge.get(cur);
    }
    if (ring.length < 3) continue;

    // Bỏ nhiễu bụi dưới 1 điểm ảnh vuông nếu có
    let signedArea2 = 0;
    for (let k = 0; k < ring.length; k++) {
      const p0 = ring[k];
      const p1 = ring[(k + 1) % ring.length];
      signedArea2 += p0[0] * p1[1] - p1[0] * p0[1];
    }
    if (Math.abs(signedArea2) * 0.5 < 0.8) continue;

    const simplified = simplifyClosedRing(ring, RDP_EPSILON);
    const cmds = [`M${fmtNum(simplified[0][0])} ${fmtNum(simplified[0][1])}`];
    for (let k = 1; k < simplified.length; k++) {
      cmds.push(`L${fmtNum(simplified[k][0])} ${fmtNum(simplified[k][1])}`);
    }
    cmds.push("Z");
    subpaths.push(cmds.join(""));
  }

  return subpaths.join("");
}

function convertPngFileToDef(filePath, pubPath) {
  const rawBuf = fs.readFileSync(filePath);
  const decoded = decodePngBuffer(rawBuf);
  const { width, height, rgba } = downsampleRgbaIfNeeded(decoded);

  if (pubPath === "/close.png" || pubPath === "/close-iphone.png") {
    let hasLightBacking = false;
    const outerAlpha = new Float32Array(width * height);
    const innerDark = new Float32Array(width * height);
    for (let i = 0; i < width * height; i++) {
      const r = rgba[i * 4];
      const g = rgba[i * 4 + 1];
      const b = rgba[i * 4 + 2];
      const a = rgba[i * 4 + 3];
      outerAlpha[i] = a;
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      if (a > 128 && lum > 170) {
        hasLightBacking = true;
      }
      const darkFactor = Math.max(0, Math.min(1, (230 - lum) / 230));
      innerDark[i] = (a / 255) * darkFactor * 255;
    }
    if (hasLightBacking) {
      const circlePath = traceScalarFieldToSvgPath(width, height, outerAlpha, TRACE_ISO);
      const crossPath = traceScalarFieldToSvgPath(width, height, innerDark, TRACE_ISO);
      return {
        v: `0 0 ${width} ${height}`,
        c: [
          ["path", { d: circlePath, fill: "#e6e6e6", fillRule: "evenodd" }],
          ["path", { d: crossPath, fill: "#121212", fillRule: "evenodd" }],
        ],
      };
    }
  }

  const alphaField = new Float32Array(width * height);
  for (let i = 0; i < width * height; i++) {
    alphaField[i] = rgba[i * 4 + 3];
  }
  const d = traceScalarFieldToSvgPath(width, height, alphaField, TRACE_ISO);
  return {
    v: `0 0 ${width} ${height}`,
    c: [["path", { d, fill: "currentColor", fillRule: "evenodd" }]],
  };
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

function main() {
  const validPublicPaths = buildPublicCandidateSet();
  const referencedPaths = scanReferencedIcons(validPublicPaths);
  const defsByPath = new Map();

  for (const pubPath of referencedPaths) {
    const diskPath = path.join(PUBLIC_DIR, pubPath.replace(/^\/+/, ""));
    if (pubPath.toLowerCase().endsWith(".svg")) {
      const rawSvg = fs.readFileSync(diskPath, "utf8");
      defsByPath.set(pubPath, convertSvgFileToDef(rawSvg));
    } else {
      defsByPath.set(pubPath, convertPngFileToDef(diskPath, pubPath));
    }
  }

  const cssLines = [
    "/*",
    " * Tệp sinh tự động bởi `scripts/generate-inline-icons.mjs` - không sửa tay.",
    " * Toàn bộ icon giao diện đã được kết xuất trực tiếp bằng thẻ `<svg>` nội tuyến trong DOM",
    " * để không phát sinh bất kỳ mục tài nguyên hay yêu cầu icon nào trong DevTools Network.",
    " */",
    "",
  ];

  const tsLines = [
    "/*",
    " * Tệp sinh tự động bởi `scripts/generate-inline-icons.mjs` - không sửa tay.",
    " */",
    "",
    "export interface InlineSvgDef {",
    "  readonly v: string;",
    "  readonly a?: Readonly<Record<string, string>>;",
    "  readonly c: ReadonlyArray<readonly [string, Readonly<Record<string, string>>]>;",
    "}",
    "",
    "const INLINE_ICON_SVGS: Record<string, InlineSvgDef> = {",
  ];

  for (const pubPath of referencedPaths) {
    const def = defsByPath.get(pubPath);
    tsLines.push(`  ${JSON.stringify(pubPath)}: ${JSON.stringify(def)},`);
  }
  tsLines.push("};", "");

  tsLines.push(
    "const REACT_ATTR_TO_SVG: Record<string, string> = {",
    "  strokeWidth: \"stroke-width\",",
    "  strokeLinecap: \"stroke-linecap\",",
    "  strokeLinejoin: \"stroke-linejoin\",",
    "  strokeMiterlimit: \"stroke-miterlimit\",",
    "  strokeDasharray: \"stroke-dasharray\",",
    "  strokeDashoffset: \"stroke-dashoffset\",",
    "  strokeOpacity: \"stroke-opacity\",",
    "  fillRule: \"fill-rule\",",
    "  clipRule: \"clip-rule\",",
    "  fillOpacity: \"fill-opacity\",",
    "};",
    "",
    "function normalizePublicIconPath(src: string): string {",
    "  const qIdx = src.indexOf(\"?\");",
    "  const hIdx = src.indexOf(\"#\");",
    "  const cutIdx = qIdx === -1 ? hIdx : hIdx === -1 ? qIdx : Math.min(qIdx, hIdx);",
    "  return cutIdx === -1 ? src : src.slice(0, cutIdx);",
    "}",
    "",
    "function escapeXmlAttr(value: string): string {",
    "  return value",
    "    .replace(/&/g, \"&amp;\")",
    "    .replace(/\"/g, \"&quot;\")",
    "    .replace(/</g, \"&lt;\")",
    "    .replace(/>/g, \"&gt;\");",
    "}",
    "",
    "export function getInlineIconSvg(src: string): InlineSvgDef | null {",
    "  if (!src) return null;",
    "  const clean = normalizePublicIconPath(src);",
    "  return INLINE_ICON_SVGS[clean] ?? null;",
    "}",
    "",
    "export function renderInlineIconSvgHtml(",
    "  src: string,",
    "  size = 20,",
    "  color = \"currentColor\",",
    "  className = \"\",",
    "): string {",
    "  const def = getInlineIconSvg(src);",
    "  if (!def) return \"\";",
    "  const rootAttrs: string[] = [",
    "    'xmlns=\"http://www.w3.org/2000/svg\"',",
    "    `viewBox=\"${escapeXmlAttr(def.v)}\"`,",
    "    `width=\"${size}\"`,",
    "    `height=\"${size}\"`,",
    "    'focusable=\"false\"',",
    "    'aria-hidden=\"true\"',",
    "    `style=\"color:${escapeXmlAttr(color)};display:block;flex-shrink:0\"`,",
    "  ];",
    "  if (className) {",
    "    rootAttrs.push(`class=\"${escapeXmlAttr(className)}\"`);",
    "  }",
    "  if (def.a) {",
    "    for (const [k, v] of Object.entries(def.a)) {",
    "      const attrName = REACT_ATTR_TO_SVG[k] ?? k;",
    "      rootAttrs.push(`${attrName}=\"${escapeXmlAttr(v)}\"`);",
    "    }",
    "  }",
    "  const body = def.c",
    "    .map(([tag, attrs]) => {",
    "      const parts = Object.entries(attrs).map(([k, v]) => {",
    "        const attrName = REACT_ATTR_TO_SVG[k] ?? k;",
    "        return `${attrName}=\"${escapeXmlAttr(v)}\"`;",
    "      });",
    "      return `<${tag} ${parts.join(\" \")} />`;",
    "    })",
    "    .join(\"\");",
    "  return `<svg ${rootAttrs.join(\" \")}>${body}</svg>`;",
    "}",
    "",
  );

  const cssChanged = writeFileIfChanged(OUT_CSS_PATH, cssLines.join("\n"));
  const tsChanged = writeFileIfChanged(OUT_TS_PATH, tsLines.join("\n"));

  if (cssChanged || tsChanged) {
    console.log(`[icons] Generated ${referencedPaths.length} pure inline SVG icon definitions.`);
  }
}

try {
  main();
} catch (err) {
  console.error("[icons] Failed to generate inline icons:", err);
  process.exit(1);
}
