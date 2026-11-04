import { previewPlayer } from '../../services/previewPlayer.ts';
import { assertCommonActivityAuthority, ActivityRequestRejected } from '../../services/activityCommonState.ts';
import { assertHorseDrawState } from '../../services/horseDrawStateValidation.ts';
import { assertJadeDrawState, assertPointDrawState } from '../../services/activityDrawStateValidation.ts';
/**
 * 抽奖类活动（MIGRATE-3.3）—— Python `systems/activity.py` 的三个同框架活动（13 个处理器）。
 *
 * 共用消耗规则（Python `_pay_draw`）：单抽优先每日 1 次免费 → 活动道具 → 元宝（每日 20 次上限）。
 * 元宝消耗全部计入「累计消费」（19329），变动推 R19330。
 *
 * | 协议 | 活动 | 配置表 |
 * |---|---|---|
 * | 30607~30610 | 心愿寻宝（点将台）：60 抽保底心愿武将 | `point_hero_data` [1]期数 [5]概率池 [6]基础 |
 * | 30611~30613 | 决胜马庄（升星冲刺位）：累计抽数 5 档阶段奖 | `horse_draw_data`（同 point_hero 结构） |
 * | 19305~19310 | 天工原石：真实玉石库与心愿双倍权重 | `activity_jade_draw_data` [2]活动 [3]玉石库 [6]概率池 |
 *
 * 存档分片 `activity.pjsets/charger/jade`（与 Python `role['activity']` 同名同形）。
 */
import type { GameContext, GameModule, ModuleRegistrar } from '../../types.ts';
import { NProto } from '../../../protocol/consts.ts';
import type { Player } from '../../../player.ts';
import { countItem, removeItem } from '../../services/item.ts';
import { getRes, costRes } from '../../services/wallet.ts';
import { RES_ATTR } from '../../services/attrs.ts';
import { grantPairsCtx, newGrantAcc, pctOf, popupPairs, rollWeighted, lossNum, type GrantAcc } from './util.ts';
import { consumeAdd, getActivitySave, type ActivitySave } from './common.ts';
import { HeroModule } from '../hero.ts';
import { pushRoleData } from '../role.ts';
import {horseDrawSchedule,horseDrawOpen,horseDrawState,HORSE_PAID_GRASS} from '../../services/horseDrawSchedule.ts';
import {BagModule,StorageType} from '../bag.ts';
import {legacyDrawPeriod,legacyDrawOpen,legacyDrawState,LEGACY_PAID_EXP,POINT_WISH_LIMIT} from '../../services/legacyDrawSchedule.ts';

const FREE_CD = 86400; // 马庄和天工原石免费冷却；点将台 recovery=-1，无免费抽。
const DAILY_GOLD_DRAWS = 20; // 元宝抽每日上限（point_hero/horse_draw/jade 配置均为 20）
const WISH_LIMIT = POINT_WISH_LIMIT;
const PJ_GUARANTEE = 60; // 点将台: 60 抽必得心愿武将（term 配置 desc）

/** 决胜马庄 累计抽数阶段奖（客户端 UI 固定 5 档图标; 配置表无此表, 复活服自定义） */
const HORSE_STAGES: [number, [number, number][]][] = [
  [10, [[1000410, 2]]],
  [30, [[1000410, 3], [1000050, 100]]],
  [60, [[1000410, 5], [2, 500]]],
  [100, [[1000410, 8], [4, 200000]]],
  [150, [[1000410, 10], [13, 500000]]],
];
/** 天工原石 累计抽数阶段奖 */
const JADE_STAGES: [number, [number, number][]][] = [
  [10, [[1000380, 2]]],
  [30, [[1000380, 3], [1000050, 100]]],
  [60, [[1000380, 5], [2, 500]]],
  [100, [[1000380, 8], [1000120, 5]]],
  [150, [[1000380, 10], [1000120, 10]]],
];

/* ------------------------- 共用存档小工具 ------------------------- */

interface DrawSave {
  term_start?: number;
  term_id?: number;
  free_at?: number;
  gold_date?: string;
  gold_used?: number;
}

function todayKey(now: number): string {
  return new Date((now + 8 * 3600) * 1000).toISOString().slice(0, 10);
}

/** 今日剩余元宝抽数（Python `_gold_left`，跨天清零） */
function goldLeft(save: DrawSave, now: number): number {
  const today = todayKey(now);
  return Math.max(0,DAILY_GOLD_DRAWS - (save.gold_date && save.gold_date >= today ? save.gold_used ?? 0 : 0));
}

/** 免费单抽状态 -> [剩余, 下次免费时间]（Python `_free_state`） */
function freeState(save: DrawSave, now: number): [number, number] {
  const freeAt = save.free_at ?? 0;
  const left = now >= freeAt ? 1 : 0;
  return [left, left ? 0 : freeAt];
}

/**
 * 抽奖消耗: 免费单抽 > 活动道具 > 元宝(每日上限)。
 * 返回 `[err, goldSpent]`（Python `_pay_draw`；TS 端道具/元宝即时扣）。
 */
