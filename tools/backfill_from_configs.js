/**
 * 把**服务端已导出的配置表**回填到客户端资源覆盖目录。
 *
 *   node tools/backfill_from_configs.js
 *
 * 背景:
 *   我们的 APK 是「小游戏版」，只带 1451 个资源；客户端还会直接以文件形式
 *   请求一批配置表（resource/assets/<hash>.json），例如 game/fight_scene_data.json。
 *   这些表其实早就被 tools/export_configs.js 导出到 server/data/config/config/ 了，
 *   只是没放到客户端能取的位置 -> 客户端 404 -> 战斗场景初始化失败 -> 跳过战斗。
 *
 * 做法:
 *   遍历我们清单里所有缺失条目，凡是在 server/data/config/config/<表名>.json 找到同名文件的，
 *   就按我们的哈希文件名复制进覆盖目录。
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { readZip, readEntryData } = require('./apk_repack.js');

const WS = path.resolve(__dirname, '..');
const APK = (process.env.BWXX_APK_PATH || path.resolve(__dirname, '../local-input/霸王雄心_1.01.92.zip'));
const CFG_DIR = path.join(WS, 'server', 'data', 'config', 'config');
const OUT = path.join(WS, 'server', 'data', 'client_patch', 'resource', 'assets');

const buf = fs.readFileSync(APK);
const { entries } = readZip(buf);
const verEntry = entries.find((e) => /_version[.]json$/.test(e.name));
const { raw } = readEntryData(buf, verEntry);
const ours = JSON.parse((verEntry.method === 0 ? raw : zlib.inflateRawSync(raw)).toString('utf8'));

const apkNames = new Set(entries.map((e) => path.basename(e.name.replace(/^[^/]*\//, ''))));
const have = new Set(fs.existsSync(OUT) ? fs.readdirSync(OUT) : []);
const cfgFiles = new Set(fs.readdirSync(CFG_DIR));

let copied = 0;
const done = [];
const notFound = [];

for (const [logical, hash] of Object.entries(ours)) {
  const ext = path.extname(logical);
  const file = `${hash}${ext}`;
  if (apkNames.has(file) || have.has(file)) continue;

  // 对应的配置表文件名（逻辑名最后一段）
  const base = path.basename(logical);
  if (!cfgFiles.has(base)) {
    notFound.push(logical);
    continue;
  }
  const src = path.join(CFG_DIR, base);
  const dst = path.join(OUT, file);
  fs.mkdirSync(OUT, { recursive: true });
  fs.copyFileSync(src, dst);
  copied++;
  done.push({ logical, file, size: fs.statSync(src).size });
}

console.log(`回填 ${copied} 个配置文件到 ${path.relative(WS, OUT)}`);
console.log('样例:');
for (const d of done.slice(0, 15)) console.log(`   ${d.logical.padEnd(40)} -> ${d.file.padEnd(20)} ${d.size} B`);
console.log(`\n其它仍缺（配置目录里没有同名表）: ${notFound.length} 条，样例: ${notFound.slice(0, 6).join(', ')}`);
fs.writeFileSync(path.join(WS, 'build', 'backfill_log.json'), JSON.stringify(done, null, 1));
