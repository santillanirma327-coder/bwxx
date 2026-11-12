import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { TravelModule } from '../src/game/modules/travel.ts';
import { DailyTaskModule, getDailyTaskSave } from '../src/game/modules/dailyTask.ts';
import { createHero } from '../src/game/modules/hero.ts';
import { addRes, getRes, getWallet } from '../src/game/services/wallet.ts';
import { RES_ATTR } from '../src/game/services/attrs.ts';
import { addItem, countItem, getBag } from '../src/game/services/item.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';

function fixture() {
  const db = new Db(':memory:'), repo = new Repo(db), data = new GameData('data/config');
  const account = repo.findOrCreateAccount({ account: 'travel-economy', zoneId: 1 });
  const player = new Player(repo, repo.createRole({ accountId: account.id, zoneId: 1, name: 'Travel', career: 0, sex: 1, realm: 0, lev: 200, gold: 0 }));
  const packets: {cmd: number; data: any}[] = [], handlers = new Map<number, any>();
  const world: any = { deps: { ...WORLD_DEPS(data), repo }, now: () => Date.parse('2026-10-22T15:59:59Z') / 1000,
    log: { info() {}, warn() {}, error() {} }, getOnline: () => null };
  const session: any = { player, world, send(cmd: number, value: any) { packets.push({ cmd, data: structuredClone(value) }); } };
  const daily = new DailyTaskModule(); daily.register({ on() {} }); daily.onEnter({ session, world } as any);
  new TravelModule().register({ on: (cmd, fn) => handlers.set(cmd, fn) });
  player.set('hero', { heroes: [createHero(105020, 1, 100, 5), createHero(201010, 2, 1, 1), createHero(301010, 3, 1, 1)], next_id: 4, max_num: 100, buy_count: 0 });
  player.set('travel', { day: '2026-10-22', events: [{ id: 1, base_id: 100001, rare_id: 1, cond_ids: [1, 6], hero_ids: [], accept_time: 0, finish_time: 0, done: false }], seq: 2, freeUsed: 0, lastRefresh: 0, finished: [] });
  addRes(player, RES_ATTR.travel, 22000); addRes(player, RES_ATTR.gold, 100);
  getBag(player); player.flush(true);
  const call = (cmd: number, args = {}) => { packets.length = 0; handlers.get(cmd)({ cmd, data: args, session, world }); };
  const last = (cmd: number) => packets.findLast(p => p.cmd === cmd)?.data;
  const snapshot = (p = player) => structuredClone({ travel: p.get('travel', () => ({})), wallet: getWallet(p), bag: getBag(p), daily: getDailyTaskSave(p) });
  const reload = () => new Player(repo, repo.getRole(player.rid)!);
  const save = () => player.get<any>('travel', () => ({}));
  return { db, repo, data, player, world, call, last, snapshot, reload, save, packets };
}

test('seven-day travel counts completed purple rewards and successful refresh, with no acceleration or replay credit',()=>{
  const f=fixture();try {
    f.world.modules=[{name:'sevenGoal'}];f.world.now=()=>f.player.row.created_at+1;
    const event=f.save().events[0];event.rare_id=4;event.finish_time=f.world.now()+60;event.hero_ids=[1,2];f.player.markDirty('travel');f.player.flush(true);
    f.call(30203,{id:event.id});assert.equal(f.last(30203).res,1);assert.equal(f.player.read('sevenGoal'),undefined);
    const original=f.repo.saveModule.bind(f.repo);f.repo.saveModule=(...args)=>{original(...args);if(args[1]==='sevenGoal')throw Error('goal travel partial SQL');};
    f.call(30203,{id:event.id});assert.equal(f.last(30203).res,0);assert.equal(f.reload().read('sevenGoal'),undefined);
    f.repo.saveModule=original;f.call(30203,{id:event.id});assert.equal(f.last(30203).res,1);assert.equal(f.reload().read<any>('sevenGoal').counters.travelPurple,1);
    f.call(30203,{id:event.id});assert.equal(f.last(30203).res,0);assert.equal(f.player.read<any>('sevenGoal').counters.travelPurple,1);
    f.call(30204);assert.equal(f.last(30204).res,1);assert.equal(f.reload().read<any>('sevenGoal').counters.travelRefresh,1);
  }finally{f.db.close();}
});

