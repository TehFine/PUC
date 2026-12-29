import { Injectable } from "@nestjs/common";
import { AuditService } from "../../audit/audit.service";
import type { AuthUser } from "../../auth/auth-user";
import type { ListQueryDto } from "../../common/crud/list-query.dto";
import { BaseCrudService, type WriteContext } from "../../common/crud/base-crud.service";
import {
  assertHouseholdInScope,
  isStaffInCuneCoopScope,
  isStaffInParcelScope,
  villageScope,
} from "../../common/crud/village-scope";
import { generateQrToken } from "../../common/crypto/qr-token";
import { badRequest, forbidden, notFound } from "../../common/errors/app.exception";
import { camelRow, camelRows, publicAttachmentUrlSql } from "../../common/sql/rows";
import { DatabaseService } from "../../database/database.service";
import { NotificationsService } from "../../notifications/notifications.service";
import { assertPlotOwned, plotsTableExists } from "../../portal/common/portal-context";
import { UploadsService } from "../../uploads/uploads.service";
import type {
  CreateFieldAuditPassDto,
  GenerateItemsDto,
  NotifyHarvestPlanDto,
  UpdateEndorsementConfigDto,
  UpdateGrowingZoneStatusDto,
  UpsertContributionDto,
  UpsertPlotQuotaDto,
} from "./harvest.dto";
import {
  assertContributionLabAndPhiSafeInTx,
  listHarvestPlanHelper,
  listHouseholdPlotsHelper,
  notifyHarvestPlanHelper,
  syncLotSupplyChainEventsHelper,
} from "./harvest-plan.helper";
import {
  assertPlotSeasonQuotaInTx,
  generateLotItemsHelper,
  getLotItemsHelper,
  listPlotQuotasHelper,
  listPlotSignboardsHelper,
  traceIncidentHelper,
  upsertPlotQuotaHelper,
} from "./harvest-quota.helper";
import {
  assertLotRowInScope,
  buildHarvestLotScope,
  createFieldAuditPassHelper,
  getEndorsementConfigHelper,
  listFieldAuditPassesHelper,
  listGrowingZonesHelper,
  listTraceAccessLogsHelper,
  resolveOfficerVillageName,
  revokeFieldAuditPassHelper,
  updateEndorsementConfigHelper,
  updateGrowingZoneStatusHelper,
} from "./harvest-scope.helper";

export { buildHarvestContributionScope, buildHarvestLotScope } from "./harvest-scope.helper";

@Injectable()
export class HarvestService extends BaseCrudService {
  constructor(
    db: DatabaseService,
    audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly uploads: UploadsService,
  ) {
    super(db, audit, {
      resource: "harvest",
      label: "Lô thu hoạch",
      table: "harvest_lots",
      fields: `t.id, t.code, t.variety, t.harvested_on, t.packed_on, t.exported_on,
      t.weight_tons, t.household_count, t.buyer, t.market,
      t.qr_code, t.qr_token, t.coop_code, t.status, t.revoked_reason, t.enterprise_id, e.name AS enterprise_name, t.contract_id, c.code AS contract_code,
      t.packhouse_code, COALESCE(t.packhouse_name, e.name) AS packhouse_name,
      COALESCE(t.packhouse_address, e.address) AS packhouse_address,
      t.phytosanitary_cert_no, t.phytosanitary_issued_on,
      t.grade_a_pct, t.grade_b_pct, t.grade_c_pct, t.avg_brix, t.treatment_method,
      t.transporter, t.vehicle_plate, t.temperature_c, t.departed_at, t.estimated_arrival,
      t.brand_name, t.expiry_on, t.storage_condition, t.product_image_id,
      ${publicAttachmentUrlSql("t.product_image_id")} AS product_image_url`,
      from: `harvest_lots t
             LEFT JOIN enterprises e ON e.id = t.enterprise_id
             LEFT JOIN contracts c ON c.id = t.contract_id`,
      orderBy: "t.harvested_on DESC, t.id DESC",
      search: ["t.code", "t.buyer", "t.market", "e.name", "t.brand_name"],
      filters: { status: "t.status", market: "t.market", enterpriseId: "t.enterprise_id" },
      virtual: ["_actorUser"],
      scope: (user, params) => buildHarvestLotScope("t", user, params),
    });
  }

