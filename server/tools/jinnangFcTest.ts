/**
 * **锦囊属性 + 技能战力离线自检**（2026-10-05 新增）。
 *
 *   node server/tools/jinnangFcTest.ts
 *
 * 补的是上一轮留下的缺口：锦囊此前只算了 `infoBase.fc`（本体战力），
 * **洗炼出来的特殊属性**（`exattr[spSilkAtt1/2 = 36/37]` → `#spSilkAttr[键].attr`）与
 * **锦囊技能战力**（`exattr[silkSkll1/2 = 34/35]` → `#skillCfg[键].fc`）**一点都没算**。
 *
 * ⚠️ 这两处 exattr 里存的都是**配置键**（1..16 / 1012 这种），不是属性数值：
 *    - `gSpSilkAtt(a)` → `hero_jinnang_data#spSilkAttr[a].attr`（客户端 @23818-23831）
 *    - `gSilkSkill(a)` → `hero_jinnang_data#skillCfg[a].fc`（客户端 @23784-23790）
 */
import path from 'node:path';
import { loadConfig } from '../src/core/config.ts';
import { GameData } from '../src/data/configLoader.ts';
import { heroFightCapacity, jinnangAttrOf, jinnangFcBonusOf } from '../src/game/services/fighting.ts';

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
const sp1 = data.record<{ attr?: Record<string, string> }>('hero_jinnang_data', 'spSilkAttr', 1);
const sp4 = data.record<{ attr?: Record<string, string> }>('hero_jinnang_data', 'spSilkAttr', 4);
const sk1011 = data.record<{ fc?: number; lev?: number }>('hero_jinnang_data', 'skillCfg', 1011);
const sk1012 = data.record<{ fc?: number; lev?: number }>('hero_jinnang_data', 'skillCfg', 1012);
console.log(`   spSilkAttr[1]=${JSON.stringify(sp1)}  [4]=${JSON.stringify(sp4)}`);
console.log(`   skillCfg[1011]=${JSON.stringify(sk1011)}  [1012]=${JSON.stringify(sk1012)}`);
check('16 条特殊属性池', data.records('hero_jinnang_data', 'spSilkAttr').length === 16);
check('池 1 = 万分比攻击 600', Number(sp1?.attr?.['53']) === 600, `${sp1?.attr?.['53']}`);
check('池 4 = 生命 120000（绝对值）', Number(sp4?.attr?.['11']) === 120000, `${sp4?.attr?.['11']}`);
check('技能 1011（1 级）fc = 36000', Number(sk1011?.fc) === 36000, `${sk1011?.fc}`);
check('技能 1012（2 级）fc = 144000', Number(sk1012?.fc) === 144000, `${sk1012?.fc}`);

/* ---------------- ② jinnangAttrOf ---------------- */
console.log('\n=== ② jinnangAttrOf（本体 + 洗炼 + 技能）===');
const base = jinnangAttrOf(data, [{ base_id: 9030010 }]);
check('只穿本体：fc = 7200、无属性', base.fcBonus === 7200 && Object.keys(base.flat).length === 0, JSON.stringify(base));

const withAttr = jinnangAttrOf(data, [
  { base_id: 9030010, exattr: [{ type: 36, target: 0, value: 1, desc: '' }] },
]);
console.log(`   洗炼池 1（万分比攻击）→ ${JSON.stringify(withAttr)}`);
check('★ 洗炼属性 池1 → 攻击 +6%（走 per）', withAttr.dmgPer === 600, `dmgPer=${withAttr.dmgPer}`);

const withHp = jinnangAttrOf(data, [
  { base_id: 9030010, exattr: [{ type: 37, target: 0, value: 4, desc: '' }] },
]);
console.log(`   洗炼池 4（生命 12 万）→ ${JSON.stringify(withHp)}`);
check('★ 洗炼属性 池4 → 生命 +120000（走 flat）', Number(withHp.flat['11']) === 120000, JSON.stringify(withHp.flat));

const withSkill = jinnangAttrOf(data, [
  { base_id: 9030010, exattr: [{ type: 34, target: 0, value: 1012, desc: '' }] },
]);
console.log(`   技能槽 34 = 1012（高级技能）→ ${JSON.stringify(withSkill)}`);
check('★ 锦囊技能 fc 计入（7200 + 144000）', withSkill.fcBonus === 7200 + 144000, `${withSkill.fcBonus}`);

const both = jinnangAttrOf(data, [
  {
    base_id: 9030010,
    exattr: [
      { type: 34, target: 0, value: 1012, desc: '' },
      { type: 36, target: 0, value: 4, desc: '' },
    ],
  },
]);
check('技能 + 洗炼一起算（fc 151200 / 生命 120000）', both.fcBonus === 151200 && Number(both.flat['11']) === 120000, JSON.stringify(both));

/* ---------------- ③ 与 jinnangFcBonusOf 一致 ---------------- */
console.log('\n=== ③ 兼容旧接口 ===');
check(
  '`jinnangFcBonusOf` = `jinnangAttrOf().fcBonus`（含技能）',
  jinnangFcBonusOf(data, [{ base_id: 9030010, exattr: [{ type: 34, value: 1012 }] }]) === 151200
);

/* ---------------- ④ 真进 fc（heroFightCapacity） ---------------- */
console.log('\n=== ④ 进 fc（100 级 / 5 星样本）===');
const hero = { base_id: 105010, lev: 100, star: 5, stage: 0 };
const baseRow = data.record('hero_data', 'heroBase', hero.base_id);
const fcNone = heroFightCapacity(data, { ...hero, jinnang_list: [] }, baseRow);
const fcBody = heroFightCapacity(data, { ...hero, jinnang_list: [{ base_id: 9030010 }] }, baseRow);
const fcAll = heroFightCapacity(
  data,
  {
    ...hero,
    jinnang_list: [
      {
        base_id: 9030010,
        exattr: [
          { type: 34, target: 0, value: 1012, desc: '' },
          { type: 36, target: 0, value: 4, desc: '' },
        ],
      },
    ],
  },
  baseRow
);
console.log(`   无锦囊 ${fcNone} → 只穿本体 ${fcBody}（+${fcBody - fcNone}）→ 洗炼+技能 ${fcAll}（+${fcAll - fcBody}）`);
check('本体 fc 7200 全额进战力', fcBody - fcNone === 7200, `Δ=${fcBody - fcNone}`);
/** 技能 144000 + 生命 120000×0.15 = 18000 ⇒ 合计 +162000 */
check('洗炼生命 + 技能 fc 都进战力（+162000）', fcAll - fcBody === 144000 + 18000, `Δ=${fcAll - fcBody}`);

console.log(`\n===== 结果: ${pass} 通过 / ${fail} 失败 =====`);
process.exit(fail === 0 ? 0 : 1);
