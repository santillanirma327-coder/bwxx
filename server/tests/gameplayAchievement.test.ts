import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { AchieveModule, getAchieveSave } from '../src/game/modules/achieve.ts';
import { GeneralModule } from '../src/game/modules/general.ts';
import { HeroModule, createHero, getHeroes } from '../src/game/modules/hero.ts';
import { TravelModule } from '../src/game/modules/travel.ts';
import { TacticsModule, getTacticsSave } from '../src/game/modules/tactics.ts';
import { gameplayAchievementProgress } from '../src/game/services/achievementProgress.ts';
import { addItem, countItem, getBag } from '../src/game/services/item.ts';
import { addRes, getByLabel, getWallet } from '../src/game/services/wallet.ts';
import { RES_ATTR } from '../src/game/services/attrs.ts';
import { bootstrapSystemSync } from '../src/game/services/systemSync.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';

const data = new GameData('data/config');
function fixture() {
  const db = new Db(':memory:'), repo = new Repo(db);
  const a = repo.findOrCreateAccount({ account: 'gameplay-achievements', zoneId: 1 });
  const player = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: 'Progress', lev: 200, career: 0, sex: 1, realm: 0, gold: 0 }));
  const packets: { cmd: number; data: any }[] = [], handlers = new Map<number, any>();
  const world: any = { deps: { ...WORLD_DEPS(data), repo }, now: () => Date.parse('2026-10-23T02:00:00Z') / 1000,
    log: { info() {}, warn() {}, error() {} }, getOnline: () => session, invalidateRank() {} };
  const session: any = { player, world, send(cmd: number, value: any) { packets.push({ cmd, data: structuredClone(value) }); } };
  for (const mod of [new AchieveModule(), new GeneralModule(), new HeroModule(), new TravelModule(), new TacticsModule()])
    mod.register({ on: (cmd, fn) => handlers.set(cmd, fn) });
  player.set('hero', { heroes: [createHero(101010, 1, 1, 1)], next_id: 2, max_num: 100, buy_count: 0 });
  player.set('formation', { pos: {} });
  getWallet(player); getBag(player); gameplayAchievementProgress(player); getAchieveSave(player); player.flush(true);
  const call = (cmd: number, args = {}) => { packets.length = 0; handlers.get(cmd)({ cmd, data: args, session, world }); };
  const last = (cmd: number) => packets.findLast(p => p.cmd === cmd)?.data;
  const entry = (id: number) => last(12501).achieve_list.find((e: any) => e.id === id);
  const reload = () => new Player(repo, repo.getRole(player.rid)!);
  const snapshot = (p = player) => structuredClone({ progress: gameplayAchievementProgress(p), heroes: getHeroes(p), bag: getBag(p), wallet: getWallet(p), travel: p.get('travel', () => ({})) });
  return { db, repo, player, session, world, call, last, entry, reload, snapshot, packets };
}
function travelFixture(f: ReturnType<typeof fixture>) {
  const baseIds = [105020, 205010, 305010, 405010];
  f.player.set('hero', { heroes: Array.from({ length: 12 }, (_, i) => createHero(baseIds[i % 4], i + 1, 100, 6)), next_id: 13, max_num: 100, buy_count: 0 });
  f.player.set('travel', { day: '2026-10-23', seq: 4, freeUsed: 0, lastRefresh: 0, finished: [], events:
    [4, 5, 6].map((rare_id, i) => ({ id: i + 1, base_id: [100019, 100025, 100031][i], rare_id,
      cond_ids: rare_id === 4 ? [3, 6, 7] : [rare_id - 1, 6, 7, 8], hero_ids: [], accept_time: 0, finish_time: 0, done: false })) });
  addRes(f.player, RES_ATTR.travel, 22000); f.player.flush(true);
}

test('real general ten-draw counts ten, exact rewards claim once and persist after cold reload', () => {
  const f = fixture(); try {
    addItem(f.player, 1000120, 10); f.call(30301, { realm_id: 1, times: 10 }); assert.equal(f.last(30301).res, 1);
    assert.equal(gameplayAchievementProgress(f.reload()).generalDraws, 10);
    f.call(12501); assert.equal(f.entry(1701).status, 1); assert.equal(f.entry(1702).progress, 10); assert.equal(f.entry(1703).status, 0);
    f.call(12503, { id: 1701 }); assert.equal(f.last(12503).res, 1);
    assert.equal(countItem(f.reload(), 1000120), 1); assert.equal(getByLabel(f.reload(), 'coin'), 100000);
    f.session.player = f.reload(); f.call(12503, { id: 1701 }); assert.equal(f.last(12503).res, 0);
    assert.equal(countItem(f.reload(), 1000120), 1); assert.equal(getByLabel(f.reload(), 'coin'), 100000);
  } finally { f.db.close(); }
});

