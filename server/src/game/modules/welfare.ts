/**
 * 福利面板 —— 协议段 `30101~30119`（客户端 `WelfareCtrl`）。
 *
 * ★ 这与 `olGift.ts`（在线礼包 `30110`）**是两套东西**，别混。
 *
 * ## 页签与配置表
 *
 * | 页签 | 协议 | 配置表 |
 * |---|---|---|
 * | **每日签到** | 30101 信息 / 30102 签到 / 30103 连签奖励 / 30104 充值奖励 | `welfare_data#1`（`sign_type` 100=签到 101=连签里程）+ `acc_day_charge_data#1` |
 * | **超值月卡** | 30105 列表 / 30107 领每日 / 30108 礼包总览 | `welfare_data#2`（`month_id/price/days_award`） |
 * | **每日/每周/每月礼包** | 30108 总览 / 30109 购买通知 / 30115 每日18元奖 | `welfare_data#3`（`gift_type` 100=每日 101=每周 102=每月） |
 * | **成长基金** | 30112 信息 / 30113 购买通知 / 30114 领取 | `welfare_data#5`（`level/type/price/award`）+ `welfare_data#6`（`type→fund_id`） |
 * | **成长/进阶礼包** | 30116~30119 | `welfare_data#3`（`gift_type` 103=成长 104=进阶） |
 * | **特权商店** | 31001/31002 | 见 `recharge.ts`（已实现） |
 *
 * ## 从客户端代码确认的机制
 *
 * ### 签到（`scmd30101Handler`）
 * ```js
 * var i = this.getSignInListByCycle(101, cont_cycle);   // 连签里程档位
 * …
 * // 点第 N 个宝箱：
 * if (cont_days > 3) return;                            // 已超过 → 不能再领
 * else if (3 == cont_days) { if (is_cont_award) …已领取…; this.send30103() }
 * else this.openSignAwaUi(acc_cycle, 3)                 // 没到 → 看奖励预览
 * ```
 * - `cont_days` = **连续签到天数**；当前配置连签里程为 **3 / 7 天**
 * - `acc_days` = **累计签到天数**
 * - `is_sign` = **今天是否已签到**（0 = 还能签）
 * - `charge_time` = 该周期内**充值天数**（`acc_day_charge_data` 按天给奖）
 * - `is_crg_award` = 充值奖励是否已领
 *
 * ### 礼包筛选（`getGiftListByType`）
 * ```js
 * gift_type == t && cycle >= cycle_start && cycle <= cycle_end && roleInfo.lev >= lev
 * ```
 * 所以服务端要把对应的 `*_cycle` 值算对，否则**列表是空的**（这正是"每日/每周/每月礼包是空的"的原因）。
 * `cycle` 的语义是**开服第几天**（1-based），各周期不同：
 * - `day_cycle`  = 开服第几天（永远 1~9999 内，只要 `cycle_start <= 1`）
 * - `week_cycle` = 开服第几周（1-based）
 * - `month_cycle`= 开服第几月（1-based）
 *
 * ### 月卡（`scmd30107andler`）
 * 领每日奖励后把 `card_list[i].is_award = 1`；`expire >= now` 才算有效。
 */
import { deliverSkinShopCharge, validateSkinShopCharge } from './activity/dsoSkin.ts';
import type { GameContext, GameModule, ModuleRegistrar } from '../types.ts';
import { NProto } from '../../protocol/consts.ts';
import type { Player } from '../player.ts';
import { grantByDesc, pushGainPopup } from '../services/rewards.ts';
import { registerSystemPush, markSystemDirty, qctx } from '../services/systemSync.ts';
/**
 * ★ 成长礼包购买要读「累计充值」(`RES_ATTR.money`) 和扣元宝 (`RES_ATTR.gold`)。
 *   `money` 由 `recharge.ts` 的 `onCharge` 累加（客户端 `roleInfo.money` 读的就是它）。
 */
import { getRes, costRes } from '../services/wallet.ts';
import { RES_ATTR } from '../services/attrs.ts';
import { pushRoleData } from './role.ts';
import { RechargeModule, getRechargeSave } from './recharge.ts';

/* ------------------------- 天数工具 ------------------------- */

const DAY = 86400;

/** 上海自然日零点，与机器所在时区无关。 */
function dayStartOf(now: number): number {
  return Math.floor((now + 8 * 3600) / DAY) * DAY - 8 * 3600;
}

/** `YYYY-MM-DD` 形式的日期键 */
function dayKey(now: number): string {
  return new Date((now + 8 * 3600) * 1000).toISOString().slice(0, 10);
}

/** 开服日（取配置 `server_open_day`，缺省用 2026-01-01） */
function openDayStart(ctx: GameContext): number {
  const cfg = ctx.world.deps.config as unknown as Record<string, unknown>;
  const raw = cfg.openTime ?? cfg.open_time ?? cfg.serverOpenTime;
  const t = Number(raw);
  if (Number.isFinite(t) && t > 0) return dayStartOf(t > 1e12 ? Math.floor(t / 1000) : t);
  return Math.floor(new Date('2026-01-01T00:00:00+08:00').getTime() / 1000);
}

/**
 * `welfare_data#3` 里的 `cycle` 取值约定。
 *
 * ★★ **`cycle_start >= 9001` 表示「长期活动」**（不会过期），例如
 *   `9001~9014` / `9015~9045` / `9046~9999`。
 *   而 `0~55` / `56~74` / … / `125~200` 是**开服前 200 天**的阶段性活动。
 *
 *   问题：这两组**不重叠**，而且长期档的下界高达 9001。
 *   如果直接传「开服第几天」（自建服可能已经第几百天），
 *   长期档（9001~）永远筛不出来 → **每日/每周/每月礼包列表是空的**。
 *
 *   所以**筛选礼包时要传一个落在长期档区间内的值**，
 *   而算 `week_cycle` / `week_rtime` 那些要用**真实天数**。
 */

/** **真实**开服天数（1-based）——算周/月周期、剩余时间用 */
function openDayIndex(ctx: GameContext, now: number): number {
  return Math.max(1, Math.floor((dayStartOf(now) - openDayStart(ctx)) / DAY) + 1);
}

/** `9999` 是长期档上界，取 9600 留余量（落在 `9046~9999` 区间内） */
const LONG_TERM_CYCLE = 9600;

/**
 * ★★ **给客户端筛礼包用的 `day_cycle`**。
 *
 * `welfare_data#3` 里 `gift_type=100`（每日礼包）的 `cycle` 区间是：
 *
 * ```
 * 0~55  56~74  75~79  80~99  100~124  125~200      ← 开服前 200 天
 * 9001~9014  9015~9045  9046~9999                  ← 长期档
 * ```
 *
 * **两组之间是空的（201~9000）**。自建服开服第 275 天正好掉进空隙
 * → `dayGifts.length === 0` → 客户端每日礼包列表空白。
 *
 * 所以这里**优先返回能筛出礼包的值**：真实天数能命中就用真实的，
 * 命中不了但还没超过长期档下界就用 `LONG_TERM_CYCLE`（9600），
 * 这样至少长期档（3 档）能显示出来。
 */
function dayCycle(ctx: GameContext, now: number): number {
  const real = openDayIndex(ctx, now);
  /** 真实天数本身能命中（在 1~200 或 >=9001）就直接用 */
  if (real <= 200 || real >= 9001) return real;
  /** 落在空隙里（201~9000）→ 用长期档值，保证列表不空 */
  return LONG_TERM_CYCLE;
}

/** 距开服第几周 / 第几月（都是 1-based） */
function weekCycle(ctx: GameContext, now: number): number {
  return Math.max(1, Math.floor((openDayIndex(ctx, now) - 1) / 7) + 1);
}
function monthCycle(ctx: GameContext, now: number): number {
  const open = new Date((openDayStart(ctx) + 8 * 3600) * 1000);
  const cur = new Date((now + 8 * 3600) * 1000);
  return Math.max(1, (cur.getUTCFullYear() - open.getUTCFullYear()) * 12 + (cur.getUTCMonth() - open.getUTCMonth()) + 1);
}

/* ------------------------- 存档 ------------------------- */

interface MonthCardEntry {
  cardId: number;
  /** 到期时间（秒） */
  expire: number;
  /** 今日奖励是否已领 */
  isAward: number;
  /** 该卡累计充值（元） */
  charge: number;
  buyTimes: number;
  /** Recharge progress belongs to this expiration; payments while active are not banked. */
  chargeExpire?: number;
}

