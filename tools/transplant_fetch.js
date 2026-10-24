/**
 * 执行资源移植：把 泛游三国 CDN 上按逻辑名对应的文件下载下来，
 * 存成**我们的哈希文件名**，放进服务端的资源覆盖目录。
 *
 *   node tools/transplant_fetch.js
 *
 * 输入: build/transplant_plan.json  (由 tools/transplant_plan.js 生成)
 *   [{ logical, ours: "e0c96bc6.jmap", theirs: "97a96452.jmap" }]
 *
 * 输出: server/data/client_patch/resource/assets/<ours>
 *
 * 服务端会用这个覆盖目录优先于原始 apk_src 响应，所以**不用重打包 APK、不用改代码**。
 */
const https = require('https');
const fs = require('fs');
const path = require('path');

const WS = path.resolve(__dirname, '..');
const PLAN = path.join(WS, 'build', 'transplant_plan.json');
const OUT = path.join(WS, 'server', 'data', 'client_patch', 'resource', 'assets');
const CDN = 'https://sanguobwcdn.h5gamecdn.club/sanguobw/gujian/resource/assets/';
const CONC = Number(process.env.CONC || 24);

const plan = JSON.parse(fs.readFileSync(PLAN, 'utf8'));
fs.mkdirSync(OUT, { recursive: true });

let done = 0;
let ok = 0;
let fail = 0;
let bytes = 0;
const failed = [];

function fetch(url) {
  return new Promise((resolve) => {
    const req = https.get(
      url,
      { headers: { 'User-Agent': 'Mozilla/5.0', Referer: 'https://8827wan.com/' }, rejectUnauthorized: false, timeout: 30000 },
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
    const dst = path.join(OUT, item.ours);
    // 已存在且非空则跳过（支持断点续传）
    if (fs.existsSync(dst) && fs.statSync(dst).size > 0) {
      done++;
      ok++;
      continue;
    }
    const body = await fetch(CDN + item.theirs);
    done++;
    if (body && body.length > 0) {
      fs.writeFileSync(dst, body);
      ok++;
      bytes += body.length;
    } else {
      fail++;
      failed.push(item);
    }
    if (done % 200 === 0) {
      console.log(`  进度 ${done}/${plan.length}  成功 ${ok}  失败 ${fail}  ${(bytes / 1048576).toFixed(1)} MB`);
    }
  }
}

(async () => {
  console.log(`移植计划 ${plan.length} 个文件，并发 ${CONC}`);
  const queue = plan.slice();
  await Promise.all(Array.from({ length: CONC }, () => worker(queue)));

  console.log(`\n===== 完成 =====`);
  console.log(`  成功 ${ok}  失败 ${fail}  共 ${(bytes / 1048576).toFixed(1)} MB`);
  console.log(`  输出目录: ${OUT}`);
  if (failed.length) {
    fs.writeFileSync(path.join(WS, 'build', 'transplant_failed.json'), JSON.stringify(failed, null, 1));
    console.log(`  ${failed.length} 个失败，已写入 build/transplant_failed.json`);
    console.log('  失败样例:', failed.slice(0, 5).map((f) => f.theirs).join(', '));
  }
})();
