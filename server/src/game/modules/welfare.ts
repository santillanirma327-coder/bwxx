// Domain helpers live in welfareState; these re-exports preserve existing callers.
import {
  DAY,
  dayStartOf,
  dayKey,
  openDayStart,
  dayCycle,
  weekCycle,
  monthCycle,
  type WelfareSave,
  getSave,
  rollover,
  type Row,
  signRows,
  byCycle,
  giftRows,
  rollGiftPeriods,
  fundRows,
  activeFundType,
  buyCard,
  noteChargeDay,
  deliverChargeProduct,
} from '../services/welfareState.ts';
export {
  WelfarePurchaseError,
  validateChargeGiftPurchase,
  validateFundPurchase,
  buyCard,
  applyMonthCardCharge,
  noteChargeDay,
  deliverChargeProduct,
} from '../services/welfareState.ts';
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
import { snapupPanel } from '../services/snapup.ts';
import { assertWelfareState, assertEconomicRewardState, WelfareStateError } from '../services/welfareValidation.ts';
import { previewPlayer } from '../services/previewPlayer.ts';

/* ------------------------- 模块 ------------------------- */

class WelfareRejection extends Error {
  readonly cmd: number;
  readonly payload: Record<string, unknown>;
  constructor(cmd: number, payload: Record<string, unknown>) { super('Welfare request rejected'); this.cmd = cmd; this.payload = payload; }
}

export class WelfareModule implements GameModule {
  readonly name = 'welfare';

  private settle(ctx: GameContext, action: (ctx: GameContext) => void, readOnly = false): void {
    const player = ctx.session.player;
    if (!player) return;
    const session = Object.create(ctx.session);
    session.send = (cmd: number, data: Record<string, unknown>) => {
      const payload = structuredClone(data);
      if (cmd === ctx.cmd && payload.res === 0) throw new WelfareRejection(cmd, payload);
      player.afterCommit(() => ctx.session.send(cmd, payload));
    };
    try {
      const dependencies: ('wallet' | 'bag' | 'recharge')[] = [];
      if (readOnly) {
        if (ctx.cmd === 30108) dependencies.push('wallet', 'recharge');
        else if ([30116, 30118].includes(ctx.cmd)) dependencies.push('wallet');
      } else if ([30102, 30103, 30104, 30107, 30114, 30115, 30117, 30119, 12304].includes(ctx.cmd)) {
        dependencies.push('wallet', 'bag');
        if ([30104, 30115].includes(ctx.cmd)) dependencies.push('recharge');
      }
      assertWelfareState(ctx, dependencies);
      if (readOnly) {
        session.player = previewPlayer(player);
        session.send = (cmd: number, payload: Record<string, unknown>) => ctx.session.send(cmd, payload);
        action({ ...ctx, session, reply: session.send });
        return;
      }
      player.commitMutation(() => {
        const balances = { ...player.peek<{res: Record<string, number>}>('wallet')?.res };
        action({ ...ctx, session });
        if (dependencies.includes('wallet')) assertEconomicRewardState(ctx, balances);
        player.markDirty('welfare');
        player.afterCommit(() => pushRoleData(ctx.session));
      });
    } catch (error) {
      if (error instanceof WelfareRejection) { ctx.session.send(error.cmd, error.payload); return; }
      ctx.world.log.error(`福利结算保存失败: ${String(error)}`);
      if (error instanceof WelfareStateError) {
        const closed: Record<number, Record<string, unknown>> = {
          30101: {cont_cycle: 1, cont_days: 0, is_cont_award: 1, is_sign: 1, acc_cycle: 1, acc_days: 0, charge_time: 0, is_crg_award: 1},
          30105: {card_list: []},
          30108: {is_reward: 1, week_cycle: 0, month_cycle: 0, week_rtime: 0, month_rtime: 0, gift_list: [], day_cycle: 0, day_package_id: 0, day_pkg_price: 0, day_pkg_old_price: 0, advance_cycle: 0, advance_rtime: 0},
          30112: {grade: 1, fund_list: []}, 30116: {gift_list: [], is_test: 0, end_time: 0}, 30118: {gift_list: []},
          12303: {fund_list: [], card_list: [], buy_start_time: 0, buy_end_time: 0, status: 0},
        };
        if (closed[ctx.cmd]) { ctx.session.send(ctx.cmd, closed[ctx.cmd]); return; }
      }
      if ([30102, 30103, 30104, 30107, 30114, 30115, 30117, 30119, 12304].includes(ctx.cmd))
        ctx.session.send(ctx.cmd, { res: 0, msg: error instanceof WelfareStateError ? error.message : '领奖保存失败，请重试', card_id: Number(ctx.data.card_id ?? 0),
          fund_id: Number(ctx.data.fund_id ?? 0), reward_id: Number(ctx.data.reward_id ?? 0),
          gift_id: Number(ctx.data.gift_id ?? 0), reward_all: 0, buy_times: 0 });
    }
  }

  register(reg: ModuleRegistrar): void {
    const base = reg;
    base.on(NProto.S19026, ctx => {
      if (!ctx.session.player) return;
      const id = Number.isSafeInteger(ctx.data.activity_id) ? Number(ctx.data.activity_id) : 0;
      try { ctx.session.send(NProto.R19026, snapupPanel(ctx, id)); }
      catch (error) { ctx.world.log.error('礼包抢购查询失败: ' + String(error)); ctx.session.send(NProto.R19026, { activity_id: id, start_time: 0, end_time: 0, buy_list: [] }); }
    });
    const queries = new Set([30101, 30105, 30108, 30112, 30116, 30118, 12303]);
    reg = { on: (cmd, handler) => base.on(cmd, ctx => this.settle(ctx, handler, queries.has(cmd))) };
    registerSystemPush('welfare', (session) => {
      const ctx = qctx(session);
      this.settle(ctx, tx => { this.pushSignIn(tx); this.pushCards(tx); }, true);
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
    this.settle(ctx, tx => {
      rollGiftPeriods(tx, player, getSave(player));
      this.pushSignIn(tx); this.pushCards(tx);
    });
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
