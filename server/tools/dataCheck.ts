/**
 * 数据层自检 —— 用真实的配置表数据验证 server 的数据访问层。
 *
 *   node tools/dataCheck.ts
 *
 * 校验项:
 *   1. 676 张表的索引与四种顶层形态
 *   2. 三级寻址 (表.sheet.记录) 能否覆盖全部记录
 *   3. 全库 award/loss/cond 描述符能否被 parseDescriptors 正确解析（label 覆盖率）
 *   4. attrs 字典能否解释所有出现的 label
 *   5. base_data 全局常量、DynamicConfig 扁平键可读性
 */
import { GameData } from '../src/data/configLoader.ts';
import { parseDescriptors } from '../src/game/services/rewards.ts';
import { LABEL_ATTR, attrName } from '../src/game/services/attrs.ts';

const DATA_DIR = new URL('../data/config', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');

const data = new GameData(DATA_DIR);
const tables = data.list();
console.log(`\n=== 1. 表索引 ===\n共 ${tables.length} 张表`);

/* ---------- 2. 形态统计 ---------- */
const shapes = { sheet: 0, flat: 0, array: 0, mixed: 0, empty: 0, other: 0 };
const tableInfo: { name: string; shape: string; sheets: number; records: number }[] = [];

for (const name of tables) {
  const t = data.table<unknown>(name);
  let shape = 'other';
  let sheets = 0;
  let records = 0;
  if (Array.isArray(t)) shape = 'array';
  else if (t && typeof t === 'object') {
    const vals = Object.values(t as Record<string, unknown>);
    if (vals.length === 0) shape = 'empty';
    else {
      const objs = vals.filter((v) => v && typeof v === 'object' && !Array.isArray(v));
      if (objs.length === vals.length) {
        // 判断是不是 sheet 包裹（值是 {id:row}）
        const looksSheet = objs.some((o) => {
          const inner = Object.values(o as Record<string, unknown>);
          return inner.length > 0 && inner.every((x) => x !== null && typeof x === 'object');
        });
        shape = looksSheet ? 'sheet' : 'mixed';
        if (looksSheet) {
          sheets = objs.length;
          for (const o of objs) records += Object.keys(o as Record<string, unknown>).length;
        }
      } else {
        const scalars = vals.filter((v) => typeof v !== 'object');
        shape = scalars.length === vals.length ? 'flat' : 'mixed';
      }
    }
  }
  shapes[shape as keyof typeof shapes]++;
  tableInfo.push({ name, shape, sheets, records });
}
console.log('\n=== 2. 顶层形态分布 ===');
for (const [k, v] of Object.entries(shapes)) console.log(`  ${k.padEnd(7)} ${v}`);
const top = [...tableInfo].sort((a, b) => b.records - a.records).slice(0, 8);
console.log('  记录数前 8:', top.map((t) => `${t.name}(${t.records})`).join(', '));

/* ---------- 3. 描述符解析 ---------- */
console.log('\n=== 3. 奖励/消耗/条件描述符 ===');
let descTotal = 0;
const labelCount = new Map<string, number>();
const typeCount = new Map<string, number>();
const unknownLabels = new Map<string, number>();
const badDescs: string[] = [];

function walk(node: unknown, path: string, depth: number): void {
  if (depth > 6 || node === null || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i++) walk(node[i], `${path}[${i}]`, depth + 1);
    return;
  }
  const obj = node as Record<string, unknown>;
  if (typeof obj.type === 'string' && (obj.label !== undefined || obj.target_value !== undefined)) {
    // 这是一个描述符
    const ds = parseDescriptors(obj);
    if (ds.length !== 1) {
      badDescs.push(`${path} -> 解析出 ${ds.length} 条`);
    } else {
      const d = ds[0];
      descTotal++;
      typeCount.set(d.type, (typeCount.get(d.type) ?? 0) + 1);
      labelCount.set(d.label, (labelCount.get(d.label) ?? 0) + 1);
      if (d.type !== 'cond' && d.label !== 'item' && LABEL_ATTR[d.label] === undefined) {
        unknownLabels.set(d.label, (unknownLabels.get(d.label) ?? 0) + 1);
      }
    }
    // 描述符内部不再递归（避免把 exattr 等当成描述符）
    return;
  }
  for (const [k, v] of Object.entries(obj)) walk(v, `${path}.${k}`, depth + 1);
}

