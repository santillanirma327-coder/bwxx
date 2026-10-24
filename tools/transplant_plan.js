/**
 * 计算资源移植计划：按**逻辑名**把 泛游三国 的资源映射到我们缺失的文件上。
 *
 *   node tools/transplant_plan.js
 *
 * 背景:
 *   两个游戏是同一套引擎/代码，但构建不同 -> 同一逻辑资源的哈希文件名不同，
 *   所以不能按文件名匹配，必须按逻辑名（如 "map/103.jmap"）匹配。
 *
 *   我们的清单: 1_01.92_version.json   (逻辑名 -> 我们的哈希)
 *   它们的清单: 1_01.221_version.json  (逻辑名 -> 它们的哈希)  [已存 build/_their_version.json]
 *   它们的资源: https://sanguobwcdn.h5gamecdn.club/sanguobw/gujian/resource/assets/<它们的哈希><ext>
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { readZip, readEntryData } = require('./apk_repack.js');

const WS = path.resolve(__dirname, '..');
const OUR_APK = (process.env.BWXX_APK_PATH || path.resolve(__dirname, '../local-input/霸王雄心_1.01.92.zip'));
const THEIR_MANIFEST = path.join(WS, 'build', '_their_version.json');
const PLAN_OUT = path.join(WS, 'build', 'transplant_plan.json');

/* ---- 我们的清单 ---- */
const apkBuf = fs.readFileSync(OUR_APK);
const { entries } = readZip(apkBuf);
const verEntry = entries.find((e) => /_version[.]json$/.test(e.name));
if (!verEntry) throw new Error('找不到我们的资源清单');
const { raw } = readEntryData(apkBuf, verEntry);
const ours = JSON.parse((verEntry.method === 0 ? raw : zlib.inflateRawSync(raw)).toString('utf8'));

/* ---- 我们 APK 里已有的文件名 ---- */
const apkNames = new Set(entries.map((e) => path.basename(e.name.replace(/^[^/]*\//, ''))));

/* ---- 缺失集合 ---- */
const missing = [];
for (const [logical, hash] of Object.entries(ours)) {
  const ext = path.extname(logical);
  const file = `${hash}${ext}`;
  if (!apkNames.has(file)) missing.push({ logical, file, ext });
}

/* ---- 它们的清单 ---- */
const theirs = JSON.parse(fs.readFileSync(THEIR_MANIFEST, 'utf8'));

/* ---- 按逻辑名匹配 ---- */
const plan = [];
const byExt = {};
const noMatchByExt = {};
for (const m of missing) {
  const th = theirs[m.logical];
  if (th) {
    byExt[m.ext || '(无)'] = (byExt[m.ext || '(无)'] || 0) + 1;
    plan.push({ logical: m.logical, ours: m.file, theirs: `${th}${m.ext}` });
  } else {
    noMatchByExt[m.ext || '(无)'] = (noMatchByExt[m.ext || '(无)'] || 0) + 1;
  }
}

console.log(`我们的清单: ${Object.keys(ours).length} 条`);
console.log(`它们的清单: ${Object.keys(theirs).length} 条`);
console.log(`我们缺失  : ${missing.length} 条`);
console.log('');
console.log(`===== 按逻辑名可移植: ${plan.length} / ${missing.length}  (${((plan.length / missing.length) * 100).toFixed(1)}%) =====`);
console.log('可移植按扩展名:', JSON.stringify(Object.fromEntries(Object.entries(byExt).sort((a, b) => b[1] - a[1]))));
console.log('仍缺失按扩展名:', JSON.stringify(Object.fromEntries(Object.entries(noMatchByExt).sort((a, b) => b[1] - a[1]))));
console.log('');
console.log('=== 样例（前 8）===');
for (const p of plan.slice(0, 8)) console.log(`   ${p.logical.padEnd(34)} 我们:${p.ours.padEnd(18)} <- 它们:${p.theirs}`);

fs.writeFileSync(PLAN_OUT, JSON.stringify(plan, null, 1));
console.log(`\n移植计划已写入 ${path.relative(WS, PLAN_OUT)}`);
