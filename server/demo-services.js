// ============================================================
// demo-services.js：本机测试服务（答辩演示用）
// ------------------------------------------------------------
// 运行：npm run demo（Windows PowerShell 用 npm.cmd run demo）
// 在本机启动两个小网站，配合 8082 这个"没有服务"的端口，
// 就能制造出真实的故障，不需要任何模拟开关：
//
//   端口 8081  正常返回 200        →  三层全部正常
//   端口 8082  不启动任何服务      →  传输层故障（TCP 连接被拒绝）
//   端口 8083  故意返回 500        →  应用层故障（HTTP 出错）
//   主机 192.0.2.1（RFC 5737 测试地址，保证不可达）→ 网络层故障
//
// 现场演示：在这个终端按 Ctrl + C 关掉测试服务，8081 会在 30 秒内
// 变成"传输层故障"；重新运行 npm run demo，又会恢复正常。
// ============================================================

const http = require('node:http');

function start(port, statusCode, text) {
  const server = http.createServer((req, res) => {
    res.writeHead(statusCode, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(text + '\n');
  });

  server.on('error', err => {
    if (err.code === 'EADDRINUSE') {
      console.error(`端口 ${port} 已被占用，可能测试服务已经在运行了。`);
      process.exit(1);
    }
    throw err;
  });

  server.listen(port, () => {
    console.log(`  http://localhost:${port}  →  返回 ${statusCode}`);
  });
}

console.log('本机测试服务已启动：');
start(8081, 200, '测试服务 A：一切正常');
start(8083, 500, '测试服务 C：模拟程序内部错误');

setTimeout(() => {
  console.log('');
  console.log('在监控面板里添加这些目标来演示（主机 / 端口 / HTTP 地址）：');
  console.log('  正常        127.0.0.1 / 8081 / http://localhost:8081');
  console.log('  传输层故障  127.0.0.1 / 8082 / http://localhost:8082');
  console.log('  应用层故障  127.0.0.1 / 8083 / http://localhost:8083');
  console.log('  网络层故障  192.0.2.1 / 80   / （不填）');
  console.log('');
  console.log('按 Ctrl + C 停止测试服务。');
}, 100);
