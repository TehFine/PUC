import { createHash, timingSafeEqual } from "node:crypto";
import type { AuthUser } from "../../auth/auth-user";
import { can, isCoopStaffRole } from "../../auth/permissions";
import {
  CUNE_ADMIN_LOCATION,
  EAKHAL_ADMIN_LOCATION,
  matchesJurisdiction,
} from "../../common/crud/village-scope";
import { hasPublicTable } from "../../common/sql/schema-cache";
import { RateLimitException } from "../../common/throttler/rate-limit.policy";
import type { DatabaseService } from "../../database/database.service";
import {
  AUDIT_PASS_MAX_FAILS,
  AUDIT_PASS_WINDOW_MS,
  BG_REFRESH_VERIFIED_TTL_MS,
  MAX_VERIFIED_BG_KEYS,
  TIER_LABELS,
  TIER_RANK,
  TRACE_ROLE_LABELS_VN,
  UNIFORM_AUDIT_PASS_ERR,
  type AccessControlPayload,
  type EvaluatedTraceAccess,
  type ResolvedFieldAuditPass,
  type ResolvedTemporaryTraceGrant,
  type ResourceScopeTarget,
  type ScanWarningReason,
  type TraceAccessMemoryState,
  type TraceRequestContext,
  type TraceRuntimeDeps,
  type TraceVerificationResult,
  type ViewerTier,
} from "./traceability.types";

/**
 * Chỉ bỏ qua ghi nhật ký / tăng bộ đếm khi cùng tác nhân đã có ít nhất một lượt tra cứu đầy đủ
 * trên chính mã hồ sơ và mức quyền đó trong vòng 15 phút (chặn lạm dụng `?bg=1` ở lượt gọi đầu tiên để né kiểm toán).
 */
export function isVerifiedBackgroundRefresh(
  state: TraceAccessMemoryState,
  ctx: TraceRequestContext,
  canonicalCode: string,
  viewerTier: ViewerTier | "field_audit",
  scopeDenied: boolean,
): boolean {
  const actorPart = ctx.user?.id
    ? `u:${ctx.user.id}`
    : ctx.auditPass?.trim()
      ? `p:${createHash("sha256").update(ctx.auditPass.trim()).digest("hex").slice(0, 16)}`
      : `ip:${(ctx.ip || "local").trim()}:${(ctx.userAgent || "").slice(0, 48)}`;
  const key = `${actorPart}|${canonicalCode.trim().toUpperCase()}|${viewerTier}|${scopeDenied ? 1 : 0}`;
  const now = Date.now();

  if (ctx.isBackgroundRefresh) {
    const exp = state.recentLoggedAccesses.get(key);
    if (exp !== undefined && exp > now) {
      return true;
    }
  }

  if (!state.recentLoggedAccesses.has(key) && state.recentLoggedAccesses.size >= MAX_VERIFIED_BG_KEYS) {
    for (const [k, exp] of state.recentLoggedAccesses) {
      if (exp <= now) state.recentLoggedAccesses.delete(k);
    }
    if (state.recentLoggedAccesses.size >= MAX_VERIFIED_BG_KEYS) {
      const oldest = state.recentLoggedAccesses.keys().next().value;
      if (oldest !== undefined) state.recentLoggedAccesses.delete(oldest);
    }
  }
  state.recentLoggedAccesses.set(key, now + BG_REFRESH_VERIFIED_TTL_MS);
  return false;
}

export function checkAuditPassRateLimit(state: TraceAccessMemoryState, ip?: string): void {
  const key = (ip || "local").trim() || "local";
  const now = Date.now();
  const prev = state.failedAuditPassByIp.get(key);
  if (!prev) return;
  const recent = prev.filter((ts) => now - ts < AUDIT_PASS_WINDOW_MS);
  if (recent.length === 0) {
    state.failedAuditPassByIp.delete(key);
    return;
  }
  state.failedAuditPassByIp.set(key, recent);
  if (recent.length >= AUDIT_PASS_MAX_FAILS) {
    const oldestRecent = recent[0] ?? now;
    const retryAfterSeconds = Math.max(1, Math.ceil((oldestRecent + AUDIT_PASS_WINDOW_MS - now) / 1000));
    throw new RateLimitException(
      retryAfterSeconds,
      "Quá nhiều lần thử thẻ đoàn thẩm định không hợp lệ. Vui lòng thử lại sau ít phút.",
    );
  }
}

export function recordFailedAuditPassAttempt(state: TraceAccessMemoryState, ip?: string): void {
  const key = (ip || "local").trim() || "local";
  const now = Date.now();
  const recent = (state.failedAuditPassByIp.get(key) ?? []).filter((ts) => now - ts < AUDIT_PASS_WINDOW_MS);
  recent.push(now);

  if (!state.failedAuditPassByIp.has(key) && state.failedAuditPassByIp.size >= 5000) {
    for (const [candidateIp, timestamps] of state.failedAuditPassByIp) {
      if (timestamps.every((ts) => now - ts >= AUDIT_PASS_WINDOW_MS)) {
        state.failedAuditPassByIp.delete(candidateIp);
      }
    }
    if (state.failedAuditPassByIp.size >= 5000) {
      let evicted = false;
      for (const [candidateIp, timestamps] of state.failedAuditPassByIp) {
        if (timestamps.length < AUDIT_PASS_MAX_FAILS) {
          state.failedAuditPassByIp.delete(candidateIp);
          evicted = true;
          break;
        }
      }
      if (!evicted) {
        const oldestIp = state.failedAuditPassByIp.keys().next().value;
        if (oldestIp !== undefined) {
          state.failedAuditPassByIp.delete(oldestIp);
        }
      }
    }
  }

  state.failedAuditPassByIp.delete(key);
  state.failedAuditPassByIp.set(key, recent);
}

