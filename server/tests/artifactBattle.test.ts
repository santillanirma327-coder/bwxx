import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GameData } from '../src/data/configLoader.ts';
import { createHero } from '../src/game/modules/hero.ts';
import { equippedArtifactsOf, artifactStatsOf, getArtifactSave } from '../src/game/modules/artifact.ts';
import { makeBattleRecord, ourUnits, enemyUnitsFromBriefs } from '../src/game/services/battle.ts';
import { battleTalentsOf } from '../src/game/services/battleTalents.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';

const data = new GameData('data/config');
const buffAdds = (rec: any, bid: number) => rec.round_list.flatMap((r: any) => r.buff_action_list.flatMap((a: any) => a.buff_play_list))
  .filter((p: any) => p.buff_id === bid && p.action_type === 1);
function fight(ids: number[], options: { star?: number; transformed?: boolean; hp?: number; backOnly?: boolean; immuneAnger?: boolean; level?: number; foeArtifacts?: number[]; prepare?: (ours: any[], foes: any[]) => void } = {}) {
  const heroes = Array.from({ length: 6 }, (_, i) => createHero(403010, i + 1, 100, 5));
  const modules: any = { hero: { heroes, next_id: 10, max_num: 100, buy_count: 0 },
    formation: { pos: Object.fromEntries(heroes.map(h => [h.id, h.id])) },
    artifact: { owned: Object.fromEntries(ids.map(id => [id, 1])),
      equips: Object.fromEntries(ids.map((id, i) => [i + 1, { id, help_id: 0, lev: 1, star: options.star ?? 0, change_lev: options.transformed ? 1 : 0 }])) } };
  const player: any = { rid: 1, name: 'Artifacts', row: { rid: 1, lev: options.level ?? 160 },
    get(key: string, init: () => any) { return modules[key] ??= init(); }, readValidated(key: string, validate: (value: unknown) => void) { validate(modules[key]); return modules[key]; }, markDirty() {} };
  const deps: any = WORLD_DEPS(data); deps.config.newbieProtection = { enabled: false };
  deps.config.battle = { damageScale: 1, critRateBase: 0 };
  const world: any = { deps }; const ctx: any = { world, session: { world, player, send() {} } };
  const ours = ourUnits(ctx, player);
  const foes = enemyUnitsFromBriefs(ctx, heroes.map(h => ({ base_id: h.base_id, lev: 100, star: 5, pos: h.id, anger: 4 })), 6, 600000000, 1000);
  for (const u of [...ours, ...foes]) {
    u.hp = u.hp_max = 100000000; u.atk = 1; u.def = u.spellDef = 0; u.anger = 4;
    u.critRateBonus = -10000; u.antiCritBonus = 0; u.combatAttrs = new Map();
    u.talents = battleTalentsOf(data, { base_id: 0 });
    for (const info of [u.normal_info, u.anger_info]) { info.rate = 1; info.buffId = 0; }
  }
  if (options.immuneAnger) foes[0].talents!.angerImmune = true;
  if (options.hp !== undefined) ours[0].hp = options.hp;
  if (options.backOnly) ours.splice(0, 3);
  options.prepare?.(ours, foes);
  const foeModules: any = { artifact: { owned: Object.fromEntries((options.foeArtifacts ?? []).map(id => [id, 1])),
    equips: Object.fromEntries((options.foeArtifacts ?? []).map((id, i) => [i + 1, { id, help_id: 0, lev: 1, star: options.star ?? 0, change_lev: options.transformed ? 1 : 0 }])) } };
  const foePlayer: any = { rid: 2, name: 'Defender', row: { rid: 2, lev: 160 },
    get(key: string, init: () => any) { return foeModules[key] ??= init(); }, readValidated(key: string, validate: (value: unknown) => void) { validate(foeModules[key]); return foeModules[key]; }, markDirty() {} };
  const rec: any = makeBattleRecord(ctx, player, { type: 7, stageId: 0, sceneId: 101, ourUnits: ours, foeUnits: foes,
    ...(options.foeArtifacts ? { foePlayer } : {}) });
  const plays = (round: number, id?: number) => rec.round_list[round - 1].skill_action_list.flatMap((a: any) => a.skill_play_list)
    .filter((p: any) => p.self_type === 2 && (id === undefined || p.self_id === id));
  return { rec, plays, player };
}

test('artifact immunity tactic blocks hostile damage marks debuffs anger and execution while preserving friendly artifact effects', () => {
  const hostile = [13020010,13040040,13040020,13040070,13040010];
  const protectedIds = new Set([1, 2, 3, 4, 5, 6]);
  const f = fight([13040030], { star: 7, transformed: true, foeArtifacts: hostile, prepare(ours) {
    for (const unit of ours) { unit.talents!.tacticsArtifactImmune = true; unit.hp = 10000000; }
  } });
  const hostilePlays = f.rec.round_list.flatMap((r: any) => r.skill_action_list.flatMap((a: any) => a.skill_play_list))
    .filter((p: any) => p.self_type === 2 && p.self_group === 2 && p.target_group === 1 && protectedIds.has(p.target_id));
  assert.ok(hostilePlays.every((p: any) => p.target_change_effs.length === 0), 'hostile artifacts must not change immune actors');
  for (const id of [2105, 10701]) assert.equal(buffAdds(f.rec, id).filter((p: any) => p.target_group === 1).length, 0);
  assert.ok(f.plays(1).some((p: any) => p.self_group === 1 && p.target_change_effs.some((e: any) => e.key === 4 && e.val > 0)));
  assert.ok(f.rec.ga_stat.filter((s: any) => s.group === 2).every((s: any) => s.total_dmg === 0 && s.dec_anger === 0));
});