function payDraw(save: DrawSave, times: number, itemBid: number, goldCost: number, player: Player, now: number, freeCd=FREE_CD): [string, number] {
  if (freeCd>0 && times === 1 && now >= (save.free_at ?? 0)) {
    save.free_at = now + freeCd;
    return ['', 0];
  }
  if (itemBid && countItem(player, itemBid) >= times) {
    if(!removeItem(player, itemBid, times))throw Error('抽奖道具不足');
    return ['', 0];
  }
  if (goldLeft(save, now) < times) return ['今日元宝抽奖次数已用完', 0];
  if (!Number.isSafeInteger(goldCost) || goldCost <= 0) return ['抽奖消耗配置无效', 0];
  if (getRes(player, RES_ATTR.gold) < goldCost) return ['元宝不足', 0];
  costRes(player, RES_ATTR.gold, goldCost);
  if (!save.gold_date || save.gold_date < todayKey(now)) { save.gold_date = todayKey(now); save.gold_used = 0; }
  save.gold_used = (save.gold_used ?? 0) + times;
  return ['', goldCost];
}

/** 阶段奖列表（Python `_stage_list`） */
function stageList(total: number, claimed: number[], stages: [number, [number, number][]][]): Record<string, unknown>[] {
  return stages.map(([st, items]) => ({
    stage: st,
    status: claimed.includes(st) ? 2 : total >= st ? 1 : 0,
    items: items.map(([base_id, quantity]) => ({ base_id, quantity })),
  }));
}

/** 抽奖次数确认：10 连 or 单抽 */
function drawTimes(v: unknown): 1 | 10 {
  const times = Number(v);
  if (times !== 1 && times !== 10) throw new Error('抽奖次数必须为1或10');
  return times;
}

/** 发奖 + 消费累计 + 推送公共体（Python `_push_all` + `_consume_add`） */
function finishDraw(ctx: GameContext, player: Player, acc: GrantAcc, goldSpent: number): void {
  if (acc.rewards.size > 0 || acc.heroes > 0) {
    // These activity animations call showMidAutumnEndReward(), which consumes midRwData (type 11).
    ctx.session.send(17021, {
      notice_type: 11,
      list: [...acc.rewards.entries()].map(([base_id, num]) => ({ base_id, num })),
    });
  }
  if (acc.heroes > 0) {
    new HeroModule().pushList(ctx.session);
  }
  if (goldSpent > 0) {
    const total = consumeAdd(player, goldSpent);
    if (total > 0) ctx.session.send(NProto.R19330, { total });
  }
}

/* ------------------------- 点将台存档 ------------------------- */

interface PjSave extends DrawSave {
  wish?: number;
  had?: Record<string, number>;
  remain?: number;
  first_red?: number;
}

function pjSave(player: Player): PjSave {
  const act = getActivitySave(player);
  if (!act.pjsets) {
    act.pjsets = { wish: 0, had: {}, remain: PJ_GUARANTEE, free_at: 0, gold_date: '', gold_used: 0, first_red: 0 };
    player.markDirty('activity');
  }
  return act.pjsets as PjSave;
}

/* ------------------------- 天工原石存档 ------------------------- */

interface JadeSave extends DrawSave {
  wish?: Record<string, number>;
  total?: number;
  claimed?: number[];
  first_red?: number;
}

function jadeSave(player: Player): JadeSave {
  const act = getActivitySave(player);
  if (!act.jade) {
    act.jade = { wish: {}, total: 0, claimed: [], free_at: 0, gold_date: '', gold_used: 0, first_red: 0 };
    player.markDirty('activity');
  }
  return act.jade as JadeSave;
}

/* ------------------------- 决胜马庄存档 ------------------------- */

interface ChargerSave extends DrawSave {
  total?: number;
  claimed?: number[];
  term_start?:number;
  term_id?:number;
}

function chargerSave(player: Player): ChargerSave {
  const act = getActivitySave(player);
  if (!act.charger) {
    act.charger = { total: 0, claimed: [], free_at: 0, gold_date: '', gold_used: 0 };
    player.markDirty('activity');
  }
  return act.charger as ChargerSave;
}

/* ------------------------- 配置访问 ------------------------- */

interface PoolRow {
  term_id?: unknown;
  unique_id?: unknown;
  type?: unknown;
  item_id?: unknown;
  item_num?: unknown;
  number?: unknown;
  prob?: unknown;
  is_up?: unknown;
  group?: unknown;
  lib_id?: unknown;
  weight?: unknown;
  dec?: unknown;
  [k: string]: unknown;
}

interface TermRow {
  term_id?: unknown;
  unique_id?: unknown;
  normal_group?: unknown;
  single_gold_loss?: unknown;
  multi_gold_loss?: unknown;
  single_item_loss?: unknown;
  [k: string]: unknown;
}

