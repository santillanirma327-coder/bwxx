/**
 * **玉石**（`hero_jade_data`）+ **锦囊**（`hero_jinnang_data`）离线 fc 实测。
 *
 *   node server/tools/jadeJinnangFcTest.ts
 *
 * 配置事实：
 * - 玉石主表 `hero_jade_data#hero_jade_data`：键 = `item_id*100 + lev`，字段 `{item_id, lev, fc, attr}`；
 *   例 `4000101` lev0 → fc **20000** / 攻击+4%（`attr.53 = 400` 万分比），lev1 → 30000 / +6%；
 * - 锦囊 `hero_jinnang_data#infoBase[base_id]`：`{fc, desc}`，例 `9030010` → fc **7200**。
 *
 * 两者对 fc 的贡献：`fc` 走 fcBonus 通道，`attr` 里 53 走 per（万分比）。
 */
import path from 'node:path';
import { loadConfig } from '../src/core/config.ts';
import { GameData } from '../src/data/configLoader.ts';
import { heroFightCapacity, jadeAttrOf, jinnangFcBonusOf, extraFcBonusOf } from '../src/game/services/fighting.ts';

process.chdir(path.resolve('.'));
const data = new GameData(loadConfig().configDir);

let pass = 0;
let fail = 0;
const check = (n: string, ok: boolean, d = ''): void => {
  if (ok) pass++;
  else fail++;
  console.log(`  ${ok ? '[OK]' : '[NG]'} ${n}${d ? '  ' + d : ''}`);
};

const hero = { base_id: 105010, lev: 100, star: 5, stage: 0 };
const base = data.record<Record<string, unknown>>('hero_data', 'heroBase', hero.base_id);
if (!base) {
  console.log(`heroBase 里没有 ${hero.base_id}`);
  process.exit(1);
}

/* ---------------- ① 配置自检 ---------------- */
console.log('=== ① 配置事实 ===');
const jadeRows = data.records<Record<string, unknown>>('hero_jade_data', 'hero_jade_data');
const jade0 = data.record<Record<string, unknown>>('hero_jade_data', 'hero_jade_data', 400010100);
const jade1 = data.record<Record<string, unknown>>('hero_jade_data', 'hero_jade_data', 400010101);
console.log(`   玉石 4000101 lev0: ${JSON.stringify(jade0)}`);
check('玉石主表存在（248 行）', jadeRows.length >= 200, `${jadeRows.length}`);
check('玉石 lev0 的 fc = 20000', Number(jade0?.fc ?? 0) === 20000, `${jade0?.fc}`);
check('玉石 lev1 的 fc = 30000（等级越高战力越高）', Number(jade1?.fc ?? 0) === 30000, `${jade1?.fc}`);

const jinnangRows = data.records<Record<string, unknown>>('hero_jinnang_data', 'infoBase');
console.log(`   锦囊 infoBase 行数=${jinnangRows.length} 9030010=${JSON.stringify(data.record('hero_jinnang_data', 'infoBase', 9030010))}`);
check('锦囊 infoBase 有 fc 字段', jinnangRows.every((r) => r.fc !== undefined), `首行 fc=${jinnangRows[0]?.fc}`);

/* ---------------- ② jadeAttrOf ---------------- */
console.log('\n=== ② jadeAttrOf（fc + 万分比攻击）===');
const none = jadeAttrOf(data, []);
check('没有玉石时为空', Object.keys(none.flat).length === 0 && none.fcBonus === 0 && none.dmgPer === 0, JSON.stringify(none));

const j0 = jadeAttrOf(data, [{ base_id: 4000101, lev: 0 }]);
console.log(`   4000101 lev0 → fcBonus=${j0.fcBonus} dmgPer=${j0.dmgPer} flat=${JSON.stringify(j0.flat)}`);
check('fcBonus = 20000', j0.fcBonus === 20000, `${j0.fcBonus}`);
check('★ 攻击 +4% 走 per（53 = 400 万分比）', j0.dmgPer === 400, `${j0.dmgPer}`);

const j1 = jadeAttrOf(data, [{ base_id: 4000101, lev: 1 }]);
check('升到 lev1：fc 30000 / 攻击 +6%', j1.fcBonus === 30000 && j1.dmgPer === 600, `fc=${j1.fcBonus} per=${j1.dmgPer}`);

/* ---------------- ③ jinnangFcBonusOf ---------------- */
console.log('\n=== ③ jinnangFcBonusOf ===');
check('锦囊 9030010 → +7200', jinnangFcBonusOf(data, [{ base_id: 9030010 }]) === 7200, `${jinnangFcBonusOf(data, [{ base_id: 9030010 }])}`);
check('两个锦囊线性叠加', jinnangFcBonusOf(data, [{ base_id: 9030010 }, { base_id: 9030020 }]) === 14400, `${jinnangFcBonusOf(data, [{ base_id: 9030010 }, { base_id: 9030020 }])}`);

/* ---------------- ④ extraFcBonusOf 合并 ---------------- */
console.log('\n=== ④ extraFcBonusOf（符文+玉石+锦囊）===');
const merged = extraFcBonusOf(data, {
  rune_id: 0,
  soul_list: [],
  jade_list: [{ base_id: 4000101, lev: 0 }],
  jinnang_list: [{ base_id: 9030010 }],
});
check('玉石 20000 + 锦囊 7200 = 27200', merged === 27200, `${merged}`);

/* ---------------- ⑤ fc 前后对比 ---------------- */
console.log('\n=== ⑤ fc 前后对比（100级/5星样本）===');
const fcNo = heroFightCapacity(data, { ...hero, jade_list: [], jinnang_list: [] }, base);
const fcOne = heroFightCapacity(data, { ...hero, jade_list: [{ base_id: 4000101, lev: 0 }], jinnang_list: [] }, base);
const fcAll = heroFightCapacity(
  data,
  { ...hero, jade_list: [{ base_id: 4000101, lev: 0 }], jinnang_list: [{ base_id: 9030010 }] },
  base
);
console.log(`   无 → 玉石 ${fcNo} → ${fcOne}（+${fcOne - fcNo}）→ 再加锦囊 ${fcAll}（+${fcAll - fcOne}）`);
check('玉石让 fc 上升（含 fc + per 放大）', fcOne > fcNo + 20000, `+${fcOne - fcNo}`);
check('锦囊再叠加 7200', fcAll - fcOne === 7200, `+${fcAll - fcOne}`);

console.log(`\n===== 结果: ${pass} 通过 / ${fail} 失败 =====`);
process.exit(fail === 0 ? 0 : 1);
