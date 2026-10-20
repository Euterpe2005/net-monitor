
const express = require('express');
const db = require('./db');
const { requireAuth } = require('./auth');
const { runCheck } = require('./checker');
const {
  broadcastCheck,
  broadcastTargetsChanged
} = require('./ws');

const router = express.Router();

// 添加或修改目标后，在后台立即检测一次，结果通过 WebSocket 推送给页面，
// 这样不用等下一轮 30 秒的定时检测（见 README"前后端约定"第 5 条）。
function checkInBackground(target) {
  runCheck(target)
    .then(broadcastCheck)
    .catch(err => console.error(`[检测失败] ${target.name}: ${err.message}`));
}

// 所有目标管理接口都需要登录
router.use(requireAuth);

// 将 SQLite 字段转换为前端需要的格式
function formatTarget(row) {
  const latestRow = db.prepare(`
    SELECT * FROM checks
    WHERE target_id = ?
    ORDER BY time DESC, id DESC
    LIMIT 1
  `).get(row.id);

  const latest = latestRow ? {
    id: latestRow.id,
    targetId: latestRow.target_id,
    time: latestRow.time,
    icmp: JSON.parse(latestRow.icmp),
    tcp: JSON.parse(latestRow.tcp),
    http: JSON.parse(latestRow.http),
    diagnosis: latestRow.diagnosis
  } : null;

  return {
    id: row.id,
    name: row.name,
    host: row.host,
    port: row.port,
    url: row.url,
    createdAt: row.created_at.endsWith('Z')
      ? row.created_at
      : row.created_at.replace(' ', 'T') + 'Z',
    latest
  };
}

// 验证添加、修改目标时提交的数据
function validateTarget(body) {
  if (!body || typeof body !== 'object' ||
      Array.isArray(body)) {
    return '请求内容必须是对象';
  }

  if (typeof body.name !== 'string' ||
      body.name.trim().length < 1 ||
      body.name.length > 50) {
    return '名称需要 1–50 个字符';
  }

  if (typeof body.host !== 'string' ||
      body.host.trim().length < 1 ||
      body.host.length > 255) {
    return '主机地址需要 1–255 个字符';
  }

  // 主机名只允许字母、数字、点、短横线和冒号（IPv6），并且不能以 - 开头。
  // 主机名会作为参数传给 ping 命令，以 - 开头会被当成 ping 的选项。
  if (!/^[A-Za-z0-9.:\[\]][A-Za-z0-9.:\-\[\]]*$/.test(body.host.trim())) {
    return '主机地址只能包含字母、数字、点、短横线和冒号';
  }

  if (!Number.isInteger(body.port) ||
      body.port < 1 || body.port > 65535) {
    return '端口必须是 1–65535 之间的整数';
  }

  if (body.url != null) {
    if (typeof body.url !== 'string') {
      return 'URL 格式不正确';
    }

    if (body.url.trim()) {
      try {
        const parsed = new URL(body.url);
        if (!['http:', 'https:'].includes(parsed.protocol)) {
          return 'URL 必须使用 HTTP 或 HTTPS';
        }
      } catch {
        return 'URL 格式不正确';
      }
    }
  }

  return null;
}

// 获取目标 ID，确保它是正整数
function getId(req) {
  const id = Number(req.params.id);
  return Number.isSafeInteger(id) && id > 0
    ? id : null;
}

// GET /api/targets
router.get('/', (req, res) => {
  const rows = db.prepare(
    'SELECT * FROM targets ORDER BY id'
  ).all();

  res.json(rows.map(formatTarget));
});

// POST /api/targets
router.post('/', (req, res) => {
  const error = validateTarget(req.body);
  if (error) {
    return res.status(400).json({ error });
  }

  const { name, host, port, url } = req.body;

  const result = db.prepare(`
    INSERT INTO targets (name, host, port, url)
    VALUES (?, ?, ?, ?)
  `).run(
    name.trim(),
    host.trim(),
    port,
    url?.trim() || null
  );

  const row = db.prepare(
    'SELECT * FROM targets WHERE id = ?'
  ).get(Number(result.lastInsertRowid));

  broadcastTargetsChanged();
  res.status(201).json(formatTarget(row));
  checkInBackground(row);
});

// GET /api/targets/:id
router.get('/:id', (req, res) => {
  const id = getId(req);

  const row = id && db.prepare(
    'SELECT * FROM targets WHERE id = ?'
  ).get(id);

  if (!row) {
    return res.status(404).json({
      error: '找不到该监控目标'
    });
  }

  res.json(formatTarget(row));
});

// PUT /api/targets/:id
router.put('/:id', (req, res) => {
  const id = getId(req);

  const existing = id && db.prepare(
    'SELECT * FROM targets WHERE id = ?'
  ).get(id);

  if (!existing) {
    return res.status(404).json({
      error: '找不到该监控目标'
    });
  }

  const error = validateTarget(req.body);
  if (error) {
    return res.status(400).json({ error });
  }

  const { name, host, port, url } = req.body;

  db.prepare(`
    UPDATE targets
    SET name = ?, host = ?, port = ?, url = ?
    WHERE id = ?
  `).run(
    name.trim(),
    host.trim(),
    port,
    url?.trim() || null,
    id
  );

  const updated = db.prepare(
    'SELECT * FROM targets WHERE id = ?'
  ).get(id);

  broadcastTargetsChanged();
  res.json(formatTarget(updated));
  checkInBackground(updated);
});


// DELETE /api/targets/:id
router.delete('/:id', (req, res) => {
  const id = getId(req);

  const result = id && db.prepare(
    'DELETE FROM targets WHERE id = ?'
  ).run(id);

  if (!result || result.changes === 0) {
    return res.status(404).json({
      error: '找不到该监控目标'
    });
  }

  broadcastTargetsChanged();
  res.status(204).end();
});

// GET /api/targets/:id/checks
router.get('/:id/checks', (req, res) => {
  const id = getId(req);

  const target = id && db.prepare(
    'SELECT id FROM targets WHERE id = ?'
  ).get(id);

  if (!target) {
    return res.status(404).json({
      error: '找不到该监控目标'
    });
  }

  const requestedLimit = req.query.limit === undefined
    ? 50
    : Number(req.query.limit);

  if (!Number.isSafeInteger(requestedLimit) ||
      requestedLimit < 1 ||
      requestedLimit > 500) {
    return res.status(400).json({
      error: 'limit 必须是 1–500 之间的整数'
    });
  }

  const rows = db.prepare(`
    SELECT * FROM checks
    WHERE target_id = ?
    ORDER BY time DESC, id DESC
    LIMIT ?
  `).all(id, requestedLimit);

  const history = rows.map(row => ({
    id: row.id,
    targetId: row.target_id,
    time: row.time,
    icmp: JSON.parse(row.icmp),
    tcp: JSON.parse(row.tcp),
    http: JSON.parse(row.http),
    diagnosis: row.diagnosis
  }));

  res.json(history);
});

// POST /api/targets/:id/check
router.post('/:id/check', async (req, res, next) => {
  try {
    const id = getId(req);

    const target = id && db.prepare(
      'SELECT * FROM targets WHERE id = ?'
    ).get(id);

    if (!target) {
      return res.status(404).json({
        error: '找不到该监控目标'
      });
    }

    const result = await runCheck(target);

    // 通知所有在线前端
    broadcastCheck(result);

    return res.status(200).json(result);
    
  } catch (err) {
    next(err);
  }
});

module.exports = router;