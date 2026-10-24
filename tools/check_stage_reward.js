#!/usr/bin/env node
/** 1) 关卡该掉什么 2) 进阶丹是什么 3) 我们发了几次 17021 */
'use strict';
const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname, '..');
const read = (f) => JSON.parse(fs.readFileSync(path.join(root, 'server', 'data', 'config', 'config', f + '.json'), 'utf8'));
const mg = read('main_guard_data').stageData;
const item = read('item_data').get_data;

console.log('=== 第 28-34 关的 reward / show_reward ===');
for (const s of [28, 29, 30, 31, 32, 33, 34]) {
  const st = mg[String(s)];
  if (!st) continue;
  const dump = (label, r) => {
    if (!r || typeof r !== 'object') return `${label}=无`;
    const parts = Object.keys(r).map((k) => {
      const d = r[k];
      const nm = d.label === 'item' ? (item[String(d.base_id)]?.name ?? '?') : d.label;
      return `${nm}×${d.num}`;
    });
    return `${label}: ${parts.join(', ')}`;
  };
  console.log(` 第${s}关 ${st.name} pm_role_exp=${st.pm_role_exp} | ${dump('reward', st.reward)}`);
}

console.log('\n=== 名字含"进阶"的道具 ===');
for (const [id, row] of Object.entries(item)) {
  const nm = String(row.name ?? '');
  if (nm.includes('进阶') || nm.includes('突破') || nm.includes('升阶')) {
    console.log(` ${id} "${nm}" group=${row.group} color=${row.color} desc=${String(row.desc ?? '').slice(0, 60)}`);
  }
}
