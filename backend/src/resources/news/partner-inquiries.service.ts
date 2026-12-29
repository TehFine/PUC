import { Injectable, Logger } from "@nestjs/common";
import { AuditService } from "../../audit/audit.service";
import type { AuthUser } from "../../auth/auth-user";
import { can, INQUIRY_ROLES } from "../../auth/permissions";
import { isStaffInCuneCoopScope } from "../../common/crud/village-scope";
import { AppException, badRequest, forbidden, notFound } from "../../common/errors/app.exception";
import { DatabaseService } from "../../database/database.service";
import { NotificationsService } from "../../notifications/notifications.service";
import { inquiryLink, SearchInquiriesDto, UpdateInquiryDto } from "./partner-inquiries.dto";

function checkScope(user: AuthUser, action: "read" | "update" = "read") {
  if (!can(user.role, "partner-inquiries", action) || !isStaffInCuneCoopScope(user)) {
    throw forbidden("Bạn không có quyền xử lý liên hệ của HTX này.");
  }
}

type Staff = Pick<AuthUser, "id" | "fullName" | "role" | "assignedCommune" | "coopCode">;
const STAFF_SQL = `SELECT id, full_name AS "fullName", role, assigned_commune AS "assignedCommune",
                         coop_code AS "coopCode"
                    FROM users WHERE status = 'active' AND role = ANY($1::text[])`;

function eligible(staff: Staff) {
  return isStaffInCuneCoopScope({ ...staff, username: "", villageId: null, householdId: null });
}

@Injectable()
export class PartnerInquiriesService {
  private readonly logger = new Logger(PartnerInquiriesService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  async pending(user: AuthUser) {
    checkScope(user);
    const { rows } = await this.db.query(
      "SELECT count(*)::int AS pending FROM partner_inquiries WHERE status = 'pending'",
    );
    return rows[0];
  }

  async search(user: AuthUser, dto: SearchInquiriesDto) {
    checkScope(user);
    const { page, pageSize, status } = dto;
    const term = dto.q.trim().replace(/[\\%_]/g, "\\$&");
    // Cùng một ảnh chụp dữ liệu cho tổng và trang, kể cả khi trang cuối vừa hết dòng.
    const { rows } = await this.db.query(
      `WITH filtered AS NOT MATERIALIZED (
         SELECT id, organization, sender_email, message, created_at, status, assignee_id
           FROM partner_inquiries
          WHERE ($1 = '' OR status = $1)
            AND ($2 = '' OR sender_email ILIKE '%' || $2 || '%' OR organization ILIKE '%' || $2 || '%'
                         OR message ILIKE '%' || $2 || '%')
       ), page_rows AS (
         SELECT * FROM filtered ORDER BY created_at DESC, id DESC LIMIT $3 OFFSET $4
       )
       SELECT (SELECT count(*)::int FROM filtered) AS total,
              COALESCE(json_agg(json_build_object(
                'id', p.id, 'organization', p.organization, 'senderEmail', p.sender_email,
                'preview', left(p.message, 140), 'createdAt', p.created_at,
                'status', p.status, 'assignee', u.full_name
              ) ORDER BY p.created_at DESC, p.id DESC), '[]') AS data
         FROM page_rows p LEFT JOIN users u ON u.id = p.assignee_id`,
      [status, term, pageSize, (page - 1) * pageSize],
    );
    return { ...rows[0], page, pageSize };
  }

  async detail(user: AuthUser, id: number) {
    checkScope(user);
    const { rows } = await this.db.query(
      `SELECT p.id, p.sender_email AS "senderEmail", p.organization, p.message, p.status,
              p.created_at AS "createdAt", p.assignee_id AS "assigneeId", p.result_note AS "resultNote",
              p.version, p.updated_at AS "updatedAt", u.full_name AS "updatedBy"
         FROM partner_inquiries p LEFT JOIN users u ON u.id = p.updated_by WHERE p.id = $1`,
      [id],
    );
    if (!rows.length) throw notFound("Không tìm thấy liên hệ.");
    const staff = await this.db.query<Staff>(STAFF_SQL + " ORDER BY full_name, id", [INQUIRY_ROLES]);
    const assignees = staff.rows.filter(eligible).map(({ id, fullName }) => ({ id, fullName }));
    return { ...rows[0], assignees };
  }

  async update(user: AuthUser, id: number, dto: UpdateInquiryDto, ip: string) {
    checkScope(user, "update");
    const { assigneeId, status, version } = dto;
    const changedOwner = await this.db.withActorTransaction(user, async (client) => {
      const { rows } = await client.query(
        "SELECT version, assignee_id FROM partner_inquiries WHERE id = $1 FOR UPDATE", [id],
      );
      if (!rows.length) throw notFound("Không tìm thấy liên hệ.");
      if (rows[0].version !== version) {
        throw new AppException(409, "Liên hệ đã được người khác cập nhật. Xem bản mới trước khi lưu.");
      }
      if (assigneeId !== null) {
        const staff = await client.query<Staff>(STAFF_SQL + " AND id = $2 FOR SHARE", [INQUIRY_ROLES, assigneeId]);
        if (!staff.rows[0] || !eligible(staff.rows[0])) {
          throw badRequest("Người phụ trách không còn phù hợp. Vui lòng chọn lại.");
        }
      }
      await client.query(
        `UPDATE partner_inquiries SET status = $2, assignee_id = $3, result_note = $4,
                 updated_by = $5, updated_at = now(), version = version + 1 WHERE id = $1`,
        [id, status, assigneeId, dto.resultNote.trim(), user.id],
      );
      return rows[0].assignee_id !== assigneeId;
    });

    const labels = { pending: "Chờ xử lý", contacted: "Đã liên hệ", completed: "Hoàn thành" };
    await this.audit.write({ user, ip }, {
      action: "Cập nhật liên hệ hợp tác",
      object: `Liên hệ #${id}`,
      detail: `${labels[status]}, ${assigneeId ? "phụ trách #" + assigneeId : "chưa phân công"}`,
    });
    if (changedOwner && assigneeId !== null && assigneeId !== user.id) {
      await this.notifications.notifyUsers([assigneeId], {
        kind: "system",
        title: "Bạn được phân công xử lý liên hệ hợp tác",
        body: `${user.fullName} đã giao liên hệ này cho bạn.`,
        actorUserId: user.id,
        link: inquiryLink(id),
      }).catch(() => this.logger.warn("Không gửi được thông báo phân công liên hệ."));
    }
    return { ok: true, version: version + 1 };
  }
}
