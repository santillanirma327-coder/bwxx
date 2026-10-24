import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { ActBsModule, getActBsSave, bossBuffPlan, challengeFormationError, settleActBs, resolveTerm, collectRank } from '../src/game/modules/actBs.ts';
import { createHero } from '../src/game/modules/hero.ts';
import { ourUnits, enemyUnitsFromBriefs, makeBattleRecord, calcDamage } from '../src/game/services/battle.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
import { battleTalentsOf } from '../src/game/services/battleTalents.ts';
import { addByLabel, getByLabel } from '../src/game/services/wallet.ts';

const data = new GameData('data/config');
function fixture() {
  const db = new Db(':memory:'); const repo = new Repo(db);
  const a = repo.findOrCreateAccount({ account: 'actBsFixture', zoneId: 1 });
  const row = repo.createRole({ accountId: a.id, zoneId: 1, name: 'ActBs', career: 0, sex: 1, realm: 0, lev: 100, gold: 1000 });
  const player = new Player(repo, row);
  addByLabel(player, 'gold', 1000);
  player.set('hero', { heroes: [createHero(101010, 1, 1, 1), createHero(105060, 2, 300, 10),
    createHero(105050, 3, 300, 10), createHero(105010, 4, 300, 10), createHero(205030, 5, 300, 10),
    createHero(205040, 6, 300, 10)], next_id: 7, max_num: 100, buy_count: 0 });
  player.set('formation', { pos: { '1': 1 }, bySign: { '13': { '2': 2 }, '24': { '4': 1 } } });
  const packets: any[] = []; let now = Math.floor(new Date(2026, 9, 20, 10).getTime() / 1000);
  const deps: any = { ...WORLD_DEPS(data), repo }; deps.config.openTime = 0; deps.config.newbieProtection = { enabled: false };
  const world: any = { deps, now: () => now, log: { info() {}, warn() {}, error() {} }, rankEntries: () => [{ player }] };
  const session: any = { player, world, send: (cmd: number, value: any) => packets.push({ cmd, data: structuredClone(value) }) };
  const ctx: any = { world, session, data: {}, reply: session.send };
  const handlers = new Map(); const mod = new ActBsModule(); mod.register({ on: (cmd, fn) => handlers.set(cmd, fn) });
  const call = (cmd: number, value: any = {}) => { packets.length = 0; handlers.get(cmd)({ ...ctx, cmd, data: value }); return packets.findLast(p => p.cmd === cmd)?.data; };
  call(19201); player.flush(true);
  const saved = () => getActBsSave(player);
  const choose = (buffs: Record<string, number>) => { saved().difficultyLev = 44; saved().buffs = buffs; player.markDirty('actBs'); player.flush(true); };
  const reopen = () => new Player(repo, repo.getRole(player.rid)!);
  const time = (day: number) => now = Math.floor(new Date(2026, 9, day, 10).getTime() / 1000);
  return { db, repo, player, ctx, world, call, saved, choose, packets, reopen, time };
}

test('actBs all eleven difficulty groups map to actual effects and native career one means output', () => {
  const f = fixture(); try {
    f.choose({ '1': 10014, '2': 10024, '3': 10034, '4': 10044, '5': 10054, '6': 10064, '7': 10074, '8': 10084, '9': 10094, '10': 10104, '11': 10114 });
    const p = bossBuffPlan(data, f.saved());
    assert.equal(p.maxOutputs, 2); assert.equal(p.minRealm, 5); assert.equal(p.hpPct, 200); assert.equal(p.damagePct, 200);
    assert.equal(p.initialAngerCount, 5); assert.equal(p.boss.roundAnger, 5); assert.equal(p.ours.roundHpLossPct, 25);
    assert.equal(p.ours.normalAngerCut, 2); assert.equal(p.ours.healCutPct, 50); assert.equal(p.ours.physicalCutPct, 40); assert.equal(p.ours.magicCutPct, 40);
    const units = ourUnits(f.ctx, f.player, undefined, 13, { '1': 1, '2': 2, '3': 3, '4': 4, '5': 5, '6': 6 });
    const outputs = bossBuffPlan(data, { ...f.saved(), buffs: { '2': 10024 } });
    assert.equal(challengeFormationError(data, units, outputs), '');
    const three = [...units, { ...units[0], id: 99 }]; assert.match(challengeFormationError(data, three, outputs), /最多上阵2/);
    assert.match(challengeFormationError(data, units, p), /至少上阵5/);
  } finally { f.db.close(); }
});

