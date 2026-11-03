import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GameData } from '../src/data/configLoader.ts';
import { createHero } from '../src/game/modules/hero.ts';
import { jinnangAttrOf, heroAttrs } from '../src/game/services/fighting.ts';
import { makeBattleRecord, ourUnits, enemyUnitsFromBriefs } from '../src/game/services/battle.ts';
import { battleTalentsOf } from '../src/game/services/battleTalents.ts';
import { silkEffectsOf, silkBonus, grantSilkBonus } from '../src/game/services/jinnangSkills.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';

const data = new GameData('data/config');
const silk = (...skills: number[]) => ({ base_id: 9070010, id: 100, pos: 11, exattr: skills.map((value, i) => ({ type: 34 + i, target: 0, value, desc: '' })) });
function fight(skills: number[], options: { targetSkills?: number[]; hp?: number; foeHp?: number; cut?: number; statuses?: number[]; rounds?: number; repeated?: boolean; directHpPct?: number; prepare?: (ours: any[], foes: any[]) => void } = {}) {
  const h = createHero(403010, 1, 1, 1); h.jinnang_list = skills.length ? [silk(...skills)] : [];
  const modules: any = { hero: { heroes: [h], next_id: 2 }, formation: { pos: { '1': 1 } } };
  const player: any = { rid: 1, row: { rid: 1, lev: 190 }, name: 'Silk battle', get(k: string, init: () => any) { return modules[k] ??= init(); }, readValidated(k: string, validate: (value: unknown) => void) { validate(modules[k]); return modules[k]; }, markDirty() {} };
  const deps: any = WORLD_DEPS(data); deps.config.newbieProtection = { enabled: false }; deps.config.battle = { damageScale: 1, critRateBase: 0 };
  const ctx: any = { world: { deps }, session: { player, send() {} } }; ctx.session.world = ctx.world;
  const ours = ourUnits(ctx, player);
  const initialCrit = ours[0].critRateBonus;
  const foes = enemyUnitsFromBriefs(ctx, [{ base_id: 403010, lev: 1, star: 1, pos: 1, anger: 0 }], 1, 1000000, 1000);
  if (options.targetSkills?.length) {
    h.jinnang_list = [silk(...options.targetSkills)]; const target = ourUnits(ctx, player)[0];
    target.id = foes[0].id; foes[0] = target;
  }
  for (const [i, u] of [...ours, ...foes].entries()) {
    u.hp_max = 1000000; u.hp = i === 0 ? options.hp ?? 1000000 : options.foeHp ?? 1000000;
    u.atk = 1000; u.def = u.spellDef = 0; u.anger = 0; u.speed = i === 0 ? 200 : 100;
    u.critRateBonus = -10000; u.antiCritBonus = 0; u.combatAttrs = new Map(); u.dmgCut = i ? options.cut ?? 0 : 0;
    u.talents = battleTalentsOf(data, { base_id: 0 });
    if (options.repeated && i === 0) { u.talents.extraNormal = true; u.anger = 4; }
    for (const info of [u.normal_info, u.anger_info]) { info.rate = 10000; info.buffId = 0; info.pickCount = 1; info.pick = 'front'; info.healPct = 0; info.drainPct = 0; info.directHpPct = i === 0 ? options.directHpPct : undefined; }
  }
  for (const bid of options.statuses ?? []) foes[0].buffs.set(bid, { left: 20, duration: 20, src: ours[0], autoId: 1000 + bid });
  options.prepare?.(ours, foes);
  const rec: any = makeBattleRecord(ctx, player, { type: 1, stageId: 0, sceneId: 0, ourUnits: ours, foeUnits: foes, includeArtifacts: false, maxRounds: options.rounds ?? 6 });
  const hits = (round: number, group = 1) => rec.round_list[round - 1].skill_action_list.flatMap((a: any) => a.skill_play_list)
    .filter((p: any) => p.self_group === group && p.target_group !== group && p.skill_id !== 0)
    .flatMap((p: any) => p.target_change_effs.filter((e: any) => [2, 3].includes(e.key)).map((e: any) => e.val));
  return { rec, hits, ours, foes, initialCrit };
}

test('jinnang passive stats use live skills only and the highest observed rank per family across equipped silks', () => {
  const info = jinnangAttrOf(data, [silk(1011, 1022), { ...silk(1012, 1021), id: 101, pos: 12 }]);
  assert.equal(info.hpPer, 2000); assert.equal(info.dmgPer, 2000);
  const flat = jinnangAttrOf(data, [silk(1032, 1042), silk(1052, 1062)]).flat;
  assert.equal(flat['18'], 2000); assert.equal(flat['70'], 2000); assert.equal(flat['82'], 2000); assert.equal(flat['79'], 2000);
  const preview = { ...silk(), exattr: [{ type: 30, value: 1012 }] };
  assert.equal(jinnangAttrOf(data, [preview]).hpPer, 0);
  assert.equal(jinnangAttrOf(data, [{ ...silk(1012), base_id: 9030010 }]).hpPer, 0);
  const base = data.record<any>('hero_data', 'heroBase', 403010), h = createHero(403010, 1, 1, 1);
  const plain = heroAttrs(data, h, base); h.jinnang_list = [silk(1012)]; const trained = heroAttrs(data, h, base);
  assert.equal(trained.get(11), Math.round(plain.get(11)! * 1.4)); assert.equal(trained.get(13), Math.round(plain.get(13)! * .8));
});

test('jinnang opening damage and reduction expire after exactly two global rounds on either side', () => {
  const normal = fight([]), damage = fight([1082]), cut = fight([], { targetSkills: [1092] });
  for (const round of [1, 2, 3]) {
    assert.equal(damage.hits(round)[0], normal.hits(round)[0] * (round <= 2 ? 1.2 : 1));
    assert.equal(cut.hits(round)[0], normal.hits(round)[0] * (round <= 2 ? .8 : 1));
  }
});

test('jinnang low life damage, low life reduction and immunity bypass use current health and actual reduction', () => {
  const normal = fight([]).hits(1)[0];
  assert.equal(fight([1102], { hp: 400000 }).hits(1)[0], normal * 1.2);
  assert.equal(fight([1102], { hp: 600000 }).hits(1)[0], normal);
  assert.equal(fight([], { targetSkills: [1112], foeHp: 400000 }).hits(1)[0], normal * .8);
  assert.equal(fight([], { cut: .5 }).hits(1)[0], normal * .5);
  assert.equal(fight([1072], { cut: .5 }).hits(1)[0], normal * .6);
});

test('jinnang status damage counts five documented abnormal types once each and excludes confusion', () => {
  const normal = fight([]).hits(1)[0];
  assert.equal(fight([1122], { statuses: [201, 801, 101] }).hits(1)[0], normal * 1.6);
  assert.equal(fight([1122], { statuses: [1901] }).hits(1)[0], normal);
});

test('jinnang global round healing and capped damage or reduction stacks appear in the real wire ledger', () => {
  const healing = fight([1162], { hp: 500000, rounds: 2 });
  const plays = healing.rec.round_list[0].skill_action_list.flatMap((a: any) => a.skill_play_list);
  assert.ok(plays.some((p: any) => p.target_group === 1 && p.target_id === 1 && p.target_change_effs.some((e: any) => e.key === 5 && e.val === 200000)));
  const baseline = fight([], { rounds: 7 }), damage = fight([1242], { rounds: 7 }), cut = fight([], { targetSkills: [1222], rounds: 7 });
  for (const round of [1, 2, 6, 7]) {
    assert.equal(damage.hits(round)[0], Math.round(baseline.hits(round)[0] * (1 + .08 * Math.min(round - 1, 5))));
    assert.equal(cut.hits(round)[0], Math.round(baseline.hits(round)[0] * (1 - .08 * Math.min(round - 1, 5))));
  }
  assert.equal(jinnangAttrOf(data, [silk(1222)]).flat['85'], 3000);
});

test('jinnang repeat damage reduction affects only repeated normal or skill actions', () => {
  const baseline = fight([], { repeated: true }), protectedFight = fight([], { repeated: true, targetSkills: [1182] });
  assert.equal(protectedFight.hits(1)[0], baseline.hits(1)[0]);
  assert.equal(protectedFight.hits(1)[1], Math.round(baseline.hits(1)[1] * .7));
});

test('jinnang percent-life direct hits retain opening bonuses and repeat reduction after the base damage override', () => {
  const base = fight([], { repeated: true, directHpPct: 1 });
  const cut = fight([], { repeated: true, directHpPct: 1, targetSkills: [1092, 1182] });
  assert.deepEqual(base.hits(1), [-10000, -10000]);
  assert.deepEqual(cut.hits(1), [-8000, -5600]);
  assert.equal(fight([1082], { directHpPct: 1 }).hits(1)[0], -12000);
});

const cloneUnit = (unit: any, id: number, pos: number) => ({ ...unit, id, pos,
  buffs: new Map(), combatAttrs: new Map(unit.combatAttrs), talents: { ...unit.talents },
  normal_info: { ...unit.normal_info }, anger_info: { ...unit.anger_info } });
const playsOf = (rec: any, round: number) => rec.round_list[round - 1].skill_action_list.flatMap((a: any) => a.skill_play_list);
const directTo = (rec: any, round: number, group: number, id: number) => playsOf(rec, round)
  .filter((p: any) => p.target_group === group && p.target_id === id).flatMap((p: any) => p.target_change_effs)
  .filter((e: any) => [2, 3].includes(e.key)).map((e: any) => -e.val);

const ordinary = (...ids: number[]) => silkEffectsOf(data, ids.map(base_id => ({ base_id })));

test('ordinary silk effects load their actual descriptions, deduplicate instances and respect hero allowlists', () => {
  assert.equal(ordinary(9060060, 9060060).directThresholdPct, 50);
  assert.equal(ordinary(9060070).realmSharePct, 40);
  assert.equal(ordinary(9060085).allyReactivateChance, 25);
  assert.equal(ordinary(9060086).teamBarrierStepPct, 5);
  assert.equal(ordinary(9060086).wearerBarrierBonusPct, 50);
  assert.equal(silkEffectsOf(data, [{ base_id: 9060060 }], 105010).directThresholdPct, 0);
  assert.equal(silkEffectsOf(data, [{ base_id: 9060060 }], 105060).directThresholdPct, 50);
});

test('ordinary silk percentage attributes use the correct native keys and stack with recast skills once', () => {
  const effect = ordinary(9030010, 9030050, 9030060, 9030070, 9030080, 9040030, 9040070, 9040160, 9040200, 9040240, 9060030, 9060080);
  assert.deepEqual(effect.flat, { '18': 1700, '78': 2800, '77': 2800, '22': 3500, '23': 3500 });
  const combined = silkEffectsOf(data, [{ base_id: 9030010 }, { base_id: 9030010 }, { base_id: 9030060 }, silk(1032, 1252)]);
  assert.equal(combined.flat['18'], 2500); assert.equal(combined.flat['77'], -2200);
});

test('ordinary silk level growth uses hero level boundaries and both physical and spell defense', () => {
  for (const [level, attack, hp, defense] of [[70,300,2000,100], [100,300,2000,100], [101,309,2060,103], [160,840,5600,280]]) {
    const list = [9030020,9030030,9030040].map(base_id => ({ base_id }));
    assert.deepEqual(silkEffectsOf(data, list, 105010, level).flat, { '13': attack, '11': hp, '29': defense, '30': defense });
    const orange = silkEffectsOf(data, [9040090,9040110,9040150].map(base_id => ({ base_id })), 105010, level);
    assert.deepEqual(orange.flat, { '13': attack * 3, '11': hp * 3, '29': defense * 3, '30': defense * 3 });
  }
});

test('ordinary silk growth enters final hero attributes with the same base-id and level context as combat', () => {
  const hero = createHero(105010, 1, 101, 1), base = data.record<any>('hero_data', 'heroBase', hero.base_id);
  const plain = heroAttrs(data, hero, base);
  hero.jinnang_list = [9030020,9030030,9030040].map((base_id, i) => ({ id: i + 100, base_id, pos: i + 1, exattr: [] }));
  const trained = heroAttrs(data, hero, base);
  for (const [key, delta] of [[13,309], [11,2060], [29,103], [30,103]]) assert.equal(trained.get(key), plain.get(key)! + delta);
  assert.equal(jinnangAttrOf(data, hero.jinnang_list, hero).flat['13'], 309);
});

test('ordinary silk base anger stacks distinct items, respects hero restrictions and reaches initial battle anger', () => {
  assert.equal(ordinary(9040080,9060050).flat['83'], 3);
  assert.equal(silkEffectsOf(data, [{ base_id: 9060090 }], 105010).flat['83'], undefined);
  assert.equal(silkEffectsOf(data, [{ base_id: 9060090 }], 305130).flat['83'], 1);
  const hero = createHero(105010, 1, 100, 6);
  const modules: any = { hero: { heroes: [hero], next_id: 2 }, formation: { pos: { '1': 1 } } };
  const player: any = { rid: 1, row: { lev: 190 }, get(k: string, init: () => any) { return modules[k] ??= init(); }, readValidated(k: string, validate: (value: unknown) => void) { validate(modules[k]); return modules[k]; } };
  const ctx: any = { world: { deps: WORLD_DEPS(data) } };
  const plain = ourUnits(ctx, player)[0];
  hero.jinnang_list = [9040080,9060050].map((base_id, i) => ({ id: i + 100, base_id, pos: i + 1, exattr: [] }));
  const trained = ourUnits(ctx, player)[0];
  assert.equal(trained.anger, plain.anger + 3); assert.equal(trained.combatAttrs?.get(83), (plain.combatAttrs?.get(83) ?? 0) + 3);
});

test('ordinary silk attack status bonuses match every configured state and divide by maximum targets', () => {
  for (const [item, bid] of [[9040010,601], [9040120,101], [9040130,501], [9040170,801], [9040210,201], [9050080,801]]) {
    const grants = (scope: number) => Array.from({ length: 32 }, (_, i) => {
      const result = fight([], { rounds: 1, prepare(ours) {
        ours[0].id = 100 + i; ours[0].anger = 4; ours[0].silk = ordinary(item);
        Object.assign(ours[0].anger_info, { buffId: bid, buffChance: 0, scope, pickCount: 1, buffRounds: 2 });
      } });
      return result.rec.round_list[0].buff_action_list.some((a: any) => a.buff_play_list.some((p: any) => p.buff_id === bid && p.action_type === 1));
    }).filter(Boolean).length;
    const single = grants(1), area = grants(6);
    assert.ok(single > 0 && single < 32, `${item} must use its actual probability`);
    assert.ok(single > area, `${item} area probability must still use six maximum targets with one survivor`);
  }
});

test('ordinary silk control resistance affects only paralysis silence and stun, alongside advanced status resistance', () => {
  for (const bid of [101,501,601,1901,801,201]) {
    assert.ok(data.record('skill_buff_data', 'buffData', bid), 'Fixture must use an actual configured status');
    const count = (resist: boolean, advanced = 20) => Array.from({ length: 32 }, (_, i) => {
      const result = fight([], { rounds: 1, prepare(ours, foes) {
        ours[0].id = 100 + i; ours[0].anger = 4;
        Object.assign(ours[0].anger_info, { buffId: bid, buffChance: 100, scope: 1, buffRounds: 2 });
        foes[0].silk = { ...ordinary(...(resist ? [9040190] : [])), resistStatusPct: advanced };
      } });
      return result.rec.round_list[0].buff_action_list.some((a: any) => a.buff_play_list.some((p: any) => p.buff_id === bid && p.action_type === 1));
    }).filter(Boolean).length;
    assert.equal(count(false, 0), 32);
    const resistant = count(true);
    assert.ok(resistant < 32 && resistant > 0);
    if ([101,501,601].includes(bid)) assert.ok(resistant < count(false), '35 extra control resistance must add to advanced resistance');
    else assert.equal(resistant, count(false), 'Ordinary control resistance must not affect confusion fire or poison');
  }
});

test('ordinary silk reflection adds percentage points and remains indirect without another on-hit reaction', () => {
  const run = (equipped: boolean, shelter: boolean) => fight([], { rounds: 1, prepare(ours, foes) {
    if (shelter) ours[0].silk = silkEffectsOf(data, [silk(1282)]);
    foes[0].silk = equipped ? ordinary(9040020) : ordinary(); foes[0].talents.reflectPct = 20;
    foes[0].buffs.set(101, { src: ours[0], left: 2, duration: 2, autoId: 500 });
  } });
  assert.equal(run(false, false).rec.our_hp_left[1], 999800);
  assert.equal(run(true, false).rec.our_hp_left[1], 999500);
  assert.equal(run(true, true).rec.our_hp_left[1], 999650);
});

test('ordinary silk anger is granted per direct kill but excludes post-attack indirect kills', () => {
  const run = (indirect: boolean, area: boolean) => fight([], { rounds: 1, prepare(ours, foes) {
    ours[0].silk = ordinary(9040040); ours[0].anger = indirect ? 4 : 0;
    foes[0].hp = indirect ? 2000 : 500;
    if (area) { foes.push(cloneUnit(foes[0], 90001, 2)); ours[0].normal_info.scope = 6; }
    if (indirect) ours[0].anger_info.additionalHpPct = 20;
  } });
  const single = run(false, false), area = run(false, true), indirect = run(true, false);
  assert.equal(single.ours[0].anger, 3); assert.equal(area.ours[0].anger, 4); assert.equal(indirect.ours[0].anger, 0);
  assert.equal(single.ours[0].angerAdded, 1); assert.equal(area.ours[0].angerAdded, 2); assert.equal(indirect.ours[0].angerAdded, 0);
});

test('ordinary silk healing combines skill attributes with one pre-cast lowest target and grants the actual twelve-percent shield', () => {
  const run = (skill: boolean) => fight([], { rounds: 1, prepare(ours, foes) {
    ours[0].hp = 500000; ours[0].anger = skill ? 4 : 0; ours[0].silk = ordinary(9040060,9040140);
    ours[0].combatAttrs = new Map(Object.entries(ours[0].silk.flat).map(([k,v]) => [+k,v]));
    for (const info of [ours[0].normal_info,ours[0].anger_info]) Object.assign(info, { isHeal: true, healTarget: 'all', healRate: 10000 });
    for (const id of [2,3]) { const ally = cloneUnit(ours[0], id, id); ally.hp = 300000; ally.silk = ordinary();
      ally.buffs.set(101, { src: foes[0], left: 2, duration: 2, autoId: 500 + id }); ours.push(ally); }
  } });
  const heals = (r: any) => playsOf(r.rec, 1).filter((p: any) => p.self_group === 1 && p.self_id === 1 && p.skill_id > 0)
    .map((p: any) => [p.target_id, p.target_change_effs.find((e: any) => e.key === 5)?.val]);
  assert.deepEqual(heals(run(true)), [[1,1250],[2,1800],[3,1250]]);
  assert.deepEqual(heals(run(false)), [[1,1000],[2,1000],[3,1000]]);
  assert.deepEqual(directTo(run(true).rec, 1, 1, 1), [880]);
  assert.deepEqual(directTo(run(false).rec, 1, 1, 1), [1000]);
});

