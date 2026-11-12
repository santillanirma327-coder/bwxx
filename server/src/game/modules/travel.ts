/** 游历30201..30205。每天2次免费刷新，其后用券1000160或30元宝。
 * 派遣按配置分钟计时，活动1401期间九折。队伍集合分别满足星级和阵营条件。
 * 扣费、事件和奖励原子保存；成功回包/弹窗提交后发送。奖励及稀有度权重暂保留本地值。
 */
import type { GameContext, GameModule, ModuleRegistrar } from '../types.ts';
import { NProto } from '../../protocol/consts.ts';
import type { Player } from '../player.ts';
import { grantByDesc, parseDescriptors, pushGainPopup } from '../services/rewards.ts';
import { addRes, costRes, getRes } from '../services/wallet.ts';
import { RES_ATTR } from '../services/attrs.ts';
import { getHeroes } from './hero.ts';
import { BagModule, StorageType } from './bag.ts';
import { countItem, removeItem } from '../services/item.ts';
import { dailyTaskProgress, DAILY_TASK } from './dailyTask.ts';
import { registerSystemPush, markSystemDirty, qctx } from '../services/systemSync.ts';
import { bumpVipTask } from './recharge.ts';
import { recordGameplayAchievement } from '../services/achievementProgress.ts';
import { assertTravelState, TravelStateError } from '../services/travelState.ts';
import {recordSevenGoal} from '../services/sevenGoalProgress.ts';

class TravelRejection extends Error {
  cmd: number;
  payload: Record<string, unknown>;
  constructor(cmd: number, payload: Record<string, unknown>) { super('Travel request rejected'); this.cmd = cmd; this.payload = payload; }
}

const MAX_EVENTS = 6;
const FREE_REFRESH_PER_DAY = 2;
const REFRESH_VOUCHER = 1000160;
const REFRESH_GOLD = 30;
// Existing VIP completion threshold; color/trigger alignment is a separate pending verification.
const TRAVEL_ORANGE_RARE_ID = 4;
interface TravelEvent {
  id: number; base_id: number; rare_id: number; hero_ids: number[]; cond_ids?: number[];
  accept_time: number; finish_time: number; done: boolean;
}
interface TravelSave {
  events: TravelEvent[]; seq: number; freeUsed: number; lastRefresh: number; finished: number[]; day: string;
}
function dayOf(now: number): string {
  return new Date((now + 8 * 3600) * 1000).toISOString().slice(0, 10);
}
function getSave(player: Player, now: number): TravelSave {
  const day = dayOf(now);
  const s = player.get<TravelSave>('travel', () => ({ events: [], seq: 1, freeUsed: 0, lastRefresh: 0, finished: [], day }));
  const parts = String(s.day ?? '').split('-').map(Number);
  const previous = parts.length === 3 && parts.every(Number.isFinite)
    ? `${parts[0]}-${String(parts[1]).padStart(2, '0')}-${String(parts[2]).padStart(2, '0')}` : day;
  if (day > previous) { s.day = day; s.freeUsed = 0; }
  else s.day = previous;
  s.freeUsed = Math.max(0, Math.trunc(Number(s.freeUsed) || 0));
  return s;
}
function parseCondWeighted(raw: unknown): { id: number; w: number }[] {
  if (typeof raw !== 'string') return [];
  return [...raw.matchAll(/\{\s*(\d+)\s*,\s*(-?\d+)\s*\}/g)]
    .map(m => ({ id: Number(m[1]), w: Math.max(1, Number(m[2])) }));
}
export const MAX_TRAVEL_VALUE = 22000;
export function addTravelCapped(player: Player, value: number): number {
  if (!(value > 0)) return 0;
  const add = Math.min(Math.max(0, MAX_TRAVEL_VALUE - getRes(player, RES_ATTR.travel)), Math.trunc(value));
  if (add > 0) addRes(player, RES_ATTR.travel, add);
  return add;
}
export function clampTravelValue(player: Player): number {
  const cur = getRes(player, RES_ATTR.travel);
  if (cur <= MAX_TRAVEL_VALUE) return cur;
  addRes(player, RES_ATTR.travel, MAX_TRAVEL_VALUE - cur);
  return MAX_TRAVEL_VALUE;
}