interface WelfareSave {
  /** Last observed Shanghai day; legacy claimed cards retain their first observed day. */
  dailyKey?: string;
  /** Shanghai date of the extra paid sign-cell reward. */
  signChargeDay?: string;
  /** 上次签到日期 `YYYY-MM-DD`（空 = 从未签到） */
  lastSignDay: string;
  /** 连续签到天数 */
  contDays: number;
  /** 累计签到天数 */
  accDays: number;
  /** 连签里程已领（当前配置值为 3/7） */
  contAwardGot: number[];
  /** 累计签到已领的档位 day */
  accAwardGot: number[];
  /** 充值奖励已领的档位 day（`acc_day_charge_data`） */
  crgAwardGot: number[];
  /** 本月已充值的日期（去重，用于 `charge_time`） */
  chargeDays: string[];
  /** 签到周期（`cont_cycle` / `acc_cycle`）——换月时重置 contDays */
  cycleKey: string;
  /** 月卡 */
  cards: MonthCardEntry[];
  /** 礼包购买次数 `gift_id -> 次数` */
  giftBought: Record<string, number>;
  /** Last observed purchase period per gift type; legacy counts keep their first period. */
  giftPeriodKeys?: Record<string, string>;
  /** 成长基金 `fund_id -> {isReach, isReward}` */
  funds: Record<string, { isReach: number; isReward: number }>;
  /** Exact charge_data product IDs, distinct from query-created row placeholders. */
  fundPurchased?: number[];
  /** 成长/进阶礼包购买次数 */
  growGiftBought: Record<string, number>;
  /**
   * ★ **超值基金**购买记录（`charge_fund_data#1` 的 `fund_id`）→ 购买时间 / 档期。
   *
   * 与上面 `funds`（成长基金 `welfare_data#5`）**完全不同的两套东西**，别混。
   * 超值基金买的是 `charge_data.type=8`（¥128/¥328），买完开月卡 + 30 天每日奖励。
   */
  premiumFunds: Record<string, { buyAt: number; term: number }>;
  /**
   * ★ 超值基金**已领的每日奖励行 id**（`charge_fund_data#2.id`，1~540）。
   * 服务端据此算每个格子的 `status`：1=可领 / 2=已领 / 3=未解锁。
   */
  premiumGot: number[];
}

function getSave(player: Player): WelfareSave {
  const s = player.get<WelfareSave>('welfare', () => ({
    lastSignDay: '',
    contDays: 0,
    accDays: 0,
    contAwardGot: [],
    accAwardGot: [],
    crgAwardGot: [],
    chargeDays: [],
    cycleKey: '',
    cards: [],
    giftBought: {},
    funds: {},
    growGiftBought: {},
    premiumFunds: {},
    premiumGot: [],
  }));
  /** ★ 老存档兜底（`player.get` 的工厂只在首次建存档时跑） */
  s.lastSignDay ??= '';
  s.contDays ??= 0;
  s.accDays ??= 0;
  s.contAwardGot ??= [];
  s.accAwardGot ??= [];
  s.crgAwardGot ??= [];
  s.chargeDays ??= [];
  s.cycleKey ??= '';
  s.cards ??= [];
  /**
   * ★ 归一化月卡到期时间：早期版本可能写进**毫秒**，会让续期逻辑彻底失真。
   *   （`Math.max(card.expire, now)` 会保留巨大的毫秒值，之后怎么加都不对）
   */
  for (const c of s.cards) {
    if (Number(c.expire) > 1e11) c.expire = Math.floor(Number(c.expire) / 1000);
  }
  s.giftBought ??= {};
  s.funds ??= {};
  s.growGiftBought ??= {};
  /** ★ 超值基金的字段是后加的，老存档没有 */
  s.premiumFunds ??= {};
  s.premiumGot ??= [];
  return s;
}

/**
 * 跨天 / 跨月结算。
 *
 * - 连续签到：昨天签过 → `contDays + 1`；否则**断了**，从 0 重新算
 * - 换月（`cycleKey` 变化）→ `contDays` 归零、连签里程重置
 */
function rollover(ctx: GameContext, player: Player, save: WelfareSave): void {
  const now = ctx.world.now();
  const today = dayKey(now);
  const monthKey = today.slice(0, 7);
  if (save.cycleKey < monthKey) {
    // A populated old month owns its daily reward grid. Legacy undated saves
    // retain their progress on first observation instead of inventing a reset.
    if (save.cycleKey) {
      save.accDays = 0;
      save.accAwardGot = [];
    }
    save.cycleKey = monthKey;
    save.contDays = 0;
    save.contAwardGot = [];
  }
  /** 连续签到是否断了（昨天和今天都没签 → 断） */
  if (save.lastSignDay && save.lastSignDay !== today) {
    const yesterday = dayKey(now - DAY);
    if (save.lastSignDay < yesterday) save.contDays = 0;
  }
  if (!save.dailyKey) save.dailyKey = today;
  else if (save.dailyKey < today) {
    save.dailyKey = today;
    for (const card of save.cards) card.isAward = 0;
  }
  player.markDirty('welfare');
}

/* ------------------------- 配置读取 ------------------------- */

type Row = Record<string, unknown>;

export class WelfarePurchaseError extends Error {}

/** `welfare_data#1` 按 `sign_type` 取档位（已按 day 排序） */
function signRows(ctx: GameContext, signType: number): Row[] {
  return ctx.world.deps.data
    .records<Row>('welfare_data', '1')
    .filter((r) => Number(r.sign_type) === signType)
    .sort((a, b) => Number(a.day) - Number(b.day));
}

/** 按 `cycle` 落在区间内筛（与客户端 `getSignInListByCycle` 同逻辑） */
function byCycle(rows: Row[], cycle: number): Row[] {
  return rows.filter((r) => cycle >= Number(r.cycle_start ?? 1) && cycle <= Number(r.cycle_end ?? 9999));
}

/** `welfare_data#3` 礼包（按 `gift_type` + cycle + 等级，与客户端 `getGiftListByType` 一致） */
function giftRows(ctx: GameContext, player: Player, giftType: number, cycle: number): Row[] {
  return ctx.world.deps.data
    .records<Row>('welfare_data', '3')
    .filter(
      (r) =>
        Number(r.gift_type) === giftType &&
        cycle >= Number(r.cycle_start ?? 1) &&
        cycle <= Number(r.cycle_end ?? 9999) &&
        Number(player.row.lev) >= Number(r.lev ?? 1)
    )
    .sort((a, b) => Number(a.gift_id) - Number(b.gift_id));
}

function giftCycle(ctx: GameContext, giftType: number): number {
  const now = ctx.world.now();
  return giftType === 100 ? dayCycle(ctx, now)
    : giftType === 101 || giftType === 104 ? weekCycle(ctx, now)
    : giftType === 102 ? monthCycle(ctx, now) : 1;
}

function rollGiftPeriods(ctx: GameContext, player: Player, save: WelfareSave): void {
  const today = dayKey(ctx.world.now());
  const keys: Record<string, string> = {
    100: today,
    101: dayKey(openDayStart(ctx) + Math.floor((openDayIndex(ctx, ctx.world.now()) - 1) / 7) * 7 * DAY),
    102: today.slice(0, 7),
  };
  save.giftPeriodKeys ??= {};
  for (const [type, key] of Object.entries(keys)) {
    const previous = save.giftPeriodKeys[type];
    if (previous && previous < key) {
      for (const row of ctx.world.deps.data.records<Row>('welfare_data', '3'))
        if (Number(row.gift_type) === Number(type)) delete save.giftBought[String(row.gift_id)];
    }
    if (!previous || previous < key) save.giftPeriodKeys[type] = key;
  }
  player.markDirty('welfare');
}

/** Resolve the exact displayed SKU before any cash, VIP or reward mutation. */
export function validateChargeGiftPurchase(ctx: GameContext, player: Player, chargeType: number, productId: number, price: number, quantity = 1): Row[] {
  if (chargeType === 34) {
    try { validateSkinShopCharge(ctx, player, productId, quantity); }
    catch (error) { throw new WelfarePurchaseError(String((error as Error).message)); }
    return [];
  }
  const giftType = GIFT_TYPE_OF_CHARGE[chargeType];
  if (giftType === undefined) return [];
  const save = getSave(player);
  rollGiftPeriods(ctx, player, save);
  const today = dayKey(ctx.world.now());
  const period = save.giftPeriodKeys?.[String(giftType)];
  if (period && period > (giftType === 102 ? today.slice(0, 7) : today)) throw new WelfarePurchaseError('服务器日期尚未到礼包购买日');
  const available = giftRows(ctx, player, giftType, giftCycle(ctx, giftType));
  const rows = chargeType === 1 && productId === 16
    ? [11, 12, 13].map(id => available.find(r => Number(r.gift_id) === id))
    : [available.find(r => Number(r.gift_id) === productId && Number(r.price) === price)];
  if (!rows.length || rows.some(r => !r)) throw new WelfarePurchaseError('礼包不存在或未达到开放条件');
  const exact = rows as Row[];
  for (const row of exact) {
    const counts = giftType === 103 || giftType === 104 ? save.growGiftBought : save.giftBought;
    const bought = counts[String(row.gift_id)] ?? 0;
    if (bought + quantity > Math.max(1, Number(row.purchase_time ?? 1))) throw new WelfarePurchaseError('礼包已达购买上限');
  }
  return exact;
}

/** `welfare_data#5` 成长基金档位 */
function fundRows(ctx: GameContext, type: number): Row[] {
  return ctx.world.deps.data
    .records<Row>('welfare_data', '5')
    .filter((r) => Number(r.type) === type)
    .sort((a, b) => Number(a.level) - Number(b.level));
}

/** `welfare_data#6` 某个基金类型包含哪些 fund_id */
function fundIdsOf(ctx: GameContext, type: number): number[] {
  const row = ctx.world.deps.data
    .records<Row>('welfare_data', '6')
    .find((r) => Number(r.type) === type);
  if (!row) return [];
  return String(row.fund_id ?? '')
    .split(',')
    .map((x) => Number(x.trim()))
    .filter((n) => n > 0);
}