test('ordinary silk drain adds eighteen percentage points only to an existing skill drain', () => {
  const heals = (skill: boolean, drain: number, equipped = true) => {
    const r = fight([], { hp: 500000, rounds: 1, prepare(ours) {
      ours[0].anger = skill ? 4 : 0; ours[0].silk = equipped ? ordinary(9040050) : ordinary();
      for (const info of [ours[0].normal_info,ours[0].anger_info]) Object.assign(info, { drainRate: drain, drainTarget: 'self' });
    } });
    return playsOf(r.rec, 1).filter((p: any) => p.self_group === 1 && p.target_group === 1)
      .flatMap((p: any) => p.target_change_effs).filter((e: any) => e.key === 5).map((e: any) => e.val);
  };
  assert.deepEqual(heals(true,3000), [480]); assert.deepEqual(heals(true,3000,false), [300]);
  assert.deepEqual(heals(false,3000), [300]); assert.deepEqual(heals(true,0), []);
});

test('ordinary poison enhancement uses maximum targets, extends new poison and drains only its actual ticks', () => {
  const run = (scope: number) => fight([], { hp: 500000, rounds: 2, prepare(ours) {
    ours[0].anger = 4; ours[0].silk = ordinary(9040230,9050130,9040180);
    Object.assign(ours[0].anger_info, { buffId: 201, buffChance: 100, buffRounds: 2, scope });
  } });
  for (const [scope, loss, gain] of [[1,1600,160], [6,1100,110]]) {
    const r = run(scope), buffs = r.rec.round_list.flatMap((round: any) => round.buff_action_list.flatMap((a: any) => a.buff_play_list));
    assert.ok(buffs.some((p: any) => p.buff_id === 201 && p.action_type === 1 && p.duration === 3 && p.duration_left === 3));
    const ticks = buffs.filter((p: any) => p.buff_id === 201 && p.action_type === 2)
      .flatMap((p: any) => p.target_change_effs).filter((e: any) => e.key === 27).map((e: any) => e.val);
    assert.deepEqual(ticks, [-loss,-loss]);
    const healed = r.rec.round_list.flatMap((round: any) => round.skill_action_list.flatMap((a: any) => a.skill_play_list))
      .filter((p: any) => !p.skill_id && p.self_group === 1 && p.target_id === 1)
      .flatMap((p: any) => p.target_change_effs).filter((e: any) => e.key === 5 && e.val > 0).map((e: any) => e.val);
    assert.deepEqual(healed, [gain,gain]);
  }
});

test('ordinary poison enhancement multiplies awakened poison power and does not rewrite an existing poison', () => {
  const fresh = fight([], { rounds: 1, prepare(ours) {
    ours[0].anger = 4; ours[0].silk = ordinary(9040230); ours[0].talents.dotPowerPct = 200;
    Object.assign(ours[0].anger_info, { buffId: 201, buffChance: 100, buffRounds: 2, scope: 1 });
  } });
  const old = fight([], { rounds: 1, prepare(ours, foes) {
    ours[0].silk = ordinary(9040230);
    foes[0].buffs.set(201, { src: ours[0], value: 200, duration: 2, left: 2, autoId: 500 });
  } });
  const loss = (r: any) => r.rec.round_list[0].buff_action_list.flatMap((a: any) => a.buff_play_list)
    .flatMap((p: any) => p.target_change_effs).filter((e: any) => e.key === 27).map((e: any) => e.val);
  assert.deepEqual(loss(fresh), [-3200]); assert.deepEqual(loss(old), [-2000]);
});

test('ordinary fire duration and poison or fire reduction preserve real durations and combine with talent reduction', () => {
  for (const [bid, extension, expected] of [[801,9050070,90], [201,9050130,450]]) {
    const r = fight([], { rounds: 1, prepare(ours, foes) {
      ours[0].anger = 4; ours[0].silk = ordinary(extension);
      foes[0].silk = ordinary(9060040); foes[0].talents.dotDamageCutPct = 20;
      Object.assign(ours[0].anger_info, { buffId: bid, buffChance: 100, buffRounds: 2, scope: 1 });
    } });
    const buffs = r.rec.round_list[0].buff_action_list.flatMap((a: any) => a.buff_play_list);
    assert.ok(buffs.some((p: any) => p.buff_id === bid && p.action_type === 1 && p.duration === 3));
    assert.ok(buffs.some((p: any) => p.buff_id === bid && p.target_change_effs.some((e: any) => e.key === 27 && e.val === -expected)));
  }
});

test('ordinary poison drain respects overheal limits and never revives a dead poison owner', () => {
  const r = fight([], { hp: 999990, rounds: 1, prepare(ours, foes) {
    ours[0].anger = 4; ours[0].silk = ordinary(9040180);
    Object.assign(ours[0].anger_info, { buffId: 201, buffChance: 100, buffRounds: 2, scope: 1 });
  } });
  assert.equal(r.ours[0].healed, 10);
  const dead = fight([], { hp: 0, rounds: 1, prepare(ours, foes) {
    ours[0].silk = ordinary(9040180);
    const ally = cloneUnit(ours[0], 2, 2); ally.hp = 1000000; ally.silk = ordinary(); ours.push(ally);
    foes[0].buffs.set(201, { src: ours[0], left: 2, duration: 2, autoId: 500 });
  } });
  assert.equal(dead.rec.our_hp_left[1], 0); assert.equal(dead.ours[0].healed, 0);
});

test('real burn descriptions establish twenty-percent base ticks and extended poison expires after exactly three ticks', () => {
  for (const id of [3040102,3040302,3050202,3050802,3050902,3051602])
    assert.match(data.record<any>('skill_data','skillData',id).desc, /【燃烧】[^<]*攻击(?:力)?20%/);
  const r = fight([], { rounds: 4, prepare(ours) {
    ours[0].anger = 4; ours[0].challenge = { normalAngerCut: 2 }; ours[0].silk = ordinary(9050130);
    Object.assign(ours[0].anger_info, { buffId: 201, buffChance: 100, buffRounds: 2, scope: 1 });
  } });
  const ticks = r.rec.round_list.map((round: any) => round.buff_action_list.flatMap((a: any) => a.buff_play_list)
    .filter((p: any) => p.buff_id === 201 && p.target_change_effs.some((e: any) => e.key === 27)).length);
  assert.deepEqual(ticks, [1,1,1,0]);
  assert.equal(r.foes[0].buffs.has(201), false);
});

test('ordinary charged silk requires seven anger, consumes all natural anger and scales direct damage without charging repeats', () => {
  const run = (anger: number, percentLife = false, repeat = false) => fight([], { rounds: 1, directHpPct: percentLife ? 1 : undefined, prepare(ours) {
    ours[0].silk = ordinary(9050010); ours[0].anger = anger;
    ours[0].talents.freeSkillChance = 100; ours[0].talents.tacticsLowAngerSkillPenalty = 10;
    if (repeat) ours[0].talents.repeatSkill = { chance: 100, rate: 100, onKill: false, noTraits: true, isMagic: false };
  } });
  const six = run(6), seven = run(7), eight = run(8);
  assert.equal(playsOf(six.rec,1).find((p: any) => p.self_group === 1 && p.skill_id > 0).skill_id, six.ours[0].normal_skill);
  assert.equal(six.ours[0].anger, 8); assert.equal(seven.ours[0].anger, 0); assert.equal(eight.ours[0].anger, 0);
  assert.deepEqual(seven.hits(1), [-1450]); assert.deepEqual(eight.hits(1), [-1600]);
  assert.deepEqual(run(7,true).hits(1), [-14500]);
  assert.deepEqual(run(8,false,true).hits(1), [-1600,-1000]);
});

test('ordinary normal critical silk overrides anti-critical chance but does not force skill criticals', () => {
  for (const skill of [false,true]) {
    const r = fight([], { rounds: 1, prepare(ours, foes) {
      ours[0].silk = ordinary(9050050); ours[0].anger = skill ? 4 : 0; foes[0].antiCritBonus = 100000;
    } });
    const effects = playsOf(r.rec,1).filter((p: any) => p.self_group === 1 && p.skill_id > 0).flatMap((p: any) => p.target_change_effs);
    assert.equal(effects.some((e: any) => e.key === 3), !skill);
    assert.equal(effects.some((e: any) => e.key === 2), skill);
  }
});

test('ordinary lowest-life priority changes single and row anchors without selecting a corpse or exiled target', () => {
  for (const scope of [1,2,5]) {
    const r = fight([], { rounds: 1, prepare(ours, foes) {
      ours[0].silk = ordinary(9050160); ours[0].normal_info.scope = scope; ours[0].normal_info.pickBy = 'topAtk';
      const low = cloneUnit(foes[0],90001,5); low.hp = 100000; foes.push(low);
      const dead = cloneUnit(foes[0],90002,3); dead.hp = 0; foes.push(dead);
      const exile = cloneUnit(foes[0],90003,6); exile.hp = 1; exile.buffs.set(1331,{src:ours[0],left:2,duration:2,autoId:500}); foes.push(exile);
    } });
    assert.deepEqual(playsOf(r.rec,1).filter((p: any) => p.self_group === 1 && p.skill_id > 0).map((p: any) => p.target_id), [90001]);
  }
});

test('ordinary surplus damage adds to the base nine percent and uses the simultaneous attack snapshot', () => {
  const r = fight([], { rounds: 1, prepare(ours, foes) {
    ours[0].silk = ordinary(9050180); ours[0].combatAttrs = new Map([[22,900]]); ours[0].normal_info.scope = 6;
    for (const id of [2,3]) { const ally = cloneUnit(ours[0],id,id); ally.silk = ordinary(); ally.combatAttrs = new Map(); ours.push(ally); }
    foes[0].hp = 500; foes.push(cloneUnit(foes[0],90001,2)); foes[1].hp = 1000000;
  } });
  const hits = playsOf(r.rec,1).filter((p: any) => p.self_group === 1 && p.self_id === 1 && p.skill_id > 0)
    .map((p: any) => [p.target_id,p.target_change_effs.find((e: any) => e.key === 2)?.val]);
  assert.deepEqual(hits, [[90000,-500],[90001,-1135]]);
});

test('ordinary surplus reduction and normal damage attributes also apply to percent-life direct hits', () => {
  const r = fight([], { rounds: 1, directHpPct: 1, prepare(ours, foes) {
    ours[0].combatAttrs.set(22,500);
    foes[0].silk = ordinary(9050190); foes[0].combatAttrs.set(23,900);
    for (const id of [90001,90002]) { const ally = cloneUnit(foes[0],id,id-89999); ally.silk = ordinary(); ally.combatAttrs = new Map(); foes.push(ally); }
  } });
  assert.deepEqual(r.hits(1), [-8610]);
});

test('ordinary lowest-three healing adds only to the three pre-cast lowest eligible targets', () => {
  const r = fight([], { rounds: 1, prepare(ours, foes) {
    ours[0].hp = 500000; ours[0].anger = 4; ours[0].silk = ordinary(9040060,9040140,9050020);
    ours[0].combatAttrs = new Map(Object.entries(ours[0].silk.flat).map(([k,v])=>[+k,v]));
    Object.assign(ours[0].anger_info,{isHeal:true,healTarget:'all',healRate:10000});
    for (const id of [2,3,4]) { const ally=cloneUnit(ours[0],id,id); ally.hp=(id-1)*100000; ally.silk=ordinary();
      ally.buffs.set(101,{src:foes[0],left:2,duration:2,autoId:500+id}); ours.push(ally); }
  } });
  assert.deepEqual(playsOf(r.rec,1).filter((p:any)=>p.self_group===1&&p.self_id===1&&p.skill_id>0)
    .map((p:any)=>[p.target_id,p.target_change_effs.find((e:any)=>e.key===5)?.val]), [[1,1250],[2,2120],[3,1570],[4,1570]]);
});

test('ordinary opening control shield lasts the entire first round and excludes confusion and poison', () => {
  for (const bid of [101,501,601,1901,201]) {
    const r = fight([], { rounds: 2, prepare(ours, foes) {
      foes[0].silk=ordinary(9050090);
      for (const info of [ours[0].normal_info,ours[0].anger_info]) Object.assign(info,{buffId:bid,buffChance:100,buffRounds:2});
    } });
    const grants=(round:number)=>r.rec.round_list[round-1].buff_action_list.flatMap((a:any)=>a.buff_play_list)
      .filter((p:any)=>p.buff_id===bid&&p.action_type===1);
    assert.equal(grants(1).length,[101,501,601].includes(bid)?0:1);
    assert.equal(grants(2).length,1);
    assert.ok(r.rec.round_list[0].buff_action_list.flatMap((a:any)=>a.buff_play_list).some((p:any)=>p.buff_id===10501&&p.action_type===0));
  }
});

test('ordinary invincibility removal is after the hit and preserves unremovable or life-draining shields', () => {
  for (const bid of [701,10201,703]) {
    const r=fight([], {rounds:2,prepare(ours,foes){
      ours[0].silk=ordinary(9050030); foes[0].invincible=true;
      foes[0].buffs.set(bid,{src:foes[0],left:20,duration:20,autoId:500});
    }});
    assert.ok(r.hits(1).every((n:number)=>n===0)); assert.ok(r.hits(2).every((n:number)=>n===(bid===701?-1000:0)));
    const clears=r.rec.round_list[0].buff_action_list.flatMap((a:any)=>a.buff_play_list).filter((p:any)=>p.buff_id===bid&&p.action_type===0);
    assert.equal(clears.length,bid===701?1:0);
  }
});

test('ordinary invincibility removal retains the maximum target denominator and protects the first indirect hit', () => {
  const results=(scope:number)=>Array.from({length:24},(_,i)=>{
    const r=fight([], {rounds:1,prepare(ours,foes){
      ours[0].id=100+i; ours[0].anger=4; ours[0].silk=ordinary(9050030);
      ours[0].anger_info.scope=scope; ours[0].anger_info.additionalHpPct=20;
      foes[0].invincible=true; foes[0].buffs.set(701,{src:foes[0],left:20,duration:20,autoId:500});
    }});
    assert.equal(r.rec.foe_hp_left[90000],1000000);
    return r.rec.round_list[0].buff_action_list.some((a:any)=>a.buff_play_list.some((p:any)=>p.buff_id===701&&p.action_type===0));
  });
  assert.ok(results(1).every(Boolean)); const area=results(6); assert.ok(area.some(Boolean)&&area.some(n=>!n));
});

test('ordinary nonlethal sharing selects the two highest current HP allies, preserves integer damage and excludes lethal hits', () => {
  const run=(hp:number)=>fight([], {rounds:1,prepare(ours,foes){
    ours[0].atk=1001; foes[0].hp=hp; foes[0].silk=ordinary(9050060);
    for(const [i,life]of[900000,800000,700000].entries()) {const u=cloneUnit(foes[0],90001+i,i+2);u.hp=life;u.silk=ordinary();
      u.buffs.set(101,{src:ours[0],duration:2,left:2,autoId:500+i});foes.push(u);}
  }});
  const shared=run(1000000); assert.deepEqual(shared.hits(1),[-0]);
  assert.equal(shared.rec.foe_hp_left[90000],1000000);assert.equal(shared.rec.foe_hp_left[90001],899499);
  assert.equal(shared.rec.foe_hp_left[90002],799500);assert.equal(shared.rec.foe_hp_left[90003],700000);
  assert.equal(shared.ours[0].dealt,1001);
  const lethal=run(1001);assert.deepEqual(lethal.hits(1),[-1001]);assert.equal(lethal.rec.foe_hp_left[90001],900000);
});

test('ordinary shared indirect damage bypasses barriers, honors shelter, and scales with attacking share reduction', () => {
  const r=fight([], {rounds:1,prepare(ours,foes){
    ours[0].silk=ordinary(9060010);foes[0].silk=ordinary(9050060);
    for(const [i,life]of[900000,800000].entries()){const u=cloneUnit(foes[0],90001+i,i+2);u.hp=life;u.silk=ordinary();
      if(i===0){u.silk.indirectCutPct=30;u.openingShieldPct=50;}foes.push(u);}
  }});
  assert.deepEqual(r.hits(1),[-500]);assert.equal(r.rec.foe_hp_left[90001],899825);
  assert.equal(r.rec.foe_hp_left[90002],799750);assert.equal(r.foes[1].shield,500000);
  assert.equal(r.ours[0].dealt,925);
});

test('ordinary share reduction halves guardian transfers and linked transfers without reducing the original linked hit', () => {
  for(const link of[false,true]) {
    const r=fight([], {rounds:1,prepare(ours,foes){
      ours[0].silk=ordinary(9060010);const u=cloneUnit(foes[0],90001,2);u.silk=ordinary();
      if(link){u.talents.linkSharePct=40;u.buffs.set(1701,{src:u,duration:2,left:2,autoId:500});}
      else u.silk=ordinary(9060070);foes.push(u);
    }});
    assert.deepEqual(r.hits(1),[link?-1000:-800]); assert.equal(r.rec.foe_hp_left[90001],999800);
  }
});

test('ordinary shield enhancement divides thirty-six points over actual eligible recipients', () => {
  for(const count of[1,3]) {
    const r=fight([], {rounds:1,prepare(ours,foes){
      ours[0].anger=4;ours[0].silk=ordinary(9040100);ours[0].anger_info.allyDmgCut={pct:20,rounds:2,target:'all'};
      for(let id=2;id<=count;id++){const u=cloneUnit(ours[0],id,id);u.silk=ordinary();u.anger=0;
        u.buffs.set(101,{src:foes[0],duration:2,left:2,autoId:500+id});ours.push(u);}
    }});
    assert.deepEqual(directTo(r.rec,1,1,1),[count===1?440:680]);
    assert.equal(r.ours[0].buffs.get(304).value,20+36/count);
  }
});

test('ordinary anger reduction stacks with skill effects but follows single and row configuration rather than survivor count', () => {
  for(const [scope,item,expected]of[[1,9040220,3],[6,9040220,2],[2,9050040,3],[1,9050040,2]]) {
    const r=fight([], {rounds:1,prepare(ours,foes){ours[0].silk=ordinary(item);ours[0].normal_info.scope=scope;
      ours[0].normal_info.targetAngerDown=2;foes[0].anger=4;}});
    assert.ok(playsOf(r.rec,1).some((p:any)=>p.self_group===1&&p.target_group===2&&p.target_change_effs.some((e:any)=>e.key===4&&e.val===-expected)));
  }
  const immune=fight([], {rounds:1,prepare(ours,foes){ours[0].silk=ordinary(9040220);foes[0].anger=4;foes[0].talents.angerImmune=true;}});
  assert.equal(playsOf(immune.rec,1).some((p:any)=>p.self_group===1&&p.target_group===2&&p.target_change_effs.some((e:any)=>e.key===4&&e.val<0)),false);
});

test('ordinary skill-kill theft transfers all remaining anger, stacks kill anger and excludes normal or indirect kills', () => {
  const run=(skill:boolean,indirect:boolean)=>fight([], {rounds:1,prepare(ours,foes){
    ours[0].anger=skill?4:0;ours[0].silk=ordinary(9060020,9040040);foes[0].hp=indirect?2000:500;
    foes[0].anger=7;foes[0].talents.angerImmune=true;
    if(indirect)ours[0].anger_info.additionalHpPct=20;
  }});
  const skill=run(true,false);assert.equal(skill.ours[0].anger,8);assert.equal(skill.foes[0].anger,0);
  assert.ok(playsOf(skill.rec,1).some((p:any)=>p.target_group===2&&p.target_change_effs.some((e:any)=>e.key===4&&e.val===-7)));
  assert.equal(run(false,false).ours[0].anger,3);assert.equal(run(true,true).ours[0].anger,0);
});

