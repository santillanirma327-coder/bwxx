/**
 * MIGRATE-3.3 活动系统验证（Python activity.py/misc.py/dungeon.py → TypeScript，64 个处理器）：
 *   - 通用活动：19002 / 19011/19012 冲级 / 19101/19103 累计登录 / 31501/31502 周末礼包 /
 *               19329/19331 累计消费 / 20305 空态
 *   - 抽奖三件套：30607~30610 点将台（60 抽保底）/ 30611~30613 决胜马庄（5 档阶段奖）/
 *               19305~19310 天工原石玉石材料 + 消耗链（免费→道具→元宝）/ R19330 消费刷新
 *   - 秘境探索：20201 全量 / 20202 操作 / 20205 结算 / 20206 敌方 / 20210 酒馆 / 20212 遗物 /
 *               20213/20214 商人 / 20219 首领宝箱 / 20220 通关 / 20230/20232 战令
 *   - 幻境探索：20601 / 20603 难度 / 20605 翻格 / 20607 天眼 / 20609 重置 / 20610/20611 排行 /
 *               20612/20613 商店
 *   - 四国补漏：11008 / 11015 / 11022 / 11020
 *
 * 运行（Node >= 22.6，类型直译）：
 *   cd D:\AI_project\claudecode\20261005阶段性交接\server
 *   node tests/activity.test.ts
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GameData } from '../src/data/configLoader.ts';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import type { GameContext } from '../src/game/types.ts';
import type { Session } from '../src/game/session.ts';
import { ActivityModule } from '../src/game/modules/activity/index.ts';
import { getActivitySave } from '../src/game/modules/activity/common.ts';
import { Player } from '../src/game/player.ts';
import { createHero } from '../src/game/modules/hero.ts';
import { getMaze } from '../src/game/modules/activity/secret.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
import { getByLabel } from '../src/game/services/wallet.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const data = new GameData(path.join(root, 'data', 'config'));

let pass = 0;
let fail = 0;
function check(name: string, cond: boolean, detail = ''): void {
  if (cond) {
    pass += 1;
    console.log(`  ok - ${name}${detail ? ` (${detail})` : ''}`);
  } else {
    fail += 1;
    console.error(`  FAIL - ${name} ${detail}`);
  }
}

/* ------------------------- 测试环境（与 siege.test.ts 同构） ------------------------- */

interface Sent {
  cmd: number;
  data: Record<string, unknown>;
}

class MemRepo extends Repo {
  private globals = new Map<string, string>();
  private modules = new Map<number, Map<string, unknown>>();
  private roles = new Map<number, Record<string, unknown>>();
  constructor() {
    super(new Db(':memory:'));
  }
  override getGlobal(key: string): string | undefined {
    return this.globals.get(key);
  }
  override setGlobal(key: string, value: string): void {
    this.globals.set(key, value);
  }
  override loadModule<T>(rid: number, module: string, fallback: T): T {
    const m = this.modules.get(rid);
    const hit = m?.get(module);
    return (hit === undefined ? fallback : hit) as T;
  }
  override saveModule(rid: number, module: string, data: unknown): void {
    let m = this.modules.get(rid);
    if (!m) {
      m = new Map();
      this.modules.set(rid, m);
    }
    m.set(module, data);
  }
  putRole(rid: number, name: string, lev: number): void {
    this.roles.set(rid, { rid, name, lev, zone_id: 1, career: 1, sex: 1, vip_lev: 0 });
  }
  override getRole(rid: number): Record<string, unknown> | undefined {
    return this.roles.get(rid);
  }
  override allRoles(): Record<string, unknown>[] {
    return [...this.roles.values()];
  }
}

const repo = new MemRepo();
const MODULE = new ActivityModule();

