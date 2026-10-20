/* ============================================================
   app.js：页面逻辑
   ------------------------------------------------------------
   结构（从上到下）：
     1. 状态 state：页面上所有数据都放在这一个对象里
     2. 工具函数：转义、时间格式、文字说明
     3. 视图 View：根据 state 生成 HTML（登录页 / 监控面板 / 详情页）
     4. 弹窗：添加 / 编辑 / 删除确认
     5. 数据加载：调用 api.js，把结果放进 state，再重新渲染
     6. 实时推送：收到 WebSocket 消息后更新 state
     7. 事件：点击、提交、输入、键盘
     8. 路由：根据网址 # 后面的部分决定显示哪个页面
   原则：所有用户输入的内容在放进 HTML 前都要经过 esc() 转义，防止 XSS 攻击。
   ============================================================ */
(function () {
  'use strict';
  var api = NM.api;

  var INTERVAL = 30;    // 后端自动检测的间隔（秒），只用于页面上的文字说明
  var SPARK = 20;       // 卡片上的小曲线显示最近多少次
  var HISTORY = 30;     // 详情页趋势图显示最近多少次

  var app = document.getElementById('app');
  var modalRoot = document.getElementById('modal-root');
  var toastRoot = document.getElementById('toast-root');

  // ============ 1. 状态 ============
  var state = {
    user: api.hasToken() ? api.getUser() : null,
    route: { view: 'login' },
    targets: [],          // GET /targets 的结果
    history: {},          // history[目标id] = 最近的检测结果（旧的在前），用来画卡片上的小曲线
    loaded: false,        // 监控面板是否加载过
    detail: null,         // 详情页数据：{ target, checks }
    authTab: 'login',
    authError: '',
    busy: false,
    icmpSimulation: false,
    icmpSimulationBusy: false,
    live: 'connecting',   // 实时连接状态
    pendingRender: false  // 弹窗打开期间收到推送，关闭后再刷新
  };
  var stopLive = null;

  // ============ 2. 工具函数 ============
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function fmtTime(iso) { return new Date(iso).toLocaleTimeString('zh-CN', { hour12: false }); }
  function fmtDate(iso) { return new Date(iso).toLocaleDateString('zh-CN'); }
  function fmtMs(v) { return v == null ? '—' : (v < 10 ? Number(v).toFixed(1) : Math.round(v)) + ' ms'; }
  function ago(iso) {
    var s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
    if (s < 60) return s + ' 秒前';
    if (s < 3600) return Math.floor(s / 60) + ' 分钟前';
    return Math.floor(s / 3600) + ' 小时前';
  }
  function findTarget(id) {
    for (var i = 0; i < state.targets.length; i++) if (state.targets[i].id === id) return state.targets[i];
    return null;
  }

  var DIAG = {
    ok: { text: '正常', cls: 'ok' },
    network: { text: '网络层故障', cls: 'bad' },
    transport: { text: '传输层故障', cls: 'bad' },
    application: { text: '应用层故障', cls: 'bad' },
    pending: { text: '等待检测', cls: 'pending' }
  };
  var LAYER_NAME = { icmp: '网络层', tcp: '传输层', http: '应用层' };
  function diagOf(c) { return DIAG[c ? c.diagnosis : 'pending']; }

  function errText(e) {
    if (e === 'timeout') return '超时';
    if (e === 'ECONNREFUSED') return '连接被拒绝';
    return e || '失败';
  }
  // 某一层结果的简短文字（卡片上用）
  function layerText(key, r, t) {
    if (r.status === 'skipped') return key === 'http' && !t.url ? '未配置 URL' : '跳过';
    if (key === 'icmp') return r.status === 'up' ? '可达' : errText(r.error);
    if (key === 'tcp') return r.status === 'up' ? '已连接' : errText(r.error);
    if (r.status === 'up') return r.statusCode + (r.statusCode === 200 ? ' OK' : '');
    return r.statusCode ? r.statusCode + ' 错误' : errText(r.error);
  }
  // 根据最新结果，用一句话说明发生了什么（告警条和详情页用）
  function explain(t, c) {
    if (!c) return '刚添加，等待首次检测。';
    if (c.diagnosis === 'network') return 'ping ' + t.host + ' ' + errText(c.icmp.error) + '，主机不可达。可能是主机已关机、网络断开，或对方屏蔽了 ICMP。';
    if (c.diagnosis === 'transport') return '主机在线（ping ' + fmtMs(c.icmp.latencyMs) + '），但 TCP ' + t.port + ' 端口' + errText(c.tcp.error) + (c.tcp.error ? '（' + c.tcp.error + '）' : '') + '。服务可能未启动，或被防火墙拦截。';
    if (c.diagnosis === 'application') return 'TCP 连接正常，但 HTTP ' + (c.http.statusCode ? '返回 ' + c.http.statusCode : '请求' + errText(c.http.error)) + '。服务在运行，但程序本身出错了。';
    return '三层检测全部通过，' + (t.url ? '网站访问正常。' : '主机和端口均可用（未配置 HTTP 检测）。');
  }
  // 故障从什么时候开始：从最新往回找，连续是同一种故障的最早那次
  function faultSince(t) {
    var c = t.latest;
    if (!c || c.diagnosis === 'ok') return null;
    var hist = state.history[t.id] || [];
    var since = c.time;
    for (var i = hist.length - 1; i >= 0 && hist[i].diagnosis === c.diagnosis; i--) since = hist[i].time;
    return since;
  }

  // ============ 图标（线条 SVG） ============
  var I = {
    logo: function (size) { size = size || 30; return '<svg width="' + size + '" height="' + size + '" viewBox="0 0 30 30" aria-hidden="true"><circle cx="15" cy="15" r="13" fill="none" stroke="#2F5D4A" stroke-width="2"/><circle cx="15" cy="15" r="8" fill="none" stroke="#2F5D4A" stroke-width="2" opacity=".6"/><circle cx="15" cy="15" r="3" fill="#A14A28"/></svg>'; },
    refresh: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-2.6-6.4"/><path d="M21 4v5h-5"/></svg>',
    plus: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
    edit: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16v4z"/></svg>',
    trash: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg>',
    warn: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3 2 20h20L12 3z"/><path d="M12 10v4M12 17h.01"/></svg>',
    back: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6"/></svg>',
    close: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>'
  };

  // ============ 3. 视图 ============
  function render(keepScroll) {
    var y = window.scrollY, r = state.route;
    if (r.view === 'login') app.innerHTML = loginView();
    else if (r.view === 'detail') app.innerHTML = detailView();
    else app.innerHTML = dashboardView();
    document.title = r.view === 'login' ? '登录 · net-monitor'
      : r.view === 'detail' && state.detail ? state.detail.target.name + ' · net-monitor'
      : '监控面板 · net-monitor';
    window.scrollTo(0, keepScroll ? y : 0);
  }
  // 弹窗打开时不打断用户，等关闭后再刷新
  function softRender() {
    if (modalRoot.innerHTML) { state.pendingRender = true; return; }
    render(true);
  }

  // ---------- 登录 / 注册 ----------
  function loginView() {
    var reg = state.authTab === 'register';
    var demo = api.isMock && !reg;
    return '<div class="login-wrap">' +
      '<div class="login-copy">' +
        '<div class="brand">' + I.logo(34) + '<span style="font-size:26px">net-monitor</span></div>' +
        '<h1>看清网络<br><span class="grad">哪一层出了问题</span></h1>' +
        '<p style="margin:0;max-width:460px;color:var(--ink-2);font-size:16px">定时对每台主机和服务做 ICMP、TCP、HTTP 三层检测，实时显示状态，出现故障时立即告警并定位到具体的网络层。</p>' +
        '<div class="tags"><span>ICMP · 网络层</span><span>TCP · 传输层</span><span>HTTP · 应用层</span></div>' +
      '</div>' +
      '<div class="login-side">' +
        '<svg class="radar" aria-hidden="true" viewBox="0 0 400 400"><circle cx="200" cy="200" r="190" fill="none" stroke="#2F5D4A" opacity=".35"/><circle cx="200" cy="200" r="140" fill="none" stroke="#2F5D4A" opacity=".35"/><circle cx="200" cy="200" r="90" fill="none" stroke="#2F5D4A" opacity=".35"/><path class="sweep" d="M200 200 L200 10 A190 190 0 0 1 334 66 Z" fill="#2F5D4A" opacity=".12"/></svg>' +
        '<form class="glass auth" id="auth-form" novalidate>' +
          '<div class="tabs" role="tablist" aria-label="登录或注册">' +
            '<button type="button" role="tab" data-tab="login" aria-selected="' + !reg + '">登录</button>' +
            '<button type="button" role="tab" data-tab="register" aria-selected="' + reg + '">注册</button>' +
          '</div>' +
          '<div><h2 style="margin:0;font:400 30px var(--f-display)">' + (reg ? '创建账号' : '欢迎回来') + '</h2>' +
            '<span class="muted" style="font-size:14px">' + (reg ? '注册后即可查看和管理所有监控目标' : '登录后查看所有监控目标的实时状态') + '</span></div>' +
          '<div class="field"><label for="au-name">用户名 <small>· 3–32 个字符</small></label><input id="au-name" name="username" autocomplete="username" value="' + (demo ? esc(NM.mock.demo.username) : '') + '"></div>' +
          '<div class="field"><label for="au-pass">密码 <small>· 6–64 位</small></label><input id="au-pass" name="password" type="password" autocomplete="' + (reg ? 'new-password' : 'current-password') + '" value="' + (demo ? esc(NM.mock.demo.password) : '') + '"></div>' +
          (state.authError ? '<p class="form-error" role="alert">' + esc(state.authError) + '</p>' : '') +
          '<button class="btn primary" type="submit" style="justify-content:center;padding:14px"' + (state.busy ? ' disabled' : '') + '>' + (state.busy ? '请稍候…' : reg ? '注册并登录' : '登录') + '</button>' +
          '<span class="muted" style="text-align:center;font-size:13px">' + (reg ? '已有账号？' : '还没有账号？') + '<a href="#" data-tab="' + (reg ? 'login' : 'register') + '" style="font-weight:600">' + (reg ? '去登录' : '注册一个') + '</a></span>' +
          (api.isMock ? '<p class="mock-hint">模拟模式：还没连接真正的后端，数据由浏览器模拟，刷新后重置。演示账号 eric / secret123。</p>' : '') +
        '</form>' +
      '</div></div>';
  }

  // ---------- 顶栏 ----------
  var LIVE_TEXT = { live: '实时连接中', connecting: '正在连接…', offline: '实时连接已断开，每 30 秒刷新', mock: '模拟模式' };
  function liveBadge() { return '<span class="live ' + state.live + '" id="live-badge"><i></i>' + LIVE_TEXT[state.live] + '</span>'; }
  function updateLiveBadge() {
    var el = document.getElementById('live-badge');
    if (el) el.outerHTML = liveBadge();
  }
  function topbar(active) {
    var docs = api.isMock
      ? '<a href="#" data-action="docs">接口文档</a>'
      : '<a href="/docs" target="_blank" rel="noopener">接口文档</a>';
    return '<header class="glass topbar">' +
      '<div style="display:flex;align-items:center;gap:28px;flex-wrap:wrap">' +
        '<a href="#/" class="brand">' + I.logo() + '<span>net-monitor</span></a>' +
        '<nav class="nav" aria-label="主导航"><a href="#/"' + (active === 'dash' ? ' aria-current="page"' : '') + '>监控面板</a>' + docs + '</nav>' +
      '</div>' +
      '<div class="user">' + liveBadge() +
        '<span class="chip-user"><span class="avatar">' + esc((state.user || '?').charAt(0).toUpperCase()) + '</span>' + esc(state.user) + '</span>' +
        '<button class="btn ghost" type="button" data-action="logout" style="padding:8px 14px;font-size:14px">退出登录</button>' +
      '</div></header>';
  }

  // ---------- 监控面板 ----------
  function dashboardView() {
    var ts = state.targets;
    if (!state.loaded) {
      return '<div class="wrap">' + topbar('dash') + '<div class="loading">正在加载监控目标…</div></div>';
    }
    var bad = ts.filter(function (t) { return t.latest && t.latest.diagnosis !== 'ok'; });
    var ok = ts.filter(function (t) { return t.latest && t.latest.diagnosis === 'ok'; });
    var tcpLats = ts.map(function (t) { return t.latest && t.latest.tcp.latencyMs; }).filter(function (v) { return v != null; });
    var avg = tcpLats.length ? tcpLats.reduce(function (a, b) { return a + b; }, 0) / tcpLats.length : null;
    var times = ts.filter(function (t) { return t.latest; }).map(function (t) { return t.latest.time; }).sort();
    var last = times.length ? times[times.length - 1] : null;

    var alerts = bad.map(function (t) {
      var since = faultSince(t);
      return '<section class="alert" role="alert"><span class="alert-icon">' + I.warn + '</span>' +
        '<div class="alert-text"><strong>' + esc(t.name) + ' · ' + diagOf(t.latest).text + '</strong><span>' + esc(explain(t, t.latest)) + '</span></div>' +
        (since ? '<span class="alert-time">' + fmtTime(since) + ' 起</span>' : '') +
        '<a class="btn danger solid" href="#/targets/' + t.id + '" style="padding:10px 16px;font-size:14px">查看详情</a></section>';
    }).join('');

    var cards = ts.length ? ts.map(card).join('')
      : '<div class="glass empty" style="grid-column:1/-1"><h3 style="margin:0;font:400 24px var(--f-display)">还没有监控目标</h3>' +
        '<p class="muted" style="margin:0">添加第一个目标后，系统会立即开始三层检测。</p>' +
        '<button class="btn primary" type="button" data-action="add">' + I.plus + '添加目标</button></div>';

    return '<div class="wrap">' + topbar('dash') +
      '<section class="row-between"><div style="display:flex;flex-direction:column;gap:6px">' +
        '<span class="eyebrow">ICMP · TCP · HTTP 三层检测</span><h1 class="hero">网络状态总览</h1>' +
        '<p style="margin:0;color:var(--ink-2);max-width:560px">每 ' + INTERVAL + ' 秒自动检测一次，共 ' + ts.length + ' 个监控目标。故障出现时，系统会指出问题出在哪一层。点击卡片查看详情。</p></div>' +
        '<div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center">' +

          '<button class="btn" type="button" data-action="toggle-icmp" ' +
            'aria-pressed="' + state.icmpSimulation + '" ' +
            (state.icmpSimulationBusy ? 'disabled ' : '') +
            'style="display:flex;align-items:center;gap:10px">' +

            '<span>模拟 ICMP 故障</span>' +

            '<span style="' +
              'display:inline-flex;align-items:center;' +
              'width:42px;height:24px;padding:3px;' +
              'border-radius:20px;' +
              'background:' + (state.icmpSimulation ? '#A14A28' : '#AAA59C') + ';' +
              'justify-content:' + (state.icmpSimulation ? 'flex-end' : 'flex-start') + ';' +
              'transition:background .2s">' +

              '<span style="' +
                'width:18px;height:18px;' +
                'border-radius:50%;background:white;' +
                'box-shadow:0 1px 3px rgba(0,0,0,.2)">' +
              '</span>' +

            '</span>' +
          '</button>' +

          (ts.length
            ? '<button class="btn" type="button" data-action="check-all">' +
                I.refresh + '立即全部检测</button>'
            : '') +

          '<button class="btn primary" type="button" data-action="add">' +
            I.plus + '添加目标</button>' +

        '</div></section>' +
      alerts +
      '<section class="summary" aria-label="汇总">' +
        tile('在线目标', ok.length, '/ ' + ts.length, 'var(--green)') +
        tile('故障目标', bad.length, '个', bad.length ? 'var(--rust)' : 'var(--ink)') +
        tile('平均 TCP 延迟', avg == null ? '—' : (avg < 10 ? avg.toFixed(1) : Math.round(avg)), avg == null ? '' : 'ms', 'var(--ink)') +
        tile('最近一次检测', last ? fmtTime(last) : '—', '', 'var(--ink)') +
      '</section>' +
      '<section style="display:flex;flex-direction:column;gap:14px">' +
        '<div class="row-between" style="align-items:center"><h2 class="sec">监控目标</h2>' +
        '<div class="legend"><span><i class="dot up"></i>正常</span><span><i class="dot down"></i>失败</span><span><i class="dot skipped"></i>跳过</span></div></div>' +
        '<div class="grid">' + cards + '</div></section>' +
    '</div>';
  }
  function tile(lab, num, unit, color) {
    return '<div class="glass tile"><span class="lab">' + lab + '</span><span class="val"><span class="num" style="color:' + color + '">' + num + '</span><span class="unit">' + unit + '</span></span></div>';
  }
  function card(t) {
    var c = t.latest, d = diagOf(c);
    var rows = ['icmp', 'tcp', 'http'].map(function (k) {
      if (!c) return '<div class="layer"><b>' + k.toUpperCase() + '</b><span class="st"><i class="dot pending"></i>' + LAYER_NAME[k] + ' · 等待检测</span><span class="lat pending">—</span></div>';
      var r = c[k];
      return '<div class="layer"><b>' + k.toUpperCase() + '</b>' +
        '<span class="st"><i class="dot ' + r.status + '"></i>' + LAYER_NAME[k] + ' · ' + esc(layerText(k, r, t)) + '</span>' +
        '<span class="lat ' + r.status + '">' + (r.status === 'up' ? fmtMs(r.latencyMs) : '—') + '</span></div>';
    }).join('');
    var count = Math.min((state.history[t.id] || []).length, SPARK);
    return '<article class="glass card' + (d.cls === 'bad' ? ' bad' : '') + '" data-id="' + t.id + '">' +
      '<div class="card-head"><div style="min-width:0;display:flex;flex-direction:column;gap:2px">' +
        '<h3><a class="card-link" href="#/targets/' + t.id + '">' + esc(t.name) + '</a></h3>' +
        '<span class="addr">' + esc(t.host) + ' : ' + t.port + '</span></div>' +
        '<span class="pill ' + d.cls + '">' + d.text + '</span></div>' +
      '<div class="layers">' + rows + '</div>' +
      spark(t, d.cls === 'bad') +
      '<div class="card-foot"><span>' + (c ? '最近 ' + count + ' 次延迟 · <span data-ago="' + esc(c.time) + '">' + ago(c.time) + '</span>' : '尚无检测记录') + '</span>' +
        '<span class="acts">' +
          '<button class="icon-btn" type="button" data-action="edit" data-id="' + t.id + '" aria-label="编辑 ' + esc(t.name) + '">' + I.edit + '</button>' +
          '<button class="icon-btn del" type="button" data-action="delete" data-id="' + t.id + '" aria-label="删除 ' + esc(t.name) + '">' + I.trash + '</button>' +
        '</span></div>' +
    '</article>';
  }
  // 卡片上的小曲线：最近 20 次 TCP 延迟；失败的那次画在底部
  function spark(t, bad) {
    var pts = (state.history[t.id] || []).slice(-SPARK).map(function (c) { return c.tcp.status === 'up' ? c.tcp.latencyMs : 0; });
    if (pts.length < 2) return '<svg class="spark" viewBox="0 0 300 48" aria-hidden="true"><line x1="0" x2="300" y1="40" y2="40" stroke="rgba(26,24,21,.12)" stroke-dasharray="4 4"/></svg>';
    var max = Math.max.apply(null, pts.concat([0.5])) * 1.15, n = pts.length;
    var line = pts.map(function (v, i) { return (i * 300 / (n - 1)).toFixed(1) + ',' + (46 - v / max * 40).toFixed(1); }).join(' ');
    var color = bad ? '#A14A28' : '#2F5D4A', fill = bad ? 'rgba(161,74,40,.10)' : 'rgba(47,93,74,.10)';
    return '<svg class="spark" viewBox="0 0 300 48" preserveAspectRatio="none" role="img" aria-label="' + esc(t.name) + ' 最近 ' + n + ' 次 TCP 延迟">' +
      '<polyline points="0,48 ' + line + ' 300,48" fill="' + fill + '"/>' +
      '<polyline points="' + line + '" fill="none" stroke="' + color + '" stroke-width="2" stroke-linejoin="round" vector-effect="non-scaling-stroke"/></svg>';
  }

  // ---------- 目标详情 ----------
  function detailView() {
    if (!state.detail) return '<div class="wrap">' + topbar('') + '<div class="loading">正在加载…</div></div>';
    var t = state.detail.target, cs = state.detail.checks, c = t.latest, d = diagOf(c);

    // 分层诊断：上面是 HTTP（应用层），下面是 ICMP（网络层），和 OSI 模型一样
    var stack = ['http', 'tcp', 'icmp'].map(function (k) {
      var status = c ? c[k].status : 'pending', r = c && c[k], detail;
      if (!c) detail = '等待首次检测';
      else if (k === 'icmp') detail = r.status === 'up' ? 'ping 可达 · ' + fmtMs(r.latencyMs) : 'ping ' + t.host + ' ' + errText(r.error);
      else if (k === 'tcp') detail = r.status === 'up' ? '连接 ' + t.port + ' 端口成功 · ' + fmtMs(r.latencyMs) : r.status === 'down' ? '连接 ' + t.port + ' 端口' + errText(r.error) + (r.error ? '（' + r.error + '）' : '') : '下层已失败，本次未检测';
      else detail = r.status === 'up' ? 'GET 返回 ' + r.statusCode + ' · ' + fmtMs(r.latencyMs) : r.status === 'down' ? (r.statusCode ? 'GET 返回 ' + r.statusCode : '请求' + errText(r.error)) : (t.url ? '下层已失败，本次未检测' : '该目标未配置 HTTP 检测地址');
      var label = { up: '正常', down: '失败', skipped: '跳过', pending: '等待' }[status];
      return '<div class="stack-row ' + status + '"><span class="p"><b>' + k.toUpperCase() + '</b><small>' + LAYER_NAME[k] + '</small></span>' +
        '<span style="font-size:14px;min-width:0">' + esc(detail) + '</span><span class="s">' + label + '</span></div>';
    }).join('');

    var rows = cs.slice().reverse().slice(0, 8).map(function (h) {
      function cell(k) {
        var r = h[k], txt;
        if (r.status === 'up') txt = (k === 'icmp' ? '可达' : k === 'tcp' ? '已连接' : r.statusCode) + ' · ' + fmtMs(r.latencyMs);
        else if (r.status === 'down') txt = '失败 · ' + (r.error || r.statusCode || '');
        else txt = k === 'http' && !t.url ? '未配置 URL' : '跳过';
        return '<td class="' + r.status + '">' + esc(txt) + '</td>';
      }
      var hd = diagOf(h);
      return '<tr><td>' + fmtTime(h.time) + '</td>' + cell('icmp') + cell('tcp') + cell('http') + '<td><span class="pill ' + hd.cls + '">' + hd.text + '</span></td></tr>';
    }).join('');

    return '<div class="wrap">' + topbar('') +
      '<a class="back" href="#/">' + I.back + '返回监控面板</a>' +
      '<section class="row-between"><div style="display:flex;flex-direction:column;gap:6px;min-width:0">' +
        '<span class="muted" style="font-size:14px;overflow-wrap:anywhere">' + esc(t.host) + ' : ' + t.port + (t.url ? ' · ' + esc(t.url) : '') + ' · 添加于 ' + fmtDate(t.createdAt) + '</span>' +
        '<div style="display:flex;flex-wrap:wrap;align-items:center;gap:14px"><h1 style="margin:0;font:400 52px/1.1 var(--f-display);letter-spacing:-.02em;overflow-wrap:anywhere">' + esc(t.name) + '</h1>' +
        '<span class="pill ' + d.cls + '" style="font-size:14px;padding:6px 14px">' + d.text + '</span></div></div>' +
        '<div style="display:flex;gap:10px;flex-wrap:wrap">' +
          '<button class="btn primary" type="button" data-action="check-one" data-id="' + t.id + '">' + I.refresh + '立即检测</button>' +
          '<button class="btn" type="button" data-action="edit" data-id="' + t.id + '">编辑</button>' +
          '<button class="btn danger" type="button" data-action="delete" data-id="' + t.id + '">删除</button></div></section>' +
      '<section class="panels">' +
        '<div class="glass panel" style="flex:1 1 380px"><div><h2>分层诊断</h2><span class="muted" style="font-size:13px">自下而上检测，下层失败时上层跳过' + (c ? ' · <span data-ago="' + esc(c.time) + '">' + ago(c.time) + '</span>' : '') + '</span></div>' +
          stack + '<p class="verdict ' + d.cls + '"><strong>结论：</strong>' + esc(explain(t, c)) + '</p></div>' +
        '<div class="glass panel" style="flex:999 1 560px"><div class="row-between" style="align-items:center"><div><h2>延迟趋势</h2>' +
          '<span class="muted" style="font-size:13px">最近 ' + cs.length + ' 次检测 · 每 ' + INTERVAL + ' 秒一次</span></div>' +
          '<div class="chart-legend"><span><i style="background:#8F887B"></i>ICMP</span><span><i style="background:#2F5D4A"></i>TCP</span>' + (t.url ? '<span><i style="background:#A14A28"></i>HTTP</span>' : '') + '</div></div>' +
          chart(cs) + '</div>' +
      '</section>' +
      '<section class="glass panel"><div class="row-between" style="align-items:center"><h2>检测历史</h2><span class="muted" style="font-size:13px">最新的在前 · 显示 ' + Math.min(8, cs.length) + ' / ' + cs.length + ' 条</span></div>' +
        (cs.length ? '<div class="scroll-x"><table><thead><tr><th scope="col">时间</th><th scope="col">ICMP</th><th scope="col">TCP</th><th scope="col">HTTP</th><th scope="col">诊断</th></tr></thead><tbody>' + rows + '</tbody></table></div>'
          : '<div class="chart-empty">还没有检测记录</div>') +
      '</section>' +
    '</div>';
  }
  function niceMax(v) {
    var steps = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000];
    for (var i = 0; i < steps.length; i++) if (v <= steps[i]) return steps[i];
    return Math.ceil(v / 1000) * 1000;
  }
  // 延迟趋势图：三条线 + 故障时段红底
  function chart(cs) {
    var N = cs.length;
    if (N < 2) return '<div class="chart-empty">至少需要两次检测才能画出趋势</div>';
    var vals = [];
    cs.forEach(function (c) { ['icmp', 'tcp', 'http'].forEach(function (k) { if (c[k].status === 'up') vals.push(c[k].latencyMs); }); });
    var YMAX = niceMax(Math.max.apply(null, vals.concat([1])) * 1.1);
    var X0 = 64, X1 = 980, Y0 = 260, Y1 = 16, step = (X1 - X0) / (N - 1);
    function px(i) { return X0 + i * step; }
    function py(v) { return Y0 - v / YMAX * (Y0 - Y1); }

    var out = '<svg viewBox="0 0 1000 300" style="width:100%;height:auto;display:block" role="img" aria-label="最近 ' + N + ' 次检测的三层延迟曲线">';
    // 故障时段
    var start = null;
    for (var i = 0; i <= N; i++) {
      var bad = i < N && cs[i].diagnosis !== 'ok';
      if (bad && start === null) start = i;
      if (!bad && start !== null) {
        var x = Math.max(X0, px(start) - step / 2), x2 = Math.min(X1, px(i - 1) + step / 2);
        out += '<rect x="' + x.toFixed(1) + '" y="' + Y1 + '" width="' + (x2 - x).toFixed(1) + '" height="' + (Y0 - Y1) + '" fill="rgba(161,74,40,.10)"/>';
        if (x2 - x > 70) out += '<text x="' + (x2 - 8).toFixed(1) + '" y="34" text-anchor="end" font-size="13" fill="#7E3A1F">' + DIAG[cs[start].diagnosis].text + '</text>';
        start = null;
      }
    }
    // 网格和坐标
    for (var k = 0; k <= 5; k++) {
      var v = YMAX * k / 5, y = py(v);
      out += '<line x1="' + X0 + '" x2="' + X1 + '" y1="' + y.toFixed(1) + '" y2="' + y.toFixed(1) + '" stroke="rgba(26,24,21,.08)"/>' +
        '<text x="' + (X0 - 10) + '" y="' + (y + 4).toFixed(1) + '" text-anchor="end" font-size="12" fill="#8F887B">' + (v % 1 ? v.toFixed(1) : v) + ' ms</text>';
    }
    var ticks = [0, Math.round((N - 1) / 4), Math.round((N - 1) / 2), Math.round(3 * (N - 1) / 4), N - 1].filter(function (j, idx, a) { return a.indexOf(j) === idx; });
    ticks.forEach(function (j) { out += '<text x="' + px(j).toFixed(1) + '" y="284" text-anchor="middle" font-size="12" fill="#8F887B">' + fmtTime(cs[j].time) + '</text>'; });
    // 三条线（失败或跳过的地方断开）
    [['icmp', '#8F887B'], ['tcp', '#2F5D4A'], ['http', '#A14A28']].forEach(function (p) {
      var seg = [];
      function flush() {
        if (seg.length > 1) out += '<polyline points="' + seg.join(' ') + '" fill="none" stroke="' + p[1] + '" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>';
        else if (seg.length === 1) { var xy = seg[0].split(','); out += '<circle cx="' + xy[0] + '" cy="' + xy[1] + '" r="2.5" fill="' + p[1] + '"/>'; }
        seg = [];
      }
      cs.forEach(function (c, i) { if (c[p[0]].status === 'up') seg.push(px(i).toFixed(1) + ',' + py(c[p[0]].latencyMs).toFixed(1)); else flush(); });
      flush();
    });
    return out + '</svg>';
  }

  // ============ 4. 弹窗 ============
  var lastFocus = null;
  function openModal(html) {
    lastFocus = document.activeElement;
    modalRoot.innerHTML = '<div class="overlay" data-action="overlay">' + html + '</div>';
    var f = modalRoot.querySelector('input, .modal-actions .btn');
    if (f) f.focus();
  }
  function closeModal() {
    modalRoot.innerHTML = '';
    if (state.pendingRender) { state.pendingRender = false; render(true); }
    if (lastFocus && document.contains(lastFocus)) lastFocus.focus();
  }

  function targetForm(t, errs, vals, formError) {
    var edit = !!t;
    vals = vals || (t ? { name: t.name, host: t.host, port: String(t.port), url: t.url || '' } : { name: '', host: '', port: '', url: '' });
    errs = errs || {};
    function field(id, key, label, extra) {
      return '<div class="field"><label for="' + id + '">' + label + '</label>' +
        '<input id="' + id + '" name="' + key + '" value="' + esc(vals[key]) + '"' + (errs[key] ? ' aria-invalid="true" aria-describedby="' + id + '-err"' : '') + (extra || '') + '>' +
        (errs[key] ? '<span class="err" id="' + id + '-err">' + esc(errs[key]) + '</span>' : '') + '</div>';
    }
    var ports = [[80, 'HTTP'], [443, 'HTTPS'], [22, 'SSH'], [53, 'DNS']].map(function (p) {
      return '<button type="button" data-port="' + p[0] + '" aria-pressed="' + (vals.port === String(p[0])) + '">' + p[0] + ' ' + p[1] + '</button>';
    }).join('');
    return '<form class="modal" role="dialog" aria-modal="true" aria-labelledby="tf-title" id="target-form" data-id="' + (t ? t.id : '') + '" novalidate>' +
      '<div style="display:flex;align-items:flex-start;justify-content:space-between;gap:12px"><div>' +
        '<h2 id="tf-title">' + (edit ? '编辑监控目标' : '添加监控目标') + '</h2>' +
        '<span class="muted" style="font-size:13px">' + (edit ? '保存后检测历史保留' : '保存后立即开始三层检测') + '</span></div>' +
        '<button class="icon-btn" type="button" data-action="close" aria-label="关闭" style="background:rgba(26,24,21,.05)">' + I.close + '</button></div>' +
      field('tf-name', 'name', '名称', ' maxlength="50" placeholder="例如：学校官网"') +
      '<div class="two">' + field('tf-host', 'host', '主机名或 IP <small>· 用于 ping</small>', ' maxlength="255" placeholder="www.example.com"') +
        field('tf-port', 'port', 'TCP 端口', ' inputmode="numeric" placeholder="443"') + '</div>' +
      '<div class="ports"><span class="muted" style="font-size:12px">常用端口</span>' + ports + '</div>' +
      '<div class="field"><label for="tf-url">HTTP 检测地址 <small>· 选填</small></label>' +
        '<input id="tf-url" name="url" type="url" placeholder="https://www.example.com" value="' + esc(vals.url) + '"' + (errs.url ? ' aria-invalid="true"' : '') + '>' +
        (errs.url ? '<span class="err">' + esc(errs.url) + '</span>' : '<span class="hint">不填则只做 ICMP 和 TCP 检测，HTTP 显示为"未配置 URL"</span>') + '</div>' +
      '<div class="plan" id="tf-plan">' + planHtml(vals) + '</div>' +
      (formError ? '<p class="form-error" role="alert">' + esc(formError) + '</p>' : '') +
      '<div class="modal-actions"><button class="btn" type="button" data-action="close">取消</button>' +
        '<button class="btn primary" type="submit">' + (edit ? '保存修改' : '保存并开始监控') + '</button></div>' +
    '</form>';
  }
  function planHtml(v) {
    return '<div><b>ICMP</b><span>ping ' + esc(v.host || '主机') + '</span></div>' +
      '<div><b>TCP</b><span>连接 ' + esc(v.port || '端口') + ' 端口</span></div>' +
      '<div><b>HTTP</b><span>' + (v.url ? 'GET 该地址' : '不检测') + '</span></div>';
  }
  function confirmDelete(t) {
    return '<div class="modal" role="alertdialog" aria-modal="true" aria-labelledby="cd-title" aria-describedby="cd-desc">' +
      '<h2 id="cd-title">删除"' + esc(t.name) + '"？</h2>' +
      '<p id="cd-desc" style="margin:0;color:var(--ink-2)">删除后将停止检测这个目标，它的检测历史也会一起删除，无法恢复。</p>' +
      '<div class="modal-actions"><button class="btn" type="button" data-action="close">取消</button>' +
        '<button class="btn danger solid" type="button" data-action="confirm-delete" data-id="' + t.id + '">删除</button></div></div>';
  }
  function readForm(form) {
    return { name: form.name.value.trim(), host: form.host.value.trim(), port: form.port.value.trim(), url: form.url.value.trim() };
  }
  // 前端先检查一遍，规则和 openapi.yaml 一致；后端还会再检查一次
  function validate(v) {
    var e = {};
    if (!v.name) e.name = '请填写名称';
    if (!v.host) e.host = '请填写主机名或 IP';
    else if (/\s/.test(v.host)) e.host = '主机名不能包含空格';
    var p = Number(v.port);
    if (!v.port) e.port = '请填写端口';
    else if (!/^\d+$/.test(v.port) || p < 1 || p > 65535) e.port = '1–65535 之间的整数';
    if (v.url && !/^https?:\/\/\S+$/i.test(v.url)) e.url = '请以 http:// 或 https:// 开头';
    return e;
  }

  // ============ 提示消息 ============
  var toastTimer;
  function toast(msg) {
    toastRoot.innerHTML = '<div class="toast">' + esc(msg) + '</div>';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastRoot.innerHTML = ''; }, 2600);
  }

  // ============ 5. 数据加载 ============
  // 统一处理错误：401 → 退出登录；其他 → 弹出提示
  function handleError(e) {
    if (e && e.status === 401 && state.user) { logout('登录已过期，请重新登录'); return; }
    toast(e && e.message ? e.message : '出错了，请重试');
  }

  async function loadDashboard() {
    try {
      var ts = await api.listTargets();
      // 从后端同步 ICMP 故障模拟状态
      try {
        var simulation = await api.getIcmpSimulation();
        state.icmpSimulation = simulation.enabled === true;
      } catch (err) {
        console.warn('无法读取 ICMP 模拟状态:', err);
      }

      var lists = await Promise.all(ts.map(function (t) { return api.listChecks(t.id, SPARK); }));
      state.targets = ts;
      state.history = {};
      ts.forEach(function (t, i) { state.history[t.id] = lists[i].slice().reverse(); }); // 接口返回最新的在前，这里反过来
      state.loaded = true;
      if (state.route.view === 'dashboard') softRender();
    } catch (e) { handleError(e); }
  }
  async function loadDetail(id) {
    try {
      var results = await Promise.all([api.getTarget(id), api.listChecks(id, HISTORY)]);
      if (state.route.view !== 'detail' || state.route.id !== id) return; // 用户已经离开这个页面
      state.detail = { target: results[0], checks: results[1].slice().reverse() };
      softRender();
    } catch (e) {
      if (e.status === 404) { toast('这个监控目标已经不存在'); go('#/'); return; }
      handleError(e);
    }
  }
  function refreshCurrent() {
    if (!state.user) return;
    if (state.route.view === 'detail') loadDetail(state.route.id);
    else loadDashboard();
  }

  // 把一次新的检测结果合并进 state（来自"立即检测"按钮或 WebSocket 推送）
  function applyCheck(targetId, c) {
    var t = findTarget(targetId);
    if (t) {
      t.latest = c;
      var hist = state.history[t.id] || (state.history[t.id] = []);
      if (!hist.some(function (h) { return h.id === c.id; })) { hist.push(c); if (hist.length > HISTORY) hist.shift(); }
    }
    if (state.detail && state.detail.target.id === targetId) {
      state.detail.target.latest = c;
      var cs = state.detail.checks;
      if (!cs.some(function (h) { return h.id === c.id; })) { cs.push(c); if (cs.length > HISTORY) cs.shift(); }
    }
    return !!t;
  }

  // ============ 6. 实时推送 ============
  // 消息格式（见 README "WebSocket 推送格式"）：
  //   { type: 'check', targetId, check }     某个目标有了新的检测结果
  //   { type: 'targets-changed' }            有人增删改了目标，需要重新加载
  //   { type: 'poll' }                       （前端内部）断线期间定时刷新
  function onLive(ev) {
    if (ev.type === 'check') {
      var known = applyCheck(ev.targetId, ev.check);
      if (!known && state.route.view === 'dashboard') loadDashboard(); // 别人刚添加的目标
      else softRender();
    } else if (ev.type === 'targets-changed' || ev.type === 'poll') {
      refreshCurrent();
    }
  }
  function onLiveStatus(s) {
    var prev = state.live;
    state.live = s;
    updateLiveBadge();
    if (prev === 'offline' && s === 'live') refreshCurrent(); // 重新连上后补齐断线期间的数据
  }
  function startLive() { if (!stopLive) stopLive = api.connectLive(onLive, onLiveStatus); }
  function stopLiveConn() { if (stopLive) { stopLive(); stopLive = null; } }

  function logout(message) {
    api.logout();
    stopLiveConn();
    state.user = null; state.targets = []; state.history = {}; state.loaded = false; state.detail = null;
    state.authTab = 'login'; state.authError = '';
    closeModal();
    go('#/');
    if (message) toast(message);
  }

  // ============ 7. 事件 ============
  document.addEventListener('click', async function (e) {
    var el = e.target.closest('[data-action], [data-tab], [data-port]');
    if (!el) return;

    // 登录页的"登录 / 注册"切换
    if (el.dataset.tab) {
      e.preventDefault();
      state.authTab = el.dataset.tab; state.authError = '';
      render();
      return;
    }
    // 弹窗里的常用端口按钮
    if (el.dataset.port) {
      var pf = document.getElementById('target-form');
      pf.port.value = el.dataset.port;
      updatePlan(pf);
      return;
    }

    var action = el.dataset.action, id = Number(el.dataset.id);
    switch (action) {
      case 'toggle-icmp': {
        if (state.icmpSimulationBusy) return;

        state.icmpSimulationBusy = true;
        el.disabled = true;

        try {
          var result = await api.setIcmpSimulation(
            !state.icmpSimulation
          );

          state.icmpSimulation = result.enabled;

          toast(
            result.enabled
              ? 'ICMP 故障模拟已开启'
              : 'ICMP 故障模拟已关闭'
          );

        } catch (err) {
          handleError(err);
        } finally {
          state.icmpSimulationBusy = false;
          render(true);
        }

        return;
      }
      case 'overlay': if (e.target === el) closeModal(); return;
      case 'close': closeModal(); return;
      case 'logout': logout(); return;
      case 'docs': e.preventDefault(); toast('模拟模式下没有接口文档页面；连上后端后会打开 /docs'); return;
      case 'add': openModal(targetForm(null)); return;
      case 'edit': {
        var et = (state.detail && state.detail.target.id === id) ? state.detail.target : findTarget(id);
        if (et) openModal(targetForm(et));
        return;
      }
      case 'delete': {
        var dt = (state.detail && state.detail.target.id === id) ? state.detail.target : findTarget(id);
        if (dt) openModal(confirmDelete(dt));
        return;
      }
      case 'confirm-delete': {
        el.disabled = true;
        try {
          await api.deleteTarget(id);
          var name = (findTarget(id) || (state.detail && state.detail.target) || {}).name;
          state.targets = state.targets.filter(function (x) { return x.id !== id; });
          delete state.history[id];
          closeModal();
          toast('已删除"' + name + '"');
          if (state.route.view === 'detail') go('#/'); else render(true);
        } catch (err) { el.disabled = false; closeModal(); handleError(err); }
        return;
      }
      case 'check-one':
      case 'check-all': {
        el.disabled = true;
        var icon = el.querySelector('svg'); if (icon) icon.classList.add('spin');
        try {
          if (action === 'check-one') {
            var c = await api.checkNow(id);
            applyCheck(id, c);
            toast((state.detail ? state.detail.target.name : '') + '：' + diagOf(c).text);
          } else {
            var ids = state.targets.map(function (t) { return t.id; });
            var results = await Promise.all(ids.map(function (tid) { return api.checkNow(tid); }));
            results.forEach(function (r, i) { applyCheck(ids[i], r); });
            toast('已完成 ' + ids.length + ' 个目标的检测');
          }
        } catch (err) { handleError(err); }
        render(true);
        return;
      }
    }
  });

  document.addEventListener('submit', async function (e) {
    e.preventDefault();
    var form = e.target;

    // ---------- 登录 / 注册 ----------
    if (form.id === 'auth-form') {
      var u = form.username.value.trim(), p = form.password.value, reg = state.authTab === 'register';
      if (u.length < 3 || u.length > 32) { state.authError = '用户名需要 3–32 个字符'; render(); return; }
      if (p.length < 6 || p.length > 64) { state.authError = '密码需要 6–64 位'; render(); return; }
      state.busy = true; state.authError = ''; render();
      try {
        if (reg) await api.register(u, p);
        var user = await api.login(u, p);
        state.user = user.username;
        state.busy = false;
        toast(reg ? '注册成功，已自动登录' : '登录成功');
        go('#/');
      } catch (err) {
        state.busy = false;
        state.authError = err.status === 409 ? '这个用户名已经被注册了，换一个试试'
          : err.status === 401 ? '用户名或密码错误' : err.message;
        render();
      }
      return;
    }

    // ---------- 添加 / 编辑目标 ----------
    if (form.id === 'target-form') {
      var v = readForm(form), errs = validate(v);
      var editing = form.dataset.id ? Number(form.dataset.id) : null;
      var original = editing ? ((state.detail && state.detail.target.id === editing) ? state.detail.target : findTarget(editing)) : null;
      if (Object.keys(errs).length) {
        modalRoot.querySelector('.overlay').innerHTML = targetForm(original, errs, v);
        var bad = modalRoot.querySelector('[aria-invalid="true"]'); if (bad) bad.focus();
        return;
      }
      var input = { name: v.name, host: v.host, port: Number(v.port), url: v.url || null };
      var submit = form.querySelector('[type="submit"]');
      submit.disabled = true; submit.textContent = '保存中…';
      try {
        if (editing) {
          var updated = await api.updateTarget(editing, input);
          state.targets = state.targets.map(function (x) { return x.id === editing ? updated : x; });
          if (updated.latest) applyCheck(editing, updated.latest);
          if (state.detail && state.detail.target.id === editing) state.detail.target = updated;
          closeModal(); toast('已保存修改'); render(true);
        } else {
          var created = await api.createTarget(input);
          state.targets.push(created);
          state.history[created.id] = created.latest ? [created.latest] : [];
          closeModal(); toast('已添加"' + created.name + '"，开始检测');
          if (state.route.view !== 'dashboard') go('#/'); else render(true);
          var cardEl = document.querySelector('.card[data-id="' + created.id + '"]');
          if (cardEl) { cardEl.classList.add('flash'); cardEl.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
        }
      } catch (err) {
        if (err.status === 401) { handleError(err); return; }
        modalRoot.querySelector('.overlay').innerHTML = targetForm(original, {}, v, err.message);
      }
    }
  });

  function updatePlan(form) {
    var v = readForm(form), plan = document.getElementById('tf-plan');
    if (plan) plan.innerHTML = planHtml(v);
    form.querySelectorAll('[data-port]').forEach(function (b) { b.setAttribute('aria-pressed', b.dataset.port === v.port); });
  }
  document.addEventListener('input', function (e) {
    var form = e.target.form;
    if (form && form.id === 'target-form') updatePlan(form);
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && modalRoot.innerHTML) closeModal();
  });

  // 每秒更新"xx 秒前"
  setInterval(function () {
    document.querySelectorAll('[data-ago]').forEach(function (s) { s.textContent = ago(s.dataset.ago); });
  }, 1000);

  // ============ 8. 路由 ============
  //   #/              监控面板
  //   #/targets/5     id 为 5 的目标详情
  //   没登录时一律显示登录页
  function parseRoute() {
    if (!state.user) return { view: 'login' };
    var m = /^#\/targets\/(\d+)$/.exec(location.hash);
    return m ? { view: 'detail', id: Number(m[1]) } : { view: 'dashboard' };
  }
  function go(hash) {
    if (location.hash === hash) navigate(); else location.hash = hash;
  }
  function navigate() {
    var r = parseRoute();
    state.route = r;
    if (r.view === 'login') { stopLiveConn(); render(); return; }
    startLive();
    if (r.view === 'detail') {
      if (!state.detail || state.detail.target.id !== r.id) state.detail = null;
      render();
      loadDetail(r.id);
    } else {
      render();
      loadDashboard();
    }
  }
  window.addEventListener('hashchange', navigate);
  navigate();
})();