export function resolveRoleBaseTier(user?: AuthUser): ViewerTier {
  if (!user) return "public";
  if (
    user.role === "admin" ||
    user.role === "htx_head" ||
    user.role === "htx_deputy" ||
    user.role === "support_specialist" ||
    user.role === "inspector" ||
    user.role === "village_officer"
  ) {
    return "authority";
  }
  if (user.role === "enterprise" || user.role === "htx_officer") {
    return "enterprise";
  }
  return "public";
}

/**
 * Kiểm tra đồng thời Vai trò + Phạm vi quản lý (RBAC + Scope) trên máy chủ:
 * - Doanh nghiệp (enterprise): lot.enterprise_id == user.enterprise_id
 * - Cán bộ xã/thôn (village_officer): lô có thửa nguồn thuộc xã (assigned_commune) / thôn (village_id) của cán bộ
 * - Chi cục / Thanh tra (inspector): lô thuộc địa bàn được giao (assigned_region, mặc định Tỉnh Đắk Lắk)
 * - Quản trị / Cán bộ HTX (admin, htx_officer): lô thuộc HTX của họ (coop_code)
 * Nếu ngoài phạm vi -> hạ về bản Công khai và gắn cờ scopeDenied = true.
 */
export function evaluateAccessAndScope(
  ctx: TraceRequestContext,
  scope: ResourceScopeTarget,
): EvaluatedTraceAccess {
  const user = ctx.user;
  const roleBaseTier = resolveRoleBaseTier(user);
  if (!user || roleBaseTier === "public") {
    return {
      roleBaseTier: "public",
      actualTier: "public",
      viewerTier: "public",
      staffInScope: false,
      scopeDenied: false,
      scopeDeniedMessage: null,
      scopeReason: null,
    };
  }

  const kind = scope.targetKind ?? "lot";
  const entityVi =
    kind === "plot"
      ? "thửa đất"
      : kind === "household"
        ? "hồ sơ nông hộ"
        : kind === "box"
          ? "thùng đóng gói"
          : kind === "fruit" || kind === "farmer_stamp"
            ? "tem trái sầu riêng"
            : "lô hàng";

  let inScope = false;
  let scopeReason = "";

  if (user.role === "enterprise") {
    const userEntId = user.enterpriseId !== null && user.enterpriseId !== undefined ? Number(user.enterpriseId) : null;
    const lotEntId = scope.enterpriseId !== null && scope.enterpriseId !== undefined ? Number(scope.enterpriseId) : null;
    inScope = userEntId !== null && lotEntId !== null && userEntId === lotEntId;
    scopeReason = inScope
      ? `Thuộc cơ sở đóng gói hoặc doanh nghiệp phụ trách ${entityVi}`
      : `Hồ sơ ${entityVi} không thuộc cơ sở đóng gói hoặc doanh nghiệp của tài khoản này`;
  } else if (isCoopStaffRole(user.role)) {
    const userCoop = (user.coopCode || "HTX-CUNE").trim().toUpperCase();
    const lotCoop = (scope.coopCode || "HTX-CUNE").trim().toUpperCase();
    const communeRule = user.assignedCommune?.trim() || "";
    const communeOk = !communeRule || matchesJurisdiction(communeRule, scope.adminLocations);
    inScope = userCoop === lotCoop && communeOk;
    scopeReason = inScope
      ? `Thuộc phạm vi Hợp tác xã, mã ${lotCoop}`
      : !communeOk
        ? `Ngoài địa bàn xã được phân công, ${communeRule}`
        : `Ngoài phạm vi Hợp tác xã quản lý, mã ${userCoop}`;
  } else if (user.role === "village_officer") {
    const hasVillageRule = user.villageId !== null && user.villageId !== undefined;
    const hasCommuneRule = Boolean(user.assignedCommune && user.assignedCommune.trim());
    if (!hasVillageRule && !hasCommuneRule) {
      inScope = false;
      scopeReason = "Tài khoản cán bộ xã/thôn chưa được phân công địa bàn quản lý";
    } else {
      const villageOk = !hasVillageRule || scope.villageIds.includes(Number(user.villageId));
      const communeOk = !hasCommuneRule || matchesJurisdiction(user.assignedCommune!, scope.adminLocations);
      inScope = villageOk && communeOk;
      scopeReason = inScope
        ? `Hồ sơ ${entityVi} thuộc địa bàn xã/thôn được phân công`
        : `Hồ sơ ${entityVi} không thuộc xã/thôn được phân công quản lý`;
    }
  } else if (user.role === "inspector") {
    const region = (user.assignedRegion || "Tỉnh Đắk Lắk").trim();
    const communeRule = user.assignedCommune?.trim() || "";
    const communeOk = !communeRule || matchesJurisdiction(communeRule, scope.adminLocations);
    inScope = matchesJurisdiction(region, scope.adminLocations) && communeOk;
    scopeReason = inScope
      ? `Thuộc địa bàn được giao, ${region}`
      : `Ngoài địa bàn được giao, ${communeRule || region}`;
  }

  if (!inScope) {
    return {
      roleBaseTier,
      actualTier: "public",
      viewerTier: "public",
      staffInScope: false,
      scopeDenied: true,
      scopeDeniedMessage:
        kind === "lot"
          ? "Bạn không có quyền xem chi tiết lô này"
          : `Bạn không có quyền xem chi tiết ${entityVi} này`,
      scopeReason,
    };
  }

  const actualTier: ViewerTier = roleBaseTier;
  let viewerTier: ViewerTier = actualTier;
  if (ctx.requestedView === "public" || ctx.requestedView === "enterprise" || ctx.requestedView === "authority") {
    if (TIER_RANK[ctx.requestedView] <= TIER_RANK[actualTier]) {
      viewerTier = ctx.requestedView;
    }
  }

  return {
    roleBaseTier,
    actualTier,
    viewerTier,
    staffInScope: true,
    scopeDenied: false,
    scopeDeniedMessage: null,
    scopeReason,
  };
}

