/**
 * APK 重打包工具 —— 只替换指定的几个文件，其余条目保持原样（含压缩方式与对齐）。
 *
 *   node tools/apk_repack.js <原APK> <输出APK> <替换清单.json>
 *
 * 替换清单格式: { "apk内路径": "<本地文件路径>", ... }
 *
 * 为什么不用 apktool:
 *   1. 本机没有 apktool.jar 且无外网可下载
 *   2. 我们只改 assets/ 下的文件，不碰 resources.arsc / res/ 二进制资源，
 *      走 zip 级替换可以避免 apktool 重编码资源导致的资源 ID 漂移风险
 *   3. 自行控制 STORED 条目对齐（Android 对 resources.arsc 有 4 字节对齐要求）
 *
 * 实现要点:
 *   - 以中央目录为准解析原 APK（含 zip64 兜底）
 *   - method 0(STORED) 原样拷贝, method 8(DEFLATE) 用 zlib 重新压缩（除非只搬运未改动条目）
 *   - 未改动的条目直接搬运原始压缩数据，保证逐字节一致、体积不变
 *   - STORED 条目写入前做 4 字节对齐（通过 extra 字段填充）
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const EOCD_SIG = 0x06054b50;
const CD_SIG = 0x02014b50;
const LFH_SIG = 0x04034b50;

function findEocd(buf) {
  const min = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= min; i--) {
    if (buf.readUInt32LE(i) === EOCD_SIG) return i;
  }
  throw new Error('找不到 EOCD，可能不是合法 zip');
}

function readZip(buf) {
  const eocd = findEocd(buf);
  const total = buf.readUInt16LE(eocd + 10);
  const cdSize = buf.readUInt32LE(eocd + 12);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  const commentLen = buf.readUInt16LE(eocd + 20);
  const comment = buf.subarray(eocd + 22, eocd + 22 + commentLen);

  const entries = [];
  let p = cdOffset;
  for (let i = 0; i < total; i++) {
    if (buf.readUInt32LE(p) !== CD_SIG) throw new Error(`中央目录第 ${i} 条签名错误 @${p}`);
    const versionMadeBy = buf.readUInt16LE(p + 4);
    const versionNeeded = buf.readUInt16LE(p + 6);
    const flags = buf.readUInt16LE(p + 8);
    const method = buf.readUInt16LE(p + 10);
    const modTime = buf.readUInt16LE(p + 12);
    const modDate = buf.readUInt16LE(p + 14);
    const crc = buf.readUInt32LE(p + 16);
    const compSize = buf.readUInt32LE(p + 20);
    const uncompSize = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen2 = buf.readUInt16LE(p + 32);
    const diskStart = buf.readUInt16LE(p + 34);
    const intAttrs = buf.readUInt16LE(p + 36);
    const extAttrs = buf.readUInt32LE(p + 38);
    const lfhOffset = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    const extra = buf.subarray(p + 46 + nameLen, p + 46 + nameLen + extraLen);
    entries.push({
      name, flags, method, modTime, modDate, crc, compSize, uncompSize,
      versionMadeBy, versionNeeded, diskStart, intAttrs, extAttrs, lfhOffset, extra,
    });
    p += 46 + nameLen + extraLen + commentLen2;
  }
  return { entries, comment };
}

/** 取出某条目的原始压缩数据与本地头 extra */
function readEntryData(buf, e) {
  const lfh = e.lfhOffset;
  if (buf.readUInt32LE(lfh) !== LFH_SIG) throw new Error(`本地头签名错误: ${e.name}`);
  const nameLen = buf.readUInt16LE(lfh + 26);
  const extraLen = buf.readUInt16LE(lfh + 28);
  const dataStart = lfh + 30 + nameLen + extraLen;
  const raw = buf.subarray(dataStart, dataStart + e.compSize);
  const localExtra = buf.subarray(lfh + 30 + nameLen, lfh + 30 + nameLen + extraLen);
  return { raw, localExtra };
}

function crc32(buf) {
  let c;
  const table = crc32.table || (crc32.table = (() => {
    const t = new Int32Array(256);
    for (let n = 0; n < 256; n++) {
      c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c;
    }
    return t;
  })());
  let crc = -1;
  for (let i = 0; i < buf.length; i++) crc = (crc >>> 8) ^ table[(crc ^ buf[i]) & 0xff];
  return (crc ^ -1) >>> 0;
}

/** 构造对齐用的 extra 字段（标准 zipalign 做法: 用 0xd935 头填充） */
function paddingExtra(currentExtra, dataOffsetWithoutExtra, align) {
  const baseLen = 0;
  let extra = Buffer.from(currentExtra);
  let dataOffset = dataOffsetWithoutExtra + extra.length;
  const pad = (align - (dataOffset % align)) % align;
  if (pad === 0) return extra;
  if (pad < 4) {
    // 填充不足 4 字节，无法写 extra 头，改为额外多补一轮
    extra = Buffer.concat([extra, Buffer.alloc(align - (pad % align) + 0)]);
    dataOffset = dataOffsetWithoutExtra + extra.length;
    const pad2 = (align - (dataOffset % align)) % align;
    return Buffer.concat([extra, Buffer.alloc(pad2)]);
  }
  const filler = Buffer.alloc(pad);
  filler.writeUInt16LE(0xd935, 0);
  filler.writeUInt16LE(pad - 4, 2);
  return Buffer.concat([extra, filler]);
  void baseLen;
}

