import type { INestApplication } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { Test } from "@nestjs/testing";
import bcrypt from "bcryptjs";
import type { Server } from "node:http";
import request from "supertest";
import { AppModule } from "../src/app.module";
import { configureApp } from "../src/app.setup";
import type { Role } from "../src/auth/permissions";
import { todayVn } from "../src/common/sql/rows";
import { DatabaseService } from "../src/database/database.service";
import { TEST_PASSWORD } from "./constants";

const TINY_JPEG = Buffer.from(
  "ffd8ffdb004300" +
    "08".repeat(64) +
    "ffc0000b080001000101011100ffc40014000100000000000000000000000000000000ffc40014100100000000000000000000000000000000ffda0008010100003f003fffd9",
  "hex",
);

type Agent = ReturnType<typeof request.agent>;

let nest: INestApplication;
let app: Server;
let db: DatabaseService;

const createdUsernames: string[] = [];
const createdEnterpriseIds: number[] = [];
const createdContractIds: number[] = [];
const createdLotIds: number[] = [];
const createdHouseholdIds: number[] = [];
const createdPesticideIds: number[] = [];
const createdFertilizerIds: number[] = [];
const createdVarietyIds: number[] = [];
const createdVillageIds: number[] = [];
const createdNewsIds: number[] = [];
const createdAlertIds: number[] = [];
const createdTraceReqIds: number[] = [];
const createdDeletionReqIds: number[] = [];
const createdScheduleIds: number[] = [];
const createdMinuteIds: number[] = [];
const createdViolationIds: number[] = [];
const createdLabIds: number[] = [];
const createdApprovalIds: number[] = [];
const createdStampAllocIds: number[] = [];
const createdTrainingIds: number[] = [];

const ROLE_AGENTS = {} as Record<Role, Agent>;
let village1Id = 1;
let linkedLotId = 0;
let linkedLotItemQrToken = "";

async function loggedIn(username: string, password = TEST_PASSWORD): Promise<Agent> {
  const agent = request.agent(app);
  const res = await agent.post("/api/auth/login").send({ username, password });
  expect(res.status).toBe(200);
  return agent;
}

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const instance = moduleRef.createNestApplication<NestExpressApplication>({ bodyParser: false });
  configureApp(instance);
  await instance.init();
  nest = instance;
  app = instance.getHttpServer() as Server;
  app.setMaxListeners(25);
  db = instance.get(DatabaseService);

  const vRes = await db.query<{ id: number }>("SELECT id FROM villages WHERE name = 'Thôn 1' LIMIT 1");
  village1Id = Number(vRes.rows[0]?.id ?? 1);

  const pwHash = await bcrypt.hash(TEST_PASSWORD, 12);

  // Tạo doanh nghiệp mẫu để gắn với vai trò enterprise
  const entInsert = await db.query<{ id: number }>(
    `INSERT INTO enterprises (code, name, tax_code, representative, phone, address, packhouse_code, status)
     VALUES ('DN-MATRIX-01', 'Công ty Kiểm thử Ma trận 9 Vai trò', '6008889991', 'Lê Đại Diện', '0987001122', 'Krông Búk, Đắk Lắk', 'VN-DLPH-8899', 'active')
     RETURNING id`,
  );
  const entId = Number(entInsert.rows[0].id);
  createdEnterpriseIds.push(entId);

  // Khởi tạo đủ 9 tài khoản tương ứng 9 vai trò của hệ thống
  const accountsToCreate: Array<{
    role: Role;
    username: string;
    fullName: string;
    villageId?: number | null;
    householdId?: number | null;
    enterpriseId?: number | null;
    coopCode?: string | null;
    assignedCommune?: string | null;
    assignedRegion?: string | null;
  }> = [
    { role: "admin", username: "mtx_admin", fullName: "Quản trị Ma trận", coopCode: "HTX-CUNE" },
    { role: "htx_head", username: "mtx_head", fullName: "Trưởng HTX Ma trận", coopCode: "HTX-CUNE" },
    { role: "htx_deputy", username: "mtx_deputy", fullName: "Phó HTX Ma trận", coopCode: "HTX-CUNE" },
    { role: "support_specialist", username: "mtx_support", fullName: "Chuyên viên Ma trận", coopCode: "HTX-CUNE" },
    { role: "htx_officer", username: "mtx_officer", fullName: "Cán bộ HTX Ma trận", coopCode: "HTX-CUNE" },
    { role: "inspector", username: "mtx_inspector", fullName: "Kiểm tra viên Ma trận", assignedRegion: "Tỉnh Đắk Lắk" },
    {
      role: "village_officer",
      username: "mtx_village",
      fullName: "Cán bộ Thôn 1 Ma trận",
      villageId: village1Id,
      assignedCommune: "Xã Krông Búk",
    },
    {
      role: "enterprise",
      username: "mtx_enterprise",
      fullName: "Đối tác Ma trận",
      enterpriseId: entId,
    },
  ];

  for (const acc of accountsToCreate) {
    createdUsernames.push(acc.username);
    await db.query(
      `INSERT INTO users (full_name, username, password_hash, role, status, village_id, household_id, enterprise_id, coop_code, assigned_commune, assigned_region)
       VALUES ($1, $2, $3, $4, 'active', $5, $6, $7, $8, $9, $10)`,
      [
        acc.fullName,
        acc.username,
        pwHash,
        acc.role,
        acc.villageId ?? null,
        acc.householdId ?? null,
        acc.enterpriseId ?? null,
        acc.coopCode ?? "HTX-CUNE",
        acc.assignedCommune ?? null,
        acc.assignedRegion ?? null,
      ],
    );
    ROLE_AGENTS[acc.role] = await loggedIn(acc.username);
  }

  // Tài khoản nông hộ mẫu đã có đủ hộ + thửa (Nguyễn Văn An - 0905123456)
  ROLE_AGENTS.farmer = await loggedIn("0905123456");

  // Tạo hộ nguồn riêng trong Thôn 1 để không phụ thuộc trạng thái cách ly/hạn ngạch do các bộ test trước để lại trên hộ #1
  const srcHhRes = await ROLE_AGENTS.htx_officer.post("/api/households").send({
    code: `MTX-SRC-${Date.now()}`,
    name: "Hộ Nguồn Lô Ma Trận",
    cccd: "260811223344",
    phone: "0974112233",
    villageId: village1Id,
    plotCount: 1,
    areaHa: 1.5,
    status: "qualified",
  });
  expect(srcHhRes.status).toBe(201);
  const srcHhId = Number(srcHhRes.body.id);
  createdHouseholdIds.push(srcHhId);

  // Tạo 1 hợp đồng + 1 lô hàng gắn với doanh nghiệp mẫu và đóng góp của hộ nguồn riêng để kiểm thử đầy đủ tab Lô hàng & QR 3 tầng
  const conRes = await ROLE_AGENTS.htx_officer.post("/api/contracts").send({
    code: "HD-MATRIX-2026",
    enterpriseId: entId,
    title: "Hợp đồng bao tiêu Ma trận",
    signedOn: "2026-01-15",
    validUntil: "2026-12-31",
    targetTons: 100,
    priceGuarantee: "85.000 đ/kg",
    market: "Trung Quốc",
    status: "active",
  });
  expect(conRes.status).toBe(201);
  createdContractIds.push(Number(conRes.body.id));

  const lotRes = await ROLE_AGENTS.htx_officer.post("/api/harvest").send({
    code: "LH-MATRIX-2026",
    variety: "Ri6",
    harvestedOn: "2026-05-20",
    weightTons: 1.5,
    buyer: "Công ty Kiểm thử Ma trận 9 Vai trò",
    market: "Trung Quốc",
    enterpriseId: entId,
    contractId: Number(conRes.body.id),
    packhouseCode: "VN-DLPH-8899",
    status: "exported",
  });
  expect(lotRes.status).toBe(201);
  linkedLotId = Number(lotRes.body.id);
  createdLotIds.push(linkedLotId);

  const contribRes = await ROLE_AGENTS.htx_officer
    .post(`/api/harvest/${linkedLotId}/contributions`)
    .send({ householdId: srcHhId, weightKg: 500 });
  expect(contribRes.status).toBe(201);

  const genItemsRes = await ROLE_AGENTS.htx_officer
    .post(`/api/harvest/${linkedLotId}/generate-items`)
    .send({ count: 2, itemType: "box", grade: "A", weightKg: 18 });
  expect(genItemsRes.status).toBe(201);

  const itemsRes = await ROLE_AGENTS.htx_officer.get(`/api/harvest/${linkedLotId}/items`);
  expect(itemsRes.status).toBe(200);
  linkedLotItemQrToken = String(itemsRes.body.data[0]?.qrToken || "");
  expect(linkedLotItemQrToken.length).toBeGreaterThan(8);
});

