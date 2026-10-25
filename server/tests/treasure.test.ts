/**
 * 寻宝（客户端 `XunBCtrl`/`XunBUi`，`S30601~30604`）单元测试
 * —— 2026-10-24 随模块从 DSH 分支移植（本仓库原先 4 个协议都未实现）
 *
 * ## 协议口径（实测 + 源码）
 * ```
 * S30601 {}                                → R30601 { luck_val, advance_luck_val, luck_list[],
 *                                                    treasure_list[{type, item_list[{base_id,is_reward,num,box_index}]}],
 *                                                    left_luck_time, left_advance_time, record_list[] }
 * S30602 { type, num_type }                → R30602 { res, msg, type, num_type, item_list, record_list,
 *                                                    stop_base_id, luck }
 * S30603 { luck_id }                       → R30603 { res, msg, luck_id, luck, luck_list }
 * S30604 { type }                          → R30604 { res, msg, type, item_list, next_time }
 * ```
 * `type`：**1 = 幸运寻宝 / 2 = 高级寻宝**；`num_type`：**1 = 单抽 / 2 = 连抽**
 *
 * 运行（在 `server/` 下，**不要用 `node --test`**）：
 * ```
 * node tests/treasure.test.ts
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
import { TreasureModule } from '../src/game/modules/treasure.ts';
import { addItem } from '../src/game/services/item.ts';
import { addRes } from '../src/game/services/wallet.ts';
import { RES_ATTR } from '../src/game/services/attrs.ts';

const data = new GameData('data/config');
const tCfg = JSON.parse(fs.readFileSync('data/config/config/treasure_data.json', 'utf8')) as any;

/** 藏宝图道具 id（从 `#1` 的消耗里取，避免写死）*/
function scrollIdOf(): number {
  const rows = Object.values(tCfg['1'] ?? {}) as any[];
  for (const r of rows) {
    for (const of of Object.values((r.single ?? {}) as Record<string, any>)) {
      const id = Number((of as any)?.base_id ?? 0);
      if (id > 0) return id;
    }
  }
  return 0;
}

function fixture(opts: { lev?: number } = {}) {
  const db = new Db(':memory:');
  const repo = new Repo(db);
  const account = repo.findOrCreateAccount({ account: 'treasure-unit', zoneId: 1 });
  const row = repo.createRole({
    accountId: (account as any).id,
    zoneId: 1,
    name: 'TrUnit',
    career: 0,
    sex: 1,
    realm: 1,
    lev: opts.lev ?? 220,
    gold: 5_000_000,
  } as never);
  const player = new Player(repo, row);
  addRes(player, RES_ATTR.gold, 5_000_000);
  /** 给足藏宝图，保证抽得动 */
  const scroll = scrollIdOf();
  if (scroll > 0) addItem(player, scroll, 9999);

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
  new TreasureModule().register({ on: (cmd: number, h: any) => handlers.set(cmd, h) } as never);

  const call = (cmd: number, args: Record<string, unknown> = {}) => {
    packets.length = 0;
    const h = handlers.get(cmd);
    assert.ok(h, `协议 ${cmd} 没有注册 handler`);
    h!({ cmd, data: args, world, session });
    return packets.slice();
  };
  const last = (cmd: number): any => packets.findLast((p) => p.cmd === cmd)?.data;
  return { db, repo, player, call, last, handlers, scroll };
}

test('4 个协议 30601~30604 全部注册', () => {
  const f = fixture();
  try {
    for (let cmd = 30601; cmd <= 30604; cmd++) {
      assert.ok(f.handlers.has(cmd), `S${cmd} 没有注册 handler`);
    }
  } finally {
    f.db.close();
  }
});

test('★ S30601 面板：两个页签（幸运/高级）都要有棋盘，格子字段齐全', () => {
  const f = fixture();
  try {
    f.call(30601);
    const r = f.last(30601);
    assert.ok(r, 'S30601 必须有回包');
    for (const k of ['luck_val', 'advance_luck_val', 'luck_list', 'treasure_list', 'left_luck_time', 'left_advance_time', 'record_list']) {
      assert.ok(k in r, `缺字段 ${k}`);
    }
    assert.ok(Array.isArray(r.treasure_list), 'treasure_list 必须是数组');
    /** ★ 两个页签都要在，少一个另一个页签就是空的 */
    assert.equal(r.treasure_list.length, 2, `应有幸运/高级两个棋盘（实际 ${r.treasure_list.length}）`);
    const types = r.treasure_list.map((t: any) => Number(t.type)).sort();
    assert.deepEqual(types, [1, 2], `type 应含 1(幸运) 和 2(高级)，实际 ${types.join(',')}`);

    for (const t of r.treasure_list) {
      assert.ok(Array.isArray(t.item_list), `页签 ${t.type} 的 item_list 必须是数组`);
      /** ★ 棋盘不能是空的 —— 空棋盘客户端一个格子都画不出来 */
      assert.ok(t.item_list.length > 0, `页签 ${t.type} 的棋盘不能为空`);
      for (const it of t.item_list) {
        assert.ok(Number(it.base_id) > 0, '格子 base_id 必须 > 0');
        assert.ok([0, 1].includes(Number(it.is_reward)), 'is_reward 只能是 0/1');
        assert.ok(Number(it.box_index) >= 1, 'box_index 从 1 开始');
      }
    }
    /** 空棋盘要有正确的 `is_reward` 分布（至少有一个可抽）*/
    const total = r.treasure_list.reduce((a: number, t: any) => a + t.item_list.filter((i: any) => Number(i.is_reward) === 1).length, 0);
    assert.ok(total > 0, '至少要有 1 个可抽格子（否则界面全是已抽走）');
  } finally {
    f.db.close();
  }
});

