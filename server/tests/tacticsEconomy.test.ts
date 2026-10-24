import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { TacticsModule, getTacticsSave, tacticsListOf, tacticsAttrOf, tacticsBookFcOf } from '../src/game/modules/tactics.ts';
import { createHero, getHeroes, HeroModule } from '../src/game/modules/hero.ts';
import { addItem, countItem } from '../src/game/services/item.ts';
import { addRes, getRes } from '../src/game/services/wallet.ts';
import { RES_ATTR } from '../src/game/services/attrs.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
import { encodeFrame } from '../src/net/codec.ts';
import fs from 'node:fs';
import { makeBattleRecord, ourUnits, enemyUnitsFromBriefs } from '../src/game/services/battle.ts';
import { battleTalentsOf } from '../src/game/services/battleTalents.ts';

const data = new GameData('data/config');
const schemas = JSON.parse(fs.readFileSync('data/protocol/recv.json', 'utf8'));
function fixture() {
  const db = new Db(':memory:'), repo = new Repo(db);
  const account = repo.findOrCreateAccount({ account: 'tactics-proof', zoneId: 1 });
  const row = repo.createRole({ accountId: account.id, zoneId: 1, name: 'TacProof', career: 0, sex: 1, realm: 1, lev: 160, gold: 20000 });
  const player = new Player(repo, row);
  player.set('hero', { heroes: [createHero(105060, 1, 100, 10), createHero(105070, 2, 100, 9), createHero(105060, 3, 100, 9)], next_id: 4, max_num: 100, buy_count: 0 });
  player.set('formation', { pos: { '1': 1, '2': 2 } });
  addItem(player, 8000900, 1000); addRes(player, RES_ATTR.gold, 20000);
  const packets: { cmd: number; data: any }[] = [], handlers = new Map<number, any>();
  const world: any = { deps: { ...WORLD_DEPS(data), repo }, now: () => 1800000000, log: { info() {}, error() {} }, invalidateRank() {} };
  const session: any = { player, world, send(cmd: number, value: any) {
    if (schemas[cmd]) encodeFrame(cmd, schemas[cmd], value, { fillDefaults: false });
    packets.push({ cmd, data: structuredClone(value) });
  } };
  new TacticsModule().register({ on: (cmd, handler) => handlers.set(cmd, handler) });
  const call = (cmd: number, args: Record<string, unknown> = {}) => { packets.length = 0; handlers.get(cmd)({ cmd, data: args, world, session }); return packets; };
  const last = (cmd: number) => packets.findLast(packet => packet.cmd === cmd)?.data;
  const reload = () => new Player(repo, repo.getRole(player.rid)!);
  const activate = (...ids: number[]) => { const save = getTacticsSave(player); for (const id of ids) save.activated[String(id)] = 1; player.markDirty('tactics'); };
  player.flush(true);
  return { db, repo, player, call, last, reload, activate, packets, world, session };
}

test('tactics activation uses current star and awakening, permits configured first freebies, and shows the next condition and cost', () => {
  const f = fixture(); try {
    const stones = countItem(f.player, 8000900);
    f.call(12701); let orange = f.last(12701).progress_list.find((p: any) => p.color === 4);
    assert.equal(orange.target, 0); assert.deepEqual(orange.loss, []);
    for (let i = 0; i < 2; i++) { f.call(12702, { color: 4 }); assert.equal(f.last(12702).res, 1); }
    assert.equal(countItem(f.player, 8000900), stones);
    f.call(12701); orange = f.last(12701).progress_list.find((p: any) => p.color === 4);
    assert.equal(orange.progress, 3); assert.equal(orange.target, 3); assert.equal(orange.loss[0].num, 10);
    f.call(12702, { color: 4 }); assert.equal(f.last(12702).res, 1);
    assert.equal(countItem(f.player, 8000900), stones - 10);
    f.call(12702, { color: 4 }); assert.equal(f.last(12702).res, 0);
    f.call(12702, { color: 5 }); assert.equal(f.last(12702).res, 1);
    f.call(12702, { color: 6 }); assert.equal(f.last(12702).res, 0);
    const hero = getHeroes(f.player).heroes[0]; hero.stage = 9;
    f.call(12702, { color: 6 }); assert.equal(f.last(12702).res, 0);
    hero.wake_lev = 1; f.player.markDirty('hero');
    f.call(12702, { color: 6 }); assert.equal(f.last(12702).res, 1);
    assert.deepEqual(getTacticsSave(f.reload()), getTacticsSave(f.player));
  } finally { f.db.close(); }
});

test('12703 unlocks slots by configured star awakening and gold, persists zero placeholders and rejects repeats', () => {
  const f = fixture(); try {
    const gold = getRes(f.player, RES_ATTR.gold), hero = getHeroes(f.player).heroes[0];
    f.call(12703, { hero_id: 2, pos: 2 }); assert.equal(f.last(12703).res, 0);
    f.call(12703, { hero_id: 1, pos: 3 }); assert.equal(f.last(12703).res, 0);
    f.call(12703, { hero_id: 1, pos: 2 }); assert.equal(f.last(12703).res, 1);
    assert.equal(getRes(f.player, RES_ATTR.gold), gold - 500);
    assert.deepEqual(new HeroModule().heroToProto(hero, data, f.player).tactics_list, [{ pos: 2, base_id: 0 }]);
    f.call(12703, { hero_id: 1, pos: 2 }); assert.equal(f.last(12703).res, 0);
    assert.equal(getRes(f.player, RES_ATTR.gold), gold - 500);
    hero.wake_lev = 1; f.player.markDirty('hero');
    f.call(12703, { hero_id: 1, pos: 3 }); assert.equal(f.last(12703).res, 1);
    assert.equal(getRes(f.player, RES_ATTR.gold), gold - 1500);
    assert.deepEqual(getTacticsSave(f.reload()).wear['1'], { '2': 0, '3': 0 });
  } finally { f.db.close(); }
});

