/**
 * 探测 泛游三国 CDN 上是否存在指定资源（用于判断两个构建的资源是否同源）。
 *
 *   node tools/probe_cdn.js
 *
 * 默认探测: 我们 APK 里"已有"的文件（同源则应为 200）、我们"缺失"的文件（同源则可直接补齐）。
 */
const https = require('https');
const fs = require('fs');
const path = require('path');

const CDN = 'https://sanguobwcdn.h5gamecdn.club/sanguobw/gujian/resource/';
const APK_ROOT = path.resolve(__dirname, '..', 'apk_src', 'assets', 'game', 'resource');

function get(url) {
  return new Promise((resolve) => {
    const req = https.get(
      url,
      {
        headers: { 'User-Agent': 'Mozilla/5.0', Referer: 'https://8827wan.com/' },
        rejectUnauthorized: false,
        timeout: 20000,
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode, len: Buffer.concat(chunks).length }));
      }
    );
    req.on('error', (e) => resolve({ status: 0, err: e.message }));
    req.on('timeout', () => {
      req.destroy();
      resolve({ status: 0, err: 'timeout' });
    });
  });
}

/** 我们"已有"的文件 */
function haveFiles() {
  const out = [];
  for (const dir of ['assets', 'config']) {
    const full = path.join(APK_ROOT, dir);
    if (!fs.existsSync(full)) continue;
    for (const f of fs.readdirSync(full).slice(0, 6)) out.push(`${dir}/${f}`);
  }
  return out;
}

/** 我们"缺失"的文件（从服务端 404 日志里摘的真实哈希） */
const MISSING = [
  'assets/e0c96bc6.jmap',
  'assets/5947d07f.m4a',
  'assets/210d8ce7.png',
  'assets/72fc9aab.json',
  'assets/5fe887ff.json',
  'assets/597e59fc.m4a',
];

(async () => {
  const have = haveFiles();
  console.log('=== ① 我们「已有」的文件，在它们 CDN 上（同源则应 200）===');
  let sameContent = 0;
  for (const f of have) {
    const r = await get(CDN + f);
    const mark = r.status === 200 ? '✅同源' : '❌不同';
    if (r.status === 200) sameContent++;
    console.log(`   [${r.status}] ${String(r.len).padStart(9)}B  ${mark}  ${f}${r.err ? ' ' + r.err : ''}`);
  }
  console.log(`   -> ${sameContent}/${have.length} 命中`);

  console.log('\n=== ② 我们「缺失」的文件，在它们 CDN 上 ===');
  let fillable = 0;
  for (const f of MISSING) {
    const r = await get(CDN + f);
    if (r.status === 200) fillable++;
    console.log(`   [${r.status}] ${String(r.len).padStart(9)}B  ${f}${r.err ? ' ' + r.err : ''}`);
  }
  console.log(`   -> ${fillable}/${MISSING.length} 可补齐`);

  console.log('\n=== ③ 它们网络面板里的真实文件（对照）===');
  for (const f of ['assets/7d446971.png', 'assets/7125a9fd.png', 'assets/2334cdca.m4a']) {
    const r = await get(CDN + f);
    console.log(`   [${r.status}] ${String(r.len).padStart(9)}B  ${f}`);
  }
})();
