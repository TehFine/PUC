import { verifyOrderedChain, type VerifiableChainEntry } from "../../common/crypto/integrity-chain";
import { CUNE_ADMIN_LOCATION } from "../../common/crud/village-scope";
import { camelRow } from "../../common/sql/rows";
import { hasPublicColumn, hasPublicTable } from "../../common/sql/schema-cache";
import type { DatabaseService } from "../../database/database.service";
import { queryScopedInspectionMinutes } from "./traceability-authority-queries.helper";
import {
  addDaysIso,
  normalizeKrongBukAdminText,
  toIsoDateOnly,
} from "./traceability.helpers";
import {
  DEFAULT_COOP_NAME,
  DEFAULT_ZONE_CENTER,
  type LedgerIntegritySummary,
  type LiveZoneAndPackhouseStatus,
  type MassBalanceEnterpriseBreakdown,
  type MassBalanceResult,
  type PackhouseLiveStatus,
  type TraceRuntimeDeps,
  type ZoneLiveStatus,
} from "./traceability.types";

/** Lấy tọa độ khái quát cấp vùng trồng (làm tròn 2 chữ số thập phân ~1.1km, tuyệt đối không lộ tọa độ từng thửa). */
export async function resolveCoarseZoneMap(
  db: DatabaseService,
  hasPlots: boolean,
  pucCode: string,
  adminLocation: string,
) {
  const loadCenter = async () => {
    let centerLat = DEFAULT_ZONE_CENTER.lat;
    let centerLng = DEFAULT_ZONE_CENTER.lng;
    let resolved = false;

    if (hasPlots && pucCode && pucCode !== "Chưa cấp mã PUC") {
      const res = await db.query<{ lat: number | null; lng: number | null }>(
        `SELECT ROUND(AVG(ST_Y(ST_Centroid(geom)))::numeric, 2)::float8 AS lat,
                ROUND(AVG(ST_X(ST_Centroid(geom)))::numeric, 2)::float8 AS lng
         FROM plots
         WHERE geom IS NOT NULL AND upper(btrim(COALESCE(zone_code, ''))) = upper(btrim($1))`,
        [pucCode],
      );
      if (res.rows[0]?.lat && res.rows[0]?.lng) {
        centerLat = Number(res.rows[0].lat);
        centerLng = Number(res.rows[0].lng);
        resolved = true;
      } else {
        const allRes = await db.query<{ lat: number | null; lng: number | null }>(
          `SELECT ROUND(AVG(ST_Y(ST_Centroid(geom)))::numeric, 2)::float8 AS lat,
                  ROUND(AVG(ST_X(ST_Centroid(geom)))::numeric, 2)::float8 AS lng
           FROM plots
           WHERE geom IS NOT NULL`,
        );
        if (allRes.rows[0]?.lat && allRes.rows[0]?.lng) {
          centerLat = Number(allRes.rows[0].lat);
          centerLng = Number(allRes.rows[0].lng);
          resolved = true;
        }
      }
    }

    if (!resolved && (await hasPublicTable(db, "plot_signboard_tokens"))) {
      const sbRes = await db.query<{ lat: number | null; lng: null | number }>(
        `SELECT ROUND(AVG(center_lat)::numeric, 2)::float8 AS lat,
                ROUND(AVG(center_lng)::numeric, 2)::float8 AS lng
         FROM plot_signboard_tokens
         WHERE center_lat IS NOT NULL AND center_lng IS NOT NULL
           AND (upper(btrim(COALESCE(zone_code, ''))) = upper(btrim($1)) OR $1 = '')`,
        [pucCode || ""],
      );
      if (sbRes.rows[0]?.lat && sbRes.rows[0]?.lng) {
        centerLat = Number(sbRes.rows[0].lat);
        centerLng = Number(sbRes.rows[0].lng);
      }
    }
    return { centerLat, centerLng };
  };

  const cacheKey = `trace:coarse-map:${hasPlots ? "pg" : "sb"}:${(pucCode || "").trim().toUpperCase()}`;
  const { centerLat, centerLng } = db.cache
    ? await db.cache.getOrLoad(cacheKey, 60_000, ["trace", "plots"], loadCenter)
    : await loadCenter();

  return {
    centerLat,
    centerLng,
    radiusMeters: 2500,
    zoom: 13,
    label: `Vùng trồng khái quát (${adminLocation})`,
    privacyNote:
      "Bản đồ chỉ hiển thị phạm vi vùng trồng chung cấp xã/mã vùng, không hiển thị ranh giới từng thửa đất cá nhân.",
  };
}

/**
 * (4c) Kiểm tra trực tiếp trạng thái thời gian thực của Mã số vùng trồng (PUC) và Mã cơ sở đóng gói (PHC)
 * ngay tại thời điểm người dùng quét mã QR.
 */
