#!/usr/bin/env node
/**
 * analyze_relations.js -- 外键/枚举/公共字段 关系分析
 *
 * 产出（默认 ../docs/reverse/）：
 *   config-relations.json   id 空间 + 推断出的外键关系 + 全局字段词频 + 奖励/条件描述符枚举
 *
 * 只读 server/data/config。
 */
'use strict';
const fs = require('fs');
const path = require('path');

const WS = path.resolve(__dirname, '..');
const GAME_DIR = path.join(WS, 'server/data/config/config');
const ROOT_DIR = path.join(WS, 'server/data/config/root');
const OUT = path.join(WS, 'docs/reverse');

/* ---------------- 通用 ---------------- */
function isPlainObject(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }
function isRecordMap(o) {
  const vals = Object.values(o);
  if (!vals.length) return false;
  let n = 0;
  for (const v of vals) { if (isPlainObject(v)) n++; else if (Array.isArray(v)) return false; }
  return n / vals.length > 0.5;
}
/** 把任意表展开成 [ {sheet, id, rec} ] */
function* records(table) {
  if (Array.isArray(table)) { for (let i = 0; i < table.length; i++) if (isPlainObject(table[i])) yield { sheet: '(top)', id: String(i), rec: table[i] }; return; }
  if (!isPlainObject(table)) return;
  if (Object.values(table).every((v) => !isPlainObject(v) && !Array.isArray(v))) return; // 扁平常量
  for (const [sk, sv] of Object.entries(table)) {
    if (isPlainObject(sv)) {
      if (isRecordMap(sv)) { for (const [id, rec] of Object.entries(sv)) if (isPlainObject(rec)) yield { sheet: sk, id, rec }; }
      else yield { sheet: sk, id: '(single)', rec: sv };
    }
  }
}

/* ---------------- 载入全部表 ---------------- */
const tables = {};
for (const dir of [GAME_DIR, ROOT_DIR]) {
  for (const f of fs.readdirSync(dir)) {
    if (!f.endsWith('.json')) continue;
    try { tables[f] = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); }
    catch (e) { /* skip */ }
  }
}
console.log('loaded tables:', Object.keys(tables).length);

/* ---------------- 1. id 空间 ---------------- */
// 语义 id 空间：表的「业务主键」集合，用于反查外键指向
const ID_SPACES = {
  item: { file: 'item_data.json', sheet: 'get_data', desc: '道具/货币 base_id' },
  hero: { file: 'hero_data.json', sheet: 'heroBase', desc: '武将 base_id' },
  skill: { file: 'skill_data.json', sheet: 'skillData', desc: '技能 id' },
  buff: { file: 'skill_buff_data.json', sheet: 'buffData', desc: 'buff id' },
  dungeon: { file: 'dungeon_data.json', sheet: 'baseConfig', desc: '关卡/副本 id' },
  unit: { file: 'unit_data.json', sheet: 'unit', desc: '战斗单位 id' },
  ani: { file: 'effect_data.json', sheet: 'aniData', desc: '特效动画 id' },
  heroQuality: { file: 'hero_data.json', sheet: 'heroQuality', desc: '武将皮肤/品质模型 id' },
  picture: { file: 'image_data.json', desc: '头像/立绘 id' },
};
const idSpaces = {};
for (const [name, cfg] of Object.entries(ID_SPACES)) {
  const t = tables[cfg.file];
  if (!t) { console.log('  !! id space missing table', cfg.file); continue; }
  let node = cfg.sheet ? t[cfg.sheet] : t;
  if (!node && isPlainObject(t) && !cfg.sheet) {
    // 取第一个 record_map 作为兜底
    for (const v of Object.values(t)) if (isRecordMap(v)) { node = v; break; }
  }
  if (!node || !isPlainObject(node)) { console.log('  !! id space missing sheet', cfg.file, cfg.sheet); continue; }
  const ids = new Set(Object.keys(node));
  const nums = [...ids].filter((k) => /^\d+$/.test(k)).map(Number);
  idSpaces[name] = {
    desc: cfg.desc, file: cfg.file, sheet: cfg.sheet || '(top)',
    count: ids.size, min: nums.length ? Math.min(...nums) : null, max: nums.length ? Math.max(...nums) : null,
    sample: [...ids].slice(0, 12), set: ids,
  };
  console.log('  id space', name.padEnd(12), cfg.file.padEnd(26), ids.size, 'ids', nums.length ? `range ${Math.min(...nums)}..${Math.max(...nums)}` : '');
}