export class TravelModule implements GameModule {
  readonly name = 'travel';
  register(reg: ModuleRegistrar): void {
    const base = reg;
    reg = { on: (cmd, handler) => base.on(cmd, ctx => this.mutate(ctx, handler)) };
    registerSystemPush('travel', session => this.mutate(qctx(session), ctx => this.onList(ctx)));
    reg.on(NProto.S30201, ctx => this.onList(ctx));
    reg.on(NProto.S30202, ctx => this.onDispatch(ctx));
    reg.on(NProto.S30203, ctx => this.onClaim(ctx));
    reg.on(NProto.S30204, ctx => this.onRefresh(ctx));
    reg.on(NProto.S30205, ctx => this.onFinished(ctx));
  }
  private mutate(ctx: GameContext, handler: (ctx: GameContext) => unknown): void {
    const player = ctx.session.player;
    if (!player) return;
    const session = Object.create(ctx.session);
    session.send = (cmd: number, payload: Record<string, unknown>) => {
      const copy = structuredClone(payload);
      if (cmd === ctx.cmd && copy.res === 0) throw new TravelRejection(cmd, copy);
      player.afterCommit(() => ctx.session.send(cmd, copy));
    };
    try {
      assertTravelState(ctx);
      player.commitMutation(() => {
        handler({ ...ctx, session });
        // Includes initial generation, legacy condition repair and daily rollover during queries.
        player.markDirty('travel');
      });
    } catch (error) {
      if (error instanceof TravelRejection) { ctx.session.send(error.cmd, error.payload); return; }
      ctx.world.log.error(`游历保存失败 rid=${player.rid}: ${String(error)}`);
      ctx.session.send(ctx.cmd || NProto.R30201, { res: 0, msg: error instanceof TravelStateError ? error.message : '游历保存失败，请重试', id: Number(ctx.data.id) || 0,
        finish_time: 0, hero_id_list: [], event_list: [], finish_list: [], exe_id_list: [], left_ref_times: 0, is_activity_open: 0 });
    }
  }
  onEnter(ctx: GameContext): void {
    if (!ctx.session.player) return;
    try { assertTravelState(ctx, ['wallet']); clampTravelValue(ctx.session.player); }
    catch (error) { ctx.world.log.error(`游历登录资源校验失败 rid=${ctx.session.player.rid}: ${String(error)}`); }
  }
  private rareCfg(ctx: GameContext): Record<string, any> { return ctx.world.deps.data.sheet('travel_data', '1'); }
  private eventCfg(ctx: GameContext): Record<string, any> { return ctx.world.deps.data.sheet('travel_data', '2'); }
  private condCfg(ctx: GameContext): Record<string, any> { return ctx.world.deps.data.sheet('travel_data', '4'); }
  // Missing opening time is closed, rather than making every dispatch discounted forever.
  private activityOpen(ctx: GameContext): boolean {
    const opened = Number(ctx.world.deps.config.openTime);
    if (!Number.isFinite(opened) || opened <= 0) return false;
    const at = (raw: any): number => {
      const d = Number(raw?.open_day?.['0']), sec = Number(raw?.open_day?.['1']);
      return Number.isInteger(d) && d > 0 && Number.isFinite(sec) && sec >= 0 && sec < 86400
        ? opened + (d - 1) * 86400 + sec : NaN;
    };
    const now = ctx.world.now();
    return ctx.world.deps.data.records<any>('activity_data', '2').some(row =>
      Number(row.activity_id) === 1401 && now >= at(row.start_time) && now <= at(row.end_time));
  }
  private rollEvent(ctx: GameContext): { base_id: number; rare_id: number } | null {
    const all = Object.values(this.eventCfg(ctx));
    if (!all.length) return null;
    const weight = (e: any) => Math.max(1, 60 - Number(e.rare_id ?? 1) * 9);
    let r = Math.random() * all.reduce((n, e) => n + weight(e), 0);
    const pick = all.find(e => (r -= weight(e)) <= 0) ?? all[all.length - 1];
    return { base_id: Number(pick.base_id), rare_id: Number(pick.rare_id) };
  }
  private rollCondIds(ctx: GameContext, rareId: number): number[] {
    const rare = this.rareCfg(ctx)[String(rareId)] ?? {};
    const fields = [rare.first_condition, rare.second_condition, rare.third_condition, rare.fourth_condition];
    const out: number[] = [];
    for (let i = 0; i < Number(rare.number); i++) {
      const opts = parseCondWeighted(fields[i]), fresh = opts.filter(o => !out.includes(o.id));
      const pool = fresh.length ? fresh : opts;
      if (!pool.length) throw new Error('游历条件配置缺失');
      let r = Math.random() * pool.reduce((s, o) => s + o.w, 0);
      out.push((pool.find(o => (r -= o.w) <= 0) ?? pool[pool.length - 1]).id);
    }
    return out;
  }
  private conditions(ctx: GameContext, ev: TravelEvent): number[] {
    const rare = this.rareCfg(ctx)[String(ev.rare_id)] ?? {};
    const fields = [rare.first_condition, rare.second_condition, rare.third_condition, rare.fourth_condition];
    if (!ev.cond_ids || ev.cond_ids.length !== Number(rare.number) || ev.cond_ids.some((id, i) => !parseCondWeighted(fields[i]).some(o => o.id === id))) {
      ev.cond_ids = this.rollCondIds(ctx, ev.rare_id);
      ctx.session.player!.markDirty('travel');
    }
    return ev.cond_ids;
  }
  private ensureEvents(ctx: GameContext, save: TravelSave): void {
    while (save.events.length < MAX_EVENTS) {
      const pick = this.rollEvent(ctx);
      if (!pick) break;
      save.events.push({ ...pick, id: save.seq++, cond_ids: this.rollCondIds(ctx, pick.rare_id), hero_ids: [], accept_time: 0, finish_time: 0, done: false });
    }
  }
  private accelerateCost(ctx: GameContext, remain: number): number {
    const tier = ctx.world.deps.data.records<any>('travel_data', '3').find(r => remain > Number(r.min_time) * 60 && remain <= Number(r.max_time) * 60);
    return Number(tier?.expend ?? 0);
  }
  private onList(ctx: GameContext): void {
    const player = ctx.session.player!;
    const save = getSave(player, ctx.world.now());
    clampTravelValue(player);
    this.ensureEvents(ctx, save);
    ctx.session.send(NProto.R30201, this.listPayload(ctx, save));
  }
  private listPayload(ctx: GameContext, save: TravelSave, refresh = false): Record<string, unknown> {
    const ordered = [...save.events].filter(e => !e.done).sort((a, b) => Number(a.finish_time > 0) - Number(b.finish_time > 0) || b.rare_id - a.rare_id);
    return {
      event_list: ordered.map(e => ({ id: e.id, base_id: e.base_id, cond_list: this.conditions(ctx, e).map(id => ({ id })),
        item_list: this.itemListOf(this.rareCfg(ctx)[String(e.rare_id)]?.award, e.rare_id),
        // R30201 uses finish_time; R30204 uses accept_time for the same event record.
        ...(refresh ? { accept_time: Math.max(0, Number(e.accept_time ?? 0) || 0) } : { finish_time: e.finish_time }) })),
      exe_id_list: save.events.filter(e => !e.done && e.finish_time > 0).flatMap(e => e.hero_ids).map(id => ({ id })),
      left_ref_times: Math.max(0, FREE_REFRESH_PER_DAY - save.freeUsed), is_activity_open: this.activityOpen(ctx) ? 1 : 0,
    };
  }
  private itemListOf(award: unknown, rareId: number): { base_id: number; num: number }[] {
    const out = parseDescriptors(award).filter(d => d.base_id && d.base_id > 0).map(d => ({ base_id: Number(d.base_id), num: Number(d.num ?? 1) }));
    if (out.length) return out;
    // Client configuration has empty rewards; preserve the existing local fallback, pending authoritative server rewards.
    const rare = Math.max(1, Math.min(6, rareId || 1));
    const table: Record<number, { base_id: number; num: number }[]> = {
      1: [
        { base_id: 13, num: 5000 },
        { base_id: 1000080, num: 1 },
      ],
      2: [
        { base_id: 13, num: 10000 },
        { base_id: 1000080, num: 2 },
      ],
      3: [
        { base_id: 13, num: 15000 },
        { base_id: 1000080, num: 3 },
        { base_id: 1000050, num: 15 },
      ],
      4: [
        { base_id: 13, num: 20000 },
        { base_id: 1000150, num: 10 },
        { base_id: 1000050, num: 20 },
      ],
      5: [
        { base_id: 13, num: 25000 },
        { base_id: 1000150, num: 15 },
        { base_id: 1000050, num: 25 },
        { base_id: 100070, num: 1 },
      ],
      6: [
        { base_id: 13, num: 30000 },
        { base_id: 1000150, num: 20 },
        { base_id: 1000050, num: 30 },
        { base_id: 100070, num: 1 },
      ],
    };
    return table[rare] ?? table[1];
  }
  private onDispatch(ctx: GameContext): void {
    const player = ctx.session.player!, session = ctx.session, id = Number(ctx.data.id);
    const input = ctx.data.hero_id_list;
    const heroIds: number[] = Array.isArray(input) ? input.map(h => Number(h?.id)) : [];
    const reject = (msg: string) => session.send(NProto.R30202, { res: 0, msg, id: Number.isSafeInteger(id) ? id : 0, finish_time: 0, hero_id_list: [] });
    if (!Number.isSafeInteger(id) || id <= 0 || !Array.isArray(input) || heroIds.some(h => !Number.isSafeInteger(h) || h <= 0) || new Set(heroIds).size !== heroIds.length) return reject('派遣武将参数无效或重复');
    const save = getSave(player, ctx.world.now()), ev = save.events.find(e => e.id === id && !e.done);
    if (!ev) return reject('事件不存在');
    if (ev.finish_time > 0) return reject('已经派遣过了');
    const rare = this.rareCfg(ctx)[String(ev.rare_id)];
    if (!rare || !this.eventCfg(ctx)[String(ev.base_id)] || Number(rare.time) <= 0 || Number(rare.travel_value) <= 0) return reject('游历配置缺失');
    if (heroIds.length !== Number(rare.number)) return reject(`需要${rare.number}名武将`);
    const owned = getHeroes(player).heroes;
    const heroes = heroIds.map(id => owned.find(h => h.id === id));
    if (heroes.some(h => !h)) return reject('武将不存在');
    const busy = new Set(save.events.filter(e => e.finish_time > 0 && !e.done).flatMap(e => e.hero_ids));
    if (heroIds.some(id => busy.has(id))) return reject('该武将正在游历中');
    const conds = this.condCfg(ctx);
    // Each condition searches the full selected team, as the native client does.
    if (!this.conditions(ctx, ev).every(cid => {
      const c = conds[String(cid)];
      return c && heroes.filter(h => {
        const base = ctx.world.deps.data.record<any>('hero_data', 'heroBase', h!.base_id);
        return base && h!.star >= Number(c.star ?? 0) && (!Number(c.realm) || Number(base.realm) === Number(c.realm));
      }).length >= Math.max(1, Number(c.number ?? 1));
    })) return reject('武将不满足游历星级或阵营条件');
    const cost = Math.ceil(Number(rare.travel_value) * (this.activityOpen(ctx) ? 0.9 : 1));
    if (!costRes(player, RES_ATTR.travel, cost)) return reject('游历值不足');
    const now = Math.floor(ctx.world.now());
    // Native yl_pic_pinzhi5/6 textures are orange/red; epic rarity 4 is purple.
    if (ev.rare_id === 5) recordGameplayAchievement(player, 'travelOrange', 1);
    if (ev.rare_id === 6) recordGameplayAchievement(player, 'travelRed', 1);
    ev.hero_ids = heroIds; ev.accept_time = now; ev.finish_time = now + Number(rare.time) * 60;
    dailyTaskProgress(player, DAILY_TASK.travel, 1);
    player.afterCommit(() => markSystemDirty(player, 'travel'));
    session.send(NProto.R30202, { res: 1, msg: '', id, finish_time: ev.finish_time, hero_id_list: heroIds.map(id => ({ id })) });
  }
  private grantEvent(ctx: GameContext, save: TravelSave, ev: TravelEvent): void {
    const player = ctx.session.player!;
    const items = this.itemListOf(this.rareCfg(ctx)[String(ev.rare_id)]?.award, ev.rare_id);
    const got = grantByDesc(player, Object.fromEntries(items.map((it, i) => [String(i), { type: 'gain', label: 'item', ...it, bind: 1 }])));
    pushGainPopup(ctx.session, got);
    if (got.items.length) new BagModule().pushChange(ctx, StorageType.backpack);
    if (ev.rare_id >= TRAVEL_ORANGE_RARE_ID) bumpVipTask(player, 'travelOrange');
    save.finished.push(ev.id);
    if (ev.rare_id >= 4) recordSevenGoal(ctx, 'travelPurple');
    save.events = save.events.filter(e => e.id !== ev.id);
  }
  private onClaim(ctx: GameContext): void {
    const player = ctx.session.player!, id = Number(ctx.data.id), save = getSave(player, ctx.world.now());
    const ev = save.events.find(e => e.id === id && !e.done), now = Math.floor(ctx.world.now());
    const reject = (msg: string) => ctx.session.send(NProto.R30203, { res: 0, msg, id: Number.isSafeInteger(id) ? id : 0 });
    if (!Number.isSafeInteger(id) || !ev) return reject('事件不存在');
    if (ev.finish_time <= 0) return reject('尚未派遣');
    if (ev.finish_time > now) {
      const cost = this.accelerateCost(ctx, ev.finish_time - now);
      if (!costRes(player, RES_ATTR.gold, cost)) return reject('加速元宝不足');
      ev.finish_time = now; // Acceleration completes the event, but never claims its reward.
    } else {
      this.grantEvent(ctx, save, ev);
      this.ensureEvents(ctx, save);
    }
    ctx.session.send(NProto.R30203, { res: 1, msg: '', id });
    this.onList(ctx);
  }
  private onFinished(ctx: GameContext): void {
    const player = ctx.session.player!, save = getSave(player, ctx.world.now()), now = Math.floor(ctx.world.now());
    const done = save.events.filter(e => !e.done && e.finish_time > 0 && e.finish_time <= now);
    if (!done.length) {
      ctx.session.send(NProto.R30205, { res: 0, msg: '没有可领取的游历奖励', finish_list: [] });
      return;
    }
    for (const ev of done) this.grantEvent(ctx, save, ev);
    this.ensureEvents(ctx, save);
    ctx.session.send(NProto.R30205, { res: 1, msg: '', finish_list: done.map(e => ({ id: e.id })) });
    this.onList(ctx);
  }
  private onRefresh(ctx: GameContext): void {
    const player = ctx.session.player!, save = getSave(player, ctx.world.now());
    if (save.freeUsed < FREE_REFRESH_PER_DAY) save.freeUsed++;
    else if (countItem(player, REFRESH_VOUCHER) > 0) {
      if (!removeItem(player, REFRESH_VOUCHER, 1)) throw new Error('游历刷新券扣除失败');
    } else if (!costRes(player, RES_ATTR.gold, REFRESH_GOLD)) {
      ctx.session.send(NProto.R30204, { res: 0, msg: '刷新需要一张游历刷新券或30元宝', event_list: [], left_ref_times: 0 });
      return;
    }
    save.events = save.events.filter(e => e.finish_time > 0);
    this.ensureEvents(ctx, save);
    save.lastRefresh = Math.floor(ctx.world.now());
    recordSevenGoal(ctx, 'travelRefresh');
    ctx.session.send(NProto.R30204, { res: 1, msg: '', ...this.listPayload(ctx, save, true) });
  }
}