export async function resolveLiveZoneAndPackhouseStatus(
  db: DatabaseService,
  params: {
    pucCode: string;
    enterpriseId?: number | null;
    packhouseCode: string;
    hasPlotOrHouseholdViolation: boolean;
    hasPendingSource: boolean;
  },
): Promise<LiveZoneAndPackhouseStatus> {
  let dbZoneStatus: ZoneLiveStatus = "active";
  let pucValidUntil: string | null = null;
  let pucNote: string | null = null;
  let pucName: string | null = null;
  let pucAdminLocation: string | null = null;
  let pucGaccCode: string | null = null;
  let pucMardApprovedOn: string | null = null;
  let pucGaccApprovedOn: string | null = null;

  const [hasGrowingZones, hasZoneGacc, hasEntGacc] = await Promise.all([
    hasPublicTable(db, "growing_zones"),
    hasPublicColumn(db, "growing_zones", "gacc_code"),
    hasPublicColumn(db, "enterprises", "gacc_code"),
  ]);
  const zoneGaccCols = hasZoneGacc
    ? ", gacc_code, mard_approved_on, gacc_approved_on"
    : ", NULL::text AS gacc_code, NULL::date AS mard_approved_on, NULL::date AS gacc_approved_on";
  const entGaccCols = hasEntGacc
    ? ", gacc_code, mard_approved_on, gacc_approved_on"
    : ", NULL::text AS gacc_code, NULL::date AS mard_approved_on, NULL::date AS gacc_approved_on";

  const cleanPucLookup = params.pucCode ? params.pucCode.trim() : "";
  const cleanPhcLookup = params.packhouseCode ? params.packhouseCode.trim() : "";

  const [zRes, eRes] = await Promise.all([
    hasGrowingZones && cleanPucLookup
      ? db.query<{
          name: string | null;
          commune: string | null;
          district: string | null;
          province: string | null;
          status: ZoneLiveStatus;
          valid_until: unknown;
          status_note: string | null;
          gacc_code: string | null;
          mard_approved_on: unknown;
          gacc_approved_on: unknown;
        }>(
          `SELECT name, commune, district, province, status, valid_until, status_note${zoneGaccCols}
           FROM growing_zones
           WHERE upper(code) = upper($1)
           LIMIT 1`,
          [cleanPucLookup],
        )
      : Promise.resolve(null),
    params.enterpriseId
      ? db.query<{
          status: PackhouseLiveStatus;
          name: string | null;
          address: string | null;
          packhouse_code: string | null;
          gacc_code: string | null;
          mard_approved_on: unknown;
          gacc_approved_on: unknown;
        }>(
          `SELECT status, name, address, packhouse_code${entGaccCols} FROM enterprises WHERE id = $1 LIMIT 1`,
          [params.enterpriseId],
        )
      : cleanPhcLookup
        ? db.query<{
            status: PackhouseLiveStatus;
            name: string | null;
            address: string | null;
            packhouse_code: string | null;
            gacc_code: string | null;
            mard_approved_on: unknown;
            gacc_approved_on: unknown;
          }>(
            `SELECT status, name, address, packhouse_code${entGaccCols}
             FROM enterprises
             WHERE upper(btrim(COALESCE(packhouse_code, ''))) = upper(btrim($1))
             ORDER BY (status IN ('revoked', 'suspended', 'inactive')) DESC, id ASC
             LIMIT 1`,
            [cleanPhcLookup],
          )
        : Promise.resolve(null),
  ]);

  if (zRes?.rows[0]) {
    dbZoneStatus = zRes.rows[0].status;
    pucValidUntil = toIsoDateOnly(zRes.rows[0].valid_until);
    pucNote = zRes.rows[0].status_note ?? null;
    pucName = zRes.rows[0].name ? zRes.rows[0].name.trim() : null;
    pucGaccCode = zRes.rows[0].gacc_code?.trim() || null;
    pucMardApprovedOn = toIsoDateOnly(zRes.rows[0].mard_approved_on);
    pucGaccApprovedOn = toIsoDateOnly(zRes.rows[0].gacc_approved_on);
    if (zRes.rows[0].commune && zRes.rows[0].province) {
      pucAdminLocation = normalizeKrongBukAdminText(
        [
          zRes.rows[0].commune.trim(),
          zRes.rows[0].district?.trim(),
          zRes.rows[0].province.trim(),
        ]
          .filter(Boolean)
          .join(", "),
      );
    }
  }

  let pucStatus: ZoneLiveStatus = dbZoneStatus;
  if (dbZoneStatus === "revoked") {
    pucStatus = "revoked";
  } else if (dbZoneStatus === "suspended" || params.hasPlotOrHouseholdViolation) {
    pucStatus = "suspended";
  } else if (dbZoneStatus === "pending" || params.hasPendingSource) {
    pucStatus = "pending";
  }

  const pucStatusLabel =
    pucStatus === "active"
      ? "Còn hiệu lực"
      : pucStatus === "revoked"
        ? "Đã thu hồi mã vùng"
        : pucStatus === "suspended"
          ? "Tạm dừng hiệu lực"
          : "Đang thẩm định";

  let packhouseStatus: PackhouseLiveStatus = "active";
  let enterpriseName: string | null = null;
  let enterpriseAddress: string | null = null;
  let enterprisePackhouseCode: string | null = null;
  let packhouseGaccCode: string | null = null;
  let packhouseMardApprovedOn: string | null = null;
  let packhouseGaccApprovedOn: string | null = null;
  if (eRes?.rows[0]) {
    if (eRes.rows[0].status) packhouseStatus = eRes.rows[0].status;
    enterpriseName = eRes.rows[0].name?.trim() || null;
    enterpriseAddress = eRes.rows[0].address?.trim()
      ? normalizeKrongBukAdminText(eRes.rows[0].address.trim())
      : null;
    enterprisePackhouseCode = eRes.rows[0].packhouse_code?.trim() || null;
    packhouseGaccCode = eRes.rows[0].gacc_code?.trim() || null;
    packhouseMardApprovedOn = toIsoDateOnly(eRes.rows[0].mard_approved_on);
    packhouseGaccApprovedOn = toIsoDateOnly(eRes.rows[0].gacc_approved_on);
  }

  const packhouseStatusLabel =
    packhouseStatus === "active"
      ? "Đang hoạt động hợp lệ"
      : packhouseStatus === "revoked"
        ? "Đã thu hồi mã cơ sở đóng gói"
        : packhouseStatus === "suspended"
          ? "Tạm dừng hoạt động cơ sở đóng gói"
          : "Ngừng hoạt động";

  return {
    pucStatus,
    pucStatusLabel,
    pucValidUntil,
    pucNote,
    pucName,
    pucAdminLocation,
    pucGaccCode,
    pucMardApprovedOn,
    pucGaccApprovedOn,
    packhouseStatus,
    packhouseStatusLabel,
    enterpriseName,
    enterpriseAddress,
    enterprisePackhouseCode,
    packhouseGaccCode,
    packhouseMardApprovedOn,
    packhouseGaccApprovedOn,
  };
}

