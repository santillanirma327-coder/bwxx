#!/usr/bin/env node
/**
 * proto_gap_audit.js -- **缺口审计**：客户端会发、但服务端没注册处理器的协议。
 *
 *   node tools/proto_gap_audit.js            # 打印摘要
 *   node tools/proto_gap_audit.js --full     # 打印全部缺口（含客户端宿主函数与行号）
 *   node tools/proto_gap_audit.js --md       # 生成 docs/reverse/protocol-gaps.md
 *
 * ## 判据（比按函数名扫更可靠）
 *
 * ① **客户端会发什么** = `server/data/protocol/send.json` 的全部键
 *    （这张表就是从客户端 `NProtoNum.S<号>` 导出的，994 条）；
 * ② **服务端注册了什么** = 源码里所有 `reg.on(NProto.S<号>)` / `reg.on(<号>)`；
 * ③ 缺口 = ① - ②。
 *
 * ⚠️ 缺口**不等于**"功能不可用"：网关对未注册的协议会回「安全默认包」
 *    （数值 0、`code/res` = 1），所以有的界面"点一下有反应但数据是空的"。
 *    真正要判断优先级，还得看客户端宿主函数名（本脚本会带出来）。
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SEND = JSON.parse(fs.readFileSync(path.join(ROOT, 'server/data/protocol/send.json'), 'utf8'));
const CLIENT = path.join(ROOT, 'reference/third-party/main.beautified.js');
const SRC = path.join(ROOT, 'server/src');

const client = fs.readFileSync(CLIENT, 'utf8');
/** 行首表（用于把 offset 换成行号；客户端 16 万行，逐次线性扫会慢到不可用） */
const lineStarts = [0];
for (let i = 0; i < client.length; i++) if (client.charCodeAt(i) === 10) lineStarts.push(i + 1);
const lineOf = (off) => {
  let lo = 0, hi = lineStarts.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (lineStarts[mid] <= off) lo = mid; else hi = mid - 1; }
  return lo + 1;
};
/** 向前找最近的 `prototype.名字=function`（谁发的） */
const ownerFn = (off) => {
  const seg = client.slice(Math.max(0, off - 4000), off);
  const m = [...seg.matchAll(/prototype\.(\w+)\s*=\s*function/g)].pop();
  return m ? m[1] : '?';
};

/** 服务端已注册的「收」协议（★ 先去掉注释，否则文档里那句
 *  “不要再在这里注册 `S11201`” 也会被算成一次注册 → 误报"重复注册"） */
const stripComments = (t) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const srv = new Map();
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith('.ts')) {
      const t = stripComments(fs.readFileSync(p, 'utf8'));
      const rel = path.relative(ROOT, p).replace(/\\/g, '/');
      for (const m of t.matchAll(/reg\.on\(\s*(?:NProto\.)?S(\d{3,5})\b/g)) {
        const c = Number(m[1]);
        if (!srv.has(c)) srv.set(c, []);
        srv.get(c).push(rel);
      }
    }
  }
})(SRC);

const dup = [...srv.entries()].filter(([, v]) => v.length > 1);
console.log(`服务端注册：去重 ${srv.size} 个协议（${[...srv.values()].reduce((s, a) => s + a.length, 0)} 处 reg.on 调用）`);
if (dup.length) {
  console.log(`⚠️ 重复注册 ${dup.length} 个（后者覆盖前者）: ${dup.map(([c, v]) => `S${c}(${v.length})`).join(', ')}`);
}

const all = Object.keys(SEND).map(Number).sort((a, b) => a - b);

/**
 * ★★ **"客户端真的会发"集合** —— 光看 `send.json` 会把一堆历史遗留/被裁剪的协议算进缺口
 * （994 条里有一大半客户端代码里根本没有发送点）。这里扫两种真实写法：
 *   ① `NProtoNum.S<号>`（正常写法）  ② `snMsg(<号>, …)`（HeroCtrl 里的简写壳）
 */
