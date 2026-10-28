import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {Db} from '../src/db/db.ts';
import {Repo} from '../src/db/repo.ts';
import {Player} from '../src/game/player.ts';
import {LookModule, getLookSave} from '../src/game/modules/look.ts';
import {GameData} from '../src/data/configLoader.ts';
import {WORLD_DEPS} from '../tools/testEnv.ts';
import {RES_ATTR} from '../src/game/services/attrs.ts';

const data = new GameData('data/config');
function fixture(t: TestContext, money?: number) {
  const db = new Db(':memory:'), repo = new Repo(db);
  t.after(() => db.close());
  const a = repo.findOrCreateAccount({account: 'frame-info', zoneId: 1});
  const p = new Player(repo, repo.createRole({accountId: a.id, zoneId: 1, name: '框玩家', lev: 200, career: 1, sex: 1, realm: 1, gold: 0}));
  if (money !== undefined) {p.set('wallet', {res: {[RES_ATTR.money]: money}}); p.flush(true);}
  const packets: {cmd: number; data: any}[] = [], profiles: number[] = [];
  const world: any = {deps: {...WORLD_DEPS(data), repo}, now: () => Math.floor(Date.now() / 1000), log: {info() {}, error() {}}, invalidateRank() {}, notifyRoleProfileChanged: (id: number) => profiles.push(id)};
  let observe: ((cmd: number, value: any) => void) | undefined;
  const session: any = {player: p, world, send: (cmd: number, value: any) => {observe?.(cmd, value); packets.push({cmd, data: structuredClone(value)});}};
  const handlers = new Map<number, Function>();
  new LookModule().register({on: (cmd, h) => handlers.set(cmd, h)});
  const call = (cmd = 12221, id = 10000001) => {packets.length = 0; handlers.get(cmd)!({world, session, cmd, data: {id}, reply: session.send}); return packets.find(x => x.cmd === cmd)?.data;};
  const snapshot = () => structuredClone({row: p.row, look: p.read('look'), wallet: p.read('wallet'), recharge: p.read('recharge'), dirty: p.dirtyCount, sql: db.all('SELECT * FROM role_module WHERE rid=? ORDER BY module', p.rid)});
  return {repo, p, packets, profiles, call, snapshot, onSend: (fn: typeof observe) => observe = fn};
}

test('first free frame query projects only initial gift without initializing any module', t => {
  const f = fixture(t), before = f.snapshot();
  assert.deepEqual(f.call(), {arr: [{id: 10000000, time: 0, state: 1}]});
  assert.deepEqual(f.snapshot(), before);
});

test('qualified recharge frames are saved before the information packet and never auto-equipped', t => {
  const f = fixture(t, 100);
  f.onSend((cmd) => {if (cmd === 12221) assert.deepEqual(getLookSave(new Player(f.repo, f.repo.getRole(f.p.rid)!)).owned.frame, [10000000, 10000001, 10000002]);});
  const info = f.call();
  assert.deepEqual(info.arr.map((r: any) => r.id), [10000000, 10000001, 10000002]);
  assert.deepEqual(info.arr.filter((r: any) => r.state === 1).map((r: any) => r.id), [10000000]);
  assert.equal(f.p.read('recharge'), undefined);
  assert.deepEqual(f.profiles, []);
});

test('first auto-unlock write-after failure restores defaults, SQL and pending state then retries', t => {
  const f = fixture(t, 10), save = f.repo.saveModule.bind(f.repo);
  f.p.set('pending-frame-query', {n: 7});
  const before = f.snapshot();
  f.repo.saveModule = (...args) => {save(...args); throw Error('frame-info write-after');};
  assert.equal(f.call(), undefined);
  assert.deepEqual(f.snapshot(), before);
  assert.deepEqual(f.packets, []);
  f.repo.saveModule = save;
  assert.deepEqual(f.call().arr.map((r: any) => r.id), [10000000, 10000001]);
});

test('repeated frame info with settled ownership cannot flush unrelated pending modules', t => {
  const f = fixture(t, 10);
  f.call();
  f.p.set('pending-frame-read', {n: 8});
  const before = f.snapshot();
  f.repo.saveModule = () => {throw Error('pure frame query must not save');};
  for (let i = 0; i < 3; i++) {assert.deepEqual(f.call().arr.map((r: any) => r.id), [10000000, 10000001]); assert.deepEqual(f.snapshot(), before);}
});

test('frame info uses the original max of wallet and persisted recharge totals without defaults', t => {
  const f = fixture(t, 10);
  f.p.set('recharge', {total_yuan: 100});
  f.p.flush(true);
  assert.deepEqual(f.call().arr.map((r: any) => r.id), [10000000, 10000001, 10000002]);
  assert.equal(getLookSave(new Player(f.repo, f.repo.getRole(f.p.rid)!)).owned.frame.includes(10000002), true);
});

for (const cmd of [12222, 12223]) {
  test(`frame ${cmd} cannot acquire an unowned or expired event frame by treating absent price as zero`, t => {
    const f = fixture(t), before = f.snapshot();
    assert.equal(f.call(cmd, 10000101).res, 0);
    assert.deepEqual(f.snapshot(), before);
    getLookSave(f.p).expire.frame['10000103'] = 1;
    f.p.flush(true);
    const expired = f.snapshot();
    assert.equal(f.call(cmd, 10000103).res, 0);
    assert.deepEqual(f.snapshot(), expired);
    assert.deepEqual(f.profiles, []);
  });
}

test('owned event frames are wearable without recharge and timed expiry is not renewed', t => {
  const f = fixture(t), look = getLookSave(f.p), expire = Math.floor(Date.now() / 1000) + 3600;
  look.owned.frame.push(10000101);
  look.expire.frame['10000103'] = expire;
  f.p.flush(true);
  assert.equal(f.call(12223, 10000101).res, 1);
  assert.equal(f.call(12223, 10000103).res, 1);
  assert.equal(getLookSave(new Player(f.repo, f.repo.getRole(f.p.rid)!)).expire.frame['10000103'], expire);
  assert.deepEqual(f.call().arr, [{id: 10000000, time: 0, state: 0}, {id: 10000101, time: 0, state: 0}, {id: 10000103, time: expire, state: 1}]);
});
