#!/usr/bin/env node
/**
 * analyze_configs.js -- 《霸王雄心》1.01.92 客户端配置表批量扫描器
 *
 * 用途：为服务端重写整理“游戏配置表清单 + 关键表结构”。
 * 只读：不修改 server/data/config 下任何文件。
 *
 * 输出（默认 ../docs/reverse/）：
 *   config-tables-full.json   全部表完整字段清单（机器可读）
 *   config-tables-inventory.csv 表清单 CSV（按记录数排序）
 *   config-tables-summary.json  摘要数字（文档用）
 *   key-tables-detail.json     重点表逐字段详解
 *   id-columns.json            id 列/外键候选画像
 *
 * 用法：
 *   node analyze_configs.js [--configRoot=<dir>] [--out=<dir>]
 *
 * 配置表结构约定（本作特有，3 种形态）：
 *   A. sheet 包裹：  { "<sheetKey>": { "<recordId>": {字段...} } }   —— 绝大多数
 *      sheetKey 多为 "1","2",... 表示同一文件内的多张子表；少数为语义名（如 "system_icon"）
 *   B. 扁平常量：    { "key": scalar, ... }                        —— 如 global/DynamicConfig.json
 *   C. 数组：        [ scalar | object, ... ]                      —— 如 description.json
 */
'use strict';

const fs = require('fs');
const path = require('path');

/* ------------------------------------------------------------------ */
/* CLI                                                                 */
/* ------------------------------------------------------------------ */
function parseArgs(argv) {
  const out = {};
  for (const a of argv.slice(2)) {
    const m = /^--([^=]+)(?:=(.*))?$/.exec(a);
    if (m) out[m[1]] = m[2] === undefined ? true : m[2];
  }
  return out;
}
const ARGS = parseArgs(process.argv);
const WS = path.resolve(__dirname, '..');
const CONFIG_ROOT = ARGS.configRoot || path.join(WS, 'server/data/config');
const OUT_DIR = ARGS.out || path.join(WS, 'docs/reverse');

const GAME_DIR = path.join(CONFIG_ROOT, 'config');   // 游戏数值表（含 global）
const ROOT_DIR = path.join(CONFIG_ROOT, 'root');     // 资源/主题清单
const ASSET_DIR = path.join(CONFIG_ROOT, 'assets');  // 纯客户端表现资源

/* ------------------------------------------------------------------ */
/* 通用工具                                                            */
/* ------------------------------------------------------------------ */
const MAX_STR = 120;
const MAX_SAMPLES = 6;

function truncStr(s) {
  return s.length > MAX_STR ? s.slice(0, MAX_STR) + '…' : s;
}
function typeOf(v) {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  const t = typeof v;
  if (t === 'number') return Number.isInteger(v) ? 'int' : 'float';
  return t; // string | boolean | object
}
function sampleOf(v) {
  if (v === null) return null;
  if (Array.isArray(v)) return '[' + v.length + ']';
  if (typeof v === 'object') return '{' + Object.keys(v).join(',') + '}';
  if (typeof v === 'string') return truncStr(v);
  return v;
}
function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}
/** 判断一张 sheet 是否为 id -> 记录对象 的映射 */
function isRecordMap(obj) {
  const vals = Object.values(obj);
  if (vals.length === 0) return false;
  let objCount = 0;
  for (const v of vals) {
    if (isPlainObject(v)) objCount++;
    else if (Array.isArray(v)) return false;
  }
  return objCount / vals.length > 0.5;
}
/** 判断是否为 纯常量映射（所有值都是标量） */
function isFlatMap(obj) {
  return Object.values(obj).every((v) => !isPlainObject(v) && !Array.isArray(v));
}
/** 是否为“单条记录”（字段名不是 id、值混合但数量少且无对象） */
function looksLikeSingleRecord(obj) {
  const keys = Object.keys(obj);
  if (keys.length === 0 || keys.length > 60) return false;
  const idLike = keys.filter((k) => /^\d+$/.test(k)).length;
  return idLike / keys.length < 0.5;
}

