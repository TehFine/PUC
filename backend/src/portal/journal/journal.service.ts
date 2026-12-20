import { Injectable } from "@nestjs/common";
import { AuditService } from "../../audit/audit.service";
import type { AuthUser } from "../../auth/auth-user";
import { badRequest, forbidden, notFound } from "../../common/errors/app.exception";
import { attachmentUrlSql, attachmentUrlsSql, camelRow, camelRows, nowClockVn, todayVn } from "../../common/sql/rows";
import { DatabaseService } from "../../database/database.service";
import { NotificationsService } from "../../notifications/notifications.service";
import { UploadsService } from "../../uploads/uploads.service";
import { hasJournalSince, isJournalViolationSql, lastJournalOnSql } from "../../resources/shared/violation-evidence";
import { ADMIN_LINKS } from "../common/admin-links";
import { evaluateFieldEvidence } from "../common/field-evidence";
import { assertPlotOwned, type ClientContext, conflict, householdIdOf } from "../common/portal-context";
import type { CreatePortalJournalDto, UpdatePortalJournalDto, ViolationResponseDto } from "./journal.dto";

/** Người ghi của bản ghi do hộ tự tạo trên cổng hộ dân. */
export const FARMER_RECORDER = "Chủ hộ";

function shortFarmerName(raw: string | null | undefined, fallback: string): string {
  const base = (raw || fallback || "").trim();
  return base.replace(/^hộ\s+/i, "").trim() || base;
}

function diffCalendarDays(laterIso: string, earlierIso: string): number {
  const a = new Date(`${laterIso}T00:00:00Z`).getTime();
  const b = new Date(`${earlierIso}T00:00:00Z`).getTime();
  return Math.round((a - b) / 86_400_000);
}

const JOURNAL_COLUMNS = `j.id, j.entry_on, j.plot_code, j.activity, j.detail, j.recorder, j.has_photo,
  ${attachmentUrlSql("j.photo_id")} AS photo_url,
  ${attachmentUrlsSql("j.photo_ids", "j.photo_id")} AS photo_urls,
  j.latitude, j.longitude, j.gps_accuracy_m::float8 AS gps_accuracy_m, j.created_at,
  j.server_recorded_at,
  j.client_captured_at,
  to_char(j.server_recorded_at AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYY-MM-DD') AS declared_on,
  GREATEST(0, ((j.server_recorded_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date - j.entry_on))::int AS late_declaration_days,
  j.entry_delay_hours::float8 AS entry_delay_hours, j.is_late_entry, j.late_reason,
  j.record_hash, j.gps_verified, j.gps_distance_m::float8 AS gps_distance_m, j.capture_source,
  j.offline_queued, j.signboard_qr_verified, j.trust_level, j.trust_flags,
  j.verification_status, j.verified_at,
  j.updated_by_name, j.updated_by_role, j.updated_at, j.edit_count,
  (j.recorder = '${FARMER_RECORDER}' AND j.created_at > now() - interval '24 hours'
     AND EXISTS (SELECT 1 FROM attachments a WHERE a.id = j.photo_id AND a.household_id = j.household_id)
     AND NOT EXISTS (
       SELECT 1 FROM harvest_contributions hc
       JOIN harvest_lots hl ON hl.id = hc.lot_id
       WHERE hc.household_id = j.household_id
         AND hl.status IN ('in_transit', 'delivered', 'exported')
         AND (hc.plot_code IS NULL OR btrim(hc.plot_code) = '' OR j.plot_code IS NULL OR btrim(j.plot_code) = '' OR upper(btrim(hc.plot_code)) = upper(btrim(j.plot_code)))
         AND hl.created_at >= j.created_at
     )) AS can_delete`;

const VIOLATION_COLUMNS = `v.id, v.severity, v.title, v.detected_on, v.plot_code, v.description, v.status,
  v.farmer_response, v.farmer_response_at,
  ${attachmentUrlSql("v.farmer_response_photo_id")} AS farmer_response_photo_url,
  ${attachmentUrlsSql("v.farmer_response_photo_ids", "v.farmer_response_photo_id")} AS farmer_response_photo_urls,
  v.resolved_on, v.resolution_notes,
  ${isJournalViolationSql("v")} AS is_journal_violation, ${lastJournalOnSql("v")} AS last_journal_on`;

