/**
 * 玄墨鎏金奢华视觉动效引擎 (js/luxury-fx.js)
 * 功能：
 * 1. 默认激活「玄墨鎏金」黑曜私行主题，并在顶部导航无损注入一键切换胶囊（「✦ 玄墨鎏金 / ☀ 宣纸典藏」）
 * 2. 顶部液态鎏金滚动进度条
 * 3. 背景极光与轻量级 60fps 金色星尘连线画布（自动响应主题，低功耗不卡顿）
 * 4. 实时鼠标光斑追踪卡片（Specular Spotlight）
 * 5. 丝滑视口滚动入场动画（IntersectionObserver）
 */
(function () {
  "use strict";

  const THEME_KEY = "ldx_luxury_theme_mode";

  function getSavedTheme() {
    try {
      return localStorage.getItem(THEME_KEY) || "obsidian";
    } catch (_) {
      return "obsidian";
    }
  }

  function applyTheme(mode) {
    const isObsidian = mode !== "ivory";
    document.body.classList.toggle("theme-obsidian", isObsidian);
    try {
      localStorage.setItem(THEME_KEY, isObsidian ? "obsidian" : "ivory");
    } catch (_) {}
    const btn = document.getElementById("luxThemeToggleBtn");
    if (btn) {
      btn.innerHTML = isObsidian ? "☀ 宣纸典藏" : "✦ 玄墨鎏金";
      btn.title = isObsidian ? "切换为温润宣纸雅白主题" : "切换为黑曜玄墨鎏金私行主题";
    }
  }

  function injectChrome() {
    if (!document.getElementById("luxScrollProgress")) {
      const bar = document.createElement("div");
      bar.id = "luxScrollProgress";
      document.body.appendChild(bar);
    }

    if (!document.getElementById("luxAmbientBg")) {
      const bg = document.createElement("div");
      bg.id = "luxAmbientBg";
      bg.innerHTML =
        '<div class="lux-orb lux-orb-gold"></div>' +
        '<div class="lux-orb lux-orb-crimson"></div>' +
        '<div class="lux-orb lux-orb-jade"></div>';
      document.body.insertBefore(bg, document.body.firstChild);
    }

    if (!document.getElementById("luxStarCanvas")) {
      const canvas = document.createElement("canvas");
      canvas.id = "luxStarCanvas";
      document.body.insertBefore(canvas, document.body.firstChild);
      startStarfield(canvas);
    }

    // 在顶部导航栏注入一键主题切换按钮
    const nav = document.querySelector(".main-nav");
    if (nav && !document.getElementById("luxThemeToggleBtn")) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.id = "luxThemeToggleBtn";
      btn.className = "lux-theme-toggle";
      btn.addEventListener("click", () => {
        const next = document.body.classList.contains("theme-obsidian") ? "ivory" : "obsidian";
        applyTheme(next);
      });
      nav.appendChild(btn);
    }
  }

  function initScrollProgress() {
    const bar = document.getElementById("luxScrollProgress");
    if (!bar) return;
    const onScroll = () => {
      const doc = document.documentElement;
      const max = Math.max(1, doc.scrollHeight - window.innerHeight);
      const pct = Math.min(100, Math.max(0, (window.scrollY / max) * 100));
      bar.style.width = pct.toFixed(1) + "%";
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    onScroll();
  }

  function initSpotlights() {
    const selectors = ".card, .pillars-panel, .hub-kpi, .data-feed-card, .report-section-box, .motto-strip";
    const bindAll = () => {
      document.querySelectorAll(selectors).forEach((el) => {
        if (el.dataset.luxSpotBound) return;
        el.dataset.luxSpotBound = "1";
        el.classList.add("lux-spotlight");
        el.addEventListener("mousemove", (e) => {
          const rect = el.getBoundingClientRect();
          el.style.setProperty("--mx", (e.clientX - rect.left).toFixed(0) + "px");
          el.style.setProperty("--my", (e.clientY - rect.top).toFixed(0) + "px");
        });
      });
    };
    bindAll();
    // 兼容动态渲染卡片
    const mo = new MutationObserver(() => bindAll());
    mo.observe(document.body, { childList: true, subtree: true });
  }

  function initScrollReveal() {
    if (!("IntersectionObserver" in window)) return;
    const targets = document.querySelectorAll("main > section, .hero-grid > *, .hub-kpi");
    const io = new IntersectionObserver(
      (entries) => {
        entries.forEach((ent) => {
          if (ent.isIntersecting) {
            ent.target.classList.add("lux-visible");
            io.unobserve(ent.target);
          }
        });
      },
      { threshold: 0.06, rootMargin: "0px 0px -24px 0px" }
    );
    targets.forEach((el, idx) => {
      if (idx < 2) return; // 首屏直接立现，不延迟
      el.classList.add("lux-reveal");
      io.observe(el);
    });
  }

  function startStarfield(canvas) {
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    let w = 0, h = 0;
    const particles = [];
    const COUNT = 34;

    function resize() {
      w = canvas.width = window.innerWidth;
      h = canvas.height = window.innerHeight;
    }
    resize();
    window.addEventListener("resize", resize);

    for (let i = 0; i < COUNT; i++) {
      particles.push({
        x: Math.random() * w,
        y: Math.random() * h,
        vx: (Math.random() - 0.5) * 0.28,
        vy: (Math.random() - 0.5) * 0.24,
        r: Math.random() * 1.6 + 0.6,
        alpha: Math.random() * 0.45 + 0.2
      });
    }

    function frame() {
      if (document.body.classList.contains("theme-obsidian") && !document.hidden) {
        ctx.clearRect(0, 0, w, h);
        for (let i = 0; i < particles.length; i++) {
          const p = particles[i];
          p.x += p.vx;
          p.y += p.vy;
          if (p.x < 0) p.x = w;
          if (p.x > w) p.x = 0;
          if (p.y < 0) p.y = h;
          if (p.y > h) p.y = 0;

          ctx.beginPath();
          ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(240, 207, 128, ${p.alpha})`;
          ctx.fill();

          for (let j = i + 1; j < particles.length; j++) {
            const q = particles[j];
            const dx = p.x - q.x;
            const dy = p.y - q.y;
            const dist = Math.hypot(dx, dy);
            if (dist < 145) {
              ctx.beginPath();
              ctx.moveTo(p.x, p.y);
              ctx.lineTo(q.x, q.y);
              ctx.strokeStyle = `rgba(232, 198, 120, ${((1 - dist / 145) * 0.14).toFixed(3)})`;
              ctx.lineWidth = 0.7;
              ctx.stroke();
            }
          }
        }
      }
      requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  }

  function boot() {
    injectChrome();
    applyTheme(getSavedTheme());
    initScrollProgress();
    initSpotlights();
    initScrollReveal();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
