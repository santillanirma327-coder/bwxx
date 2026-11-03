import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GameData } from '../src/data/configLoader.ts';
import { DungeonModule, getDungeonSave } from '../src/game/modules/dungeon.ts';
import { makeBattleRecord, ourUnits, enemyUnitsFromBriefs, calcDamage, critChanceOf } from '../src/game/services/battle.ts';
import { createHero } from '../src/game/modules/hero.ts';
import { battleTalentsOf } from '../src/game/services/battleTalents.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';

const data = new GameData('data/config');
function setup(buffId = 0, hp: Record<string, number> = { '1': 50000 }, prepare?: (ours: any[], foes: any[]) => void) {
  const heroes = [createHero(101010, 1, 100, 1), createHero(201010, 2, 100, 1)];
  const modules: any = { hero: { heroes, next_id: 3, max_num: 100, buy_count: 0 }, formation: { pos: { '1': 1, '2': 2 } } };
  const player: any = { rid: 1, name: 'Tower buffs', row: { rid: 1, lev: 100 }, get(key: string, init: () => any) { return modules[key] ??= init(); }, readValidated(key: string, validate: (value: unknown) => void) { validate(modules[key]); return modules[key]; }, markDirty() {} };
  const deps: any = WORLD_DEPS(data); deps.config.newbieProtection = { enabled: false }; deps.config.battle = { damageScale: 1, critRateBase: 0 };
  const world: any = { deps, log: { info() {}, warn() {} }, invalidateRank() {}, getOnline() {} };
  const packets: any[] = []; const session = { player, world, send(cmd: number, value: any) { packets.push({ cmd, data: structuredClone(value) }); } };
  const ctx: any = { world, session, data: {} };
  const dungeon: any = new DungeonModule();
  const ours = ourUnits(ctx, player), briefs = [{ base_id: 401010, lev: 100, star: 1, pos: 1 }];
  const foes = enemyUnitsFromBriefs(ctx, briefs, 2, 200000, 1000);
  for (const [i, u] of [...ours, ...foes].entries()) {
    u.atk = 1000; u.hp = u.hp_max = 100000; u.def = u.spellDef = 100;
    u.speed = 1000 - i * 100; u.combatAttrs = new Map(); u.critRateBonus = u.antiCritBonus = 0;
    u.talents = battleTalentsOf(data, { base_id: 0 }); u.anger = 0;
  }
  prepare?.(ours, foes);
  const bonus = dungeon.endlessBuffBonus(ctx, buffId);
  const record: any = makeBattleRecord(ctx, player, { type: 5, stageId: 0, sceneId: 101, maxRounds: 1,
    ourUnits: ours, foeUnits: foes, ourHp: hp, ourBuff: bonus });
  return { ours, foes, record, bonus, ctx, player, dungeon, packets };
}

test('tower reads all nine actual bonus descriptors, rejecting non-candidates', () => {
  const expected: any[] = [ { atkPct: 10 }, { attrs: { 77: 1000 } }, { attrs: { 18: 1000 } },
    { attrs: { 85: 1000 } }, { attrs: { 78: 1000 } }, { attrs: { 23: 1000 } },
    { recoverPct: 10 }, { attrs: { 82: 1000 } }, { defensePct: 10 } ];
  for (let i = 0; i < 9; i++) assert.deepEqual(setup(10001 + i).bonus, expected[i]);
  for (const id of [0, 1, -1, 10010, 10001.5, NaN]) assert.deepEqual(setup(id).bonus, {});
});

test('tower attack, defense and damage reduction change their actual stats without changing life or enemies', () => {
  const baseline = setup(), attack = setup(10001), defense = setup(10009), cut = setup(10006);
  assert.equal(attack.ours[0].atk, 1100); assert.equal(defense.ours[0].def, 110); assert.equal(defense.ours[0].spellDef, 110);
  assert.equal(cut.ours[0].hp_max, 100000); assert.equal(cut.record.role_list[0].hero_list[0].hp, 50000);
  for (const f of [attack, defense, cut]) assert.deepEqual(f.record.role_list[1], baseline.record.role_list[1]);
  const hit = { rate: 10000, isMagic: false };
  assert.ok(calcDamage(attack.ours[0], attack.foes[0], hit, 1) > calcDamage(baseline.ours[0], baseline.foes[0], hit, 1));
  for (const isMagic of [false, true]) assert.ok(calcDamage(defense.foes[0], defense.ours[0], { ...hit, isMagic }, 1) < calcDamage(baseline.foes[0], baseline.ours[0], { ...hit, isMagic }, 1));
  assert.equal(calcDamage(cut.foes[0], cut.ours[0], hit, 1), Math.round(calcDamage(baseline.foes[0], baseline.ours[0], hit, 1) * .9));
});

test('tower critical chance, resistance and critical damage feed the existing combat formulas', () => {
  const base = setup(), chance = setup(10002), resist = setup(10005), crit = setup(10003);
  assert.equal(critChanceOf(chance.ours[0], chance.foes[0], { critRateBase: 0 } as any), 10);
  assert.equal(critChanceOf(resist.foes[0], resist.ours[0], { critRateBase: 20 } as any), 10);
  const hit = { rate: 10000, isMagic: true };
  assert.ok(calcDamage(crit.ours[0], crit.foes[0], hit, 1, true) > calcDamage(base.ours[0], base.foes[0], hit, 1, true));
});

test('tower received-healing bonus increases real healing actions and hit bonus reduces actual misses', () => {
  const healing = (buff: number) => setup(buff, { '1': 50000 }, (ours, foes) => {
    for (const u of [...ours, ...foes]) { u.anger = 4; Object.assign(u.anger_info, { isHeal: true, healTarget: 'self', healRate: 10000 }); }
  }).record.round_list[0].skill_action_list.flatMap((a: any) => a.skill_play_list).find((p: any) => p.self_group === 1 && p.self_id === 1).target_change_effs.find((e: any) => e.key === 5).val;
  assert.equal(healing(0), 1000); assert.equal(healing(10004), 1100);
  let baselineMisses = 0, bonusMisses = 0;
  for (let id = 1; id <= 60; id++) for (const buff of [0, 10008]) {
    const f = setup(buff, {}, (ours, foes) => { ours[0].id = id + 100; foes[0].combatAttrs.set(79, 5000); });
    const miss = f.record.round_list[0].skill_action_list.flatMap((a: any) => a.skill_play_list)
      .some((p: any) => p.self_group === 1 && p.self_id === id + 100 && p.target_change_effs.some((e: any) => e.key === 1));
    if (miss) { if (buff) bonusMisses++; else baselineMisses++; }
  }
  assert.ok(bonusMisses < baselineMisses, JSON.stringify({ baselineMisses, bonusMisses }));
});

test('tower life recovery restores inherited living life without inflating its limit, reviving or overflowing', () => {
  const f = setup(10007, { '1': 50000, '2': 0 });
  assert.equal(f.record.role_list[0].hero_list[0].hp, 60000); assert.equal(f.ours[0].hp_max, 100000);
  assert.equal(f.record.role_list[0].hero_list[1].hp, 0); assert.equal(f.record.our_hp_left['2'], 0);
  assert.equal(setup(10007, { '1': 99000 }).record.role_list[0].hero_list[0].hp, 100000);
  assert.equal(setup(10007, { '1': 50000 }, ours => ours[0].combatAttrs.set(85, 1000)).record.role_list[0].hero_list[0].hp, 61000);
});
