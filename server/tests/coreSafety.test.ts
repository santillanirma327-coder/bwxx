import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { World } from '../src/game/world.ts';
import { Session } from '../src/game/session.ts';
import { LoginModule } from '../src/game/modules/login.ts';
import { OlGiftModule } from '../src/game/modules/olgift.ts';
import { FormationModule, getFormation } from '../src/game/modules/formation.ts';
import { createHero } from '../src/game/modules/hero.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
import { BattleRecordsModule } from '../src/game/modules/battleRecords.ts';
import { GameData } from '../src/data/configLoader.ts';
import { createRegistry } from '../src/net/gateway.ts';
import { createModules } from '../src/game/modules/index.ts';
import { addRes, costRes, getRes } from '../src/game/services/wallet.ts';
import { RES_ATTR } from '../src/game/services/attrs.ts';
import { addItem, countItem, removeItem, removeItemById } from '../src/game/services/item.ts';
import { canAfford, costByDesc } from '../src/game/services/rewards.ts';

function fixture() {
  const db = new Db(':memory:');
  const repo = new Repo(db);
  const account = repo.findOrCreateAccount({ account: 'core-safety', zoneId: 1 });
  const row = repo.createRole({ accountId: account.id, zoneId: 1, name: 'Safety', career: 0, sex: 1, realm: 0, lev: 1, gold: 0 });
  return { db, repo, player: new Player(repo, row) };
}

test('failed module batch rolls back and all dirty state can be retried', () => {
  const { db, repo, player } = fixture();
  try {
    player.set('first', { value: 10 });
    player.set('second', { value: 20 });
    const save = repo.saveModule.bind(repo);
    const calls: string[] = [];
    repo.saveModule = (rid, module, value) => {
      calls.push(module);
      if (module === 'second') throw new Error('injected disk failure');
      save(rid, module, value);
    };
    assert.equal(player.flush(true), false);
    assert.equal(player.dirtyCount, 2);
    assert.equal(repo.loadModule(player.rid, 'first', null), null);
    assert.equal(repo.loadModule(player.rid, 'second', null), null);
    repo.saveModule = (rid, module, value) => { calls.push(module); save(rid, module, value); };
    assert.equal(player.flush(true), true);
    assert.equal(player.dirtyCount, 0);
    assert.deepEqual(calls, ['first', 'second', 'first', 'second']);
    assert.deepEqual(repo.loadModule(player.rid, 'second', null), { value: 20 });
    repo.updateRoleFields = () => { throw new Error('injected role failure'); };
    assert.throws(() => player.updateRole({ lev: 99 }));
    assert.equal(player.lev, 1);
  } finally { db.close(); }
});

test('resource transactions restore role, wallet and existing dirty state when a later write fails', () => {
  const { db, repo, player } = fixture();
  try {
    addRes(player, RES_ATTR.gold, 100);
    player.set('claim', { received: false });
    assert.equal(player.flush(true), true);
    player.set('pending', { value: 7 });
    const save = repo.saveModule.bind(repo);
    repo.saveModule = (rid, module, value) => {
      if (module === 'claim') throw new Error('claim write failed');
      save(rid, module, value);
    };
    const receive = () => player.commitMutation(() => {
      player.updateRole({ lev: 8, gold: 25 });
      addRes(player, RES_ATTR.gold, 25);
      player.set('claim', { received: true });
      player.set('new-module', { value: 9 });
      return 'received';
    });
    assert.throws(receive, /claim write failed/);
    assert.equal(player.lev, 1);
    assert.equal(player.row.gold, 0);
    assert.equal(repo.getRole(player.rid)?.lev, 1);
    assert.equal(getRes(player, RES_ATTR.gold), 100);
    assert.deepEqual(player.peek('claim'), { received: false });
    assert.equal(player.peek('new-module'), undefined);
    assert.deepEqual(player.peek('pending'), { value: 7 });
    assert.equal(player.dirtyCount, 1);
    assert.equal(repo.loadModule(player.rid, 'pending', null), null);
    assert.deepEqual(repo.loadModule(player.rid, 'wallet', null), { res: { '-3': 100 } });
    repo.saveModule = save;
    assert.equal(receive(), 'received');
    const persisted = new Player(repo, repo.getRole(player.rid)!);
    assert.equal(persisted.lev, 8);
    assert.equal(persisted.row.gold, 25);
    assert.equal(getRes(persisted, RES_ATTR.gold), 125);
    assert.deepEqual(persisted.get('claim', () => null), { received: true });
    assert.deepEqual(persisted.get('pending', () => null), { value: 7 });
    assert.equal(player.dirtyCount, 0);
  } finally { db.close(); }
});