test('actBs fight uses native sign thirteen rather than type twenty-four, configured round limit and settlement order', () => {
  const f = fixture(); try {
    assert.equal(f.call(19203).res, 1); const b = f.packets.find(p => p.cmd === 14002).data;
    assert.equal(b.type, 21); assert.equal(b.max_round, 10); assert.ok(b.round_list.length <= 10);
    assert.deepEqual(b.role_list[0].hero_list.map((h: any) => h.id), [2]);
    assert.deepEqual(b.role_list[0].hero_list.map((h: any) => h.pos), [2]);
    assert.ok(f.packets.findIndex(p => p.cmd === 19204) < f.packets.findIndex(p => p.cmd === 14002));
    assert.deepEqual(f.reopen().get('actBs', () => ({})), f.saved());
  } finally { f.db.close(); }
});

test('actBs invalid selection, locked group, malformed or misplaced challenge list cannot alter saved difficulty', () => {
  const f = fixture(); try {
    const before = structuredClone(f.saved());
    for (const v of [{ opera_type: 2, buff_id: 10011 }, { opera_type: 1, buff_id: 10021 }, { opera_type: 1, buff_id: 99999 }])
      assert.equal(f.call(19202, v).res, 0);
    for (const buff_list of [[{ id: 10021 }], [{ id: -1 }], [{ id: 'no' }], [{ id: 10011 }, { id: 10021 }], Array(12).fill({ id: 0 })])
      assert.equal(f.call(19203, { buff_list }).res, 0);
    assert.deepEqual(f.saved(), before); assert.ok(!f.packets.some(p => p.cmd === 14002));
    assert.equal(f.call(19202, { opera_type: 1, buff_id: 10012 }).res, 1); assert.equal(f.saved().buffs['1'], 10012);
    assert.equal(f.call(19202, { opera_type: 0, buff_id: 10012 }).res, 1); assert.equal(f.saved().buffs['1'], undefined);
  } finally { f.db.close(); }
});

test('actBs empty and camp-invalid teams are rejected with no attempts or success frames', () => {
  const f = fixture(); try {
    f.player.set('formation', { pos: { '1': 1 }, bySign: { '13': {}, '24': { '1': 2 } } });
    assert.equal(f.call(19203).res, 0); assert.equal(f.saved().remainEnter, 2);
    f.player.set('formation', { pos: {}, bySign: { '13': { '1': 2 } } }); f.choose({ '3': 10031 });
    assert.equal(f.call(19203).res, 0); assert.equal(f.saved().remainEnter, 2); assert.ok(!f.packets.some(p => p.cmd === 14002));
  } finally { f.db.close(); }
});

test('actBs real loss keeps attempts and score while victory settles and unlocks once', () => {
  const f = fixture(); try {
    f.player.set('formation', { pos: {}, bySign: { '13': { '1': 1 } } });
    f.call(19203); assert.equal(f.packets.find(p => p.cmd === 14002).data.result, 0); assert.equal(f.saved().remainEnter, 2); assert.equal(f.saved().score, 0);
    f.player.set('formation', { pos: {}, bySign: { '13': { '1': 2, '2': 3, '3': 4, '4': 5, '5': 6 } } });
    // Exercise winning settlement with an explicit low-level fixture, never a production override.
    f.world.deps.data = new Proxy(data, { get(target, key) {
      if (key === 'records') return (table: string, sheet: string) => target.records<any>(table, sheet).map(r =>
        table === 'unit_data' && sheet === 'hero' && Number(r.id) === 20001 ? { ...r, lev: 1, star: 1 } : r);
      const value = (target as any)[key]; return typeof value === 'function' ? value.bind(target) : value;
    } });
    assert.equal(f.call(19203, { buff_list: [{ id: 10012 }] }).res, 1);
    const result = f.packets.find(p => p.cmd === 19204).data; assert.equal(result.is_win, 1);
    assert.equal(f.saved().remainEnter, 1); assert.equal(f.saved().difficultyLev, 2); assert.ok(f.saved().score > 100);
    assert.ok(result.unlock_buff_list.some((b: any) => b.id === 10021));
    assert.deepEqual(f.reopen().get('actBs', () => ({})), f.saved());
  } finally { f.db.close(); }
});

