/**
 * 从泛游三国 CDN 拉取 main_guard_data / exp_data，和本服配置对比主线经验曲线。
 *   node tools/compare_exp_cdn.js
 */
'use strict';
const https = require('https');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const CDN = 'https://sanguobwcdn.h5gamecdn.club/sanguobw/gujian/resource/';
const ROOT = path.resolve(__dirname, '..');
const CACHE = path.join(ROOT, 'build', '_their_configs');
const their = JSON.parse(fs.readFileSync(path.join(ROOT, 'build', '_their_version.json'), 'utf8'));

function get(url, binary = false) {
  return new Promise((resolve) => {
    const req = https.get(
      url,
      { headers: { 'User-Agent': 'Mozilla/5.0', Referer: 'https://8827wan.com/' }, rejectUnauthorized: false, timeout: 30000 },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const buf = Buffer.concat(chunks);
          resolve({ status: res.statusCode, buf, text: binary ? '' : buf.toString('utf8') });
        });
      }
    );
    req.on('error', (e) => resolve({ status: 0, err: e.message }));
    req.on('timeout', () => { req.destroy(); resolve({ status: 0, err: 'timeout' }); });
  });
}

const readLocal = (f) => JSON.parse(fs.readFileSync(path.join(ROOT, 'server', 'data', 'config', 'config', f + '.json'), 'utf8'));

async function fetchConfig(logical) {
  if (!fs.existsSync(CACHE)) fs.mkdirSync(CACHE, { recursive: true });
  const name = logical.replace(/^game\//, '').replace(/\.json$/, '');
  const cacheFile = path.join(CACHE, name + '.json');
  if (fs.existsSync(cacheFile)) return JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
  const hash = their[logical];
  if (!hash) throw new Error('version.json 里没有 ' + logical);
  // 客户端资源有两处: resource/config/<hash>.json 与 resource/assets/<hash>.json
  for (const dir of ['config', 'assets']) {
    const r = await get(`${CDN}${dir}/${hash}.json`);
    if (r.status === 200 && r.text) {
      let txt = r.text;
      if (txt.charCodeAt(0) === 0x1f || txt.charCodeAt(0) === 0x78) {
        try { txt = zlib.inflateSync(r.buf).toString('utf8'); } catch { /* 原文 */ }
      }
      try {
        const parsed = JSON.parse(txt);
        fs.writeFileSync(cacheFile, JSON.stringify(parsed), 'utf8');
        console.log(`  下载 ${logical} (${dir}/${hash}.json, ${r.buf.length}B)`);
        return parsed;
      } catch (e) {
        console.log(`  ${dir}/${hash}.json 解析失败: ${e.message}`);
      }
    }
  }
  return null;
}

(async () => {
  console.log('=== 拉取泛游（参考服）配置 ===');
  const theirMg = await fetchConfig('game/main_guard_data.json');
  const theirExp = await fetchConfig('game/exp_data.json');
  const ourMg = readLocal('main_guard_data');
  const ourExp = readLocal('exp_data');

  function summarize(mg, exp, label) {
    const stages = mg.stageData || mg;
    const ids = Object.keys(stages).map(Number).sort((a, b) => a - b);
    const e = (exp['1'] || exp);
    const need = (l) => Number(e[String(l)]?.exp ?? 0);
    let cum = 0;
    const row = [];
    for (let i = 0; i < Math.min(ids.length, 300); i++) {
      cum += Number(stages[String(ids[i])].pm_role_exp || 0);
      if ([10, 20, 30, 40, 50, 56, 60, 80, 100, 150, 200, 300].includes(i + 1)) {
        let lev = 1; let rest = cum;
        while (need(lev) > 0 && rest >= need(lev)) { rest -= need(lev); lev++; }
        row.push(`${i + 1}关->${lev}级`);
      }
    }
    console.log(`\n[${label}] 关卡数=${ids.length}  到20级需累计=${(() => { let s = 0; for (let l = 1; l < 20; l++) s += need(l); return s; })()}`);
    console.log('  前 12 关 pm_role_exp:', ids.slice(0, 12).map((id) => stages[String(id)].pm_role_exp).join(','));
    console.log('  ' + row.join('  '));
    return { ids, stages, need };
  }

  const ours = summarize(ourMg, ourExp, '本服 霸王雄心 1.01.92');
  if (theirMg && theirExp) {
    const theirs = summarize(theirMg, theirExp, '泛游三国 (参考)');
    console.log('\n=== 逐关对比前 60 关 pm_role_exp ===');
    for (let i = 0; i < 60; i += 6) {
      const a = ours.ids.slice(i, i + 6).map((id) => ours.stages[String(id)].pm_role_exp).join(',');
      const b = theirs.ids.slice(i, i + 6).map((id) => theirs.stages[String(id)].pm_role_exp).join(',');
      console.log(`  ${String(i + 1).padStart(3)}-${String(i + 6).padStart(3)}  本服[${a}]  泛游[${b}]`);
    }
  } else {
    console.log('\n(泛游配置没拿到，无法对比)');
  }
})();
