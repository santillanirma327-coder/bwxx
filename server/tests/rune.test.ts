/**
 * 符文 / 符文之魂（`S20901~20913` + 合成分解 `S17060~17063`，17 个协议）单元测试
 * —— 2026-10-24 随模块从 DSH 分支移植（本仓库原先这段未实现）
 *
 * ## 存档形状（`services/runeState.ts`）
 * ```
 * player.get('rune') = {
 *   runes: number[],   // 已合成的兵符 rune_id（配置 hero_rune_data#2 的 24 个）
 *   books: number[],   // 已激活的兵符图鉴 id（配置 hero_rune_data#4 的键 1~9）
 * }
 * ```
 * ⚠️ 兵符**穿在谁身上**不在这个存档里 —— 是**武将级**的 `hero.rune_id`，
 *    与 `hero.soul_list[{pos, soul_base_id}]`（魂石）一起随 `R20000` 下发 ✓
 *
 * ## 关键点
 * 这个模块**没有"初始免费送"** —— 新号 `runes` / `books` 都必须是空数组，
 * 面板必须能正确渲染"空"而不是报错。
 *
 * 运行（在 `server/` 下，**不要用 `node --test`**）：
 * ```
 * node tests/rune.test.ts
 * ```
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
import { RuneModule, getRuneSave } from '../src/game/modules/rune.ts';
import { getHeroes } from '../src/game/modules/hero.ts';
import { createHero } from '../src/game/modules/hero.ts';
import { addRes } from '../src/game/services/wallet.ts';
import { addItem } from '../src/game/services/item.ts';
import { RES_ATTR } from '../src/game/services/attrs.ts';

const data = new GameData('data/config');

function fixture(opts: { lev?: number } = {}) {
  const db = new Db(':memory:');
  const repo = new Repo(db);
  const account = repo.findOrCreateAccount({ account: 'rune-unit', zoneId: 1 });
  const row = repo.createRole({
    accountId: (account as any).id,
    zoneId: 1,
    name: 'RuneUnit',
    career: 0,
    sex: 1,
    realm: 1,
    lev: opts.lev ?? 220,
    gold: 5_000_000,
  } as never);
  const player = new Player(repo, row);
  addRes(player, RES_ATTR.gold, 5_000_000);

  /** 6 个真实存在的武将（`hero_data#heroBase` 共 100 个）*/
  const BASES = [105090, 105100, 105110, 205090, 205100, 205110];
  const heroes = BASES.map((b, i) => createHero(b, i + 1, 220, 9));
  player.set('hero', { heroes, next_id: 7, max_num: 200, buy_count: 0 });
  player.set('formation', { pos: { '1': 1, '2': 2, '3': 3, '4': 4, '5': 5, '6': 6 } });

  const packets: { cmd: number; data: any }[] = [];
  const handlers = new Map<number, (ctx: any) => void>();
  const world: any = {
    deps: { ...WORLD_DEPS(data), repo },
    now: () => 1795000000,
    log: { info(): void {}, warn(): void {}, error(): void {}, debug(): void {} },
    invalidateRank(): void {},
  };
  const session: any = {
    player,
    world,
    send(cmd: number, value: any): void {
      packets.push({ cmd, data: structuredClone(value ?? {}) });
    },
  };
  new RuneModule().register({ on: (cmd: number, h: any) => handlers.set(cmd, h) } as never);

  const call = (cmd: number, args: Record<string, unknown> = {}) => {
    packets.length = 0;
    const h = handlers.get(cmd);
    assert.ok(h, `协议 ${cmd} 没有注册 handler`);
    h!({ cmd, data: args, world, session });
    return packets.slice();
  };
  const last = (cmd: number): any => packets.findLast((p) => p.cmd === cmd)?.data;
  const reload = (): Player => {
    (player as any).flush?.(true);
    return new Player(repo, repo.getRole(player.rid)!);
  };
  return { db, repo, player, call, last, reload, handlers, heroes };
}

test('17 个协议全部注册（20901~20913 + 17060~17063）', () => {
  const f = fixture();
  try {
    const cmds = [20901, 20902, 20903, 20904, 20905, 20906, 20907, 20908, 20909, 20910, 20911, 20912, 20913, 17060, 17061, 17062, 17063];
    for (const cmd of cmds) assert.ok(f.handlers.has(cmd), `S${cmd} 没有注册 handler`);
    assert.equal(cmds.length, 17, '本模块应注册 17 个协议');
  } finally {
    f.db.close();
  }
});

test('★ 新号存档：runes / books 都是空数组（不凭空送兵符）', () => {
  const f = fixture();
  try {
    const s = getRuneSave(f.player);
    assert.ok(Array.isArray(s.runes), 'runes 必须是数组');
    assert.ok(Array.isArray(s.books), 'books 必须是数组');
    assert.equal(s.runes.length, 0, '新号不该有已合成兵符');
    assert.equal(s.books.length, 0, '新号不该有已激活图鉴');
  } finally {
    f.db.close();
  }
});

test('S20901 已拥有兵符：新号返回空列表但必须是数组（不能是 undefined）', () => {
  const f = fixture();
  try {
    f.call(20901);
    const r = f.last(20901);
    assert.ok(r, 'S20901 必须有回包');
    /**
     * ★ 客户端 `rv20901` 是 `for (var r = e.rune_list, …) { … }` ——
     *   空数组能正常遍历（面板显示"还没有兵符"），
     *   但 **`undefined` 会直接抛异常** ⇒ 必须是数组 ✓
     */
    assert.ok(Array.isArray(r.rune_list), 'rune_list 必须是数组（空也要给 []）');
    assert.equal(r.rune_list.length, 0, '新号不应有兵符');
  } finally {
    f.db.close();
  }
});

