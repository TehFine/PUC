"""Cài CodeGraph riêng cho PUC hoặc chuyển lệnh tra cứu đến CLI cục bộ."""

import json
import os
from pathlib import Path
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
TOOLS = ROOT / ".codegraph-tools"
CLI = TOOLS / "node_modules/.bin/codegraph"
VERSION = "1.6.7"
PRIVACY = {"DO_NOT_TRACK": "1", "CODEGRAPH_TELEMETRY": "0"}


def configure_codex():
    import tomllib

    config = ROOT / ".codex/config.toml"
    section = f"""
[mcp_servers.codegraph]
command = {json.dumps(str(CLI), ensure_ascii=False)}
args = ["serve", "--mcp", "--no-telemetry"]
cwd = {json.dumps(str(ROOT), ensure_ascii=False)}

[mcp_servers.codegraph.env]
"""
    section += "".join(f'{key} = "{value}"\n' for key, value in PRIVACY.items())
    config.parent.mkdir(exist_ok=True)
    current = config.read_text(encoding="utf-8") if config.exists() else ""
    previous = tomllib.loads(current).get("mcp_servers", {}).get("codegraph")
    if previous is not None:
        if previous != tomllib.loads(section)["mcp_servers"]["codegraph"]:
            sys.exit("Đã có cấu hình MCP CodeGraph khác. Giữ nguyên cấu hình hiện tại.")
        return

    tomllib.loads(current + section)
    with config.open("a", encoding="utf-8") as output:
        output.write(section)


def setup():
    if sys.version_info < (3, 11):
        sys.exit("Cần Python 3.11 trở lên để kiểm tra cấu hình Codex.")
    package = TOOLS / "node_modules/@colbymchenry/codegraph/package.json"
    installed = json.loads(package.read_text()).get("version") if package.is_file() else None
    if not CLI.is_file() or installed != VERSION:
        subprocess.run([
            "npm", "install", "--prefix", TOOLS, "--no-audit", "--no-fund",
            "--ignore-scripts", "--save-exact", f"@colbymchenry/codegraph@{VERSION}",
        ], check=True)

    # Lập lại chỉ mục khi cấu hình loại trừ thay đổi.
    action = "index" if (ROOT / ".codegraph/codegraph.db").exists() else "init"
    subprocess.run([CLI, action], check=True)
    subprocess.run([CLI, "status", "--strict"], check=True)
    for symbol, source in (
        ("refreshMountedApiQueries", "frontend/src/hooks/use-api.ts"),
        ("TraceabilityService", "backend/src/public/traceability.service.ts"),
        ("UploadsService", "backend/src/uploads/uploads.service.ts"),
    ):
        result = subprocess.check_output([CLI, "query", symbol, "--json"], text=True)
        if symbol not in result or source not in result:
            sys.exit(f"Không tìm thấy {symbol} trong chỉ mục PUC.")
        print(f"Đã tìm thấy {symbol}.")
    configure_codex()
    print("Đã cấu hình CodeGraph cho PUC. Mở phiên Codex mới tại thư mục dự án.")


if __name__ == "__main__":
    os.chdir(ROOT)
    os.environ.update(PRIVACY)
    if sys.argv[1:] == ["setup"]:
        try:
            setup()
        except subprocess.CalledProcessError as error:
            sys.exit(error.returncode)
        except (OSError, ValueError) as error:
            sys.exit(str(error))
    elif len(sys.argv) == 1 or not CLI.is_file():
        sys.exit("Cài đặt bằng python3 scripts/codegraph.py setup, sau đó dùng lệnh status hoặc explore.")
    else:
        os.execv(CLI, [str(CLI), *sys.argv[1:]])
