import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GameData } from '../src/data/configLoader.ts';
import { createHero } from '../src/game/modules/hero.ts';
import { makeBattleRecord, ourUnits, enemyUnitsFromBriefs, calcDamage } from '../src/game/services/battle.ts';
import { battleTalentsOf } from '../src/game/services/battleTalents.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
import { mingzhaoEnemyUnits } from '../src/game/services/mingzhaoCombat.ts';

const data = new GameData('data/config');
function fight(trait: any = {}, prepare: (ours: any[], foes: any[]) => void = () => {}, rounds = 3) {
  const h = createHero(403010, 1, 1, 1);
  const modules: any = { hero: { heroes: [h], next_id: 2 }, formation: { pos: { '1': 1 } } };
  const player: any = { rid: 1, row: { rid: 1, lev: 190 }, name: 'Mingzhao combat',
    get(k: string, init: () => any) { return modules[k] ??= init(); }, readValidated(k: string, validate: (value: unknown) => void) { validate(modules[k]); return modules[k]; }, markDirty() {} };
  const deps: any = WORLD_DEPS(data); deps.config.newbieProtection = { enabled: false };
  deps.config.battle = { damageScale: 1, critRateBase: 0 };
  const ctx: any = { world: { deps }, session: { player, send() {} } }; ctx.session.world = ctx.world;
  const ours = ourUnits(ctx, player), foes = enemyUnitsFromBriefs(ctx, [{ base_id: 403010, lev: 1, star: 1, pos: 1 }], 0, 0, 0, { enabled: false });
  for (const [i, u] of [...ours, ...foes].entries()) {
    u.hp = u.hp_max = 100000; u.atk = 1000; u.def = u.spellDef = 0; u.anger = 0;
    u.speed = i ? 100 : 200; u.critRateBonus = -10000; u.antiCritBonus = 0;
    u.combatAttrs = new Map(); u.dmgCut = 0; u.talents = battleTalentsOf(data, { base_id: 0 });
    for (const info of [u.normal_info, u.anger_info]) Object.assign(info,
      { rate: 10000, buffId: 0, pickCount: 1, pick: 'front', healPct: 0, drainPct: 0, targetAngerDown: 0 });
  }
  (foes[0].talents as any).runeDungeon = trait;
  prepare(ours, foes);
  const rec: any = makeBattleRecord(ctx, player, { type: 60, stageId: 1001, sceneId: 0,
    ourUnits: ours, foeUnits: foes, includeArtifacts: false, maxRounds: rounds });
  const plays = rec.round_list.flatMap((r: any) => r.skill_action_list.flatMap((a: any) => a.skill_play_list));
  const buffs = rec.round_list.flatMap((r: any) => r.buff_action_list.flatMap((a: any) => a.buff_play_list));
  return { rec, plays, buffs, ours, foes, ctx };
}

test('encounter direct reduction selects attacker faction including Demon 5 and leaves ordinary damage alone', () => {
  const f = fight({ realmDirectCut: { realms: [1, 5], pct: 40 } });
  const a = f.ours[0], b = f.foes[0];
  const baseline = calcDamage(a, a, { rate: 10000, isMagic: false }, 1);
  for (const realm of [1, 2, 3, 4, 5]) {
    a.realm = realm;
    assert.equal(calcDamage(a, b, { rate: 10000, isMagic: false }, 1), baseline * ([1, 5].includes(realm) ? .6 : 1));
  }
  (b.talents as any).runeDungeon = { directCutPct: 70 };
  assert.equal(calcDamage(a, b, { rate: 10000, isMagic: true }, 1), baseline * .3);
  delete (b.talents as any).runeDungeon;
  assert.equal(calcDamage(a, b, { rate: 10000, isMagic: true }, 1), baseline);
});

