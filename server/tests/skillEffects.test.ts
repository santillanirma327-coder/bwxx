/**
 * MIGRATE-2.2 技能效果（buff/debuff/控制）单元测试
 *
 * 覆盖：
 *   1. 技能描述解析：概率（buffChance）/吸血（drainRate/drainTarget）/自我增伤（selfDmgUp）
 *   2. 眩晕：45% 概率（诸葛亮 2050202）挂上后目标跳过出手
 *   3. 沉默：40% 概率（郭嘉 1050702）挂上后目标只能普攻、满怒保留
 *   4. 吸血：夏侯惇（1050602）治疗自己 / 少女甄姬（1040402）治疗己方生命最少其他武将
 *   5. 自我增伤：赵云（2050102）伤害提升 10% 可叠加，下一次必杀伤害变高
 *   6. 确定性：同一输入重放战报逐字节一致
 *
 * 运行：cd server && node tests/skillEffects.test.ts
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GameData } from '../src/data/configLoader.ts';
import { makeBattleRecord, parseSkillForTest } from '../src/game/services/battle.ts';
import { createHero } from '../src/game/modules/hero.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const data = new GameData(path.join(root, 'data', 'config'));

let failures = 0;
function check(name: string, cond: boolean, detail = ''): void {
  if (cond) console.log(`  ok - ${name}${detail ? ' ' + detail : ''}`);
  else {
    failures += 1;
    console.error(`  FAIL - ${name} ${detail}`);
  }
}

function makeCtx(heroes: any[]): { ctx: any; player: any } {
  const modules: Record<string, unknown> = {
    hero: { next_id: 100, heroes, max_num: 100, buy_count: 0 },
    formation: { pos: Object.fromEntries(heroes.map((h, i) => [String(i + 1), h.id])) },
    role: { exp: 0, create_ts: 0, attrs: {}, looks: [], rename_cnt: 0, province: '', city: '', map_id: 0, map_base_id: 0, xpos: 0, ypos: 0 },
  };
  const player: any = {
    row: { rid: 1, name: 'T', lev: 60, zone_id: 1, sex: 1, career: 0, realm: 0, vip_lev: 0, gold: 0 },
    rid: 1, name: 'T',
    readValidated(mod: string, validate: (value: unknown) => void) { validate(modules[mod]); return modules[mod]; },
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

/** 战报里所有 buff 帧（拍平） */
function buffPlays(rec: any): any[] {
  const out: any[] = [];
  for (const r of rec.round_list as any[])
    for (const b of (r.buff_action_list as any[]) ?? [])
      for (const p of b.buff_play_list as any[]) out.push({ round: r.round, ...p });
  return out;
}

/** buff_id -> eff_type（查配置表） */
function effTypeOf(buffId: number): number {
  const row = (data.sheet('skill_buff_data', 'buffData') as any)[String(buffId)];
  return row ? Number(row.eff_type) : -1;
}

/** 战报里某单位的所有出手帧（skill_id 列表，按回合） */
function unitActions(rec: any, group: number, id: number): { round: number; skillId: number }[] {
  const out: { round: number; skillId: number }[] = [];
  for (const r of rec.round_list as any[])
    for (const a of r.skill_action_list as any[]) {
      const p = a.skill_play_list[0];
      if (p.self_group === group && p.self_id === id)
        out.push({ round: r.round, skillId: p.skill_id });
    }
  return out;
}

function heroBase(bid: number): any {
  return (data.sheet('hero_data', 'heroBase') as any)[String(bid)];
}