test('ordinary kill pursuit is one physical 175-percent skill without anger cost or recursive kill traits', () => {
  for(const hp of[1000000,1000]) {
    const r=fight([], {rounds:1,prepare(ours,foes){
      ours[0].silk=ordinary(9050170,9040040,9060020);foes[0].hp=500;
      for(const id of[90001,90002]){const u=cloneUnit(foes[0],id,id-89999);u.hp=hp;u.anger=7;foes.push(u);}
    }});
    const casts=r.rec.round_list[0].skill_action_list.filter((a:any)=>a.skill_play_list.some((p:any)=>p.self_group===1&&p.skill_id>0));
    assert.equal(casts.length,2);assert.equal(r.ours[0].anger,3);
    assert.ok(casts[1].skill_play_list.some((p:any)=>[90001,90002].includes(p.target_id)&&p.target_change_effs.some((e:any)=>e.key===2&&e.val===-Math.min(1750,hp))),JSON.stringify(casts[1]));
  }
});

test('ordinary poison healing prohibition lasts with its poison and expires before later healing', () => {
  const r=fight([], {rounds:2,prepare(ours,foes){
    ours[0].anger=4;ours[0].silk=ordinary(9050110);ours[0].challenge={normalAngerCut:2};
    Object.assign(ours[0].anger_info,{buffId:201,buffChance:100,buffRounds:1,scope:1});foes[0].hp=500000;
    const healer=cloneUnit(foes[0],90001,2);healer.hp=600000;healer.anger=4;healer.speed=50;healer.talents.skillAnger=4;
    Object.assign(healer.anger_info,{isHeal:true,healTarget:'all',healRate:10000});foes.push(healer);
  }});
  const heals=(round:number)=>playsOf(r.rec,round).filter((p:any)=>p.self_group===2&&p.self_id===90001&&p.target_id===90000)
    .flatMap((p:any)=>p.target_change_effs).filter((e:any)=>e.key===5).map((e:any)=>e.val);
  assert.deepEqual(heals(1),[]);assert.deepEqual(heals(2),[1000]);
});

test('ordinary burning prohibition blocks both ally invincibility paths and ends when burning expires', () => {
  for(const drain of[false,true]) {
    const r=fight([], {rounds:2,prepare(ours,foes){
      ours[0].anger=4;ours[0].silk=ordinary(9050100);ours[0].challenge={normalAngerCut:2};
      Object.assign(ours[0].anger_info,{buffId:801,buffChance:100,buffRounds:1,scope:1});
      const support=cloneUnit(foes[0],90001,2);support.anger=4;support.speed=50;support.talents.skillAnger=4;
      if(drain)support.talents.invincibleDrainAllies=1;else support.talents.invincibleAllyRounds=2;foes.push(support);
    }});
    const bid=drain?703:702;
    const grants=(round:number)=>r.rec.round_list[round-1].buff_action_list.flatMap((a:any)=>a.buff_play_list)
      .filter((p:any)=>p.buff_id===bid&&p.target_id===90000&&p.action_type===1).length;
    assert.equal(grants(1),0);assert.equal(grants(2),1);
  }
});

test('ordinary all-damage drain follows the full description, uses actual HP loss and settles once before retaliation', () => {
  assert.equal(ordinary(9050120,9050120).damageDrainPct,18);
  const run=(hp:number,shield=0)=>fight([], {hp:500000,rounds:1,prepare(ours,foes){
    ours[0].silk=ordinary(9050120);foes[0].hp=hp;if(shield)foes[0].openingShieldPct=shield;
  }});
  for(const [hp,shield,expected]of[[1000000,0,180],[500,0,90],[1000000,1,0]]) {
    const r=run(hp,shield);assert.equal(r.ours[0].healed,expected);
    const actions=r.rec.round_list[0].skill_action_list;
    const heal=actions.find((a:any)=>a.skill_play_list.some((p:any)=>p.self_group===1&&p.target_group===1&&p.target_change_effs.some((e:any)=>e.key===5&&e.val>0)));
    if(expected){assert.ok(heal);assert.equal(heal.skill_play_list[0].target_change_effs.find((e:any)=>e.key===5).val,expected);}
    if(hp===1000000&&!shield)assert.ok(heal.order<actions.find((a:any)=>a.skill_play_list.some((p:any)=>p.self_group===2&&p.skill_id>0)).order);
  }
});

test('ordinary all-damage drain adds to existing skill drain without repeating either settlement', () => {
  const r=fight([], {hp:500000,rounds:1,prepare(ours){ours[0].anger=4;ours[0].silk=ordinary(9050120,9040050);
    ours[0].anger_info.drainRate=3000;ours[0].anger_info.drainTarget='self';}});
  assert.equal(r.ours[0].healed,660);
  assert.deepEqual(playsOf(r.rec,1).filter((p:any)=>p.self_group===1&&p.target_group===1).flatMap((p:any)=>p.target_change_effs)
    .filter((e:any)=>e.key===5&&e.val>0).map((e:any)=>e.val),[480,180]);
});

test('ordinary all-damage drain counts post-attack indirect HP once, caps overkill and excludes invincible or zero-HP targets', () => {
  for(const [hp,invincible,expected]of[[1000000,false,3780],[2000,false,360],[1000000,true,0],[0,false,0]]) {
    const r=fight([], {hp:500000,rounds:1,prepare(ours,foes){ours[0].anger=4;ours[0].silk=ordinary(9050120);
      ours[0].anger_info.additionalHpPct=2;foes[0].hp=hp;
      if(invincible){foes[0].invincible=true;foes[0].buffs.set(701,{src:foes[0],duration:20,left:20,autoId:900});}
    }});
    assert.equal(r.ours[0].healed,expected);
  }
});

test('ordinary all-damage drain includes poison and fire ticks and stacks poison-specific drain independently', () => {
  for(const [bid,expected]of[[201,460],[801,216]]) {
    const r=fight([], {hp:500000,rounds:1,prepare(ours){ours[0].anger=4;ours[0].silk=ordinary(9050120,9040180);
      Object.assign(ours[0].anger_info,{buffId:bid,buffChance:100,buffRounds:1});}});
    assert.equal(r.ours[0].healed,expected);
    const round=r.rec.round_list[0],dot=round.buff_action_list.find((a:any)=>a.buff_play_list.some((p:any)=>p.buff_id===bid&&p.action_type===2));
    assert.ok(round.skill_action_list.some((a:any)=>a.order>dot.order&&a.skill_play_list.some((p:any)=>p.self_group===1&&p.target_group===1&&p.target_change_effs.some((e:any)=>e.key===5&&e.val===(bid===201?180:36)))));
  }
});

test('ordinary all-damage drain includes reflected enemy HP damage but never creates an on-hit reaction loop', () => {
  const r=fight([], {hp:500000,rounds:1,prepare(ours){ours[0].silk=ordinary(9050120,9040020);ours[0].talents.reflectPct=20;}});
  assert.equal(r.ours[0].dealt,1500);assert.equal(r.ours[0].healed,270);
  assert.deepEqual(playsOf(r.rec,1).filter((p:any)=>p.self_group===1&&p.target_group===1).flatMap((p:any)=>p.target_change_effs)
    .filter((e:any)=>e.key===5&&e.val>0).map((e:any)=>e.val),[180,90]);
});

test('ordinary all-damage drain excludes no-trait guardian transfers but counts ordinary indirect redirects once', () => {
  for(const redirect of[false,true]) {
    const r=fight([], {hp:500000,rounds:1,prepare(ours,foes){ours[0].silk=ordinary(9050120);
      if(redirect)foes[0].silk=ordinary(9050060);
      const ally=cloneUnit(foes[0],90001,2);ally.silk=redirect?ordinary():ordinary(9060070);
      ally.buffs.set(101,{src:ours[0],left:20,duration:20,autoId:100});foes.push(ally);
    }});
    assert.equal(r.ours[0].healed,redirect?180:108);assert.equal(r.ours[0].dealt,1000);
  }
});

test('ordinary all-damage drain excludes no-trait kill pursuits and normal repeats but keeps trait-enabled repeats', () => {
  const pursuit=fight([], {hp:500000,rounds:1,prepare(ours,foes){ours[0].silk=ordinary(9050120,9050170);foes[0].hp=500;
    const ally=cloneUnit(foes[0],90001,2);ally.hp=1000;foes.push(ally);}});
  assert.equal(pursuit.ours[0].dealt,1500);assert.equal(pursuit.ours[0].healed,90);
  for(const noTraits of[false,true]) {
    const r=fight([], {hp:500000,rounds:1,prepare(ours){ours[0].silk=ordinary(9050120);ours[0].anger=4;
      ours[0].anger_info.extraNormal=true;ours[0].anger_info.extraNormalNoTraits=noTraits;}});
    assert.equal(r.ours[0].dealt,2000);assert.equal(r.ours[0].healed,noTraits?180:360);
  }
});

test('ordinary all-damage drain discards blocked or overhealed credit instead of saving it for a later turn', () => {
  const full=fight([], {rounds:2,prepare(ours){ours[0].silk=ordinary(9050120);}});
  assert.equal(full.ours[0].healed,180);
  const blocked=fight([], {hp:500000,rounds:2,prepare(ours,foes){ours[0].silk=ordinary(9050120);
    ours[0].buffs.set(201,{src:foes[0],left:1,duration:1,autoId:900,silkHealBlock:true});}});
  assert.equal(blocked.ours[0].healed,180);
  assert.equal(playsOf(blocked.rec,1).some((p:any)=>p.target_group===1&&p.target_change_effs.some((e:any)=>e.key===5&&e.val>0)),false);
});

test('ordinary all-damage drain never revives a dead DOT owner or absorbs damage dealt to an ally', () => {
  const dead=fight([], {hp:0,rounds:2,prepare(ours,foes){ours[0].silk=ordinary(9050120);
    const living=cloneUnit(ours[0],2,2);living.hp=1000000;living.silk=ordinary();living.buffs.set(101,{src:foes[0],left:20,duration:20,autoId:901});ours.push(living);
    foes[0].buffs.set(201,{src:ours[0],left:2,duration:2,autoId:900});}});
  assert.equal(dead.ours[0].healed,0);assert.equal(dead.rec.our_hp_left['1'],0);
  const confused=fight([], {hp:500000,rounds:1,prepare(ours,foes){ours[0].silk=ordinary(9050120);
    ours[0].buffs.set(1901,{src:foes[0],left:20,duration:20,autoId:900});
    const ally=cloneUnit(ours[0],2,2);ally.silk=ordinary();ally.buffs.clear();ours.push(ally);
  }});
  assert.ok(confused.ours[0].dealt>0);assert.equal(confused.ours[0].healed,0);
});

test('ordinary all-damage drain uses remaining HP during unyield and attributes linked damage to the link caster', () => {
  const unyield=fight([], {hp:500000,rounds:1,prepare(ours,foes){ours[0].silk=ordinary(9050120);ours[0].anger=4;
    ours[0].anger_info.extraNormal=true;foes[0].hp=500;foes[0].unyieldActive=true;foes[0].unyieldUsed=true;foes[0].unyieldEndRound=3;}});
  assert.equal(unyield.ours[0].dealt,2000);assert.equal(unyield.ours[0].healed,90);
  for(const noDamageTraits of[false,true]) {
    const link=fight([], {hp:500000,rounds:1,prepare(ours,foes){ours[0].silk=ordinary(9050120);ours[0].talents.linkSharePct=40;
      const other=cloneUnit(foes[0],90001,2);other.buffs.set(1701,{src:ours[0],left:20,duration:20,autoId:900,noDamageTraits});foes.push(other);
    }});
    assert.equal(link.ours[0].dealt,1400);assert.equal(link.ours[0].healed,noDamageTraits?180:252);
  }
});

test('ordinary all-damage drain preserves the no-trait marker on DOT, fatigue and torn statuses applied by a no-trait repeat', () => {
  for(const [bid,damage]of[[201,3000],[2501,3600],[2551,3000]]) {
    const r=fight([], {hp:500000,rounds:1,prepare(ours){ours[0].silk=ordinary(9050120);ours[0].anger=4;
      Object.assign(ours[0].anger_info,{extraNormal:true,extraNormalNoTraits:true});
      Object.assign(ours[0].normal_info,{buffId:bid,buffChance:100,buffRounds:2});}});
    assert.equal(r.foes[0].buffs.get(bid).noDamageTraits,true);
    assert.equal(r.ours[0].dealt,damage);assert.equal(r.ours[0].healed,180);
  }
});

test('ordinary lowest-three barriers use pre-healing HP and precede the healing skill without shielding exiled allies', () => {
  const r=fight([], {hp:500000,rounds:1,prepare(ours,foes){ours[0].anger=4;ours[0].silk=ordinary(9060082);
    Object.assign(ours[0].anger_info,{isHeal:true,healTarget:'all',healRate:10000});
    for(const [i,value]of[100000,200000,300000,900000,1].entries()) {
      const u=cloneUnit(ours[0],i+2,i+2);u.hp=value;u.silk=ordinary();u.anger=0;
      u.buffs.set(i===4?1331:101,{src:foes[0],left:20,duration:20,autoId:900+i});ours.push(u);
    }
  }});
  const round=r.rec.round_list[0],grants=round.buff_action_list.filter((a:any)=>a.buff_play_list.some((p:any)=>p.buff_id===1001&&p.action_type===1));
  assert.deepEqual(grants.flatMap((a:any)=>a.buff_play_list.map((p:any)=>p.target_id)).sort(),[2,3,4]);
  assert.ok(grants.every((a:any)=>a.order<round.skill_action_list.find((a:any)=>a.skill_play_list.some((p:any)=>p.skill_id>0&&p.self_group===1)).order));
  for(const id of[2,3,4])assert.equal(r.ours.find((u:any)=>u.id===id).shield,80000);
});

test('ordinary lowest-three barriers exclude normal attacks and no-trait kill pursuits', () => {
  for(const pursuit of[false,true]) {
    const r=fight([], {hp:500000,rounds:1,prepare(ours,foes){ours[0].silk=ordinary(9060082,...(pursuit?[9050170]:[]));
      if(pursuit){foes[0].hp=500;const u=cloneUnit(foes[0],90001,2);u.hp=1000;foes.push(u);}
    }});
    assert.equal(r.ours[0].shield,0);assert.equal(r.rec.round_list[0].buff_action_list.some((a:any)=>a.buff_play_list.some((p:any)=>p.buff_id===1001)),false);
  }
});

test('ordinary action-dependent direct reduction resets each round and skipped control turns remain before action', () => {
  for(const stunned of[false,true])for(const directHpPct of[0,2]) {
    const r=fight([], {rounds:2,prepare(ours,foes){ours[0].silk=ordinary(9060084);
      if(stunned)ours[0].buffs.set(101,{src:foes[0],left:20,duration:20,autoId:900});
      foes[0].speed=300;foes[0].normal_info.directHpPct=directHpPct||undefined;
      const slow=cloneUnit(foes[0],90001,2);slow.speed=100;foes.push(slow);
    }});
    for(const round of[1,2])assert.deepEqual(directTo(r.rec,round,1,1),directHpPct?[15200,stunned?15200:17600]:[760,stunned?760:880]);
  }
});

test('ordinary action-dependent reduction does not reduce post-attack indirect HP damage', () => {
  const r=fight([], {rounds:1,prepare(ours,foes){ours[0].silk=ordinary(9060084);foes[0].anger=4;
    foes[0].speed=300;foes[0].anger_info.additionalHpPct=1;}});
  assert.deepEqual(directTo(r.rec,1,1,1),[760]);
  assert.ok(playsOf(r.rec,1).some((p:any)=>p.self_group===2&&p.target_group===1&&p.target_change_effs.some((e:any)=>e.key===5&&e.val===-10000)));
});

test('ordinary skill-anger barriers cover actual self and team skill recipients and exclude suppression or exile', () => {
  const r=fight([], {rounds:1,prepare(ours,foes){ours[0].silk=ordinary(9060087);ours[0].anger=4;
    Object.assign(ours[0].anger_info,{selfAnger:1,teamAnger:2});
    for(const id of[2,3,4]){const u=cloneUnit(ours[0],id,id);u.silk=ordinary();u.anger=0;u.buffs.set(101,{src:foes[0],left:20,duration:20,autoId:900+id});
      if(id>2)u.buffs.set(id===3?2301:1331,{src:foes[0],left:20,duration:20,autoId:910+id});ours.push(u);}
  }});
  const grants=r.rec.round_list[0].buff_action_list.flatMap((a:any)=>a.buff_play_list).filter((p:any)=>p.buff_id===1001&&p.action_type===1);
  assert.deepEqual(grants.map((p:any)=>p.target_id),[1,2]);
  assert.equal(r.ours[1].shield,80000);assert.equal(r.ours[0].shield,79000);assert.equal(r.ours[2].shield,0);assert.equal(r.ours[3].shield,0);
});

test('ordinary skill-anger barriers exclude normal anger, trait skill anger and kill-anger grants', () => {
  for(const mode of['normal','trait','kill']) {
    const r=fight([], {rounds:1,prepare(ours,foes){ours[0].silk=ordinary(9060087,...(mode==='kill'?[9040040]:[]));
      ours[0].anger=mode==='normal'?0:4;ours[0].talents.skillAnger=mode==='trait'?2:0;if(mode==='kill')foes[0].hp=500;}});
    assert.equal(r.ours[0].shield,0);
  }
});

test('ordinary death strikes target highest enemy attack, honor indirect shelter and never heal their dead wearer', () => {
  for(const shelter of[0,30]) {
    const r=fight([], {hp:500,rounds:1,prepare(ours,foes){ours[0].silk=ordinary(9060088,9050120);ours[0].speed=50;
      const ally=cloneUnit(ours[0],2,2);ally.hp=1000000;ally.silk=ordinary();ally.buffs.set(101,{src:foes[0],left:20,duration:20,autoId:900});ours.push(ally);
      foes[0].speed=300;const high=cloneUnit(foes[0],90001,2);high.atk=2000;high.speed=100;high.silk=ordinary();high.silk.indirectCutPct=shelter;foes.push(high);
    }});
    assert.equal(r.foes[0].hp,1000000);assert.equal(r.rec.foe_hp_left['90001'],1000000-500000*(1-shelter/100));
    assert.equal(r.ours[0].healed,0);assert.equal(r.rec.our_hp_left['1'],0);
  }
});

test('ordinary death strikes halve successive damage to the same enemy and reset that recipient counter each round', () => {
  const r=fight([], {hp:500,rounds:2,prepare(ours,foes){ours[0].silk=ordinary(9060088);ours[0].buffs.set(101,{src:foes[0],left:20,duration:20,autoId:900});
    for(const [id,hp]of[[2,500],[3,1500],[4,1000000]]){const u=cloneUnit(ours[0],id,id);u.hp=hp;u.silk=ordinary(...(id<4?[9060088]:[]));ours.push(u);}
    foes[0].speed=300;foes[0].normal_info.scope=6;
    const healer=cloneUnit(foes[0],90001,2);healer.speed=100;healer.anger=4;healer.talents.skillAnger=4;
    Object.assign(healer.anger_info,{isHeal:true,healTarget:'all',healRate:10000000});foes.push(healer);
  }});
  const hits=(round:number)=>playsOf(r.rec,round).filter((p:any)=>p.self_group===1&&p.target_id===90000&&!p.skill_id).flatMap((p:any)=>p.target_change_effs).filter((e:any)=>e.key===5&&e.val<0).map((e:any)=>e.val);
  assert.deepEqual(hits(1),[-500000,-250000]);assert.deepEqual(hits(2),[-500000]);
});