/* ------------------------------------------------------------------ */
/* 字段画像                                                            */
/* ------------------------------------------------------------------ */
function newFieldProfile(name) {
  return {
    name,
    present: 0,
    missing: 0,
    types: {},
    nulls: 0,
    samples: [],
    numericMin: null,
    numericMax: null,
    distinct: new Set(),
    distinctTruncated: false,
    nestedKeys: null,
  };
}
function pushSample(fp, v) {
  const s = JSON.stringify(sampleOf(v));
  if (s !== undefined && !fp.samples.includes(s) && fp.samples.length < MAX_SAMPLES) fp.samples.push(s);
}
function observe(fp, v) {
  fp.present++;
  const t = typeOf(v);
  fp.types[t] = (fp.types[t] || 0) + 1;
  if (v === null || v === undefined) {
    fp.nulls++;
    return;
  }
  if (t === 'int' || t === 'float') {
    if (fp.numericMin === null || v < fp.numericMin) fp.numericMin = v;
    if (fp.numericMax === null || v > fp.numericMax) fp.numericMax = v;
  }
  if (t === 'object') {
    if (!fp.nestedKeys) fp.nestedKeys = new Set();
    for (const k of Object.keys(v)) if (fp.nestedKeys.size < 40) fp.nestedKeys.add(k);
  }
  if (t === 'array' && v.length && isPlainObject(v[0])) {
    if (!fp.nestedKeys) fp.nestedKeys = new Set();
    for (const k of Object.keys(v[0])) if (fp.nestedKeys.size < 40) fp.nestedKeys.add('[]' + k);
  }
  // distinct 采样（上限防爆内存）
  if (fp.distinct.size < 2000) fp.distinct.add(typeof v === 'object' ? sampleOf(v) : v);
  else fp.distinctTruncated = true;
  pushSample(fp, v);
}
function finalizeField(fp, totalRecords) {
  const o = {
    name: fp.name,
    types: fp.types,
    present: fp.present,
    missing: fp.missing,
    nulls: fp.nulls,
    distinct_count: fp.distinct.size,
    // true 表示 distinct 集合触达采样上限(2000)，distinct_count 是下界而非精确值
    distinct_capped: fp.distinctTruncated,
  };
  if (fp.numericMin !== null) {
    o.min = fp.numericMin;
    o.max = fp.numericMax;
  }
  o.samples = fp.samples;
  if (fp.nestedKeys) o.nested_keys = [...fp.nestedKeys].sort();
  if (fp.distinct.size <= 12) {
    o.distinct_values = [...fp.distinct].map((x) => (typeof x === 'string' ? truncStr(x) : x)).sort((a, b) => String(a).localeCompare(String(b)));
  }
  return o;
}

/* ------------------------------------------------------------------ */
/* 表级扫描                                                            */
/* ------------------------------------------------------------------ */
/**
 * 扫描一个 sheet 的 {recordId: recordObj} 映射
 */
