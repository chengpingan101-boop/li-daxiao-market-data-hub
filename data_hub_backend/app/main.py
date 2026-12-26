"""
李大霄投资战略（第三版）智能市场数据中枢 · FastAPI 主服务 (app/main.py)
- 运行于 Python 3.14 + FastAPI + SQLAlchemy (本地 SQLite / 可迁移 PostgreSQL)
- 独立运行于 8090 端口，绝不修改、不阻塞原有 8080 端口服务与 store.json
"""
from __future__ import annotations

import asyncio
import json
import platform
import shutil
import time
from contextlib import asynccontextmanager, suppress
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from fastapi import Depends, FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.config import BACKEND_ROOT, settings
from app.db.database import SessionLocal, get_db, init_db
from app.db.models import (
    AiAnalysisReport,
    ApiEndpoint,
    ApiRequestLog,
    CollectedItem,
    DiscoveryTask,
    DomainWhitelist,
    IndustryChainProfile,
    SystemAuditLog,
    ValidationReport,
)
from app.modules.ai_analyzer import generate_structured_report, serialize_report
from app.modules.api_discovery import check_rae_environment, generate_client_code
from app.modules.data_collector import collect_by_category, execute_endpoint_call
from app.modules.data_validator import CREDIBILITY_MAP, validate_batch
from app.modules.industry_chains import add_verified_order_evidence, list_all_chains, serialize_chain
from app.modules.security import (
    SlidingWindowRateLimiter,
    is_private_or_reserved_ip,
    redact_sensitive_url,
    sanitize_text,
    validate_target_url,
)
from app.modules.seed_data import CATEGORY_META, ensure_seed_data


START_MONOTONIC = time.monotonic()
rate_limiter = SlidingWindowRateLimiter(max_requests=settings.rate_limit_per_minute, window_seconds=60)
scheduler_state: Dict[str, Any] = {
    "enabled": settings.scheduler_enabled,
    "interval_seconds": settings.scheduler_interval_seconds,
    "last_run_at": "",
    "runs_completed": 0,
    "last_error": "",
}


async def _background_scheduler():
    """异步后台定时更新协程（不阻塞接口响应）。"""
    while True:
        await asyncio.sleep(max(30, settings.scheduler_interval_seconds))
        if not settings.scheduler_enabled:
            continue
        db = SessionLocal()
        try:
            await collect_by_category(db, category="A_market", force=False)
            await collect_by_category(db, category="C_news", force=False)
            scheduler_state["last_run_at"] = datetime.now(timezone.utc).isoformat(timespec="seconds")
            scheduler_state["runs_completed"] += 1
            scheduler_state["last_error"] = ""
        except Exception as exc:
            scheduler_state["last_error"] = f"{type(exc).__name__}: {exc}"
        finally:
            db.close()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    init_db()
    db = SessionLocal()
    try:
        ensure_seed_data(db)
    finally:
        db.close()

    task = None
    if settings.scheduler_enabled and settings.scheduler_interval_seconds > 0:
        task = asyncio.create_task(_background_scheduler())
    try:
        yield
    finally:
        if task:
            task.cancel()
            with suppress(asyncio.CancelledError):
                await task


app = FastAPI(
    title="李大霄投资战略（第三版）智能市场数据中枢 API",
    version="2.0.0",
    description="独立运行于 8090 端口的 11 类市场数据采集、六阶段质量验证、API 管理、AI 事实/推断分离分析与智能产业链追踪平台。",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[o.strip() for o in settings.allowed_origins.split(",") if o.strip()],
    allow_origin_regex=r"^https://([a-z0-9-]+\.github\.io|[a-z0-9-]+\.trycloudflare\.com|[a-z0-9-]+\.onrender\.com|[a-z0-9-]+\.vercel\.app)$",
    allow_credentials=False,
    allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allow_headers=["*"],
)


SITE_ROOT = BACKEND_ROOT.parent
PUBLIC_HTML_PAGES = {
    "index.html",
    "news.html",
    "data-hub.html",
    "api-manager.html",
    "ai-analysis.html",
    "industry-chain.html",
    "ai-engineer.html",
    "screener.html",
    "quant.html",
    "reader.html",
    "global.html",
}

def _is_public_forwarded_request(request: Request) -> bool:
    """判断请求是否来自公网隧道/反向代理（如 Cloudflare Tunnel / Render / Nginx）。"""
    if request.headers.get("cf-connecting-ip") or request.headers.get("x-forwarded-for"):
        return True
    host = (request.client.host if request.client else "127.0.0.1") or ""
    return host not in {"127.0.0.1", "::1", "localhost", "testclient"}


def _require_admin_access(request: Request) -> None:
    """公网访问时保护管理/写接口，防止公网陌生人篡改白名单、暂停数据源或滥用探测。"""
    if not settings.public_readonly_protect:
        return
    if not _is_public_forwarded_request(request):
        return
    token = (settings.admin_api_token or "").strip()
    supplied = (request.headers.get("x-admin-token") or "").strip()
    if token and supplied == token:
        return
    raise HTTPException(
        status_code=403,
        detail="公网公开访问模式下当前操作仅限管理员（本机访问或携带 X-Admin-Token）。公开访客可自由浏览所有行情、资讯、验证报告、产业链与 AI 研报。",
    )


