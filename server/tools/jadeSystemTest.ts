/**
 * **玉石 / 命格 系统口径离线自检**（2026-10-05 新增）。
 *
 *   node server/tools/jadeSystemTest.ts
 *
 * 覆盖本次实现里**最容易错**的几处口径（都是配置/客户端逐字核对过的）：
 *
 * 1. 玉石**星级在 `exattr[ysLev=7]`**（不是顶层 `lev`）—— 顶层只作兜底；
 * 2. 玉石**洗炼属性**：`exattr[ysAttr1..5 = 20..24]` 存的是**属性池 id 1..10**，
 *    真实属性要按提炼等级查 `hero_jade_data#"13"[100000 + 100*tlLev + id].attr`；
 * 3. 玉石**星级上限** `hero_jade_limit[type*1000+color*100].stren_lev`、
 *    每星经验 `hero_jade_lev[jade_type*1000+color*100+star].exp`；
 * 4. 命格**强化属性** `hero_seal_data#2[type*10000+color*1000+lev]`、
 *    **精炼属性** `#3`、**强化/精炼大师** `#5/#4`（两件取**最小**再去查档位）。
 */
import path from 'node:path';
import { loadConfig } from '../src/core/config.ts';
import { GameData } from '../src/data/configLoader.ts';
import { sealAttrOf, jadeAttrOf, heroFightCapacity } from '../src/game/services/fighting.ts';
import {
  dustIdOf,
  jadePoolAttr,
  jadeTypeOf,
  maxStarOf,
  poolIdsFor,
  stepExp,
} from '../src/game/modules/jade.ts';

process.chdir(path.resolve('.'));
const data = new GameData(loadConfig().configDir);

let pass = 0;
let fail = 0;
const check = (n: string, ok: boolean, d = ''): void => {
  if (ok) pass++;
  else fail++;
  console.log(`  ${ok ? '[OK]' : '[NG]'} ${n}${d ? '  ' + d : ''}`);
};

/* ---------------- ① 玉石孔位 / 星级上限 / 经验 ---------------- */
console.log('=== ① 玉石配置口径 ===');
const pos1 = data.record<Record<string, unknown>>('hero_jade_data', 'hero_jade_pos', 1);
const pos8 = data.record<Record<string, unknown>>('hero_jade_data', 'hero_jade_pos', 8);
console.log(`   pos1=${JSON.stringify(pos1)}  pos8=${JSON.stringify(pos8)}`);
check('8 个孔位', data.records('hero_jade_data', 'hero_jade_pos').length === 8);
check('第 i 孔 need_type == i', Number(pos1?.need_type) === 1 && Number(pos8?.need_type) === 8);
check('孔位解锁 125 级（官方口径）', Number(pos1?.need_role_lev) === 125, `${pos1?.need_role_lev}`);

/** type2 = 攻击玉石（jade_type 1）；type5 = 青龙玉石（jade_type 2） */
check('type2 → jade_type 1', jadeTypeOf(data, 2) === 1);
check('type5 → jade_type 2', jadeTypeOf(data, 5) === 2);
check('4000101(攻击,color1) 星级上限 = 2', maxStarOf(data, 2, 1) === 2, `${maxStarOf(data, 2, 1)}`);
check('攻击 color5 星级上限 = 10', maxStarOf(data, 2, 5) === 10, `${maxStarOf(data, 2, 5)}`);
check('青龙 color5 星级上限 = 3', maxStarOf(data, 5, 5) === 3, `${maxStarOf(data, 5, 5)}`);
check('0 星 → 1 星需要 20 经验', stepExp(data, 1, 1, 0) === 20, `${stepExp(data, 1, 1, 0)}`);
check('满星返回 0（999999 哨兵）', stepExp(data, 1, 1, 2) === 0, `${stepExp(data, 1, 1, 2)}`);
check('粉尘映射：type2 → 4000901', dustIdOf(data, 2) === 4000901, `${dustIdOf(data, 2)}`);

/* ---------------- ② 洗炼属性池 ---------------- */
console.log('\n=== ② 洗炼属性池（type 切半） ===');
check('type2（攻击玉）池 = 1..5', poolIdsFor(2).join(',') === '1,2,3,4,5');
check('type3（增伤玉）池 = 1..5', poolIdsFor(3).join(',') === '1,2,3,4,5');
check('type1（生命玉）池 = 6..10', poolIdsFor(1).join(',') === '6,7,8,9,10');
check('type5（青龙玉）无池（不能洗炼）', poolIdsFor(5).length === 0);
const pool0 = jadePoolAttr(data, 0, 2);
const pool10 = jadePoolAttr(data, 10, 2);
const pool0hp = jadePoolAttr(data, 0, 6);
console.log(`   池id2@提炼0=${JSON.stringify(pool0)}  池id2@提炼10=${JSON.stringify(pool10)}  池id6@提炼0=${JSON.stringify(pool0hp)}`);
check('池 id2 = 万分比攻击 250（提炼 0）', Number(pool0?.['53']) === 250, `${pool0?.['53']}`);
check('提炼等级越高数值越大（提炼 10 为 500）', Number(pool10?.['53']) === 500, `${pool10?.['53']}`);
check('池 id6 = 生命 50000（绝对值，进 fc）', Number(pool0hp?.['11']) === 50000, `${pool0hp?.['11']}`);

