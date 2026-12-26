// 李大霄投资战略（第三版）智能市场数据中枢 · 公共 API 客户端 (连接独立 8090 FastAPI 数据中枢)

window.HUB_CLIENT = (function () {
  // 智能同源路由：
  // 1. 当通过 8090 统一端口或任意公网域名（https://xxx.trycloudflare.com 等）打开时，自动使用当前域名同源请求；
  // 2. 仅当在本地通过旧 8080/8081/8082/file:// 打开时，才指向本地 http://127.0.0.1:8090。
  const loc = window.location;
  const isLocalOldPort =
    loc.protocol === "file:" ||
    ((loc.hostname === "127.0.0.1" || loc.hostname === "localhost") &&
      ["8080", "8081", "8082", "8083"].includes(loc.port));
  const HUB_BASE = isLocalOldPort ? "http://127.0.0.1:8090" : loc.origin;

  const CRED_LABELS = {
    A: "A级·官方原始数据",
    B: "B级·授权数据服务",
    C: "C级·可信第三方公开来源",
    D: "D级·尚未核实的信息",
    official: "A级·官方原始数据",
    authorized: "B级·授权数据服务",
    third_party_public: "C级·可信第三方公开来源",
    unverified: "D级·尚未核实的信息"
  };

  const HEALTH_LABELS = {
    connected: "已实测连接",
    healthy: "已实测连接",
    unverified: "未实测验证",
    degraded: "延迟降级",
    failed: "不可用/故障",
    paused: "已暂停",
    unknown: "未实测验证"
  };

  const DATA_STATUS_LABELS = {
    realtime: "实时数据",
    delayed: "延迟数据",
    historical: "历史数据",
    unavailable: "不可用数据"
  };

  const CAT_LABELS = {
    A_market: "A. A股行情",
    B_capital: "B. 市场资金",
    C_news: "C. 财经新闻",
    D_policy: "D. 政策信息",
    E_announcement: "E. 公司公告",
    F_industry: "F. 六大产业",
    G_global: "G. 国际市场",
    H_macro: "H. 宏观经济",
    I_sector_trends: "I. 行业动态",
    J_fundamentals: "J. 经营数据",
    K_risk: "K. 市场风险"
  };

  function esc(s) {
    return String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  async function req(path, options = {}, timeoutMs = 15000) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const resp = await fetch(`${HUB_BASE}${path}`, { ...options, signal: ctrl.signal });
      clearTimeout(timer);
      const data = await resp.json().catch(() => null);
      const errDetail = (data && (data.error || data.detail)) || "";
      return { ok: resp.ok && Boolean(data && data.ok !== false), status: resp.status, data, error: errDetail };
    } catch (err) {
      clearTimeout(timer);
      return { ok: false, status: 0, data: null, error: err.message || "无法连接 8090 数据中枢" };
    }
  }

  function credBadgeHtml(grade) {
    const g = String(grade || "D").toUpperCase();
    const mapCls = { A: "official", B: "authorized", C: "third_party_public", D: "unverified" };
    const cls = mapCls[g] || (CRED_LABELS[grade] ? grade : "unverified");
    const label = CRED_LABELS[g] || CRED_LABELS[grade] || CRED_LABELS.D;
    return `<span class="cred-badge cred-${cls}">${esc(label)}</span>`;
  }

  function healthBadgeHtml(h) {
    const k = String(h || "unverified");
    const clsMap = { connected: "healthy", healthy: "healthy", degraded: "degraded", failed: "failed", paused: "paused", unverified: "unknown", unknown: "unknown" };
    return `<span class="hlth-badge hlth-${clsMap[k] || "unknown"}">${esc(HEALTH_LABELS[k] || k)}</span>`;
  }

  function dataStatusBadgeHtml(st) {
    const k = DATA_STATUS_LABELS[st] ? st : "unavailable";
    return `<span class="dstat-badge dstat-${k}">${esc(DATA_STATUS_LABELS[k])}</span>`;
  }

  return {
    HUB_BASE,
    CRED_LABELS,
    HEALTH_LABELS,
    DATA_STATUS_LABELS,
    CAT_LABELS,
    esc,
    req,
    credBadgeHtml,
    healthBadgeHtml,
    dataStatusBadgeHtml
  };
})();