function activeFundType(ctx: GameContext, save: WelfareSave): number {
  const types = ctx.world.deps.data.records<Row>('welfare_data', '6').map(row => Number(row.type)).filter(type => type > 0).sort((a, b) => a - b);
  return types.find(type => fundIdsOf(ctx, type).some(id => save.funds[String(id)]?.isReward !== 1)) ?? types.at(-1) ?? 1;
}

export function validateFundPurchase(ctx: GameContext, player: Player, productId: number): void {
  const save = getSave(player);
  const row = ctx.world.deps.data.records<Row>('welfare_data', '6').find(r => Number(r.id) === productId);
  if (!row || Number(row.type) !== activeFundType(ctx, save)) throw new WelfarePurchaseError('请先完成当前档成长基金');
  if (save.fundPurchased?.includes(productId)) throw new WelfarePurchaseError('该档成长基金已购买');
}

/* ------------------------- 模块 ------------------------- */

export class WelfareModule implements GameModule {
  readonly name = 'welfare';

  private settle(ctx: GameContext, action: (ctx: GameContext) => void): void {
    const player = ctx.session.player;
    if (!player) return;
    const session = Object.create(ctx.session);
    session.send = (cmd: number, data: Record<string, unknown>) => player.afterCommit(() => ctx.session.send(cmd, data));
    try {
      player.commitMutation(() => {
        action({ ...ctx, session });
        player.markDirty('welfare');
        player.afterCommit(() => pushRoleData(ctx.session));
      });
    } catch (error) {
      ctx.world.log.error(`福利结算保存失败: ${String(error)}`);
      if ([30102, 30103, 30104, 30107, 30114, 30115, 30117, 30119, 12304].includes(ctx.cmd))
        ctx.session.send(ctx.cmd, { res: 0, msg: '领奖保存失败，请重试', card_id: Number(ctx.data.card_id ?? 0),
          fund_id: Number(ctx.data.fund_id ?? 0), reward_id: Number(ctx.data.reward_id ?? 0),
          gift_id: Number(ctx.data.gift_id ?? 0), reward_all: 0, buy_times: 0 });
    }
  }

  register(reg: ModuleRegistrar): void {
    const base = reg;
    reg = { on: (cmd, handler) => base.on(cmd, ctx => this.settle(ctx, handler)) };
    registerSystemPush('welfare', (session) => {
      const ctx = qctx(session);
      this.settle(ctx, tx => { this.pushSignIn(tx); this.pushCards(tx); });
    });

    /* 每日签到 */
    reg.on(NProto.S30101, (ctx) => this.pushSignIn(ctx));
    reg.on(NProto.S30102, (ctx) => this.onSign(ctx));
    reg.on(NProto.S30103, (ctx) => this.onContAward(ctx));
    reg.on(NProto.S30104, (ctx) => this.onChargeAward(ctx));
    /* 月卡 */
    reg.on(NProto.S30105, (ctx) => this.pushCards(ctx));
    reg.on(NProto.S30107, (ctx) => this.onCardDaily(ctx));
    /**
     * ★ 注意：**`30109` / `30113` 客户端根本不发**（没有 `send` 方法）。
     *   礼包/基金的**真实货币购买统一走 `12302`**（`RechargeCtrl.rechargeMoney`
     *   → 内部环境是 GM `模拟后台充值`），由 `recharge.ts` 的 `onCharge` 处理，
     *   再调本模块的 `deliverChargeProduct()` 发货。
     *   `30113` 是**服务端主动推**的（购买成功后通知客户端刷新基金）。
     */
    reg.on(NProto.S30108, (ctx) => this.pushGiftOverview(ctx));
    reg.on(NProto.S30112, (ctx) => this.pushFunds(ctx));
    reg.on(NProto.S30114, (ctx) => this.onClaimFund(ctx));
    reg.on(NProto.S30115, (ctx) => { new RechargeModule().claimDailyReward(ctx, NProto.R30115); this.pushGiftOverview(ctx); });
    /**
     * ★★ **成长礼包**（`grow_gift_data#1`）—— 列表 + 购买。
     *
     * `S30116`/`S30118` 是**两个不同面板**的列表请求，但购买**都走 30117/30119**：
     * | 面板 | 列表 | 购买 |
     * |---|---|---|
     * | `RechargeGrowUpGiftItemSkin`（成长礼包） | 30116 | **30117** |
     * | `RechargeGrowUpGiftNewItemSkin`（快速成长必备礼包） | 30118 | **30119** |
     *
     * ⚠️ 这两个面板的 `gift_id` 都是 **999xxx**（`grow_gift_data`），
     *    **不是** `welfare_data#3` 的 91~97 —— 之前接错了，所以买的时候回「该礼包不存在」。
     */
    reg.on(NProto.S30116, (ctx) => this.pushGrowGifts(ctx, 103, NProto.R30116));
    reg.on(NProto.S30118, (ctx) => this.pushGrowGifts(ctx, 103, NProto.R30118));
    reg.on(NProto.S30117, (ctx) => this.onGrowGiftBuy(ctx, NProto.R30117));
    reg.on(NProto.S30119, (ctx) => this.onGrowGiftBuy(ctx, NProto.R30119));
    /**
     * ★★ **超值基金**（`charge_fund_data`）—— 文档里一直标"没接"的那块。
     *
     * 客户端 `FundsCtrl`：
     * - `S12303 {}` → `R12303 {fund_list, buy_start_time, buy_end_time, status}`
     *   **顺带驱动主城入口按钮**（`2 == status` → `addAcivityBtn(premiumFund)`）
     * - `S12304 {reward_id}` → `R12304 {res, msg, reward_id}`
     *   `reward_id` = `charge_fund_data#2.id`（1~540）
     */
    reg.on(NProto.S12303, (ctx) => this.pushPremiumFunds(ctx));
    reg.on(NProto.S12304, (ctx) => this.onPremiumClaim(ctx));
  }

  onEnter(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    /** 进场把签到/月卡状态推一遍，客户端红点才不会错 */
    this.settle(ctx, tx => { this.pushSignIn(tx); this.pushCards(tx); });
  }

  /* ==================== 每日签到（30101~30104） ==================== */

  /**
   * `S30101` → `R30101`：
   * `{cont_cycle, cont_days, is_cont_award, is_sign, acc_cycle, acc_days, charge_time, is_crg_award}`
   */
  private pushSignIn(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const save = getSave(player);
    rollover(ctx, player, save);
    const now = ctx.world.now();
    const today = dayKey(now);
    const cycle = monthCycle(ctx, now);
    const milestone = byCycle(signRows(ctx, 101), cycle).find(r => Number(r.day) === save.contDays);
    ctx.session.send(NProto.R30101, {
      cont_cycle: cycle,
      cont_days: save.contDays,
      /** 1 = 已领取（客户端据此显示"该奖励已领取"） */
      is_cont_award: !milestone || save.contAwardGot.includes(save.contDays) ? 1 : 0,
      /** 0 = 今天还能签 */
      is_sign: save.lastSignDay === today ? 1 : 0,
      acc_cycle: cycle,
      acc_days: save.accDays,
      charge_time: save.chargeDays.length,
      is_crg_award: this.chargeAwardLeft(ctx, save) > 0 ? 0 : 1,
    });
  }

  /** Native sign cell offers one extra copy after any actual payment today. */
  private chargeAwardLeft(ctx: GameContext, save: WelfareSave): number {
    const today = dayKey(ctx.world.now());
    return save.signChargeDay !== today && save.dailyKey! <= today ? 1 : 0;
  }

  /** `S30102` → `R30102` 今日签到（`welfare_data#1` `sign_type=100`，按 `acc_days+1` 取档） */
  private onSign(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const save = getSave(player);
    rollover(ctx, player, save);
    const now = ctx.world.now();
    const today = dayKey(now);
    if (save.lastSignDay >= today) {
      ctx.session.send(NProto.R30102, { res: 0, msg: '今日已签到' });
      return;
    }
    // The native item highlights acc_days + 1, independently of a broken streak.
    const rows = byCycle(signRows(ctx, 100), monthCycle(ctx, now));
    if (rows.length === 0) {
      ctx.session.send(NProto.R30102, { res: 0, msg: '签到配置缺失' });
      return;
    }
    const row = rows.find(r => Number(r.day) === save.accDays + 1);
    if (!row) {
      ctx.session.send(NProto.R30102, { res: 0, msg: '本期签到奖励已领完' });
      return;
    }
    const got = row.award ? grantByDesc(player, row.award) : { items: [], assets: [] };

    save.lastSignDay = today;
    save.contDays += 1;
    save.accDays += 1;
    player.markDirty('welfare');
    markSystemDirty(player, 'welfare');

    ctx.session.send(NProto.R30102, { res: 1, msg: '' });
    pushGainPopup(ctx.session, got);
    this.pushSignIn(ctx);
    ctx.world.log.info(
      `每日签到 rid=${player.rid} 第 ${save.contDays} 天（累计 ${save.accDays}）奖励 道具${got.items.length}种/资源${got.assets.length}种`
    );
  }

