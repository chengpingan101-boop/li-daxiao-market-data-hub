"""
11 大类合规数据采集模块 (app/modules/data_collector.py)
严格原则：
1. 所有外联请求先通过 SSRF + 域名白名单检查 + 冷却期防过载保护。
2. 所有采集结果强制经六阶段数据质量验证系统 (data_validator.validate_batch) 后入 SQLite/PostgreSQL。
3. 不可用数据源必须明确标为 failed / unavailable 并记录真实错误，严禁伪造替代数据或虚构行情。
4. 仅当采集到带原始链接的公开订单/合同公告时，才自动关联至六大重点产业链的公开订单证据。
"""
from __future__ import annotations

import json
import re
import time
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import urljoin, urlparse

import httpx
from bs4 import BeautifulSoup
from sqlalchemy.orm import Session

from app.config import settings
from app.db.models import (
    ApiEndpoint,
    ApiRequestLog,
    CollectedItem,
    DomainWhitelist,
    IndustryChainProfile,
    SystemAuditLog,
    ValidationReport,
)
from app.modules.data_validator import validate_batch
from app.modules.security import EndpointCooldownGuard, sanitize_text, validate_target_url


INDUSTRY_KEYWORDS: Dict[str, List[str]] = {
    "ai": ["人工智能", "AI", "大模型", "算力", "智算", "AIGC", "GPU"],
    "semiconductor": ["半导体", "芯片", "集成电路", "光刻", "晶圆", "存储芯片", "封测"],
    "robotics": ["机器人", "人形机器人", "具身智能", "减速器", "伺服"],
    "satellite_internet": ["卫星互联网", "低轨卫星", "商业航天", "星网", "相控阵"],
    "optical_comm": ["光通信", "光模块", "CPO", "硅光", "800G", "1.6T", "光纤"],
    "new_energy": ["新能源", "光伏", "储能", "锂电", "风电", "固态电池", "逆变器"],
}

ORDER_EVIDENCE_KEYWORDS = ["中标", "重大合同", "签署合同", "采购订单", "供货协议", "框架协议", "中标通知书", "定点通知"]

cooldown_guard = EndpointCooldownGuard(min_interval_seconds=settings.min_collect_cooldown_seconds)


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _record_audit(db: Session, level: str, action: str, target: str, detail: Dict[str, Any], ip: str = "127.0.0.1") -> None:
    db.add(
        SystemAuditLog(
            level=level,
            action=action,
            target=target[:255],
            detail_json=json.dumps(detail, ensure_ascii=False),
            client_ip=ip,
        )
    )


def _get_whitelist_domains(db: Session) -> List[str]:
    rows = db.query(DomainWhitelist).filter(DomainWhitelist.enabled.is_(True)).all()
    return [r.domain for r in rows]


def _decode_response(resp: httpx.Response, fmt: str) -> str:
    if "gbk" in (fmt or "").lower():
        try:
            return resp.content.decode("gb18030", errors="replace")
        except Exception:
            pass
    return resp.text


def _parse_tencent_quotes(ep: ApiEndpoint, text: str) -> List[Dict[str, Any]]:
    now = _now_iso()
    meta_map = {
        "sh000001": ("上证指数", "000001.SH"),
        "sz399001": ("深证成指", "399001.SZ"),
        "sh000300": ("沪深300", "000300.SH"),
        "sz399006": ("创业板指", "399006.SZ"),
        "sh000688": ("科创50", "000688.SH"),
        "bj899050": ("北证50", "899050.BJ"),
        "usDJI": ("道琼斯工业指数", "DJI.US"),
        "usIXIC": ("纳斯达克综合指数", "IXIC.US"),
        "usINX": ("标普500指数", "SPX.US"),
        "r_hkHSI": ("恒生指数", "HSI.HK"),
    }
    items: List[Dict[str, Any]] = []
    for key, (name, code) in meta_map.items():
        m = re.search(rf'v_{re.escape(key)}="([^"]+)"', text)
        if not m:
            continue
        parts = m.group(1).split("~")
        if len(parts) <= 32:
            continue
        try:
            price = float(parts[3])
            change = float(parts[31]) if parts[31] else 0.0
            pct = float(parts[32]) if parts[32] else 0.0
            vol = float(parts[36]) if len(parts) > 36 and parts[36] else 0.0
            amt = float(parts[37]) if len(parts) > 37 and parts[37] else 0.0
        except ValueError:
            continue
        if price <= 0:
            continue
        items.append(
            {
                "endpoint_id": ep.id,
                "sub_tag": code,
                "source_name": ep.source_org,
                "title": f"{name} ({code})",
                "summary": f"最新点位 {price:.2f} | 涨跌 {change:+.2f} ({pct:+.2f}%) | 公开延迟源（约3-15秒）",
                "original_url": f"https://gu.qq.com/{key}",
                "published_at": now,
                "collected_at": now,
                "updated_at": now,
                "data_status": ep.data_status_hint,
                "credibility_grade": ep.credibility_grade,
                "payload": {
                    "code": code,
                    "name": name,
                    "price": price,
                    "change": change,
                    "pct": pct,
                    "volume": vol,
                    "amount": amt,
                },
            }
        )
    return items