test('artifact immunity tactic resists exile once only then restores immunity after the next real exile', () => {
  let target: any;
  const f = fight([], { star: 5, foeArtifacts: [13040010], prepare(ours) {
    target = ours[0]; target.atk = 2; target.talents!.tacticsArtifactImmune = true;
  } });
  const rounds = f.rec.round_list.filter((r: any) => r.buff_action_list.some((a: any) => a.buff_play_list.some((p: any) =>
    p.buff_id === 1331 && p.action_type === 1 && p.target_id === 1 && p.target_group === 1))).map((r: any) => r.round);
  assert.ok(target.tacticsExileImmuneUsed); assert.deepEqual(rounds, [2]);
  assert.equal(target.talents.tacticsArtifactImmune, true);
});

test('artifact anger losses do not activate the non-artifact enemy-loss tactic', () => {
  const f = fight([13040040], { star: 5, prepare(ours, foes) {
    ours[0].talents!.tacticsEnemyAngerLoss = { amount: 1, cap: 2 };
    for (const foe of foes) { foe.anger = 0; foe.normal_info.targetAngerDown = 0; foe.anger_info.targetAngerDown = 0; }
  } });
  const gains = f.rec.round_list[0].skill_action_list.flatMap((a: any) => a.skill_play_list).filter((p: any) =>
    p.self_type === 1 && p.self_id === 1 && p.self_group === 1 && p.skill_id === 0).flatMap((p: any) => p.target_change_effs);
  assert.equal(gains.filter((e: any) => e.key === 4 && e.val === 1).length, 0);
});

test('unsupported legacy transformations cannot request missing models or grant transformed stats', () => {
  const invalid = fight([13020020], { transformed: true, star: 7 });
  const ordinary = fight([13020020], { star: 5 });
  assert.equal(invalid.rec.role_list[0].ga_list[0].change_lev, 0);
  assert.equal(equippedArtifactsOf(data, invalid.player)[0].star, 5);
  assert.deepEqual(artifactStatsOf(data, getArtifactSave(invalid.player), 13020020),
    artifactStatsOf(data, getArtifactSave(ordinary.player), 13020020));
});

test('PvP artifacts use independent side and position namespaces when both equip the same artifact', () => {
  const f = fight([13020010, 13040030, 13020020, 13040060], { star: 4,
    foeArtifacts: [13020010, 13040030, 13020020, 13040060], prepare(ours, foes) {
      ours[0].hp = foes[0].hp = 10000000;
    } });
  assert.deepEqual(f.rec.role_list.map((r: any) => r.ga_list.map((a: any) => a.base_id)),
    [[13020010, 13040030, 13020020, 13040060], [13020010, 13040030, 13020020, 13040060]]);
  for (const group of [1, 2]) {
    const stats = f.rec.ga_stat.filter((s: any) => s.group === group); assert.equal(stats.length, 4);
    assert.ok(stats.find((s: any) => s.base_id === 13020010).total_dmg > 0);
    assert.ok(stats.find((s: any) => s.base_id === 13020020).total_heal > 0);
    assert.ok(stats.find((s: any) => s.base_id === 13040030).add_anger > 0);
    const plays = f.rec.round_list.flatMap((r: any) => r.skill_action_list.flatMap((a: any) => a.skill_play_list))
      .filter((p: any) => p.self_type === 2 && p.self_group === group);
    assert.ok(plays.some((p: any) => p.target_group === 3 - group && p.target_change_effs.some((e: any) => e.val < 0)));
    assert.ok(plays.some((p: any) => p.target_group === group && p.target_change_effs.some((e: any) => e.key === 4 && e.val > 0)));
    for (const id of [1303, 1314]) assert.ok(buffAdds(f.rec, id).some((p: any) => p.target_group === group));
  }
});

test('artifact buff expiry preserves the source side and never attributes attacker artifacts to defenders', () => {
  const f = fight([13040060], { star: 7, transformed: true, foeArtifacts: [13040060] });
  const clears = f.rec.round_list.flatMap((r: any) => r.buff_action_list.flatMap((a: any) => a.buff_play_list))
    .filter((p: any) => p.action_type === 0 && p.caster_id < 0);
  assert.ok(clears.some((p: any) => p.caster_group === 1));
  assert.ok(clears.some((p: any) => p.caster_group === 2));
  for (const p of clears) assert.equal(p.caster_group, p.target_group);
});

test('defender Fuxi opening anger loss, marks and action-triggered losses target the attacking side', () => {
  const f = fight([], { star: 7, transformed: true, foeArtifacts: [13040040] });
  assert.ok(buffAdds(f.rec, 2105).every((p: any) => p.target_group === 1));
  assert.equal(buffAdds(f.rec, 2105).length, 4);
  const plays = f.rec.round_list[0].skill_action_list.flatMap((a: any) => a.skill_play_list).filter((p: any) => p.self_type === 2);
  assert.ok(plays.length > 0); assert.ok(plays.every((p: any) => p.self_group === 2 && p.target_group === 1));
  assert.ok(plays.flatMap((p: any) => p.target_change_effs).some((e: any) => e.key === 4 && e.val === -1));
  assert.ok(f.rec.ga_stat[0].dec_anger > 12);
});

