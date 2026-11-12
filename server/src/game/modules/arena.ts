/**
 * 擂台 / 竞技场（协议段 142xx）。
 *
 *   14201 S{}                 -> R{point,pos,enemy_list,log_list,total_count,end_time,target_awards,free_count,log_read_st}
 *   14202 S{order,id}         -> R{res,msg,order,id}      挑战第 order 个对手
 *   14203 S{}                 -> R{res,msg}               重置对手列表（换一批）
 *   14204 R{enemy_list}                                   对手列表变化推送
 *   14205 S{num}              -> R{res,msg,num,status}    领取累计挑战奖励
 *
 * 配置：
 *   `arena_data.rankreward`   {low,up,award}  排名段奖励（结算发）
 *   `arena_data.targetreward` 段位/积分目标奖励
 *   `arena_data.seasonreward` 赛季奖励
 *
 * 对手优先取同服已进入擂台的真实玩家，不足三人时由机器人补齐。
 * 对手身份在换批前固定；阵容和神器在挑战时取实际快照。
 */
import type { GameContext, GameModule, ModuleRegistrar } from '../types.ts';
import type { RoleRow } from '../../db/repo.ts';
import { NProto } from '../../protocol/consts.ts';
import { Player } from '../player.ts';
import { assertArenaProgressState } from '../services/arenaProgressValidation.ts';
import { pushRoleData, buildLooks, computeFightCapacity } from './role.ts';
/** ★ 日常任务进度上报（任务 4「参与擂台挑战」） */
import { dailyTaskProgress, DAILY_TASK } from './dailyTask.ts';
/** ★ VIP 任务累计计数（`vip_data#3` 的 trigger_type=50「擂台挑战次数」） */
import { bumpVipTask } from './recharge.ts';
import {observeSevenGoal} from '../services/sevenGoalProgress.ts';
import {publishVideoRecord,videoProfile,type VideoProfile} from '../services/videoGalleryRecords.ts';
import { registerSystemPush, markSystemDirty, qctx } from '../services/systemSync.ts';
import { makeBattleRecord, ourUnits } from '../services/battle.ts';
import { fightCapacity } from '../services/fighting.ts';
import { grantByDesc, pushGainPopup } from '../services/rewards.ts';
import { countItem, removeItem } from '../services/item.ts';
import { getHeroes, HeroModule } from './hero.ts';
import { vipLevel } from './recharge.ts';
import { arenaDay, arenaPeriod } from '../services/arenaPeriod.ts';
import { settleArenaSeason, recordArenaSeason } from '../services/arenaSeason.ts';

/** ISO周标识与实际周窗口共用北京时间周一边界。 */
export function currentArenaWeek(now = Math.floor(Date.now() / 1000)): string {
  return arenaPeriod(now).key;
}

/** 首次迁移保留历史进度及已领标记；以后换周一起清零。 */
export function arenaWeekCount(player: Player, save: ArenaSave, now = Math.floor(Date.now() / 1000)): number {
  const cur = currentArenaWeek(now);
  let changed = false;
  if (save.weekKey !== cur) {
    if (save.weekKey === undefined) {
      save.weekCount = save.weekCount ?? save.total_count ?? 0;
      save.targetTaken = [...new Set([...(save.claimed_targets ?? []), ...(save.targetTaken ?? [])])];
    } else {
      save.weekCount = 0;
      save.targetTaken = [];
    }
    save.weekKey = cur;
    changed = true;
  }
  if (!Number.isInteger(save.weekCount) || save.weekCount! < 0 || save.weekCount! > 32767) {
    save.weekCount = 0;
    changed = true;
  }
  if (save.targetTaken === undefined) { save.targetTaken = []; changed = true; }
  if (changed) player.markDirty('arena');
  return save.weekCount!;
}

export interface ArenaLogEntry {
  result: number;
  s_role_id: number;
  s_name: string;
  s_image: number;
  s_lev: string;
  s_point: number;
  s_point_change: number;
  t_is_robot: number;
  t_role_id: number;
  t_name: string;
  t_image: number;
  t_lev: number;
  t_point: number;
  t_point_change: number;
  record_id: number;
  time: number;
  /**
   * ★ `s_looks` / `t_looks` 是**外观快照数组**（`[{key,val,str}]`），
   *   R14201 的 schema 里有这两个字段。不给的话网关每次都要"补齐 10 个字段"
   *   （服务端日志一直在刷 `协议 14201 (R14201) 补齐了 10 个字段`）。
   *   挑战者的外观可以真给（客户端会画头像/头像框），对手是机器人就给空数组。
   */
  s_looks: { key: number; val: number; str: string }[];
  t_looks: { key: number; val: number; str: string }[];
}