def _parse_eastmoney_ulist(ep: ApiEndpoint, text: str) -> List[Dict[str, Any]]:
    now = _now_iso()
    items: List[Dict[str, Any]] = []
    try:
        data = json.loads(text)
    except json.JSONDecodeError:
        return items
    diff = (data.get("data") or {}).get("diff") or []
    if isinstance(diff, dict):
        diff = list(diff.values())
    for row in diff:
        if not isinstance(row, dict):
            continue
        name = sanitize_text(row.get("f14") or "", 80)
        code = sanitize_text(row.get("f12") or "", 32)
        if not name or not code:
            continue
        try:
            price = float(row.get("f2"))
            pct = float(row.get("f3") or 0.0)
            change = float(row.get("f4") or 0.0)
            volume = float(row.get("f5") or 0.0)
            amount = float(row.get("f6") or 0.0)
        except (TypeError, ValueError):
            continue
        if ep.category == "B_capital":
            amt_yi = round(amount / 1e8, 2) if amount > 0 else 0.0
            summary = f"成交额 {amt_yi} 亿元 | 成交量 {volume:.0f} 手 | 指数 {price:.2f} ({pct:+.2f}%)"
        else:
            summary = f"最新点位 {price:.2f} | 涨跌 {change:+.2f} ({pct:+.2f}%)"
        items.append(
            {
                "endpoint_id": ep.id,
                "sub_tag": code,
                "source_name": ep.source_org,
                "title": f"{name} ({code})" if ep.category != "B_capital" else f"{name}成交额与资金概览",
                "summary": summary,
                "original_url": "https://quote.eastmoney.com/",
                "published_at": now,
                "collected_at": now,
                "updated_at": now,
                "data_status": ep.data_status_hint,
                "credibility_grade": ep.credibility_grade,
                "payload": {
                    "code": code,
                    "name": name,
                    "price": price,
                    "change": change,
                    "pct": pct,
                    "volume": volume,
                    "amount": amount,
                },
            }
        )
    return items


def _parse_cctv_jsonp(ep: ApiEndpoint, text: str) -> List[Dict[str, Any]]:
    now = _now_iso()
    items: List[Dict[str, Any]] = []
    idx = text.find("economy_zixun(")
    if idx < 0:
        return items
    body = text[idx + len("economy_zixun(") :].strip()
    if body.endswith(");"):
        body = body[:-2]
    elif body.endswith(")"):
        body = body[:-1]
    try:
        parsed = json.loads(body)
    except json.JSONDecodeError:
        return items
    for row in ((parsed.get("data") or {}).get("list") or [])[:15]:
        title = sanitize_text(row.get("title") or "", 180)
        url = str(row.get("url") or "").strip()
        if len(title) < 6 or not url.startswith("http"):
            continue
        items.append(
            {
                "endpoint_id": ep.id,
                "sub_tag": "央视财经",
                "source_name": ep.source_org,
                "title": title,
                "summary": sanitize_text(row.get("brief") or title, 400),
                "original_url": url,
                "published_at": str(row.get("focus_date") or now),
                "collected_at": now,
                "updated_at": now,
                "data_status": ep.data_status_hint,
                "credibility_grade": ep.credibility_grade,
                "payload": {},
            }
        )
    return items


