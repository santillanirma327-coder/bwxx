import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {Db} from '../src/db/db.ts';
import {Repo} from '../src/db/repo.ts';
import {World} from '../src/game/world.ts';
import {Session, SessionState} from '../src/game/session.ts';
import {GameData} from '../src/data/configLoader.ts';
import {TitleModule, getTitleSave} from '../src/game/modules/title.ts';
import {getLookSave} from '../src/game/modules/look.ts';
import {RankModule} from '../src/game/modules/rank.ts';
import {FriendModule, friendStateKey} from '../src/game/modules/friend.ts';
import {createHero} from '../src/game/modules/hero.ts';
import {WORLD_DEPS} from '../tools/testEnv.ts';

const data = new GameData('data/config');
async function fixture(t: TestContext, count = 3) {
  const db = new Db(':memory:'), repo = new Repo(db), world = new World({...WORLD_DEPS(data), repo} as never);
  let now = Math.floor(Date.now() / 1000), sendCheck: ((cmd: number, who: number) => void) | undefined;
  world.now = () => now;
  const packets: {who: number; cmd: number; data: any}[] = [], handlers = new Map<number, Function>();
  world.modules = [new TitleModule(), new RankModule(), new FriendModule()];
  world.modules.forEach(m => m.register({on: (cmd, h) => handlers.set(cmd, h)}));
  t.after(() => {world.stop(); db.close();});
  const players = Array.from({length: count}, (_, i) => {
    const a = repo.findOrCreateAccount({account: 'rank-title-' + i, zoneId: 1});
    const p = world.createPlayer(repo.createRole({accountId: a.id, zoneId: 1, name: '榜称号' + i, lev: 200, career: 1, sex: 1, realm: 1, gold: 0}));
    p.set('hero', {heroes: [createHero(105010, 1, 40, 6)], next_id: 2, max_num: 100, buy_count: 0});
    p.set('formation', {pos: {1: 1}}); getLookSave(p); p.flush(true); return p;
  });
  const sessions = players.map((p, i) => {
    const s = new Session({id: 'rank-title-' + i, close() {}} as never, {sendFrame(_c: any, cmd: number, value: any) {sendCheck?.(cmd, i); packets.push({who: i, cmd, data: structuredClone(value)});}} as never, world);
    s.player = p; s.state = SessionState.inGame; world.addSession(s); world.addOnline(s); return s;
  });
  const node = (friends: number[]) => ({friends, blocked: [], requests: [], given: [], accepted: [], inbox: [], signature: '', givenTotal: 0});
  if (count >= 3) repo.setGlobal(friendStateKey(1), JSON.stringify({day: new Date((now + 8 * 3600) * 1000).toISOString().slice(0, 10), users: {[players[0].rid]: node([players[2].rid]), [players[1].rid]: node([]), [players[2].rid]: node([players[0].rid])}}));
  await new Promise(resolve => setTimeout(resolve, 15)); packets.length = 0;
  const call = (i = 0, cmd = 12211, args: any = {}) => {packets.length = 0; const session = sessions[i]; handlers.get(cmd)!({world, session, cmd, data: args, reply: session.send.bind(session)}); return packets.findLast(x => x.who === i && x.cmd === cmd)?.data;};
  const floor = (i: number, n: number, campaign = 1, hard = 0) => {const p = players[i]; p.set('dungeon', {his: n ? {[1010000 + n]: {count: 1}} : {}}); p.set('hangup', {cur_id: campaign}); p.set('rgman', {hard_pass: hard}); p.flush(true); world.invalidateRank();};
  const state = () => structuredClone({sql: db.all('SELECT * FROM role_module ORDER BY rid,module'), players: players.map(p => ({look: p.read('look'), title: p.read('title'), dirty: p.dirtyCount}))});
  const grantOld = (i = 0) => {players[i].set('title', {owned: {'3000003': {expire: 0, permanent: true}}}); getLookSave(players[i]).cur.title = 3000003; players[i].markDirty('look'); players[i].flush(true);};
  return {db, repo, world, players, sessions, packets, call, floor, state, grantOld, now: () => now, setNow: (n: number) => now = n, onSend: (check: typeof sendCheck) => sendCheck = check};
}

