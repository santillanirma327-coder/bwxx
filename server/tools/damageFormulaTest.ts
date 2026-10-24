/**
 * MIGRATE-1.2 伤害公式融合验证 —— Python 双防分离 + TypeScript 暴击/全局旋钮。
 *
 * 运行: node server/tools/damageFormulaTest.ts
 *
 * 对齐 Python 基线脚本: kimi/bwxx/server/tools/verify_damage.py（20 项全过）
 * 验证内容:
 *   1. 基础公式: 攻击×倍率, 防御每点减伤 0.1%, 上限 75%, 负防御不减伤, 保底 1 点
 *   2. 双防分离: 物理技能扣 attr 29, 法术/策略技能扣 attr 30
 *   3. 暴击系统: 确定性暴击 + 暴击倍率 + attr 77/78 加成
 *   4. 全局旋钮: damageScale 默认 0.45, config.json battle 段可覆盖
 *   5. 与 Python calculate_damage 的对比（× DAMAGE_SCALE 换算）
 *   6. 真实战斗烟囱测试: makeBattleRecord 能跑完、双防字段已注入双方单位
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GameData } from '../src/data/configLoader.ts';
import {
  calcDamage,
  critChanceOf,
  parseSkillForTest,
  enemyUnits,
  ourUnits,
  DEFAULT_NEWBIE_PROTECTION,
} from '../src/game/services/battle.ts';
import { DEFAULT_BATTLE_CONFIG, battleConfigOf } from '../src/core/battleConfig.ts';
import type { BattleConfig } from '../src/core/battleConfig.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const data = new GameData(path.join(root, 'data', 'config'));

let pass = 0;
const failures: string[] = [];
function check(name: string, cond: boolean, detail = ''): void {
  if (cond) {
    pass++;
    console.log(`  OK ${name} ${detail}`);
  } else {
    failures.push(`${name} ${detail}`);
    console.log(`  FAIL ${name} ${detail}`);
  }
}

/** 造一个最小 BattleUnit（只填伤害公式用到的字段，其余给安全默认值） */
function unit(o: Partial<{ atk: number; def: number; spellDef: number; crit: number; antiCrit: number }> = {}): any {
  return {
    id: 1, pos: 1, atk: o.atk ?? 1000, def: o.def ?? 100,
    spellDef: o.spellDef ?? o.def ?? 100,
    critRateBonus: o.crit ?? 0, antiCritBonus: o.antiCrit ?? 0,
    dmgCut: 0,
  };
}
const SK = (rate: number, isMagic: boolean) => ({ rate, isMagic });
const base: BattleConfig = DEFAULT_BATTLE_CONFIG;

console.log('== 1. 基础公式: 攻击 x 倍率, 防御每点减伤 0.1%, 上限 75%, 保底 1 ==');
// Python: 1000 * (1 - 100*0.001) = 900 → TS 再乘 0.45 旋钮 = 405
check('普攻 atk1000/def100', calcDamage(unit(), unit(), SK(10000, false), 1, false, base) === 405,
  `(Python 900 × 0.45 = 405)`);
// Python: 1000*2.35*(1-0.1) = 2115 → ×0.45 = 951.75 → round 952
check('怒气技235% atk1000/def100', calcDamage(unit(), unit(), SK(23500, false), 1, false, base) === 952,
  `(Python 2115 × 0.45 = 951.75)`);
// 防御 750 = 75% 上限: 1000*0.25*0.45 = 112.5 → 113
check('防御上限75% def750', calcDamage(unit(), unit({ def: 750 }), SK(10000, false), 1, false, base) === 113);
// 超过上限仍 75%
check('防御超限仍75% def10000', calcDamage(unit(), unit({ def: 10000 }), SK(10000, false), 1, false, base) === 113);
// 保底 1 点
check('保底1点 atk0', calcDamage(unit({ atk: 0 }), unit(), SK(10000, false), 1, false, base) === 1);
// 负防御不减伤
check('负防御不减伤', calcDamage(unit(), unit({ def: -10 }), SK(10000, false), 1, false, base) === 450);

