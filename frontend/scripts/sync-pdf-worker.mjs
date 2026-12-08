#!/usr/bin/env node
/**
 * Đồng bộ tệp worker giải mã PDF (`pdfjs-dist/legacy/build/pdf.worker.min.mjs`)
 * sang `public/pdf.worker.min.js` (đuôi `.js` đảm bảo mọi máy chủ Nginx và Next.js
 * đều trả đúng `Content-Type: application/javascript` theo chuẩn `worker-src 'self'`).
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const FRONTEND_ROOT = path.resolve(__dirname, "..");

const CANDIDATE_SOURCES = [
  path.join(FRONTEND_ROOT, "node_modules", "pdfjs-dist", "legacy", "build", "pdf.worker.min.mjs"),
  path.join(FRONTEND_ROOT, "node_modules", "pdfjs-dist", "build", "pdf.worker.min.mjs"),
];

const TARGET_PATH = path.join(FRONTEND_ROOT, "public", "pdf.worker.min.js");

const srcPath = CANDIDATE_SOURCES.find((p) => fs.existsSync(p));
if (!srcPath) {
  process.exit(0);
}

fs.mkdirSync(path.dirname(TARGET_PATH), { recursive: true });
const srcStat = fs.statSync(srcPath);
const dstStat = fs.existsSync(TARGET_PATH) ? fs.statSync(TARGET_PATH) : null;

if (!dstStat || dstStat.size !== srcStat.size) {
  fs.copyFileSync(srcPath, TARGET_PATH);
}

