#!/usr/bin/env node
/** 进阶面板数据侦查：careerstage 结构 + 客户端怎么取"下一次进阶" */
'use strict';
const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname, '..');
const read = (f) => JSON.parse(fs.readFileSync(path.join(root, 'server', 'data', 'config', 'config', f + '.json'), 'utf8'));
const d = read('hero_data');
const cs = d.careerstage;
console.log('careerstage 行数', Object.keys(cs).length);
for (const k of Object.keys(cs).slice(0, 8)) console.log(' ', k, JSON.stringify(cs[k]));
console.log('\ncareer=2 的全部 stage 行:');
for (const [k, r] of Object.entries(cs)) if (Number(r.career) === 2) console.log(' ', k, 'stage=' + r.stage, 'loss=' + JSON.stringify(r.loss), 'attr=' + JSON.stringify(r.attr));
console.log('\n=== hero_data.stage 表 ===');
for (const [k, r] of Object.entries(d.stage)) console.log(' stage', k, JSON.stringify(r));
console.log('\n=== 黄月英 205060 的练级/进阶相关字段 ===');
const h = d.heroBase['205060'];
console.log(' base:', JSON.stringify({ star: h.star, max_star: h.max_star, career: h.career, normal_skill: h.normal_skill, anger_skill: h.anger_skill }));
console.log('\n=== 20008 协议（进阶应答）字段 ===');
const recv = JSON.parse(fs.readFileSync(path.join(root, 'protocol', 'recv.json'), 'utf8'));
for (const c of ['20005', '20008']) {
  console.log(` ${c}:`, JSON.stringify(recv[c]));
}
const send = JSON.parse(fs.readFileSync(path.join(root, 'protocol', 'send.json'), 'utf8'));
for (const c of ['20005', '20008']) console.log(` S${c}:`, JSON.stringify(send[c]));