test('travel refresh uses two free attempts, then one voucher, then 30 gold, and preserves dispatched events', () => {
  const f = fixture(); try {
    f.save().events[0].finish_time = f.world.now() + 500; f.save().events[0].hero_ids = [1, 2];
    const busy = structuredClone(f.save().events[0]); addItem(f.player, 1000160, 1);
    f.call(30201); assert.equal(f.last(30201).left_ref_times, 2); assert.equal(f.last(30201).is_activity_open, 0);
    for (let i = 0; i < 4; i++) {
      f.call(30204); assert.equal(f.last(30204).res, 1);
      assert.equal(f.last(30204).left_ref_times, Math.max(0, 1 - i));
      assert.equal(getRes(f.player, RES_ATTR.travel), 22000);
      assert.equal(getRes(f.player, RES_ATTR.gold), i === 3 ? 70 : 100);
      assert.equal(countItem(f.player, 1000160), i < 2 ? 1 : 0);
      assert.equal(f.save().events.length, 6); assert.deepEqual(f.save().events.find((e: any) => e.id === 1), busy);
      assert.deepEqual(f.snapshot(f.reload()), f.snapshot());
    }
    addRes(f.player, RES_ATTR.gold, -70); f.player.flush(true); const before = f.snapshot();
    f.call(30204); assert.equal(f.last(30204).res, 0); assert.deepEqual(f.snapshot(), before);
  } finally { f.db.close(); }
});

for (const ids of [[1, 1], [2, 3], [1, 999], [1, 2.5]]) {
  test(`travel dispatch refuses invalid ownership, duplicate or unsatisfied conditions: ${ids}`, () => {
    const f = fixture(); try {
      const before = f.snapshot(); f.call(30202, { id: 1, hero_id_list: ids.map(id => ({ id })) });
      assert.equal(f.last(30202).res, 0); assert.deepEqual(f.snapshot(), before);
    } finally { f.db.close(); }
  });
}

test('travel condition set permits the same Wei hero to satisfy both star and realm; normal dispatch costs 2000', () => {
  const f = fixture(); try {
    assert.equal(Number(f.data.record<any>('hero_data', 'heroBase', 105020)?.realm), 1);
    f.call(30202, { id: 1, hero_id_list: [{ id: 2 }, { id: 1 }] });
    assert.equal(f.last(30202).res, 1); assert.equal(getRes(f.player, RES_ATTR.travel), 20000);
    assert.equal(f.save().events[0].finish_time, f.world.now() + 120 * 60);
    assert.deepEqual(f.snapshot(f.reload()), f.snapshot());
    f.call(30202, { id: 1, hero_id_list: [{ id: 1 }, { id: 2 }] }); assert.equal(f.last(30202).res, 0);
    assert.equal(getRes(f.player, RES_ATTR.travel), 20000);
  } finally { f.db.close(); }
});

test('travel activity discount follows only scheduled 1401 terms with inclusive endpoints', () => {
  const f = fixture(); try {
    const start = f.world.now(); f.world.deps.config.openTime = start - 14 * 86400;
    for (const [offset, expected] of [[-1, 0], [0, 1], [7 * 86400 - 1, 1], [7 * 86400, 0]]) {
      f.world.now = () => start + offset; f.call(30201); assert.equal(f.last(30201).is_activity_open, expected);
    }
    f.world.now = () => start; f.call(30202, { id: 1, hero_id_list: [{ id: 1 }, { id: 2 }] });
    assert.equal(f.last(30202).res, 1); assert.equal(getRes(f.player, RES_ATTR.travel), 20200);
  } finally { f.db.close(); }
});

