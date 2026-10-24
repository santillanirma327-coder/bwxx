#!/usr/bin/env node
/** 关卡还有没有别的奖励字段（show_reward 等），以及进阶丹到底从哪来 */
'use strict';
const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname, '..');
const read = (f) => JSON.parse(fs.readFileSync(path.join(root, 'server', 'data', 'config', 'config', f + '.json'), 'utf8'));
const mg = read('main_guard_data').stageData;
const item = read('item_data').get_data;
const st = mg['31'];
console.log('第31关全部字段:', Object.keys(st).join(', '));
console.log('show_reward:', JSON.stringify(st.show_reward));
const r = st.reward;
console.log('reward 里的道具(label=item):', Object.keys(r || {}).filter((k) => r[k].label === 'item').map((k) => `${r[k].base_id}`).join(',') || '(无)');

console.log('\n=== 全库搜「进阶丹 1000050」出现在哪些配置表 ===');
const dir = path.join(root, 'server', 'data', 'config', 'config');
for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json'))) {
  let raw;
  try { raw = fs.readFileSync(path.join(dir, f), 'utf8'); } catch { continue; }
  const n = (raw.match(/"base_id":"?1000050"?/g) || []).length;
  if (n > 0) console.log(` ${f}: ${n} 处`);
}
