"""
李大霄投资战略（第三版）智能市场数据中枢 · 自动化测试套件 (tests/test_hub.py)
覆盖：
1. SQLite 读写与 11 大类种子初始化（接口初始均为 unverified，禁止未验证标为已连接）
2. 六阶段数据质量验证系统 + A/B/C/D 四级可信度（D级禁止进入核心结论）
3. SSRF 防护、域名白名单拦截、敏感参数脱敏
4. API 管理中心：暂停/恢复、优先级调整、备用源版本递增、审计日志
5. AI 智能分析中心：强制输出八大结构化板块并自动排除 D 级数据
6. 智能产业链追踪系统：默认无订单证据，拒绝无公开链接的伪证据，接受 A 级法披链接后才标为有订单
7. Reverse API Engineer 审核门禁：未测试通过禁止审核上线
"""
from __future__ import annotations

import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.db.database import get_db
from app.db.models import Base, CollectedItem
from app.main import app
from app.modules.data_validator import validate_batch
from app.modules.security import redact_sensitive_headers, redact_sensitive_url, validate_target_url
from app.modules.seed_data import CATEGORY_META, ensure_seed_data


@pytest.fixture()
def client():
    engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
        future=True,
    )
    TestingSessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False, expire_on_commit=False)
    Base.metadata.create_all(bind=engine)
    db = TestingSessionLocal()
    ensure_seed_data(db)
    db.close()

    def override_get_db():
        s = TestingSessionLocal()
        try:
            yield s
        finally:
            s.close()

    app.dependency_overrides[get_db] = override_get_db
    with TestClient(app) as c:
        yield c, TestingSessionLocal
    app.dependency_overrides.clear()


def test_health_and_11_categories_and_unverified_default(client):
    c, _ = client
    r = c.get("/hub/api/health")
    assert r.status_code == 200
    data = r.json()
    assert data["ok"] is True
    assert data["dbDialect"] == "sqlite"
    assert data["endpointsCount"] >= 20
    assert data["chainsCount"] == 6
    assert data["raeEnv"]["autoExecuteGenerated"] is False

    rc = c.get("/hub/api/categories")
    assert rc.status_code == 200
    cats = rc.json()["categories"]
    assert len(cats) == 11
    assert {x["key"] for x in cats} == set(CATEGORY_META.keys())

    # 严格验证：未经真实测试的 API 绝不允许标记为 connected
    re_ep = c.get("/hub/api/endpoints")
    assert re_ep.status_code == 200
    eps = re_ep.json()["items"]
    assert all(e["connectionStatus"] == "unverified" for e in eps)
    # 确认 A股核心指数已包含北证50 (bj899050)
    mkt_ep = next(e for e in eps if e["id"] == "ep_a_mkt_tencent")
    assert "bj899050" in mkt_ep["url"]


def test_security_ssrf_whitelist_and_redaction(client):
    c, _ = client
    wl = ["www.gov.cn", "qt.gtimg.cn"]
    for bad in [
        "http://127.0.0.1:8080/api/status",
        "http://169.254.169.254/latest/meta-data/",
        "file:///C:/Windows/win.ini",
        "https://evil.example.com/api",
    ]:
        ok, _, _ = validate_target_url(bad, wl)
        assert not ok
        r = c.post("/hub/api/discovery/tasks", json={"targetUrl": bad, "dataType": "test", "targetLanguage": "python"})
        assert r.status_code == 403

    # 禁止将 127.0.0.1 加入白名单
    rw = c.post("/hub/api/whitelist", json={"domain": "127.0.0.1", "organization": "bad"})
    assert rw.status_code == 403

    # 脱敏校验
    safe_url, redacted = redact_sensitive_url("https://www.gov.cn/api?token=abc&api_key=sk-123&page=1")
    assert "abc" not in safe_url and "sk-123" not in safe_url and "page=1" in safe_url
    assert set(redacted) == {"token", "api_key"}
    hdrs = redact_sensitive_headers({"Authorization": "Bearer secret", "Cookie": "sid=1", "Accept": "application/json"})
    assert hdrs["Authorization"] == "[REDACTED]" and hdrs["Cookie"] == "[REDACTED]" and hdrs["Accept"] == "application/json"


