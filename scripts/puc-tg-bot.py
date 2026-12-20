#!/usr/bin/env python3
import json
import os
import re
import secrets
import socket
import ssl
import subprocess
import sys
import threading
import time
import urllib.request

SCRIPT_PATH = os.path.abspath(__file__)
ROOT_DIR = os.path.dirname(os.path.dirname(SCRIPT_PATH))
TG_ENV_PATH = os.path.join(ROOT_DIR, ".env.telegram")
LEGACY_CONF_PATH = "/etc/puc-telegram.conf"
PROD_ENV_PATH = os.path.join(ROOT_DIR, ".env.prod")
COMPOSE_PATH = os.path.join(ROOT_DIR, "docker-compose.prod.yml")
BACKUP_DIR = os.path.join(ROOT_DIR, "backups")
BACKUP_SCRIPT = os.path.join(ROOT_DIR, "scripts", "puc-backup-db.sh")
SYNC_SUPABASE_SCRIPT = os.path.join(ROOT_DIR, "scripts", "sync-from-supabase.sh")
DEPLOY_LOCK_PATH = os.path.join(ROOT_DIR, ".deploying")
STOPPED_FLAG_PATH = os.path.join(ROOT_DIR, ".stopped_by_bot")
REBOOTED_FLAG_PATH = os.path.join(ROOT_DIR, ".rebooted_by_bot")

CONFIRM_TTL_SECONDS = 90
MAX_CONFIRM_ATTEMPTS = 3
RESTRICTED_BOT_ROLES = {"admin", "htx_head", "htx_deputy"}

CONTAINER_MAP = {
    "": "puc-backend",
    "backend": "puc-backend",
    "nginx": "puc-nginx",
    "frontend": "puc-frontend",
    "db": "puc-db",
    "certbot": "puc-certbot",
}

VALID_ROLES = {
    "admin": "Quản trị viên",
    "htx_head": "Trưởng HTX",
    "htx_deputy": "Phó HTX",
    "support_specialist": "Chuyên viên hỗ trợ hệ thống",
    "htx_officer": "Cán bộ HTX",
    "inspector": "Cán bộ kiểm tra",
    "village_officer": "Cán bộ thôn",
    "enterprise": "Doanh nghiệp thu mua",
    "farmer": "Nông hộ",
}

ROLE_ALIASES = {
    "quantri": "admin",
    "quan_tri": "admin",
    "truong_htx": "htx_head",
    "truonghtx": "htx_head",
    "head": "htx_head",
    "pho_htx": "htx_deputy",
    "phohtx": "htx_deputy",
    "deputy": "htx_deputy",
    "ho_tro": "support_specialist",
    "hotro": "support_specialist",
    "support": "support_specialist",
    "ky_thuat": "support_specialist",
    "can_bo": "htx_officer",
    "canbo": "htx_officer",
    "officer": "htx_officer",
    "kiem_tra": "inspector",
    "kiemtra": "inspector",
    "can_bo_thon": "village_officer",
    "canbothon": "village_officer",
    "thon": "village_officer",
    "doanh_nghiep": "enterprise",
    "doanhnghiep": "enterprise",
    "nong_ho": "farmer",
    "nongho": "farmer",
    "nong_dan": "farmer",
    "nongdan": "farmer",
}

ACCOUNT_MUTATION_NODE_SCRIPT = r"""
const bcrypt = require("bcryptjs");
const { Pool } = require("pg");

const STAFF_DETACH_HOUSEHOLD = new Set([
  "admin",
  "htx_head",
  "htx_deputy",
  "support_specialist",
  "htx_officer",
  "inspector",
]);

async function main() {
  const op = process.env.PUC_OP || "";
  const username = (process.env.PUC_USERNAME || "").normalize("NFC").trim();
  const role = (process.env.PUC_ROLE || "").trim();
  const rawPassword = process.env.PUC_PASSWORD || "";
  const fullName = (process.env.PUC_FULLNAME || "").normalize("NFC").trim();

  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: process.env.DATABASE_SSL === "true" ? { rejectUnauthorized: false } : false,
  });

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const existingRes = await client.query(
      "SELECT id, full_name, username, role, status FROM users WHERE lower(btrim(username)) = lower($1) LIMIT 1 FOR UPDATE",
      [username],
    );
    const existing = existingRes.rows[0] || null;

    if (existing && existing.role === "htx_deputy" && role !== "htx_deputy") {
      const depCnt = await client.query(
        "SELECT count(*)::int AS c FROM users WHERE role = 'htx_deputy' AND status = 'active' AND id <> $1",
        [existing.id],
      );
      if ((depCnt.rows[0]?.c ?? 0) === 0) {
        await client.query("ROLLBACK");
        console.log(JSON.stringify({
          ok: false,
          error: "Không thể đổi vai trò của Phó HTX duy nhất đang hoạt động (cần giữ cơ chế kiểm soát chéo).",
        }));
        return;
      }
    }

    if (op === "set_role") {
      if (!existing) {
        await client.query("ROLLBACK");
        console.log(JSON.stringify({
          ok: false,
          error: `Chưa tìm thấy tài khoản "${username}". Dùng lệnh /adduser để tạo mới kèm mật khẩu.`,
        }));
        return;
      }
      const detachHousehold = STAFF_DETACH_HOUSEHOLD.has(role);
      await client.query(
        `UPDATE users
         SET role = $1,
             status = 'active',
             household_id = CASE WHEN $2::boolean THEN NULL ELSE household_id END,
             coop_code = COALESCE(NULLIF(btrim(coop_code), ''), 'HTX-CUNE'),
             failed_login_count = 0,
             locked_until = NULL,
             token_version = token_version + 1,
             updated_at = now()
         WHERE id = $3`,
        [role, detachHousehold, existing.id],
      );
      await client.query(
        "UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL",
        [existing.id],
      );
      await client.query(
        `INSERT INTO audit_logs (user_id, user_name, ip, action, object, detail)
         VALUES ($1, 'Quản trị qua Telegram', '127.0.0.1', 'Phân quyền qua Telegram', $2, $3)`,
        [existing.id, existing.username, `Đổi vai trò từ ${existing.role} sang ${role}`],
      );
      await client.query("COMMIT");
      console.log(JSON.stringify({
        ok: true,
        mode: "role_updated",
        username: existing.username,
        fullName: existing.full_name,
        oldRole: existing.role,
        role,
      }));
      return;
    }

    if (op === "reset_password") {
      if (!existing) {
        await client.query("ROLLBACK");
        console.log(JSON.stringify({
          ok: false,
          error: `Chưa tìm thấy tài khoản "${username}".`,
        }));
        return;
      }
      const normPw = rawPassword.normalize("NFC");
      if (!normPw || Buffer.byteLength(normPw, "utf8") > 72) {
        await client.query("ROLLBACK");
        console.log(JSON.stringify({ ok: false, error: "Mật khẩu phải từ 1 đến 72 byte UTF-8." }));
        return;
      }
      const pwHash = await bcrypt.hash(normPw, 12);
      await client.query(
        `UPDATE users
         SET password_hash = $1,
             status = 'active',
             failed_login_count = 0,
             locked_until = NULL,
             two_factor_failed_count = 0,
             token_version = token_version + 1,
             credential_reset_at = now(),
             updated_at = now()
         WHERE id = $2`,
        [pwHash, existing.id],
      );
      await client.query(
        "UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL",
        [existing.id],
      );
      await client.query(
        `INSERT INTO audit_logs (user_id, user_name, ip, action, object, detail)
         VALUES ($1, 'Quản trị qua Telegram', '127.0.0.1', 'Đặt lại mật khẩu qua Telegram', $2, $3)`,
        [existing.id, existing.username, `Đặt lại mật khẩu và thu hồi phiên cũ cho ${existing.full_name} (${existing.role})`],
      );
      await client.query("COMMIT");
      console.log(JSON.stringify({
        ok: true,
        mode: "password_reset",
        username: existing.username,
        fullName: existing.full_name,
        role: existing.role,
      }));
      return;
    }

    if (op === "upsert_user") {
      const normPw = rawPassword.normalize("NFC");
      if (!normPw || Buffer.byteLength(normPw, "utf8") > 72) {
        await client.query("ROLLBACK");
        console.log(JSON.stringify({ ok: false, error: "Mật khẩu phải từ 1 đến 72 byte UTF-8." }));
        return;
      }
      const pwHash = await bcrypt.hash(normPw, 12);
      const detachHousehold = STAFF_DETACH_HOUSEHOLD.has(role);

      if (existing) {
        const nextName = fullName || existing.full_name;
        await client.query(
          `UPDATE users
           SET full_name = $1,
               password_hash = $2,
               role = $3,
               status = 'active',
               household_id = CASE WHEN $4::boolean THEN NULL ELSE household_id END,
               coop_code = COALESCE(NULLIF(btrim(coop_code), ''), 'HTX-CUNE'),
               failed_login_count = 0,
               locked_until = NULL,
               two_factor_enabled = false,
               two_factor_secret = NULL,
               two_factor_pending_secret = NULL,
               two_factor_backup_codes = '[]'::jsonb,
               two_factor_failed_count = 0,
               token_version = token_version + 1,
               credential_reset_at = now(),
               updated_at = now()
           WHERE id = $5`,
          [nextName, pwHash, role, detachHousehold, existing.id],
        );
        await client.query(
          "UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL",
          [existing.id],
        );
        await client.query(
          `INSERT INTO audit_logs (user_id, user_name, ip, action, object, detail)
           VALUES ($1, 'Quản trị qua Telegram', '127.0.0.1', 'Cập nhật tài khoản qua Telegram', $2, $3)`,
          [existing.id, existing.username, `Cập nhật vai trò (${role}) và đặt lại mật khẩu cho ${nextName}`],
        );
        await client.query("COMMIT");
        console.log(JSON.stringify({
          ok: true,
          mode: "updated",
          username: existing.username,
          fullName: nextName,
          role,
        }));
        return;
      }

      const finalName = fullName || username;
      const ins = await client.query(
        `INSERT INTO users (
           full_name, username, password_hash, role, status, coop_code,
           failed_login_count, two_factor_enabled, two_factor_backup_codes, credential_reset_at
         )
         VALUES ($1, $2, $3, $4, 'active', 'HTX-CUNE', 0, false, '[]'::jsonb, now())
         RETURNING id, username, full_name`,
        [finalName, username, pwHash, role],
      );
      const created = ins.rows[0];
      await client.query(
        `INSERT INTO audit_logs (user_id, user_name, ip, action, object, detail)
         VALUES ($1, 'Quản trị qua Telegram', '127.0.0.1', 'Tạo tài khoản qua Telegram', $2, $3)`,
        [created.id, created.username, `Khởi tạo tài khoản ${created.full_name} với vai trò ${role}`],
      );
      await client.query("COMMIT");
      console.log(JSON.stringify({
        ok: true,
        mode: "created",
        username: created.username,
        fullName: created.full_name,
        role,
      }));
      return;
    }

    await client.query("ROLLBACK");
    console.log(JSON.stringify({ ok: false, error: "Thao tác không hợp lệ." }));
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    console.log(JSON.stringify({ ok: false, error: err && err.message ? err.message : String(err) }));
  } finally {
    client.release();
    await pool.end().catch(() => undefined);
  }
}

main();
"""

