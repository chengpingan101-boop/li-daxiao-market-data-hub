"""
AI 智能分析中心 (app/modules/ai_analyzer.py)
严格遵守：
1. 事实与推断彻底隔离：仅引用 SQLite/PostgreSQL 中经六阶段校验通过的 A/B/C 级数据；D 级未核实信息自动拦截并计入 excluded_d_grade_count。
2. 固定输出八大结构化板块：
   【客观事实】【数据来源】【事件背景】【产业链影响】【可能受益方向】【反向风险】【后续观察指标】【AI推断与事实的区别】
3. 禁止将新闻炒作直接等同于企业真实业绩增长；禁止把 AI 推断包装成确定性投资建议。
4. 若服务端环境变量配置了 AI_API_KEY，可在锁定客观事实区后调用外部大模型补充逻辑推演；未配置时自动运行「严格事实优先」结构化分析引擎，绝不向前端暴露密钥。
"""
from __future__ import annotations

import json
import time
from datetime import datetime, timezone
from typing import Any, Dict, List

import httpx
from sqlalchemy.orm import Session

from app.config import settings
from app.db.models import AiAnalysisReport, CollectedItem, IndustryChainProfile
from app.modules.data_collector import INDUSTRY_KEYWORDS, ORDER_EVIDENCE_KEYWORDS
from app.modules.seed_data import CATEGORY_META


def _fmt_item_line(it: CollectedItem) -> str:
    cat_name = (CATEGORY_META.get(it.category) or {}).get("name", it.category)
    return (
        f"- [{it.credibility_grade}级|{cat_name}|{it.data_status}] {it.title}"
        f"（来源：{it.source_name}，发布：{it.published_at}，采集：{it.collected_at}）"
    )


