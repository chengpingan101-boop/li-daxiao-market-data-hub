"""
智能产业链追踪系统 (app/modules/industry_chains.py)
覆盖六大重点产业：人工智能、半导体、机器人、卫星互联网、光通信、新能源。
核心铁律：只有找到带公开出处链接的公告/合同证据，才允许标记 has_verified_order_evidence = True，
严禁根据概念关联进行推测！
"""
from __future__ import annotations

import json
from datetime import datetime, timezone
from typing import Any, Dict, List
from urllib.parse import urlparse

from sqlalchemy.orm import Session

from app.db.models import CollectedItem, IndustryChainProfile
from app.modules.data_collector import INDUSTRY_KEYWORDS
from app.modules.security import is_private_or_reserved_ip, sanitize_text


def serialize_chain(ch: IndustryChainProfile, related_items: List[CollectedItem] | None = None) -> Dict[str, Any]:
    evidences = json.loads(ch.order_evidences_json or "[]")
    # 强制二次一致性校验：若没有任何带合法 http/https 链接的公开订单证据，必须为 False
    verified_evidences = [
        e for e in evidences if str(e.get("original_url") or "").startswith(("http://", "https://")) and e.get("title")
    ]
    has_order = len(verified_evidences) > 0

    return {
        "sector_key": ch.sector_key,
        "sector_name": ch.sector_name,
        "core_links": json.loads(ch.core_links_json or "[]"),
        "representative_companies": json.loads(ch.representative_companies_json or "[]"),
        "main_business_summary": ch.main_business_summary,
        "order_evidences": verified_evidences,
        "has_verified_order_evidence": has_order,
        "order_evidence_status": (
            f"已核验公开订单证据 ({len(verified_evidences)} 条)"
            if has_order
            else "暂无已核验公开订单证据（严禁凭概念关联推测有订单）"
        ),
        "supply_chain_relations": ch.supply_chain_relations,
        "recent_financials": json.loads(ch.recent_financials_json or "{}"),
        "policy_support": json.loads(ch.policy_support_json or "[]"),
        "key_risks": json.loads(ch.key_risks_json or "[]"),
        "recent_related_news": [
            {
                "id": it.id,
                "category": it.category,
                "title": it.title,
                "source_name": it.source_name,
                "credibility_grade": it.credibility_grade,
                "published_at": it.published_at,
                "original_url": it.original_url,
            }
            for it in (related_items or [])
        ],
        "updated_at": ch.updated_at.isoformat() if ch.updated_at else "",
    }


def list_all_chains(db: Session) -> List[Dict[str, Any]]:
    chains = db.query(IndustryChainProfile).order_by(IndustryChainProfile.sector_key.asc()).all()
    recent_items = (
        db.query(CollectedItem)
        .filter(CollectedItem.validation_passed.is_(True), CollectedItem.credibility_grade.in_(["A", "B", "C"]))
        .order_by(CollectedItem.id.desc())
        .limit(100)
        .all()
    )
    out: List[Dict[str, Any]] = []
    for ch in chains:
        kws = [k.upper() for k in INDUSTRY_KEYWORDS.get(ch.sector_key, [])]
        matched = [
            it for it in recent_items if any(k in f"{it.title} {it.summary} {it.sub_tag}".upper() for k in kws)
        ][:5]
        out.append(serialize_chain(ch, matched))
    return out


def add_verified_order_evidence(
    db: Session,
    sector_key: str,
    *,
    company_name: str,
    title: str,
    source_name: str,
    original_url: str,
    published_at: str = "",
    credibility_grade: str = "A",
) -> Dict[str, Any]:
    ch = db.query(IndustryChainProfile).filter(IndustryChainProfile.sector_key == sector_key).first()
    if not ch:
        raise KeyError("产业档案不存在")

    parsed = urlparse((original_url or "").strip())
    if parsed.scheme not in {"http", "https"} or not parsed.netloc or is_private_or_reserved_ip(parsed.hostname or ""):
        raise ValueError("必须提供有效的公开 http/https 原始公告链接，严禁无公开证据标记有订单")

    clean_title = sanitize_text(title, 200)
    clean_source = sanitize_text(source_name, 100)
    clean_comp = sanitize_text(company_name, 80)
    if len(clean_title) < 6 or not clean_source:
        raise ValueError("订单证据必须包含完整的公告标题与公开信息来源")

    grade = (credibility_grade or "A").strip().upper()
    if grade not in {"A", "B"}:
        raise ValueError("公开订单证据仅接受 A级（官方交易所/巨潮公告）或 B级（授权法定披露媒体）来源")

    evidences = json.loads(ch.order_evidences_json or "[]")
    evidences.insert(
        0,
        {
            "company_name": clean_comp,
            "title": clean_title,
            "source_name": clean_source,
            "credibility_grade": grade,
            "published_at": published_at or datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "original_url": original_url.strip(),
        },
    )
    ch.order_evidences_json = json.dumps(evidences[:30], ensure_ascii=False)
    ch.has_verified_order_evidence = True
    db.commit()
    db.refresh(ch)
    return serialize_chain(ch)
