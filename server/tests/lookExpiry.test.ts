import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {Db} from '../src/db/db.ts';
import {Repo} from '../src/db/repo.ts';
import {World} from '../src/game/world.ts';
import {Session, SessionState} from '../src/game/session.ts';
import {GameData} from '../src/data/configLoader.ts';
import * as Look from '../src/game/modules/look.ts';
import {buildLooks} from '../src/game/modules/role.ts';
import {getTitleSave, titleAttrBonus} from '../src/game/modules/title.ts';
import {FriendModule, friendStateKey} from '../src/game/modules/friend.ts';
import {ChatModule} from '../src/game/modules/chat.ts';
import {HeroShareModule} from '../src/game/modules/heroShare.ts';
import {PlayerInspectionModule} from '../src/game/modules/playerInspection.ts';
import {createHero} from '../src/game/modules/hero.ts';
import {WORLD_DEPS} from '../tools/testEnv.ts';

const data = new GameData('data/config');
const settleEvents = () => new Promise<void>(resolve => setTimeout(resolve, 15));
const selected = (looks: any[]) => [2, 4, 6].map(key => looks.find(l => l.key === key).val);
const oldLooks = [10000103, 3000004, 20000002], defaults = [10000000, 0, 20000001];

async function fixture(t: TestContext) {
  const db = new Db(':memory:'), repo = new Repo(db), world = new World({...WORLD_DEPS(data), repo, config: {...WORLD_DEPS(data).config as object, platform: 'release'}} as never);
  let now = Math.floor(Date.now() / 1000), sendsFail = false;
  let sendCheck: ((who: string, cmd: number) => void) | undefined;
  world.now = () => now;
  const packets: {who: string; cmd: number; data: any}[] = [], handlers = new Map<number, Function>();
  world.modules = [new Look.LookModule(), new FriendModule(), new ChatModule(), new HeroShareModule(), new PlayerInspectionModule()];
  world.modules.forEach(m => m.register({on: (cmd, h) => handlers.set(cmd, h)}));
  t.after(() => {world.stop(); db.close();});
  const make = (name: string) => {
    const a = repo.findOrCreateAccount({account: name, zoneId: 1});
    const p = world.createPlayer(repo.createRole({accountId: a.id, zoneId: 1, name, lev: 200, career: 1, sex: 1, realm: 1, gold: 0}));
    p.set('hero', {heroes: [createHero(105010, 1, 40, 6)], next_id: 2, max_num: 100, buy_count: 0});
    p.set('formation', {pos: {1: 1}});
    Look.getLookSave(p);
    p.flush(true);
    return p;
  };
  const p = make('到期角色'), viewer = make('到期观察者'), expire = now + 60;
  const look = Look.getLookSave(p);
  Object.assign(look.cur, {frame: 10000103, title: 3000004, bubble: 20000002});
  look.expire.frame['10000103'] = expire;
  look.expire.bubble['20000002'] = expire;
  p.set('title', {owned: {'3000004': {expire, permanent: false}}});
  p.markDirty('look'); p.flush(true);
  const session = (player: typeof p, who: string) => {
    const s = new Session({id: who, close() {}} as never, {sendFrame(_c: any, cmd: number, value: any) {
      if (sendsFail && who === 'owner') throw Error('owner send');
      sendCheck?.(who, cmd);
      packets.push({who, cmd, data: structuredClone(value)});
    }} as never, world);
    s.player = player; s.state = SessionState.inGame; world.addSession(s); world.addOnline(s); return s;
  };
  const own = session(p, 'owner'), peer = session(viewer, 'viewer');
  const node = (id: number) => ({friends: [id], blocked: [], requests: [], given: [], accepted: [], inbox: [], signature: '', givenTotal: 0});
  repo.setGlobal(friendStateKey(1), JSON.stringify({day: new Date((now + 8 * 3600) * 1000).toISOString().slice(0, 10), users: {[p.rid]: node(viewer.rid), [viewer.rid]: node(p.rid)}}));
  await settleEvents(); packets.length = 0;
  const ctx = () => ({world, session: own, cmd: 0, data: {}, reply() {}});
  const settle = (notify = true) => (Look as any).settleLookExpiry?.(ctx(), notify);
  const call = (cmd: number, args: any = {}, who = 'owner') => {const s = who === 'owner' ? own : peer; handlers.get(cmd)!({world, session: s, cmd, data: args, reply: s.send.bind(s)}); return packets.findLast(x => x.who === who && x.cmd === cmd)?.data;};
  const state = () => structuredClone({row: p.row, look: p.read('look'), title: p.read('title'), dirty: p.dirtyCount, sql: db.all('SELECT * FROM role_module ORDER BY rid,module')});
  const recipient = () => structuredClone({sql: db.all('SELECT * FROM role_module WHERE rid=? ORDER BY module', viewer.rid), dirty: viewer.dirtyCount, graph: repo.getGlobal(friendStateKey(1))});
  return {db, repo, world, p, viewer, own, peer, packets, expire, ctx, call, settle, state, recipient, setNow: (n: number) => now = n, failSend: () => sendsFail = true, onSend: (check: typeof sendCheck) => sendCheck = check};
}