test('mutation notifications follow durable commit and unsafe callback shapes are rejected', () => {
  const { db, repo, player } = fixture();
  try {
    const effects: number[] = [];
    assert.throws(() => player.commitMutation(() => {
      player.set('claim', { value: 1 });
      player.afterCommit(() => effects.push(1));
      throw new Error('abort');
    }), /abort/);
    assert.deepEqual(effects, []);
    assert.equal(repo.loadModule(player.rid, 'claim', null), null);
    player.commitMutation(() => {
      player.set('claim', { value: 2 });
      player.afterCommit(() => {
        assert.deepEqual(repo.loadModule(player.rid, 'claim', null), { value: 2 });
        effects.push(2);
      });
      player.afterCommit(() => { throw new Error('notification unavailable'); });
      player.afterCommit(() => effects.push(3));
    });
    assert.deepEqual(effects, [2, 3]);
    assert.deepEqual(player.peek('claim'), { value: 2 });
    assert.throws(() => player.commitMutation(() => {
      player.set('claim', { value: 9 });
      player.commitMutation(() => {});
    }), /嵌套/);
    assert.deepEqual(player.peek('claim'), { value: 2 });
    assert.throws(() => player.commitMutation(async () => { effects.push(9); }), /同步/);
    assert.throws(() => player.commitMutation(() => Promise.resolve(1)), /Promise/);
    assert.deepEqual(effects, [2, 3]);
    player.afterCommit(() => effects.push(4));
    assert.deepEqual(effects, [2, 3, 4]);
  } finally { db.close(); }
});

test('disconnect retains failed saves and reconnect reuses pending state until recovery', () => {
  const { db, repo, player } = fixture();
  try {
    const world = new World({ repo } as never);
    const session = new Session({ id: 'test' } as never, {} as never, world);
    session.player = player;
    world.addSession(session);
    world.addOnline(session);
    player.set('wallet', { res: { '-3': 25 } });
    const save = repo.saveModule.bind(repo);
    repo.saveModule = () => { throw new Error('disk unavailable at logout'); };
    session.cleanup();
    assert.equal(world.onlineCount, 0);
    assert.equal(world.createPlayer(player.row), player);
    assert.equal(getRes(world.createPlayer(player.row), RES_ATTR.gold), 25);
    repo.saveModule = save;
    assert.equal(world.stop(), true);
    assert.deepEqual(repo.loadModule(player.rid, 'wallet', null), { res: { '-3': 25 } });
    assert.notEqual(world.createPlayer(player.row), player);
  } finally { db.close(); }
});

test('all real module handlers register without invalid numbers or duplicates', () => {
  const reg = createRegistry();
  for (const module of createModules()) module.register({ on: (cmd, handler) => reg.set(cmd, handler as never) });
  assert.ok(reg.size > 300);
  for (const cmd of [0, -1, 1.5, NaN, undefined, 65536]) {
    assert.throws(() => reg.set(cmd as number, () => {}));
  }
  assert.throws(() => reg.set(10000, () => {}), /Duplicate/);
});

test('same-connection re-entry keeps dirty progress and account takeover requires a successful save', async () => {
  const { db, repo, player } = fixture();
  try {
    const world = new World({ ...WORLD_DEPS(new GameData('data/config')), repo } as never);
    const gateway = { sendFrame() {} };
    const first = new Session({ id: 'first', close() {} } as never, gateway as never, world);
    first.player = player;
    first.account = repo.getAccountById(player.row.account_id)!;
    world.addSession(first);
    world.addOnline(first);
    player.set('wallet', { res: { '-3': 99 } });
    const handlers = new Map<number, any>();
    new LoginModule().register({ on: (cmd, handler) => handlers.set(cmd, handler) });
    const replies: any[] = [];
    const context = (session: Session) => ({ session, world, data: { rid: BigInt(player.rid) }, reply: (_cmd: number, data: any) => replies.push(data) });
    await handlers.get(10007)(context(first));
    assert.equal(first.player, player);
    assert.equal(getRes(first.player!, RES_ATTR.gold), 99);
    const next = new Session({ id: 'next', close() {} } as never, gateway as never, world);
    next.account = first.account;
    world.addSession(next);
    const save = repo.saveModule.bind(repo);
    repo.saveModule = () => { throw new Error('takeover save failed'); };
    await handlers.get(10006)(context(next));
    assert.equal(replies.at(-1).code, 0);
    assert.equal(next.player, null);
    assert.equal(world.getOnline(player.rid), first);
    repo.saveModule = save;
    await handlers.get(10006)(context(next));
    assert.equal(replies.at(-1).code, 1);
    assert.equal(first.player, null);
    assert.equal(world.getOnline(player.rid), next);
    assert.equal(getRes(next.player!, RES_ATTR.gold), 99);
  } finally { db.close(); }
});

