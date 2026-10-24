/**
 * 战斗关键资源的「同类替代」移植。
 *
 *   node tools/transplant_substitute.js
 *
 * 背景:
 *   泛游三国与霸王雄心同引擎，但武将/特效的 id 集合不完全相同。
 *   按逻辑名精确匹配后，战斗关键资源仍缺 275 个：
 *     effect/skill 208、model/hangup 24、effect/ui 32、effect/buff 11
 *   这些缺了客户端就渲染不出战斗（直接跳过）。
 *
 * 做法:
 *   对每个缺失文件，在对方清单里找**同目录、同扩展名**的任意文件作为替身，
 *   下载后存成我们的文件名。美术会略有出入（武将长相可能不同），
 *   但战斗能渲染出来 —— 比「完全没有战斗」好得多。
 *
 *   model/hangup 的 .json 与 .png 是配对资源，会一起替换。
 */
const https = require('https');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { readZip, readEntryData } = require('./apk_repack.js');

const WS = path.resolve(__dirname, '..');
const APK = (process.env.BWXX_APK_PATH || path.resolve(__dirname, '../local-input/霸王雄心_1.01.92.zip'));
const THEIR_MANIFEST = path.join(WS, 'build', '_their_version.json');
const OUT = path.join(WS, 'server', 'data', 'client_patch', 'resource', 'assets');
const CDN = 'https://sanguobwcdn.h5gamecdn.club/sanguobw/gujian/resource/assets/';
const CONC = Number(process.env.CONC || 16);

/** 只替代这些战斗关键类别（图标类不替代，避免道具认错） */
const CATEGORIES = ['model/hangup/', 'effect/skill/', 'effect/ui/', 'effect/buff/'];

const buf = fs.readFileSync(APK);
const { entries } = readZip(buf);
const verEntry = entries.find((e) => /_version[.]json$/.test(e.name));
const { raw } = readEntryData(buf, verEntry);
const ours = JSON.parse((verEntry.method === 0 ? raw : zlib.inflateRawSync(raw)).toString('utf8'));
const theirs = JSON.parse(fs.readFileSync(THEIR_MANIFEST, 'utf8'));

const apkNames = new Set(entries.map((e) => path.basename(e.name.replace(/^[^/]*\//, ''))));
const have = new Set(fs.existsSync(OUT) ? fs.readdirSync(OUT) : []);

/** 候选池键: 前两级目录 + 扩展名（对方目录层次可能更深，精确目录匹配会漏） */
const keyOf = (logical) => logical.split('/').slice(0, 2).join('/') + '|' + path.extname(logical);
const pool = {};
for (const logical of Object.keys(theirs)) (pool[keyOf(logical)] ||= []).push(logical);

/** 缺失清单 */
const plan = [];
for (const [logical, hash] of Object.entries(ours)) {
  const cat = CATEGORIES.find((c) => logical.startsWith(c));
  if (!cat) continue;
  const ext = path.extname(logical);
  const file = `${hash}${ext}`;
  if (apkNames.has(file) || have.has(file)) continue;
  const cands = pool[keyOf(logical)];
  if (!cands || cands.length === 0) continue;
  // 用逻辑名做确定性散列选一个替身，保证多次运行结果一致
  const h = crypto.createHash('md5').update(logical).digest();
  const pick = cands[h.readUInt32BE(0) % cands.length];
  plan.push({ logical, ours: file, theirs: `${theirs[pick]}${ext}`, src: pick });
}

console.log(`缺失且可替代: ${plan.length} 个`);
for (const c of CATEGORIES) console.log(`  ${c}  ${plan.filter((p) => p.logical.startsWith(c)).length}`);

let done = 0;
let ok = 0;
let fail = 0;
let bytes = 0;

function fetchFile(name) {
  return new Promise((resolve) => {
    const req = https.get(
      CDN + name,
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
    const body = await fetchFile(item.theirs);
    done++;
    if (body && body.length > 0) {
      fs.writeFileSync(path.join(OUT, item.ours), body);
      ok++;
      bytes += body.length;
    } else {
      fail++;
    }
    if (done % 100 === 0) console.log(`  进度 ${done}/${plan.length}  成功 ${ok}  失败 ${fail}`);
  }
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  await Promise.all(Array.from({ length: CONC }, () => worker(plan)));
  console.log(`\n===== 完成 =====`);
  console.log(`  成功 ${ok}  失败 ${fail}  ${(bytes / 1048576).toFixed(1)} MB`);
  fs.writeFileSync(path.join(WS, 'build', 'substitute_log.json'), JSON.stringify(plan, null, 1));
})();
