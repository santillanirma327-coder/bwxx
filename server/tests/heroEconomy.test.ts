import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { HeroModule, createHero, findHero, getHeroes } from '../src/game/modules/hero.ts';
import { getBag, addItem, addEquipItem, countItem } from '../src/game/services/item.ts';
import { getWallet, addRes, getRes } from '../src/game/services/wallet.ts';
import { RES_ATTR } from '../src/game/services/attrs.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
import { getDungeonSave } from '../src/game/services/dungeonState.ts';
import {bindSevenGoal} from '../src/game/services/sevenGoalProgress.ts';

function fixture() {
  const db = new Db(':memory:'); const repo = new Repo(db);
  const account = repo.findOrCreateAccount({ account: 'hero-economy', zoneId: 1 });
  const row = repo.createRole({ accountId: account.id, zoneId: 1, name: 'Hero', career: 0, sex: 1, realm: 0, lev: 110, gold: 0 });
  const player = new Player(repo, row); const data = new GameData('data/config');
  const packets: { cmd: number; data: any }[] = [];
  const world: any = { deps: { ...WORLD_DEPS(data), repo }, now: () => 1800000000,
    log: { info() {}, error() {}, warn() {} }, getOnline() { return session; } };
  const session: any = { player, world, send(cmd: number, value: any) { packets.push({ cmd, data: structuredClone(value) }); } };
  const handlers = new Map<number, any>(); new HeroModule().register({ on: (cmd, h) => handlers.set(cmd, h) });
  player.set('hero', { next_id: 20, heroes: [createHero(105010, 1, 1, 5)], max_num: 100, buy_count: 0 });
  addRes(player, RES_ATTR.coin, 100000000); addRes(player, RES_ATTR.hero_exp, 100000000); addItem(player, 1000050, 50000);
  const call = (cmd: number, payload: any = {}) => {
    packets.length = 0; handlers.get(cmd)({ data: { id: 1, ...payload }, world, session });
    return packets.findLast(p => p.cmd === (cmd === 20008 ? 20005 : cmd))?.data;
  };
  const save = (p = player) => structuredClone({ hero: getHeroes(p), bag: getBag(p), wallet: getWallet(p), formation: p.get('formation', () => ({ pos: {} })) });
  const reload = () => save(new Player(repo, repo.getRole(player.rid)!));
  const group = (...ids: number[]) => ({ ids: ids.map(id => ({ id })), item_ids: [] });
  const add = (id: number, base: number, star = 5) => { getHeroes(player).heroes.push(createHero(base, id, 1, star)); player.markDirty('hero'); };
  return { db, repo, player, world, session, packets, call, save, reload, group, add };
}

test('seven-day copper-terrace fusion counts the real target tier with exact sacrifices and atomic retry',()=>{
  const f=fixture();try {
    f.world.modules=[{name:'sevenGoal'}];f.world.now=()=>f.player.row.created_at+1;
    bindSevenGoal({world:f.world,session:f.session} as any);
    const data=f.world.deps.data,base=data.record<any>('hero_data','heroBase',105010);
    for(const [id,bid] of [[2,105010],[3,Number(base.point_hero)],[4,105020],[5,105030],[6,105040]])f.add(id,bid);
    f.save();f.player.flush(true);const original=f.repo.saveModule.bind(f.repo),before=f.save();
    const loss_list=[f.group(2),f.group(3),f.group(4,5,6)];
    f.repo.saveModule=(...args)=>{original(...args);if(args[1]==='sevenGoal')throw Error('goal fusion partial SQL');};
    assert.equal(f.call(20006,{loss_list}).res,0);assert.deepEqual(f.save(),before);assert.equal(f.player.read('sevenGoal'),undefined);
    f.repo.saveModule=original;assert.equal(f.call(20006,{loss_list}).res,1);
    const saved=new Player(f.repo,f.repo.getRole(f.player.rid)!).read<any>('sevenGoal');assert.equal(saved.counters.heroFuse6,1);assert.equal(saved.counters.heroFuse5,undefined);assert.equal(saved.tasks[96].progress,5);assert.equal(saved.tasks[97].progress,1);
    assert.equal(f.call(20006,{loss_list}).res,0);assert.equal(f.player.read<any>('sevenGoal').counters.heroFuse6,1);
  }finally{f.db.close();}
});
test('seven-day real level upgrade and rebirth preserve the attained roster threshold across reload',()=>{
  const f=fixture();try {
    f.world.modules=[{name:'sevenGoal'}];f.world.now=()=>f.player.row.created_at+1;bindSevenGoal({world:f.world,session:f.session} as any);
    findHero(f.player,1)!.lev=29;f.player.markDirty('hero');f.player.flush(true);
    assert.equal(f.call(20004).res,1);assert.equal(f.player.read<any>('sevenGoal').tasks[93].progress,1);
    assert.equal(f.call(20016).res,1);assert.equal(findHero(f.player,1)!.lev,1);assert.equal(new Player(f.repo,f.repo.getRole(f.player.rid)!).read<any>('sevenGoal').tasks[93].progress,1);
  }finally{f.db.close();}
});

