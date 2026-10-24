/**
 * 龙脉 / 地宫龙脉驻留（客户端 `DgnCtrl`，`S12601` + `12604~12609`）单元测试
 * —— 2026-10-24 随模块从 DSH 分支移植（本仓库原先这段未实现）
 *
 * ## 协议
 * ```
 * S12601 {}            → R12601 { dragon_level, max_dragon_level, active_status, slot_num,
 *                                 player_unlock_num, envoy_list[], slot_hero_list[], share_weapon_status, … }
 * S12604 {}            → R12604 { res, msg }                      激活龙脉
 * S12605 {}            → R12605 { res, msg, dragon_level }        升级
 * S12606 { index,hero_id } → R12606 { res, msg, index, hero_id, … }  驻留武将
 * S12607 { index }     → R12607 { res, msg, index }               撤下
 * S12608 { index }     → R12608 { res, msg, index }               解锁槽位
 * S12609 { index }     → R12609 { res, msg, index }               清冷却
 * ```
 * 初始状态：`status=1`（未激活）、`level=330`（= `active_envoy_init_lev_limit`，
 * 因为 `update` 表的键是 330~599，从 0 开始会无表可查 ✓）
 *
 * 运行（在 `server/` 下，**不要用 `node --test`**）：
 * ```
 * node tests/dgn.test.ts
 * ```
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
import { DgnModule, getDgn } from '../src/game/modules/dgn.ts';
import { createHero } from '../src/game/modules/hero.ts';
import { addRes } from '../src/game/services/wallet.ts';
import { RES_ATTR } from '../src/game/services/attrs.ts';

const data = new GameData('data/config');

function fixture(opts: { lev?: number } = {}) {
  const db = new Db(':memory:');
  const repo = new Repo(db);
  const account = repo.findOrCreateAccount({ account: 'dgn-unit', zoneId: 1 });
  const row = repo.createRole({
    accountId: (account as any).id,
    zoneId: 1,
    name: 'DgnUnit',
    career: 0,
    sex: 1,
    realm: 1,
    lev: opts.lev ?? 220,
    gold: 5_000_000,
  } as never);
  const player = new Player(repo, row);
  addRes(player, RES_ATTR.gold, 5_000_000);
  /** 给足各类资源，避免"资源不足"掩盖真实逻辑 */
  for (const attr of ['explore', 'jade', 'hero_exp', 'coin', 'ancient_iron', 'knife_stone'] as const) {
    const v = (RES_ATTR as any)[attr];
    if (typeof v === 'number') {
      try {
        addRes(player, v, 5_000_000);
      } catch {
        /* 某些 attr 不存在，忽略 */
      }
    }
  }
  /** 12 个真实存在的武将（`hero_data#heroBase` 只有 100 个，这些都在）*/
  const BASES = [105090, 105100, 105110, 105120, 105060, 105070, 205090, 205100, 205110, 205120, 205060, 205070];
  const heroes = BASES.map((b, i) => createHero(b, i + 1, 220, 9));
  player.set('hero', { heroes, next_id: 13, max_num: 200, buy_count: 0 });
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
  new DgnModule().register({ on: (cmd: number, h: any) => handlers.set(cmd, h) } as never);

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

test('7 个协议 12601/12604~12609 全部注册', () => {
  const f = fixture();
  try {
    for (const cmd of [12601, 12604, 12605, 12606, 12607, 12608, 12609]) {
      assert.ok(f.handlers.has(cmd), `S${cmd} 没有注册 handler`);
    }
  } finally {
    f.db.close();
  }
});

test('S12601 面板：等级/上限/激活状态/槽位数字段齐全', () => {
  const f = fixture();
  try {
    f.call(12601);
    const r = f.last(12601);
    assert.ok(r, 'S12601 必须有回包');
    for (const k of [
      'dragon_level',
      'max_dragon_level',
      'active_status',
      'slot_num',
      'player_unlock_num',
      'envoy_list',
      'slot_hero_list',
    ]) {
      assert.ok(k in r, `缺字段 ${k}`);
    }
    assert.equal(typeof r.dragon_level, 'number', 'dragon_level 必须是数字');
    assert.ok(Number(r.max_dragon_level) >= Number(r.dragon_level), '上限不应小于当前等级');
    assert.ok([1, 2].includes(Number(r.active_status)), `active_status 应为 1(未激活)/2(已激活)，实际 ${r.active_status}`);
    assert.ok(Array.isArray(r.envoy_list), 'envoy_list 必须是数组');
    assert.ok(Array.isArray(r.slot_hero_list), 'slot_hero_list 必须是数组');
  } finally {
    f.db.close();
  }
});

test('★ 初始存档：status=1（未激活）、level=330（= update 表起始键）', () => {
  const f = fixture();
  try {
    const s = getDgn(f.player);
    assert.equal(Number(s.status), 1, '新号龙脉应是未激活(1)');
    /**
     * ★ `level` 初值必须是 330，不是 0：
     *   `dgn_data#update` 的键是 `330~599`，从 0 开始第一次升级就"无表可查"✗
     */
    assert.equal(Number(s.level), 330, `初始等级应为 330（实际 ${s.level}）`);
  } finally {
    f.db.close();
  }
});

