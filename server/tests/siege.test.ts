/**
 * MIGRATE-3.2 攻城略地模块验证（Python systems/siege.py 34 个协议 → TypeScript）：
 *   - 主面板 31901：进场分配阵营 / 17 城 4 大本营归属 / 指挥者 / reward_time
 *   - 布阵 31911 → 队伍列表 31912 → 派遣攻城 31914（伤害累积/占领/积分/军功）
 *   - 榜单 31902/31903/31904/31905/31908/31909/31910
 *   - 指挥者 31918/31917/31919(R31924)/31921
 *   - 霸业之证 31881/31882/31890(R31893)/31886/31889(R31883)/31887/31888 + GM 战令进阶
 *   - 活跃任务 19410/19412(R19411/R19414)/19413
 *   - 结算 31928（跨周期自动结算 → 快照领奖 → 重复领被拒）
 *
 * 运行（Node >= 22.6，类型直译）：
 *   cd D:\AI_project\claudecode\20261005阶段性交接\server
 *   node tests/siege.test.ts
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GameData } from '../src/data/configLoader.ts';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import type { GameContext } from '../src/game/types.ts';
import type { Session } from '../src/game/session.ts';
import { SiegeModule } from '../src/game/modules/siege.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const data = new GameData(path.join(root, 'data', 'config'));
// This scenario exercises an active season (days 1..25), independent of the wall clock.
const TEST_NOW = new Date(2026, 9, 20, 10, 0, 0).getTime() / 1000;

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

/* ------------------------- 测试环境 ------------------------- */

interface Sent {
  cmd: number;
  data: Record<string, unknown>;
}

/** 内存 repo（不碰磁盘），带 global_kv / role_module 语义 */
class MemRepo extends Repo {
  private globals = new Map<string, string>();
  private modules = new Map<string, Map<string, unknown>>();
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
  /** 测试辅助：塞一个假角色行（World 层用不到，只有 repo.getRole 需要） */
  putRole(rid: number, name: string, lev: number): void {
    this.roles.set(rid, { rid, name, lev, zone_id: 1, career: 1, sex: 1 });
  }
  override getRole(rid: number): Record<string, unknown> | undefined {
    return this.roles.get(rid);
  }
  override allRoles(): Record<string, unknown>[] {
    return [...this.roles.values()];
  }
}

const repo = new MemRepo();

/** 在线会话表（R31922/R31924 推送目标；send 都进各自 sent） */
const onlineSessions = new Map<number, { sent: Sent[]; send: (cmd: number, d?: Record<string, unknown>) => void }>();

/** 模拟 Session + Player（只实现 SiegeModule 用到的接口） */
function mkSession(rid: number, name: string, lev: number, gold = 0) {
  const sent: Sent[] = [];
  const row = { rid, name, lev, gold, zone_id: 1, career: 1, sex: 1, account_id: rid };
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
    markDirty: (module: string): void => {
      // 内存环境：立即落盘
      const m = (repo as unknown as { modules: Map<number, Map<string, unknown>> }).modules.get(rid);
      // markDirty 后的值已在 player.set/直接改对象上 —— 这里通过 saveModule 落一次最新值
      // 但 SiegeModule 是直接改 player.get() 返回的对象，所以这里什么都不做，
      // MemRepo.loadModule 返回的是同一个引用 ✓
      void module;
    },
    peek: <T>(module: string): T | undefined => repo.loadModule<T | undefined>(rid, module, undefined),
    read: <T>(module: string): T | undefined => repo.loadModule<T | undefined>(rid, module, undefined),
    // Legacy happy-path fixture; rollback is covered with real Player/SQLite in siegeCombat.test.ts.
    commitMutation: <T>(action: () => T): T => repo.transaction(action),
    afterCommit: (action: () => void): void => action(),
  };
  const session = {
    player,
    world: {
      now: () => TEST_NOW,
      deps: { data, repo, config: { zoneId: 1 } },
      log: { info: () => {}, warn: () => {}, error: () => {} },
      getOnline: (rid2: number) => onlineSessions.get(rid2) as unknown,
    },
    send: (cmd: number, d: Record<string, unknown> = {}): void => {
      sent.push({ cmd, data: d });
    },
  };
  onlineSessions.set(rid, session as unknown as { sent: Sent[]; send: (cmd: number, d?: Record<string, unknown>) => void });
  return { sent, session, player };
}