test('ordinary death strikes exclude inherited corpses, unyield false deaths and invincible recipients', () => {
  for(const mode of['corpse','unyield','invincible']) {
    const r=fight([], {hp:mode==='corpse'?0:500,rounds:1,prepare(ours,foes){ours[0].silk=ordinary(9060088);ours[0].speed=50;
      if(mode==='unyield')ours[0].talents.unyieldRounds=2;
      const ally=cloneUnit(ours[0],2,2);ally.hp=1000000;ally.silk=ordinary();ally.talents.unyieldRounds=0;
      ally.buffs.set(101,{src:foes[0],left:20,duration:20,autoId:900});ours.push(ally);foes[0].speed=300;
      if(mode==='invincible'){foes[0].invincible=true;foes[0].buffs.set(701,{src:foes[0],left:20,duration:20,autoId:901});}
    }});
    assert.equal(playsOf(r.rec,1).some((p:any)=>p.self_group===1&&p.self_id===1&&p.target_group===2&&!p.skill_id&&p.target_change_effs.some((e:any)=>e.key===5&&e.val<0)),false);
  }
});

test('ordinary abnormal anger uses exactly seven documented types and includes suppression without granting immunity to loss', () => {
  for(const [bid,expected]of[[201,1],[101,1],[601,1],[501,1],[1701,1],[2301,1],[2501,1],[801,0],[1901,0],[10901,0]]) {
    const r=fight([], {rounds:1,prepare(ours,foes){ours[0].silk=ordinary(9060081);foes[0].anger=4;
      foes[0].buffs.set(bid,{src:ours[0],left:20,duration:20,autoId:900});}});
    assert.equal(playsOf(r.rec,1).filter((p:any)=>p.self_group===1&&p.target_group===2&&!p.skill_id)
      .flatMap((p:any)=>p.target_change_effs).filter((e:any)=>e.key===4&&e.val===-1).length,expected,String(bid));
  }
});

test('ordinary abnormal life damage counts distinct types, caps three and preserves maximum target denominators with one survivor', () => {
  for(const [scope,damage]of[[1,540000],[6,90000]]) {
    const r=fight([], {rounds:1,prepare(ours,foes){ours[0].anger=4;ours[0].silk=ordinary(9060083);ours[0].anger_info.scope=scope;
      ours[0].anger_info.extraNormal=true;
      for(const bid of[201,202,801,101,601])foes[0].buffs.set(bid,{src:ours[0],left:20,duration:20,autoId:900+bid});}});
    assert.equal(playsOf(r.rec,1).filter((p:any)=>p.self_group===1&&!p.skill_id&&p.target_group===2)
      .flatMap((p:any)=>p.target_change_effs).filter((e:any)=>e.key===5&&e.val===-damage).length,1);
  }
});

test('ordinary abnormal events trigger once per wearer and target per global round and reset the next round', () => {
  const r=fight([], {rounds:2,prepare(ours,foes){ours[0].silk=ordinary(9060081,9060083);foes[0].anger=7;
    foes[0].buffs.set(101,{src:ours[0],left:20,duration:20,autoId:900});
    const ally=cloneUnit(ours[0],2,2);ours.push(ally);}});
  for(const round of[1,2]) {
    const effs=playsOf(r.rec,round).filter((p:any)=>p.self_group===1&&!p.skill_id&&p.target_group===2).flatMap((p:any)=>p.target_change_effs);
    assert.equal(effs.filter((e:any)=>e.key===4&&e.val===-1).length,2);
    assert.equal(effs.filter((e:any)=>e.key===5&&e.val===-180000).length,2);
  }
});

test('ordinary abnormal events observe successful new poison on its tick and keep the originating skill capacity', () => {
  const r=fight([], {rounds:1,prepare(ours,foes){ours[0].silk=ordinary(9060081,9060083);ours[0].anger=4;foes[0].anger=4;
    Object.assign(ours[0].anger_info,{scope:6,buffId:201,buffChance:100,buffRounds:2});}});
  const round=r.rec.round_list[0],dot=round.buff_action_list.find((a:any)=>a.buff_play_list.some((p:any)=>p.buff_id===201&&p.action_type===2));
  const extra=round.skill_action_list.find((a:any)=>a.skill_play_list.some((p:any)=>!p.skill_id&&p.target_change_effs.some((e:any)=>e.key===5&&e.val===-30000)));
  assert.ok(extra.order>dot.order);assert.equal(r.foes[0].buffs.get(201).damageTargetCapacity,6);
  assert.ok(playsOf(r.rec,1).some((p:any)=>p.self_group===2&&p.skill_id===r.foes[0].normal_skill));
});

test('ordinary abnormal events require actual HP damage but can trigger from indirect damage behind a barrier', () => {
  for(const indirect of[false,true]) {
    const r=fight([], {rounds:1,prepare(ours,foes){ours[0].anger=4;ours[0].silk=ordinary(9060081,9060083);
      ours[0].anger_info.scope=1;
      if(indirect)ours[0].anger_info.additionalHpPct=1;
      foes[0].anger=4;foes[0].openingShieldPct=1;foes[0].buffs.set(101,{src:ours[0],left:20,duration:20,autoId:900});}});
    assert.equal(r.ours[0].dealt,indirect?190000:0);
    assert.equal(r.foes[0].anger,indirect?3:4);assert.equal(r.foes[0].shield,9000);
  }
});

test('ordinary abnormal events exclude no-trait kill pursuits and guardian transfers without recursion', () => {
  for(const guardian of[false,true]) {
    const r=fight([], {rounds:1,prepare(ours,foes){ours[0].silk=ordinary(9060081,9060083,...(guardian?[]:[9050170]));
      const other=cloneUnit(foes[0],90001,2);other.anger=4;
      other.buffs.set(101,{src:ours[0],left:20,duration:20,autoId:900});
      if(guardian)other.silk=ordinary(9060070);else foes[0].hp=500;foes.push(other);}});
    assert.equal(r.ours[0].dealt,guardian?1000:2250);assert.equal(r.foes[1].anger,4);
  }
});

test('ordinary abnormal events honor anger immunity, indirect shelter and restraint independently', () => {
  for(const restrained of[false,true]) {
    const r=fight([], {rounds:1,prepare(ours,foes){ours[0].silk=ordinary(9060081,9060083);
      if(restrained)ours[0].buffs.set(10701,{src:foes[0],left:20,duration:20,autoId:901});
      foes[0].anger=4;foes[0].talents.angerImmune=!restrained;foes[0].silk=ordinary();foes[0].silk.indirectCutPct=30;
      foes[0].buffs.set(101,{src:ours[0],left:20,duration:20,autoId:900});}});
    assert.equal(r.ours[0].dealt,restrained?1000:127000);assert.equal(r.foes[0].anger,restrained?3:4);
  }
});

test('ordinary abnormal events never activate from a dead poison owner', () => {
  const r=fight([], {hp:0,rounds:1,prepare(ours,foes){ours[0].silk=ordinary(9060081,9060083);foes[0].anger=4;
    const living=cloneUnit(ours[0],2,2);living.hp=1000000;living.silk=ordinary();living.buffs.set(101,{src:foes[0],left:20,duration:20,autoId:901});ours.push(living);
    foes[0].buffs.set(201,{src:ours[0],left:2,duration:2,autoId:900});}});
  assert.equal(r.ours[0].dealt,1000);assert.equal(playsOf(r.rec,1).some((p:any)=>p.self_group===1&&p.self_id===1&&p.target_group===2&&!p.skill_id),false);
});

test('ordinary abnormal extra HP kills stay indirect and cannot award direct-kill anger theft or pursuits', () => {
  const r=fight([], {rounds:1,prepare(ours,foes){ours[0].anger=4;ours[0].silk=ordinary(9060083,9040040,9060020,9050170);
    ours[0].anger_info.scope=1;foes[0].hp=10000;foes[0].anger=7;foes[0].buffs.set(101,{src:ours[0],left:20,duration:20,autoId:900});
    const other=cloneUnit(foes[0],90001,2);other.hp=1000000;foes.push(other);}});
  assert.equal(r.ours[0].anger,0);assert.equal(r.rec.foe_hp_left['90000'],0);
  assert.equal(r.rec.round_list[0].skill_action_list.filter((a:any)=>a.skill_play_list.some((p:any)=>p.self_group===1&&p.skill_id>0)).length,1);
});

test('Zhang Zhao ordinary silks parse the full execution descriptions and restrict them to their actual wearer', () => {
  const s=ordinary(9060090,9060100,9060100);
  assert.equal(s.flat['83'],1);assert.equal(s.executionBelowPct,30);assert.equal(s.executionChanceBonus,20);
  assert.equal(s.burningKillBanChance,70);assert.equal(s.executionBansRevival,true);
  const entries=[9060090,9060100].map(base_id=>({base_id}));
  assert.equal(silkEffectsOf(data,entries,305130).executionBelowPct,30);
  assert.equal(silkEffectsOf(data,entries,105010).executionChanceBonus,0);
});

test('Zhang Zhao ordinary execution threshold raises existing skills to thirty percent and stays strictly below the boundary', () => {
  for(const gear of[false,true])for(const post of[199999,200000,250000,299999,300000]) {
    const r=fight([], {rounds:1,prepare(ours,foes){ours[0].anger=4;ours[0].silk=ordinary(...(gear?[9060090]:[]));
      Object.assign(ours[0].anger_info,{scope:1,burnExecuteBelowPct:20,burnExecuteChance:100});foes[0].hp=post+1000;
      foes[0].buffs.set(801,{src:ours[0],left:20,duration:20,autoId:900});}});
    assert.equal(r.rec.foe_hp_left['90000'],post<(gear?300000:200000)?0:post-200);
  }
});

test('Zhang Zhao ordinary skill execution adds twenty probability points without rewriting the deterministic base roll', () => {
  let base=0,enhanced=0;
  for(let id=1;id<=200;id++) {
    const run=(gear:boolean)=>fight([], {rounds:1,prepare(ours,foes){ours[0].id=id;ours[0].anger=4;ours[0].silk=ordinary(...(gear?[9060100]:[]));
      Object.assign(ours[0].anger_info,{scope:1,burnExecuteBelowPct:20,burnExecuteChance:50});foes[0].hp=101000;
      foes[0].buffs.set(801,{src:ours[0],left:20,duration:20,autoId:900});}}).rec.foe_hp_left['90000']===0;
    const plain=run(false),bonus=run(true);base+=Number(plain);enhanced+=Number(bonus);if(plain)assert.equal(bonus,true);
  }
  assert.ok(base>=80&&base<=120,String(base));assert.ok(enhanced>=120&&enhanced<=160,String(enhanced));assert.ok(enhanced>base);
});

test('Zhang Zhao ordinary execution changes never invent a missing skill effect or enhance a normal attack', () => {
  for(const skill of[false,true]) {
    const r=fight([], {rounds:1,prepare(ours,foes){ours[0].anger=skill?4:0;ours[0].silk=ordinary(9060090,9060100);
      Object.assign(skill?ours[0].anger_info:ours[0].normal_info,{scope:1,burnExecuteBelowPct:20,burnExecuteChance:skill?0:100});
      foes[0].hp=251000;foes[0].buffs.set(801,{src:ours[0],left:20,duration:20,autoId:900});}});
    assert.equal(r.rec.foe_hp_left['90000'],249800);
  }
});

test('Zhang Zhao ordinary execution forbids an actual allied revival while the base skill still permits it', () => {
  for(const gear of[false,true]) {
    const r=fight([], {rounds:1,prepare(ours,foes){ours[0].anger=4;ours[0].silk=ordinary(...(gear?[9060100]:[]));
      Object.assign(ours[0].anger_info,{scope:1,burnExecuteBelowPct:20,burnExecuteChance:100});foes[0].hp=101000;
      foes[0].buffs.set(801,{src:ours[0],left:20,duration:20,autoId:900});
      const healer=cloneUnit(foes[0],90001,2);healer.hp=1000000;healer.talents.revivePct=healer.talents.reviveRealmPct=50;healer.speed=50;foes.push(healer);
    }});
    assert.equal(r.rec.foe_hp_left['90000'],gear?0:500000);assert.equal(r.foes[0].revivalBanned??false,gear);
    assert.equal(r.foes[1].reviveCount??0,gear?0:1);
  }
});

test('Zhang Zhao ordinary burning direct-kill revival prohibition uses a real independent seventy-percent roll on normals and skills', () => {
  for(const skill of[false,true]) {
    let banned=0;
    for(let id=1;id<=200;id++) {
      const r=fight([], {rounds:1,prepare(ours,foes){ours[0].id=id;ours[0].anger=skill?4:0;ours[0].silk=ordinary(9060100);
        ours[0].anger_info.scope=1;foes[0].hp=500;foes[0].buffs.set(801,{src:ours[0],left:20,duration:20,autoId:900});}});
      banned+=Number(!!r.foes[0].revivalBanned);
    }
    assert.ok(banned>=120&&banned<=160,String(banned));
  }
});

test('Zhang Zhao ordinary revival prohibition excludes unburned direct kills and post-attack indirect kills', () => {
  for(const indirect of[false,true]) {
    const r=fight([], {rounds:1,prepare(ours,foes){ours[0].anger=4;ours[0].silk=ordinary(9060100);ours[0].anger_info.scope=1;
      foes[0].hp=indirect?2000:500;if(indirect){ours[0].anger_info.additionalHpPct=2;foes[0].buffs.set(801,{src:ours[0],left:20,duration:20,autoId:900});}
      const healer=cloneUnit(foes[0],90001,2);healer.hp=1000000;healer.talents.revivePct=healer.talents.reviveRealmPct=50;healer.speed=50;foes.push(healer);
    }});
    assert.equal(r.rec.foe_hp_left['90000'],500000);assert.equal(r.foes[0].revivalBanned??false,false);
  }
});

test('Zhang Zhao ordinary revival prohibition cannot leak into no-trait repeat skill kills', () => {
  const r=fight([], {rounds:1,prepare(ours,foes){ours[0].silk=ordinary(9060100);
    ours[0].talents.repeatSkill={onKill:true,rate:175,isMagic:false,noTraits:true,chance:100};foes[0].hp=500;
    const other=cloneUnit(foes[0],90001,2);other.hp=1000;other.buffs.set(801,{src:ours[0],left:20,duration:20,autoId:900});foes.push(other);
  }});
  assert.equal(r.rec.foe_hp_left['90001'],0);assert.equal(r.foes[1].revivalBanned??false,false);
});

test('linked ordinary silks use the real Chen Gong allowlist, one base anger and configured sixty-five or fifty percent chances', () => {
  const entries=[9060110,9060120,9060110].map(base_id=>({base_id}));
  const s=silkEffectsOf(data,entries,405130);assert.equal(s.flat['83'],1);
  assert.equal(s.linkedActionAngerChance,65);assert.equal(s.linkedInvincibleBlockChance,50);
  assert.equal(silkEffectsOf(data,entries,105010).linkedInvincibleBlockChance,0);
});

test('linked ordinary anger uses a real sixty-five-percent roll after the enemy action', () => {
  let losses=0;
  for(let id=1;id<=200;id++) {
    const r=fight([], {rounds:1,prepare(ours,foes){ours[0].id=id;ours[0].silk=ordinary(9060110);
      ours[0].buffs.set(101,{src:foes[0],left:20,duration:20,autoId:901});
      foes[0].buffs.set(1701,{src:ours[0],left:20,duration:20,autoId:900});}});
    assert.ok([1,2].includes(r.foes[0].anger));losses+=Number(r.foes[0].anger===1);
  }
  assert.ok(losses>=110&&losses<=150,String(losses));
});

test('linked ordinary anger observes no-trait repeats but ignores skipped turns, immunity and an exiled wearer', () => {
  for(const mode of['repeat','skip','immune','exile']) {
    const r=fight([], {rounds:1,prepare(ours,foes){ours[0].silk=ordinary(9060110);ours[0].silk.linkedActionAngerChance=100;
      ours[0].buffs.set(mode==='exile'?1331:101,{src:foes[0],left:20,duration:20,autoId:901});
      foes[0].buffs.set(1701,{src:ours[0],left:20,duration:20,autoId:900});
      if(mode==='repeat'){foes[0].anger=4;foes[0].talents.skillAnger=2;Object.assign(foes[0].anger_info,{extraNormal:true,extraNormalNoTraits:true});}
      if(mode==='skip')foes[0].buffs.set(101,{src:ours[0],left:20,duration:20,autoId:902});
      if(mode==='immune')foes[0].talents.angerImmune=true;
      if(mode==='exile'){const ally=cloneUnit(ours[0],2,2);ally.silk=ordinary();ally.buffs.clear();ally.buffs.set(101,{src:foes[0],left:20,duration:20,autoId:903});ours.push(ally);}
    }});
    const changes=playsOf(r.rec,1).filter((p:any)=>p.self_group===1&&p.target_group===2&&!p.skill_id)
      .flatMap((p:any)=>p.target_change_effs).filter((e:any)=>e.key===4&&e.val===-1);
    assert.equal(changes.length,mode==='repeat'?2:0,mode);
  }
});

test('linked ordinary invincibility rejection rolls exactly once per actual ordinary shield and retains its real fifty percent', () => {
  let blocked=0;
  for(let id=1;id<=200;id++) {
    const r=fight([], {rounds:1,prepare(ours,foes){ours[0].id=id;ours[0].silk=ordinary(9060120);
      ours[0].buffs.set(101,{src:foes[0],left:20,duration:20,autoId:901});foes[0].hp=500000;
      foes[0].buffs.set(1701,{src:ours[0],left:20,duration:20,autoId:900});
      const support=cloneUnit(foes[0],90001,2);support.hp=1000000;support.buffs.clear();support.anger=4;support.speed=50;support.talents.invincibleAllyRounds=1;foes.push(support);
    }});
    assert.equal(r.ours[0].silkRollSerial,1);blocked+=Number(!r.foes[0].buffs.has(701));
  }
  assert.ok(blocked>=80&&blocked<=120,String(blocked));
});

test('linked ordinary invincibility rejection excludes drain and unremovable shields or unlinked targets', () => {
  for(const mode of['drain','unremovable','unlinked']) {
    const r=fight([], {rounds:1,prepare(ours,foes){ours[0].silk=ordinary(9060120);ours[0].silk.linkedInvincibleBlockChance=100;
      ours[0].buffs.set(101,{src:foes[0],left:20,duration:20,autoId:901});foes[0].hp=500000;
      if(mode!=='unlinked')foes[0].buffs.set(1701,{src:ours[0],left:20,duration:20,autoId:900});
      if(mode==='unremovable')foes[0].talents.firstRoundInvincible=true;
      const support=cloneUnit(foes[0],90001,2);support.hp=1000000;support.buffs.clear();support.anger=4;support.speed=50;support.talents.firstRoundInvincible=false;
      if(mode==='drain')support.talents.invincibleDrainAllies=1;else if(mode==='unlinked')support.talents.invincibleAllyRounds=1;foes.push(support);
    }});
    const bid=mode==='drain'?703:mode==='unremovable'?10201:701;
    assert.ok(r.rec.round_list[0].buff_action_list.some((a:any)=>a.buff_play_list.some((p:any)=>p.buff_id===bid&&p.target_id===90000&&p.action_type===1)),mode);
    assert.equal(r.ours[0].silkRollSerial??0,0);
  }
});

