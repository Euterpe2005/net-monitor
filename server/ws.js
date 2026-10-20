
const { WebSocketServer, WebSocket } = require('ws');
const jwt = require('jsonwebtoken');

let wss = null;

function setupWebSocket(server) {
  wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (request, socket, head) => {
    try {
      const url = new URL(
        request.url,
        'http://localhost'
      );

      if (url.pathname !== '/ws') {
        socket.destroy();
        return;
      }

      // 限制为同源浏览器连接
      const origin = request.headers.origin;
      if (origin) {
        const parsedOrigin = new URL(origin);
        const expectedHost = request.headers.host;

        if (
          !['http:', 'https:'].includes(parsedOrigin.protocol) ||
          parsedOrigin.host !== expectedHost
        ) {
          socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
          socket.destroy();
          return;
        }
      }

      const token = url.searchParams.get('token');

      if (!token) {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        socket.destroy();
        return;
      }

      // 使用与登录 API 相同的密钥验证
      const user = jwt.verify(
        token,
        process.env.JWT_SECRET,
        { algorithms: ['HS256'] }
      );

      if (!user || typeof user !== 'object') {
        throw new Error('Invalid token');
      }

      wss.handleUpgrade(request, socket, head, ws => {
        ws.user = user;
        wss.emit('connection', ws, request);
      });

    } catch (err) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
    }
  });

  wss.on('connection', ws => {
    console.log('WebSocket 客户端已连接');

    ws.on('error', err => {
      console.error('WebSocket 错误:', err.message);
    });

    ws.on('close', () => {
      console.log('WebSocket 客户端已断开');
    });
  });

  console.log('WebSocket 服务已初始化');
}

// 向所有已认证的在线客户端广播
function broadcast(message) {
  if (!wss) return;

  const data = JSON.stringify(message);

  for (const client of wss.clients) {
    if (client.readyState === WebSocket.OPEN) {
      client.send(data);
    }
  }
}

function broadcastCheck(check) {
  broadcast({
    type: 'check',
    targetId: check.targetId,
    check
  });
}

function broadcastTargetsChanged() {
  broadcast({
    type: 'targets-changed'
  });
}

module.exports = {
  setupWebSocket,
  broadcastCheck,
  broadcastTargetsChanged
};