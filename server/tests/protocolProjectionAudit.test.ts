import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { createHero } from '../src/game/modules/hero.ts';
import { projectHero } from '../src/game/services/heroProjection.ts';
import { TravelModule } from '../src/game/modules/travel.ts';
import { SealModule } from '../src/game/modules/seal.ts';
import { loadProtocol } from '../src/net/protocol.ts';
import { encodeFrame, decode, ByteReader } from '../src/net/codec.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
const data = new GameData('data/config'), proto = loadProtocol({ protocolDir: 'data/protocol' } as never);
function wire(cmd: number, payload: any) {
  const missing: string[] = [], schema = proto.recvSchema(cmd)!;
  const frame = encodeFrame(cmd, schema, payload, { fillDefaults: true, onMissing: path => missing.push(path) });
  assert.deepEqual(missing, [], 'R' + cmd + ': ' + missing.join(','));
  return decode(schema, new ByteReader(frame.subarray(6))) as any;
}
function fixture() {
  const db = new Db(':memory:'), repo = new Repo(db), a = repo.findOrCreateAccount({ account: 'projection-fields', zoneId: 1 });
  const player = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: 'Fields', lev: 160, career: 1, sex: 1, realm: 0, gold: 0 }));
  const now = 1793362000, packets: any[] = [], handlers = new Map<number, any>();
  const world: any = { deps: { ...WORLD_DEPS(data), repo }, now: () => now, log: { info() {}, warn() {}, error() {} }, getOnline: () => undefined };
  const session: any = { world, player, send(cmd: number, value: any) { packets.push({ cmd, data: structuredClone(value) }); } };
  const register = { on: (cmd: number, handler: any) => { assert.equal(handlers.has(cmd), false); handlers.set(cmd, handler); } };
  new TravelModule().register(register); new SealModule().register(register);
  const hero = createHero(105010, 1, 100, 5);
  player.set('hero', { heroes: [hero], next_id: 2, max_num: 100, buy_count: 0 }); player.set('formation', { pos: { 1: 1 } });
  player.set('wallet', { res: { '-3': 100, '-2': 0, '-50': 22000 } }); player.set('bag', { items: [], next_id: 1 });
  player.set('travel', { day: '2026-10-30', seq: 7, freeUsed: 0, lastRefresh: 0, finished: [], events: Array.from({ length: 6 }, (_, i) => ({
    id: i + 1, base_id: 100001, rare_id: 1, cond_ids: [1, 6], hero_ids: i === 5 ? [1] : [], accept_time: i === 5 ? now - 60 : 0,
    finish_time: i === 5 ? now + 600 : 0, done: false })) }); player.flush(true);
  const call = (cmd: number, payload: any = {}) => { packets.length = 0; handlers.get(cmd)({ cmd, data: payload, world, session }); const reply = packets.findLast(p => p.cmd === cmd); assert.ok(reply, 'Missing R' + cmd); return reply.data; };
  const saved = () => ({ hero: repo.loadModule(player.rid, 'hero', null), wallet: repo.loadModule(player.rid, 'wallet', null), travel: repo.loadModule(player.rid, 'travel', null), bag: repo.loadModule(player.rid, 'bag', null) });
  return { db, repo, player, world, hero, call, saved };
}

test('legacy missing rune and soul fields encode explicitly without mutating the saved hero or changing its fight capacity', () => {
  const hero: any = createHero(105010, 1, 100, 5), complete = projectHero(hero, data); delete hero.rune_id; delete hero.soul_list;
  const before = structuredClone(hero), row = projectHero(hero, data);
  assert.equal(row.rune_id, 0); assert.deepEqual(row.soul_list, []); assert.equal(row.fc, complete.fc); assert.deepEqual(row.attr_list, complete.attr_list);
  assert.equal(wire(20000, { list: [row], max_num: 100, buy_count: 0 }).list[0].rune_id, 0); assert.deepEqual(hero, before);
});

test('invalid jade exattr types are removed only from the wire copy and valid equipment data retains order and references', () => {
  const hero: any = createHero(105010, 1, 100, 5), valid = { type: 17, target: 0, value: 3, desc: '' };
  hero.jade_list = [{ id: 800, base_id: 4000206, pos: 1, lev: 0, exattr: [valid, { type: null, target: 0, value: 9, desc: '' }, { type: 32768, target: 0, value: 4, desc: '' }] }];
  const before = structuredClone(hero), row: any = projectHero(hero, data); assert.deepEqual(row.jade_list[0].exattr, [valid]);
  assert.equal(row.jade_list[0].exattr[0], valid); assert.notEqual(row.jade_list, hero.jade_list); assert.deepEqual(hero, before);
  wire(20000, { list: [row], max_num: 100, buy_count: 0 });
  hero.jade_list[0].exattr = [valid]; const good = projectHero(hero, data); assert.equal(good.jade_list, hero.jade_list);
});

