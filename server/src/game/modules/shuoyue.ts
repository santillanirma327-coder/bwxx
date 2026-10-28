/**
 * 朔月观星：19430/19431 面板及抽奖，19432/19433 积分商城。
 * 原生 Deseno 第20页、activity_data#2 的5701/1998001、hero_sbk_draw_data#1/2/5/6。
 * 每日元宝20次、观星盘不限次、十连紫色以上保底、每抽1积分均来自配置说明。
 * 配置没有免费次数规则；活动窗口/95级入口与上海游戏日使用 world.now。
 * 查询使用独立投影，抽奖/兑换与扣费、次数、奖励同事务提交，失败不发成功包。
 * purchase_times=0按不限购保留原迁入口径；期次轮换及其他活动不在此模块范围。
 * 原生证据与仍待审内容见 docs/reverse/dsh-incoming-modules-audit.md。
 */

import type { GameContext, GameModule, ModuleRegistrar } from '../types.ts';
import { NProto } from '../../protocol/consts.ts';
import type { Player } from '../player.ts';
import { canAfford, costByDesc, grantByDesc, pushGainPopup, parseDescriptors } from '../services/rewards.ts';
import { previewPlayer } from '../services/previewPlayer.ts';
import {labelToAttr,resourceLabelOfItem} from '../services/attrs.ts';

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

/** 配置说明没有免费规则，不自行开放每日免费抽奖。 */
const FREE_DAILY_TIMES: number = 0;

