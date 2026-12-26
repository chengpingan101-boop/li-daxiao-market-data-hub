// 智能产业链追踪系统前端逻辑（六大重点产业 + 公开订单证据强核验）

(function () {
  const HUB = window.HUB_CLIENT;
  const state = { chains: [], activeKey: "ai" };

  async function loadChains() {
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
    txt.textContent = `FastAPI 在线 · 追踪 ${h.data.chainsCount} 大产业链`;
    off.hidden = true;

    const r = await HUB.req("/hub/api/industry-chains");
    if (!r.ok) return;
    state.chains = r.data.items || [];
    if (state.chains.length && !state.chains.some((x) => x.sector_key === state.activeKey)) {
      state.activeKey = state.chains[0].sector_key;
    }
    renderTabs();
    renderDetail();
  }

  function renderTabs() {
    const bar = document.getElementById("chainTabsBar");
    bar.innerHTML = state.chains
      .map((ch) => {
        const badge = ch.has_verified_order_evidence ? "✓ 有公开订单证据" : "○ 暂无订单证据";
        return `<button type="button" class="chain-tab ${ch.sector_key === state.activeKey ? "active" : ""}" data-skey="${HUB.esc(ch.sector_key)}">${HUB.esc(ch.sector_name)} · ${badge}</button>`;
      })
      .join("");
    bar.querySelectorAll("[data-skey]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.activeKey = btn.dataset.skey;
        renderTabs();
        renderDetail();
      });
    });
  }

  function renderDetail() {
    const box = document.getElementById("chainDetailContainer");
    const ch = state.chains.find((x) => x.sector_key === state.activeKey);
    if (!ch) return;

    const compsHtml = (ch.representative_companies || [])
      .map(
        (c) =>
          `<tr><td><strong>${HUB.esc(c.name)}</strong></td><td><code>${HUB.esc(c.code)}</code></td><td>${HUB.esc(c.business)}</td></tr>`
      )
      .join("");

    const orderHtml = (ch.order_evidences || []).length
      ? ch.order_evidences
          .map(
            (e) => `
            <div style="padding:9px 11px;border-radius:8px;background:#fff;border:1px solid #a5d6a7;margin-bottom:8px;">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
                <div>${HUB.credBadgeHtml(e.credibility_grade)} <strong>${HUB.esc(e.company_name || "")}</strong></div>
                <a href="${HUB.esc(e.original_url)}" target="_blank" rel="noopener noreferrer" style="font-size:11.5px;color:#1d4ed8;font-weight:700;">公告原文 ↗</a>
              </div>
              <div style="font-size:13px;font-weight:600;margin-top:4px;">${HUB.esc(e.title)}</div>
              <div style="font-size:11px;color:var(--ink-muted);margin-top:2px;">来源：${HUB.esc(e.source_name)} · 发布：${HUB.esc(e.published_at)}</div>
            </div>
          `
          )
          .join("")
      : `<div class="hub-alert-box warn" style="margin:0;">暂无已核验的公开订单/合同公告证据。系统严格禁止依据概念关联推测「有订单」。</div>`;

    const newsHtml = (ch.recent_related_news || []).length
      ? ch.recent_related_news
          .map(
            (n) =>
              `<li style="margin-bottom:6px;">${HUB.credBadgeHtml(n.credibility_grade)} <a href="${HUB.esc(n.original_url)}" target="_blank" rel="noopener noreferrer">${HUB.esc(n.title)}</a> <small style="color:var(--ink-muted);">(${HUB.esc(n.source_name)} · ${HUB.esc(n.published_at)})</small></li>`
          )
          .join("")
      : `<li style="color:var(--ink-muted);">数据库暂未采集到该产业最新关联资讯，请前往 11 类数据中心触发采集。</li>`;

    box.innerHTML = `
      <div class="hub-2col">
        <div class="card">
          <div class="card-header-inline" style="margin-bottom:10px;">
            <h2 style="margin:0;">${HUB.esc(ch.sector_name)} · 产业链研究档案</h2>
            <span class="hlth-badge ${ch.has_verified_order_evidence ? "hlth-healthy" : "hlth-degraded"}">${HUB.esc(ch.order_evidence_status)}</span>
          </div>

          <h4 style="margin:12px 0 6px;">1. 核心产业环节</h4>
          <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:10px;">
            ${(ch.core_links || []).map((l) => `<span class="hlth-badge hlth-unknown">${HUB.esc(l)}</span>`).join(" → ")}
          </div>

          <h4 style="margin:12px 0 6px;">2. 实际主营业务特征与供应链关系</h4>
          <p style="font-size:13px;line-height:1.6;margin:0 0 8px;">${HUB.esc(ch.main_business_summary)}</p>
          <p style="font-size:12.5px;color:var(--ink-secondary);line-height:1.6;margin:0 0 12px;"><strong>客户及供应链关系：</strong>${HUB.esc(ch.supply_chain_relations)}</p>

          <h4 style="margin:12px 0 6px;">3. 代表性上市公司及实际主营业务</h4>
          <div class="hub-table-wrap" style="margin-bottom:12px;">
            <table class="hub-table">
              <thead><tr><th>公司</th><th>代码</th><th>实际主营业务</th></tr></thead>
              <tbody>${compsHtml}</tbody>
            </table>
          </div>

          <h4 style="margin:12px 0 6px;">4. 最近财务表现核验框架</h4>
          <p style="font-size:12.5px;color:var(--ink-secondary);margin:0 0 6px;">${HUB.esc((ch.recent_financials && ch.recent_financials.status) || "")}</p>
          <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:12px;">
            ${((ch.recent_financials && ch.recent_financials.focus_metrics) || []).map((m) => `<span class="cred-badge cred-authorized">${HUB.esc(m)}</span>`).join("")}
          </div>

          <h4 style="margin:12px 0 6px;">5. 政策支持与主要反向风险</h4>
          <ul style="font-size:12.5px;margin:0 0 10px 18px;padding:0;">
            ${(ch.policy_support || []).map((p) => `<li><strong>政策：</strong>${HUB.esc(p)}</li>`).join("")}
          </ul>
          <ul style="font-size:12.5px;color:#b8292f;margin:0 0 0 18px;padding:0;">
            ${(ch.key_risks || []).map((rk) => `<li><strong>风险：</strong>${HUB.esc(rk)}</li>`).join("")}
          </ul>
        </div>

        <div style="display:flex;flex-direction:column;gap:16px;">
          <div class="card">
            <h3 style="margin-top:0;">公开订单证据核验区（仅接受 A/B 级公开公告链接）</h3>
            <div style="margin-bottom:14px;">${orderHtml}</div>

            <form id="orderEvidenceForm" class="hub-form" style="border-top:1px solid var(--border-hair);padding-top:12px;">
              <div style="font-size:12.5px;font-weight:700;">＋ 登记经核验的公开订单/重大合同公告</div>
              <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
                <div class="hub-field"><label for="oeComp">上市公司名称</label><input id="oeComp" type="text" placeholder="如：中际旭创" required /></div>
                <div class="hub-field"><label for="oeGrade">来源等级（仅限 A/B 级）</label>
                  <select id="oeGrade"><option value="A">A级·交易所/巨潮官方公告</option><option value="B">B级·法定披露媒体</option></select>
                </div>
              </div>
              <div class="hub-field"><label for="oeTitle">公告/合同标题</label><input id="oeTitle" type="text" placeholder="如：关于签署日常经营重大合同的公告" required /></div>
              <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
                <div class="hub-field"><label for="oeSource">信息来源</label><input id="oeSource" type="text" value="巨潮资讯网" required /></div>
                <div class="hub-field"><label for="oeUrl">原始公告链接（必填 http/https）</label><input id="oeUrl" type="url" placeholder="http://www.cninfo.com.cn/..." required /></div>
              </div>
              <button type="submit" class="btn btn-primary btn-xs">验证并写入公开订单证据</button>
              <div id="oeMsg" style="font-size:12px;"></div>
            </form>
          </div>

          <div class="card">
            <h3 style="margin-top:0;">自动关联的近期已校验资讯（A/B/C 级）</h3>
            <ul style="font-size:12.5px;margin:0 0 0 18px;padding:0;">${newsHtml}</ul>
          </div>
        </div>
      </div>
    `;

    document.getElementById("orderEvidenceForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const msg = document.getElementById("oeMsg");
      const r = await HUB.req(`/hub/api/industry-chains/${encodeURIComponent(ch.sector_key)}/order-evidence`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          company_name: document.getElementById("oeComp").value.trim(),
          title: document.getElementById("oeTitle").value.trim(),
          source_name: document.getElementById("oeSource").value.trim(),
          original_url: document.getElementById("oeUrl").value.trim(),
          credibility_grade: document.getElementById("oeGrade").value
        })
      });
      if (r.ok) {
        msg.innerHTML = `<span style="color:#15803d;">✓ 公开订单证据校验通过并已落库！</span>`;
        await loadChains();
      } else {
        msg.innerHTML = `<span style="color:#b8292f;">⛔ 拦截：${HUB.esc(r.error || "提交失败")}</span>`;
      }
    });
  }

  document.addEventListener("DOMContentLoaded", loadChains);
})();