const liveSent = new Set();
for (const m of client.matchAll(/NProtoNum\.S(\d{3,5})\b/g)) liveSent.add(Number(m[1]));
for (const m of client.matchAll(/\bsnMsg\(\s*(\d{3,5})\s*,/g)) liveSent.add(Number(m[1]));

const missing = all.filter((c) => !srv.has(c));
/** 真缺口 = 客户端有发送点 && 服务端没注册 */
const realGaps = missing.filter((c) => liveSent.has(c));
const deadEntries = all.filter((c) => !liveSent.has(c));

/** 给缺口协议带上客户端宿主函数（`NProtoNum.S<号>` 与 `snMsg(<号>,…)` 两种写法都收） */
function clientSenders(cmd) {
  const out = [];
  for (const m of client.matchAll(new RegExp(`NProtoNum\\.S${cmd}\\b`, 'g'))) out.push(`${ownerFn(m.index)}@${lineOf(m.index)}`);
  for (const m of client.matchAll(new RegExp(`\\bsnMsg\\(\\s*${cmd}\\s*,`, 'g'))) out.push(`${ownerFn(m.index)}@${lineOf(m.index)}`);
  return [...new Set(out)];
}

const byPrefix = new Map();
for (const c of realGaps) {
  const p = String(c).slice(0, 2);
  if (!byPrefix.has(p)) byPrefix.set(p, []);
  byPrefix.get(p).push(c);
}

console.log(`\n协议表（客户端会发）共 ${all.length} 条；**服务端未注册 ${missing.length} 条**`);
console.log(`其中：客户端代码里**真的有发送点**的 ${liveSent.size} 条 ⇒ **真缺口 ${realGaps.length} 条**`);
console.log(`（其余 ${deadEntries.length} 条只有协议表没有发送点：历史遗留/被裁剪，先不用管）\n`);
console.log('段  真缺口数   号段示例');
for (const [p, list] of [...byPrefix.entries()].sort((a, b) => b[1].length - a[1].length)) {
  console.log(`${p}xx  ${String(list.length).padStart(5)}   ${list.slice(0, 14).join(' ')}${list.length > 14 ? ' …' : ''}`);
}

if (process.argv.includes('--full') || process.argv.includes('--md')) {
  const lines = [];
  lines.push('# 协议缺口清单（客户端真的有发送点、服务端未注册）', '');
  lines.push(`> 由 \`node tools/proto_gap_audit.js --md\` 生成（2026-10-05）。`);
  lines.push(`> 协议表 ${all.length} 条 ⇒ 已注册 ${all.length - missing.length} 条、未注册 ${missing.length} 条；`);
  lines.push(`> 其中客户端**真的有发送点**的 ${liveSent.size} 条 ⇒ **真缺口 ${realGaps.length} 条**。`);
  lines.push('>', '> ⚠️ 缺口不等于"界面坏了"：未注册的协议走网关「安全默认包」（数值 0、`res/code` = 1），');
  lines.push('> 表现是"点了有反应但没数据/没变化"。挑优先级时看客户端宿主函数名。', '');
  for (const [p, list] of [...byPrefix.entries()].sort((a, b) => a[1][0] - b[1][0])) {
    lines.push(`## ${p}xx（${list.length} 条）`, '');
    lines.push('| 协议 | 客户端发送点（宿主函数@行） |', '|---|---|');
    for (const c of list) {
      const s = clientSenders(c);
      lines.push(`| \`S${c}\` | ${s.length ? s.join('<br>') : '(找不到发送点)'} |`);
    }
    lines.push('');
  }
  const out = path.join(ROOT, 'docs/reverse/protocol-gaps.md');
  fs.writeFileSync(out, lines.join('\n'), 'utf8');
  console.log(`\n清单写到 ${path.relative(ROOT, out)}（真缺口 ${realGaps.length} 条）`);
  if (process.argv.includes('--full')) for (const c of realGaps) console.log(`  S${c}  ${clientSenders(c).join(', ')}`);
}