console.log('[1] 技能描述解析（parseSkillForTest）');
{
  const stun = parseSkillForTest('攻击敌方后排，对其造成155%法术伤害，并有45%概率为其添加眩晕状态，持续1回合', 3);
  check('45%概率解析', stun.buffChance === 45);
  const silence = parseSkillForTest('攻击敌方前排，对其造成163%法术伤害，并有40%概率为其添加沉默状态，持续1回合', 3);
  check('40%概率解析', silence.buffChance === 40);
  const plain = parseSkillForTest('攻击敌方单体，对其造成100%物理伤害', 3);
  check('无概率默认 100%', plain.buffChance === 100 && plain.drainRate === 0 && plain.selfDmgUp === null);
  const drainSelf = parseSkillForTest('攻击敌方纵排，对其造成223%物理伤害，其中30%比例会吸收为生命治疗自己', 3);
  check('吸血(自己) 30%', drainSelf.drainRate === 3000 && drainSelf.drainTarget === 'self');
  const drainAlly = parseSkillForTest('攻击敌方单体，对其造成333%法术伤害，其中10%比例会吸收为生命治疗己方生命最少的其他武将', 3);
  check('吸血(友方最低血) 10%', drainAlly.drainRate === 1000 && drainAlly.drainTarget === 'ally_lowest');
  const dmgUp = parseSkillForTest('攻击敌方纵排，对其造成212%物理伤害，并使自己伤害提升10%，持续7回合，可叠加', 3);
  check('自我增伤 10%/7回合/可叠加',
        dmgUp.selfDmgUp?.pct === 10 && dmgUp.selfDmgUp?.rounds === 7 && dmgUp.selfDmgUp?.stackable === true);
  const burnConditional = parseSkillForTest('攻击敌方后排，对其造成155%物理伤害，如果目标处于燃烧状态，则本次伤害提升60%', 3);
  check('燃烧条件伤害 60%', burnConditional.requiresBurn && burnConditional.burnDamageUpPct === 60);
  const executeConditional = parseSkillForTest('攻击敌方纵排，对其造成212%法术伤害，如果施放技能后目标处于燃烧状态且生命小于20%，则有50%概率为其添加暴毙状态', 3);
  check('燃烧低血量斩杀条件解析', executeConditional.burnExecuteBelowPct === 20 && executeConditional.burnExecuteChance === 50);
}

console.log('[2] 眩晕（诸葛亮 2050202, 45%）：挂上后目标跳过出手');
{
  // 确定性落点：roll = (round*13 + order*17 + pos*7 + id*3) % 100，
  // round=2（首次必杀）order=1 pos=4 id=10 → 稳定哈希掷点 33 < 45 ⇒ 必中
  const zgl = createHero(205020, 10, 100, 5);
  const { ctx, player } = makeCtx([zgl]);
  const rec: any = makeBattleRecord(ctx, player, {
    type: 1, stageId: 0, sceneId: 0, forceWin: false,
    foes: [{ base_id: 403010, lev: 100, star: 5, pos: 4 }],
  });
  const stuns = buffPlays(rec).filter((p) => p.action_type === 1 && effTypeOf(p.buff_id) === 1);
  check('第 2 回合必杀挂上眩晕', stuns.length > 0 && stuns[0].round === 2,
        `眩晕×${stuns.length} round=${stuns[0]?.round}`);
  const foeId = rec.role_list[1].hero_list[0].id;
  const foeStat = (rec.hero_stat as any[]).find((s) => s.group === 2 && s.id === foeId);
  // 眩晕挂上（我方阶段）→ 同一回合敌方阶段目标跳过出手（空动作帧）
  const foeActsR2 = unitActions(rec, 2, foeId).filter((a) => a.round === 2);
  const skipFrames = (rec.round_list as any[])
    .filter((r) => r.round === 2)
    .flatMap((r) => r.skill_action_list)
    .flatMap((a: any) => a.skill_play_list)
    .filter((p: any) => p.self_group === 2 && p.self_id === foeId);
  const isSkip = skipFrames.length > 0 && skipFrames.every(
    (p: any) => p.target_change_effs.length === 0 && p.self_change_effs.length === 0);
  check('被眩晕目标当回合跳过出手（空动作帧/无帧）', foeActsR2.length === 0 || isSkip,
        JSON.stringify(foeActsR2));
  check('眩晕统计与本场实际施加次数一致', foeStat.stun_count === stuns.length,
        `stun=${foeStat.stun_count} applied=${stuns.length}`);
}