test('travel refresh reset uses Shanghai world midnight, persists on query, and never resets on clock rollback', () => {
  const f = fixture(); try {
    f.save().freeUsed = 2; f.player.markDirty('travel'); f.player.flush(true);
    f.world.now = () => Date.parse('2026-10-22T16:00:00Z') / 1000;
    f.call(30201); assert.equal(f.last(30201).left_ref_times, 2); assert.deepEqual(f.snapshot(f.reload()), f.snapshot());
    f.call(30204); assert.equal(f.last(30204).left_ref_times, 1);
    f.world.now = () => Date.parse('2026-10-22T15:59:59Z') / 1000;
    f.call(30201); assert.equal(f.last(30201).left_ref_times, 1); assert.equal(f.save().day, '2026-10-23');
  } finally { f.db.close(); }
});

for (const cmd of [30202, 30203, 30204, 30205]) {
  test(`travel ${cmd} rolls back partial saves without success or gain popup; retry survives relog`, () => {
    const f = fixture(); try {
      f.call(30201);
      if (cmd === 30203 || cmd === 30205) {
        f.save().events[0].finish_time = f.world.now() - 1; f.save().events[0].hero_ids = [1, 2];
      }
      if (cmd === 30204) { f.save().freeUsed = 2; addItem(f.player, 1000160, 1); }
      f.player.markDirty('travel'); f.player.flush(true); const before = f.snapshot();
      const original = f.repo.saveModule.bind(f.repo); let writes = 0;
      f.repo.saveModule = (...args) => { original(...args); if (++writes === 2) throw new Error('injected travel partial save'); };
      const args = { id: 1, hero_id_list: [{ id: 1 }, { id: 2 }] };
      f.call(cmd, args); assert.equal(writes, 2); assert.equal(f.last(cmd).res, 0);
      assert.equal(f.last(17021), undefined); assert.equal(f.last(12011), undefined);
      assert.deepEqual(f.snapshot(), before); assert.deepEqual(f.snapshot(f.reload()), before);
      f.repo.saveModule = original; f.call(cmd, args); assert.equal(f.last(cmd).res, 1);
      assert.deepEqual(f.snapshot(f.reload()), f.snapshot());
      if (cmd === 30203 || cmd === 30205) {
        const after = f.snapshot(); f.call(cmd, args); assert.equal(f.last(cmd).res, 0);
        assert.equal(f.last(17021), undefined); assert.deepEqual(f.snapshot(), after);
      }
    } finally { f.db.close(); }
  });
}

test('travel acceleration charges exact tier gold, completes without claiming and uses world time', () => {
  const f = fixture(); try {
    f.save().events[0].finish_time = f.world.now() + 7200; f.save().events[0].hero_ids = [1, 2];
    const exp = getRes(f.player, RES_ATTR.hero_exp);
    f.call(30203, { id: 1 }); assert.equal(f.last(30203).res, 1);
    assert.equal(getRes(f.player, RES_ATTR.gold), 80); assert.equal(f.save().events[0].finish_time, f.world.now());
    assert.equal(f.last(17021), undefined); assert.equal(getRes(f.player, RES_ATTR.hero_exp), exp);
    f.call(30205); assert.equal(f.last(30205).res, 1); assert.deepEqual(f.last(30205).finish_list, [{ id: 1 }]);
    assert.equal(getRes(f.player, RES_ATTR.hero_exp), exp + 5000); assert.equal(getRes(f.player, RES_ATTR.travel), 22000);
    assert.deepEqual(f.snapshot(f.reload()), f.snapshot());
  } finally { f.db.close(); }
});