test('HP-percentage immunity removes direct HP and extra HP components while retaining attack-based damage', () => {
  const direct = fight({ lifeDamageImmune: true }, (a) => { a[0].normal_info.directHpPct = 50; }, 1);
  assert.equal(direct.rec.hero_stat.find((s: any) => s.group === 1).total_dmg, 0);
  const extra = fight({ lifeDamageImmune: true }, (a) => {
    a[0].anger = 4; a[0].anger_info.additionalHpPct = 50;
    a[0].talents!.criticalSkillHpPct = 30; a[0].talents!.maleSkillHpPct = 30;
  }, 1);
  assert.equal(extra.rec.hero_stat.find((s: any) => s.group === 1).total_dmg, 1000);
});

test('first self revival restores exactly 20 percent with native reservation and revival frames', () => {
  const f = fight({ selfRevive: { chance: 100, decrease: 20, hpPct: 20 } }, (a, b) => { a[0].atk = 200000; }, 1);
  assert.equal(f.foes[0].healed, 20000);
  assert.equal(f.rec.hero_stat.find((s: any) => s.group === 2).is_live, 1);
  assert.equal(f.foes[0].deathHandled, false);
  assert.ok(f.plays.some((p: any) => p.target_group === 2 && p.target_change_effs.some((e: any) => e.key === 40 && e.val === 1)));
  assert.ok(f.plays.some((p: any) => p.target_group === 2 && p.target_change_effs.some((e: any) => e.key === 13 && e.val === 20000)));
});

test('revival ban wins over an encounter resurrection', () => {
  const f = fight({ selfRevive: { chance: 100, decrease: 20, hpPct: 20 } }, (a, b) => { a[0].atk = 200000; b[0].revivalBanned = true; }, 1);
  assert.equal(f.rec.hero_stat.find((s: any) => s.group === 2).is_live, 0);
  assert.ok(!f.plays.some((p: any) => p.target_change_effs.some((e: any) => e.key === 13)));
});

test('all seven real floor builders attach the original shared immunities and distinct daily traits', () => {
  const { ctx } = fight();
  for (let day = 1; day <= 7; day++) {
    const [u] = mingzhaoEnemyUnits(ctx, [{ base_id: 105090, lev: 100, star: 6, pos: 1 }], day * 1000 + 1);
    assert.equal(u.talents!.tacticsArtifactImmune, true); assert.equal(u.talents!.runeDungeon!.lifeDamageImmune, true);
    assert.equal(!!u.talents!.controlImmuneTypes?.includes(1), day >= 5);
    if (day <= 4) assert.deepEqual(u.talents!.runeDungeon!.realmDirectCut, { realms: [day, 5], pct: 40 });
    if (day === 1) assert.equal(u.talents!.runeDungeon!.selfRevive!.hpPct, 20);
    if (day === 2) assert.equal(u.talents!.runeDungeon!.skillStatus!.id, 101);
    if (day === 3) assert.equal(u.talents!.runeDungeon!.roundBothHpLossPct, 8);
    if (day === 4) assert.equal(u.talents!.runeDungeon!.roundEnemyAngerLoss, 1);
    if (day === 5) assert.equal(u.talents!.runeDungeon!.directCutPct, 70);
    if (day === 6) assert.equal(u.talents!.runeDungeon!.poisonPowerBonusPct, 300);
  }
  assert.throws(() => mingzhaoEnemyUnits(ctx, [], 8001));
});

test('skill control survives a target that already acted, suppresses its next turn, and respects immunity', () => {
  const trait = { skillStatus: { id: 101, rounds: 1, chance: 100 } };
  const f = fight(trait, (a, b) => { b[0].anger = 4; }, 3);
  assert.ok(f.buffs.some((p: any) => p.buff_id === 101 && p.action_type === 1 && p.target_group === 1));
  const ourTurns = f.rec.round_list.map((r: any) => r.skill_action_list.flatMap((a: any) => a.skill_play_list)
    .some((p: any) => p.self_group === 1 && p.skill_id > 0));
  assert.deepEqual(ourTurns, [true, false, true]);
  assert.ok(f.ours[0].stunCount >= 1);
  const immune = fight(trait, (a, b) => { b[0].anger = 4; a[0].talents!.controlImmuneTypes = [1]; });
  assert.ok(!immune.buffs.some((p: any) => p.buff_id === 101 && p.action_type === 1));
});

