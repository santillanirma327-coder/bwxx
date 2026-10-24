/**
 * DEX 字符串原位等长替换。
 *
 *   node tools/patch_dex_urls.js <输入dex> <输出dex> <替换映射.json>
 *   映射文件: { "原字符串": "新字符串", ... }   —— 新串字节长度必须与原串完全一致
 *
 * 为什么必须等长:
 *   DEX 的 string_ids 是「偏移表 -> string_data_item{ uleb128 utf16长度, MUTF-8字节, 0x00 }」。
 *   原位替换只要字节长度和 utf16 长度都不变，uleb128 前缀就不用动，所有偏移保持有效，
 *   不需要重建 DEX（没有 baksmali/smali 也能改）。
 */
const fs = require('fs');
const crypto = require('crypto');

/** Adler-32（DEX 头部校验和用的就是它） */
function adler32(buf) {
  const MOD = 65521;
  let a = 1;
  let b = 0;
  for (let i = 0; i < buf.length; i++) {
    a += buf[i];
    b += a;
    // 每 4096 字节取一次模，兼顾速度与精度
    if ((i & 0xfff) === 0xfff) {
      a %= MOD;
      b %= MOD;
    }
  }
  a %= MOD;
  b %= MOD;
  return ((b << 16) | a) >>> 0;
}

/**
 * 重算 DEX 头部（改过字节后必须做，否则 ART 校验失败）:
 *   [8..11]  checksum  = Adler-32( 从第 12 字节到文件尾 )
 *   [12..31] signature = SHA-1  ( 从第 32 字节到文件尾 )
 */
function fixDexHeader(buf) {
  const sig = crypto.createHash('sha1').update(buf.subarray(32)).digest();
  sig.copy(buf, 12);
  const sum = adler32(buf.subarray(12));
  buf.writeUInt32LE(sum, 8);
  return buf;
}

/** 校验 DEX 头部是否自洽 */
function verifyDexHeader(buf) {
  const sig = crypto.createHash('sha1').update(buf.subarray(32)).digest();
  const storedSig = buf.subarray(12, 32);
  const sum = adler32(buf.subarray(12));
  const storedSum = buf.readUInt32LE(8);
  return {
    signatureOk: sig.equals(storedSig),
    checksumOk: sum === storedSum,
    fileSizeOk: buf.readUInt32LE(32) === buf.length,
    expectedChecksum: sum,
    storedChecksum: storedSum,
  };
}

function readUleb128(b, p) {
  let result = 0;
  let shift = 0;
  let pos = p;
  for (;;) {
    const byte = b[pos++];
    result |= (byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) break;
    shift += 7;
  }
  return { value: result >>> 0, next: pos };
}

/** 列出 DEX 中所有字符串（含偏移信息） */
function listDexStrings(buf) {
  const out = [];
  const stringIdsSize = buf.readUInt32LE(0x38);
  const stringIdsOff = buf.readUInt32LE(0x3c);
  for (let i = 0; i < stringIdsSize; i++) {
    const dataOff = buf.readUInt32LE(stringIdsOff + i * 4);
    const { value: utf16Len, next } = readUleb128(buf, dataOff);
    let end = next;
    while (buf[end] !== 0) end++;
    out.push({ index: i, offset: dataOff, dataOffset: next, byteLen: end - next, utf16Len, text: buf.toString('utf8', next, end) });
  }
  return out;
}

/**
 * 原位等长替换 DEX 字符串。
 * @returns {{buf: Buffer, patched: number, missing: string[]}}
 */
function patchDex(buf, map) {
  if (buf.toString('ascii', 0, 4) !== 'dex\n') throw new Error('不是 DEX 文件');
  let patched = 0;
  const done = new Set();
  for (const s of listDexStrings(buf)) {
    if (!Object.prototype.hasOwnProperty.call(map, s.text)) continue;
    const replacement = map[s.text];
    const repBuf = Buffer.from(replacement, 'utf8');
    if (repBuf.length !== s.byteLen) {
      throw new Error(`DEX 字符串长度不匹配（必须等长）:\n  原(${s.byteLen}B): ${s.text}\n  新(${repBuf.length}B): ${replacement}`);
    }
    if ([...replacement].length !== s.utf16Len) {
      throw new Error(`DEX utf16 长度不匹配: 原 ${s.utf16Len} vs 新 ${[...replacement].length}`);
    }
    repBuf.copy(buf, s.dataOffset);
    patched++;
    done.add(s.text);
  }
  return { buf: fixDexHeader(buf), patched, missing: Object.keys(map).filter((k) => !done.has(k)) };
}

module.exports = { patchDex, listDexStrings, fixDexHeader, verifyDexHeader, adler32 };

if (require.main === module) {
  const [inFile, outFile, mapFile] = process.argv.slice(2);
  if (!inFile || !outFile || !mapFile) {
    console.error('用法: node tools/patch_dex_urls.js <输入dex> <输出dex> <映射.json>');
    process.exit(1);
  }
  const map = JSON.parse(fs.readFileSync(mapFile, 'utf8'));
  const buf = Buffer.from(fs.readFileSync(inFile));
  const r = patchDex(buf, map);
  fs.writeFileSync(outFile, r.buf);
  console.log(`DEX 替换 ${r.patched} 处 -> ${outFile} (${r.buf.length} B，长度未变)`);
  for (const m of r.missing) console.log(`  ⚠ 未找到: ${m}`);
}

