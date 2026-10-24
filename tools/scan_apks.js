#!/usr/bin/env node
/**
 * 扫描多个 APK：提取 JS bundle、版本号、协议版本，跟我们的对比。
 *
 * 用法: node tools/scan_apks.js <apk1> <apk2> ...
 *
 * APK 是 zip：只读中央目录找到 assets/game/js/main*.js 与 manifest.json，解压到 build/_scan/<短名>/
 */
'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const ROOT = path.resolve(__dirname, '..');

/** 极简 zip 读取：走 End of Central Directory -> Central Directory -> Local Header */
function readZipEntries(buf) {
  /** 找 EOCD（0x06054b50），从尾部往前扫 */
  let eocd = -1;
  for (let i = buf.length - 22; i >= 0 && i > buf.length - 70000; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('找不到 EOCD（不是 zip？）');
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
  if (buf.readUInt32LE(lo) !== 0x04034b50) throw new Error('local header 异常');
  const nameLen = buf.readUInt16LE(lo + 26);
  const extraLen = buf.readUInt16LE(lo + 28);
  const dataOff = lo + 30 + nameLen + extraLen;
  const raw = buf.subarray(dataOff, dataOff + entry.compSize);
  if (entry.method === 0) return raw;
  if (entry.method === 8) return zlib.inflateRawSync(raw);
  throw new Error('不支持的压缩方式 ' + entry.method);
}

const apks = process.argv.slice(2);
if (apks.length === 0) {
  console.error('用法: node tools/scan_apks.js <apk...>');
  process.exit(1);
}

const outDir = path.join(ROOT, 'build', '_scan');
fs.mkdirSync(outDir, { recursive: true });

const rows = [];
for (const apk of apks) {
  const short = path.basename(apk).replace(/\.apk$/i, '').replace(/[^\w\u4e00-\u9fff()-]/g, '_').slice(0, 40);
  console.log(`\n========== ${path.basename(apk)} ==========`);
  let info = { apk: path.basename(apk), short };
  try {
    const buf = fs.readFileSync(apk);
    const entries = readZipEntries(buf);
    console.log(`  条目数 ${entries.length}`);

    /** JS bundle（可能有多个，取最大的那个 main） */
    const jsEntries = entries.filter((e) => /assets\/game\/js\/main.*\.js$/.test(e.name));
    const manifestEntries = entries.filter((e) => /assets\/game\/(manifest|version)\.json$/i.test(e.name));
    console.log(`  JS bundle: ${jsEntries.map((e) => e.name).join(', ') || '(无)'}`);
    console.log(`  manifest/version: ${manifestEntries.map((e) => e.name).join(', ') || '(无)'}`);

    const dir = path.join(outDir, short);
    fs.mkdirSync(dir, { recursive: true });
    let jsText = null;
    for (const e of jsEntries) {
      const data = extract(buf, e);
      const f = path.join(dir, path.basename(e.name));
      fs.writeFileSync(f, data);
      if (!jsText || data.length > jsText.length) jsText = data.toString('utf8');
      console.log(`    解出 ${path.basename(e.name)}: ${(data.length / 1024 / 1024).toFixed(2)} MB`);
    }
    for (const e of manifestEntries) {
      const data = extract(buf, e);
      fs.writeFileSync(path.join(dir, path.basename(e.name)), data);
      const txt = data.toString('utf8');
      console.log(`    ${path.basename(e.name)}: ${txt.slice(0, 200).replace(/\s+/g, ' ')}`);
      const vm = /"version"\s*:\s*"([^"]+)"/.exec(txt);
      if (vm) info.version = vm[1];
    }
    if (jsText) {
      /** 从 bundle 里抓版本号与协议表大小 */
      const v1 = /version\s*[:=]\s*["'](\d+\.\d+\.\d+)["']/.exec(jsText);
      if (v1 && !info.version) info.version = v1[1];
      /** 协议表条目数：形如 1234:[{name:"... 出现次数 */
      const protoHits = (jsText.match(/\b(\d{4,5}):\[\{name:"/g) ?? []).length;
      info.protoCount = protoHits;
      info.jsSize = (jsText.length / 1024 / 1024).toFixed(2);
      console.log(`    版本=${info.version ?? '?'}  协议表条目=${protoHits}  JS=${info.jsSize}MB`);
    }
    info.dir = path.relative(ROOT, dir);
    rows.push(info);
  } catch (e) {
    console.log(`  ❌ 失败: ${e.message}`);
    rows.push(info);
  }
}

console.log('\n\n========== 汇总 ==========');
console.log('APK'.padEnd(46) + '版本'.padEnd(12) + '协议条目'.padEnd(10) + 'JS(MB)');
for (const r of rows) {
  console.log(
    String(r.apk).slice(0, 44).padEnd(46) + String(r.version ?? '?').padEnd(12) + String(r.protoCount ?? '?').padEnd(10) + String(r.jsSize ?? '?')
  );
}
fs.writeFileSync(path.join(outDir, '_summary.json'), JSON.stringify(rows, null, 1));
console.log(`\n结果已存 ${path.relative(ROOT, path.join(outDir, '_summary.json'))}`);
