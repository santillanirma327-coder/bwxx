import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
import { getJadeMineSave, JadeMineModule } from '../src/game/modules/jadeMine.ts';

/**
 * ★★★ 2026-10-29 **旧存档结构迁移**的回归测试。
 *
 * ## 背景（用户实测报障）
 * 「玉石矿场」在 DSH 分支（另一条线）与本仓库里**共用同一个存档键 `'jadeMine'`**，
 * 但**结构完全不同**：
 * ```
 * DSH（旧）  : { mines: { "1": {item_id, shovel_id, end_time}, … }, freeAccelUsed, total }
 * 本仓库（新）: { slots: [{id, item_id, shovel_id, end_time}, …], firstClaimed,
 *               freeSpeedUsed, order: {…} }
 * ```
 * `player.get('jadeMine', 工厂)` 的**工厂只在"没有任何存档"时才跑** ✗
 * ⇒ 老存档进来时 `save.slots` 是 `undefined`
 * ⇒ `prepare()` 里 `save.slots.some(...)` 抛 `TypeError: Cannot read properties of undefined`
 * ⇒ 玩家看到「**矿场配置或保存失败，请重试**」✗
 *
 * ## 本测试锁住什么
 * ① 旧结构能被**原样迁移**（进度不丢：item_id / shovel_id / end_time）
 * ② `freeAccelUsed`(0/1) → `freeSpeedUsed`(boolean)
 * ③ 新字段补默认值、`order` 补默认对象
 * ④ **不删除**旧字段（`mines` / `total`）—— 保留迁移前元数据；不表示可直接切回旧实现
 * ⑤ 迁移**幂等**（每次读取都过一遍也不改变结果）
 * ⑥ 迁移后 `prepare()` 不再抛异常（即 `slots.some()` 可用）
 */

/** 牧冬真实存档里的 `jadeMine` 分片（原样抄自 `game.db`） */
const LEGACY = {
  mines: {
    '1': { item_id: 4000841, shovel_id: 4000004, end_time: 1791588628 },
    '2': { item_id: 4000305, shovel_id: 4000004, end_time: 1791588630 },
    '3': { item_id: 4000731, shovel_id: 4000004, end_time: 1791588629 },
    '4': { item_id: 4000721, shovel_id: 4000004, end_time: 1791588628 },
    '5': { item_id: 4000821, shovel_id: 4000004, end_time: 1791588627 },
    '6': { item_id: 4000204, shovel_id: 4000004, end_time: 1791588625 },
    '7': { item_id: 4000405, shovel_id: 4000016, end_time: 1791588623 },
    '8': { item_id: 4000531, shovel_id: 4000016, end_time: 1791588622 },
  },
  freeAccelUsed: 1,
  total: 54,
};

function fixture(seed?: Record<string, unknown>) {
  const data = new GameData('data/config');
  const db = new Db(':memory:');
  const repo = new Repo(db);
  const account = repo.findOrCreateAccount({ account: 'jadeLegacy', zoneId: 1 });
  const player = new Player(
    repo,
    repo.createRole({
      accountId: account.id, zoneId: 1, name: 'JadeLegacy', career: 0, sex: 1, realm: 0, lev: 200, gold: 0,
    }),
  );
  if (seed) player.set('jadeMine', structuredClone(seed) as never);
  const packets: { cmd: number; data: any }[] = [];
  const session: any = { player, world: null, send: (cmd: number, d: any) => packets.push({ cmd, data: d }) };
  const world: any = {
    deps: { ...WORLD_DEPS(data), repo },
    now: () => Date.parse('2026-10-29T12:00:00+08:00') / 1000,
    log: { info() {}, warn() {}, error() {} },
    getOnline: () => undefined,
    invalidateRank: () => {},
    createPlayer: () => player,
  };
  session.world = world;
  player.world = world;
  return { data, db, repo, player, session, world, packets };
}

test('legacy jadeMine save (mines map) migrates to slots without losing progress', () => {
  const f = fixture(LEGACY);
  try {
    const save = getJadeMineSave(f.player);

    /** ① slots 变成数组，8 个矿场都在 */
    assert.ok(Array.isArray(save.slots), 'slots 应该是数组');
    assert.equal(save.slots.length, 8, '8 个矿场都要搬过来');

    /** ② 进度原样保留 */
    const byId = new Map(save.slots.map((s) => [s.id, s]));
    assert.deepEqual(byId.get(1), { id: 1, item_id: 4000841, shovel_id: 4000004, end_time: 1791588628 });
    assert.deepEqual(byId.get(7), { id: 7, item_id: 4000405, shovel_id: 4000016, end_time: 1791588623 });
    assert.deepEqual(byId.get(8), { id: 8, item_id: 4000531, shovel_id: 4000016, end_time: 1791588622 });

    /** ③ freeAccelUsed(1) → freeSpeedUsed(true) */
    assert.equal(save.freeSpeedUsed, true, 'freeAccelUsed=1 应迁移成 freeSpeedUsed=true');

    /** ④ 新字段补默认值 */
    assert.equal(save.firstClaimed, false, 'firstClaimed 补 false');
    assert.ok(save.order && typeof save.order === 'object', 'order 补默认对象');
    assert.equal(save.order.period, '', 'order.period 默认空串');

    /** ⑤ 旧字段**不删除**（双向可切性） */
    const raw = f.player.get<Record<string, unknown>>('jadeMine', () => ({}));
    assert.ok(raw.mines, 'mines 应保留');
    assert.equal(raw.total, 54, 'total 应保留');
  } finally {
    f.db.close();
  }
});

