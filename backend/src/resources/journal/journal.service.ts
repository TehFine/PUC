import { Injectable } from "@nestjs/common";
import type { AuthUser } from "../../auth/auth-user";
import { AuditService } from "../../audit/audit.service";
import { BaseCrudService, type WriteContext } from "../../common/crud/base-crud.service";
import { assertHouseholdInScope, isStaffInCuneCoopScope, villageScope } from "../../common/crud/village-scope";
import { badRequest, forbidden, notFound } from "../../common/errors/app.exception";
import { attachmentUrlSql, attachmentUrlsSql, camelRow, camelRows, nowClockVn, publicAttachmentUrlSql, todayVn } from "../../common/sql/rows";
import { DatabaseService } from "../../database/database.service";
import { NotificationsService } from "../../notifications/notifications.service";
import { assertPlotOwned } from "../../portal/common/portal-context";
import { UploadsService } from "../../uploads/uploads.service";
import { can } from "../../auth/permissions";
import { diaryEventsSql } from "../../common/sql/diary";
import { hasPublicTable } from "../../common/sql/schema-cache";
import { SPRAY_FIELDS } from "../spray/spray-fields";
import type { DiaryQueryDto, VerifyJournalDto } from "./journal.dto";

const DIARY_VERIFIER_ROLES: ReadonlySet<string> = new Set([
  "admin",
  "htx_head",
  "htx_deputy",
  "support_specialist",
  "htx_officer",
  "inspector",
]);

const STAFF_ROLE_LABELS: Record<string, string> = {
  admin: "Quản trị viên",
  htx_head: "Trưởng HTX",
  htx_deputy: "Phó HTX",
  support_specialist: "Chuyên viên hỗ trợ hệ thống",
  htx_officer: "Cán bộ HTX",
  inspector: "Cán bộ kiểm tra",
  village_officer: "Cán bộ thôn",
  enterprise: "Doanh nghiệp",
  farmer: "Chủ hộ",
};

@Injectable()
export class JournalService extends BaseCrudService {
  constructor(
    db: DatabaseService,
    audit: AuditService,
    private readonly uploads: UploadsService,
    private readonly notifications: NotificationsService,
  ) {
    super(db, audit, {
      resource: "journal",
      label: "Nhật ký canh tác",
      table: "journal_entries",
      fields: `t.id, t.entry_on, t.household_id, h.name AS household_name,
      ${publicAttachmentUrlSql("h.avatar_id")} AS household_avatar_url, t.plot_code,
      t.activity, t.detail, t.recorder, t.has_photo, t.photo_id, t.photo_ids,
      ${attachmentUrlSql("t.photo_id")} AS photo_url,
      ${attachmentUrlsSql("t.photo_ids", "t.photo_id")} AS photo_urls,
      t.latitude, t.longitude, t.gps_accuracy_m::float8 AS gps_accuracy_m,
      t.server_recorded_at,
      t.client_captured_at,
      to_char(t.server_recorded_at AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYY-MM-DD') AS declared_on,
      GREATEST(0, ((t.server_recorded_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date - t.entry_on))::int AS late_declaration_days,
      t.entry_delay_hours::float8 AS entry_delay_hours,
      t.is_late_entry, t.late_reason, t.record_hash, t.gps_verified, t.gps_distance_m::float8 AS gps_distance_m,
      t.capture_source, t.offline_queued, t.signboard_qr_verified, t.trust_level, t.trust_flags,
      t.verification_status, t.verified_by_user_id, t.verified_by_name, t.verified_at,
      t.updated_by_user_id, t.updated_by_name, t.updated_by_role, t.updated_at, t.edit_count`,
      from: `journal_entries t JOIN households h ON h.id = t.household_id`,
      orderBy:
        "GREATEST(t.entry_on, COALESCE((t.server_recorded_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date, t.entry_on)) DESC, COALESCE(t.server_recorded_at, t.entry_on::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh') DESC, t.id DESC",
      search: ["h.name", "t.plot_code", "t.activity", "t.detail", "t.late_reason", "to_char(t.entry_on, 'DD/MM/YYYY')", "t.updated_by_name"],
      filters: { householdId: "t.household_id", activity: "t.activity" },
      scope: villageScope("h.village_id"),
      virtual: ["_notifyHouseholdEdit", "_notifyJournalChange"],
    });
  }

