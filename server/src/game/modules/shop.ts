/**
 * 商店 / 集市系统（协议段 121xx）。
 *
 *   12100 S{type}                    -> R{type, goods[{id,today_buy_count,...,check_cond}]}  商城列表
 *   12101 S{type,id,num,use_type}    -> R{type,id,num,today_buy_count,total_buy_count,week_buy_count,use_type}  购买
 *   12110 S{type}                    -> R{type, list[{pos,base_id,bind,num,lable,price,discount,is_buy}], refresh_*}  集市列表
 *   12111 S{type,pos}                -> R{res,code,type,pos}   购买集市商品
 *   12112 S{type}                    -> R{res,code}            刷新集市
 *
 * 商城类型与客户端 ShopConst.shopType 完全一致，商品来自配置表 shop_data 的 sheet "1"（266 条 / 16 个商店）:
 *   101 道具商城 301 远征 401 竞技 501 军团 601 召唤 701 隐藏 801 逐鹿 901 神器
 *   1001 段位 1101 时装 1201 剑门 1301 龙战 1401 战马 1501 云游 1601 军功 1701 冥沼
 * 价格来自 goods.today_buy_loss 的分档（{min_count,max_count,loss:<描述符>}），按今日已购次数选档。
 *
 * ★ 集市（12110，6 种: 1武将 2宝物 3魂石 4神兵 5锦囊 6混玉）的商品池**不在客户端配置里**
 *   （客户端只有 market.png 图集和 refresh_shop 的刷新消耗），原池子属于丢失的服务端数据。
 *   因此这里从 server/config.json 的 marketPool 读；留空时按 item_data 自动生成，
 *   保证集市有货可买，作者可以随时把它替换成真实数值。
 */
import type { GameContext, GameModule, ModuleRegistrar } from '../types.ts';
import { NProto } from '../../protocol/consts.ts';
import type { Player } from '../player.ts';
import { BagModule, StorageType } from './bag.ts';
import type { GameData } from '../../data/configLoader.ts';
import { costByDesc, canAfford, parseDescriptors, checkConds, pushGainPopup, grantByDesc } from '../services/rewards.ts';
import { addRes } from '../services/wallet.ts';
import { RES_ATTR } from '../services/attrs.ts';
import { pushRoleData } from './role.ts';
/** 客户端错误码推送（R12199/R17099，MIGRATE-3.1） */
import { ErrorCode, currencyShortCode } from '../../core/errorCode.ts';
import { sendError, sendCurrencyShort } from './error.ts';
import { assertShopState } from '../services/shopStateValidation.ts';

/** 集市类型（与客户端 ShopConst.refreshShopType 一致） */
export const RefreshShopType = {
  Hero: 1,
  Treasure: 2,
  Spirit: 3,
  Weapon: 4,
  Kit: 5,
  Hunyu: 6,
} as const;

const REFRESH_SHOP_NAMES: Record<number, string> = {
  1: '神秘集市',
  2: '魂石集市',
  3: '神兵集市',
  4: '锦囊集市',
  5: '锦囊集市',
  6: '混玉集市',
};

interface MarketItem {
  pos: number;
  base_id: number;
  bind: number;
  num: number;
  lable: string;
  price: number;
  discount: number;
  is_buy: number;
}

export interface ShopSave {
  /** 每日/每周重置的日期标记 */
  day: string;
  week: string;
  /** goodsId -> 已购次数 */
  buy: Record<string, { today: number; total: number; week: number }>;
  /** type -> 集市状态 */
  market: Record<
    string,
    {
      list: MarketItem[];
      refresh_used: number;
      free_used: number;
      last_refresh_ts: number;
      /** Next hourly free-credit recovery; zero while at the free-credit cap. */
      next_free_refresh_ts?: number;
      seed: number;
      /** ★ 该货架是用哪个版本的货源池生成的（版本变了要重 roll） */
      poolVersion?: number;
    }
  >;
  /**
   * ★★ 货源池版本号。
   *
   *   货架只在「空」或「刷新」时重 roll，所以**改了商品池之后老货架不会更新**
   *   （实测：修好 type↔group 映射后，面板里还是旧货）。
   *   改池子时把这个号 +1，进场时会自动把不匹配的货架重 roll 一遍。
   */
  poolVersion?: number;
}

