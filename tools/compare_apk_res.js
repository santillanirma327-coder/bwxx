#!/usr/bin/env node
/**
 * 对比 APK 资源清单 vs 我们的客户端资源，找出「老包有、我们没有」的文件。
 *
 * 用法: node tools/compare_apk_res.js
 *   读 build/_scan/_resources.json（各包 zip 内的 resource/ 清单）
 */
'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const ROOT = path.resolve(__dirname, '..');

function readZipEntries(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= 0 && i > buf.length - 70000; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('不是 zip');
  const count = buf.readUInt16LE(eocd + 10);
  let off = buf.readUInt32LE(eocd + 16);
  const out = [];
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(off) !== 0x02014b50) break;
    const compSize = buf.readUInt32LE(off + 20);
    const nameLen = buf.readUInt16LE(off + 28);
    const extraLen = buf.readUInt16LE(off + 30);
    const commentLen = buf.readUInt16LE(off + 32);
    const localOff = buf.readUInt32LE(off + 42);
    const name = buf.toString('utf8', off + 46, off + 46 + nameLen);
    out.push({ name, compSize, localOff });
    off += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

const apks = [
  ['apk2_10054b', 'C:/Users/21406/Downloads/霸王雄心(2).apk'],
  ['apk1_10054a', 'C:/Users/21406/Downloads/霸王雄心(1).apk'],
  ['apk4_10087', 'C:/Users/21406/Downloads/8f44a59c0c1503d073c98be5a36aa759-65716732.apk'],
];

/** 当前客户端的资源文件名集合（服务器能提供的） */
const haveNames = new Set();
const patchDir = path.join(ROOT, 'server/data/client_patch/resource');
function walk(d) {
  if (!fs.existsSync(d)) return;
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else haveNames.add(e.name);
  }
}
walk(patchDir);
console.log(`当前客户端资源文件数（client_patch）: ${haveNames.size}`);

const report = {};
for (const [tag, apk] of apks) {
  if (!fs.existsSync(apk)) { console.log(`\n${tag}: 文件不存在`); continue; }
  const buf = fs.readFileSync(apk);
  const entries = readZipEntries(buf);
  const res = entries.filter((e) => /^assets\/game\/resource\//.test(e.name));
  const names = res.map((e) => path.basename(e.name));
  const unique = [...new Set(names)];
  const missing = unique.filter((n) => !haveNames.has(n));
  report[tag] = { apk: path.basename(apk), total: res.length, unique: unique.length, missing: missing.length };
  console.log(`\n${tag} (${path.basename(apk)})`);
  console.log(`  资源条目 ${res.length}  去重后 ${unique.length}  我们缺 ${missing.length}`);
  if (missing.length > 0) {
    console.log(`  示例缺失（前 20）: ${missing.slice(0, 20).join(' ')}`);
    /** 按扩展名分组 */
    const byExt = new Map();
    for (const m of missing) {
      const ext = path.extname(m) || '(无)';
      byExt.set(ext, (byExt.get(ext) ?? 0) + 1);
    }
    console.log(`  按类型: ${[...byExt.entries()].sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}:${v}`).join(' ')}`);
  }
}
console.log('\n=== 汇总 ===');
for (const [tag, r] of Object.entries(report)) {
  console.log(`${tag.padEnd(14)} 资源 ${String(r.total).padStart(5)}  去重 ${String(r.unique).padStart(5)}  我们缺 ${r.missing}`);
}
fs.writeFileSync(path.join(ROOT, 'build/_scan/_res_diff.json'), JSON.stringify(report, null, 1));