test('sacrifice counts actual removed heroes across batches; duplicate and rejected requests do not add', () => {
  const f = fixture(); try {
    f.player.set('hero', { heroes: Array.from({ length: 11 }, (_, i) => createHero(101010, i + 1, 1, 1)), next_id: 12, max_num: 100, buy_count: 0 });
    const ids = Array.from({ length: 8 }, (_, i) => ({ id: i + 2 }));
    f.call(20012, { ids }); assert.equal(f.last(20012).res, 1); assert.equal(gameplayAchievementProgress(f.reload()).sacrificedHeroes, 8);
    f.call(20012, { ids }); assert.equal(f.last(20012).res, 0);
    f.call(12501); assert.equal(f.entry(2001).progress, 8); assert.equal(f.entry(2001).status, 0);
    f.call(20012, { ids: [{ id: 10 }, { id: 11 }] }); assert.equal(f.last(20012).res, 1);
    f.call(12501); assert.equal(f.entry(2001).progress, 10); assert.equal(f.entry(2001).status, 1); assert.equal(f.entry(2002).status, 0);
    const coin = getByLabel(f.reload(), 'coin'); f.call(12503, { id: 2001 }); assert.equal(f.last(12503).res, 1);
    assert.equal(countItem(f.reload(), 1000080), 1); assert.equal(getByLabel(f.reload(), 'coin') - coin, 50000);
    assert.equal(gameplayAchievementProgress(f.reload()).sacrificedHeroes, 10);
  } finally { f.db.close(); }
});

test('native orange/red rarity 5/6 count on acceptance separately; purple 4, query and duplicate do not count', () => {
  const f = fixture(); try {
    travelFixture(f);
    for (const [id, heroes] of [[1, [1, 2, 3]], [2, [5, 6, 7, 8]], [3, [9, 10, 11, 12]]] as const) {
      f.call(30202, { id, hero_id_list: heroes.map(id => ({ id })) }); assert.equal(f.last(30202).res, 1);
      f.call(30202, { id, hero_id_list: heroes.map(id => ({ id })) }); assert.equal(f.last(30202).res, 0);
    }
    f.call(12501); assert.equal(f.entry(1801).progress, 1); assert.equal(f.entry(1901).progress, 1);
    assert.equal(f.entry(1802).status, 0); assert.equal(f.entry(1902).status, 0);
    const progress = structuredClone(gameplayAchievementProgress(f.player));
    f.call(30201); f.call(12501); assert.deepEqual(gameplayAchievementProgress(f.reload()), progress);
    f.call(12503, { id: 1801 }); assert.equal(f.last(12503).res, 1);
    f.call(12503, { id: 1901 }); assert.equal(f.last(12503).res, 1);
    assert.equal(countItem(f.reload(), 1000160), 3); assert.equal(getByLabel(f.reload(), 'coin'), 150000);
    f.call(30203, { id: 2 }); assert.equal(f.last(30203).res, 0);
    assert.deepEqual(gameplayAchievementProgress(f.reload()), progress);
  } finally { f.db.close(); }
});

for (const action of ['general', 'sacrifice', 'travel'] as const) test(`${action} partial write rolls progress and all resources back, publishes no phantom achievement, retry counts once`, async () => {
  const f = fixture(); try {
    let cmd: number, args: any;
    if (action === 'general') { addItem(f.player, 1000120, 10); cmd = 30301; args = { realm_id: 1, times: 10 }; }
    else if (action === 'sacrifice') { cmd = 20012; args = { ids: [{ id: 1 }] }; }
    else { travelFixture(f); cmd = 30202; args = { id: 2, hero_id_list: [5, 6, 7, 8].map(id => ({ id })) }; }
    f.call(12501); f.snapshot(); f.player.flush(true);
    bootstrapSystemSync(f.world); await new Promise(r => setTimeout(r, 15));
    const before = f.snapshot(), saveModule = f.repo.saveModule.bind(f.repo);
    f.repo.saveModule = (rid, key, value) => { saveModule(rid, key, value); if (key === 'gameplayAchievementProgress') throw Error('injected progress write'); };
    f.call(cmd, args); assert.equal(f.last(cmd).res, 0);
    await new Promise(r => setTimeout(r, 15)); assert.equal(f.packets.filter(p => p.cmd === 12501).length, 0);
    assert.deepEqual(f.snapshot(), before); assert.deepEqual(f.snapshot(f.reload()), before);
    f.repo.saveModule = saveModule; f.call(cmd, args); assert.equal(f.last(cmd).res, 1);
    await new Promise(r => setTimeout(r, 15)); assert.ok(f.last(12501));
    assert.equal(gameplayAchievementProgress(f.reload())[action === 'general' ? 'generalDraws' : action === 'sacrifice' ? 'sacrificedHeroes' : 'travelOrange'], action === 'general' ? 10 : 1);
  } finally { bootstrapSystemSync(null as any); f.db.close(); }
});

