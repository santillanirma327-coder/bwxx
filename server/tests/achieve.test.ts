import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GameData } from '../src/data/configLoader.ts';
import { AchieveModule, getAchieveSave } from '../src/game/modules/achieve.ts';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { addHero, createHero, HeroModule } from '../src/game/modules/hero.ts';
import { getDungeonSave } from '../src/game/services/dungeonState.ts';
import { getByLabel, getWallet } from '../src/game/services/wallet.ts';
import { getBag, addItem, countItem } from '../src/game/services/item.ts';
import { addByLabel } from '../src/game/services/wallet.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
import { DungeonModule } from '../src/game/modules/dungeon.ts';
import { bootstrapSystemSync } from '../src/game/services/systemSync.ts';
import { WeaponModule } from '../src/game/modules/weapon.ts';
import { FormationModule } from '../src/game/modules/formation.ts';
import { addEquipItem } from '../src/game/services/item.ts';

const data = new GameData('data/config');

test('endless-floor achievements refresh from saved passed floor records', () => {
  const modules: Record<string, any> = {
    hero: { heroes: [], next_id: 1, max_num: 100, buy_count: 0 },
    formation: { pos: {} },
    role: { attrs: {} },
    dungeon: {
      his: {
        '1010001': { dungeon_id: 1010001, count: 1, first_time: 1, is_pass_award: 0 },
        '1010030': { dungeon_id: 1010030, count: 2, first_time: 1, is_pass_award: 0 },
        '1010100': { dungeon_id: 1010100, count: 1, first_time: 1, is_pass_award: 0 },
        '1010040': { dungeon_id: 1010040, count: 0, first_time: 0, is_pass_award: 0 },
        '1020100': { dungeon_id: 1020100, count: 1, first_time: 1, is_pass_award: 0 },
      }, todayPass: {}, day: '2026-10-22', buyCount: {}, firstAward: [], endlessAward: [],
    },
  };
  const player: any = {
    rid: 1, lev: 1, row: { rid: 1, lev: 1, vip_lev: 0 },
    get(key: string, init: () => any) { return modules[key] ??= init(); },
    readValidated(key: string, validate: (value: unknown) => void) { validate(modules[key]); return modules[key]; },
    markDirty() {},
  };
  const ctx: any = { world: { deps: { data } } };
  const module = new AchieveModule() as any;

  module.refresh(player, ctx);
  const save = getAchieveSave(player);
  assert.deepEqual(save.entries['3301'], { progress: 100, status: 1 });
  assert.deepEqual(save.entries['3302'], { progress: 100, status: 0 });
  assert.deepEqual(save.entries['3303'], { progress: 100, status: 0 });
});

function fixture() {
  const db = new Db(':memory:'), repo = new Repo(db);
  const account = repo.findOrCreateAccount({ account: 'achievement-proof', zoneId: 1 });
  const player = new Player(repo, repo.createRole({ accountId: account.id, zoneId: 1, name: 'Achievement',
    lev: 1, career: 0, sex: 1, realm: 0, gold: 0 }));
  player.set('hero', { heroes: [createHero(101010, 1, 1, 1)], next_id: 2, max_num: 100, buy_count: 0 });
  player.set('formation', { pos: {} }); getWallet(player); getBag(player); getDungeonSave(player); getAchieveSave(player);
  player.flush(true);
  const packets: { cmd: number; data: any }[] = [], handlers = new Map<number, any>();
  const world: any = { deps: { ...WORLD_DEPS(data), repo }, now: () => 1800000000,
    log: { info() {}, error() {}, warn() {} }, getOnline() { return null; }, invalidateRank() {} };
  const session: any = { player, world, send(cmd: number, value: any) { packets.push({ cmd, data: structuredClone(value) }); } };
  new AchieveModule().register({ on: (cmd, fn) => handlers.set(cmd, fn) });
  new DungeonModule().register({ on: (cmd, fn) => handlers.set(cmd, fn) });
  new HeroModule().register({ on: (cmd, fn) => handlers.set(cmd, fn) });
  new WeaponModule().register({ on: (cmd, fn) => handlers.set(cmd, fn) });
  new FormationModule().register({ on: (cmd, fn) => handlers.set(cmd, fn) });
  const call = (cmd: number, args = {}) => { packets.length = 0; handlers.get(cmd)({ cmd, data: args, world, session }); };
  const last = (cmd: number) => packets.findLast(p => p.cmd === cmd)?.data;
  const entry = (id: number) => last(12501).achieve_list.find((a: any) => a.id === id);
  const reload = () => new Player(repo, repo.getRole(player.rid)!);
  return { db, repo, player, session, world, call, last, entry, reload, packets };
}