def _parse_eastmoney_fastnews(ep: ApiEndpoint, text: str) -> List[Dict[str, Any]]:
    now = _now_iso()
    items: List[Dict[str, Any]] = []
    try:
        parsed = json.loads(text)
    except json.JSONDecodeError:
        return items
    rows = ((parsed.get("data") or {}).get("fastNewsList") or [])[:30]
    for row in rows:
        title = sanitize_text(row.get("title") or "", 180)
        summary = sanitize_text(row.get("summary") or "", 500)
        if not title and summary:
            title = summary[:48]
        if len(title) < 5:
            continue
        sub_tag = "7x24快讯"
        matched_sectors: List[str] = []
        combined = f"{title} {summary}".upper()
        for skey, kws in INDUSTRY_KEYWORDS.items():
            if any(k.upper() in combined for k in kws):
                matched_sectors.append(skey)
        if ep.category == "F_industry":
            if not matched_sectors:
                continue
            sub_tag = matched_sectors[0]
        items.append(
            {
                "endpoint_id": ep.id,
                "sub_tag": sub_tag,
                "source_name": ep.source_org,
                "title": title,
                "summary": summary or title,
                "original_url": "https://kuaixun.eastmoney.com/",
                "published_at": str(row.get("showTime") or now),
                "collected_at": now,
                "updated_at": now,
                "data_status": ep.data_status_hint,
                "credibility_grade": ep.credibility_grade,
                "payload": {"matched_sectors": matched_sectors},
            }
        )
    return items


def _parse_html_links(ep: ApiEndpoint, text: str) -> List[Dict[str, Any]]:
    now = _now_iso()
    items: List[Dict[str, Any]] = []
    soup = BeautifulSoup(text, "html.parser")
    seen_titles = set()
    for a in soup.find_all("a", href=True):
        title = sanitize_text(a.get_text(" ", strip=True), 160)
        href = str(a["href"]).strip()
        if len(title) < 8 or len(title) > 120 or title in seen_titles:
            continue
        if href.startswith(("javascript:", "#", "mailto:")):
            continue
        full_url = urljoin(ep.url, href)
        parsed = urlparse(full_url)
        if parsed.scheme not in {"http", "https"}:
            continue
        seen_titles.add(title)
        has_order_kw = any(k in title for k in ORDER_EVIDENCE_KEYWORDS)
        items.append(
            {
                "endpoint_id": ep.id,
                "sub_tag": "重大订单/合同" if has_order_kw else ep.sub_category or ep.source_org,
                "source_name": ep.source_org,
                "title": title,
                "summary": f"{ep.source_org}公开频道采集（{ep.sub_category}）",
                "original_url": full_url,
                "published_at": now,
                "collected_at": now,
                "updated_at": now,
                "data_status": ep.data_status_hint,
                "credibility_grade": ep.credibility_grade,
                "payload": {"has_order_keyword": has_order_kw},
            }
        )
        if len(items) >= 12:
            break
    return items


def parse_endpoint_body(ep: ApiEndpoint, body: str) -> List[Dict[str, Any]]:
    if ep.id in {"ep_a_mkt_tencent", "ep_g_global_us"}:
        return _parse_tencent_quotes(ep, body)
    if ep.id in {"ep_a_mkt_eastmoney", "ep_b_cap_turnover", "ep_g_global_fx_bond"}:
        return _parse_eastmoney_ulist(ep, body)
    if ep.id == "ep_c_news_cctv":
        return _parse_cctv_jsonp(ep, body)
    if ep.id == "ep_f_ind_six":
        return _parse_eastmoney_fastnews(ep, body)
    return _parse_html_links(ep, body)