function controlledFight(options: { loss?: number; roundAnger?: number; normalCut?: number; healCut?: number; heal?: boolean;
  dotCut?: number; dotId?: number; controlImmunity?: boolean; controlId?: number; damageBoost?: number; directHp?: number; indirectHp?: number } = {}) {
  const f = fixture();
  f.world.deps.config.battle = { damageScale: 1, critRateBase: 0 };
  const ours = ourUnits(f.ctx, f.player, undefined, 13);
  const foes = enemyUnitsFromBriefs(f.ctx, [{ base_id: 101010, lev: 1, star: 1, pos: 1 }]);
  for (const u of [...ours, ...foes]) {
    u.hp = u.hp_max = 1000000; u.atk = 100; u.def = u.spellDef = 0; u.anger = 0; u.speed = 100;
    u.combatAttrs = new Map(); u.critRateBonus = -10000; u.dmgCut = 0;
    u.talents = battleTalentsOf(data, { base_id: 0 }); u.buffs = new Map(); u.openingShieldPct = 0;
    const info = { ...u.normal_info };
    for (const key of Object.keys(info)) { const v = (info as any)[key];
      (info as any)[key] = typeof v === 'number' ? 0 : typeof v === 'boolean' ? false : Array.isArray(v) ? [] : v; }
    info.rate = 10000; info.isMagic = false; info.scope = 0; info.buffId = 0;
    u.normal_info = { ...info }; u.anger_info = { ...info };
  }
  ours[0].challenge = { roundHpLossPct: options.loss, normalAngerCut: options.normalCut, healCutPct: options.healCut, buffIds: [31015] };
  foes[0].challenge = { roundAnger: options.roundAnger, buffIds: [31023] };
  ours[0].challenge.damagePct = options.damageBoost;
  if (options.directHp) for (const info of [ours[0].normal_info, ours[0].anger_info]) info.directHpPct = options.directHp;
  if (options.indirectHp) { ours[0].anger = 4; ours[0].talents!.maleSkillHpPct = options.indirectHp; }
  foes[0].talents!.dotDamageCutPct = options.dotCut ?? 0;
  if (options.dotId) foes[0].buffs.set(options.dotId, { src: ours[0], left: 2, duration: 2, autoId: 99, value: 100 });
  if (options.controlImmunity) foes[0].talents!.controlImmuneTypes = [1, 5, 6, 38];
  if (options.controlId) for (const info of [ours[0].normal_info, ours[0].anger_info]) {
    info.buffId = options.controlId; info.buffChance = 100; info.buffRounds = 2;
  }
  if (options.heal) {
    ours[0].hp = 500000; ours[0].normal_info.isHeal = ours[0].anger_info.isHeal = true;
    ours[0].normal_info.healTarget = ours[0].anger_info.healTarget = 'self';
    ours[0].normal_info.healPct = ours[0].anger_info.healPct = 100;
  }
  const rec: any = makeBattleRecord(f.ctx, f.player, { type: 21, stageId: 0, sceneId: 101, maxRounds: 3, ourUnits: ours, foeUnits: foes });
  return { f, rec, ours, foes };
}

test('actBs periodic life loss uses maximum HP and real frames; boss round anger changes subsequent skills', () => {
  const { f, rec, ours, foes } = controlledFight({ loss: 10, roundAnger: 2 }); try {
    assert.equal(rec.round_list.length, 3);
    const plays = rec.round_list.flatMap((r: any) => r.skill_action_list.flatMap((a: any) => a.skill_play_list));
    const losses = plays.filter((p: any) => p.skill_id === 0 && p.target_group === 1).flatMap((p: any) => p.target_change_effs).filter((e: any) => e.key === 5 && e.val === -100000);
    assert.equal(losses.length, 3);
    assert.equal(rec.round_list[1].skill_action_list.flatMap((a: any) => a.skill_play_list).find((p: any) => p.self_id === foes[0].id && p.skill_id > 0).skill_id, foes[0].anger_skill);
    assert.equal(Number(rec.our_hp_left[ours[0].id]), 1000000 - 300000 - 300);
    for (const round of rec.round_list) {
      const orders = [...round.skill_action_list, ...round.buff_action_list].map(a => a.order).sort((a, b) => a - b);
      assert.deepEqual(orders, Array.from({ length: orders.length }, (_, i) => i + 1));
    }
  } finally { f.db.close(); }
});