  override async list(user: AuthUser, query: ListQueryDto & Record<string, unknown>) {
    const params: unknown[] = [];
    const scope = buildHarvestLotScope("t", user, params);
    const [result, totals] = await Promise.all([
      super.list(user, query),
      this.db.query(
        `SELECT count(*)::int AS valid, COALESCE(sum(t.weight_tons), 0)::float8 AS tons,
                count(*) FILTER (WHERE t.status IN ('exported','delivered'))::int AS exported
         FROM harvest_lots t WHERE t.status <> 'revoked' ${scope ? `AND (${scope})` : ""}`, params),
    ]);
    return { ...result, summary: totals.rows[0] };
  }

  protected override async prepare(input: Record<string, unknown>, context: WriteContext) {
    if (!isStaffInCuneCoopScope(context.user, false)) {
      throw forbidden("Bạn không có quyền tạo hoặc cập nhật lô thu hoạch ngoài phạm vi đơn vị.");
    }
    let existing:
      | {
        id: number;
        code: string;
        status: string;
        weight_tons: number;
        harvested_on: string;
        enterprise_id: number | null;
        contract_id: number | null;
        product_image_id: number | null;
        grade_a_pct: number | null;
        grade_b_pct: number | null;
        grade_c_pct: number | null;
        coop_code: string | null;
      }
      | undefined;

    if (context.method === "PATCH" && context.id !== undefined) {
      const curRes = await this.db.query<{
        id: number;
        code: string;
        status: string;
        weight_tons: number;
        harvested_on: string;
        enterprise_id: number | null;
        contract_id: number | null;
        product_image_id: number | null;
        grade_a_pct: number | null;
        grade_b_pct: number | null;
        grade_c_pct: number | null;
        coop_code: string | null;
      }>(
        `SELECT id, code, status, weight_tons::float8 AS weight_tons, harvested_on::text AS harvested_on,
                enterprise_id, contract_id, product_image_id,
                grade_a_pct::float8 AS grade_a_pct,
                grade_b_pct::float8 AS grade_b_pct,
                grade_c_pct::float8 AS grade_c_pct,
                coop_code
         FROM harvest_lots
         WHERE id = $1`,
        [context.id],
      );
      existing = curRes.rows[0];
      if (existing) {
        await assertLotRowInScope(this.db, existing, context.user, `Không tìm thấy lô hàng với ID ${context.id}`);
        if (existing.status === "exported" || existing.status === "delivered") {
          if (input.code !== undefined && String(input.code).trim() !== String(existing.code).trim()) {
            throw badRequest("Lô hàng đã giao hoặc đã xuất khẩu, không được thay đổi mã lô.");
          }
          if (
            input.weightTons !== undefined &&
            Math.abs(Number(input.weightTons) - Number(existing.weight_tons ?? 0)) > 1e-6
          ) {
            throw badRequest("Lô hàng đã giao hoặc đã xuất khẩu, không được thay đổi khối lượng lô.");
          }
          if (
            input.harvestedOn !== undefined &&
            String(input.harvestedOn).slice(0, 10) !== String(existing.harvested_on).slice(0, 10)
          ) {
            throw badRequest("Lô hàng đã giao hoặc đã xuất khẩu, không được thay đổi ngày thu hoạch.");
          }
          const curEnt = existing.enterprise_id !== null ? Number(existing.enterprise_id) : null;
          const nextEnt =
            input.enterpriseId !== undefined
              ? input.enterpriseId !== null
                ? Number(input.enterpriseId)
                : null
              : curEnt;
          if (input.enterpriseId !== undefined && nextEnt !== curEnt) {
            throw badRequest("Lô hàng đã giao hoặc đã xuất khẩu, không được thay đổi doanh nghiệp liên kết.");
          }
          const curCon = existing.contract_id !== null ? Number(existing.contract_id) : null;
          const nextCon =
            input.contractId !== undefined
              ? input.contractId !== null
                ? Number(input.contractId)
                : null
              : curCon;
          if (input.contractId !== undefined && nextCon !== curCon) {
            throw badRequest("Lô hàng đã giao hoặc đã xuất khẩu, không được thay đổi hợp đồng liên kết.");
          }
          if (
            input.status !== undefined &&
            (input.status === "sampling" ||
              input.status === "in_transit" ||
              (existing.status === "exported" && input.status === "delivered"))
          ) {
            throw badRequest("Lô hàng đã giao hoặc đã xuất khẩu, không được hạ trạng thái quay lại khâu trước.");
          }
        }
      }
    }

    const effA =
      input.gradeAPct !== undefined && input.gradeAPct !== null
        ? Number(input.gradeAPct)
        : Number(existing?.grade_a_pct ?? 0);
    const effB =
      input.gradeBPct !== undefined && input.gradeBPct !== null
        ? Number(input.gradeBPct)
        : Number(existing?.grade_b_pct ?? 0);
    const effC =
      input.gradeCPct !== undefined && input.gradeCPct !== null
        ? Number(input.gradeCPct)
        : Number(existing?.grade_c_pct ?? 0);
    if (effA + effB + effC > 100.0001) {
      throw badRequest("Tổng tỷ lệ phân hạng (A, B, C) không được vượt quá 100%.");
    }
    if (input.enterpriseId !== undefined && input.enterpriseId !== null) {
      const ent = await this.db.query("SELECT 1 FROM enterprises WHERE id = $1", [input.enterpriseId]);
      if (ent.rowCount === 0) throw badRequest("Doanh nghiệp liên kết không tồn tại.");
    }

    const effectiveEnterpriseId =
      input.enterpriseId !== undefined
        ? input.enterpriseId !== null
          ? Number(input.enterpriseId)
          : null
        : existing?.enterprise_id !== null && existing?.enterprise_id !== undefined
          ? Number(existing.enterprise_id)
          : null;
    const effectiveContractId =
      input.contractId !== undefined
        ? input.contractId !== null
          ? Number(input.contractId)
          : null
        : existing?.contract_id !== null && existing?.contract_id !== undefined
          ? Number(existing.contract_id)
          : null;

    if (effectiveContractId !== null) {
      const con = await this.db.query<{ id: number; enterprise_id: number | null }>(
        "SELECT id, enterprise_id FROM contracts WHERE id = $1",
        [effectiveContractId],
      );
      if (con.rowCount === 0 || !con.rows[0]) {
        if (input.contractId !== undefined) {
          throw badRequest("Hợp đồng liên kết không tồn tại.");
        }
      } else {
        const conEntId = con.rows[0].enterprise_id !== null ? Number(con.rows[0].enterprise_id) : null;
        if (effectiveEnterpriseId !== null && conEntId !== null && conEntId !== effectiveEnterpriseId) {
          throw badRequest("Hợp đồng bao tiêu không thuộc doanh nghiệp liên kết đã chọn.");
        }
        if (effectiveEnterpriseId === null && conEntId !== null) {
          if (input.enterpriseId === null) {
            throw badRequest("Hợp đồng bao tiêu không thuộc doanh nghiệp liên kết đã chọn.");
          }
          input.enterpriseId = conEntId;
        }
      }
    }
    const effectiveHarvestedOn =
      typeof input.harvestedOn === "string" && input.harvestedOn.trim()
        ? input.harvestedOn.trim().slice(0, 10)
        : existing?.harvested_on
          ? String(existing.harvested_on).slice(0, 10)
          : null;
    if (typeof input.expiryOn === "string" && input.expiryOn.trim() && effectiveHarvestedOn) {
      if (input.expiryOn.trim().slice(0, 10) < effectiveHarvestedOn) {
        throw badRequest("Hạn sử dụng không được trước ngày thu hoạch của lô hàng.");
      }
    }

    if (input.productImageId !== undefined && input.productImageId !== null) {
      const nextImgId = Number(input.productImageId);
      const unchangedExistingImg =
        existing?.product_image_id !== null &&
        existing?.product_image_id !== undefined &&
        Number(existing.product_image_id) === nextImgId;
      if (!unchangedExistingImg) {
        const media = await this.uploads.assertUsableDetailed(
          [nextImgId],
          context.user,
          "harvest",
          null,
          { imagesOnly: true },
        );
        const att = media.ids[0] ? await this.uploads.find(media.ids[0]) : null;
        if (!att || !att.mime_type.startsWith("image/")) {
          throw badRequest("Ảnh đại diện sản phẩm của lô hàng phải là tệp hình ảnh hợp lệ.");
        }
        input.productImageId = att.id;
      } else {
        input.productImageId = nextImgId;
      }
    }

    if (context.method === "POST") {
      input.qrToken = generateQrToken(14);
      input.coopCode = (context.user.coopCode || "HTX-CUNE").trim().toUpperCase();
    }
    input._actorUser = context.user;
    return input;
  }