/* ---------------- ③ jadeAttrOf：星级取 exattr ---------------- */
console.log('\n=== ③ jadeAttrOf 口径（星级 / 洗炼属性） ===');
const starByExattr = jadeAttrOf(data, [{ base_id: 4000101, exattr: [{ type: 7, target: 0, value: 1, desc: '' }] }]);
const starByLegacy = jadeAttrOf(data, [{ base_id: 4000101, lev: 1 }]);
console.log(`   exattr 星级1 → fc=${starByExattr.fcBonus}  顶层 lev=1 → fc=${starByLegacy.fcBonus}`);
check('★ 星级读 `exattr[7]`（fc 30000）', starByExattr.fcBonus === 30000, `${starByExattr.fcBonus}`);
check('顶层 `lev` 仍作兜底（老存档不炸）', starByLegacy.fcBonus === 30000, `${starByLegacy.fcBonus}`);

const withRecast = jadeAttrOf(data, [
  {
    base_id: 4000101,
    exattr: [
      { type: 7, target: 0, value: 0, desc: '' },
      { type: 15, target: 0, value: 0, desc: '' },
      { type: 20, target: 0, value: 6, desc: '' }, // 池 id6 = 生命 50000
    ],
  },
]);
console.log(`   带洗炼（池 id6）→ flat=${JSON.stringify(withRecast.flat)} fcBonus=${withRecast.fcBonus}`);
check('★ 洗炼属性被计入（生命 +50000 走 flat）', Number(withRecast.flat['11']) === 50000, JSON.stringify(withRecast.flat));
const fcUp = heroFightCapacity(
  data,
  { base_id: 105010, lev: 100, star: 5, stage: 0, jade_list: [{ base_id: 4000101, exattr: [{ type: 7, value: 0 }, { type: 20, value: 6 }] }] },
  data.record('hero_data', 'heroBase', 105010)
);
const fcDown = heroFightCapacity(
  data,
  { base_id: 105010, lev: 100, star: 5, stage: 0, jade_list: [{ base_id: 4000101, exattr: [{ type: 7, value: 0 }] }] },
  data.record('hero_data', 'heroBase', 105010)
);
check('洗炼属性进入 fc（生命 50000 × 0.15 = +7500）', fcUp - fcDown === 7500, `Δ=${fcUp - fcDown}`);

/* ---------------- ④ 命格：强化 / 精炼 / 大师 ---------------- */
console.log('\n=== ④ 命格属性口径 ===');
/** 6001010 = 功曹印（type1/color1），6001020 = 刀兵鼓（type2/color1） */
const sealOne = sealAttrOf(data, [{ pos: 1, base_id: 6001010, exattr: [{ type: 3, target: 0, value: 5, desc: '' }] }], []);
console.log(`   只穿 pos1 强化5 → ${JSON.stringify(sealOne.flat)}`);
check('强化 5 级 → 生命 +4800（`#2[11005]`）', Number(sealOne.flat['11']) === 4800, JSON.stringify(sealOne.flat));
check('只穿一件时**大师不加成**（min(5,0)=0）', Number(sealOne.flat['13'] ?? 0) === 0, JSON.stringify(sealOne.flat));

const sealBoth = sealAttrOf(
  data,
  [
    { pos: 1, base_id: 6001010, exattr: [{ type: 3, target: 0, value: 5, desc: '' }] },
    { pos: 2, base_id: 6001020, exattr: [{ type: 3, target: 0, value: 5, desc: '' }] },
  ],
  []
);
console.log(`   两件都强化5 → ${JSON.stringify(sealBoth.flat)}`);
/**
 * ★ 命格分两系（`hero_seal_data#2`）：**印(type1) 给生命、鼓(type2) 给攻击** ——
 *   `11005` → 生命 4800；`21005` → 攻击 480；大师档位 `#5[stren_lev=5]` 再给 生命960/攻击96。
 */
check('印(type1) 强化5 → 生命 4800', Number(sealBoth.flat['11'] ?? 0) >= 4800, `${sealBoth.flat['11']}`);
check('鼓(type2) 强化5 → 攻击 480', Number(sealBoth.flat['13'] ?? 0) >= 480, `${sealBoth.flat['13']}`);
check(
  '★ 强化大师档位生效（两件都达 5 级 → `#5[stren_lev=5]` 生命+960/攻击+96）',
  Number(sealBoth.flat['11']) === 4800 + 960 && Number(sealBoth.flat['13']) === 480 + 96,
  JSON.stringify(sealBoth.flat)
);

const sealRefine = sealAttrOf(
  data,
  [{ pos: 1, base_id: 6001010, exattr: [{ type: 3, value: 0 }, { type: 4, target: 0, value: 5, desc: '' }] }],
  []
);
console.log(`   精炼5 → ${JSON.stringify(sealRefine.flat)}`);
check('★ 精炼属性被计入（`#3[11005]` 生命 +8000 / 命中 +500）', Number(sealRefine.flat['11'] ?? 0) >= 8000, JSON.stringify(sealRefine.flat));

const sealDestiny = sealAttrOf(data, [{ pos: 1, base_id: 6001010, exattr: [] }], [{ pos: 1, dragon_seal_lev: 0, dragon_destiny_lev: 100 }]);
console.log(`   天命100（color1）→ ${JSON.stringify(sealDestiny.flat)}`);
check('天命属性生效（color1 满级）', Number(sealDestiny.flat['11'] ?? 0) > 0, `${sealDestiny.flat['11']}`);

console.log(`\n===== 结果: ${pass} 通过 / ${fail} 失败 =====`);
process.exit(fail === 0 ? 0 : 1);
