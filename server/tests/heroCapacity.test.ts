import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
import { getHeroes, heroCapacity, initHeroCap } from '../src/game/modules/hero.ts';

/**
 * ★★★ 2026-10-29 **武将上限口径**的回归测试（从 DSH 分支合流过来）。
 *
 * ## 背景（用户实测截图：武将 `903/770`）
 * 本仓库原来把**存档里的 `max_num`** 直接当上限：
 * ```ts
 * max_num: save.max_num,                       // ← 老存档里是个**陈旧值**
 * if (save.heroes.length >= save.max_num) …    // ← 玩家"永远超上限"
 * ```
 * 而 `getHeroes()` 的工厂写死 `max_num: 100`、**完全没看 VIP** ✗
 * ⇒ 老存档 `max_num` 停在旧值（牧冬那份是 **770**），实际却有 **903** 个武将
 * ⇒ 显示 `903/770` ⇒ `addHero()` 直接 `return null` ⇒ **抽到新武将也拿不到** ✗
 *
 * ## 正确口径
 * ```
 * 上限 = VIP 基础容量（`vip_data#2.type='hero_bag_num'` 里 lev ≤ VIP 的最大值）
 *      + 已购买格子，其中 已购买 = max(buy_count * 5, max_num - 100)
 * ```
 * `max(buy_count * 5, max_num - 100)` 是**老存档兼容**：老档的 `max_num` 是 `100 + 已购`，
 * 两边取大 ⇒ **不会让玩家已买的格子缩水** ✓
 */

/** 牧冬真实存档的 hero 分片（原样抄自 `game.db`） */
const LEGACY_HERO = {
  next_id: 1155,
  max_num: 770,
  buy_count: 27,
  heroes: Array.from({ length: 903 }, (_, i) => ({
    id: i + 1, base_id: 101010, lev: 1, star: 1,
  })),
};

function fixture(vipLev: number, seed?: Record<string, unknown>) {
  const data = new GameData('data/config');
  /** ★ 必须像 `main.ts` 那样先注入，否则 `heroCapacity` 只能退回基础值 100 */
  initHeroCap(data);
  const db = new Db(':memory:');
  const repo = new Repo(db);
  const account = repo.findOrCreateAccount({ account: 'cap', zoneId: 1 });
  const player = new Player(
    repo,
    repo.createRole({
      accountId: account.id, zoneId: 1, name: 'Cap', career: 0, sex: 1, realm: 0, lev: 200, gold: 0,
    }),
  );
  player.row.vip_lev = vipLev;
  if (seed) player.set('hero', seed as never);
  return { data, db, repo, player };
}

test('legacy hero save: capacity is VIP-based + bought, so the player is no longer over the cap', () => {
  const f = fixture(13, LEGACY_HERO);
  try {
    const save = getHeroes(f.player);
    const cap = heroCapacity(f.player);

    /** 存档里的陈旧值确实是 770，且玩家确实"假超限" */
    assert.equal(save.max_num, 770, '存档里的 max_num 是陈旧值 770');
    assert.equal(save.heroes.length, 903, '实际有 903 个武将');
    assert.ok(save.heroes.length > save.max_num, '用陈旧值判断会得出"超上限"（这就是报障）');

    /** 正确口径：VIP13 基础 280 + 已购 max(27, 770-100)=670 ⇒ 950 */
    assert.equal(cap, 950, `VIP13 上限应为 950（实际 ${cap}）`);
    assert.ok(save.heroes.length < cap, '按正确口径玩家**没有**超上限（可继续获得武将）');
  } finally {
    f.db.close();
  }
});

test('hero capacity grows with VIP level', () => {
  const f = fixture(0);
  try {
    const vip0 = heroCapacity(f.player);
    f.player.row.vip_lev = 5;
    const vip5 = heroCapacity(f.player);
    f.player.row.vip_lev = 13;
    const vip13 = heroCapacity(f.player);

    assert.equal(vip0, 100, 'VIP0 基础容量 = 100（vip_data#2 lev0 的 hero_bag_num）');
    assert.equal(vip5, 120, 'VIP5 = 120');
    assert.equal(vip13, 280, 'VIP13 = 280');
    assert.ok(vip0 < vip5 && vip5 < vip13, '容量应随 VIP 单调递增');
  } finally {
    f.db.close();
  }
});

test('bought slots are added on top of the VIP base and never shrink', () => {
  const f = fixture(13);
  try {
    assert.equal(heroCapacity(f.player), 280, '没买过 ⇒ 只有 VIP 基础 280');

    /** 买 1 次：`max_num += 5` 且 `buy_count += 1` */
    const save = getHeroes(f.player);
    save.max_num += 5;
    save.buy_count += 1;
    assert.equal(heroCapacity(f.player), 285, '买一次 +5 ⇒ 285');
  } finally {
    f.db.close();
  }
});

test('legacy compatibility: max_num above the base is honoured even when buy_count is smaller', () => {
  const f = fixture(13, { next_id: 1, heroes: [], max_num: 770, buy_count: 27 });
  try {
    /** `max(27, 770-100) = 670` ⇒ 280 + 670 = 950（不能只按 buy_count=27 算成 307）*/
    assert.equal(heroCapacity(f.player), 950, '老存档已买格子不能缩水（取 max）');
  } finally {
    f.db.close();
  }
});

test('a fresh hero save starts at the VIP base', () => {
  const f = fixture(13);
  try {
    const save = getHeroes(f.player);
    assert.deepEqual(
      { max_num: save.max_num, buy_count: save.buy_count, heroes: save.heroes.length },
      { max_num: 100, buy_count: 0, heroes: 0 },
      '全新存档工厂值不变（100 / 0 / 空）',
    );
    assert.equal(heroCapacity(f.player), 280, '但**上报**的上限要按 VIP 算 = 280');
  } finally {
    f.db.close();
  }
});


test('purchased slot count means five spaces per purchase when legacy max_num lags behind', () => {
  const f = fixture(13, { next_id: 1, heroes: [], max_num: 100, buy_count: 27 });
  try { assert.equal(heroCapacity(f.player), 415); }
  finally { f.db.close(); }
});

test('invalid legacy capacity evidence refuses instead of silently substituting a capacity', () => {
  const f = fixture(0, { next_id: 1, heroes: [], max_num: 'broken', buy_count: 2 });
  try { assert.throws(() => heroCapacity(f.player), /武将容量存档异常/); }
  finally { f.db.close(); }
});
