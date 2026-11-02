import { projectHero } from './heroProjection.ts';
/** siegeState: extracted domain helpers; protocol registration stays in modules/siege.ts. */
import type { GameContext } from '../types.ts';
import { NProto } from '../../protocol/consts.ts';
import { Player } from '../player.ts';
import type { GameData } from '../../data/configLoader.ts';
import type { Repo } from '../../db/repo.ts';
import { getHeroes, type HeroEntity } from './heroState.ts';
import { equippedArtifactsOf } from './artifactState.ts';
import { type BattleUnit } from './battle.ts';
import { addByLabel } from './wallet.ts';
import { resourceLabelOfItem } from './attrs.ts';
import { addItem } from './item.ts';
import { computeFightCapacity } from '../modules/role.ts';


/* ------------------------- 常量 ------------------------- */

export const OPEN_LEV = 80; // 公告: 玩家等级 >=80 开启
export const REALMS = [1, 2, 3, 4] as const; // 魏/蜀/吴/群
export const ZONE_ID = 1; // 单服私服, zone_id 恒 1
export const EMB_TYPES = [41, 42, 43] as const; // 攻城队伍一/二/三
export const EMB_UNLOCK: Record<number, number> = { 41: 80, 42: 120, 43: 160 }; // 客户端 opEmb: 120 级 2 队, 160 级 3 队
export const MAX_POS = 6;
/** city_type -> 占领积分（07-23 公告: 4级200/3级80/2级40/1级20） */
export const CITY_SCORE: Record<number, number> = { 1: 200, 2: 80, 3: 40, 4: 20 };
export const ACTIVITY_ID = 5401; // activity_data: 攻城活跃任务

// 霸业之证（siege_order_data 无等级奖励表 '3'，官服由服务端下发，这里生成 50 级）
export const ORDER_ID = 1;
export const ORDER_MAX_LEV = 50;
export const ORDER_ADV_LEV_UP = 10; // 购买进阶直升 10 级（客户端文案「+直升10级」）
export const ORDER_EXP_PER_LEV = 1000;
export const ORDER_LEV_PRICE = 600; // siege_order_data['2'].lev_price

// S19410 攻城活跃任务（配置表里没有 5401 的任务定义，服务端自定义；base_id=84=军功伪道具）
export const ACT_TASKS = [
  { id: 540101, name: '厉兵秣马:登录游戏', key: 'login', max: 1, award: [{ base_id: 84, quantity: 100 }] },
  { id: 540102, name: '全军出击:攻城1次', key: 'combat', max: 1, award: [{ base_id: 84, quantity: 100 }] },
  { id: 540103, name: '愈战愈勇:攻城3次', key: 'combat', max: 3, award: [{ base_id: 84, quantity: 200 }] },
  { id: 540104, name: '行军布阵:派遣1次', key: 'embattle', max: 1, award: [{ base_id: 84, quantity: 100 }] },
  { id: 540105, name: '开疆拓土:助阵营占领1座城', key: 'occupy', max: 1, award: [{ base_id: 84, quantity: 300 }] },
  { id: 540106, name: '战功赫赫:累计造成10万伤害', key: 'dmg', max: 100000, award: [{ base_id: 84, quantity: 500 }] },
] as const;
export const ACT_BOXES = [
  // 完成N个任务的宝箱（num=finish_num 门槛，元宝伪道具 base_id=2）
  { num: 2, award: [{ base_id: 2, quantity: 200 }] },
  { num: 4, award: [{ base_id: 2, quantity: 300 }] },
  { num: 6, award: [{ base_id: 2, quantity: 500 }] },
] as const;
export const TASK_LINK = 390; // 任务跳转（攻城略地入口，取自 siege_order_data 任务 link）

// 任务状态（AcvConst.ETaskState / 战令通用）
export const ST_DOING = 0;
export const ST_FINISH = 1;
export const ST_GAIN = 2;

const DEFAULT_ANNOUCEMENT = '攻城略地,莫不降下!每月8/16/25日24点结算,阵营总伤害最高的阵营占领城池。';

/* ------------------------- 全服共享存档 ------------------------- */

