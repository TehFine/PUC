import type { INestApplication } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { Test } from "@nestjs/testing";
import { createHash, createHmac, webcrypto } from "node:crypto";
import fs from "node:fs";
import type { Server } from "node:http";
import path from "node:path";
import vm from "node:vm";
import request from "supertest";
import ts from "typescript";
import { AppModule } from "../src/app.module";
import { configureApp } from "../src/app.setup";
import { SecurityDefenseService } from "../src/auth/security-defense.service";
import { DatabaseService } from "../src/database/database.service";
import { NotificationsService, type RealtimeStreamEvent } from "../src/notifications/notifications.service";
import { TEST_PASSWORD } from "./constants";

interface FrontendRequestSecurityModule {
  sha256HexUtf8: (text: string) => string;
  hmacSha256Hex: (keyText: string, messageText: string) => string;
  generateRequestNonce: () => string;
  readCsrfSigningCookie: () => string | null;
  buildSignedSecurityHeaders: (
    method: string,
    fullApiPath: string,
    rawBody: string | undefined,
    calibratedNowMs: number,
  ) => Record<string, string>;
  copySensitiveWithAutoClear: (text: string, ttlMs?: number) => Promise<boolean>;
}

function loadFrontendSecurityRuntime(cookieRef: { cookie: string }, clipboardLog: string[]): FrontendRequestSecurityModule {
  const filePath = path.resolve(__dirname, "../../frontend/src/lib/request-security.ts");
  const source = fs.readFileSync(filePath, "utf8");
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  });

  const modExports = {} as FrontendRequestSecurityModule;
  const sandbox = {
    exports: modExports,
    module: { exports: modExports },
    TextEncoder,
    Uint8Array,
    Uint32Array,
    DataView,
    Math,
    setTimeout,
    clearTimeout,
    crypto: webcrypto,
    document: {
      get cookie() {
        return cookieRef.cookie;
      },
    },
    navigator: {
      clipboard: {
        writeText: async (txt: string) => {
          clipboardLog.push(txt);
        },
      },
    },
  };
  vm.runInNewContext(transpiled.outputText, sandbox, { filename: "request-security.ts" });
  return sandbox.module.exports;
}

function extractCookieValue(setCookies: string[] | string | undefined, name: string): string | null {
  const list = Array.isArray(setCookies) ? setCookies : setCookies ? [setCookies] : [];
  for (const raw of list) {
    const firstPart = raw.split(";")[0] ?? "";
    const eq = firstPart.indexOf("=");
    if (eq > 0 && firstPart.slice(0, eq).trim() === name) {
      return decodeURIComponent(firstPart.slice(eq + 1).trim());
    }
  }
  return null;
}

const ADMIN_USERNAME = "0901234567";
const HTX_USERNAME = "0912345678";
const FARMER_USERNAME = "0905123456";
const VILLAGE_PREFIX = "Thôn Kiểm Thử Bảo Mật ";

let nest: INestApplication;
let app: Server;
let db: DatabaseService;
let defense: SecurityDefenseService;
let notifications: NotificationsService;

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const instance = moduleRef.createNestApplication<NestExpressApplication>({ bodyParser: false });
  configureApp(instance);
  await instance.init();
  nest = instance;
  app = instance.getHttpServer() as Server;
  db = instance.get(DatabaseService);
  defense = instance.get(SecurityDefenseService);
  notifications = instance.get(NotificationsService);
});

afterEach(() => {
  defense.clearState();
});

afterAll(async () => {
  delete process.env.ANTI_REPLAY_ENFORCE;
  try {
    await db.query("DELETE FROM villages WHERE name LIKE $1", [`${VILLAGE_PREFIX}%`]);
    await db.query(
      "DELETE FROM notifications WHERE title LIKE 'Cảnh báo bảo mật:%' OR title = 'Đã thu hồi một phiên đăng nhập có dấu hiệu bất thường'",
    );
    await db.query(
      "DELETE FROM audit_logs WHERE action IN ('Chặn can thiệp gói tin API', 'Chặn đánh cắp phiên đăng nhập', 'Cảnh báo mở công cụ trình duyệt (F12)')",
    );
  } finally {
    await nest.close();
  }
});

describe("1. Kiểm tra chống lưu mật khẩu, chống rò rỉ bộ nhớ trình duyệt & đồng bộ mật mã giao diện", () => {
  it("đồng bộ tuyệt đối thuật toán SHA-256, HMAC-SHA256 và tự động xóa clipboard của frontend với Node crypto", async () => {
    const cookieRef = { cookie: "" };
    const clipboardLog: string[] = [];
    const feSec = loadFrontendSecurityRuntime(cookieRef, clipboardLog);

    const vectors = [
      "",
      "POST\n/api/auth/login\n1795378000000\nAbCdEfGhIjKlMnOpQrSt\n{\"username\":\"0901234567\"}",
      "Hợp tác xã Sầu riêng Cư Né - Đắk Lắk - Kiểm tra tiếng Việt UTF-8 100%",
      "x".repeat(512),
    ];

    for (const sample of vectors) {
      const expectedSha = createHash("sha256").update(sample, "utf8").digest("hex");
      expect(feSec.sha256HexUtf8(sample)).toBe(expectedSha);
    }

    const keys = [
      "short-session-csrf-key",
      "k".repeat(96), // Khóa dài hơn 1 block 64-byte để kiểm tra nhánh rút gọn khóa HMAC chuẩn RFC 2104
    ];
    for (const k of keys) {
      for (const sample of vectors) {
        const expectedHmac = createHmac("sha256", k).update(sample, "utf8").digest("hex");
        expect(feSec.hmacSha256Hex(k, sample)).toBe(expectedHmac);
      }
    }

    const nonceA = feSec.generateRequestNonce();
    const nonceB = feSec.generateRequestNonce();
    expect(nonceA).toMatch(/^[A-Za-z0-9_-]{20}$/);
    expect(nonceA).not.toBe(nonceB);

    const copied = await feSec.copySensitiveWithAutoClear("MatKhauTam123!", 35);
    expect(copied).toBe(true);
    expect(clipboardLog).toEqual(["MatKhauTam123!"]);
    await new Promise((resolve) => setTimeout(resolve, 65));
    expect(clipboardLog).toEqual(["MatKhauTam123!", ""]);
  });

  it("đảm bảo các biểu mẫu xác thực & quản trị chặn trình duyệt lưu mật khẩu và không rò rỉ thông tin nhạy cảm", () => {
    const feRoot = path.resolve(__dirname, "../../frontend");
    const readFe = (rel: string) => fs.readFileSync(path.join(feRoot, rel), "utf8");

    const authFields = readFe("src/components/auth/auth-fields.tsx");
    expect(authFields).toContain('autoComplete = "off"');
    expect(authFields).toContain('data-lpignore="true"');
    expect(authFields).toContain('data-1p-ignore="true"');
    expect(authFields).toContain('spellCheck={false}');

    const loginPage = readFe("src/app/login/page.tsx");
    expect(loginPage).toContain('autoComplete="off"');
    expect(loginPage).not.toContain("?username=");
    expect(loginPage).toContain('setPassword("")');

    const forgotPage = readFe("src/app/forgot-password/page.tsx");
    expect(forgotPage).toContain('autoComplete="off"');
    expect(forgotPage).toContain('cccd: "", newPassword: "", confirm: ""');
    expect(forgotPage).not.toContain("searchParams");

    const accountModal = readFe("src/components/settings/AccountFormModal.tsx");
    expect(accountModal).not.toContain('autoComplete="new-password"');
    expect(accountModal).toContain('autoComplete="off"');

    const householdModal = readFe("src/components/admin/households/HouseholdAccountModal.tsx");
    expect(householdModal).not.toContain("Math.random()");
    expect(householdModal).toContain("copySensitiveWithAutoClear");

    const authProvider = readFe("src/components/auth/AuthProvider.tsx");
    expect(authProvider).toContain('result.user.role === "farmer"');
    expect(authProvider).toContain("puc-map-tiles-v1");

    const offlineSync = readFe("src/lib/offline-sync.ts");
    expect(offlineSync).toContain('session?.user?.role !== "farmer"');

    const traceView = readFe("src/app/trace/[code]/TraceView.tsx");
    expect(traceView).not.toContain('searchParams.get("auditPass")');

    const nextConfig = readFe("next.config.ts");
    expect(nextConfig).toContain("removeConsole");
    expect(nextConfig).toContain('source: "/sw.js"');
  });
});