test('defender exile suspends attackers while defender transformed barriers protect defenders', () => {
  let attackers: any[] = [], defenders: any[] = [];
  const f = fight([], { star: 7, transformed: true, foeArtifacts: [13040010, 13040060],
    prepare(ours, foes) { attackers = ours; defenders = foes; } });
  assert.ok(attackers.every(u => !u.artifactPursuitCutPct)); assert.ok(defenders.every(u => u.artifactPursuitCutPct === 24));
  const exiles = buffAdds(f.rec, 1331); assert.ok(exiles.length); assert.ok(exiles.every((p: any) => p.target_group === 1));
  const barriers = buffAdds(f.rec, 1506); assert.ok(barriers.length); assert.ok(barriers.every((p: any) => p.target_group === 2));
  const orders = f.rec.round_list[0].skill_action_list.filter((a: any) => a.skill_play_list.some((p: any) => p.self_type === 1));
  assert.ok(!orders.some((a: any) => a.skill_play_list.some((p: any) => p.self_group === 1 && p.self_id === exiles[0].target_id && p.skill_id)));
});

test('defender mirror triggers after its own real burning skill and never after an attacker skill', () => {
  const f = fight([], { star: 3, foeArtifacts: [13040050], prepare(_ours, foes) {
    for (const unit of foes) { unit.realm = 3; unit.anger_info.buffId = 801; unit.anger_info.buffChance = 100; unit.anger_info.buffScope = 'all'; unit.anger_info.buffDuration = 2; }
  } });
  assert.ok(f.rec.ga_stat[0].total_dmg > 0);
  const plays = f.rec.round_list[0].skill_action_list.flatMap((a: any) => a.skill_play_list).filter((p: any) => p.self_type === 2);
  assert.ok(plays.length > 0); assert.ok(plays.every((p: any) => p.self_group === 2 && p.target_group === 1));
  assert.ok(buffAdds(f.rec, 931).length > 0); assert.ok(buffAdds(f.rec, 931).every((p: any) => p.target_group === 2));
});

for (const deathSkill of [true, false]) test(`lethal Xuanyuan mark carries native ${deathSkill ? 'death skill' : 'revival'} protection on its fatal frame`, () => {
  const f = fight([13040020], { star: 5, prepare(_ours, foes) {
    for (const u of foes) {
      u.hp = 10000; u.talents!.deathSkill = deathSkill;
      if (!deathSkill) u.talents!.revivePct = 20;
    }
  } });
  const lethal = f.rec.round_list.flatMap((r: any) => r.skill_action_list.flatMap((a: any) => a.skill_play_list))
    .find((p: any) => p.self_type === 2 && p.target_change_effs.some((e: any) => e.key === 26 && e.val < 0));
  assert.ok(lethal); assert.ok(lethal.target_change_effs.some((e: any) => e.key === (deathSkill ? 14 : 40) && e.val === 1));
});

test('a lethal artifact death skill cannot revive its caster through ordinary drain', () => {
  const f = fight([13040020], { star: 5, prepare(ours, foes) {
    for (const u of [...ours, ...foes]) {
      u.atk = 1; u.def = u.spellDef = 0; u.hp = u.hp_max = 100000000;
      u.talents = battleTalentsOf(data, { base_id: 0 });
      for (const info of [u.normal_info, u.anger_info]) { info.rate = 1; info.buffId = 0; }
    }
    for (const u of foes) {
      u.hp = 10000; u.talents!.deathSkill = true; u.anger_info.drainRate = 10000;
      u.anger_info.drainTarget = 'self';
    }
  } });
  const corpses = new Set<number>();
  for (const round of f.rec.round_list) for (const action of round.skill_action_list) for (const p of action.skill_play_list) {
    if (p.target_group !== 2) continue;
    if (corpses.has(p.target_id)) assert.ok(!p.target_change_effs.some((e: any) => e.key === 5 && e.val > 0), 'ordinary recovery revived a dead caster');
    if (p.target_change_effs.some((e: any) => e.key === 14)) corpses.add(p.target_id);
  }
  assert.equal(corpses.size, 6);
  for (const id of corpses) assert.equal(f.rec.foe_hp_left[id], 0);
});

test('transformed Nuwa grants lowest-anger marks with actual before-turn gains and no duplicate base damage buff', () => {
  const f = fight([13040030], { star: 7, transformed: true });
  assert.equal(f.rec.role_list[0].ga_list[0].change_lev, 1);
  assert.equal(buffAdds(f.rec, 2003).filter((p: any) => p.duration === 2).length, 30);
  assert.equal(buffAdds(f.rec, 1309).length, 60); assert.equal(buffAdds(f.rec, 1304).length, 0);
  const round2 = f.plays(2).filter((p: any) => p.skill_id === 0 && p.target_change_effs.some((e: any) => e.key === 4 && e.val === 2));
  assert.equal(round2.length, 3);
  const heroTurn = f.rec.round_list[1].skill_action_list.flatMap((a: any) => a.skill_play_list).find((p: any) => p.self_type === 1 && p.self_id === round2[0].target_id && p.skill_id > 0);
  assert.ok(heroTurn); assert.ok(f.rec.ga_stat[0].add_anger >= 6 * 10 + 3 * 2);
});

test('transformed Fuxi seventh-star marks reduce anger after actual actions for five rounds', () => {
  const f = fight([13040040], { star: 7, transformed: true, immuneAnger: true });
  const marks = buffAdds(f.rec, 2105); assert.equal(marks.length, 4); assert.ok(marks.every((p: any) => p.duration === 5));
  const marked = new Set(marks.map((p: any) => p.target_id));
  const deltas = (round: number) => f.plays(round).filter((p: any) => p.skill_id === 0 && marked.has(p.target_id)).flatMap((p: any) => p.target_change_effs);
  assert.ok(deltas(2).some((e: any) => e.key === 4 && e.val < 0));
  assert.equal(deltas(6).length, 0);
});

