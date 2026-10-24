#!/usr/bin/env node
/** 找「游历值/铜钱/经验/武将经验」这些奖励在 item_data 里的 base_id（结算面板要用） */
'use strict';
const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname, '..');
const read = (f) => JSON.parse(fs.readFileSync(path.join(root, 'server', 'data', 'config', 'config', f + '.json'), 'utf8'));
const item = read('item_data');
console.log('item_data sheets:', Object.keys(item).join(', '));
const sheets = Object.keys(item).filter((k) => typeof item[k] === 'object');
for (const k of sheets) {
  const sh = item[k];
  const ks = Object.keys(sh);
  console.log(` sheet ${k}: ${ks.length} 行, 字段: ${Object.keys(sh[ks[0]]).join(',')}`);
}
// 搜名字
const want = ['游历', '铜钱', '武将经验', '经验', '元宝'];
for (const k of sheets) {
  const sh = item[k];
  for (const [id, row] of Object.entries(sh)) {
    const nm = String(row.name ?? '');
    if (want.some((w) => nm === w || nm.includes(w))) {
      console.log(`  [${k}] ${id} name="${nm}" icon=${row.icon ?? ''} group=${row.group ?? ''} type=${row.type ?? ''}`);
    }
  }
}
console.log('\nassets_data:', JSON.stringify(read('assets_data')).slice(0, 800));
