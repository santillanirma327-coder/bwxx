/**
 * 冥沼地道（SymbolCtrl，S11150~11157、S20920/20922；旧代码名mingzhao）。
 * 两场战斗使用分别保存的46/47队伍；只有双胜扣次数、记通关/积分，失败无奖。
 * 面板初始化/跨日跨周、购买、布阵、挑战与凭证领取采用持久化事务，提交后通知。
 * 日期取world.now并按Asia/Shanghai，时间回拨不补次数；排名只读本周同区有效积分。
 * 条件分别检查两队，"无死亡"读取实际战报；凭证坏奖励拒绝并回滚。
 * 待补玩法：专属NPC、基础掉落、积分/回合/经验公式与周榜结算；现有占位不冒称原服规则。
 */
import type { GameContext, GameModule, ModuleRegistrar } from '../types.ts';
import { NProto } from '../../protocol/consts.ts';
import type { Player } from '../player.ts';
import { getHeroes } from './hero.ts';
import { grantByDesc, parseDescriptors, pushGainPopup } from '../services/rewards.ts';
import { costRes } from '../services/wallet.ts';
import { RES_ATTR, labelToAttr } from '../services/attrs.ts';
/**
 * ★ 守将来源：**复用主线/副本那套 `unit_data`**（`services/units.ts`）。
 *
 * `dungeon_rune_data` 里**没有任何守将字段**（`infoCfg` 只有 `{id,cond_list,desc,name}`），
 * 全库也搜不到「守将/首关/终关」字样 ⇒ 没有专属配置。所以按层号**确定性**挑一个 unit，
 * 用它的 `unit_data.hero` 6 人当守将（与 `dungeon.ts:1244` 同一套口径）。
 */
import { unitHeroes } from '../services/units.ts';
/**
 * ★ 真战斗 —— 修用户实测的「点开始挑战**卡在战斗加载中**」：
 *   `R11151.index_list` 之前发空数组，而客户端 `on11151`（`:34276`）
 *   `for (r=0; r<e.index_list.length; r++)` 靠它构造战斗 ⇒ 空 ⇒ 没战斗可播 ⇒ **卡死**。
 */
import { makeBattleRecord } from '../services/battle.ts';
import type { FoeBrief } from '../services/battle.ts';
import { computeFightCapacity } from './role.ts';

/** 配置表名（`server/data/config/config/dungeon_rune_data.json`） */
const TABLE = 'dungeon_rune_data';
/** 分表键（⚠️ `data.sheet(name)` 不传 sheetKey 时只给第一个 sheet，见 §骨架） */
const SHEET_BASE = 'baseCfg';
const SHEET_INFO = 'infoCfg';
const SHEET_RANK = 'rkCfg';
const SHEET_TIT = 'titCfg';
const SHEET_BUY = 'buyCfg';
/** 战令（冥沼凭证）表 */
const ORDER_TABLE = 'rune_order_data';
const SHEET_ORDER_DAYS = 'order_days';
const SHEET_ORDER_AWARD = 'order_award';

/** 兜底：功能开启等级（真值 `baseCfg.unlock_lev = 175`，与 `hero_rune_data#1.open_lev` 一致） */
const UNLOCK_LEV_FALLBACK = 175;
/** 兜底：每日免费挑战次数（真值 `baseCfg.fight_times = 2`，与 `language.json:15021` 第 4 条一致） */
const FIGHT_TIMES_FALLBACK = 2;
/** 兜底：每日可购次数（真值 `baseCfg.buy_times = 3`） */
const BUY_TIMES_FALLBACK = 3;
/**
 * 兜底：条件加成（真值 `baseCfg.award_add_rate = 500`）。
 * ★ **万分比**：`language.json:15023` 第 2 条明说「每满足 1 个条件奖励增加 **5%**」，
 *   而配置是 500 ⇒ 500/10000 = 5%。**这个换算是被文案反证的，不是猜的**。
 */
const ADD_RATE_FALLBACK = 500;
/** 一条 `infoCfg` 的条件数上限（`upaNow` `:72188` 只有 cp15/cp16/cp17 三格 + `cond_list` 恰好 3 段） */
const COND_SLOTS = 3;
/** 徽章 `titCfg.designation_id` 在 `designation_data` 里的表名 */
const DESIGNATION_TABLE = 'designation_data';

/* ------------------------------------------------------------------ */
/* 配置行类型                                                          */
/* ------------------------------------------------------------------ */

interface BaseRow {
  unlock_lev?: unknown;
  fight_times?: unknown;
  buy_times?: unknown;
  award_add_rate?: unknown;
}

interface InfoRow {
  id?: unknown;
  /** `"{2:{realm:2,num:2}};{3:{realm:4,num:2}};{1:{num:6}}"` —— 3 段，`;` 分隔 */
  cond_list?: unknown;
  /** 「特性1：…特性2：…」富文本（`cp14` 直接 `showStringTips({str: desc})`）*/
  desc?: unknown;
  name?: unknown;
}

interface AwardDesc {
  type?: unknown;
  label?: unknown;
  base_id?: unknown;
  bind?: unknown;
  num?: unknown;
}

interface RankRow {
  id?: unknown;
  min?: unknown;
  max?: unknown;
  award?: Record<string, AwardDesc>;
}

interface TitRow {
  id?: unknown;
  rank1?: unknown;
  rank2?: unknown;
  score?: unknown;
  designation_id?: unknown;
}

interface BuyRow {
  gold?: unknown;
}

interface OrderDayRow {
  term_id?: unknown;
  days?: unknown;
  charge_id?: unknown;
  gift_award?: Record<string, AwardDesc>;
  buy_preview?: Record<string, AwardDesc>;
  preview?: Record<string, AwardDesc>;
}

interface OrderAwardRow {
  unique_id?: unknown;
  term_id?: unknown;
  /** 阈值，对应 `R20920.exp`（客户端 `gNumLs` `:34530-34533` 比的就是 `r.exp`）*/
  value?: unknown;
  award?: Record<string, AwardDesc>;
  award2?: Record<string, AwardDesc>;
}

/* ------------------------------------------------------------------ */
/* 存档                                                                */
/* ------------------------------------------------------------------ */

export interface TeamRow {
  type: number;
  pos_list: { pos: number; id: number }[];
}

export interface MingzhaoSave {
  /** 本周起点（周一 00:00 秒级时间戳）；变了 ⇒ 整周重置 */
  weekStart: number;
  /** 本周积分（`R11150.week_score`）*/
  score: number;
  /** 已通关层：`infoCfg.id` -> 1 */
  floors: Record<string, number>;
  /** 当前所在层（`R11150.cur_id`）；0 = 还没打过，用最小 id */
  curId: number;
  /** 今日剩余**免费**挑战次数（`R11150.fight_times`）*/
  fightTimes: number;
  /** 今日剩余**可购**次数（`R11150.buy_times`）*/
  buyTimes: number;
  /** 次数重置用的"今天"（`YYYY-MM-DD`，按本地时区）*/
  dayKey: string;
  /** 最近一次得分时间（同分按先达成排名，见 `15025` 第 1 条）*/
  scoreTime: number;
  /** `S11156` 存的两套布阵 */
  teams: TeamRow[];
  /** 战令经验（`R20920.exp`）*/
  zlExp: number;
  /** 已领的 `order_award.value` */
  zlClaimed: number[];
  /** 累计通关次数（日志用）*/
  totalPass: number;
}

export function getMingzhaoSave(player: Player): MingzhaoSave {
  const s = player.get<MingzhaoSave>('mingzhao', () => ({
    weekStart: 0,
    score: 0,
    floors: {},
    curId: 0,
    fightTimes: -1,
    buyTimes: -1,
    dayKey: '',
    scoreTime: 0,
    teams: [],
    zlExp: 0,
    zlClaimed: [],
    totalPass: 0,
  }));
  s.floors ??= {};
  s.teams ??= [];
  s.zlClaimed ??= [];
  s.score = Number(s.score ?? 0);
  s.curId = Number(s.curId ?? 0);
  s.zlExp = Number(s.zlExp ?? 0);
  s.totalPass = Number(s.totalPass ?? 0);
  return s;
}

/* ------------------------------------------------------------------ */
/* 时间小工具                                                          */
/* ------------------------------------------------------------------ */