describe("2. Chặn công cụ dò quét lỗ hổng, quét endpoint nhạy cảm & gói tin URI dị dạng", () => {
  it("chặn ngay các User-Agent của công cụ tấn công / dò quét API tự động (403 FORBIDDEN)", async () => {
    const scannerUAs = [
      "sqlmap/1.8.2#stable (https://sqlmap.org)",
      "Mozilla/5.0 (compatible; Nuclei - Open-source project)",
      "ffuf/v2.1.0",
      "Nikto/2.5.0",
      "gobuster/3.6",
    ];

    for (const ua of scannerUAs) {
      const res = await request(app).get("/api/public/trace-samples").set("User-Agent", ua);
      expect(res.status).toBe(403);
      expect(res.body.code).toBe("FORBIDDEN");
      expect(res.headers["cache-control"]).toContain("no-store");
    }
  });

  it("chặn các đường dẫn dò cấu hình máy chủ, tài liệu Swagger/OpenAPI/GraphQL và leo thư mục (404 NOT_FOUND)", async () => {
    const probePaths = [
      "/.env",
      "/.env.production",
      "/.git/config",
      "/swagger",
      "/api/swagger-ui",
      "/api/api-docs",
      "/api/openapi.json",
      "/api/graphql",
      "/actuator/env",
      "/phpinfo.php",
      "/api/..%2f..%2fetc/passwd",
    ];

    for (const probe of probePaths) {
      const res = await request(app).get(probe);
      expect(res.status).toBe(404);
      expect(res.body.code).toBe("NOT_FOUND");
    }
  });

  it("xử lý an toàn đường dẫn chứa chuỗi mã hóa phần trăm dị dạng (400 BAD_REQUEST thay vì lỗi 500)", async () => {
    const res = await request(app).get("/api/public/trace/%E0%A4%A");
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("BAD_REQUEST");
  });
});

describe("3. Chặn trích xuất dữ liệu API chéo trang qua Sec-Fetch-Site (Cross-Site Fetch Metadata)", () => {
  it("từ chối yêu cầu GET nội bộ mang Sec-Fetch-Site: cross-site kể cả khi có cookie phiên Admin", async () => {
    const agent = request.agent(app);
    const loginRes = await agent
      .post("/api/auth/login")
      .send({ username: ADMIN_USERNAME, password: TEST_PASSWORD });
    expect(loginRes.status).toBe(200);

    const blockedMe = await agent.get("/api/auth/me").set("Sec-Fetch-Site", "cross-site");
    expect(blockedMe.status).toBe(403);
    expect(blockedMe.body.code).toBe("FORBIDDEN");

    const blockedHouseholds = await agent.get("/api/households").set("Sec-Fetch-Site", "cross-site");
    expect(blockedHouseholds.status).toBe(403);
    expect(blockedHouseholds.body.code).toBe("FORBIDDEN");

    const sameOriginMe = await agent.get("/api/auth/me").set("Sec-Fetch-Site", "same-origin");
    expect(sameOriginMe.status).toBe(200);
    expect(sameOriginMe.body.user.username).toBe(ADMIN_USERNAME);

    // Endpoint công khai phục vụ quét mã QR từ ứng dụng ngoài vẫn hoạt động bình thường
    const publicSamples = await request(app)
      .get("/api/public/trace-samples")
      .set("Sec-Fetch-Site", "cross-site");
    expect(publicSamples.status).toBe(200);
  });
});