test('tactics selection includes unused and worn entries with accurate suitability; wear transfer and removal refresh hero data and persist', () => {
  const f = fixture(); try {
    f.activate(8000101, 8000102, 8000103);
    f.call(12704, { hero_id: 1 });
    assert.equal(f.last(12704).list.length, 3);
    assert.equal(f.last(12704).list.find((r: any) => r.base_id === 8000101).pos, 0);
    assert.equal(f.last(12704).list.find((r: any) => r.base_id === 8000102).is_suit, 0);
    f.call(12705, { hero_id: 1, pos: 1, base_id: 8000102 }); assert.equal(f.last(12705).res, 0);
    for (const pos of [0, 4, 1.5, 2]) { f.call(12705, { hero_id: 1, pos, base_id: 8000101 }); assert.equal(f.last(12705).res, 0); }
    f.call(12705, { hero_id: 999, pos: 1, base_id: 8000101 }); assert.equal(f.last(12705).res, 0);
    f.call(12705, { hero_id: 1, pos: 1, base_id: 8000101 }); assert.equal(f.last(12705).res, 1);
    assert.deepEqual(f.last(20000).list[0].tactics_list, [{ pos: 1, base_id: 8000101 }]);
    f.call(12705, { hero_id: 2, pos: 1, base_id: 8000101 }); assert.equal(f.last(12705).res, 0);
    f.call(12704, { hero_id: 2 });
    assert.equal(f.last(12704).list.find((r: any) => r.base_id === 8000101).hero_id, 1);
    assert.equal(f.last(12704).list.find((r: any) => r.base_id === 8000102).is_suit, 1);
    f.call(12706, { src_hero_id: 1, src_pos: 1, tar_hero_id: 2, tar_pos: 1 }); assert.equal(f.last(12706).res, 1);
    assert.equal(getTacticsSave(f.player).wear['1']['1'], 0);
    assert.equal(getTacticsSave(f.player).wear['2']['1'], 8000101);
    f.call(12707, { hero_id: 2, pos: 1 }); assert.equal(f.last(12707).res, 1);
    f.call(12707, { hero_id: 2, pos: 1 }); assert.equal(f.last(12707).res, 0);
    f.call(12710); assert.deepEqual(f.last(12710).list, []);
    assert.deepEqual(getTacticsSave(f.reload()).wear['2'], { '1': 0 });
  } finally { f.db.close(); }
});

test('tactics activation and unlock roll back currency owned lists and client success after partial persistence failure', () => {
  const f = fixture(); try {
    const before = countItem(f.player, 8000900), gold = getRes(f.player, RES_ATTR.gold);
    getTacticsSave(f.player); f.player.flush(true);
    const original = f.repo.saveModule.bind(f.repo);
    f.repo.saveModule = (...args) => { original(...args); if (args[1] === 'tactics') throw new Error('after tactics saved'); };
    f.call(12702, { color: 5 }); assert.equal(f.last(12702).res, 0);
    assert.equal(countItem(f.player, 8000900), before);
    assert.deepEqual(getTacticsSave(f.player).activated, {}); assert.deepEqual(getTacticsSave(f.reload()).activated, {});
    f.call(12703, { hero_id: 1, pos: 2 }); assert.equal(f.last(12703).res, 0);
    assert.equal(getRes(f.player, RES_ATTR.gold), gold);
    assert.equal(f.last(20000), undefined); assert.deepEqual(getTacticsSave(f.reload()).wear, {});
    f.repo.saveModule = original;
    f.call(12703, { hero_id: 1, pos: 2 }); assert.equal(f.last(12703).res, 1);
    assert.equal(getRes(f.player, RES_ATTR.gold), gold - 500);
  } finally { f.db.close(); }
});

test('tactics handbook shows only collected pieces and claim rollback is retryable', () => {
  const f = fixture(); try {
    f.activate(8000101); f.call(12708);
    let book = f.last(12708).book_list.find((r: any) => r.base_id === 1);
    assert.equal(book.status, 0); assert.deepEqual(book.tactics_list, [{ base_id: 8000101 }]);
    f.call(12709, { base_id: 1 }); assert.equal(f.last(12709).res, 0);
    f.activate(8000102, 8000103); f.player.flush(true);
    const original = f.repo.saveModule.bind(f.repo);
    f.repo.saveModule = (...args) => { original(...args); if (args[1] === 'tactics') throw new Error('partial book'); };
    f.call(12709, { base_id: 1 }); assert.equal(f.last(12709).res, 0);
    assert.equal(getTacticsSave(f.reload()).bookTaken['1'], undefined);
    f.repo.saveModule = original; f.call(12709, { base_id: 1 }); assert.equal(f.last(12709).res, 1);
    f.call(12709, { base_id: 1 }); assert.equal(f.last(12709).res, 0);
    assert.equal(getTacticsSave(f.reload()).bookTaken['1'], 1);
  } finally { f.db.close(); }
});

test('legacy tactics saves without new keys or with hero-embedded slots remain readable and migrate on mutation', () => {
  const f = fixture(); try {
    const hero = getHeroes(f.player).heroes[0]; hero.tactics_list = [{ pos: 2, base_id: 0 }];
    f.player.set('tactics', { activated: { '8000101': 1 } });
    f.call(12704, { hero_id: 1 }); assert.equal(f.last(12704).list.length, 1);
    assert.deepEqual(tacticsListOf(f.player, hero), [{ pos: 2, base_id: 0 }]);
    f.call(12705, { hero_id: 1, pos: 2, base_id: 8000101 }); assert.equal(f.last(12705).res, 1);
    assert.equal(getTacticsSave(f.reload()).wear['1']['2'], 8000101);
  } finally { f.db.close(); }
});


function battle(tactics: number[], prepare?: (ours: any[], foes: any[]) => void, heroBase = 105060) {
  const f = fixture();
  try {
    const hero = createHero(heroBase, 1, 100, 5);
    f.player.set('hero', { heroes: [hero], next_id: 2, max_num: 100, buy_count: 0 });
    f.player.set('formation', { pos: { '1': 1 } });
    const save = getTacticsSave(f.player);
    for (const [i, id] of tactics.entries()) { save.activated[String(id)] = 1; (save.wear['1'] ??= {})[String(i + 1)] = id; }
    const deps = f.world.deps; deps.config.newbieProtection = { enabled: false }; deps.config.battle = { damageScale: 1, critRateBase: 0 };
    const ctx: any = { world: f.world, session: f.session };
    const ours = ourUnits(ctx, f.player);
    const briefs = [0, 1].map((_, i) => ({ base_id: 105060, lev: 100, star: 5, pos: i + 1 }));
    const foes = enemyUnitsFromBriefs(ctx, briefs, 2, 100000000, 1000);
    for (const u of [...ours, ...foes]) {
      u.atk = 10000; u.def = u.spellDef = 0; u.hp = u.hp_max = 10000000; u.speed = u.id === 1 ? 1000 : 100;
      u.anger = 0; u.critRateBonus = -100000;
      u.combatAttrs = new Map();
      for (const info of [u.normal_info, u.anger_info]) Object.assign(info, { isHeal: false, rate: 10000, scope: 4, pickCount: 1, buffId: 0, drainRate: 0 });
    }
    prepare?.(ours, foes);
    const record: any = makeBattleRecord(ctx, f.player, { type: 7, stageId: 0, sceneId: 101, ourUnits: ours, foeUnits: foes, foes: briefs });
    return { record, ours, foes, plays: (round = 1) => record.round_list[round - 1].skill_action_list.flatMap((a: any) => a.skill_play_list) };
  } finally { f.db.close(); }
}

test('control-failure tactic refunds actual skill cost once, excludes successful status normal attacks and free casts', () => {
  const run = (chance: number, immune = false, free = false, anger = 4) => battle([8000102], (ours, foes) => {
    ours[0].anger = anger; ours[0].anger_info.buffId = 101; ours[0].anger_info.buffChance = chance;
    ours[0].talents!.freeSkillChance = free ? 100 : 0;
    for (const foe of foes) if (immune) foe.talents!.controlImmuneTypes = [1];
  }, 105070);
  const refund = (f: ReturnType<typeof battle>) => f.plays().filter((p: any) => p.self_group === 1 && p.skill_id === 0 && p.target_id === 1)
    .flatMap((p: any) => p.target_change_effs).filter((e: any) => e.key === 4 && e.val === 2);
  assert.equal(refund(run(0)).length, 1); assert.equal(refund(run(100, true)).length, 1);
  assert.equal(refund(run(100)).length, 0); assert.equal(refund(run(0, false, true)).length, 0);
  assert.equal(refund(run(0, false, false, 0)).length, 0);
});

