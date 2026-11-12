/** Tavern recruitment (30401/30402), using the BWXX client's currency contract. */
import type { GameContext, GameModule, ModuleRegistrar } from '../types.ts';
import { NProto } from '../../protocol/consts.ts';
import type { Player } from '../player.ts';
import { countItem, removeItem } from '../services/item.ts';
import { getWallet, getRes, costRes, addRes, ResType } from '../services/wallet.ts';
import { RES_ATTR } from '../services/attrs.ts';
import { addHero, HeroModule, getHeroes, heroCapacity} from './hero.ts';
import { broadcastSystem } from './chat.ts';
import { dailyTaskProgress, DAILY_TASK } from './dailyTask.ts';
import { bumpVipTask } from './recharge.ts';
import {recordSevenGoal,observeSevenGoal} from '../services/sevenGoalProgress.ts';
import { pushRoleData } from './role.ts';
import { previewPlayer } from '../services/previewPlayer.ts';
import { assertRecruitState, type RecruitSave } from '../services/recruitState.ts';

const ITEM_WAR = 1000070;
const ITEM_FAMOUS = 1000080;
const RES_FRIEND = RES_ATTR.energy;
// Both reference packets resolve to the same 05:00 China-time boundary.
const DAY_SEC = 86400;
function freeDue(lastDraw: number): number {
  if (!lastDraw) return 0;
  const offset = 3 * 3600; // UTC+8 minus the 05:00 reset hour.
  return (Math.floor((lastDraw + offset) / DAY_SEC) + 1) * DAY_SEC - offset;
}
const FAMOUS_PITY = 30;
function getSave(player: Player): RecruitSave {
  assertRecruitState(player);
  return player.get<RecruitSave>('recruit', () => ({ warFreeAt: 0, famousFreeAt: 0, pityCount: 0 }));
}
const TABS: Record<number, { name: string; minStar: number }> = {
  1: { name: '战将招募', minStar: 1 },
  2: { name: '友情招募', minStar: 2 },
  3: { name: '名将招募', minStar: 3 },
  4: { name: '积分召唤', minStar: 5 },
};
// RecruitDesUiSkin publishes the probabilities for each independent pool.
const STAR_WEIGHTS: Record<number, Record<number, number>> = {
  1: { 1: 5300, 2: 3600, 3: 910, 4: 150, 5: 40 },
  2: { 2: 3550, 3: 5000, 4: 1350, 5: 100 },
  3: { 3: 8000, 4: 1500, 5: 500 },
  4: { 5: 10000 },
};
const DRAW_SCORE: Record<number, number> = { 1: 1, 2: 2, 3: 20 };
type Pick = { id: number; star: number; name: string };