  protected override async afterWrite(id: number, input: Record<string, unknown>) {
    await this.syncLotSupplyChainEvents(id, input._actorUser as AuthUser | undefined);
  }

  /**
   * Đồng bộ bảng Sự kiện theo dõi trọng yếu `supply_chain_events` (TCVN 12850 / GS1 EPCIS)
   * gắn mã sự kiện độc lập (`EVT-<LOT_CODE>-01-PUC`..`05-EXP`) có thể tra cứu trực tiếp.
   */
  async syncLotSupplyChainEvents(lotId: number, actor?: AuthUser): Promise<void> {
    return syncLotSupplyChainEventsHelper(this.db, lotId, actor);
  }

  protected override async guardDelete(id: number, user: AuthUser) {
    const curRes = await this.db.query<{
      id: number;
      status: string;
      coop_code: string | null;
      enterprise_id: number | null;
      items_count: number;
    }>(
      `SELECT id, status, coop_code, enterprise_id,
              (SELECT COUNT(*)::int FROM harvest_items WHERE lot_id = harvest_lots.id) AS items_count
       FROM harvest_lots
       WHERE id = $1`,
      [id],
    );
    const existing = curRes.rows[0];
    if (!existing) return;
    await assertLotRowInScope(this.db, existing, user, `Không tìm thấy lô hàng với ID ${id}`);
    if (existing.status !== "sampling" || Number(existing.items_count) > 0) {
      throw badRequest("Lô hàng đã phát hành tem hoặc đã xuất kho, không thể xóa.");
    }
  }

