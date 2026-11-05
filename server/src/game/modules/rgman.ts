/**
 * 过关斩将 / 跑男（协议段 `113xx`，客户端 `RgManCtrl` + `DailyDungeonCtrl` 的过关斩将标签）。
 *
 * ## 为什么有这个模块
 * 用户报「**过关斩将不行**」：地图/塔能显示，但**没有层节点**、底部「剩余扫荡次数 0 /
 * 购买次数 0」、「奖励预览 不足undefined个」。抓包只有 `S11301 {is_hard:0}` ——
 * **服务端一条 113xx 都没注册**，客户端拿不到数据自然渲染不出节点。
 *
 * ## 规格来源
 * 参考实现 `reference/theirs/systems/pvp2.py`（"过关斩将/跑男 (RgManCtrl)" 一节），
 * 字段口径与客户端 `main.beautified.js` 的 `sc11301Hdr` / `sc11304Hdr` 逐条对齐。
 *
 * ## 两种模式（★ 关键区别）
 * ```
 * 普通 is_hard=0 = dungeon_data.baseConfig type=1「过关斩将N层」(1010001~1011200)
 *                 ★ 进度/次数与 dungeon.ts【共享】 role['dungeon']
 *                    （普通模式的战斗本身走 S11001/S11005，不在本模块结算）
 * 困难 is_hard=1 = hard_tower_data sheet2 (1~1200, 双队) 进度独立存 role['rgman']
 * ```
 *
 * ## 协议一览
 * ```
 * S11301 {is_hard}      -> R11301 {is_hard,id,free/buy/day_buy/day_free_complete_times,
 *                                  list[{id,hero_base_id,is_pass}], draw_list[{id,status}]}
 *                          ★ draw status: 0=未达成 1=可领 2=已领（客户端映射成 2/1/3 显示）
 * S11302 {is_hard,id}   -> R11302 敌方阵容预览（普通取 unit_data；困难用同序号普通关单位放大等级合成）
 * S11303 {is_hard,id}   -> R11303 最低战力通关记录（局域网无他人记录 → 回空 + 自己战力）
 * S11304 {id}           -> R11304 两队真实模拟结果，战报/进度/奖励原子保存
 * S11305 {id,index}     -> R11305 + R14002 分场播放，重复确认不重复推送
 * S11306 {is_hard,id}   -> R11306 扫荡上一关
 * S11307 {is_hard,buy_type} -> R11307 元宝购买完成次数
 * S11308 {is_hard,id}   -> R11308 领关卡宝箱
 * S11309 {list}         -> R11309 保存困难双队布阵（ComEmbattle [44,45]）
 * S11310 {}             -> R11310 查询困难双队布阵
 * S11311 {}             -> R11311 {status} 困难模式开关（恒 1 开启）
 * S11312 {id,index}     -> R11312 + R14002 已存战报重播
 * S11313 {id,index}     -> 无 R11313，静默
 * ```
 */
import type { GameContext, GameModule, ModuleRegistrar } from '../types.ts';
import type { GameData } from '../../data/configLoader.ts';
import { NProto } from '../../protocol/consts.ts';
import type { Player } from '../player.ts';
import { getHeroes } from './hero.ts';
import { computeFightCapacity } from './role.ts';
import { makeBattleRecord, enemyUnitsFromBriefs, type FoeBrief } from '../services/battle.ts';
import { grantByDesc, pushGainPopup, labelItemId, type GrantResult } from '../services/rewards.ts';
import { addRes, getRes } from '../services/wallet.ts';
import { RES_ATTR } from '../services/attrs.ts';
import {
  dungeonBuyCap,
  dungeonBuyCostOfNth,
  dungeonDailyLimit,
  dungeonIdsOfType,
  getDungeonSave,
  PANEL_REFRESH_DELAYS_MS,
  setRgmanRefreshHook,
} from './dungeon.ts';
/** ★ `unit_data`（敌方阵容表）访问器 —— 与副本战报共用同一份实现 */
import { unitBossId, unitHeroes, type UnitHeroRow } from '../services/units.ts';
import { dailyTaskProgress, DAILY_TASK } from './dailyTask.ts';
import { clearInfo, saveClear } from '../services/dungeonRecords.ts';
import {assertHardTowerQuotaState,hardTowerQuotaLimits} from '../services/hardTowerQuotaStateValidation.ts';
import {validateHardTowerRewards,grantHardTowerRewards,validateNormalTowerRewards,grantNormalTowerRewards,hardTowerPurchaseCost,assertHardTowerEconomy} from '../services/hardTowerRewards.ts';

/* ------------------------------------------------------------------ */
/* 常量                                                                */
/* ------------------------------------------------------------------ */

/** 普通模式 = `dungeon_data` 的 type 1（typeConfig 里叫「试练塔」，就是过关斩将） */
const NORMAL_TYPE = 1;
/** 普通模式首关 id（`typeConfig#1.first_dun_id`），关卡 id = 1010000 + 层号 */
const NORMAL_ID_BASE = 1010000;
/** 困难模式层数（`hard_tower_data#2` 的 1~1200） */
const HARD_MAX = 1200;
/** 困难模式双队布阵的类型（客户端 `ComEmbattleCtrl.openComEmbattleUi([44,45])`） */
const HARD_EMB_TYPES = [44, 45] as const;
/** 困难模式每日免费次数兜底（实际按 `typeConfig#1.count` 对齐） */
const HARD_FREE_FALLBACK = 2;
/** `hero_base_id` 兜底：0 会让客户端 `getHeroBaseByBaseId()` 拿到空对象并崩在 `h.name` */
const FALLBACK_HERO_BASE = 105010;
/** 敌方武将等级上限（与参考实现一致，防止困难高层的等级数字溢出 int16） */
const ENEMY_LEV_CAP = 600;
const POS_MAX = 6;

/**
 * 塔面板里**每侧发几格**（当前层 ± N）。
 *
 * ## 为什么只发这么几格（2026-10-03 用户实测「给我跳转到第一层了」）
 *
 * 客户端 `showItem2()` 的滚动值：
 * ```js
 * var r = t.list.length;            // 我发的节点数
 * var o = r - e - 1;                // e = 当前层在数组里的位置（客户端按数组下标自己算）
 * a = o >= 8 ? (e > 2 ? 360*o + 75 : 360*(r-3) + 75) : (2 >= o ? 0 : 360*o + 75);
 * cp7.viewport.scrollV = a - n;     // n = (cp7.height > 1003) ? cp7.height - 1003 : 0
 * ```
 * `360` 是客户端假设的"每格高度"，而真实内容只有 ~310px/格 ⇒ `a` 比真实滚动上限大得多
 * ⇒ `scrollV` 被夹到**最大值 = 列表底部** ⇒ 玩家看到「第 1 层」。
 * 列表越长偏得越多（1200 格时偏 ~6 万 px ≈ 200 格；46 层时那个值恰好落在 44-46 附近，纯属巧合）。
 *
 * 缩到 5 格后：内容高度 ≈ 视口高度 ⇒ **没有可滚的余量** ⇒ 那个值不管被夹成什么，
 * 可视的 3 格里一定有当前层 ✓（当前层是第 3 格 = 从上数第 3 个、从下数也是第 3 个）。
 *
 * 想恢复"从第 1 层排到当前层"的完整长塔，需要客户端那套布局的真实格高/视口高度
 * （已请用户跑控制台取数），拿到后再回来调这个常量。
 */
