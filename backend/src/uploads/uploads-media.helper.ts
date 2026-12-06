import { randomUUID } from "node:crypto";
import { constants as fsConstants } from "node:fs";
import {
  access,
  appendFile,
  mkdir,
  readdir,
  readFile,
  rename,
  rmdir,
  unlink,
  writeFile,
} from "node:fs/promises";
import { basename, dirname, join, resolve, sep } from "node:path";
import { badRequest, notFound } from "../common/errors/app.exception";
import { hasPublicColumn, hasPublicTable } from "../common/sql/schema-cache";
import type { DatabaseService } from "../database/database.service";
import { MAX_IMAGE_UPLOAD_BYTES, sanitizeAndValidateImageBuffer } from "./image-security";
import {
  DEFAULT_MAX_VIDEO_BYTES,
  PUBLIC_PURPOSES,
  VIDEO_PURPOSES,
  type DetectedType,
  type HouseholdStorageIdentity,
  type ManifestRecord,
  type UploadPurpose,
} from "./uploads.types";

export function extFromMime(mimeType: string, fallbackKey?: string): string {
  switch (mimeType) {
    case "image/jpeg":
      return "jpg";
    case "image/png":
      return "png";
    case "image/webp":
      return "webp";
    case "application/pdf":
      return "pdf";
    case "video/mp4":
      return "mp4";
    case "video/webm":
      return "webm";
    default: {
      const m = fallbackKey ? /\.([a-z0-9]{2,5})$/i.exec(fallbackKey) : null;
      return m ? m[1].toLowerCase() : "bin";
    }
  }
}

/** Chuyển tên tiếng Việt sang nhãn thư mục ASCII không dấu, an toàn trên mọi hệ điều hành. */
export function toAsciiSlug(raw: string | null | undefined, fallback: string, maxLen = 36): string {
  if (!raw) return fallback;
  const slug = raw
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[đĐ]/g, "d")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, maxLen)
    .replace(/-+$/g, "");
  return slug || fallback;
}

/** Làm sạch mã định danh vùng trồng / mã hộ để đưa vào tên thư mục mà không cho phép ký tự điều hướng đường dẫn. */
export function sanitizeCodeSegment(raw: string | null | undefined, maxLen = 44): string {
  if (!raw) return "";
  return raw
    .trim()
    .replace(/[^A-Za-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, maxLen)
    .replace(/-+$/g, "");
}

/** Định dạng ngày YYYY-MM-DD theo múi giờ Việt Nam (UTC+7) ổn định trên mọi máy chủ. */
export function formatVnDateStamp(date: Date): string {
  const vnTime = new Date(date.getTime() + 7 * 3600_000);
  return vnTime.toISOString().slice(0, 10);
}

export function isStructuredStorageKey(key: string): boolean {
  return key.startsWith("households/") || key.startsWith("system/") || key.startsWith("staff-staging/");
}

/** Nhận diện loại tệp theo chữ ký nhị phân (không tin `Content-Type` do client gửi). */
export function detectType(buffer: Buffer): DetectedType | null {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { mime: "image/jpeg", ext: "jpg" };
  }
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return { mime: "image/png", ext: "png" };
  }
  if (buffer.length >= 12 && buffer.toString("ascii", 0, 4) === "RIFF" && buffer.toString("ascii", 8, 12) === "WEBP") {
    return { mime: "image/webp", ext: "webp" };
  }
  if (buffer.length >= 5 && buffer.toString("ascii", 0, 5) === "%PDF-") {
    return { mime: "application/pdf", ext: "pdf" };
  }
  if (buffer.length >= 16 && buffer.toString("ascii", 4, 8) === "ftyp") {
    // Hộp `ftyp` hợp lệ: 4 byte kích thước (big-endian) gồm phần đầu 8 byte, major brand, minor version
    // và danh sách compatible brands 4 byte, nên nằm trong khoảng 16 đến 128 byte, chia hết cho 4 và không vượt quá tệp.
    const boxSize = buffer.readUInt32BE(0);
    if (
      boxSize >= 16 &&
      boxSize <= 128 &&
      boxSize % 4 === 0 &&
      boxSize <= buffer.length &&
      /^(isom|iso[2-9]|mp41|mp42|avc1|hvc1|hevc|hev1|M4V |qt  |mmp4|dash|MSNV|3gp|f4v |NDSC)/i.test(
        buffer.toString("ascii", 8, 12),
      )
    ) {
      return { mime: "video/mp4", ext: "mp4" };
    }
  }
  if (buffer.length >= 4 && buffer[0] === 0x1a && buffer[1] === 0x45 && buffer[2] === 0xdf && buffer[3] === 0xa3) {
    return { mime: "video/webm", ext: "webm" };
  }
  return null;
}

