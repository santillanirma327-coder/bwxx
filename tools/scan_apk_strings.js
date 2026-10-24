/**
 * 全包字符串扫描 —— 在所有条目（解压后）里查找关键字，定位原生层的配置来源。
 *
 *   node tools/scan_apk_strings.js <APK> <关键字1> [关键字2] ...
 */
const fs = require('fs');
const zlib = require('zlib');
const { readZip, readEntryData } = require('./apk_repack.js');

const [apk, ...keywords] = process.argv.slice(2);
if (!apk || keywords.length === 0) {
  console.error('用法: node tools/scan_apk_strings.js <APK> <关键字...>');
  process.exit(1);
}

const buf = fs.readFileSync(apk);
const { entries } = readZip(buf);
console.log(`扫描 ${apk}  共 ${entries.length} 个条目，关键字: ${keywords.join(', ')}\n`);

const needles = keywords.map((k) => ({ k, b: Buffer.from(k, 'utf8') }));
let hits = 0;

for (const e of entries) {
  if (e.uncompSize === 0) continue;
  // 跳过体积巨大的纯资源，除非关键字可能在其中
  let data;
  try {
    const { raw } = readEntryData(buf, e);
    data = e.method === 0 ? raw : zlib.inflateRawSync(raw);
  } catch {
    continue;
  }
  const found = [];
  for (const { k, b } of needles) {
    let idx = data.indexOf(b);
    if (idx >= 0) {
      const snippets = [];
      let count = 0;
      while (idx >= 0 && count < 3) {
        const s = Math.max(0, idx - 80);
        const seg = data.subarray(s, Math.min(data.length, idx + k.length + 80));
        snippets.push(seg.toString('utf8').replace(/[^\x20-\x7e\u4e00-\u9fa5]/g, '.'));
        idx = data.indexOf(b, idx + 1);
        count++;
      }
      // 统计总数
      let total = 0;
      let p = data.indexOf(b);
      while (p >= 0) {
        total++;
        p = data.indexOf(b, p + 1);
      }
      found.push({ k, total, snippets });
    }
  }
  if (found.length > 0) {
    hits++;
    console.log(`■ ${e.name}  (${e.uncompSize} B, method=${e.method})`);
    for (const f of found) {
      console.log(`    命中 "${f.k}" x${f.total}`);
      for (const s of f.snippets) console.log(`      ...${s}...`);
    }
  }
}
if (hits === 0) console.log('没有命中。');
else console.log(`\n共 ${hits} 个条目命中。`);