function poolOf(ctx: GameContext, table: string, termId: number): PoolRow[] {
  return Object.values(ctx.world.deps.data.sheet<PoolRow>(table, '5')).filter((r) => Number(r.term_id ?? 0) === termId);
}

/** 心愿候选武将: 概率池 type=1(武将) 且 is_up=1（Python `_pj_wishes`） */
function pjWishes(pool: PoolRow[]): [number, number][] {
  return pool.filter((r) => Number(r.type ?? 0) === 1 && r.is_up).map((r) => [Number(r.item_id), Math.trunc(Number(r.item_num ?? 1))]);
}

function groupedRow(ctx: GameContext, table: string, term: TermRow, pool: PoolRow[]): PoolRow {
  const groups = Object.values(ctx.world.deps.data.sheet<PoolRow>(table, '2'))
    .filter(row => Number(row.group) === Number(term.normal_group));
  const group = rollWeighted(groups, row => Number(row.weight ?? 0));
  const row = group && rollWeighted(pool.filter(row => Number(row.type) === Number(group.type)), row => pctOf(row.prob));
  if (!row) throw new Error('抽奖奖池配置缺失');
  return row;
}

function drawTail(save: PjSave, now: number): Record<string, unknown> {
  const wish = save.wish ?? 0;
  return {
    left_free_times: -1,
    next_free_time: 0,
    wish_item_bid: wish,
    had_times: (save.had ?? {})[String(wish)] ?? 0,
    remain_stage: save.remain ?? PJ_GUARANTEE,
    remain_gold_draw_num: goldLeft(save, now),
    remain_draw_num: 999, // 道具抽不限次（元宝次数走 remain_gold_draw_num）
  };
}

function jadeStagePayload(save: JadeSave): Record<string, unknown> {
  return {
    cur_stage: save.total ?? 0,
    stage_list: stageList(save.total ?? 0, save.claimed ?? [], JADE_STAGES),
  };
}

function jadeDrawTail(save: JadeSave, now: number): Record<string, unknown> {
  const [leftFree, nextFree] = freeState(save, now);
  return {
    left_free_times: leftFree,
    next_free_time: nextFree,
    remain_draw_num: goldLeft(save, now),
    ...jadeStagePayload(save),
  };
}

/* ------------------------- 模块 ------------------------- */

export class ActivityDrawModule implements GameModule {
  readonly name = 'activityDraw';