test('actBs boss passive descriptions give permanent four-control immunity and fifty-percent burn/poison resistance', () => {
  const t = battleTalentsOf(data, { base_id: 505010 });
  assert.deepEqual(t.controlImmuneTypes, [1, 5, 6, 38]); assert.equal(t.dotDamageCutPct, 50); assert.equal(t.artifactLifeImmune, true);
  const buffs = data.sheet<any>('skill_buff_data', 'buffData');
  for (const type of [1, 5, 6, 38]) {
    const id = Number(Object.keys(buffs).find(id => Number(buffs[id].eff_type) === type)); assert.ok(id);
    const plain = controlledFight({ controlId: id }); const immune = controlledFight({ controlId: id, controlImmunity: true });
    try {
      const adds = (rec: any) => rec.round_list.flatMap((r: any) => r.buff_action_list.flatMap((a: any) => a.buff_play_list))
        .filter((p: any) => p.buff_id === id && p.target_group === 2 && p.action_type === 1);
      assert.ok(adds(plain.rec).length > 0, `missing control fixture ${type}`); assert.equal(adds(immune.rec).length, 0);
    } finally { plain.f.db.close(); immune.f.db.close(); }
  }
  for (const type of [2, 8]) {
    const id = Number(Object.keys(buffs).find(id => Number(buffs[id].eff_type) === type));
    const plain = controlledFight({ dotId: id }); const immune = controlledFight({ dotId: id, dotCut: 50 });
    try {
      const ticks = (rec: any) => rec.round_list.flatMap((r: any) => r.buff_action_list.flatMap((a: any) => a.buff_play_list))
        .filter((p: any) => p.buff_id === id && p.action_type === 2).flatMap((p: any) => p.target_change_effs).filter((e: any) => e.val < 0).map((e: any) => e.val);
      assert.ok(ticks(plain.rec).length > 0); assert.deepEqual(ticks(immune.rec), ticks(plain.rec).map((n: number) => n / 2));
    } finally { plain.f.db.close(); immune.f.db.close(); }
  }
});

test('actBs basic anger reduction changes real skill frequency without suppressing end-round anger', () => {
  const { f, rec, ours, foes } = controlledFight({ normalCut: 2, roundAnger: 3 }); try {
    assert.equal(ours[0].anger, 0); assert.ok(foes[0].anger > 0);
    const plays = rec.round_list.flatMap((r: any) => r.skill_action_list.flatMap((a: any) => a.skill_play_list));
    assert.equal(plays.filter((p: any) => p.self_group === 1 && p.skill_id === ours[0].anger_skill).length, 0);
    assert.ok(plays.some((p: any) => p.self_group === 2 && p.skill_id === foes[0].anger_skill));
  } finally { f.db.close(); }
});

test('actBs healing reduction scales actual HP gain, playback healing and statistics together', () => {
  const plain = controlledFight({ heal: true }); const cut = controlledFight({ heal: true, healCut: 50 });
  try {
    const healing = (rec: any) => rec.round_list.flatMap((r: any) => r.skill_action_list.flatMap((a: any) => a.skill_play_list))
      .filter((p: any) => p.self_group === 1).flatMap((p: any) => p.target_change_effs).filter((e: any) => e.key === 5 && e.val > 0).map((e: any) => e.val);
    assert.ok(healing(plain.rec).length > 0); assert.deepEqual(healing(cut.rec), healing(plain.rec).map((n: number) => Math.round(n / 2)));
    assert.equal(cut.rec.hero_stat.find((s: any) => s.id === cut.ours[0].id && s.group === 1).total_heal * 2, plain.rec.hero_stat.find((s: any) => s.id === plain.ours[0].id && s.group === 1).total_heal);
  } finally { plain.f.db.close(); cut.f.db.close(); }
});

