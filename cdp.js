#!/usr/bin/env node
// cdp.js — Chromium 浏览器调试协议（CDP）命令行工具，零依赖
//
// 用法: node cdp.js <命令> [参数...] [--port 9222]
//   tabs                         列出所有页面标签
//   eval  <页面> "<js>"          在页面里执行 JS，打印返回值
//   goto  <页面> <url>           让页面跳转到指定网址
//   new   <url>                  新开一个标签
//   close <页面>                 关闭指定标签
//   shot  <页面> <文件.png>      截图存盘
//   wait  <页面> "<js>"          轮询等待 JS 为真 [--timeout 秒，默认 30]
//   watch <页面> "<js>"          定时取值，一变就记日志/触发命令 [--interval 秒 默认 60，可填小数，最快 0.3] [--jitter 百分比 默认 15] [--cooldown 秒 动作后冷却] [--out 日志.txt] [--csv 历史.csv] [--on-change "<命令>"] [--then "<js 变化后在页面里执行>"] [--rounds N] [--notify 0/1 默认1] [--sound wav路径] [--volume 0-100] [--silent 1=只发桌面通知不响] [--window "HH:MM-HH:MM"] [--dead-after N 默认5]
//
// <页面> 的写法：标签 id 前几位，或网址里的任意片段，如 "baidu" / "mooc"
// 前提：浏览器需以调试端口启动，见 README。
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');

function arg(flag, def) {
  const i = process.argv.indexOf(flag);
  return i > -1 ? process.argv[i + 1] : def;
}
const PORT = arg('--port', '9222');
const BASE = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const p2 = (n) => String(n).padStart(2, '0');
const localDay = (d = new Date()) => `${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}`;
const localClock = (d = new Date()) => `${p2(d.getHours())}${p2(d.getMinutes())}${p2(d.getSeconds())}`;

// 桌面通知：发通知＋响一声。调用同目录的 notify.ps1；缺文件时返回 missing，调用方自己决定怎么记。
// 可选：--sound wav路径（换提示音）、--volume 0-100（WAV 专用独立音量，不动系统音量）。经 global._soundOpt 带入。
const NOTIFY_PS1 = path.join(__dirname, 'notify.ps1');
global._soundOpt = null; // { file, volume, silent } 由 watch/watchimg 解析参数后填
function fireNotify(title, text) {
  if (!fs.existsSync(NOTIFY_PS1)) return 'missing';
  try {
    const extra = ['-Title', title, '-Text', text];
    const o = global._soundOpt || {};
    if (o.silent) extra.push('-Silent');
    if (o.file) extra.push('-Sound', o.file);
    if (typeof o.volume === 'number' && o.volume >= 0) extra.push('-Volume', String(o.volume));
    spawn('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', NOTIFY_PS1].concat(extra),
      { windowsHide: true, detached: true, stdio: 'ignore' }).unref();
    return 'ok';
  } catch (e) { return 'fail:' + e.message; }
}

async function pages(soft = false) {
  let list;
  try {
    list = await (await fetch(`${BASE}/json`, { signal: AbortSignal.timeout(4000) })).json();
  } catch (e) {
    if (soft) throw new Error('连不上调试端口 ' + PORT);
    console.error(`连不上调试端口 ${PORT}。\n请先这样启动浏览器（关掉已有的同名浏览器）：\n  msedge.exe --remote-debugging-port=${PORT} --user-data-dir="C:\\\\cdp-profile"\n注意：不指定 --user-data-dir 时，新版 Chromium 会忽略调试端口。`);
    process.exit(2);
  }
  return list.filter((x) => x.type === 'page');
}

async function findPageSoft(key) {
  const list = await pages(true);
  const t = list.find((x) => x.id.startsWith(key) || x.url.includes(key) || (x.title || '').includes(key));
  return { tab: t || null, list };
}

async function findPage(key) {
  const { tab: t, list } = await findPageSoft(key);
  if (!t) {
    console.error(`找不到页面「${key}」，当前标签：\n` + list.map((x) => `  ${x.id.slice(0, 8)}  ${x.title}`).join('\n'));
    process.exit(3);
  }
  return t;
}