  /**
   * `S30103` → `R30103` 连签里程奖励。
   * 客户端在 `cont_days` 正好等于里程天数（3/7）时才发这个包。
   */
  private onContAward(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const save = getSave(player);
    rollover(ctx, player, save);
    const milestones = byCycle(signRows(ctx, 101), monthCycle(ctx, ctx.world.now()));
    // Both the native UI and 8827's verified contract require the exact milestone.
    const target = milestones.find((r) => save.contDays === Number(r.day) && !save.contAwardGot.includes(Number(r.day)));
    if (!target || save.lastSignDay > dayKey(ctx.world.now()) || save.dailyKey! > dayKey(ctx.world.now())) {
      ctx.session.send(NProto.R30103, { res: 0, msg: '暂无可领取的连签奖励' });
      return;
    }
    const got = target.award ? grantByDesc(player, target.award) : { items: [], assets: [] };
    save.contAwardGot.push(Number(target.day));
    player.markDirty('welfare');
    markSystemDirty(player, 'welfare');
    ctx.session.send(NProto.R30103, { res: 1, msg: '' });
    pushGainPopup(ctx.session, got);
    this.pushSignIn(ctx);
    ctx.world.log.info(`连签奖励 rid=${player.rid} ${target.day} 天 道具${got.items.length}种`);
  }

  /** S30104 is an extra copy of today's signed reward, not activity 19103. */
  private onChargeAward(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const save = getSave(player), today = dayKey(ctx.world.now());
    rollover(ctx, player, save);
    const fail = (msg: string) => ctx.session.send(NProto.R30104, { res: 0, msg });
    if (save.dailyKey! > today || save.lastSignDay !== today) return fail('请先完成今日签到');
    if (save.signChargeDay && save.signChargeDay >= today) return fail('今日额外签到奖励已领取');
    if (getRechargeSave(player).daily_date !== today || getRes(player, RES_ATTR.every_day_charge) <= 0) return fail('当天充值任意金额后可领取额外奖励');
    const row = byCycle(signRows(ctx, 100), monthCycle(ctx, ctx.world.now())).find(r => Number(r.day) === save.accDays);
    if (!row) return fail('今日签到奖励配置不存在');
    const got = grantByDesc(player, row.award);
    save.signChargeDay = today;
    player.markDirty('welfare'); markSystemDirty(player, 'welfare');
    ctx.session.send(NProto.R30104, { res: 1, msg: '' });
    pushGainPopup(ctx.session, got); this.pushSignIn(ctx);
  }

  /* ==================== 月卡（30105 / 30107） ==================== */

  /**
   * `S30105` → `R30105 {card_list[{card_id,buy_times,expire,is_award,charge}]}`
   *
   * ## ★★ 必须**按配置补齐全部月卡**，不能只发玩家已拥有的（这里踩过大坑）
   *
   * 客户端月卡面板的渲染逻辑（UI 层 `scmd30105Handler`）：
   *
   * ```js
   * for (var i = 0; i < this.m_curModel.getMonthCardList().length; i++) {   // ← 来自配置，固定 2 张
   *   var s = this.m_curModel.getMonthCardDataById(e[i].month_id);          // ← 查 card_list
   *   if (s.expire < NetMgr.gInst().getTime()) { …未购买… }                  // ← null.expire 直接抛
   * }
   * ```
   *
   * `getMonthCardDataById` **查不到就返回 `null`**，而 `e[i].month_id` 来自
   * `welfare_data#2` 配置（实测 `103001` / `103002` 两张）。
   *
   * 原来这里是 `save.cards.map(...)`（只有买过的卡才有记录）→ **没买过的卡查不到 →
   * `null.expire` 抛 TypeError → 整个月卡面板渲染中断**（表现为面板空白/错乱、
   * 买了也不显示剩余天数）。
   *
   * 实测证据（`server/tools/cardDiag.ts`）：
   * ```
   * 配置 2 张: 103001, 103002
   * 旧 R30105 只发 1 张: 103002   →  103001 查不到 → 会崩
   * ```
   *
   * `expire = 0` 时 `0 < now` 成立，客户端会正确走"未购买（显示价格 + 充值按钮）"分支，
   * 所以未拥有的卡用 `expire=0` 占位即可。
   *
   * ⚠️ 客户端 UI **只硬编码了 2 个格子**（`daysLab1/2`、`chargeBtn1/2`、`fontImg3/4`），
   * 所以只发前 2 张；多发的会让它取到 `undefined` 再抛一次。
   */
  private pushCards(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const save = getSave(player);
    rollover(ctx, player, save);
    /** 按 `welfare_data#2` 配置生成，保证客户端每张卡都查得到 */
    const rows = ctx.world.deps.data
      .records<Row>('welfare_data', '2')
      .slice()
      .sort((a, b) => Number(a.month_id) - Number(b.month_id));
    ctx.session.send(NProto.R30105, {
      card_list: rows.slice(0, 2).map((r) => {
        const cardId = Number(r.month_id);
        const c = save.cards.find((x) => x.cardId === cardId);
        return {
          card_id: cardId,
          buy_times: c?.buyTimes ?? 0,
          /** ★ 未拥有 = 0；这条记录**不能省**，否则客户端渲染抛错 */
          expire: c?.expire ?? 0,
          /** 1 = 今日已领（没有卡时无所谓） */
          is_award: c?.isAward ?? 1,
          charge: c?.charge ?? 0,
        };
      }),
    });
  }

  /**
   * `S30107 {card_id}` → `R30107 {res,msg,card_id}` 领月卡每日奖励。
   *
   * `welfare_data#2`：`{month_id, price, purchase_time, immediately_award, days_award}`
   */
  private onCardDaily(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const cardId = Number(ctx.data.card_id ?? 0);
    const save = getSave(player);
    rollover(ctx, player, save);
    const now = ctx.world.now();
    const card = save.cards.find((c) => c.cardId === cardId);
    const fail = (msg: string): void => {
      ctx.session.send(NProto.R30107, { res: 0, msg, card_id: cardId });
    };
    if (!Number.isSafeInteger(cardId) || cardId <= 0) return fail('月卡参数无效');
    if (save.dailyKey! > dayKey(now)) return fail('服务器日期尚未到下一领取日');
    if (!card) return fail('还没有这张月卡');
    if (card.expire < now) return fail('月卡已过期');
    if (card.isAward === 1) return fail('今日奖励已领取');
    const row = ctx.world.deps.data
      .records<Row>('welfare_data', '2')
      .find((r) => Number(r.month_id) === cardId);
    const got = row?.days_award ? grantByDesc(player, row.days_award) : { items: [], assets: [] };
    card.isAward = 1;
    player.markDirty('welfare');
    markSystemDirty(player, 'welfare');
    ctx.session.send(NProto.R30107, { res: 1, msg: '', card_id: cardId });
    pushGainPopup(ctx.session, got);
    this.pushCards(ctx);
    ctx.world.log.info(`月卡每日奖励 rid=${player.rid} card=${cardId} 资源${got.assets.length}种`);
  }

  /**
   * 购买月卡。
   *
   * ★ 实际逻辑在**模块级** `buyCard()` —— 因为 `recharge.ts` 要调它，
   *   而类方法在循环 import 下可能还没初始化（踩过：
   *   `welfare.deliverChargeProduct is not a function`）。
   *   这里只是转发，保持模块内部调用方便。
   */
  buyCard(ctx: GameContext, player: Player, cardId: number): boolean {
    /** `ownPopup` 默认 `true`：面板里直接买卡时由模块级函数自己弹窗 */
    const got = buyCard(ctx, player, cardId);
    if (!got) return false;
    /** 买完补一次整表刷新（`R30105`），保证两张卡的格子状态都对 */
    this.pushCards(ctx);
    return true;
  }

  /** 记录"今天充值了"（供累计充值天数奖励用）—— 转发到模块级实现 */
  noteChargeDay(player: Player, now: number): void {
    noteChargeDay(player, now);
  }

  /* ==================== 每日/每周/每月礼包（30108 / 30109） ==================== */

  /**
   * `S30108` → `R30108`：
   * `{is_reward, week_cycle, month_cycle, week_rtime, month_rtime, gift_list[{id,buy_times}],
   *   day_cycle, day_package_id, day_pkg_price, day_pkg_old_price, advance_cycle, advance_rtime}`
   *
   * ★ 各 `*_cycle` 值决定客户端能筛出哪些礼包（`cycle_start <= cycle <= cycle_end`），
   *   算错就会**列表为空**（"每日/每周/每月礼包是空的"就是这么来的）。
   */
  private pushGiftOverview(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const save = getSave(player);
    rollGiftPeriods(ctx, player, save);
    const now = ctx.world.now();
    const bought = Object.entries(save.giftBought).map(([id, n]) => ({ id: Number(id), buy_times: n }));
    /**
     * 每日充值礼包（`gift_type=100`）里的推荐档。
     *
     * ★ 选「**还没买满**」的第一个档；都买满了就用第一个档兜底，
     *   这样 `day_package_id` / `day_pkg_price` 不会变成 0
     *   （价格 0 会让客户端「[0]元」按钮显示成 0 元）。
     */
    const dayGifts = giftRows(ctx, player, 100, dayCycle(ctx, now));
    ctx.session.send(NProto.R30108, {
      is_reward: this.isDailyChargeRewardLeft(ctx, player) ? 0 : 1,
      week_cycle: weekCycle(ctx, now),
      month_cycle: monthCycle(ctx, now),
      /** 距离本周/本月结束还有多少秒 */
      week_rtime: openDayStart(ctx) + weekCycle(ctx, now) * 7 * DAY,
      month_rtime: Math.floor(Date.UTC(new Date((now + 8 * 3600) * 1000).getUTCFullYear(), new Date((now + 8 * 3600) * 1000).getUTCMonth() + 1, 1) / 1000) - 8 * 3600,
      gift_list: bought,
      day_cycle: dayCycle(ctx, now),
      day_package_id: 16,
      day_pkg_price: Number(ctx.world.deps.data.record<Row>('charge_data', 'product', 16)?.price ?? 0),
      day_pkg_old_price: dayGifts.reduce((n, row) => n + Number(row.price), 0),
      advance_cycle: weekCycle(ctx, now),
      advance_rtime: openDayStart(ctx) + weekCycle(ctx, now) * 7 * DAY,
    });
  }

