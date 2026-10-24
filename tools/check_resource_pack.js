/**
 * 比对资源包与客户端缺失资源。
 *   node tools/check_resource_pack.js <资源包zip> <客户端原始APK/zip>
 *
 * 输出: 资源包里有多少文件能补上客户端缺失的资源（按哈希+扩展名匹配）。
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { readZip, readEntryData } = require('./apk_repack.js');

const [packPath, apkPath] = process.argv.slice(2);
if (!packPath || !apkPath) {
  console.error('用法: node tools/check_resource_pack.js <资源包zip> <客户端包>');
  process.exit(1);
}

/* ---- 1. 客户端缺失资源清单 ---- */
const apkBuf = fs.readFileSync(apkPath);
const { entries: apkEntries } = readZip(apkBuf);
const verEntry = apkEntries.find((e) => /_version\.json$/.test(e.name));
const { raw } = readEntryData(apkBuf, verEntry);
const manifest = JSON.parse((verEntry.method === 0 ? raw : zlib.inflateRawSync(raw)).toString('utf8'));

const rel = (n) => n.replace(/^[^/]*\//, '');
const apkFiles = new Set(
  apkEntries.map((e) => path.basename(rel(e.name))) // 含扩展名
);

const missing = []; // { logical, file }
for (const [logical, hash] of Object.entries(manifest)) {
  const ext = path.extname(logical);
  const file = `${hash}${ext}`;
  if (!apkFiles.has(file)) missing.push({ logical, file });
}
console.log(`客户端清单 ${Object.keys(manifest).length} 条，APK 内含 ${Object.keys(manifest).length - missing.length} 条，缺失 ${missing.length} 条`);

/* ---- 2. 资源包内容 ---- */
const packBuf = fs.readFileSync(packPath);
const { entries: packEntries } = readZip(packBuf);
console.log(`\n资源包: ${path.basename(packPath)}  ${packEntries.length} 个条目`);

const packFiles = new Map(); // 文件名(含扩展名) -> 全路径
const packByHash = new Map(); // 哈希 -> [全路径]
for (const e of packEntries) {
  if (e.name.endsWith('/')) continue;
  const base = path.basename(e.name);
  packFiles.set(base, e.name);
  const hash = base.replace(/\.[^.]+$/, '');
  if (!packByHash.has(hash)) packByHash.set(hash, []);
  packByHash.get(hash).push(e.name);
}

/* ---- 3. 命中统计 ---- */
const hitExact = []; // 文件名完全一致
const hitExtDiff = []; // 哈希一致但扩展名不同
const missAll = [];
for (const m of missing) {
  if (packFiles.has(m.file)) {
    hitExact.push({ ...m, pack: packFiles.get(m.file) });
    continue;
  }
  const hash = m.file.replace(/\.[^.]+$/, '');
  const cand = packByHash.get(hash);
  if (cand && cand.length) {
    hitExtDiff.push({ ...m, pack: cand[0], packName: path.basename(cand[0]) });
  } else {
    missAll.push(m);
  }
}

console.log(`\n===== 比对结果 =====`);
console.log(`  文件名完全匹配:   ${hitExact.length}`);
console.log(`  哈希匹配(扩展名不同): ${hitExtDiff.length}`);
console.log(`  仍缺失:           ${missAll.length}`);

if (hitExtDiff.length) {
  console.log('\n  哈希匹配但扩展名不同的样例（前 8 条）:');
  for (const h of hitExtDiff.slice(0, 8)) {
    console.log(`    清单要 ${h.file}  <- 资源包有 ${h.packName}`);
  }
}

const covered = hitExact.length + hitExtDiff.length;
console.log(`\n  可补上 ${covered} / ${missing.length} 条缺失资源（${((covered / missing.length) * 100).toFixed(1)}%）`);

// 关键的 map 资源
const mapMiss = missing.filter((m) => /^map\//.test(m.logical));
const mapCovered = [...hitExact, ...hitExtDiff].filter((h) => /^map\//.test(h.logical));
console.log(`  地图资源: 缺 ${mapMiss.length}，可补 ${mapCovered.length}`);

if (missAll.length) {
  const byExt = {};
  for (const m of missAll) {
    const e = path.extname(m.logical) || '(无)';
    byExt[e] = (byExt[e] || 0) + 1;
  }
  console.log('  仍缺失按扩展名:', JSON.stringify(Object.fromEntries(Object.entries(byExt).sort((a, b) => b[1] - a[1]))));
}
