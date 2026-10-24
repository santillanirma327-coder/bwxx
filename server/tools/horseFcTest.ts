/**
 * **战马属性口径离线自检**（2026-10-05 新增）。
 *
 *   node server/tools/horseFcTest.ts
 *
 * 客户端 `HeroCtrl.gHrsAttr`（`reference/main.beautified.js:22225-22255`）的口径：
 * ```
 * color = item_data[base_id].color
 * starRow = hero_horse_star [color*1000 + star*100 + stage]   // fc / attr / attr_per_1 / attr_per_2
 * levRow  = hero_horse_lev_attr[color*1000 + lev]
 * 生命(11)/攻击(13)：floor((levAttr + starRow.attr[k]) * (1 + attr_per_1/1e4))
 * 其它属性        ：floor(levAttr * (1 + attr_per_2/1e4))
 * ```
 * 注意 "万里比" 的**双重含义**：`attr_per_*` 是**放大倍率**（12000 → ×2.2），
 * 而 `levRow.attr` 里的 78/79（抗暴/闪避）本身就是**属性值**，两者不能混。
 */
import path from 'node:path';
import { loadConfig } from '../src/core/config.ts';
import { GameData } from '../src/data/configLoader.ts';
import { heroFightCapacity, horseAttrOf } from '../src/game/services/fighting.ts';

process.chdir(path.resolve('.'));
const data = new GameData(loadConfig().configDir);

let pass = 0;
let fail = 0;
const check = (n: string, ok: boolean, d = ''): void => {
  if (ok) pass++;
  else fail++;
  console.log(`  ${ok ? '[OK]' : '[NG]'} ${n}${d ? '  ' + d : ''}`);
};

/* ---------------- ① 配置事实 ---------------- */
console.log('=== ① 配置事实 ===');
const lev0 = data.record<{ attr?: Record<string, string> }>('hero_horse_data', 'hero_horse_lev_attr', 2000);
const star0 = data.record<{ fc?: number; attr?: Record<string, string> }>('hero_horse_data', 'hero_horse_star', 2000);
const star1 = data.record<{ fc?: number; attr?: Record<string, string>; attr_per_1?: number; attr_per_2?: number }>(
  'hero_horse_data',
  'hero_horse_star',
  2100
);
console.log(`   惊帆(7000101) color=${data.record('item_data', 'get_data', 7000101)?.color}`);
console.log(`   lev_attr[2000]=${JSON.stringify(lev0)}`);
console.log(`   star[2000]=${JSON.stringify(star0)}  star[2100]=${JSON.stringify(star1)}`);
check('惊帆的 item color = 2（与 `hero_horse_star#2000` 对应）', Number(data.record('item_data', 'get_data', 7000101)?.color) === 2);
check('`hero_horse_lev_attr` 303 行（color2/3/4 × 101 级）', data.records('hero_horse_data', 'hero_horse_lev_attr').length === 303);
check('0 级 0 星：fc = 12000、attr 11/13 = 3200/320', Number(star0?.fc) === 12000 && Number(star0?.attr?.['11']) === 3200);
check('1 星带放大倍率 `attr_per_1 = 12000`（×2.2）', Number(star1?.attr_per_1) === 12000 && Number(star1?.attr_per_2) === 5000);
check('`hero_horse_key.open_lev = 140`', Number(data.record('hero_horse_data', 'hero_horse_key', 'open_lev')?.val) === 140);

/* ---------------- ② horseAttrOf ---------------- */
console.log('\n=== ② horseAttrOf（等级 + 星级 + 放大） ===');
const none = horseAttrOf(data, []);
check('没有战马时为空', Object.keys(none.flat).length === 0 && none.fcBonus === 0);

/** 惊帆 = color2，0 级 0 星：生命 (4000+3200) 攻击 (400+320)，抗暴/闪避各 400 */
const lv0 = horseAttrOf(data, [{ base_id: 7000101, exattr: [{ type: 9, value: 0 }, { type: 10, value: 0 }, { type: 14, value: 0 }] }]);
console.log(`   0级0星 → ${JSON.stringify(lv0)}`);
check('生命 = 4000 + 3200 = 7200', Number(lv0.flat['11']) === 7200, `${lv0.flat['11']}`);
check('攻击 = 400 + 320 = 720', Number(lv0.flat['13']) === 720, `${lv0.flat['13']}`);
check('抗暴/闪避 = 400（不走 starRow 的属性，只吃 mulOther）', Number(lv0.flat['78']) === 400 && Number(lv0.flat['79']) === 400);
check('固定战力 = 12000', lv0.fcBonus === 12000, `${lv0.fcBonus}`);

/** 1 星：mulHpDmg = 2.2、mulOther = 1.5 ⇒ 生命 (4000+4400)*2.2 = 18480、抗暴 400*1.5 = 600 */
const lv1 = horseAttrOf(data, [{ base_id: 7000101, exattr: [{ type: 9, value: 0 }, { type: 10, value: 1 }] }]);
console.log(`   0级1星 → ${JSON.stringify(lv1)}`);
check('★ 生命 = (4000+4400)×2.2 = 18480', Number(lv1.flat['11']) === 18480, `${lv1.flat['11']}`);
check('★ 抗暴 = 400×1.5 = 600（用 attr_per_2）', Number(lv1.flat['78']) === 600, `${lv1.flat['78']}`);
check('固定战力 = 24000', lv1.fcBonus === 24000, `${lv1.fcBonus}`);

/* ---------------- ③ 进 fc ---------------- */
console.log('\n=== ③ 进 `heroFightCapacity`（100 级 / 5 星样本）===');
const hero = { base_id: 105010, lev: 100, star: 5, stage: 0 };
const baseRow = data.record('hero_data', 'heroBase', hero.base_id);
const fcNone = heroFightCapacity(data, { ...hero, horse_list: [] }, baseRow);
const fcHorse = heroFightCapacity(
  data,
  { ...hero, horse_list: [{ base_id: 7000101, exattr: [{ type: 9, value: 10 }, { type: 10, value: 0 }] }] },
  baseRow
);
const expect = horseAttrOf(data, [{ base_id: 7000101, exattr: [{ type: 9, value: 10 }, { type: 10, value: 0 }] }]);
const expectFc =
  (Number(expect.flat['11']) || 0) * 0.15 + (Number(expect.flat['13']) || 0) * 1 + expect.fcBonus;
console.log(`   无战马 ${fcNone} → 战马(10级0星) ${fcHorse}（+${fcHorse - fcNone}）  理论 +${Math.floor(expectFc)}`);
check('战马属性 + 固定战力都进 fc', Math.abs(fcHorse - fcNone - Math.floor(expectFc)) <= 1, `Δ=${fcHorse - fcNone}`);

console.log(`\n===== 结果: ${pass} 通过 / ${fail} 失败 =====`);
process.exit(fail === 0 ? 0 : 1);
