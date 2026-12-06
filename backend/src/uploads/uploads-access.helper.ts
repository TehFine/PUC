import { access } from "node:fs/promises";
import type { AuthUser } from "../auth/auth-user";
import { can } from "../auth/permissions";
import {
  isSignedTraceMediaToken,
  verifyTraceMediaToken,
  type VerifiedMediaTicket,
} from "../common/crypto/media-ticket";
import { isStaffInCuneCoopScope, isStaffInParcelScope } from "../common/crud/village-scope";
import { AppException, badRequest, forbidden, notFound } from "../common/errors/app.exception";
import { hasPublicColumn, hasPublicTable } from "../common/sql/schema-cache";
import type { DatabaseService } from "../database/database.service";
import { buildAttachmentUrl, resolveSafeAttachmentPath } from "./uploads-media.helper";
import {
  ATTACHMENT_META_COLUMNS,
  FARMER_PURPOSES,
  PURPOSE_RESOURCE,
  PURPOSE_WRITE_RESOURCE,
  STRICT_INTERNAL_PURPOSES,
  UPLOAD_PURPOSES,
  type AttachmentRow,
  type UploadPurpose,
} from "./uploads.types";

export function assertCanWritePurpose(purpose: UploadPurpose, user: AuthUser): void {
  if (!(UPLOAD_PURPOSES as readonly string[]).includes(purpose)) {
    throw badRequest("Mục đích tải tệp không hợp lệ.");
  }
  if (user.role === "farmer") {
    if (!FARMER_PURPOSES.has(purpose)) throw forbidden();
    if (user.householdId === null) {
      throw forbidden("Tài khoản chưa được liên kết với hộ nào. Vui lòng liên hệ cán bộ HTX.");
    }
    return;
  }
  if (purpose === "avatar") {
    return;
  }
  const resource = PURPOSE_WRITE_RESOURCE[purpose];
  if (!can(user.role, resource, "create") && !can(user.role, resource, "update")) {
    throw forbidden();
  }
}

export async function assertUserHourlyUploadQuota(db: DatabaseService, userId: number): Promise<void> {
  const maxCount = process.env.NODE_ENV === "test" ? 600 : 150;
  const maxBytesHour = (process.env.NODE_ENV === "test" ? 800 : 200) * 1024 * 1024;
  const { rows } = await db.query<{ cnt: number; total_bytes: string }>(
    `SELECT COUNT(*)::int AS cnt, COALESCE(SUM(size_bytes), 0)::text AS total_bytes
       FROM attachments
      WHERE owner_user_id = $1
        AND created_at > now() - interval '1 hour'`,
    [userId],
  );
  const cnt = Number(rows[0]?.cnt ?? 0);
  const bytes = Number(rows[0]?.total_bytes ?? 0);
  if (cnt >= maxCount || bytes >= maxBytesHour) {
    throw new AppException(
      429,
      "Tài khoản đã đạt giới hạn tải tệp trong giờ qua. Vui lòng lưu bản ghi hiện tại hoặc thử lại sau ít phút.",
      "UPLOAD_QUOTA_EXCEEDED",
    );
  }
}

export async function findOwnedAttachmentByHash(
  db: DatabaseService,
  root: string,
  user: AuthUser,
  purpose: UploadPurpose,
  sha256Raw: string | undefined,
  sizeBytes?: number,
): Promise<
  | { found: false }
  | { found: true; id: number; url: string; mimeType: string; sizeBytes: number; sha256: string }