/**
 * Bộ lọc hộ nguồn cho dữ liệu Cấp 2 / Cấp 3 theo địa bàn của cán bộ xã/thôn, cán bộ HTX phân công xã hoặc thanh tra phân công xã.
 */
export function buildOfficerHouseholdFilter(
  user?: AuthUser,
): ((h: { villageId: number | null; adminLocations: string[] }) => boolean) | null {
  if (!user) return null;
  if (user.role === "village_officer") {
    const hasVillageRule = user.villageId !== null && user.villageId !== undefined;
    const commune = user.assignedCommune ? user.assignedCommune.trim() : "";
    if (!hasVillageRule && !commune) return () => false;
    return (h) => {
      const villageOk = !hasVillageRule || (h.villageId !== null && Number(h.villageId) === Number(user.villageId));
      const communeOk = !commune || matchesJurisdiction(commune, h.adminLocations);
      return villageOk && communeOk;
    };
  }
  if (isCoopStaffRole(user.role) || user.role === "inspector") {
    const commune = user.assignedCommune ? user.assignedCommune.trim() : "";
    const region = user.role === "inspector" ? (user.assignedRegion || "Tỉnh Đắk Lắk").trim() : "";
    const communeCoversAll =
      !commune ||
      (matchesJurisdiction(commune, [CUNE_ADMIN_LOCATION]) &&
        matchesJurisdiction(commune, [EAKHAL_ADMIN_LOCATION]));
    const regionCoversAll =
      user.role !== "inspector" ||
      (matchesJurisdiction(region, [CUNE_ADMIN_LOCATION]) &&
        matchesJurisdiction(region, [EAKHAL_ADMIN_LOCATION]));
    if (communeCoversAll && regionCoversAll) {
      return null;
    }
    return (h) => {
      const communeOk = !commune || matchesJurisdiction(commune, h.adminLocations);
      const regionOk = user.role !== "inspector" || matchesJurisdiction(region, h.adminLocations);
      return communeOk && regionOk;
    };
  }
  return null;
}

/** Quyền xem phiếu kiểm nghiệm nháp (chưa kiểm chứng) và vi phạm nội bộ theo đúng vai trò VÀ phạm vi địa bàn gốc trên máy chủ. */
export function resolveSensitiveTracePermissions(
  viewerTier: ViewerTier,
  user: AuthUser | undefined,
  access: EvaluatedTraceAccess,
) {
  const isAuthorityStaffInScope =
    viewerTier === "authority" &&
    access.staffInScope &&
    user !== undefined &&
    resolveRoleBaseTier(user) === "authority";
  return {
    canReadDraftLabs: isAuthorityStaffInScope && can(user.role, "testing", "read"),
    canReadViolations: isAuthorityStaffInScope && can(user.role, "violations", "read"),
  };
}

/** Chỉ cán bộ nhà nước / ban quản trị đã xác thực phiên VÀ thuộc đúng phạm vi quản lý gốc mới được xem SĐT gốc và họ tên hộ chưa đồng ý công khai. */
export function isInScopeAuthorityStaff(
  user: AuthUser | undefined,
  access: EvaluatedTraceAccess,
): boolean {
  return Boolean(user && access.staffInScope && resolveRoleBaseTier(user) === "authority");
}

/**
 * Kiểm tra doanh nghiệp có thực sự nhận nguyên liệu từ thửa đất / nông hộ này trong các lô hàng không bị thu hồi hay không.
 */
