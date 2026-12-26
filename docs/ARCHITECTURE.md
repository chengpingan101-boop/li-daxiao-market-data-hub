# 李大霄投资战略（第三版）智能市场数据中枢 · 系统架构说明 (ARCHITECTURE)

## 1. 核心原则：最高优先级保护原项目（增量升级，绝不重写）

本次升级以**进程隔离、端口隔离、存储隔离、页面无损接入**四重保护架构实施：

| 层次 | 原有系统（100% 保护，零破坏改动） | 新增「智能市场数据中枢 v2」（独立运行） |
| :--- | :--- | :--- |
| **服务运行** | `http://127.0.0.1:8080` (`server/app-server.ps1`) | `http://127.0.0.1:8090` (**Python 3.14.11 + FastAPI + Uvicorn**) |
| **持久化存储** | `server/db/store.json` & `server/config.json` | 本地默认 **SQLite 3.50.4** (`data_hub_backend/db/market_hub.db`，WAL 模式)<br>通过 SQLAlchemy 2.1 ORM 抽象，修改 `DATABASE_URL` 即可无缝迁移 **PostgreSQL 16** |
| **升级前备份** | `../li-daxiao-strategy-v3-backup-20261224` (v1前)<br>`../li-daxiao-strategy-v3-backup-v2-20261224` (v2前，68/68 文件校验通过) | 增量扩展，原项目完全可回滚 |
| **前端页面** | 原有 `index.html`、`news.html`、`screener.html`、`quant.html`、`reader.html`、`global.html` 完整保留 | 新增 5 个独立工作台：`data-hub.html`、`api-manager.html`、`ai-analysis.html`、`industry-chain.html`、`ai-engineer.html`；原 `news.html` 仅通过独立脚本 `js/news-hub-bridge.js` 无损挂载数据层 |

---

## 2. 总体架构拓扑

```text
                       浏览器前端 (由原 8080 服务提供静态托管)
+---------------------------------------------------------------------------------+
| 原有页面 (完整保留): index.html / news.html (+ news-hub-bridge.js 无损研究层)     |
| 新增工作台: data-hub.html (11类数据+六阶段校验) | api-manager.html (API治理)      |
|            ai-analysis.html (八段式AI研报)     | industry-chain.html (六大产业链) |
|            ai-engineer.html (接口发现与人工审批)                                 |
+------------------------------+-------------------------------+------------------+
                               | 原有接口 /api/*                | 新增中枢 /hub/api/*
                               v                               v
+--------------------------------------+   +--------------------------------------+
| 原有动态网站服务 (Port 8080)          |   | 独立智能市场数据中枢 (Port 8090)       |
| server/app-server.ps1                |   | Python 3.14.11 + FastAPI 0.168.4     |
| - server/db/store.json               |   | + SQLAlchemy 2.1 + SQLite (WAL)      |
| - server/config.json                 |   | - data_collector (A~K 11类合规采集)   |
| (8090 故障时原站 100% 正常运行)       |   | - data_validator (六阶段校验+A/B/C/D) |
+--------------------------------------+   | - ai_analyzer (事实/推断分离八段式)   |
                                           | - industry_chains (六大产业订单证据)  |
                                           | - security (SSRF/白名单/限流/冷却)   |
                                           | - background_scheduler (异步定时更新)|
                                           +--------------------------------------+
```

---

## 3. 数据库架构（9 张核心表，SQLite ↔ PostgreSQL 兼容）

定义于 `data_hub_backend/app/db/models.py`（PostgreSQL 迁移脚本见 `data_hub_backend/app/db/schema.sql`）：
1. `domain_whitelist`：白名单授权域名、机构、默认 A/B/C/D 等级与使用规则。
2. `api_endpoints`：24 个预置合规数据源（覆盖 A~K 11 大类），含优先级 `priority`、备用源 `fallback_id`、限流配额、版本历史与 `connection_status`（初始强制 `unverified`，未实测绝不标为 `connected`）。
3. `api_request_logs`：每次真实 API 调用的状态码、耗时、入库数与错误原因历史。
4. `collected_items`：所有经六阶段校验的数据记录，强制包含 `source_name`、`published_at`、`collected_at`、`updated_at`、`data_status`（`realtime/delayed/historical/unavailable`）、`original_url`、`credibility_grade`（`A/B/C/D`）与 `eligible_for_conclusion`。
5. `validation_reports`：每批次六阶段质量校验统计报告（去重、过期、格式、异常、D级隔离计数）。
6. `ai_analysis_reports`：八段式结构化 AI 研究报告（明确记录引用的已校验条目 ID 与隔离的 D 级条目数）。
7. `industry_chains`：六大重点产业（人工智能、半导体、机器人、卫星互联网、光通信、新能源）独立档案与公开订单证据（`has_verified_order_evidence` 默认 `False`）。
8. `discovery_tasks`：AI 接口发现任务队列（强审阅门禁，禁止未经审核自动执行代码）。
9. `system_audit_logs`：系统异常、安全拦截与管理操作审计日志。

---

## 4. 关键红线与安全设计
- **事实与推断严格隔离**：AI 研报固定输出【客观事实】【数据来源】【事件背景】【产业链影响】【可能受益方向】【反向风险】【后续观察指标】【AI推断与事实的区别】八大板块，D 级未核实数据在代码层强制隔离。
- **公开订单证据铁律**：产业链档案仅接受带合法 `http/https` 原始链接的 A/B 级公开公告作为订单证据，严禁按概念关联标记「有订单」。
- **密钥隔离**：AI 接口密钥仅由服务端 `.env` 读取，前端只可见脱敏掩码（`sk-a****1234` 或 `未配置`）。
- **防过载与 SSRF**：内置 SSRF 私网/回环/元数据 IP 拦截、域名白名单、全局滑动窗口限流与单接口采集冷却期（默认 15 秒）。