  register(reg: ModuleRegistrar): void {
    const base = reg;
    const queries = new Set([30607, 30611, 19305, 19306]);
    const mutations = new Set([30608, 30609, 30610, 30612, 30613, 19307, 19308, 19309, 19310]);
    reg = { on: (cmd, handler) => base.on(cmd, ctx => {
      const player = ctx.session.player;
      if (!player) return handler(ctx);
      if ([30607, 30608, 30609, 30610].includes(cmd)) {
        try { assertPointDrawState(player); }
        catch (error) {
          ctx.world.log.error(`点将台存档异常，保留原档 S${cmd}: ${String(error)}`);
          const period = legacyDrawPeriod(ctx.world, 'point');
          const empty = { wish_item_bid: 0, had_times: 0, remain_stage: 0, left_free_times: -1, next_free_time: 0, remain_gold_draw_num: 0, remain_draw_num: 0 };
          ctx.session.send(cmd, cmd === 30607 ? { ...empty, term_id: period.id, end_time: ctx.world.now() - 1, wish_show_list: [], first_red_status: 0 }
            : cmd === 30610 ? { first_red_status: 0 }
              : { ...empty, res: 0, msg: '点将台存档异常，请联系管理员修复', base_id: 0, times: [1, 10].includes(Number(ctx.data.times)) ? Number(ctx.data.times) : 1 });
          return;
        }
      }
      if ([19305, 19306, 19307, 19308, 19309, 19310].includes(cmd)) {
        try { assertJadeDrawState(player); }
        catch (error) {
          ctx.world.log.error(`天工原石存档异常，保留原档 S${cmd}: ${String(error)}`);
          const period = legacyDrawPeriod(ctx.world, 'jade');
          const empty = { cur_stage: 0, stage_list: [], left_free_times: 0, next_free_time: 0, remain_draw_num: 0 };
          ctx.session.send(cmd, cmd === 19305 ? { ...empty, status: 0, unique_id: period.id, start_time: period.start, end_time: period.end, max_show_stage: 150, first_red_status: 0 }
            : cmd === 19306 ? { wish_show_list: [] } : cmd === 19310 ? { first_red_status: 0 }
              : { ...empty, res: 0, msg: '天工原石存档异常，请联系管理员修复', times: [1, 10].includes(Number(ctx.data.times)) ? Number(ctx.data.times) : 1, item_list: [] });
          return;
        }
      }
      if ([30611, 30612, 30613].includes(cmd)) {
        try { assertHorseDrawState(player); }
        catch (error) {
          ctx.world.log.error(`决胜马庄存档异常，保留原档 S${cmd}: ${String(error)}`);
          const period = horseDrawSchedule(ctx.world);
          const empty = { cur_stage: 0, stage_list: [], left_free_times: 0, next_free_time: 0, remain_draw_num: 0 };
          ctx.session.send(cmd, cmd === 30611 ? { ...empty, status: 0, term_id: period.config.term_id, end_time: period.end, up_list: [], max_show_stage: 150 }
            : { ...empty, res: 0, msg: '决胜马庄存档异常，请联系管理员修复', times: [1, 10].includes(Number(ctx.data.times)) ? Number(ctx.data.times) : 1 });
          return;
        }
      }
      if (queries.has(cmd)) {
        const session = Object.create(ctx.session), raw = player.read('activity');
        const activity = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
        session.player = previewPlayer(player, { activity });
        session.send = (response: number, payload: Record<string, unknown>) => ctx.session.send(response, payload);
        return handler({ ...ctx, session, reply: session.send });
      }
      if (!mutations.has(cmd)) return handler(ctx);
      const session = Object.create(ctx.session);
      let rejected: Record<string, unknown> | undefined;
      session.send = (response: number, payload: Record<string, unknown>) => {
        const saved = structuredClone(payload);
        if (response === cmd && saved.res === 0) { rejected = saved; return; }
        player.afterCommit(() => ctx.session.send(response, saved));
      };
      try {
        assertCommonActivityAuthority(ctx);
        player.commitMutation(() => {
          handler({ ...ctx, session, reply: session.send });
          if (rejected) throw new ActivityRequestRejected(rejected);
          player.afterCommit(() => pushRoleData(ctx.session));
        }); }
      catch (error) {
        if (error instanceof ActivityRequestRejected) { ctx.session.send(cmd, error.payload); return; }
        ctx.world.log.error(`活动抽奖保存失败 S${cmd}: ${String(error)}`);
        const saved = structuredClone(player.peek<ActivitySave>('activity') ?? {}), now = ctx.world.now();
        const pj = saved.pjsets as PjSave ?? {}, charger = saved.charger as ChargerSave ?? {}, jade = saved.jade as JadeSave ?? {};
        const tail = cmd === 30609 ? drawTail(pj, now)
          : cmd === 30612 ? { ...this.chargerPayload(charger), left_free_times: freeState(charger, now)[0],
            next_free_time: freeState(charger, now)[1], remain_draw_num: goldLeft(charger, now) }
          : cmd === 19308 ? { ...jadeDrawTail(jade, now), item_list: [] }
          : cmd === 30613 ? this.chargerPayload(charger) : cmd === 19309 ? jadeStagePayload(jade) : {};
        ctx.session.send(cmd, { res: 0, msg: error instanceof Error ? error.message : '操作保存失败，请重试',
          times: [1, 10].includes(Number(ctx.data.times)) ? Number(ctx.data.times) : 1, base_id: Number(ctx.data.base_id ?? 0),
          first_red_status: 0, ...tail });
      }
    }) };
    // 心愿寻宝（点将台）
    reg.on(NProto.S30607, (ctx) => this.onPjInfo(ctx));
    reg.on(NProto.S30608, (ctx) => this.onPjWish(ctx));
    reg.on(NProto.S30609, (ctx) => this.onPjDraw(ctx));
    reg.on(NProto.S30610, (ctx) => this.onPjRedRead(ctx));
    // 决胜马庄
    reg.on(NProto.S30611, (ctx) => this.onChargerInfo(ctx));
    reg.on(NProto.S30612, (ctx) => this.onChargerDraw(ctx));
    reg.on(NProto.S30613, (ctx) => this.onChargerStageClaim(ctx));
    // 天工原石
    reg.on(NProto.S19305, (ctx) => this.onDemonInfo(ctx));
    reg.on(NProto.S19306, (ctx) => this.onDemonWishList(ctx));
    reg.on(NProto.S19307, (ctx) => this.onDemonWishSet(ctx));
    reg.on(NProto.S19308, (ctx) => this.onDemonDraw(ctx));
    reg.on(NProto.S19309, (ctx) => this.onDemonStageClaim(ctx));
    reg.on(NProto.S19310, (ctx) => this.onDemonRedRead(ctx));
  }

  /* ============================ 30607-30610 心愿寻宝（点将台） ============================ */

  private onPjInfo(ctx: GameContext): void {
    const now = ctx.world.now();
    const player = ctx.session.player;
    if (!player) return;
    const previous=pjSave(player),period=legacyDrawPeriod(ctx.world,'point'),open=legacyDrawOpen(ctx.world,player,previous,'point',period);
    const save:PjSave=legacyDrawState(previous,'point',period),term=period.config;
    ctx.session.send(NProto.R30607, {
      term_id: Number(term.term_id ?? 0),
      end_time: open?period.end:now-1,
      wish_item_bid: save.wish ?? 0,
      wish_show_list: pjWishes(poolOf(ctx, 'point_hero_data', Number(term.term_id ?? 0))).map(([b, n]) => ({
        base_id: b,
        num: n,
        had_times: (save.had ?? {})[String(b)] ?? 0,
        limit_times: WISH_LIMIT,
      })),
      remain_stage: save.remain ?? PJ_GUARANTEE,
      left_free_times: -1,
      next_free_time: 0,
      remain_gold_draw_num: open?goldLeft(save, now):0,
      remain_draw_num: open?999:0,
      first_red_status: save.first_red ?? 0,
    });
  }