function scanRecordMap(map) {
  const ids = Object.keys(map);
  const fields = new Map();
  let nestedDepth = 0;
  let maxFieldsPerRecord = 0;

  for (const id of ids) {
    const rec = map[id];
    if (!isPlainObject(rec)) continue;
    const keys = Object.keys(rec);
    if (keys.length > maxFieldsPerRecord) maxFieldsPerRecord = keys.length;
    for (const k of keys) {
      if (!fields.has(k)) fields.set(k, newFieldProfile(k));
      observe(fields.get(k), rec[k]);
    }
  }
  // 计算 missing：未在所有记录出现的字段
  for (const fp of fields.values()) fp.missing = ids.length - fp.present;

  // 递归看一层嵌套对象是否有更深结构
  for (const rec of Object.values(map)) {
    if (!isPlainObject(rec)) continue;
    for (const v of Object.values(rec)) {
      if (isPlainObject(v) || (Array.isArray(v) && v.length && isPlainObject(v[0]))) nestedDepth = Math.max(nestedDepth, 1);
    }
  }

  // 主键列探测：哪一列的字符串值 == map 的 key
  let idColumn = null;
  const candidateCols = [...fields.keys()].filter((k) => /(^|_)id$|^id$|_id$/.test(k));
  for (const col of candidateCols) {
    let hit = 0;
    for (const id of ids) {
      const rec = map[id];
      if (isPlainObject(rec) && String(rec[col]) === String(id)) hit++;
    }
    if (hit / ids.length > 0.95) {
      idColumn = col;
      break;
    }
  }
  // key 是否为纯数字
  const numericKeys = ids.filter((k) => /^\d+$/.test(k)).length;
  const keyNums = ids.filter((k) => /^\d+$/.test(k)).map(Number);
  const keyGaps = [];
  if (numericKeys === ids.length && keyNums.length > 1) {
    keyNums.sort((a, b) => a - b);
    let gaps = 0;
    for (let i = 1; i < keyNums.length; i++) if (keyNums[i] !== keyNums[i - 1] + 1) gaps++;
    if (gaps) keyGaps.push({ gaps, min: keyNums[0], max: keyNums[keyNums.length - 1] });
  }

  const fieldList = [...fields.values()].map((fp) => finalizeField(fp, ids.length));
  fieldList.sort((a, b) => a.name.localeCompare(b.name));
  return {
    record_count: ids.length,
    id_key_numeric: numericKeys === ids.length,
    id_key_min: keyNums.length ? Math.min(...keyNums) : null,
    id_key_max: keyNums.length ? Math.max(...keyNums) : null,
    key_gap_info: keyGaps,
    id_column: idColumn,
    max_fields_per_record: maxFieldsPerRecord,
    nested_object_depth: nestedDepth,
    field_count: fieldList.length,
    fields: fieldList,
  };
}

