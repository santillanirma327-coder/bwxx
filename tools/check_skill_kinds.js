#!/usr/bin/env node
/** 辅助/治疗类技能在配置里长什么样 */
'use strict';
const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname, '..');
const read = (f) => JSON.parse(fs.readFileSync(path.join(root, 'server', 'data', 'config', 'config', f + '.json'), 'utf8'));
const skill = read('skill_data').skillData;
const heroBase = read('hero_data').heroBase;

// 用户点名的两个 + 几个对照
const ids = [205060, 204020, 304040, 305090, 101010];
for (const bid of ids) {
  const h = heroBase[String(bid)];
  if (!h) continue;
  console.log(`\n=== ${h.name}(${bid}) position=${h.position} career=${h.career}`);
  for (const [label, sid] of [['普攻', h.normal_skill], ['怒气', h.anger_skill]]) {
    const s = skill[String(sid)];
    if (!s) { console.log(`  ${label} 技能 ${sid} 不存在`); continue; }
    console.log(`  ${label} ${sid} "${s.name}" type=${s.type} act_type=${s.act_type} act=${s.skill_act}`);
    console.log(`     desc: ${s.desc}`);
  }
}

// 统计：怒气技里描述含「恢复/治疗/回复」的比例
let heal = 0, buff = 0, dmg = 0;
const samples = { heal: [], buff: [] };
for (const h of Object.values(heroBase)) {
  const sid = h.anger_skill;
  const s = skill[String(sid)];
  if (!s) continue;
  const d = String(s.desc || '');
  if (/恢复|治疗|回复/.test(d)) {
    heal++;
    if (samples.heal.length < 6) samples.heal.push(`${h.name}(${h.position}) ${sid} ${s.type}/${s.act_type}: ${d.replace(/\n/g, ' ').slice(0, 70)}`);
  } else if (/增益|提升|增加|免疫|护盾|怒气|buff/i.test(d) && !/伤害/.test(d)) {
    buff++;
    if (samples.buff.length < 6) samples.buff.push(`${h.name}(${h.position}) ${sid} ${s.type}/${s.act_type}: ${d.replace(/\n/g, ' ').slice(0, 70)}`);
  } else dmg++;
}
console.log(`\n=== 100 个武将的怒气技统计 ===`);
console.log(` 含治疗/恢复字样: ${heal}   纯增益: ${buff}   伤害类: ${dmg}`);
console.log('\n治疗类样例:'); for (const s of samples.heal) console.log('  ' + s);
console.log('\n增益类样例:'); for (const s of samples.buff) console.log('  ' + s);

console.log('\n=== skill_data.type / act_type 取值分布 ===');
const byType = new Map(), byAct = new Map();
for (const s of Object.values(skill)) {
  byType.set(s.type, (byType.get(s.type) ?? 0) + 1);
  byAct.set(s.act_type, (byAct.get(s.act_type) ?? 0) + 1);
}
console.log(' type:', [...byType.entries()].map(([k, v]) => `${k}×${v}`).join(' '));
console.log(' act_type:', [...byAct.entries()].map(([k, v]) => `${k}×${v}`).join(' '));