console.log('== 2. 双防分离 (attr 29 = 物理防御, attr 30 = 法术/策略防御) ==');
const t = unit({ def: 700, spellDef: 0 });
// 物理: 1000*(1-0.7)=300 → ×0.45 = 135
check('物理扣物理防御', calcDamage(unit(), t, SK(10000, false), 1, false, base) === 135, '(def=700 减 70%)');
// 法术: 1000*(1-0)=1000 → ×0.45 = 450
check('法术扣法术防御', calcDamage(unit(), t, SK(10000, true), 1, false, base) === 450, '(spellDef=0 减 0%)');
// 任务书用例: def100/spellDef500 → 法术 1000*(1-0.5)*0.45 = 225
check('法术扣法防(任务书用例)', calcDamage(unit(), unit({ def: 100, spellDef: 500 }), SK(10000, true), 1, false, base) === 225);
check('物理扣物防(任务书用例)', calcDamage(unit(), unit({ def: 100, spellDef: 500 }), SK(10000, false), 1, false, base) === 405);

console.log('== 2b. 技能伤害类型识别（与 Python _skill_info 的 spell 正则同口径） ==');
const skPhys = parseSkillForTest('攻击敌方单体，对其造成100%物理伤害');
const skMagic = parseSkillForTest('攻击敌方单体，对其造成235%法术伤害');
const skSpell = parseSkillForTest('对敌方全体造成150%策略伤害');
check('物理技能识别', skPhys.isMagic === false && skPhys.rate === 10000);
check('法术技能识别', skMagic.isMagic === true && skMagic.rate === 23500);
check('策略技能识别(也算法术)', skSpell.isMagic === true);
check('配置表物理/法术技能并存', (() => {
  const sheet = data.sheet<Record<string, Record<string, unknown>>>('skill_data', 'skillData');
  let phy = 0, mag = 0;
  for (const v of Object.values(sheet)) {
    const d = String(v.desc ?? '');
    if (/(?:法术|策略)伤害/.test(d)) mag++;
    else if (/物理伤害/.test(d)) phy++;
  }
  return phy > 100 && mag > 50;
})(), `物理130/法术78 左右`);

console.log('== 3. 暴击系统 (TypeScript 优势: Python 没有) ==');
// 非暴击: 405; 暴击: 405 × 1.5 = 607.5 → 608
check('暴击×1.5', calcDamage(unit(), unit(), SK(10000, false), 1, true, base) === 608);
// attr 77 = 5000 (暴击几率+50%): 15 + 50 = 65% 暴击率
check('attr77 加成暴击率', critChanceOf(unit({ crit: 5000 }), unit(), base) === 65, '(15% 基础 + 50%)');
// attr 78 = 3000 (抗暴): 15 + 50 - 30 = 35%
check('attr78 抗暴扣暴击率', critChanceOf(unit({ crit: 5000 }), unit({ antiCrit: 3000 }), base) === 35);
// 纯基础: 15%（与旧版 CRIT_RATE=15 完全一致 —— 没配 attr77/78 的单位行为不变）
check('无属性时退化为15%', critChanceOf(unit(), unit(), base) === 15);
check('暴击率不超100/不为负', critChanceOf(unit({ crit: 99999 }), unit({ antiCrit: 1 }), base) === 100
  && critChanceOf(unit(), unit({ antiCrit: 99999 }), base) === 0);

console.log('== 4. 全局旋钮 damageScale（config.json battle 段可覆盖） ==');
check('默认 0.45', base.damageScale === 0.45);
const tuned: BattleConfig = { ...base, damageScale: 1.0 };
// scale=1 时与 Python 逐位一致
check('damageScale=1 时与 Python 完全一致',
  calcDamage(unit(), unit(), SK(10000, false), 1, false, tuned) === 900
  && calcDamage(unit(), unit(), SK(23500, false), 1, false, tuned) === 2115);
const overridden = battleConfigOf({ config: { battle: { damageScale: 0.5, critRateBase: 20 } } });
check('config.json battle 段覆盖生效', overridden.damageScale === 0.5 && overridden.critRateBase === 20
  && overridden.maxDefenseReduction === 0.75);
check('无配置时用默认', battleConfigOf(undefined).damageScale === 0.45);

