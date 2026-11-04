import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { HeroModule, createHero, heroCapacity, initHeroCap, getHeroes } from '../src/game/modules/hero.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
import { encode, decode, ByteReader, ByteWriter } from '../src/net/codec.ts';
import fs from 'node:fs';

const data = new GameData('data/config'); initHeroCap(data);
const schema = JSON.parse(fs.readFileSync('data/protocol/recv.json', 'utf8'))[20007];
function roundTrip(reply: any) { const w = new ByteWriter(); encode(schema, reply, w); return decode(schema, new ByteReader(w.toBuffer())); }
function fixture(t: TestContext, fields: any = {}, gold = 5000) {
  const db = new Db(':memory:'), repo = new Repo(db); t.after(() => db.close());
  const a = repo.findOrCreateAccount({ account: 'capacity-state', zoneId: 1 });
  let p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: '扩位验证', lev: 110, career: 0, sex: 1, realm: 0, gold: 0 }));
  const hero: any = { heroes: [createHero(105010, 1, 30, 5)], next_id: 2, max_num: 100, buy_count: 0, metadata: { keep: 'roster' }, ...fields };
  p.set('hero', hero); p.set('wallet', { res: { '-3': gold }, metadata: { keep: 'wallet' } });
  p.set('bag', { items: [], next_id: 1000 }); p.set('formation', { pos: {} }); assert.ok(p.flush(true));
  const packets: any[] = [], handlers = new Map<number, any>();
  const session: any = { player: p, send: (cmd: number, payload: any) => packets.push({ cmd, payload: structuredClone(payload) }) };
  const world: any = { deps: { ...WORLD_DEPS(data), repo }, now: () => 1800000000, getOnline: () => session, log: { info() {}, warn() {}, error() {} } };
  session.world = world; new HeroModule().register({ on: (cmd, h) => handlers.set(cmd, h) });
  return { db, repo, session, packets, get p() { return p; },
    cold() { p = new Player(repo, repo.getRole(p.rid)!); session.player = p; },
    sql: () => db.all('SELECT * FROM role_module ORDER BY module'),
    state: () => ({ hero: repo.loadModule<any>(p.rid, 'hero', undefined), wallet: repo.loadModule<any>(p.rid, 'wallet', undefined) }),
    call(cmd = 20007) { packets.length = 0; handlers.get(cmd)({ cmd, data: {}, session, world }); return packets.findLast(r => r.cmd === cmd)?.payload; },
    corrupt(key: string, raw: string) { db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?', raw, p.rid, key); },
  };
}

for (const fields of [{ max_num: '100' }, { buy_count: '0' }, { max_num: undefined }, { buy_count: undefined },
  { max_num: undefined, buy_count: undefined }, { max_num: '770', buy_count: '27' }, { max_num: 100, buy_count: '30' },
  { max_num: '1e2', buy_count: ' 0 ' }, { max_num: 0 }, { max_num: 101, buy_count: 0 }]) {
  test('legacy capacity buys exactly five places and normalizes only successful writes: ' + JSON.stringify(fields), t => {
    const f = fixture(t, fields); f.cold();
    const before = f.sql(), original = f.state(); const initial = heroCapacity(f.p);
    assert.deepEqual(f.sql(), before); assert.equal(f.call(20000).max_num, initial); assert.deepEqual(f.sql(), before);
    let gold = original.wallet.res['-3'];
    const count = Number(fields.buy_count ?? 0);
    for (let i = 0; i < 3; i++) {
      const price = [100, 100, 150, 200, 250, 300][Math.min(count + i, 5)];
      const reply = f.call(); assert.equal(reply.res, 1); assert.equal(reply.max_num, initial + (i + 1) * 5);
      assert.equal(reply.buy_count, count + i + 1); gold -= price;
      assert.equal(f.state().wallet.res['-3'], gold);
      assert.equal(typeof f.state().hero.max_num, 'number'); assert.equal(typeof f.state().hero.buy_count, 'number');
      assert.deepEqual(f.state().hero.heroes, original.hero.heroes); assert.deepEqual(f.state().hero.metadata, original.hero.metadata);
      assert.deepEqual(roundTrip(reply), reply);
      f.cold(); assert.equal(heroCapacity(f.p), initial + (i + 1) * 5);
    }
  });
}

for (const fields of [{ max_num: '100', buy_count: '0' }, { max_num: undefined, buy_count: undefined }]) test('insufficient gold retains exact legacy fields, pending and missing modules '+JSON.stringify(fields), t => {
  const f = fixture(t, fields, 99); f.db.run('DELETE FROM role_module WHERE rid=? AND module=?', f.p.rid, 'bag'); f.cold();
  f.p.set('unrelated', { pending: 7 }); const before = f.sql(), dirty = f.p.dirtyCount;
  assert.equal(f.call().res, 0); assert.deepEqual(f.sql(), before); assert.equal(f.p.dirtyCount, dirty);
  assert.equal(f.p.peek('hero'), undefined); assert.equal(f.p.peek('wallet'), undefined);
  assert.ok(!f.packets.some(r => [12011, 20000, 20002].includes(r.cmd)));
  f.corrupt('wallet', JSON.stringify({ res: { '-3': 1000 } })); assert.equal(f.call().res, 1);
  assert.equal(f.state().wallet.res['-3'], 900); assert.equal(heroCapacity(f.p), 105);
});