interface SySave {
  /** 上海游戏自然日，使用注入的游戏时钟。 */
  day: string;
  /** 今日已用元宝观星次数（上限 DAILY_GOLD） */
  goldDrawNum: number;
  /** 今日观星总次数（观星盘/元宝都算）。 */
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

function dayKey(now: number): string {
  return new Date((now + 28800) * 1000).toISOString().slice(0, 10);
}
function newSave(now: number): SySave {
  return { day: dayKey(now), goldDrawNum: 0, totalDrawNum: 0, buyList: {} };
}

/** 取存档 + 跨天重置（元宝次数按自然日清；商城购买记录**不清**） */
export function getShuoyue(player: Player, now = player.now()): SySave {
  const s = player.get<SySave>('shuoyue', () => newSave(now));
  if (s.day !== dayKey(now)) {
    s.day = dayKey(now);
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

/** The original Deseno page20 opens at role95; advertise the same real configured window used by mutations. */
function activityOpen(ctx: GameContext): boolean {
  const act = actRow(ctx), now = ctx.world.now();
  return (ctx.session.player?.lev??0)>=95 && (ctx.data.activity_id===undefined||Number(ctx.data.activity_id)===ACTIVITY_ID)
    && !!act && n(act.activity_id)===ACTIVITY_ID && now>=n(act.start_time) && now<n(act.end_time);
}
export function shuoyueListEntries(ctx: GameContext): Record<string,number>[] {
  const act = actRow(ctx);if(!act||n(act.activity_id)!==ACTIVITY_ID)return [];
  return [{activity_id:ACTIVITY_ID,start_time:n(act.start_time),end_time:n(act.end_time),close_time:n(act.end_time)+1,status:activityOpen(ctx)?1:2,entrance:n(act.entrance)}];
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
function nextLocalMidnightSec(now: number): number {
  return (Math.floor((now + 28800) / 86400) + 1) * 86400 - 28800;
}

/**
 * 把「描述对象」里的数量整体 ×`mult`（`{0:{type:'loss',label:'item',base_id:86,num:30}}` -> num:30*mult）。
 * 用途：`canAfford`/`costByDesc`/`grantByDesc` 都没有倍数参数，商城一次买 N 个时自己乘。
 */
function scaleDesc(raw: unknown, mult: number, kind: 'gain'|'loss'): Record<string, Record<string, unknown>> | undefined {
  const input = parseDescriptors(raw);
  if (!input.length) return undefined;
  const out: Record<string, Record<string, unknown>> = {};
  let i = 0;
  for (const d of input) {
    const amount = Number(d.num) * mult;
    if (d.type !== kind || !Number.isSafeInteger(amount) || amount <= 0 || amount > 0x7fffffff) return undefined;
    out[String(i)] = {
      type: d.type,
      label: d.label,
      base_id: d.base_id,
      bind: d.bind,
      num: amount,
    };
    i++;
  }
  return i > 0 ? out : undefined;
}

function validDrawCost(raw: unknown, baseId: number): boolean {
  const ds = parseDescriptors(raw);
  return ds.length > 0 && ds.every(d => d.type === 'loss' && d.label === 'item' && Number(d.base_id) === baseId && Number.isSafeInteger(Number(d.num)) && Number(d.num) > 0);
}
function validPools(ctx: GameContext, times: number): boolean {
  const cats = catRows(ctx);
  if (!cats.length || !cats.some(c => Number(c.weight) > 0) || (times===10 && !cats.some(c => Number(c.weight) > 0 && Number(c.type) <= TYPE_PURPLE_OR_BETTER))) return false;
  return cats.every(c => {
    if (!Number.isSafeInteger(c.type) || Number(c.type) <= 0 || !Number.isFinite(c.weight) || Number(c.weight) < 0) return false;
    if (Number(c.weight) === 0) return true;
    const pool = itemRows(ctx, Number(c.type));
    return pool.length > 0 && pool.some(i => i.prob > 0) && pool.every(i => Number.isSafeInteger(i.base_id) && i.prob >= 0 && !!ctx.world.deps.data.record('item_data','get_data',i.base_id));
  });
}
function gainsFit(ctx: GameContext, player: Player, raw: unknown): boolean {
  const ds = parseDescriptors(raw), totals = new Map<number,number>();
  if (!ds.length) return false;
  for (const d of ds) {
    const id = Number(d.base_id), num = Number(d.num);
    if (d.type !== 'gain' || d.label !== 'item' || !Number.isSafeInteger(id) || id <= 0 || !Number.isSafeInteger(num) || num <= 0 || !ctx.world.deps.data.record('item_data','get_data',id)) return false;
    totals.set(id,(totals.get(id)??0)+num);
  }
  const bag = player.read<{next_id:number;items:{base_id:number;bind:number;num:number;exattr?:unknown[]}[]}>('bag');
  let fresh = 0;
  for (const [id,amount] of totals) {
    if (!Number.isSafeInteger(amount) || amount > 0x7fffffff) return false;
    const label = resourceLabelOfItem(id), attr = label ? labelToAttr(label) : undefined;
    const stack = bag?.items.find(i => i.base_id === id && i.bind === 1 && !i.exattr?.length);
    const current = attr !== undefined ? player.read<{res?:Record<string,unknown>}>('wallet')?.res?.[String(attr)]??0 : stack?.num??0;
    if (typeof current !== 'number' || !Number.isSafeInteger(current) || current < 0 || current > 0xffffffff-amount) return false;
    if (attr === undefined && !stack) fresh++;
  }
  return !fresh || (Number.isSafeInteger(bag?.next_id??1000) && (bag?.next_id??1000)>0 && (bag?.next_id??1000)<=0x7fffffff-fresh);
}

export class ShuoyueModule implements GameModule {
  /** 模块名 = 存档 key（`player.get('shuoyue')`） */
  readonly name = 'shuoyue';

  register(reg: ModuleRegistrar): void {
    /** `S19430 {activity_id}` → `R19430` 面板（页签点开时客户端自己发，`:3213892`） */
    reg.on(NProto.S19430, (ctx: GameContext) => {
      const player = ctx.session.player;
      if (!player) return;
      ctx.reply(NProto.R19430, this.build19430(ctx, previewPlayer(player)));
    });

    /** `S19431 {times}` → `R19431` 观星（times = 1 / 10） */
    reg.on(NProto.S19431, (ctx: GameContext) => {
      const player = ctx.session.player;
      if (!player) return;
      this.settle(ctx, player, NProto.R19431, staged => this.onDraw(staged, player));
    });

    /** `S19432 {}` → `R19432` 观星商城（打开商城时发） */
    reg.on(NProto.S19432, (ctx: GameContext) => {
      const player = ctx.session.player;
      if (!player) return;
      ctx.reply(NProto.R19432, this.build19432(ctx, previewPlayer(player)));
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
      this.settle(ctx, player, NProto.R19433, staged => staged.reply(NProto.R19433, this.onBuy(staged, player)));
    });
  }

  /** Queue direct replies/popups; rejected operations and failed SQL restore all defaults and pending saves. */
  private settle(ctx: GameContext, player: Player, cmd: number, action: (staged: GameContext) => void): void {
    const packets: {cmd: number; data: Record<string, unknown>}[] = [];
    const session = Object.create(ctx.session);
    session.send = (packetCmd: number, value: Record<string, unknown>) => packets.push({cmd: packetCmd, data: structuredClone(value)});
    const staged = {...ctx, session, reply: session.send};
    let rejection: Record<string, unknown> | undefined;
    try {
      player.commitMutation(() => {
        action(staged);
        const response = packets.findLast(p => p.cmd === cmd)?.data;
        if (response?.res !== 1) {
          rejection = response;
          throw Error('Shuoyue operation rejected');
        }
      });
    } catch (error) {
      if (rejection) ctx.reply(cmd, rejection);
      else {
        ctx.world.log.error('朔月观星保存失败: ' + String(error));
        const fields = cmd === NProto.R19431
          ? {times: n(ctx.data.times), ...this.tail(ctx, previewPlayer(player))}
          : {shop_id: n(ctx.data.shop_id), num: 0};
        ctx.reply(cmd, {res: 0, msg: '操作保存失败，请重试', ...fields});
      }
      return;
    }
    for (const packet of packets) ctx.session.send(packet.cmd, packet.data);
  }

  private active(ctx: GameContext): boolean {
    return activityOpen(ctx);
  }

  /* ------------------------------ 19430 ------------------------------ */

  private build19430(ctx: GameContext, player: Player): Record<string, unknown> {
    const save = getShuoyue(player, ctx.world.now());
    const act = actRow(ctx);
    return {
      /** 客户端页签分发用的就是 5701（`activity_data[2]["1998001"].activity_id`） */
      activity_id: n(act?.activity_id, ACTIVITY_ID) || ACTIVITY_ID,
      start_time: n(act?.start_time),
      end_time: n(act?.end_time),
      left_free_times: save.day === dayKey(ctx.world.now()) && FREE_DAILY_TIMES > 0 ? FREE_DAILY_TIMES : 0,
      next_free_time: nextLocalMidnightSec(ctx.world.now()),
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
      status: this.active(ctx) ? 1 : 0,
      unique_id: uniqueId(ctx),
      entrance: n(act?.entrance),
    };
  }

  /* ------------------------------ 19431 ------------------------------ */

  private onDraw(ctx: GameContext, player: Player): void {
    const times = n(ctx.data.times) === 10 ? 10 : n(ctx.data.times) === 1 ? 1 : 0;
    if (!this.active(ctx)) {
      ctx.reply(NProto.R19431, {res: 0, msg: '活动未开启', times, ...this.tail(ctx, player)});
      return;
    }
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
      `朔月观星: rid=${player.rid} 收到抽奖请求 times=${n(ctx.data.times)}（已用元宝次数=${n(getShuoyue(player, ctx.world.now()).goldDrawNum)}）`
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
    const save = getShuoyue(player, ctx.world.now());
    const itemLoss = row[times === 10 ? 'multi_item_loss' : 'single_item_loss'];
    const goldLoss = row[times === 10 ? 'multi_gold_loss' : 'single_gold_loss'];
    if (!validDrawCost(itemLoss, ITEM_PAN) || !validDrawCost(goldLoss, ITEM_GOLD) || !validPools(ctx, times)) {
      ctx.reply(NProto.R19431, {res: 0, msg: '观星配置无效', times, ...this.tail(ctx, player)});
      return;
    }
    const picked = this.draw(ctx, times);
    const awards = [...picked.map(base_id => ({type: 'gain', label: 'item', base_id, num: 1, bind: 1})), {type: 'gain', label: 'item', base_id: ITEM_SCORE, num: times, bind: 1}];
    if (picked.length !== times || !gainsFit(ctx, player, awards) || !Number.isSafeInteger(save.totalDrawNum) || save.totalDrawNum<0 || save.totalDrawNum > Number.MAX_SAFE_INTEGER-times || !Number.isSafeInteger(save.goldDrawNum) || save.goldDrawNum<0 || save.goldDrawNum>DAILY_GOLD) {
      ctx.reply(NProto.R19431, {res: 0, msg: '观星奖励配置无效或数量已达上限', times, ...this.tail(ctx, player)});
      return;
    }
    const itemNeed = lossNum(itemLoss, times);
    const goldNeed = lossNum(goldLoss, times === 10 ? 2000 : 220);
    /** 配置缺字段时**不能白送**（`parseDescriptors(undefined)` 会给空数组 ⇒ `canAfford` 恒 ok） */
    const hasItemLoss = itemLoss !== undefined && itemNeed > 0;
    const hasGoldLoss = goldLoss !== undefined && goldNeed > 0;

    /** 优先级与客户端按钮一致：先扣观星盘，不够/没有才扣元宝（元宝受每日 20 次限制，desc 第 2 条） */
    if (hasItemLoss && canAfford(player, itemLoss).ok) {
      if (!costByDesc(player, itemLoss)) throw Error('观星盘扣除失败');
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
      if (!costByDesc(player, goldLoss)) throw Error('观星元宝扣除失败');
      save.goldDrawNum = n(save.goldDrawNum) + times;
    }
    save.totalDrawNum = n(save.totalDrawNum) + times;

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
    const save = getShuoyue(player, ctx.world.now());
    return {
      left_free_times: save.day === dayKey(ctx.world.now()) && FREE_DAILY_TIMES > 0 ? FREE_DAILY_TIMES : 0,
      next_free_time: nextLocalMidnightSec(ctx.world.now()),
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
    const save = getShuoyue(player, ctx.world.now());
    const act = actRow(ctx);
    const list: { shop_id: number; num: number }[] = [];
    for (const k of Object.keys(save.buyList ?? {})) {
      const num = n(save.buyList[k]);
      if (num > 0) list.push({ shop_id: n(k), num });
    }
    return {
      end_time: n(act?.end_time),
      status: this.active(ctx) ? 1 : 0,
      buy_list: list,
    };
  }

  private onBuy(ctx: GameContext, player: Player): Record<string, unknown> {
    const shopId = n(ctx.data.shop_id);
    const num = n(ctx.data.num);
    if (!this.active(ctx)) return {res: 0, msg: '活动未开启', shop_id: shopId, num: 0};
    if (!Number.isSafeInteger(shopId) || !Number.isSafeInteger(num) || shopId <= 0 || num <= 0 || num > 0x7fffffff) return { res: 0, msg: '参数错误', shop_id: shopId, num };
    const row = shopRows(ctx).find((s) => s.id === shopId);
    if (!row) return { res: 0, msg: '商品不存在：' + shopId, shop_id: shopId, num };
    if(player.lev<row.level)return {res:0,msg:'未达到商品购买等级',shop_id:shopId,num:0};
    const save = getShuoyue(player, ctx.world.now());
    /**
     * ⚠️ `purchase_times` 在 `[6]` 里**93 行全是 0**，含义查不清（见文件头 §三）
     * ⇒ 本模块按「0 = 不限购」实现；若 > 0 则当作总限购次数。
     */
    const limit = row.purchaseTimes;
    const bought = n(save.buyList[String(shopId)]);
    if (!Number.isSafeInteger(bought) || bought < 0 || bought > 0x7fffffff-num) return {res: 0, msg: '购买数量已达上限', shop_id: shopId, num: 0};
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
    const priceDesc = scaleDesc(row.price, num, 'loss');
    const award = scaleDesc(row.award, num, 'gain');
    if (!award || !gainsFit(ctx, player, award)) return {res: 0, msg: '商品奖励配置无效或数量已达上限', shop_id: shopId, num: 0};
    if (!priceDesc || !canAfford(player, priceDesc).ok) {
      return { res: 0, msg: '观星积分不足（需要' + unit * num + '）', shop_id: shopId, num };
    }
    if (!costByDesc(player, priceDesc)) throw Error('观星积分扣除失败');

    /** 奖励：`award` 是 gain 描述（`base_id` = 将星，num 都是 1）× num */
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