  /** Lấy danh sách tem truy xuất con (quả/thùng) của một lô kèm token ngẫu nhiên chống giả (kiểm tra phạm vi sở hữu lô). */
  async getItems(lotId: number, user?: AuthUser) {
    return getLotItemsHelper(this.db, lotId, user);
  }

  /** Tự động sinh hàng loạt dải tem truy xuất nguồn gốc con (quả hoặc thùng) kèm qr_token ngẫu nhiên */
  async generateItems(lotId: number, dto: GenerateItemsDto, user: AuthUser, ip?: string) {
    return generateLotItemsHelper(this.db, this.audit, this.config.label, lotId, dto, user, ip);
  }

  async listContributions(lotId: number, user?: AuthUser) {
    const lot = await this.db.query<{ id: number; coop_code: string | null; enterprise_id: number | null }>(
      "SELECT id, coop_code, enterprise_id FROM harvest_lots WHERE id = $1",
      [lotId],
    );
    if (lot.rowCount === 0 || !lot.rows[0]) throw notFound("Không tìm thấy lô hàng.");
    await assertLotRowInScope(this.db, lot.rows[0], user, "Không tìm thấy lô hàng.");

    const hasPlots = await plotsTableExists(this.db);
    const params: unknown[] = [lotId];
    const scoped = user && user.role !== "enterprise" ? villageScope("h.village_id")(user, params) : null;
    const villageWhere = scoped ? `AND (${scoped})` : "";

    const sql = hasPlots
      ? `SELECT hc.id, hc.lot_id, hc.household_id, NULLIF(hc.plot_code, '') AS plot_code,
                p.zone_code, p.variety, p.status AS plot_status,
                h.code AS household_code, h.name AS household_name,
                v.name AS village_name, h.phone, hc.weight_kg::float8 AS weight_kg, hc.created_at
         FROM harvest_contributions hc
         JOIN households h ON h.id = hc.household_id
         JOIN villages v ON v.id = h.village_id
         LEFT JOIN plots p ON hc.plot_code <> '' AND upper(p.code) = upper(hc.plot_code) AND p.household_id = hc.household_id
         WHERE hc.lot_id = $1 ${villageWhere}
         ORDER BY hc.weight_kg DESC, hc.id ASC`
      : `SELECT hc.id, hc.lot_id, hc.household_id, NULLIF(hc.plot_code, '') AS plot_code,
                NULL::text AS zone_code, NULL::text AS variety, NULL::text AS plot_status,
                h.code AS household_code, h.name AS household_name,
                v.name AS village_name, h.phone, hc.weight_kg::float8 AS weight_kg, hc.created_at
         FROM harvest_contributions hc
         JOIN households h ON h.id = hc.household_id
         JOIN villages v ON v.id = h.village_id
         WHERE hc.lot_id = $1 ${villageWhere}
         ORDER BY hc.weight_kg DESC, hc.id ASC`;

    const { rows } = await this.db.query(sql, params);
    return { data: camelRows(rows) };
  }