test('travel legacy event conditions persist once, and dispatched heroes stay occupied until reward claim', () => {
  const f = fixture(); try {
    delete f.save().events[0].cond_ids; f.call(30201);
    const fixed = structuredClone(f.save().events[0].cond_ids);
    f.call(30201); assert.deepEqual(f.save().events[0].cond_ids, fixed);
    assert.deepEqual(f.snapshot(f.reload()), f.snapshot());
    f.save().events[0].cond_ids = [1, 6];
    f.save().events[0].hero_ids = [1, 2]; f.save().events[0].finish_time = f.world.now() - 1;
    f.save().events[1] = { ...structuredClone(f.save().events[0]), id: 2, hero_ids: [], finish_time: 0 };
    f.player.markDirty('travel'); f.player.flush(true);
    f.call(30202, { id: 2, hero_id_list: [{ id: 1 }, { id: 2 }] }); assert.equal(f.last(30202).res, 0);
    assert.equal(getRes(f.player, RES_ATTR.travel), 22000);
    f.call(30203, { id: 1 }); assert.equal(f.last(30203).res, 1);
    f.call(30202, { id: 2, hero_id_list: [{ id: 1 }, { id: 2 }] }); assert.equal(f.last(30202).res, 1);
  } finally { f.db.close(); }
});

test('travel star condition cannot be bypassed with the correct realm and condition checks ignore selected order', () => {
  const f = fixture(); try {
    f.player.get<any>('hero', () => ({})).heroes[0].star = 1;
    f.call(30202, { id: 1, hero_id_list: [{ id: 1 }, { id: 2 }] }); assert.equal(f.last(30202).res, 0);
    assert.equal(getRes(f.player, RES_ATTR.travel), 22000);
    f.player.get<any>('hero', () => ({})).heroes[0].star = 2;
    f.call(30202, { id: 1, hero_id_list: [{ id: 2 }, { id: 1 }] }); assert.equal(f.last(30202).res, 1);
  } finally { f.db.close(); }
});

for (const [remain, cost] of [[1, 0], [3600, 0], [3601, 20], [7200, 20], [7201, 30], [14400, 30], [14401, 40], [21600, 40], [21601, 50], [28800, 50], [28801, 60], [57600, 60]]) {
  test(`travel acceleration ${remain}s costs ${cost}, persists and does not release heroes`, () => {
    const f = fixture(); try {
      f.save().events[0].hero_ids = [1, 2]; f.save().events[0].finish_time = f.world.now() + remain;
      f.call(30203, { id: 1 }); assert.equal(f.last(30203).res, 1);
      assert.equal(getRes(f.player, RES_ATTR.gold), 100 - cost); assert.equal(f.last(17021), undefined);
      assert.deepEqual(f.last(30201).exe_id_list, [{ id: 1 }, { id: 2 }]);
      assert.deepEqual(f.snapshot(f.reload()), f.snapshot());
    } finally { f.db.close(); }
  });
}

test('travel claim-all rolls back all events if saving any reward fails, then grants each exactly once', () => {
  const f = fixture(); try {
    f.call(30201);
    for (const e of f.save().events.slice(0, 2)) { e.base_id = 100001; e.rare_id = 1; e.cond_ids = [1, 6]; e.finish_time = f.world.now() - 1; }
    f.player.markDirty('travel'); f.player.flush(true); const before = f.snapshot();
    const save = f.repo.saveModule.bind(f.repo); let count = 0;
    f.repo.saveModule = (...args) => { save(...args); if (++count === 2) throw Error('batch failure'); };
    f.call(30205); assert.equal(f.last(30205).res, 0); assert.equal(f.last(17021), undefined);
    assert.deepEqual(f.snapshot(), before); assert.deepEqual(f.snapshot(f.reload()), before);
    f.repo.saveModule = save; f.call(30205); assert.equal(f.last(30205).res, 1);
    assert.equal(f.last(30205).finish_list.length, 2); assert.equal(getRes(f.player, RES_ATTR.hero_exp), 10000);
    assert.equal(countItem(f.player, 1000080), 2); assert.equal(f.save().events.length, 6);
    const after = f.snapshot(); f.call(30205); assert.equal(f.last(30205).res, 0); assert.deepEqual(f.snapshot(), after);
  } finally { f.db.close(); }
});
