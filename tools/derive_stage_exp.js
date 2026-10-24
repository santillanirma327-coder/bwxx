#!/usr/bin/env node
/**
 * 用官方截图数据反推「通关一关给多少角色经验」。
 *
 * 已知（用户提供的官方客户端截图）:
 *   第 109 关通关结算: 角色 35 级 / 经验条 31505/175000
 *                      奖励: 游历值 220、铜钱 1.1万、武将经验 7700、经验 7400
 *   第 20 关左右升到 12 级
 *
 * 目标: 求 K，使「每关给 K × pm_role_exp」的累计经验与上述存档一致。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname, '..');
const stage = JSON.parse(fs.readFileSync(path.join(root, 'server', 'data', 'config', 'config', 'main_guard_data.json'), 'utf8')).stageData;
const exp = JSON.parse(fs.readFileSync(path.join(root, 'server', 'data', 'config', 'config', 'exp_data.json'), 'utf8'))['1'];
const ids = Object.keys(stage).map(Number).sort((a, b) => a - b);
const need = (l) => Number(exp[String(l)]?.exp ?? 0);
function totalFor(level) { let s = 0; for (let l = 1; l < level; l++) s += need(l); return s; }
function pm(id) { return Number(stage[String(id)]?.pm_role_exp ?? 0); }

// 第 109 关的配置值
const s109 = ids[108];
console.log(`第 ${s109} 关: name=${stage[String(s109)].name} pm_role_exp=${pm(s109)} pm_hero_exp=${stage[String(s109)].pm_hero_exp} pm_coin=${stage[String(s109)].pm_coin} pm_info=${stage[String(s109)].pm_info}`);
console.log('官方截图奖励: 经验 7400 / 武将经验 7700 / 铜钱 11000 / 游历值 220');
console.log('=> 经验/每分钟 =', (7400 / pm(s109)).toFixed(2), '  武将经验比 =', (7700 / Number(stage[String(s109)].pm_hero_exp)).toFixed(2), '  铜钱比 =', (11000 / Number(stage[String(s109)].pm_coin)).toFixed(2), '  游历比 =', (220 / Number(stage[String(s109)].pm_info)).toFixed(1));

// 累计 pm_role_exp
let cum = 0;
const cumAt = {};
for (let i = 0; i < ids.length; i++) { cum += pm(ids[i]); cumAt[i + 1] = cum; }
const total35 = totalFor(35) + 31505;   // 官方存档: 35 级 + 经验条 31505
console.log(`\n官方存档累计经验（到 35 级 + 31505）= ${total35}`);
console.log(`前 109 关 pm_role_exp 合计 = ${cumAt[109]}  => K = ${(total35 / cumAt[109]).toFixed(2)}`);
console.log(`前 108 关合计 = ${cumAt[108]}  => K（第109关已领，故用108）= ${(total35 / cumAt[108]).toFixed(2)}`);

console.log('\n=== 各 K 值下，前 109 关能到几级（官方 = 35 级 31505 经验）===');
for (const K of [40, 50, 60, 63, 64, 65, 70]) {
  let c = cumAt[109] * K;
  let lev = 1; let rest = c;
  while (need(lev) > 0 && rest >= need(lev)) { rest -= need(lev); lev++; }
  const mark = lev === 35 && Math.abs(rest - 31505) < 3000 ? '  ✅ 完全吻合' : lev === 35 ? '  (同级别但经验条差 ' + (rest - 31505) + ')' : '';
  console.log(` K=${String(K).padStart(3)}: ${lev} 级 / 经验 ${rest}${mark}`);
}

console.log('\n=== 用 K=64 检查其它里程碑 ===');
const K = 64;
for (const [stages, label] of [[20, '用户说 20 关到 12 级'], [56, '用户说 56 关到 20 级']]) {
  let c = cumAt[stages] * K;
  let lev = 1; let rest = c;
  while (need(lev) > 0 && rest >= need(lev)) { rest -= need(lev); lev++; }
  console.log(` 前 ${stages} 关 (${label}): ${lev} 级 / 余 ${rest}`);
}
console.log('\n单关经验（K=64）:', [1, 10, 20, 30, 56, 100, 109, 150, 200].map((s) => `${s}关=${pm(ids[s - 1]) * K}`).join('  '));
