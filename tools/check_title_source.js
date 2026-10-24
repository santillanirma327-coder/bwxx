#!/usr/bin/env node
/** 称号（designation_data）怎么获得：type 含义 + 有没有奖励表发它 */
'use strict';
const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname, '..');
const cfgDir = path.join(root, 'server', 'data', 'config', 'config');
const des = JSON.parse(fs.readFileSync(path.join(cfgDir, 'designation_data.json'), 'utf8'));
const rows = des[Object.keys(des)[0]];
console.log('称号数:', Object.keys(rows).length);
console.log('前 5 条:');
for (const k of Object.keys(rows).slice(0, 5)) console.log('  ', JSON.stringify(rows[k]));

// type 分布
const byType = new Map();
for (const r of Object.values(rows)) byType.set(r.type, (byType.get(r.type) ?? 0) + 1);
console.log('\ntype 分布:', [...byType.entries()].sort((a, b) => a[0] - b[0]).map(([t, n]) => `${t}×${n}`).join(' '));

// 扫所有配置表，找谁发放 base_id 在 3000001..3000999 的奖励
console.log('\n=== 哪些表会发称号（base_id 3000001~3000999）===');
const files = fs.readdirSync(cfgDir).filter((f) => f.endsWith('.json'));
const hits = new Map();
for (const f of files) {
  let txt;
  try { txt = fs.readFileSync(path.join(cfgDir, f), 'utf8'); } catch { continue; }
  if (!/3000\d{3}/.test(txt)) continue;
  // 精确找 label=item 且 base_id 在区间内
  const ids = [...txt.matchAll(/"base_id":(3000\d{3})/g)].map((m) => Number(m[1]));
  const valid = ids.filter((n) => n >= 3000001 && n <= 3000999);
  if (valid.length) hits.set(f.replace('.json', ''), valid.length);
}
for (const [f, n] of [...hits.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12)) console.log(`  ${f}: ${n} 处`);