const TOWER_WINDOW = 2;

/** 生成塔的窗口：`cur ± TOWER_WINDOW`，升序、夹在 `1..max` */
function towerWindow(cur: number, max: number): number[] {
  const out: number[] = [];
  for (let v = Math.max(1, cur - TOWER_WINDOW); v <= Math.min(max, cur + TOWER_WINDOW); v++) out.push(v);
  return out;
}

/* ------------------------------------------------------------------ */
/* 存档                                                                */
/* ------------------------------------------------------------------ */

export interface RgmanSave {
  /** 已通关的困难层数（当前层 = hard_pass + 1） */
  hard_pass: number;
  /** 每日重置标记 */
  day: string;
  /** 今日已使用的免费次数 */
  free_used: number;
  /** 今日已购买次数 */
  buy: number;
  /** 已消耗的购买次数 */
  buy_used: number;
  /** 已领取的困难宝箱层号（`hard_tower_data#3`） */
  draws: number[];
  /** 困难双队布阵: {type: {pos: 武将实例id}} */
  emb: Record<string, Record<string, number>>;
  battle?: { id: number; record_ids: number[]; played: number[] };
  records?: Record<string, { record_ids: number[]; fc: number }>;
}


export function getRgmanSave(player: Player, now?: number): RgmanSave {
  assertHardTowerQuotaState(player);
  const s = player.get<RgmanSave>('rgman', () => ({
    hard_pass: 0,
    day: '',
    free_used: 0,
    buy: 0,
    buy_used: 0,
    draws: [],
    emb: {},
  }));
  // Rank projections and other pure readers must not advance a daily period.
  if (now === undefined) return s;
  for (const key of ['free_used', 'buy', 'buy_used'] as const) {
    if (s[key] === undefined) { s[key] = 0; player.markDirty('rgman'); }
  }
  if (s.hard_pass === undefined) { s.hard_pass = 0; player.markDirty('rgman'); }
  if (s.draws === undefined) { s.draws = []; player.markDirty('rgman'); }
  if (s.emb === undefined) { s.emb = {}; player.markDirty('rgman'); }
  const day = new Date((now + 8 * 3600) * 1000).toISOString().slice(0, 10);
  const old = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s.day ?? '');
  if (old) {
    const canonical = `${old[1]}-${old[2].padStart(2, '0')}-${old[3].padStart(2, '0')}`;
    if (s.day !== canonical) { s.day = canonical; player.markDirty('rgman'); }
  }
  if (!s.day) { s.day = day; player.markDirty('rgman'); }
  else if (s.day < day) {
    s.day = day;
    s.free_used = 0;
    s.buy = 0;
    s.buy_used = 0;
    player.markDirty('rgman');
  }
  return s;
}

/* ------------------------------------------------------------------ */
/* 配置表读取                                                          */
/* ------------------------------------------------------------------ */

interface DungeonRow {
  id?: unknown;
  name?: unknown;
  type?: unknown;
  unit_id?: unknown;
  award?: unknown;
  first_award?: unknown;
  pass_award?: unknown;
}

interface HardStageRow {
  id?: unknown;
  name?: unknown;
  unit_id_1?: unknown;
  unit_id_2?: unknown;
  fc_1?: unknown;
  fc_2?: unknown;
  award?: unknown;
  first_award?: unknown;
}

/** 810 层的 `unit_id` 不再是 101000+层，所以一律以配置行为准 */
function dungeonBase(data: GameData): Record<string, DungeonRow> {
  return data.sheet<DungeonRow>('dungeon_data', 'baseConfig');
}

/** Shared configuration also contains daily and country stages; 113xx normal mode owns type 1 only. */
function normalTowerRow(data: GameData, id: number): DungeonRow | undefined {
  if (!Number.isSafeInteger(id) || id <= 0) return undefined;
  const row = dungeonBase(data)[String(id)];
  return row && Number(row.type) === NORMAL_TYPE ? row : undefined;
}

function hardStages(data: GameData): Record<string, HardStageRow> {
  return data.sheet<HardStageRow>('hard_tower_data', '2');
}

function hardDraws(data: GameData): Record<string, { id?: unknown; gain?: unknown }> {
  return data.sheet<{ id?: unknown; gain?: unknown }>('hard_tower_data', '3');
}

function hardCostTiers(data: GameData): Record<string, { times?: unknown; gold?: unknown }> {
  return data.sheet<{ times?: unknown; gold?: unknown }>('hard_tower_data', '4');
}

/** 普通关（第 `stage` 层）的配置行；不存在返回 undefined */
function normalRow(data: GameData, stage: number): DungeonRow | undefined {
  return dungeonBase(data)[String(NORMAL_ID_BASE + stage)];
}

/** 关卡节点头像：拿不到守将时兜底一个真实武将（否则客户端崩在 `h.name`） */
function stageHeroBase(data: GameData, stage: number): number {
  const row = normalRow(data, stage);
  const bid = row ? unitBossId(data, Number(row.unit_id ?? 0)) : 0;
  return bid || FALLBACK_HERO_BASE;
}

/* ------------------------------------------------------------------ */
/* 敌方阵容                                                            */
/* ------------------------------------------------------------------ */

/** `unit_data.hero` 一条 -> R11302/R11304 的敌方武将摘要 */
function enemyBrief(
  data: GameData,
  row: UnitHeroRow,
  levScale = 1,
  levAdd = 0
): Record<string, unknown> {
  const baseId = Number(row.hero_base_id ?? 0);
  const base = data.record<Record<string, unknown>>('hero_data', 'heroBase', baseId) ?? {};
  return {
    pos: Number(row.pos ?? 0),
    base_id: baseId,
    lev: Math.min(ENEMY_LEV_CAP, Math.max(1, Math.round(Number(row.lev ?? 1) * levScale + levAdd))),
    star: Number(row.star ?? 1),
    stage: 0,
    weak_lev: Number(row.wake_lev ?? 0) || 0,
    realm: Number(base.realm ?? 0),
  };
}