export async function resolveEnterprisePlotOrStampScope(
  db: DatabaseService,
  params: {
    user?: AuthUser;
    householdId: number | null;
    plotCode: string | null;
    linkedLotEnterpriseId: number | null;
    pucCode: string;
  },
): Promise<number | null> {
  if (params.user?.role !== "enterprise" || !params.user.enterpriseId) {
    return params.linkedLotEnterpriseId;
  }
  const viewerEntId = Number(params.user.enterpriseId);
  if (params.linkedLotEnterpriseId !== null && Number(params.linkedLotEnterpriseId) === viewerEntId) {
    return viewerEntId;
  }

  const contribMatch = await db.query<{ matched: boolean }>(
    `SELECT EXISTS (
       SELECT 1
       FROM harvest_contributions hc
       JOIN harvest_lots hl ON hl.id = hc.lot_id
       WHERE hl.status <> 'revoked'
         AND hl.enterprise_id = $1
         AND (
           ($2::text IS NOT NULL AND upper(btrim(COALESCE(hc.plot_code, ''))) = upper(btrim($2)))
           OR ($2::text IS NULL AND $3::bigint IS NOT NULL AND hc.household_id = $3)
           OR ($3::bigint IS NOT NULL AND hc.household_id = $3 AND COALESCE(btrim(hc.plot_code), '') = '')
         )
     ) AS matched`,
    [viewerEntId, params.plotCode, params.householdId],
  );
  if (contribMatch.rows[0]?.matched) {
    return viewerEntId;
  }

  return params.linkedLotEnterpriseId;
}

/**
 * Kiểm tra yêu cầu cấp quyền truy xuất đột xuất đã được Quản trị viên phê duyệt còn hiệu lực.
 */
export async function resolveApprovedAccessGrant(
  deps: TraceRuntimeDeps,
  ctx: TraceRequestContext,
  target: {
    scannedCode: string;
    targetKind?: "lot" | "box" | "fruit" | "farmer_stamp" | "plot" | "household";
    canonicalCodes?: Array<string | null | undefined>;
    resolvedLotCode: string | null;
    pucCode: string;
    coopCode?: string;
    distinctZoneCodes?: string[];
  },
  recordAccess = true,
): Promise<ResolvedTemporaryTraceGrant | null> {
  const rawToken = ctx.auditPass?.trim() || null;
  if (rawToken) {
    checkAuditPassRateLimit(deps.accessState, ctx.ip);
  }
  const userId = !ctx.suppressTemporaryGrant && ctx.user?.id ? Number(ctx.user.id) : null;
  if (!rawToken && !userId) {
    return null;
  }

  if (!(await hasPublicTable(deps.db, "trace_access_requests"))) {
    return null;
  }

  const res = await deps.db.query<{
    id: number;
    request_code: string;
    requester_user_id: number | null;
    requester_name: string;
    organization: string;
    scanned_code: string;
    target_kind: "lot" | "box" | "fruit" | "plot";
    resolved_lot_code: string | null;
    puc_code: string | null;
    granted_tier: "enterprise" | "authority" | null;
    scope_mode: "record" | "zone" | "coop";
    granted_pass_token: string | null;
    expires_at: Date | string;
    reviewed_by_name: string | null;
  }>(
    `SELECT id, request_code, requester_user_id, requester_name, organization,
            scanned_code, target_kind, resolved_lot_code, puc_code, granted_tier, scope_mode,
            granted_pass_token, expires_at, reviewed_by_name
     FROM trace_access_requests
     WHERE status = 'approved'
       AND expires_at > now()
       AND (
         ($1::text IS NOT NULL AND granted_pass_token = $1)
         OR ($2::bigint IS NOT NULL AND requester_user_id = $2)
       )
     ORDER BY (CASE WHEN $1::text IS NOT NULL AND granted_pass_token = $1 THEN 0 ELSE 1 END),
              (CASE WHEN granted_tier = 'authority' THEN 0 ELSE 1 END),
              id DESC
     LIMIT 8`,
    [rawToken, userId],
  );

  if (res.rows.length === 0) return null;

  const targetZones = (
    target.distinctZoneCodes !== undefined
      ? target.distinctZoneCodes
      : target.pucCode
        ? [target.pucCode]
        : []
  )
    .map((z) => z.trim().toUpperCase())
    .filter(Boolean);
  const scannedUpper = target.scannedCode.trim().toUpperCase();
  const candidateRecordCodes = new Set<string>([scannedUpper]);
  for (const c of target.canonicalCodes ?? []) {
    if (typeof c === "string" && c.trim()) {
      candidateRecordCodes.add(c.trim().toUpperCase());
    }
  }
  const lotUpper = target.resolvedLotCode ? target.resolvedLotCode.trim().toUpperCase() : null;
  const isLotUnitTarget =
    target.targetKind === "lot" || target.targetKind === "box" || target.targetKind === "fruit";
  const targetCoopUpper = (target.coopCode || "HTX-CUNE").trim().toUpperCase();

  for (const row of res.rows) {
    let matchedViaToken = false;
    if (rawToken && row.granted_pass_token) {
      const a = Buffer.from(rawToken, "utf8");
      const b = Buffer.from(row.granted_pass_token, "utf8");
      if (a.length === b.length && timingSafeEqual(a, b)) {
        const grantId = Number(row.id);
        const fpKey = `${(ctx.ip || "local").trim().toLowerCase()}|${(ctx.userAgent || "").trim().slice(0, 80).toLowerCase()}`;
        let seenFps = deps.accessState.grantFingerprints.get(grantId);
        if (!seenFps) {
          if (deps.accessState.grantFingerprints.size >= 5_000) {
            const oldest = deps.accessState.grantFingerprints.keys().next().value;
            if (oldest !== undefined) deps.accessState.grantFingerprints.delete(oldest);
          }
          seenFps = new Set<string>();
          deps.accessState.grantFingerprints.set(grantId, seenFps);
        }
        if (seenFps.has(fpKey) || seenFps.size < 4) {
          seenFps.add(fpKey);
          matchedViaToken = true;
        }
      }
    }
    const matchedViaUser =
      userId !== null &&
      row.requester_user_id !== null &&
      Number(row.requester_user_id) === userId;
    if (!matchedViaToken && !matchedViaUser) continue;

    let scopeMatches = false;
    const rowScannedUpper = row.scanned_code.trim().toUpperCase();
    const rowLotUpper = row.resolved_lot_code ? row.resolved_lot_code.trim().toUpperCase() : null;
    const rowPucUpper = row.puc_code ? row.puc_code.trim().toUpperCase() : null;
    const directRecordMatch = candidateRecordCodes.has(rowScannedUpper);
    const lotRecordMatch =
      isLotUnitTarget &&
      row.target_kind === "lot" &&
      Boolean(lotUpper && rowLotUpper && lotUpper === rowLotUpper);

    if (row.scope_mode === "coop") {
      scopeMatches = targetCoopUpper === "HTX-CUNE";
    } else if (row.scope_mode === "zone") {
      scopeMatches =
        directRecordMatch ||
        lotRecordMatch ||
        Boolean(rowPucUpper && targetZones.length > 0 && targetZones.every((z) => z === rowPucUpper));
    } else {
      scopeMatches = directRecordMatch || lotRecordMatch;
    }

    if (!scopeMatches) continue;

    const grantedTier: "enterprise" | "authority" = row.granted_tier ?? "enterprise";
    const isBg = isVerifiedBackgroundRefresh(deps.accessState, ctx, target.scannedCode, grantedTier, false);
    if (recordAccess && !isBg) {
      await deps.db.query(
        `UPDATE trace_access_requests
         SET access_count = access_count + 1,
             last_accessed_at = now()
         WHERE id = $1`,
        [row.id],
      );

      if (await hasPublicTable(deps.db, "trace_detail_access_logs")) {
        await deps.db.query(
          `INSERT INTO trace_detail_access_logs
             (user_id, username, full_name, user_role, viewer_tier, scanned_code, lot_code, scope_granted, scope_reason, ip, user_agent)
           VALUES ($1, $2, $3, $4, $5, $6, $7, true, $8, $9, $10)`,
          [
            ctx.user?.id ?? null,
            ctx.user?.username ?? row.request_code,
            ctx.user?.fullName ?? `${row.requester_name}, ${row.organization}`,
            ctx.user?.role ?? "delegation_guest",
            grantedTier,
            target.scannedCode,
            target.resolvedLotCode,
            `Được phê duyệt yêu cầu cấp quyền đột xuất, mã ${row.request_code}`,
            ctx.ip ?? null,
            ctx.userAgent ? ctx.userAgent.slice(0, 250) : null,
          ],
        );
      }
    }

    return {
      active: true,
      id: Number(row.id),
      requestCode: row.request_code,
      requesterName: row.requester_name,
      organization: row.organization,
      grantedTier,
      scopeMode: row.scope_mode,
      expiresAt: new Date(row.expires_at).toISOString(),
      reviewedByName: row.reviewed_by_name,
      matchedViaToken,
    };
  }

  return null;
}

