import { Injectable } from "@nestjs/common";
import type { AuthUser } from "../../auth/auth-user";
import { AuditService } from "../../audit/audit.service";
import { BaseCrudService, type WriteContext } from "../../common/crud/base-crud.service";
import { assertHouseholdInScope, isStaffInCuneCoopScope, villageScope } from "../../common/crud/village-scope";
import { badRequest, forbidden, notFound } from "../../common/errors/app.exception";
import { attachmentUrlSql, attachmentUrlsSql, nowClockVn, publicAttachmentUrlSql, todayVn } from "../../common/sql/rows";
import { DatabaseService } from "../../database/database.service";
import { NotificationsService } from "../../notifications/notifications.service";
import { assertPlotOwned } from "../../portal/common/portal-context";
import { UploadsService } from "../../uploads/uploads.service";
import type { VerifySprayDto } from "./spray.dto";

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
export class SprayService extends BaseCrudService {
  constructor(
    db: DatabaseService,
    audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly uploads: UploadsService,
  ) {
    super(db, audit, {
      resource: "spray",
      label: "Nhật ký phun thuốc",
      table: "spray_records",
      fields: `t.id, t.sprayed_on, t.household_id, h.name AS household_name,
      ${publicAttachmentUrlSql("h.avatar_id")} AS household_avatar_url, t.plot_code,
      t.pesticide_id, p.name AS pesticide_name, t.source, t.dose, t.area_ha, t.isolation_days, t.mrl_status,
      t.note, t.photo_id, t.photo_ids,
      ${attachmentUrlSql("t.photo_id")} AS photo_url,
      ${attachmentUrlsSql("t.photo_ids", "t.photo_id")} AS photo_urls,
      t.latitude, t.longitude, t.gps_accuracy_m::float8 AS gps_accuracy_m, t.gps_verified, t.gps_distance_m::float8 AS gps_distance_m,
      t.capture_source, t.client_captured_at, t.offline_queued, t.signboard_qr_verified, t.trust_level, t.trust_flags,
      t.server_recorded_at,
      to_char(t.server_recorded_at AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYY-MM-DD') AS declared_on,
      GREATEST(0, ((t.server_recorded_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date - t.sprayed_on))::int AS late_declaration_days,
      t.entry_delay_hours::float8 AS entry_delay_hours,
      t.is_late_entry, t.late_reason, t.record_hash,
      t.verification_status, t.verified_by_user_id, t.verified_by_name, t.verified_at,
      t.recorded_by_role, t.updated_by_user_id, t.updated_by_name, t.updated_by_role, t.updated_at, t.edit_count`,
      from: `spray_records t JOIN households h ON h.id = t.household_id
      JOIN pesticides p ON p.id = t.pesticide_id`,
      orderBy:
        "GREATEST(t.sprayed_on, COALESCE((t.server_recorded_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date, t.sprayed_on)) DESC, COALESCE(t.server_recorded_at, t.sprayed_on::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh') DESC, t.id DESC",
      search: ["h.name", "p.name", "t.source", "t.plot_code", "t.note", "t.late_reason", "to_char(t.sprayed_on, 'DD/MM/YYYY')", "t.updated_by_name"],
      filters: { householdId: "t.household_id", pesticideId: "t.pesticide_id", mrlStatus: "t.mrl_status" },
      scope: villageScope("h.village_id"),
      virtual: ["_notifyAlert", "_notifyHouseholdEdit", "_notifySprayChange"],
    });
  }

  protected override auditAction(method: "POST" | "PATCH"): string | undefined {
    return method === "PATCH" ? "Chỉnh sửa nhật ký phun thuốc" : undefined;
  }

