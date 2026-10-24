/**
 * 只读：用商品**名字**在配置里找线索，并列出所有"带 award 且可能有价格"的候选表。
 *   node tools/find_charge_tables_by_name.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const WS = path.resolve(__dirname, '..');
const CFG = path.join(WS, 'server', 'data', 'config', 'config');

const CONNECTED = new Set([0, 1, 2, 3, 4, 5, 8, 9, 10, 11, 32]);
const products = Object.values(JSON.parse(fs.readFileSync(path.join(CFG, 'charge_data.json'), 'utf8')).product);
const todo = products.filter((p) => !CONNECTED.has(Number(p.type)));

/** 未接商品里出现的关键词（去掉"元档"等噪声） */
const kws = new Set();
for (const p of todo) {
  const n = String(p.name);
  const m = n.match(/^([\u4e00-\u9fa5]{2,6})/);
  if (m) kws.add(m[1]);
}
console.log('未接商品的名称关键词: ' + [...kws].join(' / '));

const files = fs.readdirSync(CFG).filter((f) => f.endsWith('.json'));
console.log('\n=== ① 哪些表里出现这些关键词（按表统计）===');
const hitTables = {};
for (const f of files) {
  const raw = fs.readFileSync(path.join(CFG, f), 'utf8');
  for (const k of kws) {
    if (raw.includes(k)) {
      const t = f.replace(/\.json$/, '');
      hitTables[t] = hitTables[t] || new Set();
      hitTables[t].add(k);
    }
  }
}
for (const [t, s] of Object.entries(hitTables).sort((a, b) => b[1].size - a[1].size)) {
  console.log(`   ${t.padEnd(34)} 命中 ${String(s.size).padStart(2)} 个关键词: ${[...s].join(',')}`);
}

console.log('\n=== ② 所有含 award 列的表（可能承载礼包内容）===');
for (const f of files) {
  const t = f.replace(/\.json$/, '');
  let j;
  try { j = JSON.parse(fs.readFileSync(path.join(CFG, f), 'utf8')); } catch { continue; }
  for (const [sub, rowsRaw] of Object.entries(j)) {
    const rows = Array.isArray(rowsRaw) ? rowsRaw : rowsRaw && typeof rowsRaw === 'object' ? Object.values(rowsRaw) : null;
    if (!rows || !rows.length || typeof rows[0] !== 'object') continue;
    const cols = Object.keys(rows[0]);
    if (!cols.includes('award')) continue;
    const priceCols = cols.filter((c) => /price|money|charge|cost|gold/i.test(c));
    console.log(`   ${(t + '#' + sub).padEnd(40)} ${String(rows.length).padStart(4)} 行  价/充值相关列: ${priceCols.join(',') || '—'}`);
  }
}