for (const key of ['max_num', 'buy_count']) for (const value of [null, true, [], {}, '', 'bad', -1, 1.5, '1.5', 9007199254740992]) {
  for (const source of ['warm-sql', 'cold-sql', 'pending']) test(`bad capacity ${key}/${JSON.stringify(value)}/${source} refuses and guards saved evidence`, t => {
    const f = fixture(t); const healthy = f.state().hero, bad = { ...healthy, [key]: value };
    if (source === 'pending') f.p.set('hero', bad);
    else { f.corrupt('hero', JSON.stringify(bad)); if (source === 'cold-sql') f.cold(); }
    f.p.set('unrelated', { pending: 7 }); const before = f.sql(), cache = structuredClone(f.p.peek('hero')), dirty = f.p.dirtyCount;
    assert.doesNotThrow(() => assert.equal(f.call().res, 0));
    assert.deepEqual(f.sql(), before); assert.deepEqual(f.p.peek('hero'), cache); assert.equal(f.p.dirtyCount, dirty);
    assert.ok(!f.packets.some(r => [12011, 20000, 20002].includes(r.cmd)));
    if (cache !== undefined) { f.p.markDirty('hero'); assert.equal(f.p.flush(true), false); }
    else assert.throws(() => f.repo.saveModule(f.p.rid, 'hero', healthy));
    assert.deepEqual(f.sql(), before);
  });
}

for (const key of ['wallet', 'hero']) for (const source of ['warm-sql', 'cold-sql', 'pending']) test(`capacity independently validates ${key} ${source}`, t => {
  const f = fixture(t), raw = key === 'wallet' ? { res: { '-3': '5000' } } : { ...f.state().hero, buy_count: 'bad' };
  if (source === 'pending') f.p.set(key, raw); else { f.corrupt(key, JSON.stringify(raw)); if (source === 'cold-sql') f.cold(); }
  f.p.set('unrelated', { pending: 5 }); const before = f.sql(), cache = structuredClone(f.p.peek(key)), dirty = f.p.dirtyCount;
  assert.doesNotThrow(() => assert.equal(f.call().res, 0)); assert.deepEqual(f.sql(), before);
  assert.deepEqual(f.p.peek(key), cache); assert.equal(f.p.dirtyCount, dirty);
});

for (const count of [0, 1, 2, 3, 4, 5, 27]) test('exact native expansion price at purchase count '+count, t => {
  const cost = [100, 100, 150, 200, 250, 300][Math.min(count, 5)]; const f = fixture(t, { buy_count: count }, cost);
  const initial = heroCapacity(f.p); assert.equal(f.call().res, 1); assert.equal(f.state().wallet.res['-3'], 0);
  assert.equal(heroCapacity(f.p), initial + 5); const after = f.sql(); assert.equal(f.call().res, 0); assert.deepEqual(f.sql(), after);
});

test('capacity int16 ceiling permits the last five then refuses without wraparound or payment', t => {
  const f = fixture(t, { max_num: 32762 }); const reply = f.call(); assert.equal(reply.res, 1); assert.equal(reply.max_num, 32767);
  assert.deepEqual(roundTrip(reply), reply);
  const before = f.sql(); assert.equal(f.call().res, 0); assert.deepEqual(f.sql(), before);
});
for (const fields of [{ max_num: 32763 }, { buy_count: 6554 }, { max_num: Number.MAX_SAFE_INTEGER }, { buy_count: Number.MAX_SAFE_INTEGER }]) {
  test('unrepresentable capacity refuses before payment '+JSON.stringify(fields), t => {
    const f = fixture(t, fields); const before = f.sql(), reply = f.call(); assert.equal(reply.res, 0); assert.deepEqual(f.sql(), before);
    assert.deepEqual(roundTrip(reply), reply);
  });
}

test('partial writes roll back payment, legacy normalization and unrelated pending, then retry exactly once', t => {
  const f = fixture(t, { max_num: '100', buy_count: '0' }); f.p.set('unrelated', { pending: 9 });
  const before = f.sql(), cache = structuredClone(f.p.peek('hero')), dirty = f.p.dirtyCount, persist = f.repo.saveModule.bind(f.repo); let writes = 0;
  f.repo.saveModule = (rid, module, value) => { persist(rid, module, value); if (++writes === 2) throw Error('injected partial save'); };
  assert.equal(f.call().res, 0); assert.deepEqual(f.sql(), before); assert.deepEqual(f.p.peek('hero'), cache); assert.equal(f.p.dirtyCount, dirty);
  assert.ok(!f.packets.some(r => [12011, 20000, 20002].includes(r.cmd))); f.repo.saveModule = persist;
  assert.equal(f.call().res, 1); assert.equal(heroCapacity(f.p), 105); assert.equal(f.state().wallet.res['-3'], 4900);
  assert.deepEqual(f.repo.loadModule(f.p.rid, 'unrelated', undefined), { pending: 9 }); f.cold(); assert.equal(heroCapacity(f.p), 105);
});

test('missing hero and wallet records remain missing after rejected first expansion', t => {
  const f = fixture(t); f.db.run('DELETE FROM role_module WHERE rid=? AND module IN (?,?)', f.p.rid, 'hero', 'wallet'); f.cold();
  const before = f.sql(); assert.equal(f.call().res, 0); assert.deepEqual(f.sql(), before); assert.equal(f.p.dirtyCount, 0);
  assert.equal(f.p.peek('hero'), undefined); assert.equal(f.p.peek('wallet'), undefined);
});