function call(s: { session: unknown; sent: Sent[] }, cmd: number, d: Record<string, unknown> = {}): void {
  const mod = new SiegeModule();
  const ctx: GameContext = {
    session: s.session as unknown as Session,
    cmd,
    data: d,
    world: (s.session as { world: unknown }).world as GameContext['world'],
    reply: () => {},
  };
  const reg = {
    on: (_n: number, h: (c: GameContext) => void) => h(ctx),
  };
  // 逐协议调用：借用 register() 的注册表直接触发对应 handler
  let fired = false;
  reg.on = (n: number, h: (c: GameContext) => void) => {
    if (n === cmd) {
      fired = true;
      h(ctx);
    }
  };
  mod.register(reg);
  if (!fired) throw new Error(`handler 未注册: ${cmd}`);
}

function last(s: { sent: Sent[] }, cmd: number): Record<string, unknown> | undefined {
  for (let i = s.sent.length - 1; i >= 0; i--) if (s.sent[i].cmd === cmd) return s.sent[i].data;
  return undefined;
}

function has(s: { sent: Sent[] }, cmd: number): boolean {
  return s.sent.some((x) => x.cmd === cmd);
}

/** 造一个有 2 个武将的测试玩家（heroes 直接写进内存 repo 的 hero 模块存档） */
function mkPlayerWithHeroes(rid: number, name: string, lev: number, heroFcLev = 100) {
  repo.putRole(rid, name, lev);
  const s = mkSession(rid, name, lev);
  // 放两只武将（lev 高一点 fc 才够攻城判定）
  repo.saveModule(rid, 'hero', {
    next_id: 3,
    max_num: 100,
    buy_count: 0,
    heroes: [
      { id: 1, base_id: 105010, lev: heroFcLev, star: 5, skin_id: 0, wake_lev: 0, stage: 0, exp: 0, lock_status: 0, replace_status: 0, arena_status: 0, field_list: [], eqm_list: [], weapon_list: [], jinnang_list: [], seal_list: [], jade_list: [], horse_list: [], dragon_eqm_list: [], tactics_list: [], soul_list: [], dragon_seal_list: [], rune_id: 0, brave_soul_status: 0, brave_soul_lev: 0 },
      { id: 2, base_id: 105060, lev: heroFcLev, star: 5, skin_id: 0, wake_lev: 0, stage: 0, exp: 0, lock_status: 0, replace_status: 0, arena_status: 0, field_list: [], eqm_list: [], weapon_list: [], jinnang_list: [], seal_list: [], jade_list: [], horse_list: [], dragon_eqm_list: [], tactics_list: [], soul_list: [], dragon_seal_list: [], rune_id: 0, brave_soul_status: 0, brave_soul_lev: 0 },
    ],
  });
  return s;
}

/* ------------------------- 用例 ------------------------- */

