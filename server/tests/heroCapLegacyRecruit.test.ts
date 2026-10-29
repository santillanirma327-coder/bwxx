import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { RecruitModule } from '../src/game/modules/recruit.ts';
import { DailyTaskModule } from '../src/game/modules/dailyTask.ts';
import { addHero, createHero, getHeroes, heroCapacity, initHeroCap } from '../src/game/modules/hero.ts';
import { getBag, addItem } from '../src/game/services/item.ts';
import { addRes, getWallet } from '../src/game/services/wallet.ts';
import { RES_ATTR } from '../src/game/services/attrs.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';

/**
 * ★★★ 2026-10-29 **老存档「武将上限」在所有判断点都要按 VIP 重算**的回归测试。
 *
 * ## 报障（用户截图 + 「现在抽卡不能抽了」）
 * 牧冬的存档：`heroes = 893`、**陈旧的 `max_num = 770`**（VIP13）。
 *
 * `hero.ts` 的上限已改成 `heroCapacity(player)`（VIP 基础 + 已购 = 950），
 * 但**别处还有 4 个地方自己读陈旧的 `save.max_num`**：
 * ```
 * recruit.ts:102              招募
 * heroChooseRecruit.ts:33     自选招募
 * limitedRecruit.ts:38        限时招募
 * activity/util.ts:250        通用发武将
 * ```
 * ⇒ `893 + 1 > 770` ⇒ 全部误判「**武将背包剩余空间不足**」⇒ 抽不了卡 ✗
 *
 * ⚠️ 凡是"判断武将上限"的地方，**一律用 `heroCapacity(player)`**，
 *   不要再读 `save.max_num`（那是老存档的陈旧值）✓
 */

const LEGACY_HEROES = 893;
const LEGACY_MAX_NUM = 770; // 陈旧值
const LEGACY_BUY_COUNT = 27;
/** VIP13 → 基础 280；已购 = max(27, 770-100) = 670 ⇒ 950 */
const EXPECTED_CAP = 950;

function fixture() {
  const db = new Db(':memory:');
  const repo = new Repo(db);
  const data = new GameData('data/config');
  /** ★ 必须像 `main.ts` 那样先注入 */
  initHeroCap(data);

  const account = repo.findOrCreateAccount({ account: 'hero-cap-legacy', zoneId: 1 });
  const row = repo.createRole({
    accountId: account.id, zoneId: 1, name: 'LegacyCap', career: 0, sex: 1, realm: 0, lev: 200, gold: 0,
  });
  const player = new Player(repo, row);
  player.row.vip_lev = 13;

  const packets: { cmd: number; data: any }[] = [];
  const world: any = {
    deps: { ...WORLD_DEPS(data), repo },
    now: () => 1800000000,
    log: { info() {}, error() {}, warn() {} },
    broadcast() {},
    getOnline() { return session; },
  };
  const session: any = {
    player, world,
    send(cmd: number, value: any) { packets.push({ cmd, data: structuredClone(value) }); },
  };
  const handlers = new Map<number, any>();
  for (const m of [new RecruitModule(), new DailyTaskModule()]) {
    m.register({ on: (cmd: number, h: any) => handlers.set(cmd, h) } as any);
  }

  /** ★ 老存档：893 个武将 + 陈旧的 max_num = 770 */
  player.set('hero', {
    next_id: 10000,
    heroes: Array.from({ length: LEGACY_HEROES }, (_, i) => createHero(101010, i + 1, 1, 1)),
    max_num: LEGACY_MAX_NUM,
    buy_count: LEGACY_BUY_COUNT,
  });
  player.set('recruit', { warFreeAt: world.now(), famousFreeAt: world.now(), pityCount: 0, warFirst: 1 });
  addRes(player, RES_ATTR.gold, 1_000_000);
  addRes(player, RES_ATTR.energy, 1000);
  addItem(player, 1000070, 10);
  addItem(player, 1000080, 10);
  handlers.get(30501)({ data: {}, world, session });
  player.flush(true);

  const draw = (type: number, times: number) => {
    packets.length = 0;
    handlers.get(30402)({ data: { type, times }, world, session, cmd: 30402, reply: () => {} });
    return packets.find((p) => p.cmd === 30402)?.data;
  };
  const snapshot = (p = player) => structuredClone({
    heroes: getHeroes(p), bag: getBag(p), wallet: getWallet(p),
  });
  return { db, repo, data, player, world, session, packets, handlers, draw, snapshot };
}

