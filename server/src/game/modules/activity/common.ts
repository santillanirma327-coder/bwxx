/**
 * 通用活动（MIGRATE-3.3）—— Python `systems/activity.py` 的常驻活动部分（23 个处理器中的 10 个）。
 *
 * | 协议 | 功能 | Python |
 * |---|---|---|
 * | 19002 | 活动总表（常开活动 2=升级有礼） | `activity_list` |
 * | 19011/19012 | 冲级有礼：档位表 `op_lev_award_data#1`，status 0未达成/2可领/1已领 | `up_level_info/claim` |
 * | 19101/19103 | 累计充值天数：单笔至少6元、每日一次，档位表 `acc_day_charge_data#1` | `AmassChargeDaysUi` |
 * | 31501/31502 | 周末登录礼包：周六/周日/周一三格（id 1/2/3），按 ISO 星期解锁 | `weekend_info/claim` |
 * | 19329/19331 | 累计消费：6 档（100~10000 元宝），抽奖消耗计入并推 R19330 | `consume_info/claim` |
 * | 20305 | 分享/召回：复活服空态（is_open=0 客户端隐藏入口） | `xs_fsn_info` |
 *
 * 存档 `role_module['activity']`：`{up_level[], login{days,last,his}, weekend{date,ids}, consume{total,claimed}}`
 * （与 Python `role['activity']` 分片同名同形；`pjsets/charger/jade` 三个抽奖分片在 `draw.ts`）。
 */
import type { GameContext, GameModule, ModuleRegistrar } from '../../types.ts';
import { NProto } from '../../../protocol/consts.ts';
import type { Player } from '../../../player.ts';
import { gainDisplay, grantPairsCtx, newGrantAcc, popupPairs, type GrantAcc } from './util.ts';
import { pushRoleData } from '../role.ts';
import { quickTerm, quickOpen, QUICK_ACTIVITY_ID } from '../../services/quickActivity.ts';
import { snapupActivityEntries } from '../../services/snapup.ts';
import { assertArtifactPavilionState } from '../../services/artifactPavilionStateValidation.ts';
import { pavilionTerm,pavilionOpen } from '../../services/artifactPavilion.ts';
import { limitedRecruitTerm,limitedRecruitOpen } from '../../services/limitedRecruit.ts';
import { assertLimitedRecruitState } from '../../services/limitedRecruitStateValidation.ts';
import { assertHeroChooseState } from '../../services/heroChooseStateValidation.ts';
import { assertNewHeroRecruitState } from '../../services/newHeroRecruitStateValidation.ts';
import { assertArtifactChooseState } from '../../services/artifactChooseStateValidation.ts';
import { assertEastHanState } from '../../services/eastHanStateValidation.ts';
import { eastHanTerm,eastHanOpen } from '../../services/eastHanTreasure.ts';
import { newHeroRecruitTerm,newHeroRecruitOpen } from '../../services/newHeroRecruit.ts';
import { heroChooseTerm,heroChooseOpen } from '../../services/heroChooseRecruit.ts';
import { artifactChooseTerm,artifactChooseOpen } from '../../services/artifactChoose.ts';
import {marketActivityEntries} from '../../services/limitedMarkets.ts';
import {limitedOfferActivityEntries} from '../../services/limitedOfferGifts.ts';
import {artifactOfferActivityEntries} from '../../services/artifactOffers.ts';
import {fashionJadeActivityEntries} from '../../services/fashionJadeOffers.ts';
import {chamberActivityEntries} from '../../services/jingzhouChamber.ts';
import { shuoyueListEntries } from '../shuoyue.ts';
import { previewPlayer } from '../../services/previewPlayer.ts';
import { assertCommonActivitySave, assertCommonActivityAuthority, ActivityCommonSaveError, ActivityRequestRejected } from '../../services/activityCommonState.ts';
import {assertConsumeState, assertUpLevelState, assertChargeState, assertWeekendState} from '../../services/activityDrawStateValidation.ts';