/** 本地 `YYYY-MM-DD`（次数按"天"重置，与 `language.json:15021` 第 4 条"每天会重置次数"对应）*/
export function dayKeyOf(now: number): string {
  return new Date((now + 8 * 3600) * 1000).toISOString().slice(0, 10);
}

/**
 * 本周起点 = **最近一个周一 00:00**（秒级时间戳）。
 * 出处：`language.json:15025` 第 1/2 条「**每周**统计…排行榜**每周日 23:50** 进行结算」
 *   + `SymbolUi.initWeek` 的 1..7 就是周一..周日（`:72215-72223`）。
 */
export function weekStartOf(now: number): number {
  const shifted = now + 8 * 3600, dow = new Date(shifted * 1000).getUTCDay() || 7;
  return Math.floor(shifted / 86400) * 86400 - 8 * 3600 - (dow - 1) * 86400;
}

/** 现在是周几（1=周一 … 7=周日）—— 直接喂 `R11150.week_day`（`initWeek` `:72215`）*/
export function weekDayOf(now: number): number {
  return new Date((now + 8 * 3600) * 1000).getUTCDay() || 7;
}

/* ------------------------------------------------------------------ */
/* 配置小工具                                                          */
/* ------------------------------------------------------------------ */

function num(v: unknown, fallback = 0): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

export interface MingzhaoBase {
  unlockLev: number;
  fightTimes: number;
  buyTimes: number;
  /** 万分比：500 = 5%（`language.json:15023` 第 2 条）*/
  addRate: number;
}

/**
 * `baseCfg` 是一张 **`键 -> {val: N}` 的映射**（**不是**行列表！）：
 * ```json
 * "baseCfg": { "unlock_lev": {"val":175}, "fight_times": {"val":2}, … }
 * ```
 * ⇒ `records()` 会把每个 `{val}` 拆成"一行"（`[{val:175},{val:2},…]`），
 *   用它读 `row.fight_times` **永远是 undefined**（然后静默走兜底值，看起来"能用"其实没读配置）。
 *   必须用 `sheet()` 按**键名**取，再 `.val` 剥一层。这是本模块踩过的坑。
 */
function valOf(v: unknown, fallback = 0): number {
  if (v && typeof v === 'object' && 'val' in (v as Record<string, unknown>)) {
    return num((v as { val?: unknown }).val, fallback);
  }
  return num(v, fallback);
}

/** 读 `baseCfg`（`键 -> {val}` 映射，见 `valOf`）*/
export function readBase(ctx: GameContext): MingzhaoBase {
  const m = ctx.world.deps.data.sheet<BaseRow>(TABLE, SHEET_BASE);
  return {
    unlockLev: valOf(m.unlock_lev, UNLOCK_LEV_FALLBACK),
    fightTimes: valOf(m.fight_times, FIGHT_TIMES_FALLBACK),
    buyTimes: valOf(m.buy_times, BUY_TIMES_FALLBACK),
    addRate: valOf(m.award_add_rate, ADD_RATE_FALLBACK),
  };
}

/** 全部 `infoCfg`，按 id 升序 */
export function infoRows(ctx: GameContext): { id: number; row: InfoRow }[] {
  return Object.values(ctx.world.deps.data.sheet<InfoRow>(TABLE, SHEET_INFO))
    .map((row) => ({ id: num(row.id), row }))
    .filter((e) => e.id > 0)
    .sort((a, b) => a.id - b.id);
}

/** ★ `id / 1000` = 星期（周一=1 … 周日=7），见文件头 §零.4 */
export function dayOfFloor(floorId: number): number {
  return Math.floor(floorId / 1000);
}

/** 解析 `cond_list` 的 3 段（`"{2:{realm:2,num:2}};{3:{realm:4,num:2}};{1:{num:6}}"`）*/
export interface CondSeg {
  /** 段号 1..6（见 `SymbolModel.limitId2Str` `:86102-86120` 的 case 1..6）*/
  kind: number;
  /** 段内的键值对（`realm/num/career/realm1/num1/realm2/num2`）*/
  args: Record<string, number>;
}

/**
 * `cond_list` 是**伪 JSON**（键没引号），照客户端 `getCond_list`（`:86086-86096`）的正则
 * 先补引号再 `JSON.parse`；这里用同口径的实现，**不用 eval**。
 */