export interface ArenaSave {
  /** 当前积分（初始 1000） */
  point: number;
  /** 免费挑战次数（每天重置，先用固定值） */
  free_count: number;
  /** 已购买次数 */
  buy_count: number;
  /** 本次对手列表的种子（重置列表时改变） */
  seed: number;
  /** 战斗记录（最多 20 条） */
  logs: ArenaLogEntry[];
  total_count?: number;
  /**
   * ★ 2026-10-29 **本周累计挑战次数**（赛季制；客户端显示成「本周挑战：N 次」）。
   * 权威值是它，不是 `total_count`（那是历史终身累计，只作老存档迁移兜底）。
   */
  weekCount?: number;
  /** `weekCount` 所属的周（`YYYY-Www`，周一为周首），跨周清零 */
  weekKey?: string;
  /**
   * ★ 本赛季已领取的宝箱档位（`arena_data#targetreward` 的键：10/20/35/…/120）。
   * **跨周（赛季）重置** —— 原来用 `claimed_targets` 且永不重置 ⇒ 领完就再也没有了 ✗
   */
  targetTaken?: number[];
  /** ⚠️ 旧字段（终身累计已领），仅作兼容保留，不再写 */
  claimed_targets?: number[];
  /** 本地日期；旧版使用UTC天序号，首次加载仅迁移，不补发次数。 */
  day?: string | number;
  log_read_st?: number;
  /** 本批真人身份固定，积分或战力变化不把同一order悄悄换成其他人。 */
  opponent_ids?: number[];
  /** Actual committed outgoing challenge, independent of lifetime/weekly migrations. */
  seasonParticipation?: { key: string; at: number };
}

interface ArenaOpponent {
  order: number; id: number; is_robot: number; name: string; image: number;
  lev: number; point: number; fc: number; looks: ReturnType<typeof buildLooks>;
  units: ReturnType<typeof ourUnits>; player?: Player;
}

const ARENA_BASE_POINT = 1000;
/** 8827 VERIFICATION.md 2026-10-13实测：每日三次免费。 */
const ARENA_FREE_COUNT = 3;
const ARENA_OPPONENTS = 3;
const ARENA_LOG_MAX = 20;
/** 赢/输的积分变化 */
const POINT_WIN = 12;
const POINT_LOSE = -8;
const ARENA_TICKET = 1000110;

export function getArenaSave(player: Player): ArenaSave {
  assertArenaProgressState(player);
  return player.get<ArenaSave>('arena', () => ({
    point: ARENA_BASE_POINT,
    free_count: ARENA_FREE_COUNT,
    buy_count: 0,
    seed: 1,
    logs: [],
  }));
}

/** 机器人名字池（够用就行，客户端只显示名字） */
const ROBOT_NAMES = [
  '江东小霸王', '西凉铁骑', '并州狼骑', '白马义从', '陷阵营', '先登死士',
  '虎豹骑', '无当飞军', '锦帆贼', '青州兵', '藤甲兵', '象兵',
];

export class ArenaModule implements GameModule {
  readonly name = 'arena';

  register(reg: ModuleRegistrar): void {
    registerSystemPush('arena', (session) => this.pushInfo(qctx(session)));
    reg.on(NProto.S14201, (ctx) => this.pushInfo(ctx));
    reg.on(NProto.S14202, (ctx) => this.onChallenge(ctx));
    reg.on(NProto.S14203, (ctx) => this.onReset(ctx));
    reg.on(NProto.S14205, (ctx) => this.onClaim(ctx));
    reg.on(NProto.S12090, (ctx) => this.pushOpponent(ctx));
    reg.on(NProto.S14208, (ctx) => {
      const player = ctx.session.player;
      if (!player) return;
      this.state(ctx).log_read_st = 1;
      player.markDirty('arena');
    });
  }

  onEnter(ctx: GameContext): void {
    this.pushInfo(ctx);
  }