test('actBs initial anger penalty targets distinct random heroes and does not change roster', () => {
  const f = fixture(); try {
    f.choose({ '8': 10081 }); const positions = { '1': 2, '2': 3, '3': 4, '4': 5, '5': 6 };
    f.player.set('formation', { pos: {}, bySign: { '13': positions } });
    const before = ourUnits(f.ctx, f.player, undefined, 13, positions); f.call(19203);
    const roles = f.packets.find(p => p.cmd === 14002).data.role_list[0].hero_list;
    assert.equal(roles.filter((h: any) => Number(h.anger) === before.find(u => u.id === h.id)!.anger - 2).length, 2);
    assert.deepEqual(ourUnits(f.ctx, f.player, undefined, 13, positions).map(u => u.anger), before.map(u => u.anger));
  } finally { f.db.close(); }
});

test('actBs boss HP multiplier affects actual starting health rather than player stats', () => {
  const f = fixture(); try {
    f.call(19203); const base = f.packets.find(p => p.cmd === 14002).data.role_list[1].hero_list[0];
    f.choose({ '5': 10054 }); f.call(19203); const buffed = f.packets.find(p => p.cmd === 14002).data.role_list[1].hero_list[0];
    assert.equal(Number(buffed.hp_max), Number(base.hp_max) * 3);
  } finally { f.db.close(); }
});

test('actBs damage modifiers change physical and magic hits independently', () => {
  const f = fixture(); try {
    const a = ourUnits(f.ctx, f.player, undefined, 13)[0], b = enemyUnitsFromBriefs(f.ctx, [{ base_id: 505010, lev: 1, star: 1, pos: 1 }])[0];
    const plain = calcDamage(a, b, { rate: 10000, isMagic: false }, 1);
    const magic = calcDamage(a, b, { rate: 10000, isMagic: true }, 1);
    a.challenge = { physicalCutPct: 40 };
    assert.ok(Math.abs(calcDamage(a, b, { rate: 10000, isMagic: false }, 1) - plain * .6) <= 1);
    assert.equal(calcDamage(a, b, { rate: 10000, isMagic: true }, 1), magic);
    a.challenge = { damagePct: 200, magicCutPct: 40 };
    assert.ok(Math.abs(calcDamage(a, b, { rate: 10000, isMagic: true }, 1) - magic * 1.8) <= 2);
  } finally { f.db.close(); }
});

test('challenge outgoing damage boost reaches life-percentage attacks and raw indirect hits exactly once', () => {
  for (const mode of ['directHp', 'indirectHp'] as const) {
    const plain = controlledFight({ [mode]: 1 }), boosted = controlledFight({ [mode]: 1, damageBoost: 100 });
    try {
      const hits = (rec: any) => [...rec.round_list[0].skill_action_list].sort((a, b) => a.order - b.order)
        .flatMap((a: any) => a.skill_play_list).filter((p: any) => p.self_group === 1 && p.target_group === 2)
        .flatMap((p: any) => p.target_change_effs).filter((e: any) => [2, 3, 5].includes(e.key) && e.val < 0).map((e: any) => e.val);
      assert.ok(hits(plain.rec).length >= (mode === 'indirectHp' ? 2 : 1));
      assert.deepEqual(hits(boosted.rec), hits(plain.rec).map((n: number) => n * 2));
    } finally { plain.f.db.close(); boosted.f.db.close(); }
  }
});

test('actBs purchase and chest persist with resources, and repeated chest cannot grant same tier again', () => {
  const f = fixture(); try {
    f.saved().remainEnter = 1; assert.equal(f.call(19208).res, 1); assert.equal(getByLabel(f.player, 'gold'), 900);
    assert.equal(f.saved().remainEnter, 2); assert.equal(f.saved().remainBuy, 4); assert.equal(f.call(19208).res, 0);
    f.saved().score = 100; assert.equal(f.call(19205).res, 1); assert.equal(f.saved().boxType, 1); assert.equal(f.call(19205).res, 0);
    assert.deepEqual(f.reopen().get('actBs', () => ({})), f.saved());
    assert.equal(f.reopen().row.gold, f.player.row.gold);
    assert.equal(getByLabel(f.reopen(), 'gold'), getByLabel(f.player, 'gold'));
  } finally { f.db.close(); }
});

