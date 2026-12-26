// 「像素李老师」智能投资小助手（DeepSeek API 驱动 · 全站悬浮组件）
// 支持：动态服务端代理 (/api/ai/chat) + 离线静态页直连 DeepSeek API 双模式自动切换

(function () {
  const HISTORY_KEY = "ldx_v3_ai_chat_history";
  const LOCAL_KEY_STORAGE = "ldx_v3_deepseek_key";
  const LOCAL_MODEL_STORAGE = "ldx_v3_deepseek_model";
  // 安全规范：严禁在前端 JS 硬编码任何 API 密钥；本地动态模式自动走服务端 /api/ai/chat，公开静态模式可由用户在设置面板自行填写
  const DEFAULT_USER_KEY = "";
  const DEEPSEEK_DIRECT_URL = "https://api.deepseek.com/chat/completions";

  function detectPageContext() {
    const p = (window.location.pathname || "").toLowerCase();
    if (p.includes("global")) return { name: "全球股市动态全景大屏", prompts: ["为什么李大霄认为港股和A股是全球估值洼地？", "美股标普/纳指高估值对全球资金轮动意味着什么？", "怎样用跨市场视角做全球资产配置？"] };
    if (p.includes("screener")) return { name: "选股排雷工作台", prompts: ["如何识别并避开“黑五类”股票？", "2024新国九条下高股息蓝筹怎么挑？", "股息率比十年期国债高多少才有安全边际？"] };
    if (p.includes("quant")) return { name: "量化回测平台", prompts: ["为什么说“交易的最高境界是少交易”？", "四大风向标择时仓位应该怎么设定？", "加2倍杠杆在熊市里为什么容易爆仓？"] };
    if (p.includes("news")) return { name: "每日大盘实时消息分析台", prompts: ["帮我按四大风向标解读今天的大盘消息", "央行降准与汇金增持ETF说明了什么？", "舆论一边倒时普通投资者该怎么做？"] };
    if (p.includes("reader")) return { name: "第三版读书精解馆", prompts: ["请用三句话总结《李大霄投资战略（第三版）》精髓", "6124需要淡泊、1664需要勇气怎么落地？", "普通家庭如何践行“余钱投资”？"] };
    return { name: "第三版思想图谱主站", prompts: ["什么是“做好人、买好股、得好报”？", "用四大风向标帮我判断现在大盘该淡泊还是有勇气", "为什么说杠杆是A股一切悲剧的根源？"] };
  }

  function loadHistory() {
    try {
      const raw = localStorage.getItem(HISTORY_KEY);
      return raw ? JSON.parse(raw) : [];
    } catch (_) {
      return [];
    }
  }

  function saveHistory(list) {
    try {
      localStorage.setItem(HISTORY_KEY, JSON.stringify(list.slice(-24)));
    } catch (_) {}
  }

  function getStoredKey() {
    try {
      return localStorage.getItem(LOCAL_KEY_STORAGE) || DEFAULT_USER_KEY;
    } catch (_) {
      return DEFAULT_USER_KEY;
    }
  }

  function getStoredModel() {
    try {
      return localStorage.getItem(LOCAL_MODEL_STORAGE) || "deepseek-chat";
    } catch (_) {
      return "deepseek-chat";
    }
  }

  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
  }

  function renderMarkdownLite(text) {
    const safe = escapeHtml(text);
    return safe
      .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
      .replace(/`([^`]+)`/g, "<code>$1</code>")
      .replace(/^###\s+(.+)$/gm, "<div class='ai-h3'>$1</div>")
      .replace(/^-\s+(.+)$/gm, "<li>$1</li>")
      .replace(/(<li>[\s\S]*?<\/li>)/g, "<ul>$1</ul>")
      .replace(/<\/ul>\s*<ul>/g, "")
      .replace(/\n{2,}/g, "<br /><br />")
      .replace(/\n/g, "<br />");
  }

  const pageCtx = detectPageContext();
  const state = {
    open: false,
    busy: false,
    model: getStoredModel(),
    messages: loadHistory()
  };

  function injectWidget() {
    if (document.getElementById("pixelAssistantRoot")) return;

    const root = document.createElement("div");
    root.id = "pixelAssistantRoot";
    root.className = "pixel-ai-root";
    root.innerHTML = `
      <!-- 悬浮像素风李老师按钮 -->
      <button type="button" class="pixel-fab" id="pixelFabBtn" aria-label="打开像素李老师智能小助手">
        <span class="pixel-speech" id="pixelSpeech">问问像素李老师 · DeepSeek已接入</span>
        <span class="pixel-avatar-frame">
          <img src="assets/li-daxiao-pixel.png" alt="像素风李大霄老师" class="pixel-avatar-img" />
          <span class="pixel-online-badge" title="DeepSeek AI 就绪"></span>
        </span>
      </button>

      <!-- 对话主窗口 -->
      <section class="pixel-chat-panel" id="pixelChatPanel" hidden role="dialog" aria-label="像素李老师智能小助手">
        <header class="pixel-chat-head">
          <div class="pixel-head-left">
            <img src="assets/li-daxiao-pixel.png" alt="像素李老师" class="pixel-head-avatar" />
            <div>
              <div class="pixel-head-title">像素李老师 <span class="pixel-chip">DeepSeek</span></div>
              <div class="pixel-head-sub" id="pixelModeHint">第三版价值投资智能小助手 · ${pageCtx.name}</div>
            </div>
          </div>
          <div class="pixel-head-actions">
            <button type="button" class="pixel-icon-btn" id="pixelSettingsBtn" title="模型与 API 设置">⚙</button>
            <button type="button" class="pixel-icon-btn" id="pixelClearBtn" title="清空对话">🗑</button>
            <button type="button" class="pixel-icon-btn" id="pixelCloseBtn" title="收起">✕</button>
          </div>
        </header>

        <!-- 设置折叠条 -->
        <div class="pixel-settings-bar" id="pixelSettingsBar" hidden>
          <div class="pixel-set-row">
            <label for="pixelModelSel">模型选择：</label>
            <select id="pixelModelSel">
              <option value="deepseek-chat">DeepSeek-V3 (极速对话)</option>
              <option value="deepseek-reasoner">DeepSeek-R1 (深度推理)</option>
            </select>
          </div>
          <div class="pixel-set-row">
            <label for="pixelKeyInput">DeepSeek API Key：</label>
            <input type="password" id="pixelKeyInput" placeholder="sk-..." />
            <button type="button" class="btn-mini" id="pixelSaveCfgBtn">保存</button>
          </div>
          <div class="pixel-set-status" id="pixelCfgStatus">已预置接入 DeepSeek API（支持动态服务端代理与本地直连）</div>
        </div>

        <!-- 消息区 -->
        <div class="pixel-messages" id="pixelMessagesBox"></div>

        <!-- 快捷提问胶囊 -->
        <div class="pixel-quick-bar" id="pixelQuickBar">
          ${pageCtx.prompts.map((q) => `<button type="button" class="pixel-quick-chip" data-q="${escapeHtml(q)}">${escapeHtml(q)}</button>`).join("")}
        </div>

        <!-- 输入区 -->
        <form class="pixel-input-bar" id="pixelChatForm">
          <input type="text" id="pixelChatInput" placeholder="向像素李老师提问：大势、选股、估值、黑五类..." autocomplete="off" />
          <button type="submit" class="pixel-send-btn" id="pixelSendBtn">发送</button>
        </form>
      </section>
    `;
    document.body.appendChild(root);

    // 绑定事件
    const fab = document.getElementById("pixelFabBtn");
    const panel = document.getElementById("pixelChatPanel");
    const speech = document.getElementById("pixelSpeech");

    fab.addEventListener("click", () => {
      state.open = !state.open;
      panel.hidden = !state.open;
      if (state.open) {
        speech.style.display = "none";
        renderMessages();
        document.getElementById("pixelChatInput").focus();
      }
    });

    document.getElementById("pixelCloseBtn").addEventListener("click", () => {
      state.open = false;
      panel.hidden = true;
    });

    const settingsBar = document.getElementById("pixelSettingsBar");
    document.getElementById("pixelSettingsBtn").addEventListener("click", async () => {
      settingsBar.hidden = !settingsBar.hidden;
      document.getElementById("pixelModelSel").value = state.model;
      const statusEl = document.getElementById("pixelCfgStatus");
      if (window.DYNAMIC_APP && window.DYNAMIC_APP.isServerOnline()) {
        try {
          const resp = await fetch(`${window.DYNAMIC_APP.getApiBase()}/api/ai/config`);
          const data = await resp.json();
          if (data && data.ok) {
            statusEl.textContent = data.configured
              ? `🟢 动态服务端代理已就绪（当前密钥：${data.maskedKey}）`
              : "⚠ 服务端尚未配置 DeepSeek Key";
          }
        } catch (_) {}
      }
    });

    document.getElementById("pixelSaveCfgBtn").addEventListener("click", async () => {
      const newModel = document.getElementById("pixelModelSel").value;
      const newKey = document.getElementById("pixelKeyInput").value.trim();
      state.model = newModel;
      try {
        localStorage.setItem(LOCAL_MODEL_STORAGE, newModel);
        if (newKey) localStorage.setItem(LOCAL_KEY_STORAGE, newKey);
      } catch (_) {}

      const statusEl = document.getElementById("pixelCfgStatus");
      if (window.DYNAMIC_APP && window.DYNAMIC_APP.isServerOnline()) {
        try {
          const resp = await fetch(`${window.DYNAMIC_APP.getApiBase()}/api/ai/config`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ deepseekApiKey: newKey, defaultModel: newModel })
          });
          const data = await resp.json();
          if (data && data.ok) {
            statusEl.textContent = `✓ 已保存至服务端配置（${data.maskedKey} · ${data.defaultModel}）`;
            document.getElementById("pixelKeyInput").value = "";
            return;
          }
        } catch (_) {}
      }
      statusEl.textContent = `✓ 已保存至本地配置（模型：${newModel}）`;
      document.getElementById("pixelKeyInput").value = "";
    });

    document.getElementById("pixelClearBtn").addEventListener("click", () => {
      state.messages = [];
      saveHistory([]);
      renderMessages();
    });

    document.querySelectorAll("#pixelQuickBar .pixel-quick-chip").forEach((btn) => {
      btn.addEventListener("click", () => {
        sendQuestion(btn.dataset.q);
      });
    });

    document.getElementById("pixelChatForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const input = document.getElementById("pixelChatInput");
      const q = input.value.trim();
      if (!q) return;
      input.value = "";
      sendQuestion(q);
    });

    // 动态检测服务端代理状态并更新提示
    if (window.DYNAMIC_APP && window.DYNAMIC_APP.ready) {
      window.DYNAMIC_APP.ready.then(({ online }) => {
        const hint = document.getElementById("pixelModeHint");
        if (hint) {
          hint.textContent = online
            ? `服务端 DeepSeek 代理在线 · ${pageCtx.name}`
            : `DeepSeek 直连模式 · ${pageCtx.name}`;
        }
      });
    }
  }

  function renderMessages() {
    const box = document.getElementById("pixelMessagesBox");
    if (!box) return;

    if (!state.messages.length) {
      box.innerHTML = `
        <div class="ai-msg ai-bot">
          <img src="assets/li-daxiao-pixel.png" alt="像素李老师" class="ai-msg-avatar" />
          <div class="ai-bubble">
            你好！我是<strong>像素李老师</strong>，已接入 <strong>DeepSeek AI</strong>，并熟读《李大霄投资战略（第三版）》。<br /><br />
            记住我们的九字箴言：<strong>做好人、买好股、得好报</strong>！你可以问我今日大盘四大风向标、个股“黑五类”排雷、估值与股债差，或者点下方快捷问题直接开聊。
          </div>
        </div>
      `;
      return;
    }

    box.innerHTML = state.messages
      .map((m, idx) => {
        if (m.role === "user") {
          return `<div class="ai-msg ai-user"><div class="ai-bubble">${escapeHtml(m.content)}</div></div>`;
        }
        const reasoningHtml = m.reasoning
          ? `<details class="ai-reasoning"><summary>展开深度推理过程 (R1)</summary><div>${renderMarkdownLite(m.reasoning)}</div></details>`
          : "";
        return `
          <div class="ai-msg ai-bot">
            <img src="assets/li-daxiao-pixel.png" alt="像素李老师" class="ai-msg-avatar" />
            <div class="ai-bubble">
              ${reasoningHtml}
              <div class="ai-text">${renderMarkdownLite(m.content)}</div>
              <div class="ai-bubble-foot">
                <span>${m.model || "deepseek-chat"}</span>
                <button type="button" class="ai-save-journal" data-midx="${idx}">✍ 存为纪律日志</button>
              </div>
            </div>
          </div>
        `;
      })
      .join("");

    if (state.busy) {
      box.innerHTML += `
        <div class="ai-msg ai-bot">
          <img src="assets/li-daxiao-pixel.png" alt="像素李老师" class="ai-msg-avatar" />
          <div class="ai-bubble ai-typing">像素李老师正在结合四大风向标思考中...</div>
        </div>
      `;
    }

    box.querySelectorAll(".ai-save-journal").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const msg = state.messages[Number(btn.dataset.midx)];
        if (!msg) return;
        if (window.DYNAMIC_APP && window.DYNAMIC_APP.addJournalEntry) {
          await window.DYNAMIC_APP.addJournalEntry({
            title: `像素李老师问答笔记（${pageCtx.name}）`,
            content: msg.content.slice(0, 500),
            mood: "沉稳坚守",
            indexNote: "DeepSeek AI"
          });
          btn.textContent = "✓ 已存日志";
        }
      });
    });

    box.scrollTop = box.scrollHeight;
  }

  async function callDeepSeekDirect(historySlice) {
    const apiKey = getStoredKey();
    const sysPrompt = `你是「像素李老师」，以《李大霄投资战略（第三版）》为核心思想的AI智能投资助手。核心理念：做好人、买好股、得好报；余钱投资、理性投资、价值投资；四大风向标（产业资本、市场估值、汇金动向、社保长钱）；远离杠杆与“黑五类”，拥抱2024新“国九条”低估高股息核心蓝筹；6124/5178需要淡泊，1664/2635需要勇气。当前页面：${pageCtx.name}。请给出亲切、理性、条理清晰的回答（200-450字），并提示不构成具体买卖建议。`;

    const resp = await fetch(DEEPSEEK_DIRECT_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model: state.model,
        messages: [{ role: "system", content: sysPrompt }, ...historySlice],
        temperature: 0.7,
        stream: false
      })
    });
    const data = await resp.json();
    if (!resp.ok) {
      throw new Error((data && data.error && data.error.message) || `HTTP ${resp.status}`);
    }
    const msg = data.choices && data.choices[0] && data.choices[0].message;
    return {
      ok: true,
      reply: msg ? msg.content : "（空响应）",
      reasoning: msg && msg.reasoning_content ? msg.reasoning_content : "",
      model: state.model
    };
  }

  async function sendQuestion(text) {
    if (state.busy || !text.trim()) return;
    state.messages.push({ role: "user", content: text.trim() });
    state.busy = true;
    renderMessages();

    const historySlice = state.messages
      .slice(-8)
      .map((m) => ({ role: m.role, content: m.content }));

    try {
      let result = null;
      if (window.DYNAMIC_APP && window.DYNAMIC_APP.isServerOnline()) {
        const resp = await fetch(`${window.DYNAMIC_APP.getApiBase()}/api/ai/chat`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            messages: historySlice,
            model: state.model,
            pageContext: pageCtx.name
          })
        });
        result = await resp.json();
      } else {
        result = await callDeepSeekDirect(historySlice);
      }

      if (result && result.ok) {
        state.messages.push({
          role: "assistant",
          content: result.reply,
          reasoning: result.reasoning || "",
          model: result.model || state.model
        });
      } else {
        state.messages.push({
          role: "assistant",
          content: `⚠ 请求 DeepSeek 接口时出现问题：${(result && result.error) || "网络连接受限"}。\n请确认当前电脑可访问 \`api.deepseek.com\` 或点击右上角 ⚙ 检查 API Key。`,
          model: "提示"
        });
      }
    } catch (err) {
      state.messages.push({
        role: "assistant",
        content: `⚠ 无法连接到 DeepSeek API：${err.message || err}。\n提示：请确保网络畅通，或通过「🚀 启动动态网站」进入服务端模式使用。`,
        model: "提示"
      });
    } finally {
      state.busy = false;
      saveHistory(state.messages);
      renderMessages();
    }
  }

  document.addEventListener("DOMContentLoaded", injectWidget);
})();
