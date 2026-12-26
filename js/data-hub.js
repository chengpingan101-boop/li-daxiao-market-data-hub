// 11类数据采集与六阶段质量验证中心逻辑

(function () {
  const HUB = window.HUB_CLIENT;
  const state = { category: "all", categories: [] };

  async function initHealthAndCats() {
    const dot = document.getElementById("hubConnDot");
    const txt = document.getElementById("hubConnText");
    const off = document.getElementById("hubOfflineAlert");

    const h = await HUB.req("/hub/api/health");
    if (!h.ok) {
      dot.className = "hub-dot err";
      txt.textContent = "数据中枢离线 (8090)";
      off.hidden = false;
      return false;
    }
    dot.className = "hub-dot ok";
    txt.textContent = `FastAPI 在线 · 已入库 ${h.data.collectedCount} 条 (${h.data.dbDialect})`;
    off.hidden = true;

    const cRes = await HUB.req("/hub/api/categories");
    if (cRes.ok) {
      state.categories = cRes.data.categories || [];
      renderCatTabs();
    }
    return true;
  }

  function renderCatTabs() {
    const bar = document.getElementById("catTabsBar");
    const tabs = [
      `<button type="button" class="chain-tab ${state.category === "all" ? "active" : ""}" data-cat="all">全部 11 类</button>`,
      ...state.categories.map(
        (c) =>
          `<button type="button" class="chain-tab ${state.category === c.key ? "active" : ""}" data-cat="${HUB.esc(c.key)}">${HUB.esc(c.code)}. ${HUB.esc(c.name)} (${c.itemsCount})</button>`
      )
    ];
    bar.innerHTML = tabs.join("");
    bar.querySelectorAll("[data-cat]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.category = btn.dataset.cat;
        renderCatTabs();
        loadFeed();
      });
    });
  }

  async function loadFeed() {
    const grade = document.getElementById("gradeFilter").value;
    const status = document.getElementById("statusFilter").value;
    const q = encodeURIComponent(document.getElementById("historySearchInput").value.trim());
    const res = await HUB.req(`/hub/api/data/feed?category=${encodeURIComponent(state.category)}&grade=${grade}&data_status=${status}&q=${q}&limit=80`);
    if (!res.ok) return;

    const data = res.data;
    const failed = data.failedEndpoints || [];
    const faultBox = document.getElementById("faultAlertBox");
    const trulyFailed = failed.filter((f) => f.connectionStatus === "failed");
    const unverified = failed.filter((f) => f.connectionStatus === "unverified");

    if (trulyFailed.length || unverified.length) {
      faultBox.hidden = false;
      faultBox.className = trulyFailed.length ? "hub-alert-box" : "hub-alert-box warn";
      faultBox.innerHTML =
        (trulyFailed.length
          ? `<strong>🚨 不可用/故障数据源（绝不伪造替代数据）：</strong>` +
            trulyFailed.slice(0, 6).map((f) => `<div style="margin-top:3px;">• <b>${HUB.esc(f.name)}</b>：${HUB.esc(f.error)}（最近检查：${HUB.esc(f.lastCheckedAt || "--")}）</div>`).join("")
          : "") +
        (unverified.length
          ? `<div style="margin-top:4px;">ℹ 尚有 <strong>${unverified.length}</strong> 个接口处于未实测状态 (<code>unverified</code>)，点击右上角「⚡ 采集当前分类」或前往 <a href="api-manager.html">API 管理中心</a> 执行真实探测。</div>`
          : "");
    } else {
      faultBox.hidden = true;
    }

    const items = data.items || [];
    document.getElementById("feedCountLabel").textContent = `${items.length} 条校验记录`;
    const grid = document.getElementById("feedCardsGrid");
    if (!items.length) {
      grid.innerHTML = `<div style="grid-column:1/-1;padding:18px;text-align:center;color:var(--ink-muted);border:1px dashed var(--border-strong);border-radius:10px;">当前筛选条件下暂无已校验入库数据（绝不展示虚构模拟数据）。请点击右上角「⚡ 采集当前分类」从公开合规源实时拉取。</div>`;
    } else {
      grid.innerHTML = items
        .map(
          (it) => `
          <article class="data-feed-card ${it.credibilityGrade === "D" ? "grade-d" : ""}">
            <div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;justify-content:space-between;">
              <div style="display:flex;flex-wrap:wrap;gap:5px;align-items:center;">
                <span class="hlth-badge hlth-unknown">${HUB.esc(HUB.CAT_LABELS[it.category] || it.category)}</span>
                ${HUB.credBadgeHtml(it.credibilityGrade)}
                ${HUB.dataStatusBadgeHtml(it.dataStatus)}
              </div>
              <a href="${HUB.esc(it.originalUrl)}" target="_blank" rel="noopener noreferrer" style="font-size:11.5px;color:#1d4ed8;font-weight:700;text-decoration:none;">原始链接 ↗</a>
            </div>
            <strong style="font-size:13.5px;line-height:1.45;">${HUB.esc(it.title)}</strong>
            <p style="margin:0;font-size:12.5px;color:var(--ink-secondary);line-height:1.5;">${HUB.esc(it.summary)}</p>
            <div style="font-size:11px;color:var(--ink-muted);display:flex;flex-wrap:wrap;gap:8px;margin-top:2px;">
              <span>来源：${HUB.esc(it.sourceName)}</span>
              <span>发布：${HUB.esc(it.publishedAt)}</span>
              <span>采集：${HUB.esc(it.collectedAt)}</span>
              <span>更新：${HUB.esc(it.updatedAt)}</span>
            </div>
            ${!it.eligibleForConclusion ? `<div style="font-size:11px;color:#b8292f;font-weight:700;">⛔ D级未核实数据：已禁止进入核心投资结论与 AI 事实区</div>` : ""}
          </article>
        `
        )
        .join("");
    }

    const reps = data.latestReports || [];
    document.getElementById("valReportsTbody").innerHTML = reps.length
      ? reps
          .map(
            (r) => `
            <tr>
              <td>${HUB.esc(r.createdAt)}</td>
              <td>${HUB.esc(HUB.CAT_LABELS[r.category] || r.category)} / <code>${HUB.esc(r.endpointId)}</code></td>
              <td>${r.total}</td>
              <td style="color:#15803d;font-weight:700;">${r.passed}</td>
              <td>${r.duplicates}</td>
              <td>${r.stale}</td>
              <td>${r.formatErrors}</td>
              <td>${r.anomalies}</td>
              <td>${r.dGradeCount}</td>
            </tr>
          `
          )
          .join("")
      : `<tr><td colspan="9">尚未生成六阶段校验报告，触发采集后自动记录。</td></tr>`;
  }

  async function triggerCollect(category) {
    const msg = document.getElementById("collectStatusMsg");
    msg.textContent = `正在执行 ${category === "all" ? "全量 11 类" : category} 合规采集与六阶段校验...`;
    const r = await HUB.req(
      "/hub/api/collector/run",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ category, force: true })
      },
      45000
    );
    if (r.ok) {
      const okCnt = (r.data.results || []).filter((x) => x.ok).length;
      msg.textContent = `完成：执行 ${r.data.executed} 个数据源，成功 ${okCnt} 个，失败 ${r.data.executed - okCnt} 个（已显式记录）`;
      await initHealthAndCats();
      await loadFeed();
    } else {
      msg.textContent = `采集失败：${r.error || "连接异常"}`;
    }
  }

  document.addEventListener("DOMContentLoaded", async () => {
    document.getElementById("runCollectBtn").addEventListener("click", () => triggerCollect(state.category));
    document.getElementById("runCollectAllBtn").addEventListener("click", () => triggerCollect("all"));
    document.getElementById("gradeFilter").addEventListener("change", loadFeed);
    document.getElementById("statusFilter").addEventListener("change", loadFeed);
    document.getElementById("searchBtn").addEventListener("click", loadFeed);
    document.getElementById("historySearchInput").addEventListener("keydown", (e) => {
      if (e.key === "Enter") loadFeed();
    });

    if (await initHealthAndCats()) await loadFeed();
  });
})();
