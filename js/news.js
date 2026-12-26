// 《李大霄投资战略（第三版）》实时大盘行情抓取、人民日报 & 央视新闻 & 7×24快讯实时解析与每日简报

(function () {
  const ENGINE = window.NEWS_ENGINE;
  const NS = "http://www.w3.org/2000/svg";
  const STORAGE_CUSTOM_NEWS = "ldx_v3_custom_news_today";
  const BRIDGE_API = "http://127.0.0.1:8788/api/news";

  function el(tag, attrs = {}, text = null) {
    const node = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    if (text !== null) node.textContent = text;
    return node;
  }

  function loadCustomNews() {
    try {
      const raw = localStorage.getItem(STORAGE_CUSTOM_NEWS);
      return raw ? JSON.parse(raw) : [];
    } catch (_) {
      return [];
    }
  }

  function saveCustomNews(list) {
    const trimmed = list.slice(0, 40);
    try {
      localStorage.setItem(STORAGE_CUSTOM_NEWS, JSON.stringify(trimmed));
    } catch (_) {}
    if (window.DYNAMIC_APP && window.DYNAMIC_APP.isServerOnline()) {
      window.DYNAMIC_APP.syncState({ customNews: trimmed });
    }
  }

  function nowTimeStr() {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, "0");
    return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  }

  function todayDateStr() {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  const state = {
    indices: ENGINE.FALLBACK_INDICES.map((x) => ({ ...x })),
    peopleNews: ENGINE.FALLBACK_PEOPLE.map((x) => ({ ...x })),
    cctvNews: ENGINE.FALLBACK_CCTV.map((x) => ({ ...x })),
    wireNews: ENGINE.FALLBACK_NEWS.map((x) => ({ ...x })),
    customNews: loadCustomNews(),
    status: {
      quote: "loading",
      people: "fallback",
      cctv: "fallback",
      wire: "fallback",
      bridgeOnline: false
    },
    activeFilter: "all",
    searchQuery: "",
    refreshTimer: null,
    lastAggregate: null,
    lastAnalyzed: []
  };

  /* =========================================================
     1. 实时大盘行情抓取（腾讯财经 JSONP，无 CORS 限制）
     ========================================================= */
  function fetchLiveIndices() {
    return new Promise((resolve) => {
      const keys = ["sh000001", "sz399001", "sh000300", "sh000016", "sz399006", "r_hkHSI"];
      const metaMap = {
        sh000001: { name: "上证指数", code: "000001.SH" },
        sz399001: { name: "深证成指", code: "399001.SZ" },
        sh000300: { name: "沪深300", code: "000300.SH" },
        sh000016: { name: "上证50", code: "000016.SH" },
        sz399006: { name: "创业板指", code: "399006.SZ" },
        r_hkHSI: { name: "恒生指数", code: "HSI.HK" }
      };

      const script = document.createElement("script");
      script.charset = "gbk";
      script.async = true;
      let done = false;

      const finish = (ok) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (script.parentNode) script.parentNode.removeChild(script);
        resolve(ok);
      };

      const timer = setTimeout(() => finish(false), 4500);

      script.onload = () => {
        const parsed = [];
        keys.forEach((k) => {
          const raw = window[`v_${k}`];
          if (typeof raw === "string" && raw.includes("~")) {
            const parts = raw.split("~");
            const price = parseFloat(parts[3]);
            const change = parseFloat(parts[31]);
            const pct = parseFloat(parts[32]);
            if (Number.isFinite(price) && price > 0) {
              parsed.push({
                key: k,
                name: metaMap[k].name,
                code: metaMap[k].code,
                price,
                change: Number.isFinite(change) ? change : 0,
                pct: Number.isFinite(pct) ? pct : 0
              });
            }
          }
        });
        if (parsed.length >= 3) {
          state.indices = parsed;
          finish(true);
        } else {
          finish(false);
        }
      };

      script.onerror = () => finish(false);
      script.src = `https://qt.gtimg.cn/q=${keys.join(",")}&_=${Date.now()}`;
      document.head.appendChild(script);
    });
  }

  /* =========================================================
     2. 本地权威桥接抓取（人民日报/人民网财经 + 央视财经，启动 .bat 后自动生效）
     ========================================================= */
  async function fetchLocalBridge(force = false) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    try {
      const resp = await fetch(`${BRIDGE_API}${force ? "?force=1" : ""}`, { signal: controller.signal });
      clearTimeout(timer);
      if (!resp.ok) return null;
      const data = await resp.json();
      if (data && data.ok) return data;
      return null;
    } catch (_) {
      clearTimeout(timer);
      return null;
    }
  }

  /* =========================================================
     3. 央视新闻/央视网财经浏览器 JSONP 直连（无需桥接即可实时拉取）
     ========================================================= */
  function fetchCctvJsonp(url, globalCallbackName) {
    return new Promise((resolve) => {
      const script = document.createElement("script");
      script.async = true;
      let done = false;
      const prevCb = window[globalCallbackName];

      const finish = (items) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        window[globalCallbackName] = prevCb;
        if (script.parentNode) script.parentNode.removeChild(script);
        resolve(items);
      };

      const timer = setTimeout(() => finish(null), 5000);

      window[globalCallbackName] = (resp) => {
        const list = resp && resp.data && Array.isArray(resp.data.list) ? resp.data.list : [];
        if (list.length > 0) {
          const mapped = list.slice(0, 14).map((it, idx) => {
            const fd = String(it.focus_date || "");
            const tStr = fd.length >= 16 ? fd.slice(11, 16) : fd || nowTimeStr().slice(0, 5);
            return {
              id: `cctv_live_${it.id || idx}`,
              channel: "cctv",
              time: tStr,
              source: "央视新闻 · 央视网财经",
              title: String(it.title || "").trim(),
              summary: String(it.brief || "").trim() || "来源：央视网经济频道（jingji.cctv.com）实时直连",
              url: String(it.url || "https://jingji.cctv.com/")
            };
          }).filter((x) => x.title.length >= 5);
          finish(mapped.length ? mapped : null);
        } else {
          finish(null);
        }
      };

      script.onerror = () => finish(null);
      script.src = `${url}?_=${Date.now()}`;
      document.head.appendChild(script);
    });
  }

  async function fetchLiveCctvDirect() {
    const primary = await fetchCctvJsonp(
      "https://news.cctv.com/2019/07/gaiban/cmsdatainterface/page/economy_zixun_1.jsonp",
      "economy_zixun"
    );
    if (primary && primary.length) return primary;
    const backup = await fetchCctvJsonp(
      "https://news.cctv.com/2019/07/gaiban/cmsdatainterface/page/economy_1.jsonp",
      "economy"
    );
    return backup;
  }

  /* =========================================================
     4. 东方财富 7×24 实时财经快讯 JSONP
     ========================================================= */
  function fetchLiveWireNews() {
    return new Promise((resolve) => {
      const cbName = `__ldxNewsCb_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
      const script = document.createElement("script");
      script.async = true;
      let done = false;

      const finish = (items) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        try {
          delete window[cbName];
        } catch (_) {
          window[cbName] = undefined;
        }
        if (script.parentNode) script.parentNode.removeChild(script);
        resolve(items);
      };

      const timer = setTimeout(() => finish(null), 5000);

      window[cbName] = (resp) => {
        const list = resp && resp.data && Array.isArray(resp.data.fastNewsList) ? resp.data.fastNewsList : [];
        if (list.length > 0) {
          const mapped = list.map((it, idx) => {
            const showTime = String(it.showTime || "");
            const hhmm = showTime.length >= 16 ? showTime.slice(11, 16) : showTime.slice(-8, -3) || nowTimeStr().slice(0, 5);
            return {
              id: `em_${it.code || idx}`,
              channel: "wire",
              time: hhmm,
              source: "7×24 实时快讯",
              title: String(it.title || "").trim() || String(it.summary || "").slice(0, 48),
              summary: String(it.summary || "").trim()
            };
          });
          finish(mapped);
        } else {
          finish(null);
        }
      };

      script.onerror = () => finish(null);
      script.src = `https://np-listapi.eastmoney.com/comm/web/getFastNewsList?client=web&biz=web_724&fastColumn=102&sortEnd=&pageSize=22&req_trace=${Date.now()}&callback=${cbName}`;
      document.head.appendChild(script);
    });
  }

  /* =========================================================
     5. 统一同步三源（行情 + 本地桥接 + 央视直连 + 7×24快讯）
     ========================================================= */
  function renderBridgeTelemetry(unified) {
    const modeEl = document.getElementById("bridgeModeLabel");
    const gridEl = document.getElementById("bridgeTelemetryGrid");
    if (!modeEl || !gridEl) return;

    if (!unified || !unified.sources) {
      modeEl.textContent = "当前处于静态文件打开模式：双击根目录「启动动态网站.bat」即可启用内置人民日报 + 央视财经服务端直抓桥接。";
      gridEl.innerHTML = `
        <div class="bt-card"><div class="bt-card-head"><span>人民日报财经</span><span class="bt-off">未连接</span></div><div class="bt-card-meta">finance.people.com.cn</div></div>
        <div class="bt-card"><div class="bt-card-head"><span>央视新闻财经</span><span class="${state.status.cctv === "direct" ? "bt-ok" : "bt-off"}">${state.status.cctv === "direct" ? "浏览器直连" : "示范兜底"}</span></div><div class="bt-card-meta">news.cctv.com</div></div>
        <div class="bt-card"><div class="bt-card-head"><span>7×24 市场快讯</span><span class="${state.status.wire === "online" ? "bt-ok" : "bt-off"}">${state.status.wire === "online" ? "浏览器直连" : "示范兜底"}</span></div><div class="bt-card-meta">np-listapi.eastmoney.com</div></div>
        <div class="bt-card"><div class="bt-card-head"><span>腾讯实时指数</span><span class="${state.status.quote === "online" ? "bt-ok" : "bt-off"}">${state.status.quote === "online" ? "浏览器直连" : "参考点位"}</span></div><div class="bt-card-meta">qt.gtimg.cn</div></div>
      `;
      return;
    }

    const s = unified.sources;
    const age = Number(unified.cacheAgeSeconds || 0);
    modeEl.textContent = `内置服务端桥接已就绪（127.0.0.1:8080/api/market/live）｜更新时间 ${unified.updatedAt}｜缓存龄 ${age}s`;

    const cards = [
      { title: "人民日报财经", data: s.people, unit: "条" },
      { title: "央视新闻财经", data: s.cctv, unit: "条" },
      { title: "7×24 财经快讯", data: s.wire, unit: "条" },
      { title: "A/H 实时指数", data: s.indices, unit: "只" }
    ];

    gridEl.innerHTML = cards
      .map((c) => {
        const d = c.data || { ok: false, count: 0, latencyMs: 0, endpoint: "-" };
        return `
          <div class="bt-card">
            <div class="bt-card-head">
              <span>${c.title}</span>
              <span class="${d.ok ? "bt-ok" : "bt-off"}">${d.ok ? `在线 ${d.count}${c.unit}` : "离线兜底"}</span>
            </div>
            <div class="bt-card-meta">${d.endpoint} · ${d.latencyMs}ms${d.archiveCount ? ` · 已归档 ${d.archiveCount}条` : ""}</div>
            ${!d.ok && d.error ? `<div class="bt-card-meta" style="color:var(--accent-green);margin-top:3px;">诊断：${String(d.error).slice(0, 68)}</div>` : ""}
          </div>
        `;
      })
      .join("");
  }

  async function syncLiveFeeds(forceBridge = false) {
    const dot = document.getElementById("livePulseDot");
    const txt = document.getElementById("liveStatusText");
    txt.textContent = "正在同步大盘实时行情、人民日报财经与央视财经...";

    // 优先使用全栈动态服务器（8080 端口）统一聚合接口，无跨域限制
    if (window.DYNAMIC_APP && window.DYNAMIC_APP.ready) {
      await window.DYNAMIC_APP.ready;
    }
    if (window.DYNAMIC_APP && window.DYNAMIC_APP.isServerOnline()) {
      const unified = await window.DYNAMIC_APP.fetchMarketLive(forceBridge);
      if (unified && unified.ok) {
        state.status.bridgeOnline = true;
        if (Array.isArray(unified.indices) && unified.indices.length >= 3) {
          state.indices = unified.indices;
          state.status.quote = "online";
        }
        const livePeople = Array.isArray(unified.people) ? unified.people : [];
        const histPeople = Array.isArray(unified.peopleHistory) ? unified.peopleHistory : [];
        if (livePeople.length > 0 || histPeople.length > 0) {
          const seenP = new Set();
          const mergedP = [];
          [...livePeople, ...histPeople].forEach((it) => {
            const k = String(it.title || "");
            if (k && !seenP.has(k)) {
              seenP.add(k);
              mergedP.push(it);
            }
          });
          state.peopleNews = mergedP;
          state.status.people = livePeople.length > 0 ? "bridge" : "archive";
        } else {
          state.peopleNews = ENGINE.FALLBACK_PEOPLE.map((x) => ({ ...x }));
          state.status.people = "fallback";
        }
        if (Array.isArray(unified.cctv) && unified.cctv.length > 0) {
          state.cctvNews = unified.cctv;
          state.status.cctv = "bridge";
        } else {
          state.cctvNews = ENGINE.FALLBACK_CCTV.map((x) => ({ ...x }));
          state.status.cctv = "fallback";
        }
        if (Array.isArray(unified.wire) && unified.wire.length > 0) {
          state.wireNews = unified.wire;
          state.status.wire = "online";
        } else {
          state.wireNews = ENGINE.FALLBACK_NEWS.map((x) => ({ ...x }));
          state.status.wire = "fallback";
        }

        const srvState = await window.DYNAMIC_APP.fetchServerState();
        if (srvState && Array.isArray(srvState.customNews) && srvState.customNews.length) {
          state.customNews = srvState.customNews;
        }

        document.getElementById("lastUpdateTime").textContent = `服务端更新 ${unified.updatedAt.slice(11)}`;
        const liveCount =
          (state.status.people === "bridge" ? 1 : 0) +
          (state.status.cctv === "bridge" ? 1 : 0) +
          (state.status.wire === "online" ? 1 : 0);
        dot.className = liveCount > 0 ? "pulse-dot online" : "pulse-dot fallback";
        txt.textContent =
          liveCount > 0
            ? "全栈动态服务在线 · 服务端已实时聚合人民日报、央视财经与大盘行情"
            : "全栈动态服务在线 · 当前环境离线（使用服务端数据库 + 示范快讯流）";
        const archCnt = (unified.counts && unified.counts.peopleArchive) || 0;
        document.getElementById("srcPeopleStatus").textContent =
          state.status.people === "bridge"
            ? `实时直抓 ${livePeople.length}条 · 已归档 ${archCnt}条`
            : state.status.people === "archive"
            ? `历史实时归档 (${histPeople.length}条)`
            : "示范流（点击⚙控制台查看网络诊断）";
        document.getElementById("srcCctvStatus").textContent =
          state.status.cctv === "bridge" ? `内置桥接实时 (${state.cctvNews.length}条)` : "示范流（离线兜底）";
        document.getElementById("srcWireStatus").textContent =
          state.status.wire === "online" ? `内置桥接实时 (${state.wireNews.length}条)` : "示范流（离线兜底）";
        renderBridgeTelemetry(unified);
        renderAll();
        return;
      }
    }

    const [qOk, bridgeData, wireItems] = await Promise.all([
      fetchLiveIndices(),
      fetchLocalBridge(forceBridge),
      fetchLiveWireNews()
    ]);

    state.status.quote = qOk ? "online" : "fallback";
    state.status.bridgeOnline = Boolean(bridgeData);

    // 人民日报财经：优先本地桥接实时抓取
    if (bridgeData && Array.isArray(bridgeData.people) && bridgeData.people.length > 0) {
      state.peopleNews = bridgeData.people;
      state.status.people = "bridge";
    } else {
      state.peopleNews = ENGINE.FALLBACK_PEOPLE.map((x) => ({ ...x }));
      state.status.people = "fallback";
    }

    // 央视新闻财经：优先本地桥接，否则浏览器 JSONP 直连央视网官方接口
    if (bridgeData && Array.isArray(bridgeData.cctv) && bridgeData.cctv.length > 0) {
      state.cctvNews = bridgeData.cctv;
      state.status.cctv = "bridge";
    } else {
      const cctvDirect = await fetchLiveCctvDirect();
      if (cctvDirect && cctvDirect.length > 0) {
        state.cctvNews = cctvDirect;
        state.status.cctv = "direct";
      } else {
        state.cctvNews = ENGINE.FALLBACK_CCTV.map((x) => ({ ...x }));
        state.status.cctv = "fallback";
      }
    }

    // 7×24 快讯
    if (wireItems && wireItems.length > 0) {
      state.wireNews = wireItems;
      state.status.wire = "online";
    } else {
      state.wireNews = ENGINE.FALLBACK_NEWS.map((x) => ({ ...x }));
      state.status.wire = "fallback";
    }

    // 更新顶部状态灯与三源胶囊状态
    document.getElementById("lastUpdateTime").textContent = `更新于 ${nowTimeStr()}`;
    const anyOnline = qOk || state.status.people === "bridge" || state.status.cctv !== "fallback" || state.status.wire === "online";
    if (anyOnline) {
      dot.className = "pulse-dot online";
      txt.textContent = state.status.bridgeOnline
        ? "全源实时在线 · 人民日报 + 央视财经 + 实时行情已全面接通"
        : "实时在线 · 央视财经与实时行情/快讯已同步（开启本地桥接可直抓人民网财经）";
    } else {
      dot.className = "pulse-dot fallback";
      txt.textContent = "离线/示范模式 · 当前展示人民日报与央视财经示范流（可点击刷新重试或粘贴新闻）";
    }

    document.getElementById("srcPeopleStatus").textContent =
      state.status.people === "bridge"
        ? `本地桥接实时 (${state.peopleNews.length}条)`
        : "示范流（启动动态网站.bat可直抓）";
    document.getElementById("srcCctvStatus").textContent =
      state.status.cctv === "bridge"
        ? `本地桥接实时 (${state.cctvNews.length}条)`
        : state.status.cctv === "direct"
        ? `官网 JSONP 实时直连 (${state.cctvNews.length}条)`
        : "示范流（离线兜底）";
    document.getElementById("srcWireStatus").textContent =
      state.status.wire === "online" ? `7×24 实时在线 (${state.wireNews.length}条)` : "示范流（离线兜底）";

    renderBridgeTelemetry(null);
    renderAll();
  }

  /* =========================================================
     6. UI 渲染：指数带、仪表盘、新闻流
     ========================================================= */
  function renderIndices() {
    const grid = document.getElementById("indicesGrid");
    grid.innerHTML = state.indices
      .map((idx) => {
        const up = idx.pct >= 0;
        return `
          <div class="index-tile ${up ? "up" : "down"}">
            <div class="idx-head">
              <span class="idx-name">${idx.name}</span>
              <span class="idx-code">${idx.code}</span>
            </div>
            <div class="idx-price ${up ? "idx-up" : "idx-down"}">${idx.price.toFixed(2)}</div>
            <div class="idx-delta ${up ? "idx-up" : "idx-down"}">
              ${up ? "+" : ""}${idx.change.toFixed(2)} (${up ? "+" : ""}${idx.pct.toFixed(2)}%)
            </div>
          </div>
        `;
      })
      .join("");
  }

  function renderDailyGauge(container, score) {
    const W = 230;
    const H = 142;
    const cx = 115;
    const cy = 114;
    const r = 82;

    const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": `今日大势综合得分 ${score}` });
    const defs = el("defs");
    const grad = el("linearGradient", { id: "dailyGaugeGrad", x1: "0%", y1: "0%", x2: "100%", y2: "0%" });
    grad.appendChild(el("stop", { offset: "0%", "stop-color": "#1e6b52" }));
    grad.appendChild(el("stop", { offset: "50%", "stop-color": "#c99a32" }));
    grad.appendChild(el("stop", { offset: "100%", "stop-color": "#b8292f" }));
    defs.appendChild(grad);
    svg.appendChild(defs);

    svg.appendChild(el("path", { d: `M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`, fill: "none", stroke: "#e5dfd3", "stroke-width": "14", "stroke-linecap": "round" }));
    svg.appendChild(el("path", { d: `M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`, fill: "none", stroke: "url(#dailyGaugeGrad)", "stroke-width": "10", "stroke-linecap": "round" }));

    svg.appendChild(el("text", { x: 18, y: 132, fill: "#1e6b52", "font-size": "10", "font-weight": "700" }, "淡泊防泡沫"));
    svg.appendChild(el("text", { x: W - 18, y: 132, "text-anchor": "end", fill: "#b8292f", "font-size": "10", "font-weight": "700" }, "勇气抓底部"));

    const clamped = Math.max(-100, Math.min(100, score));
    const angleDeg = 180 - ((clamped + 100) / 200) * 180;
    const rad = (angleDeg * Math.PI) / 180;
    const nx = cx + (r - 15) * Math.cos(rad);
    const ny = cy - (r - 15) * Math.sin(rad);

    svg.appendChild(el("line", { x1: cx, y1: cy, x2: nx.toFixed(1), y2: ny.toFixed(1), stroke: "#17191c", "stroke-width": "3", "stroke-linecap": "round" }));
    svg.appendChild(el("circle", { cx, cy, r: "5.5", fill: "#17191c" }));

    const col = clamped >= 15 ? "#b8292f" : clamped <= -20 ? "#1e6b52" : "#a97c24";
    svg.appendChild(
      el("text", { x: cx, y: 92, "text-anchor": "middle", fill: col, "font-size": "24", "font-weight": "700", "font-family": "JetBrains Mono, monospace" }, `${clamped > 0 ? "+" : ""}${clamped}`)
    );

    container.innerHTML = "";
    container.appendChild(svg);
  }

  function renderDashboard(analyzed, agg) {
    renderDailyGauge(document.getElementById("dailyGaugeContainer"), agg.composite);

    const officialCnt = analyzed.filter((x) => x.isOfficial).length;
    document.getElementById("signalCountsBox").innerHTML = `
      <div class="count-pill"><span>🏛️ 人民日报 + 央视权威讯</span><strong style="color:#1d4ed8;">${officialCnt}</strong></div>
      <div class="count-pill"><span>🔴 底部勇气 / 价值利好</span><strong class="accent-red">${agg.bullCount}</strong></div>
      <div class="count-pill"><span>🟢 顶部淡泊 / 风险警示</span><strong class="accent-green">${agg.warnCount}</strong></div>
    `;

    const barMeta = [
      { key: "huijin", name: "政策与汇金" },
      { key: "capital", name: "产业资本" },
      { key: "valuation", name: "估值与红利" },
      { key: "social", name: "社保与长钱" }
    ];

    document.getElementById("dailyBaroBars").innerHTML = barMeta
      .map((b) => {
        const val = agg.baro[b.key];
        const absPct = Math.abs(val) / 2;
        const left = val >= 0 ? 50 : 50 - absPct;
        const color = val >= 0 ? "var(--accent-red)" : "var(--accent-green)";
        return `
          <div class="dbar-row">
            <span><strong>${b.name}</strong></span>
            <div class="dbar-track">
              <div class="dbar-mid"></div>
              <div class="dbar-fill" style="left:${left.toFixed(1)}%;width:${Math.max(2, absPct).toFixed(1)}%;background:${color};"></div>
            </div>
            <strong class="mono-cell" style="text-align:right;color:${color};">${val > 0 ? "+" : ""}${val}</strong>
          </div>
        `;
      })
      .join("");

    const sh = state.indices.find((x) => x.key === "sh000001") || state.indices[0];
    const badgeStyle =
      agg.stanceColor === "red"
        ? "background:rgba(184,41,47,0.12);color:#b8292f;"
        : agg.stanceColor === "green"
        ? "background:rgba(30,107,82,0.14);color:#1e6b52;"
        : "background:rgba(169,124,36,0.16);color:#a97c24;";

    const briefCard = document.getElementById("dailyBriefCard");
    briefCard.className = `card daily-brief-card tone-${agg.stanceColor}`;
    briefCard.innerHTML = `
      <span class="brief-stance-badge" style="${badgeStyle}">今日李氏综合定调（综合分 ${agg.composite > 0 ? "+" : ""}${agg.composite}）</span>
      <h2 class="brief-title">${agg.stance}</h2>
      <div class="brief-summary-text">
        截至 <strong>${todayDateStr()} ${nowTimeStr().slice(0, 5)}</strong>，${sh.name}报 <strong>${sh.price.toFixed(2)} 点</strong>（${sh.pct >= 0 ? "+" : ""}${sh.pct.toFixed(2)}%）。共聚合 <strong>${analyzed.length}</strong> 条资讯（含人民日报/央视财经权威信源 <strong>${officialCnt}</strong> 条，已施加 1.3× 政策风向标权重）：捕捉到 <strong>${agg.bullCount}</strong> 条底部勇气信号、<strong>${agg.warnCount}</strong> 条淡泊/排雷警示。
      </div>
      <div>
        <div style="font-size:13px;font-weight:700;margin-bottom:8px;">今日第三版操作纪律清单：</div>
        <ul class="action-plan-list">
          ${agg.actionPlan.map((line) => `<li>${line}</li>`).join("")}
        </ul>
      </div>
      <div class="brief-foot-quote">
        “政策与市场合一：紧盯权威央媒政策定调与四大风向标，做好人、买好股、得好报。”
      </div>
    `;
  }

  function channelSealHtml(ch) {
    if (ch === "people") return `<span class="channel-seal people">人民日报</span>`;
    if (ch === "cctv") return `<span class="channel-seal cctv">央视新闻</span>`;
    if (ch === "custom") return `<span class="channel-seal custom">手动解析</span>`;
    return `<span class="channel-seal wire">市场快讯</span>`;
  }

  function renderNewsCardHtml(item, showDelete = false) {
    const extLink = item.url
      ? `<a href="${item.url}" target="_blank" rel="noopener noreferrer" class="news-ext-link">查看原文 ↗</a>`
      : "";

    return `
      <article class="news-item-card sig-${item.signalType}">
        <div class="news-meta-top">
          <div class="news-time-src">
            ${channelSealHtml(item.channel)}
            <span class="news-time-pill">${item.time}</span>
            <span>${item.source}</span>
            <span>· ${item.dimName}</span>
          </div>
          <div style="display:flex;align-items:center;gap:8px;">
            <span class="sig-badge ${item.signalType}">${item.signalLabel}</span>
            ${showDelete ? `<button type="button" class="btn-mini btn-del-news" data-nid="${item.id}" title="移除此条">✕</button>` : ""}
          </div>
        </div>
        <div class="news-headline">${item.title}${extLink}</div>
        ${item.summary && item.summary !== item.title ? `<p class="news-summary">${item.summary}</p>` : ""}
        <div class="news-insight-box">
          <strong>李氏第三版解读：</strong>${item.insight}
        </div>
        <div class="news-tags-row">
          <div class="tag-list">
            ${item.tags.map((t) => `<span class="micro-tag">${t}</span>`).join("")}
            ${item.matchedKeywords.map((kw) => `<span class="micro-tag kw">#${kw}</span>`).join("")}
          </div>
          <span class="mono-cell" style="font-size:11.5px;color:var(--ink-muted);">信号分：${item.score > 0 ? "+" : ""}${item.score}</span>
        </div>
      </article>
    `;
  }

  function renderNewsStream(analyzed) {
    const q = state.searchQuery.trim().toLowerCase();
    const f = state.activeFilter;
    const customIds = new Set(state.customNews.map((c) => c.id));

    const filtered = analyzed.filter((item) => {
      if (f === "ch_people" && item.channel !== "people") return false;
      if (f === "ch_cctv" && item.channel !== "cctv") return false;
      if (f === "bull_courage" && item.signalType !== "bull_courage") return false;
      if (f === "warn_all" && item.signalType !== "top_calm" && item.signalType !== "black5_warn") return false;
      if (["huijin", "capital", "valuation", "social"].includes(f) && item.dim !== f) return false;
      if (f === "custom" && !customIds.has(item.id)) return false;
      if (q) {
        const hay = `${item.title} ${item.summary} ${item.source} ${item.insight} ${item.tags.join(" ")}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const listEl = document.getElementById("newsFeedList");
    if (!filtered.length) {
      listEl.innerHTML = `<div class="card" style="text-align:center;color:var(--ink-muted);padding:32px;">当前筛选条件下暂无快讯，可切换分类或粘贴今日新闻立即解析。</div>`;
      return;
    }

    listEl.innerHTML = filtered.map((it) => renderNewsCardHtml(it, customIds.has(it.id))).join("");

    listEl.querySelectorAll(".btn-del-news").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.customNews = state.customNews.filter((c) => c.id !== btn.dataset.nid);
        saveCustomNews(state.customNews);
        renderAll();
      });
    });
  }

  function renderAll() {
    renderIndices();
    // 合并顺序：用户手动解析 -> 人民日报财经 -> 央视新闻财经 -> 7×24 市场快讯（自动按标题去重）
    const seenTitle = new Set();
    const mergedRaw = [];
    [...state.customNews, ...state.peopleNews, ...state.cctvNews, ...state.wireNews].forEach((item) => {
      const key = String(item.title || "").slice(0, 28);
      if (key && !seenTitle.has(key)) {
        seenTitle.add(key);
        mergedRaw.push(item);
      }
    });

    const analyzed = mergedRaw.map((item) => ENGINE.analyzeNewsItem(item));
    const agg = ENGINE.aggregateDailyView(analyzed, state.indices);
    state.lastAnalyzed = analyzed;
    state.lastAggregate = agg;

    renderDashboard(analyzed, agg);
    renderNewsStream(analyzed);
  }

  /* =========================================================
     7. 手动粘贴消息解析 & 今日 Markdown 简报导出
     ========================================================= */
  function analyzePastedNews() {
    const raw = document.getElementById("customNewsInput").value.trim();
    if (!raw) return;

    const lines = raw
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length >= 4);

    if (!lines.length) return;

    const hhmm = nowTimeStr().slice(0, 5);
    const added = lines.map((line, i) => ({
      id: `user_${Date.now()}_${i}`,
      channel: "custom",
      time: hhmm,
      source: "手动粘贴解析",
      title: line.slice(0, 84) + (line.length > 84 ? "..." : ""),
      summary: line.length > 84 ? line : ""
    }));

    state.customNews = [...added, ...state.customNews];
    saveCustomNews(state.customNews);

    const firstAnalyzed = ENGINE.analyzeNewsItem(added[0]);
    document.getElementById("instantResultCard").innerHTML = `
      <div style="font-size:12px;font-weight:700;color:var(--accent-gold);">
        已即时解析 ${added.length} 条消息并并入今日大盘四大风向标（以下展示首条详诊）：
      </div>
      ${renderNewsCardHtml(firstAnalyzed, false)}
    `;

    document.getElementById("customNewsInput").value = "";
    renderAll();
  }

  function buildMarkdownBrief() {
    const agg = state.lastAggregate;
    const list = state.lastAnalyzed;
    if (!agg) return "";

    const idxLines = state.indices
      .map((i) => `- **${i.name}** (${i.code}): \`${i.price.toFixed(2)}\` (${i.pct >= 0 ? "+" : ""}${i.pct.toFixed(2)}%)`)
      .join("\n");

    const topOfficial = list.filter((x) => x.isOfficial).slice(0, 6);
    const topWarn = list.filter((x) => x.signalType === "top_calm" || x.signalType === "black5_warn").slice(0, 4);

    return [
      `# 《李大霄投资战略（第三版）》每日大盘实时简报`,
      `> 生成时间：${todayDateStr()} ${nowTimeStr()} ｜ 已接入：人民日报财经 · 央视新闻财经 · 7×24快讯`,
      ``,
      `## 一、核心指数快照`,
      idxLines,
      ``,
      `## 二、今日四大风向标综合研判`,
      `- **综合大势定调**：${agg.stance}（综合分：${agg.composite > 0 ? "+" : ""}${agg.composite}）`,
      `- **政策与汇金**：${agg.baro.huijin > 0 ? "+" : ""}${agg.baro.huijin}`,
      `- **产业资本**：${agg.baro.capital > 0 ? "+" : ""}${agg.baro.capital}`,
      `- **估值与红利**：${agg.baro.valuation > 0 ? "+" : ""}${agg.baro.valuation}`,
      `- **社保与长钱**：${agg.baro.social > 0 ? "+" : ""}${agg.baro.social}`,
      ``,
      `## 三、今日操作纪律清单`,
      ...agg.actionPlan.map((a, i) => `${i + 1}. ${a}`),
      ``,
      `## 四、人民日报 & 央视新闻权威财经摘录`,
      ...(topOfficial.length
        ? topOfficial.map((n) => `- [${n.channel === "people" ? "人民日报" : "央视新闻"} ${n.time}] **${n.title}** —— ${n.insight}${n.url ? ` ([原文](${n.url}))` : ""}`)
        : ["- 暂无新增"]),
      ``,
      `## 五、顶部淡泊 / 黑五类与杠杆警示 (${agg.warnCount} 条)`,
      ...(topWarn.length ? topWarn.map((n) => `- [${n.time}] ${n.title} —— ${n.insight}`) : ["- 暂无显著警示"]),
      ``,
      `---`,
      `*免责声明：本简报由本地规则引擎依据《李大霄投资战略（第三版）》读书逻辑自动生成，仅供学习参考，不构成投资建议。*`
    ].join("\n");
  }

  function setupAutoRefresh() {
    if (state.refreshTimer) {
      clearInterval(state.refreshTimer);
      state.refreshTimer = null;
    }
    const sec = Number(document.getElementById("refreshIntervalSel").value);
    if (sec > 0) {
      state.refreshTimer = setInterval(() => syncLiveFeeds(false), sec * 1000);
    }
  }

  function init() {
    document.getElementById("manualRefreshBtn").addEventListener("click", () => syncLiveFeeds(true));
    document.getElementById("refreshIntervalSel").addEventListener("change", setupAutoRefresh);

    const bridgeTipBtn = document.getElementById("toggleBridgeTipBtn");
    const bridgeBox = document.getElementById("bridgeGuideBox");
    bridgeTipBtn.addEventListener("click", () => {
      bridgeBox.hidden = !bridgeBox.hidden;
    });
    document.getElementById("forceBridgeCrawlBtn").addEventListener("click", () => {
      syncLiveFeeds(true);
    });

    // 粘贴消息解析按钮与快捷示例
    document.getElementById("analyzeCustomBtn").addEventListener("click", analyzePastedNews);
    document.getElementById("sampleBullBtn").addEventListener("click", () => {
      document.getElementById("customNewsInput").value =
        "人民日报财经评论：中央汇金扩大宽基ETF增持范围，同时逾30家央企蓝筹宣布大额注销式回购并提升分红比例，上证50股债收益差创阶段新高";
      analyzePastedNews();
    });
    document.getElementById("sampleBearBtn").addEventListener("click", () => {
      document.getElementById("customNewsInput").value =
        "央视财经提醒：多只亏损微盘题材股连续涨停掀概念爆炒潮，两融融资余额短期暴增，多家高估小盘公司大股东趁机披露清仓式减持计划";
      analyzePastedNews();
    });
    document.getElementById("clearCustomNewsBtn").addEventListener("click", () => {
      state.customNews = [];
      saveCustomNews([]);
      document.getElementById("instantResultCard").innerHTML = `<div class="instant-placeholder">已清空本地手动解析记录，可随时粘贴新的大盘消息。</div>`;
      renderAll();
    });

    // 快讯流筛选与搜索
    document.querySelectorAll("#newsFilterBar .chip").forEach((chip) => {
      chip.addEventListener("click", () => {
        document.querySelectorAll("#newsFilterBar .chip").forEach((c) => c.classList.remove("active"));
        chip.classList.add("active");
        state.activeFilter = chip.dataset.nfilter;
        renderNewsStream(state.lastAnalyzed);
      });
    });

    document.getElementById("newsSearchInput").addEventListener("input", (e) => {
      state.searchQuery = e.target.value;
      renderNewsStream(state.lastAnalyzed);
    });

    // 简报复制与导出
    const copyBtn = document.getElementById("copyBriefBtn");
    copyBtn.addEventListener("click", async () => {
      const md = buildMarkdownBrief();
      try {
        await navigator.clipboard.writeText(md);
        copyBtn.textContent = "✓ 已复制今日简报";
        setTimeout(() => (copyBtn.textContent = "📋 复制今日李氏简报"), 1800);
      } catch (_) {
        copyBtn.textContent = "请点击导出 .md 文件";
      }
    });

    document.getElementById("downloadBriefBtn").addEventListener("click", () => {
      const md = buildMarkdownBrief();
      const blob = new Blob([md], { type: "text/markdown;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `李氏每日大盘简报_${todayDateStr()}.md`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    });

    renderAll();
    syncLiveFeeds(false);
    setupAutoRefresh();
  }

  document.addEventListener("DOMContentLoaded", init);
})();
