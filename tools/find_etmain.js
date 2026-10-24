#!/usr/bin/env node
/** eTMainUi（过关斩将主界面）怎么生成关卡节点列表 */
'use strict';
const fs = require('fs');
const path = require('path');
const s = fs.readFileSync(path.resolve(__dirname, '..', 'apk_src/assets/game/js/main.min_e2686cb9.js'), 'utf8');

const ui = s.indexOf('var ETMainUi=function');
console.log('ETMainUi @' + ui);
const seg = s.slice(ui, ui + 6000);
// 找它对 EVT5 的监听和列表数据来源
const ev = seg.indexOf('EVT5');
console.log('\nEVT5 处理段:');
console.log(seg.slice(Math.max(0, ev - 400), ev + 900).replace(/\n/g, ' '));

// 关卡节点 item 的 dataChanged
const it = s.indexOf('var ETGuanKaItem=function');
console.log('\n\nETGuanKaItem @' + it);
if (it > 0) console.log(s.slice(it, it + 1400).replace(/\n/g, ' '));