export function elevateAccessWithGrant(
  baseAccess: EvaluatedTraceAccess,
  ctx: TraceRequestContext,
  grant: ResolvedTemporaryTraceGrant | null,
): EvaluatedTraceAccess {
  if (!grant || !grant.active) return baseAccess;
  const elevatedActual: ViewerTier =
    TIER_RANK[grant.grantedTier] > TIER_RANK[baseAccess.actualTier]
      ? grant.grantedTier
      : baseAccess.actualTier;
  let viewerTier: ViewerTier = elevatedActual;
  if (
    ctx.requestedView === "public" ||
    ctx.requestedView === "enterprise" ||
    ctx.requestedView === "authority"
  ) {
    if (TIER_RANK[ctx.requestedView] <= TIER_RANK[elevatedActual]) {
      viewerTier = ctx.requestedView;
    }
  }
  return {
    roleBaseTier: baseAccess.roleBaseTier,
    actualTier: elevatedActual,
    viewerTier,
    staffInScope: baseAccess.staffInScope,
    scopeDenied: false,
    scopeDeniedMessage: null,
    scopeReason: `Được cấp quyền tạm thời theo mã phê duyệt ${grant.requestCode}`,
  };
}

/**
 * Kiểm chứng Thẻ Đoàn Thẩm định Thực địa (Field Audit Pass) có thời hạn cho đối tác và đoàn khách mời.
 */