  /** Phân trang theo lần khai báo, giữ chi tiết phun liên kết để cán bộ vẫn có thể xác minh. */
  async diary(user: AuthUser, { page, pageSize, householdId, q }: DiaryQueryDto) {
    if (!can(user.role, "journal", "read") || !can(user.role, "spray", "read")) {
      throw forbidden("Bạn không có quyền xem nhật ký nông hộ.");
    }
    const hasCare = await hasPublicTable(this.db, "care_milestone_declarations");
    const params: unknown[] = [pageSize, (page - 1) * pageSize];
    const conditions = [villageScope("h.village_id")(user, params) || "true"];
    if (householdId) conditions.push(`e.household_id = $${params.push(householdId)}`);
    const sprayIds = hasCare ? `CASE WHEN e.kind = 'journal' THEN ARRAY(
      SELECT m.spray_record_id FROM care_milestone_declarations m
      WHERE m.household_id = e.household_id AND m.journal_entry_id = e.id AND m.spray_record_id IS NOT NULL
    ) WHEN e.kind = 'spray' THEN ARRAY[e.id] ELSE '{}'::bigint[] END` : "ARRAY[e.id]";
    const sprayMatch = `t.household_id = e.household_id AND t.id = ANY(${sprayIds})${hasCare ? "" : " AND e.kind = 'spray'"}`;
    if (q?.trim()) {
      params.push(`%${q.trim().replace(/[\\%_]/g, "\\$&")}%`);
      const match = `ILIKE $${params.length}`;
      conditions.push(`(h.name ${match} OR to_char(e.entry_on, 'DD/MM/YYYY') ${match}
        OR (e.kind = 'journal' AND EXISTS (
          SELECT 1 FROM journal_entries j WHERE j.id = e.id AND
            concat_ws(' ', j.plot_code, j.activity, j.detail, j.late_reason, j.updated_by_name) ${match}))
        OR EXISTS (SELECT 1 FROM spray_records t JOIN pesticides p ON p.id = t.pesticide_id
          WHERE ${sprayMatch} AND concat_ws(' ', t.plot_code, p.name, t.source, t.note, t.late_reason, t.updated_by_name) ${match})
        ${hasCare ? `OR (e.kind = 'care' AND EXISTS (
          SELECT 1 FROM care_milestone_declarations c WHERE c.id = e.id AND
            concat_ws(' ', 'Chăm sóc vườn', c.plot_code, c.milestone_code, c.actual_tree_state, c.actual_dosage, c.farmer_note) ${match}))` : ""}
      )`);
    }
    const { rows } = await this.db.query<{
      total: number; kind: string | null; ledger_day: string;
      entry: Record<string, unknown> | null; sprays: Record<string, unknown>[];
    }>(
      `WITH events AS (
         SELECT e.*, greatest(e.entry_on, (e.recorded_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date) AS ledger_day
         FROM (${diaryEventsSql(hasCare)}) e JOIN households h ON h.id = e.household_id
         WHERE ${conditions.join(" AND ")}
       ), entries AS (SELECT * FROM events ORDER BY ledger_day DESC, recorded_at DESC, id DESC, kind LIMIT $1 OFFSET $2)
       SELECT counts.total, e.kind, e.ledger_day,
         CASE WHEN e.kind = 'journal' THEN (
           SELECT row_to_json(diary_row) FROM (SELECT ${this.config.fields}
             FROM journal_entries t WHERE t.id = e.id AND t.household_id = h.id) diary_row
         )
         ${hasCare ? `WHEN e.kind = 'care' THEN (
           SELECT row_to_json(diary_row) FROM (
             SELECT c.id, c.performed_on AS entry_on, c.household_id, h.name AS household_name,
                    ${publicAttachmentUrlSql("h.avatar_id")} AS household_avatar_url, c.plot_code,
                    'Chăm sóc vườn' AS activity, h.name AS recorder, c.gps_verified, c.gps_distance_m::float8 AS gps_distance_m,
                    c.latitude::float8 AS latitude, c.longitude::float8 AS longitude,
                    greatest(0, e.ledger_day - c.performed_on) AS late_declaration_days,
                    concat_ws(', ', c.milestone_code, c.actual_tree_state, c.actual_dosage, NULLIF(c.farmer_note, '')) AS detail,
                    e.recorded_at AS server_recorded_at, c.field_photo_id IS NOT NULL AS has_photo,
                    ${attachmentUrlsSql("c.field_photo_ids", "c.field_photo_id")} AS photo_urls
             FROM care_milestone_declarations c WHERE c.id = e.id AND c.household_id = h.id
           ) diary_row
         )` : ""} END AS entry,
         ARRAY(SELECT row_to_json(diary_row) FROM (
           SELECT ${SPRAY_FIELDS} FROM spray_records t JOIN pesticides p ON p.id = t.pesticide_id
           WHERE ${sprayMatch} ORDER BY t.id
         ) diary_row) AS sprays
       FROM (SELECT count(*)::int AS total FROM events) counts
       LEFT JOIN entries e ON true LEFT JOIN households h ON h.id = e.household_id
       ORDER BY e.ledger_day DESC, e.recorded_at DESC, e.id DESC, e.kind`,
      params,
    );
    const data = rows.filter((r) => r.kind).map((r) => ({
      kind: r.kind, date: r.ledger_day, entry: r.entry ? camelRow(r.entry) : null, sprays: camelRows(r.sprays),
    }));
    return { data, total: rows[0].total, page, pageSize };
  }

