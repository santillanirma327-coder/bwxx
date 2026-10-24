/**
 * 诊断剩余缺失的资源：反查哈希对应的逻辑名，并按目录分类统计。
 *
 *   node tools/diagnose_missing.js
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { readZip, readEntryData } = require('./apk_repack.js');

const WS = path.resolve(__dirname, '..');
const APK = (process.env.BWXX_APK_PATH || path.resolve(__dirname, '../local-input/霸王雄心_1.01.92.zip'));
const OVERRIDE = path.join(WS, 'server', 'data', 'client_patch', 'resource', 'assets');

const buf = fs.readFileSync(APK);
const { entries } = readZip(buf);
const verEntry = entries.find((e) => /_version[.]json$/.test(e.name));
const { raw } = readEntryData(buf, verEntry);
const ours = JSON.parse((verEntry.method === 0 ? raw : zlib.inflateRawSync(raw)).toString('utf8'));

const byHash = {};
for (const [logical, hash] of Object.entries(ours)) byHash[hash] = logical;

/* 服务端日志里 404 的 json（样例） */
const SAMPLE = [
  '16fc6d53', '18749da0', '19c6a207', '1b375c21', '1b9cd3c8', '233f7f90',
  '252331d1', '29730aa8', '29954114', '2f798ec2', '320e9c97', '328c6be6',
  '34004a48', '3508b720', '3b10152a',
];
console.log('=== 样例：404 的 JSON 是什么 ===');
for (const h of SAMPLE) console.log(`  ${h}.json  ->  ${byHash[h] || '（清单里没有）'}`);

/* 全部缺失（排除已移植到覆盖目录的） */
const apkNames = new Set(entries.map((e) => path.basename(e.name.replace(/^[^/]*\//, ''))));
const have = new Set(fs.existsSync(OVERRIDE) ? fs.readdirSync(OVERRIDE) : []);
const stillMissing = [];
for (const [logical, hash] of Object.entries(ours)) {
  const ext = path.extname(logical);
  const file = `${hash}${ext}`;
  if (apkNames.has(file) || have.has(file)) continue;
  stillMissing.push(logical);
}

console.log(`\n=== 仍然缺失: ${stillMissing.length} 条（已排除 APK 内已有 + 覆盖目录已补）===`);

const dirs = {};
for (const l of stillMissing) {
  const d = l.split('/').slice(0, 2).join('/');
  dirs[d] = (dirs[d] || 0) + 1;
}
console.log('按目录（前 15）:');
for (const [d, n] of Object.entries(dirs).sort((a, b) => b[1] - a[1]).slice(0, 15)) {
  console.log(`  ${String(n).padStart(5)}  ${d}`);
}

const exts = {};
for (const l of stillMissing) {
  const e = path.extname(l) || '(无)';
  exts[e] = (exts[e] || 0) + 1;
}
console.log('按扩展名:', JSON.stringify(Object.fromEntries(Object.entries(exts).sort((a, b) => b[1] - a[1]))));

/* 战斗/单位模型相关的缺失 */
const unitish = stillMissing.filter((l) => /unit|monster|model|hero\/|fight|boss|general/i.test(l));
console.log(`\n=== 与战斗单位/模型相关的缺失: ${unitish.length} 条 ===`);
for (const l of unitish.slice(0, 15)) console.log('  ' + l);
