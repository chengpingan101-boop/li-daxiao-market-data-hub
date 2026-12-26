"""
安全治理模块 (app/modules/security.py)
- SSRF 拦截（私网/回环/链路本地/云元数据 IP + DNS 校验 + 仅允许 http/https）
- 域名白名单校验
- URL/Header 敏感信息脱敏（禁止泄露 API Key / Cookie / Token）
- 滑动窗口限流 & 防重复采集过载冷却器
"""
from __future__ import annotations

import ipaddress
import re
import socket
import time
from collections import defaultdict, deque
from typing import Dict, List, Tuple
from urllib.parse import parse_qsl, urlencode, urlparse, urlunparse


SENSITIVE_KEYS = {
    "token",
    "access_token",
    "auth",
    "authorization",
    "api_key",
    "apikey",
    "key",
    "secret",
    "cookie",
    "set-cookie",
    "password",
    "passwd",
    "session",
    "sessionid",
}


TUN_FAKE_IP_NET = ipaddress.ip_network("198.18.0.0/15")


def is_tun_fake_ip(host: str) -> bool:
    try:
        ip = ipaddress.ip_address((host or "").strip().strip("[]"))
        return ip in TUN_FAKE_IP_NET
    except ValueError:
        return False


def is_private_or_reserved_ip(host: str) -> bool:
    raw = (host or "").strip().strip("[]").lower()
    if not raw:
        return True
    if raw in {"localhost", "localhost.localdomain"} or raw.endswith(".local"):
        return True
    try:
        ip = ipaddress.ip_address(raw)
        return (
            ip.is_private
            or ip.is_loopback
            or ip.is_link_local
            or ip.is_multicast
            or ip.is_reserved
            or ip.is_unspecified
            or str(ip) == "169.254.169.254"
        )
    except ValueError:
        return False


def match_whitelist(host: str, whitelist_domains: List[str]) -> bool:
    h = (host or "").lower().strip()
    for d in whitelist_domains:
        dom = (d or "").lower().strip()
        if not dom:
            continue
        if h == dom or h.endswith("." + dom):
            return True
    return False


def validate_target_url(url: str, whitelist_domains: List[str], check_dns: bool = False) -> Tuple[bool, str, str]:
    raw = (url or "").strip()
    if not raw:
        return False, "", "目标 URL 不能为空"
    parsed = urlparse(raw)
    if parsed.scheme.lower() not in {"http", "https"}:
        return False, "", f"SSRF 安全拦截：仅允许 http/https 协议，拒绝 {parsed.scheme or '空协议'}"

    host = (parsed.hostname or "").lower().strip()
    if not host:
        return False, "", "目标 URL 缺少有效主机名"

    if is_private_or_reserved_ip(host):
        return False, host, f"SSRF 安全拦截：禁止访问私有/回环/元数据地址 ({host})"

    if not match_whitelist(host, whitelist_domains):
        return False, host, f"域名白名单拦截：{host} 未经授权，请先在 API 管理中心白名单审批"

    if check_dns:
        try:
            infos = socket.getaddrinfo(host, parsed.port or (443 if parsed.scheme == "https" else 80))
            for info in infos:
                addr = info[4][0]
                # 兼容本地透明代理/TUN 虚拟解析地址 (198.18.0.0/15)，仅放行已通过白名单的合法域名；
                # 所有真实内网/回环/云元数据 IP (127.x / 10.x / 172.16-31.x / 192.168.x / 169.254.x) 仍 100% 严格拦截
                if is_private_or_reserved_ip(addr) and not is_tun_fake_ip(addr):
                    return False, host, f"SSRF 安全拦截：域名 {host} 解析到内网/保留 IP ({addr})"
        except OSError:
            # 离线环境 DNS 不可达时由外层 HTTP 请求报真实网络错误，不误判为 SSRF
            pass

    return True, host, ""


def redact_sensitive_url(url: str) -> Tuple[str, List[str]]:
    parsed = urlparse(url)
    redacted_fields: List[str] = []
    if not parsed.query:
        return url, redacted_fields
    pairs = parse_qsl(parsed.query, keep_blank_values=True)
    new_pairs = []
    for k, v in pairs:
        if any(sk in k.lower() for sk in SENSITIVE_KEYS):
            new_pairs.append((k, "[REDACTED]"))
            redacted_fields.append(k)
        else:
            new_pairs.append((k, v))
    safe_query = urlencode(new_pairs, safe="[]")
    safe_url = urlunparse(
        (parsed.scheme, parsed.netloc, parsed.path, parsed.params, safe_query, parsed.fragment)
    )
    return safe_url, redacted_fields


def redact_sensitive_headers(headers: Dict[str, str]) -> Dict[str, str]:
    out: Dict[str, str] = {}
    for k, v in (headers or {}).items():
        if any(sk in k.lower() for sk in SENSITIVE_KEYS):
            out[k] = "[REDACTED]"
        else:
            out[k] = v
    return out


def sanitize_text(text: str, max_len: int = 2000) -> str:
    cleaned = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f]", "", str(text or "")).strip()
    return cleaned[:max_len]


class SlidingWindowRateLimiter:
    def __init__(self, max_requests: int = 180, window_seconds: int = 60):
        self.max_requests = max_requests
        self.window_seconds = window_seconds
        self._buckets: Dict[str, deque] = defaultdict(deque)

    def allow(self, key: str) -> bool:
        now = time.monotonic()
        q = self._buckets[key]
        while q and (now - q[0]) > self.window_seconds:
            q.popleft()
        if len(q) >= self.max_requests:
            return False
        q.append(now)
        return True


class EndpointCooldownGuard:
    """防止重复高频采集造成外部数据源过载。"""

    def __init__(self, min_interval_seconds: int = 15):
        self.min_interval_seconds = min_interval_seconds
        self._last_run: Dict[str, float] = {}

    def check_and_mark(self, endpoint_id: str, force: bool = False) -> Tuple[bool, float]:
        now = time.monotonic()
        last = self._last_run.get(endpoint_id, 0.0)
        elapsed = now - last
        if not force and last > 0 and elapsed < self.min_interval_seconds:
            return False, round(self.min_interval_seconds - elapsed, 1)
        self._last_run[endpoint_id] = now
        return True, 0.0