export function inspectIncomingFileTypeAndLimits(
  buffer: Buffer,
  purpose: UploadPurpose,
  maxBytes: number,
): { type: DetectedType; isVideo: boolean; isImage: boolean; rawIncomingBytes: number } {
  const rawIncomingBytes = buffer.byteLength;
  const type = detectType(buffer);
  if (!type) {
    if (rawIncomingBytes > maxBytes) {
      throw badRequest(`Tệp vượt quá ${Math.round(maxBytes / 1024 / 1024)} MB.`);
    }
    throw badRequest("Chỉ chấp nhận ảnh JPG, PNG, WEBP, video MP4/WEBM hoặc tệp PDF.");
  }
  const isVideo = type.mime.startsWith("video/");
  const isImage = type.mime.startsWith("image/");
  const limitBytes = isVideo
    ? Math.max(maxBytes, DEFAULT_MAX_VIDEO_BYTES)
    : isImage
      ? Math.min(maxBytes, MAX_IMAGE_UPLOAD_BYTES)
      : maxBytes;
  if (rawIncomingBytes > limitBytes) {
    throw badRequest(`Tệp vượt quá ${Math.round(limitBytes / 1024 / 1024)} MB.`);
  }
  if (type.mime === "application/pdf" && purpose !== "approval" && purpose !== "lab") {
    throw badRequest("Mục này chỉ nhận tệp ảnh.");
  }
  if (isVideo && !VIDEO_PURPOSES.has(purpose)) throw badRequest("Mục này chỉ nhận tệp ảnh.");
  return { type, isVideo, isImage, rawIncomingBytes };
}

export function sanitizeIncomingMediaBuffer(buffer: Buffer, mimeType: string, isImage: boolean): Buffer {
  return isImage ? sanitizeAndValidateImageBuffer(buffer, mimeType).buffer : buffer;
}

export function sanitizeOriginalFileName(originalname: string | undefined): string | null {
  if (!originalname) return null;
  return originalname
    .normalize("NFC")
    .replace(/[\u0000-\u001F\u007F\u202A-\u202E\u2066-\u2069]/g, "")
    .slice(0, 200);
}

/** Chuẩn hóa đường dẫn lưu trữ và chặn tuyệt đối path traversal vượt khỏi thư mục gốc. */
export function resolveSafeAttachmentPath(root: string, key: string): string {
  const path = resolve(join(root, key));
  if (path === root || !path.startsWith(root + sep)) throw notFound();
  return path;
}

export function buildAttachmentUrl(id: number, purpose: UploadPurpose, publicToken?: string): string {
  if (purpose === "lab") return `/api/uploads/${id}`;
  return PUBLIC_PURPOSES.has(purpose) && publicToken ? `/api/public/files/${publicToken}` : `/api/uploads/${id}`;
}

export function buildStorageKey(params: {
  purpose: UploadPurpose;
  ext: string;
  recordedAt: Date;
  ownerUserId: number | null;
  uploaderName?: string | null;
  householdFolderKey: string | null;
  seedToken?: string;
}): string {
  const dateStamp = formatVnDateStamp(params.recordedAt);
  const userTag = params.ownerUserId ? `u${params.ownerUserId}` : "u0";
  const cleanedSeed = (params.seedToken ?? "").replace(/[^a-zA-Z0-9]/g, "").toLowerCase();
  const uid =
    cleanedSeed.length >= 12
      ? cleanedSeed.slice(0, 16)
      : randomUUID().replace(/-/g, "").toLowerCase().slice(0, 16);

  if (params.householdFolderKey) {
    return `${params.householdFolderKey}/${params.purpose}/${dateStamp}_${userTag}_${uid}.${params.ext}`;
  }

  const uploaderSlug = toAsciiSlug(params.uploaderName, "can-bo", 24);
  const bucket = params.purpose === "news" || params.purpose === "catalog" ? "system" : "staff-staging";
  return `${bucket}/${params.purpose}/${dateStamp}_${userTag}_${uploaderSlug}_${uid}.${params.ext}`;
}

export async function pruneEmptyParentDirs(root: string, startDir: string): Promise<void> {
  let dir = resolve(startDir);
  while (dir.startsWith(root + sep) && dir !== root) {
    const entries = await readdir(dir).catch(() => ["__non_empty__"]);
    if (entries.length > 0) break;
    const removed = await rmdir(dir)
      .then(() => true)
      .catch(() => false);
    if (!removed) break;
    dir = dirname(dir);
  }
}