  protected override auditAction(method: "POST" | "PATCH"): string | undefined {
    return method === "PATCH" ? "Chỉnh sửa nhật ký" : undefined;
  }

  protected override async prepare(input: Record<string, unknown>, context: WriteContext) {
    if (context.method === "PATCH") {
      throw forbidden(
        "Quản trị viên và cán bộ không được phép chỉnh sửa nội dung nhật ký của nông hộ để đảm bảo tính toàn vẹn truy xuất nguồn gốc.",
      );
    }
    if (!isStaffInCuneCoopScope(context.user, true)) {
      throw forbidden("Bạn không có quyền thao tác nhật ký canh tác ngoài phạm vi quản lý.");
    }
    await assertHouseholdInScope(this.db, input, context.user);
    const out: Record<string, unknown> = { ...input };
    delete out.updatedByUserId;
    delete out.updatedByName;
    delete out.updatedByRole;
    delete out.updatedAt;
    delete out.editCount;
    delete out.verificationStatus;
    delete out.verifiedByUserId;
    delete out.verifiedByName;
    delete out.verifiedAt;

    if (typeof out.entryOn === "string" && out.entryOn > todayVn()) {
      throw badRequest("Ngày thực hiện không được ở tương lai. Chỉ ghi nhận nhật ký cho công việc đã thực hiện.");
    }

    out.recorder = context.user.fullName;

    const effectiveHouseholdId = Number(out.householdId ?? 0);
    const effectivePlotCode = typeof out.plotCode === "string" ? out.plotCode : null;
    if (effectiveHouseholdId > 0 && effectivePlotCode) {
      out.plotCode = await assertPlotOwned(this.db, effectiveHouseholdId, effectivePlotCode);
    }

    if (out.photoIds !== undefined || out.photoId !== undefined) {
      const explicitArray = Array.isArray(out.photoIds) ? (out.photoIds as number[]) : undefined;
      const single = typeof out.photoId === "number" && out.photoId > 0 ? out.photoId : null;
      const rawPhotoIds = [
        ...(explicitArray ?? []),
        ...(single !== null ? [single] : []),
      ];
      if (rawPhotoIds.length > 0) {
        const media = await this.uploads.assertUsableDetailed(
          rawPhotoIds,
          context.user,
          "journal",
          effectiveHouseholdId > 0 ? effectiveHouseholdId : null,
        );
        out.photoId = media.primaryId;
        out.photoIds = media.ids;
        out.hasPhoto = Boolean(media.primaryId || media.ids.length > 0);
      } else {
        out.photoId = null;
        out.photoIds = [];
        out.hasPhoto = false;
      }
    } else {
      out.hasPhoto = false;
    }

    if (effectiveHouseholdId > 0) {
      const activityName =
        typeof out.activity === "string" && out.activity.trim() ? out.activity.trim() : "Chăm sóc vườn";
      const resolvedPlotCode = typeof out.plotCode === "string" ? out.plotCode : null;

      out._notifyJournalChange = {
        method: context.method,
        householdId: effectiveHouseholdId,
        activity: activityName,
        plotCode: resolvedPlotCode,
        actorId: context.user.id,
        actorName: context.user.fullName,
        actorRole: context.user.role,
        photoId: typeof out.photoId === "number" ? out.photoId : null,
        photoIds: Array.isArray(out.photoIds) ? (out.photoIds as number[]) : [],
      };
    }

    return out;
  }