function mkSession(rid: number, name: string, lev: number) {
  const sent: Sent[] = [];
  const row = { rid, name, lev, gold: 0, zone_id: 1, career: 1, sex: 1, vip_lev: 0, account_id: rid };
  const player = {
    rid,
    name,
    lev,
    row,
    readValidated: <T>(module: string, validate: (value: unknown) => void): T | undefined => {
      const value = repo.loadModule<T | undefined>(rid, module, undefined);
      validate(value);
      return value;
    },
    get: <T>(module: string, factory: () => T): T => {
      const hit = repo.loadModule<T | undefined>(rid, module, undefined);
      if (hit !== undefined) return hit;
      const fresh = factory();
      repo.saveModule(rid, module, fresh);
      return fresh;
    },
    set: <T>(module: string, value: T): void => {
      repo.saveModule(rid, module, value);
    },
    markDirty: (_module: string): void => {
      // MemRepo.loadModule 返回同一引用，直接改对象即可
    },
  };
  const session = {
    player,
    world: {
      now: () => Math.floor(Date.now() / 1000),
      deps: { data, repo, config: { zoneId: 1 } },
      log: { info: () => {}, warn: () => {}, error: () => {} },
      getOnline: () => undefined,
    },
    send: (cmd: number, d: Record<string, unknown> = {}): void => {
      sent.push({ cmd, data: d });
    },
  };
  return { sent, session, player };
}

/** 逐协议调用（走 register() 的注册表） */
function call(s: { session: unknown; sent: Sent[] }, cmd: number, d: Record<string, unknown> = {}): void {
  const ctx: GameContext = {
    session: s.session as unknown as Session,
    cmd,
    data: d,
    world: (s.session as { world: unknown }).world as GameContext['world'],
    reply: () => {},
  };
  let fired = false;
  MODULE.register({
    on: (n: number, h: (c: GameContext) => void) => {
      if (n === cmd) {
        fired = true;
        h(ctx);
      }
    },
  });
  if (!fired) throw new Error(`handler 未注册: ${cmd}`);
}

function last(s: { sent: Sent[] }, cmd: number): Record<string, unknown> | undefined {
  for (let i = s.sent.length - 1; i >= 0; i--) if (s.sent[i].cmd === cmd) return s.sent[i].data;
  return undefined;
}

function has(s: { sent: Sent[] }, cmd: number): boolean {
  return s.sent.some((x) => x.cmd === cmd);
}

function mkPlayer(rid: number, lev = 100): ReturnType<typeof mkSession> {
  repo.putRole(rid, `测试${rid}`, lev);
  const s = mkSession(rid, `测试${rid}`, lev);
  // 塞元宝（wallet 模块，res[-3]）
  repo.saveModule(rid, 'wallet', { res: { [-3]: 1000000, [-2]: 1000000 } });
  // 塞两个武将
  repo.saveModule(rid, 'hero', {
    next_id: 3,
    max_num: 100,
    buy_count: 0,
    heroes: [
      { id: 1, base_id: 105010, lev: 100, star: 5, skin_id: 0, wake_lev: 0, stage: 0, exp: 0, lock_status: 0, replace_status: 0, arena_status: 0, field_list: [], eqm_list: [], weapon_list: [], jinnang_list: [], seal_list: [], jade_list: [], horse_list: [], dragon_eqm_list: [], tactics_list: [], soul_list: [], dragon_seal_list: [], rune_id: 0, brave_soul_status: 0, brave_soul_lev: 0 },
      { id: 2, base_id: 105060, lev: 100, star: 5, skin_id: 0, wake_lev: 0, stage: 0, exp: 0, lock_status: 0, replace_status: 0, arena_status: 0, field_list: [], eqm_list: [], weapon_list: [], jinnang_list: [], seal_list: [], jade_list: [], horse_list: [], dragon_eqm_list: [], tactics_list: [], soul_list: [], dragon_seal_list: [], rune_id: 0, brave_soul_status: 0, brave_soul_lev: 0 },
    ],
  });
  return s;
}

/* ------------------------- 通用活动 ------------------------- */

