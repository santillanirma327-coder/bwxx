#!/usr/bin/env node
/**
 * 挖「福利」面板（每日签到 / 超值月卡 / 每周礼包 / 每月礼包 / 成长基金 / 特权商店）
 * 找它们的协议段、配置表、以及购买走哪个协议。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const s = fs.readFileSync(path.join(ROOT, 'apk_src/assets/game/js/main.min_e2686cb9.js'), 'utf8');
const esc = (t) => t.replace(/[\u4e00-\u9fff]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));

/** 福利面板的皮肤名 */
console.log('=== 福利相关 UI 皮肤 ===');
const skins = new Set();
for (const m of s.matchAll(/vSkName\s*[:=]\s*"([^"]*(?:[Ww]elfare|[Ss]ign|[Mm]onthCard|[Gg]rowthFund|[Ff]und|[Bb]enefit|[Gg]ift)[^"]*\.exml)"/g)) skins.add(m[1]);
console.log([...skins].slice(0, 30).join('\n'));

/** ViewConst 里的面板名 */
console.log('\n\n=== ViewConst 含 welfare/sign/fund/card 的面板 ===');
const views = new Set();
for (const m of s.matchAll(/t\.(\w+)\s*=\s*"([^"]*(?:welfare|sign|fund|monthCard|privilege|benefit)[^"]*)"/gi)) views.add(`${m[1]} = "${m[2]}"`);
console.log([...views].slice(0, 30).join('\n'));

/** 中文关键词定位控制器 */
console.log('\n\n=== 含「每日签到」的控制器 ===');
for (const kw of ['每日签到', '超值月卡', '每周礼包', '每月礼包', '成长基金', '特权商店']) {
  const i = s.indexOf(kw);
  if (i < 0) { console.log(`${kw}: (没找到)`); continue; }
  /** 往前找所属类 */
  const before = s.slice(Math.max(0, i - 80000), i);
  const vars = [...before.matchAll(/var (\w+)=function\(t\)\{function e\(/g)];
  const refl = [...before.matchAll(/__reflect\((\w+),/g)];
  console.log(`${kw} @${i}  var=${vars.length ? vars[vars.length - 1][1] : '?'}  类=${refl.length ? refl[refl.length - 1][1] : '?'}`);
}
