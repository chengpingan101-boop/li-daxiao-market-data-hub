-- =============================================================================
-- 李大霄投资战略（第三版）智能市场数据中枢 · PostgreSQL 迁移 DDL (app/db/schema.sql)
-- 本地开发使用 SQLAlchemy + SQLite 自动建表；迁移 PostgreSQL 时可直接执行本文件
-- =============================================================================

CREATE TABLE IF NOT EXISTS domain_whitelist (
    id SERIAL PRIMARY KEY,
    domain VARCHAR(255) UNIQUE NOT NULL,
    organization VARCHAR(128) NOT NULL,
    credibility_grade VARCHAR(2) NOT NULL DEFAULT 'C',
    usage_policy TEXT NOT NULL DEFAULT '合规公开只读访问',
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS api_endpoints (
    id VARCHAR(64) PRIMARY KEY,
    name VARCHAR(160) NOT NULL,
    category VARCHAR(32) NOT NULL,
    sub_category VARCHAR(64) NOT NULL DEFAULT '',
    source_org VARCHAR(128) NOT NULL,
    url TEXT NOT NULL,
    method VARCHAR(12) NOT NULL DEFAULT 'GET',
    response_format VARCHAR(32) NOT NULL DEFAULT 'json',
    credibility_grade VARCHAR(2) NOT NULL DEFAULT 'C',
    data_status_hint VARCHAR(24) NOT NULL DEFAULT 'delayed',
    priority INTEGER NOT NULL DEFAULT 50,
    fallback_id VARCHAR(64) NOT NULL DEFAULT '',
    rate_limit_per_min INTEGER NOT NULL DEFAULT 30,
    status VARCHAR(20) NOT NULL DEFAULT 'active',
    connection_status VARCHAR(24) NOT NULL DEFAULT 'unverified',
    total_requests INTEGER NOT NULL DEFAULT 0,
    success_requests INTEGER NOT NULL DEFAULT 0,
    avg_latency_ms DOUBLE PRECISION NOT NULL DEFAULT 0.0,
    last_latency_ms INTEGER NOT NULL DEFAULT 0,
    last_checked_at VARCHAR(40) NOT NULL DEFAULT '',
    last_success_at VARCHAR(40) NOT NULL DEFAULT '',
    last_error TEXT NOT NULL DEFAULT '',
    version VARCHAR(24) NOT NULL DEFAULT 'v1.0.0',
    versions_json TEXT NOT NULL DEFAULT '[]',
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS api_request_logs (
    id SERIAL PRIMARY KEY,
    endpoint_id VARCHAR(64) NOT NULL,
    trigger_type VARCHAR(32) NOT NULL DEFAULT 'manual',
    success BOOLEAN NOT NULL DEFAULT FALSE,
    http_status INTEGER NOT NULL DEFAULT 0,
    latency_ms INTEGER NOT NULL DEFAULT 0,
    items_count INTEGER NOT NULL DEFAULT 0,
    error_message TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS collected_items (
    id SERIAL PRIMARY KEY,
    content_hash VARCHAR(64) UNIQUE NOT NULL,
    category VARCHAR(32) NOT NULL,
    sub_tag VARCHAR(64) NOT NULL DEFAULT '',
    endpoint_id VARCHAR(64) NOT NULL,
    source_name VARCHAR(128) NOT NULL,
    title TEXT NOT NULL,
    summary TEXT NOT NULL DEFAULT '',
    original_url TEXT NOT NULL,
    published_at VARCHAR(40) NOT NULL,
    collected_at VARCHAR(40) NOT NULL,
    updated_at VARCHAR(40) NOT NULL,
    data_status VARCHAR(24) NOT NULL DEFAULT 'delayed',
    credibility_grade VARCHAR(2) NOT NULL DEFAULT 'C',
    credibility_label VARCHAR(40) NOT NULL DEFAULT 'C级·可信第三方公开来源',
    eligible_for_conclusion BOOLEAN NOT NULL DEFAULT TRUE,
    validation_passed BOOLEAN NOT NULL DEFAULT TRUE,
    validation_notes_json TEXT NOT NULL DEFAULT '[]',
    payload_json TEXT NOT NULL DEFAULT '{}',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS validation_reports (
    id SERIAL PRIMARY KEY,
    category VARCHAR(32) NOT NULL,
    endpoint_id VARCHAR(64) NOT NULL DEFAULT '',
    total_count INTEGER NOT NULL DEFAULT 0,
    passed_count INTEGER NOT NULL DEFAULT 0,
    duplicate_count INTEGER NOT NULL DEFAULT 0,
    stale_count INTEGER NOT NULL DEFAULT 0,
    format_error_count INTEGER NOT NULL DEFAULT 0,
    anomaly_count INTEGER NOT NULL DEFAULT 0,
    d_grade_count INTEGER NOT NULL DEFAULT 0,
    summary_json TEXT NOT NULL DEFAULT '{}',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS ai_analysis_reports (
    id VARCHAR(64) PRIMARY KEY,
    title VARCHAR(200) NOT NULL,
    query_topic VARCHAR(200) NOT NULL DEFAULT '今日市场全景复盘',
    analysis_mode VARCHAR(40) NOT NULL DEFAULT 'evidence_rule_engine',
    used_item_ids_json TEXT NOT NULL DEFAULT '[]',
    excluded_d_grade_count INTEGER NOT NULL DEFAULT 0,
    objective_facts TEXT NOT NULL,
    data_sources TEXT NOT NULL,
    event_background TEXT NOT NULL,
    industry_chain_impact TEXT NOT NULL,
    potential_beneficiaries TEXT NOT NULL,
    counter_risks TEXT NOT NULL,
    watch_indicators TEXT NOT NULL,
    fact_vs_inference_note TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS industry_chains (
    sector_key VARCHAR(40) PRIMARY KEY,
    sector_name VARCHAR(80) NOT NULL,
    core_links_json TEXT NOT NULL DEFAULT '[]',
    representative_companies_json TEXT NOT NULL DEFAULT '[]',
    main_business_summary TEXT NOT NULL DEFAULT '',
    order_evidences_json TEXT NOT NULL DEFAULT '[]',
    has_verified_order_evidence BOOLEAN NOT NULL DEFAULT FALSE,
    supply_chain_relations TEXT NOT NULL DEFAULT '',
    recent_financials_json TEXT NOT NULL DEFAULT '{}',
    policy_support_json TEXT NOT NULL DEFAULT '[]',
    key_risks_json TEXT NOT NULL DEFAULT '[]',
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS discovery_tasks (
    id VARCHAR(64) PRIMARY KEY,
    target_url TEXT NOT NULL,
    target_domain VARCHAR(255) NOT NULL,
    data_type VARCHAR(120) NOT NULL,
    category VARCHAR(32) NOT NULL DEFAULT 'C_news',
    target_language VARCHAR(24) NOT NULL DEFAULT 'python',
    engine_mode VARCHAR(40) NOT NULL DEFAULT 'safe_http_inspector',
    status VARCHAR(32) NOT NULL DEFAULT 'completed',
    review_status VARCHAR(32) NOT NULL DEFAULT 'pending',
    test_passed BOOLEAN NOT NULL DEFAULT FALSE,
    test_result_json TEXT NOT NULL DEFAULT '{}',
    sensitive_redacted_json TEXT NOT NULL DEFAULT '[]',
    execution_logs_json TEXT NOT NULL DEFAULT '[]',
    discovered_apis_json TEXT NOT NULL DEFAULT '[]',
    generated_client TEXT NOT NULL DEFAULT '',
    rae_cli_command TEXT NOT NULL DEFAULT '',
    reviewed_by VARCHAR(64) NOT NULL DEFAULT '',
    reviewed_at VARCHAR(40) NOT NULL DEFAULT '',
    review_note TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS system_audit_logs (
    id SERIAL PRIMARY KEY,
    level VARCHAR(16) NOT NULL DEFAULT 'INFO',
    action VARCHAR(64) NOT NULL,
    target VARCHAR(255) NOT NULL DEFAULT '',
    detail_json TEXT NOT NULL DEFAULT '{}',
    client_ip VARCHAR(64) NOT NULL DEFAULT '127.0.0.1',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