test('jadeMine migration is idempotent and never throws for a legacy save', () => {
  const f = fixture(LEGACY);
  try {
    const first = JSON.stringify(getJadeMineSave(f.player));
    const second = JSON.stringify(getJadeMineSave(f.player));
    assert.equal(second, first, '再读一次结果应完全相同（幂等）');
  } finally {
    f.db.close();
  }
});

test('jadeMine panel no longer fails on a legacy save (the reported "矿场配置或保存失败")', () => {
  const f = fixture(LEGACY);
  try {
    const handlers = new Map<number, (ctx: any) => void>();
    new JadeMineModule().register({ on: (c: number, h: any) => handlers.set(c, h) } as any);

    /** 20101 = 面板信息（玩家进矿场时发的就是它，也是报障那一屏）*/
    const h = handlers.get(20101);
    assert.ok(h, '20101 应已注册');
    h!({ world: f.world, session: f.session, cmd: 20101, data: {} });

    const reply = f.packets.find((p) => p.cmd === 20101);
    assert.ok(reply, '20101 必须有回包（不能静默）');
    assert.notEqual(reply!.data?.res, 0, '不能回 res=0（那就是「矿场配置或保存失败」）');

    /** 矿场列表要给全，且带上迁移过来的进度 */
    const list = reply!.data?.list;
    assert.ok(Array.isArray(list), 'list 应是数组');
    assert.equal(list.length, 8, '8 个矿场都要下发');
    const one = list.find((s: any) => Number(s.id) === 1);
    assert.equal(Number(one?.item_id), 4000841, '迁移过来的 item_id 要下发给客户端');
  } finally {
    f.db.close();
  }
});

test('fresh jadeMine save (no legacy data) still works', () => {
  const f = fixture();
  try {
    const save = getJadeMineSave(f.player);
    assert.ok(Array.isArray(save.slots), '全新存档 slots 应为数组');
    assert.equal(save.slots.length, 0, '全新存档还没按配置补齐');
    assert.equal(save.freeSpeedUsed, false, '全新存档 freeSpeedUsed=false');
    assert.equal(save.firstClaimed, false, '全新存档 firstClaimed=false');
  } finally {
    f.db.close();
  }
});


test('legacy integer claim flags retain the already-claimed first shovel', () => {
  const f = fixture({ mines: {}, freeAccelUsed: 0, firstClaimed: 1 });
  try { assert.equal(getJadeMineSave(f.player).firstClaimed, true); }
  finally { f.db.close(); }
});

test('legacy mine migration rejects fractional or aliased slots without duplicating rewards', () => {
  for (const key of ['1.5', '01']) {
    const f = fixture({ mines: { '1': LEGACY.mines['1'], [key]: LEGACY.mines['1'] } });
    try { assert.throws(() => getJadeMineSave(f.player), /矿位/); }
    finally { f.db.close(); }
  }
});

test('invalid old mine values cannot be truncated into a different reward or finish time', () => {
  for (const value of [-1, 1.5, 'broken']) {
    const f = fixture({ mines: { '1': { ...LEGACY.mines['1'], item_id: value } } });
    try { assert.throws(() => getJadeMineSave(f.player), /矿场存档/); }
    finally { f.db.close(); }
  }
});


test('legacy mining progress commits once and remains collected after a cold player load', () => {
  const f = fixture(LEGACY);
  try {
    f.player.flush(true);
    const handlers = new Map<number, (ctx: any) => void>();
    new JadeMineModule().register({ on: (cmd: number, fn: any) => handlers.set(cmd, fn) } as any);
    const call = (cmd: number) => { f.packets.length = 0; handlers.get(cmd)!({ world: f.world, session: f.session, cmd, data: {} }); };
    call(20101);
    assert.equal((f.repo.loadModule(f.player.rid, 'jadeMine', null) as any).slots.length, 8);
    call(20106); assert.equal(f.packets.find(p => p.cmd === 20106)?.data.res, 1);
    const after = f.repo.loadModule(f.player.rid, 'bag', null);
    f.session.player = new Player(f.repo, f.repo.getRole(f.player.rid)!);
    call(20106); assert.equal(f.packets.find(p => p.cmd === 20106)?.data.res, 0);
    assert.deepEqual(f.repo.loadModule(f.player.rid, 'bag', null), after);
    assert.ok(getJadeMineSave(f.session.player).slots.every(s => s.item_id === 0 && s.shovel_id === 0));
  } finally { f.db.close(); }
});

test('bad legacy slot migration rejects the panel and restores memory and SQLite', () => {
  const seed = { mines: { '1': LEGACY.mines['1'], '01': LEGACY.mines['1'] }, freeAccelUsed: 1 };
  const f = fixture(seed);
  try {
    f.player.flush(true);
    const handlers = new Map<number, (ctx: any) => void>();
    new JadeMineModule().register({ on: (cmd: number, fn: any) => handlers.set(cmd, fn) } as any);
    handlers.get(20101)!({ world: f.world, session: f.session, cmd: 20101, data: {} });
    assert.equal(f.packets.find(p => p.cmd === 20101)?.data.res, 0);
    assert.deepEqual(f.player.read('jadeMine'), seed);
    assert.deepEqual(f.repo.loadModule(f.player.rid, 'jadeMine', null), seed);
    assert.equal(f.packets.some(p => p.cmd === 17021), false);
  } finally { f.db.close(); }
});
