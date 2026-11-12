import {validateMazeOrderPurchase, purchaseMazeOrder} from './mazeOrder.ts';
import {validateDuanOrderPurchase,purchaseDuanOrder} from './duanOrder.ts';
/** welfareState: extracted domain helpers; protocol registration stays in modules/welfare.ts. */
import { deliverSkinShopCharge, validateSkinShopCharge } from '../modules/activity/dsoSkin.ts';
import type { GameContext } from '../types.ts';
import { NProto } from '../../protocol/consts.ts';
import type { Player } from '../player.ts';
import { grantByDesc, parseDescriptors, pushGainPopup } from './rewards.ts';
import { markSystemDirty } from './systemSync.ts';
import { snapupWeekStart, snapupOfferRows, readSnapupState, assertSnapupSave } from './snapup.ts';
import { assertWelfareState } from './welfareValidation.ts';
import { validateLimitedGiftPurchase, deliverLimitedGift } from './limitedGifts.ts';
import { validateLuoyangGiftPurchase, deliverLuoyangGift } from './luoyangGifts.ts';
import {validateMarketPurchase,deliverMarketProduct} from './limitedMarkets.ts';
import {validateLimitedOfferPurchase,deliverLimitedOfferProduct} from './limitedOfferGifts.ts';
import {validateArtifactOfferPurchase,deliverArtifactOffer} from './artifactOffers.ts';
import {validateFashionJadePurchase,deliverFashionJadeOffer} from './fashionJadeOffers.ts';
import {validateShuTreasureGift,deliverShuTreasureGift} from './shuTreasureGift.ts';
import {validateChamberPurchase,deliverChamberProduct} from './jingzhouChamber.ts';


/* ------------------------- 天数工具 ------------------------- */

export const DAY = 86400;

/** 上海自然日零点，与机器所在时区无关。 */
export function dayStartOf(now: number): number {
  return Math.floor((now + 8 * 3600) / DAY) * DAY - 8 * 3600;
}

/** `YYYY-MM-DD` 形式的日期键 */
export function dayKey(now: number): string {
  return new Date((now + 8 * 3600) * 1000).toISOString().slice(0, 10);
}

