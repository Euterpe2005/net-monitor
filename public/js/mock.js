/* ============================================================
   mock.js：模拟后端
   ------------------------------------------------------------
   作用：后端还没写好时，让前端也能单独运行和测试。
   什么时候启用：用浏览器直接双击打开 index.html（地址以 file:// 开头），
                或者网址后面带 ?mock 时。由后端正常提供页面时不会启用。
   原则：严格按照 openapi.yaml —— 同样的路径、同样的返回格式、同样的错误码。
         所以它也可以当作 hzj 写后端时的"参考答案"。
   数据只存在浏览器内存里，刷新页面就会重置。
   ============================================================ */
(function () {
  'use strict';
  var NM = window.NM = window.NM || {};

  var INTERVAL = 30;                 // 自动检测间隔（秒）
  var DEMO = { username: 'eric', password: 'secret123' };

  var users = {};                    // 用户名 -> { id, username, password }
  var targets = [];                  // 监控目标
  var checks = {};                   // targetId -> 检测结果数组（旧的在前）
  var nextUserId = 1, nextTargetId = 1, nextCheckId = 1;

  users[DEMO.username] = { id: nextUserId++, username: DEMO.username, password: DEMO.password };

  // ---------- 模拟三层检测 ----------
  function round(v) { return v < 10 ? Math.round(v * 10) / 10 : Math.round(v); }
  function jitter(base, ratio) { return round(Math.max(0.1, base * (1 + (Math.random() - 0.5) * 2 * ratio))); }
  function isLocal(host) { return /^(localhost|127\.0\.0\.1)$/i.test(host); }

  // 每个目标"平时"的延迟（ICMP / TCP / HTTP，毫秒）
  function profileFor(host) {
    var known = {
      'www.shou.edu.cn': [18, 21, 86],
      'www.baidu.com': [8, 9, 42],
      'github.com': [220, 230, 600],
      '114.114.114.114': [14, 15, 60]
    };
    if (known[host]) return known[host];
    if (isLocal(host)) return [0.3, 0.6, 4];
    var b = 20 + Math.random() * 40;
    return [b, b * 1.1, b * 4];
  }

  // 模拟故障的规则，和真实后端 + 本机测试服务（npm run demo）的表现一致：
  //   192.0.2.1（专门用于文档的测试地址）→ 网络层故障，ping 不通
  //   本机 8082 端口（没有服务）         → 传输层故障，连接被拒绝
  //   本机 8083 端口（返回 500）         → 应用层故障
  function faultFor(t, time) {
    if (time < (t._faultAfter || 0)) return null;
    if (t.host === '192.0.2.1') return 'network';
    if (isLocal(t.host) && t.port === 8082) return 'transport';
    if (isLocal(t.host) && t.port === 8083 && t.url) return 'application';
    return null;
  }

  function runCheck(t, time) {
    time = time || Date.now();
    var p = t._profile, fault = faultFor(t, time);
    var c = { id: nextCheckId++, targetId: t.id, time: new Date(time).toISOString() };

    // 网络层：ICMP ping
    c.icmp = fault === 'network'
      ? { status: 'down', latencyMs: null, error: 'timeout' }
      : { status: 'up', latencyMs: jitter(p[0], 0.15), error: null };

    // 传输层：TCP 连接（ping 不通就跳过）
    if (c.icmp.status !== 'up') c.tcp = { status: 'skipped', latencyMs: null, error: null };
    else if (fault === 'transport') c.tcp = { status: 'down', latencyMs: null, error: 'ECONNREFUSED' };
    else c.tcp = { status: 'up', latencyMs: jitter(p[1], 0.15), error: null };

    // 应用层：HTTP 请求（TCP 不通或没填 url 就跳过）
    if (!t.url || c.tcp.status !== 'up') c.http = { status: 'skipped', latencyMs: null, error: null, statusCode: null };
    else if (fault === 'application') c.http = { status: 'down', latencyMs: null, error: 'HTTP 500', statusCode: 500 };
    else c.http = { status: 'up', latencyMs: jitter(p[2], 0.2), error: null, statusCode: 200 };

    // 故障定位：从下往上，第一个失败的层就是故障层
    c.diagnosis = c.icmp.status === 'down' ? 'network'
      : c.tcp.status === 'down' ? 'transport'
      : c.http.status === 'down' ? 'application'
      : 'ok';

    var list = checks[t.id] || (checks[t.id] = []);
    list.push(c);
    if (list.length > 500) list.shift();
    return c;
  }

  function addTarget(input, createdAt) {
    var t = {
      id: nextTargetId++,
      name: input.name, host: input.host, port: input.port, url: input.url || null,
      createdAt: new Date(createdAt || Date.now()).toISOString(),
      _profile: profileFor(input.host), _faultAfter: 0
    };
    targets.push(t);
    return t;
  }

  // 公开给前端的形状（去掉 _ 开头的内部字段，加上 latest）
  function pub(t) {
    var list = checks[t.id] || [];
    return { id: t.id, name: t.name, host: t.host, port: t.port, url: t.url, createdAt: t.createdAt, latest: list.length ? list[list.length - 1] : null };
  }

  // ---------- 预置示例数据 ----------
  (function seed() {
    var now = Date.now(), start = now - 29 * INTERVAL * 1000;
    [
      { name: '学校官网', host: 'www.shou.edu.cn', port: 443, url: 'https://www.shou.edu.cn' },
      { name: '百度', host: 'www.baidu.com', port: 443, url: 'https://www.baidu.com' },
      { name: 'GitHub', host: 'github.com', port: 443, url: 'https://github.com' },
      { name: '本机测试服务 A', host: 'localhost', port: 8081, url: 'http://localhost:8081' },
      { name: '本机测试服务 B', host: 'localhost', port: 8082, url: 'http://localhost:8082' },
      { name: '本机测试服务 C', host: 'localhost', port: 8083, url: 'http://localhost:8083' },
      { name: '公共 DNS', host: '114.114.114.114', port: 53, url: null }
    ].forEach(function (o) {
      var t = addTarget(o, now - 2 * 3600 * 1000);
      if (t.port === 8082) t._faultAfter = now - 5 * INTERVAL * 1000; // 测试服务 B 从 2.5 分钟前开始故障
      if (t.port === 8083) t._faultAfter = now - 2 * INTERVAL * 1000; // 测试服务 C 从 1 分钟前开始故障
      for (var i = 0; i < 30; i++) runCheck(t, start + i * INTERVAL * 1000);
    });
  })();

  // ---------- 请求处理：和 openapi.yaml 一一对应 ----------
  function reply(status, body) { return { status: status, body: body === undefined ? null : JSON.parse(JSON.stringify(body)) }; }
  function fail(status, message) { return reply(status, { error: message }); }

  function checkCredentials(b) {
    if (!b || typeof b.username !== 'string' || typeof b.password !== 'string') return '需要 username 和 password';
    if (b.username.length < 3 || b.username.length > 32) return '用户名需要 3–32 个字符';
    if (b.password.length < 6 || b.password.length > 64) return '密码需要 6–64 个字符';
    return null;
  }
  function checkTarget(b) {
    if (!b || typeof b !== 'object') return '请求内容必须是 JSON 对象';
    if (typeof b.name !== 'string' || !b.name.trim() || b.name.length > 50) return 'name 需要 1–50 个字符';
    if (typeof b.host !== 'string' || !b.host.trim() || b.host.length > 255) return 'host 需要 1–255 个字符';
    if (!/^[A-Za-z0-9.:\[\]][A-Za-z0-9.:\-\[\]]*$/.test(b.host.trim())) return '主机地址只能包含字母、数字、点、短横线和冒号';
    if (typeof b.port !== 'number' || b.port % 1 !== 0 || b.port < 1 || b.port > 65535) return 'port 必须是 1–65535 的整数';
    if (b.url != null && typeof b.url !== 'string') return 'url 必须是字符串或 null';
    return null;
  }
  function userFromToken(token) {
    var m = /^mock\.(.+)$/.exec(token || '');
    return m && users[m[1]] ? users[m[1]] : null;
  }
  function find(id) { for (var i = 0; i < targets.length; i++) if (targets[i].id === id) return targets[i]; return null; }

  function route(method, path, body, token) {
    var parts = path.split('?'), url = parts[0], query = parts[1] || '';
    var e;

    // POST /register —— 注册
    if (url === '/register' && method === 'POST') {
      if ((e = checkCredentials(body))) return fail(400, e);
      if (users[body.username]) return fail(409, '用户名已被占用');
      var u = { id: nextUserId++, username: body.username, password: body.password };
      users[u.username] = u;
      return reply(201, { id: u.id, username: u.username });
    }

    // POST /login —— 登录，返回令牌
    if (url === '/login' && method === 'POST') {
      if ((e = checkCredentials(body))) return fail(400, e);
      var found = users[body.username];
      if (!found || found.password !== body.password) return fail(401, '用户名或密码错误');
      return reply(200, { token: 'mock.' + found.username, user: { id: found.id, username: found.username } });
    }

    // 其余接口都要登录
    if (!userFromToken(token)) return fail(401, '未登录或令牌无效');

    // /targets —— 列表 / 添加
    if (url === '/targets') {
      if (method === 'GET') return reply(200, targets.map(pub));
      if (method === 'POST') {
        if ((e = checkTarget(body))) return fail(400, e);
        var t = addTarget(body);
        runCheck(t);                                   // 添加后立即检测一次
        return reply(201, pub(t));
      }
      return fail(405, '不支持的请求方法');
    }

    // /targets/{id}、/targets/{id}/checks、/targets/{id}/check
    var m = /^\/targets\/(\d+)(\/checks|\/check)?$/.exec(url);
    if (!m) return fail(404, '接口不存在');
    var target = find(Number(m[1]));
    if (!target) return fail(404, '找不到该监控目标');

    if (!m[2]) {
      if (method === 'GET') return reply(200, pub(target));
      if (method === 'PUT') {
        if ((e = checkTarget(body))) return fail(400, e);
        if (body.host !== target.host) target._profile = profileFor(body.host);
        target.name = body.name; target.host = body.host; target.port = body.port; target.url = body.url || null;
        target._faultAfter = 0;
        runCheck(target);                              // 改完立即按新配置检测一次
        return reply(200, pub(target));
      }
      if (method === 'DELETE') {
        targets = targets.filter(function (x) { return x !== target; });
        delete checks[target.id];
        return reply(204);
      }
      return fail(405, '不支持的请求方法');
    }

    if (m[2] === '/checks' && method === 'GET') {
      var lm = /(?:^|&)limit=([^&]*)/.exec(query);
      var limit = lm ? Number(lm[1]) : 50;
      if (!(limit >= 1 && limit <= 500 && limit % 1 === 0)) return fail(400, 'limit 必须是 1–500 的整数');
      return reply(200, (checks[target.id] || []).slice(-limit).reverse()); // 最新的在前
    }

    if (m[2] === '/check' && method === 'POST') return reply(200, runCheck(target));

    return fail(405, '不支持的请求方法');
  }

  NM.mock = {
    demo: DEMO,
    interval: INTERVAL,
    // 处理一次请求；加一点随机延迟，模拟真实网络
    handle: function (method, path, body, token) {
      return new Promise(function (resolve) {
        setTimeout(function () { resolve(route(method, path, body, token)); }, 120 + Math.random() * 180);
      });
    },
    // 模拟 WebSocket 推送：每 INTERVAL 秒检测一次所有目标，逐个推送结果
    subscribe: function (onEvent, onStatus) {
      onStatus('mock');
      var timer = setInterval(function () {
        targets.forEach(function (t) { onEvent({ type: 'check', targetId: t.id, check: JSON.parse(JSON.stringify(runCheck(t))) }); });
      }, INTERVAL * 1000);
      return function () { clearInterval(timer); };
    }
  };
})();
