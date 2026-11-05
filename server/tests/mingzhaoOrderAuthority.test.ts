import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { World } from '../src/game/world.ts';
import { Session } from '../src/game/session.ts';
import { GameData } from '../src/data/configLoader.ts';
import { MingzhaoModule, getMingzhaoSave } from '../src/game/modules/mingzhao.ts';
import { RechargeModule } from '../src/game/modules/recharge.ts';
import { LoginModule } from '../src/game/modules/login.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';

const data = new GameData('data/config'), start = 1793885600, duration = 35 * 86400;
function fixture(t: any) {
  const db = new Db(':memory:'); t.after(() => db.close()); const repo = new Repo(db);
  const account = repo.findOrCreateAccount({ account: 'order-authority', zoneId: 1 });
  const row = repo.createRole({ accountId: account.id, zoneId: 1, name: '凭证来源', lev: 330, career: 0, sex: 1, realm: 0, gold: 0 });
  let p = new Player(repo, row), now = start;
  p.set('wallet', { res: { '-3': 1280 } }); p.set('bag', { items: [], next_id: 1 });
  Object.assign(getMingzhaoSave(p), { zlExp: 3, zlTermId: 1, zlStart: start - 10, zlEnd: start - 10 + duration, zlAdv: 0, zlAdvClaimed: [], metadata: { keep: 7 } });
  p.markDirty('mingzhao'); assert.ok(p.flush(true));
  const world = new World({ ...WORLD_DEPS(data), repo } as never); world.now = () => now; world.log.error = () => {}; world.log.info = () => {};
  const packets: any[] = [], handlers = new Map<number, any>();
  const session: any = { get player() { return p; }, world, send: (cmd: number, value: any) => packets.push({ cmd, data: structuredClone(value) }) };
  for (const m of [new MingzhaoModule(), new RechargeModule()]) m.register({ on: (cmd, h) => handlers.set(cmd, h) });
  const call = (cmd = 20922, args: any = { exp: 0 }) => { packets.length = 0; handlers.get(cmd)({ cmd, data: args, world, session, reply: session.send }); return packets.findLast(v => v.cmd === cmd)?.data; };
  return { db, repo, world, session, packets, call, good: structuredClone(p.read<any>('mingzhao')), get p() { return p; },
    cold() { p = new Player(repo, repo.getRole(row.rid)!); }, setNow(value: number) { now = value; },
    write(value: unknown) { db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?', JSON.stringify(value), row.rid, 'mingzhao'); },
    sql() { return { modules: db.all('SELECT module,data,updated_at FROM role_module WHERE rid=? ORDER BY module', row.rid), mails: repo.listMails(row.rid) }; },
    buy() { return call(12302, { type: 40, reward_id: 1306 }); } };
}
const invalid = [
  { zlExp: '3' }, { zlExp: null }, { zlExp: -1 }, { zlExp: 1.5 }, { zlExp: 0x100000000 },
  { zlClaimed: {} }, { zlClaimed: null }, { zlClaimed: ['0'] }, { zlClaimed: [0,0] }, { zlClaimed: [-1] }, { zlClaimed: [65536] }, { zlClaimed: [4] },
  { zlAdv: '1' }, { zlAdv: null }, { zlAdv: 2 },
  { zlAdvClaimed: {} }, { zlAdvClaimed: [0,0] }, { zlAdvClaimed: ['0'] }, { zlAdvClaimed: [4] },
  { zlStart: 'bad' }, { zlStart: null }, { zlStart: 0 }, { zlEnd: start - 20 }, { zlEnd: 0x100000000 },
  { zlTermId: '1' }, { zlTermId: 0 }, { zlTermId: 0x80000000 },
];
for (const source of ['warm','cold','pending']) for (const bad of invalid)
  test(`credential rejects ${source}/${JSON.stringify(bad)} before reward, payment or normalization`, t => {
    const f = fixture(t); if (source === 'pending') f.p.set('mingzhao', { ...f.good, ...bad });
    else { f.write({ ...f.good, ...bad }); if (source === 'cold') f.cold(); }
    const before = f.sql(), pending = structuredClone(f.p.read('mingzhao'));
    assert.equal(f.call().res, 0); assert.deepEqual(f.sql(), before); assert.deepEqual(f.p.read('mingzhao'), pending);
    assert.ok(!f.packets.some(v => [17021,20920,20921].includes(v.cmd)));
    assert.equal(f.buy().res, 0); assert.deepEqual(f.sql(), before);
    f.p.set('unrelated', { keep: 7 }); assert.equal(f.p.saveAll(), false); assert.deepEqual(f.sql(), before);
  });

for (const changed of ['normal','advanced','experience','paid','epoch','end','term'])
  test(`newer durable ${changed} cannot be overwritten or paid twice by an old warm credential`, t => {
    const f = fixture(t), current = { ...f.good, ...(changed === 'normal' ? { zlClaimed: [0] }
      : changed === 'advanced' ? { zlAdv: 1, zlAdvClaimed: [0] } : changed === 'experience' ? { zlExp: 6 }
      : changed === 'paid' ? { zlAdv: 1 } : changed === 'epoch' ? { zlStart: f.good.zlEnd, zlEnd: f.good.zlEnd + duration, zlExp: 0 }
      : changed === 'end' ? { zlEnd: f.good.zlEnd + 1 } : { zlTermId: 2 }) };
    f.write(current); const before = f.sql(); assert.equal(f.call().res, 0); assert.equal(f.buy().res, 0); assert.deepEqual(f.sql(), before);
  });

test('partial epoch metadata cannot be silently reinitialized as a fresh pass', t => {
  for (const field of ['zlStart','zlEnd','zlTermId']) {
    const f = fixture(t), partial = { ...f.good }; delete partial[field]; f.write(partial); f.cold(); const before = f.sql();
    assert.equal(f.call().res, 0); assert.deepEqual(f.sql(), before);
  }
});

for (const source of ['warm','cold','pending']) for (const cmd of [10006,10007])
  test(`bad credential blocks binding/takeover ${source}/${cmd}, then permits repaired retry`, async t => {
    const f = fixture(t), handlers = new Map<number, any>(), packets: any[] = [];
    const session = new Session({ id: 'order-new', close() {} } as any, { sendFrame() {} } as any, f.world);
    session.account = f.repo.getAccountById(f.p.row.account_id)!; session.state = 1; f.world.addSession(session);
    const old = new Session({ id: 'order-old', close() {} } as any, { sendFrame() {} } as any, f.world);
    if (source !== 'cold') { old.player = f.p; old.account = session.account; f.world.addSession(old); f.world.addOnline(old); }
    if (source === 'pending') f.p.set('mingzhao', { ...f.good, zlClaimed: {} }); else f.write({ ...f.good, zlClaimed: {} });
    const before = f.sql(); new LoginModule().register({ on: (id, h) => handlers.set(id, h) });
    const ctx = { cmd, data: { rid: f.p.rid }, world: f.world, session, reply: (_cmd: number, data: any) => packets.push(data) };
    await handlers.get(cmd)(ctx); assert.equal(packets.at(-1).code, 0); assert.match(packets.at(-1).msg, /冥沼凭证存档异常/);
    assert.equal(session.player, null); assert.equal(f.world.getOnline(f.p.rid), source === 'cold' ? undefined : old); assert.deepEqual(f.sql(), before);
    if (source === 'pending') f.p.set('mingzhao', structuredClone(f.good)); else f.write(f.good);
    await handlers.get(cmd)(ctx); assert.equal(packets.at(-1).code, 1); assert.equal(f.world.getOnline(f.p.rid), session);
  });

test('legacy credential progress migrates once, normal/advanced catch-up persists and next epoch can reset', t => {
  const f = fixture(t); f.write({ zlExp: 3, zlClaimed: [0], metadata: { keep: 7 } }); f.cold();
  assert.equal(f.call(20920, {}).exp, 3); assert.equal(f.buy().res, 1); assert.equal(f.call().res, 1); assert.equal(f.call().res, 0);
  assert.equal(f.call(20922, { exp: 3 }).res, 1); f.cold(); assert.equal(f.call().res, 0);
  assert.deepEqual(f.p.read<any>('mingzhao').metadata, { keep: 7 });
  f.setNow(start + duration); assert.equal(f.call(20920, {}).exp, 0); assert.equal(f.call().res, 1); assert.equal(f.buy().res, 1);
});

test('partial claim persistence restores both claim lanes and exact inventory, then repair retries once', t => {
  const f = fixture(t); assert.equal(f.buy().res, 1); const before = f.sql(), write = f.repo.saveModule.bind(f.repo);
  f.repo.saveModule = (...args) => { write(...args); if (args[1] === 'mingzhao') throw Error('partial credential claim'); };
  assert.equal(f.call().res, 0); assert.deepEqual(f.sql(), before); f.repo.saveModule = write;
  assert.equal(f.call().res, 1); assert.equal(f.call().res, 0); f.cold(); assert.equal(f.call().res, 0);
});
