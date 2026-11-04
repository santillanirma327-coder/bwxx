import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { AchieveModule } from '../src/game/modules/achieve.ts';
import { createHero } from '../src/game/modules/hero.ts';
import { LoginModule } from '../src/game/modules/login.ts';
import { World } from '../src/game/world.ts';
import { Session } from '../src/game/session.ts';
import { assertEconomicState } from '../src/game/services/welfareValidation.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';

const data = new GameData('data/config');
const originalBag = (): any => ({
  items: Array.from({ length: 6 }, (_, i) => ({ id: 1000 + i, base_id: 11105010, num: 1, bind: 1,
    lev: 5, exattr: [{ type: 2, target: 0, value: 5, desc: '' }], metadata: { keep: i } })),
  next_id: 1006, metadata: { keep: 'inventory' },
});
const damagedBag = (change: (item: any) => void) => { const bag = originalBag(); change(bag.items[0]); return bag; };
const invalidValues = [-1, '5', 1.5, null, true, 9007199254740992];
const damaged = [
  ...invalidValues.map(value => damagedBag(item => { item.lev = value; })),
  ...invalidValues.map(value => damagedBag(item => { delete item.lev; item.exattr[0].value = value; })),
  ...[null, {}, 'broken', [null], [[]]].map(exattr => damagedBag(item => { item.exattr = exattr; })),
  damagedBag(item => { item.exattr[0].type = '2'; }),
  damagedBag(item => { delete item.exattr[0].value; }),
];
const badRaw = JSON.stringify(damaged[0]);