test('saved trial heroes and frozen participants cannot be sacrificed or consumed as star materials', () => {
  for (const frozen of [false, true]) {
    const f = fixture();
    try {
      for (let id = 2; id <= 5; id++) f.add(id, 105020);
      findHero(f.player, 1)!.star = 6; f.player.markDirty('hero');
      f.player.set('formation', { pos: {}, ...(frozen ? {} : { trial: { '4': 2 } }) });
      if (frozen) {
        getDungeonSave(f.player).endlessRun = { positions: { '4': 2 }, hpMax: { '2': 10000 }, hp: { '2': 0 }, buffId: 10001, buffUntil: 5 };
        f.player.markDirty('dungeon');
      }
      f.save(); f.player.flush(true); const before = f.save();
      assert.equal(f.call(20012, { ids: [{ id: 2 }] }).res, 0);
      assert.deepEqual(f.save(), before); assert.deepEqual(f.reload(), before);
      assert.equal(f.call(20006, { loss_list: [f.group(2, 3, 4, 5)] }).res, 0);
      assert.deepEqual(f.save(), before); assert.deepEqual(f.reload(), before);
      if (frozen) { delete getDungeonSave(f.player).endlessRun; f.player.markDirty('dungeon'); }
      else f.player.set('formation', { pos: {}, trial: {} });
      assert.equal(f.call(20006, { loss_list: [f.group(2, 3, 4, 5)] }).res, 1);
      assert.equal(f.reload().hero.heroes[0].star, 7);
    } finally { f.db.close(); }
  }
});

test('stage validation cannot spend materials or skip stages; successful upgrade persists', () => {
  const f = fixture(); try {
    f.save(); f.player.flush(true); const before = f.save();
    for (const stage of [1, 2, 6, 1.5, -1]) {
      assert.equal(f.call(20008, { stage }).res, 0); assert.deepEqual(f.save(), before);
    }
    findHero(f.player, 1)!.lev = 30; f.player.markDirty('hero');
    const pills = countItem(f.player, 1000050);
    assert.equal(f.call(20008, { stage: 1 }).res, 1);
    assert.equal(countItem(f.player, 1000050), pills - 50);
    assert.equal(f.reload().hero.heroes[0].stage, 1);
    assert.equal(f.packets.find(p => p.cmd === 20002)?.data.list[0].stage, 1);
    assert.equal(f.call(20004).res, 1); assert.equal(f.reload().hero.heroes[0].lev, 31);
    const changed = f.packets.findIndex(p => p.cmd === 20002);
    assert.ok(changed >= 0 && changed < f.packets.findIndex(p => p.cmd === 20004));
    assert.equal(f.packets[changed].data.flag, 1);
    assert.equal(f.packets[changed].data.list[0].lev, 31);
    assert.ok(f.packets[changed].data.list[0].attr_list.length > 0);
  } finally { f.db.close(); }
});

test('star upgrade enforces exact species, realm, star, counts and globally unique heroes', () => {
  const f = fixture(); try {
    for (const [id, base] of [[2,105010],[3,105100],[4,105020],[5,105030],[6,105040]]) f.add(id, base);
    f.save(); f.player.flush(true); const before = f.save();
    for (const loss_list of [[], [{}], [f.group(2)], [f.group(2), f.group(3), f.group(4,4,5)],
      [f.group(3), f.group(2), f.group(4,5,6)]]) {
      assert.equal(f.call(20006, { loss_list }).res, 0); assert.deepEqual(f.save(), before);
    }
    // Sima Yi's point_hero is read from the configuration, never supplied by the request.
    const data = new GameData('data/config');
    findHero(f.player, 3)!.base_id = Number(data.record<any>('hero_data', 'heroBase', 105010)!.point_hero);
    assert.equal(f.call(20006, { loss_list: [f.group(2), f.group(3), f.group(4,5,6)] }).res, 1);
    assert.equal(getHeroes(f.player).heroes.length, 1); assert.equal(f.reload().hero.heroes[0].star, 6);
    assert.equal(f.packets.filter(p => p.cmd === 20003).length, 1);
    assert.equal(f.packets.find(p => p.cmd === 20002)?.data.list[0].star, 6);
  } finally { f.db.close(); }
});