test('HOT tactic grants anger to its living caster on effective allied healing only and respects its configured chance', () => {
  const run = (chance: number, hurt: boolean, enemy = false) => battle([8000106], (ours, foes) => {
    ours[0].talents!.tacticsHotAnger!.chance = chance;
    const target = enemy ? foes[0] : ours[0]; if (hurt) target.hp = 8000000;
    target.buffs.set(401, { src: ours[0], left: 2, duration: 2, value: 10 });
  });
  const gain = (f: ReturnType<typeof battle>) => f.plays().filter((p: any) => p.self_group === 1 && p.skill_id === 0 && p.target_id === 1)
    .flatMap((p: any) => p.target_change_effs).filter((e: any) => e.key === 4 && e.val === 1);
  assert.equal(gain(run(100, true)).length, 1); assert.equal(gain(run(0, true)).length, 0);
  assert.equal(gain(run(100, false)).length, 0); assert.equal(gain(run(100, true, true)).length, 0);
});

test('enemy anger loss tactic observes actual skill costs and reductions, caps twice per round, and excludes zero loss', () => {
  const run = (anger: number, reduce = false) => battle([8000108], (ours, foes) => {
    ours[0].anger = reduce ? 4 : 0; ours[0].anger_info.targetAngerDown = reduce ? 1 : 0;
    for (const foe of foes) { foe.anger = anger; foe.talents!.extraNormal = true; }
  });
  const gain = (f: ReturnType<typeof battle>) => f.plays().filter((p: any) => p.self_group === 1 && p.skill_id === 0 && p.target_id === 1)
    .flatMap((p: any) => p.target_change_effs).filter((e: any) => e.key === 4 && e.val === 1);
  assert.equal(gain(run(4)).length, 2); assert.equal(gain(run(0)).length, 0);
  assert.equal(gain(run(8, true)).length, 2);
});

test('received direct damage tactic grants whole living team one anger at most twice each round and excludes absorbed hits', () => {
  const run = (shield: boolean) => battle([8000213], (ours, foes) => {
    ours[0].speed = -100;
    const ally = structuredClone(ours[0]); ally.id = 2; ally.pos = 2; ally.talents = battleTalentsOf(data, { base_id: 0 }); ours.push(ally);
    if (shield) { ours[0].shield = 10000000; ours[0].buffs.set(1001, { src: ours[0], left: 99, duration: 99, shieldLeft: 10000000 }); }
    for (const foe of foes) { foe.anger = 4; foe.talents!.extraNormal = true; }
  }, 105020);
  const gain = (f: ReturnType<typeof battle>, id: number) => f.plays().filter((p: any) => p.self_group === 1 && p.self_id === 1 && p.skill_id === 0 && p.target_id === id)
    .flatMap((p: any) => p.target_change_effs).filter((e: any) => e.key === 4 && e.val === 1);
  const f = run(false); assert.equal(gain(f, 1).length, 2); assert.equal(gain(f, 2).length, 2);
  assert.equal(gain(run(true), 1).length, 0);
});

test('status sacrifice tactic pays exactly fifteen percent once per successful attempt, excludes failed rolls and existing immunity', () => {
  const run = (chance: number, hp = 10000000, immune = false) => battle([8000207], (ours, foes) => {
    ours[0].hp = hp; if (immune) ours[0].talents!.controlImmuneTypes = [8];
    for (const foe of foes) { foe.normal_info.buffId = 801; foe.normal_info.buffChance = chance; foe.normal_info.buffRounds = 2; }
  });
  const costs = (f: ReturnType<typeof battle>) => f.plays().filter((p: any) => p.self_id === 1 && p.self_group === 1 && p.skill_id === 0)
    .flatMap((p: any) => p.target_change_effs).filter((e: any) => e.key === 5 && e.val === -1500000);
  assert.equal(costs(run(100)).length, 2); assert.equal(costs(run(0)).length, 0);
  assert.equal(costs(run(100, 10000000, true)).length, 0); assert.equal(costs(run(100, 1400000)).length, 0);
  const adds = run(100).record.round_list[0].buff_action_list.flatMap((a: any) => a.buff_play_list).filter((p: any) => p.buff_id === 801 && p.action_type === 1);
  assert.equal(adds.length, 0);
});

test('damage tactic applies one-round nonstacking native heal reduction and halves actual allied healing', () => {
  const run = (ids: number[]) => battle(ids, (ours, foes) => {
    foes[0].hp = 8000000; foes[1].normal_info.isHeal = true; foes[1].normal_info.healTarget = 'all';
    foes[1].normal_info.healRate = 10000; foes[1].anger_info.isHeal = true; foes[1].anger_info.healTarget = 'all';
    foes[1].anger_info.healRate = 10000;
  }, 105070);
  const heal = (f: ReturnType<typeof battle>) => f.plays().find((p: any) => p.self_id === f.foes[1].id && p.target_id === f.foes[0].id)
    .target_change_effs.find((e: any) => e.val > 0).val;
  assert.equal(heal(run([8000210])), Math.round(heal(run([])) * .5));
  const f = run([8000210]), frames = f.record.round_list[0].buff_action_list.flatMap((a: any) => a.buff_play_list).filter((p: any) => p.buff_id === 10601);
  assert.equal(frames.filter((p: any) => p.action_type === 1).length, 1);
  assert.equal(frames.filter((p: any) => p.action_type === 0).length, 1);
});

test('poison cleanup tactic damages only a living enemy carrying the wearer poison, excluding expiry and other casters', () => {
  const run = (clean: boolean, own = true) => battle([8000306], (ours, foes) => {
    foes[0].hp = 8000000; foes[0].buffs.set(201, { src: own ? ours[0] : foes[1], left: 1, duration: 1, value: 1 });
    if (clean) { foes[1].anger = 4; foes[1].talents!.tacticsSkillCleanseLowest = true; foes[1].speed = 2000; }
  }, 405080);
  const hits = (f: ReturnType<typeof battle>) => f.plays().filter((p: any) => p.self_id === 1 && p.self_group === 1 && p.skill_id === 0 && p.target_id === f.foes[0].id)
    .flatMap((p: any) => p.target_change_effs).filter((e: any) => e.key === 5 && e.val === -1500000);
  assert.equal(hits(run(true)).length, 1); assert.equal(hits(run(false)).length, 0); assert.equal(hits(run(true, false)).length, 0);
});