  /** 每日充值礼包是否还有可买的（`is_reward` 0 = 有） */
  private isDailyChargeRewardLeft(ctx: GameContext, player: Player): boolean {
    const save = getRechargeSave(player);
    const cfg = ctx.world.deps.data.records<Row>('charge_first_acc_data', '1').find(r => Number(r.type) === 3);
    return save.daily_date === dayKey(ctx.world.now()) && getRes(player, RES_ATTR.every_day_charge) >= Number(cfg?.charge ?? 18)
      && !save.reward_his.includes(Number(cfg?.award_id ?? 0));
  }

  /**
   * ★★ **充值成功后发货**（由 `recharge.ts` 的 `onCharge` 调用）。
   *
   * ## 为什么买礼包走这里而不是 `30109`
   *
   * 客户端 `RechargeCtrl.rechargeMoney(id)`：
   * ```js
   * rechargeMoney = function(t) {
   *   var e = PlatformMgr.gInst();
   *   e.isOutside() ? e.pay(t)                                  // 外部平台 → 走 SDK 支付
   *                 : GmCtrl.gInst().send10110Msg("模拟后台充值 " + t)  // 内部 → GM 直充
   * }
   * ```
   * 内部环境**不跳外部**（正是用户要的），最终落回 `S12302 {type, reward_id}`。
   *
   * ## 数据怎么对上
   *
   * | 表 | 作用 |
   * |---|---|
   * | `charge_data#product` | 商品：`{id, price, gift, gold, name, type}`（`type` 标识哪一类） |
   * | `welfare_data#3` | 礼包**内容**：按 `gift_type` + `price` 匹配 |
   *
   * `charge_data.type` → `welfare_data.gift_type` 的对应：
   *
   * | charge type | 商品 | welfare gift_type |
   * |---|---|---|
   * | 1 | 每日礼包 | 100 |
   * | 2 | 每周礼包 | 101 |
   * | 3 | 每月礼包 | 102 |
   * | 5 | 成长基金 | 由 `welfare_data#6` 决定档位（只记购买） |
   * | 7 | 招贤令礼包 | 用 `privilege_data`（`recharge.ts` 自己处理） |
   * | 8 | 超值基金 | 记 `charge_fund_data#1` 的月卡/基金 |
   * | 9 | 成长礼包 | 103 |
   * | 32 | 进阶特惠 | 104 |
   *
   * @returns 实际发到背包的奖励（用于「恭喜获得」弹窗）
   *
   * ★ 实现是**模块级函数**（`recharge.ts` 要直接 import 它）。
   */
  deliverChargeProduct(
    ctx: GameContext,
    player: Player,
    chargeType: number,
    productId: number,
    price: number
  ): { items: { base_id: number; num: number }[]; assets: { label: string; num: number }[] } {
    const got = deliverChargeProduct(ctx, player, chargeType, productId, price);
    /**
     * ★★ 发货后必须刷新福利相关面板。
     *
     *   这里**不能**因为某个分支提前 `return` 就跳过：
     *   实测「超值基金 / 月卡」（`chargeType === 8`）在充值面板点下去后
     *   界面完全不变（不显示剩余天数、不变"已购买"），
     *   因为模块级函数在基金分支 `return result` 了 —— 但**这个包装函数该做的事
     *   和分支无关**，现在改成无条件执行。
     */
    this.pushGiftOverview(ctx);
    this.pushCards(ctx);
    /** ★ 超值基金面板也要刷（买了 type=8 之后 30 天奖励列表要出来） */
    this.pushPremiumFunds(ctx);
    return got;
  }

  /** `noteChargeDay` 的内部别名（供充值流程调用） */
  markChargeDay(player: Player, now: number): void {
    noteChargeDay(player, now);
  }

  /* ==================== 成长基金（30112~30114） ==================== */

  /**
   * `S30112` → `R30112 {grade, fund_list[{fund_id, is_reach, is_reward}]}`
   *
   * `welfare_data#5`：`{id, level, type, price, award, text}`；
   * `welfare_data#6`：`type -> fund_id` 列表。
   * `is_reach` = 玩家等级是否达到 `level`。
   */
  private pushFunds(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const save = getSave(player);
    const lev = Number(player.row.lev), type = activeFundType(ctx, save);
    const product = ctx.world.deps.data.records<Row>('welfare_data', '6').find(row => Number(row.type) === type);
    const purchased = save.fundPurchased?.includes(Number(product?.id)) ?? false;
    const list: Row[] = [];
    for (const row of purchased ? fundRows(ctx, type) : []) {
      const id = Number(row.id);
      const st = save.funds[String(id)] ?? { isReach: 0, isReward: 0 };
      if (lev >= Number(row.level ?? 1)) st.isReach = 1;
      else st.isReach = 0;
      save.funds[String(id)] = st;
      list.push({ fund_id: id, is_reach: st.isReach, is_reward: st.isReward });
    }
    ctx.session.send(NProto.R30112, { grade: type, fund_list: list });
  }

  /**
   * `S30114 {fund_id}` → `R30114 {res,msg,fund_id,reward_all}`
   * 领取某个基金档位的奖励。`fund_id` 在 `welfare_data#5` 里就是 `id`。
   */
  private onClaimFund(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const fundId = Number(ctx.data.fund_id ?? 0);
    const save = getSave(player);
    const row = ctx.world.deps.data
      .records<Row>('welfare_data', '5')
      .find((r) => Number(r.id) === fundId);
    const fail = (msg: string): void => {
      ctx.session.send(NProto.R30114, { res: 0, msg, fund_id: fundId, reward_all: 0 });
    };
    if (!row) return fail('该档位不存在');
    const typeRow = ctx.world.deps.data.records<Row>('welfare_data', '6').find(r => Number(r.type) === Number(row.type));
    if (!save.fundPurchased?.includes(Number(typeRow?.id))) return fail('尚未购买该档成长基金');
    const st = save.funds[String(fundId)] ?? { isReach: 0, isReward: 0 };
    if (st.isReward === 1) return fail('该档位奖励已领取');
    if (Number(player.row.lev) < Number(row.level ?? 1)) return fail(`等级未达到 ${row.level}`);

    const got = row.award ? grantByDesc(player, row.award) : { items: [], assets: [] };
    st.isReward = 1;
    st.isReach = 1;
    save.funds[String(fundId)] = st;
    player.markDirty('welfare');
    markSystemDirty(player, 'welfare');

    /** 该基金类型是否全部领完（客户端据此提示"基金已自动进入下一档"） */
    const type = Number(row.type ?? 0);
    const siblings = fundRows(ctx, type);
    const allDone = siblings.every((r) => (save.funds[String(Number(r.id))]?.isReward ?? 0) === 1);
    ctx.session.send(NProto.R30114, { res: 1, msg: '', fund_id: fundId, reward_all: allDone ? 1 : 0 });
    pushGainPopup(ctx.session, got);
    this.pushFunds(ctx);
    ctx.world.log.info(`领取成长基金 rid=${player.rid} fund=${fundId} 道具${got.items.length}种/资源${got.assets.length}种`);
  }

  /* ==================== 超值基金（12303 / 12304） ==================== */