  private onPjWish(ctx: GameContext): void {
    const now = ctx.world.now();
    const player = ctx.session.player;
    if (!player) return;
    const baseId = Math.trunc(Number(ctx.data.base_id ?? 0));
    const previous=pjSave(player),period=legacyDrawPeriod(ctx.world,'point'),term=period.config;
    if(!legacyDrawOpen(ctx.world,player,previous,'point',period))throw Error('点将台未开放或已结束');
    const wishes = pjWishes(poolOf(ctx, 'point_hero_data', Number(term.term_id ?? 0))).map(([b]) => b);
    const fail = (msg: string): void => ctx.session.send(NProto.R30608, { res: 0, msg, base_id: baseId });
    if (!wishes.includes(baseId)) return fail('该武将不在心愿清单');
    const save:PjSave=legacyDrawState(previous,'point',period);
    getActivitySave(player).pjsets=save;
    save.wish = baseId;
    save.first_red = 1; // 已进过心愿界面, 红点消除
    player.markDirty('activity');
    ctx.session.send(NProto.R30608, { res: 1, msg: '', base_id: baseId });
  }

  private onPjDraw(ctx: GameContext): void {
    const now = ctx.world.now();
    const player = ctx.session.player;
    if (!player) return;
    const times = drawTimes(ctx.data.times);
    const previous=pjSave(player),period=legacyDrawPeriod(ctx.world,'point'),term=period.config;
    if(!legacyDrawOpen(ctx.world,player,previous,'point',period))throw Error('点将台未开放或已结束');
    const save:PjSave=legacyDrawState(previous,'point',period);
    const goldSingle = lossNum(term, 'single_gold_loss').num;
    const goldMulti = lossNum(term, 'multi_gold_loss').num;
    const itemBid = lossNum(term, 'single_item_loss').bid;
    const goldCost = times === 10 ? goldMulti : goldSingle;
    if(pjWishes(poolOf(ctx,'point_hero_data',period.id)).every(([bid])=>(save.had?.[String(bid)]??0)>=WISH_LIMIT))throw Error('本期心愿武将已达获取上限');
    const [err, goldSpent] = payDraw(save, times, itemBid, goldCost, player, now,-1);
    if (err) {
      ctx.session.send(NProto.R30609, { res: 0, msg: err, times, ...drawTail(save, ctx.world.now()) });
      return;
    }
    const pool = poolOf(ctx, 'point_hero_data', Number(term.term_id ?? 0));
    const wish = save.wish ?? 0;
    const wishBids = pjWishes(pool).map(([b]) => b);
    if(wish>0&&!wishBids.includes(wish))throw Error('心愿武将不在本期清单，请重新选择');
    getActivitySave(player).pjsets=save;
    const acc = newGrantAcc();
    if(goldSpent>0)grantPairsCtx(ctx,player,[{base_id:13,num:LEGACY_PAID_EXP*times}],acc);
    save.had ??= {};
    for (let i = 0; i < times; i++) {
      save.remain = (save.remain ?? PJ_GUARANTEE) - 1;
      const row = groupedRow(ctx, 'point_hero_data', term, pool);
      const heroHit = (row && Number(row.type ?? 0) === 1) || (save.remain ?? 0) <= 0;
      const available=wishBids.filter(bid=>(save.had![String(bid)]??0)<WISH_LIMIT);
      const wishValid=wish>0&&available.includes(wish);
      if (heroHit && available.length > 0) {
        // 抽到武将必是心愿武将（官方 desc）; 无心愿则随机 UP 武将
        const bid = wishValid ? wish : available[Math.floor(Math.random() * available.length)];
        save.had![String(bid)] = (save.had![String(bid)] ?? 0) + 1;
        const wishRow = pool.find(r => Number(r.item_id) === bid && Number(r.type) === 1);
        if (!wishRow) throw new Error('心愿奖励配置缺失');
        grantPairsCtx(ctx, player, [{ base_id: bid, num: Number(wishRow.item_num) }], acc);
        save.remain = PJ_GUARANTEE; // 获得心愿武将, 保底重置
      } else if (row) {
        grantPairsCtx(ctx, player, [{ base_id: Number(row.item_id), num: Math.trunc(Number(row.item_num ?? 1)) }], acc);
      }
    }
    player.markDirty('activity');
    new BagModule().pushChange(ctx,StorageType.backpack);
    finishDraw(ctx, player, acc, goldSpent);
    ctx.session.send(NProto.R30609, { res: 1, msg: '', times, ...drawTail(save, ctx.world.now()) });
  }

