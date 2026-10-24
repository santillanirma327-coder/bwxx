/**
 * 抓取泛游三国 H5 的线上 JS bundle，用于学习它的战斗/技能算法。
 *   node tools/fetch_their_js.js
 */
'use strict';
const https = require('https');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');

const PAGE = 'https://sanguobwcdn.h5gamecdn.club/sanguobw/gujian/index8827wan_1408.html';
const OUT = path.resolve(__dirname, '..', 'build', '_their_js');
const HDR = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', Referer: 'https://8827wan.com/' };

function get(url, binary = false) {
  return new Promise((resolve) => {
    const u = new URL(url);
    const req = https.get(
      { hostname: u.hostname, path: u.pathname + u.search, headers: HDR, rejectUnauthorized: false, timeout: 30000 },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode, buf: Buffer.concat(chunks), url }));
      }
    );
    req.on('error', (e) => resolve({ status: 0, err: e.message, url }));
    req.on('timeout', () => { req.destroy(); resolve({ status: 0, err: 'timeout', url }); });
    void binary;
  });
}

(async () => {
  if (!fs.existsSync(OUT)) fs.mkdirSync(OUT, { recursive: true });
  const page = await get(PAGE);
  console.log(`页面 [${page.status}] ${page.buf.length}B`);
  if (page.status !== 200) { console.log('拿不到页面:', page.err); return; }
  const html = page.buf.toString('utf8');
  fs.writeFileSync(path.join(OUT, 'index.html'), html);
  const scripts = [...html.matchAll(/<script[^>]+src=["']([^"']+)["']/gi)].map((m) => m[1]);
  console.log('页面里的 script:', scripts.length ? scripts.join('\n  ') : '(无，可能是动态加载)');

  // 常见入口
  const candidates = new Set(scripts.map((s) => (s.startsWith('http') ? s : new URL(s, PAGE).href)));
  for (const c of [
    'js/main.min.js',
    'main.min.js',
    'js/game.min.js',
    'resource/default.res.json',
    'manifest.json',
  ]) {
    candidates.add(new URL(c, PAGE).href);
  }
  for (const url of candidates) {
    const r = await get(url);
    const name = url.split('/').pop() || 'x';
    if (r.status === 200 && r.buf.length > 1000) {
      const file = path.join(OUT, name);
      fs.writeFileSync(file, r.buf);
      console.log(`  [200] ${(r.buf.length / 1024).toFixed(0)}KB  ${url}  -> ${file}`);
    } else {
      console.log(`  [${r.status}] ${url} ${r.err ?? ''}`);
    }
  }
  // 从 html 里找所有 .js 引用（含内联字符串）
  const inlineJs = [...html.matchAll(/["']([^"']*\.js(?:\?[^"']*)?)["']/gi)].map((m) => m[1]);
  const uniq = [...new Set(inlineJs)].filter((s) => !s.startsWith('http') || s.includes('h5gamecdn'));
  console.log('\nHTML 里提到的 js 引用（前 20）:');
  for (const s of uniq.slice(0, 20)) console.log('  ', s);
})();