/**
 * 货源池版本 —— **每次修改 `poolFromItemData` / `marketPool` 都必须 +1**。
 *
 * 货架存在玩家存档里（`market[type].list`），只在"空 / 玩家主动刷新 / 版本不符"时才重 roll
 * ⇒ **不升版本号，老玩家的货架上还是旧货** ✗
 * （实测：修好映射后第一个集市变了、后 5 个没变）
 *
 * ## 版本历史（2026-10-29 从 DSH 分支合流，直接对齐到 7）
 * - 1~3：早期尝试
 * - 4：修正「集市类型 ↔ 道具组」映射（原来魂石集市卖木剑、神兵集市卖进阶丹）
 * - **5**：★ **大杂烩分组（`group 1`/`2`）再按名字关键词过滤**（`NAME_FILTER`；后续版本8将武将限定group4）——
 *   修「**武将商城**卖 `新年对联 / 战令经验 / 解锁进阶奖励`」（用户实测截图）
 *   与「锦囊集市在卖时装自选箱 / 玉石自选箱 / 金质礼盒」
 * - **6**：**神兵集市（type 4）拿掉 `group 13`（神器）** ——
 *   用户实测「你这个**神兵里咋还有神器**」（截图里混着「芭蕉扇 360」，那是 group 13 的神器）。
 *   神器有独立的「神器宝阁 / 搜寻神器」，不该混进神兵集市
 * - **7**：★ **type 6 的池子从 `group 25`（玉石）改成 `group 38`（魂石）** ——
 *   用户实测「你这个**魂石给的不对，这里面都是玉石了**」
 */
// Version8 additionally excludes miscellaneous horse fragments from the hero shelf.
const MARKET_POOL_VERSION = 8;

const MARKET_TOTAL_REFRESH = 5;
const MARKET_FREE_PER_DAY = 1;
// 8827 interface observations confirm a 3599-second timer after recovery/consumption.
const MARKET_FREE_INTERVAL = 3600;

function dayKey(ts: number): string {
  return new Date((ts + 8 * 3600) * 1000).toISOString().slice(0, 10);
}
function weekKey(ts: number): string {
  const d = new Date((ts + 8 * 3600) * 1000);
  const onejan = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const week = Math.floor(((d.getTime() - onejan.getTime()) / 86400000 + onejan.getUTCDay()) / 7);
  return `${d.getUTCFullYear()}-W${week}`;
}

export function getShopSave(player: Player): ShopSave {
  assertShopState(player);
  return player.get<ShopSave>('shop', () => ({ day: '', week: '', buy: {}, market: {} }));
}

interface ShopRow {
  id?: number;
  base_id?: number;
  shop_type?: number;
  page_name?: string;
  sort?: number;
  label?: string;
  num?: number;
  bind?: number;
  lv_limit?: number;
  vip_limit?: number;
  limit?: number;
  total_limit?: number;
  week_limit?: number;
  conds?: unknown;
  today_buy_loss?: Record<string, { min_count?: number; max_count?: number; loss?: unknown; discount?: number }>;
}

export class ShopModule implements GameModule {
  readonly name = 'shop';

  register(reg: ModuleRegistrar): void {
    reg.on(NProto.S12100, (ctx) => this.onShopList(ctx));
    reg.on(NProto.S12101, (ctx) => this.onBuy(ctx));
    reg.on(NProto.S12110, (ctx) => this.onMarketList(ctx));
    reg.on(NProto.S12111, (ctx) => this.onMarketBuy(ctx));
    reg.on(NProto.S12112, (ctx) => this.onMarketRefresh(ctx));
  }

  /** 进场把所有商城 + 集市都推一遍（客户端进场本来也会连发 17 条） */
  onEnter(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const data = ctx.world.deps.data;
    const types = new Set<number>();
    for (const r of data.records<ShopRow>('shop_data', '1')) {
      if (r.shop_type !== undefined) types.add(Number(r.shop_type));
    }
    for (const t of types) this.replyShopList(ctx, t);
    for (const t of Object.values(RefreshShopType)) this.replyMarketList(ctx, t);
  }

  /* ------------------------- 商城 12100/12101 ------------------------- */

  private onShopList(ctx: GameContext): void {
    this.replyShopList(ctx, Number(ctx.data.type) || 101);
  }

  private replyShopList(ctx: GameContext, type: number): void {
    const player = ctx.session.player;
    if (!player) return;
    const save = this.rollover(ctx.world.now(), player);
    const rows = this.rowsOfType(ctx.world.deps.data, type);
    ctx.session.send(NProto.R12100, {
      type,
      goods: rows.map((r) => {
        const c = save.buy[String(r.id)] ?? { today: 0, total: 0, week: 0 };
        return {
          id: Number(r.id),
          today_buy_count: c.today,
          today_buy_count_max: Number(r.limit ?? 0),
          total_buy_count: c.total,
          total_buy_count_max: Number(r.total_limit ?? 0),
          week_buy_count: c.week,
          week_buy_count_max: Number(r.week_limit ?? 0),
          check_cond: this.checkCond(ctx, player, r) ? 1 : 0,
        };
      }),
    });
  }