  async upsertContribution(lotId: number, dto: UpsertContributionDto, user: AuthUser, ip?: string) {
    const hasPlots = await plotsTableExists(this.db);
    let preCheckedPlotCode = "";
    if (dto.plotCode && dto.plotCode.trim()) {
      preCheckedPlotCode = (await assertPlotOwned(this.db, dto.householdId, dto.plotCode)).trim().toUpperCase();
    }

    let savedId = 0;
    let resolvedPlotCode = preCheckedPlotCode;
    const client = await this.db.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        `SELECT set_config('puc.actor_user_id', $1, true),
                set_config('puc.actor_name', $2, true),
                set_config('puc.actor_role', $3, true)`,
        [String(user.id), user.fullName || "", user.role || ""],
      );

      const lot = await client.query<{
        id: number;
        harvested_on: string;
        status: string;
        coop_code: string | null;
        enterprise_id: number | null;
        created_at: Date | string;
      }>(
        `SELECT id, harvested_on::text AS harvested_on, status, coop_code, enterprise_id, created_at
         FROM harvest_lots
         WHERE id = $1
         FOR UPDATE`,
        [lotId],
      );
      if (lot.rowCount === 0 || !lot.rows[0]) throw notFound("Không tìm thấy lô hàng.");
      const lotRow = lot.rows[0];
      await assertLotRowInScope(client, lotRow, user, "Không tìm thấy lô hàng.");
      if (lotRow.status === "revoked") {
        throw badRequest("Lô hàng đã thu hồi, không thể thay đổi danh sách đóng góp.");
      }
      const lotHarvestedOn = String(lotRow.harvested_on).slice(0, 10);
      const seasonYear = Number(lotHarvestedOn.slice(0, 4)) || new Date().getFullYear();

      const household = await client.query<{ id: number; status: string; village_id: number; village_name: string | null }>(
        `SELECT h.id, h.status, h.village_id, v.name AS village_name
         FROM households h
         LEFT JOIN villages v ON v.id = h.village_id
         WHERE h.id = $1`,
        [dto.householdId],
      );
      if (household.rowCount === 0 || !household.rows[0]) throw badRequest("Hộ nông dân không tồn tại.");
      const hhRow = household.rows[0];
      const officerVillageName = await resolveOfficerVillageName(this.db, user);
      if (!isStaffInParcelScope(user, { villageId: hhRow.village_id, villageName: hhRow.village_name }, officerVillageName)) {
        throw forbidden("Hộ nông dân không thuộc thôn hoặc địa bàn quản lý của bạn.");
      }
      if (hhRow.status === "violation" || hhRow.status === "pending") {
        throw badRequest("Hộ nông dân đang chờ duyệt hoặc đang có vi phạm chưa khắc phục, không được đưa vào lô thu hoạch.");
      }

      if (resolvedPlotCode) {
        if (hasPlots) {
          const pRow = await client.query<{ status: string }>(
            "SELECT status FROM plots WHERE household_id = $1 AND upper(code) = upper($2) LIMIT 1",
            [dto.householdId, resolvedPlotCode],
          );
          if (pRow.rows[0] && (pRow.rows[0].status === "violation" || pRow.rows[0].status === "pending")) {
            throw badRequest(
              `Thửa "${resolvedPlotCode}" đang chờ duyệt hoặc đang có vi phạm, không được đưa vào lô thu hoạch.`,
            );
          }
        }
      } else if (hasPlots) {
        const autoPlot = await client.query<{ code: string; status: string }>(
          `SELECT code, status FROM plots
           WHERE household_id = $1 AND code IS NOT NULL AND btrim(code) <> ''
           ORDER BY (status = 'approved') DESC, id ASC
           LIMIT 1`,
          [dto.householdId],
        );
        if (autoPlot.rows[0]) {
          if (autoPlot.rows[0].status === "violation" || autoPlot.rows[0].status === "pending") {
            throw badRequest(
              `Thửa "${autoPlot.rows[0].code}" của hộ đang chờ duyệt hoặc đang có vi phạm, không được đưa vào lô thu hoạch.`,
            );
          }
          resolvedPlotCode = autoPlot.rows[0].code.trim().toUpperCase();
        }
      }