test('same socket account switch saves dirty progress and online seconds before changing ownership, with retry on disk failure', async () => {
  const { db, repo, player } = fixture();
  try {
    const data = new GameData('data/config');
    const world = new World({ ...WORLD_DEPS(data), repo } as never);
    Object.assign(world.deps.config, { allowClientVers: [], clientVersion: 'test', zoneId: 1, worldLevel: 1 });
    let now = 1800000000; world.now = () => now;
    const session = new Session({ id: 'switch-account', close() {} } as never, { sendFrame() {} } as never, world);
    session.player = player; session.account = repo.getAccountById(player.row.account_id)!; session.state = 2;
    world.addSession(session); world.addOnline(session);
    const handlers = new Map<number, any>(), replies: any[] = [];
    new LoginModule().register({ on: (cmd, h) => handlers.set(cmd, h) });
    const context = (args: any) => ({ session, world, data: args, reply: (_cmd: number, value: any) => replies.push(value) });
    new OlGiftModule().onEnter(context({}) as never);
    addRes(player, RES_ATTR.gold, 123); now += 37;
    const save = repo.saveModule.bind(repo);
    repo.saveModule = () => { throw Error('account switch disk failure'); };
    const next = { account: 'next-account', zoneid: 1 };
    await handlers.get(10000)(context(next));
    assert.equal(replies.at(-1).code, 0); assert.equal(session.player, player);
    assert.equal(session.account!.id, player.row.account_id); assert.equal(world.getOnline(player.rid), session);
    assert.equal(session.state, 2); assert.equal(world.sessions.get(session.id), session);
    assert.equal(player.peek<any>('olGift').onlineTime, 37);
    repo.saveModule = save; now += 3; await handlers.get(10000)(context(next));
    assert.equal(replies.at(-1).code, 1); assert.equal(session.player, null); assert.equal(session.state, 1);
    assert.notEqual(session.account!.id, player.row.account_id); assert.equal(world.getOnline(player.rid), undefined);
    assert.equal(world.sessions.get(session.id), session);
    assert.equal(getRes(new Player(repo, repo.getRole(player.rid)!), RES_ATTR.gold), 123);
    assert.equal(repo.loadModule<any>(player.rid, 'olGift', {}).onlineTime, 40);
    now += 7 * 86400; await handlers.get(10000)(context({ account: 'core-safety', zoneid: 1 }));
    world.modules = [new OlGiftModule()];
    await handlers.get(10006)(context({ rid: player.rid }));
    assert.equal(replies.at(-1).code, 1); assert.equal(session.player!.peek<any>('olGift').onlineTime, 40);
    assert.equal(replies.at(-1).timestamp, now, 'entry clock must agree with heartbeat and seasonal gates');
  } finally { db.close(); }
});

test('same socket changes roles only after old dirty state is durable and never leaves an old online mapping', async () => {
  const { db, repo, player } = fixture();
  try {
    const world = new World({ ...WORLD_DEPS(new GameData('data/config')), repo } as never);
    const session = new Session({ id: 'switch-role', close() {} } as never, { sendFrame() {} } as never, world);
    session.player = player; session.account = repo.getAccountById(player.row.account_id)!; session.state = 2;
    world.addSession(session); world.addOnline(session);
    const other = repo.createRole({ accountId: player.row.account_id, zoneId: 2, name: 'Other', career: 0, sex: 1, realm: 0, lev: 1, gold: 0 });
    const handlers = new Map<number, any>(), replies: any[] = [];
    new LoginModule().register({ on: (cmd, h) => handlers.set(cmd, h) });
    const enter = async (rid: number) => handlers.get(10006)({ session, world, data: { rid }, reply: (_cmd: number, value: any) => replies.push(value) });
    player.set('progress', { stage: 99 }); const save = repo.saveModule.bind(repo);
    repo.saveModule = () => { throw Error('role switch disk failure'); };
    await enter(other.rid); assert.equal(replies.at(-1).code, 0);
    assert.equal(session.player, player); assert.equal(world.getOnline(player.rid), session);
    assert.equal(world.getOnline(other.rid), undefined);
    repo.saveModule = save; await enter(999999); assert.equal(replies.at(-1).code, 0); assert.equal(session.player, player);
    await enter(other.rid); assert.equal(replies.at(-1).code, 1);
    assert.equal(session.player!.rid, other.rid); assert.equal(world.onlineCount, 1);
    assert.equal(world.getOnline(player.rid), undefined); assert.equal(world.getOnline(other.rid), session);
    assert.deepEqual(repo.loadModule(player.rid, 'progress', null), { stage: 99 });
    assert.equal(world.sessions.get(session.id), session);
  } finally { db.close(); }
});

