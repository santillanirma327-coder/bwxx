import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
import { HangupModule, getHangup } from '../src/game/modules/hangup.ts';
import { vipOnhookHours, vipOnhookMinutes, vipOnhookRate } from '../src/game/services/vip.ts';
import { RES_ATTR } from '../src/game/services/attrs.ts';
import { getRes } from '../src/game/services/wallet.ts';

/**
 * ★★★ 2026-10-29 **挂机时长上限与收益倍率都按 VIP 算**的回归测试。
 *
 * ## 报障（用户截图：征战界面倒计时 `12:00`）
 * > 「这个挂机时间怎么又变回 12 了，**大将军的不是 34 小时吗**」
 *
 * ## 根因
 * `hangup.ts` 写死 `MAX_MINUTE = 720`（12 小时），**完全没接 VIP**；
 * 收益也**没乘 VIP 倍率** ✗
 *
 * 官方 `vip_data#2.type = onhook_duration`（**绝对值**，不是加成值）：
 * ```
 * VIP 0 → 12 小时    VIP 4 → 17 小时    VIP 5 → 18 小时
 * VIP10 → 28 小时    VIP13 → 34 小时（= 大将军）
 * ```
 * 收益倍率 `onhook_exp_pro / onhook_coin_pro / onhook_hero_exp_pro` 是**万分比**：
 * ```
 * VIP 0 → ×1.0      VIP 4 → ×1.1      VIP13 → ×2.0
 * ```
 */

const NOW = 1_800_000_000;

function fixture(vipLev: number) {
  const db = new Db(':memory:');
  const repo = new Repo(db);
  const data = new GameData('data/config');
  const account = repo.findOrCreateAccount({ account: `hangup-vip-${vipLev}`, zoneId: 1 });
  const player = new Player(
    repo,
    repo.createRole({
      accountId: account.id, zoneId: 1, name: `HV${vipLev}`, career: 0, sex: 1, realm: 0, lev: 200, gold: 0,
    }),
  );
  player.row.vip_lev = vipLev;

  const packets: { cmd: number; data: any }[] = [];
  const session: any = { player, world: null, send: (cmd: number, d: any) => packets.push({ cmd, data: d }) };
  const world: any = {
    deps: { ...WORLD_DEPS(data), repo },
    now: () => NOW,
    log: { info() {}, warn() {}, error() {} },
    getOnline: () => undefined,
    invalidateRank: () => {},
    createPlayer: () => player,
    notifyRoleProfileChanged: () => {},
    queuePresence: () => {},
    pendingLogoutAt: () => 0,
    broadcast: () => {},
    forEachOnline: () => {},
  };
  session.world = world;
  player.world = world;

  const handlers = new Map<number, (ctx: any) => void>();
  new HangupModule().register({ on: (c: number, h: any) => handlers.set(Number(c), h) } as never);

  const call = (cmd: number, data: Record<string, unknown> = {}) => {
    packets.length = 0;
    handlers.get(cmd)!({ world, session, cmd, data, reply: () => {} });
    return packets.find((p) => p.cmd === cmd)?.data;
  };
  return { db, repo, data, player, world, session, packets, call, handlers };
}

/* ---------------- 配置口径 ---------------- */

test('onhook duration comes from vip_data, not a hardcoded 720', () => {
  const data = new GameData('data/config');
  assert.equal(vipOnhookMinutes(data, 0), 720, 'VIP0 = 12 小时');
  assert.equal(vipOnhookHours(data, 4), 17, 'VIP4 = 17 小时');
  assert.equal(vipOnhookHours(data, 5), 18, 'VIP5 = 18 小时');
  assert.equal(vipOnhookHours(data, 10), 28, 'VIP10 = 28 小时');
  assert.equal(vipOnhookMinutes(data, 13), 2040, 'VIP13 = 34 小时（大将军）');
  assert.ok(vipOnhookMinutes(data, 13) > 720, 'VIP13 必须**高于**旧的写死值 720');
});

test('onhook reward rates are per-mille bonuses from vip_data', () => {
  const data = new GameData('data/config');
  assert.equal(vipOnhookRate(data, 0, 'onhook_exp_pro'), 1, 'VIP0 无加成 = ×1.0');
  assert.equal(vipOnhookRate(data, 4, 'onhook_exp_pro'), 1.1, 'VIP4 = ×1.1');
  assert.equal(vipOnhookRate(data, 13, 'onhook_exp_pro'), 2, 'VIP13 = ×2.0');
  assert.equal(vipOnhookRate(data, 13, 'onhook_coin_pro'), 2, '铜钱同理');
  assert.equal(vipOnhookRate(data, 13, 'onhook_hero_exp_pro'), 2, '武将经验同理');
});

/* ---------------- 下发口径 ---------------- */

test('R14101.max_minute reflects the player VIP (34h for VIP13)', () => {
  for (const [vip, expect] of [[0, 720], [5, 1080], [13, 2040]] as const) {
    const f = fixture(vip);
    try {
      const reply = f.call(14101);
      assert.ok(reply, '14101 必须有回包');
      assert.equal(reply.max_minute, expect, `VIP${vip} 的 max_minute 应为 ${expect} 分钟`);
    } finally {
      f.db.close();
    }
  }
});

/* ---------------- 结算口径 ---------------- */

