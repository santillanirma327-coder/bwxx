#!/usr/bin/env node
/** 仔细核对关卡 reward 里 label=item 的掉落（进阶丹 1000050 等） */
'use strict';
const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname, '..');
const read = (f) => JSON.parse(fs.readFileSync(path.join(root, 'server', 'data', 'config', 'config', f + '.json'), 'utf8'));
const mg = read('main_guard_data').stageData;
const item = read('item_data').get_data;
const ids = Object.keys(mg).map(Number).sort((a, b) => a - b);

let withItem = 0;
const byItem = new Map();
for (const id of ids) {
  const r = mg[String(id)].reward;
  if (!r || typeof r !== 'object') continue;
  for (const k of Object.keys(r)) {
    const d = r[k];
    if (d.label !== 'item') continue;
    withItem++;
    const key = String(d.base_id);
    if (!byItem.has(key)) byItem.set(key, { name: item[key]?.name ?? '?', min: Infinity, max: 0, n: 0, first: id });
    const e = byItem.get(key);
    e.n++;
    e.min = Math.min(e.min, Number(d.num));
    e.max = Math.max(e.max, Number(d.num));
    e.first = Math.min(e.first, id);
  }
}
console.log(`601 关里有 item 掉落的条目数: ${withItem}`);
console.log('\n掉落道具汇总（按道具）:');
for (const [bid, e] of [...byItem.entries()].sort((a, b) => b[1].n - a[1].n).slice(0, 20)) {
  console.log(` ${bid} ${e.name}: 出现 ${e.n} 关, 数量 ${e.min}~${e.max}, 首见第 ${e.first} 关`);
}

console.log('\n前 40 关每关掉落明细:');
for (const id of ids.slice(0, 40)) {
  const r = mg[String(id)].reward;
  const drops = r && typeof r === 'object'
    ? Object.keys(r).filter((k) => r[k].label === 'item').map((k) => `${item[String(r[k].base_id)]?.name ?? r[k].base_id}×${r[k].num}`)
    : [];
  console.log(` 第${String(id).padStart(3)}关: ${drops.length ? drops.join(', ') : '(无道具)'}`);
}
