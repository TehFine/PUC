import { Injectable, OnModuleDestroy, OnModuleInit, Optional } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { AuditService } from "../audit/audit.service";
import type { AuthUser } from "../auth/auth-user";
import type { AppConfig } from "../config/configuration";
import { DatabaseService } from "../database/database.service";
import {
  evaluateAccessAndScope as evaluateAccessAndScopeHelper,
  resolveRoleBaseTier as resolveRoleBaseTierHelper,
} from "./traceability/traceability-access.helper";
import { resolveTraceLookupFlow } from "./traceability/traceability-lookup.helper";
import { queryTraceSamples } from "./traceability/traceability-samples.helper";
import { verifyLiveFieldGpsFlow } from "./traceability/traceability-signboard.helper";
import {
  resolveAdminLocation as resolveAdminLocationHelper,
  signRestrictedTraceMediaUrls,
} from "./traceability/traceability.helpers";
import {
  MAX_TOTAL_TRACE_STREAMS,
  MAX_TRACE_STREAMS_PER_IP,
  TRACE_SYNC_DEBOUNCE_MS,
  type EvaluatedTraceAccess,
  type MinutesScopeColsCache,
  type ResourceScopeTarget,
  type TraceAccessMemoryState,
  type TraceRealtimeEvent,
  type TraceRequestContext,
  type TraceResponse,
  type TraceRuntimeDeps,
  type TraceStreamSubscriber,
  type ViewerTier,
} from "./traceability/traceability.types";

export * from "./traceability/traceability.types";

/**
 * Facade điều phối Hồ sơ Truy xuất QR 3 tầng (Công khai, Doanh nghiệp, Cơ quan quản lý),
 * Đối chứng GPS thực địa và Đồng bộ thời gian thực qua SSE.
 * Toàn bộ nghiệp vụ chuyên biệt theo miền được tách tại `./traceability/*`.
 */
@Injectable()
export class TraceabilityService implements OnModuleInit, OnModuleDestroy {
  private readonly accessState: TraceAccessMemoryState = {
    failedAuditPassByIp: new Map<string, number[]>(),
    grantFingerprints: new Map<number, Set<string>>(),
    recentLoggedAccesses: new Map<string, number>(),
  };
  private readonly minutesColsCache: MinutesScopeColsCache = { value: null };
  private readonly traceSubscribers = new Set<TraceStreamSubscriber>();
  private unsubscribeCacheTags: (() => void) | null = null;
  private traceSyncTimer: ReturnType<typeof setTimeout> | null = null;
  private traceEpoch = 0;

