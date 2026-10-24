#!/usr/bin/env node
/** 福利购买流程细节：月卡购买 / 成长基金 / 特权商店 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const s = fs.readFileSync(path.join(ROOT, 'apk_src/assets/game/js/main.min_e2686cb9.js'), 'utf8');
const recv = JSON.parse(fs.readFileSync(path.join(ROOT, 'server/data/protocol/recv.json'), 'utf8'));
const esc = (t) => t.replace(/[\u4e00-\u9fff]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
const dump = (f, d) => {
  for (const x of f ?? []) {
    if (x.type === 'array') { console.log('  '.repeat(d) + x.name + '['); dump(x.fields, d + 1); console.log('  '.repeat(d) + ']'); }
    else console.log('  '.repeat(d) + x.name + ':' + x.type);
  }
};
console.log('=== 31002 / 31006 / 30113 / 30115 / 30104 / 30103 / 30102 结构 ===');
for (const c of ['31002', '31003', '31004', '31006', '30102', '30103', '30104', '30113', '30115']) {
  if (!recv[c]) { console.log(`\n--- R${c}: (无)`); continue; }
  console.log(`\n--- R${c}`); dump(recv[c], 1);
}

const start = s.indexOf('var WelfareCtrl');
const body = s.slice(start, s.indexOf('__reflect(WelfareCtrl', start));

console.log('\n\n=== 购买/领取相关的客户端处理 ===');
for (const m of body.matchAll(/prototype\.(scmd\d{5})\s*=\s*function\(([^)]*)\)\{([\s\S]{0,700}?)\},e\.prototype/g)) {
  if (!/3010[2-9]|3011[2-9]|3100/.test(m[1])) continue;
  console.log(`\n### ${m[1]}`);
  console.log(esc(m[3]).replace(/\s+/g, ' ').slice(0, 600));
}

console.log('\n\n=== 购买按钮点击（buy / clickBuy / onBuy）===');
for (const m of body.matchAll(/prototype\.(\w*(?:[Bb]uy|[Cc]lick|[Cc]laim|[Gg]et|[Rr]eceive)\w*)\s*=\s*function\(([^)]*)\)\{([\s\S]{0,400}?)\},e\.prototype/g)) {
  console.log(`\n${m[1]}(${m[2]}): ${esc(m[3]).replace(/\s+/g, ' ').slice(0, 320)}`);
}