  private onPjRedRead(ctx: GameContext): void {
    const now = ctx.world.now();
    const player = ctx.session.player;
    if (!player) return;
    const previous=pjSave(player),period=legacyDrawPeriod(ctx.world,'point');
    if(!legacyDrawOpen(ctx.world,player,previous,'point',period))throw Error('点将台未开放或已结束');
    const save:PjSave=legacyDrawState(previous,'point',period);getActivitySave(player).pjsets=save;
    save.first_red = 1;
    player.markDirty('activity');
    ctx.session.send(NProto.R30610, { first_red_status: 1 });
  }

  /* ============================ 30611-30613 决胜马庄（升星冲刺） ============================ */

  private chargerPayload(save: ChargerSave): Record<string, unknown> {
    return {
      cur_stage: save.total ?? 0,
      stage_list: stageList(save.total ?? 0, save.claimed ?? [], HORSE_STAGES),
    };
  }

  private onChargerInfo(ctx: GameContext): void {
    const now = ctx.world.now();
    const player = ctx.session.player;
    if (!player) return;
    const saved = chargerSave(player),period=horseDrawSchedule(ctx.world),open=horseDrawOpen(ctx.world,player,saved,period);
    const save:ChargerSave=horseDrawState(saved,period),term=period.config;
    const [leftFree, nextFree] = freeState(save, now);
    const ups = poolOf(ctx, 'horse_draw_data', Number(term.term_id ?? 0)).filter((r) => r.is_up);
    ctx.session.send(NProto.R30611, {
      status: open?1:0,
      term_id: Number(term.term_id ?? 0),
      end_time: period.end,
      up_list: ups.map((r) => ({ up_item_bid: Number(r.item_id) })),
      max_show_stage: HORSE_STAGES[HORSE_STAGES.length - 1][0],
      left_free_times: open?leftFree:0,
      next_free_time: nextFree,
      remain_draw_num: goldLeft(save, now),
      ...this.chargerPayload(save),
    });
  }

  private onChargerDraw(ctx: GameContext): void {
    const now = ctx.world.now();
    const player = ctx.session.player;
    if (!player) return;
    const times = drawTimes(ctx.data.times);
    const previous=chargerSave(player),period=horseDrawSchedule(ctx.world);
    if(!horseDrawOpen(ctx.world,player,previous,period))throw Error('决胜马庄未开放或已结束');
    const save:ChargerSave=horseDrawState(previous,period),term=period.config;
    if ((save.total ?? 0) + times > 32767) throw Error('本期抽奖次数已达上限');
    const goldSingle = lossNum(term, 'single_gold_loss').num;
    const goldMulti = lossNum(term, 'multi_gold_loss').num;
    const itemBid = lossNum(term, 'single_item_loss').bid;
    const [err, goldSpent] = payDraw(save, times, itemBid, times === 10 ? goldMulti : goldSingle, player, now);
    const [leftFree, nextFree] = freeState(save, now);
    const tail = {
      times,
      left_free_times: leftFree,
      next_free_time: nextFree,
      remain_draw_num: goldLeft(save, now),
    };
    if (err) {
      throw Error(err);
    }
    getActivitySave(player).charger=save;player.markDirty('activity');
    const pool = poolOf(ctx, 'horse_draw_data', Number(term.term_id ?? 0));
    const acc = newGrantAcc();
    if(goldSpent>0){if(!Number.isSafeInteger(HORSE_PAID_GRASS)||HORSE_PAID_GRASS<=0)throw Error('相马附赠青草配置无效');grantPairsCtx(ctx,player,[{base_id:75,num:HORSE_PAID_GRASS*times}],acc);}
    for (let i = 0; i < times; i++) {
      const row = groupedRow(ctx, 'horse_draw_data', term, pool);
      if (row) grantPairsCtx(ctx, player, [{ base_id: Number(row.item_id), num: Math.trunc(Number(row.item_num ?? 1)) }], acc);
    }
    save.total = (save.total ?? 0) + times;
    player.markDirty('activity');
    new BagModule().pushChange(ctx,StorageType.backpack);
    finishDraw(ctx, player, acc, goldSpent);
    ctx.session.send(NProto.R30612, { res: 1, msg: '', ...this.chargerPayload(save), ...tail });
  }

  private onChargerStageClaim(ctx: GameContext): void {
    const now = ctx.world.now();
    const player = ctx.session.player;
    if (!player) return;
    const stage = Number(ctx.data.stage);
    const previous=chargerSave(player),period=horseDrawSchedule(ctx.world);
    if(!horseDrawOpen(ctx.world,player,previous,period))throw Error('决胜马庄未开放或已结束');
    const save:ChargerSave=horseDrawState(previous,period);
    const stg = HORSE_STAGES.find(([s]) => s === stage);
    const payload = this.chargerPayload(save);
    const fail = (msg: string): void => ctx.session.send(NProto.R30613, { res: 0, msg, ...payload });
    if (!stg) return fail('阶段不存在');
    if ((save.claimed ?? []).includes(stage)) return fail('该阶段奖励已领取');
    if ((save.total ?? 0) < stage) return fail('抽奖次数不足');
    getActivitySave(player).charger=save;player.markDirty('activity');
    const pairs = stg[1].map(([base_id, num]) => ({ base_id, num }));
    const acc = newGrantAcc();
    grantPairsCtx(ctx, player, pairs, acc);
    (save.claimed ??= []).push(stage);
    player.markDirty('activity');
    new BagModule().pushChange(ctx,StorageType.backpack);
    ctx.session.send(NProto.R30613, { res: 1, msg: '', ...this.chargerPayload(save) });
    popupPairs(ctx, pairs);
  }