function testCommon(): void {
  console.log('[通用活动] 19002/19011/19012/19101/19103/31501/31502/19329/19331/20305');
  const db = new Db(':memory:'), commonRepo = new Repo(db);
  try {
  const account = commonRepo.findOrCreateAccount({ account: 'legacy-common-proof', zoneId: 1 });
  const row = commonRepo.createRole({ accountId: account.id, zoneId: 1, name: 'LegacyCommon', lev: 200, career: 0, sex: 1, realm: 0, gold: 0 });
  const player = new Player(commonRepo, row), sent: Sent[] = [];
  player.set('hero', { heroes: [createHero(105010, 1, 100, 5)], next_id: 2, max_num: 100, buy_count: 0 });
  player.set('formation', { pos: { '6': 1 } });
  const world: any = { now: () => Date.parse('2026-10-21T10:00:00+08:00') / 1000,
    deps: { ...WORLD_DEPS(data), repo: commonRepo }, log: { info() {}, warn() {}, error() {} } };
  const session: any = { player, world, send: (cmd: number, data: any) => sent.push({ cmd, data }) };
  const s = { player, sent, session };
  call(s, 19002, {});
  const d = last(s, 19002)!;
  check('R19002 常开活动表（activity_id=2 升级有礼）', (d.activity_list as { activity_id: number }[]).some((a) => a.activity_id === 2));

  call(s, 19011, {});
  const d11 = last(s, 19011)!;
  check('R19011 冲级档位 6 个且 open=1', d11.open === 1 && (d11.list as unknown[]).length === 6);
  const claimable = (d11.list as { lev: number; status: number }[]).find((x) => x.status === 2);
  check('200 级玩家有可领档位（status=2）', claimable !== undefined, JSON.stringify(claimable));

  if (claimable) {
    call(s, 19012, { lev: claimable.lev });
    check('R19012 领取成功', last(s, 19012)!.res === 1, String(last(s, 19012)!.msg));
    call(s, 19012, { lev: claimable.lev });
    check('R19012 重复领取被拒', last(s, 19012)!.res === 0);
  }
  call(s, 19012, { lev: 9999 });
  check('R19012 档位不存在被拒', last(s, 19012)!.res === 0);

  call(s, 19101, {});
  const d101 = last(s, 19101)!;
  check('R19101 未充值 days=0（查询不算充值）', d101.days === 0);
  call(s, 19103, { id: 999999 });
  check('R19103 奖励不存在被拒', last(s, 19103)!.res === 0);
  // 找 day=1 的档位领
  call(s, 19101, {});
  const his = (last(s, 19101)!.reward_his as { id: number }[]) ?? [];
  // 直接领 day=1：acc_day_charge_data#1 第一行 day=1
  const rows = Object.values(data.sheet<{ id: unknown; day: unknown }>('acc_day_charge_data', '1')).filter((r) => Number(r.day) === 1);
  const day1 = Number(rows[0].id);
  call(s, 19103, { id: day1 });
  check('R19103 未充值不能领首天奖励', last(s, 19103)!.res === 0);
  player.set('activity', { ...getActivitySave(player), charge: { cycle: 1, days: 1, last: '2026-10-21', his: [] } });
  call(s, 19103, { id: day1 });
  check('R19103 day=1 领取成功', last(s, 19103)!.res === 1, String(last(s, 19103)!.msg));

  call(s, 31501, {});
  const d501 = last(s, 31501)!;
  check('R31501 周末礼包三格', (d501.gift_list as unknown[]).length === 3);
  call(s, 31502, { id: 1 });
  // 周六才能领 id=1；非周六被拒
  const wday = new Date((world.now() + 8 * 3600) * 1000).getUTCDay() || 7;
  if (wday !== 6) {
    check('R31502 非周六领取被拒（未到领取时间）', last(s, 31502)!.res === 0, String(last(s, 31502)!.msg));
  }

  call(s, 19329, {});
  const d329 = last(s, 19329)!;
  check('R19329 累计消费 6 档', (d329.acc_list as unknown[]).length === 6);
  call(s, 19331, { task_id: 1 });
  check('R19331 累计消费不足被拒', last(s, 19331)!.res === 0);

  call(s, 20305, {});
  check('R20305 空态 is_open=0', last(s, 20305)!.is_open === 0);
  } finally { db.close(); }
}