/**
 * 困难关的敌方阵容。
 *
 * ★ `hard_tower_data#2` 的 `unit_id_1/2`（1000001+/1001201+）**不在 `unit_data` 里** ——
 *   官方那两套是隐藏单位。参考实现的做法是「**用同序号普通关的单位放大等级合成**」
 *   本服目前仍使用该近似阵容，预览与战斗一致，数值并非 8827 原服实证：
 *   单位取普通关 `1010000+stage` 的 `unit_id`（1200 层全都有，已核对无缺失）。
 */
function hardEnemyBriefs(data: GameData, stage: number, index: number): Record<string, unknown>[] {
  const row = normalRow(data, stage);
  if (!row) return [];
  const scale = 2 + index;
  return unitHeroes(data, Number(row.unit_id ?? 0)).map((h) => enemyBrief(data, h, scale, stage));
}

/* ------------------------------------------------------------------ */
/* 次数（普通模式与 dungeon 共享；困难模式独立）                          */
/* ------------------------------------------------------------------ */

export interface RgmanTimes {
  /** 剩余免费完成次数 */
  free: number;
  /** 剩余已购完成次数 */
  buy: number;
  /** 今日已购买次数 */
  dayBuy: number;
  /** 今日已使用免费次数 */
  dayFree: number;
}

/** 普通模式：与 dungeon type=1 同一口径（`today_pass` / `buy_count`） */
function normalTimes(ctx: GameContext, player: Player): RgmanTimes {
  const limitRaw = dungeonDailyLimit(ctx, NORMAL_TYPE);
  const limit = limitRaw > 0 ? limitRaw : 99;
  const save = getDungeonSave(player, ctx.world.now?.() ?? Math.floor(Date.now()/1000));
  const used = Number(save.todayPass[String(NORMAL_TYPE)] ?? 0);
  const bought = Number(save.buyCount[String(NORMAL_TYPE)] ?? 0);
  const over = Math.max(0, used - limit);
  return {
    free: Math.max(0, limit - used),
    buy: Math.max(0, bought - over),
    dayBuy: bought,
    dayFree: Math.min(used, limit),
  };
}

/** 困难模式：独立存档；免费次数按 `typeConfig#1.count` 对齐 */
function hardFreeLimit(ctx: GameContext): number {
  const limit = dungeonDailyLimit(ctx, NORMAL_TYPE);
  return limit > 0 ? limit : HARD_FREE_FALLBACK;
}

function hardTimes(ctx: GameContext, save: RgmanSave): RgmanTimes {
  const limit = hardFreeLimit(ctx);
  return {
    free: Math.max(0, limit - save.free_used),
    buy: Math.max(0, save.buy - save.buy_used),
    dayBuy: save.buy,
    dayFree: Math.min(save.free_used, limit),
  };
}

/** 消耗 1 次完成次数（优先免费，其次已购），返回是否成功 */
function consumeTime(times: RgmanTimes, save: RgmanSave): boolean {
  if (times.free > 0) {
    save.free_used += 1;
    return true;
  }
  if (times.buy > 0) {
    save.buy_used += 1;
    return true;
  }
  return false;
}

/* ------------------------------------------------------------------ */
/* 奖励                                                                */
/* ------------------------------------------------------------------ */

/** `GrantResult` -> R11304/R11308 的 `[{base_id, quantity}]` */
function rewardList(got: GrantResult): { base_id: number; quantity: number }[] {
  const merged = new Map<number, number>();
  for (const it of got.items) merged.set(it.base_id, (merged.get(it.base_id) ?? 0) + it.num);
  for (const a of got.assets) {
    const id = labelItemId(a.label);
    if (id > 0) merged.set(id, (merged.get(id) ?? 0) + a.num);
  }
  return [...merged.entries()].map(([base_id, quantity]) => ({ base_id, quantity }));
}

/* ------------------------------------------------------------------ */
/* 战斗判定                                                            */
/* ------------------------------------------------------------------ */

/** 自己武将 -> R11304 的 `s_hero_list` 条目（字段与 `s_hero_list` schema 对齐） */
function myBrief(data: GameData, pos: number, hero: Record<string, any>): Record<string, unknown> {
  const base = data.record<Record<string, unknown>>('hero_data', 'heroBase', hero.base_id) ?? {};
  return {
    pos,
    base_id: Number(hero.base_id),
    lev: Number(hero.lev ?? 1),
    star: Number(hero.star ?? 1),
    stage: Number(hero.stage ?? 0),
    weak_lev: Number(hero.wake_lev ?? 0),
    realm: Number(base.realm ?? 0),
  };
}

/* ------------------------------------------------------------------ */
/* 模块                                                                */
/* ------------------------------------------------------------------ */

export class RgmanModule implements GameModule {
  readonly name = 'rgman';

  register(reg: ModuleRegistrar): void {
    reg.on(NProto.S11301, (ctx) => this.withQuotaGuard(ctx, () => this.onInfo(ctx)));
    reg.on(NProto.S11302, (ctx) => this.withQuotaGuard(ctx, () => this.onEnemy(ctx)));
    reg.on(NProto.S11303, (ctx) => this.withQuotaGuard(ctx, () => this.onRecord(ctx)));
    reg.on(NProto.S11304, (ctx) => this.withQuotaGuard(ctx, () => this.onFight(ctx)));
    reg.on(NProto.S11305, (ctx) => this.withQuotaGuard(ctx, () => this.onFightStep(ctx)));
    reg.on(NProto.S11306, (ctx) => this.withQuotaGuard(ctx, () => this.onSweep(ctx)));
    reg.on(NProto.S11307, (ctx) => this.withQuotaGuard(ctx, () => this.onBuy(ctx)));
    reg.on(NProto.S11308, (ctx) => this.withQuotaGuard(ctx, () => this.onDraw(ctx)));
    reg.on(NProto.S11309, (ctx) => this.withQuotaGuard(ctx, () => this.onSaveEmb(ctx)));
    reg.on(NProto.S11310, (ctx) => this.withQuotaGuard(ctx, () => this.onQueryEmb(ctx)));
    reg.on(NProto.S11311, (ctx) => this.onHardStatus(ctx));
    reg.on(NProto.S11312, (ctx) => this.withQuotaGuard(ctx, () => this.onVideo(ctx)));
    /** ★ S11313 没有对应的 R11313（客户端关结算界面时发），静默不落盘 */
    reg.on(NProto.S11313, () => undefined);
    /**
     * ★★ 让 `dungeon.ts` 在过关斩将（type=1）挑战成功后**主动推一份 R11301**。
     *   客户端打完一场只会把界面显示回来（`openRunManUi(_, true)`），
     *   塔数据只在界面第一次创建时拉过 —— 不补推的话塔一直停在旧的当前层（用户实测）。
     */
    setRgmanRefreshHook((c, isHard) => this.pushInfo(c, isHard));
  }

