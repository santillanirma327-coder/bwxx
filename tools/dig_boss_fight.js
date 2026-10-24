#!/usr/bin/env node
/** 军团 BOSS 的战斗结算：m_scmd31204 / m_scmd31206 被谁消费 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const s = fs.readFileSync(path.join(ROOT, 'apk_src/assets/game/js/main.min_e2686cb9.js'), 'utf8');
const esc = (t) => t.replace(/[\u4e00-\u9fff]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));

for (const key of ['m_scmd31204', 'm_scmd31206', 'get31204Data', 'get31206Data', 'setFightSuccessInfoHurt', 'clear31204Data']) {
  console.log(`\n########## ${key} ##########`);
  let i = -1;
  let n = 0;
  while ((i = s.indexOf(key, i + 1)) >= 0 && n < 8) {
    n++;
    console.log(`@${i}: ${esc(s.slice(Math.max(0, i - 260), i + 260)).replace(/\s+/g, ' ')}`);
    console.log();
  }
  if (n === 0) console.log('(无引用)');
}

/** 战斗结算面板怎么拿伤害 */
console.log('\n\n########## showFightSuccessUi / 结算数据来源 ##########');
for (const key of ['showFightSuccessUi', 'setFightSuccessInfo']) {
  let i = -1;
  let n = 0;
  while ((i = s.indexOf(key, i + 1)) >= 0 && n < 3) {
    n++;
    console.log(`\n${key} @${i}: ${esc(s.slice(Math.max(0, i - 200), i + 400)).replace(/\s+/g, ' ')}`);
  }
}
