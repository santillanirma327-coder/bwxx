import {heroLinkConflict,heroLinkEffective} from '../services/heroLinkState.ts';
/**
 * 攻城略地 —— 协议段 `31901~31928`（`SiegeCtrl`）+ `31881~31892` 霸业之证（战令）
 *              + `19410/19412/19413` 攻城活跃任务（activity_id=5401）。
 *
 * 兼容原生 boss 城池界面；专用Boss配置缺失时复用现有unit。
 *   - 17 城（`kf_city_data.info`：4 大本营 + 4×1级 + 4×2级 + 4×3级 + 1×4级），4 阵营（魏1/蜀2/吴3/群4）
 *   - 所有城池为 boss 城池：阵营总伤害最高者占领；无击杀榜（31910 回空）
 *   - 当前界面10627：8:00-22:00开放，夜间休息禁止攻击和迁移；旧10603另述夜战。
 *     派遣到非本方城池（S31914）触发共享战斗引擎结算实际伤害并保存回放。
 *   - 每月 8/16/25 号 24:00 三次结算：按当时排行榜快照存奖，清空城池状态与排行榜；
 *     奖励用 S31928 领取
 *
 * ## 存档
 *
 * | 数据 | 位置 | 说明 |
 * |---|---|---|
 * | 全服共享 `SiegeGlobal` | `repo.getGlobal('siege')` / `setGlobal` | period/cities/members/leaders/score/today_add/dmg_rank/settled/annoucement/min_lev/min_fc |
 * | 个人 `SiegeRoleSave` | `player.get('siege', …)` | emb（攻城队伍）/ act（19410 活跃任务）/ order（霸业之证战令） |
 *
 * ## 协议速查
 *
 * | 协议 | 功能 | 备注 |
 * |---|---|---|
 * | 31901 | 主面板（进场分配阵营/登录追踪/城池列表/指挥者/可领奖时间） | |
 * | 31902 | 城池详情（cli_flag 原样回显） | |
 * | 31903 | 对阵/战报 | 最近50场真实Boss战 |
 * | 31904/31905 | 城池阵营伤害榜 / 城池个人伤害榜(前50) | |
 * | 31906/31907 | 对战详情 / 战报录像 | 固定出战快照及14047回放 |
 * | 31908 | 阵营积分榜 | |
 * | 31909 | 个人伤害榜(前50) | |
 * | 31910 | 击杀榜 | 09-24 版已删除，回空 |
 * | 31911 | 保存攻城队伍（type=41/42/43，解锁 80/120/160 级） | |
 * | 31912/31913 | 我的攻城队伍列表 / 可派遣城池 | |
 * | 31914 | 派遣队伍到城池（非己方城 = 立即攻城） | 伤害入账 + 占领翻转 + 积分 + 军功 |
 * | 31916 | 城内玩家列表 | |
 * | 31917/31918 | 查询/设置派遣门槛（指挥者） | |
 * | 31919 | 指挥者标记城池 + R31924 通知同阵营 | |
 * | 31921 | 指挥者改公告 | |
 * | 31923/31925 | 我在某城的队伍 / 我的队伍(选队进攻) | |
 * | 31928 | 领结算奖励（rankInfo rank_type=1 阵营 / 2 个人，每期一次） | |
 * | 31881/31882 | 霸业之证信息 / 任务 | 50 级等级奖励表服务端生成 |
 * | 31886/31887/31888 | 元宝买级(600/级) / 每周经验 / 一键领取(私服扩展) | |
 * | 31889 | 领等级奖励（进阶双份）+ R31883 | |
 * | 31890/31891/31892 | 领日/5日/赛季任务经验 + R31893/R31884/R31885 | |
 * | 19410/19412/19413 | 活跃任务面板 / 领任务(+R19411/R19414) / 领宝箱 | |
 *
 * ## 推送
 *
 * | 推送 | 触发点 |
 * |---|---|
 * | R31922 城池刷新 | 攻城后（按观看者阵营逐人推，is_flag 与阵营相关） |
 * | R31924 标记通知 | 31919 标记后推同阵营在线成员 |
 * | R31920 指挥者变更 | ★ 私服增强：首次任命指挥者时推给该玩家（Python 端从未发送） |
 * | R31927 布阵状态 | ★ 私服增强：31911/31914 布阵变化后推本人（Python 端从未发送） |
 * | R31926 昼夜切换 | **保留未用**：昼夜由时间推导，无服务端事件 |
 * | R31883/31884/31885/31893 | 战令领奖后增量刷新 |
 * | R19411/R19414 | 活跃任务领奖后刷新 |
 *
 * ## 关键坑
 *
 * - **S31915 不存在**（客户端/服务端都没有），不要为它留处理器。
 * - `zone_id` 恒 1（局域网单服，boss.ts 先例）。
 * - 伤害/积分等大数字字段发 `BigInt`（boss.ts 先例，客户端按 dataNum 读）。
 * - 元宝扣费走钱包 `costRes(player, RES_ATTR.gold, n)`（Python 扣 `role['gold']` 字段，
 *   TS 端元宝在 wallet 模块；addRes/costRes 会自动通知客户端资源栏 = Python 的 push_attrs）。
 * - 军功 `military_exploit`：`addRes(player, RES_ATTR.military_exploit, n)`。
 * - 伪道具发奖 `[{base_id,quantity}]`：`resourceLabelOfItem(bid)` 有值 → 钱包，否则进背包。
 * - 配置描述符发奖（kf_city_data.rankInfo.award）：`grantByDesc(player, raw)`。
 * - 时间是 `ctx.world.now()`（秒，含 GM 偏移）的**本地时间**（对齐 Python `time.localtime`）。
 */
import type { GameContext, GameModule, ModuleRegistrar } from '../types.ts';
import { NProto } from '../../protocol/consts.ts';
import { Player } from '../player.ts';
import type { GameData } from '../../data/configLoader.ts';
import type { Repo } from '../../db/repo.ts';
import { currentHalo, getHeroes, HeroModule, type HeroEntity } from './hero.ts';
import { equippedArtifactsOf } from './artifact.ts';
import { enemyUnitsFromBriefs, makeBattleRecord, ourUnits, type BattleRecord, type BattleUnit } from '../services/battle.ts';
import { unitBossId, unitHeroes } from '../services/units.ts';
import { heroFightCapacity } from '../services/fighting.ts';
import { addByLabel, addRes, costRes, getRes } from '../services/wallet.ts';
import { RES_ATTR } from '../services/attrs.ts';
import { resourceLabelOfItem } from '../services/attrs.ts';
import { grantByDesc, pushGainPopup } from '../services/rewards.ts';
import { addItem } from '../services/item.ts';
import { buildLooks, computeFightCapacity, pushRoleData } from './role.ts';

/* ------------------------- 常量 ------------------------- */

const OPEN_LEV = 80; // 公告: 玩家等级 >=80 开启
const REALMS = [1, 2, 3, 4] as const; // 魏/蜀/吴/群
const ZONE_ID = 1; // 单服私服, zone_id 恒 1
const EMB_TYPES = [41, 42, 43] as const; // 攻城队伍一/二/三
const EMB_UNLOCK: Record<number, number> = { 41: 80, 42: 120, 43: 160 }; // 客户端 opEmb: 120 级 2 队, 160 级 3 队
const MAX_POS = 6;
/** city_type -> 占领积分（07-23 公告: 4级200/3级80/2级40/1级20） */
const CITY_SCORE: Record<number, number> = { 1: 200, 2: 80, 3: 40, 4: 20 };
const ACTIVITY_ID = 5401; // activity_data: 攻城活跃任务

// 霸业之证（siege_order_data 无等级奖励表 '3'，官服由服务端下发，这里生成 50 级）
const ORDER_ID = 1;
const ORDER_MAX_LEV = 50;
const ORDER_ADV_LEV_UP = 10; // 购买进阶直升 10 级（客户端文案「+直升10级」）
const ORDER_EXP_PER_LEV = 1000;
const ORDER_LEV_PRICE = 600; // siege_order_data['2'].lev_price

// S19410 攻城活跃任务（配置表里没有 5401 的任务定义，服务端自定义；base_id=84=军功伪道具）
const ACT_TASKS = [
  { id: 540101, name: '厉兵秣马:登录游戏', key: 'login', max: 1, award: [{ base_id: 84, quantity: 100 }] },
  { id: 540102, name: '全军出击:攻城1次', key: 'combat', max: 1, award: [{ base_id: 84, quantity: 100 }] },
  { id: 540103, name: '愈战愈勇:攻城3次', key: 'combat', max: 3, award: [{ base_id: 84, quantity: 200 }] },
  { id: 540104, name: '行军布阵:派遣1次', key: 'embattle', max: 1, award: [{ base_id: 84, quantity: 100 }] },
  { id: 540105, name: '开疆拓土:助阵营占领1座城', key: 'occupy', max: 1, award: [{ base_id: 84, quantity: 300 }] },
  { id: 540106, name: '战功赫赫:累计造成10万伤害', key: 'dmg', max: 100000, award: [{ base_id: 84, quantity: 500 }] },
] as const;
const ACT_BOXES = [
  // 完成N个任务的宝箱（num=finish_num 门槛，元宝伪道具 base_id=2）
  { num: 2, award: [{ base_id: 2, quantity: 200 }] },
  { num: 4, award: [{ base_id: 2, quantity: 300 }] },
  { num: 6, award: [{ base_id: 2, quantity: 500 }] },
] as const;
const TASK_LINK = 390; // 任务跳转（攻城略地入口，取自 siege_order_data 任务 link）

