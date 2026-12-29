#!/usr/bin/env bash
# Kiểm tra toàn diện chống xung đột Git, Migration CSDL, Docker, Nginx và Script vận hành trước khi đẩy lên VPS (/opt/puc).
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

FAIL_COUNT=0
WARN_COUNT=0

pass() {
  printf '[OK] %s\n' "$1"
}

warn() {
  WARN_COUNT=$((WARN_COUNT + 1))
  printf '[WARN] %s\n' "$1"
}

fail() {
  FAIL_COUNT=$((FAIL_COUNT + 1))
  printf '[FAIL] %s\n' "$1" >&2
}

printf '=== KIEM TRA CHONG XUNG DOT TRIEN KHAI VPS (/opt/puc) ===\n'

# ------------------------------------------------------------------------------
# 1. Dong bo origin/main, dau vet conflict Git va an toan tep nhay cam
# ------------------------------------------------------------------------------
if timeout 8 git fetch origin main --quiet 2>/dev/null; then
  pass "Da cap nhat tham chieu origin/main moi nhat tu GitHub"
else
  warn "Khong the ket noi mang toi GitHub luc nay; doi chieu theo origin/main da luu cuc bo"
fi

if git rev-parse --verify origin/main >/dev/null 2>&1; then
  read -r BEHIND AHEAD < <(git rev-list --left-right --count origin/main...HEAD)
  if [ "${BEHIND:-0}" -gt 0 ]; then
    if git merge-tree --write-tree origin/main HEAD >/dev/null 2>&1; then
      UPSTREAM_FILES="$(git diff --name-only HEAD..origin/main || true)"
      LOCAL_DIRTY_FILES="$( { git diff --name-only; git diff --cached --name-only; } | sort -u || true )"
      OVERLAP="$(comm -12 <(printf '%s\n' "$UPSTREAM_FILES" | sed '/^$/d' | sort -u) <(printf '%s\n' "$LOCAL_DIRTY_FILES" | sed '/^$/d' | sort -u) || true)"
      if [ -n "$OVERLAP" ]; then
        fail "origin/main co thay doi moi trung voi tep dang sua cuc bo (nguy co xung dot khi pull/rebase): $(printf '%s' "$OVERLAP" | tr '\n' ' ')"
      else
        warn "Nhanh cuc bo dang cham hon origin/main ${BEHIND} commit (khong trung tep dang sua; nho git pull --rebase truoc khi push)"
      fi
    else
      fail "Phat hien xung dot merge truc tiep giua origin/main va HEAD (git merge-tree bao conflict)"
    fi
  else
    pass "Nhanh cuc bo khong bi lech sau origin/main (ahead=${AHEAD:-0}, behind=0)"
  fi
fi

CONFLICT_MARKERS="$(git grep -nE '^(<{7} |={7}$|>{7} )' -- . ':!scripts/check-vps-conflicts.sh' ':!.agents/skills/vps-conflict-check/*' 2>/dev/null || true)"
if [ -n "$CONFLICT_MARKERS" ]; then
  fail "Phat hien dau conflict Git chua giai quyet:\n$CONFLICT_MARKERS"
else
  pass "Khong co dau conflict Git (<<<<<<< / ======= / >>>>>>>) trong kho ma"
fi

FORBIDDEN_STAGED="$(
  { git diff --cached --name-only; git ls-files --others --exclude-standard; } |
    grep -vE '(^|/)\.env\.(example|prod\.example)$' |
    grep -E '(^|/)\.env($|\.)|\.(pem|key|crt|p12|pfx|dump|sql\.gz|docx|xlsx)$|^(Data_PUC|data_PUC|uiux|uploads|\.local-db|backups)/|(^|/)(dist|\.next|\.next-dev)/' || true
)"
if [ -n "$FORBIDDEN_STAGED" ]; then
  fail "Phat hien tep nhay cam hoac tep cuc bo khong duoc phep dua len Git/VPS: $(printf '%s' "$FORBIDDEN_STAGED" | tr '\n' ' ')"
else
  pass "Khong co tep nhay cam (.env, khoa bi mat, du lieu cuc bo) lot vao danh sach Git"
fi

# ------------------------------------------------------------------------------
# 2. Tinh bat bien cua SQL Migration tren PostgreSQL VPS & dang ky TABLE_TO_TAGS
# ------------------------------------------------------------------------------
if PYTHONDONTWRITEBYTECODE=1 python3 - "$ROOT_DIR" <<'PY'
import os
import re
import subprocess
import sys

