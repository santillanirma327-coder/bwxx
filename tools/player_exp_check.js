#!/usr/bin/env node
/** 复算玩家存档: 累计角色经验 = 已消费的升级需求 + 当前剩余 */
'use strict';
const { DatabaseSync } = require('node:sqlite');
const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname, '..');
const db = new DatabaseSync(path.join(root, 'server', 'data', 'save', 'game.db'));
const stage = JSON.parse(fs.readFileSync(path.join(root, 'server', 'data', 'config', 'config', 'main_guard_data.json'), 'utf8')).stageData;
const exp = JSON.parse(fs.readFileSync(path.join(root, 'server', 'data', 'config', 'config', 'exp_data.json'), 'utf8'))['1'];
const rid = process.argv[2] || '100000000027';
const rows = db.prepare('select module, data from role_module where rid = ?').all(rid);
const mods = Object.fromEntries(rows.map((r) => [r.module, JSON.parse(r.data)]));
const role = db.prepare('select lev from role where rid = ?').get(rid);
const expNow = Number(mods.role?.exp ?? 0);
const lev = Number(role.lev);
let spent = 0;
for (let l = 1; l < lev; l++) spent += Number(exp[String(l)]?.exp ?? 0);
console.log(`rid=${rid} lev=${lev} 当前经验=${expNow} 已消费=${spent} => 累计角色经验=${spent + expNow}`);
let cum = 0;
let stages = 0;
const ids = Object.keys(stage).map(Number).sort((a, b) => a - b);
for (const id of ids) {
  cum += Number(stage[String(id)].pm_role_exp || 0);
  stages++;
  if (cum >= spent + expNow) break;
}
console.log(`按「每关给一次 pm_role_exp」反推: 累计经验 ${spent + expNow} 需要通关 ${stages} 关（第 ${stages} 关累计 ${cum}）`);
console.log(`挂机存档: ${JSON.stringify(mods.hangup)}`);
console.log(`（挂机收益 = pm_role_exp × 分钟；cur_id-1 = 结算用的关卡）`);
