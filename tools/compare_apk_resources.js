#!/usr/bin/env node
/**
 * 对比 APK 自带资源 与 我们 CDN 资源的 hash，找出：
 *   1. APK 里有、但客户端请求时缺失的（可以补上）
 *   2. 两边都有的（可用于校验）
 */
'use strict';
const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname, '..');
const APK = path.join(root, 'build/_apk_game_assets');
const CDN = path.join(root, 'apk_src/assets/game/resource');

function listHashes(dir) {
  const out = new Map();
  if (!fs.existsSync(dir)) return out;
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else {
        const m = e.name.match(/^([0-9a-f]{8})\.(\w+)$/);
        if (m) out.set(m[1] + '.' + m[2], p);
      }
    }
  };
  walk(dir);
  return out;
}

const apk = listHashes(APK);
const cdn = listHashes(CDN);
console.log(`APK 资源 hash: ${apk.size} 个`);
console.log(`CDN 资源 hash: ${cdn.size} 个`);
const onlyApk = [...apk.keys()].filter((k) => !cdn.has(k));
const both = [...apk.keys()].filter((k) => cdn.has(k));
console.log(`仅 APK 有: ${onlyApk.length} 个   两边都有: ${both.length} 个`);
console.log('\n仅 APK 有的前 20 个（扩展名分布）:');
const ext = new Map();
for (const k of onlyApk) {
  const e = k.split('.')[1];
  ext.set(e, (ext.get(e) ?? 0) + 1);
}
for (const [e, n] of [...ext.entries()].sort((a, b) => b[1] - a[1])) console.log(`  .${e}: ${n} 个`);
