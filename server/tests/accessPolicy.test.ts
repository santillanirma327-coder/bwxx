import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {Db} from '../src/db/db.ts';
import {Repo} from '../src/db/repo.ts';
import {World} from '../src/game/world.ts';
import {Session} from '../src/game/session.ts';
import {LoginModule} from '../src/game/modules/login.ts';
import {GmModule} from '../src/game/modules/gm.ts';
import {RechargeModule} from '../src/game/modules/recharge.ts';
import {GameData} from '../src/data/configLoader.ts';
import {loadConfig} from '../src/core/config.ts';
import {issueLoginTicket, verifyLoginTicket, gmAllowed} from '../src/game/services/accessPolicy.ts';

const secret = 'test-only-signing-key-not-a-production-secret', now = 2_000_000_000;
const data = new GameData('data/config');
function fixture(t: TestContext) {
  t.mock.method(Date, 'now', () => now * 1000);
  const db = new Db(':memory:'), repo = new Repo(db);
  const config = {...loadConfig(), authMode: 'ticket' as const, authSecret: secret, gmAccessMode: 'admin' as const, gmAccounts: ['admin'], simulatedChargeMode: 'disabled' as const};
  const world = new World({config, repo, data, protocol: {} as never});
  const packets: {cmd: number; value: any}[] = [];
  const session = new Session({id: 'access-test', remoteAddress: '203.0.113.5:443', close() {}} as never,
    {sendFrame: (_conn: unknown, cmd: number, value: unknown) => packets.push({cmd, value: structuredClone(value)})} as never, world);
  world.addSession(session);
  t.after(() => {session.close(); world.stop(); db.close();});
  const handlers = new Map<number, Function>();
  for (const module of [new LoginModule(), new GmModule(), new RechargeModule()]) module.register({on: (cmd, handler) => handlers.set(cmd, handler)});
  const call = async (cmd: number, args: Record<string, unknown> = {}) => {
    packets.length = 0; await handlers.get(cmd)!({cmd, data: args, session, world, reply: session.send.bind(session)});
    return packets.findLast(p => p.cmd === cmd)?.value;
  };
  const role = (account: string) => {
    const a = repo.findOrCreateAccount({account, zoneId: 1});
    return repo.createRole({accountId: a.id, zoneId: 1, name: account, lev: 8, career: 1, sex: 1, realm: 1, gold: 0});
  };
  const login = (account: string) => call(10000, {account, zoneid: 1, ticket: issueLoginTicket(secret, account, 1, 900, now)});
  return {db, repo, world, session, packets, call, role, login};
}

test('signed tickets bind exact account and zone and reject tampering, expiry, future issue and malformed input', () => {
  const token = issueLoginTicket(secret, 'alice', 1, 900, now);
  assert.equal(verifyLoginTicket(secret, token, 'alice', 1, now)?.account, 'alice');
  for (const bad of ['', 'x', token + '=', token.slice(0, -2) + 'AA', 'x'.repeat(4097)]) assert.equal(verifyLoginTicket(secret, bad, 'alice', 1, now), null);
  assert.equal(verifyLoginTicket(secret + 'x', token, 'alice', 1, now), null);
  assert.equal(verifyLoginTicket(secret, token, 'bob', 1, now), null);
  assert.equal(verifyLoginTicket(secret, token, 'alice', 2, now), null);
  assert.equal(verifyLoginTicket(secret, token, 'alice', 1, now + 900), null);
  assert.equal(verifyLoginTicket(secret, issueLoginTicket(secret, 'alice', 1, 900, now + 31), 'alice', 1, now), null);
  assert.throws(() => issueLoginTicket('short', 'alice', 1));
  assert.throws(() => issueLoginTicket(secret, 'alice', 1, 86401));
});

test('invalid authentication cannot create accounts or replace a live owner and signed re-login keeps the same rid', async t => {
  const f = fixture(t), role = f.role('alice');
  const before = f.db.all('SELECT * FROM account');
  assert.equal((await f.call(10000, {account: 'forged', zoneid: 1})).code, 0);
  assert.deepEqual(f.db.all('SELECT * FROM account'), before);
  assert.equal((await f.login('alice')).code, 1);
  assert.equal((await f.call(10006, {rid: role.rid})).code, 1);
  const owner = f.session.player; owner!.set('pending-auth', {n: 7});
  assert.equal((await f.call(10000, {account: 'bob', zoneid: 1, ticket: issueLoginTicket(secret, 'alice', 1, 900, now)})).code, 0);
  assert.equal(f.session.player, owner); assert.equal(f.session.account!.account, 'alice');
  assert.equal(f.repo.loadModule(role.rid, 'pending-auth', null), null);
  assert.equal((await f.login('alice')).code, 1);
  assert.equal((await f.call(10006, {rid: role.rid})).code, 1);
  assert.equal(f.session.player!.rid, role.rid);
});