console.log('[3] 沉默（郭嘉 1050702, 40%）：被沉默者只能普攻');
{
  // 确定性落点：round=2 order=1 pos=6 id=17 → (26+17+42+51)%100 = 36 < 40 ⇒ 必中
  // 敌方初始怒 2 → 第 2 回合本可满怒放必杀，被沉默后只能普攻
  const gj = createHero(105070, 17, 100, 5);
  const { ctx, player } = makeCtx([gj]);
  const rec: any = makeBattleRecord(ctx, player, {
    type: 1, stageId: 0, sceneId: 0, forceWin: false,
    foes: [{ base_id: 403010, lev: 100, star: 5, pos: 6, hpPct: 1000 }],
  });
  const silences = buffPlays(rec).filter((p) => p.action_type === 1 && effTypeOf(p.buff_id) === 6);
  check('第 2 回合必杀挂上沉默', silences.length > 0 && silences[0].round === 2,
        `沉默×${silences.length} round=${silences[0]?.round}`);
  const foeId = rec.role_list[1].hero_list[0].id;
  const foeBase = heroBase(403010);
  const foeActsR2 = unitActions(rec, 2, foeId).filter((a) => a.round === 2);
  check('沉默生效回合目标满怒也只能普攻',
        foeActsR2.length > 0 &&
        foeActsR2.every((a) => a.skillId === Number(foeBase.normal_skill)),
        JSON.stringify(foeActsR2) + ` 普攻=${foeBase.normal_skill} 必杀=${foeBase.anger_skill}`);
  const foeStat = (rec.hero_stat as any[]).find((s) => s.group === 2 && s.id === foeId);
  check('存活长战斗中沉默次数与施加帧一致', foeStat.silence_count === silences.length, `sil=${foeStat.silence_count} applied=${silences.length}`);
  /** 沉默只禁怒气技；用基础扣怒帧核对之后恢复释放，额外减怒统计不含基础消耗。 */
  const foeDecDuringSilence = (rec.round_list as any[])
    .filter((r) => r.round === 2)
    .flatMap((r) => r.skill_action_list as any[])
    .flatMap((a) => a.skill_play_list as any[])
    .filter((p) => p.self_group === 2 && p.self_id === foeId)
    .flatMap((p) => p.self_change_effs as any[])
    .filter((e) => e.key === 12 || ([4, 9].includes(e.key) && e.val < 0));
  const laterUlt = unitActions(rec, 2, foeId).some(a => a.round > 2 && a.skillId === Number(foeBase.anger_skill));
  check('沉默生效回合不扣怒气，结束后可正常释放', foeDecDuringSilence.length === 0 && laterUlt,
        `round2_dec=${foeDecDuringSilence.length} laterUlt=${laterUlt}`);
}

console.log('[4] 吸血：夏侯惇治疗自己 / 少女甄姬治疗己方生命最少其他武将');
{
  // 夏侯惇 lev60（能扛能打）vs 2 个 lev60 敌人
  const xhd = createHero(105060, 1, 60, 5);
  const { ctx, player } = makeCtx([xhd]);
  const rec: any = makeBattleRecord(ctx, player, {
    type: 1, stageId: 0, sceneId: 0, forceWin: false,
    foes: [{ base_id: 403010, lev: 60, star: 5, pos: 2 },
           { base_id: 403020, lev: 60, star: 5, pos: 5 }],
  });
  const stat = (rec.hero_stat as any[]).find((s) => s.group === 1 && s.id === 1);
  check('夏侯惇 total_heal > 0（吸血生效）', stat.total_heal > 0, `heal=${stat.total_heal}`);
  const healToSelf = buffPlays(rec); // 吸血走的是技能帧，不在 buff 帧里
  void healToSelf;
  const hpFrames: any[] = [];
  for (const r of rec.round_list as any[])
    for (const a of r.skill_action_list as any[])
      for (const p of a.skill_play_list as any[])
        for (const e of p.target_change_effs as any[])
          if (e.key === 5) hpFrames.push({ p, e });
  check('吸血帧 target=自己/友方 (target_group=1)',
        hpFrames.length > 0 && hpFrames.every((f) => f.p.target_group === 1));
}
{
  // 少女甄姬 + 低等级队友：队友血少被打，甄姬吸血应奶队友而不是自己
  const zj = createHero(104040, 1, 60, 5);
  const mate = createHero(101010, 2, 1, 1); // lev 1 血少，是敌方集火目标
  const { ctx, player } = makeCtx([zj, mate]);
  const rec: any = makeBattleRecord(ctx, player, {
    type: 1, stageId: 0, sceneId: 0, forceWin: false,
    foes: [{ base_id: 403010, lev: 60, star: 5, pos: 2 }],
  });
  const hpFrames: any[] = [];
  for (const r of rec.round_list as any[])
    for (const a of r.skill_action_list as any[])
      for (const p of a.skill_play_list as any[])
        for (const e of p.target_change_effs as any[])
          if (e.key === 5 && p.self_id === 1) hpFrames.push(p);
  check('甄姬吸血帧存在', hpFrames.length > 0);
  check('吸血治疗目标是队友(id=2)而非自己',
        hpFrames.length > 0 && hpFrames.every((p) => p.target_id === 2),
        hpFrames.map((p) => p.target_id).join(','));
}

