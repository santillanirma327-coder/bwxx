#!/usr/bin/env node
/** 技能配置结构侦查（战斗特效需要） */
'use strict';
const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname, '..');
const read = (f) => JSON.parse(fs.readFileSync(path.join(root, 'server', 'data', 'config', 'config', f + '.json'), 'utf8'));

const skill = read('skill_data');
console.log('skill_data sheets:', Object.keys(skill).join(', '));
for (const k of Object.keys(skill)) {
  const sh = skill[k];
  const ks = Object.keys(sh);
  console.log(`\n== sheet ${k}: ${ks.length} 行`);
  console.log('   字段:', Object.keys(sh[ks[0]]).join(','));
  console.log('   样例:', JSON.stringify(sh[ks[0]]).slice(0, 400));
}

// 找一个武将的普攻/怒气技能
const heroBase = read('hero_data').heroBase;
const h = heroBase['101010'];
console.log('\n曹休(101010):', JSON.stringify({ normal_skill: h.normal_skill, anger_skill: h.anger_skill, hangup_skill: h.hangup_skill, combo_skill: h.combo_skill }));
for (const [label, sid] of [['普攻', h.normal_skill], ['怒气', h.anger_skill], ['挂机', h.hangup_skill]]) {
  if (!sid) continue;
  for (const k of Object.keys(skill)) {
    const row = skill[k][String(sid)];
    if (row) { console.log(`\n${label} skill ${sid} (sheet ${k}):`, JSON.stringify(row).slice(0, 700)); break; }
  }
}
