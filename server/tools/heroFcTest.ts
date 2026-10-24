/**
 * 武将等级上限 / 战力公式的配置级自检（不需要连服务端）。
 *
 *   node server/tools/heroFcTest.ts
 *
 * 覆盖:
 *   1. heroLevelLimit 与 hero_data.lev_limit 表逐行一致（star 4/5 × stage 0..6）
 *   2. 表里查不到的组合返回 0 = 不限制（与客户端 gHLevLimit 返回 null 的宽松行为一致）
 *   3. 等级到顶（30 级）时服务端应拦截 —— 对应客户端把「升级」换成「升阶」的时机
 *   4. 战力公式: fc = floor(dmg*1 + phy_def*3 + spell_def*3 + hp_max*0.15)
 *   5. 单武将属性 = base + lev[10000*career+lev] + careerstage + careerstar
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GameData } from '../src/data/configLoader.ts';
import { heroAttrs, heroFightCapacity, heroLevelLimit } from '../src/game/services/fighting.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const data = new GameData(path.resolve(here, '..', 'data', 'config'));

let pass = 0;
let fail = 0;
function check(name: string, ok: boolean, detail = ''): void {
  if (ok) pass++;
  else fail++;
  console.log(`${ok ? '\x1b[32m[PASS]\x1b[0m' : '\x1b[31m[FAIL]\x1b[0m'} ${name}${detail ? '  ' + detail : ''}`);
}

/* 1 + 2. lev_limit 表逐行比对 */
const rows = data.records<Record<string, unknown>>('hero_data', 'lev_limit');
check('lev_limit 表非空', rows.length > 0, `行数=${rows.length}`);
let mismatch = 0;
for (const row of rows) {
  const got = heroLevelLimit(data, { star: row.star, stage: row.stage, wake_lev: row.wake_lev });
  if (got !== Number(row.lev_limit)) {
    mismatch++;
    console.log(`   不一致 star=${row.star} stage=${row.stage} wake=${row.wake_lev}: 期望 ${row.lev_limit} 实际 ${got}`);
  }
}
check('heroLevelLimit 与配置表逐行一致', mismatch === 0, `${rows.length} 行全部匹配`);
/**
 * 表结构（v1.01.92）: star 0..10 有 wake_lev=0 行，star 10..15 只有 wake_lev=1 行；
 * 前 6 阶统一 30/40/50/60/80/100，第 7 阶随星级 145→330。
 */
check('未知组合返回 0（不限制）', heroLevelLimit(data, { star: 11, stage: 0, wake_lev: 0 }) === 0, 'star11/wake0 表里没有 -> 0');
check('star1/stage0 上限 30', heroLevelLimit(data, { star: 1, stage: 0, wake_lev: 0 }) === 30);
check('star5/stage0 上限 30（与录屏「等级 30/34 → 最高等级 + 升阶」一致）', heroLevelLimit(data, { star: 5, stage: 0, wake_lev: 0 }) === 30);
check('star5/stage1 上限 40（进阶后解锁）', heroLevelLimit(data, { star: 5, stage: 1, wake_lev: 0 }) === 40);
check('高阶 star10/stage6 上限 255', heroLevelLimit(data, { star: 10, stage: 6, wake_lev: 0 }) === 255);
check('觉醒 10 星/stage6 上限 330（wake_lev 参与匹配）', heroLevelLimit(data, { star: 10, stage: 6, wake_lev: 1 }) === 330);
check('wake_lev 不匹配时不串行', heroLevelLimit(data, { star: 15, stage: 6, wake_lev: 0 }) === 0);

/* 3. 到顶拦截逻辑（与服务端 onLevelUp 同构） */
const cap = heroLevelLimit(data, { star: 5, stage: 0, wake_lev: 0 });
const blocked = (lev: number) => cap > 0 && lev >= cap;
check('29 级可继续升级', blocked(29) === false);
check('30 级被拦（提示先进阶）', blocked(30) === true);

