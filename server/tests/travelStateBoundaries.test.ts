import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { TravelModule } from '../src/game/modules/travel.ts';
import { createHero } from '../src/game/modules/hero.ts';
import { RES_ATTR } from '../src/game/services/attrs.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
const data = new GameData('data/config');
function fixture() {
  const db = new Db(':memory:'), repo = new Repo(db), account = repo.findOrCreateAccount({ account: 'travel-boundary', zoneId: 1 });
  const p = new Player(repo, repo.createRole({ accountId: account.id, zoneId: 1, name: 'TravelBoundary', lev: 220, career: 1, sex: 1, realm: 1, gold: 0 }));
  const travel = { events: [{ id: 1, base_id: 100001, rare_id: 1, cond_ids: [1, 6], hero_ids: [], accept_time: 0, finish_time: 0, done: false }], seq: 2, freeUsed: 0, lastRefresh: 0, finished: [], day: '2026-11-02' };
  p.set('travel', travel); p.set('hero', { heroes: [createHero(105020, 1, 100, 5), createHero(201010, 2, 1, 1)], next_id: 3, max_num: 100, buy_count: 0 });
  p.set('wallet', { res: { [RES_ATTR.gold]: 1000, [RES_ATTR.travel]: 22000 } }); p.set('bag', { next_id: 1000, items: [] }); p.flush(true);
  const handlers = new Map<number, any>(), packets: any[] = [];
  const world: any = { deps: { ...WORLD_DEPS(data), repo }, now: () => Date.parse('2026-11-02T04:00:00Z') / 1000, log: { info() {}, warn() {}, error() {} } };
  const session: any = { player: p, world, send: (cmd: number, value: any) => packets.push({ cmd, data: structuredClone(value) }) };
  const module = new TravelModule(); module.register({ on: (cmd, fn) => handlers.set(cmd, fn) });
  const args = (cmd: number) => cmd === 30202 ? { id: 1, hero_id_list: [{ id: 1 }, { id: 2 }] } : { id: 1 };
  const call = (cmd: number, value: any = args(cmd)) => { packets.length = 0; handlers.get(cmd)({ world, session, cmd, data: value }); return packets.find(p => p.cmd === cmd)?.data; };
  const snapshot = () => ({ cache: Object.fromEntries(['hero', 'wallet', 'bag', 'travel', 'unrelated'].map(k => [k, structuredClone(p.read(k))])), dirty: p.dirtyCount, row: structuredClone(p.row), sql: db.all('SELECT * FROM role_module ORDER BY module') });
  return { db, repo, p, world, call, snapshot, packets, session, travel, module };
}
for (const cmd of [30202, 30203, 30205]) test(`rejected first travel ${cmd} creates no defaults and retains unrelated pending`, () => {
  const f = fixture(); try {
    f.db.run('DELETE FROM role_module WHERE rid=? AND module=?', f.p.rid, 'travel');
    const fresh = new Player(f.repo, f.p.row); f.session.player = fresh; fresh.set('unrelated', { important: 'pending' });
    const before = f.db.all('SELECT * FROM role_module ORDER BY module');
    assert.equal(f.call(cmd, { id: 999, hero_id_list: [] }).res, 0);
    assert.deepEqual(f.db.all('SELECT * FROM role_module ORDER BY module'), before); assert.equal(fresh.read('travel'), undefined);
    assert.equal(fresh.dirtyCount, 1); assert.deepEqual(fresh.read('unrelated'), { important: 'pending' });
  } finally { f.db.close(); }
});
for (const cmd of [30202, 30203, 30204, 30205]) test(`travel ${cmd} rejection rolls back day or condition repairs without flushing pending wallet`, () => {
  const f = fixture(); try {
    f.p.read<any>('travel').day = '2026-11-01';
    if (cmd === 30204) { f.p.read<any>('travel').day = '2026-11-02'; f.p.read<any>('travel').freeUsed = 2; }
    f.p.markDirty('travel'); f.p.flush(true);
    f.p.set('wallet', { res: { [RES_ATTR.gold]: 0, [RES_ATTR.travel]: 0 } });
    const before = f.snapshot(); assert.equal(f.call(cmd).res, 0); assert.deepEqual(f.snapshot(), before);
    assert.deepEqual(f.packets.map(p => p.cmd), [cmd]);
  } finally { f.db.close(); }
});
for (const cmd of [30201, 30202, 30203, 30204, 30205]) for (const raw of ['{broken', 'null', '[]']) test(`travel ${cmd} cannot overwrite durable ${raw} hidden by healthy cache`, () => {
  const f = fixture(); try {
    f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?', raw, f.p.rid, 'travel');
    f.p.set('unrelated', { keep: 1 }); const before = f.snapshot(), response = f.call(cmd);
    if (cmd === 30201) assert.deepEqual(response.event_list, []); else assert.equal(response.res, 0);
    assert.deepEqual(f.snapshot(), before); assert.deepEqual(f.packets.map(p => p.cmd), [cmd]);
  } finally { f.db.close(); }
});
for (const [key, cmd] of [['wallet', 30201], ['wallet', 30202], ['wallet', 30204], ['hero', 30202], ['bag', 30204], ['bag', 30203], ['bag', 30205]] as const)
  for (const raw of ['{broken', 'null']) test(`travel ${cmd} refuses corrupt durable ${key} behind valid cached ownership or currency`, () => {
    const f = fixture(); try {
      f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?', raw, f.p.rid, key);
      const before = f.snapshot(), response = f.call(cmd);
      if (cmd === 30201) assert.deepEqual(response.event_list, []); else assert.equal(response.res, 0);
      assert.deepEqual(f.snapshot(), before);
    } finally { f.db.close(); }
  });
