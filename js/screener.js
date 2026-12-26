// 《李大霄投资战略（第三版）》五维选股打分引擎、象限可视化与余钱组合构建器

(function () {
  const DATA = window.SCREENER_DATA;
  const NS = "http://www.w3.org/2000/svg";
  const STORAGE_CUSTOM = "ldx_v3_custom_stocks";
  const STORAGE_PF = "ldx_v3_portfolio";
  const STORAGE_WEIGHTS = "ldx_v3_weights";

  const DEFAULT_WEIGHTS = { val: 30, div: 25, cap: 20, qua: 15, com: 10, vetoEnabled: true };
  const WEIGHT_PRESETS = {
    standard: { val: 30, div: 25, cap: 20, qua: 15, com: 10, vetoEnabled: true },
    dividend: { val: 25, div: 40, cap: 15, qua: 10, com: 10, vetoEnabled: true },
    bottom: { val: 35, div: 15, cap: 30, qua: 10, com: 10, vetoEnabled: true },
    quality: { val: 20, div: 20, cap: 15, qua: 35, com: 10, vetoEnabled: true }
  };

  function el(tag, attrs = {}, text = null) {
    const node = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    if (text !== null) node.textContent = text;
    return node;
  }

  function loadJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (_) {
      return fallback;
    }
  }

  function saveJson(key, val) {
    try {
      localStorage.setItem(key, JSON.stringify(val));
    } catch (_) {}
    // 同步至动态网站服务端数据库（store.json）
    if (window.DYNAMIC_APP && window.DYNAMIC_APP.isServerOnline()) {
      const payload = {};
      if (key === STORAGE_CUSTOM) payload.customStocks = val;
      else if (key === STORAGE_PF) payload.portfolio = val;
      else if (key === STORAGE_WEIGHTS) payload.weights = val;
      if (Object.keys(payload).length) window.DYNAMIC_APP.syncState(payload);
    }
  }

  // 默认稳健组合（银行+水电+能源+港股高息，示范分散配置）
  const DEFAULT_PORTFOLIO = [
    { id: "s01", weight: 30 },
    { id: "s02", weight: 25 },
    { id: "s03", weight: 25 },
    { id: "s11", weight: 20 }
  ];

  const savedWeights = loadJson(STORAGE_WEIGHTS, DEFAULT_WEIGHTS);

  const state = {
    bondYield: DATA.defaultBondYield,
    weights: {
      val: Number(savedWeights.val ?? DEFAULT_WEIGHTS.val),
      div: Number(savedWeights.div ?? DEFAULT_WEIGHTS.div),
      cap: Number(savedWeights.cap ?? DEFAULT_WEIGHTS.cap),
      qua: Number(savedWeights.qua ?? DEFAULT_WEIGHTS.qua),
      com: Number(savedWeights.com ?? DEFAULT_WEIGHTS.com)
    },
    vetoEnabled: savedWeights.vetoEnabled !== false,
    activePreset: "all",
    filters: {
      maxPe: 160,
      maxPb: 15,
      minDiv: 0,
      market: "all",
      sort: "score",
      excludeBlack5: false,
      smartMoneyOnly: false,
      onlyBlack5: false,
      onlyCustom: false,
      search: ""
    },
    customStocks: loadJson(STORAGE_CUSTOM, []),
    selectedStockId: "s01",
    portfolio: loadJson(STORAGE_PF, DEFAULT_PORTFOLIO),
    pfTotalMoney: 50,
    pfCashRatio: 30
  };

  // 将任意 5 个滑块权重归一化为精确 100 分制
  function getNormalizedWeights() {
    const w = state.weights;
    const sum = w.val + w.div + w.cap + w.qua + w.com;
    if (sum <= 0) return { val: 20, div: 20, cap: 20, qua: 20, com: 20 };
    const exact = {
      val: (w.val / sum) * 100,
      div: (w.div / sum) * 100,
      cap: (w.cap / sum) * 100,
      qua: (w.qua / sum) * 100,
      com: (w.com / sum) * 100
    };
    const rounded = {
      val: Math.round(exact.val),
      div: Math.round(exact.div),
      cap: Math.round(exact.cap),
      qua: Math.round(exact.qua),
      com: Math.round(exact.com)
    };
    const diff = 100 - (rounded.val + rounded.div + rounded.cap + rounded.qua + rounded.com);
    if (diff !== 0) {
      const topKey = Object.keys(exact).sort((a, b) => exact[b] - exact[a])[0];
      rounded[topKey] += diff;
    }
    return rounded;
  }

  function syncWeightsUI() {
    const nw = getNormalizedWeights();
    document.getElementById("wSliderVal").value = state.weights.val;
    document.getElementById("wSliderDiv").value = state.weights.div;
    document.getElementById("wSliderCap").value = state.weights.cap;
    document.getElementById("wSliderQua").value = state.weights.qua;
    document.getElementById("wSliderCom").value = state.weights.com;
    document.getElementById("wVetoToggle").checked = state.vetoEnabled;

    document.getElementById("wSliderValText").textContent = `${nw.val}分 (${nw.val}%)`;
    document.getElementById("wSliderDivText").textContent = `${nw.div}分 (${nw.div}%)`;
    document.getElementById("wSliderCapText").textContent = `${nw.cap}分 (${nw.cap}%)`;
    document.getElementById("wSliderQuaText").textContent = `${nw.qua}分 (${nw.qua}%)`;
    document.getElementById("wSliderComText").textContent = `${nw.com}分 (${nw.com}%)`;

    document.getElementById("wDispVal").textContent = `${nw.val}分`;
    document.getElementById("wDispDiv").textContent = `${nw.div}分`;
    document.getElementById("wDispCap").textContent = `${nw.cap}分`;
    document.getElementById("wDispQua").textContent = `${nw.qua}分`;
    document.getElementById("wDispCom").textContent = `${nw.com}分`;

    const vetoPill = document.getElementById("wDispVeto");
    vetoPill.innerHTML = state.vetoEnabled
      ? `<strong>一票否决</strong> 黑五类红线已开启`
      : `<strong>已关闭</strong> 黑五类一票否决（仅亮灯）`;
  }

  function getAllStocks() {
    return [...state.customStocks, ...DATA.sampleStocks];
  }

  /* =========================================================
     核心算法：李氏五维选股与“黑五类”排雷评分引擎
     ========================================================= */
  function evaluateStock(s, bondYield) {
    const pe = Math.max(0, Number(s.pe) || 0);
    const pb = Math.max(0, Number(s.pb) || 0);
    const div = Math.max(0, Number(s.dividendYield) || 0);
    const divYears = Math.max(0, Number(s.dividendYears) || 0);
    const spread = div - bondYield;

    // 1. 估值安全边际（满分 30）
    let peScore = 0;
    if (pe > 0 && pe <= 8) peScore = 20;
    else if (pe <= 12) peScore = 18;
    else if (pe <= 18) peScore = 14;
    else if (pe <= 25) peScore = 10;
    else if (pe <= 35) peScore = 5;
    else peScore = 0;

    let pbScore = 0;
    if (pb > 0 && pb <= 1.0) pbScore = 10;
    else if (pb <= 1.6) pbScore = 8;
    else if (pb <= 2.8) pbScore = 6;
    else if (pb <= 4.5) pbScore = 3;
    else pbScore = 0;

    const valScore = peScore + pbScore; // 0..30

    // 2. 分红与股债收益差（满分 25）
    let spreadScore = 0;
    if (spread >= 3.0) spreadScore = 14;
    else if (spread >= 1.5) spreadScore = 12;
    else if (spread >= 0.5) spreadScore = 9;
    else if (spread >= 0) spreadScore = 6;
    else if (div >= 1.0) spreadScore = 3;
    else spreadScore = 0;

    const yearScore = divYears >= 10 ? 5 : divYears >= 5 ? 4 : divYears >= 3 ? 2 : 0;
    const cfScore = s.cashflow === "strong" ? 6 : s.cashflow === "normal" ? 3 : 0;
    const divScore = spreadScore + yearScore + cfScore; // 0..25

    // 3. 产业资本与国家队风向标（满分 20）
    const capScore = s.capitalAction === "buyback" ? 12 : s.capitalAction === "stable" ? 7 : 0;
    const smScore = s.smartMoney ? 8 : 2;
    const capitalScore = capScore + smScore; // 0..20

    // 4. 企业质地与社会正向价值（满分 15）
    const entityMap = { soe_pillar: 15, leader: 13, normal: 7, small_shell: 1 };
    const qualityScore = entityMap[s.entityType] ?? 6; // 0..15

    // 5. “黑五类”五重排雷灯检测 & 合规分（满分 10 + 一票否决）
    const isHighValFlag = pe === 0 || pe > 50 || pb > 6.5;
    const flags = [
      { key: "highVal", label: "高估泡沫", hit: isHighValFlag },
      { key: "subNew", label: "次新虚高", hit: Boolean(s.isSubNewHigh) },
      { key: "lossSt", label: "绩差/ST", hit: Boolean(s.isLossOrSt) },
      { key: "theme", label: "题材炒作", hit: Boolean(s.isPureTheme) },
      { key: "reduce", label: "大股东抽血", hit: Boolean(s.isHeavyReduce) || s.capitalAction === "reduce" }
    ];
    const hitFlags = flags.filter((f) => f.hit);
    const hitCount = hitFlags.length;
    const complianceScore = Math.max(0, 10 - hitCount * 4);

    const nw = getNormalizedWeights();

    // 各维度先计算 0..1 归一化得分，再乘以用户自定义归一化权重
    const valRatio = valScore / 30;
    const divRatio = divScore / 25;
    const capRatio = capitalScore / 20;
    const quaRatio = qualityScore / 15;
    const comRatio = complianceScore / 10;

    const wVal = Math.round(valRatio * nw.val * 10) / 10;
    const wDiv = Math.round(divRatio * nw.div * 10) / 10;
    const wCap = Math.round(capRatio * nw.cap * 10) / 10;
    const wQua = Math.round(quaRatio * nw.qua * 10) / 10;
    const wCom = Math.round(comRatio * nw.com * 10) / 10;

    let rawTotal = wVal + wDiv + wCap + wQua + wCom;
    let vetoed = false;

    // 一票否决机制：触及 ≥2 项“黑五类”特征，或亏损ST直接拉响红灯压低评级（受开关控制）
    if (state.vetoEnabled && (hitCount >= 2 || s.isLossOrSt)) {
      vetoed = true;
      rawTotal = Math.min(rawTotal, 38 - Math.min(20, (hitCount - 1) * 7));
    }

    const total = Math.max(5, Math.min(100, Math.round(rawTotal)));

    let grade, label, verdict;
    if (vetoed || total < 45) {
      grade = "D";
      label = "黑五类禁区 · 坚决远离";
      verdict =
        "触发“黑五类”排雷红灯！在新“国九条”严监管与退市常态化背景下，高估值、弱分红或大股东减持标的极易造成永久性本金损失，建议坚决规避。";
    } else if (total >= 85) {
      grade = "S";
      label = "钻石好股 · 核心配置";
      verdict =
        "高度契合《李大霄投资战略（第三版）》“做好人、买好股、得好报”标准：低估安全边际厚、股息率显著跑赢国债且具备产业资本/国家队护航，适合长期余钱稳健持有。";
    } else if (total >= 72) {
      grade = "A";
      label = "优质蓝筹 · 稳健布局";
      verdict =
        "综合质地扎实、现金流与分红表现优异，符合耐心资本审美。建议结合大势四大风向标在市场悲观时分批播种、少交易持有。";
    } else if (total >= 58) {
      grade = "B";
      label = "理性观察 · 严控买价";
      verdict =
        "具备一定企业质地但估值安全边际或股息率尚不突出，谨防在市场情绪升温时高位接盘“抬轿子”，可纳入观察池等待回调。";
    } else {
      grade = "C";
      label = "偏高警示 · 谨慎观望";
      verdict =
        "估值偏高或现金分红吸引力不足，不符合低估蓝筹安全边际原则，建议遵循“估值偏高摘熟苹果”的淡泊纪律。";
    }

    const paybackYears = div > 0.01 ? (100 / div).toFixed(1) : "∞";

    return {
      total,
      grade,
      label,
      verdict,
      vetoed,
      spread,
      paybackYears,
      flags,
      hitCount,
      dims: [
        { name: "估值安全", score: Number(wVal.toFixed(1)), max: nw.val },
        { name: "股息现金", score: Number(wDiv.toFixed(1)), max: nw.div },
        { name: "产业/国家队", score: Number(wCap.toFixed(1)), max: nw.cap },
        { name: "企业质地", score: Number(wQua.toFixed(1)), max: nw.qua },
        { name: "排雷合规", score: Number(wCom.toFixed(1)), max: nw.com }
      ]
    };
  }

  /* =========================================================
     SVG 1：好股黄金象限图（PE × 股息率）
     ========================================================= */
  function renderQuadrantChart(container, items) {
    const W = 520;
    const H = 370;
    const pad = { top: 28, right: 24, bottom: 44, left: 48 };
    const plotW = W - pad.left - pad.right;
    const plotH = H - pad.top - pad.bottom;

    // X 轴使用平方根非线性映射，让 PE 4..25 的核心蓝筹区间舒展清晰，同时容纳 PE 150 的黑五类
    const maxPeAxis = 155;
    const xOf = (pe) => {
      const clamped = Math.max(2, Math.min(maxPeAxis, pe));
      const norm = (Math.sqrt(clamped) - Math.sqrt(2)) / (Math.sqrt(maxPeAxis) - Math.sqrt(2));
      return pad.left + norm * plotW;
    };
    const maxDivAxis = 8.2;
    const yOf = (div) => pad.top + plotH - (Math.max(0, Math.min(maxDivAxis, div)) / maxDivAxis) * plotH;

    const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": "估值PE与股息率好股黄金象限图" });

    // 1) 左上：好股黄金区 (PE <= 20, 股息率 >= 国债收益率)
    const x20 = xOf(20);
    const yBond = yOf(state.bondYield);
    svg.appendChild(
      el("rect", {
        x: pad.left,
        y: pad.top,
        width: x20 - pad.left,
        height: Math.max(0, yBond - pad.top),
        fill: "rgba(184, 41, 47, 0.08)",
        stroke: "rgba(184, 41, 47, 0.22)",
        "stroke-dasharray": "4 3"
      })
    );
    svg.appendChild(
      el(
        "text",
        { x: pad.left + 8, y: pad.top + 16, fill: "#b8292f", "font-size": "11", "font-weight": "700" },
        "★ 好股价值黄金区（低PE + 跑赢国债）"
      )
    );

    // 2) 右下：黑五类高危区 (PE >= 50, 股息率 <= 1.2%)
    const x50 = xOf(50);
    const yLowDiv = yOf(1.5);
    svg.appendChild(
      el("rect", {
        x: x50,
        y: yLowDiv,
        width: W - pad.right - x50,
        height: pad.top + plotH - yLowDiv,
        fill: "rgba(30, 107, 82, 0.1)",
        stroke: "rgba(30, 107, 82, 0.25)",
        "stroke-dasharray": "4 3"
      })
    );
    svg.appendChild(
      el(
        "text",
        { x: W - pad.right - 6, y: pad.top + plotH - 8, "text-anchor": "end", fill: "#1e6b52", "font-size": "10.5", "font-weight": "700" },
        "⚠ 黑五类高危区（高PE + 弱分红）"
      )
    );

    // 网格与坐标刻度
    [0, 2, 4, 6, 8].forEach((d) => {
      const y = yOf(d);
      svg.appendChild(el("line", { x1: pad.left, y1: y, x2: W - pad.right, y2: y, stroke: "#e5dfd3" }));
      svg.appendChild(
        el("text", { x: pad.left - 8, y: y + 4, "text-anchor": "end", fill: "#7a808a", "font-size": "10.5", "font-family": "JetBrains Mono, monospace" }, `${d}%`)
      );
    });

    [5, 10, 20, 40, 80, 140].forEach((p) => {
      const x = xOf(p);
      svg.appendChild(el("line", { x1: x, y1: pad.top, x2: x, y2: pad.top + plotH, stroke: "#ece6da" }));
      svg.appendChild(
        el("text", { x, y: H - 20, "text-anchor": "middle", fill: "#7a808a", "font-size": "10.5", "font-family": "JetBrains Mono, monospace" }, `${p}x`)
      );
    });

    // 十年期国债收益率水平基准线
    svg.appendChild(
      el("line", {
        x1: pad.left,
        y1: yBond,
        x2: W - pad.right,
        y2: yBond,
        stroke: "#a97c24",
        "stroke-width": "1.6",
        "stroke-dasharray": "5 4"
      })
    );
    svg.appendChild(
      el(
        "text",
        { x: W - pad.right - 4, y: yBond - 5, "text-anchor": "end", fill: "#a97c24", "font-size": "10.5", "font-weight": "700" },
        `十年期国债锚 ${state.bondYield.toFixed(1)}%`
      )
    );

    // 轴名称
    svg.appendChild(el("text", { x: pad.left + plotW / 2, y: H - 4, "text-anchor": "middle", fill: "#555a63", "font-size": "11" }, "市盈率 PE（非线性展开，越靠左越低估） →"));
    svg.appendChild(
      el(
        "text",
        { x: 14, y: pad.top + plotH / 2, "text-anchor": "middle", fill: "#555a63", "font-size": "11", transform: `rotate(-90 14 ${pad.top + plotH / 2})` },
        "股息率 (%)"
      )
    );

    // 绘制散点
    items.forEach(({ stock, evalRes }) => {
      const cx = xOf(stock.pe);
      const cy = yOf(stock.dividendYield);
      const isSelected = stock.id === state.selectedStockId;
      const color =
        evalRes.grade === "S" || evalRes.grade === "A"
          ? "#b8292f"
          : evalRes.grade === "B"
          ? "#a97c24"
          : "#1e6b52";
      const radius = isSelected ? 8.5 : 6.2;

      const g = el("g", { style: "cursor:pointer;" });
      const titleNode = el("title", {}, `${stock.name}｜PE ${stock.pe}x｜股息率 ${stock.dividendYield}%｜李氏评分 ${evalRes.total}分 (${evalRes.grade}级)`);
      g.appendChild(titleNode);

      if (isSelected) {
        g.appendChild(el("circle", { cx, cy, r: "14", fill: color, opacity: "0.2" }));
      }
      g.appendChild(
        el("circle", {
          cx,
          cy,
          r: String(radius),
          fill: color,
          stroke: isSelected ? "#17191c" : "#fffdf9",
          "stroke-width": isSelected ? "2.4" : "1.6",
          opacity: "0.92"
        })
      );

      // 仅对选中点或代表性极端点显示简短标注，避免重叠
      if (isSelected) {
        const shortName = stock.name.replace(/（.*?）/g, "").slice(0, 7);
        const anchor = cx > W - 120 ? "end" : "start";
        const dx = anchor === "end" ? -12 : 12;
        g.appendChild(
          el(
            "text",
            {
              x: cx + dx,
              y: cy + 4,
              "text-anchor": anchor,
              fill: "#17191c",
              "font-size": "11.5",
              "font-weight": "700"
            },
            shortName
          )
        );
      }

      g.addEventListener("click", () => {
        state.selectedStockId = stock.id;
        loadStockIntoEvaluator(stock);
        renderScreener();
      });

      svg.appendChild(g);
    });

    container.innerHTML = "";
    container.appendChild(svg);
  }

  /* =========================================================
     SVG 2：个股评测圆环 & 五维能力雷达图
     ========================================================= */
  function renderEvalRing(container, score, grade) {
    const r = 56;
    const c = 2 * Math.PI * r;
    const offset = c * (1 - score / 100);
    const col = grade === "S" || grade === "A" ? "#b8292f" : grade === "B" ? "#a97c24" : "#1e6b52";

    const svg = el("svg", { viewBox: "0 0 144 144", role: "img", "aria-label": `综合得分 ${score}` });
    svg.appendChild(el("circle", { cx: 72, cy: 72, r, fill: "none", stroke: "#e5dfd3", "stroke-width": "11" }));
    svg.appendChild(
      el("circle", {
        cx: 72,
        cy: 72,
        r,
        fill: "none",
        stroke: col,
        "stroke-width": "11",
        "stroke-linecap": "round",
        "stroke-dasharray": c.toFixed(1),
        "stroke-dashoffset": offset.toFixed(1),
        transform: "rotate(-90 72 72)"
      })
    );
    svg.appendChild(el("text", { x: 72, y: 74, "text-anchor": "middle", fill: col, "font-size": "32", "font-weight": "700", "font-family": "JetBrains Mono, monospace" }, String(score)));
    svg.appendChild(el("text", { x: 72, y: 95, "text-anchor": "middle", fill: "#555a63", "font-size": "12", "font-weight": "700" }, `${grade} 级评级`));

    container.innerHTML = "";
    container.appendChild(svg);
  }

  function renderEvalRadar(container, dims, grade) {
    const W = 205;
    const H = 190;
    const cx = 102;
    const cy = 98;
    const maxR = 62;
    const n = dims.length;

    const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": "五维能力雷达图" });

    // 同心五边形
    [0.33, 0.66, 1].forEach((ratio) => {
      const pts = [];
      for (let i = 0; i < n; i++) {
        const a = -Math.PI / 2 + (i * 2 * Math.PI) / n;
        pts.push(`${(cx + maxR * ratio * Math.cos(a)).toFixed(1)},${(cy + maxR * ratio * Math.sin(a)).toFixed(1)}`);
      }
      svg.appendChild(el("polygon", { points: pts.join(" "), fill: "none", stroke: "#e2dacb" }));
    });

    const polyPts = [];
    dims.forEach((d, i) => {
      const a = -Math.PI / 2 + (i * 2 * Math.PI) / n;
      const ax = cx + maxR * Math.cos(a);
      const ay = cy + maxR * Math.sin(a);
      svg.appendChild(el("line", { x1: cx, y1: cy, x2: ax.toFixed(1), y2: ay.toFixed(1), stroke: "#e2dacb" }));

      const lx = cx + (maxR + 17) * Math.cos(a);
      const ly = cy + (maxR + 14) * Math.sin(a) + 3;
      svg.appendChild(el("text", { x: lx.toFixed(1), y: ly.toFixed(1), "text-anchor": "middle", fill: "#4e545e", "font-size": "10", "font-weight": "600" }, d.name));

      const ratio = d.max > 0 ? d.score / d.max : 0;
      const norm = Math.max(0.12, ratio);
      polyPts.push([cx + maxR * norm * Math.cos(a), cy + maxR * norm * Math.sin(a)]);
    });

    const col = grade === "S" || grade === "A" ? "#b8292f" : grade === "B" ? "#a97c24" : "#1e6b52";
    const fill = grade === "S" || grade === "A" ? "rgba(184,41,47,0.22)" : grade === "B" ? "rgba(169,124,36,0.22)" : "rgba(30,107,82,0.22)";

    svg.appendChild(el("polygon", { points: polyPts.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(" "), fill, stroke: col, "stroke-width": "2" }));
    polyPts.forEach((p) => svg.appendChild(el("circle", { cx: p[0].toFixed(1), cy: p[1].toFixed(1), r: "3.2", fill: col })));

    container.innerHTML = "";
    container.appendChild(svg);
  }

  /* =========================================================
     模块 01 渲染：策略预设 + 筛选器 + 表格
     ========================================================= */
  function renderStrategyPresets() {
    const bar = document.getElementById("strategyPresets");
    const descBar = document.getElementById("strategyDescBar");

    bar.innerHTML = DATA.strategyPresets
      .map(
        (p) => `
        <button class="strategy-btn ${state.activePreset === p.id ? "active" : ""}" data-preset="${p.id}">
          <span>${p.tag}</span>
          <strong>${p.name}</strong>
        </button>
      `
      )
      .join("");

    const active = DATA.strategyPresets.find((p) => p.id === state.activePreset);
    descBar.innerHTML = active
      ? `<strong>当前策略逻辑（${active.name}）：</strong>${active.desc}`
      : "<strong>自定义筛选模式：</strong>已按你手动设定的 PE、PB、股息率与排雷条件实时筛选。";

    bar.querySelectorAll(".strategy-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const preset = DATA.strategyPresets.find((p) => p.id === btn.dataset.preset);
        state.activePreset = preset.id;
        state.filters = {
          ...state.filters,
          maxPe: preset.filters.maxPe,
          maxPb: preset.filters.maxPb,
          minDiv: preset.filters.minDiv,
          market: preset.filters.market,
          excludeBlack5: preset.filters.excludeBlack5,
          smartMoneyOnly: preset.filters.smartMoneyOnly,
          onlyBlack5: Boolean(preset.filters.onlyBlack5)
        };
        syncFilterInputs();
        renderStrategyPresets();
        renderScreener();
      });
    });
  }

  function syncFilterInputs() {
    document.getElementById("filterMaxPe").value = state.filters.maxPe;
    document.getElementById("filterMaxPb").value = state.filters.maxPb;
    document.getElementById("filterMinDiv").value = state.filters.minDiv;
    document.getElementById("filterMarket").value = state.filters.market;
    document.getElementById("filterSort").value = state.filters.sort;
    document.getElementById("filterExcludeBlack5").checked = state.filters.excludeBlack5;
    document.getElementById("filterSmartMoney").checked = state.filters.smartMoneyOnly;
    document.getElementById("filterOnlyCustom").checked = state.filters.onlyCustom;

    document.getElementById("filterMaxPeVal").textContent = `≤ ${state.filters.maxPe}x`;
    document.getElementById("filterMaxPbVal").textContent = `≤ ${Number(state.filters.maxPb).toFixed(1)}x`;
    document.getElementById("filterMinDivVal").textContent = `≥ ${Number(state.filters.minDiv).toFixed(1)}%`;
  }

  function renderScreener() {
    const f = state.filters;
    const q = f.search.trim().toLowerCase();

    const customCount = state.customStocks.length;
    const onlyCustomWrap = document.getElementById("onlyCustomWrap");
    const clearCustomBtn = document.getElementById("clearCustomStocksBtn");
    if (customCount > 0) {
      onlyCustomWrap.style.display = "inline-flex";
      document.getElementById("onlyCustomLabel").textContent = `📂 仅看本地导入/自录 (${customCount})`;
      clearCustomBtn.style.display = "inline-block";
    } else {
      onlyCustomWrap.style.display = "none";
      clearCustomBtn.style.display = "none";
      state.filters.onlyCustom = false;
    }

    const customIdSet = new Set(state.customStocks.map((c) => c.id));

    const evaluated = getAllStocks().map((stock) => ({
      stock,
      evalRes: evaluateStock(stock, state.bondYield)
    }));

    const filtered = evaluated.filter(({ stock, evalRes }) => {
      if (f.onlyCustom && !customIdSet.has(stock.id)) return false;
      if (f.onlyBlack5) return evalRes.vetoed || evalRes.hitCount >= 2;
      if (stock.pe > f.maxPe) return false;
      if (stock.pb > f.maxPb) return false;
      if (stock.dividendYield < f.minDiv) return false;
      if (f.market !== "all" && stock.market !== f.market) return false;
      if (f.excludeBlack5 && (evalRes.vetoed || evalRes.hitCount >= 2)) return false;
      if (f.smartMoneyOnly && !stock.smartMoney && stock.capitalAction !== "buyback") return false;
      if (q) {
        const hay = `${stock.name} ${stock.code} ${stock.sector} ${stock.note || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    filtered.sort((a, b) => {
      if (f.sort === "div") return b.stock.dividendYield - a.stock.dividendYield;
      if (f.sort === "pe") return a.stock.pe - b.stock.pe;
      if (f.sort === "spread") return b.evalRes.spread - a.evalRes.spread;
      return b.evalRes.total - a.evalRes.total;
    });

    document.getElementById("matchCount").textContent = `共匹配 ${filtered.length} / ${evaluated.length} 只标的`;
    renderQuadrantChart(document.getElementById("quadrantChartContainer"), filtered);

    const tbody = document.getElementById("stockTableBody");
    if (!filtered.length) {
      tbody.innerHTML = `<tr><td colspan="6" style="text-align:center;padding:28px;color:var(--ink-muted);">当前筛选条件较严格，暂无匹配标的。可适当放宽 PE/股息率或切换策略预设。</td></tr>`;
      return;
    }

    const pfIds = new Set(state.portfolio.map((p) => p.id));

    tbody.innerHTML = filtered
      .map(({ stock, evalRes }) => {
        const inPf = pfIds.has(stock.id);
        const flagHtml =
          evalRes.hitCount === 0
            ? `<span class="flag-pill safe">零雷安全</span>`
            : evalRes.hitCount === 1 && !evalRes.vetoed
            ? `<span class="flag-pill warn">1项警示</span>`
            : `<span class="flag-pill danger">触雷 ${evalRes.hitCount} 项</span>`;

        return `
          <tr data-stock-id="${stock.id}" class="${stock.id === state.selectedStockId ? "row-selected" : ""}">
            <td class="stock-name-cell">
              <strong><span class="mkt-tag ${stock.market === "HK" ? "hk" : ""}">${stock.market === "HK" ? "港股" : "A股"}</span>${stock.name}</strong>
              <span>${stock.code} · ${stock.sector}</span>
            </td>
            <td class="mono-cell">
              ${Number(stock.pe).toFixed(1)}x
              <span class="sub-mono">PB ${Number(stock.pb).toFixed(2)}x</span>
            </td>
            <td class="mono-cell">
              <strong style="color:${stock.dividendYield >= state.bondYield ? "var(--accent-red)" : "var(--ink-secondary)"}">${Number(stock.dividendYield).toFixed(2)}%</strong>
              <span class="sub-mono">股债差 ${evalRes.spread >= 0 ? "+" : ""}${evalRes.spread.toFixed(2)}%</span>
            </td>
            <td>${flagHtml}</td>
            <td><span class="grade-badge grade-${evalRes.grade}">${evalRes.grade} · ${evalRes.total}</span></td>
            <td>
              <div class="row-actions">
                <button class="btn-mini btn-inspect" data-id="${stock.id}">体检</button>
                <button class="btn-mini btn-pf ${inPf ? "in-pf" : ""}" data-id="${stock.id}">${inPf ? "已入组" : "+ 组合"}</button>
                ${customIdSet.has(stock.id) ? `<button class="btn-mini btn-del-custom" data-id="${stock.id}" title="删除此自定义标的">✕</button>` : ""}
              </div>
            </td>
          </tr>
        `;
      })
      .join("");

    tbody.querySelectorAll("tr[data-stock-id]").forEach((tr) => {
      tr.addEventListener("click", (e) => {
        if (e.target.closest(".btn-pf") || e.target.closest(".btn-del-custom")) return;
        const id = tr.dataset.stockId;
        const found = getAllStocks().find((s) => s.id === id);
        if (found) {
          state.selectedStockId = id;
          loadStockIntoEvaluator(found);
          renderScreener();
          if (e.target.closest(".btn-inspect")) {
            document.getElementById("evaluator-section").scrollIntoView({ behavior: "smooth" });
          }
        }
      });
    });

    tbody.querySelectorAll(".btn-pf").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        togglePortfolioStock(btn.dataset.id);
      });
    });

    tbody.querySelectorAll(".btn-del-custom").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const delId = btn.dataset.id;
        state.customStocks = state.customStocks.filter((c) => c.id !== delId);
        state.portfolio = state.portfolio.filter((p) => p.id !== delId);
        saveJson(STORAGE_CUSTOM, state.customStocks);
        saveJson(STORAGE_PF, state.portfolio);
        renderScreener();
        renderPortfolio();
      });
    });
  }

  /* =========================================================
     模块 02：自定义个股五维体检 & 实时打分报告
     ========================================================= */
  function readEvaluatorForm() {
    return {
      name: document.getElementById("evName").value.trim() || "未命名个股",
      code: document.getElementById("evCode").value.trim() || "CUSTOM",
      market: document.getElementById("evMarket").value,
      sector: document.getElementById("evSector").value.trim() || "综合行业",
      pe: Number(document.getElementById("evPe").value) || 0,
      pb: Number(document.getElementById("evPb").value) || 0,
      dividendYield: Number(document.getElementById("evDiv").value) || 0,
      dividendYears: Number(document.getElementById("evDivYears").value) || 0,
      cashflow: document.getElementById("evCashflow").value,
      capitalAction: document.getElementById("evCapital").value,
      entityType: document.getElementById("evEntity").value,
      smartMoney: document.getElementById("evSmartMoney").checked,
      isSubNewHigh: document.getElementById("evSubNew").checked,
      isLossOrSt: document.getElementById("evLossSt").checked,
      isPureTheme: document.getElementById("evPureTheme").checked,
      isHeavyReduce: document.getElementById("evHeavyReduce").checked,
      spareMoney: document.getElementById("evSpareMoney").checked,
      zeroLeverage: document.getElementById("evZeroLeverage").checked
    };
  }

  function loadStockIntoEvaluator(s) {
    document.getElementById("evName").value = s.name;
    document.getElementById("evCode").value = s.code;
    document.getElementById("evMarket").value = s.market || "A";
    document.getElementById("evSector").value = s.sector || "核心资产";
    document.getElementById("evPe").value = s.pe;
    document.getElementById("evPb").value = s.pb;
    document.getElementById("evDiv").value = s.dividendYield;
    document.getElementById("evDivYears").value = s.dividendYears;
    document.getElementById("evCashflow").value = s.cashflow || "strong";
    document.getElementById("evCapital").value = s.capitalAction || "stable";
    document.getElementById("evEntity").value = s.entityType || "leader";
    document.getElementById("evSmartMoney").checked = Boolean(s.smartMoney);
    document.getElementById("evSubNew").checked = Boolean(s.isSubNewHigh);
    document.getElementById("evLossSt").checked = Boolean(s.isLossOrSt);
    document.getElementById("evPureTheme").checked = Boolean(s.isPureTheme);
    document.getElementById("evHeavyReduce").checked = Boolean(s.isHeavyReduce);
    if (typeof s.spareMoney === "boolean") document.getElementById("evSpareMoney").checked = s.spareMoney;
    if (typeof s.zeroLeverage === "boolean") document.getElementById("evZeroLeverage").checked = s.zeroLeverage;
    renderEvaluatorReport();
  }

  function renderEvaluatorReport() {
    const s = readEvaluatorForm();
    const res = evaluateStock(s, state.bondYield);
    const card = document.getElementById("evalReportCard");

    const maxBar = Math.max(8, s.dividendYield, state.bondYield);
    const divPct = Math.min(100, (s.dividendYield / maxBar) * 100);
    const bondPct = Math.min(100, (state.bondYield / maxBar) * 100);

    const leverageWarn = !s.zeroLeverage
      ? `<div class="leverage-alert">⛔ 纪律红线阻断：你取消了“零杠杆”！李大霄反复强调：“杠杆是A股一切悲剧的根源”。再优质的股票加杠杆，也会在极端熊市回撤中爆仓出局。</div>`
      : !s.spareMoney
      ? `<div class="leverage-alert" style="background:#a97c24;">⚠ 资金期限提醒：非长期余钱难以承受市场正常折腾，极易被迫在底部割肉。请先确保“不差钱”。</div>`
      : "";

    card.innerHTML = `
      <div class="card-header-inline" style="margin-bottom:0;">
        <h3>${s.name} · 体检报告</h3>
        <span class="grade-badge grade-${res.grade}">${res.grade} 级 · ${res.total} 分</span>
      </div>

      ${leverageWarn}

      <div class="eval-top-visual">
        <div id="evalRingBox"></div>
        <div class="eval-verdict-banner ${res.vetoed ? "veto" : ""}">
          <span class="flag-pill ${res.vetoed ? "danger" : res.total >= 72 ? "safe" : "warn"}">${res.label}</span>
          <h3>${res.vetoed ? "触雷预警：建议一票否决" : res.total >= 85 ? "符合第三版核心好股模型" : res.total >= 72 ? "具备稳健配置价值" : "安全边际尚待检验"}</h3>
          <p>${res.verdict}</p>
        </div>
      </div>

      <div class="spread-box">
        <div class="spread-head">
          <span><strong>股债性价比对比</strong>（股息率 vs 十年期国债）</span>
          <strong class="mono-val" style="color:${res.spread >= 0 ? "var(--accent-red)" : "var(--accent-green)"}">
            股债差 ${res.spread >= 0 ? "+" : ""}${res.spread.toFixed(2)}% ｜ 静态分红回本 ${res.paybackYears} 年
          </strong>
        </div>
        <div class="spread-bars">
          <div class="sbar-row">
            <span>个股股息率</span>
            <div class="sbar-track"><div class="sbar-fill div" style="width:${divPct.toFixed(1)}%"></div></div>
            <strong class="mono-cell">${s.dividendYield.toFixed(2)}%</strong>
          </div>
          <div class="sbar-row">
            <span>十年期国债</span>
            <div class="sbar-track"><div class="sbar-fill bond" style="width:${bondPct.toFixed(1)}%"></div></div>
            <strong class="mono-cell">${state.bondYield.toFixed(2)}%</strong>
          </div>
        </div>
      </div>

      <div>
        <div style="font-size:12px;font-weight:700;color:var(--ink-secondary);margin-bottom:6px;">
          “黑五类”五重排雷灯阵（${res.hitCount === 0 ? "全绿通过 · 零触雷" : `已触发 ${res.hitCount} 盏警示灯`}）
        </div>
        <div class="lamps-grid">
          ${res.flags
            .map(
              (f) => `
            <div class="lamp-item ${f.hit ? "hit" : ""}">
              <span class="lamp-dot"></span>
              ${f.label}<br /><small>${f.hit ? "触雷" : "正常"}</small>
            </div>
          `
            )
            .join("")}
        </div>
      </div>

      <div class="eval-radar-wrap">
        <div id="evalRadarBox"></div>
        <div class="dim-breakdown">
          ${res.dims
            .map(
              (d) => `
            <div class="dim-row">
              <span>${d.name}</span>
              <strong class="mono-cell">${d.score} / ${d.max}</strong>
            </div>
          `
            )
            .join("")}
        </div>
      </div>
    `;

    renderEvalRing(document.getElementById("evalRingBox"), res.total, res.grade);
    renderEvalRadar(document.getElementById("evalRadarBox"), res.dims, res.grade);
  }

  function saveCurrentEvalToPool(alsoAddPortfolio) {
    const s = readEvaluatorForm();
    const id = `custom_${Date.now()}`;
    const newStock = {
      id,
      code: s.code,
      name: `${s.name}（自录）`,
      market: s.market,
      sector: s.sector,
      pe: s.pe,
      pb: s.pb,
      dividendYield: s.dividendYield,
      dividendYears: s.dividendYears,
      cashflow: s.cashflow,
      capitalAction: s.capitalAction,
      entityType: s.entityType,
      smartMoney: s.smartMoney,
      isSubNewHigh: s.isSubNewHigh,
      isLossOrSt: s.isLossOrSt,
      isPureTheme: s.isPureTheme,
      isHeavyReduce: s.isHeavyReduce,
      note: "用户自行录入并完成李氏五维体检的自定义标的。"
    };

    state.customStocks.unshift(newStock);
    saveJson(STORAGE_CUSTOM, state.customStocks);
    state.selectedStockId = id;

    // 切回全景避免被严苛过滤隐藏
    state.activePreset = "all";
    state.filters = { ...state.filters, maxPe: 160, maxPb: 15, minDiv: 0, market: "all", excludeBlack5: false, smartMoneyOnly: false, onlyBlack5: false };
    syncFilterInputs();
    renderStrategyPresets();
    renderScreener();

    if (alsoAddPortfolio) {
      togglePortfolioStock(id, true);
      document.getElementById("portfolio-section").scrollIntoView({ behavior: "smooth" });
    } else {
      document.getElementById("screener-section").scrollIntoView({ behavior: "smooth" });
    }
  }

  /* =========================================================
     模块 03：余钱组合构建与分红测算
     ========================================================= */
  function togglePortfolioStock(id, forceAdd = false) {
    const idx = state.portfolio.findIndex((p) => p.id === id);
    if (idx >= 0 && !forceAdd) {
      state.portfolio.splice(idx, 1);
    } else if (idx === -1) {
      state.portfolio.push({ id, weight: 20 });
    }
    saveJson(STORAGE_PF, state.portfolio);
    renderScreener();
    renderPortfolio();
  }

  function renderPortfolio() {
    const allMap = new Map(getAllStocks().map((s) => [s.id, s]));
    state.portfolio = state.portfolio.filter((p) => allMap.has(p.id));

    const totalMoney = state.pfTotalMoney;
    const cashRatio = state.pfCashRatio;
    const cashMoney = (totalMoney * cashRatio) / 100;
    const equityMoney = totalMoney - cashMoney;

    document.getElementById("pfTotalMoneyVal").textContent = `${totalMoney} 万元`;
    document.getElementById("pfCashRatioVal").textContent = `${cashRatio}%`;
    document.getElementById("pfCountLabel").textContent = `${state.portfolio.length} 只`;

    document.getElementById("portfolioSplitBar").innerHTML = `
      <div class="split-track">
        <div class="split-cash" style="width:${cashRatio}%"></div>
        <div class="split-equity" style="width:${100 - cashRatio}%"></div>
      </div>
      <div class="split-labels">
        <span>安全垫（国债/存款）：<strong>${cashMoney.toFixed(1)} 万</strong> (${cashRatio}%)</span>
        <span>长期余钱股票仓：<strong>${equityMoney.toFixed(1)} 万</strong> (${100 - cashRatio}%)</span>
      </div>
    `;

    const listEl = document.getElementById("portfolioHoldings");
    const summaryEl = document.getElementById("portfolioSummaryCard");

    if (!state.portfolio.length) {
      listEl.innerHTML = `<div class="pf-empty">当前组合为空，请在上方筛选器点击「+ 组合」或从体检仪加入好股票。</div>`;
      summaryEl.innerHTML = `<div class="pf-health-box">添加至少 1 只股票后，此处将实时测算组合加权 PE、年化分红现金流、行业分散度与黑五类净度。</div>`;
      return;
    }

    const totalWeight = state.portfolio.reduce((s, p) => s + Math.max(1, Number(p.weight) || 1), 0);

    let weightedPe = 0;
    let weightedDiv = 0;
    let weightedScore = 0;
    let black5Weight = 0;
    const sectorWeights = {};

    listEl.innerHTML = state.portfolio
      .map((item) => {
        const stock = allMap.get(item.id);
        const ev = evaluateStock(stock, state.bondYield);
        const share = Math.max(1, Number(item.weight) || 1) / totalWeight;
        const allocWan = equityMoney * share;

        weightedPe += stock.pe * share;
        weightedDiv += stock.dividendYield * share;
        weightedScore += ev.total * share;
        if (ev.vetoed || ev.hitCount >= 2) black5Weight += share * 100;
        sectorWeights[stock.sector] = (sectorWeights[stock.sector] || 0) + share * 100;

        return `
          <div class="pf-row ${ev.vetoed ? "pf-danger" : ""}">
            <div>
              <strong>${stock.name}</strong>
              <div style="font-size:11px;color:var(--ink-muted);">${stock.sector} · PE ${stock.pe}x · 股息 ${stock.dividendYield}% · <span style="color:${ev.vetoed ? "var(--accent-green)" : "var(--accent-red)"}">${ev.grade}级</span></div>
            </div>
            <div class="pf-weight-ctrl">
              <span>权重</span>
              <input type="number" min="1" max="100" step="5" value="${item.weight}" data-pf-weight="${item.id}" aria-label="${stock.name}权重" />
              <span class="mono-cell" style="font-size:11.5px;color:var(--ink-muted);">${(share * 100).toFixed(0)}%</span>
            </div>
            <div class="mono-cell" style="text-align:right;">
              <strong>${allocWan.toFixed(1)} 万</strong>
              <span class="sub-mono">分红 ${(allocWan * stock.dividendYield / 100).toFixed(2)}万/年</span>
            </div>
            <button class="btn-mini" data-pf-remove="${item.id}" title="移出组合">✕</button>
          </div>
        `;
      })
      .join("");

    listEl.querySelectorAll("input[data-pf-weight]").forEach((inp) => {
      inp.addEventListener("change", () => {
        const target = state.portfolio.find((p) => p.id === inp.dataset.pfWeight);
        if (target) {
          target.weight = Math.max(1, Number(inp.value) || 1);
          saveJson(STORAGE_PF, state.portfolio);
          renderPortfolio();
        }
      });
    });

    listEl.querySelectorAll("button[data-pf-remove]").forEach((btn) => {
      btn.addEventListener("click", () => togglePortfolioStock(btn.dataset.pfRemove));
    });

    const annualEquityDiv = (equityMoney * weightedDiv) / 100;
    const annualCashInterest = (cashMoney * state.bondYield) / 100;
    const totalAnnualIncome = annualEquityDiv + annualCashInterest;
    const overallYield = totalMoney > 0 ? (totalAnnualIncome / totalMoney) * 100 : 0;

    const sectorEntries = Object.entries(sectorWeights).sort((a, b) => b[1] - a[1]);
    const hasRisk = black5Weight > 0 || cashRatio < 15 || state.portfolio.length < 3;

    let healthMsg = "";
    if (black5Weight > 0) {
      healthMsg = `⛔ <strong>组合含“黑五类”触雷资产（占比 ${black5Weight.toFixed(0)}%）！</strong>建议立即清理标绿警示标的，确保组合 100% 锚定低估核心好股。`;
    } else if (cashRatio < 15) {
      healthMsg = `⚠ <strong>底层安全垫偏薄（${cashRatio}%）：</strong>建议保留 20%—30% 国债/存款作为生活压舱石，做到真正“不差钱”以稳渡熊市波动。`;
    } else if (state.portfolio.length < 3) {
      healthMsg = `⚠ <strong>持股集中度较高（仅 ${state.portfolio.length} 只）：</strong>建议分散配置 3—6 只不同低相关行业的好股票，降低单一行业波动冲击。`;
    } else {
      healthMsg = `✅ <strong>组合健康度优秀：</strong>零“黑五类”污染、底层安全垫充足、加权股息率 ${weightedDiv.toFixed(2)}% 显著跑赢国债基准（+${(weightedDiv - state.bondYield).toFixed(2)}%），可作为长期余钱收息与复利蓝本。`;
    }

    summaryEl.innerHTML = `
      <div class="card-header-inline" style="margin-bottom:0;">
        <h3>组合现金流与价值健康看板</h3>
        <span class="micro-badge ${black5Weight > 0 ? "" : "badge-gold"}">黑五类占比 ${black5Weight.toFixed(0)}%</span>
      </div>

      <div class="pf-kpi-grid">
        <div class="kpi-tile">
          <span>股票仓加权股息率</span>
          <strong class="accent-red">${weightedDiv.toFixed(2)}%</strong>
          <small>较国债 +${(weightedDiv - state.bondYield).toFixed(2)}%</small>
        </div>
        <div class="kpi-tile">
          <span>股票仓加权市盈率</span>
          <strong>${weightedPe.toFixed(1)}x</strong>
          <small>平均李氏评分 ${weightedScore.toFixed(0)} 分</small>
        </div>
        <div class="kpi-tile">
          <span>预计年化股票分红</span>
          <strong class="accent-red">${annualEquityDiv.toFixed(2)} 万/年</strong>
          <small>约合每月 ${(annualEquityDiv * 10000 / 12).toFixed(0)} 元</small>
        </div>
        <div class="kpi-tile">
          <span>含安全垫总年化收息</span>
          <strong class="accent-gold">${totalAnnualIncome.toFixed(2)} 万/年</strong>
          <small>综合现金回报率 ${overallYield.toFixed(2)}%</small>
        </div>
      </div>

      <div>
        <div style="font-size:12.5px;font-weight:700;margin-bottom:8px;">股票仓行业分散分布</div>
        <div class="sector-bars">
          ${sectorEntries
            .map(
              ([sec, pct]) => `
            <div class="sector-bar-row">
              <span>${sec}</span>
              <div class="sbar-track"><div class="sbar-fill div" style="width:${pct.toFixed(1)}%"></div></div>
              <strong class="mono-cell" style="text-align:right;">${pct.toFixed(0)}%</strong>
            </div>
          `
            )
            .join("")}
        </div>
      </div>

      <div class="pf-health-box ${hasRisk ? "warn" : ""}">${healthMsg}</div>
    `;
  }

  function exportPortfolioCsv() {
    if (!state.portfolio.length) return;
    const allMap = new Map(getAllStocks().map((s) => [s.id, s]));
    const totalWeight = state.portfolio.reduce((s, p) => s + Math.max(1, Number(p.weight) || 1), 0);
    const equityMoney = state.pfTotalMoney * (1 - state.pfCashRatio / 100);

    const rows = [["代码", "名称", "市场", "行业", "PE", "PB", "股息率(%)", "股债差(%)", "李氏评分", "评级", "黑五类触雷数", "权重(%)", "配置金额(万)", "预计年分红(万)"]];
    state.portfolio.forEach((p) => {
      const s = allMap.get(p.id);
      if (!s) return;
      const ev = evaluateStock(s, state.bondYield);
      const share = Math.max(1, Number(p.weight) || 1) / totalWeight;
      const alloc = equityMoney * share;
      rows.push([
        s.code,
        s.name,
        s.market,
        s.sector,
        s.pe,
        s.pb,
        s.dividendYield,
        ev.spread.toFixed(2),
        ev.total,
        ev.grade,
        ev.hitCount,
        (share * 100).toFixed(1),
        alloc.toFixed(2),
        ((alloc * s.dividendYield) / 100).toFixed(3)
      ]);
    });

    const csv = "\uFEFF" + rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "李氏价值选股余钱组合.csv";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  /* =========================================================
     本地 CSV / Excel 文本批量导入引擎（支持 UTF-8 & 中文 GBK）
     ========================================================= */
  const SAMPLE_CSV_TEXT = [
    "代码,名称,市场,行业,PE,PB,股息率(%),分红年数,现金流,股东动向,企业类型,国家队,次新虚高,亏损ST,题材炒作,大股东减持",
    "601398,示例国有大行,A,银行金融,5.7,0.62,5.3,15,稳健,增持,央国企,是,否,否,否,否",
    "600900,示例水电巨头,A,公用事业,17.8,2.85,3.7,15,稳健,稳定,央国企,是,否,否,否,否",
    "00941,示例港股通信H,HK,通信运营,10.1,1.04,6.4,15,稳健,回购,央国企,是,否,否,否,否",
    "300XXX,示例高估题材小盘,A,概念题材,115.0,8.9,0.0,0,失血,减持,小盘股,否,否,是,是,是"
  ].join("\n");

  function downloadCsvTemplate() {
    const csv = "\uFEFF" + SAMPLE_CSV_TEXT + "\n";
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "李氏选股批量导入模板.csv";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  // 自动识别分隔符（逗号、中文逗号、分号、Excel Tab 制表符）并支持引号转义
  function parseDelimitedText(text) {
    const clean = text.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n").trim();
    if (!clean) return [];
    const firstLine = clean.split("\n")[0];
    let sep = ",";
    if (firstLine.includes("\t")) sep = "\t";
    else if ((firstLine.match(/;/g) || []).length > (firstLine.match(/,/g) || []).length) sep = ";";
    else if ((firstLine.match(/，/g) || []).length > (firstLine.match(/,/g) || []).length) sep = "，";

    const rows = [];
    let row = [];
    let field = "";
    let inQuotes = false;

    for (let i = 0; i < clean.length; i++) {
      const ch = clean[i];
      if (inQuotes) {
        if (ch === '"' && clean[i + 1] === '"') {
          field += '"';
          i++;
        } else if (ch === '"') {
          inQuotes = false;
        } else {
          field += ch;
        }
      } else if (ch === '"') {
        inQuotes = true;
      } else if (ch === sep) {
        row.push(field.trim());
        field = "";
      } else if (ch === "\n") {
        row.push(field.trim());
        if (row.some((cell) => cell !== "")) rows.push(row);
        row = [];
        field = "";
      } else {
        field += ch;
      }
    }
    row.push(field.trim());
    if (row.some((cell) => cell !== "")) rows.push(row);
    return rows;
  }

  function parseCsvNum(raw, fallback = 0) {
    if (raw === undefined || raw === null) return fallback;
    const str = String(raw).replace(/[,%xX倍年\s]/g, "");
    const n = parseFloat(str);
    return Number.isFinite(n) ? n : fallback;
  }

  function parseCsvBool(raw, defaultVal = false) {
    if (raw === undefined || raw === null || String(raw).trim() === "") return defaultVal;
    const s = String(raw).trim().toLowerCase();
    if (["1", "true", "yes", "y", "是", "有", "√", "重仓", "触雷"].some((k) => s.includes(k))) return true;
    if (["0", "false", "no", "n", "否", "无", "×"].some((k) => s === k)) return false;
    return defaultVal;
  }

  function mapCashflow(raw) {
    const s = String(raw || "").toLowerCase();
    if (["弱", "失血", "差", "负", "weak", "bad"].some((k) => s.includes(k))) return "weak";
    if (["一般", "波动", "中", "normal", "avg"].some((k) => s.includes(k))) return "normal";
    return "strong";
  }

  function mapCapitalAction(raw) {
    const s = String(raw || "").toLowerCase();
    if (["减持", "套现", "卖", "reduce", "sell"].some((k) => s.includes(k))) return "reduce";
    if (["增持", "回购", "买", "buy", "increase"].some((k) => s.includes(k))) return "buyback";
    return "stable";
  }

  function mapEntityType(raw) {
    const s = String(raw || "").toLowerCase();
    if (["央", "国企", "国有", "支柱", "soe"].some((k) => s.includes(k))) return "soe_pillar";
    if (["小盘", "壳", "垃圾", "st", "small", "shell"].some((k) => s.includes(k))) return "small_shell";
    if (["龙头", "白马", "核心", "leader"].some((k) => s.includes(k))) return "leader";
    return "normal";
  }

  function findColIndex(headers, aliases) {
    for (const alias of aliases) {
      const idx = headers.findIndex((h) => h.includes(alias));
      if (idx !== -1) return idx;
    }
    return -1;
  }

  function showCsvStatus(html, isError = false) {
    const bar = document.getElementById("csvStatusBar");
    bar.hidden = false;
    bar.className = `csv-status-bar ${isError ? "error" : ""}`;
    bar.innerHTML = html;
  }

  function importCsvText(text, sourceLabel = "CSV 文本") {
    const rows = parseDelimitedText(text);
    if (rows.length < 2) {
      showCsvStatus("⚠ 未识别到有效数据行：请确认至少包含 1 行表头和 1 行股票财务数据。", true);
      return;
    }

    const headers = rows[0].map((h) => h.toLowerCase().replace(/\s+/g, ""));
    const col = {
      code: findColIndex(headers, ["代码", "code", "symbol", "ticker"]),
      name: findColIndex(headers, ["名称", "股票", "标的", "name", "简称"]),
      market: findColIndex(headers, ["市场", "market", "板块"]),
      sector: findColIndex(headers, ["行业", "sector", "industry"]),
      pe: findColIndex(headers, ["市盈率", "pe"]),
      pb: findColIndex(headers, ["市净率", "pb"]),
      div: findColIndex(headers, ["股息率", "分红率", "dividend", "div"]),
      divYears: findColIndex(headers, ["分红年数", "连续分红", "years"]),
      cashflow: findColIndex(headers, ["现金流", "cashflow", "cash"]),
      capital: findColIndex(headers, ["股东动向", "产业资本", "增减持", "capital"]),
      entity: findColIndex(headers, ["企业类型", "企业质地", "性质", "entity"]),
      smartMoney: findColIndex(headers, ["国家队", "汇金", "社保", "smart"]),
      subNew: findColIndex(headers, ["次新", "subnew"]),
      lossSt: findColIndex(headers, ["亏损", "st", "绩差", "退市", "loss"]),
      theme: findColIndex(headers, ["题材", "概念", "炒作", "theme"]),
      reduce: findColIndex(headers, ["大股东减持", "抽血", "质押", "heavyreduce"])
    };

    if (col.name === -1 && col.code === -1) {
      showCsvStatus("⚠ 未找到「名称」或「代码」列，请先下载标准 CSV 模板对照表头格式。", true);
      return;
    }

    const imported = [];
    let skipped = 0;
    const baseTs = Date.now();

    for (let i = 1; i < rows.length; i++) {
      const r = rows[i];
      const name = col.name !== -1 ? r[col.name] : r[col.code];
      const code = col.code !== -1 ? r[col.code] : `IMP${i}`;
      if (!name && !code) {
        skipped++;
        continue;
      }

      const rawMkt = col.market !== -1 ? String(r[col.market] || "").toUpperCase() : "";
      const isHk = rawMkt.includes("HK") || rawMkt.includes("港") || (/^\d{5}$/.test(code));
      const peVal = col.pe !== -1 ? parseCsvNum(r[col.pe], 15) : 15;
      const pbVal = col.pb !== -1 ? parseCsvNum(r[col.pb], 1.5) : 1.5;
      const divVal = col.div !== -1 ? parseCsvNum(r[col.div], 0) : 0;
      const isStByName = /\*?st/i.test(name);

      imported.push({
        id: `csv_${baseTs}_${i}`,
        code: code || `IMP${i}`,
        name: name || code,
        market: isHk ? "HK" : "A",
        sector: (col.sector !== -1 && r[col.sector]) ? r[col.sector] : "导入标的",
        pe: Math.max(0, peVal),
        pb: Math.max(0, pbVal),
        dividendYield: Math.max(0, divVal),
        dividendYears: col.divYears !== -1 ? Math.max(0, parseCsvNum(r[col.divYears], divVal >= 2 ? 5 : 0)) : (divVal >= 2 ? 5 : 0),
        cashflow: col.cashflow !== -1 ? mapCashflow(r[col.cashflow]) : "normal",
        capitalAction: col.capital !== -1 ? mapCapitalAction(r[col.capital]) : "stable",
        entityType: col.entity !== -1 ? mapEntityType(r[col.entity]) : "leader",
        smartMoney: col.smartMoney !== -1 ? parseCsvBool(r[col.smartMoney], false) : false,
        isSubNewHigh: col.subNew !== -1 ? parseCsvBool(r[col.subNew], false) : false,
        isLossOrSt: isStByName || (col.lossSt !== -1 ? parseCsvBool(r[col.lossSt], false) : peVal <= 0),
        isPureTheme: col.theme !== -1 ? parseCsvBool(r[col.theme], false) : false,
        isHeavyReduce: col.reduce !== -1 ? parseCsvBool(r[col.reduce], false) : false,
        note: `来自本地 ${sourceLabel} 批量导入`
      });
    }

    if (!imported.length) {
      showCsvStatus("⚠ 没有解析出可导入的股票记录，请检查数据内容。", true);
      return;
    }

    // 统计导入结果中好股与黑五类数量
    let goodCnt = 0;
    let black5Cnt = 0;
    imported.forEach((s) => {
      const ev = evaluateStock(s, state.bondYield);
      if (ev.grade === "S" || ev.grade === "A") goodCnt++;
      if (ev.vetoed || ev.hitCount >= 2) black5Cnt++;
    });

    state.customStocks = [...imported, ...state.customStocks];
    saveJson(STORAGE_CUSTOM, state.customStocks);
    state.selectedStockId = imported[0].id;
    state.activePreset = "all";
    state.filters = {
      ...state.filters,
      maxPe: 160,
      maxPb: 15,
      minDiv: 0,
      market: "all",
      excludeBlack5: false,
      smartMoneyOnly: false,
      onlyBlack5: false,
      onlyCustom: true
    };
    syncFilterInputs();
    renderStrategyPresets();
    loadStockIntoEvaluator(imported[0]);
    renderScreener();

    showCsvStatus(
      `✅ 成功从 <strong>${sourceLabel}</strong> 导入 <strong>${imported.length}</strong> 只股票${skipped ? `（跳过空行 ${skipped} 条）` : ""}：其中 <strong class="accent-red">S/A 级好股 ${goodCnt} 只</strong>、<strong class="accent-green">触发黑五类排雷 ${black5Cnt} 只</strong>。已自动切换为“仅看本地导入/自录标的”以便集中检视！`
    );
  }

  function handleCsvFile(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (e) => {
      const buf = e.target.result;
      let text = "";
      try {
        text = new TextDecoder("utf-8", { fatal: true }).decode(buf);
      } catch (_) {
        // 中文 Windows Excel 默认导出 GBK/GB18030 编码自动兼容
        text = new TextDecoder("gb18030").decode(buf);
      }
      importCsvText(text, file.name);
    };
    reader.readAsArrayBuffer(file);
  }

  /* =========================================================
     初始化绑定
     ========================================================= */
  function init() {
    // 十年期国债基准调节
    const bondSlider = document.getElementById("bondYieldSlider");
    bondSlider.addEventListener("input", () => {
      state.bondYield = Number(bondSlider.value);
      document.getElementById("bondYieldVal").textContent = `${state.bondYield.toFixed(2)}%`;
      renderScreener();
      renderEvaluatorReport();
      renderPortfolio();
    });

    // 自定义五维权重调节面板
    const toggleWeightBtn = document.getElementById("toggleWeightPanelBtn");
    const weightPanel = document.getElementById("weightTunerPanel");
    toggleWeightBtn.addEventListener("click", () => {
      const willShow = weightPanel.hidden;
      weightPanel.hidden = !willShow;
      toggleWeightBtn.setAttribute("aria-expanded", String(willShow));
      toggleWeightBtn.textContent = willShow ? "✕ 收起权重调节" : "⚙ 自定义评分权重";
    });

    const onWeightChange = () => {
      state.weights = {
        val: Number(document.getElementById("wSliderVal").value),
        div: Number(document.getElementById("wSliderDiv").value),
        cap: Number(document.getElementById("wSliderCap").value),
        qua: Number(document.getElementById("wSliderQua").value),
        com: Number(document.getElementById("wSliderCom").value)
      };
      state.vetoEnabled = document.getElementById("wVetoToggle").checked;
      saveJson(STORAGE_WEIGHTS, { ...state.weights, vetoEnabled: state.vetoEnabled });
      syncWeightsUI();
      renderScreener();
      renderEvaluatorReport();
      renderPortfolio();
    };

    ["wSliderVal", "wSliderDiv", "wSliderCap", "wSliderQua", "wSliderCom", "wVetoToggle"].forEach((id) => {
      const node = document.getElementById(id);
      node.addEventListener("input", onWeightChange);
      node.addEventListener("change", onWeightChange);
    });

    document.querySelectorAll("[data-wpreset]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const p = WEIGHT_PRESETS[btn.dataset.wpreset];
        if (!p) return;
        state.weights = { val: p.val, div: p.div, cap: p.cap, qua: p.qua, com: p.com };
        state.vetoEnabled = p.vetoEnabled;
        saveJson(STORAGE_WEIGHTS, { ...state.weights, vetoEnabled: state.vetoEnabled });
        syncWeightsUI();
        renderScreener();
        renderEvaluatorReport();
        renderPortfolio();
      });
    });

    document.getElementById("resetWeightsBtn").addEventListener("click", () => {
      state.weights = {
        val: DEFAULT_WEIGHTS.val,
        div: DEFAULT_WEIGHTS.div,
        cap: DEFAULT_WEIGHTS.cap,
        qua: DEFAULT_WEIGHTS.qua,
        com: DEFAULT_WEIGHTS.com
      };
      state.vetoEnabled = true;
      saveJson(STORAGE_WEIGHTS, { ...state.weights, vetoEnabled: true });
      syncWeightsUI();
      renderScreener();
      renderEvaluatorReport();
      renderPortfolio();
    });

    // 本地 CSV 批量导入事件
    const toggleCsvBtn = document.getElementById("toggleCsvPanelBtn");
    const csvBody = document.getElementById("csvImportBody");
    toggleCsvBtn.addEventListener("click", () => {
      const willShow = csvBody.hidden;
      csvBody.hidden = !willShow;
      toggleCsvBtn.setAttribute("aria-expanded", String(willShow));
      toggleCsvBtn.textContent = willShow ? "收起导入面板" : "展开批量导入";
    });

    document.getElementById("downloadTemplateBtn").addEventListener("click", downloadCsvTemplate);

    const dropzone = document.getElementById("csvDropzone");
    const fileInput = document.getElementById("csvFileInput");
    dropzone.addEventListener("click", () => fileInput.click());
    dropzone.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        fileInput.click();
      }
    });
    fileInput.addEventListener("change", (e) => {
      if (e.target.files && e.target.files[0]) {
        handleCsvFile(e.target.files[0]);
        e.target.value = "";
      }
    });
    dropzone.addEventListener("dragover", (e) => {
      e.preventDefault();
      dropzone.classList.add("drag-over");
    });
    dropzone.addEventListener("dragleave", () => dropzone.classList.remove("drag-over"));
    dropzone.addEventListener("drop", (e) => {
      e.preventDefault();
      dropzone.classList.remove("drag-over");
      if (e.dataTransfer.files && e.dataTransfer.files[0]) {
        handleCsvFile(e.dataTransfer.files[0]);
      }
    });

    document.getElementById("fillSampleCsvBtn").addEventListener("click", () => {
      document.getElementById("csvPasteInput").value = SAMPLE_CSV_TEXT;
    });
    document.getElementById("parsePasteBtn").addEventListener("click", () => {
      importCsvText(document.getElementById("csvPasteInput").value, "粘贴表格数据");
    });

    document.getElementById("clearCustomStocksBtn").addEventListener("click", () => {
      const customIds = new Set(state.customStocks.map((c) => c.id));
      state.customStocks = [];
      state.portfolio = state.portfolio.filter((p) => !customIds.has(p.id));
      state.filters.onlyCustom = false;
      saveJson(STORAGE_CUSTOM, []);
      saveJson(STORAGE_PF, state.portfolio);
      syncFilterInputs();
      renderScreener();
      renderPortfolio();
    });

    // 筛选器事件
    const onManualFilter = (keepPreset = false) => {
      if (!keepPreset) {
        state.activePreset = null;
        state.filters.onlyBlack5 = false;
      }
      state.filters.maxPe = Number(document.getElementById("filterMaxPe").value);
      state.filters.maxPb = Number(document.getElementById("filterMaxPb").value);
      state.filters.minDiv = Number(document.getElementById("filterMinDiv").value);
      state.filters.market = document.getElementById("filterMarket").value;
      state.filters.sort = document.getElementById("filterSort").value;
      state.filters.excludeBlack5 = document.getElementById("filterExcludeBlack5").checked;
      state.filters.smartMoneyOnly = document.getElementById("filterSmartMoney").checked;
      state.filters.onlyCustom = document.getElementById("filterOnlyCustom").checked;
      state.filters.search = document.getElementById("filterSearch").value;
      syncFilterInputs();
      renderStrategyPresets();
      renderScreener();
    };

    ["filterMaxPe", "filterMaxPb", "filterMinDiv", "filterMarket", "filterExcludeBlack5", "filterSmartMoney"].forEach((id) => {
      const node = document.getElementById(id);
      node.addEventListener("input", () => onManualFilter(false));
      node.addEventListener("change", () => onManualFilter(false));
    });
    ["filterSort", "filterSearch", "filterOnlyCustom"].forEach((id) => {
      const node = document.getElementById(id);
      node.addEventListener("input", () => onManualFilter(true));
      node.addEventListener("change", () => onManualFilter(true));
    });

    // 自选体检快捷模板
    const presetWrap = document.getElementById("evalPresets");
    presetWrap.innerHTML = DATA.evaluatorPresets
      .map((p, idx) => `<button type="button" class="preset-btn" data-ev-preset="${idx}">${p.label}</button>`)
      .join("");
    presetWrap.querySelectorAll(".preset-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const preset = DATA.evaluatorPresets[Number(btn.dataset.evPreset)];
        loadStockIntoEvaluator(preset.data);
      });
    });

    // 体检表单实时联动
    [
      "evName", "evCode", "evMarket", "evSector", "evPe", "evPb", "evDiv", "evDivYears",
      "evCashflow", "evCapital", "evEntity", "evSmartMoney", "evSubNew", "evLossSt",
      "evPureTheme", "evHeavyReduce", "evSpareMoney", "evZeroLeverage"
    ].forEach((id) => {
      const node = document.getElementById(id);
      node.addEventListener("input", renderEvaluatorReport);
      node.addEventListener("change", renderEvaluatorReport);
    });

    document.getElementById("saveToPoolBtn").addEventListener("click", () => saveCurrentEvalToPool(false));
    document.getElementById("addEvalToPortfolioBtn").addEventListener("click", () => saveCurrentEvalToPool(true));

    // 组合资金与安全垫滑块
    document.getElementById("pfTotalMoney").addEventListener("input", (e) => {
      state.pfTotalMoney = Number(e.target.value);
      renderPortfolio();
    });
    document.getElementById("pfCashRatio").addEventListener("input", (e) => {
      state.pfCashRatio = Number(e.target.value);
      renderPortfolio();
    });

    document.getElementById("exportCsvBtn").addEventListener("click", exportPortfolioCsv);
    document.getElementById("resetPortfolioBtn").addEventListener("click", () => {
      state.portfolio = DEFAULT_PORTFOLIO.map((p) => ({ ...p }));
      saveJson(STORAGE_PF, state.portfolio);
      renderScreener();
      renderPortfolio();
    });

    // 首次渲染
    syncWeightsUI();
    syncFilterInputs();
    renderStrategyPresets();
    renderScreener();
    renderEvaluatorReport();
    renderPortfolio();

    // 若运行在动态服务器模式下，从服务端 store.json 同步最新数据
    if (window.DYNAMIC_APP && window.DYNAMIC_APP.ready) {
      window.DYNAMIC_APP.ready.then(async ({ online }) => {
        if (!online) return;
        const db = await window.DYNAMIC_APP.fetchServerState();
        if (!db) return;
        if (Array.isArray(db.customStocks)) state.customStocks = db.customStocks;
        if (Array.isArray(db.portfolio) && db.portfolio.length) state.portfolio = db.portfolio;
        if (db.weights) {
          state.weights = {
            val: Number(db.weights.val ?? DEFAULT_WEIGHTS.val),
            div: Number(db.weights.div ?? DEFAULT_WEIGHTS.div),
            cap: Number(db.weights.cap ?? DEFAULT_WEIGHTS.cap),
            qua: Number(db.weights.qua ?? DEFAULT_WEIGHTS.qua),
            com: Number(db.weights.com ?? DEFAULT_WEIGHTS.com)
          };
          state.vetoEnabled = db.weights.vetoEnabled !== false;
        }
        syncWeightsUI();
        syncFilterInputs();
        renderScreener();
        renderEvaluatorReport();
        renderPortfolio();
      });
    }
  }

  document.addEventListener("DOMContentLoaded", init);
})();
