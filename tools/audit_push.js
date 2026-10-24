#!/usr/bin/env node
/**
 * 找出「改了背包/资源但没通知客户端」的地方。
 *
 * 客户端要刷新才能看见 = 服务端改了数据但没推协议。
 * 已知的推送函数：
 *   - bag.pushChange(ctx, storagetype)    → R17001/R17002
 *   - role.pushRoleData(session)          → R12011  （已做成自动，见 wallet.ts）
 *   - pushGainPopup(ctx.session, got)     → R17021
 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const dir = path.join(ROOT, 'server/src/game/modules');

/** 会改服务端数据、但客户端需要被通知的函数名 */
const MUTATORS = [
  'addItem',
  'addItems',
  'removeItem',
  'removeItemById',
  'grantByDesc',
  'addRes',
  'costRes',
  'costByDesc',
  'addHero',
  'setHero',
];
/** 满足其一就算「已通知」 */
const NOTIFIERS = ['pushChange', 'pushGainPopup', 'pushRoleData', 'pushItems', 'pushBag', 'onEnter'];

const report = [];
for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.ts'))) {
  const text = fs.readFileSync(path.join(dir, f), 'utf8');
  const lines = text.split('\n');
  lines.forEach((line, i) => {
    /** 找调用点（不是定义、不是 import、不是注释） */
    if (/^\s*(\*|\/\/|\/\*)/.test(line)) return;
    if (/^import /.test(line)) return;
    if (/export function (addItem|addItems|removeItem|removeItemById|grantByDesc|addRes|costRes)/.test(line)) return;
    for (const m of MUTATORS) {
      if (!new RegExp(`(?:^|[^.\\w])${m}\\(`).test(line)) continue;
      /** 往下看 12 行有没有通知调用 */
      const window = lines.slice(i, i + 13).join('\n');
      const ok = NOTIFIERS.some((n) => new RegExp(`(?:this\\.)?${n}\\(`).test(window));
      if (!ok) report.push({ file: f, line: i + 1, code: line.trim().slice(0, 100) });
      break;
    }
  });
}
console.log(`=== 改了数据但（下方 13 行内）没有推送的地方: ${report.length} 处 ===\n`);
const byFile = new Map();
for (const r of report) {
  if (!byFile.has(r.file)) byFile.set(r.file, []);
  byFile.get(r.file).push(r);
}
for (const [f, list] of [...byFile.entries()].sort((a, b) => b[1].length - a[1].length)) {
  console.log(`${f}  (${list.length} 处)`);
  for (const r of list.slice(0, 8)) console.log(`   L${r.line}: ${r.code}`);
  if (list.length > 8) console.log(`   …还有 ${list.length - 8} 处`);
  console.log();
}
