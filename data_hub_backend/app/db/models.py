"""
SQLAlchemy 2.0 ORM 数据模型 (app/db/models.py)
兼容本地 SQLite 与未来 PostgreSQL 迁移，零业务层代码修改。
"""
from __future__ import annotations

from datetime import datetime, timezone
from sqlalchemy import Boolean, DateTime, Float, Integer, String, Text
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


class Base(DeclarativeBase):
    pass


class DomainWhitelist(Base):
    __tablename__ = "domain_whitelist"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    domain: Mapped[str] = mapped_column(String(255), unique=True, nullable=False, index=True)
    organization: Mapped[str] = mapped_column(String(128), nullable=False)
    credibility_grade: Mapped[str] = mapped_column(String(2), nullable=False, default="C")  # A/B/C/D
    usage_policy: Mapped[str] = mapped_column(Text, nullable=False, default="合规公开只读访问")
    enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)


class ApiEndpoint(Base):
    __tablename__ = "api_endpoints"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    name: Mapped[str] = mapped_column(String(160), nullable=False)
    category: Mapped[str] = mapped_column(String(32), nullable=False, index=True)  # A_market .. K_risk
    sub_category: Mapped[str] = mapped_column(String(64), nullable=False, default="")
    source_org: Mapped[str] = mapped_column(String(128), nullable=False)
    url: Mapped[str] = mapped_column(Text, nullable=False)
    method: Mapped[str] = mapped_column(String(12), nullable=False, default="GET")
    response_format: Mapped[str] = mapped_column(String(32), nullable=False, default="json")
    credibility_grade: Mapped[str] = mapped_column(String(2), nullable=False, default="C")  # A/B/C/D
    data_status_hint: Mapped[str] = mapped_column(String(24), nullable=False, default="delayed")  # realtime/delayed/historical
    priority: Mapped[int] = mapped_column(Integer, nullable=False, default=50)  # 数值越小优先级越高
    fallback_id: Mapped[str] = mapped_column(String(64), nullable=False, default="")
    rate_limit_per_min: Mapped[int] = mapped_column(Integer, nullable=False, default=30)
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="active")  # active/paused
    # 严禁在没有真实接口验证前标为 connected，初始一律 unverified
    connection_status: Mapped[str] = mapped_column(String(24), nullable=False, default="unverified")
    total_requests: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    success_requests: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    avg_latency_ms: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    last_latency_ms: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    last_checked_at: Mapped[str] = mapped_column(String(40), nullable=False, default="")
    last_success_at: Mapped[str] = mapped_column(String(40), nullable=False, default="")
    last_error: Mapped[str] = mapped_column(Text, nullable=False, default="")
    version: Mapped[str] = mapped_column(String(24), nullable=False, default="v1.0.0")
    versions_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now, onupdate=utc_now)


class ApiRequestLog(Base):
    __tablename__ = "api_request_logs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    endpoint_id: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    trigger_type: Mapped[str] = mapped_column(String(32), nullable=False, default="manual")
    success: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    http_status: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    latency_ms: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    items_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    error_message: Mapped[str] = mapped_column(Text, nullable=False, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now, index=True)


class CollectedItem(Base):
    __tablename__ = "collected_items"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    content_hash: Mapped[str] = mapped_column(String(64), unique=True, nullable=False, index=True)
    category: Mapped[str] = mapped_column(String(32), nullable=False, index=True)
    sub_tag: Mapped[str] = mapped_column(String(64), nullable=False, default="")
    endpoint_id: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    source_name: Mapped[str] = mapped_column(String(128), nullable=False)
    title: Mapped[str] = mapped_column(Text, nullable=False)
    summary: Mapped[str] = mapped_column(Text, nullable=False, default="")
    original_url: Mapped[str] = mapped_column(Text, nullable=False)
    published_at: Mapped[str] = mapped_column(String(40), nullable=False)
    collected_at: Mapped[str] = mapped_column(String(40), nullable=False)
    updated_at: Mapped[str] = mapped_column(String(40), nullable=False)
    data_status: Mapped[str] = mapped_column(String(24), nullable=False, default="delayed")  # realtime/delayed/historical/unavailable
    credibility_grade: Mapped[str] = mapped_column(String(2), nullable=False, default="C", index=True)  # A/B/C/D
    credibility_label: Mapped[str] = mapped_column(String(40), nullable=False, default="C级·可信第三方公开来源")
    eligible_for_conclusion: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    validation_passed: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    validation_notes_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    payload_json: Mapped[str] = mapped_column(Text, nullable=False, default="{}")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now, index=True)


