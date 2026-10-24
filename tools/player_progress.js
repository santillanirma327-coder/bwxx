#!/usr/bin/env node
/** 玩家当前主线/等级状态 */
'use strict';
const { DatabaseSync } = require('node:sqlite');
const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname, '..');
const db = new DatabaseSync(path.join(root, 'server', 'data', 'save', 'game.db'));
const stage = JSON.parse(fs.readFileSync(path.join(root, 'server', 'data', 'config', 'config', 'main_guard_data.json'), 'utf8')).stageData;
const exp = JSON.parse(fs.readFileSync(path.join(root, 'server', 'data', 'config', 'config', 'exp_data.json'), 'utf8'))['1'];
const rid = process.argv[2] || '100000000027';
const role = db.prepare('select name, lev from role where rid = ?').get(rid);
const rows = db.prepare('select module, data from role_module where rid = ?').all(rid);
const mods = Object.fromEntries(rows.map((r) => [r.module, JSON.parse(r.data)]));
const h = mods.hangup ?? {};
const roleExp = Number(mods.role?.exp ?? 0);
const need = (l) => Number(exp[String(l)]?.exp ?? 0);
console.log(`角色 ${role.name} 等级 ${role.lev} 当前经验 ${roleExp}/${need(role.lev)}`);
console.log(`主线: cur_id=${h.cur_id} passCount=${h.passCount} exp_paid_id=${h.exp_paid_id} 已通关到第 ${h.cur_id - 1} 关`);
console.log(`挂机: last_time=${h.last_time} free_used=${h.free_used} buy_used=${h.buy_used}`);
// 按新公式复算该角色应得的纯推关经验
let cum = 0;
for (let i = 0; i < h.passCount; i++) {
  const id = Object.keys(stage).map(Number).sort((a, b) => a - b)[i];
  cum += Number(stage[String(id)].pm_role_exp) * 20;
}
let lev = 1; let rest = cum;
while (need(lev) > 0 && rest >= need(lev)) { rest -= need(lev); lev++; }
console.log(`按新公式（×20）复算: 通关 ${h.passCount} 关累计 ${cum} 经验 -> ${lev} 级`);
console.log(`下一关(${h.cur_id})会给 ${Number(stage[String(h.cur_id)]?.pm_role_exp ?? 0) * 20} 经验`);
