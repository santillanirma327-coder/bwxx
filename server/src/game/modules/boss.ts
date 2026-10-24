import { pushMailList } from './mail.ts';
/**
 * 军团BOSS 31201–31213：独立于180xx军团副本。
 * 原生帮助：08–14点挑战，14–20点抢夺，各3次、120秒冷却；
 * 抢夺其他军团成员，实战胜利转移其当前总积分25%；20点后邮件发个人/军团排行奖励。
 * 原生布阵type14/sign5与type15/sign6；战报type9与type10。
 * R31204/31206后必须下发同一结算的R14002。
 * guild_boss_data#1为常量，#2为世界等级对应的军团排名奖励/首领外观，
 * #3为个人排名奖励，#4为世界等级对应的首领属性。boss_round=5为挑战回合上限。
 * 世界等级暂沿用区服平均等级近似，积分rate100按伤害除100解释；未据此宣称与原服完全一致。
 */import type { GameContext, GameModule, ModuleRegistrar } from '../types.ts';
import { NProto } from '../../protocol/consts.ts';
import type { Player } from '../player.ts';
import type { World } from '../world.ts';
import { grantByDesc, pushGainPopup, parseDescriptors } from '../services/rewards.ts';
import { labelToAttr } from '../services/attrs.ts';
import { makeBattleRecord, ourUnits, enemyUnitsFromBriefs } from '../services/battle.ts';
import { unitHeroes, unitName } from '../services/units.ts';
import { getFormationFor } from './formation.ts';
import { getHeroes, HeroModule } from './hero.ts';
import { fightCapacity } from '../services/fighting.ts';

import { guildOf, allGuilds } from './guild.ts';

/* ------------------------- 常量 ------------------------- */

/** 挑战次数上限（`boss_times`，配置里是 3；这里给一个兜底） */
const BOSS_TIMES_FALLBACK = 3;
/** 抢夺次数上限（`snatch_times`） */
const SNATCH_TIMES_FALLBACK = 3;
const BOSS_FORMATION_SIGN = 5;
const SNATCH_FORMATION_SIGN = 6;


/* ------------------------- 存档 ------------------------- */

/**
 * 个人 BOSS 数据（**每个玩家一份**，放玩家存档里）。
 * 排行/伤害是**跨玩家**的，放军团记录里（见 `GbShared`）。
 */
export interface BossSave {
  /** 今日已挑战次数 */
  bossUsed: number;
  /** 今日已抢夺次数 */
  snatchUsed: number;
  /** 购买次数（若有） */
  buyUsed: number;
  /** 今日挑战所得积分 */
  bossScore: number;
  /** 我的抢夺累计得分 */
  snatchScore: number;
  /** 上次挑战时间（CD 用） */
  lastBossAt: number;
  /** 上次抢夺时间 */
  lastSnatchAt: number;
  /** 战报记录（最多 60 条） */
  logs: { log_type: number; name: string; vip: number; score: number; time: number }[];
  /** 日期标记（跨天重置） */
  day: string;
}

export function getBossSave(player: Player): BossSave {
  const s = player.get<BossSave>('boss', () => ({
    bossUsed: 0,
    snatchUsed: 0,
    buyUsed: 0,
    bossScore: 0,
    snatchScore: 0,
    lastBossAt: 0,
    lastSnatchAt: 0,
    logs: [],
    day: '',
  }));
  /** ★ 老存档兜底（`player.get` 的工厂只在首次建存档时跑） */
  s.bossUsed ??= 0;
  s.snatchUsed ??= 0;
  s.buyUsed ??= 0;
  s.bossScore ??= 0;
  s.snatchScore ??= 0;
  s.lastBossAt ??= 0;
  s.lastSnatchAt ??= 0;
  s.logs ??= [];
  s.day ??= '';
  return s;
}

/** 跨天重置（每日 0 点） */
function dayStartAt(now: number): number {
  const date = new Date(now * 1000);
  date.setHours(0, 0, 0, 0);
  return Math.floor(date.getTime() / 1000);
}

function rollover(save: BossSave, now: number): boolean {
  const date = new Date(now * 1000);
  const today = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  if (save.day === today) return false;
  save.day = today;
  save.bossUsed = 0;
  save.snatchUsed = 0;
  save.buyUsed = 0;
  save.lastBossAt = 0;
  save.lastSnatchAt = 0;
  save.bossScore = 0;
  save.snatchScore = 0;
  return true;
}

/* ------------------------- 军团共享数据 ------------------------- */

/**
 * 军团 BOSS 的**跨玩家**数据。
 * 挂在 `GuildRecord` 上（`boss` 字段已经在 `guild.ts` 里定义过，这里复用它的形状）。
 */
interface GbShared {
  /** 兼容旧存档字段；当前活动只有一个首领，固定1 */
  curId: number;
  /** 各轮 BOSS 血量 `{hp, isFin}` */
  rounds: Record<string, { hp: number; isFin: number }>;
  /** 各轮的伤害记录 `rid -> 伤害` */
  hurt: Record<string, Record<string, number>>;
  /** 已用/已购次数（**军团维度**，与个人存档分开；这里保留兼容旧字段） */
  used: number;
  buyCount: number;
  maxHurt: number;
  day: string;
}

/* ------------------------- 工具 ------------------------- */

function toNum(v: unknown, dflt = 0): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : dflt;
}