bg_lock = threading.Lock()
sync_running = False


def parse_kv_file(path):
    conf = {}
    if not os.path.isfile(path) or not os.access(path, os.R_OK):
        return conf
    with open(path, "r", encoding="utf-8") as f:
        for raw in f:
            line = raw.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            conf[k.strip()] = v.strip().strip('"').strip("'")
    return conf


def upsert_kv_file(path, key, value):
    lines = []
    if os.path.isfile(path) and os.access(path, os.R_OK):
        with open(path, "r", encoding="utf-8") as f:
            lines = f.read().splitlines()
    escaped = value.replace("\\", "\\\\").replace('"', '\\"')
    new_line = f'{key}="{escaped}"'
    replaced = False
    out_lines = []
    for line in lines:
        stripped = line.strip()
        if stripped and not stripped.startswith("#") and "=" in stripped:
            k = stripped.split("=", 1)[0].strip()
            if k == key:
                if not replaced:
                    out_lines.append(new_line)
                    replaced = True
                continue
        out_lines.append(line)
    if not replaced:
        out_lines.append(new_line)
    tmp_path = path + ".tmp"
    old_umask = os.umask(0o077)
    try:
        with open(tmp_path, "w", encoding="utf-8") as f:
            f.write("\n".join(out_lines) + "\n")
        os.chmod(tmp_path, 0o600)
        os.replace(tmp_path, path)
    finally:
        os.umask(old_umask)


def load_tg_conf():
    conf = parse_kv_file(TG_ENV_PATH)
    if conf.get("TG_BOT_TOKEN") and conf.get("TG_CHAT_ID"):
        return conf
    return parse_kv_file(LEGACY_CONF_PATH)


def resolve_supabase_url():
    tg_conf = parse_kv_file(TG_ENV_PATH)
    if tg_conf.get("SUPABASE_DATABASE_URL"):
        return tg_conf["SUPABASE_DATABASE_URL"].strip()
    prod_conf = parse_kv_file(PROD_ENV_PATH)
    if prod_conf.get("SUPABASE_DATABASE_URL"):
        return prod_conf["SUPABASE_DATABASE_URL"].strip()
    return os.environ.get("SUPABASE_DATABASE_URL", "").strip()


def read_ssl_domain():
    prod = parse_kv_file(PROD_ENV_PATH)
    dom = prod.get("SSL_DOMAIN", "").strip()
    return dom if dom else "htxcune.com"


def normalize_role(raw_role):
    cleaned = (raw_role or "").strip().lower()
    if cleaned in VALID_ROLES:
        return cleaned
    return ROLE_ALIASES.get(cleaned)


def tg_call(token, method, payload=None, timeout=40):
    url = f"https://api.telegram.org/bot{token}/{method}"
    data = None
    headers = {}
    if payload is not None:
        data = json.dumps(payload).encode("utf-8")
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=data, headers=headers)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def send_msg(token, chat_id, text):
    safe_text = text[:3900]
    try:
        tg_call(token, "sendMessage", {"chat_id": chat_id, "text": safe_text}, timeout=15)
    except Exception:
        pass


def delete_msg(token, chat_id, message_id):
    if not message_id:
        return
    try:
        tg_call(
            token,
            "deleteMessage",
            {"chat_id": chat_id, "message_id": int(message_id)},
            timeout=10,
        )
    except Exception:
        pass


def run_cmd(args, timeout=12, cwd=None, extra_env=None, input_text=None):
    env = None
    if extra_env is not None:
        env = os.environ.copy()
        env.update(extra_env)
    try:
        r = subprocess.run(
            args,
            input=input_text,
            capture_output=True,
            text=True,
            timeout=timeout,
            check=False,
            cwd=cwd,
            env=env,
        )
        out = (r.stdout or "").strip()
        err = (r.stderr or "").strip()
        return r.returncode, out, err
    except Exception as e:
        return 1, "", str(e)


def run_compose(sub_args, timeout=120, extra_env=None, input_text=None):
    base = [
        "/usr/bin/docker",
        "compose",
        "--env-file",
        PROD_ENV_PATH,
        "-f",
        COMPOSE_PATH,
    ]
    return run_cmd(base + sub_args, timeout=timeout, cwd=ROOT_DIR, extra_env=extra_env, input_text=input_text)


def run_priv_cmd(cmd_args, timeout=10):
    if os.geteuid() == 0:
        return run_cmd(cmd_args, timeout=timeout)
    return run_cmd(["/usr/bin/sudo", "-n"] + cmd_args, timeout=timeout)


def get_git_revision():
    rc, out, _ = run_cmd(["/usr/bin/git", "log", "-1", "--format=%h (%s)"], timeout=5, cwd=ROOT_DIR)
    if rc == 0 and out:
        return out[:140]
    return "Không xác định"


def is_deploying_now():
    try:
        if not os.path.exists(DEPLOY_LOCK_PATH):
            return False
        age = time.time() - os.path.getmtime(DEPLOY_LOCK_PATH)
        return age < 1200
    except Exception:
        return False


def is_stopped_by_bot():
    return os.path.exists(STOPPED_FLAG_PATH)


def set_flag_file(path):
    try:
        with open(path, "w", encoding="utf-8") as f:
            f.write(str(int(time.time())) + "\n")
    except Exception:
        pass


def clear_flag_file(path):
    try:
        if os.path.exists(path):
            os.remove(path)
    except Exception:
        pass


def format_uptime():
    try:
        with open("/proc/uptime", "r", encoding="utf-8") as f:
            sec = int(float(f.read().split()[0]))
        days, rem = divmod(sec, 86400)
        hours, rem = divmod(rem, 3600)
        mins = rem // 60
        if days > 0:
            return f"{days} ngày {hours} giờ {mins} phút"
        return f"{hours} giờ {mins} phút"
    except Exception:
        return "Không xác định"