/** 单座城池的状态 */
export interface SiegeCityState {
  /** 占领阵营（0=无归属；大本营 1~4 初始各归阵营 1~4） */
  owner: number;
  /** 阵营总伤害 realmStr -> dmg */
  dmg: Record<string, number>;
  /** 城内个人伤害 ridStr -> dmg */
  role_dmg: Record<string, number>;
  /** 最近一次占领时间（秒） */
  occupy_time: number;
  /** 各阵营指挥者标记 realmStr -> 0/1 */
  flags: Record<string, number>;
  combats?: SiegeCombat[];
}

export interface SiegeCombat {
  recordId: number;
  rid: number;
  realm: number;
  name: string;
  lev: number;
  zoneId: number;
  fc: number;
  looks: { key: number; val: number; str: string }[];
  heroes: Record<string, unknown>[];
  positions: { pos: number; id: number }[];
  dmg: number;
  won: boolean;
}

/** 一期结算快照（供 31928 领奖） */
export interface SiegeSettleSnap {
  period: string;
  settle_time: number;
  /** [realm, score][] 按分数降序 */
  score_rank: [number, number][];
  /** [rid, dmg][] 按伤害降序 */
  dmg_rank: [number, number][];
  /** 已领取的 rid */
  claimed: number[];
  members?: Record<string, number>;
}

/** 全服攻城数据（Python `store.data['siege']`，TS 存 `global_kv['siege']`） */
export interface SiegeGlobal {
  /** 当前结算周期 key（'YYYY-MM-1~4'） */
  period: string;
  cities: Record<string, SiegeCityState>;
  /** ridStr -> realm */
  members: Record<string, number>;
  /** realmStr -> rid */
  leaders: Record<string, number>;
  /** realmStr -> 赛季积分 */
  score: Record<string, number>;
  /** realmStr -> 今日新增积分 */
  today_add: Record<string, number>;
  /** 今日日期 'YYYY-MM-DD'（跨天清 today_add） */
  today: string;
  /** ridStr -> 赛季个人总伤害 */
  dmg_rank: Record<string, number>;
  /** 结算快照（最多留 3 期） */
  settled: SiegeSettleSnap[];
  annoucement: string;
  min_lev: number;
  min_fc: number;
  command_day?: string;
  commands?: Record<string, { announcement: string; min_lev: number; min_fc: number }>;
}

/* ------------------------- 个人存档 ------------------------- */

/** 一支攻城队伍 */
export interface SiegeTeam {
  city_id: number;
  /** posStr -> heroId */
  pos: Record<string, number>;
  snapshot?: {
    heroList: Record<string, unknown>[];
    posList: { pos: number; id: number }[];
    fc: number;
    haloId: number;
    artifacts: ReturnType<typeof equippedArtifactsOf>;
    units: (Omit<BattleUnit, 'buffs' | 'combatAttrs'> & { combatAttrs: [number, number][] })[];
  };
}

/** 19410 活跃任务进度（每日滚档） */
export interface SiegeActSave {
  day: string;
  /** key -> 进度（login/combat/embattle/occupy/dmg） */
  p: Record<string, number>;
  /** 已领任务 id */
  claimed: number[];
  /** 已领宝箱 num */
  boxes: number[];
}

/** 霸业之证（战令） */
export interface SiegeOrderSave {
  lev: number;
  exp: number;
  is_adv: number;
  claimed_lev: number[];
  claimed_adv: number[];
  day: string;
  daily: Record<string, number>;
  claimed_daily: number[];
  week_key: string;
  week: Record<string, number>;
  claimed_week: number[];
  reward_week: number;
  month_key: string;
  month: Record<string, number>;
  claimed_month: number[];
}

/** 个人攻城存档（Python `role['siege']`） */
export interface SiegeRoleSave {
  emb: Record<string, SiegeTeam>;
  act: SiegeActSave;
  order: SiegeOrderSave;
}

/* ------------------------- 北京时间游戏日历（不依赖部署机器时区） ------------------------- */

export function siegeCalendar(now:number):Date{return new Date((now+8*3600)*1000);}