  private withQuotaGuard(ctx: GameContext, action: () => void): void {
    const hard = [11304, 11305, 11309, 11310, 11312].includes(ctx.cmd) || this.isHard(ctx.data);
    if (hard && ctx.session.player) {
      try {
        assertHardTowerQuotaState(ctx.session.player, hardTowerQuotaLimits(ctx.world.deps.data));
        if ([11304,11306,11307,11308].includes(ctx.cmd)) assertHardTowerEconomy(ctx);
      }
      catch (error) {
        const msg = error instanceof Error ? error.message : '困难塔次数存档异常，请联系管理员修复';
        ctx.world.log.error(`困难塔拒绝异常次数来源 cmd=${ctx.cmd}: ${msg}`);
        if ([11302, 11303, 11304, 11305, 11306, 11307, 11308, 11309, 11312].includes(ctx.cmd))
          ctx.session.send(ctx.cmd, {res: 0, msg, is_hard: 1, id: Number(ctx.data.id) || 0, index: Number(ctx.data.index) || 0, buy_type: Number(ctx.data.buy_type) || 0});
        return;
      }
    }
    if (!hard && ctx.session.player && [11306, 11308].includes(ctx.cmd)) {
      try { assertHardTowerEconomy(ctx); }
      catch (error) {
        const msg = error instanceof Error ? error.message : '普通塔奖励存档异常，请联系管理员修复';
        ctx.world.log.error(`普通塔拒绝异常奖励来源 cmd=${ctx.cmd}: ${msg}`);
        ctx.session.send(ctx.cmd, {res: 0, msg, is_hard: 0, id: Number(ctx.data.id) || 0});
        return;
      }
    }
    action();
  }

  private isHard(data: Record<string, unknown>): number {
    return Number(data.is_hard) ? 1 : 0;
  }

  /* ------------------------- 11301 面板 ------------------------- */

  /** `S11301 {is_hard}` 处理器 */
  private onInfo(ctx: GameContext): void {
    this.pushInfo(ctx, this.isHard(ctx.data));
  }

  /**
   * 下发面板数据（`R11301`）。
   *
   * 客户端 `sc11301Hdr` 会拿 `list[].id` 去查 `gBaseCfg`（普通）/ `gGgzjBCfg`（困难），
   * 拿 `hero_base_id` 去查 `heroBase`，所以：
   *   - 普通模式 `id` = **dungeon id**（1010001…），`hero_base_id` = 该关单位的守将
   *   - 困难模式 `id` = **层号 1…1200**，`hero_base_id` 取同序号普通关的守将
   *   - `draw_list` 只放**配了宝箱的层**（普通 = 有 `pass_award` 的每 10 层，困难 = sheet3）
   *
   * ★★ 除了应答 `S11301`，**通关/扫荡/购买之后也要主动调它**（见 `register()` 里的
   *   `setRgmanRefreshHook` 与本文件各处的 `this.pushInfo(...)`）——
   *   客户端只有在界面**第一次创建**时才会 `cs11301` 拉数据，否则塔的"当前层"永远停在旧位置。
   */
  private pushInfo(ctx: GameContext, isHard: number): void {
    const player = ctx.session.player;
    if (!player) return;
    const data = ctx.world.deps.data;
    /**
     * ★ 诊断日志：塔"卡在旧层"这类问题时，看这一行就知道服务端到底发的哪一层
     *   （客户端会拿 `id` 去定位当前节点并 `scrollV` 滚过去）。
     */
    const trace = (cur: number, count: number): void => {
      ctx.world.log.info(
        `过关斩将面板推送 rid=${player.rid} is_hard=${isHard} id=${cur} 节点=${count}`
      );
    };
    const list: { id: number; hero_base_id: number; is_pass: number }[] = [];
    const drawList: { id: number; status: number }[] = [];

    if (!isHard) {
      /** 普通：进度就是 `dungeon.his`（与 S11001/S11005 同一份数据） */
      const save = getDungeonSave(player, ctx.world.now?.() ?? Math.floor(Date.now()/1000));
      const base = dungeonBase(data);
      const ids = dungeonIdsOfType(ctx, NORMAL_TYPE);
      let cur = ids.length > 0 ? ids[ids.length - 1] : NORMAL_ID_BASE + 1;
      let foundCur = false;
      for (const id of ids) {
        const row = base[String(id)] ?? {};
        const his = save.his[String(id)];
        const passed = !!his && his.count > 0;
        if (!passed && !foundCur) {
          cur = id;
          foundCur = true;
        }
        /**
         * 宝箱（里程碑）状态: 0 未达成 / 1 可领 / 2 已领。
         * ★ 客户端把它们映射成 2/1/3 显示（`0 -> 2`、`1 -> 1(红点)`、`2 -> 3`）。
         *   只有配了 `pass_award` 的层（每 10 层一个，共 120 个）才进 `draw_list` ——
         *   空 `draw_list` 会让客户端的「奖励预览」显示「不足undefined个」。
         */
        if (row.pass_award) {
          drawList.push({ id, status: passed ? (his?.is_pass_award ? 2 : 1) : 0 });
        }
      }
      /**
       * ★★★ 客户端 `p.index = a + 1`（**数组位置**，不是服务端字段），`r = list.length`，
       *   滚动值 `a = 360*(r - e - 1) + 75` 是按"每格 360px"算的 —— 真实内容只有 ~310px/格，
       *   列表越长这个值超出真实滚动上限越多，最终被夹到**列表底部 ⇒ 玩家看到第 1 层**
       *   （用户实测：「给我跳转到第一层了」；46 层时恰好落在 44-46 附近，是巧合）。
       *
       *   ⇒ 只发**当前层前后各 `TOWER_WINDOW` 格**：内容高度 ≈ 视口高度 ⇒ 没有可滚余量，
       *     而当前层正好落在"从上数第 3 个、从下数也是第 3 个"⇒ **可视的 3 格里一定有它** ✓
       */
      const times = normalTimes(ctx, player);
      const windowIds = ids.filter((id) => Math.abs(id - cur) <= TOWER_WINDOW);
      for (const id of windowIds) {
        const his = save.his[String(id)];
        list.push({
          id,
          hero_base_id: stageHeroBase(data, id - NORMAL_ID_BASE),
          is_pass: his && his.count > 0 ? 1 : 0,
        });
      }
      trace(cur, list.length);
      ctx.session.send(NProto.R11301, {
        is_hard: 0,
        id: cur,
        free_complete_times: times.free,
        buy_complete_times: times.buy,
        day_buy_complete_times: times.dayBuy,
        day_free_complete_times: times.dayFree,
        list,
        draw_list: drawList,
      });
      return;
    }

    /** 困难：进度独立存 `role['rgman'].hard_pass`，层号 1…1200 */
    const save = getRgmanSave(player, ctx.world.now?.() ?? Math.floor(Date.now()/1000));
    const stages = hardStages(data);
    const maxStage = Math.min(HARD_MAX, Object.keys(stages).length || HARD_MAX);
    const cur = Math.min(save.hard_pass + 1, maxStage);
    for (const stage of towerWindow(cur, maxStage)) {
      list.push({
        id: stage,
        hero_base_id: stageHeroBase(data, stage),
        is_pass: stage <= save.hard_pass ? 1 : 0,
      });
    }
    for (const key of Object.keys(hardDraws(data))) {
      const id = Number(key);
      if (!Number.isFinite(id)) continue;
      let status = 0;
      if (id <= save.hard_pass) status = save.draws.includes(id) ? 2 : 1;
      drawList.push({ id, status });
    }
    drawList.sort((a, b) => a.id - b.id);
    const times = hardTimes(ctx, save);
    trace(cur, list.length);
    ctx.session.send(NProto.R11301, {
      is_hard: 1,
      id: cur,
      free_complete_times: times.free,
      buy_complete_times: times.buy,
      day_buy_complete_times: times.dayBuy,
      day_free_complete_times: times.dayFree,
      list,
      draw_list: drawList,
    });
  }

