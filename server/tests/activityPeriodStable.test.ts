import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
import { ActivityCommonModule } from '../src/game/modules/activity/common.ts';
import { periodEndTs } from '../src/game/services/time.ts';

/**
 * ★★★ 2026-10-29 **常开活动的起止时间必须"对齐整周期"**的回归测试。
 *
 * ## 症状
 * 服务端用 `now + ACT_OPEN_SECONDS`（现算）时，**每次请求**都得到"从现在起 30 天"
 * ⇒ 客户端那行**倒计时永远不动**（进度条也永远停在起点）✗
 * `start_time: now - 86400` 同理，会让开始时间跟着 `now` 漂移。
 *
 * ## 修法
 * 用 `services/time.ts: periodEndTs(days, now)` 取**当前周期的结束时刻**，
 * 它在同一周期内是**常量** ⇒ 倒计时正常走 ✓
 *
 * 本测试的核心断言：**同一周期内换 `now`，下发的 start/end 必须完全不变**。
 */

/** 2027-01-15 16:00 北京时间（周期中段） */
const T1 = 1_800_000_000;
const T2 = T1 + 3600; // 同一周期内、1 小时之后
const T3 = T1 + 86400; // 下一天（仍是同一个 30 天周期）

function fixture(now: number) {
  const db = new Db(':memory:');
  const repo = new Repo(db);
  const data = new GameData('data/config');
  const account = repo.findOrCreateAccount({ account: `act-period-${now}`, zoneId: 1 });
  const player = new Player(
    repo,
    repo.createRole({
      accountId: account.id, zoneId: 1, name: 'ActPeriod', career: 0, sex: 1, realm: 0, lev: 200, gold: 0,
    }),
  );
  const packets: { cmd: number; data: any }[] = [];
  const session: any = { player, world: null, send: (cmd: number, d: any) => packets.push({ cmd, data: d }) };
  const world: any = {
    deps: { ...WORLD_DEPS(data), repo },
    now: () => now,
    log: { info() {}, warn() {}, error() {} },
    getOnline: () => undefined,
    createPlayer: () => player,
    broadcast: () => {},
    forEachOnline: () => {},
  };
  session.world = world;
  player.world = world;
  const handlers = new Map<number, (ctx: any) => void>();
  new ActivityCommonModule().register({ on: (c: number, h: any) => handlers.set(Number(c), h) } as never);
  const call = (cmd: number, data: Record<string, unknown> = {}) => {
    packets.length = 0;
    handlers.get(cmd)!({ world, session, cmd, data, reply: () => {} });
    return packets.find((p) => p.cmd === cmd)?.data;
  };
  return { db, repo, data, player, world, session, packets, call };
}

/** 从 R19002 的 activity_list 里取某个活动的 start/end */
function termOf(reply: any, activityId: number): { start: number; end: number } {
  const list = (reply?.activity_list ?? []) as { activity_id: number; start_time: number; end_time: number }[];
  const hit = list.find((a) => Number(a.activity_id) === activityId);
  assert.ok(hit, `activity_list 里应有 activity_id=${activityId}`);
  return { start: Number(hit!.start_time), end: Number(hit!.end_time) };
}

test('常开活动(R19002)的起止时间在同一周期内是常量 —— 倒计时才会走', () => {
  const a = fixture(T1);
  const b = fixture(T2);
  try {
    const t1 = termOf(a.call(19002), 2);
    const t2 = termOf(b.call(19002), 2);
    assert.equal(t2.start, t1.start, `start_time 不该随 now 漂移（${t1.start} vs ${t2.start}）`);
    assert.equal(t2.end, t1.end, `end_time 不该随 now 漂移（${t1.end} vs ${t2.end}）—— 否则倒计时永远不动`);
    assert.ok(t1.end > T1, 'end_time 必须在未来');
  } finally {
    a.db.close();
    b.db.close();
  }
});

test('常开活动的 end_time 对齐 periodEndTs(ACT_OPEN_DAYS)', () => {
  const f = fixture(T1);
  try {
    const t = termOf(f.call(19002), 2);
    assert.equal(t.end, periodEndTs(30, T1), 'end_time 应等于 30 天周期的结束时刻');
    assert.equal(t.start, periodEndTs(30, T1) - 30 * 86400, 'start_time 应是该周期的起点');
  } finally {
    f.db.close();
  }
});

test('累计消费(R19329)与升级有礼(R19011)的 end_time 同样对齐整周期', () => {
  const a = fixture(T1);
  const b = fixture(T2);
  try {
    assert.equal(
      Number(b.call(19329).end_time),
      Number(a.call(19329).end_time),
      'R19329.end_time 不该随 now 漂移',
    );
    assert.equal(
      Number(b.call(19011).end_time),
      Number(a.call(19011).end_time),
      'R19011.end_time 不该随 now 漂移',
    );
    assert.equal(Number(a.call(19329).end_time), periodEndTs(30, T1));
  } finally {
    a.db.close();
    b.db.close();
  }
});

test('周末礼包(R31501)按 1 天周期对齐', () => {
  const a = fixture(T1);
  const b = fixture(T2);
  try {
    const x = a.call(31501);
    const y = b.call(31501);
    assert.equal(Number(y.end_time), Number(x.end_time), 'R31501.end_time 不该随 now 漂移');
    assert.equal(Number(x.end_time), periodEndTs(1, T1), '周末礼包应按 1 天周期对齐');
  } finally {
    a.db.close();
    b.db.close();
  }
});


test('weekend display start and end describe the same Shanghai calendar day', () => {
  const now = Date.parse('2026-10-29T23:59:59+08:00') / 1000;
  const f = fixture(now);
  try {
    const r = f.call(31501);
    assert.equal(r.start_time, Date.parse('2026-10-29T00:00:00+08:00') / 1000);
    assert.equal(r.end_time, Date.parse('2026-10-30T00:00:00+08:00') / 1000);
  } finally { f.db.close(); }
});

test('activity calendar stays on the Shanghai claim day under UTC and New York hosts', () => {
  const previous = process.env.TZ;
  try {
    for (const tz of ['UTC', 'America/New_York', 'Asia/Shanghai']) {
      process.env.TZ = tz;
      const f = fixture(Date.parse('2026-10-29T00:01:00+08:00') / 1000);
      try {
        assert.equal(f.call(31501).end_time, Date.parse('2026-10-30T00:00:00+08:00') / 1000, tz);
        assert.equal(f.call(19011).end_time, Date.parse('2026-11-04T00:00:00+08:00') / 1000, tz);
      } finally { f.db.close(); }
    }
  } finally { if (previous === undefined) delete process.env.TZ; else process.env.TZ = previous; }
});


test('a display-window boundary advances timestamps without reissuing permanent level rewards', () => {
  const end = Date.parse('2026-11-04T00:00:00+08:00') / 1000, f = fixture(end - 1);
  try {
    assert.equal(f.call(19012, { lev: 15 }).res, 1);
    assert.equal(f.call(19011).end_time, end);
    f.world.now = () => end;
    const next = termOf(f.call(19002), 2);
    assert.equal(next.start, end); assert.equal(next.end, end + 30 * 86400);
    assert.equal(f.call(19012, { lev: 15 }).res, 0);
    assert.deepEqual(f.repo.loadModule<any>(f.player.rid, 'activity', null).up_level, [15]);
  } finally { f.db.close(); }
});