/* ---------------- 2. 外键推断 ---------------- */
// 收集所有标量字段的取值（限定名字像 id 的字段），并测量与各 id 空间的命中率
const ID_FIELD_RE = /(^|_)(id|ids|base_id|item_id|hero_id|skill_id|buff_id|dungeon_id|unit_id|ani_id|monster_id|award_id|gift_id|comb_id|soul_id|chip_id|horse_id|jade_id|weapon_id|rune_id|seal_id|talent_id|model_id|modelId|modelid|icon|icon_id|eqm_id|eqm|skin_id|stage_id|chapter_id|task_id|activity_id|shop_id|vip_id|lev_id|cfg_id|config_id|type_id|group_id|pack_id)$/i;

const fieldValues = new Map(); // key = file|sheet|field -> Map(value -> count)
function noteField(key, v) {
  if (typeof v !== 'number' && typeof v !== 'string') return;
  if (v === '' || v === null) return;
  if (!fieldValues.has(key)) fieldValues.set(key, new Map());
  const m = fieldValues.get(key);
  if (m.size > 4000 && !m.has(v)) return;
  m.set(v, (m.get(v) || 0) + 1);
}

const fieldFreq = new Map(); // 全局字段名词频
for (const [file, table] of Object.entries(tables)) {
  for (const { sheet, rec } of records(table)) {
    for (const [k, v] of Object.entries(rec)) {
      fieldFreq.set(k, (fieldFreq.get(k) || 0) + 1);
      if (ID_FIELD_RE.test(k)) noteField(file + '|' + sheet + '|' + k, v);
      // 逗号分隔的 id 列表
      if (typeof v === 'string' && /^\d+(,\d+)+$/.test(v) && ID_FIELD_RE.test(k + '_ids')) {
        for (const p of v.split(',')) noteField(file + '|' + sheet + '|' + k, p);
      }
    }
  }
}
console.log('id-like field/table pairs:', fieldValues.size);

// 计算命中率
const fkCandidates = [];
for (const [key, m] of fieldValues) {
  const total = [...m.values()].reduce((a, b) => a + b, 0);
  const distinct = [...m.keys()];
  const row = { field: key, distinct: distinct.length, occurrences: total, matches: {} };
  for (const [space, info] of Object.entries(idSpaces)) {
    let hit = 0;
    for (const v of distinct) if (info.set.has(String(v))) hit++;
    const rate = hit / distinct.length;
    if (hit > 0 && rate >= 0.5) row.matches[space] = { hit, rate: Number(rate.toFixed(3)) };
  }
  if (Object.keys(row.matches).length) fkCandidates.push(row);
}
fkCandidates.sort((a, b) => {
  const am = Math.max(...Object.values(a.matches).map((x) => x.rate));
  const bm = Math.max(...Object.values(b.matches).map((x) => x.rate));
  return bm - am || b.occurrences - a.occurrences;
});