test('boss percentage-artifact immunity blocks life hits while preserving normal artifact attacks', () => {
  const plain = fight([13040020, 13020010]);
  const immune = fight([13040020, 13020010], { prepare(_ours, foes) {
    for (const unit of foes) unit.talents!.artifactLifeImmune = true;
  } });
  const damage = (f: any, id: number) => f.rec.ga_stat.find((a: any) => a.base_id === id).total_dmg;
  assert.ok(damage(plain, 13040020) > 0); assert.equal(damage(immune, 13040020), 0);
  assert.ok(damage(immune, 13020010) > 0);
});

test('transformed Haotian protects follow-up hits and supplies three real eighteen-percent barriers', () => {
  let units: any[] = [];
  const f = fight([13040060], { star: 7, transformed: true, prepare(ours) { units = ours; } });
  assert.ok(units.every(u => u.artifactPursuitCutPct === 24));
  const barriers = buffAdds(f.rec, 1506); assert.equal(barriers.length, 30);
  assert.ok(barriers.some((p: any) => p.target_change_effs.some((e: any) => e.key === 44 && e.val === 18000000)));
  assert.equal(fight([13040060], { star: 5 }).rec.role_list[0].ga_list[0].change_lev, 0);
});

test('transformed Haotian cuts followup damage by exactly twenty-four percent without changing the natural hit', () => {
  const build = (transformed: boolean) => fight([13040060], { star: 7, transformed, prepare(_ours, foes) {
    foes[0].speed = 100000; foes[0].atk = 1000;
    foes[0].anger_info.rate = 10000; foes[0].normal_info.rate = 10000;
    foes[0].anger_info.extraNormal = true;
  } });
  const hits = (f: any) => f.rec.round_list[0].skill_action_list.flatMap((a: any) => a.skill_play_list)
    .filter((p: any) => p.self_type === 1 && p.self_group === 2 && p.self_id === 90000 && p.target_id === 1)
    .flatMap((p: any) => p.target_change_effs).filter((e: any) => e.key === 2).map((e: any) => e.val);
  const normal = hits(build(false)); const guarded = hits(build(true));
  // Existing hero base damage reduction is ten percent in this fixture.
  assert.deepEqual(normal.slice(0, 2), [-900, -900]);
  assert.deepEqual(guarded.slice(0, 2), [-900, -684]);
});

test('transformed Xuanyuan mark splash has exact adjacent targets and percentage life damage', () => {
  const f = fight([13040020], { star: 7, transformed: true });
  const splash = f.rec.round_list.flatMap((r: any) => r.skill_action_list.flatMap((a: any) => a.skill_play_list))
    .filter((p: any) => p.self_type === 2 && p.skill_id === 0 && p.target_change_effs.some((e: any) => e.key === 5 && e.val === -18000000));
  assert.ok(splash.length > 0); assert.ok(f.rec.ga_stat[0].total_dmg > 0);
});

test('transformed Pangu threshold rises by local round and seventh-star barrier splash cannot kill or lower neighbors past thirty percent', () => {
  const f = fight([13040070], { star: 7, transformed: true, prepare(_ours, foes) {
    for (const u of foes) u.hp = 80000000;
    foes[0].hp = 75000000;
    foes[0].shield = 60000000;
    foes[0].buffs.set(1506, { src: foes[0], left: 20, duration: 20, roundEnd: 20, shieldLeft: 60000000 });
  } });
  const hits = f.rec.round_list.map((_: any, i: number) => f.plays(i + 1));
  assert.ok(hits.slice(0, 3).every((p: any[]) => p.length === 0));
  assert.ok(hits.slice(3).some((p: any[]) => p.length > 0));
  assert.ok(f.rec.ga_stat[0].kill_count <= 2);
  const splash = hits.flat().flatMap((p: any) => p.target_change_effs).filter((e: any) => e.key === 2 && e.val < 0 && e.val > -70000000);
  assert.ok(splash.length > 0);
  const current = new Map<number, number>(f.rec.role_list[1].hero_list.map((h: any) => [h.id, h.hp]));
  const splashRound = f.rec.round_list.find((r: any) => r.skill_action_list.some((a: any) =>
    a.skill_play_list.some((p: any) => p.self_type === 2)))!.round;
  let exactFloorHits = 0;
  for (const r of f.rec.round_list) for (const a of [...r.skill_action_list, ...r.buff_action_list].sort((a: any, b: any) => a.order - b.order)) {
    for (const p of a.skill_play_list ?? []) {
      if (p.target_group !== 2) continue;
      for (const e of p.target_change_effs) if ([2,3,5,26,27,31].includes(e.key)) {
        const after = Math.max(0, current.get(p.target_id)! + e.val);
        if (r.round === splashRound && p.self_type === 2 && p.target_id !== 90000 && e.val < 0 && e.val > -70000000) {
          assert.ok([90001,90003].includes(p.target_id));
          assert.equal(after, 30000000); exactFloorHits++;
        }
        current.set(p.target_id, after);
      }
    }
  }
  assert.equal(exactFloorHits, 2);
});

