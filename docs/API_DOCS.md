# 李大霄投资战略（第三版）智能市场数据中枢 · REST API 接口文档 (API_DOCS)

- **服务地址**：`http://127.0.0.1:8090`（FastAPI 自动交互文档：`http://127.0.0.1:8090/docs`）
- **运行栈**：Python `3.14.11` + FastAPI `0.168.4` + Uvicorn `0.58.0` + SQLAlchemy `2.1.10` + SQLite `3.50.4`

---

## 1. 系统健康、环境与 11 类总览

| 方法 | 路径 | 说明 |
| :--- | :--- | :--- |
| `GET` | `/hub/api/health` | 返回 Python 版本、数据库方言（`sqlite`/`postgresql`）、接口/入库/研报/产业链计数、定时调度状态与脱敏 AI 密钥状态 |
| `GET` | `/hub/api/env/check` | 如实检测 Python、Node.js、`uv`、`psql`、`reverse-api-engineer`、`agy` 安装状态（绝不伪造） |
| `GET` | `/hub/api/categories` | 返回 A~K 全部 11 大数据分类元数据、已连接/未验证/故障接口数与入库条数 |

---

## 2. API 接口管理与白名单治理

| 方法 | 路径 | 请求体 / 参数 | 说明 |
| :--- | :--- | :--- | :--- |
| `GET` | `/hub/api/endpoints` | `?category=all` | 按优先级列出所有 API 接口及连接状态、响应耗时、成功率、请求次数、限流、错误日志与版本历史 |
| `POST` | `/hub/api/endpoints/test` | `{"id":"ep_a_mkt_tencent","force":true}` | 真实发起只读 HTTP 测试并写入调用日志；成功才标 `connected`，失败标 `failed` 并记录错误 |
| `POST` | `/hub/api/endpoints/toggle` | `{"id":"ep_a_mkt_tencent"}` | 暂停或恢复接口（恢复后若从未实测成功则保持 `unverified`） |
| `POST` | `/hub/api/endpoints/priority` | `{"id":"ep_a_mkt_tencent","priority":5}` | 调整数据源采集优先级（数值越小越优先），自动递增版本号并留痕 |
| `POST` | `/hub/api/endpoints/fallback` | `{"id":"ep_a_mkt_tencent","fallbackId":"ep_a_mkt_eastmoney"}` | 配置备用数据源，自动递增版本号并写审计日志 |
| `GET` | `/hub/api/whitelist` | — | 获取全部白名单授权域名 |
| `POST` | `/hub/api/whitelist` | `{"domain":"www.szse.cn","organization":"深交所","credibility_grade":"A"}` | 登记白名单（尝试添加 `localhost`/内网 IP 返回 **`403`**） |

---

## 3. 11 类数据采集与六阶段质量验证

| 方法 | 路径 | 请求体 / 参数 | 说明 |
| :--- | :--- | :--- | :--- |
| `POST` | `/hub/api/collector/run` | `{"category":"all","force":false}` | 触发指定或全量 11 类采集，支持冷却期防过载、主源失败自动切备用源、强制六阶段验证入库 |
| `GET` | `/hub/api/data/feed` | `?category=all&grade=all&data_status=all&q=&limit=80` | 查询入库数据（支持按 11 分类、A/B/C/D 等级、实时/延迟/历史/不可用状态与历史关键词检索），并同步返回故障/未验证源清单 |
| `GET` | `/hub/api/validator/reports` | `?limit=30` | 获取六阶段数据质量校验历史批次报告 |
| `POST` | `/hub/api/validator/check` | `{"category":"C_news","default_grade":"C","items":[...]}` | 对提交批次执行六阶段检查（来源/时间/去重/格式/异常值/A~D评级） |

---

## 4. AI 智能分析中心（八段式事实/推断隔离）

| 方法 | 路径 | 请求体 / 参数 | 说明 |
| :--- | :--- | :--- | :--- |
| `GET` | `/hub/api/ai-analysis/reports` | `?limit=20` | 查询已归档的 AI 八段式研究报告列表 |
| `POST` | `/hub/api/ai-analysis/generate` | `{"topic":"今日市场全景复盘","sector_key":"ai"}` | 基于数据库 A/B/C 级数据生成八段式研报（自动排除 D 级数据并统计 `excluded_d_grade_count`） |

---

## 5. 智能产业链追踪系统（六大产业 + 证据化订单）

| 方法 | 路径 | 请求体 / 参数 | 说明 |
| :--- | :--- | :--- | :--- |
| `GET` | `/hub/api/industry-chains` | — | 返回 6 大产业链完整档案、公开订单证据状态与自动关联资讯 |
| `GET` | `/hub/api/industry-chains/{sector_key}` | `sector_key` ∈ `{ai, semiconductor, robotics, satellite_internet, optical_comm, new_energy}` | 获取单个产业链档案 |
| `POST` | `/hub/api/industry-chains/{sector_key}/order-evidence` | `{"company_name":"...","title":"...","source_name":"巨潮资讯网","original_url":"http://...","credibility_grade":"A"}` | 录入公开订单证据（强制校验合法公开 http/https 链接且仅接受 A/B 级来源，否则返回 **`400`**） |

---

## 6. AI 接口发现与日志审计

| 方法 | 路径 | 说明 |
| :--- | :--- | :--- |
| `GET/POST` | `/hub/api/discovery/tasks` | 创建/查看接口发现任务（SSRF 与白名单拦截返回 `403`，敏感参数自动 `[REDACTED]`，绝不自动执行代码） |
| `POST` | `/hub/api/discovery/test` | 对候选接口执行安全只读实测 |
| `POST` | `/hub/api/discovery/review` | 人工审核上线（未实测通过尝试 `approved` 返回 **`400`**） |
| `GET` | `/hub/api/logs` | 获取 API 调用历史 (`requestLogs`) 与安全/管理审计日志 (`auditLogs`) |