function weaponTeam(f: ReturnType<typeof fixture>, lastLevel: number) {
  const heroes = Array.from({ length: 7 }, (_, i) => createHero(105010, i + 1, 100, 6));
  f.player.set('hero', { heroes, next_id: 8, max_num: 100, buy_count: 0 });
  for (const h of heroes) {
    const lev = h.id === 6 ? lastLevel : 5;
    const item = addEquipItem(f.player, 11105010, [{ type: 2, target: 0, value: lev, desc: '' }], lev);
    h.weapon_list = [{ id: item.id, base_id: item.base_id, pos: 1, lev }];
  }
  f.player.set('formation', { pos: Object.fromEntries([1, 2, 3, 4, 5, 6].map(id => [String(id), id])), bySign: { '4': { '1': 7 } } });
  f.player.flush(true); return heroes;
}

test('weapon team achievement needs six distinct main heroes and six valid owned exclusive weapons', () => {
  const f = fixture(); try {
    const heroes = weaponTeam(f, 4); f.call(12501);
    assert.equal(f.entry(2901).progress, 0); assert.equal(f.entry(2902).status, 0);
    // A stronger reserve and other-mode team do not complete the main-team achievement.
    const positions = (f.player.peek<any>('formation')).pos;
    positions['6'] = 7; f.player.markDirty('formation'); f.call(12501);
    assert.equal(f.entry(2901).progress, 1); assert.equal(f.entry(2901).status, 1); assert.equal(f.entry(2902).progress, 0);
    const other = fixture(); try {
      const roster = weaponTeam(other, 5), formation = other.player.peek<any>('formation');
      for (const change of ['five', 'duplicate-hero', 'duplicate-weapon', 'orphan', 'wrong-base', 'low-star']) {
        formation.pos = Object.fromEntries([1, 2, 3, 4, 5, 6].map(id => [String(id), id]));
        const sixth = roster[5], saved = structuredClone(sixth);
        if (change === 'five') delete formation.pos['6'];
        if (change === 'duplicate-hero') formation.pos['6'] = 5;
        if (change === 'duplicate-weapon') sixth.weapon_list[0].id = roster[4].weapon_list[0].id;
        if (change === 'orphan') sixth.weapon_list[0].id = 999999;
        if (change === 'wrong-base') sixth.weapon_list[0].base_id = 11105020;
        if (change === 'low-star') sixth.star = 5;
        other.player.markDirty('formation'); other.player.markDirty('hero'); other.call(12501);
        assert.equal(other.entry(2901).progress, 0, change); assert.equal(other.entry(2901).status, 0, change);
        Object.assign(sixth, saved);
      }
    } finally { other.db.close(); }
    assert.equal(heroes.length, 7);
  } finally { f.db.close(); }
});