  private state(ctx: GameContext, player = ctx.session.player!): ArenaSave {
    const save = getArenaSave(player);
    const day = arenaDay(ctx.world.now());
    if (save.total_count === undefined) {
      const attacks = save.logs.filter(log => log.result === 1 || log.result === 2).length;
      save.total_count = Math.max(attacks, save.buy_count + ARENA_FREE_COUNT - save.free_count, 0);
      player.markDirty('arena');
    }
    if (typeof save.day !== 'string' || day > save.day) {
      if (typeof save.day === 'string') save.free_count = ARENA_FREE_COUNT;
      save.day = day;
      player.markDirty('arena');
    }
    /**
     * ★ 2026-10-29 顺手把**赛季（周）计数**初始化/滚动一次 ——
     * 否则老存档直接开打时 `next.weekCount ?? 0` 会从 0 起算，
     * 把历史进度丢掉（`arenaWeekCount` 里对"首次迁移"有兜底继承）✓
     */
    arenaWeekCount(player, save, ctx.world.now());
    return save;
  }

  private role(ctx: GameContext, rid: number, knownRow?: RoleRow): Player | undefined {
    const online = ctx.world.getOnline?.(rid)?.player;
    if (online) return online;
    const row = knownRow ?? ctx.world.deps.repo.getRole(rid);
    return row && row.zone_id === ctx.session.player!.row.zone_id
      ? ctx.world.createPlayer?.(row) ?? new Player(ctx.world.deps.repo, row, () => ctx.world.now()) : undefined;
  }

  private makeOpponents(ctx: GameContext, save: ArenaSave): ArenaOpponent[] {
    const player = ctx.session.player!;
    const team = ourUnits(ctx, player);
    if (!save.opponent_ids) {
      const candidates = ctx.world.deps.repo.allRoles(player.row.zone_id).filter(row => row.rid !== player.rid)
        .map(row => {
          // Use the same live/retained player source as the actual challenge.
          // read() must not create arena defaults for players who never entered.
          const target = this.role(ctx, row.rid, row);
          const arena = target && target.lev >= 8 ? target.read<ArenaSave>('arena') : undefined;
          return { rid: row.rid, arena };
        }).filter(candidate => candidate.arena)
        .sort((a, b) => Math.abs(a.arena!.point - save.point) - Math.abs(b.arena!.point - save.point) || a.rid - b.rid);
      const start = candidates.length ? (save.seed - 1) % candidates.length : 0;
      save.opponent_ids = candidates.slice(start).concat(candidates.slice(0, start)).slice(0, ARENA_OPPONENTS).map(c => c.rid);
      player.markDirty('arena');
    }
    const out: ArenaOpponent[] = [];
    for (const rid of save.opponent_ids) {
      const target = this.role(ctx, rid);
      if (!target || target.rid === player.rid || target.row.zone_id !== player.row.zone_id) continue;
      const units = ourUnits(ctx, target);
      if (!units.length) continue;
      out.push({ order: out.length + 1, id: rid, is_robot: 0, name: target.name, image: 0, lev: target.lev,
        point: getArenaSave(target).point, looks: buildLooks(target), player: target, units,
        fc: computeFightCapacity(target, ctx.world.deps.data) });
    }
    for (let i = 0; i < ARENA_OPPONENTS; i++) {
      if (out.length >= ARENA_OPPONENTS) break;
      // 确定性伪随机：同一 seed 下对手稳定，重置列表会换一批
      const h = ((save.seed * 1103515245 + i * 12345) >>> 0) % 1000;
      const point = Math.min(32767, Math.max(0, save.point + (h % 40) - 20));
      const fcMul = 0.55 + i * 0.16 + ((h % 10) / 100);
      const factor = Math.min(0.88, fcMul);
      const units = team.map((unit, index) => ({ ...unit,
        id: 100001 + index, buffs: new Map(),
        combatAttrs: new Map(unit.combatAttrs),
        atk: Math.max(1, Math.round(unit.atk * factor)),
        hp: Math.max(1, Math.round(unit.hp_max * factor)),
        hp_max: Math.max(1, Math.round(unit.hp_max * factor)),
        def: Math.max(0, Math.round(unit.def * factor)),
        spellDef: Math.max(0, Math.round(unit.spellDef * factor)),
      }));
      out.push({
        order: out.length + 1,
        id: 900000 + (save.seed % 1000) * 10 + i,
        is_robot: 1,
        name: ROBOT_NAMES[h % ROBOT_NAMES.length],
        image: 0,
        lev: Math.max(1, ...units.map(unit => unit.lev)),
        point,
        fc: units.reduce((sum, unit) => sum + fightCapacity({ 11: unit.hp_max, 13: unit.atk, 29: unit.def, 30: unit.spellDef }), 0),
        looks: [],
        units,
      });
    }
    return out;
  }

