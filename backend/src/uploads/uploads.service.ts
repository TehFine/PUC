import { Injectable, OnModuleDestroy, OnModuleInit, Optional } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { createHash } from "node:crypto";
import { constants as fsConstants } from "node:fs";
import { type FileHandle, mkdir, open as fsOpen, unlink, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { AuditService } from "../audit/audit.service";
import type { AuthUser } from "../auth/auth-user";
import { badRequest, notFound } from "../common/errors/app.exception";
import type { AppConfig } from "../config/configuration";
import { DatabaseService } from "../database/database.service";
import {
  assertAttachmentReadable,
  assertCanWritePurpose,
  assertUserHourlyUploadQuota,
  findOwnedAttachmentByHash,
  findPublicAttachmentByToken,
} from "./uploads-access.helper";
import {
  backfillLocalFilesToDb,
  buildAttachmentUrl,
  buildStorageKey,
  cleanupExpiredOrphanAttachmentsFlow,
  ensureHouseholdIdentityFileOnDisk,
  ensureMultiPhotoSchema,
  inspectIncomingFileTypeAndLimits,
  organizeLegacyAttachmentsFlow,
  performRehydrateFromDatabase,
  relocateSingleAttachmentToHousehold,
  resolveHouseholdStorageIdentity,
  resolveSafeAttachmentPath,
  sanitizeIncomingMediaBuffer,
  sanitizeOriginalFileName,
  writeDiskRecoveryMetadata,
} from "./uploads-media.helper";
import {
  ATTACHMENT_META_COLUMNS,
  MAX_VIDEO_DB_INLINE_BYTES,
  ORPHAN_SWEEP_INTERVAL_MS,
  PUBLIC_PURPOSES,
  UPLOAD_PURPOSES,
  type AttachmentRow,
  type OpenedAttachmentFile,
  type UploadedFileInput,
  type UploadPurpose,
} from "./uploads.types";

export {
  PUBLIC_PURPOSES,
  UPLOAD_PURPOSES,
  type AttachmentRow,
  type OpenedAttachmentFile,
  type UploadedFileInput,
  type UploadPurpose,
};

/**
 * Lưu tệp tải lên ra đĩa (thư mục UPLOAD_DIR) và ghi siêu dữ liệu vào bảng `attachments`.
 * Các nghiệp vụ khác chỉ lưu `attachments.id` và gọi `assertUsable` trước khi gắn tệp vào bản ghi.
 */
@Injectable()
export class UploadsService implements OnModuleInit, OnModuleDestroy {
  private readonly root: string;
  private readonly maxBytes: number;
  private readonly jwtSecret: string;
  private readonly rehydrating = new Map<number, Promise<boolean>>();
  private orphanTimer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly db: DatabaseService,
    config: ConfigService<AppConfig, true>,
    @Optional() private readonly audit?: AuditService,
  ) {
    const uploads = config.get("uploads", { infer: true });
    this.root = resolve(uploads.dir);
    this.maxBytes = uploads.maxBytes;
    this.jwtSecret = config.get("jwt", { infer: true }).accessSecret;
  }

  async onModuleInit() {
    await mkdir(this.root, { recursive: true });
    await ensureMultiPhotoSchema(this.db).catch(() => undefined);
    if (process.env.NODE_ENV !== "test") {
      void this.syncStructuredStorageInBackground().catch(() => undefined);
      this.orphanTimer = setInterval(() => {
        void this.cleanupExpiredOrphanAttachments(48).catch(() => undefined);
      }, ORPHAN_SWEEP_INTERVAL_MS);
      this.orphanTimer.unref?.();
    }
  }

  onModuleDestroy() {
    if (this.orphanTimer) {
      clearInterval(this.orphanTimer);
      this.orphanTimer = null;
    }
  }

  private async syncStructuredStorageInBackground(): Promise<void> {
    await backfillLocalFilesToDb(this.db, this.root).catch(() => undefined);
    await this.organizeLegacyAttachments().catch(() => undefined);
    await this.cleanupExpiredOrphanAttachments(48).catch(() => undefined);
  }

  get maxFileBytes() {
    return this.maxBytes;
  }

  /**
   * Kiểm tra nhanh bằng mã băm SHA-256 (chỉ trong phạm vi tệp do chính tài khoản hiện tại đã tải lên cùng `purpose`)
   * để điện thoại ở vùng rẫy sóng 2G/3G yếu không phải tải lại hàng trăm KB hoặc video nhiều MB khi lần gửi trước
   * đã tới máy chủ nhưng mất phản hồi chiều về.
   */
  async findOwnedByHash(
    user: AuthUser,
    purpose: UploadPurpose,
    sha256Raw: string | undefined,
    sizeBytes?: number,
  ) {
    return findOwnedAttachmentByHash(this.db, this.root, user, purpose, sha256Raw, sizeBytes);
  }

  async save(
    file: UploadedFileInput | undefined,
    purpose: UploadPurpose,
    user: AuthUser,
    expectedSha256?: string | string[],
  ) {
    if (!file?.buffer?.length) throw badRequest("Chưa chọn tệp để tải lên.");
    assertCanWritePurpose(purpose, user);

    let normalizedExpectedSha = "";
    if (expectedSha256 !== undefined) {
      if (Array.isArray(expectedSha256) || typeof expectedSha256 !== "string") {
        throw badRequest("Mã kiểm tra toàn vẹn ảnh SHA-256 không hợp lệ.");
      }
      normalizedExpectedSha = expectedSha256.trim().toLowerCase();
      if (!/^[0-9a-f]{64}$/.test(normalizedExpectedSha)) {
        throw badRequest("Mã kiểm tra toàn vẹn ảnh SHA-256 không hợp lệ.");
      }
    }

    const { type, isVideo, isImage, rawIncomingBytes } = inspectIncomingFileTypeAndLimits(
      file.buffer,
      purpose,
      this.maxBytes,
    );

    const rawSha256Hex = createHash("sha256").update(file.buffer).digest("hex");
    if (normalizedExpectedSha) {
      if (normalizedExpectedSha !== rawSha256Hex) {
        throw badRequest("Dữ liệu tệp tải lên bị gián đoạn do mạng yếu. Hệ thống sẽ tự động tải lại.");
      }
      const existing = await this.findOwnedByHash(user, purpose, rawSha256Hex, rawIncomingBytes);
      if (existing.found) {
        return {
          id: existing.id,
          url: existing.url,
          mimeType: existing.mimeType,
          sizeBytes: existing.sizeBytes,
          sha256: existing.sha256,
          deduplicated: true,
        };
      }
    }

    await assertUserHourlyUploadQuota(this.db, user.id);

    // Chặn cứng Pixel Bomb và bóc sạch 100% EXIF GPS nhà riêng / số sê-ri thiết bị khỏi mọi tệp ảnh trước khi ghi đĩa & CSDL
    const cleanBuffer = sanitizeIncomingMediaBuffer(file.buffer, type.mime, isImage);
    const actualBytes = cleanBuffer.byteLength;
    const storeInlineInDb =
      !isVideo ||
      actualBytes <= MAX_VIDEO_DB_INLINE_BYTES ||
      process.env.UPLOAD_STORE_VIDEO_IN_DB === "true";

    const now = new Date();
    const initialHouseholdId = user.role === "farmer" ? user.householdId : null;
    const hhIdentity =
      initialHouseholdId !== null ? await resolveHouseholdStorageIdentity(this.db, this.root, initialHouseholdId) : null;
    const key = buildStorageKey({
      purpose,
      ext: type.ext,
      recordedAt: now,
      ownerUserId: user.id,
      uploaderName: user.fullName || user.username,
      householdFolderKey: hhIdentity?.folderKey ?? null,
    });
    const path = this.pathOf(key);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, cleanBuffer, { flag: "wx" });

    try {
      const safeOriginalName = sanitizeOriginalFileName(file.originalname);
      const { rows } = await this.db.query<{ id: number; public_token: string }>(
        `INSERT INTO attachments (owner_user_id, household_id, purpose, storage_key, original_name, mime_type, size_bytes, file_data, sha256_hex)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id, public_token`,
        [
          user.id,
          initialHouseholdId,
          purpose,
          key,
          safeOriginalName,
          type.mime,
          actualBytes,
          storeInlineInDb ? cleanBuffer : null,
          rawSha256Hex,
        ],
      );
      const id = Number(rows[0].id);
      const publicToken = rows[0].public_token;
      await writeDiskRecoveryMetadata(this.db, this.root, {
        attachmentId: id,
        storageKey: key,
        purpose,
        mimeType: type.mime,
        sizeBytes: actualBytes,
        sha256: rawSha256Hex,
        originalName: safeOriginalName,
        hhIdentity,
        uploadedByUserId: user.id,
        uploadedByName: user.fullName || user.username || null,
        recordedAt: now,
      }).catch(() => undefined);
      if (this.audit) {
        const sizeKb = Math.max(1, Math.round(actualBytes / 1024));
        await this.audit.write(
          { user },
          {
            action: "Tải tệp",
            object: `Tệp đính kèm #${id}`,
            detail: `Đã lưu tệp minh chứng - Dung lượng: ${sizeKb} KB`,
          },
        );
      }
      return {
        id,
        url: this.urlOf(id, purpose, publicToken),
        mimeType: type.mime,
        sizeBytes: actualBytes,
        sha256: rawSha256Hex,
      };
    } catch (error) {
      await unlink(path).catch(() => undefined);
      throw error;
    }
  }

  /**
   * URL tải tệp: tệp công khai đi qua `/api/public/files/<public_token>`, còn lại qua `/api/uploads/<id>` (cần đăng nhập).
   */
  urlOf(id: number, purpose: UploadPurpose, publicToken?: string) {
    return buildAttachmentUrl(id, purpose, publicToken);
  }

  /**
   * Kiểm tra các tệp do chính người dùng này tải lên đúng mục đích, trước khi gắn vào một bản ghi nghiệp vụ.
   */
  async assertUsable(
    ids: number[] | undefined | null,
    user: AuthUser,
    purpose: UploadPurpose,
    householdId?: number | null,
    options?: { imagesOnly?: boolean },
  ): Promise<number[]> {
    const detailed = await this.assertUsableDetailed(ids, user, purpose, householdId, options);
    return detailed.ids;
  }

  /**
   * Kiểm tra danh sách tệp đính kèm theo đúng thứ tự người dùng chọn và xác định tệp đại diện chính
   * (ưu tiên ảnh chụp đầu tiên nếu danh sách có cả ảnh lẫn video ngắn).
   */
  async assertUsableDetailed(
    ids: number[] | undefined | null,
    user: AuthUser,
    purpose: UploadPurpose,
    householdId?: number | null,
    options?: { imagesOnly?: boolean; requireAtLeastOneImage?: boolean },
  ): Promise<{ ids: number[]; primaryId: number | null }> {
    const unique = [
      ...new Set(
        (ids ?? []).filter((id): id is number => id !== null && id !== undefined && Number.isInteger(id) && id > 0),
      ),
    ];
    if (unique.length === 0) return { ids: [], primaryId: null };
    const targetHouseholdId = householdId ?? user.householdId ?? null;
    const { rows } = await this.db.query<{
      id: string | number;
      mime_type: string;
      household_id: string | number | null;
      storage_key: string;
      original_name: string | null;
      size_bytes: number;
      sha256_hex: string | null;
      created_at: Date | string | null;
      owner_user_id: string | number | null;
    }>(
      `UPDATE attachments
       SET household_id = COALESCE(household_id, $4)
       WHERE id = ANY($1::bigint[])
         AND owner_user_id = $2
         AND purpose = $3
         AND (household_id IS NULL OR household_id IS NOT DISTINCT FROM $4::bigint)
       RETURNING id, mime_type, household_id, storage_key, original_name, size_bytes, sha256_hex, created_at, owner_user_id`,
      [unique, user.id, purpose, targetHouseholdId],
    );
    if (rows.length !== unique.length) throw badRequest("Tệp đính kèm không hợp lệ hoặc không thuộc về bạn.");
    const mimeById = new Map<number, string>(rows.map((r) => [Number(r.id), r.mime_type]));
    if (options?.imagesOnly && rows.some((r) => !r.mime_type.startsWith("image/"))) {
      throw badRequest("Mục này chỉ chấp nhận tệp hình ảnh chụp thực tế (JPG, PNG, WEBP).");
    }
    if (options?.requireAtLeastOneImage && !rows.some((r) => r.mime_type.startsWith("image/"))) {
      throw badRequest("Vui lòng đính kèm ít nhất 1 ảnh chụp hiện trường bên cạnh video.");
    }

    for (const row of rows) {
      const effHhId = row.household_id !== null ? Number(row.household_id) : null;
      if (effHhId !== null && !row.storage_key.startsWith("households/")) {
        await relocateSingleAttachmentToHousehold(
          {
            db: this.db,
            root: this.root,
            rehydrate: (attId, targetPath) => this.rehydrateFromDatabase(attId, targetPath),
          },
          {
            id: Number(row.id),
            householdId: effHhId,
            ownerUserId: row.owner_user_id !== null ? Number(row.owner_user_id) : user.id,
            uploaderName: user.fullName || user.username || null,
            purpose,
            oldStorageKey: row.storage_key,
            mimeType: row.mime_type,
            sizeBytes: Number(row.size_bytes),
            sha256Hex: row.sha256_hex,
            originalName: row.original_name,
            createdAt: row.created_at ? new Date(row.created_at) : new Date(),
          },
        ).catch(() => undefined);
      }
    }

    const firstImageId = unique.find((id) => (mimeById.get(id) ?? "").startsWith("image/"));
    return {
      ids: unique,
      primaryId: firstImageId ?? unique[0] ?? null,
    };
  }

  async find(id: number): Promise<AttachmentRow | null> {
    const queryOne = async () => {
      const { rows } = await this.db.query<AttachmentRow>(
        `SELECT ${ATTACHMENT_META_COLUMNS} FROM attachments WHERE id = $1`,
        [id],
      );
      return rows[0] ?? null;
    };
    if (!this.db.cache) return queryOne();
    return this.db.cache.getOrLoad(`uploads:id:${id}`, 60_000, ["uploads"], queryOne);
  }

  getVerifiedDiskSize(attachmentId: number): number | undefined {
    return this.db.cache?.get<number>(`uploads:disk-size:${attachmentId}`);
  }

  async findPublicByToken(token: string, user?: AuthUser): Promise<AttachmentRow | null> {
    return findPublicAttachmentByToken(this.db, this.jwtSecret, token, user);
  }

  async cleanupExpiredOrphanAttachments(maxAgeHours = 48): Promise<number> {
    return cleanupExpiredOrphanAttachmentsFlow(this.db, this.root, maxAgeHours);
  }

  async assertReadable(attachment: AttachmentRow, user: AuthUser | undefined) {
    return assertAttachmentReadable(this.db, attachment, user);
  }

  private rehydrateFromDatabase(attachmentId: number, targetPath: string): Promise<boolean> {
    const running = this.rehydrating.get(attachmentId);
    if (running) return running;
    const promise = performRehydrateFromDatabase(this.db, attachmentId, targetPath).finally(() => {
      if (this.rehydrating.get(attachmentId) === promise) {
        this.rehydrating.delete(attachmentId);
      }
    });
    this.rehydrating.set(attachmentId, promise);
    return promise;
  }

  /**
   * Mở tệp nguyên tử với cờ `O_NOFOLLOW` chống tấn công symlink/TOCTOU và lấy kích thước thật từ file descriptor.
   */
  async openFile(attachment: AttachmentRow): Promise<OpenedAttachmentFile> {
    let activeKey = attachment.storage_key;
    let path = this.pathOf(activeKey);
    const flags = fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0);
    let handle: FileHandle | undefined;
    try {
      handle = await fsOpen(path, flags);
    } catch {
      const fresh = await this.db
        .query<{ storage_key: string }>("SELECT storage_key FROM attachments WHERE id = $1 LIMIT 1", [attachment.id])
        .catch(() => ({ rows: [] as { storage_key: string }[] }));
      const latestKey = fresh.rows[0]?.storage_key;
      if (latestKey && latestKey !== activeKey) {
        activeKey = latestKey;
        path = this.pathOf(activeKey);
        this.db.cache?.invalidateTags(["uploads"]);
        try {
          handle = await fsOpen(path, flags);
        } catch {
          handle = undefined;
        }
      }
      if (!handle) {
        const restored = await this.rehydrateFromDatabase(attachment.id, path).catch(() => false);
        if (!restored) {
          throw notFound();
        }
        if (attachment.household_id !== null && activeKey.startsWith("households/")) {
          void ensureHouseholdIdentityFileOnDisk(this.db, this.root, Number(attachment.household_id)).catch(
            () => undefined,
          );
        }
        try {
          handle = await fsOpen(path, flags);
        } catch {
          throw notFound();
        }
      }
    }

    try {
      const st = await handle.stat();
      if (!st.isFile() || st.size <= 0) {
        await handle.close().catch(() => undefined);
        throw notFound();
      }
      this.db.cache?.set(`uploads:disk-size:${attachment.id}`, st.size, 60_000, ["uploads"]);
      let streamCreated = false;
      return {
        totalBytes: st.size,
        close: async () => {
          if (!streamCreated) {
            await handle.close().catch(() => undefined);
          }
        },
        createStream: (range?: { start: number; end: number }) => {
          streamCreated = true;
          const stream = handle.createReadStream(
            range ? { start: range.start, end: range.end, autoClose: true } : { autoClose: true },
          );
          stream.on("error", () => {
            void handle.close().catch(() => undefined);
          });
          return stream;
        },
      };
    } catch (err) {
      await handle.close().catch(() => undefined);
      throw err;
    }
  }

  async organizeLegacyAttachments(): Promise<{ migratedKeys: number; syncedFiles: number }> {
    return organizeLegacyAttachmentsFlow({
      db: this.db,
      root: this.root,
      rehydrate: (attId, targetPath) => this.rehydrateFromDatabase(attId, targetPath),
    });
  }

  private pathOf(key: string) {
    return resolveSafeAttachmentPath(this.root, key);
  }
}
