"""
Reverse API Engineer (https://github.com/kalil0321/reverse-api-engineer) 环境检测与安全代码生成模块 (app/modules/api_discovery.py)
- 严格禁用自动执行生成代码
- 不绕过登录、验证码、付费墙或访问控制
"""
from __future__ import annotations

import shutil
import subprocess
from datetime import datetime, timezone
from typing import Any, Dict


def check_rae_environment() -> Dict[str, Any]:
    """实时检查本机 Reverse API Engineer 与 Antigravity CLI 运行前置条件，绝不伪造安装状态。"""
    rae_bin = shutil.which("reverse-api-engineer")
    agy_bin = shutil.which("agy")
    node_bin = shutil.which("node")
    uv_bin = shutil.which("uv")

    rae_version = None
    if rae_bin:
        try:
            proc = subprocess.run([rae_bin, "--version"], capture_output=True, text=True, timeout=5, check=False)
            rae_version = (proc.stdout or proc.stderr or "").strip()
        except Exception:
            rae_version = "unknown"

    return {
        "rae_installed": bool(rae_bin),
        "rae_path": rae_bin,
        "rae_version": rae_version,
        "agy_installed": bool(agy_bin),
        "agy_path": agy_bin,
        "node_installed": bool(node_bin),
        "uv_installed": bool(uv_bin),
        "auto_execute_generated": False,
        "ready_for_rae_cli": bool(rae_bin and node_bin),
    }


def generate_client_code(target_url: str, language: str, data_type: str) -> str:
    """生成待人工审核的只读客户端代码（严禁自动执行）。"""
    ts = datetime.now(timezone.utc).isoformat(timespec="seconds")
    if language == "typescript":
        return f"""// [待人工审核] TypeScript 只读 API 客户端（严禁未经审核自动执行）
// 来源：{target_url} | 数据类型：{data_type} | 生成时间：{ts}
export async function fetchAuthorizedSource(timeoutMs = 8000): Promise<unknown> {{
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {{
    const res = await fetch("{target_url}", {{ method: "GET", signal: controller.signal }});
    if (!res.ok) throw new Error(`HTTP ${{res.status}}`);
    const text = await res.text();
    try {{ return JSON.parse(text); }} catch {{ return text; }}
  }} finally {{
    clearTimeout(timer);
  }}
}}
"""
    if language == "javascript":
        return f"""// [待人工审核] JavaScript 只读 API 客户端（严禁未经审核自动执行）
// 来源：{target_url} | 数据类型：{data_type} | 生成时间：{ts}
export async function fetchAuthorizedSource() {{
  const res = await fetch("{target_url}", {{ method: "GET" }});
  if (!res.ok) throw new Error("HTTP " + res.status);
  return await res.text();
}}
"""
    return f'''"""
[待人工审核] Python 只读 API 客户端（严禁未经审核自动执行）
来源：{target_url}
数据类型：{data_type}
生成时间：{ts}
"""
import httpx


def fetch_authorized_source(timeout: float = 8.0) -> dict:
    with httpx.Client(timeout=timeout, follow_redirects=True) as client:
        resp = client.get("{target_url}", headers={{"Accept": "application/json, text/plain, */*"}})
        resp.raise_for_status()
        ctype = resp.headers.get("content-type", "")
        return {{
            "http_status": resp.status_code,
            "content_type": ctype,
            "source_url": "{target_url}",
            "data": resp.json() if "json" in ctype.lower() else resp.text[:4000],
        }}
'''
