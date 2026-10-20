
require('dotenv').config();

const express = require('express');
const path = require('node:path');
const db = require('./db');
const { router: authRouter } = require('./auth');
const targetsRouter = require('./targets');
const { router: testSettingsRouter } = require('./test-settings');
const http = require('node:http');
const { setupWebSocket } = require('./ws');
const { startScheduler } = require('./scheduler');

const app = express();
const PORT = 3000;

// 检查 JWT 密钥是否配置
if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
  console.error('错误：请在 .env 中配置足够长的 JWT_SECRET');
  process.exit(1);
}

// 解析前端提交的 JSON
app.use(express.json());

// 注册与登录 API
app.use('/api', authRouter);
app.use('/api/targets', targetsRouter);

// ICMP 故障模拟设置接口（仅供本地开发测试）
app.use('/api/test-settings', testSettingsRouter);

// 提供 Eric 的前端页面
app.use(express.static(path.join(__dirname, '../public')));

// 临时测试接口
app.get('/api/test', (req, res) => {
  res.json({
    message: '后端服务器运行成功',
    developer: 'hzj'
  });
});

// 统一处理错误
app.use((err, req, res, next) => {
  console.error(err);

  if (err instanceof SyntaxError && err.status === 400) {
    return res.status(400).json({
      error: 'JSON 格式错误'
    });
  }

  res.status(500).json({
    error: '服务器内部错误'
  });
});


// 创建 HTTP Server，让 Express 和 WebSocket 共用端口
const server = http.createServer(app);

// 初始化 WebSocket
setupWebSocket(server);

// 启动 HTTP 服务
server.listen(PORT, () => {
  console.log(`服务器启动成功：http://localhost:${PORT}`);

  // 启动定时检测
  startScheduler();
});