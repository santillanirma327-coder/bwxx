#!/usr/bin/env node
/** 修复后（×20）的等级曲线 vs 用户的三条官方参考点 */
'use strict';
const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname, '..');
const stage = JSON.parse(fs.readFileSync(path.join(root, 'server', 'data', 'config', 'config', 'main_guard_data.json'), 'utf8')).stageData;
const exp = JSON.parse(fs.readFileSync(path.join(root, 'server', 'data', 'config', 'config', 'exp_data.json'), 'utf8'))['1'];
const ids = Object.keys(stage).map(Number).sort((a, b) => a - b);
const need = (l) => Number(exp[String(l)]?.exp ?? 0);
const K = 20;
let cum = 0;
const rows = [];
for (let i = 0; i < ids.length; i++) {
  cum += Number(stage[String(ids[i])].pm_role_exp) * K;
  let lev = 1; let rest = cum;
  while (need(lev) > 0 && rest >= need(lev)) { rest -= need(lev); lev++; }
  rows.push({ n: i + 1, lev, cum, rest, gate: Number(stage[String(ids[i])].lev_limit ?? 1) });
}
console.log('关 等级 门槛 累计经验');
for (const want of [4, 10, 20, 30, 40, 50, 56, 60, 70, 80, 90, 100, 109, 120, 150]) {
  const r = rows[want - 1];
  console.log(`${String(want).padStart(3)} ${String(r.lev).padStart(4)} ${String(r.gate).padStart(4)} ${String(r.cum).padStart(9)}${r.lev < r.gate ? '   ← 低于门槛，需要挂机补' : ''}`);
}
console.log('\n官方参考点核对:');
console.log('  4 关 4 级 =>', rows[3].lev, rows[3].lev === 4 ? '✅' : '');
console.log('  109 关官方 35 级（含挂机）=> 纯推关', rows[108].lev, '级，差额靠挂机');
console.log('  用户说 20 关 12 级 => 纯推关', rows[19].lev, '级；56 关', rows[55].lev, '级 / 60 关', rows[59].lev, '级（越来越接近 20 级）');