for (const [cmd, input] of [[19202, { opera_type: 1, buff_id: 10012 }], [19203, { buff_list: [{ id: 10012 }] }], [19205, {}], [19208, {}]] as const)
test(`actBs ${cmd} database failure restores cache, resources and durable state with no success`, () => {
  const f = fixture(); try {
    f.saved().score = 300; f.saved().remainEnter = 1; f.player.markDirty('actBs'); f.player.flush(true);
    const before = structuredClone(f.saved()), gold = getByLabel(f.player, 'gold');
    const save = f.repo.saveModule.bind(f.repo); f.repo.saveModule = (rid, key, value) => { save(rid, key, value); if (key === 'actBs') throw Error('injected'); };
    assert.equal(f.call(cmd, input).res, 0); assert.deepEqual(f.saved(), before); assert.equal(getByLabel(f.player, 'gold'), gold);
    assert.deepEqual(f.reopen().get('actBs', () => ({})), before); assert.equal(getByLabel(f.reopen(), 'gold'), gold);
    assert.ok(!f.packets.some(p => [14002, 19204, 10003].includes(p.cmd)));
  } finally { f.db.close(); }
});

test('actBs resets once at local 23:59 and accumulates missed daily purchase allowances up to ten', () => {
  const f = fixture(); try {
    f.saved().remainEnter = 0; f.saved().remainBuy = 0; f.saved().score = 1500;
    const dayStart = Math.floor(new Date(2026, 9, 20).getTime() / 1000);
    let now = dayStart + 23 * 3600 + 58 * 60 + 59; f.world.now = () => now;
    assert.equal(f.call(19201).remain_enter_num, 0);
    now++; let r = f.call(19201); assert.equal(r.remain_enter_num, 2); assert.equal(r.remain_buy_num, 5);
    now = dayStart + 86400; r = f.call(19201); assert.equal(r.remain_buy_num, 5); assert.equal(r.score, 1500);
    f.saved().remainBuy = 0; now += 3 * 86400; r = f.call(19201); assert.equal(r.remain_buy_num, 10);
  } finally { f.db.close(); }
});

test('actBs rejects buying attempts outside activity periods without spending gold', () => {
  const f = fixture(); try {
    f.world.deps.config.openTime = f.world.now(); f.saved().remainEnter = 0;
    assert.equal(f.call(19208).res, 0); assert.equal(getByLabel(f.player, 'gold'), 1000);
    assert.equal(f.saved().remainEnter, 0);
  } finally { f.db.close(); }
});