test('ally cleanse tactic clears matching status types only, supports two observers without loops, and excludes expiry', () => {
  const run = (clean: boolean) => battle([8000309], (ours, foes) => {
    ours[0].hp = 9000000;
    const ally = structuredClone(ours[0]); ally.id = 2; ally.pos = 2; ally.hp = 7000000; ours.push(ally);
    const cleanser = structuredClone(ours[0]); cleanser.id = 3; cleanser.pos = 3; cleanser.anger = 4; cleanser.speed = 10000;
    cleanser.talents = battleTalentsOf(data, { base_id: 0 }); cleanser.talents.tacticsSkillCleanseLowest = clean; ours.push(cleanser);
    for (const target of [ours[0], ally]) { target.buffs.set(801, { src: foes[0], left: 1, duration: 1, value: 1 }); target.buffs.set(1701, { src: foes[0], left: 20, duration: 20 }); }
  });
  const clears = (f: ReturnType<typeof battle>) => f.record.round_list[0].buff_action_list.flatMap((a: any) => a.buff_play_list).filter((p: any) => p.action_type === 0 && p.buff_id === 801);
  assert.deepEqual(clears(run(true)).map((p: any) => p.target_id).sort(), [1, 2]);
  assert.equal(clears(run(false)).length, 0);
  const f = run(true); assert.ok(f.ours[0].buffs.has(1701));
});

test('enemy barrier copy uses the granted balance and recipient boost once, without recursively copying mirrored shields', () => {
  const f = battle([8000311,8000307], (ours, foes) => {
    for (const foe of foes) { foe.talents!.tacticsCopyBarrierPct = 25; foe.talents!.tacticsBarrierBoostPct = 30; }
    foes[0].openingShieldPct = 10;
  });
  const adds = f.record.round_list[0].buff_action_list.flatMap((a: any) => a.buff_play_list).filter((p: any) => p.action_type === 1 && p.buff_id === 1001);
  assert.equal(adds.length, 1); assert.equal(adds[0].target_id, 1);
  assert.equal(adds[0].target_change_effs.find((e: any) => e.key === 44).val, 422500);
});

test('received reactivation tactic inserts one actual extra turn per round, respects chance and never revives lethal hits', () => {
  const run = (chance: number, hp = 10000000) => battle([8000320], (ours, foes) => {
    ours[0].hp = hp; ours[0].talents!.tacticsReceiveReactivate!.chance = chance;
    ours[0].talents!.tacticsReceiveReactivate!.bonus = 0;
    for (const foe of foes) { foe.anger = 4; foe.talents!.extraNormal = true; }
  });
  const casts = (f: ReturnType<typeof battle>) => f.plays().filter((p: any) => p.self_id === 1 && p.self_group === 1 && p.skill_id > 0);
  assert.equal(casts(run(100)).length, 2); assert.equal(casts(run(0)).length, 1); assert.equal(casts(run(100, 1)).length, 1);
});

test('equipped tactics provide real action anger and burn-hit anger without accepting incompatible or duplicate entries', () => {
  const normal = battle([8000101]);
  const gains = normal.plays().filter((p: any) => p.self_group === 1 && p.self_id === 1 && p.target_group === 1 && p.target_id === 1 && p.skill_id === 0)
    .flatMap((p: any) => p.target_change_effs).filter((e: any) => e.key === 4);
  assert.deepEqual(gains.map((e: any) => e.val), [1]);
  const skill = battle([8000205], ours => { ours[0].anger = 4; });
  assert.ok(skill.plays().some((p: any) => p.self_group === 1 && p.target_group === 1 && p.target_change_effs.some((e: any) => e.key === 4 && e.val === 1)));
  const burned = battle([8000103], (ours, foes) => { foes[0].buffs.set(801, { src: ours[0], left: 20, duration: 20 }); });
  assert.ok(burned.plays().some((p: any) => p.self_group === 1 && p.target_group === 1 && p.target_change_effs.some((e: any) => e.key === 4 && e.val === 1)));
  assert.equal(battleTalentsOf(data, { base_id: 105060, tactics_list: [{ pos: 1, base_id: 8000101 }, { pos: 2, base_id: 8000101 }, { pos: 3, base_id: 8000112 }] }).normalAnger, 1);
  assert.equal(battleTalentsOf(data, { base_id: 105060, tactics_list: [{ pos: 1, base_id: 8000112 }] }).tacticsAbnormalTargetDamagePct, undefined);
});

test('tactics followup damage increases the repeated normal only, and abnormal target bonus applies once across multiple statuses', () => {
  const run = (ids: number[], abnormal = false) => battle(ids, (ours, foes) => {
    ours[0].talents!.extraNormal = true; ours[0].anger = 4;
    if (abnormal) for (const bid of [101, 801]) foes[0].buffs.set(bid, { src: ours[0], left: 20, duration: 20 });
  }, 105010);
  const hit = (f: ReturnType<typeof battle>) => f.plays().filter((p: any) => p.self_group === 1 && p.self_id === 1 && p.skill_id === 1050101)
    .map((p: any) => -p.target_change_effs.find((e: any) => e.key === 2 || e.key === 3).val);
  const plain = hit(run([])), repeated = hit(run([8000104]));
  assert.ok(plain.length > 0); assert.equal(repeated[0], Math.round(plain[0] * 1.15));
  const status = hit(run([8000112], true)), statusBase = hit(run([], true));
  assert.equal(status[0], Math.round(statusBase[0] * 1.15));
});

test('tactics self-abnormal reduction and single-target-skill self-heal use actual combat frames and exclude dead units', () => {
  const incoming = (ids: number[], abnormal: boolean) => battle(ids, (ours, foes) => {
    if (abnormal) ours[0].buffs.set(801, { src: foes[0], left: 20, duration: 20 });
  }).plays().find((p: any) => p.self_group === 2 && p.target_group === 1 && p.skill_id > 0)?.target_change_effs.find((e: any) => [2, 3].includes(e.key)).val;
  assert.equal(incoming([8000111], false), incoming([], false));
  assert.equal(incoming([8000111], true), Math.round(incoming([], true) * .85));
  const run = (group: boolean, lethal = false) => battle([8000202], (ours, foes) => {
    ours[0].hp = lethal ? 100 : 4000000;
    foes[0].anger = 4; foes[0].speed = 10000;
    foes[0].anger_info.scope = group ? 6 : 1; foes[0].anger_info.pickCount = group ? 6 : 1;
    if (group) { const copy = structuredClone(ours[0]); copy.id = 2; copy.pos = 2; ours.push(copy); }
  });
  const heal = (f: ReturnType<typeof battle>) => f.plays().filter((p: any) => p.self_group === 1 && p.self_id === 1 && p.target_group === 1 && p.target_id === 1 && p.skill_id === 0)
    .flatMap((p: any) => p.target_change_effs).filter((e: any) => e.key === 5 && e.val > 0);
  assert.ok(heal(run(false)).some((e: any) => e.val === 2400000));
  assert.equal(heal(run(true)).length, 0); assert.equal(heal(run(false, true)).length, 0);
});

