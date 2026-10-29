import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
import { ArenaModule, arenaWeekCount, currentArenaWeek, getArenaSave } from '../src/game/modules/arena.ts';

/**
 * ★★★ 2026-10-29 **擂台（142xx）按「7 天一个赛季」**的回归测试。
 *
 * ## 依据（客户端，不是猜的）
 * `main.beautified.js:38951` 帮助文案：
 * > 「2、每天有 **3** 次免费挑战机会… 3、每 **7天** 为一个赛季，每个赛季第7天…」
 *
 * `:3546` `upChnlgeNums()` 把服务端 `total_count` 显示成「**本周**挑战：N 次」，
 * 并与 `arena_data#targetreward` 的 7 个宝箱档位（**10/20/35/50/70/90/120 次**）配套。
 *
 * ## 修前的三个 bug（都在同一处）
 * 1. `total_count` 发的是**终身累计**（每战 +1，永不清零）
 *    ⇒ 老玩家一进擂台 7 个宝箱全"可领取"，领完**永远不再刷新** ✗
 * 2. `end_time: 0` ⇒ 客户端算 `end_time - now` 为负 ⇒ 「剩余时间」恒显示 `00:00:00` ✗
 * 3. 领取记录存在 `claimed_targets` 且永不重置 ⇒ 赛季制下应**按周重置** ✗
 */

const NOW = 1_800_000_000; // 2027-01-15 附近

function fixture(arenaSave?: Record<string, unknown>) {
  const db = new Db(':memory:');
  const repo = new Repo(db);
  const data = new GameData('data/config');
  const account = repo.findOrCreateAccount({ account: 'arena-season', zoneId: 1 });
  const player = new Player(
    repo,
    repo.createRole({
      accountId: account.id, zoneId: 1, name: 'ArenaSeason', career: 0, sex: 1, realm: 0, lev: 200, gold: 0,
    }),
  );
  const packets: { cmd: number; data: any }[] = [];
  const session: any = { player, world: null, send: (cmd: number, d: any) => packets.push({ cmd, data: d }) };
  const world: any = {
    deps: { ...WORLD_DEPS(data), repo },
    now: () => NOW,
    log: { info() {}, warn() {}, error() {} },
    getOnline: () => undefined,
    rankEntries: () => [],
    createPlayer: () => player,
    notifyRoleProfileChanged: () => {},
    queuePresence: () => {},
    pendingLogoutAt: () => 0,
    broadcast: () => {},
    forEachOnline: () => {},
  };
  session.world = world;
  player.world = world;

  player.set('arena', {
    point: 1000, free_count: 3, buy_count: 0, seed: 1, logs: [], day: '2027-01-15',
    ...(arenaSave ?? {}),
  });

  const handlers = new Map<number, (ctx: any) => void>();
  new ArenaModule().register({ on: (c: number, h: any) => handlers.set(Number(c), h) } as never);
  const call = (cmd: number, data: Record<string, unknown> = {}) => {
    packets.length = 0;
    handlers.get(cmd)!({ world, session, cmd, data, reply: () => {} });
    return packets.find((p) => p.cmd === cmd)?.data;
  };
  return { db, repo, data, player, world, session, packets, call, handlers };
}

/* ---------------- ① 赛季标识 ---------------- */

test('season key is a Monday-based ISO week label', () => {
  const wk = currentArenaWeek(NOW);
  assert.match(wk, /^\d{4}-W\d{2}$/, `周标识格式应为 YYYY-Www，实际 ${wk}`);
});

/* ---------------- ② end_time 不再是 0 ---------------- */

test('R14201.end_time is a real season end, not 0', () => {
  const f = fixture();
  try {
    const reply = f.call(14201);
    assert.ok(reply, '14201 必须有回包');
    const end = Number(reply.end_time);
    assert.ok(end > NOW, `end_time 必须晚于当前时间（否则剩余时间恒为 0），实际 ${end}`);
    /** 一个赛季 = 7 天 ⇒ 剩余时间不超过 7 天 */
    assert.ok(end - NOW <= 7 * 86400 + 60, `剩余时间不该超过 7 天，实际 ${(end - NOW) / 86400} 天`);
  } finally {
    f.db.close();
  }
});