def _check_rate(request: Request, bucket: str = "hub"):
    ip = request.client.host if request.client else "127.0.0.1"
    if not rate_limiter.allow(f"{bucket}:{ip}"):
        raise HTTPException(status_code=429, detail="请求频率超限 (HTTP 429)，请稍后重试")


def _audit(db: Session, level: str, action: str, target: str, detail: Dict[str, Any], request: Optional[Request] = None):
    ip = request.client.host if request and request.client else "127.0.0.1"
    db.add(
        SystemAuditLog(
            level=level,
            action=action,
            target=str(target)[:255],
            detail_json=json.dumps(detail, ensure_ascii=False),
            client_ip=ip,
        )
    )


def _serialize_endpoint(ep: ApiEndpoint) -> Dict[str, Any]:
    sr = round((ep.success_requests / ep.total_requests) * 100, 1) if ep.total_requests > 0 else None
    return {
        "id": ep.id,
        "name": ep.name,
        "category": ep.category,
        "categoryName": (CATEGORY_META.get(ep.category) or {}).get("name", ep.category),
        "subCategory": ep.sub_category,
        "sourceOrg": ep.source_org,
        "url": ep.url,
        "method": ep.method,
        "format": ep.response_format,
        "credibilityGrade": ep.credibility_grade,
        "credibilityLabel": (CREDIBILITY_MAP.get(ep.credibility_grade) or CREDIBILITY_MAP["D"])["label"],
        "dataStatusHint": ep.data_status_hint,
        "priority": ep.priority,
        "fallbackId": ep.fallback_id,
        "rateLimitPerMin": ep.rate_limit_per_min,
        "status": ep.status,
        "connectionStatus": ep.connection_status,
        "health": ep.connection_status,
        "totalRequests": ep.total_requests,
        "successRequests": ep.success_requests,
        "successRate": sr,
        "avgLatencyMs": ep.avg_latency_ms,
        "lastLatencyMs": ep.last_latency_ms,
        "lastCheckedAt": ep.last_checked_at,
        "lastUpdatedAt": ep.last_checked_at,
        "lastSuccessAt": ep.last_success_at,
        "lastError": ep.last_error,
        "version": ep.version,
        "versions": json.loads(ep.versions_json or "[]"),
    }


def _serialize_item(it: CollectedItem) -> Dict[str, Any]:
    return {
        "id": it.id,
        "contentHash": it.content_hash,
        "category": it.category,
        "categoryName": (CATEGORY_META.get(it.category) or {}).get("name", it.category),
        "subTag": it.sub_tag,
        "endpointId": it.endpoint_id,
        "sourceName": it.source_name,
        "title": it.title,
        "summary": it.summary,
        "originalUrl": it.original_url,
        "publishedAt": it.published_at,
        "collectedAt": it.collected_at,
        "updatedAt": it.updated_at,
        "dataStatus": it.data_status,
        "credibilityGrade": it.credibility_grade,
        "credibilityLabel": it.credibility_label,
        "eligibleForConclusion": it.eligible_for_conclusion,
        "validationPassed": it.validation_passed,
        "validationNotes": json.loads(it.validation_notes_json or "[]"),
        "payload": json.loads(it.payload_json or "{}"),
    }


def _serialize_task(t: DiscoveryTask) -> Dict[str, Any]:
    return {
        "id": t.id,
        "targetUrl": t.target_url,
        "targetDomain": t.target_domain,
        "dataType": t.data_type,
        "category": t.category,
        "targetLanguage": t.target_language,
        "engineMode": t.engine_mode,
        "status": t.status,
        "reviewStatus": t.review_status,
        "testPassed": t.test_passed,
        "testResult": json.loads(t.test_result_json or "{}") or None,
        "sensitiveRedacted": json.loads(t.sensitive_redacted_json or "[]"),
        "executionLogs": json.loads(t.execution_logs_json or "[]"),
        "discoveredApis": json.loads(t.discovered_apis_json or "[]"),
        "generatedClient": t.generated_client,
        "raeCliCommand": t.rae_cli_command,
        "reviewedBy": t.reviewed_by,
        "reviewedAt": t.reviewed_at,
        "reviewNote": t.review_note,
        "createdAt": t.created_at.isoformat() if t.created_at else "",
    }


# ==================== Pydantic Request Schemas ====================

class WhitelistAddReq(BaseModel):
    domain: str = Field(..., min_length=3, max_length=255)
    organization: str = Field(default="")
    credibility_grade: str = Field(default="B")
    usage_policy: str = Field(default="人工审批公开只读访问")


class EndpointIdReq(BaseModel):
    id: str = Field(..., min_length=2, max_length=64)
    force: bool = Field(default=True)


class FallbackUpdateReq(BaseModel):
    id: str = Field(..., min_length=2, max_length=64)
    fallbackId: Optional[str] = None
    fallbackEndpointId: Optional[str] = None