test('real sixth weapon upgrade and main formation save push durable milestones with exact once-only rewards', async () => {
  const f = fixture(); try {
    weaponTeam(f, 4); addByLabel(f.player, 'coin', 12000); f.player.flush(true);
    f.call(12501); assert.equal(f.entry(2901).status, 0);
    f.world.getOnline = () => f.session; bootstrapSystemSync(f.world);
    await new Promise(resolve => setTimeout(resolve, 15));
    const persist = f.repo.saveModule.bind(f.repo);
    f.repo.saveModule = (rid, key, value) => { persist(rid, key, value); if (key === 'hero') throw Error('injected sixth weapon failure'); };
    f.call(20022, { hero_id: 6, pos: 1 }); assert.equal(f.last(20022).res, 0);
    await new Promise(resolve => setTimeout(resolve, 15)); assert.equal(f.last(12501), undefined);
    assert.equal(getByLabel(f.reload(), 'coin'), 12000);
    f.repo.saveModule = persist; f.call(20022, { hero_id: 6, pos: 1 }); assert.equal(f.last(20022).res, 1);
    await new Promise(resolve => setTimeout(resolve, 15)); assert.equal(f.entry(2901).status, 1); assert.equal(f.entry(2902).status, 0);
    f.call(12503, { id: 2901 }); assert.equal(f.last(12503).res, 1);
    const reward = data.record<any>('achieve_data', 'achieve', 2901).award;
    const gold = Object.values<any>(reward).filter(r => r.base_id === 2).reduce((s, r) => s + r.num, 0);
    const coin = Object.values<any>(reward).filter(r => r.base_id === 4).reduce((s, r) => s + r.num, 0);
    assert.equal(getByLabel(f.reload(), 'gold'), gold); assert.equal(getByLabel(f.reload(), 'coin'), coin);
    assert.equal(countItem(f.reload(), 1000150), 1);
    f.session.player = f.reload(); f.call(12503, { id: 2901 }); assert.equal(f.last(12503).res, 0);
    assert.equal(getByLabel(f.reload(), 'coin'), coin);
    assert.equal(countItem(f.reload(), 1000150), 1);
    // The same condition must also be refreshed by an ordinary sign-zero main formation save.
    const separate = fixture(); try {
      weaponTeam(separate, 5); separate.player.set('formation', { pos: { '1': 1 } }); separate.player.flush(true);
      separate.call(12501); assert.equal(separate.entry(2901).status, 0);
      separate.world.getOnline = () => separate.session; bootstrapSystemSync(separate.world);
      await new Promise(resolve => setTimeout(resolve, 15));
      separate.call(14010, { type: 1, sign: 0, list: [1, 2, 3, 4, 5, 6].map(id => ({ pos: id, id })) });
      assert.equal(separate.last(14010).res, 1); await new Promise(resolve => setTimeout(resolve, 15));
      assert.equal(separate.entry(2901).status, 1);
    } finally { separate.db.close(); }
  } finally { bootstrapSystemSync(null as any); f.db.close(); }
});

test('hero level achievements count eligible heroes instead of treating hero levels as quantities', () => {
  const f = fixture(); try {
    f.call(12501); assert.equal(f.entry(401).progress, 0); assert.equal(f.entry(401).status, 0);
    const save = f.player.peek<any>('hero'); save.heroes[0].lev = 30;
    f.call(12501); assert.equal(f.entry(401).progress, 1); assert.equal(f.entry(401).status, 1);
    assert.equal(f.entry(402).status, 0); assert.equal(f.entry(404).progress, 0);
    save.heroes.push(createHero(201010, 2, 60, 1), createHero(301010, 3, 30, 1));
    f.call(12501); assert.equal(f.entry(402).progress, 3); assert.equal(f.entry(402).status, 1);
    assert.equal(f.entry(403).status, 0); assert.equal(f.entry(404).progress, 1);
  } finally { f.db.close(); }
});

test('achievement claims refresh progress and persist rewards and claimed markers once', () => {
  const f = fixture(); try {
    getDungeonSave(f.player).his['1010100'] = { dungeon_id: 1010100, count: 1, first_time: 1, is_pass_award: 0 };
    f.player.markDirty('dungeon');
    f.call(12503, { id: 3301 }); assert.equal(f.last(12503).res, 1);
    assert.equal(getByLabel(f.reload(), 'gold'), 200); assert.equal(getByLabel(f.reload(), 'coin'), 50000);
    assert.equal(getAchieveSave(f.reload()).entries['3301'].status, 2);
    f.session.player = f.reload(); f.call(12503, { id: 3301 }); assert.equal(f.last(12503).res, 0);
    assert.equal(getByLabel(f.reload(), 'gold'), 200); assert.equal(getByLabel(f.reload(), 'coin'), 50000);
  } finally { f.db.close(); }
});