/* ---------------- ③ total_count = 本周次数 ---------------- */

test('R14201.total_count reports the weekly count, not a lifetime total', () => {
  /** 老存档：total_count 终身 200 次，但本周只打了 3 次 */
  const f = fixture({ total_count: 200, weekCount: 3, weekKey: currentArenaWeek(NOW) });
  try {
    const reply = f.call(14201);
    assert.equal(Number(reply.total_count), 3, '「本周挑战」应显示本周 3 次，而不是终身 200 次');
  } finally {
    f.db.close();
  }
});

/* ---------------- ④ 宝箱档位按本周次数判定 ---------------- */

test('box statuses follow the weekly count so they reset every season', () => {
  /** 本周打了 20 次 ⇒ 10/20 可领，35 起未达成 */
  const f = fixture({ total_count: 500, weekCount: 20, weekKey: currentArenaWeek(NOW) });
  try {
    const reply = f.call(14201);
    const awards = (reply.target_awards ?? []) as { num: number; status: number }[];
    assert.ok(awards.length > 0, '应有宝箱档位');
    const byNum = new Map(awards.map((a) => [Number(a.num), Number(a.status)]));
    assert.equal(byNum.get(10), 2, '10 次档应"可领"(2)');
    assert.equal(byNum.get(20), 2, '20 次档应"可领"(2)');
    assert.equal(byNum.get(35), 0, '35 次档应"未达成"(0) —— 不能因为终身 500 次就全开');
  } finally {
    f.db.close();
  }
});

/* ---------------- ⑤ 领奖后记在赛季里，跨周可再领 ---------------- */

test('claimed boxes are remembered per season and reset when the week rolls over', () => {
  const f = fixture({ weekCount: 20, weekKey: currentArenaWeek(NOW) });
  try {
    /** 领 10 次档 */
    const got = f.call(14205, { num: 10 });
    assert.ok(got, '14205 必须有回包');
    assert.notEqual(Number(got.res), 0, `领取应成功（msg="${got.msg}"）`);

    /** 同一赛季内不能重复领 */
    const again = f.call(14205, { num: 10 });
    assert.equal(Number(again.res), 0, '同一赛季内不该能重复领');

    const save = getArenaSave(f.player);
    assert.ok(save.targetTaken?.includes(10), '应记在 targetTaken（赛季内已领）');

    /** 模拟跨周：把 weekKey 改成上一周 ⇒ 计数与已领档位都应重置 */
    save.weekKey = '2000-W01';
    f.player.markDirty('arena');
    f.player.flush(true);
    const week = arenaWeekCount(f.player, getArenaSave(f.player), NOW);
    assert.equal(week, 0, '跨周后本周次数应清零');
    assert.deepEqual(getArenaSave(f.player).targetTaken, [], '跨周后已领档位应清空');

    /** 新的一周再打满 10 次 ⇒ 10 次档又能领 */
    const s2 = getArenaSave(f.player);
    s2.weekCount = 10;
    f.player.markDirty('arena');
    f.player.flush(true);
    const claim = f.call(14205, { num: 10 });
    assert.notEqual(Number(claim.res), 0, '新赛季应能再次领取同一档位');
  } finally {
    f.db.close();
  }
});

/* ---------------- ⑥ 未达成时不能领 ---------------- */

test('a box cannot be claimed before the weekly count reaches it', () => {
  const f = fixture({ weekCount: 5, weekKey: currentArenaWeek(NOW) });
  try {
    const reply = f.call(14205, { num: 10 });
    assert.ok(reply, '14205 必须有回包');
    assert.equal(Number(reply.res), 0, '本周只打了 5 次，10 次档不该能领');
  } finally {
    f.db.close();
  }
});

