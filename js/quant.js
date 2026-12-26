// 《李大霄投资战略（第三版）》量化回测引擎、SVG 绩效图表、蒙特卡洛与 Python 代码生成器

(function () {
  const QDATA = window.QUANT_DATA;
  const NS = "http://www.w3.org/2000/svg";

  function el(tag, attrs = {}, text = null) {
    const node = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    if (text !== null) node.textContent = text;
    return node;
  }

  const state = {
    activePreset: "ldx_classic",
    logScale: false,
    codeTab: "joinquant",
    params: { ...QDATA.quantPresets[0].params },
    lastResult: null
  };

  /* =========================================================
     1. 核心量化回测引擎（季度离散复利 + 择时仓位 + 摩擦成本）
     ========================================================= */
  function runBacktest(p) {
    const startYear = Math.min(p.startYear, p.endYear);
    const endYear = Math.max(p.startYear, p.endYear);
    const slice = QDATA.periods.filter((d) => d.year >= startYear && d.year <= endYear);

    const wSum = p.wValue + p.wDividend + p.wQuality;
    const wV = wSum > 0 ? p.wValue / wSum : 0.4;
    const wD = wSum > 0 ? p.wDividend / wSum : 0.4;
    const wQ = wSum > 0 ? p.wQuality / wSum : 0.2;

    const minPos = Math.min(p.minPos, p.maxPos) / 100;
    const maxPos = Math.max(p.minPos, p.maxPos) / 100;
    const feeRate = Math.max(0, p.feeBps) / 10000;

    // 调仓频率对应每季度基础换手率与行为滑点
    const rebMap = {
      annual: { baseTurn: 0.14, chaseDrag: 0.0 },
      semi: { baseTurn: 0.26, chaseDrag: 0.0005 },
      quarterly: { baseTurn: 0.42, chaseDrag: 0.0015 },
      monthly: { baseTurn: 1.65, chaseDrag: 0.0045 }
    };
    const reb = rebMap[p.rebalance] || rebMap.annual;

    const rows = [];
    let stratNav = 1.0;
    let benchNav = 1.0;
    let black5Nav = 1.0;

    let stratPeak = 1.0;
    let benchPeak = 1.0;
    let prevPos = p.useTiming ? (minPos + maxPos) / 2 : 1.0;
    let totalFeeCost = 0;
    let marginCalled = false;
    let marginCallPeriod = null;

    let maxDD = 0;
    let maxDDPeriod = "";
    let benchMaxDD = 0;
    let winQuarters = 0;
    let rfSum = 0;
    const stratQReturns = [];
    const benchQReturns = [];

    // 初始点（第 0 期）
    rows.push({
      period: `${startYear}初`,
      year: startYear,
      stratNav: 1.0,
      benchNav: 1.0,
      black5Nav: 1.0,
      stratDD: 0,
      benchDD: 0,
      pos: prevPos * 100,
      barometer: slice[0] ? slice[0].barometer : 0,
      eventTag: ""
    });

    slice.forEach((d, idx) => {
      // 无未来函数：使用上一季末的风向标评分决定本季目标仓位
      const prevBaro = idx > 0 ? slice[idx - 1].barometer : d.barometer;
      let targetPos = 1.0;
      if (p.useTiming) {
        const norm = (prevBaro + 100) / 200; // 0 (极度泡沫) .. 1 (历史大底)
        targetPos = Math.max(minPos, Math.min(maxPos, minPos + norm * (maxPos - minPos)));
      }

      // 横截面组合季度收益
      const divBonusD = p.reinvestDiv ? d.divYieldAnnual / 400 : 0;
      const divBonusV = p.reinvestDiv ? (d.divYieldAnnual * 0.65) / 400 : 0;
      const divBonusQ = p.reinvestDiv ? (d.divYieldAnnual * 0.4) / 400 : 0;

      const rValue = d.value / 100 + divBonusV;
      const rDiv = d.divPrice / 100 + divBonusD;
      const rQual = d.quality / 100 + divBonusQ;
      const rBlack5 = d.black5 / 100;

      let corePortRet = wV * rValue + wD * rDiv + wQ * rQual;
      if (!p.excludeBlack5) {
        // 不剔除黑五类时，混入 35% 高估小盘题材标的暴露
        corePortRet = corePortRet * 0.65 + rBlack5 * 0.35;
      }

      const rfQ = d.rfAnnual / 400;
      rfSum += d.rfAnnual / 100;

      // 交易摩擦：基础调仓换手 + 仓位调整变动
      const posChange = Math.abs(targetPos - prevPos);
      const qFeeDrag = (reb.baseTurn * targetPos + posChange) * feeRate * 2 + reb.chaseDrag;
      const borrowCostQ = p.leverage > 1 ? ((p.leverage - 1) * (d.rfAnnual + 3.2)) / 400 : 0;

      let stratRetQ = 0;
      if (marginCalled) {
        stratRetQ = 0;
        stratNav = 0.05;
      } else {
        const equityPart = targetPos * (corePortRet * p.leverage - borrowCostQ);
        const cashPart = (1 - targetPos) * rfQ;
        stratRetQ = equityPart + cashPart - qFeeDrag;
        totalFeeCost += stratNav * p.initCapital * qFeeDrag;
        stratNav = Math.max(0.05, stratNav * (1 + stratRetQ));

        // 杠杆强平判定：使用 ≥1.75x 杠杆且单季暴跌或净值跌穿平仓线
        if (p.leverage >= 1.75 && (stratRetQ <= -0.58 || stratNav <= stratPeak * 0.24)) {
          marginCalled = true;
          marginCallPeriod = d.period;
          stratNav = 0.05;
        }
      }

      const benchRetQ = d.bench / 100;
      benchNav = Math.max(0.05, benchNav * (1 + benchRetQ));
      black5Nav = Math.max(0.05, black5Nav * (1 + rBlack5));

      stratPeak = Math.max(stratPeak, stratNav);
      benchPeak = Math.max(benchPeak, benchNav);

      const stratDD = (stratNav - stratPeak) / stratPeak;
      const benchDD = (benchNav - benchPeak) / benchPeak;

      if (stratDD < maxDD) {
        maxDD = stratDD;
        maxDDPeriod = d.period;
      }
      if (benchDD < benchMaxDD) benchMaxDD = benchDD;

      if (stratRetQ > benchRetQ) winQuarters++;
      stratQReturns.push(stratRetQ);
      benchQReturns.push(benchRetQ);
      prevPos = targetPos;

      rows.push({
        period: d.period,
        year: d.year,
        stratNav,
        benchNav,
        black5Nav,
        stratDD: stratDD * 100,
        benchDD: benchDD * 100,
        pos: targetPos * 100,
        barometer: d.barometer,
        stratRetQ,
        benchRetQ,
        black5RetQ: rBlack5,
        eventTag: d.eventTag
      });
    });

    const nQ = Math.max(1, slice.length);
    const years = nQ / 4;
    const avgRf = rfSum / nQ;

    const totalReturn = stratNav - 1;
    const benchTotalReturn = benchNav - 1;
    const black5TotalReturn = black5Nav - 1;

    const cagr = Math.pow(Math.max(0.05, stratNav), 1 / years) - 1;
    const benchCagr = Math.pow(Math.max(0.05, benchNav), 1 / years) - 1;
    const alpha = cagr - benchCagr;

    const meanQ = stratQReturns.reduce((a, b) => a + b, 0) / nQ;
    const variance = stratQReturns.reduce((s, r) => s + Math.pow(r - meanQ, 2), 0) / nQ;
    const annVol = Math.sqrt(variance) * 2; // sqrt(4) = 2

    const downsideSq = stratQReturns.reduce((s, r) => s + (r < 0 ? r * r : 0), 0) / nQ;
    const downsideVol = Math.sqrt(downsideSq) * 2;

    const sharpe = annVol > 0.0001 ? (cagr - avgRf) / annVol : 0;
    const sortino = downsideVol > 0.0001 ? (cagr - avgRf) / downsideVol : 0;
    const calmar = Math.abs(maxDD) > 0.001 ? cagr / Math.abs(maxDD) : 0;
    const winRate = (winQuarters / nQ) * 100;

    // 汇总年度收益表
    const annualMap = new Map();
    rows.slice(1).forEach((r) => {
      if (!annualMap.has(r.year)) {
        annualMap.set(r.year, { year: r.year, sMul: 1, bMul: 1, kMul: 1, posSum: 0, cnt: 0 });
      }
      const a = annualMap.get(r.year);
      a.sMul *= 1 + r.stratRetQ;
      a.bMul *= 1 + r.benchRetQ;
      a.kMul *= 1 + r.black5RetQ;
      a.posSum += r.pos;
      a.cnt += 1;
    });

    const annual = Array.from(annualMap.values()).map((a) => {
      const strat = (a.sMul - 1) * 100;
      const bench = (a.bMul - 1) * 100;
      const black5 = (a.kMul - 1) * 100;
      return {
        year: a.year,
        strat,
        bench,
        alpha: strat - bench,
        black5,
        avgPos: a.posSum / a.cnt
      };
    });

    return {
      rows,
      annual,
      metrics: {
        endMoney: stratNav * p.initCapital,
        benchEndMoney: benchNav * p.initCapital,
        totalReturn,
        benchTotalReturn,
        black5TotalReturn,
        cagr,
        benchCagr,
        alpha,
        annVol,
        sharpe,
        sortino,
        maxDD,
        maxDDPeriod,
        benchMaxDD,
        calmar,
        winRate,
        totalFeeCost,
        marginCalled,
        marginCallPeriod,
        years
      }
    };
  }

  /* =========================================================
     2. SVG 图表渲染：净值曲线 + 水下回撤与仓位 + 年度柱图
     ========================================================= */
  function renderEquityChart(container, res) {
    const W = 780;
    const H = 310;
    const pad = { top: 26, right: 26, bottom: 34, left: 56 };
    const plotW = W - pad.left - pad.right;
    const plotH = H - pad.top - pad.bottom;

    const rows = res.rows;
    const n = rows.length - 1;
    const allVals = rows.flatMap((r) => [r.stratNav, r.benchNav, r.black5Nav]);
    const minV = Math.max(0.05, Math.min(...allVals) * 0.9);
    const maxV = Math.max(...allVals) * 1.08;

    const xOf = (i) => pad.left + (i / Math.max(1, n)) * plotW;
    const yOf = (v) => {
      const safeV = Math.max(0.05, v);
      if (state.logScale) {
        const norm = (Math.log(safeV) - Math.log(minV)) / Math.max(0.01, Math.log(maxV) - Math.log(minV));
        return pad.top + plotH - norm * plotH;
      }
      const norm = (safeV - minV) / Math.max(0.01, maxV - minV);
      return pad.top + plotH - norm * plotH;
    };

    const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": "策略与基准历史净值对比曲线" });

    // 水平刻度
    const ticks = 5;
    for (let i = 0; i <= ticks; i++) {
      const val = state.logScale
        ? Math.exp(Math.log(minV) + (i / ticks) * (Math.log(maxV) - Math.log(minV)))
        : minV + (i / ticks) * (maxV - minV);
      const y = yOf(val);
      svg.appendChild(el("line", { x1: pad.left, y1: y, x2: W - pad.right, y2: y, stroke: "#e5dfd3" }));
      svg.appendChild(
        el("text", { x: pad.left - 8, y: y + 4, "text-anchor": "end", fill: "#7a808a", "font-size": "10.5", "font-family": "JetBrains Mono, monospace" }, val.toFixed(2))
      );
    }

    // 净值 1.0 基准虚线
    if (minV < 1 && maxV > 1) {
      const y1 = yOf(1);
      svg.appendChild(el("line", { x1: pad.left, y1, x2: W - pad.right, y2: y1, stroke: "#a97c24", "stroke-dasharray": "4 4", "stroke-width": "1.1" }));
    }

    // X 轴年份标注
    let lastShownYear = -1;
    rows.forEach((r, idx) => {
      if (idx === 0 || (r.period.endsWith("Q1") && r.year - lastShownYear >= (n > 44 ? 2 : 1))) {
        lastShownYear = r.year;
        const x = xOf(idx);
        svg.appendChild(el("text", { x, y: H - 10, "text-anchor": "middle", fill: "#7a808a", "font-size": "10.5", "font-family": "JetBrains Mono, monospace" }, String(r.year)));
      }
    });

    const makePath = (key) => rows.map((r, i) => `${i === 0 ? "M" : "L"} ${xOf(i).toFixed(1)} ${yOf(r[key]).toFixed(1)}`).join(" ");

    // 策略浅红面积
    const stratPath = makePath("stratNav");
    svg.appendChild(
      el("path", {
        d: `${stratPath} L ${xOf(n).toFixed(1)} ${(pad.top + plotH).toFixed(1)} L ${xOf(0).toFixed(1)} ${(pad.top + plotH).toFixed(1)} Z`,
        fill: "rgba(184, 41, 47, 0.08)"
      })
    );

    svg.appendChild(el("path", { d: makePath("black5Nav"), fill: "none", stroke: "#1e6b52", "stroke-width": "1.8", "stroke-dasharray": "4 3", opacity: "0.85" }));
    svg.appendChild(el("path", { d: makePath("benchNav"), fill: "none", stroke: "#555a63", "stroke-width": "2" }));
    svg.appendChild(el("path", { d: stratPath, fill: "none", stroke: "#b8292f", "stroke-width": "2.8", "stroke-linejoin": "round" }));

    // 关键历史节点标记（6124, 1664, 5178, 2850, 2635 等）
    const keyTags = new Set(["6124长期顶部", "1664融冰大底", "5178地球顶", "2850婴儿底", "2440大国牛起点", "2635深蹲底"]);
    rows.forEach((r, idx) => {
      if (keyTags.has(r.eventTag)) {
        const cx = xOf(idx);
        const cy = yOf(r.stratNav);
        svg.appendChild(el("line", { x1: cx, y1: pad.top, x2: cx, y2: pad.top + plotH, stroke: "rgba(169,124,36,0.28)", "stroke-dasharray": "2 3" }));
        svg.appendChild(el("circle", { cx, cy, r: "4", fill: "#b8292f", stroke: "#fff", "stroke-width": "1.5" }));
        svg.appendChild(
          el("text", { x: cx, y: pad.top - 7, "text-anchor": "middle", fill: "#a97c24", "font-size": "9.5", "font-weight": "700" }, r.eventTag.replace("长期顶部", "顶").replace("融冰大底", "底").replace("大国牛起点", "底").replace("深蹲底", "底"))
        );
      }
    });

    // 终点数值气泡
    const last = rows[n];
    svg.appendChild(el("circle", { cx: xOf(n), cy: yOf(last.stratNav), r: "4.5", fill: "#b8292f" }));
    svg.appendChild(
      el("text", { x: xOf(n) - 6, y: yOf(last.stratNav) - 9, "text-anchor": "end", fill: "#b8292f", "font-size": "11.5", "font-weight": "700", "font-family": "JetBrains Mono, monospace" }, `${last.stratNav.toFixed(2)}x`)
    );

    container.innerHTML = "";
    container.appendChild(svg);
  }

  function renderDrawdownAndPosChart(container, res) {
    const W = 780;
    const H = 220;
    const pad = { top: 18, right: 48, bottom: 28, left: 56 };
    const plotW = W - pad.left - pad.right;
    const plotH = H - pad.top - pad.bottom;

    const rows = res.rows;
    const n = rows.length - 1;
    const minDD = Math.min(-25, ...rows.map((r) => Math.min(r.stratDD, r.benchDD))) * 1.05;

    const xOf = (i) => pad.left + (i / Math.max(1, n)) * plotW;
    const yDD = (dd) => pad.top + (dd / minDD) * plotH; // dd=0 -> top, dd=minDD -> bottom
    const yPos = (pos) => pad.top + plotH - (pos / 100) * plotH;

    const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": "水下回撤与四大风向标动态仓位图" });

    // 左轴回撤刻度
    [0, -20, -40, -60, -80].forEach((d) => {
      if (d < minDD) return;
      const y = yDD(d);
      svg.appendChild(el("line", { x1: pad.left, y1: y, x2: W - pad.right, y2: y, stroke: "#e5dfd3" }));
      svg.appendChild(el("text", { x: pad.left - 8, y: y + 4, "text-anchor": "end", fill: "#7a808a", "font-size": "10", "font-family": "JetBrains Mono, monospace" }, `${d}%`));
    });

    // 右轴仓位刻度
    [0, 50, 100].forEach((p) => {
      const y = yPos(p);
      svg.appendChild(el("text", { x: W - pad.right + 6, y: y + 4, fill: "#a97c24", "font-size": "10", "font-family": "JetBrains Mono, monospace" }, `${p}%`));
    });

    // 基准回撤浅灰阴影
    const benchPath = rows.map((r, i) => `${i === 0 ? "M" : "L"} ${xOf(i).toFixed(1)} ${yDD(r.benchDD).toFixed(1)}`).join(" ");
    svg.appendChild(
      el("path", {
        d: `${benchPath} L ${xOf(n).toFixed(1)} ${pad.top} L ${xOf(0).toFixed(1)} ${pad.top} Z`,
        fill: "rgba(122, 128, 138, 0.14)"
      })
    );
    svg.appendChild(el("path", { d: benchPath, fill: "none", stroke: "#8f96a0", "stroke-width": "1.4" }));

    // 策略回撤青绿阴影
    const stratDDPath = rows.map((r, i) => `${i === 0 ? "M" : "L"} ${xOf(i).toFixed(1)} ${yDD(r.stratDD).toFixed(1)}`).join(" ");
    svg.appendChild(
      el("path", {
        d: `${stratDDPath} L ${xOf(n).toFixed(1)} ${pad.top} L ${xOf(0).toFixed(1)} ${pad.top} Z`,
        fill: "rgba(30, 107, 82, 0.18)"
      })
    );
    svg.appendChild(el("path", { d: stratDDPath, fill: "none", stroke: "#1e6b52", "stroke-width": "2" }));

    // 金色阶梯仓位轨迹
    const posPath = rows.map((r, i) => `${i === 0 ? "M" : "L"} ${xOf(i).toFixed(1)} ${yPos(r.pos).toFixed(1)}`).join(" ");
    svg.appendChild(el("path", { d: posPath, fill: "none", stroke: "#a97c24", "stroke-width": "2", "stroke-dasharray": "5 3" }));

    // X轴年份
    let lastY = -1;
    rows.forEach((r, idx) => {
      if (idx === 0 || (r.period.endsWith("Q1") && r.year - lastY >= (n > 44 ? 2 : 1))) {
        lastY = r.year;
        svg.appendChild(el("text", { x: xOf(idx), y: H - 8, "text-anchor": "middle", fill: "#7a808a", "font-size": "10", "font-family": "JetBrains Mono, monospace" }, String(r.year)));
      }
    });

    container.innerHTML = "";
    container.appendChild(svg);
  }

  function renderAnnualChart(container, annual) {
    const W = 640;
    const H = 310;
    const pad = { top: 22, right: 18, bottom: 38, left: 48 };
    const plotW = W - pad.left - pad.right;
    const plotH = H - pad.top - pad.bottom;

    const allV = annual.flatMap((a) => [a.strat, a.bench]);
    const maxAbs = Math.max(30, ...allV.map((v) => Math.abs(v))) * 1.1;
    const minV = -maxAbs;
    const maxV = maxAbs;

    const yOf = (v) => pad.top + plotH - ((v - minV) / (maxV - minV)) * plotH;
    const zeroY = yOf(0);
    const groupW = plotW / Math.max(1, annual.length);
    const barW = Math.max(4, Math.min(12, groupW * 0.36));

    const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": "历年策略与基准收益率对比柱状图" });

    [-60, -30, 0, 30, 60, 90].forEach((v) => {
      if (v < minV || v > maxV) return;
      const y = yOf(v);
      svg.appendChild(el("line", { x1: pad.left, y1: y, x2: W - pad.right, y2: y, stroke: v === 0 ? "#8a8274" : "#e5dfd3", "stroke-width": v === 0 ? "1.3" : "1" }));
      svg.appendChild(el("text", { x: pad.left - 6, y: y + 4, "text-anchor": "end", fill: "#7a808a", "font-size": "10", "font-family": "JetBrains Mono, monospace" }, `${v}%`));
    });

    annual.forEach((a, idx) => {
      const gx = pad.left + idx * groupW + groupW / 2;
      // 策略柱（红）
      const sy = a.strat >= 0 ? yOf(a.strat) : zeroY;
      const sh = Math.max(1.5, Math.abs(yOf(a.strat) - zeroY));
      const rectS = el("rect", { x: (gx - barW - 1).toFixed(1), y: sy.toFixed(1), width: barW.toFixed(1), height: sh.toFixed(1), fill: "#b8292f", rx: "2" });
      rectS.appendChild(el("title", {}, `${a.year}年 李氏策略: ${a.strat >= 0 ? "+" : ""}${a.strat.toFixed(1)}%`));
      svg.appendChild(rectS);

      // 基准柱（灰）
      const by = a.bench >= 0 ? yOf(a.bench) : zeroY;
      const bh = Math.max(1.5, Math.abs(yOf(a.bench) - zeroY));
      const rectB = el("rect", { x: (gx + 1).toFixed(1), y: by.toFixed(1), width: barW.toFixed(1), height: bh.toFixed(1), fill: "#7a808a", opacity: "0.75", rx: "2" });
      rectB.appendChild(el("title", {}, `${a.year}年 基准指数: ${a.bench >= 0 ? "+" : ""}${a.bench.toFixed(1)}%`));
      svg.appendChild(rectB);

      if (annual.length <= 12 || idx % 2 === 0) {
        svg.appendChild(el("text", { x: gx, y: H - 12, "text-anchor": "middle", fill: "#555a63", "font-size": "9.5", "font-family": "JetBrains Mono, monospace" }, String(a.year).slice(2)));
      }
    });

    container.innerHTML = "";
    container.appendChild(svg);
  }

  /* =========================================================
     3. 蒙特卡洛未来 10 年 500 路径随机模拟（含肥尾熊市冲击）
     ========================================================= */
  function randNormal() {
    let u = 0;
    let v = 0;
    while (u === 0) u = Math.random();
    while (v === 0) v = Math.random();
    return Math.sqrt(-2.0 * Math.log(u)) * Math.cos(2.0 * Math.PI * v);
  }

  function runMonteCarlo() {
    const res = state.lastResult;
    if (!res) return;
    const p = state.params;
    const init = p.initCapital;
    const nPaths = 500;
    const years = 10;

    // 从当前回测中提取合理期望漂移与波动率
    const baseMu = Math.max(-0.08, Math.min(0.18, res.metrics.cagr));
    const baseSigma = Math.max(0.09, Math.min(0.45, res.metrics.annVol));

    const yearlyMatrix = Array.from({ length: years + 1 }, () => []);
    let lossCount = 0;
    let severeLossCount = 0;
    let doubleCount = 0;

    for (let k = 0; k < nPaths; k++) {
      let wealth = init;
      let wiped = false;
      yearlyMatrix[0].push(wealth);

      for (let y = 1; y <= years; y++) {
        if (wiped) {
          yearlyMatrix[y].push(0);
          continue;
        }
        // 每年 6% 概率模拟一次 A 股尾部黑天鹅深度回撤（择时可缓释，杠杆将放大）
        let shock = 0;
        if (Math.random() < 0.06) {
          const rawShock = -0.26 - Math.random() * 0.14;
          shock = (p.useTiming ? rawShock * 0.65 : rawShock) * p.leverage;
        }
        const z = randNormal();
        const annRet = baseMu - 0.5 * baseSigma * baseSigma + baseSigma * z + shock;
        wealth = wealth * Math.max(0, 1 + annRet);

        if (p.leverage >= 1.75 && wealth <= init * 0.18) {
          wiped = true;
          wealth = 0;
        }
        yearlyMatrix[y].push(wealth);
      }

      if (wealth < init) lossCount++;
      if (wealth < init * 0.5) severeLossCount++;
      if (wealth >= init * 2) doubleCount++;
    }

    const pct = (arr, q) => {
      const sorted = [...arr].sort((a, b) => a - b);
      const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor(q * (sorted.length - 1))));
      return sorted[idx];
    };

    const bands = yearlyMatrix.map((arr, yr) => ({
      yr,
      p10: pct(arr, 0.1),
      p25: pct(arr, 0.25),
      p50: pct(arr, 0.5),
      p75: pct(arr, 0.75),
      p90: pct(arr, 0.9)
    }));

    renderMonteCarloChart(document.getElementById("mcChartContainer"), bands, init);

    const endB = bands[years];
    document.getElementById("mcStatsCard").innerHTML = `
      <div>
        <div class="card-header-inline" style="margin-bottom:10px;">
          <h3>10 年后 500 路径统计分布</h3>
          <span class="micro-badge badge-gold">初始 ${init} 万</span>
        </div>
        <div class="mc-metric-list">
          <div class="mc-metric-row"><span>乐观情境 (P90)</span><strong class="accent-red">${endB.p90.toFixed(1)} 万</strong></div>
          <div class="mc-metric-row"><span>中位数预期 (P50)</span><strong class="accent-red">${endB.p50.toFixed(1)} 万</strong></div>
          <div class="mc-metric-row"><span>保守情境 (P10)</span><strong style="color:${endB.p10 >= init ? "var(--accent-gold)" : "var(--accent-green)"}">${endB.p10.toFixed(1)} 万</strong></div>
          <div class="mc-metric-row"><span>10年资产翻倍概率 (≥2x)</span><strong>${((doubleCount / nPaths) * 100).toFixed(1)}%</strong></div>
          <div class="mc-metric-row"><span>10年亏损概率 (&lt;本金)</span><strong class="accent-green">${((lossCount / nPaths) * 100).toFixed(1)}%</strong></div>
          <div class="mc-metric-row"><span>腰斩/爆仓概率 (&lt;50%本金)</span><strong class="accent-green">${((severeLossCount / nPaths) * 100).toFixed(1)}%</strong></div>
        </div>
      </div>
      <div class="quant-diag-banner ${severeLossCount / nPaths > 0.15 ? "danger" : ""}" style="font-size:12.5px;">
        ${
          p.leverage > 1
            ? `⚠ 当前叠加 <strong>${p.leverage.toFixed(2)}x 杠杆</strong>，尾部黑天鹅将大幅抬高腰斩/爆仓概率（${((severeLossCount / nPaths) * 100).toFixed(1)}%）。调回 1.0x 零杠杆再测一次，直观体会余钱复利的抗风险优势。`
            : `✅ 在零杠杆与当前参数下，中位数 10 年预期净值约 <strong>${(endB.p50 / init).toFixed(2)}x</strong>，尾部腰斩概率仅 <strong>${((severeLossCount / nPaths) * 100).toFixed(1)}%</strong>，印证“余钱+低估+高息”的长期胜率优势。`
        }
      </div>
    `;
  }

  function renderMonteCarloChart(container, bands, init) {
    const W = 680;
    const H = 295;
    const pad = { top: 22, right: 26, bottom: 34, left: 60 };
    const plotW = W - pad.left - pad.right;
    const plotH = H - pad.top - pad.bottom;

    const maxV = Math.max(init * 1.6, ...bands.map((b) => b.p90)) * 1.08;
    const xOf = (yr) => pad.left + (yr / 10) * plotW;
    const yOf = (v) => pad.top + plotH - (Math.max(0, v) / maxV) * plotH;

    const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": "蒙特卡洛未来10年置信区间图" });

    for (let i = 0; i <= 4; i++) {
      const v = (maxV / 4) * i;
      const y = yOf(v);
      svg.appendChild(el("line", { x1: pad.left, y1: y, x2: W - pad.right, y2: y, stroke: "#e5dfd3" }));
      svg.appendChild(el("text", { x: pad.left - 8, y: y + 4, "text-anchor": "end", fill: "#7a808a", "font-size": "10.5", "font-family": "JetBrains Mono, monospace" }, `${v.toFixed(0)}万`));
    }

    // 初始本金虚线
    const yInit = yOf(init);
    svg.appendChild(el("line", { x1: pad.left, y1: yInit, x2: W - pad.right, y2: yInit, stroke: "#555a63", "stroke-dasharray": "4 4" }));

    const areaBetween = (hiKey, loKey) => {
      const topPts = bands.map((b) => `${xOf(b.yr).toFixed(1)},${yOf(b[hiKey]).toFixed(1)}`).join(" ");
      const botPts = [...bands].reverse().map((b) => `${xOf(b.yr).toFixed(1)},${yOf(b[loKey]).toFixed(1)}`).join(" ");
      return `${topPts} ${botPts}`;
    };

    svg.appendChild(el("polygon", { points: areaBetween("p90", "p10"), fill: "rgba(169, 124, 36, 0.16)" }));
    svg.appendChild(el("polygon", { points: areaBetween("p75", "p25"), fill: "rgba(184, 41, 47, 0.2)" }));

    const p50Path = bands.map((b, i) => `${i === 0 ? "M" : "L"} ${xOf(b.yr).toFixed(1)} ${yOf(b.p50).toFixed(1)}`).join(" ");
    svg.appendChild(el("path", { d: p50Path, fill: "none", stroke: "#b8292f", "stroke-width": "3" }));

    bands.forEach((b) => {
      if (b.yr % 2 === 0) {
        svg.appendChild(el("text", { x: xOf(b.yr), y: H - 10, "text-anchor": "middle", fill: "#7a808a", "font-size": "10.5", "font-family": "JetBrains Mono, monospace" }, `第${b.yr}年`));
      }
    });

    const last = bands[10];
    svg.appendChild(el("circle", { cx: xOf(10), cy: yOf(last.p50), r: "4.5", fill: "#b8292f" }));
    svg.appendChild(el("text", { x: xOf(10) - 6, y: yOf(last.p50) - 9, "text-anchor": "end", fill: "#b8292f", "font-size": "11.5", "font-weight": "700", "font-family": "JetBrains Mono, monospace" }, `P50: ${last.p50.toFixed(0)}万`));

    container.innerHTML = "";
    container.appendChild(svg);
  }

  /* =========================================================
     4. 动态编译 Python 量化策略代码（聚宽 JoinQuant / Pandas）
     ========================================================= */
  function generatePythonCode() {
    const p = state.params;
    const wSum = Math.max(1, p.wValue + p.wDividend + p.wQuality);
    const wV = (p.wValue / wSum).toFixed(2);
    const wD = (p.wDividend / wSum).toFixed(2);
    const wQ = (p.wQuality / wSum).toFixed(2);
    const rebLabel = { annual: "yearly", semi: "semi_annual", quarterly: "quarterly", monthly: "monthly" }[p.rebalance];

    if (state.codeTab === "joinquant") {
      return `# -*- coding: utf-8 -*-
"""
《李大霄投资战略（第三版）》多因子与四大风向标择时量化策略
适用平台：聚宽 JoinQuant / 迅投 QMT（按需替换行情接口）
核心原则：做好人 · 买好股 · 得好报 ｜ 零杠杆 ｜ 剔除黑五类 ｜ 少交易
"""
from jqdata import *
import numpy as np
import pandas as pd

# ================= 策略超参数（与网页端实时同步） =================
PARAMS = {
    "W_VALUE": ${wV},              # 低估蓝筹价值因子权重 (E/P, B/P)
    "W_DIVIDEND": ${wD},           # 高股息与股债收益差因子权重
    "W_QUALITY": ${wQ},            # 核心白马现金流/ROE 质量权重
    "USE_BAROMETER_TIMING": ${p.useTiming ? "True" : "False"},  # 四大风向标逆向仓位择时
    "MIN_POSITION": ${(p.minPos / 100).toFixed(2)},          # 顶部淡泊防守仓位下限
    "MAX_POSITION": ${(p.maxPos / 100).toFixed(2)},          # 底部勇气进攻仓位上限
    "EXCLUDE_BLACK_FIVE": ${p.excludeBlack5 ? "True" : "False"},   # 严格剔除“黑五类”高估绩差股
    "REBALANCE_FREQ": "${rebLabel}",  # 调仓频率（少交易原则）
    "HOLD_NUM": 15,                 # 行业分散持股数
    "MAX_PE": 25.0,                 # 低估安全边际 PE 上限
    "MIN_DIV_SPREAD": 0.015,        # 股息率高于无风险利率至少 1.5%
    "RF_BOND_YIELD": 0.020,         # 十年期国债收益率锚 (2.0%)
    "LEVERAGE": ${p.leverage.toFixed(2)},               # 铁律：严禁融资加杠杆 (建议恒为 1.00)
}

def initialize(context):
    set_benchmark("000300.XSHG")
    set_option("use_real_price", True)
    set_order_cost(
        OrderCost(open_tax=0, close_tax=0.0005, open_commission=0.0002,
                  close_commission=0.0002, min_commission=5),
        type="stock"
    )
    g.rebalance_months = ${p.rebalance === "annual" ? "[1]" : p.rebalance === "semi" ? "[1, 7]" : p.rebalance === "quarterly" ? "[1, 4, 7, 10]" : "list(range(1, 13))"}
    run_monthly(rebalance_portfolio, monthday=1, time="open")

def calc_barometer_position(context):
    """四大风向标综合择时：沪深300估值分位 + 股债收益差决定目标权益仓位"""
    if not PARAMS["USE_BAROMETER_TIMING"]:
        return PARAMS["MAX_POSITION"]

    hs300 = get_index_stocks("000300.XSHG", date=context.previous_date)
    q = query(valuation.pe_ratio).filter(
        valuation.code.in_(hs300), valuation.pe_ratio > 0, valuation.pe_ratio < 100
    )
    df = get_fundamentals(q, date=context.previous_date)
    median_pe = df["pe_ratio"].median() if len(df) else 13.0
    erp = (1.0 / median_pe) - PARAMS["RF_BOND_YIELD"]  # 盈利收益率 - 国债收益率

    # 映射 ERP (-0.01 .. +0.08) -> 目标仓位 (MIN_POSITION .. MAX_POSITION)
    norm_score = np.clip((erp + 0.01) / 0.09, 0.0, 1.0)
    return PARAMS["MIN_POSITION"] + norm_score * (PARAMS["MAX_POSITION"] - PARAMS["MIN_POSITION"])

def select_good_stocks(context):
    """横截面筛选：剔除“黑五类” + 李氏三因子综合打分"""
    universe = get_index_stocks("000800.XSHG", date=context.previous_date)
    current = get_current_data()
    # 1. 排除 ST / 退市 / 停牌 / 次新股（上市不足2年）
    valid = [
        s for s in universe
        if not current[s].is_st and not current[s].paused
        and (context.previous_date - get_security_info(s).start_date).days >= 730
    ]

    q = query(
        valuation.code, valuation.pe_ratio, valuation.pb_ratio,
        indicator.roe, indicator.ocf_to_operating_profit,
    ).filter(
        valuation.code.in_(valid),
        valuation.pe_ratio > 0,
        valuation.pb_ratio > 0,
    )
    df = get_fundamentals(q, date=context.previous_date).dropna()

    if PARAMS["EXCLUDE_BLACK_FIVE"]:
        # 严格过滤高估泡沫、亏损低ROE与现金流失血标的
        df = df[
            (df["pe_ratio"] <= PARAMS["MAX_PE"]) &
            (df["pb_ratio"] <= 4.5) &
            (df["roe"] >= 8.0) &
            (df["ocf_to_operating_profit"] > 0)
        ]

    if df.empty:
        return []

    # 标准化三因子得分
    z = lambda s: (s - s.mean()) / (s.std() + 1e-8)
    df["ep"] = 1.0 / df["pe_ratio"]
    df["bp"] = 1.0 / df["pb_ratio"]
    df["val_z"] = 0.6 * z(df["ep"]) + 0.4 * z(df["bp"])
    df["div_z"] = z(df["ep"] * 0.45)  # 实盘可替换为过去12个月真实股息率
    df["qua_z"] = 0.6 * z(df["roe"]) + 0.4 * z(df["ocf_to_operating_profit"])

    df["total_score"] = (
        PARAMS["W_VALUE"] * df["val_z"]
        + PARAMS["W_DIVIDEND"] * df["div_z"]
        + PARAMS["W_QUALITY"] * df["qua_z"]
    )
    return df.sort_values("total_score", ascending=False)["code"].head(PARAMS["HOLD_NUM"]).tolist()

def rebalance_portfolio(context):
    if context.current_dt.month not in g.rebalance_months:
        return  # 少交易原则：非调仓窗口静默持股，静享分红复利

    target_pos = calc_barometer_position(context)
    picks = select_good_stocks(context)
    if not picks:
        return

    # 卖出不在目标池中的股票
    for stock in list(context.portfolio.positions.keys()):
        if stock not in picks:
            order_target(stock, 0)

    // 等权买入目标好股（剩余仓位自动留作国债逆回购/货基安全垫）
    per_stock_value = context.portfolio.total_value * target_pos / len(picks)
    for stock in picks:
        order_target_value(stock, per_stock_value)
`;
    }

    if (state.codeTab === "qmt") {
      return `# -*- coding: utf-8 -*-
"""
《李大霄投资战略（第三版）》迅投 QMT / Backtrader 量化实盘框架模板
核心特征：零杠杆 + 黑五类硬过滤 + 四大风向标逆向仓位控制 + 少交易低换手
"""
import backtrader as bt
import numpy as np

class LiDaxiaoValueStrategy(bt.Strategy):
    params = dict(
        fast_ma=20,
        slow_ma=90,
        min_pos=${(p.minPos / 100).toFixed(2)},       # 顶部淡泊防守仓位
        max_pos=${(p.maxPos / 100).toFixed(2)},       # 底部勇气进攻仓位
        rebalance_days=${p.rebalance === "annual" ? 240 : p.rebalance === "semi" ? 120 : p.rebalance === "quarterly" ? 60 : 20},  # 少交易调仓间隔
        fee_bps=${p.feeBps},
        use_timing=${p.useTiming ? "True" : "False"},
    )

    def __init__(self):
        self.sma_fast = bt.indicators.SimpleMovingAverage(self.data.close, period=self.p.fast_ma)
        self.sma_slow = bt.indicators.SimpleMovingAverage(self.data.close, period=self.p.slow_ma)
        self.bar_cnt = 0

    def calc_target_exposure(self):
        """以价格相对长均线偏离度近似衡量市场估值温度（逆向思维：越超跌越勇敢，越狂热越淡泊）"""
        if not self.p.use_timing:
            return self.p.max_pos
        bias = (self.data.close[0] - self.sma_slow[0]) / max(self.sma_slow[0], 1e-6)
        # 偏离 -20% -> 满仓 max_pos；偏离 +25% -> 降仓至 min_pos
        norm = np.clip((0.25 - bias) / 0.45, 0.0, 1.0)
        return float(self.p.min_pos + norm * (self.p.max_pos - self.p.min_pos))

    def next(self):
        self.bar_cnt += 1
        if self.bar_cnt % self.p.rebalance_days != 0:
            return  # 少交易纪律：非窗口期拒绝冲动频繁交易
        target_pct = self.calc_target_exposure()
        # 严格零杠杆约束：目标仓位恒 <= 0.98
        self.order_target_percent(target=min(0.98, target_pct))

if __name__ == "__main__":
    cerebro = bt.Cerebro()
    cerebro.broker.setcash(${p.initCapital * 10000}.0)
    cerebro.broker.setcommission(commission=${(p.feeBps / 10000).toFixed(4)})
    cerebro.addstrategy(LiDaxiaoValueStrategy)
    print("Backtrader / QMT 策略引擎就绪，载入本地日线 CSV 即可执行实盘回测。")
`;
    }

    return `# -*- coding: utf-8 -*-
"""
《李大霄投资战略（第三版）》本地 Python / Pandas 多因子选股与绩效评估脚本
可直接读取你从东方财富 / 同花顺 / Tushare 导出的股票 CSV，一键完成五维打分与“黑五类”排雷。
"""
import numpy as np
import pandas as pd

# ================= 量化参数（与当前页面同步） =================
W_VALUE = ${wV}
W_DIVIDEND = ${wD}
W_QUALITY = ${wQ}
BOND_YIELD = 2.0                # 十年期国债收益率 (%)
EXCLUDE_BLACK_FIVE = ${p.excludeBlack5 ? "True" : "False"}
MIN_POS, MAX_POS = ${(p.minPos / 100).toFixed(2)}, ${(p.maxPos / 100).toFixed(2)}

def calc_target_position(barometer_score: float) -> float:
    """将四大风向标评分 (-100..+100) 映射为动态目标仓位"""
    if not ${p.useTiming ? "True" : "False"}:
        return MAX_POS
    norm = np.clip((barometer_score + 100.0) / 200.0, 0.0, 1.0)
    return float(MIN_POS + norm * (MAX_POS - MIN_POS))

def screen_good_stocks(csv_path: str, top_n: int = 15) -> pd.DataFrame:
    df = pd.read_csv(csv_path)
    # 要求列：code, name, pe, pb, dividend_yield, roe, is_st, is_reduce
    df["erp_spread"] = df["dividend_yield"] - BOND_YIELD
    df["black_five_flag"] = (
        (df["pe"] <= 0) | (df["pe"] > 50) | (df["pb"] > 6.5) |
        (df.get("is_st", False) == True) | (df.get("is_reduce", False) == True)
    )

    if EXCLUDE_BLACK_FIVE:
        df = df[~df["black_five_flag"]].copy()

    z = lambda s: (s - s.mean()) / (s.std() + 1e-9)
    df["score_val"] = 0.65 * z(1.0 / df["pe"].clip(lower=1)) + 0.35 * z(1.0 / df["pb"].clip(lower=0.2))
    df["score_div"] = z(df["erp_spread"])
    df["score_qua"] = z(df.get("roe", pd.Series(10.0, index=df.index)))

    df["ldx_quant_score"] = (
        W_VALUE * df["score_val"] + W_DIVIDEND * df["score_div"] + W_QUALITY * df["score_qua"]
    )
    return df.sort_values("ldx_quant_score", ascending=False).head(top_n)

def calc_performance_metrics(nav_series: pd.Series, rf_annual: float = 0.025, periods_per_year: int = 4):
    """计算机构级核心量化指标：CAGR、年化波动率、夏普、最大回撤、卡玛比率"""
    rets = nav_series.pct_change().dropna()
    years = len(rets) / periods_per_year
    cagr = (nav_series.iloc[-1] / nav_series.iloc[0]) ** (1.0 / years) - 1.0
    vol = rets.std() * np.sqrt(periods_per_year)
    sharpe = (cagr - rf_annual) / (vol + 1e-9)
    drawdown = nav_series / nav_series.cummax() - 1.0
    mdd = drawdown.min()
    calmar = cagr / (abs(mdd) + 1e-9)
    return {
        "CAGR": f"{cagr:.2%}",
        "AnnVol": f"{vol:.2%}",
        "Sharpe": round(sharpe, 2),
        "MaxDrawdown": f"{mdd:.2%}",
        "Calmar": round(calmar, 2),
    }

if __name__ == "__main__":
    print("当前目标权益仓位（假设风向标=+70底部区）:", f"{calc_target_position(70):.0%}")
    # 示例：result = screen_good_stocks("李氏选股批量导入模板.csv", top_n=10)
    # print(result[["code", "name", "pe", "pb", "dividend_yield", "ldx_quant_score"]])
`;
  }

  /* =========================================================
     5. 页面整体刷新与交互绑定
     ========================================================= */
  function renderPresets() {
    const wrap = document.getElementById("quantPresets");
    const desc = document.getElementById("quantPresetDesc");

    wrap.innerHTML = QDATA.quantPresets
      .map(
        (pr) => `
        <button type="button" class="q-preset-btn ${state.activePreset === pr.id ? "active" : ""}" data-qp="${pr.id}">
          <span>${pr.tag}</span>
          <strong>${pr.name}</strong>
        </button>
      `
      )
      .join("");

    const active = QDATA.quantPresets.find((pr) => pr.id === state.activePreset);
    desc.innerHTML = active
      ? `<strong>当前量化策略模板（${active.name}）：</strong>${active.desc}`
      : "<strong>自定义量化实验模式：</strong>已按你手动调整的因子权重、择时仓位与风控参数完成全周期回测。";

    wrap.querySelectorAll(".q-preset-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const pr = QDATA.quantPresets.find((x) => x.id === btn.dataset.qp);
        state.activePreset = pr.id;
        state.params = { ...pr.params };
        syncInputs();
        renderPresets();
        refreshAll();
      });
    });
  }

  function syncInputs() {
    const p = state.params;
    document.getElementById("qStartYear").value = p.startYear;
    document.getElementById("qEndYear").value = p.endYear;
    document.getElementById("qInitCap").value = p.initCapital;
    document.getElementById("qWVal").value = p.wValue;
    document.getElementById("qWDiv").value = p.wDividend;
    document.getElementById("qWQua").value = p.wQuality;
    document.getElementById("qUseTiming").checked = p.useTiming;
    document.getElementById("qMinPos").value = p.minPos;
    document.getElementById("qMaxPos").value = p.maxPos;
    document.getElementById("qRebalance").value = p.rebalance;
    document.getElementById("qFeeBps").value = p.feeBps;
    document.getElementById("qLeverage").value = p.leverage;
    document.getElementById("qReinvestDiv").checked = p.reinvestDiv;
    document.getElementById("qExcludeBlack5").checked = p.excludeBlack5;

    const wSum = Math.max(1, p.wValue + p.wDividend + p.wQuality);
    document.getElementById("qInitCapVal").textContent = `${p.initCapital} 万元`;
    document.getElementById("qWValText").textContent = `${Math.round((p.wValue / wSum) * 100)}%`;
    document.getElementById("qWDivText").textContent = `${Math.round((p.wDividend / wSum) * 100)}%`;
    document.getElementById("qWQuaText").textContent = `${Math.round((p.wQuality / wSum) * 100)}%`;
    document.getElementById("qLeverageVal").textContent = p.leverage === 1 ? "1.0x（零杠杆）" : `${p.leverage.toFixed(2)}x（高危）`;
    document.getElementById("timingRangeWrap").style.opacity = p.useTiming ? "1" : "0.45";
  }

  function refreshAll() {
    const res = runBacktest(state.params);
    state.lastResult = res;
    const m = res.metrics;

    // 8 格量化绩效 KPI
    const pct = (v) => `${v >= 0 ? "+" : ""}${(v * 100).toFixed(1)}%`;
    document.getElementById("quantKpiGrid").innerHTML = `
      <div class="q-kpi">
        <span class="q-kpi-label">策略累计总收益</span>
        <strong class="q-kpi-val ${m.totalReturn >= 0 ? "accent-red" : "accent-green"}">${pct(m.totalReturn)}</strong>
        <span class="q-kpi-sub">期末 ${m.endMoney.toFixed(1)} 万 (基准 ${m.benchEndMoney.toFixed(1)} 万)</span>
      </div>
      <div class="q-kpi">
        <span class="q-kpi-label">年化复合收益 (CAGR)</span>
        <strong class="q-kpi-val ${m.cagr >= 0 ? "accent-red" : "accent-green"}">${pct(m.cagr)}</strong>
        <span class="q-kpi-sub">基准年化 ${pct(m.benchCagr)}</span>
      </div>
      <div class="q-kpi">
        <span class="q-kpi-label">年化超额 Alpha</span>
        <strong class="q-kpi-val ${m.alpha >= 0 ? "accent-red" : "accent-green"}">${pct(m.alpha)}</strong>
        <span class="q-kpi-sub">季度跑赢胜率 ${m.winRate.toFixed(0)}%</span>
      </div>
      <div class="q-kpi">
        <span class="q-kpi-label">最大回撤 (MDD)</span>
        <strong class="q-kpi-val accent-green">${(m.maxDD * 100).toFixed(1)}%</strong>
        <span class="q-kpi-sub">基准回撤 ${(m.benchMaxDD * 100).toFixed(1)}%</span>
      </div>
      <div class="q-kpi">
        <span class="q-kpi-label">夏普比率 (Sharpe)</span>
        <strong class="q-kpi-val accent-gold">${m.sharpe.toFixed(2)}</strong>
        <span class="q-kpi-sub">索提诺比率 ${m.sortino.toFixed(2)}</span>
      </div>
      <div class="q-kpi">
        <span class="q-kpi-label">卡玛比率 (Calmar)</span>
        <strong class="q-kpi-val">${m.calmar.toFixed(2)}</strong>
        <span class="q-kpi-sub">年化波动率 ${(m.annVol * 100).toFixed(1)}%</span>
      </div>
      <div class="q-kpi">
        <span class="q-kpi-label">“黑五类”反面对照</span>
        <strong class="q-kpi-val accent-green">${pct(m.black5TotalReturn)}</strong>
        <span class="q-kpi-sub">同期高估绩差池累计表现</span>
      </div>
      <div class="q-kpi">
        <span class="q-kpi-label">累计交易摩擦损耗</span>
        <strong class="q-kpi-val">${m.totalFeeCost.toFixed(1)} 万</strong>
        <span class="q-kpi-sub">调仓频率：${document.getElementById("qRebalance").selectedOptions[0].text.slice(0, 4)}</span>
      </div>
    `;

    // 量化策略诊断条
    const diag = document.getElementById("quantDiagBanner");
    if (m.marginCalled) {
      diag.className = "quant-diag-banner danger";
      diag.innerHTML = `⛔ <strong>历史回测触发强平爆仓（${m.marginCallPeriod}）！</strong>在 ${state.params.leverage.toFixed(2)}x 杠杆叠加极端熊市波动下，策略净值跌穿维持担保比例被强制平仓——量化铁证：<strong>“杠杆是A股一切悲剧的根源”</strong>。`;
    } else if (!state.params.excludeBlack5 || state.params.leverage > 1) {
      diag.className = "quant-diag-banner danger";
      diag.innerHTML = `⚠ <strong>风控偏离提示：</strong>当前参数包含${state.params.leverage > 1 ? ` ${state.params.leverage.toFixed(2)}x 杠杆` : ""}${!state.params.excludeBlack5 ? " 未剔除黑五类暴露" : ""}，导致最大回撤扩大至 <strong>${(m.maxDD * 100).toFixed(1)}%</strong>。建议恢复零杠杆与黑五类硬过滤。`;
    } else {
      diag.className = "quant-diag-banner";
      diag.innerHTML = `✅ <strong>李氏量化诊断：</strong>在 ${state.params.startYear}—${state.params.endYear}（${m.years.toFixed(0)}年）跨牛熊回测中，策略以 <strong>${(m.maxDD * 100).toFixed(1)}%</strong> 的显著更低回撤（基准 ${(m.benchMaxDD * 100).toFixed(1)}%）斩获 <strong>${pct(m.cagr)}</strong> 年化复合回报，夏普比率达 <strong>${m.sharpe.toFixed(2)}</strong>，跑赢基准 <strong>${pct(m.alpha)}/年</strong>。`;
    }

    document.getElementById("navChartSubtitle").textContent = `${state.params.startYear}—${state.params.endYear} ｜ ${state.logScale ? "对数刻度 (Log)" : "线性刻度"} ｜ 初始净值 = 1.00`;
    renderEquityChart(document.getElementById("equitySvgContainer"), res);
    renderDrawdownAndPosChart(document.getElementById("drawdownSvgContainer"), res);
    renderAnnualChart(document.getElementById("annualChartContainer"), res.annual);

    // 年度明细表
    const winYears = res.annual.filter((a) => a.alpha > 0).length;
    document.getElementById("annualWinBadge").textContent = `年度跑赢基准 ${winYears}/${res.annual.length} 年 (${Math.round((winYears / Math.max(1, res.annual.length)) * 100)}%)`;

    const fmt = (v) => `<span class="${v >= 0 ? "val-pos" : "val-neg"}">${v >= 0 ? "+" : ""}${v.toFixed(1)}%</span>`;
    document.getElementById("annualTableBody").innerHTML = res.annual
      .map(
        (a) => `
        <tr>
          <td><strong>${a.year}</strong></td>
          <td>${fmt(a.strat)}</td>
          <td>${fmt(a.bench)}</td>
          <td>${fmt(a.alpha)}</td>
          <td>${fmt(a.black5)}</td>
          <td>${a.avgPos.toFixed(0)}%</td>
        </tr>
      `
      )
      .join("");

    runMonteCarlo();
    document.getElementById("quantCodeOutput").textContent = generatePythonCode();
  }

  function exportNavCsv() {
    if (!state.lastResult) return;
    const rows = [["季度", "策略净值", "基准净值", "黑五类净值", "策略回撤(%)", "基准回撤(%)", "目标仓位(%)", "四大风向标评分", "历史节点"]];
    state.lastResult.rows.forEach((r) => {
      rows.push([
        r.period,
        r.stratNav.toFixed(4),
        r.benchNav.toFixed(4),
        r.black5Nav.toFixed(4),
        r.stratDD.toFixed(2),
        r.benchDD.toFixed(2),
        r.pos.toFixed(1),
        r.barometer,
        r.eventTag || ""
      ]);
    });
    const csv = "\uFEFF" + rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `李氏价值量化回测_${state.params.startYear}-${state.params.endYear}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  function init() {
    // 年份下拉填充
    const years = Array.from(new Set(QDATA.periods.map((d) => d.year)));
    const startSel = document.getElementById("qStartYear");
    const endSel = document.getElementById("qEndYear");
    years.forEach((y) => {
      startSel.appendChild(new Option(`${y} 年`, y));
      endSel.appendChild(new Option(`${y} 年`, y));
    });

    const onParamChange = () => {
      state.activePreset = null;
      state.params = {
        startYear: Number(document.getElementById("qStartYear").value),
        endYear: Number(document.getElementById("qEndYear").value),
        initCapital: Number(document.getElementById("qInitCap").value),
        wValue: Number(document.getElementById("qWVal").value),
        wDividend: Number(document.getElementById("qWDiv").value),
        wQuality: Number(document.getElementById("qWQua").value),
        useTiming: document.getElementById("qUseTiming").checked,
        minPos: Number(document.getElementById("qMinPos").value),
        maxPos: Number(document.getElementById("qMaxPos").value),
        rebalance: document.getElementById("qRebalance").value,
        feeBps: Number(document.getElementById("qFeeBps").value),
        leverage: Number(document.getElementById("qLeverage").value),
        reinvestDiv: document.getElementById("qReinvestDiv").checked,
        excludeBlack5: document.getElementById("qExcludeBlack5").checked
      };
      syncInputs();
      renderPresets();
      refreshAll();
    };

    [
      "qStartYear", "qEndYear", "qInitCap", "qWVal", "qWDiv", "qWQua",
      "qUseTiming", "qMinPos", "qMaxPos", "qRebalance", "qFeeBps",
      "qLeverage", "qReinvestDiv", "qExcludeBlack5"
    ].forEach((id) => {
      const node = document.getElementById(id);
      node.addEventListener("input", onParamChange);
      node.addEventListener("change", onParamChange);
    });

    // 线性 / 对数刻度切换
    const linBtn = document.getElementById("scaleLinearBtn");
    const logBtn = document.getElementById("scaleLogBtn");
    linBtn.addEventListener("click", () => {
      state.logScale = false;
      linBtn.classList.add("active");
      logBtn.classList.remove("active");
      if (state.lastResult) {
        document.getElementById("navChartSubtitle").textContent = `${state.params.startYear}—${state.params.endYear} ｜ 线性刻度 ｜ 初始净值 = 1.00`;
        renderEquityChart(document.getElementById("equitySvgContainer"), state.lastResult);
      }
    });
    logBtn.addEventListener("click", () => {
      state.logScale = true;
      logBtn.classList.add("active");
      linBtn.classList.remove("active");
      if (state.lastResult) {
        document.getElementById("navChartSubtitle").textContent = `${state.params.startYear}—${state.params.endYear} ｜ 对数刻度 (Log) ｜ 初始净值 = 1.00`;
        renderEquityChart(document.getElementById("equitySvgContainer"), state.lastResult);
      }
    });

    document.getElementById("exportNavCsvBtn").addEventListener("click", exportNavCsv);
    document.getElementById("runMonteCarloBtn").addEventListener("click", runMonteCarlo);

    // 代码标签切换、复制与下载
    document.querySelectorAll("[data-codetab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll("[data-codetab]").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        state.codeTab = btn.dataset.codetab;
        document.getElementById("quantCodeOutput").textContent = generatePythonCode();
      });
    });

    const copyBtn = document.getElementById("copyCodeBtn");
    copyBtn.addEventListener("click", async () => {
      const code = document.getElementById("quantCodeOutput").textContent;
      try {
        await navigator.clipboard.writeText(code);
        copyBtn.textContent = "✓ 已复制代码";
        setTimeout(() => (copyBtn.textContent = "📋 复制代码"), 1800);
      } catch (_) {
        copyBtn.textContent = "请手动全选复制";
      }
    });

    document.getElementById("downloadPyBtn").addEventListener("click", () => {
      const code = document.getElementById("quantCodeOutput").textContent;
      const blob = new Blob([code], { type: "text/x-python;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download =
        state.codeTab === "joinquant"
          ? "li_daxiao_v3_joinquant_strategy.py"
          : state.codeTab === "qmt"
          ? "li_daxiao_v3_qmt_backtrader.py"
          : "li_daxiao_v3_pandas_quant.py";
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    });

    // ================= 全站实时联动信号中枢 & 快照库 =================
    const SNAP_KEY = "ldx_v3_quant_snapshots";
    let snapshots = [];

    function loadLocalSnaps() {
      try {
        const raw = localStorage.getItem(SNAP_KEY);
        return raw ? JSON.parse(raw) : [];
      } catch (_) {
        return [];
      }
    }

    async function persistSnapshots(nextList) {
      snapshots = nextList.slice(0, 20);
      try { localStorage.setItem(SNAP_KEY, JSON.stringify(snapshots)); } catch (_) {}
      if (window.DYNAMIC_APP && window.DYNAMIC_APP.isServerOnline()) {
        await window.DYNAMIC_APP.syncState({ backtestSnapshots: snapshots });
      }
      renderSnapshots();
    }

    function renderSnapshots() {
      const box = document.getElementById("snapshotListBox");
      const badge = document.getElementById("snapshotCountBadge");
      if (!box || !badge) return;
      badge.textContent = `${snapshots.length} 个已存方案`;

      if (!snapshots.length) {
        box.innerHTML = `<div style="color:var(--ink-muted);font-size:13px;">暂无已保存方案：点击顶部「💾 保存当前回测快照」或在全球大屏点击同步，即可跨方案横向对比。</div>`;
        return;
      }

      box.innerHTML = snapshots
        .map(
          (s) => `
          <div class="snap-item">
            <div class="snap-head">
              <strong>${s.name}</strong>
              <span style="font-size:11px;color:var(--ink-muted);white-space:nowrap;">${s.createdAt || ""}</span>
            </div>
            <div style="color:var(--ink-secondary);">${s.summary || ""}</div>
            <div class="snap-actions">
              ${s.params ? `<button type="button" class="btn-mini btn-load-snap" data-sid="${s.id}">载入此参数</button>` : ""}
              <button type="button" class="btn-mini btn-del-snap" data-sid="${s.id}">删除</button>
            </div>
          </div>
        `
        )
        .join("");

      box.querySelectorAll(".btn-load-snap").forEach((btn) => {
        btn.addEventListener("click", () => {
          const found = snapshots.find((x) => x.id === btn.dataset.sid);
          if (found && found.params) {
            state.activePreset = null;
            state.params = { ...found.params };
            syncInputs();
            renderPresets();
            refreshAll();
          }
        });
      });

      box.querySelectorAll(".btn-del-snap").forEach((btn) => {
        btn.addEventListener("click", () => {
          persistSnapshots(snapshots.filter((x) => x.id !== btn.dataset.sid));
        });
      });
    }

    document.getElementById("saveSnapshotBtn").addEventListener("click", () => {
      if (!state.lastResult) return;
      const m = state.lastResult.metrics;
      const snap = {
        id: `bt_${Date.now()}`,
        type: "backtest",
        name: `李氏策略 (${state.params.startYear}-${state.params.endYear}) · CAGR ${(m.cagr * 100).toFixed(1)}%`,
        createdAt: new Date().toLocaleString("zh-CN", { hour12: false }).slice(5, 16),
        summary: `夏普 ${m.sharpe.toFixed(2)} ｜ 最大回撤 ${(m.maxDD * 100).toFixed(1)}% ｜ 超额Alpha ${(m.alpha * 100).toFixed(1)}% ｜ 杠杆 ${state.params.leverage}x`,
        params: { ...state.params }
      };
      persistSnapshots([snap, ...snapshots]);
    });

    async function loadCrossModuleQuantHub() {
      const sigEl = document.getElementById("liveSignalSummary");
      const glEl = document.getElementById("globalPlanSyncBox");

      let shPrice = 3342;
      let pfCount = 4;
      snapshots = loadLocalSnaps();

      if (window.DYNAMIC_APP && window.DYNAMIC_APP.ready) {
        const { online } = await window.DYNAMIC_APP.ready;
        if (online) {
          const [liveM, srvState] = await Promise.all([
            window.DYNAMIC_APP.fetchMarketLive(false),
            window.DYNAMIC_APP.fetchServerState()
          ]);
          if (liveM && Array.isArray(liveM.indices)) {
            const sh = liveM.indices.find((x) => x.key === "sh000001");
            if (sh && sh.price > 0) shPrice = sh.price;
          }
          if (srvState) {
            if (Array.isArray(srvState.portfolio)) pfCount = srvState.portfolio.length;
            if (Array.isArray(srvState.backtestSnapshots) && srvState.backtestSnapshots.length) {
              snapshots = srvState.backtestSnapshots;
            }
          }
        }
      }

      // 根据当前上证点位与设定仓位上下限，生成今日实盘目标仓位信号
      const baroEst = shPrice <= 2850 ? 85 : shPrice <= 3150 ? 55 : shPrice <= 3550 ? 25 : shPrice <= 4200 ? -25 : -75;
      const norm = (baroEst + 100) / 200;
      const tgtPos = Math.round(state.params.minPos + norm * (state.params.maxPos - state.params.minPos));
      const cashSafe = 100 - tgtPos;

      sigEl.innerHTML = `
        上证参考 <strong>${shPrice.toFixed(1)} 点</strong> ｜ 已联动选股工作台 <strong>${pfCount} 只</strong>持仓：
        <div class="lqh-pills">
          <span class="lqh-pill">建议权益仓位 <strong class="accent-red">${tgtPos}%</strong></span>
          <span class="lqh-pill">国债/存款安全垫 <strong>${cashSafe}%</strong></span>
          <span class="lqh-pill">风控红线 <strong>零杠杆 · 剔黑五类</strong></span>
        </div>
      `;

      // 读取全球股市大屏同步来的量化方案
      let gPlan = null;
      try {
        const raw = localStorage.getItem("ldx_v3_global_quant_plan");
        if (raw) gPlan = JSON.parse(raw);
      } catch (_) {}
      if (!gPlan) {
        const gSnap = snapshots.find((s) => s.type === "global_quant" && s.plan);
        if (gSnap) gPlan = gSnap.plan;
      }

      if (gPlan && Array.isArray(gPlan.picks) && gPlan.picks.length) {
        glEl.innerHTML = `
          来自全球大屏（加权PE <strong>${gPlan.weightedPe}x</strong> · 股息率 <strong class="accent-red">${gPlan.weightedDiv}%</strong> · 预计年收息 <strong>${gPlan.estAnnualDiv}万</strong>）：
          <div class="lqh-pills">
            ${gPlan.picks.slice(0, 5).map((p) => `<span class="lqh-pill">${p.flag || ""} ${p.name} <strong>${p.weightPct}%</strong></span>`).join("")}
          </div>
        `;
      } else {
        glEl.innerHTML = `尚未同步全球方案。前往 <a href="global.html#global-quant-section" style="color:var(--accent-red);font-weight:600;">全球股市大屏 · 模块 04</a> 调整全球因子权重即可自动联动至此！`;
      }

      renderSnapshots();
    }

    // ================= 模块 02：真实本地历史 K 线 CSV 实盘量化回测引擎 =================
    let currentKlineData = [];

    function generateSampleKline() {
      // 生成约 480 个交易日（约2年）逼真的先深蹲筑底后高股息反转日线序列
      const rows = [];
      let price = 3650;
      const start = new Date("2023-01-03");
      for (let i = 0; i < 480; i++) {
        const d = new Date(start.getTime() + i * 86400000 * 1.45);
        const dateStr = d.toISOString().slice(0, 10);
        // 模拟 2023 下行 -> 2024初深蹲 -> 2024红利与政策反转走势
        let drift = i < 240 ? -0.0006 : i < 310 ? -0.0014 : 0.0019;
        const cyc = Math.sin(i * 0.07) * 0.0055 + Math.cos(i * 0.19) * 0.004;
        price = Math.max(2450, price * (1 + drift + cyc));
        rows.push({ date: dateStr, close: Number(price.toFixed(2)) });
      }
      return rows;
    }

    function parseKlineText(text) {
      const clean = text.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n").trim();
      if (!clean) return [];
      const lines = clean.split("\n").map((l) => l.trim()).filter(Boolean);
      if (lines.length < 15) return [];

      const sep = lines[0].includes("\t") ? "\t" : lines[0].includes(";") ? ";" : ",";
      const hdr = lines[0].split(sep).map((h) => h.replace(/"/g, "").trim().toLowerCase());
      let dateIdx = hdr.findIndex((h) => h.includes("日期") || h.includes("date") || h.includes("time"));
      let closeIdx = hdr.findIndex((h) => h.includes("收盘") || h.includes("close") || h.includes("净值") || h.includes("price"));
      let startRow = 1;

      if (dateIdx === -1 && closeIdx === -1) {
        dateIdx = 0;
        closeIdx = 1;
        startRow = isNaN(parseFloat(lines[0].split(sep)[1])) ? 1 : 0;
      } else {
        if (dateIdx === -1) dateIdx = 0;
        if (closeIdx === -1) closeIdx = 1;
      }

      const out = [];
      for (let i = startRow; i < lines.length; i++) {
        const cols = lines[i].split(sep).map((c) => c.replace(/"/g, "").trim());
        const dt = cols[dateIdx];
        const px = parseFloat(String(cols[closeIdx] || "").replace(/,/g, ""));
        if (dt && Number.isFinite(px) && px > 0) {
          out.push({ date: dt, close: px });
        }
      }
      // 若日期为倒序，自动转为正序
      if (out.length >= 2 && out[0].date > out[out.length - 1].date) {
        out.reverse();
      }
      return out;
    }

    function runKlineBacktest(label = "沪深300高股息仿真日线") {
      if (currentKlineData.length < 20) return;
      const mode = document.getElementById("klineStrategySel").value;
      const fastN = Math.max(5, Number(document.getElementById("klineFastMa").value) || 20);
      const slowN = Math.max(fastN + 5, Number(document.getElementById("klineSlowMa").value) || 90);
      const feeRate = Math.max(0, state.params.feeBps) / 10000;
      const rfDaily = 0.022 / 252;

      const closes = currentKlineData.map((r) => r.close);
      const n = closes.length;
      const sma = (idx, win) => {
        const start = Math.max(0, idx - win + 1);
        let s = 0;
        for (let k = start; k <= idx; k++) s += closes[k];
        return s / (idx - start + 1);
      };

      const stratNav = [1.0];
      const bhNav = [1.0];
      let prevPos = 0.6;
      let trades = 0;
      let peakStrat = 1.0;
      let peakBh = 1.0;
      let mddStrat = 0;
      let mddBh = 0;
      let rollingHigh = closes[0];
      const dailyRets = [];

      for (let i = 1; i < n; i++) {
        // 无未来函数：使用前一日 i-1 指标决定今日目标仓位
        const prevClose = closes[i - 1];
        rollingHigh = Math.max(rollingHigh, prevClose);
        const fastVal = sma(i - 1, fastN);
        const slowVal = sma(i - 1, slowN);

        let targetPos = prevPos;
        if (mode === "contrarian") {
          const bias = (prevClose - slowVal) / Math.max(1e-6, slowVal);
          // 李氏逆向：价格低于长均线越深越勇敢加仓，显著高于长均线逐步淡泊降仓
          targetPos = Math.max(0.25, Math.min(0.95, 0.6 - bias * 2.2));
        } else if (mode === "ma_cross") {
          targetPos = fastVal >= slowVal ? 0.92 : 0.2;
        } else {
          const ddFromHigh = (prevClose - rollingHigh) / rollingHigh;
          targetPos = ddFromHigh <= -0.15 ? 0.95 : ddFromHigh <= -0.08 ? 0.72 : 0.45;
        }

        const posDelta = Math.abs(targetPos - prevPos);
        if (posDelta >= 0.08) trades++;
        const dayAssetRet = (closes[i] - prevClose) / prevClose;
        const dayStratRet = targetPos * dayAssetRet + (1 - targetPos) * rfDaily - posDelta * feeRate * 2;

        const nextS = stratNav[i - 1] * (1 + dayStratRet);
        const nextB = closes[i] / closes[0];
        stratNav.push(nextS);
        bhNav.push(nextB);
        dailyRets.push(dayStratRet);

        peakStrat = Math.max(peakStrat, nextS);
        peakBh = Math.max(peakBh, nextB);
        mddStrat = Math.min(mddStrat, (nextS - peakStrat) / peakStrat);
        mddBh = Math.min(mddBh, (nextB - peakBh) / peakBh);
        prevPos = targetPos;
      }

      const endS = stratNav[n - 1];
      const endB = bhNav[n - 1];
      const years = Math.max(0.25, n / 252);
      const cagrS = Math.pow(endS, 1 / years) - 1;
      const meanR = dailyRets.reduce((a, b) => a + b, 0) / dailyRets.length;
      const stdR = Math.sqrt(dailyRets.reduce((s, r) => s + Math.pow(r - meanR, 2), 0) / dailyRets.length) || 0.0001;
      const sharpe = (cagrS - 0.022) / (stdR * Math.sqrt(252));

      document.getElementById("klineKpiGrid").innerHTML = `
        <div class="q-kpi"><span class="q-kpi-label">量化策略总收益</span><strong class="q-kpi-val ${endS >= 1 ? "accent-red" : "accent-green"}">${((endS - 1) * 100).toFixed(1)}%</strong><span class="q-kpi-sub">年化 ${(cagrS * 100).toFixed(1)}%</span></div>
        <div class="q-kpi"><span class="q-kpi-label">买入持有基准</span><strong class="q-kpi-val">${((endB - 1) * 100).toFixed(1)}%</strong><span class="q-kpi-sub">超额 ${((endS - endB) * 100).toFixed(1)}%</span></div>
        <div class="q-kpi"><span class="q-kpi-label">策略最大回撤</span><strong class="q-kpi-val accent-green">${(mddStrat * 100).toFixed(1)}%</strong><span class="q-kpi-sub">基准回撤 ${(mddBh * 100).toFixed(1)}%</span></div>
        <div class="q-kpi"><span class="q-kpi-label">年化夏普 / 调仓</span><strong class="q-kpi-val accent-gold">${sharpe.toFixed(2)}</strong><span class="q-kpi-sub">有效调仓 ${trades} 次</span></div>
      `;

      renderKlineChart(document.getElementById("klineChartContainer"), currentKlineData, stratNav, bhNav);
      document.getElementById("klineSummaryBanner").innerHTML = `<strong>实盘 K 线回测完成（${label} · ${n} 个交易日，${currentKlineData[0].date} 至 ${currentKlineData[n - 1].date}）：</strong>量化策略将最大回撤从基准的 <strong>${(mddBh * 100).toFixed(1)}%</strong> 优化至 <strong>${(mddStrat * 100).toFixed(1)}%</strong>，期末净值 <strong>${endS.toFixed(3)}x</strong>（基准 ${endB.toFixed(3)}x）。`;
    }

    function renderKlineChart(container, data, stratNav, bhNav) {
      const W = 680;
      const H = 250;
      const pad = { top: 22, right: 24, bottom: 30, left: 52 };
      const plotW = W - pad.left - pad.right;
      const plotH = H - pad.top - pad.bottom;

      const allV = [...stratNav, ...bhNav];
      const minV = Math.min(...allV) * 0.96;
      const maxV = Math.max(...allV) * 1.04;
      const n = data.length - 1;
      const xOf = (i) => pad.left + (i / Math.max(1, n)) * plotW;
      const yOf = (v) => pad.top + plotH - ((v - minV) / Math.max(0.01, maxV - minV)) * plotH;

      const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": "真实K线CSV回测净值曲线" });

      for (let i = 0; i <= 4; i++) {
        const v = minV + (i / 4) * (maxV - minV);
        const y = yOf(v);
        svg.appendChild(el("line", { x1: pad.left, y1: y, x2: W - pad.right, y2: y, stroke: "#e5dfd3" }));
        svg.appendChild(el("text", { x: pad.left - 8, y: y + 4, "text-anchor": "end", fill: "#7a808a", "font-size": "10", "font-family": "JetBrains Mono, monospace" }, v.toFixed(2)));
      }

      // 降采样步长确保大数据 CSV 渲染极速丝滑
      const step = Math.max(1, Math.floor(data.length / 180));
      const buildP = (arr) => {
        const pts = [];
        for (let i = 0; i < arr.length; i += step) pts.push(`${pts.length === 0 ? "M" : "L"} ${xOf(i).toFixed(1)} ${yOf(arr[i]).toFixed(1)}`);
        if ((arr.length - 1) % step !== 0) pts.push(`L ${xOf(n).toFixed(1)} ${yOf(arr[n]).toFixed(1)}`);
        return pts.join(" ");
      };

      svg.appendChild(el("path", { d: buildP(bhNav), fill: "none", stroke: "#6b7280", "stroke-width": "1.8", "stroke-dasharray": "4 3" }));
      svg.appendChild(el("path", { d: buildP(stratNav), fill: "none", stroke: "#b8292f", "stroke-width": "2.6" }));

      [0, Math.floor(n / 2), n].forEach((idx) => {
        svg.appendChild(el("text", { x: xOf(idx), y: H - 8, "text-anchor": idx === 0 ? "start" : idx === n ? "end" : "middle", fill: "#7a808a", "font-size": "10", "font-family": "JetBrains Mono, monospace" }, data[idx].date));
      });

      svg.appendChild(el("line", { x1: pad.left + 8, y1: 12, x2: pad.left + 26, y2: 12, stroke: "#b8292f", "stroke-width": "2.6" }));
      svg.appendChild(el("text", { x: pad.left + 32, y: 15, fill: "#17191c", "font-size": "11", "font-weight": "600" }, "实盘量化策略净值"));
      svg.appendChild(el("line", { x1: pad.left + 150, y1: 12, x2: pad.left + 168, y2: 12, stroke: "#6b7280", "stroke-width": "1.8", "stroke-dasharray": "4 3" }));
      svg.appendChild(el("text", { x: pad.left + 174, y: 15, fill: "#17191c", "font-size": "11", "font-weight": "600" }, "买入持有基准"));

      container.innerHTML = "";
      container.appendChild(svg);
    }

    function handleKlineFile(file) {
      if (!file) return;
      const reader = new FileReader();
      reader.onload = (e) => {
        const buf = e.target.result;
        let text = "";
        try { text = new TextDecoder("utf-8", { fatal: true }).decode(buf); }
        catch (_) { text = new TextDecoder("gb18030").decode(buf); }
        const parsed = parseKlineText(text);
        if (parsed.length >= 20) {
          currentKlineData = parsed;
          runKlineBacktest(file.name);
        } else {
          document.getElementById("klineSummaryBanner").textContent = "⚠ CSV 有效交易日不足 20 行，请确认包含「日期,收盘价」两列。";
        }
      };
      reader.readAsArrayBuffer(file);
    }

    // 绑定 K 线回测事件
    const kDz = document.getElementById("klineDropzone");
    const kFi = document.getElementById("klineFileInput");
    kDz.addEventListener("click", () => kFi.click());
    kDz.addEventListener("dragover", (e) => { e.preventDefault(); kDz.classList.add("drag-over"); });
    kDz.addEventListener("dragleave", () => kDz.classList.remove("drag-over"));
    kDz.addEventListener("drop", (e) => {
      e.preventDefault();
      kDz.classList.remove("drag-over");
      if (e.dataTransfer.files && e.dataTransfer.files[0]) handleKlineFile(e.dataTransfer.files[0]);
    });
    kFi.addEventListener("change", (e) => {
      if (e.target.files && e.target.files[0]) { handleKlineFile(e.target.files[0]); e.target.value = ""; }
    });

    ["klineStrategySel", "klineFastMa", "klineSlowMa"].forEach((id) => {
      document.getElementById(id).addEventListener("change", () => runKlineBacktest("当前 K 线数据"));
    });

    document.getElementById("loadSampleKlineBtn").addEventListener("click", () => {
      currentKlineData = generateSampleKline();
      runKlineBacktest("沪深300高股息仿真日线");
    });

    document.getElementById("runPasteKlineBtn").addEventListener("click", () => {
      const parsed = parseKlineText(document.getElementById("klinePasteInput").value);
      if (parsed.length >= 20) {
        currentKlineData = parsed;
        runKlineBacktest("手动粘贴行情");
      } else {
        document.getElementById("klineSummaryBanner").textContent = "⚠ 请至少粘贴 20 行「日期,收盘价」数据（可先点右上角载入仿真日线试跑）。";
      }
    });

    document.getElementById("downloadKlineTplBtn").addEventListener("click", () => {
      const sample = generateSampleKline().slice(0, 60);
      const csv = "\uFEFF日期,收盘价\n" + sample.map((r) => `${r.date},${r.close}`).join("\n");
      const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "历史K线实盘回测模板.csv";
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    });

    syncInputs();
    renderPresets();
    refreshAll();
    loadCrossModuleQuantHub();
    currentKlineData = generateSampleKline();
    runKlineBacktest("沪深300高股息仿真日线");
  }

  document.addEventListener("DOMContentLoaded", init);
})();