      // Dự phòng khi CSDL không có bảng plots hoặc hộ chưa có dòng trong plots: dò từ hạn ngạch thửa và biển QR đầu vườn
      if (!resolvedPlotCode) {
        const fallbackPlot = await client.query<{ plot_code: string }>(
          `SELECT plot_code FROM (
             SELECT plot_code,
                    CASE WHEN season_year = $2 THEN 0 ELSE 1 END AS prio,
                    season_year AS sort_year,
                    id AS sort_id
             FROM plot_season_quotas
             WHERE household_id = $1 AND plot_code IS NOT NULL AND btrim(plot_code) <> ''
             UNION ALL
             SELECT plot_code, 2 AS prio, 0 AS sort_year, 0 AS sort_id
             FROM plot_signboard_tokens
             WHERE household_id = $1 AND plot_code IS NOT NULL AND btrim(plot_code) <> ''
           ) fb
           ORDER BY prio ASC, sort_year DESC, sort_id ASC, plot_code ASC
           LIMIT 1`,
          [dto.householdId, seasonYear],
        );
        if (fallbackPlot.rows[0]?.plot_code) {
          resolvedPlotCode = fallbackPlot.rows[0].plot_code.trim().toUpperCase();
        }
      }

      await assertContributionLabAndPhiSafeInTx(client, dto.householdId, resolvedPlotCode, lotHarvestedOn);
      await assertPlotSeasonQuotaInTx(
        client,
        seasonYear,
        resolvedPlotCode,
        lotId,
        dto.householdId,
        dto.weightKg,
      );

      if (lotRow.status === "delivered" || lotRow.status === "exported") {
        const sealedContribution = await client.query<{ id: number }>(
          `SELECT id FROM harvest_contributions
           WHERE lot_id = $1
             AND household_id = $2
             AND upper(plot_code) = upper($3)
             AND (created_at <= now() - interval '24 hours' OR created_at <= $4::timestamptz + interval '1 second')
           LIMIT 1`,
          [lotId, dto.householdId, resolvedPlotCode, new Date(lotRow.created_at).toISOString()],
        );
        if ((sealedContribution.rowCount ?? 0) > 0) {
          throw badRequest("Lô hàng đã giao hoặc đã xuất khẩu, không thể sửa đổi đóng góp đã niêm phong.");
        }
      }

      const { rows } = await client.query<{ id: number }>(
        `INSERT INTO harvest_contributions (lot_id, household_id, plot_code, weight_kg)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (lot_id, household_id, plot_code) DO UPDATE SET weight_kg = EXCLUDED.weight_kg
         RETURNING id`,
        [lotId, dto.householdId, resolvedPlotCode, dto.weightKg],
      );
      savedId = rows[0].id;

      await client.query(
        `UPDATE harvest_lots
         SET household_count = (SELECT count(DISTINCT household_id)::int FROM harvest_contributions WHERE lot_id = $1)
         WHERE id = $1`,
        [lotId],
      );

