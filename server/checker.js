
const { execFile } = require('node:child_process');
const net = require('node:net');
const dns = require('node:dns').promises;
const db = require('./db');
const {
  isIcmpSimulationEnabled
} = require('./test-settings');

const TIMEOUT = 3000;


// 仅用于本地开发的 ICMP 故障模拟
const SIMULATED_TARGET_NAME = 'ICMP故障测试';



// 每一层统一使用相同的结果结构
function layer(status, latencyMs = null, error = null) {
  return { status, latencyMs, error };
}

// ICMP：Windows Ping
function checkICMP(host) {
  return new Promise(resolve => {
    const start = performance.now();

    execFile(
      'ping',
      ['-n', '1', '-w', String(TIMEOUT), host],
      { timeout: TIMEOUT + 1500, windowsHide: true },
      (err) => {
        if (err) {
          return resolve(layer(
            'down', null,
            err.killed ? 'timeout' : 'ping failed'
          ));
        }

        resolve(layer(
          'up',
          Math.round((performance.now() - start) * 10) / 10
        ));
      }
    );
  });
}

// TCP：尝试连接目标端口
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

    socket.once('connect', () => {
      finish(layer(
        'up',
        Math.round((performance.now() - start) * 10) / 10
      ));
    });

    socket.once('timeout', () => {
      finish(layer('down', null, 'timeout'));
    });

    socket.once('error', err => {
      finish(layer('down', null, err.code || err.message));
    });

    socket.connect(port, host);
  });
}

// HTTP：请求应用服务
async function checkHTTP(url) {
  if (!url) {
    return {
      ...layer('skipped'),
      statusCode: null
    };
  }

  const start = performance.now();

  try {
    const response = await fetch(url, {
      method: 'GET',
      signal: AbortSignal.timeout(TIMEOUT),
      redirect: 'manual'
    });

    const latencyMs = Math.round(
      (performance.now() - start) * 10
    ) / 10;

    // 2xx、3xx 视为正常响应
    const success = response.status >= 200 &&
                    response.status < 400;

    await response.body?.cancel();

    return {
      status: success ? 'up' : 'down',
      latencyMs: success ? latencyMs : null,
      error: success ? null : `HTTP ${response.status}`,
      statusCode: response.status
    };
  } catch (err) {
    return {
      ...layer(
        'down',
        null,
        err.name === 'TimeoutError'
          ? 'timeout'
          : err.message
      ),
      statusCode: null
    };
  }
}

// 本地开发的安全限制：只允许检测回环地址
async function assertLocalTarget(target) {
  const host = target.host.toLowerCase();

  if (!['127.0.0.1', 'localhost', '::1'].includes(host)) {
    throw new Error('当前开发版本只允许检测本机地址');
  }

  if (target.url) {
    const parsed = new URL(target.url);

    if (!['http:', 'https:'].includes(parsed.protocol)) {
      throw new Error('只允许 HTTP 或 HTTPS');
    }

    const addresses = await dns.lookup(parsed.hostname, {
      all: true
    });

    if (!addresses.length || addresses.some(
      entry => !['127.0.0.1', '::1'].includes(entry.address)
    )) {
      throw new Error('当前开发版本的 URL 必须指向本机');
    }
  }
}

// 执行一次完整的三层检测
async function runCheck(target) {
  await assertLocalTarget(target);

  const icmp =
  isIcmpSimulationEnabled() &&
  target.name === SIMULATED_TARGET_NAME
    ? layer('down', null, 'timeout')
    : await checkICMP(target.host);

  let tcp = layer('skipped');
  let http = {
    ...layer('skipped'),
    statusCode: null
  };

  let diagnosis = 'ok';

  if (icmp.status !== 'up') {
    diagnosis = 'network';
  } else {
    tcp = await checkTCP(target.host, target.port);

    if (tcp.status !== 'up') {
      diagnosis = 'transport';
    } else if (target.url) {
      http = await checkHTTP(target.url);

      if (http.status === 'down') {
        diagnosis = 'application';
      }
    }
  }

  const time = new Date().toISOString();

  // 保存检测结果到 SQLite
  const result = db.prepare(`
    INSERT INTO checks
      (target_id, time, icmp, tcp, http, diagnosis)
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

module.exports = { runCheck };