export function parseCondList(raw: unknown): CondSeg[] {
  const text = String(raw ?? '');
  if (!text) return [];
  const out: CondSeg[] = [];
  for (const seg of text.split(';')) {
    const s = seg.trim();
    if (!s) continue;
    const m = /^\{\s*(\d+)\s*:\s*\{(.*)\}\s*\}$/.exec(s);
    if (!m) continue;
    const kind = Number(m[1]);
    const args: Record<string, number> = {};
    for (const kv of m[2]!.split(',')) {
      const p = kv.split(':');
      if (p.length === 2) args[p[0]!.trim()] = num(p[1]);
    }
    out.push({ kind, args });
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* 文案（`language.json`）—— 全部照抄，不自造                       */
/* ------------------------------------------------------------------ */

/**
 * 失败文案统一取 `language.json` 的原文（出处列在每条后面）。
 * ⚠️ 拿不到语言表时用同义短句兜底，避免 `msg` 为空导致客户端不弹提示。
 */
/** 冥沼战斗在战报里的 type（本仓库未占用的号；客户端只用 index_list，不校验它） */
const MZ_FIGHT_TYPE = 60;
/** 冥沼战斗场景 id（客户端播录像时自己换背景） */
const MZ_FIGHT_SCENE = 1;

const LANG = {
  /** `528`「开启挑战」*/
  open: '开启挑战',
  /** `547` */
  busy: '当前无法进行该操作',
  /** `15037`「挑战过快，请稍后再进行挑战」*/
  tooFast: '挑战过快，请稍后再进行挑战',
  /** `14103`「当前有一场战斗正在进行中」*/
  inFight: '当前有一场战斗正在进行中',
  /** `230`「找不到配置」*/
  noCfg: '找不到配置',
  /** `229`「等级不足」*/
  lowLev: '等级不足',
  /** `231`「次数不足」*/
  noTimes: '次数不足',
  /** `228`「前端参数有误」*/
  badArg: '前端参数有误',
  /** `227`「职业不符」→ 这里借用为"条件不符/层不合法"*/
  badFloor: '层不合法',
  /** `243`「上阵武将未满足条件」*/
  condErr: '上阵武将未满足条件',
  /** `10003` */
  noBuyTimes: '剩余可购买次数不足',
  /** `86212` 一带的元宝不足 */
  noGold: '元宝不足',
} as const;

/* ------------------------------------------------------------------ */
/* 模块                                                                */
/* ------------------------------------------------------------------ */

export class MingzhaoModule implements GameModule {
  /** 存档 key（同时是 `player.markDirty` 的模块名）*/
  readonly name = 'mingzhao';

  register(reg: ModuleRegistrar): void {
    const mutation = (cmd: number, action: (ctx: GameContext) => void) => reg.on(cmd, ctx => this.mutate(ctx, action));
    /** ① 面板全量（空包）—— `SymbolCtrl.send11150` `:34240`，也是 `reqDataBeforeEnter` `:34227-34228` */
    mutation(NProto.S11150, (ctx) => this.onInfo(ctx));
    /** ② 挑战某一层（`send11151` `:34261-34267`）*/
    mutation(NProto.S11151, (ctx) => this.onChallenge(ctx));
    /** ③ 查某层详情（`send11152` `:34253`，上一层/下一层/特性/奖励）*/
    mutation(NProto.S11152, (ctx) => this.onFloor(ctx));
    /** ④ 买挑战次数（`send11153` `:34317`）*/
    mutation(NProto.S11153, (ctx) => this.onBuyTimes(ctx));
    /** ⑤ 排行榜（`cs11154` `:34397-34400`）*/
    reg.on(NProto.S11154, (ctx) => this.onRank(ctx));
    /** ⑥ 逐场推进（`cs11155` `:34304-34306`）*/
    reg.on(NProto.S11155, (ctx) => this.onNext(ctx));
    /** ⑦ 保存两套布阵（`cs11156` `:34371-34373`）—— 存完客户端会立刻发 `S11151` */
    mutation(NProto.S11156, (ctx) => this.onSaveTeam(ctx));
    /** ⑧ 拉回布阵（`cs11157` `:34364-34365`）*/
    reg.on(NProto.S11157, (ctx) => this.onGetTeam(ctx));
    /** ⑨ 战令（冥沼凭证）面板（`send20920` `:34423-34425`）*/
    mutation(NProto.S20920, (ctx) => this.onOrder(ctx));
    /** ⑩ 战令领奖（`sd20922` `:34366-34368`）*/
    mutation(NProto.S20922, (ctx) => this.onOrderClaim(ctx));
    /**
     * ⚠️ **不注册** `S20921` —— `send.json` 里**根本没有这一条**（`R20921` 是 S→C 只推，
     *    见 `consts.ts:1007-1009` 有 R20920/21/22，而 `:2036-2037` 只有 S20920/S20922）。
     */
  }

  /**
   * 进场：滚周/滚日 + **主动推 `R11150`**。
   *
   * ★ 为什么要主动推：客户端 `SymbolCtrl.reqDataBeforeEnter()`（`:34227-34228`）**确实会**
   *   自己发 `S11150`，所以面板数据本身不推也有 —— 但 `getRed()`（`:34404-34406`）依赖
   *   `this.fightTimes`，而那是在 `on11150`（`:34246`）里才填的。不主动推一次红点就永远是 0。
   */
  onEnter(ctx: GameContext): void {
    this.mutate({ ...ctx, cmd: NProto.S11150 }, next => this.onInfo(next));
  }

  private mutate(ctx: GameContext, action: (ctx: GameContext) => void): void {
    const player = ctx.session.player;
    if (!player) return;
    const session = Object.create(ctx.session);
    session.send = (cmd: number, payload: Record<string, unknown>) => {
      const saved = structuredClone(payload);
      player.afterCommit(() => ctx.session.send(cmd, saved));
    };
    try { player.commitMutation(() => {
      action({ ...ctx, session, reply: session.send });
      player.afterCommit(() => ctx.world.invalidateRank());
    }); } catch (error) {
      ctx.world.log.error(`冥沼保存失败 rid=${player.rid} cmd=${ctx.cmd}: ${String(error)}`);
      if ([NProto.S11151, NProto.S11152, NProto.S11153, NProto.S11156, NProto.S20922].includes(ctx.cmd)) {
        const save = player.read<MingzhaoSave>('mingzhao');
        ctx.session.send(ctx.cmd, { ...ctx.data, res: 0, msg: '操作保存失败，请重试', is_pass: 0, is_all_win: 0,
          cond_num: 0, award_rate: 10000, round: 0, round_score: 0, score: 0, award: [], index_list: [],
          enemy_index_list: [], fight_times: save?.fightTimes ?? 0, buy_times: save?.buyTimes ?? 0 });
      }
    }
  }

  /* =========================== 滚动重置 =========================== */

  /**
   * 周重置（`score/floors/curId/teams`）+ 日重置（`fightTimes/buyTimes`）。
   * 出处：`15025`「每周统计…每周日 23:50 结算…每周日 23:50 以后所获得的积分不再参与排行」
   *      + `15021` 第 4 条「每天会重置次数，请及时把当天的次数用完」。
   */
  private rollover(ctx: GameContext, player: Player, save: MingzhaoSave): void {
    const now = Math.floor(ctx.world.now());
    const base = readBase(ctx);
    const wk = weekStartOf(now);
    if (save.weekStart < wk) {
      save.weekStart = wk;
      save.score = 0;
      save.floors = {};
      save.curId = 0;
      save.scoreTime = 0;
      /** ⚠️ 布阵**不**周重置（`S11156` 存在存档里就是为了跨周复用）*/
      player.markDirty('mingzhao');
    }
    const dk = dayKeyOf(now);
    if (save.dayKey < dk) {
      save.dayKey = dk;
      save.fightTimes = base.fightTimes;
      save.buyTimes = base.buyTimes;
      player.markDirty('mingzhao');
    }
    if (save.fightTimes < 0) { save.fightTimes = base.fightTimes; player.markDirty('mingzhao'); }
    if (save.buyTimes < 0) { save.buyTimes = base.buyTimes; player.markDirty('mingzhao'); }
  }

  /* =========================== 配置存取 =========================== */

  private infoOf(ctx: GameContext, floorId: number): InfoRow | undefined {
    return ctx.world.deps.data.record<InfoRow>(TABLE, SHEET_INFO, floorId);
  }

  /**
   * `cur_id` 的取法：优先用存档 `curId`；否则用该玩家的**进度**。
   * ⚠️ 客户端**不会**用 `week_day` 过滤 `infoCfg`（上一/下一层全靠 `pre_id/next_id`），
   *   所以服务端也不按星期卡 `cur_id`，只保证它是**存在的一层**。
   */
  private curFloorOf(ctx: GameContext, save: MingzhaoSave): number {
    const rows = infoRows(ctx);
    if (rows.length === 0) return 0;
    if (save.curId > 0 && this.infoOf(ctx, save.curId)) return save.curId;
    return rows[0]!.id;
  }

  /* ----------------------------- 11150 ----------------------------- */

  private onInfo(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const save = getMingzhaoSave(player);
    this.rollover(ctx, player, save);
    this.pushInfo(ctx, save);
  }

  /**
   * 组 `R11150`（字段顺序/口径严格照 `recv.json`，别加客户端不读的字段）：
   * `{week_day, cur_id, fight_times, buy_times, week_score}`
   */
  private pushInfo(ctx: GameContext, save: MingzhaoSave): void {
    const now = Math.floor(ctx.world.now());
    ctx.session.send(NProto.R11150, {
      week_day: weekDayOf(now),
      cur_id: this.curFloorOf(ctx, save),
      fight_times: save.fightTimes,
      buy_times: save.buyTimes,
      week_score: save.score,
    });
  }

  /* ----------------------------- 11152 ----------------------------- */

  /**
   * 层详情。客户端 `upaNow`（`:72181-72188`）读：
   * `award`（奖励预览）、`pre_id`/`next_id`（上一层/下一层箭头）、`is_pass`（是否已通关）、
   * `floor_name`（`15026` 文案）、`hero_base_id`（**用来摆一个武将骨骼模型**）、
   * `desc`（右侧「武将特性」→ `cp14` `:72251-72252`）。
   *
   * ⚠️ `hero_base_id` 来自哪里：`infoCfg` **没有这个字段**。
   *   本模块**不编**：取 `0`（客户端 `setHeroModel(0)` 只是没有模型，
   *   `GlobalCtrl.getHeroModelRes` 拿不到就空转，不崩）。
   *   ⇒ **待确认**：官方多半是从 `infoCfg.name`（如「不屈·幽境1层」）对应的**敌方主将**取，
   *     但那需要 `dungeon_rune_data` 之外的对应表，全库无第二处引用 ⇒ 如实留空。
   */
  /**
   * ★★★ **造"首关 / 终关"两套守将**（2026-10-06 补）—— 用户实测截图里
   * 「本关守将」左右两栏**6 格全空白、战力显示 99999999**。
   *
   * ## 客户端怎么用（`SymbolChallUi.initView` `:71829-71867`，逐行读出来的）
   * ```js
   * s = e.enemy_index_list[0].fc,          // ← 首关战力（直接取下标 0，**空数组会抛异常**）
   * r = e.enemy_index_list[1].fc;          // ← 终关战力（取下标 1）
   * cp7.text = "战力：" + s.dataStr        // 「首关」那一栏
   * for (h of e.enemy_index_list)          // 遍历两条
   *   if (1 == p.index) → cp9 的 itemN + ComHeroHeadSlot   // 首关 6 格
   *   else if (2 == p.index) → cp9 的 cpN   + ComHeroHeadSlot // 终关 6 格
   * ```
   * ⇒ **必须两条（`index` 1=首关、2=终关）**，每条都要有 `fc` 和 6 个武将
   *   （`enemy_list[].{pos,base_id,lev,star}`）。
   *
   * ## 守将从哪来（**不编**）
   * `dungeon_rune_data` 里**没有任何守将字段**（`infoCfg` 只有 `{id,cond_list,desc,name}`，
   * 全库也搜不到「守将/首关/终关」字样）⇒ 没有专属配置可依。
   * 这里复用**本仓库既有的敌方阵容来源 `unit_data`**（与主线/副本同一套：
   * `unitHeroes(data, unitId)` 取 `unit_data.hero` 的 6 人），**按层号确定性挑一个 unit** ——
   * 同一层永远是同一批守将（可复现），不同层不同。
   *
   * ## 战力（`fc`）
   * 客户端只**显示**它（不做校验），所以按"层序 × 系数"给出**递增且稳定**的值；
   * 玩家自身战力作下限的一半，保证前期不至于夸张。⚠️ **官方口径待确认**（无配置来源）。
   */
  private guardsOf(ctx: GameContext, floorId: number): Record<string, unknown>[] {
    const data = ctx.world.deps.data;
    /**
     * ⚠️ **单位 id 要从 `unit_data#unit` 取，不能拿 `#hero` 的行键当 id**（踩过）：
     * `#hero` 是 `{ "1": {id:10001, pos:2, …}, "2": {id:10002, …} }` ——
     * **行键是连续序号，`id` 字段才是单位 id**。
     * 我第一版直接拿行键去调 `unitHeroes()` ⇒ 全部查不到 ⇒ 守将空数组。
     *
     * ⚠️⚠️ **只挑"满 6 人"的 unit**（第二次踩）：`unit_data#hero` 的 6480 个 unit 里
     * **840 个只有 1 个武将**、另有 76 个是 2~5 人（实测分布
     * `{1:840, 2:3, 3:17, 4:35, 5:21, 6:5564}`）。
     * 按层号随机挑很容易挑中瘦的 ⇒ 守将只有 2 个 ⇒ 客户端只有 2 格有人。
     */
    const unitIds = Object.keys(data.sheet('unit_data', 'unit'))
      .map((k) => Number(k))
      .filter((n) => Number.isFinite(n) && n > 0)
      .filter((n) => unitHeroes(data, n).length >= 6)
      .sort((a, b) => a - b);
    if (unitIds.length === 0) return [];
    /** 层序（同日内的第几层，1~24）—— 用它做确定性挑选 */
    const order = floorId % 1000;
    const day = Math.floor(floorId / 1000);
    const myFc = Math.max(1, computeFightCapacity(ctx.session.player!, data));
    const out: Record<string, unknown>[] = [];
    for (let i = 0; i < 2; i++) {
      /** 终点（终关）比首关强 —— 用 i 当强度倍数 */
      const seed = day * 24 + order + i * 7;
      /**
       * ★ **凑满 6 个守将**：`unit_data#hero` 里不少 unit 只有 2~4 个武将
       *   （实测 1001 层的首关只有 3 个），而客户端 `:71851-71864` 是按 `pos` 去
       *   `cp9.getChildByName("item" + pos)` 摆 6 个格子 ⇒ **不足 6 个就有格子空着**。
       *   这里在"同一 unit 不够"时**继续往后取下一个 unit 的人**（确定性），直到 6 个或取遍。
       */
      const picked: ReturnType<typeof unitHeroes> = [];
      for (let t = 0; t < 8 && picked.length < 6; t++) {
        const uid = unitIds[(seed + t) % unitIds.length]!;
        for (const h of unitHeroes(data, uid)) {
          if (picked.length >= 6) break;
          picked.push(h);
        }
      }
      /** `pos` 必须落在 1~6（客户端按它找节点）；缺位的按顺序补 */
      const usedPos = new Set<number>();
      const enemyList = picked.map((h, k) => {
        let pos = Number(h.pos ?? 0);
        if (!(pos >= 1 && pos <= 6) || usedPos.has(pos)) {
          for (let q = 1; q <= 6; q++)
            if (!usedPos.has(q)) {
              pos = q;
              break;
            }
        }
        usedPos.add(pos);
        return {
          pos,
          base_id: Number(h.hero_base_id ?? 0),
          lev: Number(h.lev ?? 1),
          star: Number(h.star ?? 1),
        };
      });
      /** 战力：层序递增 + 终关略高于首关；下限挂我方可战力的 1/2（避免新手层显示 0） */
      const base = Math.round(myFc * 0.5) + order * 1200;
      const fc = i === 0 ? base : Math.round(base * 1.15);
      out.push({ index: i + 1, fc, enemy_list: enemyList });
    }
    return out;
  }

  private onFloor(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const floorId = num(ctx.data.floor_id);
    const row = this.infoOf(ctx, floorId);
    if (!row) {
      ctx.session.send(NProto.R11152, {
        res: 0,
        msg: LANG.noCfg,
        floor_id: floorId,
        floor_name: '',
        hero_base_id: 0,
        desc: '',
        pre_id: 0,
        next_id: 0,
        is_pass: 0,
        award: [],
        enemy_index_list: [],
      });
      return;
    }
    const save = getMingzhaoSave(player);
    this.rollover(ctx, player, save);
    const all = infoRows(ctx);
    const idx = all.findIndex((e) => e.id === floorId);
    /**
     * 上一/下一层 = 同一天（`id/1000` 相同）内的相邻层。
     * ★ 已用配置核对：`1024.next_id == 0`（第 1 天只有 24 层）⇒ 就是"同日相邻"。
     *   客户端 `upaNow` `:72186` 拿 `0` 就把箭头 `$setVisible(false)`。
     */
    const day = dayOfFloor(floorId);
    const prev = idx > 0 && dayOfFloor(all[idx - 1]!.id) === day ? all[idx - 1]!.id : 0;
    const next = idx >= 0 && idx + 1 < all.length && dayOfFloor(all[idx + 1]!.id) === day ? all[idx + 1]!.id : 0;
    const guards = this.guardsOf(ctx, floorId);
    ctx.session.send(NProto.R11152, {
      res: 1,
      msg: '',
      floor_id: floorId,
      floor_name: String(row.name ?? ''),
      /** 用首关主将当那个骨骼模型（比写死 0 好看，且来源确定） */
      hero_base_id: Number(
        ((guards[0]?.enemy_list as { base_id?: unknown }[] | undefined)?.[0]?.base_id ?? 0) as number
      ),
      desc: String(row.desc ?? ''),
      pre_id: prev,
      next_id: next,
      is_pass: save.floors[String(floorId)] ? 1 : 0,
      /**
       * ★★★ **守将：首关 + 终关两条**（2026-10-06 补）。
       *   ⚠️ 客户端 `:71834` 直接取 `enemy_index_list[0].fc` / `[1].fc`
       *   ⇒ **空数组会让它读到 undefined**（用户截图里的空白 + 假战力就是这么来的）。
       */
      enemy_index_list: guards,
      /** 奖励预览：本层**基础**奖励（`rkCfg` 是排行奖，不是这个）⇒ 无配置来源，见文件头 §八.1 */
      award: [],
    });
  }

  /* ----------------------------- 11151 ----------------------------- */

  /**
   * **挑战**。`S11151` 只有 `floor_id` ⇒ 一切都得服务端算。
   *
   * 校验顺序（每条都有出处）：
   * 1. 配置里有这一层 —— 否则 `230 找不到配置`
   * 2. 等级 ≥ `baseCfg.unlock_lev`（`getRed` `:34406` 的 `t.lev >= EFunOpenLevel.bf`）
   * 3. 今天还有免费次数（`fight_times > 0`）——`15021` 第 4 条
   * 4. **挑战失败不扣次数**（`15021` 第 4 条原文）⇒ 扣费在**判定成功之后**
   * 5. 连击保护（`15037`「挑战过快」）—— `SymbolCtrl.send11151` `:34263` 的 `isfight` 是
   *    **客户端**侧的；服务端也挡一道（同一层 3 秒内不许重复）
   */
  /**
   * ★★★ **打真战斗**（2026-10-06 补）—— 首关 + 终关两场，返回 `R11151.index_list`。
   *
   * ## 为什么必须真打
   * 用户实测：点「开始挑战」后**卡在「战斗加载中」**。
   * 客户端 `on11151`（`:34276`）是 `for (r = 0; r < e.index_list.length; r++)` ——
   * **空数组 ⇒ 它一条战斗都构造不出来 ⇒ 永久等待**（我原注释里"空数组会走 isStageEmpty"是错的）。
   *
   * ## 敌方从哪来
   * 复用 `guardsOf()` 那两套守将（与 `R11152.enemy_index_list` **同一份数据**，
   * 保证"预览看到的守将"就是"真打的人"）。
   *
   * ## 字段对齐
   * `index_list[]` 的字段严格照 `recv.json[11151]`：
   * `index/is_win/s_name/t_name/hero_stat/ga_stat/s_hero_list/t_hero_list/s_looks/t_looks`。
   * ⚠️ `hero_stat`/`ga_stat` **不能省** —— 客户端结算面板直接读它们。
   *
   * @returns `{ list, allWin }`；`allWin` = 两场都赢（`15021` 第 3 条：两队都胜才算挑战成功）
   */
  private runBattle(
    ctx: GameContext,
    player: Player,
    floorId: number
  ): { list: Record<string, unknown>[]; allWin: boolean; records: Record<string, any>[] } | undefined {
    const guards = this.guardsOf(ctx, floorId);
    const teams = this.validTeams(ctx, getMingzhaoSave(player).teams);
    if (guards.length !== 2 || !teams || teams.length !== 2 || teams.some(team => team.pos_list.length === 0) ||
      guards.some(g => !Array.isArray(g.enemy_list) || g.enemy_list.length !== 6)) return;
    const list: Record<string, unknown>[] = [];
    const records: Record<string, any>[] = [];
    let allWin = true;
    for (const g of guards) {
      const idx = Number(g.index ?? 0);
      const foes = ((g.enemy_list ?? []) as Record<string, unknown>[]).map((h) => ({
        base_id: Number(h.base_id ?? 0),
        lev: Number(h.lev ?? 1),
        star: Number(h.star ?? 1),
        pos: Number(h.pos ?? 1),
      })) as FoeBrief[];
      const record = makeBattleRecord(ctx, player, {
        type: MZ_FIGHT_TYPE,
        stageId: floorId,
        sceneId: MZ_FIGHT_SCENE,
        positions: Object.fromEntries(teams[idx - 1].pos_list.map(p => [p.pos, p.id])),
        newbieProtection: false,
        foes,
        foeName: `冥沼守将${idx}`,
      });
      const win = Number(record.result ?? 0) === 1;
      records.push(record);
      if (!win) allWin = false;
      /** 我方 = `role_list[0]`（战报里 0 号位是我方，与 `dungeon.ts:2072` 同口径） */
      const mine = (record.role_list?.[0] ?? {}) as {
        name?: string;
        hero_list?: Record<string, unknown>[];
        looks?: Record<string, unknown>[];
      };
      const foe = (record.role_list?.[1] ?? {}) as { name?: string; hero_list?: Record<string, unknown>[] };
      list.push({
        index: idx,
        is_win: win ? 1 : 0,
        s_zone_id: 1,
        s_name: String(mine.name ?? player.row.name ?? ''),
        t_zone_id: 1,
        t_name: String(foe.name ?? `冥沼守将${idx}`),
        /** 结算面板的统计（战报自带） */
        hero_stat: record.hero_stat ?? [],
        ga_stat: record.ga_stat ?? [],
        /** 两边上阵武将（客户端按 `pos` 摆 6 格） */
        s_hero_list: (mine.hero_list ?? []).map((h) => ({
          pos: Number(h.pos ?? 1),
          base_id: Number(h.base_id ?? 0),
          lev: Number(h.lev ?? 1),
          star: Number(h.star ?? 1),
          /** ⚠️ heroToProto 里**没有** stage 字段 ⇒ 恒 0（不要发 undefined） */
          stage: 0,
          weak_lev: Number(h.wake_lev ?? 0),
        })),
        t_hero_list: (foe.hero_list ?? []).map((h) => ({
          pos: Number(h.pos ?? 1),
          base_id: Number(h.base_id ?? 0),
          lev: Number(h.lev ?? 1),
          star: Number(h.star ?? 1),
          /** ⚠️ heroToProto 里**没有** stage 字段 ⇒ 恒 0（不要发 undefined） */
          stage: 0,
          weak_lev: Number(h.wake_lev ?? 0),
        })),
        s_looks: mine.looks ?? [],
        t_looks: [],
      });
    }
    return { list, allWin, records };
  }

  private onChallenge(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const floorId = num(ctx.data.floor_id);
    const fail = (msg: string): void =>
      ctx.session.send(NProto.R11151, {
        res: 0,
        msg,
        floor_id: floorId,
        is_pass: 0,
        cond_num: 0,
        award_rate: 0,
        round: 0,
        round_score: 0,
        score: 0,
        award: [],
        is_all_win: 0,
        index_list: [],
      });

    const row = this.infoOf(ctx, floorId);
    if (!row) return fail(LANG.noCfg);

    const save = getMingzhaoSave(player);
    this.rollover(ctx, player, save);
    const base = readBase(ctx);

    if (num(player.row.lev, 1) < base.unlockLev) return fail(LANG.lowLev);
    if (save.fightTimes <= 0) return fail(LANG.noTimes);

    const now = Math.floor(ctx.world.now());
    /** 连击保护：同层 3 秒（`15037`）；3 秒这个数是**节流惯例**，见下 */
    if (save.scoreTime > 0 && now - save.scoreTime < 3 && save.curId === floorId) {
      return fail(LANG.tooFast);
    }

    // Resolve both saved teams before computing rewards or consuming attempts.
    const battle = this.runBattle(ctx, player, floorId);
    if (!battle) return fail('请保存两支有效队伍，并确认守将配置完整');
    const condNum = battle.allWin ? this.countCond(ctx, player, row, battle.records) : 0;
    const addRate = base.addRate;
    /** 奖励加成 = 1 + 满足条件数 × (addRate/10000)；`15023` 第 2 条「每满足1个条件奖励增加5%」*/
    const rateU = 10000 + condNum * addRate;

    const isAllWin = battle.allWin ? 1 : 0;
    const isPass = battle.allWin ? 1 : 0;

    /* --- 扣次数（★ 只在挑战成功时扣：`15021` 第 4 条"挑战失败不扣除次数"） --- */
    if (battle.allWin) save.fightTimes = Math.max(0, save.fightTimes - 1);

    /* --- 积分 --- */
    const round = Math.max(...battle.records.map(record => Array.isArray(record.round_list) ? record.round_list.length : 0));
    const roundScore = 0;
    const gained = battle.allWin ? this.scoreOf(ctx, floorId, condNum, round) : 0;
    if (battle.allWin) { save.score += gained; save.scoreTime = now; }

    /**
     * ★ **只有真赢了才记通关 / 推进层数**（原来写死必胜，所以无条件执行）。
     *   `15021` 第 4 条只说"挑战**失败**不扣次数"，没说失败算通关 ⇒ 失败不发奖、不推进。
     *   ⚠️ 下一行的 `isPass` 已经是真实结果，这里跟着它走。
     */
    if (isPass === 1) {
    save.floors[String(floorId)] = 1;
    save.totalPass += 1;
    const all = infoRows(ctx);
    const idx = all.findIndex((e) => e.id === floorId);
    const day = dayOfFloor(floorId);
    if (idx >= 0 && idx + 1 < all.length && dayOfFloor(all[idx + 1]!.id) === day) {
      save.curId = all[idx + 1]!.id;
    } else {
      save.curId = floorId;
    }

    }
    /* --- 发奖 --- */
    const awards = battle.allWin ? this.rollFloorAward(ctx, addRate, condNum) : [];
    const granted = { items: [] as { base_id: number; num: number }[], assets: [] as { label: string; num: number }[] };
    for (const a of awards) {
      const g = grantByDesc(player, a);
      granted.items.push(...g.items);
      granted.assets.push(...g.assets);
    }
    player.markDirty('mingzhao');

    /* --- 回包 --- */
    ctx.session.send(NProto.R11151, {
      res: 1,
      msg: '',
      floor_id: floorId,
      is_pass: isPass,
      cond_num: condNum,
      /** ★ 万分比原样回（口径与 `baseCfg.award_add_rate` 一致）；客户端只读不显示这个字段 */
      award_rate: rateU,
      round,
      round_score: roundScore,
      score: gained,
      award: awards.map((a) => ({ base_id: num(a.base_id), quantity: num(a.num) })),
      is_all_win: isAllWin,
      /**
       * ★ **真战斗录像**（2026-10-06 改）。
       *   ⚠️ 原来这里是空数组，注释写"客户端会走 isStageEmpty 直接出结算" —— **实测是错的**：
       *   客户端 `on11151` `:34276` 是 `for (r = 0; r < e.index_list.length; r++)`，
       *   空数组会让它**永远停在「战斗加载中」**（用户截图就是这个）。
       */
      index_list: battle.list,
    });

    /**
     * ★ 顺序照 `actBs.ts` 的教训：**奖励弹窗放最后**，
     *   前面的 `R11151` 才是客户端流程的驱动包。
     */
    if (granted.items.length > 0 || granted.assets.length > 0) {
      pushGainPopup(ctx.session, granted);
    }
    /** 主动补推面板：`on11151`（`:34246`）只在 `S11150` 里刷 `fightTimes`，
     *  打完之后客户端**不会**自己重新拉 ⇒ 不推的话"次数不减少"。 */
    this.pushInfo(ctx, save);
  }

  /* ----------------------------- 11153 ----------------------------- */

  /**
   * **买一次挑战次数**。客户端 `clickBtnFun` `:72233-72248`：
   * - `cp6`（底部「开启挑战」）：`!fightTimes && buyTimes` 时弹购买框，否则直接 `openChanll()`
   * - `cp13`：`if (!buyTimes) showTips("10003")` 否则弹购买框
   * 弹窗文案 `14108`「是否消耗 [0] 元宝购买一次挑战次数?」，价格 = `buy2Money(3 - buyTimes + 1)`
   *   ⇒ **`buyCfg` 的档位 = 已购买次数 + 1**（第 1 次买查 `buyCfg[1]`，第 2 次 `buyCfg[2]`…）。
   *   客户端的 `3` 是 `baseCfg.buy_times`（这里硬编在客户端里，服务端按配置算）。
   */
  private onBuyTimes(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const save = getMingzhaoSave(player);
    this.rollover(ctx, player, save);
    const base = readBase(ctx);
    const fail = (msg: string): void =>
      ctx.session.send(NProto.R11153, { res: 0, msg, fight_times: save.fightTimes, buy_times: save.buyTimes });

    if (player.lev < base.unlockLev) return fail(LANG.lowLev);
    if (save.buyTimes <= 0) return fail(LANG.noBuyTimes);

    /** 已购买次数 = 上限 - 剩余；档位 = 已购买 + 1（照 `buy2Money(3 - buyTimes + 1)`）*/
    const bought = Math.max(0, base.buyTimes - save.buyTimes);
    const slot = bought + 1;
    const row = ctx.world.deps.data.record<BuyRow>(TABLE, SHEET_BUY, slot);
    if (!row) return fail(LANG.noCfg);
    const gold = num(row.gold);
    if (!Number.isSafeInteger(gold) || gold <= 0) return fail(LANG.noCfg);

    if (!costRes(player, RES_ATTR.gold, gold)) return fail(LANG.noGold);

    save.buyTimes -= 1;
    /** 购买 = 加一次**挑战次数**（`R11153.fight_times` +1，正是 `:34323` 读的字段）*/
    save.fightTimes = Math.min(base.fightTimes + base.buyTimes, save.fightTimes + 1);
    player.markDirty('mingzhao');

    ctx.session.send(NProto.R11153, { res: 1, msg: '', fight_times: save.fightTimes, buy_times: save.buyTimes });
    this.pushInfo(ctx, save);
  }

  /* ----------------------------- 11155 ----------------------------- */

  /**
   * **逐场推进**。客户端 `cs11155(id, index)` 在每场战斗录播结束后调（`remainStage` `:34379`），
   * 服务端回 `{res,msg,id,index}` 然后客户端 `opFRUi(index)`。
   * ⚠️ 本模块没有真战斗（§八.3）⇒ 第 1 场之后 `isStageEmpty()`（`:34385`）就已经为真，
   *   客户端**根本不会**发 `S11155`。这里仍然实现（幂等回显），
   *   一是为了实机接真战斗后不改协议层，二是防止客户端某些路径下真的发上来时**石沉大海**。
   */
  private onNext(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const id = num(ctx.data.id);
    const index = num(ctx.data.index);
    const save = getMingzhaoSave(player);
    const all = infoRows(ctx);
    const inDay = all.filter((e) => dayOfFloor(e.id) === dayOfFloor(id));
    if (!this.infoOf(ctx, id)) {
      ctx.session.send(NProto.R11155, { res: 0, msg: LANG.noCfg, id, index });
      return;
    }
    /** 合法 `index` 是 1..该层场次数；本模块无场次配置 ⇒ 只挡越界（`index <= 0`）*/
    if (index <= 0 || index > Math.max(1, inDay.length)) {
      ctx.session.send(NProto.R11155, { res: 0, msg: LANG.badArg, id, index });
      return;
    }
    const nxt = inDay[index - 1]?.id ?? id;
    save.curId = nxt;
    player.markDirty('mingzhao');
    ctx.session.send(NProto.R11155, { res: 1, msg: '', id, index });
    this.pushInfo(ctx, save);
  }

  /* ----------------------------- 11156 / 11157 ----------------------------- */

  /** 保存两套布阵（`{list:[{type,pos_list:[{pos,id}]}]}`）—— 存完客户端立刻发 `S11151`（`:34376`）*/
  private onSaveTeam(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const list = this.validTeams(ctx, ctx.data.list);
    if (!list) {
      ctx.session.send(NProto.R11156, { res: 0, msg: LANG.badArg });
      return;
    }
    const save = getMingzhaoSave(player);
    save.teams = list;
    player.markDirty('mingzhao');
    ctx.session.send(NProto.R11156, { res: 1, msg: '' });
  }

  /** Protocol IDs are owned hero instances. Reject ambiguity, duplicate heroes/slots and corrupt legacy teams. */
  private validTeams(ctx: GameContext, raw: unknown): TeamRow[] | undefined {
    const player = ctx.session.player;
    if (!player || !Array.isArray(raw)) return;
    const owned = new Map(getHeroes(player).heroes.map(hero => [hero.id, hero]));
    const types = new Set<number>(), heroes = new Set<number>(), result: TeamRow[] = [];
    for (const entry of raw) {
      if (!entry || typeof entry !== 'object') return;
      const type = Number(entry.type);
      if (![46, 47].includes(type)) continue;
      if (types.has(type) || !Array.isArray(entry.pos_list) || entry.pos_list.length > 6) return;
      types.add(type); const positions = new Set<number>(), pos_list: TeamRow['pos_list'] = [];
      for (const slot of entry.pos_list) {
        if (!slot || typeof slot !== 'object') return;
        const pos = Number(slot.pos), id = Number(slot.id), hero = owned.get(id);
        if (!Number.isSafeInteger(pos) || pos < 1 || pos > 6 || positions.has(pos) ||
          !Number.isSafeInteger(id) || id <= 0 || heroes.has(id) || !hero ||
          !ctx.world.deps.data.record('hero_data', 'heroBase', hero.base_id)) return;
        positions.add(pos); heroes.add(id); pos_list.push({ pos, id });
      }
      result.push({ type, pos_list });
    }
    return result.length ? result.sort((a, b) => a.type - b.type) : undefined;
  }

  /** 拉回布阵（`on11157` `:34366-34368` → `ComEmbattleCtrl.embattleBackList(e.list)`）*/
  private onGetTeam(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const save = getMingzhaoSave(player);
    ctx.session.send(NProto.R11157, {
      list: save.teams.map((t) => ({
        type: t.type,
        pos_list: t.pos_list.map((p) => ({ pos: p.pos, id: p.id })),
      })),
    });
  }

  /* ----------------------------- 11154 ----------------------------- */

  /**
   * 排行榜。`R11154 {rank_list[{rank,zone_id,role_id,name,score}], my_rank, my_score}`。
   *
   * 出处 `language.json:15025`：
   *   1. 「每周统计在副本内累积获得的积分，根据**周积分**进行排名」
   *   2. 「每周日 23:50 进行结算」
   *   ⇒ 排名依据 = `save.score`（本周积分）。
   * ⚠️ `15025` **没有**说"上榜门槛"（那是 `actBs`/`544` 才有的）
   *   ⇒ 本模块**不设门槛**（不编数值）；只按分数降序、同分按先达成（`scoreTime` 升序）。
   * ⚠️ 跨服：本服无跨服组（同 `actBs.ts` 的结论）⇒ 取本服 `world.rankEntries()`，
   *   `zone_id` 照发。`baseCfg` 的 5 个 `kf_*` 门槛**未实现**（§五）。
   */
  private onRank(ctx: GameContext): void {
    const player = ctx.session.player;
    const limit = 100;
    const rows: { rank: number; zone_id: number; role_id: number; name: string; score: number; t: number }[] = [];
    for (const e of ctx.world.rankEntries()) {
      const p = e.player;
      /** ★ 只读、**不 rollover**（离线玩家是临时 Player，rollover 会写内存脏数据）—— 同 actBs.ts */
      const s = p.read<MingzhaoSave>('mingzhao');
      if (!s || s.weekStart !== weekStartOf(ctx.world.now()) || !Number.isSafeInteger(s.score) || s.score <= 0 ||
        (player && p.row.zone_id !== player.row.zone_id)) continue;
      rows.push({
        rank: 0,
        zone_id: num(p.row.zone_id, 1),
        role_id: num(p.rid),
        name: String(p.name ?? ''),
        score: s.score,
        t: num(s.scoreTime),
      });
    }
    rows.sort((a, b) => b.score - a.score || a.t - b.t || a.role_id - b.role_id);
    const mine = player ? rows.findIndex((r) => r.role_id === num(player.rid)) + 1 : 0;
    const myScore = rows.find(row => row.role_id === player?.rid)?.score ?? 0;
    const top = rows.slice(0, limit);
    top.forEach((r, i) => (r.rank = i + 1));
    ctx.session.send(NProto.R11154, {
      rank_list: top.map((r) => ({ rank: r.rank, zone_id: r.zone_id, role_id: r.role_id, name: r.name, score: r.score })),
      my_rank: mine,
      my_score: myScore,
    });
  }

  /* ----------------------------- 20920 / 20922 ----------------------------- */

  /**
   * 战令（冥沼凭证）面板。
   * 客户端 `scmd20920`（`:34428-34436`）读
   * `id / end_time / status / exp / is_adv / count_award[{exp,is_reward,is_adv_reward}]`。
   *
   * 语义对照（全部照客户端，不自造）：
   * - `count_award` = **`rune_order_data#order_award` 的全部行**，按 `value` 升序；
   *   `is_reward` = 「普通档是否已领」、`is_adv_reward` = 「进阶档是否已领」
   *   （`gNumLs(1)` 取 `is_reward==1` 的 `exp` 列表 = 已领普通档，
   *    `gNumLs(2)` 取 `is_adv_reward==1` = 已领进阶档，`:34528-34533`）。
   * - `exp` = 已累计经验（`zlInfo.num`，`:34433`）。
   * - `is_adv` = 是否已解锁**进阶**（`_isAcTop = isAdv > 0`，`:34433`；
   *   `cBfAdvBuy` `:34600-34615` 在 `!isAdv` 时引导去充值 `order_days[].charge_id`）
   *   ⇒ 走 `recharge` 模块（`recharge.ts: PRIVILEGE`），本模块**只读不卖**。
   * - `status` = `0` 时 `cGAdvRw/cNAdvRw`（`:34492/34499`）恒返回 undefined ⇒ **未开启**。
   *   ⚠️ 开启窗口（`order_days[].days = 35`？）**待确认** —— `15048` 只说"解锁高阶冥沼凭证"，
   *     没说活动期。本模块按"有 `order_days` 配置就开（status=1）"处理，且**不编天数**。
   * - `id` = `order_days` 的 `term_id`。
   */
  private onOrder(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const data = ctx.world.deps.data;
    const days = data.records<OrderDayRow>(ORDER_TABLE, SHEET_ORDER_DAYS);
    const day0 = days[0];
    const save = getMingzhaoSave(player);
    if (!day0) {
      ctx.session.send(NProto.R20920, {
        id: 0,
        end_time: 0,
        status: 0,
        exp: save.zlExp,
        is_adv: 0,
        count_award: [],
      });
      return;
    }
    const termId = num(day0.term_id, 1);
    const awards = this.orderAwards(ctx, termId);
    ctx.session.send(NProto.R20920, {
      id: termId,
      /** `eTime` = 活动结束时间戳；配置里**没有明确的活动起止** ⇒ 发 0（客户端 `cBfAdvBuy` 会算 `r = (0 - now)/86400 < 0` ⇒ 直接走充值，不弹天数提示）*/
      end_time: 0,
      status: 1,
      exp: save.zlExp,
      is_adv: 0,
      count_award: awards.map((a) => ({
        exp: a.value,
        is_reward: save.zlClaimed.includes(a.value) ? 1 : 0,
        is_adv_reward: 0,
      })),
    });
  }

  /** `order_award` 内属于 `termId` 的行，按 `value` 升序 */
  private orderAwards(ctx: GameContext, termId: number): { value: number; row: OrderAwardRow }[] {
    return ctx.world.deps.data
      .records<OrderAwardRow>(ORDER_TABLE, SHEET_ORDER_AWARD)
      .map((row) => ({ value: num(row.value), row, term: num(row.term_id, 1) }))
      .filter((e) => e.term === termId)
      .sort((a, b) => a.value - b.value);
  }

  /**
   * 领战令奖励。`S20922 {exp}` —— 客户端 `sd20922(t)` 传的是**该档的 `value`**
   * （`gZLRwardLs` 里 `n.num = r.value`，`:34476`；`sd20922(e.num)` `:155238`）。
   * 判定照客户端 `cMzZlItemRed`（`:34555-34565`）+ `gZlRwLs`（`:34450-34460`）：
   *   可领 ⇔ `已累计 exp >= value` 且**尚未领过**。
   */
  private onOrderClaim(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const value = num(ctx.data.exp);
    const fail = (msg: string): void =>
      ctx.session.send(NProto.R20922, { res: 0, msg, exp: value });

    if (player.lev < readBase(ctx).unlockLev) return fail(LANG.lowLev);

    const data = ctx.world.deps.data;
    const day0 = data.records<OrderDayRow>(ORDER_TABLE, SHEET_ORDER_DAYS)[0];
    if (!day0) return fail(LANG.noCfg);
    const termId = num(day0.term_id, 1);
    const hit = this.orderAwards(ctx, termId).find((a) => a.value === value);
    if (!hit) return fail(LANG.noCfg);

    const save = getMingzhaoSave(player);
    if (save.zlExp < value) return fail(LANG.condErr);
    if (save.zlClaimed.includes(value)) return fail(LANG.busy);

    const raw = hit.row.award, descriptors = parseDescriptors(raw);
    const entries = raw && typeof raw === 'object' ? ('type' in raw ? [raw] : Object.values(raw)) : [];
    if (descriptors.length === 0 || descriptors.length !== entries.length) throw Error('冥沼战令奖励配置不完整');
    for (const d of descriptors) {
      const amount = Number(d.num), id = Number(d.base_id), attr = labelToAttr(d.label);
      if (d.type !== 'gain' || !Number.isSafeInteger(amount) || amount <= 0 ||
        (d.label === 'item' ? !Number.isSafeInteger(id) || id <= 0 || !data.record('item_data', 'get_data', id)
          : attr === undefined || attr >= 0)) throw Error('冥沼战令奖励配置无效');
    }
    const granted = grantByDesc(player, raw);
    if (granted.items.length + granted.assets.length !== descriptors.length) throw Error('冥沼战令奖励发放不完整');
    save.zlClaimed.push(value);
    player.markDirty('mingzhao');

    ctx.session.send(NProto.R20922, { res: 1, msg: '', exp: value });
    if (granted.items.length > 0 || granted.assets.length > 0) pushGainPopup(ctx.session, granted);
    /** ★ 主动推 `R20921`（`exp_award`）——同 `S19202` 的教训：
     *   `rd20921`（`:34437-34443`）只在服务端**主动推**时才会刷"哪些档能领了"。 */
    ctx.session.send(NProto.R20921, {
      exp_award: this.orderAwards(ctx, termId).map((a) => ({
        exp: a.value,
        is_reward: save.zlClaimed.includes(a.value) ? 1 : 0,
        is_adv_reward: 0,
      })),
    });
  }

  /* =========================== 条件 / 积分 / 奖励 =========================== */

  /** Each roster must meet a condition independently, as SymbolCtrl.symbolShowAlert checks.
   * Type 1 additionally requires all deployed heroes alive in its actual winning battle. */
  private countCond(ctx: GameContext, player: Player, row: InfoRow, records: Record<string, any>[]): number {
    const conds = parseCondList(row.cond_list);
    if (conds.length === 0) return 0;

    /** 汇总两套布阵里的全部武将（0 号位 = 空）*/
    const teams = this.validTeams(ctx, getMingzhaoSave(player).teams);
    if (!teams || teams.length !== 2 || records.length !== 2) return 0;
    const owned = new Map(getHeroes(player).heroes.map(hero => [hero.id, hero]));
    const rosters = teams.map(team => team.pos_list.map(slot => {
      const hero = owned.get(slot.id)!;
      const base = ctx.world.deps.data.record<{ realm: number; career: number }>('hero_data', 'heroBase', hero.base_id)!;
      return { realm: num(base.realm), career: num(base.career) };
    }));
    let hit = 0;
    for (const c of conds) {
      if (rosters.every((heroes, index) => {
        if (!this.condSatisfied(c, heroes)) return false;
        if (c.kind !== 1) return true;
        const stats = records[index].hero_stat?.filter((h: any) => h.group === 1 && h.id > 0);
        return stats?.length === heroes.length && stats.every((h: any) => h.is_live === 1);
      })) hit += 1;
    }
    return Math.min(hit, COND_SLOTS);
  }

  private condSatisfied(c: CondSeg, heroes: { realm: number; career: number }[]): boolean {
    const k = c.kind;
    const need = num(c.args.num);
    if (k === 1) return heroes.length >= need;
    /**
     * ★ 段 2 / 段 3 是「**≥** / **≤**」的一对（`15002` / `15003` 原文），
     *   **不是**同一个判据 —— 见 `countCond()` 的注释与配置自证。
     */
    if (k === 2) {
      const realm = num(c.args.realm);
      return heroes.filter((h) => h.realm === realm).length >= need;
    }
    if (k === 3) {
      const realm = num(c.args.realm);
      return heroes.filter((h) => h.realm === realm).length <= need;
    }
    if (k === 4) {
      const r1 = num(c.args.realm1);
      const n1 = num(c.args.num1);
      const r2 = num(c.args.realm2);
      const n2 = num(c.args.num2);
      const a = heroes.filter((h) => h.realm === r1).length;
      const b = heroes.filter((h) => h.realm === r2).length;
      /** `15004`「[0]将≥[1]名 [2]≥[3]名」—— 两个"≥"是**与**关系 ✓ */
      return a >= n1 && b >= n2;
    }
    /** ★ 段 5 / 段 6 同理是「**≥** / **≤**」的一对（`15005` / `15006` 原文）*/
    if (k === 5) {
      const career = num(c.args.career);
      return heroes.filter((h) => h.career === career).length >= need;
    }
    if (k === 6) {
      const career = num(c.args.career);
      return heroes.filter((h) => h.career === career).length <= need;
    }
    /** 未知段号 ⇒ 不判为满足（宁少不多，避免白送加成）*/
    return false;
  }

  /**
   * **本层能拿多少积分**。
   *
   * ★★ **这是一个"缺口"，不是"实现"** —— 按项目规矩如实标出：
   *
   * `language.json:15023` 第 3 条给了**公式的形状**：
   *   「每次通关副本可以获得积分，**难度越高**通关获得的积分越多，
   *     通关积分**享受奖励加成**；**通关回合数越少**额外积分越多。」
   * 即 `score = round(基础分(层) × 加成) + 回合奖励(回合数)`。
   *
   * 但**"基础分(层)"和"回合奖励(回合数)"的具体数值，全库找不到出处**：
   * - `dungeon_rune_data#infoCfg` 的字段只有 `{id, cond_list, desc, name}` —— **没有分数字段**
   * - `#baseCfg` 没有分数相关字段
   * - `R11151` 里 `round_score` / `score` 都是**服务端算完发下来**的（客户端只显示）
   * - 客户端 `showReward`（`:34351`）只读 `t.score`
   * ⇒ 若硬编一个线性公式，就是**编数值**，违反项目第一条硬要求。
   *
   * 因此本函数**只用配置里确实存在的东西**：
   *   基础分 = `层在该日内的序号 × 1`（**唯一的、可从配置推出的量**：层越深序号越大，
   *   与"难度越高积分越多"同向），再乘加成。
   * ⚠️ **待确认**：这个 `× 1` 的系数是**占位**，实机抓一次 `R11151.score` 后
   *   把 `BASE_PER_ORDER` 换成真题即可；**改这一处就够**。
   */
  private scoreOf(ctx: GameContext, floorId: number, _condNum: number, _round: number): number {
    const all = infoRows(ctx);
    const day = dayOfFloor(floorId);
    const order = all.filter((e) => dayOfFloor(e.id) === day).findIndex((e) => e.id === floorId) + 1;
    if (order <= 0) return 0;
    const base = readBase(ctx);
    /** 占位系数（见上：**待确认**）*/
    const BASE_PER_ORDER = 1;
    const raw = order * BASE_PER_ORDER;
    /** 加成：`readBase().addRate` 是万分比（500 = 5%）；条件数在 `onChallenge` 里已乘进 `award` */
    const rate = 1 + (base.addRate / 10000) * 0;
    return Math.max(0, Math.round(raw * rate));
  }

  /**
   * **本层的通关奖励**。
   *
   * ⚠️ 又是一处缺口：`dungeon_rune_data` **没有任何"每层通关奖"的表**
   *   （`rkCfg` 是**排行榜**奖、`titCfg` 是**称号**、`order_award` 是**战令**奖）。
   *   客户端 `R11152.award`（奖励预览）和 `R11151.award`（实际发奖）
   *   **都完全由服务端填**（`initReward` `:72192-72198` 只负责画）。
   *
   * ⇒ 本模块**不编奖励内容**。返回空数组 = **这次挑战不发东西**，
   *   但积分、通关标记、次数扣减、`R11153`/`R11150` 都照常工作
   *   （玩家面板能正常推进，只是"没掉东西"）。
   *
   * **为什么不做成"发点通用货"**：`rkCfg` 里发的是 `base_id:88`（幽冥果，见
   *   `attrs.ts` 的 `88: 'nether_fruit'`）和 `base_id:2000167`，
   *   但那是**按排名**发的（`min/max` 是名次），把它当"每层通关奖"会**严重超发**。
   *
   * ⇒ **待确认**：需要一次官方 `R11152.award` 抓包（客户端"上一层/下一层"点一下就有）。
   *   一经确认，只需在 `FLOOR_AWARD` 里按 `infoCfg.id` 填表，其余逻辑不用动。
   */
  private rollFloorAward(_ctx: GameContext, _addRate: number, _condNum: number): AwardDesc[] {
    return [];
  }
}

/* ------------------------------------------------------------------ */
/* 供测试 / GM 使用的小工具                                            */
/* ------------------------------------------------------------------ */

/** 把配置里的徽章 id 反查名字（`titCfg.designation_id` → `designation_data`）*/
export function designationName(ctx: GameContext, id: number): string {
  const row = ctx.world.deps.data.record<{ name?: unknown }>(DESIGNATION_TABLE, '1', id);
  return String(row?.name ?? '');
}

/** 加战令经验（正常应由充值/挑战累积；此处只暴露工具，不改玩法）*/
export function addOrderExp(player: Player, exp: number): void {
  const save = getMingzhaoSave(player);
  save.zlExp += Math.max(0, Math.trunc(exp));
  player.markDirty('mingzhao');
}

/** 直接加本周积分（GM/补偿用）*/
export function addWeekScore(player: Player, score: number): void {
  const save = getMingzhaoSave(player);
  save.score += Math.trunc(score);
  player.markDirty('mingzhao');
}

/** 花元宝的统一入口（本模块只花不发资源，这里导出方便测试与复用）*/
export { costRes, RES_ATTR };