export async function resolveHouseholdStorageIdentity(
  db: DatabaseService,
  root: string,
  householdId: number,
): Promise<HouseholdStorageIdentity | null> {
  const { rows } = await db.query<{
    id: number;
    code: string | null;
    name: string | null;
    village_name: string | null;
    existing_folder: string | null;
  }>(
    `SELECT h.id,
            h.code,
            h.name,
            v.name AS village_name,
            (
              SELECT substring(a.storage_key FROM '^(households/[^/]+)/')
              FROM attachments a
              WHERE a.household_id = h.id
                AND a.storage_key LIKE 'households/HO-%/%'
              ORDER BY a.id ASC
              LIMIT 1
            ) AS existing_folder
     FROM households h
     LEFT JOIN villages v ON v.id = h.village_id
     WHERE h.id = $1
     LIMIT 1`,
    [householdId],
  );
  const hh = rows[0];
  if (!hh) return null;

  const idNum = Number(hh.id);
  const idPrefix = `HO-${String(idNum).padStart(4, "0")}`;
  let folderKey = hh.existing_folder?.trim() || "";

  if (!folderKey) {
    // Kiểm tra trên đĩa xem hộ này đã từng có thư mục `HO-xxxx_*` chưa để luôn giữ đúng 1 thư mục duy nhất cho mỗi hộ
    const householdsRoot = join(root, "households");
    const existingDirs = await readdir(householdsRoot).catch(() => [] as string[]);
    const matchedDir = existingDirs.find((entry) => entry === idPrefix || entry.startsWith(`${idPrefix}_`));
    if (matchedDir) {
      folderKey = `households/${matchedDir}`;
    }
  }

  if (!folderKey) {
    const codeSeg = sanitizeCodeSegment(hh.code, 44);
    const nameSeg = toAsciiSlug(hh.name, "ho-nong-dan", 36);
    const dirName = codeSeg ? `${idPrefix}_${codeSeg}_${nameSeg}` : `${idPrefix}_${nameSeg}`;
    folderKey = `households/${dirName}`;
  }

  return {
    householdId: idNum,
    householdCode: (hh.code ?? "").trim(),
    householdName: (hh.name ?? "").trim(),
    villageName: hh.village_name ? hh.village_name.trim() : null,
    folderKey,
  };
}

export async function ensureHouseholdIdentityFileOnDisk(
  db: DatabaseService,
  root: string,
  householdIdOrIdentity: number | HouseholdStorageIdentity,
): Promise<HouseholdStorageIdentity | null> {
  const identity =
    typeof householdIdOrIdentity === "number"
      ? await resolveHouseholdStorageIdentity(db, root, householdIdOrIdentity)
      : householdIdOrIdentity;
  if (!identity) return null;

  const infoPath = resolveSafeAttachmentPath(root, `${identity.folderKey}/ho-so-dinh-danh.json`);
  await mkdir(dirname(infoPath), { recursive: true });
  const payload = JSON.stringify(
    {
      householdId: identity.householdId,
      householdCode: identity.householdCode || null,
      householdName: identity.householdName || null,
      villageName: identity.villageName,
      folder: identity.folderKey,
      updatedAt: new Date().toISOString(),
    },
    null,
    2,
  );
  const tmpPath = `${infoPath}.tmp-${randomUUID()}`;
  try {
    await writeFile(tmpPath, `${payload}\n`, "utf8");
    await rename(tmpPath, infoPath);
  } catch {
    await unlink(tmpPath).catch(() => undefined);
  }
  return identity;
}

export async function writeDiskRecoveryMetadata(
  db: DatabaseService,
  root: string,
  params: {
    attachmentId: number;
    storageKey: string;
    purpose: UploadPurpose;
    mimeType: string;
    sizeBytes: number;
    sha256: string | null;
    originalName: string | null;
    hhIdentity: HouseholdStorageIdentity | null;
    uploadedByUserId: number | null;
    uploadedByName: string | null;
    recordedAt: Date;
  },
): Promise<void> {
  let manifestRelPath: string;
  let relativeFileInGroup: string;

  if (params.hhIdentity && params.storageKey.startsWith(`${params.hhIdentity.folderKey}/`)) {
    await ensureHouseholdIdentityFileOnDisk(db, root, params.hhIdentity);
    manifestRelPath = `${params.hhIdentity.folderKey}/manifest.jsonl`;
    relativeFileInGroup = params.storageKey.slice(params.hhIdentity.folderKey.length + 1);
  } else if (params.storageKey.startsWith("system/")) {
    const parts = params.storageKey.split("/");
    if (parts.length < 3) return;
    const groupPrefix = `${parts[0]}/${parts[1]}`;
    manifestRelPath = `${groupPrefix}/manifest.jsonl`;
    relativeFileInGroup = parts.slice(2).join("/");
  } else {
    return;
  }

  const record: ManifestRecord = {
    attachmentId: params.attachmentId,
    file: relativeFileInGroup,
    purpose: params.purpose,
    mimeType: params.mimeType,
    sizeBytes: params.sizeBytes,
    sha256: params.sha256,
    originalName: params.originalName,
    householdId: params.hhIdentity?.householdId ?? null,
    householdCode: params.hhIdentity?.householdCode || null,
    householdName: params.hhIdentity?.householdName || null,
    uploadedByUserId: params.uploadedByUserId,
    uploadedByName: params.uploadedByName,
    recordedAt: params.recordedAt.toISOString(),
  };

  const manifestPath = resolveSafeAttachmentPath(root, manifestRelPath);
  await mkdir(dirname(manifestPath), { recursive: true });
  await appendFile(manifestPath, `${JSON.stringify(record)}\n`, "utf8");
}