  /* ------------------------- 11302 敌方预览 ------------------------- */

  private onEnemy(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const data = ctx.world.deps.data;
    const isHard = this.isHard(ctx.data);
    const id = Number(ctx.data.id) || 0;

    const fail = (msg: string): void => {
      ctx.session.send(NProto.R11302, {
        res: 0,
        msg,
        is_hard: isHard,
        id,
        enemy_index_list: [],
        minfc_role_name: '',
      });
    };

    let groups: { index: number; enemy_list: Record<string, unknown>[] }[];
    if (!isHard) {
      const row = normalTowerRow(data, id);
      if (!row) return fail('关卡不存在');
      groups = [{ index: 1, enemy_list: unitHeroes(data, Number(row.unit_id ?? 0)).map((h) => enemyBrief(data, h)) }];
    } else {
      if (id < 1 || id > HARD_MAX || !hardStages(data)[String(id)]) return fail('关卡不存在');
      groups = [1, 2].map((index) => ({ index, enemy_list: hardEnemyBriefs(data, id, index) }));
    }
    ctx.session.send(NProto.R11302, {
      res: 1,
      msg: '',
      is_hard: isHard,
      id,
      enemy_index_list: groups,
      /** 「最低战力通关」名字，局域网没有别人的记录 → 空（客户端会提示 gLang 14107） */
      minfc_role_name: '',
    });
  }

  /* ------------------------- 11303 通关记录 ------------------------- */

  private onRecord(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const id = Number(ctx.data.id) || 0;
    if (!this.isHard(ctx.data) && !normalTowerRow(ctx.world.deps.data, id)) {
      ctx.session.send(NProto.R11303, {res: 0, msg: '普通塔关卡不存在', is_hard: 0, id});
      return;
    }
    const own = this.isHard(ctx.data) ? getRgmanSave(player, ctx.world.now?.() ?? Math.floor(Date.now()/1000)).records?.[String(id)] : undefined;
    const info = clearInfo(ctx, this.isHard(ctx.data) ? 'hardTower' : 'dungeon', id);
    ctx.session.send(NProto.R11303, {
      res: 1,
      msg: '',
      is_hard: this.isHard(ctx.data),
      id: Number(ctx.data.id) || 0,
      ...info,
      self_record_id_list: info.self_record_id_list.length ? info.self_record_id_list : own?.record_ids.map((record_id, i) => ({ index: i + 1, record_id })) ?? [],
      self_fc: info.self_fc || own?.fc || 0,
    });
  }

  /* ------------------------- 11304 困难挑战 ------------------------- */

  /** Both teams settle once here. 11305 and 11312 only play the saved battles. */
  private onFight(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const data = ctx.world.deps.data;
    const id = Number(ctx.data.id) || 0;
    const save = getRgmanSave(player, ctx.world.now?.() ?? Math.floor(Date.now()/1000));

    const fail = (msg: string): void => {
      ctx.session.send(NProto.R11304, { res: 0, msg, id, is_all_win: 0, index_list: [], reward: [] });
    };

    const row = hardStages(data)[String(id)];
    if (!row) return fail('关卡不存在');
    if (id !== save.hard_pass + 1) return fail('请先通关前一关');
    try { validateHardTowerRewards(data, row.award); validateHardTowerRewards(data, row.first_award); }
    catch (error) { return fail(error instanceof Error ? error.message : '困难塔奖励配置异常'); }
    /**
     * ★★ **困难挑战不消耗次数**（与普通模式同一口径，2026-10-03 用户实测）：
     *   面板底部的「剩余扫荡次数 / 剩余购买次数」是**扫荡**的预算，
     *   挑战（打赢就推进一层）本来就不该扣 —— 否则爬到一半就被卡住。
     *   次数只在 `11306` 扫荡时消耗。
     */

    const heroes = getHeroes(player).heroes;
    const owned = new Set(heroes.map(hero => hero.id));
    const used = new Set<number>();
    const teams = HARD_EMB_TYPES.map(type => save.emb[String(type)] ?? {});
    for (const team of teams) {
      if (!Object.keys(team).length) return fail('请为两支队伍分别布阵');
      for (const [pos, hero] of Object.entries(team)) {
        if (!Number.isInteger(Number(pos)) || Number(pos) < 1 || Number(pos) > POS_MAX ||
            !owned.has(hero) || used.has(hero)) return fail('双队阵容无效，请重新布阵');
        used.add(hero);
      }
    }
    const name = String(row.name ?? `困难${id}`);
    const enemies = [1, 2].map(index => hardEnemyBriefs(data, id, index));
    if (enemies.some(team => !team.length)) return fail('敌方阵容配置缺失');
    const records = teams.map((positions, i) => {
      const record = makeBattleRecord(ctx, player, { type: 32, stageId: id, sceneId: 101, positions,
        // Use exactly the previewed enemies, without shrinking them to the player's team size or power.
        foeUnits: enemyUnitsFromBriefs(ctx, enemies[i].map(enemy => ({ ...enemy,
          wake_lev: Number(enemy.weak_lev) || 0 })) as unknown as FoeBrief[]), foeName: `${name}-${i + 1}队` });
      record.record_type = 18;
      record.hardTower = {stageId: id, index: i + 1};
      return record;
    });
    const allWin = records.every(record => record.result === 1);
    let rewards: { base_id: number; quantity: number }[] = [];
    try {
      player.commitMutation(() => {
        const recordIds = records.map(record => ctx.world.deps.repo.insertBattleRecord(
          player.row.zone_id, player.rid, record as unknown as Record<string, unknown>));
        save.battle = { id, record_ids: recordIds, played: [] };
        if (allWin) {
          save.hard_pass = id;
          save.records ??= {};
          save.records[String(id)] = { record_ids: recordIds,
            fc: Math.min(0xffffffff, Math.max(1, teams.reduce((sum, team) => sum + computeFightCapacity(player, data, team), 0))) };
          saveClear(ctx, 'hardTower', id, recordIds, save.records[String(id)].fc);
          const got = grantHardTowerRewards(ctx, row.award);
          const first = grantHardTowerRewards(ctx, row.first_award);
          rewards = rewardList({ items: [...got.items, ...first.items], assets: [...got.assets, ...first.assets] });
        }
        player.markDirty('rgman');
        dailyTaskProgress(player, DAILY_TASK.endless, 1);
      });
    } catch (error) {
      ctx.world.log.error(`保存困难双队战斗失败: ${String(error)}`);
      return fail('战斗保存失败，请稍后重试');
    }
    const indexList = records.map((record, i) => ({
      index: i + 1,
      is_win: record.result === 1 ? 1 : 0,
      s_zone_id: player.row.zone_id,
      s_name: player.name,
      t_zone_id: 0,
      t_name: `${name}-${i + 1}队`,
      hero_stat: record.hero_stat,
      ga_stat: record.ga_stat,
      s_looks: [],
      t_looks: [],
      s_hero_list: Object.entries(teams[i]).map(([pos, id]) => myBrief(data, Number(pos), heroes.find(hero => hero.id === id)!)),
      t_hero_list: enemies[i],
    }));

    ctx.session.send(NProto.R11304, {
      res: 1,
      msg: '',
      id,
      is_all_win: allWin ? 1 : 0,
      index_list: indexList,
      reward: rewards,
    });
    ctx.world.log.info(
      `过关斩将(困难) rid=${player.rid} 第${id}层 ${allWin ? '通关' : '失败'} ` +
        `分场结果 ${records.map(record => record.result).join('/')}`
    );
    /** ★ 通关了 → 面板重推（客户端不会自己重拉；隐藏时滚动不生效，所以按时间表连推几次） */
    if (allWin) {
      this.pushInfo(ctx, 1);
      /** 困难塔也是 `R11301`（`sd11301Hdr` → `showItem2` → `cp7`），时间表同 `dungeon.ts` */
      for (const delayMs of PANEL_REFRESH_DELAYS_MS) {
        setTimeout(() => {
          const s = ctx.world.getOnline(player.rid);
          if (s?.player) this.pushInfo({ ...ctx, session: s }, 1);
        }, delayMs);
      }
    }
  }

