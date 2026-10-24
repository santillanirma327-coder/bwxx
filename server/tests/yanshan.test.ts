/**
 * 堰山 / 异兽遗迹（`S11330~S11337`）单元测试 —— 2026-10-24 随模块从 DSH 分支移植。
 *
 * ## 为什么要有这份
 * 原分支这个模块曾经是 `judgeWin(){ return true; }` —— **点挑战必赢**，
 * 星级/通关/首通奖励都会乱发。现在接的是真战斗（`makeBattleRecord`），
 * 所以必须有回归把「**输了不许发星、不许算通关**」钉住 ✓
 *
 * ## 协议口径（实测，别猜）
 * ```
 * S11330 {}                                 → R11330 { difficulty, all_barriers, pass_barriers,
 *                                                    barriers_data[{barriers_id,best_star,hero_base_id}],
 *                                                    all_stars, ... }
 * S11333 { list:[{type:48|49, pos_list:[{pos,id}]}] } → R11333 { res, msg }   ★ 建队
 * S11331 { barriers_id }                    → R11331 { res, msg, barriers_id, cond_list, award,
 *                                                    is_all_win, index_list }
 * ```
 * `EMB_TYPES = [48, 49]`：**必须两支队伍都建好**，否则 `S11331` 回「请先上阵两支队伍」✓
 *
 * 运行（在 `server/` 下，**不要用 `node --test`**，受限环境会 spawn EPERM）：
 * ```
 * node tests/yanshan.test.ts
 * ```
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
import { YanshanModule, getYanshanSave } from '../src/game/modules/yanshan.ts';
import { createHero } from '../src/game/modules/hero.ts';
import { addRes } from '../src/game/services/wallet.ts';
import { RES_ATTR } from '../src/game/services/attrs.ts';

const data = new GameData('data/config');

/**
 * 起一个隔离玩家。
 * `heroLev` 控制强弱：220 级 ⇒ 打得过；1 级 ⇒ 必输（"输了不许发星"用例需要）。
 */
function fixture(opts: { heroLev?: number; lev?: number; gold?: number } = {}) {
  const db = new Db(':memory:');
  const repo = new Repo(db);
  const account = repo.findOrCreateAccount({ account: 'yanshan-unit', zoneId: 1 });
  const row = repo.createRole({
    accountId: (account as any).id,
    zoneId: 1,
    name: 'YsUnit',
    career: 0,
    sex: 1,
    realm: 1,
    lev: opts.lev ?? 220,
    gold: opts.gold ?? 5_000_000,
  } as never);
  const player = new Player(repo, row);

  const lv = opts.heroLev ?? 220;
  /**
   * ★ 堰山要求**每队至少 6 名武将**（实测拒绝原文：「每队至少上阵6名武将」），
   * 而 `dungeon_flame_path_data#4` 条件表里也有 `type1 num:6`。
   * 所以起手给 **12 个武将**，两队各 6 个 ✓
   *
   * ⚠️ 这些 base_id **必须真的存在于 `hero_data#heroBase`**（共 100 个）——
   *    原来我随手写了 `105190/105200/205190/205200` 都不存在，
   *    `teamsOf()` 会把"已没有的武将"过滤掉 ⇒ 队伍变空 ⇒ 回「请先上阵两支队伍」✗
   */
  const BASES = [
    105090, 105100, 105110, 105120, 105060, 105070,
    205090, 205100, 205110, 205120, 205060, 205070,
  ];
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
  };
  const session: any = {
    player,
    world,
    send(cmd: number, value: any): void {
      packets.push({ cmd, data: structuredClone(value ?? {}) });
    },
  };
  new YanshanModule().register({ on: (cmd: number, h: any) => handlers.set(cmd, h) } as never);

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
  /**
   * 建两支队伍（每队 6 人）。★ 两个坑都踩过：
   *   ① 每队**至少 6 人**（少于 6 人 ⇒「每队至少上阵6名武将」）
   *   ② `pos` 必须在 **1~POS_MAX(6)** 之间，**不是**按武将 id 顺延！
   *      我第一版把第二队写成 `pos: 7~12` ⇒ `teamsOf()` 里 `pos > POS_MAX` 全被过滤
   *      ⇒ 队伍变空 ⇒ 回「请先上阵两支队伍」✗（查了半天）
   */
  const setupTeams = (): void => {
    call(11333, {
      list: [
        { type: 48, pos_list: [1, 2, 3, 4, 5, 6].map((p) => ({ pos: p, id: p })) },
        { type: 49, pos_list: [1, 2, 3, 4, 5, 6].map((p) => ({ pos: p, id: p + 6 })) },
      ],
    });
  };
  return { db, repo, player, call, last, reload, handlers, setupTeams };
}