  /**
   * `S12303` → `R12303 {fund_list:[{id, term_id, day, reward_his}], buy_start_time, buy_end_time, status}`
   *
   * ## 这是什么
   *
   * **超值基金** = `charge_data.type=8` 的两个档（¥128 / ¥328），买一次得：
   * ① 一张月卡（`charge_fund_data#1.month_id`）
   * ② **30 天每日奖励**（`charge_fund_data#2`，540 行 = 2 fund × 9 term × 30 天）
   *
   * ⚠️ 和**成长基金**（`welfare_data#5`，`30112~30115`）是**完全不同的两套**，别混。
   *
   * ## 客户端怎么用（`FundsCtrl.sd12303Hdr`）
   *
   * ```js
   * if (2 == t.status) e.addAcivityBtn(premiumFund);          // 主城入口按钮
   * else if (s >= buy_start_time && s < buy_end_time && 0 != status) …else delAcivityBtn()
   * for (…配置的 2 个 fund…)
   *   for (var c = 0; c < i.length; c++) { var u = i[c]; if (u.id == h.id) { d = u; h.termNum = u.term_id; h.isShow = true } }
   *   var m = this.getAwardList(h.id, h.termNum);   // → charge_fund_data#2 按 fund_id + term_id
   * ```
   *
   * ★ **必须给出全部配置 fund 的条目**（哪怕没买）：
   *   配置是 2 个 fund，客户端 `for (var l in o)` 也循环 2 次；
   *   缺条目会让 `d` 为 `undefined` → `h.termNum = undefined` →
   *   `getAwardList(fundId, undefined)` 返回空 → 那个基金页签**整块空白**。
   *   （和月卡 `R30105` 必须补齐 2 张卡是同一类坑）
   *
   * 格子 `status`：`1` = 可领取 / `2` = 已领取 / `3` = 未解锁
   *   —— 见 `FundsAwardItem.dataChanged`（`2 != e.status` 才显示"可领取"）
   */
  private pushPremiumFunds(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const save = getSave(player);
    const now = ctx.world.now();
    const fundCfg = ctx.world.deps.data.records<Row>('charge_fund_data', '1');
    const awardRows = ctx.world.deps.data.records<Row>('charge_fund_data', '2');

    const fund_list = fundCfg
      .slice()
      .sort((a, b) => Number(a.fund_id) - Number(b.fund_id))
      .map((f) => {
        const fundId = Number(f.fund_id);
        const rec = save.premiumFunds[String(fundId)];
        const term = rec?.term ?? 0;
        const mine = awardRows
          .filter((r) => Number(r.fund_id) === fundId && Number(r.term_id) === term)
          .sort((a, b) => Number(a.day) - Number(b.day));
        const days = Number(f.day ?? 30);
        const unlocked = rec ? Math.min(days, Math.max(0, Math.floor((dayStartOf(now) - dayStartOf(rec.buyAt)) / DAY) + 1)) : 0;
        return {
          id: fundId,
          term_id: term,
          day: unlocked,
          active_time: rec?.buyAt ?? 0,
          expire_time: rec ? dayStartOf(rec.buyAt) + days * DAY : 0,
          fund_status: rec ? 1 : 0,
          /** 客户端靠这个数组标"已领取"（`n.id == s.fund_id` 时 push） */
          reward_his: mine
            .filter((r) => save.premiumGot.includes(Number(r.id)))
            .map((r) => ({ reward_id: Number(r.id) })),
        };
      });

    ctx.session.send(NProto.R12303, {
      fund_list,
      card_list: save.cards.filter(c => c.expire >= now).map(c => ({ id: c.cardId })),
      buy_start_time: 0,
      /** 远期，避免客户端判"已结束"把入口按钮删掉 */
      buy_end_time: dayStartOf(now) + 3650 * DAY,
      /**
       * `2` = 已购买（客户端直接显示入口、且不计时）。
       * 没买过时给 `1` + 周期内 → 客户端也 `addAcivityBtn`（能进面板看到 2 个基金档）。
       */
      status: save.premiumFunds && Object.keys(save.premiumFunds).length > 0 ? 2 : 1,
    });
  }

  /**
   * `S12304 {reward_id}` → `R12304 {res, msg, reward_id}` —— 领超值基金某天的奖励。
   *
   * `reward_id` 是 `charge_fund_data#2.id`（1~540）。
   * 校验：① 行存在 ② 该 fund 已购买 ③ 行属于玩家当前 term ④ 该行**尚未领取**
   * ⑤ 前置天数都已领（按顺序领，不能跳）
   */
  private onPremiumClaim(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const rowId = Number(ctx.data.reward_id ?? 0);
    const fail = (msg: string): void => {
      ctx.session.send(NProto.R12304, { res: 0, msg, reward_id: rowId });
    };
    const row = ctx.world.deps.data
      .records<Row>('charge_fund_data', '2')
      .find((r) => Number(r.id) === rowId);
    if (!row) return fail('奖励不存在');
    const fundId = Number(row.fund_id);
    const save = getSave(player);
    const rec = save.premiumFunds[String(fundId)];
    if (!rec) return fail('尚未购买该超值基金');
    const unlocked = Math.floor((dayStartOf(ctx.world.now()) - dayStartOf(rec.buyAt)) / DAY) + 1;
    if (Number(row.day) > unlocked) return fail(`第 ${row.day} 天奖励尚未解锁`);
    if (Number(row.term_id) !== rec.term) return fail('该奖励不属于当前档期');
    if (save.premiumGot.includes(rowId)) return fail('该奖励已领取');

    /** 顺序校验：同 fund+term 里 day 更小的行必须都领过 */
    const earlier = ctx.world.deps.data
      .records<Row>('charge_fund_data', '2')
      .filter(
        (r) =>
          Number(r.fund_id) === fundId &&
          Number(r.term_id) === rec.term &&
          Number(r.day) < Number(row.day)
      );
    const missing = earlier.filter((r) => !save.premiumGot.includes(Number(r.id)));
    if (missing.length > 0) return fail(`请先领取第 ${missing[0].day} 天的奖励`);

    const got = row.award ? grantByDesc(player, row.award) : { items: [], assets: [] };
    save.premiumGot.push(rowId);
    player.markDirty('welfare');
    markSystemDirty(player, 'welfare');

    ctx.session.send(NProto.R12304, { res: 1, msg: '', reward_id: rowId });
    pushGainPopup(ctx.session, got);
    /** 领完重推面板（客户端 `on12304` 自己也会用本地数据重渲染，这里是双保险） */
    this.pushPremiumFunds(ctx);
    ctx.world.log.info(
      `超值基金领取 rid=${player.rid} fund=${fundId} 第${row.day}天 行=${rowId} ` +
        `→ 道具${got.items.length}种/资源${got.assets.length}种`
    );
  }

  /* ==================== 成长 / 进阶礼包（30116~30119） ==================== */

  /**
   * ★★ **成长礼包列表**（`S30116` / `S30118` → `R30116` / `R30118`）
   * `{gift_list[{id, buy_times}], is_test, end_time}`
   *
   * ## 数据源是 `grow_gift_data#1`，**不是** `welfare_data#3`
   *
   * 我一开始接错了 —— 这两个面板用的是"活动礼包"体系：
   *
   * | 面板 skin | 列表 | 购买 | gift_id 形态 |
   * |---|---|---|---|
   * | `RechargeGrowUpGiftItemSkin` | `30116` | **`30117`** | **999800 / 999999 / 999998 …** |
   * | `RechargeGrowUpGiftNewItemSkin` | `30118` | **`30119`** | 同上（**同一批 gift_id**） |
   *
   * `grow_gift_data#1` 28 行 = **两组各 14 行**（`#1` 组 `opentime_max=2020-05-28` 已过期，
   * `#2` 组 `opentime_max=2030-01-01` 有效），两组给的是同一套档位。
   *
   * ## 客户端怎么筛（`getGrowGiftList(money)`）
   *
   * ```js
   * t >= o.show_price && r >= o.opentime_min && r <= o.opentime_max && e.push(o)
   * // t = roleInfo.money（累计充值），r = 开服时间
   * ```
   *
   * ⚠️ **`money` 是"累计充值"**，服务端原来**从来没加过**（见 `onCharge` 的修复），
   *    所以 `money=0` → 只有 `show_price=0` 的最低档能显示 → 面板看起来"什么都买不了"。
   *
   * 这里按 `gift_type` 分面板，并**只发未过期的组**（`opentime_max > now`）。
   */
  private pushGrowGifts(ctx: GameContext, giftType: number, cmd: number): void {
    const player = ctx.session.player;
    if (!player) return;
    const save = getSave(player);
    const now = ctx.world.now();
    const rows = ctx.world.deps.data
      .records<Row>('grow_gift_data', '1')
      .filter(
        (r) =>
          Number(r.gift_type) === giftType &&
          /** ★ 只发还没过期的组（老配置 2020-05-28 已过期） */
          Number(r.opentime_max ?? 0) > now
      )
      .sort((a, b) => Number(a.id) - Number(b.id));
    const list = rows.map((r) => {
      const id = Number(r.gift_id);
      return { id, buy_times: save.growGiftBought[String(id)] ?? 0 };
    });
    ctx.session.send(cmd, {
      gift_list: list,
      is_test: 0,
      /** 活动结束时间：给一个远期值，避免客户端判"已结束"直接关界面 */
      end_time: dayStartOf(now) + 365 * DAY,
    });
  }