export async function resolveFieldAuditPass(
  deps: TraceRuntimeDeps,
  ctx: TraceRequestContext,
  pucCode: string,
  scannedCode: string,
  resolvedLotCode: string | null,
  recordAccess = true,
  distinctZoneCodes?: string[],
): Promise<ResolvedFieldAuditPass | null> {
  const rawPass = ctx.auditPass?.trim();
  if (!rawPass) return null;

  checkAuditPassRateLimit(deps.accessState, ctx.ip);

  if (rawPass.length < 12 || rawPass.length > 80) {
    recordFailedAuditPassAttempt(deps.accessState, ctx.ip);
    return { active: false, invalidReason: UNIFORM_AUDIT_PASS_ERR };
  }

  if (!(await hasPublicTable(deps.db, "field_audit_passes"))) {
    return { active: false, invalidReason: UNIFORM_AUDIT_PASS_ERR };
  }

  const res = await deps.db.query<{
    id: number;
    code: string;
    pass_token: string;
    delegation_name: string;
    organization: string | null;
    allowed_zone_code: string | null;
    default_lang: "vi" | "en" | "zh";
    expires_at: Date | string;
    status: string;
    issued_by_name: string;
  }>(
    `SELECT id, code, pass_token, delegation_name, organization, allowed_zone_code,
            default_lang, expires_at, status, issued_by_name
     FROM field_audit_passes
     WHERE pass_token = $1
     LIMIT 1`,
    [rawPass],
  );

  const row = res.rows[0];
  if (!row) {
    recordFailedAuditPassAttempt(deps.accessState, ctx.ip);
    return { active: false, invalidReason: UNIFORM_AUDIT_PASS_ERR };
  }

  const storedBuf = Buffer.from(row.pass_token, "utf8");
  const inputBuf = Buffer.from(rawPass, "utf8");
  if (storedBuf.length !== inputBuf.length || !timingSafeEqual(storedBuf, inputBuf)) {
    recordFailedAuditPassAttempt(deps.accessState, ctx.ip);
    return { active: false, invalidReason: UNIFORM_AUDIT_PASS_ERR };
  }

  if (row.status !== "active") {
    recordFailedAuditPassAttempt(deps.accessState, ctx.ip);
    return { active: false, invalidReason: UNIFORM_AUDIT_PASS_ERR };
  }
  const expMs = new Date(row.expires_at).getTime();
  if (Number.isNaN(expMs) || expMs <= Date.now()) {
    recordFailedAuditPassAttempt(deps.accessState, ctx.ip);
    return { active: false, invalidReason: UNIFORM_AUDIT_PASS_ERR };
  }
  if (row.allowed_zone_code && row.allowed_zone_code.trim()) {
    const allowedZone = row.allowed_zone_code.trim().toUpperCase();
    const zonesToCheck = (
      distinctZoneCodes !== undefined
        ? distinctZoneCodes
        : pucCode
          ? [pucCode]
          : []
    )
      .map((z) => z.trim().toUpperCase())
      .filter(Boolean);
    if (zonesToCheck.length === 0 || !zonesToCheck.every((z) => z === allowedZone)) {
      recordFailedAuditPassAttempt(deps.accessState, ctx.ip);
      return { active: false, invalidReason: UNIFORM_AUDIT_PASS_ERR };
    }
  }

  const isBg = isVerifiedBackgroundRefresh(deps.accessState, ctx, scannedCode, "field_audit", false);
  if (recordAccess && !isBg) {
    await deps.db.query(
      `UPDATE field_audit_passes
       SET access_count = access_count + 1,
           last_accessed_at = now()
       WHERE id = $1`,
      [row.id],
    );

    if (await hasPublicTable(deps.db, "trace_detail_access_logs")) {
      await deps.db.query(
        `INSERT INTO trace_detail_access_logs
           (user_id, username, full_name, user_role, viewer_tier, scanned_code, lot_code, scope_granted, scope_reason, ip, user_agent)
         VALUES (NULL, $1, $2, 'field_auditor', 'field_audit', $3, $4, true, $5, $6, $7)`,
        [
          row.code,
          row.delegation_name,
          scannedCode,
          resolvedLotCode,
          `Thẻ Đoàn Thẩm định Thực địa hợp lệ, mã ${row.code}`,
          ctx.ip ?? null,
          ctx.userAgent ? ctx.userAgent.slice(0, 250) : null,
        ],
      );
    }
  }

  return {
    active: true,
    id: Number(row.id),
    code: row.code,
    delegationName: row.delegation_name,
    organization: row.organization,
    allowedZoneCode: row.allowed_zone_code,
    defaultLang: row.default_lang || "zh",
    expiresAt: new Date(row.expires_at).toISOString(),
    issuedByName: row.issued_by_name,
    invalidReason: null,
  };
}

/**
 * Kiểm tra nhanh xem người gọi có đang mang Thẻ Đoàn Thẩm định hoặc Khóa Cấp quyền Tạm thời còn hiệu lực hay không.
 */
