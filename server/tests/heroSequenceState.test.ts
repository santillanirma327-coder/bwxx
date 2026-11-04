import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import fs from 'node:fs';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { HeroModule, addHero, createHero, getHeroes } from '../src/game/modules/hero.ts';
import { RecruitModule } from '../src/game/modules/recruit.ts';
import { DailyTaskModule } from '../src/game/modules/dailyTask.ts';
import { LimitedRecruitModule } from '../src/game/modules/activity/limitedRecruit.ts';
import { HeroChooseRecruitModule } from '../src/game/modules/activity/heroChooseRecruit.ts';
import { limitedRecruitTerm, limitedRecruitState } from '../src/game/services/limitedRecruit.ts';
import { heroChooseTerm, heroChooseState } from '../src/game/services/heroChooseRecruit.ts';
import { grantPairsCtx, newGrantAcc } from '../src/game/modules/activity/util.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
import { RES_ATTR } from '../src/game/services/attrs.ts';
import { encode, decode, ByteReader, ByteWriter } from '../src/net/codec.ts';

const data = new GameData('data/config'), MAX_ID = 0x7fffffff;
const recv = JSON.parse(fs.readFileSync('data/protocol/recv.json', 'utf8'));
function fixture(t: TestContext) {
  const db = new Db(':memory:'), repo = new Repo(db); t.after(() => db.close());
  const a = repo.findOrCreateAccount({ account: 'hero-sequence', zoneId: 1 });
  let p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: '序号验证', lev: 180, career: 0, sex: 1, realm: 1, gold: 0 }));
  p.set('hero', { heroes: [createHero(105010, 1, 30, 5)], next_id: 2, max_num: 100, buy_count: 0, metadata: { keep: 'hero' } });
  p.set('wallet', { res: { [RES_ATTR.gold]: 10000, [RES_ATTR.energy]: 10000, [RES_ATTR.call_score]: 1000,
    [RES_ATTR.call_score_max]: 1000, [RES_ATTR.money]: 100 }, metadata: { keep: 'wallet' } });
  p.set('bag', { items: [{ id: 1000, base_id: 1000070, num: 20, bind: 0 }, { id: 1001, base_id: 1000080, num: 20, bind: 0 },
    { id: 1002, base_id: 105010, num: 1000, bind: 0 }], next_id: 1003 });
  p.set('recruit', { warFreeAt: 1800100000, famousFreeAt: 1800100000, pityCount: 29, warFirst: 1 });
  p.set('formation', { pos: { '1': 1 } }); assert.ok(p.flush(true));
  const packets: { cmd: number; payload: any }[] = [], handlers = new Map<number, any>();
  const session: any = { player: p, send: (cmd: number, payload: any) => packets.push({ cmd, payload: structuredClone(payload) }) };
  const world: any = { deps: { ...WORLD_DEPS(data), repo }, now: () => 1800000000, getOnline: () => session,
    broadcast() {}, log: { info() {}, warn() {}, error() {} } }; session.world = world;
  for (const module of [new RecruitModule(), new HeroModule(), new DailyTaskModule(), new LimitedRecruitModule(), new HeroChooseRecruitModule()])
    module.register({ on: (cmd, h) => handlers.set(cmd, h) });
  const call = (cmd: number, args: any) => { packets.length = 0; handlers.get(cmd)({ cmd, data: args, session, world }); return packets.findLast(r => r.cmd === cmd)?.payload; };
  return { db, repo, session, packets, get p() { return p; },
    cold() { p = new Player(repo, repo.getRole(p.rid)!); session.player = p; },
    sql: () => db.all('SELECT * FROM role_module ORDER BY module'),
    state: () => Object.fromEntries(repo.listModules(p.rid).sort().map(key => [key, structuredClone(p.read(key))])),
    hero: () => repo.loadModule<any>(p.rid, 'hero', undefined),
    replaceHero(value: any) { db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?', JSON.stringify(value), p.rid, 'hero'); },
    call, draw: (type = 1, times = 10) => call(30402, { type, times }),
  };
}