  private readonly mediaTicketSecret: string;

  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    @Optional() config?: ConfigService<AppConfig, true>,
  ) {
    this.mediaTicketSecret =
      config?.get("jwt", { infer: true })?.accessSecret ||
      process.env.JWT_ACCESS_SECRET ||
      "puc-fallback-dev-media-ticket-secret-min-32-chars";
  }

  private get runtimeDeps(): TraceRuntimeDeps {
    return {
      db: this.db,
      audit: this.audit,
      accessState: this.accessState,
      minutesColsCache: this.minutesColsCache,
    };
  }

  onModuleInit(): void {
    if (!this.db.cache) return;
    this.unsubscribeCacheTags = this.db.cache.onTagsInvalidated((tags) => {
      if (
        !tags.includes("trace") &&
        !tags.includes("public-overview") &&
        !tags.includes("catalog") &&
        !tags.includes("news")
      ) {
        return;
      }
      this.traceEpoch += 1;
      if (this.traceSubscribers.size === 0) return;
      if (this.traceSyncTimer) return;
      this.traceSyncTimer = setTimeout(() => {
        this.traceSyncTimer = null;
        this.broadcastTraceUpdate();
      }, TRACE_SYNC_DEBOUNCE_MS);
      this.traceSyncTimer.unref?.();
    });
  }

  onModuleDestroy(): void {
    this.unsubscribeCacheTags?.();
    this.unsubscribeCacheTags = null;
    if (this.traceSyncTimer) {
      clearTimeout(this.traceSyncTimer);
      this.traceSyncTimer = null;
    }
    for (const sub of this.traceSubscribers) {
      try {
        sub.close?.();
      } catch {
        // Bỏ qua lỗi khi đóng kết nối
      }
    }
    this.traceSubscribers.clear();
  }

  private broadcastTraceUpdate(): void {
    if (this.traceSubscribers.size === 0) return;
    const event: TraceRealtimeEvent = {
      type: "trace-updated",
      epoch: this.traceEpoch,
      ts: new Date().toISOString(),
    };
    for (const sub of this.traceSubscribers) {
      try {
        sub.send(event);
      } catch {
        // Bỏ qua nếu kết nối vừa ngắt
      }
    }
  }

  /** Đăng ký nhận sự kiện cập nhật dữ liệu truy xuất thời gian thực qua SSE. */
  subscribeTraceStream(
    ip: string | undefined,
    send: (event: TraceRealtimeEvent) => void,
    onEvict?: () => void,
  ): () => void {
    const ipKey = (ip || "local").trim() || "local";
    const sameIpSubs: TraceStreamSubscriber[] = [];
    for (const s of this.traceSubscribers) {
      if (s.ipKey === ipKey) sameIpSubs.push(s);
    }
    while (sameIpSubs.length >= MAX_TRACE_STREAMS_PER_IP) {
      const oldest = sameIpSubs.shift();
      if (oldest) {
        this.traceSubscribers.delete(oldest);
        try {
          oldest.close?.();
        } catch {
          // ignore
        }
      }
    }
    if (this.traceSubscribers.size >= MAX_TOTAL_TRACE_STREAMS) {
      const oldestGlobal = this.traceSubscribers.values().next().value;
      if (oldestGlobal) {
        this.traceSubscribers.delete(oldestGlobal);
        try {
          oldestGlobal.close?.();
        } catch {
          // ignore
        }
      }
    }

    const sub: TraceStreamSubscriber = { ipKey, send, close: onEvict };
    this.traceSubscribers.add(sub);
    return () => {
      this.traceSubscribers.delete(sub);
    };
  }

  resolveRoleBaseTier(user?: AuthUser): ViewerTier {
    return resolveRoleBaseTierHelper(user);
  }

  evaluateAccessAndScope(ctx: TraceRequestContext, scope: ResourceScopeTarget): EvaluatedTraceAccess {
    return evaluateAccessAndScopeHelper(ctx, scope);
  }

  resolveAdminLocation(village?: unknown, zoneCode?: unknown): string {
    return resolveAdminLocationHelper(village, zoneCode);
  }

  /** Danh sách hồ sơ mẫu trên `/trace`: kèm qr_token ngẫu nhiên (/t/:token), mã lô chữ dự phòng và Bảng QR Thửa Đất mẫu. */
  async traceSamples(user?: AuthUser) {
    return queryTraceSamples(this.db, user);
  }

  /** Đối chứng trực tiếp tọa độ GPS điện thoại của Đoàn thẩm định / Cán bộ với ranh giới đa giác GIS của thửa đất. */
  async verifyLiveFieldGps(
    rawCode: string,
    dto: { latitude: number; longitude: number; accuracyMeters?: number; auditPass?: string },
    ctx: TraceRequestContext,
  ) {
    return verifyLiveFieldGpsFlow(this.runtimeDeps, rawCode, dto, ctx);
  }

  /** Tra cứu hồ sơ truy xuất QR 3 cấp độ: Công khai (Mục 1), Doanh nghiệp (Cấp 2), Cơ quan quản lý (Cấp 3) theo đúng Vai trò + Phạm vi. */
  async trace(rawCode: string, ctx: TraceRequestContext): Promise<TraceResponse> {
    const result = await this.traceInternal(rawCode, ctx);
    return signRestrictedTraceMediaUrls(result, ctx, this.mediaTicketSecret);
  }

  private async traceInternal(rawCode: string, ctx: TraceRequestContext): Promise<TraceResponse> {
    return resolveTraceLookupFlow(this.runtimeDeps, rawCode, ctx);
  }
}