/**
 * Trụ cột 1: Kiểm chứng độc lập toàn bộ chuỗi băm SHA-256 (append-only hash chain) và thống kê tuân thủ thời gian ghi nhật ký.
 */
export async function computeLedgerIntegritySummary(
  deps: TraceRuntimeDeps,
  householdIds: number[],
  plotCodes: string[],
  harvestedOnIso?: string | null,
): Promise<LedgerIntegritySummary> {
  const cleanHhKey = [...new Set(householdIds.filter((id) => Number.isFinite(id) && id > 0))]
    .sort((a, b) => a - b)
    .join(",");
  const cleanPlotKey = [...new Set(plotCodes.map((c) => c.trim().toUpperCase()).filter(Boolean))]
    .sort()
    .join(",");
  const cacheKey = `trace:ledger:${cleanHhKey}|${cleanPlotKey}|${harvestedOnIso || ""}`;

  const runCompute = async (): Promise<LedgerIntegritySummary> => {
    let effectiveHouseholdIds = [...new Set(householdIds.filter((id) => Number.isFinite(id) && id > 0))];
    const cleanPlots = [...new Set(plotCodes.map((c) => c.trim().toUpperCase()).filter(Boolean))];

    if (effectiveHouseholdIds.length === 0 && cleanPlots.length > 0) {
      const hhRes = await deps.db.query<{ household_id: number }>(
        `SELECT DISTINCT household_id FROM journal_entries
         WHERE household_id IS NOT NULL AND upper(btrim(plot_code)) = ANY($1::text[])
         UNION
         SELECT DISTINCT household_id FROM spray_records
         WHERE household_id IS NOT NULL AND upper(btrim(plot_code)) = ANY($1::text[])`,
        [cleanPlots],
      );
      effectiveHouseholdIds = hhRes.rows.map((r) => Number(r.household_id)).filter((id) => id > 0);
    }

    const [hasJournalVerifyCol, hasSprayVerifyCol] = await Promise.all([
      hasPublicColumn(deps.db, "journal_entries", "verification_status"),
      hasPublicColumn(deps.db, "spray_records", "verification_status"),
    ]);
    const jVerifySql = hasJournalVerifyCol
      ? "COALESCE(verification_status, 'self_declared') AS verification_status"
      : "'self_declared'::text AS verification_status";
    const sVerifySql = hasSprayVerifyCol
      ? "COALESCE(verification_status, 'self_declared') AS verification_status"
      : "'self_declared'::text AS verification_status";

    const [journalRes, sprayRes, matchedMinutes] = await Promise.all([
      effectiveHouseholdIds.length > 0
        ? deps.db.query<{
            household_id: number;
            entry_on_iso: string;
            plot_code: string | null;
            activity: string;
            recorder: string;
            is_late_entry: boolean;
            entry_delay_hours: number;
            server_recorded_at: Date | string;
            prev_hash: string | null;
            record_hash: string | null;
            gps_verified: boolean;
            verification_status: string;
          }>(
            `SELECT household_id,
                    to_char(entry_on, 'YYYY-MM-DD') AS entry_on_iso,
                    plot_code,
                    activity,
                    recorder,
                    is_late_entry,
                    entry_delay_hours::float8 AS entry_delay_hours,
                    server_recorded_at,
                    prev_hash,
                    record_hash,
                    gps_verified,
                    ${jVerifySql}
             FROM journal_entries
             WHERE household_id = ANY($1::bigint[])
             ORDER BY household_id ASC, id ASC`,
            [effectiveHouseholdIds],
          )
        : Promise.resolve({ rows: [] }),
      effectiveHouseholdIds.length > 0
        ? deps.db.query<{
            household_id: number;
            sprayed_on_iso: string;
            plot_code: string | null;
            pesticide_id: number | null;
            dose: string;
            isolation_days: number | null;
            mrl_status: string;
            is_late_entry: boolean;
            entry_delay_hours: number;
            server_recorded_at: Date | string;
            prev_hash: string | null;
            record_hash: string | null;
            verification_status: string;
          }>(
            `SELECT household_id,
                    to_char(sprayed_on, 'YYYY-MM-DD') AS sprayed_on_iso,
                    plot_code,
                    pesticide_id,
                    dose,
                    isolation_days,
                    mrl_status,
                    is_late_entry,
                    entry_delay_hours::float8 AS entry_delay_hours,
                    server_recorded_at,
                    prev_hash,
                    record_hash,
                    ${sVerifySql}
             FROM spray_records
             WHERE household_id = ANY($1::bigint[])
             ORDER BY household_id ASC, id ASC`,
            [effectiveHouseholdIds],
          )
        : Promise.resolve({ rows: [] }),
      queryScopedInspectionMinutes<{
        id: number;
        code: string;
        held_on_iso: string;
        officer: string;
        result: string;
        is_late_entry: boolean;
        entry_delay_hours: number;
        server_recorded_at: Date | string;
        prev_hash: string | null;
        record_hash: string | null;
        gps_verified: boolean;
      }>(
        deps,
        `im.id,
         im.code,
         to_char(im.held_on, 'YYYY-MM-DD') AS held_on_iso,
         im.officer,
         im.result,
         im.is_late_entry,
         im.entry_delay_hours::float8 AS entry_delay_hours,
         im.server_recorded_at,
         im.prev_hash,
         im.record_hash,
         im.gps_verified`,
        effectiveHouseholdIds,
        cleanPlots,
        500,
        "im.id ASC",
      ),
    ]);

    const journalByHh = new Map<number, Array<VerifiableChainEntry & { entryDelayHours?: number }>>();
    let gpsVerifiedRecords = 0;
    let verifiedDiaryRecords = 0;
    let selfDeclaredDiaryRecords = 0;
    let latestTs = 0;
    let latestLedgerHash: string | null = null;

    const trackLatest = (tsVal: Date | string, hash: string | null) => {
      if (!hash) return;
      const ms = new Date(tsVal).getTime();
      if (Number.isFinite(ms) && ms >= latestTs) {
        latestTs = ms;
        latestLedgerHash = hash;
      }
    };

    for (const r of journalRes.rows) {
      if (r.gps_verified) gpsVerifiedRecords += 1;
      if (r.verification_status === "verified") {
        verifiedDiaryRecords += 1;
      } else {
        selfDeclaredDiaryRecords += 1;
      }
      trackLatest(r.server_recorded_at, r.record_hash);
      const hid = Number(r.household_id);
      const arr = journalByHh.get(hid) ?? [];
      arr.push({
        input: {
          kind: "journal",
          prevHash: r.prev_hash,
          householdId: hid,
          entryOn: r.entry_on_iso,
          plotCode: r.plot_code,
          activity: r.activity,
          recorder: r.recorder,
          isLateEntry: Boolean(r.is_late_entry),
          serverRecordedAt: r.server_recorded_at,
        },
        storedPrevHash: r.prev_hash,
        storedRecordHash: r.record_hash,
        entryDelayHours: Number(r.entry_delay_hours || 0),
      });
      journalByHh.set(hid, arr);
    }

    const sprayByHh = new Map<number, Array<VerifiableChainEntry & { entryDelayHours?: number }>>();
    let phiViolatedBeforeHarvest = false;
    const phiWindowStartIso = harvestedOnIso ? addDaysIso(harvestedOnIso, -120) : null;
    for (const r of sprayRes.rows) {
      if (r.verification_status === "verified") {
        verifiedDiaryRecords += 1;
      } else {
        selfDeclaredDiaryRecords += 1;
      }
      trackLatest(r.server_recorded_at, r.record_hash);
      if (
        harvestedOnIso &&
        r.sprayed_on_iso <= harvestedOnIso &&
        (!phiWindowStartIso || r.sprayed_on_iso >= phiWindowStartIso) &&
        (cleanPlots.length === 0 ||
          !r.plot_code ||
          !r.plot_code.trim() ||
          cleanPlots.includes(r.plot_code.trim().toUpperCase()))
      ) {
        if (r.mrl_status !== "pass") {
          phiViolatedBeforeHarvest = true;
        } else if (r.isolation_days !== null && Number(r.isolation_days) > 0) {
          const safeOn = addDaysIso(r.sprayed_on_iso, Number(r.isolation_days));
          if (safeOn && safeOn > harvestedOnIso) {
            phiViolatedBeforeHarvest = true;
          }
        }
      }
      const hid = Number(r.household_id);
      const arr = sprayByHh.get(hid) ?? [];
      arr.push({
        input: {
          kind: "spray",
          prevHash: r.prev_hash,
          householdId: hid,
          sprayedOn: r.sprayed_on_iso,
          plotCode: r.plot_code,
          pesticideId: r.pesticide_id !== null ? Number(r.pesticide_id) : null,
          dose: r.dose,
          isolationDays: r.isolation_days !== null ? Number(r.isolation_days) : null,
          mrlStatus: r.mrl_status,
          isLateEntry: Boolean(r.is_late_entry),
          serverRecordedAt: r.server_recorded_at,
        },
        storedPrevHash: r.prev_hash,
        storedRecordHash: r.record_hash,
        entryDelayHours: Number(r.entry_delay_hours || 0),
      });
      sprayByHh.set(hid, arr);
    }

    let minuteSealedCount = 0;
    let minuteOnTimeCount = 0;
    let minuteLateCount = 0;
    let minuteDelaySum = 0;
    let minuteTamperedCount = 0;

    if (matchedMinutes.length > 0) {
      for (const r of matchedMinutes) {
        if (r.gps_verified) gpsVerifiedRecords += 1;
        trackLatest(r.server_recorded_at, r.record_hash);
        if (r.record_hash) {
          minuteSealedCount += 1;
          if (r.is_late_entry) {
            minuteLateCount += 1;
          } else {
            minuteOnTimeCount += 1;
          }
          minuteDelaySum += Number(r.entry_delay_hours || 0);
        }
      }

      const maxMinuteId = Math.max(...matchedMinutes.map((m) => Number(m.id)));
      const prefixMinutesRes = await deps.db.query<{
        code: string;
        held_on_iso: string;
        officer: string;
        result: string;
        is_late_entry: boolean;
        entry_delay_hours: number;
        server_recorded_at: Date | string;
        prev_hash: string | null;
        record_hash: string | null;
      }>(
        `SELECT code,
                to_char(held_on, 'YYYY-MM-DD') AS held_on_iso,
                officer,
                result,
                is_late_entry,
                entry_delay_hours::float8 AS entry_delay_hours,
                server_recorded_at,
                prev_hash,
                record_hash
         FROM inspection_minutes
         WHERE id <= $1
         ORDER BY id ASC`,
        [maxMinuteId],
      );

      const minutePrefixChain: Array<VerifiableChainEntry & { entryDelayHours?: number }> =
        prefixMinutesRes.rows.map((r) => ({
          input: {
            kind: "minute",
            prevHash: r.prev_hash,
            code: r.code,
            heldOn: r.held_on_iso,
            officer: r.officer,
            result: r.result,
            isLateEntry: Boolean(r.is_late_entry),
            serverRecordedAt: r.server_recorded_at,
          },
          storedPrevHash: r.prev_hash,
          storedRecordHash: r.record_hash,
          entryDelayHours: Number(r.entry_delay_hours || 0),
        }));
      const prefixCheck = verifyOrderedChain(minutePrefixChain);
      minuteTamperedCount = prefixCheck.tamperedCount;
    }

    const chainResults = [
      ...[...journalByHh.values()].map((c) => verifyOrderedChain(c)),
      ...[...sprayByHh.values()].map((c) => verifyOrderedChain(c)),
    ];

    let totalSealedRecords = minuteSealedCount;
    let verifiedRecords =
      minuteTamperedCount === 0 ? minuteSealedCount : Math.max(0, minuteSealedCount - minuteTamperedCount);
    let tamperedRecords = minuteTamperedCount;
    let onTimeRecords = minuteOnTimeCount;
    let lateRecordCount = minuteLateCount;
    let weightedDelaySum = minuteDelaySum;

    for (const cr of chainResults) {
      totalSealedRecords += cr.totalSealedRecords;
      verifiedRecords += cr.verifiedCount;
      tamperedRecords += cr.tamperedCount;
      onTimeRecords += cr.onTimeCount;
      lateRecordCount += cr.lateRecordCount;
      weightedDelaySum += cr.avgDelayHours * cr.totalSealedRecords;
    }

    const onTimePct =
      totalSealedRecords > 0 ? Number(((onTimeRecords / totalSealedRecords) * 100).toFixed(1)) : 0;
    const avgDelayHours =
      totalSealedRecords > 0 ? Number((weightedDelaySum / totalSealedRecords).toFixed(1)) : 0;

    return {
      hashAlgorithm: "SHA-256",
      chainVerified: tamperedRecords === 0,
      totalSealedRecords,
      journalCount: journalRes.rows.length,
      sprayCount: sprayRes.rows.length,
      minuteCount: matchedMinutes.length,
      verifiedRecords,
      tamperedRecords,
      onTimeRecords,
      lateRecordCount,
      onTimePct,
      avgDelayHours,
      gpsVerifiedRecords,
      verifiedDiaryRecords,
      selfDeclaredDiaryRecords,
      latestLedgerHash,
      farmerBackdateCapDays: 7,
      lateThresholdHours: 48,
      phiAutoLockEnabled: true,
      massBalanceLockEnabled: true,
      phiViolatedBeforeHarvest,
    };
  };

  if (!deps.db.cache) return runCompute();
  return deps.db.cache.getOrLoad(cacheKey, 45_000, ["trace"], runCompute);
}