test('old roster, fragments and finished IDs cannot fabricate missing action history or revoke already earned achievements', () => {
  const f = fixture(); try {
    f.player.set('achieve', { snapshot_version: 3, entries: { '1701': { progress: 5, status: 2 }, '1801': { progress: 1, status: 1 } } });
    addItem(f.player, 1000120, 500); addItem(f.player, 104020, 3000);
    f.call(12501); assert.equal(f.entry(1701).status, 2); assert.equal(f.entry(1801).status, 1);
    assert.equal(f.entry(1702).progress, 0); assert.equal(f.entry(1901).progress, 0); assert.equal(f.entry(2001).progress, 0);
  } finally { f.db.close(); }
});

test('paid tactics slots count actual unique unlocks, excluding default slots, wear and duplicates, with exact durable reward', () => {
  const f = fixture(); try {
    const h1 = createHero(105010, 1, 1, 10), h2 = createHero(105020, 2, 1, 10); h1.wake_lev = 1;
    f.player.set('hero', { heroes: [h1, h2], next_id: 3, max_num: 100, buy_count: 0 });
    addRes(f.player, RES_ATTR.gold, 5000); f.call(12501); assert.equal(f.entry(5701).progress, 0);
    f.call(12703, { hero_id: 2, pos: 3 }); assert.equal(f.last(12703).res, 0);
    for (const [hero_id, pos] of [[1, 2], [1, 3], [2, 2]]) {
      f.call(12703, { hero_id, pos }); assert.equal(f.last(12703).res, 1);
      f.call(12703, { hero_id, pos }); assert.equal(f.last(12703).res, 0);
    }
    f.call(12501); assert.equal(f.entry(5701).progress, 3); assert.equal(f.entry(5701).status, 1); assert.equal(f.entry(5702).status, 0);
    assert.equal(getByLabel(f.reload(), 'gold'), 3000);
    f.call(12503, { id: 5701 }); assert.equal(f.last(12503).res, 1); assert.equal(countItem(f.reload(), 8000900), 5);
    f.session.player = f.reload(); f.call(12503, { id: 5701 }); assert.equal(f.last(12503).res, 0); assert.equal(countItem(f.reload(), 8000900), 5);
  } finally { f.db.close(); }
});

test('legacy valid paid tactics slots are observed once before sacrifice, fake slots and absent heroes do not unlock achievements', () => {
  const f = fixture(); try {
    const h = createHero(105010, 1, 1, 10); h.wake_lev = 1;
    f.player.set('hero', { heroes: [h], next_id: 2, max_num: 100, buy_count: 0 });
    const save = getTacticsSave(f.player); save.wear = { '1': { '1': 0, '2': 0, '3': 0, '4': 0, '99': 0 }, '999': { '2': 0, '3': 0 } };
    f.player.markDirty('tactics'); f.player.flush(true);
    f.call(20012, { ids: [{ id: 1 }] }); assert.equal(f.last(20012).res, 1);
    f.call(12501); assert.equal(f.entry(5701).progress, 2); assert.equal(f.entry(5701).status, 0);
    f.player.flush(true); f.session.player = f.reload(); f.call(12501); assert.equal(f.entry(5701).progress, 2);
  } finally { f.db.close(); }
});

test('failed tactics slot save cannot advance its achievement or spend gold, retry pushes one real increment', async () => {
  const f = fixture(); try {
    f.player.set('hero', { heroes: [createHero(105010, 1, 1, 10)], next_id: 2, max_num: 100, buy_count: 0 });
    addRes(f.player, RES_ATTR.gold, 500); f.call(12501); f.player.flush(true); bootstrapSystemSync(f.world);
    await new Promise(r => setTimeout(r, 15)); const persist = f.repo.saveModule.bind(f.repo);
    f.repo.saveModule = (rid, key, value) => { persist(rid, key, value); if (key === 'achievementProgress') throw Error('injected slot counter failure'); };
    f.call(12703, { hero_id: 1, pos: 2 }); assert.equal(f.last(12703).res, 0);
    await new Promise(r => setTimeout(r, 15)); assert.equal(f.packets.some(p => p.cmd === 12501), false);
    assert.equal(getByLabel(f.reload(), 'gold'), 500); assert.deepEqual(getTacticsSave(f.reload()).wear, {});
    f.repo.saveModule = persist; f.call(12703, { hero_id: 1, pos: 2 }); assert.equal(f.last(12703).res, 1);
    await new Promise(r => setTimeout(r, 15)); assert.equal(f.entry(5701).progress, 1); assert.equal(getByLabel(f.reload(), 'gold'), 0);
  } finally { bootstrapSystemSync(null as any); f.db.close(); }
});