/* 4. 战力公式 */
check('fc(240/80/80/1600) = 960（曹休 1 级）', heroFightCapacity(data, { base_id: 101010, lev: 1, star: 1, stage: 0 }, data.record('hero_data', 'heroBase', 101010)) === 960);
check('fc 权重: 只有 13/29/30/11 参与', heroFightCapacity(data, { base_id: 101010, lev: 1, star: 1, stage: 0 }, { career: 1, attr: { '13': '100', '29': '10', '30': '10', '11': '1000', '18': '9999', '77': '9999' } }) === 100 + 30 + 30 + 150);

/* 5. 属性求和: 等级成长叠加 */
const attr1 = heroAttrs(data, { base_id: 101010, lev: 1, star: 1, stage: 0 }, data.record('hero_data', 'heroBase', 101010));
const attr2 = heroAttrs(data, { base_id: 101010, lev: 2, star: 1, stage: 0 }, data.record('hero_data', 'heroBase', 101010));
check('1 级 = 基础属性', (attr1.get(11) ?? 0) === 1600 && (attr1.get(13) ?? 0) === 240, `hp=${attr1.get(11)} dmg=${attr1.get(13)}`);
check('2 级 = 基础 + lev[10002]（+80 血 / +12 攻）', (attr2.get(11) ?? 0) === 1680 && (attr2.get(13) ?? 0) === 252, `hp=${attr2.get(11)} dmg=${attr2.get(13)}`);
check('2 级战力 = 1008', heroFightCapacity(data, { base_id: 101010, lev: 2, star: 1, stage: 0 }, data.record('hero_data', 'heroBase', 101010)) === 1008);

/* 6. star>=5 的 careerstar 加成（吕蒙 305090：3000/450/150/150 -> 4000/600/200/200） */
const lvmeng = data.record<Record<string, unknown>>('hero_data', 'heroBase', 305090);
const a4 = heroAttrs(data, { base_id: 305090, lev: 1, star: 4, stage: 0 }, lvmeng);
const a5 = heroAttrs(data, { base_id: 305090, lev: 1, star: 5, stage: 0 }, lvmeng);
check('4 星不加 careerstar', (a4.get(11) ?? 0) === 3000, `hp=${a4.get(11)}`);
check('5 星加 careerstar（+1000 血/+150 攻/+50 防）', (a5.get(11) ?? 0) === 4000 && (a5.get(13) ?? 0) === 600 && (a5.get(29) ?? 0) === 200, `hp=${a5.get(11)} dmg=${a5.get(13)} def=${a5.get(29)}`);
check('吕蒙 5 星 fc = 2400', heroFightCapacity(data, { base_id: 305090, lev: 1, star: 5, stage: 0 }, lvmeng) === 2400);

/* 7. ★★ 六星（careerstar star=6）—— 用户点名要算的那一项
 *   配置 `hero_data.careerstar[{career,star}]`：
 *     star5 = {11:1000, 13:150, 29:50, 30:50} + (hp=0, dmg=0)
 *     star6 = {11:2200, 13:330, 29:110, 30:110} + (hp=3000, dmg=3000)   ← 后两个是**万分比**
 *   客户端 `gHAttrSum` 末尾（`reference/main.beautified.js:19522-19533`）：
 *     hp_max = ceil(hp_max * (1 + hp_max_per/1e4 + starRow.hp/1e4))
 *     dmg    = ceil(dmg    * (1 + dmg_per/1e4    + starRow.dmg/1e4))
 *     phy_def / spell_def **不乘** starRow（客户端那一行写死 `+ 0`）
 *   ⇒ 六星比五星多 +180 攻击（未经放大）+ 30% 万分比放大。 */
const a6 = heroAttrs(data, { base_id: 305090, lev: 1, star: 6, stage: 0 }, lvmeng);
/** 五星: 3000+1000=4000 / 450+150=600 / 150+50=200（starRow 的 hp,dmg 都是 0 ⇒ 不放大） */
/**
 * ★★ **2026-10-04 起 raw 还要加「天赋」**（`hero_talent_data`）：
 *   6 星 0 阶会激活天赋（等级由 `#talent_level[star*10+stage].level` 推出，
 *   见 `services/fighting.ts: talentAttrOf`），其 `attr`（生命/攻击）也是**绝对值**，
 *   同样吃 starRow 的万分比放大 —— 本次实测该武将是 **+3000 生命 / +300 攻击**。
 *   不加进去的话这里的期望值会偏小（且看起来像"实现算多了"）。
 */