test('S11330 面板：10 道关卡 + 关键字段齐全', () => {
  const f = fixture();
  try {
    f.call(11330);
    const r = f.last(11330);
    assert.ok(r, 'S11330 必须有回包（不能网关兜底空包）');
    for (const k of ['difficulty', 'all_barriers', 'pass_barriers', 'barriers_data', 'all_stars']) {
      assert.ok(k in r, `回包缺字段 ${k}`);
    }
    assert.ok(Array.isArray(r.barriers_data), 'barriers_data 必须是数组');
    assert.equal(r.barriers_data.length, 10, `应有 10 道关卡（实际 ${r.barriers_data.length}）`);
    for (const b of r.barriers_data) {
      assert.ok(Number(b.barriers_id) >= 1, 'barriers_id 必须 >= 1');
      assert.equal(typeof b.best_star, 'number', '必须有 best_star');
      assert.ok(Number(b.hero_base_id) > 0, '必须有 hero_base_id（关卡武将）');
    }
  } finally {
    f.db.close();
  }
});

test('8 个协议 11330~11337 全部注册（漏一个就会有按钮点了没反应）', () => {
  const f = fixture();
  try {
    for (let cmd = 11330; cmd <= 11337; cmd++) {
      assert.ok(f.handlers.has(cmd), `S${cmd} 没有注册 handler`);
    }
  } finally {
    f.db.close();
  }
});

test('S11333 建两支队伍成功；只有 48/49 被保留', () => {
  const f = fixture();
  try {
    f.setupTeams();
    const r = f.last(11333);
    assert.equal(Number(r.res), 1, `建队应成功（msg=${r.msg}）`);
    const save = getYanshanSave(f.player);
    assert.equal(save.teams.length, 2, `应保留 2 支队伍（实际 ${save.teams.length}）`);
    assert.deepEqual(save.teams.map((t: any) => t.type).sort(), [48, 49]);
    /** 混进来的别的 type 必须被过滤掉 */
    f.call(11333, {
      list: [
        { type: 48, pos_list: [{ pos: 1, id: 1 }] },
        { type: 99, pos_list: [{ pos: 1, id: 2 }] },
      ],
    });
    const save2 = getYanshanSave(f.player);
    assert.equal(save2.teams.length, 1, `type=99 应被过滤（实际留下 ${save2.teams.length} 支）`);
    /** 空布阵必须被拒且有中文原因 */
    f.call(11333, { list: [] });
    assert.equal(Number(f.last(11333).res), 0);
    assert.ok(String(f.last(11333).msg ?? '').length > 0, '空布阵要有中文原因');
  } finally {
    f.db.close();
  }
});

test('没建队伍时挑战被拒，且给中文原因（不能静默）', () => {
  const f = fixture();
  try {
    f.call(11331, { barriers_id: 1 });
    const r = f.last(11331);
    assert.equal(Number(r.res), 0, '没队伍不能挑战');
    assert.ok(String(r.msg ?? '').length > 0, '被拒要有中文原因');
    assert.ok(String(r.msg ?? '').includes('队伍'), `原因应提到队伍（实际：${r.msg}）`);
  } finally {
    f.db.close();
  }
});