function scanTable(fileName, absPath) {
  const raw = fs.readFileSync(absPath, 'utf8');
  const bytes = Buffer.byteLength(raw, 'utf8');
  let json;
  let parseError = null;
  try {
    json = JSON.parse(raw);
  } catch (e) {
    parseError = String(e.message);
  }
  const t = {
    file: fileName,
    bytes,
    parse_error: parseError,
    shape: null,
    sheet_count: 0,
    record_count: 0,
    total_field_occurrences: 0,
    global_field_count: 0,
    global_fields: [],
    sheets: [],
  };
  if (parseError) return t;

  // ---- 形态判定 ----
  if (Array.isArray(json)) {
    t.shape = 'array';
    t.sheet_count = 1;
    const itemTypes = {};
    for (const v of json) itemTypes[typeOf(v)] = (itemTypes[typeOf(v)] || 0) + 1;
    t.sheets.push({
      sheet: '(top)',
      kind: 'array',
      record_count: json.length,
      element_types: itemTypes,
      sample_first: JSON.stringify(sampleOf(json[0])),
        sample_last: JSON.stringify(sampleOf(json[json.length - 1])),
      fields: isPlainObject(json[0]) ? scanRecordMap(Object.fromEntries(json.map((v, i) => [i, v]))).fields : [],
    });
    t.record_count = json.length;
    return t;
  }

  if (!isPlainObject(json)) {
    t.shape = 'scalar';
    t.sheets.push({ sheet: '(top)', kind: 'scalar', value: sampleOf(json) });
    return t;
  }

  // 顶层：扁平常量 还是 sheet 包裹？
  if (isFlatMap(json)) {
    t.shape = 'flat_constants';
    t.sheet_count = 1;
    const map = {};
    for (const [k, v] of Object.entries(json)) map[k] = { value: v };
    const sc = scanRecordMap(map);
    t.sheets.push({ sheet: '(top)', kind: 'flat_constants', ...sc });
    t.record_count = sc.record_count;
    t.global_field_count = sc.field_count;
    t.global_fields = sc.fields;
    t.total_field_occurrences = sc.fields.reduce((a, f) => a + f.present, 0);
    return t;
  }

  // sheet 包裹形态
  const sheetKeys = Object.keys(json);
  t.shape = 'sheet_wrapped';
  const allFieldNames = new Set();
  let totalRecords = 0;
  for (const sk of sheetKeys) {
    const sv = json[sk];
    if (Array.isArray(sv)) {
      t.sheets.push({
        sheet: sk,
        kind: 'array',
        record_count: sv.length,
        element_types: sv.reduce((acc, v) => ((acc[typeOf(v)] = (acc[typeOf(v)] || 0) + 1), acc), {}),
        sample_first: JSON.stringify(sampleOf(sv[0])),
        fields: [],
      });
      totalRecords += sv.length;
      continue;
    }
    if (isPlainObject(sv)) {
      if (isRecordMap(sv)) {
        const sc = scanRecordMap(sv);
        t.sheets.push({ sheet: sk, kind: 'record_map', ...sc });
        totalRecords += sc.record_count;
        for (const f of sc.fields) allFieldNames.add(f.name);
      } else if (isFlatMap(sv)) {
        const map = {};
        for (const [k, v] of Object.entries(sv)) map[k] = { value: v };
        const sc = scanRecordMap(map);
        t.sheets.push({ sheet: sk, kind: 'flat_constants', ...sc });
        totalRecords += sc.record_count;
        for (const f of sc.fields) allFieldNames.add(f.name);
      } else {
        // 单条记录（字段名 -> 值/对象）
        const sc = scanRecordMap({ __single__: sv });
        t.sheets.push({ sheet: sk, kind: 'single_record', ...sc });
        totalRecords += 1;
        for (const f of sc.fields) allFieldNames.add(f.name);
      }
      continue;
    }
    // 标量值 sheet
    t.sheets.push({ sheet: sk, kind: 'scalar', value: sampleOf(sv) });
  }
  t.sheet_count = sheetKeys.length;
  t.record_count = totalRecords;
  t.global_field_count = allFieldNames.size;
  t.global_fields = [...allFieldNames].sort();
  t.total_field_occurrences = t.sheets.reduce(
    (a, s) => a + (s.fields || []).reduce((b, f) => b + f.present, 0),
    0
  );
  return t;
}

/* ------------------------------------------------------------------ */
/* 主流程                                                              */
/* ------------------------------------------------------------------ */
function listJson(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .sort();
}

