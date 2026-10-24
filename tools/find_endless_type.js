#!/usr/bin/env node
/** 找出真正的「过关斩将」副本类型（1200 关、送进阶丹的那个） */
'use strict';
const fs = require('fs');
const path = require('path');
const d = JSON.parse(fs.readFileSync(path.resolve(__dirname, '..', 'server/data/config/config/dungeon_data.json'), 'utf8'));

console.log('=== typeConfig 全部 ===');
for (const [k, r] of Object.entries(d.typeConfig)) {
  console.log(`  type=${k}  ${r.name}  count=${r.count}  first_dun_id=${r.first_dun_id}  auto=${r.is_auto_complete}`);
}

const byType = new Map();
for (const r of Object.values(d.baseConfig)) {
  const t = Number(r.type);
  byType.set(t, (byType.get(t) ?? 0) + 1);
}
console.log('\n=== 各 type 的关卡数 ===');
for (const [t, n] of [...byType.entries()].sort((a, b) => a[0] - b[0])) {
  const first = Object.values(d.baseConfig).find((r) => Number(r.type) === t);
  console.log(`  type=${t}  ${n} 关   首个: ${first?.name} (${first?.id})  fc=${first?.fc}`);
}

// 哪个类型的首通奖励含进阶丹 1000050
console.log('\n=== 首通奖励含进阶丹(1000050)的 type ===');
const typesWithPill = new Map();
for (const r of Object.values(d.baseConfig)) {
  const fa = r.first_award;
  if (!fa || typeof fa !== 'object') continue;
  for (const a of Object.values(fa)) {
    if (Number(a.base_id) === 1000050) typesWithPill.set(Number(r.type), (typesWithPill.get(Number(r.type)) ?? 0) + 1);
  }
}
for (const [t, n] of [...typesWithPill.entries()].sort((a, b) => b[1] - a[1])) {
  console.log(`  type=${t} (${d.typeConfig[String(t)]?.name ?? '?'})  ${n} 关的首次通关奖励含进阶丹`);
}
