/* ============================================================
   app.js：页面逻辑（第二版）
   ------------------------------------------------------------
   结构（从上到下）：
     1. 状态 state：页面上所有数据都放在这一个对象里
     2. 工具函数：转义、时间格式、把接口返回的检测结果整理成页面用的格式
     3. 视图：登录页 / 总览 / 目标详情 / 接口文档（都是根据 state 生成 HTML）
     4. 弹窗：添加 / 编辑 / 删除确认
     5. 数据加载：调用 api.js，把结果放进 state，再重新渲染
     6. 实时推送：收到 WebSocket 消息后更新 state
     7. 事件：点击、提交、输入、悬停
     8. 路由：#/login 登录 · #/ 总览 · #/targets/5 详情 · #/docs 接口文档
   立体三层图在 js/scene.js，接口在 js/api.js（模拟后端在 js/mock.js）。
   原则：所有用户输入的内容在放进 HTML 前都要经过 esc() 转义，防止 XSS 攻击。
   ============================================================ */
(function () {
  'use strict';
  var api = NM.api;
  var KEYS = ['icmp', 'tcp', 'http'];
  var LAYER = { icmp: '网络层', tcp: '传输层', http: '应用层' };
  var FK = { network: 'icmp', transport: 'tcp', application: 'http' };      // 诊断 → 故障所在层
  var DIAG = { ok: '正常', network: '网络层故障', transport: '传输层故障', application: '应用层故障' };
  var HISTORY = 120;   // 详情页最多取多少次检测（30 秒一次，就是 1 小时）
  var SUMMARY = 60;    // 总览页每个目标取多少次检测（用来算"最近变化"和故障开始时间）
  var reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  var root = document.getElementById('root'), dlg = document.getElementById('dlg');

  // ============ 1. 状态 ============
  var state = {
    user: api.hasToken() ? api.getUser() : null,
    route: { view: 'login' },
    targets: [],          // GET /targets 的结果（latest 已整理成页面格式）
    history: {},          // history[目标id] = 检测结果，旧的在前
    complete: {},         // complete[目标id] = true 表示已经取回了这个目标的全部检测记录
    loaded: false,
    live: 'connecting',   // 实时连接状态：live / connecting / offline / mock
    authTab: 'login', authError: '', busy: false,
    collapsed: innerWidth < 900,
    range: 30, rows: 10   // 详情页：趋势图显示多少次、历史表显示多少行
  };
  var scene = null, stopLive = null;

  // ============ 2. 工具函数 ============
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function hms(ms) { return new Date(ms).toLocaleTimeString('zh-CN', { hour12: false }); }
  // 时刻：今天只写时间，不是今天的前面加上日期（后端不一定一直开着，记录可能跨好几天）
  function when(ms) { var d = new Date(ms); return d.toDateString() === new Date().toDateString() ? hms(ms) : (d.getMonth() + 1) + '/' + d.getDate() + ' ' + hms(ms); }
  function ymd(ms) { return new Date(ms).toLocaleDateString('zh-CN'); }
  function ago(ms) { var s = Math.max(0, Math.round((Date.now() - ms) / 1000)); return s < 60 ? s + ' 秒前' : s < 3600 ? Math.floor(s / 60) + ' 分钟前' : Math.floor(s / 3600) + ' 小时前'; }

  // 把后端返回的错误代码翻译成中文
  var ERR_TEXT = { timeout: '超时', ECONNREFUSED: '连接被拒绝', ECONNRESET: '连接被重置', ETIMEDOUT: '连接超时', ENOTFOUND: '域名无法解析', EAI_AGAIN: '域名解析失败', EHOSTUNREACH: '主机不可达', ENETUNREACH: '网络不可达' };
  function errText(e) { return ERR_TEXT[e] || e || '失败'; }

  // 接口返回的检测结果 → 页面用的格式：
  //   { id, time: 毫秒, icmp/tcp/http: { s: 'up'|'down'|'skip', ms, e: 中文错误, code: 原始错误, status: HTTP 状态码 }, diag }
  function norm(c) {
    if (!c) return null;
    var o = { id: c.id, time: Date.parse(c.time), diag: c.diagnosis };
    KEYS.forEach(function (k) {
      var r = c[k] || {};
      o[k] = { s: r.status === 'skipped' ? 'skip' : r.status, ms: r.latencyMs, e: errText(r.error), code: r.error, status: r.statusCode };
    });
    return o;
  }
  function normTarget(t) { var o = Object.assign({}, t); o.latest = norm(t.latest); o.createdAt = Date.parse(t.createdAt); return o; }
  function findTarget(id) { for (var i = 0; i < state.targets.length; i++) if (state.targets[i].id === id) return state.targets[i]; return null; }
  function hist(t) { return state.history[t.id] || []; }
  function faultKey(c) { return c ? FK[c.diag] : null; }
  // 故障从什么时候开始：从最新往回找，连续是同一种故障的最早那次
  // 取回的记录全是这种故障时，真正的开始时间还要更早，所以标成"至少 N 次"
  function since(t) {
    var c = t.latest; if (!c || c.diag === 'ok') return null;
    var cs = hist(t), k = cs.length - 1;
    if (k < 0 || cs[k].id !== c.id) return { time: c.time, count: 1, text: '1 次' };
    while (k > 0 && cs[k - 1].diag === c.diag) k--;
    var n = cs.length - k, capped = k === 0 && !state.complete[t.id];
    return { time: cs[k].time, count: n, capped: capped, text: n + (capped ? '+' : '') + ' 次' };
  }
  // 用一句话说明发生了什么
  function explain(t, c) {
    if (!c) return '刚添加，等待首次检测。';
    if (c.diag === 'network') return 'ping ' + t.host + ' ' + c.icmp.e + '，主机不可达。可能是主机已关机、网络断开，或对方屏蔽了 ICMP。';
    if (c.diag === 'transport') return '主机在线（ping ' + c.icmp.ms + ' ms），但 TCP ' + t.port + ' 端口' + c.tcp.e + '。服务可能没启动，或被防火墙拦截。';
    if (c.diag === 'application') return 'TCP 连接正常，但 HTTP ' + (c.http.status ? '返回 ' + c.http.status : '请求' + c.http.e) + '。服务在运行，程序本身出错了。';
    return '三层检测全部通过，' + (t.url ? '网站访问正常。' : '主机和端口都可用（没有配置 HTTP 检测）。');
  }
  // 详情页每一层的说明
  function layerDetail(t, c, k) {
    var r = c[k];
    if (k === 'icmp') return r.s === 'up' ? 'ping 可达 · ' + r.ms + ' ms' : 'ping ' + t.host + ' ' + r.e;
    if (k === 'tcp') return r.s === 'up' ? '连接 ' + t.port + ' 端口成功 · ' + r.ms + ' ms' : r.s === 'down' ? '连接 ' + t.port + ' 端口' + r.e + (r.code ? '（' + r.code + '）' : '') : '下层已失败，本次未检测';
    return r.s === 'up' ? 'GET 返回 ' + r.status + ' · ' + r.ms + ' ms' : r.s === 'down' ? (r.status ? 'GET 返回 ' + r.status : '请求' + r.e) : (t.url ? '下层已失败，本次未检测' : '没有配置 HTTP 检测地址');
  }
  // 只在内容真的变了时才替换 DOM：实时推送很频繁，整块重建会让页面闪一下、打断悬停
  function setHTML(el, html) {
    if (!el || el.__html === html) return false;
    el.innerHTML = html; el.__html = html;
    return true;
  }
  function setText(el, text) { if (el && el.textContent !== text) el.textContent = text; }
  function sceneList() { return state.targets.map(function (t) { return { id: t.id, name: t.name, url: t.url, latest: t.latest }; }); }

  function toast(msg) {
    var old = document.querySelector('.toast'); if (old) old.remove();
    var el = document.createElement('div'); el.className = 'toast'; el.setAttribute('role', 'status'); el.textContent = msg;
    document.body.appendChild(el);
    if (window.gsap && !reduce) gsap.from(el, { y: 16, opacity: 0, duration: .35, ease: 'power3.out' });
    clearTimeout(toast.t); toast.t = setTimeout(function () { el.remove(); }, 2600);
  }
  // 入场动画：动画期间关掉元素自身的 CSS 过渡（否则两者抢同一个属性，元素可能卡在透明），结束后清掉内联样式
  function enter(sel, opts) {
    if (!window.gsap || reduce) return;
    var els = gsap.utils.toArray(sel);
    els.forEach(function (e) { e.style.transition = 'none'; });
    gsap.from(els, Object.assign({ y: 18, opacity: 0, duration: .6, ease: 'power3.out', stagger: .06, clearProps: 'opacity,transform,transition' }, opts || {}));
  }

  // 线条图标
  var I = {
    logo: '<svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15.5 3 11l9-4.5 9 4.5z" fill="currentColor"/><path d="M3 14.5 12 19l9-4.5" fill="none" stroke="currentColor" stroke-width="1.5" opacity=".55"/><path d="M3 4 12 8.5 21 4" fill="none" stroke="currentColor" stroke-width="1.5" opacity=".3"/></svg>',
    panel: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="3"/><path d="M9 4v16"/></svg>',
    plus: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
    layers: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="M12 13.5 3 9l9-4.5L21 9z"/><path d="M3 13l9 4.5 9-4.5"/><path d="M3 17l9 4.5 9-4.5" opacity=".5"/></svg>',
    doc: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="M6 3h9l4 4v14H6z"/><path d="M9 12h7M9 16h5"/></svg>',
    moon: '<svg class="moon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/></svg>',
    sun: '<svg class="sun" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/></svg>',
    out: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10"/></svg>',
    refresh: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-2.6-6.4"/><path d="M21 4v5h-5"/></svg>',
    close: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>',
    edit: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16v4z"/></svg>',
    trash: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg>'
  };
  var themeBtn = '<button class="icon-btn theme" type="button" data-action="theme" aria-label="切换白天 / 黑夜" title="切换白天 / 黑夜">' + I.moon + I.sun + '</button>';

  // ============ 3. 视图 ============

  // ---------- 登录 / 注册 ----------
  function renderLogin() {
    var reg = state.authTab === 'register', demo = api.isMock && !reg;
    document.title = (reg ? '注册' : '登录') + ' · net-monitor';
    root.innerHTML =
      '<div class="login">' +
        '<div class="corner">' + themeBtn + '</div>' +
        '<section class="login-left"><canvas id="hero" aria-hidden="true"></canvas>' +
          '<span class="brand">' + I.logo + 'net-monitor</span>' +
          '<div class="login-copy"><h1>看清网络<br>断在哪一层</h1>' +
            '<p>定时对每台主机和服务做三层检测。出故障时立刻告警，并指出问题出在网络层、传输层还是应用层。</p>' +
            '<div class="layers-legend"><span><i class="dot" style="background:var(--l-icmp)"></i>ICMP · 网络层</span><span><i class="dot" style="background:var(--l-tcp)"></i>TCP · 传输层</span><span><i class="dot" style="background:var(--l-http)"></i>HTTP · 应用层</span></div></div>' +
        '</section>' +
        '<section class="login-right"><form class="auth" id="auth" novalidate>' +
          '<div class="tabs" role="tablist" aria-label="登录或注册"><button type="button" role="tab" data-tab="login" aria-selected="' + !reg + '">登录</button><button type="button" role="tab" data-tab="register" aria-selected="' + reg + '">注册</button></div>' +
          '<div><h2>' + (reg ? '创建账号' : '欢迎回来') + '</h2><p class="sub">' + (reg ? '注册后即可添加和管理监控目标' : '登录后查看所有监控目标的实时状态') + '</p></div>' +
          '<div class="field"><label for="u">用户名 <small>· 3–32 个字符</small></label><input id="u" name="username" autocomplete="username" value="' + (demo ? esc(NM.mock.demo.username) : '') + '"></div>' +
          '<div class="field"><label for="p">密码 <small>· 6–64 位</small></label><input id="p" name="password" type="password" autocomplete="' + (reg ? 'new-password' : 'current-password') + '" value="' + (demo ? esc(NM.mock.demo.password) : '') + '"></div>' +
          (state.authError ? '<p class="form-error" role="alert">' + esc(state.authError) + '</p>' : '') +
          '<button class="btn primary lg" type="submit"' + (state.busy ? ' disabled' : '') + '>' + (state.busy ? '请稍候…' : reg ? '注册并登录' : '登录') + '</button>' +
          (api.isMock ? '<p class="demo-hint">模拟模式：还没连接真正的后端，数据由浏览器模拟，刷新后重置。演示账号 eric / secret123 已填好。</p>' : '') +
        '</form></section>' +
      '</div>';
    if (scene) scene.destroy();
    scene = Scene(document.getElementById('hero'), { mode: 'hero', reserveTop: 70, reserveBottom: function () { var c = document.querySelector('.login-copy'); return c ? c.offsetHeight + 40 : 0; } });
    // 登录页的装饰：七个全部正常的目标
    var ok = { icmp: { s: 'up', ms: 1 }, tcp: { s: 'up', ms: 1 }, http: { s: 'up', ms: 1, status: 200 }, diag: 'ok' };
    scene.setTargets([1, 2, 3, 4, 5, 6, 7].map(function (i) { return { id: i, name: '', latest: ok }; }));
    enter('.login-copy > *, .auth > *', { stagger: .05 });
  }

  // ---------- 外壳：侧边栏 + 主区 ----------
  function shell() {
    root.innerHTML = '<div class="app' + (state.collapsed ? ' collapsed' : '') + '" id="app"><aside class="side" id="side" aria-label="侧边栏"></aside><main class="main" id="main"></main></div>';
  }
  function renderSide() {
    var side = document.getElementById('side'); if (!side) return;
    var r = state.route, ts = state.targets, bad = ts.filter(function (t) { return t.latest && t.latest.diag !== 'ok'; }).length;
    setHTML(side,
      '<div class="side-top"><span class="brand">' + I.logo + '<span class="txt">net-monitor</span></span>' +
        '<button class="icon-btn" type="button" data-action="collapse" aria-label="' + (state.collapsed ? '展开侧边栏' : '收起侧边栏') + '" aria-expanded="' + !state.collapsed + '" title="收起 / 展开">' + I.panel + '</button></div>' +
      '<button class="item new" type="button" data-action="add" title="添加目标"><span class="plus">' + I.plus + '</span><span class="txt">添加目标</span></button>' +
      '<a class="item" href="#/"' + (r.view === 'dash' ? ' aria-current="page"' : '') + ' title="总览">' + I.layers + '<span class="txt">总览</span></a>' +
      '<a class="item" href="#/docs"' + (r.view === 'docs' ? ' aria-current="page"' : '') + ' title="接口文档">' + I.doc + '<span class="txt">接口文档</span></a>' +
      '<h3><span>监控目标</span><span>' + ts.length + (bad ? ' · ' + bad + ' 个故障' : '') + '</span></h3>' +
      '<nav class="targets" aria-label="监控目标">' + ts.map(function (t) {
        var k = faultKey(t.latest);
        return '<a class="item tgt" href="#/targets/' + t.id + '" data-id="' + t.id + '" title="' + esc(t.name) + '"' + (r.view === 'detail' && r.id === t.id ? ' aria-current="page"' : '') + '>' +
          '<span class="nm"><i class="dot" style="' + (k ? 'background:var(--l-' + k + ')' : t.latest ? '' : 'background:var(--muted)') + '"></i><span class="txt">' + esc(t.name) + '</span></span>' +
          (k ? '<span class="tag" style="background:var(--l-' + k + '-bg);color:var(--l-' + k + ')">' + LAYER[k] + '</span>' : '') + '</a>';
      }).join('') + '</nav>' +
      '<div class="side-foot"><span class="avatar" title="' + esc(state.user) + '">' + esc(String(state.user || '?').charAt(0).toUpperCase()) + '</span>' +
        '<span class="who"><b>' + esc(state.user) + '</b><span>' + (api.isMock ? '模拟模式' : '已登录') + '</span></span>' + themeBtn +
        '<button class="icon-btn" type="button" data-action="logout" aria-label="退出登录" title="退出登录">' + I.out + '</button></div>');
  }
  // 顶栏上的实时连接状态
  var LIVE_TEXT = { live: '实时', connecting: '正在连接…', offline: '实时连接已断开，每 30 秒刷新', mock: '模拟模式' };
  function liveHtml() {
    var t = 0; state.targets.forEach(function (x) { if (x.latest && x.latest.time > t) t = x.latest.time; });
    var ok = state.live === 'live' || state.live === 'mock';
    return '<span class="live"' + (ok ? '' : ' style="color:var(--l-icmp)"') + '><i' + (ok ? '' : ' style="background:var(--l-icmp);animation:none"') + '></i><span>' + LIVE_TEXT[state.live] + (t && ok ? ' · 最近检测 ' + hms(t) : '') + '</span></span>';
  }
  function updateLive() { setHTML(document.getElementById('live'), liveHtml()); }

  // ---------- 总览 ----------
  function renderDash(first) {
    var main = document.getElementById('main');
    if (first) {
      main.className = 'main overview';
      main.innerHTML = '<canvas id="scene" aria-hidden="true"></canvas>' +
        '<header class="bar"><h1>网络状态总览</h1><span id="live">' + liveHtml() + '</span>' +
        '<div class="r"><button class="btn" type="button" data-action="check-all"' + (state.targets.length ? '' : ' hidden') + '>' + I.refresh + '<span class="txt-btn">立即全部检测</span></button></div></header>' +
        '<section id="info"></section>';
      scene = Scene(document.getElementById('scene'), { mode: 'overview', reserveLeft: function () { return getComputedStyle(document.getElementById('scene')).position === 'absolute' ? 400 : 0; }, reserveTop: 64 });
    } else updateLive();
    var info = document.getElementById('info');
    if (!state.loaded) { info.className = 'info'; setHTML(info, '<p class="sub" style="color:var(--muted)">正在加载监控目标…</p>'); return; }
    scene.setTargets(sceneList());
    var btnAll = main.querySelector('[data-action="check-all"]'); if (btnAll) btnAll.hidden = !state.targets.length;
    var ts = state.targets;
    var bad = ts.filter(function (t) { return t.latest && t.latest.diag !== 'ok'; });
    var okN = ts.filter(function (t) { return t.latest && t.latest.diag === 'ok'; }).length;
    if (!ts.length) {
      info.className = 'empty';
      setHTML(info, '<h2>还没有<br>监控目标</h2><p>添加第一个目标后，系统会立即对它做 ICMP、TCP、HTTP 三层检测，结果会出现在右边的三层图上。</p>' +
        '<button class="btn primary lg" type="button" data-action="add">' + I.plus + '添加第一个目标</button>');
    } else {
      info.className = 'info';
      var split = bad.length ? KEYS.map(function (k) {
        var n = bad.filter(function (t) { return faultKey(t.latest) === k; }).length;
        return n ? '<span style="background:var(--l-' + k + '-bg);color:var(--l-' + k + ')"><i class="dot" style="background:var(--l-' + k + ')"></i>' + LAYER[k] + ' ' + n + ' 个</span>' : '<span class="zero">' + LAYER[k] + ' 0</span>';
      }).join('') : '<span class="allok"><i class="dot"></i>三层全部通过</span>';
      var pending = ts.length - okN - bad.length;
      var head = bad.length ? okN + ' 个正常<br>' + bad.length + ' 个断开' : pending ? okN + ' 个正常<br>' + pending + ' 个等待检测' : ts.length + ' 个目标<br>全部正常';
      var cards = bad.length ? bad.map(function (t) {
        var c = t.latest, k = faultKey(c), s = since(t);
        var mini = ['http', 'tcp', 'icmp'].map(function (x) { return '<i class="' + c[x].s + '"' + (c[x].s === 'down' ? ' style="background:var(--l-' + x + ')"' : '') + '></i>'; }).join('');
        return '<a class="fault" href="#/targets/' + t.id + '" data-id="' + t.id + '"><span class="mini" aria-hidden="true">' + mini + '</span>' +
          '<div><b>' + esc(t.name) + '</b> · <span class="lay" style="color:var(--l-' + k + ')">' + LAYER[k] + '故障</span></div>' +
          '<p>' + esc(explain(t, c)) + '</p>' +
          '<div class="meta"><span><strong>' + when(s.time) + '</strong>起</span><span><strong>' + s.count + (s.capped ? '+' : '') + '</strong>次连续失败</span><em>详情 →</em></div></a>';
      }).join('') : '<div class="calm"><b>没有需要处理的故障</b><p>每个目标的检测包都穿过了它要检测的每一层。</p></div>';
      // 拆成三块分别更新：一轮检测通常只有故障卡片上的次数变了，其他部分不用动
      setHTML(info, '<div class="intro" id="i-intro"></div><div id="i-cards" style="display:flex;flex-direction:column;gap:12px"></div>' +
        '<div class="changes"><h2>最近变化</h2><ol id="i-changes"></ol></div>');
      setHTML(document.getElementById('i-intro'), '<p class="headline">' + head + '</p><div class="split">' + split + '</div>');
      setHTML(document.getElementById('i-cards'), cards);
      setHTML(document.getElementById('i-changes'), changes());
    }
    if (first) enter('#info > *', { delay: .1 });
  }
  // 最近变化：从每个目标的检测记录里找出诊断发生变化的时刻
  function changes() {
    var ev = [];
    state.targets.forEach(function (t) {
      var cs = hist(t);
      for (var i = 1; i < cs.length; i++) {
        var a = cs[i - 1], b = cs[i];
        if (a.diag !== b.diag) ev.push({ time: b.time, k: FK[b.diag] || null, txt: esc(t.name) + (b.diag === 'ok' ? ' 恢复正常' : ' 进入' + LAYER[FK[b.diag]] + '故障') });
      }
      if (cs.length === 1) ev.push({ time: cs[0].time, k: FK[cs[0].diag] || null, txt: esc(t.name) + ' 首次检测：' + DIAG[cs[0].diag] });
    });
    ev.sort(function (a, b) { return b.time - a.time; });
    if (!ev.length) return '<li><i style="background:var(--good)"></i><time>—</time><span>最近 ' + SUMMARY + ' 次检测内没有状态变化</span></li>';
    return ev.slice(0, 4).map(function (e) {
      return '<li><i style="background:' + (e.k ? 'var(--l-' + e.k + ')' : 'var(--good)') + '"></i><time>' + when(e.time) + '</time><span>' + e.txt + '</span></li>';
    }).join('');
  }

  // ---------- 目标详情 ----------
  function renderDetail(first) {
    var t = findTarget(state.route.id), main = document.getElementById('main');
    if (first) {
      main.className = 'main scroll';
      main.innerHTML = '<header class="bar"><nav class="crumb" aria-label="位置"><a href="#/">总览</a><span aria-hidden="true">/</span><b id="crumb-name"></b></nav><span id="live"></span>' +
        '<div class="r"><button class="btn primary" type="button" data-action="check-one">' + I.refresh + '<span class="txt-btn">立即检测</span></button>' +
        '<button class="btn" type="button" data-action="edit">' + I.edit + '<span class="txt-btn">编辑</span></button>' +
        '<button class="btn danger" type="button" data-action="delete">' + I.trash + '<span class="txt-btn">删除</span></button></div></header>' +
        '<div class="detail"><section class="d-top"><div class="d-left" id="d-left"><p style="color:var(--muted)">正在加载…</p></div><div class="d-scene"><canvas id="scene" aria-hidden="true"></canvas></div></section>' +
        '<section class="card"><div class="card-head"><h3>延迟趋势<small id="trend-sub"></small></h3>' +
          '<div class="legend"><span><i style="background:var(--s-icmp)"></i>ICMP</span><span><i style="background:var(--s-tcp)"></i>TCP</span><span><i style="background:var(--s-http)"></i>HTTP</span><span><i style="height:10px;width:10px;border-radius:2px;background:var(--hover);box-shadow:inset 0 0 0 1px var(--line-2)"></i>故障时段</span></div>' +
          '<div class="seg" role="group" aria-label="时间范围">' + [30, 60, 120].map(function (n) { return '<button type="button" data-range="' + n + '" aria-pressed="' + (state.range === n) + '">' + n + ' 次</button>'; }).join('') + '</div></div>' +
          '<div class="chart" id="chart"></div></section>' +
        '<section class="card"><div class="card-head"><h3>检测历史<small id="hist-sub"></small></h3></div><div class="scroll-x" id="hist"></div></section></div>';
      scene = Scene(document.getElementById('scene'), { mode: 'focus' });
      if (chartRO) chartRO.observe(document.getElementById('chart'));
    }
    if (!t) return;
    var c = t.latest, k = faultKey(c), s = since(t), cs = hist(t);
    setText(document.getElementById('crumb-name'), t.name);
    document.title = t.name + ' · net-monitor';
    updateLive();
    scene.setTargets([{ id: t.id, name: t.name, url: t.url, latest: c }]);
    var chip = !c ? '<span class="chip pending">等待检测</span>' : k ? '<span class="chip" style="background:var(--l-' + k + '-bg);color:var(--l-' + k + ')"><i class="dot" style="background:var(--l-' + k + ')"></i>' + DIAG[c.diag] + '</span>' : '<span class="chip ok"><i class="dot"></i>正常</span>';
    // 分层诊断：上面是 HTTP（应用层），下面是 ICMP（网络层），和 OSI 模型一样
    var rows = c ? ['http', 'tcp', 'icmp'].map(function (x) {
      var r = c[x], lab = { up: '通过', down: '失败', skip: '跳过' }[r.s];
      var style = r.s === 'down' ? ' style="background:var(--l-' + x + '-bg);border-color:var(--l-' + x + ')"' : '';
      return '<div class="stack-row ' + r.s + '"' + style + '><span class="p"><b' + (r.s === 'down' ? ' style="color:var(--l-' + x + ')"' : '') + '>' + x.toUpperCase() + '</b><small>' + LAYER[x] + '</small></span>' +
        '<span class="d">' + esc(layerDetail(t, c, x)) + '</span><span class="s"' + (r.s === 'down' ? ' style="color:var(--l-' + x + ')"' : '') + '>' + lab + '</span></div>';
    }).join('') : '';
    setHTML(document.getElementById('d-left'),
      '<div class="d-title"><h1>' + esc(t.name) + '</h1><div class="addr">' + esc(t.host) + ' : ' + t.port + (t.url ? ' · ' + esc(t.url) : '') + ' · 添加于 ' + ymd(t.createdAt) + '</div>' +
        '<div class="st">' + chip + (s ? '<span class="since">' + (s.capped ? '至少从 ' : '') + when(s.time) + ' 起，连续失败 ' + s.text + '</span>' : c ? '<span class="since">最近检测 <span data-ago="' + c.time + '"></span></span>' : '') + '</div></div>' +
      '<div class="stack" aria-label="分层诊断，自上而下：应用层、传输层、网络层">' + rows + '</div>' +
      '<p class="verdict"' + (k ? ' style="background:var(--l-' + k + '-bg)"' : '') + '><strong>结论：</strong>' + esc(explain(t, c)) + '</p>');
    tickAgo();
    var part = cs.slice(-state.range);
    setText(document.getElementById('trend-sub'), '最近 ' + part.length + ' 次检测');
    drawChart(document.getElementById('chart'), part);
    var rev = cs.slice().reverse(), shown = rev.slice(0, state.rows);
    setText(document.getElementById('hist-sub'), '最新的在前 · ' + shown.length + ' / ' + rev.length);
    setHTML(document.getElementById('hist'), rev.length ? '<table><thead><tr><th scope="col">时间</th><th scope="col" class="num">ICMP 网络层</th><th scope="col" class="num">TCP 传输层</th><th scope="col" class="num">HTTP 应用层</th><th scope="col">诊断</th></tr></thead><tbody>' +
      shown.map(function (h) {
        function cell(x) {
          var r = h[x], txt = r.s === 'up' ? (x === 'http' ? r.status + ' · ' : '') + r.ms + ' ms' : r.s === 'down' ? '失败 · ' + r.e : (x === 'http' && !t.url ? '未配置 URL' : '跳过');
          return '<td class="num ' + r.s + '"' + (r.s === 'down' ? ' style="color:var(--l-' + x + ')"' : '') + '>' + esc(txt) + '</td>';
        }
        var hk = FK[h.diag];
        return '<tr><td>' + when(h.time) + '</td>' + cell('icmp') + cell('tcp') + cell('http') + '<td>' + (hk ? '<span class="chip" style="background:var(--l-' + hk + '-bg);color:var(--l-' + hk + ')">' + DIAG[h.diag] + '</span>' : '<span class="chip ok">正常</span>') + '</td></tr>';
      }).join('') + '</tbody></table>' +
      (rev.length > shown.length ? '<button class="btn more" type="button" data-action="more">再显示 20 条</button>' : '')
      : '<p style="color:var(--muted);margin:0">还没有检测记录</p>');
    if (first) enter('#d-left > *, .detail > .card', { delay: .05 });
  }

  // 延迟趋势图：三条线（失败或跳过的地方断开），故障时段按故障所在层上色，鼠标悬停显示当次数值
  function niceMax(v) { var st = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000]; for (var i = 0; i < st.length; i++) if (v <= st[i]) return st[i]; return Math.ceil(v / 1000) * 1000; }
  function drawChart(el, cs) {
    if (!el) return;
    var Wd = el.clientWidth || 800, Hd = 260, X0 = 56, X1 = Wd - 12, Y0 = 228, Y1 = 14, N = cs.length;
    if (N < 2) { setHTML(el, '<p style="color:var(--muted);padding:40px 0;text-align:center;margin:0">至少需要两次检测才能画出趋势</p>'); return; }
    var vals = []; cs.forEach(function (c) { KEYS.forEach(function (k) { if (c[k].s === 'up') vals.push(c[k].ms); }); });
    var YM = niceMax(Math.max.apply(null, vals.concat([1])) * 1.1), step = (X1 - X0) / (N - 1);
    function px(i) { return X0 + i * step; } function py(v) { return Y0 - v / YM * (Y0 - Y1); }
    var o = '<svg viewBox="0 0 ' + Wd + ' ' + Hd + '" role="img" aria-label="最近 ' + N + ' 次检测的三层延迟">';
    for (var i = 0, st = null; i <= N; i++) {
      var bad = i < N && cs[i].diag !== 'ok';
      if (st !== null && (!bad || cs[i].diag !== cs[st].diag)) {
        var k = FK[cs[st].diag], x = Math.max(X0, px(st) - step / 2), x2 = Math.min(X1, px(i - 1) + step / 2);
        o += '<rect x="' + x.toFixed(1) + '" y="' + Y1 + '" width="' + (x2 - x).toFixed(1) + '" height="' + (Y0 - Y1) + '" fill="var(--l-' + k + '-bg)"/>' +
             '<rect x="' + x.toFixed(1) + '" y="' + Y1 + '" width="' + (x2 - x).toFixed(1) + '" height="3" fill="var(--l-' + k + ')"/>';
        if (x2 - x > 74) o += '<text x="' + (x + 8).toFixed(1) + '" y="' + (Y1 + 20) + '" font-size="12" font-weight="600" fill="var(--l-' + k + ')">' + DIAG[cs[st].diag] + '</text>';
        st = null;
      }
      if (bad && st === null) st = i;
    }
    // 检测中断（比如后端停过机）：在两次检测之间画一条虚线，标出中断了多久
    for (var gi = 1; gi < N; gi++) {
      var gap = cs[gi].time - cs[gi - 1].time;
      if (gap > 5 * 60e3) {
        var gx = (px(gi - 1) + px(gi)) / 2, mins = Math.round(gap / 60e3);
        o += '<line x1="' + gx.toFixed(1) + '" x2="' + gx.toFixed(1) + '" y1="' + Y1 + '" y2="' + Y0 + '" stroke="var(--muted)" stroke-dasharray="3 4"/>' +
             '<text x="' + (gx + 6).toFixed(1) + '" y="' + (Y0 - 8) + '" font-size="11" fill="var(--muted)">中断 ' + (mins >= 120 ? Math.round(mins / 60) + ' 小时' : mins + ' 分钟') + '</text>';
      }
    }
    for (var g = 0; g <= 4; g++) {
      var vv = YM * g / 4, y = py(vv);
      o += '<line x1="' + X0 + '" x2="' + X1 + '" y1="' + y.toFixed(1) + '" y2="' + y.toFixed(1) + '" stroke="var(--line)"/>' +
           '<text x="' + (X0 - 10) + '" y="' + (y + 4).toFixed(1) + '" text-anchor="end" font-size="11" fill="var(--muted)">' + (vv % 1 ? vv.toFixed(1) : vv) + ' ms</text>';
    }
    [0, Math.round((N - 1) / 3), Math.round(2 * (N - 1) / 3), N - 1].forEach(function (j, a, arr) { if (arr.indexOf(j) === a) o += '<text x="' + px(j).toFixed(1) + '" y="' + (Y0 + 22) + '" text-anchor="' + (a === 0 ? 'start' : a === 3 ? 'end' : 'middle') + '" font-size="11" fill="var(--muted)">' + when(cs[j].time) + '</text>'; });
    KEYS.forEach(function (k) {
      var seg = [];
      function flush() { if (seg.length > 1) o += '<polyline points="' + seg.join(' ') + '" fill="none" stroke="var(--s-' + k + ')" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"/>'; else if (seg.length === 1) { var p = seg[0].split(','); o += '<circle cx="' + p[0] + '" cy="' + p[1] + '" r="2.5" fill="var(--s-' + k + ')"/>'; } seg = []; }
      cs.forEach(function (c, i) { if (c[k].s === 'up') seg.push(px(i).toFixed(1) + ',' + py(c[k].ms).toFixed(1)); else flush(); });
      flush();
    });
    o += '<line class="hair" x1="0" x2="0" y1="' + Y1 + '" y2="' + Y0 + '" stroke="var(--text)" stroke-opacity=".25" visibility="hidden"/><g class="hdots"></g>' +
         '<rect class="hit" x="' + X0 + '" y="' + Y1 + '" width="' + (X1 - X0) + '" height="' + (Y0 - Y1) + '" fill="transparent"/></svg><div class="tip"></div>';
    if (!setHTML(el, o)) return;   // 和上次画的一样：保留原来的图和悬停事件
    var hit = el.querySelector('.hit'), tip = el.querySelector('.tip'), hair = el.querySelector('.hair'), dots = el.querySelector('.hdots');
    hit.addEventListener('mousemove', function (e) {
      var r = el.getBoundingClientRect(), x = (e.clientX - r.left) * (Wd / r.width), i = Math.max(0, Math.min(N - 1, Math.round((x - X0) / step))), c = cs[i], xx = px(i);
      hair.setAttribute('x1', xx); hair.setAttribute('x2', xx); hair.setAttribute('visibility', 'visible');
      dots.innerHTML = KEYS.map(function (k) { return c[k].s === 'up' ? '<circle cx="' + xx + '" cy="' + py(c[k].ms) + '" r="4" fill="var(--panel)" stroke="var(--s-' + k + ')" stroke-width="2"/>' : ''; }).join('');
      tip.innerHTML = '<b>' + when(c.time) + ' · ' + DIAG[c.diag] + '</b>' + KEYS.map(function (k) { var q = c[k]; return '<div><span>' + k.toUpperCase() + '</span><span>' + (q.s === 'up' ? q.ms + ' ms' : q.s === 'down' ? esc(q.e) : '—') + '</span></div>'; }).join('');
      tip.style.opacity = 1; tip.style.top = '6px';
      var tw = tip.offsetWidth / 2, left = xx / Wd * r.width; tip.style.left = Math.max(tw, Math.min(r.width - tw, left)) + 'px';
    });
    hit.addEventListener('mouseleave', function () { tip.style.opacity = 0; hair.setAttribute('visibility', 'hidden'); dots.innerHTML = ''; });
  }
  // 窗口宽度变化时重画趋势图
  var chartRO = window.ResizeObserver ? new ResizeObserver(function () {
    var t = state.route.view === 'detail' && findTarget(state.route.id);
    if (t) drawChart(document.getElementById('chart'), hist(t).slice(-state.range));
  }) : null;

  // ---------- 接口文档 ----------
  function renderDocs() {
    var main = document.getElementById('main');
    main.className = 'main scroll';
    var eps = [
      ['post', '/register', '注册账号', false], ['post', '/login', '登录，获取令牌', false],
      ['get', '/targets', '获取所有监控目标（含最新一次检测结果）', true], ['post', '/targets', '添加监控目标', true],
      ['get', '/targets/{id}', '获取单个监控目标', true], ['put', '/targets/{id}', '修改监控目标（整体替换，检测历史保留）', true],
      ['delete', '/targets/{id}', '删除监控目标（连同它的检测历史）', true],
      ['get', '/targets/{id}/checks', '获取某个目标的检测历史（最新的在前）', true], ['post', '/targets/{id}/check', '立即检测一次（不等定时任务）', true]
    ];
    main.innerHTML = '<header class="bar"><h1>接口文档</h1><div class="r">' +
        (api.isMock ? '<button class="btn" type="button" data-action="swagger">打开 Swagger UI ↗</button>' : '<a class="btn" href="/docs" target="_blank" rel="noopener">打开 Swagger UI ↗</a>') + '</div></header>' +
      '<div class="docs"><h2>REST 接口</h2><p>完整定义在仓库的 openapi.yaml，所有路径都以 /api 开头。后端运行时，在 /docs 可以直接试调每个接口。检测完成后，服务器还会通过 WebSocket（/ws）推送结果。</p>' +
      '<div class="card" style="padding:4px 0">' + eps.map(function (e) {
        return '<div class="ep"><span class="m ' + e[0] + '">' + e[0].toUpperCase() + '</span><code>' + e[1] + '</code><span>' + e[2] + '</span><span class="auth-i">' + (e[3] ? '需要登录' : '公开') + '</span></div>';
      }).join('') + '</div></div>';
    enter('.docs > *');
  }

  // ============ 4. 弹窗 ============
  function openDialog(html, focusSel) {
    dlg.innerHTML = html; dlg.showModal();
    if (window.gsap && !reduce) gsap.from(dlg.firstElementChild, { y: 14, scale: .98, opacity: 0, duration: .3, ease: 'power3.out', clearProps: 'all' });
    var f = dlg.querySelector(focusSel || 'input'); if (f) f.focus();
  }
  function closeDialog() { if (dlg.open) dlg.close(); }
  dlg.addEventListener('click', function (e) { if (e.target === dlg) closeDialog(); }); // 点遮罩关闭
  dlg.addEventListener('close', function () { if (state.pendingRender) { state.pendingRender = false; refreshView(); } });

  function targetForm(t, vals, errs, formError) {
    vals = vals || (t ? { name: t.name, host: t.host, port: String(t.port), url: t.url || '' } : { name: '', host: '', port: '', url: '' });
    errs = errs || {};
    function field(id, key, label, extra) {
      return '<div class="field"><label for="' + id + '">' + label + '</label><input id="' + id + '" name="' + key + '" value="' + esc(vals[key]) + '"' + (errs[key] ? ' aria-invalid="true" aria-describedby="' + id + '-e"' : '') + (extra || '') + '>' +
        (errs[key] ? '<span class="err" id="' + id + '-e">' + esc(errs[key]) + '</span>' : '') + '</div>';
    }
    var ports = [[80, 'HTTP'], [443, 'HTTPS'], [22, 'SSH'], [53, 'DNS']].map(function (p) { return '<button type="button" data-port="' + p[0] + '" aria-pressed="' + (vals.port === String(p[0])) + '">' + p[0] + ' ' + p[1] + '</button>'; }).join('');
    return '<form class="modal" id="tform" data-id="' + (t ? t.id : '') + '" novalidate>' +
      '<div class="head"><div><h2>' + (t ? '编辑监控目标' : '添加监控目标') + '</h2><p>' + (t ? '保存后立即重新检测，检测历史保留' : '保存后立即开始三层检测') + '</p></div>' +
        '<button class="icon-btn" type="button" data-action="close" aria-label="关闭">' + I.close + '</button></div>' +
      field('f-name', 'name', '名称', ' maxlength="50" placeholder="例如：学校官网" autocomplete="off"') +
      '<div class="two">' + field('f-host', 'host', '主机名或 IP <small>· 用于 ping</small>', ' maxlength="255" placeholder="www.example.com" autocomplete="off"') + field('f-port', 'port', 'TCP 端口', ' inputmode="numeric" placeholder="443"') + '</div>' +
      '<div class="ports"><span>常用端口</span>' + ports + '</div>' +
      '<div class="field"><label for="f-url">HTTP 检测地址 <small>· 选填</small></label><input id="f-url" name="url" type="url" placeholder="https://www.example.com" value="' + esc(vals.url) + '"' + (errs.url ? ' aria-invalid="true"' : '') + '>' +
        (errs.url ? '<span class="err">' + esc(errs.url) + '</span>' : '<span class="hint">不填就只做 ICMP 和 TCP 检测</span>') + '</div>' +
      '<div class="plan" id="plan">' + planHtml(vals) + '</div>' +
      (formError ? '<p class="form-error" role="alert">' + esc(formError) + '</p>' : '') +
      '<div class="actions"><button class="btn" type="button" data-action="close">取消</button><button class="btn primary" type="submit">' + (t ? '保存修改' : '保存并开始检测') + '</button></div></form>';
  }
  // 检测计划：随输入实时变化，告诉用户这个目标会被怎样检测
  function planHtml(v) {
    return '<div><b>ICMP</b><span>ping ' + esc(v.host || '主机') + '</span></div><div><b>TCP</b><span>连接 ' + esc(v.port || '端口') + ' 端口</span></div>' +
      '<div class="' + (v.url ? '' : 'off') + '"><b>HTTP</b><span>' + (v.url ? 'GET 该地址' : '不检测') + '</span></div>';
  }
  function readForm(f) { return { name: f.name.value.trim(), host: f.host.value.trim(), port: f.port.value.trim(), url: f.url.value.trim() }; }
  // 前端先检查一遍，规则和 openapi.yaml 一致；后端还会再检查一次
  function validate(v) {
    var e = {}, p = Number(v.port);
    if (!v.name) e.name = '请填写名称';
    if (!v.host) e.host = '请填写主机名或 IP'; else if (!/^[A-Za-z0-9.:\[\]][A-Za-z0-9.:\-\[\]]*$/.test(v.host)) e.host = '只能包含字母、数字、点、短横线和冒号，且不能以 - 开头';
    if (!v.port) e.port = '请填写端口'; else if (!/^\d+$/.test(v.port) || p < 1 || p > 65535) e.port = '1–65535 的整数';
    if (v.url && !/^https?:\/\/\S+$/i.test(v.url)) e.url = '请以 http:// 或 https:// 开头';
    return e;
  }
  function confirmDelete(t) {
    return '<div class="modal" role="alertdialog" aria-labelledby="cd-t" aria-describedby="cd-d" style="width:440px"><h2 id="cd-t">删除"' + esc(t.name) + '"？</h2>' +
      '<p id="cd-d" style="margin:0;color:var(--text-2)">删除后会停止检测这个目标，它的检测记录也会一起删除，无法恢复。</p>' +
      '<div class="actions"><button class="btn" type="button" data-action="close">取消</button><button class="btn danger solid" type="button" data-action="confirm-delete" data-id="' + t.id + '">删除</button></div></div>';
  }

  // ============ 5. 数据加载 ============
  // 统一处理错误：401 → 退出登录；其他 → 弹出提示
  function handleError(e) {
    if (e && e.status === 401 && state.user) { logout('登录已过期，请重新登录'); return; }
    toast(e && e.message ? e.message : '出错了，请重试');
  }
  function setTargets(list) {
    state.targets = list.map(normTarget);
  }
  async function loadAll() {
    try {
      var ts = await api.listTargets();
      var lists = await Promise.all(ts.map(function (t) { return api.listChecks(t.id, SUMMARY); }));
      setTargets(ts);
      state.history = {};
      ts.forEach(function (t, i) { state.history[t.id] = lists[i].map(norm).reverse(); state.complete[t.id] = lists[i].length < SUMMARY; }); // 接口返回最新的在前，这里反过来
      state.loaded = true;
      refreshView();
    } catch (e) { handleError(e); }
  }
  async function loadDetail(id) {
    try {
      var r = await Promise.all([api.getTarget(id), api.listChecks(id, HISTORY)]);
      var t = normTarget(r[0]), i = state.targets.findIndex(function (x) { return x.id === id; });
      if (i >= 0) state.targets[i] = t; else state.targets.push(t);
      state.history[id] = r[1].map(norm).reverse(); state.complete[id] = r[1].length < HISTORY;
      if (state.route.view === 'detail' && state.route.id === id) refreshView();
    } catch (e) {
      if (e.status === 404) { toast('这个监控目标已经不存在'); go('#/'); return; }
      handleError(e);
    }
  }
  // 把一次新的检测结果合并进 state（来自"立即检测"或 WebSocket 推送）
  function applyCheck(targetId, raw) {
    var t = findTarget(targetId); if (!t) return false;
    var c = norm(raw), h = state.history[targetId] || (state.history[targetId] = []);
    if (!h.some(function (x) { return x.id === c.id; })) { h.push(c); if (h.length > HISTORY) h.shift(); }
    if (!t.latest || c.time >= t.latest.time) t.latest = c;
    return true;
  }
  // 一轮检测会在零点几秒内连续推送每个目标的结果，合并成一次刷新
  var refreshTimer = null;
  function refreshView() {
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(refreshNow, 80);
  }
  // 弹窗打开时不打断用户，等关闭后再刷新
  function refreshNow() {
    if (dlg.open) { state.pendingRender = true; return; }
    renderSide();
    if (state.route.view === 'dash') renderDash(false);
    else if (state.route.view === 'detail') renderDetail(false);
  }

  // ============ 6. 实时推送 ============
  //   { type: 'check', targetId, check }     某个目标有了新的检测结果
  //   { type: 'targets-changed' }            有人增删改了目标，需要重新加载
  //   { type: 'poll' }                       （api.js 内部）断线期间定时刷新
  function onLive(ev) {
    if (ev.type === 'check') {
      if (applyCheck(ev.targetId, ev.check)) {
        refreshView();
        if (scene && state.route.view === 'dash') scene.fire(ev.targetId);
      } else loadAll(); // 别人刚添加的目标
    } else if (ev.type === 'targets-changed' || ev.type === 'poll') {
      loadAll();
      if (state.route.view === 'detail') loadDetail(state.route.id);
    }
  }
  function onLiveStatus(s) {
    var prev = state.live; state.live = s; updateLive();
    if (prev === 'offline' && s === 'live') loadAll(); // 重新连上后补齐断线期间的数据
  }
  function startLive() { if (!stopLive) stopLive = api.connectLive(onLive, onLiveStatus); }
  function stopLiveConn() { if (stopLive) { stopLive(); stopLive = null; } }

  function logout(message) {
    api.logout(); stopLiveConn();
    state.user = null; state.targets = []; state.history = {}; state.loaded = false;
    state.authTab = 'login'; state.authError = '';
    closeDialog();
    if (scene) { scene.destroy(); scene = null; }
    root.innerHTML = '';
    go('#/login');
    if (message) toast(message);
  }

  // ---------- 主题切换：从按钮位置画一个圆，展开成新主题 ----------
  function toggleTheme(btn) {
    var next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    function apply() { document.documentElement.dataset.theme = next; if (scene) scene.theme(); }
    try { localStorage.setItem('nm.theme', next); } catch (e) {}
    if (!document.startViewTransition || reduce) { apply(); return; }
    var r = btn.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2, end = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
    var vt = document.startViewTransition(apply);
    vt.ready.then(function () {
      document.documentElement.animate({ clipPath: ['circle(0px at ' + x + 'px ' + y + 'px)', 'circle(' + end + 'px at ' + x + 'px ' + y + 'px)'] }, { duration: 650, easing: 'cubic-bezier(.2,.7,.1,1)', pseudoElement: '::view-transition-new(root)' });
    }).catch(function () { /* 连续快速点击时上一次过渡会被跳过，主题照样切换，忽略即可 */ });
    vt.finished.catch(function () {});
  }

  // ============ 7. 事件 ============
  document.addEventListener('click', async function (e) {
    var el = e.target.closest('[data-action], [data-tab], [data-port], [data-range]'); if (!el) return;
    if (el.dataset.tab) { e.preventDefault(); state.authTab = el.dataset.tab; state.authError = ''; renderLogin(); return; }
    if (el.dataset.port) { var pf = document.getElementById('tform'); pf.port.value = el.dataset.port; updatePlan(pf); return; }
    if (el.dataset.range) { state.range = +el.dataset.range; document.querySelectorAll('[data-range]').forEach(function (b) { b.setAttribute('aria-pressed', b === el); }); renderDetail(false); return; }
    var a = el.dataset.action, t = state.route.view === 'detail' ? findTarget(state.route.id) : null;
    switch (a) {
      case 'theme': toggleTheme(el); return;
      case 'collapse': state.collapsed = document.getElementById('app').classList.toggle('collapsed'); renderSide(); return;
      case 'logout': logout('已退出登录'); return;
      case 'swagger': toast('模拟模式下没有 Swagger 页面；连上后端后会打开 /docs'); return;
      case 'add': openDialog(targetForm(null)); return;
      case 'edit': if (t) openDialog(targetForm(t)); return;
      case 'delete': if (t) openDialog(confirmDelete(t), '.actions .btn'); return;
      case 'close': closeDialog(); return;
      case 'more': state.rows += 20; renderDetail(false); return;
      case 'confirm-delete': {
        var id = +el.dataset.id, name = (findTarget(id) || {}).name;
        el.disabled = true; el.textContent = '删除中…';
        try {
          await api.deleteTarget(id);
          state.targets = state.targets.filter(function (x) { return x.id !== id; }); delete state.history[id];
          closeDialog(); toast('已删除"' + name + '"'); go('#/');
        } catch (err) { closeDialog(); handleError(err); }
        return;
      }
      case 'check-all':
      case 'check-one': {
        el.disabled = true; var ic = el.querySelector('svg'); ic.classList.add('spin');
        if (scene) scene.fireAll();
        try {
          if (a === 'check-one') {
            var c = await api.checkNow(t.id); applyCheck(t.id, c);
            toast(t.name + '：' + DIAG[c.diagnosis]);
          } else {
            var ids = state.targets.map(function (x) { return x.id; });
            var rs = await Promise.all(ids.map(function (tid) { return api.checkNow(tid); }));
            rs.forEach(function (r, i) { applyCheck(ids[i], r); });
            var b = rs.filter(function (r) { return r.diagnosis !== 'ok'; }).length;
            toast('已完成 ' + ids.length + ' 个目标的检测：' + (ids.length - b) + ' 个正常，' + b + ' 个故障');
          }
        } catch (err) { handleError(err); }
        el.disabled = false; ic.classList.remove('spin');
        refreshView();
        return;
      }
    }
  });

  document.addEventListener('submit', async function (e) {
    e.preventDefault();
    var f = e.target;

    // ---------- 登录 / 注册 ----------
    if (f.id === 'auth') {
      var u = f.username.value.trim(), p = f.password.value, reg = state.authTab === 'register';
      if (u.length < 3 || u.length > 32) { state.authError = '用户名需要 3–32 个字符'; renderLogin(); return; }
      if (p.length < 6 || p.length > 64) { state.authError = '密码需要 6–64 位'; renderLogin(); return; }
      state.busy = true; state.authError = ''; renderLogin();
      try {
        if (reg) await api.register(u, p);
        var user = await api.login(u, p);
        state.user = user.username; state.busy = false;
        if (scene) { scene.destroy(); scene = null; }
        root.innerHTML = '';
        toast(reg ? '注册成功，已自动登录' : '欢迎回来，' + user.username);
        go('#/');
      } catch (err) {
        state.busy = false;
        state.authError = err.status === 409 ? '这个用户名已经被注册了，换一个试试' : err.status === 401 ? '用户名或密码错误' : err.message;
        renderLogin();
      }
      return;
    }

    // ---------- 添加 / 编辑目标 ----------
    if (f.id === 'tform') {
      var v = readForm(f), errs = validate(v), id = f.dataset.id ? +f.dataset.id : null, orig = id ? findTarget(id) : null;
      if (Object.keys(errs).length) { dlg.innerHTML = targetForm(orig, v, errs); var bad = dlg.querySelector('[aria-invalid="true"]'); if (bad) bad.focus(); return; }
      var btn = f.querySelector('[type="submit"]'); btn.disabled = true; btn.textContent = '保存中…';
      var input = { name: v.name, host: v.host, port: Number(v.port), url: v.url || null };
      try {
        var saved = normTarget(id ? await api.updateTarget(id, input) : await api.createTarget(input));
        var i = state.targets.findIndex(function (x) { return x.id === saved.id; });
        if (i >= 0) state.targets[i] = saved; else state.targets.push(saved);
        state.pendingRender = false; closeDialog();
        toast((id ? '已保存"' : '已添加"') + saved.name + '"' + (saved.latest ? '，首次检测：' + DIAG[saved.latest.diag] : ''));
        go('#/targets/' + saved.id);
      } catch (err) {
        if (err.status === 401) { handleError(err); return; }
        dlg.innerHTML = targetForm(orig, v, {}, err.message);
      }
    }
  });
  function updatePlan(f) {
    var v = readForm(f); document.getElementById('plan').innerHTML = planHtml(v);
    f.querySelectorAll('[data-port]').forEach(function (b) { b.setAttribute('aria-pressed', b.dataset.port === v.port); });
  }
  document.addEventListener('input', function (e) { if (e.target.form && e.target.form.id === 'tform') updatePlan(e.target.form); });

  // 悬停侧边栏目标或故障卡片：总览的立体图里对应光柱亮起，并补发一次检测动画
  function hoverTarget(e, on) {
    var el = e.target.closest('.tgt, .fault');
    if (!el || !scene || state.route.view !== 'dash' || el.contains(e.relatedTarget)) return;
    scene.highlight(+el.dataset.id, on);
  }
  document.addEventListener('mouseover', function (e) { hoverTarget(e, true); });
  document.addEventListener('mouseout', function (e) { hoverTarget(e, false); });

  // "xx 秒前"不写进 HTML（否则每秒都不一样，setHTML 就没法判断内容有没有变），由这里填写并每秒更新
  function tickAgo() { document.querySelectorAll('[data-ago]').forEach(function (s) { s.textContent = ago(+s.dataset.ago); }); }
  setInterval(tickAgo, 1000);

  // ============ 8. 路由 ============
  //   没登录时一律显示登录页
  function parseRoute() {
    if (!state.user) return { view: 'login' };
    var m = /^#\/targets\/(\d+)$/.exec(location.hash);
    if (m) return { view: 'detail', id: +m[1] };
    if (location.hash === '#/docs') return { view: 'docs' };
    return { view: 'dash' };
  }
  function go(hash) { if (location.hash === hash) navigate(); else location.hash = hash; }
  function navigate() {
    state.route = parseRoute();
    if (scene) { scene.destroy(); scene = null; }
    if (chartRO) chartRO.disconnect();
    closeDialog();
    if (state.route.view === 'login') { stopLiveConn(); renderLogin(); return; }
    startLive();
    var fresh = !document.getElementById('app');
    if (fresh) shell();
    state.rows = 10;
    renderSide();
    document.getElementById('main').scrollTop = 0;
    if (state.route.view === 'dash') { document.title = '总览 · net-monitor'; renderDash(true); loadAll(); }
    else if (state.route.view === 'detail') { renderDetail(true); loadDetail(state.route.id); if (!state.loaded) loadAll(); }
    else { document.title = '接口文档 · net-monitor'; renderDocs(); if (!state.loaded) loadAll(); }
    if (fresh) enter('.side > *', { x: -10, y: 0, duration: .5, stagger: .02 });
  }
  window.addEventListener('hashchange', navigate);
  // 改网址但不触发 hashchange，避免首屏渲染两次
  if (!location.hash || (state.user && location.hash === '#/login')) history.replaceState(null, '', location.pathname + location.search + (state.user ? '#/' : '#/login'));
  navigate();
})();
