#!/usr/bin/env node
/** 个人空间 5 个页签的协议结构 + 配置表 */
'use strict';
const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname, '..');
const recv = JSON.parse(fs.readFileSync(path.join(root, 'protocol/recv.json'), 'utf8'));
const send = JSON.parse(fs.readFileSync(path.join(root, 'protocol/send.json'), 'utf8'));
const cmds = JSON.parse(fs.readFileSync(path.join(root, 'protocol/cmds.json'), 'utf8'));

const dump = (f, d) => {
  for (const x of f || []) {
    if (x.type === 'array') {
      console.log('  '.repeat(d) + x.name + ':array[');
      dump(x.fields, d + 1);
      console.log('  '.repeat(d) + ']');
    } else console.log('  '.repeat(d) + x.name + ':' + x.type);
  }
};
const groups = {
  称号: ['12211', '12212', '12213'],
  头像框: ['12221', '12222', '12223'],
  头像: ['12231', '12232', '12233'],
  展示形象: ['12241', '12242', '12243'],
  聊天气泡: ['12251', '12252', '12253'],
};
for (const [name, list] of Object.entries(groups)) {
  console.log(`\n===== ${name}`);
  for (const c of list) {
    if (!cmds[c]) continue;
    console.log(`  --- ${c} [${(cmds[c] || []).join('/')}]`);
    if (send[c]) { console.log('    S'); dump(send[c], 3); }
    if (recv[c]) { console.log('    R'); dump(recv[c], 3); }
  }
}

console.log('\n\n===== 配置表 =====');
const cfgDir = path.join(root, 'server/data/config/config');
for (const t of ['looks_data', 'head_data', 'headborder_data', 'title_data', 'bubble_data', 'figure_data', 'role_looks_data', 'change_look_data', 'personal_data']) {
  const p = path.join(cfgDir, t + '.json');
  if (!fs.existsSync(p)) continue;
  const d = JSON.parse(fs.readFileSync(p, 'utf8'));
  for (const [sheet, rows] of Object.entries(d)) {
    const ks = Object.keys(rows ?? {});
    console.log(`  ${t}#${sheet}: ${ks.length} 行   样例 ${JSON.stringify(rows[ks[0]]).slice(0, 170)}`);
  }
}
