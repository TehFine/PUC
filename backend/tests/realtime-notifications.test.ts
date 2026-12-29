import type { INestApplication } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { Test } from "@nestjs/testing";
import bcrypt from "bcryptjs";
import http, { type Server } from "node:http";
import type { AddressInfo } from "node:net";
import request from "supertest";
import { AppModule } from "../src/app.module";
import { configureApp } from "../src/app.setup";
import { DatabaseService } from "../src/database/database.service";
import {
  NotificationsService,
  type RealtimeStreamEvent,
} from "../src/notifications/notifications.service";
import { TraceabilityService } from "../src/public/traceability.service";
import { TEST_PASSWORD } from "./constants";

const USERS = {
  admin: "0901234567",
  htx: "0912345678",
  inspector: "0923456789",
  villageOfficer: "0934567890", // Thôn 1
  farmerAn: "0905123456", // Hộ Nguyễn Văn An (#1, Thôn 1)
};

const TINY_JPEG = Buffer.from(
  "ffd8ffdb004300" +
  "08".repeat(64) +
  "ffc0000b080001000101011100ffc40014000100000000000000000000000000000000ffc40014100100000000000000000000000000000000ffda0008010100003f003fffd9",
  "hex",
);

let nest: INestApplication;
let app: Server;
let db: DatabaseService;
let notifications: NotificationsService;
let traceability: TraceabilityService;

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const instance = moduleRef.createNestApplication<NestExpressApplication>({ bodyParser: false });
  configureApp(instance);
  await instance.init();
  await new Promise<void>((resolve) => {
    const srv = instance.getHttpServer() as Server;
    if (srv.listening) {
      resolve();
      return;
    }
    srv.listen(0, "127.0.0.1", () => resolve());
  });
  nest = instance;
  app = instance.getHttpServer() as Server;
  db = instance.get(DatabaseService);
  notifications = instance.get(NotificationsService);
  traceability = instance.get(TraceabilityService);
});

afterAll(async () => {
  await nest.close();
});

async function loggedIn(username: string, password = TEST_PASSWORD) {
  const agent = request.agent(app);
  const res = await agent.post("/api/auth/login").send({ username, password });
  expect(res.status).toBe(200);
  return { agent, user: res.body.user as { id: number; role: string; username: string } };
}