test('hero level, stage, reset and star are atomic even after partial storage writes', () => {
  for (const cmd of [20004, 20008, 20016, 20006]) {
    const f = fixture(); try {
      const h = findHero(f.player, 1)!;
      if (cmd === 20008 || cmd === 20016) { h.lev = 30; f.player.markDirty('hero'); }
      if (cmd === 20006) {
        h.star = 6; f.player.markDirty('hero');
        for (let id = 2; id <= 5; id++) f.add(id, 105020);
      }
      f.save(); f.player.flush(true); const before = f.save();
      const persist = f.repo.saveModule.bind(f.repo); let writes = 0;
      f.repo.saveModule = (rid, mod, value) => { persist(rid, mod, value); if (++writes === 2) throw new Error('injected write failure'); };
      const payload = cmd === 20008 ? { stage: 1 } : cmd === 20006 ? { loss_list: [f.group(2,3,4,5)] } : {};
      assert.equal(f.call(cmd, payload).res, 0); assert.equal(writes, 2);
      assert.deepEqual(f.save(), before); assert.deepEqual(f.reload(), before);
      assert.equal(f.packets.some(p => [20002, 20003, 20009].includes(p.cmd)), false);
      f.repo.saveModule = persist;
      assert.equal(f.call(cmd, payload).res, 1); assert.deepEqual(f.reload(), f.save());
    } finally { f.db.close(); }
  }
});

test('valid soul item counts use num and cannot substitute a wrong realm or star', () => {
  const f = fixture(); try {
    findHero(f.player, 1)!.star = 7; f.player.markDirty('hero');
    for (let id = 2; id <= 4; id++) f.add(id, 105020);
    addItem(f.player, 3605012, 1); addItem(f.player, 3605011, 1);
    const item = getBag(f.player).items.find(i => i.base_id === 3605011)!;
    const wrong = getBag(f.player).items.find(i => i.base_id === 3605012)!;
    const list = [f.group(2,3,4), { ids: [], item_ids: [{ id: wrong.id }] }];
    f.save(); f.player.flush(true); const before = f.save();
    assert.equal(f.call(20006, { loss_list: list }).res, 0); assert.deepEqual(f.save(), before);
    list[1] = { ids: [], item_ids: [{ id: item.id }] };
    assert.equal(f.call(20006, { loss_list: list }).res, 1);
    assert.equal(countItem(f.player, 3605011), 0); assert.equal(countItem(f.player, 3605012), 1);
    assert.equal(f.reload().hero.heroes[0].star, 8);
  } finally { f.db.close(); }
});

test('hero expansion follows the five-slot client price ladder and persists payment', () => {
  const f = fixture(); try {
    assert.equal(f.call(20007).res, 0);
    addRes(f.player, RES_ATTR.gold, 2000);
    for (const [index, price] of [100, 100, 150, 200, 250, 300, 300].entries()) {
      const before = getRes(f.player, RES_ATTR.gold);
      const reply = f.call(20007);
      assert.equal(reply.res, 1); assert.equal(reply.max_num, 100 + 5 * (index + 1));
      assert.equal(getRes(f.player, RES_ATTR.gold), before - price);
      assert.deepEqual(f.reload(), f.save());
    }
  } finally { f.db.close(); }
});