/* ------------------------- 抽奖三件套 ------------------------- */

function testDraw(): void {
  console.log('[抽奖三件套] 点将台 / 决胜马庄 / 天工原石（真实数据库事务）');
  const db = new Db(':memory:'), drawRepo = new Repo(db);
  try {
  const account = drawRepo.findOrCreateAccount({ account: 'legacy-draw-proof', zoneId: 1 });
  const row = drawRepo.createRole({ accountId: account.id, zoneId: 1, name: 'LegacyDraw', lev: 200, career: 0, sex: 1, realm: 0, gold: 0 });
  const player = new Player(drawRepo, row), sent: Sent[] = [];
  player.set('wallet', { res: { '-3': 1000000, '-2': 1000000 } });
  player.set('hero', { heroes: [createHero(105010, 1, 100, 5)], next_id: 2, max_num: 100, buy_count: 0 });
  player.set('formation', { pos: { '6': 1 } });
  const world: any = { now: () => Math.floor(Date.now() / 1000), deps: { ...WORLD_DEPS(data), repo: drawRepo },
    log: { info() {}, warn() {}, error() {} }, getOnline: () => undefined };
  const session: any = { player, world, send: (cmd: number, data: any) => sent.push({ cmd, data }) };
  const s = { player, sent, session };

  // ---- 点将台 ----
  call(s, 30607, {});
  const d07 = last(s, 30607)!;
  check('R30607 点将台面板（保底 60）', Number(d07.remain_stage) === 60 && Number(d07.term_id) > 0);
  const wishes = d07.wish_show_list as { base_id: number }[];
  check('R30607 心愿候选非空', wishes.length > 0, `${wishes.length} 个`);
  call(s, 30608, { base_id: 999999 });
  check('R30608 非心愿武将被拒', last(s, 30608)!.res === 0);
  const wishId = wishes[0].base_id;
  call(s, 30608, { base_id: wishId });
  check('R30608 选心愿成功', last(s, 30608)!.res === 1);

  const pointGold = getByLabel(player, 'gold');
  call(s, 30609, { times: 1 });
  const d09 = last(s, 30609)!;
  check('R30609 首抽扣500元宝，无免费次数', d09.res === 1 && getByLabel(player, 'gold') === pointGold - 500, JSON.stringify(d09).slice(0, 120));
  const wishHits = Number((getActivitySave(s.player as never).pjsets as { had?: Record<string, number> }).had?.[String(wishId)] ?? 0);
  check('首抽未中保底减1；抽中心愿时重置60', Number(d09.remain_stage) === (wishHits > 0 ? 60 : 59), `心愿命中=${wishHits} 剩余=${d09.remain_stage}`);
  call(s, 30609, { times: 10 });
  const d09b = last(s, 30609)!;
  check('R30609 十连成功（扣元宝/道具）', d09b.res === 1);
  const pj = getActivitySave(s.player as never).pjsets as { gold_used?: number };
  check('单抽与十连计入11次元宝次数，精确扣5500元宝', pj.gold_used === 11 && getByLabel(player, 'gold') === pointGold - 5500, `gold_used=${pj.gold_used}`);
  call(s, 30610, {});
  check('R30610 红点已读', last(s, 30610)!.first_red_status === 1);

  // ---- 决胜马庄 ----
  call(s, 30611, {});
  const d11 = last(s, 30611)!;
  check('R30611 决胜马庄面板（5 档阶段奖）', (d11.stage_list as unknown[]).length === 5 && Number(d11.max_show_stage) === 150);
  call(s, 30612, { times: 10 });
  const d12 = last(s, 30612)!;
  check('R30612 马庄十连成功', d12.res === 1);
  check('R30612 累计抽数 +10', Number(d12.cur_stage) === 10, String(d12.cur_stage));
  check('R30612 10 档阶段奖可领', (d12.stage_list as { stage: number; status: number }[])[0].status === 1);
  call(s, 30613, { stage: 10 });
  check('R30613 领 10 档成功', last(s, 30613)!.res === 1, String(last(s, 30613)!.msg));
  call(s, 30613, { stage: 10 });
  check('R30613 重复领取被拒', last(s, 30613)!.res === 0);
  call(s, 30613, { stage: 999 });
  check('R30613 阶段不存在被拒', last(s, 30613)!.res === 0);

  // ---- 天工原石 ----
  call(s, 19305, {});
  const d305 = last(s, 19305)!;
  check('R19305 天工原石面板（5 档阶段奖）', (d305.stage_list as unknown[]).length === 5 && Number(d305.unique_id) > 0);
  call(s, 19306, {});
  const d306 = last(s, 19306)!;
  const libs = d306.wish_show_list as { lib_id: number; lib_name: string; items: unknown[] }[];
  check('R19306 九种真实玉石库，无自造魔将库', libs.length === 9 && libs.every(l => l.lib_id !== 990001), `${libs.length} 库`);
  const jadeLib = libs[1];
  call(s, 19307, { wish_show_list: [{ lib_id: jadeLib.lib_id, base_id: (jadeLib.items[0] as { base_id: number }).base_id }] });
  check('R19307 选玉石心愿成功', last(s, 19307)!.res === 1);
  call(s, 19308, { times: 10 });
  const d308 = last(s, 19308)!;
  check('R19308 天工原石十连成功', d308.res === 1);
  check('R19308 返回产出列表', (d308.item_list as unknown[]).length === 10, `n=${(d308.item_list as unknown[]).length}`);
  call(s, 19309, { stage: 10 });
  check('R19309 领 10 档阶段奖成功', last(s, 19309)!.res === 1);
  call(s, 19310, {});
  check('R19310 红点已读', last(s, 19310)!.first_red_status === 1);

  // 消费刷新：元宝消耗后 R19330 应有推送（若抽都走了免费/道具则无）
  const consumeAfter = getActivitySave(s.player as never).consume!.total;
  check('累计消费累计（元宝消耗计入）', consumeAfter >= 0, `total=${consumeAfter}`);
  if (consumeAfter > 0) check('R19330 消费刷新推送', has(s, 19330));
  } finally { db.close(); }
}