  protected override async afterWrite(_id: number, input: Record<string, unknown>) {
    const editInfo = input._notifyHouseholdEdit as
      | {
        householdId: number;
        activity: string;
        plotCode: string | null;
        actorName: string;
        actorRole: string;
      }
      | undefined;
    if (editInfo) {
      const roleLabel = STAFF_ROLE_LABELS[editInfo.actorRole] ?? "Cán bộ";
      const plotText = editInfo.plotCode ? ` tại thửa ${editInfo.plotCode}` : "";
      await this.notifications.notifyHousehold(editInfo.householdId, {
        kind: "protocol",
        title: "Nhật ký canh tác đã được chỉnh sửa",
        body: `Bản ghi "${editInfo.activity}"${plotText} đã được ${roleLabel} ${editInfo.actorName} cập nhật.`,
        link: "/portal?tab=diary",
      });
    }

    const changeInfo = input._notifyJournalChange as
      | {
        method: "POST" | "PATCH";
        householdId: number;
        activity: string;
        plotCode: string | null;
        actorId: number;
        actorName: string;
        actorRole: string;
        photoId?: number | null;
        photoIds?: number[];
      }
      | undefined;
    if (!changeInfo) return;

    const hhRes = await this.db.query<{ name: string }>(
      "SELECT name FROM households WHERE id = $1",
      [changeInfo.householdId],
    );
    const rawName = (hhRes.rows[0]?.name || `#${changeInfo.householdId}`).trim();
    const farmerName = rawName.replace(/^hộ\s+/i, "").trim() || rawName;
    const roleLabel = STAFF_ROLE_LABELS[changeInfo.actorRole] ?? "Cán bộ";
    const plotText = changeInfo.plotCode ? ` tại thửa ${changeInfo.plotCode}` : "";
    const shortPlot = changeInfo.plotCode ? `, thửa ${changeInfo.plotCode}` : "";

    if (changeInfo.method === "POST" && changeInfo.actorRole !== "farmer") {
      await this.notifications.notifyHousehold(changeInfo.householdId, {
        kind: "protocol",
        title: "Cán bộ vừa ghi nhận nhật ký canh tác mới",
        body: `${roleLabel} ${changeInfo.actorName} đã ghi nhận "${changeInfo.activity}"${plotText} cho hộ của bạn.`,
        link: "/portal?tab=diary",
        actorUserId: changeInfo.actorId,
        mediaAttachmentIds: changeInfo.photoIds,
        mediaAttachmentId: changeInfo.photoId ?? null,
      });
    }

    const clock = nowClockVn();
    await this.notifications.notifyOversightForHousehold(
      changeInfo.householdId,
      {
        kind: "protocol",
        title: `${farmerName} mới cập nhật nhật ký canh tác`,
        body:
          changeInfo.actorRole === "farmer"
            ? `${changeInfo.activity}${shortPlot} (${clock.dmyHm})`
            : `${changeInfo.activity}${shortPlot} (${roleLabel} ${changeInfo.actorName}, ${clock.dmyHm})`,
        link: "/admin?section=journal",
        actorUserId: changeInfo.actorId,
        mediaAttachmentIds: changeInfo.photoIds,
        mediaAttachmentId: changeInfo.photoId ?? null,
      },
      { excludeUserId: changeInfo.actorId },
    );
  }

  protected override async guardDelete(_id: number, _user: AuthUser) {
    throw forbidden(
      "Quản trị viên và cán bộ không được phép xóa nhật ký của nông hộ để đảm bảo tính toàn vẹn truy xuất nguồn gốc.",
    );
  }