test('expired current looks disappear from the shared projection at the exact player-clock boundary without saving', async t => {
  const f = await fixture(t);
  f.setNow(f.expire - 1); assert.deepEqual(selected(buildLooks(f.p)), oldLooks);
  f.setNow(f.expire); const before = f.state();
  assert.deepEqual(selected(buildLooks(f.p)), defaults);
  assert.deepEqual(f.state(), before);
});

test('permanent ownership wins stale expiry while missing legacy ownership is preserved', async t => {
  const f = await fixture(t), look = Look.getLookSave(f.p);
  look.owned.frame.push(10000103); look.owned.bubble.push(20000002);
  getTitleSave(f.p).owned['3000004'].permanent = true;
  f.setNow(f.expire); assert.deepEqual(selected(buildLooks(f.p)), oldLooks);
  f.p.set('look', {cur: {frame: 10000103, title: 3000004, bubble: 20000002}});
  f.p.set('title', {owned: {}});
  assert.deepEqual(selected(buildLooks(f.p)), oldLooks);
});

test('shared default looks never create a real look or title module', async t => {
  const f = await fixture(t), a = f.repo.findOrCreateAccount({account: 'bare-look', zoneId: 1});
  const p = f.world.createPlayer(f.repo.createRole({accountId: a.id, zoneId: 1, name: '无模块', lev: 1, career: 1, sex: 1, realm: 1, gold: 0}));
  const before = p.dirtyCount;
  assert.deepEqual(selected(buildLooks(p)), defaults);
  assert.equal(p.read('look'), undefined); assert.equal(p.read('title'), undefined); assert.equal(p.dirtyCount, before);
});

test('expiry persists all current resets together and pushes one profile change without modifying the recipient', async t => {
  const f = await fixture(t), owned = structuredClone({owned: Look.getLookSave(f.p).owned, expire: Look.getLookSave(f.p).expire, title: getTitleSave(f.p)}), before = f.recipient();
  f.onSend((_who, cmd) => {
    if (![12201, 12011, 11801].includes(cmd)) return;
    const look = f.repo.loadModule<any>(f.p.rid, 'look', null);
    assert.deepEqual([look.cur.frame, look.cur.title, look.cur.bubble], defaults);
  });
  f.setNow(f.expire); assert.equal(f.settle(), true); await settleEvents();
  const cold = f.world.createPlayer(f.repo.getRole(f.p.rid)!);
  assert.deepEqual(selected(buildLooks(cold)), defaults);
  assert.deepEqual([Look.getLookSave(cold).cur.frame, Look.getLookSave(cold).cur.title, Look.getLookSave(cold).cur.bubble], defaults);
  assert.deepEqual({owned: Look.getLookSave(f.p).owned, expire: Look.getLookSave(f.p).expire, title: getTitleSave(f.p)}, owned);
  assert.equal(f.packets.filter(x => x.who === 'owner' && x.cmd === 12201).length, 1);
  assert.equal(f.packets.filter(x => x.who === 'owner' && x.cmd === 12011).length, 1);
  const notices = f.packets.filter(x => x.who === 'viewer' && x.cmd === 11801);
  assert.equal(notices.length, 1); assert.deepEqual(selected(notices[0].data.list[0].looks), defaults);
  assert.deepEqual(f.recipient(), before);
  f.packets.length = 0; assert.equal(f.settle(), true); await settleEvents(); assert.deepEqual(f.packets, []);
});

test('write-after expiry failure restores every module and pending flag, emits nothing, and retries durably', async t => {
  const f = await fixture(t), save = f.repo.saveModule.bind(f.repo);
  f.p.set('pending-expiry', {n: 7}); f.setNow(f.expire); const before = f.state();
  f.repo.saveModule = (...args) => {save(...args); throw Error('look expiry write-after');};
  assert.equal(f.settle(), false); await settleEvents();
  assert.deepEqual(f.state(), before); assert.deepEqual(f.packets, []);
  assert.deepEqual(selected(buildLooks(f.p)), defaults);
  f.repo.saveModule = save;
  assert.equal(f.settle(), true); assert.deepEqual(selected(buildLooks(f.world.createPlayer(f.repo.getRole(f.p.rid)!))), defaults);
});