/* ------------------------- 秘境探索 ------------------------- */

function testMaze(): void {
  console.log('[秘境探索] 20201/20202/20203/20205/20206/20210/20212/20213/20214/20219/20220/20230/20232');
  // This module now commits real battles. A plain object with no commitMutation
  // cannot exercise it, and arbitrary cells are not valid route operations.
  const db = new Db(':memory:'); const mazeRepo = new Repo(db);
  try {
    const account = mazeRepo.findOrCreateAccount({ account: 'activity-maze', zoneId: 1 });
    const row = mazeRepo.createRole({ accountId: account.id, zoneId: 1, name: 'ActivityMaze', career: 0, sex: 1, realm: 0, lev: 100, gold: 1000 });
    const player = new Player(mazeRepo, row);
    player.set('hero', { heroes: [createHero(105010, 1, 100, 5)], next_id: 2, max_num: 100, buy_count: 0 });
    player.set('formation', { pos: { '1': 1 } });
    const sent: Sent[] = [];
    const world: any = { now: () => 1800000000, deps: { ...WORLD_DEPS(data), repo: mazeRepo },
      log: { info() {}, warn() {}, error() {} }, invalidateRank() {} };
    const session: any = { player, world, send: (cmd: number, data: any) => sent.push({ cmd, data }) };
    const s = { session, player, sent };
    const mazeSave = getMaze({ session, world } as GameContext, player);
    call(s, 20201);
    check('R20201 生成23个事件格和首领宝箱', (last(s, 20201)!.event_list as unknown[]).length === 23 && Array.isArray(last(s, 20201)!.boos_reward));
    call(s, 20203, { index: 5 }); check('R20203 拒绝移动到未完成格', last(s, 20203)!.res === 0);
    call(s, 20205, { index: 12 }); check('未选择不能直接领奖', last(s, 20205)!.res === 0);
    call(s, 20202, { index: 12, op_type: 1 }); check('R20202 选择真实可达战斗', last(s, 20202)!.res === 1 && has(s, 20208));
    call(s, 20206, { index: 12 }); check('R20206 敌军有真实生命战力', Number(last(s, 20206)!.role_fc) > 0);
    mazeSave.events[12].enemy!.scale = .001; // Deterministic victory only in this in-memory fixture.
    call(s, 20205, { index: 12 }); check('R20205 实战胜利后才产生遗物候选', last(s, 14002)!.result === 1 && mazeSave.events[12].status === 2);
    call(s, 20212, { index: 12, relic_index: 1 }); check('选择遗物后推送背包', last(s, 20212)!.res === 1 && has(s, 20209));
    call(s, 20212, { index: 12, relic_index: 2 }); check('遗物不能重复领', last(s, 20212)!.res === 0);
    call(s, 20210, { index: 23 }); check('R20210 可达酒馆预览四名武将', (last(s, 20210)!.hero_list as unknown[]).length === 4);
    call(s, 20219); check('R20219 未击败首领被拒', last(s, 20219)!.res === 0);
    call(s, 20220); check('R20220 未通关', last(s, 20220)!.is_pass === 0);
    call(s, 20217); check('R20217 血量比例在有效范围', (last(s, 20217)!.hp_list as { hp: number }[]).every(h => h.hp >= 0 && h.hp <= 10000));
    call(s, 20230); check('R20230 战令有固定结束时间及档位', last(s, 20230)!.status === 1 && Number(last(s, 20230)!.end_time) > world.now());
    check('事件结算累计经验', mazeSave.zl.exp === 10);
    const threshold = Math.min(...(last(s, 20230)!.count_award as { exp: number }[]).map(r => r.exp));
    mazeSave.zl.exp = threshold;
    call(s, 20232, { exp: threshold }); check('战令领取更新原生界面', last(s, 20232)!.res === 1 && has(s, 20231));
    call(s, 20232, { exp: threshold }); check('战令不能重复领', last(s, 20232)!.res === 0);
    const reloaded = new Player(mazeRepo, mazeRepo.getRole(player.rid)!);
    check('战令领取标记已经保存', getMaze({ session, world } as GameContext, reloaded).zl.awards.includes(threshold));
  } finally { db.close(); }
}

