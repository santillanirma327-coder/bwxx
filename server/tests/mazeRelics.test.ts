import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GameData } from '../src/data/configLoader.ts';
import { createHero } from '../src/game/modules/hero.ts';
import { makeBattleRecord, ourUnits, enemyUnitsFromBriefs } from '../src/game/services/battle.ts';
import { battleTalentsOf } from '../src/game/services/battleTalents.ts';
import { applyMazeRelics } from '../src/game/services/mazeRelics.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';

const data = new GameData('data/config');
function fixture(relics: Record<string, number>, opts: any = {}) {
  const heroes = (opts.ids ?? [105010, 205010, 305010, 405010]).map((id: number, i: number) => createHero(id, i + 1, 1, opts.star ?? 5));
  const modules: any = { hero: { heroes }, formation: { pos: Object.fromEntries(heroes.map((h: any) => [h.id, h.id])) } };
  const player: any = { rid: 1, name: 'Maze', row: { rid: 1, lev: 150 },
    get(k: string, init: () => any) { return modules[k] ??= init(); }, readValidated(k: string, validate: (value: unknown) => void) { validate(modules[k]); return modules[k]; }, markDirty() {} };
  const deps: any = WORLD_DEPS(data); deps.config.newbieProtection = { enabled: false };
  deps.config.battle = { damageScale: 1, critRateBase: 0 };
  const ctx: any = { world: { deps }, session: { player, send() {} } };
  const ours = ourUnits(ctx, player);
  const foes = enemyUnitsFromBriefs(ctx, Array.from({ length: opts.foeCount ?? 2 }, (_, i) =>
    ({ base_id: 403010, pos: i + 1, lev: 1, star: 3 })), heroes.length, 10000, 1000);
  for (const unit of [...ours, ...foes]) {
    const friendly = ours.includes(unit);
    unit.hp_max = 10000; unit.hp = friendly ? opts.hp ?? 10000 : opts.foeHp ?? 10000;
    unit.atk = friendly ? opts.atk ?? 800 : opts.foeAtk ?? 100;
    unit.def = 0; unit.spellDef = 0; unit.speed = friendly ? 200 - unit.pos : 100 - unit.pos;
    unit.anger = friendly ? 0 : opts.foeAnger ?? 0;
    unit.combatAttrs = new Map(); unit.critRateBonus = 0; unit.antiCritBonus = 0;
    if (!friendly || !opts.realTraits) unit.talents = battleTalentsOf(data, { base_id: 0 });
    if (friendly && opts.realSkills) continue;
    unit.normal_info = { ...unit.normal_info, rate: 10000, scope: 1, isHeal: false, buffId: 0,
      selfAnger: 0, teamAnger: 0, targetAngerDown: 0, selfDmgUp: undefined, drainRate: 0, healRate: 0 };
    unit.anger_info = { ...unit.normal_info, scope: 6 };
  }
  opts.prepare?.(ours, foes);
  applyMazeRelics(data, { relics, relic_wins: opts.acquired ?? {}, relic_acquired_wins: opts.copies,
    wins: opts.wins ?? 0, potions: opts.potions ?? 0, layer: opts.layer ?? 1 }, ours, foes);
  const rec: any = makeBattleRecord(ctx, player, { type: 22, stageId: 0, sceneId: 101,
    ourUnits: ours, ourHp: Object.fromEntries(ours.map(u => [u.id, u.hp])), foeUnits: foes });
  const actions = () => rec.round_list.flatMap((r: any) => r.skill_action_list);
  const buffs = () => rec.round_list.flatMap((r: any) => r.buff_action_list).flatMap((a: any) => a.buff_play_list);
  replay(rec);
  return { ours, foes, rec, actions, buffs };
}

