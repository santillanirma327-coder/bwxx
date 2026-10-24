/**
 * 只读评估：我们现在**还缺**多少客户端资源，以及泛游 CDN 能补多少。
 *
 * 原理：
 *   客户端资源清单 `1_01.92_version.json` = { 逻辑名: 内容哈希 }
 *   实际文件按 `<哈希><扩展名>` 存放。
 *   服务端按 `apk_src` + `client_patch` 两处找；两处都没有 = 缺。
 *
 *   node tools/assess_missing_res.js [--probe]
 *   --probe 会联网到泛游 CDN 探测命中率（只探测，不下载）
 */
'use strict';
const fs = require('fs');
const path = require('path');
const https = require('https');

const WS = path.resolve(__dirname, '..');
const MANIFEST = path.join(WS, 'apk_src', 'assets', 'game', 'resource', '1_01.92_version.json');
const SRC = path.join(WS, 'apk_src', 'assets', 'game', 'resource');
const PATCH = path.join(WS, 'server', 'data', 'client_patch', 'resource');
const CDN = 'https://sanguobwcdn.h5gamecdn.club/sanguobw/gujian/resource/';
const PROBE = process.argv.includes('--probe');

const manifest = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));
console.log(`清单条目: ${Object.keys(manifest).length}`);

/** 递归收集一个目录下的所有文件名 */
function names(dir, out = new Set()) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) names(p, out);
    else out.add(e.name);
  }
  return out;
}
const srcNames = names(SRC);
const patchNames = names(PATCH);
console.log(`apk_src 文件: ${srcNames.size}`);
console.log(`client_patch 文件: ${patchNames.size}`);

const missing = [];
const have = { src: 0, patch: 0 };
for (const [logical, hash] of Object.entries(manifest)) {
  const ext = path.extname(logical);
  const file = `${hash}${ext}`;
  if (srcNames.has(file)) { have.src++; continue; }
  if (patchNames.has(file)) { have.patch++; continue; }
  missing.push({ logical, file });
}
console.log(`\n已在 apk_src: ${have.src}`);
console.log(`已在 client_patch: ${have.patch}`);
console.log(`★ 仍然缺失: ${missing.length}`);

/** 按目录分布 */
const byDir = {};
for (const m of missing) {
  const d = path.dirname(m.logical);
  byDir[d] = (byDir[d] || 0) + 1;
}
console.log('\n缺失分布（前 15）:');
for (const [d, n] of Object.entries(byDir).sort((a, b) => b[1] - a[1]).slice(0, 15)) {
  console.log(`   ${String(n).padStart(5)}  ${d}`);
}

fs.writeFileSync(path.join(WS, 'build', '_missing_res.json'), JSON.stringify(missing, null, 1));
console.log('\n清单已写到 build/_missing_res.json');

/** 可选：联网探测命中率 */
if (PROBE) {
  const HDR = { 'User-Agent': 'Mozilla/5.0', Referer: 'https://8827wan.com/' };
  const head = (url) => new Promise((resolve) => {
    const req = https.request(url, { method: 'HEAD', headers: HDR, rejectUnauthorized: false, timeout: 15000 },
      (res) => { res.resume(); resolve(res.statusCode); });
    req.on('error', () => resolve(0));
    req.on('timeout', () => { req.destroy(); resolve(0); });
    req.end();
  });
  (async () => {
    const sample = missing.length > 120 ? missing.slice(0, 120) : missing;
    let hit = 0;
    for (const m of sample) {
      const st = await head(CDN + 'assets/' + m.file);
      if (st === 200) hit++;
    }
    console.log(`\n探测 ${sample.length} 个 → 命中 ${hit} 个（${((hit / sample.length) * 100).toFixed(0)}%）`);
    console.log(`按此比例，全部 ${missing.length} 个大约能补 ${Math.round((hit / sample.length) * missing.length)} 个`);
  })();
}