test('achievement partial database failure rolls back rewards and status without publishing success', () => {
  const f = fixture(); try {
    f.player.updateRole({ lev: 10 }); f.call(12501); f.player.flush(true);
    const before = structuredClone(getAchieveSave(f.player));
    const saveModule = f.repo.saveModule.bind(f.repo);
    f.repo.saveModule = (rid, key, value) => { saveModule(rid, key, value); if (key === 'wallet') throw Error('injected claim failure'); };
    f.call(12503, { id: 101 }); assert.equal(f.last(12503).res, 0);
    assert.equal(f.packets.filter(p => p.cmd === 17021 || p.cmd === 12011 || p.cmd === 12501).length, 0);
    assert.deepEqual(getAchieveSave(f.player), before); assert.deepEqual(getAchieveSave(f.reload()), before);
    assert.equal(getByLabel(f.player, 'coin'), 0); assert.equal(getByLabel(f.reload(), 'coin'), 0);
    f.repo.saveModule = saveModule; f.call(12503, { id: 101 }); assert.equal(f.last(12503).res, 1);
    assert.equal(getByLabel(f.reload(), 'gold'), 500);
  } finally { f.db.close(); }
});

test('legacy unclaimed level counts are corrected without revoking already claimed rewards', () => {
  const f = fixture(); try {
    f.player.set('achieve', { entries: { '401': { progress: 100, status: 1 }, '402': { progress: 100, status: 2 } } });
    f.call(12501); assert.deepEqual(f.entry(401), { id: 401, progress: 0, status: 0 });
    assert.equal(f.entry(402).status, 2); assert.equal(f.player.peek('arena'), undefined);
    f.call(12503, { id: 401 }); assert.equal(f.last(12503).res, 0);
    f.player.flush(true); assert.equal(getAchieveSave(f.reload()).snapshot_version, undefined);
    new AchieveModule().onEnter({ session: f.session, world: f.world } as any);
    f.player.flush(true); assert.equal(getAchieveSave(f.reload()).snapshot_version, 3);
  } finally { f.db.close(); }
});

test('star achievements count cumulative exact-star acquisitions and survive sacrifice and rollback', () => {
  const f = fixture(); try {
    f.call(12501); assert.equal(f.entry(1201).progress, 0);
    f.player.commitMutation(() => { for (let i = 0; i < 10; i++) assert.ok(addHero(f.player, 304040, 1, 4)); });
    f.call(12501); assert.equal(f.entry(1201).progress, 10); assert.equal(f.entry(1201).status, 1);
    const save = f.player.peek<any>('hero'); save.heroes = save.heroes.filter((h: any) => h.star !== 4);
    f.player.markDirty('hero'); f.player.flush(true);
    f.session.player = f.reload(); f.call(12501); assert.equal(f.entry(1201).progress, 10);
    const current = f.session.player;
    assert.throws(() => current.commitMutation(() => { addHero(current, 304040, 1, 4); throw Error('rollback'); }));
    f.call(12501); assert.equal(f.entry(1201).progress, 10);
    assert.equal(f.repo.loadModule<any>(f.player.rid, 'achievementProgress', {}).heroStars['4'], 10);
  } finally { f.db.close(); }
});

test('awakening milestones count distinct observed instances at or above each tier and survive sacrifice before first achievement query', () => {
  const f = fixture(); try {
    const first = createHero(105010, 2, 1, 10), second = createHero(105010, 3, 1, 10);
    first.wake_lev = 1; second.wake_lev = 0;
    f.player.set('hero', { heroes: [first, second], next_id: 4, max_num: 100, buy_count: 0 });
    f.player.flush(true);
    f.call(20012, { ids: [{ id: 2 }] }); assert.equal(f.last(20012).res, 1);
    f.call(12501);
    assert.equal(f.entry(4901).progress, 1); assert.equal(f.entry(4902).progress, 0);
    assert.equal(f.entry(4903).progress, 0); assert.equal(f.entry(4905).progress, 0); assert.equal(f.entry(4906).status, 0);
    second.wake_lev = 1; f.player.markDirty('hero');
    f.call(12501); assert.equal(f.entry(4901).progress, 2); assert.equal(f.entry(4901).status, 1);
    f.player.flush(true); f.session.player = f.reload(); f.call(12501); assert.equal(f.entry(4901).progress, 2);
    f.call(12501); assert.equal(f.entry(4901).progress, 2); assert.equal(f.entry(4902).status, 0);
  } finally { f.db.close(); }
});

