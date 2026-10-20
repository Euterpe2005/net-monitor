
const express = require('express');
const { requireAuth } = require('./auth');

const router = express.Router();

// 仅允许本机开发环境使用故障模拟功能
let icmpSimulationEnabled = false;

function ensureLocal(req, res, next) {
  const ip = req.socket.remoteAddress;

  if (
    !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(ip)
  ) {
    return res.status(403).json({
      error: '故障模拟仅允许本机访问'
    });
  }

  next();
}

function ensureDevelopment(req, res, next) {
  if (process.env.NODE_ENV !== 'development') {
    return res.status(403).json({
      error: '故障模拟仅允许在开发环境使用'
    });
  }

  next();
}

router.use(requireAuth);
router.use(ensureDevelopment);
router.use(ensureLocal);

// 获取当前模拟状态
router.get('/icmp', (req, res) => {
  res.json({
    enabled: icmpSimulationEnabled
  });
});

// 更新模拟状态
router.put('/icmp', (req, res) => {
  if (typeof req.body?.enabled !== 'boolean') {
    return res.status(400).json({
      error: 'enabled 必须是 true 或 false'
    });
  }

  icmpSimulationEnabled = req.body.enabled;

  console.log(
    'ICMP 故障模拟：' +
    (icmpSimulationEnabled ? '开启' : '关闭')
  );

  res.json({
    enabled: icmpSimulationEnabled
  });
});

function isIcmpSimulationEnabled() {
  return icmpSimulationEnabled;
}

module.exports = {
  router,
  isIcmpSimulationEnabled
};