// Independent native HP/shield semantics; also checks attribution and consecutive orders.
function replay(rec: any) {
  const units = new Map<string, any>(); const damage = new Map<string, number>(); const healing = new Map<string, number>();
  for (const role of rec.role_list) for (const u of role.hero_list) units.set(`${role.group}:${u.id}`, { hp: u.hp, max: u.hp_max, shield: 0 });
  const apply = (group: number, id: number, effects: any[], caster: string) => {
    const unit = units.get(`${group}:${id}`); assert.ok(unit);
    for (const e of effects) {
      if (e.key === 44) { unit.shield = Math.max(0, Math.min(unit.max, unit.shield + e.val)); continue; }
      if (![2, 3, 5, 27, 31].includes(e.key)) continue;
      let delta = e.val;
      if (delta < 0 && e.key !== 31) { const used = Math.min(unit.shield, -delta); unit.shield -= used; delta += used; }
      if (delta < 0) damage.set(caster, (damage.get(caster) ?? 0) - delta);
      if (delta > 0) healing.set(caster, (healing.get(caster) ?? 0) + delta);
      unit.hp = Math.max(0, Math.min(unit.max, unit.hp + delta));
    }
  };
  for (const r of rec.round_list) {
    const frames = [...r.skill_action_list, ...r.buff_action_list].sort((a, b) => a.order - b.order);
    assert.deepEqual(frames.map(a => a.order), frames.map((_, i) => i + 1));
    for (const a of frames) {
      for (const p of a.skill_play_list ?? []) {
        const caster = `${p.self_group}:${p.self_id}`;
        apply(p.self_group, p.self_id, p.self_change_effs, caster); apply(p.target_group, p.target_id, p.target_change_effs, caster);
      }
      for (const p of a.buff_play_list ?? []) apply(p.target_group, p.target_id, p.target_change_effs, `${p.caster_group}:${p.caster_id}`);
    }
  }
  for (const [id, hp] of Object.entries(rec.our_hp_left)) assert.equal(units.get(`1:${id}`).hp, hp, `friendly HP ${id}`);
  for (const [id, hp] of Object.entries(rec.foe_hp_left)) assert.equal(units.get(`2:${id}`).hp, hp, `enemy HP ${id}`);
  for (const s of rec.hero_stat.filter((s: any) => s.id)) {
    const key = `${s.group}:${s.id}`;
    assert.equal(damage.get(key) ?? 0, s.total_dmg, `damage ${key}`);
    assert.equal(healing.get(key) ?? 0, s.total_heal, `healing ${key}`);
  }
}

test('maze lethal guardian triggers once, expires and cannot grant permanent invulnerability', () => {
  const f = fixture({ '1261': 1 }, { ids: [101010], hp: 1000, atk: 1, foeAtk: 100000, foeCount: 1 });
  assert.equal(f.rec.result, 0); assert.equal(f.rec.our_hp_left['1'], 0);
  assert.equal(f.buffs().filter((b: any) => b.buff_id === 40050 && b.action_type === 1).length, 1);
  assert.equal(f.buffs().filter((b: any) => b.buff_id === 40050 && b.action_type === 0).length, 1);
  assert.equal(f.rec.round_list.length, 2);
});

test('maze first enemy skill shield precedes its damage and expires at round end', () => {
  const f = fixture({ '1452': 1 }, { foeAnger: 4, foeAtk: 1500 });
  const r = f.rec.round_list[0];
  const firstEnemy = r.skill_action_list.find((a: any) => a.skill_play_list[0]?.self_group === 2 && a.skill_play_list[0]?.skill_id > 0);
  const shields = r.buff_action_list.filter((a: any) => a.buff_play_list[0]?.buff_id === 40040 && a.buff_play_list[0]?.action_type === 1);
  assert.equal(shields.length, 4); assert.ok(shields.every((a: any) => a.order < firstEnemy.order));
  assert.equal(f.buffs().filter((b: any) => b.buff_id === 40040 && b.action_type === 1).length, 4);
});

