/**
 * 从 泛游三国 CDN 批量补齐霸王雄心缺失的资源。
 *
 *   node tools/fetch_missing_from_cdn.js [--apply]
 *
 * 原理:
 *   1. 读我们客户端的资源清单 `1_01.92_version.json`（逻辑名 -> 我们的哈希）
 *   2. 找出 APK 里没有的（= 服务端 404 的那些）
 *   3. 逐个到 泛游三国 CDN 上按**同名哈希**探测
 *      https://sanguobwcdn.h5gamecdn.club/sanguobw/gujian/resource/assets/<hash><ext>
 *   4. 命中的下载到 server/data/client_patch/resource/assets/
 *
 * 默认只探测统计（dry-run），加 --apply 才真正下载。
 * 依据: 引擎文件 jszip.min_fc3e81fa.js 等在两个构建里同名同哈希，
 *       证明哈希是内容派生的 -> 同名即同文件。
 */
const https = require('https');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { readZip, readEntryData } = require('./apk_repack.js');

const APPLY = process.argv.includes('--apply');
const CONCURRENCY = Number(process.env.CONC || 16);
const CDN = 'https://sanguobwcdn.h5gamecdn.club/sanguobw/gujian/resource/assets/';
const WS = path.resolve(__dirname, '..');
const APK = (process.env.BWXX_APK_PATH || path.resolve(__dirname, '../local-input/霸王雄心_1.01.92.zip'));
const OUT = path.join(WS, 'server', 'data', 'client_patch', 'resource', 'assets');

/* ---- 1. 我们的缺失清单 ---- */
const buf = fs.readFileSync(APK);
const { entries } = readZip(buf);
const ver = entries.find((e) => /_version\.json$/.test(e.name));
const { raw } = readEntryData(buf, ver);
const manifest = JSON.parse((ver.method === 0 ? raw : zlib.inflateRawSync(raw)).toString('utf8'));

const apkNames = new Set(entries.map((e) => path.basename(e.name.replace(/^[^/]*\//, ''))));
const missing = [];
for (const [logical, hash] of Object.entries(manifest)) {
  const ext = path.extname(logical);
  const file = `${hash}${ext}`;
  if (!apkNames.has(file)) missing.push({ logical, file });
}
console.log(`清单 ${Object.keys(manifest).length} 条，缺失 ${missing.length} 条`);
console.log(APPLY ? '模式: 下载' : '模式: 只探测（加 --apply 才下载）');

/* ---- 2. 并发探测 ---- */
let done = 0;
let hit = 0;
let saved = 0;
const hitExt = {};
const hitList = [];

function head(url) {
  return new Promise((resolve) => {
    const req = https.get(
      url,
      { headers: { 'User-Agent': 'Mozilla/5.0', Referer: 'https://8827wan.com/' }, rejectUnauthorized: false, timeout: 25000 },
      (res) => {
        if (res.statusCode !== 200) {
          res.resume();
          return resolve(null);
        }
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve(Buffer.concat(chunks)));
      }
    );
    req.on('error', () => resolve(null));
    req.on('timeout', () => {
      req.destroy();
      resolve(null);
    });
  });
}

async function worker(queue) {
  while (queue.length) {
    const item = queue.shift();
    const body = await head(CDN + item.file);
    done++;
    if (body && body.length > 0) {
      hit++;
      const ext = path.extname(item.file) || '(无)';
      hitExt[ext] = (hitExt[ext] || 0) + 1;
      hitList.push(item);
      if (APPLY) {
        fs.mkdirSync(OUT, { recursive: true });
        fs.writeFileSync(path.join(OUT, item.file), body);
        saved++;
      }
    }
    if (done % 300 === 0) {
      console.log(`  进度 ${done}/${missing.length}  命中 ${hit}  已存 ${saved}`);
    }
  }
}

(async () => {
  const queue = missing.slice();
  await Promise.all(Array.from({ length: CONCURRENCY }, () => worker(queue)));

  console.log(`\n===== 结果 =====`);
  console.log(`  探测 ${done} 条，命中 ${hit} 条（${((hit / Math.max(1, done)) * 100).toFixed(1)}%）`);
  if (APPLY) console.log(`  已保存到 ${OUT}: ${saved} 个文件`);
  console.log('  命中按扩展名:', JSON.stringify(hitExt));
  fs.writeFileSync(path.join(WS, 'build', 'cdn_hits.json'), JSON.stringify(hitList, null, 1));
  console.log(`  命中清单已写入 build/cdn_hits.json`);
})();
