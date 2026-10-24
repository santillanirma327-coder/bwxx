/**
 * 把客户端 resource/config/*.json 的哈希文件名还原成真实表名, 导出到服务端 data/config。
 * 真实表名映射来自 resource/1_01.92_version.json (逻辑路径 -> 哈希)。
 */
const fs = require('fs');
const path = require('path');

const CLIENT_ROOT = process.argv[2]; // apk_src/assets/game/resource
const OUT = process.argv[3];         // 服务端 data/config

const manifestPath = path.join(CLIENT_ROOT, '1_01.92_version.json');
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

// 找出所有 version 清单文件 (多份清单: 1_01.92_version.json 等)
const manifests = fs
  .readdirSync(CLIENT_ROOT)
  .filter((f) => /_version\.json$/.test(f))
  .map((f) => JSON.parse(fs.readFileSync(path.join(CLIENT_ROOT, f), 'utf8')));

const hashToLogical = new Map();
for (const m of manifests) {
  for (const [logical, hash] of Object.entries(m)) hashToLogical.set(String(hash), logical);
}

fs.mkdirSync(OUT, { recursive: true });
const index = { tables: {}, missing: [], copied: 0, totalBytes: 0 };

function copyOne(dirName, logical, hash) {
  const src = path.join(CLIENT_ROOT, dirName, hash + '.json');
  if (!fs.existsSync(src)) {
    index.missing.push({ logical, hash, dirName });
    return;
  }
  // 逻辑名形如 "game/hero_base_data.json" -> 输出 config/hero_base_data.json
  const base = path.basename(logical);
  const rel = path.join(dirName, base);
  const dst = path.join(OUT, rel);
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(src, dst);
  const st = fs.statSync(dst);
  index.tables[logical] = { file: rel.replace(/\\/g, '/'), hash, bytes: st.size };
  index.copied++;
  index.totalBytes += st.size;
}

for (const dirName of ['config', 'assets']) {
  const d = path.join(CLIENT_ROOT, dirName);
  if (!fs.existsSync(d)) continue;
  for (const f of fs.readdirSync(d)) {
    if (!f.endsWith('.json')) continue;
    const hash = f.slice(0, -5);
    const logical = hashToLogical.get(hash);
    if (!logical) continue;
    copyOne(dirName, logical, hash);
  }
}

// 顶层散落的 json (如 eb669ec3.json -> default.res.json)
for (const f of fs.readdirSync(CLIENT_ROOT)) {
  if (!f.endsWith('.json') || /_version\.json$/.test(f)) continue;
  const hash = f.slice(0, -5);
  const logical = hashToLogical.get(hash);
  if (!logical) continue;
  const dst = path.join(OUT, 'root', path.basename(logical));
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(path.join(CLIENT_ROOT, f), dst);
  index.tables[logical] = { file: 'root/' + path.basename(logical), hash, bytes: fs.statSync(dst).size };
  index.copied++;
  index.totalBytes += fs.statSync(dst).size;
}

fs.writeFileSync(path.join(OUT, '_index.json'), JSON.stringify(index, null, 1));
console.log(
  JSON.stringify(
    { copied: index.copied, missing: index.missing.length, MB: +(index.totalBytes / 1048576).toFixed(1), sample: Object.keys(index.tables).slice(0, 15) },
    null,
    1
  )
);