  /* ------------------------- 11305 分场确认 ------------------------- */

  private onFightStep(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const id = Number(ctx.data.id);
    const index = Number(ctx.data.index);
    const battle = getRgmanSave(player, ctx.world.now?.() ?? Math.floor(Date.now()/1000)).battle;
    const record = battle?.id === id && Number.isInteger(index) && index >= 1 && index <= 2
      ? this.hardRecord(ctx, battle.record_ids[index - 1], id, index) : undefined;
    if (!battle || !record || (index === 2 && !battle.played.includes(1))) {
      ctx.session.send(NProto.R11305, { res: 0, msg: '没有可播放的分场战报', id, index });
      return;
    }
    const duplicate = battle.played.includes(index);
    if (!duplicate) {
      try {
        player.commitMutation(() => {
          battle.played.push(index);
          player.markDirty('rgman');
        });
      } catch (error) {
        ctx.world.log.error(`保存困难分场确认失败: ${String(error)}`);
        ctx.session.send(NProto.R11305, {res: 0, msg: '分场保存失败，请稍后重试', id, index});
        return;
      }
    }
    ctx.session.send(NProto.R11305, {
      res: 1,
      msg: '',
      id, index,
    });
    if (!duplicate) ctx.session.send(NProto.R14002, record);
  }

  /* ------------------------- 11306 扫荡 ------------------------- */

  /**
   * 扫荡**已通关**的关卡（客户端条件：`is_pass && curId - id == 1 && 还有次数`）。
   * 普通模式与副本扫荡同源（发 `award`、计 `today_pass`），困难模式直接发 `award`。
   */
  private onSweep(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const data = ctx.world.deps.data;
    const isHard = this.isHard(ctx.data);
    const id = Number(ctx.data.id) || 0;

    const reply = (res: number, msg: string, times: RgmanTimes): void => {
      ctx.session.send(NProto.R11306, {
        res,
        msg,
        is_hard: isHard,
        id,
        free_complete_times: times.free,
        buy_complete_times: times.buy,
        day_buy_complete_times: times.dayBuy,
        day_free_complete_times: times.dayFree,
      });
    };

    if (!isHard) {
      const row = normalTowerRow(data, id);
      if (!row) {
        ctx.session.send(NProto.R11306, {res: 0, msg: '普通塔关卡不存在', is_hard: 0, id});
        return;
      }
      const save = getDungeonSave(player, ctx.world.now?.() ?? Math.floor(Date.now()/1000));
      const his = save.his[String(id)];
      if (!row || !his || his.count <= 0) return reply(0, '请先通关该关', normalTimes(ctx, player));
      try { validateNormalTowerRewards(data, row.award); }
      catch (error) { return reply(0, error instanceof Error ? error.message : '普通塔奖励配置异常', normalTimes(ctx, player)); }
      const times = normalTimes(ctx, player);
      if (times.free + times.buy <= 0) return reply(0, '完成次数不足', times);
      let got: GrantResult;
      try {
        got = player.commitMutation(() => {
          const reward = grantNormalTowerRewards(ctx, row.award);
          his.count += 1;
          save.todayPass[String(NORMAL_TYPE)] = Number(save.todayPass[String(NORMAL_TYPE)] ?? 0) + 1;
          player.markDirty('dungeon');
          dailyTaskProgress(player, DAILY_TASK.endless, 1);
          return reward;
        });
      } catch (error) {
        ctx.world.log.error(`保存普通扫荡失败: ${String(error)}`);
        return reply(0, '扫荡保存失败，请稍后重试', normalTimes(ctx, player));
      }
      pushGainPopup(ctx.session, got);
      ctx.world.log.info(`过关斩将(普通)扫荡 rid=${player.rid} ${String(row.name ?? '')}(${id})`);
      reply(1, '', normalTimes(ctx, player));
      /** ★ 通关记录/次数变了 → 面板重推一遍 */
      return this.pushInfo(ctx, 0);
    }

    const save = getRgmanSave(player, ctx.world.now?.() ?? Math.floor(Date.now()/1000));
    const row = hardStages(data)[String(id)];
    if (!row || id > save.hard_pass) return reply(0, '请先通关该关', hardTimes(ctx, save));
    const times = hardTimes(ctx, save);
    if (times.free + times.buy <= 0) return reply(0, '完成次数不足', times);
    let got: GrantResult;
    try {
      got = player.commitMutation(() => {
        consumeTime(times, save);
        const reward = grantHardTowerRewards(ctx, row.award);
        player.markDirty('rgman');
        dailyTaskProgress(player, DAILY_TASK.endless, 1);
        return reward;
      });
    } catch (error) {
      ctx.world.log.error(`保存困难扫荡失败: ${String(error)}`);
      return reply(0, '扫荡保存失败，请稍后重试', hardTimes(ctx, getRgmanSave(player, ctx.world.now?.() ?? Math.floor(Date.now()/1000))));
    }
    pushGainPopup(ctx.session, got);
    ctx.world.log.info(`过关斩将(困难)扫荡 rid=${player.rid} 第${id}层`);
    reply(1, '', hardTimes(ctx, save));
    /** ★ 同上 */
    return this.pushInfo(ctx, 1);
  }

