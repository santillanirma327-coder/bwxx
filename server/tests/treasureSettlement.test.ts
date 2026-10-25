import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
import { TreasureModule } from '../src/game/modules/treasure.ts';
import { DrawStatisticsModule } from '../src/game/modules/drawStatistics.ts';
import { addItem, countItem } from '../src/game/services/item.ts';
import { addRes, getByLabel } from '../src/game/services/wallet.ts';
import { RES_ATTR } from '../src/game/services/attrs.ts';
const data = new GameData('data/config');
function fixture(t: TestContext) {
  const db = new Db(':memory:'), repo = new Repo(db); t.after(() => db.close());
  const a = repo.findOrCreateAccount({ account: 'treasure-settlement', zoneId: 1 });
  const p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: '寻宝', lev: 220, career: 0, sex: 1, realm: 1, gold: 0 }));
  addRes(p, RES_ATTR.gold, 100); addItem(p, 1000100, 100); addItem(p, 1000090, 100); p.flush(true);
  let now = Date.parse('2026-10-25T23:59:00+08:00') / 1000;
  const packets: any[] = [], handlers = new Map<number, any>();
  const world: any = { deps: { ...WORLD_DEPS(data), repo }, now: () => now, log: { info() {}, error() {} }, invalidateRank() {} };
  const session: any = { player: p, send: (cmd: number, value: any) => packets.push({ cmd, data: structuredClone(value) }) };
  for (const m of [new TreasureModule(), new DrawStatisticsModule()]) m.register({ on: (cmd, h) => handlers.set(cmd, h) });
  const call = (cmd: number, args: any = {}) => { packets.length = 0; handlers.get(cmd)({ cmd, data: args, world, session }); return packets.findLast(p => p.cmd === cmd)?.data; };
  const cold = () => new Player(repo, repo.getRole(p.rid)!);
  const state = () => structuredClone(p.read<any>('treasure'));
  const snapshot = (player = p) => ({ save: structuredClone(player.read('treasure')), bag: structuredClone(player.read('bag')), wallet: structuredClone(player.read('wallet')), row: structuredClone(player.row) });
  return { p, repo, world, session, packets, call, cold, state, snapshot, at: (value: string) => { now = Date.parse(value) / 1000; } };
}
test('single draw grants ten luck, per-draw explore and its real stopping slot', t => {
  const f = fixture(t); f.call(30601); const r = f.call(30602, { type: 1, num_type: 1 });
  assert.equal(r.res, 1); assert.equal(r.luck, 10); assert.equal(getByLabel(f.p, 'explore'), 10); assert.equal(countItem(f.p, 1000100), 99);
  assert.equal(r.stop_base_id, r.item_list.at(-1).box_index);
  assert.deepEqual(f.call(12390).stat_list.find((s: any) => s.type === 6), { type: 6, today_num: 1, max: 1000 });
});
test('fifteen draws use twelve maps and credit fifteen rewards and 150 explore', t => {
  const f = fixture(t); f.call(30601); const r = f.call(30602, { type: 1, num_type: 2 });
  assert.equal(r.res, 1); assert.equal(r.item_list.length, 15); assert.equal(r.luck, 150); assert.equal(countItem(f.p, 1000100), 88);
  assert.equal(getByLabel(f.p, 'explore'), 150); assert.equal(r.stop_base_id, r.item_list.at(-1).box_index); assert.deepEqual(f.cold().read('treasure'), f.state());
  const notice=f.packets.find(p=>p.cmd===17021);assert.equal(notice.data.notice_type,8);assert.ok(f.packets.indexOf(notice)<f.packets.findIndex(p=>p.cmd===30602));
});
test('refresh type is selected page; all eight slots refresh and the other page stays unchanged', t => {
  const f = fixture(t); f.call(30601); let s = f.p.read<any>('treasure');
  s.boards[2].boxes.forEach((b: any) => b.is_reward = 0); s.boards[2].luck = 90; f.p.markDirty('treasure'); f.p.flush(true);
  const other = structuredClone(s.boards[1]), r = f.call(30604, { type: 2 }); assert.equal(r.res, 1); assert.equal(r.type, 2);
  s = f.state(); assert.ok(s.boards[2].boxes.every((b: any) => b.is_reward === 1)); assert.equal(s.boards[2].luck, 90); assert.deepEqual(s.boards[1], other);
  assert.equal(r.next_time, Date.parse('2026-10-26T00:00:00+08:00') / 1000);
  assert.equal(f.call(30604, { type: 2 }).res, 1); assert.equal(getByLabel(f.p, 'gold'), 70);
});
test('invalid draw counts and page indices reject without mutation', t => {
  const f = fixture(t); f.call(30601); const before = f.snapshot();
  for (const args of [{ type: 1, num_type: 0 }, { type: 1, num_type: 3 }, { type: 1, num_type: 1.5 }, { type: 0, num_type: 1 }]) {
    assert.equal(f.call(30602, args).res, 0); assert.deepEqual(f.snapshot(), before);
  }
  for (const type of [0, 3, 8, 1.5]) { assert.equal(f.call(30604, { type }).res, 0); assert.deepEqual(f.snapshot(), before); }
});
for (const cmd of [30601, 30602, 30603, 30604]) test(`operation ${cmd} is durable before successful reply`, t => {
  const f = fixture(t); if (cmd !== 30601) { f.call(30601); f.p.read<any>('treasure').boards[1].luck = 100; f.p.markDirty('treasure'); f.p.flush(true); }
  const send = f.session.send; let ack = false;
  f.session.send = (code: number, payload: any) => { if (code === cmd && payload.res !== 0) { assert.deepEqual(f.snapshot(f.cold()), f.snapshot()); ack = true; } send(code, payload); };
  f.call(cmd, cmd === 30602 ? { type: 1, num_type: 1 } : cmd === 30603 ? { luck_id: 1 } : cmd === 30604 ? { type: 1 } : {}); assert.ok(ack);
});
for (const cmd of [30601, 30602, 30603, 30604]) test(`partial write during ${cmd} rolls back all changes and leaks no success`, t => {
  const f = fixture(t); f.call(30601); const s = f.p.read<any>('treasure'); s.boards[1].luck = 100;
  if (cmd === 30604) s.boards[1].nextFree = f.world.now() + 1000; f.p.markDirty('treasure'); f.p.flush(true); const before = f.snapshot();
  if (cmd === 30601) f.at('2026-10-26T00:00:00+08:00');
  const write = f.repo.saveModule.bind(f.repo); f.repo.saveModule = (...args) => { write(...args); throw Error('partial SQL write'); };
  assert.doesNotThrow(() => f.call(cmd, cmd === 30602 ? { type: 1, num_type: 1 } : cmd === 30603 ? { luck_id: 1 } : cmd === 30604 ? { type: 1 } : {}));
  assert.deepEqual(f.snapshot(), before); assert.deepEqual(f.snapshot(f.cold()), before); assert.equal(f.packets.some(p => p.data.res === 1 || p.cmd === 17021), false);
});
test('fixed slot weights give exactly fifteen first-slot items without rebuilding the board', t => {
  const f = fixture(t); f.call(30601); const before = structuredClone(f.state().boards[1].boxes);
  const random = Math.random; Math.random = () => 0; t.after(() => { Math.random = random; });
  const r = f.call(30602, { type: 1, num_type: 2 }); assert.equal(r.res, 1);
  assert.equal(countItem(f.p, 100020), 15); assert.ok(r.item_list.every((i: any) => i.box_index === 1 && i.base_id === 100020));
  assert.deepEqual(f.state().boards[1].boxes.map((b: any) => ({ ...b, is_reward: 1 })), before);
});
test('advanced ten draws charge ten advanced maps and each grants luck and explore', t => {
  const f = fixture(t), r = f.call(30602, { type: 2, num_type: 2 });
  assert.equal(r.res, 1); assert.equal(r.item_list.length, 10); assert.equal(r.luck, 100);
  assert.equal(countItem(f.p, 1000090), 90); assert.equal(countItem(f.p, 1000100), 100); assert.equal(getByLabel(f.p, 'explore'), 100);
});
test('draw counter query never creates a treasure save', t => {
  const f = fixture(t); assert.equal(f.p.read('treasure'), undefined); const before = f.snapshot();
  assert.deepEqual(f.call(12390).stat_list.find((r: any) => r.type === 6), { type: 6, today_num: 0, max: 1000 });
  assert.deepEqual(f.snapshot(), before); assert.equal(f.cold().read('treasure'), undefined);
});
for (const broken of ['cost', 'reward', 'weight', 'milestone']) test(`invalid ${broken} cannot charge, partly grant or change a marker`, t => {
  const f = fixture(t); f.call(30601); f.p.read<any>('treasure').boards[1].luck = 100; f.p.markDirty('treasure'); f.p.flush(true); const before = f.snapshot();
  const proxy = Object.create(data), records = data.records.bind(data), record = data.record.bind(data);
  proxy.records = (table: string, sheet: string) => {
    const rows = structuredClone(records<any>(table, sheet)); if (table !== 'treasure_data') return rows;
    if (sheet === '1') for (const r of rows) {
      if (broken === 'cost') r.single = {};
      if (broken === 'reward') r.reward = { 0: { type: 'gain', label: 'explore', num: 10 }, 1: { broken: true } };
    }
    if (broken === 'milestone' && sheet === '2') rows[0].award = { 0: { type: 'gain', label: 'item', base_id: 1000110, num: 2 }, 1: { broken: true } };
    return rows;
  };
  proxy.record = (table: string, sheet: string, id: any) => broken === 'weight' && table === 'treasure_data' && sheet === '4' ? undefined : record(table, sheet, id);
  f.world.deps.data = proxy;
  assert.equal(f.call(broken === 'milestone' ? 30603 : 30602, broken === 'milestone' ? { luck_id: 1 } : { type: 1, num_type: 1 }).res, 0);
  assert.deepEqual(f.snapshot(), before); assert.deepEqual(f.snapshot(f.cold()), before); assert.equal(f.packets.some(p => p.cmd === 17021), false);
});
test('level changes and midnight preserve earned luck, claims and history', t => {
  const f = fixture(t); f.p.updateRole({ lev: 30 }); f.call(30601); let s = f.p.read<any>('treasure');
  s.boards[1].luck = 400; s.boards[1].luckList = [1]; s.boards[1].nextFree = f.world.now() + 100;
  s.boards[1].records = [{ type: 1, name: '旧记录', base_id: 100020 }]; f.p.markDirty('treasure'); f.p.flush(true);
  f.p.updateRole({ lev: 31 }); f.call(30601); s = f.state(); assert.equal(s.boards[1].luck, 400); assert.deepEqual(s.boards[1].luckList, [1]); assert.equal(s.boards[1].records.length, 1);
  f.at('2026-10-26T00:00:00+08:00'); f.call(30601); s = f.state(); assert.equal(s.boards[1].luck, 400); assert.deepEqual(s.boards[1].luckList, [1]); assert.ok(s.boards[1].boxes.every((b: any) => b.is_reward === 1)); assert.equal(s.boards[1].nextFree, 0);
});
test('milestones keep cumulative luck; a cycle resets only after all earned rows are claimed', t => {
  const f = fixture(t); f.call(30601); f.p.read<any>('treasure').boards[1].luck = 1000; f.p.markDirty('treasure'); f.p.flush(true);
  assert.equal(f.call(30603, { luck_id: 5 }).res, 1); assert.equal(f.state().boards[1].luck, 1000); assert.equal(f.call(30603, { luck_id: 5 }).res, 0);
  for (const id of [1, 2, 3]) { assert.equal(f.call(30603, { luck_id: id }).res, 1); assert.equal(f.state().boards[1].luck, 1000); }
  assert.equal(f.call(30603, { luck_id: 4 }).res, 1); assert.equal(f.state().boards[1].luck, 0); assert.deepEqual(f.state().boards[1].luckList, []); assert.equal(f.call(30603, { luck_id: 1 }).res, 0);
});
test('daily limit is shared across pages and cannot reset by moving the clock backwards', t => {
  const f = fixture(t); f.call(30601); f.p.read<any>('treasure').dailyUsed = 999; f.p.markDirty('treasure'); f.p.flush(true);
  assert.equal(f.call(30602, { type: 2, num_type: 2 }).res, 0); assert.equal(f.call(30602, { type: 1, num_type: 1 }).res, 1); assert.equal(f.call(30602, { type: 2, num_type: 1 }).res, 0);
  f.at('2026-10-26T00:00:00+08:00'); assert.equal(f.call(30602, { type: 2, num_type: 1 }).res, 1);
  f.at('2026-10-25T12:00:00+08:00'); assert.equal(f.call(30602, { type: 1, num_type: 1 }).res, 0);
  f.at('2026-10-26T00:00:00+08:00'); assert.equal(f.call(12390).stat_list.find((s: any) => s.type === 6).today_num, 1);
});