export async function performRehydrateFromDatabase(
  db: DatabaseService,
  attachmentId: number,
  targetPath: string,
): Promise<boolean> {
  const { rows } = await db.query<{ file_data: Buffer | null }>(
    "SELECT file_data FROM attachments WHERE id = $1 AND file_data IS NOT NULL LIMIT 1",
    [attachmentId],
  );
  const blob = rows[0]?.file_data;
  if (!blob || !Buffer.isBuffer(blob) || blob.length === 0) {
    return false;
  }
  await mkdir(dirname(targetPath), { recursive: true });
  const tmpPath = `${targetPath}.tmp-${randomUUID()}`;
  try {
    await writeFile(tmpPath, blob, { flag: "wx" });
    await rename(tmpPath, targetPath);
    return true;
  } catch {
    await unlink(tmpPath).catch(() => undefined);
    return false;
  }
}

export async function backfillLocalFilesToDb(db: DatabaseService, root: string): Promise<void> {
  const { rows } = await db.query<{ id: number; storage_key: string }>(
    `SELECT id, storage_key
     FROM attachments
     WHERE file_data IS NULL
     ORDER BY id DESC
     LIMIT 200`,
  );
  for (const row of rows) {
    try {
      const diskPath = resolveSafeAttachmentPath(root, row.storage_key);
      const buf = await readFile(diskPath);
      if (buf.length > 0 && buf.length <= DEFAULT_MAX_VIDEO_BYTES) {
        await db.query(
          "UPDATE attachments SET file_data = $2 WHERE id = $1 AND file_data IS NULL",
          [row.id, buf],
        );
      }
    } catch {
      // Bỏ qua nếu tệp cũ không tồn tại trên máy hiện tại.
    }
  }
}

export async function ensureBinaryAtTargetPath(
  root: string,
  rehydrate: (attachmentId: number, targetPath: string) => Promise<boolean>,
  attachmentId: number,
  oldStorageKey: string,
  newPath: string,
): Promise<boolean> {
  try {
    await access(newPath, fsConstants.R_OK);
    return true;
  } catch {
    // Chưa tồn tại tại đích: sao chép từ đường dẫn cũ hoặc khôi phục từ cột nhị phân `file_data` trong PostgreSQL.
  }

  let oldBuf: Buffer | null = null;
  try {
    const oldPath = resolveSafeAttachmentPath(root, oldStorageKey);
    const read = await readFile(oldPath);
    if (read.length > 0) oldBuf = read;
  } catch {
    oldBuf = null;
  }

  if (oldBuf) {
    await mkdir(dirname(newPath), { recursive: true });
    const tmpPath = `${newPath}.tmp-${randomUUID()}`;
    try {
      await writeFile(tmpPath, oldBuf, { flag: "wx" });
      await rename(tmpPath, newPath);
      return true;
    } catch {
      await unlink(tmpPath).catch(() => undefined);
    }
  }

  return rehydrate(attachmentId, newPath).catch(() => false);
}