describe("4. Chống bắt gói tin phát lại (Anti-Replay) & chống giả mạo nội dung/đường dẫn API (RequestIntegrityGuard)", () => {
  it("cấp khóa phiên htx_csrf khi đăng nhập và chặn mọi hành vi bắt gói, phát lại hoặc sửa payload/endpoint", async () => {
    const agent = request.agent(app);
    const loginRes = await agent
      .post("/api/auth/login")
      .send({ username: ADMIN_USERNAME, password: TEST_PASSWORD });
    expect(loginRes.status).toBe(200);

    const setCookies = loginRes.headers["set-cookie"] as unknown as string[];
    expect(Array.isArray(setCookies)).toBe(true);
    const accessLine = setCookies.find((c) => c.startsWith("htx_access=")) ?? "";
    const refreshLine = setCookies.find((c) => c.startsWith("htx_refresh=")) ?? "";
    const csrfLine = setCookies.find((c) => c.startsWith("htx_csrf=")) ?? "";

    expect(accessLine.toLowerCase()).toContain("httponly");
    expect(refreshLine.toLowerCase()).toContain("httponly");
    expect(csrfLine).toContain("htx_csrf=");
    expect(csrfLine.toLowerCase()).not.toContain("httponly");
    expect(csrfLine.toLowerCase()).toContain("samesite=lax");

    const csrfKey = extractCookieValue(setCookies, "htx_csrf");
    expect(csrfKey).toBeTruthy();
    expect((csrfKey ?? "").length).toBeGreaterThanOrEqual(32);

    const cookieRef = { cookie: `htx_csrf=${encodeURIComponent(csrfKey ?? "")}` };
    const feSec = loadFrontendSecurityRuntime(cookieRef, []);

    process.env.ANTI_REPLAY_ENFORCE = "true";
    try {
      // 4.1. Dùng công cụ bên ngoài (curl/Postman) gửi thẳng POST không kèm chữ ký toàn vẹn -> 403 INTEGRITY_REQUIRED
      const unsignedRes = await agent
        .post("/api/villages")
        .send({ name: `${VILLAGE_PREFIX}Unsigned` });
      expect(unsignedRes.status).toBe(403);
      expect(unsignedRes.body.code).toBe("INTEGRITY_REQUIRED");

      // 4.2. Yêu cầu hợp lệ được ký bởi bộ ký của Frontend -> 201 Thành công
      const validBody = JSON.stringify({ name: `${VILLAGE_PREFIX}ValidSigned01` });
      const validHeaders = feSec.buildSignedSecurityHeaders(
        "POST",
        "/api/villages",
        validBody,
        Date.now(),
      );
      expect(validHeaders["X-PUC-Signature"]).toMatch(/^[0-9a-f]{64}$/);

      const acceptedRes = await agent
        .post("/api/villages")
        .set("Content-Type", "application/json")
        .set(validHeaders)
        .send(validBody);
      expect(acceptedRes.status).toBe(201);

      // 4.3. Tấn công phát lại (Replay Attack): bắt nguyên gói tin vừa gửi thành công và phát lại lần 2 -> 403 REPLAY_DETECTED
      const replayRes = await agent
        .post("/api/villages")
        .set("Content-Type", "application/json")
        .set(validHeaders)
        .send(validBody);
      expect(replayRes.status).toBe(403);
      expect(replayRes.body.code).toBe("REPLAY_DETECTED");

      // 4.4. Tấn công sửa nội dung gói tin (Body Tampering qua proxy Burp Suite) -> 403 PAYLOAD_TAMPERED
      const origBody = JSON.stringify({ name: `${VILLAGE_PREFIX}OrigBody` });
      const tamperedBody = JSON.stringify({ name: `${VILLAGE_PREFIX}TamperedByProxy`, areaHa: 999 });
      const tamperHeaders = feSec.buildSignedSecurityHeaders(
        "POST",
        "/api/villages",
        origBody,
        Date.now(),
      );
      const bodyTamperRes = await agent
        .post("/api/villages")
        .set("Content-Type", "application/json")
        .set(tamperHeaders)
        .send(tamperedBody);
      expect(bodyTamperRes.status).toBe(403);
      expect(bodyTamperRes.body.code).toBe("PAYLOAD_TAMPERED");

      // 4.5. Tấn công tráo đường dẫn Endpoint / Query String bằng chữ ký của endpoint khác -> 403 PAYLOAD_TAMPERED
      defense.clearState();
      const pathHeaders = feSec.buildSignedSecurityHeaders(
        "POST",
        "/api/villages",
        origBody,
        Date.now(),
      );
      const pathTamperRes = await agent
        .post("/api/villages?bypass=1")
        .set("Content-Type", "application/json")
        .set(pathHeaders)
        .send(origBody);
      expect(pathTamperRes.status).toBe(403);
      expect(pathTamperRes.body.code).toBe("PAYLOAD_TAMPERED");

      // 4.6. Gói tin quá hạn thời gian thực (> 120 giây) -> 403 REQUEST_EXPIRED
      const expiredHeaders = feSec.buildSignedSecurityHeaders(
        "POST",
        "/api/villages",
        origBody,
        Date.now() - 300_000,
      );
      const expiredRes = await agent
        .post("/api/villages")
        .set("Content-Type", "application/json")
        .set(expiredHeaders)
        .send(origBody);
      expect(expiredRes.status).toBe(403);
      expect(expiredRes.body.code).toBe("REQUEST_EXPIRED");

      // 4.7. Có tính lại SHA-256 payload hợp lệ nhưng giả mạo chữ ký phiên HMAC-SHA256 -> 403 INVALID_SIGNATURE
      cookieRef.cookie = `htx_csrf=${"f".repeat(48)}`;
      const forgedHeaders = feSec.buildSignedSecurityHeaders(
        "POST",
        "/api/villages",
        origBody,
        Date.now(),
      );
      const forgedRes = await agent
        .post("/api/villages")
        .set("Content-Type", "application/json")
        .set(forgedHeaders)
        .send(origBody);
      expect(forgedRes.status).toBe(403);
      expect(forgedRes.body.code).toBe("INVALID_SIGNATURE");

      // 4.8. Bỏ trống chữ ký phiên X-PUC-Signature khi đang dùng phiên có htx_csrf -> 403 SIGNATURE_REQUIRED
      cookieRef.cookie = "";
      const missingSigHeaders = feSec.buildSignedSecurityHeaders(
        "POST",
        "/api/villages",
        origBody,
        Date.now(),
      );
      expect(missingSigHeaders["X-PUC-Signature"]).toBeUndefined();
      const missingSigRes = await agent
        .post("/api/villages")
        .set("Content-Type", "application/json")
        .set(missingSigHeaders)
        .send(origBody);
      expect(missingSigRes.status).toBe(403);
      expect(missingSigRes.body.code).toBe("SIGNATURE_REQUIRED");

      // 4.9. Trùng lặp dữ liệu trả mã chuẩn CONFLICT thay vì làm lộ mã SQLSTATE DB_23505 của PostgreSQL
      cookieRef.cookie = `htx_csrf=${encodeURIComponent(csrfKey ?? "")}`;
      const dupHeaders = feSec.buildSignedSecurityHeaders(
        "POST",
        "/api/villages",
        validBody,
        Date.now(),
      );
      const dupRes = await agent
        .post("/api/villages")
        .set("Content-Type", "application/json")
        .set(dupHeaders)
        .send(validBody);
      expect(dupRes.status).toBe(409);
      expect(dupRes.body.code).toBe("CONFLICT");
      expect(String(dupRes.body.code)).not.toContain("DB_");

      // 4.10. Giả mạo Content-Type: multipart/form-data trên endpoint JSON để lách chữ ký -> bị chặn 403 INTEGRITY_REQUIRED
      defense.clearState();
      const spoofedMultipartRes = await agent
        .post("/api/villages")
        .field("name", `${VILLAGE_PREFIX}MultipartBypass`);
      expect(spoofedMultipartRes.status).toBe(403);
      expect(spoofedMultipartRes.body.code).toBe("INTEGRITY_REQUIRED");

      // 4.11. Bóc bỏ đồng thời cả cookie htx_csrf lẫn header X-PUC-Signature (chỉ giữ htx_access + SHA-256 trần) -> vẫn bị chặn 403 SIGNATURE_REQUIRED
      defense.clearState();
      const rawAccessOnly = extractCookieValue(setCookies, "htx_access")!;
      cookieRef.cookie = "";
      const strippedCsrfBody = JSON.stringify({ name: `${VILLAGE_PREFIX}StrippedBothCsrfAndSig` });
      const unkeyedHeaders = feSec.buildSignedSecurityHeaders(
        "POST",
        "/api/villages",
        strippedCsrfBody,
        Date.now(),
      );
      expect(unkeyedHeaders["X-PUC-Signature"]).toBeUndefined();
      const strippedBothRes = await request(app)
        .post("/api/villages")
        .set("Cookie", `htx_access=${encodeURIComponent(rawAccessOnly)}`)
        .set("Content-Type", "application/json")
        .set(unkeyedHeaders)
        .send(strippedCsrfBody);
      expect(strippedBothRes.status).toBe(403);
      expect(strippedBothRes.body.code).toBe("SIGNATURE_REQUIRED");
    } finally {
      delete process.env.ANTI_REPLAY_ENFORCE;
    }
  });
});

describe("5. Ẩn thông số hạ tầng nhạy cảm trên /api/health & chống nhiễm bộ nhớ đệm qua Vary: Cookie", () => {
  it("ẩn dbLatencyMs đối với người gọi ẩn danh nhưng vẫn trả đầy đủ cho Quản trị viên", async () => {
    const anonHealth = await request(app).get("/api/health");
    expect(anonHealth.status).toBe(200);
    expect(anonHealth.body.status).toBe("ok");
    expect(anonHealth.body.dbLatencyMs).toBeNull();

    const adminAgent = request.agent(app);
    const loginRes = await adminAgent
      .post("/api/auth/login")
      .send({ username: ADMIN_USERNAME, password: TEST_PASSWORD });
    expect(loginRes.status).toBe(200);

    const adminHealth = await adminAgent.get("/api/health");
    expect(adminHealth.status).toBe(200);
    expect(typeof adminHealth.body.dbLatencyMs).toBe("number");

    const samplesRes = await request(app)
      .get("/api/public/trace-samples")
      .set("Accept-Encoding", "gzip");
    expect(samplesRes.status).toBe(200);
    expect(String(samplesRes.headers["vary"] ?? "").toLowerCase()).toContain("cookie");
  });
});