test('transformed alchemy restores exiled units with restraint and never reapplies its non-exile extra to the same unit', () => {
  const f = fight([13040010], { star: 7, transformed: true });
  const adds = buffAdds(f.rec, 10701); assert.ok(adds.length >= 6);
  const rounds = f.rec.round_list.map((r: any) => r.buff_action_list.flatMap((a: any) => a.buff_play_list));
  assert.ok(rounds[0].some((p: any) => p.buff_id === 1331 && p.action_type === 0));
  assert.ok(rounds[0].some((p: any) => p.buff_id === 10701 && p.action_type === 1));
  assert.ok(rounds[1].some((p: any) => p.buff_id === 10701 && p.action_type === 0));
});

test('transformed Kunlun reacts to a burning-type ally death independently of its once-per-round skill trigger', () => {
  const f = fight([13040050], { star: 4, transformed: true, prepare(ours, foes) {
    ours[0].hp = 1; ours[0].speed = -100; ours[0].anger_info.buffId = 801;
    foes[0].speed = 100000; foes[0].atk = 1000;
    for (const u of foes) u.buffs.set(801, { src: ours[0], left: 20, duration: 20, value: 0 });
  } });
  const strikes = f.plays(1).flatMap((p: any) => p.target_change_effs).filter((e: any) => e.key === 2 && e.val === -20000000);
  assert.equal(strikes.length, 6); assert.ok(f.rec.ga_stat[0].total_dmg >= 120000000);
});

test('restraint blocks post-attack indirect damage, leaves direct damage, and clears only after its natural action', () => {
  const build = (restrained: boolean) => fight([], { prepare(ours, foes) {
    ours[0].speed = 100000; ours[0].atk = 1000; ours[0].anger_info.rate = 100;
    ours[0].anger_info.shieldExtraRate = 10000;
    for (const u of foes) { u.shield = 100; u.buffs.set(1506, { src: u, left: 20, duration: 20, shieldLeft: 100, roundEnd: 20 }); }
    if (restrained) ours[0].buffs.set(10701, { src: foes[0], left: 1, duration: 1 });
  } });
  const normal = build(false); const held = build(true);
  const indirect = (f: any) => f.rec.round_list[0].skill_action_list.flatMap((a: any) => a.skill_play_list)
    .filter((p: any) => p.self_group === 1 && p.self_id === 1 && p.skill_id === 0).flatMap((p: any) => p.target_change_effs).filter((e: any) => e.key === 5 && e.val < 0);
  assert.ok(indirect(normal).length > 0); assert.equal(indirect(held).length, 0);
  assert.ok(held.rec.round_list[0].skill_action_list.flatMap((a: any) => a.skill_play_list)
    .some((p: any) => p.self_group === 1 && p.self_id === 1 && p.skill_id > 0 && p.target_change_effs.some((e: any) => e.key === 2 && e.val < 0)));
});

test('restraint suppresses kill-triggered indirect splash while retaining the direct kill', () => {
  const build = (restrained: boolean) => fight([], { prepare(ours, foes) {
    ours[0].speed = 100000; ours[0].atk = 1000; ours[0].anger_info.rate = 10000;
    ours[0].talents!.killSplashPct = 100; foes[0].hp = 1;
    if (restrained) ours[0].buffs.set(10701, { src: foes[0], left: 1, duration: 1 });
  } });
  const splashes = (f: any) => f.rec.round_list[0].skill_action_list.flatMap((a: any) => a.skill_play_list)
    .filter((p: any) => p.self_id === 1 && p.self_group === 1 && p.skill_id === 0 &&
      p.target_change_effs.some((e: any) => e.key === 5 && e.val < 0));
  const normal = build(false); const held = build(true);
  assert.ok(splashes(normal).length > 0); assert.equal(splashes(held).length, 0);
  assert.equal(held.rec.foe_hp_left['90000'], 0);
});

test('restraint blocks the sleeping-state owner extra damage when subsequent allied hits break sleep', () => {
  const build = (restrained: boolean) => fight([], { prepare(ours, foes) {
    const source = ours[5]; source.speed = -100000; source.talents!.sleepBreakHpPct = 15;
    for (const u of ours.slice(0, 3)) u.anger_info.scope = 6;
    if (restrained) source.buffs.set(10701, { src: foes[0], left: 1, duration: 1 });
    foes[0].speed = -50000;
    foes[0].buffs.set(10901, { src: source, left: 2, duration: 2 });
  } });
  const hits = (f: any) => f.rec.round_list[0].skill_action_list.flatMap((a: any) => a.skill_play_list)
    .filter((p: any) => p.self_id === 6 && p.self_group === 1 && p.skill_id === 0 && p.target_id === 90000)
    .flatMap((p: any) => p.target_change_effs).filter((e: any) => e.key === 5 && e.val < 0).map((e: any) => e.val);
  assert.deepEqual(hits(build(false)), [-15000000]); assert.deepEqual(hits(build(true)), []);
});

test('restraint persists through normal attacks and clears after the natural anger skill', () => {
  const f = fight([], { prepare(ours, foes) {
    ours[0].anger = 0; ours[0].speed = 100000;
    ours[0].buffs.set(10701, { src: foes[0], left: 1, duration: 1 });
  } });
  const clears = f.rec.round_list.flatMap((r: any) => r.buff_action_list.flatMap((a: any) => a.buff_play_list
    .filter((p: any) => p.buff_id === 10701 && p.action_type === 0).map((p: any) => ({ round: r.round, order: a.order, p }))));
  assert.equal(clears.length, 1); assert.equal(clears[0].round, 3);
  const cast = f.rec.round_list[2].skill_action_list.find((a: any) => a.skill_play_list.some((p: any) =>
    p.self_id === 1 && p.self_group === 1 && p.skill_id === 4030102));
  assert.ok(cast); assert.ok(clears[0].order > cast.order);
});

