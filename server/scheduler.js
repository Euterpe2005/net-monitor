
const db = require('./db');
const { runCheck } = require('./checker');
const { broadcastCheck } = require('./ws');

const INTERVAL = 30 * 1000;

let timer = null;
let stopped = false;
let running = false;

async function checkAllTargets() {
  if (running) return;

  running = true;

  try {
    const targets = db.prepare(
      'SELECT * FROM targets ORDER BY id'
    ).all();

    console.log(
      `开始自动检测，共 ${targets.length} 个目标`
    );

    // 所有目标同时检测：一个目标超时（最多几秒）不会拖慢其他目标
    await Promise.all(targets.map(async target => {
      try {
        // 避免删除目标后仍然执行检测
        const exists = db.prepare(
          'SELECT * FROM targets WHERE id = ?'
        ).get(target.id);

        if (!exists) return;

        const result = await runCheck(exists);

        broadcastCheck(result);

        console.log(
          `[检测] ${exists.name}: ${result.diagnosis}`
        );
      } catch (err) {
        console.error(
          `[检测失败] ${target.name}: ${err.message}`
        );
      }
    }));
  } finally {
    running = false;
  }
}

async function cycle() {
  if (stopped) return;

  try {
    await checkAllTargets();
  } catch (err) {
    console.error('自动检测任务错误:', err);
  }

  if (!stopped) {
    timer = setTimeout(cycle, INTERVAL);
  }
}

function startScheduler() {
  if (timer || running) return;

  stopped = false;
  console.log('自动检测已启动：间隔 30 秒');

  // 启动后立即进行第一轮检测
  cycle();
}

function stopScheduler() {
  stopped = true;
  if (timer) clearTimeout(timer);
  timer = null;
}

module.exports = {
  startScheduler,
  stopScheduler
};