test('unfinished entry stops pushing after same-socket login, re-entry or disconnect', async () => {
  for (const interruption of ['login', 'reentry', 'disconnect']) {
    const { db, repo, player } = fixture();
    try {
      const world = new World({ ...WORLD_DEPS(new GameData('data/config')), repo } as never);
      Object.assign(world.deps.config, { allowClientVers: [], clientVersion: 'test', worldLevel: 1 });
      const session = new Session({ id: 'entry-generation', close() {} } as never, { sendFrame() {} } as never, world);
      session.account = repo.getAccountById(player.row.account_id)!; world.addSession(session);
      const handlers = new Map<number, any>(); new LoginModule().register({ on: (cmd, h) => handlers.set(cmd, h) });
      const context = (args: any) => ({ session, world, data: args, reply() {} });
      let resume!: () => void, entered = 0, pushed = 0;
      world.modules = [{ name: 'pause', async onEnter() { if (++entered === 1) await new Promise<void>(resolve => { resume = resolve; }); } },
        { name: 'tail', onEnter() { pushed += 1; } }];
      const pending = handlers.get(10006)(context({ rid: player.rid }));
      assert.equal(entered, 1);
      if (interruption === 'login') {
        session.player!.set('progress', { pending: true });
        handlers.get(10000)(context({ account: 'core-safety', zoneid: 1 }));
        assert.equal(session.player, null); assert.equal(world.onlineCount, 0);
        assert.deepEqual(repo.loadModule(player.rid, 'progress', null), { pending: true });
      } else if (interruption === 'reentry') await handlers.get(10007)(context({ rid: player.rid }));
      else session.cleanup();
      const expected = interruption === 'reentry' ? 1 : 0;
      assert.equal(pushed, expected); resume(); await pending; assert.equal(pushed, expected);
    } finally { db.close(); }
  }
});