test('skill healing restores 10 percent through the normal healing ledger', () => {
  const f = fight({ skillHealPct: 10 }, (a, b) => { b[0].hp = 50000; b[0].anger = 4; }, 1);
  assert.equal(f.foes[0].healed, 10000);
  assert.ok(f.plays.some((p: any) => p.target_group === 2 && p.target_change_effs.some((e: any) => e.key === 5 && e.val === 10000)));
});

test('round drain is applied once for six guards, hits both sides, and bypasses only environmental immunity', () => {
  const f = fight({ roundBothHpLossPct: 8, lifeDamageImmune: true }, (a, b) => {
    a[0].atk = 0; b[0].atk = 0;
    for (let i = 1; i < 6; i++) b.push({ ...b[0], id: b[0].id + i, pos: i + 1, buffs: new Map(), talents: structuredClone(b[0].talents) });
  }, 1);
  const environmental = f.plays.filter((p: any) => p.skill_id === 0)
    .flatMap((p: any) => p.target_change_effs.filter((e: any) => e.key === 5 && e.val === -8000));
  assert.equal(environmental.length, 7); assert.equal(f.rec.our_hp_left['1'], 100000 - 6 - 8000);
});

test('round anger loss runs once per side and respects native anger immunity', () => {
  const f = fight({ roundEnemyAngerLoss: 1 }, (a) => { a[0].anger = 0; }, 1);
  assert.equal(f.ours[0].anger, 1); assert.equal(f.ours[0].angerSpent, 1);
  const immune = fight({ roundEnemyAngerLoss: 1 }, (a) => { a[0].talents!.angerImmune = true; }, 1);
  assert.equal(immune.ours[0].anger, 2); assert.equal(immune.ours[0].angerSpent, 0);
});

test('300 percent poison bonus means four times ATK poison and prevents healing until cleansed or expired', () => {
  const trait = { poisonPowerBonusPct: 300, poisonHealBlock: true, skillStatus: { id: 201, rounds: 2, chance: 100 } };
  const f = fight(trait, (a, b) => {
    b[0].speed = 300; b[0].anger = 4;
    a[0].hp = 50000; a[0].anger = 4; (a[0].talents as any).runeDungeon = { skillHealPct: 10 };
  }, 3);
  assert.equal(f.ours[0].healed, 0);
  const poison = f.buffs.filter((p: any) => p.buff_id === 201 && p.target_group === 1)
    .flatMap((p: any) => p.target_change_effs.filter((e: any) => e.key === 27 && e.val < 0));
  assert.deepEqual(poison.map((e: any) => e.val), [-4000, -4000]);
  assert.equal(f.ours[0].buffs.has(201), false);
});

test('successive deaths reduce revival chance to zero and cannot reserve an unlimited resurrection', () => {
  const f = fight({ selfRevive: { chance: 100, decrease: 20, hpPct: 20 } }, (a, b) => {
    a[0].atk = 200000; b[0].encounterDeaths = 5;
  }, 1);
  assert.equal(f.foes[0].encounterDeaths, 6); assert.equal(f.foes[0].healed, 0);
  assert.equal(f.rec.hero_stat.find((s: any) => s.group === 2).is_live, 0);
});

test('expired poison removes its healing prohibition before the next healing skill', () => {
  const f = fight({}, (a, b) => {
    a[0].hp = 50000; a[0].anger = 4; (a[0].talents as any).runeDungeon = { skillHealPct: 10 };
    a[0].buffs.set(201, { src: b[0], autoId: 1001, left: 0, duration: 2, value: 400, silkHealBlock: true });
  }, 1);
  assert.equal(f.ours[0].buffs.has(201), false); assert.equal(f.ours[0].healed, 10000);
});
