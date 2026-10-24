#!/usr/bin/env node
/** 用四张官方截图（第1/2/4/109关）联立求解通关奖励倍率 */
'use strict';
const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname, '..');
const stage = JSON.parse(fs.readFileSync(path.join(root, 'server', 'data', 'config', 'config', 'main_guard_data.json'), 'utf8')).stageData;
const expTable = JSON.parse(fs.readFileSync(path.join(root, 'server', 'data', 'config', 'config', 'exp_data.json'), 'utf8'))['1'];

const samples = [
  { s: 1, lev: 2, bar: '80/360', role: 200, hero: 10, coin: 2000, travel: 100 },
  { s: 2, lev: 2, bar: '280/360', role: 200, hero: 500, coin: 400, travel: 100 },
  { s: 4, lev: 4, bar: '1000/1200', role: 400, hero: 700, coin: 4200, travel: 100 },
  { s: 109, lev: 35, bar: '31505/175000', role: 7400, hero: 7700, coin: 11000, travel: 220 },
];

console.log('关卡配置（每分钟收益）:');
for (const x of samples) {
  const r = stage[String(x.s)];
  console.log(
    ` 第 ${String(x.s).padStart(3)} 关: pm_role_exp=${String(r.pm_role_exp).padStart(4)}  pm_hero_exp=${String(r.pm_hero_exp).padStart(4)}  pm_coin=${String(r.pm_coin).padStart(5)}  pm_info=${r.pm_info}`
  );
}

console.log('\n官方结算 / 配置值 = 倍率:');
for (const x of samples) {
  const r = stage[String(x.s)];
  console.log(
    ` 第 ${String(x.s).padStart(3)} 关: 经验 ${String(x.role).padStart(5)}/${String(r.pm_role_exp).padStart(4)} = ${(x.role / Number(r.pm_role_exp)).toFixed(2)}` +
    `   武将经验 ${String(x.hero).padStart(5)}/${String(r.pm_hero_exp).padStart(4)} = ${(x.hero / Number(r.pm_hero_exp)).toFixed(2)}` +
    `   铜钱 ${String(x.coin).padStart(6)}/${String(r.pm_coin).padStart(5)} = ${(x.coin / Number(r.pm_coin)).toFixed(2)}` +
    `   游历 ${String(x.travel).padStart(4)}/${String(r.pm_info).padStart(3)} = ${(x.travel / Number(r.pm_info)).toFixed(2)}`
  );
}

// 用升级需求反推角色经验是否是"总经验"
console.log('\n经验条核对（官方 exp_max 应与 exp_data 一致）:');
for (const x of samples) {
  const need = Number(expTable[String(x.lev)]?.exp ?? 0);
  console.log(` ${x.lev} 级: 官方经验条分母 ${String(x.bar).split('/')[1]}，exp_data[${x.lev}].exp=${need} ${String(x.bar).split('/')[1] === String(need) ? '✅ 一致' : '❌ 不一致'}`);
}

// 第 1、2 关累计推断
console.log('\n第 1、2 关累计经验推断（官方）:');
console.log(' 第 1 关结算后: 2 级 / 80  → 累计 120(1级需求) + 80 = 200');
console.log(' 第 2 关结算后: 2 级 / 280 → 累计 120 + 280 = 400  （差值 200 = 第 1 关或第 2 关给的经验）');
console.log(` 若第 1 关给 x、第 2 关给 y: x = 200 - 0 = 200, x + y = 400 => y = 200`);
console.log(' 配置 pm_role_exp: 第1关 =', stage['1'].pm_role_exp, ' 第2关 =', stage['2'].pm_role_exp, ' => 两关都刚好是 ×20');

console.log('\n武将经验倍率异常点:');
console.log(' 第 1 关官方 10，配置 pm_hero_exp =', stage['1'].pm_hero_exp, ' => ×', (10 / Number(stage['1'].pm_hero_exp)).toFixed(2));
console.log(' 第 2 关官方 500，配置 pm_hero_exp =', stage['2'].pm_hero_exp, ' => ×', (500 / Number(stage['2'].pm_hero_exp)).toFixed(2));
console.log(' => 第 1 关的武将经验像是被取整/下限截断（10 或 1×），第 2 关起才是 20 倍');
console.log('\n铜钱倍率:');
for (const x of samples) console.log(` 第 ${x.s} 关: ${x.coin} / ${stage[String(x.s)].pm_coin} = ${(x.coin / Number(stage[String(x.s)].pm_coin)).toFixed(2)}`);