  pushInfo(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const save = this.state(ctx);
    const data = ctx.world.deps.data;
    const targets = data
      .sheet<Record<string, unknown>>('arena_data', 'targetreward');
    /** ★ 本周累计次数（跨周自动清零）—— 宝箱档位按它判定 */
    const week = arenaWeekCount(player, save, ctx.world.now());
    const standings = (ctx.world.rankEntries?.('arena') ?? []).filter(entry => entry.player.row.zone_id === player.row.zone_id)
      .sort((a, b) => b.arenaPoint - a.arenaPoint || a.player.rid - b.player.rid);
    ctx.session.send(NProto.R14201, {
      point: save.point,
      pos: standings.findIndex(entry => entry.player.rid === player.rid) + 1,
      enemy_list: this.makeOpponents(ctx, save).map(({ units, player: target, ...brief }) => brief),
      log_list: save.logs,
      total_count: week,
      /**
       * ★★★ **`end_time` = 本赛季结束时刻**（2026-10-29 从 DSH 分支合流）—— 原来写死 0，
       * 客户端算出来「剩余时间: 00:00:00」（用户实测截图）。
       *
       * 客户端 `:3408-3410`：`v = e.end_time - now` ⇒ `m_seasonRemainTime` ⇒
       * `CommonUtils.getTimeFormat(...)` 就是面板右下那行「剩余时间」。
       * 周期 = **7 天**（客户端帮助文案 `:38951`「每7天为一个赛季」）。
       */
      end_time: arenaPeriod(ctx.world.now()).end,
      target_awards: Object.keys(targets).map(key => ({ num: Number(key),
        /** status：1 = 已领、2 = 可领、0 = 未达成（客户端 `ArenaConst.EAwardStatus`）*/
        status: save.targetTaken?.includes(Number(key)) ? 1 : week >= Number(key) ? 2 : 0 })),
      free_count: save.free_count,
      log_read_st: save.log_read_st ?? 1,
    });
  }

  private pushOpponent(ctx: GameContext): void {
    if (!ctx.session.player) return;
    const order = Number(ctx.data.order);
    const foe = this.makeOpponents(ctx, this.state(ctx)).find(o => o.order === order);
    if (!foe) return;
    const data = ctx.world.deps.data;
    const heroes = foe.player ? getHeroes(foe.player).heroes : [];
    const hero_list = foe.units.map(unit => {
      const hero = heroes.find(h => h.id === unit.id);
      return hero && foe.player ? new HeroModule().heroToProto(hero, data, foe.player) : {
        id: unit.id, base_id: unit.base_id, realm: unit.realm, career: unit.career, name: unit.name, lev: unit.lev,
        stage: 0, star: unit.star, fc: fightCapacity({ 11: unit.hp_max, 13: unit.atk, 29: unit.def, 30: unit.spellDef }),
        attr_list: [{ key: 11, value: unit.hp_max }, { key: 13, value: unit.atk }, { key: 29, value: unit.def }, { key: 30, value: unit.spellDef }],
        eqm_list: [], weapon_list: [], jinnang_list: [], seal_list: [], skin_id: 0, wake_lev: 0, jade_list: [], horse_list: [],
        dragon_vein_status: 0, dragon_weapon_lev: 0, dragon_eqm_list: [], dragon_slot: 0, tactics_list: [],
        dragon_seal_list: [], brave_soul_status: 0, brave_soul_lev: 0, rune_id: 0, soul_list: [],
      };
    });
    ctx.session.send(NProto.R12090, { rid: BigInt(foe.id), zone_id: ctx.session.player.row.zone_id, name: foe.name,
      sex: foe.player?.row.sex ?? 1, classes: 0, image: foe.image, platform: '', lev: foe.lev, fc: foe.fc,
      guild_name: foe.player?.row.guild_name ?? '', vip: foe.player ? vipLevel(foe.player) : 0, point: foe.point,
      hero_list, pos_list: foe.units.map((unit, i) => ({ pos: unit.pos, id: hero_list[i].id })), looks: foe.looks });
  }