class PriorityUpdateReq(BaseModel):
    id: str = Field(..., min_length=2, max_length=64)
    priority: int = Field(..., ge=1, le=999)


class CollectorRunReq(BaseModel):
    category: str = Field(default="all")
    force: bool = Field(default=False)


class ValidateBatchReq(BaseModel):
    category: str = Field(default="C_news")
    default_grade: str = Field(default="C")
    items: List[Dict[str, Any]] = Field(default_factory=list)


class AiGenerateReq(BaseModel):
    topic: str = Field(default="今日市场全景复盘", max_length=160)
    sector_key: str = Field(default="", max_length=40)


class OrderEvidenceReq(BaseModel):
    company_name: str = Field(..., min_length=1, max_length=80)
    title: str = Field(..., min_length=6, max_length=200)
    source_name: str = Field(..., min_length=2, max_length=100)
    original_url: str = Field(..., min_length=10, max_length=1000)
    published_at: str = Field(default="")
    credibility_grade: str = Field(default="A")


class DiscoveryCreateReq(BaseModel):
    targetUrl: Optional[str] = None
    target_url: Optional[str] = None
    dataType: Optional[str] = None
    data_type: Optional[str] = None
    category: str = Field(default="C_news")
    targetLanguage: Optional[str] = None
    target_language: Optional[str] = None


class DiscoveryTestReq(BaseModel):
    taskId: Optional[str] = None
    id: Optional[str] = None
    endpointUrl: Optional[str] = None


class DiscoveryReviewReq(BaseModel):
    taskId: Optional[str] = None
    id: Optional[str] = None
    decision: str = Field(..., pattern="^(approved|rejected)$")
    reviewer: str = Field(default="admin")
    reviewNote: Optional[str] = None
    note: Optional[str] = None


# ==================== Routes ====================

@app.get("/hub/api/health")
def hub_health(db: Session = Depends(get_db)):
    rae_env = check_rae_environment()
    return {
        "ok": True,
        "service": "ldx-market-data-hub-fastapi",
        "version": "2.0.0",
        "port": settings.hub_port,
        "pythonVersion": platform.python_version(),
        "dbDialect": settings.db_dialect(),
        "serverTime": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "uptimeSeconds": int(time.monotonic() - START_MONOTONIC),
        "endpointsCount": db.query(func.count(ApiEndpoint.id)).scalar() or 0,
        "collectedCount": db.query(func.count(CollectedItem.id)).scalar() or 0,
        "reportsCount": db.query(func.count(AiAnalysisReport.id)).scalar() or 0,
        "chainsCount": db.query(func.count(IndustryChainProfile.sector_key)).scalar() or 0,
        "tasksCount": db.query(func.count(DiscoveryTask.id)).scalar() or 0,
        "aiKeyMasked": settings.masked_ai_key(),
        "scheduler": scheduler_state,
        "raeEnv": {
            "raeInstalled": rae_env.get("rae_installed", False),
            "agyInstalled": rae_env.get("agy_installed", False),
            "pythonReal": True,
            "pythonVersion": platform.python_version(),
            "nodeInstalled": bool(shutil.which("node")),
            "uvInstalled": bool(shutil.which("uv")),
            "psqlInstalled": bool(shutil.which("psql")),
            "autoExecuteGenerated": False,
            "readyForRaeCli": bool(rae_env.get("rae_installed") and shutil.which("node")),
            "installHint": "uv tool install reverse-api-engineer",
        },
    }


@app.get("/hub/api/env/check")
def env_check(db: Session = Depends(get_db)):
    h = hub_health(db)
    return {
        "ok": True,
        "pythonVersion": h["pythonVersion"],
        "dbDialect": h["dbDialect"],
        "aiKeyMasked": h["aiKeyMasked"],
        "env": h["raeEnv"],
    }


@app.get("/hub/api/categories")
def get_categories(db: Session = Depends(get_db)):
    out = []
    for key, meta in CATEGORY_META.items():
        eps = db.query(ApiEndpoint).filter(ApiEndpoint.category == key).all()
        item_cnt = db.query(func.count(CollectedItem.id)).filter(CollectedItem.category == key).scalar() or 0
        failed_cnt = sum(1 for e in eps if e.connection_status == "failed")
        connected_cnt = sum(1 for e in eps if e.connection_status == "connected")
        unverified_cnt = sum(1 for e in eps if e.connection_status == "unverified")
        out.append(
            {
                "key": key,
                "code": meta["code"],
                "name": meta["name"],
                "desc": meta["desc"],
                "endpointsCount": len(eps),
                "connectedCount": connected_cnt,
                "failedCount": failed_cnt,
                "unverifiedCount": unverified_cnt,
                "itemsCount": item_cnt,
            }
        )
    return {"ok": True, "categories": out}