async function connect(wsUrl) {
  const ws = new WebSocket(wsUrl);
  const pending = new Map();
  let id = 0, closed = false;
  const failAll = (err) => { for (const [, p] of pending) { clearTimeout(p.timer); p.rej(err); } pending.clear(); };
  await new Promise((res, rej) => {
    const to = setTimeout(() => { try { ws.close(); } catch (e) {} rej(new Error('WebSocket 连接超时')); }, 5000);
    ws.onopen = () => { clearTimeout(to); res(); };
    ws.onerror = () => { clearTimeout(to); rej(new Error('WebSocket 连接失败')); };
    ws.onclose = () => { clearTimeout(to); rej(new Error('WebSocket 连接已关闭')); };
  });
  ws.onmessage = (ev) => {
    let m;
    try { m = JSON.parse(ev.data); } catch (e) { return; }
    const pr = pending.get(m.id);
    if (!pr) return;
    pending.delete(m.id); clearTimeout(pr.timer);
    if (m.error) return pr.rej(new Error(m.error.message || 'CDP 错误'));
    pr.res(m);
  };
  ws.onerror = () => { closed = true; failAll(new Error('CDP 连接异常')); };
  ws.onclose = () => { closed = true; failAll(new Error('CDP 连接已关闭')); };
  const send = (method, params = {}, ms = 15000) =>
    new Promise((res, rej) => {
      if (closed || ws.readyState !== 1) return rej(new Error('CDP 连接已关闭'));
      const i = ++id;
      const timer = setTimeout(() => { pending.delete(i); rej(new Error('超时 ' + method)); }, ms);
      pending.set(i, { res, rej, timer });
      try { ws.send(JSON.stringify({ id: i, method, params })); }
      catch (e) { clearTimeout(timer); pending.delete(i); rej(e); }
    });
  const close = () => { closed = true; failAll(new Error('CDP 连接已关闭')); try { ws.close(); } catch (e) {} };
  return { ws, send, close };
}

async function evaluate(send, expr) {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  const v = r.result && r.result.result ? r.result.result.value : r.result;
  return v;
}