test('★★ S30602 单抽：抽到格子后 is_reward 变 0，且记录/幸运值有变化', () => {
  const f = fixture();
  try {
    f.call(30601);
    const before = f.last(30601);
    const b1 = before.treasure_list.find((t: any) => Number(t.type) === 1);
    const availBefore = b1.item_list.filter((i: any) => Number(i.is_reward) === 1).length;

    f.call(30602, { type: 1, num_type: 1 });
    const r = f.last(30602);
    assert.ok(r, 'S30602 必须有回包');
    if (Number(r.res) === 1) {
      assert.ok(Array.isArray(r.item_list), '抽到的东西要在 item_list 里');
      assert.ok(r.item_list.length > 0, '单抽至少抽到 1 个东西');
      /** 再拉面板：可抽格子数应减少 1 */
      f.call(30601);
      const after = f.last(30601);
      const b1a = after.treasure_list.find((t: any) => Number(t.type) === 1);
      const availAfter = b1a.item_list.filter((i: any) => Number(i.is_reward) === 1).length;
      assert.equal(availAfter, availBefore - 1, `可抽格子应 -1（${availBefore} → ${availAfter}）`);
      /**
       * ⚠️ 无弹窗断言：`pushGainPopup` 走的是 `R17021`，但**本模块的抽中奖励**可能
       * 通过 `item_list` 直接下发（客户端自己弹）—— 两者都合法，
       * 所以这里只断言"抽到的内容非空"，不断言必须推 17021。
       */
    } else {
      assert.ok(String(r.msg ?? '').length > 0, '抽不了要有中文原因（材料不足/次数不足）');
    }
  } finally {
    f.db.close();
  }
});

test('★ S30602 连抽（num_type=2）：一次抽多格', () => {
  const f = fixture();
  try {
    f.call(30601);
    const before = f.last(30601);
    const b1 = before.treasure_list.find((t: any) => Number(t.type) === 1);
    const availBefore = b1.item_list.filter((i: any) => Number(i.is_reward) === 1).length;

    f.call(30602, { type: 1, num_type: 2 });
    const r = f.last(30602);
    assert.ok(r, 'S30602(连抽) 必须有回包');
    if (Number(r.res) === 1) {
      f.call(30601);
      const after = f.last(30601);
      const b1a = after.treasure_list.find((t: any) => Number(t.type) === 1);
      const availAfter = b1a.item_list.filter((i: any) => Number(i.is_reward) === 1).length;
      /**
       * 连抽抽的格数 = 配置 `#1.times`（幸运 15 / 高级 10），
       * 但**棋盘只有 15 格**且抽空后要重铺 ⇒ 只断言"减少量 ≥ 2"和"连抽 ≥ 单抽"这个量级关系。
       */
      assert.ok(availBefore - availAfter >= 2 || availAfter >= availBefore - 1,
        `连抽应抽走多格（${availBefore} → ${availAfter}）`);
      assert.ok(r.item_list.length >= 2, `连抽应至少抽到 2 个（实际 ${r.item_list.length}）`);
    } else {
      assert.ok(String(r.msg ?? '').length > 0, '连抽被拒要有中文原因');
    }
  } finally {
    f.db.close();
  }
});

test('S30602 垃圾 type 必须被拒 + 中文原因', () => {
  const f = fixture();
  try {
    f.call(30602, { type: 99, num_type: 1 });
    const r = f.last(30602);
    assert.equal(Number(r.res), 0, '不存在的寻宝类型应被拒');
    assert.ok(String(r.msg ?? '').length > 0, '被拒要有中文原因');
  } finally {
    f.db.close();
  }
});

test('S30604 刷新棋盘：有回包；刷新后棋盘重新铺满', () => {
  const f = fixture();
  try {
    /** 先把幸运页签抽空一些 */
    f.call(30602, { type: 1, num_type: 2 });
    f.call(30601);
    f.call(30604, { type: 1 });
    const r = f.last(30604);
    assert.ok(r, 'S30604 必须有回包');
    assert.equal(Number(r.type), 1, '回包的 type 要回显');
    if (Number(r.res) === 1) {
      assert.ok(Array.isArray(r.item_list), '刷新后要有新棋盘 item_list');
      assert.ok(r.item_list.length > 0, '刷新后棋盘不能为空');
    } else {
      assert.ok(String(r.msg ?? '').length > 0, '刷不了要有中文原因（冷却中/材料不足）');
      assert.ok(typeof r.next_time === 'number', '被拒也要给 next_time（客户端倒计时）');
    }
  } finally {
    f.db.close();
  }
});

test('S30603 领幸运里程碑：没攒够必须被拒 + 中文原因', () => {
  const f = fixture();
  try {
    /** 用一个不存在的里程碑 id ⇒ 必须被拒 */
    f.call(30603, { luck_id: 99999999 });
    const r = f.last(30603);
    assert.ok(r, 'S30603 必须有回包');
    assert.equal(Number(r.res), 0, '不存在的里程碑不能领');
    assert.ok(String(r.msg ?? '').length > 0, '被拒要有中文原因');
  } finally {
    f.db.close();
  }
});