/**
 * Trụ cột 2: Cân đối hạn ngạch sản lượng trần đầu vụ (Mass-Balance) theo thửa & mã số vùng trồng PUC.
 */
export async function computeMassBalanceSummary(
  db: DatabaseService,
  params: {
    seasonYear: number;
    pucCode: string;
    lotId?: number | null;
    thisLotWeightKg?: number;
    scopedThisLotWeightKg?: number;
    plotCodes: string[];
    householdIds: number[];
    allowedPlotFilter?: (row: { householdId: number; plotCode: string }) => boolean;
  },
): Promise<MassBalanceResult> {
  if (!(await hasPublicTable(db, "plot_season_quotas"))) {
    return { publicSummary: null, enterpriseBreakdown: null };
  }

  const cleanPlots = [...new Set(params.plotCodes.map((c) => c.trim().toUpperCase()).filter(Boolean))];
  const cleanHhIds = [...new Set(params.householdIds.filter((id) => Number.isFinite(id) && id > 0))];
  if (cleanPlots.length === 0 && cleanHhIds.length === 0) {
    return { publicSummary: null, enterpriseBreakdown: null };
  }

  const fetchQuotasForYear = async (yr: number) => {
    return db.query<{
      season_year: number;
      household_id: number;
      plot_code: string;
      zone_code: string;
      area_ha: number;
      tree_count: number;
      max_quota_kg: number;
      assessed_by: string;
      assessed_on: unknown;
    }>(
      `SELECT season_year,
              household_id,
              plot_code,
              zone_code,
              area_ha::float8 AS area_ha,
              tree_count,
              max_quota_kg::float8 AS max_quota_kg,
              assessed_by,
              assessed_on
       FROM plot_season_quotas
       WHERE season_year = $1
         AND (
           (cardinality($2::text[]) > 0 AND upper(btrim(plot_code)) = ANY($2::text[]))
           OR (cardinality($3::bigint[]) > 0 AND household_id = ANY($3::bigint[]))
         )
       ORDER BY plot_code ASC`,
      [yr, cleanPlots, cleanHhIds],
    );
  };

  let effectiveSeasonYear = params.seasonYear;
  let qRes = await fetchQuotasForYear(params.seasonYear);
  if (qRes.rows.length === 0) {
    const latestYrRes = await db.query<{ max_yr: number | null }>(
      `SELECT MAX(season_year)::int AS max_yr FROM plot_season_quotas`,
    );
    const fallbackYr = latestYrRes.rows[0]?.max_yr;
    if (fallbackYr && fallbackYr !== params.seasonYear) {
      qRes = await fetchQuotasForYear(fallbackYr);
      if (qRes.rows.length > 0) {
        effectiveSeasonYear = fallbackYr;
      }
    }
  }

  if (qRes.rows.length === 0) {
    return { publicSummary: null, enterpriseBreakdown: null };
  }

  const quotaPlotCodes = qRes.rows.map((r) => r.plot_code.trim().toUpperCase());
  const quotaHhIds = [...new Set(qRes.rows.map((r) => Number(r.household_id)))];

  const usageRes = await db.query<{
    plot_upper: string | null;
    household_id: number;
    lot_id: number;
    weight_kg: number;
  }>(
    `SELECT NULLIF(upper(btrim(hc.plot_code)), '') AS plot_upper,
            hc.household_id,
            hc.lot_id,
            hc.weight_kg::float8 AS weight_kg
     FROM harvest_contributions hc
     JOIN harvest_lots hl ON hl.id = hc.lot_id
     WHERE hl.status <> 'revoked'
       AND EXTRACT(YEAR FROM hl.harvested_on)::int = $1
       AND (
         (cardinality($2::text[]) > 0 AND upper(btrim(COALESCE(hc.plot_code, ''))) = ANY($2::text[]))
         OR (
           cardinality($3::bigint[]) > 0
           AND hc.household_id = ANY($3::bigint[])
           AND (cardinality($2::text[]) = 0 OR COALESCE(btrim(hc.plot_code), '') = '')
         )
       )`,
    [effectiveSeasonYear, quotaPlotCodes, quotaHhIds],
  );

  const usedByPlot = new Map<string, number>();
  const usedByHhFallback = new Map<number, number>();
  let totalHarvestedInSeasonKg = 0;
  let usedInOtherLotsKg = 0;

  for (const u of usageRes.rows) {
    const w = Number(u.weight_kg || 0);
    totalHarvestedInSeasonKg += w;
    if (!params.lotId || Number(u.lot_id) !== Number(params.lotId)) {
      usedInOtherLotsKg += w;
    }
    if (u.plot_upper) {
      usedByPlot.set(u.plot_upper, (usedByPlot.get(u.plot_upper) ?? 0) + w);
    } else {
      const hid = Number(u.household_id);
      usedByHhFallback.set(hid, (usedByHhFallback.get(hid) ?? 0) + w);
    }
  }

  const plotCountPerHh = new Map<number, number>();
  for (const r of qRes.rows) {
    const hid = Number(r.household_id);
    plotCountPerHh.set(hid, (plotCountPerHh.get(hid) ?? 0) + 1);
  }
  if (usedByHhFallback.size > 0) {
    const hhPlotCntRes = await db.query<{ household_id: number; cnt: number }>(
      `SELECT household_id, COUNT(*)::int AS cnt
       FROM plot_season_quotas
       WHERE season_year = $1 AND household_id = ANY($2::bigint[])
       GROUP BY household_id`,
      [effectiveSeasonYear, [...usedByHhFallback.keys()]],
    );
    for (const r of hhPlotCntRes.rows) {
      plotCountPerHh.set(Number(r.household_id), Math.max(1, Number(r.cnt)));
    }
  }

  const annotatedPlots = qRes.rows.map((r) => {
    const pKey = r.plot_code.trim().toUpperCase();
    const hid = Number(r.household_id);
    const hhShare = (usedByHhFallback.get(hid) ?? 0) / Math.max(1, plotCountPerHh.get(hid) ?? 1);
    const usedKg = Number(((usedByPlot.get(pKey) ?? 0) + hhShare).toFixed(1));
    const maxQuotaKg = Number(r.max_quota_kg || 0);
    const remainingKg = Number(Math.max(0, maxQuotaKg - usedKg).toFixed(1));
    const utilizationPct = maxQuotaKg > 0 ? Number(((usedKg / maxQuotaKg) * 100).toFixed(1)) : 0;
    return {
      householdId: hid,
      item: {
        plotCode: r.plot_code,
        zoneCode: r.zone_code,
        areaHa: Number(r.area_ha || 0),
        treeCount: Number(r.tree_count || 0),
        maxQuotaKg,
        usedKg,
        remainingKg,
        utilizationPct,
        withinQuota: maxQuotaKg <= 0 ? true : usedKg <= maxQuotaKg,
        assessedOn: toIsoDateOnly(r.assessed_on),
      },
    };
  });

  const plotsBreakdown = annotatedPlots.map((entry) => entry.item);

  const zoneMaxQuotaKg = Number(plotsBreakdown.reduce((sum, p) => sum + p.maxQuotaKg, 0).toFixed(1));
  const totalAreaHa = Number(plotsBreakdown.reduce((sum, p) => sum + p.areaHa, 0).toFixed(2));
  const totalTreeCount = plotsBreakdown.reduce((sum, p) => sum + p.treeCount, 0);
  const isSameSeason = effectiveSeasonYear === params.seasonYear;
  const thisLotWeightKg = isSameSeason ? Number((params.thisLotWeightKg ?? 0).toFixed(1)) : 0;
  const cumulativeUsedKg = Number(
    Math.max(totalHarvestedInSeasonKg, usedInOtherLotsKg + thisLotWeightKg).toFixed(1),
  );
  const usedBeforeThisLotKg = Number(Math.max(0, cumulativeUsedKg - thisLotWeightKg).toFixed(1));
  const remainingQuotaKg = Number(Math.max(0, zoneMaxQuotaKg - cumulativeUsedKg).toFixed(1));
  const utilizationPct =
    zoneMaxQuotaKg > 0 ? Number(((cumulativeUsedKg / zoneMaxQuotaKg) * 100).toFixed(1)) : 0;
  const withinQuota = zoneMaxQuotaKg <= 0 ? true : cumulativeUsedKg <= zoneMaxQuotaKg;
  const firstRow = qRes.rows[0];
  const assessedBy = normalizeKrongBukAdminText(
    firstRow?.assessed_by || "Tổ Giám sát Kỹ thuật UBND Xã Krông Búk",
  );
  const assessedOn = toIsoDateOnly(firstRow?.assessed_on);

  const publicSummary = {
    seasonYear: effectiveSeasonYear,
    pucCode: params.pucCode,
    assessedPlotCount: plotsBreakdown.length,
    totalAreaHa,
    totalTreeCount,
    zoneMaxQuotaKg,
    cumulativeUsedKg,
    remainingQuotaKg,
    utilizationPct,
    withinQuota,
    assessedBy,
    assessedOn,
  };

  const scopedPlotsBreakdown = params.allowedPlotFilter
    ? annotatedPlots
        .filter((entry) =>
          params.allowedPlotFilter!({ householdId: entry.householdId, plotCode: entry.item.plotCode }),
        )
        .map((entry) => entry.item)
    : plotsBreakdown;

  let enterpriseBreakdown: MassBalanceEnterpriseBreakdown;

  if (params.allowedPlotFilter) {
    const entZoneMaxQuotaKg = Number(
      scopedPlotsBreakdown.reduce((sum, p) => sum + p.maxQuotaKg, 0).toFixed(1),
    );
    const entTotalAreaHa = Number(scopedPlotsBreakdown.reduce((sum, p) => sum + p.areaHa, 0).toFixed(2));
    const entTotalTreeCount = scopedPlotsBreakdown.reduce((sum, p) => sum + p.treeCount, 0);
    const entThisLotWeightKg = isSameSeason
      ? Number((params.scopedThisLotWeightKg ?? params.thisLotWeightKg ?? 0).toFixed(1))
      : 0;
    const entSumUsedKg = Number(
      scopedPlotsBreakdown.reduce((sum, p) => sum + p.usedKg, 0).toFixed(1),
    );
    const entCumulativeUsedKg = Number(Math.max(entSumUsedKg, entThisLotWeightKg).toFixed(1));
    const entUsedBeforeThisLotKg = Number(Math.max(0, entCumulativeUsedKg - entThisLotWeightKg).toFixed(1));
    const entRemainingQuotaKg = Number(Math.max(0, entZoneMaxQuotaKg - entCumulativeUsedKg).toFixed(1));
    const entUtilizationPct =
      entZoneMaxQuotaKg > 0 ? Number(((entCumulativeUsedKg / entZoneMaxQuotaKg) * 100).toFixed(1)) : 0;
    enterpriseBreakdown = {
      seasonYear: effectiveSeasonYear,
      pucCode: params.pucCode,
      assessedPlotCount: scopedPlotsBreakdown.length,
      totalAreaHa: entTotalAreaHa,
      totalTreeCount: entTotalTreeCount,
      zoneMaxQuotaKg: entZoneMaxQuotaKg,
      cumulativeUsedKg: entCumulativeUsedKg,
      remainingQuotaKg: entRemainingQuotaKg,
      utilizationPct: entUtilizationPct,
      withinQuota: entZoneMaxQuotaKg <= 0 ? true : entCumulativeUsedKg <= entZoneMaxQuotaKg,
      assessedBy,
      assessedOn,
      thisLotWeightKg: entThisLotWeightKg,
      usedBeforeThisLotKg: entUsedBeforeThisLotKg,
      plots: scopedPlotsBreakdown,
    };
  } else {
    enterpriseBreakdown = {
      ...publicSummary,
      thisLotWeightKg,
      usedBeforeThisLotKg,
      plots: plotsBreakdown,
    };
  }

  return { publicSummary, enterpriseBreakdown };
}