(async () => {
  const cmd = process.argv[2];
  const k1 = process.argv[3], k2 = process.argv[4];

  if (cmd === 'tabs') {
    const list = await pages();
    if (!list.length) console.log('（没有页面标签）');
    list.forEach((x) => console.log(`${x.id.slice(0, 8)}  ${x.title.slice(0, 40)}  ${x.url.slice(0, 90)}`));
    return;
  }

  if (cmd === 'new') {
    const ver = await (await fetch(`${BASE}/json/version`, { signal: AbortSignal.timeout(4000) })).json();
    const { ws, send } = await connect(ver.webSocketDebuggerUrl);
    const r = await send('Target.createTarget', { url: k1 });
    console.log(JSON.stringify({ targetId: r.result && r.result.targetId }));
    ws.close(); return;
  }

  if (cmd === 'close') {
    const t = await findPage(k1);
    await fetch(`${BASE}/json/close/${t.id}`, { signal: AbortSignal.timeout(4000) });
    console.log('已关闭 ' + t.id.slice(0, 8)); return;
  }

  const t = await findPage(k1);
  let conn = await connect(t.webSocketDebuggerUrl);
  let send = conn.send;

  if (cmd === 'eval') {
    let expr = k2;
    if (arg('--from-file', '') === '1') expr = fs.readFileSync(k2, 'utf8');
    console.log(JSON.stringify(await evaluate(send, expr), null, 1));
  } else if (cmd === 'goto') {
    await send('Page.navigate', { url: k2 });
    console.log('已导航 ' + k2.slice(0, 80));
  } else if (cmd === 'shot') {
    const r = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(k2, Buffer.from(r.result.data, 'base64'));
    console.log('已保存 ' + k2);
  } else if (cmd === 'wait') {
    const timeout = parseInt(arg('--timeout', '30'), 10) * 1000;
    const t0 = Date.now();
    let ok = false, last;
    while (Date.now() - t0 < timeout) {
      try { last = await evaluate(send, k2); } catch (e) { last = 'err:' + e.message; }
      if (last) { ok = true; break; }
      await sleep(1000);
    }
    console.log(JSON.stringify({ ok, waitedMs: Date.now() - t0, value: last }));
    if (!ok) process.exitCode = 4;
  } else if (cmd === 'watch') {
    const ivSec = Math.min(3600, Math.max(0.3, parseFloat(arg('--interval', '60')) || 60));
    const interval = Math.round(ivSec * 1000);
    const jitter = Math.min(50, Math.max(0, parseFloat(arg('--jitter', '15')) || 0));
    const cooldown = Math.max(0, parseFloat(arg('--cooldown', '0')) || 0) * 1000;
    const outFile = arg('--out', '监控日志.txt');
    const onChange = arg('--on-change', '');
    const thenJs = arg('--then', '');
    const rounds = parseInt(arg('--rounds', '0'), 10);
    const notifyOn = arg('--notify', '1') !== '0';
    const soundFile = arg('--sound', '');
    const soundVol = parseInt(arg('--volume', '-1'), 10);
    global._soundOpt = { file: soundFile, volume: soundVol, silent: arg('--silent', '') === '1' };
    const winSpec = arg('--window', '');
    const deadAfter = Math.max(2, parseInt(arg('--dead-after', '5'), 10) || 5);
    const csvFile = arg('--csv', '');
    const line = (s) => {
      const l = `[${new Date().toLocaleString('zh-CN', { hour12: false })}] ${s}`;
      console.log(l);
      try { fs.appendFileSync(outFile, l + '\n', 'utf8'); } catch (e) {}
    };
    // 抖动：不是机械的等间隔，避免被站点当成固定周期的脚本
    const nap = (ms) => sleep(Math.max(300, Math.round(ms * (1 + (Math.random() * 2 - 1) * jitter / 100))));

// 桌面通知：桌面通知＋提示音（notify.ps1 与本文件同目录；没有它也不影响监控）
    const notify = (title, text) => {
      if (!notifyOn) return;
      const r = fireNotify(title, text);
  line(r === 'ok' ? `已通知：${title}` : (r === 'missing' ? '（缺少 notify.ps1，本次未发桌面通知）' : '通知失败：' + r));
    };

    // 时段：'06:55-07:10'，支持跨零点（如 '23:50-00:10'）；空＝全天
    const inWindow = (spec) => {
      const m = String(spec || '').match(/^(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})$/);
      if (!m) return true;
      const s = +m[1] * 60 + +m[2], e = +m[3] * 60 + +m[4];
      const now = new Date();
      const c = now.getHours() * 60 + now.getMinutes();
      return s <= e ? (c >= s && c <= e) : (c >= s || c <= e);
    };

    const csvLine = (v) => {
      if (!csvFile) return;
      try {
        if (!fs.existsSync(csvFile)) fs.writeFileSync(csvFile, '时间,值\n', 'utf8');
        const t = new Date().toLocaleString('zh-CN', { hour12: false });
        const raw = typeof v === 'string' ? v : JSON.stringify(v);
        const cell = '"' + String(raw).replace(/"/g, '""') + '"';
        fs.appendFileSync(csvFile, `"${t}",${cell}\n`, 'utf8');
      } catch (e) { line('写 CSV 失败：' + e.message); }
    };

    line(`【免责】本工具只能「看与记」：不得用于抢票/秒杀/绕风控。改源码扩展功能后的一切后果由改的人自负（见 接入模型.md §六）。`);
    line(`开始监控 ${k2.slice(0, 50)}，间隔 ${ivSec}s${jitter ? `（±${jitter}% 抖动）` : ''}${cooldown ? `，动作后冷却 ${cooldown / 1000}s` : ''}${winSpec ? `，仅时段 ${winSpec}` : ''}${csvFile ? `，历史 ${csvFile}` : ''}，日志 ${outFile}`);
    let prev, n = 0, nullRounds = 0, outLogged = false, deadAlerted = false;
    while (rounds === 0 || n < rounds) {
      if (!inWindow(winSpec)) {
        if (!outLogged) { line(`时段外（${winSpec}），休眠中`); outLogged = true; }
        await sleep(30000); continue;
      }
      if (outLogged) { line(`进入监控时段（${winSpec}）`); outLogged = false; }
      n++;
      let v;
      try {
        v = await evaluate(send, k2);
      } catch (e) {
        line('取值失败：' + e.message + '，尝试重连');
        try {
          conn.close();
          const pg = (await findPageSoft(k1)).tab;
          if (!pg) throw new Error('找不到页面「' + k1 + '」');
          conn = await connect(pg.webSocketDebuggerUrl); send = conn.send;
        } catch (e2) { line('重连失败：' + e2.message); }
        await nap(interval); continue;
      }
      if (v === null || v === undefined) {
        nullRounds++;
        if (nullRounds >= deadAfter && !deadAlerted) {
          line(`⚠ 连续 ${nullRounds} 轮取不到值——页面可能改版、位置失效或未登录`);
          notify('监控可能失效', `连续 ${nullRounds} 轮取不到值，请打开面板重选一次位置`);
          deadAlerted = true;
        }
      } else { nullRounds = 0; deadAlerted = false; }
      const s = JSON.stringify(v);
      csvLine(v);
      let acted = false;
      if (prev === undefined) line('初始值：' + s);
      else if (s !== prev) {
        line('变化：' + prev + ' → ' + s);
        notify('值变了', `${prev} → ${s}`);
        if (thenJs) {
          try {
            // 与任务链同一道闸：--then 里的 JS 若瞄准提交类元素，直接拒执行（面板「自动点一下」走的也是这里）
            if (/type\s*=\s*['"]?submit|提交订单|立即购买|确认支付|去结算|立即下单|确认付款|提交并支付|下单/i.test(thenJs)) {
              line('已拦下动作：--then 里包含提交/下单类操作（触发花钱或不可逆），本工具不做');
            } else {
              const tr = await evaluate(send, thenJs);
              line('已执行动作：' + JSON.stringify(tr));
              acted = true;
            }
          } catch (e) { line('动作执行失败：' + e.message); }
        }
        if (onChange) {
          try { spawn(onChange, { shell: true, detached: true, stdio: 'ignore' }).unref(); line('已触发 --on-change'); }
          catch (e) { line('触发失败：' + e.message); }
        }
      }
      prev = s;
      if (rounds === 0 || n < rounds) await nap(acted && cooldown ? cooldown : interval);
    }
  } else if (cmd === 'watchimg') {
    if (!k2) { console.error('用法: node cdp.js watchimg <页面> "<选择器>" [--interval 秒 默认10] [--shots 目录] [--out 日志] [--rounds N] [--dead-after N] [--notify 0/1]'); process.exitCode = 1; return; }
    const selector = k2;
    const ivSec = Math.min(3600, Math.max(1, parseFloat(arg('--interval', '10')) || 10));
    const interval = Math.round(ivSec * 1000);
    const outFile = arg('--out', '图片监控日志.txt');
    const shotDir = arg('--shots', '快照');
    const notifyOn = arg('--notify', '1') !== '0';
    const soundFile = arg('--sound', '');
    const soundVol = parseInt(arg('--volume', '-1'), 10);
    global._soundOpt = { file: soundFile, volume: soundVol, silent: arg('--silent', '') === '1' };
    const rounds = parseInt(arg('--rounds', '0'), 10);
    const deadAfter = Math.max(2, parseInt(arg('--dead-after', '5'), 10) || 5);
    const line = (s) => {
      const l = `[${new Date().toLocaleString('zh-CN', { hour12: false })}] ${s}`;
      console.log(l);
      try { fs.appendFileSync(outFile, l + '\n', 'utf8'); } catch (e) {}
    };
const excl = (t) => { const r = fireNotify(t, '你监控的那块区域有新情况，打开快照目录看一眼'); return r === 'ok' ? `已通知：${t}` : (r === 'missing' ? '（缺少 notify.ps1，未发桌面通知）' : '通知失败：' + r); };
    line(`开始图片监控 ${selector.slice(0, 40)}，间隔 ${ivSec}s，快照目录 ${shotDir}`);
    let prevHash = null, n = 0, missRounds = 0, missAlerted = false;
    while (rounds === 0 || n < rounds) {
      n++;
      let box = null;
      try {
        const r = await send('Runtime.evaluate', {
          expression: `(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)return null;const b=e.getBoundingClientRect();if(b.width<2||b.height<2)return null;return {x:b.left+window.scrollX,y:b.top+window.scrollY,w:b.width,h:b.height};})()`,
          returnByValue: true,
        });
        box = r.result && r.result.result ? r.result.result.value : null;
      } catch (e) { line('取位置失败：' + e.message); await sleep(interval); continue; }
      if (!box) {
        missRounds++;
        if (missRounds >= deadAfter && !missAlerted) {
          line(`⚠ 连续 ${missRounds} 轮找不到这块区域——选择器失效或页面已改版`);
          if (notifyOn) line(excl('图片监控可能失效'));
          missAlerted = true;
        }
        await sleep(interval); continue;
      }
      missRounds = 0; missAlerted = false;
      let shot;
      try {
        shot = await send('Page.captureScreenshot', {
          format: 'png',
          clip: { x: box.x, y: box.y, width: Math.min(box.w, 4000), height: Math.min(box.h, 4000), scale: 1 },
          captureBeyondViewport: true,
        });
      } catch (e) { line('截图失败：' + e.message); await sleep(interval); continue; }
      const buf = Buffer.from(shot.result.data, 'base64');
      const h = crypto.createHash('md5').update(buf).digest('hex').slice(0, 10);
      try { fs.mkdirSync(shotDir, { recursive: true }); } catch (e) {}
      if (prevHash === null) {
        const f = path.join(shotDir, '初始.png');
        fs.writeFileSync(f, buf);
        line(`初始截图 ${h} → ${f}`);
      } else if (h !== prevHash) {
        const stamp = localClock();
        const f = path.join(shotDir, `变化-${stamp}.png`);
        fs.writeFileSync(f, buf);
        line(`画面变化：${prevHash} → ${h}，已存 ${f}`);
        if (notifyOn) line(excl('画面变了'));
      }
      prevHash = h;
      if (rounds === 0 || n < rounds) await sleep(interval);
    }
  } else {
    console.log('命令: tabs | eval | goto | new | close | shot | wait，见文件头注释');
    process.exitCode = 1;
  }
  conn.close();
})().catch((e) => { console.error('错误：' + e.message); process.exit(1); });