test('real awakening publishes tier achievement only after durable success, rollback and retry preserve exact material costs', async () => {
  const f = fixture(); try {
    f.player.updateRole({ lev: 110 });
    f.player.set('hero', { heroes: [createHero(105010, 1, 1, 10), createHero(105010, 2, 1, 6), createHero(105020, 3, 1, 9)], next_id: 4, max_num: 100, buy_count: 0 });
    addByLabel(f.player, 'coin', 100000000); addItem(f.player, 1000050, 20000);
    f.call(12501); f.player.flush(true); f.world.getOnline = () => f.session; bootstrapSystemSync(f.world);
    await new Promise(r => setTimeout(r, 20));
    const loss_list = [2, 3].map(id => ({ ids: [{ id }], item_ids: [] }));
    const persist = f.repo.saveModule.bind(f.repo);
    f.repo.saveModule = (rid, key, value) => { persist(rid, key, value); if (key === 'achievementProgress') throw Error('injected awakened observation failure'); };
    f.call(20015, { id: 1, loss_list }); assert.equal(f.last(20015).res, 0);
    await new Promise(r => setTimeout(r, 20)); assert.equal(f.packets.some(p => p.cmd === 12501), false);
    assert.equal(countItem(f.reload(), 1000050), 20000); assert.equal(f.reload().peek('hero'), undefined);
    assert.equal(f.repo.loadModule<any>(f.player.rid, 'hero', {}).heroes.length, 3);
    f.repo.saveModule = persist; f.call(20015, { id: 1, loss_list }); assert.equal(f.last(20015).res, 1);
    await new Promise(r => setTimeout(r, 20)); assert.equal(f.entry(4901).status, 1); assert.equal(f.entry(4902).status, 0);
    assert.equal(countItem(f.reload(), 1000050), 0);
    f.call(12503, { id: 4901 }); assert.equal(f.last(12503).res, 1); assert.equal(countItem(f.reload(), 5013020), 1);
    f.session.player = f.reload(); f.call(12503, { id: 4901 }); assert.equal(f.last(12503).res, 0); assert.equal(countItem(f.reload(), 5013020), 1);
  } finally { bootstrapSystemSync(null as any); f.db.close(); }
});

test('out-of-config awakening stages and zero or duplicate instance IDs cannot inflate awakening counts', () => {
  const f = fixture(); try {
    const h = createHero(105010, 1, 1, 10); h.wake_lev = 1;
    // Malformed numeric evidence is rejected as a whole by achieveAwakeningState tests.
    f.player.set('hero', { heroes: [h, { ...h }, { ...h, id: 0 }, { ...h, id: 2, wake_lev: 999 }], next_id: 3, max_num: 100, buy_count: 0 });
    f.call(12501); assert.equal(f.entry(4901).progress, 1); assert.equal(f.entry(4902).status, 0);
  } finally { f.db.close(); }
});

test('arena rank achievements require participation and use local standings with role-id ties', () => {
  const f = fixture(); try {
    f.player.set('arena', { point: 1500, total_count: 0 });
    f.world.rankEntries = () => [{ player: f.player, arenaPoint: 1500 }];
    f.call(12501); assert.equal(f.entry(2801).status, 0);
    f.player.peek<any>('arena').total_count = 1;
    f.world.rankEntries = () => [
      { player: { rid: f.player.rid - 1, row: { zone_id: 1 } }, arenaPoint: 1500 },
      { player: { rid: 1, row: { zone_id: 2 } }, arenaPoint: 9000 },
      { player: f.player, arenaPoint: 1500 },
    ];
    f.call(12501); assert.equal(f.entry(2701).status, 1); assert.equal(f.entry(2801).status, 0);
    f.world.rankEntries = () => [{ player: f.player, arenaPoint: 1500 }];
    f.call(12501); assert.equal(f.entry(2801).status, 1);
  } finally { f.db.close(); }
});

