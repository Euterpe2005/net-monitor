// ============================================================
// index.js：后端入口
// 启动顺序：读取 .env → 创建 Express 应用 → 注册接口 → 提供前端页面
//          → 创建 HTTP 服务（Express 和 WebSocket 共用 3000 端口）→ 开始定时检测
// ============================================================

require('dotenv').config();

const express = require('express');
const path = require('node:path');
const http = require('node:http');
require('./db');
const { router: authRouter } = require('./auth');
const targetsRouter = require('./targets');
const { setupWebSocket } = require('./ws');
const { startScheduler } = require('./scheduler');

const app = express();
const PORT = 3000; // 前端 api.js 里的 BACKEND_PORT 也是 3000，两边要一致

// 检查 JWT 密钥是否配置
if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
  console.error('错误：请在 .env 中配置至少 32 个字符的 JWT_SECRET（参考 .env.example）');
  process.exit(1);
}

// 解析前端提交的 JSON
app.use(express.json());

// ---------- 接口：全部在 /api 下（和 openapi.yaml 的 servers 一致） ----------
app.use('/api', authRouter);
app.use('/api/targets', targetsRouter);

// /api 下其他不存在的路径：返回 JSON 格式的 404，而不是 HTML 页面
app.use('/api', (req, res) => {
  res.status(404).json({ error: '接口不存在' });
});

// ---------- 接口文档：/docs 显示 Swagger UI，读取仓库里的 openapi.yaml ----------
const OPENAPI_FILE = path.join(__dirname, '../openapi.yaml');

app.get('/openapi.yaml', (req, res) => {
  res.type('text/yaml').sendFile(OPENAPI_FILE);
});

app.get('/docs', (req, res) => {
  res.type('html').send(`<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>net-monitor 接口文档</title>
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/swagger-ui-dist@5.17.14/swagger-ui.css">
</head>
<body style="margin:0">
<div id="swagger-ui"></div>
<script src="https://cdn.jsdelivr.net/npm/swagger-ui-dist@5.17.14/swagger-ui-bundle.js"></script>
<script>
  SwaggerUIBundle({ url: '/openapi.yaml', dom_id: '#swagger-ui', deepLinking: true });
</script>
</body>
</html>`);
});

// ---------- 前端页面：public 文件夹 ----------
app.use(express.static(path.join(__dirname, '../public')));

// ---------- 统一处理错误 ----------
app.use((err, req, res, next) => {
  if (err instanceof SyntaxError && err.status === 400) {
    return res.status(400).json({ error: 'JSON 格式错误' });
  }

  console.error(err);
  res.status(500).json({ error: '服务器内部错误' });
});

// 创建 HTTP 服务，让 Express 和 WebSocket 共用 3000 端口
const server = http.createServer(app);
setupWebSocket(server);

server.on('error', err => {
  if (err.code === 'EADDRINUSE') {
    console.error(`错误：${PORT} 端口已被占用。可能已经有一个后端在运行，请先在那个终端按 Ctrl + C 停止它。`);
    process.exit(1);
  }
  throw err;
});

server.listen(PORT, () => {
  console.log(`服务器启动成功：http://localhost:${PORT}`);
  console.log(`接口文档：http://localhost:${PORT}/docs`);
  startScheduler(); // 启动后立即检测一轮，之后每 30 秒一次
});