test('restraint does not cancel existing burn or sleep-skip status damage', () => {
  const build = (restrained: boolean) => fight([], { prepare(ours, foes) {
    const source = ours[0]; source.atk = 1000; source.talents!.sleepSkipAttackPct = 160;
    if (restrained) source.buffs.set(10701, { src: foes[0], left: 1, duration: 1 });
    foes[0].speed = 100000;
    foes[0].buffs.set(10901, { src: source, left: 2, duration: 2 });
    foes[0].buffs.set(801, { src: source, left: 2, duration: 2, value: 100 });
  } });
  const ticks = (f: any) => f.rec.round_list[0].buff_action_list.flatMap((a: any) => a.buff_play_list)
    .filter((p: any) => [801,10901].includes(p.buff_id) && p.action_type === 2 && p.target_id === 90000)
    .flatMap((p: any) => p.target_change_effs).filter((e: any) => e.key === 27 && e.val < 0).map((e: any) => e.val);
  assert.deepEqual(ticks(build(true)), ticks(build(false)));
  assert.deepEqual(ticks(build(true)), [-1000, -1600]);
});

test('artifact attacks use independent actors, odd/even rounds and actual row/lowest-HP targets', () => {
  const f = fight([13020010, 13030010, 13030020], { prepare(_ours, foes) { foes[4].hp = 50000000; } });
  assert.deepEqual(f.rec.role_list[0].ga_list.map((a: any) => a.id), [1, 2, 3]);
  const hits = (round: number, id?: number) => f.plays(round, id).filter((p: any) => p.target_group === 2);
  assert.deepEqual([...new Set(hits(1).map((p: any) => p.self_id))], [1]);
  assert.equal(hits(1)[0].target_id, 90004);
  assert.equal(hits(1)[0].target_change_effs.find((e: any) => e.key === 2).val, -8400);
  assert.deepEqual(hits(2, 2).map((p: any) => p.target_id), [90003, 90004, 90005]);
  assert.deepEqual(hits(2, 3).map((p: any) => p.target_id), [90000, 90001, 90002]);
  assert.equal(f.rec.ga_stat[0].total_dmg, 84000);
  assert.ok(f.rec.ga_stat.every((s: any) => s.total_dmg > 0));
});

test('artifact umbrella uses its own attack and respects threshold, battle limit and one use per round', () => {
  const zero = fight([13020020], { hp: 61000000 }); assert.equal(zero.plays(1).length, 0);
  const f = fight([13020020], { hp: 50000000, star: 2 });
  const casts = f.rec.round_list.map((_: any, i: number) => f.plays(i + 1));
  assert.deepEqual(casts.slice(0, 4).map((p: any[]) => p.length), [1, 1, 1, 0]);
  assert.equal(casts[0][0].target_change_effs[0].val, 21600);
  assert.equal(f.rec.ga_stat[0].total_heal, 64800);
  assert.equal(f.rec.hero_stat.filter((s: any) => s.id).reduce((n: number, s: any) => n + s.total_heal, 0), 0);
});

test('Nuwa anger targets front at zero star and whole living team at one star, never fabricates front targets', () => {
  assert.deepEqual(fight([13040030]).plays(1).map((p: any) => p.target_id), [1, 2, 3]);
  assert.deepEqual(fight([13040030], { star: 1 }).plays(1).map((p: any) => p.target_id), [1, 2, 3, 4, 5, 6]);
  assert.equal(fight([13040030], { backOnly: true }).plays(1).length, 0);
});

test('Fuxi opening reduction clamps anger, respects immunity and attributes reduction only to artifact', () => {
  const f = fight([13040040], { star: 5, immuneAnger: true, prepare(_ours, foes) { foes[1].anger = 0; } });
  const plays = f.plays(1);
  assert.ok(plays.length >= 12);
  assert.equal(plays.filter((p: any) => p.target_id === 90000 || p.target_id === 90001).flatMap((p: any) => p.target_change_effs).length, 0);
  assert.equal(plays.filter((p: any) => p.target_id === 90002).slice(0, 2).reduce((s: number, p: any) => s + p.target_change_effs[0].val, 0), -2);
  assert.ok(f.rec.ga_stat[0].dec_anger >= 8);
  assert.equal(f.rec.hero_stat.filter((s: any) => s.group === 2 && s.id).reduce((s: number, u: any) => s + u.dec_anger, 0), 0);
});

test('Haotian applies real percentage reduction through next round and heals only living allies', () => {
  const f = fight([13040060], { star: 4, hp: 50000000 });
  const adds = f.rec.round_list[0].buff_action_list.flatMap((a: any) => a.buff_play_list).filter((p: any) => p.buff_id === 1314 && p.action_type === 1);
  assert.equal(adds.length, 6);
  const clears = f.rec.round_list[1].buff_action_list.flatMap((a: any) => a.buff_play_list).filter((p: any) => p.buff_id === 1314 && p.action_type === 0);
  assert.equal(clears.length, 6);
  assert.equal(f.plays(1).filter((p: any) => p.target_change_effs.some((e: any) => e.val > 100)).length, 1);
  assert.ok(f.rec.ga_stat[0].total_heal >= 6000000);
});

test('artifact base, level, star and help attributes follow the native formula; locked slots are excluded', () => {
  const f = fight([13020010]); const save = getArtifactSave(f.player);
  save.equips!['1'] = { id: 13020010, help_id: 13020020, lev: 2, star: 1 };
  save.owned['13020020'] = 1;
  assert.equal(artifactStatsOf(data, save, 13020010, 13020020)['13'], 3690);
  const low = fight([13020010, 13020020, 13030010, 13030020, 13040030, 13040060], { level: 139 });
  assert.equal(equippedArtifactsOf(data, low.player).length, 4);
});