test('ticket expiry blocks later role entry and account-bound access does not permit another owners role', async t => {
  const f = fixture(t), alice = f.role('alice'), bob = f.role('bob');
  await f.login('alice');
  assert.equal((await f.call(10006, {rid: bob.rid})).code, 0);
  t.mock.method(Date, 'now', () => (now + 900) * 1000);
  assert.equal((await f.call(10006, {rid: alice.rid})).code, 0);
  assert.equal(f.session.player, null);
});

test('remote GM requires a verified allowed principal and rejects account strings or forged request flags', async t => {
  const f = fixture(t), user = f.role('user'); await f.login('user'); await f.call(10006, {rid: user.rid});
  assert.equal(gmAllowed(f.session, f.world.deps.config), false);
  assert.match((await f.call(10110, {cmd: '设等级 99', admin: true, authPrincipal: {account: 'admin'}})).msg, /未获GM权限/);
  assert.equal(f.session.player!.lev, 8); assert.deepEqual((await f.call(10100)).cmds, []);
  const admin = f.role('admin'); await f.login('admin'); await f.call(10006, {rid: admin.rid});
  assert.equal(gmAllowed(f.session, f.world.deps.config), true);
  assert.doesNotMatch((await f.call(10110, {cmd: '设等级 9'})).msg, /未获GM权限/);
  assert.equal(f.repo.getRole(admin.rid)!.lev, 9);
  t.mock.method(Date, 'now', () => (now + 900) * 1000);
  assert.match((await f.call(10101, {cmd: '设等级 99'})).result, /未获GM权限/);
  assert.equal(f.repo.getRole(admin.rid)!.lev, 9);
});

test('local GM accepts only actual loopback peer addresses and can be explicitly disabled', async t => {
  const f = fixture(t), role = f.role('alice'); await f.login('alice'); await f.call(10006, {rid: role.rid});
  f.world.deps.config.gmAccessMode = 'local';
  for (const remote of ['127.0.0.1:1', '::1:1', '::ffff:127.0.0.1:1']) {
    assert.equal(gmAllowed({...f.session, remote} as never, f.world.deps.config), true, remote);
  }
  for (const remote of ['', '203.0.113.5:1', '127.0.0.1.evil:1']) assert.equal(gmAllowed({...f.session, remote} as never, f.world.deps.config), false, remote);
  f.world.deps.config.gmAccessMode = 'disabled'; assert.equal(gmAllowed(f.session, f.world.deps.config), false);
});

test('disabled simulated payments reject before defaults or pending saves change', async t => {
  const f = fixture(t), role = f.role('alice'); await f.login('alice'); await f.call(10006, {rid: role.rid});
  f.session.player!.set('pending-payment', {n: 4});
  const before = f.db.all('SELECT * FROM role_module ORDER BY module'), dirty = f.session.player!.dirtyCount;
  assert.equal((await f.call(12302, {type: 0, reward_id: 2})).res, 0);
  assert.deepEqual(f.db.all('SELECT * FROM role_module ORDER BY module'), before);
  assert.equal(f.session.player!.dirtyCount, dirty); assert.equal(f.session.player!.peek('recharge'), undefined);
});

test('configuration rejects weak protected secrets and unverified administrator modes while preserving local defaults', t => {
  const names = ['AUTH_MODE', 'AUTH_SECRET', 'GM_ACCESS_MODE', 'SIMULATED_CHARGE_MODE'];
  const before = new Map(names.map(name => [name, process.env[name]]));
  t.after(() => {for (const [name, value] of before) if (value === undefined) delete process.env[name]; else process.env[name] = value;});
  names.forEach(name => delete process.env[name]);
  assert.equal(loadConfig().authMode, 'local'); assert.equal(loadConfig().gmAccessMode, 'local');
  process.env.AUTH_MODE = 'ticket'; assert.throws(() => loadConfig(), /AUTH_SECRET/);
  process.env.AUTH_SECRET = secret;
  assert.equal(loadConfig().gmAccessMode, 'admin'); assert.equal(loadConfig().simulatedChargeMode, 'disabled');
  process.env.AUTH_MODE = 'local'; process.env.GM_ACCESS_MODE = 'admin'; assert.throws(() => loadConfig(), /票据认证/);
});