test('tactics flat damage attrs apply to wearer and claimed handbook stats and power remain shared without worn pieces', () => {
  const f = fixture(); try {
    const save = getTacticsSave(f.player);
    save.wear['1'] = { '1': 8000203, '2': 8000204 };
    assert.equal(tacticsAttrOf(f.player, data, 1)['125'], 1500);
    assert.equal(tacticsAttrOf(f.player, data, 1)['115'], 1500);
    assert.equal(tacticsAttrOf(f.player, data, 2)['125'], undefined);
    save.bookTaken['1'] = 1;
    for (const id of [1, 2, 3]) {
      assert.equal(tacticsAttrOf(f.player, data, id)['11'], 10000);
      assert.equal(tacticsBookFcOf(f.player, data, id), 12000);
    }
  } finally { f.db.close(); }
});

test('waiting tactics skips an unblocked low-anger turn, grants four only and casts next turn; control does not grant free anger', () => {
  const run = (controlled = false) => battle([8000105], (ours, foes) => {
    ours[0].anger = 1;
    if (controlled) ours[0].buffs.set(101, { src: foes[0], left: 20, duration: 20 });
  }, 105010);
  const f = run(); const first = f.plays().filter((p: any) => p.self_group === 1);
  assert.equal(first.filter((p: any) => p.skill_id > 0).length, 0);
  assert.deepEqual(first.flatMap((p: any) => p.target_change_effs).filter((e: any) => e.key === 4).map((e: any) => e.val), [4]);
  assert.ok(f.plays(2).some((p: any) => p.self_group === 1 && p.skill_id === f.ours[0].anger_skill));
  assert.equal(run(true).plays().filter((p: any) => p.self_group === 1).flatMap((p: any) => p.target_change_effs).filter((e: any) => e.key === 4).length, 0);
});

test('same-attacker tactics reduces subsequent damage only within that round, resets on next round, and keeps other enemies independent', () => {
  const run = (ids: number[]) => battle(ids, (ours, foes) => {
    foes[0].anger = 4; foes[0].talents!.extraNormal = true;
  });
  const hits = (f: ReturnType<typeof battle>, round: number) => f.plays(round).filter((p: any) => p.self_group === 2 && p.target_id === 1 && p.skill_id > 0)
    .map((p: any) => ({ id: p.self_id, amount: -p.target_change_effs.find((e: any) => [2, 3].includes(e.key)).val }));
  const plain = run([]), cut = run([8000110]), a = hits(plain, 1), b = hits(cut, 1);
  assert.equal(b[0].amount, a[0].amount); assert.equal(b[1].amount, Math.round(a[1].amount * .85));
  assert.equal(b[2].amount, a[2].amount); assert.equal(hits(cut, 2)[0].amount, hits(plain, 2)[0].amount);
});

test('round tactics damage stacks stop at three and action healing counts repeats but excludes skipped turns', () => {
  const f = battle([8000113, 8000114], ours => { ours[0].hp = 1000000; ours[0].anger = 4; ours[0].talents!.extraNormal = true; });
  assert.equal(f.ours[0].tacticsRoundStacks, 3); assert.equal(f.ours[0].damageStackPct, 24);
  assert.ok(f.plays().some((p: any) => p.self_group === 1 && p.skill_id === 0 && p.target_change_effs.some((e: any) => e.key === 5 && e.val === 1000000)));
  const blocked = battle([8000113], (ours, foes) => { ours[0].hp = 1000000; ours[0].buffs.set(101, { src: foes[0], left: 20, duration: 20 }); });
  assert.equal(blocked.plays().filter((p: any) => p.self_group === 1 && p.skill_id === 0).flatMap((p: any) => p.target_change_effs).filter((e: any) => e.key === 5 && e.val > 0).length, 0);
});

test('round recovery heals below half and gives a nonstacking one-round damage bonus at exactly half', () => {
  const run = (ids: number[], hp: number) => battle(ids, (ours, foes) => {
    ours[0].hp = hp; for (const foe of foes) { foe.atk = 0; foe.normal_info.isHeal = foe.anger_info.isHeal = true; }
  });
  const low = run([8000209], 4900000);
  assert.ok(low.plays().some((p: any) => p.skill_id === 0 && p.self_group === 1 && p.target_change_effs.some((e: any) => e.key === 5 && e.val === 2400000)));
  const exact = run([8000209], 5000000), plain = run([], 5000000);
  const hit = (f: ReturnType<typeof battle>, round: number) => -f.plays(round).find((p: any) => p.self_group === 1 && p.target_group === 2 && p.skill_id > 0).target_change_effs.find((e: any) => [2, 3].includes(e.key)).val;
  assert.equal(hit(exact, 1), hit(plain, 1)); assert.equal(hit(exact, 2), Math.round(hit(plain, 2) * 1.1));
  assert.equal(hit(exact, 3), Math.round(hit(plain, 3) * 1.1));
});

test('equal-anger tactics snapshots matching allies and grants owner only once even with multiple matches', () => {
  const f = battle([8000208], ours => {
    for (let i = 2; i <= 3; i++) { const clone = structuredClone(ours[0]); clone.id = i; clone.pos = i; clone.talents = battleTalentsOf(data, { base_id: 0 }); ours.push(clone); }
  }, 105020);
  const gains = f.plays().filter((p: any) => p.self_group === 1 && p.self_id === 1 && p.skill_id === 0 && p.target_group === 1)
    .flatMap((p: any) => p.target_change_effs.filter((e: any) => e.key === 4).map((e: any) => [p.target_id, e.val]));
  assert.deepEqual(gains, [[1, 2], [2, 2], [3, 2]]);
});

test('ally-death tactics caps at two, death anger sharing uses remaining anger and never counts dead recipients', () => {
  const f = battle([8000107], (ours, foes) => {
    ours[0].speed = 0;
    for (let i = 2; i <= 4; i++) {
      const clone = structuredClone(ours[0]); clone.id = i; clone.pos = i; clone.hp = 1; clone.anger = i === 2 ? 3 : 0;
      clone.talents = battleTalentsOf(data, { base_id: 105020, tactics_list: i === 2 ? [{ pos: 1, base_id: 8000109 }] : [] }); ours.push(clone);
    }
    foes[0].speed = 10000; foes[0].anger = 4; foes[0].anger_info.scope = 6; foes[0].anger_info.pickCount = 6;
  });
  assert.equal(f.ours[0].tacticsDeathStacks, 2); assert.equal(f.ours[0].damageStackPct, 24);
  const share = f.plays().filter((p: any) => p.self_group === 1 && p.self_id === 2 && p.skill_id === 0 && p.target_group === 1);
  assert.deepEqual(share.map((p: any) => [p.target_id, p.target_change_effs.find((e: any) => e.key === 4)?.val]), [[1, 6]]);
});