/** 常驻活动使用既有30天展示窗口；换窗口不重置永久领奖记录。 */
export const ACT_OPEN_SECONDS = 30 * 86400;
/** 固定周期内起止时间不随请求漂移；领奖记录仍按各活动原有规则管理。 */
export const ACT_OPEN_DAYS = ACT_OPEN_SECONDS / 86400;
// Keep the existing Asia/Shanghai period buckets independent of the host time zone.
// This matches time.ts in UTC+8; the claim-day helpers below also use UTC+8.
function activityPeriodEnd(days: number, now: number): number {
  const anchor = 16 * 3600; // First nonnegative Shanghai midnight after the Unix epoch.
  const period = days * 86400;
  return anchor + (Math.floor((now - anchor) / period) + 1) * period;
}
/** 常开活动当前展示窗口的起点。 */
function playStartTs(now: number): number {
  return activityPeriodEnd(ACT_OPEN_DAYS, now) - ACT_OPEN_SECONDS;
}
/** R19002 常开活动: 2=升级有礼(冲级)，驱动限时活动面板 tab1 */
export const OPEN_ACTIVITY_IDS = [2] as const;

/** 周末登录礼包 (id, 星期iso, 奖励): 周六/周日/周一（Python `WEEKEND_GIFTS`） */
export const WEEKEND_GIFTS: [number, number, [number, number][]][] = [
  [1, 6, [[2, 200], [1000050, 100]]],
  [2, 7, [[2, 200], [1000080, 2]]],
  [3, 1, [[4, 500000], [13, 500000]]],
];

/** 累计消费档位 (task_id, 累计元宝, 奖励)（Python `ACC_CONSUME`） */
export const ACC_CONSUME: [number, number, [number, number][]][] = [
  [1, 100, [[2, 100]]],
  [2, 500, [[1000050, 200]]],
  [3, 1000, [[1000080, 5]]],
  [4, 3000, [[1000120, 10]]],
  [5, 6000, [[2, 1000], [1000400, 5]]],
  [6, 10000, [[2, 2000], [1000380, 10]]],
];

/** 累计登录周期（Python `LOGIN_CYCLE`） */
export const LOGIN_CYCLE = 1;

/* ------------------------- 存档 ------------------------- */

export interface ActivitySave {
  up_level?: number[];
  login?: { days: number; last: string; his: number[] };
  charge?: { cycle: number; days: number; last: string; his: number[] };
  weekend?: { date: string; ids: number[] };
  consume?: { total: number; claimed: number[] };
  /** 三个抽奖分片（`draw.ts` 用） */
  pjsets?: Record<string, unknown>;
  charger?: Record<string, unknown>;
  jade?: Record<string, unknown>;
}

export function getActivitySave(player: Player): ActivitySave {
  const s = player.get<ActivitySave>('activity', () => ({}));
  s.up_level ??= [];
  s.login ??= { days: 0, last: '', his: [] };
  s.weekend ??= { date: '', ids: [] };
  s.consume ??= { total: 0, claimed: [] };
  return s;
}

function todayKey(now: number): string {
  return new Date((now + 8 * 3600) * 1000).toISOString().slice(0, 10);
}

function weekday(now: number): number {
  return new Date((now + 8 * 3600) * 1000).getUTCDay() || 7;
}

function chargeSave(player: Player): NonNullable<ActivitySave['charge']> {
  const save = getActivitySave(player);
  // Legacy login days were granted for viewing this panel; they are not proof of payment.
  if (!save.charge) { save.charge = { cycle: 1, days: 0, last: '', his: [...(save.login?.his ?? [])] }; player.markDirty('activity'); }
  return save.charge;
}

function rollCharge(ctx: GameContext): NonNullable<ActivitySave['charge']> {
  const player = ctx.session.player!, charge = chargeSave(player), today = todayKey(ctx.world.now());
  const rows = loginRows(ctx, charge.cycle);
  if (charge.last && charge.last < today && rows.length > 0 && rows.every(row => charge.his.includes(Number(row.id)))
    && loginRows(ctx, charge.cycle + 1).length > 0) {
    charge.cycle += 1; charge.days = 0; charge.his = []; player.markDirty('activity');
  }
  return charge;
}

/** BWXX AmassChargeDaysUi: one qualifying single payment of at least six yuan per Shanghai day. */
export function recordActivityCharge(ctx: GameContext, yuan: number): boolean {
  const player = ctx.session.player;
  if (!player || !Number.isFinite(yuan) || yuan < 6) return false;
  assertCommonActivityAuthority(ctx);
  const charge = rollCharge(ctx), today = todayKey(ctx.world.now());
  if (charge.last && charge.last >= today) return false;
  charge.last = today; charge.days += 1; player.markDirty('activity');
  player.afterCommit(() => ctx.session.send(NProto.R19102, { days: charge.days }));
  return true;
}