const badCursors = [1, 0, -1, null, true, [], {}, '', 'bad', 1.5, '1.5', MAX_ID, MAX_ID + 1, 0xffffffff, 0x100000000, Number.MAX_SAFE_INTEGER, undefined];
for (const next_id of badCursors) for (const source of ['warm-sql', 'cold-sql', 'pending']) {
  test(`ten recruits refuse unsafe sequence ${JSON.stringify(next_id)} from ${source} without any payment or partial progress`, t => {
    const f = fixture(t), bad = { ...f.hero(), next_id };
    if (source === 'pending') f.p.set('hero', bad);
    else { f.replaceHero(bad); if (source === 'cold-sql') f.cold(); }
    f.state(); f.p.set('unrelated', { pending: 7 });
    const before = f.sql(), cache = structuredClone(f.p.peek('hero')), dirty = f.p.dirtyCount, state = f.state();
    assert.doesNotThrow(() => assert.equal(f.draw().res, 0)); assert.deepEqual(f.sql(), before);
    assert.deepEqual(f.p.peek('hero'), cache); assert.equal(f.p.dirtyCount, dirty); assert.deepEqual(f.state(), state);
    assert.ok(!f.packets.some(r => [12011, 17000, 17001, 20000, 20002, 30502].includes(r.cmd)));
  });
}

for (const next_id of [2, '2', ' 2 ', '2e0']) test('successful allocation retains numeric-string legacy behavior and changes only a committed cursor: ' + JSON.stringify(next_id), t => {
  const f = fixture(t); f.replaceHero({ ...f.hero(), next_id }); f.cold();
  const before = f.sql(); assert.equal((getHeroes(f.p) as any).next_id, next_id); assert.deepEqual(f.sql(), before);
  assert.equal(f.draw().res, 1); assert.deepEqual(f.hero().heroes.map((h: any) => h.id), Array.from({ length: 11 }, (_, i) => i + 1));
  assert.equal(f.hero().next_id, 12); assert.deepEqual(f.hero().metadata, { keep: 'hero' });
  assert.equal(f.repo.loadModule<any>(f.p.rid, 'bag', undefined).items[0].num, 10);
  f.cold(); assert.equal(f.draw(1, 1).res, 1); assert.equal(f.hero().heroes.at(-1).id, 12); assert.equal(f.hero().next_id, 13);
});

test('signed int32 last ten IDs are exactly representable; exhausted state remains readable across reload', t => {
  const f = fixture(t); f.replaceHero({ ...f.hero(), next_id: MAX_ID - 9 }); f.cold();
  assert.equal(f.draw().res, 1); assert.equal(f.hero().next_id, MAX_ID + 1); assert.equal(f.hero().heroes.at(-1).id, MAX_ID);
  const list = f.packets.find(r => r.cmd === 20000)!.payload, writer = new ByteWriter();
  encode(recv[20000], list, writer); const decoded: any = decode(recv[20000], new ByteReader(writer.toBuffer()));
  assert.deepEqual(decoded.list.map((h: any) => h.id), f.hero().heroes.map((h: any) => h.id));
  f.cold(); const before = f.sql(); assert.equal(f.draw(1, 1).res, 0); assert.deepEqual(f.sql(), before);
  assert.equal(getHeroes(f.p).next_id, MAX_ID + 1);
});

