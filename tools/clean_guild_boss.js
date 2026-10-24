#!/usr/bin/env node
/**
 * 删除 guild.ts 里已迁到 boss.ts 的「旧军团 BOSS」私有方法。
 *
 * 范围：从 `private pushGbInfo` 所在的行（含它上面的 JSDoc 首行）开始，
 *       到 `/* ------------------------- 工具` 之前结束。
 *
 * 保留 `GbState` 接口 / `boss?` 字段（在文件更前面，`onGdFight` 还要维护副本血条）。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const p = path.resolve(__dirname, '..', 'server/src/game/modules/guild.ts');
const lines = fs.readFileSync(p, 'utf8').split('\n');

/** 1) 找 `private pushGbInfo` 的行号 */
const startIdx = lines.findIndex((l) => l.includes('private pushGbInfo('));
if (startIdx < 0) {
  console.error('找不到 private pushGbInfo');
  process.exit(1);
}
/** 2) 往上吃掉它的 JSDoc（连续以 * 或 /** 开头的行） */
let from = startIdx;
while (from > 0) {
  const prev = lines[from - 1].trim();
  if (prev.startsWith('*') || prev.startsWith('/**')) from--;
  else break;
}
/** 3) 找 `/* ---- 工具 ----` 的行号 */
const endIdx = lines.findIndex((l, i) => i > startIdx && l.includes('------------------------- 工具'));
if (endIdx < 0) {
  console.error('找不到「工具」分节');
  process.exit(1);
}

/**
 * ★ 中间夹着 `onChallenge53`（18053 分流器）和它上面的 JSDoc —— **必须保留**。
 *   所以改成删两段：[from, keepFrom) 和 (keepTo, endIdx)。
 */
const keepIdx = lines.findIndex((l, i) => i > startIdx && i < endIdx && l.includes('private onChallenge53('));
if (keepIdx < 0) {
  console.error('找不到 private onChallenge53（预期它在旧 BOSS 方法之间）');
  process.exit(1);
}
/** 往上吃掉 onChallenge53 的 JSDoc */
let keepFrom = keepIdx;
while (keepFrom > from && (lines[keepFrom - 1].trim().startsWith('*') || lines[keepFrom - 1].trim().startsWith('/**'))) keepFrom--;
/** 往下吃掉它的方法体（到下一个空行后的 `/**` 或 `private` 为止） */
let keepTo = keepIdx;
while (keepTo < endIdx - 1 && !/^\s{2}\/\*\*|^\s{2}private /.test(lines[keepTo + 1])) keepTo++;

const seg1 = lines.slice(from, keepFrom);
const seg2 = lines.slice(keepTo + 1, endIdx);
const removed = [...seg1, ...seg2];
console.log(`保留 onChallenge53（第 ${keepFrom + 1} ~ ${keepTo + 1} 行）`);
console.log(`将删除两段：第 ${from + 1}~${keepFrom} 行 + 第 ${keepTo + 2}~${endIdx} 行（共 ${removed.length} 行）`);
console.log('  首行:', seg1[0]);
console.log('  末行:', [...seg2].reverse().find((x) => x.trim()));

/** 安全检查：段内不能有接口/字段定义 */
const bad = removed.filter((l) => /^(export |const |interface |  boss\?:)/.test(l));
if (bad.length) {
  console.error('⚠️ 段内有顶层定义，中止:\n' + bad.join('\n'));
  process.exit(1);
}
/** 安全检查：段内的方法删掉后，文件其余部分不能再引用 */
const restText = [
  ...lines.slice(0, from),
  ...lines.slice(keepFrom, keepTo + 1),
  ...lines.slice(endIdx),
].join('\n');
const methods = [...removed.join('\n').matchAll(/private (\w+)\(/g)].map((m) => m[1]);
for (const m of methods) {
  if (new RegExp(`this\\.${m}\\(`).test(restText)) {
    console.error(`⚠️ 方法 ${m} 在别处仍被调用，中止`);
    process.exit(1);
  }
}
console.log(`  段内方法（${methods.length} 个）: ${methods.join(' ')}`);
console.log('  ✓ 其余部分没有引用它们');

const out = [
  ...lines.slice(0, from),
  ...lines.slice(keepFrom, keepTo + 1),
  ...lines.slice(endIdx),
].join('\n');
fs.writeFileSync(p, out);
console.log(`\n✅ 已删除，guild.ts 现在 ${out.split('\n').length} 行`);