test('arena score, awakened hero and brave-soul achievements read real saved progression', () => {
  const f = fixture(); try {
    f.player.set('arena', { point: 1499 });
    f.call(12501); assert.equal(f.entry(1501).status, 0); assert.equal(f.entry(4601).status, 0);
    f.player.peek<any>('arena').point = 1500;
    const h = f.player.peek<any>('hero').heroes[0]; h.wake_lev = 1; h.brave_soul_status = 1; h.brave_soul_lev = 10;
    f.call(12501); assert.equal(f.entry(1501).progress, 1); assert.equal(f.entry(1501).status, 1);
    assert.equal(f.entry(1502).status, 0); assert.equal(f.entry(4601).status, 1); assert.equal(f.entry(4602).status, 0);
    assert.equal(f.entry(5901).status, 1); assert.equal(f.entry(5921).status, 1); assert.equal(f.entry(5922).status, 0);
  } finally { f.db.close(); }
});

test('feature unlock achievements use BWXX configured levels instead of client_value one', () => {
  const f = fixture(); try {
    f.call(12501); assert.equal(f.entry(5100).status, 0); assert.equal(f.entry(5780).status, 0);
    f.call(12503, { id: 5780 }); assert.equal(f.last(12503).res, 0);
    f.player.updateRole({ lev: 94 }); f.call(12501); assert.equal(f.entry(5780).status, 0);
    f.player.updateRole({ lev: 95 }); f.call(12501); assert.equal(f.entry(5780).progress, 1); assert.equal(f.entry(5780).status, 1);
    assert.equal(f.entry(5100).status, 0);
    f.player.updateRole({ lev: 139 }); f.call(12501); assert.equal(f.entry(5100).status, 0);
    f.player.updateRole({ lev: 140 }); f.call(12501); assert.equal(f.entry(5100).progress, 1); assert.equal(f.entry(5100).status, 1);
  } finally { f.db.close(); }
});

test('legacy premature unlock progress is repaired while already claimed rewards remain', () => {
  const f = fixture(); try {
    f.player.set('achieve', { snapshot_version: 2, entries: {
      '5100': { progress: 94, status: 1 }, '5780': { progress: 94, status: 2 },
    } });
    f.call(12501); assert.deepEqual(f.entry(5100), { id: 5100, progress: 0, status: 0 });
    assert.equal(f.entry(5780).status, 2); f.player.flush(true);
    f.session.player = f.reload(); f.call(12503, { id: 5100 }); assert.equal(f.last(12503).res, 0);
    assert.equal(getBag(f.reload()).items.filter(i => i.base_id === 1000390).length, 0);
  } finally { f.db.close(); }
});

test('tactics achievements count configured activated colors and ignore slots, counters and invalid ids', () => {
  const f = fixture(); try {
    const rows = data.records<any>('tactics_data', 'tactics_data');
    const orange = rows.filter(r => r.color === 4).slice(0, 5), red = rows.filter(r => r.color === 5)[0];
    assert.equal(orange.length, 5); assert.ok(red);
    f.player.set('tactics', { activated: { [orange[0].tactics_id]: 0, '999999': 1 }, activeByColor: { '5': 999 }, wear: { '1': { '1': 0 } }, bookTaken: {} });
    f.call(12501); assert.equal(f.entry(5401).progress, 0);
    const tactics = f.player.peek<any>('tactics');
    for (const r of orange) tactics.activated[r.tactics_id] = 1;
    tactics.activated[red.tactics_id] = 1; f.player.markDirty('tactics');
    f.call(12501); assert.equal(f.entry(5401).progress, 5); assert.equal(f.entry(5402).status, 1);
    assert.equal(f.entry(5403).status, 0); assert.equal(f.entry(5501).progress, 1); assert.equal(f.entry(5601).status, 0);
    const gold = rows.find(r => r.color === 6); assert.ok(gold); tactics.activated[gold.tactics_id] = 1;
    f.call(12501); assert.equal(f.entry(5601).progress, 1); assert.equal(f.entry(5601).status, 1);
    f.call(12503, { id: 5401 }); assert.equal(f.last(12503).res, 1);
    f.session.player = f.reload(); f.call(12501); assert.equal(f.entry(5401).status, 2);
  } finally { f.db.close(); }
});