for (const next_id of [MAX_ID - 8, MAX_ID + 1, 1]) for (const payment of ['war-ticket', 'famous-ticket', 'gold', 'friendship', 'score', 'free']) {
  if (next_id === MAX_ID - 8 && (payment === 'score' || payment === 'free')) continue;
  test(`all native tavern costs roll back on ${payment} sequence ${next_id}`, t => {
    const f = fixture(t); f.replaceHero({ ...f.hero(), next_id }); f.cold();
    const wallet: any = f.p.read('wallet');
    Object.assign(wallet.res, { '-3': 10000 });
    if (payment === 'gold') { const bag: any = f.p.read('bag'); bag.items = bag.items.filter((v: any) => v.base_id !== 1000080); f.p.markDirty('bag'); }
    if (payment === 'free') { (f.p.read<any>('recruit')!).warFreeAt = 0; f.p.markDirty('recruit'); }
    f.p.markDirty('wallet'); assert.ok(f.p.flush(true)); f.state();
    const before = f.sql(), state = f.state();
    const type = payment === 'famous-ticket' || payment === 'gold' ? 3 : payment === 'friendship' ? 2 : payment === 'score' ? 4 : 1;
    assert.equal(f.draw(type, payment === 'score' || payment === 'free' ? 1 : 10).res, 0);
    assert.deepEqual(f.sql(), before); assert.deepEqual(f.state(), state);
    assert.ok(!f.packets.some(r => r.cmd === 20000 || r.cmd === 12011));
  });
}

for (const heroes of [[createHero(105010, 1), createHero(105010, 1)], [createHero(105010, 0)], [createHero(105010, MAX_ID + 1)], [createHero(105010, 5)], [{ lev: 1 }]]) {
  test('ambiguous legacy roster remains readable but cannot acquire another hero: ' + JSON.stringify(heroes.map((h: any) => h.id)), t => {
    const f = fixture(t); f.replaceHero({ ...f.hero(), heroes, next_id: 4 }); f.cold();
    const before = f.sql(); assert.deepEqual(getHeroes(f.p).heroes, heroes); assert.deepEqual(f.sql(), before);
    assert.equal(f.draw(1, 1).res, 0); assert.deepEqual(f.sql(), before);
  });
}

test('missing legacy cursor is left untouched by reads and rejected by acquisition; absent module starts at one', t => {
  const f = fixture(t), missing = f.hero(); delete missing.next_id; f.replaceHero(missing); f.cold();
  const before = f.sql(); assert.deepEqual(getHeroes(f.p), missing); assert.equal(f.draw(1, 1).res, 0); assert.deepEqual(f.sql(), before);
  f.db.run('DELETE FROM role_module WHERE rid=? AND module=?', f.p.rid, 'hero'); f.cold();
  f.p.commitMutation(() => assert.equal(addHero(f.p, 105010)!.id, 1)); assert.equal(f.hero().next_id, 2);
});

test('shared direct and fragment acquisitions reject the same bad durable cursor without consuming fragments', t => {
  const f = fixture(t), bad = { ...f.hero(), next_id: 1 }; f.replaceHero(bad);
  const before = f.sql(), cache = structuredClone(f.p.peek('hero'));
  assert.throws(() => addHero(f.p, 105010)); assert.deepEqual(f.sql(), before); assert.deepEqual(f.p.peek('hero'), cache);
  assert.equal(f.call(17051, { id: 105010, num: 2 }).res, 0); assert.deepEqual(f.sql(), before);
  f.replaceHero({ ...bad, next_id: 2 }); assert.equal(f.call(17051, { id: 105010, num: 2 }).res, 1);
  assert.deepEqual(f.hero().heroes.map((h: any) => h.id), [1, 2, 3]);
});

test('partial storage failure restores original string cursor, batch, payment and pending; retry allocates once', t => {
  const f = fixture(t); f.replaceHero({ ...f.hero(), next_id: '2' }); f.cold(); f.state(); f.p.set('unrelated', { pending: 9 });
  const before = f.sql(), state = f.state(), dirty = f.p.dirtyCount, persist = f.repo.saveModule.bind(f.repo); let writes = 0;
  f.repo.saveModule = (rid, key, value) => { persist(rid, key, value); if (++writes === 2) throw Error('injected partial hero sequence write'); };
  assert.equal(f.draw(3).res, 0); assert.equal(writes, 2); assert.deepEqual(f.sql(), before); assert.deepEqual(f.state(), state); assert.equal(f.p.dirtyCount, dirty);
  assert.ok(!f.packets.some(r => r.cmd === 20000 || r.cmd === 12011));
  f.repo.saveModule = persist; assert.equal(f.draw(3).res, 1); assert.equal(f.hero().next_id, 12);
  assert.deepEqual(f.hero().heroes.map((h: any) => h.id), Array.from({ length: 11 }, (_, i) => i + 1));
  assert.deepEqual(f.repo.loadModule(f.p.rid, 'unrelated', undefined), { pending: 9 });
});