for (const corrupt of [null, [], { ...fixtureShape(), freeUsed: -1 }, { ...fixtureShape(), freeUsed: '0' }, { ...fixtureShape(), day: '2026-02-31' }, { ...fixtureShape(), seq: 0 }])
  test(`malformed pending travel ${JSON.stringify(corrupt)} cannot be repaired into free refresh`, () => {
    const f = fixture(); try {
      f.p.set('travel', structuredClone(corrupt)); const before = f.snapshot(); assert.equal(f.call(30204).res, 0); assert.deepEqual(f.snapshot(), before);
    } finally { f.db.close(); }
  });
function fixtureShape() { return { events: [], seq: 1, freeUsed: 0, lastRefresh: 0, finished: [], day: '2026-11-02' }; }
test('cold travel query preserves an unreadable existing row and returns encodable empty state', () => {
  const f = fixture(); try {
    f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?', '{broken', f.p.rid, 'travel');
    const fresh = new Player(f.repo, f.p.row); f.session.player = fresh;
    const rows = f.db.all('SELECT * FROM role_module ORDER BY module');
    assert.deepEqual(f.call(30201).event_list, []); assert.equal(fresh.dirtyCount, 0);
    assert.deepEqual(f.db.all('SELECT * FROM role_module ORDER BY module'), rows);
  } finally { f.db.close(); }
});
test('valid old unpadded day and absent condition IDs still repair once and survive a real new Player', () => {
  const f = fixture(); try {
    f.p.read<any>('travel').day = '2026-11-2'; delete f.p.read<any>('travel').events[0].cond_ids; f.p.markDirty('travel'); f.p.flush(true);
    assert.equal(f.call(30201).event_list.length, 6); assert.equal(f.p.read<any>('travel').day, '2026-11-02');
    assert.deepEqual(new Player(f.repo, f.p.row).read('travel'), f.p.read('travel')); assert.equal(f.p.dirtyCount, 0);
  } finally { f.db.close(); }
});
for (const raw of ['{broken', 'null']) test(`travel login cap cannot change pending currency behind durable ${raw}`, () => {
  const f = fixture(); try {
    f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?', raw, f.p.rid, 'wallet');
    f.p.set('wallet', { res: { [RES_ATTR.travel]: 23000, [RES_ATTR.gold]: 1000 } });
    const before = f.snapshot(); f.module.onEnter({ session: f.session, world: f.world } as any); assert.deepEqual(f.snapshot(), before);
  } finally { f.db.close(); }
});
test('travel login still caps valid over-limit currency without creating travel progress', () => {
  const f = fixture(); try {
    f.p.set('wallet', { res: { [RES_ATTR.travel]: 23000, [RES_ATTR.gold]: 1000 } }); f.p.flush(true);
    f.db.run('DELETE FROM role_module WHERE rid=? AND module=?', f.p.rid, 'travel');
    const fresh = new Player(f.repo, f.p.row); f.session.player = fresh;
    f.module.onEnter({ session: f.session, world: f.world } as any);
    assert.equal(fresh.read<any>('wallet').res[RES_ATTR.travel], 22000); assert.equal(fresh.read('travel'), undefined); assert.equal(fresh.dirtyCount, 1);
  } finally { f.db.close(); }
});