function scheduled(f: ReturnType<typeof fixture>, day: number) {
  const opened = Math.floor(new Date(2026, 8, 1).getTime() / 1000);
  f.world.deps.config.openTime = opened;
  f.world.now = () => opened + (day - 1) * 86400;
  f.world.getOnline = (rid: number) => rid === f.player.rid ? f.ctx.session : undefined;
  return opened;
}
function rankPlayer(f: ReturnType<typeof fixture>, name: string, score: number, time: number, term = 1003001, zone = 1) {
  const account = f.repo.findOrCreateAccount({ account: name, zoneId: zone });
  const row = f.repo.createRole({ accountId: account.id, zoneId: zone, name, career: 0, sex: 1, realm: 0, lev: 100, gold: 0 });
  const player = new Player(f.repo, row);
  player.set('actBs', { ...structuredClone(f.saved()), uniqueId: term, score, scoreTime: time });
  assert.equal(player.flush(true), true); return player;
}
test('actBs ranks only the current term and local zone, including offline ties in achievement order', () => {
  const f = fixture(); try {
    scheduled(f, 22); f.call(19201); Object.assign(f.saved(), { score: 1200, scoreTime: 20 });
    const earlier = rankPlayer(f, 'Earlier', 1200, 10), lower = rankPlayer(f, 'Below', 999, 0);
    const old = rankPlayer(f, 'OldTerm', 9000, 0, 1999002), otherZone = rankPlayer(f, 'OtherZone', 9000, 0, 1003001, 2);
    f.world.rankEntries = () => [f.player, old, lower, earlier, otherZone].map(player => ({ player }));
    const ranked = collectRank(f.ctx); assert.deepEqual(ranked.rows.map(r => r.roleId), [earlier.rid, f.player.rid]); assert.equal(ranked.mine, 2);
  } finally { f.db.close(); }
});
test('actBs scheduled ending sends configured rank mail to online and offline players exactly once', () => {
  const f = fixture(); try {
    scheduled(f, 22); f.call(19201); Object.assign(f.saved(), { score: 1500, scoreTime: 20 }); f.player.markDirty('actBs'); f.player.flush(true);
    const earlier = rankPlayer(f, 'OfflineEarlier', 1500, 10), low = rankPlayer(f, 'OfflineBelow', 999, 1);
    scheduled(f, 28); f.world.now = () => Number(f.world.deps.config.openTime) + 28 * 86400 - 1; settleActBs(f.world);
    assert.equal(f.repo.listMails(earlier.rid).length, 0);
    scheduled(f, 29); settleActBs(f.world);
    assert.match(f.repo.listMails(earlier.rid)[0].content, /第1名/); assert.match(f.repo.listMails(f.player.rid)[0].content, /第2名/);
    assert.equal(JSON.parse(f.repo.listMails(earlier.rid)[0].items).items[0].base_id, 2000131);
    assert.equal(f.repo.listMails(low.rid).length, 0); assert.ok(f.packets.some(p => p.cmd === 16000));
    const repo = new Repo(f.db); settleActBs({ ...f.world, deps: { ...f.world.deps, repo } });
    assert.equal(repo.listMails(earlier.rid).length, 1); assert.equal(repo.listMails(f.player.rid).length, 1);
  } finally { f.db.close(); }
});
test('actBs mail and settlement marker rollback together then retry after a database failure', () => {
  const f = fixture(); try {
    scheduled(f, 22); f.call(19201); f.saved().score = 1500; f.player.markDirty('actBs'); f.player.flush(true);
    scheduled(f, 29); const original = f.repo.setGlobal.bind(f.repo);
    f.repo.setGlobal = (key, value) => { original(key, value); throw Error('rank marker failed'); };
    assert.throws(() => settleActBs(f.world), /rank marker failed/);
    assert.equal(f.repo.listMails(f.player.rid).length, 0); assert.equal(f.repo.getGlobal('actBs:settled:1003001:1'), undefined);
    assert.ok(!f.packets.some(p => p.cmd === 16000)); f.repo.setGlobal = original; settleActBs(f.world);
    assert.equal(f.repo.listMails(f.player.rid).length, 1); assert.ok(f.repo.getGlobal('actBs:settled:1003001:1'));
  } finally { f.db.close(); }
});
test('actBs missed ending settles before a new term resets all progress and does not reaward after relog', () => {
  const f = fixture(); try {
    scheduled(f, 22); f.call(19201); Object.assign(f.saved(), { score: 1500, difficultyLev: 44, boxType: 4, buffs: { '1': 10011 }, remainBuy: 1 });
    f.player.markDirty('actBs'); f.player.flush(true); scheduled(f, 40);
    assert.equal(resolveTerm(f.ctx).uniqueId, 1003001); f.call(19201); assert.equal(f.saved().score, 1500);
    scheduled(f, 50); const info = f.call(19201); assert.equal(info.unique_id, 1999002);
    assert.equal(info.score, 0); assert.equal(info.difficulty_lev, 0); assert.equal(info.box_type, 0);
    assert.deepEqual(f.saved().buffs, {}); assert.equal(info.remain_enter_num, 2); assert.equal(info.remain_buy_num, 5);
    f.player.flush(true); assert.deepEqual(getActBsSave(f.reopen()), f.saved()); assert.equal(f.repo.listMails(f.player.rid).length, 1);
    f.call(19201); assert.equal(f.repo.listMails(f.player.rid).length, 1);
  } finally { f.db.close(); }
});
test('actBs perpetual fallback has no fictitious settlement deadline or ranking rewards', () => {
  const f = fixture(); try {
    f.saved().score = 5000; f.player.markDirty('actBs'); f.player.flush(true); f.world.getOnline = () => f.ctx.session;
    f.time(29); settleActBs(f.world); assert.equal(f.repo.listMails(f.player.rid).length, 0);
    f.call(19201); assert.equal(f.saved().score, 5000);
  } finally { f.db.close(); }
});
