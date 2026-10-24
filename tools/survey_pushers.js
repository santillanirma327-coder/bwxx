#!/usr/bin/env node
/** 盘点各模块可用的「全量推送」函数 + markDirty('X') 调用点 */
'use strict';
const fs = require('fs');
const path = require('path');
const dir = path.resolve(__dirname, '..', 'server/src/game/modules');

const MODULES = ['hero', 'formation', 'artifact', 'tactics', 'recruit', 'adv', 'dungeon', 'arena', 'shop', 'dailyTask', 'achieve', 'travel', 'title', 'look', 'mail', 'olGift', 'recharge', 'rankWorship', 'hangup', 'boss', 'guild'];

for (const m of MODULES) {
  const p = path.join(dir, `${m}.ts`);
  if (!fs.existsSync(p)) { console.log(`${m.padEnd(14)} (无此文件)`); continue; }
  const t = fs.readFileSync(p, 'utf8');
  /** 候选推送函数：名字像 push/open/refresh 且参数含 session */
  const fns = [...t.matchAll(/(?:private |export function |)(push\w+|onEnter)\s*\(\s*(session|ctx)\s*:\s*(\w+)/g)].map((x) => `${x[1]}(${x[2]})`);
  /** 模块名（markDirty 用的键） */
  const dirty = [...new Set([...t.matchAll(/markDirty\('(\w+)'\)/g)].map((x) => x[1]))];
  /** 已经注册过 systemPush 吗 */
  const hasReg = /registerSystemPush\(/.test(t);
  console.log(`${m.padEnd(14)} markDirty=[${dirty.join(',')}]${hasReg ? '  ★已注册' : ''}`);
  if (fns.length) console.log(`${''.padEnd(14)} 推送候选: ${fns.join('  ')}`);
}
