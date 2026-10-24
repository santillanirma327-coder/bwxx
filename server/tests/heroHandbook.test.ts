import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { HeroModule, addHero, createHero, getHeroes } from '../src/game/modules/hero.ts';
import { GeneralModule, getGeneralSave } from '../src/game/modules/general.ts';
import { rememberHeroHandbook } from '../src/game/services/heroHandbook.ts';
import { addItem } from '../src/game/services/item.ts';
import { addByLabel } from '../src/game/services/wallet.ts';
import { encodeFrame, decode, ByteReader } from '../src/net/codec.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';

const data = new GameData('data/config');
const schema = JSON.parse(fs.readFileSync('data/protocol/recv.json', 'utf8'))[20013];
function fixture() {
  const db = new Db(':memory:'), repo = new Repo(db);
  const a = repo.findOrCreateAccount({ account: 'hero-handbook-proof', zoneId: 1 });
  const player = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: 'Handbook', lev: 200, career: 0, sex: 1, realm: 0, gold: 0 }));
  const packets: any[] = [], handlers = new Map<number, any>();
  const world: any = { deps: { ...WORLD_DEPS(data), repo }, now: () => 1792730000, log: { info() {}, warn() {}, error() {} } };
  const session: any = { player, world, send: (cmd: number, payload: any) => packets.push({ cmd, data: structuredClone(payload) }) };
  world.getOnline = () => session;
  new HeroModule().register({ on: (cmd, handler) => handlers.set(cmd, handler) });
  new GeneralModule().register({ on: (cmd, handler) => handlers.set(cmd, handler) });
  player.set('hero', { heroes: [], next_id: 1, max_num: 100, buy_count: 0 });
  const call = (cmd = 20013, payload = {}) => { packets.length = 0; handlers.get(cmd)({ cmd, data: payload, session, world }); return packets.findLast(p => p.cmd === cmd)?.data; };
  const reload = () => new Player(repo, repo.getRole(player.rid)!);
  return { db, repo, player, call, reload, packets };
}

test('native handbook query returns both arrays, exact owned stars and wakes, with real wire roundtrip', () => {
  const f = fixture(); try {
    const hero = createHero(105010, 1, 100, 10); hero.wake_lev = 1;
    getHeroes(f.player).heroes.push(hero, { ...hero, id: 2 }); f.player.markDirty('hero');
    const reply = f.call();
    assert.deepEqual(reply, { ids: [{ base_id: 105010, star: 10 }], wake_list: [{ base_id: 105010, lev: 1 }] });
    assert.deepEqual(decode(schema, new ByteReader(encodeFrame(20013, schema, reply).subarray(6))), reply);
    assert.deepEqual(rememberHeroHandbook(f.reload(), []), reply);
    assert.deepEqual(f.call(), reply);
  } finally { f.db.close(); }
});

test('empty account handbook is valid and does not unlock unowned catalogue entries', () => {
  const f = fixture(); try { assert.deepEqual(f.call(), { ids: [], wake_list: [] }); } finally { f.db.close(); }
});

test('new acquisition history survives removal and relogin without inventing earlier stars', () => {
  const f = fixture(); try {
    f.player.commitMutation(() => { assert.ok(addHero(f.player, 105010, 1, 6)); });
    f.player.commitMutation(() => { getHeroes(f.player).heroes = []; f.player.markDirty('hero'); });
    assert.deepEqual(rememberHeroHandbook(f.reload(), []), { ids: [{ base_id: 105010, star: 6 }], wake_list: [] });
    assert.deepEqual(f.call().ids, [{ base_id: 105010, star: 6 }]);
  } finally { f.db.close(); }
});

test('sacrificing a legacy hero before first handbook open preserves its observed entry', () => {
  const f = fixture(); try {
    const hero = createHero(105010, 1, 1, 5); getHeroes(f.player).heroes.push(hero); f.player.markDirty('hero');
    assert.equal(f.call(20012, { ids: [{ id: 1 }] }).res, 1);
    assert.equal(getHeroes(f.reload()).heroes.length, 0);
    assert.deepEqual(f.call().ids, [{ base_id: 105010, star: 5 }]);
  } finally { f.db.close(); }
});

