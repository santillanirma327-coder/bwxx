import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {Db} from '../src/db/db.ts';
import {Repo} from '../src/db/repo.ts';
import {World} from '../src/game/world.ts';
import {Session, SessionState} from '../src/game/session.ts';
import {LoginModule} from '../src/game/modules/login.ts';
import {loadConfig} from '../src/core/config.ts';
import {GameData} from '../src/data/configLoader.ts';
import {WORLD_DEPS} from '../tools/testEnv.ts';

const data = new GameData('data/config');
function fixture(t: TestContext) {
  const db = new Db(':memory:'), repo = new Repo(db), world = new World({...WORLD_DEPS(data), repo} as never);
  const account = repo.findOrCreateAccount({account: 'idle-session', zoneId: 1});
  const player = world.createPlayer(repo.createRole({accountId: account.id, zoneId: 1, name: '无操作测试', lev: 8, career: 1, sex: 1, realm: 1, gold: 0}));
  const packets: any[] = [], closed: any[] = [];
  const session = new Session({id: 'idle-session', close: (...args: unknown[]) => closed.push(args)} as never,
    {sendFrame: (_conn: unknown, cmd: number, value: unknown) => packets.push({cmd, value})} as never, world);
  session.player = player; session.state = SessionState.inGame; session.lastUserActivityAt = 1000;
  world.onlineByRid.set(player.rid, session); world.addSession(session);
  t.after(() => {session.close(); world.stop(); db.close();});
  const handlers = new Map<number, Function>();
  new LoginModule().register({on: (cmd, handler) => handlers.set(cmd, handler)});
  const call = (cmd: number, own = session) => handlers.get(cmd)!({world, session: own, reply: own.send.bind(own), data: {}, cmd});
  return {db, repo, world, player, session, packets, closed, call};
}

test('idle default is five minutes and timeout configuration supports explicit disabling', t => {
  const original = process.env.IDLE_TIMEOUT_MS;
  t.after(() => {if (original === undefined) delete process.env.IDLE_TIMEOUT_MS; else process.env.IDLE_TIMEOUT_MS = original;});
  delete process.env.IDLE_TIMEOUT_MS; assert.equal(loadConfig().idleTimeoutMs, 300000);
  process.env.IDLE_TIMEOUT_MS = '0'; assert.equal(loadConfig().idleTimeoutMs, 0);
  process.env.IDLE_TIMEOUT_MS = '6000'; assert.equal(loadConfig().idleTimeoutMs, 6000);
});

test('heartbeats, server-clock queries and GM game-clock changes cannot renew five-minute inactivity', t => {
  const f = fixture(t);
  f.call(10010); f.call(10012); f.world.timeOffset = -86400;
  assert.equal(f.session.lastUserActivityAt, 1000);
  assert.equal(f.session.expireIfIdle(300999), false);
  assert.equal(f.session.expireIfIdle(301000), true);
  assert.equal(f.session.player, null); assert.equal(f.world.getOnline(f.player.rid), undefined);
  assert.equal(f.session.acceptsCommands, false);
  assert.match(f.packets.find(p => p.cmd === 12021).value.code, /长时间未操作/);
  assert.equal(f.session.expireIfIdle(400000), false);
});

test('only the current entered session can renew activity through10016', t => {
  const f = fixture(t);
  t.mock.method(Date, 'now', () => 2000);
  f.call(10016); assert.equal(f.session.lastUserActivityAt, 2000);
  f.world.onlineByRid.set(f.player.rid, {} as never);
  t.mock.method(Date, 'now', () => 4000);
  f.call(10016); assert.equal(f.session.lastUserActivityAt, 2000);
  f.session.state = SessionState.logged; f.session.noteUserActivity(8000);
  assert.equal(f.session.lastUserActivityAt, 2000);
});

test('idle logout durably saves progress and failed saves remain available for retry', t => {
  const f = fixture(t);
  f.player.set('idle-proof', {value: 7}); f.player.flush(true);
  f.player.set('idle-proof', {value: 8});
  const save = f.repo.saveModule.bind(f.repo);
  f.repo.saveModule = () => {throw Error('idle save fault');};
  assert.equal(f.session.expireIfIdle(301000), true);
  assert.equal(f.world.createPlayer(f.repo.getRole(f.player.rid)!), f.player);
  assert.equal(f.player.read<any>('idle-proof').value, 8);
  f.repo.saveModule = save;
  assert.equal(f.player.flush(true), true);
  assert.deepEqual(f.repo.loadModule(f.player.rid, 'idle-proof', null), {value: 8});
});

test('disabled inactivity and sessions without an entered role do not expire', t => {
  const f = fixture(t); f.world.deps.config.idleTimeoutMs = 0;
  assert.equal(f.session.expireIfIdle(900000), false);
  f.world.deps.config.idleTimeoutMs = 300000; f.session.state = SessionState.logged;
  assert.equal(f.session.expireIfIdle(900000), false);
  assert.equal(f.session.acceptsCommands, true);
});