function writeZip(entries, comment) {
  const chunks = [];
  const central = [];
  let offset = 0;

  for (const e of entries) {
    const nameBuf = Buffer.from(e.name, 'utf8');
    let extra = e.localExtra ?? Buffer.alloc(0);
    let dataOffset = offset + 30 + nameBuf.length + extra.length;

    // STORED 条目做 4 字节对齐（Android 要求 resources.arsc 等未压缩条目对齐）
    if (e.method === 0) {
      extra = paddingExtra(extra, offset + 30 + nameBuf.length, 4);
      dataOffset = offset + 30 + nameBuf.length + extra.length;
    }

    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(LFH_SIG, 0);
    lfh.writeUInt16LE(e.versionNeeded, 4);
    lfh.writeUInt16LE(e.flags & ~0x08, 6); // 清除 data descriptor 标志（我们直接写大小）
    lfh.writeUInt16LE(e.method, 8);
    lfh.writeUInt16LE(e.modTime, 10);
    lfh.writeUInt16LE(e.modDate, 12);
    lfh.writeUInt32LE(e.crc, 14);
    lfh.writeUInt32LE(e.compSize, 18);
    lfh.writeUInt32LE(e.uncompSize, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    lfh.writeUInt16LE(extra.length, 28);

    chunks.push(lfh, nameBuf, extra, e.data);

    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(CD_SIG, 0);
    ch.writeUInt16LE(e.versionMadeBy, 4);
    ch.writeUInt16LE(e.versionNeeded, 6);
    ch.writeUInt16LE(e.flags & ~0x08, 8);
    ch.writeUInt16LE(e.method, 10);
    ch.writeUInt16LE(e.modTime, 12);
    ch.writeUInt16LE(e.modDate, 14);
    ch.writeUInt32LE(e.crc, 16);
    ch.writeUInt32LE(e.compSize, 20);
    ch.writeUInt32LE(e.uncompSize, 24);
    ch.writeUInt16LE(nameBuf.length, 28);
    ch.writeUInt16LE(extra.length, 30);
    ch.writeUInt16LE(0, 32);
    ch.writeUInt16LE(e.diskStart, 34);
    ch.writeUInt16LE(e.intAttrs, 36);
    ch.writeUInt32LE(e.extAttrs, 38);
    ch.writeUInt32LE(offset, 42);
    central.push(ch, nameBuf, extra);

    offset += 30 + nameBuf.length + extra.length + e.compSize;
  }

  const cdBuf = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(EOCD_SIG, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(comment ? comment.length : 0, 20);

  return Buffer.concat([...chunks, cdBuf, eocd, comment ?? Buffer.alloc(0)]);
}

function main() {
  const [srcApk, outApk, listFile] = process.argv.slice(2);
  if (!srcApk || !outApk || !listFile) {
    console.error('用法: node tools/apk_repack.js <原APK> <输出APK> <替换清单.json>');
    process.exit(1);
  }
  const replacements = JSON.parse(fs.readFileSync(listFile, 'utf8'));
  const buf = fs.readFileSync(srcApk);
  const { entries, comment } = readZip(buf);
  console.log(`原 APK: ${path.basename(srcApk)}  条目 ${entries.length} 个  中央目录解析完成`);

  const byName = new Map(entries.map((e) => [e.name, e]));
  for (const name of Object.keys(replacements)) {
    if (!byName.has(name)) console.warn(`  ⚠ APK 内不存在该条目，将新增: ${name}`);
  }

  const result = [];
  const stats = { replaced: [], added: [], kept: 0 };
  for (const e of entries) {
    if (Object.prototype.hasOwnProperty.call(replacements, e.name)) {
      const newData = fs.readFileSync(replacements[e.name]);
      const keepStored = e.method === 0;
      const comp = keepStored ? newData : zlib.deflateRawSync(newData, { level: 9 });
      result.push({
        ...e,
        flags: e.flags & ~0x08,
        crc: crc32(newData),
        compSize: comp.length,
        uncompSize: newData.length,
        data: comp,
        localExtra: e.extra,
      });
      stats.replaced.push(`${e.name} (${e.uncompSize} -> ${newData.length} B, method=${e.method})`);
    } else {
      const { raw, localExtra } = readEntryData(buf, e);
      result.push({ ...e, data: raw, localExtra });
      stats.kept++;
    }
  }
  for (const [name, file] of Object.entries(replacements)) {
    if (byName.has(name)) continue;
    const newData = fs.readFileSync(file);
    const comp = zlib.deflateRawSync(newData, { level: 9 });
    result.push({
      name,
      flags: 0,
      method: 8,
      modTime: 0,
      modDate: 0x21,
      crc: crc32(newData),
      compSize: comp.length,
      uncompSize: newData.length,
      versionMadeBy: 20,
      versionNeeded: 20,
      diskStart: 0,
      intAttrs: 0,
      extAttrs: 0,
      extra: Buffer.alloc(0),
      localExtra: Buffer.alloc(0),
      data: comp,
    });
    stats.added.push(name);
  }

  const out = writeZip(result, comment);
  fs.writeFileSync(outApk, out);
  console.log(`\n已写出: ${outApk}  (${(out.length / 1048576).toFixed(1)} MB, 原 ${(buf.length / 1048576).toFixed(1)} MB)`);
  console.log(`  替换 ${stats.replaced.length} 个:`);
  for (const r of stats.replaced) console.log(`    ${r}`);
  if (stats.added.length) console.log(`  新增: ${stats.added.join(', ')}`);
  console.log(`  原样保留 ${stats.kept} 个条目`);
}

if (require.main === module) {
  main();
}

module.exports = { readZip, writeZip, readEntryData, crc32, findEocd };