  private onBuy(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const data = ctx.world.deps.data;
    const type = Number(ctx.data.type);
    const id = Number(ctx.data.id);
    const num = Number(ctx.data.num);
    const useType = Number(ctx.data.use_type) || 0;
    if (!Number.isSafeInteger(type) || type <= 0 || !Number.isSafeInteger(id) || id <= 0 ||
      !Number.isSafeInteger(num) || num < 1 || num > 32767) { sendError(ctx, 228); return; }
    const save = this.rollover(ctx.world.now(), player);

    const row = this.rowsOfType(data, type).find((r) => Number(r.id) === id);
    const reply = (msg?: string): void => {
      const c = getShopSave(player).buy[String(id)] ?? { today: 0, total: 0, week: 0 };
      if (msg) ctx.world.log.warn(`购买失败 rid=${player.rid} shop=${type} goods=${id}: ${msg}`);
      ctx.session.send(NProto.R12101, {
        type,
        id,
        num,
        today_buy_count: c.today,
        total_buy_count: c.total,
        week_buy_count: c.week,
        use_type: useType,
      });
    };

    if (!row) {
      sendError(ctx, ErrorCode.ITEM_MISSING); // 商品不存在: 弹「物品不存在」
      return reply('商品不存在');
    }
    if (!this.checkCond(ctx, player, row)) {
      /** 条件不满足: 区分等级/VIP 推对应文案，其它条件不弹（对齐 Python `_cond_error` 返回 0） */
      const code = this.condErrorCode(player, row);
      if (code > 0) sendError(ctx, code);
      return reply('不满足购买条件');
    }

    const c = save.buy[String(id)] ?? { today: 0, total: 0, week: 0 };
    const dayMax = Number(row.limit ?? 0);
    const totalMax = Number(row.total_limit ?? 0);
    const weekMax = Number(row.week_limit ?? 0);
    if (dayMax > 0 && c.today + num > dayMax) {
      sendError(ctx, ErrorCode.LIMIT_REACHED); // 弹「超出购买数量限制」
      return reply('超过每日限购');
    }
    if (weekMax > 0 && c.week + num > weekMax) {
      sendError(ctx, ErrorCode.LIMIT_REACHED);
      return reply('超过每周限购');
    }
    if (totalMax > 0 && c.total + num > totalMax) {
      sendError(ctx, ErrorCode.LIMIT_REACHED);
      return reply('超过总限购');
    }

    // 每一份取其实际累计购买档位，跨档批量购买不能全部按第一份价格结算。
    const loss: ReturnType<typeof parseDescriptors> = [];
    for (let i = 0; i < num; i++) {
      const tier = this.pickTier(row, c.today + i);
      if (!tier || tier.loss === undefined) { sendError(ctx, 228); return reply('商品价格配置缺失'); }
      // Validate the raw form before parsing; malformed rows must not become an empty/free price.
      const rawPrice = canAfford(player, tier.loss);
      if ((!rawPrice.ok && !rawPrice.lack) || parseDescriptors(tier.loss).some(d => d.type !== 'loss')) {
        sendError(ctx, 228); return reply('商品价格配置无效');
      }
      loss.push(...parseDescriptors(tier.loss));
    }
    {
      /**
       * ★ 先查「缺什么」推对应错误码（对齐 Python `_shortage_code`）：
       *   货币类按 label 弹「元宝不足/铜钱不足/…」，道具类（label='item'）弹「物品数量不足」。
       *   推送完照常回 R12101（计数不变），客户端不弹获得。
       */
      const afford = canAfford(player, loss);
      if (!afford.ok) {
        const lack = afford.lack;
        if (lack && lack.label !== 'item') sendCurrencyShort(ctx, lack.label);
        else sendError(ctx, ErrorCode.ITEM_SHORT);
        return reply('货币不足');
      }
    }

    const baseId = Number(row.base_id ?? 0);
    const give = Number(row.num ?? 1) * num;
    if (!Number.isSafeInteger(baseId) || baseId <= 0 || !Number.isSafeInteger(give) || give <= 0 ||
      !data.record('item_data', 'get_data', baseId)) { sendError(ctx, 228); return reply('商品配置无效'); }
    try {
      player.commitMutation(() => {
        if (!costByDesc(player, loss)) throw new Error('货币不足');
        grantByDesc(player, { type: 'gain', label: 'item', base_id: baseId, bind: Number(row.bind ?? 0), num: give });
        save.buy[String(id)] = { today: c.today + num, week: c.week + num, total: c.total + num };
        player.markDirty('shop');
      });
    } catch (error) {
      ctx.world.log.error(`商店购买保存失败 rid=${player.rid}: ${String(error)}`);
      sendError(ctx, 1001999); return reply('购买保存失败，请重试');
    }
    new BagModule().pushChange(ctx, StorageType.backpack);
    /** ★★ 「恭喜获得」弹窗 —— 买到了什么要让玩家看见（用户要求） */
    if (baseId > 0 && give > 0) pushGainPopup(ctx.session, { items: [], assets: [] }, [{ base_id: baseId, num: give }]);

    ctx.world.log.info(`购买成功 rid=${player.rid} ${row.page_name ?? type} goods=${id} 道具=${baseId}x${give}`);
    reply();
    pushRoleData(ctx.session);
  }