function rollWeekend(player: Player, now: number): NonNullable<ActivitySave['weekend']> {
  const wk = getActivitySave(player).weekend!, today = todayKey(now);
  if (!wk.date || wk.date < today) { wk.date = today; wk.ids = []; player.markDirty('activity'); }
  return wk;
}

/* ------------------------- 配置 ------------------------- */

interface AwardRow {
  lev?: unknown;
  num?: unknown;
  day?: unknown;
  id?: unknown;
  cycle_start?: unknown;
  cycle_end?: unknown;
  award?: unknown;
  [k: string]: unknown;
}

function upRows(ctx: GameContext): AwardRow[] {
  const sheet = ctx.world.deps.data.sheet<AwardRow>('op_lev_award_data', '1');
  return Object.values(sheet ?? {}).sort((a, b) => Number(a.lev ?? 0) - Number(b.lev ?? 0));
}

function loginRows(ctx: GameContext, cycle = LOGIN_CYCLE): AwardRow[] {
  const sheet = ctx.world.deps.data.sheet<AwardRow>('acc_day_charge_data', '1');
  return Object.values(sheet ?? {})
    .filter((r) => Number(r.cycle_start ?? 0) <= cycle && cycle <= Number(r.cycle_end ?? 0))
    .sort((a, b) => Number(a.day ?? 0) - Number(b.day ?? 0));
}

/** gain 描述符簇 -> [{base_id,num}]（奖励发放用） */
function awardPairs(raw: unknown): { base_id: number; num: number }[] {
  return gainDisplay(raw);
}

/* ------------------------- 模块 ------------------------- */

export class ActivityCommonModule implements GameModule {
  readonly name = 'activityCommon';

