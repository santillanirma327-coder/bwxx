/**
 * ★★★ 「朔月观星」（`Sygx` / `MidAutumnActivityCtrl` 的 `_sygxInfo`）—— 面板 + 抽卡 + 观星商城。
 *
 * 用户截图右上角那个「观星商城」入口就是本模块的 `19432` / `19433`。
 *
 * ============================================================================
 * 一、协议号段是怎么定位的（★ 交付项 1）
 * ============================================================================
 *
 * ⚠️ 客户端全文**没有**「朔月观星 / 观星商城」这两个字符串（`main.min_e2686cb9.js` 里 0 命中；
 * 名字只出现在**配置**里：`8e5cdc0e.json`(=hero_sbk_draw_data) / `f339cd38.json`(=activity_data) /
 * `592d0b73.json`(=client_data) / `e91e40a0.json`(=item_data，观星积分 desc) / `27bf01bb.json`(=任务表)）。
 * 所以只能靠**配置表名 + 拼音缩写 `sygx`** 反查（这个项目里 UI 类名/变量名大量用拼音缩写：
 * `SygxAwardInfoUi` / `SygxShopMainUi` / `SygxShopUi`，`main.min:4650999/4649031/4651012`）：
 *
 *   1. `:3448459` 的 `getKitRecruitShopList(t, e)`：`e == 2` ⇒ `gConfData("hero_sbk_draw_data_json","6")`
 *      并且把 `actId` 取成 **`MidAutumnActivityCtrl.gInst()._sygxInfo.uId`**（`:3448509`）
 *      ⇒ **`_sygxInfo` 就是朔月观星的本期信息**，`[6]` 就是观星商城。
 *   2. `:994000/995138` 的 `MidAutumnActivityCtrl.on19430` 里赋值 `this._sygxInfo = i`（字段
 *      `activity_id/start_time/end_time/left_free_times/next_free_time/status/unique_id/entrance/
 *      remain_gold_draw_num/all_gold_draw_num`）⇒ **`19430` = 朔月观星面板**。
 *   3. 同一段里 `sd19431/on19431`（`{times}`，回包 `left_free_times/next_free_time/item_list/
 *      remain_gold_draw_num`）⇒ **`19431` = 观星（抽卡）**；
 *      `sd19432/on19432` → `scmd19432Handler`（回包 `end_time/status/buy_list[{shop_id,num}]`）与
 *      `sd19433/on19433`（`{shop_id,num}`）⇒ **`19432`/`19433` = 观星商城**。
 *   4. 交叉验证：`server/src/protocol/consts.ts:828-831 / 1881-1884` 有 `R19430..R19433`、
 *      `S19430..S19433`；`server/data/protocol/{send,recv}.json` 字段齐全（见 §二）。
 *   5. 触发点：进页签时客户端自己发 —— `:3213892` 的活动页签分发里
 *      `5701 == t ? MidAutumnActivityCtrl.gInst().sd19430(t)`（**5701 = activity_data 里朔月观星的 activity_id**），
 *      以及 `SygxKitUI.onShow` 的 `2 == this.recType && this.m_curCtrl.sd19430(this.type)`（`:4538129`）。
 *
 * ⚠️ 本模块**不实现** `19055/19056/19058/19059`（那是**东汉秘宝**的抽卡与商城，
 *   和数据表 `activity_east_han_data` 配对，`getKitRecruitShopList(e==1)` `:3448459`；
 *   朔月观星只是复用了同一个 UI 组件，事件名 `SCMD_19055` 是共享的常量名，不是号段）。
 *
 * ============================================================================
 * 二、本次实现的协议（逐字段来自 `server/data/protocol/{send,recv}.json`）
 * ============================================================================
 *
 * | 方向 | 命令 | 字段 | 客户端消费点 |
 * |---|---|---|---|
 * | C→S | `S19430 {activity_id}` | — | `sd19430` `:996010`（页签分发 `:3213892`：`5701==t`） |
 * | S→C | `R19430` | `activity_id,start_time,end_time,left_free_times,next_free_time,remain_gold_draw_num,all_gold_draw_num,status,unique_id,entrance` | `on19430` `:995138` → `_sygxInfo`（`uId`=`unique_id` 是商城查配置的 key） |
 * | C→S | `S19431 {times}` | `times` = 1 / 10 | `sd19431` `:995567`（免费/付费按钮都走它） |
 * | S→C | `R19431` | `res,msg,times,left_free_times,next_free_time,item_list[{base_id}],remain_gold_draw_num` | `on19431` `:995717`（`res!=1` 弹 `msg`；否则回写 `lFTimes/nFTime/rgNum`） |
 * | C→S | `S19432 {}` 空包 | — | `sd19432` `:996010`（打开观星商城时发） |
 * | S→C | `R19432` | `end_time,status,buy_list[{shop_id,num}]` | `scmd19432Handler` `:3453108`（存起来给商城界面算"已购/剩余"） |
 * | C→S | `S19433 {shop_id,num}` | 兑换 | `sd19433` `:996100`（商城 `clickBuy`） |
 * | S→C | `R19433` | `res,msg,shop_id,num` | `scmd19433Handler` `:3453215`（把 `num` 写回 `buy_list` 并 `EVT8` 刷界面） |
 *
 * ★ `R19431.item_list` = **产出清单**（`{base_id}` 数组，无数量）。
 *
 * ============================================================================
 * 三、配置表 `hero_sbk_draw_data`（客户端 `apk_src/.../config/8e5cdc0e.json`，
 *     服务端 `server/data/config/config/hero_sbk_draw_data.json`，逐字节一致）
 * ============================================================================
 *
 * `[1]`（**1 行**）：`unique_id=1998001, normal_group=100101, single_gold_loss(元宝220),
 *   multi_gold_loss(元宝2000), single_item_loss(观星盘1000530×1), multi_item_loss(×10),
 *   desc, show_item="2000148,2000149,2000150"`
 *   - `activity_data[2]["1998001"]` = `{activity_id:5701, type:57, name:"朔月观星",
 *     start_time:1600876800, end_time:2059401600}` ⇒ **`unique_id` = 活动实例 id（常驻到 2035）**，
 *     `activity_id = 5701`（客户端页签分发用的就是 5701）。
 *   - `desc` 逐条 → 实现：
 *     1. 「参与朔月观星可以获得将星」
 *     2. 「每天最多可使用元宝进行 **20 次**观星，使用观星盘进行观星不限次数」
 *        ⇒ 元宝路径每日上限 **20**（这一条 desc 是本模块 `dailyGold()` 的**唯一**出处，
 *        配置里**没有**对应的常量表 —— 和点将台不同，朔月观星没有 `[6]` 常量段）。
 *     3. 「每次 **10 连**观星**必定**获得**紫色或以上**将星」⇒ 十连保底（`[2].type<=2`）。
 *     4. 「每次参与朔月观星获得 **1 点观星积分**，观星积分可在观星商城购买指定将星」
 *        ⇒ 每抽 1 次额外发 `观星积分`(item 86, `item_data.get_data["86"]` = {name:"观星积分",
 *        group:17(资源伪道具/走钱包), type:55}) ×1；商城的 `price` 也**正是** `base_id:86`（§四）。
 *
 * `[2]`（**3 行**类别表）：`group=100101`，`type/weight/dec` =
 *   `3/4000/蓝色将星`、`2/4000/紫色将星`、`1/2000/橙色将星`（合计 **10000** ⇒ 同样是万分之一）。
 *   ⚠️ 与点将台/天工原石不同，这里客户端**没有**把 `weight/100` 打印成百分比的代码，
 *   但客户端 `getSbk...`（`:3448459` 附近）读 `[2]` 的方式一致；且 `[5].prob` 的档内合计
 *   （type3=40%、type2=40%、type1=19.98%）与 `weight/100`（40/40/20）**逐档吻合**
 *   ⇒ `[2].weight` 是类别概率这一点**有硬证据**（不是猜的）。合计 99.98% 是表里两位小数四舍五入。
 *
 * `[5]`（**92 行**物品池）：`id, unique_id(=1998001), type, item_id, prob("2.5%"), is_up`
 *   - `type=3`（蓝）：16 行 × 2.5% = 40.000%
 *   - `type=2`（紫）：16 行 × 2.5% = 40.000%
 *   - `type=1`（橙）：60 行 × 0.333% = 19.980%
 *   ⇒ `[5].prob` 在这里是**类别内绝对概率**（档内合计 = 该类别的 weight/100），
 *     抽卡实现与 `dianjiang.ts` 相同的两级加权（类别内相对权重不变 ⇒ 同分布）。
 *   - `is_up`：**92 行全是 0**（逐行数过；客户端 `getProbabilityListByIsUp` `:3448804`
 *     按 `is_up==1` 过滤，`recType==2` 时读的正是本表）⇒ **本模块不做 UP**（数据里没有）。
 *
 * `[6]`（**93 行观星商城**）：`id, unique_id(=1998001), price, purchase_times, value, award, level`
 *   - `price` = `{0:{type:"loss",label:"item",base_id:86,bind:1,num:30}}` ⇒ **花观星积分**（86），
 *     三档价位：`num=30`（第 2~61 行：紫/橙将星）、`num=6`（第 62~77 行）、`num=2`（第 78~93 行：蓝将星）。
 *   - `award` = `{0:{type:"gain",label:"item",base_id:3105xxx,bind:1,num:1}}` ⇒ 换到的将星
 *     （`item_data` 里 `3103010`="将星·程昱"(color2)、`3105010`="将星·司马懿"(color4)，`group=37`）。
 *   - `purchase_times` **93 行全是 0**，`value` 也全是 0，`level` 全是 1。
 *     ⇒ 客户端只用 `id`/`price`/`award`（`getKitRecruitShopList`/`getKitRecruitShopConfig`）
 *       ⇒ **`purchase_times = 0` 的含义查不清**，本模块按「0 = 不限购」实现（标「待确认」）；
 *       `value` / `level` **未使用**（标「待确认」）。
 *
 * ============================================================================
 * 四、跨天 / 存档 / 依赖
 * ============================================================================
 * ```ts
 * player.get('shuoyue') = { day, goldDrawNum, totalDrawNum, buyList: {'2': 3} }
 * ```
 * - 跨天：`services/time.ts: todayStr()`（**绝不用 `toISOString()`**，UTC 口径本项目踩过 6 次）；
 *   `next_free_time` = 本地**次日 0 点**。
 * - 免费次数：`R19430` 有 `left_free_times`，客户端据此亮 `sygxRed`（`i.lFTimes > 0`，`:995138`）
 *   与免费按钮，但**配置里没有"每天免费几次"的键** ⇒ 私服口径 `FREE_DAILY_TIMES = 0`
 *   （改成 1 即开免费单抽；`[1].desc` 只字未提免费，所以给 0 更贴合原意）。
 * - 只用 `services/*`（`rewards.ts` / `time.ts`），**不 import 任何其它模块**（防成环）。
 * - 发奖 `grantByDesc` + `pushGainPopup`；扣费 `canAfford` 先判再 `costByDesc`
 *   （元宝 `base_id=2` 与观星积分 `base_id=86` 都是 `group=17` 资源伪道具 ⇒ 走钱包，
 *   不能 `removeItem`，理由见 `services/rewards.ts:92-105`）。
 *
 * ============================================================================
 * 五、★ 本次**没做**的东西
 * ============================================================================
 * - `19055/19056/19058/19059`（东汉秘宝）—— 不属于本活动，**不注册**。
 * - `19425/19426`（中秋活动的"奖励档位"）、`19145/19146`（活动列表/红点）—— **未实现**
 *   （和 `dianjiang.ts` 一样只管自己这段；`sd19430` 是客户端页签点击自己发的）。
 * - `[6].purchase_times / value / level` 的真实语义 —— **待确认**（见 §三）。
 * - 跨服/合服、活动期次轮换 —— 本活动配置只有 1 期（`unique_id` 唯一），**未做**。
 */

