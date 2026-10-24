#!/usr/bin/env node
/** 从各 APK 的 JS/manifest 里挖出版本号 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const dir = path.join(ROOT, 'build', '_scan');

for (const d of fs.readdirSync(dir)) {
  const full = path.join(dir, d);
  if (!fs.statSync(full).isDirectory()) continue;
  const files = fs.readdirSync(full);
  const js = files.find((f) => f.endsWith('.js'));
  const mf = files.find((f) => /manifest/i.test(f));
  console.log(`\n========== ${d} ==========`);
  if (mf) {
    try {
      const j = JSON.parse(fs.readFileSync(path.join(full, mf), 'utf8'));
      console.log(`  manifest 顶层键: ${Object.keys(j).join(' ')}`);
      for (const k of ['version', 'ver', 'gameVersion', 'resVersion']) {
        if (j[k] !== undefined) console.log(`  manifest.${k} = ${JSON.stringify(j[k])}`);
      }
    } catch { /* ignore */ }
  }
  if (!js) continue;
  const s = fs.readFileSync(path.join(full, js), 'utf8');
  /** 常见版本号出现形式 */
  const pats = [
    /version["']?\s*[:=]\s*["']([\d.]+)["']/g,
    /"ver(?:sion)?"\s*:\s*"([\d.]+)"/g,
    /\bv?(\d+\.\d+\.\d+)\b/g,
  ];
  const found = new Map();
  for (const p of pats) {
    let m;
    let n = 0;
    while ((m = p.exec(s)) !== null && n < 6) {
      n++;
      found.set(m[1], (found.get(m[1]) ?? 0) + 1);
    }
  }
  /** 过滤掉明显不像版本号的（如 111.111.111） */
  const list = [...found.entries()]
    .filter(([v]) => {
      const [a, b, c] = v.split('.').map(Number);
      return a >= 1 && a <= 3 && b <= 99 && c <= 999;
    })
    .sort((x, y) => y[1] - x[1])
    .slice(0, 5);
  console.log('  疑似版本号: ' + (list.map(([v, n]) => `${v}(×${n})`).join(' ') || '(没找到)'));
  /** 协议表范围 */
  const codes = new Set();
  for (const m of s.matchAll(/\b(\d{4,5}):\[\{name:"/g)) codes.add(Number(m[1]));
  const sorted = [...codes].sort((a, b) => a - b);
  console.log(`  协议条目 ${sorted.length}  范围 ${sorted[0]} ~ ${sorted[sorted.length - 1]}`);
  /** 按万位分段统计 */
  const seg = new Map();
  for (const c of sorted) {
    const k = Math.floor(c / 1000) * 1000;
    seg.set(k, (seg.get(k) ?? 0) + 1);
  }
  console.log('  分段: ' + [...seg.entries()].sort((a, b) => a[0] - b[0]).map(([k, n]) => `${k}:${n}`).join(' '));
}