afterAll(async () => {
  try {
    if (createdDeletionReqIds.length > 0) {
      await db.query("DELETE FROM member_deletion_requests WHERE id = ANY($1::bigint[])", [createdDeletionReqIds]);
    }
    if (createdTraceReqIds.length > 0) {
      await db.query("DELETE FROM trace_access_requests WHERE id = ANY($1::bigint[])", [createdTraceReqIds]);
    }
    if (createdAlertIds.length > 0) {
      await db.query("DELETE FROM system_alerts WHERE id = ANY($1::bigint[])", [createdAlertIds]);
    }
    if (createdNewsIds.length > 0) {
      await db.query("DELETE FROM news_articles WHERE id = ANY($1::bigint[])", [createdNewsIds]);
    }
    if (createdApprovalIds.length > 0) {
      await db.query("DELETE FROM approvals WHERE id = ANY($1::bigint[])", [createdApprovalIds]);
    }
    if (createdStampAllocIds.length > 0) {
      await db.query("DELETE FROM farmer_stamp_allocations WHERE id = ANY($1::bigint[])", [createdStampAllocIds]);
    }
    if (createdTrainingIds.length > 0) {
      await db.query("DELETE FROM training_courses WHERE id = ANY($1::bigint[])", [createdTrainingIds]);
    }
    if (createdLabIds.length > 0) {
      await db.query("DELETE FROM lab_tests WHERE id = ANY($1::bigint[])", [createdLabIds]);
    }
    if (createdViolationIds.length > 0) {
      await db.query("DELETE FROM violations WHERE id = ANY($1::bigint[])", [createdViolationIds]);
    }
    if (createdMinuteIds.length > 0) {
      await db.query("DELETE FROM inspection_minutes WHERE id = ANY($1::bigint[])", [createdMinuteIds]);
    }
    if (createdScheduleIds.length > 0) {
      await db.query("DELETE FROM inspection_schedule WHERE id = ANY($1::bigint[])", [createdScheduleIds]);
    }
    if (createdLotIds.length > 0) {
      await db.query("DELETE FROM harvest_lots WHERE id = ANY($1::bigint[])", [createdLotIds]);
    }
    if (createdContractIds.length > 0) {
      await db.query("DELETE FROM contracts WHERE id = ANY($1::bigint[])", [createdContractIds]);
    }
    if (createdUsernames.length > 0) {
      await db.query("DELETE FROM users WHERE username = ANY($1::text[])", [createdUsernames]);
    }
    if (createdEnterpriseIds.length > 0) {
      await db.query("DELETE FROM enterprises WHERE id = ANY($1::bigint[])", [createdEnterpriseIds]);
    }
    if (createdHouseholdIds.length > 0) {
      await db.query("DELETE FROM households WHERE id = ANY($1::bigint[])", [createdHouseholdIds]);
    }
    if (createdPesticideIds.length > 0) {
      await db.query("DELETE FROM pesticides WHERE id = ANY($1::bigint[])", [createdPesticideIds]);
    }
    if (createdFertilizerIds.length > 0) {
      await db.query("DELETE FROM fertilizers WHERE id = ANY($1::bigint[])", [createdFertilizerIds]);
    }
    if (createdVarietyIds.length > 0) {
      await db.query("DELETE FROM durian_varieties WHERE id = ANY($1::bigint[])", [createdVarietyIds]);
    }
    if (createdVillageIds.length > 0) {
      await db.query("DELETE FROM villages WHERE id = ANY($1::bigint[])", [createdVillageIds]);
    }
  } finally {
    await nest.close();
  }
});