// 任务状态（AcvConst.ETaskState / 战令通用）
const ST_DOING = 0;
const ST_FINISH = 1;
const ST_GAIN = 2;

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

interface SiegeCombat {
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

/* ------------------------- 时间工具（本地时间，对齐 Python time.localtime） ------------------------- */

/** 当天 0 点（秒）。y/m/d 为本地日历，m 是 1~12 */
function day0(y: number, m: number, d: number): number {
  return Math.floor(new Date(y, m - 1, d).getTime() / 1000);
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/** 'YYYY-MM-DD'（本地） */
function todayKey(now: number): string {
  const d = new Date(now * 1000);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

/** 'YYYY-MM'（本地） */
function monthKey(now: number): string {
  const d = new Date(now * 1000);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`;
}

function fiveDayKey(now: number): string {
  return `${monthKey(now)}-${Math.floor((new Date(now * 1000).getDate() - 1) / 5) + 1}`;
}

function seasonActive(now: number): boolean { return new Date(now * 1000).getDate() <= 25; }

function marchOpen(now: number): boolean {
  const hour = new Date(now * 1000).getHours();
  return seasonActive(now) && hour >= 8 && hour < 22;
}

/** 当前结算周期 -> {key, settleTs}。结算点: 每月 8/16/25 号 24:00（=次日 0 点） */
function periodOf(now: number): { key: string; settleTs: number } {
  const lt = new Date(now * 1000);
  const y = lt.getFullYear();
  const m = lt.getMonth() + 1;
  const d = lt.getDate();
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

function cityCfg(data: GameData): Record<string, CityCfgRow> {
  return data.sheet<CityCfgRow>('kf_city_data', 'info');
}

function cityIds(data: GameData): number[] {
  const ids = Object.keys(cityCfg(data))
    .map(Number)
    .filter((n) => Number.isFinite(n))
    .sort((a, b) => a - b);
  return ids.length > 0 ? ids : Array.from({ length: 17 }, (_, i) => i + 1);
}

function cityType(data: GameData, cityId: number): number {
  return toNum(cityCfg(data)[String(cityId)]?.city_type, 0);
}

/** config city_type: 0=大本营 1=4级城 2=3级 3=2级 4=1级 -> 等级 0~4 */
function cityLevel(data: GameData, cityId: number): number {
  const ct = cityType(data, cityId);
  return ct === 0 ? 0 : 5 - ct;
}

interface OrderTaskRow {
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
function orderCfg(data: GameData): OrderCfg {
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
function levAward(lev: number): Record<string, unknown> {
  return {
    lev,
    exp: ORDER_EXP_PER_LEV,
    all_exp: ORDER_EXP_PER_LEV * lev,
    award: [{ base_id: 84, quantity: 50 * lev }],
    award2: [{ base_id: 2, quantity: 20 * lev }],
  };
}

/** kf_city_data.rankInfo: 取 rank 落在 [low,up] 区间的奖励档 */
function rankAwards(data: GameData, rank: number, rankType: number): Record<string, unknown>[] {
  return data
    .records<Record<string, unknown>>('kf_city_data', 'rankInfo')
    .filter(
      (row) => toNum(row.rank_type, 0) === rankType && toNum(row.low, 0) <= rank && rank <= toNum(row.up, 0)
    );
}

/* ------------------------- 小工具 ------------------------- */

function toNum(v: unknown, dflt = 0): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : dflt;
}

/** [{base_id, quantity}] 发奖：伪道具(资源)走钱包，其余进背包（Python `_grant_award_list`） */
function grantAwardList(player: Player, award: readonly { base_id: number; quantity: number }[]): void {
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
interface CityRoleBrief {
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
function track(rs: SiegeRoleSave, ttype: string, n = 1): void {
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
  } else if (ttype === 'exploit') {
    for (const grp of ['daily', 'week', 'month'] as const) {
      o[grp].gain_military_exploit = (o[grp].gain_military_exploit ?? 0) + n;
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
function trackDmg(rs: SiegeRoleSave, dmg: number): void {
  rs.act.p.dmg = (rs.act.p.dmg ?? 0) + Math.trunc(dmg);
}

/** 霸业经验升级（每级 1000，上限 50 级；Python `_add_exp`） */
function addOrderExp(o: SiegeOrderSave, n: number): void {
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
function ensureRealm(g: SiegeGlobal, repo: Repo, rid: number): number {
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

function commandOf(g: SiegeGlobal, realm: number) {
  g.commands ??= {};
  return g.commands[String(realm)] ??= { announcement: '', min_lev: 0, min_fc: 0 };
}

function canView(g: SiegeGlobal, player: Player, data: GameData): boolean {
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

function myRealm(g: SiegeGlobal, rid: number): number {
  return g.members[String(rid)] ?? 0;
}

function rewardRealm(g: SiegeGlobal, snap: SiegeSettleSnap, rid: number): number {
  return snap.members ? snap.members[String(rid)] ?? 0 : myRealm(g, rid);
}

function canClaimSnapshot(g: SiegeGlobal, snap: SiegeSettleSnap, rid: number): boolean {
  const realm = rewardRealm(g, snap, rid);
  return !snap.claimed.includes(rid) && realm > 0 && (snap.dmg_rank.some(([id, dmg]) => id === rid && dmg > 0)
    || snap.score_rank.some(([r, score]) => r === realm && score > 0));
}

/** 是否阵营指挥者 */
function isLeader(g: SiegeGlobal, rid: number): boolean {
  const realm = myRealm(g, rid);
  return realm > 0 && g.leaders[String(realm)] === rid;
}

/** 武将战力（与 R20000 同口径，`help.ts` 先例） */
function heroFcOf(data: GameData, h: HeroEntity, player: Player): number {
  return Number(new HeroModule().heroToProto(h, data, player).fc);
}

/** 攻城队伍 -> {hero_list, pos_list, fc}（Python `_team_view`） */
function teamView(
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
function teamsOf(data: GameData, player: Player, rs: SiegeRoleSave): Map<number, ReturnType<typeof teamView> & { cityId: number }> {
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
function cityProto(g: SiegeGlobal, repo: Repo, cityId: number, viewerRealm: number): Record<string, unknown> {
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
/* ==================================================================== */
/* 模块主体                                                              */
/* ==================================================================== */

export class SiegeModule implements GameModule {
  readonly name = 'siege';

  register(reg: ModuleRegistrar): void {
    const registrar = reg;
    reg = { on: (cmd, handler) => registrar.on(cmd, ctx => { refreshSiege(ctx.world); return handler(ctx); }) };
    // ---- 攻城主玩法 ----
    reg.on(NProto.S31901, (ctx) => this.onBase(ctx));
    reg.on(NProto.S31902, (ctx) => this.onCityInfo(ctx));
    reg.on(NProto.S31903, (ctx) => this.onCityCombat(ctx));
    reg.on(NProto.S31904, (ctx) => this.onCityRealmRank(ctx));
    reg.on(NProto.S31905, (ctx) => this.onCityRoleRank(ctx));
    reg.on(NProto.S31906, (ctx) => this.onFightDetail(ctx));
    reg.on(NProto.S31907, (ctx) => this.onVideoDetail(ctx));
    reg.on(NProto.S31908, (ctx) => this.onRealmRank(ctx));
    reg.on(NProto.S31909, (ctx) => this.onDmgRank(ctx));
    reg.on(NProto.S31910, (ctx) => this.onKillRank(ctx));
    reg.on(NProto.S31911, (ctx) => this.onSaveEmbattle(ctx));
    reg.on(NProto.S31912, (ctx) => this.onEmbattleList(ctx));
    reg.on(NProto.S31913, (ctx) => this.onEmbCities(ctx));
    reg.on(NProto.S31914, (ctx) => this.onAssign(ctx));
    reg.on(NProto.S31916, (ctx) => this.onCityRoles(ctx));
    reg.on(NProto.S31917, (ctx) => this.onLimitQuery(ctx));
    reg.on(NProto.S31918, (ctx) => this.onLimitSet(ctx));
    reg.on(NProto.S31919, (ctx) => this.onFlag(ctx));
    reg.on(NProto.S31921, (ctx) => this.onAnnouncement(ctx));
    reg.on(NProto.S31923, (ctx) => this.onMyTeamAtCity(ctx));
    reg.on(NProto.S31925, (ctx) => this.onMyTeams(ctx));
    reg.on(NProto.S31928, (ctx) => this.onSettleReward(ctx));
    // ---- 霸业之证（战令）----
    reg.on(NProto.S31881, (ctx) => this.onOrderInfo(ctx));
    reg.on(NProto.S31882, (ctx) => this.onOrderTasks(ctx));
    reg.on(NProto.S31886, (ctx) => this.onOrderBuyLev(ctx));
    reg.on(NProto.S31887, (ctx) => this.onOrderWeekReward(ctx));
    reg.on(NProto.S31888, (ctx) => this.onOrderClaimAll(ctx));
    reg.on(NProto.S31889, (ctx) => this.onOrderLevAward(ctx));
    reg.on(NProto.S31890, (ctx) => this.claimTask(ctx, 'daily'));
    reg.on(NProto.S31891, (ctx) => this.claimTask(ctx, 'week'));
    reg.on(NProto.S31892, (ctx) => this.claimTask(ctx, 'month'));
    // ---- 19410 攻城活跃任务 ----
    reg.on(NProto.S19410, (ctx) => this.onActivity(ctx));
    reg.on(NProto.S19412, (ctx) => this.onActivityClaim(ctx));
    reg.on(NProto.S19413, (ctx) => this.onActivityBox(ctx));
  }

  /** GM「战令进阶」入口（Python systems/social.py:455）：激活进阶 + 直升 10 级 */
  static gmAdvanceOrder(player: Player): string {
    const o = getSiegeSave(player).order;
    if (o.is_adv) return '战令进阶已激活';
    o.is_adv = 1;
    addOrderExp(o, ORDER_ADV_LEV_UP * ORDER_EXP_PER_LEV);
    player.markDirty('siege');
    return `战令进阶已激活, 霸业之证直升 ${ORDER_ADV_LEV_UP} 级`;
  }

  /* ------------------------- 31901 主面板 ------------------------- */

  /**
   * `S31901{type=0}` → `R31901`。
   *
   * 进场时客户端 `SiegeCtrl.sendMsg()` 会连发 31901+31881+31882+19410；
   * 等级 ≥80 才分配阵营 + 记登录进度，否则 `status=0/can_see=0`。
   */
  private onBase(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const now = ctx.world.now();
    const g = loadGlobal(ctx.world.deps.repo, ctx.world.now());
    const lev = player.lev;
    let realm = 0;
    if (lev >= OPEN_LEV) {
      player.commitMutation(() => {
        realm = ensureRealm(g, ctx.world.deps.repo, player.rid);
        const rs = getSiegeSave(player, ctx.world.now());
        if (seasonActive(now)) track(rs, 'login');
        player.markDirty('siege');
        persistGlobal(ctx.world.deps.repo, g);
      });
    }

    const lt = new Date(now * 1000);
    const openTime = day0(lt.getFullYear(), lt.getMonth() + 1, 1);
    const endTime = day0(lt.getFullYear(), lt.getMonth() + 1, 26); // 25 号 24:00
    const hour = lt.getHours();
    const status = hour >= 8 && hour < 22 ? 1 : 2; // 1=行军布阵 2=夜间战斗
    const dayStart = day0(lt.getFullYear(), lt.getMonth() + 1, lt.getDate());
    const battleSTime = hour < 22 ? dayStart + 22 * 3600 : dayStart + 86400 + 22 * 3600;

    const leaderRid = realm ? g.leaders[String(realm)] ?? 0 : 0;
    const leaderRow = leaderRid ? ctx.world.deps.repo.getRole(leaderRid) : undefined;
    const visible = canView(g, player, ctx.world.deps.data);
    const teams = teamsOf(ctx.world.deps.data, player, getSiegeSave(player, ctx.world.now()));
    const embCities = [...new Set([...teams.values()].filter((t) => t.cityId > 0 && t.posList.length > 0).map((t) => t.cityId))].sort((a, b) => a - b);
    let rewardTime = 0;
    for (let i = g.settled.length - 1; i >= 0; i--) {
      if (canClaimSnapshot(g, g.settled[i], player.rid)) {
        rewardTime = g.settled[i].settle_time;
        break;
      }
    }

    ctx.session.send(NProto.R31901, {
      status: lev >= OPEN_LEV && seasonActive(now) ? status : 0,
      open_time: openTime,
      end_time: endTime,
      city_list: cityIds(ctx.world.deps.data).map((cid) => cityProto(g, ctx.world.deps.repo, cid, visible ? realm : 0)),
      annoucement: visible ? commandOf(g, realm).announcement : '',
      can_see: visible ? 1 : 0,
      is_embattle: [...teams.values()].some((t) => t.posList.length > 0) ? 1 : 0,
      is_leader: leaderRid === player.rid && realm ? 1 : 0,
      leader_name: leaderRow?.name ?? '',
      leader_zid: leaderRow?.zone_id ?? 0,
      my_realm: realm,
      battle_s_time: battleSTime,
      emb_city_lists: embCities.map((c) => ({ city_id: c })),
      reward_time: rewardTime,
    });
  }

  /* ------------------------- 城池详情/榜单 ------------------------- */

  /** `S31902{city_id, cli_flag}` → `R31902`（cli_flag 原样回显） */
  private onCityInfo(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const g = loadGlobal(ctx.world.deps.repo, ctx.world.now());
    const cid = toNum(ctx.data.city_id);
    const city = g.cities[String(cid)];
    if (!city) return;
    const realm = myRealm(g, player.rid);
    const occTime = city.owner ? Math.max(0, ctx.world.now() - city.occupy_time) : 0;
    ctx.session.send(NProto.R31902, {
      city_id: cid,
      occupation_time: occTime,
      occupation_type: Number(city.owner),
      realm: Number(city.owner),
      is_flag: canView(g, player, ctx.world.deps.data) ? Number(city.flags?.[String(realm)] ?? 0) : 0,
      base_id: cid > 4 ? unitBossId(ctx.world.deps.data, this.bossUnitId(cid)) : 0,
      cli_flag: toNum(ctx.data.cli_flag),
      city_status: Number(city.owner) !== realm ? 1 : 0,
    });
  }

  /** Negative sequence selects the native boss-city report view. */
  private onCityCombat(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const g = loadGlobal(ctx.world.deps.repo, ctx.world.now());
    const cid = toNum(ctx.data.city_id);
    const city = g.cities[String(cid)];
    const combats = city?.combats ?? [];
    ctx.session.send(NProto.R31903, {
      city_id: cid,
      total_combat_seq: combats.length ? -1 : 0,
      combat_seq: toNum(ctx.data.combat_seq),
      win_realm: Number(city?.owner ?? 0),
      realm_num_list: REALMS.map(realm => ({ realm, all_teams: combats.filter(c => c.realm === realm).length, remain_teams: 0 })),
      combating_list: [],
      not_combattle_list: [],
      combat_list: [...combats].reverse().map(c => ({ id: BigInt(c.recordId), role_list: [{
        realm: c.realm, role_id: BigInt(c.rid), name: c.name, lev: c.lev, zone_id: c.zoneId,
        fc: Math.min(4294967295, c.fc), looks: c.looks, is_win: c.won ? 1 : -1,
      }] })),
    });
  }

  /** `S31904{city_id}` → `R31904`：城池内阵营伤害榜 */
  private onCityRealmRank(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const g = loadGlobal(ctx.world.deps.repo, ctx.world.now());
    const cid = toNum(ctx.data.city_id);
    const city = g.cities[String(cid)] ?? { dmg: {}, role_dmg: {} };
    const realm = myRealm(g, player.rid);
    const rid = player.rid;
    const rows = REALMS.map((r) => {
      const dmg = Number(city.dmg?.[String(r)] ?? 0);
      const roleNum = Object.keys(city.role_dmg ?? {}).filter((k) => (g.members[k] ?? 0) === r).length;
      return { realm: r, dmg, role_num: roleNum, rank: 0 };
    }).sort((a, b) => b.dmg - a.dmg);
    let myRank = 0;
    for (let i = 0; i < rows.length; i++) {
      rows[i].rank = i + 1;
      if (rows[i].realm === realm) myRank = i + 1;
    }
    ctx.session.send(NProto.R31904, {
      city_id: cid,
      my_rank: myRank,
      my_realm: realm,
      my_dmg: BigInt(Number(city.role_dmg?.[String(rid)] ?? 0)),
      my_role_num: rows.find((r) => r.realm === realm)?.role_num ?? 0,
      realm_list: rows.map((r) => ({ rank: r.rank, realm: r.realm, dmg: BigInt(r.dmg), role_num: r.role_num })),
    });
  }

  /** `S31905{city_id}` → `R31905`：城池内个人伤害榜（前 50） */
  private onCityRoleRank(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const g = loadGlobal(ctx.world.deps.repo, ctx.world.now());
    const cid = toNum(ctx.data.city_id);
    const city = g.cities[String(cid)] ?? { role_dmg: {} };
    const realm = myRealm(g, player.rid);
    const rid = player.rid;
    const entries = Object.entries(city.role_dmg ?? {})
      .map(([k, v]) => [Number(k), Number(v)] as [number, number])
      .sort((a, b) => b[1] - a[1]);
    const roleList: Record<string, unknown>[] = [];
    for (let i = 0; i < Math.min(50, entries.length); i++) {
      const [rrid, dmg] = entries[i];
      const row = ctx.world.deps.repo.getRole(rrid);
      roleList.push({
        rank: i + 1,
        role_id: BigInt(rrid),
        dmg: BigInt(dmg),
        name: row?.name ?? '',
        realm: g.members[String(rrid)] ?? 0,
        zone_id: ZONE_ID,
      });
    }
    let myRank = 0;
    let myDmg = 0;
    for (let i = 0; i < entries.length; i++) {
      if (entries[i][0] === rid) {
        myRank = i + 1;
        myDmg = entries[i][1];
        break;
      }
    }
    ctx.session.send(NProto.R31905, {
      city_id: cid,
      my_rank: myRank,
      my_role_id: BigInt(rid),
      my_dmg: BigInt(myDmg),
      my_name: player.name,
      my_realm: realm,
      my_zone_id: ZONE_ID,
      role_list: roleList,
    });
  }

  private combat(ctx: GameContext): SiegeCombat | undefined {
    return loadGlobal(ctx.world.deps.repo, ctx.world.now()).cities[String(Number(ctx.data.city_id))]?.combats
      ?.find(c => c.recordId === Number(ctx.data.id));
  }

  /** Stored snapshots stay tied to the battle even after the player changes teams. */
  private onFightDetail(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const combat = this.combat(ctx);
    const replay = combat && ctx.world.deps.repo.getBattleRecord(player.row.zone_id, combat.recordId);
    const foe = (replay?.role_list as Record<string, any>[] | undefined)?.find(role => role.group === 2);
    ctx.session.send(NProto.R31906, {
      city_id: toNum(ctx.data.city_id),
      id: BigInt(toNum(ctx.data.id)),
      record_id: BigInt(combat?.recordId ?? 0),
      role_list: combat ? [{ realm: combat.realm, role_id: BigInt(combat.rid), name: combat.name,
        zone_id: combat.zoneId, fc: BigInt(combat.fc), is_win: combat.won ? 1 : -1,
        hero_list: combat.heroes, pos_list: combat.positions }, ...(foe ? [{
          realm: 0, role_id: 0n, name: foe.name, zone_id: Number(foe.zone_id),
          fc: BigInt(foe.hero_list.reduce((sum: number, h: Record<string, unknown>) => sum + heroFightCapacity(
            ctx.world.deps.data, { ...h, stage: 0 }, ctx.world.deps.data.record('hero_data', 'heroBase', Number(h.base_id))), 0)),
          is_win: combat.won ? -1 : 1,
          hero_list: foe.hero_list.map((h: Record<string, unknown>) => ({ ...h, dragon_vein_status: 0 })),
          pos_list: foe.hero_list.map((h: Record<string, unknown>) => ({ pos: Number(h.pos), id: Number(h.id) })),
        }] : [])] : [],
    });
  }

  /** Native boss-city replay details. */
  private onVideoDetail(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const combat = this.combat(ctx);
    ctx.session.send(NProto.R31907, {
      city_id: toNum(ctx.data.city_id),
      id: BigInt(toNum(ctx.data.id)),
      role_list: combat ? [{ name: combat.name, lev: combat.lev, zone_id: combat.zoneId, realm: combat.realm,
        record_id: BigInt(combat.recordId), dmg: BigInt(combat.dmg), fc: BigInt(combat.fc),
        hero_list: combat.heroes, pos_list: combat.positions }] : [],
    });
  }

  /** `S31908{}` → `R31908`：阵营积分榜（赛季内占领城池得分） */
  private onRealmRank(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const g = loadGlobal(ctx.world.deps.repo, ctx.world.now());
    const realm = myRealm(g, player.rid);
    const occupy: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0 };
    for (const c of Object.values(g.cities)) {
      if (occupy[Number(c.owner)] !== undefined) occupy[Number(c.owner)] += 1;
    }
    const rows = REALMS.map((r) => ({
      realm: r,
      occupy_num: occupy[r],
      score: g.score[String(r)] ?? 0,
      today_add: g.today_add[String(r)] ?? 0,
      rank: 0,
    })).sort((a, b) => b.score - a.score || b.occupy_num - a.occupy_num || a.realm - b.realm);
    let my = { rank: 0, occupy_num: 0, score: 0, today_add: 0 };
    for (let i = 0; i < rows.length; i++) {
      rows[i].rank = i + 1;
      if (rows[i].realm === realm) my = rows[i];
    }
    ctx.session.send(NProto.R31908, {
      my_rank: my.rank,
      my_realm: realm,
      my_occupy_num: my.occupy_num,
      my_score: my.score,
      my_today_add: my.today_add,
      rank_list: rows.map((r) => ({
        rank: r.rank,
        realm: r.realm,
        occupy_num: r.occupy_num,
        score: r.score,
        today_add: r.today_add,
      })),
    });
  }

  /** `S31909{}` → `R31909`：个人伤害榜（赛季内总伤害，前 50） */
  private onDmgRank(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const g = loadGlobal(ctx.world.deps.repo, ctx.world.now());
    const realm = myRealm(g, player.rid);
    const rid = player.rid;
    const entries = Object.entries(g.dmg_rank)
      .map(([k, v]) => [Number(k), Number(v)] as [number, number])
      .sort((a, b) => b[1] - a[1]);
    const roleList: Record<string, unknown>[] = [];
    for (let i = 0; i < Math.min(50, entries.length); i++) {
      const [rrid, dmg] = entries[i];
      const row = ctx.world.deps.repo.getRole(rrid);
      roleList.push({
        rank: i + 1,
        realm: g.members[String(rrid)] ?? 0,
        zone_id: ZONE_ID,
        dmg: BigInt(dmg),
        name: row?.name ?? '',
      });
    }
    let myRank = 0;
    let myDmg = 0;
    for (let i = 0; i < entries.length; i++) {
      if (entries[i][0] === rid) {
        myRank = i + 1;
        myDmg = entries[i][1];
        break;
      }
    }
    ctx.session.send(NProto.R31909, {
      my_rank: myRank,
      my_realm: realm,
      my_zone_id: ZONE_ID,
      my_dmg: BigInt(myDmg),
      my_name: player.name,
      rank_list: roleList,
    });
  }

  /** `S31910{}` → `R31910`：击杀榜，09-24 版已删除，回空 */
  private onKillRank(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const g = loadGlobal(ctx.world.deps.repo, ctx.world.now());
    ctx.session.send(NProto.R31910, {
      my_rank: 0,
      my_realm: myRealm(g, player.rid),
      my_zone_id: ZONE_ID,
      my_kill_num: 0,
      my_name: player.name,
      rank_list: [],
    });
  }

  /* ------------------------- 布阵 / 派遣 ------------------------- */

  /**
   * `S31911{list[{type, pos_list[{pos,id}], city_id}]}` → `R31911{res,msg}`。
   * type=41/42/43 按等级解锁；布阵后推 R31927（私服增强，客户端不依赖）。
   */
  private onSaveEmbattle(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const g = loadGlobal(ctx.world.deps.repo, ctx.world.now());
    const rs = structuredClone(getSiegeSave(player, ctx.world.now()));
    const owned = new Map(getHeroes(player).heroes.map(h => [Number(h.id), h]));
    const lev = player.lev;
    const list = Array.isArray(ctx.data.list) ? (ctx.data.list as Record<string, unknown>[]) : [];
    if (list.length === 0) {
      ctx.session.send(NProto.R31911, { res: 1, msg: '' });
      return;
    }
    const types = new Set<number>();
    for (const item of list) {
      const t = toNum(item.type);
      if (!(EMB_TYPES as readonly number[]).includes(t) || types.has(t)) {
        ctx.session.send(NProto.R31911, { res: 0, msg: '队伍类型错误' });
        return;
      }
      types.add(t);
      if (lev < EMB_UNLOCK[t]) {
        ctx.session.send(NProto.R31911, { res: 0, msg: `${EMB_UNLOCK[t]}级解锁该队伍` });
        return;
      }
      const pos: Record<string, number> = {};
      const posList = Array.isArray(item.pos_list) ? (item.pos_list as Record<string, unknown>[]) : [];
      for (const p of posList) {
        const pi = toNum(p.pos);
        const hid = toNum(p.id);
        if (!Number.isInteger(pi) || pi < 1 || pi > MAX_POS || pi in pos || (hid !== 0 && Object.values(pos).includes(hid))) {
          ctx.session.send(NProto.R31911, { res: 0, msg: '站位或武将重复' }); return;
        }
        if (hid && !owned.has(hid)) {
          ctx.session.send(NProto.R31911, { res: 0, msg: '存在未拥有的武将' });
          return;
        }
        if (hid && Number(heroLinkEffective(ctx.world.deps.data,player,owned.get(hid)!).lev) < 100) {
          ctx.session.send(NProto.R31911, { res: 0, msg: '武将达到100级才能上阵' }); return;
        }
        if (hid) pos[String(pi)] = hid;
      }
      if(heroLinkConflict(ctx.world.deps.data,player,Object.values(pos))){ctx.session.send(NProto.R31911,{res:0,msg:'羁绊链接的武将不可同时上阵'});return;}
      const team = rs.emb[String(t)] ?? { city_id: 0, pos: {} };
      team.pos = pos;
      // Placement is a separate S31914 action; editing cannot move a team around its checks.
      rs.emb[String(t)] = team;
    }
    const assigned = new Set<number>();
    for (const team of Object.values(rs.emb)) {
      for (const hid of Object.values(team.pos)) {
        if (assigned.has(hid)) { ctx.session.send(NProto.R31911, { res: 0, msg: '同一武将不能同时加入多支队伍' }); return; }
        assigned.add(hid);
      }
    }
    if (seasonActive(ctx.world.now())) track(rs, 'embattle');
    try { player.commitMutation(() => {
      for (const type of types) rs.emb[String(type)].snapshot = this.snapshot(ctx, rs.emb[String(type)]);
      player.set('siege', rs); persistGlobal(ctx.world.deps.repo, g);
    }); }
    catch { ctx.session.send(NProto.R31911, { res: 0, msg: '布阵保存失败，请重试' }); return; }
    ctx.session.send(NProto.R31911, { res: 1, msg: '布阵成功' });
    ctx.session.send(NProto.R31927, { is_embattle: 1 });
  }

  /** `S31912{}` → `R31912`：我的攻城队伍列表（三支队伍槽位全量下发） */
  private onEmbattleList(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    loadGlobal(ctx.world.deps.repo, ctx.world.now());
    const teams = teamsOf(ctx.world.deps.data, player, getSiegeSave(player, ctx.world.now()));
    const embattleList = EMB_TYPES.map((t) => {
      const team = teams.get(t);
      return {
        type: t,
        hero_list: team?.heroList ?? [],
        pos_list: team?.posList ?? [],
        fc: team?.fc ?? 0,
        city_id: team?.cityId ?? 0,
        unlock_lev: EMB_UNLOCK[t],
      };
    });
    ctx.session.send(NProto.R31912, { embattle_list: embattleList });
  }

  /** `S31913{type}` → `R31913`：队伍可派遣城池列表（局域网宽松：全部 17 城可选） */
  private onEmbCities(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const g = loadGlobal(ctx.world.deps.repo, ctx.world.now());
    const realm = myRealm(g, player.rid);
    const t = toNum(ctx.data.type);
    const lst = cityIds(ctx.world.deps.data).filter(cid => cid > 4 || cid === realm).map((cid) => {
      let num = 0;
      for (const r of ctx.world.deps.repo.allRoles()) {
        const raw = ctx.world.deps.repo.loadModule<SiegeRoleSave | null>(r.rid, 'siege', null);
        if (!raw?.emb) continue;
        for (const team of Object.values(raw.emb)) {
          if (Number(team?.city_id ?? 0) === cid && team?.pos && Object.keys(team.pos).length > 0 && (g.members[String(r.rid)] ?? 0) === realm) {
            num += 1;
          }
        }
      }
      return { city_id: cid, emb_num: num, is_flag: Number(g.cities[String(cid)]?.flags?.[String(realm)] ?? 0) };
    });
    const visible = canView(g, player, ctx.world.deps.data);
    ctx.session.send(NProto.R31913, { type: t, can_see: visible ? 1 : 0,
      embattle_city_list: lst.map(row => visible ? row : { ...row, emb_num: 0, is_flag: 0 }) });
  }

  /**
   * `S31914{city_id, type}` → `R31914{res,msg,city_id,type}`。
   *
   * 派遣队伍到城池；非己方城池由共享引擎进行真实战斗，
   * 累积到阵营总伤害与个人伤害榜；阵营总伤害反超 → 立即占领 + 阵营积分 + 军功。
   */
  private onAssign(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const g = loadGlobal(ctx.world.deps.repo, ctx.world.now());
    const cid = toNum(ctx.data.city_id);
    const t = toNum(ctx.data.type);
    const failRes = (msg: string): void => {
      ctx.session.send(NProto.R31914, { res: 0, msg, city_id: cid, type: t });
    };

    if (!cityIds(ctx.world.deps.data).includes(cid)) return failRes('城池不存在');
    if (!(EMB_TYPES as readonly number[]).includes(t)) return failRes('队伍类型错误');
    if (!marchOpen(ctx.world.now())) return failRes(seasonActive(ctx.world.now()) ? '夜间休息期不可攻击或迁移，8:00后开放' : '本赛季已结束');
    const lev = player.lev;
    if (lev < EMB_UNLOCK[t]) return failRes(`${EMB_UNLOCK[t]}级解锁该队伍`);
    const realm = myRealm(g, player.rid);
    if (!realm) return failRes('尚未加入阵营');
    if (cid <= 4 && cid !== realm) return failRes('不能派遣到其他阵营的大本营');
    const rs = structuredClone(getSiegeSave(player, ctx.world.now()));
    const teams = teamsOf(ctx.world.deps.data, player, rs);
    const team = teams.get(t);
    if (!team || team.posList.length === 0) return failRes('请先编辑队伍阵容');
    const heroIds = team.posList.map(p => p.id);
    if (heroIds.length !== Object.keys(rs.emb[String(t)].pos).length || new Set(heroIds).size !== heroIds.length
      || team.posList.some(p => !Number.isInteger(p.pos) || p.pos < 1 || p.pos > MAX_POS)
      || team.heroList.some(h => Number(h.lev) < 100)) return failRes('队伍存在无效、未满100级或重复的武将，请重新布阵');
    for (const [type, other] of Object.entries(rs.emb)) {
      if (Number(type) !== t && Object.values(other.pos).some(id => heroIds.includes(id))) return failRes('同一武将不能同时加入多支队伍');
    }
    rs.emb[String(t)].city_id = cid;
    track(rs, 'embattle');

    let dmg = 0;
    try {
      rs.emb[String(t)].snapshot ??= this.snapshot(ctx, rs.emb[String(t)]);
      const record = Number(g.cities[String(cid)].owner) !== realm ? this.battle(ctx, rs.emb[String(t)], cid) : undefined;
      player.commitMutation(() => {
        player.set('siege', rs);
        if (record) dmg = this.settleAttack(ctx, g, rs, cid, t, record);
        persistGlobal(ctx.world.deps.repo, g);
      });
    } catch (error) {
      ctx.world.log.error(`攻城结算失败: ${String(error)}`);
      return failRes('攻城保存失败，请重试');
    }
    if (dmg > 0) pushRoleData(ctx.session);
    ctx.session.send(NProto.R31914, { res: 1, msg: dmg ? `攻城成功,造成伤害${dmg}` : '派遣成功', city_id: cid, type: t });
    ctx.session.send(NProto.R31927, { is_embattle: 1 });
    for (const [ridStr, r] of Object.entries(g.members)) {
      const session = ctx.world.getOnline(Number(ridStr));
      if (!session?.player) continue;
      session.send(NProto.R31922, {
        city_list: [cityProto(g, ctx.world.deps.repo, cid,
          canView(g, session.player, ctx.world.deps.data) ? Number(r) : 0)],
      });
    }
  }

  /** Reuse BWXX unit appearances; provisional server balance is keyed by city level. */
  private bossUnitId(cityId: number): number { return 10001 + ((cityId - 5) % 12 + 12) % 12; }

  private snapshot(ctx: GameContext, team: SiegeTeam): NonNullable<SiegeTeam['snapshot']> {
    const player = ctx.session.player!, data = ctx.world.deps.data;
    const owned = new Map(getHeroes(player).heroes.map(h => [Number(h.id), h]));
    const view = teamView(data, owned, { city_id: team.city_id, pos: team.pos }, player);
    return { ...view, haloId: currentHalo(player, data, team.pos)?.id ?? 0,
      artifacts: structuredClone(equippedArtifactsOf(data, player)),
      units: ourUnits(ctx, player, undefined, 1, team.pos).map(unit => {
        const { buffs, combatAttrs, ...saved } = unit;
        return { ...saved, combatAttrs: [...(combatAttrs ?? new Map())] };
      }) };
  }

  private battle(ctx: GameContext, team: SiegeTeam, cityId: number): BattleRecord {
    const balance = ctx.world.deps.data.record<Record<string, number>>('npc_balance_data', 'siege', cityLevel(ctx.world.deps.data, cityId));
    if (!balance || !Number.isInteger(balance.level) || balance.level < 1 || balance.level > 600 ||
      !Number.isInteger(balance.star) || balance.star < 1 || balance.star > 10 ||
      !Number.isInteger(balance.wake_lev) || balance.wake_lev < 0 || balance.wake_lev > 1 ||
      !Number.isFinite(balance.hpPct) || balance.hpPct < 0 || balance.hpPct > 100000 ||
      !Number.isFinite(balance.atkPct) || balance.atkPct < 0 || balance.atkPct > 10000)
      throw new Error('攻城守将数值配置缺失或无效');
    const rows = unitHeroes(ctx.world.deps.data, this.bossUnitId(cityId));
    if (!rows.length) throw new Error('攻城守将配置缺失');
    const foes = enemyUnitsFromBriefs(ctx, rows.map(row => ({
      base_id: Number(row.hero_base_id), lev: balance.level, star: balance.star, wake_lev: balance.wake_lev, pos: Number(row.pos),
      hpPct: balance.hpPct, atkPct: balance.atkPct,
    })));
    const snapshot = team.snapshot!;
    const units = structuredClone(snapshot.units).map(unit => ({ ...unit, buffs: new Map(), combatAttrs: new Map(unit.combatAttrs) }));
    return makeBattleRecord(ctx, ctx.session.player!, { type: 30, stageId: 0, sceneId: 101,
      positions: team.pos, ourUnits: units, ourArtifacts: structuredClone(snapshot.artifacts), ourHaloId: snapshot.haloId,
      foeUnits: foes, foeName: String(cityCfg(ctx.world.deps.data)[String(cityId)]?.city_name ?? '城池守将') });
  }

  /**
   * Persist the replay and award actual applied hero/artifact damage in the caller's transaction.
   */
  private settleAttack(ctx: GameContext, g: SiegeGlobal, rs: SiegeRoleSave, cityId: number, type: number, record: BattleRecord): number {
    const player = ctx.session.player!;
    const realm = myRealm(g, player.rid);
    const city = g.cities[String(cityId)];
    const teams = teamsOf(ctx.world.deps.data, player, rs);
    const team = teams.get(type)!;
    const dmg = [...(record.hero_stat ?? []), ...(record.ga_stat ?? [])]
      .filter(row => Number(row.group) === 1).reduce((sum, row) => sum + Number(row.total_dmg ?? 0), 0);
    if (!Number.isSafeInteger(dmg) || dmg < 0) throw new Error('攻城伤害超出可保存范围');
    const recordId = ctx.world.deps.repo.insertBattleRecord(player.row.zone_id, player.rid, record as unknown as Record<string, unknown>);
    city.combats ??= [];
    city.combats.push({ recordId, rid: player.rid, realm, name: player.name, lev: player.lev,
      zoneId: player.row.zone_id, fc: team.fc, looks: buildLooks(player), heroes: team.heroList,
      positions: team.posList, dmg, won: record.result === 1 });
    if (city.combats.length > 50) city.combats.splice(0, city.combats.length - 50);
    const rid = player.rid;
    city.dmg[String(realm)] = (city.dmg[String(realm)] ?? 0) + dmg;
    city.role_dmg[String(rid)] = (city.role_dmg[String(rid)] ?? 0) + dmg;
    g.dmg_rank[String(rid)] = (g.dmg_rank[String(rid)] ?? 0) + dmg;

    // 军功: 伤害每 1 万换 10 军功（保底 10），喂 19410/战令的获得军功任务
    const exploit = dmg > 0 ? Math.max(10, Math.trunc(dmg / 10000) * 10) : 0;
    addRes(player, RES_ATTR.military_exploit, exploit);
    track(rs, 'combat');
    track(rs, 'exploit', exploit);
    trackDmg(rs, dmg);

    // 占领判定: 总伤害最高阵营
    let topRealm = 0;
    let topDmg = 0;
    for (const [r, d] of Object.entries(city.dmg)) {
      if (Number(d) > topDmg) {
        topDmg = Number(d);
        topRealm = Number(r);
      }
    }
    if (topDmg > 0 && topRealm !== Number(city.owner)) {
      city.owner = topRealm;
      city.occupy_time = ctx.world.now();
      const pts = CITY_SCORE[cityType(ctx.world.deps.data, cityId)] ?? 20;
      g.score[String(topRealm)] = (g.score[String(topRealm)] ?? 0) + pts;
      g.today_add[String(topRealm)] = (g.today_add[String(topRealm)] ?? 0) + pts;
      if (topRealm === realm) track(rs, 'occupy', cityLevel(ctx.world.deps.data, cityId));
    }

    return dmg;
  }

  /* ------------------------- 城内玩家 / 指挥者 ------------------------- */

  /** `S31916{city_id}` → `R31916`：城内玩家列表（同战场可见） */
  private onCityRoles(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const g = loadGlobal(ctx.world.deps.repo, ctx.world.now());
    const cid = toNum(ctx.data.city_id);
    const realm = myRealm(g, player.rid);
    const command = commandOf(g, realm);
    const visible = canView(g, player, ctx.world.deps.data) && (cid > 4 || cid === realm);
    const roleList: CityRoleBrief[] = [];
    for (const r of visible ? ctx.world.deps.repo.allRoles(player.row.zone_id) : []) {
      if (myRealm(g, r.rid) !== realm || r.zone_id !== player.row.zone_id) continue;
      const subject = ctx.world.getOnline(r.rid)?.player ?? new Player(ctx.world.deps.repo, r, () => ctx.world.now());
      const raw = subject.peek<SiegeRoleSave>('siege') ?? ctx.world.deps.repo.loadModule<SiegeRoleSave | null>(r.rid, 'siege', null);
      const emb = raw?.emb;
      if (!emb) continue;
      let fc = 0;
      const owned = new Map<number, HeroEntity>();
      for (const h of ctx.world.deps.repo.loadModule<{ heroes?: HeroEntity[] } | null>(r.rid, 'hero', null)?.heroes ?? []) {
        if (h && h.id) owned.set(Number(h.id), h);
      }
      for (const team of Object.values(emb)) {
        if (Number(team?.city_id ?? 0) === cid && team?.pos && Object.keys(team.pos).length > 0) {
          fc = teamView(ctx.world.deps.data, owned, team, subject).fc;
          break;
        }
      }
      if (fc > 0) {
        roleList.push({ id: r.rid, name: r.name, lev: r.lev, zone_id: r.zone_id, fc: Math.min(4294967295, fc), looks: buildLooks(subject) });
      }
    }
    ctx.session.send(NProto.R31916, {
      city_id: cid,
      role_list: roleList,
      can_see: visible ? 1 : 0,
      min_lev: command.min_lev,
      min_fc: command.min_fc,
    });
  }

  /** `S31917{}` → `R31917`：派遣门槛回读 */
  private onLimitQuery(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const g = loadGlobal(ctx.world.deps.repo, ctx.world.now());
    const command = commandOf(g, myRealm(g, player.rid));
    ctx.session.send(NProto.R31917, { min_lev: command.min_lev, min_fc: command.min_fc });
  }

  /** `S31918{min_lev, min_fc}` → `R31918`：指挥者设置本阵营公告/部署查看门槛 */
  private onLimitSet(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const g = loadGlobal(ctx.world.deps.repo, ctx.world.now());
    if (!isLeader(g, player.rid)) {
      ctx.session.send(NProto.R31918, { res: 0, msg: '只有指挥官可以设置' });
      return;
    }
    const lev = Number(ctx.data.min_lev), fc = Number(ctx.data.min_fc);
    if (!Number.isSafeInteger(lev) || lev < 0 || lev > 32767 || !Number.isSafeInteger(fc) || fc < 0) {
      ctx.session.send(NProto.R31918, { res: 0, msg: '查看条件无效' }); return;
    }
    const command = commandOf(g, myRealm(g, player.rid));
    command.min_lev = lev; command.min_fc = fc;
    if (!this.commitReward(ctx, NProto.R31918, () => persistGlobal(ctx.world.deps.repo, g))) return;
    ctx.session.send(NProto.R31918, { res: 1, msg: '设置成功' });
  }

  /** `S31919{city_id, flag}` → `R31919`：指挥者标记城池 + R31924 通知同阵营在线成员 */
  private onFlag(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const g = loadGlobal(ctx.world.deps.repo, ctx.world.now());
    const cid = toNum(ctx.data.city_id);
    const flag = toNum(ctx.data.flag, -1);
    if (!cityIds(ctx.world.deps.data).includes(cid)) {
      ctx.session.send(NProto.R31919, { res: 0, msg: '城池不存在', city_id: cid, flag });
      return;
    }
    if (!isLeader(g, player.rid)) {
      ctx.session.send(NProto.R31919, { res: 0, msg: '只有指挥官可以标记', city_id: cid, flag });
      return;
    }
    if (flag !== 0 && flag !== 1) {
      ctx.session.send(NProto.R31919, { res: 0, msg: '标记无效', city_id: cid, flag: 0 }); return;
    }
    const realm = myRealm(g, player.rid);
    g.cities[String(cid)].flags[String(realm)] = flag;
    if (!this.commitReward(ctx, NProto.R31919, () => persistGlobal(ctx.world.deps.repo, g), { city_id: cid, flag })) return;
    ctx.session.send(NProto.R31919, { res: 1, msg: '', city_id: cid, flag });
    const cfg = cityCfg(ctx.world.deps.data)[String(cid)];
    const cityName = String(cfg?.city_name ?? cid);
    const notice = `指挥官${flag ? '标记' : '取消标记'}了【${cityName}】,请盟友留意!`;
    for (const [ridStr, r] of Object.entries(g.members)) {
      if (Number(r) === realm) {
        const session = ctx.world.getOnline(Number(ridStr));
        if (session?.player && canView(g, session.player, ctx.world.deps.data)) session.send(NProto.R31924, { city_id: cid, notice_msg: notice });
      }
    }
  }

  /** `S31921{annoucement}` → `R31921`：指挥者修改攻城公告（最长 200 字） */
  private onAnnouncement(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const g = loadGlobal(ctx.world.deps.repo, ctx.world.now());
    const text = String(ctx.data.annoucement ?? '').slice(0, 200);
    const realm = myRealm(g, player.rid), command = commandOf(g, realm);
    if (!isLeader(g, player.rid)) {
      ctx.session.send(NProto.R31921, { res: 0, msg: '只有指挥官可以修改公告', annoucement: '' });
      return;
    }
    command.announcement = text;
    if (!this.commitReward(ctx, NProto.R31921, () => persistGlobal(ctx.world.deps.repo, g), { annoucement: '' })) return;
    ctx.session.send(NProto.R31921, { res: 1, msg: '', annoucement: text });
    for (const [rid, memberRealm] of Object.entries(g.members)) {
      const session = ctx.world.getOnline(Number(rid));
      if (memberRealm === realm && Number(rid) !== player.rid && session?.player && canView(g, session.player, ctx.world.deps.data)) {
        session.send(NProto.R31921, { res: 1, msg: '', annoucement: text });
      }
    }
  }

  /* ------------------------- 队伍查询 ------------------------- */

  /** `S31923{city_id}` → `R31923`：我在某城的队伍阵容 */
  private onMyTeamAtCity(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    loadGlobal(ctx.world.deps.repo, ctx.world.now());
    const cid = toNum(ctx.data.city_id);
    const teams = teamsOf(ctx.world.deps.data, player, getSiegeSave(player, ctx.world.now()));
    const team = [...teams.values()].find((t) => t.cityId === cid);
    ctx.session.send(NProto.R31923, {
      city_id: cid,
      hero_list: team?.heroList ?? [],
      pos_list: team?.posList ?? [],
    });
  }

  /** `S31925{}` → `R31925`：我的攻城队伍列表（选队进攻，只含有阵容的） */
  private onMyTeams(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    loadGlobal(ctx.world.deps.repo, ctx.world.now());
    const teams = teamsOf(ctx.world.deps.data, player, getSiegeSave(player, ctx.world.now()));
    const lst = [...teams.entries()]
      .filter(([, t]) => t.posList.length > 0)
      .sort((a, b) => a[0] - b[0])
      .map(([ty, t]) => ({ city_id: t.cityId, type: ty, fc: t.fc }));
    ctx.session.send(NProto.R31925, { city_emb_lists: lst });
  }

  /* ------------------------- 结算领奖 ------------------------- */

  private commitReward(ctx: GameContext, cmd: number, action: () => void, fields: Record<string, unknown> = {}): boolean {
    try { ctx.session.player!.commitMutation(action); return true; }
    catch {
      ctx.session.send(cmd, { res: 0, msg: '奖励保存失败，请重试', ...fields });
      return false;
    }
  }

  /**
   * `S31928{}` → `R31928{res,msg}`：领取结算奖励。
   *
   * 每月 8/16/25 号 24:00 结算快照，按阵营积分排名（rank_type=1）与个人伤害排名
   * （rank_type=2）取 `kf_city_data.rankInfo` 奖励，每期只能领一次。
   */
  private onSettleReward(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const g = loadGlobal(ctx.world.deps.repo, ctx.world.now());
    const rid = player.rid;
    const snap = [...g.settled].reverse().find((x) => canClaimSnapshot(g, x, rid));
    if (!snap) {
      ctx.session.send(NProto.R31928, { res: 0, msg: '暂无可领取的结算奖励' });
      return;
    }
    const realm = rewardRealm(g, snap, rid);
    const myDmg = snap.dmg_rank.find(([rrid]) => rrid === rid)?.[1] ?? 0;
    const realmScore = snap.score_rank.find(([r]) => r === realm)?.[1] ?? 0;
    if (!realm || (!myDmg && !realmScore)) {
      ctx.session.send(NProto.R31928, { res: 0, msg: '上赛季未参与攻城,无奖励' });
      return;
    }
    const got: { items: { base_id: number; num: number }[]; assets: { label: string; num: number }[] } = { items: [], assets: [] };
    const realmRank = snap.score_rank.findIndex(([r]) => r === realm) + 1;
    if (!this.commitReward(ctx, NProto.R31928, () => {
      if (realmRank > 0 && realmScore > 0) {
        for (const row of rankAwards(ctx.world.deps.data, realmRank, 1)) {
          const r = grantByDesc(player, row.award);
          got.items.push(...r.items);
          got.assets.push(...r.assets);
        }
      }
      if (myDmg > 0) {
        const dmgRank = snap.dmg_rank.findIndex(([rrid]) => rrid === rid) + 1;
        for (const row of rankAwards(ctx.world.deps.data, dmgRank, 2)) {
          const r = grantByDesc(player, row.award);
          got.items.push(...r.items);
          got.assets.push(...r.assets);
        }
      }
      snap.claimed.push(rid);
      persistGlobal(ctx.world.deps.repo, g);
    })) return;
    pushGainPopup(ctx.session, got);
    ctx.session.send(NProto.R31928, { res: 1, msg: '结算奖励领取成功' });
  }

  /* ------------------------- 霸业之证（战令） ------------------------- */

  /** 战令任务视图（Python `_order_task_view`/`_order_views`） */
  private orderTaskView(
    o: SiegeOrderSave,
    cfgList: OrderTaskRow[],
    progress: Record<string, number>,
    claimed: number[]
  ): { id: number; value: number; target_value: number; status: number; row: OrderTaskRow }[] {
    return cfgList.map((row) => {
      const tid = toNum(row.task_id);
      const target = toNum(row.value, 1);
      const val = Math.min(progress[String(row.type ?? '')] ?? 0, target);
      const status = claimed.includes(tid) ? ST_GAIN : val >= target ? ST_FINISH : ST_DOING;
      return { id: tid, value: val, target_value: target, status, row };
    });
  }

  private stripTasks(views: { id: number; value: number; target_value: number; status: number }[]): Record<string, unknown>[] {
    return views.map((t) => ({ id: t.id, value: t.value, target_value: t.target_value, status: t.status }));
  }

  /**
   * `S31881{}` → `R31881`：霸业之证信息（id/lev/exp + 服务端生成的 50 级等级奖励表）。
   * `exp` 字段是 uint16 —— 上限被 `addOrderExp` 收敛在 1000 以内，不会溢出。
   */
  private onOrderInfo(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    loadGlobal(ctx.world.deps.repo, ctx.world.now());
    const o = getSiegeSave(player, ctx.world.now()).order;
    const now = ctx.world.now();
    const lt = new Date(now * 1000);
    const start = day0(lt.getFullYear(), lt.getMonth() + 1, 1);
    const end = day0(lt.getFullYear(), lt.getMonth() + 1, 26);
    const weekEnd = Math.min(end, day0(lt.getFullYear(), lt.getMonth() + 1, Math.floor((lt.getDate() - 1) / 5) * 5 + 6));
    const dailyEnd = day0(lt.getFullYear(), lt.getMonth() + 1, lt.getDate()) + 86400;
    ctx.session.send(NProto.R31881, {
      id: ORDER_ID,
      start_time: start,
      end_time: end,
      status: 1,
      lev: o.lev,
      exp: o.exp,
      is_adv: o.is_adv,
      is_reward_week: o.reward_week ?? 0,
      week_end_time: weekEnd,
      daily_end_time: dailyEnd,
      lev_award_list: Array.from({ length: ORDER_MAX_LEV }, (_, i) => levAward(i + 1)),
    });
  }

  /** `S31882{}` → `R31882`：霸业之证任务（每日/5日/赛季 + 等级领取状态） */
  private onOrderTasks(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    loadGlobal(ctx.world.deps.repo, ctx.world.now());
    const o = getSiegeSave(player, ctx.world.now()).order;
    const cfg = orderCfg(ctx.world.deps.data);
    const levAwardRows = Array.from({ length: ORDER_MAX_LEV }, (_, i) => i + 1)
      .filter((l) => l <= o.lev)
      .map((l) => ({
        lev: l,
        is_reward: o.claimed_lev.includes(l) ? 1 : 0,
        is_adv_reward: o.claimed_adv.includes(l) ? 1 : 0,
      }));
    ctx.session.send(NProto.R31882, {
      id: ORDER_ID,
      status: 1,
      lev: o.lev,
      is_adv: o.is_adv,
      lev_award: levAwardRows,
      week_tasks: this.stripTasks(this.orderTaskView(o, cfg.week, o.week, o.claimed_week)),
      month_tasks: this.stripTasks(this.orderTaskView(o, cfg.month, o.month, o.claimed_month)),
      daily_tasks: this.stripTasks(this.orderTaskView(o, cfg.daily, o.daily, o.claimed_daily)),
    });
  }

  /** `S31886{num}` → `R31886{res,msg,num}`：元宝购买战令等级（600 元宝/级） */
  private onOrderBuyLev(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const o = getSiegeSave(player, ctx.world.now()).order;
    let num = Math.max(0, toNum(ctx.data.num));
    if (!Number.isSafeInteger(num) || num <= 0 || o.lev >= ORDER_MAX_LEV) {
      ctx.session.send(NProto.R31886, { res: 0, msg: '无法购买', num });
      return;
    }
    num = Math.min(num, ORDER_MAX_LEV - o.lev);
    const cost = num * ORDER_LEV_PRICE;
    if (getRes(player, RES_ATTR.gold) < cost) {
      ctx.session.send(NProto.R31886, { res: 0, msg: '元宝不足', num });
      return;
    }
    if (!this.commitReward(ctx, NProto.R31886, () => {
      if (!costRes(player, RES_ATTR.gold, cost)) throw new Error('元宝不足');
      o.lev += num;
      player.markDirty('siege');
    }, { num })) return;
    ctx.session.send(NProto.R31886, { res: 1, msg: '', num });
  }

  /** `S31887{}` → `R31887{res,msg}`：领取每周霸业经验（siege_order_data['2'].week_exp） */
  private onOrderWeekReward(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const o = getSiegeSave(player, ctx.world.now()).order;
    if (o.reward_week) {
      ctx.session.send(NProto.R31887, { res: 0, msg: '本周已领取' });
      return;
    }
    const exp = toNum(orderCfg(ctx.world.deps.data).act?.week_exp);
    if (!this.commitReward(ctx, NProto.R31887, () => {
      if (exp > 0) addOrderExp(o, exp);
      o.reward_week = 1;
      player.markDirty('siege');
    })) return;
    ctx.session.send(NProto.R31887, { res: 1, msg: '' });
  }

  /** 战令任务领奖公共体（31890/31891/31892 → Python `_do_claim_task`） */
  private claimTask(ctx: GameContext, group: 'daily' | 'week' | 'month'): void {
    const player = ctx.session.player;
    if (!player) return;
    loadGlobal(ctx.world.deps.repo, ctx.world.now());
    const rs = getSiegeSave(player, ctx.world.now());
    const o = rs.order;
    const cfg = orderCfg(ctx.world.deps.data);
    const pick = () => {
      const rows = group === 'daily' ? cfg.daily : group === 'week' ? cfg.week : cfg.month;
      const progress = group === 'daily' ? o.daily : group === 'week' ? o.week : o.month;
      const claimed = group === 'daily' ? o.claimed_daily : group === 'week' ? o.claimed_week : o.claimed_month;
      return this.orderTaskView(o, rows, progress, claimed);
    };
    const respCmd = group === 'daily' ? NProto.R31890 : group === 'week' ? NProto.R31891 : NProto.R31892;
    const pushCmd = group === 'daily' ? NProto.R31893 : group === 'week' ? NProto.R31884 : NProto.R31885;
    const tid = toNum(ctx.data.id);
    const task = pick().find((t) => t.id === tid);
    if (!task) {
      ctx.session.send(respCmd, { res: 0, msg: '任务不存在', id: tid });
      return;
    }
    if (task.status === ST_GAIN) {
      ctx.session.send(respCmd, { res: 0, msg: '奖励已领取', id: tid });
      return;
    }
    if (task.status !== ST_FINISH) {
      ctx.session.send(respCmd, { res: 0, msg: '任务未完成', id: tid });
      return;
    }
    const exp = toNum(task.row.award);
    if (!this.commitReward(ctx, respCmd, () => {
      addOrderExp(o, exp);
      (group === 'daily' ? o.claimed_daily : group === 'week' ? o.claimed_week : o.claimed_month).push(tid);
      player.markDirty('siege');
    }, { id: tid })) return;
    ctx.session.send(respCmd, { res: 1, msg: '', id: tid });
    // 客户端增量刷新: R31893 日 / R31884 周 / R31885 月
    ctx.session.send(pushCmd, { [`${group}_tasks`]: this.stripTasks(pick()) });
  }

  /** `S31889{lev}` → `R31889`：领取战令等级奖励（普通档；is_adv=1 时连同进阶档）+ R31883 */
  private onOrderLevAward(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    loadGlobal(ctx.world.deps.repo, ctx.world.now());
    const o = getSiegeSave(player, ctx.world.now()).order;
    const lev = toNum(ctx.data.lev);
    if (!Number.isSafeInteger(lev) || lev < 1 || lev > ORDER_MAX_LEV || lev > o.lev) {
      ctx.session.send(NProto.R31889, { res: 0, msg: '等级未达到', lev });
      return;
    }
    const awards: { base_id: number; quantity: number }[] = [];
    if (!o.claimed_lev.includes(lev)) {
      awards.push(...(levAward(lev).award as { base_id: number; quantity: number }[]));
    }
    if (o.is_adv && !o.claimed_adv.includes(lev)) {
      awards.push(...(levAward(lev).award2 as { base_id: number; quantity: number }[]));
    }
    if (awards.length === 0) {
      ctx.session.send(NProto.R31889, { res: 0, msg: '奖励已领取', lev });
      return;
    }
    if (!this.commitReward(ctx, NProto.R31889, () => {
      grantAwardList(player, awards);
      if (!o.claimed_lev.includes(lev)) o.claimed_lev.push(lev);
      if (o.is_adv && !o.claimed_adv.includes(lev)) o.claimed_adv.push(lev);
      player.markDirty('siege');
    }, { lev })) return;
    ctx.session.send(NProto.R31889, { res: 1, msg: '', lev });
    // R31883 刷新等级奖励领取状态
    ctx.session.send(NProto.R31883, {
      lev_award: Array.from({ length: ORDER_MAX_LEV }, (_, i) => i + 1)
        .filter((l) => l <= o.lev)
        .map((l) => ({
          lev: l,
          is_reward: o.claimed_lev.includes(l) ? 1 : 0,
          is_adv_reward: o.claimed_adv.includes(l) ? 1 : 0,
        })),
    });
  }

  /** `S31888{}` → `R31888`：一键领取所有可领的战令任务经验（私服扩展） */
  private onOrderClaimAll(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    loadGlobal(ctx.world.deps.repo, ctx.world.now());
    const o = getSiegeSave(player, ctx.world.now()).order;
    const cfg = orderCfg(ctx.world.deps.data);
    let total = 0;
    const pending: { claimed: number[]; id: number }[] = [];
    const groups: [OrderTaskRow[], Record<string, number>, number[]][] = [
      [cfg.daily, o.daily, o.claimed_daily],
      [cfg.week, o.week, o.claimed_week],
      [cfg.month, o.month, o.claimed_month],
    ];
    for (const [rows, progress, claimed] of groups) {
      for (const t of this.orderTaskView(o, rows, progress, claimed)) {
        if (t.status === ST_FINISH) {
          total += toNum(t.row.award);
          pending.push({ claimed, id: t.id });
        }
      }
    }
    if (total <= 0) {
      ctx.session.send(NProto.R31888, { res: 0, msg: '没有可领取的奖励' });
      return;
    }
    if (!this.commitReward(ctx, NProto.R31888, () => {
      for (const task of pending) task.claimed.push(task.id);
      addOrderExp(o, total);
      player.markDirty('siege');
    })) return;
    ctx.session.send(NProto.R31888, { res: 1, msg: `领取成功,霸业经验+${total}` });
  }

  /* ------------------------- 19410 攻城活跃任务 ------------------------- */

  /** 活跃任务面板视图（Python `_act_view`） */
  private actView(rs: SiegeRoleSave): {
    taskList: Record<string, unknown>[];
    finishNum: number;
    progressList: Record<string, unknown>[];
  } {
    const act = rs.act;
    const taskList = ACT_TASKS.map((t) => {
      const prog = Math.min(act.p[t.key] ?? 0, t.max);
      const status = act.claimed.includes(t.id) ? ST_GAIN : prog >= t.max ? ST_FINISH : ST_DOING;
      return {
        id: t.id,
        name: t.name,
        progress: prog,
        max_progress: t.max,
        status,
        award: t.award,
        link: TASK_LINK,
      };
    });
    const finishNum = act.claimed.length;
    const progressList = ACT_BOXES.map((box) => {
      const status = act.boxes.includes(box.num) ? ST_GAIN : finishNum >= box.num ? ST_FINISH : ST_DOING;
      return { num: box.num, status, award: box.award };
    });
    return { taskList, finishNum, progressList };
  }

  /** `S19410{activity_id}` → `R19410`：攻城活跃任务面板（activity_id=5401） */
  private onActivity(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    loadGlobal(ctx.world.deps.repo, ctx.world.now());
    const actId = toNum(ctx.data.activity_id);
    if (actId !== ACTIVITY_ID) return;
    const now = ctx.world.now();
    const lt = new Date(now * 1000);
    const start = day0(lt.getFullYear(), lt.getMonth() + 1, 1);
    const end = day0(lt.getFullYear(), lt.getMonth() + 1, 26);
    const { taskList, finishNum, progressList } = this.actView(getSiegeSave(player, ctx.world.now()));
    ctx.session.send(NProto.R19410, {
      activity_id: actId,
      unique_id: 1,
      start_time: start,
      end_time: end,
      status: 1,
      entrance: 0,
      task_list: taskList,
      finish_num: finishNum,
      finish_num_max: ACT_TASKS.length,
      progress_list: progressList,
    });
  }

  /** `S19412{id}` → `R19412`：领取活跃任务奖励 + R19411/R19414 刷新 */
  private onActivityClaim(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    loadGlobal(ctx.world.deps.repo, ctx.world.now());
    const tid = toNum(ctx.data.id);
    const task = ACT_TASKS.find((t) => t.id === tid);
    if (!task) {
      ctx.session.send(NProto.R19412, { res: 0, msg: '任务不存在', id: tid });
      return;
    }
    const act = getSiegeSave(player, ctx.world.now()).act;
    if (act.claimed.includes(tid)) {
      ctx.session.send(NProto.R19412, { res: 0, msg: '奖励已领取', id: tid });
      return;
    }
    const prog = act.p[task.key] ?? 0;
    if (prog < task.max) {
      ctx.session.send(NProto.R19412, { res: 0, msg: '任务未完成', id: tid });
      return;
    }
    if (!this.commitReward(ctx, NProto.R19412, () => {
      grantAwardList(player, task.award);
      act.claimed.push(tid);
      player.markDirty('siege');
    }, { id: tid })) return;
    ctx.session.send(NProto.R19412, { res: 1, msg: '', id: tid });
    // R19411 任务状态刷新 + R19414 宝箱进度刷新
    ctx.session.send(NProto.R19411, { id: tid, progress: Math.min(prog, task.max), status: ST_GAIN });
    const { finishNum, progressList } = this.actView(getSiegeSave(player, ctx.world.now()));
    ctx.session.send(NProto.R19414, { finish_num: finishNum, finish_num_max: ACT_TASKS.length, progress_list: progressList });
  }

  /** `S19413{reward_num}` → `R19413`：领取活跃宝箱（完成 N 个任务） */
  private onActivityBox(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    loadGlobal(ctx.world.deps.repo, ctx.world.now());
    const num = toNum(ctx.data.reward_num);
    const box = ACT_BOXES.find((b) => b.num === num);
    if (!box) {
      ctx.session.send(NProto.R19413, { res: 0, msg: '宝箱不存在', reward_num: num });
      return;
    }
    const act = getSiegeSave(player, ctx.world.now()).act;
    if (act.boxes.includes(num)) {
      ctx.session.send(NProto.R19413, { res: 0, msg: '宝箱已领取', reward_num: num });
      return;
    }
    if (act.claimed.length < num) {
      ctx.session.send(NProto.R19413, { res: 0, msg: '完成任务数不足', reward_num: num });
      return;
    }
    if (!this.commitReward(ctx, NProto.R19413, () => {
      grantAwardList(player, box.award);
      act.boxes.push(num);
      player.markDirty('siege');
    }, { reward_num: num })) return;
    ctx.session.send(NProto.R19413, { res: 1, msg: '', reward_num: num });
  }
}

/** GM / 测试用：霸业之证进阶直升常量（`ORDER_ADV_LEV_UP`，见 GM「战令进阶」） */
export const SIEGE_ORDER_ADV_LEV_UP = ORDER_ADV_LEV_UP;