root = sys.argv[1]
mig_dir = os.path.join(root, "backend", "db", "migrations")
cache_file = os.path.join(root, "backend", "src", "common", "cache", "app-cache.service.ts")
failures = []

has_origin = subprocess.run(
    ["git", "-C", root, "rev-parse", "--verify", "origin/main"],
    stdout=subprocess.DEVNULL,
    stderr=subprocess.DEVNULL,
).returncode == 0

origin_migs = set()
max_origin_num = 0
if has_origin:
    res = subprocess.run(
        ["git", "-C", root, "ls-tree", "--name-only", "origin/main", "backend/db/migrations/"],
        capture_output=True,
        text=True,
        check=False,
    )
    for line in res.stdout.splitlines():
        base = os.path.basename(line.strip())
        if base.endswith(".sql"):
            origin_migs.add(base)
            m = re.match(r"^(\d+)_", base)
            if m:
                max_origin_num = max(max_origin_num, int(m.group(1)))

    diff_res = subprocess.run(
        ["git", "-C", root, "diff", "--name-status", "origin/main", "--", "backend/db/migrations/"],
        capture_output=True,
        text=True,
        check=False,
    )
    for line in diff_res.stdout.splitlines():
        parts = line.split("\t")
        if not parts:
            continue
        status = parts[0]
        fname = os.path.basename(parts[1]) if len(parts) > 1 else ""
        if not status.startswith("A"):
            failures.append(
                f"Migration da ton tai tren origin/main bi sua/xoa/doi ten ({status} {fname}). "
                "Tren VPS bang schema_migrations khong chay lai file cu -> bat buoc tao migration moi."
            )

local_migs = sorted(f for f in os.listdir(mig_dir) if f.endswith(".sql"))
prefix_map = {}
for f in local_migs:
    m = re.match(r"^(\d+)_", f)
    if not m:
        failures.append(f"Ten migration khong dung dinh dang NNN_ten_mo_ta.sql: {f}")
        continue
    num = int(m.group(1))
    prefix_map.setdefault(num, []).append(f)

for num, files in sorted(prefix_map.items()):
    if len(files) > 1:
        # Cho phep duy nhat cap lich su 028 da chay tren production, chan moi trung lap moi
        if not (num == 28 and set(files).issubset(origin_migs)):
            failures.append(f"Trung so thu tu migration {num:03d}: {', '.join(files)}")
    for f in files:
        if has_origin and f not in origin_migs and num <= max_origin_num:
            failures.append(
                f"Migration moi {f} co so thu tu ({num:03d}) <= moc cao nhat tren origin/main ({max_origin_num:03d})"
            )

cache_src = open(cache_file, "r", encoding="utf-8").read() if os.path.exists(cache_file) else ""
for f in local_migs:
    if has_origin and f in origin_migs:
        continue
    full_path = os.path.join(mig_dir, f)
    raw = open(full_path, "rb").read()
    if raw.startswith(b"\xef\xbb\xbf"):
        failures.append(f"Migration moi {f} chua UTF-8 BOM gay loi trinh phan tich SQL")
    if b"\r\n" in raw:
        failures.append(f"Migration moi {f} chua ky tu xuong dong CRLF")
    sql_text = raw.decode("utf-8", errors="replace")
    for tbl_match in re.finditer(
        r"CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:public\.)?([a-zA-Z0-9_]+)",
        sql_text,
        flags=re.IGNORECASE,
    ):
        tbl = tbl_match.group(1).lower()
        if tbl != "schema_migrations" and not re.search(rf"\b{re.escape(tbl)}\s*:", cache_src):
            failures.append(
                f"Bang moi '{tbl}' trong {f} chua duoc dang ky vao TABLE_TO_TAGS (backend/src/common/cache/app-cache.service.ts)"
            )

if failures:
    for msg in failures:
        print(f"  - {msg}", file=sys.stderr)
    sys.exit(1)
PY
then
  pass "SQL Migrations an toan cho PostgreSQL tren VPS (khong sua file cu, khong trung so thu tu, khop TABLE_TO_TAGS)"
else
  fail "Phat hien loi SQL Migration co nguy co gay xung dot tren PostgreSQL VPS"
fi

# ------------------------------------------------------------------------------
# 3. Dong bo Dockerfiles, package-lock.json (npm ci), Stage-2 Next.js & Case-Sensitive Imports
# ------------------------------------------------------------------------------
if PYTHONDONTWRITEBYTECODE=1 python3 - "$ROOT_DIR" <<'PY'
import json
import os
import re
import subprocess
import sys

root = sys.argv[1]
failures = []

