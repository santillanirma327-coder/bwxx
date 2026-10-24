#!/usr/bin/env node
/**
 * re_fc_find.js -- 在客户端 bundle 里按正则搜索并打印上下文。
 * 用法: node tools/re_fc_find.js <正则> [bundle] [前后字符数] [最大命中]
 */
'use strict';
const fs = require('fs');
const path = require('path');
const pat = process.argv[2];
const bundle = process.argv[3] || 'apk_src/assets/game/js/main.min_e2686cb9.js';
const pad = Number(process.argv[4] || 300);
const max = Number(process.argv[5] || 10);
const file = path.resolve(__dirname, '..', bundle);
const src = fs.readFileSync(file, 'utf8');
const re = new RegExp(pat, 'g');
let m;
let n = 0;
while ((m = re.exec(src)) !== null) {
  console.log('=== offset ' + m.index + ' ===');
  console.log(src.slice(Math.max(0, m.index - pad), m.index + pad).replace(/\n/g, ' '));
  n++;
  if (n >= max) break;
  if (m.index === re.lastIndex) re.lastIndex++;
}
console.log('hits shown: ' + n);
