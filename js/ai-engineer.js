// AI 接口工程师页面逻辑（对接 8090 独立数据中枢 Reverse API Engineer 接口）

(function () {
  const HUB = window.HUB_CLIENT;
  const state = { tasks: [], selectedId: null };

  async function checkHubAndEnv() {
    const dot = document.getElementById("hubConnDot");
    const txt = document.getElementById("hubConnText");
    const alertBox = document.getElementById("hubOfflineAlert");

    const res = await HUB.req("/hub/api/health");
    if (!res.ok) {
      dot.className = "hub-dot err";
      txt.textContent = "数据中枢离线 (8090)";
      alertBox.hidden = false;
      return false;
    }

    dot.className = "hub-dot ok";
    txt.textContent = `数据中枢在线 · 运行 ${res.data.uptimeSeconds}s`;
    alertBox.hidden = true;

    const env = res.data.raeEnv || {};
    document.getElementById("raeEnvNote").innerHTML = env.readyForRaeCli
      ? "🟢 本机已满足 Reverse API Engineer CLI 运行条件，可直接联动 Antigravity CLI (<code>sdk: agy</code>)。"
      : `🟡 <strong>诚实环境提示：</strong>当前 Windows 未检测到 Python 3.11+ / Node 20.19+ / <code>reverse-api-engineer</code> CLI，系统自动使用内置合规 HTTP 公开接口探查器并同步生成标准 RAE 命令。完整安装命令：<code>${HUB.esc(env.installHint)}</code>`;

    const checks = [
      { k: "reverse-api-engineer", v: env.raeInstalled },
      { k: "Antigravity CLI (agy)", v: env.agyInstalled },
      { k: "Python 3.11+", v: env.pythonReal },
      { k: "Node.js 20.19+", v: env.nodeInstalled },
      { k: "uv 包管理器", v: env.uvInstalled },
      { k: "PostgreSQL (psql)", v: env.psqlInstalled },
      { k: "禁止自动执行生成代码", v: !env.autoExecuteGenerated }
    ];
    document.getElementById("raeEnvGrid").innerHTML = checks
      .map(
        (c) =>
          `<div class="env-chip"><span>${c.k}</span><strong style="color:${c.v ? "#15803d" : "#b8292f"}">${c.v ? "✓ 就绪" : "✗ 未安装"}</strong></div>`
      )
      .join("");
    return true;
  }

  async function loadTasks() {
    const res = await HUB.req("/hub/api/discovery/tasks");
    if (!res.ok) return;
    state.tasks = res.data.items || [];
    if (!state.selectedId && state.tasks.length) state.selectedId = state.tasks[0].id;
    renderTaskList();
    renderTaskDetail();
  }

  function renderTaskList() {
    const box = document.getElementById("taskListBox");
    if (!state.tasks.length) {
      box.innerHTML = `<div style="font-size:12.5px;color:var(--ink-muted);">暂无发现任务，请在上方输入白名单内的公开 URL 发起分析。</div>`;
      return;
    }
    box.innerHTML = state.tasks
      .map((t) => {
        const active = t.id === state.selectedId;
        const badgeCls = t.reviewStatus === "approved" ? "hlth-healthy" : t.reviewStatus === "rejected" ? "hlth-failed" : "hlth-degraded";
        const badgeTxt = t.reviewStatus === "approved" ? "已审核上线" : t.reviewStatus === "rejected" ? "已驳回" : "待测试/审核";
        return `
          <button type="button" class="toc-item ${active ? "active" : ""}" data-tid="${t.id}" style="text-align:left;padding:10px;border-radius:8px;border:1px solid ${active ? "var(--accent-red)" : "var(--border-hair)"};background:${active ? "var(--accent-red-soft)" : "var(--bg-paper)"};cursor:pointer;">
            <div style="display:flex;justify-content:space-between;font-size:11px;color:var(--ink-muted);margin-bottom:3px;">
              <span>${HUB.esc(t.targetDomain)} · ${HUB.esc(t.targetLanguage)}</span>
              <span class="hlth-badge ${badgeCls}">${badgeTxt}</span>
            </div>
            <strong style="font-size:13px;color:var(--ink-primary);">${HUB.esc(t.dataType)}</strong>
            <div style="font-size:11px;color:var(--ink-muted);margin-top:2px;">${HUB.esc(t.createdAt)}</div>
          </button>
        `;
      })
      .join("");

    box.querySelectorAll("[data-tid]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.selectedId = btn.dataset.tid;
        renderTaskList();
        renderTaskDetail();
      });
    });
  }

  function renderTaskDetail() {
    const card = document.getElementById("taskDetailCard");
    const t = state.tasks.find((x) => x.id === state.selectedId);
    if (!t) return;

    const apisHtml = (t.discoveredApis || [])
      .map(
        (a) => `
        <tr>
          <td><span class="hlth-badge hlth-healthy">${HUB.esc(a.method)}</span></td>
          <td style="word-break:break-all;font-family:var(--font-mono);font-size:11.5px;">${HUB.esc(a.url)}</td>
          <td>${HUB.esc(a.format)}</td>
          <td>${a.httpStatus ?? "-"} / ${a.latencyMs ?? "-"}ms</td>
          <td>${HUB.esc(a.note || "")}</td>
        </tr>
      `
      )
      .join("");

    const testSummary = t.testResult
      ? `<div class="hub-alert-box ${t.testPassed ? "warn" : ""}" style="margin:10px 0;">
           <strong>最近实测结果（${HUB.esc(t.testResult.testedAt)}）：</strong>
           状态=${t.testPassed ? "✅ 测试通过" : "❌ 测试失败"} ｜ HTTP ${t.testResult.httpStatus} ｜ 耗时 ${t.testResult.latencyMs}ms
           ${t.testResult.error ? `<br />错误原因：${HUB.esc(t.testResult.error)}` : ""}
         </div>`
      : `<div class="hub-alert-box warn" style="margin:10px 0;">尚未执行接口实测：根据安全规范，必须先点击「① 测试候选接口」通过后才可人工审核上线。</div>`;

    card.innerHTML = `
      <div class="card-header-inline">
        <h3>任务详情：${HUB.esc(t.dataType)}</h3>
        <span class="micro-badge badge-gold">${HUB.esc(t.engineMode)} · ${HUB.esc(t.reviewStatus)}</span>
      </div>
      <div style="font-size:12.5px;color:var(--ink-secondary);margin-bottom:10px;">
        目标地址：<code>${HUB.esc(t.targetUrl)}</code> ｜ 脱敏字段：<strong>${(t.sensitiveRedacted || []).join(", ") || "无"}</strong>
      </div>

      <div style="font-size:12.5px;font-weight:700;margin-bottom:6px;">执行日志</div>
      <div class="hub-log-box">${(t.executionLogs || []).map((l) => `<div>${HUB.esc(l)}</div>`).join("")}</div>

      <div style="font-size:12.5px;font-weight:700;margin:14px 0 6px;">识别出的公开接口结构</div>
      <div class="hub-table-wrap">
        <table class="hub-table">
          <thead><tr><th>方法</th><th>接口地址</th><th>格式</th><th>状态/耗时</th><th>备注</th></tr></thead>
          <tbody>${apisHtml || '<tr><td colspan="5">未识别到接口</td></tr>'}</tbody>
        </table>
      </div>

      <div style="font-size:12.5px;font-weight:700;margin:14px 0 6px;">自动生成的审阅态 ${HUB.esc(t.targetLanguage)} 客户端代码（未自动执行）</div>
      <pre class="hub-code-pre"><code>${HUB.esc(t.generatedClient)}</code></pre>

      <div style="font-size:12px;color:var(--ink-muted);margin-top:8px;">
        等价 Reverse API Engineer CLI 命令：<code>${HUB.esc(t.raeCliCommand)}</code>
      </div>

      ${testSummary}

      <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-top:12px;padding-top:12px;border-top:1px solid var(--border-hair);">
        <button type="button" class="btn btn-outline btn-xs" id="runDiscTestBtn">① 测试候选接口</button>
        <input type="text" id="reviewNoteInput" placeholder="人工审核意见（可选）" style="flex:1;min-width:160px;padding:7px 10px;border-radius:8px;border:1px solid var(--border-strong);" />
        <button type="button" class="btn btn-primary btn-xs" id="approveDiscBtn" ${!t.testPassed || t.reviewStatus === "approved" ? "disabled" : ""}>② 审核通过并加入正式数据源</button>
        <button type="button" class="btn-mini" id="rejectDiscBtn" style="color:var(--accent-green);">驳回</button>
      </div>
      <div id="reviewActionMsg" style="font-size:12.5px;margin-top:8px;"></div>
    `;

    document.getElementById("runDiscTestBtn").addEventListener("click", async () => {
      const msg = document.getElementById("reviewActionMsg");
      msg.textContent = "正在安全沙箱内发起只读 HTTP 实测...";
      const r = await HUB.req("/hub/api/discovery/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ taskId: t.id })
      });
      if (r.ok) {
        await loadTasks();
      } else {
        msg.textContent = `测试调用失败：${(r.data && r.data.error) || r.error}`;
      }
    });

    document.getElementById("approveDiscBtn").addEventListener("click", async () => {
      const note = document.getElementById("reviewNoteInput").value.trim();
      const r = await HUB.req("/hub/api/discovery/review", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ taskId: t.id, decision: "approved", reviewer: "admin", reviewNote: note })
      });
      const msg = document.getElementById("reviewActionMsg");
      if (r.ok) {
        msg.innerHTML = `✅ 审核通过！已注册到 <a href="api-manager.html" style="color:var(--accent-red);font-weight:700;">API 接口管理中心</a>（ID: ${HUB.esc(r.data.promotedEndpoint && r.data.promotedEndpoint.id)}）`;
        await loadTasks();
      } else {
        msg.textContent = `⚠ 审核拦截：${(r.data && r.data.error) || r.error}`;
      }
    });

    document.getElementById("rejectDiscBtn").addEventListener("click", async () => {
      const note = document.getElementById("reviewNoteInput").value.trim();
      await HUB.req("/hub/api/discovery/review", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ taskId: t.id, decision: "rejected", reviewer: "admin", reviewNote: note || "人工驳回" })
      });
      await loadTasks();
    });
  }

  document.addEventListener("DOMContentLoaded", async () => {
    document.getElementById("discoveryForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const msg = document.getElementById("discFormMsg");
      msg.textContent = "正在执行 SSRF/白名单校验并运行接口发现...";
      const r = await HUB.req("/hub/api/discovery/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          targetUrl: document.getElementById("discUrl").value.trim(),
          dataType: document.getElementById("discDataType").value.trim(),
          category: document.getElementById("discCategory").value,
          targetLanguage: document.getElementById("discLang").value
        })
      });
      if (r.ok) {
        msg.innerHTML = `<span style="color:#15803d;">✓ 任务 ${HUB.esc(r.data.task.id)} 已完成探查，进入待审核队列。</span>`;
        state.selectedId = r.data.task.id;
        await loadTasks();
      } else {
        msg.innerHTML = `<span style="color:#b8292f;">⛔ 拦截/失败：${HUB.esc((r.data && r.data.error) || r.error)}</span>`;
      }
    });

    const online = await checkHubAndEnv();
    if (online) await loadTasks();
  });
})();