test('skill tactics reduces highest enemy anger before attack, respects immunity and never triggers on normal attack', () => {
  const run = (skill: boolean, immune = false) => battle([8000201], (ours, foes) => {
    ours[0].anger = skill ? 4 : 0; foes[0].anger = 3; foes[1].anger = 8; foes[1].talents!.angerImmune = immune;
  }, 105070);
  const down = (f: ReturnType<typeof battle>) => f.plays().filter((p: any) => p.self_group === 1 && p.skill_id === 0 && p.target_group === 2)
    .flatMap((p: any) => p.target_change_effs.filter((e: any) => e.key === 4 && e.val < 0).map((e: any) => [p.target_id, e.val]));
  assert.deepEqual(down(run(true)), [[90001, -2]]); assert.deepEqual(down(run(false)), []); assert.deepEqual(down(run(true, true)), []);
  const frames = run(true).record.round_list[0].skill_action_list;
  const reduction = frames.find((a: any) => a.skill_play_list.some((p: any) => p.skill_id === 0 && p.target_group === 2 && p.target_id === 90001));
  const cast = frames.find((a: any) => a.skill_play_list.some((p: any) => p.self_group === 1 && p.skill_id > 0));
  assert.ok(reduction.order < cast.order, 'wire order places anger reduction before the cast');
});

test('gender tactics cuts male direct damage, grants one anger per female hit and realm-action bonus excludes self and caps at four', () => {
  const run = (ids: number[], female: boolean) => battle(ids, (_ours, foes) => { if (female) for (const foe of foes) foe.base_id = 305030; });
  const incoming = (f: ReturnType<typeof battle>) => -f.plays().find((p: any) => p.self_group === 2 && p.skill_id > 0).target_change_effs.find((e: any) => [2, 3].includes(e.key)).val;
  assert.equal(incoming(run([8000301], false)), Math.round(incoming(run([], false)) * .8));
  const female = run([8000301], true); assert.equal(incoming(female), incoming(run([], true)));
  assert.equal(female.plays().filter((p: any) => p.self_id === 1 && p.skill_id === 0).flatMap((p: any) => p.target_change_effs).filter((e: any) => e.key === 4 && e.val === 1).length, 2);
  const same = battle([8000312], ours => {
    for (let i = 2; i <= 3; i++) { const clone = structuredClone(ours[0]); clone.id = i; clone.pos = i; clone.realm = i === 2 ? ours[0].realm : 4; clone.talents = battleTalentsOf(data, { base_id: 0 }); ours.push(clone); }
  }, 105010);
  assert.equal(same.ours[0].tacticsRealmStacks, 4); assert.equal(same.ours[0].damageStackPct, 32);
  assert.equal(battle([8000312], undefined, 105010).ours[0].tacticsRealmStacks, undefined);
});

test('abnormal-target tactics excludes burn alone and single-skill heal excludes an area skill with only one target left', () => {
  const run = (ids: number[]) => battle(ids, (ours, foes) => { foes[0].buffs.set(801, { src: ours[0], left: 20, duration: 20 }); }, 105010);
  const hit = (f: ReturnType<typeof battle>) => f.plays().find((p: any) => p.self_group === 1 && p.skill_id > 0).target_change_effs.find((e: any) => [2, 3].includes(e.key)).val;
  assert.equal(hit(run([8000112])), hit(run([])));
  const area = battle([8000202], (ours, foes) => { ours[0].hp = 4000000; foes[0].anger = 4; foes[0].speed = 10000; foes[0].anger_info.scope = 6; foes[0].anger_info.pickCount = 6; });
  assert.equal(area.plays().filter((p: any) => p.self_group === 1 && p.skill_id === 0).flatMap((p: any) => p.target_change_effs).filter((e: any) => e.key === 5 && e.val > 0).length, 0);
});

test('low-anger tactics casts at zero to three anger without a negative balance and reduces damage by the configured missing anger', () => {
  const run = (anger: number, muted = false) => battle([8000303], (ours, foes) => {
    ours[0].anger = anger; if (muted) ours[0].buffs.set(601, { src: foes[0], left: 20, duration: 20 });
  });
  const damage = (f: ReturnType<typeof battle>) => -f.plays().find((p: any) => p.self_group === 1 && p.skill_id > 0).target_change_effs.find((e: any) => [2, 3].includes(e.key)).val;
  const full = damage(run(4));
  for (const anger of [0, 1, 2, 3]) {
    const f = run(anger), play = f.plays().find((p: any) => p.self_group === 1 && p.skill_id > 0);
    assert.equal(play.skill_id, f.ours[0].anger_skill);
    assert.equal(damage(f), Math.round(full * (1 - .15 * (4 - anger))));
    assert.equal(play.self_change_effs.find((e: any) => e.key === 9).val, -anger); assert.ok(f.ours[0].anger >= 0);
  }
  const muted = run(0, true); assert.ok(muted.plays().some((p: any) => p.self_group === 1 && p.skill_id === muted.ours[0].normal_skill));
});

test('burn-view tactics activates burn-only damage and anger without adding a real burn status to the enemy', () => {
  const run = (ids: number[]) => battle(ids, ours => { ours[0].talents!.burnNormalDamagePct = 20; });
  const plain = run([8000103]), treated = run([8000305, 8000103]);
  const hit = (f: ReturnType<typeof battle>) => -f.plays().find((p: any) => p.self_group === 1 && p.skill_id > 0).target_change_effs.find((e: any) => [2, 3].includes(e.key)).val;
  assert.equal(hit(treated), Math.round(hit(plain) * 1.2));
  assert.ok(treated.plays().some((p: any) => p.self_group === 1 && p.skill_id === 0 && p.target_change_effs.some((e: any) => e.key === 4 && e.val === 1)));
  assert.equal(treated.record.round_list.flatMap((r: any) => r.buff_action_list).length, 0);
});

test('idle-turn tactics grants two anger and exactly one whole next round of stated status immunity without clearing existing control', () => {
  const f = battle([8000206], (ours, foes) => {
    ours[0].buffs.set(101, { src: foes[0], left: 20, duration: 20 });
    for (const foe of foes) { foe.normal_info.buffId = 801; foe.normal_info.buffChance = 100; foe.normal_info.buffRounds = 2; }
  });
  assert.ok(f.plays().some((p: any) => p.self_group === 1 && p.skill_id === 0 && p.target_change_effs.some((e: any) => e.key === 4 && e.val === 2)));
  const adds = (round: number, bid: number) => f.record.round_list[round - 1].buff_action_list.flatMap((a: any) => a.buff_play_list).filter((p: any) => p.action_type === 1 && p.buff_id === bid && p.target_id === 1);
  assert.ok(adds(1, 10501).length); assert.equal(adds(2, 801).length, 0);
  assert.ok(f.ours[0].buffs.has(101));
});

test('half-HP recovery removes only the six stated abnormalities once per round, never heals lethal damage or triggers from initial low HP', () => {
  const run = (start: number, attack: number) => battle([8000211], (ours, foes) => {
    ours[0].hp = start; ours[0].speed = -1;
    ours[0].buffs.set(801, { src: foes[0], left: 20, duration: 20, value: 1 });
    ours[0].buffs.set(1701, { src: foes[0], left: 20, duration: 20 });
    for (const foe of foes) { foe.atk = attack; foe.speed = 10000; }
  });
  const f = run(5004000, 10000);
  const heal = (f: ReturnType<typeof battle>) => f.plays().filter((p: any) => p.self_group === 1 && p.skill_id === 0).flatMap((p: any) => p.target_change_effs).filter((e: any) => e.key === 5 && e.val === 1800000);
  assert.equal(heal(f).length, 1);
  const clears = f.record.round_list[0].buff_action_list.flatMap((a: any) => a.buff_play_list).filter((p: any) => p.action_type === 0).map((p: any) => p.buff_id);
  assert.ok(clears.includes(801)); assert.ok(!clears.includes(1701));
  assert.equal(heal(run(100, 10000)).length, 0); assert.equal(heal(run(4000000, 10000)).length, 0);
});