/**
 * Trụ cột 5: Bảo chứng Chính quyền Tỉnh / UBND Xã & Mô hình đối chứng chéo độc lập 3 bên.
 */
export async function buildGovernancePayload(
  db: DatabaseService,
  params: {
    pucCode: string;
    cooperativeName: string;
    participatingHouseholdCount: number;
    totalSealedRecords?: number;
    onTimePct: number;
    chainVerified: boolean;
    lastInspectionOn: string | null;
    latestMinuteCode: string | null;
    latestMinuteOfficer: string | null;
    adminLocation?: string;
    latestLab: {
      code: string;
      lab: string;
      sampledOn: string | null;
      result: string;
      labAccreditationCode?: string | null;
    } | null;
    phytoCertNo: string | null;
  },
) {
  const loadConfig = async () => {
    let cfg: {
      programTitle: string;
      directiveNo: string;
      communeAuthority: string;
      provincialAuthority: string;
      officialPortalUrl: string;
      officialDomain: string;
      inspectionUnit: string;
      coopLegalName: string;
      coopTaxCode: string | null;
      coopAddress: string;
    } = {
      programTitle: "Mô hình điểm Truy xuất nguồn gốc Sầu riêng cấp Xã theo chỉ đạo của Tỉnh Đắk Lắk",
      directiveNo: "Đề án Chuyển đổi số Nông nghiệp và Chuẩn hóa Mã số Vùng trồng Xuất khẩu Tỉnh Đắk Lắk",
      communeAuthority: "Ủy ban Nhân dân Xã Krông Búk",
      provincialAuthority: "Ủy ban Nhân dân Tỉnh Đắk Lắk - Sở Nông nghiệp và Môi trường",
      officialPortalUrl: "https://daklak.gov.vn",
      officialDomain: "daklak.gov.vn",
      inspectionUnit: "Tổ Giám sát Cộng đồng Xã Krông Búk và Ban Kỹ thuật HTX Nông nghiệp Cư Né",
      coopLegalName: DEFAULT_COOP_NAME,
      coopTaxCode: null,
      coopAddress: CUNE_ADMIN_LOCATION,
    };

    if (await hasPublicTable(db, "commune_endorsement_config")) {
      const hasCoopLegalCols = await hasPublicColumn(db, "commune_endorsement_config", "coop_legal_name");
      const coopColsSql = hasCoopLegalCols
        ? ", coop_legal_name, coop_tax_code, coop_address"
        : ", NULL::text AS coop_legal_name, NULL::text AS coop_tax_code, NULL::text AS coop_address";
      const cfgRes = await db.query(
        `SELECT program_title, directive_no, commune_authority, provincial_authority,
                official_portal_url, official_domain, inspection_unit${coopColsSql}
         FROM commune_endorsement_config
         WHERE id = 1
         LIMIT 1`,
      );
      if (cfgRes.rows[0]) {
        const c = camelRow<Record<string, string | null>>(cfgRes.rows[0]);
        cfg = {
          programTitle: c.programTitle || cfg.programTitle,
          directiveNo: c.directiveNo || cfg.directiveNo,
          communeAuthority: normalizeKrongBukAdminText(c.communeAuthority || cfg.communeAuthority),
          provincialAuthority: c.provincialAuthority || cfg.provincialAuthority,
          officialPortalUrl: c.officialPortalUrl || cfg.officialPortalUrl,
          officialDomain: c.officialDomain || cfg.officialDomain,
          inspectionUnit: normalizeKrongBukAdminText(c.inspectionUnit || cfg.inspectionUnit),
          coopLegalName: c.coopLegalName?.trim() || cfg.coopLegalName,
          coopTaxCode: c.coopTaxCode?.trim() || null,
          coopAddress: normalizeKrongBukAdminText(c.coopAddress?.trim() || cfg.coopAddress),
        };
      }
    }
    return cfg;
  };

  const config = db.cache
    ? await db.cache.getOrLoad("trace:endorsement-config", 60_000, ["trace"], loadConfig)
    : await loadConfig();

  const isEaKhal = Boolean(params.adminLocation && /ea\s*kh[aă]l/i.test(params.adminLocation));
  const partyCommuneAuthority = isEaKhal ? "Ủy ban Nhân dân Xã Ea Khăl" : config.communeAuthority;
  const partyInspectionUnit = isEaKhal
    ? "Tổ Giám sát Cộng đồng Xã Ea Khăl và Ban Kỹ thuật HTX Nông nghiệp Cư Né"
    : config.inspectionUnit;
  const hasSealedRecords = (params.totalSealedRecords ?? 0) > 0;

  const threePartyAttestation = [
    {
      partyOrder: 1,
      partyKey: "producer",
      roleLabel: "Nông hộ và Hợp tác xã Sản xuất",
      actorName: params.cooperativeName,
      status: params.chainVerified && hasSealedRecords ? "verified" : "review",
      evidenceCode: params.pucCode || "Chưa cập nhật",
      verifiedOn: null as string | null,
      summary: hasSealedRecords
        ? `Ghi chép nhật ký điện tử (${params.participatingHouseholdCount} hộ liên kết, ${params.onTimePct}% đúng hạn, niêm phong SHA-256)`
        : "Chưa có bản ghi nhật ký điện tử trên hệ thống",
    },
    {
      partyOrder: 2,
      partyKey: "commune_gov",
      roleLabel: "Chính quyền Xã và Tổ Giám sát Cộng đồng",
      actorName: partyCommuneAuthority,
      status: params.lastInspectionOn ? "verified" : "active",
      evidenceCode: params.latestMinuteCode || "Chưa có biên bản",
      verifiedOn: params.lastInspectionOn,
      summary: params.latestMinuteOfficer
        ? `Thẩm định hạn ngạch đầu vụ và kiểm tra thực địa bởi ${params.latestMinuteOfficer}`
        : `Giám sát thực địa định kỳ bởi ${partyInspectionUnit}`,
    },
    {
      partyOrder: 3,
      partyKey: "independent_lab",
      roleLabel: "Phòng Kiểm nghiệm Độc lập và Kiểm dịch",
      actorName: params.latestLab?.lab || "Chưa cập nhật",
      status:
        params.latestLab?.result === "pass"
          ? "verified"
          : params.latestLab?.result === "fail"
            ? "warning"
            : "pending",
      evidenceCode: params.latestLab?.code || params.phytoCertNo || "Chưa cập nhật",
      verifiedOn: params.latestLab?.sampledOn ?? null,
      summary: params.latestLab
        ? `Đối chiếu độc lập chỉ tiêu Cd, Vàng O và dư lượng${params.latestLab.labAccreditationCode ? ` (${params.latestLab.labAccreditationCode})` : ""}`
        : "Chưa cập nhật phiếu kiểm nghiệm mẫu lô",
    },
  ];

  return {
    governmentEndorsement: config,
    threePartyAttestation,
  };
}