export async function relocateSingleAttachmentToHousehold(
  deps: {
    db: DatabaseService;
    root: string;
    rehydrate: (attachmentId: number, targetPath: string) => Promise<boolean>;
  },
  params: {
    id: number;
    householdId: number;
    ownerUserId: number | null;
    uploaderName: string | null;
    purpose: UploadPurpose;
    oldStorageKey: string;
    mimeType: string;
    sizeBytes: number;
    sha256Hex: string | null;
    originalName: string | null;
    createdAt: Date;
  },
): Promise<string | null> {
  const hhIdentity = await resolveHouseholdStorageIdentity(deps.db, deps.root, params.householdId);
  if (!hhIdentity) return null;

  const ext = extFromMime(params.mimeType, params.oldStorageKey);
  const oldStem = basename(params.oldStorageKey).replace(/\.[^.]+$/, "");
  const seedToken = oldStem.split("_").pop() || oldStem;
  const newKey = buildStorageKey({
    purpose: params.purpose,
    ext,
    recordedAt: params.createdAt,
    ownerUserId: params.ownerUserId,
    uploaderName: params.uploaderName,
    householdFolderKey: hhIdentity.folderKey,
    seedToken,
  });
  if (newKey === params.oldStorageKey) return newKey;

  const newPath = resolveSafeAttachmentPath(deps.root, newKey);
  const copied = await ensureBinaryAtTargetPath(
    deps.root,
    deps.rehydrate,
    params.id,
    params.oldStorageKey,
    newPath,
  );
  if (!copied) return null;

  const upd = await deps.db.query(
    "UPDATE attachments SET storage_key = $2 WHERE id = $1 AND storage_key = $3",
    [params.id, newKey, params.oldStorageKey],
  );
  if ((upd.rowCount ?? 0) === 0) {
    await unlink(newPath).catch(() => undefined);
    return null;
  }

  deps.db.cache?.invalidateTags(["uploads"]);

  await writeDiskRecoveryMetadata(deps.db, deps.root, {
    attachmentId: params.id,
    storageKey: newKey,
    purpose: params.purpose,
    mimeType: params.mimeType,
    sizeBytes: params.sizeBytes,
    sha256: params.sha256Hex,
    originalName: params.originalName,
    hhIdentity,
    uploadedByUserId: params.ownerUserId,
    uploadedByName: params.uploaderName,
    recordedAt: params.createdAt,
  }).catch(() => undefined);

  const oldPath = resolveSafeAttachmentPath(deps.root, params.oldStorageKey);
  if (oldPath !== newPath) {
    await unlink(oldPath).catch(() => undefined);
    await pruneEmptyParentDirs(deps.root, dirname(oldPath)).catch(() => undefined);
  }

  return newKey;
}