import type { GameContext, GameModule, ModuleRegistrar } from '../types.ts';
import { NProto } from '../../protocol/consts.ts';
import type { Player } from '../player.ts';
import { canAfford, costByDesc, grantByDesc, pushGainPopup } from '../services/rewards.ts';
import { todayStr } from '../services/time.ts';

/** 配置表名：客户端 `gConfData("hero_sbk_draw_data_json", "1"|"2"|"5"|"6")`（`:3448156`/`:3448459` 起） */
const TABLE = 'hero_sbk_draw_data';

/** 活动总表：`unique_id -> {activity_id, start_time, end_time, entrance}`（`activity_data[2]`） */
const ACT_TABLE = 'activity_data';

/** `activity_data[2]["1998001"].activity_id`（客户端页签分发 `5701 == t`，`:3213892`） */
const ACTIVITY_ID = 5701;

/** 观星盘（`PropsConst.BASE_ID_SYGX_ID`，客户端 `:3478192`） */
const ITEM_PAN = 1000530;

/** 观星积分（`[1].desc` 第 4 条 + `[6].price.base_id`；`item_data.get_data["86"]` group=17 资源伪道具） */
const ITEM_SCORE = 86;

/** 元宝（资源伪道具，`item_data.get_data[2].group = 17`） */
const ITEM_GOLD = 2;