  /**
   * `S30117` / `S30119` → `R30117` / `R30119` —— **成长礼包购买 / 领取**。
   *
   * ## 客户端调用（两个面板**都走这条**）
   *
   * ```js
   * // RechargeGrowUpGiftNewItem.onBtnClick（截图 4 那个面板）
   * if (0 == this.info.gift_id) send30119(this.info.gift_id);          // 免费档
   * else { if (0 == growUpGiftOpenStatus) return showTips("活动已结束");
   *        WelfareCtrl.gInst().send30119(this.info.gift_id) }          // ★ 付费档也走这里
   * ```
   *
   * 所以 **`gift_id` 就是 `grow_gift_data#1.gift_id`**（999xxx），一次请求即完成购买。
   *
   * ## 三条校验（都能从配置直接读，不用猜）
   *
   * | 字段 | 含义 |
   * |---|---|
   * | `price` | **累计充值门槛**（客户端显示"累计充值N元（money/N）可购买"） |
   * | `present_price` | **元宝价格**（客户端那个金钱图标 + 数字） |
   * | `purchase_time` | 限购次数（全部 = 1） |
   *
   * 回包字段按模型层读法给 `{res, msg, gift_id, buy_times}`。
   */
  private onGrowGiftBuy(ctx: GameContext, cmd: number): void {
    const player = ctx.session.player;
    if (!player) return;
    const giftId = Number(ctx.data.gift_id ?? 0);
    const save = getSave(player);
    const now = ctx.world.now();
    const fail = (msg: string): void => {
      ctx.session.send(cmd, { res: 0, msg, gift_id: giftId, buy_times: save.growGiftBought[String(giftId)] ?? 0 });
    };

    /**
     * 按 `gift_id` 找配置行。
     * ⚠️ 同一 `gift_id` 可能在**多个时间组**里各有 1 行 —— 取**未过期**的那行。
     */
    const rows = ctx.world.deps.data
      .records<Row>('grow_gift_data', '1')
      .filter((r) => Number(r.gift_id) === giftId);
    const row = rows.find((r) => Number(r.opentime_max ?? 0) > now) ?? rows[0];
    if (!row) return fail('该礼包不存在');

    /** ① 累计充值门槛（`money` = 玩家累计充值） */
    const needMoney = Number(row.price ?? 0);
    const money = getRes(player, RES_ATTR.money);
    if (money < needMoney) return fail(`累计充值需满 ${needMoney} 元（当前 ${money} 元）`);

    /** ② 限购 */
    const limit = Math.max(1, Number(row.purchase_time ?? 1));
    const bought = save.growGiftBought[String(giftId)] ?? 0;
    if (bought >= limit) return fail('该礼包已售完');

    /** ③ 元宝价格（`present_price`；0 = 免费档） */
    const price = Math.max(0, Number(row.present_price ?? 0));
    if (price > 0 && !costRes(player, RES_ATTR.gold, price)) {
      return fail(`元宝不足（需 ${price}）`);
    }

    const got = row.award ? grantByDesc(player, row.award) : { items: [], assets: [] };
    save.growGiftBought[String(giftId)] = bought + 1;
    player.markDirty('welfare');
    markSystemDirty(player, 'welfare');

    ctx.session.send(cmd, { res: 1, msg: '', gift_id: giftId, buy_times: bought + 1 });
    pushGainPopup(ctx.session, got);
    ctx.world.log.info(
      `购买成长礼包 rid=${player.rid} gift=${giftId} 累计充值门槛=${needMoney} 元宝=${price} ` +
        `→ 道具${got.items.length}种/资源${got.assets.length}种`
    );
  }
}

/* ================================================================== */
/* ★ 模块级实现（供 `recharge.ts` 直接 import）                          */
/* ================================================================== */

/**
 * ## 为什么这几个函数放在**模块级**而不是类方法里
 *
 * `recharge.ts` 需要调它们（充值发货 / 月卡 / 充值天数），于是形成
 * `recharge.ts` ⇄ `welfare.ts` 的循环 import。而 **`class` 声明不提升**：
 * 循环时 `WelfareModule` 可能还是未初始化状态，`recharge.ts` 里
 * `welfare.deliverChargeProduct` 就成了 `undefined` —— 实测报
 * `TypeError: welfare.deliverChargeProduct is not a function`。
 *
 * **函数声明会提升**，所以把实现放模块级、由 `recharge.ts`
 * `import { deliverChargeProduct } from './welfare.ts'` 就稳了。
 */

/**
 * 购买/续期月卡（`welfare_data#2`）。
 *
 * @param ownPopup 是否由本函数自己弹「恭喜获得」。
 *   默认 `true`（福利面板里点"购买"走这里）。
 *   走充值（`S12302`）时传 `false` —— 因为 `recharge.ts` 的 `onCharge`
 *   会用返回值拼**一个**总弹窗；否则会弹两次。
 * @returns 购买成功时返回本次实际发放的奖励；失败返回 `null`。
 */
export function buyCard(
  ctx: GameContext,
  player: Player,
  cardId: number,
  ownPopup = true
): { items: { base_id: number; num: number }[]; assets: { label: string; num: number }[] } | null {
  const row = ctx.world.deps.data
    .records<Row>('welfare_data', '2')
    .find((r) => Number(r.month_id) === cardId);
  if (!row) return null;
  const save = getSave(player);
  const now = ctx.world.now();
  rollover(ctx, player, save);
  /** 月卡固定 30 天 */
  const days = 30;
  const price = Number(row.price ?? 0);
  let card = save.cards.find((c) => c.cardId === cardId);
  if (!card) {
    card = { cardId, expire: 0, isAward: 0, charge: 0, buyTimes: 0 };
    save.cards.push(card);
  }
  /**
   * ★★ **单位纠正：把毫秒级的 `expire` 归一成秒。**
   *
   *   早期版本用 `Date.now()`（毫秒）建卡，脏数据留在存档里；
   *   而续期是 `Math.max(card.expire, now) + 30天` —— `Math.max` 会**保留那个巨大的毫秒值**，
   *   于是怎么加都还是错的（实测：`expire` 一路停在 1.99e7 这种小数字上，
   *   因为毫秒值被当成秒再加天数，混淆后完全失真）。
   *
   *   秒级时间戳到 2286 年才会超过 1e10，所以 `> 1e11` 必然是毫秒。
   */
  if (card.expire > 1e11) card.expire = Math.floor(card.expire / 1000);
  if (card.expire < now && dayKey(card.expire) < dayKey(now)) card.isAward = 0;
  /** 续期：未过期就在原到期时间上加，过期了从今天算 */
  card.expire = Math.max(card.expire, now) + days * DAY;
  card.buyTimes += 1;
  card.charge += price;
  card.chargeExpire = card.expire;
  // Extending an existing card must not re-open its already claimed daily reward.
  /** 本次实际发放的"立即奖励"（卡配置里 `immediately_award` 为空就是空的） */
  const got = row.immediately_award
    ? grantByDesc(player, row.immediately_award)
    : { items: [] as { base_id: number; num: number }[], assets: [] as { label: string; num: number }[] };
  if (ownPopup) pushGainPopup(ctx.session, got);
  player.markDirty('welfare');
  markSystemDirty(player, 'welfare');

  /**
   * ★★ **回 `R30106` —— 缺了它客户端不会把这张卡刷成"已购买"。**
   *
   * 客户端解析（模型层）：
   *
   * ```js
   * scmd30106andler = function(t){
   *   for (…card_list…) if (i.card_id == t.card_id) { i.buy_times = t.buy_times; i.expire = t.expire }
   *   this.scmd30105andler(this.scmd30105Data)   // ← 重算 UI：显示"剩余X天" + 领取按钮
   * }
   * ```
   *
   * 字段就是 `{res, msg, card_id, buy_times, expire}`（见 `data/protocol/recv.json` 的 `30106`）。
   *
   * > 为什么不能只靠 `R30105`：`R30105` 是**整表刷新**，只在客户端主动发 `S30105` 时
   * > 才有意义。买卡是走 `S12302`（充值）进来的，客户端 `on12302` 只做 `send12301()`
   * > （刷充值/VIP 面板），**根本不会重新拉月卡**。所以必须由服务端主动推这条。
   */
  ctx.session.send(NProto.R30106, {
    res: 1,
    msg: '',
    card_id: cardId,
    buy_times: card.buyTimes,
    expire: card.expire,
  });
  return got;
}

/** Native month-card UI sends ordinary recharge and says cumulative 30/98 yuan.
 * Progress uses new durable payments only, never a guessed legacy lifetime total.
 */
export function applyMonthCardCharge(ctx: GameContext, player: Player, amount: number, includedCardIds: number[] = []): void {
  const save = getSave(player), now = ctx.world.now();
  rollover(ctx, player, save);
  for (const row of ctx.world.deps.data.records<Row>('welfare_data', '2')) {
    const cardId = Number(row.month_id), threshold = Number(row.price);
    if (!Number.isSafeInteger(threshold) || threshold <= 0 || includedCardIds.includes(cardId)) continue;
    let card = save.cards.find(c => c.cardId === cardId);
    if (!card) {
      card = { cardId, expire: 0, isAward: 0, charge: 0, buyTimes: 0, chargeExpire: 0 };
      save.cards.push(card);
    }
    // Active cards already grant a full thirty days. Extra payments do not
    // silently purchase months; explicit premium fund purchases still renew.
    if (card.expire >= now) continue;
    if (card.buyTimes > 0 && card.chargeExpire !== card.expire) {
      card.charge = 0; card.chargeExpire = card.expire;
    } else if (card.buyTimes > 0 && card.charge >= threshold) card.charge = 0;
    card.charge = Math.min(threshold, Math.max(0, card.charge) + amount);
    if (card.charge >= threshold) {
      buyCard(ctx, player, cardId, false);
      card.charge = threshold;
    }
  }
  player.markDirty('welfare');
  markSystemDirty(player, 'welfare');
}

/** 记录"今天充值了"（累计充值天数奖励 `30104` 用）。同一天只记一次 */
export function noteChargeDay(player: Player, now: number): void {
  const save = getSave(player);
  const key = dayKey(now);
  if (save.chargeDays.includes(key)) return;
  save.chargeDays.push(key);
  player.markDirty('welfare');
  markSystemDirty(player, 'welfare');
}

/** `charge_data.type` → `welfare_data#3.gift_type` */
const GIFT_TYPE_OF_CHARGE: Record<number, number> = {
  1: 100, // 每日礼包
  2: 101, // 每周礼包
  3: 102, // 每月礼包
  9: 103, // 成长礼包
  32: 104, // 进阶特惠
};