export class RecruitModule implements GameModule {
  readonly name = 'recruit';
  register(reg: ModuleRegistrar): void {
    reg.on(NProto.S30401, ctx => this.onInfo(ctx));
    reg.on(NProto.S30402, ctx => this.onDraw(ctx));
  }
  onEnter(ctx: GameContext): void { this.onInfo(ctx); }
  private onInfo(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    try { assertRecruitState(player); }
    catch (error) {
      ctx.world.log.error(`招募信息存档异常 rid=${player.rid}: ${(error as Error).message}`);
      return;
    }
    if (getWallet(previewPlayer(player)).res[String(RES_ATTR.call_score_max)] !== 1000) {
      try {
        player.commitMutation(() => {
          // This is a fixed native exchange threshold, not a grant or a delta from corrupt saved data.
          getWallet(player).res[String(RES_ATTR.call_score_max)] = 1000;
          player.markDirty('wallet');
        });
      } catch (error) {
        ctx.world.log.error(`招募积分初始化失败 rid=${player.rid}: ${(error as Error).message}`);
        return;
      }
      pushRoleData(ctx.session);
    }
    ctx.session.send(NProto.R30401, this.infoPayload(ctx, previewPlayer(player)));
  }
  private infoPayload(ctx: GameContext, player: Player): Record<string, number> {
    const save = getSave(player);
    const now = ctx.world.now();
    const war = freeDue(save.warFreeAt ?? 0);
    const famous = freeDue(save.famousFreeAt ?? 0);
    return {
      free_war: war <= now ? 1 : 0, free_famous: famous <= now ? 1 : 0,
      next_war_time: Math.max(0, war - now), next_famous_time: Math.max(0, famous - now),
      war_item_count: countItem(player, ITEM_WAR), famous_item_count: countItem(player, ITEM_FAMOUS),
      flag: 0, init_left_times: Math.max(0, FAMOUS_PITY - (save.pityCount ?? 0)),
    };
  }
  private tail(ctx: GameContext, player: Player): Record<string, number> {
    const { next_war_time, next_famous_time, flag, init_left_times } = this.infoPayload(ctx, player);
    return { next_war_time, next_famous_time, flag, init_left_times };
  }
  private onDraw(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const type = Number(ctx.data.type);
    const times = Number(ctx.data.times);
    try { assertRecruitState(player); }
    catch (error) {
      ctx.world.log.error(`招募结算存档异常 rid=${player.rid}: ${(error as Error).message}`);
      ctx.session.send(NProto.R30402, {
        res: 0, msg: '招募存档异常，请联系管理员修复',
        type: Number.isSafeInteger(type) && type >= 0 && type <= 255 ? type : 0,
        change_list: [], next_war_time: 0, next_famous_time: 0, flag: 0, init_left_times: 0,
      });
      return;
    }
    const view = previewPlayer(player);
    const tab = TABS[type];
    const fail = (msg: string) => ctx.session.send(NProto.R30402, {
      res: 0, msg, type: Number.isSafeInteger(type) && type >= 0 && type <= 255 ? type : 0,
      change_list: [], ...this.tail(ctx, view),
    });
    if (!tab || (times !== 1 && times !== 10) || (type === 4 && times !== 1)) return fail('参数错误');
    if (type === 4 && getRes(view, RES_ATTR.money) < 100) return fail('累计充值100元方可招募');
    if (type === 4 && getRes(view, RES_ATTR.call_score) < 1000) return fail('招募积分不足');
    const heroes = getHeroes(view);
    if (heroes.heroes.length + times > heroCapacity(view)) return fail('武将背包剩余空间不足');
    const pool = this.pool(ctx, tab.minStar);
    if (!pool.length) return fail('卡池为空');
    const save = getSave(view);
    const now = ctx.world.now();
    const isFree = times === 1 && (type === 1 ? freeDue(save.warFreeAt ?? 0) <= now
      : type === 3 ? freeDue(save.famousFreeAt ?? 0) <= now : false);
    const item = type === 1 ? ITEM_WAR : ITEM_FAMOUS;
    const useItem = !isFree && (type === 1 || type === 3) && countItem(view, item) >= times;
    const currency = type === 4 ? RES_ATTR.call_score : type === 2 ? RES_FRIEND : ResType.gold;
    const cost = isFree ? 0 : useItem ? times : type === 4 ? 1000 : type === 2 ? times * 100 : times === 10 ? 2000 : 220;
    if (!isFree && !useItem && (type === 1 || getRes(view, currency) < cost)) {
      return fail(type === 1 ? '十年杜康不足' : type === 2 ? '友情点不足' : `元宝不足（需要 ${cost}）`);
    }
    // R12011 balances are uint32; validate the whole grant/spend before truncating raw wallet values.
    const changes = new Map<number,number>();
    if (!isFree && !useItem) changes.set(currency,-cost);
    if (DRAW_SCORE[type]) changes.set(RES_ATTR.call_score,(changes.get(RES_ATTR.call_score) ?? 0)+DRAW_SCORE[type]*times);
    if (type === 3) changes.set(RES_ATTR.hero_exp,5000*times);
    for (const [attr,delta] of changes) {
      const raw = getWallet(view).res[String(attr)], balance = raw === undefined ? 0 : raw;
      if (typeof balance !== 'number' || !Number.isSafeInteger(balance) || balance < 0 || balance > 0xffffffff ||
          balance+delta < 0 || balance+delta > 0xffffffff) {
        const label = attr===RES_ATTR.call_score?'招募积分':attr===RES_ATTR.hero_exp?'武将经验':attr===RES_ATTR.energy?'友情点':'元宝';
        return fail(label+'余额异常或超过上限');
      }
    }
    const change: { base_id: number }[] = [];
    const fiveStars: Pick[] = [];
    try {
      player.commitMutation(() => {
        const save = getSave(player);
        if (!isFree) {
          const paid = useItem ? removeItem(player, item, cost)
            : costRes(player, currency, cost);
          if (!paid) throw new Error('招募资源不足');
        }
        if (type === 3) addRes(player, RES_ATTR.hero_exp, 5000 * times);
        if (DRAW_SCORE[type]) addRes(player, RES_ATTR.call_score, DRAW_SCORE[type] * times);
        if (getRes(player, RES_ATTR.call_score_max) !== 1000) {
          addRes(player, RES_ATTR.call_score_max, 1000 - getRes(player, RES_ATTR.call_score_max));
        }
        for (let i = 0; i < times; i++) {
          const first = type === 1 && !save.warFirst && i === 0;
          const pity = type === 3 && (save.pityCount ?? 0) + 1 >= FAMOUS_PITY;
          const pick = first ? pool.find(h => h.id === 303010) ?? this.roll(pool, type)
            : pity ? this.pickStar(pool, 5) ?? this.roll(pool, type) : this.roll(pool, type);
          if (!addHero(player, pick.id, 1, pick.star)) throw new Error('武将背包剩余空间不足');
          if (type === 3) save.pityCount = pick.star >= 5 ? 0 : (save.pityCount ?? 0) + 1;
          if (type === 1) save.warFirst = 1;
          if (pick.star >= 5) fiveStars.push(pick);
          change.push({ base_id: pick.id });
        }
        if (isFree) {
          if (type === 1) save.warFreeAt = now;
          else save.famousFreeAt = now;
        }
        player.markDirty('recruit');
        dailyTaskProgress(player, DAILY_TASK.tavernRecruit, times);
        if (type === 3) bumpVipTask(player, 'recruitFamous', times);
        if (type === 1) recordSevenGoal(ctx, 'warRecruit', times);
        observeSevenGoal(ctx);
        player.afterCommit(() => {
          if (fiveStars.length) broadcastSystem(ctx,
            `在【${tab.name}】中获得了 ${fiveStars.map(h => `${h.star}★ ${h.name} ×1`).join('、')}！`, player.name);
        });
      });
    } catch (e) {
      ctx.world.log.error(`招募结算失败 rid=${player.rid}: ${(e as Error).message}`);
      return fail('招募结算失败，请重试');
    }
    // Native success builds the again-draw balance immediately from RoleInfo.
    pushRoleData(ctx.session);
    ctx.session.send(NProto.R30402, { res: 1, msg: '', type, change_list: change, ...this.tail(ctx, player) });
    new HeroModule().pushList(ctx.session);
    this.onInfo(ctx);
  }
  private pool(ctx: GameContext, minStar: number): Pick[] {
    return Object.entries(ctx.world.deps.data.sheet<Record<string, unknown>>('hero_data', 'heroBase'))
      .filter(([id, r]) => Number.isSafeInteger(Number(id)) && Number(r.star) >= minStar && Number(r.star) <= 5 &&
        Number(r.realm) !== 5 && !Number(r.is_hidden ?? 0))
      .map(([id, r]) => ({ id: Number(id), star: Number(r.star), name: String(r.name ?? '') }));
  }
  private roll(pool: Pick[], type: number): Pick {
    const weights = STAR_WEIGHTS[type];
    const byStar = new Map<number, Pick[]>();
    for (const h of pool) {
      if (!byStar.has(h.star)) byStar.set(h.star, []);
      byStar.get(h.star)!.push(h);
    }
    const total = [...byStar.keys()].reduce((sum, star) => sum + (weights[star] ?? 0), 0);
    let roll = Math.random() * total;
    for (const [star, list] of byStar) {
      roll -= weights[star] ?? 0;
      if (roll < 0) return list[Math.floor(Math.random() * list.length)];
    }
    return pool[pool.length - 1];
  }
  private pickStar(pool: Pick[], star: number): Pick | null {
    const list = pool.filter(h => h.star === star);
    return list.length ? list[Math.floor(Math.random() * list.length)] : null;
  }
}