describe("6. Tự động thu hồi phiên, khóa tạm thiết bị 15 phút & đẩy cảnh báo realtime khi phát hiện dùng Burp Suite can thiệp gói tin", () => {
  it("thu hồi ngay phiên đăng nhập trong CSDL, cách ly thiết bị (429 SECURITY_QUARANTINED) và bắn thông báo SSE cho Quản trị viên sau 3 lần sửa gói tin", async () => {
    const adminRow = await db.query<{ id: number }>("SELECT id FROM users WHERE username = $1", [ADMIN_USERNAME]);
    const adminId = Number(adminRow.rows[0].id);
    const liveAlerts: RealtimeStreamEvent[] = [];
    const unsubscribe = notifications.subscribeUserStream(adminId, "admin", (ev) => {
      liveAlerts.push(ev);
    });

    const browserUa =
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

    try {
      const loginRes = await request(app)
        .post("/api/auth/login")
        .set("User-Agent", browserUa)
        .send({ username: HTX_USERNAME, password: TEST_PASSWORD });
      expect(loginRes.status).toBe(200);

      const setCookies = loginRes.headers["set-cookie"] as unknown as string[];
      const accessToken = extractCookieValue(setCookies, "htx_access")!;
      const csrfKey = extractCookieValue(setCookies, "htx_csrf")!;
      const cookieHeader = `htx_access=${encodeURIComponent(accessToken)}; htx_csrf=${encodeURIComponent(csrfKey)}`;

      const feSec = loadFrontendSecurityRuntime({ cookie: `htx_csrf=${encodeURIComponent(csrfKey)}` }, []);
      const origBody = JSON.stringify({ name: `${VILLAGE_PREFIX}LegitPayload` });
      const tamperedBody = JSON.stringify({ name: `${VILLAGE_PREFIX}BurpModified`, areaHa: 888 });

      // Lần 1 & Lần 2 sửa payload trong Burp Repeater -> bị từ chối 403 PAYLOAD_TAMPERED (tích lũy 2 + 2 = 4 điểm)
      for (let attempt = 1; attempt <= 2; attempt += 1) {
        const headers = feSec.buildSignedSecurityHeaders("POST", "/api/villages", origBody, Date.now());
        const res = await request(app)
          .post("/api/villages")
          .set("User-Agent", browserUa)
          .set("Cookie", cookieHeader)
          .set("Content-Type", "application/json")
          .set(headers)
          .send(tamperedBody);
        expect(res.status).toBe(403);
        expect(res.body.code).toBe("PAYLOAD_TAMPERED");
      }

      // Lần 3 sửa payload trong Burp Repeater -> chạm ngưỡng 6 điểm -> KÍCH HOẠT PHÒNG THỦ CHỦ ĐỘNG!
      const thirdHeaders = feSec.buildSignedSecurityHeaders("POST", "/api/villages", origBody, Date.now());
      const lockdownRes = await request(app)
        .post("/api/villages")
        .set("User-Agent", browserUa)
        .set("Cookie", cookieHeader)
        .set("Content-Type", "application/json")
        .set(thirdHeaders)
        .send(tamperedBody);
      expect(lockdownRes.status).toBe(429);
      expect(lockdownRes.body.code).toBe("SECURITY_QUARANTINED");
      expect(Number(lockdownRes.headers["retry-after"])).toBeGreaterThan(0);

      // Mọi yêu cầu tiếp theo từ thiết bị này (kể cả GET) đều bị chặn ngay tại cổng chắn HTTP Shield trước khi vào DB
      const blockedGet = await request(app)
        .get("/api/auth/me")
        .set("User-Agent", browserUa)
        .set("Cookie", cookieHeader);
      expect(blockedGet.status).toBe(429);
      expect(blockedGet.body.code).toBe("SECURITY_QUARANTINED");

      // Kể cả sau khi hết thời gian cách ly tạm thời, cookie phiên cũ vẫn vĩnh viễn vô hiệu do đã bị thu hồi trong PostgreSQL
      defense.clearState();
      const afterQuarantineMe = await request(app)
        .get("/api/auth/me")
        .set("User-Agent", browserUa)
        .set("Cookie", cookieHeader);
      expect(afterQuarantineMe.status).toBe(401);

      // Kiểm tra thông báo thời gian thực tới Quản trị viên và Nhật ký kiểm toán bảo mật
      expect(
        liveAlerts.some(
          (ev) =>
            ev.type === "notification" &&
            ev.item.title.includes("Chặn hành vi can thiệp gói tin API") &&
            (ev.item.body ?? "").includes(HTX_USERNAME),
        ),
      ).toBe(true);

      const auditCheck = await db.query<{ cnt: string }>(
        "SELECT count(*)::text AS cnt FROM audit_logs WHERE action = 'Chặn can thiệp gói tin API' AND object = $1",
        [HTX_USERNAME],
      );
      expect(Number(auditCheck.rows[0].cnt)).toBeGreaterThanOrEqual(1);
    } finally {
      unsubscribe();
    }
  });
});