for (const next_id of [0, 1, MAX_ID + 1]) test('ordinary hero reads cannot remove the save guard against overwriting authoritative sequence ' + next_id, t => {
  const f = fixture(t); f.replaceHero({ ...f.hero(), next_id }); f.state(); const before = f.sql();
  assert.equal(f.draw().res, 0); getHeroes(f.p); f.p.markDirty('hero');
  assert.equal(f.p.flush(true), false); assert.deepEqual(f.sql(), before);
  f.replaceHero({ ...f.hero(), next_id: 2 }); assert.equal(f.draw().res, 1); assert.equal(f.hero().next_id, 12);
});

test('a valid ahead pending cursor is honored and never replaced by the older SQL cursor', t => {
  const f = fixture(t); f.p.set('hero', { ...f.hero(), next_id: '10', metadata: { keep: 'ahead-pending' } });
  assert.equal(f.draw().res, 1); assert.deepEqual(f.hero().heroes.map((h: any) => h.id), [1, ...Array.from({ length: 10 }, (_, i) => i + 10)]);
  assert.equal(f.hero().next_id, 20); assert.deepEqual(f.hero().metadata, { keep: 'ahead-pending' });
});

for (const kind of ['limited', 'choice']) for (const payment of ['token', 'gold', 'free']) for (const source of ['sql', 'pending']) {
  test(`${kind} ${payment} acquisition atomically refuses ${source} collision without advancing reward history`, t => {
    const f = fixture(t), world = f.session.world; world.deps.config.openTime = 0;
    world.now = () => Date.parse('2026-10-23T12:00:00+08:00') / 1000;
    const token = kind === 'limited' ? 1000180 : 1000290, key = kind === 'limited' ? 'limitedRecruit' : 'heroChooseRecruit';
    const saved = kind === 'limited' ? limitedRecruitState(f.p, limitedRecruitTerm(world)!) : heroChooseState(world, f.p, heroChooseTerm(world)!);
    f.p.set(key, { ...saved, freeAt: payment === 'free' ? 0 : world.now() + 86400 });
    if (payment === 'token') { const bag = f.p.read<any>('bag')!; bag.items.push({ id: bag.next_id++, base_id: token, num: 20, bind: 0 }); f.p.markDirty('bag'); }
    assert.ok(f.p.flush(true)); const bad = { ...f.hero(), next_id: 1 };
    if (source === 'sql') f.replaceHero(bad); else f.p.set('hero', bad);
    f.state(); f.p.set('unrelated', { pending: 11 }); const before = f.sql(), state = f.state(), dirty = f.p.dirtyCount;
    const cmd = kind === 'limited' ? 19037 : 19341;
    assert.equal(f.call(cmd, { times: payment === 'free' ? 1 : 10 }).res, 0);
    assert.deepEqual(f.sql(), before); assert.deepEqual(f.state(), state); assert.equal(f.p.dirtyCount, dirty);
    assert.ok(!f.packets.some(r => [12011, 17000, 17001, 17021, 19330, 20000].includes(r.cmd)));
  });
}

test('shared mixed activity reward rolls back earlier resources when the later full hero cannot be allocated', t => {
  const f = fixture(t); f.replaceHero({ ...f.hero(), next_id: 1 }); f.state(); const before = f.sql(), state = f.state();
  const ctx: any = { world: f.session.world, session: f.session, data: {}, cmd: 0 };
  assert.throws(() => f.p.commitMutation(() => grantPairsCtx(ctx, f.p, [{ base_id: 2, num: 100 }, { base_id: 101010, num: 1 }], newGrantAcc())));
  assert.deepEqual(f.sql(), before); assert.deepEqual(f.state(), state); assert.deepEqual(f.packets, []);
});