describe("Ma trận kiểm thử toàn diện 9 vai trò trên tất cả các tab và chức năng", () => {
  const ALL_ROLES: Role[] = [
    "admin",
    "htx_head",
    "htx_deputy",
    "support_specialist",
    "htx_officer",
    "inspector",
    "village_officer",
    "enterprise",
    "farmer",
  ];

  it("1. Phiên tài khoản, danh sách thiết bị, thông báo và truy xuất QR 3 tầng hoạt động chuẩn cho cả 9 vai trò", async () => {
    for (const role of ALL_ROLES) {
      const agent = ROLE_AGENTS[role];
      const [meRes, sessRes, notifRes, traceRes] = await Promise.all([
        agent.get("/api/auth/me"),
        agent.get("/api/auth/sessions"),
        agent.get("/api/notifications"),
        agent.get(`/api/trace/${linkedLotItemQrToken}`),
      ]);
      expect(meRes.status).toBe(200);
      expect(meRes.body.user.role).toBe(role);
      expect(sessRes.status).toBe(200);
      expect(Array.isArray(sessRes.body.data)).toBe(true);
      expect(notifRes.status).toBe(200);
      expect(traceRes.status).toBe(200);

      if (role === "farmer") {
        expect(traceRes.body.accessControl.viewerTier).toBe("public");
      } else if (role === "enterprise" || role === "htx_officer") {
        expect(traceRes.body.accessControl.viewerTier).toBe("enterprise");
      } else {
        expect(traceRes.body.accessControl.viewerTier).toBe("authority");
      }
    }
  });

  it("2. Tab Tổng quan, Nông hộ, Vùng trồng, Nhật ký, Báo cáo khớp tuyệt đối quyền đọc theo từng vai trò", async () => {
    const dashboardAllowed = new Set<Role>([
      "admin",
      "htx_head",
      "htx_deputy",
      "support_specialist",
      "htx_officer",
      "inspector",
      "village_officer",
      "enterprise",
    ]);
    const staffAllowed = new Set<Role>([
      "admin",
      "htx_head",
      "htx_deputy",
      "support_specialist",
      "htx_officer",
      "inspector",
      "village_officer",
    ]);
    const oversightAllowed = new Set<Role>([
      "admin",
      "htx_head",
      "htx_deputy",
      "support_specialist",
      "htx_officer",
      "inspector",
    ]);

    for (const role of ALL_ROLES) {
      const agent = ROLE_AGENTS[role];
      const [dash, hh, plots, journal, spray, violations, reportLogbook, reportHarvest] = await Promise.all([
        agent.get("/api/dashboard/summary"),
        agent.get("/api/households"),
        agent.get("/api/plots"),
        agent.get("/api/journal"),
        agent.get("/api/spray"),
        agent.get("/api/violations"),
        agent.get("/api/reports/household-logbook?format=json&preview=1"),
        agent.get("/api/reports/harvest?format=json&preview=1"),
      ]);

      expect(dash.status).toBe(dashboardAllowed.has(role) ? 200 : 403);
      expect(hh.status).toBe(staffAllowed.has(role) ? 200 : 403);
      expect(plots.status).toBe(staffAllowed.has(role) ? 200 : 403);
      expect(journal.status).toBe(staffAllowed.has(role) ? 200 : 403);
      expect(spray.status).toBe(staffAllowed.has(role) ? 200 : 403);
      expect(violations.status).toBe(oversightAllowed.has(role) ? 200 : 403);
      expect(reportLogbook.status).toBe(oversightAllowed.has(role) ? 200 : 403);
      expect(reportHarvest.status).toBe(oversightAllowed.has(role) ? 200 : 403);
    }

    // Kiểm tra phạm vi thôn của Cán bộ Thôn 1 trên tab Nông hộ
    const voHh = await ROLE_AGENTS.village_officer.get("/api/households");
    expect(voHh.status).toBe(200);
    for (const row of voHh.body.data as Array<{ villageId: number }>) {
      expect(Number(row.villageId)).toBe(village1Id);
    }
  });

  it("3. Tab Kiểm nghiệm (Phiếu kiểm nghiệm, Lịch kiểm tra, Biên bản) hoạt động đúng cho từng nhóm vai trò", async () => {
    const testingReaders = new Set<Role>([
      "admin",
      "htx_head",
      "htx_deputy",
      "support_specialist",
      "htx_officer",
      "inspector",
      "enterprise",
    ]);
    const scheduleMinutesReaders = new Set<Role>([
      "admin",
      "htx_head",
      "htx_deputy",
      "support_specialist",
      "htx_officer",
      "inspector",
      "village_officer",
    ]);

    for (const role of ALL_ROLES) {
      const agent = ROLE_AGENTS[role];
      const [testsRes, schedRes, minRes] = await Promise.all([
        agent.get("/api/testing"),
        agent.get("/api/schedule"),
        agent.get("/api/minutes"),
      ]);
      expect(testsRes.status).toBe(testingReaders.has(role) ? 200 : 403);
      expect(schedRes.status).toBe(scheduleMinutesReaders.has(role) ? 200 : 403);
      expect(minRes.status).toBe(scheduleMinutesReaders.has(role) ? 200 : 403);
    }

    // Kiểm tra viên tạo mới lịch kiểm tra, biên bản và phiếu kiểm nghiệm
    const schedCreate = await ROLE_AGENTS.inspector.post("/api/schedule").send({
      scheduledOn: todayVn(),
      title: "Kiểm tra định kỳ Ma trận",
      officer: "Kiểm tra viên Ma trận",
      plotCount: 4,
      kind: "periodic",
    });
    expect(schedCreate.status).toBe(201);
    createdScheduleIds.push(Number(schedCreate.body.id));

    const minCreate = await ROLE_AGENTS.inspector.post("/api/minutes").send({
      code: `BB-MTX-${Date.now()}`,
      heldOn: todayVn(),
      location: "Thôn 1, Xã Krông Búk",
      officer: "Kiểm tra viên Ma trận",
      result: "pass",
    });
    expect(minCreate.status).toBe(201);
    createdMinuteIds.push(Number(minCreate.body.id));

    const labCreate = await ROLE_AGENTS.inspector.post("/api/testing").send({
      code: `MK-MTX-${Date.now()}`,
      householdId: 1,
      plotCode: "TH1-001",
      sampledOn: todayVn(),
      cdMgKg: 0.012,
      yellowOPositive: false,
      residueMgKg: 0.01,
      result: "pass",
      lab: "Quatest 3",
      recordStatus: "draft",
    });
    expect(labCreate.status).toBe(201);
    createdLabIds.push(Number(labCreate.body.id));

    // Cán bộ HTX không được tự tạo biên bản hoặc phiếu kiểm nghiệm (thuộc quyền Kiểm tra viên / Ban điều hành)
    expect(
      (
        await ROLE_AGENTS.htx_officer.post("/api/minutes").send({
          code: `BB-DENY-${Date.now()}`,
          heldOn: todayVn(),
          location: "Thôn 1",
          officer: "Cán bộ HTX",
          result: "pass",
        })
      ).status,
    ).toBe(403);
  });

  it("4. Tab Lô hàng (Lô thu hoạch, In dải tem, Lịch thu hoạch, Cấp tem, Hợp đồng, Đối tác & Mã vùng) hoạt động chuẩn", async () => {
    const supplyChainReaders = new Set<Role>([
      "admin",
      "htx_head",
      "htx_deputy",
      "support_specialist",
      "htx_officer",
      "inspector",
      "enterprise",
    ]);
    const planReaders = new Set<Role>([
      "admin",
      "htx_head",
      "htx_deputy",
      "support_specialist",
      "htx_officer",
      "inspector",
      "village_officer",
    ]);
    const stampReaders = new Set<Role>([
      "admin",
      "htx_head",
      "htx_deputy",
      "support_specialist",
      "htx_officer",
      "inspector",
    ]);

    for (const role of ALL_ROLES) {
      const agent = ROLE_AGENTS[role];
      const [lots, items, plans, quotas, stamps, contracts, enterprises, zones] = await Promise.all([
        agent.get("/api/harvest"),
        agent.get(`/api/harvest/${linkedLotId}/items`),
        agent.get("/api/harvest-plan"),
        agent.get("/api/harvest/plot-quotas?seasonYear=2026"),
        agent.get("/api/stamp-allocations"),
        agent.get("/api/contracts"),
        agent.get("/api/enterprises"),
        agent.get("/api/growing-zones"),
      ]);

      expect(lots.status).toBe(supplyChainReaders.has(role) ? 200 : 403);
      expect(items.status).toBe(supplyChainReaders.has(role) ? 200 : 403);
      expect(plans.status).toBe(planReaders.has(role) ? 200 : 403);
      expect(quotas.status).toBe(planReaders.has(role) ? 200 : 403);
      expect(stamps.status).toBe(stampReaders.has(role) ? 200 : 403);
      expect(contracts.status).toBe(supplyChainReaders.has(role) ? 200 : 403);
      expect(enterprises.status).toBe(supplyChainReaders.has(role) ? 200 : 403);
      expect(zones.status).toBe(supplyChainReaders.has(role) ? 200 : 403);
    }

    // Đối tác thu mua xem được đúng lô hàng & hợp đồng của chính mình nhưng không sửa/tạo lô được
    const entLots = await ROLE_AGENTS.enterprise.get("/api/harvest");
    expect((entLots.body.data as Array<{ id: number }>).map((l) => l.id)).toContain(linkedLotId);
    expect(
      (await ROLE_AGENTS.enterprise.post(`/api/harvest/${linkedLotId}/generate-items`).send({ count: 6, itemType: "box" }))
        .status,
    ).toBe(403);
  });

  it("5. Tab Truyền thông, Hồ sơ và Danh mục khớp chính xác quyền đọc - thêm - sửa - xóa của cả 9 vai trò", async () => {
    const htxRoles = new Set<Role>(["admin", "htx_head", "htx_deputy", "support_specialist", "htx_officer"]);
    const managementRoles = new Set<Role>(["admin", "htx_head", "htx_deputy", "support_specialist"]);
    const approvalReaders = new Set<Role>([
      "admin",
      "htx_head",
      "htx_deputy",
      "support_specialist",
      "htx_officer",
      "inspector",
    ]);

    for (const role of ALL_ROLES) {
      const agent = ROLE_AGENTS[role];
      const [news, notices, approvals, regs, pest, fert, variety, village] = await Promise.all([
        agent.get("/api/news"),
        agent.get("/api/system-alerts"),
        agent.get("/api/approvals"),
        agent.get("/api/registrations"),
        agent.get("/api/pesticides"),
        agent.get("/api/fertilizers"),
        agent.get("/api/varieties"),
        agent.get("/api/villages"),
      ]);

      expect(news.status).toBe(htxRoles.has(role) ? 200 : 403);
      expect(notices.status).toBe(managementRoles.has(role) ? 200 : 403);
      expect(approvals.status).toBe(approvalReaders.has(role) ? 200 : 403);
      expect(regs.status).toBe(htxRoles.has(role) ? 200 : 403);

      // Mọi vai trò đều tra cứu được 4 danh mục chuẩn
      expect(pest.status).toBe(200);
      expect(fert.status).toBe(200);
      expect(variety.status).toBe(200);
      expect(village.status).toBe(200);
    }

    // Kiểm tra quyền ghi Danh mục: Cán bộ HTX & Phó HTX thêm/sửa được nhưng không tự xóa được; Kiểm tra viên/Cán bộ thôn/Đối tác bị chặn thêm
    const pestCreateByOfficer = await ROLE_AGENTS.htx_officer.post("/api/pesticides").send({
      name: `Thuốc Kiểm Thử Ma Trận ${Date.now()}`,
      activeIngredient: "Abamectin",
      concentration: "18 g/l",
      manufacturer: "Map Pacific",
      status: "allowed",
      isolationDays: 7,
      mrlMgKg: 0.02,
    });
    expect(pestCreateByOfficer.status).toBe(201);
    const pestId = Number(pestCreateByOfficer.body.id);
    createdPesticideIds.push(pestId);

    expect(
      (await ROLE_AGENTS.htx_deputy.patch(`/api/pesticides/${pestId}`).send({ isolationDays: 10 })).status,
    ).toBe(200);
    expect((await ROLE_AGENTS.htx_officer.delete(`/api/pesticides/${pestId}`)).status).toBe(403);
    expect((await ROLE_AGENTS.htx_deputy.delete(`/api/pesticides/${pestId}`)).status).toBe(403);
    expect(
      (
        await ROLE_AGENTS.inspector.post("/api/pesticides").send({
          name: "Thuốc Không Hợp Lệ",
          activeIngredient: "Abamectin",
          status: "allowed",
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await ROLE_AGENTS.enterprise.post("/api/pesticides").send({
          name: "Thuốc Đối Tác",
          activeIngredient: "Abamectin",
          status: "allowed",
        })
      ).status,
    ).toBe(403);
    expect((await ROLE_AGENTS.htx_head.delete(`/api/pesticides/${pestId}`)).status).toBe(200);

    // Kiểm tra Bản tin Truyền thông: Phó HTX tạo + xuất bản + gỡ đăng
    const newsRes = await ROLE_AGENTS.htx_deputy.post("/api/news").send({
      title: `Bản tin Kiểm thử Ma trận ${Date.now()}`,
      category: "training",
      excerpt: "Tóm tắt bản tin kiểm thử quy trình canh tác sầu riêng.",
      content: {
        lead: "Tóm tắt mở đầu bản tin kiểm thử quy trình canh tác sầu riêng.",
        sections: [
          {
            heading: "Hướng dẫn chăm sóc giai đoạn nuôi trái",
            paragraphs: ["Đoạn nội dung kiểm thử chi tiết thứ nhất."],
            bulletPoints: ["Ghi nhật ký đầy đủ sau mỗi đợt bón phân."],
          },
        ],
      },
      author: "Ban Điều Hành HTX",
      publishedOn: todayVn(),
      status: "draft",
    });
    expect(newsRes.status).toBe(201);
    const newsId = Number(newsRes.body.id);
    createdNewsIds.push(newsId);
    expect([200, 201]).toContain((await ROLE_AGENTS.htx_deputy.post(`/api/news/${newsId}/publish`)).status);
    expect([200, 201]).toContain((await ROLE_AGENTS.htx_deputy.post(`/api/news/${newsId}/unpublish`)).status);
  });

  it("6. Tab Hệ thống (Tài khoản, Duyệt xem QR, Yêu cầu xóa kiểm soát chéo Trưởng - Phó HTX, Thông báo, Nhật ký) hoạt động trơn tru", async () => {
    const systemReaders = new Set<Role>(["admin", "htx_head", "htx_deputy", "support_specialist"]);

    for (const role of ALL_ROLES) {
      const agent = ROLE_AGENTS[role];
      const [accounts, traceReqs, delReqs, alerts, auditLogs] = await Promise.all([
        agent.get("/api/accounts"),
        agent.get("/api/trace-requests"),
        agent.get("/api/deletion-requests"),
        agent.get("/api/system-alerts"),
        agent.get("/api/audit-log"),
      ]);
      const expected = systemReaders.has(role) ? 200 : 403;
      expect(accounts.status).toBe(expected);
      expect(traceReqs.status).toBe(expected);
      expect(delReqs.status).toBe(expected);
      expect(alerts.status).toBe(expected);
      expect(auditLogs.status).toBe(expected);
    }

    // Phó HTX chỉ xem tài khoản, không được tự tạo/khóa tài khoản và không được khởi tạo yêu cầu xóa
    expect(
      (
        await ROLE_AGENTS.htx_deputy.post("/api/accounts").send({
          fullName: "Tài khoản Phó HTX Tự Tạo",
          username: "mtx_illegal_acc",
          password: TEST_PASSWORD,
          role: "htx_officer",
        })
      ).status,
    ).toBe(403);

    // Trưởng HTX tạo hộ tạm -> gửi yêu cầu xóa -> Phó HTX phê duyệt xóa thành công (kiểm soát chéo 2 chiều)
    const tempHh = await ROLE_AGENTS.htx_head.post("/api/households").send({
      code: `MTX-DEL-${Date.now()}`,
      name: "Hộ Kiểm Thử Xóa Chéo",
      cccd: "260888777665",
      phone: "0974887765",
      villageId: village1Id,
      plotCount: 1,
      areaHa: 0.8,
      status: "pending",
    });
    expect(tempHh.status).toBe(201);
    const tempHhId = Number(tempHh.body.id);
    createdHouseholdIds.push(tempHhId);

    expect(
      (
        await ROLE_AGENTS.htx_deputy.post("/api/deletion-requests").send({
          targetType: "household",
          targetId: tempHhId,
          reason: "Phó HTX không được tự tạo đề nghị xóa",
        })
      ).status,
    ).toBe(403);

    const delReq = await ROLE_AGENTS.htx_head.post("/api/deletion-requests").send({
      targetType: "household",
      targetId: tempHhId,
      reason: "Hộ chuyển đổi cây trồng khác, xin rút khỏi vùng trồng",
    });
    expect(delReq.status).toBe(201);
    const delReqId = Number(delReq.body.request?.id ?? delReq.body.id);
    createdDeletionReqIds.push(delReqId);

    // Trưởng HTX không được tự phê duyệt yêu cầu xóa của chính mình
    expect((await ROLE_AGENTS.htx_head.post(`/api/deletion-requests/${delReqId}/approve`).send({})).status).toBe(403);

    // Phó HTX phê duyệt xóa -> hoàn tất xóa hộ
    const deputyApprove = await ROLE_AGENTS.htx_deputy
      .post(`/api/deletion-requests/${delReqId}/approve`)
      .send({ note: "Đã đối chiếu biên bản họp xã viên, đồng ý xóa" });
    expect([200, 201]).toContain(deputyApprove.status);

    // Phó HTX phát thông báo nông hộ & đóng thông báo
    const alertRes = await ROLE_AGENTS.htx_deputy.post("/api/system-alerts").send({
      severity: "info",
      audience: "farmer",
      title: "Thông báo lịch tập huấn Ma trận",
      message: "Mời bà con tham dự buổi tập huấn kỹ thuật chăm sóc sầu riêng chuẩn xuất khẩu.",
    });
    expect(alertRes.status).toBe(201);
    const alertId = Number(alertRes.body.id);
    createdAlertIds.push(alertId);
    expect([200, 201]).toContain((await ROLE_AGENTS.htx_head.post(`/api/system-alerts/${alertId}/resolve`)).status);

    // Khách ngoài gửi yêu cầu xem QR -> Chuyên viên hỗ trợ / Phó HTX duyệt và thu hồi
    const guestAgent = request.agent(app);
    await guestAgent.get(`/api/public/trace/${linkedLotItemQrToken}`);
    const pubTraceReq = await guestAgent.post("/api/public/trace-access-requests").send({
      scannedCode: linkedLotItemQrToken,
      requesterName: "Đoàn Thanh Tra Ma Trận",
      organization: "Chi cục Trồng trọt và BVTV",
      contactPhone: "0913456789",
      purpose: "Kiểm tra hồ sơ vùng trồng thực địa định kỳ",
      requestedTier: "authority",
    });
    expect(pubTraceReq.status).toBe(201);
    const listTraceReqs = await ROLE_AGENTS.support_specialist.get("/api/trace-requests?status=pending");
    expect(listTraceReqs.status).toBe(200);
    const matchedReq = (listTraceReqs.body.data as Array<{ id: number; requestCode: string }>).find(
      (r) => r.requestCode === pubTraceReq.body.requestCode,
    );
    expect(matchedReq).toBeDefined();
    if (matchedReq) {
      createdTraceReqIds.push(Number(matchedReq.id));
      const approvedTrace = await ROLE_AGENTS.support_specialist
        .post(`/api/trace-requests/${matchedReq.id}/approve`)
        .send({ grantedTier: "authority", scopeMode: "record", durationHours: 1, note: "Đồng ý mở hồ sơ 1 giờ" });
      expect([200, 201]).toContain(approvedTrace.status);
      const revokedTrace = await ROLE_AGENTS.htx_deputy
        .post(`/api/trace-requests/${matchedReq.id}/revoke`)
        .send({ note: "Kết thúc buổi làm việc" });
      expect([200, 201]).toContain(revokedTrace.status);
    }
  });

  it("7. Cổng Nông hộ (6 tab: Trang chủ, Thửa đất, Nhật ký, Thu hoạch & Tem, Kiểm nghiệm, Kiến thức) hoạt động trọn vẹn và khóa chặt với 8 vai trò khác", async () => {
    for (const role of ALL_ROLES) {
      if (role === "farmer") continue;
      const res = await ROLE_AGENTS[role].get("/api/portal/overview");
      expect(res.status).toBe(403);
    }

    const farmer = ROLE_AGENTS.farmer;
    const [
      overview,
      timeAnchor,
      profile,
      revealCccd,
      plots,
      protocol,
      journal,
      spray,
      violations,
      harvest,
      notices,
      declarations,
      stamps,
      labTests,
      schedule,
      approvals,
      training,
    ] = await Promise.all([
      farmer.get("/api/portal/overview"),
      farmer.get("/api/portal/time-anchor"),
      farmer.get("/api/portal/profile"),
      farmer.post("/api/portal/profile/reveal-cccd"),
      farmer.get("/api/portal/plots"),
      farmer.get("/api/portal/care-protocol"),
      farmer.get("/api/portal/journal"),
      farmer.get("/api/portal/spray"),
      farmer.get("/api/portal/violations"),
      farmer.get("/api/portal/harvest"),
      farmer.get("/api/portal/harvest-notices"),
      farmer.get("/api/portal/harvest-declarations"),
      farmer.get("/api/portal/stamps"),
      farmer.get("/api/portal/lab-tests"),
      farmer.get("/api/portal/schedule"),
      farmer.get("/api/portal/approvals"),
      farmer.get("/api/portal/training"),
    ]);

    for (const r of [
      overview,
      timeAnchor,
      profile,
      revealCccd,
      plots,
      protocol,
      journal,
      spray,
      violations,
      harvest,
      notices,
      declarations,
      stamps,
      labTests,
      schedule,
      approvals,
      training,
    ]) {
      expect(r.status).toBe(200);
    }

    // Nông hộ tải ảnh thực địa -> ghi nhật ký -> sửa trong 24h -> xóa trong 24h
    const up = await farmer
      .post("/api/uploads")
      .field("purpose", "journal")
      .attach("file", TINY_JPEG, "farmer-diary.jpg");
    expect(up.status).toBe(201);

    const plotCode = (plots.body.data as Array<{ code: string }>)[0]?.code ?? "TH1-001";
    const createdEntry = await farmer.post("/api/portal/journal").send({
      entryOn: todayVn(),
      plotCode,
      activity: "Tưới nước, giữ ẩm gốc",
      detail: "Tưới nhỏ giọt buổi sáng kiểm thử cổng hộ dân",
      photoId: up.body.id,
      photoIds: [up.body.id],
    });
    expect(createdEntry.status).toBe(201);
    const entryId = Number(createdEntry.body.id);

    const updatedEntry = await farmer.patch(`/api/portal/journal/${entryId}`).send({
      detail: "Tưới nhỏ giọt 45 phút buổi sáng đã hiệu chỉnh",
    });
    expect(updatedEntry.status).toBe(200);

    const deletedEntry = await farmer.delete(`/api/portal/journal/${entryId}`);
    expect([200, 204]).toContain(deletedEntry.status);
  });

  it("8. Luồng liên thông đa vai trò: Nông hộ & Cấp tài khoản, Xác minh Nhật ký & Xử lý Vi phạm, Duyệt Hồ sơ & Cấp lại mật khẩu, Báo lịch cắt & Cấp/Kích hoạt/Thu hồi Tem, Tập huấn", async () => {
    const farmer = ROLE_AGENTS.farmer;

    // (a) Nông hộ & cấp tài khoản: Cán bộ HTX tạo hộ + sửa hộ + cấp tài khoản; Kiểm tra viên và Cán bộ thôn bị chặn ghi
    expect(
      (
        await ROLE_AGENTS.inspector.post("/api/households").send({
          code: "MTX-DENY-HH",
          name: "Hộ Không Được Tạo",
          cccd: "260900112233",
          phone: "0975001122",
          villageId: village1Id,
          plotCount: 1,
          areaHa: 1.0,
          status: "pending",
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await ROLE_AGENTS.village_officer.post("/api/households").send({
          code: "MTX-DENY-HH2",
          name: "Hộ Không Được Tạo 2",
          cccd: "260900112234",
          phone: "0975001123",
          villageId: village1Id,
          plotCount: 1,
          areaHa: 1.0,
          status: "pending",
        })
      ).status,
    ).toBe(403);

    const hhPhone = "0975889901";
    const hhRes = await ROLE_AGENTS.htx_officer.post("/api/households").send({
      code: `MTX-FLOW-${Date.now()}`,
      name: "Hộ Luồng Liên Thông",
      cccd: "260911223344",
      phone: hhPhone,
      villageId: village1Id,
      plotCount: 1,
      areaHa: 1.2,
      status: "qualified",
    });
    expect(hhRes.status).toBe(201);
    const flowHhId = Number(hhRes.body.id);
    createdHouseholdIds.push(flowHhId);
    createdUsernames.push(hhPhone);

    expect(
      (await ROLE_AGENTS.htx_officer.patch(`/api/households/${flowHhId}`).send({ areaHa: 1.35 })).status,
    ).toBe(200);

    const issueRes = await ROLE_AGENTS.htx_officer
      .post(`/api/households/${flowHhId}/issue-account`)
      .send({ username: hhPhone, password: "FlowFarmer#2026" });
    expect([200, 201]).toContain(issueRes.status);

    // (b) Yêu cầu cấp lại mật khẩu của hộ vừa cấp -> Chuyên viên hỗ trợ duyệt cấp mật khẩu tạm
    const anonAgent = request.agent(app);
    await anonAgent.get("/api/health");
    const verifyCccd = await anonAgent.post("/api/auth/forgot-password/verify-cccd").send({
      username: hhPhone,
      cccd: "260911223344",
      fullName: "Hộ Luồng Liên Thông",
      newPassword: "ResetByCccd#2026",
    });
    expect([200, 201]).toContain(verifyCccd.status);
    const resetReq = await anonAgent.post("/api/auth/forgot-password/request").send({
      username: hhPhone,
      fullName: "Hộ Luồng Liên Thông",
      note: "Quên mật khẩu trên máy mới",
    });
    expect([200, 201]).toContain(resetReq.status);

    const regList = await ROLE_AGENTS.support_specialist.get("/api/registrations");
    expect(regList.status).toBe(200);
    const pendingReset = (regList.body.passwordResets as Array<{ id: number; username: string }>).find(
      (r) => r.username === hhPhone,
    );
    expect(pendingReset).toBeDefined();
    if (pendingReset) {
      const approvedReset = await ROLE_AGENTS.support_specialist.post(
        `/api/registrations/password-resets/${pendingReset.id}/approve`,
      );
      expect([200, 201]).toContain(approvedReset.status);
      expect(String(approvedReset.body.temporaryPassword || "").length).toBeGreaterThanOrEqual(8);
    }

    // (c) Xác minh nhật ký & Xử lý vi phạm liên thông giữa Nông hộ - Kiểm tra viên - Cán bộ HTX
    const journalRows = await ROLE_AGENTS.inspector.get("/api/journal");
    const sampleJournalId = Number(journalRows.body.data[0]?.id ?? 0);
    if (sampleJournalId > 0) {
      expect(
        (await ROLE_AGENTS.village_officer.post(`/api/journal/${sampleJournalId}/verify`).send({ verified: true }))
          .status,
      ).toBe(403);
      expect([200, 201]).toContain(
        (await ROLE_AGENTS.inspector.post(`/api/journal/${sampleJournalId}/verify`).send({ verified: true })).status,
      );
      expect([200, 201]).toContain(
        (await ROLE_AGENTS.htx_officer.post(`/api/journal/${sampleJournalId}/verify`).send({ verified: false })).status,
      );
    }

    expect(
      (
        await ROLE_AGENTS.htx_officer.post("/api/violations").send({
          householdId: 1,
          householdLabel: "Nguyễn Văn An, Thôn 1",
          severity: "warning",
          status: "open",
          title: "Cán bộ HTX không được tự tạo cảnh báo vi phạm",
          detectedOn: todayVn(),
        })
      ).status,
    ).toBe(403);

    const vioCreate = await ROLE_AGENTS.inspector.post("/api/violations").send({
      householdId: 1,
      householdLabel: "Nguyễn Văn An, Thôn 1",
      severity: "warning",
      status: "open",
      title: "Nhắc vệ sinh rãnh thoát nước quanh gốc sầu riêng",
      detectedOn: todayVn(),
      plotCode: "TH1-001",
    });
    expect(vioCreate.status).toBe(201);
    const vioId = Number(vioCreate.body.id);
    createdViolationIds.push(vioId);

    const vioUp = await farmer
      .post("/api/uploads")
      .field("purpose", "violation")
      .attach("file", TINY_JPEG, "fix-drain.jpg");
    expect(vioUp.status).toBe(201);

    const farmerResp = await farmer.post(`/api/portal/violations/${vioId}/response`).send({
      note: "Gia đình đã khơi thông toàn bộ rãnh thoát nước quanh lô sầu riêng.",
      photoId: vioUp.body.id,
      photoIds: [vioUp.body.id],
    });
    expect([200, 201]).toContain(farmerResp.status);

    const vioResolve = await ROLE_AGENTS.inspector.post(`/api/violations/${vioId}/resolve`).send({
      resolutionNotes: "Đã kiểm tra ảnh hiện trường, xác nhận hộ khắc phục đạt yêu cầu.",
    });
    expect([200, 201]).toContain(vioResolve.status);

    // (d) Nông hộ gửi hồ sơ đề nghị -> Kiểm tra viên chỉ xem (chặn duyệt 403) -> Phó HTX duyệt thành công
    const portalApp = await farmer.post("/api/portal/approvals").send({
      requestType: "Đăng ký kiểm tra độ chín trước thu hoạch",
      plotCode: "TH1-001",
      note: "Đề nghị cử cán bộ kỹ thuật đo độ ngọt Brix đầu vụ",
      docsCount: 1,
    });
    expect(portalApp.status).toBe(201);
    const appId = Number(portalApp.body.id);
    createdApprovalIds.push(appId);

    expect((await ROLE_AGENTS.inspector.post(`/api/approvals/${appId}/approve`).send({ note: "Thử duyệt" })).status).toBe(
      403,
    );
    expect([200, 201]).toContain(
      (await ROLE_AGENTS.htx_deputy.post(`/api/approvals/${appId}/approve`).send({ note: "Đồng ý cử cán bộ xuống vườn" }))
        .status,
    );

    // (e) Báo lịch thu hoạch + Cấp phát dải tem -> Nông hộ kích hoạt tem -> Cán bộ HTX thu hồi tem dư
    const farmerPlots = await farmer.get("/api/portal/plots");
    const farmerPlotCode = (farmerPlots.body.data as Array<{ code: string }>)[0]?.code ?? "TH1-001";

    const notifyPlan = await ROLE_AGENTS.htx_officer.post("/api/harvest-plan/notify").send({
      householdId: 1,
      plotCode: farmerPlotCode,
      harvestDate: todayVn(),
      estimatedYieldKg: 1500,
      note: "Chuẩn bị sọt nhựa sạch trước 7h sáng",
    });
    expect([200, 201]).toContain(notifyPlan.status);

    const farmerNotices = await farmer.get("/api/portal/harvest-notices");
    expect(farmerNotices.status).toBe(200);
    expect(farmerNotices.body.data.length).toBeGreaterThan(0);

    const allocRes = await ROLE_AGENTS.htx_officer.post("/api/stamp-allocations").send({
      householdId: 1,
      plotCode: farmerPlotCode,
      season: "Vụ 2026",
      quantity: 3,
      notes: "Cấp tem kiểm thử luồng liên thông",
    });
    expect(allocRes.status).toBe(201);
    const allocId = Number(allocRes.body.id);
    createdStampAllocIds.push(allocId);

    const stampListRes = await ROLE_AGENTS.htx_officer.get(`/api/stamp-allocations/${allocId}/stamps`);
    expect(stampListRes.status).toBe(200);
    const firstStampSerial = String(
      (stampListRes.body.data ?? stampListRes.body.stamps ?? stampListRes.body)[0]?.serialCode ?? "",
    );
    expect(firstStampSerial.length).toBeGreaterThan(3);

    const activateStamp = await farmer.post("/api/portal/stamps/activate").send({
      serialCode: firstStampSerial,
      plotCode: farmerPlotCode,
      fruitWeightKg: 3.4,
      grade: "A",
    });
    expect([200, 201]).toContain(activateStamp.status);

    const revokeAlloc = await ROLE_AGENTS.htx_officer.post(`/api/stamp-allocations/${allocId}/revoke`);
    expect([200, 201]).toContain(revokeAlloc.status);

    // (f) Lớp tập huấn: Cán bộ HTX mở lớp -> Nông hộ đăng ký -> Cán bộ HTX điểm danh
    const trainCreate = await ROLE_AGENTS.htx_officer.post("/api/training").send({
      title: `Tập huấn Ma trận ${Date.now()}`,
      heldOn: "2027-03-15",
      trainer: "TS. Nông học Tây Nguyên",
      location: "Hội trường HTX Cư Né",
      capacity: 40,
      completed: false,
    });
    expect(trainCreate.status).toBe(201);
    const trainId = Number(trainCreate.body.id);
    createdTrainingIds.push(trainId);

    const regTrain = await farmer.post(`/api/portal/training/${trainId}/register`);
    expect([200, 201]).toContain(regTrain.status);

    const trainRegs = await ROLE_AGENTS.htx_officer.get(`/api/training/${trainId}/registrations`);
    expect(trainRegs.status).toBe(200);
    const myReg = (trainRegs.body.data as Array<{ id: number; householdId: number }>).find(
      (r) => Number(r.householdId) === 1,
    );
    expect(myReg).toBeDefined();
    if (myReg) {
      const markAttended = await ROLE_AGENTS.htx_officer
        .patch(`/api/training/${trainId}/registrations/${myReg.id}`)
        .send({ status: "attended" });
      expect(markAttended.status).toBe(200);
    }
  });
});