describe("7. Khóa chặt phiên theo thiết bị (Session Binding) chống đánh cắp cookie sang công cụ bên ngoài", () => {
  it("cho phép trình duyệt tự cập nhật phiên bản bình thường nhưng thu hồi ngay phiên khi cookie bị dán sang Python/curl", async () => {
    const adminRow = await db.query<{ id: number }>("SELECT id FROM users WHERE username = $1", [ADMIN_USERNAME]);
    const adminId = Number(adminRow.rows[0].id);
    const liveAlerts: RealtimeStreamEvent[] = [];
    const unsubscribe = notifications.subscribeUserStream(adminId, "admin", (ev) => {
      liveAlerts.push(ev);
    });

    const chrome131Win =
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
    const chrome132Win =
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.0.0 Safari/537.36";

    try {
      const loginRes = await request(app)
        .post("/api/auth/login")
        .set("User-Agent", chrome131Win)
        .send({ username: HTX_USERNAME, password: TEST_PASSWORD });
      expect(loginRes.status).toBe(200);

      const setCookies = loginRes.headers["set-cookie"] as unknown as string[];
      const accessToken = extractCookieValue(setCookies, "htx_access")!;
      const refreshToken = extractCookieValue(setCookies, "htx_refresh")!;
      const cookieHeader = `htx_access=${encodeURIComponent(accessToken)}`;

      // 7.1. Trình duyệt Chrome tự nâng cấp từ bản 131 lên 132 trên cùng hệ điều hành Windows -> hoạt động mượt mà
      const upgradedOk = await request(app)
        .get("/api/auth/me")
        .set("User-Agent", chrome132Win)
        .set("Cookie", cookieHeader);
      expect(upgradedOk.status).toBe(200);
      expect(upgradedOk.body.user.username).toBe(HTX_USERNAME);

      // 7.2. Kẻ xấu đánh cắp cookie htx_access mang sang script Python -> bị chặn 401 SESSION_BINDING_MISMATCH & hủy phiên ngay!
      const hijackedRes = await request(app)
        .get("/api/auth/me")
        .set("User-Agent", "python-requests/2.32.3")
        .set("Cookie", cookieHeader);
      expect(hijackedRes.status).toBe(401);
      expect(hijackedRes.body.code).toBe("SESSION_BINDING_MISMATCH");

      // Phiên đó đã bị thu hồi ngay trong PostgreSQL nên dùng lại cookie đó không còn hiệu lực
      const deadSessionRes = await request(app)
        .get("/api/auth/me")
        .set("User-Agent", chrome131Win)
        .set("Cookie", cookieHeader);
      expect(deadSessionRes.status).toBe(401);

      // 7.3. Kẻ xấu đánh cắp cả htx_refresh mang sang curl để xin cấp mới token -> bị từ chối 401 & thu hồi toàn bộ họ phiên
      const login2 = await request(app)
        .post("/api/auth/login")
        .set("User-Agent", chrome131Win)
        .send({ username: HTX_USERNAME, password: TEST_PASSWORD });
      expect(login2.status).toBe(200);
      const refresh2 = extractCookieValue(login2.headers["set-cookie"] as unknown as string[], "htx_refresh")!;

      const hijackRefreshRes = await request(app)
        .post("/api/auth/refresh")
        .set("User-Agent", "curl/8.7.1")
        .set("Cookie", `htx_refresh=${encodeURIComponent(refresh2)}`);
      expect(hijackRefreshRes.status).toBe(401);

      expect(
        liveAlerts.some(
          (ev) =>
            ev.type === "notification" &&
            ev.item.title.includes("Chặn nghi vấn đánh cắp cookie phiên") &&
            (ev.item.body ?? "").includes(HTX_USERNAME),
        ),
      ).toBe(true);

      const auditCheck = await db.query<{ cnt: string }>(
        "SELECT count(*)::text AS cnt FROM audit_logs WHERE action = 'Chặn đánh cắp phiên đăng nhập' AND object = $1",
        [HTX_USERNAME],
      );
      expect(Number(auditCheck.rows[0].cnt)).toBeGreaterThanOrEqual(1);

      // 7.4. Ghi nhận tín hiệu bấm F12 trên phiên hợp lệ -> đẩy thông báo thời gian thực tới Quản trị viên kèm lưu vết kiểm toán
      const login3 = await request(app)
        .post("/api/auth/login")
        .set("User-Agent", chrome131Win)
        .send({ username: HTX_USERNAME, password: TEST_PASSWORD });
      expect(login3.status).toBe(200);
      const setCookies3 = login3.headers["set-cookie"] as unknown as string[];
      const access3 = extractCookieValue(setCookies3, "htx_access")!;
      const csrf3 = extractCookieValue(setCookies3, "htx_csrf")!;
      const cookieRef3 = { cookie: `htx_csrf=${encodeURIComponent(csrf3)}` };
      const rt3 = loadFrontendSecurityRuntime(cookieRef3, []);
      const f12Body = JSON.stringify({ event: "devtools_f12", path: "/admin" });
      const f12Headers = rt3.buildSignedSecurityHeaders(
        "POST",
        "/api/auth/security-event",
        f12Body,
        Date.now(),
      );

      const f12Res = await request(app)
        .post("/api/auth/security-event")
        .set("User-Agent", chrome131Win)
        .set("Cookie", `htx_access=${encodeURIComponent(access3)}; htx_csrf=${encodeURIComponent(csrf3)}`)
        .set("Content-Type", "application/json")
        .set(f12Headers)
        .send(f12Body);
      expect(f12Res.status).toBe(200);
      expect(f12Res.body.alerted).toBe(true);

      // Bấm F12 lặp lại ngay trong 60 giây trên cùng phiên -> chống dội thông báo trùng lặp
      const f12HeadersDup = rt3.buildSignedSecurityHeaders(
        "POST",
        "/api/auth/security-event",
        f12Body,
        Date.now(),
      );
      const f12DupRes = await request(app)
        .post("/api/auth/security-event")
        .set("User-Agent", chrome131Win)
        .set("Cookie", `htx_access=${encodeURIComponent(access3)}; htx_csrf=${encodeURIComponent(csrf3)}`)
        .set("Content-Type", "application/json")
        .set(f12HeadersDup)
        .send(f12Body);
      expect(f12DupRes.status).toBe(200);
      expect(f12DupRes.body.alerted).toBe(false);

      expect(
        liveAlerts.some(
          (ev) =>
            ev.type === "notification" &&
            ev.item.title.includes("Phát hiện mở công cụ F12") &&
            (ev.item.body ?? "").includes(HTX_USERNAME),
        ),
      ).toBe(true);

      const f12AuditCheck = await db.query<{ cnt: string }>(
        "SELECT count(*)::text AS cnt FROM audit_logs WHERE action = 'Cảnh báo mở công cụ trình duyệt (F12)' AND object = $1",
        [HTX_USERNAME],
      );
      expect(Number(f12AuditCheck.rows[0].cnt)).toBeGreaterThanOrEqual(1);
    } finally {
      unsubscribe();
    }
  });
});

