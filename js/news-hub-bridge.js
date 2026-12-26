/**
 * 李氏每日大盘实时消息分析台 · 非破坏性数据中枢接入桥 v2 (js/news-hub-bridge.js)
 * 保护原则：
 * 1. 完全独立模块，绝不修改、不覆盖原有 8080 端口服务及 news.js / news-engine.js 的核心逻辑。
 * 2. 连接独立 8090 端口（Python 3.14 + FastAPI + SQLite 智能市场数据中枢），故障时不影响原有页面。
 * 3. 在原有大盘页面无损新增：
 *    - 实时/延迟/历史/不可用状态清晰区分的行情与国际市场条（含北证50）
 *    - 数据更新时间、来源标识与 A/B/C/D 四级可信度徽章
 *    - 六大重点产业雷达（含公开订单证据核验状态）
 *    - 政策变化追踪 + 新闻与公告关联 + 历史事件快速检索 + 最新 AI 八段式研报摘要
 */
(function () {
  'use strict';

  var loc = window.location;
  var isGithubPages = /\.github\.io$/i.test(loc.hostname);
  var isLocalOldPort =
    loc.protocol === 'file:' ||
    ((loc.hostname === '127.0.0.1' || loc.hostname === 'localhost') &&
      ['8080', '8081', '8082', '8083'].indexOf(loc.port) >= 0);
  var HUB_BASE = isLocalOldPort ? 'http://127.0.0.1:8090' : loc.origin;
  var hubBaseReady = !isGithubPages;
  var snapshotData = null;

  function resolveCloudBase() {
    if (hubBaseReady) return Promise.resolve(HUB_BASE);
    hubBaseReady = true;
    try {
      var saved = (localStorage.getItem('ldx_cloud_hub_url') || '').trim().replace(/\/+$/, '');
      if (saved && /^https?:\/\//i.test(saved)) {
        HUB_BASE = saved;
        return Promise.resolve(HUB_BASE);
      }
    } catch (_) {}
    return fetch('data/hub-config.json?t=' + Date.now())
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (cfg) {
        if (cfg && cfg.cloudHubUrl) HUB_BASE = String(cfg.cloudHubUrl).trim().replace(/\/+$/, '');
        return HUB_BASE;
      })
      .catch(function () { return HUB_BASE; });
  }

  var GRADE_META = {
    A: { label: 'A级·官方原始', bg: '#fdecea', color: '#b8292f', border: '#f5c2c7' },
    B: { label: 'B级·授权服务', bg: '#e8f0fe', color: '#1d4ed8', border: '#b6d4fe' },
    C: { label: 'C级·第三方公开', bg: '#fff4e5', color: '#b45309', border: '#ffd599' },
    D: { label: 'D级·未核实(隔离)', bg: '#f3f4f6', color: '#4b5563', border: '#d1d5db' }
  };

  var STATUS_META = {
    realtime: { label: '实时数据', bg: '#e8f5e9', color: '#15803d' },
    delayed: { label: '延迟数据', bg: '#fff8e1', color: '#b45309' },
    historical: { label: '历史数据', bg: '#e3f2fd', color: '#1d4ed8' },
    unavailable: { label: '不可用数据', bg: '#fdecea', color: '#b8292f' }
  };

  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function gradeBadge(g) {
    var m = GRADE_META[String(g || 'D').toUpperCase()] || GRADE_META.D;
    return '<span style="display:inline-block;padding:2px 7px;border-radius:999px;font-size:11px;font-weight:700;background:' + m.bg + ';color:' + m.color + ';border:1px solid ' + m.border + ';">' + esc(m.label) + '</span>';
  }

  function statusBadge(st) {
    var m = STATUS_META[st] || STATUS_META.unavailable;
    return '<span style="display:inline-block;padding:2px 6px;border-radius:4px;font-size:10.5px;font-weight:700;background:' + m.bg + ';color:' + m.color + ';">' + esc(m.label) + '</span>';
  }

  function fetchJson(path, opts, ms) {
    return resolveCloudBase().then(function (base) {
      return new Promise(function (resolve, reject) {
        var done = false;
        var timer = setTimeout(function () {
          if (!done) { done = true; reject(new Error('数据中枢响应超时')); }
        }, ms || 6000);
        fetch(base + path, opts || {})
          .then(function (r) {
            if (done) return;
            done = true;
            clearTimeout(timer);
            if (!r.ok) { reject(new Error('HTTP ' + r.status)); return; }
            return r.json().then(function (j) { resolve({ ok: true, data: j }); });
          })
          .catch(function (e) {
            if (done) return;
            done = true;
            clearTimeout(timer);
            reject(e);
          });
      });
    });
  }

  function ensureContainer() {
    var existing = document.getElementById('ldxDataHubPanel');
    if (existing) return existing;

    var anchor = document.getElementById('live-dashboard');
    if (!anchor || !anchor.parentNode) return null;

    var sec = document.createElement('section');
    sec.id = 'ldxDataHubPanel';
    sec.className = 'section';
    sec.style.paddingTop = '18px';
    sec.style.paddingBottom = '20px';
    sec.style.borderBottom = '1px solid rgba(28,33,39,0.08)';
    sec.style.background = 'linear-gradient(180deg, rgba(250,247,242,0.95), rgba(255,255,255,0.98))';
    sec.innerHTML =
      '<div class="container">' +
      '  <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:12px;margin-bottom:12px;">' +
      '    <div>' +
      '      <span style="display:inline-block;font-size:11px;font-weight:700;letter-spacing:0.06em;color:#b8292f;">SMART DATA HUB BRIDGE · 独立 8090 端口 · 无损接入原 8080 页面</span>' +
      '      <h2 style="margin:4px 0 2px;font-size:19px;font-family:\'Noto Serif SC\',serif;">李大霄投资战略（第三版）智能市场数据中枢 · 实时研究全景层</h2>' +
      '      <p style="margin:0;font-size:12.5px;color:#57606a;">' +
      '        <strong>严格边界：</strong>清晰区分 <span style="color:#15803d;font-weight:700;">实时数据</span> / <span style="color:#b45309;font-weight:700;">延迟数据</span> / <span style="color:#1d4ed8;font-weight:700;">历史数据</span> / <span style="color:#b8292f;font-weight:700;">不可用数据</span>，D级未核实数据自动隔离；客观事实与下方李氏情绪/AI推演严格分离。' +
      '      </p>' +
      '    </div>' +
      '    <div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;">' +
      '      <button type="button" class="btn-sm" id="hubBridgeRefreshBtn">↻ 触发行情与快讯采集</button>' +
      '      <a href="data-hub.html" class="btn-sm" style="text-decoration:none;">📊 11类数据中心</a>' +
      '      <a href="api-manager.html" class="btn-sm" style="text-decoration:none;">🔌 API管理</a>' +
      '      <a href="ai-analysis.html" class="btn-sm" style="text-decoration:none;">🧠 AI分析中心</a>' +
      '      <a href="industry-chain.html" class="btn-sm" style="text-decoration:none;">🔗 六大产业链</a>' +
      '    </div>' +
      '  </div>' +
      '  <div id="hubBridgeStatusStrip" style="display:flex;flex-wrap:wrap;gap:10px;align-items:center;padding:9px 12px;border-radius:8px;background:#fff;border:1px solid #e1e4e8;font-size:12.5px;margin-bottom:10px;">正在连接 8090 数据中枢...</div>' +
      '  <div id="hubBridgeFaultBox" hidden style="padding:9px 12px;border-radius:8px;background:#fff5f5;border:1px solid #feb2b2;color:#9b2c2c;font-size:12px;margin-bottom:10px;"></div>' +
      '  <div id="hubBridgeQuotesRow" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(165px,1fr));gap:8px;margin-bottom:12px;"></div>' +
      '  <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:10px;margin-bottom:10px;">' +
      '    <div style="background:#fff;border:1px solid #e1e4e8;border-radius:8px;padding:11px 12px;">' +
      '      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;"><strong style="font-size:13px;">🔗 六大重点产业雷达与真实订单证据</strong><a href="industry-chain.html" style="font-size:11.5px;color:#1d4ed8;">全部档案 ↗</a></div>' +
      '      <div id="hubBridgeChainsBox" style="font-size:12px;color:#57606a;">加载中...</div>' +
      '    </div>' +
      '    <div style="background:#fff;border:1px solid #e1e4e8;border-radius:8px;padding:11px 12px;">' +
      '      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;"><strong style="font-size:13px;">🏛️ 政策追踪 · 公告关联 · 历史事件查询</strong><a href="data-hub.html" style="font-size:11.5px;color:#1d4ed8;">11类数据 ↗</a></div>' +
      '      <div style="display:flex;gap:6px;margin-bottom:8px;">' +
      '        <input id="hubBridgeSearchInput" type="search" placeholder="检索历史事件/政策/公告关键词..." style="flex:1;padding:5px 8px;border:1px solid #d0d7de;border-radius:6px;font-size:12px;" />' +
      '        <button type="button" class="btn-sm" id="hubBridgeSearchBtn">查历史</button>' +
      '      </div>' +
      '      <div id="hubBridgePolicyBox" style="font-size:12px;color:#57606a;max-height:160px;overflow-y:auto;">加载中...</div>' +
      '    </div>' +
      '    <div style="background:#fff;border:1px solid #e1e4e8;border-radius:8px;padding:11px 12px;">' +
      '      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;"><strong style="font-size:13px;">🧠 最新 AI 八段式研报摘要（事实与推断分离）</strong><a href="ai-analysis.html" style="font-size:11.5px;color:#1d4ed8;">打开研报 ↗</a></div>' +
      '      <div id="hubBridgeAiBox" style="font-size:12px;color:#57606a;max-height:180px;overflow-y:auto;">加载中...</div>' +
      '    </div>' +
      '  </div>' +
      '</div>';

    anchor.parentNode.insertBefore(sec, anchor);

    document.getElementById('hubBridgeRefreshBtn').addEventListener('click', function () { loadAll(true); });
    document.getElementById('hubBridgeSearchBtn').addEventListener('click', function () { searchHistory(); });
    document.getElementById('hubBridgeSearchInput').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') searchHistory();
    });
    return sec;
  }

  function renderOffline(msg) {
    var strip = document.getElementById('hubBridgeStatusStrip');
    if (strip) {
      strip.innerHTML =
        '<span style="color:#b45309;font-weight:700;">⚠ 独立数据中枢 (8090) 当前未启动</span>' +
        '<span style="color:#57606a;">（' + esc(msg) + '）。原有 8080 端口大盘分析台完全不受影响正常运行；双击根目录 <code>启动数据中枢.bat</code> 即可开启 Python 3.14 + FastAPI + SQLite 11类数据中枢。</span>';
    }
    var cb = document.getElementById('hubBridgeChainsBox');
    var pb = document.getElementById('hubBridgePolicyBox');
    var ab = document.getElementById('hubBridgeAiBox');
    if (cb) cb.textContent = '数据中枢离线（不可用数据，不展示虚构内容）';
    if (pb) pb.textContent = '数据中枢离线';
    if (ab) ab.textContent = '数据中枢离线';
  }

  function searchHistory() {
    var q = (document.getElementById('hubBridgeSearchInput') || {}).value || '';
    fetchJson('/hub/api/data/feed?category=all&q=' + encodeURIComponent(q.trim()) + '&limit=12')
      .then(function (r) {
        if (r.ok && r.data && r.data.ok) renderPolicyAndEvents(r.data.items || [], q.trim());
      })
      .catch(function () {});
  }

  function renderPolicyAndEvents(items, q) {
    var box = document.getElementById('hubBridgePolicyBox');
    if (!box) return;
    var list = q ? items : items.filter(function (x) { return x.category !== 'A_market' && x.category !== 'G_global'; });
    if (!list.length) {
      box.innerHTML = '<div style="color:#57606a;">' + (q ? '未检索到匹配的历史事件或公告记录。' : '暂无已校验政策/新闻/公告入库（点击右上角触发采集）。') + '</div>';
      return;
    }
    box.innerHTML = list.slice(0, 6).map(function (it) {
      return (
        '<div style="padding:5px 0;border-bottom:1px solid #f0f2f4;">' +
        '  <div style="display:flex;gap:5px;align-items:center;flex-wrap:wrap;margin-bottom:2px;">' +
        gradeBadge(it.credibilityGrade) + statusBadge(it.dataStatus) +
        '    <a href="' + esc(it.originalUrl) + '" target="_blank" rel="noopener noreferrer" style="margin-left:auto;color:#1d4ed8;font-size:11px;">原文 ↗</a>' +
        '  </div>' +
        '  <div style="font-weight:600;color:#1f2328;">' + esc(it.title) + '</div>' +
        '  <div style="font-size:11px;color:#57606a;">来源：' + esc(it.sourceName) + ' · 发布：' + esc(it.publishedAt) + '</div>' +
        '</div>'
      );
    }).join('');
  }

  function loadAll(triggerCollect) {
    ensureContainer();
    var prep = triggerCollect
      ? fetchJson('/hub/api/collector/run', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ category: 'A_market', force: true })
        }, 12000).catch(function () { return null; })
      : Promise.resolve(null);

    prep.then(function () {
      return Promise.all([
        fetchJson('/hub/api/health'),
        fetchJson('/hub/api/data/feed?category=all&limit=40'),
        fetchJson('/hub/api/industry-chains'),
        fetchJson('/hub/api/ai-analysis/reports?limit=3')
      ]);
    }).then(function (arr) {
      var h = arr[0].data, feed = arr[1].data, chains = arr[2].data, reports = arr[3].data;
      var strip = document.getElementById('hubBridgeStatusStrip');
      if (strip) {
        strip.innerHTML =
          '<span style="color:#15803d;font-weight:700;">● 8090 FastAPI 数据中枢在线 (Python ' + esc(h.pythonVersion) + ' / ' + esc(h.dbDialect) + ')</span>' +
          '<span>更新时间：<strong>' + esc(feed.updatedAt) + '</strong></span>' +
          '<span>入库校验记录：<strong>' + esc(h.collectedCount) + ' 条</strong></span>' +
          '<span style="padding:2px 7px;border-radius:5px;background:#fff8c5;color:#7d4e00;">' + esc(feed.quoteDelayNotice) + '</span>';
      }

      var faultBox = document.getElementById('hubBridgeFaultBox');
      var trulyFailed = (feed.failedEndpoints || []).filter(function (f) { return f.connectionStatus === 'failed'; });
      if (faultBox) {
        if (trulyFailed.length) {
          faultBox.hidden = false;
          faultBox.innerHTML = '<strong>🚨 不可用数据源警示（绝不自动生成替代数据）：</strong> ' +
            trulyFailed.slice(0, 4).map(function (f) { return esc(f.name) + '(' + esc(f.error) + ')'; }).join(' ｜ ');
        } else {
          faultBox.hidden = true;
        }
      }

      // A股 + 国际市场卡片（含北证50）
      var qRow = document.getElementById('hubBridgeQuotesRow');
      var quotes = (feed.items || []).filter(function (x) { return x.category === 'A_market' || x.category === 'G_global'; });
      if (qRow) {
        if (!quotes.length) {
          qRow.innerHTML = '<div style="grid-column:1/-1;padding:8px 12px;border-radius:8px;background:#f6f8fa;border:1px dashed #d0d7de;font-size:12px;color:#57606a;">' +
            statusBadge('unavailable') + ' 8090 数据库尚无实时/延迟行情入库（绝不虚构模拟行情）。点击「↻ 触发行情与快讯采集」拉取上证/深证/沪深300/创业板指/科创50/北证50真实数据。</div>';
        } else {
          qRow.innerHTML = quotes.slice(0, 6).map(function (q) {
            var p = q.payload || {};
            var pct = Number(p.pct);
            var color = isNaN(pct) ? '#1f2328' : (pct >= 0 ? '#cf222e' : '#15803d');
            return (
              '<div style="padding:9px 10px;border-radius:8px;background:#fff;border:1px solid #e1e4e8;">' +
              '  <div style="display:flex;justify-content:space-between;gap:4px;margin-bottom:4px;"><strong style="font-size:12.5px;">' + esc(p.name || q.title) + '</strong>' + statusBadge(q.dataStatus) + '</div>' +
              '  <div style="font-family:\'JetBrains Mono\',monospace;font-size:15px;font-weight:700;color:' + color + ';">' + esc(p.price != null ? p.price : '--') +
              '    <span style="font-size:11.5px;">' + (isNaN(pct) ? '' : ((pct >= 0 ? '+' : '') + pct.toFixed(2) + '%')) + '</span></div>' +
              '  <div style="font-size:10.5px;color:#57606a;margin-top:3px;">' + gradeBadge(q.credibilityGrade) + ' ' + esc(q.sourceName) + '</div>' +
              '</div>'
            );
          }).join('');
        }
      }

      // 六大产业链雷达
      var cBox = document.getElementById('hubBridgeChainsBox');
      if (cBox && chains && chains.items) {
        cBox.innerHTML = chains.items.map(function (ch) {
          var evTag = ch.has_verified_order_evidence
            ? '<span style="color:#15803d;font-weight:700;">✓ 公开订单证据 ' + ch.order_evidences.length + ' 条</span>'
            : '<span style="color:#b45309;">○ 暂无公开订单证据</span>';
          return '<div style="display:flex;justify-content:space-between;padding:4px 0;border-bottom:1px solid #f0f2f4;"><strong>' + esc(ch.sector_name) + '</strong>' + evTag + '</div>';
        }).join('');
      }

      renderPolicyAndEvents(feed.items || [], '');

      // 最新 AI 研报摘要
      var aBox = document.getElementById('hubBridgeAiBox');
      if (aBox && reports) {
        var rList = reports.items || [];
        if (!rList.length) {
          aBox.innerHTML = '<div>尚无 AI 八段式研报。前往 <a href="ai-analysis.html">AI 分析中心</a> 一键生成（严格区分客观事实与推演，自动排除 D 级数据）。</div>';
        } else {
          var latest = rList[0];
          aBox.innerHTML =
            '<div style="font-weight:700;color:#1f2328;margin-bottom:4px;">' + esc(latest.title) + '</div>' +
            '<div style="font-size:11px;color:#15803d;margin-bottom:4px;">已排除 D级未核实数据 ' + esc(latest.excluded_d_grade_count) + ' 条 ｜ 模式：' + esc(latest.analysis_mode) + '</div>' +
            '<div style="white-space:pre-line;font-size:11.5px;line-height:1.5;color:#333;">' + esc((latest.sections && latest.sections['【客观事实】'] || '').slice(0, 260)) + '...</div>';
        }
      }
    }).catch(function (e) {
      renderOffline(e && e.message ? e.message : '连接失败');
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () { loadAll(false); });
  } else {
    loadAll(false);
  }
})();