  /** today_buy_loss 分档: { "1": {min_count,max_count,loss,discount} } */
  private pickTier(row: ShopRow, todayCount: number): { loss?: unknown; discount?: number } | null {
    const tiers = row.today_buy_loss;
    if (!tiers || typeof tiers !== 'object') return null;
    for (const t of Object.values(tiers)) {
      const min = Number(t.min_count ?? 0);
      const max = Number(t.max_count ?? Number.MAX_SAFE_INTEGER);
      if (todayCount >= min && todayCount <= max) return t;
    }
    // 没匹配到就用最后一档
    const all = Object.values(tiers);
    return all.length > 0 ? all[all.length - 1] : null;
  }

  private rowsOfType(data: GameData, type: number): ShopRow[] {
    return data
      .records<ShopRow>('shop_data', '1')
      .filter((r) => Number(r.shop_type) === type)
      .sort((a, b) => Number(a.sort ?? 0) - Number(b.sort ?? 0));
  }

  private checkCond(ctx: GameContext, player: Player, row: ShopRow): boolean {
    const lvLimit = Number(row.lv_limit ?? 0);
    if (lvLimit > 0 && player.lev < lvLimit) return false;
    const vipLimit = Number(row.vip_limit ?? 0);
    if (vipLimit > 0 && player.row.vip_lev < vipLimit) return false;
    if (row.conds !== undefined && row.conds !== '' && row.conds !== null) {
      // Shop qualification is fail-closed: an unimplemented cross-server condition
      // must not turn a hidden shelf into a free purchase path.
      const r = checkConds(ctx, player, row.conds, { strict: true });
      if (!r.ok) return false;
    }
    return true;
  }

  /**
   * 条件不满足对应的客户端错误码（对齐 Python shop.py `_cond_error`）：
   * 只认 lev / vip_lev（等级不足 229 / VIP等级不足 1004001），其余条件返回 0（不弹）。
   */
  private condErrorCode(player: Player, row: ShopRow): number {
    const lvLimit = Number(row.lv_limit ?? 0);
    if (lvLimit > 0 && player.lev < lvLimit) return ErrorCode.LEVEL_SHORT;
    const vipLimit = Number(row.vip_limit ?? 0);
    if (vipLimit > 0 && player.row.vip_lev < vipLimit) return ErrorCode.VIP_SHORT;
    for (const d of parseDescriptors(row.conds)) {
      if (d.type !== 'cond') continue;
      if (d.label !== 'lev' && d.label !== 'vip_lev') continue;
      const need = Number(d.target_value ?? 0);
      if (!Number.isFinite(need)) continue;
      const cur = d.label === 'lev' ? player.lev : player.row.vip_lev;
      if (cur < need) return d.label === 'vip_lev' ? ErrorCode.VIP_SHORT : ErrorCode.LEVEL_SHORT;
    }
    return 0;
  }

  /* ------------------------- 集市 12110-12112 ------------------------- */

  private onMarketList(ctx: GameContext): void {
    const type = Number(ctx.data.type);
    if (!this.validMarketType(type)) { sendError(ctx, 228); return; }
    this.replyMarketList(ctx, type);
  }

  private validMarketType(type: number): boolean {
    return Number.isSafeInteger(type) && Object.values(RefreshShopType).some(value => value === type);
  }

  private replyMarketList(ctx: GameContext, type: number): void {
    const player = ctx.session.player;
    if (!player) return;
    const st = this.marketState(ctx, type);
    const free = this.freeStatus(st, ctx.world.now());
    const paidLimit = this.marketPaidLimit(ctx, type);
    ctx.session.send(NProto.R12110, {
      type,
      list: st.list,
      refresh_count_left: Math.max(0, paidLimit - st.refresh_used),
      total_refresh: paidLimit,
      free__count_left: Math.max(0, MARKET_FREE_PER_DAY - free.used),
      total_free_refresh: MARKET_FREE_PER_DAY,
      free_refresh_time: free.next ? Math.max(0, free.next - ctx.world.now()) : 0,
    });
  }