describe("8. Cô lập thông báo bảo mật và token của nông hộ: chỉ thông báo cho nông hộ đó, không gửi về Quản trị viên", () => {
  it("chỉ đẩy thông báo F12, đánh cắp cookie/refresh token và can thiệp gói tin cho chính nông hộ mà không tạo thông báo cho Quản trị viên", async () => {
    const [adminRow, farmerRow] = await Promise.all([
      db.query<{ id: number }>("SELECT id FROM users WHERE username = $1", [ADMIN_USERNAME]),
      db.query<{ id: number }>("SELECT id FROM users WHERE username = $1", [FARMER_USERNAME]),
    ]);
    const adminId = Number(adminRow.rows[0].id);
    const farmerId = Number(farmerRow.rows[0].id);

    const baselineNotifRes = await db.query<{ max_id: string }>(
      "SELECT COALESCE(MAX(id), 0)::text AS max_id FROM notifications",
    );
    const baselineNotifId = Number(baselineNotifRes.rows[0].max_id);

    const adminLiveAlerts: RealtimeStreamEvent[] = [];
    const farmerLiveAlerts: RealtimeStreamEvent[] = [];
    const unsubAdmin = notifications.subscribeUserStream(adminId, "admin", (ev) => {
      adminLiveAlerts.push(ev);
    });
    let unsubFarmer = notifications.subscribeUserStream(
      farmerId,
      "farmer",
      (ev) => {
        farmerLiveAlerts.push(ev);
      },
      { sessionId: 999_991 },
    );

    const mobileAndroidUa =
      "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";

    try {
      // 8.1. Nông hộ mở công cụ F12 -> chỉ thông báo cho nông hộ, không gửi cho Quản trị viên
      const login1 = await request(app)
        .post("/api/auth/login")
        .set("User-Agent", mobileAndroidUa)
        .send({ username: FARMER_USERNAME, password: TEST_PASSWORD });
      expect(login1.status).toBe(200);
      const cookies1 = login1.headers["set-cookie"] as unknown as string[];
      const access1 = extractCookieValue(cookies1, "htx_access")!;
      const csrf1 = extractCookieValue(cookies1, "htx_csrf")!;
      const feSec1 = loadFrontendSecurityRuntime({ cookie: `htx_csrf=${encodeURIComponent(csrf1)}` }, []);

      const f12Body = JSON.stringify({ event: "devtools_f12", path: "/portal" });
      const f12Headers = feSec1.buildSignedSecurityHeaders(
        "POST",
        "/api/auth/security-event",
        f12Body,
        Date.now(),
      );
      const f12Res = await request(app)
        .post("/api/auth/security-event")
        .set("User-Agent", mobileAndroidUa)
        .set("Cookie", `htx_access=${encodeURIComponent(access1)}; htx_csrf=${encodeURIComponent(csrf1)}`)
        .set("Content-Type", "application/json")
        .set(f12Headers)
        .send(f12Body);
      expect(f12Res.status).toBe(200);
      expect(f12Res.body.alerted).toBe(true);

      // 8.2. Cookie htx_access của nông hộ xuất hiện trên công cụ lạ -> hủy phiên đó và chỉ thông báo cho nông hộ
      const hijackCookieRes = await request(app)
        .get("/api/auth/me")
        .set("User-Agent", "python-requests/2.32.3")
        .set("Cookie", `htx_access=${encodeURIComponent(access1)}`);
      expect(hijackCookieRes.status).toBe(401);
      expect(hijackCookieRes.body.code).toBe("SESSION_BINDING_MISMATCH");

      // 8.3. Refresh token htx_refresh của nông hộ bị làm mới từ thiết bị lạ -> thu hồi toàn bộ phiên và chỉ lưu thông báo cho nông hộ
      const login2 = await request(app)
        .post("/api/auth/login")
        .set("User-Agent", mobileAndroidUa)
        .send({ username: FARMER_USERNAME, password: TEST_PASSWORD });
      expect(login2.status).toBe(200);
      const refresh2 = extractCookieValue(login2.headers["set-cookie"] as unknown as string[], "htx_refresh")!;

      const hijackRefreshRes = await request(app)
        .post("/api/auth/refresh")
        .set("User-Agent", "curl/8.7.1")
        .set("Cookie", `htx_refresh=${encodeURIComponent(refresh2)}`);
      expect(hijackRefreshRes.status).toBe(401);
      expect(farmerLiveAlerts.some((ev) => ev.type === "session-revoked")).toBe(true);

      // Nông hộ đăng nhập lại trên thiết bị hợp lệ sau khi toàn bộ phiên cũ bị thu hồi
      unsubFarmer = notifications.subscribeUserStream(
        farmerId,
        "farmer",
        (ev) => {
          farmerLiveAlerts.push(ev);
        },
        { sessionId: 999_992 },
      );

      // 8.4. Can thiệp gói tin API trên một phiên khác của nông hộ 3 lần -> thu hồi phiên đó, khóa tạm thiết bị, chỉ báo cho nông hộ
      const login3 = await request(app)
        .post("/api/auth/login")
        .set("User-Agent", mobileAndroidUa)
        .send({ username: FARMER_USERNAME, password: TEST_PASSWORD });
      expect(login3.status).toBe(200);
      const cookies3 = login3.headers["set-cookie"] as unknown as string[];
      const access3 = extractCookieValue(cookies3, "htx_access")!;
      const csrf3 = extractCookieValue(cookies3, "htx_csrf")!;
      const cookieHeader3 = `htx_access=${encodeURIComponent(access3)}; htx_csrf=${encodeURIComponent(csrf3)}`;
      const feSec3 = loadFrontendSecurityRuntime({ cookie: `htx_csrf=${encodeURIComponent(csrf3)}` }, []);
      const legitSecBody = JSON.stringify({ event: "devtools_f12", path: "/portal" });
      const tamperedSecBody = JSON.stringify({ event: "devtools_f12", path: "/portal/tampered" });

      for (let attempt = 1; attempt <= 2; attempt += 1) {
        const headers = feSec3.buildSignedSecurityHeaders(
          "POST",
          "/api/auth/security-event",
          legitSecBody,
          Date.now(),
        );
        const res = await request(app)
          .post("/api/auth/security-event")
          .set("User-Agent", mobileAndroidUa)
          .set("Cookie", cookieHeader3)
          .set("Content-Type", "application/json")
          .set(headers)
          .send(tamperedSecBody);
        expect(res.status).toBe(403);
        expect(res.body.code).toBe("PAYLOAD_TAMPERED");
      }

      const thirdHeaders = feSec3.buildSignedSecurityHeaders(
        "POST",
        "/api/auth/security-event",
        legitSecBody,
        Date.now(),
      );
      const quarantineRes = await request(app)
        .post("/api/auth/security-event")
        .set("User-Agent", mobileAndroidUa)
        .set("Cookie", cookieHeader3)
        .set("Content-Type", "application/json")
        .set(thirdHeaders)
        .send(tamperedSecBody);
      expect(quarantineRes.status).toBe(429);
      expect(quarantineRes.body.code).toBe("SECURITY_QUARANTINED");

      // Thiết bị đang mở của nông hộ nhận trực tiếp các cảnh báo bảo mật qua SSE
      const farmerNotifTitles = farmerLiveAlerts
        .filter((ev): ev is Extract<RealtimeStreamEvent, { type: "notification" }> => ev.type === "notification")
        .map((ev) => ev.item.title);
      expect(farmerNotifTitles).toContain("Cảnh báo bảo mật: Không chia sẻ cookie hoặc token phiên");
      expect(farmerNotifTitles).toContain("Đã thu hồi một phiên đăng nhập có dấu hiệu bất thường");
      expect(farmerNotifTitles).toContain("Cảnh báo bảo mật: Đã thu hồi phiên đăng nhập bất thường");

      // Quản trị viên tuyệt đối không nhận bất kỳ thông báo SSE nào từ các sự kiện bảo mật/token của nông hộ
      const adminNotifEvents = adminLiveAlerts.filter((ev) => ev.type === "notification");
      expect(adminNotifEvents).toHaveLength(0);

      // Kiểm tra trong bảng notifications: toàn bộ 4 thông báo sinh ra trong ca test chỉ gắn duy nhất cho farmerId
      const createdNotifs = await db.query<{ user_id: number; role: string; title: string }>(
        `SELECT n.user_id, u.role, n.title
         FROM notifications n
         JOIN users u ON u.id = n.user_id
         WHERE n.id > $1`,
        [baselineNotifId],
      );
      expect(createdNotifs.rows.length).toBe(4);
      for (const row of createdNotifs.rows) {
        expect(Number(row.user_id)).toBe(farmerId);
        expect(row.role).toBe("farmer");
      }
    } finally {
      unsubAdmin();
      unsubFarmer();
    }
  });
});