  protected override async prepare(input: Record<string, unknown>, context: WriteContext) {
    if (context.method === "PATCH") {
      throw forbidden(
        "Quản trị viên và cán bộ không được phép chỉnh sửa nội dung nhật ký phun thuốc của nông hộ để đảm bảo tính toàn vẹn truy xuất nguồn gốc.",
      );
    }
    if (context.user.role !== "farmer" && !isStaffInCuneCoopScope(context.user, true)) {
      throw forbidden("Bạn không có quyền thao tác nhật ký phun thuốc ngoài phạm vi quản lý.");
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

    if (typeof out.sprayedOn === "string" && out.sprayedOn > todayVn()) {
      throw badRequest("Ngày phun thuốc không được ở tương lai. Chỉ ghi nhận sau khi đã phun thực tế.");
    }
    // Ghi nhận vai trò người tạo để cổng hộ dân không cho hộ tự xóa bản ghi do cán bộ ghi nhận.
    out.recordedByRole = context.user.role;
    out.createdByUserId = context.user.id;

    const effectiveHouseholdId = Number(out.householdId ?? 0);
    const rawPlotCode = typeof out.plotCode === "string" ? out.plotCode.trim() : null;
    const effectivePlotCode = rawPlotCode && rawPlotCode.length > 0 ? rawPlotCode : null;

    if (effectiveHouseholdId > 0 && effectivePlotCode) {
      out.plotCode = await assertPlotOwned(this.db, effectiveHouseholdId, effectivePlotCode);
    } else if (out.plotCode !== undefined) {
      out.plotCode = null;
    }

    const rawPhotoIds = [
      ...(Array.isArray(out.photoIds) ? (out.photoIds as number[]) : []),
      ...(typeof out.photoId === "number" && out.photoId > 0 ? [out.photoId] : []),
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
    }

    const effectivePesticideId = out.pesticideId !== undefined && out.pesticideId !== null ? out.pesticideId : undefined;
    if (effectivePesticideId !== undefined) {
      const { rows } = await this.db.query<{ name: string; status: string; isolation_days: number | null }>(
        "SELECT name, status, isolation_days FROM pesticides WHERE id = $1",
        [effectivePesticideId],
      );
      if (rows.length === 0) throw badRequest("Thuốc BVTV không tồn tại.");
      const pesticide = rows[0];

      const requestedIsolation = input.isolationDays !== undefined ? Number(input.isolationDays ?? 0) : 0;
      out.isolationDays = Math.max(requestedIsolation, Number(pesticide.isolation_days ?? 0));
      out.mrlStatus = pesticide.status === "banned" || pesticide.status === "restricted" ? "exceeded" : "pass";

      const isHazardous = pesticide.status === "banned" || pesticide.status === "restricted";
      const resolvedPlotCode = (out.plotCode as string | null | undefined) ?? null;
      const resolvedPhotoId = typeof out.photoId === "number" ? out.photoId : null;
      const resolvedPhotoIds = Array.isArray(out.photoIds) ? (out.photoIds as number[]) : [];
      if (isHazardous) {
        out._notifyAlert = {
          pesticideName: pesticide.name,
          pesticideStatus: pesticide.status,
          householdId: effectiveHouseholdId,
          plotCode: resolvedPlotCode,
          actorId: context.user.id,
          photoId: resolvedPhotoId,
          photoIds: resolvedPhotoIds,
        };
      }

      if (effectiveHouseholdId > 0) {
        out._notifySprayChange = {
          method: context.method,
          householdId: effectiveHouseholdId,
          pesticideName: pesticide.name,
          plotCode: resolvedPlotCode,
          isHazardous,
          actorId: context.user.id,
          actorName: context.user.fullName,
          actorRole: context.user.role,
          photoId: resolvedPhotoId,
          photoIds: resolvedPhotoIds,
        };
      }
    }
    return out;
  }

  protected override async afterWrite(id: number, input: Record<string, unknown>) {
    const editInfo = input._notifyHouseholdEdit as
      | {
        householdId: number;
        pesticideName: string;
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
        title: "Nhật ký phun thuốc đã được chỉnh sửa",
        body: `Bản ghi phun thuốc "${editInfo.pesticideName}"${plotText} đã được ${roleLabel} ${editInfo.actorName} cập nhật.`,
        link: "/portal?tab=diary",
      });
    }

    const changeInfo = input._notifySprayChange as
      | {
        method: "POST" | "PATCH";
        householdId: number;
        pesticideName: string;
        plotCode: string | null;
        isHazardous: boolean;
        actorId: number;
        actorName: string;
        actorRole: string;
        photoId?: number | null;
        photoIds?: number[];
      }
      | undefined;
    let resolvedFarmerName: string | null = null;
    if (changeInfo) {
      const hhRes = await this.db.query<{ name: string }>(
        "SELECT name FROM households WHERE id = $1",
        [changeInfo.householdId],
      );
      const rawName = (hhRes.rows[0]?.name || `#${changeInfo.householdId}`).trim();
      const farmerName = rawName.replace(/^hộ\s+/i, "").trim() || rawName;
      resolvedFarmerName = farmerName;
      const roleLabel = STAFF_ROLE_LABELS[changeInfo.actorRole] ?? "Cán bộ";
      const plotText = changeInfo.plotCode ? ` tại thửa ${changeInfo.plotCode}` : "";
      const shortPlot = changeInfo.plotCode ? `, thửa ${changeInfo.plotCode}` : "";

      if (changeInfo.method === "POST" && changeInfo.actorRole !== "farmer") {
        await this.notifications.notifyHousehold(changeInfo.householdId, {
          kind: "protocol",
          title: "Cán bộ vừa ghi nhận nhật ký phun thuốc mới",
          body: `${roleLabel} ${changeInfo.actorName} đã ghi nhận "${changeInfo.pesticideName}"${plotText} cho hộ của bạn.`,
          link: "/portal?tab=diary",
          actorUserId: changeInfo.actorId,
          mediaAttachmentIds: changeInfo.photoIds,
          mediaAttachmentId: changeInfo.photoId ?? null,
        });
      }

      if (!input._notifyAlert) {
        const clock = nowClockVn();
        await this.notifications.notifyOversightForHousehold(
          changeInfo.householdId,
          {
            kind: "protocol",
            title: `${farmerName} mới cập nhật nhật ký canh tác`,
            body:
              changeInfo.actorRole === "farmer"
                ? `Phun thuốc ${changeInfo.pesticideName}${shortPlot} (${clock.dmyHm})`
                : `Phun thuốc ${changeInfo.pesticideName}${shortPlot} (${roleLabel} ${changeInfo.actorName}, ${clock.dmyHm})`,
            link: "/admin?section=journal&sub=spray",
            actorUserId: changeInfo.actorId,
            mediaAttachmentIds: changeInfo.photoIds,
            mediaAttachmentId: changeInfo.photoId ?? null,
          },
          { excludeUserId: changeInfo.actorId },
        );
      }
    }