  private marketPaidLimit(ctx: GameContext, type: number): number {
    if (type !== RefreshShopType.Weapon && type !== RefreshShopType.Kit) return MARKET_TOTAL_REFRESH;
    const level = ctx.session.player!.row.vip_lev;
    const bonuses = ctx.world.deps.data.records<{ lev?: number; remark?: string }>('vip_data', '2')
      .filter(row => Number(row.lev) <= level).map(row => {
        const text = String(row.remark ?? '').replace(/<[^>]*>/g, '');
        return text.match(/神兵和锦囊集市每日可刷新次数\+(\d+)/)?.[1];
      }).filter(value => value !== undefined).map(Number);
    // The config states each VIP tier's total bonus, not a sum of all earlier tiers.
    return MARKET_TOTAL_REFRESH + Math.max(0, ...bonuses);
  }

  private freeStatus(st: ShopSave['market'][string], now: number): { used: number; next: number } {
    let used = Math.max(0, Math.min(MARKET_FREE_PER_DAY, st.free_used));
    let next = used ? Number(st.next_free_refresh_ts ?? 0) : 0;
    if (next > 0 && now >= next) {
      const recovered = Math.min(used, Math.floor((now - next) / MARKET_FREE_INTERVAL) + 1);
      used -= recovered;
      next = used ? next + recovered * MARKET_FREE_INTERVAL : 0;
    }
    return { used, next };
  }

  private marketState(ctx: GameContext, type: number): ShopSave['market'][string] {
    const player = ctx.session.player!;
    const save = this.rollover(ctx.world.now(), player);
    const key = String(type);
    let st = save.market[key];
    /**
     * ★ 货架需要 (重新)生成的条件：
     *   1. 还没生成过（空）
     *   2. **该类型的货架是用旧版本货源池生成的** —— 否则改了商品池，老货架会一直是旧货
     *      （★ 必须**按类型**记版本：用全局标记的话第一个类型重 roll 后就把标记更新了，
     *        后面的类型会被误判成"版本匹配"，实测就是这样只刷新了第一个集市）
     */
    const needRoll = !st || st.list.length === 0 || (st.poolVersion ?? 0) !== MARKET_POOL_VERSION;
    if (needRoll) {
      st = st ?? { list: [], refresh_used: 0, free_used: 0, last_refresh_ts: 0, seed: 0 };
      /** 换池子等于换了一批货：刷新次数、已购标记、种子全部重置 */
      st.refresh_used = 0;
      st.free_used = 0;
      st.next_free_refresh_ts = 0;
      st.seed = Math.floor(Math.random() * 100000);
      st.list = this.rollMarket(ctx, type, st.seed);
      st.poolVersion = MARKET_POOL_VERSION;
      save.market[key] = st;
      save.poolVersion = MARKET_POOL_VERSION;
      player.markDirty('shop');
    }
    if (st.next_free_refresh_ts === undefined) {
      // Old saves have no reliable recovery anchor; start one interval once, never on each query.
      st.next_free_refresh_ts = st.free_used > 0 ? ctx.world.now() + MARKET_FREE_INTERVAL : 0;
      player.markDirty('shop');
    }
    return st;
  }

  /**
   * 生成集市货架。
   * 优先用 config.json 的 marketPool（默认货架按作者截图整理，道具 id 都是真实的）；
   * 该类型没配置时退化成按 item_data 分组自动生成（排除神器 13/14，避免货架太稀有）。
   */
  private rollMarket(ctx: GameContext, type: number, seed: number): MarketItem[] {
    const data = ctx.world.deps.data;
    const pool = ctx.world.deps.config.marketPool[String(type)]?.length
      ? ctx.world.deps.config.marketPool[String(type)].map((e) => ({
          base_id: e.base_id,
          num: e.num,
          price: e.price,
          label: e.label,
          discount: e.discount,
        }))
      : this.poolFromItemData(data, type);
    if (pool.length === 0) return [];
    const out: MarketItem[] = [];
    let s = seed >>> 0;
    const rnd = (): number => {
      s ^= s << 13;
      s ^= s >>> 17;
      s ^= s << 5;
      return (s >>> 0) / 0xffffffff;
    };
    const SLOTS = 6;
    const picked = new Set<number>();
    for (let pos = 0; pos < SLOTS; pos++) {
      // 尽量不重复（池子比货架小时允许重复）
      let pick = pool[Math.floor(rnd() * pool.length) % pool.length];
      for (let guard = 0; guard < 8 && picked.has(pick.base_id) && picked.size < pool.length; guard++) {
        pick = pool[Math.floor(rnd() * pool.length) % pool.length];
      }
      picked.add(pick.base_id);
      out.push({
        pos,
        base_id: pick.base_id,
        bind: 1,
        num: pick.num,
        lable: pick.label ?? 'gold',
        price: pick.price,
        discount: pick.discount ?? 0,
        is_buy: 0,
      });
    }
    return out;
  }


