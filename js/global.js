// 全球股市实时动态全景大屏核心引擎
// 包含：真实全球行情接入、四城世界金融时钟、动态资金流光世界地图、24H接力动画回放、估值星云气泡图、全景热力拼图及像素李老师联动

(function () {
  const GDATA = window.GLOBAL_MARKET_DATA;
  const NS = "http://www.w3.org/2000/svg";

  function el(tag, attrs = {}, text = null) {
    const node = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    if (text !== null) node.textContent = text;
    return node;
  }

  // 深拷贝市场状态并生成每个市场 24 小时平滑日内曲线（用于动画回放与分时图）
  function buildInitialMarkets() {
    return GDATA.markets.map((m, idx) => {
      const curve = [];
      let acc = 0;
      const target = m.pct;
      for (let h = 0; h < 48; h++) {
        const wave = Math.sin((h + idx * 3) * 0.42) * 0.35 + Math.cos((h - idx * 2) * 0.25) * 0.2;
        const progress = h / 47;
        acc = target * progress + wave * (1 - progress * 0.4);
        curve.push(Number(acc.toFixed(2)));
      }
      curve[47] = m.pct;
      return {
        ...m,
        basePrice: m.price / (1 + m.pct / 100),
        curve
      };
    });
  }

  const state = {
    markets: buildInitialMarkets(),
    selectedId: "sse",
    regionFilter: "all",
    barMetric: "pct", // "pct" | "pe" | "divYield"
    cnColorScheme: true, // true = A股红涨绿跌, false = 国际绿涨红跌
    pulseSim: true,
    liveOnline: false,
    relayPlaying: false,
    relayHour: 2.0, // 0..23.5 UTC
    relayTimer: null,
    pulseTimer: null,
    quant: {
      wVal: 45,
      wDiv: 40,
      wMom: -15,
      maxPeCap: 22,
      budget: 100
    },
    lastGlobalQuantPlan: null
  };

  function getColors() {
    if (state.cnColorScheme) {
      return {
        up: "#ef4444",
        upGlow: "rgba(239, 68, 68, 0.38)",
        upBg: "#991b1b",
        down: "#10b981",
        downGlow: "rgba(16, 185, 129, 0.35)",
        downBg: "#065f46"
      };
    }
    return {
      up: "#10b981",
      upGlow: "rgba(16, 185, 129, 0.38)",
      upBg: "#065f46",
      down: "#ef4444",
      downGlow: "rgba(239, 68, 68, 0.35)",
      downBg: "#991b1b"
    };
  }

  function applyCssColorVars() {
    const c = getColors();
    document.documentElement.style.setProperty("--c-up", c.up);
    document.documentElement.style.setProperty("--c-down", c.down);
  }

  function isMarketOpenAtUtc(m, utcHour) {
    if (m.utcOpen < m.utcClose) {
      return utcHour >= m.utcOpen && utcHour <= m.utcClose;
    }
    return utcHour >= m.utcOpen || utcHour <= m.utcClose;
  }

  function getDisplayPct(m) {
    if (state.relayPlaying || state.relayModeTouched) {
      const idx = Math.min(47, Math.max(0, Math.floor(state.relayHour * 2)));
      return m.curve[idx];
    }
    return m.pct;
  }

  /* =========================================================
     1. 实时全球行情拉取（优先动态服务端 /api/global/live，兜底浏览 JSONP）
     ========================================================= */
  function applyLiveQuotes(quotesObj) {
    if (!quotesObj) return 0;
    let updated = 0;
    state.markets.forEach((m) => {
      const q = quotesObj[m.code];
      if (q && Number(q.price) > 0) {
        m.price = Number(q.price);
        m.pct = Number(q.pct) || 0;
        m.change = Number(q.change) || 0;
        m.basePrice = m.price / (1 + m.pct / 100);
        m.curve[47] = m.pct;
        updated++;
      }
    });
    return updated;
  }

  function fetchGlobalJsonpDirect() {
    return new Promise((resolve) => {
      const cbName = `__ldxGlobalCb_${Date.now()}`;
      const script = document.createElement("script");
      script.async = true;
      let done = false;

      const finish = (quotes) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        try { delete window[cbName]; } catch (_) { window[cbName] = undefined; }
        if (script.parentNode) script.parentNode.removeChild(script);
        resolve(quotes);
      };

      const timer = setTimeout(() => finish(null), 4500);

      window[cbName] = (resp) => {
        const diff = resp && resp.data && Array.isArray(resp.data.diff) ? resp.data.diff : [];
        if (diff.length > 0) {
          const map = {};
          diff.forEach((it) => {
            const p = parseFloat(it.f2);
            if (Number.isFinite(p) && p > 0) {
              map[String(it.f12)] = {
                code: String(it.f12),
                price: p,
                pct: parseFloat(it.f3) || 0,
                change: parseFloat(it.f4) || 0
              };
            }
          });
          finish(map);
        } else {
          finish(null);
        }
      };

      const secids = "1.000001,0.399001,100.HSI,100.N225,100.KS11,100.SENSEX,100.AS51,100.FTSE,100.GDAXI,100.FCHI,100.SPX,100.NDX,100.DJIA,100.TSX,100.BVSP";
      script.onerror = () => finish(null);
      script.src = `https://push2.eastmoney.com/api/qt/ulist.np/get?fltt=2&invt=2&fields=f12,f14,f2,f3,f4&secids=${secids}&cb=${cbName}&_=${Date.now()}`;
      document.head.appendChild(script);
    });
  }

  async function syncGlobalLive(force = false) {
    const dot = document.getElementById("globalFeedDot");
    const txt = document.getElementById("globalFeedText");
    txt.textContent = "正在同步全球 15 大股市实时报价...";

    if (window.DYNAMIC_APP && window.DYNAMIC_APP.ready) {
      await window.DYNAMIC_APP.ready;
    }

    let count = 0;
    if (window.DYNAMIC_APP && window.DYNAMIC_APP.isServerOnline()) {
      try {
        const resp = await fetch(`${window.DYNAMIC_APP.getApiBase()}/api/global/live${force ? "?force=1" : ""}`);
        const data = await resp.json();
        if (data && data.ok && data.online && data.quotes) {
          count = applyLiveQuotes(data.quotes);
        }
      } catch (_) {}
    }

    if (count === 0) {
      const directQuotes = await fetchGlobalJsonpDirect();
      if (directQuotes) count = applyLiveQuotes(directQuotes);
    }

    const nowStr = new Date().toTimeString().slice(0, 8);
    if (count >= 5) {
      state.liveOnline = true;
      dot.className = "g-dot live";
      txt.textContent = `全球实时在线 · 已同步 ${count} 个市场 (${nowStr})`;
    } else {
      state.liveOnline = false;
      dot.className = "g-dot";
      txt.textContent = `动态仿真演练模式 · 15 大市场实时脉搏 (${nowStr})`;
    }
    renderAll();
  }

  /* =========================================================
     2. 四城世界金融时钟（每秒跳动）
     ========================================================= */
  function renderWorldClocks() {
    const now = new Date();
    const utcH = now.getUTCHours() + now.getUTCMinutes() / 60;
    const fmt = (tz) => {
      try {
        return new Intl.DateTimeFormat("zh-CN", { timeZone: tz, hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }).format(now);
      } catch (_) {
        return now.toTimeString().slice(0, 8);
      }
    };

    const cities = [
      { name: "北京/上海", tz: "Asia/Shanghai", open: utcH >= 1.5 && utcH <= 7.0 },
      { name: "东京", tz: "Asia/Tokyo", open: utcH >= 0.0 && utcH <= 6.5 },
      { name: "伦敦", tz: "Europe/London", open: utcH >= 8.0 && utcH <= 16.5 },
      { name: "纽约", tz: "America/New_York", open: utcH >= 14.5 && utcH <= 21.0 }
    ];

    document.getElementById("worldClocks").innerHTML = cities
      .map(
        (c) => `
        <div class="clock-pill">
          <span>${c.name}</span>
          <strong>${fmt(c.tz)}</strong>
          <span class="clock-state ${c.open ? "open" : "closed"}">${c.open ? "盘中" : "休市"}</span>
        </div>
      `
      )
      .join("");
  }

  /* =========================================================
     3. 顶部 5 项全球宏观脉搏 KPI
     ========================================================= */
  function renderGlobalKpis() {
    const c = getColors();
    const list = state.markets.map((m) => ({ ...m, dPct: getDisplayPct(m) }));
    const upCnt = list.filter((m) => m.dPct >= 0).length;
    const avgPct = list.reduce((s, m) => s + m.dPct, 0) / list.length;
    const leader = [...list].sort((a, b) => b.dPct - a.dPct)[0];
    const hsi = list.find((m) => m.id === "hsi");
    const spx = list.find((m) => m.id === "spx");
    const peGap = (spx.pe - hsi.pe).toFixed(1);

    document.getElementById("globalKpiGrid").innerHTML = `
      <div class="gkpi">
        <span class="gkpi-lbl">全球 15 市场涨跌宽度</span>
        <strong class="gkpi-val" style="color:${upCnt >= 8 ? c.up : c.down}">${upCnt} 涨 / ${15 - upCnt} 跌</strong>
        <span class="gkpi-sub">平均涨跌幅 ${avgPct >= 0 ? "+" : ""}${avgPct.toFixed(2)}%</span>
      </div>
      <div class="gkpi">
        <span class="gkpi-lbl">今日全球领涨先锋</span>
        <strong class="gkpi-val" style="color:${c.up}">${leader.flag} ${leader.dPct >= 0 ? "+" : ""}${leader.dPct.toFixed(2)}%</strong>
        <span class="gkpi-sub">${leader.name} (${leader.city})</span>
      </div>
      <div class="gkpi">
        <span class="gkpi-lbl">中港 vs 美股 PE 估值剪刀差</span>
        <strong class="gkpi-val" style="color:#f4d38c">${peGap}x</strong>
        <span class="gkpi-sub">标普 ${spx.pe}x vs 恒指 ${hsi.pe}x（估值洼地）</span>
      </div>
      <div class="gkpi">
        <span class="gkpi-lbl">全球最高股息红利代表</span>
        <strong class="gkpi-val" style="color:#38bdf8">恒指 ${hsi.divYield}%</strong>
        <span class="gkpi-sub">上证 3.1% ｜ 纳斯达克仅 0.72%</span>
      </div>
      <div class="gkpi">
        <span class="gkpi-lbl">李氏跨市场配置定调</span>
        <strong class="gkpi-val" style="font-size:18px;color:#f4d38c;">东稳西高 · 拥抱洼地</strong>
        <span class="gkpi-sub">低PE高股息核心蓝筹具备全球性价比</span>
      </div>
    `;
  }

  /* =========================================================
     4. 核心震撼图：动态世界金融地图 + 资金流光弧 + 脉动节点
     ========================================================= */
  function projectLonLat(lon, lat) {
    const x = ((lon + 180) / 360) * 1000;
    const y = ((90 - lat) / 180) * 480;
    return [x, y];
  }

  function renderWorldMap() {
    const container = document.getElementById("worldMapContainer");
    const c = getColors();
    const W = 1000;
    const H = 480;
    const activeUtc = state.relayPlaying || state.relayModeTouched
      ? state.relayHour
      : new Date().getUTCHours() + new Date().getUTCMinutes() / 60;

    const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": "全球股市实时动态脉搏世界地图" });

    // Defs: 发光滤镜 & 资金弧线渐变
    const defs = el("defs");
    const glow = el("filter", { id: "neonGlow", x: "-40%", y: "-40%", width: "180%", height: "180%" });
    glow.appendChild(el("feGaussianBlur", { stdDeviation: "3.5", result: "blur" }));
    const merge = el("feMerge");
    merge.appendChild(el("feMergeNode", { in: "blur" }));
    merge.appendChild(el("feMergeNode", { in: "SourceGraphic" }));
    glow.appendChild(merge);
    defs.appendChild(glow);

    const sunGrad = el("linearGradient", { id: "activeBandGrad", x1: "0%", y1: "0%", x2: "100%", y2: "0%" });
    sunGrad.appendChild(el("stop", { offset: "0%", "stop-color": "#38bdf8", "stop-opacity": "0" }));
    sunGrad.appendChild(el("stop", { offset: "50%", "stop-color": "#38bdf8", "stop-opacity": "0.14" }));
    sunGrad.appendChild(el("stop", { offset: "100%", "stop-color": "#38bdf8", "stop-opacity": "0" }));
    defs.appendChild(sunGrad);
    svg.appendChild(defs);

    // 经纬网格
    for (let x = 100; x < W; x += 100) {
      svg.appendChild(el("line", { x1: x, y1: 0, x2: x, y2: H, stroke: "rgba(148,163,184,0.08)", "stroke-dasharray": "3 5" }));
    }
    for (let y = 80; y < H; y += 80) {
      svg.appendChild(el("line", { x1: 0, y1: y, x2: W, y2: y, stroke: "rgba(148,163,184,0.08)", "stroke-dasharray": "3 5" }));
    }

    // 活跃日照交易时区光带（随 UTC 时间动态横扫地球）
    const sunLon = ((12 - activeUtc) * 15 + 540) % 360 - 180;
    const sunX = ((sunLon + 180) / 360) * W;
    svg.appendChild(el("rect", { x: (sunX - 135).toFixed(1), y: 0, width: 270, height: H, fill: "url(#activeBandGrad)" }));

    // 绘制世界大陆剪影
    GDATA.worldContinents.forEach((d) => {
      svg.appendChild(
        el("path", {
          d,
          fill: "#172338",
          stroke: "#2d4061",
          "stroke-width": "1.2",
          "stroke-linejoin": "round"
        })
      );
    });

    // 市场坐标映射
    const posMap = {};
    state.markets.forEach((m) => {
      posMap[m.id] = projectLonLat(m.lon, m.lat);
    });

    // 跨洋动态资金流光弧
    GDATA.capitalArcs.forEach((arc) => {
      const p1 = posMap[arc.from];
      const p2 = posMap[arc.to];
      if (!p1 || !p2) return;
      const mx = (p1[0] + p2[0]) / 2;
      const my = Math.min(p1[1], p2[1]) - Math.min(95, Math.abs(p2[0] - p1[0]) * 0.22);
      const pathD = `M ${p1[0].toFixed(1)} ${p1[1].toFixed(1)} Q ${mx.toFixed(1)} ${Math.max(18, my).toFixed(1)} ${p2[0].toFixed(1)} ${p2[1].toFixed(1)}`;
      svg.appendChild(el("path", { d: pathD, fill: "none", stroke: "rgba(244,211,140,0.16)", "stroke-width": "1.2" }));
      svg.appendChild(el("path", { d: pathD, fill: "none", stroke: "#f4d38c", "stroke-width": "1.6", class: "flow-arc", opacity: "0.75" }));
    });

    // 15 个全球交易所脉动节点
    const visibleIds = new Set(
      state.markets
        .filter((m) => state.regionFilter === "all" || m.region === state.regionFilter)
        .map((m) => m.id)
    );

    const openCities = [];

    state.markets.forEach((m) => {
      const [cx, cy] = posMap[m.id];
      const dPct = getDisplayPct(m);
      const isUp = dPct >= 0;
      const col = isUp ? c.up : c.down;
      const isSel = m.id === state.selectedId;
      const isVis = visibleIds.has(m.id);
      const isOpen = isMarketOpenAtUtc(m, activeUtc);
      if (isOpen) openCities.push(m.city);

      const r = Math.max(5.5, Math.min(11.5, 4.5 + Math.sqrt(m.mktCapTrillion) * 1.1));
      const g = el("g", { style: `cursor:pointer; opacity:${isVis ? 1 : 0.18}; transition:opacity 0.25s;` });
      g.appendChild(el("title", {}, `${m.name} (${m.city})｜${m.price.toFixed(2)}｜${dPct >= 0 ? "+" : ""}${dPct.toFixed(2)}%｜PE ${m.pe}x`));

      // 盘中或选中的脉冲雷达波纹
      if (isVis && (isOpen || isSel || Math.abs(dPct) >= 0.7)) {
        g.appendChild(el("circle", { cx, cy, r: (r + 3).toFixed(1), fill: "none", stroke: col, "stroke-width": "1.6", class: "hub-pulse" }));
      }
      if (isSel) {
        g.appendChild(el("circle", { cx, cy, r: (r + 8).toFixed(1), fill: "none", stroke: "#f4d38c", "stroke-width": "2", "stroke-dasharray": "3 2" }));
      }

      // 发光主圆点
      g.appendChild(el("circle", { cx, cy, r: "16", fill: "transparent" }));
      g.appendChild(
        el("circle", {
          cx,
          cy,
          r: r.toFixed(1),
          fill: col,
          stroke: isSel ? "#ffffff" : "#0b1120",
          "stroke-width": isSel ? "2.4" : "1.5",
          filter: "url(#neonGlow)"
        })
      );

      // 精简不重叠标注（关键市场或选中市场显示浮动数字胶囊）
      const keyLabels = new Set(["sse", "hsi", "n225", "sensex", "as51", "ftse", "gdaxi", "spx", "ndx", "bvsp"]);
      if (isVis && (isSel || keyLabels.has(m.id))) {
        const dy = m.id === "hsi" || m.id === "ndx" ? r + 14 : -(r + 7);
        const dx = m.id === "ftse" ? -12 : m.id === "gdaxi" ? 14 : 0;
        const shortN = m.name.replace("美国", "").replace("英国", "").replace("德国", "").replace("印度孟买", "印度").replace("巴西圣保罗", "巴西").slice(0, 5);
        g.appendChild(
          el(
            "text",
            {
              x: (cx + dx).toFixed(1),
              y: (cy + dy).toFixed(1),
              "text-anchor": "middle",
              fill: isSel ? "#f4d38c" : "#e2e8f0",
              "font-size": isSel ? "11.5" : "10",
              "font-weight": "700",
              "font-family": "Noto Sans SC, sans-serif"
            },
            `${shortN} ${dPct >= 0 ? "+" : ""}${dPct.toFixed(2)}%`
          )
        );
      }

      g.addEventListener("click", () => {
        state.selectedId = m.id;
        renderAll();
      });
      svg.appendChild(g);
    });

    container.innerHTML = "";
    container.appendChild(svg);

    document.getElementById("mapSessionLabel").textContent = openCities.length
      ? `盘中活跃市场：${Array.from(new Set(openCities)).slice(0, 5).join(" · ")}`
      : "当前处于跨洲切换休盘时段（可点击下方播放 24H 动态接力）";

    // 底部快选滚动胶囊
    document.getElementById("mapBottomTicker").innerHTML = state.markets
      .map((m) => {
        const dPct = getDisplayPct(m);
        const col = dPct >= 0 ? c.up : c.down;
        return `
          <button type="button" class="mini-mkt-chip ${m.id === state.selectedId ? "active" : ""}" data-mid="${m.id}">
            <span>${m.flag} ${m.name}</span>
            <strong style="font-family:var(--font-mono);color:${col}">${dPct >= 0 ? "+" : ""}${dPct.toFixed(2)}%</strong>
          </button>
        `;
      })
      .join("");

    document.querySelectorAll("#mapBottomTicker .mini-mkt-chip").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.selectedId = btn.dataset.mid;
        renderAll();
      });
    });
  }

  /* =========================================================
     5. 右侧焦点市场深度档案 + 实时分时波浪 + 像素李老师联动
     ========================================================= */
  function renderSpotlight() {
    const m = state.markets.find((x) => x.id === state.selectedId) || state.markets[0];
    const c = getColors();
    const dPct = getDisplayPct(m);
    const isUp = dPct >= 0;
    const col = isUp ? c.up : c.down;
    const livePrice = m.basePrice * (1 + dPct / 100);
    const liveChg = livePrice - m.basePrice;

    // 绘制霓虹分时波浪 SVG
    const sw = 320;
    const sh = 96;
    const minV = Math.min(-0.5, ...m.curve) * 1.15;
    const maxV = Math.max(0.5, ...m.curve) * 1.15;
    const xOf = (i) => 8 + (i / 47) * (sw - 16);
    const yOf = (v) => 10 + (sh - 20) - ((v - minV) / Math.max(0.1, maxV - minV)) * (sh - 20);
    const zeroY = yOf(0);

    const pts = m.curve.map((v, i) => `${i === 0 ? "M" : "L"} ${xOf(i).toFixed(1)} ${yOf(v).toFixed(1)}`).join(" ");
    const areaD = `${pts} L ${xOf(47).toFixed(1)} ${zeroY.toFixed(1)} L ${xOf(0).toFixed(1)} ${zeroY.toFixed(1)} Z`;

    const sparkSvg = `
      <svg viewBox="0 0 ${sw} ${sh}" style="width:100%;height:auto;display:block;">
        <line x1="8" y1="${zeroY.toFixed(1)}" x2="${sw - 8}" y2="${zeroY.toFixed(1)}" stroke="#334155" stroke-dasharray="3 3" />
        <path d="${areaD}" fill="${isUp ? c.upGlow : c.downGlow}" opacity="0.45" />
        <path d="${pts}" fill="none" stroke="${col}" stroke-width="2.4" stroke-linejoin="round" />
        <circle cx="${xOf(47).toFixed(1)}" cy="${yOf(dPct).toFixed(1)}" r="4" fill="${col}" />
      </svg>
    `;

    const card = document.getElementById("marketSpotlightCard");
    card.innerHTML = `
      <div>
        <div class="spot-head">
          <div>
            <div class="spot-title">${m.flag} ${m.name}</div>
            <div class="spot-sub">${m.en} · ${m.city} · ${m.regionName}市场</div>
          </div>
          <span class="g-micro-tag">${m.code}</span>
        </div>

        <div class="spot-price-row" style="margin-top:12px;">
          <span class="spot-price" style="color:${col}">${livePrice.toFixed(2)}</span>
          <span class="spot-pct" style="background:${isUp ? c.upGlow : c.downGlow};color:${col}">
            ${dPct >= 0 ? "+" : ""}${dPct.toFixed(2)}% (${liveChg >= 0 ? "+" : ""}${liveChg.toFixed(1)})
          </span>
        </div>
      </div>

      <div class="spot-spark">
        <div style="font-size:11px;color:#94a3b8;margin-bottom:4px;display:flex;justify-content:space-between;">
          <span>24H 跨时区动态波浪走势</span>
          <span style="font-family:var(--font-mono);">零轴基准 0.00%</span>
        </div>
        ${sparkSvg}
      </div>

      <div class="spot-metrics-3">
        <div class="sm-cell"><span>市盈率 PE</span><strong>${m.pe.toFixed(1)}x</strong></div>
        <div class="sm-cell"><span>股息率</span><strong>${m.divYield.toFixed(2)}%</strong></div>
        <div class="sm-cell"><span>总市值(约)</span><strong>$${m.mktCapTrillion}T</strong></div>
      </div>

      <div class="spot-ldx-box">
        <span class="spot-ldx-zone">★ 李氏第三版全球视角：${m.ldxZone}</span><br />
        ${m.ldxNote}
      </div>

      <button type="button" class="cmd-btn cmd-btn-red" id="askPixelAboutMarketBtn" style="width:100%;">
        🤖 让像素李老师（DeepSeek）深度点评「${m.name}」
      </button>
    `;

    document.getElementById("askPixelAboutMarketBtn").addEventListener("click", () => {
      const fab = document.getElementById("pixelFabBtn");
      const panel = document.getElementById("pixelChatPanel");
      const input = document.getElementById("pixelChatInput");
      const form = document.getElementById("pixelChatForm");
      if (panel && panel.hidden && fab) fab.click();
      if (input && form) {
        input.value = `请结合《李大霄投资战略（第三版）》“把眼光更多放在其他市场”的观点，对比分析当前 ${m.name}（市盈率约 ${m.pe} 倍、股息率 ${m.divYield}%、今日涨跌 ${dPct >= 0 ? "+" : ""}${dPct.toFixed(2)}%）与A股/港股的投资性价比。`;
        form.dispatchEvent(new Event("submit", { cancelable: true }));
      }
    });
  }

  /* =========================================================
     6. 24小时接力动态赛马柱状图
     ========================================================= */
  function renderRaceBars() {
    const c = getColors();
    const metric = state.barMetric;
    const rows = state.markets.map((m) => ({
      ...m,
      val: metric === "pct" ? getDisplayPct(m) : m[metric]
    }));

    if (metric === "pe") rows.sort((a, b) => a.val - b.val); // PE 越低越排前面（凸显洼地！）
    else rows.sort((a, b) => b.val - a.val);

    const maxAbs =
      metric === "pct"
        ? Math.max(2.0, ...rows.map((r) => Math.abs(r.val)))
        : Math.max(...rows.map((r) => r.val)) * 1.05;

    document.getElementById("globalRaceBars").innerHTML = rows
      .map((r) => {
        let barStyle = "";
        let valText = "";
        let valCol = "#f8fafc";

        if (metric === "pct") {
          const wPct = Math.min(48, (Math.abs(r.val) / maxAbs) * 48);
          const left = r.val >= 0 ? 50 : 50 - wPct;
          const col = r.val >= 0 ? c.up : c.down;
          barStyle = `position:absolute;left:${left.toFixed(1)}%;width:${Math.max(1.5, wPct).toFixed(1)}%;background:linear-gradient(90deg,${col},${col}cc);`;
          valText = `${r.val >= 0 ? "+" : ""}${r.val.toFixed(2)}%`;
          valCol = col;
        } else if (metric === "pe") {
          const wPct = (r.val / maxAbs) * 100;
          const col = r.val <= 14 ? "#ef4444" : r.val <= 20 ? "#f4d38c" : "#38bdf8";
          barStyle = `width:${wPct.toFixed(1)}%;background:linear-gradient(90deg,${col}aa,${col});`;
          valText = `${r.val.toFixed(1)}x ${r.val <= 14 ? "洼地" : r.val >= 24 ? "偏高" : ""}`;
          valCol = col;
        } else {
          const wPct = (r.val / maxAbs) * 100;
          const col = r.val >= 3.0 ? "#f4d38c" : "#64748b";
          barStyle = `width:${wPct.toFixed(1)}%;background:linear-gradient(90deg,#b8292f,${col});`;
          valText = `${r.val.toFixed(2)}%`;
          valCol = col;
        }

        return `
          <div class="race-row" data-mid="${r.id}">
            <div class="race-name">
              <span>${r.flag}</span>
              <span>${r.name}</span>
            </div>
            <div class="race-bar-track">
              ${metric === "pct" ? '<div style="position:absolute;left:50%;top:0;bottom:0;width:1.5px;background:#475569;"></div>' : ""}
              <div class="race-bar-fill" style="${barStyle}"></div>
            </div>
            <div class="race-val" style="color:${valCol}">${valText}</div>
          </div>
        `;
      })
      .join("");

    document.querySelectorAll("#globalRaceBars .race-row").forEach((row) => {
      row.addEventListener("click", () => {
        state.selectedId = row.dataset.mid;
        renderAll();
        document.getElementById("world-map-section").scrollIntoView({ behavior: "smooth" });
      });
    });
  }

  /* =========================================================
     7. 全球估值星云气泡图 & 全景热力拼图
     ========================================================= */
  function renderGalaxyChart() {
    const container = document.getElementById("galaxySvgContainer");
    const c = getColors();
    const W = 560;
    const H = 370;
    const pad = { top: 28, right: 24, bottom: 42, left: 48 };
    const plotW = W - pad.left - pad.right;
    const plotH = H - pad.top - pad.bottom;

    const minPe = 6;
    const maxPe = 38;
    const pcts = state.markets.map((m) => getDisplayPct(m));
    const maxAbsY = Math.max(1.8, ...pcts.map((v) => Math.abs(v))) * 1.25;

    const xOf = (pe) => pad.left + ((Math.max(minPe, Math.min(maxPe, pe)) - minPe) / (maxPe - minPe)) * plotW;
    const yOf = (p) => pad.top + plotH - ((p + maxAbsY) / (2 * maxAbsY)) * plotH;

    const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": "全球股市PE估值与涨跌气泡星云图" });

    // 左侧低估洼地区（PE <= 15）
    const x15 = xOf(15);
    svg.appendChild(el("rect", { x: pad.left, y: pad.top, width: x15 - pad.left, height: plotH, fill: "rgba(239,68,68,0.08)", stroke: "rgba(239,68,68,0.22)", "stroke-dasharray": "4 3" }));
    svg.appendChild(el("text", { x: pad.left + 8, y: pad.top + 16, fill: "#fca5a5", "font-size": "10.5", "font-weight": "700" }, "★ 李氏全球估值洼地 (PE≤15x)"));

    // 右侧高估拥挤区（PE >= 24）
    const x24 = xOf(24);
    svg.appendChild(el("rect", { x: x24, y: pad.top, width: W - pad.right - x24, height: plotH, fill: "rgba(56,189,248,0.07)", stroke: "rgba(56,189,248,0.22)", "stroke-dasharray": "4 3" }));
    svg.appendChild(el("text", { x: W - pad.right - 6, y: pad.top + 16, "text-anchor": "end", fill: "#7dd3fc", "font-size": "10.5", "font-weight": "700" }, "高估值拥挤区 (PE≥24x)"));

    // 零涨跌中轴线
    const zy = yOf(0);
    svg.appendChild(el("line", { x1: pad.left, y1: zy, x2: W - pad.right, y2: zy, stroke: "#475569", "stroke-dasharray": "4 4" }));

    // 坐标刻度
    [10, 15, 20, 25, 30, 35].forEach((pe) => {
      const x = xOf(pe);
      svg.appendChild(el("line", { x1: x, y1: pad.top, x2: x, y2: pad.top + plotH, stroke: "rgba(148,163,184,0.1)" }));
      svg.appendChild(el("text", { x, y: H - 20, "text-anchor": "middle", fill: "#94a3b8", "font-size": "10", "font-family": "JetBrains Mono, monospace" }, `${pe}x`));
    });
    svg.appendChild(el("text", { x: pad.left + plotW / 2, y: H - 4, "text-anchor": "middle", fill: "#cbd5e1", "font-size": "11" }, "市盈率 PE（气泡大小代表市场总市值） →"));

    [-1.5, 0, 1.5].forEach((v) => {
      const y = yOf(v);
      svg.appendChild(el("text", { x: pad.left - 8, y: y + 4, "text-anchor": "end", fill: "#94a3b8", "font-size": "10", "font-family": "JetBrains Mono, monospace" }, `${v > 0 ? "+" : ""}${v}%`));
    });

    state.markets.forEach((m) => {
      const dPct = getDisplayPct(m);
      const cx = xOf(m.pe);
      const cy = yOf(dPct);
      const r = Math.max(7, Math.min(26, 5 + Math.sqrt(m.mktCapTrillion) * 2.8));
      const col = dPct >= 0 ? c.up : c.down;
      const isSel = m.id === state.selectedId;

      const g = el("g", { style: "cursor:pointer;" });
      g.appendChild(el("title", {}, `${m.name}｜PE ${m.pe}x｜涨跌 ${dPct >= 0 ? "+" : ""}${dPct.toFixed(2)}%｜市值 $${m.mktCapTrillion}T`));
      g.appendChild(
        el("circle", {
          cx: cx.toFixed(1),
          cy: cy.toFixed(1),
          r: r.toFixed(1),
          fill: col,
          opacity: isSel ? "0.92" : "0.62",
          stroke: isSel ? "#f4d38c" : "#ffffff",
          "stroke-width": isSel ? "2.6" : "1"
        })
      );
      const shortN = m.name.replace("美国", "").replace("英国", "").replace("德国", "").replace("法国", "").replace("印度孟买", "印度").replace("巴西圣保罗", "巴西").slice(0, 4);
      g.appendChild(
        el("text", { x: cx.toFixed(1), y: (cy + 3.5).toFixed(1), "text-anchor": "middle", fill: "#ffffff", "font-size": r >= 14 ? "10.5" : "9", "font-weight": "700" }, shortN)
      );
      g.addEventListener("click", () => {
        state.selectedId = m.id;
        renderAll();
      });
      svg.appendChild(g);
    });

    container.innerHTML = "";
    container.appendChild(svg);
  }

  function renderHeatmap() {
    const c = getColors();
    const groups = [
      { key: "apac", title: "亚太核心市场 (ASIA-PACIFIC)" },
      { key: "europe", title: "欧洲核心市场 (EUROPE)" },
      { key: "americas", title: "美洲核心市场 (AMERICAS)" }
    ];

    document.getElementById("globalHeatmapGrid").innerHTML = groups
      .map((grp) => {
        const items = state.markets.filter((m) => m.region === grp.key);
        const tiles = items
          .map((m) => {
            const dPct = getDisplayPct(m);
            const intensity = Math.min(1, 0.35 + Math.abs(dPct) / 2.2);
            const bg =
              dPct >= 0
                ? state.cnColorScheme
                  ? `rgba(184, 41, 47, ${intensity.toFixed(2)})`
                  : `rgba(16, 185, 129, ${intensity.toFixed(2)})`
                : state.cnColorScheme
                ? `rgba(16, 185, 129, ${intensity.toFixed(2)})`
                : `rgba(184, 41, 47, ${intensity.toFixed(2)})`;
            const flexBasis = Math.max(118, Math.min(220, 100 + Math.sqrt(m.mktCapTrillion) * 18));
            return `
              <div class="hm-tile" data-mid="${m.id}" style="background:${bg};flex:1 1 ${flexBasis.toFixed(0)}px;">
                <div class="hm-tile-name">${m.flag} ${m.name}</div>
                <div class="hm-tile-pct">${dPct >= 0 ? "+" : ""}${dPct.toFixed(2)}%</div>
                <div class="hm-tile-pe">PE ${m.pe}x · 息 ${m.divYield}%</div>
              </div>
            `;
          })
          .join("");
        return `<div><div class="hm-region-label">${grp.title}</div><div class="hm-tiles">${tiles}</div></div>`;
      })
      .join("");

    document.querySelectorAll("#globalHeatmapGrid .hm-tile").forEach((tile) => {
      tile.addEventListener("click", () => {
        state.selectedId = tile.dataset.mid;
        renderAll();
        document.getElementById("world-map-section").scrollIntoView({ behavior: "smooth" });
      });
    });
  }

  /* =========================================================
     8. 24小时接力播放器 & 实时脉搏微波动引擎
     ========================================================= */
  function updateRelayHud() {
    const h = state.relayHour;
    const bjH = (h + 8) % 24;
    const fmtH = (val) => `${String(Math.floor(val)).padStart(2, "0")}:${val % 1 >= 0.5 ? "30" : "00"}`;
    document.getElementById("relayTimeBadge").textContent = `北京时间 ${fmtH(bjH)} (${fmtH(h)} UTC)`;

    let story = GDATA.relayStages[0].label;
    for (const st of GDATA.relayStages) {
      if (h >= st.hour) story = st.label;
    }
    document.getElementById("relayStoryLine").textContent = story;
  }

  function startPulseLoop() {
    if (state.pulseTimer) clearInterval(state.pulseTimer);
    state.pulseTimer = setInterval(() => {
      if (!state.pulseSim || state.relayPlaying) return;
      // 随机挑选 3 个市场产生轻量真实盘口波动，触发视觉生命力
      for (let i = 0; i < 3; i++) {
        const m = state.markets[Math.floor(Math.random() * state.markets.length)];
        const delta = (Math.random() - 0.49) * 0.14;
        m.pct = Number(Math.max(-5.5, Math.min(5.5, m.pct + delta)).toFixed(2));
        m.price = m.basePrice * (1 + m.pct / 100);
        m.change = m.price - m.basePrice;
        m.curve.shift();
        m.curve.push(m.pct);
      }
      renderAll();
    }, 2400);
  }

  /* =========================================================
     8. 全球跨市场多因子量化配置引擎（实时 Z-Score 估值+红利+逆向模型）
     ========================================================= */
  function renderGlobalQuantEngine() {
    const q = state.quant;
    document.getElementById("gqValWeightVal").textContent = `${q.wVal}%`;
    document.getElementById("gqDivWeightVal").textContent = `${q.wDiv}%`;
    document.getElementById("gqMomWeightVal").textContent =
      q.wMom < 0 ? `${q.wMom}% (逆向加仓)` : q.wMom > 0 ? `+${q.wMom}% (趋势动量)` : "0% (中性)";
    document.getElementById("gqMaxPeCapVal").textContent = `≤ ${q.maxPeCap}x`;
    document.getElementById("gqBudgetVal").textContent = `${q.budget} 万元`;

    // Z-score 标准化工具
    const zArr = (arr) => {
      const mean = arr.reduce((a, b) => a + b, 0) / arr.length;
      const std = Math.sqrt(arr.reduce((s, v) => s + Math.pow(v - mean, 2), 0) / arr.length) || 1;
      return arr.map((v) => (v - mean) / std);
    };

    const epArr = state.markets.map((m) => 100 / Math.max(4, m.pe));
    const divArr = state.markets.map((m) => m.divYield);
    const pctArr = state.markets.map((m) => getDisplayPct(m));

    const zEp = zArr(epArr);
    const zDiv = zArr(divArr);
    const zPct = zArr(pctArr);

    const wAbsSum = Math.max(1, q.wVal + q.wDiv + Math.abs(q.wMom));
    const scored = state.markets.map((m, i) => {
      const rawZ = (q.wVal * zEp[i] + q.wDiv * zDiv[i] + q.wMom * zPct[i]) / wAbsSum;
      const score = Math.max(10, Math.min(99, Math.round(60 + rawZ * 20)));
      const eligible = m.pe <= q.maxPeCap;
      return {
        ...m,
        dPct: pctArr[i],
        quantScore: score,
        eligible
      };
    });

    // 选出符合 PE 上限且评分靠前的最多 7 个全球市场，按 softmax 得分加权（单市场上限 28%）
    const eligibleList = scored.filter((x) => x.eligible).sort((a, b) => b.quantScore - a.quantScore);
    const picks = eligibleList.slice(0, 7);
    const scorePowerSum = picks.reduce((s, x) => s + Math.pow(x.quantScore / 50, 2.2), 0) || 1;

    const rawWeights = new Map();
    picks.forEach((p) => {
      rawWeights.set(p.id, Math.min(0.28, Math.pow(p.quantScore / 50, 2.2) / scorePowerSum));
    });
    const normSum = Array.from(rawWeights.values()).reduce((a, b) => a + b, 0) || 1;

    const tableRows = scored
      .map((m) => {
        const w = rawWeights.has(m.id) ? (rawWeights.get(m.id) / normSum) * 100 : 0;
        const allocWan = (q.budget * w) / 100;
        return { ...m, weightPct: w, allocWan };
      })
      .sort((a, b) => b.weightPct - a.weightPct || b.quantScore - a.quantScore);

    let wPe = 0;
    let wDiv = 0;
    tableRows.forEach((r) => {
      if (r.weightPct > 0) {
        wPe += (r.pe * r.weightPct) / 100;
        wDiv += (r.divYield * r.weightPct) / 100;
      }
    });
    const estAnnualDiv = (q.budget * wDiv) / 100;

    state.lastGlobalQuantPlan = {
      updatedAt: new Date().toLocaleString("zh-CN", { hour12: false }),
      budget: q.budget,
      weightedPe: Number(wPe.toFixed(1)),
      weightedDiv: Number(wDiv.toFixed(2)),
      estAnnualDiv: Number(estAnnualDiv.toFixed(2)),
      picks: tableRows.filter((r) => r.weightPct > 0).map((r) => ({
        id: r.id,
        name: r.name,
        flag: r.flag,
        pe: r.pe,
        divYield: r.divYield,
        quantScore: r.quantScore,
        weightPct: Number(r.weightPct.toFixed(1)),
        allocWan: Number(r.allocWan.toFixed(1))
      }))
    };

    try {
      localStorage.setItem("ldx_v3_global_quant_plan", JSON.stringify(state.lastGlobalQuantPlan));
    } catch (_) {}

    document.getElementById("gqSelectedCountBadge").textContent = `量化入选 ${picks.length} / 15 市场`;
    document.getElementById("gqSummaryKpis").innerHTML = `
      <div class="sm-cell"><span>组合加权 PE</span><strong style="color:#f4d38c;">${wPe.toFixed(1)}x</strong></div>
      <div class="sm-cell"><span>加权股息率</span><strong style="color:#fca5a5;">${wDiv.toFixed(2)}%</strong></div>
      <div class="sm-cell"><span>预计年化收息</span><strong style="color:#4ade80;">${estAnnualDiv.toFixed(2)}万</strong></div>
    `;

    document.getElementById("gqAllocTableBody").innerHTML = tableRows
      .map((r) => {
        const sigCls = r.weightPct >= 15 ? "buy" : r.weightPct > 0 ? "hold" : "skip";
        const sigTxt = r.weightPct >= 15 ? "超配核心" : r.weightPct > 0 ? "分散配置" : r.eligible ? "备选观察" : "PE超限剔除";
        return `
          <tr>
            <td><strong>${r.flag} ${r.name}</strong></td>
            <td style="font-family:var(--font-mono);color:#f4d38c;font-weight:700;">${r.quantScore}</td>
            <td style="font-family:var(--font-mono);">${r.pe.toFixed(1)}x / ${r.divYield.toFixed(1)}%</td>
            <td style="font-family:var(--font-mono);font-weight:700;color:${r.weightPct > 0 ? "#fca5a5" : "#64748b"};">${r.weightPct.toFixed(1)}%</td>
            <td style="font-family:var(--font-mono);">${r.allocWan > 0 ? `${r.allocWan.toFixed(1)} 万` : "—"}</td>
            <td><span class="gq-sig ${sigCls}">${sigTxt}</span></td>
          </tr>
        `;
      })
      .join("");
  }

  function renderAll() {
    applyCssColorVars();
    renderGlobalKpis();
    renderWorldMap();
    renderSpotlight();
    renderRaceBars();
    renderGalaxyChart();
    renderHeatmap();
    renderGlobalQuantEngine();
  }

  function init() {
    renderWorldClocks();
    setInterval(renderWorldClocks, 1000);

    // 区域筛选
    document.querySelectorAll("#regionFilterBtns .g-chip").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll("#regionFilterBtns .g-chip").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        state.regionFilter = btn.dataset.region;
        renderWorldMap();
      });
    });

    // 排行榜指标切换
    document.querySelectorAll("#barMetricTabs .g-chip").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll("#barMetricTabs .g-chip").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        state.barMetric = btn.dataset.bmetric;
        renderRaceBars();
      });
    });

    // 红涨绿跌 / 绿涨红跌切换
    const colBtn = document.getElementById("toggleColorSchemeBtn");
    colBtn.addEventListener("click", () => {
      state.cnColorScheme = !state.cnColorScheme;
      colBtn.textContent = state.cnColorScheme ? "配色：A股红涨绿跌" : "配色：国际绿涨红跌";
      renderAll();
    });

    // 动态脉搏开关
    const pulseBtn = document.getElementById("togglePulseSimBtn");
    pulseBtn.addEventListener("click", () => {
      state.pulseSim = !state.pulseSim;
      pulseBtn.classList.toggle("active", state.pulseSim);
      pulseBtn.textContent = state.pulseSim ? "⚡ 动态脉搏：开" : "⚡ 动态脉搏：关";
    });

    document.getElementById("refreshGlobalBtn").addEventListener("click", () => {
      state.relayModeTouched = false;
      syncGlobalLive(true);
    });

    // 24H 接力回放控制
    const playBtn = document.getElementById("playRelayBtn");
    const slider = document.getElementById("relayHourSlider");

    const stopRelay = () => {
      state.relayPlaying = false;
      if (state.relayTimer) {
        clearInterval(state.relayTimer);
        state.relayTimer = null;
      }
      playBtn.textContent = "▶ 播放 24H 全球接力动画";
    };

    playBtn.addEventListener("click", () => {
      if (state.relayPlaying) {
        stopRelay();
        state.relayModeTouched = false;
        renderAll();
      } else {
        state.relayPlaying = true;
        state.relayModeTouched = true;
        playBtn.textContent = "⏸ 暂停并切回实时";
        state.relayTimer = setInterval(() => {
          state.relayHour = (state.relayHour + 0.5) % 24;
          slider.value = state.relayHour;
          updateRelayHud();
          renderAll();
        }, 650);
      }
    });

    slider.addEventListener("input", () => {
      stopRelay();
      state.relayModeTouched = true;
      state.relayHour = Number(slider.value);
      updateRelayHud();
      renderAll();
    });

    // 全球量化因子滑块与同步按钮
    const onGqChange = () => {
      state.quant.wVal = Number(document.getElementById("gqValWeight").value);
      state.quant.wDiv = Number(document.getElementById("gqDivWeight").value);
      state.quant.wMom = Number(document.getElementById("gqMomWeight").value);
      state.quant.maxPeCap = Number(document.getElementById("gqMaxPeCap").value);
      state.quant.budget = Number(document.getElementById("gqBudget").value);
      renderGlobalQuantEngine();
    };
    ["gqValWeight", "gqDivWeight", "gqMomWeight", "gqMaxPeCap", "gqBudget"].forEach((id) => {
      document.getElementById(id).addEventListener("input", onGqChange);
    });

    document.getElementById("syncGlobalQuantToServerBtn").addEventListener("click", async () => {
      const msgEl = document.getElementById("gqSyncMsg");
      const plan = state.lastGlobalQuantPlan;
      if (!plan) return;
      msgEl.hidden = false;
      if (window.DYNAMIC_APP && window.DYNAMIC_APP.isServerOnline()) {
        const db = (await window.DYNAMIC_APP.fetchServerState()) || {};
        const snaps = Array.isArray(db.backtestSnapshots) ? db.backtestSnapshots : [];
        const newSnap = {
          id: `gq_${Date.now()}`,
          type: "global_quant",
          name: `全球跨市场量化方案（加权PE ${plan.weightedPe}x · 息 ${plan.weightedDiv}%）`,
          createdAt: plan.updatedAt,
          summary: plan.picks.map((p) => `${p.name} ${p.weightPct}%`).join(" / "),
          plan
        };
        await window.DYNAMIC_APP.syncState({ backtestSnapshots: [newSnap, ...snaps].slice(0, 20) });
        msgEl.textContent = "✅ 已保存至动态服务端数据库，并同步到「量化回测平台」！可点击右侧按钮前往查看。";
      } else {
        msgEl.textContent = "✅ 已保存至本地浏览器，打开「量化回测平台」即可自动读取本次全球量化方案！";
      }
    });

    updateRelayHud();
    renderAll();
    syncGlobalLive(false);
    startPulseLoop();
    setInterval(() => syncGlobalLive(false), 30000);
  }

  document.addEventListener("DOMContentLoaded", init);
})();