  /* ------------------------- 11307 购买次数 ------------------------- */

  /**
   * 元宝购买完成次数。
   * - 普通：按 `dungeon_data#costConfig` type=1 的档位（第 1 次 20 / 第 2 次 30 / 第 3 次 40 / 之后 50）
   * - 困难：按 `hard_tower_data#4`（最多 3 次/日）
   *
   * ★ 客户端在 `buy_type=1/2` 时收到成功后会**自己再发**挑战(11304)/扫荡(11306)，
   *   所以这里只负责"买"，不动战斗。
   */
  private onBuy(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const ctxData = ctx.world.deps.data;
    const isHard = this.isHard(ctx.data);
    const buyType = Number(ctx.data.buy_type) || 0;

    const reply = (res: number, msg: string, times: RgmanTimes): void => {
      ctx.session.send(NProto.R11307, {
        res,
        msg,
        buy_type: buyType,
        is_hard: isHard,
        free_complete_times: times.free,
        buy_complete_times: times.buy,
        day_buy_complete_times: times.dayBuy,
        day_free_complete_times: times.dayFree,
      });
    };

    if (!isHard) {
      const save = getDungeonSave(player, ctx.world.now?.() ?? Math.floor(Date.now()/1000));
      const bought = Number(save.buyCount[String(NORMAL_TYPE)] ?? 0);
      /**
       * ★ 普通模式的购买上限也按 VIP 算（`shilian_dungeon_buy` = 全等级 3）——
       *   和困难模式 `hard_tower_data#4` 的 3 档一致 ✓（原来我放的是 99，用户直接质疑过）。
       */
      const cap = dungeonBuyCap(ctx, NORMAL_TYPE);
      if (bought >= cap) return reply(0, '本日购买次数已达上限', normalTimes(ctx, player));
      const cost = dungeonBuyCostOfNth(ctx, NORMAL_TYPE, bought + 1);
      if (getRes(player, RES_ATTR.gold) < cost) return reply(0, '元宝不足', normalTimes(ctx, player));
      try {
        player.commitMutation(() => {
          addRes(player, RES_ATTR.gold, -cost);
          save.buyCount[String(NORMAL_TYPE)] = bought + 1;
          player.markDirty('dungeon');
        });
      } catch (error) {
        ctx.world.log.error(`保存普通塔购买失败: ${String(error)}`);
        return reply(0, '购买保存失败，请稍后重试', normalTimes(ctx, player));
      }
      ctx.world.log.info(`过关斩将(普通)购买次数 rid=${player.rid} 第${bought + 1}次 花费${cost}元宝`);
      reply(1, '', normalTimes(ctx, player));
      /** ★ 次数变了 → 面板重推一遍（否则「剩余扫荡次数」要等下次拉取才更新） */
      return this.pushInfo(ctx, 0);
    }

    const save = getRgmanSave(player, ctx.world.now?.() ?? Math.floor(Date.now()/1000));
    const nth = save.buy + 1;
    const tier = hardCostTiers(ctxData)[String(nth)];
    if (!tier) return reply(0, '本日购买次数已达上限', hardTimes(ctx, save));
    let cost: number;
    try { cost = hardTowerPurchaseCost(tier.gold); }
    catch (error) { return reply(0, error instanceof Error ? error.message : '困难塔购买价格配置异常', hardTimes(ctx, save)); }
    if (getRes(player, RES_ATTR.gold) < cost) return reply(0, '元宝不足', hardTimes(ctx, save));
    try {
      player.commitMutation(() => {
        addRes(player, RES_ATTR.gold, -cost);
        save.buy = nth;
        player.markDirty('rgman');
      });
    } catch (error) {
      ctx.world.log.error(`保存困难塔购买失败: ${String(error)}`);
      return reply(0, '购买保存失败，请稍后重试', hardTimes(ctx, getRgmanSave(player, ctx.world.now?.() ?? Math.floor(Date.now()/1000))));
    }
    ctx.world.log.info(`过关斩将(困难)购买次数 rid=${player.rid} 第${nth}次 花费${cost}元宝`);
    reply(1, '', hardTimes(ctx, save));
    /** ★ 同上：次数变了 → 面板重推一遍 */
    return this.pushInfo(ctx, 1);
  }

  /* ------------------------- 11308 关卡宝箱 ------------------------- */