console.log('== 5. 与 Python calculate_damage 对比（× DAMAGE_SCALE 换算） ==');
// Python 基线（verify_damage.py 第 1/2 组结果）× 0.45 后逐一核对
const pyCases: [string, number, number, number, boolean][] = [
  // [名称, atk, def(用于所选防), rate, isMagic]
  ['普攻', 1000, 100, 10000, false],
  ['怒气技235%', 1000, 100, 23500, false],
  ['防御上限', 1000, 750, 10000, false],
  ['保底', 0, 100, 10000, false],
];
for (const [name, atk, def, rate, magic] of pyCases) {
  const py = Math.max(1, Math.floor(atk * (rate / 10000) * (1 - Math.min(0.75, Math.max(0, def * 0.001)))));
  const ts = calcDamage(unit({ atk }), unit({ def }), SK(rate, magic), 1, false, base);
  /** ★ 保底在旋钮**之后**（两边都是 max(1, ·) 收尾），所以 py=1 时 TS 也是 1 而不是 0.45 */
  const expect = py === 1 ? 1 : Math.round(py * 0.45);
  check(`${name}: Python ${py} × 0.45 = TS`, ts === expect, `TS=${ts}`);
}

console.log('== 6. 真实战斗烟囱测试（配置表数值 + 双防注入双方单位） ==');
{
  const { makeBattleRecord } = await import('../src/game/services/battle.ts');
  const heroMod = await import('../src/game/modules/hero.ts');
  const { WORLD_DEPS: env } = await import('./testEnv.ts');
  const save = [heroMod.createHero(101010, 1, 1, 1), heroMod.createHero(304040, 2, 1, 4)];
  const modules: Record<string, unknown> = {
    hero: { next_id: 3, heroes: save, max_num: 100, buy_count: 0 },
    formation: { pos: { '1': save[0]!.id, '2': save[1]!.id } },
    role: { exp: 0, create_ts: 0, attrs: {}, looks: [], rename_cnt: 0, province: '', city: '', map_id: 0, map_base_id: 0, xpos: 0, ypos: 0 },
  };
  const p2: any = {
    row: { rid: 1, name: '测试', lev: 1, zone_id: 1, sex: 1, career: 0, realm: 0, vip_lev: 0, gold: 0 },
    rid: 1, name: '测试',
    get(mod: string, factory: () => unknown) { if (modules[mod] === undefined) modules[mod] = factory(); return modules[mod]; },
    markDirty() {}, updateRole() {},
  };
  const ctx2: any = {
    cmd: 14102, data: {},
    session: { player: p2, world: { deps: env(data) }, send() {}, reply() {} },
    world: { deps: env(data), log: { info() {}, warn() {}, error() {}, debug() {} } },
    reply() {},
  };
  /** 双防注入检查：用与战报同一套构造器造双方单位 */
  const ours = ourUnits(ctx2, p2);
  const foes = enemyUnits(ctx2, 1, 5, ours.length, ours.reduce((a, u) => a + u.hp_max, 0));
  check('我方单位带 spellDef（attr 30，兜底 ≥ 物防）',
    ours.length > 0 && ours.every((u) => typeof u.spellDef === 'number' && u.spellDef >= u.def),
    `曹休 def=${ours[0]?.def} spellDef=${ours[0]?.spellDef}`);
  check('我方单位带暴击字段',
    ours.every((u) => u.critRateBonus === 0 && u.antiCritBonus === 0),
    `基础表无 attr77/78 ⇒ 退化为固定 15% 暴击（旧行为不变）`);
  check('敌方单位带 spellDef',
    foes.length > 0 && foes.every((u) => typeof u.spellDef === 'number' && u.spellDef > 0),
    `第1关怪 def=${foes[0]?.def} spellDef=${foes[0]?.spellDef}`);
  check('第1关怪 attr30 = attr29（等级表同值）', foes[0]!.spellDef === foes[0]!.def);
  // 模拟器 smoke：跑完一场不抛异常且产生伤害
  let smokeOk = false, totalDmg = 0;
  try {
    const rec = makeBattleRecord(ctx2, p2, { type: 1, stageId: 1, sceneId: 0 });
    smokeOk = rec.round_list.length > 0;
    totalDmg = save.reduce((a, h) => a + Number((rec.hero_stat as any[])?.find((s) => s.id === h.id)?.total_dmg ?? 0), 0);
  } catch (e) {
    console.log('  battle threw:', (e as Error).message);
  }
  check('战报可正常生成（融合公式跑完整场）', smokeOk, `我方总伤害=${totalDmg}`);
  check('战报有伤害且量级合理（旋钮生效后不为 0/不爆炸）', totalDmg > 0 && totalDmg < 1e6, `total_dmg=${totalDmg}`);
}

console.log(`\n${failures.length === 0 ? '✅' : '❌'} 通过 ${pass} / ${pass + failures.length}`);
if (failures.length > 0) {
  console.log('失败项:');
  for (const f of failures) console.log('  - ' + f);
  process.exit(1);
}
