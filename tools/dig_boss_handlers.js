#!/usr/bin/env node
/** 军团 BOSS：全局搜每个 312xx 的处理函数（在哪注册、拿到数据后干什么） */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const s = fs.readFileSync(path.join(ROOT, 'apk_src/assets/game/js/main.min_e2686cb9.js'), 'utf8');
const esc = (t) => t.replace(/[\u4e00-\u9fff]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));

for (let c = 31201; c <= 31213; c++) {
  console.log(`\n########## ${c} ##########`);
  /**
   * 找两种注册方式：
   *   aNetLit(31204, this.xxx, this)        或  NProtoNum.R31204, this.xxx
   * 以及处理函数定义 prototype.xxx=function(t){...}
   */
  const handlers = new Set();
  for (const m of s.matchAll(new RegExp(`(?:aNetLit|addNetEventListener)\\(\\s*(?:NProtoNum\\.R)?${c}\\s*,\\s*this\\.(\\w+)`, 'g'))) {
    handlers.add(m[1]);
  }
  /** 也可能先存进变量 */
  if (handlers.size === 0) {
    const i = s.indexOf(`NProtoNum.R${c}`);
    if (i > 0) {
      const seg = s.slice(Math.max(0, i - 120), i + 120);
      const m = /this\.(\w+)/.exec(seg.slice(seg.indexOf(`R${c}`)));
      if (m) handlers.add(m[1]);
      console.log(`  (兜底匹配) ${esc(seg).replace(/\s+/g, ' ')}`);
    }
  }
  for (const h of handlers) {
    const i = s.indexOf(`prototype.${h}=function`);
    if (i < 0) { console.log(`  ${h}: (找不到定义)`); continue; }
    const seg = s.slice(i, i + 1100);
    const e = seg.indexOf('},e.prototype');
    console.log(`  → ${h}`);
    console.log(`    ${esc(seg.slice(0, e > 0 ? e : 800)).replace(/\s+/g, ' ')}`);
  }
  if (handlers.size === 0) console.log('  (没有找到处理函数)');
}
