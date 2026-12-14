import { readdir, rm, unlink } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { PoolClient } from "pg";
import type { AuthUser } from "../../auth/auth-user";
import { badRequest } from "../../common/errors/app.exception";
import { hasPublicColumn, hasPublicTable } from "../../common/sql/schema-cache";
import { hasPlotsTable, syncHouseholdAndVillageStats } from "../../common/sql/stats-sync";
import type { DatabaseService } from "../../database/database.service";
import { pruneEmptyParentDirs, resolveSafeAttachmentPath } from "../../uploads/uploads-media.helper";
import { syncLotSupplyChainEventsHelper } from "../harvest/harvest-plan.helper";

export interface HouseholdPurgeSchemaFlags {
  hasPlots: boolean;
  hasPlotMeasurements: boolean;
  hasSignboards: boolean;
  hasQuotas: boolean;
  hasCarePlans: boolean;
  hasMilestones: boolean;
  hasMilestonePhotoArrays: boolean;
  hasCareAlertLogs: boolean;
  hasFieldGpsCheckins: boolean;
  hasApprovalAttachments: boolean;
  hasJournalPhotoIds: boolean;
  hasSprayPhotoIds: boolean;
  hasMinutePhotoIds: boolean;
  hasViolationPhotoIds: boolean;
  hasHouseholdAvatarId: boolean;
  hasUserAvatarId: boolean;
  hasVarietiesImg: boolean;
  hasFertilizersImg: boolean;
  hasPesticidesImg: boolean;
  hasNewsImg: boolean;
}

export interface HouseholdPurgeTxResult {
  oldVillageId?: number;
  hasPlots: boolean;
  deletedFarmerUserIds: number[];
  affectedLotIds: number[];
  deletedStorageKeys: string[];
  siblingAccountRequestLinks: string[];
}

export async function resolveHouseholdPurgeSchemaFlags(
  db: DatabaseService,
): Promise<HouseholdPurgeSchemaFlags> {
  const [
    hasPlots,
    hasPlotMeasurements,
    hasSignboards,
    hasQuotas,
    hasCarePlans,
    hasMilestones,
    hasMilestonePhotoArrays,
    hasCareAlertLogs,
    hasFieldGpsCheckins,
    hasApprovalAttachments,
    hasJournalPhotoIds,
    hasSprayPhotoIds,
    hasMinutePhotoIds,
    hasViolationPhotoIds,
    hasHouseholdAvatarId,
    hasUserAvatarId,
    hasVarietiesImg,
    hasFertilizersImg,
    hasPesticidesImg,
    hasNewsImg,
  ] = await Promise.all([
    hasPlotsTable(db),
    hasPublicTable(db, "plot_measurements"),
    hasPublicTable(db, "plot_signboard_tokens"),
    hasPublicTable(db, "plot_season_quotas"),
    hasPublicTable(db, "plot_care_plans"),
    hasPublicTable(db, "care_milestone_declarations"),
    hasPublicColumn(db, "care_milestone_declarations", "field_photo_ids"),
    hasPublicTable(db, "care_protocol_alert_logs"),
    hasPublicTable(db, "field_gps_checkins"),
    hasPublicTable(db, "approval_attachments"),
    hasPublicColumn(db, "journal_entries", "photo_ids"),
    hasPublicColumn(db, "spray_records", "photo_ids"),
    hasPublicColumn(db, "inspection_minutes", "photo_ids"),
    hasPublicColumn(db, "violations", "farmer_response_photo_ids"),
    hasPublicColumn(db, "households", "avatar_id"),
    hasPublicColumn(db, "users", "avatar_id"),
    hasPublicColumn(db, "varieties", "image_url"),
    hasPublicColumn(db, "fertilizers", "image_url"),
    hasPublicColumn(db, "pesticides", "image_url"),
    hasPublicColumn(db, "news_articles", "image_url"),
  ]);

  return {
    hasPlots,
    hasPlotMeasurements,
    hasSignboards,
    hasQuotas,
    hasCarePlans,
    hasMilestones,
    hasMilestonePhotoArrays,
    hasCareAlertLogs,
    hasFieldGpsCheckins,
    hasApprovalAttachments,
    hasJournalPhotoIds,
    hasSprayPhotoIds,
    hasMinutePhotoIds,
    hasViolationPhotoIds,
    hasHouseholdAvatarId,
    hasUserAvatarId,
    hasVarietiesImg,
    hasFertilizersImg,
    hasPesticidesImg,
    hasNewsImg,
  };
}