/** 开服日（取配置 `server_open_day`，缺省用 2026-01-01） */
export function openDayStart(ctx: GameContext): number {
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
export function dayCycle(ctx: GameContext, now: number): number {
  const real = openDayIndex(ctx, now);
  /** 真实天数本身能命中（在 1~200 或 >=9001）就直接用 */
  if (real <= 200 || real >= 9001) return real;
  /** 落在空隙里（201~9000）→ 用长期档值，保证列表不空 */
  return LONG_TERM_CYCLE;
}

/** 距开服第几周 / 第几月（都是 1-based） */
export function weekCycle(ctx: GameContext, now: number): number {
  return Math.max(1, Math.floor((openDayIndex(ctx, now) - 1) / 7) + 1);
}
export function monthCycle(ctx: GameContext, now: number): number {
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

export interface WelfareSave {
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
  /** Personal snap-up quota week, Monday 00:00 UTC+8; unrelated gift counts retain their own periods. */
  snapupWeek?: number;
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

export function getSave(player: Player): WelfareSave {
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
export function rollover(ctx: GameContext, player: Player, save: WelfareSave): void {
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
  rollSnapupPeriod(ctx, player, save);
  player.markDirty('welfare');
}

/* ------------------------- 配置读取 ------------------------- */

export type Row = Record<string, unknown>;

export class WelfarePurchaseError extends Error {}

/** `welfare_data#1` 按 `sign_type` 取档位（已按 day 排序） */
export function signRows(ctx: GameContext, signType: number): Row[] {
  return ctx.world.deps.data
    .records<Row>('welfare_data', '1')
    .filter((r) => Number(r.sign_type) === signType)
    .sort((a, b) => Number(a.day) - Number(b.day));
}

/** 按 `cycle` 落在区间内筛（与客户端 `getSignInListByCycle` 同逻辑） */
export function byCycle(rows: Row[], cycle: number): Row[] {
  return rows.filter((r) => cycle >= Number(r.cycle_start ?? 1) && cycle <= Number(r.cycle_end ?? 9999));
}

/** `welfare_data#3` 礼包（按 `gift_type` + cycle + 等级，与客户端 `getGiftListByType` 一致） */
export function giftRows(ctx: GameContext, player: Player, giftType: number, cycle: number): Row[] {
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

export function rollGiftPeriods(ctx: GameContext, player: Player, save: WelfareSave): void {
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
  // The exact SKU remains ranked even if a damaged type would otherwise enter ordinary topups.
  if(productId===1302){validateDuanOrderPurchase(ctx,productId,quantity);if(chargeType!==17)throw new WelfarePurchaseError('段位战令商品类型异常');assertWelfareState(ctx,['wallet','bag','recharge']);return [];}
  const giftType = GIFT_TYPE_OF_CHARGE[chargeType];
  // Exact independent pass/gift SKUs do not authorize other products in the same type.
  const independent = chargeType === 20 && productId === 1303 || chargeType === 40 && productId === 1306 || chargeType === 38 && productId === 3804;
  if (giftType === undefined && ![0,4,5,7,8,10,11,12,14,15,16,18,19,21,22,23,34].includes(chargeType) && !independent)
    throw new WelfarePurchaseError('该充值商品尚未开放，暂不支持购买');
  assertWelfareState(ctx, ['wallet', 'bag', 'recharge']);
  if (chargeType === 38 && productId === 3804) {validateShuTreasureGift(ctx,productId,quantity); return [];}
  if (chargeType === 10 || chargeType === 11) {validateLimitedGiftPurchase(ctx, productId, quantity); return [];}
  if (chargeType === 22) {validateMazeOrderPurchase(ctx, productId, quantity); return [];}
  if (chargeType === 19) {validateLuoyangGiftPurchase(ctx, productId, quantity); return [];}
  if (chargeType === 12 || chargeType === 21) {validateMarketPurchase(ctx, productId, quantity); return [];}
  if (chargeType === 14) {validateLimitedOfferPurchase(ctx, productId, quantity); return [];}
  if (chargeType === 15) {validateArtifactOfferPurchase(ctx, productId, quantity); return [];}
  if (chargeType === 18 || chargeType === 23) {validateFashionJadePurchase(ctx, productId, quantity); return [];}
  if (chargeType === 16) {validateChamberPurchase(ctx, productId, quantity); return [];}
  if (chargeType === 4) return snapupPurchaseRows(ctx, player, productId, price, quantity);
  if (chargeType === 34) {
    try { validateSkinShopCharge(ctx, player, productId, quantity); }
    catch (error) { throw new WelfarePurchaseError(String((error as Error).message)); }
    return [];
  }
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

/** The original client selects the last matching open-day band, then its exact gift_id SKU. */
function snapupPurchaseRows(ctx: GameContext, player: Player, productId: number, price: number, quantity = 1): Row[] {
  const opened = Number(ctx.world.deps.config.openTime), now = ctx.world.now();
  if (!Number.isSafeInteger(opened) || opened <= 0) throw new WelfarePurchaseError('礼包抢购开服时间未配置');
  const rows = snapupOfferRows(ctx.world.deps.data, player.lev, opened, now)
    .filter(r => Number(r.gift_id) === productId && Number(r.price) === price);
  if (rows.length !== 1) throw new WelfarePurchaseError('礼包不存在或未达到开放条件');
  const row = rows[0], descriptors = parseDescriptors(row.award);
  if (!row.award || typeof row.award !== 'object' || Array.isArray(row.award) || !descriptors.length
    || descriptors.length !== Object.keys(row.award).length || descriptors.some(d => d.type !== 'gain' || d.label !== 'item'
      || !Number.isSafeInteger(d.base_id) || Number(d.base_id) <= 0 || !Number.isSafeInteger(d.num) || Number(d.num) <= 0))
    throw new WelfarePurchaseError('礼包奖励配置异常');
  try { readSnapupState(ctx); } catch (error) { throw new WelfarePurchaseError(String((error as Error).message)); }
  const save = getSave(player), week = snapupWeekStart(now);
  rollSnapupPeriod(ctx, player, save);
  if (save.snapupWeek! > week) throw new WelfarePurchaseError('服务器日期尚未到礼包购买周');
  const bought = save.giftBought[String(productId)] ?? 0, limit = Number(row.purchase_time);
  if (!Number.isSafeInteger(bought) || bought < 0 || !Number.isSafeInteger(limit) || limit <= 0
    || !Number.isSafeInteger(quantity) || quantity <= 0) throw new WelfarePurchaseError('礼包限购记录或配置异常');
  if (bought + quantity > limit) throw new WelfarePurchaseError('礼包已达本周购买上限');
  return rows;
}

/** Bind undated legacy counts on normal welfare observation; reset only known snap-up SKUs next week. */
function rollSnapupPeriod(ctx: GameContext, player: Player, save: WelfareSave): void {
  assertSnapupSave(save);
  const week = snapupWeekStart(ctx.world.now());
  if (save.snapupWeek !== undefined && (!Number.isSafeInteger(save.snapupWeek) || save.snapupWeek < 0 || snapupWeekStart(save.snapupWeek) !== save.snapupWeek))
    throw new WelfarePurchaseError('礼包购买周期存档异常');
  if (save.snapupWeek === undefined) { save.snapupWeek = week; player.markDirty('welfare'); }
  else if (save.snapupWeek < week) {
    for (const row of ctx.world.deps.data.records<Row>('activity_gift_snap_up_data', '2')) delete save.giftBought[String(row.gift_id)];
    save.snapupWeek = week; player.markDirty('welfare');
  }
}

/** `welfare_data#5` 成长基金档位 */
export function fundRows(ctx: GameContext, type: number): Row[] {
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

export function activeFundType(ctx: GameContext, save: WelfareSave): number {
  const types = ctx.world.deps.data.records<Row>('welfare_data', '6').map(row => Number(row.type)).filter(type => type > 0).sort((a, b) => a - b);
  return types.find(type => fundIdsOf(ctx, type).some(id => save.funds[String(id)]?.isReward !== 1)) ?? types.at(-1) ?? 1;
}

export function validateFundPurchase(ctx: GameContext, player: Player, productId: number): void {
  const save = getSave(player);
  const row = ctx.world.deps.data.records<Row>('welfare_data', '6').find(r => Number(r.id) === productId);
  if (!row || Number(row.type) !== activeFundType(ctx, save)) throw new WelfarePurchaseError('请先完成当前档成长基金');
  if (save.fundPurchased?.includes(productId)) throw new WelfarePurchaseError('该档成长基金已购买');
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
  player.afterCommit(()=>markSystemDirty(player,'newbieActivity'));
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
  if (productId === 1302) return purchaseDuanOrder(ctx);
  if (chargeType === 38 && productId === 3804) return deliverShuTreasureGift(ctx,productId);
  if (chargeType === 22) return purchaseMazeOrder(ctx);
  if (chargeType === 34) return deliverSkinShopCharge(ctx, player, productId);
  if (chargeType === 10 || chargeType === 11) return deliverLimitedGift(ctx, productId);
  if (chargeType === 19) return deliverLuoyangGift(ctx, productId);
  if (chargeType === 12 || chargeType === 21) return deliverMarketProduct(ctx, productId);
  if (chargeType === 14) return deliverLimitedOfferProduct(ctx, productId);
  if (chargeType === 15) return deliverArtifactOffer(ctx, productId);
  if (chargeType === 18 || chargeType === 23) return deliverFashionJadeOffer(ctx, productId);
  if (chargeType === 16) return deliverChamberProduct(ctx, productId);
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
   * 按原客户端开服档、等级和精确gift_id/price匹配，限购按个人北京时间周一重置。
   */
  if (chargeType === 4) {
    const row = snapupPurchaseRows(ctx, player, productId, price)[0];
    const got = row.award ? grantByDesc(player, row.award) : { items: [], assets: [] };
    result.items.push(...got.items);
    result.assets.push(...got.assets);
    const gid = Number(row.gift_id ?? 0);
    if (gid > 0) save.giftBought[String(gid)] = (save.giftBought[String(gid)] ?? 0) + 1;
    ctx.session.send(NProto.R19027, { activity_id: 5, shop_id: gid, num: save.giftBought[String(gid)] });
    player.markDirty('welfare');
    markSystemDirty(player, 'welfare');
    ctx.world.log.info(
      `充值发货: 礼包抢购 rid=${player.rid} product=${productId} gift=${gid} ¥${price} → 道具${got.items.length}种/资源${got.assets.length}种`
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
