// 《李大霄投资战略（第三版）》交互应用主逻辑

(function () {
  const DATA = window.BOOK_DATA;
  const CHARTS = window.CHARTS;

  const state = {
    activePillar: DATA.meta.pillars[0].id,
    activeMilestone: "m2689", // 默认高亮第三版重磅新增的 2024 新国九条与 2689 底部
    milestoneFilter: "all",
    timelineTimer: null,
    barometerPreset: "p2024",
    barometerValues: { ...DATA.barometerPresets.find((p) => p.id === "p2024").values },
    activePyramidLevel: 2, // 默认聚焦“低估蓝筹核心资产”
    activePartIndex: 0,
    chapterQuery: "",
    checkedIds: new Set(["c1", "c2", "c3"])
  };

  /* ================= Hero: 三大基石切换 ================= */
  function renderPillars() {
    const tabsEl = document.getElementById("pillarTabs");
    const detailEl = document.getElementById("pillarDetail");

    tabsEl.innerHTML = DATA.meta.pillars
      .map(
        (p) =>
          `<button class="pillar-tab ${p.id === state.activePillar ? "active" : ""}" data-pillar="${p.id}" role="tab" aria-selected="${p.id === state.activePillar}">${p.title}</button>`
      )
      .join("");

    const current = DATA.meta.pillars.find((p) => p.id === state.activePillar);
    detailEl.innerHTML = `
      <h3>${current.subtitle}</h3>
      <p>${current.desc}</p>
      <span class="pillar-rule">${current.rule}</span>
    `;

    tabsEl.querySelectorAll(".pillar-tab").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.activePillar = btn.dataset.pillar;
        renderPillars();
      });
    });
  }

  /* ================= Section 01: 2007-2024 大势曲线与档案卡 ================= */
  function getFilteredMilestones() {
    if (state.milestoneFilter === "bottom") return DATA.milestones.filter((m) => m.type === "bottom");
    if (state.milestoneFilter === "top") return DATA.milestones.filter((m) => m.type === "top");
    if (state.milestoneFilter === "v3") return DATA.milestones.filter((m) => m.isThirdEditionHighlight);
    return DATA.milestones;
  }

  function renderCycleSection() {
    const chartContainer = document.getElementById("cycleChartContainer");
    const stripEl = document.getElementById("milestoneStrip");
    const dossierEl = document.getElementById("milestoneDossier");

    CHARTS.renderCycleChart(
      chartContainer,
      DATA.shanghaiSeries,
      DATA.milestones,
      state.activeMilestone,
      state.milestoneFilter,
      (id) => {
        stopTimeline();
        state.activeMilestone = id;
        renderCycleSection();
      }
    );

    // 底部快速点位胶囊
    stripEl.innerHTML = DATA.milestones
      .map((m) => {
        const matches =
          state.milestoneFilter === "all" ||
          (state.milestoneFilter === "bottom" && m.type === "bottom") ||
          (state.milestoneFilter === "top" && m.type === "top") ||
          (state.milestoneFilter === "v3" && m.isThirdEditionHighlight);
        const cls = [
          "ms-pill",
          m.type === "top" ? "type-top" : "type-bottom",
          m.id === state.activeMilestone ? "active" : "",
          matches ? "" : "dimmed"
        ].join(" ");
        return `<button class="${cls}" data-ms="${m.id}">${m.index} · ${m.date.slice(0, 4)}</button>`;
      })
      .join("");

    stripEl.querySelectorAll(".ms-pill").forEach((btn) => {
      btn.addEventListener("click", () => {
        stopTimeline();
        state.activeMilestone = btn.dataset.ms;
        renderCycleSection();
      });
    });

    // 渲染右侧详卡
    const ms = DATA.milestones.find((m) => m.id === state.activeMilestone) || DATA.milestones[0];
    dossierEl.className = `card dossier-card ${ms.type === "top" ? "is-top" : ""}`;
    dossierEl.innerHTML = `
      <div class="dossier-top-meta">
        <span class="dossier-tag ${ms.type}">${ms.tag}</span>
        <span class="dossier-date">${ms.date}</span>
      </div>
      <div class="dossier-headline">
        <h3>${ms.name}</h3>
        <span class="dossier-index ${ms.type}">${ms.index}<small style="font-size:13px;margin-left:2px;">点</small></span>
      </div>
      <div class="dossier-quote">${ms.quote}</div>
      <div class="dossier-metrics">
        <div class="metric-box">
          <span>代表估值指标</span>
          <strong>${ms.pe}</strong>
        </div>
        <div class="metric-box">
          <span>市净率 / 股息参考</span>
          <strong>${ms.pb}</strong>
        </div>
      </div>
      <div class="emotion-bar-wrap">
        <div class="emotion-head">
          <span>当时市场情绪温度</span>
          <strong>${ms.emotionLabel}</strong>
        </div>
        <div class="emotion-track">
          <div class="emotion-thumb" style="left: ${ms.emotion}%"></div>
        </div>
      </div>
      <p class="dossier-summary">${ms.summary}</p>
      <ul class="dossier-reasons">
        ${ms.reasons.map((r) => `<li>${r}</li>`).join("")}
      </ul>
      <div class="dossier-lesson">
        <strong>战略启示：</strong>${ms.lesson}
      </div>
    `;
  }

  function stepMilestone(dir) {
    const list = getFilteredMilestones();
    if (!list.length) return;
    const idx = list.findIndex((m) => m.id === state.activeMilestone);
    const nextIdx = idx === -1 ? 0 : (idx + dir + list.length) % list.length;
    state.activeMilestone = list[nextIdx].id;
    renderCycleSection();
  }

  function stopTimeline() {
    if (state.timelineTimer) {
      clearInterval(state.timelineTimer);
      state.timelineTimer = null;
      const btn = document.getElementById("playTimeline");
      btn.classList.remove("playing");
      btn.textContent = "▶ 自动漫游";
    }
  }

  function initCycleControls() {
    document.querySelectorAll("#milestoneFilters .chip").forEach((chip) => {
      chip.addEventListener("click", () => {
        stopTimeline();
        document.querySelectorAll("#milestoneFilters .chip").forEach((c) => c.classList.remove("active"));
        chip.classList.add("active");
        state.milestoneFilter = chip.dataset.filter;
        const list = getFilteredMilestones();
        if (list.length && !list.some((m) => m.id === state.activeMilestone)) {
          state.activeMilestone = list[0].id;
        }
        renderCycleSection();
      });
    });

    document.getElementById("prevMilestone").addEventListener("click", () => {
      stopTimeline();
      stepMilestone(-1);
    });

    document.getElementById("nextMilestone").addEventListener("click", () => {
      stopTimeline();
      stepMilestone(1);
    });

    const playBtn = document.getElementById("playTimeline");
    playBtn.addEventListener("click", () => {
      if (state.timelineTimer) {
        stopTimeline();
      } else {
        playBtn.classList.add("playing");
        playBtn.textContent = "⏸ 停止漫游";
        stepMilestone(1);
        state.timelineTimer = setInterval(() => stepMilestone(1), 2800);
      }
    });
  }

  /* ================= Section 02: 四大风向标交互罗盘 ================= */
  function renderBarometerPresets() {
    const el = document.getElementById("barometerPresets");
    el.innerHTML = DATA.barometerPresets
      .map(
        (p) =>
          `<button class="preset-btn ${state.barometerPreset === p.id ? "active" : ""}" data-preset="${p.id}">${p.label}</button>`
      )
      .join("");

    el.querySelectorAll(".preset-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const preset = DATA.barometerPresets.find((p) => p.id === btn.dataset.preset);
        state.barometerPreset = preset.id;
        state.barometerValues = { ...preset.values };
        document.getElementById("presetNoteBox").innerHTML = `<strong>历史实景复盘（${preset.label}）：</strong>${preset.note}`;
        renderBarometerPresets();
        renderBarometerSliders();
        updateBarometerVisuals();
      });
    });
  }

  function renderBarometerSliders() {
    const wrap = document.getElementById("barometerSliders");
    wrap.innerHTML = DATA.barometers
      .map((b) => {
        const val = state.barometerValues[b.id];
        const cls = val >= 20 ? "pos" : val <= -20 ? "neg" : "neu";
        return `
          <div class="baro-item">
            <div class="baro-head">
              <span class="baro-title">${b.name}</span>
              <span class="baro-score ${cls}" id="score-${b.id}">${val > 0 ? "+" : ""}${val}</span>
            </div>
            <div class="baro-sub">${b.subtitle}</div>
            <input type="range" min="-100" max="100" step="2" value="${val}" data-baro="${b.id}" aria-label="${b.name}" />
            <div class="baro-poles">
              <span>${b.lowDesc}</span>
              <span>${b.highDesc}</span>
            </div>
            <p class="baro-logic">${b.logic}</p>
          </div>
        `;
      })
      .join("");

    wrap.querySelectorAll('input[type="range"]').forEach((input) => {
      input.addEventListener("input", () => {
        const id = input.dataset.baro;
        const val = Number(input.value);
        state.barometerValues[id] = val;
        state.barometerPreset = null;
        renderBarometerPresets();

        const badge = document.getElementById(`score-${id}`);
        badge.textContent = `${val > 0 ? "+" : ""}${val}`;
        badge.className = `baro-score ${val >= 20 ? "pos" : val <= -20 ? "neg" : "neu"}`;
        document.getElementById("presetNoteBox").textContent =
          "自定义推演模式：已结合你设定的产业资本、估值、汇金与社保四大信号实时重算大势定位。";
        updateBarometerVisuals();
      });
    });
  }

  function updateBarometerVisuals() {
    const vals = state.barometerValues;
    // 估值与产业资本权重略高，符合书中“估值锚+聪明资金”逻辑
    const composite = Math.round(
      vals.valuation * 0.3 + vals.capital * 0.25 + vals.huijin * 0.25 + vals.social * 0.2
    );

    CHARTS.renderBarometerGauge(document.getElementById("gaugeSvgContainer"), composite);
    CHARTS.renderBarometerRadar(document.getElementById("radarSvgContainer"), DATA.barometers, vals);

    const verdictEl = document.getElementById("barometerVerdict");
    let badgeText, badgeStyle, title, desc;

    if (composite >= 55) {
      badgeText = "历史大底共振区 · 需要勇气";
      badgeStyle = "background:rgba(184,41,47,0.12);color:#b8292f;";
      title = "四大风向标强烈看多：珍惜优质低估好股票";
      desc =
        "产业资本增持、低估值高股息与汇金/社保等长线聪明资金形成合力。此时市场往往悲观至极，正是书中强调的“买在无人问津时”——用余钱坚定拥抱核心蓝筹，切忌在底部割肉。";
    } else if (composite >= 15) {
      badgeText = "价值偏低区间 · 稳健布局";
      badgeStyle = "background:rgba(184,41,47,0.08);color:#9c2026;";
      title = "安全边际显现：耐心播种、少交易持有";
      desc =
        "估值具备吸引力且政策与资金面温和向好。建议遵循“余钱投资、理性投资”，围绕高股息红利与核心蓝筹分批配置，远离高估“黑五类”。";
    } else if (composite > -25) {
      badgeText = "理性均衡区间 · 持股观察";
      badgeStyle = "background:rgba(169,124,36,0.14);color:#a97c24;";
      title = "多空力量相对均衡：重个股质地，戒频繁折腾";
      desc =
        "市场既未极度悲观也未全面泡沫化。此时更应坚持“少交易”原则，守住业绩扎实、分红稳定的好公司，静待风向标进一步明朗。";
    } else if (composite > -60) {
      badgeText = "估值偏高警戒 · 准备摘熟苹果";
      badgeStyle = "background:rgba(30,107,82,0.12);color:#1e6b52;";
      title = "局部泡沫抬头：控制风险、谨防替人抬轿";
      desc =
        "估值上行且产业资本开始减持。李大霄提醒：“估值水平偏高预示摘熟苹果。”切忌在舆论升温时追涨题材股，更绝不可加杠杆追高。";
    } else {
      badgeText = "极端泡沫顶峰 · 需要淡泊";
      badgeStyle = "background:rgba(30,107,82,0.18);color:#1e6b52;";
      title = "高危预警（6124 / 5178 级）：卖在人声鼎沸处";
      desc =
        "四大风向标全面发出警报：估值透支未来、大股东天量减持、长线资金撤退。务必保持“淡泊”，果断收获利润、远离杠杆与一切高估题材，守住长期胜利果实。";
    }

    verdictEl.innerHTML = `
      <span class="verdict-badge" style="${badgeStyle}">${badgeText}（综合分：${composite > 0 ? "+" : ""}${composite}）</span>
      <h3>${title}</h3>
      <p>${desc}</p>
    `;
  }

  /* ================= Section 03: 风险金字塔 & 好股 vs 黑五类 ================= */
  function renderPyramidSection() {
    const svgWrap = document.getElementById("pyramidSvgContainer");
    const detailEl = document.getElementById("pyramidDetail");

    CHARTS.renderRiskPyramid(svgWrap, DATA.riskPyramid, state.activePyramidLevel, (lvl) => {
      state.activePyramidLevel = lvl;
      renderPyramidSection();
    });

    const cur = DATA.riskPyramid.find((l) => l.level === state.activePyramidLevel);
    detailEl.style.borderLeftColor = cur.color;
    detailEl.innerHTML = `
      <h4>第 ${cur.level} 层：${cur.name}</h4>
      <div class="pyramid-detail-meta">
        <span>定位：${cur.zone}</span>
        <span>风险等级：${cur.risk}</span>
        <span>适配资金：${cur.capital}</span>
      </div>
      <p>${cur.summary}</p>
    `;
  }

  function renderStockCompare() {
    const listEl = document.getElementById("stockCompareList");
    listEl.innerHTML = DATA.stockCompare
      .map(
        (row) => `
        <div class="compare-row">
          <div class="compare-dim">${row.dimension}</div>
          <div class="compare-good">${row.good}</div>
          <div class="compare-bad">${row.bad}</div>
        </div>
      `
      )
      .join("");
  }

  /* ================= Section 04: 少交易复利 & 杠杆沙盘 ================= */
  function runSimulation() {
    const capital = Number(document.getElementById("simCapital").value);
    const years = Number(document.getElementById("simYears").value);
    const annualReturn = Number(document.getElementById("simReturn").value) / 100;
    const turnover = Number(document.getElementById("simTurnover").value);
    const leverage = Number(document.getElementById("simLeverage").value);

    document.getElementById("simCapitalVal").textContent = `${capital} 万元`;
    document.getElementById("simYearsVal").textContent = `${years} 年`;
    document.getElementById("simReturnVal").textContent = `${(annualReturn * 100).toFixed(1)}%`;
    document.getElementById("simTurnoverVal").textContent = `${turnover} 次/年`;
    document.getElementById("simLeverageVal").textContent =
      leverage === 1 ? "1.0x（无杠杆）" : `${leverage.toFixed(1)}x（融资高风险）`;

    const shockYear = Math.min(6, Math.max(3, Math.floor(years * 0.45)));
    const shockDrop = -0.42; // 模拟类似2008/2015剧烈熊市深度回调

    // 每年市场基准波动序列（保持长期复利均值贴近 annualReturn）
    const steady = [capital];
    const active = [capital];

    // 高频交易年摩擦损耗：单边费用+印花税+追涨杀跌滑点
    const annualFeeDrag = Math.min(0.11, turnover * 0.0022);
    const leverageInterest = leverage > 1 ? (leverage - 1) * 0.068 : 0;

    let wipedOutYear = null;

    for (let y = 1; y <= years; y++) {
      // 构造周期性波动，让长期几何复合收益接近设定值
      let marketRate = annualReturn;
      if (y === shockYear) {
        marketRate = shockDrop;
      } else if (y === shockYear + 1) {
        marketRate = 0.34;
      } else if (y === shockYear + 2) {
        marketRate = 0.24;
      } else if (y % 4 === 0) {
        marketRate = annualReturn + 0.06;
      } else if (y % 4 === 2) {
        marketRate = annualReturn - 0.03;
      }

      // 沉稳派：极低换手(约0.2%成本)，零杠杆，穿越回撤后继续复利
      const prevSteady = steady[y - 1];
      steady.push(prevSteady * (1 + marketRate - 0.002));

      // 冲动派：高频损耗 + 杠杆放大涨跌与利息，若净值跌破初始本金15%视为触及平仓线爆仓
      const prevActive = active[y - 1];
      if (wipedOutYear !== null) {
        active.push(0);
      } else {
        const leveredReturn = marketRate * leverage - leverageInterest - annualFeeDrag;
        const nextVal = prevActive * (1 + leveredReturn);
        if (leverage >= 2 && nextVal <= prevActive * 0.22) {
          wipedOutYear = y;
          active.push(0);
        } else {
          active.push(Math.max(0, nextVal));
        }
      }
    }

    const endSteady = steady[years];
    const endActive = active[years];
    const diff = endSteady - endActive;

    CHARTS.renderSimChart(document.getElementById("simChartContainer"), {
      years,
      steady,
      active,
      shockYear,
      wipedOutYear
    });

    document.getElementById("simKpis").innerHTML = `
      <div class="kpi-tile">
        <span>沉稳余钱派期末资产</span>
        <strong class="accent-red">${endSteady.toFixed(1)} 万</strong>
        <small>累计收益率 ${(((endSteady - capital) / capital) * 100).toFixed(0)}%</small>
      </div>
      <div class="kpi-tile">
        <span>冲动高频/杠杆派期末</span>
        <strong class="accent-green">${endActive.toFixed(1)} 万</strong>
        <small>${wipedOutYear ? `第 ${wipedOutYear} 年遭遇强平出局` : `年摩擦损耗约 ${(annualFeeDrag * 100).toFixed(1)}%`}</small>
      </div>
      <div class="kpi-tile">
        <span>策略财富剪刀差</span>
        <strong class="accent-gold">${diff >= 0 ? "+" : ""}${diff.toFixed(1)} 万</strong>
        <small>${diff >= 0 ? "沉稳少交易显著胜出" : "短期高杠杆伴随极高爆仓概率"}</small>
      </div>
    `;

    const calloutEl = document.getElementById("simCallout");
    if (wipedOutYear !== null) {
      calloutEl.className = "sim-callout danger";
      calloutEl.innerHTML = `<strong>杠杆毁灭演示：</strong>在第 ${shockYear} 年遭遇 -42% 极端熊市深蹲时，${leverage.toFixed(1)} 倍杠杆导致保证金瞬间击穿平仓线而彻底出局，无缘后续复苏牛市——印证了李大霄铁律：<strong>“杠杆是A股一切悲剧的根源”</strong>。`;
    } else {
      calloutEl.className = "sim-callout";
      calloutEl.innerHTML = `<strong>复利与摩擦启示：</strong>即便在相同市场环境下，每年 ${turnover} 次频繁换手与情绪追涨杀跌带来的摩擦损耗，在 ${years} 年复利放大下造成 <strong>${Math.abs(diff).toFixed(1)} 万元</strong> 的巨大差距。坚守“余钱+少交易”，才能站进“全班前5名”。`;
    }
  }

  function renderMindsetCards() {
    const grid = document.getElementById("mindsetGrid");
    grid.innerHTML = DATA.mindsetCards
      .map(
        (c) => `
        <article class="mindset-card">
          <span class="mindset-tag">${c.tag}</span>
          <h4>${c.title}</h4>
          <div class="mindset-sub">${c.subtitle}</div>
          <p>${c.desc}</p>
        </article>
      `
      )
      .join("");
  }

  /* ================= Section 05: 五卷全景导图 & 检索 ================= */
  function renderBookParts() {
    const tabsEl = document.getElementById("partTabs");
    const contentEl = document.getElementById("partContent");
    const q = state.chapterQuery.trim().toLowerCase();

    tabsEl.innerHTML = DATA.bookParts
      .map(
        (p, idx) => `
        <button class="part-tab ${!q && idx === state.activePartIndex ? "active" : ""}" data-part="${idx}" role="tab">
          <span>${p.part}</span>
          <strong>${p.title}</strong>
        </button>
      `
      )
      .join("");

    tabsEl.querySelectorAll(".part-tab").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.chapterQuery = "";
        document.getElementById("chapterSearch").value = "";
        state.activePartIndex = Number(btn.dataset.part);
        renderBookParts();
      });
    });

    if (q) {
      const matches = [];
      DATA.bookParts.forEach((p) => {
        p.chapters.forEach((ch) => {
          const hay = `${p.part} ${p.title} ${p.theme} ${ch.title} ${ch.insight}`.toLowerCase();
          if (hay.includes(q)) {
            matches.push({ part: `${p.part} · ${p.title}`, ...ch });
          }
        });
      });

      if (!matches.length) {
        contentEl.innerHTML = `<div class="part-banner"><h3>未检索到包含 “${q}” 的章节观点</h3><p>建议尝试关键词：余钱、杠杆、风向标、淡泊、勇气、国九条、黑五类、婴儿底。</p></div>`;
        return;
      }

      contentEl.innerHTML = `
        <div class="part-banner">
          <div class="part-banner-theme">全书关键词检索结果</div>
          <h3>共匹配 ${matches.length} 条核心观点</h3>
          <p>清空搜索框或点击上方卷目标签可返回分卷浏览。</p>
        </div>
        <div class="chapters-grid">
          ${matches
            .map(
              (m) => `
            <article class="chapter-card">
              <div class="chapter-num">${m.part}</div>
              <h4>${m.title}</h4>
              <p>${m.insight}</p>
            </article>
          `
            )
            .join("")}
        </div>
      `;
      return;
    }

    const part = DATA.bookParts[state.activePartIndex];
    contentEl.innerHTML = `
      <div class="part-banner">
        <div class="part-banner-theme">${part.part} · ${part.theme}</div>
        <h3>${part.title}</h3>
        <p>${part.summary}</p>
      </div>
      <div class="chapters-grid">
        ${part.chapters
          .map(
            (ch, idx) => `
          <article class="chapter-card">
            <div class="chapter-num">CHAPTER ${String(idx + 1).padStart(2, "0")}</div>
            <h4>${ch.title}</h4>
            <p>${ch.insight}</p>
          </article>
        `
          )
          .join("")}
      </div>
    `;
  }

  /* ================= Section 06: 个人余钱与价值投资体检 ================= */
  function renderChecklist() {
    const wrap = document.getElementById("checklistContainer");
    wrap.innerHTML = DATA.checklistItems
      .map((item) => {
        const checked = state.checkedIds.has(item.id);
        return `
          <label class="check-row ${checked ? "checked" : ""}">
            <input type="checkbox" data-check="${item.id}" ${checked ? "checked" : ""} />
            <div class="check-body">
              <div class="check-title-line">
                <span>${item.title}</span>
                <span class="check-cat">${item.category} · ${item.weight}分</span>
              </div>
              <div class="check-tip">${item.tip}</div>
            </div>
          </label>
        `;
      })
      .join("");

    wrap.querySelectorAll('input[type="checkbox"]').forEach((cb) => {
      cb.addEventListener("change", () => {
        if (cb.checked) state.checkedIds.add(cb.dataset.check);
        else state.checkedIds.delete(cb.dataset.check);
        renderChecklist();
      });
    });

    renderScoreCard();
  }

  function renderScoreCard() {
    const score = DATA.checklistItems.reduce((sum, item) => sum + (state.checkedIds.has(item.id) ? item.weight : 0), 0);
    const missing = DATA.checklistItems.filter((item) => !state.checkedIds.has(item.id));

    let grade, advice;
    if (score >= 85) {
      grade = "沉稳价值派 · 考进全班前5名";
      advice = "你的资金属性、风控底线与长期心态高度契合《李大霄投资战略（第三版）》的核心精髓。坚持余钱、少交易、拥抱核心好股，时间将站在你这边。";
    } else if (score >= 60) {
      grade = "理性成长派 · 定力尚需加固";
      advice = "你已建立基本的价值投资意识，但在风控细节或交易习惯上仍有提升空间。建议优先补齐下方未达标项，防止在极端牛熊转折中情绪动摇。";
    } else {
      grade = "冲动高危预警 · 建议先修底盘";
      advice = "当前配置容易受到市场短期波动、情绪噪音或资金期限错配冲击。重温第一部分铁律：先做到“不差钱、零杠杆、远离黑五类”，再谈长期复利。";
    }

    const card = document.getElementById("scoreCard");
    card.innerHTML = `
      <div class="score-ring-wrap" id="scoreRingContainer"></div>
      <h3 class="score-grade">${grade}</h3>
      <div class="score-desc">${advice}</div>
      ${
        missing.length
          ? `<div class="score-missing">
              <strong>优先补强建议（${missing.length}项）：</strong>
              <ul>${missing.slice(0, 4).map((m) => `<li><strong>${m.category}：</strong>${m.tip}</li>`).join("")}</ul>
            </div>`
          : `<div class="score-missing" style="color:var(--accent-red);font-weight:600;">全部 8 项核心纪律已达成！继续践行“做好人、买好股、得好报”。</div>`
      }
    `;

    CHARTS.renderScoreRing(document.getElementById("scoreRingContainer"), score);
  }

  /* ================= 滚动导航高亮与初始化 ================= */
  function initNavSpy() {
    const links = Array.from(document.querySelectorAll(".main-nav a"));
    const sections = links.map((a) => document.querySelector(a.getAttribute("href"))).filter(Boolean);

    const onScroll = () => {
      const scrollY = window.scrollY + 120;
      let currentId = sections[0]?.id;
      for (const sec of sections) {
        if (sec.offsetTop <= scrollY) currentId = sec.id;
      }
      links.forEach((a) => {
        a.classList.toggle("active", a.getAttribute("href") === `#${currentId}`);
      });
    };

    window.addEventListener("scroll", onScroll, { passive: true });
    onScroll();
  }

  function init() {
    renderPillars();
    initCycleControls();
    renderCycleSection();

    renderBarometerPresets();
    renderBarometerSliders();
    const initPreset = DATA.barometerPresets.find((p) => p.id === state.barometerPreset);
    document.getElementById("presetNoteBox").innerHTML = `<strong>历史实景复盘（${initPreset.label}）：</strong>${initPreset.note}`;
    updateBarometerVisuals();

    renderPyramidSection();
    renderStockCompare();

    ["simCapital", "simYears", "simReturn", "simTurnover", "simLeverage"].forEach((id) => {
      document.getElementById(id).addEventListener("input", runSimulation);
    });
    runSimulation();
    renderMindsetCards();

    document.getElementById("chapterSearch").addEventListener("input", (e) => {
      state.chapterQuery = e.target.value;
      renderBookParts();
    });
    renderBookParts();

    document.getElementById("checkAllBtn").addEventListener("click", () => {
      state.checkedIds = new Set(DATA.checklistItems.map((i) => i.id));
      renderChecklist();
    });
    document.getElementById("clearCheckBtn").addEventListener("click", () => {
      state.checkedIds.clear();
      renderChecklist();
    });
    renderChecklist();

    initNavSpy();
  }

  document.addEventListener("DOMContentLoaded", init);
})();