test('maze country round effects, opening anger, healing and third-round pulse use real frames', () => {
  const f = fixture({ '1013': 2, '1033': 1, '1053': 1, '1073': 1, '1293': 1, '1303': 1, '1323': 1, '1231': 1 },
    { hp: 2000, atk: 10, foeAtk: 10 });
  assert.ok(f.ours[1].actionAttackStackPct >= 24);
  assert.ok(f.buffs().some((b: any) => b.buff_id === 40020 && b.target_id === 4));
  assert.ok(f.rec.hero_stat.some((s: any) => s.group === 1 && s.total_heal > 0));
  assert.ok(f.rec.round_list[2].skill_action_list.some((a: any) => a.skill_play_list.some((p: any) =>
    p.skill_id === 0 && p.target_group === 2 && p.target_change_effs.some((e: any) => e.key === 5 && e.val === -2000))));
});

test('maze growth relic copies count wins since each individual acquisition', () => {
  const f = fixture({ '1171': 2, '1181': 2 }, { ids: [101010], acquired: { '1171': 0, '1181': 0 },
    copies: { '1171': [0, 4], '1181': [0, 4] }, wins: 5, hp: 5000, atk: 1000 });
  assert.equal(f.ours[0].atk, 1240); assert.equal(f.ours[0].hp_max, 12400); assert.equal(f.ours[0].hp, 6200);
});

test('maze poison stacks, penetration, shared damage and death rewards replay without HP drift', () => {
  const f = fixture({ '1241': 1, '1251': 1, '1342': 1, '1352': 1, '1362': 1, '1372': 1, '1382': 1, '1333': 1, '1442': 1 },
    { hp: 8000, atk: 600, foeAtk: 500, foeCount: 4 });
  assert.ok(f.buffs().some((b: any) => b.buff_id === 40060));
  assert.ok(f.buffs().some((b: any) => b.buff_id === 40080));
  assert.ok(f.ours.some(u => (u.combatAttrs?.get(22) ?? 0) > 0));
});

test('maze execution kills enemies below the configured threshold without inventing direct attacks', () => {
  const f = fixture({ '1221': 1 }, { ids: [101010], foeHp: 1400, atk: 1 });
  assert.equal(f.rec.result, 1);
  assert.ok(f.actions().every((a: any) => a.skill_play_list.every((p: any) => p.skill_id === 0)));
});

test('maze exclusive relics respect hero/star gates and extend Zhang He invincibility to two distinct allies', () => {
  const run = (star: number) => fixture({ '1512': 1, '1702': 1 }, { ids: [105040, 101010, 101020], star,
    realTraits: true, realSkills: true, hp: 5000, atk: 1,
    prepare(ours: any[]) { ours[0].anger = 4; } });
  const active = run(6); const locked = run(5);
  const shields = active.rec.round_list[0].buff_action_list.flatMap((a: any) => a.buff_play_list)
    .filter((b: any) => [701, 702].includes(b.buff_id) && b.action_type === 1);
  assert.deepEqual(shields.map((b: any) => b.target_id).sort(), [2, 3]);
  assert.equal(locked.buffs().filter((b: any) => [701, 702].includes(b.buff_id)).length, 0);
  assert.equal(active.ours[0].maze?.groups.get(70)?.[0], 0);
});

test('maze cross-row relics apply only statuses to the extra row, with independent rolls', () => {
  for (const [hero, relic, extraFront] of [[105070,1542,false], [205020,1582,true], [405010,1742,false], [405080,1812,false]] as const) {
    const f = fixture({ [relic]: 1 }, { ids: [hero], star: 6, realTraits: true, realSkills: true,
      foeCount: 6, atk: 1, foeAtk: 1, prepare(ours: any[]) { ours[0].anger = 4; } });
    const extraIds = f.foes.filter(u => (u.pos <= 3) === extraFront).map(u => u.id);
    assert.ok(f.buffs().some((b: any) => b.action_type === 1 && extraIds.includes(b.target_id)), `extra row ${hero}`);
    assert.ok(f.actions().flatMap((a: any) => a.skill_play_list).filter((p: any) => p.self_group === 1 && p.skill_id === hero * 10 + 2)
      .every((p: any) => !extraIds.includes(p.target_id)), `no extra damage ${hero}`);
  }
});