test('Xuanyuan marks the star-defined count and separately applies one forty-percent maximum-life hit per unretained mark', () => {
  const f = fight([13040020]);
  const marks = f.plays(1).filter((p: any) => p.target_change_effs.some((e: any) => e.key === 25));
  assert.equal(marks.length, 2);
  const hits = f.rec.round_list.flatMap((_: any, i: number) => f.plays(i + 1))
    .filter((p: any) => p.target_change_effs.some((e: any) => e.key === 26 && e.val < 0));
  assert.equal(hits.length, 2);
  assert.ok(hits.every((p: any) => p.skill_id === 0 && p.target_change_effs.find((e: any) => e.key === 26).val === -40000000));
  assert.equal(new Set(hits.map((p: any) => p.target_id)).size, 2);
  assert.equal(f.rec.ga_stat[0].total_dmg, 80000000);
  const all = fight([13040020], { star: 4 });
  assert.equal(all.plays(1).filter((p: any) => p.target_change_effs.some((e: any) => e.key === 25)).length, 6);
});

test('Pangu executes lowest current HP under the strict star threshold, with battle use limit and protection', () => {
  const setup = (_ours: any[], foes: any[]) => { foes[0].hp = 20000000; foes[1].hp = 21000000; foes[2].hp = 40000000; };
  const f = fight([13040070], { star: 1, prepare: setup });
  assert.equal(f.plays(1)[0].target_id, 90000);
  assert.equal(f.rec.foe_hp_left['90000'], 0);
  assert.equal(f.rec.ga_stat[0].kill_count, 1);
  assert.equal(f.rec.round_list.slice(1).flatMap((_: any, i: number) => f.plays(i + 2)).length, 0);
  const two = fight([13040070], { star: 5, prepare: setup });
  assert.equal(two.rec.ga_stat[0].kill_count, 2);
  const protectedFight = fight([13040070], { star: 1, prepare(ours, foes) { setup(ours, foes); foes[0].invincible = true; } });
  assert.ok(protectedFight.rec.foe_hp_left['90000'] > 0);
  assert.equal(protectedFight.rec.ga_stat[0].kill_count, 0);
});

test('Kunlun requires a successfully added burn and limits maximum-life attacks to once per round', () => {
  const run = (immune: boolean) => fight([13040050], { star: 2, prepare(ours, foes) {
    for (const u of ours) { u.anger = 4; u.talents!.skillAnger = 4; u.anger_info.scope = 6;
      u.anger_info.buffId = 801; u.anger_info.buffChance = 100; u.anger_info.buffRounds = 2; }
    if (immune) for (const u of foes) u.buffs.set(10501, { left: 30, duration: 30, src: u, autoId: 900 + u.id, immuneTypes: [8] });
  } });
  const f = run(false);
  const first = f.plays(1);
  assert.equal(first.length, 6);
  assert.ok(first.every((p: any) => p.target_change_effs.find((e: any) => e.key === 2)?.val === -18000000));
  assert.equal(run(true).plays(1).length, 0);
});

test('Kunlun percentage damage uses the native animated shield-bypass effect without changing the barrier', () => {
  const f = fight([13040050], { star: 7, transformed: true, foeArtifacts: [13040060], prepare(ours, foes) {
    for (const u of ours) { u.anger = 4; u.talents!.skillAnger = 4; u.anger_info.scope = 6;
      u.anger_info.buffId = 801; u.anger_info.buffChance = 100; u.anger_info.buffRounds = 2; }
  } });
  const hits = f.rec.round_list.flatMap((r: any) => r.skill_action_list.flatMap((a: any) => a.skill_play_list))
    .filter((p: any) => p.self_type === 2 && p.self_group === 1 && p.target_change_effs.some((e: any) => e.key === 41));
  assert.ok(hits.length > 0);
  for (const p of hits) {
    assert.ok(p.skill_id > 0);
    assert.ok(p.target_change_effs.every((e: any) => e.key !== 44));
    assert.equal(p.target_change_effs.find((e: any) => e.key === 41).val, -18000000);
  }
});

for (const deathSkill of [true, false]) test(`lethal animated shield bypass preserves native ${deathSkill ? 'death skill' : 'revival'} protection`, () => {
  const f = fight([13040050], { star: 7, transformed: true, prepare(ours, foes) {
    for (const u of ours) { u.anger = 4; u.talents!.skillAnger = 4; u.anger_info.scope = 6;
      u.anger_info.buffId = 801; u.anger_info.buffChance = 100; u.anger_info.buffRounds = 2; }
    for (const u of foes) { u.hp = u === foes[0] ? 10000 : u.hp_max; u.talents!.deathSkill = deathSkill;
      u.talents!.revivePct = deathSkill ? 0 : 20;
      u.shield = 50000000;
      u.buffs.set(1506, { src: u, left: 30, duration: 30, autoId: 800000 + u.id, shieldLeft: 50000000 });
    }
  } });
  const hit = f.rec.round_list.flatMap((r: any) => r.skill_action_list.flatMap((a: any) => a.skill_play_list))
    .find((p: any) => p.self_type === 2 && p.self_group === 1 && p.target_change_effs.some((e: any) => e.key === 41 && e.val < 0)
      && p.target_change_effs.some((e: any) => e.key === (deathSkill ? 14 : 40) && e.val === 1));
  assert.ok(hit, 'missing protected lethal shield-bypass frame');
});

