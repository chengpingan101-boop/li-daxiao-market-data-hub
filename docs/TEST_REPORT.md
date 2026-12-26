# 李大霄投资战略（第三版）智能市场数据中枢 · 自动化测试报告 (TEST_REPORT)

- **测试执行时间**：2026-12-25
- **实测运行环境**：Windows 11 + **Python 3.14.11** + **FastAPI 0.168.4** + **Uvicorn 0.58.0** + **SQLAlchemy 2.1.10** + **SQLite 3.50.4** + PowerShell `5.1.26100.10248`
- **真实性承诺**：以下每一项均来自真实命令执行输出，**绝不伪造实时行情、模拟新闻或未实测通过状态**。

---

## 一、Python 3.14 后端单元测试 (`pytest`)：6 / 6 全部通过 (1.18s)

执行命令：`data_hub_backend\.venv\Scripts\pytest.exe -v -p no:cacheprovider data_hub_backend\tests\test_hub.py`

| 序号 | 用例名称 | 结果 | 核心验证点 |
| :---: | :--- | :---: | :--- |
| 1 | `test_health_and_11_categories_and_unverified_default` | PASS | 健康接口返回 `sqlite`、24 个数据源、6 大产业链、11 大分类完整；全部接口初始状态强制 `unverified`；A股行情包含 `bj899050`（北证50） |
| 2 | `test_security_ssrf_whitelist_and_redaction` | PASS | `127.0.0.1`、`169.254.169.254`、`file://`、未授权域名全部 `HTTP 403` 拦截；禁止添加 `127.0.0.1` 到白名单；`token`/`api_key`/`Authorization`/`Cookie` 自动脱敏 |
| 3 | `test_six_stage_validator_and_grade_d_isolation` | PASS | 六阶段验证拦截重复条目、超期条目、单日 +95% 异常行情；D 级未核实数据 `eligible_for_conclusion == False` |
| 4 | `test_api_manager_priority_fallback_toggle_and_discovery_gate` | PASS | 优先级更新、备用源更新版本号递增（`v1.0.0 -> v1.2.0 -> v1.3.0`）、暂停/恢复后保持 `unverified`；未实测通过前尝试审批上线被 `HTTP 400` 拦截 |
| 5 | `test_ai_analysis_eight_sections_and_d_grade_exclusion` | PASS | 强制输出全部 8 个标准板块；自动排除 D 级未核实传闻（`excluded_d_grade_count == 1`），仅在【客观事实】中引用 A 级记录 |
| 6 | `test_industry_chain_evidence_only_order_policy` | PASS | 6 大产业初始 `has_verified_order_evidence == False`；拒绝非法链接或 D 级来源（`HTTP 400`）；仅在提交 A 级法定公告链接后标记为有订单 |

---

## 二、双服务实时端到端联调与 8080 回归测试：28 / 28 全部通过 (0 FAIL)

同时启动真实 Python 3.14 `uvicorn` (8090 独立测试口) 与原有 `server/app-server.ps1` (8080 回归测试口)：

| 分类 | 测试项 | 结果 | 实测观测结果 |
| :--- | :--- | :---: | :--- |
| **前端 DOM 校验** | 5 个新增工作台 HTML/JS ID 对齐 | PASS | `data-hub.html`(15 IDs)、`api-manager.html`(21 IDs)、`ai-analysis.html`(10 IDs)、`industry-chain.html`(12 IDs)、`ai-engineer.html`(18 IDs) 全部匹配 |
| **8090 实机启动** | `FastAPI8090:LiveBoot` & `HealthSchema` | PASS | 真实启动 `Python 3.14.11` Uvicorn，`endpoints=24, chains=6, dbDialect=sqlite` |
| **SQLite 持久化** | `SQLite:DiskPersistence` | PASS | 真实落盘 `e2e_test.db` (`4,096 B`) + WAL 日志 (`329,632 B`) |
| **11 大类数据源** | `DataHub:11Categories` & `UnverifiedDefaultAndBJ50` | PASS | 返回 11 大类，24 个预置接口初始均为 `unverified`，已含 `bj899050` 北证50 |
| **API 管理与异常诚实度** | `PriorityUpdate` & `HonestErrorReportingOffline` | PASS | 优先级更新至 `3` 版本升 `v1.2.0`；离线沙箱下实测上游超时如实标记 `connectionStatus=failed, err=请求超时 (>8.0s)`，绝不伪造成功 |
| **六阶段质量验证** | `Validator:6StageLiveCheck` | PASS | 实时拦截重复条 (`dup=1`) 并标记 D 级隔离 (`dGrade=1`) |
| **AI 八段式研报** | `AiAnalysis:Generate8SectionsAndReadback` | PASS | `HTTP 201` 写入 SQLite 并通过 `GET` 读回，`sections=8, dbCount=1` |
| **产业链订单证据门禁** | `IndustryChain:EvidenceOnlyGate` | PASS | 非法链接返回 `400`，A 级巨潮公告链接返回 `201` 且 `has_verified_order_evidence=True` |
| **SSRF 防护** | `Security:SSRFLiveBlock` | PASS | `http://169.254.169.254/latest/meta-data/` 返回 `HTTP 403` |
| **原 8080 回归** | 10 个页面与原有 API 端点 | PASS | `/`、`news.html`、5 个新工作台、`/api/status`、`/api/state`、`/api/ai/config` 全部 `HTTP 200` |
| **原项目防篡改** | `OriginalStoreUntouched` & `OriginalConfigUntouched` | PASS | `server/db/store.json` 与 `server/config.json` SHA-256 哈希前后完全一致 |

---

## 三、环境限制与诚实报告（当前未现场实测项及原因）

| 项目 | 未现场实测原因 | 应对与启用说明 |
| :--- | :--- | :--- |
| **外网实时行情与部委新闻抓包内容验证** | 自动化 E2E 测试运行于断网安全沙箱内（上游访问均真实触发 `请求超时 (>8.0s)` 并如实报错） | 请在联网桌面双击 `启动数据中枢.bat`，在 `http://127.0.0.1:8080/data-hub.html` 点击「⚡ 采集当前分类」或「↻ 全量 11 类采集」即可实时拉取真实数据；任何不可达官网都会在页面显式报红，绝不伪造替代数据。 |
| **服务端大模型增强模式 (`AI_API_KEY`)** | 服务端 `.env` 中未预设 `AI_API_KEY`（严格遵守不硬编码密钥原则） | 当前默认使用内置「严格事实优先」八段式引擎稳定运行；如需叠加外部大模型逻辑推演，在 `data_hub_backend\.env` 配置 `AI_API_KEY` 后重启 8090 即可生效。 |
| **PostgreSQL 16 实机迁移测试** | 本机未安装 `psql` 与 Docker 服务 | 本地已使用 SQLAlchemy 2.1 + SQLite 3.50.4 完成真实落盘与读写验证，并同步提供完整 PostgreSQL DDL (`app/db/schema.sql`) 与 `docker-compose.yml`，部署至 PostgreSQL 只需替换 `DATABASE_URL`。 |
| **Node.js / `reverse-api-engineer` CLI** | 本机未安装 Node.js 20.19+ 与 `uv` | API 发现中心当前以安全只读 HTTP 探查模式运行并保留完整审核门禁；按 `docs/DEPLOYMENT.md` 安装依赖后即可联动 CLI。 |
