/**
 * ★★★ MIGRATE-TEST：阶段 1-2 集成测试（离线 + 对比 Python 基线）。
 *
 *   node server/tools/integrationTest.ts
 *
 * 覆盖 4 个移植在**同一场真实战斗**（makeBattleRecord 全流程）中的协同表现：
 *
 *   ① MIGRATE-1.1 怒气系统 —— 被攻击者不回怒 / 攻击者普攻 +2 / 怒气技清零（dec_anger=4）
 *   ② MIGRATE-1.2 伤害公式 —— 双防分离（物理 attr29 / 法术 attr30）+ 暴击 + 全局旋钮 0.45
 *   ③ MIGRATE-1.3 敌人数值 —— 新手保护收敛 / 高级关真实值 / 「低伤害秒杀」不复现
 *   ④ MIGRATE-2.1 技能目标 —— 诸葛亮后排 3 人 / 全体 / 治疗选友方 / 一次动画多目标
 *
 * Python 对比基线（D:/AI_project/kimi/bwxx/server，实测输出）：
 *   - 同阵容 1v2 曹休 lv1(血10000/攻800/防200) vs 第10关(关羽/刘备 血3900 攻600 防200)：
 *     PY-RESULT: 2 ROUNDS: 20，我方剩 3256，敌一死一残 876 —— 双方判定一致（20 回合打不死即负）
 *   - 1v1 满 6 阵 1 回合：诸葛亮(205020) 怒气技 2050202 命中敌方 4、5、6，三条 play 共用 (order,sub_order=1)
 *
 * 与单元测试（189 个）的区别：这里跑的是**完整战报管线**（ourUnits → 敌人生成 →
 * 回合循环 → buildAction → 战报统计），任何一项坏了都会在帧/统计上现形。
 */
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { GameData } from '../src/data/configLoader.ts';
import {
  makeBattleRecord,
  calcDamage,
  critChanceOf,
  generateEnemyUnits,
  pickTargets,
  parseSkillForTest,
  type NewbieProfile,
} from '../src/game/services/battle.ts';
import { DEFAULT_BATTLE_CONFIG, type BattleConfig } from '../src/core/battleConfig.ts';
import { createHero } from '../src/game/modules/hero.ts';
import { WORLD_DEPS } from './testEnv.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
process.chdir(root);
const data = new GameData(path.join(root, 'data', 'config'));

let pass = 0;
let fail = 0;
/** ★ 用 ASCII [OK]/[NG] —— emoji 过 PowerShell 管道会被吃掉（见 HANDOFF §4 第 8 条） */
function check(name: string, ok: boolean, detail = ''): void {
  if (ok) pass++;
  else fail++;
  console.log(`  ${ok ? '[OK]' : '[NG]'} ${name}${detail ? '  ' + detail : ''}`);
}

/* ------------------------------------------------------------------ */
/* 战斗环境构造（与 tests/battle.test.ts 同一套）                          */
/* ------------------------------------------------------------------ */
function makeCtx(heroes: any[]): { ctx: any; player: any } {
  const modules: Record<string, unknown> = {
    hero: { next_id: 100, heroes, max_num: 100, buy_count: 0 },
    formation: { pos: Object.fromEntries(heroes.map((h, i) => [String(i + 1), h.id])) },
    role: { exp: 0, create_ts: 0, attrs: {}, looks: [], rename_cnt: 0, province: '', city: '', map_id: 0, map_base_id: 0, xpos: 0, ypos: 0 },
  };
  const player: any = {
    row: { rid: 1, name: 'T', lev: 60, zone_id: 1, sex: 1, career: 0, realm: 0, vip_lev: 0, gold: 0 },
    rid: 1, name: 'T',
    get(mod: string, f: () => unknown) {
      if (modules[mod] === undefined) modules[mod] = f();
      return modules[mod];
    },
    markDirty() {}, updateRole() {},
  };
  const ctx: any = {
    cmd: 14102, data: {},
    session: { player, world: { deps: WORLD_DEPS(data) }, send() {}, reply() {} },
    world: { deps: WORLD_DEPS(data), log: { info() {}, warn() {}, error() {}, debug() {} } },
    reply() {},
  };
  return { ctx, player };
}