function fixture(t: TestContext) {
  const db = new Db(':memory:'), repo = new Repo(db); t.after(() => db.close());
  const account = repo.findOrCreateAccount({ account: 'weapon-source', zoneId: 1 });
  let p = new Player(repo, repo.createRole({ accountId: account.id, zoneId: 1, name: '神兵来源', lev: 180, career: 0, sex: 1, realm: 1, gold: 0 }));
  const heroes = Array.from({ length: 6 }, (_, i) => ({ ...createHero(105010, i + 1, 100, 6),
    weapon_list: [{ id: 1000 + i, base_id: 11105010, pos: 1, lev: 5 }] }));
  p.set('hero', { heroes, next_id: 7, max_num: 100, buy_count: 0 });
  p.set('formation', { pos: Object.fromEntries(heroes.map(h => [h.id, h.id])) });
  p.set('wallet', { res: {} }); p.set('bag', originalBag());
  p.set('achieve', { entries: {}, snapshot_version: 3, metadata: { keep: 'claims' } });
  const packets: any[] = [], handlers = new Map<number, any>(), module = new AchieveModule();
  const session: any = { player: p, send: (cmd: number, payload: any) => packets.push({ cmd, payload: structuredClone(payload) }) };
  const world: any = { deps: { ...WORLD_DEPS(data), repo }, now: () => 1800000000,
    getOnline: () => session, log: { info() {}, error() {}, warn() {} } };
  session.world = world; module.register({ on: (cmd, handler) => handlers.set(cmd, handler) });
  module.onEnter({ session, world } as any); assert.ok(p.flush(true));
  assert.equal(repo.loadModule<any>(p.rid, 'achieve', undefined).entries[2901].status, 1);
  packets.length = 0;
  return { db, repo, module, session, world, packets, get p() { return p; },
    cold() { p = new Player(repo, repo.getRole(p.rid)!); session.player = p; },
    corrupt(raw: string) { db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?', raw, p.rid, 'bag'); },
    sql: () => db.all('SELECT * FROM role_module ORDER BY module'),
    call(cmd: number, args = {}) { packets.length = 0; handlers.get(cmd)({ cmd, data: args, session, world }); return packets.findLast(p => p.cmd === cmd)?.payload; },
  };
}

for (const raw of damaged.map(JSON.stringify)) for (const source of ['warm-sql', 'cold-sql', 'pending']) for (const cmd of [12501, 12503]) {
  test(`weapon inventory evidence ${source}/${cmd}: ${raw}`, t => {
    const f = fixture(t);
    if (source === 'pending') f.p.set('bag', JSON.parse(raw));
    else { f.corrupt(raw); if (source === 'cold-sql') f.cold(); }
    f.p.set('unrelated', { pending: 9 });
    const before = f.sql(), pending = structuredClone(f.p.peek('bag')), dirty = f.p.dirtyCount;
    assert.doesNotThrow(() => {
      const reply = f.call(cmd, { id: 2901 });
      if (cmd === 12503) assert.equal(reply.res, 0);
      else { assert.equal(reply.achieve_list.length, 397); assert.ok(reply.achieve_list.every((e: any) => e.progress === 0 && e.status === 0)); }
    });
    assert.deepEqual(f.sql(), before); assert.deepEqual(f.p.peek('bag'), pending); assert.equal(f.p.dirtyCount, dirty);
    assert.ok(!f.packets.some(p => [17021, 17001, 12011, 12502].includes(p.cmd)));
    if (pending !== undefined) { f.p.markDirty('bag'); assert.equal(f.p.flush(true), false); }
    else assert.throws(() => f.repo.saveModule(f.p.rid, 'bag', originalBag()));
    assert.deepEqual(f.sql(), before);
  });
}

for (const mode of ['flush', 'saveAll', 'mutation', 'batch', 'repo']) test(`weapon evidence guards background ${mode} after economic re-registration`, t => {
  const f = fixture(t);
  f.call(12501); assertEconomicState({ session: f.session, world: f.world } as any, ['bag']);
  const pending: any = f.p.read('bag'); pending.metadata.pending = 8; f.p.markDirty('bag'); f.p.set('unrelated', { pending: 8 });
  f.corrupt(badRaw); const before = f.sql(), expected = structuredClone(pending);
  if (mode === 'flush') assert.equal(f.p.flush(true), false);
  if (mode === 'saveAll') assert.equal(f.p.saveAll(), false);
  if (mode === 'mutation') assert.throws(() => f.p.commitMutation(() => { f.p.set('wallet', { res: { '-3': 9 } }); }));
  if (mode === 'batch') assert.throws(() => Player.commitModuleBatch(f.repo, [{ player: f.p, modules: {}, includePending: true }]));
  if (mode === 'repo') assert.throws(() => f.repo.saveModule(f.p.rid, 'bag', expected));
  assert.deepEqual(f.sql(), before); assert.deepEqual(f.p.read('bag'), expected);
  f.corrupt(JSON.stringify(originalBag())); assert.ok(f.p.flush(true));
  assert.deepEqual(f.repo.loadModule(f.p.rid, 'bag', undefined), expected);
  assert.deepEqual(f.repo.loadModule(f.p.rid, 'unrelated', undefined), { pending: 8 });
});

test('cold bad weapon level blocks fresh defaults and grants exact original award only after repair', t => {
  const f = fixture(t); f.db.run('DELETE FROM role_module WHERE rid=? AND module=?', f.p.rid, 'achieve');
  f.corrupt(badRaw); f.cold(); const before = f.sql();
  assert.doesNotThrow(() => f.module.onEnter({ session: f.session, world: f.world } as any));
  assert.deepEqual(f.sql(), before); assert.equal(f.p.peek('achieve'), undefined);
  assert.equal(f.call(12503, { id: 2901 }).res, 0); assert.deepEqual(f.sql(), before);
  f.corrupt(JSON.stringify(originalBag())); assert.equal(f.call(12503, { id: 2901 }).res, 1);
  assert.equal(f.repo.loadModule<any>(f.p.rid, 'wallet', undefined).res['-2'], 100000);
  const bag = f.repo.loadModule<any>(f.p.rid, 'bag', undefined);
  assert.equal(bag.items.filter((i: any) => i.base_id === 1000150).reduce((n: number, i: any) => n + i.num, 0), 1);
  assert.deepEqual(bag.items.slice(0, 6), originalBag().items); assert.deepEqual(bag.metadata, originalBag().metadata);
  f.cold(); assert.equal(f.call(12503, { id: 2901 }).res, 0);
});

for (const source of ['warm-sql', 'cold-sql', 'pending']) for (const cmd of [10006, 10007]) test(`weapon inventory blocks login before binding or takeover ${source}/${cmd}`, async t => {
  const f = fixture(t), world = new World({ ...WORLD_DEPS(data), repo: f.repo } as any);
  const session = new Session({ id: 'weapon-candidate', close() {} } as any, { sendFrame() {} } as any, world);
  session.account = f.repo.getAccountById(f.p.row.account_id)!; session.state = 1; world.addSession(session);
  const owner = new Session({ id: 'weapon-owner', close() {} } as any, { sendFrame() {} } as any, world);
  if (source !== 'cold-sql') { owner.player = f.p; owner.account = session.account; world.addSession(owner); world.addOnline(owner); }
  if (source === 'pending') f.p.set('bag', JSON.parse(badRaw)); else f.corrupt(badRaw);
  const before = f.sql(), packets: any[] = [], handlers = new Map<number, any>();
  new LoginModule().register({ on: (cmd, handler) => handlers.set(cmd, handler) });
  await handlers.get(cmd)({ session, world, cmd, data: { rid: f.p.rid }, reply: (_cmd: number, payload: any) => packets.push(payload) });
  assert.equal(packets.at(-1)?.code, 0); assert.equal(session.player, null); assert.deepEqual(f.sql(), before);
  if (source !== 'cold-sql') assert.equal(world.getOnline(f.p.rid), owner);
  if (source === 'pending') f.p.set('bag', originalBag()); else f.corrupt(JSON.stringify(originalBag()));
  await handlers.get(cmd)({ session, world, cmd, data: { rid: f.p.rid }, reply: (_cmd: number, payload: any) => packets.push(payload) });
  assert.equal(packets.at(-1)?.code, 1); assert.equal(session.player?.rid, f.p.rid);
});

for (const variant of ['missing', 'zero', 'fallback', 'unknown-level', 'other-item', 'unknown-item']) test(`legacy weapon inventory preserves ${variant} and metadata`, t => {
  const f = fixture(t), bag = originalBag();
  if (variant === 'missing') { delete bag.items[0].lev; delete bag.items[0].exattr; }
  if (variant === 'zero') { bag.items[0].lev = 0; bag.items[0].exattr = []; }
  if (variant === 'fallback') delete bag.items[0].lev;
  if (variant === 'unknown-level') bag.items[0].lev = 9999;
  if (variant === 'other-item') bag.items.push({ id: bag.next_id++, base_id: 1000120, num: 1, bind: 1, lev: 'legacy', metadata: { keep: true } });
  if (variant === 'unknown-item') bag.items.push({ id: bag.next_id++, base_id: 99999999, num: 1, bind: 1, lev: 'legacy', metadata: { keep: true } });
  f.corrupt(JSON.stringify(bag)); f.cold(); const before = f.sql();
  assert.equal(f.call(12501).achieve_list.length, 397); assert.deepEqual(f.sql(), before);
  assert.equal(f.call(12503, { id: 2901 }).res, 1);
  assert.deepEqual(f.repo.loadModule<any>(f.p.rid, 'bag', undefined).items.slice(0, bag.items.length), bag.items);
});