test('rank title grants are durable before12211 and do not create derived default modules', async t => {
  const f = await fixture(t);
  f.players[0].set('title', {owned: {}}); f.players[0].flush(true);
  f.onSend((cmd, i) => {if (cmd === 12211 && i === 0) assert.ok(f.repo.loadModule<any>(f.players[0].rid, 'title', null)?.owned['3000001']);});
  const info = f.call(); assert.ok(info.arr.some((r: any) => r.id === 3000001));
  assert.equal(f.players[0].read('wallet'), undefined);
  assert.equal(f.players[0].read('arena'), undefined);
});

test('renewing an eligible worn timed title refreshes its effective appearance for a real friend', async t => {
  const f = await fixture(t), p = f.players[0];
  getTitleSave(p).owned['3000001'].expire = f.now() - 1;
  getLookSave(p).cur.title = 3000001; p.markDirty('title'); p.markDirty('look'); p.flush(true);
  const viewer = f.db.all('SELECT * FROM role_module WHERE rid=? ORDER BY module', f.players[2].rid);
  f.call();
  assert.equal(getTitleSave(p).owned['3000001'].expire, f.now() + 86399);
  assert.equal(f.packets.filter(x => x.who === 0 && x.cmd === 12201).length, 1);
  assert.equal(f.packets.find(x => x.who === 2 && x.cmd === 11801)!.data.list[0].looks.find((l: any) => l.key === 4).val, 3000001);
  assert.deepEqual(f.db.all('SELECT * FROM role_module WHERE rid=? ORDER BY module', f.players[2].rid), viewer);
});

test('committed rank invalidation transfers qualification in the coalesced turn without a query or heartbeat', async t => {
  const f = await fixture(t); f.floor(0, 1, 999); f.floor(1, 2, 1); f.grantOld();
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(getTitleSave(f.players[0]).owned['3000003'], undefined);
  assert.ok(getTitleSave(f.players[1]).owned['3000003']);
});

test('normal tower positive floors and the original rank tie order decide the unique title', async t => {
  const f = await fixture(t); f.floor(0, 2, 1, 0); f.floor(1, 1, 999, 1200); f.floor(2, 2, 500, 0);
  const list = f.call(0, 15001, {type: 4, page: 1, num: 10}).list;
  assert.equal(Number(list[0].id), f.players[0].rid);
  f.call(0); assert.ok(f.repo.loadModule<any>(f.players[0].rid, 'title', null)?.owned['3000003']);
  f.call(1); assert.equal(f.repo.loadModule<any>(f.players[1].rid, 'title', null)?.owned['3000003'], undefined);
});

test('zero-floor accounts never gain a unique tower title from main campaign progress', async t => {
  const f = await fixture(t); f.floor(0, 0, 999); f.call(0);
  assert.equal(getTitleSave(f.players[0]).owned['3000003'], undefined);
});

test('same-power rank ties award exactly ten real accounts, matching15001', async t => {
  const f = await fixture(t, 12), ranked = f.call(0, 15001, {type: 2, page: 1, num: 12}).list.map((r: any) => Number(r.id));
  for (let i = 0; i < 12; i++) f.call(i);
  const awarded = f.players.filter(p => !!p.read<any>('title')?.owned['3000001']).map(p => p.rid);
  assert.deepEqual(awarded, ranked.slice(0, 10));
});

test('expired eligible timed titles restart their original duration once; live requery never extends them', async t => {
  const f = await fixture(t), p = f.players[0]; p.set('title', {owned: {'3000001': {expire: f.now() - 1, permanent: false}}}); p.flush(true);
  f.call(); const deadline = getTitleSave(p).owned['3000001'].expire;
  assert.equal(deadline, f.now() + 86399);
  f.setNow(f.now() + 3); f.call(); assert.equal(getTitleSave(p).owned['3000001'].expire, deadline);
  f.setNow(deadline); f.call(); assert.equal(getTitleSave(p).owned['3000001'].expire, deadline + 86399);
});

test('unqualified timed titles are retained while alive and are never renewed after expiry', async t => {
  const f = await fixture(t, 12), p = f.players[11], deadline = f.now() + 30;
  p.set('title', {owned: {'3000001': {expire: deadline, permanent: false}}}); p.flush(true);
  f.call(11); assert.equal(getTitleSave(p).owned['3000001'].expire, deadline);
  f.setNow(deadline); f.call(11); assert.equal(getTitleSave(p).owned['3000001'].expire, deadline);
});