test('linked ordinary shield rejection preserves an existing shield when its refresh fails', () => {
  const r=fight([], {rounds:1,prepare(ours,foes){ours[0].silk=ordinary(9060120);ours[0].silk.linkedInvincibleBlockChance=100;
    ours[0].buffs.set(101,{src:foes[0],left:20,duration:20,autoId:901});foes[0].hp=500000;
    foes[0].buffs.set(1701,{src:ours[0],left:20,duration:20,autoId:900});foes[0].invincible=true;
    foes[0].buffs.set(701,{src:foes[0],left:20,duration:20,autoId:899});
    const support=cloneUnit(foes[0],90001,2);support.invincible=false;support.hp=1000000;support.buffs.clear();support.anger=4;support.speed=50;support.talents.invincibleAllyRounds=1;foes.push(support);
  }});
  assert.equal(r.foes[0].buffs.get(701).autoId,899);assert.equal(r.foes[0].invincible,true);
  assert.equal(r.rec.round_list[0].buff_action_list.flatMap((a:any)=>a.buff_play_list).some((p:any)=>p.buff_id===701&&p.action_type===1),false);
});

test('linked ordinary shield rejection ignores dead and exiled enemy wearers', () => {
  for(const dead of[false,true]) {
    const r=fight([], {hp:dead?0:1000000,rounds:1,prepare(ours,foes){ours[0].silk=ordinary(9060120);ours[0].silk.linkedInvincibleBlockChance=100;
      if(!dead)ours[0].buffs.set(1331,{src:foes[0],left:20,duration:20,autoId:901});
      const ally=cloneUnit(ours[0],2,2);ally.hp=1000000;ally.silk=ordinary();ally.buffs.clear();ally.buffs.set(101,{src:foes[0],left:20,duration:20,autoId:902});ours.push(ally);
      foes[0].hp=500000;foes[0].buffs.set(1701,{src:ours[0],left:20,duration:20,autoId:900});
      const support=cloneUnit(foes[0],90001,2);support.hp=1000000;support.buffs.clear();support.anger=4;support.speed=50;support.talents.invincibleAllyRounds=1;foes.push(support);
    }});
    assert.equal(r.foes[0].buffs.has(701),true);
  }
});

test('linked ordinary shield rejection samples lethal guardians once and cannot leave a phantom shield after rejection', () => {
  let granted=0;
  for(let id=1;id<=80;id++) {
    const r=fight([], {rounds:1,prepare(ours,foes){ours[0].id=id;ours[0].silk=ordinary(9060120);ours[0].anger=4;ours[0].anger_info.extraNormal=true;
      foes[0].hp=500;foes[0].buffs.set(1701,{src:ours[0],left:20,duration:20,autoId:900});
      foes[0].maze={groups:new Map([[26,[1]]]),frontCollapse:0,poison:[]};
    }});
    const added=r.rec.round_list[0].buff_action_list.flatMap((a:any)=>a.buff_play_list).some((p:any)=>p.buff_id===40050&&p.action_type===1);
    assert.equal(r.ours[0].silkRollSerial,1);assert.equal(r.rec.foe_hp_left['90000'],added?1:0);
    assert.equal(r.foes[0].maze.guardianUsed,true);assert.equal(r.foes[0].silkGuardianInvincible,undefined);granted+=Number(added);
  }
  assert.ok(granted>=25&&granted<=55,String(granted));
});

test('linked guardian permission cannot add an invincibility buff to a corpse killed by an immunity-bypassing second hit', () => {
  const r=fight([], {rounds:1,prepare(ours,foes){ours[0].id=4;ours[0].silk=ordinary(9060120);ours[0].anger=4;
    ours[0].talents.ignoreInvincible=true;ours[0].anger_info.additionalHpPct=1;
    foes[0].hp=500;foes[0].buffs.set(1701,{src:ours[0],left:20,duration:20,autoId:900});
    foes[0].maze={groups:new Map([[26,[1]]]),frontCollapse:0,poison:[]};
  }});
  assert.equal(r.rec.foe_hp_left['90000'],0);assert.equal(r.ours[0].silkRollSerial,1);
  assert.equal(r.rec.round_list[0].buff_action_list.flatMap((a:any)=>a.buff_play_list).some((p:any)=>p.buff_id===40050&&p.action_type===1),false);
});

test('gender and count ordinary silks load the actual individual hero restrictions and full values', () => {
  for(const [item,hero]of[[9060130,105140],[9060140,205140],[9060150,305140],[9060180,205150]]) {
    assert.ok(Object.values(silkEffectsOf(data,[{base_id:item}],hero)).some(v=>typeof v==='number'&&v>0));
    assert.equal(silkEffectsOf(data,[{base_id:item}],403010).maleSkillDamagePct,0);
  }
  assert.equal(ordinary(9060130).femaleConfusionBonus,30);assert.equal(ordinary(9060130).maleSkillDamagePct,36);
  assert.equal(ordinary(9060140).exactFourDamagePct,18);assert.equal(ordinary(9060140).fewerFourHpPct,10);
  assert.equal(ordinary(9060150).femaleReactivateChance,40);assert.equal(ordinary(9060150).maleSkillDamagePct,36);
  assert.equal(ordinary(9060180).atLeastFourDamagePct,18);assert.equal(ordinary(9060180).fewerFourHealPct,15);
});

test('gender ordinary damage adds thirty-six points only to male skill targets including percent-life direct skills', () => {
  for(const item of[9060130,9060150])for(const sex of[1,2])for(const skill of[false,true])for(const pct of[0,2]) {
    const r=fight([], {rounds:1,prepare(ours,foes){ours[0].silk=ordinary(item);ours[0].anger=skill?4:0;
      ours[0].anger_info.directHpPct=ours[0].normal_info.directHpPct=pct||undefined;foes[0].sex=sex;}});
    assert.equal(r.hits(1)[0],-Math.round((pct?20000:1000)*(skill&&sex===1?1.36:1)));
  }
});

test('gender ordinary confusion adds thirty points to female skill grants without dividing by maximum targets', () => {
  let plain=0,bonus=0;
  for(let id=1;id<=200;id++) {
    const run=(gear:boolean)=>fight([], {rounds:1,prepare(ours,foes){ours[0].id=id;ours[0].anger=4;ours[0].silk=ordinary(...(gear?[9060130]:[]));
      Object.assign(ours[0].anger_info,{scope:6,buffId:1901,buffChance:20,buffRounds:2});foes[0].sex=2;}}).foes[0].buffs.has(1901);
    const base=run(false),enhanced=run(true);plain+=Number(base);bonus+=Number(enhanced);if(base)assert.equal(enhanced,true);
  }
  assert.ok(plain>=20&&plain<=60,String(plain));assert.ok(bonus>=80&&bonus<=120,String(bonus));assert.ok(bonus>plain);
});

test('gender ordinary confusion never enhances male, normal or non-confusion status grants', () => {
  for(const [sex,skill,bid]of[[1,true,1901],[2,false,1901],[2,true,201]])for(let id=1;id<=60;id++) {
    const run=(gear:boolean)=>fight([], {rounds:1,prepare(ours,foes){ours[0].id=id;ours[0].anger=skill?4:0;ours[0].silk=ordinary(...(gear?[9060130]:[]));foes[0].sex=sex;
      Object.assign(skill?ours[0].anger_info:ours[0].normal_info,{scope:1,buffId:bid,buffChance:20,buffRounds:2});}}).foes[0].buffs.has(bid);
    assert.equal(run(true),run(false));
  }
});

test('target-count ordinary silks use actual selected counts for exactly four, at least four and fewer than four', () => {
  for(const item of[9060140,9060180])for(const count of[1,3,4,5,6]) {
    const r=fight([], {hp:500000,rounds:1,prepare(ours,foes){ours[0].silk=ordinary(item);ours[0].anger=4;ours[0].anger_info.scope=6;
      for(let i=1;i<count;i++)foes.push(cloneUnit(foes[0],90000+i,i+1));
      for(const u of foes)u.buffs.set(101,{src:ours[0],left:20,duration:20,autoId:900+u.id});
    }});
    assert.deepEqual(r.hits(1),Array(count).fill(item===9060140?count===4?-1180:-1000:count>=4?-1180:-1000));
    assert.equal(r.ours[0].healed,item===9060180&&count<4?150000:0);
    const extra=playsOf(r.rec,1).filter((p:any)=>p.self_group===1&&p.target_group===2&&!p.skill_id).flatMap((p:any)=>p.target_change_effs).filter((e:any)=>e.key===5&&e.val===-100000);
    assert.equal(extra.length,item===9060140&&count<4?count:0);
  }
});

test('target-count ordinary skills exclude dead, exiled and hidden enemies from the selected snapshot', () => {
  const r=fight([], {rounds:1,prepare(ours,foes){ours[0].silk=ordinary(9060140);ours[0].anger=4;ours[0].anger_info.scope=6;
    for(let i=1;i<6;i++)foes.push(cloneUnit(foes[0],90000+i,i+1));
    for(const u of foes)u.buffs.set(101,{src:ours[0],left:20,duration:20,autoId:900+u.id});
    foes[3].hp=0;foes[4].buffs.set(1331,{src:ours[0],left:20,duration:20,autoId:910});foes[5].buffs.set(2401,{src:foes[5],left:20,duration:20,autoId:911});
  }});
  const action=r.rec.round_list[0].skill_action_list.find((a:any)=>a.silkSkillSelection);
  assert.equal(action.silkSkillSelection.count,3);assert.equal(r.ours[0].dealt,303000);
});

test('target-count ordinary damage holds the simultaneous selection even when an earlier target dies', () => {
  for(const item of[9060140,9060180]) {
    const r=fight([], {hp:500000,rounds:1,prepare(ours,foes){ours[0].silk=ordinary(item);ours[0].anger=4;ours[0].anger_info.scope=6;foes[0].hp=500;
      for(let i=1;i<4;i++){const u=cloneUnit(foes[0],90000+i,i+1);u.hp=1000000;foes.push(u);}
      for(const u of foes)u.buffs.set(101,{src:ours[0],left:20,duration:20,autoId:900+u.id});
    }});
    assert.deepEqual(r.hits(1),[-500,-1180,-1180,-1180]);assert.equal(r.ours[0].healed,0);
  }
});

test('fewer-than-four ordinary recovery respects heal blocking and caps and repeats only with traits enabled', () => {
  for(const [hp,blocked,noTraits,expected]of[[950000,false,true,50000],[500000,true,true,0],[500000,false,true,150000],[500000,false,false,300000]]) {
    const r=fight([], {hp,rounds:1,prepare(ours,foes){ours[0].silk=ordinary(9060180);ours[0].anger=4;
      ours[0].talents.repeatSkill={onKill:false,rate:100,isMagic:true,noTraits,chance:100};
      if(blocked)ours[0].buffs.set(201,{src:foes[0],left:20,duration:20,autoId:900,silkHealBlock:true});
      foes[0].buffs.set(101,{src:ours[0],left:20,duration:20,autoId:901});
    }});
    assert.equal(r.ours[0].healed,expected);
  }
});

test('female-target ordinary reactivation uses a real forty-percent roll and succeeds at most once in a round', () => {
  let extra=0;
  for(let id=1;id<=200;id++) {
    const r=fight([], {rounds:1,prepare(ours,foes){ours[0].id=id;ours[0].silk=ordinary(9060150);ours[0].anger=4;ours[0].talents.skillAnger=4;
      foes[0].sex=2;foes[0].buffs.set(101,{src:ours[0],left:20,duration:20,autoId:900});}});
    const casts=r.rec.round_list[0].skill_action_list.filter((a:any)=>a.skill_play_list.some((p:any)=>p.self_group===1&&p.skill_id===r.ours[0].anger_skill)).length;
    assert.ok([1,2].includes(casts));extra+=casts-1;
  }
  assert.ok(extra>=60&&extra<=100,String(extra));
});

test('female-target ordinary reactivation resets its success cap next round and excludes male or normal selections', () => {
  for(const [sex,skill]of[[2,true],[1,true],[2,false]]) {
    const r=fight([], {rounds:2,prepare(ours,foes){ours[0].silk=ordinary(9060150);ours[0].silk.femaleReactivateChance=100;
      ours[0].anger=skill?4:0;ours[0].talents.skillAnger=4;foes[0].sex=sex;
      foes[0].buffs.set(101,{src:ours[0],left:20,duration:20,autoId:900});}});
    for(const round of r.rec.round_list)assert.equal(round.skill_action_list.filter((a:any)=>a.skill_play_list.some((p:any)=>p.self_group===1&&p.skill_id>0)).length,sex===2&&skill?2:1);
  }
});

test('target-count ordinary bonuses cannot leak into no-trait repeat skill damage', () => {
  const r=fight([], {rounds:1,prepare(ours,foes){ours[0].silk=ordinary(9060140);ours[0].anger=4;ours[0].anger_info.scope=6;
    ours[0].talents.repeatSkill={onKill:false,rate:100,isMagic:true,noTraits:true,chance:100};
    for(let i=1;i<4;i++)foes.push(cloneUnit(foes[0],90000+i,i+1));
    for(const u of foes)u.buffs.set(101,{src:ours[0],left:20,duration:20,autoId:900+u.id});
  }});
  assert.equal(r.ours[0].dealt,5720);
});

test('invincibility and stealth ordinary silks belong to Lu Zhi and Li Dian and expose their full effects', () => {
  const a=silkEffectsOf(data,[{base_id:9060160}],405140),b=silkEffectsOf(data,[{base_id:9060170}],105150);
  assert.equal(a.skillIgnoreInvincibleShield,true);assert.equal(a.skillAfterAnger,2);assert.equal(b.stealthCleanseOthers,true);
  assert.equal(silkEffectsOf(data,[{base_id:9060160},{base_id:9060170}],105010).skillAfterAnger,0);
});

test('Lu Zhi ordinary skill pierces ordinary and unremovable invincibility while retaining drain shields and normal protection', () => {
  for(const ids of[[701],[10201],[703],[701,703]])for(const skill of[false,true])for(const pct of[0,2]) {
    const r=fight([], {rounds:1,prepare(ours,foes){ours[0].silk=ordinary(9060160);ours[0].anger=skill?4:0;
      ours[0].anger_info.directHpPct=ours[0].normal_info.directHpPct=pct||undefined;foes[0].invincible=true;
      for(const bid of ids)foes[0].buffs.set(bid,{src:foes[0],left:20,duration:20,autoId:900+bid});
    }});
    assert.equal(r.hits(1)[0],-(skill&&!ids.includes(703)?pct?20000:1000:0));
    assert.equal(r.ours[0].anger,2);for(const bid of ids)assert.equal(r.foes[0].buffs.has(bid),true);
  }
});

test('Lu Zhi ordinary skill penetrates through its own indirect follow-up without removing protection from later allies', () => {
  const r=fight([], {rounds:1,prepare(ours,foes){ours[0].silk=ordinary(9060160);ours[0].anger=4;ours[0].anger_info.additionalHpPct=1;
    const ally=cloneUnit(ours[0],2,2);ally.silk=ordinary();ally.anger=0;ally.speed=150;ours.push(ally);
    foes[0].invincible=true;foes[0].buffs.set(10201,{src:foes[0],left:20,duration:20,autoId:900});
  }});
  assert.equal(r.ours[0].dealt,11000);assert.equal(r.ours[1].dealt,0);assert.equal(r.foes[0].buffs.has(10201),true);
});

test('Lu Zhi ordinary post-skill anger stacks after a free cast but no-trait repeats neither pierce nor return more anger', () => {
  for(const free of[false,true]) {
    const r=fight([], {rounds:1,prepare(ours,foes){ours[0].silk=ordinary(9060160);ours[0].anger=4;ours[0].talents.freeSkillChance=free?100:0;
      ours[0].talents.repeatSkill={onKill:false,rate:100,isMagic:true,noTraits:true,chance:100};
      foes[0].invincible=true;foes[0].buffs.set(701,{src:foes[0],left:20,duration:20,autoId:900});}});
    assert.equal(r.ours[0].anger,free?6:2);assert.equal(r.ours[0].dealt,1000);
  }
});

test('Li Dian ordinary stealth clears exactly six documented abnormalities on its actual ally and preserves other states', () => {
  const clear=[501,101,601,1901,201,801],keep=[1701,2301,2501,10901];
  const r=fight([], {rounds:1,prepare(ours,foes){ours[0].silk=ordinary(9060170);ours[0].anger=4;ours[0].anger_info.stealthChance=100;
    ours[0].buffs.set(201,{src:foes[0],left:20,duration:20,autoId:899});
    const ally=cloneUnit(ours[0],2,2);ally.silk=ordinary();ally.anger=0;ally.atk=2000;ally.speed=50;ally.buffs.clear();
    for(const bid of[...clear,...keep])ally.buffs.set(bid,{src:foes[0],left:20,duration:20,autoId:900+bid});ours.push(ally);
  }});
  for(const bid of clear)assert.equal(r.ours[1].buffs.has(bid),false);for(const bid of keep)assert.equal(r.ours[1].buffs.has(bid),true);
  assert.equal(r.ours[0].buffs.has(201),true);assert.equal(r.ours[1].buffs.has(2401),true);
  const removed=r.rec.round_list[0].buff_action_list.flatMap((a:any)=>a.buff_play_list).filter((p:any)=>p.target_group===1&&p.target_id===2&&p.action_type===0&&clear.includes(p.buff_id));
  assert.deepEqual(removed.map((p:any)=>p.buff_id).sort((a:number,b:number)=>a-b),clear.sort((a,b)=>a-b));
});

test('Li Dian ordinary cleanse needs a successful grant and never hides or cleanses self or an exiled ally', () => {
  for(const mode of['missing','failed','self','exile']) {
    const r=fight([], {rounds:1,prepare(ours,foes){ours[0].silk=ordinary(9060170);ours[0].anger=4;
      ours[0].anger_info.stealthChance=mode==='missing'?0:mode==='failed'?1:100;
      ours[0].buffs.set(201,{src:foes[0],left:20,duration:20,autoId:900});
      if(mode!=='self'){const ally=cloneUnit(ours[0],2,2);ally.silk=ordinary();ally.atk=2000;ally.anger=0;ally.speed=50;
        ally.buffs.set(101,{src:foes[0],left:20,duration:20,autoId:901});
        if(mode==='exile')ally.buffs.set(1331,{src:foes[0],left:20,duration:20,autoId:902});ours.push(ally);}
    }});
    assert.equal(r.ours[0].buffs.has(201),true);assert.equal(r.ours.some((u:any)=>u.buffs.has(2401)),false,mode);
    if(mode!=='self')assert.equal(r.ours[1].buffs.has(101),true);
  }
});

test('Li Dian ordinary successful stealth frees the same stunned ally to act without changing the base skill when unequipped', () => {
  for(const gear of[false,true]) {
    const r=fight([], {rounds:1,prepare(ours,foes){ours[0].silk=ordinary(...(gear?[9060170]:[]));ours[0].anger=4;ours[0].anger_info.stealthChance=100;
      const ally=cloneUnit(ours[0],2,2);ally.silk=ordinary();ally.anger=0;ally.atk=2000;ally.speed=50;
      ally.buffs.set(101,{src:foes[0],left:20,duration:20,autoId:900});ally.buffs.set(201,{src:foes[0],left:20,duration:20,autoId:901});ours.push(ally);
    }});
    assert.equal(playsOf(r.rec,1).some((p:any)=>p.self_group===1&&p.self_id===2&&p.skill_id>0),gear);
    assert.equal(r.ours[1].buffs.has(201),!gear);
  }
});

