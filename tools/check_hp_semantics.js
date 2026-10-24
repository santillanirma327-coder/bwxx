#!/usr/bin/env node
/** 用 1.00.87 原版代码确认：军团副本那个百分比是「剩余血量」还是「已造成伤害」 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const scanDir = path.join(ROOT, 'build/_scan');
const d = fs.readdirSync(scanDir).find((x) => x.startsWith('8f44a59c'));
const f = fs.readdirSync(path.join(scanDir, d)).find((x) => x.endsWith('.js'));
const s = fs.readFileSync(path.join(scanDir, d, f), 'utf8');
console.log(`用 1.00.87 的 ${f}\n`);
const esc = (t) => t.replace(/[\u4e00-\u9fff]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));

/** 抓 sd18051Hdr */
const i = s.indexOf('prototype.sd18051Hdr');
console.log('=== sd18051Hdr（R18051 血量/排行）===');
if (i > 0) console.log(esc(s.slice(i, i + 1200)).replace(/\s+/g, ' '));
else console.log('(没找到)');

/** 找用 hp / hp_max 算百分比的地方 */
console.log('\n\n=== 用 hp / hp_max 的地方 ===');
let n = 0;
let j = -1;
while ((j = s.indexOf('hp_max', j + 1)) >= 0 && n < 12) {
  n++;
  const seg = s.slice(Math.max(0, j - 300), j + 300);
  if (/%|percent|Percent|ceil|value\s*=/.test(seg)) {
    console.log(`\n@${j}: ${esc(seg).replace(/\s+/g, ' ')}`);
  }
}

/** 军团副本面板里的百分比文本 */
console.log('\n\n=== 含 % 且与 hp 有关的表达式 ===');
n = 0;
for (const m of s.matchAll(/[\s\S]{0,160}hp[\s\S]{0,60}%[\s\S]{0,80}/g)) {
  n++;
  if (n > 6) break;
  console.log(`\n${esc(m[0]).replace(/\s+/g, ' ')}`);
}
