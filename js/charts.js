// 自定义交互式 SVG 图表渲染引擎（零外部依赖，高清晰矢量排版）

window.CHARTS = (function () {
  const NS = "http://www.w3.org/2000/svg";

  function el(tag, attrs = {}, text = null) {
    const node = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) {
      node.setAttribute(k, v);
    }
    if (text !== null) node.textContent = text;
    return node;
  }

  // 1. 2007—2024 A股历史周期与经典点位曲线
  function renderCycleChart(container, series, milestones, activeId, filter, onSelect) {
    const W = 760;
    const H = 350;
    const pad = { top: 34, right: 34, bottom: 42, left: 54 };
    const plotW = W - pad.left - pad.right;
    const plotH = H - pad.top - pad.bottom;

    const minYear = 2006.8;
    const maxYear = 2025.1;
    const minVal = 1200;
    const maxVal = 6600;

    const xOf = (yr) => pad.left + ((yr - minYear) / (maxYear - minYear)) * plotW;
    const yOf = (val) => pad.top + plotH - ((val - minVal) / (maxVal - minVal)) * plotH;

    const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": "2007至2024年上证指数与李大霄经典点位曲线" });

    // Defs: 暖红渐变面积
    const defs = el("defs");
    const grad = el("linearGradient", { id: "cycleAreaGrad", x1: "0", y1: "0", x2: "0", y2: "1" });
    grad.appendChild(el("stop", { offset: "0%", "stop-color": "#b8292f", "stop-opacity": "0.18" }));
    grad.appendChild(el("stop", { offset: "100%", "stop-color": "#b8292f", "stop-opacity": "0.01" }));
    defs.appendChild(grad);
    svg.appendChild(defs);

    // 水平刻度线
    [2000, 3000, 4000, 5000, 6000].forEach((val) => {
      const y = yOf(val);
      const is3000 = val === 3000;
      svg.appendChild(
        el("line", {
          x1: pad.left,
          y1: y,
          x2: W - pad.right,
          y2: y,
          stroke: is3000 ? "#a97c24" : "#e5dfd3",
          "stroke-width": is3000 ? "1.3" : "1",
          "stroke-dasharray": is3000 ? "5 4" : "none"
        })
      );
      svg.appendChild(
        el(
          "text",
          {
            x: pad.left - 10,
            y: y + 4,
            "text-anchor": "end",
            fill: is3000 ? "#a97c24" : "#7a808a",
            "font-size": "11",
            "font-family": "JetBrains Mono, monospace",
            "font-weight": is3000 ? "600" : "400"
          },
          String(val)
        )
      );
      if (is3000) {
        svg.appendChild(
          el(
            "text",
            {
              x: W - pad.right - 4,
              y: y - 6,
              "text-anchor": "end",
              fill: "#a97c24",
              "font-size": "10.5",
              "font-weight": "600"
            },
            "3000点心理中轴"
          )
        );
      }
    });

    // 年份 X 轴刻度
    [2007, 2009, 2011, 2013, 2015, 2017, 2019, 2021, 2023, 2024].forEach((yr) => {
      const x = xOf(yr);
      svg.appendChild(el("line", { x1: x, y1: pad.top + plotH, x2: x, y2: pad.top + plotH + 5, stroke: "#cfc4b0" }));
      svg.appendChild(
        el(
          "text",
          {
            x,
            y: H - 14,
            "text-anchor": "middle",
            fill: "#7a808a",
            "font-size": "11",
            "font-family": "JetBrains Mono, monospace"
          },
          String(yr)
        )
      );
    });

    // 构建折线路径与面积路径
    const pts = series.map((d) => [xOf(d.year), yOf(d.value)]);
    const lineD = pts.map((p, i) => `${i === 0 ? "M" : "L"} ${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(" ");
    const areaD = `${lineD} L ${pts[pts.length - 1][0].toFixed(1)} ${(pad.top + plotH).toFixed(1)} L ${pts[0][0].toFixed(1)} ${(pad.top + plotH).toFixed(1)} Z`;

    svg.appendChild(el("path", { d: areaD, fill: "url(#cycleAreaGrad)" }));
    svg.appendChild(
      el("path", {
        d: lineD,
        fill: "none",
        stroke: "#2d323b",
        "stroke-width": "2.2",
        "stroke-linejoin": "round",
        "stroke-linecap": "round"
      })
    );

    // 定制每个里程碑标签偏移，确保视觉完全不重叠
    const labelOffsets = {
      m6124: { dx: 0, dy: -16, anchor: "middle", short: "6124 顶" },
      m1664: { dx: 0, dy: 20, anchor: "middle", short: "1664 融冰底" },
      m2132: { dx: -8, dy: -16, anchor: "middle", short: "2132 钻石底" },
      m1849: { dx: 4, dy: 20, anchor: "middle", short: "1849 大底" },
      m5178: { dx: 0, dy: -16, anchor: "middle", short: "5178 地球顶" },
      m2850: { dx: 18, dy: 20, anchor: "start", short: "2850 婴儿底" },
      m2440: { dx: 0, dy: 20, anchor: "middle", short: "2440 大国牛" },
      m2635: { dx: -22, dy: 22, anchor: "end", short: "2635 深蹲底" },
      m2689: { dx: 8, dy: -22, anchor: "end", short: "2689 新国九条" }
    };

    milestones.forEach((m) => {
      const cx = xOf(m.year);
      const cy = yOf(m.index);
      const isActive = m.id === activeId;
      const matchesFilter =
        filter === "all" ||
        (filter === "bottom" && m.type === "bottom") ||
        (filter === "top" && m.type === "top") ||
        (filter === "v3" && m.isThirdEditionHighlight);

      const color = m.isThirdEditionHighlight ? "#a97c24" : m.type === "top" ? "#1e6b52" : "#b8292f";
      const g = el("g", {
        style: `cursor:pointer; opacity:${matchesFilter ? 1 : 0.22}; transition:opacity 0.25s;`
      });

      if (isActive) {
        g.appendChild(el("circle", { cx, cy, r: "14", fill: color, opacity: "0.18" }));
        g.appendChild(
          el("line", {
            x1: cx,
            y1: cy + 8,
            x2: cx,
            y2: pad.top + plotH,
            stroke: color,
            "stroke-width": "1",
            "stroke-dasharray": "3 3",
            opacity: "0.6"
          })
        );
      }

      // 透明放大点击区
      g.appendChild(el("circle", { cx, cy, r: "16", fill: "transparent" }));
      g.appendChild(
        el("circle", {
          cx,
          cy,
          r: isActive ? "6.5" : "5",
          fill: isActive ? color : "#fffdf9",
          stroke: color,
          "stroke-width": isActive ? "3" : "2.4"
        })
      );

      const off = labelOffsets[m.id] || { dx: 0, dy: -14, anchor: "middle", short: String(m.index) };
      g.appendChild(
        el(
          "text",
          {
            x: cx + off.dx,
            y: cy + off.dy,
            "text-anchor": off.anchor,
            fill: isActive ? color : "#383d46",
            "font-size": isActive ? "12" : "10.8",
            "font-weight": isActive ? "700" : "600",
            "font-family": "Noto Sans SC, sans-serif"
          },
          off.short
        )
      );

      g.addEventListener("click", () => onSelect(m.id));
      svg.appendChild(g);
    });

    container.innerHTML = "";
    container.appendChild(svg);
  }

  // 2. 四大风向标半圆温度计仪表盘
  function renderBarometerGauge(container, score) {
    const W = 260;
    const H = 162;
    const cx = 130;
    const cy = 128;
    const r = 92;

    const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": `综合大势得分 ${score}` });

    const defs = el("defs");
    const grad = el("linearGradient", { id: "gaugeGrad", x1: "0%", y1: "0%", x2: "100%", y2: "0%" });
    grad.appendChild(el("stop", { offset: "0%", "stop-color": "#1e6b52" }));
    grad.appendChild(el("stop", { offset: "50%", "stop-color": "#d1a33d" }));
    grad.appendChild(el("stop", { offset: "100%", "stop-color": "#b8292f" }));
    defs.appendChild(grad);
    svg.appendChild(defs);

    // 背景轨道弧线 (180度 -> 0度)
    svg.appendChild(
      el("path", {
        d: `M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`,
        fill: "none",
        stroke: "#e5dfd3",
        "stroke-width": "16",
        "stroke-linecap": "round"
      })
    );

    svg.appendChild(
      el("path", {
        d: `M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`,
        fill: "none",
        stroke: "url(#gaugeGrad)",
        "stroke-width": "12",
        "stroke-linecap": "round",
        opacity: "0.9"
      })
    );

    // 极值标签
    svg.appendChild(el("text", { x: 22, y: 148, fill: "#1e6b52", "font-size": "10.5", "font-weight": "600" }, "泡沫淡泊"));
    svg.appendChild(el("text", { x: 130, y: 22, "text-anchor": "middle", fill: "#7a808a", "font-size": "10.5" }, "中性均衡"));
    svg.appendChild(el("text", { x: 238, y: 148, "text-anchor": "end", fill: "#b8292f", "font-size": "10.5", "font-weight": "600" }, "底部勇气"));

    // 指针 (-100 => 180deg, +100 => 0deg)
    const clamped = Math.max(-100, Math.min(100, score));
    const angleDeg = 180 - ((clamped + 100) / 200) * 180;
    const rad = (angleDeg * Math.PI) / 180;
    const nx = cx + (r - 16) * Math.cos(rad);
    const ny = cy - (r - 16) * Math.sin(rad);

    svg.appendChild(
      el("line", {
        x1: cx,
        y1: cy,
        x2: nx.toFixed(1),
        y2: ny.toFixed(1),
        stroke: "#17191c",
        "stroke-width": "3.2",
        "stroke-linecap": "round"
      })
    );
    svg.appendChild(el("circle", { cx, cy, r: "6.5", fill: "#17191c" }));
    svg.appendChild(el("circle", { cx, cy, r: "2.5", fill: "#fffdf9" }));

    const scoreColor = clamped >= 30 ? "#b8292f" : clamped <= -30 ? "#1e6b52" : "#a97c24";
    svg.appendChild(
      el(
        "text",
        {
          x: cx,
          y: 102,
          "text-anchor": "middle",
          fill: scoreColor,
          "font-size": "24",
          "font-weight": "700",
          "font-family": "JetBrains Mono, monospace"
        },
        `${clamped > 0 ? "+" : ""}${Math.round(clamped)}`
      )
    );

    container.innerHTML = "";
    container.appendChild(svg);
  }

  // 3. 四大风向标四维雷达图
  function renderBarometerRadar(container, barometers, values) {
    const W = 260;
    const H = 195;
    const cx = 130;
    const cy = 98;
    const maxR = 66;
    const angles = [-Math.PI / 2, 0, Math.PI / 2, Math.PI];

    const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": "四大风向标雷达图" });

    // 同心菱形网格
    [0.25, 0.5, 0.75, 1].forEach((ratio) => {
      const r = maxR * ratio;
      const pts = angles.map((a) => `${(cx + r * Math.cos(a)).toFixed(1)},${(cy + r * Math.sin(a)).toFixed(1)}`).join(" ");
      svg.appendChild(
        el("polygon", {
          points: pts,
          fill: "none",
          stroke: ratio === 0.5 ? "#cfc4b0" : "#e5dfd3",
          "stroke-width": ratio === 0.5 ? "1.3" : "1",
          "stroke-dasharray": ratio === 0.5 ? "3 3" : "none"
        })
      );
    });

    // 坐标轴与标签
    const labelPos = [
      { x: cx, y: 18, anchor: "middle" },
      { x: W - 12, y: cy + 4, anchor: "end" },
      { x: cx, y: H - 10, anchor: "middle" },
      { x: 12, y: cy + 4, anchor: "start" }
    ];

    angles.forEach((a, idx) => {
      svg.appendChild(
        el("line", {
          x1: cx,
          y1: cy,
          x2: (cx + maxR * Math.cos(a)).toFixed(1),
          y2: (cy + maxR * Math.sin(a)).toFixed(1),
          stroke: "#ded6c7"
        })
      );
      svg.appendChild(
        el(
          "text",
          {
            x: labelPos[idx].x,
            y: labelPos[idx].y,
            "text-anchor": labelPos[idx].anchor,
            fill: "#4e545e",
            "font-size": "11.5",
            "font-weight": "600"
          },
          barometers[idx].shortName
        )
      );
    });

    // 数值多边形 (-100..+100 映射为 0.14..1.0)
    const avg = barometers.reduce((acc, b) => acc + values[b.id], 0) / barometers.length;
    const fillCol = avg >= 20 ? "rgba(184, 41, 47, 0.22)" : avg <= -20 ? "rgba(30, 107, 82, 0.22)" : "rgba(169, 124, 36, 0.22)";
    const strokeCol = avg >= 20 ? "#b8292f" : avg <= -20 ? "#1e6b52" : "#a97c24";

    const polyPts = barometers.map((b, idx) => {
      const norm = 0.14 + ((values[b.id] + 100) / 200) * 0.86;
      const r = maxR * norm;
      const a = angles[idx];
      return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
    });

    svg.appendChild(
      el("polygon", {
        points: polyPts.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(" "),
        fill: fillCol,
        stroke: strokeCol,
        "stroke-width": "2.2"
      })
    );

    polyPts.forEach((p) => {
      svg.appendChild(el("circle", { cx: p[0].toFixed(1), cy: p[1].toFixed(1), r: "4", fill: strokeCol }));
    });

    container.innerHTML = "";
    container.appendChild(svg);
  }

  // 4. 投资风险金字塔（5层梯形）
  function renderRiskPyramid(container, layers, activeLevel, onSelect) {
    const W = 460;
    const H = 285;
    const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": "投资品种风险金字塔" });

    const topY = 12;
    const tierH = 50;
    const gap = 4;
    const cx = W / 2;

    // layers 按 level 5 (顶部) 到 level 1 (底部) 排列
    layers.forEach((layer, idx) => {
      const y1 = topY + idx * (tierH + gap);
      const y2 = y1 + tierH;
      const halfTop = 44 + idx * 36;
      const halfBot = 44 + (idx + 1) * 36 - 4;
      const isActive = layer.level === activeLevel;

      const g = el("g", { style: "cursor:pointer;" });
      const points = `${cx - halfTop},${y1} ${cx + halfTop},${y1} ${cx + halfBot},${y2} ${cx - halfBot},${y2}`;
      g.appendChild(
        el("polygon", {
          points,
          fill: layer.color,
          opacity: isActive ? "1" : "0.78",
          stroke: isActive ? "#17191c" : "#fffdf9",
          "stroke-width": isActive ? "2.6" : "1.5"
        })
      );

      // 层级文案
      const shortTitle = layer.name.split(" / ")[0];
      g.appendChild(
        el(
          "text",
          {
            x: cx,
            y: y1 + 23,
            "text-anchor": "middle",
            fill: "#fff",
            "font-size": idx === 0 ? "11.5" : "13",
            "font-weight": "700"
          },
          shortTitle
        )
      );
      g.appendChild(
        el(
          "text",
          {
            x: cx,
            y: y1 + 40,
            "text-anchor": "middle",
            fill: "rgba(255,255,255,0.88)",
            "font-size": "10.5"
          },
          `${layer.zone} · ${layer.risk}`
        )
      );

      g.addEventListener("click", () => onSelect(layer.level));
      svg.appendChild(g);
    });

    container.innerHTML = "";
    container.appendChild(svg);
  }

  // 5. 少交易复利 vs 高频交易/杠杆损耗 双曲线图
  function renderSimChart(container, simData) {
    const W = 680;
    const H = 285;
    const pad = { top: 28, right: 28, bottom: 38, left: 62 };
    const plotW = W - pad.left - pad.right;
    const plotH = H - pad.top - pad.bottom;

    const { years, steady, active, shockYear, wipedOutYear } = simData;
    const maxVal = Math.max(...steady, ...active, 15) * 1.12;

    const xOf = (yr) => pad.left + (yr / years) * plotW;
    const yOf = (val) => pad.top + plotH - (Math.max(0, val) / maxVal) * plotH;

    const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": "少交易价值复利与高频杠杆收益对比曲线" });

    // 水平网格
    const ticks = 4;
    for (let i = 0; i <= ticks; i++) {
      const val = (maxVal / ticks) * i;
      const y = yOf(val);
      svg.appendChild(el("line", { x1: pad.left, y1: y, x2: W - pad.right, y2: y, stroke: "#e5dfd3" }));
      svg.appendChild(
        el(
          "text",
          {
            x: pad.left - 10,
            y: y + 4,
            "text-anchor": "end",
            fill: "#7a808a",
            "font-size": "11",
            "font-family": "JetBrains Mono, monospace"
          },
          `${val.toFixed(0)}万`
        )
      );
    }

    // 熊市冲击垂直标记线
    if (shockYear <= years) {
      const sx = xOf(shockYear);
      svg.appendChild(
        el("line", {
          x1: sx,
          y1: pad.top,
          x2: sx,
          y2: pad.top + plotH,
          stroke: "#a97c24",
          "stroke-width": "1.4",
          "stroke-dasharray": "4 4"
        })
      );
      svg.appendChild(
        el(
          "text",
          {
            x: sx + 5,
            y: pad.top + 12,
            fill: "#a97c24",
            "font-size": "10.5",
            "font-weight": "600"
          },
          `第${shockYear}年极端熊市(-42%)`
        )
      );
    }

    // X 轴年份刻度
    const step = years > 20 ? 5 : years > 10 ? 3 : 2;
    for (let yr = 0; yr <= years; yr += step) {
      const x = xOf(yr);
      svg.appendChild(
        el(
          "text",
          {
            x,
            y: H - 12,
            "text-anchor": "middle",
            fill: "#7a808a",
            "font-size": "11",
            "font-family": "JetBrains Mono, monospace"
          },
          `第${yr}年`
        )
      );
    }

    // 路径绘制
    const toPath = (arr) => arr.map((v, i) => `${i === 0 ? "M" : "L"} ${xOf(i).toFixed(1)} ${yOf(v).toFixed(1)}`).join(" ");
    const steadyPath = toPath(steady);
    const activePath = toPath(active);

    // 价值派浅红面积
    svg.appendChild(
      el("path", {
        d: `${steadyPath} L ${xOf(years).toFixed(1)} ${(pad.top + plotH).toFixed(1)} L ${xOf(0).toFixed(1)} ${(pad.top + plotH).toFixed(1)} Z`,
        fill: "rgba(184, 41, 47, 0.1)"
      })
    );

    svg.appendChild(el("path", { d: steadyPath, fill: "none", stroke: "#b8292f", "stroke-width": "3", "stroke-linejoin": "round" }));
    svg.appendChild(
      el("path", {
        d: activePath,
        fill: "none",
        stroke: "#1e6b52",
        "stroke-width": "2.4",
        "stroke-dasharray": "6 4",
        "stroke-linejoin": "round"
      })
    );

    // 终点圆点
    svg.appendChild(el("circle", { cx: xOf(years), cy: yOf(steady[years]), r: "5", fill: "#b8292f" }));
    svg.appendChild(el("circle", { cx: xOf(years), cy: yOf(active[years]), r: "4.5", fill: "#1e6b52" }));

    // 爆仓标记
    if (wipedOutYear !== null) {
      const wx = xOf(wipedOutYear);
      const wy = yOf(0);
      svg.appendChild(el("circle", { cx: wx, cy: wy - 4, r: "6", fill: "#1e6b52" }));
      svg.appendChild(
        el(
          "text",
          {
            x: Math.min(wx + 8, W - 120),
            y: wy - 12,
            fill: "#1e6b52",
            "font-size": "11.5",
            "font-weight": "700"
          },
          "⚠ 杠杆强平爆仓归零"
        )
      );
    }

    // 图例
    svg.appendChild(el("line", { x1: pad.left + 8, y1: 14, x2: pad.left + 28, y2: 14, stroke: "#b8292f", "stroke-width": "3" }));
    svg.appendChild(el("text", { x: pad.left + 34, y: 18, fill: "#17191c", "font-size": "11.5", "font-weight": "600" }, "沉稳余钱·少交易价值派"));
    svg.appendChild(
      el("line", { x1: pad.left + 190, y1: 14, x2: pad.left + 210, y2: 14, stroke: "#1e6b52", "stroke-width": "2.4", "stroke-dasharray": "5 3" })
    );
    svg.appendChild(el("text", { x: pad.left + 216, y: 18, fill: "#17191c", "font-size": "11.5", "font-weight": "600" }, "冲动高频/杠杆交易派"));

    container.innerHTML = "";
    container.appendChild(svg);
  }

  // 6. 个人体检圆环得分
  function renderScoreRing(container, score) {
    const size = 160;
    const r = 64;
    const c = 2 * Math.PI * r;
    const offset = c * (1 - score / 100);
    const strokeCol = score >= 80 ? "#b8292f" : score >= 50 ? "#a97c24" : "#1e6b52";

    const svg = el("svg", { viewBox: `0 0 ${size} ${size}`, role: "img", "aria-label": `价值定力得分 ${score} 分` });
    svg.appendChild(el("circle", { cx: 80, cy: 80, r, fill: "none", stroke: "#e5dfd3", "stroke-width": "12" }));
    svg.appendChild(
      el("circle", {
        cx: 80,
        cy: 80,
        r,
        fill: "none",
        stroke: strokeCol,
        "stroke-width": "12",
        "stroke-linecap": "round",
        "stroke-dasharray": c.toFixed(2),
        "stroke-dashoffset": offset.toFixed(2),
        transform: "rotate(-90 80 80)",
        style: "transition: stroke-dashoffset 0.35s ease, stroke 0.35s ease;"
      })
    );
    svg.appendChild(
      el(
        "text",
        {
          x: 80,
          y: 84,
          "text-anchor": "middle",
          fill: strokeCol,
          "font-size": "34",
          "font-weight": "700",
          "font-family": "JetBrains Mono, monospace"
        },
        String(score)
      )
    );
    svg.appendChild(
      el(
        "text",
        {
          x: 80,
          y: 106,
          "text-anchor": "middle",
          fill: "#7a808a",
          "font-size": "11.5"
        },
        "满分 100 分"
      )
    );

    container.innerHTML = "";
    container.appendChild(svg);
  }

  return {
    renderCycleChart,
    renderBarometerGauge,
    renderBarometerRadar,
    renderRiskPyramid,
    renderSimChart,
    renderScoreRing
  };
})();
