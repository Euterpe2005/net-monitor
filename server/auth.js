
const express = require('express');
const jwt = require('jsonwebtoken');
const crypto = require('node:crypto');
const db = require('./db');

const router = express.Router();

// 检查用户名和密码格式
function validateCredentials(body) {
  if (
    !body ||
    typeof body.username !== 'string' ||
    typeof body.password !== 'string'
  ) {
    return '需要 username 和 password';
  }

  if (body.username.length < 3 || body.username.length > 32) {
    return '用户名需要 3–32 个字符';
  }

  if (body.password.length < 6 || body.password.length > 64) {
    return '密码需要 6–64 个字符';
  }

  return null;
}

// 使用 scrypt 对密码进行哈希处理
function hashPassword(password, salt) {
  return crypto.scryptSync(password, salt, 64).toString('hex');
}

// POST /api/register
router.post('/register', (req, res) => {
  const error = validateCredentials(req.body);

  if (error) {
    return res.status(400).json({ error });
  }

  const { username, password } = req.body;

  const existingUser = db.prepare(
    'SELECT id FROM users WHERE username = ?'
  ).get(username);

  if (existingUser) {
    return res.status(409).json({
      error: '用户名已被占用'
    });
  }

  const salt = crypto.randomBytes(16).toString('hex');
  const passwordHash = hashPassword(password, salt);

  const result = db.prepare(`
    INSERT INTO users (username, password_hash)
    VALUES (?, ?)
  `).run(username, `${salt}:${passwordHash}`);

  return res.status(201).json({
    id: Number(result.lastInsertRowid),
    username
  });
});

// POST /api/login
router.post('/login', (req, res) => {
  const error = validateCredentials(req.body);

  if (error) {
    return res.status(400).json({ error });
  }

  const { username, password } = req.body;

  const user = db.prepare(
    'SELECT * FROM users WHERE username = ?'
  ).get(username);

  if (!user) {
    return res.status(401).json({
      error: '用户名或密码错误'
    });
  }

  const [salt, storedHash] = user.password_hash.split(':');
  const inputHash = hashPassword(password, salt);

  const valid = crypto.timingSafeEqual(
    Buffer.from(storedHash, 'hex'),
    Buffer.from(inputHash, 'hex')
  );

  if (!valid) {
    return res.status(401).json({
      error: '用户名或密码错误'
    });
  }

  const token = jwt.sign(
    {
      id: user.id,
      username: user.username
    },
    process.env.JWT_SECRET,
    { expiresIn: '24h' }
  );

  return res.status(200).json({
    token,
    user: {
      id: user.id,
      username: user.username
    }
  });
});

// 验证 JWT：后续监控目标接口使用
function requireAuth(req, res, next) {
  const authorization = req.headers.authorization || '';
  const match = /^Bearer (.+)$/i.exec(authorization);

  if (!match) {
    return res.status(401).json({
      error: '未登录或令牌无效'
    });
  }

  try {
    req.user = jwt.verify(match[1], process.env.JWT_SECRET);
    next();
  } catch (error) {
    return res.status(401).json({
      error: '未登录或令牌无效'
    });
  }
}

module.exports = {
  router,
  requireAuth
};