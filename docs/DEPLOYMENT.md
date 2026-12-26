# 李大霄投资战略（第三版）智能市场数据中枢 · 安装与部署说明 (DEPLOYMENT)

## 一、已就绪本机环境实测结果
- **Python 版本**：`Python 3.14.11`（`C:\Users\xiaoxin\AppData\Local\Programs\Python\Python314\python.exe`）
- **SQLite 版本**：`3.50.4`（Python 标准库内置，WAL 模式）
- **已安装虚拟环境**：`data_hub_backend\.venv`（已实测安装并运行 `fastapi 0.168.4`、`uvicorn 0.58.0`、`pydantic 2.14.4`、`sqlalchemy 2.1.10`、`httpx 0.29.0`、`beautifulsoup4 4.15.0`、`pytest 9.2.0`）

---

## 二、一键启动（推荐方式）

直接双击项目根目录的一键启动脚本：
- **`启动数据中枢.bat`**

启动器会自动并行启动两个独立服务：
1. **原有主动态网站 (`8080`)**：`server\app-server.ps1`（完整保护原 `store.json` 与 `config.json`）
2. **独立智能市场数据中枢 (`8090`)**：使用 `data_hub_backend\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8090`

启动后可访问：
- 原有每日大盘实时消息分析台（含无损研究升级层）：`http://127.0.0.1:8080/news.html`
- 11 类数据采集与六阶段质量验证中心：`http://127.0.0.1:8080/data-hub.html`
- API 接口管理中心：`http://127.0.0.1:8080/api-manager.html`
- AI 智能分析中心（八段式）：`http://127.0.0.1:8080/ai-analysis.html`
- 智能产业链追踪（六大产业）：`http://127.0.0.1:8080/industry-chain.html`
- AI 接口发现工作台：`http://127.0.0.1:8080/ai-engineer.html`
- FastAPI 自动交互文档：`http://127.0.0.1:8090/docs`

---

## 三、服务端环境变量配置（可选 AI 增强 & PostgreSQL 迁移）

1. 复制示例配置文件：
```powershell
cd data_hub_backend
copy .env.example .env
```
2. 如需启用服务端大模型补充逻辑推演，在 `.env` 中配置 `AI_API_KEY`（**绝不写入 HTML 或 JS**）；留空时默认使用内置「严格事实优先」八段式分析引擎。
3. 未来迁移至 **PostgreSQL 16** 时：
   - 安装驱动：`.\.venv\Scripts\pip.exe install "psycopg[binary]"`
   - 执行建表脚本：`psql -U ldx_hub -d ldx_market_hub -f app\db\schema.sql`
   - 在 `.env` 中将 `DATABASE_URL` 改为 `postgresql+psycopg://ldx_hub:密码@127.0.0.1:5432/ldx_market_hub` 即可，业务代码零改动。
   - 亦支持 Docker Compose：`cd data_hub_backend && docker compose up -d --build`。

---

## 四、手动运行自动化测试

```powershell
data_hub_backend\.venv\Scripts\pytest.exe -v -p no:cacheprovider data_hub_backend\tests\test_hub.py
```