const talLevel = Number(
  data.record<Record<string, unknown>>('hero_talent_data', 'talent_level', 6 * 10 + 0)?.level ?? 0
);
const talAttr = (data.record<Record<string, unknown>>('hero_talent_data', 'talent', 305090 * 100 + talLevel)?.attr ??
  {}) as Record<string, unknown>;
const hp6Raw = 3000 + 2200 + (Number(talAttr['11']) || 0);
const dmg6Raw = 450 + 330 + (Number(talAttr['13']) || 0);
check(
  '★★ 六星 careerstar 属性进 attr_list（+2200 血 / +330 攻 / +110 防）',
  (a6.get(29) ?? 0) === 150 + 110 && (a6.get(30) ?? 0) === 150 + 110,
  `def=${a6.get(29)} spell_def=${a6.get(30)}（应为 260）`
);
check(
  '★★ 六星 starRow.hp=3000 ⇒ 生命 ×1.30（ceil）',
  (a6.get(11) ?? 0) === Math.ceil(hp6Raw * 1.3),
  `hp=${a6.get(11)} 期望 ${Math.ceil(hp6Raw * 1.3)}（raw ${hp6Raw} ×1.30）`
);
check(
  '★★ 六星 starRow.dmg=3000 ⇒ 攻击 ×1.30（ceil）',
  (a6.get(13) ?? 0) === Math.ceil(dmg6Raw * 1.3),
  `dmg=${a6.get(13)} 期望 ${Math.ceil(dmg6Raw * 1.3)}（raw ${dmg6Raw} ×1.30）`
);
check(
  '★★ 六星比五星实打实更强（攻击 / 生命都变大）',
  (a6.get(13) ?? 0) > (a5.get(13) ?? 0) && (a6.get(11) ?? 0) > (a5.get(11) ?? 0),
  `5星 ${a5.get(13)}/${a5.get(11)} → 6星 ${a6.get(13)}/${a6.get(11)}`
);
check(
  '★★ starRow 的万分比**只**放大生命/攻击（防御不被放大）',
  (a6.get(29) ?? 0) - (a5.get(29) ?? 0) === 60,
  `def 增量=${(a6.get(29) ?? 0) - (a5.get(29) ?? 0)}（期望 60 = 110-50，未被 ×1.3）`
);
check(
  '六星 fc = floor(攻×1 + 防×3 + 法防×3 + 血×0.15)',
  heroFightCapacity(data, { base_id: 305090, lev: 1, star: 6, stage: 0 }, lvmeng) ===
    Math.floor((a6.get(13) ?? 0) * 1) + (a6.get(29) ?? 0) * 3 + (a6.get(30) ?? 0) * 3 + Math.floor((a6.get(11) ?? 0) * 0.15),
  `fc=${heroFightCapacity(data, { base_id: 305090, lev: 1, star: 6, stage: 0 }, lvmeng)}`
);
/** 小乔（`heroBase[305050]`，career 4、base 450 攻 / 3000 血）也走同一条路 —— 用户点名的就是她 */
const xiaoqiao = data.record<Record<string, unknown>>('hero_data', 'heroBase', 305050);
const xq5 = heroAttrs(data, { base_id: 305050, lev: 1, star: 5, stage: 0 }, xiaoqiao);
const xq6 = heroAttrs(data, { base_id: 305050, lev: 1, star: 6, stage: 0 }, xiaoqiao);
check(
  '★ 小乔六星攻击 > 五星（同上公式，career 4）',
  (xq6.get(13) ?? 0) > (xq5.get(13) ?? 0),
  `小乔(305050) 5星攻=${xq5.get(13)} → 6星攻=${xq6.get(13)}（配置 raw 330×1.3）`
);

console.log(`\n=== 结果: ${pass} 通过 / ${fail} 失败 ===`);
process.exit(fail === 0 ? 0 : 1);