test('combined currency aliases and repeated item costs cannot overspend or partially charge', () => {
  const { db, player } = fixture();
  try {
    addRes(player, RES_ATTR.gold, 100);
    const item = addItem(player, 1000120, 5);
    const insufficient = [
      { type: 'loss', label: 'item', base_id: 1000120, num: 1 },
      { type: 'loss', label: 'gold', num: 60 },
      { type: 'loss', label: 'item', base_id: 2, num: 60 },
    ];
    assert.equal(canAfford(player, insufficient).ok, false);
    assert.equal(costByDesc(player, insufficient), false);
    assert.equal(getRes(player, RES_ATTR.gold), 100);
    assert.equal(countItem(player, 1000120), 5);
    assert.equal(costByDesc(player, [
      { type: 'loss', label: 'item', base_id: 1000120, num: 3 },
      { type: 'loss', label: 'item', base_id: 1000120, num: 3 },
    ]), false);
    for (const num of [-1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
      assert.equal(costRes(player, RES_ATTR.gold, num), false);
      assert.equal(removeItem(player, 1000120, num), false);
      assert.equal(removeItemById(player, item.id, num), false);
      assert.equal(costByDesc(player, { type: 'loss', label: 'gold', num }), false);
    }
    assert.equal(costByDesc(player, { type: 'loss', label: 'unknown', num: 1 }), false);
    assert.equal(costByDesc(player, { type: 'loss', label: '', num: 1 }), false);
    for (const malformed of [
      { '1': { label: 'gold', num: 10 } },
      [{ type: 'loss', label: 'gold', num: 10 }, null],
      { type: 'los', label: 'gold', num: 10 },
      { type: 'loss', label: 'gold', num: null },
      { type: 'loss', label: 'gold', num: true },
      { type: 'loss', label: 'gold', num: ' ' },
    ]) {
      assert.equal(canAfford(player, malformed).ok, false);
      assert.equal(costByDesc(player, malformed), false);
    }
    for (const empty of [undefined, null, '', [], {}]) assert.equal(costByDesc(player, empty), true);
    assert.equal(getRes(player, RES_ATTR.gold), 100);
    assert.equal(countItem(player, 1000120), 5);
    assert.equal(costByDesc(player, [
      { type: 'loss', label: 'gold', num: 40 },
      { type: 'loss', label: 'item', base_id: 2, num: 60 },
      { type: 'loss', label: 'item', base_id: 1000120, num: 5 },
    ]), true);
    assert.equal(getRes(player, RES_ATTR.gold), 0);
    assert.equal(countItem(player, 1000120), 0);
  } finally { db.close(); }
});

test('invalid formation saves preserve every slot and statistics requests never edit formation', () => {
  const { db, player } = fixture();
  try {
    player.set('hero', { heroes: [{ id: 1 }, { id: 2 }] });
    player.set('formation', { pos: { '1': 1, '2': 2 }, bySign: { '10': { '3': 2 } } });
    const original = structuredClone(getFormation(player));
    const handlers = new Map<number, any>();
    new FormationModule().register({ on: (cmd, handler) => handlers.set(cmd, handler) });
    new BattleRecordsModule().register({ on: (cmd, handler) => handlers.set(cmd, handler) });
    const replies: { cmd: number; data: any }[] = [];
    const ctx: any = { session: { player, send(cmd: number, data: any) { replies.push({ cmd, data }); } },
      world: { deps: { data: new GameData('data/config'), repo: new Repo(db) } } };
    const invalid = [undefined, {}, [null], [{ pos: 0, id: 1 }], [{ pos: 1.5, id: 1 }],
      [{ pos: 1, id: 99 }], [{ pos: 1, id: 1 }, { pos: 2, id: 1 }],
      [{ pos: 1, id: 1 }, { pos: 1, id: 2 }], Array(7).fill({ pos: 1, id: 1 })];
    for (const sign of [0, 1, 10, -1, 1.5, 256, Infinity]) {
      for (const list of invalid) {
        ctx.data = { sign, list };
        handlers.get(14010)(ctx);
        assert.equal(replies.at(-1)?.cmd, 14010);
        assert.equal(replies.at(-1)?.data.res, 0);
        assert.deepEqual(getFormation(player), original);
      }
    }
    ctx.data = { record_id: 123n, pos: 1, id: 0 };
    handlers.get(14013)(ctx);
    assert.equal(replies.at(-1)?.cmd, 14013);
    assert.equal(replies.at(-1)?.data.res, 0);
    assert.deepEqual(getFormation(player), original);
  } finally { db.close(); }
});

test('formation acknowledgement follows durable storage; partial-write failure preserves teams and retry succeeds', () => {
  const { db, repo, player } = fixture();
  try {
    player.set('hero', { heroes: [createHero(101010, 1), createHero(303010, 2)], max_num: 100 });
    player.set('formation', { pos: { '1': 1 }, bySign: { '10': { '3': 2 } } });
    player.flush(true);
    const original = structuredClone(getFormation(player));
    const packets: any[] = []; const handlers = new Map<number, any>();
    new FormationModule().register({ on: (cmd, h) => handlers.set(cmd, h) });
    const world: any = { deps: { ...WORLD_DEPS(new GameData('data/config')), repo }, now: () => 1800000000,
      log: { info() {}, error() {} } };
    const session: any = { player, world, send(cmd: number, data: any) { packets.push({ cmd, data }); } };
    const call = (sign: number) => handlers.get(14010)({ session, world, data: { sign, list: [{ pos: 6, id: 2 }] } });
    const persist = repo.saveModule.bind(repo);
    for (const sign of [0, 10]) {
      packets.length = 0;
      repo.saveModule = (rid, mod, value) => { persist(rid, mod, value); throw new Error('storage failure after write'); };
      call(sign);
      assert.equal(packets.find(p => p.cmd === 14010)?.data.res, 0);
      assert.deepEqual(getFormation(player), original);
      assert.deepEqual(getFormation(new Player(repo, repo.getRole(player.rid)!)), original);
    }
    repo.saveModule = persist;
    for (const sign of [0, 10]) {
      packets.length = 0; call(sign);
      assert.equal(packets.find(p => p.cmd === 14010)?.data.res, 1);
      const reloaded = getFormation(new Player(repo, repo.getRole(player.rid)!));
      assert.deepEqual(sign === 0 ? reloaded.pos : reloaded.bySign!['10'], { '6': 2 });
    }
  } finally { db.close(); }
});
