// 《李大霄投资战略（第三版）》全站动态客户端引擎
// 能力：
//   1. 自动探测动态服务器 (http://127.0.0.1:8080)，实现服务端数据库 (store.json) 实时读写同步
//   2. 全站顶部动态实时行情与央媒头条播报条
//   3. 服务端持久化的「每日投资纪律日志」侧边抽屉（支持新增、读取、删除 CRUD）

window.DYNAMIC_APP = (function () {
  const DEFAULT_API = window.location.protocol.startsWith("http") ? window.location.origin : "http://127.0.0.1:8080";
  const LOCAL_JOURNAL_KEY = "ldx_v3_journal_local";

  const state = {
    online: false,
    apiBase: DEFAULT_API,
    statusData: null,
    liveMarket: null,
    journal: []
  };

  async function apiFetch(path, options = {}, timeoutMs = 3500) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const resp = await fetch(`${state.apiBase}${path}`, {
        ...options,
        signal: controller.signal
      });
      clearTimeout(timer);
      if (!resp.ok) return null;
      return await resp.json();
    } catch (_) {
      clearTimeout(timer);
      return null;
    }
  }

  async function detectServer() {
    const res = await apiFetch("/api/dynamic/home-summary", {}, 2200);
    if (res && res.ok) {
      state.online = true;
      state.statusData = res;
      return true;
    }
    state.online = false;
    return false;
  }

  async function fetchServerState() {
    if (!state.online) return null;
    const res = await apiFetch("/api/state", {}, 3000);
    return res && res.ok ? res.data : null;
  }

  async function syncState(partialObj) {
    if (!state.online) return false;
    const res = await apiFetch(
      "/api/state/sync",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(partialObj)
      },
      3500
    );
    return Boolean(res && res.ok);
  }

  async function fetchMarketLive(force = false) {
    if (!state.online) return null;
    const res = await apiFetch(`/api/market/live${force ? "?force=1" : ""}`, {}, 6000);
    if (res && res.ok) {
      state.liveMarket = res;
      return res;
    }
    return null;
  }

  // ================= 每日投资纪律日志 CRUD =================
  function loadLocalJournal() {
    try {
      const raw = localStorage.getItem(LOCAL_JOURNAL_KEY);
      return raw ? JSON.parse(raw) : [];
    } catch (_) {
      return [];
    }
  }

  function saveLocalJournal(items) {
    try {
      localStorage.setItem(LOCAL_JOURNAL_KEY, JSON.stringify(items));
    } catch (_) {}
  }

  async function loadJournal() {
    if (state.online) {
      const res = await apiFetch("/api/journal", {}, 3000);
      if (res && res.ok) {
        state.journal = Array.isArray(res.items) ? res.items : [];
        return state.journal;
      }
    }
    state.journal = loadLocalJournal();
    return state.journal;
  }

  async function addJournalEntry(entry) {
    if (state.online) {
      const res = await apiFetch(
        "/api/journal",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(entry)
        },
        3500
      );
      if (res && res.ok) {
        state.journal = res.items || [];
        return true;
      }
    }
    const localItem = {
      id: `jl_${Date.now()}`,
      date: new Date().toLocaleString("zh-CN", { hour12: false }).slice(0, 16),
      ...entry
    };
    state.journal = [localItem, ...state.journal];
    saveLocalJournal(state.journal);
    return true;
  }

  async function deleteJournalEntry(id) {
    if (state.online) {
      const res = await apiFetch(`/api/journal?id=${encodeURIComponent(id)}`, { method: "DELETE" }, 3500);
      if (res && res.ok) {
        state.journal = res.items || [];
        return true;
      }
    }
    state.journal = state.journal.filter((x) => x.id !== id);
    saveLocalJournal(state.journal);
    return true;
  }

  // ================= 全站动态顶部播报条 & 纪律日志抽屉 UI =================
  function injectDynamicShell() {
    const header = document.querySelector(".site-header");
    if (!header || document.getElementById("dynamicRibbon")) return;

    const ribbon = document.createElement("div");
    ribbon.id = "dynamicRibbon";
    ribbon.className = "dynamic-ribbon";
    ribbon.innerHTML = `
      <div class="container dynamic-ribbon-inner">
        <div class="dyn-left">
          <span class="dyn-status-dot" id="dynStatusDot"></span>
          <span class="dyn-status-text" id="dynStatusText">正在检测动态服务...</span>
        </div>
        <div class="dyn-ticker" id="dynTicker">
          <span>加载实时大盘与央媒动态...</span>
        </div>
        <div class="dyn-right">
          <button type="button" class="dyn-launch-btn" id="launchDynamicBtn">🚀 启动动态网站</button>
          <button type="button" class="dyn-journal-btn" id="openJournalBtn">📓 纪律日志 (<span id="dynJournalCount">0</span>)</button>
        </div>
      </div>
    `;
    header.insertAdjacentElement("afterend", ribbon);

    // 独立「启动动态网站」控制台弹窗
    const launchModal = document.createElement("div");
    launchModal.id = "launchModalBackdrop";
    launchModal.className = "launch-modal-backdrop";
    launchModal.hidden = true;
    launchModal.innerHTML = `
      <div class="launch-modal" role="dialog" aria-label="启动动态网站控制台">
        <div class="launch-modal-head">
          <h3>🚀 动态网站一键启动与状态控制</h3>
          <button type="button" class="btn-icon" id="closeLaunchModalBtn" aria-label="关闭">✕</button>
        </div>
        <div class="launch-status-box" id="launchStatusBox">正在检测 127.0.0.1:8080 ...</div>
        <div class="launch-actions-stack">
          <button type="button" class="btn btn-primary" id="probeAndEnterDynamicBtn">⚡ 检测并立即进入动态网站 (http://127.0.0.1:8080)</button>
          <button type="button" class="btn btn-outline" id="copyStartCmdBtn">📋 复制一键启动命令（粘贴到 Win+R 运行）</button>
        </div>
        <div class="launch-tip-box">
          <strong>本地单按钮桌面启动器：</strong><br />
          由于浏览器安全沙箱限制网页直接启动本地系统进程，已在项目根目录为你制作了<strong>独立的单按钮图形启动器</strong>：<br />
          双击 <code>动态网站启动按钮.hta</code>（独立可视化大按钮窗口，支持一键启动/停止）或 <code>启动动态网站.bat</code>，启动后点上方红色按钮即可秒进全栈动态网站！
        </div>
      </div>
    `;
    document.body.appendChild(launchModal);

    const openLaunchModal = async () => {
      launchModal.hidden = false;
      const box = document.getElementById("launchStatusBox");
      box.innerHTML = "正在探测本地动态网站服务 <code>http://127.0.0.1:8080</code> ...";
      const ok = await detectServer();
      updateRibbonMeta();
      if (ok) {
        const st = await apiFetch("/api/status", {}, 2500);
        const curPage = (window.location.pathname || "").split("/").pop() || "index.html";
        if (!window.location.protocol.startsWith("http")) {
          window.location.href = `http://127.0.0.1:8080/${curPage}`;
          return;
        }
        box.className = "launch-status-box is-online";
        box.innerHTML = `
          <strong>🟢 全栈动态网站正在稳定运行中！</strong><br />
          服务地址：<code>http://127.0.0.1:8080</code> ｜ 已运行 ${st ? st.uptimeSeconds : 0} 秒<br />
          服务端数据库：自定义股票 ${st ? st.customStocks : 0} 只 · 组合 ${st ? st.portfolioCount : 0} 只 · 纪律日志 ${st ? st.journalCount : 0} 条 · 累计访问 ${st ? st.visits : 1} 次<br />
          内置能力：人民日报 &amp; 央视财经实时抓取 + DeepSeek 像素李老师服务端代理
        `;
      } else {
        box.className = "launch-status-box is-offline";
        box.innerHTML = `
          <strong>🟡 尚未检测到动态服务运行（127.0.0.1:8080 未响应）</strong><br />
          请双击项目文件夹中的 <code>动态网站启动按钮.hta</code> 或 <code>启动动态网站.bat</code> 启动服务，然后点击下方「检测并立即进入」。
        `;
      }
    };

    document.getElementById("launchDynamicBtn").addEventListener("click", openLaunchModal);
    document.getElementById("closeLaunchModalBtn").addEventListener("click", () => {
      launchModal.hidden = true;
    });
    launchModal.addEventListener("click", (e) => {
      if (e.target === launchModal) launchModal.hidden = true;
    });

    document.getElementById("probeAndEnterDynamicBtn").addEventListener("click", async () => {
      const ok = await detectServer();
      if (ok) {
        const curPage = (window.location.pathname || "").split("/").pop() || "index.html";
        window.location.href = `http://127.0.0.1:8080/${curPage}`;
      } else {
        openLaunchModal();
      }
    });

    document.getElementById("copyStartCmdBtn").addEventListener("click", async () => {
      const btn = document.getElementById("copyStartCmdBtn");
      const cmd = `powershell -NoProfile -ExecutionPolicy Bypass -File "C:\\Users\\xiaoxin\\.gemini\\antigravity\\scratch\\li-daxiao-strategy-v3\\server\\app-server.ps1" -Port 8080`;
      try {
        await navigator.clipboard.writeText(cmd);
        btn.textContent = "✓ 已复制启动命令！按 Win+R 粘贴回车即可启动";
        setTimeout(() => (btn.textContent = "📋 复制一键启动命令（粘贴到 Win+R 运行）"), 2600);
      } catch (_) {
        btn.textContent = "请直接双击 动态网站启动按钮.hta";
      }
    });

    // 侧边抽屉：服务端每日投资纪律日志
    const drawer = document.createElement("div");
    drawer.id = "journalDrawerBackdrop";
    drawer.className = "journal-backdrop";
    drawer.hidden = true;
    drawer.innerHTML = `
      <aside class="journal-drawer" role="dialog" aria-label="每日投资纪律日志">
        <div class="journal-drawer-head">
          <div>
            <h3>📓 李氏投资纪律日志</h3>
            <span class="journal-storage-hint" id="journalStorageHint">服务端 store.json 实时存储</span>
          </div>
          <button type="button" class="btn-icon" id="closeJournalBtn" aria-label="关闭">✕</button>
        </div>

        <form class="journal-form" id="journalForm">
          <div class="journal-form-row">
            <select id="jMoodSelect" aria-label="当前心态">
              <option value="底部勇气">🔴 底部勇气</option>
              <option value="沉稳坚守" selected>🏛️ 沉稳坚守</option>
              <option value="淡泊警惕">🟢 淡泊警惕</option>
              <option value="复盘反思">📝 复盘反思</option>
            </select>
            <input type="text" id="jIndexNote" placeholder="大盘点位备注（如 上证3340）" />
          </div>
          <input type="text" id="jTitleInput" placeholder="今日复盘标题（如：坚守低估高息蓝筹，拒绝追高题材）" required />
          <textarea id="jContentInput" rows="3" placeholder="记录今日操作思考、四大风向标观察或情绪自省..."></textarea>
          <button type="submit" class="btn btn-primary btn-xs" style="width:100%;">保存至动态数据库</button>
        </form>

        <div class="journal-list" id="journalListBox"></div>
      </aside>
    `;
    document.body.appendChild(drawer);

    document.getElementById("openJournalBtn").addEventListener("click", () => {
      drawer.hidden = false;
      renderJournalList();
    });
    document.getElementById("closeJournalBtn").addEventListener("click", () => {
      drawer.hidden = true;
    });
    drawer.addEventListener("click", (e) => {
      if (e.target === drawer) drawer.hidden = true;
    });

    document.getElementById("journalForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const title = document.getElementById("jTitleInput").value.trim();
      const content = document.getElementById("jContentInput").value.trim();
      const mood = document.getElementById("jMoodSelect").value;
      const indexNote = document.getElementById("jIndexNote").value.trim();
      if (!title) return;
      await addJournalEntry({ title, content, mood, indexNote });
      document.getElementById("jTitleInput").value = "";
      document.getElementById("jContentInput").value = "";
      renderJournalList();
      updateRibbonMeta();
    });
  }

  function renderJournalList() {
    const box = document.getElementById("journalListBox");
    const hint = document.getElementById("journalStorageHint");
    if (hint) {
      hint.textContent = state.online
        ? "🟢 动态服务端存储（server/db/store.json 跨页面实时同步）"
        : "🟡 本地浏览器存储（启动 动态网站.bat 可升级为服务端持久化）";
    }
    if (!box) return;
    if (!state.journal.length) {
      box.innerHTML = `<div class="journal-empty">暂无纪律日志，写下你的第一条复盘记录吧。</div>`;
      return;
    }
    box.innerHTML = state.journal
      .map(
        (j) => `
        <article class="journal-item">
          <div class="journal-item-meta">
            <span class="j-mood">${j.mood || "沉稳"}</span>
            <span>${j.date || ""}${j.indexNote ? ` · ${j.indexNote}` : ""}</span>
            <button type="button" class="j-del" data-jid="${j.id}" title="删除">✕</button>
          </div>
          <h4>${j.title}</h4>
          ${j.content ? `<p>${j.content}</p>` : ""}
        </article>
      `
      )
      .join("");

    box.querySelectorAll(".j-del").forEach((btn) => {
      btn.addEventListener("click", async () => {
        await deleteJournalEntry(btn.dataset.jid);
        renderJournalList();
        updateRibbonMeta();
      });
    });
  }

  function updateRibbonMeta() {
    const dot = document.getElementById("dynStatusDot");
    const txt = document.getElementById("dynStatusText");
    const cnt = document.getElementById("dynJournalCount");
    const launchBtn = document.getElementById("launchDynamicBtn");
    if (cnt) cnt.textContent = String(state.journal.length);

    if (dot && txt) {
      if (state.online) {
        dot.className = "dyn-status-dot on";
        const v = state.statusData ? state.statusData.visits : 1;
        txt.textContent = `动态服务在线 · 第 ${v} 次访问`;
        if (launchBtn) {
          launchBtn.classList.add("online");
          launchBtn.textContent = "🟢 动态网站已启动";
        }
      } else {
        dot.className = "dyn-status-dot off";
        txt.textContent = "当前为静态预览模式";
        if (launchBtn) {
          launchBtn.classList.remove("online");
          launchBtn.textContent = "🚀 启动动态网站";
        }
      }
    }
  }

  function renderRibbonTicker(market) {
    const ticker = document.getElementById("dynTicker");
    if (!ticker) return;
    const parts = [];
    if (market && Array.isArray(market.indices) && market.indices.length) {
      market.indices.slice(0, 3).forEach((idx) => {
        const up = idx.pct >= 0;
        parts.push(
          `<span class="dyn-idx">${idx.name} <strong class="${up ? "up" : "down"}">${idx.price.toFixed(2)} (${up ? "+" : ""}${idx.pct.toFixed(2)}%)</strong></span>`
        );
      });
      const sh = market.indices.find((x) => x.key === "sh000001");
      const noteInput = document.getElementById("jIndexNote");
      if (sh && noteInput && !noteInput.value) {
        noteInput.value = `上证 ${sh.price.toFixed(1)}`;
      }
    }
    const headline =
      (market && market.people && market.people[0]) ||
      (market && market.cctv && market.cctv[0]) ||
      (market && market.wire && market.wire[0]);

    if (headline) {
      const label = headline.channel === "people" ? "人民日报" : headline.channel === "cctv" ? "央视财经" : "快讯";
      parts.push(`<a href="news.html" class="dyn-news-link">[${label}] ${headline.title.slice(0, 36)}...</a>`);
    }

    if (parts.length) {
      ticker.innerHTML = parts.join('<span class="dyn-sep">｜</span>');
    } else {
      ticker.innerHTML = `<a href="news.html" class="dyn-news-link">进入「每日大盘实时消息分析台」查看人民日报与央视财经动态 →</a>`;
    }
  }

  let readyResolve;
  const readyPromise = new Promise((r) => {
    readyResolve = r;
  });

  async function boot() {
    injectDynamicShell();
    await detectServer();
    await loadJournal();
    updateRibbonMeta();

    if (state.online) {
      const m = await fetchMarketLive(false);
      renderRibbonTicker(m);
    } else {
      renderRibbonTicker(null);
    }

    readyResolve({ online: state.online, state });
  }

  document.addEventListener("DOMContentLoaded", boot);

  return {
    ready: readyPromise,
    isServerOnline: () => state.online,
    getApiBase: () => state.apiBase,
    fetchServerState,
    syncState,
    fetchMarketLive,
    loadJournal,
    addJournalEntry
  };
})();