  /**
   * Xác minh hoặc hủy xác minh nhật ký canh tác bởi Cán bộ kỹ thuật / Ban quản trị HTX / Thanh tra trong phạm vi.
   * Nông hộ, doanh nghiệp và cán bộ thôn không được phép tự xác minh nhật ký.
   */
  async verifyEntry(id: number, dto: VerifyJournalDto, user: AuthUser, ip?: string) {
    if (!DIARY_VERIFIER_ROLES.has(user.role) || !isStaffInCuneCoopScope(user, true)) {
      throw forbidden("Chỉ Ban Kỹ thuật HTX hoặc Cán bộ kiểm tra trong phạm vi mới có quyền xác minh nhật ký canh tác.");
    }
    const exRes = await this.db.query<{
      id: number;
      household_id: number;
      plot_code: string | null;
      activity: string;
      verification_status: string | null;
      photo_id: number | null;
      photo_ids: number[] | null;
    }>(
      "SELECT id, household_id, plot_code, activity, verification_status, photo_id, photo_ids FROM journal_entries WHERE id = $1",
      [id],
    );
    const existing = exRes.rows[0];
    if (!existing) throw notFound("Không tìm thấy bản ghi nhật ký canh tác.");

    await assertHouseholdInScope(this.db, { householdId: existing.household_id }, user);

    const nextStatus = dto.verified ? "verified" : "self_declared";
    const verifiedAt = dto.verified ? new Date().toISOString() : null;
    await this.db.withActorTransaction(
      user,
      async (client) => {
        await client.query(
          `UPDATE journal_entries
           SET verification_status = $2,
               verified_by_user_id = $3,
               verified_by_name = $4,
               verified_at = $5::timestamptz,
               trust_level = CASE
                 WHEN $6::boolean THEN 1
                 WHEN array_remove(trust_flags, 'staff_verified') && ARRAY['clock_skew', 'outside_plot', 'invalid_signboard_qr', 'gallery_upload']::text[]
                   OR COALESCE(entry_delay_hours, 0) > 72
                   THEN 3
                 WHEN COALESCE(gps_verified, false) OR COALESCE(signboard_qr_verified, false) THEN 1
                 ELSE 2
               END,
               trust_flags = CASE
                 WHEN $6::boolean THEN
                   CASE
                     WHEN 'staff_verified' = ANY(trust_flags) THEN trust_flags
                     ELSE array_append(trust_flags, 'staff_verified')
                   END
                 ELSE array_remove(trust_flags, 'staff_verified')
               END
           WHERE id = $1`,
          [id, nextStatus, dto.verified ? user.id : null, dto.verified ? user.fullName : null, verifiedAt, Boolean(dto.verified)],
        );
      },
      { "puc.verifying_diary": "on" },
    );

    this.db.cache?.invalidateTags(["portal", "dashboard", "trace"], true);

    await this.audit.write(
      { ip, user },
      {
        action: dto.verified ? "Xác minh nhật ký canh tác" : "Hủy xác minh nhật ký canh tác",
        object: `${this.config.label} #${id}`,
        detail: `Công việc: ${existing.activity}${existing.plot_code ? ` - Mã thửa: ${existing.plot_code}` : ""}`,
      },
    );

    if (dto.verified && existing.verification_status !== "verified") {
      const roleLabel = STAFF_ROLE_LABELS[user.role] ?? "Ban quản trị HTX";
      const plotText = existing.plot_code ? ` tại thửa ${existing.plot_code}` : "";
      await this.notifications.notifyHousehold(Number(existing.household_id), {
        kind: "protocol",
        title: "Nhật ký canh tác đã được HTX xác nhận",
        body: `Bản ghi "${existing.activity}"${plotText} đã được ${roleLabel} ${user.fullName} kiểm tra và xác nhận hợp lệ.`,
        link: "/portal?tab=diary",
        actorUserId: user.id,
        mediaAttachmentIds: existing.photo_ids ?? undefined,
        mediaAttachmentId: existing.photo_id ?? null,
      });
    }

    return this.findOne(id, user);
  }
}