test('wake validates materials, rolls back failed writes and updates the client before success', () => {
  const f = fixture(); try {
    const h = findHero(f.player, 1)!; h.star = 10; f.player.markDirty('hero');
    f.add(2, 105010, 6); f.add(3, 105020, 9);
    const loss_list = [f.group(2), f.group(3)];
    f.save(); f.player.flush(true); const before = f.save();
    assert.equal(f.call(20015, { loss_list: [f.group(3), f.group(2)] }).res, 0);
    assert.deepEqual(f.save(), before);
    const persist = f.repo.saveModule.bind(f.repo); let writes = 0;
    f.repo.saveModule = (rid, mod, value) => { persist(rid, mod, value); if (++writes === 2) throw new Error('injected'); };
    assert.equal(f.call(20015, { loss_list }).res, 0); assert.equal(writes, 2);
    assert.deepEqual(f.save(), before); assert.deepEqual(f.reload(), before);
    assert.equal(f.packets.some(p => [20002, 20003, 20009].includes(p.cmd)), false);
    f.repo.saveModule = persist;
    const pills = countItem(f.player, 1000050);
    assert.equal(f.call(20015, { loss_list }).res, 1);
    assert.equal(countItem(f.player, 1000050), pills - 20000);
    const change = f.packets.findIndex(p => p.cmd === 20002);
    assert.ok(change >= 0 && change < f.packets.findIndex(p => p.cmd === 20015));
    assert.equal(f.packets[change].data.list[0].wake_lev, 1);
    assert.deepEqual(f.reload(), f.save());
    assert.equal(getHeroes(f.player).heroes.length, 1);
  } finally { f.db.close(); }
});

test('hero reset refunds configured investment and updates data without opening the breakthrough UI', () => {
  const f = fixture(); try {
    const h = findHero(f.player, 1)!; h.lev = 30; h.stage = 1; h.star = 10; h.wake_lev = 1;
    f.player.markDirty('hero');
    const data = new GameData('data/config');
    const lev = data.record<any>('hero_data', 'lev', 10030)!;
    const stage = data.records<any>('hero_data', 'careerstage').find(r => +r.career === 1 && +r.stage === 1)!;
    const sums = (label: string) => [lev.return, stage.return].flatMap(Object.values)
      .filter((r: any) => r.label === label).reduce((n: number, r: any) => n + +r.num, 0);
    const coin = getRes(f.player, RES_ATTR.coin); const exp = getRes(f.player, RES_ATTR.hero_exp);
    assert.equal(f.call(20016).res, 1);
    assert.equal(getRes(f.player, RES_ATTR.coin) - coin, sums('coin'));
    assert.equal(getRes(f.player, RES_ATTR.hero_exp) - exp, sums('hero_exp'));
    const change = f.packets.findIndex(p => p.cmd === 20002);
    assert.ok(change >= 0 && change < f.packets.findIndex(p => p.cmd === 20016));
    assert.equal(f.packets.some(p => p.cmd === 20008), false);
    const updated = f.packets[change].data.list[0];
    assert.equal(updated.lev, 1); assert.equal(updated.stage, 0);
    assert.equal(updated.star, 10); assert.equal(updated.wake_lev, 1);
    assert.deepEqual(f.reload(), f.save());
    const before = f.save(); assert.equal(f.call(20016).res, 0); assert.deepEqual(f.save(), before);
  } finally { f.db.close(); }
});

test('sacrifice rejects duplicate, malformed, locked, alternate-team and help heroes', () => {
  const f = fixture(); try {
    f.add(2, 105020); f.add(3, 105030); f.add(4, 105040);
    findHero(f.player, 2)!.lock_status = 1;
    f.player.set('formation', { pos: {}, bySign: { '6': { '1': 3 } } });
    f.player.set('help', { sel: { '1': 4 }, dispatched: {} });
    f.save(); f.player.flush(true); const before = f.save();
    for (const ids of [null, {}, [{ id: 1 }, { id: 1 }], [{ id: 1.5 }], [{ id: 0 }], [{ id: 2 }], [{ id: 3 }], [{ id: 4 }]]) {
      assert.equal(f.call(20012, { ids }).res, 0); assert.deepEqual(f.save(), before);
    }
  } finally { f.db.close(); }
});

