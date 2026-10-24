/**
 * 把服务端日志里最近 404 的哈希反查成逻辑名，判断缺的是什么类别。
 *
 *   node tools/lookup_404.js
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { readZip, readEntryData } = require('./apk_repack.js');

const WS = path.resolve(__dirname, '..');
const APK = (process.env.BWXX_APK_PATH || path.resolve(__dirname, '../local-input/霸王雄心_1.01.92.zip'));
const LOG = path.join(WS, 'server', 'logs', 'server.log');
const OVERRIDE = path.join(WS, 'server', 'data', 'client_patch', 'resource', 'assets');

const buf = fs.readFileSync(APK);
const { entries } = readZip(buf);
const verEntry = entries.find((e) => /_version[.]json$/.test(e.name));
const { raw } = readEntryData(buf, verEntry);
const ours = JSON.parse((verEntry.method === 0 ? raw : zlib.inflateRawSync(raw)).toString('utf8'));
const byHash = {};
for (const [logical, hash] of Object.entries(ours)) byHash[hash] = logical;

/* 从日志里取最近的 404（去重） */
const text = fs.readFileSync(LOG, 'utf8');
const hits = new Set();
for (const m of text.matchAll(/缺失资源\(404[^)]*\): resource\/assets\/([0-9a-f]+)\.(\w+)/g)) {
  hits.add(`${m[1]}.${m[2]}`);
}
const list = [...hits];
console.log(`日志里出现过的 404 资源: ${list.length} 个（去重）`);

const have = new Set(fs.existsSync(OVERRIDE) ? fs.readdirSync(OVERRIDE) : []);
const byCat = {};
const samples = {};
let stillBad = 0;
for (const f of list) {
  if (have.has(f)) continue; // 后来补上了
  stillBad++;
  const hash = f.replace(/\.[^.]+$/, '');
  const logical = byHash[hash] || '(未知)';
  const cat = logical === '(未知)' ? '(未知)' : logical.split('/').slice(0, 2).join('/');
  byCat[cat] = (byCat[cat] || 0) + 1;
  (samples[cat] ||= []).push(logical);
}

console.log(`\n其中【现在仍然缺】的: ${stillBad} 个`);
console.log('按类别:');
for (const [c, n] of Object.entries(byCat).sort((a, b) => b[1] - a[1])) {
  console.log(`  ${String(n).padStart(4)}  ${c}`);
  console.log(`         例: ${samples[c].slice(0, 3).join(', ')}`);
}
