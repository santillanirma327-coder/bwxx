/**
 * DEX 字符串提取 —— 不依赖 baksmali/dexdump，直接解析 DEX 的 string_ids 表。
 *
 *   node tools/dex_strings.js <classes.dex> [过滤关键字]
 *
 * 用途: 定位原生层硬编码的 URL / 配置键，并确认字符串在文件中的字节偏移
 *      （原位等长替换 DEX 字符串需要精确偏移）。
 */
const fs = require('fs');

function readUleb128(buf, p) {
  let result = 0;
  let shift = 0;
  let pos = p;
  for (;;) {
    const b = buf[pos++];
    result |= (b & 0x7f) << shift;
    if ((b & 0x80) === 0) break;
    shift += 7;
  }
  return { value: result >>> 0, next: pos };
}

function parseDex(buf) {
  const magic = buf.toString('ascii', 0, 4);
  if (magic !== 'dex\n') throw new Error('不是 DEX 文件: ' + magic);
  const stringIdsSize = buf.readUInt32LE(0x38);
  const stringIdsOff = buf.readUInt32LE(0x3c);
  const strings = [];
  for (let i = 0; i < stringIdsSize; i++) {
    const dataOff = buf.readUInt32LE(stringIdsOff + i * 4);
    const { value: utf16Len, next } = readUleb128(buf, dataOff);
    // MUTF-8: 以 0x00 结尾
    let end = next;
    while (buf[end] !== 0) end++;
    const raw = buf.subarray(next, end);
    strings.push({
      index: i,
      offset: dataOff,
      dataOffset: next,
      byteLen: end - next,
      totalLen: end - dataOff + 1,
      utf16Len,
      raw,
      text: raw.toString('utf8'),
    });
  }
  return { strings, stringIdsSize, stringIdsOff };
}

const [file, filter] = process.argv.slice(2);
if (!file) {
  console.error('用法: node tools/dex_strings.js <classes.dex> [过滤关键字]');
  process.exit(1);
}
const buf = fs.readFileSync(file);
const { strings } = parseDex(buf);
console.log(`DEX: ${file}  字符串总数 ${strings.length}`);
if (filter) {
  const re = new RegExp(filter, 'i');
  const hits = strings.filter((s) => re.test(s.text) && /^[\x20-\x7e]+$/.test(s.text));
  console.log(`匹配 /${filter}/i 的可打印字符串: ${hits.length}\n`);
  for (const s of hits) {
    console.log(`  idx=${String(s.index).padStart(6)} off=0x${s.offset.toString(16)} byteLen=${String(s.byteLen).padStart(4)} u16=${String(s.utf16Len).padStart(4)}  ${s.text}`);
  }
} else {
  for (const s of strings) if (/^[\x20-\x7e]+$/.test(s.text)) console.log(s.text);
}