# 3.1 Kiem tra phien ban Node giua .nvmrc va hai Dockerfile
nvmrc_path = os.path.join(root, ".nvmrc")
if os.path.exists(nvmrc_path):
    node_version = open(nvmrc_path, encoding="utf-8").read().strip().lstrip("v")
    for rel_df in ("backend/Dockerfile", "frontend/Dockerfile"):
        df_text = open(os.path.join(root, rel_df), encoding="utf-8").read()
        versions = re.findall(r"^FROM\s+node:([\d.]+)", df_text, flags=re.MULTILINE)
        if not versions or any(v != node_version for v in versions):
            failures.append(f"{rel_df} dung Node {versions} lech voi .nvmrc (Node {node_version})")

# 3.2 Kiem tra package.json khop package-lock.json (tranh gay RUN npm ci tren VPS)
for sub in ("backend", "frontend"):
    pkg_path = os.path.join(root, sub, "package.json")
    lock_path = os.path.join(root, sub, "package-lock.json")
    if not os.path.exists(lock_path):
        failures.append(f"Thieu {sub}/package-lock.json (RUN npm ci trong Dockerfile se that bai)")
        continue
    pkg = json.load(open(pkg_path, encoding="utf-8"))
    lock = json.load(open(lock_path, encoding="utf-8"))
    root_lock = (lock.get("packages") or {}).get("", {})
    lock_specs = {}
    for sec in ("dependencies", "devDependencies", "optionalDependencies"):
        lock_specs.update(root_lock.get(sec) or {})
    pkg_specs = {}
    for sec in ("dependencies", "devDependencies", "optionalDependencies"):
        pkg_specs.update(pkg.get(sec) or {})
    for name, spec in pkg_specs.items():
        if lock_specs.get(name) != spec:
            failures.append(
                f"{sub}/package.json va {sub}/package-lock.json lech goi '{name}' "
                f"(package.json='{spec}', lock='{lock_specs.get(name)}') -> RUN npm ci tren VPS se gay!"
            )
    for name in lock_specs:
        if name not in pkg_specs:
            failures.append(
                f"{sub}/package-lock.json con luu goi du thua '{name}' chua xoa khoi root specs -> RUN npm ci co nguy co lech!"
            )

# 3.3 Kiem tra Stage 2 cua frontend/Dockerfile co COPY du moi module ma next.config.ts import luc runtime
fe_dir = os.path.join(root, "frontend")
fe_df = open(os.path.join(fe_dir, "Dockerfile"), encoding="utf-8").read()
runner_section = fe_df.split("AS runner", 1)[1] if "AS runner" in fe_df else fe_df
copied_paths = set()
for m in re.finditer(r"COPY\s+(?:--\S+\s+)*--from=builder\s+(?:--\S+\s+)*/app/(\S+)\s+\./(\S*)", runner_section):
    copied_paths.add(m.group(1).rstrip("/"))

def resolve_ts_module(base_dir: str, rel_spec: str):
    cand_base = os.path.normpath(os.path.join(base_dir, rel_spec))
    for ext in ("", ".ts", ".tsx", ".js", ".mjs", "/index.ts", "/index.js"):
        p = cand_base + ext
        if os.path.isfile(p):
            return p
    return None

visited = set()
queue = [os.path.join(fe_dir, "next.config.ts")]
while queue:
    cur = queue.pop(0)
    if cur in visited or not os.path.isfile(cur):
        continue
    visited.add(cur)
    rel_from_fe = os.path.relpath(cur, fe_dir).replace("\\", "/")
    if not any(rel_from_fe == cp or rel_from_fe.startswith(cp + "/") for cp in copied_paths):
        failures.append(
            f"frontend/next.config.ts phu thuoc '{rel_from_fe}' luc runtime nhung Stage 2 (runner) cua frontend/Dockerfile chua COPY tep nay!"
        )
    src = open(cur, encoding="utf-8").read()
    for imp in re.findall(r"""(?:from|import)\s+['"](\.[^'"]+)['"]""", src):
        resolved = resolve_ts_module(os.path.dirname(cur), imp)
        if resolved is None:
            failures.append(f"Khong tim thay module '{imp}' duoc import trong frontend/{rel_from_fe}")
        else:
            queue.append(resolved)

# 3.4 Kiem tra phan biet hoa-thuong (Linux case-sensitive) va tai nguyen public/ tren cac tep dang thay doi
changed_res = subprocess.run(
    ["git", "-C", root, "status", "--porcelain"],
    capture_output=True,
    text=True,
    check=False,
)

