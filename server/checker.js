// ============================================================
// checker.js：三层检测引擎
// ------------------------------------------------------------
// 对一个监控目标依次做三层检测，下层失败时上层跳过：
//   网络层  ICMP  —— 调用系统的 ping 命令，看主机能不能到达
//   传输层  TCP   —— 尝试连接指定端口，看服务有没有在监听
//   应用层  HTTP  —— 请求 URL，看服务能不能正常响应
// 第一个失败的层就是故障层（diagnosis）。
// 支持 Windows 和 macOS / Linux（ping 参数不同，见 pingArgs）。
// ============================================================

const { execFile } = require('node:child_process');
const net = require('node:net');
const dns = require('node:dns').promises;
const db = require('./db');

const TIMEOUT = 3000; // 每一层最多等待 3 秒

// 每一层统一使用相同的结果结构
function layer(status, latencyMs = null, error = null) {
  return { status, latencyMs, error };
}

function elapsed(start) {
  return Math.round((performance.now() - start) * 10) / 10;
}

// ---------- 网络层：ICMP ping ----------

// 不同系统的 ping 参数不一样：
//   Windows：-n 次数，-w 超时（毫秒）
//   macOS  ：-c 次数，-W 超时（毫秒）
//   Linux  ：-c 次数，-W 超时（秒）
function pingArgs(host, platform = process.platform) {
  if (platform === 'win32') {
    return ['-n', '1', '-w', String(TIMEOUT), host];
  }
  if (platform === 'darwin') {
    return ['-c', '1', '-W', String(TIMEOUT), host];
  }
  return ['-c', '1', '-W', String(Math.ceil(TIMEOUT / 1000)), host];
}

// 从 ping 的输出中读出往返时间（RTT）：
//   Windows 英文："time=12ms" / "time<1ms"
//   Windows 中文："时间=12ms" / "时间<1ms"
//   macOS / Linux："time=0.055 ms"
// 中文 Windows 的输出是 GBK 编码，这里按 latin1 读取，
// 中文会变成乱码，但 "=12ms"、"TTL=" 这些英文字符不受影响。
function parsePingTime(output) {
  const match = /[=<]\s*([\d.]+)\s*ms/i.exec(output);
  if (!match) return null;
  return Number(match[1]); // Windows 的 "<1ms" 按 1 ms 记录
}

// 判断 ping 是否真的收到了回复：回复里一定有 "TTL="（大小写不同）。
// 不能只看 ping 的退出码 —— Windows 在收到"目标主机无法访问"时也可能返回成功。
function pingReplied(output) {
  return /ttl=/i.test(output || '');
}

async function checkICMP(host) {
  // 先解析域名：解析失败说明域名写错或 DNS 不可用，同样到不了主机
  try {
    await dns.lookup(host);
  } catch (err) {
    return layer('down', null, err.code || 'ENOTFOUND');
  }

  return new Promise(resolve => {
    const start = performance.now();

    execFile(
      'ping',
      pingArgs(host),
      { timeout: TIMEOUT + 1500, windowsHide: true, encoding: 'latin1' },
      (err, stdout) => {
        if (!pingReplied(stdout)) {
          return resolve(layer('down', null, 'timeout'));
        }
        resolve(layer('up', parsePingTime(stdout) ?? elapsed(start)));
      }
    );
  });
}

// ---------- 传输层：TCP 端口连接 ----------
function checkTCP(host, port) {
  return new Promise(resolve => {
    const start = performance.now();
    const socket = new net.Socket();
    let finished = false;

    function finish(result) {
      if (finished) return;
      finished = true;
      socket.destroy();
      resolve(result);
    }

    socket.setTimeout(TIMEOUT);
    socket.once('connect', () => finish(layer('up', elapsed(start))));
    socket.once('timeout', () => finish(layer('down', null, 'timeout')));
    socket.once('error', err => finish(layer('down', null, err.code || err.message)));

    socket.connect(port, host);
  });
}

// ---------- 应用层：HTTP 请求 ----------
async function checkHTTP(url) {
  const start = performance.now();

  try {
    const response = await fetch(url, {
      method: 'GET',
      signal: AbortSignal.timeout(TIMEOUT),
      redirect: 'manual'
    });

    const latencyMs = elapsed(start);

    // 2xx、3xx 视为正常；4xx、5xx 视为应用层故障
    const success = response.status >= 200 && response.status < 400;

    await response.body?.cancel();

    return {
      status: success ? 'up' : 'down',
      latencyMs: success ? latencyMs : null,
      error: success ? null : `HTTP ${response.status}`,
      statusCode: response.status
    };
  } catch (err) {
    return {
      ...layer('down', null, err.name === 'TimeoutError' ? 'timeout' : (err.cause?.code || err.message)),
      statusCode: null
    };
  }
}

// ---------- 执行一次完整的三层检测，并保存结果 ----------
async function runCheck(target) {
  const icmp = await checkICMP(target.host);

  let tcp = layer('skipped');
  let http = { ...layer('skipped'), statusCode: null };
  let diagnosis = 'ok';

  if (icmp.status !== 'up') {
    diagnosis = 'network';
  } else {
    tcp = await checkTCP(target.host, target.port);

    if (tcp.status !== 'up') {
      diagnosis = 'transport';
    } else if (target.url) {
      http = await checkHTTP(target.url);
      if (http.status === 'down') diagnosis = 'application';
    }
  }

  const time = new Date().toISOString();

  const result = db.prepare(`
    INSERT INTO checks (target_id, time, icmp, tcp, http, diagnosis)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(
    target.id,
    time,
    JSON.stringify(icmp),
    JSON.stringify(tcp),
    JSON.stringify(http),
    diagnosis
  );

  return {
    id: Number(result.lastInsertRowid),
    targetId: target.id,
    time,
    icmp,
    tcp,
    http,
    diagnosis
  };
}

module.exports = { runCheck, pingArgs, parsePingTime, pingReplied };