def _attach_verified_order_evidences(db: Session, stored_items: List[CollectedItem]) -> int:
    """仅当已验证 A/B 级公告/经营数据中出现明确订单合同关键词且含原始链接时，自动挂载为产业链公开订单证据。"""
    attached = 0
    chains = db.query(IndustryChainProfile).all()
    if not chains:
        return 0
    for item in stored_items:
        if item.category not in {"E_announcement", "J_fundamentals", "F_industry"}:
            continue
        if item.credibility_grade not in {"A", "B"}:
            continue
        text = f"{item.title} {item.summary}"
        if not any(k in text for k in ORDER_EVIDENCE_KEYWORDS):
            continue
        for ch in chains:
            kws = INDUSTRY_KEYWORDS.get(ch.sector_key, [])
            if any(k.upper() in text.upper() for k in kws):
                evidences = json.loads(ch.order_evidences_json or "[]")
                if not any(e.get("original_url") == item.original_url and e.get("title") == item.title for e in evidences):
                    evidences.insert(
                        0,
                        {
                            "title": item.title,
                            "source_name": item.source_name,
                            "credibility_grade": item.credibility_grade,
                            "published_at": item.published_at,
                            "original_url": item.original_url,
                        },
                    )
                    ch.order_evidences_json = json.dumps(evidences[:30], ensure_ascii=False)
                    ch.has_verified_order_evidence = len(evidences) > 0
                    attached += 1
    return attached


async def execute_endpoint_call(
    db: Session,
    ep: ApiEndpoint,
    *,
    trigger: str = "manual",
    store_items: bool = True,
    force: bool = False,
) -> Dict[str, Any]:
    """
    真实执行单个接口探测或采集，并更新健康状态、日志、六阶段验证报告与数据库。
    严禁在失败时伪造成功或生成模拟替代数据！
    """
    if ep.status == "paused":
        return {"ok": False, "endpoint_id": ep.id, "error": "该接口当前已暂停", "items_count": 0}

    allowed, wait_sec = cooldown_guard.check_and_mark(ep.id, force=force)
    if not allowed:
        return {
            "ok": False,
            "endpoint_id": ep.id,
            "error": f"防过载冷却保护：请等待 {wait_sec} 秒后再重复采集该数据源",
            "items_count": 0,
            "cooldown": True,
        }

    whitelist = _get_whitelist_domains(db)
    safe, _dom, reason = validate_target_url(ep.url, whitelist, check_dns=True)
    if not safe:
        _record_audit(db, "WARN", "collector_ssrf_blocked", ep.id, {"url": ep.url, "reason": reason})
        db.commit()
        return {"ok": False, "endpoint_id": ep.id, "error": reason, "items_count": 0}

    t0 = time.perf_counter()
    http_status = 0
    error_msg = ""
    raw_items: List[Dict[str, Any]] = []
    ok = False

    try:
        # 国内公开行情/部委官网直连（trust_env=False 避免本机代理异常/未开启导致全部国内站 8s 超时）
        async with httpx.AsyncClient(
            timeout=settings.http_timeout_seconds,
            follow_redirects=True,
            trust_env=False,
            headers={
                "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) LDX-MarketDataHub/2.0",
                "Accept-Language": "zh-CN,zh;q=0.9",
            },
        ) as client:
            resp = await client.request(ep.method or "GET", ep.url)
            http_status = resp.status_code
            if 200 <= http_status < 300:
                body = _decode_response(resp, ep.response_format)
                raw_items = parse_endpoint_body(ep, body)
                ok = True
            else:
                error_msg = f"上游返回非 2xx 状态码: HTTP {http_status}"
    except httpx.TimeoutException:
        error_msg = f"请求超时 (>{settings.http_timeout_seconds}s)"
    except Exception as exc:
        error_msg = f"网络或解析异常: {type(exc).__name__}: {str(exc)[:180]}"

    latency_ms = int((time.perf_counter() - t0) * 1000)
    now_iso = _now_iso()

    # 更新接口真实统计指标（严格仅在真实 HTTP 2xx 成功时标记为 connected）
    ep.total_requests += 1
    if ok:
        ep.success_requests += 1
        ep.connection_status = "connected" if raw_items or http_status == 200 else "degraded"
        ep.last_success_at = now_iso
        ep.last_error = ""
    else:
        ep.connection_status = "failed"
        ep.last_error = error_msg

    ep.last_latency_ms = latency_ms
    if ep.total_requests == 1:
        ep.avg_latency_ms = float(latency_ms)
    else:
        ep.avg_latency_ms = round(((ep.avg_latency_ms * (ep.total_requests - 1)) + latency_ms) / ep.total_requests, 1)
    ep.last_checked_at = now_iso

    # 写入请求调用历史日志
    db.add(
        ApiRequestLog(
            endpoint_id=ep.id,
            trigger_type=trigger,
            success=ok,
            http_status=http_status,
            latency_ms=latency_ms,
            items_count=len(raw_items),
            error_message=error_msg,
        )
    )

    validation_summary: Optional[Dict[str, Any]] = None
    stored_count = 0

    if ok and store_items and raw_items:
        existing_hashes = {
            r[0]
            for r in db.query(CollectedItem.content_hash)
            .filter(CollectedItem.category == ep.category)
            .all()
        }
        val_result = validate_batch(
            raw_items,
            category=ep.category,
            default_grade=ep.credibility_grade,
            existing_hashes=existing_hashes,
        )
        validation_summary = {
            "total": val_result["total"],
            "passed": val_result["passed"],
            "duplicates": val_result["duplicates"],
            "stale": val_result["stale"],
            "format_errors": val_result["format_errors"],
            "anomalies": val_result["anomalies"],
            "d_grade_count": val_result["d_grade_count"],
        }
        db.add(
            ValidationReport(
                category=ep.category,
                endpoint_id=ep.id,
                total_count=val_result["total"],
                passed_count=val_result["passed"],
                duplicate_count=val_result["duplicates"],
                stale_count=val_result["stale"],
                format_error_count=val_result["format_errors"],
                anomaly_count=val_result["anomalies"],
                d_grade_count=val_result["d_grade_count"],
                summary_json=json.dumps(validation_summary, ensure_ascii=False),
            )
        )
        new_rows: List[CollectedItem] = []
        for it in val_result["valid_items"]:
            row = CollectedItem(
                content_hash=it["content_hash"],
                category=it["category"],
                sub_tag=it["sub_tag"],
                endpoint_id=ep.id,
                source_name=it["source_name"],
                title=it["title"],
                summary=it["summary"],
                original_url=it["original_url"],
                published_at=it["published_at"],
                collected_at=it["collected_at"],
                updated_at=it["updated_at"],
                data_status=it["data_status"],
                credibility_grade=it["credibility_grade"],
                credibility_label=it["credibility_label"],
                eligible_for_conclusion=it["eligible_for_conclusion"],
                validation_passed=it["validation_passed"],
                validation_notes_json=json.dumps(it["validation_notes"], ensure_ascii=False),
                payload_json=json.dumps(it["payload"], ensure_ascii=False),
            )
            db.add(row)
            new_rows.append(row)
        stored_count = len(new_rows)
        if new_rows:
            _attach_verified_order_evidences(db, new_rows)

    if not ok:
        _record_audit(
            db,
            "ERROR",
            "endpoint_call_failed",
            ep.id,
            {"trigger": trigger, "http_status": http_status, "error": error_msg, "latency_ms": latency_ms},
        )

    db.commit()
    return {
        "ok": ok,
        "endpoint_id": ep.id,
        "name": ep.name,
        "category": ep.category,
        "http_status": http_status,
        "latency_ms": latency_ms,
        "parsed_count": len(raw_items),
        "stored_count": stored_count,
        "connection_status": ep.connection_status,
        "validation": validation_summary,
        "error": error_msg,
    }


