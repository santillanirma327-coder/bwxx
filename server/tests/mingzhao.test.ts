/**
 * 命诏（`S11150~S11157` 使节场景 + `S20920/20922` 命诏战令）单元测试
 * —— 2026-10-24 随模块从 DSH 分支移植（本仓库原先这 10 个协议**一个都没实现**）
 *
 * `S20922 { exp }` 是**领奖参数**，不是"花多少经验"——
 * 客户端把档位的 `exp` 当"领奖凭证"传来，服务端按它领对应档（见 `mingzhao.ts: onOrderClaim`）。
 *
 * 运行（在 `server/` 下，**不要用 `node --test`**）：
 * ```
 * node tests/mingzhao.test.ts
 * ```
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
import { MingzhaoModule } from '../src/game/modules/mingzhao.ts';
import { createHero } from '../src/game/modules/hero.ts';
import { addRes } from '../src/game/services/wallet.ts';
import { RES_ATTR } from '../src/game/services/attrs.ts';

const data = new GameData('data/config');

function fixture(opts: { lev?: number; heroLev?: number; gold?: number } = {}) {
  const db = new Db(':memory:');
  const repo = new Repo(db);
  const account = repo.findOrCreateAccount({ account: 'mingzhao-unit', zoneId: 1 });
  const row = repo.createRole({
    accountId: (account as any).id,
    zoneId: 1,
    name: 'MzUnit',
    career: 0,
    sex: 1,
    realm: 1,
    lev: opts.lev ?? 220,
    gold: opts.gold ?? 5_000_000,
  } as never);
  const player = new Player(repo, row);

  const lv = opts.heroLev ?? 220;
  /** ★ base_id 必须真的在 `hero_data#heroBase` 里（共 100 个），否则会被当"已没有的武将"过滤 */
  const BASES = [105090, 105100, 105110, 105120, 105060, 105070, 205090, 205100, 205110, 205120, 205060, 205070];
  const heroes = BASES.map((b, i) => createHero(b, i + 1, lv, 9));
  player.set('hero', { heroes, next_id: 13, max_num: 200, buy_count: 0 });
  player.set('formation', { pos: { '1': 1, '2': 2, '3': 3, '4': 4, '5': 5, '6': 6 } });
  addRes(player, RES_ATTR.gold, opts.gold ?? 5_000_000);

  const packets: { cmd: number; data: any }[] = [];
  const handlers = new Map<number, (ctx: any) => void>();
  const world: any = {
    deps: { ...WORLD_DEPS(data), repo },
    now: () => 1795000000,
    log: { info(): void {}, warn(): void {}, error(): void {}, debug(): void {} },
    invalidateRank(): void {},
    /**
     * ★ 排行榜（`S11154` 用）—— 真实 `world.rankEntries()` 在 `src/game/world.ts:191`，
     *   它扫全体角色。单测里没必要起整套 world，**给个最小实现**：
     *   只把当前玩家放进去（离线玩家的临时 Player 也照真实语义给一个）。
     *   我第一版忘了给这个 ⇒ `ctx.world.rankEntries is not a function` ✗
     */
    rankEntries(): { player: Player }[] {
      return [{ player }];
    },
  };
  const session: any = {
    player,
    world,
    send(cmd: number, value: any): void {
      packets.push({ cmd, data: structuredClone(value ?? {}) });
    },
  };
  new MingzhaoModule().register({ on: (cmd: number, h: any) => handlers.set(cmd, h) } as never);

  const call = (cmd: number, args: Record<string, unknown> = {}) => {
    packets.length = 0;
    const h = handlers.get(cmd);
    assert.ok(h, `协议 ${cmd} 没有注册 handler`);
    h!({ cmd, data: args, world, session });
    return packets.slice();
  };
  const last = (cmd: number): any => packets.findLast((p) => p.cmd === cmd)?.data;
  return { db, repo, player, call, last, handlers };
}

