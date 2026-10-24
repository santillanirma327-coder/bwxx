#!/usr/bin/env node
/**
 * dump_many.js -- 批量导出多张表的紧凑字段画像到一个文件（单进程，无子进程）。
 * 用法: node dump_many.js <outFile> [table1 table2 ...] [--group=hero|dungeon|item|combat|role|global|economy|progress|units|all]
 */
'use strict';
const fs = require('fs');
const path = require('path');

const WS = path.resolve(__dirname, '..');
const DIR = path.join(WS, 'server/data/config/config');
const ROOTDIR = path.join(WS, 'server/data/config/root');

const GROUPS = {
  hero: ['hero_data.json','hero_method_data.json','hero_eqm_data.json','hero_horse_data.json','hero_jade_data.json','hero_jinnang_data.json','hero_rune_data.json','hero_sbk_draw_data.json','hero_seal_data.json','hero_seal_destiny_data.json','hero_skin_data.json','hero_soul_book_data.json','hero_talent_data.json','hero_weapon_data.json','hero_attic_data.json','hero_brave_soul_data.json','hero_change_data.json'],
  dungeon: ['dungeon_data.json','dungeon_flame_path_data.json','dungeon_rune_data.json'],
  item: ['item_data.json','item_gift_data.json'],
  combat: ['skill_data.json','skill_buff_data.json','effect_data.json','comb_data.json','tactics_data.json','fight_scene_data.json'],
  role: ['base_data.json','exp_data.json','new_data.json','role_base_exp_data.json','world_level_data.json','op_lev_award_data.json','client_data.json','system_data.json','error_code_data.json','description.json'],
  global: ['DynamicConfig.json','InsideListConfig.json'],
  economy: ['charge_data.json','charge_first_acc_data.json','charge_fund_data.json','shop_data.json','vip_data.json','open_gift_data.json','one_gold_gift_data.json','grow_gift_data.json','charge_time_limit_gift_data.json'],
  progress: ['achieve_data.json','daily_task_data.json','main_guard_data.json','god_animal_data.json','maze_data.json','trial_data.json','hard_tower_data.json','treasure_data.json','designation_data.json','dragon_vein_data.json','figure_data.json','animal_soul_data.json','arena_data.json','guild_data.json','guild_boss_data.json','guild_skill_data.json','guild_dungeon_data.json'],
  units: ['unit_data.json','activity_boss_data.json','year_beast_data.json'],
};

/* ---------------- 画像逻辑（与 dump_table.js 相同，内联以避免子进程） ---------------- */
function t(v) {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array[' + v.length + ']';
  return typeof v === 'number' ? (Number.isInteger(v) ? 'int' : 'float') : typeof v;
}
function s(v, n) {
  n = n || 90;
  let x;
  if (Array.isArray(v)) x = '[' + v.length + '] ' + JSON.stringify(v.slice(0, 3));
  else x = JSON.stringify(v);
  if (x === undefined) x = 'undefined';
  return x.length > n ? x.slice(0, n) + '…' : x;
}
function isPlainObject(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }

function dumpTable(file, maxSamples) {
  let p = path.join(DIR, file);
  if (!fs.existsSync(p)) p = path.join(ROOTDIR, file);
  if (!fs.existsSync(p)) return '### MISSING TABLE: ' + file;
  const L = [];
  let j;
  try { j = JSON.parse(fs.readFileSync(p, 'utf8')); }
  catch (e) { return '### PARSE ERROR ' + file + ': ' + e.message; }
  L.push('### file: ' + file + '  size: ' + fs.statSync(p).size);
  if (Array.isArray(j)) {
    L.push('SHAPE: array len=' + j.length + ' first: ' + s(j[0], 300));
    return L.join('\n');
  }
  if (!isPlainObject(j)) { L.push('SHAPE: scalar ' + s(j)); return L.join('\n'); }
  const sheetKeys = Object.keys(j);
  L.push('SHAPE: sheet_wrapped sheets=' + sheetKeys.length + ' keys=' + JSON.stringify(sheetKeys));
  for (const sk of sheetKeys) {
    const sv = j[sk];
    if (Array.isArray(sv)) { L.push('--- sheet [' + sk + '] ARRAY n=' + sv.length + ' sample: ' + s(sv[0], 240)); continue; }
    if (!isPlainObject(sv)) { L.push('--- sheet [' + sk + '] SCALAR = ' + s(sv, 200)); continue; }
    const vals = Object.values(sv);
    const isRecMap = vals.length > 0 && vals.filter(isPlainObject).length / vals.length > 0.5;
    if (!isRecMap) {
      L.push('--- sheet [' + sk + '] FLAT/SINGLE fields=' + Object.keys(sv).length);
      for (const [k, v] of Object.entries(sv).slice(0, 80)) L.push('      ' + k.padEnd(24) + t(v).padEnd(10) + s(v, 90));
      continue;
    }
    const ids = Object.keys(sv);
    const prof = new Map();
    for (const id of ids) {
      const rec = sv[id];
      if (!isPlainObject(rec)) continue;
      for (const [k, v] of Object.entries(rec)) {
        if (!prof.has(k)) prof.set(k, { types: {}, samples: [], min: null, max: null, n: 0, dist: new Set() });
        const pr = prof.get(k);
        pr.n++;
        pr.types[t(v)] = (pr.types[t(v)] || 0) + 1;
        if (typeof v === 'number') { if (pr.min === null || v < pr.min) pr.min = v; if (pr.max === null || v > pr.max) pr.max = v; }
        if (pr.dist.size < 400) pr.dist.add(isPlainObject(v) || Array.isArray(v) ? s(v, 60) : v);
        else pr.distCapped = true;
        if (pr.samples.length < maxSamples && !pr.samples.includes(s(v, 70))) pr.samples.push(s(v, 70));
      }
    }
    L.push('--- sheet [' + sk + '] RECORD_MAP records=' + ids.length + ' fields=' + prof.size + ' keyRange=' + ids[0] + '..' + ids[ids.length - 1]);
    for (const [k, pr] of prof) {
      const tt = Object.entries(pr.types).map((a) => a[0] + ':' + a[1]).join(',');
      const range = pr.min !== null ? ' min=' + pr.min + ' max=' + pr.max : '';
      const dist = pr.dist.size <= 8 ? ' vals=' + JSON.stringify([...pr.dist].slice(0, 8)) : ' distinct=' + pr.dist.size + (pr.distCapped ? '+ (上限，非真实值)' : '');
      L.push('      ' + k.padEnd(22) + tt.padEnd(16) + ('n=' + pr.n).padEnd(8) + range.padEnd(26) + dist);
      L.push('          ex: ' + pr.samples.join(' | '));
    }
  }
  return L.join('\n');
}

const outFile = process.argv[2];
const rest = process.argv.slice(3);
const g = rest.find((a) => a.startsWith('--group='));
let list;
if (g) {
  const name = g.split('=')[1];
  list = name === 'all' ? fs.readdirSync(DIR).filter((f) => f.endsWith('.json')).sort() : GROUPS[name] || [];
} else list = rest.filter((a) => !a.startsWith('--'));
if (!outFile || !list.length) { console.error('usage: node dump_many.js <outFile> [tables...|--group=NAME]'); process.exit(1); }

const maxSamples = Number((rest.find((a) => a.startsWith('--samples=')) || '--samples=1').split('=')[1]);
const chunks = list.map((f) => dumpTable(f, maxSamples));
fs.writeFileSync(outFile, chunks.join('\n\n'), 'utf8');
console.log('wrote', outFile, 'tables:', list.length, 'bytes:', fs.statSync(outFile).size);