function testMainPanel(): void {
  console.log('[主面板] S31901 -> 17 城 4 阵营 + 自动分配阵营');
  const s = mkPlayerWithHeroes(1, 't', 80);
  call(s, 31901, { type: 0 });
  const d = last(s, 31901)!;
  check('R31901 已回', d !== undefined);
  check('17 座城池', Array.isArray(d.city_list) && d.city_list.length === 17, `n=${(d.city_list as unknown[]).length}`);
  const base: Record<number, number> = {};
  for (const c of d.city_list as { city_id: number; realm: number }[]) {
    if (c.city_id <= 4) base[c.city_id] = c.realm;
  }
  check('4 大本营初始各归魏蜀吴群', JSON.stringify(base) === JSON.stringify({ 1: 1, 2: 2, 3: 3, 4: 4 }));
  check('其余城初始无归属', (d.city_list as { city_id: number; realm: number }[]).every((c) => c.city_id > 4 ? c.realm === 0 : true));
  check('首个玩家自动分配阵营 1(魏)', d.my_realm === 1);
  check('阵营首个成员成为指挥者', d.is_leader === 1 && d.leader_name === 't');
  check('can_see=1 / 尚未布阵', d.can_see === 1 && d.is_embattle === 0);
  check('初始本阵营公告为空', d.annoucement === '');
  check('赛季起止时间有效', Number(d.open_time) > 0 && Number(d.end_time) > Number(d.open_time));
  check('reward_time=0（无结算快照）', d.reward_time === 0);

  const s2 = mkPlayerWithHeroes(2, '老二', 80);
  call(s2, 31901, { type: 0 });
  check('第二个玩家自动分配阵营 2(蜀)', last(s2, 31901)!.my_realm === 2);
}

function testEmbattleAndAttack(): void {
  console.log('[布阵+攻城] S31911 -> S31912 -> S31914 伤害累积/占领');
  const s = mkPlayerWithHeroes(1, 't', 80);
  call(s, 31901, { type: 0 });

  call(s, 31911, { list: [{ type: 41, city_id: 0, pos_list: [{ pos: 1, id: 1 }, { pos: 2, id: 2 }] }] });
  check('R31911 布阵成功', last(s, 31911)!.res === 1, String(last(s, 31911)!.msg));

  call(s, 31912, {});
  const d = last(s, 31912)!;
  const list = d.embattle_list as { type: number; fc: number; pos_list: unknown[]; unlock_lev: number }[];
  check('R31912 三支队伍槽位', list.length === 3);
  check('队伍一有阵容且 fc>0', list[0].type === 41 && list[0].fc > 0 && list[0].pos_list.length === 2, `fc=${list[0].fc}`);
  check('队伍二 120 级解锁', list[1].unlock_lev === 120);

  call(s, 31901, { type: 0 });
  check('布阵后 is_embattle=1', last(s, 31901)!.is_embattle === 1);

  // 派遣到 5 号城（4 级城）-> 触发攻城
  call(s, 31914, { city_id: 5, type: 41 });
  const r = last(s, 31914)!;
  check('R31914 攻城成功', r.res === 1 && String(r.msg).includes('伤害'), String(r.msg));
  check('推送 R31922 城池刷新（在线成员）', has(s, 31922));

  const g = JSON.parse(repo.getGlobal('siege')!) as { cities: Record<string, { dmg: Record<string, number>; owner: number }>; dmg_rank: Record<string, number>; score: Record<string, number> };
  const dmg = g.cities['5'].dmg['1'] ?? 0;
  const combat = (g.cities['5'] as unknown as { combats: { recordId: number }[] }).combats[0];
  const record = repo.getBattleRecord(1, combat.recordId)!;
  const stats = [...record.hero_stat as Record<string, number>[], ...record.ga_stat as Record<string, number>[]];
  check('阵营1伤害累积 = 真实战报伤害', dmg > 0 && dmg === stats.filter(s => s.group === 1).reduce((sum, s) => sum + s.total_dmg, 0), `dmg=${dmg}`);
  check('个人伤害榜累积', (g.dmg_rank['1'] ?? 0) === dmg);
  check('伤害最高阵营占领', g.cities['5'].owner === 1);
  check('占领 4 级城阵营积分 +200', (g.score['1'] ?? 0) === 200);

  // 榜单
  call(s, 31904, { city_id: 5 });
  const d4 = last(s, 31904)!;
  const realmList = d4.realm_list as { rank: number; dmg: number | bigint }[];
  check('R31904 四阵营榜', realmList.length === 4 && d4.my_realm === 1);
  check('阵营榜按伤害降序', Number(realmList[0].dmg) >= Number(realmList[realmList.length - 1].dmg) && realmList[0].rank === 1);
  check('R31904 dmg 是 BigInt(int64)', typeof realmList[0].dmg === 'bigint');
  call(s, 31905, { city_id: 5 });
  const d5 = last(s, 31905)!;
  check('R31905 个人榜含自己名次与伤害', Number(d5.my_rank) >= 1 && Number(d5.my_dmg) > 0);
}

