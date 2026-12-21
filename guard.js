#!/usr/bin/env node
// guard.js — 心跳守护：长跑任务定期写心跳文件，本工具发现心跳过期就执行重启命令
//
// 用法:
//   node guard.js --file <心跳文件> --stale <秒> --restart "<命令>" [--interval 60] [--log <日志>]
//   node guard.js --file <心跳文件> --stale <秒> --once      （只查一次，过期退出码 10、正常 0，适合计划任务）
//
// 说明:
//   - <命令> 可以是任意能拉起你任务的命令，例如 "node worker.js"
//   - worker 侧只需要定期写文件，例如每次循环: fs.writeFileSync('心跳.txt', new Date().toISOString())
//   - 守护自己也会写日志（默认与心跳同目录 guard.log）
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

function arg(flag, def) {
  const i = process.argv.indexOf(flag);
  return i > -1 ? process.argv[i + 1] : def;
}

const FILE = arg('--file');
const STALE = parseInt(arg('--stale', '600'), 10);
const RESTART = arg('--restart', '');
const INTERVAL = parseInt(arg('--interval', '60'), 10) * 1000;
const LOG = arg('--log', FILE ? path.join(path.dirname(FILE), 'guard.log') : 'guard.log');
const ONCE = process.argv.includes('--once');

if (!FILE) {
  console.log('用法: node guard.js --file <心跳文件> --stale <秒> [--restart "<命令>"] [--interval 60] [--log <日志>] [--once]');
  process.exit(1);
}

const log = (s) => {
  const line = `[${new Date().toLocaleString('zh-CN', { hour12: false })}] ${s}`;
  console.log(line);
  try { fs.appendFileSync(LOG, line + '\n', 'utf8'); } catch (e) {}
};

function check() {
  let st;
  try { st = fs.statSync(FILE); }
  catch (e) { return { alive: false, reason: '心跳文件不存在', age: Infinity }; }
  const age = (Date.now() - st.mtimeMs) / 1000;
  return { alive: age <= STALE, reason: age <= STALE ? `心跳正常（${Math.round(age)} 秒前更新）` : `心跳过期（${Math.round(age)} 秒未更新，阈值 ${STALE} 秒）`, age };
}

function restart() {
  if (!RESTART) { log('无 --restart 参数，只报告不重启'); return; }
  log('执行重启：' + RESTART);
  try {
    const p = spawn(RESTART, { shell: true, detached: true, stdio: 'ignore' });
    p.unref();
    log('已拉起（独立进程，不受本守护退出影响）');
  } catch (e) { log('重启失败：' + e.message); }
}

if (ONCE) {
  const r = check();
  log(r.reason);
  process.exit(r.alive ? 0 : 10);
}

log(`守护启动：${FILE}，阈值 ${STALE}s，检查间隔 ${INTERVAL / 1000}s`);
let lastRestart = 0;
setInterval(() => {
  const r = check();
  if (r.alive) return;
  log(r.reason);
  if (Date.now() - lastRestart < 60000) return; // 一分钟内不重复重启
  lastRestart = Date.now();
  restart();
}, INTERVAL).unref();
setInterval(() => {}, 1 << 30); // 保活