def path_exists_exact_case(target_path: str) -> bool:
    if not os.path.exists(target_path):
        return False
    parts = os.path.abspath(target_path).split(os.sep)
    cur = os.sep
    for part in parts[1:]:
        try:
            entries = os.listdir(cur)
        except OSError:
            return False
        if part not in entries:
            return False
        cur = os.path.join(cur, part)
    return True

for line in changed_res.stdout.splitlines():
    if len(line) < 4:
        continue
    rel_file = line[3:].strip().split(" -> ")[-1]
    if not rel_file.endswith((".ts", ".tsx", ".mjs")):
        continue
    abs_file = os.path.join(root, rel_file)
    if not os.path.isfile(abs_file):
        continue
    content = open(abs_file, encoding="utf-8").read()
    sub_root = os.path.join(root, "frontend") if rel_file.startswith("frontend/") else (
        os.path.join(root, "backend") if rel_file.startswith("backend/") else None
    )
    for imp in re.findall(r"""from\s+['"](@\/[^'"]+|\.\.?\/[^'"]+)['"]""", content):
        if imp.startswith("@/") and sub_root:
            base_target = os.path.join(sub_root, "src", imp[2:])
        else:
            base_target = os.path.normpath(os.path.join(os.path.dirname(abs_file), imp))
        # Bo qua duong dan .js trong ESM TypeScript cua Nest/Node neu file .ts cung ten ton tai
        if base_target.endswith(".js"):
            base_no_js = base_target[:-3]
            candidates = [base_target, base_no_js + ".ts", base_no_js + ".tsx"]
        else:
            candidates = [
                base_target + ext
                for ext in ("", ".ts", ".tsx", ".js", ".mjs", ".css", ".json", "/index.ts", "/index.tsx", "/index.js")
            ]
        existing = [c for c in candidates if os.path.isfile(c)]
        if existing and not any(path_exists_exact_case(c) for c in existing):
            failures.append(f"Import sai chu hoa/thuong tren Linux trong {rel_file}: '{imp}'")

# Kiem tra moi anh/icon trong PublicIcon.tsx co ton tai chinh xac trong frontend/public/
pub_icon_file = os.path.join(fe_dir, "src", "components", "ui", "PublicIcon.tsx")
if os.path.isfile(pub_icon_file):
    pub_src = open(pub_icon_file, encoding="utf-8").read()
    for asset in re.findall(r"""src=['"](/[^'"]+\.(?:png|svg|webp|jpg|jpeg|ico))['"]""", pub_src):
        asset_disk = os.path.join(fe_dir, "public", asset.lstrip("/"))
        if not path_exists_exact_case(asset_disk):
            failures.append(f"PublicIcon.tsx tham chieu '{asset}' nhung khong ton tai chinh xac trong frontend/public/")

# Duong dan /fonts/ do Next.js phuc vu truc tiep, build thanh cong van co the thieu tep luc chay.
for source in ("src/app/styles/fonts.css", "src/app/layout.tsx"):
    with open(os.path.join(fe_dir, source), encoding="utf-8") as fh:
        fonts = re.findall(r"""['"](/fonts/[^'"]+\.woff2)['"]""", fh.read())
    for asset in fonts:
        filename = os.path.join(fe_dir, "public", asset.lstrip("/"))
        if not os.path.isfile(filename) or not path_exists_exact_case(filename):
            failures.append(f"{source}: thieu tep phong chu '{asset}' hoac sai chu hoa/thuong")
            continue
        with open(filename, "rb") as fh:
            if fh.read(4) != b"wOF2":
                failures.append(f"{source}: tep '{asset}' khong phai WOFF2")

if failures:
    for msg in failures:
        print(f"  - {msg}", file=sys.stderr)
    sys.exit(1)
PY
then
  pass "Dockerfiles, package-lock.json (npm ci), runtime Next.js Stage-2 va import phan biet hoa-thuong deu khop 100%"
else
  fail "Phat hien lech cau hinh Docker / package-lock.json / runtime Stage-2 / import Linux"
fi

# ------------------------------------------------------------------------------
# 4. Kiem tra CRLF, cu phap Script VPS, Bot Telegram, Nginx & docker-compose.prod.yml
# ------------------------------------------------------------------------------
CRLF_FILES="$(
  find "$ROOT_DIR/scripts" "$ROOT_DIR/nginx" "$ROOT_DIR/.github" \
    "$ROOT_DIR/backend/Dockerfile" "$ROOT_DIR/frontend/Dockerfile" "$ROOT_DIR/docker-compose.prod.yml" \
    -type f ! -path '*/__pycache__/*' 2>/dev/null |
    while IFS= read -r f; do
      if LC_ALL=C grep -q $'\r' "$f" 2>/dev/null; then
        printf '%s ' "${f#$ROOT_DIR/}"
      fi
    done
)"
if [ -n "$CRLF_FILES" ]; then
  fail "Phat hien ky tu CRLF (Windows) lam hong shebang/container tren Linux VPS: $CRLF_FILES"