  register(reg: ModuleRegistrar): void {
    const base = reg, queries = new Set([19011, 19101, 31501, 19329]), mutations = new Set([19012, 19103, 31502, 19331]);
    reg = { on: (cmd, handler) => base.on(cmd, ctx => {
      const player = ctx.session.player;
      if (!player) return handler(ctx);
      if (queries.has(cmd)) {
        const session = Object.create(ctx.session);
        session.player = previewPlayer(player);
        session.send = (response: number, payload: Record<string, unknown>) => ctx.session.send(response, payload);
        try { if (cmd === 19011) assertUpLevelState(player); if (cmd === 19329) assertConsumeState(player); if (cmd === 19101) assertChargeState(player); if (cmd === 31501) assertWeekendState(player); assertCommonActivitySave(player.read('activity')); handler({ ...ctx, session, reply: session.send }); } catch (error) {
          ctx.world.log.error(`活动查询保留异常存档 S${cmd}: ${String(error)}`);
          const empty = cmd === 19011 ? { open: 0, end_time: 0, list: [] } :
            cmd === 19101 ? { cycle: 1, days: 0, reward_his: [] } :
            cmd === 31501 ? { status: 0, start_time: 0, end_time: 0, gift_list: [] } :
            { status: 0, end_time: 0, total: 0, acc_list: [] };
          ctx.session.send(cmd, empty);
        }
        return;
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
        }); } catch (error) {
        if (error instanceof ActivityRequestRejected) { ctx.session.send(cmd, error.payload); return; }
        ctx.world.log.error(`活动领奖保存失败 S${cmd}: ${String(error)}`);
        ctx.session.send(cmd, { res: 0, msg: error instanceof ActivityCommonSaveError ? '活动存档异常，请联系管理员' : '奖励保存失败，请重试', lev: Number(ctx.data.lev ?? 0),
          id: Number(ctx.data.id ?? 0), task_id: Number(ctx.data.task_id ?? 0) });
      }
    }) };
    reg.on(NProto.S19002, (ctx) => this.onList(ctx));
    reg.on(NProto.S19011, (ctx) => this.onUpLevelInfo(ctx));
    reg.on(NProto.S19012, (ctx) => this.onUpLevelClaim(ctx));
    reg.on(NProto.S19101, (ctx) => this.onAccLoginInfo(ctx));
    reg.on(NProto.S19103, (ctx) => this.onAccLoginClaim(ctx));
    reg.on(NProto.S31501, (ctx) => this.onWeekendInfo(ctx));
    reg.on(NProto.S31502, (ctx) => this.onWeekendClaim(ctx));
    reg.on(NProto.S19329, (ctx) => this.onConsumeInfo(ctx));
    reg.on(NProto.S19331, (ctx) => this.onConsumeClaim(ctx));
    reg.on(NProto.S20305, (ctx) => this.onXsFsn(ctx));
    reg.on(NProto.S19229, (ctx) => this.onRedEnvelopeInfo(ctx));
    reg.on(NProto.S19230, (ctx) => ctx.session.send(NProto.R19230, { res: 0, msg: '当前没有开放的拜年红包活动' }));
  }

  /** The shipped 3701 New Year event ended in 2020. A real closed snapshot
   * also lets CityCtrl cache _hbData instead of retrying every frame.
   */
  private onRedEnvelopeInfo(ctx: GameContext): void {
    const requested = Number(ctx.data.activity_id);
    const activityId = Number.isSafeInteger(requested) && requested > 0 ? requested : 0;
    const row = ctx.world.deps.data.records<Record<string, unknown>>('activity_data', '2')
      .find(r => Number(r.activity_id) === activityId && Number(r.type) === 37);
    ctx.session.send(NProto.R19229, {
      activity_id: activityId, unique_id: Number(row?.id ?? 0), entrance: Number(row?.entrance ?? 0),
      status: 2, start_time: Number(row?.start_time ?? 0), end_time: Number(row?.end_time ?? 0),
      is_show: 0, is_reward: 0, module_id: 0, greetings: '',
    });
  }

  /* ---- 19002 活动总表 ---- */

  private onList(ctx: GameContext): void {
    const source = ctx.session.player;
    if (!source) return;
    let limitedValid = true;
    try { assertLimitedRecruitState(source); }
    catch { limitedValid = false; }
    let choiceValid = true;
    try { assertHeroChooseState(source, ctx.world.deps.data); }
    catch { choiceValid = false; }
    let newHeroValid = true;
    try { assertNewHeroRecruitState(source); }
    catch { newHeroValid = false; }
    let eastHanValid = true;
    try { assertEastHanState(source); }
    catch { eastHanValid = false; }
    let pavilionValid = true;
    try { assertArtifactPavilionState(source); }
    catch { pavilionValid = false; }
    let artifactChoiceValid = true;
    try { assertArtifactChooseState(source, ctx.world.deps.data); }
    catch { artifactChoiceValid = false; }
    // Directory eligibility helpers may create their own default saves. Project them off-player.
    const reader = Object.create(source);
    reader.read = (key: string) => {
      const value = source.peek(key);
      return value === undefined ? ctx.world.deps.repo.loadModule(source.rid, key, undefined) : value;
    };
    const session = Object.create(ctx.session);
    const player = previewPlayer(reader);
    Object.defineProperty(session, 'player', {value: player});
    ctx = {...ctx, session};
    const now = ctx.world.now();
    ctx.session.send(NProto.R19002, {
      activity_list: [...OPEN_ACTIVITY_IDS.map((aid) => ({
        activity_id: aid,
        start_time: playStartTs(now),
        end_time: activityPeriodEnd(ACT_OPEN_DAYS, now),
        close_time: activityPeriodEnd(ACT_OPEN_DAYS, now) + 86400,
        status: 1,
        entrance: 0,
      })), ...(() => {
        const term=quickTerm(ctx.world);
        return term ? [{activity_id:QUICK_ACTIVITY_ID,start_time:term.start,end_time:term.end,
          close_time:term.close,status:quickOpen(ctx.world,term)?1:2,entrance:0}] : [];
      })(), ...(() => {
        const term=pavilionTerm(ctx.world);
        return term ? [{activity_id:term.activityId,start_time:term.start,end_time:term.end,
          close_time:term.end+1,status:pavilionValid&&pavilionOpen(ctx.world,player,term)?1:2,entrance:term.entrance}] : [];
      })(), ...(() => {
        const term=limitedRecruitTerm(ctx.world);
        return term ? [{activity_id:term.activityId,start_time:term.start,end_time:term.end,
          close_time:term.end+1,status:limitedValid&&limitedRecruitOpen(ctx.world,player,term)?1:2,entrance:term.entrance}] : [];
      })(), ...(() => {
        const term=eastHanTerm(ctx.world);
        return term ? [{activity_id:term.activityId,start_time:term.start,end_time:term.end,
          close_time:term.end+1,status:eastHanValid&&eastHanOpen(ctx.world,player,term)?1:2,entrance:term.entrance}] : [];
      })(), ...(() => {
        const term=newHeroRecruitTerm(ctx.world);
        return term ? [{activity_id:term.activityId,start_time:term.start,end_time:term.end,
          close_time:term.end+1,status:newHeroValid&&newHeroRecruitOpen(ctx.world,player,term)?1:2,entrance:term.entrance}] : [];
      })(), ...(() => {
        const term=heroChooseTerm(ctx.world);
        return term ? [{activity_id:term.activityId,start_time:term.start,end_time:term.end,
          close_time:term.end+1,status:choiceValid&&heroChooseOpen(ctx.world,player,term)?1:2,entrance:term.entrance}] : [];
      })(), ...(() => {
        const term=artifactChooseTerm(ctx.world);
        return term ? [{activity_id:term.activityId,start_time:term.start,end_time:term.end,
          close_time:term.end+1,status:artifactChoiceValid&&artifactChooseOpen(ctx.world,player,term)?1:2,entrance:term.entrance}] : [];
      })(), ...shuoyueListEntries(ctx), ...snapupActivityEntries(ctx), ...chamberActivityEntries(ctx), ...marketActivityEntries(ctx), ...limitedOfferActivityEntries(ctx), ...artifactOfferActivityEntries(ctx), ...fashionJadeActivityEntries(ctx)],
    });
  }

  /* ---- 19011/19012 冲级有礼 ---- */

  private onUpLevelInfo(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const save = getActivitySave(player);
    const claimed = new Set(save.up_level);
    ctx.session.send(NProto.R19011, {
      open: 1,
      /** ★ 对齐整周期（不能每次请求现算，否则倒计时不动） */
      end_time: activityPeriodEnd(ACT_OPEN_DAYS, ctx.world.now()),
      list: upRows(ctx).map((r) => {
        const lev = Number(r.lev ?? 0);
        return {
          lev,
          left: Number(r.num ?? 0),
          status: claimed.has(lev) ? 1 : player.lev >= lev ? 2 : 0,
        };
      }),
    });
  }

  private onUpLevelClaim(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const lev = Number(ctx.data.lev);
    const row = upRows(ctx).find((r) => Number(r.lev ?? 0) === lev);
    const fail = (msg: string): void => ctx.session.send(NProto.R19012, { res: 0, msg, lev });
    if (!Number.isSafeInteger(lev) || lev <= 0) return fail('奖励档位无效');
    if (!row) return fail('奖励档位不存在');
    const save = getActivitySave(player);
    if (save.up_level!.includes(lev)) return fail('该档位奖励已领取');
    if (player.lev < lev) return fail('等级不足, 未达成');
    const pairs = awardPairs(row.award);
    const acc: GrantAcc = newGrantAcc();
    grantPairsCtx(ctx, player, pairs, acc);
    save.up_level!.push(lev);
    player.markDirty('activity');
    ctx.session.send(NProto.R19012, { res: 1, msg: '', lev });
    popupPairs(ctx, pairs);
  }

  /* ---- 19101/19103 累计登录 ---- */

  private onAccLoginInfo(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const lg = rollCharge(ctx);
    ctx.session.send(NProto.R19101, { cycle: lg.cycle, days: lg.days, reward_his: lg.his.map((id) => ({ id })) });
  }

  private onAccLoginClaim(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const rid = Number(ctx.data.id);
    const fail = (msg: string): void => ctx.session.send(NProto.R19103, { res: 0, msg, id: rid });
    if (!Number.isSafeInteger(rid) || rid <= 0) return fail('奖励编号无效');
    const lg = rollCharge(ctx);
    const row = loginRows(ctx, lg.cycle).find((r) => Number(r.id ?? 0) === rid);
    if (!row) return fail('奖励不存在');
    if (lg.his.includes(rid)) return fail('该奖励已领取');
    if (lg.days < Number(row.day ?? 0)) return fail('累计充值天数不足');
    const pairs = awardPairs(row.award);
    const acc = newGrantAcc();
    grantPairsCtx(ctx, player, pairs, acc);
    lg.his.push(rid);
    player.markDirty('activity');
    ctx.session.send(NProto.R19103, { res: 1, msg: '', id: rid });
    popupPairs(ctx, pairs);
  }

  /* ---- 31501/31502 周末登录礼包 ---- */

  private weekendPayload(ctx: GameContext): Record<string, unknown> {
    const player = ctx.session.player!;
    const now = ctx.world.now();
    const wk = rollWeekend(player, now);
    const iso = weekday(now);
    return {
      status: 1,
      /** ★ 周末礼包：周期 **1 天**（对齐本地 0 点），否则"今天"的判定和倒计时会漂 */
      start_time: activityPeriodEnd(1, now) - 86400,
      end_time: activityPeriodEnd(1, now),
      gift_list: WEEKEND_GIFTS.map(([gid, day, items]) => ({
        id: gid,
        day,
        status: wk.ids.includes(gid) ? 2 : wk.date === todayKey(now) && iso === day ? 1 : 0,
        item_list: items.map(([base_id, num]) => ({ base_id, num })),
      })),
    };
  }

  private onWeekendInfo(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    ctx.session.send(NProto.R31501, this.weekendPayload(ctx));
  }

  private onWeekendClaim(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const gid = Number(ctx.data.id);
    const gift = WEEKEND_GIFTS.find(([g]) => g === gid);
    const fail = (msg: string): void => ctx.session.send(NProto.R31502, { res: 0, msg, id: gid });
    if (!Number.isSafeInteger(gid) || gid <= 0) return fail('礼包编号无效');
    if (!gift) return fail('礼包不存在');
    const wk = rollWeekend(player, ctx.world.now());
    if (wk.date !== todayKey(ctx.world.now())) return fail('服务器日期早于领奖记录');
    if (wk.ids.includes(gid)) return fail('今日已领取');
    const iso = weekday(ctx.world.now());
    if (iso !== gift[1]) return fail('未到领取时间');
    const pairs = gift[2].map(([base_id, num]) => ({ base_id, num }));
    const acc = newGrantAcc();
    grantPairsCtx(ctx, player, pairs, acc);
    wk.ids.push(gid);
    player.markDirty('activity');
    ctx.session.send(NProto.R31502, { res: 1, msg: '', id: gid });
    popupPairs(ctx, pairs);
  }

  /* ---- 19329/19331 累计消费 ---- */

  private consumePayload(ctx: GameContext): Record<string, unknown> {
    const player = ctx.session.player!;
    const cs = getActivitySave(player).consume!;
    const total = cs.total;
    return {
      status: 1,
      /** ★ 对齐整周期（不能每次请求现算，否则倒计时不动） */
      end_time: activityPeriodEnd(ACT_OPEN_DAYS, ctx.world.now()),
      total,
      acc_list: ACC_CONSUME.map(([tid, cost, items]) => ({
        task_id: tid,
        cost,
        status: cs.claimed.includes(tid) ? 2 : total >= cost ? 1 : 0,
        items: items.map(([base_id, quantity]) => ({ base_id, quantity })),
      })),
    };
  }

  private onConsumeInfo(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    ctx.session.send(NProto.R19329, this.consumePayload(ctx));
  }

  private onConsumeClaim(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const taskId = Number(ctx.data.task_id);
    const row = ACC_CONSUME.find(([tid]) => tid === taskId);
    const fail = (msg: string, extra: Record<string, unknown> = {}): void =>
      ctx.session.send(NProto.R19331, { res: 0, msg, task_id: taskId, ...extra });
    if (!Number.isSafeInteger(taskId) || taskId <= 0) return fail('任务编号无效');
    if (!row) return fail('任务不存在');
    const cs = getActivitySave(player).consume!;
    if (cs.claimed.includes(taskId)) return fail('该奖励已领取');
    if (cs.total < row[1]) return fail('累计消费不足');
    const pairs = row[2].map(([base_id, num]) => ({ base_id, num }));
    const acc = newGrantAcc();
    grantPairsCtx(ctx, player, pairs, acc);
    cs.claimed.push(taskId);
    player.markDirty('activity');
    ctx.session.send(NProto.R19331, { res: 1, msg: '', task_id: taskId });
    popupPairs(ctx, pairs);
  }

  /* ---- 20305 分享/召回（空态） ---- */

  private onXsFsn(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    // 无回放录像/充值商品可发, is_open=0 客户端隐藏入口
    ctx.session.send(NProto.R20305, {
      is_open: 0,
      is_charge: 0,
      end_time: 0,
      record_id: 0,
      charge_id: 0,
      item_list: [],
    });
  }
}

/** 累计消费计入（抽奖活动消耗元宝后调用，Python `_consume_add`） */
export function consumeAdd(player: Player, gold: number): number {
  if (gold === 0) return 0;
  if (!Number.isSafeInteger(gold) || gold < 0 || gold > 0x7fffffff) throw Error('累计消费增量异常');
  assertConsumeState(player);
  const current = player.read<ActivitySave>('activity')?.consume?.total ?? 0;
  if (current > 0x7fffffff - gold) throw Error('累计消费已达上限');
  const cs = getActivitySave(player).consume!;
  cs.total += gold;
  player.markDirty('activity');
  return cs.total;
}
