/* ============================================================
   scene.js：立体三层图（canvas）
   模式：overview 总览全部目标 · focus 只看一个目标 · hero 登录页装饰
   三块平面自下而上：ICMP 网络层 → TCP 传输层 → HTTP 应用层。
   检测包从底层往上穿，在失败的那一层撞出该层颜色的波纹。
   ============================================================ */
window.Scene = function (canvas, opt) {
  'use strict';
  opt = opt || {};
  var ctx = canvas.getContext('2d'), KEYS = ['icmp', 'tcp', 'http'];
  var LAYER = { icmp: '网络层', tcp: '传输层', http: '应用层' };
  var NAMES = ['ICMP  网络层', 'TCP  传输层', 'HTTP  应用层'];
  var W, H, S, GAP, CX, CY, DPR, T = {}, C30 = Math.cos(Math.PI / 6);
  var nodes = [], packets = [], rings = [], running = true, cycle = 0, last = performance.now();
  var reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  var FONT = "\"Inter Tight\", \"Noto Sans SC\", \"PingFang SC\", \"Microsoft YaHei\", sans-serif";

  function v(n) { return getComputedStyle(document.documentElement).getPropertyValue(n).trim(); }
  function readTheme() {
    ['--c-plane', '--c-label', '--c-node', '--c-packet', '--c-bgglow'].forEach(function (n) { T[n] = v(n); });
    ['--c-plane-a', '--c-edge-a', '--c-grid-a', '--c-halo', '--c-bgglow-a'].forEach(function (n) { T[n] = parseFloat(v(n)); });
    KEYS.forEach(function (k) { T[k] = v('--l-' + k); });
    T.dark = document.documentElement.dataset.theme === 'dark';
    T.text = v('--text');
  }
  function size() {
    DPR = Math.min(window.devicePixelRatio || 1, 2);
    W = canvas.clientWidth; H = canvas.clientHeight;
    if (!W || !H) return;
    canvas.width = W * DPR; canvas.height = H * DPR; ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    var left = opt.reserveLeft ? opt.reserveLeft(W) : 0, top = opt.reserveTop || 0, bottom = opt.reserveBottom ? opt.reserveBottom(W, H) : 0;
    var room = W - left, h = H - top - bottom, focus = opt.mode === 'focus';
    // 三层总高 = S（平面）+ 2 * GAP，按可用高度分配
    S = Math.max(110, Math.min(room * (focus ? .5 : .6), h * (focus ? .46 : opt.mode === 'hero' ? .44 : .36)));
    GAP = Math.max(56, Math.min(h * (focus ? .2 : .16), focus ? 130 : 145));
    CX = left + room / 2 + (focus ? -S * .18 : left ? 0 : 20);
    CY = top + h / 2 + GAP;
  }
  function P(x, y, z) { return [CX + (x - y) * C30 * S, CY + (x + y) * .5 * S - z * GAP]; }
  function rgba(rgb, a) { return 'rgba(' + rgb + ',' + a + ')'; }
  function hexA(hex, a) { if (!hex || hex[0] !== '#') return 'rgba(128,128,128,' + a + ')'; var n = parseInt(hex.slice(1), 16); return 'rgba(' + (n >> 16) + ',' + (n >> 8 & 255) + ',' + (n & 255) + ',' + a + ')'; }
  function roundRect(x, y, w, h, r) { ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); }
  function ellipse(x, y, r, col, lw) { ctx.beginPath(); ctx.ellipse(x, y, r * C30 * 1.15, r * .58, 0, 0, Math.PI * 2); ctx.strokeStyle = col; ctx.lineWidth = lw; ctx.stroke(); }

  // 目标在平面上的位置：前 7 个手排，之后按螺旋铺开
  var HAND = [[-.3, -.28], [.05, -.36], [.32, -.22], [-.34, .12], [-.02, .02], [.3, .2], [-.08, .34], [.18, -.02], [-.18, -.06], [.12, .36]];
  function posFor(i) {
    if (opt.mode === 'focus') return [0, 0];
    if (i < HAND.length) return HAND[i];
    var a = i * 2.39996, r = .1 + .32 * Math.sqrt((i - HAND.length + 1) / 14);
    return [Math.cos(a) * r, Math.sin(a) * r];
  }
  function info(latest) {
    var fail = -1, reach = 2;
    if (!latest) return { fail: -1, reach: -1 };
    for (var k = 0; k < 3; k++) { if (latest[KEYS[k]].s === 'down') { fail = k; reach = k; break; } if (latest[KEYS[k]].s === 'skip') { reach = k - 1; break; } }
    return { fail: fail, reach: reach };
  }

  function setTargets(list) {
    var old = {}; nodes.forEach(function (n) { old[n.id] = n; });
    nodes = list.map(function (t, i) {
      var n = old[t.id] || { id: t.id, glow: [0, 0, 0], hl: 0, a: 0 };
      var p = posFor(i), inf = info(t.latest);
      n.name = t.name; n.url = t.url; n.latest = t.latest; n.x = p[0]; n.y = p[1]; n.fail = inf.fail; n.reach = inf.reach;
      return n;
    });
    packets = packets.filter(function (pk) { return nodes.indexOf(pk.n) >= 0; });
  }
  function byId(id) { for (var i = 0; i < nodes.length; i++) if (nodes[i].id === id) return nodes[i]; return null; }
  function fire(n, delay) { if (n && n.latest) packets.push({ n: n, z: -.9, born: performance.now() + (delay || 0) }); }

  function faultsAt(z) { return nodes.filter(function (n) { return n.fail === z; }).length; }

  function plane(z) {
    var a = P(-.5, -.5, z), b = P(.5, -.5, z), c = P(.5, .5, z), d = P(-.5, .5, z);
    var bad = opt.mode !== 'hero' && faultsAt(z) > 0, col = T[KEYS[z]];
    ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.lineTo(c[0], c[1]); ctx.lineTo(d[0], d[1]); ctx.closePath();
    var g = ctx.createLinearGradient(a[0], a[1], c[0], c[1]);
    if (bad) { g.addColorStop(0, hexA(col, T.dark ? .14 : .08)); g.addColorStop(1, hexA(col, .02)); }
    else { g.addColorStop(0, rgba(T['--c-plane'], T['--c-plane-a'])); g.addColorStop(1, rgba(T['--c-plane'], T['--c-plane-a'] * .25)); }
    ctx.fillStyle = g; ctx.fill();
    ctx.lineWidth = bad ? 1.6 : 1.1; ctx.strokeStyle = bad ? hexA(col, .75) : rgba(T['--c-plane'], T['--c-edge-a']); ctx.stroke();
    ctx.strokeStyle = bad ? hexA(col, .1) : rgba(T['--c-plane'], T['--c-grid-a']); ctx.lineWidth = 1;
    for (var i = 1; i < 8; i++) {
      var f = -.5 + i / 8, p1 = P(f, -.5, z), p2 = P(f, .5, z), p3 = P(-.5, f, z), p4 = P(.5, f, z);
      ctx.beginPath(); ctx.moveTo(p1[0], p1[1]); ctx.lineTo(p2[0], p2[1]); ctx.moveTo(p3[0], p3[1]); ctx.lineTo(p4[0], p4[1]); ctx.stroke();
    }
    if (opt.mode === 'hero') return;
    // 层名：左侧顶点外，右对齐
    var L = P(-.5, .5, z), x0 = L[0] - 18;
    ctx.textAlign = 'right'; ctx.font = '600 14px ' + FONT;
    ctx.fillStyle = bad ? col : rgba(T['--c-label'], .85); ctx.fillText(NAMES[z], x0, L[1] - 3);
    if (opt.mode === 'overview') {
      if (bad) {
        var txt = faultsAt(z) + ' 个故障';
        ctx.font = '600 12px ' + FONT; var w2 = ctx.measureText(txt).width + 16;
        ctx.fillStyle = col; roundRect(x0 - w2, L[1] + 6, w2, 20, 10); ctx.fill();
        ctx.textAlign = 'left'; ctx.fillStyle = '#fff'; ctx.fillText(txt, x0 - w2 + 8, L[1] + 20.5);
      } else if (nodes.length) {
        ctx.font = '500 12px ' + FONT; ctx.fillStyle = rgba(T['--c-label'], .6);
        var any = nodes.some(function (n) { return n.reach >= z || n.fail === z; });
        ctx.fillText(any ? '全部通过' : '无目标到达', x0, L[1] + 16);
      }
    }
    ctx.textAlign = 'left';
  }
  function node(n, z, now) {
    if (!n.latest) { ellipse.apply(null, P(n.x, n.y, z).concat([6, rgba(T['--c-label'], .3), 1])); return; }
    var p = P(n.x, n.y, z), st = n.latest[KEYS[z]].s, g = n.glow[z], big = opt.mode === 'focus' ? 1.7 : 1;
    ctx.globalAlpha = n.a;
    if (st === 'down') {
      var col = T[KEYS[z]], pulse = reduce ? .5 : .5 + .5 * Math.sin(now / 260);
      var halo = ctx.createRadialGradient(p[0], p[1], 0, p[0], p[1], 90 * big);
      halo.addColorStop(0, hexA(col, T['--c-halo'])); halo.addColorStop(1, hexA(col, 0));
      ctx.save(); ctx.translate(p[0], p[1]); ctx.scale(1, .58); ctx.translate(-p[0], -p[1]); ctx.fillStyle = halo; ctx.beginPath(); ctx.arc(p[0], p[1], 90 * big, 0, Math.PI * 2); ctx.fill(); ctx.restore();
      ctx.save(); ctx.shadowColor = col; ctx.shadowBlur = 14 + 12 * pulse;
      ctx.beginPath(); ctx.ellipse(p[0], p[1], 8 * big * C30 * 1.15, 8 * big * .58, 0, 0, Math.PI * 2); ctx.fillStyle = col; ctx.fill(); ctx.restore();
      ellipse(p[0], p[1], (17 + 6 * pulse) * big, hexA(col, .55 - .3 * pulse), 1.4);
    } else if (st === 'skip') {
      ctx.setLineDash([3, 3]); ellipse(p[0], p[1], 7 * big, rgba(T['--c-label'], .4), 1); ctx.setLineDash([]);
    } else {
      ctx.save(); ctx.shadowColor = rgba(T['--c-node'], 1); ctx.shadowBlur = (T.dark ? 8 : 4) + 22 * g + 12 * n.hl;
      var r = (5.5 + 4 * g) * big;
      ctx.beginPath(); ctx.ellipse(p[0], p[1], r * C30 * 1.15, r * .58, 0, 0, Math.PI * 2);
      ctx.fillStyle = rgba(T['--c-node'], .7 + .3 * g); ctx.fill(); ctx.restore();
    }
    ctx.globalAlpha = 1;
  }
  function beam(n, z) {
    var top = n.fail >= 0 ? n.fail : n.reach; if (z + 1 > top) return;
    var a = P(n.x, n.y, z), b = P(n.x, n.y, z + 1);
    ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]);
    ctx.strokeStyle = rgba(T['--c-node'], ((T.dark ? .24 : .3) + .45 * n.hl) * n.a); ctx.lineWidth = (opt.mode === 'focus' ? 2 : 1) + n.hl; ctx.stroke();
  }
  function card(x, y, t1, t2, col, hl) {
    ctx.font = '600 13px ' + FONT; var w1 = ctx.measureText(t1).width; ctx.font = '600 12px ' + FONT; var w = Math.max(w1, ctx.measureText(t2).width) + 22;
    ctx.save(); ctx.shadowColor = T.dark ? 'rgba(0,0,0,.4)' : 'rgba(20,30,60,.12)'; ctx.shadowBlur = 16; ctx.shadowOffsetY = 4;
    ctx.fillStyle = T.dark ? 'rgba(14,16,22,.92)' : 'rgba(255,255,255,.97)'; roundRect(x, y, w, 42, 9); ctx.fill(); ctx.restore();
    ctx.strokeStyle = hexA(col, .55 + .45 * hl); ctx.lineWidth = 1 + hl; roundRect(x, y, w, 42, 9); ctx.stroke();
    ctx.font = '600 13px ' + FONT; ctx.fillStyle = T.text; ctx.fillText(t1, x + 11, y + 17);
    ctx.font = '600 12px ' + FONT; ctx.fillStyle = col; ctx.fillText(t2, x + 11, y + 33);
  }
  function label(n) {
    if (!n.latest || opt.mode === 'hero') return;
    ctx.save(); ctx.globalAlpha = n.a;
    if (opt.mode === 'focus') {
      // 单目标：每一层旁边写出这一层的结果
      for (var z = 0; z < 3; z++) {
        var r = n.latest[KEYS[z]], p = P(n.x, n.y, z), x = p[0] + 30, y = p[1] - 21;
        if (r.s === 'down') { card(x, y, NAMES[z].replace('  ', ' · '), '失败 · ' + r.e, T[KEYS[z]], 1); }
        else {
          ctx.font = '600 13px ' + FONT; ctx.fillStyle = r.s === 'up' ? T.text : rgba(T['--c-label'], .6);
          ctx.fillText(r.s === 'up' ? (z === 2 ? r.status + ' · ' : '') + r.ms + ' ms' : (z === 2 && !n.url ? '未配置 URL' : '下层失败，未检测'), x, p[1] + 5);
        }
      }
    } else {
      var bad = n.fail >= 0, zz = bad ? n.fail : 2, q = P(n.x, n.y, zz);
      if (bad) {
        var col = T[KEYS[n.fail]], up = n.fail === 2, cx = q[0] + 26, cy = up ? q[1] - 58 : q[1] + 16;
        ctx.strokeStyle = hexA(col, .8); ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(q[0] + 6, q[1] + (up ? -3 : 3)); ctx.lineTo(cx, up ? cy + 42 : cy); ctx.stroke();
        card(cx, cy, n.name, LAYER[KEYS[n.fail]] + '故障 · ' + n.latest[KEYS[n.fail]].e, col, n.hl);
      } else {
        ctx.font = '500 12px ' + FONT; ctx.fillStyle = rgba(T['--c-label'], .6 + .4 * n.hl);
        ctx.fillText(n.name, q[0] + 12, q[1] - 8);
      }
    }
    ctx.restore();
  }
  function packetDraw(pk) {
    var n = pk.n, p = P(n.x, n.y, pk.z);
    for (var k = 0; k < 12; k++) {
      var q = P(n.x, n.y, pk.z - k * .05);
      ctx.beginPath(); ctx.arc(q[0], q[1], Math.max(.6, 3.2 - k * .22), 0, Math.PI * 2);
      ctx.fillStyle = rgba(T['--c-packet'], (.5 - k * .04) * pk.a); ctx.fill();
    }
    ctx.save(); ctx.shadowColor = rgba(T['--c-packet'], 1); ctx.shadowBlur = T.dark ? 26 : 12;
    ctx.beginPath(); ctx.arc(p[0], p[1], 4.4, 0, Math.PI * 2); ctx.fillStyle = T.dark ? 'rgba(255,255,255,' + pk.a + ')' : rgba(T['--c-packet'], pk.a); ctx.fill(); ctx.restore();
  }

  function frame(now) {
    if (!running) return;
    var dt = Math.min(.05, (now - last) / 1000); last = now;
    if (!W) size();
    if (!reduce && now > cycle) { nodes.forEach(function (n, i) { fire(n, i * (opt.mode === 'focus' ? 0 : 260)); }); cycle = now + (opt.mode === 'focus' ? 1800 : 3200); }
    ctx.clearRect(0, 0, W, H);
    var c0 = P(0, 0, 1), rg = ctx.createRadialGradient(c0[0], c0[1], 10, c0[0], c0[1], S * 1.1);
    rg.addColorStop(0, rgba(T['--c-bgglow'], T['--c-bgglow-a'])); rg.addColorStop(1, rgba(T['--c-bgglow'], 0));
    ctx.fillStyle = rg; ctx.fillRect(0, 0, W, H);

    nodes.forEach(function (n) { n.a = Math.min(1, n.a + dt * 2.5); for (var k = 0; k < 3; k++) n.glow[k] = Math.max(0, n.glow[k] - dt * 2.2); });
    packets.forEach(function (pk) {
      if (now < pk.born) { pk.a = 0; return; }
      var n = pk.n, stop = n.fail >= 0 ? n.fail : n.reach;
      pk.z += dt * 1.55; pk.a = Math.min(1, (pk.z + .9) * 2);
      for (var k = 0; k < 3; k++) if (!pk['p' + k] && pk.z >= k && k <= stop) { pk['p' + k] = 1; if (n.fail !== k) n.glow[k] = 1; }
      if (n.fail >= 0 && pk.z >= n.fail) { pk.dead = 1; var p = P(n.x, n.y, n.fail); rings.push({ x: p[0], y: p[1], t: 0, col: T[KEYS[n.fail]] }); }
      else if (n.fail < 0 && pk.z >= stop) { pk.a *= .8; if (pk.z > stop + .3 || pk.a < .05) pk.dead = 1; }
    });
    packets = packets.filter(function (p) { return !p.dead; });

    for (var z = 0; z < 3; z++) {
      plane(z);
      nodes.forEach(function (n) { node(n, z, now); });
      packets.forEach(function (pk) { if (now >= pk.born && (Math.floor(pk.z) === z || (z === 0 && pk.z < 0))) packetDraw(pk); });
      if (z < 2) nodes.forEach(function (n) { beam(n, z); });
    }
    rings = rings.filter(function (r) { r.t += dt; return r.t < 1.1; });
    rings.forEach(function (r) {
      var e = 1 - Math.pow(1 - r.t / 1.1, 3), big = opt.mode === 'focus' ? 1.5 : 1;
      ellipse(r.x, r.y, (8 + 56 * e) * big, hexA(r.col, .85 * (1 - e)), 2.2 - e);
      ellipse(r.x, r.y, (4 + 30 * e) * big, hexA(r.col, .55 * (1 - e)), 1);
    });
    nodes.forEach(label);
    requestAnimationFrame(frame);
  }

  readTheme(); size();
  var ro = window.ResizeObserver ? new ResizeObserver(size) : null; if (ro) ro.observe(canvas);
  requestAnimationFrame(frame);

  return {
    setTargets: function (list) { setTargets(list); },
    fire: function (id, delay) { fire(byId(id), delay); },
    fireAll: function () { nodes.forEach(function (n, i) { fire(n, i * 90); }); },
    highlight: function (id, on) { var n = byId(id); if (n && window.gsap) gsap.to(n, { hl: on ? 1 : 0, duration: on ? .35 : .5, ease: 'power2.out' }); else if (n) n.hl = on ? 1 : 0; if (on) fire(n); },
    theme: readTheme,
    destroy: function () { running = false; if (ro) ro.disconnect(); }
  };
};
