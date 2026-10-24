#!/usr/bin/env node
/** 全局搜福利协议的处理函数 + 谁在调用购买 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const s = fs.readFileSync(path.join(ROOT, 'apk_src/assets/game/js/main.min_e2686cb9.js'), 'utf8');
const esc = (t) => t.replace(/[\u4e00-\u9fff]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));

const CODES = ['30101', '30105', '30107', '30108', '30109', '30112', '30114', '30116', '30117', '30118', '30119', '31001', '31002', '31006'];
for (const c of CODES) {
  console.log(`\n########## ${c} ##########`);
  /** 找 handler 定义：xxx30101Handler / scmd30101 / sd30101 */
  const pats = [
    new RegExp(`prototype\\.(\\w+${c}\\w*)=function`, 'g'),
    new RegExp(`prototype\\.(scmd${c})=function`, 'g'),
  ];
  const found = new Set();
  for (const p of pats) for (const m of s.matchAll(p)) found.add(m[1]);
  if (found.size === 0) {
    /** 兜底：直接搜 code 出现处附近有无 function */
    const i = s.indexOf(`NProtoNum.R${c}`);
    console.log(i > 0 ? `  (注册处) @${i}: ${esc(s.slice(i - 40, i + 60)).replace(/\s+/g, ' ')}` : '  (无引用)');
    continue;
  }
  for (const h of found) {
    const i = s.indexOf(`prototype.${h}=function`);
    const seg = s.slice(i, i + 900);
    const end = seg.indexOf('},e.prototype');
    console.log(`  ${h}: ${esc(seg.slice(0, end > 0 ? end : 600)).replace(/\s+/g, ' ')}`);
  }
}

/** 购买按钮：谁调 send30107 / send30114 / send31002 */
console.log('\n\n=== 购买调用点 ===');
for (const fn of ['send30107', 'send30114', 'send31002', 'send30117', 'send30119', 'send30102', 'send30103', 'send30104', 'send30113']) {
  let i = -1;
  let n = 0;
  while ((i = s.indexOf(`${fn}(`, i + 1)) >= 0 && n < 3) {
    n++;
    const before = s.slice(Math.max(0, i - 700), i);
    const cls = [...before.matchAll(/__reflect\((\w+),/g)];
    console.log(`\n${fn} @${i}  类≈${cls.length ? cls[cls.length - 1][1] : '?'}`);
    console.log(`  ${esc(s.slice(Math.max(0, i - 260), i + 120)).replace(/\s+/g, ' ')}`);
  }
  if (n === 0) console.log(`\n${fn}: (无调用)`);
}
