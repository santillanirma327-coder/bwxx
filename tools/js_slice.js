#!/usr/bin/env node
/**
 * js_slice.js -- 从压缩 JS 中截取 [start,end) 区间并每 150 字符换行输出，便于阅读。
 * 用法: node js_slice.js <start> <end> [outFile] [wrap]
 */
'use strict';
const fs = require('fs');
const path = require('path');
const JS = path.resolve(__dirname, '../client/js/main.min_e2686cb9.js');
const start = Number(process.argv[2]);
const end = Number(process.argv[3]);
const outFile = process.argv[4] || null;
const wrap = Number(process.argv[5] || 150);
const src = fs.readFileSync(JS, 'utf8');
const seg = src.slice(start, Math.min(end, src.length));
const lines = [];
for (let i = 0; i < seg.length; i += wrap) lines.push('@' + (start + i) + ' | ' + seg.slice(i, i + wrap));
const text = lines.join('\n');
if (outFile) {
  fs.writeFileSync(outFile, text, 'utf8');
  console.log('wrote', outFile, seg.length, 'chars,', lines.length, 'lines');
} else {
  console.log(text);
}