test('Li Dian ordinary cleanse does not attach to intrinsic stealth granted by a no-trait extra normal', () => {
  const r=fight([], {rounds:1,prepare(ours,foes){ours[0].silk=ordinary(9060170);ours[0].anger=4;
    Object.assign(ours[0].anger_info,{stealthChance:0,extraNormal:true,extraNormalNoTraits:true});ours[0].normal_info.stealthChance=100;
    const ally=cloneUnit(ours[0],2,2);ally.silk=ordinary();ally.anger=0;ally.atk=2000;ally.speed=50;
    ally.buffs.set(101,{src:foes[0],left:20,duration:20,autoId:900});ally.buffs.set(201,{src:foes[0],left:20,duration:20,autoId:901});ours.push(ally);
  }});
  assert.equal(r.ours[1].buffs.has(2401),true);assert.equal(r.ours[1].buffs.has(101),true);assert.equal(r.ours[1].buffs.has(201),true);
});

test('Li Dian ordinary cleanse follows every actual extra stealth recipient and leaves the unselected third ally untouched', () => {
  const r=fight([], {rounds:1,prepare(ours,foes){ours[0].silk=ordinary(9060170);ours[0].anger=4;ours[0].anger_info.stealthChance=100;
    ours[0].talents.stealthSkillChance=100;ours[0].talents.stealthExtraChance=100;
    for(const [id,atk]of[[2,2000],[3,1500],[4,500]]){const u=cloneUnit(ours[0],id,id);u.silk=ordinary();u.anger=0;u.atk=atk;u.speed=50;
      u.buffs.set(101,{src:foes[0],left:20,duration:20,autoId:900+id});u.buffs.set(201,{src:foes[0],left:20,duration:20,autoId:910+id});ours.push(u);}
  }});
  for(const id of[2,3])assert.equal(r.ours.find((u:any)=>u.id===id).buffs.has(201),false);
  assert.equal(r.ours[3].buffs.has(201),true);
  const grants=r.rec.round_list[0].buff_action_list.flatMap((a:any)=>a.buff_play_list).filter((p:any)=>p.buff_id===2401&&p.action_type===1);
  assert.deepEqual(grants.map((p:any)=>p.target_id),[2,3]);
});

test('status ordinary silks load Xu Sheng fatigue, demon Zhang Fei sleep and demon Lu Bu fourth-round shield anger', () => {
  assert.equal(silkEffectsOf(data,[{base_id:9060190}],305150).fatiguePowerPct,210);
  assert.equal(silkEffectsOf(data,[{base_id:9060210}],506010).sleepUnwakeableByInvincibility,true);
  const s=silkEffectsOf(data,[{base_id:9060230}],506020);assert.equal(s.cutShieldAngerFromRound,4);assert.equal(s.cutShieldAnger,1);
  assert.equal(silkEffectsOf(data,[{base_id:9060230}],105010).cutShieldAnger,0);
});

test('Xu Sheng ordinary fatigue becomes two-hundred-ten percent only for its own trait-enabled status source', () => {
  for(const gear of[false,true])for(const noDamageTraits of[false,true]) {
    const r=fight([], {rounds:1,prepare(ours,foes){ours[0].silk=ordinary(...(gear?[9060190]:[]));
      foes[0].buffs.set(2501,{src:ours[0],left:2,duration:2,autoId:900,noDamageTraits});}});
    assert.equal(r.ours[0].dealt,1000+(gear&&!noDamageTraits?2100:1600));
  }
  const other=fight([], {rounds:1,prepare(ours,foes){ours[0].silk=ordinary(9060190);
    const ally=cloneUnit(ours[0],2,2);ally.silk=ordinary();ally.buffs.set(101,{src:foes[0],left:20,duration:20,autoId:901});ours.push(ally);
    foes[0].buffs.set(2501,{src:ally,left:2,duration:2,autoId:900});}});
  assert.equal(other.ours[1].dealt,1600);
});

test('Xu Sheng ordinary fatigue follows each actual repeat, bypasses barriers, respects invincibility and expires on the original clock', () => {
  for(const invincible of[false,true]) {
    const r=fight([], {rounds:2,prepare(ours,foes){ours[0].silk=ordinary(9060190);ours[0].anger=4;foes[0].anger=4;foes[0].openingShieldPct=10;
      Object.assign(foes[0].anger_info,{extraNormal:true,extraNormalNoTraits:true});
      foes[0].buffs.set(2501,{src:ours[0],left:1,duration:1,autoId:900});
      if(invincible){foes[0].invincible=true;foes[0].buffs.set(701,{src:foes[0],left:20,duration:20,autoId:901});}
    }});
    assert.equal(r.ours[0].dealt,invincible?0:4200);assert.equal(r.foes[0].shield,invincible?100000:98000);
    assert.equal(r.foes[0].buffs.has(2501),false);
    const ticks=r.rec.round_list[0].buff_action_list.flatMap((a:any)=>a.buff_play_list).filter((p:any)=>p.buff_id===2501)
      .flatMap((p:any)=>p.target_change_effs).filter((e:any)=>e.key===27&&e.val===-2100);
    assert.equal(ticks.length,invincible?0:2);
  }
});

test('new invincibility wakes ordinary sleep but demon Zhang Fei trait-enabled sleep persists through every invincibility class', () => {
  for(const bid of[701,703,10201])for(const [gear,noDamageTraits]of[[false,false],[true,false],[true,true]]) {
    const protectedSleep=gear&&!noDamageTraits;
    const r=fight([], {rounds:1,prepare(ours,foes){ours[0].silk=ordinary(...(gear?[9060210]:[]));
      ours[0].buffs.set(101,{src:foes[0],left:20,duration:20,autoId:901});foes[0].hp=500000;
      foes[0].buffs.set(10901,{src:ours[0],left:20,duration:20,autoId:900,noDamageTraits});
      if(bid===10201)foes[0].talents.firstRoundInvincible=true;
      const support=cloneUnit(foes[0],90001,2);support.hp=1000000;support.buffs.clear();support.anger=4;support.speed=300;support.talents.firstRoundInvincible=false;
      if(bid===703)support.talents.invincibleDrainAllies=1;else if(bid===701)support.talents.invincibleAllyRounds=1;foes.push(support);
    }});
    assert.equal(r.foes[0].buffs.has(10901),protectedSleep);
    assert.equal(playsOf(r.rec,1).some((p:any)=>p.self_group===2&&p.self_id===90000&&p.skill_id>0),!protectedSleep);
    const clears=r.rec.round_list[0].buff_action_list.flatMap((a:any)=>a.buff_play_list).filter((p:any)=>p.buff_id===10901&&p.action_type===0);
    assert.equal(clears.length,protectedSleep?0:1);
  }
});

test('failed ordinary invincibility additions cannot wake an otherwise removable sleep', () => {
  for(const cause of['link','burn']) {
    const r=fight([], {rounds:1,prepare(ours,foes){ours[0].silk=ordinary(...(cause==='link'?[9060120]:[]));ours[0].silk.linkedInvincibleBlockChance=100;
      ours[0].buffs.set(101,{src:foes[0],left:20,duration:20,autoId:901});foes[0].hp=500000;
      foes[0].buffs.set(10901,{src:ours[0],left:20,duration:20,autoId:900});
      if(cause==='link')foes[0].buffs.set(1701,{src:ours[0],left:20,duration:20,autoId:902});
      else foes[0].buffs.set(801,{src:ours[0],left:20,duration:20,autoId:902,silkInvincibleBlock:true});
      const support=cloneUnit(foes[0],90001,2);support.hp=1000000;support.buffs.clear();support.anger=4;support.speed=300;support.talents.invincibleAllyRounds=1;foes.push(support);
    }});
    assert.equal(r.foes[0].buffs.has(701),false);assert.equal(r.foes[0].buffs.has(10901),true);
  }
});

test('demon Zhang Fei ordinary sleep still accepts explicit cleansing and its normal three-direct-hit release', () => {
  const cleanse=fight([], {rounds:1,prepare(ours,foes){ours[0].silk=ordinary(9060210);ours[0].buffs.set(101,{src:foes[0],left:20,duration:20,autoId:901});
    foes[0].hp=500000;foes[0].buffs.set(10901,{src:ours[0],left:20,duration:20,autoId:900});
    const support=cloneUnit(foes[0],90001,2);support.hp=1000000;support.buffs.clear();support.anger=4;support.speed=300;support.talents.skillCleanse=true;foes.push(support);
  }});
  assert.equal(cleanse.foes[0].buffs.has(10901),false);
  const hits=fight([], {rounds:1,prepare(ours,foes){ours[0].silk=ordinary(9060210);foes[0].buffs.set(10901,{src:ours[0],left:20,duration:20,autoId:900});
    for(const id of[2,3]){const u=cloneUnit(ours[0],id,id);u.silk=ordinary();u.speed=200-id;ours.push(u);}
  }});
  assert.equal(hits.foes[0].buffs.has(10901),false);assert.equal(hits.ours.reduce((s:number,u:any)=>s+u.dealt,0),3000);
});

test('demon Lu Bu ordinary cut-shield anger begins in global round four for both skill and talent recipients', () => {
  for(const kind of['skill','talent']) {
    const r=fight([], {rounds:5,prepare(ours,foes){ours[0].silk=ordinary(9060230);ours[0].anger=4;ours[0].talents.skillAnger=4;
      if(kind==='skill')ours[0].anger_info.allyDmgCut={pct:20,rounds:1,target:'all'};else ours[0].talents.lowestCut={count:3,pct:36,rounds:1};
      for(const id of[2,3]){const u=cloneUnit(ours[0],id,id);u.silk=ordinary();u.anger=0;u.buffs.set(101,{src:foes[0],left:20,duration:20,autoId:900+id});ours.push(u);}
    }});
    for(const round of[1,2,3,4,5])assert.equal(playsOf(r.rec,round).filter((p:any)=>p.self_group===1&&p.target_group===1&&!p.skill_id)
      .flatMap((p:any)=>p.target_change_effs).filter((e:any)=>e.key===4&&e.val===1).length,round>=4?3:0);
    assert.equal(r.ours[1].anger,2);assert.equal(r.ours[2].anger,2);assert.equal(r.ours[0].anger,6);
  }
});

test('demon Lu Bu ordinary shield anger respects other-caster suppression and exile but preserves self grants', () => {
  const r=fight([], {rounds:4,prepare(ours,foes){ours[0].silk=ordinary(9060230);ours[0].anger=4;ours[0].talents.skillAnger=4;
    ours[0].talents.lowestCut={count:3,pct:36,rounds:1};ours[0].buffs.set(2301,{src:foes[0],left:20,duration:20,autoId:899});
    for(const id of[2,3]){const u=cloneUnit(ours[0],id,id);u.silk=ordinary();u.anger=0;u.buffs.clear();
      u.buffs.set(101,{src:foes[0],left:20,duration:20,autoId:900+id});u.buffs.set(id===2?2301:1331,{src:foes[0],left:20,duration:20,autoId:910+id,...(id===3?{roundEnd:20}:{})});ours.push(u);}
  }});
  assert.equal(r.ours[0].anger,5);assert.equal(r.ours[1].anger,0);assert.equal(r.ours[2].anger,0);
});

test('demon Lu Bu ordinary anger excludes absorption barriers, plain reduction and intrinsic shields from no-trait extra normals', () => {
  for(const kind of['barrier','no-trait','plain-reduction']) {
    const r=fight([], {rounds:4,prepare(ours){ours[0].silk=ordinary(9060230);ours[0].anger=4;ours[0].talents.skillAnger=4;
      if(kind==='barrier')ours[0].talents.tacticsDamageBarrierPct=20;
      else if(kind==='no-trait'){Object.assign(ours[0].anger_info,{extraNormal:true,extraNormalNoTraits:true});ours[0].normal_info.allyDmgCut={pct:20,rounds:1,target:'self'};}
      else {ours[0].anger_info.extraNormal=true;ours[0].talents.normalDamageUp={pct:10,rounds:1};ours[0].talents.normalCutUpPct=15;}
    }});
    assert.equal(r.ours[0].anger,4);
  }
});

test('death, living-team and kill ordinary silks use their actual hero restrictions and values', () => {
  const death=silkEffectsOf(data,[{base_id:9060220}],105160),team=silkEffectsOf(data,[{base_id:9060240}],205160),kill=silkEffectsOf(data,[{base_id:9060260}],305160);
  assert.equal(death.allyDeathIndirectPct,40);assert.equal(death.allyDeathIndirectCap,4);
  assert.equal(team.livingShuDamagePct,5);assert.equal(team.livingOtherDamagePct,2.5);
  assert.equal(kill.directKillAnger,2);assert.equal(kill.killNextRoundCrit,true);
  for(const id of[9060220,9060240,9060260]) {
    const denied=silkEffectsOf(data,[{base_id:id}],105010);
    assert.equal(denied.allyDeathIndirectPct,0);assert.equal(denied.livingShuDamagePct,0);assert.equal(denied.directKillAnger,0);assert.equal(denied.killNextRoundCrit,false);
  }
});

test('Zhang Chunhua ordinary indirect damage observes actual ally deaths and caps four stacks for normals and skills', () => {
  for(const count of[0,1,4,5])for(const skill of[false,true]) {
    const r=fight([], {rounds:1,prepare(ours,foes){ours[0].silk=ordinary(9060220);ours[0].anger=skill?4:0;
      foes[0].speed=300;foes[0].anger=4;foes[0].anger_info.scope=6;
      for(let id=2;id<count+2;id++){const u=cloneUnit(ours[0],id,id);u.silk=ordinary();u.hp=500;u.anger=0;u.speed=50;ours.push(u);}
    }});
    assert.equal(r.ours[0].silkAllyDeathStacks ?? 0,Math.min(count,4));
    assert.equal(r.ours[0].dealt,1000+400*Math.min(count,4));
  }
});

test('Zhang Chunhua ordinary death stacks exclude unyielding and preexisting corpses but count a real revived death once', () => {
  for(const kind of['unyield','corpse','revive','exile']) {
    const r=fight([], {rounds:1,prepare(ours,foes){ours[0].silk=ordinary(9060220);foes[0].speed=300;foes[0].anger=4;foes[0].anger_info.scope=6;
      if(kind==='revive'){ours[0].talents.revivePct=50;ours[0].talents.reviveRealmPct=50;}
      if(kind==='exile')ours[0].buffs.set(1331,{src:foes[0],left:1,duration:1,roundEnd:1,autoId:900});
      const u=cloneUnit(ours[0],2,2);u.silk=ordinary();u.buffs.clear();u.talents=battleTalentsOf(data,{base_id:0});u.hp=kind==='corpse'?0:500;u.speed=50;
      if(kind==='unyield')u.talents.unyieldRounds=2;ours.push(u);
    }});
    assert.equal(r.ours[0].silkAllyDeathStacks ?? 0,kind==='revive'?1:0,kind);
  }
});

test('Zhang Chunhua ordinary extra damage bypasses absorption but respects invincibility restraint and no-trait repeats', () => {
  for(const kind of['barrier','invincible','restraint','repeat']) {
    const r=fight([], {rounds:1,prepare(ours,foes){ours[0].silk=ordinary(9060220);ours[0].anger=4;
      foes[0].speed=300;foes[0].anger=4;foes[0].anger_info.scope=6;
      const u=cloneUnit(ours[0],2,2);u.silk=ordinary();u.hp=500;u.anger=0;u.speed=50;ours.push(u);
      if(kind==='barrier'){foes[0].shield=10000;foes[0].buffs.set(1501,{src:foes[0],left:20,duration:20,shieldLeft:10000,autoId:900});}
      if(kind==='invincible'){foes[0].invincible=true;foes[0].buffs.set(701,{src:foes[0],left:20,duration:20,autoId:900});}
      if(kind==='restraint')ours[0].buffs.set(10701,{src:foes[0],left:20,duration:20,autoId:900});
      if(kind==='repeat')Object.assign(ours[0].anger_info,{extraNormal:true,extraNormalNoTraits:true});
    }});
    assert.equal(r.ours[0].dealt,kind==='barrier'?400:kind==='invincible'?0:kind==='restraint'?1000:2400,kind);
    if(kind==='barrier')assert.equal(r.foes[0].shield,9000);
  }
});

test('Guan Yinping ordinary direct damage counts living other Shu and non-Shu allies for normal and skill HP attacks', () => {
  for(const skill of[false,true])for(const hpAttack of[false,true]) {
    const r=fight([], {rounds:1,directHpPct:hpAttack?10:undefined,prepare(ours,foes){ours[0].silk=ordinary(9060240);ours[0].anger=skill?4:0;
      for(const [id,realm,state]of[[2,2,'alive'],[3,1,'alive'],[4,2,'dead'],[5,2,'exile']]) {
        const u=cloneUnit(ours[0],Number(id),Number(id));u.silk=ordinary();u.realm=realm;u.anger=0;u.speed=50;
        u.buffs.set(101,{src:foes[0],left:20,duration:20,autoId:900+Number(id)});
        if(state==='dead')u.hp=0;if(state==='exile')u.buffs.set(1331,{src:foes[0],left:1,duration:1,roundEnd:1,autoId:920});ours.push(u);
      }
    }});
    assert.equal(r.ours[0].dealt,hpAttack?107500:1075);
  }
});

test('Guan Yinping ordinary bonus changes with real ally deaths and excludes indirect additions and no-trait attacks', () => {
  for(const kind of['death','indirect','repeat']) {
    const r=fight([], {rounds:1,prepare(ours,foes){ours[0].silk=ordinary(9060240);ours[0].anger=4;
      const u=cloneUnit(ours[0],2,2);u.silk=ordinary();u.realm=2;u.anger=0;u.speed=50;u.buffs.set(101,{src:foes[0],left:20,duration:20,autoId:900});ours.push(u);
      if(kind==='death'){u.hp=500;foes[0].anger=4;foes[0].speed=300;foes[0].anger_info.scope=6;}
      if(kind==='indirect')ours[0].anger_info.additionalHpPct=1;
      if(kind==='repeat')Object.assign(ours[0].anger_info,{extraNormal:true,extraNormalNoTraits:true});
    }});
    assert.equal(r.ours[0].dealt,kind==='death'?1000:kind==='indirect'?11050:2050,kind);
  }
});

test('Zhuge Jin ordinary direct kill refunds two anger and guarantees all next-round attacks then expires', () => {
  const r=fight([], {rounds:3,prepare(ours,foes){ours[0].silk=ordinary(9060260);foes[0].hp=500;
    const u=cloneUnit(foes[0],90001,2);u.hp=1000000;foes.push(u);
  }});
  assert.equal(r.hits(1)[0],-500);assert.equal(r.hits(2)[0],-1500);assert.equal(r.hits(3)[0],-1000);
  assert.equal(r.ours[0].anger,2);
  assert.equal(playsOf(r.rec,1).filter((p:any)=>p.self_group===1&&!p.skill_id).flatMap((p:any)=>p.target_change_effs)
    .filter((e:any)=>e.key===4&&e.val===2).length,1);
  assert.equal(r.ours[0].guaranteedCritRounds.has(2),true);assert.equal(r.ours[0].guaranteedCritRounds.has(3),false);
});