test('Kunlun resolves a natural skill burn before its normal followup', () => {
  const f = fight([13040050], { prepare(ours) {
    const caster = ours[0]; caster.speed = 100000; caster.anger_info.scope = 6;
    caster.anger_info.buffId = 801; caster.anger_info.buffChance = 100; caster.anger_info.buffRounds = 2;
    caster.anger_info.extraNormal = true;
  } });
  const actions = f.rec.round_list[0].skill_action_list;
  const natural = actions.findIndex((a: any) => a.skill_play_list.some((p: any) => p.self_group === 1 && p.self_id === 1 && p.skill_id > 0));
  const mirror = actions.findIndex((a: any) => a.skill_play_list.some((p: any) => p.self_type === 2));
  const follow = actions.findIndex((a: any, i: number) => i > natural && a.skill_play_list.some((p: any) => p.self_type === 1 && p.self_group === 1 && p.self_id === 1 && p.skill_id > 0));
  assert.ok(natural >= 0 && follow > natural);
  assert.ok(mirror > natural && mirror < follow, `mirror order ${mirror}, natural ${natural}, follow ${follow}`);
});

test('Kunlun also responds to a burning ally followup skill when the natural action cannot burn', () => {
  const f = fight([13040050], { prepare(ours) {
    ours.forEach((u, i) => { u.anger = 0; u.speed = 10000 - i; });
    const caster = ours[1]; caster.realm = ours[0].realm; caster.talents!.allyActionSkillEvery = 1;
    caster.anger_info.scope = 6; caster.anger_info.buffId = 801;
    caster.anger_info.buffChance = 100; caster.anger_info.buffRounds = 2;
  } });
  const actions = f.rec.round_list[0].skill_action_list;
  const followed = actions.findIndex((a: any) => a.skill_play_list.some((p: any) => p.self_group === 1 && p.self_id === 2 && p.skill_id > 0));
  const mirror = actions.findIndex((a: any) => a.skill_play_list.some((p: any) => p.self_type === 2));
  assert.ok(followed >= 0 && mirror > followed);
  assert.equal(f.plays(1).length, 6);
  assert.ok(f.rec.ga_stat[0].total_dmg > 0);
});

test('umbrella reacts to threshold-crossing direct damage before the attacker follows up', () => {
  const f = fight([13020020], { hp: 61000000, prepare(_ours, foes) {
    foes[0].speed = 100000; foes[0].atk = 2000000;
    foes[0].anger_info.rate = 10000; foes[0].anger_info.extraNormal = true;
  } });
  const actions = f.rec.round_list[0].skill_action_list;
  const casts = actions.map((a: any, i: number) => ({ i, p: a.skill_play_list[0] })).filter(({ p }: any) => p.self_type === 1 && p.self_group === 2 && p.self_id === 90000 && p.skill_id > 0);
  const heal = actions.findIndex((a: any) => a.skill_play_list.some((p: any) => p.self_type === 2));
  assert.ok(casts.length >= 2);
  assert.ok(heal > casts[0].i && heal < casts[1].i, `umbrella ${heal}, casts ${casts.map((a: any) => a.i)}`);
});

test('exile selects highest attack once per enemy, suppresses attacks and targeting, then restores talents', () => {
  const f = fight([13040010], { star: 5, prepare(ours, foes) {
    foes.forEach((u, i) => { u.atk = 100 - i; u.talents!.actionAnger = 3; });
  } });
  const adds = f.rec.round_list.flatMap((r: any) => r.buff_action_list).flatMap((a: any) => a.buff_play_list)
    .filter((p: any) => p.buff_id === 1331 && p.action_type === 1);
  assert.deepEqual(adds.map((p: any) => p.target_id), [90000, 90001, 90002, 90003, 90004, 90005]);
  assert.equal(f.rec.ga_stat[0].exile_count, 6);
  const first = f.rec.round_list[0].skill_action_list.flatMap((a: any) => a.skill_play_list);
  assert.equal(first.some((p: any) => p.self_type === 1 && p.self_group === 2 && p.self_id === 90000 && p.skill_id > 0), false);
  assert.equal(first.some((p: any) => p.self_group === 1 && p.target_group === 2 && p.target_id === 90000 && p.self_type === 1), false);
  const second = f.rec.round_list[1].skill_action_list.flatMap((a: any) => a.skill_play_list);
  assert.ok(second.some((p: any) => p.self_group === 2 && p.self_id === 90000 && p.skill_id > 0));
  assert.ok(second.some((p: any) => p.self_group === 2 && p.target_id === 90000 && p.target_change_effs.some((e: any) => e.key === 4 && e.val === 3)));
});

test('exile respects enemy count and control immunity without consuming the once-per-enemy allowance', () => {
  const f = fight([13040010], { star: 5, prepare(_ours, foes) {
    foes[0].atk = 1000; foes[0].buffs.set(10501, { src: foes[0], left: 2, duration: 2, autoId: 990 });
  } });
  assert.equal(f.rec.round_list[0].buff_action_list.flatMap((a: any) => a.buff_play_list).some((p: any) => p.buff_id === 1331), false);
  assert.equal(f.rec.round_list[1].buff_action_list.flatMap((a: any) => a.buff_play_list).some((p: any) => p.buff_id === 1331), false);
  assert.ok(f.rec.round_list[2].buff_action_list.flatMap((a: any) => a.buff_play_list).some((p: any) => p.buff_id === 1331 && p.target_id === 90000));
});