describe("luồng thông báo và đồng bộ pending thời gian thực (SSE Realtime)", () => {
  it("Trưởng HTX yêu cầu xóa thành viên -> Phó HTX nhận ngay qua SSE + Dashboard pendingDeletions, tự thu hồi khi xử lý xong", async () => {
    const { agent: admin } = await loggedIn(USERS.admin);
    let headId = 0;
    let deputyId = 0;
    let tempHhId = 0;

    try {
      const pwHash = await bcrypt.hash("Password123", 10);
      const headRes = await db.query<{ id: number }>(
        `INSERT INTO users (full_name, username, password_hash, role, status, coop_code)
         VALUES ($1, $2, $3, 'htx_head', 'active', 'HTX-CUNE')
         RETURNING id`,
        ["Trưởng HTX Realtime", "0977001122", pwHash],
      );
      headId = Number(headRes.rows[0].id);

      const deputyRes = await db.query<{ id: number }>(
        `INSERT INTO users (full_name, username, password_hash, role, status, coop_code)
         VALUES ($1, $2, $3, 'htx_deputy', 'active', 'HTX-CUNE')
         RETURNING id`,
        ["Phó HTX Realtime", "0977001133", pwHash],
      );
      deputyId = Number(deputyRes.rows[0].id);

      const { agent: headAgent } = await loggedIn("0977001122", "Password123");
      const { agent: deputyAgent } = await loggedIn("0977001133", "Password123");

      const deputyEvents: RealtimeStreamEvent[] = [];
      const headEvents: RealtimeStreamEvent[] = [];
      const unsubDeputy = notifications.subscribeUserStream(deputyId, "htx_deputy", (ev) => {
        deputyEvents.push(ev);
      });
      const unsubHead = notifications.subscribeUserStream(headId, "htx_head", (ev) => {
        headEvents.push(ev);
      });

      try {
        const hhRes = await headAgent.post("/api/households").send({
          code: "KB-VT-001-HRT1",
          name: "Hộ Kiểm Thử Realtime Xóa",
          cccd: "260777888991",
          phone: "0977112233",
          villageId: 1,
          plotCount: 0,
          areaHa: 0,
        });
        expect(hhRes.status).toBe(201);
        tempHhId = Number(hhRes.body.id);

        deputyEvents.length = 0;
        headEvents.length = 0;

        // 1. Trưởng HTX bấm xóa thành viên -> Phó HTX nhận ngay sự kiện SSE notification
        const delRes = await headAgent.delete(`/api/households/${tempHhId}`);
        expect(delRes.status).toBe(200);
        expect(delRes.body.pendingApproval).toBe(true);
        const reqId = Number(delRes.body.request.id);

        const expectedLink = `/admin?section=system&sub=deletions&id=${reqId}`;
        const pushedToDeputy = deputyEvents.find(
          (e): e is Extract<RealtimeStreamEvent, { type: "notification" }> =>
            e.type === "notification" && e.item.link === expectedLink,
        );
        expect(pushedToDeputy).toBeDefined();
        expect(pushedToDeputy?.item.kind).toBe("approval");
        expect(pushedToDeputy?.item.readAt).toBeNull();

        // Dashboard của Phó HTX phản ánh ngay pendingDeletions >= 1
        const dashBefore = await deputyAgent.get("/api/dashboard/summary");
        expect(dashBefore.status).toBe(200);
        expect(Number(dashBefore.body.counts?.pendingDeletions)).toBeGreaterThanOrEqual(1);

        // 2. Nếu Phó HTX đã đọc thông báo mà chưa duyệt, khi Trưởng HTX gửi nhắc lại -> Phó HTX nhận lại thông báo mới tức thì
        await deputyAgent.post(`/api/notifications/${pushedToDeputy!.item.id}/read`);
        deputyEvents.length = 0;

        const repeatRes = await headAgent.delete(`/api/households/${tempHhId}`);
        expect(repeatRes.status).toBe(200);
        expect(repeatRes.body.alreadyPending).toBe(true);
        expect(
          deputyEvents.some(
            (e) => e.type === "notification" && e.item.link === expectedLink,
          ),
        ).toBe(true);

        // 3. Phó HTX phê duyệt -> tự động đánh dấu đã đọc thông báo pending (notifications-sync), báo ngược cho Trưởng HTX và giảm pendingDeletions
        deputyEvents.length = 0;
        headEvents.length = 0;
        const approveRes = await deputyAgent
          .post(`/api/deletion-requests/${reqId}/approve`)
          .send({ note: "Đồng thuận xóa hồ sơ thử nghiệm" });
        expect(approveRes.status).toBe(200);
        tempHhId = 0;

        expect(deputyEvents.some((e) => e.type === "notifications-sync")).toBe(true);
        expect(
          headEvents.some(
            (e) =>
              e.type === "notification" &&
              e.item.link === "/admin?section=system&sub=deletions" &&
              e.item.title.startsWith("Đã duyệt xóa"),
          ),
        ).toBe(true);

        const deputyListAfter = await deputyAgent.get("/api/notifications");
        const remainingUnread = (deputyListAfter.body.data as Array<{ link?: string; readAt?: string | null }>).filter(
          (n) => n.link === expectedLink && !n.readAt,
        );
        expect(remainingUnread).toHaveLength(0);
      } finally {
        unsubDeputy();
        unsubHead();
      }
    } finally {
      if (tempHhId) {
        await db.query("DELETE FROM member_deletion_requests WHERE target_type = 'household' AND target_id = $1", [
          tempHhId,
        ]);
        await db.query("DELETE FROM households WHERE id = $1", [tempHhId]);
      }
      if (headId || deputyId) {
        await db.query(
          "DELETE FROM member_deletion_requests WHERE requested_by = ANY($1::bigint[]) OR reviewed_by = ANY($1::bigint[]) OR (target_type = 'account' AND target_id = ANY($1::bigint[]))",
          [[headId, deputyId].filter(Boolean)],
        );
        await db.query("DELETE FROM notifications WHERE user_id = ANY($1::bigint[])", [
          [headId, deputyId].filter(Boolean),
        ]);
        await db.query("DELETE FROM users WHERE id = ANY($1::bigint[])", [
          [headId, deputyId].filter(Boolean),
        ]);
      }
    }
  });

  it("đồng bộ phun thuốc từ cổng hộ dân vào hồ sơ, tổng quan và đúng phạm vi thôn", async () => {
    const [{ agent: admin, user }, { agent: farmer }, { agent: officer }] = await Promise.all([
      loggedIn(USERS.admin), loggedIn(USERS.farmerAn), loggedIn(USERS.villageOfficer),
    ]);
    const path = "/api/households/1/diary";
    const combined = "/api/journal/diary";
    await farmer.get(combined).expect(403);
    await admin.get(combined + "?unexpected=1").expect(400);
    await admin.get("/api/accounts/role-counts").expect(200);
    await farmer.get("/api/accounts/role-counts").expect(403);
    await farmer.get("/api/harvest/trace-access-logs").expect(403);
    const other = await db.query("SELECT id FROM households WHERE village_id <> 1 LIMIT 1");
    expect((await officer.get(`/api/households/${other.rows[0].id}/diary`)).status).toBe(404);
    expect((await officer.get(combined + "?householdId=" + other.rows[0].id).expect(200)).body.total).toBe(0);
    expect((await farmer.get(path)).status).toBe(403);
    expect((await admin.get(path + "?householdId=2")).status).toBe(400);
    expect((await admin.get(path + "?pageSize=101")).status).toBe(400);

    const [before, dashboard, overview, allowed] = await Promise.all([
      admin.get(path).expect(200),
      admin.get("/api/dashboard/summary").expect(200),
      farmer.get("/api/portal/overview").expect(200),
      db.query("SELECT id FROM pesticides WHERE status = 'allowed' ORDER BY id LIMIT 1"),
    ]);
    const events: RealtimeStreamEvent[] = [];
    const unsubscribe = notifications.subscribeUserStream(user.id, "admin", (event) => events.push(event));
    let sprayId: number | undefined;
    try {
      const created = await farmer.post("/api/portal/spray").send({
        pesticideId: allowed.rows[0].id, dose: "0.6 lít/ha", areaHa: 1.2,
        source: "Cửa hàng HTX", plotCode: "TH1-002",
      }).expect(201);
      sprayId = created.body.id;
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(events.some((event) => event.type === "data-sync" && event.tags.includes("dashboard"))).toBe(true);
      const [diary, profile, summary, home] = await Promise.all([
        admin.get(path + "?pageSize=1").expect(200),
        officer.get("/api/households/1").expect(200),
        admin.get("/api/dashboard/summary").expect(200),
        farmer.get("/api/portal/overview").expect(200),
      ]);
      expect(diary.body.total).toBe(before.body.total + 1);
      expect(diary.body.data).toMatchObject([{ kind: "spray", id: sprayId, plotCode: "TH1-002" }]);
      const ledger = await admin.get(combined + "?householdId=1&pageSize=1").expect(200);
      expect(ledger.body.total).toBe(diary.body.total);
      expect(ledger.body.data).toMatchObject([{ kind: "spray", sprays: [{ id: sprayId }] }]);
      expect(profile.body.diaryCount).toBe(diary.body.total);
      expect(summary.body.counts.journalLast30Days).toBe(dashboard.body.counts.journalLast30Days + 1);
      expect(home.body.stats.journalLast30Days).toBe(overview.body.stats.journalLast30Days + 1);
    } finally {
      unsubscribe();
      if (sprayId) await db.query("DELETE FROM spray_records WHERE id = $1", [sprayId]);
    }
    expect((await admin.get(path).expect(200)).body.total).toBe(before.body.total);
  });

  it("nông hộ cập nhật trên cổng hộ dân -> cán bộ giám sát nhận SSE tức thì đúng phân quyền RBAC; nông hộ nhận SSE khi cán bộ xử lý", async () => {
    const [htxSession, villageSession, inspectorSession, farmerSession] = await Promise.all([
      loggedIn(USERS.htx),
      loggedIn(USERS.villageOfficer),
      loggedIn(USERS.inspector),
      loggedIn(USERS.farmerAn),
    ]);

    const htxEvents: RealtimeStreamEvent[] = [];
    const villageEvents: RealtimeStreamEvent[] = [];
    const farmerEvents: RealtimeStreamEvent[] = [];

    const unsubHtx = notifications.subscribeUserStream(htxSession.user.id, "htx_officer", (ev) =>
      htxEvents.push(ev),
    );
    const unsubVillage = notifications.subscribeUserStream(
      villageSession.user.id,
      "village_officer",
      (ev) => villageEvents.push(ev),
    );
    const unsubFarmer = notifications.subscribeUserStream(farmerSession.user.id, "farmer", (ev) =>
      farmerEvents.push(ev),
    );

    let createdApprovalId = 0;
    let createdDeclId = 0;
    let createdLabId = 0;
    let createdMinuteId = 0;
    let createdJournalId = 0;
    let createdPlotCode = "";
    let registeredPendingUserId = 0;
    const origHh1 = (
      await db.query<{ plot_count: number; area_ha: string; avatar_id: number | null }>(
        "SELECT plot_count, area_ha::text, avatar_id FROM households WHERE id = 1",
      )
    ).rows[0];

    try {
      // 1a. Thao tác cá nhân (tùy chọn hiển thị tên trên QR) KHÔNG bắn thông báo chuông lên cán bộ / quản trị viên
      htxEvents.length = 0;
      villageEvents.length = 0;
      const consentRes = await farmerSession.agent
        .patch("/api/portal/profile/trace-consent")
        .send({ publicTraceConsent: true });
      expect(consentRes.status).toBe(200);
      expect(htxEvents.some((e) => e.type === "notification")).toBe(false);
      expect(villageEvents.some((e) => e.type === "notification")).toBe(false);

      // 1b. Nông hộ có avatar tròn ghi nhật ký canh tác -> Cán bộ HTX và Cán bộ Thôn 1 nhận thông báo SSE + API kèm avatar trực tiếp của hộ
      const avatarUploadRes = await farmerSession.agent
        .post("/api/uploads")
        .field("purpose", "avatar")
        .attach("file", TINY_JPEG, "household-avatar-rt.jpg");
      expect(avatarUploadRes.status).toBe(201);
      const setAvatarRes = await farmerSession.agent
        .patch("/api/portal/profile/avatar")
        .send({ avatarId: avatarUploadRes.body.id });
      expect(setAvatarRes.status).toBe(200);
      const expectedAvatarUrl = String(setAvatarRes.body.avatarUrl || "");
      expect(expectedAvatarUrl.length).toBeGreaterThan(0);

      htxEvents.length = 0;
      villageEvents.length = 0;
      const jPhotoRes = await farmerSession.agent
        .post("/api/uploads")
        .field("purpose", "journal")
        .attach("file", TINY_JPEG, "journal-rt.jpg");
      expect(jPhotoRes.status).toBe(201);
      const todayForJournal = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Ho_Chi_Minh" });
      const journalRes = await farmerSession.agent.post("/api/portal/journal").send({
        entryOn: todayForJournal,
        plotCode: "TH1-001",
        activity: "Tưới nước giữ ẩm gốc",
        detail: "Kiểm thử thông báo realtime nhật ký",
        photoIds: [jPhotoRes.body.id],
      });
      expect(journalRes.status).toBe(201);
      createdJournalId = Number(journalRes.body.id);

      const expectedMediaUrl = `/api/uploads/${jPhotoRes.body.id}`;
      const diary = await htxSession.agent.get("/api/households/1/diary").expect(200);
      expect(diary.body.data).toContainEqual(expect.objectContaining({
        kind: "journal", id: createdJournalId, photoUrls: [expectedMediaUrl],
      }));
      const htxDiaryPush = htxEvents.find(
        (e): e is Extract<RealtimeStreamEvent, { type: "notification" }> =>
          e.type === "notification" && e.item.kind === "protocol" && e.item.link === "/admin?section=journal",
      );
      expect(htxDiaryPush).toBeDefined();
      expect(Number(htxDiaryPush?.item.householdId)).toBe(1);
      expect(htxDiaryPush?.item.householdAvatarUrl).toBe(expectedAvatarUrl);
      expect(typeof htxDiaryPush?.item.householdName).toBe("string");
      expect(htxDiaryPush?.item.mediaUrl).toBe(expectedMediaUrl);

      const htxNotifListRes = await htxSession.agent.get("/api/notifications");
      expect(htxNotifListRes.status).toBe(200);
      const listedDiaryNotif = (
        htxNotifListRes.body.data as Array<{
          id: number;
          householdId?: number | null;
          householdName?: string | null;
          householdAvatarUrl?: string | null;
          mediaUrl?: string | null;
        }>
      ).find((n) => Number(n.id) === Number(htxDiaryPush?.item.id));
      expect(listedDiaryNotif).toBeDefined();
      expect(Number(listedDiaryNotif?.householdId)).toBe(1);
      expect(listedDiaryNotif?.householdAvatarUrl).toBe(expectedAvatarUrl);
      expect(listedDiaryNotif?.mediaUrl).toBe(expectedMediaUrl);

      expect(
        villageEvents.some(
          (e) =>
            e.type === "notification" &&
            e.item.kind === "protocol" &&
            e.item.link === "/admin?section=journal" &&
            e.item.householdAvatarUrl === expectedAvatarUrl &&
            e.item.mediaUrl === expectedMediaUrl,
        ),
      ).toBe(true);

      // 1c. Cán bộ HTX đánh dấu xác nhận nhật ký -> Nông hộ nhận ngay SSE xác nhận kèm tên tác nhân & ảnh thu nhỏ, bấm lặp không bắn trùng
      const htxUserRow = (
        await db.query<{ full_name: string }>("SELECT full_name FROM users WHERE id = $1", [htxSession.user.id])
      ).rows[0];
      farmerEvents.length = 0;
      const verifyJournalRes = await htxSession.agent
        .post(`/api/journal/${createdJournalId}/verify`)
        .send({ verified: true });
      expect(verifyJournalRes.status).toBe(200);
      const farmerVerifyPush = farmerEvents.find(
        (e): e is Extract<RealtimeStreamEvent, { type: "notification" }> =>
          e.type === "notification" &&
          e.item.kind === "protocol" &&
          e.item.title === "Nhật ký canh tác đã được HTX xác nhận" &&
          e.item.link === "/portal?tab=diary",
      );
      expect(farmerVerifyPush).toBeDefined();
      expect(farmerVerifyPush?.item.mediaUrl).toBe(expectedMediaUrl);
      expect(farmerVerifyPush?.item.actorName).toBe(htxUserRow.full_name);

      const farmerNotifListRes = await farmerSession.agent.get("/api/notifications");
      expect(farmerNotifListRes.status).toBe(200);
      const listedFarmerVerifyNotif = (
        farmerNotifListRes.body.data as Array<{
          id: number;
          actorName?: string | null;
          mediaUrl?: string | null;
        }>
      ).find((n) => Number(n.id) === Number(farmerVerifyPush?.item.id));
      expect(listedFarmerVerifyNotif).toBeDefined();
      expect(listedFarmerVerifyNotif?.mediaUrl).toBe(expectedMediaUrl);
      expect(listedFarmerVerifyNotif?.actorName).toBe(htxUserRow.full_name);

      farmerEvents.length = 0;
      const repeatVerifyRes = await htxSession.agent
        .post(`/api/journal/${createdJournalId}/verify`)
        .send({ verified: true });
      expect(repeatVerifyRes.status).toBe(200);
      expect(
        farmerEvents.some(
          (e) => e.type === "notification" && e.item.title === "Nhật ký canh tác đã được HTX xác nhận",
        ),
      ).toBe(false);

      // 1d. Cán bộ HTX cập nhật ranh giới bản đồ thửa đất -> Nông hộ nhận ngay thông báo cập nhật thành công
      createdPlotCode = `RT-PLOT-${Date.now().toString().slice(-6)}`;
      farmerEvents.length = 0;
      const createPlotRes = await htxSession.agent.post("/api/plots").send({
        code: createdPlotCode,
        householdId: 1,
        village: "Thôn 1",
        zone: "KB-VT-001",
        variety: "Ri6",
        geometry: {
          type: "Polygon",
          coordinates: [
            [
              [108.221, 12.891],
              [108.222, 12.891],
              [108.222, 12.892],
              [108.221, 12.892],
              [108.221, 12.891],
            ],
          ],
        },
      });
      expect(createPlotRes.status).toBe(201);
      expect(
        farmerEvents.some(
          (e) =>
            e.type === "notification" &&
            e.item.title === `Đã cập nhật bản đồ thửa đất ${createdPlotCode} thành công` &&
            e.item.link === `/portal?tab=plots&plot=${encodeURIComponent(createdPlotCode)}`,
        ),
      ).toBe(true);

      const { agent: adminPlotAgent } = await loggedIn(USERS.admin);
      farmerEvents.length = 0;
      const patchPlotRes = await adminPlotAgent
        .patch(`/api/plots/${encodeURIComponent(createdPlotCode)}/geometry`)
        .send({
          updateArea: false,
          geometry: {
            type: "Polygon",
            coordinates: [
              [
                [108.221, 12.891],
                [108.2225, 12.891],
                [108.2225, 12.8922],
                [108.221, 12.8922],
                [108.221, 12.891],
              ],
            ],
          },
        });
      expect(patchPlotRes.status).toBe(200);
      expect(
        farmerEvents.some(
          (e) =>
            e.type === "notification" &&
            e.item.title === `Đã cập nhật bản đồ thửa đất ${createdPlotCode} thành công` &&
            e.item.link === `/portal?tab=plots&plot=${encodeURIComponent(createdPlotCode)}`,
        ),
      ).toBe(true);

      // 2. Nông hộ nộp khai báo sản lượng thu hoạch -> Cán bộ HTX nhận SSE, Cán bộ Thôn (không có quyền harvest:read) KHÔNG nhận
      htxEvents.length = 0;
      villageEvents.length = 0;
      const declRes = await farmerSession.agent.post("/api/portal/harvest-declarations").send({
        plotCode: "TH1-001",
        weightKg: 420,
        gradeAKg: 300,
        gradeBKg: 120,
        note: "Khai báo thu hái kiểm thử realtime",
      });
      expect(declRes.status).toBe(201);
      createdDeclId = Number(declRes.body.id);
      const declLink = `/admin?section=harvest&id=${createdDeclId}`;
      expect(
        htxEvents.some((e) => e.type === "notification" && e.item.link === declLink),
      ).toBe(true);
      expect(
        villageEvents.some((e) => e.type === "notification" && e.item.kind === "harvest"),
      ).toBe(false);

      // Nông hộ hủy khai báo thu hoạch -> tự động đẩy notifications-sync thu hồi trạng thái chưa đọc
      htxEvents.length = 0;
      const cancelDecl = await farmerSession.agent.delete(
        `/api/portal/harvest-declarations/${createdDeclId}`,
      );
      expect(cancelDecl.status).toBe(200);
      createdDeclId = 0;
      expect(htxEvents.some((e) => e.type === "notifications-sync")).toBe(true);

      // 3. Nông hộ gửi yêu cầu xét duyệt hồ sơ -> Cán bộ HTX nhận SSE; Cán bộ HTX duyệt -> Nông hộ nhận SSE tức thì
      htxEvents.length = 0;
      const appRes = await farmerSession.agent.post("/api/portal/approvals").send({
        requestType: "Đề nghị kiểm tra thửa trước thu hoạch",
        plotCode: "TH1-001",
        note: "Kiểm thử realtime hồ sơ",
      });
      expect(appRes.status).toBe(201);
      createdApprovalId = Number(appRes.body.id);
      const appLink = `/admin?section=approval&id=${createdApprovalId}`;
      expect(
        htxEvents.some((e) => e.type === "notification" && e.item.link === appLink),
      ).toBe(true);

      farmerEvents.length = 0;
      htxEvents.length = 0;
      const reviewRes = await htxSession.agent
        .post(`/api/approvals/${createdApprovalId}/approve`)
        .send({ note: "Đủ điều kiện kiểm tra" });
      expect(reviewRes.status).toBe(200);
      expect(htxEvents.some((e) => e.type === "notifications-sync")).toBe(true);
      expect(
        farmerEvents.some(
          (e) => e.type === "notification" && e.item.link === "/portal?tab=home",
        ),
      ).toBe(true);

      // 4. Nông hộ mới tự đăng ký tài khoản -> Cán bộ HTX nhận ngay thông báo pending tài khoản
      htxEvents.length = 0;
      const regPhone = "0966554433";
      await db.query("DELETE FROM users WHERE username = $1 AND status = 'pending'", [regPhone]);
      const regRes = await request(app).post("/api/auth/register").send({
        fullName: "Nông Hộ Đăng Ký Realtime",
        phone: regPhone,
        password: "Password123",
        villageId: 1,
        note: "Xin gắn mã hộ Thôn 1",
      });
      expect(regRes.status).toBe(201);
      const regPush = htxEvents.find(
        (e): e is Extract<RealtimeStreamEvent, { type: "notification" }> =>
          e.type === "notification" &&
          Boolean(e.item.link?.startsWith("/admin?section=approval&sub=registrations&id=")),
      );
      expect(regPush).toBeDefined();
      registeredPendingUserId = Number(regPush!.item.link!.split("id=")[1] || 0);

      // 5. Cán bộ kiểm tra tạo biên bản & xác thực phiếu kiểm nghiệm nháp -> Nông hộ nhận SSE notification + data-sync portal
      farmerEvents.length = 0;
      const photoUpload = await inspectorSession.agent
        .post("/api/uploads")
        .field("purpose", "inspection")
        .attach("file", TINY_JPEG, "minute-rt.jpg");
      expect(photoUpload.status).toBe(201);

      const todayIso = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Ho_Chi_Minh" });
      const minRes = await inspectorSession.agent.post("/api/minutes").send({
        code: `BB-RT-${Date.now().toString().slice(-6)}`,
        heldOn: todayIso,
        location: "Thôn 1",
        officer: "Kiểm tra viên Realtime",
        result: "pass",
        householdId: 1,
        plotCode: "TH1-001",
        photoIds: [photoUpload.body.id],
      });
      expect(minRes.status).toBe(201);
      createdMinuteId = Number(minRes.body.id);
      expect(
        farmerEvents.some(
          (e) => e.type === "notification" && e.item.link === "/portal?tab=inspection",
        ),
      ).toBe(true);

      const scanUpload = await inspectorSession.agent
        .post("/api/uploads")
        .field("purpose", "lab")
        .attach("file", TINY_JPEG, "lab-rt.jpg");
      expect(scanUpload.status).toBe(201);

      const draftLab = await inspectorSession.agent.post("/api/testing").send({
        code: `KN-RT-${Date.now().toString().slice(-6)}`,
        householdId: 1,
        plotCode: "TH1-001",
        sampledOn: todayIso,
        cdMgKg: 0.02,
        yellowOPositive: false,
        residueMgKg: 0.01,
        result: "pass",
        lab: "Trung tâm Kiểm nghiệm Vùng",
        recordStatus: "draft",
      });
      expect(draftLab.status).toBe(201);
      createdLabId = Number(draftLab.body.id);

      farmerEvents.length = 0;
      const verifyLab = await inspectorSession.agent.patch(`/api/testing/${createdLabId}`).send({
        recordStatus: "verified",
        scanAttachmentId: scanUpload.body.id,
      });
      expect(verifyLab.status).toBe(200);
      expect(
        farmerEvents.some(
          (e) => e.type === "notification" && e.item.kind === "lab",
        ),
      ).toBe(true);

      // Chờ 70ms để debounce data-sync (40ms) xả sự kiện tag 'portal' tới nông hộ
      await new Promise((r) => setTimeout(r, 80));
      expect(
        farmerEvents.some(
          (e) => e.type === "data-sync" && e.tags.includes("portal"),
        ),
      ).toBe(true);
    } finally {
      unsubHtx();
      unsubVillage();
      unsubFarmer();
      if (createdApprovalId) {
        await db.query("DELETE FROM approvals WHERE id = $1", [createdApprovalId]);
      }
      if (createdDeclId) {
        await db.query("DELETE FROM harvest_declarations WHERE id = $1", [createdDeclId]);
      }
      if (createdMinuteId) {
        await db.query("DELETE FROM inspection_minutes WHERE id = $1", [createdMinuteId]);
      }
      if (createdLabId) {
        await db.query("DELETE FROM lab_tests WHERE id = $1", [createdLabId]);
      }
      if (createdJournalId) {
        await db.query("DELETE FROM journal_entries WHERE id = $1", [createdJournalId]);
      }
      if (createdPlotCode) {
        await db.query("DELETE FROM plot_signboard_tokens WHERE plot_code = $1", [createdPlotCode]);
        const hasPlotsTbl = await db.query<{ t: string | null }>("SELECT to_regclass('public.plots')::text AS t");
        if (hasPlotsTbl.rows[0]?.t) {
          await db.query("DELETE FROM plots WHERE code = $1", [createdPlotCode]);
        }
        if (origHh1) {
          await db.query("UPDATE households SET plot_count = $1, area_ha = $2::numeric WHERE id = 1", [
            origHh1.plot_count,
            origHh1.area_ha,
          ]);
        }
      }
      await db.query("UPDATE households SET public_trace_consent = false, avatar_id = $1 WHERE id = 1", [
        origHh1?.avatar_id ?? null,
      ]);
      await db.query("UPDATE users SET avatar_id = $1 WHERE household_id = 1", [
        origHh1?.avatar_id ?? null,
      ]);
      if (registeredPendingUserId) {
        await db.query("DELETE FROM users WHERE id = $1 AND status = 'pending'", [
          registeredPendingUserId,
        ]);
      }
    }
  });

  it("endpoint HTTP GET /api/notifications/stream đẩy khung SSE tức thì không bị nén đệm", async () => {
    const loginRes = await request(app)
      .post("/api/auth/login")
      .set("User-Agent", "PUC-Realtime-SSE-Test/1.0")
      .send({ username: USERS.htx, password: TEST_PASSWORD });
    expect(loginRes.status).toBe(200);
    const rawCookies = loginRes.headers["set-cookie"];
    const cookieHeader = (Array.isArray(rawCookies) ? rawCookies : [String(rawCookies || "")])
      .map((c) => c.split(";")[0])
      .filter(Boolean)
      .join("; ");
    const htxUserId = Number(loginRes.body.user.id);

    const addr = app.address() as AddressInfo;
    const receivedChunks: string[] = [];

    await new Promise<void>((resolve, reject) => {
      const req = http.request(
        {
          hostname: "127.0.0.1",
          port: addr.port,
          path: "/api/notifications/stream",
          method: "GET",
          headers: {
            Cookie: cookieHeader,
            "User-Agent": "PUC-Realtime-SSE-Test/1.0",
            "Accept-Encoding": "gzip, deflate",
            Accept: "text/event-stream",
          },
        },
        (res) => {
          try {
            expect(res.statusCode).toBe(200);
            expect(res.headers["content-type"]).toContain("text/event-stream");
            expect(res.headers["content-encoding"]).toBe("identity");
            expect(res.headers["cache-control"]).toContain("no-transform");
          } catch (err) {
            req.destroy();
            reject(err);
            return;
          }

          let triggered = false;
          res.setEncoding("utf8");
          res.on("data", (chunk: string) => {
            receivedChunks.push(chunk);
            const joined = receivedChunks.join("");
            if (!triggered && joined.includes(": connected")) {
              triggered = true;
              void notifications.notifyUsers([htxUserId], {
                kind: "system",
                title: "Kiểm tra đẩy luồng SSE trực tiếp",
                body: "Khung SSE không bị giữ trong bộ đệm nén",
                link: "/admin?section=dashboard",
              });
            }
            if (joined.includes("Kiểm tra đẩy luồng SSE trực tiếp")) {
              req.destroy();
              resolve();
            }
          });
          res.on("error", () => {
            // destroy() sau khi nhận đủ dữ liệu có thể phát ECONNRESET
          });
        },
      );
      req.on("error", (err) => {
        if (receivedChunks.join("").includes("Kiểm tra đẩy luồng SSE trực tiếp")) {
          resolve();
          return;
        }
        reject(err);
      });
      req.end();
    });

    expect(receivedChunks.join("")).toContain('"type":"notification"');
  });

  it("đồng bộ tức thì trạng thái đã đọc giữa Chuông và từng Tab qua POST /api/notifications/read-batch, :id/read, read-all trên đa phiên SSE", async () => {
    const [adminTabA, adminTabB, otherStaff] = await Promise.all([
      loggedIn(USERS.admin),
      loggedIn(USERS.admin),
      loggedIn(USERS.htx),
    ]);
    const adminId = adminTabA.user.id;
    const otherId = otherStaff.user.id;

    const streamTabA: RealtimeStreamEvent[] = [];
    const streamTabB: RealtimeStreamEvent[] = [];
    const unsubA = notifications.subscribeUserStream(adminId, "admin", (ev) => streamTabA.push(ev));
    const unsubB = notifications.subscribeUserStream(adminId, "admin", (ev) => streamTabB.push(ev));

    const createdNotifIds: number[] = [];
    try {
      // 1. Khi có 2 thông báo Cấp quyền QR và 1 thông báo Hồ sơ đến -> cả 2 phiên mở của Admin đều nhận SSE đồng thời
      await notifications.notifyUsers([adminId], {
        kind: "approval",
        title: "Yêu cầu mở quyền xem QR (QR-SYNC-01)",
        body: "Đoàn kiểm tra đề nghị mở quyền xem lô SR-SYNC-01",
        link: "/admin?section=system&sub=trace-requests&id=99001",
      });
      await notifications.notifyUsers([adminId], {
        kind: "approval",
        title: "Yêu cầu mở quyền xem QR (QR-SYNC-02)",
        body: "Đoàn kiểm tra đề nghị mở quyền xem lô SR-SYNC-02",
        link: "/admin?section=system&sub=trace-requests&id=99002",
      });
      await notifications.notifyUsers([adminId], {
        kind: "approval",
        title: "Hồ sơ chờ duyệt đồng bộ (HS-SYNC-03)",
        body: "Đề nghị kiểm tra thửa trước thu hoạch",
        link: "/admin?section=approval&id=99003",
      });
      await notifications.notifyUsers([otherId], {
        kind: "approval",
        title: "Thông báo riêng của cán bộ khác",
        body: "Không được phép bị tài khoản khác đánh dấu đã đọc",
        link: "/admin?section=approval&id=99004",
      });

      const pushedItemsA = streamTabA
        .filter((e): e is Extract<RealtimeStreamEvent, { type: "notification" }> => e.type === "notification")
        .map((e) => e.item);
      const pushedItemsB = streamTabB
        .filter((e): e is Extract<RealtimeStreamEvent, { type: "notification" }> => e.type === "notification")
        .map((e) => e.item);

      expect(pushedItemsA.length).toBeGreaterThanOrEqual(3);
      expect(pushedItemsB.length).toBeGreaterThanOrEqual(3);

      const qr1 = pushedItemsA.find((n) => n.title.includes("QR-SYNC-01"))!;
      const qr2 = pushedItemsA.find((n) => n.title.includes("QR-SYNC-02"))!;
      const hs3 = pushedItemsA.find((n) => n.title.includes("HS-SYNC-03"))!;
      expect(qr1).toBeDefined();
      expect(qr2).toBeDefined();
      expect(hs3).toBeDefined();
      createdNotifIds.push(qr1.id, qr2.id, hs3.id);

      const otherListBefore = await otherStaff.agent.get("/api/notifications");
      const otherNotif = (otherListBefore.body.data as Array<{ id: number; title: string; readAt: string | null }>).find(
        (n) => n.title === "Thông báo riêng của cán bộ khác",
      )!;
      expect(otherNotif).toBeDefined();
      createdNotifIds.push(otherNotif.id);

      // 2. Chặn payload sai định dạng hoặc kèm trường lạ (whitelist + forbidNonWhitelisted) và chặn đánh dấu hộ người khác
      const invalidEmpty = await adminTabA.agent.post("/api/notifications/read-batch").send({ ids: [] });
      expect(invalidEmpty.status).toBe(400);

      const invalidExtra = await adminTabA.agent
        .post("/api/notifications/read-batch")
        .send({ ids: [qr1.id], userId: otherId });
      expect(invalidExtra.status).toBe(400);

      const crossUserAttempt = await adminTabA.agent
        .post("/api/notifications/read-batch")
        .send({ ids: [otherNotif.id] });
      expect(crossUserAttempt.status).toBe(200);
      expect(crossUserAttempt.body.updated).toBe(0);

      const otherListAfter = await otherStaff.agent.get("/api/notifications");
      const otherStillUnread = (
        otherListAfter.body.data as Array<{ id: number; readAt: string | null }>
      ).find((n) => n.id === otherNotif.id);
      expect(otherStillUnread?.readAt).toBeNull();

      // 3. Mở xem tab Cấp quyền QR trên Tab A -> gọi read-batch cho 2 thông báo QR -> cả Tab A và Tab B nhận ngay readIds qua SSE
      streamTabA.length = 0;
      streamTabB.length = 0;

      const batchRes = await adminTabA.agent
        .post("/api/notifications/read-batch")
        .send({ ids: [qr1.id, qr2.id] });
      expect(batchRes.status).toBe(200);
      expect(batchRes.body.updated).toBe(2);
      expect(batchRes.body.readIds).toEqual(expect.arrayContaining([qr1.id, qr2.id]));

      const syncA = streamTabA.find(
        (e): e is Extract<RealtimeStreamEvent, { type: "notifications-sync" }> => e.type === "notifications-sync",
      );
      const syncB = streamTabB.find(
        (e): e is Extract<RealtimeStreamEvent, { type: "notifications-sync" }> => e.type === "notifications-sync",
      );
      expect(syncA?.readIds).toEqual(expect.arrayContaining([qr1.id, qr2.id]));
      expect(syncB?.readIds).toEqual(expect.arrayContaining([qr1.id, qr2.id]));

      const listAfterQrTab = await adminTabB.agent.get("/api/notifications");
      const byId = new Map(
        (listAfterQrTab.body.data as Array<{ id: number; readAt: string | null }>).map((n) => [n.id, n]),
      );
      expect(byId.get(qr1.id)?.readAt).toBeTruthy();
      expect(byId.get(qr2.id)?.readAt).toBeTruthy();
      expect(byId.get(hs3.id)?.readAt).toBeNull();

      // 4. Bấm "Đọc hết" trên Chuông ở Tab B -> cả Tab A và Tab B nhận ngay readAll: true đồng thời, số chưa đọc về 0
      streamTabA.length = 0;
      streamTabB.length = 0;
      const readAllRes = await adminTabB.agent.post("/api/notifications/read-all");
      expect(readAllRes.status).toBe(200);

      const syncAllA = streamTabA.find(
        (e): e is Extract<RealtimeStreamEvent, { type: "notifications-sync" }> => e.type === "notifications-sync",
      );
      const syncAllB = streamTabB.find(
        (e): e is Extract<RealtimeStreamEvent, { type: "notifications-sync" }> => e.type === "notifications-sync",
      );
      expect(syncAllA?.readAll).toBe(true);
      expect(syncAllB?.readAll).toBe(true);

      const finalAdminList = await adminTabA.agent.get("/api/notifications");
      expect(finalAdminList.body.unread).toBe(0);
    } finally {
      unsubA();
      unsubB();
      if (createdNotifIds.length > 0) {
        await db.query("DELETE FROM notifications WHERE id = ANY($1::bigint[])", [createdNotifIds]);
      }
      await db.query("DELETE FROM notifications WHERE title = 'Thông báo riêng của cán bộ khác'");
    }
  });

  it("số liệu công khai /api/public/overview và luồng SSE /api/public/trace-stream cập nhật tức thì khi thêm hộ, đổi diện tích hoặc sửa bản đồ thửa đất", async () => {
    const { agent: admin } = await loggedIn(USERS.admin);
    const streamEvents: Array<{ type: string; epoch: number }> = [];
    const unsubPublic = traceability.subscribeTraceStream("127.0.0.1", (ev) => {
      streamEvents.push(ev);
    });

    let tempHhId = 0;
    let tempPlotCode = "";
    const origVillage1 = (
      await db.query<{ household_count: number; plot_count: number; area_ha: string }>(
        "SELECT household_count, plot_count, area_ha::text FROM villages WHERE id = 1",
      )
    ).rows[0];

    try {
      const baseRes = await request(app).get("/api/public/overview");
      expect(baseRes.status).toBe(200);
      const h0 = Number(baseRes.body.households);
      const q0 = Number(baseRes.body.qualifiedHouseholds);
      const p0 = Number(baseRes.body.plots);
      const a0 = Number(baseRes.body.areaHa);

      // 1. Thêm hộ mới (2 thửa, 2.4 ha, trạng thái pending) -> /api/public/overview và SSE cập nhật ngay lập tức
      const uniq7 = Date.now().toString().slice(-7);
      streamEvents.length = 0;
      const createHhRes = await admin.post("/api/households").send({
        code: `KB-VT-001-LP${uniq7.slice(-4)}`,
        name: "Hộ Kiểm Thử LandingPage",
        cccd: `26099${uniq7}`,
        phone: `097${uniq7}`,
        villageId: 1,
        plotCount: 2,
        areaHa: 2.4,
        status: "pending",
      });
      expect(createHhRes.status).toBe(201);
      tempHhId = Number(createHhRes.body.id);

      await new Promise((r) => setTimeout(r, 130));
      expect(streamEvents.some((e) => e.type === "trace-updated")).toBe(true);

      const afterCreateHh = await request(app).get("/api/public/overview");
      expect(afterCreateHh.status).toBe(200);
      expect(afterCreateHh.body.households).toBe(h0 + 1);
      expect(afterCreateHh.body.qualifiedHouseholds).toBe(q0);
      expect(afterCreateHh.body.plots).toBe(p0 + 2);
      expect(afterCreateHh.body.areaHa).toBeCloseTo(a0 + 2.4, 2);

      // 2. Sửa diện tích hộ (2.4 -> 3.75 ha) và chuyển đạt chuẩn -> phản ánh chính xác ngay, không bị bộ đệm giữ số cũ
      streamEvents.length = 0;
      const updateHhRes = await admin.patch(`/api/households/${tempHhId}`).send({
        areaHa: 3.75,
        plotCount: 3,
        status: "qualified",
      });
      expect(updateHhRes.status).toBe(200);

      await new Promise((r) => setTimeout(r, 130));
      expect(streamEvents.some((e) => e.type === "trace-updated")).toBe(true);

      const afterUpdateHh = await request(app).get("/api/public/overview");
      expect(afterUpdateHh.body.households).toBe(h0 + 1);
      expect(afterUpdateHh.body.qualifiedHouseholds).toBe(q0 + 1);
      expect(afterUpdateHh.body.plots).toBe(p0 + 3);
      expect(afterUpdateHh.body.areaHa).toBeCloseTo(a0 + 3.75, 2);

      // 3. Vẽ thêm thửa bản đồ và cập nhật ranh giới mở rộng diện tích (updateArea: true) -> diện tích toàn vùng tăng khớp từng ha
      tempPlotCode = `LP-PLOT-${Date.now().toString().slice(-6)}`;
      streamEvents.length = 0;
      const createPlotRes = await admin.post("/api/plots").send({
        code: tempPlotCode,
        householdId: tempHhId,
        village: "Thôn 1",
        zone: "KB-VT-001",
        variety: "Ri6",
        geometry: {
          type: "Polygon",
          coordinates: [
            [
              [108.221, 12.891],
              [108.222, 12.891],
              [108.222, 12.892],
              [108.221, 12.892],
              [108.221, 12.891],
            ],
          ],
        },
      });
      expect(createPlotRes.status).toBe(201);
      const createdPlotArea = Number(createPlotRes.body.feature.properties.areaHa);

      await new Promise((r) => setTimeout(r, 130));
      expect(streamEvents.some((e) => e.type === "trace-updated")).toBe(true);

      const afterPlotCreate = await request(app).get("/api/public/overview");
      const areaAfterPlotCreate = Number(afterPlotCreate.body.areaHa);
      expect(areaAfterPlotCreate).toBeGreaterThan(a0);

      streamEvents.length = 0;
      const expandPlotRes = await admin
        .patch(`/api/plots/${encodeURIComponent(tempPlotCode)}/geometry`)
        .send({
          updateArea: true,
          geometry: {
            type: "Polygon",
            coordinates: [
              [
                [108.221, 12.891],
                [108.223, 12.891],
                [108.223, 12.893],
                [108.221, 12.893],
                [108.221, 12.891],
              ],
            ],
          },
        });
      expect(expandPlotRes.status).toBe(200);
      const expandedPlotArea = Number(expandPlotRes.body.feature.properties.areaHa);
      expect(expandedPlotArea).toBeGreaterThan(createdPlotArea);

      await new Promise((r) => setTimeout(r, 130));
      expect(streamEvents.some((e) => e.type === "trace-updated")).toBe(true);

      const afterPlotExpand = await request(app).get("/api/public/overview");
      expect(Number(afterPlotExpand.body.areaHa)).toBeCloseTo(
        areaAfterPlotCreate + (expandedPlotArea - createdPlotArea),
        1,
      );
    } finally {
      unsubPublic();
      if (tempPlotCode) {
        await db.query("DELETE FROM plot_signboard_tokens WHERE plot_code = $1", [tempPlotCode]);
        const hasPlotsTbl = await db.query<{ t: string | null }>("SELECT to_regclass('public.plots')::text AS t");
        if (hasPlotsTbl.rows[0]?.t) {
          await db.query("DELETE FROM plots WHERE code = $1", [tempPlotCode]);
        }
      }
      if (tempHhId) {
        await db.query("DELETE FROM notifications WHERE user_id IN (SELECT id FROM users WHERE household_id = $1)", [
          tempHhId,
        ]);
        await db.query("DELETE FROM households WHERE id = $1", [tempHhId]);
      }
      if (origVillage1) {
        await db.query(
          "UPDATE villages SET household_count = $1, plot_count = $2, area_ha = $3::numeric WHERE id = 1",
          [origVillage1.household_count, origVillage1.plot_count, origVillage1.area_ha],
        );
      }
    }
  });

  it("xóa phiên đăng nhập từ xa đẩy ngay sự kiện session-revoked qua SSE tới máy lạ (kể cả sau khi xoay vòng refresh token) và vô hiệu hóa tức thì", async () => {
    const mainUa = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36";
    const strangeUa = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36";
    const addr = app.address() as AddressInfo;

    const extractCookieHeader = (raw: string | string[] | undefined): string =>
      (Array.isArray(raw) ? raw : [String(raw || "")])
        .map((c) => c.split(";")[0])
        .filter(Boolean)
        .join("; ");

    const openSse = (cookieHeader: string, ua: string) => {
      const chunks: string[] = [];
      let ended = false;
      let reqRef: http.ClientRequest | null = null;
      let onChange: (() => void) | null = null;

      const waitFor = (predicate: (text: string, isEnded: boolean) => boolean, timeoutMs = 4000) =>
        new Promise<void>((resolve, reject) => {
          if (predicate(chunks.join(""), ended)) {
            resolve();
            return;
          }
          const timer = setTimeout(() => {
            onChange = null;
            reject(new Error(`Quá thời gian chờ SSE: chunks=${JSON.stringify(chunks.join(""))} ended=${ended}`));
          }, timeoutMs);
          onChange = () => {
            if (predicate(chunks.join(""), ended)) {
              clearTimeout(timer);
              onChange = null;
              resolve();
            }
          };
        });

      reqRef = http.request(
        {
          hostname: "127.0.0.1",
          port: addr.port,
          path: "/api/notifications/stream",
          method: "GET",
          headers: {
            Cookie: cookieHeader,
            "User-Agent": ua,
            Accept: "text/event-stream",
          },
        },
        (res) => {
          res.setEncoding("utf8");
          res.on("data", (c: string) => {
            chunks.push(c);
            onChange?.();
          });
          res.on("end", () => {
            ended = true;
            onChange?.();
          });
          res.on("error", () => {
            ended = true;
            onChange?.();
          });
        },
      );
      reqRef.on("error", () => {
        ended = true;
        onChange?.();
      });
      reqRef.end();

      return {
        chunks,
        isEnded: () => ended,
        waitFor,
        close: () => reqRef?.destroy(),
      };
    };

    const mainLogin = await request(app)
      .post("/api/auth/login")
      .set("User-Agent", mainUa)
      .send({ username: USERS.htx, password: TEST_PASSWORD });
    expect(mainLogin.status).toBe(200);
    const mainCookie = extractCookieHeader(mainLogin.headers["set-cookie"]);

    const mainStream = openSse(mainCookie, mainUa);
    let strangeStream: ReturnType<typeof openSse> | null = null;

    try {
      await mainStream.waitFor((text) => text.includes(": connected"));
      mainStream.chunks.length = 0;

      // Máy lạ đăng nhập -> máy chính nhận ngay tín hiệu sessions-sync
      const strangeLogin = await request(app)
        .post("/api/auth/login")
        .set("User-Agent", strangeUa)
        .send({ username: USERS.htx, password: TEST_PASSWORD });
      expect(strangeLogin.status).toBe(200);
      const strangeInitialCookie = extractCookieHeader(strangeLogin.headers["set-cookie"]);

      await mainStream.waitFor((text) => text.includes('"type":"sessions-sync"'));

      // Máy lạ mở kênh SSE, sau đó xoay vòng refresh token sang sessionId mới khi luồng SSE cũ vẫn đang mở
      strangeStream = openSse(strangeInitialCookie, strangeUa);
      await strangeStream.waitFor((text) => text.includes(": connected"));

      const refreshRes = await request(app)
        .post("/api/auth/refresh")
        .set("Cookie", strangeInitialCookie)
        .set("User-Agent", strangeUa);
      expect(refreshRes.status).toBe(200);
      const strangeRotatedCookie = extractCookieHeader(refreshRes.headers["set-cookie"]);

      const sessionsRes = await request(app)
        .get("/api/auth/sessions")
        .set("Cookie", mainCookie)
        .set("User-Agent", mainUa);
      expect(sessionsRes.status).toBe(200);
      const sessionItems = sessionsRes.body.data as Array<{
        id: number;
        isCurrent: boolean;
        userAgent: string | null;
      }>;
      const targetStrange = sessionItems.find(
        (s) => !s.isCurrent && s.userAgent?.includes("Windows NT 10.0"),
      );
      expect(targetStrange).toBeDefined();

      mainStream.chunks.length = 0;
      strangeStream.chunks.length = 0;

      // Máy chính bấm xóa phiên máy lạ -> máy lạ nhận ngay session-revoked và đóng kết nối SSE tức thì
      const revokeRes = await request(app)
        .delete(`/api/auth/sessions/${targetStrange!.id}`)
        .set("Cookie", mainCookie)
        .set("User-Agent", mainUa);
      expect(revokeRes.status).toBe(200);
      expect(revokeRes.body.revokedCurrent).toBe(false);

      await strangeStream.waitFor(
        (text, isEnded) =>
          text.includes('"type":"session-revoked"') &&
          text.includes('"reason":"remote_logout"') &&
          isEnded,
      );

      // Máy chính vẫn giữ nguyên kết nối SSE và nhận tín hiệu đồng bộ danh sách phiên
      expect(mainStream.isEnded()).toBe(false);
      await mainStream.waitFor((text) => text.includes('"type":"sessions-sync"'));

      // Cookie sau xoay vòng của máy lạ bị từ chối 401 ngay lập tức (không bị trễ bởi bộ nhớ đệm L1)
      const meAfterRevoke = await request(app)
        .get("/api/auth/me")
        .set("Cookie", strangeRotatedCookie)
        .set("User-Agent", strangeUa);
      expect(meAfterRevoke.status).toBe(401);
    } finally {
      strangeStream?.close();
      mainStream.close();
      await request(app)
        .post("/api/auth/logout")
        .set("Cookie", mainCookie)
        .set("User-Agent", mainUa);
    }
  });

  it("GET /api/notifications trả đúng tổng số Chưa đọc và Đã đọc thực tế trong CSDL (không bị kẹt trần 50)", async () => {
    const htxSession = await loggedIn(USERS.htx);
    const insertedIds: number[] = [];

    try {
      const beforeRes = await htxSession.agent.get("/api/notifications");
      expect(beforeRes.status).toBe(200);
      const baseUnread = Number(beforeRes.body.unread ?? 0);
      const baseRead = Number(beforeRes.body.read ?? 0);

      // Chèn 55 thông báo đã đọc và 2 thông báo chưa đọc để vượt ngưỡng hiển thị 50 dòng cũ
      const bulkRes = await db.query<{ id: number }>(
        `INSERT INTO notifications (user_id, kind, title, body, read_at)
         SELECT $1, 'system', 'Kiểm thử đếm Đã đọc #' || g, 'Bản ghi kiểm thử',
                CASE WHEN g <= 55 THEN now() ELSE NULL END
           FROM generate_series(1, 57) AS g
         RETURNING id`,
        [htxSession.user.id],
      );
      insertedIds.push(...bulkRes.rows.map((r) => Number(r.id)));

      const afterInsertRes = await htxSession.agent.get("/api/notifications");
      expect(afterInsertRes.status).toBe(200);
      expect(afterInsertRes.body.unread).toBe(baseUnread + 2);
      expect(afterInsertRes.body.read).toBe(baseRead + 55);
      expect(afterInsertRes.body.read).toBeGreaterThan(50);

      const unreadNewId = insertedIds[insertedIds.length - 1]!;
      const markOneRes = await htxSession.agent.post(`/api/notifications/${unreadNewId}/read`).send({});
      expect(markOneRes.status).toBe(200);

      const afterMarkRes = await htxSession.agent.get("/api/notifications");
      expect(afterMarkRes.status).toBe(200);
      expect(afterMarkRes.body.unread).toBe(baseUnread + 1);
      expect(afterMarkRes.body.read).toBe(baseRead + 56);
    } finally {
      if (insertedIds.length > 0) {
        await db.query("DELETE FROM notifications WHERE id = ANY($1::bigint[])", [insertedIds]);
      }
    }
  });

  it("Biểu đồ kép Dashboard cập nhật tức thì qua SSE data-sync khi 1 nông hộ khai báo nhiều lần trong ngày và khi xóa bản ghi", async () => {
    const adminSession = await loggedIn(USERS.admin);
    const createdJournalIds: number[] = [];
    const adminEvents: RealtimeStreamEvent[] = [];
    const unsubAdmin = notifications.subscribeUserStream(adminSession.user.id, "admin", (ev) => {
      adminEvents.push(ev);
    });

    try {
      const hhRow = await db.query<{ id: number; plot_code: string; today_vn: string }>(
        `SELECT h.id::int AS id,
                COALESCE(
                  (SELECT je.plot_code FROM journal_entries je WHERE je.household_id = h.id AND je.plot_code IS NOT NULL LIMIT 1),
                  'T-01'
                ) AS plot_code,
                to_char((now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date, 'YYYY-MM-DD') AS today_vn
           FROM households h
          ORDER BY h.id ASC
          LIMIT 1`,
      );
      expect(hhRow.rows.length).toBe(1);
      const targetHouseholdId = hhRow.rows[0]!.id;
      const targetPlotCode = hhRow.rows[0]!.plot_code;
      const todayIso = hhRow.rows[0]!.today_vn;

      const baseRes = await adminSession.agent.get("/api/dashboard/summary");
      expect(baseRes.status).toBe(200);
      const baseDaily = (baseRes.body.dailyActivity as Array<{
        date: string;
        count: number;
        householdCount: number;
      }>).find((d) => d.date === todayIso);
      expect(baseDaily).toBeDefined();
      const baseTodayDecl = Number(baseDaily!.count);
      const baseTodayHh = Number(baseDaily!.householdCount);
      const baseHourlySum = (baseRes.body.hourlyActivity as Array<{ count: number; isFuture?: boolean }>)
        .filter((s) => !s.isFuture)
        .reduce((sum, s) => sum + Number(s.count || 0), 0);
      expect(baseHourlySum).toBe(baseTodayDecl);

      const alreadyActiveTodayRes = await db.query<{ cnt: number }>(
        `SELECT COUNT(*)::int AS cnt
           FROM (
             SELECT 1 FROM journal_entries WHERE household_id = $1 AND entry_on = $2::date
             UNION ALL
             SELECT 1 FROM spray_records WHERE household_id = $1 AND sprayed_on = $2::date
             UNION ALL
             SELECT 1 FROM care_milestone_declarations
              WHERE household_id = $1 AND performed_on = $2::date
                AND journal_entry_id IS NULL AND spray_record_id IS NULL
           ) t`,
        [targetHouseholdId, todayIso],
      );
      const expectedHhDelta = (alreadyActiveTodayRes.rows[0]?.cnt ?? 0) === 0 ? 1 : 0;

      adminEvents.length = 0;

      // Lần khai báo thứ 1 trong ngày của hộ này
      const j1Res = await adminSession.agent.post("/api/journal").send({
        householdId: targetHouseholdId,
        plotCode: targetPlotCode,
        entryOn: todayIso,
        activity: "Tưới nước",
        detail: "Kiểm thử realtime biểu đồ lần 1",
      });
      expect(j1Res.status).toBe(201);
      createdJournalIds.push(Number(j1Res.body.id));

      // Chờ nhịp gom xung 40ms của NotificationsService đẩy data-sync: ["dashboard"]
      await new Promise((r) => setTimeout(r, 90));
      expect(
        adminEvents.some(
          (ev) => ev.type === "data-sync" && ev.tags.includes("dashboard"),
        ),
      ).toBe(true);

      // Lần khai báo thứ 2 trong cùng một ngày của chính hộ đó: số lượt tăng +2, số hộ chỉ tăng tối đa +1
      adminEvents.length = 0;
      const j2Res = await adminSession.agent.post("/api/journal").send({
        householdId: targetHouseholdId,
        plotCode: targetPlotCode,
        entryOn: todayIso,
        activity: "Bón phân",
        detail: "Kiểm thử realtime biểu đồ lần 2",
      });
      expect(j2Res.status).toBe(201);
      createdJournalIds.push(Number(j2Res.body.id));

      await new Promise((r) => setTimeout(r, 90));
      expect(
        adminEvents.some(
          (ev) => ev.type === "data-sync" && ev.tags.includes("dashboard"),
        ),
      ).toBe(true);

      // Truy vấn lại Dashboard ngay lập tức (không bị kẹt bộ nhớ đệm L1 15s)
      const afterTwoRes = await adminSession.agent.get("/api/dashboard/summary");
      expect(afterTwoRes.status).toBe(200);
      const afterTwoDaily = (afterTwoRes.body.dailyActivity as Array<{
        date: string;
        count: number;
        householdCount: number;
      }>).find((d) => d.date === todayIso);
      expect(afterTwoDaily).toBeDefined();
      expect(Number(afterTwoDaily!.count)).toBe(baseTodayDecl + 2);
      expect(Number(afterTwoDaily!.householdCount)).toBe(baseTodayHh + expectedHhDelta);
      expect(Number(afterTwoRes.body.activeHouseholdsByRange?.["1D"])).toBe(baseTodayHh + expectedHhDelta);

      const afterTwoHourlySum = (afterTwoRes.body.hourlyActivity as Array<{ count: number; isFuture?: boolean }>)
        .filter((s) => !s.isFuture)
        .reduce((sum, s) => sum + Number(s.count || 0), 0);
      expect(afterTwoHourlySum).toBe(baseTodayDecl + 2);

      // Xóa cả 2 bản ghi trong CSDL -> DatabaseService tự xóa đệm L1 + đẩy SSE data-sync và số liệu Dashboard giảm về trạng thái gốc tức thì
      adminEvents.length = 0;
      await db.query("DELETE FROM journal_entries WHERE id = ANY($1::bigint[])", [createdJournalIds]);
      createdJournalIds.length = 0;

      await new Promise((r) => setTimeout(r, 90));
      expect(
        adminEvents.some(
          (ev) => ev.type === "data-sync" && ev.tags.includes("dashboard"),
        ),
      ).toBe(true);

      const restoredRes = await adminSession.agent.get("/api/dashboard/summary");
      expect(restoredRes.status).toBe(200);
      const restoredDaily = (restoredRes.body.dailyActivity as Array<{
        date: string;
        count: number;
        householdCount: number;
      }>).find((d) => d.date === todayIso);
      expect(Number(restoredDaily?.count)).toBe(baseTodayDecl);
      expect(Number(restoredDaily?.householdCount)).toBe(baseTodayHh);
    } finally {
      unsubAdmin();
      if (createdJournalIds.length > 0) {
        await db.query("DELETE FROM journal_entries WHERE id = ANY($1::bigint[])", [createdJournalIds]);
      }
    }
  });
});