def test_six_stage_validator_and_grade_d_isolation():
    now = datetime.now(timezone.utc)
    fresh = now.isoformat(timespec="seconds")
    stale = (now - timedelta(hours=300)).isoformat(timespec="seconds")

    batch = [
        {
            "title": "国务院印发推动资本市场高质量发展指导意见",
            "source_name": "国务院",
            "original_url": "https://www.gov.cn/zhengce/1.htm",
            "published_at": fresh,
            "data_status": "delayed",
            "credibility_grade": "A",
        },
        # 重复条
        {
            "title": "国务院印发推动资本市场高质量发展指导意见",
            "source_name": "国务院",
            "original_url": "https://www.gov.cn/zhengce/1.htm",
            "published_at": fresh,
            "data_status": "delayed",
            "credibility_grade": "A",
        },
        # 过期条
        {
            "title": "过期历史消息测试条目",
            "source_name": "国务院",
            "original_url": "https://www.gov.cn/zhengce/old.htm",
            "published_at": stale,
            "data_status": "delayed",
            "credibility_grade": "A",
        },
        # D 级未核实信息（虽可通过格式检查，但 eligible_for_conclusion 必须为 False）
        {
            "title": "某未核实小道传闻测试条目",
            "source_name": "匿名论坛",
            "original_url": "https://example.org/rumor/1",
            "published_at": fresh,
            "data_status": "delayed",
            "credibility_grade": "D",
        },
        # 异常值检测（宽基指数单日 +90% 异常）
        {
            "title": "上证指数异常数据测试",
            "source_name": "测试行情源",
            "original_url": "https://qt.gtimg.cn/q=sh000001",
            "published_at": fresh,
            "data_status": "delayed",
            "credibility_grade": "C",
            "payload": {"price": 3200.0, "pct": 95.0},
        },
    ]

    res = validate_batch(batch, category="A_market", default_grade="C", max_age_hours=72)
    assert res["total"] == 5
    assert res["passed"] == 2  # A级通过 + D级格式通过但隔离
    assert res["duplicates"] == 1
    assert res["stale"] == 1
    assert res["anomalies"] == 1
    assert res["d_grade_count"] == 1
    d_item = next(x for x in res["valid_items"] if x["credibility_grade"] == "D")
    assert d_item["eligible_for_conclusion"] is False


def test_api_manager_priority_fallback_toggle_and_discovery_gate(client):
    c, _ = client
    r_p = c.post("/hub/api/endpoints/priority", json={"id": "ep_a_mkt_tencent", "priority": 5})
    assert r_p.status_code == 200
    assert r_p.json()["endpoint"]["priority"] == 5
    assert r_p.json()["endpoint"]["version"] == "v1.2.0"

    r_f = c.post("/hub/api/endpoints/fallback", json={"id": "ep_a_mkt_tencent", "fallbackId": "ep_a_mkt_eastmoney"})
    assert r_f.status_code == 200
    assert r_f.json()["endpoint"]["version"] == "v1.3.0"

    r_t1 = c.post("/hub/api/endpoints/toggle", json={"id": "ep_a_mkt_tencent"})
    assert r_t1.json()["endpoint"]["status"] == "paused"
    r_t2 = c.post("/hub/api/endpoints/toggle", json={"id": "ep_a_mkt_tencent"})
    assert r_t2.json()["endpoint"]["status"] == "active"
    assert r_t2.json()["endpoint"]["connectionStatus"] == "unverified"

    # Discovery 审核门禁：未实测前禁止 approved
    rd = c.post(
        "/hub/api/discovery/tasks",
        json={"targetUrl": "https://www.gov.cn/zhengce/zuixin/?api_key=secret999", "dataType": "政策列表", "targetLanguage": "python"},
    )
    assert rd.status_code == 201
    task = rd.json()["task"]
    assert "secret999" not in task["targetUrl"]
    r_app = c.post("/hub/api/discovery/review", json={"taskId": task["id"], "decision": "approved"})
    assert r_app.status_code == 400
    r_rej = c.post("/hub/api/discovery/review", json={"taskId": task["id"], "decision": "rejected"})
    assert r_rej.status_code == 200