/** 读 `guild_boss_data#1` 常量 */
function bossCfg(ctx: GameContext): Record<string, number> {
  const row = ctx.world.deps.data.record<Record<string, unknown>>('guild_boss_data', '1', 1);
  return {
    openDay: toNum(row?.open_day, 2),
    bossRound: toNum(row?.boss_round, 5),
    snatchRound: toNum(row?.snatch_round, 20),
    bossStartTime: toNum(row?.boss_start_time, 28800),
    bossEndTime: toNum(row?.boss_end_time, 50399),
    snatchStartTime: toNum(row?.snatch_start_time, 50400),
    snatchEndTime: toNum(row?.snatch_end_time, 72000),
    range: toNum(row?.range, 5),
    rate: Math.max(1, toNum(row?.rate, 100)),
    sceneId: toNum(row?.screen_id, 101),
    bossTimes: toNum(row?.boss_times, BOSS_TIMES_FALLBACK),
    bossCd: toNum(row?.boss_cd, 120),
    snatchRate: toNum(row?.snatch_rate, 2500),
    snatchTimes: toNum(row?.snatch_times, SNATCH_TIMES_FALLBACK),
    snatchCd: toNum(row?.snatch_cd, 120),
  };
}

/** 世界等级（用区服平均等级近似；`#2` 的 `world_lev_*` 用它匹配） */
function worldLevel(ctx: GameContext): number {
  const roles = ctx.world.deps.repo.allRoles();
  if (roles.length === 0) return 1;
  let sum = 0;
  for (const r of roles) sum += toNum(r.lev, 1);
  return Math.max(1, Math.round(sum / roles.length));
}

/** Both the boss appearance and combat attributes are selected by world level. */
function bossUnitAndHp(ctx: GameContext, _round = 1): { unitId: number; hp: number; attr: Record<string, unknown> } {
  const data = ctx.world.deps.data;
  /** `#2` 里有 unit_id（按 world_lev + 伤害档），取当前世界等级匹配的那批 */
  const wl = worldLevel(ctx);
  const rows2 = data.records<Record<string, unknown>>('guild_boss_data', '2');
  const hit2 = rows2.find(
    (r) => wl >= toNum(r.world_lev_lower, 1) && wl <= toNum(r.world_lev_upper, 9999)
  );
  const unitId = toNum(hit2?.unit_id, 0);
  /** `#4` 的 `attr['11']` 是生命上限 */
  const rows4 = data.records<Record<string, unknown>>('guild_boss_data', '4');
  const attrLevel = Math.max(2, wl);
  const hit4 = rows4.find((r) => attrLevel >= toNum(r.lower, 1) && attrLevel <= toNum(r.upper, 9999));
  const hpMax = toNum((hit4?.attr as Record<string, unknown> | undefined)?.['11'], 0);
  return { unitId, hp: hpMax, attr: (hit4?.attr ?? {}) as Record<string, unknown> };
}

function bossFoes(ctx: GameContext) {
  const profile = bossUnitAndHp(ctx);
  if (profile.unitId <= 0 || profile.hp <= 0) return [];
  const foes = enemyUnitsFromBriefs(ctx, unitHeroes(ctx.world.deps.data, profile.unitId).map(h => ({
    base_id: toNum(h.hero_base_id), lev: toNum(h.lev, 1), star: toNum(h.star, 1), wake_lev: toNum(h.wake_lev), pos: toNum(h.pos, 2),
  })));
  for (const unit of foes) {
    for (const [key, value] of Object.entries(profile.attr)) unit.combatAttrs!.set(Number(key), toNum(value));
    unit.hp = unit.hp_max = profile.hp;
    unit.atk = toNum(profile.attr['13']);
    unit.def = toNum(profile.attr['29']); unit.spellDef = toNum(profile.attr['30']);
    unit.critRateBonus = toNum(profile.attr['77']); unit.antiCritBonus = toNum(profile.attr['78']);
    unit.anger = 2 + toNum(profile.attr['83']);
  }
  return foes;
}

function isPhase(ctx: GameContext, start: number, end: number): boolean {
  const second = ctx.world.now() - dayStartAt(ctx.world.now());
  return second >= start && second <= end;
}

function bossIsOpen(ctx: GameContext, cfg: Record<string, number>): boolean {
  const opened = toNum(ctx.world.deps.config.openTime);
  if (opened <= 0) return true;
  const date = new Date(dayStartAt(opened) * 1000);
  date.setDate(date.getDate() + cfg.openDay - 1);
  return ctx.world.now() >= Math.floor(date.getTime() / 1000);
}

function participated(save: BossSave): boolean {
  return save.bossUsed > 0 || save.snatchUsed > 0 || save.bossScore + save.snatchScore > 0;
}