  /* ============================ 19305-19310 天工原石（天工原石框架） ============================ */

  private jadeCfg(ctx: GameContext): TermRow {
    return legacyDrawPeriod(ctx.world,'jade').config;
  }

  private activeJade(ctx:GameContext,player:Player):JadeSave {
    const previous=jadeSave(player),period=legacyDrawPeriod(ctx.world,'jade');
    if(!legacyDrawOpen(ctx.world,player,previous,'jade',period))throw Error('天工原石未开放或已结束');
    const save:JadeSave=legacyDrawState(previous,'jade',period);
    getActivitySave(player).jade=save;player.markDirty('activity');return save;
  }

  private jadeLibs(ctx: GameContext, group: unknown): PoolRow[] {
    return Object.values(ctx.world.deps.data.sheet<PoolRow>('activity_jade_draw_data', '3')).filter((r) => Number(r.group ?? 0) === Number(group ?? 0));
  }

  private jadePool(ctx: GameContext, uid: unknown): PoolRow[] {
    return Object.values(ctx.world.deps.data.sheet<PoolRow>('activity_jade_draw_data', '6')).filter((r) => Number(r.unique_id ?? 0) === Number(uid ?? 0));
  }

  private jadeCandidates(ctx: GameContext, lib: PoolRow, pool: PoolRow[]): PoolRow[] {
    const rows = pool.filter(row => Number(row.type) === Number(lib.type));
    if (Number(lib.type) !== 1) return rows;
    const name = String(lib.dec ?? '');
    return rows.filter(row => {
      const item = ctx.world.deps.data.record<{ name?: string; type?: number }>('item_data', 'get_data', Number(row.item_id));
      if (name.includes('属性')) return Number(item?.type) >= 1 && Number(item?.type) <= 4;
      const kind = ['青龙', '白虎', '朱雀', '玄武'].find(value => name.includes(value));
      return !!kind && String(item?.name ?? '').startsWith(kind);
    });
  }

  private onDemonInfo(ctx: GameContext): void {
    const now = ctx.world.now();
    const player = ctx.session.player;
    if (!player) return;
    const previous=jadeSave(player),period=legacyDrawPeriod(ctx.world,'jade'),open=legacyDrawOpen(ctx.world,player,previous,'jade',period);
    const save:JadeSave=legacyDrawState(previous,'jade',period),cfg=period.config;
    const [leftFree, nextFree] = freeState(save, now);
    ctx.session.send(NProto.R19305, {
      status: open?1:0,
      unique_id: Number(cfg.unique_id ?? 0),
      start_time: period.start,
      end_time: period.end,
      max_show_stage: JADE_STAGES[JADE_STAGES.length - 1][0],
      left_free_times: open?leftFree:0,
      next_free_time: nextFree,
      remain_draw_num: goldLeft(save, now),
      first_red_status: save.first_red ?? 0,
      ...jadeStagePayload(save),
    });
  }

  private onDemonWishList(ctx: GameContext): void {
    const now = ctx.world.now();
    const player = ctx.session.player;
    if (!player) return;
    const previous=jadeSave(player),period=legacyDrawPeriod(ctx.world,'jade');
    const save:JadeSave=legacyDrawState(previous,'jade',period);
    const cfg = this.jadeCfg(ctx);
    const pool = this.jadePool(ctx, cfg.unique_id);
    const wish = save.wish ?? {};
    const libs: Record<string, unknown>[] = [];
    for (const lib of this.jadeLibs(ctx, cfg.normal_group)) {
      libs.push({
        lib_id: Number(lib.lib_id),
        lib_name: String(lib.dec ?? ''),
        items: [...new Map(this.jadeCandidates(ctx, lib, pool).map(row => [Number(row.item_id), row])).values()]
          .map((r) => ({
            base_id: Number(r.item_id),
            is_wish: Number(wish[String(lib.lib_id)] ?? 0) === Number(r.item_id) ? 1 : 0,
          })),
      });
    }
    ctx.session.send(NProto.R19306, { wish_show_list: libs });
  }