test('inactive expiry never commits pending changes or creates defaults', async t => {
  const f = await fixture(t); f.p.set('pending-expiry-idle', {n: 9}); const before = f.state();
  f.repo.saveModule = () => {throw Error('no expiry save allowed');};
  assert.equal(f.settle(), true); assert.deepEqual(f.state(), before); assert.deepEqual(f.packets, []);
});

test('closed and superseded sessions cannot save or notify expiry on behalf of the owning session', async t => {
  for (const closed of [false, true]) {
    const f = await fixture(t); f.setNow(f.expire); const before = f.state();
    if (closed) f.own.close(); else f.world.onlineByRid.set(f.p.rid, f.peer);
    assert.equal(f.settle(), true); await settleEvents(); assert.deepEqual(f.state(), before); assert.deepEqual(f.packets, []);
  }
});

test('owning socket send failure cannot undo durable expiry or prevent a healthy friend refresh', async t => {
  const f = await fixture(t), before = f.recipient(); f.setNow(f.expire); f.failSend();
  assert.equal(f.settle(), true); await settleEvents();
  assert.deepEqual(selected(buildLooks(f.world.createPlayer(f.repo.getRole(f.p.rid)!))), defaults);
  assert.equal(f.packets.filter(x => x.who === 'viewer' && x.cmd === 11801).length, 1);
  assert.deepEqual(f.recipient(), before);
});

test('world heartbeat applies current look expiry without requiring a client query', async t => {
  const f = await fixture(t); f.setNow(f.expire); (f.world as any).tick();
  const look = f.repo.loadModule<any>(f.p.rid, 'look', null);
  assert.deepEqual([look.cur.frame, look.cur.title, look.cur.bubble], defaults);
});

test('cold look entry saves expired current values before sending original appearance', async t => {
  const f = await fixture(t); f.setNow(f.expire);
  f.own.player = f.world.createPlayer(f.repo.getRole(f.p.rid)!);
  new Look.LookModule().onEnter(f.ctx());
  const look = f.repo.loadModule<any>(f.p.rid, 'look', null);
  assert.deepEqual([look.cur.frame, look.cur.title, look.cur.bubble], defaults);
  assert.deepEqual(selected(f.packets.find(x => x.who === 'owner' && x.cmd === 12201)!.data.list), defaults);
});

test('online and offline player inspection omit expired looks without repairing either account', async t => {
  const f = await fixture(t); f.setNow(f.expire); const before = f.state(), viewer = f.recipient();
  assert.deepEqual(selected(f.call(12064, {role_id: BigInt(f.p.rid), type: 1}, 'viewer').looks), defaults);
  f.world.onlineByRid.delete(f.p.rid);
  assert.deepEqual(selected(f.call(12064, {role_id: BigInt(f.p.rid), type: 1}, 'viewer').looks), defaults);
  assert.deepEqual(f.state(), before); assert.deepEqual(f.recipient(), viewer);
});

test('new public messages use effective expiry while old text and durable shares preserve published looks', async t => {
  const f = await fixture(t);
  f.call(10400, {channel: 1, msg: '到期前文本'});
  const share = f.call(10411, {hero_id: 1, sign: 1}); assert.equal(share.res, 1);
  f.call(10400, {channel: 1, msg: '{hero_share,' + share.id + ',司马懿,release,1}'});
  f.setNow(f.expire); const before = f.state();
  f.call(10400, {channel: 1, msg: '到期后文本'});
  const history = f.call(10413, {}, 'viewer').arr1;
  assert.deepEqual(selected(history.find((r: any) => r.msg === '到期前文本').looks), oldLooks);
  assert.deepEqual(selected(history.find((r: any) => r.msg === '到期后文本').looks), defaults);
  assert.deepEqual(selected(history.find((r: any) => r.msg.startsWith('{hero_share,')).looks), oldLooks);
  assert.deepEqual(f.state(), before);
  const fresh = new World({...f.world.deps} as never); fresh.now = f.world.now;
  const handlers = new Map<number, Function>(); new ChatModule().register({on: (cmd, h) => handlers.set(cmd, h)});
  handlers.get(10413)!({world: fresh, session: f.peer, cmd: 10413, data: {}, reply() {}});
  const cold = f.packets.findLast(x => x.who === 'viewer' && x.cmd === 10413)!.data.arr1;
  assert.deepEqual(selected(cold.find((r: any) => r.msg.startsWith('{hero_share,')).looks), oldLooks);
});

test('title attributes and the original title list expire on the same player clock as current appearance', async t => {
  const f = await fixture(t);
  assert.equal(titleAttrBonus(f.p, data).get(78), 200);
  f.setNow(f.expire); assert.equal(titleAttrBonus(f.p, data).has(78), false);
  assert.deepEqual((await import('../src/game/modules/title.ts')).buildTitleList(f.p, data), []);
});
