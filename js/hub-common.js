// 李大霄投资战略（第三版）智能市场数据中枢 · 公共 API 客户端
// 智能三层路由：
// 1. 本机 8090 / 云端 FastAPI 全栈直连 -> 同源请求 (loc.origin)
// 2. GitHub Pages 静态托管 -> 自动读取 data/hub-config.json (或 ?hub= / localStorage) 连接实时 HTTPS FastAPI 后端
// 3. 若云端后端休眠/离线 -> 仅对只读 GET 自动加载带真实导出时间戳的 data/hub-snapshot.json，诚实标明「历史快照模式」，绝不冒充实时数据

window.HUB_CLIENT = (function () {
  const loc = window.location;
  const isGithubPages = /\.github\.io$/i.test(loc.hostname);
  const isLocalOldPort =
    loc.protocol === "file:" ||
    ((loc.hostname === "127.0.0.1" || loc.hostname === "localhost") &&
      ["8080", "8081", "8082", "8083"].includes(loc.port));

  let resolvedBase = isLocalOldPort ? "http://127.0.0.1:8090" : loc.origin;
  let configLoaded = !isGithubPages;
  let snapshotCache = null;
  let usingSnapshot = false;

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

  async function ensureCloudBase() {
    if (configLoaded) return resolvedBase;
    configLoaded = true;
    try {
      const qs = new URLSearchParams(loc.search);
      const qHub = (qs.get("hub") || "").trim().replace(/\/+$/, "");
      if (qHub && /^https?:\/\//i.test(qHub)) {
        try { localStorage.setItem("ldx_cloud_hub_url", qHub); } catch (_) {}
        resolvedBase = qHub;
        return resolvedBase;
      }
      const saved = (localStorage.getItem("ldx_cloud_hub_url") || "").trim().replace(/\/+$/, "");
      if (saved && /^https?:\/\//i.test(saved)) {
        resolvedBase = saved;
        return resolvedBase;
      }
    } catch (_) {}

    try {
      const resp = await fetch("data/hub-config.json?t=" + Date.now());
      if (resp.ok) {
        const cfg = await resp.json();
        if (cfg && cfg.cloudHubUrl) {
          resolvedBase = String(cfg.cloudHubUrl).trim().replace(/\/+$/, "");
          return resolvedBase;
        }
      }
    } catch (_) {}
    return resolvedBase;
  }

  async function loadSnapshot() {
    if (snapshotCache) return snapshotCache;
    try {
      const resp = await fetch("data/hub-snapshot.json");
      if (resp.ok) {
        snapshotCache = await resp.json();
        return snapshotCache;
      }
    } catch (_) {}
    return null;
  }

  function serveFromSnapshot(path) {
    if (!snapshotCache) return null;
    const [cleanPath, queryStr] = path.split("?");
    const params = new URLSearchParams(queryStr || "");
    const snapAt = snapshotCache.exportedAt || "";

    if (cleanPath === "/hub/api/health") {
      const h = Object.assign({}, snapshotCache.health || {});
      h.ok = true;
      h.dbDialect = `云端历史快照 (${snapAt})`;
      h.isSnapshot = true;
      return { ok: true, status: 200, data: h, isSnapshot: true };
    }
    if (cleanPath === "/hub/api/categories") {
      return { ok: true, status: 200, data: snapshotCache.categories || { ok: true, categories: [] }, isSnapshot: true };
    }
    if (cleanPath === "/hub/api/endpoints") {
      return { ok: true, status: 200, data: snapshotCache.endpoints || { ok: true, items: [] }, isSnapshot: true };
    }
    if (cleanPath === "/hub/api/whitelist") {
      return { ok: true, status: 200, data: snapshotCache.whitelist || { ok: true, items: [] }, isSnapshot: true };
    }
    if (cleanPath === "/hub/api/industry-chains") {
      return { ok: true, status: 200, data: snapshotCache.industryChains || { ok: true, items: [] }, isSnapshot: true };
    }
    if (cleanPath === "/hub/api/ai-analysis/reports") {
      return { ok: true, status: 200, data: snapshotCache.aiReports || { ok: true, items: [] }, isSnapshot: true };
    }
    if (cleanPath === "/hub/api/logs") {
      return { ok: true, status: 200, data: snapshotCache.logs || { ok: true, requestLogs: [], auditLogs: [] }, isSnapshot: true };
    }
    if (cleanPath === "/hub/api/discovery/tasks") {
      return { ok: true, status: 200, data: { ok: true, items: [] }, isSnapshot: true };
    }
    if (cleanPath === "/hub/api/data/feed") {
      const cat = params.get("category") || "all";
      const grade = (params.get("grade") || "all").toUpperCase();
      const dstat = (params.get("data_status") || "all").toLowerCase();
      const q = (params.get("q") || "").trim().toLowerCase();
      const rawFeed = snapshotCache.feed || { ok: true, items: [], failedEndpoints: [], latestReports: [] };
      // 诚实标记：快照模式下全部条目标记为 historical（历史数据），绝不冒充实时
      let items = (rawFeed.items || []).map((it) => Object.assign({}, it, { dataStatus: "historical" }));
      if (cat !== "all") items = items.filter((x) => x.category === cat);
      if (grade !== "ALL") items = items.filter((x) => x.credibilityGrade === grade);
      if (dstat !== "all") items = items.filter((x) => x.dataStatus === dstat);
      if (q) items = items.filter((x) => `${x.title} ${x.summary}`.toLowerCase().includes(q));
      return {
        ok: true,
        status: 200,
        isSnapshot: true,
        data: {
          ok: true,
          category: cat,
          updatedAt: snapAt,
          quoteDelayNotice: `当前为只读历史快照模式（数据导出于 ${snapAt}，实时后端暂未在线）；如需实时触发采集，请启动本机 8090 或部署 Render 云端后端。`,
          items,
          failedEndpoints: rawFeed.failedEndpoints || [],
          latestReports: rawFeed.latestReports || []
        }
      };
    }
    return null;
  }

  async function req(path, options = {}, timeoutMs = 12000) {
    const base = await ensureCloudBase();
    const method = ((options && options.method) || "GET").toUpperCase();
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const resp = await fetch(`${base}${path}`, { ...options, signal: ctrl.signal });
      clearTimeout(timer);
      const data = await resp.json().catch(() => null);
      if (resp.ok && data && data.ok !== false) {
        usingSnapshot = false;
        return { ok: true, status: resp.status, data, error: "" };
      }
      // GitHub Pages 若实时后端返回 404/5xx，GET 允许诚实降级为历史快照
      if (isGithubPages && method === "GET") {
        await loadSnapshot();
        const snapRes = serveFromSnapshot(path);
        if (snapRes) {
          usingSnapshot = true;
          return snapRes;
        }
      }
      const errDetail = (data && (data.error || data.detail)) || `HTTP ${resp.status}`;
      return { ok: false, status: resp.status, data, error: errDetail };
    } catch (err) {
      clearTimeout(timer);
      if (isGithubPages && method === "GET") {
        await loadSnapshot();
        const snapRes = serveFromSnapshot(path);
        if (snapRes) {
          usingSnapshot = true;
          return snapRes;
        }
      }
      return { ok: false, status: 0, data: null, error: err.message || `无法连接数据中枢 (${base})` };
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
    get HUB_BASE() { return resolvedBase; },
    get usingSnapshot() { return usingSnapshot; },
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
