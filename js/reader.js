// 《李大霄投资战略（第三版）》读书精解馆 & 本地正版电子书阅读器（支持 TXT / MD / PDF + 自动分章 + IndexedDB 本地书库）

(function () {
  const DATA = window.READER_DATA;
  const READ_DONE_KEY = "ldx_v3_guide_read_ids";
  const IDB_NAME = "ldx_v3_personal_books";
  const IDB_STORE = "books";

  function loadReadIds() {
    try {
      const raw = localStorage.getItem(READ_DONE_KEY);
      return new Set(raw ? JSON.parse(raw) : []);
    } catch (_) {
      return new Set();
    }
  }

  function saveReadIds(set) {
    try {
      localStorage.setItem(READ_DONE_KEY, JSON.stringify(Array.from(set)));
    } catch (_) {}
  }

  // 轻量 IndexedDB 封装：用于把用户自己导入的本地 TXT/MD 书安全保存在个人浏览器内（支持数 MB 全本）
  function openBookDb() {
    return new Promise((resolve, reject) => {
      if (!window.indexedDB) return resolve(null);
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE, { keyPath: "key" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function savePersonalBookToDb(bookObj) {
    try {
      const db = await openBookDb();
      if (!db) return;
      const tx = db.transaction(IDB_STORE, "readwrite");
      tx.objectStore(IDB_STORE).put({ key: "last_text_book", ...bookObj });
    } catch (_) {}
  }

  async function loadPersonalBookFromDb() {
    try {
      const db = await openBookDb();
      if (!db) return null;
      return await new Promise((resolve) => {
        const tx = db.transaction(IDB_STORE, "readonly");
        const req = tx.objectStore(IDB_STORE).get("last_text_book");
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => resolve(null);
      });
    } catch (_) {
      return null;
    }
  }

  async function clearPersonalBookDb() {
    try {
      const db = await openBookDb();
      if (!db) return;
      const tx = db.transaction(IDB_STORE, "readwrite");
      tx.objectStore(IDB_STORE).delete("last_text_book");
    } catch (_) {}
  }

  const state = {
    mode: "guide", // "guide" | "local"
    fontSize: 16,
    theme: "paper",
    activeGuideIdx: 0,
    readIds: loadReadIds(),
    localBook: null, // { title, chapters: [{ title, paragraphs }], rawLength }
    activeLocalChapIdx: 0,
    pdfBlobUrl: null
  };

  /* ================= 1. 公共阅读外观（字号 & 护眼主题） ================= */
  function applyReadingAppearance() {
    document.getElementById("fontSizeLabel").textContent = `${state.fontSize}px`;
    ["guideCanvas", "localTextCanvas"].forEach((id) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.style.setProperty("--reader-font-size", `${state.fontSize}px`);
      el.classList.remove("theme-paper", "theme-sage", "theme-dark");
      el.classList.add(`theme-${state.theme}`);
    });
  }

  /* ================= 2. 内置五卷结构化精解渲染 ================= */
  function renderGuide() {
    const sections = DATA.sections;
    const cur = sections[state.activeGuideIdx] || sections[0];
    document.getElementById("guideProgressBadge").textContent = `已读 ${state.readIds.size} / ${sections.length}`;

    const tocEl = document.getElementById("guideTocList");
    tocEl.innerHTML = sections
      .map((s, idx) => {
        const done = state.readIds.has(s.id);
        return `
          <button type="button" class="toc-item ${idx === state.activeGuideIdx ? "active" : ""}" data-gidx="${idx}">
            <div class="toc-item-meta">
              <span>${s.part}</span>
              ${done ? '<span class="toc-done-mark">✓ 已读</span>' : ""}
            </div>
            <strong>${s.title}</strong>
          </button>
        `;
      })
      .join("");

    tocEl.querySelectorAll(".toc-item").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.activeGuideIdx = Number(btn.dataset.gidx);
        renderGuide();
        window.scrollTo({ top: 110, behavior: "smooth" });
      });
    });

    const isDone = state.readIds.has(cur.id);
    const canvas = document.getElementById("guideCanvas");
    canvas.innerHTML = `
      <div class="chapter-kicker">
        <span class="chapter-kicker-tag">${cur.part} · ${cur.tag}</span>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button type="button" class="btn-mini" id="toggleGuideDoneBtn">${isDone ? "✓ 已标记精读完成" : "○ 标记本卷已读"}</button>
          <button type="button" class="btn-mini" id="clipGuideToJournalBtn">✍ 摘录要点至纪律日志</button>
        </div>
      </div>

      <h1 class="chapter-main-title">${cur.title}</h1>
      <div class="formula-banner">核心心法：${cur.keyFormula}</div>

      <div class="reading-prose">
        <p>${cur.summary}</p>
        <ul class="guide-points">
          ${cur.points.map((pt) => `<li>${pt}</li>`).join("")}
        </ul>
      </div>

      <div class="action-box">
        <strong>实战联动建议：</strong>${cur.actionTip}
      </div>

      <div class="chapter-nav-footer">
        <button type="button" class="btn btn-outline btn-xs" id="prevGuideBtn" ${state.activeGuideIdx === 0 ? "disabled" : ""}>← 上一卷</button>
        <span style="font-size:12.5px;color:var(--ink-muted);">${state.activeGuideIdx + 1} / ${sections.length}</span>
        <button type="button" class="btn btn-primary btn-xs" id="nextGuideBtn" ${state.activeGuideIdx === sections.length - 1 ? "disabled" : ""}>下一卷 →</button>
      </div>
    `;

    document.getElementById("toggleGuideDoneBtn").addEventListener("click", () => {
      if (state.readIds.has(cur.id)) state.readIds.delete(cur.id);
      else state.readIds.add(cur.id);
      saveReadIds(state.readIds);
      renderGuide();
    });

    document.getElementById("clipGuideToJournalBtn").addEventListener("click", async () => {
      const btn = document.getElementById("clipGuideToJournalBtn");
      if (window.DYNAMIC_APP && window.DYNAMIC_APP.addJournalEntry) {
        await window.DYNAMIC_APP.addJournalEntry({
          title: `读书摘录｜${cur.part}：${cur.title}`,
          content: `【核心心法】${cur.keyFormula}\n${cur.summary}`,
          mood: "沉稳坚守",
          indexNote: "第三版精解"
        });
        btn.textContent = "✓ 已写入纪律日志";
        setTimeout(() => (btn.textContent = "✍ 摘录要点至纪律日志"), 2000);
      }
    });

    const prevBtn = document.getElementById("prevGuideBtn");
    const nextBtn = document.getElementById("nextGuideBtn");
    if (prevBtn) {
      prevBtn.addEventListener("click", () => {
        if (state.activeGuideIdx > 0) {
          state.activeGuideIdx--;
          renderGuide();
          window.scrollTo({ top: 110, behavior: "smooth" });
        }
      });
    }
    if (nextBtn) {
      nextBtn.addEventListener("click", () => {
        if (state.activeGuideIdx < sections.length - 1) {
          state.readIds.add(cur.id);
          saveReadIds(state.readIds);
          state.activeGuideIdx++;
          renderGuide();
          window.scrollTo({ top: 110, behavior: "smooth" });
        }
      });
    }
    applyReadingAppearance();
  }

  /* ================= 3. 本地正版电子书解析器（TXT / MD 智能分章 + PDF） ================= */
  function escapeHtml(s) {
    return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }

  function splitTextIntoChapters(text, fallbackTitle) {
    const lines = text.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
    const headingRegex = /^(?:#{1,3}\s+.+|第[零一二三四五六七八九十百千万0-9]+[部篇卷章节回].{0,40}|(?:自序|前言|导读|序言|引子|后记|附录).*)$/;

    const chapters = [];
    let current = { title: "卷首 / 引言", paragraphs: [] };

    lines.forEach((rawLine) => {
      const line = rawLine.trim();
      if (!line) return;
      if (line.length <= 48 && headingRegex.test(line)) {
        if (current.paragraphs.length > 0) {
          chapters.push(current);
        }
        current = { title: line.replace(/^#{1,3}\s+/, ""), paragraphs: [] };
      } else {
        current.paragraphs.push(line);
      }
    });
    if (current.paragraphs.length > 0) chapters.push(current);

    // 若整本书未检测到明显章节标题，按每 45 段自动切片方便分页阅读
    if (chapters.length <= 1) {
      const allParas = chapters[0] ? chapters[0].paragraphs : [];
      if (allParas.length > 50) {
        const sliced = [];
        for (let i = 0; i < allParas.length; i += 45) {
          sliced.push({
            title: `${fallbackTitle} · 第 ${Math.floor(i / 45) + 1} 节`,
            paragraphs: allParas.slice(i, i + 45)
          });
        }
        return sliced;
      }
    }
    return chapters.length ? chapters : [{ title: fallbackTitle, paragraphs: ["（文件内容为空）"] }];
  }

  function renderLocalTextBook() {
    const book = state.localBook;
    if (!book) return;

    document.getElementById("localUploadCard").hidden = true;
    document.getElementById("localPdfWrap").hidden = true;
    document.getElementById("localTextReaderWrap").hidden = false;
    document.getElementById("localBookTitle").textContent = book.title;

    const toc = document.getElementById("localTocList");
    toc.innerHTML = book.chapters
      .map(
        (ch, idx) => `
        <button type="button" class="toc-item ${idx === state.activeLocalChapIdx ? "active" : ""}" data-lidx="${idx}">
          <div class="toc-item-meta"><span>章节 ${idx + 1}</span><span>${ch.paragraphs.length} 段</span></div>
          <strong>${escapeHtml(ch.title)}</strong>
        </button>
      `
      )
      .join("");

    toc.querySelectorAll(".toc-item").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.activeLocalChapIdx = Number(btn.dataset.lidx);
        renderLocalTextBook();
        window.scrollTo({ top: 110, behavior: "smooth" });
      });
    });

    const cur = book.chapters[state.activeLocalChapIdx] || book.chapters[0];
    const canvas = document.getElementById("localTextCanvas");
    canvas.innerHTML = `
      <div class="chapter-kicker">
        <span class="chapter-kicker-tag">本地个人书库 · 第 ${state.activeLocalChapIdx + 1} / ${book.chapters.length} 节</span>
        <button type="button" class="btn-mini" id="clipLocalSelectionBtn">✍ 摘录选中文本（或本章首段）至纪律日志</button>
      </div>
      <h1 class="chapter-main-title">${escapeHtml(cur.title)}</h1>
      <div class="reading-prose">
        ${cur.paragraphs.map((p) => `<p>${escapeHtml(p)}</p>`).join("")}
      </div>
      <div class="chapter-nav-footer">
        <button type="button" class="btn btn-outline btn-xs" id="prevLocalBtn" ${state.activeLocalChapIdx === 0 ? "disabled" : ""}>← 上一节</button>
        <span style="font-size:12.5px;color:var(--ink-muted);">${state.activeLocalChapIdx + 1} / ${book.chapters.length}</span>
        <button type="button" class="btn btn-primary btn-xs" id="nextLocalBtn" ${state.activeLocalChapIdx === book.chapters.length - 1 ? "disabled" : ""}>下一节 →</button>
      </div>
    `;

    document.getElementById("clipLocalSelectionBtn").addEventListener("click", async () => {
      const sel = (window.getSelection ? window.getSelection().toString() : "").trim();
      const excerpt = sel || cur.paragraphs.slice(0, 2).join("\n").slice(0, 240);
      const btn = document.getElementById("clipLocalSelectionBtn");
      if (window.DYNAMIC_APP && window.DYNAMIC_APP.addJournalEntry) {
        await window.DYNAMIC_APP.addJournalEntry({
          title: `原书摘录｜${cur.title.slice(0, 32)}`,
          content: excerpt,
          mood: "复盘反思",
          indexNote: book.title
        });
        btn.textContent = "✓ 已保存摘录至纪律日志";
        setTimeout(() => (btn.textContent = "✍ 摘录选中文本（或本章首段）至纪律日志"), 2000);
      }
    });

    document.getElementById("prevLocalBtn").addEventListener("click", () => {
      if (state.activeLocalChapIdx > 0) {
        state.activeLocalChapIdx--;
        renderLocalTextBook();
        window.scrollTo({ top: 110, behavior: "smooth" });
      }
    });
    document.getElementById("nextLocalBtn").addEventListener("click", () => {
      if (state.activeLocalChapIdx < book.chapters.length - 1) {
        state.activeLocalChapIdx++;
        renderLocalTextBook();
        window.scrollTo({ top: 110, behavior: "smooth" });
      }
    });

    applyReadingAppearance();
  }

  function handleLocalBookFile(file) {
    if (!file) return;
    const lowerName = file.name.toLowerCase();
    const baseTitle = file.name.replace(/\.[^.]+$/, "");

    if (lowerName.endsWith(".pdf")) {
      if (state.pdfBlobUrl) URL.revokeObjectURL(state.pdfBlobUrl);
      state.pdfBlobUrl = URL.createObjectURL(file);
      document.getElementById("localUploadCard").hidden = true;
      document.getElementById("localTextReaderWrap").hidden = true;
      document.getElementById("localPdfWrap").hidden = false;
      document.getElementById("pdfTitleLabel").textContent = file.name;
      document.getElementById("pdfFrame").src = state.pdfBlobUrl;
      return;
    }

    const reader = new FileReader();
    reader.onload = async (e) => {
      const buf = e.target.result;
      let text = "";
      try {
        text = new TextDecoder("utf-8", { fatal: true }).decode(buf);
      } catch (_) {
        text = new TextDecoder("gb18030").decode(buf);
      }
      const chapters = splitTextIntoChapters(text, baseTitle);
      state.localBook = {
        title: baseTitle,
        chapters,
        savedAt: new Date().toLocaleString("zh-CN", { hour12: false }).slice(0, 16)
      };
      state.activeLocalChapIdx = 0;
      if (text.length < 4000000) {
        await savePersonalBookToDb(state.localBook);
      }
      renderLocalTextBook();
    };
    reader.readAsArrayBuffer(file);
  }

  function searchInLocalBook(query) {
    const box = document.getElementById("bookSearchResults");
    const q = query.trim().toLowerCase();
    if (!q || !state.localBook) {
      box.hidden = true;
      box.innerHTML = "";
      return;
    }
    const hits = [];
    state.localBook.chapters.forEach((ch, idx) => {
      for (const p of ch.paragraphs) {
        const pos = p.toLowerCase().indexOf(q);
        if (pos !== -1) {
          const start = Math.max(0, pos - 16);
          hits.push({
            idx,
            title: ch.title,
            snippet: p.slice(start, pos + 44)
          });
          break;
        }
      }
    });

    box.hidden = false;
    if (!hits.length) {
      box.innerHTML = `<div style="font-size:12px;color:var(--ink-muted);padding:6px;">未检索到匹配段落</div>`;
      return;
    }
    box.innerHTML = hits
      .slice(0, 20)
      .map(
        (h) => `
        <button type="button" class="sr-item" data-sidx="${h.idx}">
          <strong>${escapeHtml(h.title.slice(0, 22))}</strong><br />
          <span style="color:var(--ink-secondary);">...${escapeHtml(h.snippet)}...</span>
        </button>
      `
      )
      .join("");
    box.querySelectorAll(".sr-item").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.activeLocalChapIdx = Number(btn.dataset.sidx);
        renderLocalTextBook();
      });
    });
  }

  async function initSavedBookBar() {
    const saved = await loadPersonalBookFromDb();
    const bar = document.getElementById("savedBookBar");
    if (saved && saved.chapters && saved.chapters.length) {
      bar.hidden = false;
      bar.innerHTML = `
        <span>📚 检测到上次已保存在本机书库的个人电子书：<strong>${escapeHtml(saved.title)}</strong>（共 ${saved.chapters.length} 节，保存于 ${saved.savedAt || ""}）</span>
        <div style="display:flex;gap:10px;">
          <button type="button" class="btn btn-primary btn-xs" id="resumeSavedBookBtn">继续阅读</button>
          <button type="button" class="btn-text" id="deleteSavedBookBtn">清除缓存</button>
        </div>
      `;
      document.getElementById("resumeSavedBookBtn").addEventListener("click", () => {
        state.localBook = saved;
        state.activeLocalChapIdx = 0;
        renderLocalTextBook();
      });
      document.getElementById("deleteSavedBookBtn").addEventListener("click", async () => {
        await clearPersonalBookDb();
        bar.hidden = true;
      });
    }
  }

  function switchMode(mode) {
    state.mode = mode;
    document.querySelectorAll(".mode-tab").forEach((t) => t.classList.toggle("active", t.dataset.rmode === mode));
    document.getElementById("guideModeSection").hidden = mode !== "guide";
    document.getElementById("localModeSection").hidden = mode !== "local";
  }

  function init() {
    document.querySelectorAll(".mode-tab").forEach((tab) => {
      tab.addEventListener("click", () => switchMode(tab.dataset.rmode));
    });

    // 字号与护眼主题
    document.getElementById("fontDecBtn").addEventListener("click", () => {
      state.fontSize = Math.max(13, state.fontSize - 1);
      applyReadingAppearance();
    });
    document.getElementById("fontIncBtn").addEventListener("click", () => {
      state.fontSize = Math.min(22, state.fontSize + 1);
      applyReadingAppearance();
    });
    document.querySelectorAll(".theme-dot").forEach((dot) => {
      dot.addEventListener("click", () => {
        document.querySelectorAll(".theme-dot").forEach((d) => d.classList.remove("active"));
        dot.classList.add("active");
        state.theme = dot.dataset.rtheme;
        applyReadingAppearance();
      });
    });

    // 本地书上传交互
    const dz = document.getElementById("bookDropzone");
    const fi = document.getElementById("bookFileInput");
    document.getElementById("chooseBookBtn").addEventListener("click", (e) => {
      e.stopPropagation();
      fi.click();
    });
    dz.addEventListener("click", () => fi.click());
    dz.addEventListener("dragover", (e) => {
      e.preventDefault();
      dz.classList.add("drag-over");
    });
    dz.addEventListener("dragleave", () => dz.classList.remove("drag-over"));
    dz.addEventListener("drop", (e) => {
      e.preventDefault();
      dz.classList.remove("drag-over");
      if (e.dataTransfer.files && e.dataTransfer.files[0]) handleLocalBookFile(e.dataTransfer.files[0]);
    });
    fi.addEventListener("change", (e) => {
      if (e.target.files && e.target.files[0]) {
        handleLocalBookFile(e.target.files[0]);
        e.target.value = "";
      }
    });

    document.getElementById("bookSearchInput").addEventListener("input", (e) => searchInLocalBook(e.target.value));
    document.getElementById("closeLocalBookBtn").addEventListener("click", () => {
      document.getElementById("localTextReaderWrap").hidden = true;
      document.getElementById("localUploadCard").hidden = false;
      initSavedBookBar();
    });
    document.getElementById("closePdfBtn").addEventListener("click", () => {
      document.getElementById("localPdfWrap").hidden = true;
      document.getElementById("localUploadCard").hidden = false;
    });

    renderGuide();
    initSavedBookBar();
  }

  document.addEventListener("DOMContentLoaded", init);
})();