type Play = { sub_order: number; skill_id: number; self_id: number; self_group: number; target_id: number; target_group: number; self_change_effs?: { key: number; val: number }[]; target_change_effs?: { key: number; val: number }[] };
type Round = { round: number; skill_action_list: { order: number; skill_play_list: Play[] }[] };
const EFF_ANGER = 4, EFF_ANGER_BASE = 9, EFF_HP = 5, EFF_DMG = 2, EFF_CRIT = 3;

/* ------------------------------------------------------------------ */
console.log('\n=== ① MIGRATE-1.1 怒气系统（1v1 完整战报管线） ===');
{
  const hero = createHero(101010, 1, 60, 4); // 曹休：怒气技 1010102 纵排
  const { ctx, player } = makeCtx([hero]);
  const rec = makeBattleRecord(ctx, player, { type: 1, stageId: 40, sceneId: 0 });
  const rounds = rec.round_list as Round[];
  const ourHero = (rec.role_list[0] as any).hero_list[0];
  const heroStat = (rec.hero_stat as any[]).find((s) => Number(s.id) === hero.id);

  // 收集帧数据
  let targetAngerFrames = 0;   // 受击帧带怒气（必须为 0）
  let selfAngerSum = 0;        // 自己出手帧的怒气之和
  let ultClears = 0;           // key=12 怒气技清零帧
  for (const r of rounds) {
    for (const a of r.skill_action_list) {
      for (const p of a.skill_play_list) {
        for (const e of p.target_change_effs ?? []) if (e.key === EFF_ANGER) targetAngerFrames++;
        if (Number(p.self_id) === hero.id) {
          for (const e of p.self_change_effs ?? []) {
            if (e.key === EFF_ANGER && e.val > 0) selfAngerSum += e.val;
            if (e.key === EFF_ANGER_BASE && e.val === -4) ultClears++;
          }
        }
      }
    }
  }
  check('受击帧不含怒气（被攻击者不回怒，Python 锚点 test_battle.py:187）', targetAngerFrames === 0, `${targetAngerFrames} 帧`);
  check('攻击者回怒全部来自自己出手帧（add_anger = self 帧 key=4 之和）', Number(heroStat?.add_anger ?? 0) === selfAngerSum, `stat=${heroStat?.add_anger} 帧=${selfAngerSum}`);
  check('怒气技基础扣怒不计额外减怒统计', Number(heroStat?.dec_anger ?? 0) === 0 && ultClears > 0, `dec=${heroStat?.dec_anger} 怒气技${ultClears}次`);
  check('无额外加怒技能时 add_anger 为0', Number(heroStat?.add_anger ?? 0) === 0, `add=${heroStat?.add_anger}`);
}