def read_mem_swap():
    info = {}
    with open("/proc/meminfo", "r", encoding="utf-8") as f:
        for line in f:
            parts = line.split(":")
            if len(parts) == 2:
                info[parts[0].strip()] = int(parts[1].strip().split()[0])
    mem_total = info.get("MemTotal", 0) / 1048576
    mem_avail = info.get("MemAvailable", 0) / 1048576
    mem_used = max(0.0, mem_total - mem_avail)
    mem_pct = (mem_used / mem_total * 100) if mem_total > 0 else 0.0

    sw_total = info.get("SwapTotal", 0) / 1048576
    sw_free = info.get("SwapFree", 0) / 1048576
    sw_used = max(0.0, sw_total - sw_free)
    return mem_used, mem_total, mem_pct, sw_used, sw_total


def read_disk():
    st = os.statvfs("/")
    total = (st.f_blocks * st.f_frsize) / (1024 ** 3)
    free = (st.f_bavail * st.f_frsize) / (1024 ** 3)
    used = max(0.0, total - free)
    pct = (used / total * 100) if total > 0 else 0.0
    return used, total, free, pct


def check_api_health():
    try:
        with urllib.request.urlopen("http://127.0.0.1/api/health", timeout=4) as r:
            return r.status == 200, f"Hoạt động tốt (HTTP {r.status})"
    except Exception as e:
        return False, f"Không phản hồi ({e})"