test('maze Huang Yueying heals herself in addition to her lowest ally, even without another ally', () => {
  const run = (ids: number[], relics: Record<string,number>) => fixture(relics, { ids, realTraits: true, realSkills: true,
    hp: 2000, atk: 100, prepare(ours: any[]) { ours[0].anger = 4; } });
  const active = run([205060,101010], { '1622': 1 }); const normal = run([205060,101010], {});
  const heals = (f: any, target: number) => f.rec.round_list[0].skill_action_list.flatMap((a: any) => a.skill_play_list)
    .filter((p: any) => p.skill_id === 2050602 && p.target_group === 1 && p.target_id === target)
    .flatMap((p: any) => p.target_change_effs).filter((e: any) => e.key === 5 && e.val > 0);
  assert.equal(heals(active, 1).length, 1); assert.equal(heals(active, 2).length, 1);
  assert.equal(heals(normal, 1).length, 0); assert.equal(heals(normal, 2).length, 1);
  assert.equal(heals(run([205060], { '1622': 1 }), 1).length, 1);
});

test('maze anger relics add to talent reductions, clear target anger and expand Huang Zhong/Diao Chan recipients', () => {
  const run = (id: number, relic: number) => fixture({ [relic]: 1 }, { ids: [id,101010,101020,101030], star: 10,
    realTraits: true, realSkills: true, atk: 1, foeCount: 6,
    prepare(ours: any[], foes: any[]) { ours[0].anger = 4; foes.forEach(u => u.anger = 9); } });
  for (const [id,relic,amount] of [[105080,1552,4],[405020,1752,2],[405050,1782,9]]) {
    const f = run(id,relic);
    const changes = f.rec.round_list[0].skill_action_list.flatMap((a: any) => a.skill_play_list)
      .filter((p: any) => p.self_group === 1 && p.self_id === 1 && p.skill_id === id * 10 + 2 && p.target_group === 2)
      .flatMap((p: any) => p.target_change_effs).filter((e: any) => e.key === 4 && e.val < 0);
    assert.ok(changes.length); assert.ok(changes.every((e: any) => e.val === -amount), `${id} additional reduction`);
  }
  const diao = run(405060,1792); const huang = run(205050,1612);
  const recipients = (f: any, value: number) => f.rec.round_list[0].skill_action_list.flatMap((a: any) => a.skill_play_list)
    .filter((p: any) => p.self_id === 1 && p.self_group === 1 && p.skill_id === 0 &&
      p.target_change_effs.some((e: any) => e.key === 4 && e.val === value)).map((p: any) => p.target_id);
  assert.deepEqual(recipients(diao,4), [1,2]); assert.deepEqual(recipients(huang,1), [1,2,3,4]);
});

test('maze Tai Shi Ci can stun unburned targets and Sun Jian opening protection lasts two full rounds', () => {
  const tai = fixture({ '1712': 1 }, { ids: [305060], realTraits: true, realSkills: true, atk: 1, foeCount: 6,
    prepare(ours: any[]) { ours[0].anger = 4; } });
  assert.ok(tai.buffs().some((b: any) => b.buff_id === 101 && b.action_type === 1));
  const sun = fixture({ '1692': 1 }, { ids: [305040], star: 9, realTraits: true, atk: 1, foeAtk: 100000 });
  assert.equal(sun.rec.round_list.length, 3);
  const opening = sun.rec.round_list[0].buff_action_list.flatMap((a: any) => a.buff_play_list).find((b: any) => b.buff_id === 10201);
  assert.equal(opening.duration, 2);
  assert.ok(sun.rec.round_list[1].buff_action_list.flatMap((a: any) => a.buff_play_list).some((b: any) => b.buff_id === 10201 && b.action_type === 0));
});
