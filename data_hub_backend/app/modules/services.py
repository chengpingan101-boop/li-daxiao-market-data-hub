"""
业务领域服务外观模块 (app/modules/services.py)
汇总 11 大类数据采集、六阶段校验、AI 分析与产业链追踪入口，方便定时任务或 CLI 调用。
"""
from __future__ import annotations

from sqlalchemy.orm import Session

from app.modules.ai_analyzer import generate_structured_report
from app.modules.data_collector import collect_by_category
from app.modules.industry_chains import list_all_chains
from app.modules.seed_data import CATEGORY_META


async def run_full_market_refresh(db: Session, force: bool = False):
    return await collect_by_category(db, category="all", force=force)


async def run_daily_ai_brief(db: Session, topic: str = "今日市场全景复盘"):
    return await generate_structured_report(db, topic=topic)


def get_industry_overview(db: Session):
    return {
        "categories_count": len(CATEGORY_META),
        "chains": list_all_chains(db),
    }