> {
  assertCanWritePurpose(purpose, user);
  const normalizedSha = typeof sha256Raw === "string" ? sha256Raw.trim().toLowerCase() : "";
  if (!/^[0-9a-f]{64}$/.test(normalizedSha)) {
    throw badRequest("Mã kiểm tra toàn vẹn tệp (SHA-256) không hợp lệ.");
  }
  const params: unknown[] = [user.id, purpose, normalizedSha];
  let sizeClause = "";
  if (typeof sizeBytes === "number" && Number.isInteger(sizeBytes) && sizeBytes > 0) {
    // Sau khi máy chủ bóc EXIF, dung lượng lưu trữ có thể nhỏ hơn hoặc bằng kích thước gốc trên trình duyệt (+ tối đa 36 byte cờ xoay)
    params.push(sizeBytes + 64);
    sizeClause = ` AND size_bytes <= $${params.length}`;
  }

  let householdClause: string;
  if (user.role === "farmer") {
    if (user.householdId === null) {
      return { found: false };
    }
    params.push(user.householdId);
    householdClause = ` AND household_id = $${params.length}`;
  } else {
    householdClause = " AND household_id IS NULL";
  }

  const { rows } = await db.query<{
    id: number;
    public_token: string;
    mime_type: string;
    size_bytes: number;
    storage_key: string;
    has_db_data: boolean;
  }>(
    `SELECT id, public_token, mime_type, size_bytes, storage_key, (file_data IS NOT NULL) AS has_db_data
     FROM attachments
     WHERE owner_user_id = $1
       AND purpose = $2
       AND sha256_hex = $3${sizeClause}${householdClause}
     ORDER BY id DESC
     LIMIT 1`,
    params,
  );
  const existing = rows[0];
  if (!existing) return { found: false };
  if (!existing.has_db_data) {
    const diskExists = await access(resolveSafeAttachmentPath(root, existing.storage_key))
      .then(() => true)
      .catch(() => false);
    if (!diskExists) return { found: false };
  }

  const id = Number(existing.id);
  return {
    found: true,
    id,
    url: buildAttachmentUrl(id, purpose, existing.public_token),
    mimeType: existing.mime_type,
    sizeBytes: Number(existing.size_bytes),
    sha256: normalizedSha,
  };
}