/* ---------------- 3. 奖励/消耗/条件 描述符 ---------------- */
// 形如 {"0":{"type":"gain","label":"item","base_id":N,"bind":1,"num":N}} 或 {"0":{...,"target_value":"16"}}
const descriptorStats = {
  object_keys: {},
  type_values: {},
  label_values: {},
  cond_label_values: {},
  key_combos: {},
  sample_by_label: {},
  occurrences: 0,
};
function looksLikeDescriptor(o) {
  // o = { type, label, ... } 单个描述符
  return o && typeof o.type === 'string' && (typeof o.label === 'string' || o.label === undefined);
}
function harvestDescriptorCluster(obj, path) {
  const vals = Object.values(obj);
  if (!vals.length) return false;
  const descs = vals.filter((v) => isPlainObject(v) && looksLikeDescriptor(v));
  if (!descs.length || descs.length / vals.length < 0.8) return false;
  descriptorStats.occurrences += descs.length;
  for (const d of descs) {
    const keys = Object.keys(d).sort().join('+');
    descriptorStats.key_combos[keys] = (descriptorStats.key_combos[keys] || 0) + 1;
    for (const k of Object.keys(d)) descriptorStats.object_keys[k] = (descriptorStats.object_keys[k] || 0) + 1;
    const t = String(d.type);
    descriptorStats.type_values[t] = (descriptorStats.type_values[t] || 0) + 1;
    if (typeof d.label === 'string') {
      const bucket = t === 'cond' ? descriptorStats.cond_label_values : descriptorStats.label_values;
      bucket[d.label] = (bucket[d.label] || 0) + 1;
      if (!descriptorStats.sample_by_label[d.label]) {
        descriptorStats.sample_by_label[d.label] = { at: path, sample: JSON.stringify(d).slice(0, 200) };
      }
    }
  }
  return true;
}
function walkForDescriptors(v, path, depth) {
  if (depth > 3 || v === null || typeof v !== 'object') return;
  if (Array.isArray(v)) { for (const x of v) walkForDescriptors(x, path, depth + 1); return; }
  if (isPlainObject(v)) {
    if (harvestDescriptorCluster(v, path)) return;
    if (looksLikeDescriptor(v)) {
      descriptorStats.occurrences++;
      const t = String(v.type);
      descriptorStats.type_values[t] = (descriptorStats.type_values[t] || 0) + 1;
      const keys = Object.keys(v).sort().join('+');
      descriptorStats.key_combos[keys] = (descriptorStats.key_combos[keys] || 0) + 1;
      for (const k of Object.keys(v)) descriptorStats.object_keys[k] = (descriptorStats.object_keys[k] || 0) + 1;
      if (typeof v.label === 'string') {
        const bucket = t === 'cond' ? descriptorStats.cond_label_values : descriptorStats.label_values;
        bucket[v.label] = (bucket[v.label] || 0) + 1;
      }
      return;
    }
    for (const [k, x] of Object.entries(v)) walkForDescriptors(x, path + '.' + k, depth + 1);
  }
}
// data_protocol.json 的 {name,type} 描述符会污染统计（type 是 int32/string 等），显式排除
const DESCRIPTOR_SKIP = new Set(['data_protocol.json']);
for (const [file, table] of Object.entries(tables)) {
  if (DESCRIPTOR_SKIP.has(file)) continue;
  for (const { sheet, rec } of records(table)) {
    for (const [k, v] of Object.entries(rec)) {
      if (isPlainObject(v) || Array.isArray(v)) walkForDescriptors(v, file + ':' + sheet + '.' + k, 0);
    }
  }
}
// 排序输出
const sortObj = (o) => Object.fromEntries(Object.entries(o).sort((a, b) => b[1] - a[1]));

/* ---------------- 4. 输出 ---------------- */
const out = {
  generated_at_utc: new Date().toISOString(),
  note: '外键推断基于「业务主键集合」与「名字像 id 的字段取值」的命中率(>=0.5)。命中不代表一定有关联，需人工确认。',
  id_spaces: Object.fromEntries(
    Object.entries(idSpaces).map(([k, v]) => [k, { ...v, set: undefined }])
  ),
  fk_candidates: fkCandidates,
  global_field_frequency: sortObj(Object.fromEntries([...fieldFreq.entries()].slice(0, 0))) /* placeholder */,
  global_field_top: Object.entries([...fieldFreq.entries()].sort((a, b) => b[1] - a[1]).slice(0, 200)),
  global_field_total_distinct: fieldFreq.size,
  reward_descriptor: {
    occurrences: descriptorStats.occurrences,
    type_values: sortObj(descriptorStats.type_values),
    label_values: sortObj(descriptorStats.label_values),
    cond_label_values: sortObj(descriptorStats.cond_label_values),
    key_combos: sortObj(descriptorStats.key_combos),
    object_keys: sortObj(descriptorStats.object_keys),
    sample_by_label: descriptorStats.sample_by_label,
  },
};
fs.writeFileSync(path.join(OUT, 'config-relations.json'), JSON.stringify(out, null, 1), 'utf8');

console.log('\n=== reward descriptor ===');
console.log('occurrences:', descriptorStats.occurrences);
console.log('type values:', JSON.stringify(sortObj(descriptorStats.type_values)));
console.log('label values:', JSON.stringify(sortObj(descriptorStats.label_values)));
console.log('cond labels:', JSON.stringify(sortObj(descriptorStats.cond_label_values)));
console.log('key combos:', JSON.stringify(sortObj(descriptorStats.key_combos)));
console.log('\n=== top FK candidates ===');
for (const c of fkCandidates.slice(0, 45)) {
  console.log('  ' + c.field.padEnd(58), 'distinct=' + String(c.distinct).padStart(5), JSON.stringify(c.matches));
}
console.log('\n=== top global fields ===');
for (const [k, n] of out.global_field_top.slice(0, 70)) console.log('  ' + k.padEnd(26), n);
console.log('\nwrote', path.join(OUT, 'config-relations.json'));