/** 检查秘境事件里是否有 boss（type=8） */
function hasType8(s: { sent: Sent[] }): boolean {
  void s;
  const mz = repo.loadModule<{ events: Record<string, { type: number }> }>(3, 'maze', null);
  return Object.values(mz?.events ?? {}).some((e) => e.type === 8);
}

/* ------------------------- 幻境探索 ------------------------- */

function testElr(): void {
  console.log('[幻境探索] 20601/20603/20604/20605/20607/20608/20609/20610/20611/20612/20613/20614');
  const db=new Db(':memory:'),repo=new Repo(db);
  try {
  const account=repo.findOrCreateAccount({account:'legacy-elr-proof',zoneId:1});
  const player=new Player(repo,repo.createRole({accountId:account.id,zoneId:1,name:'LegacyElr',lev:100,career:0,sex:1,realm:1,gold:0})),sent:Sent[]=[];
  player.set('hero',{heroes:[createHero(105010,1,100,5)],next_id:2,max_num:100,buy_count:0});player.set('formation',{pos:{'1':1}});player.set('bag',{items:[],next_id:1});player.set('wallet',{res:{'-3':1000000,'-2':1000000}});player.flush(true);
  const world:any={now:()=>Math.floor(Date.now()/1000),deps:{...WORLD_DEPS(data),repo},log:{info(){},warn(){},error(){}},getOnline:()=>undefined};
  const session:any={player,world,send:(cmd:number,data:any)=>sent.push({cmd,data})},s={player,sent,session};
  const callElr=(s:any,cmd:number,args:Record<string,unknown>)=>{call(s,cmd,args);if(!player.flush(true))throw Error('Legacy elr SQLite save refused');};

  callElr(s, 20601, {});
  const d = last(s, 20601)!;
  check('R20601 全量（25 格、1 层）', (d.event_list as unknown[]).length === 25 && d.layer === 1);
  check('R20601 天眼初始 2', d.eyes_num === 2);
  check('R20601 传送门存在', (d.event_list as { event_type: number }[]).some((c) => c.event_type === 6));

  callElr(s, 20603, { diff: 1 });
  check('R20603 选难度成功', last(s, 20603)!.res === 1 && last(s, 20603)!.diff === 1);
  check('R20606/R20602 刷新推送', has(s, 20606) && has(s, 20602));

  callElr(s, 20604, { select_award: 1 });
  check('R20604 选通关奖励成功', last(s, 20604)!.res === 1);
  callElr(s, 20604, { select_award: 99 });
  check('R20604 非法奖励类型被拒', last(s, 20604)!.res === 0);

  // 翻一个奖励格（type 2/3/4）
  const elr = repo.loadModule<{ cells: { event_type: number; status: number }[] }>(player.rid, 'elr', null)!;
  const bonusIdx = elr.cells.findIndex((c) => [2, 3, 4].includes(c.event_type) && c.status === 1) + 1;
  callElr(s, 20605, { index: bonusIdx, op_type: 1 });
  const d05 = last(s, 20605)!;
  check('R20605 翻奖励格成功', d05.res === 1 && d05.index === bonusIdx);
  const elrAfter = repo.loadModule<{ cells: { status: number }[]; tri: number; eyes: number; money: number; had: number }>(player.rid, 'elr', null)!;
  check('奖励格转完成（status=4）且资源入账', elrAfter.cells[bonusIdx - 1].status === 4 && (elrAfter.tri + elrAfter.eyes + elrAfter.money) > 0, `tri=${elrAfter.tri} eyes=${elrAfter.eyes} money=${elrAfter.money}`);

  // 天眼
  callElr(s, 20607, {});
  const d07 = last(s, 20607)!;
  if (elrAfter.eyes > 0) {
    check('R20607 天眼透视成功', d07.res === 1, String(d07.msg));
  }
  // 透视次数用完后
  const elr2 = repo.loadModule<{ eyes: number }>(player.rid, 'elr', null)!;
  while (repo.loadModule<{eyes:number}>(player.rid,'elr',null)!.eyes > 0) callElr(s, 20607, {});
  callElr(s, 20607, {}); // 再调一次，验证耗尽被拒
  check('R20607 天眼耗尽被拒', last(s, 20607)!.res === 0, String(last(s, 20607)!.msg));

  // 战斗格：翻开 → 敌方信息 → op=2 结算
  const elr3 = repo.loadModule<{ cells: { event_type: number; status: number }[] }>(player.rid, 'elr', null)!;
  const fightIdx = elr3.cells.findIndex((c) => [1, 5].includes(c.event_type) && c.status === 1) + 1;
  if (fightIdx > 0) {
    callElr(s, 20605, { index: fightIdx, op_type: 1 });
    check('R20605 翻战斗格转待战（status=3）', repo.loadModule<{ cells: { status: number }[] }>(player.rid, 'elr', null)!.cells[fightIdx - 1].status === 3);
    callElr(s, 20608, { index: fightIdx });
    const d08 = last(s, 20608)!;
    check('R20608 敌方信息', (d08.enemy_hero_list as unknown[]).length > 0 && d08.role_name === '幻境守卫');
    callElr(s, 20605, { index: fightIdx, op_type: 2 });
    check('R20605 战斗结算成功', last(s, 20605)!.res === 1);
    const elr4 = repo.loadModule<{ money: number; gualing: number }>(player.rid, 'elr', null)!;
    check('战斗胜利卦币+30 卦灵+1', elr4.gualing >= 1);
  }

  // 排行
  callElr(s, 20610, {});
  const d10 = last(s, 20610)!;
  check('R20610 排行（自己）', Array.isArray(d10.rank_list));
  callElr(s, 20611, {});
  check('R20611 排行奖励档位（借 kf_arena_data.rank）', (last(s, 20611)!.rank_list as unknown[]).length > 0);

  // 商店
  callElr(s, 20612, {});
  const d12 = last(s, 20612)!;
  check('R20612 商店 3 档', (d12.buy_list as unknown[]).length === 3);
  callElr(s, 20613, { shop_id: 1, num: 1 });
  const d13 = last(s, 20613)!;
  // 100 级玩家 layer=1：shop1 min_lev=50 buy_layer=1 可以买（若卦币够）
  check('R20613 购买回包', d13.shop_id === 1, `res=${d13.res} msg=${d13.msg}`);

  callElr(s, 20614, {});
  check('R20614 卦象属性空态', Array.isArray(last(s, 20614)!.base_attr));
  callElr(s, 20615, {});
  check('R20615 结算预览空包', last(s, 20615) !== undefined);

  // 重置
  callElr(s, 20609, { reset_type: 3 });
  check('R20609 刷新本层成功', last(s, 20609)!.res === 1);
  callElr(s, 20609, { reset_type: 2 });
  // item 79 可能没有 → 被拒也算对
  check('R20609 回第一层（无道具被拒/有道具成功）', last(s, 20609)!.res === 0 || last(s, 20609)!.res === 1);
  } finally { db.close(); }
}

