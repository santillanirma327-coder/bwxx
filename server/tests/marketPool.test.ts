import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
import { ShopModule } from '../src/game/modules/shop.ts';

/**
 * ★★★ 2026-10-29 **集市（`12110`）货架内容**的回归测试。
 *
 * ## 用户实测报障（截图：武将商城）
 * > 「你这个**武将商店卖的东西不对啊**」
 *
 * 截图里「武将商城」在卖：
 * `庞统碎片 / 解锁进阶奖励 / **新年对联** / **战令经验** / 乐进碎片 / 吕蒙碎片`
 * —— 只有"碎片"是武将商城的货，`解锁进阶奖励 / 新年对联 / 战令经验` 都是**消耗品** ✗
 *
 * ## 根因
 * `poolFromItemData` 的 `GROUPS[1] = [4, 1]`：
 * `group 4` 是武将碎片 ✓，但 **`group 1` 是个消耗品大杂烩**
 * （对联、战令经验、礼盒、进阶丹…上千个）——原来把**整组**塞进货架 ✗
 * ⇒ 必须再按**名字关键词**过滤（`NAME_FILTER`）✓
 *
 * 同类问题还有：
 * - `type 4` 神兵集市混进 **group 13 神器**（用户：「你这个神兵里咋还有神器」）
 * - `type 6` 魂石集市用的是 **group 25 玉石**（用户：「魂石给的不对，这里面都是玉石了」）
 * - `type 5` 锦囊集市混进时装自选箱 / 玉石自选箱 / 金质礼盒
 *
 * ⚠️ **改商品池必须把 `MARKET_POOL_VERSION` +1**，否则老玩家的货架不会重 roll ✗
 */

const data = new GameData('data/config');

function fixture() {
  const db = new Db(':memory:');
  const repo = new Repo(db);
  const account = repo.findOrCreateAccount({ account: 'market-pool', zoneId: 1 });
  const player = new Player(
    repo,
    repo.createRole({
      accountId: account.id, zoneId: 1, name: 'MarketPool', career: 0, sex: 1, realm: 0, lev: 200, gold: 0,
    }),
  );
  player.row.vip_lev = 13;
  const packets: { cmd: number; data: any }[] = [];
  const session: any = { player, world: null, send: (cmd: number, d: any) => packets.push({ cmd, data: d }) };
  const world: any = {
    deps: { ...WORLD_DEPS(data), repo, config: { marketPool: {} } },
    now: () => 1792500000,
    log: { info() {}, warn() {}, error() {} },
    getOnline: () => undefined,
  };
  session.world = world;
  player.world = world;
  const handlers = new Map<number, (ctx: any) => void>();
  new ShopModule().register({ on: (c: number, h: any) => handlers.set(c, h) } as any);
  const list = (type: number): { base_id: number; num: number; price: number }[] => {
    packets.length = 0;
    handlers.get(12110)!({ world, session, cmd: 12110, data: { type } });
    return packets.find((p) => p.cmd === 12110)?.data?.list ?? [];
  };
  const info = (baseId: number) => {
    const r = data.record<any>('item_data', 'get_data', baseId);
    return { name: String(r?.name ?? ''), group: Number(r?.group ?? -1) };
  };
  return { db, repo, player, world, session, packets, list, info };
}

test('hero market (type 1) sells hero fragments only, not random consumables', () => {
  const f = fixture();
  try {
    const list = f.list(1);
    assert.ok(list.length > 0, '货架不能为空');
    const bad = list.filter((e) => !f.info(e.base_id).name.includes('碎片'));
    assert.deepEqual(
      bad.map((e) => f.info(e.base_id).name),
      [],
      '武将商城只应卖「碎片」（不能混进新年对联 / 战令经验 / 进阶丹 这类消耗品）',
    );
  } finally {
    f.db.close();
  }
});

test('weapon market (type 4) never mixes in artifacts (group 13)', () => {
  const f = fixture();
  try {
    const list = f.list(4);
    assert.ok(list.length > 0, '货架不能为空');
    const artifacts = list.filter((e) => f.info(e.base_id).group === 13);
    assert.deepEqual(
      artifacts.map((e) => f.info(e.base_id).name),
      [],
      '神兵集市不能有神器（神器有独立的「神器宝阁」）',
    );
  } finally {
    f.db.close();
  }
});

test('soul market (type 6) sells soul stones (group 38), not jade (group 25)', () => {
  const f = fixture();
  try {
    const list = f.list(6);
    assert.ok(list.length > 0, '货架不能为空');
    const groups = [...new Set(list.map((e) => f.info(e.base_id).group))];
    assert.deepEqual(groups, [38], `魂石集市的池子必须是 group 38（实际 ${groups.join(',')}）`);
  } finally {
    f.db.close();
  }
});

test('kit market (type 5) only takes "锦囊" items out of the misc group 2', () => {
  const f = fixture();
  try {
    const list = f.list(5);
    const fromMisc = list.filter((e) => f.info(e.base_id).group === 2);
    const bad = fromMisc.filter((e) => !f.info(e.base_id).name.includes('锦囊'));
    assert.deepEqual(
      bad.map((e) => f.info(e.base_id).name),
      [],
      'group 2 是大杂烩（自选箱/礼盒），锦囊集市只应收名字带「锦囊」的',
    );
  } finally {
    f.db.close();
  }
});

test('every market type returns a non-empty shelf with a consistent settlement currency', () => {
  const f = fixture();
  try {
    for (const type of [1, 2, 3, 4, 5, 6]) {
      const list = f.list(type);
      assert.ok(list.length > 0, `type ${type} 的货架不能为空`);
      for (const e of list) {
        assert.ok(Number.isFinite(e.base_id) && e.base_id > 0, `type ${type} 有非法 base_id`);
        assert.ok(Number.isFinite(e.price) && e.price > 0, `type ${type} 有非法价格`);
      }
    }
  } finally {
    f.db.close();
  }
});


test('hero market excludes actual horse fragments despite the shared fragment display name', () => {
  const pool = (new ShopModule() as any).poolFromItemData(data, 1) as {base_id: number}[];
  assert.ok(pool.length > 0);
  assert.equal(pool.some(row => row.base_id === 7001100), false, '随机战马碎片 belongs to horse rewards');
  assert.ok(pool.every(row => Number(data.record<any>('item_data', 'get_data', row.base_id)?.group) === 4));
});