  /**
   * 领关卡宝箱。
   * - 普通 = `dungeon_data.pass_award` 里程碑（★ 与副本的 `is_pass_award` **共享领取状态**）
   * - 困难 = `hard_tower_data#3` 的 `gain`
   */
  private onDraw(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const data = ctx.world.deps.data;
    const isHard = this.isHard(ctx.data);
    const id = Number(ctx.data.id) || 0;

    const fail = (msg: string): void => {
      ctx.session.send(NProto.R11308, { res: 0, msg, is_hard: isHard, id });
    };
    const okReply = (): void => {
      ctx.session.send(NProto.R11308, { res: 1, msg: '', is_hard: isHard, id });
    };

    if (!isHard) {
      const row = normalTowerRow(data, id);
      if (!row) return fail('普通塔关卡不存在');
      const save = getDungeonSave(player, ctx.world.now?.() ?? Math.floor(Date.now()/1000));
      const his = save.his[String(id)];
      if (!row || !row.pass_award) return fail('没有可领取的奖励');
      if (!his || his.count <= 0) return fail('尚未通关该关');
      if (his.is_pass_award) return fail('奖励已领取');
      try { validateNormalTowerRewards(data, row.pass_award); }
      catch (error) { return fail(error instanceof Error ? error.message : '普通塔奖励配置异常'); }
      let got: GrantResult;
      try {
        got = player.commitMutation(() => {
          const reward = grantNormalTowerRewards(ctx, row.pass_award);
          his.is_pass_award = 1;
          player.markDirty('dungeon');
          return reward;
        });
      } catch (error) {
        ctx.world.log.error(`保存普通塔宝箱失败: ${String(error)}`);
        return fail('奖励保存失败，请稍后重试');
      }
      pushGainPopup(ctx.session, got);
      return okReply();
    }

    const save = getRgmanSave(player, ctx.world.now?.() ?? Math.floor(Date.now()/1000));
    const cfg = hardDraws(data)[String(id)];
    if (!cfg) return fail('没有可领取的奖励');
    if (id > save.hard_pass) return fail('尚未通关到该关');
    if (save.draws.includes(id)) return fail('奖励已领取');
    let got: GrantResult;
    try {
      got = player.commitMutation(() => {
        const reward = grantHardTowerRewards(ctx, cfg.gain);
        save.draws.push(id);
        player.markDirty('rgman');
        return reward;
      });
    } catch (error) {
      ctx.world.log.error(`保存困难塔宝箱失败: ${String(error)}`);
      return fail('奖励保存失败，请稍后重试');
    }
    pushGainPopup(ctx.session, got);
    return okReply();
  }

  /* ------------------------- 11309 / 11310 困难布阵 ------------------------- */

  /** 保存困难双队布阵（客户端 `ComEmbattleCtrl` 用 [44,45] 两种队型提交） */
  private onSaveEmb(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const save = getRgmanSave(player, ctx.world.now?.() ?? Math.floor(Date.now()/1000));
    const owned = new Set(getHeroes(player).heroes.map((h) => h.id));
    const list = ctx.data.list;
    const fail = () => ctx.session.send(NProto.R11309, { res: 0, msg: '双队阵容无效，请重新布阵' });
    if (!Array.isArray(list) || !list.length || list.length > 2) return void fail();
    const next = structuredClone(save.emb);
    const types = new Set<number>();
    for (const team of list) {
      const type = Number(team?.type);
      if (!(HARD_EMB_TYPES as readonly number[]).includes(type) || types.has(type) ||
          !Array.isArray(team?.pos_list) || team.pos_list.length > POS_MAX) return void fail();
      types.add(type);
      const positions: Record<string, number> = {};
      for (const it of team.pos_list) {
        const pos = Number(it?.pos);
        const hero = Number(it?.id);
        if (!Number.isInteger(pos) || pos < 1 || pos > POS_MAX || positions[String(pos)] !== undefined ||
            !Number.isSafeInteger(hero) || !owned.has(hero)) return void fail();
        positions[String(pos)] = hero;
      }
      next[String(type)] = positions;
    }
    const used = new Set<number>();
    for (const type of HARD_EMB_TYPES) {
      for (const hero of Object.values(next[String(type)] ?? {})) {
        if (used.has(hero)) return void fail();
        used.add(hero);
      }
    }
    try {
      player.commitMutation(() => {
        save.emb = next;
        player.markDirty('rgman');
      });
    } catch (error) {
      ctx.world.log.error(`保存困难双队布阵失败: ${String(error)}`);
      ctx.session.send(NProto.R11309, {res: 0, msg: '布阵保存失败，请稍后重试'});
      return;
    }
    /**
     * ★ 客户端 `sc11309Hdr` 收到成功后会**立刻发 S11304 开打**（`saveEmb` → `cs11309`
     *   → 成功 → `cs11304(saveId)`），所以这里必须回 `{res:1, msg:''}`。
     */
    ctx.session.send(NProto.R11309, { res: 1, msg: '' });
  }

  /** 查询困难双队布阵（`ComEmbattleCtrl.embattleBackList`） */
  private onQueryEmb(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const save = getRgmanSave(player, ctx.world.now?.() ?? Math.floor(Date.now()/1000));
    const owned = new Set(getHeroes(player).heroes.map((h) => h.id));
    const list = HARD_EMB_TYPES.map((type) => {
      const pos_list: { pos: number; id: number }[] = [];
      for (const [posStr, heroId] of Object.entries(save.emb[String(type)] ?? {})) {
        const pos = Number(posStr);
        if (pos < 1 || pos > POS_MAX || !owned.has(Number(heroId))) continue;
        pos_list.push({ pos, id: Number(heroId) });
      }
      pos_list.sort((a, b) => a.pos - b.pos);
      return { type, pos_list };
    });
    ctx.session.send(NProto.R11310, { list });
  }

  /* ------------------------- 11311~11313 ------------------------- */

  /** 困难模式开关（`diffStatus`）：本服恒开启，否则客户端切不到困难标签 */
  private onHardStatus(ctx: GameContext): void {
    if (!ctx.session.player) return;
    ctx.session.send(NProto.R11311, { status: 1 });
  }

  /** Replay the latest challenge, or a previously cleared stage, without settling it again. */
  private hardRecord(ctx: GameContext, recordId: number, stageId: number, index: number): Record<string, any> | undefined {
    const player = ctx.session.player!;
    try {
      const owner = ctx.world.deps.repo.db.get<{rid: number}>('SELECT rid FROM battle_record WHERE zone_id=? AND id=?', player.row.zone_id, recordId);
      const record = ctx.world.deps.repo.getBattleRecord(player.row.zone_id, recordId) as Record<string, any> | undefined;
      if (!record || owner?.rid !== player.rid || record.type !== 32 || Number(record.role_list?.[0]?.id) !== player.rid
        || !Array.isArray(record.round_list) || !record.round_list.length) return undefined;
      // Old genuine records predate explicit stage/scene provenance.
      if (record.hardTower !== undefined && (record.hardTower?.stageId !== stageId || record.hardTower?.index !== index)) return undefined;
      return record;
    } catch { return undefined; }
  }

  private onVideo(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const id = Number(ctx.data.id);
    const index = Number(ctx.data.index);
    const save = getRgmanSave(player, ctx.world.now?.() ?? Math.floor(Date.now()/1000));
    const ids = save.battle?.id === id ? save.battle.record_ids : save.records?.[String(id)]?.record_ids;
    const record = Number.isInteger(index) && index >= 1 && index <= 2 && ids
      ? this.hardRecord(ctx, ids[index - 1], id, index) : undefined;
    if (!record) {
      ctx.session.send(NProto.R11312, { res: 0, msg: '战报不存在或已过期' });
      return;
    }
    ctx.session.send(NProto.R11312, { res: 1, msg: '' });
    ctx.session.send(NProto.R14002, { ...record, record_type: 16, is_skip: 1 });
  }
}