def test_ai_analysis_eight_sections_and_d_grade_exclusion(client):
    c, SessionLocal = client
    now = datetime.now(timezone.utc).isoformat(timespec="seconds")
    db = SessionLocal()
    # 写入 1 条 A 级政策 + 1 条 D 级未核实传闻
    db.add(
        CollectedItem(
            content_hash="hash_a_policy_1",
            category="D_policy",
            sub_tag="国务院",
            endpoint_id="ep_d_pol_gov",
            source_name="中国政府网（国务院）",
            title="国务院部署人工智能与算力基础设施高质量发展",
            summary="推动国产算力中心建设与行业规范落地。",
            original_url="https://www.gov.cn/zhengce/demo.htm",
            published_at=now,
            collected_at=now,
            updated_at=now,
            data_status="delayed",
            credibility_grade="A",
            credibility_label="A级·官方原始数据",
            eligible_for_conclusion=True,
            validation_passed=True,
        )
    )
    db.add(
        CollectedItem(
            content_hash="hash_d_rumor_1",
            category="C_news",
            sub_tag="传闻",
            endpoint_id="ep_c_news_cls",
            source_name="未核实来源",
            title="未核实小道传闻某公司获百亿秘密订单",
            summary="无公告依据。",
            original_url="https://example.org/rumor",
            published_at=now,
            collected_at=now,
            updated_at=now,
            data_status="delayed",
            credibility_grade="D",
            credibility_label="D级·尚未核实的信息",
            eligible_for_conclusion=False,
            validation_passed=True,
        )
    )
    db.commit()
    db.close()

    r = c.post("/hub/api/ai-analysis/generate", json={"topic": "人工智能政策复盘", "sector_key": "ai"})
    assert r.status_code == 201
    rep = r.json()["report"]
    assert rep["excluded_d_grade_count"] == 1
    expected_keys = {
        "【客观事实】",
        "【数据来源】",
        "【事件背景】",
        "【产业链影响】",
        "【可能受益方向】",
        "【反向风险】",
        "【后续观察指标】",
        "【AI推断与事实的区别】",
    }
    assert set(rep["sections"].keys()) == expected_keys
    assert "国务院部署人工智能" in rep["sections"]["【客观事实】"]
    assert "百亿秘密订单" not in rep["sections"]["【客观事实】"]


def test_industry_chain_evidence_only_order_policy(client):
    c, _ = client
    r = c.get("/hub/api/industry-chains")
    assert r.status_code == 200
    chains = r.json()["items"]
    assert len(chains) == 6
    # 默认无公开订单证据，严禁标为 True
    assert all(ch["has_verified_order_evidence"] is False for ch in chains)

    # 拒绝无公开链接或 C/D 级来源标记订单
    r_bad = c.post(
        "/hub/api/industry-chains/ai/order-evidence",
        json={
            "company_name": "测试公司",
            "title": "网传大订单没有公告链接",
            "source_name": "某股吧",
            "original_url": "ftp://invalid-scheme.example.com/doc",
            "credibility_grade": "A",
        },
    )
    assert r_bad.status_code == 400

    r_bad_grade = c.post(
        "/hub/api/industry-chains/ai/order-evidence",
        json={
            "company_name": "测试公司",
            "title": "第三方未核实订单消息测试",
            "source_name": "匿名博客",
            "original_url": "https://example.org/post/1",
            "credibility_grade": "D",
        },
    )
    assert r_bad_grade.status_code == 400

    # 提供 A 级法定公告公开链接后，允许标记 has_verified_order_evidence = True
    r_ok = c.post(
        "/hub/api/industry-chains/ai/order-evidence",
        json={
            "company_name": "某算力设备龙头",
            "title": "关于签署算力服务器重大采购合同的公告",
            "source_name": "巨潮资讯网",
            "original_url": "http://www.cninfo.com.cn/new/disclosure/detail?stockCode=000001",
            "credibility_grade": "A",
        },
    )
    assert r_ok.status_code == 201
    assert r_ok.json()["item"]["has_verified_order_evidence"] is True
    assert len(r_ok.json()["item"]["order_evidences"]) == 1


def test_public_unified_serving_and_security_isolation(client):
    c, _ = client
    # 1. 公开页面与静态资源均可正常访问
    for pub_path in ["/", "/news.html", "/data-hub.html", "/ai-analysis.html", "/industry-chain.html", "/css/hub.css", "/js/hub-common.js"]:
        r = c.get(pub_path)
        assert r.status_code == 200, f"Expected 200 for {pub_path}, got {r.status_code}"

    # 2. 敏感配置文件与服务端源码严格返回 404（绝不泄露密钥或数据库）
    for secret_path in ["/server/config.json", "/server/db/store.json", "/data_hub_backend/.env.example", "/data_hub_backend/app/main.py"]:
        r = c.get(secret_path)
        assert r.status_code == 404, f"Sensitive file leaked: {secret_path}"

    # 3. 模拟公网访客（带 Cloudflare/反代头）：只读放行，管理写接口 403 拦截
    pub_headers = {"CF-Connecting-IP": "203.0.113.88"}
    assert c.get("/hub/api/data/feed", headers=pub_headers).status_code == 200
    assert c.get("/hub/api/industry-chains", headers=pub_headers).status_code == 200
    assert c.post("/hub/api/whitelist", json={"domain": "test.org", "organization": "x"}, headers=pub_headers).status_code == 403
    assert c.post("/hub/api/endpoints/toggle", json={"id": "ep_a_mkt_tencent"}, headers=pub_headers).status_code == 403