  private onReset(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const save = this.state(ctx);
    save.seed = (save.seed * 7919 + 13) % 100000;
    delete save.opponent_ids;
    player.markDirty('arena');
    markSystemDirty(player, 'arena');
    ctx.session.send(NProto.R14203, { res: 1, msg: '' });
    this.pushInfo(ctx);
  }

  private onClaim(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const num = Number(ctx.data.num);
    const save = this.state(ctx);
    const row = ctx.world.deps.data.record<{ award?: unknown }>('arena_data', 'targetreward', num);
    /** ★ 按**本赛季**累计次数判定（不再是终身累计） */
    const week = arenaWeekCount(player, save, ctx.world.now());
    if (!Number.isInteger(num) || num <= 0 || !row || week < num || save.targetTaken?.includes(num)) {
      ctx.session.send(NProto.R14205, { res: 0, msg: '奖励未达成或已领取', num: Number.isInteger(num) ? num : 0, status: 0 });
      return;
    }
    let got: ReturnType<typeof grantByDesc>;
    try {
      got = player.commitMutation(() => {
        const granted = grantByDesc(player, row.award);
        /** ★ 记到 `targetTaken`（赛季内已领）—— 跨周会清空，可以再领 ✓ */
        save.targetTaken = [...(save.targetTaken ?? []), num];
        player.markDirty('arena');
        return granted;
      });
    } catch (error) {
      ctx.world.log.error(`保存擂台奖励失败: ${String(error)}`);
      ctx.session.send(NProto.R14205, { res: 0, msg: '奖励保存失败，请稍后重试', num, status: 2 });
      return;
    }
    markSystemDirty(player, 'arena');
    ctx.session.send(NProto.R14205, { res: 1, msg: '', num, status: 1 });
    pushGainPopup(ctx.session, got);
    this.pushInfo(ctx);
  }