  /**
   * ★★ 集市默认货源 —— **按集市类型选正确的道具组**。
   *
   * 原映射是错的（用 group 3 当"魂石"→ 实际是装备木剑/布衣；
   * 用 26/27/28 当"神兵"→ 实际是粉尘/红包/头像；用 29/30/31 当"锦囊"→ 实际有战马），
   * 所以「魂石集市」在卖木剑、「神兵集市」在卖进阶丹、「锦囊集市」在卖战马。
   *
   * 正确映射（依据 `item_data` 分组语义 + 客户端 `updateMoney` 的货币要求 + `refresh_shop` 成本）：
   *
   * | type | 集市 | 货币 | 应卖的道具组 |
   * |---|---|---|---|
   * | 1 | 武将集市 | 将魂 | **group 4 武将碎片**；group 1 的「随机战马碎片」不属于武将 |
   * | 2 | 宝物集市 | 游历值 | **group 24 时装 + group 25 玉石** |
   * | 3 | 魂石集市(Spirit) | 元宝 | **group 36 元魂（魂石）** |
   * | 4 | 神兵集市(Weapon) | 神器之魂 | **group 11 专属神兵**（★ **不含** group 13 神器）|
   * | 5 | 锦囊集市(Kit) | 兵法 | **group 5 锦囊** + group 2 里名字带「锦囊」的 |
   * | 6 | 魂石集市(hy) | 碎玉 | **group 38 魂石**（★ 原来误写成 group 25 玉石）|
   *
   * ⚠️ **改这张表就必须把 `MARKET_POOL_VERSION` +1**，否则老玩家的货架不会重 roll ✗
   */
  private poolFromItemData(data: GameData, type: number): { base_id: number; num: number; price: number; label?: string }[] {
    const GROUPS: Record<number, number[]> = {
      1: [4], // 武将碎片按专用分组识别，不能仅凭名称含有「碎片」
      2: [24, 25], // 时装 + 玉石
      3: [36], // 元魂 / 神魂（枚举名就是 Spirit = 魂石）
      /**
       * ★ 2026-10-29 合流 DSH 分支：**只放专属神兵**（group 11，66 件全是「XXX(专属)」）。
       * 原来写 `[11, 13]` 把 **group 13（神器）** 也塞进来了 ⇒
       * 用户实测「你这个**神兵里咋还有神器**」（截图里混着「芭蕉扇 360」）✗
       * 神器有独立的「神器宝阁 / 搜寻神器」，不该混进神兵集市 ✓
       */
      4: [11], // ★ 专属神兵（**不含** 13 神器）
      /** 锦囊 + 锦囊自选箱（自选箱再按"锦囊"过滤） */
      5: [5, 2],
      /**
       * ★★★ 6 = **魂石集市**（客户端第 4 个页签 → `refreshShopType.hunyu`）。
       *
       * 池子必须是**魂石**（`hero_rune_data#5` 的 220 个 `soul_id`，在 `item_data` 里是
       * **`group 38`**：玄·璞石(1级)…）。
       * 原来写的是 `[25]`（**玉石**）⇒ 用户截图实测「魂石给的不对，这里面都是玉石了」✗
       */
      6: [38], // 魂石（group 38；**不是** 25 玉石）
    };
    /**
     * ★★★ **大杂烩分组必须再按"名字关键词"过滤**（2026-10-29 从 DSH 分支合流）。
     *
     * ## 用户实测（截图：武将商城）
     * 「武将商城」在卖：`庞统碎片 / 解锁进阶奖励 / **新年对联** / **战令经验** / 乐进碎片 / 吕蒙碎片`
     * —— 只有"碎片"是武将商城的货，`解锁进阶奖励 / 新年对联 / 战令经验` 都是**消耗品** ✗
     *
     * ## 根因
     * `GROUPS[1] = [4, 1]` 里 **`group 1` 是个大杂烩**（消耗品：对联、战令经验、礼盒…上千个），
     * 原来把**整组**塞进武将商城 ⇒ 货架上混进一堆跟"武将"无关的东西 ✗
     * （`group 2` 同理：自选箱 / 礼盒 —— 会造成「锦囊集市在卖时装自选箱 / 玉石自选箱 / 金质礼盒」）
     *
     * ## 规则
     * 只对**大杂烩分组**（`1` / `2`）施加名字过滤；专用分组
     * （`4` 碎片 / `5` 锦囊 / `11` 神兵 / `24` 时装 / `25` 玉石 / `36`·`38` 魂石）
     * **不用过滤** ✓
     */
    const NAME_FILTER: Record<number, string[]> = {
      5: ['锦囊'], // 锦囊集市：大杂烩里只收"…锦囊…"的箱子
    };
    /** 每种集市的结算货币（与 `refresh_shop` 一致；客户端按 `lable` 画金额图标） */
    const LABEL: Record<number, string> = {
      1: 'hero_soul',
      2: 'explore',
      3: 'gold',
      4: 'artifact_soul',
      5: 'strategy',
      6: 'crushed_stone',
    };
    const out: { base_id: number; num: number; price: number; label?: string }[] = [];
    const want = new Set(GROUPS[type] ?? [4]);
    const label = LABEL[type] ?? 'gold';
    const keywords = NAME_FILTER[type];
    for (const [idStr, row] of Object.entries(data.sheet<Record<string, unknown>>('item_data', 'get_data'))) {
      const r = row as { group?: unknown; color?: unknown; overlap?: unknown; use_type?: unknown; name?: unknown };
      const g = Number(r.group ?? -1);
      if (!want.has(g)) continue;
      /** ★★ 大杂烩分组（1/2）再按名字关键词过滤，避免"武将商城卖新年对联/战令经验" */
      if (keywords && (g === 1 || g === 2)) {
        const nm = String(r.name ?? '');
        if (!keywords.some((k) => nm.includes(k))) continue;
      }
      const baseId = Number(idStr);
      if (!Number.isFinite(baseId)) continue;
      const color = Math.min(5, Math.max(1, Number(r.color ?? 1)));
      const overlap = Number(r.overlap ?? 1);
      /** 碎片类（overlap 大）给 5~100 个；整件（overlap=1）给 1 个 */
      const num = overlap > 100 ? (g === 4 ? 100 : 5) : 1;
      /** 价格按品质阶梯（color² × 基数） */
      const price = color * color * (g === 4 ? 60 : 40);
      out.push({ base_id: baseId, num, price, label });
      if (out.length >= 300) break;
    }
    return out;
  }