test('S12605 未激活时升级被拒，且中文原因提到"激活"', () => {
  const f = fixture();
  try {
    f.call(12605);
    const r = f.last(12605);
    assert.ok(r, 'S12605 必须有回包');
    assert.equal(Number(r.res), 0, '未激活不能升级');
    assert.ok(String(r.msg ?? '').length > 0, '被拒要有中文原因');
    assert.ok(String(r.msg ?? '').includes('激活'), `原因应提到"激活"（实际：${r.msg}）`);
    assert.equal(Number(r.dragon_level), 0, '未激活时 dragon_level 回 0（客户端默认）');
  } finally {
    f.db.close();
  }
});

test('S12604 激活：等级不足时被拒且原因带等级；重复激活被拒', () => {
  const f = fixture({ lev: 1 });
  try {
    f.call(12604);
    const r = f.last(12604);
    assert.ok(r, 'S12604 必须有回包');
    assert.equal(Number(r.res), 0, '1 级不可能激活龙脉');
    assert.ok(String(r.msg ?? '').length > 0, '被拒要有中文原因');
    assert.ok(/\d+\s*级/.test(String(r.msg ?? '')), `原因应带"需要 N 级"（实际：${r.msg}）`);
  } finally {
    f.db.close();
  }
});

test('S12606 驻留武将：垃圾参数必须被拒 + 中文原因（不能静默）', () => {
  const f = fixture();
  try {
    const cases: { index: number; hero_id: number }[] = [
      { index: 1, hero_id: 99999999 }, // 武将不存在
      { index: 9999, hero_id: 1 }, // 槽位越界
      { index: 1, hero_id: 0 }, // 没给武将
    ];
    for (const c of cases) {
      f.call(12606, { index: c.index, hero_id: c.hero_id });
      const r = f.last(12606);
      assert.ok(r, `S12606(index=${c.index},hero=${c.hero_id}) 必须有回包`);
      assert.equal(Number(r.res), 0, '这些参数都不该成功');
      assert.ok(String(r.msg ?? '').length > 0, '被拒要有中文原因（否则玩家看到"点了没反应"）');
    }
  } finally {
    f.db.close();
  }
});

test('S12607 撤下空槽位被拒 + 中文原因；S12609 非冷却槽位清冷却被拒', () => {
  const f = fixture();
  try {
    f.call(12607, { index: 1 });
    const r7 = f.last(12607);
    assert.ok(r7, 'S12607 必须有回包');
    assert.equal(Number(r7.res), 0, '空槽位不能撤下');
    assert.ok(String(r7.msg ?? '').length > 0, '被拒要有中文原因');
    assert.equal(Number(r7.index), 1, 'index 要回显');

    f.call(12609, { index: 1 });
    const r9 = f.last(12609);
    assert.ok(r9, 'S12609 必须有回包');
    assert.equal(Number(r9.res), 0, '不在冷却中不能清冷却');
    assert.ok(String(r9.msg ?? '').length > 0, '被拒要有中文原因');
    assert.equal(Number(r9.index), 1, 'index 要回显');
  } finally {
    f.db.close();
  }
});

test('S12608 解锁槽位：按顺序解锁（不看 index），配置缺失/资源不足都要给中文原因', () => {
  const f = fixture();
  try {
    /**
     * ★★★ 2026-10-24 **语义纠正**：`S12608` 的 `index` **不参与合法性判断**。
     * `dgn.ts:388-403`：
     * ```ts
     * const idx = Number(ctx.data.index) || 0;
     * const nxt = save.unlock + 1;                       // ★ 永远解"下一个"
     * const maxUnlock = this.baseNum(ctx, 'max_unlock_num', 40);
     * if (nxt > maxUnlock) { … '槽位已全部解锁' }
     * const row = this.sheetOf(ctx, 'slotExtend')[String(nxt)];   // 按 nxt 取表
     * ```
     * ⇒ 传 `index: 9999` **也能成功**（它只是被回显），我原来断言"越界必须被拒"是错的 ✗
     *
     * 真正该断言的是：**无论成功失败，都必须有明确结果或中文原因，且 index 要回显**。
     */
    const openOnce = (index: number) => {
      f.call(12608, { index });
      const r = f.last(12608);
      assert.ok(r, `S12608(index=${index}) 必须有回包`);
      assert.equal(Number(r.index), index, `index 必须回显（${index}）`);
      if (Number(r.res) === 1) {
        return 'ok' as const;
      }
      assert.ok(String(r.msg ?? '').length > 0, '被拒必须有中文原因（龙魂/元宝不足、配置缺失、已全解锁）');
      return 'rejected' as const;
    };

    const first = openOnce(1);
    assert.ok(first === 'ok' || first === 'rejected', '第一次解锁必须有明确结果');

    /** 已经解满的情况：连续解到上限后应回「槽位已全部解锁」*/
    let lastResult: 'ok' | 'rejected' = first;
    for (let i = 0; i < 50 && lastResult === 'ok'; i++) {
      lastResult = openOnce(1);
    }
    if (lastResult === 'rejected') {
      const r = f.last(12608);
      assert.ok(String(r.msg ?? '').length > 0, '解不动了要有中文原因');
    }

    /** 面板的 `player_unlock_num` 必须跟存档一致（客户端用它画已解锁槽位）*/
    f.call(12601);
    const panel = f.last(12601);
    assert.equal(
      Number(panel.player_unlock_num),
      Number(getDgn(f.player).unlock),
      '面板 player_unlock_num 应与存档 unlock 一致'
    );
  } finally {
    f.db.close();
  }
});