test('skill cleanse tactics chooses lowest absolute HP and clears poison burn and control while keeping unrelated statuses', () => {
  const f = battle([8000212], (ours, foes) => {
    ours[0].anger = 4; ours[0].speed = 10000;
    const ally = structuredClone(ours[0]); ally.id = 2; ally.pos = 2; ally.hp = 2000000; ally.talents = battleTalentsOf(data, { base_id: 0 }); ours.push(ally);
    for (const bid of [101, 201, 601, 801, 1701]) ally.buffs.set(bid, { src: foes[0], left: 20, duration: 20 });
  }, 105020);
  const clears = f.record.round_list[0].buff_action_list.flatMap((a: any) => a.buff_play_list).filter((p: any) => p.action_type === 0 && p.target_id === 2).map((p: any) => p.buff_id);
  for (const bid of [101, 201, 601, 801]) assert.ok(clears.includes(bid), 'must clear ' + bid);
  assert.ok(!clears.includes(1701));
});

test('damage-to-barrier tactics uses actual dealt damage and recipient boost; barriers reduce incoming damage before absorption', () => {
  const f = battle([8000317, 8000307, 8000318], ours => { ours[0].hp = 8000000; }, 105010);
  const hit = f.plays().find((p: any) => p.self_group === 1 && p.skill_id > 0);
  const damage = -hit.target_change_effs.find((e: any) => [2, 3].includes(e.key)).val;
  const shields = f.record.round_list[0].buff_action_list.flatMap((a: any) => a.buff_play_list).filter((p: any) => p.target_id === 1 && p.action_type === 1).flatMap((p: any) => p.target_change_effs).filter((e: any) => e.key === 44);
  assert.equal(shields[0].val, Math.round(damage * .12 * 1.3));
  const incoming = -f.plays().find((p: any) => p.self_group === 2 && p.skill_id > 0).target_change_effs.find((e: any) => [2, 3].includes(e.key)).val;
  const plain = battle([], ours => { ours[0].hp = 8000000; }, 105010);
  const baseline = -plain.plays().find((p: any) => p.self_group === 2 && p.skill_id > 0).target_change_effs.find((e: any) => [2, 3].includes(e.key)).val;
  assert.equal(incoming, Math.round(baseline * .76));
});

test('half-HP barrier triggers once per round from real damage, preserves lethal death and does not activate merely for starting hurt', () => {
  const run = (start: number) => battle([8000310], (ours, foes) => { ours[0].hp = start; ours[0].speed = -1; for (const foe of foes) foe.speed = 10000; });
  const shields = (f: ReturnType<typeof battle>) => f.record.round_list[0].buff_action_list.flatMap((a: any) => a.buff_play_list).filter((p: any) => p.target_id === 1 && p.action_type === 1).flatMap((p: any) => p.target_change_effs).filter((e: any) => e.key === 44);
  assert.deepEqual(shields(run(5004000)).map((e: any) => e.val), [2700000]);
  assert.equal(shields(run(100)).length, 0); assert.equal(shields(run(4000000)).length, 0);
});

test('healing-skill same-realm barrier applies only to actual allied skill targets and scales by recipient barrier bonus', () => {
  const f = battle([8000308], ours => {
    const owner = ours[0]; owner.anger = 4; owner.hp = 8000000; owner.anger_info.isHeal = true; owner.anger_info.healTarget = 'all'; owner.anger_info.healRate = 10000;
    for (let i = 2; i <= 3; i++) { const ally = structuredClone(owner); ally.id = i; ally.pos = i; ally.realm = i === 2 ? owner.realm : 4;
      ally.talents = battleTalentsOf(data, { base_id: 105060, tactics_list: [{ pos: 1, base_id: 8000307 }] }); ours.push(ally); }
  }, 105050);
  const adds = f.record.round_list[0].buff_action_list.flatMap((a: any) => a.buff_play_list).filter((p: any) => p.action_type === 1 && p.buff_id === 1001 && p.caster_id === 1);
  assert.deepEqual(adds.map((p: any) => [p.target_id, p.target_change_effs.find((e: any) => e.key === 44)?.val]), [[1, 1500000], [2, 1950000]]);
});

test('shield-bypass tactics preserves half direct damage through a large shield and emits the exact HP and shield ledger', () => {
  const run = (shield: number, invincible = false) => battle([8000313], (ours, foes) => {
    foes[0].shield = shield; foes[0].invincible = invincible;
    if (shield) foes[0].buffs.set(1512, { src: foes[0], left: 20, duration: 20, shieldLeft: shield });
  }, 105010);
  const bare = run(0), protectedHit = run(1000000);
  const first = (f: ReturnType<typeof battle>) => f.plays().find((p: any) => p.self_group === 1 && p.skill_id > 0);
  const amount = -first(bare).target_change_effs.find((e: any) => [2, 3].includes(e.key)).val;
  assert.equal(-first(protectedHit).target_change_effs.find((e: any) => [2, 3].includes(e.key)).val, amount / 2);
  const bypass = protectedHit.plays().find((p: any) => p.self_group === 1 && p.skill_id === 0 && p.target_group === 2);
  assert.equal(bypass.target_change_effs.find((e: any) => e.key === 5).val, -amount / 2);
  assert.equal(Math.abs(first(run(1000000, true)).target_change_effs.find((e: any) => [2, 3].includes(e.key)).val), 0);
});

test('first-output-skill tactics beats guaranteed hit once per round and does not consume its protection against normal attacks or control heroes', () => {
  const run = (repeat = false, control = false) => battle([8000314], (ours, foes) => {
    foes[0].anger = 4; foes[0].talents!.alwaysHit = true;
    foes[0].base_id = 105010;
    if (repeat) foes[0].talents!.repeatSkill = { chance: 100, rate: 1, onKill: false, isMagic: false };
    if (control) foes[0].base_id = 105070;
  });
  const f = run(true), hits = f.plays().filter((p: any) => p.self_group === 2 && p.self_id === 90000 && p.skill_id === f.foes[0].anger_skill);
  assert.ok(hits[0].target_change_effs.some((e: any) => e.key === 1));
  assert.ok(hits[1].target_change_effs.some((e: any) => [2, 3].includes(e.key) && e.val < 0));
  assert.ok(!run(false, true).plays().find((p: any) => p.self_group === 2 && p.self_id === 90000 && p.skill_id > 0).target_change_effs.some((e: any) => e.key === 1));
});

