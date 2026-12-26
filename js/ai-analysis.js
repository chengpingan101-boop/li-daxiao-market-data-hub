// AI 智能分析中心前端逻辑（八段式严格事实与推断隔离渲染）

(function () {
  const HUB = window.HUB_CLIENT;
  const state = { reports: [], selectedId: null };

  const FACT_SECTIONS = new Set(["【客观事实】", "【数据来源】"]);
  const ORDERED_KEYS = [
    "【客观事实】",
    "【数据来源】",
    "【事件背景】",
    "【产业链影响】",
    "【可能受益方向】",
    "【反向风险】",
    "【后续观察指标】",
    "【AI推断与事实的区别】"
  ];

  async function loadReports() {
    const dot = document.getElementById("hubConnDot");
    const txt = document.getElementById("hubConnText");
    const off = document.getElementById("hubOfflineAlert");

    const h = await HUB.req("/hub/api/health");
    if (!h.ok) {
      dot.className = "hub-dot err";
      txt.textContent = "数据中枢离线 (8090)";
      off.hidden = false;
      return;
    }
    dot.className = "hub-dot ok";
    txt.textContent = `FastAPI 在线 · 已归档 ${h.data.reportsCount} 份研报`;
    off.hidden = true;
    document.getElementById("aiModeKeyBadge").textContent = h.data.aiKeyMasked || "未配置";

    const res = await HUB.req("/hub/api/ai-analysis/reports");
    if (!res.ok) return;
    state.reports = res.data.items || [];
    if (!state.selectedId && state.reports.length) state.selectedId = state.reports[0].id;
    renderList();
    renderDetail();
  }

  function renderList() {
    const box = document.getElementById("reportsListBox");
    if (!state.reports.length) {
      box.innerHTML = `<div style="font-size:12.5px;color:var(--ink-muted);">尚无历史研报，请点击上方按钮生成首份事实与推断隔离研报。</div>`;
      return;
    }
    box.innerHTML = state.reports
      .map((r) => {
        const active = r.id === state.selectedId;
        return `
          <button type="button" data-rid="${HUB.esc(r.id)}" style="text-align:left;padding:10px 12px;border-radius:8px;cursor:pointer;border:1px solid ${active ? "var(--accent-red)" : "var(--border-hair)"};background:${active ? "var(--accent-red-soft)" : "var(--bg-paper)"};">
            <div style="display:flex;justify-content:space-between;font-size:11px;color:var(--ink-muted);margin-bottom:3px;">
              <span>${HUB.esc(r.analysis_mode)}</span>
              <span>引用 ${(r.used_item_ids || []).length} 条 · 隔离 D级 ${r.excluded_d_grade_count || 0} 条</span>
            </div>
            <strong style="font-size:13px;color:var(--ink-primary);">${HUB.esc(r.title)}</strong>
            <div style="font-size:11px;color:var(--ink-muted);margin-top:2px;">${HUB.esc(r.created_at)}</div>
          </button>
        `;
      })
      .join("");

    box.querySelectorAll("[data-rid]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.selectedId = btn.dataset.rid;
        renderList();
        renderDetail();
      });
    });
  }

  function renderDetail() {
    const card = document.getElementById("reportDetailCard");
    const r = state.reports.find((x) => x.id === state.selectedId);
    if (!r) return;

    const secHtml = ORDERED_KEYS.map((k) => {
      const isFact = FACT_SECTIONS.has(k);
      const val = (r.sections && r.sections[k]) || "";
      return `
        <div class="report-section-box ${isFact ? "fact-zone" : "infer-zone"}">
          <h4>
            ${HUB.esc(k)}
            <span style="font-size:11px;font-weight:600;margin-left:8px;color:${isFact ? "#15803d" : "#b45309"};">
              ${isFact ? "✓ 客观校验事实区（仅引 A/B/C 级入库记录）" : "⚠ 逻辑/AI 辅助推演区（非确定性投资建议）"}
            </span>
          </h4>
          <pre>${HUB.esc(val)}</pre>
        </div>
      `;
    }).join("");

    card.innerHTML = `
      <div class="card-header-inline" style="margin-bottom:10px;">
        <h3 style="margin:0;">${HUB.esc(r.title)}</h3>
        <span class="hlth-badge hlth-healthy">已排除 D级 ${r.excluded_d_grade_count || 0} 条</span>
      </div>
      <div style="font-size:12px;color:var(--ink-muted);margin-bottom:12px;">
        报告编号：<code>${HUB.esc(r.id)}</code> ｜ 生成引擎：<code>${HUB.esc(r.analysis_mode)}</code> ｜ 引用核验记录数：<strong>${(r.used_item_ids || []).length}</strong>
      </div>
      ${secHtml}
    `;
  }

  document.addEventListener("DOMContentLoaded", () => {
    document.getElementById("aiGenForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const msg = document.getElementById("aiGenMsg");
      msg.textContent = "正在聚合 A/B/C 级已验证数据并隔离 D 级数据生成八段式研报...";
      const r = await HUB.req(
        "/hub/api/ai-analysis/generate",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            topic: document.getElementById("aiTopicInput").value.trim() || "今日市场全景复盘",
            sector_key: document.getElementById("aiSectorSel").value
          })
        },
        25000
      );
      if (r.ok && r.data.report) {
        msg.innerHTML = `<span style="color:#15803d;">✓ 已生成研报 ${HUB.esc(r.data.report.id)} 并写入 SQLite 数据库。</span>`;
        state.selectedId = r.data.report.id;
        await loadReports();
      } else {
        msg.innerHTML = `<span style="color:#b8292f;">⛔ 生成失败：${HUB.esc(r.error || "服务异常")}</span>`;
      }
    });
    loadReports();
  });
})();
