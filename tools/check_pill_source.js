#!/usr/bin/env node
/** 进阶丹 1000050 在副本里的产出 + show_reward 的真实语义 */
'use strict';
const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname, '..');
const read = (f) => JSON.parse(fs.readFileSync(path.join(root, 'server', 'data', 'config', 'config', f + '.json'), 'utf8'));
const item = read('item_data').get_data;
const mg = read('main_guard_data').stageData;

console.log('=== show_reward 的伪道具 id 对应 ===');
for (const id of [100020, 1, 14, 5002010, 5002020, 5002030, 5002040, 13, 4]) {
  const it = item[String(id)];
  console.log(` ${id} = ${it ? it.name + ' (group=' + it.group + ')' : '未找到'}`);
}

console.log('\n=== 副本里掉 1000050(进阶丹) 的副本（前 15 个）===');
const dun = read('dungeon_data');
const base = dun.baseConfig || {};
let n = 0;
const byType = new Map();
for (const [id, row] of Object.entries(base)) {
  const s = JSON.stringify(row);
  if (!s.includes('1000050')) continue;
  n++;
  byType.set(row.type, (byType.get(row.type) ?? 0) + 1);
  if (n <= 15) {
    const drops = [];
    for (const f of ['award', 'first_award']) {
      const r = row[f];
      if (r && typeof r === 'object') for (const k of Object.keys(r)) if (String(r[k].base_id) === '1000050') drops.push(`${f}:${r[k].num}`);
    }
    console.log(` 副本 ${id} "${row.name}" type=${row.type} ${drops.join(' ')}`);
  }
}
console.log(`共 ${n} 个副本掉落进阶丹；按类型: ${[...byType.entries()].map(([t, c]) => `type${t}×${c}`).join(', ')}`);