test('guild membership and mausoleum highest reached layer unlock their actual achievements', () => {
  const f = fixture(); try {
    f.call(12501); assert.equal(f.entry(501).status, 0); assert.equal(f.entry(3601).status, 0);
    f.player.updateRole({ guild_id: 123 }); f.player.set('adv', { layer: 3, bestLayer: 19 });
    f.call(12501); assert.equal(f.entry(501).status, 1); assert.equal(f.entry(3601).progress, 19);
    assert.equal(f.entry(3601).status, 1); assert.equal(f.entry(3602).status, 0);
    f.player.peek<any>('adv').bestLayer = 20; f.player.markDirty('adv'); f.call(12501); assert.equal(f.entry(3602).status, 1);
    f.call(12503, { id: 3602 }); assert.equal(f.last(12503).res, 1);
    assert.equal(getByLabel(f.reload(), 'gold'), 200);
  } finally { f.db.close(); }
});

test('missing or malformed feature levels never grant unlock achievements by falling back to one', () => {
  const f = fixture(); const record = f.world.deps.data.record.bind(f.world.deps.data);
  try {
    f.player.updateRole({ lev: 160 });
    for (const val of [undefined, NaN, 0, -1, 1.5]) {
      f.player.set('achieve', { entries: {} });
      f.world.deps.data.record = (table: string, sheet: string, id: string | number) =>
        id === 'open_lev' && ['tactics_data', 'travel_world_data'].includes(table) ? { val } : record(table, sheet, id);
      f.call(12501); assert.equal(f.entry(5780).status, 0); assert.equal(f.entry(5100).status, 0);
      f.call(12503, { id: 5780 }); assert.equal(f.last(12503).res, 0);
    }
  } finally { f.world.deps.data.record = record; f.db.close(); }
});

test('daily dungeon completion achievements sum only valid successful daily histories across all five types', () => {
  const f = fixture(); try {
    const save = getDungeonSave(f.player);
    for (const [id, count] of [[1020001, 4], [1030001, 4], [1040001, 4], [1050001, 4], [1060001, 3],
      [1010001, 500], [1071001, 500], [1080001, 500], [9999999, 500], [1020002, 0], [1030002, 0]])
      save.his[id] = { dungeon_id: id, count, first_time: 1, is_pass_award: 1 };
    save.todayPass['2'] = 100; f.player.markDirty('dungeon');
    f.call(12501); assert.equal(f.entry(1601).progress, 19); assert.equal(f.entry(1601).status, 0);
    save.his['1060001'].count++; f.call(12503, { id: 1601 }); assert.equal(f.last(12503).res, 1);
    assert.equal(getByLabel(f.reload(), 'coin'), 100000);
    f.session.player = f.reload(); f.call(12501); assert.equal(f.entry(1601).status, 2);
    f.call(12503, { id: 1601 }); assert.equal(f.last(12503).res, 0);
  } finally { f.db.close(); }
});

test('Jingzhou achievement reads its independent best instead of normal tower history or next pending wave', () => {
  const f = fixture(); try {
    const save = getDungeonSave(f.player);
    save.his['1011000'] = { dungeon_id: 1011000, count: 1, first_time: 1, is_pass_award: 1 };
    save.trial = { best: 99, next: 101, start: 90, status: 2, passed: [99] };
    f.call(12501); assert.equal(f.entry(3401).progress, 99); assert.equal(f.entry(3401).status, 0);
    save.trial.best = 100; f.player.markDirty('dungeon');
    f.call(12501); assert.equal(f.entry(3401).status, 1); assert.equal(f.entry(3402).status, 0);
    save.trial.best = 0; f.call(12501); assert.equal(f.entry(3401).progress, 0);
    save.trial.best = 100; f.player.markDirty('dungeon');
    f.call(12503, { id: 3401 }); assert.equal(f.last(12503).res, 1);
    assert.equal(getByLabel(f.reload(), 'gold'), 200);
  } finally { f.db.close(); }
});

