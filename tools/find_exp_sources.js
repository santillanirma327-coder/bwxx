#!/usr/bin/env node
/**
 * 全库扫描: 哪些配置表会发「角色经验」(label=exp)？
 * 用于回答"打 30 关才 4 级"是否合理 —— 主线本身几乎不给角色经验，经验主要来自别处。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname, '..');
const dir = path.join(root, 'server', 'data', 'config', 'config');
const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json'));

const hits = [];
function walk(node, file, sheet, idPath, depth) {
  if (depth > 6 || node === null || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    node.forEach((v, i) => walk(v, file, sheet, idPath + '[' + i + ']', depth + 1));
    return;
  }
  if (node.type && node.label === 'exp' && node.num !== undefined) {
    hits.push({ file, sheet, where: idPath, num: Number(node.num) });
  }
  for (const k of Object.keys(node)) walk(node[k], file, sheet, idPath ? idPath + '.' + k : k, depth + 1);
}

for (const f of files) {
  let json;
  try { json = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch { continue; }
  if (Array.isArray(json)) { walk(json, f, '', '', 0); continue; }
  for (const sheet of Object.keys(json)) walk(json[sheet], f, sheet, '', 1);
}

// 按文件聚合
const byFile = new Map();
for (const h of hits) {
  const key = h.file.replace(/\.json$/, '') + (h.sheet ? '#' + h.sheet : '');
  if (!byFile.has(key)) byFile.set(key, { n: 0, min: Infinity, max: 0, sample: h });
  const e = byFile.get(key);
  e.n++;
  e.min = Math.min(e.min, h.num);
  e.max = Math.max(e.max, h.num);
}
console.log('=== 会发角色经验(label=exp)的配置表 ===');
for (const [k, v] of [...byFile.entries()].sort((a, b) => b[1].max - a[1].max)) {
  console.log(`${k.padEnd(42)} 条目 ${String(v.n).padStart(5)}  经验范围 ${v.min} ~ ${v.max}   例: ${v.sample.where}`);
}
console.log('\n总计命中条目:', hits.length);

// 重点看几个新手期系统
for (const name of ['task_data', 'achieve_data', 'daily_task_data', 'main_guard_data', 'guide_data', 'level_gift_data', 'op_lev_award_data', 'seven_day_goal_data', 'travel_data', 'chapter_data']) {
  const k = [...byFile.keys()].filter((x) => x.startsWith(name));
  console.log(`  ${name}: ${k.length ? k.map((x) => x + '(' + byFile.get(x).n + ', ' + byFile.get(x).min + '~' + byFile.get(x).max + ')').join(' ') : '无角色经验'}`);
}