/**
 * Xóa vĩnh viễn toàn bộ dữ liệu thuộc về hộ thành viên trong cùng một giao dịch PostgreSQL
 * sau khi có sự đồng thuận phê duyệt chéo giữa Trưởng HTX (hoặc Quản trị viên) và Phó HTX.
 */
export async function executeHouseholdCascadePurgeInTx(
  client: PoolClient,
  params: {
    householdId: number;
    reviewer: AuthUser;
    reviewNote: string | null;
    flags: HouseholdPurgeSchemaFlags;
  },
): Promise<HouseholdPurgeTxResult> {
  const { householdId, reviewer, reviewNote, flags } = params;

  const hhSelectCols = flags.hasHouseholdAvatarId
    ? "id, village_id, avatar_id"
    : "id, village_id, NULL::bigint AS avatar_id";
  const hhRes = await client.query<{
    id: number;
    village_id: number | null;
    avatar_id: number | null;
  }>(`SELECT ${hhSelectCols} FROM households WHERE id = $1 FOR UPDATE`, [householdId]);

  const hh = hhRes.rows[0];
  if (!hh) {
    throw badRequest("Hồ sơ hộ nông dân cần xóa không còn tồn tại trên hệ thống.");
  }
  const oldVillageId = hh.village_id ? Number(hh.village_id) : undefined;

  const userSelectCols = flags.hasUserAvatarId
    ? "id, role, avatar_id"
    : "id, role, NULL::bigint AS avatar_id";
  const linkedUsers = await client.query<{
    id: number;
    role: string;
    avatar_id: number | null;
  }>(`SELECT ${userSelectCols} FROM users WHERE household_id = $1 FOR UPDATE`, [householdId]);

  const farmerUserIds = linkedUsers.rows
    .filter((u) => u.role === "farmer")
    .map((u) => Number(u.id));
  const nonFarmerUserIds = linkedUsers.rows
    .filter((u) => u.role !== "farmer")
    .map((u) => Number(u.id));

  const plotIds: number[] = [];
  const plotCodesSet = new Set<string>();

  if (flags.hasPlots) {
    const plotsRes = await client.query<{ id: number; norm_code: string | null }>(
      `SELECT id, NULLIF(upper(btrim(code)), '') AS norm_code
         FROM plots
        WHERE household_id = $1
        FOR UPDATE`,
      [householdId],
    );
    for (const r of plotsRes.rows) {
      plotIds.push(Number(r.id));
      if (r.norm_code) plotCodesSet.add(r.norm_code);
    }
  }

  if (flags.hasSignboards) {
    const sbRes = await client.query<{ norm_code: string | null }>(
      `SELECT DISTINCT NULLIF(upper(btrim(plot_code)), '') AS norm_code
         FROM plot_signboard_tokens
        WHERE household_id = $1`,
      [householdId],
    );
    for (const r of sbRes.rows) {
      if (r.norm_code) plotCodesSet.add(r.norm_code);
    }
  }

  if (flags.hasQuotas) {
    const qtRes = await client.query<{ norm_code: string | null }>(
      `SELECT DISTINCT NULLIF(upper(btrim(plot_code)), '') AS norm_code
         FROM plot_season_quotas
        WHERE household_id = $1`,
      [householdId],
    );
    for (const r of qtRes.rows) {
      if (r.norm_code) plotCodesSet.add(r.norm_code);
    }
  }

  if (flags.hasCarePlans) {
    const cpRes = await client.query<{ norm_code: string | null }>(
      `SELECT DISTINCT NULLIF(upper(btrim(plot_code)), '') AS norm_code
         FROM plot_care_plans
        WHERE household_id = $1`,
      [householdId],
    );
    for (const r of cpRes.rows) {
      if (r.norm_code) plotCodesSet.add(r.norm_code);
    }
  }

  const plotCodesUpper = Array.from(plotCodesSet);

  // Gom toàn bộ ID tệp đính kèm gắn với hồ sơ hộ và các bản ghi con trước khi xóa
  const attachmentIdSet = new Set<number>();
  if (hh.avatar_id) attachmentIdSet.add(Number(hh.avatar_id));
  for (const u of linkedUsers.rows) {
    if (u.role === "farmer" && u.avatar_id) {
      attachmentIdSet.add(Number(u.avatar_id));
    }
  }

  const attachmentUnionSql: string[] = [
    `SELECT id AS aid FROM attachments WHERE household_id = $1 OR (cardinality($2::bigint[]) > 0 AND owner_user_id = ANY($2::bigint[]))`,
    `SELECT photo_id AS aid FROM journal_entries WHERE household_id = $1 AND photo_id IS NOT NULL`,
    `SELECT photo_id AS aid FROM spray_records WHERE household_id = $1 AND photo_id IS NOT NULL`,
    `SELECT scan_attachment_id AS aid FROM lab_tests WHERE household_id = $1 AND scan_attachment_id IS NOT NULL`,
    `SELECT photo_id AS aid FROM farmer_stamps WHERE household_id = $1 AND photo_id IS NOT NULL`,
    `SELECT photo_id AS aid FROM harvest_declarations WHERE household_id = $1 AND photo_id IS NOT NULL`,
    `SELECT photo_id AS aid FROM inspection_minutes WHERE household_id = $1 AND photo_id IS NOT NULL`,
    `SELECT farmer_response_photo_id AS aid FROM violations WHERE household_id = $1 AND farmer_response_photo_id IS NOT NULL`,
  ];

  if (flags.hasJournalPhotoIds) {
    attachmentUnionSql.push(
      `SELECT unnest(photo_ids) AS aid FROM journal_entries WHERE household_id = $1 AND photo_ids IS NOT NULL`,
    );
  }
  if (flags.hasSprayPhotoIds) {
    attachmentUnionSql.push(
      `SELECT unnest(photo_ids) AS aid FROM spray_records WHERE household_id = $1 AND photo_ids IS NOT NULL`,
    );
  }
  if (flags.hasMinutePhotoIds) {
    attachmentUnionSql.push(
      `SELECT unnest(photo_ids) AS aid FROM inspection_minutes WHERE household_id = $1 AND photo_ids IS NOT NULL`,
    );
  }
  if (flags.hasViolationPhotoIds) {
    attachmentUnionSql.push(
      `SELECT unnest(farmer_response_photo_ids) AS aid FROM violations WHERE household_id = $1 AND farmer_response_photo_ids IS NOT NULL`,
    );
  }
  if (flags.hasMilestones) {
    attachmentUnionSql.push(
      `SELECT field_photo_id AS aid FROM care_milestone_declarations WHERE household_id = $1 AND field_photo_id IS NOT NULL`,
      `SELECT invoice_photo_id AS aid FROM care_milestone_declarations WHERE household_id = $1 AND invoice_photo_id IS NOT NULL`,
    );
    if (flags.hasMilestonePhotoArrays) {
      attachmentUnionSql.push(
        `SELECT unnest(field_photo_ids) AS aid FROM care_milestone_declarations WHERE household_id = $1 AND field_photo_ids IS NOT NULL`,
        `SELECT unnest(invoice_photo_ids) AS aid FROM care_milestone_declarations WHERE household_id = $1 AND invoice_photo_ids IS NOT NULL`,
      );
    }
  }
  if (flags.hasApprovalAttachments) {
    attachmentUnionSql.push(
      `SELECT aa.attachment_id AS aid
         FROM approval_attachments aa
         JOIN approvals ap ON ap.id = aa.approval_id
        WHERE ap.household_id = $1`,
    );
  }

  const candidateAttRes = await client.query<{ aid: number }>(
    `SELECT DISTINCT aid FROM (${attachmentUnionSql.join(" UNION ALL ")}) collected WHERE aid IS NOT NULL`,
    [householdId, farmerUserIds],
  );
  for (const r of candidateAttRes.rows) {
    const idNum = Number(r.aid);
    if (idNum > 0) attachmentIdSet.add(idNum);
  }
  const candidateAttachmentIds = Array.from(attachmentIdSet);

  let attachmentMetaRows: Array<{ id: number; storage_key: string }> = [];
  if (candidateAttachmentIds.length > 0) {
    const metaRes = await client.query<{ id: number; storage_key: string }>(
      `SELECT id, storage_key FROM attachments WHERE id = ANY($1::bigint[])`,
      [candidateAttachmentIds],
    );
    attachmentMetaRows = metaRes.rows;
  }

  // 1. Xóa nhật ký cảnh báo & mốc quy trình chăm sóc (giải phóng FK RESTRICT tới households & attachments)
  if (flags.hasCareAlertLogs) {
    if (flags.hasCarePlans) {
      await client.query(
        `DELETE FROM care_protocol_alert_logs
          WHERE plan_id IN (SELECT id FROM plot_care_plans WHERE household_id = $1)
             OR violation_id IN (SELECT id FROM violations WHERE household_id = $1)`,
        [householdId],
      );
    } else {
      await client.query(
        `DELETE FROM care_protocol_alert_logs
          WHERE violation_id IN (SELECT id FROM violations WHERE household_id = $1)`,
        [householdId],
      );
    }
  }
  if (flags.hasMilestones) {
    await client.query("DELETE FROM care_milestone_declarations WHERE household_id = $1", [householdId]);
  }
  if (flags.hasCarePlans) {
    await client.query(
      `DELETE FROM plot_care_plans
        WHERE household_id = $1
           OR (cardinality($2::text[]) > 0 AND upper(btrim(plot_code)) = ANY($2::text[]))`,
      [householdId, plotCodesUpper],
    );
  }

  // 2. Xóa tem trái, đợt cấp phát tem, khai báo thu hoạch và đóng góp lô thu hoạch
  await client.query("DELETE FROM farmer_stamps WHERE household_id = $1", [householdId]);
  await client.query(
    `DELETE FROM farmer_stamp_allocations
      WHERE household_id = $1
         OR (cardinality($2::bigint[]) > 0 AND plot_id = ANY($2::bigint[]))`,
    [householdId, plotIds],
  );
  await client.query("DELETE FROM harvest_declarations WHERE household_id = $1", [householdId]);

  const deletedContribs = await client.query<{ lot_id: number }>(
    "DELETE FROM harvest_contributions WHERE household_id = $1 RETURNING lot_id",
    [householdId],
  );
  const affectedLotIds = Array.from(
    new Set(deletedContribs.rows.map((r) => Number(r.lot_id)).filter((id) => id > 0)),
  );
  if (affectedLotIds.length > 0) {
    await client.query(
      `UPDATE harvest_lots hl
          SET household_count = COALESCE((
            SELECT count(DISTINCT hc.household_id)::int
              FROM harvest_contributions hc
             WHERE hc.lot_id = hl.id
          ), 0)
        WHERE hl.id = ANY($1::bigint[])`,
      [affectedLotIds],
    );
  }

  // 3. Xóa nhật ký canh tác, phun thuốc, kiểm nghiệm, biên bản, hồ sơ thẩm định, vi phạm và đăng ký tập huấn
  await client.query("DELETE FROM journal_entries WHERE household_id = $1", [householdId]);
  await client.query("DELETE FROM spray_records WHERE household_id = $1", [householdId]);
  await client.query("DELETE FROM lab_tests WHERE household_id = $1", [householdId]);
  await client.query("DELETE FROM inspection_minutes WHERE household_id = $1", [householdId]);
  if (flags.hasApprovalAttachments) {
    await client.query(
      "DELETE FROM approval_attachments WHERE approval_id IN (SELECT id FROM approvals WHERE household_id = $1)",
      [householdId],
    );
  }
  await client.query("DELETE FROM approvals WHERE household_id = $1", [householdId]);
  await client.query("DELETE FROM violations WHERE household_id = $1", [householdId]);
  await client.query(
    `DELETE FROM training_registrations
      WHERE household_id = $1
         OR (cardinality($2::bigint[]) > 0 AND user_id = ANY($2::bigint[]))`,
    [householdId, farmerUserIds],
  );

  // 4. Xóa hạn ngạch đầu vụ, biển QR đầu vườn, điểm đối chiếu GPS, đo đạc thực địa và thửa đất bản đồ
  if (flags.hasQuotas) {
    await client.query(
      `DELETE FROM plot_season_quotas
        WHERE household_id = $1
           OR (cardinality($2::text[]) > 0 AND upper(btrim(plot_code)) = ANY($2::text[]))`,
      [householdId, plotCodesUpper],
    );
  }
  if (flags.hasSignboards) {
    await client.query(
      `DELETE FROM plot_signboard_tokens
        WHERE household_id = $1
           OR (cardinality($2::text[]) > 0 AND upper(btrim(plot_code)) = ANY($2::text[]))`,
      [householdId, plotCodesUpper],
    );
  }
  if (flags.hasFieldGpsCheckins && (plotCodesUpper.length > 0 || farmerUserIds.length > 0)) {
    await client.query(
      `DELETE FROM field_gps_checkins
        WHERE (cardinality($1::text[]) > 0 AND upper(btrim(plot_code)) = ANY($1::text[]))
           OR (cardinality($2::bigint[]) > 0 AND user_id = ANY($2::bigint[]))`,
      [plotCodesUpper, farmerUserIds],
    );
  }
  if (flags.hasPlotMeasurements && (plotIds.length > 0 || plotCodesUpper.length > 0)) {
    await client.query(
      `DELETE FROM plot_measurements
        WHERE (cardinality($1::bigint[]) > 0 AND plot_id = ANY($1::bigint[]))
           OR (cardinality($2::text[]) > 0 AND upper(btrim(plot_code)) = ANY($2::text[]))`,
      [plotIds, plotCodesUpper],
    );
  }
  if (flags.hasPlots) {
    await client.query("DELETE FROM plots WHERE household_id = $1", [householdId]);
  }

  // 5. Xử lý tài khoản người dùng liên kết với hộ
  if (nonFarmerUserIds.length > 0) {
    await client.query("UPDATE users SET household_id = NULL WHERE id = ANY($1::bigint[])", [nonFarmerUserIds]);
  }

  const siblingAccountRequestLinks: string[] = [];
  if (farmerUserIds.length > 0) {
    const siblingReqs = await client.query<{ id: number }>(
      `UPDATE member_deletion_requests
          SET status = 'approved',
              reviewed_by = $2,
              reviewed_by_name = $3,
              review_note = COALESCE($4, 'Đồng bộ hoàn tất theo phê duyệt xóa hộ thành viên'),
              reviewed_at = now()
        WHERE target_type = 'account'
          AND target_id = ANY($1::bigint[])
          AND status = 'pending'
        RETURNING id`,
      [farmerUserIds, reviewer.id, reviewer.fullName, reviewNote],
    );
    for (const r of siblingReqs.rows) {
      siblingAccountRequestLinks.push(`/admin?section=system&sub=deletions&id=${r.id}`);
    }

    await client.query("DELETE FROM users WHERE id = ANY($1::bigint[]) AND role = 'farmer'", [farmerUserIds]);
  }

  // 6. Xóa bản ghi hộ thành viên gốc (tự động CASCADE các dòng attachments có household_id = $1)
  await client.query("DELETE FROM households WHERE id = $1", [householdId]);

  // 7. Dọn sạch các tệp đính kèm còn lại của hộ (trường hợp cán bộ tải hộ với attachments.household_id IS NULL)
  // nhưng tuyệt đối không xóa tệp đang được tham chiếu bởi bất kỳ bản ghi chung nào khác trên hệ thống
  if (candidateAttachmentIds.length > 0) {
    const sharedGuards: string[] = [
      `NOT EXISTS (SELECT 1 FROM harvest_lots hl WHERE hl.product_image_id = a.id)`,
      `NOT EXISTS (SELECT 1 FROM journal_entries je WHERE je.photo_id = a.id${flags.hasJournalPhotoIds ? " OR a.id = ANY(je.photo_ids)" : ""})`,
      `NOT EXISTS (SELECT 1 FROM spray_records sr WHERE sr.photo_id = a.id${flags.hasSprayPhotoIds ? " OR a.id = ANY(sr.photo_ids)" : ""})`,
      `NOT EXISTS (SELECT 1 FROM harvest_declarations hd WHERE hd.photo_id = a.id)`,
      `NOT EXISTS (SELECT 1 FROM farmer_stamps fs WHERE fs.photo_id = a.id)`,
      `NOT EXISTS (SELECT 1 FROM lab_tests lt WHERE lt.scan_attachment_id = a.id)`,
      `NOT EXISTS (SELECT 1 FROM inspection_minutes im WHERE im.photo_id = a.id${flags.hasMinutePhotoIds ? " OR a.id = ANY(im.photo_ids)" : ""})`,
      `NOT EXISTS (SELECT 1 FROM violations vl WHERE vl.farmer_response_photo_id = a.id${flags.hasViolationPhotoIds ? " OR a.id = ANY(vl.farmer_response_photo_ids)" : ""})`,
    ];
    if (flags.hasHouseholdAvatarId) {
      sharedGuards.push(`NOT EXISTS (SELECT 1 FROM households hh WHERE hh.avatar_id = a.id)`);
    }
    if (flags.hasUserAvatarId) {
      sharedGuards.push(`NOT EXISTS (SELECT 1 FROM users u WHERE u.avatar_id = a.id)`);
    }
    if (flags.hasMilestones) {
      sharedGuards.push(
        `NOT EXISTS (
          SELECT 1 FROM care_milestone_declarations cm
           WHERE cm.field_photo_id = a.id
              OR cm.invoice_photo_id = a.id
              ${flags.hasMilestonePhotoArrays ? "OR a.id = ANY(cm.field_photo_ids) OR a.id = ANY(cm.invoice_photo_ids)" : ""}
        )`,
      );
    }
    if (flags.hasApprovalAttachments) {
      sharedGuards.push(`NOT EXISTS (SELECT 1 FROM approval_attachments aa WHERE aa.attachment_id = a.id)`);
    }
    if (flags.hasNewsImg) {
      sharedGuards.push(
        `NOT EXISTS (
          SELECT 1 FROM news_articles na
           WHERE na.image_url LIKE '%' || a.public_token || '%'
              OR na.image_url = '/api/uploads/' || a.id::text
        )`,
      );
    }
    if (flags.hasVarietiesImg) {
      sharedGuards.push(
        `NOT EXISTS (
          SELECT 1 FROM varieties vr
           WHERE vr.image_url LIKE '%' || a.public_token || '%'
              OR vr.image_url = '/api/uploads/' || a.id::text
        )`,
      );
    }
    if (flags.hasFertilizersImg) {
      sharedGuards.push(
        `NOT EXISTS (
          SELECT 1 FROM fertilizers ft
           WHERE ft.image_url LIKE '%' || a.public_token || '%'
              OR ft.image_url = '/api/uploads/' || a.id::text
        )`,
      );
    }
    if (flags.hasPesticidesImg) {
      sharedGuards.push(
        `NOT EXISTS (
          SELECT 1 FROM pesticides ps
           WHERE ps.image_url LIKE '%' || a.public_token || '%'
              OR ps.image_url = '/api/uploads/' || a.id::text
        )`,
      );
    }

    await client.query(
      `DELETE FROM attachments a
        WHERE a.id = ANY($1::bigint[])
          AND ${sharedGuards.join("\n          AND ")}`,
      [candidateAttachmentIds],
    );
  }

  let deletedStorageKeys: string[] = [];
  if (attachmentMetaRows.length > 0) {
    const remainingRes = await client.query<{ id: number }>(
      `SELECT id FROM attachments WHERE id = ANY($1::bigint[])`,
      [attachmentMetaRows.map((r) => Number(r.id))],
    );
    const remainingIds = new Set(remainingRes.rows.map((r) => Number(r.id)));
    deletedStorageKeys = Array.from(
      new Set(
        attachmentMetaRows
          .filter((r) => !remainingIds.has(Number(r.id)) && Boolean(r.storage_key))
          .map((r) => r.storage_key),
      ),
    );
  }

  return {
    oldVillageId,
    hasPlots: flags.hasPlots,
    deletedFarmerUserIds: farmerUserIds,
    affectedLotIds,
    deletedStorageKeys,
    siblingAccountRequestLinks,
  };
}

