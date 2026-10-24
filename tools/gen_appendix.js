#!/usr/bin/env node
/**
 * gen_appendix.js -- 由 config-tables-full.json 生成 Markdown 附录：
 *   docs/reverse/config-tables-appendix.md   全部 145 张表的 sheet 结构 + 字段清单
 *   docs/reverse/config-tables-top60.csv     按记录数排序的前 60 张（文档内嵌用）
 * 同时向 stdout 打印紧凑结构地图（便于人读，不含示例值）。
 *
 * 用法: node gen_appendix.js [--map] [--filter=hero]
 */
'use strict';
const fs = require('fs');
const path = require('path');

const WS = path.resolve(__dirname, '..');
const OUT = path.join(WS, 'docs/reverse');
const full = JSON.parse(fs.readFileSync(path.join(OUT, 'config-tables-full.json'), 'utf8'));

const onlyMap = process.argv.includes('--map');
const filterArg = (process.argv.find((a) => a.startsWith('--filter=')) || '').split('=')[1] || null;

const all = [];
for (const g of ['game', 'root']) {
  for (const t of full.groups[g].tables || []) all.push({ group: g, ...t });
}

function fmtBytes(n) {
  return n >= 1048576 ? (n / 1048576).toFixed(2) + 'MB' : n >= 1024 ? (n / 1024).toFixed(1) + 'KB' : n + 'B';
}

/* ---------------- 结构地图（紧凑） ---------------- */
if (onlyMap) {
  for (const t of all) {
    if (filterArg && !t.file.includes(filterArg)) continue;
    console.log('\n## ' + t.file + '  [' + fmtBytes(t.bytes) + ', ' + t.shape + ', sheets=' + t.sheet_count + ', rec=' + t.record_count + ']');
    for (const s of t.sheets || []) {
      if (s.kind === 'scalar') { console.log('   - ' + s.sheet + ' : scalar'); continue; }
      if (s.kind === 'array') { console.log('   - ' + s.sheet + ' : array n=' + s.record_count); continue; }
      const fnames = (s.fields || []).map((f) => f.name);
      console.log('   - ' + s.sheet + ' [' + s.kind + '] rec=' + s.record_count + ' fields(' + fnames.length + '): ' + fnames.join(', '));
    }
  }
  process.exit(0);
}

/* ---------------- 附录 Markdown ---------------- */
const L = [];
L.push('# 附录：配置表完整结构清单（自动生成）');
L.push('');
L.push('> 由 `tools/gen_appendix.js` 从 `config-tables-full.json` 生成，请勿手改。');
L.push('> 字段后的 `?` 表示并非所有记录都有该字段（稀疏字段）。');
L.push('');
L.push('生成时间(UTC)：' + full.generated_at_utc);
L.push('');
const sortedAll = [...all].sort((a, b) => (b.record_count || 0) - (a.record_count || 0));

for (const t of sortedAll) {
  L.push('## `' + t.file + '`');
  L.push('');
  L.push('| 属性 | 值 |');
  L.push('| --- | --- |');
  L.push('| 分组 | ' + t.group + ' |');
  L.push('| 字节 | ' + t.bytes + ' (' + fmtBytes(t.bytes) + ') |');
  L.push('| 顶层形态 | ' + t.shape + ' |');
  L.push('| sheet 数 | ' + t.sheet_count + ' |');
  L.push('| 记录总数 | ' + t.record_count + ' |');
  L.push('| 全局字段数 | ' + t.global_field_count + ' |');
  L.push('');
  for (const s of t.sheets || []) {
    L.push('### sheet `' + s.sheet + '` — ' + s.kind + (s.record_count !== undefined ? '，记录 ' + s.record_count : ''));
    L.push('');
    if (s.kind === 'scalar') { L.push('标量值：`' + JSON.stringify(s.value) + '`'); L.push(''); continue; }
    if (s.kind === 'array') {
      L.push('数组长度 ' + s.record_count + '，元素类型分布：`' + JSON.stringify(s.element_types) + '`');
      L.push('');
      if (s.sample_first) L.push('首个元素：`' + s.sample_first + '`');
      L.push('');
      continue;
    }
    if (!s.fields || !s.fields.length) { L.push('（无字段画像）'); L.push(''); continue; }
    if (s.id_column) L.push('主键列：`' + s.id_column + '`；key 数值范围 ' + s.id_key_min + '..' + s.id_key_max + (s.id_key_numeric ? '' : '（key 非纯数字）'));
    if (s.key_gap_info && s.key_gap_info.length) L.push('key 存在跳号：' + JSON.stringify(s.key_gap_info));
    L.push('');
    L.push('| 字段 | 类型分布 | 出现/缺失 | 取值域 | 示例 |');
    L.push('| --- | --- | --- | --- | --- |');
    for (const f of s.fields) {
      const types = Object.entries(f.types).map(([k, v]) => k + '×' + v).join(', ');
      const missing = f.missing ? '（缺 ' + f.missing + '）' : '';
      let domain = '';
      if (f.min !== undefined) domain = f.min + '~' + f.max;
      if (f.distinct_values) domain += (domain ? '；' : '') + '枚举 ' + JSON.stringify(f.distinct_values);
      else domain += (domain ? '；' : '') + 'distinct ' + f.distinct_count;
      if (f.nested_keys) domain += '；子键 ' + JSON.stringify(f.nested_keys);
      const ex = (f.samples || []).slice(0, 2).join(' ; ');
      L.push('| `' + f.name + '` | ' + types + ' | ' + f.present + '/' + (f.present + f.missing) + missing + ' | ' + domain.replace(/\|/g, '\\|') + ' | ' + String(ex).replace(/\|/g, '\\|').slice(0, 160) + ' |');
    }
    L.push('');
  }
  L.push('---');
  L.push('');
}
fs.writeFileSync(path.join(OUT, 'config-tables-appendix.md'), L.join('\n'), 'utf8');

/* ---------------- top60 CSV ---------------- */
const top = [...all].filter((t) => t.group === 'game').sort((a, b) => (b.record_count || 0) - (a.record_count || 0)).slice(0, 60);
const csv = ['rank,file,records,bytes,shape,sheets,fields,sheet_keys'];
top.forEach((t, i) => {
  csv.push([i + 1, t.file, t.record_count, t.bytes, t.shape, t.sheet_count, t.global_field_count, '"' + (t.sheets || []).map((s) => s.sheet).join('|') + '"'].join(','));
});
fs.writeFileSync(path.join(OUT, 'config-tables-top60.csv'), csv.join('\n'), 'utf8');

console.log('wrote config-tables-appendix.md', L.length, 'lines');
console.log('wrote config-tables-top60.csv');