async def collect_by_category(db: Session, category: str = "all", force: bool = False) -> Dict[str, Any]:
    q = db.query(ApiEndpoint).filter(ApiEndpoint.status == "active")
    if category != "all":
        q = q.filter(ApiEndpoint.category == category)
    endpoints = q.order_by(ApiEndpoint.priority.asc(), ApiEndpoint.id.asc()).all()

    results: List[Dict[str, Any]] = []
    for ep in endpoints:
        res = await execute_endpoint_call(db, ep, trigger="collector_run", store_items=True, force=force)
        used_fallback = False
        if not res["ok"] and not res.get("cooldown") and ep.fallback_id:
            fb = db.query(ApiEndpoint).filter(ApiEndpoint.id == ep.fallback_id, ApiEndpoint.status == "active").first()
            if fb:
                fb_res = await execute_endpoint_call(db, fb, trigger="fallback", store_items=True, force=force)
                if fb_res["ok"]:
                    used_fallback = True
                    res["fallback_used"] = fb.id
                    res["fallback_result"] = fb_res
        res["used_fallback"] = used_fallback
        results.append(res)

    _record_audit(db, "INFO", "collector_batch_run", category, {"count": len(results)})
    db.commit()
    return {"ok": True, "category": category, "executed": len(results), "results": results}