/** 紫色或以上将星 = `[2].type <= 2`（`dec`「紫色将星」/「橙色将星」），十连保底用（desc 第 3 条） */
const TYPE_PURPLE_OR_BETTER = 2;

/** 每次观星获得的观星积分（desc 第 4 条「每次参与朔月观星获得 1 点观星积分」） */
const SCORE_PER_DRAW = 1;

/** 每日元宝观星上限 —— 出处：`[1].desc` 第 2 条「每天最多可使用元宝进行 20 次观星」（配置无键） */
const DAILY_GOLD = 20;

/** 每天免费单抽次数 —— **私服口径**（配置无键；见文件头 §四） */
const FREE_DAILY_TIMES: number = 0;

interface SySave {
  /** 本地自然日（`services/time.ts: todayStr()`） */
  day: string;
  /** 今日已用元宝观星次数（上限 DAILY_GOLD） */
  goldDrawNum: number;
  /** 今日观星总次数（免费/观星盘/元宝都算，仅用于日志与回归） */
  totalDrawNum: number;
  /** 观星商城已购次数：`shop_id` -> 次数（`R19432.buy_list` 的来源） */
  buyList: Record<string, number>;
}

/** `data.sheet()` 返回 `{id: row}` 对象（不是数组） */
type Sheet = Record<string, Record<string, unknown>>;