    const alert = input._notifyAlert as
      | {
          pesticideName: string;
          pesticideStatus: string;
          householdId: number;
          plotCode: string | null;
          actorId?: number;
          photoId?: number | null;
          photoIds?: number[];
        }
      | undefined;
    if (!alert) return;

    if (!resolvedFarmerName) {
      const hhRes = await this.db.query<{ name: string }>(
        "SELECT name FROM households WHERE id = $1",
        [alert.householdId],
      );
      const rawName = (hhRes.rows[0]?.name || `#${alert.householdId}`).trim();
      resolvedFarmerName = rawName.replace(/^hộ\s+/i, "").trim() || rawName;
    }
    const statusLabel = alert.pesticideStatus === "banned" ? "cấm" : "hạn chế";
    const plotText = alert.plotCode ? `, thửa ${alert.plotCode}` : "";
    await this.notifications.notifyOversightForHousehold(alert.householdId, {
      kind: "violation",
      title: `Cảnh báo: ${resolvedFarmerName} ghi nhận thuốc ${statusLabel}`,
      body: `Phun thuốc ${alert.pesticideName}${plotText} (#${id})`,
      link: "/admin?section=journal&sub=spray",
      actorUserId: alert.actorId,
      mediaAttachmentIds: alert.photoIds,
      mediaAttachmentId: alert.photoId ?? null,
    });
  }

  protected override async guardDelete(_id: number, _user: AuthUser) {
    throw forbidden(
      "Quản trị viên và cán bộ không được phép xóa nhật ký phun thuốc của nông hộ để đảm bảo tính toàn vẹn truy xuất nguồn gốc.",
    );
  }

  /**
   * Xác minh hoặc hủy xác minh nhật ký phun thuốc bởi Cán bộ kỹ thuật / Ban quản trị HTX / Thanh tra trong phạm vi.
   */
  async verifyRecord(id: number, dto: VerifySprayDto, user: AuthUser, ip?: string) {
    if (!DIARY_VERIFIER_ROLES.has(user.role) || !isStaffInCuneCoopScope(user, true)) {
      throw forbidden("Chỉ Ban Kỹ thuật HTX hoặc Cán bộ kiểm tra trong phạm vi mới có quyền xác minh nhật ký phun thuốc.");
    }
    const exRes = await this.db.query<{
      id: number;
      household_id: number;
      plot_code: string | null;
      pesticide_name: string;
      verification_status: string | null;
      photo_id: number | null;
      photo_ids: number[] | null;
    }>(
      `SELECT sr.id, sr.household_id, sr.plot_code, p.name AS pesticide_name, sr.verification_status, sr.photo_id, sr.photo_ids
       FROM spray_records sr
       JOIN pesticides p ON p.id = sr.pesticide_id
       WHERE sr.id = $1`,
      [id],
    );
    const existing = exRes.rows[0];
    if (!existing) throw notFound("Không tìm thấy bản ghi phun thuốc.");

    await assertHouseholdInScope(this.db, { householdId: existing.household_id }, user);

    const nextStatus = dto.verified ? "verified" : "self_declared";
    const verifiedAt = dto.verified ? new Date().toISOString() : null;
    await this.db.withActorTransaction(
      user,
      async (client) => {
        await client.query(
          `UPDATE spray_records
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
        action: dto.verified ? "Xác minh nhật ký phun thuốc" : "Hủy xác minh nhật ký phun thuốc",
        object: `${this.config.label} #${id}`,
        detail: `Thuốc sử dụng: ${existing.pesticide_name}${existing.plot_code ? ` - Mã thửa: ${existing.plot_code}` : ""}`,
      },
    );

    if (dto.verified && existing.verification_status !== "verified") {
      const roleLabel = STAFF_ROLE_LABELS[user.role] ?? "Ban quản trị HTX";
      const plotText = existing.plot_code ? ` tại thửa ${existing.plot_code}` : "";
      await this.notifications.notifyHousehold(Number(existing.household_id), {
        kind: "protocol",
        title: "Nhật ký phun thuốc đã được HTX xác nhận",
        body: `Bản ghi phun "${existing.pesticide_name}"${plotText} đã được ${roleLabel} ${user.fullName} kiểm tra và xác nhận hợp lệ.`,
        link: "/portal?tab=diary",
        actorUserId: user.id,
        mediaAttachmentIds: existing.photo_ids ?? undefined,
        mediaAttachmentId: existing.photo_id ?? null,
      });
    }

    return this.findOne(id, user);
  }
}