test('legacy migration preserves claimed boxes and only grants an unclaimed tier once after reload', () => {
  const f = fixture({ total_count: 20, claimed_targets: [10], targetTaken: [10] });
  try {
    const info = f.call(14201);
    assert.equal(info.target_awards.find((a: any) => a.num === 10).status, 1);
    assert.equal(f.call(14205, { num: 10 }).res, 0);
    assert.equal(f.call(14205, { num: 20 }).res, 1);
    const loaded = new Player(f.repo, f.repo.getRole(f.player.rid)!);
    assert.deepEqual(getArenaSave(loaded).targetTaken, [10, 20]);
    assert.deepEqual(getArenaSave(loaded).claimed_targets, [10]);
  } finally { f.db.close(); }
});

test('legacy claimed_targets without any new fields remains claimed during first migration', () => {
  const f = fixture({ total_count: 20, claimed_targets: [10] });
  try {
    const info = f.call(14201);
    assert.equal(info.target_awards.find((a: any) => a.num === 10).status, 1);
    assert.equal(f.call(14205, { num: 10 }).res, 0);
  } finally { f.db.close(); }
});

test('weekly countdown and reset share Monday Shanghai midnight across host time zones', () => {
  const original = process.env.TZ;
  try {
    for (const zone of ['UTC', 'America/New_York', 'Asia/Shanghai']) {
      process.env.TZ = zone;
      const f = fixture({ total_count: 500, claimed_targets: [10] });
      try {
        let now = Date.parse('2026-10-29T23:59:59+08:00') / 1000;
        f.world.now = () => now;
        const end = Date.parse('2026-11-02T00:00:00+08:00') / 1000;
        assert.equal(f.call(14201).end_time, end, zone);
        now = Date.parse('2026-11-01T23:59:59+08:00') / 1000;
        assert.equal(f.call(14201).total_count, 500);
        assert.equal(f.call(14201).end_time, end);
        now += 1;
        const next = f.call(14201);
        assert.equal(next.total_count, 0);
        assert.equal(next.end_time, end + 7 * 86400);
        assert.ok(next.target_awards.every((a: any) => a.status === 0));
        assert.equal(f.call(14205, { num: 10 }).res, 0);
      } finally { f.db.close(); }
    }
  } finally { if (original === undefined) delete process.env.TZ; else process.env.TZ = original; }
});

test('weekly labels use the ISO week year and remain stable across Shanghai New Year', () => {
  const original = process.env.TZ;
  try {
    for (const zone of ['UTC', 'America/New_York', 'Asia/Shanghai']) {
      process.env.TZ = zone;
      for (const value of ['2026-12-31T23:59:59+08:00', '2027-01-01T00:00:00+08:00', '2027-01-03T23:59:59+08:00']) {
        assert.equal(currentArenaWeek(Date.parse(value) / 1000), '2026-W53');
      }
      assert.equal(currentArenaWeek(Date.parse('2027-01-04T00:00:00+08:00') / 1000), '2027-W01');
    }
  } finally { if (original === undefined) delete process.env.TZ; else process.env.TZ = original; }
});

test('damaged weekly count cannot bypass all reward thresholds through NaN comparisons', () => {
  const f = fixture({ weekCount: 'bad', weekKey: currentArenaWeek(NOW) });
  try { assert.equal(f.call(14205, { num: 120 }).res, 0); }
  finally { f.db.close(); }
});

test('daily free attempts reset at Shanghai midnight even on a UTC host without resetting the weekly boxes', () => {
  const original = process.env.TZ;
  process.env.TZ = 'UTC';
  const f = fixture({ total_count: 20, claimed_targets: [10], free_count: 0, day: '2026-10-29' });
  try {
    let now = Date.parse('2026-10-29T23:59:59+08:00') / 1000;
    f.world.now = () => now;
    assert.equal(f.call(14201).free_count, 0);
    now += 1;
    const next = f.call(14201);
    assert.equal(next.free_count, 3);
    assert.equal(next.total_count, 20);
    assert.equal(next.target_awards.find((a: any) => a.num === 10).status, 1);
    getArenaSave(f.player).free_count = 1;
    now += 8 * 3600;
    assert.equal(f.call(14201).free_count, 1);
  } finally { f.db.close(); if (original === undefined) delete process.env.TZ; else process.env.TZ = original; }
});
