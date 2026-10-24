#!/usr/bin/env node
/** WelfareCtrl（福利面板）完整摸底 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const s = fs.readFileSync(path.join(ROOT, 'apk_src/assets/game/js/main.min_e2686cb9.js'), 'utf8');
const recv = JSON.parse(fs.readFileSync(path.join(ROOT, 'server/data/protocol/recv.json'), 'utf8'));
const send = JSON.parse(fs.readFileSync(path.join(ROOT, 'server/data/protocol/send.json'), 'utf8'));
const cmds = (() => {
  try { return JSON.parse(fs.readFileSync(path.join(ROOT, 'server/data/protocol/cmds.json'), 'utf8')); } catch { return {}; }
})();
const esc = (t) => t.replace(/[\u4e00-\u9fff]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));

/** WelfareCtrl 的类体范围 */
const start = s.indexOf('var WelfareCtrl');
let end = s.indexOf('__reflect(WelfareCtrl', start);
if (end < 0) end = start + 60000;
const body = s.slice(start, end);
console.log(`WelfareCtrl: ${start}~${end}  长度 ${body.length}`);

/** 注册的协议 */
console.log('\n=== 注册的协议（aNetLit / NProtoNum.R*）===');
const codes = new Set();
for (const m of body.matchAll(/(?:aNetLit|addNetEventListener)\(\s*(?:NProtoNum\.R)?(\d{4,5})/g)) codes.add(m[1]);
for (const m of body.matchAll(/NProtoNum\.([SR])(\d{4,5})/g)) codes.add(m[2]);
console.log([...codes].sort().join(' '));

/** sendXXX 方法（客户端主动发的都是请求） */
console.log('\n=== sendXXX 方法 ===');
for (const m of body.matchAll(/prototype\.(send\d{5})=function\(([^)]*)\)\{([\s\S]{0,300}?)\},e\.prototype/g)) {
  console.log(`\n${m[1]}(${m[2]}): ${esc(m[3]).replace(/\s+/g, ' ').slice(0, 240)}`);
}

/** 协议表结构 */
console.log('\n\n=== 相关协议结构（收发）===');
const dump = (f, d) => {
  for (const x of f ?? []) {
    if (x.type === 'array') { console.log('  '.repeat(d) + x.name + '['); dump(x.fields, d + 1); console.log('  '.repeat(d) + ']'); }
    else console.log('  '.repeat(d) + x.name + ':' + x.type);
  }
};
for (const c of [...codes].sort((a, b) => Number(a) - Number(b))) {
  console.log(`\n--- ${c} [${(cmds[c] ?? []).join('/')}]`);
  if (send[c]) { console.log(' S'); dump(send[c], 2); }
  if (recv[c]) { console.log(' R'); dump(recv[c], 2); }
}