test('unique transfer saves old removal and new ownership together before any profile or owner packet', async t => {
  const f = await fixture(t); f.floor(0, 1, 999); f.floor(1, 2, 1); f.grantOld();
  const viewer = f.db.all('SELECT * FROM role_module WHERE rid=? ORDER BY module', f.players[2].rid), graph = f.repo.getGlobal(friendStateKey(1));
  f.onSend(() => {assert.equal(f.repo.loadModule<any>(f.players[0].rid, 'title', null)?.owned['3000003'], undefined); assert.ok(f.repo.loadModule<any>(f.players[1].rid, 'title', null)?.owned['3000003']);});
  f.call(1); assert.equal(getLookSave(f.players[0]).cur.title, 0); assert.equal(getLookSave(f.players[1]).cur.title, 0);
  assert.equal(f.packets.filter(x => x.who === 1 && x.cmd === 12211).length, 1);
  assert.equal(f.packets.filter(x => x.who === 2 && x.cmd === 11801).length, 1);
  assert.deepEqual(f.db.all('SELECT * FROM role_module WHERE rid=? ORDER BY module', f.players[2].rid), viewer); assert.equal(f.repo.getGlobal(friendStateKey(1)), graph);
});

test('cross-role write-after failure rolls back all modules and pending state; retry transfers once', async t => {
  const f = await fixture(t); f.floor(0, 1, 999); f.floor(1, 2, 1); f.grantOld();
  f.players[0].set('pending-old-holder', {n: 7}); f.players[1].set('pending-new-holder', {n: 8});
  const before = f.state(), save = f.repo.saveModule.bind(f.repo); let n = 0;
  f.repo.saveModule = (...args) => {save(...args); if (++n === 2) throw Error('cross-role title write-after');};
  assert.equal(f.call(1), undefined); assert.deepEqual(f.state(), before); assert.deepEqual(f.packets, []);
  f.repo.saveModule = save; f.call(1); assert.equal(getTitleSave(f.players[0]).owned['3000003'], undefined); assert.ok(getTitleSave(f.players[1]).owned['3000003']);
  assert.equal(f.repo.loadModule(f.players[0].rid, 'pending-old-holder', null), null);
  assert.deepEqual(f.repo.loadModule(f.players[1].rid, 'pending-new-holder', null), {n: 8});
});

test('settled title requery cannot save or flush unrelated pending modules', async t => {
  const f = await fixture(t); f.call(); f.players[0].set('pending-title-read', {n: 9}); const before = f.state();
  f.repo.saveModule = () => {throw Error('no title query save allowed');};
  assert.ok(f.call().arr.some((r: any) => r.id === 3000001)); assert.deepEqual(f.state(), before); assert.equal(f.packets.length, 1);
});

test('offline former holder is revoked and cold state cannot resurrect the unique title', async t => {
  const f = await fixture(t); f.floor(0, 1, 999); f.floor(1, 2, 1); f.grantOld(); f.sessions[0].cleanup();
  f.call(1); const cold = f.world.createPlayer(f.repo.getRole(f.players[0].rid)!);
  assert.equal(getTitleSave(cold).owned['3000003'], undefined); assert.equal(getLookSave(cold).cur.title, 0);
});

test('wear cannot re-grant or keep a stale unique qualification while awaiting reconciliation', async t => {
  const f = await fixture(t); f.floor(0, 1, 999); f.floor(1, 2, 1); f.grantOld(); const before = f.state();
  assert.equal(f.call(0, 12213, {id: 3000003}).res, 0); assert.deepEqual(f.state(), before);
});

test('original world heartbeat transfers unique ownership without either player querying12211', async t => {
  const f = await fixture(t); f.floor(0, 1, 999); f.floor(1, 2, 1); f.grantOld(); (f.world as any).tick();
  assert.equal(f.repo.loadModule<any>(f.players[0].rid, 'title', null)?.owned['3000003'], undefined);
  assert.ok(f.repo.loadModule<any>(f.players[1].rid, 'title', null)?.owned['3000003']);
});
