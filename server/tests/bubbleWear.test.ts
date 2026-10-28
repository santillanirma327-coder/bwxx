import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {Db} from '../src/db/db.ts';
import {Repo} from '../src/db/repo.ts';
import {Player} from '../src/game/player.ts';
import {LookModule, getLookSave} from '../src/game/modules/look.ts';
import {GameData} from '../src/data/configLoader.ts';
import {WORLD_DEPS} from '../tools/testEnv.ts';

const data = new GameData('data/config');
function fixture(t: TestContext, bare = false) {
  const db = new Db(':memory:'), repo = new Repo(db);
  t.after(() => db.close());
  const a = repo.findOrCreateAccount({account: 'bubble-wear', zoneId: 1});
  const p = new Player(repo, repo.createRole({accountId: a.id, zoneId: 1, name: '气泡玩家', lev: 200, career: 1, sex: 1, realm: 1, gold: 0}));
  const expire = Math.floor(Date.now() / 1000) + 3600;
  if (!bare) {
    getLookSave(p).expire.bubble['20000002'] = expire;
    p.markDirty('look');
    p.flush(true);
  }
  const packets: {cmd: number; data: any}[] = [], profiles: number[] = [];
  const world: any = {deps: {...WORLD_DEPS(data), repo}, now: () => Math.floor(Date.now() / 1000), log: {info() {}, error() {}}, invalidateRank() {}, notifyRoleProfileChanged: (id: number) => profiles.push(id)};
  let observe: ((cmd: number, value: any) => void) | undefined;
  const session: any = {player: p, world, send: (cmd: number, value: any) => {observe?.(cmd, value); packets.push({cmd, data: structuredClone(value)});}};
  const handlers = new Map<number, Function>();
  new LookModule().register({on: (cmd, h) => handlers.set(cmd, h)});
  const call = (cmd = 12253, id = 20000002) => {packets.length = 0; handlers.get(cmd)!({world, session, cmd, data: {id}, reply: session.send}); return packets.find(x => x.cmd === cmd)?.data;};
  const snapshot = () => structuredClone({row: p.row, look: p.read('look'), hero: p.read('hero'), wallet: p.read('wallet'), recharge: p.read('recharge'), dirty: p.dirtyCount, sql: db.all('SELECT * FROM role_module WHERE rid=? ORDER BY module', p.rid)});
  return {repo, p, packets, profiles, call, snapshot, expire, onSend: (fn: typeof observe) => observe = fn};
}

test('native bubble wear is durable before success and never extends its existing expiry', t => {
  const f = fixture(t), before = structuredClone(getLookSave(f.p).expire);
  f.onSend((cmd, value) => {if (cmd === 12253 && value.res === 1) assert.equal(getLookSave(new Player(f.repo, f.repo.getRole(f.p.rid)!)).cur.bubble, 20000002);});
  assert.equal(f.call().res, 1);
  assert.deepEqual(getLookSave(f.p).expire, before);
  assert.equal(f.packets.find(x => x.cmd === 12251)!.data.wear_id, 20000002);
  assert.equal(f.packets.find(x => x.cmd === 12201)!.data.list.find((r: any) => r.key === 6).val, 20000002);
  assert.equal(f.packets.find(x => x.cmd === 12011)!.data.looks.find((r: any) => r.key === 6).val, 20000002);
  assert.deepEqual(f.profiles, [f.p.rid]);
});

test('native bubble save-after failure restores SQL and pending state then permits retry', t => {
  const f = fixture(t), save = f.repo.saveModule.bind(f.repo);
  f.p.set('pending-bubble', {value: 7});
  const before = f.snapshot();
  f.repo.saveModule = (...args) => {save(...args); throw Error('bubble write-after');};
  assert.equal(f.call().res, 0);
  assert.deepEqual(f.snapshot(), before);
  assert.deepEqual(f.profiles, []);
  assert.equal(f.packets.length, 1);
  f.repo.saveModule = save;
  assert.equal(f.call().res, 1);
  assert.equal(getLookSave(new Player(f.repo, f.repo.getRole(f.p.rid)!)).cur.bubble, 20000002);
});

test('invalid, unowned and expired bubble wear cannot grant appearance or create defaults', t => {
  const f = fixture(t, true), before = f.snapshot();
  for (const id of [99999999, 20000002, 20000003, 0]) {
    assert.equal(f.call(12253, id).res, 0);
    assert.deepEqual(f.snapshot(), before);
  }
  getLookSave(f.p).expire.bubble['20000002'] = Math.floor(Date.now() / 1000) - 1;
  f.p.flush(true);
  const expired = f.snapshot();
  assert.equal(f.call().res, 0);
  assert.deepEqual(f.snapshot(), expired);
  assert.deepEqual(f.profiles, []);
});

test('bubble query is read-only and sends only owned entries with absolute expiry', t => {
  const f = fixture(t), before = f.snapshot();
  const info = f.call(12251);
  assert.deepEqual(info.arr, [{id: 20000001, time: 0}, {id: 20000002, time: f.expire}]);
  assert.deepEqual(f.snapshot(), before);
});

test('first bubble query projects initial gift without saving any default module', t => {
  const f = fixture(t, true), before = f.snapshot();
  assert.deepEqual(f.call(12251), {wear_id: 20000001, arr: [{id: 20000001, time: 0}]});
  assert.deepEqual(f.snapshot(), before);
});

test('repeated native wear cannot renew a timed bubble or leak unrelated default modules', t => {
  const f = fixture(t), owned = structuredClone(getLookSave(f.p).owned);
  assert.equal(f.call().res, 1);
  assert.equal(f.call().res, 1);
  assert.deepEqual(getLookSave(f.p).owned, owned);
  assert.equal(getLookSave(f.p).expire.bubble['20000002'], f.expire);
  assert.equal(f.p.read('wallet'), undefined);
  assert.equal(f.p.read('recharge'), undefined);
});

test('first initial-bubble wear failure leaves defaults absent and retry persists the gift', t => {
  const f = fixture(t, true), before = f.snapshot(), save = f.repo.saveModule.bind(f.repo);
  f.repo.saveModule = () => {throw Error('first bubble save');};
  assert.equal(f.call(12253, 20000001).res, 0);
  assert.deepEqual(f.snapshot(), before);
  f.repo.saveModule = save;
  assert.equal(f.call(12253, 20000001).res, 1);
  assert.equal(getLookSave(new Player(f.repo, f.repo.getRole(f.p.rid)!)).cur.bubble, 20000001);
});

test('permanent bubble with a stale expired timer stays permanent in the original list', t => {
  const f = fixture(t);
  getLookSave(f.p).owned.bubble.push(20000002);
  getLookSave(f.p).expire.bubble['20000002'] = 1;
  assert.equal(f.call().res, 1);
  assert.equal(f.packets.find(x => x.cmd === 12251)!.data.arr.find((r: any) => r.id === 20000002).time, 0);
});

test('expired worn bubble query projects the initial gift without reviving or saving expiry', t => {
  const f = fixture(t), look = getLookSave(f.p);
  look.cur.bubble = 20000002;
  look.expire.bubble['20000002'] = 1;
  f.p.markDirty('look');
  f.p.flush(true);
  const before = f.snapshot();
  assert.deepEqual(f.call(12251), {wear_id: 20000001, arr: [{id: 20000001, time: 0}]});
  assert.deepEqual(f.snapshot(), before);
});