interface ShopRow {
  id: number;
  price: unknown;
  award: unknown;
  purchaseTimes: number;
  level: number;
}

function n(v: unknown, fallback = 0): number {
  const x = Number(v);
  return Number.isFinite(x) ? x : fallback;
}

function sheetOf(ctx: GameContext, table: string, sheetKey: string): Sheet {
  return ctx.world.deps.data.sheet<Record<string, unknown>>(table, sheetKey);
}

function rowsOf(ctx: GameContext, table: string, sheetKey: string): Record<string, unknown>[] {
  const s = sheetOf(ctx, table, sheetKey);
  return Object.keys(s).map((k) => s[k]!).filter(Boolean);
}

function newSave(): SySave {
  return { day: todayStr(), goldDrawNum: 0, totalDrawNum: 0, buyList: {} };
}

/** 取存档 + 跨天重置（元宝次数按自然日清；商城购买记录**不清**） */
export function getShuoyue(player: Player): SySave {
  const s = player.get<SySave>('shuoyue', newSave);
  if (s.day !== todayStr()) {
    s.day = todayStr();
    s.goldDrawNum = 0;
    s.totalDrawNum = 0;
    if (!s.buyList || typeof s.buyList !== 'object') s.buyList = {};
    player.markDirty('shuoyue');
  }
  return s;
}

/** `[1]` 的那一行（本表只有 1 行） */
function termRow(ctx: GameContext): Record<string, unknown> | undefined {
  const rows = rowsOf(ctx, TABLE, '1');
  return rows[0];
}

/** 本期 `unique_id`（`[1].unique_id`；`activity_data[2]` 里也用它当键） */
function uniqueId(ctx: GameContext): number {
  return n(termRow(ctx)?.unique_id);
}

/** `[2]` 的类别行（`group == [1].normal_group`） */
function catRows(ctx: GameContext): Record<string, unknown>[] {
  const group = n(termRow(ctx)?.normal_group);
  return rowsOf(ctx, TABLE, '2').filter((r) => n(r.group) === group);
}

/** `[5]` 里某个类别的物品（`unique_id` + `type` 双过滤，客户端 `getProbabilityListByType` 同款） */
function itemRows(ctx: GameContext, type: number): { base_id: number; prob: number }[] {
  const uid = uniqueId(ctx);
  return rowsOf(ctx, TABLE, '5')
    .filter((r) => n(r.unique_id) === uid && n(r.type) === type)
    .sort((a, b) => n(a.id) - n(b.id))
    .map((r) => ({
      base_id: n(r.item_id),
      prob: Number(String(r.prob ?? '').replace('%', '')),
    }))
    .filter((x) => x.base_id > 0 && Number.isFinite(x.prob));
}

/** `[6]` 观星商城 */
function shopRows(ctx: GameContext): ShopRow[] {
  const uid = uniqueId(ctx);
  return rowsOf(ctx, TABLE, '6')
    .filter((r) => n(r.unique_id) === uid)
    .sort((a, b) => n(a.id) - n(b.id))
    .map((r) => ({
      id: n(r.id),
      price: r.price,
      award: r.award,
      purchaseTimes: n(r.purchase_times),
      level: n(r.level),
    }));
}

/** `activity_data[2]` 里本活动的实例行（取 `start_time`/`end_time`/`entrance`） */
function actRow(ctx: GameContext): Record<string, unknown> | undefined {
  const uid = uniqueId(ctx);
  const s = sheetOf(ctx, ACT_TABLE, '2');
  return s[String(uid)] ?? rowsOf(ctx, ACT_TABLE, '2').find((r) => n(r.id) === uid);
}

