import { Injectable } from "@nestjs/common";
import type { AuthUser } from "../../auth/auth-user";
import { can, isAdminPrivilegedRole } from "../../auth/permissions";
import {
  CUNE_ADMIN_LOCATION,
  EAKHAL_ADMIN_LOCATION,
  isStaffInCuneCoopScope,
  matchesJurisdiction,
  villageScope,
} from "../../common/crud/village-scope";
import { camelRow, camelRows } from "../../common/sql/rows";
import { hasPublicColumn, hasPublicTable } from "../../common/sql/schema-cache";
import { DatabaseService } from "../../database/database.service";
import { INSPECTION_ROLES } from "../../portal/common/admin-links";
import { buildHarvestContributionScope, buildHarvestLotScope } from "../harvest/harvest.service";
import { TODAY_VN_SQL } from "../shared/state";

interface DashboardRawCounts {
  households: number;
  registeredHouseholds: number;
  plots: number;
  areaHa: number;
  qualifiedHouseholds: number;
  openViolations: number;
  pendingApprovals: number;
  pendingSignups: number;
  pendingPasswordResets: number;
  pendingDeclarations: number;
  pendingDeletions: number;
  pendingTraceRequests: number;
  labTests: number;
  labTestsPassed: number;
  harvestTons: number;
  harvestLots: number;
  trainingCourses: number;
  upcomingScheduleCount: number;
  journalLast30Days: number;
  householdStatus: { status: string; count: number }[];
}

interface DashboardListsRow {
  recent_violations: Record<string, unknown>[];
  pending_approvals: Record<string, unknown>[];
  upcoming_schedule: Record<string, unknown>[];
}

interface DashboardActivitySeriesRow {
  daily_activity: Record<string, unknown>[];
  hourly_activity: Record<string, unknown>[];
  active_households_by_range: Record<string, number>;
}

@Injectable()
export class DashboardService {
  /** Bảng plots (PostGIS) có hay không gần như không đổi khi đang chạy: chỉ kiểm tra 1 lần rồi lưu lại. */
  private plotsTableExists: Promise<boolean> | null = null;

  constructor(private readonly db: DatabaseService) {}

  private hasPlotsTable(): Promise<boolean> {
    if (!this.plotsTableExists) {
      this.plotsTableExists = this.db
        .query<{ reg: string | null }>("SELECT to_regclass('public.plots') AS reg")
        .then((res) => res.rows[0]?.reg !== null)
        .catch((error: unknown) => {
          this.plotsTableExists = null; // lỗi tạm thời: lần sau kiểm tra lại
          throw error;
        });
    }
    return this.plotsTableExists;
  }

  async summary(user: AuthUser) {
    // Khóa bộ đệm phải chứa đủ mọi chiều phạm vi dữ liệu để hai tài khoản khác phạm vi không dùng chung số liệu.
    const scopeKey = [
      "dashboard:summary",
      user.role,
      `v=${user.villageId ?? "all"}`,
      `e=${user.enterpriseId ?? "none"}`,
      `c=${(user.coopCode || "HTX-CUNE").trim().toUpperCase()}`,
      `ac=${encodeURIComponent((user.assignedCommune ?? "").trim())}`,
      `ar=${encodeURIComponent((user.assignedRegion ?? "").trim())}`,
    ].join(":");
    if (this.db.cache) {
      return this.db.cache.getOrLoad(scopeKey, 15_000, ["dashboard"], () => this.computeSummary(user));
    }
    return this.computeSummary(user);
  }