test('legacy save (heroes 893 > stale max_num 770) can still recruit', () => {
  const f = fixture();
  try {
    const before = getHeroes(f.player);
    assert.equal(before.heroes.length, LEGACY_HEROES, '起始武将数 = 893');
    assert.equal(before.max_num, LEGACY_MAX_NUM, '存档里的 max_num 是陈旧值 770');
    assert.ok(before.heroes.length > before.max_num, '用陈旧值判断会得出"已超上限"（这就是报障）');

    const cap = heroCapacity(f.player);
    assert.equal(cap, EXPECTED_CAP, `VIP13 正确上限应为 ${EXPECTED_CAP}`);

    /** ★ 实际抽一次（type 3 名将招募）——不能报「武将背包剩余空间不足」 */
    const reply = f.draw(3, 1);
    assert.ok(reply, '30402 必须有回包');
    assert.notEqual(reply.res, 0, `抽卡不该失败（msg="${reply.msg}"）`);
    assert.notEqual(reply.msg, '武将背包剩余空间不足', '不能报背包满');
    assert.equal(getHeroes(f.player).heroes.length, LEGACY_HEROES + 1, '应真的抽到 1 个武将');
  } finally {
    f.db.close();
  }
});

test('legacy save can recruit ten at once when there is room for ten', () => {
  const f = fixture();
  try {
    /** 893 + 10 = 903 ≤ 950 ⇒ 十连应成功 */
    const reply = f.draw(3, 10);
    assert.ok(reply, '30402 必须有回包');
    assert.notEqual(reply.res, 0, `十连不该失败（msg="${reply.msg}"）`);
    assert.equal(getHeroes(f.player).heroes.length, LEGACY_HEROES + 10, '应真的抽到 10 个武将');
  } finally {
    f.db.close();
  }
});

test('addHero uses heroCapacity, so it accepts heroes while under the VIP-based cap', () => {
  const f = fixture();
  try {
    const before = getHeroes(f.player).heroes.length;
    /** 893 < 950 ⇒ 还能加 */
    const got = addHero(f.player, 101010, 1, 1);
    assert.ok(got, '在正确上限之下时 addHero 应返回武将（不能因为陈旧的 max_num 而拒绝）');
    assert.equal(getHeroes(f.player).heroes.length, before + 1);
  } finally {
    f.db.close();
  }
});

test('recruiting is still refused when the roster really is full', () => {
  const f = fixture();
  try {
    /** 把武将填到**真实上限** ⇒ 这时才该拒绝 */
    const save = getHeroes(f.player);
    while (save.heroes.length < heroCapacity(f.player)) {
      save.heroes.push(createHero(101010, save.next_id++, 1, 1));
    }
    assert.equal(save.heroes.length, EXPECTED_CAP, '已填到 950');
    const reply = f.draw(3, 1);
    assert.ok(reply, '30402 必须有回包');
    assert.equal(reply.res, 0, '真的满了就该拒绝');
    assert.equal(reply.msg, '武将背包剩余空间不足', '且给出明确原因');
  } finally {
    f.db.close();
  }
});

test('buying slots raises the VIP-based cap so a full roster can recruit again', () => {
  const f = fixture();
  try {
    const save = getHeroes(f.player);
    while (save.heroes.length < heroCapacity(f.player)) {
      save.heroes.push(createHero(101010, save.next_id++, 1, 1));
    }
    assert.equal(f.draw(3, 1).res, 0, '满了 ⇒ 拒绝');

    /** 扩位一次：`max_num += 5` 且 `buy_count += 1` ⇒ 上限 +5 */
    const s = getHeroes(f.player);
    s.max_num += 5;
    s.buy_count += 1;
    assert.equal(heroCapacity(f.player), EXPECTED_CAP + 5, '扩位后上限 +5');
    assert.notEqual(f.draw(3, 1).res, 0, '腾出格子后应能继续抽');
  } finally {
    f.db.close();
  }
});
