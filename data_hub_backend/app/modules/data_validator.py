"""
六阶段数据质量验证系统 + 四级可信度评级 (app/modules/data_validator.py)

六阶段检查：
1. 来源真实性验证
2. 时间有效性验证
3. 重复数据去重（批次内 + 数据库级 SHA-256 去重）
4. 数据格式和字段完整性检查
5. 异常值检测（行情价格/涨跌幅/宏观指标边界检查）
6. 数据来源可信度评级（A/B/C/D 四级，D 级严禁直接进入重要投资结论）
"""
from __future__ import annotations

import hashlib
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Set, Tuple
from urllib.parse import urlparse


CREDIBILITY_MAP: Dict[str, Dict[str, Any]] = {
    "A": {"grade": "A", "label": "A级·官方原始数据", "eligible": True},
    "B": {"grade": "B", "label": "B级·授权数据服务", "eligible": True},
    "C": {"grade": "C", "label": "C级·可信第三方公开来源", "eligible": True},
    "D": {"grade": "D", "label": "D级·尚未核实的信息", "eligible": False},
}

VALID_DATA_STATUSES = {"realtime", "delayed", "historical", "unavailable"}


def compute_content_hash(category: str, title: str, original_url: str) -> str:
    raw = f"{(category or '').strip().lower()}|{(title or '').strip().lower()}|{(original_url or '').strip().lower()}"
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def parse_timestamp(ts: str) -> Optional[datetime]:
    raw = (ts or "").strip()
    if not raw:
        return None
    normalized = raw.replace("Z", "+00:00").replace("/", "-")
    for fmt in (None, "%Y-%m-%d %H:%M:%S", "%Y-%m-%d %H:%M", "%Y-%m-%d"):
        try:
            if fmt is None:
                dt = datetime.fromisoformat(normalized)
            else:
                dt = datetime.strptime(normalized, fmt)
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=timezone.utc)
            return dt.astimezone(timezone.utc)
        except ValueError:
            continue
    return None


def normalize_grade(grade: str) -> str:
    g = (grade or "D").strip().upper()
    if g in CREDIBILITY_MAP:
        return g
    legacy = {
        "OFFICIAL": "A",
        "AUTHORIZED": "B",
        "THIRD_PARTY_PUBLIC": "C",
        "UNVERIFIED": "D",
    }
    return legacy.get(g, "D")