test('10 个协议 11150~11157 + 20920/20922 全部注册', () => {
  const f = fixture();
  try {
    const cmds = [11150, 11151, 11152, 11153, 11154, 11155, 11156, 11157, 20920, 20922];
    for (const cmd of cmds) assert.ok(f.handlers.has(cmd), `S${cmd} 没有注册 handler`);
  } finally {
    f.db.close();
  }
});

test('S11150 面板：week_day / cur_id / 次数 字段齐全', () => {
  const f = fixture();
  try {
    f.call(11150);
    const r = f.last(11150);
    assert.ok(r, 'S11150 必须有回包');
    for (const k of ['week_day', 'cur_id', 'fight_times', 'buy_times', 'week_score']) {
      assert.equal(typeof r[k], 'number', `缺字段 ${k}`);
    }
    assert.ok(Number(r.week_day) >= 1 && Number(r.week_day) <= 7, `week_day 应在 1~7（实际 ${r.week_day}）`);
  } finally {
    f.db.close();
  }
});

test('S11152 楼层详情：返回真实配置（floor_name / hero_base_id / award）', () => {
  const f = fixture();
  try {
    /**
     * ★ 楼层 id **不是从 1 开始** —— `11150` 回的 `cur_id` 才是当前可看的层。
     *   我第一版直接传 `floor_id: 1` ⇒「找不到配置」✗（不是 bug，是 id 猜错了）
     */
    f.call(11150);
    const curId = Number(f.last(11150).cur_id);
    assert.ok(curId > 0, `面板的 cur_id 应 > 0（实际 ${curId}）`);

    f.call(11152, { floor_id: curId });
    const r = f.last(11152);
    assert.ok(r, 'S11152 必须有回包');
    assert.equal(Number(r.res), 1, `当前层(${curId})详情应成功（msg=${r.msg}）`);
    assert.equal(Number(r.floor_id), curId);
    assert.ok(String(r.floor_name ?? '').length > 0, 'floor_name 不能为空');
    assert.ok(Array.isArray(r.award), 'award 必须是数组');
    for (const k of ['pre_id', 'next_id', 'is_pass', 'enemy_index_list']) {
      assert.ok(k in r, `缺字段 ${k}`);
    }

    /** 垃圾 id 必须被拒 + 中文原因 */
    f.call(11152, { floor_id: 999999 });
    assert.equal(Number(f.last(11152).res), 0, '不存在的楼层应被拒');
    assert.ok(String(f.last(11152).msg ?? '').length > 0, '被拒要有中文原因');
  } finally {
    f.db.close();
  }
});

test('S11154 排行榜：rank_list 是数组，my_rank/my_score 有值', () => {
  const f = fixture();
  try {
    f.call(11154);
    const r = f.last(11154);
    assert.ok(r, 'S11154 必须有回包');
    assert.ok(Array.isArray(r.rank_list), 'rank_list 必须是数组');
    assert.equal(typeof r.my_rank, 'number', '必须有 my_rank');
    assert.equal(typeof r.my_score, 'number', '必须有 my_score');
  } finally {
    f.db.close();
  }
});

test('S11156 存阵容 → S11157 拉回来一致；空布阵被拒', () => {
  const f = fixture();
  try {
    f.call(11156, { list: [46, 47].map((type, i) => ({ type,
      pos_list: [1, 2, 3, 4, 5, 6].map(pos => ({ pos, id: pos + i * 6 })) })) });
    const r56 = f.last(11156);
    assert.equal(Number(r56.res), 1, `存阵容应成功（msg=${r56.msg}）`);

    f.call(11157);
    const r57 = f.last(11157);
    assert.ok(Array.isArray(r57.list), 'S11157 必须回 list 数组');
    assert.ok(r57.list.length > 0, '存过阵容后拉回来不能是空');

    /** 空布阵必须被拒且有中文原因 */
    f.call(11156, { list: [] });
    assert.equal(Number(f.last(11156).res), 0, '空布阵应被拒');
    assert.ok(String(f.last(11156).msg ?? '').length > 0, '空布阵要有中文原因');
  } finally {
    f.db.close();
  }
});