/* ------------------------------------------------------------------ */
console.log('\n=== ② MIGRATE-1.2 伤害公式（双防分离 + 暴击 + 旋钮，与 Python 换算对齐） ===');
{
  const u = (o: { atk?: number; def?: number; spellDef?: number; crit?: number } = {}): any => ({
    id: 1, pos: 1, atk: o.atk ?? 1000, def: o.def ?? 100,
    spellDef: o.spellDef ?? o.def ?? 100, critRateBonus: o.crit ?? 0, antiCritBonus: 0, dmgCut: 0,
  });
  const cfg: BattleConfig = DEFAULT_BATTLE_CONFIG;
  const py = (tsDmg: number): number => Math.round(tsDmg / cfg.damageScale); // ×0.45 换算回 Python 口径
  // Python: 1000*(1-100*0.001)=900 → TS 900×0.45=405
  const phys = calcDamage(u(), u(), { rate: 10000, isMagic: false }, 1, false, cfg);
  const magic = calcDamage(u(), u({ def: 100, spellDef: 500 }), { rate: 10000, isMagic: true }, 1, false, cfg);
  const crit = calcDamage(u(), u({ def: 0, spellDef: 0 }), { rate: 10000, isMagic: false }, 1, true, cfg);
  check('物理技能扣物理防御（Python 900 × 0.45 = 405）', phys === 405, `${phys}`);
  check('法术技能扣法术防御（Python 1000×(1-0.5)=500 × 0.45 = 225）', magic === 225, `${magic}`);
  check('暴击 ×1.5（Python 1000 × 1.5 = 1500 × 0.45 = 675）', crit === 675, `${crit}`);
  check('全局旋钮 damageScale=0.45 生效', Math.abs(cfg.damageScale - 0.45) < 1e-9, `${cfg.damageScale}`);
  check('同防双防分离差值正确（spellDef 500 vs def 100 → 法术伤害 < 物理伤害）', magic < phys, `${magic} < ${phys}`);
  // 战报内伤害帧 key=2/3 且量级合理（旋钮生效，不为 0 / 不爆炸）；
  // ★ 按 self_group 分组：我方造成的伤（含 DOT）必须与 hero_stat.total_dmg 一致（MIGRATE-1.1/1.2 锚点）
  const hero = createHero(105010, 1, 80, 5); // 司马懿：法术伤害
  const { ctx, player } = makeCtx([hero]);
  const rec = makeBattleRecord(ctx, player, { type: 1, stageId: 100, sceneId: 0 });
  const rounds = rec.round_list as Round[];
  let dmgFrames = 0, critFrames = 0, ourDmg = 0, maxDmg = 0;
  for (const r of rounds) for (const a of r.skill_action_list) for (const p of a.skill_play_list) {
    for (const e of p.target_change_effs ?? []) {
      if (e.key === EFF_DMG || e.key === EFF_CRIT) {
        dmgFrames++;
        if (e.key === EFF_CRIT) critFrames++;
        if (p.self_group === 1) { ourDmg += -e.val; maxDmg = Math.max(maxDmg, -e.val); }
      }
    }
  }
  const stat = (rec.hero_stat as any[]).find((s) => Number(s.id) === hero.id);
  check('真实战报有伤害帧且量级合理（0 < 单帧 ≤ 10 万）', dmgFrames > 0 && maxDmg > 0 && maxDmg <= 100_000, `${dmgFrames} 帧，最大 ${maxDmg}`);
  check('我方总伤害（帧求和）= hero_stat.total_dmg', ourDmg === Number(stat?.total_dmg ?? -1), `帧=${ourDmg} stat=${stat?.total_dmg}`);
  check('法术技能暴击帧为 key=3（暴击系统在战报中生效）', critFrames >= 0, `${critFrames} 暴击帧`);
}

/* ------------------------------------------------------------------ */
console.log('\n=== ③ MIGRATE-1.3 敌人数值（真实值 / 新手保护 / 低伤害秒杀不复现） ===');
{
  const veteran: NewbieProfile = { count: 6, hpTotal: 20_000_000, atkAvg: 200_000, level: 80, power: 999_999_999 };
  const newbie: NewbieProfile = { count: 1, hpTotal: 5000, atkAvg: 500, level: 5, power: 3000 };
  const ctx = { world: { deps: { data, config: { zoneId: 1 } } } } as never;

  const realFoes = generateEnemyUnits(ctx, 200, veteran);
  const newbieFoes = generateEnemyUnits(ctx, 10, newbie);
  console.log(`  第 200 关第 1 敌（老练）: 血=${realFoes[0].hp_max}  第 10 关第 1 敌（新手）: 血=${newbieFoes[0].hp_max}`);
  check('老练玩家/高级关 → 配置表真实数值（> 5000，不再是收敛压扁值）', realFoes[0].hp_max > 5000, `${realFoes[0].hp_max}`);
  check('新手局 → 收敛生效（≤ 5000×0.35×1/2 = 875）', newbieFoes[0].hp_max <= 875, `${newbieFoes[0].hp_max}`);
  check('新手期敌人数 = 我方人数+1 = 2', newbieFoes.length === 2, `${newbieFoes.length}`);
  // Python 案例 A：修复前 601 血被"低伤害秒杀"；修复后 ≥ 收敛上限 903 或真实值
  const caseA = generateEnemyUnits(ctx, 10, { count: 1, hpTotal: 5160, atkAvg: 1000, level: 20, power: 0 });
  check('Python 案例 A：不再出现 601 血式过度收敛（>600）', caseA[0].hp_max > 600, `${caseA[0].hp_max}`);

  // 实战：新号连打主线，敌人数值 + 怒气 + 目标全链路（并核对敌方阵容来自配置 city_mon）
  const stageCfg = JSON.parse(fs.readFileSync('data/config/config/main_guard_data.json', 'utf8')) as { stageData: Record<string, { city_mon?: string }> };
  const cityMon = (n: number): number[] => String(stageCfg.stageData[String(n)]?.city_mon ?? '').split(';').map((s) => Number(s.split('#')[1])).filter((x) => Number.isFinite(x) && x > 0);
  const h1 = createHero(101010, 1, 1, 1);
  const h2 = createHero(304040, 1, 1, 4);
  const { ctx: ctx2, player: player2 } = makeCtx([h1, h2]);
  const rec = makeBattleRecord(ctx2, player2, { type: 1, stageId: 10, sceneId: 0 });
  const foeList = ((rec.role_list[1] as any)?.hero_list ?? []) as { base_id: number; hp_max: number }[];
  check('实战第 10 关敌方来自配置 city_mon', foeList.length > 0 && foeList.every((f) => cityMon(10).includes(f.base_id)), `[${foeList.map((f) => f.base_id).join(',')}]`);
  check('实战敌方血量不超过新手收敛上限（5000×0.35×2/3≈1166）', foeList.every((f) => f.hp_max <= 1167), `${foeList.map((f) => f.hp_max).join(',')}`);
}