export async function isTicketBindingStillActive(
  db: DatabaseService,
  ticket: VerifiedMediaTicket,
): Promise<boolean> {
  if (ticket.bindingKind === "pass") {
    if (!(await hasPublicTable(db, "field_audit_passes"))) return false;
    const res = await db.query<{ ok: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM field_audit_passes
         WHERE id = $1 AND status = 'active' AND expires_at > now()
       ) AS ok`,
      [ticket.bindingId],
    );
    return Boolean(res.rows[0]?.ok);
  }
  if (ticket.bindingKind === "grant") {
    if (!(await hasPublicTable(db, "trace_access_requests"))) return false;
    const res = await db.query<{ ok: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM trace_access_requests
         WHERE id = $1 AND status = 'approved' AND (expires_at IS NULL OR expires_at > now())
       ) AS ok`,
      [ticket.bindingId],
    );
    return Boolean(res.rows[0]?.ok);
  }
  if (ticket.bindingKind === "user") {
    const [hasLockedUntil, hasEnterprises, hasRefreshTokens] = await Promise.all([
      hasPublicColumn(db, "users", "locked_until"),
      hasPublicTable(db, "enterprises"),
      hasPublicTable(db, "refresh_tokens"),
    ]);
    const lockClause = hasLockedUntil
      ? "AND (u.locked_until IS NULL OR u.locked_until <= now())"
      : "";
    const entClause = hasEnterprises
      ? "AND (u.role <> 'enterprise' OR u.enterprise_id IS NULL OR EXISTS (SELECT 1 FROM enterprises e WHERE e.id = u.enterprise_id AND e.status = 'active'))"
      : "";
    const sessionClause = hasRefreshTokens
      ? "AND EXISTS (SELECT 1 FROM refresh_tokens rt WHERE rt.user_id = u.id AND rt.revoked_at IS NULL AND rt.expires_at > now())"
      : "";
    const res = await db.query<{ ok: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM users u
         WHERE u.id = $1
           AND u.status = 'active'
           ${lockClause}
           ${entClause}
           ${sessionClause}
       ) AS ok`,
      [ticket.bindingId],
    );
    return Boolean(res.rows[0]?.ok);
  }
  return false;
}

/**
 * Doanh nghiệp không được dò ID tuần tự để tải tệp nội bộ của hộ khác. Chỉ cho phép:
 * - Ảnh khai báo thu hoạch (`harvest`) của hộ, thửa đã đóng góp vào lô hàng thuộc chính doanh nghiệp.
 * - Bản scan kiểm nghiệm (`lab`) của phiếu đã xác thực, do hộ từng cung ứng vào lô hàng của doanh nghiệp.
 * Mọi mục đích khác (và tài khoản chưa gắn doanh nghiệp) đều bị từ chối.
 */
export async function isAttachmentReadableByEnterprise(
  db: DatabaseService,
  attachment: AttachmentRow,
  user: AuthUser,
): Promise<boolean> {
  const enterpriseId = user.enterpriseId ?? null;
  if (!enterpriseId) return false;
  if (attachment.purpose === "harvest") {
    const { rows } = await db.query(
      `SELECT 1
       FROM harvest_declarations d
       WHERE d.photo_id = $1
         AND EXISTS (
           SELECT 1
           FROM harvest_contributions hc
           JOIN harvest_lots hl ON hl.id = hc.lot_id
           WHERE hl.status <> 'revoked'
             AND hc.household_id = d.household_id
             AND hl.enterprise_id = $2
             AND (btrim(COALESCE(hc.plot_code, '')) = '' OR upper(btrim(hc.plot_code)) = upper(btrim(d.plot_code)))
         )
       LIMIT 1`,
      [attachment.id, enterpriseId],
    );
    return rows.length > 0;
  }
  if (attachment.purpose === "lab") {
    const { rows } = await db.query(
      `SELECT 1
       FROM lab_tests lt
       WHERE lt.scan_attachment_id = $1
         AND lt.record_status = 'verified'
         AND EXISTS (
           SELECT 1
           FROM harvest_contributions hc
           JOIN harvest_lots hl ON hl.id = hc.lot_id
           WHERE hl.status <> 'revoked'
             AND hc.household_id = lt.household_id
             AND hl.enterprise_id = $2
             AND (
               lt.plot_code IS NULL
               OR btrim(lt.plot_code) = ''
               OR btrim(COALESCE(hc.plot_code, '')) = ''
               OR upper(btrim(hc.plot_code)) = upper(btrim(lt.plot_code))
             )
         )
       LIMIT 1`,
      [attachment.id, enterpriseId],
    );
    return rows.length > 0;
  }
  return false;
}

/** Quyền xem tệp trên `/api/uploads/:id`: hộ dân cùng hộ; cán bộ đúng phân quyền & phạm vi địa bàn. */
export async function assertAttachmentReadable(
  db: DatabaseService,
  attachment: AttachmentRow,
  user: AuthUser | undefined,
): Promise<void> {
  if (attachment.purpose === "catalog") return;
  if (!user) throw notFound("Không tìm thấy tệp đính kèm.");
  if (attachment.owner_user_id !== null && Number(attachment.owner_user_id) === Number(user.id)) {
    return;
  }
  if (attachment.purpose === "news") {
    if (isStaffInCuneCoopScope(user, false) && can(user.role, "news", "read")) return;
    throw notFound("Không tìm thấy tệp đính kèm.");
  }
  if (user.role === "farmer") {
    if (
      (attachment.household_id !== null &&
        user.householdId !== null &&
        Number(attachment.household_id) === Number(user.householdId)) ||
      (attachment.household_id === null &&
        attachment.owner_user_id !== null &&
        Number(attachment.owner_user_id) === Number(user.id))
    ) {
      return;
    }
    throw notFound("Không tìm thấy tệp đính kèm.");
  }
  const requiredResource = PURPOSE_RESOURCE[attachment.purpose];
  if (requiredResource && !can(user.role, requiredResource, "read")) {
    throw notFound("Không tìm thấy tệp đính kèm.");
  }
  if (user.role === "enterprise") {
    if (!user.enterpriseId) throw notFound("Không tìm thấy tệp đính kèm.");
    const entRes = await db.query<{ active: boolean }>(
      "SELECT EXISTS (SELECT 1 FROM enterprises e WHERE e.id = $1 AND e.status = 'active') AS active",
      [user.enterpriseId],
    );
    if (!entRes.rows[0]?.active || !(await isAttachmentReadableByEnterprise(db, attachment, user))) {
      throw notFound("Không tìm thấy tệp đính kèm.");
    }
    return;
  }

  if (!isStaffInCuneCoopScope(user, true)) {
    throw notFound("Không tìm thấy tệp đính kèm.");
  }

  if (attachment.household_id === null) {
    if (attachment.owner_user_id !== null && Number(attachment.owner_user_id) === Number(user.id)) {
      return;
    }
    if (user.role === "village_officer" || !isStaffInCuneCoopScope(user, true)) {
      throw notFound("Không tìm thấy tệp đính kèm.");
    }
    const isCentralCune = isStaffInCuneCoopScope(user, false);
    if (isCentralCune && (user.role === "admin" || user.role === "htx_head" || user.role === "htx_deputy")) {
      return;
    }
    const [hasMinutePhotoIds, hasApprovalAtts] = await Promise.all([
      hasPublicColumn(db, "inspection_minutes", "photo_ids"),
      hasPublicTable(db, "approval_attachments"),
    ]);
    if (isCentralCune) {
      const centralCheck = await db.query<{ linked: boolean }>(
        `SELECT (
           EXISTS (SELECT 1 FROM lab_tests lt WHERE lt.scan_attachment_id = $1)
           ${hasApprovalAtts ? "OR EXISTS (SELECT 1 FROM approval_attachments aa WHERE aa.attachment_id = $1)" : ""}
         ) AS linked`,
        [attachment.id],
      );
      if (centralCheck.rows[0]?.linked) return;
    }
    const minutesRes = await db.query<{ village_id: number | null; village_name: string | null }>(
      `SELECT im.village_id, v.name AS village_name
       FROM inspection_minutes im
       LEFT JOIN villages v ON v.id = im.village_id
       WHERE ${
         hasMinutePhotoIds
           ? "(im.photo_id = $1 OR $1::bigint = ANY(im.photo_ids))"
           : "im.photo_id = $1"
       }`,
      [attachment.id],
    );
    const allowedByMinutes = minutesRes.rows.some((im) =>
      isStaffInParcelScope(user, { villageId: im.village_id, villageName: im.village_name }, null),
    );
    if (!allowedByMinutes) {
      throw notFound("Không tìm thấy tệp đính kèm.");
    }
    return;
  }

  const hhRes = await db.query<{ village_id: number | null; village_name: string | null }>(
    `SELECT h.village_id, v.name AS village_name
       FROM households h
       LEFT JOIN villages v ON v.id = h.village_id
      WHERE h.id = $1`,
    [attachment.household_id],
  );
  const hh = hhRes.rows[0];
  if (!hh) {
    throw notFound("Không tìm thấy tệp đính kèm.");
  }
  let officerVillageName: string | null = null;
  if (user.role === "village_officer" && user.villageId) {
    const vr = await db.query<{ name: string }>("SELECT name FROM villages WHERE id = $1", [user.villageId]);
    officerVillageName = vr.rows[0]?.name ?? null;
  }
  if (!isStaffInParcelScope(user, { villageId: hh.village_id, villageName: hh.village_name }, officerVillageName)) {
    throw notFound("Không tìm thấy tệp đính kèm.");
  }
}

export async function findPublicAttachmentByToken(
  db: DatabaseService,
  jwtSecret: string,
  token: string,
  user?: AuthUser,
): Promise<AttachmentRow | null> {
  let lookupToken = token;
  let verifiedTicket: VerifiedMediaTicket | null = null;

  if (isSignedTraceMediaToken(token)) {
    verifiedTicket = verifyTraceMediaToken(token, jwtSecret);
    if (!verifiedTicket) return null;
    const active = await isTicketBindingStillActive(db, verifiedTicket);
    if (!active) return null;
    lookupToken = verifiedTicket.publicToken;
  } else if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) {
    return null;
  }

  const queryPublic = async (): Promise<{
    attachment: AttachmentRow | null;
    publicEligible: boolean;
    traceTicketEligible: boolean;
  }> => {
    const { rows } = await db.query<AttachmentRow>(
      `SELECT ${ATTACHMENT_META_COLUMNS} FROM attachments WHERE public_token = $1 LIMIT 1`,
      [lookupToken],
    );
    const attachment = rows[0];
    if (!attachment) return { attachment: null, publicEligible: false, traceTicketEligible: false };
    if (STRICT_INTERNAL_PURPOSES.has(attachment.purpose)) {
      return { attachment: null, publicEligible: false, traceTicketEligible: false };
    }

    if (attachment.purpose === "harvest") {
      if (!attachment.mime_type.startsWith("image/")) {
        return { attachment: null, publicEligible: false, traceTicketEligible: false };
      }
      const hasLotProductCol = await hasPublicColumn(db, "harvest_lots", "product_image_id");
      if (!hasLotProductCol) {
        return { attachment: null, publicEligible: false, traceTicketEligible: false };
      }
      const lotImgCheck = await db.query<{ is_lot_product: boolean }>(
        `SELECT EXISTS (
           SELECT 1 FROM harvest_lots hl WHERE hl.product_image_id = $1
         ) AS is_lot_product`,
        [attachment.id],
      );
      if (!lotImgCheck.rows[0]?.is_lot_product) {
        return { attachment: null, publicEligible: false, traceTicketEligible: false };
      }
      return { attachment, publicEligible: true, traceTicketEligible: true };
    }

    if (attachment.purpose === "lab") {
      const labCheck = await db.query<{ has_verified: boolean }>(
        `SELECT EXISTS (
           SELECT 1 FROM lab_tests WHERE scan_attachment_id = $1 AND record_status = 'verified'
         ) AS has_verified`,
        [attachment.id],
      );
      if (!labCheck.rows[0]?.has_verified) {
        return { attachment: null, publicEligible: false, traceTicketEligible: false };
      }
      return { attachment, publicEligible: true, traceTicketEligible: true };
    }

    if (attachment.purpose === "journal") {
      const [hasMilestones, hasMilestoneFieldIds] = await Promise.all([
        hasPublicTable(db, "care_milestone_declarations"),
        hasPublicColumn(db, "care_milestone_declarations", "field_photo_ids"),
      ]);
      if (hasMilestones) {
        const invCheck = await db.query<{ is_invoice: boolean }>(
          `SELECT EXISTS (
             SELECT 1 FROM care_milestone_declarations cmd
             WHERE cmd.invoice_photo_id = $1 OR $1::bigint = ANY(cmd.invoice_photo_ids)
           ) AS is_invoice`,
          [attachment.id],
        );
        if (invCheck.rows[0]?.is_invoice) {
          return { attachment: null, publicEligible: false, traceTicketEligible: false };
        }
      }
      const milestoneFieldClause = hasMilestones
        ? hasMilestoneFieldIds
          ? `OR EXISTS (SELECT 1 FROM care_milestone_declarations cmd WHERE cmd.field_photo_id = $1 OR $1::bigint = ANY(cmd.field_photo_ids))`
          : `OR EXISTS (SELECT 1 FROM care_milestone_declarations cmd WHERE cmd.field_photo_id = $1)`
        : "";
      const linkedJournalCheck = await db.query<{ is_linked: boolean }>(
        `SELECT (
           EXISTS (SELECT 1 FROM journal_entries je WHERE je.photo_id = $1 OR $1::bigint = ANY(je.photo_ids))
           OR EXISTS (SELECT 1 FROM spray_records sr WHERE sr.photo_id = $1 OR $1::bigint = ANY(sr.photo_ids))
           ${milestoneFieldClause}
         ) AS is_linked`,
        [attachment.id],
      );
      if (!linkedJournalCheck.rows[0]?.is_linked) {
        return { attachment: null, publicEligible: false, traceTicketEligible: false };
      }
      // Không mở công khai vô điều kiện cho token trần: chỉ cho phép qua vé ký số ngắn hạn hoặc phiên đăng nhập hợp lệ
      return { attachment, publicEligible: false, traceTicketEligible: true };
    }

    if (attachment.purpose === "inspection") {
      const hasMinutePhotoIds = await hasPublicColumn(db, "inspection_minutes", "photo_ids");
      const inspCheck = await db.query<{ is_linked: boolean }>(
        hasMinutePhotoIds
          ? `SELECT EXISTS (
               SELECT 1 FROM inspection_minutes im WHERE im.photo_id = $1 OR $1::bigint = ANY(im.photo_ids)
             ) AS is_linked`
          : `SELECT EXISTS (
               SELECT 1 FROM inspection_minutes im WHERE im.photo_id = $1
             ) AS is_linked`,
        [attachment.id],
      );
      if (!inspCheck.rows[0]?.is_linked) {
        return { attachment: null, publicEligible: false, traceTicketEligible: false };
      }
      return { attachment, publicEligible: false, traceTicketEligible: true };
    }

    if (attachment.purpose === "avatar") {
      const [hasUserAvatarCol, hasUserAvatarConsentCol] = await Promise.all([
        hasPublicColumn(db, "users", "avatar_id"),
        hasPublicColumn(db, "users", "public_avatar_consent"),
      ]);
      const userCurrentClause = hasUserAvatarCol
        ? "OR EXISTS (SELECT 1 FROM users u WHERE u.avatar_id = $1 AND u.status = 'active')"
        : "";
      const userConsentClause =
        hasUserAvatarCol && hasUserAvatarConsentCol
          ? `OR EXISTS (
               SELECT 1 FROM users u
               WHERE u.avatar_id = $1
                 AND u.status = 'active'
                 AND u.household_id IS NULL
                 AND COALESCE(u.public_avatar_consent, false) = true
             )`
          : "";
      const avatarCheck = await db.query<{ is_current: boolean; is_consented: boolean }>(
        `SELECT (
                  EXISTS (SELECT 1 FROM households h WHERE h.avatar_id = $1)
                  ${userCurrentClause}
                ) AS is_current,
                (
                  EXISTS (
                    SELECT 1 FROM households h
                    WHERE h.avatar_id = $1
                      AND COALESCE(h.public_trace_consent, false) = true
                      AND h.status = 'qualified'
                  )
                  ${userConsentClause}
                ) AS is_consented`,
        [attachment.id],
      );
      if (!avatarCheck.rows[0]?.is_current) {
        return { attachment: null, publicEligible: false, traceTicketEligible: false };
      }
      const consented = Boolean(avatarCheck.rows[0]?.is_consented);
      return {
        attachment,
        publicEligible: consented,
        traceTicketEligible: true,
      };
    }

    if (attachment.purpose === "news") {
      const hasNews = await hasPublicTable(db, "news_articles");
      if (!hasNews) {
        return { attachment, publicEligible: false, traceTicketEligible: false };
      }
      const pubNews = await db.query<{ is_published: boolean }>(
        `SELECT EXISTS (
           SELECT 1 FROM news_articles na
           WHERE na.status = 'published'
             AND position($1 in COALESCE(na.image_url, '')) > 0
         ) AS is_published`,
        [attachment.public_token],
      );
      return {
        attachment,
        publicEligible: Boolean(pubNews.rows[0]?.is_published),
        traceTicketEligible: false,
      };
    }

    return { attachment, publicEligible: true, traceTicketEligible: true };
  };

  const resolved = db.cache
    ? await db.cache.getOrLoad(
        `uploads:pub:${lookupToken}`,
        60_000,
        ["uploads", "portal", "trace", "news"],
        queryPublic,
      )
    : await queryPublic();

  if (!resolved.attachment) return null;
  if (resolved.publicEligible) return resolved.attachment;
  if (verifiedTicket && resolved.traceTicketEligible) {
    return resolved.attachment;
  }
  if (!user) return null;
  try {
    await assertAttachmentReadable(db, resolved.attachment, user);
    return resolved.attachment;
  } catch {
    return null;
  }
}
