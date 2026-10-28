import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {Db} from '../src/db/db.ts';
import {Repo} from '../src/db/repo.ts';
import {Player} from '../src/game/player.ts';
import {TitleModule, getTitleSave} from '../src/game/modules/title.ts';
import {getLookSave, LookModule} from '../src/game/modules/look.ts';
import {GameData} from '../src/data/configLoader.ts';
import {WORLD_DEPS} from '../tools/testEnv.ts';

const data = new GameData('data/config');
function fixture(t: TestContext, bare = false) {
  const db = new Db(':memory:'), repo = new Repo(db);
  t.after(() => db.close());
  const a = repo.findOrCreateAccount({account: 'title-wear', zoneId: 1});
  const p = new Player(repo, repo.createRole({accountId: a.id, zoneId: 1, name: '称号玩家', lev: 200, career: 1, sex: 1, realm: 1, gold: 0}));
  const expire = Math.floor(Date.now() / 1000) + 3600;
  if (!bare) {
    p.set('title', {owned: {'3000004': {expire, permanent: false}, '3000003': {expire: 0, permanent: true}}});
    getLookSave(p);
    p.flush(true);
  }
  const packets: {cmd: number; data: any}[] = [], profiles: number[] = [];
  const world: any = {deps: {...WORLD_DEPS(data), repo}, now: () => Math.floor(Date.now() / 1000), log: {info() {}, error() {}}, invalidateRank() {}, rankEntries: () => [], onlineByRid: new Map(), notifyRoleProfileChanged: (id: number) => profiles.push(id)};
  let observe: ((cmd: number, value: any) => void) | undefined;
  const session: any = {player: p, world, send: (cmd: number, value: any) => {observe?.(cmd, value); packets.push({cmd, data: structuredClone(value)});}};
  const handlers = new Map<number, Function>();
  new TitleModule().register({on: (cmd, h) => handlers.set(cmd, h)});
  const call = (cmd: number, id = 3000004) => {packets.length = 0; handlers.get(cmd)!({world, session, cmd, data: {id}, reply: session.send}); return packets.find(x => x.cmd === cmd)?.data;};
  const snapshot = () => structuredClone({row: p.row, title: p.read('title'), look: p.read('look'), hero: p.read('hero'), wallet: p.read('wallet'), dirty: p.dirtyCount, sql: db.all('SELECT * FROM role_module WHERE rid=? ORDER BY module', p.rid)});
  return {db, repo, p, world, session, packets, profiles, call, snapshot, expire, onSend: (fn: typeof observe) => observe = fn};
}

for (const cmd of [12212, 12213]) {
  test(`title ${cmd} persists wear before success without granting or extending ownership`, t => {
    const f = fixture(t), owned = structuredClone(getTitleSave(f.p));
    f.onSend((c, v) => {if (c === cmd && v.res === 1) assert.equal(getLookSave(new Player(f.repo, f.repo.getRole(f.p.rid)!)).cur.title, 3000004);});
    assert.equal(f.call(cmd).res, 1);
    assert.deepEqual(getTitleSave(f.p), owned);
    assert.deepEqual(f.profiles, [f.p.rid]);
    assert.equal(f.packets.find(x => x.cmd === 12201)!.data.list.find((r: any) => r.key === 4).val, 3000004);
    assert.equal(f.packets.find(x => x.cmd === 12011)!.data.looks.find((r: any) => r.key === 4).val, 3000004);
    assert.deepEqual(f.packets.find(x => x.cmd === 12211)!.data.arr.map((r: any) => r.id), [3000003, 3000004]);
  });
  test(`title ${cmd} write-after failure restores SQL, modules and pending state then retries`, t => {
    const f = fixture(t), save = f.repo.saveModule.bind(f.repo);
    f.p.set('pending-title', {value: 7});
    const before = f.snapshot();
    f.repo.saveModule = (...args) => {save(...args); throw Error('title write-after');};
    assert.equal(f.call(cmd).res, 0);
    assert.deepEqual(f.snapshot(), before);
    assert.deepEqual(f.profiles, []);
    assert.equal(f.packets.length, 1);
    f.repo.saveModule = save;
    assert.equal(f.call(cmd).res, 1);
    assert.equal(getLookSave(new Player(f.repo, f.repo.getRole(f.p.rid)!)).cur.title, 3000004);
  });
  test(`title ${cmd} rejects unknown, unowned and expired titles without default modules`, t => {
    const f = fixture(t, true), before = f.snapshot();
    for (const id of [9999999, 3000004, 3000005]) {
      assert.equal(f.call(cmd, id).res, 0);
      assert.deepEqual(f.snapshot(), before);
    }
    f.p.set('title', {owned: {'3000004': {expire: Math.floor(Date.now() / 1000) - 1, permanent: false}}});
    f.p.flush(true);
    const expired = f.snapshot();
    assert.equal(f.call(cmd).res, 0);
    assert.deepEqual(f.snapshot(), expired);
    assert.deepEqual(f.profiles, []);
  });
}

test('native title repeated wear cannot extend timed ownership or award extra attributes', t => {
  const f = fixture(t), before = structuredClone(getTitleSave(f.p));
  assert.equal(f.call(12213).res, 1);
  assert.equal(f.call(12213).res, 1);
  assert.deepEqual(getTitleSave(f.p), before);
  assert.equal(f.packets.find(x => x.cmd === 12211)!.data.arr.find((r: any) => r.id === 3000004).time, f.expire);
});

test('compatibility title clear is durable and does not grant a title', t => {
  const f = fixture(t), owned = structuredClone(getTitleSave(f.p));
  assert.equal(f.call(12213).res, 1);
  assert.equal(f.call(12212, 0).res, 1);
  assert.equal(getLookSave(new Player(f.repo, f.repo.getRole(f.p.rid)!)).cur.title, 0);
  assert.deepEqual(getTitleSave(f.p), owned);
});

test('first title clear failure restores absent defaults and the native wear rejects zero', t => {
  const f = fixture(t, true), before = f.snapshot();
  f.repo.saveModule = () => {throw Error('title first save');};
  assert.equal(f.call(12212, 0).res, 0);
  assert.deepEqual(f.snapshot(), before);
  assert.equal(f.call(12213, 0).res, 0);
  assert.deepEqual(f.snapshot(), before);
});

test('title list excludes unowned, expired and missing-config records and keeps absolute expiry', t => {
  const f = fixture(t);
  getTitleSave(f.p).owned['3000005'] = {expire: 1, permanent: false};
  getTitleSave(f.p).owned['9999999'] = {expire: 0, permanent: true};
  f.call(12211);
  const rows = f.packets.find(x => x.cmd === 12211)!.data.arr;
  assert.equal(rows.some((r: any) => r.id === 3000005 || r.id === 3000006 || r.id === 9999999), false);
  assert.equal(rows.find((r: any) => r.id === 3000004).time, f.expire);
});

test('look system refresh uses authoritative title ownership and cannot reintroduce unlocked rows', t => {
  const f = fixture(t);
  assert.equal(f.call(12213).res, 1);
  const before = f.snapshot(), expected = f.packets.find(x => x.cmd === 12211)!.data;
  f.packets.length = 0;
  new LookModule().pushTitle({world: f.world, session: f.session, cmd: 0, data: {}, reply() {}});
  assert.deepEqual(f.packets.find(x => x.cmd === 12211)!.data, expected);
  assert.deepEqual(f.snapshot(), before);
});