function testDefenseAndDetails(): void {
  console.log('[驻防/详情] 己方城派遣=驻防；31902/31903/31906/31907/31908/31909/31910');
  const s = mkPlayerWithHeroes(1, 't', 80);
  call(s, 31901, { type: 0 });
  call(s, 31911, { list: [{ type: 41, city_id: 5, pos_list: [{ pos: 1, id: 1 }] }] });
  call(s, 31914, { city_id: 5, type: 41 }); // 第一次攻占
  const g1 = JSON.parse(repo.getGlobal('siege')!) as { cities: Record<string, { dmg: Record<string, number> }> };
  const dmg0 = g1.cities['5'].dmg['1'] ?? 0;
  call(s, 31914, { city_id: 5, type: 41 }); // 第二次 = 驻防
  check('己方掌控的城派遣=驻防不攻城', last(s, 31914)!.res === 1 && String(last(s, 31914)!.msg).includes('派遣'), String(last(s, 31914)!.msg));
  const g2 = JSON.parse(repo.getGlobal('siege')!) as { cities: Record<string, { dmg: Record<string, number> }> };
  check('驻防不累积伤害', (g2.cities['5'].dmg['1'] ?? 0) === dmg0);

  call(s, 31902, { city_id: 5, cli_flag: 1 });
  const d2 = last(s, 31902)!;
  check('R31902 城池详情回显归属与 cli_flag', d2.city_id === 5 && d2.cli_flag === 1 && d2.realm === 1);
  call(s, 31903, { city_id: 5, combat_seq: 1 });
  check('R31903 原生Boss战报模式', last(s, 31903)!.total_combat_seq === -1 && (last(s, 31903)!.combat_list as unknown[]).length > 0);
  call(s, 31906, { city_id: 5, id: 1 });
  check('R31906 存在出战快照', Array.isArray(last(s, 31906)!.role_list) && (last(s, 31906)!.role_list as unknown[]).length > 0);
  call(s, 31907, { city_id: 5, id: 1 });
  check('R31907 回空阵容', Array.isArray(last(s, 31907)!.role_list));
  call(s, 31908, {});
  const d8 = last(s, 31908)!;
  check('R31908 阵营积分榜', (d8.rank_list as unknown[]).length === 4 && Number(d8.my_rank) >= 1 && Number(d8.my_score) > 0);
  call(s, 31909, {});
  const d9 = last(s, 31909)!;
  check('R31909 个人伤害榜含自己', Number(d9.my_rank) >= 1 && Number(d9.my_dmg) > 0);
  call(s, 31910, {});
  check('R31910 击杀榜已删除回空', Array.isArray(last(s, 31910)!.rank_list) && (last(s, 31910)!.rank_list as unknown[]).length === 0);
}