console.log('[5] 自我增伤（赵云 2050102：伤害提升10%，7回合，可叠加）');
{
  const zy = createHero(205010, 1, 60, 5);
  const { ctx, player } = makeCtx([zy]);
  const rec: any = makeBattleRecord(ctx, player, {
    type: 1, stageId: 0, sceneId: 0, forceWin: false,
    foes: [{ base_id: 403010, lev: 100, star: 5, pos: 2 },
           { base_id: 403020, lev: 100, star: 5, pos: 5 }],
  });
  const ups = buffPlays(rec).filter((p) => p.action_type === 1 && effTypeOf(p.buff_id) === 16);
  check('增伤 buff (eff_type=16) 挂在自己身上',
        ups.length > 0 && ups.every((p) => p.target_group === 1 && p.target_id === 1),
        `帧数=${ups.length}`);
  // 赵云必杀：round 2 第一次（无增伤），round 4 第二次（+10%）——同一目标、同 order、
  // 暴击掷点相同（暴击与 order/pos/id 有关，两次一致），伤害应严格变高
  const angerSkill = Number(heroBase(205010).anger_skill);
  const dmgByCast: number[] = [];
  for (const r of rec.round_list as any[])
    for (const a of r.skill_action_list as any[]) {
      const p = a.skill_play_list[0];
      if (p.self_group === 1 && p.self_id === 1 && p.skill_id === angerSkill) {
        const total = a.skill_play_list
          .flatMap((x: any) => x.target_change_effs)
          .filter((e: any) => e.key === 2 || e.key === 3)
          .reduce((s: number, e: any) => s - e.val, 0);
        dmgByCast.push(total);
      }
    }
  check('必杀至少放了 2 次', dmgByCast.length >= 2, `casts=${dmgByCast.length}`);
  if (dmgByCast.length >= 2) {
    check('第二次必杀伤害 > 第一次（增伤生效）', dmgByCast[1] > dmgByCast[0],
          `${dmgByCast[0]} -> ${dmgByCast[1]}`);
  }
}

console.log('[6] 确定性：同一输入重放两次战报逐字节一致');
{
  const zgl = createHero(205020, 1, 100, 5);
  const run = () => {
    const { ctx, player } = makeCtx([zgl]);
    return JSON.stringify(makeBattleRecord(ctx, player, {
      type: 1, stageId: 0, sceneId: 0, forceWin: false,
      foes: [{ base_id: 403010, lev: 100, star: 5, pos: 4 }],
    }));
  };
  // start_time is wall-clock metadata; equal-input replay must also use an equal clock.
  const originalNow = Date.now;
  try {
    Date.now = () => 1793110000000;
    check('两次战报一致', run() === run());
  } finally { Date.now = originalNow; }
}

