#!/usr/bin/env node
/**
 * 为各模块注册「系统状态自动推送」。
 *
 * 每处改动：
 *   1. import 加上 `registerSystemPush, markSystemDirty`
 *   2. `register(reg)` 开头插入 `registerSystemPush('<key>', ...)`
 *   3. 在每个 `player.markDirty('<key>')` 后面补 `markSystemDirty(player, '<key>')`
 *
 * 用法: node tools/register_pushers.js [--apply]
 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const DIR = path.join(ROOT, 'server/src/game/modules');
const APPLY = process.argv.includes('--apply');

/**
 * module 文件 -> { key, regExpr }
 *   key     = markDirty 用的键（也是系统名）
 *   regExpr = 注入到 register() 里的注册代码
 */
const PLAN = [
  { file: 'tactics.ts', key: 'tactics', reg: "registerSystemPush('tactics', (session) => this.pushList(qctx(session)));" },
  { file: 'artifact.ts', key: 'artifact', reg: "registerSystemPush('artifact', (session) => this.pushInfo(qctx(session)));" },
  { file: 'arena.ts', key: 'arena', reg: "registerSystemPush('arena', (session) => this.pushInfo(qctx(session)));" },
  { file: 'dailyTask.ts', key: 'dailyTask', reg: "registerSystemPush('dailyTask', (session) => this.pushInfo(qctx(session)));" },
  { file: 'achieve.ts', key: 'achieve', reg: "registerSystemPush('achieve', (session) => this.pushList(qctx(session)));" },
  { file: 'title.ts', key: 'title', reg: "registerSystemPush('title', (session) => this.pushList(qctx(session)));" },
  { file: 'look.ts', key: 'look', reg: "registerSystemPush('look', (session) => this.pushAll(qctx(session)));" },
  { file: 'recharge.ts', key: 'recharge', reg: "registerSystemPush('recharge', (session) => this.pushInfo(qctx(session)));" },
  { file: 'travel.ts', key: 'travel', reg: '' },
  { file: 'olGift.ts', key: 'olGift', reg: '' },
  { file: 'hangup.ts', key: 'hangup', reg: "registerSystemPush('hangup', (session) => this.pushHangup(qctx(session)));" },
];

const IMP = "import { registerSystemPush, markSystemDirty, qctx } from '../services/systemSync.ts';";

const results = [];
for (const p of PLAN) {
  const file = path.join(DIR, p.file);
  if (!fs.existsSync(file)) { results.push([p.file, '文件不存在']); continue; }
  let t = fs.readFileSync(file, 'utf8');
  const before = t;
  const notes = [];

  /** 1. import */
  if (!t.includes('services/systemSync.ts')) {
    /** 插到最后一个 import 之后 */
    const lines = t.split('\n');
    let lastImport = -1;
    for (let i = 0; i < lines.length; i++) if (/^import /.test(lines[i])) lastImport = i;
    if (lastImport >= 0) {
      lines.splice(lastImport + 1, 0, IMP);
      t = lines.join('\n');
      notes.push('+import');
    }
  }

  /** 2. registerSystemPush 注入到 register(reg: ModuleRegistrar): void { 之后 */
  if (p.reg && !t.includes(`registerSystemPush('${p.key}'`)) {
    const m = /(register\(reg: ModuleRegistrar\): void \{\n)/.exec(t);
    if (m) {
      t = t.replace(m[1], `${m[1]}    ${p.reg}\n`);
      notes.push('+register');
    } else {
      notes.push('⚠️ 找不到 register(reg)');
    }
  }

  /** 3. markDirty 后面补 markSystemDirty */
  const re = new RegExp(`(\\n(\\s*)(\\w+)\\.markDirty\\('${p.key}'\\);)(?!\\n\\s*\\3\\.markSystemDirty)`, 'g');
  let n = 0;
  t = t.replace(re, (full, stmt, indent, varName) => {
    n++;
    return `${stmt}\n${indent}markSystemDirty(${varName}, '${p.key}');`;
  });
  if (n) notes.push(`+${n} markSystemDirty`);

  if (t !== before) {
    results.push([p.file, notes.join(' ')]);
    if (APPLY) fs.writeFileSync(file, t);
  } else {
    results.push([p.file, '（无变化）']);
  }
}

console.log(APPLY ? '=== 已应用 ===' : '=== 预演（加 --apply 执行）===');
for (const [f, n] of results) console.log(`  ${f.padEnd(16)} ${n}`);