/** 消耗描述里的数量（`price = {0:{...,num:30}}`） */
function lossNum(raw: unknown, fallback: number): number {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const o = raw as Record<string, { num?: unknown } | undefined>;
    const first = o['0'] ?? o[Object.keys(o)[0] ?? ''];
    const x = Number(first?.num);
    if (Number.isFinite(x)) return x;
  }
  return fallback;
}

/** 本地时区的次日 0 点（秒）—— 与 `todayStr()` 同一自然日体系 */
function nextLocalMidnightSec(): number {
  const d = new Date();
  d.setHours(24, 0, 0, 0);
  return Math.floor(d.getTime() / 1000);
}

/**
 * 把「描述对象」里的数量整体 ×`mult`（`{0:{type:'loss',label:'item',base_id:86,num:30}}` -> num:30*mult）。
 * 用途：`canAfford`/`costByDesc`/`grantByDesc` 都没有倍数参数，商城一次买 N 个时自己乘。
 */
function scaleDesc(raw: unknown, mult: number): Record<string, Record<string, unknown>> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const o = raw as Record<string, Record<string, unknown>>;
  const out: Record<string, Record<string, unknown>> = {};
  let i = 0;
  for (const k of Object.keys(o)) {
    const d = o[k];
    if (!d || typeof d !== 'object') continue;
    out[String(i)] = {
      type: d.type,
      label: d.label,
      base_id: d.base_id,
      bind: d.bind,
      num: Math.max(1, n(d.num, 1) * Math.max(1, mult)),
    };
    i++;
  }
  return i > 0 ? out : undefined;
}

export class ShuoyueModule implements GameModule {
  /** 模块名 = 存档 key（`player.get('shuoyue')`） */
  readonly name = 'shuoyue';

  register(reg: ModuleRegistrar): void {
    /** `S19430 {activity_id}` → `R19430` 面板（页签点开时客户端自己发，`:3213892`） */
    reg.on(NProto.S19430, (ctx: GameContext) => {
      const player = ctx.session.player;
      if (!player) return;
      ctx.reply(NProto.R19430, this.build19430(ctx, player));
    });

    /** `S19431 {times}` → `R19431` 观星（times = 1 / 10） */
    reg.on(NProto.S19431, (ctx: GameContext) => {
      const player = ctx.session.player;
      if (!player) return;
      this.onDraw(ctx, player);
    });

    /** `S19432 {}` → `R19432` 观星商城（打开商城时发） */
    reg.on(NProto.S19432, (ctx: GameContext) => {
      const player = ctx.session.player;
      if (!player) return;
      ctx.reply(NProto.R19432, this.build19432(ctx, player));
    });

    /** `S19433 {shop_id,num}` → `R19433` 商城兑换 */
    reg.on(NProto.S19433, (ctx: GameContext) => {
      const player = ctx.session.player;
      if (!player) return;
      /**
       * ★★★ **必须把 `onBuy` 的返回值回出去**（2026-10-07 修 —— 实跑 WS 测试抓到的真 bug）。
       *
       * ## 病根
       * `onBuy()` 是**返回 `{res,msg,shop_id,num}` 的纯函数**，**它自己不 send**。
       * 而这里原来只写了 `this.onBuy(ctx, player);` —— **返回值被直接丢弃**
       * ⇒ `R19433` **一个字节都没发出去** ⇒ 客户端 `scmd19433Handler`（`:3453215`）
       *   永远收不到，界面上的 `buy_list` 不刷新、也看不到"积分不足"的提示。
       *
       * ## 实测症状（`shuoyueTest` 4 条失败全是它）
       * ```
       * R19433(shop_id=78 num=1) = {}            ← 空回包
       * [OK] 再拉 S19432 ⇒ buy_list 里有 {shop_id:78,num:1}   ← 但兑换其实成功了
       * ```
       * ⇒ **逻辑对、回包丢**，属于"做了但玩家看不到"的典型。
       */
      ctx.reply(NProto.R19433, this.onBuy(ctx, player));
    });
  }

  /* ------------------------------ 19430 ------------------------------ */