/** Nhật ký canh tác và cảnh báo/vi phạm của hộ. */
@Injectable()
export class JournalService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly uploads: UploadsService,
    private readonly notifications: NotificationsService,
  ) { }

  async list(user: AuthUser) {
    const { rows } = await this.db.query(
      `SELECT ${JOURNAL_COLUMNS} FROM journal_entries j
       WHERE j.household_id = $1 ORDER BY j.entry_on DESC, j.id DESC LIMIT 200`,
      [householdIdOf(user)],
    );
    return { data: camelRows(rows) };
  }

  async create(dto: CreatePortalJournalDto, user: AuthUser, context: ClientContext) {
    const householdId = householdIdOf(user);
    const today = todayVn();
    const entryOn = dto.entryOn ?? today;
    if (entryOn > today) {
      throw badRequest("Ngày thực hiện không được ở tương lai. Chỉ được ghi nhật ký sau khi đã thực hiện công việc tại vườn.");
    }
    const backdatedDays = diffCalendarDays(today, entryOn);
    if (backdatedDays > 7) {
      throw badRequest(
        "Không được ghi lùi nhật ký quá 7 ngày để đảm bảo tính minh bạch sổ cái vùng trồng. Vui lòng liên hệ cán bộ kỹ thuật xã để lập biên bản ghi nhận bổ sung.",
      );
    }
    if (backdatedDays > 2 && (!dto.lateReason || dto.lateReason.trim().length < 5)) {
      throw badRequest("Bản ghi khai báo chậm trên 2 ngày bắt buộc phải nêu rõ lý do ghi bổ sung.");
    }
    const plotCode = await assertPlotOwned(this.db, householdId, dto.plotCode);
    const rawPhotoIds = [
      ...(dto.photoIds ?? []),
      ...(dto.photoId ? [dto.photoId] : []),
    ];
    if (rawPhotoIds.length === 0) throw badRequest("Vui lòng chụp hoặc chọn ảnh thực địa.");
    const media = await this.uploads.assertUsableDetailed(rawPhotoIds, user, "journal", householdId);
    const photoId = media.primaryId;
    if (!photoId) throw badRequest("Vui lòng chụp hoặc chọn ảnh thực địa.");

    // Chống khai khống bằng ảnh chụp cũ hoặc dùng lại ảnh của bản ghi nhật ký khác
    const attMetaRes = await this.db.query<{ earliest_upload_on: string | null }>(
      `SELECT MIN(to_char(created_at AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYY-MM-DD')) AS earliest_upload_on
         FROM attachments
        WHERE id = ANY($1::bigint[])`,
      [media.ids],
    );
    const earliestUploadOn = attMetaRes.rows[0]?.earliest_upload_on;
    if (earliestUploadOn && entryOn > earliestUploadOn) {
      throw badRequest(
        "Ảnh hiện trường đã được chụp và tải lên trước ngày thực hiện đã chọn, không thể dùng để khai trước công việc chưa thực hiện.",
      );
    }
    const reusedPhotoRes = await this.db.query(
      `SELECT 1
         FROM journal_entries
        WHERE household_id = $1
          AND (photo_id = ANY($2::bigint[]) OR photo_ids && $2::bigint[])
        LIMIT 1`,
      [householdId, media.ids],
    );
    if ((reusedPhotoRes.rowCount ?? 0) > 0) {
      throw badRequest(
        "Ảnh hiện trường này đã được sử dụng cho một bản ghi nhật ký khác. Vui lòng chụp ảnh thực tế mới tại vườn.",
      );
    }

    const evidence = await evaluateFieldEvidence(this.db, user, {
      plotCode,
      activityDateIso: entryOn,
      todayVnIso: today,
      latitude: dto.latitude,
      longitude: dto.longitude,
      gpsAccuracyM: dto.gpsAccuracyM,
      captureSource: dto.captureSource ?? "camera",
      clientCapturedAt: dto.clientCapturedAt,
      timeAnchorToken: dto.timeAnchorToken,
      monotonicElapsedMs: dto.monotonicElapsedMs,
      offlineQueued: dto.offlineQueued,
      signboardQrToken: dto.signboardQrToken,
    });

    const inserted = await this.db.query<{ id: number }>(
      `INSERT INTO journal_entries
         (entry_on, household_id, plot_code, activity, detail, recorder, has_photo, photo_id, photo_ids,
          latitude, longitude, gps_accuracy_m, gps_verified, gps_distance_m, capture_source,
          client_captured_at, offline_queued, signboard_qr_verified, trust_level, trust_flags, late_reason)
       VALUES ($1, $2, $3, $4, $5, $6, true, $7, $8::bigint[], $9, $10, $11, $12, $13, $14, $15::timestamptz, $16, $17, $18, $19::text[], $20) RETURNING id`,
      [
        entryOn,
        householdId,
        plotCode,
        dto.activity,
        dto.detail ?? null,
        FARMER_RECORDER,
        photoId,
        media.ids,
        dto.latitude ?? null,
        dto.longitude ?? null,
        evidence.gpsAccuracyM,
        evidence.gpsCheck.verified,
        evidence.gpsCheck.distanceMeters,
        evidence.captureSource,
        evidence.clientCapturedAt,
        evidence.offlineQueued,
        evidence.signboardQrVerified,
        evidence.trustLevel,
        evidence.trustFlags,
        dto.lateReason ?? null,
      ],
    );
    const id = inserted.rows[0].id;

    // Tự động ghi nhận phản hồi khắc phục nếu hộ đang có cảnh báo chưa cập nhật nhật ký canh tác.
    // Chỉ áp dụng cho vi phạm cùng thửa (hoặc không gắn thửa) và khi ngày ghi không trước ngày phát hiện,
    // để một bản ghi cũ hoặc của thửa khác không bị tính là đã khắc phục.
    const autoNote = `Đã cập nhật nhật ký canh tác (${dto.activity} – Thửa ${plotCode}, ngày ${entryOn}).`;
    await this.db.query(
      `UPDATE violations v
       SET farmer_response = $2,
           farmer_response_at = now(),
           farmer_response_photo_id = COALESCE(farmer_response_photo_id, $3),
           farmer_response_photo_ids = CASE
             WHEN cardinality(v.farmer_response_photo_ids) > 0 THEN v.farmer_response_photo_ids
             ELSE $4::bigint[]
           END
       WHERE v.household_id = $1
         AND v.status = 'open'
         AND v.farmer_response IS NULL
         AND ${isJournalViolationSql("v")}
         AND (v.plot_code IS NULL OR v.plot_code = $5)
         AND v.detected_on <= $6::date`,
      [householdId, autoNote, photoId, media.ids, plotCode, entryOn],
    );

    if (backdatedDays >= 1) {
      const [ey, em, ed] = entryOn.split("-");
      const [ty, tm, td] = today.split("-");
      await this.notifications.notifyHousehold(householdId, {
        kind: "schedule",
        title: `Ghi nhận nhật ký khai báo chậm ${backdatedDays} ngày (Thửa ${plotCode})`,
        body: `Hệ thống đã lưu đồng thời ngày làm thực tế ${ed}/${em}/${ey} và thời điểm khai báo ${td}/${tm}/${ty}. Lần sau bạn vui lòng chụp ảnh và ghi nhật ký ngay trong ngày làm vườn.`,
        link: "/portal?tab=diary&sub=journal",
        mediaAttachmentIds: media.ids,
        mediaAttachmentId: photoId,
      });
    }

    await this.audit.write(
      { ip: context.ip, user },
      {
        action: "Hộ ghi nhật ký",
        object: `Nhật ký canh tác #${id}`,
        detail: `Công việc: ${dto.activity} - Mã thửa: ${plotCode} - Ngày thực hiện: ${entryOn} - Ngày khai báo: ${today} - Độ trễ khai báo: ${Math.max(0, backdatedDays)} ngày`,
      },
    );

    const hhRes = await this.db.query<{ name: string }>(
      "SELECT name FROM households WHERE id = $1",
      [householdId],
    );
    const farmerName = shortFarmerName(hhRes.rows[0]?.name, user.fullName);
    const [ey, em, ed] = entryOn.split("-");
    const clock = nowClockVn();
    const timeNote =
      entryOn === today
        ? `${ed}/${em}/${ey} ${clock.hm}`
        : `làm ${ed}/${em}/${ey}, cập nhật ${clock.dmyHm}`;
    await this.notifications.notifyOversightForHousehold(householdId, {
      kind: "protocol",
      title: `${farmerName} mới cập nhật nhật ký canh tác`,
      body: `${dto.activity}, thửa ${plotCode} (${timeNote})`,
      link: ADMIN_LINKS.journal,
      actorUserId: user.id,
      mediaAttachmentIds: media.ids,
      mediaAttachmentId: photoId,
    });

    const { rows } = await this.db.query(`SELECT ${JOURNAL_COLUMNS} FROM journal_entries j WHERE j.id = $1`, [id]);
    return camelRow(rows[0]);
  }

  /** Chỉ chính nông hộ được tự sửa nhật ký do hộ tạo trong vòng 24 giờ và trước khi niêm phong lô xuất khẩu. */
  async update(id: number, dto: UpdatePortalJournalDto, user: AuthUser, context: ClientContext) {
    const householdId = householdIdOf(user);
    const existingRes = await this.db.query<{
      entry_on: string;
      plot_code: string;
      activity: string;
      detail: string | null;
      recorder: string | null;
      photo_id: number | null;
      photo_ids: number[] | null;
      effective_recorded_at: string | null;
      late_reason: string | null;
      within_24h: boolean;
    }>(
      `SELECT j.entry_on::text AS entry_on,
              j.plot_code,
              j.activity,
              j.detail,
              j.recorder,
              j.photo_id,
              j.photo_ids,
              (CASE
                 WHEN j.server_recorded_at IS NOT NULL
                  AND j.created_at IS NOT NULL
                  AND j.created_at >= j.server_recorded_at
                  AND j.created_at < j.server_recorded_at + interval '1 second'
                 THEN j.created_at
                 ELSE COALESCE(j.server_recorded_at, j.created_at)
               END)::text AS effective_recorded_at,
              j.late_reason,
              (COALESCE(j.server_recorded_at, j.created_at) > now() - interval '24 hours') AS within_24h
         FROM journal_entries j
        WHERE j.id = $1 AND j.household_id = $2`,
      [id, householdId],
    );
    if (existingRes.rowCount === 0) {
      throw notFound("Không tìm thấy bản ghi nhật ký.");
    }
    const existing = existingRes.rows[0];
    if (existing.recorder !== FARMER_RECORDER) {
      throw forbidden("Chỉ chỉnh sửa được nhật ký do chính nông hộ tự ghi nhận.");
    }
    if (!existing.within_24h) {
      throw badRequest(
        "Bản ghi sổ cái đã quá thời hạn 24 giờ niêm phong hoặc đã gắn với lô xuất khẩu, không thể chỉnh sửa/xóa.",
      );
    }

    const today = todayVn();
    const nextEntryOn = dto.entryOn ?? existing.entry_on;
    if (nextEntryOn > today) {
      throw badRequest("Ngày thực hiện không được ở tương lai. Chỉ được ghi nhật ký sau khi đã thực hiện công việc tại vườn.");
    }
    const backdatedDays = diffCalendarDays(today, nextEntryOn);
    if (backdatedDays > 7) {
      throw badRequest("Không được ghi lùi nhật ký quá 7 ngày để đảm bảo tính minh bạch sổ cái vùng trồng.");
    }
    const nextLateReason = dto.lateReason !== undefined ? dto.lateReason : existing.late_reason;
    if (backdatedDays > 2 && (!nextLateReason || nextLateReason.trim().length < 5)) {
      throw badRequest("Bản ghi khai báo chậm trên 2 ngày bắt buộc phải nêu rõ lý do ghi bổ sung.");
    }

    const nextPlotCode =
      dto.plotCode !== undefined && dto.plotCode.trim()
        ? await assertPlotOwned(this.db, householdId, dto.plotCode)
        : existing.plot_code;
    const nextActivity =
      dto.activity !== undefined && dto.activity.trim() ? dto.activity.trim() : existing.activity;
    const nextDetail = dto.detail !== undefined ? dto.detail : existing.detail;

    const recIso = existing.effective_recorded_at;
    const exportLocked = await this.db.query(
      `SELECT 1
         FROM harvest_contributions hc
         JOIN harvest_lots hl ON hl.id = hc.lot_id
        WHERE hc.household_id = $1
          AND hl.status IN ('in_transit', 'delivered', 'exported')
          AND (
            hc.plot_code IS NULL
            OR btrim(hc.plot_code) = ''
            OR upper(hc.plot_code) = upper($2)
            OR upper(hc.plot_code) = upper($3)
          )
          AND ($4::timestamptz IS NULL OR hl.created_at >= $4::timestamptz)
        LIMIT 1`,
      [householdId, existing.plot_code.trim(), nextPlotCode.trim(), recIso],
    );
    if ((exportLocked.rowCount ?? 0) > 0) {
      throw badRequest("Bản ghi sổ cái đã gắn với lô xuất khẩu, không thể chỉnh sửa/xóa.");
    }

    let nextPhotoId = existing.photo_id;
    let nextPhotoIds = existing.photo_ids ?? (existing.photo_id ? [existing.photo_id] : []);
    const rawPhotoIds = [...(dto.photoIds ?? []), ...(dto.photoId ? [dto.photoId] : [])];
    if (rawPhotoIds.length > 0) {
      const media = await this.uploads.assertUsableDetailed(rawPhotoIds, user, "journal", householdId);
      if (!media.primaryId) throw badRequest("Vui lòng chụp hoặc chọn ảnh thực địa.");
      const reusedPhotoRes = await this.db.query(
        `SELECT 1
           FROM journal_entries
          WHERE household_id = $1
            AND id <> $2
            AND (photo_id = ANY($3::bigint[]) OR photo_ids && $3::bigint[])
          LIMIT 1`,
        [householdId, id, media.ids],
      );
      if ((reusedPhotoRes.rowCount ?? 0) > 0) {
        throw badRequest(
          "Ảnh hiện trường này đã được sử dụng cho một bản ghi nhật ký khác. Vui lòng chụp ảnh thực tế mới tại vườn.",
        );
      }
      nextPhotoId = media.primaryId;
      nextPhotoIds = media.ids;
    }

    await this.db.withActorTransaction(user, (client) =>
      client.query(
        `UPDATE journal_entries
            SET entry_on = $1,
                plot_code = $2,
                activity = $3,
                detail = $4,
                photo_id = $5,
                photo_ids = $6::bigint[],
                late_reason = $7,
                updated_by_user_id = $8,
                updated_by_name = $9,
                updated_by_role = 'farmer',
                updated_at = now(),
                edit_count = COALESCE(edit_count, 0) + 1
          WHERE id = $10 AND household_id = $11`,
        [
          nextEntryOn,
          nextPlotCode,
          nextActivity,
          nextDetail ?? null,
          nextPhotoId,
          nextPhotoIds,
          nextLateReason ?? null,
          user.id,
          user.fullName,
          id,
          householdId,
        ],
      ),
    );

    await this.audit.write(
      { ip: context.ip, user },
      {
        action: "Hộ tự chỉnh sửa nhật ký",
        object: `Nhật ký canh tác #${id}`,
        detail: `${nextActivity} - ${nextPlotCode}`,
      },
    );

    const { rows } = await this.db.query(`SELECT ${JOURNAL_COLUMNS} FROM journal_entries j WHERE j.id = $1`, [id]);
    return camelRow(rows[0]);
  }

  /** Chỉ xóa được bản ghi do chính hộ tạo trên cổng (người ghi "Chủ hộ", ảnh của hộ) trong vòng 24 giờ. */
  async remove(id: number, user: AuthUser, context: ClientContext) {
    const householdId = householdIdOf(user);
    const existingRes = await this.db.query<{
      plot_code: string | null;
      effective_recorded_at: string | null;
      can_delete: boolean;
    }>(
      `SELECT j.plot_code,
              (CASE
                 WHEN j.server_recorded_at IS NOT NULL
                  AND j.created_at IS NOT NULL
                  AND j.created_at >= j.server_recorded_at
                  AND j.created_at < j.server_recorded_at + interval '1 second'
                 THEN j.created_at
                 ELSE COALESCE(j.server_recorded_at, j.created_at)
               END)::text AS effective_recorded_at,
              (j.recorder = $3
               AND j.created_at > now() - interval '24 hours'
               AND EXISTS (SELECT 1 FROM attachments a WHERE a.id = j.photo_id AND a.household_id = j.household_id)) AS can_delete
       FROM journal_entries j
       WHERE j.id = $1 AND j.household_id = $2`,
      [id, householdId, FARMER_RECORDER],
    );
    if (existingRes.rowCount === 0) {
      throw notFound("Không tìm thấy bản ghi nhật ký.");
    }
    const existingRow = existingRes.rows[0];
    if (!existingRow.can_delete) {
      throw forbidden("Chỉ xóa được nhật ký do hộ tự ghi trong vòng 24 giờ.");
    }

    const existingPlot = (existingRow.plot_code ?? "").trim();
    const recIso = existingRow.effective_recorded_at;
    const exportLocked = await this.db.query(
      `SELECT 1
       FROM harvest_contributions hc
       JOIN harvest_lots hl ON hl.id = hc.lot_id
       WHERE hc.household_id = $1
         AND hl.status IN ('in_transit', 'delivered', 'exported')
         AND ($2 = '' OR hc.plot_code IS NULL OR btrim(hc.plot_code) = '' OR upper(hc.plot_code) = upper($2))
         AND ($3::timestamptz IS NULL OR hl.created_at >= $3::timestamptz)
       LIMIT 1`,
      [householdId, existingPlot, recIso],
    );
    if ((exportLocked.rowCount ?? 0) > 0) {
      throw forbidden("Bản ghi sổ cái đã gắn với lô xuất khẩu, không thể chỉnh sửa/xóa.");
    }

    const deleted = await this.db.withActorTransaction(user, (client) =>
      client.query<{ id: number; activity: string; plot_code: string }>(
        `DELETE FROM journal_entries j
         WHERE j.id = $1 AND j.household_id = $2 AND j.recorder = $3 AND j.created_at > now() - interval '24 hours'
           AND EXISTS (SELECT 1 FROM attachments a WHERE a.id = j.photo_id AND a.household_id = j.household_id)
         RETURNING j.id, j.activity, j.plot_code`,
        [id, householdId, FARMER_RECORDER],
      ),
    );
    if (deleted.rowCount === 0) {
      throw forbidden("Chỉ xóa được nhật ký do hộ tự ghi trong vòng 24 giờ.");
    }
    const row = deleted.rows[0];

    await this.db.query(
      `UPDATE violations v
       SET farmer_response = NULL,
           farmer_response_at = NULL,
           farmer_response_photo_id = NULL,
           farmer_response_photo_ids = '{}'::bigint[]
       WHERE v.household_id = $1
         AND v.status = 'open'
         AND v.farmer_response IS NOT NULL
         AND ${isJournalViolationSql("v")}
         AND NOT EXISTS (
           SELECT 1 FROM journal_entries je
           WHERE je.household_id = v.household_id
             AND je.entry_on >= v.detected_on
             AND (v.plot_code IS NULL OR upper(je.plot_code) = upper(v.plot_code))
         )`,
      [householdId],
    );

    await this.audit.write(
      { ip: context.ip, user },
      { action: "Hộ xóa nhật ký", object: `Nhật ký canh tác #${row.id}`, detail: `${row.activity} - ${row.plot_code}` },
    );

    const hhRes = await this.db.query<{ name: string }>(
      "SELECT name FROM households WHERE id = $1",
      [householdId],
    );
    const farmerName = shortFarmerName(hhRes.rows[0]?.name, user.fullName);
    await this.notifications.notifyOversightForHousehold(householdId, {
      kind: "protocol",
      title: `${farmerName} vừa xóa nhật ký canh tác`,
      body: `${row.activity}, thửa ${row.plot_code}`,
      link: ADMIN_LINKS.journal,
    });
    return { ok: true };
  }

  async violations(user: AuthUser) {
    const { rows } = await this.db.query(
      `SELECT ${VIOLATION_COLUMNS} FROM violations v
       WHERE v.household_id = $1 ORDER BY v.detected_on DESC, v.id DESC LIMIT 100`,
      [householdIdOf(user)],
    );
    return { data: camelRows(rows) };
  }

  /** Hộ phản hồi (báo đã khắc phục) một cảnh báo / vi phạm còn mở tại mục Nhật ký. */
  async respond(id: number, dto: ViolationResponseDto, user: AuthUser, context: ClientContext) {
    const householdId = householdIdOf(user);

    // Kiểm tra trước khi nhận phản hồi: vi phạm phải còn mở; với vi phạm "chưa cập nhật nhật ký",
    // hộ phải thực sự đã ghi nhật ký mới (đúng thửa) kể từ ngày phát hiện — không chỉ bấm "đã khắc phục".
    const current = await this.db.query<{
      status: string;
      detected_on: string;
      plot_code: string | null;
      is_journal: boolean;
      last_journal_on: string | null;
    }>(
      `SELECT v.status, v.detected_on, v.plot_code,
              ${isJournalViolationSql("v")} AS is_journal,
              ${lastJournalOnSql("v")} AS last_journal_on
       FROM violations v
       WHERE v.id = $1 AND v.household_id = $2`,
      [id, householdId],
    );
    const violationRow = current.rows[0];
    if (!violationRow) throw notFound("Không tìm thấy vi phạm.");
    if (violationRow.status !== "open") throw conflict("Vi phạm đã được đóng, không thể gửi phản hồi.");
    if (violationRow.is_journal && !hasJournalSince(violationRow.last_journal_on, violationRow.detected_on)) {
      const [y, m, d] = violationRow.detected_on.split("-");
      const plot = violationRow.plot_code ? ` cho thửa ${violationRow.plot_code}` : "";
      throw conflict(
        `Chưa có nhật ký mới${plot} kể từ ngày phát hiện vi phạm (${d}/${m}/${y}). ` +
        "Vui lòng ghi nhật ký kèm ảnh thực địa trước khi báo đã khắc phục.",
      );
    }

    const rawRespIds = [
      ...(dto.photoIds ?? []),
      ...(dto.photoId ? [dto.photoId] : []),
    ];
    const respMedia = await this.uploads.assertUsableDetailed(rawRespIds, user, "violation", householdId);

    const updated = await this.db.query<{ id: number; title: string }>(
      `UPDATE violations
       SET farmer_response = $3,
           farmer_response_at = now(),
           farmer_response_photo_id = $4,
           farmer_response_photo_ids = $5::bigint[]
       WHERE id = $1 AND household_id = $2 AND status = 'open'
       RETURNING id, title`,
      [id, householdId, dto.note, respMedia.primaryId, respMedia.ids],
    );
    if (updated.rowCount === 0) {
      const exists = await this.db.query("SELECT 1 FROM violations WHERE id = $1 AND household_id = $2", [id, householdId]);
      if (exists.rowCount === 0) throw notFound("Không tìm thấy vi phạm.");
      throw conflict("Vi phạm đã được đóng, không thể gửi phản hồi.");
    }
    const violation = updated.rows[0];

    await this.audit.write(
      { ip: context.ip, user },
      { action: "Hộ phản hồi vi phạm", object: `Vi phạm #${violation.id}`, detail: dto.note.slice(0, 200) },
    );
    await this.notifications.notifyOversightForHousehold(
      householdId,
      {
        kind: "violation",
        title: `Hộ ${user.fullName} đã phản hồi vi phạm`,
        body: `${violation.title}: ${dto.note.slice(0, 200)}`,
        link: ADMIN_LINKS.violations,
        actorUserId: user.id,
        mediaAttachmentIds: respMedia.ids,
        mediaAttachmentId: respMedia.primaryId,
      },
      { excludeUserId: user.id },
    );

    const { rows } = await this.db.query(`SELECT ${VIOLATION_COLUMNS} FROM violations v WHERE v.id = $1`, [id]);
    return camelRow(rows[0]);
  }
}