@app.get("/hub/api/whitelist")
def get_whitelist(db: Session = Depends(get_db)):
    rows = db.query(DomainWhitelist).order_by(DomainWhitelist.id.desc()).all()
    return {
        "ok": True,
        "items": [
            {
                "id": r.id,
                "domain": r.domain,
                "organization": r.organization,
                "credibilityGrade": r.credibility_grade,
                "usagePolicy": r.usage_policy,
                "enabled": r.enabled,
                "createdAt": r.created_at.isoformat() if r.created_at else "",
            }
            for r in rows
        ],
    }


@app.post("/hub/api/whitelist", status_code=201)
def add_whitelist(req: WhitelistAddReq, request: Request, db: Session = Depends(get_db)):
    _check_rate(request)
    _require_admin_access(request)
    dom = req.domain.lower().strip().replace("https://", "").replace("http://", "").split("/")[0]
    if is_private_or_reserved_ip(dom):
        _audit(db, "WARN", "whitelist_ssrf_blocked", dom, {"reason": "禁止加入本地或私有 IP"}, request)
        db.commit()
        raise HTTPException(status_code=403, detail="安全拦截：禁止将本地或内网 IP 加入白名单")

    grade = req.credibility_grade.strip().upper()
    if grade not in CREDIBILITY_MAP:
        grade = "C"

    exists = db.query(DomainWhitelist).filter(DomainWhitelist.domain == dom).first()
    if not exists:
        db.add(
            DomainWhitelist(
                domain=dom,
                organization=sanitize_text(req.organization or dom, 120),
                credibility_grade=grade,
                usage_policy=sanitize_text(req.usage_policy, 300),
                enabled=True,
            )
        )
        _audit(db, "INFO", "whitelist_add", dom, {"grade": grade}, request)
        db.commit()
    return get_whitelist(db)


@app.get("/hub/api/endpoints")
def list_endpoints(category: str = Query(default="all"), db: Session = Depends(get_db)):
    q = db.query(ApiEndpoint)
    if category and category != "all":
        q = q.filter(ApiEndpoint.category == category)
    rows = q.order_by(ApiEndpoint.category.asc(), ApiEndpoint.priority.asc(), ApiEndpoint.id.asc()).all()
    return {"ok": True, "items": [_serialize_endpoint(r) for r in rows]}


@app.post("/hub/api/endpoints/test")
async def test_endpoint(req: EndpointIdReq, request: Request, db: Session = Depends(get_db)):
    _check_rate(request)
    _require_admin_access(request)
    ep = db.query(ApiEndpoint).filter(ApiEndpoint.id == req.id).first()
    if not ep:
        raise HTTPException(status_code=404, detail="接口不存在")
    res = await execute_endpoint_call(db, ep, trigger="manual_test", store_items=True, force=req.force)
    _audit(db, "INFO" if res["ok"] else "WARN", "endpoint_test", ep.id, res, request)
    db.commit()
    db.refresh(ep)
    return {"ok": True, "result": res, "endpoint": _serialize_endpoint(ep)}


@app.post("/hub/api/endpoints/toggle")
def toggle_endpoint(req: EndpointIdReq, request: Request, db: Session = Depends(get_db)):
    _check_rate(request)
    _require_admin_access(request)
    ep = db.query(ApiEndpoint).filter(ApiEndpoint.id == req.id).first()
    if not ep:
        raise HTTPException(status_code=404, detail="接口不存在")
    ep.status = "active" if ep.status == "paused" else "paused"
    if ep.status == "paused":
        ep.connection_status = "paused"
    elif ep.connection_status == "paused":
        # 恢复后若从未实测成功则保持 unverified，绝不伪造已连接
        ep.connection_status = "connected" if ep.last_success_at else "unverified"
    _audit(db, "INFO", "endpoint_toggle", ep.id, {"status": ep.status}, request)
    db.commit()
    db.refresh(ep)
    return {"ok": True, "endpoint": _serialize_endpoint(ep)}


@app.post("/hub/api/endpoints/fallback")
def update_fallback(req: FallbackUpdateReq, request: Request, db: Session = Depends(get_db)):
    _check_rate(request)
    _require_admin_access(request)
    ep = db.query(ApiEndpoint).filter(ApiEndpoint.id == req.id).first()
    if not ep:
        raise HTTPException(status_code=404, detail="接口不存在")
    fb = req.fallbackId if req.fallbackId is not None else (req.fallbackEndpointId or "")
    ep.fallback_id = fb.strip()
    versions = json.loads(ep.versions_json or "[]")
    new_ver = f"v1.{len(versions) + 1}.0"
    ep.version = new_ver
    versions.insert(
        0,
        {
            "version": new_ver,
            "date": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "note": f"更新备用数据源为 {ep.fallback_id or '无'}",
        },
    )
    ep.versions_json = json.dumps(versions[:30], ensure_ascii=False)
    _audit(db, "INFO", "endpoint_fallback_update", ep.id, {"fallback_id": ep.fallback_id, "version": new_ver}, request)
    db.commit()
    db.refresh(ep)
    return {"ok": True, "endpoint": _serialize_endpoint(ep)}