test('Zhuge Jin ordinary next-round critical survives another kill during that round', () => {
  const r=fight([], {rounds:2,prepare(ours,foes){ours[0].silk=ordinary(9060260);ours[0].anger_info.extraNormal=true;foes[0].hp=500;
    for(const [id,hp]of[[90001,1200],[90002,1000000]]){const u=cloneUnit(foes[0],id,id-89999);u.hp=hp;foes.push(u);}
  }});
  assert.deepEqual(r.hits(2),[-1200,-1500]);assert.equal(r.ours[0].guaranteedCritRounds.has(3),true);
  assert.equal(playsOf(r.rec,2).filter((p:any)=>p.self_group===1&&p.skill_id>0)
    .flatMap((p:any)=>p.target_change_effs).filter((e:any)=>e.key===3).length,2);
});

test('Zhuge Jin ordinary kill effect excludes indirect kills unyielding and no-trait lethal repeats', () => {
  for(const kind of['indirect','unyield','repeat']) {
    const r=fight([], {rounds:1,prepare(ours,foes){ours[0].silk=ordinary(9060260);foes[0].hp=kind==='indirect'?5000:1500;
      const u=cloneUnit(foes[0],90001,2);u.hp=1000000;foes.push(u);
      if(kind==='indirect'){ours[0].anger=4;ours[0].anger_info.additionalHpPct=1;}
      if(kind==='unyield'){foes[0].hp=500;foes[0].talents.unyieldRounds=2;}
      if(kind==='repeat'){ours[0].anger=4;Object.assign(ours[0].anger_info,{extraNormal:true,extraNormalNoTraits:true});}
    }});
    assert.equal(r.ours[0].guaranteedCritRounds,undefined,kind);
    assert.equal(r.ours[0].anger,kind==='unyield'?2:0,kind);
  }
});

test('Zhuge Jin ordinary multi-target skill refunds two anger for each direct kill', () => {
  const r=fight([], {rounds:1,prepare(ours,foes){ours[0].silk=ordinary(9060260);ours[0].anger=4;ours[0].anger_info.scope=6;foes[0].hp=500;
    for(const [id,hp]of[[90001,500],[90002,1000000]]){const u=cloneUnit(foes[0],id,id-89999);u.hp=hp;foes.push(u);}
  }});
  assert.equal(r.ours[0].anger,4);assert.equal(r.ours[0].guaranteedCritRounds.has(2),true);
  assert.equal(playsOf(r.rec,1).filter((p:any)=>p.self_group===1&&!p.skill_id).flatMap((p:any)=>p.target_change_effs)
    .filter((e:any)=>e.key===4&&e.val===4).length,1);
});

test('split and weakness ordinary silks load their actual descriptions and hero restrictions', () => {
  const split=silkEffectsOf(data,[{base_id:9060200}],405150),weak=silkEffectsOf(data,[{base_id:9060250}],506030);
  assert.equal(split.splitRepeatThreshold,8);assert.equal(split.splitTargetCount,3);assert.equal(weak.weakSkillStackChance,30);
  assert.equal(silkEffectsOf(data,[{base_id:9060200}],105010).splitRepeatThreshold,0);
  assert.equal(silkEffectsOf(data,[{base_id:9060250}],105010).weakSkillStackChance,0);
});

test('Lu Lingqi ordinary split earns eight actual repeated skills then expands one natural skill to three lowest-life targets', () => {
  const r=fight([], {rounds:10,prepare(ours,foes){ours[0].silk=ordinary(9060200);ours[0].anger=4;ours[0].talents.skillAnger=4;
    Object.assign(ours[0].anger_info,{scope:5,pickBy:'lowestHpPct'});
    ours[0].talents.repeatSkill={chance:100,rate:100,onKill:false,isMagic:false};
    for(let id=90001;id<90006;id++){const u=cloneUnit(foes[0],id,id-89999);u.hp=1000000-(id-90000)*10000;foes.push(u);}
  }});
  for(const round of[1,2,3,4,5,6,7,8,10])assert.equal(playsOf(r.rec,round).filter((p:any)=>p.self_group===1&&p.skill_id>0).length,2,String(round));
  const ninth=playsOf(r.rec,9).filter((p:any)=>p.self_group===1&&p.skill_id>0);
  assert.equal(ninth.length,4);assert.deepEqual(ninth.slice(0,3).map((p:any)=>p.target_id),[90005,90004,90003]);
  assert.equal(r.ours[0].silkSplitPoints,2);assert.equal(r.ours[0].silkSplitReady,false);
});

test('Lu Lingqi ordinary split excludes natural casts and normal pursuits from points', () => {
  for(const kind of['natural','normal']) {
    const r=fight([], {rounds:9,prepare(ours){ours[0].silk=ordinary(9060200);ours[0].anger=4;ours[0].talents.skillAnger=4;
      if(kind==='normal')ours[0].anger_info.extraNormal=true;
    }});
    assert.equal(r.ours[0].silkSplitPoints ?? 0,0,kind);assert.equal(r.ours[0].silkSplitReady ?? false,false,kind);
  }
});

test('Lu Lingqi ordinary split counts no-trait repeated skills including her real ally-death cast', () => {
  const repeats=fight([], {rounds:9,prepare(ours){ours[0].silk=ordinary(9060200);ours[0].anger=4;ours[0].talents.skillAnger=4;
    ours[0].talents.repeatSkill={chance:100,rate:100,onKill:false,isMagic:false,noTraits:true};
  }});
  assert.equal(repeats.ours[0].silkSplitPoints,1);assert.equal(repeats.ours[0].silkSplitReady,false);
  const deaths=fight([], {rounds:1,prepare(ours,foes){ours[0].silk=ordinary(9060200);ours[0].silkSplitPoints=7;ours[0].talents.allyDeathSkill=true;
    const u=cloneUnit(ours[0],2,2);u.silk=ordinary();u.talents.allyDeathSkill=false;u.hp=500;u.speed=50;ours.push(u);
    foes[0].anger=4;foes[0].speed=300;foes[0].anger_info.scope=6;foes[0].buffs.set(801,{src:ours[0],left:20,duration:20,autoId:900});
  }});
  assert.equal(deaths.ours[0].silkSplitPoints,0);assert.equal(deaths.ours[0].silkSplitReady,true);
  assert.equal(playsOf(deaths.rec,1).filter((p:any)=>p.self_group===1&&p.skill_id===deaths.ours[0].anger_skill).length,1);
});

test('Lu Lingqi ordinary split is retained through normal or skipped turns and repeated skills do not consume it', () => {
  for(const kind of['normal','control','repeat']) {
    const r=fight([], {rounds:1,prepare(ours,foes){ours[0].silk=ordinary(9060200);ours[0].silkSplitReady=true;
      if(kind==='control')ours[0].buffs.set(101,{src:foes[0],left:20,duration:20,autoId:900});
      if(kind==='repeat'){
        const ally=cloneUnit(ours[0],2,2);ally.silk=ordinary();ally.silkSplitReady=false;ally.speed=300;ours.push(ally);
        ours[0].talents.allyActionSkillEvery=1;
      }
      for(let id=90001;id<90004;id++){const u=cloneUnit(foes[0],id,id-89999);foes.push(u);}
    }});
    assert.equal(r.ours[0].silkSplitReady,true,kind);
    assert.equal(r.ours[0].silkSplitPoints ?? 0,kind==='repeat'?1:0,kind);
  }
});

test('Lu Lingqi ordinary split uses only visible non-exiled living enemies and consumes on an actual natural cast', () => {
  const r=fight([], {rounds:1,prepare(ours,foes){ours[0].silk=ordinary(9060200);ours[0].silkSplitReady=true;ours[0].anger=4;
    Object.assign(ours[0].anger_info,{scope:5,pickBy:'lowestHpPct'});
    for(let id=90001;id<90006;id++){const u=cloneUnit(foes[0],id,id-89999);foes.push(u);}
    foes[0].hp=0;foes[1].buffs.set(2401,{src:foes[1],left:20,duration:20,autoId:900});
    foes[2].buffs.set(1331,{src:foes[2],left:1,duration:1,roundEnd:1,autoId:901});
  }});
  assert.deepEqual(playsOf(r.rec,1).filter((p:any)=>p.self_group===1&&p.skill_id>0).map((p:any)=>p.target_id),[90003,90004,90005]);
  assert.equal(r.ours[0].silkSplitReady,false);
});

test('demon Zhou Yu ordinary weakness observes independent real thirty-percent rolls after enemy skills', () => {
  let success=0,failure=0;
  for(let id=1;id<=200;id++) {
    const r=fight([], {rounds:1,prepare(ours,foes){ours[0].id=id;ours[0].silk=ordinary(9060250);ours[0].buffs.set(101,{src:foes[0],left:20,duration:20,autoId:901});
      foes[0].anger=4;foes[0].buffs.set(10971,{src:ours[0],left:20,duration:20,stack:1,autoId:900});
    }});
    assert.equal(r.ours[0].silkRollSerial,1);
    if(r.foes[0].buffs.get(10971).stack===2)success++;else failure++;
  }
  assert.ok(success>35&&success<90,`${success} successes`);assert.equal(success+failure,200);
});

test('demon Zhou Yu ordinary weakness includes no-trait repeated skills and pure healing skills, caps and refreshes layers', () => {
  for(const kind of['repeat','heal','cap']) {
    const r=fight([], {rounds:1,prepare(ours,foes){ours[0].silk={...ordinary(9060250),weakSkillStackChance:100};
      ours[0].buffs.set(101,{src:foes[0],left:20,duration:20,autoId:901});foes[0].anger=4;
      foes[0].buffs.set(10971,{src:ours[0],left:1,duration:2,stack:kind==='cap'?3:1,autoId:900});
      if(kind==='repeat')foes[0].talents.repeatSkill={chance:100,rate:100,onKill:false,isMagic:false,noTraits:true};
      if(kind==='heal')Object.assign(foes[0].anger_info,{isHeal:true,healTarget:'self',healPct:10});
    }});
    const buff=r.foes[0].buffs.get(10971);assert.equal(buff.stack,kind==='heal'?2:3,kind);assert.equal(buff.left,2,kind);
    const grants=r.rec.round_list[0].buff_action_list.flatMap((a:any)=>a.buff_play_list).filter((p:any)=>p.buff_id===10971&&p.action_type===1);
    assert.equal(grants.length,kind==='repeat'?2:1,kind);
  }
});

test('demon Zhou Yu ordinary weakness never creates a missing status or triggers from normal or controlled turns', () => {
  for(const kind of['missing','normal','control','immune','exile-observer']) {
    const r=fight([], {rounds:1,prepare(ours,foes){ours[0].silk={...ordinary(9060250),weakSkillStackChance:100};
      ours[0].buffs.set(101,{src:foes[0],left:20,duration:20,autoId:901});foes[0].anger=kind==='normal'?0:4;
      if(kind!=='missing')foes[0].buffs.set(10971,{src:ours[0],left:20,duration:20,stack:1,autoId:900});
      if(kind==='control')foes[0].buffs.set(101,{src:ours[0],left:20,duration:20,autoId:902});
      if(kind==='immune')foes[0].talents.controlImmuneTypes=[43];
      if(kind==='exile-observer')ours[0].buffs.set(1331,{src:foes[0],left:1,duration:1,roundEnd:1,autoId:903});
    }});
    assert.equal(r.foes[0].buffs.get(10971)?.stack,kind==='missing'?undefined:1,kind);
    assert.equal(r.rec.round_list[0].buff_action_list.flatMap((a:any)=>a.buff_play_list).filter((p:any)=>p.buff_id===10971&&p.action_type===1).length,0,kind);
  }
});

test('Lu Lingqi real no-trait death recast still triggers fatigue and an enemy linked-action observer', () => {
  const r=fight([], {rounds:1,prepare(ours,foes){ours[0].talents.allyDeathSkill=true;
    for(const bid of[101,1701,2501])ours[0].buffs.set(bid,{src:foes[0],left:20,duration:20,autoId:900+bid});
    const ally=cloneUnit(ours[0],2,2);ally.talents.allyDeathSkill=false;ally.buffs.clear();ally.hp=500;ally.speed=50;ours.push(ally);
    foes[0].silk={...ordinary(9060190,9060110),linkedActionAngerChance:100};foes[0].anger=4;foes[0].speed=300;foes[0].anger_info.scope=6;
    foes[0].buffs.set(801,{src:ours[0],left:20,duration:20,autoId:899});
  }});
  // 1000 direct + 40% of the ally's actual 500 loss + 2100 fatigue.
  assert.equal(r.rec.our_hp_left['1'],996700);assert.equal(r.ours[0].anger,1);
  assert.equal(r.rec.round_list[0].buff_action_list.flatMap((a:any)=>a.buff_play_list).filter((p:any)=>p.buff_id===2501)
    .flatMap((p:any)=>p.target_change_effs).filter((e:any)=>e.key===27&&e.val===-2100).length,1);
});

test('fatigue after Lu Lingqi real ally-death skill kills its caster and prevents her awakened second recast', () => {
  const r=fight([], {rounds:1,prepare(ours,foes){ours[0].hp=1500;ours[0].talents.allyDeathSkill=true;ours[0].talents.allyDeathRepeat=true;
    for(const bid of[101,2501])ours[0].buffs.set(bid,{src:foes[0],left:20,duration:20,autoId:900+bid});
    const ally=cloneUnit(ours[0],2,2);ally.talents.allyDeathSkill=false;ally.buffs.clear();ally.hp=500;ally.speed=50;ours.push(ally);
    foes[0].hp=400;foes[0].anger=4;foes[0].speed=300;foes[0].anger_info.scope=6;
    foes[0].buffs.set(2301,{src:ours[0],left:20,duration:20,autoId:899});
    const target=cloneUnit(foes[0],90001,2);target.hp=1000000;target.anger=0;target.speed=50;target.buffs.clear();
    target.buffs.set(2301,{src:ours[0],left:20,duration:20,autoId:898});target.buffs.set(101,{src:ours[0],left:20,duration:20,autoId:897});foes.push(target);
  }});
  assert.equal(r.rec.our_hp_left['1'],0);
  assert.equal(r.rec.foe_hp_left['90001'],1000000);
  assert.equal(playsOf(r.rec,1).filter((p:any)=>p.self_group===1&&p.self_id===1&&p.skill_id===r.ours[0].anger_skill).length,1);
});

test('Guan Yinping torn counter applies its indirect addition exactly once per actual counter', () => {
  const r=fight([], {rounds:1,prepare(ours,foes){ours[0].talents.tornCounter=true;ours[0].realm=2;ours[0].speed=50;
    ours[0].buffs.set(101,{src:foes[0],left:20,duration:20,autoId:900});
    foes[0].buffs.set(2551,{src:ours[0],left:20,duration:20,stack:1,autoId:899});
  }});
  assert.equal(playsOf(r.rec,1).filter((p:any)=>p.self_group===1&&p.target_group===2&&!p.skill_id)
    .flatMap((p:any)=>p.target_change_effs).filter((e:any)=>e.key===5&&e.val===-500).length,1);
  assert.equal(r.ours[0].dealt,2500);
});

test('ordinary silks reach real hero battle snapshots through equipped instances without changing persisted equipment', () => {
  const heroes = [createHero(105060, 1, 100, 6), createHero(105020, 2, 100, 6), createHero(105010, 3, 100, 6)];
  for (const [i, ids] of [[9060060, 9060070], [9060086], [9060085]].entries())
    heroes[i].jinnang_list = ids.map((base_id, pos) => ({ id: 100 + i * 10 + pos, base_id, pos: pos + 1, exattr: [] }));
  const modules: any = { hero: { heroes, next_id: 4 }, formation: { pos: { '1': 1, '2': 2, '3': 3 } } };
  const player: any = { rid: 1, row: { lev: 190 }, get(k: string, init: () => any) { return modules[k] ??= init(); }, readValidated(k: string, validate: (value: unknown) => void) { validate(modules[k]); return modules[k]; } };
  const equipment = structuredClone(heroes.map(h => h.jinnang_list));
  const units = ourUnits({ world: { deps: WORLD_DEPS(data) } } as any, player);
  assert.equal(units[0].silk?.directThresholdPct, 50); assert.equal(units[0].silk?.realmSharePct, 40);
  assert.equal(units[1].silk?.teamBarrierStepPct, 5); assert.equal(units[2].silk?.allyReactivateChance, 25);
  assert.deepEqual(heroes.map(h => h.jinnang_list), equipment);
});

test('ordinary silk threshold starts strictly after fifty percent, resets each global round and excludes indirect hits', () => {
  const r = fight([], { rounds: 2, prepare(ours, foes) {
    ours[0].atk = 250000;
    for (let i = 1; i < 4; i++) ours.push(cloneUnit(ours[0], i + 1, i + 1));
    foes[0].silk = ordinary(9060060); foes[0].silk.roundHealPct = 100;
    foes[0].normal_info.additionalHpPct = 0;
  } });
  for (const round of [1, 2]) assert.deepEqual(directTo(r.rec, round, 2, 90000), [250000, 250000, 250000, 1]);
  const indirect = fight([], { rounds: 1, prepare(ours, foes) {
    ours[0].anger = 4; ours[0].anger_info.additionalHpPct = 60;
    ours[0].talents.extraNormal = true; foes[0].silk = ordinary(9060060);
  } });
  assert.deepEqual(directTo(indirect.rec, 1, 2, 90000), [1000, 1000]);
});

test('ordinary silk sharing transfers forty percent only from same-realm allies without triggering recipient reactions', () => {
  const r = fight([], { rounds: 1, prepare(ours, foes) {
    const guard = cloneUnit(foes[0], 90001, 2); guard.silk = ordinary(9060070);
    guard.talents.reflectPct = 100; guard.buffs.set(101, { src: ours[0], left: 2, duration: 2, autoId: 500 });
    foes.push(guard);
  } });
  assert.deepEqual(directTo(r.rec, 1, 2, 90000), [600]);
  const transferred = playsOf(r.rec, 1).filter((p: any) => !p.skill_id && p.target_group === 2 && p.target_id === 90001)
    .flatMap((p: any) => p.target_change_effs).filter((e: any) => e.key === 5 && e.val < 0);
  assert.deepEqual(transferred.map((e: any) => e.val), [-400]);
  assert.equal(playsOf(r.rec, 1).some((p: any) => !p.skill_id && p.target_group === 1 && p.target_change_effs.some((e: any) => e.key === 5 && e.val < 0)), false);
  const otherRealm = fight([], { rounds: 1, prepare(ours, foes) {
    const guard = cloneUnit(foes[0], 90001, 2); guard.realm++; guard.silk = ordinary(9060070); foes.push(guard);
  } });
  assert.deepEqual(directTo(otherRealm.rec, 1, 2, 90000), [1000]);
});