test('star upgrade and awakening keep consumed heroes and both attained states', () => {
  const f = fixture(); try {
    const save = getHeroes(f.player);
    addByLabel(f.player, 'coin', 100000000); addItem(f.player, 1000050, 50000);
    save.heroes = [createHero(105010, 1, 1, 6), ...[2, 3, 4, 5].map(id => createHero(105020, id, 1, 5))];
    f.player.markDirty('hero');
    assert.equal(f.call(20006, { id: 1, loss_list: [{ ids: [2, 3, 4, 5].map(id => ({ id })), item_ids: [] }] }).res, 1);
    const ids = f.call().ids;
    for (const entry of [{ base_id: 105010, star: 6 }, { base_id: 105010, star: 7 }, { base_id: 105020, star: 5 }]) assert.ok(ids.some(h => h.base_id === entry.base_id && h.star === entry.star));
    save.heroes = [createHero(105010, 1, 1, 10), createHero(105010, 2, 1, 6), createHero(105020, 3, 1, 9)];
    f.player.markDirty('hero'); addItem(f.player, 1000050, 20000);
    assert.equal(f.call(20015, { id: 1, loss_list: [2, 3].map(id => ({ ids: [{ id }], item_ids: [] })) }).res, 1);
    assert.deepEqual(f.call().wake_list, [{ base_id: 105010, lev: 1 }]);
    assert.ok(f.call().ids.some(h => h.base_id === 105020 && h.star === 9));
  } finally { f.db.close(); }
});

test('failed acquisition and failed handbook migration do not save false unlocks', () => {
  const f = fixture(); try {
    f.player.flush(true);
    const persist = f.repo.saveModule.bind(f.repo);
    f.repo.saveModule = (rid, module, value) => { persist(rid, module, value); throw new Error('injected handbook failure'); };
    assert.throws(() => f.player.commitMutation(() => addHero(f.player, 105010, 1, 5)));
    assert.deepEqual(getHeroes(f.player).heroes, []);
    assert.equal(f.repo.loadModule(f.player.rid, 'heroHandbook', null), null);
    assert.equal(f.call(), undefined);
    assert.equal(f.packets.length, 0);
    assert.equal(f.repo.loadModule(f.player.rid, 'heroHandbook', null), null);
    f.repo.saveModule = persist;
    assert.deepEqual(f.call(), { ids: [], wake_list: [] });
  } finally { f.db.close(); }
});

test('replacement previews do not unlock heroes; saving preserves old and new entries', () => {
  const f = fixture(); try {
    getHeroes(f.player).heroes.push(createHero(105010, 1, 1, 5)); f.player.markDirty('hero');
    getGeneralSave(f.player).pending['1'] = 105020; f.player.markDirty('general');
    assert.deepEqual(f.call().ids, [{ base_id: 105010, star: 5 }]);
    assert.equal(f.call(30304, { id: 1 }).res, 1);
    assert.deepEqual(rememberHeroHandbook(f.reload(), []).ids, [{ base_id: 105010, star: 5 }, { base_id: 105020, star: 5 }]);
  } finally { f.db.close(); }
});

function nativeMethod(source: string, cls: string, method: string, next: string): string {
  const block = source.slice(source.indexOf('var ' + cls + '='));
  const prefix = 'e.prototype.' + method + '=', start = block.indexOf(prefix) + prefix.length;
  const end = block.indexOf(',e.prototype.' + next + '=', start);
  assert.ok(start >= prefix.length && end > start);
  return block.slice(start, end);
}

test('native filters always refresh ownership and remember the latest selected realm', () => {
  for (const file of ['../client/js/main.min_e2686cb9.js', 'data/acceptance-client/js/main.min_e2686cb9.js']) {
    const source = fs.readFileSync(file, 'utf8');
    const fn = new Function('return (' + nativeMethod(source, 'HeroCtrl', 'gHBDtByRlm', 'getHandBookDataByRealm2') + ');')();
    const calls: number[] = [], ctrl = { m20013Dt: { ids: [], wake_list: [] }, hbRealm: 0, send20013() { calls.push(this.hbRealm); } };
    for (const realm of [1, 5, 2]) fn.call(ctrl, { getDataArray: () => [realm] });
    assert.deepEqual(calls, [1, 5, 2]); assert.equal(ctrl.hbRealm, 2);
  }
});

test('reopening an existing native handbook refreshes its selected realm without early skin access', () => {
  for (const file of ['../client/js/main.min_e2686cb9.js', 'data/acceptance-client/js/main.min_e2686cb9.js']) {
    const source = fs.readFileSync(file, 'utf8');
    const fn = new Function('HeroConst', 'return (' + nativeMethod(source, 'HHBUi', 'onShow', 'onHide') + ');')({ EVT20: 'queryHandbook' });
    const calls: any[] = [], view: any = { btnList: [], selectRadioKey: 4, sendViewEvent: (...args: any[]) => calls.push(args) };
    fn.call(view); assert.deepEqual(calls, []);
    view.lisct = {}; view.btnList = [1, 2, 3, 4, 5, 6];
    fn.call(view); assert.deepEqual(calls, [['queryHandbook', 4]]);
  }
});