export async function organizeLegacyAttachmentsFlow(deps: {
  db: DatabaseService;
  root: string;
  rehydrate: (attachmentId: number, targetPath: string) => Promise<boolean>;
}): Promise<{ migratedKeys: number; syncedFiles: number }> {
  // 1. Điền bổ sung `household_id` cho các bản ghi đính kèm cũ nếu đã gắn vào nhật ký, phun thuốc, hồ sơ hoặc kiểm nghiệm
  await deps.db
    .query(`
      UPDATE attachments a
      SET household_id = COALESCE(
        (SELECT u.household_id FROM users u WHERE u.id = a.owner_user_id AND u.household_id IS NOT NULL LIMIT 1),
        (SELECT je.household_id FROM journal_entries je WHERE je.photo_id = a.id OR a.id = ANY(je.photo_ids) LIMIT 1),
        (SELECT sr.household_id FROM spray_records sr WHERE sr.photo_id = a.id OR a.id = ANY(sr.photo_ids) LIMIT 1),
        (SELECT hd.household_id FROM harvest_declarations hd WHERE hd.photo_id = a.id LIMIT 1),
        (SELECT ap.household_id FROM approvals ap JOIN approval_attachments aa ON aa.approval_id = ap.id WHERE aa.attachment_id = a.id LIMIT 1),
        (SELECT lt.household_id FROM lab_tests lt WHERE lt.scan_attachment_id = a.id LIMIT 1),
        (SELECT h.id FROM households h WHERE h.avatar_id = a.id LIMIT 1)
      )
      WHERE a.household_id IS NULL
    `)
    .catch(() => undefined);

  const { rows } = await deps.db.query<{
    id: string | number;
    owner_user_id: string | number | null;
    household_id: string | number | null;
    purpose: UploadPurpose;
    storage_key: string;
    original_name: string | null;
    mime_type: string;
    size_bytes: number;
    sha256_hex: string | null;
    created_at: Date | string | null;
    uploader_name: string | null;
  }>(
    `SELECT a.id,
            a.owner_user_id,
            a.household_id,
            a.purpose,
            a.storage_key,
            a.original_name,
            a.mime_type,
            a.size_bytes,
            a.sha256_hex,
            a.created_at,
            COALESCE(NULLIF(btrim(u.full_name), ''), u.username) AS uploader_name
     FROM attachments a
     LEFT JOIN users u ON u.id = a.owner_user_id
     ORDER BY a.id ASC`,
  );

  const identityCache = new Map<number, HouseholdStorageIdentity | null>();
  const manifestBuckets = new Map<string, ManifestRecord[]>();
  let migratedKeys = 0;
  let syncedFiles = 0;

  for (const row of rows) {
    const id = Number(row.id);
    const hhId = row.household_id !== null ? Number(row.household_id) : null;
    const ownerId = row.owner_user_id !== null ? Number(row.owner_user_id) : null;
    const createdAt = row.created_at ? new Date(row.created_at) : new Date();

    let hhIdentity: HouseholdStorageIdentity | null = null;
    if (hhId !== null) {
      if (identityCache.has(hhId)) {
        hhIdentity = identityCache.get(hhId) ?? null;
      } else {
        hhIdentity = await resolveHouseholdStorageIdentity(deps.db, deps.root, hhId);
        identityCache.set(hhId, hhIdentity);
      }
    }

    let currentKey = row.storage_key;
    const needsKeyMigration =
      !isStructuredStorageKey(currentKey) ||
      (hhIdentity !== null && !currentKey.startsWith(`${hhIdentity.folderKey}/`));

    if (needsKeyMigration) {
      const ext = extFromMime(row.mime_type, currentKey);
      const oldStem = basename(currentKey).replace(/\.[^.]+$/, "");
      const seedToken = oldStem.split("_").pop() || oldStem;
      const nextKey = buildStorageKey({
        purpose: row.purpose,
        ext,
        recordedAt: createdAt,
        ownerUserId: ownerId,
        uploaderName: row.uploader_name,
        householdFolderKey: hhIdentity?.folderKey ?? null,
        seedToken,
      });

      const nextPath = resolveSafeAttachmentPath(deps.root, nextKey);
      const ready = await ensureBinaryAtTargetPath(deps.root, deps.rehydrate, id, currentKey, nextPath);
      if (ready) {
        const upd = await deps.db.query(
          "UPDATE attachments SET storage_key = $2 WHERE id = $1 AND storage_key = $3",
          [id, nextKey, currentKey],
        );
        if ((upd.rowCount ?? 0) > 0) {
          const oldPath = resolveSafeAttachmentPath(deps.root, currentKey);
          currentKey = nextKey;
          migratedKeys += 1;
          syncedFiles += 1;
          if (oldPath !== nextPath) {
            await unlink(oldPath).catch(() => undefined);
            await pruneEmptyParentDirs(deps.root, dirname(oldPath)).catch(() => undefined);
          }
        }
      }
    } else {
      const currentPath = resolveSafeAttachmentPath(deps.root, currentKey);
      const exists = await access(currentPath, fsConstants.R_OK)
        .then(() => true)
        .catch(() => false);
      if (!exists) {
        const restored = await deps.rehydrate(id, currentPath).catch(() => false);
        if (restored) syncedFiles += 1;
      }
    }

    if (hhIdentity && currentKey.startsWith(`${hhIdentity.folderKey}/`)) {
      const manifestKey = `${hhIdentity.folderKey}/manifest.jsonl`;
      const list = manifestBuckets.get(manifestKey) ?? [];
      list.push({
        attachmentId: id,
        file: currentKey.slice(hhIdentity.folderKey.length + 1),
        purpose: row.purpose,
        mimeType: row.mime_type,
        sizeBytes: Number(row.size_bytes),
        sha256: row.sha256_hex,
        originalName: row.original_name,
        householdId: hhIdentity.householdId,
        householdCode: hhIdentity.householdCode || null,
        householdName: hhIdentity.householdName || null,
        uploadedByUserId: ownerId,
        uploadedByName: row.uploader_name,
        recordedAt: createdAt.toISOString(),
      });
      manifestBuckets.set(manifestKey, list);
    } else if (isStructuredStorageKey(currentKey)) {
      const parts = currentKey.split("/");
      if (parts.length >= 3) {
        const groupPrefix = `${parts[0]}/${parts[1]}`;
        const manifestKey = `${groupPrefix}/manifest.jsonl`;
        const list = manifestBuckets.get(manifestKey) ?? [];
        list.push({
          attachmentId: id,
          file: parts.slice(2).join("/"),
          purpose: row.purpose,
          mimeType: row.mime_type,
          sizeBytes: Number(row.size_bytes),
          sha256: row.sha256_hex,
          originalName: row.original_name,
          householdId: null,
          householdCode: null,
          householdName: null,
          uploadedByUserId: ownerId,
          uploadedByName: row.uploader_name,
          recordedAt: createdAt.toISOString(),
        });
        manifestBuckets.set(manifestKey, list);
      }
    }
  }

  for (const identity of identityCache.values()) {
    if (identity) {
      await ensureHouseholdIdentityFileOnDisk(deps.db, deps.root, identity).catch(() => undefined);
    }
  }

  for (const [manifestRelPath, records] of manifestBuckets.entries()) {
    const manifestPath = resolveSafeAttachmentPath(deps.root, manifestRelPath);
    await mkdir(dirname(manifestPath), { recursive: true });
    const body = records.map((r) => JSON.stringify(r)).join("\n") + "\n";
    const tmpPath = `${manifestPath}.tmp-${randomUUID()}`;
    try {
      await writeFile(tmpPath, body, "utf8");
      await rename(tmpPath, manifestPath);
    } catch {
      await unlink(tmpPath).catch(() => undefined);
    }
  }

  if (migratedKeys > 0) {
    deps.db.cache?.invalidateTags(["uploads"]);
  }
  return { migratedKeys, syncedFiles };
}