@app.post("/hub/api/endpoints/priority")
def update_priority(req: PriorityUpdateReq, request: Request, db: Session = Depends(get_db)):
    _check_rate(request)
    _require_admin_access(request)
    ep = db.query(ApiEndpoint).filter(ApiEndpoint.id == req.id).first()
    if not ep:
        raise HTTPException(status_code=404, detail="接口不存在")
    old_p = ep.priority
    ep.priority = req.priority
    versions = json.loads(ep.versions_json or "[]")
    new_ver = f"v1.{len(versions) + 1}.0"
    ep.version = new_ver
    versions.insert(
        0,
        {
            "version": new_ver,
            "date": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "note": f"数据源优先级由 {old_p} 调整为 {req.priority}",
        },
    )
    ep.versions_json = json.dumps(versions[:30], ensure_ascii=False)
    _audit(db, "INFO", "endpoint_priority_update", ep.id, {"old": old_p, "new": req.priority}, request)
    db.commit()
    db.refresh(ep)
    return {"ok": True, "endpoint": _serialize_endpoint(ep)}


@app.post("/hub/api/collector/run")
async def run_collector(req: CollectorRunReq, request: Request, db: Session = Depends(get_db)):
    _check_rate(request, "collector")
    _require_admin_access(request)
    return await collect_by_category(db, category=req.category or "all", force=req.force)


@app.get("/hub/api/data/feed")
def get_data_feed(
    category: str = Query(default="all"),
    grade: str = Query(default="all"),
    data_status: str = Query(default="all"),
    q: str = Query(default=""),
    limit: int = Query(default=80, ge=1, le=300),
    db: Session = Depends(get_db),
):
    query = db.query(CollectedItem)
    if category and category != "all":
        query = query.filter(CollectedItem.category == category)
    if grade and grade != "all":
        query = query.filter(CollectedItem.credibility_grade == grade.upper())
    if data_status and data_status != "all":
        query = query.filter(CollectedItem.data_status == data_status.lower())
    if q.strip():
        like_pat = f"%{q.strip()}%"
        query = query.filter((CollectedItem.title.ilike(like_pat)) | (CollectedItem.summary.ilike(like_pat)))

    items = query.order_by(CollectedItem.id.desc()).limit(limit).all()

    ep_q = db.query(ApiEndpoint).filter(ApiEndpoint.connection_status.in_(["failed", "unverified"]))
    if category and category != "all":
        ep_q = ep_q.filter(ApiEndpoint.category == category)
    unavailable_eps = ep_q.order_by(ApiEndpoint.priority.asc()).all()

    reports = db.query(ValidationReport).order_by(ValidationReport.id.desc()).limit(12).all()

    return {
        "ok": True,
        "category": category,
        "updatedAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "quoteDelayNotice": "A股与国际公开行情存在约 3~15 秒延迟，宏观与融资融券属历史披露数据；不可用源已显式标明，绝不伪造替代数据。",
        "items": [_serialize_item(x) for x in items],
        "failedEndpoints": [
            {
                "id": e.id,
                "name": e.name,
                "category": e.category,
                "connectionStatus": e.connection_status,
                "error": e.last_error or ("尚未执行首次实测验证（unverified）" if e.connection_status == "unverified" else "采集失败"),
                "lastCheckedAt": e.last_checked_at,
                "lastSuccessAt": e.last_success_at,
            }
            for e in unavailable_eps
        ],
        "latestReports": [
            {
                "id": r.id,
                "category": r.category,
                "endpointId": r.endpoint_id,
                "total": r.total_count,
                "passed": r.passed_count,
                "duplicates": r.duplicate_count,
                "stale": r.stale_count,
                "formatErrors": r.format_error_count,
                "anomalies": r.anomaly_count,
                "dGradeCount": r.d_grade_count,
                "createdAt": r.created_at.isoformat() if r.created_at else "",
            }
            for r in reports
        ],
    }


@app.get("/hub/api/validator/reports")
def get_validator_reports(limit: int = Query(default=30, ge=1, le=200), db: Session = Depends(get_db)):
    rows = db.query(ValidationReport).order_by(ValidationReport.id.desc()).limit(limit).all()
    return {
        "ok": True,
        "items": [
            {
                "id": r.id,
                "category": r.category,
                "endpointId": r.endpoint_id,
                "total": r.total_count,
                "passed": r.passed_count,
                "duplicates": r.duplicate_count,
                "stale": r.stale_count,
                "formatErrors": r.format_error_count,
                "anomalies": r.anomaly_count,
                "dGradeCount": r.d_grade_count,
                "createdAt": r.created_at.isoformat() if r.created_at else "",
            }
            for r in rows
        ],
    }


@app.post("/hub/api/validator/check")
def check_validation_batch(req: ValidateBatchReq, request: Request):
    _check_rate(request)
    res = validate_batch(req.items, category=req.category, default_grade=req.default_grade)
    return {"ok": True, "report": res}


# ==================== AI 智能分析中心 ====================

@app.get("/hub/api/ai-analysis/reports")
def list_ai_reports(limit: int = Query(default=20, ge=1, le=100), db: Session = Depends(get_db)):
    rows = db.query(AiAnalysisReport).order_by(AiAnalysisReport.created_at.desc()).limit(limit).all()
    return {"ok": True, "aiKeyMasked": settings.masked_ai_key(), "items": [serialize_report(r) for r in rows]}