test('sacrifice grants configured star and cumulative progression refunds, preserving equipped instances', () => {
  const f = fixture(); try {
    const h = findHero(f.player, 1)!; h.lev = 30; h.stage = 1;
    const data = new GameData('data/config');
    const base = data.record<any>('hero_data', 'heroBase', h.base_id)!;
    const cfg = data.records<any>('item_data', 'get_data').find(r => +r.group === 3 && +r.type === 1)!;
    // Config rows are keyed by base_id; findRecord alone does not add that key to a row.
    const equipId = Number(Object.entries(data.sheet<any>('item_data', 'get_data')).find(([, r]) => r === cfg)![0]);
    h.eqm_list = [{ id: 5000, pos: 1, base_id: equipId, lev: 7, bind: 0, exattr: [{ type: 2, target: 0, value: 7, desc: '' }] }];
    f.player.markDirty('hero');
    const before = { coin: getRes(f.player, RES_ATTR.coin), exp: getRes(f.player, RES_ATTR.hero_exp), pill: countItem(f.player, 1000050), soul: getRes(f.player, RES_ATTR.hero_soul) };
    const descriptors = [data.record<any>('hero_data', 'star', 5)!.decompose,
      data.record<any>('hero_data', 'lev', +base.career * 10000 + 30)!.return,
      data.records<any>('hero_data', 'careerstage').find(r => +r.career === +base.career && +r.stage === 1)!.return]
      .flatMap(raw => Object.values(raw) as any[]);
    assert.equal(f.call(20012, { ids: [{ id: 1 }] }).res, 1);
    const sum = (label: string, baseId?: number) => descriptors.filter(d => d.label === label && (baseId === undefined || d.base_id === baseId)).reduce((n, d) => n + +d.num, 0);
    assert.equal(getRes(f.player, RES_ATTR.coin) - before.coin, sum('coin'));
    assert.equal(getRes(f.player, RES_ATTR.hero_exp) - before.exp, sum('hero_exp'));
    assert.equal(countItem(f.player, 1000050) - before.pill, sum('item', 1000050));
    assert.equal(getRes(f.player, RES_ATTR.hero_soul) - before.soul, sum('hero_soul'));
    const returned = getBag(f.player).items.find(i => i.id === 5000)!;
    assert.equal(returned.lev, 7); assert.equal(returned.bind, 0); assert.equal(returned.exattr![0].value, 7);
    assert.equal(f.packets.filter(p => p.cmd === 20003).length, 1);
    assert.deepEqual(f.reload(), f.save());
  } finally { f.db.close(); }
});

test('equipment swap and removal preserve independent identities, binding and enhancement', () => {
  const f = fixture(); try {
    const data = new GameData('data/config');
    const baseId = Number(Object.entries(data.sheet<any>('item_data', 'get_data')).find(([, r]) => +r.group === 3 && +r.type === 1)![0]);
    const first = addEquipItem(f.player, baseId, [{ type: 2, target: 0, value: 9, desc: '' }], 9, 0);
    const second = addItem(f.player, baseId, 2, 1);
    assert.equal(f.call(20010, { id: undefined, hero_id: 1, item_id: first.id }).res, 1);
    assert.equal(f.packets.find(p => p.cmd === 20001)!.data.id, 1);
    assert.equal(f.call(20010, { hero_id: 1, item_id: second.id }).res, 1);
    const equipped = findHero(f.player, 1)!.eqm_list[0];
    assert.notEqual(equipped.id, second.id); assert.equal(getBag(f.player).items.find(i => i.id === second.id)!.num, 1);
    const old = getBag(f.player).items.find(i => i.id === first.id)!;
    assert.equal(old.lev, 9); assert.equal(old.bind, 0); assert.equal(old.exattr![0].value, 9);
    assert.equal(f.call(20011, { hero_id: 1, eqm_id: 1 }).res, 1);
    assert.equal(countItem(f.player, baseId), 3); assert.equal(findHero(f.player, 1)!.eqm_list.length, 0);
    assert.deepEqual(f.reload(), f.save());
  } finally { f.db.close(); }
});

test('expansion, sacrifice, equip and unequip roll back partial storage failures', () => {
  for (const cmd of [20007, 20012, 20010, 20011]) {
    const f = fixture(); try {
      addRes(f.player, RES_ATTR.gold, 1000);
      const data = new GameData('data/config');
      const baseId = Number(Object.entries(data.sheet<any>('item_data', 'get_data')).find(([, r]) => +r.group === 3 && +r.type === 1)![0]);
      const item = addEquipItem(f.player, baseId, [], 5);
      if (cmd === 20011) assert.equal(f.call(20010, { hero_id: 1, item_id: item.id }).res, 1);
      f.save(); f.player.flush(true); const before = f.save();
      const persist = f.repo.saveModule.bind(f.repo); let writes = 0;
      f.repo.saveModule = (rid, mod, value) => { persist(rid, mod, value); if (++writes === 2) throw new Error('injected'); };
      const payload = cmd === 20012 ? { ids: [{ id: 1 }] } : { hero_id: 1, item_id: item.id, eqm_id: 1 };
      assert.equal(f.call(cmd, payload).res, 0); assert.equal(writes, 2);
      assert.deepEqual(f.save(), before); assert.deepEqual(f.reload(), before);
      assert.equal(f.packets.some(p => p.cmd === 20003 || p.cmd === 20001), false);
    } finally { f.db.close(); }
  }
});