export async function cleanupExpiredOrphanAttachmentsFlow(
  db: DatabaseService,
  root: string,
  maxAgeHours = 48,
): Promise<number> {
  const safeHours = Math.max(1, Math.floor(maxAgeHours));
  const [
    hasMilestones,
    hasApprovalAtts,
    hasNews,
    hasPesticidesImg,
    hasFertilizers,
    hasVarieties,
    hasDiseasesImg,
    hasLotProdImg,
    hasUserAvatarCol,
  ] = await Promise.all([
    hasPublicTable(db, "care_milestone_declarations"),
    hasPublicTable(db, "approval_attachments"),
    hasPublicTable(db, "news_articles"),
    hasPublicColumn(db, "pesticides", "image_url"),
    hasPublicTable(db, "fertilizers"),
    hasPublicTable(db, "varieties"),
    hasPublicColumn(db, "diseases", "image_url"),
    hasPublicColumn(db, "harvest_lots", "product_image_id"),
    hasPublicColumn(db, "users", "avatar_id"),
  ]);

  const extraChecks: string[] = [];
  if (hasMilestones) {
    extraChecks.push(
      `AND NOT EXISTS (
         SELECT 1 FROM care_milestone_declarations cmd
         WHERE cmd.field_photo_id = a.id
            OR cmd.invoice_photo_id = a.id
            OR a.id = ANY(cmd.field_photo_ids)
            OR a.id = ANY(cmd.invoice_photo_ids)
       )`,
    );
  }
  if (hasApprovalAtts) {
    extraChecks.push(
      `AND NOT EXISTS (SELECT 1 FROM approval_attachments aa WHERE aa.attachment_id = a.id)`,
    );
  }
  if (hasLotProdImg) {
    extraChecks.push(
      `AND NOT EXISTS (SELECT 1 FROM harvest_lots hl WHERE hl.product_image_id = a.id)`,
    );
  }
  if (hasUserAvatarCol) {
    extraChecks.push(
      `AND NOT EXISTS (SELECT 1 FROM users u WHERE u.avatar_id = a.id)`,
    );
  }
  if (hasNews) {
    extraChecks.push(
      `AND NOT EXISTS (
         SELECT 1 FROM news_articles na
         WHERE na.image_url LIKE '%' || a.public_token || '%'
            OR na.image_url = '/api/uploads/' || a.id::text
            OR na.content::text LIKE '%' || a.public_token || '%'
       )`,
    );
  }
  if (hasPesticidesImg) {
    extraChecks.push(
      `AND NOT EXISTS (
         SELECT 1 FROM pesticides ps
         WHERE ps.image_url LIKE '%' || a.public_token || '%'
            OR ps.image_url = '/api/uploads/' || a.id::text
       )`,
    );
  }
  if (hasFertilizers) {
    extraChecks.push(
      `AND NOT EXISTS (
         SELECT 1 FROM fertilizers fz
         WHERE fz.image_url LIKE '%' || a.public_token || '%'
            OR fz.image_url = '/api/uploads/' || a.id::text
       )`,
    );
  }
  if (hasVarieties) {
    extraChecks.push(
      `AND NOT EXISTS (
         SELECT 1 FROM varieties vr
         WHERE vr.image_url LIKE '%' || a.public_token || '%'
            OR vr.image_url = '/api/uploads/' || a.id::text
       )`,
    );
  }
  if (hasDiseasesImg) {
    extraChecks.push(
      `AND NOT EXISTS (
         SELECT 1 FROM diseases ds
         WHERE ds.image_url LIKE '%' || a.public_token || '%'
            OR ds.image_url = '/api/uploads/' || a.id::text
       )`,
    );
  }

  const { rows } = await db.query<{ id: number; storage_key: string }>(
    `DELETE FROM attachments a
      WHERE a.created_at < now() - ($1::int * interval '1 hour')
        AND NOT EXISTS (SELECT 1 FROM journal_entries je WHERE je.photo_id = a.id OR a.id = ANY(je.photo_ids))
        AND NOT EXISTS (SELECT 1 FROM spray_records sr WHERE sr.photo_id = a.id OR a.id = ANY(sr.photo_ids))
        AND NOT EXISTS (SELECT 1 FROM violations vl WHERE vl.farmer_response_photo_id = a.id OR a.id = ANY(vl.farmer_response_photo_ids))
        AND NOT EXISTS (SELECT 1 FROM harvest_declarations hd WHERE hd.photo_id = a.id)
        AND NOT EXISTS (SELECT 1 FROM farmer_stamps fs WHERE fs.photo_id = a.id)
        AND NOT EXISTS (SELECT 1 FROM lab_tests lt WHERE lt.scan_attachment_id = a.id)
        AND NOT EXISTS (SELECT 1 FROM inspection_minutes im WHERE im.photo_id = a.id OR a.id = ANY(im.photo_ids))
        AND NOT EXISTS (SELECT 1 FROM households hh WHERE hh.avatar_id = a.id)
        ${extraChecks.join("\n        ")}
        AND a.id IN (
          SELECT a2.id FROM attachments a2
          WHERE a2.created_at < now() - ($1::int * interval '1 hour')
          ORDER BY a2.id ASC
          LIMIT 100
        )
      RETURNING a.id, a.storage_key`,
    [safeHours],
  );

  for (const r of rows) {
    await unlink(resolveSafeAttachmentPath(root, r.storage_key)).catch(() => undefined);
  }
  if (rows.length > 0) {
    db.cache?.invalidateTags(["uploads"]);
  }
  return rows.length;
}

