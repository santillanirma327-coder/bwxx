import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { YanshanModule, getYanshanSave, ysyjRankOf, type YanshanRound } from '../src/game/modules/yanshan.ts';
import { nextYanshanReset } from '../src/game/services/yanshanRules.ts';
import { createHero } from '../src/game/modules/hero.ts';
import { countItem } from '../src/game/services/item.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';

const data = new GameData('data/config'), monday = Date.parse('2026-10-26T00:00:00+08:00') / 1000, week = 604800;
const blank = (): YanshanRound => ({ cond: {}, stars: {}, passed: {}, firstGot: {}, starClaimed: [], passClaimed: 0 });
function fixture(t: TestContext, difficulty = 0, complete = false, seed?: (save: ReturnType<typeof getYanshanSave>) => void) {
  const db = new Db(':memory:'), repo = new Repo(db); t.after(() => db.close());
  const a = repo.findOrCreateAccount({ account: 'ys-cycle', zoneId: 1 });
  const p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: 'Cycle', lev: 220, career: 0, sex: 1, realm: 0, gold: 0 }));
  const round = blank();
  if (complete) for (let b = 1; b <= 10; b++) { round.cond[b] = [1, 1, 1]; round.stars[b] = 3; round.passed[b] = 1; round.firstGot[b] = 1; }
  if (complete) { round.starClaimed = [10, 20, 30]; round.passClaimed = 1; }
  const s = getYanshanSave(p); s.difficulty = difficulty; s.opened = 1; s.nextReset = monday;
  s.rounds[difficulty] = round; s.perfect = complete ? 1 : 0;
  const bases = [105090, 105100, 105110, 105120, 105060, 105070, 205090, 205100, 205110, 205120, 205060, 205070];
  p.set('hero', { heroes: bases.map((id, i) => createHero(id, i + 1, 220, 9)), next_id: 13, max_num: 200, buy_count: 0 });
  s.teams = [48, 49].map((type, i) => ({ type, pos_list: [1, 2, 3, 4, 5, 6].map(pos => ({ pos, id: pos + i * 6 })) }));
  seed?.(s); p.markDirty('yanshan'); assert.ok(p.flush(true));
  const handlers = new Map<number, any>(), packets: any[] = [];
  let now = monday - 1, invalidations = 0;
  const world: any = { deps: { ...WORLD_DEPS(data), repo }, now: () => now, log: { info() {}, error() {} }, invalidateRank() { invalidations++; } };
  const session: any = { player: p, send: (cmd: number, value: any) => packets.push({ cmd, data: structuredClone(value) }) };
  new YanshanModule().register({ on: (cmd, h) => handlers.set(cmd, h) });
  const call = (cmd = 11330, args: any = {}) => { packets.length = 0; handlers.get(cmd)({ cmd, data: args, session, world }); return packets.findLast(p => p.cmd === cmd)?.data; };
  return { p, repo, world, call, packets, now: (value: number) => { now = value; }, cold: () => new Player(repo, repo.getRole(p.rid)!), invalidations: () => invalidations };
}

test('local reset is exactly Monday Shanghai midnight, with strict next boundary and valid clock', () => {
  assert.equal(nextYanshanReset(monday - 1), monday); assert.equal(nextYanshanReset(monday), monday + week);
  assert.equal(nextYanshanReset(monday + 9 * week + 123), monday + 10 * week);
  for (const now of [-1, NaN, Infinity, 1.5, Number.MAX_SAFE_INTEGER]) assert.throws(() => nextYanshanReset(now));
});

test('legacy panel migrates next reset durably without clearing its progress or pending rewards', t => {
  const f = fixture(t, 0, true, s => {delete s.nextReset; s.rounds['0'].starClaimed = [10, 20];}), s = getYanshanSave(f.p);
  const before = structuredClone(s); const r = f.call(); assert.equal(r.reset_time, monday); assert.equal(r.all_stars, 30); assert.equal(r.is_reset, 0);
  assert.deepEqual(getYanshanSave(f.cold()), { ...before, nextReset: monday });
});

test('lower perfect tier advances once after all claims, preserving old records and scheduled boundary', t => {
  const f = fixture(t, 0, true), before = structuredClone(getYanshanSave(f.p));
  const r = f.call(); assert.equal(r.difficulty, 1); assert.equal(r.all_stars, 0); assert.equal(r.is_reset, 1); assert.equal(r.notice_type, 2);
  const s = getYanshanSave(f.cold()); assert.deepEqual(s.rounds['0'], before.rounds['0']); assert.deepEqual(s.teams, before.teams); assert.equal(s.nextReset, monday);
  assert.equal(f.call().is_reset, 0); assert.equal(f.call().difficulty, 1);
});

test('highest perfect tier cannot restart or farm rewards before the weekly boundary, including old cleared flag', t => {
  const f = fixture(t, 29, true); getYanshanSave(f.p).perfect = 0; f.p.markDirty('yanshan'); f.p.flush(true);
  for (let i = 0; i < 3; i++) { const r = f.call(); assert.equal(r.difficulty, 29); assert.equal(r.all_stars, 30); assert.equal(r.is_reset, 0); }
  for (const star of [10, 20, 30, 9999]) assert.equal(f.call(11336, { star }).res, 0);
  assert.equal(countItem(f.cold(), 1000140), 0); assert.equal(countItem(f.cold(), 1000141), 0);
});

