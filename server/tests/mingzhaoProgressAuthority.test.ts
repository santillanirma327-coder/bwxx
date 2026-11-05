import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { World } from '../src/game/world.ts';
import { Session } from '../src/game/session.ts';
import { GameData } from '../src/data/configLoader.ts';
import { MingzhaoModule, getMingzhaoSave } from '../src/game/modules/mingzhao.ts';
import { LoginModule } from '../src/game/modules/login.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';

const data = new GameData('data/config');
function fixture(t: any) {
  const db = new Db(':memory:'); t.after(() => db.close()); const repo = new Repo(db);
  const account = repo.findOrCreateAccount({ account: 'progress-authority', zoneId: 1 });
  const row = repo.createRole({ accountId: account.id, zoneId: 1, name: '通关来源', lev: 330, career: 0, sex: 1, realm: 0, gold: 0 });
  let p = new Player(repo, row), now = 1793889900;
  p.set('wallet', { res: { '-3': 600 } }); p.set('bag', { items: [], next_id: 1 }); getMingzhaoSave(p);
  const world = new World({ ...WORLD_DEPS(data), repo } as never); world.now = () => now; world.log.error = () => {}; world.log.info = () => {};
  const packets: any[] = [], handlers = new Map<number, any>();
  const session: any = { get player() { return p; }, world, send: (cmd: number, value: any) => packets.push({ cmd, data: structuredClone(value) }) };
  new MingzhaoModule().register({ on: (cmd, h) => handlers.set(cmd, h) });
  const call = (cmd = 11152, args: any = { floor_id: 1001 }) => { packets.length = 0; handlers.get(cmd)({ cmd, data: args, world, session, reply: session.send }); return packets.findLast(v => v.cmd === cmd)?.data; };
  assert.equal(call().res, 1); const s = getMingzhaoSave(p); s.floors['1001'] = 1; s.totalPass = 1; p.markDirty('mingzhao'); assert.ok(p.flush(true));
  return { db, repo, world, session, packets, call, good: structuredClone(s), get p() { return p; },
    cold() { p = new Player(repo, repo.getRole(row.rid)!); }, setNow(value: number) { now = value; },
    write(value: unknown) { db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?', JSON.stringify(value), row.rid, 'mingzhao'); },
    sql() { return db.all('SELECT module,data,updated_at FROM role_module WHERE rid=? ORDER BY module', row.rid); } };
}
const invalid = [
  { floors: [] }, { floors: null }, { floors: 'bad' }, { floors: { 1001: '1' } }, { floors: { 1001: 2 } },
  { floors: { 1025: 1 } }, { floors: { 8001: 1 } }, { floors: { '01001': 1 } },
  { totalPass: '1' }, { totalPass: null }, { totalPass: -1 }, { totalPass: 1.5 }, { totalPass: Number.MAX_SAFE_INTEGER + 1 },
  { curId: '1001' }, { curId: null }, { curId: -1 }, { curId: 1001.5 }, { curId: 1025 }, { curId: 8001 },
  { scoreTime: 'bad' }, { scoreTime: null }, { scoreTime: -1 }, { scoreTime: 1.5 }, { scoreTime: 0x100000000 },
  { lastClearId: '1001' }, { lastClearId: null }, { lastClearId: 1025 },
];
for (const source of ['warm','cold','pending']) for (const bad of invalid)
  test(`progress rejects ${source}/${JSON.stringify(bad)} before detail, debit or normalization`, t => {
    const f = fixture(t); if (source === 'pending') f.p.set('mingzhao', { ...f.good, ...bad });
    else { f.write({ ...f.good, ...bad }); if (source === 'cold') f.cold(); }
    const before = f.sql(), pending = structuredClone(f.p.read('mingzhao'));
    assert.equal(f.call().res, 0); assert.deepEqual(f.sql(), before); assert.deepEqual(f.p.read('mingzhao'), pending);
    assert.equal(f.call(11153, {}).res, 0); assert.deepEqual(f.sql(), before);
    f.p.set('unrelated', { keep: 7 }); assert.equal(f.p.saveAll(), false); assert.deepEqual(f.sql(), before);
  });

for (const source of ['warm','pending']) for (const changed of ['clear','total'])
  test(`newer SQL ${changed} survives old ${source} progress without lost permanent unlocks`, t => {
    const f = fixture(t); f.write({ ...f.good, ...(changed === 'clear' ? { floors: { 1001: 1, 1002: 1 } } : { totalPass: 2 }) });
    if (source === 'pending') f.p.set('mingzhao', structuredClone(f.good)); const before = f.sql();
    assert.equal(f.call().res, 0); assert.equal(f.p.saveAll(), false); assert.deepEqual(f.sql(), before);
  });

for (const source of ['warm','cold','pending']) for (const cmd of [10006,10007])
  test(`bad progress blocks binding/takeover ${source}/${cmd} and repair permits retry`, async t => {
    const f = fixture(t), handlers = new Map<number, any>(), packets: any[] = [];
    const session = new Session({ id: 'progress-new', close() {} } as any, { sendFrame() {} } as any, f.world);
    session.account = f.repo.getAccountById(f.p.row.account_id)!; session.state = 1; f.world.addSession(session);
    const old = new Session({ id: 'progress-old', close() {} } as any, { sendFrame() {} } as any, f.world);
    if (source !== 'cold') { old.player = f.p; old.account = session.account; f.world.addSession(old); f.world.addOnline(old); }
    if (source === 'pending') f.p.set('mingzhao', { ...f.good, floors: [] }); else f.write({ ...f.good, floors: [] });
    const before = f.sql(); new LoginModule().register({ on: (id, h) => handlers.set(id, h) });
    const ctx = { cmd, data: { rid: f.p.rid }, world: f.world, session, reply: (_cmd: number, data: any) => packets.push(data) };
    await handlers.get(cmd)(ctx); assert.equal(packets.at(-1).code, 0); assert.match(packets.at(-1).msg, /冥沼通关存档异常/);
    assert.equal(session.player, null); assert.equal(f.world.getOnline(f.p.rid), source === 'cold' ? undefined : old); assert.deepEqual(f.sql(), before);
    if (source === 'pending') f.p.set('mingzhao', structuredClone(f.good)); else f.write(f.good);
    await handlers.get(cmd)(ctx); assert.equal(packets.at(-1).code, 1); assert.equal(f.world.getOnline(f.p.rid), session);
  });

test('legacy missing progress initializes on module entry and weekly reset keeps all168 permanent floors', t => {
  const f = fixture(t); f.write({ metadata: { keep: 7 } }); f.cold(); assert.equal(f.call().res, 1);
  const s = getMingzhaoSave(f.p); for (let day = 1; day <= 7; day++) for (let floor = 1; floor <= 24; floor++) s.floors[day * 1000 + floor] = 1;
  s.totalPass = 168; s.curId = 1024; s.lastClearId = 1024; s.scoreTime = f.world.now(); f.p.markDirty('mingzhao'); assert.ok(f.p.flush(true));
  f.setNow(f.world.now() + 7 * 86400); assert.equal(f.call(11150, {}).week_score, 0);
  const saved = f.repo.loadModule<any>(f.p.rid, 'mingzhao', null); assert.equal(Object.keys(saved.floors).length, 168); assert.equal(saved.totalPass,168);
  assert.deepEqual(saved.metadata,{keep:7}); assert.equal(saved.scoreTime,0);
});
