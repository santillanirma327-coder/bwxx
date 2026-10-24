#!/usr/bin/env node
/** 抽查: 全 13 个治疗型怒气技 + 提到怒气/buff 的技能，看服务端会怎么处理 */
'use strict';
const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname, '..');
const read = (f) => JSON.parse(fs.readFileSync(path.join(root, 'server', 'data', 'config', 'config', f + '.json'), 'utf8'));
const skill = read('skill_data').skillData;
const heroBase = read('hero_data').heroBase;

const byId = new Map();
for (const [b, h] of Object.entries(heroBase)) byId.set(Number(h.anger_skill), { name: h.name, pos: h.position, base: b });

function parse(desc) {
  const d = desc || '';
  const m = d.match(/造成\s*([\d.]+)\s*%/);
  const h = d.match(/恢复\s*([\d.]+)\s*%/);
  const heal = !!h && !m;
  return {
    rate: heal ? 0 : (m ? Math.round(parseFloat(m[1]) * 100) : 10000),
    healRate: h ? Math.round(parseFloat(h[1]) * 100) : 0,
    heal,
    scope: /敌方全体/.test(d) ? 'all' : /随机\s*\d+\s*人/.test(d) ? 'random3' : /敌方纵排/.test(d) ? 'row'
      : /敌方前排/.test(d) ? 'front' : /敌方后排/.test(d) ? 'back' : 'single',
  };
}

console.log('=== 所有带"恢复"的怒气技（治疗判定） ===');
let n = 0;
for (const [sid, s] of Object.entries(skill)) {
  const hero = byId.get(Number(sid));
  if (!hero) continue; // 只看武将的怒气技
  const d = String(s.desc || '');
  if (!/恢复/.test(d)) continue;
  n++;
  const p = parse(d);
  console.log(` ${hero.name}(${hero.pos}) ${sid} -> ${p.heal ? '【纯治疗】' : '伤害+吸血'} scope=${p.scope} rate=${p.rate} heal=${p.healRate}%`);
  console.log(`    ${d.replace(/\n/g, ' ').slice(0, 78)}`);
}
console.log(`共 ${n} 个`);

console.log('\n=== 提到"怒气"但可能不是伤害的技能（抽查 6 个） ===');
let shown = 0;
for (const [sid, s] of Object.entries(skill)) {
  const hero = byId.get(Number(sid));
  if (!hero) continue;
  const d = String(s.desc || '');
  if (!/怒气/.test(d) || shown >= 6) continue;
  shown++;
  const p = parse(d);
  console.log(` ${hero.name}(${hero.pos}) ${sid} -> rate=${p.rate} scope=${p.scope} ${p.heal ? '纯治疗' : ''}`);
  console.log(`    ${d.replace(/\n/g, ' ').slice(0, 85)}`);
}