function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });

  const results = { generated_at_utc: new Date().toISOString(), config_root: CONFIG_ROOT, groups: {} };

  const groups = [
    { name: 'game', dir: GAME_DIR, note: '游戏数值表（含 global 常量表）' },
    { name: 'root', dir: ROOT_DIR, note: '资源/主题清单（纯客户端表现层）' },
  ];

  for (const g of groups) {
    const files = listJson(g.dir);
    const tables = [];
    for (const f of files) {
      try {
        tables.push(scanTable(f, path.join(g.dir, f)));
      } catch (e) {
        tables.push({ file: f, error: String(e.message) });
      }
    }
    results.groups[g.name] = { note: g.note, dir: g.dir, file_count: files.length, tables };
  }

  // 资源目录只统计数量（531 个纯前端资源，不做字段扫描）
  const assetFiles = listJson(ASSET_DIR);
  results.groups.assets = {
    note: '纯客户端表现资源（骨骼/贴图/UI 布局），服务端无需加载',
    dir: ASSET_DIR,
    file_count: assetFiles.length,
    total_bytes: assetFiles.reduce((a, f) => a + fs.statSync(path.join(ASSET_DIR, f)).size, 0),
    tables: [],
  };

  // ---- 全量表清单 JSON ----
  const fullPath = path.join(OUT_DIR, 'config-tables-full.json');
  fs.writeFileSync(fullPath, JSON.stringify(results, null, 1), 'utf8');

  // ---- CSV ----
  const rows = [['group', 'file', 'bytes', 'shape', 'sheet_count', 'record_count', 'global_field_count', 'field_occurrences', 'sheets_detail']];
  for (const gname of ['game', 'root', 'assets']) {
    const g = results.groups[gname];
    for (const t of g.tables) {
      const sheetsDetail = (t.sheets || [])
        .map((s) => `${s.sheet}:${s.kind}:${s.record_count || 0}r/${(s.fields || []).length}f`)
        .join(' | ');
      rows.push([
        gname,
        t.file,
        t.bytes,
        t.shape || '',
        t.sheet_count || 0,
        t.record_count || 0,
        t.global_field_count || 0,
        t.total_field_occurrences || 0,
        sheetsDetail,
      ]);
    }
  }
  const csv = rows
    .slice(1)
    .sort((a, b) => b[5] - a[5])
    .map((r) => r.map((c) => (/[",\n]/.test(String(c)) ? '"' + String(c).replace(/"/g, '""') + '"' : c)).join(','))
    .join('\n');
  fs.writeFileSync(path.join(OUT_DIR, 'config-tables-inventory.csv'), rows[0].join(',') + '\n' + csv, 'utf8');

  // ---- 摘要 ----
  const gameTables = results.groups.game.tables.filter((t) => !t.parse_error);
  const byRecords = [...gameTables].sort((a, b) => b.record_count - a.record_count);
  const byBytes = [...gameTables].sort((a, b) => b.bytes - a.bytes);
  const byComplexity = [...gameTables].sort(
    (a, b) => (b.global_field_count || 0) - (a.global_field_count || 0) || (b.total_field_occurrences || 0) - (a.total_field_occurrences || 0)
  );
  const shapeCount = {};
  for (const t of gameTables) shapeCount[t.shape] = (shapeCount[t.shape] || 0) + 1;

  const summary = {
    generated_at_utc: results.generated_at_utc,
    game_table_count: gameTables.length,
    game_total_bytes: gameTables.reduce((a, t) => a + t.bytes, 0),
    game_total_records: gameTables.reduce((a, t) => a + (t.record_count || 0), 0),
    root_table_count: results.groups.root.file_count,
    asset_json_count: assetFiles.length,
    asset_total_bytes: results.groups.assets.total_bytes,
    shape_distribution: shapeCount,
    parse_errors: gameTables.filter((t) => t.parse_error).map((t) => t.file),
    top_by_records: byRecords.slice(0, 60).map((t) => ({ file: t.file, records: t.record_count, bytes: t.bytes, fields: t.global_field_count })),
    top_by_bytes: byBytes.slice(0, 25).map((t) => ({ file: t.file, records: t.record_count, bytes: t.bytes, fields: t.global_field_count })),
    top_by_complexity: byComplexity.slice(0, 25).map((t) => ({ file: t.file, fields: t.global_field_count, occurrences: t.total_field_occurrences, records: t.record_count })),
  };
  fs.writeFileSync(path.join(OUT_DIR, 'config-tables-summary.json'), JSON.stringify(summary, null, 1), 'utf8');

  console.log('game tables:', gameTables.length, 'bytes:', summary.game_total_bytes, 'records:', summary.game_total_records);
  console.log('shapes:', JSON.stringify(shapeCount));
  console.log('root:', results.groups.root.file_count, 'assets:', assetFiles.length);
  console.log('parse errors:', JSON.stringify(summary.parse_errors));
  console.log('TOP 20 by records:');
  for (const t of summary.top_by_records.slice(0, 20)) console.log('  ', t.file.padEnd(44), String(t.records).padStart(7), 'rec', String(t.bytes).padStart(9), 'B', String(t.fields).padStart(3), 'f');
  console.log('TOP 12 by complexity:');
  for (const t of summary.top_by_complexity.slice(0, 12)) console.log('  ', t.file.padEnd(44), String(t.fields).padStart(3), 'f', String(t.occurrences).padStart(8), 'occ', String(t.records).padStart(6), 'rec');
  console.log('wrote ->', fullPath);
}

main();