  private onChallenge(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const order = Number(ctx.data.order);
    const rawId = Number(ctx.data.id);
    const id = Number.isSafeInteger(rawId) && rawId > 0 ? rawId : 0;
    const now = ctx.world.now();
    try { settleArenaSeason(ctx.world, now); }
    catch (error) {
      ctx.world.log.error(`擂台赛季处理失败，暂停挑战: ${String(error)}`);
      ctx.session.send(NProto.R14202, { res: 0, msg: '赛季结算处理中，请稍后重试', order, id: BigInt(id) }); return;
    }
    const save = this.state(ctx);
    const useTicket = save.free_count <= 0;
    if (useTicket && countItem(player, ARENA_TICKET) < 1) {
      ctx.session.send(NProto.R14202, { res: 0, msg: '挑战次数不足', order, id: BigInt(id) });
      return;
    }
    const list = this.makeOpponents(ctx, save);
    const foe = list.find((o) => o.order === order && o.id === id);
    if (!foe || !foe.units.length) {
      ctx.session.send(NProto.R14202, { res: 0, msg: '对手不存在', order, id: BigInt(id) });
      return;
    }
    const record = makeBattleRecord(ctx, player, { type: 7, pvp: true, stageId: 0, sceneId: 101,
      foeName: foe.name, foeUnits: foe.player ? foe.units.map((unit, i) => ({ ...unit, id: 90000 + i })) : foe.units, foePlayer: foe.player });
    (record.role_list[1] as Record<string, unknown>).id = foe.id;
    const win = record.result === 1;

    const change = win ? POINT_WIN : POINT_LOSE;
    const next = structuredClone(save);
    next.point = Math.min(32767, Math.max(0, next.point + change));
    if (!useTicket) next.free_count -= 1;
    next.total_count = Math.min(32767, Number(next.total_count) + 1);
    /** ★ 本周累计次数（宝箱档位按它判定；跨周由 `arenaWeekCount` 清零） */
    next.weekCount = Math.min(32767, Number(next.weekCount ?? 0) + 1);
    next.log_read_st = 0;
    next.seasonParticipation = { key: arenaPeriod(now).key, at: now };
    next.logs.unshift({
      result: win ? 1 : 2,
      s_role_id: player.rid,
      s_name: player.name,
      s_image: 0,
      s_lev: String(player.row.lev),
      s_point: next.point,
      s_point_change: next.point - save.point,
      t_is_robot: foe.is_robot,
      t_role_id: Number(foe.id ?? 0),
      t_name: String(foe.name ?? ''),
      t_image: 0,
      t_lev: Number(foe.lev ?? 1),
      t_point: foe.player ? Math.min(32767, Math.max(0, foe.point - change)) : foe.point,
      t_point_change: foe.player ? Math.min(32767, Math.max(0, foe.point - change)) - foe.point : -change,
      record_id: 0,
      time: now,
      /** ★ 外观快照：挑战者给真实外观，机器人给空数组（否则网关每次都要补齐字段、刷日志） */
      s_looks: buildLooks(player).map((l) => ({
        key: Number(l.key ?? 0),
        val: Number(l.val ?? 0),
        str: String(l.str ?? ''),
      })),
      t_looks: foe.looks,
    });
    if (next.logs.length > ARENA_LOG_MAX) next.logs.length = ARENA_LOG_MAX;
    const nextFoe = foe.player ? structuredClone(this.state(ctx, foe.player)) : undefined;
    if (nextFoe) {
      nextFoe.point = next.logs[0].t_point; nextFoe.log_read_st = 0;
      nextFoe.logs.unshift(structuredClone(next.logs[0]));
      nextFoe.logs[0].result = win ? 4 : 3;
      if (nextFoe.logs.length > ARENA_LOG_MAX) nextFoe.logs.length = ARENA_LOG_MAX;
    }
    try {
      let videoProfiles:[VideoProfile,VideoProfile]|undefined;
      if(ctx.world.modules?.some(m=>m.name==='videoGallery')){
        const standings=(ctx.world.rankEntries?.('arena')??[]).filter(e=>e.player.row.zone_id===player.row.zone_id)
          .sort((a,b)=>b.arenaPoint-a.arenaPoint||a.player.rid-b.player.rid);
        const rank=(rid:number)=>{const n=standings.findIndex(e=>e.player.rid===rid)+1;return n<=65535?n:0;};
        videoProfiles=[videoProfile(ctx,player,rank(player.rid)),foe.player?videoProfile(ctx,foe.player,rank(foe.player.rid)):
          {lev:foe.lev,fc:foe.fc,rank:0,dan:0,artifacts:[]}];
      }
      player.commitMutation(() => {
        if (useTicket && !removeItem(player, ARENA_TICKET, 1)) throw new Error('挑战券不足');
        next.logs[0].record_id = ctx.world.deps.repo.insertBattleRecord(player.row.zone_id, player.rid,
          record as unknown as Record<string, unknown>);
        if(videoProfiles)publishVideoRecord(ctx,next.logs[0].record_id,record,2,videoProfiles);
        if (nextFoe && foe.player) {
          nextFoe.logs[0].record_id = next.logs[0].record_id;
          ctx.world.deps.repo.saveModule(foe.player.rid, 'arena', nextFoe);
        }
        player.set('arena', next);
        recordArenaSeason(ctx.world, [{ rid: player.rid, save: next, challenged: true },
          ...(nextFoe && foe.player ? [{ rid: foe.player.rid, save: nextFoe, challenged: false }] : [])], now);
        dailyTaskProgress(player, DAILY_TASK.arena, 1);
        bumpVipTask(player, 'arenaFight');
        observeSevenGoal(ctx);
      });
    } catch (error) {
      ctx.world.log.error(`保存擂台战报失败: ${String(error)}`);
      ctx.session.send(NProto.R14202, { res: 0, msg: '战报保存失败，请稍后重试', order, id: BigInt(id) });
      return;
    }
    if (nextFoe && foe.player) {
      foe.player.set('arena', nextFoe); markSystemDirty(foe.player, 'arena');
      ctx.world.getOnline?.(foe.player.rid)?.send(NProto.R14207, {});
    }
    ctx.world.invalidateRank?.();
    markSystemDirty(player, 'arena');

    ctx.session.send(NProto.R14202, { res: 1, msg: '', order, id: BigInt(id) });
    markSystemDirty(player, 'achieve');
    if (foe.player) markSystemDirty(foe.player, 'achieve');
    ctx.session.send(NProto.R14206, { ...next.logs[0], award: [] });
    ctx.session.send(NProto.R14002, record as unknown as Record<string, unknown>);
    ctx.session.send(NProto.R14207, {});
    ctx.world.log.info(`擂台挑战 rid=${player.rid} ${win ? '胜' : '负'} 对手=${foe.name} 积分=${next.point}`);
    pushRoleData(ctx.session);
    this.pushInfo(ctx);
  }
}