test('S20902 图鉴：新号返回空数组（必须是 [] 不是 undefined）', () => {
  const f = fixture();
  try {
    f.call(20902);
    const r = f.last(20902);
    assert.ok(r, 'S20902 必须有回包');
    assert.ok(Array.isArray(r.book_list), 'book_list 必须是数组');
    assert.equal(r.book_list.length, 0, '新号不应有已激活图鉴');
  } finally {
    f.db.close();
  }
});

test('S20911 兵符列表分页：page/hero_id 回显，rune_list 是数组', () => {
  const f = fixture();
  try {
    const heroId = f.heroes[0]!.id;
    f.call(20911, { page: 1, hero_id: heroId });
    const r = f.last(20911);
    assert.ok(r, 'S20911 必须有回包');
    assert.equal(Number(r.page), 1, 'page 必须回显');
    assert.equal(Number(r.hero_id), heroId, 'hero_id 必须回显');
    assert.ok(Array.isArray(r.rune_list), 'rune_list 必须是数组');
  } finally {
    f.db.close();
  }
});

test('★ S20903 穿兵符：没合成过必须被拒 + 中文原因（不能静默）', () => {
  const f = fixture();
  try {
    const heroId = f.heroes[0]!.id;
    f.call(20903, { rune_id: 99999999, hero_id: heroId });
    const r = f.last(20903);
    assert.ok(r, 'S20903 必须有回包');
    assert.equal(Number(r.res), 0, '没合成的兵符不能穿');
    assert.ok(String(r.msg ?? '').length > 0, '被拒要有中文原因（否则玩家看到"点了没反应"）');
    assert.equal(Number(r.rune_id), 99999999, 'rune_id 要回显');
    assert.equal(Number(r.hero_id), heroId, 'hero_id 要回显');
  } finally {
    f.db.close();
  }
});

test('★ S20906 脱兵符：**幂等**（本来没穿也回成功）；武将不存在才被拒', () => {
  const f = fixture();
  try {
    const heroId = f.heroes[0]!.id;
    /**
     * ★★★ 2026-10-24 **语义纠正**：`S20906` 对"本来就没穿"**故意回 `res=1`（幂等）**。
     * `rune.ts:474` 原文：
     * ```ts
     * if (Number(hero.rune_id ?? 0) <= 0) return reply(1, ''); // 幂等：本来就没穿
     * ```
     * 理由：客户端"一键卸下"会重复点，回 0 会弹错误提示（玩家以为出错了）✓
     * ⇒ 我原来断言"空槽位必须被拒"是错的 ✗
     */
    f.call(20906, { hero_id: heroId });
    const r = f.last(20906);
    assert.ok(r, 'S20906 必须有回包');
    assert.equal(Number(r.res), 1, '本来没穿 ⇒ 幂等回成功');
    assert.equal(Number(r.hero_id), heroId, 'hero_id 要回显');

    /** 真正该被拒的是"武将不存在" */
    f.call(20906, { hero_id: 99999999 });
    const bad = f.last(20906);
    assert.equal(Number(bad.res), 0, '武将不存在必须被拒');
    assert.ok(String(bad.msg ?? '').length > 0, '被拒要有中文原因');
    assert.ok(String(bad.msg ?? '').includes('武将'), `原因应提到武将（实际：${bad.msg}）`);
  } finally {
    f.db.close();
  }
});

test('S17060 合成兵符：垃圾 rune_id 被拒；合法 id 要么成功要么中文原因', () => {
  const f = fixture();
  try {
    f.call(17060, { rune_id: 99999999 });
    const bad = f.last(17060);
    assert.equal(Number(bad.res), 0, '不存在的兵符不能合成');
    assert.ok(String(bad.msg ?? '').length > 0, '被拒要有中文原因');
    assert.equal(Number(bad.rune_id), 99999999, 'rune_id 要回显');

    /** 从配置里取一个真实 rune_id，材料不足时应给中文原因 */
    const cfg = JSON.parse(fs.readFileSync('data/config/config/hero_rune_data.json', 'utf8')) as any;
    const runeRows = Object.values(cfg['2'] ?? {}) as any[];
    const realId = Number(runeRows[0]?.rune_id ?? 0);
    if (realId > 0) {
      f.call(17060, { rune_id: realId });
      const r = f.last(17060);
      assert.ok(r, 'S17060 必须有回包');
      if (Number(r.res) === 1) {
        assert.ok(getRuneSave(f.player).runes.includes(realId), '合成成功后存档里应有这个 rune_id');
      } else {
        assert.ok(String(r.msg ?? '').length > 0, '合成失败要有中文原因（材料不足）');
      }
    }
  } finally {
    f.db.close();
  }
});

test('S17062 分解：给的 item_id 不存在时必须被拒 + 中文原因', () => {
  const f = fixture();
  try {
    f.call(17062, { item_id: 99999999, number: 1 });
    const r = f.last(17062);
    assert.ok(r, 'S17062 必须有回包');
    assert.equal(Number(r.res), 0, '不存在的道具不能分解');
    assert.ok(String(r.msg ?? '').length > 0, '被拒要有中文原因');
    assert.equal(Number(r.item_id), 99999999, 'item_id 要回显');
  } finally {
    f.db.close();
  }
});

test('S20910 激活图鉴：不存在的书被拒 + 中文原因', () => {
  const f = fixture();
  try {
    f.call(20910, { book_id: 99999999 });
    const r = f.last(20910);
    assert.ok(r, 'S20910 必须有回包');
    assert.equal(Number(r.res), 0, '不存在的图鉴不能激活');
    assert.ok(String(r.msg ?? '').length > 0, '被拒要有中文原因');
  } finally {
    f.db.close();
  }
});