test('ordinary silk threshold counts HP loss rather than absorbed barriers and does not cap the initial lethal hit', () => {
  const shielded = fight([], { rounds: 1, prepare(ours, foes) {
    ours[0].atk = 250000; for (let i = 1; i < 4; i++) ours.push(cloneUnit(ours[0], i + 1, i + 1));
    foes[0].silk = ordinary(9060060); foes[0].openingShieldPct = 60;
  } });
  assert.deepEqual(directTo(shielded.rec, 1, 2, 90000), [250000, 250000, 250000, 250000]);
  assert.equal(shielded.foes[0].silkDirectDamage, 400000);
  const lethal = fight([], { rounds: 1, prepare(ours, foes) { ours[0].atk = 1200000; foes[0].silk = ordinary(9060060); } });
  assert.deepEqual(directTo(lethal.rec, 1, 2, 90000), [1000000]);
  assert.equal(lethal.rec.hero_stat.find((s: any) => s.group === 2 && s.id === 90000).is_die, 1);
});

test('ordinary silk transfer consumes recipient barriers, excludes dead guards and bypasses threshold and indirect shelter traits', () => {
  const r = fight([], { rounds: 1, prepare(ours, foes) {
    const guard = cloneUnit(foes[0], 90001, 2); guard.silk = { ...ordinary(9060070, 9060060), indirectCutPct: 30 };
    guard.silkDirectRound = 1; guard.silkDirectDamage = 600000; guard.openingShieldPct = .03;
    guard.buffs.set(101, { src: ours[0], left: 2, duration: 2, autoId: 500 }); foes.push(guard);
  } });
  const effects = playsOf(r.rec, 1).filter((p: any) => !p.skill_id && p.target_id === 90001).flatMap((p: any) => p.target_change_effs);
  assert.ok(effects.some((e: any) => e.key === 44 && e.val === -300));
  assert.ok(effects.some((e: any) => e.key === 5 && e.val === -100));
  assert.equal(r.foes[1].silkDirectDamage, 600000);
  const dead = fight([], { rounds: 1, prepare(ours, foes) {
    const guard = cloneUnit(foes[0], 90001, 2); guard.hp = 0; guard.silk = ordinary(9060070); foes.push(guard);
  } });
  assert.deepEqual(directTo(dead.rec, 1, 2, 90000), [1000]);
});

for (const wearerPos of [1, 3]) test(`ordinary silk area barrier precedes all targets including wearer at position ${wearerPos}`, () => {
  const r = fight([], { rounds: 1, prepare(ours, foes) {
    ours[0].base_id = 105010; ours[0].anger = 4; ours[0].anger_info.scope = 6;
    for (let i = 1; i < 3; i++) foes.push(cloneUnit(foes[0], 90000 + i, i + 1));
    foes[wearerPos - 1].silk = ordinary(9060086);
  } });
  const grants = r.rec.round_list[0].buff_action_list.filter((a: any) => a.buff_play_list.some((p: any) => p.buff_id === 1001));
  const firstHit = r.rec.round_list[0].skill_action_list.find((a: any) => a.skill_play_list.some((p: any) => p.self_group === 1 && p.skill_id > 0));
  assert.equal(grants.length, 3);
  for (const action of grants) {
    assert.ok(action.order < firstHit.order);
    const p = action.buff_play_list[0], expected = p.target_id === 90000 + wearerPos - 1 ? 150000 : 100000;
    assert.ok(p.target_change_effs.some((e: any) => e.key === 44 && e.val === expected));
  }
});

test('ordinary silk barrier requires an output attacker and the wearer plus another actual target', () => {
  for (const [base, scope, wearerIndex] of [[105020, 6, 0], [105010, 1, 0], [105010, 1, 1]]) {
    const r = fight([], { rounds: 1, prepare(ours, foes) {
      ours[0].base_id = base; ours[0].anger = 4; ours[0].anger_info.scope = scope;
      foes.push(cloneUnit(foes[0], 90001, 2)); foes[wearerIndex].silk = ordinary(9060086);
    } });
    assert.equal(r.rec.round_list[0].buff_action_list.some((a: any) => a.buff_play_list.some((p: any) => p.buff_id === 1001)), false);
  }
});

test('ordinary silk reactivation follows same-realm ally turns, excludes pursuits and preserves the natural turn', () => {
  const run = (sameRealm: boolean, follow: boolean) => fight([], { rounds: 1, prepare(ours) {
    ours[0].silk = ordinary(9060085); ours[0].silk.allyReactivateChance = 100;
    const ally = cloneUnit(ours[0], 2, 2); ally.silk = ordinary(); ally.speed = 300;
    if (!sameRealm) ally.realm++;
    if (follow) { ally.anger = 4; ally.talents.extraNormal = true; }
    ours.push(ally);
  } });
  const actors = (r: any) => r.rec.round_list[0].skill_action_list.flatMap((a: any) => {
    const p = a.skill_play_list[0]; return p.self_group === 1 && p.skill_id > 0 ? [p.self_id] : [];
  });
  assert.deepEqual(actors(run(true, false)), [2, 1, 1]);
  assert.deepEqual(actors(run(false, false)), [2, 1]);
  assert.deepEqual(actors(run(true, true)), [2, 2, 1, 1]);
});

test('ordinary silk reactivation uses independent configured probability and terminates mixed reactivation chains', () => {
  const counts = Array.from({ length: 24 }, (_, i) => {
    const r = fight([], { rounds: 1, prepare(ours) {
      ours[0].silk = ordinary(9060085); ours[0].id = 100 + i;
      const ally = cloneUnit(ours[0], 2, 2); ally.silk = ordinary(); ally.speed = 300; ours.push(ally);
    } });
    return playsOf(r.rec, 1).filter((p: any) => p.self_group === 1 && p.self_id === 100 + i && p.skill_id > 0).length;
  });
  assert.ok(counts.includes(1) && counts.includes(2));
  const mixed = fight([], { rounds: 1, prepare(ours) {
    ours[0].realm = 3; ours[0].silk = ordinary(9060085); ours[0].silk.allyReactivateChance = 100;
    const ally = cloneUnit(ours[0], 2, 2); ally.silk = ordinary(); ally.speed = 300;
    ally.anger = 100; ally.talents.skillReactivate = true; ours.push(ally);
  } });
  assert.ok(playsOf(mixed.rec, 1).filter((p: any) => p.skill_id > 0).length < 12);
});

test('jinnang lower and upper skills resolve every configured family and retain negative critical chance in live hero units', () => {
  for (const [key, row] of Object.entries(data.sheet<any>('hero_jinnang_data', 'skillCfg'))) {
    const effect = silkEffectsOf(data, [silk(+key)]);
    assert.ok(Object.values(effect).some(v => typeof v === 'number' && v !== 0) || Object.keys(effect.flat).length, `${key} has no effect`);
    assert.ok([1, 2].includes(row.lev));
  }
  assert.equal(jinnangAttrOf(data, [silk(1252)]).flat['77'], -3000);
  assert.equal(fight([1252]).initialCrit, -3000);
  let actual = 0;
  fight([1252], { prepare(ours) { actual = ours[0].silk.controlChancePct; } });
  assert.equal(actual, 20);
});

test('jinnang on-hit reduction lowers actual immunity and caps at three stacks', () => {
  const result = fight([1172], { cut: .8, rounds: 7, prepare(ours) { ours[0].silkRoundStacks = 0; } });
  assert.equal(result.hits(1)[0], -200);
  assert.equal(result.hits(2)[0], -400);
  assert.equal(result.hits(3)[0], -600);
  assert.equal(result.hits(4)[0], -800);
  assert.equal(result.hits(5)[0], -800);
  assert.equal(result.foes[0].silkState.reductionDown.pct, 60);
});

test('jinnang death team protection does not stack, damage buffs stack and both expire on the documented rounds', () => {
  const run = (enabled: boolean) => fight([], { rounds: 3, prepare(ours, foes) {
    ours[0].hp = 1; ours[0].speed = 50;
    ours[0].silk = silkEffectsOf(data, enabled ? [silk(1152, 1192)] : []);
    const dead2 = cloneUnit(ours[0], 2, 2); const survivor = cloneUnit(ours[0], 3, 3);
    survivor.hp = 1000000; survivor.silk = silkEffectsOf(data, []);
    ours.push(dead2, survivor);
    const secondEnemy = cloneUnit(foes[0], 90001, 2); secondEnemy.speed = 80;
    foes[0].speed = 100; foes[0].anger = 4; foes[0].anger_info.scope = 6; foes.push(secondEnemy);
  } });
  const base = run(false), enhanced = run(true);
  // The first simultaneous hit precedes the deaths; the next enemy observes the protection.
  assert.deepEqual(directTo(enhanced.rec, 1, 1, 3), [1000, 500]);
  assert.deepEqual(directTo(enhanced.rec, 2, 1, 3), directTo(base.rec, 2, 1, 3));
  for (const round of [1, 2, 3]) {
    const a = playsOf(enhanced.rec, round).find((p: any) => p.self_group === 1 && p.self_id === 3 && p.skill_id > 0);
    const b = playsOf(base.rec, round).find((p: any) => p.self_group === 1 && p.self_id === 3 && p.skill_id > 0);
    assert.equal(a.target_change_effs.find((e: any) => e.key === 2).val,
      Math.round(b.target_change_effs.find((e: any) => e.key === 2).val * (round <= 2 ? 1.3 : 1)));
  }
});

test('jinnang revival raises attack and evasion for two rounds, without changing persistent hero stats', () => {
  const run = (enabled: boolean) => fight(enabled ? [1202, 1212] : [], { rounds: 4, prepare(ours, foes) {
    ours[0].hp = 1; ours[0].speed = 90;
    const reviver = cloneUnit(ours[0], 2, 2); reviver.hp = 1000000; reviver.silk = silkEffectsOf(data, []);
    reviver.talents.revivePct = reviver.talents.reviveRealmPct = 50; ours.push(reviver);
    foes[0].speed = 100;
  } });
  const base = run(false), revived = run(true);
  for (const round of [1, 2, 3]) {
    const hit = (r: any) => playsOf(r.rec, round).find((p: any) => p.self_id === 1 && p.self_group === 1 && p.skill_id > 0)
      .target_change_effs.find((e: any) => e.key === 2).val;
    assert.equal(hit(revived), Math.round(hit(base) * (round <= 2 ? 1.4 : 1)));
  }
  assert.ok(playsOf(revived.rec, 2).some((p: any) => p.target_group === 1 && p.target_id === 1 && p.target_change_effs.some((e: any) => e.key === 1)));
  assert.deepEqual(directTo(revived.rec, 3, 1, 1), [1000]);
  assert.equal(revived.ours[0].atk, 1000);
});

test('jinnang timed stacks refresh their stated lifetime, enforce caps and expire without a new trigger', () => {
  for (const [key, pct, duration, cap] of [['reductionDown', 20, 2, 60], ['dodgeCut', 10, 1, 50], ['weaken', 15, 2, 60]] as const) {
    const state: any = {};
    for (let i = 0; i < 8; i++) grantSilkBonus(state, key, pct, 3, duration, cap, true);
    assert.equal(silkBonus(state, key, 3), cap);
    assert.equal(silkBonus(state, key, 3 + duration), 0);
    grantSilkBonus(state, key, pct, 3 + duration, duration, cap, true);
    assert.equal(silkBonus(state, key, 3 + duration), pct);
  }
});

test('jinnang cleanse removes suppression, links and fatigue through actual buff removal frames without cleansing fire', () => {
  const result = fight([1132], { rounds: 10, prepare(ours, foes) {
    ours[0].speed = 50;
    for (const bid of [2301, 1701, 2501, 801]) ours[0].buffs.set(bid, { left: 50, duration: 50, src: foes[0], autoId: bid });
  } });
  const clears = result.rec.round_list.flatMap((r: any) => r.buff_action_list.flatMap((a: any) => a.buff_play_list))
    .filter((p: any) => p.action_type === 0 && p.target_group === 1).map((p: any) => p.buff_id);
  for (const bid of [2301, 1701, 2501]) assert.ok(clears.includes(bid), `not cleansed: ${bid}`);
  assert.ok(!clears.includes(801));
});

test('jinnang death anger rolls independently for enemies and respects anger immunity', () => {
  const result = fight([1142], { rounds: 1, prepare(ours, foes) {
    ours[0].hp = 1; ours[0].speed = 10;
    const survivor = cloneUnit(ours[0], 2, 2); survivor.hp = 1000000; survivor.silk = silkEffectsOf(data, []); ours.push(survivor);
    for (let i = 1; i < 10; i++) foes.push(cloneUnit(foes[0], 90000 + i, i + 1));
    for (const u of foes) { u.anger = 4; u.speed = 50; }
    foes[9].talents.angerImmune = true;
  } });
  const losses = playsOf(result.rec, 1).filter((p: any) => p.self_group === 1 && p.self_id === 1 && p.target_group === 2)
    .flatMap((p: any) => p.target_change_effs.filter((e: any) => e.key === 4).map((e: any) => ({ id: p.target_id, val: e.val })));
  assert.ok(losses.length > 0 && losses.length < 8);
  assert.ok(losses.every((e: any) => e.val === -2 && e.id !== 90009));
});

test('jinnang dodge stacks reduction only on a miss and control chance or resistance changes real status grants', () => {
  const dodged = fight([], { targetSkills: [1232], rounds: 1, prepare(ours, foes) { foes[0].combatAttrs.set(79, 10000); } });
  assert.equal(dodged.foes[0].silkState.dodgeCut.pct, 10);
  assert.equal(fight([], { targetSkills: [1232], rounds: 1 }).foes[0].silkState, undefined);
  const accepted = (skill: number[], resistance: number[]) => Array.from({ length: 24 }, (_, i) => {
    const r = fight(skill, { targetSkills: resistance, rounds: 1, prepare(ours, foes) {
      ours[0].id += i; ours[0].normal_info.buffId = 601; ours[0].normal_info.buffChance = 80; ours[0].normal_info.buffRounds = 2;
    } });
    return r.rec.round_list[0].buff_action_list.some((a: any) => a.buff_play_list.some((p: any) => p.action_type === 1 && p.buff_id === 601));
  });
  const base = accepted([], []), boost = accepted([1252], []), resist = accepted([1252], [1262]);
  assert.ok(base.some(Boolean) && base.some(v => !v));
  assert.ok(boost.every(Boolean));
  assert.deepEqual(resist, base);
});

test('jinnang shield breaking precedes the skill and follows configured maximum targets rather than surviving targets', () => {
  const r = fight([1272], { rounds: 1, prepare(ours, foes) {
    ours[0].anger = 4; ours[0].anger_info.scope = 1; foes[0].openingShieldPct = 30;
  } });
  const actions = r.rec.round_list[0].skill_action_list;
  const loss = actions.find((a: any) => a.skill_play_list.some((p: any) => p.self_group === 1 && p.target_change_effs.some((e: any) => e.key === 44 && e.val === -200000)));
  const hit = actions.find((a: any) => a.skill_play_list.some((p: any) => p.self_group === 1 && p.skill_id > 0));
  assert.ok(loss && loss.order < hit.order);
  assert.equal(r.rec.foe_hp_left[String(r.foes[0].id)], 1000000);
});

test('jinnang indirect shelter reduces post-attack HP hits but leaves ordinary damage and DOT unchanged', () => {
  const run = (targetSkills: number[]) => fight([], { targetSkills, rounds: 1, prepare(ours) {
    ours[0].anger = 4; ours[0].anger_info.additionalHpPct = 1;
  } });
  const base = run([]), cut = run([1282]);
  assert.deepEqual(cut.hits(1), base.hits(1));
  const extra = (r: any) => playsOf(r.rec, 1).filter((p: any) => p.self_group === 1 && p.target_group === 2 && !p.skill_id)
    .flatMap((p: any) => p.target_change_effs).filter((e: any) => e.key === 5 && e.val < 0).map((e: any) => e.val);
  assert.deepEqual(extra(base), [-10000]); assert.deepEqual(extra(cut), [-7000]);
  const dot = (skills: number[]) => fight([], { targetSkills: skills, statuses: [201], rounds: 1 });
  assert.deepEqual(dot([1282]).rec.foe_hp_left, dot([]).rec.foe_hp_left);
});

test('jinnang shield chance uses six maximum targets for an area skill even with only one living enemy', () => {
  const triggered = (scope: number) => Array.from({ length: 24 }, (_, i) => {
    const r = fight([1272], { rounds: 1, prepare(ours, foes) {
      ours[0].id += i; ours[0].anger = 4; ours[0].anger_info.scope = scope; foes[0].openingShieldPct = 30;
    } });
    return playsOf(r.rec, 1).some((p: any) => p.self_group === 1 && p.target_change_effs.some((e: any) => e.key === 44 && e.val === -200000));
  });
  assert.ok(triggered(1).every(Boolean));
  const area = triggered(6); assert.ok(area.some(Boolean) && area.some(v => !v));
});

test('jinnang skill reveal clears one hidden enemy through removal frames while another enemy remains visible', () => {
  const r = fight([1292], { rounds: 1, prepare(ours, foes) {
    ours[0].anger = 4; ours[0].anger_info.scope = 1;
    for (let i = 1; i < 3; i++) { const u = cloneUnit(foes[0], 90000 + i, i + 1);
      u.buffs.set(2401, { left: 20, duration: 20, src: foes[0], autoId: 100 + i });
      u.buffs.set(101, { left: 20, duration: 20, src: ours[0], autoId: 200 + i }); foes.push(u); }
  } });
  const clears = r.rec.round_list[0].buff_action_list.flatMap((a: any) => a.buff_play_list)
    .filter((p: any) => p.buff_id === 2401 && p.action_type === 0 && p.target_group === 2);
  assert.equal(clears.length, 1);
});

test('jinnang curse augments successful new poison and fire independently without rewriting existing DOTs', () => {
  for (const bid of [201, 801]) {
    const amounts = new Set<number>();
    for (let i = 0; i < 12; i++) {
      const r = fight([1302], { rounds: 1, prepare(ours, foes) { foes[0].id += i;
        ours[0].normal_info.buffId = bid; ours[0].normal_info.buffChance = 100; ours[0].normal_info.buffRounds = 2; } });
      const ticks = r.rec.round_list[0].buff_action_list.flatMap((a: any) => a.buff_play_list)
        .filter((p: any) => p.buff_id === bid && p.action_type === 2).flatMap((p: any) => p.target_change_effs).filter((e: any) => e.key === 27);
      assert.equal(ticks.length, 1); amounts.add(ticks[0].val);
    }
    assert.deepEqual([...amounts].sort((a, b) => a - b), bid === 801 ? [-400, -200] : [-2000, -1000]);
  }
});

test('jinnang control reduces subsequent barriers and on-hit weakness limits later direct attacks', () => {
  const r = fight([1312], { rounds: 1, prepare(ours, foes) {
    ours[0].normal_info.buffId = 601; ours[0].normal_info.buffChance = 100; ours[0].normal_info.buffRounds = 2;
    foes[0].talents.tacticsLowHpBarrierPct = 20; foes[0].hp = 500500;
  } });
  assert.equal(r.foes[0].silkState.shieldCut.pct, 20);
  const shields = r.rec.round_list[0].buff_action_list.flatMap((a: any) => a.buff_play_list)
    .filter((p: any) => p.target_group === 2).flatMap((p: any) => p.target_change_effs).filter((e: any) => e.key === 44 && e.val > 0);
  assert.deepEqual(shields.map((e: any) => e.val), [160000]);
  const weakened = fight([], { targetSkills: [1322], rounds: 10 });
  assert.ok(weakened.ours[0].silkState.weaken.pct > 0 && weakened.ours[0].silkState.weaken.pct <= 60);
  assert.ok(weakened.hits(2)[0] > -1000 || weakened.hits(3)[0] > -1000 || weakened.hits(4)[0] > -1000);
});