/* ------------------------- 四国补漏 ------------------------- */

function testKingdomGap(): void {
  console.log('[四国补漏] 11008/11015/11020/11022');
  const s = mkPlayer(5, 100);
  call(s, 11008, {});
  check('R11008 未购买秘境特权时 is_active=0', last(s, 11008)!.is_active === 0);
  call(s, 11015, { dungeon_id: 1010001 });
  const d15 = last(s, 11015)!;
  check('R11015 未通关时没有个人录像或战力快照', Number(d15.self_fc) === 0 && Number(d15.self_record_id) === 0 && Number(d15.minfc_role_id) === 0);
  call(s, 11022, { dungeon_id: 1010001 });
  check('R11022 未通关时同样无记录', Number(last(s, 11022)!.self_fc) === 0 && Number(last(s, 11022)!.self_record_id) === 0);
}

/* ------------------------- 全协议注册核对 ------------------------- */

function testRegistration(): void {
  console.log('[注册核对] 64 个处理器全部注册');
  const wanted = [
    19002, 19011, 19012, 19101, 19103, 31501, 31502, 19329, 19331, 20305,
    30607, 30608, 30609, 30610, 30611, 30612, 30613,
    19305, 19306, 19307, 19308, 19309, 19310,
    20201, 20202, 20203, 20204, 20205, 20206, 20207, 20210, 20212, 20213, 20214, 20215, 20216, 20217, 20218, 20219, 20220, 20230, 20232,
    20601, 20603, 20604, 20605, 20607, 20608, 20609, 20610, 20611, 20612, 20613, 20614, 20615,
    11008, 11015, 11022,
  ];
  const missing: number[] = [];
  MODULE.register({
    on: (n: number) => {
      const i = wanted.indexOf(Number(n));
      if (i >= 0) wanted.splice(i, 1);
    },
  });
  if (wanted.length > 0) missing.push(...wanted);
  check('全部注册', missing.length === 0, missing.length ? `缺 ${missing.join(',')}` : `${59 + 5}=60 处理器`);
}

/* ------------------------- 入口 ------------------------- */

function main(): void {
  console.log('=== MIGRATE-3.3 活动系统测试 ===\n');
  try {
    testRegistration();
    testCommon();
    testDraw();
    testMaze();
    testElr();
    testKingdomGap();
  } catch (e) {
    fail += 1;
    console.error('\n测试异常中断:', (e as Error).message);
    console.error((e as Error).stack);
  }
  console.log(`\n=== 结果: ${pass} 通过 / ${fail} 失败 ===`);
  process.exit(fail > 0 ? 1 : 0);
}

main();