export async function ensureMultiPhotoSchema(db: DatabaseService): Promise<void> {
  await db.query(`
    DO $$
    BEGIN
      IF to_regclass('public.attachments') IS NOT NULL THEN
        ALTER TABLE attachments
          ADD COLUMN IF NOT EXISTS file_data BYTEA,
          ADD COLUMN IF NOT EXISTS sha256_hex TEXT;
        CREATE INDEX IF NOT EXISTS idx_attachments_owner_purpose_sha256
          ON attachments (owner_user_id, purpose, sha256_hex)
          WHERE sha256_hex IS NOT NULL;
      END IF;
      IF to_regclass('public.care_milestone_declarations') IS NOT NULL THEN
        ALTER TABLE care_milestone_declarations
          ADD COLUMN IF NOT EXISTS field_photo_ids BIGINT[] NOT NULL DEFAULT '{}'::bigint[],
          ADD COLUMN IF NOT EXISTS invoice_photo_ids BIGINT[] NOT NULL DEFAULT '{}'::bigint[],
          ADD COLUMN IF NOT EXISTS declared_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          ADD COLUMN IF NOT EXISTS declared_on DATE NOT NULL DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date,
          ADD COLUMN IF NOT EXISTS late_declaration_days INTEGER NOT NULL DEFAULT 0,
          ADD COLUMN IF NOT EXISTS late_reason TEXT;
      END IF;
      IF to_regclass('public.plot_care_plans') IS NOT NULL THEN
        ALTER TABLE plot_care_plans
          ADD COLUMN IF NOT EXISTS reminder_lead_days INTEGER NOT NULL DEFAULT 1,
          ADD COLUMN IF NOT EXISTS last_late_declaration_days INTEGER NOT NULL DEFAULT 0;
      END IF;
      IF to_regclass('public.care_protocol_alert_logs') IS NOT NULL THEN
        ALTER TABLE care_protocol_alert_logs DROP CONSTRAINT IF EXISTS care_protocol_alert_logs_alert_type_check;
        ALTER TABLE care_protocol_alert_logs
          ADD CONSTRAINT care_protocol_alert_logs_alert_type_check
          CHECK (alert_type IN ('due_soon', 'due_day_prompt', 'overdue_warning', 'overdue_critical', 'next_stage'));
      END IF;
      IF to_regclass('public.journal_entries') IS NOT NULL THEN
        ALTER TABLE journal_entries
          ADD COLUMN IF NOT EXISTS photo_ids BIGINT[] NOT NULL DEFAULT '{}'::bigint[];
      END IF;
      IF to_regclass('public.spray_records') IS NOT NULL THEN
        ALTER TABLE spray_records
          ADD COLUMN IF NOT EXISTS photo_id BIGINT REFERENCES attachments(id) ON DELETE SET NULL,
          ADD COLUMN IF NOT EXISTS photo_ids BIGINT[] NOT NULL DEFAULT '{}'::bigint[],
          ADD COLUMN IF NOT EXISTS note TEXT,
          ADD COLUMN IF NOT EXISTS recorded_by_role TEXT,
          ADD COLUMN IF NOT EXISTS created_by_user_id BIGINT REFERENCES users(id) ON DELETE SET NULL;
      END IF;
      IF to_regclass('public.violations') IS NOT NULL THEN
        ALTER TABLE violations
          ADD COLUMN IF NOT EXISTS farmer_response_photo_ids BIGINT[] NOT NULL DEFAULT '{}'::bigint[];
      END IF;
      IF to_regclass('public.inspection_minutes') IS NOT NULL THEN
        ALTER TABLE inspection_minutes
          ADD COLUMN IF NOT EXISTS photo_ids BIGINT[] NOT NULL DEFAULT '{}'::bigint[];
      END IF;
    END $$;
  `);
}