test('a VIP13 player is credited for more than 12 hours of idling', () => {
  const f = fixture(13);
  try {
    /** 让 `last_time` 退回到 30 小时前（>12h 但 <34h） */
    const save = getHangup(f.player);
    save.last_time = NOW - 30 * 3600;
    f.player.markDirty('hangup');
    f.player.flush(true);

    const before = getRes(f.player, RES_ATTR.coin);
    const reply = f.call(14103);
    assert.ok(reply, '14103 必须有回包');
    assert.notEqual(reply.res, 0, `领取不该失败（msg="${reply.msg}"）`);

    const got = getRes(f.player, RES_ATTR.coin) - before;
    assert.ok(got > 0, '应当拿到铜钱');

    /** 同样 30 小时，VIP0 只能按 12 小时结算 ⇒ VIP13 的收益必须明显更高 */
    const f0 = fixture(0);
    try {
      const s0 = getHangup(f0.player);
      s0.last_time = NOW - 30 * 3600;
      f0.player.markDirty('hangup');
      f0.player.flush(true);
      const b0 = getRes(f0.player, RES_ATTR.coin);
      f0.call(14103);
      const got0 = getRes(f0.player, RES_ATTR.coin) - b0;
      assert.ok(got > got0, `VIP13 收益(${got}) 必须高于 VIP0 的 12 小时封顶(${got0})`);
    } finally {
      f0.db.close();
    }
  } finally {
    f.db.close();
  }
});

test('the idle claim is capped by the VIP duration, not by a fixed 12 hours', () => {
  const f = fixture(13);
  try {
    /** 退回到 100 小时前（远超 34 小时）⇒ 应按 **34 小时** 封顶 */
    const save = getHangup(f.player);
    save.last_time = NOW - 100 * 3600;
    f.player.markDirty('hangup');
    f.player.flush(true);

    const before = getRes(f.player, RES_ATTR.coin);
    f.call(14103);
    const got100h = getRes(f.player, RES_ATTR.coin) - before;

    /** 再退回到 34 小时前 ⇒ 收益应当与 100 小时**相同**（都被 34 小时封顶） */
    const save2 = getHangup(f.player);
    save2.last_time = NOW - 34 * 3600;
    f.player.markDirty('hangup');
    f.player.flush(true);
    const before2 = getRes(f.player, RES_ATTR.coin);
    f.call(14103);
    const got34h = getRes(f.player, RES_ATTR.coin) - before2;

    assert.ok(got100h > 0 && got34h > 0, '两次都该有收益');
    assert.equal(got100h, got34h, '100 小时与 34 小时都应被 34 小时封顶，收益相同');
  } finally {
    f.db.close();
  }
});


test('VIP13 idle settlement pays exact capped double rewards and commits the shared claim timestamp', () => {
  const f = fixture(13);
  try {
    const s = getHangup(f.player); s.last_time = NOW - 100 * 3600; f.player.markDirty('hangup');
    const stage = f.data.record<any>('main_guard_data', 'stageData', s.cur_id)!;
    const before = getRes(f.player, RES_ATTR.coin); f.player.flush(true);
    assert.equal(f.call(14103).res, 1);
    const rewards = f.packets.find(p => p.cmd === 14106)!.data;
    assert.equal(rewards.res, 2040 * 60);
    for (const [id, pm] of [[1, stage.pm_role_exp], [4, stage.pm_coin], [13, stage.pm_hero_exp]])
      assert.equal(rewards.list.find((r: any) => r.base_id === id)?.num, Math.round(pm * 2040 * 2));
    assert.equal(getRes(f.player, RES_ATTR.coin) - before, Math.round(stage.pm_coin * 2040 * 2));
    assert.equal((f.repo.loadModule(f.player.rid, 'hangup', null) as any).last_time, NOW);
    assert.equal(f.call(14103).res, 0);
    assert.equal(f.packets.some(p => p.cmd === 14106), false);
  } finally { f.db.close(); }
});

test('VIP multiplier also applies once to the native 120 minute quick battle reward', () => {
  const f = fixture(13);
  try {
    const stage = f.data.record<any>('main_guard_data', 'stageData', getHangup(f.player).cur_id)!;
    const before = getRes(f.player, RES_ATTR.coin);
    assert.equal(f.call(14105).res, 1);
    const result = f.packets.find(p => p.cmd === 14106)!.data;
    assert.equal(result.type, 2); assert.equal(result.res, 120 * 60);
    assert.equal(getRes(f.player, RES_ATTR.coin) - before, Math.round(stage.pm_coin * 120 * 2));
    assert.equal(getHangup(f.player).free_used, 1);
  } finally { f.db.close(); }
});

test('VIP settlement failure rolls back boosted assets and timestamp without success notifications', () => {
  const f = fixture(13), original = f.repo.saveModule.bind(f.repo);
  try {
    const s = getHangup(f.player); s.last_time = NOW - 100 * 3600; f.player.markDirty('hangup');
    getRes(f.player, RES_ATTR.coin); f.player.flush(true);
    const before = structuredClone({ row: f.player.row, hangup: f.repo.loadModule(f.player.rid, 'hangup', null), wallet: f.repo.loadModule(f.player.rid, 'wallet', null) });
    f.repo.saveModule = (rid, key, value) => { original(rid, key, value); if (key === 'hangup') throw Error('injected partial write'); };
    assert.equal(f.call(14103).res, 0);
    assert.deepEqual(structuredClone(f.player.row), before.row);
    assert.deepEqual(getHangup(f.player), before.hangup);
    assert.deepEqual(f.repo.loadModule(f.player.rid, 'wallet', null), before.wallet);
    assert.deepEqual(f.repo.loadModule(f.player.rid, 'hangup', null), before.hangup);
    assert.equal(f.packets.some(p => [14106, 12011, 12075].includes(p.cmd)), false);
    f.repo.saveModule = original;
    assert.equal(f.call(14103).res, 1);
  } finally { f.repo.saveModule = original; f.db.close(); }
});
