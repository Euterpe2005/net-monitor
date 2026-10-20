const { DatabaseSync } = require('node:sqlite');
const path = require('node:path');

// 数据库文件保存在项目的 server 文件夹
const dbPath = path.join(__dirname, 'monitor.db');

// 打开数据库，不存在时自动创建
const db = new DatabaseSync(dbPath);

// 开启外键约束
db.exec('PRAGMA foreign_keys = ON');

// 创建用户表
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL
  );
`);

console.log('SQLite 数据库初始化成功');


db.exec(`
  CREATE TABLE IF NOT EXISTS targets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    host TEXT NOT NULL,
    port INTEGER NOT NULL,
    url TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
`);

console.log('监控目标数据表初始化成功');

db.exec(`
  CREATE TABLE IF NOT EXISTS checks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    target_id INTEGER NOT NULL,
    time TEXT NOT NULL,
    icmp TEXT NOT NULL,
    tcp TEXT NOT NULL,
    http TEXT NOT NULL,
    diagnosis TEXT NOT NULL,
    FOREIGN KEY (target_id)
      REFERENCES targets(id)
      ON DELETE CASCADE
  );
`);

console.log('检测历史数据表初始化成功');

module.exports = db;