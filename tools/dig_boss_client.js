#!/usr/bin/env node
/** 军团 BOSS：每个协议在客户端的完整处理（决定服务端要发什么） */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const s = fs.readFileSync(path.join(ROOT, 'apk_src/assets/game/js/main.min_e2686cb9.js'), 'utf8');
const esc = (t) => t.replace(/[\u4e00-\u9fff]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));

/** GldBsCtrl 的类范围 */
const start = s.indexOf('var GldBsCtrl');
const end = s.indexOf('__reflect(GldBsCtrl', start);
const seg = s.slice(start, end > 0 ? end : start + 80000);
console.log(`GldBsCtrl 长度=${seg.length}  (${start}~${end})`);

console.log('\n=== 注册的协议 ===');
const codes = new Set();
for (const m of seg.matchAll(/(?:aNetLit|addNetEventListener)\((\d{5})/g)) codes.add(m[1]);
for (const m of seg.matchAll(/NProtoNum\.R(\d{5})/g)) codes.add(m[1]);
console.log([...codes].sort().join(' '));

console.log('\n=== 所有方法体（只打含 scmd 的）===');
for (const m of seg.matchAll(/prototype\.(scmd(\d{5}))=function\(t\)\{([\s\S]{0,1100}?)\},e\.prototype/g)) {
  console.log(`\n### ${m[2]}`);
  console.log(esc(m[3]).replace(/\s+/g, ' '));
}

console.log('\n\n=== 关键方法（非 scmd，看业务逻辑）===');
for (const m of seg.matchAll(/prototype\.(\w+)=function\(([^)]*)\)\{([\s\S]{0,700}?)\},e\.prototype/g)) {
  if (/scmd|regNetLit/.test(m[1])) continue;
  if (!/open|Hdr|fight|snatch|rank|award|Award|red|Red|time|Time|damage/i.test(m[1])) continue;
  console.log(`\n${m[1]}(${m[2]}): ${esc(m[3]).replace(/\s+/g, ' ').slice(0, 420)}`);
}