test('borrow tactics chooses the highest same-realm donor retaining four, caps its bonus and rejects short or different-realm donors', () => {
  const run = (ownerAnger: number, donorAnger: number, realm = 1, ids = [8000315]) => battle(ids, ours => {
    ours[0].anger = ownerAnger;
    const donor = structuredClone(ours[0]); donor.id = 2; donor.pos = 2; donor.anger = donorAnger; donor.realm = realm; donor.speed = -1; donor.talents = battleTalentsOf(data, { base_id: 0 }); ours.push(donor);
  }, 105010);
  const f = run(1, 9), normal = run(4, 9, 1, []);
  const damage = (f: ReturnType<typeof battle>) => -f.plays().find((p: any) => p.self_group === 1 && p.self_id === 1 && p.skill_id > 0).target_change_effs.find((e: any) => [2, 3].includes(e.key)).val;
  assert.equal(damage(f), Math.round(damage(normal) * 1.36));
  assert.ok(f.plays().some((p: any) => p.self_id === 2 && p.skill_id === 0 && p.target_id === 2 && p.target_change_effs.some((e: any) => e.key === 4 && e.val === -3)));
  for (const rejected of [run(1, 6), run(1, 10, 4)]) assert.ok(rejected.plays().some((p: any) => p.self_group === 1 && p.self_id === 1 && p.skill_id === rejected.ours[0].normal_skill));
  const capped = run(0, 9); assert.equal(damage(capped), Math.round(damage(normal) * 1.36));
});

test('overheal barrier uses only skill healing overflow, applies recipient boost, and ignores normal healing', () => {
  const run = (skill: boolean) => battle([8000302], ours => {
    ours[0].anger = skill ? 4 : 0; ours[0].hp = ours[0].hp_max - 100;
    ours[0].talents!.tacticsBarrierBoostPct = 30;
    for (const info of [ours[0].normal_info, ours[0].anger_info]) { info.isHeal = true; info.healTarget = 'self'; info.healRate = 10000; }
  }, 105050);
  const adds = (f: ReturnType<typeof battle>) => f.record.round_list[0].buff_action_list.flatMap((a: any) => a.buff_play_list).filter((p: any) => p.action_type === 1 && p.buff_id === 1001);
  assert.equal(adds(run(true))[0].target_change_effs.find((e: any) => e.key === 44).val, Math.round(9900 * .16 * 1.3));
  assert.equal(adds(run(false)).length, 0);
});

test('ally repeated casts add barriers at most three times in a round without counting normal turns or the wearer own actions', () => {
  const f = battle([8000304], ours => {
    const ally = structuredClone(ours[0]); ally.id = 2; ally.pos = 2; ally.anger = 4;
    ally.talents = battleTalentsOf(data, { base_id: 0 }); ally.talents.extraNormal = true;
    ally.talents.repeatSkill = { chance: 100, rate: 1, onKill: false, isMagic: false };
    ally.talents.weaponFollowSkill = { chance: 100, onKill: false, rate: 100, count: 1 }; ours.push(ally);
  });
  const adds = f.record.round_list[0].buff_action_list.flatMap((a: any) => a.buff_play_list).filter((p: any) => p.action_type === 1 && p.buff_id === 1001 && p.target_id === 1);
  assert.equal(adds.length, 3); assert.equal(adds[0].target_change_effs.find((e: any) => e.key === 44).val, 1500000);
  const own = battle([8000304], ours => { ours[0].anger = 4; ours[0].talents!.extraNormal = true; });
  assert.equal(own.record.round_list[0].buff_action_list.flatMap((a: any) => a.buff_play_list).filter((p: any) => p.buff_id === 1001).length, 0);
});

test('received damage creates barrier on lowest other ally using actual damage and boosts recipient shield only once', () => {
  const f = battle([8000319], ours => {
    const ally = structuredClone(ours[0]); ally.id = 2; ally.pos = 2; ally.hp = 3000000;
    ally.talents = battleTalentsOf(data, { base_id: 0 }); ally.talents.tacticsBarrierBoostPct = 30; ours.push(ally);
  }, 105020);
  const damage = -f.plays().find((p: any) => p.self_group === 2 && p.target_id === 1 && p.skill_id > 0).target_change_effs.find((e: any) => [2, 3].includes(e.key)).val;
  const first = f.record.round_list[0].buff_action_list.flatMap((a: any) => a.buff_play_list).find((p: any) => p.action_type === 1 && p.buff_id === 1001);
  assert.equal(first.target_id, 2); assert.equal(first.target_change_effs.find((e: any) => e.key === 44).val, Math.round(damage * .3 * 1.3));
});

test('crit team barrier uses 6 percent with same-realm 50 percent enhancement and is absent on noncritical damage', () => {
  const run = (crit: boolean) => battle([8000321], (ours, foes) => {
    ours[0].talents!.tacticsCritTeamBarrier!.chance = 100;
    const ally = structuredClone(ours[0]); ally.id = 2; ally.pos = 2; ally.realm = 4; ally.talents = battleTalentsOf(data, { base_id: 0 }); ours.push(ally);
    for (const foe of foes) foe.talents!.alwaysCrit = crit;
  }, 105020);
  const adds = (f: ReturnType<typeof battle>) => f.record.round_list[0].buff_action_list.flatMap((a: any) => a.buff_play_list).filter((p: any) => p.action_type === 1 && p.buff_id === 1001);
  assert.deepEqual(adds(run(true)).slice(0, 2).map((p: any) => [p.target_id, p.target_change_effs.find((e: any) => e.key === 44)?.val]), [[1, 900000], [2, 600000]]);
  assert.equal(adds(run(false)).length, 0);
});

test('round realm critical bonus counts only living other allies of the wearer realm and refreshes without cumulative rounds', () => {
  const f = battle([8000322], ours => {
    for (let i = 2; i <= 3; i++) { const clone = structuredClone(ours[0]); clone.id = i; clone.pos = i; clone.realm = i === 2 ? ours[0].realm : 4; clone.talents = battleTalentsOf(data, { base_id: 0 }); ours.push(clone); }
  }, 105020);
  for (const ally of f.ours) assert.equal(ally.tacticsRoundCrit!.pct, 10);
  assert.equal(battle([8000322], undefined, 105020).ours[0].tacticsRoundCrit!.pct, 0);
});

test('anger-round tactic cleanses when spent exceeds the round and increases skill damage when spent is at most the round', () => {
  const run = (ids: number[], anger: number) => battle(ids, (ours, foes) => { ours[0].anger = anger; ours[0].buffs.set(801, { src: foes[0], left: 20, duration: 20, value: 1 }); });
  const clean = run([8000214], 4);
  assert.ok(clean.record.round_list[0].buff_action_list.flatMap((a: any) => a.buff_play_list).some((p: any) => p.action_type === 0 && p.buff_id === 801));
  const free = battle([8000214], ours => { ours[0].anger = 4; ours[0].talents!.freeSkillChance = 100; });
  const base = battle([], ours => { ours[0].anger = 4; ours[0].talents!.freeSkillChance = 100; });
  const hit = (f: ReturnType<typeof battle>) => -f.plays().find((p: any) => p.self_group === 1 && p.skill_id > 0).target_change_effs.find((e: any) => [2, 3].includes(e.key)).val;
  assert.equal(hit(free), Math.round(hit(base) * 1.15));
});
