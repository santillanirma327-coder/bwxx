#!/usr/bin/env node
/** 过关斩将关卡节点列表怎么来的（找 eTMainUi / ETConst.EVT5 的渲染） */
'use strict';
const fs = require('fs');
const path = require('path');
const s = fs.readFileSync(path.resolve(__dirname, '..', 'apk_src/assets/game/js/main.min_e2686cb9.js'), 'utf8');

// ETConst.EVT5 的定义值
const et = s.indexOf('EVT5=');
console.log('ETConst 里 EVT5 附近:');
console.log('  ' + s.slice(Math.max(0, et - 260), et + 60).replace(/\n/g, ' '));

// 关卡节点渲染：找 MAXID_SGC 的使用处
let i = -1;
let n = 0;
while ((i = s.indexOf('MAXID_SGC', i + 1)) >= 0 && n < 8) {
  n++;
  console.log(`\nMAXID_SGC @${i}: ${s.slice(Math.max(0, i - 200), i + 160).replace(/\n/g, ' ')}`);
}