test('rune projection preserves actual IDs and normalizes legacy numeric strings while unsafe int32 values cannot crash encoding', () => {
  for (const [value, expected] of [[9003001, 9003001], ['9003001', 9003001], [-1, 0], [NaN, 0], [Infinity, 0], [2147483648, 0], [1.5, 0]] as const) {
    const hero: any = createHero(105010, 1, 100, 5); hero.rune_id = value; const row = projectHero(hero, data); assert.equal(row.rune_id, expected);
    assert.equal(wire(20000, { list: [row], max_num: 100, buy_count: 0 }).list[0].rune_id, expected); assert.equal(hero.rune_id, value);
  }
});

test('many legacy heroes have no missing fields and their persisted module remains unchanged after the real projection', () => {
  const f = fixture(); try {
    const heroes: any[] = Array.from({ length: 32 }, (_, i) => { const h: any = createHero(105010, i + 1, 100, 5); if (i % 2) delete h.rune_id; return h; });
    f.player.set('hero', { heroes, next_id: 33, max_num: 100, buy_count: 0 }); f.player.flush(true); const before = f.saved();
    const rows = heroes.map(h => projectHero(h, data, f.player)); assert.equal(wire(20000, { list: rows, max_num: 100, buy_count: 0 }).list.length, 32);
    assert.deepEqual(f.saved(), before); assert.ok(heroes.filter((_, i) => i % 2).every(h => !Object.hasOwn(h, 'rune_id')));
  } finally { f.db.close(); }
});

test('travel query and real successful refresh encode their distinct time fields and preserve a dispatched event exactly', () => {
  const f = fixture(); try {
    const query = f.call(30201); assert.equal(query.event_list.length, 6); assert.equal(wire(30201, query).event_list.find((e: any) => e.id === 6).finish_time, f.world.now() + 600);
    assert.ok(query.event_list.every((e: any) => !Object.hasOwn(e, 'accept_time')));
    const reply = f.call(30204); assert.equal(reply.res, 1); const decoded = wire(30204, reply);
    assert.equal(decoded.event_list.length, 6); assert.equal(decoded.event_list.find((e: any) => e.id === 6).accept_time, f.world.now() - 60);
    assert.ok(reply.event_list.every((e: any) => !Object.hasOwn(e, 'finish_time')));
    assert.equal(f.player.read<any>('travel')!.events.find((e: any) => e.id === 6).finish_time, f.world.now() + 600);
    assert.equal(wire(30201, f.call(30201)).event_list.find((e: any) => e.id === 6).finish_time, f.world.now() + 600);
  } finally { f.db.close(); }
});

test('travel insufficient and partial SQL failure responses encode fully and preserve their existing atomic rollback', () => {
  for (const failure of ['funds', 'SQL']) {
    const f = fixture(); try {
      f.player.read<any>('travel')!.freeUsed = 2; f.player.markDirty('travel'); f.player.set('wallet', { res: { '-3': failure === 'funds' ? 0 : 100 } }); f.player.flush(true);
      const before = f.saved(); if (failure === 'SQL') { const save = f.repo.saveModule.bind(f.repo); f.repo.saveModule = (rid, name, value) => { save(rid, name, value); if (name === 'travel') throw Error('partial travel fields'); }; }
      const reply = f.call(30204); assert.equal(reply.res, 0); wire(30204, reply); assert.deepEqual(f.saved(), before);
    } finally { f.db.close(); }
  }
});

test('seal strengthen failures encode new_lev for absent heroes and slots without spending resources', () => {
  const f = fixture(); try {
    const before = f.saved();
    for (const hero_id of [999, 1]) { const reply = f.call(20042, { hero_id, pos: 1, up_num: 1 }); assert.equal(reply.res, 0); assert.equal(reply.new_lev, 0); wire(20042, reply); }
    assert.deepEqual(f.saved(), before);
  } finally { f.db.close(); }
});

test('seal insufficient-material failure reports the actual current level rather than zero', () => {
  const f = fixture(); try {
    f.hero.seal_list = [{ id: 800, base_id: 6001010, pos: 1, exattr: [] }]; f.hero.dragon_seal_list = [{ pos: 1, dragon_seal_lev: 2, dragon_destiny_lev: 0 }];
    f.player.markDirty('hero'); f.player.flush(true); const before = f.saved(), reply = f.call(20042, { hero_id: 1, pos: 1, up_num: 1 });
    assert.equal(reply.res, 0); assert.equal(reply.new_lev, 2); wire(20042, reply); assert.deepEqual(f.saved(), before);
  } finally { f.db.close(); }
});