export async function hasActiveAuditPassToken(
  deps: TraceRuntimeDeps,
  ctx: TraceRequestContext,
): Promise<boolean> {
  const rawPass = ctx.auditPass?.trim();
  if (!rawPass) return false;
  checkAuditPassRateLimit(deps.accessState, ctx.ip);
  if (rawPass.length < 12 || rawPass.length > 80) {
    return false;
  }
  const inputBuf = Buffer.from(rawPass, "utf8");
  const [hasFieldPasses, hasTraceReqs] = await Promise.all([
    hasPublicTable(deps.db, "field_audit_passes"),
    hasPublicTable(deps.db, "trace_access_requests"),
  ]);
  if (hasFieldPasses) {
    const fpRes = await deps.db.query<{ pass_token: string }>(
      `SELECT pass_token
       FROM field_audit_passes
       WHERE pass_token = $1 AND status = 'active' AND expires_at > now()
       LIMIT 1`,
      [rawPass],
    );
    const token = fpRes.rows[0]?.pass_token;
    if (token) {
      const storedBuf = Buffer.from(token, "utf8");
      if (storedBuf.length === inputBuf.length && timingSafeEqual(storedBuf, inputBuf)) {
        return true;
      }
    }
  }
  if (hasTraceReqs) {
    const trRes = await deps.db.query<{ granted_pass_token: string }>(
      `SELECT granted_pass_token
       FROM trace_access_requests
       WHERE granted_pass_token = $1 AND status = 'approved' AND expires_at > now()
       LIMIT 1`,
      [rawPass],
    );
    const token = trRes.rows[0]?.granted_pass_token;
    if (token) {
      const storedBuf = Buffer.from(token, "utf8");
      if (storedBuf.length === inputBuf.length && timingSafeEqual(storedBuf, inputBuf)) {
        return true;
      }
    }
  }
  return false;
}

export function buildAccessControlPayload(
  access: EvaluatedTraceAccess,
  ctx: TraceRequestContext,
  fieldAuditPass?: ResolvedFieldAuditPass | null,
  temporaryGrant?: ResolvedTemporaryTraceGrant | null,
): AccessControlPayload {
  return {
    viewerTier: access.viewerTier,
    actualTier: access.actualTier,
    roleBaseTier: access.roleBaseTier,
    viewerTierLabel: TIER_LABELS[access.viewerTier],
    isAuthenticated: Boolean(ctx.user),
    viewerRole: ctx.user?.role ?? null,
    viewerName: ctx.user?.fullName ?? null,
    scopeDenied: access.scopeDenied,
    scopeDeniedMessage: access.scopeDeniedMessage,
    scopeReason: access.scopeReason,
    auditLogged:
      (Boolean(ctx.user) && (access.viewerTier !== "public" || access.scopeDenied)) ||
      Boolean(fieldAuditPass?.active) ||
      Boolean(temporaryGrant?.active),
    fieldAuditPass: fieldAuditPass ?? null,
    temporaryGrant: temporaryGrant ?? null,
  };
}