  private build19430(ctx: GameContext, player: Player): Record<string, unknown> {
    const save = getShuoyue(player);
    const act = actRow(ctx);
    return {
      /** 客户端页签分发用的就是 5701（`activity_data[2]["1998001"].activity_id`） */
      activity_id: n(act?.activity_id, ACTIVITY_ID) || ACTIVITY_ID,
      start_time: n(act?.start_time),
      end_time: n(act?.end_time),
      left_free_times: save.day === todayStr() && FREE_DAILY_TIMES > 0 ? FREE_DAILY_TIMES : 0,
      next_free_time: nextLocalMidnightSec(),
      remain_gold_draw_num: Math.max(0, DAILY_GOLD - Math.max(0, n(save.goldDrawNum))),
      /**
       * ★★★ **`all_gold_draw_num` = 每日元宝抽的**总数上限**，不是"已抽次数"** —— 2026-10-09 修
       * 「元宝次数：20/0」。
       *
       * 客户端原文（`main.min_e2686cb9.js:4533936`）：
       * ```js
       * void 0 !== e.rgNum && void 0 !== e.agNum && (this.numLab2.text = "元宝次数：" + e.rgNum + "/" + e.agNum)
       * ```
       * ⇒ 界面显示的是 **`rgNum`（剩余）/ `agNum`（总数）**。
       * 原来这里填 `n(save.goldDrawNum)`（**已用次数**）⇒ 新号显示 `20/0`（分母 0，看着像坏了）。
       */
      all_gold_draw_num: DAILY_GOLD,
      /** 1 = 开启（客户端 `ComCt.activityStatus.open`） */
      status: 1,
      unique_id: uniqueId(ctx),
      entrance: n(act?.entrance),
    };
  }

  /* ------------------------------ 19431 ------------------------------ */

  private onDraw(ctx: GameContext, player: Player): void {
    const times = n(ctx.data.times) === 10 ? 10 : n(ctx.data.times) === 1 ? 1 : 0;
    /**
     * ★★★ **进函数就记一行日志**（2026-10-09 加，排查用户报的「朔月观星还是弄不了」）。
     *
     * 原来本模块**只在成功时**打日志 ⇒ 玩家点了但被拒 / 处理中抛异常时，
     * 日志里**什么都看不到**，只能看到网关那句不带 rid 的 `← 19431 R19431 [已实现]`，
     * 根本判断不出"请求到底进没进来"。
     *
     * 实测经过（用户 rid=100000000027）：他的 `shuoyue` 存档是
     * `{"goldDrawNum":0,"totalDrawNum":0}` —— **一次都没抽成**；
     * 而我用全新号直接发 `S19431` 是好的（`res=1`、东西进包、弹窗都正常）
     * ⇒ 说明是**客户端根本没把请求发出来**（客户端 `sd19431` 有个 `m_isReqing` 防连点开关，
     *   只有"发了但回包没到"才会卡住）。有了这行日志，下次一点就能立刻分清是哪种。
     */
    ctx.world.log.info(
      `朔月观星: rid=${player.rid} 收到抽奖请求 times=${n(ctx.data.times)}（已用元宝次数=${n(getShuoyue(player).goldDrawNum)}）`
    );
    if (times === 0) {
      ctx.reply(NProto.R19431, { res: 0, msg: '参数错误', times: n(ctx.data.times), ...this.tail(ctx, player) });
      return;
    }
    const row = termRow(ctx);
    if (!row) {
      ctx.reply(NProto.R19431, { res: 0, msg: '活动未开启', times, ...this.tail(ctx, player) });
      return;
    }
    const save = getShuoyue(player);
    const itemLoss = row[times === 10 ? 'multi_item_loss' : 'single_item_loss'];
    const goldLoss = row[times === 10 ? 'multi_gold_loss' : 'single_gold_loss'];
    const itemNeed = lossNum(itemLoss, times);
    const goldNeed = lossNum(goldLoss, times === 10 ? 2000 : 220);
    /** 配置缺字段时**不能白送**（`parseDescriptors(undefined)` 会给空数组 ⇒ `canAfford` 恒 ok） */
    const hasItemLoss = itemLoss !== undefined && itemNeed > 0;
    const hasGoldLoss = goldLoss !== undefined && goldNeed > 0;

    /** 优先级与客户端按钮一致：先扣观星盘，不够/没有才扣元宝（元宝受每日 20 次限制，desc 第 2 条） */
    if (hasItemLoss && canAfford(player, itemLoss).ok) {
      costByDesc(player, itemLoss);
    } else {
      if (n(save.goldDrawNum) + times > DAILY_GOLD) {
        ctx.reply(NProto.R19431, {
          res: 0,
          msg: '今日元宝观星次数已用完（每日' + DAILY_GOLD + '次，还剩' +
            Math.max(0, DAILY_GOLD - n(save.goldDrawNum)) + '次）',
          times,
          ...this.tail(ctx, player),
        });
        return;
      }
      if (!hasGoldLoss) {
        ctx.reply(NProto.R19431, { res: 0, msg: '观星盘消耗配置缺失', times, ...this.tail(ctx, player) });
        return;
      }
      if (!canAfford(player, goldLoss).ok) {
        ctx.reply(NProto.R19431, {
          res: 0,
          msg: '观星盘不足（需要' + itemNeed + '），元宝也不足（需要' + goldNeed + '）',
          times,
          ...this.tail(ctx, player),
        });
        return;
      }
      costByDesc(player, goldLoss);
      save.goldDrawNum = n(save.goldDrawNum) + times;
    }
    save.totalDrawNum = n(save.totalDrawNum) + times;

    const picked = this.draw(ctx, times);
    player.markDirty('shuoyue');

    /** 产出 + 观星积分（desc 第 4 条：每次参与朔月观星获得 1 点观星积分） */
    const desc: Record<string, unknown>[] = picked.map((base_id) => ({
      type: 'gain',
      label: 'item',
      base_id,
      num: 1,
      bind: 1,
    }));
    const score = times * SCORE_PER_DRAW;
    if (score > 0) {
      desc.push({ type: 'gain', label: 'item', base_id: ITEM_SCORE, num: score, bind: 1 });
    }
    const got = desc.length > 0 ? grantByDesc(player, desc) : { items: [], assets: [] };
    /** 通用获得弹窗（`17021`）+ 刷背包/资源栏 */
    pushGainPopup(ctx.session, got);

    ctx.reply(NProto.R19431, {
      res: 1,
      msg: '',
      times,
      /** ★ 协议自带产出清单（`{base_id}`，无数量）—— 只放**将星**，观星积分走弹窗 */
      item_list: picked.map((base_id) => ({ base_id })),
      ...this.tail(ctx, player),
    });

    ctx.world.log.info(
      '朔月观星: rid=' + player.rid + ' ' + times + '次 获得 ' + picked.join(',') +
        ' 观星积分+' + score + ' 元宝次数剩余=' + this.goldLeft(save)
    );
  }