async def generate_structured_report(
    db: Session,
    *,
    topic: str = "今日市场全景复盘",
    sector_key: str = "",
) -> AiAnalysisReport:
    all_recent = (
        db.query(CollectedItem)
        .filter(CollectedItem.validation_passed.is_(True))
        .order_by(CollectedItem.id.desc())
        .limit(120)
        .all()
    )

    # 严格排除 D 级未核实数据进入重要结论
    d_grade_items = [x for x in all_recent if x.credibility_grade == "D" or not x.eligible_for_conclusion]
    eligible = [x for x in all_recent if x.credibility_grade in {"A", "B", "C"} and x.eligible_for_conclusion]

    if topic and topic != "今日市场全景复盘":
        kw = topic.strip().lower()
        filtered = [x for x in eligible if kw in f"{x.title} {x.summary} {x.sub_tag}".lower()]
        if filtered:
            eligible = filtered

    if sector_key and sector_key in INDUSTRY_KEYWORDS:
        kws = [k.upper() for k in INDUSTRY_KEYWORDS[sector_key]]
        sec_filtered = [x for x in eligible if any(k in f"{x.title} {x.summary}".upper() for k in kws)]
        if sec_filtered:
            eligible = sec_filtered

    market_items = [x for x in eligible if x.category in {"A_market", "B_capital", "G_global"}][:8]
    policy_items = [x for x in eligible if x.category in {"D_policy", "H_macro"}][:6]
    news_items = [x for x in eligible if x.category in {"C_news", "F_industry", "I_sector_trends"}][:8]
    order_items = [
        x
        for x in eligible
        if x.category in {"E_announcement", "J_fundamentals"}
        or any(k in f"{x.title} {x.summary}" for k in ORDER_EVIDENCE_KEYWORDS)
    ][:6]
    risk_items = [x for x in eligible if x.category == "K_risk"][:4]

    used_items = (market_items + policy_items + news_items + order_items + risk_items)[:24]
    used_ids = [x.id for x in used_items]

    # 1. 【客观事实】
    fact_lines: List[str] = []
    if market_items:
        fact_lines.append("1）市场与资金客观记录：")
        fact_lines.extend(_fmt_item_line(x) for x in market_items)
    else:
        fact_lines.append("1）市场与资金客观记录：当前数据库中暂无已验证的实时/延迟行情记录（请先在数据中枢触发采集，严禁虚构行情）。")

    if policy_items:
        fact_lines.append("2）官方政策与宏观发布：")
        fact_lines.extend(_fmt_item_line(x) for x in policy_items)
    else:
        fact_lines.append("2）官方政策与宏观发布：本期暂无新入库的 A 级部委政策或宏观统计条目。")

    if order_items:
        fact_lines.append("3）上市公司公告与公开订单/经营披露：")
        fact_lines.extend(_fmt_item_line(x) for x in order_items)
    else:
        fact_lines.append("3）上市公司公告与公开订单/经营披露：本期未检索到带公开出处链接的新增订单或合同公告（不凭概念推测订单）。")

    if news_items:
        fact_lines.append("4）重点财经与产业资讯：")
        fact_lines.extend(_fmt_item_line(x) for x in news_items[:5])

    objective_facts = "\n".join(fact_lines)

    # 2. 【数据来源】
    if used_items:
        src_lines = []
        seen_src = set()
        for x in used_items:
            sig = (x.source_name, x.credibility_grade, x.original_url)
            if sig in seen_src:
                continue
            seen_src.add(sig)
            src_lines.append(
                f"- [{x.credibility_grade}级] {x.source_name} | 状态:{x.data_status} | 发布:{x.published_at} | 链接: {x.original_url}"
            )
        data_sources = "\n".join(src_lines)
    else:
        data_sources = "- 当前尚无已入库的 A/B/C 级实时采集记录；本报告仅基于数据库空态与制度框架输出风险提示。"
    if d_grade_items:
        data_sources += f"\n- [安全隔离声明] 已自动排除 {len(d_grade_items)} 条 D级（尚未核实）信息，未纳入重要结论。"

    # 3. 【事件背景】
    event_background = (
        f"分析主题：「{topic}」。本次复盘共核验 A/B/C 级客观记录 {len(used_items)} 条"
        f"（其中行情/资金 {len(market_items)} 条、政策/宏观 {len(policy_items)} 条、公告/订单 {len(order_items)} 条、产业新闻 {len(news_items)} 条、风险警示 {len(risk_items)} 条），"
        f"同时隔离 D 级未核实条目 {len(d_grade_items)} 条。"
        "结合《李大霄投资战略（第三版）》周期与价值框架，须区分短期消息面情绪波动与长期产业资本、估值分红及政策实质落地。"
    )

    # 4. 【产业链影响】
    chains = db.query(IndustryChainProfile).all()
    matched_chains: List[IndustryChainProfile] = []
    corpus = " ".join(f"{x.title} {x.summary}" for x in used_items).upper()
    for ch in chains:
        kws = INDUSTRY_KEYWORDS.get(ch.sector_key, [])
        if (sector_key and ch.sector_key == sector_key) or any(k.upper() in corpus for k in kws):
            matched_chains.append(ch)

    if matched_chains:
        chain_lines = []
        for ch in matched_chains:
            links = " → ".join(json.loads(ch.core_links_json or "[]"))
            ev_count = len(json.loads(ch.order_evidences_json or "[]"))
            order_tag = f"已核验公开订单证据 {ev_count} 条" if ch.has_verified_order_evidence else "尚无已核验公开订单证据（禁止按概念外推）"
            chain_lines.append(f"- 【{ch.sector_name}】核心环节：{links}。传导逻辑：{ch.supply_chain_relations}（订单状态：{order_tag}）")
        industry_chain_impact = "\n".join(chain_lines)
    else:
        industry_chain_impact = (
            "- 本期已验证数据未集中触发六大重点产业（AI/半导体/机器人/卫星互联网/光通信/新能源）的明确单一催化；"
            "建议在「智能产业链追踪」页面结合交易所公告持续核查各环节实际出货与招标进度。"
        )

    # 5. 【可能受益方向】
    if matched_chains:
        ben_lines = [
            "（以下为条件性逻辑推演，非确定性收益承诺，严禁将新闻热点直接等同于企业真实业绩增长）："
        ]
        for ch in matched_chains:
            comps = json.loads(ch.representative_companies_json or "[]")
            comp_str = "、".join(f"{c['name']}({c['code']})" for c in comps[:3])
            ben_lines.append(
                f"- {ch.sector_name}方向：若后续政策细则与下游资本开支落地，具备真实主营业务与现金流支撑的产业链核心环节值得跟踪（代表研究样本：{comp_str}，须以正式财报与中标公告验证）。"
            )
        potential_beneficiaries = "\n".join(ben_lines)
    else:
        potential_beneficiaries = (
            "- 在缺乏新增 A/B 级订单与政策催化证据前，优先关注估值低位、分红率稳定、自由现金流充沛的核心蓝筹研究标的；"
            "严禁在无业绩证据时追逐纯题材概念炒作。"
        )

    # 6. 【反向风险】
    risk_lines = [
        "- 概念炒作与业绩落空风险：新闻曝光、政策表态或概念关联不等于企业签订正式合同，更不等于当期营业收入与经营现金流增长。",
        "- 数据时效与覆盖风险：公开免费行情存在 3-15 秒延迟，部分部委/交易所公告存在发布间隔，任何不可用数据源都可能导致样本偏差。",
    ]
    if risk_items:
        risk_lines.append("- 已采集到的监管/市场风险警示：")
        risk_lines.extend(_fmt_item_line(x) for x in risk_items)
    if matched_chains:
        for ch in matched_chains[:2]:
            for rk in json.loads(ch.key_risks_json or "[]")[:2]:
                risk_lines.append(f"- [{ch.sector_name}产业反向风险] {rk}")
    counter_risks = "\n".join(risk_lines)

    # 7. 【后续观察指标】
    watch_indicators = "\n".join(
        [
            "1. 交易所法定公告与定期报告：重点核查营业收入、扣非净利润、毛利率、合同负债及经营性现金流净额是否同步改善。",
            "2. 公开订单与合同证据：以巨潮资讯网/沪深交易所正式披露的中标通知书、重大合同金额及占营收比例为唯一核验标准。",
            "3. 宏观与流动性指标：跟踪国家统计局月度 CPI/PPI/PMI、央行社融与货币政策工具，以及两市成交额与融资融券余额变化。",
            "4. 外部约束变量：关注美元指数、美债收益率及海外主要科技股资本开支指引波动。",
        ]
    )

    # 8. 【AI推断与事实的区别】
    fact_vs_inference_note = (
        "1. 【客观事实】与【数据来源】两节仅严格引用数据库内经六阶段校验的 A/B/C 级原始记录（已自动排除 D 级未核实数据），不添加任何未经证实的数据。\n"
        "2. 【事件背景】【产业链影响】【可能受益方向】【反向风险】【后续观察指标】属于基于逻辑框架的 AI/规则辅助推演，存在不确定性与前置假设，绝不构成确定性投资建议或买卖承诺。\n"
        "3. 投资决策须独立核对交易所原始公告与定期报告，坚守余钱投资与分散风险纪律。"
    )

    analysis_mode = "evidence_rule_engine"

    # 可选：若服务端环境变量配置了 AI_API_KEY，可在保持事实区不可篡改前提下补充推理层
    if settings.ai_api_key.strip() and used_items:
        try:
            prompt = (
                "你是严谨的中国资本市场研究助手。请仅基于以下已验证客观事实，用简明中文补充一段不超过200字的"
                "「产业链传导逻辑与反向风险校验」，严禁编造数字或把新闻等同于业绩增长，严禁给出确定性买卖建议。\n\n"
                + objective_facts[:2000]
            )
            async with httpx.AsyncClient(timeout=15.0) as client:
                resp = await client.post(
                    f"{settings.ai_api_base_url.rstrip('/')}/chat/completions",
                    headers={"Authorization": f"Bearer {settings.ai_api_key.strip()}"},
                    json={
                        "model": settings.ai_api_model,
                        "messages": [{"role": "user", "content": prompt}],
                        "temperature": 0.2,
                    },
                )
                if resp.status_code == 200:
                    content = (
                        (((resp.json().get("choices") or [{}])[0]).get("message") or {}).get("content") or ""
                    ).strip()
                    if content:
                        industry_chain_impact += f"\n\n[服务端大模型补充逻辑推演（非客观事实）]\n{content}"
                        analysis_mode = "llm_enhanced"
        except Exception:
            # 外部模型不可用时静默回退到严格事实引擎，不伪造
            pass

    report_id = f"rep_{int(time.time() * 1000)}"
    report = AiAnalysisReport(
        id=report_id,
        title=f"{topic} · 事实与推断隔离研报 ({datetime.now(timezone.utc).strftime('%Y-%m-%d %H:%M')} UTC)",
        query_topic=topic,
        analysis_mode=analysis_mode,
        used_item_ids_json=json.dumps(used_ids),
        excluded_d_grade_count=len(d_grade_items),
        objective_facts=objective_facts,
        data_sources=data_sources,
        event_background=event_background,
        industry_chain_impact=industry_chain_impact,
        potential_beneficiaries=potential_beneficiaries,
        counter_risks=counter_risks,
        watch_indicators=watch_indicators,
        fact_vs_inference_note=fact_vs_inference_note,
    )
    db.add(report)
    db.commit()
    db.refresh(report)
    return report


def serialize_report(r: AiAnalysisReport) -> Dict[str, Any]:
    return {
        "id": r.id,
        "title": r.title,
        "query_topic": r.query_topic,
        "analysis_mode": r.analysis_mode,
        "used_item_ids": json.loads(r.used_item_ids_json or "[]"),
        "excluded_d_grade_count": r.excluded_d_grade_count,
        "sections": {
            "【客观事实】": r.objective_facts,
            "【数据来源】": r.data_sources,
            "【事件背景】": r.event_background,
            "【产业链影响】": r.industry_chain_impact,
            "【可能受益方向】": r.potential_beneficiaries,
            "【反向风险】": r.counter_risks,
            "【后续观察指标】": r.watch_indicators,
            "【AI推断与事实的区别】": r.fact_vs_inference_note,
        },
        "created_at": r.created_at.isoformat() if r.created_at else "",
    }
