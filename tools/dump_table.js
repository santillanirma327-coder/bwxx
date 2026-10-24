#!/usr/bin/env node
/**
 * dump_table.js -- 临时查看单张配置表的 sheet 与字段画像（避免打印长 JSON）
 * 用法: node dump_table.js <tableFileName> [sheetKey] [maxSamples]
 *   例: node dump_table.js hero_data.json
 *       node dump_table.js exp_data.json 2
 */
'use strict';
const fs = require('fs');
const path = require('path');
const WS = path.resolve(__dirname, '..');
const DIR = path.join(WS, 'server/data/config/config');
const ROOTDIR = path.join(WS, 'server/data/config/root');

const file = process.argv[2];
const onlySheet = process.argv[3];
const maxSamples = Number(process.argv[4] || 3);

let p = path.join(DIR, file);
if (!fs.existsSync(p)) p = path.join(ROOTDIR, file);
const j = JSON.parse(fs.readFileSync(p, 'utf8'));

function t(v) {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array[' + v.length + ']';
  return typeof v === 'number' ? (Number.isInteger(v) ? 'int' : 'float') : typeof v;
}
function s(v, n = 90) {
  let x;
  if (Array.isArray(v)) x = '[' + v.length + '] ' + JSON.stringify(v.slice(0, 3));
  else if (v && typeof v === 'object') x = JSON.stringify(v);
  else x = JSON.stringify(v);
  return x === undefined ? 'undefined' : x.length > n ? x.slice(0, n) + '…' : x;
}

console.log('### file:', file, ' size:', fs.statSync(p).size);
if (Array.isArray(j)) {
  console.log('ARRAY len', j.length, 'first:', s(j[0], 300));
  process.exit(0);
}
const sheetKeys = Object.keys(j);
console.log('top-level keys (', sheetKeys.length, '):', JSON.stringify(sheetKeys.slice(0, 30)));

for (const sk of sheetKeys) {
  if (onlySheet && sk !== onlySheet) continue;
  const sv = j[sk];
  const wrap = sv && typeof sv === 'object' && !Array.isArray(sv) ? Object.values(sv) : [];
  const isRecMap = wrap.length > 0 && wrap.filter((v) => v && typeof v === 'object' && !Array.isArray(v)).length / wrap.length > 0.5;
  console.log('\n--- sheet [' + sk + '] type=' + t(sv) + (isRecMap ? ' RECORD_MAP' : '') + ' n=' + (wrap.length || (Array.isArray(sv) ? sv.length : 1)));
  if (!isRecMap) {
    if (Array.isArray(sv)) { console.log('    arr sample:', s(sv[0], 300)); continue; }
    if (sv && typeof sv === 'object') {
      for (const [k, v] of Object.entries(sv).slice(0, 60)) console.log('    ' + k.padEnd(26), t(v).padEnd(8), s(v, 110));
      continue;
    }
    console.log('    scalar:', s(sv));
    continue;
  }
  // field profile
  const ids = Object.keys(sv);
  const prof = new Map();
  for (const id of ids) {
    const rec = sv[id];
    if (!rec || typeof rec !== 'object') continue;
    for (const [k, v] of Object.entries(rec)) {
      if (!prof.has(k)) prof.set(k, { types: {}, samples: [], min: null, max: null, n: 0, dist: new Set() });
      const pr = prof.get(k);
      pr.n++;
      pr.types[t(v)] = (pr.types[t(v)] || 0) + 1;
      if (typeof v === 'number') { if (pr.min === null || v < pr.min) pr.min = v; if (pr.max === null || v > pr.max) pr.max = v; }
      if (pr.dist.size < 500) pr.dist.add(typeof v === 'object' ? s(v, 60) : v);
      else pr.distCapped = true;
      if (pr.samples.length < maxSamples && !pr.samples.includes(s(v, 70))) pr.samples.push(s(v, 70));
    }
  }
  console.log('    records=' + ids.length + ' fields=' + prof.size + ' idRange=' + ids[0] + '..' + ids[ids.length - 1]);
  for (const [k, pr] of prof) {
    const tt = Object.entries(pr.types).map(([a, b]) => a + ':' + b).join(',');
    const range = pr.min !== null ? ` min=${pr.min} max=${pr.max}` : '';
    const dist = pr.dist.size <= 8 ? ' vals=' + JSON.stringify([...pr.dist].slice(0, 8)) : ' distinct=' + pr.dist.size + (pr.distCapped ? '+ (上限，非真实值)' : '');
    console.log('      ' + k.padEnd(22) + tt.padEnd(16) + ('n=' + pr.n).padEnd(8) + range.padEnd(26) + dist);
    console.log('          ex: ' + pr.samples.join(' | '));
  }
}