  private goldLeft(save: SySave): number {
    return Math.max(0, DAILY_GOLD - Math.max(0, n(save.goldDrawNum)));
  }

  /** `R19431` 的尾巴（客户端 `on19431` 只回写 `lFTimes/nFTime/rgNum` 这 3 个字段） */
  private tail(ctx: GameContext, player: Player): Record<string, unknown> {
    const save = getShuoyue(player);
    return {
      left_free_times: save.day === todayStr() && FREE_DAILY_TIMES > 0 ? FREE_DAILY_TIMES : 0,
      next_free_time: nextLocalMidnightSec(),
      /**
       * ⚠️ 这里**不能**再放 `item_list`（原来放了 `item_list: []`，
       * 而调用处是 `{ ..., item_list: 产出, ...this.tail() }` ⇒ **展开顺序会把真正的产出覆盖成空**）。
       * 产出清单只在 `onDraw` 里给。
       */
      remain_gold_draw_num: this.goldLeft(save),
    };
  }

  /**
   * 抽 `times` 次：① 按 `[2].weight` 抽类别；② 按 `[5].prob` 在类别内抽物品。
   * 十连保底（desc 第 3 条）：10 抽里**一件紫色或以上都没有**时，把最后一件换成
   * `[2].type <= 2` 类别里的随机一件（类别按 weight 加权）。
   */
  private draw(ctx: GameContext, times: number): number[] {
    const cats = catRows(ctx).map((r) => ({ type: n(r.type), weight: Math.max(0, n(r.weight)) }));
    const out: number[] = [];
    for (let i = 0; i < times; i++) {
      const t = rollWeighted(cats.map((c) => ({ v: c.type, w: c.weight })));
      if (t === null) continue;
      const it = rollWeighted(itemRows(ctx, t).map((x) => ({ v: x.base_id, w: Math.max(0, x.prob) })));
      if (it === null) continue;
      out.push(it);
    }
    if (times >= 10 && out.length >= 10) {
      const hasGood = out.some((base_id) => this.typeOf(ctx, base_id) <= TYPE_PURPLE_OR_BETTER);
      if (!hasGood) {
        const good = cats.filter((c) => c.type > 0 && c.type <= TYPE_PURPLE_OR_BETTER);
        const t = rollWeighted(good.map((c) => ({ v: c.type, w: c.weight })));
        const base = t === null ? null : rollWeighted(itemRows(ctx, t).map((x) => ({ v: x.base_id, w: Math.max(0, x.prob) })));
        if (base !== null) {
          out[out.length - 1] = base;
          ctx.world.log.info('朔月观星: 十连保底触发（desc 第 3 条：10 连必出紫色或以上将星）');
        }
      }
    }
    return out;
  }