  private onMarketBuy(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const type = Number(ctx.data.type), pos = Number(ctx.data.pos);
    const reply = (res: number, code = 0) => ctx.session.send(NProto.R12111, { res, code, type, pos });
    if (!this.validMarketType(type) || !Number.isSafeInteger(pos) || pos < 0 || pos >= 6) {
      reply(0, 228); return;
    }
    const st = this.marketState(ctx, type);
    const item = st.list.find((i) => i.pos === pos);
    if (!item || item.is_buy !== 0) {
      /** 商品不存在/已被买走: 客户端 on12111 拿 code 查 error_code_data 弹文案（原 code:0 显示「未知错误」） */
      ctx.session.send(NProto.R12111, { res: 0, code: ErrorCode.ITEM_MISSING, type, pos });
      return;
    }
    if (!Number.isSafeInteger(item.price) || item.price < 0 || !Number.isSafeInteger(item.num) || item.num <= 0 ||
      !ctx.world.deps.data.record('item_data', 'get_data', item.base_id)) { reply(0, 228); return; }
    const loss = [{ type: 'loss', label: item.lable, num: item.price }];
    if (!canAfford(player, loss).ok) {
      /** 货币不足: 按货币 label 回「XX不足」码（对齐 Python market_buy） */
      const code = currencyShortCode(item.lable || 'gold', ctx.world.deps.data);
      ctx.session.send(NProto.R12111, { res: 0, code, type, pos });
      ctx.world.log.info(`集市购买失败(货币不足) rid=${player.rid} type=${type} pos=${pos}`);
      return;
    }
    try {
      player.commitMutation(() => {
        if (!costByDesc(player, loss)) throw new Error('集市货币不足');
        grantByDesc(player, { type: 'gain', label: 'item', base_id: item.base_id, num: item.num, bind: item.bind ?? 1 });
        item.is_buy = 1;
        player.markDirty('shop');
      });
    } catch (error) {
      ctx.world.log.error(`集市购买保存失败 rid=${player.rid}: ${String(error)}`);
      reply(0, 1001999); return;
    }
    new BagModule().pushChange(ctx, StorageType.backpack);
    /** ★★ 「恭喜获得」弹窗 —— 集市买到的东西也要弹（用户要求） */
    pushGainPopup(ctx.session, { items: [], assets: [] }, [{ base_id: item.base_id, num: item.num }]);
    ctx.session.send(NProto.R12111, { res: 1, code: 0, type, pos });
    this.replyMarketList(ctx, type);
    pushRoleData(ctx.session);
    ctx.world.log.info(`集市购买 rid=${player.rid} ${REFRESH_SHOP_NAMES[type] ?? type} 道具=${item.base_id}x${item.num}`);
  }