/**
 * Đồng bộ thống kê thôn, sự kiện lô hàng và dọn sạch tệp/thư mục vật lý trên đĩa sau khi giao dịch xóa hộ COMMIT.
 */
export async function cleanupPurgedHouseholdSideEffects(
  db: DatabaseService,
  uploadRoot: string,
  householdId: number,
  result: HouseholdPurgeTxResult,
  actor: AuthUser,
): Promise<void> {
  await syncHouseholdAndVillageStats(db, {
    forceZeroVillageIds: result.oldVillageId ? [result.oldVillageId] : [],
    hasPlots: result.hasPlots,
  });

  if (result.affectedLotIds.length > 0) {
    await Promise.all(
      result.affectedLotIds.map((lotId) =>
        syncLotSupplyChainEventsHelper(db, lotId, actor).catch(() => undefined),
      ),
    );
  }

  if (result.deletedStorageKeys.length > 0) {
    const stillUsedRes = await db
      .query<{ storage_key: string }>(
        `SELECT DISTINCT storage_key FROM attachments WHERE storage_key = ANY($1::text[])`,
        [result.deletedStorageKeys],
      )
      .catch(() => ({ rows: [] as Array<{ storage_key: string }> }));
    const stillUsedKeys = new Set(stillUsedRes.rows.map((r) => r.storage_key));

    for (const key of result.deletedStorageKeys) {
      if (stillUsedKeys.has(key)) continue;
      try {
        const diskPath = resolveSafeAttachmentPath(uploadRoot, key);
        await unlink(diskPath).catch(() => undefined);
        await pruneEmptyParentDirs(uploadRoot, dirname(diskPath)).catch(() => undefined);
      } catch {
        // Bỏ qua nếu đường dẫn không còn trên đĩa
      }
    }
  }

  // Xóa luôn thư mục định danh riêng của hộ (`uploads/households/HO-xxxx_*`) nếu không còn tệp nào sử dụng
  const idPrefix = `HO-${String(Number(householdId)).padStart(4, "0")}`;
  const householdsRoot = join(uploadRoot, "households");
  const dirEntries = await readdir(householdsRoot).catch(() => [] as string[]);
  for (const entry of dirEntries) {
    if (entry !== idPrefix && !entry.startsWith(`${idPrefix}_`)) continue;
    const prefixPattern = `households/${entry}/%`;
    const activeInFolder = await db
      .query<{ exists: boolean }>(
        `SELECT EXISTS (SELECT 1 FROM attachments WHERE storage_key LIKE $1) AS exists`,
        [prefixPattern],
      )
      .catch(() => ({ rows: [{ exists: true }] }));
    if (!activeInFolder.rows[0]?.exists) {
      try {
        const folderPath = resolveSafeAttachmentPath(uploadRoot, `households/${entry}`);
        await rm(folderPath, { recursive: true, force: true }).catch(() => undefined);
      } catch {
        // Bỏ qua nếu thư mục đã được dọn trước đó
      }
    }
  }
}