  /** `[5]` 里 `item_id -> type`（判断"紫色或以上"） */
  private typeOf(ctx: GameContext, baseId: number): number {
    const uid = uniqueId(ctx);
    for (const r of rowsOf(ctx, TABLE, '5')) {
      if (n(r.unique_id) === uid && n(r.item_id) === baseId) return n(r.type);
    }
    return 99;
  }

  /* ------------------------------ 19432 / 19433 ------------------------------ */

  private build19432(ctx: GameContext, player: Player): Record<string, unknown> {
    const save = getShuoyue(player);
    const act = actRow(ctx);
    const list: { shop_id: number; num: number }[] = [];
    for (const k of Object.keys(save.buyList ?? {})) {
      const num = n(save.buyList[k]);
      if (num > 0) list.push({ shop_id: n(k), num });
    }
    return {
      end_time: n(act?.end_time),
      status: 1,
      buy_list: list,
    };
  }

  private onBuy(ctx: GameContext, player: Player): Record<string, unknown> {
    const shopId = n(ctx.data.shop_id);
    const num = n(ctx.data.num);
    if (shopId <= 0 || num <= 0) return { res: 0, msg: '参数错误', shop_id: shopId, num };
    const row = shopRows(ctx).find((s) => s.id === shopId);
    if (!row) return { res: 0, msg: '商品不存在：' + shopId, shop_id: shopId, num };
    const save = getShuoyue(player);
    /**
     * ⚠️ `purchase_times` 在 `[6]` 里**93 行全是 0**，含义查不清（见文件头 §三）
     * ⇒ 本模块按「0 = 不限购」实现；若 > 0 则当作总限购次数。
     */
    const limit = row.purchaseTimes;
    const bought = n(save.buyList[String(shopId)]);
    if (limit > 0 && bought + num > limit) {
      return { res: 0, msg: '超出购买上限（限购' + limit + '，已购' + bought + '）', shop_id: shopId, num };
    }

    /**
     * 价格：`price` 是 loss 描述（`base_id:86` 观星积分），数量 = 单价 × num。
     * ⚠️ `canAfford`/`costByDesc`/`grantByDesc` 都**没有**"倍数"参数（见 `services/rewards.ts:58/87/115`）
     * ⇒ 这里把描述里的 `num` 自己乘好再交进去（`scaleDesc`）。
     */
    const unit = lossNum(row.price, 0);
    if (unit <= 0) return { res: 0, msg: '商品价格配置缺失', shop_id: shopId, num };
    const priceDesc = scaleDesc(row.price, num);
    if (!priceDesc || !canAfford(player, priceDesc).ok) {
      return { res: 0, msg: '观星积分不足（需要' + unit * num + '）', shop_id: shopId, num };
    }
    costByDesc(player, priceDesc);

    /** 奖励：`award` 是 gain 描述（`base_id` = 将星，num 都是 1）× num */
    const award = scaleDesc(row.award, num);
    const got = award ? grantByDesc(player, award) : { items: [], assets: [] };
    pushGainPopup(ctx.session, got);

    if (!save.buyList || typeof save.buyList !== 'object') save.buyList = {};
    save.buyList[String(shopId)] = bought + num;
    player.markDirty('shuoyue');
    ctx.world.log.info('朔月观星: rid=' + player.rid + ' 商城购买 shop_id=' + shopId + ' num=' + num + ' 单价=' + unit);
    return { res: 1, msg: '', shop_id: shopId, num: save.buyList[String(shopId)] };
  }
}

/** 按权重抽一个值；权重全 0/空时**均权**兜底（不崩） */
function rollWeighted<T>(list: { v: T; w: number }[]): T | null {
  if (list.length === 0) return null;
  let total = 0;
  for (const x of list) total += Math.max(0, x.w);
  if (total <= 0) return list[Math.floor(Math.random() * list.length)]!.v;
  let r = Math.random() * total;
  for (const x of list) {
    r -= Math.max(0, x.w);
    if (r <= 0) return x.v;
  }
  return list[list.length - 1]!.v;
}

/** 供测试引用（消耗品 id 写在注释里） */
export const SHUOYUE_ITEM = ITEM_PAN;
export const SHUOYUE_SCORE = ITEM_SCORE;
export const SHUOYUE_GOLD = ITEM_GOLD;