test('Jiuzhou difficulty achievements follow completed configured stages for each country', () => {
  for (const country of [1, 2, 3, 4]) {
    const f = fixture(); try {
      const save = getDungeonSave(f.player), base = 1070000 + country * 1000;
      save.his[base + 3] = { dungeon_id: base + 3, count: 0, first_time: 1, is_pass_award: 1 };
      f.call(12501); assert.equal(f.entry(3701).status, 0); assert.equal(f.entry(3702).status, 0);
      save.his[base + 1] = { dungeon_id: base + 1, count: 1, first_time: 1, is_pass_award: 1 };
      f.call(12501); assert.equal(f.entry(3701).status, 1); assert.equal(f.entry(3702).status, 0);
      save.his[base + 5] = { dungeon_id: base + 5, count: 1, first_time: 1, is_pass_award: 1 };
      f.call(12501); assert.equal(f.entry(3702).status, 1); assert.equal(f.entry(3703).status, 1);
      assert.equal(f.entry(3704).status, 0); assert.equal(f.entry(3705).status, 0);
      f.player.markDirty('dungeon'); f.call(12503, { id: 3703 }); assert.equal(f.last(12503).res, 1);
      assert.equal(getByLabel(f.reload(), 'ware_soul'), 600);
      assert.equal(getBag(f.reload()).items.find(i => i.base_id === 1000230)!.num, 2);
    } finally { f.db.close(); }
  }
});

test('country-road achievements require all four independent completed floor thresholds', () => {
  const f = fixture(); try {
    const save = getDungeonSave(f.player);
    for (const type of [8, 9, 10, 11]) {
      const id = 1000000 + type * 10000 + (type === 11 ? 9 : 20);
      save.his[id] = { dungeon_id: id, count: 1, first_time: 1, is_pass_award: 1 };
    }
    f.call(12501); assert.equal(f.entry(5301).progress, 3); assert.equal(f.entry(5301).status, 0);
    save.his['1110010'] = { dungeon_id: 1110010, count: 0, first_time: 1, is_pass_award: 1 };
    f.call(12501); assert.equal(f.entry(5301).progress, 3);
    save.his['1110010'].count = 1; f.player.markDirty('dungeon');
    f.call(12501); assert.equal(f.entry(5301).progress, 4); assert.equal(f.entry(5301).status, 1);
    assert.equal(f.entry(5302).progress, 3); assert.equal(f.entry(5302).status, 0);
    f.call(12503, { id: 5301 }); assert.equal(f.last(12503).res, 1);
    assert.equal(getByLabel(f.reload(), 'seal_destiny_exp'), 200);
  } finally { f.db.close(); }
});

test('actual daily sweep pushes the completed achievement only after durable success and survives partial-write retry', async () => {
  const f = fixture(); try {
    f.player.updateRole({ lev: 200 });
    const save = getDungeonSave(f.player);
    save.his['1020001'] = { dungeon_id: 1020001, count: 19, first_time: 1, is_pass_award: 1 };
    f.player.markDirty('dungeon'); f.call(12501); assert.equal(f.entry(1601).progress, 19); f.player.flush(true);
    f.world.getOnline = () => f.session; bootstrapSystemSync(f.world);
    await new Promise(resolve => setTimeout(resolve, 10));
    const persist = f.repo.saveModule.bind(f.repo); let writes = 0;
    f.repo.saveModule = (rid, mod, value) => { persist(rid, mod, value); if (++writes === 2) throw Error('injected dungeon settlement'); };
    f.call(11005, { dungeon_id: 1020001 }); assert.equal(f.last(11005).res, 0);
    await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(f.last(12501), undefined); assert.equal(f.repo.loadModule<any>(f.player.rid, 'dungeon', {}).his['1020001'].count, 19);
    f.repo.saveModule = persist; f.call(11005, { dungeon_id: 1020001 }); assert.equal(f.last(11005).res, 1);
    await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(f.entry(1601).progress, 20); assert.equal(f.entry(1601).status, 1);
    assert.equal(f.repo.loadModule<any>(f.player.rid, 'dungeon', {}).his['1020001'].count, 20);
    f.call(12503, { id: 1601 }); assert.equal(f.last(12503).res, 1);
    assert.equal(getByLabel(f.reload(), 'coin'), 200000);
  } finally { f.world.getOnline = () => null; bootstrapSystemSync(null as any); f.db.close(); }
});