@app.post("/hub/api/ai-analysis/generate", status_code=201)
async def create_ai_report(req: AiGenerateReq, request: Request, db: Session = Depends(get_db)):
    _check_rate(request, "ai")
    report = await generate_structured_report(db, topic=sanitize_text(req.topic, 160), sector_key=req.sector_key.strip())
    _audit(db, "INFO", "ai_analysis_generated", report.id, {"topic": report.query_topic, "mode": report.analysis_mode}, request)
    db.commit()
    return {"ok": True, "report": serialize_report(report)}


# ==================== 智能产业链追踪系统 ====================

@app.get("/hub/api/industry-chains")
def get_industry_chains(db: Session = Depends(get_db)):
    return {"ok": True, "items": list_all_chains(db)}


@app.get("/hub/api/industry-chains/{sector_key}")
def get_single_industry_chain(sector_key: str, db: Session = Depends(get_db)):
    ch = db.query(IndustryChainProfile).filter(IndustryChainProfile.sector_key == sector_key).first()
    if not ch:
        raise HTTPException(status_code=404, detail="产业档案不存在")
    return {"ok": True, "item": serialize_chain(ch)}


@app.post("/hub/api/industry-chains/{sector_key}/order-evidence", status_code=201)
def post_order_evidence(sector_key: str, req: OrderEvidenceReq, request: Request, db: Session = Depends(get_db)):
    _check_rate(request)
    _require_admin_access(request)
    try:
        updated = add_verified_order_evidence(
            db,
            sector_key,
            company_name=req.company_name,
            title=req.title,
            source_name=req.source_name,
            original_url=req.original_url,
            published_at=req.published_at,
            credibility_grade=req.credibility_grade,
        )
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    _audit(db, "INFO", "order_evidence_added", sector_key, {"company": req.company_name, "url": req.original_url}, request)
    db.commit()
    return {"ok": True, "item": updated}


# ==================== AI 接口工程师 (Reverse API Engineer) ====================

@app.get("/hub/api/discovery/tasks")
def list_discovery_tasks(db: Session = Depends(get_db)):
    rows = db.query(DiscoveryTask).order_by(DiscoveryTask.created_at.desc()).limit(50).all()
    return {"ok": True, "items": [_serialize_task(r) for r in rows]}


@app.post("/hub/api/discovery/tasks", status_code=201)
def create_discovery_task(req: DiscoveryCreateReq, request: Request, db: Session = Depends(get_db)):
    _check_rate(request, "discovery")
    _require_admin_access(request)
    in_url = (req.targetUrl or req.target_url or "").strip()
    in_type = sanitize_text(req.dataType or req.data_type or "", 120)
    lang = (req.targetLanguage or req.target_language or "python").strip().lower()
    if not in_url or not in_type:
        raise HTTPException(status_code=400, detail="请填写公开网站 URL 和目标数据类型")
    if lang not in {"python", "javascript", "typescript"}:
        lang = "python"

    wl = [r.domain for r in db.query(DomainWhitelist).filter(DomainWhitelist.enabled.is_(True)).all()]
    safe, dom, reason = validate_target_url(in_url, wl, check_dns=False)
    if not safe:
        _audit(db, "WARN", "discovery_blocked", dom or in_url, {"reason": reason}, request)
        db.commit()
        raise HTTPException(status_code=403, detail=reason)

    safe_url, redacted_fields = redact_sensitive_url(in_url)
    code = generate_client_code(safe_url, lang, in_type)
    tid = f"disc_{int(time.time() * 1000)}"
    now_iso = datetime.now(timezone.utc).isoformat(timespec="seconds")

    task = DiscoveryTask(
        id=tid,
        target_url=safe_url,
        target_domain=dom,
        data_type=in_type,
        category=req.category or "C_news",
        target_language=lang,
        engine_mode="safe_http_inspector",
        status="pending_review",
        review_status="pending",
        test_passed=False,
        sensitive_redacted_json=json.dumps(redacted_fields, ensure_ascii=False),
        execution_logs_json=json.dumps(
            [
                f"[{now_iso}] SSRF 与域名白名单校验通过：{dom}",
                f"[{now_iso}] 敏感字段脱敏：{', '.join(redacted_fields) if redacted_fields else '无'}",
                f"[{now_iso}] 已生成审阅态 {lang} 客户端代码（强安全锁：未自动执行，须人工测试后审核上线）",
            ],
            ensure_ascii=False,
        ),
        discovered_apis_json=json.dumps(
            [{"method": "GET", "url": safe_url, "format": "public-http", "httpStatus": None, "latencyMs": None, "note": "待点击「测试候选接口」执行只读验证"}],
            ensure_ascii=False,
        ),
        generated_client=code,
        rae_cli_command=f'reverse-api-engineer --dry-run --url "{safe_url}"',
    )
    db.add(task)
    _audit(db, "INFO", "discovery_created", tid, {"domain": dom, "redacted": redacted_fields}, request)
    db.commit()
    db.refresh(task)
    return {"ok": True, "task": _serialize_task(task)}