test('★★ 建好队伍后挑战 ⇒ 真战报内嵌在 R11331.index_list，双方阵容非空', () => {
  const f = fixture({ heroLev: 220 });
  try {
    f.setupTeams();
    f.call(11331, { barriers_id: 1 });

    const ch = f.last(11331);
    assert.ok(ch, 'S11331 必须有回包');
    assert.equal(Number(ch.res), 1, `挑战应成功（msg=${ch.msg}）`);
    /**
     * ★★★ 堰山的战报**不是**单独的 `R14002`，而是**内嵌在 `R11331.index_list[]`** 里
     *    每一场一份 `R14002` 形态的对象（客户端逐场播放）。
     *    我第一版断言 `R14002` ⇒ 假失败 ✗（查了 `onChallenge` 的源码才确认）
     */
    assert.ok(Array.isArray(ch.index_list), 'index_list 必须是数组');
    assert.equal(ch.index_list.length, 2, `两队各一场，应有 2 份战报（实际 ${ch.index_list.length}）`);
    /**
     * ★ 每份战报的**真实字段**（实测）：
     * ```
     * index, is_win, s_zone_id, s_name, t_zone_id, t_name,
     * hero_stat[{id,group,base_id,name,lev,star,total_dmg,...}],
     * ga_stat, s_looks, s_hero_list, t_looks, t_hero_list
     * ```
     * 注意**不是** `group_list`（那是顶层 `R14002` 的形态），这里是一场一份的扁平结构 ✓
     */
    for (const one of ch.index_list) {
      assert.equal(typeof one.index, 'number', '每份战报必须有 index');
      assert.ok([0, 1].includes(Number(one.is_win)), 'is_win 只能是 0/1');
      assert.ok(Array.isArray(one.hero_stat) && one.hero_stat.length > 0, '我方 hero_stat 不能为空');
      assert.ok(Array.isArray(one.t_hero_list), '必须有敌方 t_hero_list');
      assert.ok(String(one.t_name ?? '').length > 0, '必须有敌方名字（不能是空串）');
      /** 我方每个人都要有实际伤害统计字段 */
      for (const h of one.hero_stat) {
        assert.ok(Number(h.base_id) > 0, 'hero_stat.base_id 必须 > 0');
        assert.equal(typeof h.total_dmg, 'number', '必须有 total_dmg');
        assert.equal(typeof h.is_live, 'number', '必须有 is_live');
      }
    }
    /** 条件判定也要回（结算界面用）*/
    assert.ok(Array.isArray(ch.cond_list) && ch.cond_list.length > 0, 'cond_list 不能为空');
    for (const c of ch.cond_list) {
      assert.ok(Number(c.condition_id) > 0, 'condition_id 必须 > 0');
      assert.ok([0, 1].includes(Number(c.has_star)), 'has_star 只能是 0/1');
    }
  } finally {
    f.db.close();
  }
});

test('★ 输了不许发星、不许算通关（防 "judgeWin 恒真" 回归）', () => {
  /**
   * 用**1 级武将 + 只给 1 个高星**造弱队。注意：
   *   · 我方强度太低 ⇒ 必输；
   *   · 输了 `stars` / `passed` 都不能涨，`is_all_win` 必须是 0。
   */
  const f = fixture({ heroLev: 1 });
  try {
    f.setupTeams();
    const starBefore = JSON.stringify(getYanshanSave(f.player).stars ?? {});
    const passBefore = JSON.stringify(getYanshanSave(f.player).passed ?? {});

    f.call(11331, { barriers_id: 1 });

    const ch = f.last(11331);
    const win = Number(ch?.is_all_win) === 1;
    if (!win) {
      const starAfter = JSON.stringify(getYanshanSave(f.player).stars ?? {});
      const passAfter = JSON.stringify(getYanshanSave(f.player).passed ?? {});
      assert.equal(starAfter, starBefore, '打输了星级不能变');
      assert.equal(passAfter, passBefore, '打输了不能算通关');
      f.call(11330);
      assert.equal(Number(f.last(11330).pass_barriers), 0, '输了 pass_barriers 必须还是 0');
    } else {
      /**
       * 赢了也不能"凭空满星"：星级必须来自 `cond_list` 里实际达成的条数。
       * 1 级武将不可能达成所有条件 ⇒ 分数必须 < 3（每关满 3 星）。
       */
      f.call(11330);
      const panel = f.last(11330);
      const b1 = (panel.barriers_data ?? []).find((b: any) => Number(b.barriers_id) === 1);
      assert.ok(Number(b1?.best_star ?? 0) < 3, `1 级武将不该拿满星（实际 ${b1?.best_star}）`);
    }
    /** 无论胜负，回包必须带中文或明确结果，不能静默 */
    assert.ok(ch !== undefined, '挑战必须有回包');
  } finally {
    f.db.close();
  }
});