function testLeaderOps(): void {
  console.log('[指挥者] S31919 标记+R31924 / S31921 公告 / S31918 门槛 / S31917 回读');
  const s = mkPlayerWithHeroes(1, 't', 80); // 阵营 1 指挥者
  const s2 = mkPlayerWithHeroes(2, '老二', 80); // 阵营 2 指挥者
  call(s, 31901, { type: 0 });
  call(s2, 31901, { type: 0 });

  call(s, 31919, { city_id: 6, flag: 1 });
  const r = last(s, 31919)!;
  check('标记成功', r.res === 1 && r.city_id === 6 && r.flag === 1);
  check('R31924 标记通知（推给同阵营在线成员）', has(s, 31924) && last(s, 31924)!.city_id === 6);

  call(s, 31901, { type: 0 });
  const c6 = (last(s, 31901)!.city_list as { city_id: number; is_flag: number }[]).find((c) => c.city_id === 6)!;
  check('主面板显示本方标记', c6.is_flag === 1);
  call(s2, 31901, { type: 0 });
  const c6b = (last(s2, 31901)!.city_list as { city_id: number; is_flag: number }[]).find((c) => c.city_id === 6)!;
  check('其他阵营看不到我方标记', c6b.is_flag === 0);

  call(s, 31921, { annoucement: '今晚集中打洛阳' });
  check('指挥者改公告成功', last(s, 31921)!.res === 1 && last(s, 31921)!.annoucement === '今晚集中打洛阳');
  // 同阵营第二个成员（rid=7，非指挥者）改公告被拒
  // 注：新阵营的第一个成员自动成为该阵营指挥者，所以要造「第二个加入同阵营」的玩家
  // rid=5 → 阵营3(指挥者)、rid=6 → 阵营4(指挥者)、rid=7 → 阵营1(非指挥者)
  const s5 = mkPlayerWithHeroes(5, '老五', 80);
  call(s5, 31901, { type: 0 });
  const s6 = mkPlayerWithHeroes(6, '老六', 80);
  call(s6, 31901, { type: 0 });
  const s7 = mkPlayerWithHeroes(7, '老七', 80);
  call(s7, 31901, { type: 0 }); // 加入人数最少且序号最小的阵营 1
  check('老七加入阵营1且不是指挥者', last(s7, 31901)!.my_realm === 1 && last(s7, 31901)!.is_leader === 0);
  call(s7, 31921, { annoucement: 'hack' });
  check('非指挥者改公告被拒', last(s7, 31921)!.res === 0);

  call(s, 31918, { min_lev: 80, min_fc: 1000 });
  check('指挥者设置门槛成功', last(s, 31918)!.res === 1);
  call(s, 31917, {});
  check('R31917 门槛回读', last(s, 31917)!.min_lev === 80 && last(s, 31917)!.min_fc === 1000);
  call(s, 31918, { min_lev: 0, min_fc: 0 }); // 恢复默认

  call(s, 31916, { city_id: 5 });
  check('R31916 城内玩家列表回包', last(s, 31916)!.city_id === 5 && Array.isArray(last(s, 31916)!.role_list));
}

