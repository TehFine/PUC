import "reflect-metadata";
import { plainToInstance } from "class-transformer";
import { validateSync } from "class-validator";
import type { AuditService } from "../src/audit/audit.service";
import { buildSessionResult } from "../src/auth/auth-session.helper";
import type { AuthUser } from "../src/auth/auth-user";
import { can, ROLES } from "../src/auth/permissions";
import { AppCacheService } from "../src/common/cache/app-cache.service";
import type { DatabaseService } from "../src/database/database.service";
import { NotificationsService, type RealtimeStreamEvent } from "../src/notifications/notifications.service";
import { SearchInquiriesDto, UpdateInquiryDto } from "../src/resources/news/partner-inquiries.dto";
import { PartnerInquiriesService } from "../src/resources/news/partner-inquiries.service";

const admin: AuthUser = {
  id: 1, role: "admin", fullName: "Quản trị", username: "admin", villageId: null, householdId: null,
};
const changes = { version: 1, resultNote: "Đã phản hồi", assigneeId: null, status: "contacted" } as const;

describe("Liên hệ hợp tác", () => {
  it("chỉ cấp quyền đọc và xử lý cho bốn vai trò tiếp nhận, chặn tài khoản ngoài phạm vi", async () => {
    const service = new PartnerInquiriesService({} as DatabaseService, {} as AuditService, {} as NotificationsService);
    for (const role of ROLES) {
      const receives = ["admin", "htx_head", "htx_deputy", "htx_officer"].includes(role);
      expect(can(role, "partner-inquiries", "read")).toBe(receives);
      expect(can(role, "partner-inquiries", "update")).toBe(receives);
      expect(can(role, "partner-inquiries", "delete")).toBe(false);
      const user = { ...admin, role, coopCode: receives ? "HTX-OTHER" : "HTX-CUNE" };
      expect(buildSessionResult(user).permissions["partner-inquiries"]).toBeUndefined();
      await expect(service.search(user, new SearchInquiriesDto())).rejects.toMatchObject({ status: 403 });
      await expect(service.pending(user)).rejects.toMatchObject({ status: 403 });
      await expect(service.detail(user, 1)).rejects.toMatchObject({ status: 403 });
      await expect(service.update(user, 1, changes, "")).rejects.toMatchObject({ status: 403 });
    }
  });

  it("từ chối phân trang, trạng thái, ghi chú, phiên bản và người phụ trách không hợp lệ", () => {
    const errors = (fields: object) => validateSync(plainToInstance(UpdateInquiryDto, { ...changes, ...fields }),
      { whitelist: true, forbidNonWhitelisted: true });
    expect(errors({})).toHaveLength(0);
    for (const fields of [{ version: 0 }, { status: "done" }, { resultNote: "a".repeat(2001) },
      { assigneeId: -1 }, { assigneeId: undefined }, { assigneeId: "2" }, { updatedBy: 42 }]) {
      expect(errors(fields).length).toBeGreaterThan(0);
    }
    for (const fields of [{ page: 0 }, { pageSize: 101 }, { q: "b".repeat(161) }, { status: "done" }]) {
      expect(validateSync(plainToInstance(SearchInquiriesDto, fields)).length).toBeGreaterThan(0);
    }
  });

  it("không ghi đè bản mới và không giao cho tài khoản ngoài HTX", async () => {
    const query = jest.fn().mockResolvedValueOnce({ rows: [{ version: 2 }] })
      .mockResolvedValueOnce({ rows: [{ version: 1 }] })
      .mockResolvedValueOnce({ rows: [{ role: "htx_officer", coopCode: "HTX-OTHER" }] });
    const db = { withActorTransaction: (_: unknown, work: (client: object) => unknown) => work({ query }) };
    const service = new PartnerInquiriesService(db as DatabaseService, {} as AuditService, {} as NotificationsService);
    await expect(service.update(admin, 1, changes, "")).rejects.toMatchObject({ status: 409 });
    await expect(service.update(admin, 1, { ...changes, assigneeId: 42 }, "")).rejects.toMatchObject({ status: 400 });
    expect(query).toHaveBeenCalledTimes(3);
  });

  it("gom thay đổi và chỉ báo cho vai trò được xem liên hệ", () => {
    jest.useFakeTimers();
    const cache = new AppCacheService();
    const stream = new NotificationsService({ cache } as DatabaseService);
    stream.onModuleInit();
    const outside: RealtimeStreamEvent[] = [];
    const closeOutside = stream.subscribeUserStream(100, "admin", (event) => outside.push(event), { inCuneScope: false });
    const subscriptions = ROLES.map((role, index) => {
      const events: RealtimeStreamEvent[] = [];
      const close = stream.subscribeUserStream(index + 1, role, (event) => events.push(event), { inCuneScope: true });
      return { role, events, close };
    });
    try {
      cache.onSqlMutation("INSERT INTO partner_inquiries (message) VALUES ('abcde')");
      cache.onSqlMutation("UPDATE partner_inquiries SET version = version + 1");
      jest.advanceTimersByTime(100);
      expect(outside).toEqual([]);
      for (const { role, events } of subscriptions) {
        expect(events).toEqual(can(role, "partner-inquiries", "read")
          ? [{ type: "data-sync", tags: ["partner-inquiries"] }] : []);
      }
    } finally {
      closeOutside();
      subscriptions.forEach(({ close }) => close());
      stream.onModuleDestroy();
      cache.onApplicationShutdown();
      jest.useRealTimers();
    }
  });
});
