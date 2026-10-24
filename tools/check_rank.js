#!/usr/bin/env node
/** 排行榜协议 + 配置 */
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
for (const c of ['15001', '15002', '15003']) {
  if (!cmds[c]) continue;
  console.log(`\n===== ${c} [${(cmds[c] || []).join('/')}]`);
  if (send[c]) { console.log('  S'); dump(send[c], 2); }
  if (recv[c]) { console.log('  R'); dump(recv[c], 2); }
}

console.log('\n\n===== 配置表 =====');
const cfgDir = path.join(root, 'server', 'data', 'config', 'config');
for (const t of fs.readdirSync(cfgDir).filter((f) => /rank/i.test(f))) {
  const d = JSON.parse(fs.readFileSync(path.join(cfgDir, t), 'utf8'));
  console.log(`\n-- ${t}`);
  for (const [sheet, rows] of Object.entries(d)) {
    const ks = Object.keys(rows ?? {});
    console.log(`   #${sheet}: ${ks.length} 行  ${ks.length ? JSON.stringify(rows[ks[0]]).slice(0, 200) : ''}`);
  }
}