class ValidationReport(Base):
    __tablename__ = "validation_reports"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    category: Mapped[str] = mapped_column(String(32), nullable=False, index=True)
    endpoint_id: Mapped[str] = mapped_column(String(64), nullable=False, default="")
    total_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    passed_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    duplicate_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    stale_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    format_error_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    anomaly_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    d_grade_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    summary_json: Mapped[str] = mapped_column(Text, nullable=False, default="{}")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now, index=True)


class AiAnalysisReport(Base):
    __tablename__ = "ai_analysis_reports"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    query_topic: Mapped[str] = mapped_column(String(200), nullable=False, default="今日市场全景复盘")
    analysis_mode: Mapped[str] = mapped_column(String(40), nullable=False, default="evidence_rule_engine")
    used_item_ids_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    excluded_d_grade_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    objective_facts: Mapped[str] = mapped_column(Text, nullable=False)
    data_sources: Mapped[str] = mapped_column(Text, nullable=False)
    event_background: Mapped[str] = mapped_column(Text, nullable=False)
    industry_chain_impact: Mapped[str] = mapped_column(Text, nullable=False)
    potential_beneficiaries: Mapped[str] = mapped_column(Text, nullable=False)
    counter_risks: Mapped[str] = mapped_column(Text, nullable=False)
    watch_indicators: Mapped[str] = mapped_column(Text, nullable=False)
    fact_vs_inference_note: Mapped[str] = mapped_column(Text, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now, index=True)


class IndustryChainProfile(Base):
    __tablename__ = "industry_chains"

    sector_key: Mapped[str] = mapped_column(String(40), primary_key=True)
    sector_name: Mapped[str] = mapped_column(String(80), nullable=False)
    core_links_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    representative_companies_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    main_business_summary: Mapped[str] = mapped_column(Text, nullable=False, default="")
    # 只有找到公开证据才能标记 has_verified_order_evidence = True
    order_evidences_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    has_verified_order_evidence: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    supply_chain_relations: Mapped[str] = mapped_column(Text, nullable=False, default="")
    recent_financials_json: Mapped[str] = mapped_column(Text, nullable=False, default="{}")
    policy_support_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    key_risks_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now, onupdate=utc_now)


class DiscoveryTask(Base):
    __tablename__ = "discovery_tasks"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    target_url: Mapped[str] = mapped_column(Text, nullable=False)
    target_domain: Mapped[str] = mapped_column(String(255), nullable=False)
    data_type: Mapped[str] = mapped_column(String(120), nullable=False)
    category: Mapped[str] = mapped_column(String(32), nullable=False, default="C_news")
    target_language: Mapped[str] = mapped_column(String(24), nullable=False, default="python")
    engine_mode: Mapped[str] = mapped_column(String(40), nullable=False, default="safe_http_inspector")
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="completed")
    review_status: Mapped[str] = mapped_column(String(32), nullable=False, default="pending")
    test_passed: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    test_result_json: Mapped[str] = mapped_column(Text, nullable=False, default="{}")
    sensitive_redacted_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    execution_logs_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    discovered_apis_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    generated_client: Mapped[str] = mapped_column(Text, nullable=False, default="")
    rae_cli_command: Mapped[str] = mapped_column(Text, nullable=False, default="")
    reviewed_by: Mapped[str] = mapped_column(String(64), nullable=False, default="")
    reviewed_at: Mapped[str] = mapped_column(String(40), nullable=False, default="")
    review_note: Mapped[str] = mapped_column(Text, nullable=False, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now, index=True)


class SystemAuditLog(Base):
    __tablename__ = "system_audit_logs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    level: Mapped[str] = mapped_column(String(16), nullable=False, default="INFO")
    action: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    target: Mapped[str] = mapped_column(String(255), nullable=False, default="")
    detail_json: Mapped[str] = mapped_column(Text, nullable=False, default="{}")
    client_ip: Mapped[str] = mapped_column(String(64), nullable=False, default="127.0.0.1")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now, index=True)