/** 北京时间当天 0 点（秒），m 是 1~12。 */
export function day0(y: number, m: number, d: number): number {
  return Date.UTC(y,m-1,d)/1000-8*3600;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/** 'YYYY-MM-DD'（北京时间） */
function todayKey(now: number): string {
  const d = siegeCalendar(now);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

/** 'YYYY-MM'（北京时间） */
function monthKey(now: number): string {
  const d = siegeCalendar(now);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}`;
}

function fiveDayKey(now: number): string {
  return `${monthKey(now)}-${Math.floor((siegeCalendar(now).getUTCDate() - 1) / 5) + 1}`;
}

export function seasonActive(now: number): boolean { return siegeCalendar(now).getUTCDate() <= 25; }

export function marchOpen(now: number): boolean {
  const hour = siegeCalendar(now).getUTCHours();
  return seasonActive(now) && hour >= 8 && hour < 22;
}

/** 当前结算周期 -> {key, settleTs}。结算点: 每月 8/16/25 号 24:00（=次日 0 点） */
function periodOf(now: number): { key: string; settleTs: number } {
  const lt = siegeCalendar(now);
  const y = lt.getUTCFullYear();
  const m = lt.getUTCMonth() + 1;
  const d = lt.getUTCDate();
  if (d <= 8) return { key: `${y}-${pad2(m)}-1`, settleTs: day0(y, m, 9) };
  if (d <= 16) return { key: `${y}-${pad2(m)}-2`, settleTs: day0(y, m, 17) };
  if (d <= 25) return { key: `${y}-${pad2(m)}-3`, settleTs: day0(y, m, 26) };
  const ny = m === 12 ? y + 1 : y;
  const nm = m === 12 ? 1 : m + 1;
  return { key: `${ny}-${pad2(nm)}-1`, settleTs: day0(ny, nm, 9) };
}

/** 周期 key -> 结算时间戳 */
function settleTsOf(key: string): number {
  const [ys, ms, idxs] = key.split('-');
  const y = Number(ys);
  const m = Number(ms);
  const idx = Number(idxs);
  const day = ({ 1: 9, 2: 17, 3: 26 } as Record<number, number>)[idx];
  if (day) return day0(y, m, day);
  const ny = m === 12 ? y + 1 : y;
  const nm = m === 12 ? 1 : m + 1;
  return day0(ny, nm, 9);
}

/* ------------------------- 配置 ------------------------- */

interface CityCfgRow {
  city_id?: unknown;
  city_name?: unknown;
  city_type?: unknown;
  [k: string]: unknown;
}

export function cityCfg(data: GameData): Record<string, CityCfgRow> {
  return data.sheet<CityCfgRow>('kf_city_data', 'info');
}

export function cityIds(data: GameData): number[] {
  const ids = Object.keys(cityCfg(data))
    .map(Number)
    .filter((n) => Number.isFinite(n))
    .sort((a, b) => a - b);
  return ids.length > 0 ? ids : Array.from({ length: 17 }, (_, i) => i + 1);
}

export function cityType(data: GameData, cityId: number): number {
  return toNum(cityCfg(data)[String(cityId)]?.city_type, 0);
}

/** config city_type: 0=大本营 1=4级城 2=3级 3=2级 4=1级 -> 等级 0~4 */
export function cityLevel(data: GameData, cityId: number): number {
  const ct = cityType(data, cityId);
  return ct === 0 ? 0 : 5 - ct;
}

export interface OrderTaskRow {
  id?: unknown;
  task_id?: unknown;
  type?: unknown;
  value?: unknown;
  title?: unknown;
  award?: unknown;
  [k: string]: unknown;
}

interface OrderCfg {
  daily: OrderTaskRow[];
  week: OrderTaskRow[];
  month: OrderTaskRow[];
  act: Record<string, unknown>;
}

/** siege_order_data: '2'=活动, '4'=每日+5日任务, '5'=赛季任务。取每组首套去重。 */
export function orderCfg(data: GameData): OrderCfg {
  const act = data.record<Record<string, unknown>>('siege_order_data', '2', ORDER_ID) ?? {};
  const rows4 = data.records<OrderTaskRow>('siege_order_data', '4');
  const daily: OrderTaskRow[] = [];
  const seenDaily = new Set<number>();
  for (const row of rows4) {
    const tid = toNum(row.task_id, 0);
    const title = String(row.title ?? '');
    // 每日任务按天轮换多套（task_id 1~5/11~15/...），取首套
    if (!tid || seenDaily.has(tid) || tid > 10) continue;
    if (title.includes('每日')) {
      seenDaily.add(tid);
      daily.push(row);
    }
  }
  const week: OrderTaskRow[] = [];
  const seenWeek = new Set<number>();
  for (const row of rows4) {
    const tid = toNum(row.task_id, 0);
    // 5日任务同样多套轮换（1001~1008/1021~1028/...），取首套
    if (tid >= 1001 && tid <= 1010 && !seenWeek.has(tid) && String(row.title ?? '').includes('5日')) {
      seenWeek.add(tid);
      week.push(row);
    }
  }
  const month = data
    .records<OrderTaskRow>('siege_order_data', '5')
    .filter((row) => toNum(row.id, 0) === ORDER_ID);
  return { daily, week, month, act };
}

/** 霸业之证等级奖励（服务端生成）：普通=军功 50×lev，进阶=元宝 20×lev */
export function levAward(lev: number): Record<string, unknown> {
  return {
    lev,
    exp: ORDER_EXP_PER_LEV,
    all_exp: ORDER_EXP_PER_LEV * lev,
    award: [{ base_id: 84, quantity: 50 * lev }],
    award2: [{ base_id: 2, quantity: 20 * lev }],
  };
}

/** kf_city_data.rankInfo: 取 rank 落在 [low,up] 区间的奖励档 */
export function rankAwards(data: GameData, rank: number, rankType: number): Record<string, unknown>[] {
  return data
    .records<Record<string, unknown>>('kf_city_data', 'rankInfo')
    .filter(
      (row) => toNum(row.rank_type, 0) === rankType && toNum(row.low, 0) <= rank && rank <= toNum(row.up, 0)
    );
}

/* ------------------------- 小工具 ------------------------- */

export function toNum(v: unknown, dflt = 0): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : dflt;
}

/** [{base_id, quantity}] 发奖：伪道具(资源)走钱包，其余进背包（Python `_grant_award_list`） */
export function grantAwardList(player: Player, award: readonly { base_id: number; quantity: number }[]): void {
  for (const a of award ?? []) {
    const bid = toNum(a?.base_id, 0);
    const qty = toNum(a?.quantity, 0);
    if (!bid || qty <= 0) continue;
    const label = resourceLabelOfItem(bid);
    if (label) addByLabel(player, label, qty);
    else addItem(player, bid, qty);
  }
}

/** 城内玩家行（R31916 role_list / R31905 role_list 的通用形状） */
export interface CityRoleBrief {
  id?: number;
  name?: string;
  lev?: number;
  zone_id?: number;
  fc?: number;
  looks?: { key: number; val: number; str: string }[];
}

/* ------------------------- 全服共享数据访问 ------------------------- */

/**
 * 全服攻城数据存 `global_kv['siege']`（JSON），对齐 Python `store.data['siege']`。
 *
 * ★ 读写都走 `repo`；`ensureGlobal` 负责：
 *   1. 首次建档（17 城 + 默认公告）
 *   2. 老档补新字段（`settled/annoucement/min_lev/min_fc`）
 *   3. 跨天清 `today_add`
 *   4. 跨结算周期自动结算（快照进 `settled` → 清城池/积分/伤害榜）
 */
export function loadGlobal(repo: Repo, now = Math.floor(Date.now() / 1000)): SiegeGlobal {
  const raw = repo.getGlobal('siege');
  if (raw) {
    try {
      const g = JSON.parse(raw) as SiegeGlobal;
      return ensureGlobal(g, now);
    } catch {
      /* 坏档重建 */
    }
  }
  const g = freshGlobal(now);
  persistGlobal(repo, g);
  return g;
}

export function persistGlobal(repo: Repo, g: SiegeGlobal): void {
  repo.setGlobal('siege', JSON.stringify(g));
}

function freshGlobal(now: number): SiegeGlobal {
  const cities: Record<string, SiegeCityState> = {};
  for (const cid of FALLBACK_CITY_IDS) {
    // 大本营 1~4 初始各归阵营 1~4，其余无归属
    cities[String(cid)] = {
      owner: REALMS.includes(cid as (typeof REALMS)[number]) ? cid : 0,
      dmg: {},
      role_dmg: {},
      occupy_time: 0,
      flags: {},
    };
  }
  return {
    period: periodOf(now).key,
    cities,
    members: {},
    leaders: {},
    score: {},
    today_add: {},
    today: todayKey(now),
    dmg_rank: {},
    settled: [],
    annoucement: DEFAULT_ANNOUCEMENT,
    min_lev: 0,
    min_fc: 0,
    command_day: todayKey(now),
    commands: {},
  };
}

/** 兜底城池表（`kf_city_data` 缺失时用）：4 大本营 + 4×1级 + 4×2级 + 4×3级 + 1×4级 */
const FALLBACK_CITY_IDS = Array.from({ length: 17 }, (_, i) => i + 1);

function ensureGlobal(g: SiegeGlobal, now: number): SiegeGlobal {
  g.cities ??= {};
  g.members ??= {};
  g.leaders ??= {};
  g.score ??= {};
  g.today_add ??= {};
  g.dmg_rank ??= {};
  g.settled ??= [];
  g.annoucement ||= DEFAULT_ANNOUCEMENT;
  g.min_lev ??= 0;
  g.min_fc ??= 0;
  g.today ||= todayKey(now);
  if (g.today !== todayKey(now)) {
    g.today = todayKey(now);
    g.today_add = {};
  }
  const cur = periodOf(now).key;
  if (g.period?.endsWith('-4') && settleTsOf(g.period) === periodOf(now).settleTs) g.period = cur;
  if (g.period !== cur) {
    settle(g, cur);
  }
  return g;
}

/**
 * 结算当前周期：快照排行榜存进 `settled` 供 31928 领取，清空城池状态与排行榜。
 * （对齐 Python `_settle`：最多保留 3 期快照）
 */
function settle(g: SiegeGlobal, newPeriod: string): void {
  const scoreRank = REALMS.map((r) => [r, g.score[String(r)] ?? 0] as [number, number]).sort((a, b) => b[1] - a[1]);
  const dmgRank = Object.entries(g.dmg_rank)
    .map(([k, v]) => [Number(k), v] as [number, number])
    .filter(([, dmg]) => dmg > 0)
    .sort((a, b) => b[1] - a[1]);
  g.settled.push({
    period: g.period,
    settle_time: settleTsOf(g.period),
    score_rank: scoreRank,
    dmg_rank: dmgRank,
    claimed: [],
    members: { ...g.members },
  });
  if (g.settled.length > 3) g.settled.splice(0, g.settled.length - 3);
  g.period = newPeriod;
  g.cities = {};
  for (const cid of FALLBACK_CITY_IDS) {
    g.cities[String(cid)] = {
      owner: REALMS.includes(cid as (typeof REALMS)[number]) ? cid : 0,
      dmg: {},
      role_dmg: {},
      occupy_time: 0,
      flags: {},
    };
  }
  g.score = {};
  g.today_add = {};
  g.dmg_rank = {};
}

/* ------------------------- 个人存档访问 ------------------------- */

export function getSiegeSave(player: Player, now = Math.floor(Date.now() / 1000)): SiegeRoleSave {
  const rs = player.get<SiegeRoleSave>('siege', () => ({ emb: {}, act: {}, order: {} }));
  rs.emb ??= {};
  rs.act ??= { day: '', p: {}, claimed: [], boxes: [] };
  rs.order ??= {} as SiegeOrderSave;
  const changed = rs.act.day !== todayKey(now) || rs.order.day !== todayKey(now)
    || rs.order.week_key !== fiveDayKey(now) || rs.order.month_key !== monthKey(now);
  rollAct(rs.act, now);
  rollOrder(rs.order, now);
  if (changed) player.markDirty('siege');
  return rs;
}

/** 19410 活跃任务每日滚档（Python `_roll_act`） */
function rollAct(act: SiegeActSave, now: number): void {
  const today = todayKey(now);
  if (act.day !== today) {
    act.day = today;
    act.p = {};
    act.claimed = [];
    act.boxes = [];
  }
  act.p ??= {};
  act.claimed ??= [];
  act.boxes ??= [];
}

/** 霸业之证日/周/月滚档（Python `_roll_order`） */
function rollOrder(o: SiegeOrderSave, now: number): void {
  if (o.month_key && o.month_key !== monthKey(now)) {
    o.lev = 1; o.exp = 0; o.is_adv = 0; o.claimed_lev = []; o.claimed_adv = [];
    o.daily = {}; o.week = {}; o.month = {};
    o.claimed_daily = []; o.claimed_week = []; o.claimed_month = []; o.reward_week = 0;
  }
  o.lev ??= 1;
  o.exp ??= 0;
  o.is_adv ??= 0;
  o.claimed_lev ??= [];
  o.claimed_adv ??= [];
  o.claimed_daily ??= [];
  o.claimed_week ??= [];
  o.claimed_month ??= [];
  if (o.day !== todayKey(now)) {
    o.day = todayKey(now);
    o.daily = {};
    o.claimed_daily = [];
  }
  o.daily ??= {};
  // Migrate the old ISO-week key without losing already earned or claimed progress.
  if (o.week_key && /^\d{4}-\d{2}$/.test(o.week_key)) o.week_key = fiveDayKey(now);
  if (o.week_key !== fiveDayKey(now)) {
    o.week_key = fiveDayKey(now);
    o.week = {};
    o.claimed_week = [];
    o.reward_week = 0;
  }
  o.week ??= {};
  o.reward_week ??= 0;
  if (o.month_key !== monthKey(now)) {
    o.month_key = monthKey(now);
    o.month = {};
    o.claimed_month = [];
  }
  o.month ??= {};
}

/* ------------------------- 进度追踪（19410 + 霸业之证） ------------------------- */

/**
 * 攻城行为 → 19410 活跃任务 + 霸业之证 日/5日/赛季任务计数（Python `_track`）。
 *
 * 调用后记得 `player.markDirty('siege')`。
 */
export function track(rs: SiegeRoleSave, ttype: string, n = 1): void {
  const act = rs.act;
  const o = rs.order;
  if (ttype === 'login') {
    act.p.login = 1;
    o.daily.login = 1;
  } else if (ttype === 'combat') {
    act.p.combat = (act.p.combat ?? 0) + n;
    o.daily.combat = (o.daily.combat ?? 0) + n;
    o.week.combat_week = (o.week.combat_week ?? 0) + n;
    o.month.combat_month = (o.month.combat_month ?? 0) + n;
  } else if (ttype === 'embattle') {
    act.p.embattle = 1;
    for (const grp of ['daily', 'week', 'month'] as const) {
      o[grp].embattle = (o[grp].embattle ?? 0) + n;
    }
  } else if (ttype === 'exploit' || ttype === 'spend_exploit') {
    const key = ttype === 'exploit' ? 'gain_military_exploit' : 'loss_military_exploit';
    for (const grp of ['daily', 'week', 'month'] as const) {
      o[grp][key] = (o[grp][key] ?? 0) + n;
    }
  } else if (ttype === 'occupy') {
    // n = 城池等级
    act.p.occupy = (act.p.occupy ?? 0) + 1;
    o.daily.realm_occupy = (o.daily.realm_occupy ?? 0) + 1;
    if (n >= 1 && n <= 3) {
      const key = `occupy_week_lev_${n}`;
      o.week[key] = (o.week[key] ?? 0) + 1;
    }
    if (n >= 1 && n <= 4) {
      const key = `occupy_month_lev_${n}`;
      o.month[key] = (o.month[key] ?? 0) + 1;
    }
  }
}

/** 累计伤害进度（19410「战功赫赫」） */
export function trackDmg(rs: SiegeRoleSave, dmg: number): void {
  rs.act.p.dmg = (rs.act.p.dmg ?? 0) + Math.trunc(dmg);
}

/** 霸业经验升级（每级 1000，上限 50 级；Python `_add_exp`） */
export function addOrderExp(o: SiegeOrderSave, n: number): void {
  o.exp = Math.trunc(o.exp) + Math.trunc(n);
  while (o.lev < ORDER_MAX_LEV && o.exp >= ORDER_EXP_PER_LEV) {
    o.exp -= ORDER_EXP_PER_LEV;
    o.lev += 1;
  }
  if (o.lev >= ORDER_MAX_LEV) o.exp = Math.min(o.exp, ORDER_EXP_PER_LEV);
}

/* ------------------------- 阵营 / 队伍 ------------------------- */

/**
 * 首次进入分配阵营：取人数最少的阵营（人少时各占不同阵营）；
 * 阵营首次加入时临时任命首位成员；后续由每日零点的实际战力排序更新。
 */
export function ensureRealm(g: SiegeGlobal, repo: Repo, rid: number): number {
  const key = String(rid);
  const hit = g.members[key];
  if (hit) return hit;
  const counts: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0 };
  for (const r of Object.values(g.members)) counts[r] = (counts[r] ?? 0) + 1;
  let realm = REALMS[0];
  let best = Number.MAX_SAFE_INTEGER;
  for (const r of REALMS) {
    if (counts[r] < best) {
      best = counts[r];
      realm = r;
    }
  }
  g.members[key] = realm;
  if (!g.leaders[String(realm)]) g.leaders[String(realm)] = rid;
  void repo;
  return realm;
}

export function commandOf(g: SiegeGlobal, realm: number) {
  g.commands ??= {};
  return g.commands[String(realm)] ??= { announcement: '', min_lev: 0, min_fc: 0 };
}

export function canView(g: SiegeGlobal, player: Player, data: GameData): boolean {
  const realm = myRealm(g, player.rid);
  if (!realm) return false;
  const command = commandOf(g, realm);
  return isLeader(g, player.rid) || (player.lev >= command.min_lev && computeFightCapacity(player, data) >= command.min_fc);
}

/** Refresh once per local day, including offline members; publish only after persistence succeeds. */
export function refreshSiege(world: GameContext['world']): void {
  const repo = world.deps.repo, raw = repo.getGlobal('siege');
  if (!raw) return;
  const g = loadGlobal(repo, world.now()), day = todayKey(world.now());
  if (g.command_day === day) return;
  const previousDay = g.command_day;
  if (!g.commands) {
    g.commands = {};
    // A shared legacy command has no author identity; preserve it only when its realm is unambiguous.
    const realms = [...new Set(Object.values(g.members))].filter(r => REALMS.includes(r as typeof REALMS[number]));
    if (!previousDay && realms.length === 1) g.commands[String(realms[0])] = {
      announcement: g.annoucement === DEFAULT_ANNOUCEMENT ? '' : g.annoucement,
      min_lev: g.min_lev, min_fc: g.min_fc,
    };
  }
  if (previousDay && previousDay !== day) {
    for (const command of Object.values(g.commands)) command.announcement = '';
    for (const city of Object.values(g.cities)) city.flags = {};
  }
  const leaders: Record<string, number> = {}, strength: Record<string, number> = {};
  for (const row of repo.allRoles(world.deps.config.zoneId).sort((a, b) => a.rid - b.rid)) {
    const realm = myRealm(g, row.rid);
    if (!realm || row.lev < OPEN_LEV || row.zone_id !== world.deps.config.zoneId) continue;
    const subject = world.getOnline(row.rid)?.player ?? world.createPlayer?.(row) ?? new Player(repo, row, () => world.now());
    const fc = computeFightCapacity(subject, world.deps.data);
    if (leaders[String(realm)] === undefined || fc > strength[String(realm)]) {
      leaders[String(realm)] = row.rid; strength[String(realm)] = fc;
    }
  }
  g.leaders = leaders; g.command_day = day;
  g.annoucement = DEFAULT_ANNOUCEMENT; g.min_lev = 0; g.min_fc = 0;
  repo.transaction(() => persistGlobal(repo, g));
  for (const [rid, realm] of Object.entries(g.members)) {
    const session = world.getOnline(Number(rid));
    if (!session) continue;
    const leader = repo.getRole(g.leaders[String(realm)] ?? 0);
    session.send(NProto.R31920, { leader_id: BigInt(leader?.rid ?? 0), is_leader: leader?.rid === Number(rid) ? 1 : 0,
      leader_name: leader?.name ?? '', leader_zid: leader?.zone_id ?? 0 });
    if (previousDay && previousDay !== day) {
      session.send(NProto.R31921, { res: 1, msg: '', annoucement: '' });
      session.send(NProto.R31922, { city_list: cityIds(world.deps.data).map(cid => cityProto(g, repo, cid,
        session.player && canView(g, session.player, world.deps.data) ? realm : 0)) });
    }
  }
}

export function myRealm(g: SiegeGlobal, rid: number): number {
  return g.members[String(rid)] ?? 0;
}

export function rewardRealm(g: SiegeGlobal, snap: SiegeSettleSnap, rid: number): number {
  return snap.members ? snap.members[String(rid)] ?? 0 : myRealm(g, rid);
}

export function canClaimSnapshot(g: SiegeGlobal, snap: SiegeSettleSnap, rid: number): boolean {
  const realm = rewardRealm(g, snap, rid);
  return !snap.claimed.includes(rid) && realm > 0 && (snap.dmg_rank.some(([id, dmg]) => id === rid && dmg > 0)
    || snap.score_rank.some(([r, score]) => r === realm && score > 0));
}

/** 是否阵营指挥者 */
export function isLeader(g: SiegeGlobal, rid: number): boolean {
  const realm = myRealm(g, rid);
  return realm > 0 && g.leaders[String(realm)] === rid;
}

/** 武将战力（与 R20000 同口径，`help.ts` 先例） */
function heroFcOf(data: GameData, h: HeroEntity, player: Player): number {
  return Number(projectHero(h, data, player).fc);
}

/** 攻城队伍 -> {hero_list, pos_list, fc}（Python `_team_view`） */
export function teamView(
  data: GameData,
  owned: Map<number, HeroEntity>,
  team: SiegeTeam | undefined,
  player: Player
): { heroList: Record<string, unknown>[]; posList: { pos: number; id: number }[]; fc: number } {
  const posList: { pos: number; id: number }[] = [];
  const heroList: Record<string, unknown>[] = [];
  let fc = 0;
  if (!team) return { heroList, posList, fc };
  if (team.snapshot) return structuredClone({ heroList: team.snapshot.heroList, posList: team.snapshot.posList, fc: team.snapshot.fc });
  const entries = Object.entries(team.pos ?? {})
    .map(([p, hid]) => [Number(p), Number(hid)] as [number, number])
    .filter(([p]) => p >= 1 && p <= MAX_POS)
    .sort((a, b) => a[0] - b[0]);
  for (const [pos, hid] of entries) {
    const h = owned.get(hid);
    if (!h) continue;
    posList.push({ pos, id: hid });
    heroList.push(smallHero(data, h));
    fc += heroFcOf(data, h, player);
  }
  return { heroList, posList, fc };
}

/** R31912/R31923 hero_list 的小型武将结构（Python `_small_hero`） */
function smallHero(data: GameData, h: HeroEntity): Record<string, unknown> {
  void data;
  return {
    id: Number(h.id ?? 0),
    base_id: Number(h.base_id ?? 0),
    lev: Number(h.lev ?? 1),
    star: Number(h.star ?? 1),
    skin_id: Number(h.skin_id ?? 0),
    wake_lev: Number(h.wake_lev ?? 0),
    dragon_vein_status: 0,
  };
}

/** {type: view}，只含已解锁类型（EMB_TYPES 全量遍历，未编辑过的队伍不出现） */
export function teamsOf(data: GameData, player: Player, rs: SiegeRoleSave): Map<number, ReturnType<typeof teamView> & { cityId: number }> {
  const owned = new Map<number, HeroEntity>();
  for (const h of getHeroes(player).heroes) {
    if (h && h.id) owned.set(Number(h.id), h);
  }
  const out = new Map<number, ReturnType<typeof teamView> & { cityId: number }>();
  for (const t of EMB_TYPES) {
    const team = rs.emb[String(t)];
    if (!team) continue;
    const view = teamView(data, owned, team, player);
    out.set(t, { ...view, cityId: Number(team.city_id ?? 0) });
  }
  return out;
}

/** 全城驻守队伍数（所有玩家，Python `_city_role_num`） */
function cityRoleNum(repo: Repo, cityId: number): number {
  let n = 0;
  for (const r of repo.allRoles()) {
    const raw = repo.loadModule<SiegeRoleSave | null>(r.rid, 'siege', null);
    const emb = raw?.emb;
    if (!emb) continue;
    for (const team of Object.values(emb)) {
      if (Number(team?.city_id ?? 0) === cityId && team?.pos && Object.keys(team.pos).length > 0) n += 1;
    }
  }
  return n;
}

/** 城池下行结构（R31901 city_list / R31922 city_list 共用，Python `_city_proto`） */
export function cityProto(g: SiegeGlobal, repo: Repo, cityId: number, viewerRealm: number): Record<string, unknown> {
  const c = g.cities[String(cityId)];
  const statuses: Record<string, unknown>[] = [];
  if (c && Object.keys(c.dmg ?? {}).length > 0) {
    statuses.push({ city_status: 1 }); // 交战中（客户端仅按图标渲染）
  }
  return {
    city_id: cityId,
    realm: Number(c?.owner ?? 0),
    city_status_lists: statuses,
    war_rest_time: 0,
    occupation_type: Number(c?.owner ?? 0),
    is_flag: Number(c?.flags?.[String(viewerRealm)] ?? 0),
    role_num: viewerRealm ? cityRoleNum(repo, cityId) : 0,
    is_hide: 0,
  };
}

/** GM / 测试用：霸业之证进阶直升常量（`ORDER_ADV_LEV_UP`，见 GM「战令进阶」） */
export const SIEGE_ORDER_ADV_LEV_UP = ORDER_ADV_LEV_UP;
