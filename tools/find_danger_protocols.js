#!/usr/bin/env node
/**
 * ★ 危险清单：客户端会发 + 我们有 R schema + **服务端没实现** 的协议。
 *
 * 这些会走网关 `defaultReply` → 回一个**所有数值 0 / 数组为空**的默认包。
 * 客户端拿到空数据去渲染 → 读数组第 [0] 项就是 undefined → 抛
 * `Cannot read properties of undefined` → **面板一片空白**。
 *
 * 历史案例：神器（31401）、战法（12701）、特权商城（31001）全是这么白的。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname, '..');

const bundle = fs.readFileSync(path.join(root, 'apk_src/assets/game/js/main.min_e2686cb9.js'), 'utf8');
const clientSends = new Set();
for (const m of bundle.matchAll(/sendMsg\(\s*NProtoNum\.S(\d{5})/g)) clientSends.add(Number(m[1]));

const dir = path.join(root, 'server/src/game/modules');
const ours = new Set();
for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.ts'))) {
  const t = fs.readFileSync(path.join(dir, f), 'utf8');
  for (const m of t.matchAll(/reg\.on\(NProto\.S(\d{5})/g)) ours.add(Number(m[1]));
}

const recv = JSON.parse(fs.readFileSync(path.join(root, 'server/data/protocol/recv.json'), 'utf8'));
const cmds = JSON.parse(fs.readFileSync(path.join(root, 'server/data/protocol/cmds.json'), 'utf8'));

/** 客户端注册了回包监听才算「真的会看这个包」 */
const waitsFor = (c) =>
  new RegExp(`addNetEventListener\\(\\s*NProtoNum\\.R${c}\\b`).test(bundle) ||
  new RegExp(`aNetLit\\(\\s*${c}\\s*,`).test(bundle) ||
  new RegExp(`(rv|on|scmd)${c}\\s*=\\s*function`).test(bundle);

const danger = [];
for (const c of [...clientSends].sort((a, b) => a - b)) {
  if (ours.has(c)) continue; // 已实现，跳过
  const schema = recv[String(c)];
  if (!schema || schema.length === 0) continue; // 没 schema 的不回包，见另一个清单
  if (!waitsFor(c)) continue; // 客户端不看回包，无所谓
  /** 判断这个包里有没有客户端会去遍历的数组（那才会有 undefined 风险） */
  const hasArray = schema.some((f) => f.type === 'array');
  danger.push({ cmd: c, name: (cmds[String(c)] ?? []).join('/'), fields: schema.length, hasArray });
}

console.log(`★ 危险清单：客户端会发 + 有 R schema + 没实现 + 客户端在看回包`);
console.log(`  共 ${danger.length} 个（这些就是「点下去一片空白 / 全 0」的候选）\n`);
console.log('协议    数组?  字段数  名称');
for (const d of danger) {
  console.log(`${d.cmd}  ${d.hasArray ? ' 是 ' : ' 否 '}   ${String(d.fields).padStart(3)}   ${d.name}`);
}

/** 按段聚合，看出集中在哪些系统 */
const seg = new Map();
for (const d of danger) {
  const k = Math.floor(d.cmd / 100) * 100;
  seg.set(k, (seg.get(k) ?? 0) + 1);
}
console.log('\n按系统聚合（段号）:');
for (const [k, n] of [...seg.entries()].sort((a, b) => b[1] - a[1])) {
  console.log(`  ${k}~${k + 99}: ${n} 个`);
}

fs.writeFileSync(path.join(root, 'docs/reverse/_raw/danger-protocols.json'), JSON.stringify(danger, null, 1));
console.log('\n明细写到 docs/reverse/_raw/danger-protocols.json');
