#!/usr/bin/env node
/** 找过关斩将（无尽）客户端的数据来源：gStRwData / 关卡列表怎么来的 */
'use strict';
const fs = require('fs');
const path = require('path');
const s = fs.readFileSync(path.resolve(__dirname, '..', 'apk_src/assets/game/js/main.min_e2686cb9.js'), 'utf8');

for (const pat of ['gStRwData=function', 'gStRwData=', 'getStRwData', 'st_rw_data', 'stRwData']) {
  let i = -1;
  let n = 0;
  while ((i = s.indexOf(pat, i + 1)) >= 0 && n < 3) {
    n++;
    console.log(`\n=== ${pat} @${i}`);
    console.log(s.slice(Math.max(0, i - 260), i + 320).replace(/\n/g, ' '));
  }
  if (n === 0) console.log(`\n=== ${pat}: 未找到`);
}