  private async computeSummary(user: AuthUser) {
    const canReadHouseholds = can(user.role, "households", "read");
    const canReadApprovals = can(user.role, "approvals", "read");
    const canReadViolations = can(user.role, "violations", "read");
    const canReadRegistrations = can(user.role, "registrations", "read");
    const canReadHarvest = can(user.role, "harvest", "read");
    const canReadJournal = can(user.role, "journal", "read");
    const canReadSpray = can(user.role, "spray", "read");
    const canReadLabTests = can(user.role, "testing", "read");
    const canReadTraining = can(user.role, "training", "read");
    const canReadSchedule = can(user.role, "schedule", "read");
    const canReadDeclarations = can(user.role, "harvest-declarations", "read");
    const canReadDeletionRequests = can(user.role, "deletion-requests", "read");
    const canReadTraceRequests = can(user.role, "trace-requests", "read");
    // Lịch đột xuất chỉ hiển thị cho vai trò lập và thực hiện kiểm tra.
    const canSeeSuddenSchedule = INSPECTION_ROLES.includes(user.role);
    const isEnterprise = user.role === "enterprise";
    const inCoopScope = isStaffInCuneCoopScope(user, true);

    const countsParams: unknown[] = [];
    const hhScope = villageScope("h.village_id")(user, countsParams);
    const isVillageScoped = hhScope !== null;
    const hhWhere = hhScope ? `WHERE ${hhScope}` : "";
    const bindVillage = (col: string) => villageScope(col)(user, countsParams) ?? "true";

    const bindParam = (value: unknown) => {
      countsParams.push(value);
      return `$${countsParams.length}`;
    };
    const isAdmin = isAdminPrivilegedRole(user.role);

    const [
      hasPlots,
      hasDelReqTable,
      hasTraceReqTable,
      hasCareDeclarations,
      hasJournalCapturedAt,
      hasSprayCapturedAt,
    ] = await Promise.all([
      this.hasPlotsTable(),
      canReadDeletionRequests && inCoopScope
        ? hasPublicTable(this.db, "member_deletion_requests")
        : Promise.resolve(false),
      canReadTraceRequests && inCoopScope
        ? hasPublicTable(this.db, "trace_access_requests")
        : Promise.resolve(false),
      canReadJournal || canReadSpray
        ? hasPublicTable(this.db, "care_milestone_declarations")
        : Promise.resolve(false),
      canReadJournal
        ? hasPublicColumn(this.db, "journal_entries", "client_captured_at")
        : Promise.resolve(false),
      canReadSpray
        ? hasPublicColumn(this.db, "spray_records", "client_captured_at")
        : Promise.resolve(false),
    ]);
    const [hasPlotZoneCode, hasCareDeclaredAt] = await Promise.all([
      hasPlots ? hasPublicColumn(this.db, "plots", "zone_code") : Promise.resolve(false),
      hasCareDeclarations
        ? hasPublicColumn(this.db, "care_milestone_declarations", "declared_at")
        : Promise.resolve(false),
    ]);
    const dedupCareSpraySql =
      canReadJournal && canReadSpray && hasCareDeclarations
        ? "AND NOT EXISTS (SELECT 1 FROM care_milestone_declarations cmd WHERE cmd.spray_record_id = sr.id AND cmd.journal_entry_id IS NOT NULL)"
        : "";
    const canReadStandaloneCare = canReadJournal && hasCareDeclarations;
    const journalRecordedAtExpr = hasJournalCapturedAt
      ? "COALESCE(je.client_captured_at, je.created_at)"
      : "je.created_at";
    const sprayRecordedAtExpr = hasSprayCapturedAt
      ? "COALESCE(sr.client_captured_at, sr.created_at)"
      : "sr.created_at";
    const careRecordedAtExpr = hasCareDeclaredAt
      ? "COALESCE(cmd.declared_at, cmd.created_at)"
      : "cmd.created_at";

    const householdsCountExpr = !canReadHouseholds
      ? "0"
      : !isVillageScoped
        ? `(
             (SELECT count(*)::int FROM hh) +
             (
               SELECT coalesce(sum(v.household_count), 0)::int
               FROM villages v
               WHERE NOT EXISTS (SELECT 1 FROM households h0 WHERE h0.village_id = v.id)
             )
           )`
        : `(
             (SELECT count(*)::int FROM hh) +
             (
               SELECT coalesce(sum(v.household_count), 0)::int
               FROM villages v
               WHERE ${bindVillage("v.id")}
                 AND NOT EXISTS (SELECT 1 FROM households h0 WHERE h0.village_id = v.id)
             )
           )`;

    const plotsCountExpr = !canReadHouseholds
      ? "0"
      : hasPlots
        ? !isVillageScoped
          ? `(
               (
                 SELECT COALESCE(sum(
                   CASE WHEN COALESCE(hp.p_cnt, 0) > 0 THEN hp.p_cnt ELSE hh.plot_count END
                 ), 0)::int
                 FROM hh
                 LEFT JOIN (
                   SELECT household_id, count(*)::int AS p_cnt
                   FROM plots
                   WHERE household_id IS NOT NULL
                   GROUP BY household_id
                 ) hp ON hp.household_id = hh.id
               ) +
               (SELECT count(*)::int FROM plots WHERE household_id IS NULL) +
               (
                 SELECT COALESCE(sum(v.plot_count), 0)::int
                 FROM villages v
                 WHERE NOT EXISTS (SELECT 1 FROM households h0 WHERE h0.village_id = v.id)
                   AND NOT EXISTS (
                     SELECT 1 FROM plots p0
                     WHERE p0.household_id IS NULL AND lower(btrim(p0.village)) = lower(btrim(v.name))
                   )
               )
             )`
          : (() => {
              const v0Cond = bindVillage("v0.id");
              return `(
               (
                 SELECT COALESCE(sum(
                   CASE WHEN COALESCE(hp.p_cnt, 0) > 0 THEN hp.p_cnt ELSE hh.plot_count END
                 ), 0)::int
                 FROM hh
                 LEFT JOIN (
                   SELECT household_id, count(*)::int AS p_cnt
                   FROM plots
                   WHERE household_id IS NOT NULL
                   GROUP BY household_id
                 ) hp ON hp.household_id = hh.id
               ) +
               (
                 SELECT count(*)::int
                 FROM plots p0
                 JOIN villages v0 ON ${v0Cond}
                 WHERE p0.household_id IS NULL AND lower(btrim(p0.village)) = lower(btrim(v0.name))
               ) +
               (
                 SELECT COALESCE(sum(v0.plot_count), 0)::int
                 FROM villages v0
                 WHERE ${v0Cond}
                   AND NOT EXISTS (SELECT 1 FROM households h0 WHERE h0.village_id = v0.id)
                   AND NOT EXISTS (
                     SELECT 1 FROM plots p0
                     WHERE p0.household_id IS NULL AND lower(btrim(p0.village)) = lower(btrim(v0.name))
                   )
               )
             )`;
            })()
        : !isVillageScoped
          ? `(
               (SELECT COALESCE(sum(hh.plot_count), 0)::int FROM hh) +
               (
                 SELECT COALESCE(sum(v.plot_count), 0)::int
                 FROM villages v
                 WHERE NOT EXISTS (SELECT 1 FROM households h0 WHERE h0.village_id = v.id)
               )
             )`
          : `(
               (SELECT COALESCE(sum(hh.plot_count), 0)::int FROM hh) +
               (
                 SELECT COALESCE(sum(v.plot_count), 0)::int
                 FROM villages v
                 WHERE ${bindVillage("v.id")}
                   AND NOT EXISTS (SELECT 1 FROM households h0 WHERE h0.village_id = v.id)
               )
             )`;

    const areaHaExpr = !canReadHouseholds
      ? "0::float8"
      : hasPlots
        ? !isVillageScoped
          ? `ROUND(
               (
                 (
                   SELECT COALESCE(sum(
                     CASE WHEN COALESCE(hp.p_cnt, 0) > 0 THEN hp.p_area ELSE hh.area_ha END
                   ), 0)::numeric
                   FROM hh
                   LEFT JOIN (
                     SELECT household_id, count(*)::int AS p_cnt, COALESCE(sum(area_ha), 0)::numeric AS p_area
                     FROM plots
                     WHERE household_id IS NOT NULL
                     GROUP BY household_id
                   ) hp ON hp.household_id = hh.id
                 ) +
                 (SELECT COALESCE(sum(area_ha), 0)::numeric FROM plots WHERE household_id IS NULL) +
                 (
                   SELECT COALESCE(sum(v.area_ha), 0)::numeric
                   FROM villages v
                   WHERE NOT EXISTS (SELECT 1 FROM households h0 WHERE h0.village_id = v.id)
                     AND NOT EXISTS (
                       SELECT 1 FROM plots p0
                       WHERE p0.household_id IS NULL AND lower(btrim(p0.village)) = lower(btrim(v.name))
                     )
                 )
               )::numeric,
               2
             )::float8`
          : (() => {
              const v0Cond = bindVillage("v0.id");
              return `ROUND(
               (
                 (
                   SELECT COALESCE(sum(
                     CASE WHEN COALESCE(hp.p_cnt, 0) > 0 THEN hp.p_area ELSE hh.area_ha END
                   ), 0)::numeric
                   FROM hh
                   LEFT JOIN (
                     SELECT household_id, count(*)::int AS p_cnt, COALESCE(sum(area_ha), 0)::numeric AS p_area
                     FROM plots
                     WHERE household_id IS NOT NULL
                     GROUP BY household_id
                   ) hp ON hp.household_id = hh.id
                 ) +
                 (
                   SELECT COALESCE(sum(p0.area_ha), 0)::numeric
                   FROM plots p0
                   JOIN villages v0 ON ${v0Cond}
                   WHERE p0.household_id IS NULL AND lower(btrim(p0.village)) = lower(btrim(v0.name))
                 ) +
                 (
                   SELECT COALESCE(sum(v0.area_ha), 0)::numeric
                   FROM villages v0
                   WHERE ${v0Cond}
                     AND NOT EXISTS (SELECT 1 FROM households h0 WHERE h0.village_id = v0.id)
                     AND NOT EXISTS (
                       SELECT 1 FROM plots p0
                       WHERE p0.household_id IS NULL AND lower(btrim(p0.village)) = lower(btrim(v0.name))
                     )
                 )
               )::numeric,
               2
             )::float8`;
            })()
        : !isVillageScoped
          ? `ROUND(
               (
                 (SELECT COALESCE(sum(hh.area_ha), 0)::numeric FROM hh) +
                 (
                   SELECT COALESCE(sum(v.area_ha), 0)::numeric
                   FROM villages v
                   WHERE NOT EXISTS (SELECT 1 FROM households h0 WHERE h0.village_id = v.id)
                 )
               )::numeric,
               2
             )::float8`
          : `ROUND(
               (
                 (SELECT COALESCE(sum(hh.area_ha), 0)::numeric FROM hh) +
                 (
                   SELECT COALESCE(sum(v.area_ha), 0)::numeric
                   FROM villages v
                   WHERE ${bindVillage("v.id")}
                     AND NOT EXISTS (SELECT 1 FROM households h0 WHERE h0.village_id = v.id)
                 )
               )::numeric,
               2
             )::float8`;

    const openViolationsExpr = canReadViolations
      ? isVillageScoped
        ? `(SELECT count(*)::int FROM violations v LEFT JOIN households h_v ON h_v.id = v.household_id WHERE v.status = 'open' AND (${bindVillage("h_v.village_id")}))`
        : "(SELECT count(*)::int FROM violations v WHERE v.status = 'open')"
      : "0";
    const pendingApprovalsExpr = canReadApprovals
      ? isVillageScoped
        ? `(SELECT count(*)::int FROM approvals a LEFT JOIN households h_a ON h_a.id = a.household_id WHERE a.status = 'pending' AND (${bindVillage("h_a.village_id")}))`
        : "(SELECT count(*)::int FROM approvals a WHERE a.status = 'pending')"
      : "0";
    const pendingSignupsExpr =
      canReadRegistrations && inCoopScope
        ? (() => {
            const signupScope = isVillageScoped ? `AND (${bindVillage("u.village_id")})` : "";
            return `(SELECT count(*)::int FROM users u WHERE u.status = 'pending' AND u.role = 'farmer' ${signupScope})`;
          })()
        : "0";
    const pendingPasswordResetsExpr =
      canReadRegistrations && inCoopScope
        ? (() => {
            const resetScope = !isVillageScoped
              ? ""
              : user.role === "village_officer" && user.villageId !== null && user.villageId !== undefined
                ? `AND (${bindVillage("COALESCE(h_pr.village_id, u.village_id)")})`
                : `AND (u.role <> 'farmer' OR (${bindVillage("COALESCE(h_pr.village_id, u.village_id)")}))`;
            return `(
              SELECT count(*)::int
              FROM password_reset_requests r
              JOIN users u ON u.id = r.user_id
              LEFT JOIN households h_pr ON h_pr.id = u.household_id
              WHERE r.status = 'pending'
                AND r.expires_at > now()
                AND (${isAdmin ? "true" : "(u.role = 'farmer' AND u.status = 'active')"})
                ${resetScope}
            )`;
          })()
        : "0";
    // Doanh nghiệp: chỉ phiếu đã xác thực của các hộ từng cung ứng vào lô hàng của chính mình.
    const labScope = !canReadLabTests
      ? null
      : isEnterprise
        ? user.enterpriseId
          ? `FROM lab_tests lt
             WHERE lt.record_status = 'verified'
               AND EXISTS (
                 SELECT 1 FROM harvest_contributions hc
                 JOIN harvest_lots hl ON hl.id = hc.lot_id
                 WHERE hc.household_id = lt.household_id AND hl.enterprise_id = ${bindParam(user.enterpriseId)}
               )`
          : "FROM lab_tests lt WHERE 1 = 0"
        : "FROM lab_tests lt JOIN hh ON hh.id = lt.household_id WHERE lt.record_status = 'verified'";
    const labTestsExpr = labScope ? `(SELECT count(*)::int ${labScope})` : "0";
    const labTestsPassedExpr = labScope ? `(SELECT count(*)::int ${labScope} AND lt.result = 'pass')` : "0";

    const harvestLotCond = canReadHarvest
      ? buildHarvestLotScope("hl", user, countsParams, { excludeRevoked: true })
      : "1 = 0";
    const harvestLotsExpr =
      !canReadHarvest || harvestLotCond === "1 = 0"
        ? "0"
        : `(SELECT count(*)::int FROM harvest_lots hl ${harvestLotCond ? `WHERE ${harvestLotCond}` : ""})`;
    const harvestTonsExpr = (() => {
      if (!canReadHarvest || harvestLotCond === "1 = 0") return "0::float8";
      if (!isEnterprise && isVillageScoped) {
        const contribCond = buildHarvestContributionScope("hc", "h_sc", "v_sc", user, countsParams);
        if (contribCond === "1 = 0") return "0::float8";
        return `(
          SELECT ROUND((COALESCE(SUM(hc.weight_kg), 0) / 1000.0)::numeric, 3)::float8
          FROM harvest_contributions hc
          JOIN harvest_lots hl ON hl.id = hc.lot_id
          LEFT JOIN households h_sc ON h_sc.id = hc.household_id
          LEFT JOIN villages v_sc ON v_sc.id = h_sc.village_id
          WHERE hl.status <> 'revoked'
            AND upper(COALESCE(hl.coop_code, 'HTX-CUNE')) = 'HTX-CUNE'
            ${contribCond ? `AND (${contribCond})` : ""}
        )`;
      }
      return `(SELECT COALESCE(SUM(hl.weight_tons), 0)::float8 FROM harvest_lots hl ${harvestLotCond ? `WHERE ${harvestLotCond}` : ""})`;
    })();

    const journalLast30Expr =
      canReadJournal || canReadSpray
        ? `(
             ${canReadJournal ? `(SELECT count(*)::int FROM journal_entries je JOIN hh ON hh.id = je.household_id WHERE je.entry_on >= ${TODAY_VN_SQL} - 29 AND je.entry_on <= ${TODAY_VN_SQL})` : "0"} +
             ${canReadSpray ? `(SELECT count(*)::int FROM spray_records sr JOIN hh ON hh.id = sr.household_id WHERE sr.sprayed_on >= ${TODAY_VN_SQL} - 29 AND sr.sprayed_on <= ${TODAY_VN_SQL} ${dedupCareSpraySql})` : "0"} +
             ${canReadStandaloneCare ? `(SELECT count(*)::int FROM care_milestone_declarations cmd JOIN hh ON hh.id = cmd.household_id WHERE cmd.journal_entry_id IS NULL AND cmd.spray_record_id IS NULL AND cmd.performed_on >= ${TODAY_VN_SQL} - 29 AND cmd.performed_on <= ${TODAY_VN_SQL})` : "0"}
           )`
        : "0";

    const countsQuery = this.db.query(
      `WITH hh AS (
         SELECT h.id, h.status, h.plot_count, h.area_ha
         FROM households h
         ${hhWhere}
       )
       SELECT
         ${householdsCountExpr} AS households,
         ${canReadHouseholds ? "(SELECT count(*)::int FROM hh)" : "0"} AS registered_households,
         ${plotsCountExpr} AS plots,
         ${areaHaExpr} AS area_ha,
         ${canReadHouseholds ? "(SELECT count(*)::int FROM hh WHERE hh.status = 'qualified')" : "0"} AS qualified_households,
         ${openViolationsExpr} AS open_violations,
         ${pendingApprovalsExpr} AS pending_approvals,
         ${pendingSignupsExpr} AS pending_signups,
         ${pendingPasswordResetsExpr} AS pending_password_resets,
         ${canReadDeclarations ? "(SELECT count(*)::int FROM harvest_declarations hd JOIN hh ON hh.id = hd.household_id WHERE hd.status = 'submitted')" : "0"} AS pending_declarations,
         ${hasDelReqTable ? "(SELECT count(*)::int FROM member_deletion_requests WHERE status = 'pending')" : "0"} AS pending_deletions,
         ${
           hasTraceReqTable
             ? (() => {
                 const commune = user.assignedCommune?.trim() || "";
                 if (!commune) {
                   return "(SELECT count(*)::int FROM trace_access_requests r WHERE r.status = 'pending')";
                 }
                 const inCune = matchesJurisdiction(commune, [CUNE_ADMIN_LOCATION]);
                 const inEaKhal = matchesJurisdiction(commune, [EAKHAL_ADMIN_LOCATION]);
                 if (!inCune && !inEaKhal) return "0";
                 const eaKhalExpr = `(COALESCE(r.puc_code, '') ~* '^66-PUC-SR0001-' OR r.scanned_code ~* '^(?:66-PUC-SR0001-|EK\\d)')`;
                 const cond = inEaKhal && !inCune ? `AND ${eaKhalExpr}` : inCune && !inEaKhal ? `AND NOT ${eaKhalExpr}` : "";
                 return `(SELECT count(*)::int FROM trace_access_requests r WHERE r.status = 'pending' ${cond})`;
               })()
             : "0"
         } AS pending_trace_requests,
         ${labTestsExpr} AS lab_tests,
         ${labTestsPassedExpr} AS lab_tests_passed,
         ${harvestTonsExpr} AS harvest_tons,
         ${harvestLotsExpr} AS harvest_lots,
         ${canReadTraining && (isEnterprise || inCoopScope) ? "(SELECT count(*)::int FROM training_courses)" : "0"} AS training_courses,
         ${
           canReadSchedule && inCoopScope
             ? `(SELECT count(*)::int FROM inspection_schedule WHERE scheduled_on >= ${TODAY_VN_SQL} ${canSeeSuddenSchedule ? "" : "AND kind <> 'sudden'"})`
             : "0"
         } AS upcoming_schedule_count,
         ${journalLast30Expr} AS "journalLast30Days",
         ${
           canReadHouseholds
             ? `COALESCE(
                  (
                    SELECT json_agg(json_build_object('status', s.status, 'count', s.count) ORDER BY s.status)
                    FROM (SELECT hh.status, count(*)::int AS count FROM hh GROUP BY hh.status) s
                  ),
                  '[]'::json
                )`
             : "'[]'::json"
         } AS household_status`,
      countsParams,
    );

    // Phân bổ theo thôn (số hộ, thửa, diện tích) chỉ dành cho vai trò được xem danh sách hộ.
    const villagesParams: unknown[] = [];
    const villagesWhereCond = canReadHouseholds ? villageScope("v.id")(user, villagesParams) : "false";
    const villagesWhere = villagesWhereCond ? `WHERE ${villagesWhereCond}` : "";

    const buildActivityHhWhere = (params: unknown[]) => {
      if (isEnterprise) {
        if (!user.enterpriseId) return "WHERE 1 = 0";
        params.push(user.enterpriseId);
        return `WHERE EXISTS (
          SELECT 1 FROM harvest_contributions hc
          JOIN harvest_lots hl ON hl.id = hc.lot_id
          WHERE hc.household_id = h.id AND hl.enterprise_id = $${params.length}
        )`;
      }
      const cond = villageScope("h.village_id")(user, params);
      return cond ? `WHERE ${cond}` : "";
    };

    const trendParams: unknown[] = [];
    const trendHhWhere = canReadJournal || canReadSpray ? buildActivityHhWhere(trendParams) : "";

    const dailyParams: unknown[] = [];
    const dailyHhWhere = canReadJournal || canReadSpray ? buildActivityHhWhere(dailyParams) : "";

    const listsParams: unknown[] = [];
    const listsViolCond = canReadViolations ? villageScope("h_v.village_id")(user, listsParams) : null;
    const listsApprCond = canReadApprovals ? villageScope("h_a.village_id")(user, listsParams) : null;

    const [countsRes, villagesRes, trendRes, dailyRes, listsRes] = await Promise.all([
      countsQuery,
      this.db.query(
        hasPlots
          ? `WITH hp AS (
               SELECT household_id,
                      COUNT(id)::int AS p_cnt,
                      COALESCE(SUM(area_ha), 0)::numeric AS p_area
                      ${hasPlotZoneCode ? ", MAX(NULLIF(btrim(zone_code), '')) AS p_zone" : ""}
               FROM plots
               WHERE household_id IS NOT NULL
               GROUP BY household_id
             ),
             up AS (
               SELECT v0.id AS village_id,
                      COUNT(p.id)::int AS p_cnt,
                      COALESCE(SUM(p.area_ha), 0)::numeric AS p_area
                      ${hasPlotZoneCode ? ", MAX(NULLIF(btrim(p.zone_code), '')) AS p_zone" : ""}
               FROM villages v0
               JOIN plots p ON p.household_id IS NULL AND lower(btrim(p.village)) = lower(btrim(v0.name))
               GROUP BY v0.id
             )
             SELECT v.id, v.name,
                    ${
                      hasPlotZoneCode
                        ? "COALESCE(MAX(hp.p_zone), MAX(up.p_zone), MAX(regexp_replace(h.code, '-(?:H|T)\\d+$', '', 'i')) FILTER (WHERE h.code ~* '^(?:66-PUC-|VN-)'))"
                        : "MAX(regexp_replace(h.code, '-(?:H|T)\\d+$', '', 'i')) FILTER (WHERE h.code ~* '^(?:66-PUC-|VN-)')"
                    } AS zone_code,
                    CASE WHEN count(h.id) > 0 THEN count(h.id)::int ELSE v.household_count END AS households,
                    count(h.id) FILTER (WHERE h.status = 'qualified')::int AS qualified,
                    CASE
                      WHEN count(h.id) > 0 OR COALESCE(MAX(up.p_cnt), 0) > 0
                        THEN (
                          COALESCE(sum(CASE WHEN COALESCE(hp.p_cnt, 0) > 0 THEN hp.p_cnt ELSE h.plot_count END), 0) +
                          COALESCE(MAX(up.p_cnt), 0)
                        )::int
                      ELSE v.plot_count
                    END AS plots,
                    CASE
                      WHEN count(h.id) > 0 OR COALESCE(MAX(up.p_cnt), 0) > 0
                        THEN ROUND(
                          (
                            COALESCE(sum(CASE WHEN COALESCE(hp.p_cnt, 0) > 0 THEN hp.p_area ELSE h.area_ha END), 0) +
                            COALESCE(MAX(up.p_area), 0)
                          )::numeric,
                          2
                        )::float8
                      ELSE v.area_ha::float8
                    END AS area_ha
             FROM villages v
             LEFT JOIN households h ON h.village_id = v.id
             LEFT JOIN hp ON hp.household_id = h.id
             LEFT JOIN up ON up.village_id = v.id
             ${villagesWhere}
             GROUP BY v.id, v.name, v.household_count, v.plot_count, v.area_ha
             ORDER BY v.id`
          : `SELECT v.id, v.name,
                    MAX(regexp_replace(h.code, '-(?:H|T)\\d+$', '', 'i')) FILTER (WHERE h.code ~* '^(?:66-PUC-|VN-)') AS zone_code,
                    CASE WHEN count(h.id) > 0 THEN count(h.id)::int ELSE v.household_count END AS households,
                    count(h.id) FILTER (WHERE h.status = 'qualified')::int AS qualified,
                    CASE WHEN count(h.id) > 0 THEN COALESCE(sum(h.plot_count), 0)::int ELSE v.plot_count END AS plots,
                    CASE WHEN count(h.id) > 0 THEN COALESCE(sum(h.area_ha), 0)::float8 ELSE v.area_ha::float8 END AS area_ha
             FROM villages v
             LEFT JOIN households h ON h.village_id = v.id
             ${villagesWhere}
             GROUP BY v.id, v.name, v.household_count, v.plot_count, v.area_ha
             ORDER BY v.id`,
        villagesParams,
      ),
      this.db.query(
        canReadJournal || canReadSpray
          ? `WITH scoped_hh AS (
               SELECT h.id
               FROM households h
               ${trendHhWhere}
             )
             SELECT to_char(m.month_start, 'YYYY-MM') AS month,
                    (${canReadJournal ? "COALESCE(j.cnt, 0)" : "0"} + ${canReadSpray ? "COALESCE(s.cnt, 0)" : "0"} + ${canReadStandaloneCare ? "COALESCE(c.cnt, 0)" : "0"})::int AS count
             FROM generate_series(
               date_trunc('month', ${TODAY_VN_SQL}) - interval '5 months',
               date_trunc('month', ${TODAY_VN_SQL}),
               interval '1 month'
             ) AS m(month_start)
             LEFT JOIN (
               SELECT date_trunc('month', je.entry_on) AS m_start, count(*)::int AS cnt
               FROM journal_entries je
               JOIN scoped_hh ON scoped_hh.id = je.household_id
               WHERE je.entry_on >= date_trunc('month', ${TODAY_VN_SQL}) - interval '5 months'
               GROUP BY 1
             ) j ON j.m_start = m.month_start
             LEFT JOIN (
               SELECT date_trunc('month', sr.sprayed_on) AS m_start, count(*)::int AS cnt
               FROM spray_records sr
               JOIN scoped_hh ON scoped_hh.id = sr.household_id
               WHERE sr.sprayed_on >= date_trunc('month', ${TODAY_VN_SQL}) - interval '5 months'
                 ${dedupCareSpraySql}
               GROUP BY 1
             ) s ON s.m_start = m.month_start
             ${
               canReadStandaloneCare
                 ? `LEFT JOIN (
                      SELECT date_trunc('month', cmd.performed_on) AS m_start, count(*)::int AS cnt
                      FROM care_milestone_declarations cmd
                      JOIN scoped_hh ON scoped_hh.id = cmd.household_id
                      WHERE cmd.journal_entry_id IS NULL
                        AND cmd.spray_record_id IS NULL
                        AND cmd.performed_on >= date_trunc('month', ${TODAY_VN_SQL}) - interval '5 months'
                      GROUP BY 1
                    ) c ON c.m_start = m.month_start`
                 : ""
             }
             ORDER BY m.month_start ASC`
          : `SELECT to_char(m.month_start, 'YYYY-MM') AS month,
                    0 AS count
             FROM generate_series(
               date_trunc('month', ${TODAY_VN_SQL}) - interval '5 months',
               date_trunc('month', ${TODAY_VN_SQL}),
               interval '1 month'
             ) AS m(month_start)
             ORDER BY m.month_start ASC`,
        trendParams,
      ),
      this.db.query<DashboardActivitySeriesRow>(
        canReadJournal || canReadSpray
          ? `WITH scoped_hh AS (
               SELECT h.id
               FROM households h
               ${dailyHhWhere}
             ),
             cur_slot AS (
               SELECT LEAST(
                 95,
                 GREATEST(
                   0,
                   (
                     EXTRACT(HOUR FROM (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'))::int * 4 +
                     FLOOR(EXTRACT(MINUTE FROM (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')) / 15)::int
                   )::int
                 )
               ) AS val
             ),
             raw_events AS (
               ${[
                 canReadJournal
                   ? `SELECT je.entry_on AS day_on, ${journalRecordedAtExpr} AS recorded_at, je.household_id, 1::int AS is_journal, 0::int AS is_spray
                      FROM journal_entries je
                      JOIN scoped_hh ON scoped_hh.id = je.household_id
                      WHERE je.entry_on >= ${TODAY_VN_SQL} - 364 AND je.entry_on <= ${TODAY_VN_SQL}`
                   : "",
                 canReadSpray
                   ? `SELECT sr.sprayed_on AS day_on, ${sprayRecordedAtExpr} AS recorded_at, sr.household_id, 0::int AS is_journal, 1::int AS is_spray
                      FROM spray_records sr
                      JOIN scoped_hh ON scoped_hh.id = sr.household_id
                      WHERE sr.sprayed_on >= ${TODAY_VN_SQL} - 364 AND sr.sprayed_on <= ${TODAY_VN_SQL}
                        ${dedupCareSpraySql}`
                   : "",
                 canReadStandaloneCare
                   ? `SELECT cmd.performed_on AS day_on, ${careRecordedAtExpr} AS recorded_at, cmd.household_id, 1::int AS is_journal, 0::int AS is_spray
                      FROM care_milestone_declarations cmd
                      JOIN scoped_hh ON scoped_hh.id = cmd.household_id
                      WHERE cmd.journal_entry_id IS NULL
                        AND cmd.spray_record_id IS NULL
                        AND cmd.performed_on >= ${TODAY_VN_SQL} - 364
                        AND cmd.performed_on <= ${TODAY_VN_SQL}`
                   : "",
               ]
                 .filter(Boolean)
                 .join("\n               UNION ALL\n               ")}
             ),
             daily_agg AS (
               SELECT day_on,
                      SUM(is_journal)::int AS j_cnt,
                      SUM(is_spray)::int AS s_cnt,
                      COUNT(DISTINCT household_id)::int AS hh_cnt
               FROM raw_events
               GROUP BY day_on
             ),
             hourly_agg AS (
               SELECT LEAST(
                        GREATEST(
                          CASE
                            WHEN (re.recorded_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date = ${TODAY_VN_SQL}
                              THEN (
                                EXTRACT(HOUR FROM (re.recorded_at AT TIME ZONE 'Asia/Ho_Chi_Minh'))::int * 4 +
                                FLOOR(EXTRACT(MINUTE FROM (re.recorded_at AT TIME ZONE 'Asia/Ho_Chi_Minh')) / 15)::int
                              )::int
                            ELSE 0
                          END,
                          0
                        ),
                        cur_slot.val
                      )::int AS slot,
                      SUM(re.is_journal)::int AS j_cnt,
                      SUM(re.is_spray)::int AS s_cnt,
                      COUNT(DISTINCT re.household_id)::int AS hh_cnt
               FROM raw_events re
               CROSS JOIN cur_slot
               WHERE re.day_on = ${TODAY_VN_SQL}
               GROUP BY 1
             )
             SELECT
               COALESCE(
                 (
                   SELECT json_agg(
                     json_build_object(
                       'date', to_char(d.day_start, 'YYYY-MM-DD'),
                       'label', to_char(d.day_start, 'DD/MM'),
                       'count', (COALESCE(da.j_cnt, 0) + COALESCE(da.s_cnt, 0))::int,
                       'journalCount', COALESCE(da.j_cnt, 0)::int,
                       'sprayCount', COALESCE(da.s_cnt, 0)::int,
                       'householdCount', COALESCE(da.hh_cnt, 0)::int
                     )
                     ORDER BY d.day_start ASC
                   )
                   FROM generate_series(${TODAY_VN_SQL} - 364, ${TODAY_VN_SQL}, interval '1 day') AS d(day_start)
                   LEFT JOIN daily_agg da ON da.day_on = d.day_start::date
                 ),
                 '[]'::json
               ) AS daily_activity,
               COALESCE(
                 (
                   SELECT json_agg(
                     json_build_object(
                       'date', to_char(${TODAY_VN_SQL}, 'YYYY-MM-DD'),
                       'slot', s.slot,
                       'hour', (s.slot / 4)::int,
                       'label', lpad(((s.slot / 4)::int)::text, 2, '0') || ':' || lpad((((s.slot % 4) * 15)::int)::text, 2, '0'),
                       'isFuture', (s.slot > cur_slot.val),
                       'count', (COALESCE(ha.j_cnt, 0) + COALESCE(ha.s_cnt, 0))::int,
                       'journalCount', COALESCE(ha.j_cnt, 0)::int,
                       'sprayCount', COALESCE(ha.s_cnt, 0)::int,
                       'householdCount', COALESCE(ha.hh_cnt, 0)::int
                     )
                     ORDER BY s.slot ASC
                   )
                   FROM cur_slot
                   CROSS JOIN generate_series(0, 95) AS s(slot)
                   LEFT JOIN hourly_agg ha ON ha.slot = s.slot
                 ),
                 '[]'::json
               ) AS hourly_activity,
               (
                 SELECT json_build_object(
                   '1D', COUNT(DISTINCT household_id) FILTER (WHERE day_on = ${TODAY_VN_SQL})::int,
                   '1W', COUNT(DISTINCT household_id) FILTER (WHERE day_on >= ${TODAY_VN_SQL} - 6)::int,
                   '1M', COUNT(DISTINCT household_id) FILTER (WHERE day_on >= ${TODAY_VN_SQL} - 29)::int,
                   '3M', COUNT(DISTINCT household_id) FILTER (WHERE day_on >= ${TODAY_VN_SQL} - 89)::int,
                   '6M', COUNT(DISTINCT household_id) FILTER (WHERE day_on >= ${TODAY_VN_SQL} - 179)::int,
                   '1Y', COUNT(DISTINCT household_id)::int
                 )
                 FROM raw_events
               ) AS active_households_by_range`
          : `WITH cur_slot AS (
               SELECT LEAST(
                 95,
                 GREATEST(
                   0,
                   (
                     EXTRACT(HOUR FROM (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'))::int * 4 +
                     FLOOR(EXTRACT(MINUTE FROM (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')) / 15)::int
                   )::int
                 )
               ) AS val
             )
             SELECT
               COALESCE(
                 (
                   SELECT json_agg(
                     json_build_object(
                       'date', to_char(d.day_start, 'YYYY-MM-DD'),
                       'label', to_char(d.day_start, 'DD/MM'),
                       'count', 0,
                       'journalCount', 0,
                       'sprayCount', 0,
                       'householdCount', 0
                     )
                     ORDER BY d.day_start ASC
                   )
                   FROM generate_series(${TODAY_VN_SQL} - 364, ${TODAY_VN_SQL}, interval '1 day') AS d(day_start)
                 ),
                 '[]'::json
               ) AS daily_activity,
               COALESCE(
                 (
                   SELECT json_agg(
                     json_build_object(
                       'date', to_char(${TODAY_VN_SQL}, 'YYYY-MM-DD'),
                       'slot', s.slot,
                       'hour', (s.slot / 4)::int,
                       'label', lpad(((s.slot / 4)::int)::text, 2, '0') || ':' || lpad((((s.slot % 4) * 15)::int)::text, 2, '0'),
                       'isFuture', (s.slot > cur_slot.val),
                       'count', 0,
                       'journalCount', 0,
                       'sprayCount', 0,
                       'householdCount', 0
                     )
                     ORDER BY s.slot ASC
                   )
                   FROM cur_slot
                   CROSS JOIN generate_series(0, 95) AS s(slot)
                 ),
                 '[]'::json
               ) AS hourly_activity,
               json_build_object('1D', 0, '1W', 0, '1M', 0, '3M', 0, '6M', 0, '1Y', 0) AS active_households_by_range`,
        dailyParams,
      ),
      this.db.query<DashboardListsRow>(
        `SELECT
           ${
             canReadViolations
               ? `COALESCE(
                    (
                      SELECT json_agg(
                        json_build_object(
                          'id', v.id,
                          'severity', v.severity,
                          'title', v.title,
                          'householdLabel', v.household_label,
                          'detectedOn', to_char(v.detected_on, 'YYYY-MM-DD'),
                          'status', v.status
                        )
                      )
                      FROM (
                        SELECT v.id, v.severity, v.title, v.household_label, v.detected_on, v.status
                        FROM violations v
                        ${listsViolCond ? "LEFT JOIN households h_v ON h_v.id = v.household_id" : ""}
                        WHERE v.status = 'open' ${listsViolCond ? `AND (${listsViolCond})` : ""}
                        ORDER BY v.detected_on DESC, v.id DESC
                        LIMIT 5
                      ) v
                    ),
                    '[]'::json
                  )`
               : "'[]'::json"
           } AS recent_violations,
           ${
             canReadApprovals
               ? `COALESCE(
                    (
                      SELECT json_agg(
                        json_build_object(
                          'id', a.id,
                          'code', a.code,
                          'applicantName', a.applicant_name,
                          'requestType', a.request_type,
                          'submittedOn', to_char(a.submitted_on, 'YYYY-MM-DD'),
                          'priority', a.priority
                        )
                      )
                      FROM (
                        SELECT a.id, a.code, a.applicant_name, a.request_type, a.submitted_on, a.priority
                        FROM approvals a
                        ${listsApprCond ? "LEFT JOIN households h_a ON h_a.id = a.household_id" : ""}
                        WHERE a.status = 'pending' ${listsApprCond ? `AND (${listsApprCond})` : ""}
                        ORDER BY a.submitted_on DESC, a.id DESC
                        LIMIT 5
                      ) a
                    ),
                    '[]'::json
                  )`
               : "'[]'::json"
           } AS pending_approvals,
           ${
             canReadSchedule && inCoopScope
               ? `COALESCE(
                    (
                      SELECT json_agg(
                        json_build_object(
                          'id', s.id,
                          'scheduledOn', to_char(s.scheduled_on, 'YYYY-MM-DD'),
                          'title', s.title,
                          'officer', s.officer,
                          'kind', s.kind,
                          'plotCount', s.plot_count
                        )
                      )
                      FROM (
                        SELECT id, scheduled_on, title, officer, kind, plot_count
                        FROM inspection_schedule
                        WHERE scheduled_on >= ${TODAY_VN_SQL}
                          ${canSeeSuddenSchedule ? "" : "AND kind <> 'sudden'"}
                        ORDER BY scheduled_on ASC, id ASC
                        LIMIT 5
                      ) s
                    ),
                    '[]'::json
                  )`
               : "'[]'::json"
           } AS upcoming_schedule`,
        listsParams,
      ),
    ]);

    const rawCounts = camelRow<DashboardRawCounts>(countsRes.rows[0]);

    const { harvestLots, householdStatus, ...restCounts } = rawCounts;
    const counts = {
      ...restCounts,
      pendingRegistrations: restCounts.pendingSignups + restCounts.pendingPasswordResets,
    };
    const listsRow = listsRes.rows[0];
    const activityRow = dailyRes.rows[0];

    return {
      counts,
      householdStatus,
      villages: camelRows(villagesRes.rows),
      journalTrend: camelRows(trendRes.rows),
      dailyActivity: activityRow?.daily_activity ?? [],
      hourlyActivity: activityRow?.hourly_activity ?? [],
      activeHouseholdsByRange: activityRow?.active_households_by_range ?? {},
      labTests: {
        total: counts.labTests,
        pass: counts.labTestsPassed,
        fail: Math.max(0, counts.labTests - counts.labTestsPassed),
      },
      recentViolations: listsRow?.recent_violations ?? [],
      pendingApprovals: listsRow?.pending_approvals ?? [],
      upcomingSchedule: listsRow?.upcoming_schedule ?? [],
      harvest: {
        lots: harvestLots,
        tons: counts.harvestTons,
      },
    };
  }
}