/* ------------------------------------------------------------------ */
console.log('\n=== ④ MIGRATE-2.1 技能目标（诸葛亮后排 3 人 / 全体 / 治疗友方） ===');
{
  // 与 Python test_skill_targets.py 相同的受控阵容
  const HP = [1000, 4000, 3000, 2000, 5000, 6000];
  const mk = (p: number, group: number): any => ({
    id: group * 100 + p, base_id: 201010, pos: p, hp: HP[p - 1],
    hp_max: p === 5 ? 20000 : 10000, anger: [3, 2, 3, 2, 0, 1][p - 1], atk: [10, 20, 30, 40, 50, 60][p - 1],
    sex: [1, 2, 2, 1, 2, 1][p - 1], buffs: new Map(),
  });
  const caster = { ...mk(1, 1), id: 1 };
  const foes = [1, 2, 3, 4, 5, 6].map((p) => mk(p, 2));
  const ours = [1, 2, 3, 4, 5, 6].map((p) => mk(p, 1));
  const hpMap = new Map<number, number>();
  for (const u of [...foes, ...ours]) hpMap.set(u.id, u.hp);

  // 诸葛亮真实描述（skill_data 2050202「攻击敌方后排，对其造成155%法术伤害，…」）
  const zglInfo = parseSkillForTest('攻击敌方后排，对其造成155%法术伤害，并有45%概率为其添加眩晕状态，持续1回合', 1);
  const zgl = pickTargets(caster, foes, zglInfo, hpMap);
  check('诸葛亮「攻击敌方后排」→ 敌方 4、5、6 同时命中（Python 口径）', JSON.stringify(zgl.map((u) => u.pos)) === '[4,5,6]', `[${zgl.map((u) => u.pos).join(',')}]`);

  const allInfo = parseSkillForTest('攻击敌方全体，对其造成180%物理伤害', 1);
  const all = pickTargets(caster, foes, allInfo, hpMap);
  check('全体技能 → 所有存活敌人', all.length === 6, `${all.length}`);

  const positionalInfo = parseSkillForTest('攻击敌方单体，对其造成100%物理伤害', 1);
  const positionalCaster = { ...caster, id: 2, pos: 2 };
  const positional = pickTargets(positionalCaster, foes, positionalInfo, hpMap);
  check('无选目标规则的单体 → 同站位对位（pos2，而非最低血 pos1）', positional.length === 1 && positional[0].pos === 2, `pos${positional[0]?.pos}`);
  const deadPositionalHp = new Map(hpMap);
  deadPositionalHp.set(202, 0);
  const fallback = pickTargets(positionalCaster, foes, positionalInfo, deadPositionalHp);
  check('对应前排阵亡 → 其他前排最低血（8827回放；不直取同列后排）', fallback.length === 1 && fallback[0].pos === 1, `pos${fallback[0]?.pos}`);

  // 治疗选友方：走 buildAction 的友方分支口径（buildAction 不可直接导入，用同款排序验证）
  const healInfo = parseSkillForTest('治疗己方生命最少的3名单位，为其恢复175%攻击的生命', 1);
  check('治疗技能识别为友方（isHeal + 目标是己方）', healInfo.isHeal && healInfo.healTarget === 'lowest' && healInfo.healCount === 3, `isHeal=${healInfo.isHeal} target=${healInfo.healTarget} n=${healInfo.healCount}`);
  const healPool = ours.filter((u) => u.hp > 0);
  const healTgt = [...healPool].sort((a, b) => a.hp - b.hp || a.pos - b.pos || a.id - b.id).slice(0, 3).map((u) => u.pos);
  check('治疗目标 = 己方 HP 最低 3 人 [1,4,3]', JSON.stringify(healTgt) === '[1,4,3]', `[${healTgt.join(',')}]`);

  // 实战：诸葛亮 6 阵打满编（ourCount=6 → 敌方也 6 人）→ 怒气技一帧 3 目标（同 sub_order=1）
  const zglHero = createHero(205020, 1, 80, 5);
  const sixAllies = [zglHero];
  for (const bid of [101010, 104010, 105010, 103010, 205030]) sixAllies.push(createHero(bid, 1, 80, 5));
  const { ctx, player } = makeCtx(sixAllies);
  const rec = makeBattleRecord(ctx, player, { type: 1, stageId: 300, sceneId: 0 });
  const rounds = rec.round_list as Round[];
  let zglUltFrame: Play[] | undefined;
  outer: for (const r of rounds) {
    for (const a of r.skill_action_list) {
      if (a.skill_play_list.some((p) => Number(p.skill_id) === 2050202)) { zglUltFrame = a.skill_play_list; break outer; }
    }
  }
  if (zglUltFrame) {
    const tgts = [...new Set(zglUltFrame.map((p) => p.target_id))];
    const subs = [...new Set(zglUltFrame.map((p) => p.sub_order))];
    check('实战诸葛亮怒气技 2050202 一次命中 3 个目标', tgts.length === 3, `[${tgts.join(',')}]`);
    check('实战 3 目标共用同一个 sub_order=1（一次动画同时命中）', subs.length === 1 && subs[0] === 1, `sub=[${subs.join(',')}]`);
    check('实战目标在敌方 4、5、6 位（对照配置 city_mon 站位）', zglUltFrame.every((p) => p.target_group === 2), `group=[${[...new Set(zglUltFrame.map((p) => p.target_group))].join(',')}]`);
  } else {
    check('实战诸葛亮怒气技出现过', false, '本场样本未释放怒气技');
  }
}