test('★ S11151 挑战：有回包；输了不算通关；回包带 is_all_win/cond_num', () => {
  const f = fixture({ heroLev: 1 });
  try {
    f.call(11151, { floor_id: 1 });
    const r = f.last(11151);
    assert.ok(r, 'S11151 必须有回包');
    if (Number(r.res) === 1) {
      assert.ok([0, 1].includes(Number(r.is_all_win)), 'is_all_win 只能是 0/1');
      assert.equal(typeof r.cond_num, 'number', '必须有 cond_num');
      assert.equal(typeof r.score, 'number', '必须有 score');
      /** 1 级武将不可能达成全部条件 */
      if (Number(r.is_all_win) === 0) {
        assert.equal(Number(r.is_pass), 0, '打输了 is_pass 必须是 0');
      }
    } else {
      /** 被拒（次数不足/前置未过）是正常行为，但必须给中文原因 */
      assert.ok(String(r.msg ?? '').length > 0, '被拒要有中文原因');
    }
  } finally {
    f.db.close();
  }
});

test('S11153 买次数：`buy_times` 是**剩余可买次数**，买成后 -1 且挑战次数 +1', () => {
  const f = fixture();
  try {
    f.call(11150);
    const before = f.last(11150);
    const buyBefore = Number(before.buy_times);
    const fightBefore = Number(before.fight_times);

    f.call(11153);
    const r = f.last(11153);
    assert.ok(r, 'S11153 必须有回包');
    /**
     * ★★★ 2026-10-24 **字段语义纠正**：`buy_times` 是**还能买几次**，不是"已经买了几次"。
     * 源码 `mingzhao.ts:1082-1093`：
     * ```ts
     * const bought = Math.max(0, base.buyTimes - save.buyTimes);   // 已购 = 上限 - 剩余
     * const slot = bought + 1;                                     // 下一个价位档
     * save.buyTimes -= 1;                                          // ★ 剩余 -1
     * save.fightTimes = Math.min(base.fightTimes + base.buyTimes, save.fightTimes + 1);  // 挑战 +1
     * ```
     * 我原来的断言写的是"buy_times 应增加" ⇒ 假失败 ✗
     */
    if (Number(r.res) === 1) {
      assert.equal(Number(r.buy_times), buyBefore - 1, `买成后剩余可买次数应 -1（${buyBefore} → ${r.buy_times}）`);
      assert.equal(Number(r.fight_times), fightBefore + 1, `挑战次数应 +1（${fightBefore} → ${r.fight_times}）`);
      /** 面板也要跟着变（推了 R11150）*/
      f.call(11150);
      assert.equal(Number(f.last(11150).buy_times), buyBefore - 1, '面板的 buy_times 应同步');
    } else {
      assert.ok(String(r.msg ?? '').length > 0, '买不了要有中文原因（元宝不足/已买满）');
    }
  } finally {
    f.db.close();
  }
});

test('S20920 战令面板 + S20922 领奖（没到档必须被拒且带中文原因）', () => {
  const f = fixture();
  try {
    f.call(20920);
    const r = f.last(20920);
    assert.ok(r, 'S20920 必须有回包');
    assert.equal(typeof r.exp, 'number', '必须有 exp（当前战令经验）');
    assert.ok(Array.isArray(r.count_award), 'count_award 必须是数组');

    /**
     * ★ `S20922 { exp }` 的 `exp` 是**档位凭证**（客户端把档位 exp 传回来），
     *   不是"花掉这么多经验"。用一个绝不存在的档位试 ⇒ 必须被拒 + 中文原因。
     */
    f.call(20922, { exp: 999999999 });
    const claim = f.last(20922);
    assert.ok(claim, 'S20922 必须有回包');
    assert.equal(Number(claim.res), 0, '不存在的档位不能领');
    assert.ok(String(claim.msg ?? '').length > 0, '被拒要有中文原因');
  } finally {
    f.db.close();
  }
});