  private onDemonWishSet(ctx: GameContext): void {
    const now = ctx.world.now();
    const player = ctx.session.player;
    if (!player) return;
    const save = this.activeJade(ctx,player);
    save.wish ??= {};
    const cfg = this.jadeCfg(ctx);
    const pool = this.jadePool(ctx, cfg.unique_id);
    const valid = new Map<string, number[]>();
    for (const lib of this.jadeLibs(ctx, cfg.normal_group)) {
      valid.set(String(lib.lib_id), this.jadeCandidates(ctx, lib, pool).map((r) => Number(r.item_id)));
    }
    const list = Array.isArray(ctx.data.wish_show_list) ? (ctx.data.wish_show_list as Record<string, unknown>[]) : [];
    const seen = new Set<string>();
    for (const entry of list) {
      const libId = String(Number(entry.lib_id));
      const bid = Number(entry.base_id);
      if (seen.has(libId) || !valid.has(libId) || !Number.isSafeInteger(bid) || (bid !== 0 && !valid.get(libId)!.includes(bid)))
        throw new Error('心愿与玉石库不匹配');
      seen.add(libId);
      if (bid) save.wish![libId] = bid; else delete save.wish![libId];
    }
    save.first_red = 1;
    player.markDirty('activity');
    ctx.session.send(NProto.R19307, { res: 1, msg: '' });
  }

  private onDemonDraw(ctx: GameContext): void {
    const now = ctx.world.now();
    const player = ctx.session.player;
    if (!player) return;
    const times = drawTimes(ctx.data.times);
    const save = this.activeJade(ctx,player);
    const cfg = this.jadeCfg(ctx);
    if ((save.total ?? 0) + times > 32767) throw Error('本期抽奖次数已达上限');
    const goldSingle = lossNum(cfg, 'single_gold_loss').num;
    const goldMulti = lossNum(cfg, 'multi_gold_loss').num;
    const itemBid = lossNum(cfg, 'single_item_loss').bid;
    const recovery=Number(ctx.world.deps.data.records<any>('activity_jade_draw_data','1').find(r=>r.id===3)?.val);
    const [err, goldSpent] = payDraw(save, times, itemBid, times === 10 ? goldMulti : goldSingle, player, now,recovery);
    if (err) {
      throw Error(err);
    }
    const libs = this.jadeLibs(ctx, cfg.normal_group);
    const pool = this.jadePool(ctx, cfg.unique_id);
    const wish = save.wish ?? {};
    const acc = newGrantAcc();
    if(goldSpent>0)grantPairsCtx(ctx,player,[{base_id:13,num:LEGACY_PAID_EXP*times}],acc);
    const itemList: { base_id: number }[] = [];
    for (let i = 0; i < times; i++) {
      const libRow = rollWeighted(libs, row => Number(row.weight ?? 0));
      if (libRow) {
        const cands = this.jadeCandidates(ctx, libRow, pool);
        const wished = Number(wish[String(libRow.lib_id)] ?? 0);
        const row = rollWeighted(cands, r => pctOf(r.prob) * (Number(r.item_id) === wished ? 2 : 1));
        if (row) {
          const bid = Number(row.item_id);
          grantPairsCtx(ctx, player, [{ base_id: bid, num: Math.trunc(Number(row.number ?? 1)) }], acc);
          itemList.push({ base_id: bid });
        } else throw new Error('玉石奖池配置缺失');
      } else throw new Error('玉石库配置缺失');
    }
    save.total = (save.total ?? 0) + times;
    player.markDirty('activity');
    new BagModule().pushChange(ctx,StorageType.backpack);
    finishDraw(ctx, player, acc, goldSpent);
    ctx.session.send(NProto.R19308, { res: 1, msg: '', times, item_list: itemList, ...jadeDrawTail(save, ctx.world.now()) });
  }

  private onDemonStageClaim(ctx: GameContext): void {
    const now = ctx.world.now();
    const player = ctx.session.player;
    if (!player) return;
    const stage = Math.trunc(Number(ctx.data.stage ?? 0));
    const save = this.activeJade(ctx,player);
    const stg = JADE_STAGES.find(([s]) => s === stage);
    const payload = jadeStagePayload(save);
    const fail = (msg: string): void => ctx.session.send(NProto.R19309, { res: 0, msg, ...payload });
    if (!stg) return fail('阶段不存在');
    if ((save.claimed ?? []).includes(stage)) return fail('该阶段奖励已领取');
    if ((save.total ?? 0) < stage) return fail('抽奖次数不足');
    const pairs = stg[1].map(([base_id, num]) => ({ base_id, num }));
    const acc = newGrantAcc();
    grantPairsCtx(ctx, player, pairs, acc);
    (save.claimed ??= []).push(stage);
    player.markDirty('activity');
    new BagModule().pushChange(ctx,StorageType.backpack);
    ctx.session.send(NProto.R19309, { res: 1, msg: '', ...jadeStagePayload(save) });
    popupPairs(ctx, pairs);
  }

  private onDemonRedRead(ctx: GameContext): void {
    const now = ctx.world.now();
    const player = ctx.session.player;
    if (!player) return;
    const save = this.activeJade(ctx,player);
    save.first_red = 1;
    player.markDirty('activity');
    ctx.session.send(NProto.R19310, { first_red_status: 1 });
  }
}