for (const name of tables) {
  if (name === 'language' || name === 'tips' || name === 'error_code_data') continue;
  walk(data.table(name), name, 0);
}
console.log(`  扫描到描述符: ${descTotal}`);
console.log('  type 分布:', [...typeCount].map(([k, v]) => `${k}=${v}`).join(', '));
console.log(`  出现的 label: ${labelCount.size} 种`);
if (unknownLabels.size > 0) {
  console.log('  ⚠ 字典未覆盖的 label:', [...unknownLabels].map(([k, v]) => `${k}(${v})`).join(', '));
} else {
  console.log('  ✅ 所有非 item 的 label 都能被 attrs 字典解释');
}
if (badDescs.length > 0) {
  console.log(`  ⚠ 解析异常 ${badDescs.length} 条:`, badDescs.slice(0, 5).join(' | '));
} else {
  console.log('  ✅ 所有描述符都解析出唯一一条');
}

/* ---------- 4. 属性字典 ---------- */
console.log('\n=== 4. 属性 ID 字典 ===');
const attrIds = new Set<number>();
function collectAttrs(node: unknown, depth: number): void {
  if (depth > 6 || node === null || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const v of node) collectAttrs(v, depth + 1);
    return;
  }
  const obj = node as Record<string, unknown>;
  for (const [k, v] of Object.entries(obj)) {
    if (k === 'attr' && v && typeof v === 'object' && !Array.isArray(v)) {
      for (const id of Object.keys(v as Record<string, unknown>)) {
        const n = Number(id);
        if (Number.isFinite(n)) attrIds.add(n);
      }
    }
    collectAttrs(v, depth + 1);
  }
}
for (const name of tables) collectAttrs(data.table(name), 0);
console.log(`  配置表里出现的属性 id: ${attrIds.size} 个`);
const unknownAttrs = [...attrIds].filter((id) => attrName(id).startsWith('attr_'));
console.log(
  unknownAttrs.length > 0
    ? `  ⚠ 客户端 AttrNameConst 未命名的 id（客户端也无法显示名称，多为系统内部属性）: ${unknownAttrs.slice(0, 20).join(', ')}${unknownAttrs.length > 20 ? ` ...共${unknownAttrs.length}个` : ''}`
    : '  ✅ 全部属性 id 都能被字典解释'
);

/* ---------- 5. 常量表 ---------- */
console.log('\n=== 5. 全局常量与 DynamicConfig ===');
try {
  const ids = Object.keys(data.sheet('base_data', '1'));
  console.log(`  base_data 常量: ${ids.length} 条, 例: [1]=${data.constValue(1)} [2]=${data.constValue(2)} [301]=${data.constValue(301)}`);
} catch (e) {
  console.log('  ⚠ base_data 读取失败:', (e as Error).message);
}
const dynKeys = Object.keys(data.table('DynamicConfig'));
console.log(`  DynamicConfig 键: ${dynKeys.length} 个, platformEx=${data.dynamic('platformEx')}, bigItemCount=${data.dynamic('bigItemCount')}`);

/* ---------- 6. 三级寻址抽查 ---------- */
console.log('\n=== 6. 三级寻址抽查 ===');
const hero = data.record<Record<string, unknown>>('hero_data', 'heroBase', 101010);
console.log('  hero_data.heroBase[101010] =', hero ? `${hero.name} realm=${hero.realm} career=${hero.career}` : '未找到');
const item = data.record<Record<string, unknown>>('item_data', 'get_data', 1000120);
console.log('  item_data.get_data[1000120] =', item ? `${item.name ?? '?'}` : '未找到');
const exp = data.record<Record<string, unknown>>('exp_data', '1', 1);
console.log('  exp_data[1][1] =', JSON.stringify(exp));
const dungeon = data.findRecord('dungeon_data', 1001, ['baseConfig']);
console.log('  dungeon_data 查 1001 =', dungeon ? 'OK' : '未找到（可能是分组键）');
console.log('\n自检完成。\n');