/** Ghi nhận lượt quét QR (kèm mã quốc gia), nhật ký minh bạch trace_detail_access_logs & audit_logs cho mọi lượt xem chi tiết. */
export async function recordScanAndVerify(
  deps: TraceRuntimeDeps,
  params: {
    scannedCode: string;
    canonicalKey: string;
    resolvedLotCode: string | null;
    traceUnit: "lot" | "box" | "fruit" | "puc_zone";
    isRevoked: boolean;
    hasRealtimeSuspension: boolean;
    access: EvaluatedTraceAccess;
    ctx: TraceRequestContext;
  },
): Promise<TraceVerificationResult> {
  const verifiedAt = new Date().toISOString();
  const [hasScanTable, hasDetailLogTable] = await Promise.all([
    hasPublicTable(deps.db, "trace_scan_logs"),
    hasPublicTable(deps.db, "trace_detail_access_logs"),
  ]);

  const ipHash = createHash("sha256")
    .update(`puc-trace-v1:${params.ctx.ip || "local"}:${(params.ctx.userAgent || "").slice(0, 64)}`)
    .digest("hex")
    .slice(0, 24);

  const viewerTier = params.access.viewerTier;
  const isBgRefresh = isVerifiedBackgroundRefresh(
    deps.accessState,
    params.ctx,
    params.canonicalKey,
    viewerTier,
    params.access.scopeDenied,
  );

  const sideTasks: Promise<unknown>[] = [];
  if (!isBgRefresh && params.ctx.user && (viewerTier !== "public" || params.access.scopeDenied)) {
    const actionLabel = params.access.scopeDenied ? "Từ chối xem chi tiết QR ngoài phạm vi" : "Tra cứu QR mở rộng";
    const roleLabel = TRACE_ROLE_LABELS_VN[params.ctx.user.role] || params.ctx.user.role;
    const detailSegments = [
      `Mã quét: ${params.scannedCode}`,
      `Cấp xem: ${TIER_LABELS[viewerTier]}`,
      `Vai trò: ${roleLabel}`,
      params.access.scopeReason ? `Phạm vi: ${params.access.scopeReason}` : null,
      params.resolvedLotCode && params.resolvedLotCode !== params.scannedCode
        ? `Mã lô hàng: ${params.resolvedLotCode}`
        : null,
    ].filter(Boolean);
    sideTasks.push(
      deps.audit.write(
        { ip: params.ctx.ip, user: params.ctx.user },
        {
          action: actionLabel,
          object: `Mã QR ${params.resolvedLotCode || params.scannedCode}`,
          detail: detailSegments.join(" - "),
        },
      ),
    );

    if (hasDetailLogTable) {
      sideTasks.push(
        deps.db.query(
          `INSERT INTO trace_detail_access_logs
             (user_id, username, full_name, user_role, viewer_tier, scanned_code, lot_code, scope_granted, scope_reason, ip, user_agent)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
          [
            params.ctx.user.id,
            params.ctx.user.username,
            params.ctx.user.fullName,
            params.ctx.user.role,
            viewerTier,
            params.scannedCode,
            params.resolvedLotCode,
            !params.access.scopeDenied,
            params.access.scopeReason,
            params.ctx.ip ?? null,
            params.ctx.userAgent ? params.ctx.userAgent.slice(0, 250) : null,
          ],
        ),
      );
    }
  }

  let totalScans = 1;
  let scansLast24h = 1;
  let distinctSources24h = 1;
  let distinctCountries24h = params.ctx.countryCode ? 1 : 0;
  let countries24h: string[] = params.ctx.countryCode ? [params.ctx.countryCode] : [];

  const scanStatsTask = (async () => {
    if (!hasScanTable) return;
    if (!isBgRefresh) {
      await deps.db.query(
        `INSERT INTO trace_scan_logs (scanned_code, resolved_lot_code, viewer_tier, user_id, ip_hash, user_agent, country_code)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          params.canonicalKey,
          params.resolvedLotCode,
          viewerTier,
          params.ctx.user?.id ?? null,
          ipHash,
          params.ctx.userAgent ? params.ctx.userAgent.slice(0, 200) : null,
          params.ctx.countryCode ?? null,
        ],
      );
    }

    const statsRes = await deps.db.query<{
      total_scans: number;
      scans_24h: number;
      distinct_sources_24h: number;
      distinct_countries_24h: number;
      countries_24h: string[] | null;
    }>(
      `SELECT COUNT(*)::int AS total_scans,
              COUNT(*) FILTER (WHERE scanned_at >= now() - INTERVAL '24 hours')::int AS scans_24h,
              COUNT(DISTINCT ip_hash) FILTER (WHERE scanned_at >= now() - INTERVAL '24 hours')::int AS distinct_sources_24h,
              COUNT(DISTINCT country_code) FILTER (WHERE country_code IS NOT NULL AND scanned_at >= now() - INTERVAL '24 hours')::int AS distinct_countries_24h,
              ARRAY_REMOVE(ARRAY_AGG(DISTINCT country_code) FILTER (WHERE country_code IS NOT NULL AND scanned_at >= now() - INTERVAL '24 hours'), NULL) AS countries_24h
       FROM trace_scan_logs
       WHERE upper(scanned_code) = upper($1) OR upper(scanned_code) = upper($2)`,
      [params.canonicalKey, params.scannedCode],
    );
    if (statsRes.rows[0]) {
      totalScans = Math.max(1, Number(statsRes.rows[0].total_scans || 1));
      scansLast24h = Math.max(1, Number(statsRes.rows[0].scans_24h || 1));
      distinctSources24h = Math.max(1, Number(statsRes.rows[0].distinct_sources_24h || 1));
      distinctCountries24h = Number(statsRes.rows[0].distinct_countries_24h || 0);
      countries24h = Array.isArray(statsRes.rows[0].countries_24h) ? statsRes.rows[0].countries_24h : [];
    }
  })();

  await Promise.all([...sideTasks, scanStatsTask]);

  const isUnitItem = params.traceUnit === "fruit" || params.traceUnit === "box";
  const multiCountryDetected = isUnitItem ? distinctCountries24h >= 2 : distinctCountries24h >= 3;
  const spikeDetected = isUnitItem
    ? distinctSources24h >= 8 || scansLast24h >= 40
    : distinctSources24h >= 35 || scansLast24h >= 200;

  let warningReason: ScanWarningReason = null;
  let warningMessage: string | null = null;
  if (params.isRevoked) {
    warningReason = "revoked";
    warningMessage = "Mã lô hoặc tem này đã bị thu hồi trên máy chủ. Không lưu thông sản phẩm thuộc mã đã thu hồi.";
  } else if (params.hasRealtimeSuspension) {
    warningReason = "realtime_suspended";
    warningMessage =
      "Cảnh báo thời gian thực: Mã số vùng trồng (PUC) hoặc Mã cơ sở đóng gói (PHC) liên kết với lô hàng hiện đang bị tạm dừng hoặc thu hồi hiệu lực.";
  } else if (multiCountryDetected) {
    warningReason = "multi_country";
    warningMessage = `Cảnh báo chống giả: Mã này được quét từ ${distinctCountries24h} quốc gia khác nhau (${countries24h.join(", ")}) trong 24 giờ qua. Vui lòng đối chiếu mã lô in trên nhãn thùng.`;
  } else if (spikeDetected) {
    warningReason = "high_frequency";
    warningMessage = `Phát hiện tần suất quét cao bất thường (${scansLast24h} lượt từ ${distinctSources24h} nguồn mạng trong 24 giờ qua). Vui lòng đối chiếu kỹ niêm phong thùng/lô hàng với đơn vị phân phối.`;
  }

  const isAbnormal = warningReason !== null;

  return {
    verifiedAt,
    totalScans,
    scansLast24h,
    distinctSources24h,
    distinctCountries24h,
    countries24h,
    isAbnormal,
    warningReason,
    warningMessage,
    nationalStandardNote:
      "Dữ liệu định danh theo lô/thùng trên máy chủ bằng token ngẫu nhiên chống giả, kiểm tra trạng thái PUC - PHC thời gian thực và sẵn sàng liên thông Cổng Truy xuất nguồn gốc Quốc gia (Bộ KH&CN).",
  };
}