test('highest perfect tier really starts an empty durable round at the boundary exactly once', t => {
  const f = fixture(t, 29, true), before = structuredClone(getYanshanSave(f.p)); getYanshanSave(f.p).perfect = 0;
  f.now(monday); const r = f.call(); assert.equal(r.difficulty, 29); assert.equal(r.all_stars, 0); assert.equal(r.pass_barriers, 0);
  assert.equal(r.is_reset, 1); assert.equal(r.notice_type, 4); assert.equal(r.reset_time, monday + week);
  const s = getYanshanSave(f.cold()); assert.deepEqual(s.rounds['29'], blank()); assert.deepEqual(s.teams, before.teams); assert.equal(s.perfect, 0);
  assert.equal(f.call().is_reset, 0); assert.equal(f.call().all_stars, 0); assert.equal(countItem(f.cold(), 1000140), 0);
});

test('incomplete tier resets in place, retaining teams, other tier history and inventory', t => {
  const f = fixture(t, 3), s = getYanshanSave(f.p); s.rounds['3'].stars['1'] = 3; s.rounds['3'].firstGot['1'] = 1; s.rounds['0'] = blank();
  const teams = structuredClone(s.teams); f.p.markDirty('yanshan'); f.p.flush(true); f.now(monday);
  const r = f.call(); assert.equal(r.difficulty, 3); assert.equal(r.notice_type, 3); assert.equal(r.all_stars, 0); assert.equal(r.is_reset, 1);
  const cold = getYanshanSave(f.cold()); assert.deepEqual(cold.rounds['3'], blank()); assert.deepEqual(cold.rounds['0'], blank()); assert.deepEqual(cold.teams, teams);
});

for (const pending of [10, 20, 30, 9999]) test(`overdue pending reward ${pending} remains claimable once before highest-tier reset`, t => {
  const f = fixture(t, 29, true, s => {
    if (pending === 9999) s.rounds['29'].passClaimed = 0; else s.rounds['29'].starClaimed = s.rounds['29'].starClaimed.filter(v => v !== pending);
  }), s = getYanshanSave(f.p); f.now(monday + 1);
  const before = structuredClone(s); let r = f.call(); assert.equal(r.is_reset, 0); assert.equal(r.all_stars, 30); assert.equal(r.reset_time, monday);
  assert.deepEqual(getYanshanSave(f.cold()), before); assert.equal(f.call(11336, { star: pending }).res, 1);
  assert.equal(f.call(11336, { star: pending }).res, 0); r = f.call(); assert.equal(r.is_reset, 1); assert.equal(r.notice_type, 4); assert.equal(r.all_stars, 0);
  assert.ok(countItem(f.cold(), pending === 9999 ? 1000141 : 1000140) > 0);
});

test('partial weekly save rolls back reset, next boundary and notifications and can retry once', t => {
  const f = fixture(t, 29, true), before = structuredClone(getYanshanSave(f.p)), write = f.repo.saveModule.bind(f.repo);
  f.now(monday); f.repo.saveModule = (...args) => { write(...args); throw Error('partial weekly save'); };
  assert.equal(f.call(), undefined); assert.deepEqual(f.packets, []); assert.equal(f.invalidations(), 0);
  assert.deepEqual(getYanshanSave(f.p), before); assert.deepEqual(getYanshanSave(f.cold()), before);
  f.repo.saveModule = write; assert.equal(f.call().is_reset, 1); assert.equal(f.call().is_reset, 0); assert.equal(getYanshanSave(f.cold()).nextReset, monday + week);
});

test('missed weeks skip to a future boundary; backwards clock and repeated login cannot reset twice', t => {
  const f = fixture(t, 29, true); f.now(monday + 8 * week + 10); assert.equal(f.call().reset_time, monday + 9 * week);
  const before = structuredClone(getYanshanSave(f.cold())); f.now(monday - 100);
  assert.equal(f.call().is_reset, 0); assert.deepEqual(getYanshanSave(f.cold()), before);
  assert.equal(countItem(f.cold(), 1000140), 0); assert.equal(countItem(f.cold(), 1000141), 0);
});

test('overdue leaderboard read leaves the pending highest tier intact until a panel transaction', t => {
  const f = fixture(t, 29, true); f.now(monday); const p = f.cold(), before = f.repo.loadModule(p.rid, 'yanshan', null);
  assert.deepEqual(ysyjRankOf(p, data), { difficulty: 29, stars: 30 }); assert.equal(p.dirtyCount, 0);
  assert.deepEqual(f.repo.loadModule(p.rid, 'yanshan', null), before); assert.equal(f.call().all_stars, 0);
});

test('a real weekly-repeat first clear rewards once and survives a cold reload without farming replays', t => {
  const f = fixture(t), s = getYanshanSave(f.p); s.rounds['0'].stars['1'] = 3; s.rounds['0'].firstGot['1'] = 1;
  f.p.markDirty('yanshan'); f.p.flush(true); f.now(monday); assert.equal(f.call().is_reset, 1);
  assert.equal(f.call(11331, { barriers_id: 1 }).is_all_win, 1); assert.equal(countItem(f.cold(), 1000140), 600);
  assert.deepEqual(f.call(11331, { barriers_id: 1 }).award, []); assert.equal(countItem(f.cold(), 1000140), 600);
  assert.equal(f.call().is_reset, 0); assert.ok(f.call().all_stars > 0);
  assert.equal(f.call().all_stars, getYanshanSave(f.cold()).rounds['0'].stars['1']);
});
