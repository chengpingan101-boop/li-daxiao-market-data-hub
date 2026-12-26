// API 接口管理中心交互逻辑（11类数据源 + 优先级 + 备用源 + 实测验证 + 审计日志）

(function () {
  const HUB = window.HUB_CLIENT;
  let allEndpoints = [];

  async function loadAll() {
    const dot = document.getElementById("hubConnDot");
    const txt = document.getElementById("hubConnText");
    const offline = document.getElementById("hubOfflineAlert");

    const h = await HUB.req("/hub/api/health");
    if (!h.ok) {
      dot.className = "hub-dot err";
      txt.textContent = "数据中枢离线 (8090)";
      offline.hidden = false;
      return;
    }

    dot.className = "hub-dot ok";
    txt.textContent = `FastAPI 在线 · Python ${h.data.pythonVersion || ""} · ${h.data.dbDialect || "sqlite"}`;
    offline.hidden = true;
    document.getElementById("maskedKeyText").textContent = h.data.aiKeyMasked || "未配置";

    const [epRes, wlRes, logRes] = await Promise.all([
      HUB.req("/hub/api/endpoints"),
      HUB.req("/hub/api/whitelist"),
      HUB.req("/hub/api/logs")
    ]);

    if (epRes.ok) {
      allEndpoints = epRes.data.items || [];
      renderKpis();
      renderEndpoints();
    }
    if (wlRes.ok) renderWhitelist(wlRes.data.items || []);
    if (logRes.ok) renderLogs(logRes.data);
  }

  function renderKpis() {
    const total = allEndpoints.length;
    const conn = allEndpoints.filter((e) => e.connectionStatus === "connected").length;
    const unv = allEndpoints.filter((e) => e.connectionStatus === "unverified").length;
    const fail = allEndpoints.filter((e) => e.connectionStatus === "failed" || e.status === "paused").length;
    const reqs = allEndpoints.reduce((acc, e) => acc + (Number(e.totalRequests) || 0), 0);
    document.getElementById("kpiTotal").textContent = total;
    document.getElementById("kpiConn").textContent = `${conn} / ${unv}`;
    document.getElementById("kpiFail").textContent = fail;
    document.getElementById("kpiReqs").textContent = reqs;
  }

  function renderEndpoints() {
    const tbody = document.getElementById("endpointsTbody");
    const cat = document.getElementById("epCatFilter").value;
    const filtered = cat === "all" ? allEndpoints : allEndpoints.filter((e) => e.category === cat);
    if (!filtered.length) {
      tbody.innerHTML = '<tr><td colspan="7">当前分类暂无接口</td></tr>';
      return;
    }

    tbody.innerHTML = filtered
      .map((ep) => {
        const srTxt = ep.successRate === null || ep.successRate === undefined ? "未测" : `${ep.successRate}%`;
        const fbOpts = [
          `<option value="">无备用源</option>`,
          ...allEndpoints
            .filter((x) => x.id !== ep.id)
            .map(
              (x) =>
                `<option value="${HUB.esc(x.id)}" ${ep.fallbackId === x.id ? "selected" : ""}>${HUB.esc(x.id)} (${HUB.esc(x.sourceOrg)})</option>`
            )
        ].join("");

        return `
          <tr>
            <td>
              <strong>${HUB.esc(ep.name)}</strong>
              <div style="font-size:11px;color:var(--ink-muted);margin-top:2px;">
                ${HUB.esc(HUB.CAT_LABELS[ep.category] || ep.category)} · ${HUB.esc(ep.sourceOrg)} · <code>${HUB.esc(ep.method)}</code>
              </div>
              <div style="font-size:11px;font-family:var(--font-mono);color:var(--ink-secondary);word-break:break-all;">${HUB.esc(ep.url)}</div>
            </td>
            <td>
              ${HUB.credBadgeHtml(ep.credibilityGrade)}
              <div style="margin-top:4px;">${HUB.healthBadgeHtml(ep.connectionStatus)}</div>
              <div style="margin-top:4px;">${HUB.dataStatusBadgeHtml(ep.dataStatusHint)}</div>
            </td>
            <td>
              <div style="display:flex;gap:4px;align-items:center;">
                <input type="number" min="1" max="999" value="${ep.priority}" data-prio-input="${HUB.esc(ep.id)}" style="width:62px;padding:3px 6px;border-radius:6px;border:1px solid var(--border-strong);font-size:12px;" />
                <button type="button" class="btn-mini" data-prio-save="${HUB.esc(ep.id)}">保存</button>
              </div>
            </td>
            <td style="font-family:var(--font-mono);font-size:11.5px;">
              耗时：${ep.lastLatencyMs || 0}ms (均 ${ep.avgLatencyMs || 0}ms)<br />
              成功率：<strong>${srTxt}</strong><br />
              请求数：${ep.totalRequests || 0} 次<br />
              限流：${ep.rateLimitPerMin || 30}/分
            </td>
            <td>
              <select data-fb-sel="${HUB.esc(ep.id)}" style="max-width:170px;padding:4px 6px;border-radius:6px;border:1px solid var(--border-strong);font-size:11.5px;">${fbOpts}</select>
              <div style="font-size:11px;color:var(--ink-muted);margin-top:4px;">版本：<code>${HUB.esc(ep.version)}</code></div>
            </td>
            <td style="font-size:11.5px;">
              检查：${HUB.esc(ep.lastCheckedAt || "尚未验证")}<br />
              成功：${HUB.esc(ep.lastSuccessAt || "无")}<br />
              ${ep.lastError ? `<span style="color:#b8292f;">错误：${HUB.esc(ep.lastError)}</span>` : `<span style="color:var(--ink-muted);">无错误</span>`}
            </td>
            <td>
              <div style="display:flex;flex-direction:column;gap:5px;">
                <button type="button" class="btn-mini" data-test-ep="${HUB.esc(ep.id)}">⚡ 手动实测</button>
                <button type="button" class="btn-mini" data-toggle-ep="${HUB.esc(ep.id)}">${ep.status === "paused" ? "▶ 恢复" : "⏸ 暂停"}</button>
              </div>
            </td>
          </tr>
        `;
      })
      .join("");

    tbody.querySelectorAll("[data-test-ep]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const id = btn.dataset.testEp;
        const st = document.getElementById("actionStatusText");
        st.textContent = `正在真实探测 ${id}...`;
        const r = await HUB.req("/hub/api/endpoints/test", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id, force: true })
        });
        st.textContent = r.ok && r.data.result.ok
          ? `✅ ${id} 实测连接成功 (${r.data.result.latencyMs}ms，入库 ${r.data.result.stored_count} 条)`
          : `⚠ ${id} 不可用/失败：${(r.data && r.data.result && r.data.result.error) || r.error}`;
        await loadAll();
      });
    });

    tbody.querySelectorAll("[data-toggle-ep]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        await HUB.req("/hub/api/endpoints/toggle", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: btn.dataset.toggleEp })
        });
        await loadAll();
      });
    });

    tbody.querySelectorAll("[data-fb-sel]").forEach((sel) => {
      sel.addEventListener("change", async () => {
        const r = await HUB.req("/hub/api/endpoints/fallback", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: sel.dataset.fbSel, fallbackId: sel.value })
        });
        if (r.ok) document.getElementById("actionStatusText").textContent = `已更新备用源，版本升至 ${r.data.endpoint.version}`;
        await loadAll();
      });
    });

    tbody.querySelectorAll("[data-prio-save]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const id = btn.dataset.prioSave;
        const inp = tbody.querySelector(`[data-prio-input="${id}"]`);
        const val = parseInt(inp.value, 10) || 50;
        const r = await HUB.req("/hub/api/endpoints/priority", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id, priority: val })
        });
        if (r.ok) document.getElementById("actionStatusText").textContent = `已将 ${id} 优先级调整为 ${val}`;
        await loadAll();
      });
    });
  }

  function renderWhitelist(items) {
    document.getElementById("whitelistTbody").innerHTML = items
      .map(
        (w) => `<tr><td><code>${HUB.esc(w.domain)}</code></td><td>${HUB.esc(w.organization)}</td><td>${HUB.credBadgeHtml(w.credibilityGrade)}</td></tr>`
      )
      .join("");
  }

  function renderLogs(data) {
    const reqs = data.requestLogs || [];
    const auds = data.auditLogs || [];
    document.getElementById("reqLogsBox").innerHTML = reqs.length
      ? reqs
          .map(
            (l) =>
              `<div>[${HUB.esc(l.time)}] ${l.success ? "OK" : "ERR"} ${HUB.esc(l.endpointId)} HTTP=${l.httpStatus} ${l.latencyMs}ms items=${l.itemsCount} ${HUB.esc(l.error || "")}</div>`
          )
          .join("")
      : "<div>尚无真实 API 调用记录，点击上方「手动实测」即可记录。</div>";

    document.getElementById("auditLogsBox").innerHTML = auds.length
      ? auds
          .map(
            (a) =>
              `<div>[${HUB.esc(a.time)}] [${HUB.esc(a.level)}] ${HUB.esc(a.action)} -> ${HUB.esc(a.target)} ${HUB.esc(a.detail)}</div>`
          )
          .join("")
      : "<div>暂无审计日志。</div>";
  }

  document.addEventListener("DOMContentLoaded", () => {
    document.getElementById("refreshAllBtn").addEventListener("click", loadAll);
    document.getElementById("epCatFilter").addEventListener("change", renderEndpoints);
    document.getElementById("whitelistForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const msg = document.getElementById("wlMsg");
      const r = await HUB.req("/hub/api/whitelist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          domain: document.getElementById("wlDomain").value.trim(),
          organization: document.getElementById("wlOrg").value.trim(),
          credibility_grade: document.getElementById("wlGrade").value,
          usage_policy: document.getElementById("wlPolicy").value.trim()
        })
      });
      if (r.ok) {
        msg.innerHTML = `<span style="color:#15803d;">✓ 已安全加入白名单</span>`;
        document.getElementById("wlDomain").value = "";
        await loadAll();
      } else {
        msg.innerHTML = `<span style="color:#b8292f;">⛔ ${HUB.esc(r.error || "添加失败")}</span>`;
      }
    });
    loadAll();
  });
})();