@app.post("/hub/api/discovery/test")
async def test_discovery_task(req: DiscoveryTestReq, request: Request, db: Session = Depends(get_db)):
    _check_rate(request)
    _require_admin_access(request)
    tid = (req.taskId or req.id or "").strip()
    task = db.query(DiscoveryTask).filter(DiscoveryTask.id == tid).first()
    if not task:
        raise HTTPException(status_code=404, detail="任务不存在")

    target_url = (req.endpointUrl or task.target_url).strip()
    wl = [r.domain for r in db.query(DomainWhitelist).filter(DomainWhitelist.enabled.is_(True)).all()]
    safe, _dom, reason = validate_target_url(target_url, wl, check_dns=True)
    if not safe:
        raise HTTPException(status_code=403, detail=reason)

    t0 = time.perf_counter()
    ok = False
    status_code = 0
    err = ""
    sample = ""
    try:
        import httpx as _httpx

        async with _httpx.AsyncClient(timeout=settings.http_timeout_seconds, follow_redirects=True) as client:
            r = await client.get(target_url)
            status_code = r.status_code
            ok = 200 <= status_code < 300
            sample = r.text[:300]
            if not ok:
                err = f"HTTP {status_code}"
    except Exception as exc:
        err = f"{type(exc).__name__}: {str(exc)[:180]}"

    latency_ms = int((time.perf_counter() - t0) * 1000)
    now_iso = datetime.now(timezone.utc).isoformat(timespec="seconds")
    task.test_passed = ok
    task.test_result_json = json.dumps(
        {"testedAt": now_iso, "url": target_url, "ok": ok, "httpStatus": status_code, "latencyMs": latency_ms, "sample": sample, "error": err},
        ensure_ascii=False,
    )
    logs = json.loads(task.execution_logs_json or "[]")
    logs.append(f"[{now_iso}] 只读实测完成：ok={ok}, HTTP={status_code}, {latency_ms}ms {err}")
    task.execution_logs_json = json.dumps(logs, ensure_ascii=False)
    _audit(db, "INFO" if ok else "WARN", "discovery_tested", task.id, {"ok": ok, "status": status_code}, request)
    db.commit()
    db.refresh(task)
    return {"ok": True, "task": _serialize_task(task)}


@app.post("/hub/api/discovery/review")
def review_discovery_task(req: DiscoveryReviewReq, request: Request, db: Session = Depends(get_db)):
    _check_rate(request)
    _require_admin_access(request)
    tid = (req.taskId or req.id or "").strip()
    task = db.query(DiscoveryTask).filter(DiscoveryTask.id == tid).first()
    if not task:
        raise HTTPException(status_code=404, detail="任务不存在")

    if req.decision == "approved" and not task.test_passed:
        raise HTTPException(status_code=400, detail="安全规则拦截：必须先通过接口测试 (testPassed=true) 才允许人工审核上线！")

    now_iso = datetime.now(timezone.utc).isoformat(timespec="seconds")
    task.review_status = req.decision
    task.status = req.decision
    task.reviewed_by = sanitize_text(req.reviewer, 64)
    task.reviewed_at = now_iso
    task.review_note = sanitize_text(req.reviewNote or req.note or "", 300)

    promoted = None
    if req.decision == "approved":
        new_id = f"ep_custom_{int(time.time() * 1000)}"
        ep = ApiEndpoint(
            id=new_id,
            name=f"{task.data_type} ({task.target_domain})",
            category=task.category,
            sub_category="人工审核上线",
            source_org=task.target_domain,
            url=task.target_url,
            method="GET",
            response_format="json",
            credibility_grade="B",
            data_status_hint="delayed",
            priority=30,
            fallback_id="",
            rate_limit_per_min=20,
            status="active",
            connection_status="connected",
            last_success_at=now_iso,
            last_checked_at=now_iso,
            version="v1.0.0",
            versions_json=json.dumps([{"version": "v1.0.0", "date": now_iso, "note": f"由 {task.id} 审核上线"}], ensure_ascii=False),
        )
        db.add(ep)
        promoted = {"id": new_id, "name": ep.name}

    _audit(db, "INFO", "discovery_reviewed", task.id, {"decision": req.decision, "promoted": promoted}, request)
    db.commit()
    db.refresh(task)
    return {"ok": True, "task": _serialize_task(task), "promotedEndpoint": promoted}


# ==================== 日志与审计 ====================

@app.get("/hub/api/logs")
def get_logs(limit: int = Query(default=60, ge=1, le=200), db: Session = Depends(get_db)):
    req_rows = db.query(ApiRequestLog).order_by(ApiRequestLog.id.desc()).limit(limit).all()
    aud_rows = db.query(SystemAuditLog).order_by(SystemAuditLog.id.desc()).limit(limit).all()
    return {
        "ok": True,
        "requestLogs": [
            {
                "id": r.id,
                "endpointId": r.endpoint_id,
                "trigger": r.trigger_type,
                "success": r.success,
                "httpStatus": r.http_status,
                "latencyMs": r.latency_ms,
                "itemsCount": r.items_count,
                "error": r.error_message,
                "time": r.created_at.isoformat() if r.created_at else "",
            }
            for r in req_rows
        ],
        "auditLogs": [
            {
                "id": a.id,
                "level": a.level,
                "action": a.action,
                "target": a.target,
                "detail": a.detail_json,
                "clientIp": a.client_ip,
                "time": a.created_at.isoformat() if a.created_at else "",
            }
            for a in aud_rows
        ],
    }


