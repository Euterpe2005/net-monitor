/* ============================================================
   api.js：前端和后端之间的唯一通道
   ------------------------------------------------------------
   页面代码（app.js）不直接写 fetch，而是调用这里的函数，比如
   NM.api.listTargets()。好处：
     1. 所有接口集中在一个文件，和 openapi.yaml 对照着看就行；
     2. 令牌（JWT）、错误处理只写一次；
     3. 可以无缝切换"真后端"和"模拟后端（mock.js）"。
   ============================================================ */
(function () {
  'use strict';
  var NM = window.NM = window.NM || {};

  // 什么时候连真后端？只有页面是由我们的后端提供的时候（端口 3000）。
  // 其他情况一律用模拟后端：直接双击打开（file://）、用 VS Code Live Server 打开（端口 5500）等。
  // 网址带 ?mock 时，即使在 3000 端口也强制用模拟后端。
  // 如果后端以后改了端口，只需要改这里。
  var BACKEND_PORT = '3000';
  var MOCK = location.port !== BACKEND_PORT || /[?&]mock\b/.test(location.search);
  var BASE = '/api';                       // 和 openapi.yaml 里 servers 的路径一致
  var TOKEN_KEY = 'nm.token', USER_KEY = 'nm.user';

  // ---------- 本地保存登录状态（刷新页面后仍保持登录） ----------
  function save(key, value) {
    try { if (value == null) localStorage.removeItem(key); else localStorage.setItem(key, value); } catch (e) { /* 隐私模式下可能不可用，忽略 */ }
  }
  function load(key) {
    try { return localStorage.getItem(key); } catch (e) { return null; }
  }

  // ---------- 统一的错误类型 ----------
  function ApiError(status, message) {
    this.status = status;     // HTTP 状态码；0 表示连不上服务器
    this.message = message;
  }
  var DEFAULT_MSG = {
    0: '无法连接服务器，请确认后端已启动',
    400: '请求内容不合法',
    401: '登录已失效，请重新登录',
    404: '找不到该监控目标',
    405: '后端不支持这个请求，请确认页面是由后端（端口 3000）打开的',
    409: '数据冲突',
    500: '服务器出错了，请稍后再试'
  };

  // ---------- 所有请求都经过这里 ----------
  async function request(method, path, body) {
    var token = load(TOKEN_KEY);
    var res;

    if (MOCK) {
      res = await NM.mock.handle(method, path, body, token);
    } else {
      var headers = { 'Accept': 'application/json' };
      if (body !== undefined) headers['Content-Type'] = 'application/json';
      if (token) headers['Authorization'] = 'Bearer ' + token;   // JWT 放在请求头里
      var r;
      try {
        r = await fetch(BASE + path, { method: method, headers: headers, body: body !== undefined ? JSON.stringify(body) : undefined });
      } catch (e) {
        throw new ApiError(0, DEFAULT_MSG[0]);
      }
      var data = null;
      if (r.status !== 204) { try { data = await r.json(); } catch (e) { /* 没有 JSON 内容 */ } }
      res = { status: r.status, body: data };
    }

    if (res.status >= 200 && res.status < 300) return res.body;
    throw new ApiError(res.status, (res.body && res.body.error) || DEFAULT_MSG[res.status] || ('请求失败（' + res.status + '）'));
  }

  // ---------- 实时推送：WebSocket ----------
  // onEvent(消息)：收到一条推送；onStatus(状态)：'connecting' | 'live' | 'offline' | 'mock'
  // 断线后自动重连（等待时间逐渐加长），断线期间每 30 秒发出一次 {type:'poll'}，让页面主动刷新
  function connectLive(onEvent, onStatus) {
    if (MOCK) return NM.mock.subscribe(onEvent, onStatus);

    var ws = null, stopped = false, retry = 1000, retryTimer = null, pollTimer = null;
    function startPoll() { if (!pollTimer) pollTimer = setInterval(function () { onEvent({ type: 'poll' }); }, 30000); }
    function stopPoll() { clearInterval(pollTimer); pollTimer = null; }
    function scheduleReconnect() {
      clearTimeout(retryTimer);
      retryTimer = setTimeout(open, retry);
      retry = Math.min(retry * 2, 30000);
    }
    function open() {
      if (stopped) return;
      onStatus('connecting');
      var url = (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws?token=' + encodeURIComponent(load(TOKEN_KEY) || '');
      try { ws = new WebSocket(url); } catch (e) { onStatus('offline'); startPoll(); scheduleReconnect(); return; }
      ws.onopen = function () { retry = 1000; stopPoll(); onStatus('live'); };
      ws.onmessage = function (m) { try { onEvent(JSON.parse(m.data)); } catch (e) { /* 忽略格式不对的消息 */ } };
      ws.onclose = function () { if (stopped) return; onStatus('offline'); startPoll(); scheduleReconnect(); };
    }
    open();
    return function stop() { stopped = true; stopPoll(); clearTimeout(retryTimer); if (ws) ws.close(); };
  }

  // ---------- 对外提供的函数：每个对应 openapi.yaml 里的一个接口 ----------
  NM.api = {
    isMock: MOCK,
    ApiError: ApiError,

    getUser: function () { return load(USER_KEY); },
    hasToken: function () { return !!load(TOKEN_KEY); },

    // POST /register
    register: function (username, password) {
      return request('POST', '/register', { username: username, password: password });
    },
    // POST /login —— 成功后保存令牌和用户名
    login: async function (username, password) {
      var data = await request('POST', '/login', { username: username, password: password });
      save(TOKEN_KEY, data.token);
      save(USER_KEY, data.user.username);
      return data.user;
    },
    logout: function () { save(TOKEN_KEY, null); save(USER_KEY, null); },

    // GET /targets
    listTargets: function () { return request('GET', '/targets'); },
    // GET /targets/{id}
    getTarget: function (id) { return request('GET', '/targets/' + id); },
    // POST /targets
    createTarget: function (input) { return request('POST', '/targets', input); },
    // PUT /targets/{id}
    updateTarget: function (id, input) { return request('PUT', '/targets/' + id, input); },
    // DELETE /targets/{id}
    deleteTarget: function (id) { return request('DELETE', '/targets/' + id); },
    // GET /targets/{id}/checks?limit=N —— 返回的是最新的在前
    listChecks: function (id, limit) { return request('GET', '/targets/' + id + '/checks?limit=' + (limit || 50)); },
    // POST /targets/{id}/check
    checkNow: function (id) { return request('POST', '/targets/' + id + '/check'); },
    // GET /test-settings/icmp — 读取 ICMP 模拟状态
    getIcmpSimulation: function () {
      return request('GET', '/test-settings/icmp');
    },
    // PUT /test-settings/icmp — 修改 ICMP 模拟状态
    setIcmpSimulation: function (enabled) {
      return request('PUT', '/test-settings/icmp', {
        enabled: enabled
      });
    },

    connectLive: connectLive
  };
})();