describe("9. Ẩn mù API nội bộ (Stealth 404), chữ ký dấu hiệu phiên htx_sid và tự động khóa IP dò quét Kali Linux", () => {
  it("ẩn mù hoàn toàn API nội bộ thành 404 giống hệt đường dẫn không tồn tại kể cả khi kẻ tấn công giả mạo cookie, nhưng vẫn giữ 401 cho phiên thật hết hạn để tự làm mới ngầm", async () => {
    defense.clearState();
    const browserUa = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36";

    const fakeRouteRes = await request(app)
      .get("/api/nonexistent-kali-probe-route")
      .set("User-Agent", browserUa);
    expect(fakeRouteRes.status).toBe(404);
    expect(fakeRouteRes.body).toEqual({
      error: "Không tìm thấy đường dẫn.",
      code: "NOT_FOUND",
    });

    // 1. Không có cookie hoặc giả mạo đủ loại cookie (htx_sid, htx_access, htx_csrf): mọi API nội bộ đều trả 404 đồng nhất
    const forgedCookies = [
      "",
      "htx_sid=1",
      "htx_sid=1.1.9999999999.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
      "htx_access=eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxIiwic2lkIjoxfQ.forged_signature_value; htx_csrf=deadbeef",
    ];
    const realInternalPaths = [
      "/api/accounts",
      "/api/system-alerts",
      "/api/deletion-requests",
      "/api/audit-log",
    ];

    for (const forged of forgedCookies) {
      for (const internalPath of realInternalPaths) {
        const req = request(app).get(internalPath).set("User-Agent", browserUa);
        if (forged) req.set("Cookie", forged);
        const res = await req;
        expect(res.status).toBe(404);
        expect(res.body).toEqual(fakeRouteRes.body);
      }
    }

    // Reset bộ đếm thăm dò trước khi kiểm tra luồng phiên hợp lệ và cổng /admin
    defense.clearState();

    // 2. Khi người dùng đăng nhập thật: máy chủ cấp htx_sid có chữ ký HMAC; nếu htx_access (15 phút) hết hạn chỉ còn htx_sid (7 ngày),
    // API nội bộ vẫn trả 401 UNAUTHORIZED để trình duyệt tự gọi /api/auth/refresh mà không làm gián đoạn công việc
    const loginRes = await request(app)
      .post("/api/auth/login")
      .set("User-Agent", browserUa)
      .send({ username: ADMIN_USERNAME, password: TEST_PASSWORD });
    expect(loginRes.status).toBe(200);
    const setCookies = loginRes.headers["set-cookie"] as unknown as string[];
    const sidHint = extractCookieValue(setCookies, "htx_sid");
    expect(sidHint).toBeTruthy();

    const expiredAccessWithValidHint = await request(app)
      .get("/api/accounts")
      .set("User-Agent", browserUa)
      .set("Cookie", `htx_sid=${encodeURIComponent(sidHint!)}`);
    expect(expiredAccessWithValidHint.status).toBe(401);
    expect(expiredAccessWithValidHint.body.code).toBe("UNAUTHORIZED");

    // 3. Kiểm tra hàm gác cổng máy chủ Next.js (`hasPlausibleSessionCookies`) cho trang `/admin`
    const routeValidationPath = path.resolve(__dirname, "../../frontend/src/lib/route-validation.ts");
    const routeValidationTranspiled = ts.transpileModule(fs.readFileSync(routeValidationPath, "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    });
    const rvExports = {} as {
      hasPlausibleSessionCookies: (c: { get(name: string): { value: string } | undefined }) => boolean;
    };
    vm.runInNewContext(
      routeValidationTranspiled.outputText,
      { exports: rvExports, module: { exports: rvExports }, URLSearchParams, Object, Array, Map, Set, Number, Date },
      { filename: "route-validation.ts" },
    );

    const makeCookieStore = (map: Record<string, string>) => ({
      get: (name: string) => (map[name] !== undefined ? { value: map[name] } : undefined),
    });

    expect(rvExports.hasPlausibleSessionCookies(makeCookieStore({}))).toBe(false);
    expect(rvExports.hasPlausibleSessionCookies(makeCookieStore({ htx_sid: "1" }))).toBe(false);
    expect(
      rvExports.hasPlausibleSessionCookies(
        makeCookieStore({ htx_sid: "1.1.1000000000.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" }),
      ),
    ).toBe(false);
    expect(rvExports.hasPlausibleSessionCookies(makeCookieStore({ htx_sid: sidHint! }))).toBe(true);
  });

  it("tự động khóa cách ly 15 phút (429 SECURITY_QUARANTINED) và cảnh báo Quản trị viên khi công cụ Kali giả mạo User-Agent trình duyệt để dò quét hàng loạt đường dẫn", async () => {
    defense.clearState();
    const adminRes = await db.query<{ id: number }>("SELECT id FROM users WHERE username = $1", [ADMIN_USERNAME]);
    const adminId = Number(adminRes.rows[0]!.id);
    const liveAlerts: RealtimeStreamEvent[] = [];
    const unsubscribe = notifications.subscribeUserStream(adminId, "admin", (ev) => {
      liveAlerts.push(ev);
    });

    const spoofedKaliChromeUa =
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/132.0.0.0 Safari/537.36";

    try {
      // Kẻ tấn công chạy ffuf / gobuster / dirsearch với User-Agent giả mạo Chrome, quét 19 đường dẫn đầu tiên đều chỉ nhận 404 mù
      const wordlistPaths = [
        "/.env.backup",
        "/.git/HEAD",
        "/swagger-ui",
        "/api/openapi.yaml",
        "/api/accounts",
        "/api/households",
        "/api/system-alerts",
        "/api/audit-log",
        "/api/deletion-requests",
        "/api/kali-admin",
        "/api/kali-users",
        "/api/kali-config",
        "/api/kali-backup",
        "/api/kali-debug-v1",
        "/api/kali-secret",
        "/api/kali-tokens",
        "/api/kali-export",
        "/api/kali-db",
        "/api/kali-internal",
      ];

      for (const probePath of wordlistPaths) {
        const res = await request(app).get(probePath).set("User-Agent", spoofedKaliChromeUa);
        expect(res.status).toBe(404);
        expect(res.body.code).toBe("NOT_FOUND");
      }

      // Đường dẫn thứ 20 trong cửa sổ 30 giây kích hoạt khóa cách ly tự động 15 phút
      const triggerRes = await request(app)
        .get("/api/kali-20th-probe")
        .set("User-Agent", spoofedKaliChromeUa);
      expect(triggerRes.status).toBe(429);
      expect(triggerRes.body.code).toBe("SECURITY_QUARANTINED");
      expect(Number(triggerRes.headers["retry-after"])).toBeGreaterThan(0);

      // Mọi truy vấn tiếp theo từ công cụ này (kể cả vào API công khai) đều bị chặn ngay tại tầng HTTP Shield
      const blockedFollowup = await request(app)
        .get("/api/public/overview")
        .set("User-Agent", spoofedKaliChromeUa);
      expect(blockedFollowup.status).toBe(429);
      expect(blockedFollowup.body.code).toBe("SECURITY_QUARANTINED");

      // Kiểm tra cảnh báo thời gian thực SSE tới Quản trị viên và Nhật ký kiểm toán
      expect(
        liveAlerts.some(
          (ev) =>
            ev.type === "notification" &&
            ev.item.title.includes("Chặn hành vi dò quét đường dẫn hệ thống"),
        ),
      ).toBe(true);

      const auditRes = await db.query<{ cnt: string }>(
        `SELECT COUNT(*)::text AS cnt
         FROM audit_logs
         WHERE action = 'Chặn dò quét đường dẫn hệ thống'`,
      );
      expect(Number(auditRes.rows[0]?.cnt ?? 0)).toBeGreaterThan(0);
    } finally {
      unsubscribe();
      defense.clearState();
    }
  });
});

describe("10. Kiểm thử hồi quy vá lỗ hổng DoS cách ly IP chung, chống ghi đè tài khoản nông hộ, cảnh báo đặt lại CCCD và thu hẹp CSP", () => {
  it("chặn tấn công nhúng ảnh chéo trang gây khóa IP và bảo vệ người dùng hợp lệ trên cùng mạng Wi-Fi / CGNAT", async () => {
    defense.clearState();
    const victimBrowserUa =
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Safari/537.36";

    // 1. Trang độc hại bên ngoài nhúng 45 thẻ <img src="https://.../api/.env.N"> -> trình duyệt gắn Sec-Fetch-Site: cross-site / Sec-Fetch-Dest: image
    for (let i = 1; i <= 45; i++) {
      const probe = await request(app)
        .get(`/api/.env.${i}`)
        .set("User-Agent", victimBrowserUa)
        .set("Sec-Fetch-Site", "cross-site")
        .set("Sec-Fetch-Dest", "image");
      expect(probe.status).toBe(404);
    }

    // Người dùng nạn nhân truy cập trang bình thường không bị khóa cách ly oan
    const normalAfterImgAttack = await request(app)
      .get("/api/public/overview")
      .set("User-Agent", victimBrowserUa);
    expect(normalAfterImgAttack.status).toBe(200);

    // 2. Người dùng A đã đăng nhập trên mạng Wi-Fi dùng chung trước khi có kẻ quét từ cùng IP
    const authedAgent = request.agent(app);
    const loginA = await authedAgent
      .post("/api/auth/login")
      .set("User-Agent", victimBrowserUa)
      .send({ username: ADMIN_USERNAME, password: TEST_PASSWORD });
    expect(loginA.status).toBe(200);

    // Kẻ tấn công cùng IP xoay vòng họ công cụ User-Agent khác nhau (mỗi họ dưới ngưỡng 20) để cố lách khóa đơn lẻ và kích hoạt khóa toàn IP (40 đường dẫn)
    const rotatingToolUas = ["curl/8.5.0", "python-requests/2.31.0", "Wget/1.21.4"];
    for (let i = 1; i <= 40; i++) {
      const ua = rotatingToolUas[i % rotatingToolUas.length]!;
      await request(app)
        .get(`/api/shared-ip-probe-${i}`)
        .set("User-Agent", ua);
    }

    // Khách ẩn danh khác trên IP đang bị cách ly sẽ bị chặn 429 trên API công khai
    const anonBlocked = await request(app)
      .get("/api/public/overview")
      .set("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/134.0.0.0 Safari/537.36");
    expect(anonBlocked.status).toBe(429);
    expect(anonBlocked.body.code).toBe("SECURITY_QUARANTINED");

    // Nhưng người dùng A đã có phiên xác thực hợp lệ trên cùng IP vẫn làm việc bình thường
    const authedMe = await authedAgent
      .get("/api/auth/me")
      .set("User-Agent", victimBrowserUa);
    expect(authedMe.status).toBe(200);

    // Và người dùng B trên cùng mạng Wi-Fi vẫn đăng nhập mới được qua /api/auth/login
    const secondUserUa =
      "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
    const secondAgent = request.agent(app);
    const loginB = await secondAgent
      .post("/api/auth/login")
      .set("User-Agent", secondUserUa)
      .send({ username: FARMER_USERNAME, password: TEST_PASSWORD });
    expect(loginB.status).toBe(200);
    const meB = await secondAgent.get("/api/auth/me").set("User-Agent", secondUserUa);
    expect(meB.status).toBe(200);
  });

  it("chặn cán bộ HTX ghi đè tài khoản nông hộ đang hoạt động và gửi cảnh báo khi đặt lại mật khẩu bằng CCCD", async () => {
    const stamp = String(Date.now()).slice(-6);
    const hhPhone = `0968${stamp}`;
    const hhCccd = `268888${stamp}`;
    const hhCode = `KB-REG-${stamp}`;
    let createdHhId: number | null = null;
    let createdUserId: number | null = null;

    try {
      const officerAgent = request.agent(app);
      const officerLogin = await officerAgent
        .post("/api/auth/login")
        .send({ username: HTX_USERNAME, password: TEST_PASSWORD });
      expect(officerLogin.status).toBe(200);

      const adminAgent = request.agent(app);
      const adminLogin = await adminAgent
        .post("/api/auth/login")
        .send({ username: ADMIN_USERNAME, password: TEST_PASSWORD });
      expect(adminLogin.status).toBe(200);
      const adminId = Number(adminLogin.body.user.id);

      const vRes = await db.query<{ id: number }>("SELECT id FROM villages ORDER BY id ASC LIMIT 1");
      const villageId = Number(vRes.rows[0]!.id);

      const hhRes = await officerAgent.post("/api/households").send({
        code: hhCode,
        name: "Hộ Kiểm Thử Chống Chiếm Quyền",
        cccd: hhCccd,
        phone: hhPhone,
        villageId,
        plotCount: 1,
        areaHa: 1.1,
        status: "qualified",
      });
      expect(hhRes.status).toBe(201);
      createdHhId = Number(hhRes.body.id);

      // 1. Cán bộ HTX được phép cấp tài khoản lần đầu cho hộ chưa có tài khoản
      const firstIssue = await officerAgent
        .post(`/api/households/${createdHhId}/issue-account`)
        .send({ username: hhPhone, password: "InitialFarmer#2026" });
      expect(firstIssue.status).toBe(200);
      createdUserId = Number(firstIssue.body.accountId);
      expect(createdUserId).toBeGreaterThan(0);

      // 2. Khi tài khoản nông hộ đã hoạt động, cán bộ HTX không được tự ý ghi đè mật khẩu (chặn 403)
      const officerOverwrite = await officerAgent
        .post(`/api/households/${createdHhId}/issue-account`)
        .send({ username: hhPhone, password: "HijackFarmer#2026" });
      expect(officerOverwrite.status).toBe(403);

      // 3. Quản trị viên (hoặc Trưởng/Phó HTX) được phép cấp lại, đồng thời lưu vết credential_reset_by và gửi thông báo cho nông hộ
      const adminReissue = await adminAgent
        .post(`/api/households/${createdHhId}/issue-account`)
        .send({ username: hhPhone, password: "ReissuedByAdmin#2026" });
      expect(adminReissue.status).toBe(200);

      const resetMeta = await db.query<{ credential_reset_by: string | number | null }>(
        "SELECT credential_reset_by FROM users WHERE id = $1",
        [createdUserId],
      );
      expect(Number(resetMeta.rows[0]?.credential_reset_by)).toBe(adminId);

      const reissueNotif = await db.query<{ cnt: string }>(
        `SELECT COUNT(*)::text AS cnt
         FROM notifications
         WHERE user_id = $1 AND title = 'Mật khẩu tài khoản vừa được cấp lại'`,
        [createdUserId],
      );
      expect(Number(reissueNotif.rows[0]?.cnt ?? 0)).toBeGreaterThan(0);

      // 4. Nông hộ tự đặt lại mật khẩu bằng CCCD -> hệ thống gửi thông báo cho cả nông hộ và Ban quản trị
      const cccdReset = await request(app)
        .post("/api/auth/forgot-password/verify-cccd")
        .send({
          username: hhPhone,
          cccd: hhCccd,
          fullName: "Hộ Kiểm Thử Chống Chiếm Quyền",
          newPassword: "FarmerSelfCccd#2026",
        });
      expect([200, 201]).toContain(cccdReset.status);

      const farmerCccdNotif = await db.query<{ cnt: string }>(
        `SELECT COUNT(*)::text AS cnt
         FROM notifications
         WHERE user_id = $1
           AND title = 'Mật khẩu tài khoản vừa được đặt lại'
           AND body LIKE '%bằng số CCCD%'`,
        [createdUserId],
      );
      expect(Number(farmerCccdNotif.rows[0]?.cnt ?? 0)).toBeGreaterThan(0);

      const adminCccdAlert = await db.query<{ cnt: string }>(
        `SELECT COUNT(*)::text AS cnt
         FROM notifications
         WHERE user_id = $1
           AND title = 'Nông hộ tự đặt lại mật khẩu bằng CCCD'
           AND body LIKE $2`,
        [adminId, `%${hhPhone}%`],
      );
      expect(Number(adminCccdAlert.rows[0]?.cnt ?? 0)).toBeGreaterThan(0);
    } finally {
      if (createdUserId) {
        await db.query("DELETE FROM notifications WHERE user_id = $1", [createdUserId]);
        await db.query("DELETE FROM refresh_tokens WHERE user_id = $1", [createdUserId]);
        await db.query("DELETE FROM audit_logs WHERE user_id = $1 OR object = $2", [createdUserId, hhPhone]);
        await db.query("DELETE FROM users WHERE id = $1", [createdUserId]);
      }
      await db.query(
        "DELETE FROM notifications WHERE title = 'Nông hộ tự đặt lại mật khẩu bằng CCCD' AND body LIKE $1",
        [`%${hhPhone}%`],
      );
      if (createdHhId) {
        await db.query("DELETE FROM households WHERE id = $1", [createdHhId]);
      }
    }
  });

  it("thu hẹp script-src CSP chỉ cho phép tệp /gsi/client của Google Identity Services (chặn JSONP bypass)", () => {
    const cspSource = fs.readFileSync(
      path.resolve(__dirname, "../../frontend/src/lib/csp.ts"),
      "utf8",
    );
    const transpiled = ts.transpileModule(cspSource, {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
      },
    });
    const modExports = {} as {
      buildContentSecurityPolicy: (opts: {
        isDev: boolean;
        enableOnlineTranslate: boolean;
        nonce?: string;
      }) => string;
    };
    vm.runInNewContext(
      transpiled.outputText,
      { exports: modExports, module: { exports: modExports } },
      { filename: "csp.ts" },
    );
    const prodCsp = modExports.buildContentSecurityPolicy({
      isDev: false,
      enableOnlineTranslate: false,
      nonce: "RandomNonceValue12345678",
    });
    const scriptDirective = prodCsp
      .split(";")
      .map((s) => s.trim())
      .find((s) => s.startsWith("script-src "));
    expect(scriptDirective).toBeDefined();
    expect(scriptDirective).toContain("https://accounts.google.com/gsi/client");
    expect(scriptDirective).not.toMatch(/https:\/\/accounts\.google\.com(?:\s|$)/);
  });
});



