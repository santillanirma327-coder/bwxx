/**
 * 批量回填：把 server/data/config/config/ 下**所有**配置表，
 * 按「逻辑名 -> 我们的哈希」映射复制到客户端资源覆盖目录。
 *
 *   node tools/backfill_configs_v2.js
 *
 * 为什么需要:
 *   客户端会直接以文件形式请求一批配置表（resource/assets/<hash>.json），
 *   例如 game/fight_scene_data.json（战斗场景配置）。APK 里没有这些文件，
 *   而它们其实早已被导出到 server/data/config/config/ 下。
 *   缺了它们，客户端初始化战斗场景失败 -> 直接跳过战斗。
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { readZip, readEntryData } = require('./apk_repack.js');

const WS = path.resolve(__dirname, '..');
const APK = (process.env.BWXX_APK_PATH || path.resolve(__dirname, '../local-input/霸王雄心_1.01.92.zip'));
const CFG_DIR = path.join(WS, 'server', 'data', 'config', 'config');
const OUT = path.join(WS, 'server', 'data', 'client_patch', 'resource', 'assets');

/* 我们的清单 */
const buf = fs.readFileSync(APK);
const { entries } = readZip(buf);
const verEntry = entries.find((e) => /_version[.]json$/.test(e.name));
const { raw } = readEntryData(buf, verEntry);
const ours = JSON.parse((verEntry.method === 0 ? raw : zlib.inflateRawSync(raw)).toString('utf8'));

const apkNames = new Set(entries.map((e) => path.basename(e.name.replace(/^[^/]*\//, ''))));
fs.mkdirSync(OUT, { recursive: true });
const have = new Set(fs.readdirSync(OUT));

/* 逻辑名(小写 basename) -> [logical, hash] */
const byBase = new Map();
for (const [logical, hash] of Object.entries(ours)) {
  const base = path.basename(logical).toLowerCase();
  if (!byBase.has(base)) byBase.set(base, []);
  byBase.get(base).push([logical, hash]);
}

let copied = 0;
const log = [];
for (const cfgName of fs.readdirSync(CFG_DIR)) {
  const hit = byBase.get(cfgName.toLowerCase());
  if (!hit) continue;
  for (const [logical, hash] of hit) {
    const file = `${hash}${path.extname(logical)}`;
    if (apkNames.has(file) || have.has(file)) continue;
    fs.copyFileSync(path.join(CFG_DIR, cfgName), path.join(OUT, file));
    have.add(file);
    copied++;
    log.push({ logical, cfg: cfgName, file, size: fs.statSync(path.join(CFG_DIR, cfgName)).size });
  }
}

console.log(`回填 ${copied} 个配置表到覆盖目录`);
for (const d of log.slice(0, 20)) console.log(`   ${d.logical.padEnd(42)} <- config/${d.cfg.padEnd(34)} ${d.size} B`);
if (log.length > 20) console.log(`   ...（共 ${log.length} 个）`);
fs.writeFileSync(path.join(WS, 'build', 'backfill_v2_log.json'), JSON.stringify(log, null, 1));
