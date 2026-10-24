/**
 * 只读审计：客户端会发、但服务端**没注册处理器**的充值相关协议。
 *
 * 判据（见 HANDOFF §五「自查方法类」#21）：
 *   客户端入口是 `e.prototype.sendNNNNN`（发）/ `e.prototype.onNNNNN`（收）。
 *   ★ 不要用 `scmdNNNNNHandler` 当判据 —— 那是模型层内部方法，会误报。
 *
 *   node tools/audit_recharge_proto.js
 */
'use strict';
const fs = require('fs');
const path = require('path');

const WS = path.resolve(__dirname, '..');
const CLIENT = path.join(WS, 'apk_src/assets/game/js/main.min_e2686cb9.js');
const SRC = path.join(WS, 'server/src');

const client = fs.readFileSync(CLIENT, 'utf8');
/** 自检：确认读到的确实是客户端 bundle */
const probe = client.split('scmd30101Handler').length - 1;
if (client.length < 5e6 || probe < 5) {
  console.error(`FATAL 读到的文件不对: len=${client.length} probe=${probe}`);
  process.exit(1);
}
console.log(`[自检] client len=${client.length} scmd30101Handler×${probe}\n`);

/** 服务端已注册的「收」协议 */
function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out); else if (e.name.endsWith('.ts')) out.push(p);
  }
  return out;
}
const srvIn = new Map();
for (const f of walk(SRC)) {
  const t = fs.readFileSync(f, 'utf8'), rel = f.slice(SRC.length + 1);
  let m;
  const re = /\breg\.on\(\s*(?:NProto\.)?S(\d{5})/g;
  while ((m = re.exec(t))) {
    const c = Number(m[1]);
    if (!srvIn.has(c)) srvIn.set(c, []);
    srvIn.get(c).push(rel);
  }
}
console.log(`服务端 reg.on 调用: ${[...srvIn.values()].reduce((s, a) => s + a.length, 0)} 处，去重 ${srvIn.size} 个协议`);
/** ★ 重复注册 = 后注册的会覆盖前面的，是个真隐患，必须报出来 */
const dup = [...srvIn.entries()].filter(([, v]) => v.length > 1);
if (dup.length) {
  console.log('\n⚠️ 重复注册（后者覆盖前者！）:');
  for (const [c, v] of dup) console.log(`   S${c}: ${v.join('  +  ')}`);
}

const cnt = (p) => { let n = 0, i = 0; while ((i = client.indexOf(p, i)) >= 0) { n++; i += p.length; } return n; };

/**
 * ★ 扫描范围必须是 **整段 12xxx**（12000~12999）+ 310xx。
 *
 * 我第一版写成 `12000 + i`（i<100）= 只覆盖 12000~12099，
 * **漏掉了 12301/12302**（充值/VIP 主力协议）→ 差点得出错误结论。
 */
const cmds = [];
for (let c = 12000; c <= 12999; c++) cmds.push(c);
for (let c = 31000; c <= 31030; c++) cmds.push(c);

const rows = [];
for (const c of cmds) {
  const send = cnt(`e.prototype.send${c}`);
  if (!send) continue;
  const on = cnt(`e.prototype.on${c}`);
  rows.push({ c, send, on, inSrv: srvIn.has(c) });
}

console.log('\ncmd    客户端send  客户端on  服务端注册收');
const missing = [];
for (const r of rows) {
  const flag = r.inSrv ? '' : '   ← ★ 没注册';
  console.log(
    `${String(r.c).padEnd(6)} ${String(r.send).padEnd(11)} ${String(r.on).padEnd(9)} ${r.inSrv ? 'Y' : '-'}${flag}`
  );
  if (!r.inSrv) missing.push(r.c);
}

console.log(`\n=== 客户端会发但服务端未注册（${missing.length} 个）===`);
console.log(missing.length ? missing.join(', ') : '无');
