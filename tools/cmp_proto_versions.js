#!/usr/bin/env node
/**
 * 对比 1.00.87 与我们 1.01.92 的**协议表结构**，找出：
 *   1. 我们有的协议里，两边字段**不一致**的（可能是我们抄错）
 *   2. 1.00.87 有而我们没有的协议
 *
 * 用法: node tools/cmp_proto_versions.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');

/** 从 bundle 抓协议表 */
function protoTable(file) {
  const s = fs.readFileSync(file, 'utf8');
  const out = new Map();
  /** 形如 12345:[{name:"a",type:"int32"},...] */
  const re = /(\d{4,5}):\[([^\]]*(?:\][^\]]*)*?)\]/g;
  /** 用更稳的方式：逐个协议号找，做括号配对 */
  const codes = new Set();
  for (const m of s.matchAll(/\b(\d{4,5}):\[/g)) codes.add(m[1]);
  for (const code of codes) {
    const i = s.indexOf(`${code}:[`);
    if (i < 0) continue;
    let k = s.indexOf('[', i);
    let depth = 0;
    const start = k;
    for (; k < s.length; k++) {
      if (s[k] === '[') depth++;
      else if (s[k] === ']') {
        depth--;
        if (depth === 0) break;
      }
    }
    const txt = s.slice(start, k + 1);
    const fields = [];
    for (const m of txt.matchAll(/name:"([^"]+)",type:"([^"]+)"/g)) fields.push(`${m[1]}:${m[2]}`);
    out.set(code, fields);
  }
  void re;
  return out;
}

const OURS = path.join(ROOT, 'apk_src/assets/game/js/main.min_e2686cb9.js');
/** ★ 目录名在扫描时被截断到 40 字符，这里动态找 */
const scanDir = path.join(ROOT, 'build/_scan');
const theirDir = fs.readdirSync(scanDir).find((d) => d.startsWith('8f44a59c'));
const THEIR = theirDir ? path.join(scanDir, theirDir, fs.readdirSync(path.join(scanDir, theirDir)).find((f) => f.endsWith('.js'))) : '';

if (!fs.existsSync(THEIR)) {
  console.error('找不到 1.00.87 的 bundle: ' + THEIR);
  process.exit(1);
}

console.log('解析协议表…');
const ours = protoTable(OURS);
const theirs = protoTable(THEIR);
console.log(`我们 ${ours.size} 条 / 1.00.87 ${theirs.size} 条`);

/** 1.00.87 有而我们没有 */
const onlyTheirs = [...theirs.keys()].filter((c) => !ours.has(c)).sort((a, b) => Number(a) - Number(b));
console.log(`\n=== 1.00.87 有、我们没有的协议: ${onlyTheirs.length} 条 ===`);
if (onlyTheirs.length) console.log(onlyTheirs.join(' '));

/** 我们有的、两边字段不同的 */
const diff = [];
for (const [code, of] of ours) {
  const tf = theirs.get(code);
  if (!tf) continue;
  if (of.join('|') !== tf.join('|')) diff.push({ code, of, tf });
}
console.log(`\n=== 两边都有但字段不同: ${diff.length} 条 ===`);
/** 只打印字段数差 2 以上的（更可能是真差异） */
const big = diff.filter((d) => Math.abs(d.of.length - d.tf.length) >= 2);
console.log(`其中字段数差 ≥2 的: ${big.length} 条`);
for (const d of big.slice(0, 25)) {
  console.log(`\n${d.code}:`);
  console.log(`  我们(${d.of.length}): ${d.of.join(' ').slice(0, 200)}`);
  console.log(`  1.00.87(${d.tf.length}): ${d.tf.join(' ').slice(0, 200)}`);
}

fs.writeFileSync(
  path.join(ROOT, 'build/_scan/_proto_diff.json'),
  JSON.stringify({ onlyTheirs, diffCount: diff.length, diff: diff.slice(0, 200) }, null, 1)
);
console.log('\n结果已存 build/_scan/_proto_diff.json');