# ==================== 统一公开访问兼容层 (单端口 8090 / 公网 HTTPS 入口) ====================

@app.get("/api/status")
@app.get("/api/health")
def public_compat_status(db: Session = Depends(get_db)):
    return {
        "ok": True,
        "service": "ldx-market-data-hub-unified-public",
        "serverTime": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "uptimeSeconds": int(time.monotonic() - START_MONOTONIC),
        "collectedCount": db.query(func.count(CollectedItem.id)).scalar() or 0,
    }


@app.get("/api/dynamic/home-summary")
def public_compat_home_summary(db: Session = Depends(get_db)):
    return {
        "ok": True,
        "serverTime": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "visits": 1,
        "customStocks": 0,
        "portfolioCount": 0,
        "journalCount": 0,
        "latestJournal": None,
        "hubItemsCount": db.query(func.count(CollectedItem.id)).scalar() or 0,
    }


@app.get("/api/ai/config")
def public_compat_ai_config():
    # 公网只读访问不暴露服务端私有 DeepSeek 密钥，避免第三方滥用额度
    return {"ok": True, "configured": False, "maskedKey": "", "defaultModel": "deepseek-chat"}


@app.get("/api/state")
def public_compat_state():
    return {
        "ok": True,
        "data": {
            "customStocks": [],
            "portfolio": [],
            "journal": [],
            "backtestSnapshots": [],
            "customNews": [],
        },
    }


@app.get("/api/market/live")
@app.get("/api/news")
def public_compat_market_live(db: Session = Depends(get_db)):
    mkt_rows = (
        db.query(CollectedItem)
        .filter(CollectedItem.category == "A_market", CollectedItem.validation_passed.is_(True))
        .order_by(CollectedItem.id.desc())
        .limit(12)
        .all()
    )
    news_rows = (
        db.query(CollectedItem)
        .filter(
            CollectedItem.category.in_(["C_news", "D_policy", "E_announcement", "F_industry"]),
            CollectedItem.credibility_grade.in_(["A", "B", "C"]),
            CollectedItem.validation_passed.is_(True),
        )
        .order_by(CollectedItem.id.desc())
        .limit(30)
        .all()
    )
    indices = []
    seen_codes = set()
    for r in mkt_rows:
        p = json.loads(r.payload_json or "{}")
        code = p.get("code") or r.sub_tag
        if code in seen_codes:
            continue
        seen_codes.add(code)
        indices.append(
            {
                "code": code,
                "name": p.get("name") or r.title,
                "price": p.get("price"),
                "change": p.get("change"),
                "pct": p.get("pct"),
                "source": r.source_name,
            }
        )
    news_list = [
        {
            "id": f"hub_{r.id}",
            "title": r.title,
            "summary": r.summary,
            "source": r.source_name,
            "channel": "ch_people" if "人民" in r.source_name else ("ch_cctv" if "央视" in r.source_name else "wire"),
            "time": r.published_at,
            "url": r.original_url,
            "credibilityGrade": r.credibility_grade,
        }
        for r in news_rows
    ]
    return {
        "ok": True,
        "updatedAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "indices": indices,
        "news": news_list,
        "sources": {
            "people": {"ok": any("人民" in n["source"] for n in news_list), "label": "人民日报(数据中枢)"},
            "cctv": {"ok": any("央视" in n["source"] for n in news_list), "label": "央视新闻(数据中枢)"},
            "wire": {"ok": len(news_list) > 0, "label": "11类数据中枢公开源"},
        },
    }


# 仅挂载安全静态资源目录（严禁暴露 server/config.json、.env、SQLite 文件或源码目录）
for _asset_dir in ("css", "js", "assets", "data"):
    _full_dir = SITE_ROOT / _asset_dir
    if _full_dir.is_dir():
        app.mount(f"/{_asset_dir}", StaticFiles(directory=str(_full_dir)), name=f"static_{_asset_dir}")


@app.get("/", include_in_schema=False)
def serve_public_root():
    return FileResponse(str(SITE_ROOT / "index.html"), media_type="text/html; charset=utf-8")


@app.get("/{page_name}.html", include_in_schema=False)
def serve_public_html(page_name: str):
    filename = f"{page_name}.html"
    if filename not in PUBLIC_HTML_PAGES:
        raise HTTPException(status_code=404, detail="页面不存在")
    target = SITE_ROOT / filename
    if not target.is_file():
        raise HTTPException(status_code=404, detail="页面文件不存在")
    return FileResponse(str(target), media_type="text/html; charset=utf-8")