def validate_single_item(
    item: Dict[str, Any],
    *,
    category: str,
    default_grade: str = "C",
    seen_hashes: Optional[Set[str]] = None,
    max_age_hours: int = 168,
) -> Tuple[bool, Dict[str, Any], List[str]]:
    """
    对单条数据执行严格六阶段检查，返回 (passed, enriched_item, failure_reasons)。
    """
    notes: List[str] = []
    reasons: List[str] = []
    now = datetime.now(timezone.utc)
    now_iso = now.isoformat(timespec="seconds")

    source_name = str(item.get("source_name") or "").strip()
    original_url = str(item.get("original_url") or "").strip()
    title = str(item.get("title") or "").strip()
    summary = str(item.get("summary") or "").strip()
    published_at = str(item.get("published_at") or "").strip()
    collected_at = str(item.get("collected_at") or now_iso).strip()
    updated_at = str(item.get("updated_at") or now_iso).strip()
    data_status = str(item.get("data_status") or "delayed").strip().lower()
    payload = item.get("payload") if isinstance(item.get("payload"), dict) else {}

    # 阶段 1：来源真实性验证
    parsed_url = urlparse(original_url)
    if not source_name or parsed_url.scheme not in {"http", "https"} or not parsed_url.netloc:
        reasons.append("stage1_source_invalid: 缺少有效来源名称或合法 http/https 原始链接")
    else:
        notes.append("stage1_source_ok")

    # 阶段 2：时间有效性验证
    pub_dt = parse_timestamp(published_at)
    is_stale = False
    if pub_dt is None:
        reasons.append("stage2_time_invalid: 发布时间缺失或格式不可解析")
    else:
        if pub_dt > now + timedelta(minutes=20):
            reasons.append("stage2_time_future: 发布时间晚于当前时间超过 20 分钟")
        elif (now - pub_dt) > timedelta(hours=max_age_hours) and data_status != "historical":
            is_stale = True
            reasons.append(f"stage2_time_stale: 数据超过 {max_age_hours} 小时有效期")
        else:
            notes.append("stage2_time_ok")

    # 阶段 3：重复数据去重
    content_hash = compute_content_hash(category, title, original_url)
    is_duplicate = False
    if seen_hashes is not None:
        if content_hash in seen_hashes:
            is_duplicate = True
            reasons.append("stage3_duplicate: 内容指纹重复")
        else:
            seen_hashes.add(content_hash)
            notes.append("stage3_unique_ok")

    # 阶段 4：数据格式和字段完整性检查
    if len(title) < 3:
        reasons.append("stage4_format_incomplete: 标题过短或为空")
    elif data_status not in VALID_DATA_STATUSES:
        reasons.append(f"stage4_status_invalid: 非法数据状态 {data_status}")
    else:
        notes.append("stage4_format_ok")

    # 阶段 5：异常值检测
    is_anomaly = False
    if category in {"A_market", "G_global"} and payload:
        price = payload.get("price")
        pct = payload.get("pct")
        if price is not None:
            try:
                p_val = float(price)
                if p_val <= 0 or p_val > 1_000_000:
                    is_anomaly = True
                    reasons.append(f"stage5_anomaly_price: 异常点位/价格 {p_val}")
            except (TypeError, ValueError):
                is_anomaly = True
                reasons.append("stage5_anomaly_price_type: 价格字段非数值")
        if pct is not None:
            try:
                pct_val = float(pct)
                if abs(pct_val) > 35.0:
                    is_anomaly = True
                    reasons.append(f"stage5_anomaly_pct: 宽基指数单日涨跌幅异常 ({pct_val}%)")
            except (TypeError, ValueError):
                is_anomaly = True
                reasons.append("stage5_anomaly_pct_type: 涨跌幅字段非数值")
    if not is_anomaly:
        notes.append("stage5_anomaly_ok")

    # 阶段 6：数据来源可信度评级 (A/B/C/D)
    grade = normalize_grade(item.get("credibility_grade") or default_grade)
    grade_info = CREDIBILITY_MAP[grade]
    eligible = bool(grade_info["eligible"])
    if grade == "D":
        notes.append("stage6_grade_D_isolated: D级未核实信息，禁止进入重要投资结论")
    else:
        notes.append(f"stage6_grade_{grade}_ok")

    passed = len(reasons) == 0
    enriched = {
        "content_hash": content_hash,
        "category": category,
        "sub_tag": str(item.get("sub_tag") or "").strip(),
        "endpoint_id": str(item.get("endpoint_id") or "").strip(),
        "source_name": source_name,
        "title": title,
        "summary": summary,
        "original_url": original_url,
        "published_at": published_at or now_iso,
        "collected_at": collected_at,
        "updated_at": updated_at,
        "data_status": data_status if data_status in VALID_DATA_STATUSES else "unavailable",
        "credibility_grade": grade,
        "credibility_label": grade_info["label"],
        "eligible_for_conclusion": eligible and passed,
        "validation_passed": passed,
        "validation_notes": notes + reasons,
        "payload": payload,
        "_flags": {
            "duplicate": is_duplicate,
            "stale": is_stale,
            "anomaly": is_anomaly,
            "d_grade": grade == "D",
        },
    }
    return passed, enriched, reasons


def validate_batch(
    items: List[Dict[str, Any]],
    *,
    category: str,
    default_grade: str = "C",
    existing_hashes: Optional[Set[str]] = None,
    max_age_hours: int = 168,
) -> Dict[str, Any]:
    seen = set(existing_hashes or set())
    valid_items: List[Dict[str, Any]] = []
    rejected_items: List[Dict[str, Any]] = []
    duplicate_count = 0
    stale_count = 0
    format_error_count = 0
    anomaly_count = 0
    d_grade_count = 0

    for raw in items:
        passed, enriched, reasons = validate_single_item(
            raw,
            category=category,
            default_grade=default_grade,
            seen_hashes=seen,
            max_age_hours=max_age_hours,
        )
        flags = enriched.pop("_flags", {})
        if flags.get("d_grade"):
            d_grade_count += 1
        if passed:
            valid_items.append(enriched)
        else:
            if flags.get("duplicate"):
                duplicate_count += 1
            if flags.get("stale"):
                stale_count += 1
            if flags.get("anomaly"):
                anomaly_count += 1
            if any(r.startswith(("stage1_", "stage4_")) for r in reasons):
                format_error_count += 1
            rejected_items.append({"item": enriched, "reasons": reasons})

    return {
        "category": category,
        "total": len(items),
        "passed": len(valid_items),
        "rejected": len(rejected_items),
        "duplicates": duplicate_count,
        "stale": stale_count,
        "format_errors": format_error_count,
        "anomalies": anomaly_count,
        "d_grade_count": d_grade_count,
        "valid_items": valid_items,
        "rejected_items": rejected_items,
    }
