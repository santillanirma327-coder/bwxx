#!/usr/bin/env node
/** 在客户端资源里找「总伤害」这个文本（定位它是哪个 UI 的组件） */
'use strict';
const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname, '..');
const dirs = [
  path.join(root, 'server', 'data', 'client_patch'),
  path.join(root, 'apk_src', 'assets', 'game', 'resource'),
];
const needle = process.argv[2] || '总伤害';
let hits = 0;
let scanned = 0;
function walk(dir, depth) {
  if (depth > 3) return;
  let ents;
  try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of ents) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { walk(p, depth + 1); continue; }
    if (!/\.(json|exml|fnt|txt)$/i.test(e.name)) continue;
    scanned++;
    let txt;
    try { txt = fs.readFileSync(p, 'utf8'); } catch { continue; }
    if (txt.includes(needle)) {
      hits++;
      console.log(`命中: ${p.replace(root + '\\', '')}`);
      const i = txt.indexOf(needle);
      console.log('   ...' + txt.slice(Math.max(0, i - 200), i + 120).replace(/\s+/g, ' ') + '...');
      if (hits >= 12) return;
    }
  }
}
for (const d of dirs) if (fs.existsSync(d)) walk(d, 0);
console.log(`\n扫描 ${scanned} 个文件，命中 ${hits} 个`);