      await client.query("COMMIT");
    } catch (e) {
      await client.query("ROLLBACK");
      throw e;
    } finally {
      client.release();
    }

    await this.syncLotSupplyChainEvents(lotId, user);

    await this.audit.write(
      { ip, user },
      {
        action: "Ghi đóng góp lô thu hoạch",
        object: `${this.config.label} #${lotId}`,
        detail: `Mã hộ: #${dto.householdId}${resolvedPlotCode ? ` - Mã thửa: ${resolvedPlotCode}` : ""} - Khối lượng: ${dto.weightKg} kg`,
      },
    );

    const saved = await this.db.query(
      `SELECT hc.id, hc.lot_id, hc.household_id, NULLIF(hc.plot_code, '') AS plot_code,
              h.code AS household_code, h.name AS household_name,
              v.name AS village_name, h.phone, hc.weight_kg::float8 AS weight_kg, hc.created_at
       FROM harvest_contributions hc
       JOIN households h ON h.id = hc.household_id
       JOIN villages v ON v.id = h.village_id
       WHERE hc.id = $1`,
      [savedId],
    );
    return camelRow(saved.rows[0]);
  }

  async removeContribution(lotId: number, contributionId: number, user: AuthUser, ip?: string) {
    const lotRes = await this.db.query<{
      id: number;
      status: string;
      coop_code: string | null;
      enterprise_id: number | null;
      created_at: Date | string;
    }>("SELECT id, status, coop_code, enterprise_id, created_at FROM harvest_lots WHERE id = $1", [lotId]);
    if (lotRes.rowCount === 0 || !lotRes.rows[0]) throw notFound("Không tìm thấy lô hàng.");
    await assertLotRowInScope(this.db, lotRes.rows[0], user, "Không tìm thấy lô hàng.");
    if (lotRes.rows[0].status === "revoked") {
      throw badRequest("Lô hàng đã thu hồi, không thể xóa đóng góp.");
    }
    if (lotRes.rows[0].status === "delivered" || lotRes.rows[0].status === "exported") {
      const sealedCheck = await this.db.query<{ sealed: boolean }>(
        `SELECT (created_at <= now() - interval '24 hours' OR created_at <= $3::timestamptz + interval '1 second') AS sealed
         FROM harvest_contributions
         WHERE id = $1 AND lot_id = $2`,
        [contributionId, lotId, new Date(lotRes.rows[0].created_at).toISOString()],
      );
      if (sealedCheck.rows[0]?.sealed) {
        throw badRequest("Lô hàng đã giao hoặc đã xuất khẩu, không thể xóa đóng góp đã niêm phong.");
      }
    }

    const contribCheck = await this.db.query<{ household_id: number }>(
      "SELECT household_id FROM harvest_contributions WHERE id = $1 AND lot_id = $2",
      [contributionId, lotId],
    );
    if (contribCheck.rowCount === 0 || !contribCheck.rows[0]) {
      throw notFound("Không tìm thấy đóng góp này.");
    }
    if (user.role !== "enterprise") {
      await assertHouseholdInScope(this.db, { householdId: contribCheck.rows[0].household_id }, user);
    }

    const deleted = await this.db.withActorTransaction(user, (client) =>
      client.query("DELETE FROM harvest_contributions WHERE id = $1 AND lot_id = $2 RETURNING id", [
        contributionId,
        lotId,
      ]),
    );
    if (deleted.rowCount === 0) throw notFound("Không tìm thấy đóng góp này.");

    await this.db.query(
      `UPDATE harvest_lots
       SET household_count = (SELECT count(DISTINCT household_id)::int FROM harvest_contributions WHERE lot_id = $1)
       WHERE id = $1`,
      [lotId],
    );

    await this.syncLotSupplyChainEvents(lotId, user);

    await this.audit.write(
      { ip, user },
      {
        action: "Xóa đóng góp lô thu hoạch",
        object: `${this.config.label} #${lotId}`,
        detail: `Đóng góp #${contributionId}`,
      },
    );
    return { ok: true };
  }

  /** Lấy danh sách thửa đất nhẹ của một hộ để chọn khi gom lô (4a: Lô và Thửa nguồn). */
  async listHouseholdPlots(householdId: number, user: AuthUser) {
    return listHouseholdPlotsHelper(this.db, householdId, user);
  }

  /**
   * (4a) Truy vết sự cố hai chiều Lô và Thửa nguồn:
   * - Truyền `plotCode`: biết ngay thửa đất (ví dụ mẫu Cd không đạt) đã đóng góp vào những lô thu hoạch nào.
   * - Truyền `lotCode`: truy ngược từ một lô hàng (hoặc mã thùng/token QR) về toàn bộ các thửa nguồn và hộ nông dân.
   */
  async traceIncident(query: { plotCode?: string; lotCode?: string }, user: AuthUser) {
    return traceIncidentHelper(this.db, query, user);
  }

  /** Danh sách và cập nhật trạng thái thời gian thực của Mã số vùng trồng (PUC - 4c). */
  async listGrowingZones(user?: AuthUser) {
    return listGrowingZonesHelper(this.db, user);
  }

  async updateGrowingZoneStatus(code: string, dto: UpdateGrowingZoneStatusDto, user: AuthUser, ip?: string) {
    return updateGrowingZoneStatusHelper(this.db, this.audit, code, dto, user, ip);
  }

  /**
   * Tính toán dự kiến ngày thu hoạch của từng thửa/hộ dựa trên nhật ký chăm sóc (ra hoa, thụ phấn,
   * tỉa quả, bao trái…) kết hợp kiểm tra thời gian cách ly thuốc BVTV (PHI) và trạng thái gửi thông báo.
   */
  async listHarvestPlan(user: AuthUser, query: { q?: string; status?: string } = {}) {
    return listHarvestPlanHelper(this.db, user, query);
  }

  /** Gửi thông báo lịch thu hoạch dự kiến từ HTX đến tài khoản hộ dân. */
  async notifyHarvestPlan(dto: NotifyHarvestPlanDto, user: AuthUser, ip?: string) {
    return notifyHarvestPlanHelper(this.db, this.notifications, this.audit, dto, user, ip);
  }

  /** Nhật ký minh bạch mọi lượt truy cập dữ liệu chi tiết QR (ai xem, vai trò, lô nào, thời điểm, kết quả phạm vi). */
  async listTraceAccessLogs(
    params: { lotCode?: string; q?: string; scopeGranted?: string; limit?: number; page?: number },
    user?: AuthUser,
  ) {
    return listTraceAccessLogsHelper(this.db, params, user);
  }

  /** Danh sách hạn ngạch sản lượng đầu vụ từng thửa và mức sử dụng thực tế (Mass-Balance). */
  async listPlotQuotas(params: { seasonYear?: number; q?: string }, user: AuthUser) {
    return listPlotQuotasHelper(this.db, params, user);
  }

  /** Cập nhật hoặc thêm mới hạn ngạch sản lượng thẩm định đầu vụ cho một thửa đất. */
  async upsertPlotQuota(dto: UpsertPlotQuotaDto, user: AuthUser, ip?: string) {
    return upsertPlotQuotaHelper(this.db, this.audit, dto, user, ip);
  }

  /** Danh sách Bảng QR Định Danh Thửa Đất phục vụ in bảng gắn đầu vườn cho xã / HTX. */
  async listPlotSignboards(params: { q?: string }, user: AuthUser) {
    return listPlotSignboardsHelper(this.db, params, user);
  }

  /** Danh sách Thẻ Đoàn Thẩm định Thực địa (Field Audit Passes) - ẩn mã bí mật pass_token. */
  async listFieldAuditPasses(user?: AuthUser) {
    return listFieldAuditPassesHelper(this.db, user);
  }

  /** Cấp mới Thẻ Đoàn Thẩm định Thực địa có thời hạn (24h - 336h) cho đoàn đối tác / đoàn tỉnh. */
  async createFieldAuditPass(dto: CreateFieldAuditPassDto, user: AuthUser, ip?: string) {
    return createFieldAuditPassHelper(this.db, this.audit, dto, user, ip);
  }

  /** Thu hồi từ xa Thẻ Đoàn Thẩm định Thực địa. */
  async revokeFieldAuditPass(id: number, user: AuthUser, ip?: string) {
    return revokeFieldAuditPassHelper(this.db, this.audit, id, user, ip);
  }

  /** Đọc cấu hình Bảo chứng Chính quyền Tỉnh và UBND Xã cho mô hình điểm cấp xã. */
  async getEndorsementConfig(user?: AuthUser) {
    return getEndorsementConfigHelper(this.db, user);
  }

  /** Cập nhật cấu hình Bảo chứng Chính quyền Tỉnh và UBND Xã (chỉ Quản trị viên / Cán bộ HTX trong phạm vi). */
  async updateEndorsementConfig(dto: UpdateEndorsementConfigDto, user: AuthUser, ip?: string) {
    return updateEndorsementConfigHelper(this.db, this.audit, dto, user, ip);
  }
}