/**
 * ★★ **充值成功后发货**（由 `recharge.ts` 的 `onCharge` 调用）。
 *
 * ## 为什么买礼包走这里而不是 `30109`
 *
 * 客户端 `RechargeCtrl.rechargeMoney(id)`：
 * ```js
 * rechargeMoney = function(t) {
 *   var e = PlatformMgr.gInst();
 *   e.isOutside() ? e.pay(t)                                   // 外部平台 → SDK 支付
 *                 : GmCtrl.gInst().send10110Msg("模拟后台充值 " + t)  // 内部 → GM 直充
 * }
 * ```
 * 内部环境**不跳外部**（正是用户要的效果），最终落回 `S12302 {type, reward_id}`。
 *
 * ## 数据怎么对上
 *
 * | 表 | 作用 |
 * |---|---|
 * | `charge_data#product` | 商品：`{id, price, gift, gold, name, type}` |
 * | `welfare_data#3` | 礼包**内容**：按 `gift_type` + `price` 匹配 |
 *
 * @returns 实际发到背包的奖励（`recharge.ts` 用它拼「恭喜获得」弹窗）
 */
export function deliverChargeProduct(
  ctx: GameContext,
  player: Player,
  chargeType: number,
  productId: number,
  price: number
): { items: { base_id: number; num: number }[]; assets: { label: string; num: number }[] } {
  if (chargeType === 34) return deliverSkinShopCharge(ctx, player, productId);
  const save = getSave(player);
  const result = {
    items: [] as { base_id: number; num: number }[],
    assets: [] as { label: string; num: number }[],
  };

  /**
   * ① **普通元宝充值**（`charge_data.type=0`，12 档）
   *
   * 这类商品**只有元宝**（`charge_data` 的 `gift` + `gold` 字段），没有额外道具，
   * 由 `recharge.ts` 的 `onCharge` 直接发元宝即可 —— 这里**直接返回空**。
   *
   * ⚠️ 别让它落到下面的「未知商品类型」警告分支：那是噪音，
   *    会让人以为「充了钱没发货」（实测日志里刷了一堆）。
   */
  if (chargeType === 0) return result;

  /** ② 月卡 / 超值基金（`charge_data.type=8`，`charge_fund_data#1` 有 `month_id`） */
  if (chargeType === 8) {
    const fundRow = ctx.world.deps.data
      .records<Row>('charge_fund_data', '1')
      .find((r) => Number(r.price) === price);
    const monthId = Number(fundRow?.month_id ?? 0);
    if (monthId > 0) {
      /**
       * ★ `ownPopup = false`：月卡的「立即奖励」交给 `onCharge` 合成**一个**总弹窗。
       *   否则 `onCharge` 还会再弹一个（元宝），玩家会连吃两个弹窗。
       *
       * ★★ 而且 `buyCard` **内部已经发了 `R30106`**（买卡成功的专用包），
       *    客户端靠它把该卡刷成"已购买 + 剩余X天"。这一步以前完全没有。
       */
      const cardGot = buyCard(ctx, player, monthId, false);
      if (cardGot) {
        result.items.push(...cardGot.items);
        result.assets.push(...cardGot.assets);
      }
      /**
       * ★★ **登记超值基金**（`charge_fund_data#1.fund_id`）—— 文档里一直标"没接"的那块。
       *
       * 买了 `charge_data.type=8` 才有 30 天每日奖励（`charge_fund_data#2`）。
       * 只开月卡不登记基金 → 玩家点主城「超值基金」进去是空的。
       */
      const fundId = Number(fundRow?.fund_id ?? 0);
      if (fundId > 0) {
        save.premiumFunds[String(fundId)] ??= { buyAt: ctx.world.now(), term: 0 };
        player.markDirty('welfare');
        markSystemDirty(player, 'welfare');
      }
      ctx.world.log.info(
        `充值发货: 超值基金 rid=${player.rid} product=${productId} ¥${price} → 月卡 ${monthId}` +
          `${fundId > 0 ? ` + 基金 ${fundId}（30 天每日奖励）` : ''}` +
          `（道具${cardGot?.items.length ?? 0}种/资源${cardGot?.assets.length ?? 0}种）`
      );
    } else {
      ctx.world.log.warn(`充值发货: 超值基金找不到月卡 month_id (price=${price})`);
    }
    return result;
  }

  /**
   * ③ **礼包抢购**（`charge_data.type=4`，23 档）
   *
   * 内容在 **`activity_gift_snap_up_data#2`**：
   * `{id, activity_id, name, gift_id, gift_type, old_price, price, purchase_time, lev, award}`
   * 按 `price` 匹配（与 `charge_data.price` 对应）。
   */
  if (chargeType === 4) {
    const row = ctx.world.deps.data
      .records<Row>('activity_gift_snap_up_data', '2')
      .find((r) => Number(r.price) === price);
    if (!row) {
      ctx.world.log.warn(`充值发货: 礼包抢购找不到内容 price=${price}（看 activity_gift_snap_up_data#2）`);
      return result;
    }
    const got = row.award ? grantByDesc(player, row.award) : { items: [], assets: [] };
    result.items.push(...got.items);
    result.assets.push(...got.assets);
    const gid = Number(row.gift_id ?? 0);
    if (gid > 0) save.giftBought[String(gid)] = (save.giftBought[String(gid)] ?? 0) + 1;
    player.markDirty('welfare');
    markSystemDirty(player, 'welfare');
    ctx.world.log.info(
      `充值发货: 礼包抢购 rid=${player.rid} product=${productId} gift=${gid} ¥${price} → 道具${got.items.length}种/资源${got.assets.length}种`
    );
    return result;
  }

  /**
   * ⑤ **限时礼包**（`charge_data.type=10` 五星养成礼 / `type=11` 级数礼包）
   *
   * 内容在 `charge_time_limit_gift_data#1`，用 **`charge_id` == `charge_data.id`** 直接对上：
   *
   * | charge type | 商品 | charge_time_limit 的 gift_id | 表里 type 列 |
   * |---|---|---|---|
   * | 10 | 五星~十星养成礼 | 1~6 | 1 |
   * | 11 | 18~150 级礼包 | 7~17 | 2 |
   */
  if (chargeType === 10 || chargeType === 11) {
    const row = ctx.world.deps.data
      .records<Row>('charge_time_limit_gift_data', '1')
      .find((r) => Number(r.charge_id) === productId);
    if (!row) {
      ctx.world.log.warn(`充值发货: 限时礼包找不到 charge_id=${productId}（看 charge_time_limit_gift_data#1）`);
      return result;
    }
    const got = row.award ? grantByDesc(player, row.award) : { items: [], assets: [] };
    result.items.push(...got.items);
    result.assets.push(...got.assets);
    ctx.world.log.info(
      `充值发货: 限时礼包 rid=${player.rid} charge_id=${productId} gift=${row.gift_id} ¥${price} → 道具${got.items.length}种/资源${got.assets.length}种`
    );
    return result;
  }

  /** ⑥ 成长基金（`charge_type=5`）—— 只解锁档位，奖励靠 `30114` 逐档领 */
  if (chargeType === 5) {
    validateFundPurchase(ctx, player, productId);
    const typeRow = ctx.world.deps.data
      .records<Row>('welfare_data', '6')
      .find((r) => Number(r.id) === productId);
    const ids = typeRow
      ? String(typeRow.fund_id ?? '')
          .split(',')
          .map((x) => Number(x.trim()))
          .filter((n) => n > 0)
      : [];
    for (const id of ids) save.funds[String(id)] ??= { isReach: 0, isReward: 0 };
    save.fundPurchased ??= [];
    save.fundPurchased.push(productId);
    player.markDirty('welfare');
    markSystemDirty(player, 'welfare');
    /** ★ 购买成功后推 `R30113`（客户端收到就重新拉 `30112`） */
    ctx.session.send(NProto.R30113, { res: 1, msg: '' });
    ctx.world.log.info(`充值发货: 成长基金 rid=${player.rid} product=${productId} ¥${price} 已解锁 ${ids.length} 档`);
    return result;
  }

  /** Ordinary welfare gifts use their exact product ID and current display cycle. */
  const giftType = GIFT_TYPE_OF_CHARGE[chargeType];
  if (giftType === undefined) {
    ctx.world.log.warn('充值发货: 未支持商品类型 ' + chargeType + ', product=' + productId);
    return result;
  }
  const rows = validateChargeGiftPurchase(ctx, player, chargeType, productId, price);
  for (const row of rows) {
    const got = row.award ? grantByDesc(player, row.award) : { items: [], assets: [] };
    result.items.push(...got.items);
    result.assets.push(...got.assets);
    const giftId = Number(row.gift_id);
    const counts = giftType === 103 || giftType === 104 ? save.growGiftBought : save.giftBought;
    const buyTimes = counts[String(giftId)] = (counts[String(giftId)] ?? 0) + 1;
    const cmd = giftType === 103 ? NProto.R30117 : giftType === 104 ? NProto.R30119 : NProto.R30109;
    ctx.session.send(cmd, { res: 1, msg: '', gift_id: giftId, buy_times: buyTimes });
  }
  player.markDirty('welfare');
  markSystemDirty(player, 'welfare');
  return result;
}