else
  pass "Tat ca script VPS, Dockerfile, workflow va cau hinh Nginx deu chuan LF (Unix)"
fi

sh -n "$ROOT_DIR/nginx/start-nginx.sh"
for sh_file in "$ROOT_DIR"/scripts/*.sh; do
  [ -f "$sh_file" ] && bash -n "$sh_file"
done
pass "Cu phap POSIX sh / Bash cua nginx/start-nginx.sh va scripts/*.sh hop le"

if [ -f "$ROOT_DIR/scripts/puc-tg-bot.py" ]; then
  PYTHONDONTWRITEBYTECODE=1 python3 -c "import ast, sys; ast.parse(open(sys.argv[1], encoding='utf-8').read())" "$ROOT_DIR/scripts/puc-tg-bot.py"
  pass "Cu phap Python cua bot van hanh VPS (scripts/puc-tg-bot.py) hop le"
fi

if PYTHONDONTWRITEBYTECODE=1 python3 - "$ROOT_DIR" <<'PY'
import os
import re
import sys

root = sys.argv[1]
failures = []

compose_text = open(os.path.join(root, "docker-compose.prod.yml"), encoding="utf-8").read()
env_example_text = open(os.path.join(root, ".env.prod.example"), encoding="utf-8").read()
env_keys = set(re.findall(r"^([A-Z0-9_]+)=", env_example_text, flags=re.MULTILINE))

for req_var in set(re.findall(r"\$\{([A-Z0-9_]+):\?", compose_text)):
    if req_var not in env_keys:
        failures.append(f"Bien bat buoc '{req_var}' trong docker-compose.prod.yml chua duoc khai bao mau trong .env.prod.example")

for ng_rel in ("nginx/default.conf", "nginx/https.conf.template"):
    ng_text = open(os.path.join(root, ng_rel), encoding="utf-8").read()
    # Loai bo dong comment truoc khi dem ngoac nhon
    stripped = "\n".join(line.split("#", 1)[0] for line in ng_text.splitlines())
    if stripped.count("{") != stripped.count("}"):
        failures.append(f"{ng_rel} bi lech cap dau ngoac nhon '{{' va '}}'")
    if "http://backend:4000" not in ng_text or "http://frontend:3000" not in ng_text:
        failures.append(f"{ng_rel} thieu upstream http://backend:4000 hoac http://frontend:3000 khop docker-compose.prod.yml")
    if "proxy_buffering off;" not in ng_text or "notifications/stream" not in ng_text:
        failures.append(f"{ng_rel} thieu cau hinh tat dem (proxy_buffering off) cho luong SSE thoi gian thuc")
    for block in re.findall(r"location\s+[^{]+\{([^}]*)\}", stripped):
        if "proxy_pass " in block and "proxy_set_header X-Forwarded-For $remote_addr;" not in block:
            failures.append(f"{ng_rel} thieu ghi de X-Forwarded-For tai mot location proxy")

if failures:
    for msg in failures:
        print(f"  - {msg}", file=sys.stderr)
    sys.exit(1)
PY
then
  pass "docker-compose.prod.yml, .env.prod.example va Nginx HTTP/HTTPS/SSE khop dong bo"
else
  fail "Phat hien lech cau hinh docker-compose.prod.yml, .env.prod.example hoac Nginx"
fi

if command -v docker >/dev/null 2>&1 && docker compose version >/dev/null 2>&1; then
  if docker compose --env-file "$ROOT_DIR/.env.prod.example" -f "$ROOT_DIR/docker-compose.prod.yml" config --quiet 2>/dev/null; then
    pass "docker compose config xac thuc cu phap docker-compose.prod.yml thanh cong"
  else
    fail "docker compose --env-file .env.prod.example -f docker-compose.prod.yml config bao loi!"
  fi
fi

printf '=== KET QUA KIEM TRA VPS: %d LOI, %d CANH BAO ===\n' "$FAIL_COUNT" "$WARN_COUNT"
if [ "$FAIL_COUNT" -gt 0 ]; then
  exit 1
fi
exit 0
