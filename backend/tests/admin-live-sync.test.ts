import "reflect-metadata";
import { plainToInstance } from "class-transformer";
import { validateSync } from "class-validator";
import { AppCacheService } from "../src/common/cache/app-cache.service";
import type { DatabaseService } from "../src/database/database.service";
import { NotificationsService, type RealtimeStreamEvent } from "../src/notifications/notifications.service";
import { TraceLogQueryDto, UpdateGrowingZoneStatusDto } from "../src/resources/harvest/harvest.dto";
import { DiaryQueryDto } from "../src/resources/journal/journal.dto";

describe("Đồng bộ khu quản trị", () => {
  it("gộp tín hiệu nhật ký theo quyền và chỉ cập nhật danh sách quản lý khi gỡ tin nông hộ", () => {
    jest.useFakeTimers();
    const cache = new AppCacheService();
    const stream = new NotificationsService({ cache } as DatabaseService);
    stream.onModuleInit();
    const admin: RealtimeStreamEvent[] = [];
    const otherAdmin: RealtimeStreamEvent[] = [];
    const farmer: RealtimeStreamEvent[] = [];
    const enterprise: RealtimeStreamEvent[] = [];
    const close = [
      stream.subscribeUserStream(1, "admin", (e) => admin.push(e)),
      stream.subscribeUserStream(2, "admin", (e) => otherAdmin.push(e)),
      stream.subscribeUserStream(3, "farmer", (e) => farmer.push(e)),
      stream.subscribeUserStream(4, "enterprise", (e) => enterprise.push(e)),
    ];
    try {
      cache.onSqlMutation("INSERT INTO audit_logs (id) VALUES (1)");
      cache.onSqlMutation("INSERT INTO audit_logs (id) VALUES (2)");
      cache.onSqlMutation("INSERT INTO trace_detail_access_logs (id) VALUES (3)");
      jest.advanceTimersByTime(100);
      expect(admin).toEqual([{ type: "data-sync", tags: ["audit-log", "trace-logs"] }]);
      stream.emitSystemAlert("farmer", false);
      expect(admin.at(-1)).toEqual({ type: "system-alerts-sync" });
      expect(otherAdmin).toEqual(admin);
      expect(farmer).toEqual([{ type: "system-alert", audience: "farmer", active: false }]);
      expect(enterprise).toEqual([]);
    } finally {
      close.forEach((off) => off());
      stream.onModuleDestroy();
      cache.onApplicationShutdown();
      jest.useRealTimers();
    }
  });

  it("không cho xóa ngày hiệu lực khi sửa vùng, vẫn cho đổi trạng thái riêng", () => {
    const dto = { status: "active" };
    expect(validateSync(plainToInstance(UpdateGrowingZoneStatusDto, dto))).toHaveLength(0);
    for (const validUntil of [null, "", "2026-02-30"]) {
      expect(validateSync(plainToInstance(UpdateGrowingZoneStatusDto, { ...dto, validUntil }))).toHaveLength(1);
    }
  });

  it("kiểm tra giới hạn và bộ lọc trước khi đọc các trang nhật ký", () => {
    const query = plainToInstance(DiaryQueryDto, { householdId: "42", page: "2", pageSize: "25" });
    expect(validateSync(query)).toHaveLength(0);
    expect(query.householdId).toBe(42);
    expect(validateSync(plainToInstance(DiaryQueryDto, { householdId: "-1" }))).toHaveLength(1);
    expect(validateSync(plainToInstance(TraceLogQueryDto, { page: "0", limit: "201" }))).toHaveLength(2);
  });
});
