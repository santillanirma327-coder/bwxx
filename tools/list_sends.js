#!/usr/bin/env node
/**
 * list_sends.js -- 列出客户端**所有** `NProtoNum.S<号>` 发送点（含宿主函数名与调用行号），
 * 用于按号段反查"这个系统到底发哪些协议"。可按号段过滤。
 *
 * 用法:
 *   node tools/list_sends.js 20000-20120
 *   node tools/list_sends.js            # 全部（会很长）
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const file = path.join(ROOT, 'reference/third-party/main.beautified.js');
const src = fs.readFileSync(file, 'utf8');

const lineStarts = [0];
for (let i = 0; i < src.length; i++) if (src.charCodeAt(i) === 10) lineStarts.push(i + 1);
function lineOf(off) {
  let lo = 0, hi = lineStarts.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (lineStarts[mid] <= off) lo = mid; else hi = mid - 1; }
  return lo + 1;
}
function ownerFn(off) {
  const seg = src.slice(Math.max(0, off - 4000), off);
  const m = [...seg.matchAll(/prototype\.(\w+)\s*=\s*function/g)].pop();
  return m ? m[1] : '?';
}

const arg = process.argv[2] || '';
let from = 0, to = 999999;
if (arg.includes('-')) { const [a, b] = arg.split('-'); from = Number(a); to = Number(b); } else if (arg) { from = to = Number(arg); }

const rows = new Map();
/**
 * 两种发送写法都要收：
 *   ① NetMgr.gInst().sendMsg(NProtoNum.S20054, e)
 *   ② this.snMsg(20073, t)  —— HeroCtrl 里的简写壳（**只看 ① 会漏掉一大半"玉石升阶/提炼/洗炼"**）
 */
const patterns = [/NProtoNum\.S(\d+)\b/g, /\bsnMsg\(\s*(\d+)\s*,/g];
for (const re of patterns) {
  for (const m of src.matchAll(re)) {
    const cmd = Number(m[1]);
    if (cmd < from || cmd > to) continue;
    if (!rows.has(cmd)) rows.set(cmd, []);
    rows.get(cmd).push({ line: lineOf(m.index), fn: ownerFn(m.index) });
  }
}
const keys = [...rows.keys()].sort((a, b) => a - b);
console.log(`# 客户端发送点 ${from}-${to}：共 ${keys.length} 个协议号`);
for (const k of keys) {
  const list = rows.get(k);
  const fns = [...new Set(list.map((x) => `${x.fn}@${x.line}`))];
  console.log(`S${k}  ${fns.length}处  ${fns.join(', ')}`);
}