  private onMarketRefresh(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const type = Number(ctx.data.type);
    if (!this.validMarketType(type)) { ctx.session.send(NProto.R12112, { res: 0, code: 228 }); return; }
    const save = this.rollover(ctx.world.now(), player);
    const st = this.marketState(ctx, type);

    const recovered = this.freeStatus(st, ctx.world.now());
    const free = recovered.used < MARKET_FREE_PER_DAY;
    let cost: unknown = '';
    if (!free) {
      if (st.refresh_used >= this.marketPaidLimit(ctx, type)) {
        /** 刷新次数用完: 客户端 on12112 弹「次数不足」（对齐 Python，原 code:1 会显示「操作成功」） */
        ctx.session.send(NProto.R12112, { res: 0, code: ErrorCode.COUNT_SHORT });
        return;
      }
      // Only the matching shop_type can supply the price; missing config is not another market's price.
      cost = this.refreshCost(ctx.world.deps.data, type);
      if (cost === undefined) { ctx.session.send(NProto.R12112, { res: 0, code: 228 }); return; }
      /** 先查缺什么，失败回包的 code 带「XX不足」错误码（原 code:2 客户端查不到文案） */
      const afford = canAfford(player, cost);
      if (!afford.ok) {
        const lack = afford.lack;
        const code =
          lack && lack.label !== 'item'
            ? currencyShortCode(lack.label, ctx.world.deps.data)
            : ErrorCode.ITEM_SHORT;
        ctx.session.send(NProto.R12112, { res: 0, code });
        return;
      }
    }
    try {
      player.commitMutation(() => {
        if (!free && !costByDesc(player, cost)) throw new Error('刷新货币不足');
        st.free_used = recovered.used + (free ? 1 : 0);
        st.next_free_refresh_ts = recovered.next || (st.free_used > 0 ? ctx.world.now() + MARKET_FREE_INTERVAL : 0);
        if (!free) st.refresh_used += 1;
        st.seed = Math.floor(Math.random() * 1000000);
        st.list = this.rollMarket(ctx, type, st.seed);
        st.last_refresh_ts = ctx.world.now();
        save.market[String(type)] = st;
        player.markDirty('shop');
      });
    } catch (error) {
      ctx.world.log.error(`集市刷新保存失败 rid=${player.rid}: ${String(error)}`);
      ctx.session.send(NProto.R12112, { res: 0, code: 1001999 }); return;
    }
    ctx.session.send(NProto.R12112, { res: 1, code: 0 });
    this.replyMarketList(ctx, type);
    pushRoleData(ctx.session);
    ctx.world.log.info(`刷新集市 rid=${player.rid} ${REFRESH_SHOP_NAMES[type] ?? type}`);
  }

  private refreshCost(data: GameData, type: number): unknown {
    const rows = data.sheet<Record<string, unknown>>('shop_data', 'refresh_shop');
    const row = Object.values(rows).find(row => Number(row.shop_type) === type);
    const loss1 = (row as { refresh_loss_1?: unknown } | undefined)?.refresh_loss_1;
    if (loss1 && loss1 !== '') return loss1;
    return undefined;
  }

  /* ------------------------- 每日/每周重置 ------------------------- */

  private rollover(now: number, player: Player): ShopSave {
    const save = getShopSave(player);
    const d = dayKey(now);
    const w = weekKey(now);
    if (save.day !== d) {
      save.day = d;
      for (const k of Object.keys(save.buy)) save.buy[k].today = 0;
      for (const st of Object.values(save.market)) { st.free_used = 0; st.refresh_used = 0; st.next_free_refresh_ts = 0; }
      player.markDirty('shop');
    }
    if (save.week !== w) {
      save.week = w;
      for (const k of Object.keys(save.buy)) save.buy[k].week = 0;
      player.markDirty('shop');
    }
    return save;
  }
}

export { RES_ATTR };