function testOrder(): void {
  console.log('[霸业之证] S31881/S31882 + 任务领奖/等级领奖/买级/GM进阶');
  const s = mkPlayerWithHeroes(1, 't', 80, 100);
  // 直接往钱包塞元宝（MemRepo 的 wallet 模块）
  repo.saveModule(1, 'wallet', { res: { [-3]: 10000 } });
  call(s, 31901, { type: 0 }); // login 任务 +1

  call(s, 31881, {});
  const d = last(s, 31881)!;
  check('R31881 战令 1 级', d.id === 1 && d.status === 1 && d.lev === 1);
  check('50 级等级奖励表', (d.lev_award_list as unknown[]).length === 50);
  check('每级 1000 经验', (d.lev_award_list as { exp: number }[])[0].exp === 1000);

  call(s, 31882, {});
  const d2 = last(s, 31882)!;
  check('日/周/赛季任务下发', (d2.daily_tasks as unknown[]).length === 5 && (d2.week_tasks as unknown[]).length === 8 && (d2.month_tasks as unknown[]).length === 9, `日${(d2.daily_tasks as unknown[]).length}/周${(d2.week_tasks as unknown[]).length}/月${(d2.month_tasks as unknown[]).length}`);
  const login = (d2.daily_tasks as { id: number; status: number; value: number }[]).find((t) => t.id === 1)!;
  check('登录任务可领取', login.status === 1 && login.value === 1);

  call(s, 31890, { id: 1 });
  check('R31890 领取成功', last(s, 31890)!.res === 1, String(last(s, 31890)!.msg));
  check('R31893 刷新每日任务', has(s, 31893));
  const order = (repo.loadModule<{ order: { exp: number; lev: number } }>(1, 'siege', null))!.order;
  check('霸业经验 +200', order.exp === 200, String(order.exp));
  call(s, 31890, { id: 1 });
  check('重复领取被拒', last(s, 31890)!.res === 0);

  // 买 2 级: 600/级
  call(s, 31886, { num: 2 });
  check('元宝买 2 级成功', last(s, 31886)!.res === 1 && order.lev === 3, `lev=${order.lev}`);
  const wallet = repo.loadModule<{ res: Record<string, number> }>(1, 'wallet', { res: {} });
  check('扣 1200 元宝', (wallet.res['-3'] ?? 0) === 10000 - 1200, String(wallet.res['-3']));

  // GM 战令进阶
  const msg = SiegeModule.gmAdvanceOrder(s.player as never, TEST_NOW);
  check('GM 战令进阶 is_adv 已激活 + 直升 10 级', order.is_adv === 1 && order.lev === Math.min(50, 3 + 10), `lev=${order.lev} msg=${msg}`);
  const msg2 = SiegeModule.gmAdvanceOrder(s.player as never, TEST_NOW);
  check('重复购买进阶被拒', msg2.includes('已激活'));

  // 领 1 级等级奖励（军功 50，进阶后再领一份元宝 20）
  const w0 = (repo.loadModule<{ res: Record<string, number> }>(1, 'wallet', { res: {} })).res['-89'] ?? 0;
  call(s, 31889, { lev: 1 });
  check('R31889 等级奖励领取成功', last(s, 31889)!.res === 1, String(last(s, 31889)!.msg));
  const w1 = (repo.loadModule<{ res: Record<string, number> }>(1, 'wallet', { res: {} })).res['-89'] ?? 0;
  check('军功 +50 入账（进阶双档只给军功，元宝档进背包/钱包）', w1 - w0 === 50, `${w0} -> ${w1}`);
  check('R31883 刷新等级奖励状态', has(s, 31883));
  call(s, 31889, { lev: 1 });
  check('等级奖励重复领取被拒', last(s, 31889)!.res === 0);
  call(s, 31889, { lev: 20 });
  check('未达到等级领取被拒', last(s, 31889)!.res === 0);

  call(s, 31887, {});
  check('R31887 每周奖励领取', last(s, 31887)!.res === 1, String(last(s, 31887)!.msg));
  call(s, 31887, {});
  check('R31887 重复领取被拒', last(s, 31887)!.res === 0);
}

function testActivity(): void {
  console.log('[活跃任务] S19410/S19412/S19413');
  const s = mkPlayerWithHeroes(1, 't', 80);
  call(s, 31901, { type: 0 }); // login 进度
  call(s, 19410, { activity_id: 5401 });
  const d = last(s, 19410)!;
  check('R19410 活动开启', d.activity_id === 5401 && d.status === 1);
  check('6 个活跃任务', (d.task_list as unknown[]).length === 6 && d.finish_num_max === 6);
  const login = (d.task_list as { id: number; status: number; progress: number }[]).find((t) => t.id === 540101)!;
  check('登录任务可领取', login.status === 1 && login.progress === 1);
  check('3 档活跃宝箱', (d.progress_list as unknown[]).length === 3);
  call(s, 19410, { activity_id: 12345 });
  check('非攻城活动 id 不回包', last(s, 19410)!.activity_id === 5401); // 仍是上一次

  call(s, 19412, { id: 540101 });
  check('R19412 领取成功', last(s, 19412)!.res === 1);
  check('R19411 推送任务已领取', (last(s, 19411)!.status as number) === 2);
  const w = repo.loadModule<{ res: Record<string, number> }>(1, 'wallet', { res: {} });
  check('军功奖励入账', (w.res['-89'] ?? 0) >= 100, String(w.res['-89']));

  call(s, 19412, { id: 540106 });
  check('未完成任务领取被拒', last(s, 19412)!.res === 0);

  call(s, 19413, { reward_num: 2 });
  check('宝箱条件不足被拒', last(s, 19413)!.res === 0);
  // 手动补满 2 个已领任务后领宝箱
  const rs = repo.loadModule<{ act: { claimed: number[] } }>(1, 'siege', null)!;
  rs.act.claimed = [540101, 540102];
  const gold0 = (repo.loadModule<{ res: Record<string, number> }>(1, 'wallet', { res: {} })).res['-3'] ?? 0;
  call(s, 19413, { reward_num: 2 });
  check('宝箱领取成功', last(s, 19413)!.res === 1, String(last(s, 19413)!.msg));
  const gold1 = (repo.loadModule<{ res: Record<string, number> }>(1, 'wallet', { res: {} })).res['-3'] ?? 0;
  check('宝箱元宝 +200', gold1 - gold0 === 200, `${gold0} -> ${gold1}`);
  call(s, 19413, { reward_num: 2 });
  check('宝箱重复领取被拒', last(s, 19413)!.res === 0);
}

