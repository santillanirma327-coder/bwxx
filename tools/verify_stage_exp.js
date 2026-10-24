#!/usr/bin/env node
/**
 * 用两个官方截图（第 4 关、第 109 关）验证「通关奖励 = 该关 20 分钟挂机收益」
 */
'use strict';
const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname, '..');
const stage = JSON.parse(fs.readFileSync(path.join(root, 'server', 'data', 'config', 'config', 'main_guard_data.json'), 'utf8')).stageData;
const exp = JSON.parse(fs.readFileSync(path.join(root, 'server', 'data', 'config', 'config', 'exp_data.json'), 'utf8'))['1'];
const ids = Object.keys(stage).map(Number).sort((a, b) => a - b);
const need = (l) => Number(exp[String(l)]?.exp ?? 0);

const samples = [
  { s: 4, lev: 4, expNow: 1000, expMax: 1200, role: 400, hero: 700, coin: 4200, travel: 100 },
  { s: 109, lev: 35, expNow: 31505, expMax: 175000, role: 7400, hero: 7700, coin: 11000, travel: 220 },
];

console.log('官方截图数据 vs 配置每分钟收益:');
for (const x of samples) {
  const row = stage[String(x.s)];
  console.log(`\n第 ${x.s} 关 (${row.name}) 官方等级 ${x.lev} 经验条 ${x.expNow}/${x.expMax}`);
  console.log(`  经验     官方 ${x.role}  / pm_role_exp ${row.pm_role_exp} = ${(x.role / row.pm_role_exp).toFixed(2)}`);
  console.log(`  武将经验 官方 ${x.hero}  / pm_hero_exp ${row.pm_hero_exp} = ${(x.hero / row.pm_hero_exp).toFixed(2)}`);
  console.log(`  铜钱     官方 ${x.coin}  / pm_coin ${row.pm_coin} = ${(x.coin / row.pm_coin).toFixed(2)}`);
  console.log(`  游历值   官方 ${x.travel} / pm_info ${row.pm_info} = ${(x.travel / row.pm_info).toFixed(2)}`);
}

// 累计到 20 关能到几级
console.log('\n=== 前 N 关纯推关（×20）的等级 ===');
let cum = 0;
for (let i = 0; i < 30; i++) {
  cum += Number(stage[String(ids[i])].pm_role_exp) * 20;
  if ([1, 2, 3, 4, 5, 10, 15, 20, 25, 30].includes(i + 1)) {
    let lev = 1; let rest = cum;
    while (need(lev) > 0 && rest >= need(lev)) { rest -= need(lev); lev++; }
    console.log(`  通关 ${String(i + 1).padStart(2)} 关: 累计 ${String(cum).padStart(6)} 经验 -> ${lev} 级（余 ${rest}）`);
  }
}
const need12 = (() => { let s = 0; for (let l = 1; l < 12; l++) s += need(l); return s; })();
console.log(`\n到 12 级需要累计 ${need12} 经验；通关 20 关只给 ${ids.slice(0, 20).reduce((a, id) => a + Number(stage[String(id)].pm_role_exp) * 20, 0)}`);
console.log('=> 20 关到 12 级在本配置下做不到（需要额外的经验来源，例如挂机/活动）');
