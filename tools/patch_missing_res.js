#!/usr/bin/env node
/**
 * 从老 APK 里补齐「客户端请求但服务端缺失」的资源。
 *
 * 1. 从 server.log + server.log.bak 里抓所有 `缺失资源用占位内容代替` 的文件名
 * 2. 在三个老 APK 的 resource/ 里找同名文件
 * 3. 找到的复制到 server/data/client_patch/resource/...（保持目录结构）
 *
 * 用法: node tools/patch_missing_res.js [--apply]
 */
'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const ROOT = path.resolve(__dirname, '..');
const APPLY = process.argv.includes('--apply');

/* ---------------- zip 读取 ---------------- */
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
    const method = buf.readUInt16LE(off + 10);
    const compSize = buf.readUInt32LE(off + 20);
    const nameLen = buf.readUInt16LE(off + 28);
    const extraLen = buf.readUInt16LE(off + 30);
    const commentLen = buf.readUInt16LE(off + 32);
    const localOff = buf.readUInt32LE(off + 42);
    const name = buf.toString('utf8', off + 46, off + 46 + nameLen);
    out.push({ name, method, compSize, localOff });
    off += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}
function extract(buf, entry) {
  const lo = entry.localOff;
  const nameLen = buf.readUInt16LE(lo + 26);
  const extraLen = buf.readUInt16LE(lo + 28);
  const dataOff = lo + 30 + nameLen + extraLen;
  const raw = buf.subarray(dataOff, dataOff + entry.compSize);
  if (entry.method === 0) return Buffer.from(raw);
  if (entry.method === 8) return zlib.inflateRawSync(raw);
  throw new Error('压缩方式 ' + entry.method);
}

/* ---------------- 1. 抓缺失列表 ---------------- */
const wanted = new Set();
for (const f of ['server.log', 'server.log.bak']) {
  const p = path.join(ROOT, 'server/logs', f);
  if (!fs.existsSync(p)) continue;
  const t = fs.readFileSync(p, 'utf8');
  const re = /缺失资源用占位内容代替\(\d+ 个\): (\S+)/g;
  let m;
  while ((m = re.exec(t)) !== null) wanted.add(m[1].replace(/\\/g, '/'));
}
console.log(`客户端请求但缺失的资源: ${wanted.size} 个`);

/* ---------------- 2. 建立 APK 内资源索引 ---------------- */
const APKS = [
  ['apk4_10087', 'C:/Users/21406/Downloads/8f44a59c0c1503d073c98be5a36aa759-65716732.apk'],
  ['apk1_10054a', 'C:/Users/21406/Downloads/霸王雄心(1).apk'],
  ['apk2_10054b', 'C:/Users/21406/Downloads/霸王雄心(2).apk'],
];
/** 目标文件名（含扩展名）-> {apk, entry} */
const index = new Map();
const bufs = new Map();
for (const [tag, apk] of APKS) {
  if (!fs.existsSync(apk)) continue;
  const buf = fs.readFileSync(apk);
  bufs.set(tag, buf);
  for (const e of readZipEntries(buf)) {
    if (!/^assets\/game\/resource\//.test(e.name)) continue;
    const key = path.basename(e.name);
    /** 先来的优先（1.00.87 排第一，最接近我们） */
    if (!index.has(key)) index.set(key, { tag, entry: e });
  }
}
console.log(`APK 资源索引: ${index.size} 个文件名`);

/* ---------------- 3. 匹配并复制 ---------------- */
const hit = [];
const miss = [];
for (const w of wanted) {
  const key = path.basename(w);
  const found = index.get(key);
  if (found) hit.push({ w, key, ...found });
  else miss.push(w);
}
console.log(`\n能在老包里找到: ${hit.length} 个`);
console.log(`老包也没有:     ${miss.length} 个`);
if (miss.length) console.log(`  缺失示例: ${miss.slice(0, 15).map((x) => path.basename(x)).join(' ')}`);

if (!APPLY) {
  console.log('\n（预演，未写入。加 --apply 执行）');
  console.log('可补的文件（前 25）:');
  for (const h of hit.slice(0, 25)) console.log(`  [${h.tag}] ${h.w}`);
  process.exit(0);
}

let copied = 0;
for (const h of hit) {
  const buf = bufs.get(h.tag);
  const data = extract(buf, h.entry);
  /** 目标：server/data/client_patch/<原路径> */
  const dest = path.join(ROOT, 'server/data/client_patch', h.w.replace(/^resource\//, 'resource/'));
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, data);
  copied++;
}
console.log(`\n✅ 已补 ${copied} 个资源到 server/data/client_patch/`);