def wait_for_api_ready(max_wait_sec=45):
    steps = max(1, int(max_wait_sec // 2))
    for _ in range(steps):
        ok, detail = check_api_health()
        if ok:
            return True, detail
        time.sleep(2)
    return check_api_health()


def inspect_ssl_cert():
    domain = read_ssl_domain()
    try:
        ctx = ssl.create_default_context()
        with socket.create_connection(("127.0.0.1", 443), timeout=5) as sock:
            with ctx.wrap_socket(sock, server_hostname=domain) as ssock:
                cert = ssock.getpeercert()
        not_after = cert.get("notAfter")
        if not not_after:
            return domain, None, "Chưa đọc được hạn chứng chỉ"
        exp_epoch = ssl.cert_time_to_seconds(not_after)
        days_left = int((exp_epoch - time.time()) // 86400)
        exp_str = time.strftime("%d/%m/%Y %H:%M", time.localtime(exp_epoch))
        return domain, days_left, exp_str
    except Exception as e:
        return domain, None, f"Chưa bật cổng 443 hoặc lỗi chứng chỉ ({e})"


def latest_backup_info():
    try:
        if not os.path.isdir(BACKUP_DIR):
            return "Chưa có thư mục sao lưu"
        dumps = [
            os.path.join(BACKUP_DIR, name)
            for name in os.listdir(BACKUP_DIR)
            if name.endswith(".dump")
        ]
        if not dumps:
            return "Chưa có tệp sao lưu"
        newest = max(dumps, key=os.path.getmtime)
        size_mb = os.path.getsize(newest) / (1024 * 1024)
        mtime = time.strftime("%d/%m/%Y %H:%M", time.localtime(os.path.getmtime(newest)))
        return f"{os.path.basename(newest)} ({size_mb:.1f} MB, lúc {mtime})"
    except Exception:
        return "Không đọc được thông tin sao lưu"


def query_psql(sql):
    return run_cmd([
        "/usr/bin/docker", "exec", "puc-db", "sh", "-c",
        f'psql -At -F "|" -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "{sql.strip()}"',
    ])


def sanitize_output(text, max_len=3000):
    if not text:
        return ""
    cleaned = re.sub(
        r"(?i)(password|secret|token|authorization|postgres(?:ql)?://[^\s\"']+)\S*",
        "[REDACTED]",
        text,
    )
    if len(cleaned) > max_len:
        return "...\n" + cleaned[-max_len:]
    return cleaned


def run_account_mutation(op, username, role, password="", full_name=""):
    env_args = [
        "-e", "PUC_OP",
        "-e", "PUC_USERNAME",
        "-e", "PUC_ROLE",
        "-e", "PUC_PASSWORD",
        "-e", "PUC_FULLNAME",
    ]
    secret_env = {
        "PUC_OP": op,
        "PUC_USERNAME": username,
        "PUC_ROLE": role,
        "PUC_PASSWORD": password,
        "PUC_FULLNAME": full_name,
    }
    rc_run, running_out, _ = run_cmd(
        ["/usr/bin/docker", "inspect", "-f", "{{.State.Running}}", "puc-backend"],
        timeout=5,
    )
    if rc_run == 0 and running_out.strip() == "true":
        rc, out, err = run_cmd(
            ["/usr/bin/docker", "exec", "-i"] + env_args + ["puc-backend", "node", "-"],
            timeout=25,
            extra_env=secret_env,
            input_text=ACCOUNT_MUTATION_NODE_SCRIPT,
        )
    else:
        run_compose(["up", "-d", "db"], timeout=30)
        rc, out, err = run_compose(
            ["run", "--rm", "--no-deps", "-T"] + env_args + ["backend", "node", "-"],
            timeout=45,
            extra_env=secret_env,
            input_text=ACCOUNT_MUTATION_NODE_SCRIPT,
        )

    last_line = out.splitlines()[-1].strip() if out else ""
    if last_line.startswith("{"):
        try:
            return json.loads(last_line)
        except Exception:
            pass
    return {
        "ok": False,
        "error": sanitize_output(err or out or f"Mã lỗi thực thi {rc}", 400),
    }


def handle_status():
    host = socket.gethostname()
    rev = get_git_revision()
    up = format_uptime()
    l1, l5, l15 = os.getloadavg()
    cores = os.cpu_count() or 1
    m_used, m_tot, m_pct, sw_used, sw_tot = read_mem_swap()
    _, d_tot, d_free, d_pct = read_disk()
    ok_api, api_msg = check_api_health()
    if not ok_api and is_stopped_by_bot():
        api_msg = "Đang tạm dừng chủ động qua Telegram (/start_web để bật lại)"
    bk = latest_backup_info()
    return "\n".join([
        f"[TÌNH TRẠNG MÁY CHỦ: {host}]",
        f"- Phiên bản mã nguồn: {rev}",
        f"- Thời gian chạy: {up}",
        f"- Tải CPU ({cores} nhân): {l1:.2f} / {l5:.2f} / {l15:.2f}",
        f"- Bộ nhớ RAM: {m_used:.2f} GB / {m_tot:.2f} GB ({m_pct:.0f}%)",
        f"- Bộ nhớ Swap: {sw_used:.2f} GB / {sw_tot:.2f} GB",
        f"- Ổ đĩa VPS: trống {d_free:.1f} GB / {d_tot:.1f} GB (đã dùng {d_pct:.0f}%)",
        f"- Phản hồi API: {api_msg}",
        f"- Sao lưu mới nhất: {bk}",
    ])


def handle_docker():
    rc1, ps_out, err1 = run_cmd(["/usr/bin/docker", "ps", "-a", "--format", "- {{.Names}}: {{.Status}}"])
    rc2, st_out, _ = run_cmd(
        ["/usr/bin/docker", "stats", "--no-stream", "--format", "- {{.Name}}: CPU {{.CPUPerc}}, RAM {{.MemUsage}}"],
        timeout=10,
    )
    if rc1 != 0:
        return f"[DOCKER] Không lấy được trạng thái container: {err1}"
    lines = ["[TRẠNG THÁI CONTAINER DOCKER]", ps_out or "Không có container nào."]
    if rc2 == 0 and st_out:
        lines.append("")
        lines.append("[MỨC SỬ DỤNG TÀI NGUYÊN]")
        lines.append(st_out)
    return "\n".join(lines)


def handle_db():
    sql = """
    SELECT
      (SELECT count(*) FROM users),
      (SELECT count(*) FROM households),
      (SELECT count(*) FROM plots),
      (SELECT count(*) FROM journal_entries),
      (SELECT count(*) FROM spray_records),
      (SELECT count(*) FROM harvest_lots),
      (SELECT count(*) FROM lab_tests),
      (SELECT count(*) FROM attachments),
      (SELECT CASE WHEN to_regclass('public.trace_access_requests') IS NOT NULL
                   THEN (SELECT count(*) FROM trace_access_requests WHERE status = 'pending')
                   ELSE 0 END),
      pg_size_pretty(pg_database_size(current_database()));
    """
    rc, out, err = query_psql(sql)
    if rc != 0 or not out:
        return f"[CSDL] Không truy vấn được puc-db: {err or 'Không có dữ liệu'}"
    cols = out.splitlines()[-1].split("|")
    if len(cols) < 10:
        return f"[CSDL] Kết quả: {out}"
    return "\n".join([
        "[THỐNG KÊ CƠ SỞ DỮ LIỆU PUC]",
        f"- Dung lượng CSDL: {cols[9]}",
        f"- Tài khoản người dùng: {cols[0]}",
        f"- Nông hộ thành viên: {cols[1]}",
        f"- Thửa đất định danh: {cols[2]}",
        f"- Nhật ký canh tác: {cols[3]}",
        f"- Bản ghi phun thuốc: {cols[4]}",
        f"- Lô thu hoạch: {cols[5]}",
        f"- Phiếu kiểm nghiệm: {cols[6]}",
        f"- Tệp ảnh và video: {cols[7]}",
        f"- Yêu cầu mở QR chờ duyệt: {cols[8]}",
    ])


def handle_roles():
    lines = ["[DANH SÁCH MÃ VAI TRÒ HỢP LỆ]"]
    for code, label in VALID_ROLES.items():
        lines.append(f"- {code}: {label}")

    sql = """
    SELECT username, replace(full_name, '|', '/'), role, status
    FROM users
    WHERE role <> 'farmer'
    ORDER BY id ASC
    LIMIT 25;
    """
    rc, out, _ = query_psql(sql)
    if rc == 0 and out.strip():
        lines.append("")
        lines.append("[TÀI KHOẢN CÁN BỘ, ĐIỀU HÀNH HIỆN CÓ]")
        for row in out.splitlines():
            parts = row.split("|")
            if len(parts) >= 4:
                r_label = VALID_ROLES.get(parts[2], parts[2])
                st_label = "Hoạt động" if parts[3] == "active" else parts[3]
                lines.append(f"- {parts[0]} ({parts[1]}): {r_label} [{st_label}]")

    lines.append("")
    lines.append("Cú pháp đổi vai trò: /role <số_điện_thoại> <mã_vai_trò>")
    lines.append("Cú pháp tạo hoặc đặt lại mật khẩu: /adduser <số_điện_thoại> <mã_vai_trò> <mật_khẩu> <họ_và_tên>")
    return "\n".join(lines)


def handle_qr():
    sql = """
    SELECT
      request_code,
      replace(requester_name, '|', '/'),
      replace(organization, '|', '/'),
      contact_phone,
      COALESCE(resolved_lot_code, scanned_code),
      to_char(created_at AT TIME ZONE 'Asia/Ho_Chi_Minh', 'DD/MM HH24:MI')
    FROM trace_access_requests
    WHERE status = 'pending'
    ORDER BY created_at DESC
    LIMIT 5;
    """
    rc, out, err = query_psql(sql)
    if rc != 0:
        return f"[YÊU CẦU QR] Không đọc được danh sách chờ duyệt: {err}"
    if not out.strip():
        return "[YÊU CẦU MỞ HỒ SƠ QR]\nHiện không có yêu cầu nào đang chờ duyệt."
    lines = ["[YÊU CẦU MỞ HỒ SƠ QR ĐANG CHỜ DUYỆT]"]
    for idx, row in enumerate(out.splitlines(), start=1):
        parts = row.split("|")
        if len(parts) >= 6:
            lines.append(
                f"{idx}. Mã {parts[0]} ({parts[5]})\n"
                f"   Đại diện: {parts[1]} - {parts[2]}\n"
                f"   SĐT: {parts[3]} - Hồ sơ: {parts[4]}"
            )
    lines.append("\nTruy cập mục Cài đặt -> Duyệt cấp quyền xem hồ sơ QR trên trang Quản trị để phê duyệt.")
    return "\n".join(lines)


def handle_ssl():
    domain, days_left, detail = inspect_ssl_cert()
    if days_left is None:
        return f"[CHỨNG CHỈ HTTPS: {domain}]\n- Trạng thái: {detail}"
    state = "Còn hạn an toàn" if days_left > 14 else "Sắp hết hạn, cần kiểm tra Certbot"
    return "\n".join([
        f"[CHỨNG CHỈ HTTPS: {domain}]",
        f"- Trạng thái: {state}",
        f"- Số ngày còn lại: {days_left} ngày",
        f"- Hết hạn lúc: {detail}",
    ])


def handle_security():
    rc_ufw, ufw_out, _ = run_priv_cmd(["/usr/sbin/ufw", "status"])
    if rc_ufw == 0 and "Status: active" in ufw_out:
        ufw_state = "Đang bật (active)"
    elif rc_ufw == 0:
        ufw_state = "Chưa bật"
    else:
        ufw_state = "Cần chạy sudo ./scripts/setup-tg-bot.sh để cấp quyền đọc UFW"

    rc_f2b, f2b_out, _ = run_priv_cmd(["/usr/bin/fail2ban-client", "status", "sshd"])
    cur_ban = "0"
    tot_ban = "0"
    tot_fail = "0"
    if rc_f2b == 0:
        m1 = re.search(r"Currently banned:\s*(\d+)", f2b_out)
        m2 = re.search(r"Total banned:\s*(\d+)", f2b_out)
        m3 = re.search(r"Total failed:\s*(\d+)", f2b_out)
        if m1:
            cur_ban = m1.group(1)
        if m2:
            tot_ban = m2.group(1)
        if m3:
            tot_fail = m3.group(1)

    rc_al, al_out, _ = query_psql(
        "SELECT CASE WHEN to_regclass('public.system_alerts') IS NOT NULL "
        "THEN (SELECT count(*) FROM system_alerts WHERE created_at >= now() - interval '24 hours') "
        "ELSE 0 END;"
    )
    alerts_24h = al_out.strip() if rc_al == 0 and al_out.strip() else "0"

    return "\n".join([
        "[AN NINH MÁY CHỦ VPS]",
        f"- Tường lửa UFW: {ufw_state}",
        f"- Lượt dò mật khẩu SSH bị chặn: {tot_fail} lần",
        f"- Số IP đang bị Fail2Ban khóa: {cur_ban} IP (tổng cộng đã khóa {tot_ban} IP)",
        f"- Cảnh báo hệ thống PUC trong 24h qua: {alerts_24h}",
    ])


def handle_logs(target):
    cname = CONTAINER_MAP.get(target)
    if not cname:
        return "Chỉ hỗ trợ xem log của: backend, nginx, frontend, db, certbot (ví dụ: /logs backend hoặc /logs nginx)."
    _, out, err = run_cmd(["/usr/bin/docker", "logs", "--tail", "15", cname], timeout=10)
    combined = "\n".join(x for x in [out, err] if x).strip()
    if not combined:
        combined = "Chưa có dòng log mới."
    combined = sanitize_output(combined, 3200)
    return f"[15 DÒNG LOG MỚI NHẤT: {cname}]\n{combined}"


def handle_start_web():
    clear_flag_file(STOPPED_FLAG_PATH)
    rc, _, err = run_compose(["up", "-d"], timeout=120)
    if rc != 0:
        return f"[LỖI BẬT DỊCH VỤ] Không thể khởi chạy Docker Compose: {sanitize_output(err, 600)}"
    ok, detail = wait_for_api_ready(45)
    if ok:
        return f"[ĐÃ BẬT DỊCH VỤ WEB PUC]\nToàn bộ container đã hoạt động trở lại.\n- Trạng thái API: {detail}"
    return (
        "[ĐÃ GỬI LỆNH BẬT CONTAINER]\n"
        f"Các container đang khởi động nhưng API chưa sẵn sàng ngay ({detail}). Gửi /status sau ít giây để kiểm tra."
    )


def run_supabase_sync_worker(token, chat_id, supabase_url):
    global sync_running
    try:
        clear_flag_file(STOPPED_FLAG_PATH)
        set_flag_file(DEPLOY_LOCK_PATH)
        rc, out, err = run_cmd(
            ["/bin/bash", SYNC_SUPABASE_SCRIPT],
            timeout=1200,
            cwd=ROOT_DIR,
            extra_env={"SUPABASE_DATABASE_URL": supabase_url},
        )
        clear_flag_file(DEPLOY_LOCK_PATH)
        if rc == 0:
            db_summary = handle_db()
            send_msg(
                token,
                chat_id,
                "[ĐỒNG BỘ SUPABASE HOÀN TẤT]\n"
                "Toàn bộ dữ liệu và kho ảnh, video từ Supabase đã đồng bộ sang VPS nguyên vẹn.\n\n"
                f"{db_summary}",
            )
        else:
            tail = sanitize_output("\n".join(x for x in [out, err] if x), 1800)
            send_msg(
                token,
                chat_id,
                f"[LỖI ĐỒNG BỘ SUPABASE] Quá trình dừng với mã {rc} (dữ liệu cũ trên VPS được bảo toàn):\n{tail}",
            )
    except Exception as e:
        clear_flag_file(DEPLOY_LOCK_PATH)
        send_msg(token, chat_id, f"[LỖI ĐỒNG BỘ SUPABASE] {sanitize_output(str(e), 500)}")
    finally:
        with bg_lock:
            sync_running = False


def make_pending_confirmation(kind, summary, payload):
    code = f"{secrets.randbelow(9000) + 1000}"
    expires_at = time.time() + CONFIRM_TTL_SECONDS
    prompt = "\n".join([
        "[XÁC NHẬN THAO TÁC QUẢN TRỊ]",
        f"- Yêu cầu: {summary}",
        f"- Hiệu lực: {CONFIRM_TTL_SECONDS} giây",
        "",
        f"Gửi lệnh sau để thực thi: /confirm {code}",
        "Hoặc gửi /cancel để hủy bỏ.",
    ])
    return {
        "code": code,
        "kind": kind,
        "summary": summary,
        "payload": payload,
        "expires_at": expires_at,
        "attempts": 0,
    }, prompt


def execute_confirmed_action(token, chat_id, action):
    global sync_running
    kind = action["kind"]
    payload = action["payload"]

    if kind == "set_role":
        res = run_account_mutation("set_role", payload["username"], payload["role"])
        if not res.get("ok"):
            send_msg(token, chat_id, f"[KHÔNG THỂ ĐỔI VAI TRÒ] {res.get('error', 'Lỗi không xác định')}")
            return
        r_label = VALID_ROLES.get(res["role"], res["role"])
        old_label = VALID_ROLES.get(res.get("oldRole", ""), res.get("oldRole", ""))
        send_msg(
            token,
            chat_id,
            "[ĐÃ CẬP NHẬT VAI TRÒ]\n"
            f"- Tài khoản: {res['username']} ({res.get('fullName', '')})\n"
            f"- Vai trò trước đó: {old_label}\n"
            f"- Vai trò mới: {r_label} ({res['role']})\n"
            "- Đã mở khóa và làm mới phiên đăng nhập.",
        )
        return

    if kind == "reset_password":
        res = run_account_mutation(
            "reset_password",
            payload["username"],
            "",
            payload["password"],
        )
        if not res.get("ok"):
            send_msg(token, chat_id, f"[LỖI ĐẶT LẠI MẬT KHẨU] {res.get('error', 'Lỗi không xác định')}")
            return
        r_label = VALID_ROLES.get(res.get("role", ""), res.get("role", ""))
        send_msg(
            token,
            chat_id,
            "[ĐÃ ĐẶT LẠI MẬT KHẨU AN TOÀN]\n"
            f"- Tên đăng nhập: {res['username']}\n"
            f"- Họ và tên: {res.get('fullName', '')}\n"
            f"- Vai trò giữ nguyên: {r_label} ({res.get('role', '')})\n"
            "- Đã thu hồi toàn bộ phiên cũ và băm mật khẩu mới an toàn.",
        )
        return

    if kind == "upsert_user":
        res = run_account_mutation(
            "upsert_user",
            payload["username"],
            payload["role"],
            payload["password"],
            payload["full_name"],
        )
        if not res.get("ok"):
            send_msg(token, chat_id, f"[LỖI TÀI KHOẢN] {res.get('error', 'Lỗi không xác định')}")
            return
        r_label = VALID_ROLES.get(res["role"], res["role"])
        heading = "[ĐÃ TẠO TÀI KHOẢN MỚI]" if res.get("mode") == "created" else "[ĐÃ CẬP NHẬT TÀI KHOẢN VÀ MẬT KHẨU]"
        send_msg(
            token,
            chat_id,
            f"{heading}\n"
            f"- Tên đăng nhập: {res['username']}\n"
            f"- Họ và tên: {res.get('fullName', '')}\n"
            f"- Vai trò: {r_label} ({res['role']})\n"
            "- Mật khẩu đã được băm bcrypt an toàn (tin nhắn gốc chứa mật khẩu đã được xóa khỏi chat).",
        )
        return

    if kind == "stop_web":
        set_flag_file(STOPPED_FLAG_PATH)
        send_msg(token, chat_id, "Đang tạm dừng cụm dịch vụ Web PUC (Bot giám sát vẫn hoạt động để chờ lệnh bật lại)...")
        rc, _, err = run_compose(["stop", "nginx", "frontend", "backend"], timeout=60)
        if rc != 0:
            send_msg(token, chat_id, f"[LỖI DỪNG DỊCH VỤ] {sanitize_output(err, 600)}")
            return
        send_msg(
            token,
            chat_id,
            "[ĐÃ TẮT DỊCH VỤ WEB PUC]\n"
            "Các container nginx, frontend, backend đã dừng hoàn toàn.\n"
            "Bot trên VPS vẫn đang trực tuyến; gửi /start_web bất cứ lúc nào để bật lại hệ thống.",
        )
        return

    if kind == "restart_docker":
        target = payload.get("target", "")
        clear_flag_file(STOPPED_FLAG_PATH)
        set_flag_file(DEPLOY_LOCK_PATH)
        try:
            if not target or target == "all":
                send_msg(token, chat_id, "Đang khởi động lại toàn bộ cụm container Docker PUC, vui lòng đợi khoảng 15-30 giây...")
                rc, _, err = run_compose(["up", "-d", "--force-recreate"], timeout=150)
                if rc != 0:
                    rc, _, err = run_compose(["restart"], timeout=120)
                if rc != 0:
                    send_msg(token, chat_id, f"[LỖI KHỞI ĐỘNG LẠI] {sanitize_output(err, 600)}")
                    return
                run_compose(["restart", "nginx"], timeout=30)
            else:
                cname = CONTAINER_MAP.get(target, target)
                send_msg(token, chat_id, f"Đang khởi động lại container {cname}...")
                rc, _, err = run_cmd(["/usr/bin/docker", "restart", cname], timeout=60)
                if rc != 0:
                    send_msg(token, chat_id, f"[LỖI KHỞI ĐỘNG LẠI {cname}] {sanitize_output(err, 600)}")
                    return
            ok, detail = wait_for_api_ready(45)
            send_msg(
                token,
                chat_id,
                "[KHỞI ĐỘNG LẠI DỊCH VỤ HOÀN TẤT]\n"
                f"- Phạm vi: {'Toàn bộ cụm Docker' if not target or target == 'all' else CONTAINER_MAP.get(target, target)}\n"
                f"- Phản hồi API: {detail if ok else 'Đang nạp (' + detail + ')'}",
            )
        finally:
            clear_flag_file(DEPLOY_LOCK_PATH)
        return

    if kind == "reboot_vps":
        clear_flag_file(STOPPED_FLAG_PATH)
        set_flag_file(REBOOTED_FLAG_PATH)
        send_msg(
            token,
            chat_id,
            "[ĐANG KHỞI ĐỘNG LẠI MÁY CHỦ VPS]\n"
            "Hệ điều hành VPS đang reboot. Bot sẽ tự động gửi tin nhắn thông báo ngay khi máy chủ khởi động xong (khoảng 30-60 giây).",
        )
        for cmd_candidate in (["/sbin/reboot"], ["/usr/sbin/reboot"], ["/bin/systemctl", "reboot"]):
            rc, _, err = run_priv_cmd(cmd_candidate, timeout=10)
            if rc == 0:
                return
        clear_flag_file(REBOOTED_FLAG_PATH)
        send_msg(
            token,
            chat_id,
            "[CHƯA ĐỦ QUYỀN REBOOT HỆ ĐIỀU HÀNH]\n"
            "Vui lòng chạy lại một lần lệnh `sudo ./scripts/setup-tg-bot.sh` trên VPS để cấp quyền reboot không mật khẩu cho Bot (trong khi chờ, bạn vẫn dùng được /restart để khởi động lại toàn bộ Docker).",
        )
        return

    if kind == "sync_supabase":
        supabase_url = resolve_supabase_url()
        if not supabase_url:
            send_msg(
                token,
                chat_id,
                "[CHƯA CÓ CHUỖI KẾT NỐI SUPABASE]\n"
                "Gửi lệnh: `/set_supabase postgresql://...` (tin nhắn sẽ được tự động xóa ngay sau khi lưu) rồi chạy lại /sync.",
            )
            return
        with bg_lock:
            if sync_running:
                send_msg(token, chat_id, "Hiện đang có một tiến trình đồng bộ Supabase đang chạy, vui lòng đợi hoàn tất.")
                return
            sync_running = True
        send_msg(
            token,
            chat_id,
            "[BẮT ĐẦU ĐỒNG BỘ TỪ SUPABASE SANG VPS]\n"
            "Hệ thống đang tự tạo bản sao lưu dự phòng CSDL VPS, sau đó tải toàn bộ bảng và kho ảnh, video từ Supabase sang puc-db. Quá trình mất khoảng 1-3 phút, Bot sẽ nhắn kết quả ngay khi xong...",
        )
        t = threading.Thread(
            target=run_supabase_sync_worker,
            args=(token, chat_id, supabase_url),
            daemon=True,
        )
        t.start()
        return


def handle_help():
    return "\n".join([
        "[DANH SÁCH LỆNH QUẢN TRỊ MÁY CHỦ PUC]",
        "1. Giám sát và tra cứu:",
        "/status - Sức khỏe CPU, RAM, ổ đĩa, API và bản sao lưu",
        "/docker - Trạng thái và mức RAM các container",
        "/db - Số liệu bản ghi thực tế trong CSDL",
        "/qr - Xem các yêu cầu mở hồ sơ QR đang chờ duyệt",
        "/ssl - Kiểm tra thời hạn chứng chỉ bảo mật HTTPS",
        "/security - Trạng thái tường lửa UFW và IP bị Fail2Ban khóa",
        "/logs - Xem 15 dòng log backend (hoặc /logs nginx, /logs frontend, /logs db)",
        "",
        "2. Phân quyền và tài khoản:",
        "/roles - Xem danh sách mã vai trò và tài khoản cán bộ hiện có",
        "/resetpass <sđt> <mật_khẩu_mới> - Đặt lại mật khẩu tài khoản hiện có (tự xóa tin nhắn mật khẩu)",
        "/role <sđt> <vai_trò> - Đổi vai trò và mở khóa tài khoản nghiệp vụ",
        "/adduser <sđt> <vai_trò> <mật_khẩu> <họ_tên> - Tạo mới hoặc cập nhật tài khoản nghiệp vụ (tự xóa tin nhắn mật khẩu)",
        "",
        "3. Điều khiển nguồn và đồng bộ CSDL:",
        "/backup - Sao lưu CSDL ngay lập tức",
        "/sync - Đồng bộ toàn bộ dữ liệu và ảnh từ Supabase sang VPS",
        "/set_supabase <url> - Lưu chuỗi kết nối Supabase an toàn (tự xóa tin nhắn)",
        "/restart - Khởi động lại toàn bộ cụm Docker (hoặc /restart backend|frontend|nginx|db)",
        "/stop_web - Tạm tắt ứng dụng Web từ xa (Bot vẫn sống để bật lại)",
        "/start_web - Bật lại ứng dụng Web sau khi tạm tắt",
        "/reboot - Khởi động lại toàn bộ hệ điều hành máy chủ VPS",
        "/confirm <mã> - Xác nhận thực thi thao tác nhạy cảm",
        "/cancel - Hủy thao tác đang chờ xác nhận",
    ])


def register_menu(token):
    commands = [
        {"command": "status", "description": "Kiểm tra sức khỏe tổng quan máy chủ"},
        {"command": "docker", "description": "Xem trạng thái và RAM các container"},
        {"command": "db", "description": "Thống kê dữ liệu thực tế trong CSDL"},
        {"command": "roles", "description": "Xem mã vai trò và danh sách cán bộ"},
        {"command": "resetpass", "description": "Đặt lại MK: /resetpass <sđt> <mk_mới>"},
        {"command": "role", "description": "Đổi vai trò: /role <sđt> <vai_trò>"},
        {"command": "adduser", "description": "Tạo/đặt lại TK: /adduser <sđt> <role> <mk> <tên>"},
        {"command": "sync", "description": "Đồng bộ dữ liệu từ Supabase sang VPS"},
        {"command": "backup", "description": "Sao lưu CSDL ngay lập tức"},
        {"command": "restart", "description": "Khởi động lại cụm dịch vụ Docker"},
        {"command": "stop_web", "description": "Tạm tắt Web từ xa (giữ Bot sống)"},
        {"command": "start_web", "description": "Bật lại Web sau khi tạm tắt"},
        {"command": "reboot", "description": "Khởi động lại hệ điều hành VPS"},
        {"command": "qr", "description": "Xem yêu cầu mở hồ sơ QR chờ duyệt"},
        {"command": "ssl", "description": "Kiểm tra thời hạn chứng chỉ HTTPS"},
        {"command": "security", "description": "Kiểm tra tường lửa UFW và Fail2Ban"},
        {"command": "logs", "description": "Xem log mới nhất (backend, nginx, frontend, db)"},
        {"command": "help", "description": "Danh sách toàn bộ lệnh điều khiển"},
    ]
    try:
        tg_call(token, "setMyCommands", {"commands": commands}, timeout=15)
    except Exception:
        pass


def fetch_max_qr_request_id():
    rc, out, _ = query_psql(
        "SELECT CASE WHEN to_regclass('public.trace_access_requests') IS NOT NULL "
        "THEN COALESCE((SELECT max(id) FROM trace_access_requests), 0) ELSE 0 END;"
    )
    if rc == 0 and out.strip().isdigit():
        return int(out.strip())
    return None


def fetch_new_qr_requests(after_id):
    sql = f"""
    SELECT
      id,
      request_code,
      replace(requester_name, '|', '/'),
      replace(organization, '|', '/'),
      contact_phone,
      COALESCE(resolved_lot_code, scanned_code)
    FROM trace_access_requests
    WHERE id > {int(after_id)} AND status = 'pending'
    ORDER BY id ASC
    LIMIT 5;
    """
    rc, out, _ = query_psql(sql)
    if rc != 0 or not out.strip():
        return []
    rows = []
    for line in out.splitlines():
        parts = line.split("|")
        if len(parts) >= 6 and parts[0].isdigit():
            rows.append({
                "id": int(parts[0]),
                "code": parts[1],
                "name": parts[2],
                "org": parts[3],
                "phone": parts[4],
                "target": parts[5],
            })
    return rows


def notify_deploy_cli(state):
    conf = load_tg_conf()
    token = conf.get("TG_BOT_TOKEN", "")
    chat_id = str(conf.get("TG_CHAT_ID", ""))
    if not token or not chat_id:
        return 0
    if state == "ok":
        clear_flag_file(STOPPED_FLAG_PATH)
    rev = get_git_revision()
    host = socket.gethostname()
    if state == "ok":
        send_msg(
            token,
            chat_id,
            f"[PUC Deploy thành công] Máy chủ {host} đã cập nhật phiên bản mới: {rev}",
        )
    else:
        send_msg(
            token,
            chat_id,
            f"[CẢNH BÁO DEPLOY] Triển khai phiên bản {rev} trên máy chủ {host} thất bại. Vui lòng kiểm tra GitHub Actions!",
        )
    return 0


def main():
    if len(sys.argv) >= 3 and sys.argv[1] == "--notify-deploy":
        sys.exit(notify_deploy_cli(sys.argv[2]))

    conf = load_tg_conf()
    token = conf.get("TG_BOT_TOKEN", "")
    allowed_chat = str(conf.get("TG_CHAT_ID", "")).strip()
    allow_group_chat = conf.get("TG_ALLOW_GROUP_CHAT", "").strip() == "1"
    allow_priv_provision = conf.get("TG_ALLOW_PRIVILEGED_PROVISION", "").strip() == "1"
    allowed_user_ids = {
        s.strip()
        for s in conf.get("TG_ADMIN_USER_IDS", "").split(",")
        if s.strip()
    }
    if not token or not allowed_chat:
        raise RuntimeError("Thiếu TG_BOT_TOKEN hoặc TG_CHAT_ID trong .env.telegram")

    boot_mtime = os.path.getmtime(SCRIPT_PATH)
    register_menu(token)

    offset = 0
    try:
        init = tg_call(token, "getUpdates", {"offset": -1, "timeout": 0}, timeout=15)
        items = init.get("result") or []
        if items:
            offset = int(items[-1]["update_id"]) + 1
    except Exception:
        pass

    rev = get_git_revision()
    if os.path.exists(REBOOTED_FLAG_PATH):
        clear_flag_file(REBOOTED_FLAG_PATH)
        ok_boot, boot_api = wait_for_api_ready(30)
        send_msg(
            token,
            allowed_chat,
            f"[KHỞI ĐỘNG LẠI VPS HOÀN TẤT]\nMáy chủ đã trực tuyến trở lại (phiên bản {rev}).\n- Phản hồi API: {boot_api if ok_boot else 'Đang nạp (' + boot_api + ')'}",
        )
    else:
        send_msg(
            token,
            allowed_chat,
            f"[PUC Bot] Trợ lý quản trị máy chủ đã sẵn sàng (phiên bản {rev}). Gửi /help để xem các lệnh điều khiển.",
        )

    pending_confirm = None
    fail_streak = 0
    api_down_alerted = False
    last_check_ts = 0.0
    last_disk_warn_ts = 0.0
    last_ssl_warn_ts = 0.0
    last_qr_id = fetch_max_qr_request_id()

    while True:
        # Tự động thoát để systemd nạp lại mã nguồn mới ngay khi git pull/reset cập nhật tệp này
        try:
            if os.path.getmtime(SCRIPT_PATH) != boot_mtime:
                sys.exit(0)
        except SystemExit:
            raise
        except Exception:
            pass

        if pending_confirm and time.time() > pending_confirm["expires_at"]:
            pending_confirm = None

        try:
            res = tg_call(token, "getUpdates", {"offset": offset, "timeout": 25}, timeout=35)
            for upd in res.get("result") or []:
                offset = int(upd["update_id"]) + 1
                msg = upd.get("message") or {}
                chat_obj = msg.get("chat") or {}
                chat_id = str(chat_obj.get("id", ""))
                if chat_id != allowed_chat:
                    continue
                chat_type = str(chat_obj.get("type", ""))
                if not allow_group_chat and chat_type and chat_type != "private":
                    continue
                sender_id = str((msg.get("from") or {}).get("id", ""))
                if allowed_user_ids and sender_id not in allowed_user_ids:
                    continue
                msg_id = msg.get("message_id")
                text = (msg.get("text") or "").strip()
                if not text.startswith("/"):
                    continue
                parts = text.split()
                cmd = parts[0].split("@")[0].lower()
                arg = parts[1].lower() if len(parts) > 1 else ""

                # Xóa ngay lập tức các tin nhắn chứa mật khẩu hoặc chuỗi kết nối bí mật khỏi lịch sử chat Telegram
                if cmd in ("/adduser", "/resetpass", "/set_supabase"):
                    delete_msg(token, allowed_chat, msg_id)

                if cmd in ("/start", "/help"):
                    send_msg(token, allowed_chat, handle_help())
                elif cmd == "/status":
                    send_msg(token, allowed_chat, handle_status())
                elif cmd == "/docker":
                    send_msg(token, allowed_chat, handle_docker())
                elif cmd == "/db":
                    send_msg(token, allowed_chat, handle_db())
                elif cmd == "/roles":
                    send_msg(token, allowed_chat, handle_roles())
                elif cmd == "/qr":
                    send_msg(token, allowed_chat, handle_qr())
                elif cmd == "/ssl":
                    send_msg(token, allowed_chat, handle_ssl())
                elif cmd == "/security":
                    send_msg(token, allowed_chat, handle_security())
                elif cmd == "/logs":
                    send_msg(token, allowed_chat, handle_logs(arg))
                elif cmd == "/backup":
                    send_msg(token, allowed_chat, "Đang tiến hành sao lưu CSDL theo yêu cầu, vui lòng đợi vài giây...")
                    rc, _, err = run_cmd(["/bin/bash", BACKUP_SCRIPT], timeout=180)
                    if rc != 0:
                        send_msg(token, allowed_chat, f"[LỖI SAO LƯU] Mã lỗi {rc}: {sanitize_output(err, 500)}")
                elif cmd in ("/start_web", "/start_app", "/up"):
                    send_msg(token, allowed_chat, "Đang bật lại cụm dịch vụ Web PUC, vui lòng đợi ít giây...")
                    send_msg(token, allowed_chat, handle_start_web())
                elif cmd in ("/stop_web", "/stop"):
                    pending_confirm, prompt = make_pending_confirmation(
                        "stop_web",
                        "Tạm dừng toàn bộ dịch vụ Web PUC (nginx, frontend, backend)",
                        {},
                    )
                    send_msg(token, allowed_chat, prompt)
                elif cmd == "/restart":
                    if arg and arg != "all" and arg not in CONTAINER_MAP:
                        send_msg(
                            token,
                            allowed_chat,
                            "Tham số không hợp lệ. Dùng `/restart` (toàn bộ) hoặc `/restart backend|frontend|nginx|db|certbot`.",
                        )
                        continue
                    scope_txt = "toàn bộ cụm Docker PUC" if not arg or arg == "all" else f"container {CONTAINER_MAP[arg]}"
                    pending_confirm, prompt = make_pending_confirmation(
                        "restart_docker",
                        f"Khởi động lại {scope_txt}",
                        {"target": arg},
                    )
                    send_msg(token, allowed_chat, prompt)
                elif cmd == "/reboot":
                    pending_confirm, prompt = make_pending_confirmation(
                        "reboot_vps",
                        "Khởi động lại toàn bộ hệ điều hành máy chủ VPS (gián đoạn khoảng 30-60 giây)",
                        {},
                    )
                    send_msg(token, allowed_chat, prompt)
                elif cmd == "/set_supabase":
                    raw_url = text.split(None, 1)[1].strip() if len(parts) > 1 else ""
                    raw_url = re.sub(r"^SUPABASE_DATABASE_URL=", "", raw_url).strip().strip('"').strip("'")
                    if not re.match(r"^postgres(?:ql)?://\S+$", raw_url, re.IGNORECASE):
                        send_msg(
                            token,
                            allowed_chat,
                            "Cú pháp: /set_supabase postgresql://postgres.<id>:<mật_khẩu>@aws-0-...pooler.supabase.com:5432/postgres\n(Tin nhắn vừa gửi đã được xóa tự động).",
                        )
                        continue
                    upsert_kv_file(TG_ENV_PATH, "SUPABASE_DATABASE_URL", raw_url)
                    send_msg(
                        token,
                        allowed_chat,
                        "[ĐÃ LƯU KẾT NỐI SUPABASE AN TOÀN]\n"
                        "Chuỗi kết nối đã được ghi vào .env.telegram (quyền 600) và tin nhắn gốc đã xóa khỏi lịch sử chat. Bạn có thể gửi /sync bất cứ lúc nào để đồng bộ.",
                    )
                elif cmd == "/sync":
                    if not resolve_supabase_url():
                        send_msg(
                            token,
                            allowed_chat,
                            "[CHƯA CẤU HÌNH SUPABASE_DATABASE_URL]\n"
                            "Hãy gửi một lần lệnh:\n"
                            "/set_supabase postgresql://postgres.<id>:<mật_khẩu>@aws-0-...pooler.supabase.com:5432/postgres\n"
                            "(Bot sẽ tự xóa tin nhắn chứa mật khẩu ngay lập tức), sau đó gửi lại /sync.",
                        )
                        continue
                    pending_confirm, prompt = make_pending_confirmation(
                        "sync_supabase",
                        "Sao lưu CSDL VPS hiện tại và đồng bộ toàn bộ dữ liệu, ảnh, video từ Supabase sang VPS",
                        {},
                    )
                    send_msg(token, allowed_chat, prompt)
                elif cmd == "/role":
                    if len(parts) < 3:
                        send_msg(
                            token,
                            allowed_chat,
                            "Cú pháp: /role <số_điện_thoại> <mã_vai_trò>\nVí dụ: /role 0868060594 support_specialist\n(Gửi /roles để xem danh sách mã vai trò).",
                        )
                        continue
                    u_name = parts[1].strip()
                    r_key = normalize_role(parts[2])
                    if not re.match(r"^[A-Za-z0-9_.-]{3,64}$", u_name):
                        send_msg(token, allowed_chat, "Tên đăng nhập không hợp lệ (3-64 ký tự chữ, số).")
                        continue
                    if not r_key:
                        send_msg(
                            token,
                            allowed_chat,
                            f"Mã vai trò '{parts[2]}' không hợp lệ. Gửi /roles để xem danh sách vai trò hỗ trợ.",
                        )
                        continue
                    if r_key in RESTRICTED_BOT_ROLES and not allow_priv_provision:
                        send_msg(
                            token,
                            allowed_chat,
                            "Vì lý do an toàn phân quyền, Bot không cấp mới hoặc nâng quyền lên nhóm Lãnh đạo, Quản trị tối cao (admin, htx_head, htx_deputy). Để đặt lại mật khẩu tài khoản hiện có, hãy dùng lệnh /resetpass <số_điện_thoại> <mật_khẩu_mới>.",
                        )
                        continue
                    r_label = VALID_ROLES[r_key]
                    pending_confirm, prompt = make_pending_confirmation(
                        "set_role",
                        f"Đổi vai trò tài khoản {u_name} thành {r_label} ({r_key})",
                        {"username": u_name, "role": r_key},
                    )
                    send_msg(token, allowed_chat, prompt)
                elif cmd == "/resetpass":
                    sub_parts = text.split(None, 2)
                    if len(sub_parts) < 3:
                        send_msg(
                            token,
                            allowed_chat,
                            "Cú pháp: /resetpass <số_điện_thoại> <mật_khẩu_mới>\n"
                            "Ví dụ: /resetpass 0868060594 MatKhauMoiAnToan\n"
                            "(Tin nhắn chứa mật khẩu sẽ tự động được xóa ngay lập tức).",
                        )
                        continue
                    u_name = sub_parts[1].strip()
                    pw_val = sub_parts[2].strip()
                    if not re.match(r"^[A-Za-z0-9_.-]{3,64}$", u_name):
                        send_msg(token, allowed_chat, "Tên đăng nhập không hợp lệ (3-64 ký tự chữ, số).")
                        continue
                    if not pw_val or len(pw_val.encode("utf-8")) > 72:
                        send_msg(token, allowed_chat, "Mật khẩu phải từ 1 đến 72 byte UTF-8.")
                        continue
                    pending_confirm, prompt = make_pending_confirmation(
                        "reset_password",
                        f"Đặt lại mật khẩu cho tài khoản {u_name} [tin nhắn gốc chứa mật khẩu đã xóa]",
                        {
                            "username": u_name,
                            "password": pw_val,
                        },
                    )
                    send_msg(token, allowed_chat, prompt)
                elif cmd == "/adduser":
                    sub_parts = text.split(None, 4)
                    if len(sub_parts) < 4:
                        send_msg(
                            token,
                            allowed_chat,
                            "Cú pháp: /adduser <số_điện_thoại> <mã_vai_trò> <mật_khẩu> [họ_và_tên]\n"
                            "Ví dụ: /adduser 0868060594 support_specialist MatKhauMoi Đặng Xuân Thắng\n"
                            "(Gửi /roles để xem các mã vai trò).",
                        )
                        continue
                    u_name = sub_parts[1].strip()
                    r_key = normalize_role(sub_parts[2])
                    pw_val = sub_parts[3]
                    full_name = sub_parts[4].strip() if len(sub_parts) >= 5 else ""
                    if not re.match(r"^[A-Za-z0-9_.-]{3,64}$", u_name):
                        send_msg(token, allowed_chat, "Tên đăng nhập không hợp lệ (3-64 ký tự chữ, số).")
                        continue
                    if not r_key:
                        send_msg(
                            token,
                            allowed_chat,
                            f"Mã vai trò '{sub_parts[2]}' không hợp lệ. Gửi /roles để xem danh sách vai trò hỗ trợ.",
                        )
                        continue
                    if r_key in RESTRICTED_BOT_ROLES and not allow_priv_provision:
                        send_msg(
                            token,
                            allowed_chat,
                            "Vì lý do an toàn phân quyền, Bot không cấp mới hoặc nâng quyền lên nhóm Lãnh đạo, Quản trị tối cao (admin, htx_head, htx_deputy). Để đặt lại mật khẩu tài khoản hiện có, hãy dùng lệnh /resetpass <số_điện_thoại> <mật_khẩu_mới>.",
                        )
                        continue
                    if len(pw_val.encode("utf-8")) > 72:
                        send_msg(token, allowed_chat, "Mật khẩu không được vượt quá 72 byte UTF-8.")
                        continue
                    r_label = VALID_ROLES[r_key]
                    disp_name = f" ({full_name})" if full_name else ""
                    pending_confirm, prompt = make_pending_confirmation(
                        "upsert_user",
                        f"Tạo mới hoặc cập nhật mật khẩu tài khoản {u_name}{disp_name} với vai trò {r_label} ({r_key}) [tin nhắn gốc chứa mật khẩu đã xóa]",
                        {
                            "username": u_name,
                            "role": r_key,
                            "password": pw_val,
                            "full_name": full_name,
                        },
                    )
                    send_msg(token, allowed_chat, prompt)
                elif cmd == "/confirm":
                    if not pending_confirm or time.time() > pending_confirm["expires_at"]:
                        pending_confirm = None
                        send_msg(token, allowed_chat, "Hiện không có thao tác nào đang chờ xác nhận (hoặc mã đã hết hạn 90 giây).")
                        continue
                    if arg != pending_confirm["code"]:
                        pending_confirm["attempts"] = int(pending_confirm.get("attempts", 0)) + 1
                        remaining = MAX_CONFIRM_ATTEMPTS - pending_confirm["attempts"]
                        if remaining <= 0:
                            pending_confirm = None
                            send_msg(token, allowed_chat, "Đã hủy thao tác chờ xác nhận do nhập sai mã quá số lần quy định.")
                        else:
                            send_msg(token, allowed_chat, f"Mã xác nhận không khớp (còn {remaining} lần thử). Vui lòng kiểm tra lại hoặc gửi /cancel.")
                        continue
                    confirmed = pending_confirm
                    pending_confirm = None
                    execute_confirmed_action(token, allowed_chat, confirmed)
                elif cmd == "/cancel":
                    if pending_confirm:
                        summary = pending_confirm["summary"]
                        pending_confirm = None
                        send_msg(token, allowed_chat, f"Đã hủy thao tác: {summary}")
                    else:
                        send_msg(token, allowed_chat, "Hiện không có thao tác nào đang chờ xác nhận.")
                else:
                    send_msg(token, allowed_chat, "Lệnh không hợp lệ. Gửi /help để xem danh sách lệnh.")
        except Exception:
            time.sleep(5)

        now = time.time()
        if now - last_check_ts >= 60:
            last_check_ts = now

            # 1. Theo dõi sức khỏe API (tạm hoãn nếu đang deploy/sync hoặc đang chủ động tắt web qua /stop_web)
            if not is_deploying_now():
                ok, detail = check_api_health()
                if ok and is_stopped_by_bot():
                    clear_flag_file(STOPPED_FLAG_PATH)
                if is_stopped_by_bot():
                    fail_streak = 0
                    api_down_alerted = False
                elif not ok:
                    fail_streak += 1
                    if fail_streak >= 3 and not api_down_alerted:
                        api_down_alerted = True
                        send_msg(
                            token,
                            allowed_chat,
                            f"[CẢNH BÁO KHẨN] API máy chủ PUC không phản hồi liên tiếp 3 phút ({detail}). Gửi /docker hoặc /logs để kiểm tra ngay!",
                        )
                else:
                    if api_down_alerted:
                        api_down_alerted = False
                        send_msg(token, allowed_chat, "[PHỤC HỒI] Dịch vụ API máy chủ PUC đã hoạt động bình thường trở lại.")
                    fail_streak = 0

            # 2. Cảnh báo dung lượng ổ cứng khi vượt 85%
            try:
                _, d_tot, d_free, d_pct = read_disk()
                if d_pct >= 85.0 and (now - last_disk_warn_ts >= 21600):
                    last_disk_warn_ts = now
                    send_msg(
                        token,
                        allowed_chat,
                        f"[CẢNH BÁO Ổ ĐĨA] Ổ cứng VPS đã đầy {d_pct:.0f}% (chỉ còn trống {d_free:.1f} GB / {d_tot:.1f} GB).",
                    )
            except Exception:
                pass

            # 3. Cảnh báo chứng chỉ SSL sắp hết hạn (<= 14 ngày)
            if now - last_ssl_warn_ts >= 86400:
                domain, days_left, exp_str = inspect_ssl_cert()
                if days_left is not None and days_left <= 14:
                    last_ssl_warn_ts = now
                    send_msg(
                        token,
                        allowed_chat,
                        f"[CẢNH BÁO SSL] Chứng chỉ HTTPS của {domain} chỉ còn {days_left} ngày (hết hạn {exp_str}).",
                    )

            # 4. Báo tin tức thì khi có đoàn kiểm tra gửi yêu cầu mở hồ sơ QR mới ngoài thực địa
            if not is_stopped_by_bot() and not is_deploying_now():
                if last_qr_id is None:
                    last_qr_id = fetch_max_qr_request_id()
                else:
                    for item in fetch_new_qr_requests(last_qr_id):
                        last_qr_id = max(last_qr_id, item["id"])
                        send_msg(
                            token,
                            allowed_chat,
                            f"[YÊU CẦU MỞ QR MỚI] Mã {item['code']} từ {item['name']} ({item['org']}, SĐT: {item['phone']}) cho hồ sơ {item['target']}. Gửi /qr để xem danh sách chờ duyệt.",
                        )


if __name__ == "__main__":
    main()