function testSettlement(): void {
  console.log('[结算] 每月 8/16/25 24:00 -> S31928 领取结算奖励');
  const g = JSON.parse(repo.getGlobal('siege')!) as { period: string; settled: unknown[] };
  // 把周期标记为 40 天前 -> 下一次访问触发结算清空
  const old = new Date((TEST_NOW - 40 * 86400) * 1000);
  g.period = `${old.getFullYear()}-${String(old.getMonth() + 1).padStart(2, '0')}-1`;
  repo.setGlobal('siege', JSON.stringify(g));

  const s = mkPlayerWithHeroes(1, 't', 80);
  call(s, 31901, { type: 0 });
  const g2 = JSON.parse(repo.getGlobal('siege')!) as { period: string; settled: { period: string }[]; cities: Record<string, { owner: number; dmg: Record<string, number> }>; score: Record<string, number> };
  check('跨周期后自动结算', g2.period !== g.period);
  check('生成 1 期结算快照', g2.settled.length === 1);
  check('城池状态与伤害榜已清空', g2.cities['5'].owner === 0 && Object.keys(g2.cities['5'].dmg).length === 0);
  check('阵营积分榜已清空', Object.keys(g2.score).length === 0);
  check('R31901 reward_time 提示可领奖', Number(last(s, 31901)!.reward_time) > 0);

  const w0 = repo.loadModule<{ res: Record<string, number> }>(1, 'wallet', { res: {} });
  const bag0 = (repo.loadModule<{ items?: unknown[] }>(1, 'bag', { items: [] }).items ?? []).length;
  const coin0 = w0.res['-2'] ?? 0;
  call(s, 31928, {});
  const r = last(s, 31928)!;
  check('S31928 结算奖励领取成功', r.res === 1, String(r.msg));
  const w1 = repo.loadModule<{ res: Record<string, number> }>(1, 'wallet', { res: {} });
  const bag1 = (repo.loadModule<{ items?: unknown[] }>(1, 'bag', { items: [] }).items ?? []).length;
  const coin1 = w1.res['-2'] ?? 0;
  /** rankInfo 奖励全是道具（称号 3000108 / 铜钱伪道具 84 / 武牌 8001001 …）→ 进背包 */
  check('排名奖励实际入账（背包条目增加）', bag1 > bag0 || coin1 > coin0, `bag ${bag0}->${bag1} coin ${coin0}->${coin1}`);
  call(s, 31928, {});
  check('重复领取被拒', last(s, 31928)!.res === 0);
  call(s, 31901, { type: 0 });
  check('领奖后 reward_time 清零', Number(last(s, 31901)!.reward_time) === 0);
}

/* ------------------------- 入口 ------------------------- */

function main(): void {
  console.log('=== MIGRATE-3.2 攻城略地模块测试 ===\n');
  try {
    testMainPanel();
    testEmbattleAndAttack();
    testDefenseAndDetails();
    testLeaderOps();
    testOrder();
    testActivity();
    testSettlement();
  } catch (e) {
    fail += 1;
    console.error('\n测试异常中断:', (e as Error).message);
    console.error((e as Error).stack);
  }
  console.log(`\n=== 结果: ${pass} 通过 / ${fail} 失败 ===`);
  process.exit(fail > 0 ? 1 : 0);
}

main();