console.log('[7] 持续伤害和到期清除必须能从战报播放');
{
  const { ctx, player } = makeCtx([createHero(305020, 1, 80, 5)]);
  ctx.world.deps.config.newbieProtection = { enabled: false };
  const rec: any = makeBattleRecord(ctx, player, {
    type: 1, stageId: 0, sceneId: 0, ourBuff: { hpPct: 1000 },
    foes: [1, 2, 3, 4, 5, 6].map(pos => ({ base_id: 403010, lev: 200, star: 5, pos })),
  });
  const buffs = rec.round_list.flatMap((r: any) => r.buff_action_list.flatMap((a: any) => a.buff_play_list));
  const ticks = buffs.filter((p: any) => p.action_type === 2);
  const clears = buffs.filter((p: any) => p.action_type === 0);
  check('燃烧产生持续扣血帧', ticks.length > 0 && ticks.every((p: any) => p.target_change_effs.some((e: any) => e.key === 27 && e.val < 0)));
  check('增益到期产生清除帧', clears.length > 0);
  check('持续帧和清除帧引用已添加的实例', [...ticks, ...clears].every((p: any) => buffs.some((a: any) => a.action_type === 1 && a.auto_id === p.auto_id && a.target_id === p.target_id)));
  check('技能和增益共用连续且不重复的动作序号', rec.round_list.every((r: any) => {
    const orders = [...r.skill_action_list, ...r.buff_action_list].map((a: any) => a.order).sort((a: number, b: number) => a - b);
    return orders.every((n: number, i: number) => n === i + 1);
  }));
}

console.log('[8] 免伤护盾按技能说明施加到友方');
for (const [baseId, expected] of [[205040, [1, 2, 3]], [405040, [1]]] as const) {
  const heroes = [baseId, 101010, 201010, 301010, 401010, 103010].map((id, i) => createHero(id, i + 1, 100, 5));
  heroes[0].stage = 5;
  const { ctx, player } = makeCtx(heroes);
  const rec: any = makeBattleRecord(ctx, player, {
    type: 1, stageId: 0, sceneId: 0,
    foes: [1, 2, 3, 4, 5, 6].map(pos => ({ base_id: 403010, lev: 150, star: 5, pos })),
  });
  const added = buffPlays(rec).filter(p => p.round === 1 && p.action_type === 1 && p.caster_id === 1 && p.caster_group === 1 && effTypeOf(p.buff_id) === 3);
  check(`${baseId}首回合护盾目标正确`, JSON.stringify(added.map(p => p.target_id).sort()) === JSON.stringify(expected), JSON.stringify(added.map(p => p.target_id)));
  check(`${baseId}免伤护盾没有施加给敌人`, added.every(p => p.target_group === 1));
  // 同一场景移除护盾技能的附加描述，仅比较第一轮敌人实际打到的伤害。
  const baseline = makeCtx(heroes);
  baseline.ctx.world.deps.data = {
    record(table: string, sheet: string, key: any) {
      const row: any = data.record(table, sheet, key);
      if (table === 'skill_data' && Number(key) === Number(heroBase(baseId).anger_skill)) {
        return { ...row, desc: String(row.desc).replace(/并使.*$/, '') };
      }
      return row;
    },
    sheet: data.sheet.bind(data), records: data.records.bind(data),
  };
  const without: any = makeBattleRecord(baseline.ctx, baseline.player, {
    type: 1, stageId: 0, sceneId: 0,
    foes: [1, 2, 3, 4, 5, 6].map(pos => ({ base_id: 403010, lev: 150, star: 5, pos })),
  });
  const incoming = (r: any) => r.round_list[0].skill_action_list.flatMap((a: any) => a.skill_play_list)
    .filter((p: any) => p.self_group === 2 && p.target_group === 1 && (expected as readonly number[]).includes(p.target_id))
    .flatMap((p: any) => p.target_change_effs).filter((e: any) => e.key === 2 || e.key === 3)
    .reduce((sum: number, e: any) => sum - e.val, 0);
  check(`${baseId}护盾实际降低第一轮受伤`, incoming(rec) < incoming(without), `${incoming(rec)} < ${incoming(without)}`);
}

console.log('');
if (failures) {
  console.error(`FAILED: ${failures} 项未通过`);
  process.exit(1);
}
console.log('全部通过: 概率挂载 / 眩晕跳过 / 沉默禁必杀 / 吸血 / 自我增伤 / 确定性重放');