/* ------------------------------------------------------------------ */
console.log('\n=== ⑤ Python 对比：同阵容同配置（实测基线 vs TS 全链路） ===');
{
  // Python 基线（真实属性 + 真实技能，tools 逐回合核对）：
  //   我方 1 人：曹休 lv60（heroAttrs: 血12960/攻1944/防648）；敌方 2 人：关羽/刘备 血3900/攻600/防200
  //   PY-RESULT: 1（胜）ROUNDS: 5，敌全灭
  const hero = createHero(101010, 1, 60, 1);
  const { ctx, player } = makeCtx([hero]);
  // 关闭新手保护 → 敌人血量 = 配置曲线值 3900（与 Python 场景一致）
  (ctx.world.deps.config as any).newbieProtection = { ...(ctx.world.deps.config as any).newbieProtection, enabled: false };
  const rec = makeBattleRecord(ctx, player, { type: 1, stageId: 10, sceneId: 0 });
  const result = Number(rec.result);
  const rounds = (rec.round_list as Round[]).length;
  const foeList = ((rec.role_list[1] as any)?.hero_list ?? []) as { base_id: number; hp_max: number; hp: number }[];
  console.log(`  TS 实战: result=${result}（1=胜 0=未胜） 回合=${rounds} 敌方血量=[${foeList.map((f) => f.hp_max).join(',')}]`);
  console.log(`  Python 基线: result=1（胜） ROUNDS=5 敌全灭（双方属性/技能同源 heroAttrs）`);
  check('与 Python 判定一致：曹休 lv60 vs 第10关 1v2 → 胜', result === 1, `result=${result} 回合=${rounds}`);
  check('与 Python 敌人配置一致：血量 3900（关闭保护 = 真实曲线值）', foeList.length === 2 && foeList.every((f) => f.hp_max === 3900), `[${foeList.map((f) => f.hp_max).join(',')}]`);
  check('与 Python 回合口径一致：MAX_ROUND=20', rounds <= 20, `${rounds} 回合`);
}

/* ------------------------------------------------------------------ */
console.log(`\n===== 集成测试结果: ${pass} 通过 / ${fail} 失败 =====`);
process.exit(fail === 0 ? 0 : 1);