/** Mail inserts and the daily marker commit together, including offline participants. */
export function settleGuildBoss(world: World): void {
  const repo = world.deps.repo; const now = world.now();
  const clock = new Date(now * 1000);
  const today = `${clock.getFullYear()}-${String(clock.getMonth() + 1).padStart(2, '0')}-${String(clock.getDate()).padStart(2, '0')}`;
  const cfg = world.deps.data.record<Record<string, unknown>>('guild_boss_data', '1', 1);
  const end = toNum(cfg?.snatch_end_time, 72000);
  const groups = new Map<string, { rid: number; guild: number; score: number }[]>();
  const roles = repo.allRoles();
  for (const row of roles) {
    const player = world.getOnline(row.rid)?.player ?? world.createPlayer(row);
    const saved = player.peek<Partial<BossSave>>('boss') ?? repo.loadModule<Partial<BossSave>>(row.rid, 'boss', {});
    const day = String(saved.day ?? '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day > today || day === today && now <= dayStartAt(now) + end) continue;
    if (repo.getGlobal(`guildBoss:settled:${day}`)) continue;
    if (!(toNum(saved.bossUsed) > 0 || toNum(saved.snatchUsed) > 0 || toNum(saved.bossScore) + toNum(saved.snatchScore) > 0)) continue;
    const rows = groups.get(day) ?? [];
    rows.push({ rid: player.rid, guild: Number(player.row.guild_id), score: Math.max(0, toNum(saved.bossScore) + toNum(saved.snatchScore)) });
    groups.set(day, rows);
  }
  for (const [day, participants] of groups) {
    const notices: { rid: number; id: number }[] = [];
    repo.transaction(() => {
      if (repo.getGlobal(`guildBoss:settled:${day}`)) return;
      const send = (rid: number, award: unknown, title: string, content: string) => {
        const attach = { assets: [] as { type: number; val: number }[], items: [] as { base_id: number; bind: number; quantity: number }[] };
        for (const desc of parseDescriptors(award)) {
          if (desc.type !== 'gain') continue;
          if (desc.label === 'item') attach.items.push({ base_id: Number(desc.base_id), bind: Number(desc.bind ?? 1), quantity: Number(desc.num) });
          else { const attr = labelToAttr(desc.label); if (attr === undefined) throw new Error(`军团BOSS奖励资源无效: ${desc.label}`); attach.assets.push({ type: attr, val: Number(desc.num) }); }
        }
        if (!attach.assets.length && !attach.items.length) return;
        const id = repo.addMail({ rid, title, content, sender: '系统', items: JSON.stringify(attach), created_at: now, expire_at: now + 30 * 86400 });
        notices.push({ rid, id });
      };
      const personal = participants.filter(p => p.guild > 0).sort((a, b) => b.score - a.score || a.rid - b.rid);
      const rewards = world.deps.data.records<Record<string, unknown>>('guild_boss_data', '3');
      personal.slice(0, toNum(cfg?.role_rank_num, 100)).forEach((p, index) => {
        const rank = index + 1; const reward = rewards.find(r => rank >= toNum(r.lower) && rank <= toNum(r.upper));
        if (reward) send(p.rid, reward.award, `军团BOSS个人排名奖励 ${day}`, `本次军团BOSS个人积分排名第${rank}名。`);
      });
      const guilds = repo.allGuilds().map(row => allGuilds().find(g => g.id === row.guild_id) ?? { id: row.guild_id, members: JSON.parse(row.members) });
      const rankings = guilds.map(g => ({ g, score: participants.filter(p => p.guild === g.id).reduce((sum, p) => sum + p.score, 0) }))
        .filter(g => participants.some(p => p.guild === g.g.id)).sort((a, b) => b.score - a.score || a.g.id - b.g.id);
      const wl = Math.max(1, Math.round(roles.reduce((sum, r) => sum + toNum(r.lev, 1), 0) / Math.max(1, roles.length)));
      const awards = world.deps.data.records<Record<string, unknown>>('guild_boss_data', '2');
      rankings.slice(0, toNum(cfg?.guild_rank_num, 100)).forEach(({ g }, index) => {
        const rank = index + 1; const reward = awards.find(r => wl >= toNum(r.world_lev_lower) && wl <= toNum(r.world_lev_upper) && rank >= toNum(r.lower) && rank <= toNum(r.upper));
        if (reward) for (const rid of Object.keys(g.members)) send(Number(rid), reward.award, `军团BOSS军团排名奖励 ${day}`, `本次军团BOSS军团总积分排名第${rank}名。`);
      });
      repo.setGlobal(`guildBoss:settled:${day}`, JSON.stringify({ at: now, participants: participants.length }));
    });
    for (const n of notices) pushMailList(world,n.rid);
  }
}

/**
 * ★★★ **`R31201.figure_id` 必须是 `figure_data#1` 的 `id`，不能直接发 `unit_id`**。
 *
 * ## 客户端依据（`reference/main.beautified.js`）
 *
 * ```js
 * // 52307: 收到 R31201 → 52323 setBossModel(i.fgId)
 * setBossModel = function (t) {
 *   var e = SettingCtrl.gInst().getCurlModel().getFigureConfigById(t);   // ← figure_data#1 按 id 查
 *   var i = GlobalCtrl.gInst().getSkinModelRes(t, e.base_id.toString());  // ← e 为 null 时这里就抛异常
 *   var s = HeroCtrl.gInst().getHeroBaseByBaseId(e.base_id);
 *   ...
 * }
 * ```
 *
 * `guild_boss_data#2.unit_id` 是 **`unit_data` 的 id**（`10001` = 「军团boss-司马懿」），
 * `figure_data#1` 里根本没有 `id = 10001` 的行 ⇒ `getFigureConfigById` 返回 `null`
 * ⇒ `setBossModel` 里 `e.base_id` 抛异常 ⇒ **`setDate` 中断：BOSS 没模型、
 * 时间和按钮状态全都没初始化 ⇒ 点「挑战」毫无反应**。
 * （用户报的「军团 boss 没模型且打不了」就是这一个根因。）
 *
 * ## 映射链（配置实测）
 *
 * ```
 * unit_data#unit[10001].hero_base_id = 105010
 *   → figure_data#1 里 base_id == 105010 的那行 id = 10501001   ← 这才是 figure_id
 * ```
 * 12 个 BOSS 单位（10001~10012）全部能这样查到唯一一行，无缺失。
 */
function bossFigureId(ctx: GameContext, unitId: number): number {
  const data = ctx.world.deps.data;
  /** 万一以后配置直接给了 figure id，原样放行（幂等、不破坏） */
  if (data.record('figure_data', '1', unitId)) return unitId;
  const unit = data.record<Record<string, unknown>>('unit_data', 'unit', unitId);
  const heroBase = toNum(unit?.hero_base_id, 0);
  const rows = data.records<Record<string, unknown>>('figure_data', '1');
  if (heroBase > 0) {
    const hit = rows.find((r) => toNum(r.base_id, 0) === heroBase);
    if (hit) return toNum(hit.id, 0);
  }
  /**
   * 兜底：**绝不能给 0**（给 0 客户端同样会 `getFigureConfigById(0) == null` 抛异常）。
   * 配置里 `figure id = base_id × 100 + 1` 是实测规律，取不到就退到第一行，
   * 保证面板至少能初始化（模型可能不是这只 BOSS，但按钮/时间全部可用）。
   */
  if (heroBase > 0) return heroBase * 100 + 1;
  return rows.length > 0 ? toNum(rows[0].id, 0) : 0;
}

export class BossModule implements GameModule {
  readonly name = 'boss';

  private state(ctx: GameContext, player: Player): BossSave {
    const save = getBossSave(player);
    if (rollover(save, ctx.world.now())) player.markDirty('boss');
    return save;
  }

  private role(ctx: GameContext, rid: number): Player | undefined {
    const online = ctx.world.getOnline(rid)?.player;
    if (online) return online;
    const row = ctx.world.deps.repo.getRole(rid);
    return row ? ctx.world.createPlayer(row) : undefined;
  }

  register(reg: ModuleRegistrar): void {
    const on = (cmd: number, handler: (ctx: GameContext) => void) => reg.on(cmd, ctx => { settleGuildBoss(ctx.world); handler(ctx); });
    on(NProto.S31201, (ctx) => this.pushInfo(ctx));
    on(NProto.S31202, (ctx) => this.pushGuildRank(ctx));
    on(NProto.S31203, (ctx) => this.pushRoleRank(ctx));
    on(NProto.S31204, (ctx) => this.onChallenge(ctx));
    on(NProto.S31205, (ctx) => this.pushSnatchList(ctx));
    on(NProto.S31206, (ctx) => this.onSnatch(ctx));
    on(NProto.S31207, (ctx) => this.pushGuildReward(ctx));
    on(NProto.S31208, (ctx) => this.pushSingleReward(ctx));
    on(NProto.S31213, (ctx) => this.pushLogs(ctx));
  }

  onEnter(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    settleGuildBoss(ctx.world);
    const save = getBossSave(player);
    if (rollover(save, ctx.world.now())) player.markDirty('boss');
  }

  /* ------------------------- 31201 基本信息 ------------------------- */

  /**
   * `S31201` → `R31201`。
   *
   * 客户端 `scmd31201Handler` 读：
   * `figure_id / challenge_stime / challenge_etime / snatch_stime / snatch_etime /
   *  boss_times / snatch_times / next_boss_time / next_snatch_time`
   */
  private pushInfo(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const cfg = bossCfg(ctx);
    const save = getBossSave(player);
    if (rollover(save, ctx.world.now())) player.markDirty('boss');
    const now = ctx.world.now();
    /** 当天 0 点（配置里的时间是"当天秒数"28800 = 08:00） */
    const dayStart = dayStartAt(now);
    /**
     * ★ `shared()` 需要 `player` 参数，且返回 `{g, st}`，`curId` 在 `st` 里。
     *   （写成 `this.shared(ctx)?.curId` 会拿到 undefined → 后面读 `.row` 直接抛异常）
     */
    const { unitId } = bossUnitAndHp(ctx, this.shared(ctx, player)?.st.curId ?? 1);
    ctx.session.send(NProto.R31201, {
      /**
       * ⚠️ `figure_id` **不是** `unit_id`！客户端 `setBossModel` 拿它去查
       * `figure_data#1`（`getFigureConfigById`），查不到就直接抛异常、整个面板初始化失败
       * （没模型 + 按钮全不响应）。映射见 `bossFigureId()` 的长注释。
       */
      figure_id: bossFigureId(ctx, unitId),
      challenge_stime: dayStart + cfg.bossStartTime,
      challenge_etime: dayStart + cfg.bossEndTime,
      snatch_stime: dayStart + cfg.snatchStartTime,
      snatch_etime: dayStart + cfg.snatchEndTime,
      /** 已用次数：原生界面显示配置上限减去本字段。 */
      boss_times: save.bossUsed,
      snatch_times: save.snatchUsed,
      /** 下次可挑战时间（CD 未到就给恢复时间，否则给下一场的开始时间） */
      next_boss_time: Math.max(save.lastBossAt + cfg.bossCd, dayStart + cfg.bossStartTime),
      next_snatch_time: Math.max(save.lastSnatchAt + cfg.snatchCd, dayStart + cfg.snatchStartTime),
    });
  }

  /* ------------------------- 31202 / 31203 排行 ------------------------- */

  /**
   * `S31202` → `R31202` **公会排行**。
   * `{rank_list[{nth,name,num,score}], self_guild_nth, self_guild_score, num, name}`
   */
  private pushGuildRank(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const mine = guildOf(player);
    /** 汇总每个军团的总分（取成员分数之和 —— 用在线成员的个人存档算） */
    const list: { nth: number; name: string; num: number; score: number; id: number }[] = [];
    for (const g of allGuilds()) {
      let score = 0;
      let num = 0;
      for (const ridStr of Object.keys(g.members)) {
        num++;
        const online = this.role(ctx, Number(ridStr));
        if (online) {
          const s = this.state(ctx, online);
          score += s.bossScore + s.snatchScore;
        }
      }
      list.push({ nth: 0, name: g.name, num, score, id: g.id });
    }
    list.sort((a, b) => b.score - a.score);
    list.forEach((x, i) => (x.nth = i + 1));
    const self = mine ? list.find((x) => x.id === mine.id) : undefined;
    ctx.session.send(NProto.R31202, {
      rank_list: list.slice(0, 50).map((x) => ({ nth: x.nth, name: x.name, num: x.num, score: BigInt(x.score) })),
      self_guild_nth: self?.nth ?? 0,
      self_guild_score: BigInt(self?.score ?? 0),
      num: list.length,
      name: mine?.name ?? '',
    });
  }

  /**
   * `S31203` → `R31203` **个人排行**。
   * `{rank_list[{nth,name,boss_score,snatch_score,vip_lev}], self_nth, self_boss_score, self_snatch_score}`
   */
  private pushRoleRank(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const rids = ctx.world.deps.repo.allRoles().filter(r => guildOf(this.role(ctx, r.rid)!)).map(r => r.rid);
    const rows: { nth: number; name: string; boss: number; snatch: number; vip: number; rid: number }[] = [];
    for (const rid of rids) {
      const online = ctx.world.getOnline(rid)?.player;
      const row = ctx.world.deps.repo.allRoles().find((r) => r.rid === rid);
      const p = online ?? (row ? ctx.world.createPlayer(row) : undefined);
      if (!p) continue;
      const s = this.state(ctx, p);
      if (!participated(s)) continue;
      rows.push({ nth: 0, name: String(p.name ?? ''), boss: s.bossScore, snatch: s.snatchScore, vip: Number(p.row.vip_lev ?? 0), rid });
    }
    rows.sort((a, b) => b.boss + b.snatch - (a.boss + a.snatch) || a.rid - b.rid);
    rows.forEach((x, i) => (x.nth = i + 1));
    const self = rows.find((x) => x.rid === player.rid);
    ctx.session.send(NProto.R31203, {
      rank_list: rows.slice(0, 50).map((x) => ({
        nth: x.nth,
        name: x.name,
        boss_score: BigInt(x.boss),
        snatch_score: BigInt(x.snatch),
        vip_lev: x.vip,
      })),
      self_nth: self?.nth ?? 0,
      self_boss_score: BigInt(self?.boss ?? 0),
      self_snatch_score: BigInt(self?.snatch ?? 0),
    });
  }

  /* ------------------------- 31204 挑战 ------------------------- */

  /**
   * `S31204` → `R31204` **挑战 BOSS**。
   *
   * ★ 服务端**先把伤害算好**再回包；客户端拿到后播战斗动画、
   *   结束时用 `damage` / `get_boss_score` 填结算面板。
   *
   * 返回：`{res, msg, damage, get_boss_score, next_boss_time, boss_times}`
   */
  private onChallenge(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const cfg = bossCfg(ctx);
    const save = this.state(ctx, player);
    const now = ctx.world.now();
    const fail = (msg: string): void => {
      const current = getBossSave(player);
      ctx.session.send(NProto.R31204, { res: 0, msg, damage: 0n, get_boss_score: 0n,
        next_boss_time: current.lastBossAt ? current.lastBossAt + cfg.bossCd : dayStartAt(now) + cfg.bossStartTime,
        boss_times: current.bossUsed });
    };
    const g = guildOf(player);
    if (!g) return fail('未加入军团');
    if (!bossIsOpen(ctx, cfg)) return fail('军团BOSS尚未开启');
    if (!isPhase(ctx, cfg.bossStartTime, cfg.bossEndTime)) return fail('当前不在BOSS挑战时间');
    if (save.bossUsed >= cfg.bossTimes) return fail('今日挑战次数已用完');
    if (save.lastBossAt > 0 && now < save.lastBossAt + cfg.bossCd) return fail('挑战冷却中');
    let record: ReturnType<typeof makeBattleRecord>;
    try {
      const foes = bossFoes(ctx);
      if (!foes.length) return fail('BOSS配置不可用');
      record = makeBattleRecord(ctx, player, { type: 9, stageId: 0, sceneId: cfg.sceneId,
        formationSign: BOSS_FORMATION_SIGN, positions: getFormationFor(player, BOSS_FORMATION_SIGN), maxRounds: cfg.bossRound, foeUnits: foes,
        foeName: unitName(ctx.world.deps.data, bossUnitAndHp(ctx).unitId) || '军团BOSS' });
      if (!record.role_list[0]?.hero_list?.length) return fail('请先设置挑战阵容');
    } catch (error) {
      ctx.world.log.error(`军团BOSS战报生成失败: ${String(error)}`); return fail('战斗数据不可用');
    }
    const damage = record.role_list[1].hero_list.reduce((sum, u) => sum +
      Math.max(0, Number(u.hp) - Number(record.foe_hp_left[String(u.id)] ?? u.hp)), 0);
    const score = Math.floor(damage / cfg.rate);
    const before = structuredClone(g);
    try {
      player.commitMutation(() => {
        save.bossUsed++; save.lastBossAt = now; save.bossScore += score;
        const shared = this.shared(ctx, player)!.st;
        shared.maxHurt = Math.max(shared.maxHurt, damage);
        const hurt = shared.hurt['1'] ??= {};
        hurt[String(player.rid)] = toNum(hurt[String(player.rid)]) + damage;
        player.markDirty('boss');
        ctx.world.deps.repo.saveGuild(g);
      });
    } catch (error) {
      for (const key of Object.keys(g)) delete (g as any)[key]; Object.assign(g, before);
      ctx.world.log.error(`军团BOSS结算保存失败: ${String(error)}`); return fail('结算保存失败，请重试');
    }
    ctx.session.send(NProto.R31204, { res: 1, msg: '', damage: BigInt(damage), get_boss_score: BigInt(score),
      next_boss_time: now + cfg.bossCd, boss_times: save.bossUsed });
    ctx.session.send(NProto.R14002, record as unknown as Record<string, unknown>);
    this.broadcastDamage(ctx, g, player, damage);
  }
  /* ------------------------- 31205 / 31206 抢夺 ------------------------- */

  /**
   * `S31205` → `R31205` **抢夺列表**。
   * 客户端按 `pos_list`（武将站位）逐个匹配 `hero_list`，所以要两个都给。
   */
  private pushSnatchList(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const g = guildOf(player);
    const list: Record<string, unknown>[] = [];
    /** The native rules explicitly say members of other guilds. */
    const rids = g ? ctx.world.deps.repo.allRoles().map(r => r.rid) : [];
    for (const rid of rids) {
      if (rid === player.rid) continue;
      const online = ctx.world.getOnline(rid)?.player;
      const row = ctx.world.deps.repo.allRoles().find((r) => r.rid === rid);
      const p = online ?? (row ? ctx.world.createPlayer(row) : undefined);
      if (!p) continue;
      const s = this.state(ctx, p);
      /**
       * ★ 不要把 0 分的玩家过滤掉！
       *   刚开的活动里所有人都是 0 分，一过滤就变成**空列表**
       *   （实测踩过：两个新号都在团里，抢夺列表却是 0 人）。
       *   只排除自己（上面已 continue）即可。
       */
      const foeGuild = guildOf(p);
      if (!foeGuild || foeGuild.id === g!.id) continue;
      const positions = getFormationFor(p, SNATCH_FORMATION_SIGN);
      const units = ourUnits(ctx, p, undefined, SNATCH_FORMATION_SIGN, positions);
      if (!units.length) continue;
      const fc = units.reduce((sum, u) => sum + fightCapacity({ 11: u.hp_max, 13: u.atk, 29: u.def, 30: u.spellDef }), 0);
      const heroes = getHeroes(p).heroes;
      const ids = new Set(Object.values(positions));
      list.push({
        id: BigInt(rid),
        vip_lev: Number(p.row.vip_lev ?? 0),
        name: String(p.name ?? ''),
        boss_score: BigInt(s.bossScore),
        snatch_score: BigInt(s.snatchScore),
        nth: 0,
        fc,
        guild_name: foeGuild?.name ?? '',
        /** 站位列表：客户端拿它去 hero_list 里匹配 */
        pos_list: Object.entries(positions).map(([pos, id]) => ({ pos: Number(pos), id })),
        hero_list: heroes.filter(h => ids.has(h.id)).map(h => new HeroModule().heroToProto(h, ctx.world.deps.data, p)),
      });
    }
    /** 按总分排序给 nth */
    list.sort((a, b) => Number((b.boss_score as bigint) + (b.snatch_score as bigint) - (a.boss_score as bigint) - (a.snatch_score as bigint)));
    list.forEach((x, i) => (x.nth = i + 1));
    const mine = g ? getBossSave(player) : null;
    ctx.session.send(NProto.R31205, {
      snatch_list: list.slice(0, 20),
      self_nth: 0,
      self_boss_score: BigInt(mine?.bossScore ?? 0),
      self_snatch_score: BigInt(mine?.snatchScore ?? 0),
      name: player.name,
    });
  }

  /**
   * `S31206 {id}` → `R31206` **抢夺**某玩家。
   *
   * 返回：`{res, msg, id, get_snatch_score, self_snatch_score, next_snatch_time, snatch_times}`
   */
  private onSnatch(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const cfg = bossCfg(ctx); const save = this.state(ctx, player); const now = ctx.world.now();
    const raw = Number(ctx.data.id);
    const target = Number.isSafeInteger(raw) && raw > 0 ? raw : 0;
    const fail = (msg: string): void => {
      const current = getBossSave(player);
      ctx.session.send(NProto.R31206, { res: 0, msg, id: BigInt(target), get_snatch_score: 0n,
        self_snatch_score: BigInt(current.snatchScore), snatch_times: current.snatchUsed,
        next_snatch_time: current.lastSnatchAt ? current.lastSnatchAt + cfg.snatchCd : dayStartAt(now) + cfg.snatchStartTime });
    };
    const guild = guildOf(player);
    if (!guild) return fail('未加入军团');
    if (!bossIsOpen(ctx, cfg)) return fail('军团BOSS尚未开启');
    if (!isPhase(ctx, cfg.snatchStartTime, cfg.snatchEndTime)) return fail('当前不在积分抢夺时间');
    if (!target || target === player.rid) return fail('抢夺目标无效');
    if (save.snatchUsed >= cfg.snatchTimes) return fail('今日抢夺次数已用完');
    if (save.lastSnatchAt > 0 && now < save.lastSnatchAt + cfg.snatchCd) return fail('抢夺冷却中');
    const foe = this.role(ctx, target);
    const foeGuild = foe ? guildOf(foe) : undefined;
    if (!foe || !foeGuild || foeGuild.id === guild.id) return fail('只能抢夺其他军团成员');
    const foeSave = this.state(ctx, foe);
    let record: ReturnType<typeof makeBattleRecord>;
    try {
      const units = ourUnits(ctx, foe, undefined, SNATCH_FORMATION_SIGN, getFormationFor(foe, SNATCH_FORMATION_SIGN)).map((unit, i) => ({ ...unit, id: 90000 + i }));
      if (!units.length) return fail('对方未设置抢夺阵容');
      record = makeBattleRecord(ctx, player, { type: 10, stageId: 0, sceneId: cfg.sceneId, formationSign: SNATCH_FORMATION_SIGN, positions: getFormationFor(player, SNATCH_FORMATION_SIGN),
        maxRounds: cfg.snatchRound, foeUnits: units, foeName: foe.name, foePlayer: foe });
      if (!record.role_list[0]?.hero_list?.length) return fail('请先设置抢夺阵容');
      Object.assign(record.role_list[1], { id: target, type: 0, sex: foe.row.sex });
    } catch (error) {
      ctx.world.log.error(`军团BOSS抢夺战报失败: ${String(error)}`); return fail('战斗数据不可用');
    }
    const win = record.result === 1;
    const total = foeSave.bossScore + foeSave.snatchScore;
    const stolen = win ? Math.min(total, Math.max(0, Math.floor(total * cfg.snatchRate / 10000))) : 0;
    const nextFoe = structuredClone(foeSave);
    const fromBoss = Math.min(nextFoe.bossScore, stolen);
    nextFoe.bossScore -= fromBoss; nextFoe.snatchScore -= stolen - fromBoss;
    try {
      player.commitMutation(() => {
        save.snatchUsed++; save.lastSnatchAt = now; save.snatchScore += stolen;
        this.addLog(ctx, player, win ? 1 : 2, foe.name, stolen, Number(foe.row.vip_lev ?? 0));
        nextFoe.logs.push({ log_type: win ? 3 : 4, name: player.name,
          vip: Number(player.row.vip_lev ?? 0), score: stolen, time: now });
        if (nextFoe.logs.length > 60) nextFoe.logs.splice(0, nextFoe.logs.length - 60);
        player.markDirty('boss');
        ctx.world.deps.repo.saveModule(foe.rid, 'boss', nextFoe);
      });
    } catch (error) {
      ctx.world.log.error(`军团BOSS抢夺结算失败: ${String(error)}`); return fail('结算保存失败，请重试');
    }
    // The target's live cache is replaced only after both records are durable.
    foe.set('boss', nextFoe);
    ctx.session.send(NProto.R31206, { res: 1, msg: '', id: BigInt(target), get_snatch_score: BigInt(stolen),
      self_snatch_score: BigInt(save.snatchScore), next_snatch_time: now + cfg.snatchCd, snatch_times: save.snatchUsed });
    ctx.session.send(NProto.R14002, record as unknown as Record<string, unknown>);
    this.broadcastSnatch(ctx, player, foe, stolen, win);
  }
  /* ------------------------- 31207 / 31208 奖励预览 ------------------------- */

  /**
   * `S31207` → `R31207` **公会排名奖励**。
   * `{unit_id, self_guild_nth, world_lv}` —— 客户端拿 world_lv + unit_id 去过滤 `#2`。
   */
  private pushGuildReward(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const shared = this.shared(ctx, player)?.st;
    const round = shared?.curId ?? 1;
    const { unitId } = bossUnitAndHp(ctx, round);
    /** 我方公会名次 */
    let nth = 0;
    const g = guildOf(player);
    if (g) {
      const all = allGuilds()
        .map((x) => {
          let score = 0;
          for (const ridStr of Object.keys(x.members)) {
            const p = this.role(ctx, Number(ridStr));
            if (p) {
              const s = this.state(ctx, p);
              score += s.bossScore + s.snatchScore;
            }
          }
          return { id: x.id, score };
        })
        .sort((a, b) => b.score - a.score);
      nth = all.findIndex((x) => x.id === g.id) + 1;
    }
    ctx.session.send(NProto.R31207, { unit_id: unitId, self_guild_nth: nth, world_lv: worldLevel(ctx) });
  }

  /** `S31208` → `R31208` **个人排名奖励**：`{self_nth}` */
  private pushSingleReward(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const rids = ctx.world.deps.repo.allRoles().map(r => r.rid);
    const mine = this.state(ctx, player);
    const myScore = mine.bossScore + mine.snatchScore;
    let nth = 1;
    for (const rid of rids) {
      if (rid === player.rid) continue;
      const online = ctx.world.getOnline(rid)?.player;
      const row = ctx.world.deps.repo.allRoles().find((r) => r.rid === rid);
      const p = online ?? (row ? ctx.world.createPlayer(row) : undefined);
      if (!p || !guildOf(p)) continue;
      const s = this.state(ctx, p);
      if (participated(s) && (s.bossScore + s.snatchScore > myScore || s.bossScore + s.snatchScore === myScore && rid < player.rid)) nth++;
    }
    ctx.session.send(NProto.R31208, { self_nth: participated(mine) ? nth : 0 });
  }

  /* ------------------------- 31213 战报 ------------------------- */

  /**
   * `S31213` → `R31213` **战报记录**。
   * `{log_list[{month, day, day_log_list[{log_type, name, vip, score, time}]}]}`
   */
  private pushLogs(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const save = getBossSave(player);
    /** 按天分组 */
    const byDay = new Map<string, { month: number; day: number; day_log_list: Record<string, unknown>[] }>();
    for (const l of save.logs) {
      const d = new Date(l.time * 1000);
      const key = `${d.getMonth() + 1}-${d.getDate()}`;
      if (!byDay.has(key)) byDay.set(key, { month: d.getMonth() + 1, day: d.getDate(), day_log_list: [] });
      byDay.get(key)!.day_log_list.push({
        log_type: l.log_type,
        name: l.name,
        vip: l.vip,
        score: BigInt(l.score),
        time: l.time,
      });
    }
    ctx.session.send(NProto.R31213, {
      log_list: [...byDay.values()].sort((a, b) => b.month - a.month || b.day - a.day).slice(0, 7),
    });
  }

  /* ------------------------- 双人弹幕 ------------------------- */

  /**
   * 伤害播报：**自己**用 `31212`（单条，带播报特效），**军团其他人**用 `31211`（多条）。
   *
   * 客户端 `scmd31212Handler` / `scmd31211Handler` 都拼成
   * 「{name}对军团boss造成了{damage}伤害」的弹幕。
   */
  private broadcastDamage(ctx: GameContext, g: GuildRecord, me: Player, damage: number): void {
    const payload = { name: String(me.name ?? ''), damage: BigInt(damage) };
    for (const ridStr of Object.keys(g.members)) {
      const rid = Number(ridStr);
      const s = ctx.world.getOnline(rid);
      if (!s) continue;
      if (rid === me.rid) s.send(NProto.R31212, payload);
      else s.send(NProto.R31211, { list: [payload] });
    }
  }

  /**
   * 抢夺弹幕：**双方**拿 `31209`（带双方信息），**军团其他人**拿 `31210`。
   *
   * `result`：1 = 抢成功（客户端拼「{name2}被{name}抢走{score}积分」），
   *           其它 = 失败（「{name}技不如人，抢夺{name2}失败」）。
   */
  private broadcastSnatch(ctx: GameContext, me: Player, foe: Player, score: number, win: boolean): void {
    const payload = {
      name: String(me.name ?? ''),
      vip_lev: Number(me.row.vip_lev ?? 0),
      name2: String(foe.name ?? ''),
      vip_lev2: Number(foe.row.vip_lev ?? 0),
      result: win ? 1 : 0,
      score: BigInt(score),
    };
    this.sendTo(ctx, me.rid, NProto.R31209, payload);
    this.sendTo(ctx, foe.rid, NProto.R31209, payload);
    const g = guildOf(me);
    if (!g) return;
    for (const ridStr of Object.keys(g.members)) {
      const rid = Number(ridStr);
      if (rid === me.rid || rid === foe.rid) continue;
      this.sendTo(ctx, rid, NProto.R31210, { list: [payload] });
    }
  }

  private sendTo(ctx: GameContext, rid: number, cmd: number, data: Record<string, unknown>): void {
    ctx.world.getOnline(rid)?.send(cmd, data);
  }

  /* ------------------------- 存档工具 ------------------------- */

  /**
   * 取/初始化军团的 BOSS **共享**数据（跨玩家）。
   * `guild.boss` 的形状在 `guild.ts` 里已经定义过，这里按 `GbShared` 用它。
   */
  private shared(ctx: GameContext, player: Player) {
    const g = guildOf(player);
    if (!g) return null;
    g.boss ??= { curId: 1, rounds: {}, hurt: {}, used: 0, buyCount: 0, maxHurt: 0, day: '' };
    const st = g.boss as unknown as GbShared;
    const date = new Date(ctx.world.now() * 1000);
    const day = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    if (st.day !== day) Object.assign(st, { day, curId: 1, rounds: {}, hurt: {}, used: 0, buyCount: 0, maxHurt: 0 });
    st.rounds ??= {};
    st.hurt ??= {};
    // boss_round is the combat round limit, not a sequence of five bosses.
    st.curId = 1;
    /** 轮次没初始化过就按配置取血量 */
    if (!st.rounds[String(st.curId)]) {
      const { hp } = bossUnitAndHp(ctx, st.curId);
      st.rounds[String(st.curId)] = { hp, isFin: 0 };
    }
    return { g, st };
  }

  private addLog(ctx: GameContext, player: Player, logType: number, name: string, score: number, vip: number): void {
    const save = getBossSave(player);
    save.logs.push({
      log_type: logType,
      name,
      vip,
      score,
      time: ctx.world.now(),
    });
    if (save.logs.length > 60) save.logs.splice(0, save.logs.length - 60);
  }
}

/** 供 `guild.ts` 复用：按名次区间取奖励 */
export function rankAwardOf(ctx: GameContext, nth: number): unknown {
  const rows = ctx.world.deps.data.records<Record<string, unknown>>('guild_boss_data', '3');
  const hit = rows.find((r) => nth >= toNum(r.lower, 0) && nth <= toNum(r.upper, 9999));
  return hit?.award;
}

/** 结算时发排名奖励并弹「恭喜获得」 */
export function grantBossRankAward(ctx: GameContext, player: Player, nth: number): void {
  const award = rankAwardOf(ctx, nth);
  if (!award) return;
  const got = grantByDesc(player, award);
  pushGainPopup(ctx.session, got);
}
