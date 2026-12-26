# 李大霄投资战略（第三版）智能市场数据中枢

> 面向中国资本市场的可追溯、事实与 AI 推断严格分离的智能研究平台与市场数据中枢。

## 在线公开访问

- **GitHub Pages 永久静态站（24/7 可访问）**：https://chengpingan101-boop.github.io/li-daxiao-market-data-hub/
- **一键部署完整 Python FastAPI + 11类数据采集后端到 Render 云端（永久 24/7 在线）**：

  [![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/chengpingan101-boop/li-daxiao-market-data-hub)

---

## 核心功能模块

1. **11 大类合规数据采集与六阶段质量验证中心 (`data-hub.html`)**：覆盖 A股行情（含北证50）、市场资金、财经新闻、官方政策（国务院/证监会/发改委/工信部）、上市公司公告、六大重点产业、国际市场、宏观经济、行业动态、公司经营数据与市场风险；严格执行 A/B/C/D 四级可信度评级，D 级未核实数据自动隔离禁止进入核心结论。
2. **API 接口管理中心 (`api-manager.html`)**：支持接口健康监控、连接实测验证（未实测绝不标已连接）、优先级调整、备用源切换与版本留痕、白名单防 SSRF、请求日志与审计日志。
3. **AI 智能分析中心 (`ai-analysis.html`)**：强制输出【客观事实】【数据来源】【事件背景】【产业链影响】【可能受益方向】【反向风险】【后续观察指标】【AI推断与事实的区别】八大结构化板块。
4. **智能产业链追踪系统 (`industry-chain.html`)**：聚焦人工智能、半导体、机器人、卫星互联网、光通信、新能源六大产业，严格执行「有公开公告链接才标有订单」铁律。
5. **原有核心学习与分析工具完整保留**：第三版思想图谱 (`index.html`)、每日大盘实时消息分析台 (`news.html`)、价值选股工作台 (`screener.html`)、量化回测平台 (`quant.html`)、第三版读书精解馆 (`reader.html`)、全球股市动态大屏 (`global.html`)。

---

## 安全声明
- 本仓库不包含任何 API 密钥、私密配置或本地数据库文件（`server/config.json`、`.env`、`*.db` 均已由 `.gitignore` 严格排除）。
- 云端部署默认开启 `PUBLIC_READONLY_PROTECT=true`，公网访客可自由浏览所有数据与研报，管理写操作需配置 `ADMIN_API_TOKEN`。
- 本项目仅供投资研究与学习参考，不构成任何具体证券买卖建议。
