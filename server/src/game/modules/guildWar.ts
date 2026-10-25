/**
 * ★★★ **军团战**（客户端 `GldWrCtrl` / `GldWrModel`，协议段 **`18125`~`18135`**）—— 2026-10-09 新增。
 *
 * > 用户报：「等会修一下军团战」+ 截图里主城按钮的倒计时显示
 * > `每周一、三、五开启：0-497629:0-51:0-59`（≈56 年）。
 * > 根因：**服务端整块没实现** ⇒ 网关 `defaultReply` 回全零 ⇒ 客户端
 * > `sTime = challenge_stime = 0` ⇒ `sTime - now` 是巨大负数 ⇒ 格式化出那种畸形数字。
 *
 * ## 一、协议（逐条对着客户端读出来的，`main.min_e2686cb9.js` 偏移见括号）
 *
 * 客户端 `GldWrCtrl.regNetLit` 注册 **R18125~R18135**（11 个）；
 * `reqDataBeforeEnter`（`:608717`）在 `getTheServerDay() >= 3` 后发 `S18125 / S18126 / S18131 / S18134`。
 *
 * | 协议 | C→S | S→C | 客户端读法 |
 * |---|---|---|---|
 * | `18125` | 空 | `is_cls, status, challenge_stime, challenge_etime, challenge_times, box_etime` | `is_cls==1`=跨服、`status==1`=开启；**三个时间都是「时间戳」**（客户端直接 `- now`，`:610578`）|
 * | `18126` | 空 | `city_occupy:[{city_id, guild_id, guild_name, combat_id, zone_id}]` | `combat_id` = **`unit_data#hero` 的阵型行 id**（客户端 `getUnitHeroConfig(combatId)[city_hero-1]`，`:3513933`）|
 * | `18127` | `city_id` | `city_guild_rank[…], my_rank, my_gmb_num, my_gdamage, my_zone_id` | 单城**军团**榜 |
 * | `18128` | `city_id` | `city_role_rank[…], my_rank, my_damage, my_zone_id` | 单城**个人**榜 |
 * | `18129` | 空 | `guild_rank[…occupy_cities], my_rank, my_gmb_num, my_city_num, my_gdamage, my_zone_id` | 总军团榜 |
 * | `18130` | 空 | `role_rank[…], my_rank, my_damage, my_zone_id` | 总个人榜 |
 * | `18131` | 空 | `all_num, type, award_list:[{pos, role_id, role_name, award_id}]` | **战果宝箱**（`all_num` = 槽位数，`pos` 从 1 开始，客户端按 `pos-1` 归位）|
 * | `18132` | `pos` | `code, msg, pos, role_id, role_name, award_id` | **领战果**（客户端判 `0 != award_id` 才算领到）|
 * | `18133` | `city_id` | `code, msg, damage:int64` | ★ **提交挑战**（`chanllenge()` 先开布阵，布阵完成回调 `chanllegeHdr()` 才发，`:620980`）|
 * | `18134` | 空 | `has_box, is_before` | 红点；`is_before`=是否"挑战阶段前就在军团"（`:618349`）|
 * | `18135` | 空 | `my_zone_id, zone_list:[{zone_id}]` | 跨服区服列表 |
 *
 * ## 二、配置（`guild_war_new_data`，6 分表 / 223 行 —— **排期全在这，不用猜**）
 *
 * `guild_newwar_basic`：`open_week_day=[1,3,5]`（每周一、三、五）、`open_day=3`（开服第 3 天后）、
 * `start_time=9` / `end_time=21`（**当天 9:00~21:00**）、`role_times=5`（每人次数）、
 * `max_round=10`（固定回合）、`win_award`（挑战奖励）、`kf_*`（跨服同排期）。
 * `guild_newwar_city`：10 城 + `unit_list`（守军 `{单位id,兵力}`）+ `city_hero`（客户端取阵型下标 `city_hero-1`）。
 * `guild_newwar_award`：189 行 / 按 `type` 分 4 组，`ratio` 为权重；
 * `guild_newwar_awardtype`：`{open_day_min, open_day_max, rank_lev, award_type}`（开服天数 → 用哪一组）。
 * `guild_newwar_crossaward` / `guild_newwar_rankaward`：跨服 / 排名奖励（本模块 ⏳ 未结算，见文件尾）。
 *
 * ## 三、实现口径（与 `siege.ts` 同一套房规）
 *
 * - **伤害** = `队伍战力 × 0.9~1.1`（`siege.ts` 文件头原话），战力走 `computeFightCapacity()`；
 * - **占领** = 单城伤害最高的军团（同 siege「总伤害最高者占领」）；
 * - **`challenge_times`** 传**已用次数**（客户端算 `maxNums - doneNums > 0`）；
 * - **战果宝箱**：每次挑战按权重摇一个奖励进"战果流水"，`S18132` 逐个领（`grantByDesc` + 弹窗）；
 * - **`combat_id`**：给客户端画守军的**阵型行 id**（`unit_data#hero` 里 6 行那批，5564 个），
 *   按守军 `hero_base_id` 匹配最像的一套并**缓存**；匹配不到退回任意 6 行阵型。
 *   ⚠️ **不能给单单位的 hero 行 id** —— `city_hero=2` 的城会 `combatLs[1]` 取空 ⇒ 客户端崩。
 *
 * ## 四、⏳ 尚未做（写清楚免得被当成 bug）
 *
 * - **跨服军团战**（`is_cls=1` / `kf_*` / `guild_newwar_crossaward`）：本服只有 1 个区，先不开；
 * - **排名奖励结算**（`guild_newwar_rankaward`）：官方走结算期邮件，本模块暂不落奖；
 * - **`is_before` 严格口径**：现在恒 1（只要"当前在军团"就能打）；
 *   严格复刻需要 `guild.ts` 成员记录里的加入时间与阶段起点比较（⏳）。
 */
import type { GameContext, GameModule, ModuleRegistrar } from '../types.ts';
import { NProto } from '../../protocol/consts.ts';
import type { Player } from '../player.ts';
import type { GameData } from '../../data/configLoader.ts';
import { computeFightCapacity } from './role.ts';
import { grantByDesc, pushGainPopup } from '../services/rewards.ts';
import { guildOf } from './guild.ts';
import { ErrorCode } from '../../core/errorCode.ts';
import { sendError } from './error.ts';

/* ------------------------------------------------------------------ */
/* 常量                                                                */
/* ------------------------------------------------------------------ */

const DAY = 86400;
/** 配置分表名（出处见文件头第二节） */
const SHEET_BASIC = 'guild_newwar_basic';
const SHEET_CITY = 'guild_newwar_city';
const SHEET_AWARD = 'guild_newwar_award';
const SHEET_AWARDTYPE = 'guild_newwar_awardtype';
const TABLE_WAR = 'guild_war_new_data';
/** `R18131.type`：1 = 本服 */
const AWARD_TYPE_LOCAL = 1;
/** 战果槽位上限（客户端按 `all_num` 画格子，别让它无限长） */
const MAX_BOX_SLOTS = 30;
/** 伤害浮动（与 `siege.ts` 的 `DMG_JITTER` 同口径） */
const DMG_JITTER: [number, number] = [0.9, 1.1];

/* ------------------------------------------------------------------ */
/* 存档                                                                */
/* ------------------------------------------------------------------ */

interface GuildWarSave {
  /** 本阶段已用挑战次数（`R18125.challenge_times` 传的就是它） */
  usedTimes: number;
  /** 本阶段键（开战那天 `YYYY-MM-DD`）；换阶段清零 */
  phase?: string;
  /** 我在各城的累计伤害：`cityId -> damage` */
  damage: Record<string, number>;
  /** 我领过的战果（存**稳定 id**，不是会漂移的 `pos`） */
  claimed: number[];
}

/** 全服共享（跨玩家）：占领 + 伤害台账 + 战果流水 */
interface GuildWarGlobal {
  phase: string;
  /** 城主：`cityId -> {guildId, guildName}` */
  owner: Record<string, { guildId: number; guildName: string }>;
  /** 单城军团伤害：`cityId -> guildId -> damage` */
  gDamage: Record<string, Record<string, number>>;
  /** 单城个人伤害：`cityId -> rid -> damage` */
  rDamage: Record<string, Record<string, number>>;
  /** 战果流水（全局共享，客户端显示 `role_name`） */
  feed: { id: number; roleId: number; roleName: string; awardId: number }[];
  /** 战果自增 id */
  seq: number;
  /**
   * ★★★ **当前这一场的"排期起点"**（= `WarPhase.roundStart`，**不含** GM 后缀）。
   *
   * 这是"要不要清空全服占城"的唯一判据（见 `onChallenge`）。
   * `phase`（带 `:gm` / `#N` 后缀）只用来让**玩家次数**自重置，**不再**参与清图判断。
   *
   * ⚠️ **老存档没有这个字段** ⇒ `onChallenge` 里有一次性迁移：只补值、**不清图**
   *   （否则升级后玩家第一次挑战会被白清一次）。
   */
  round?: string;
  /**
   * ★ **GM 强制开启**（GM 面板「开启军团战」）：`'open'` = 忽略排期随时可打；`''` = 按排期。
   *
   * ⚠️ **故意不做"持久关闭"**：如果「结束军团战」写成一个长期 flag，运营点一次就会让
   *   之后的周一/三/五也进不去（本周踩过的坑）。所以「结束」只做**把当前这场提前收尾**。
   */
  force?: '' | 'open';
  /**
   * ★ **GM「结束军团战」= 把当前窗口提前关掉**（只影响正在进行的这一场；
   * 不在窗口内时是 0，等于什么都不做）。下一次排期照常开启。
   */
  closedUntil?: number;
  /**
   * ★ **GM「重置军团战次数」的自增序号** —— 拼进阶段键里，
   * 让所有玩家的 `usedTimes` 在**下一次请求时自己归零**（不用遍历全服存档）。
   */
  resetSeq?: number;
}

function saveOf(player: Player): GuildWarSave {
  const s = player.get<GuildWarSave>('guildWar', () => ({
    usedTimes: 0,
    damage: {},
    claimed: [],
  }));
  s.damage ??= {};
  s.claimed ??= [];
  s.usedTimes = Math.max(0, Number(s.usedTimes) || 0);
  return s;
}

function globalOf(ctx: GameContext): GuildWarGlobal {
  const repo = ctx.world.deps.repo;
  let raw: string | undefined;
  try {
    raw = repo.getGlobal('guildWar');
  } catch {
    raw = undefined;
  }
  let g: GuildWarGlobal | undefined;
  if (raw) {
    try {
      g = JSON.parse(raw) as GuildWarGlobal;
    } catch {
      g = undefined;
    }
  }
  if (!g) g = { phase: '', owner: {}, gDamage: {}, rDamage: {}, feed: [], seq: 0 };
  g.owner ??= {};
  g.gDamage ??= {};
  g.rDamage ??= {};
  g.feed ??= [];
  g.seq = Math.max(0, Number(g.seq) || 0);
  g.phase ??= '';
  g.force ??= '';
  g.closedUntil = Math.max(0, Number(g.closedUntil) || 0);
  g.resetSeq = Math.max(0, Number(g.resetSeq) || 0);
  return g;
}

function saveGlobal(ctx: GameContext, g: GuildWarGlobal): void {
  try {
    ctx.world.deps.repo.setGlobal('guildWar', JSON.stringify(g));
  } catch {
    /* 全局存档失败不影响本次响应 */
  }
}

/* ------------------------------------------------------------------ */
/* 配置读取                                                            */
/* ------------------------------------------------------------------ */

function basicOf(ctx: GameContext, key: string): unknown {
  const rows = Object.values(
    ctx.world.deps.data.sheet<Record<string, unknown>>(TABLE_WAR, SHEET_BASIC)
  ) as Record<string, unknown>[];
  return rows.find((r) => String(r.key) === key)?.value;
}

function basicNum(ctx: GameContext, key: string, dflt: number): number {
  const n = Number(basicOf(ctx, key));
  return Number.isFinite(n) ? n : dflt;
}

/** 解析 `"[1,3,5]"` 这类数组常量 */
function basicList(ctx: GameContext, key: string, dflt: number[]): number[] {
  const m = String(basicOf(ctx, key) ?? '').match(/-?\d+/g);
  if (!m || m.length === 0) return dflt;
  return m.map(Number).filter((n) => Number.isFinite(n));
}

function cityRows(ctx: GameContext): Record<string, unknown>[] {
  return (
    Object.values(
      ctx.world.deps.data.sheet<Record<string, unknown>>(TABLE_WAR, SHEET_CITY)
    ) as Record<string, unknown>[]
  ).sort((a, b) => Number(a.city_id ?? 0) - Number(b.city_id ?? 0));
}

function cityOf(ctx: GameContext, cityId: number): Record<string, unknown> | undefined {
  return cityRows(ctx).find((c) => Number(c.city_id) === cityId);
}

/* ------------------------------------------------------------------ */
/* 排期（全部来自配置）                                                 */
/* ------------------------------------------------------------------ */

interface WarPhase {
  open: boolean;
  /** `challenge_stime`：开启时刻（未开启时 = **下次开启**，客户端据此显示「每周一、三、五开启：倒计时」）*/
  startTs: number;
  /** `challenge_etime`：结束时刻 */
  endTs: number;
  /** `box_etime`：战果领取截止（= 下次开启时刻）*/
  boxEndTs: number;
  /** 阶段键（**含 GM 后缀**：`:gm` / `#N`）—— 只用于"玩家次数"的自重置 */
  key: string;
  /**
   * ★★★ **本场排期的起点**（`phaseOf` 里那个 `s`，**不含**任何 GM 后缀）。
   *
   * 这是"要不要清空全服占城"的唯一判据（见 `onChallenge` 里的 `roundStart` 注释）：
   * GM 的开启/结束/重置次数**都不该**把地图清掉。
   */
  roundStart: number;
}

function phaseOf(ctx: GameContext, now: number): WarPhase {
  const days = basicList(ctx, 'open_week_day', [1, 3, 5]);
  const startHour = basicNum(ctx, 'start_time', 9);
  const endHour = basicNum(ctx, 'end_time', 21);
  const d = new Date(now * 1000);
  const y = d.getFullYear();
  const mo = d.getMonth();
  const dd = d.getDate();
  const at = (off: number, hour: number): number =>
    Math.floor(new Date(y, mo, dd + off, hour, 0, 0, 0).getTime() / 1000);
  const nextOpen = (fromOff: number): number => {
    for (let off = fromOff; off <= fromOff + 8; off++) {
      const probe = new Date(y, mo, dd + off);
      if (days.includes(probe.getDay())) return at(off, startHour);
    }
    return now + 7 * DAY;
  };

  for (let off = 0; off <= 7; off++) {
    const probe = new Date(y, mo, dd + off);
    if (!days.includes(probe.getDay())) continue;
    const s = at(off, startHour);
    const e = at(off, endHour);
    if (now < s) return { open: false, startTs: s, endTs: e, boxEndTs: s + 7 * DAY, key: keyOf(s), roundStart: s };
    if (now < e) return { open: true, startTs: s, endTs: e, boxEndTs: nextOpen(off + 1), key: keyOf(s), roundStart: s };
  }
  const s = nextOpen(1);
  return { open: false, startTs: s, endTs: s + (endHour - startHour) * 3600, boxEndTs: s + 7 * DAY, key: keyOf(s), roundStart: s };
}

function keyOf(ts: number): string {
  const d = new Date(ts * 1000);
  const p = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/**
 * **有效阶段** = 配置排期 + GM 开关 + GM 重置序号。
 *
 * - `force === 'open'`：GM 面板「开启军团战」⇒ 任何时刻都算开启（时间窗用"今天 9 点/现在"兜底，别给 0）；
 * - `closedUntil > now`：GM 面板「结束军团战」⇒ **只把当前这场提前收尾**，下次排期照常；
 * - `resetSeq > 0`：GM 面板「重置军团战次数」⇒ 阶段键带 `#N` ⇒ 所有人下次请求时 `usedTimes` 自动归零。
 *
 * 另外：**GM「设服务器时间」改的是 `world.timeOffset`，`world.now()` 会带上** ⇒
 * 改完时间后本函数算出的窗口跟着走，运营不必等真正的周一/三/五。
 */
function effectivePhase(ctx: GameContext, now: number): WarPhase {
  const g = globalOf(ctx);
  const base = phaseOf(ctx, now);
  const suffix = g.resetSeq ? `#${g.resetSeq}` : '';
  if (g.force === 'open') {
    const d = new Date(now * 1000);
    const dayStart = Math.floor(
      new Date(d.getFullYear(), d.getMonth(), d.getDate(), 9, 0, 0).getTime() / 1000
    );
    return {
      open: true,
      startTs: Math.min(dayStart, now),
      /** 同上：锚在当天 21:00，不再每次往后滑 */
      endTs: Math.max(base.endTs, dayStart + 12 * 3600),
      /** 战果领取截止：优先按排期的"下次开启"，但至少留 1 小时（别给 0 / 别给一周） */
      /**
       * ★★★ **不能写成 `now + 3600`**（2026-10-09 修，与「限时礼包倒计时」同款问题）：
       *   那样每次请求都把结束时间往后推 ⇒ 客户端的倒计时**永远停在 1 小时**、永不结束。
       *   改成锚在**当天 9:00**（= `dayStart`）+ 12 小时 = 当天 21:00，固定不动。
       */
      boxEndTs: Math.max(base.boxEndTs, dayStart + 12 * 3600),
      key: `${base.key}${suffix}:gm`,
      /** 排期起点：GM 开关**不改变**本场排期 ⇒ 不触发清图 */
      roundStart: base.startTs,
    };
  }
  if (Number(g.closedUntil ?? 0) > now) {
    return { ...base, open: false, key: `${base.key}${suffix}:end` };
  }
  return { ...base, key: `${base.key}${suffix}` };
}

/* ------------------------------------------------------------------ */
/* 守军 / 阵型                                                         */
/* ------------------------------------------------------------------ */

function defendersOf(city: Record<string, unknown>): { unitId: number; num: number }[] {
  const nums = (String(city.unit_list ?? '').match(/\d+/g) ?? []).map(Number);
  const out: { unitId: number; num: number }[] = [];
  for (let i = 0; i + 1 < nums.length; i += 2) out.push({ unitId: nums[i], num: nums[i + 1] });
  return out;
}

function unitHeroBase(data: GameData, unitId: number): number {
  const row = data.record<Record<string, unknown>>('unit_data', 'unit', unitId);
  return Number(row?.hero_base_id ?? 0);
}

/** `unit_data#hero` 按 id 分组（**只算一次**，6480 个 id / 34526 行） */
let heroRowsCache: Map<number, number[]> | undefined;
function heroRowsById(data: GameData): Map<number, number[]> {
  if (heroRowsCache) return heroRowsCache;
  const byId = new Map<number, number[]>();
  for (const row of Object.values(
    data.sheet<Record<string, unknown>>('unit_data', 'hero')
  ) as Record<string, unknown>[]) {
    const id = Number(row.id ?? 0);
    if (!Number.isFinite(id) || id <= 0) continue;
    const list = byId.get(id) ?? [];
    list.push(Number(row.hero_base_id ?? 0));
    byId.set(id, list);
  }
  heroRowsCache = byId;
  return byId;
}

/** 城池 → 展示用阵型行 id（按守军英雄匹配度取最优的 6 行阵型；结果缓存） */
const formationCache = new Map<string, number>();
function formationFor(ctx: GameContext, city: Record<string, unknown>): number {
  const cacheKey = String(city.city_id ?? 0);
  const hit = formationCache.get(cacheKey);
  if (hit !== undefined) return hit;
  const data = ctx.world.deps.data;
  const want = new Set(
    defendersOf(city)
      .map((d) => unitHeroBase(data, d.unitId))
      .filter((n) => n > 0)
  );
  let best = 0;
  let bestScore = -1;
  let fallback = 0;
  for (const [id, heroes] of heroRowsById(data)) {
    if (heroes.length < 6) continue;
    if (!fallback) fallback = id;
    const score = heroes.filter((h) => want.has(h)).length;
    if (score > bestScore) {
      bestScore = score;
      best = id;
    }
  }
  const out = best || fallback || 0;
  formationCache.set(cacheKey, out);
  return out;
}

/* ------------------------------------------------------------------ */
/* 军团名/人数（军团本体在 `guild.ts` 的进程内 Map 里，这里走角色行）    */
/* ------------------------------------------------------------------ */

const guildNameCache = new Map<number, string>();
const guildMemberCache = new Map<number, number>();

function refreshGuildCache(ctx: GameContext): void {
  guildNameCache.clear();
  guildMemberCache.clear();
  try {
    for (const r of ctx.world.deps.repo.allRoles()) {
      const gid = Number((r as { guild_id?: unknown }).guild_id ?? 0);
      if (gid <= 0) continue;
      if (!guildNameCache.has(gid)) {
        guildNameCache.set(gid, String((r as { guild_name?: unknown }).guild_name ?? ''));
      }
      guildMemberCache.set(gid, (guildMemberCache.get(gid) ?? 0) + 1);
    }
  } catch {
    /* 忽略 */
  }
}

function thisZone(ctx: GameContext): number {
  return Number((ctx.world.deps.config as { zoneId?: unknown }).zoneId ?? 1) || 1;
}

function rankOf(sorted: number[], value: number): number {
  const i = sorted.findIndex((v) => v <= value);
  return i < 0 ? sorted.length + 1 : i + 1;
}

/* ------------------------------------------------------------------ */
/* 奖励                                                                */
/* ------------------------------------------------------------------ */

function serverDay(ctx: GameContext, now: number): number {
  const openTime = Number((ctx.world.deps.config as { openTime?: unknown }).openTime ?? 0) || 0;
  if (openTime <= 0) return 9999;
  return Math.floor((now - openTime) / DAY) + 1;
}

/** `guild_newwar_awardtype`：开服天数 → `award_type`（当前配置 1~9999 天都是 4 档） */
function awardTypeFor(ctx: GameContext, now: number): number {
  const day = serverDay(ctx, now);
  const rows = Object.values(
    ctx.world.deps.data.sheet<Record<string, unknown>>(TABLE_WAR, SHEET_AWARDTYPE)
  ) as Record<string, unknown>[];
  const hit = rows.find(
    (r) => day >= Number(r.open_day_min ?? 1) && day <= Number(r.open_day_max ?? 9999)
  );
  return Number(hit?.award_type ?? 4);
}

function awardRows(ctx: GameContext, awardType: number): Record<string, unknown>[] {
  return (
    Object.values(
      ctx.world.deps.data.sheet<Record<string, unknown>>(TABLE_WAR, SHEET_AWARD)
    ) as Record<string, unknown>[]
  ).filter((r) => Number(r.type) === awardType);
}

/** 按 `ratio` 权重摇一条奖励 */
function rollAward(ctx: GameContext, awardType: number): number {
  const rows = awardRows(ctx, awardType);
  const total = rows.reduce((s, r) => s + Math.max(0, Number(r.ratio ?? 0)), 0);
  if (rows.length === 0 || total <= 0) return Number(rows[0]?.award_id ?? 0);
  let roll = Math.random() * total;
  for (const r of rows) {
    roll -= Math.max(0, Number(r.ratio ?? 0));
    if (roll <= 0) return Number(r.award_id ?? 0);
  }
  return Number(rows[rows.length - 1]?.award_id ?? 0);
}

function awardById(ctx: GameContext, awardId: number): unknown {
  return awardRowsAll(ctx).find((r) => Number(r.award_id) === awardId)?.award;
}

function awardRowsAll(ctx: GameContext): Record<string, unknown>[] {
  return Object.values(
    ctx.world.deps.data.sheet<Record<string, unknown>>(TABLE_WAR, SHEET_AWARD)
  ) as Record<string, unknown>[];
}

/* ------------------------------------------------------------------ */
/* GM（`gm.ts` 调用）—— GM 面板「军团」页签那三条命令                    */
/* ------------------------------------------------------------------ */

/**
 * GM：「开启军团战」/「结束军团战」（`gm_data.json` → `开启新军团` / `结束新军团`）。
 *
 * 官方把这两个做成按钮 ⇒ 运营不必等真正的周一/三/五；也方便我们验收。
 * `mode = ''` 恢复按配置排期。
 */
export function gmGuildWarForce(ctx: GameContext, mode: '' | 'open' | 'end'): string {
  const g = globalOf(ctx);
  const now = Math.floor(ctx.world.now());
  if (mode === 'open') {
    g.force = 'open';
    g.closedUntil = 0;
    saveGlobal(ctx, g);
    return '军团战已【强制开启】（忽略配置排期，任何时刻可挑战；下次进面板生效）';
  }
  if (mode === 'end') {
    /** 只收尾**当前这一场**：不在窗口内就什么都不做（避免"点一次之后周一也进不去"） */
    const base = phaseOf(ctx, now);
    g.force = '';
    g.closedUntil = base.open ? base.endTs : 0;
    saveGlobal(ctx, g);
    return base.open
      ? `军团战本场已【结束】（截至 ${new Date(base.endTs * 1000).toLocaleString('zh-CN')}；下一次排期照常开启）`
      : '当前不在军团战窗口内，已恢复按配置排期（无需结束）';
  }
  g.force = '';
  g.closedUntil = 0;
  saveGlobal(ctx, g);
  return '军团战已恢复【按配置排期】（每周一/三/五 9:00~21:00）';
}

/**
 * GM：「重置军团战次数」（`gm_data.json` → `重置新军团次数`）。
 *
 * 不遍历全服存档，而是**自增一个序号拼进阶段键** ⇒ 每个玩家下次请求时
 * `rollPhase()` 发现阶段变了就自己把 `usedTimes` 归零（本项目一贯的"用键自重置"做法）。
 */
export function gmGuildWarResetTimes(ctx: GameContext): string {
  const g = globalOf(ctx);
  g.resetSeq = (g.resetSeq ?? 0) + 1;
  saveGlobal(ctx, g);
  return `军团战次数已重置（序号 ${g.resetSeq}，所有玩家下次进入时归零）`;
}

/** GM：当前军团战状态（排期 + GM 开关），便于排查"为什么进不去" */
export function gmGuildWarStatus(ctx: GameContext): string {
  const now = Math.floor(ctx.world.now());
  const ph = effectivePhase(ctx, now);
  const fmt = (t: number): string => new Date(t * 1000).toLocaleString('zh-CN');
  const g = globalOf(ctx);
  return (
    `军团战 ${ph.open ? '【开启中】' : '【未开启】'}` +
    ` 窗口 ${fmt(ph.startTs)} ~ ${fmt(ph.endTs)}` +
    ` 战果截止 ${fmt(ph.boxEndTs)}` +
    ` GM强制开启=${g.force === 'open' ? '是' : '否'}` +
    ` GM提前收尾=${Number(g.closedUntil ?? 0) > now ? fmt(Number(g.closedUntil)) : '无'}` +
    ` 重置序号=${g.resetSeq ?? 0} 阶段键=${ph.key}`
  );
}

/* ------------------------------------------------------------------ */
/* 模块                                                                */
/* ------------------------------------------------------------------ */

export class GuildWarModule implements GameModule {
  readonly name = 'guildWar';

  register(reg: ModuleRegistrar): void {
    reg.on(NProto.S18125, (ctx) => this.onBase(ctx));
    reg.on(NProto.S18126, (ctx) => this.onCities(ctx));
    reg.on(NProto.S18127, (ctx) => this.onCityGuildRank(ctx));
    reg.on(NProto.S18128, (ctx) => this.onCityRoleRank(ctx));
    reg.on(NProto.S18129, (ctx) => this.onAllGuildRank(ctx));
    reg.on(NProto.S18130, (ctx) => this.onAllRoleRank(ctx));
    reg.on(NProto.S18131, (ctx) => this.onBoxList(ctx));
    reg.on(NProto.S18132, (ctx) => this.onBoxClaim(ctx));
    reg.on(NProto.S18133, (ctx) => this.onChallenge(ctx));
    reg.on(NProto.S18134, (ctx) => this.onRedState(ctx));
    reg.on(NProto.S18135, (ctx) => this.onZones(ctx));
  }

  /* ------------------------------ 18125 ------------------------------ */

  private onBase(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const now = Math.floor(ctx.world.now());
    /** ★ 走「有效阶段」：GM 的开启/结束/重置次数都在里面生效 */
    const ph = effectivePhase(ctx, now);
    const save = this.rollPhase(player, ph);
    ctx.session.send(NProto.R18125, {
      is_cls: 0,
      status: ph.open ? 1 : 0,
      challenge_stime: ph.startTs,
      challenge_etime: ph.endTs,
      /** ★ 客户端算 `maxNums - doneNums > 0` ⇒ 这里是**已用次数** */
      challenge_times: save.usedTimes,
      box_etime: ph.boxEndTs,
    });
  }

  private rollPhase(player: Player, ph: WarPhase): GuildWarSave {
    const save = saveOf(player);
    if (save.phase !== ph.key) {
      save.phase = ph.key;
      save.usedTimes = 0;
      player.markDirty('guildWar');
    }
    return save;
  }

  /* ------------------------------ 18126 ------------------------------ */

  private onCities(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    refreshGuildCache(ctx);
    const g = globalOf(ctx);
    const zone = thisZone(ctx);
    const list = cityRows(ctx).map((c) => {
      const cityId = Number(c.city_id ?? 0);
      const own = g.owner[String(cityId)];
      const ownerId = Number(own?.guildId ?? 0);
      return {
        city_id: cityId,
        guild_id: BigInt(ownerId > 0 ? ownerId : 0),
        guild_name: ownerId > 0 ? String(own?.guildName ?? '') : '',
        combat_id: formationFor(ctx, c),
        zone_id: zone,
      };
    });
    ctx.session.send(NProto.R18126, { city_occupy: list });
  }

  /* --------------------------- 18127 / 18128 --------------------------- */

  private onCityGuildRank(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    refreshGuildCache(ctx);
    const cityId = Number(ctx.data.city_id ?? 0);
    const g = globalOf(ctx);
    const zone = thisZone(ctx);
    const table = g.gDamage[String(cityId)] ?? {};
    const list = Object.entries(table)
      .map(([gid, dmg]) => ({ gid: Number(gid), dmg: Math.max(0, Math.round(dmg)) }))
      .filter((r) => r.gid > 0 && r.dmg > 0)
      .sort((a, b) => b.dmg - a.dmg)
      .map((r, i) => ({
        rank_lev: i + 1,
        guild_id: BigInt(r.gid),
        guild_name: guildNameCache.get(r.gid) ?? '',
        guild_members_num: guildMemberCache.get(r.gid) ?? 0,
        damage: BigInt(r.dmg),
        zone_id: zone,
      }));
    const mine = guildOf(player);
    const myGuildId = mine ? mine.id : 0;
    const myDmg = Math.round(Number(table[String(myGuildId)] ?? 0));
    const sorted = list.map((r) => Number(r.damage));
    ctx.session.send(NProto.R18127, {
      city_id: cityId,
      city_guild_rank: list,
      my_rank: myDmg > 0 ? rankOf(sorted, myDmg) : 0,
      my_gmb_num: myGuildId > 0 ? (mine?.members ? Object.keys(mine.members).length : 0) : 0,
      my_gdamage: BigInt(myDmg),
      my_zone_id: zone,
    });
  }

  private onCityRoleRank(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    refreshGuildCache(ctx);
    const cityId = Number(ctx.data.city_id ?? 0);
    const g = globalOf(ctx);
    const zone = thisZone(ctx);
    const table = g.rDamage[String(cityId)] ?? {};
    const list = Object.entries(table)
      .map(([rid, dmg]) => ({ rid: Number(rid), dmg: Math.max(0, Math.round(dmg)) }))
      .filter((r) => r.rid > 0 && r.dmg > 0)
      .sort((a, b) => b.dmg - a.dmg)
      .map((r, i) => {
        const row = ctx.world.deps.repo.getRole(r.rid);
        return {
          rank_lev: i + 1,
          role_id: BigInt(r.rid),
          role_name: String(row?.name ?? ''),
          damage: BigInt(r.dmg),
          vip: Number(row?.vip_lev ?? 0),
          zone_id: zone,
        };
      });
    const myDmg = Math.round(Number(table[String(player.rid)] ?? 0));
    const sorted = list.map((r) => Number(r.damage));
    ctx.session.send(NProto.R18128, {
      city_id: cityId,
      city_role_rank: list,
      my_rank: myDmg > 0 ? rankOf(sorted, myDmg) : 0,
      my_damage: BigInt(myDmg),
      my_zone_id: zone,
    });
  }

  /* --------------------------- 18129 / 18130 --------------------------- */

  private onAllGuildRank(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    refreshGuildCache(ctx);
    const g = globalOf(ctx);
    const zone = thisZone(ctx);
    const total = new Map<number, { damage: number; cities: number }>();
    for (const [cityId, table] of Object.entries(g.gDamage)) {
      for (const [gidStr, dmg] of Object.entries(table)) {
        const gid = Number(gidStr);
        if (gid <= 0 || !(dmg > 0)) continue;
        const cur = total.get(gid) ?? { damage: 0, cities: 0 };
        cur.damage += dmg;
        if (Number(g.owner[cityId]?.guildId ?? 0) === gid) cur.cities += 1;
        total.set(gid, cur);
      }
    }
    const list = [...total.entries()]
      .sort((a, b) => b[1].damage - a[1].damage)
      .map(([gid, v], i) => ({
        rank_lev: i + 1,
        guild_id: BigInt(gid),
        guild_members_num: guildMemberCache.get(gid) ?? 0,
        occupy_cities: v.cities,
        guild_name: guildNameCache.get(gid) ?? '',
        damage: BigInt(Math.round(v.damage)),
        zone_id: zone,
      }));
    const mine = guildOf(player);
    const myGuildId = mine ? mine.id : 0;
    const myAgg = total.get(myGuildId);
    const sorted = list.map((r) => Number(r.damage));
    ctx.session.send(NProto.R18129, {
      guild_rank: list,
      my_rank: myAgg && myAgg.damage > 0 ? rankOf(sorted, Math.round(myAgg.damage)) : 0,
      my_gmb_num: myGuildId > 0 ? (mine?.members ? Object.keys(mine.members).length : 0) : 0,
      my_city_num: myAgg?.cities ?? 0,
      my_gdamage: BigInt(Math.round(myAgg?.damage ?? 0)),
      my_zone_id: zone,
    });
  }

  private onAllRoleRank(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    refreshGuildCache(ctx);
    const g = globalOf(ctx);
    const zone = thisZone(ctx);
    const total = new Map<number, number>();
    for (const table of Object.values(g.rDamage)) {
      for (const [ridStr, dmg] of Object.entries(table)) {
        const rid = Number(ridStr);
        if (rid <= 0 || !(dmg > 0)) continue;
        total.set(rid, (total.get(rid) ?? 0) + dmg);
      }
    }
    const list = [...total.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([rid, dmg], i) => {
        const row = ctx.world.deps.repo.getRole(rid);
        return {
          rank_lev: i + 1,
          role_id: BigInt(rid),
          role_name: String(row?.name ?? ''),
          damage: BigInt(Math.round(dmg)),
          vip: Number(row?.vip_lev ?? 0),
          zone_id: zone,
        };
      });
    const myDmg = Math.round(total.get(player.rid) ?? 0);
    const sorted = list.map((r) => Number(r.damage));
    ctx.session.send(NProto.R18130, {
      role_rank: list,
      my_rank: myDmg > 0 ? rankOf(sorted, myDmg) : 0,
      my_damage: BigInt(myDmg),
      my_zone_id: zone,
    });
  }

  /* --------------------------- 18131 / 18132 --------------------------- */

  private onBoxList(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const g = globalOf(ctx);
    const feed = g.feed.slice(-MAX_BOX_SLOTS);
    ctx.session.send(NProto.R18131, {
      all_num: feed.length,
      type: AWARD_TYPE_LOCAL,
      award_list: feed.map((f, i) => ({
        pos: i + 1,
        role_id: BigInt(f.roleId),
        role_name: f.roleName,
        award_id: f.awardId,
      })),
    });
  }

  private onBoxClaim(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const pos = Math.max(1, Number(ctx.data.pos ?? 0) || 1);
    const g = globalOf(ctx);
    const feed = g.feed.slice(-MAX_BOX_SLOTS);
    const entry = feed[pos - 1];
    const fail = (msg: string): void =>
      ctx.session.send(NProto.R18132, {
        code: 1,
        msg,
        pos,
        role_id: BigInt(player.rid),
        role_name: player.name,
        award_id: 0,
      });
    if (!entry) return fail('战果不存在');
    if (entry.roleId !== player.rid) return fail('这不是你的战果');
    const save = saveOf(player);
    if (save.claimed.includes(entry.id)) return fail('该战果已领取');
    const award = awardById(ctx, entry.awardId);
    if (!award) return fail('奖励配置缺失');
    const got = grantByDesc(player, award);
    save.claimed.push(entry.id);
    player.markDirty('guildWar');
    if (got.items.length > 0 || got.assets.length > 0) pushGainPopup(ctx.session, got);
    ctx.session.send(NProto.R18132, {
      code: 0,
      msg: '',
      pos,
      role_id: BigInt(player.rid),
      role_name: player.name,
      award_id: entry.awardId,
    });
    ctx.world.log.info(
      `军团战领战果 rid=${player.rid} pos=${pos} award=${entry.awardId} → 道具${got.items.length}种/资源${got.assets.length}种`
    );
  }

  /* ------------------------------ 18133 ------------------------------ */

  private onChallenge(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const cityId = Number(ctx.data.city_id ?? 0) || 1;
    const now = Math.floor(ctx.world.now());
    /** ★ 走「有效阶段」：GM 的开启/结束/重置次数都在里面生效 */
    const ph = effectivePhase(ctx, now);
    const save = this.rollPhase(player, ph);
    const fail = (msg: string): void => {
      ctx.session.send(NProto.R18133, { code: 1, msg, damage: BigInt(0) });
      void ErrorCode;
      sendError(ctx, ErrorCode.LIMIT_REACHED);
    };

    const mine = guildOf(player);
    if (!mine) return fail('尚未加入军团');
    if (!ph.open) return fail('当前不在挑战阶段（每周一/三/五 9:00~21:00）');
    const maxTimes = basicNum(ctx, 'role_times', 5);
    if (save.usedTimes >= maxTimes) return fail(`本次挑战次数已用完（${maxTimes} 次）`);
    const city = cityOf(ctx, cityId);
    if (!city) return fail('城池不存在');

    const fc = computeFightCapacity(player, ctx.world.deps.data);
    const jitter = DMG_JITTER[0] + Math.random() * (DMG_JITTER[1] - DMG_JITTER[0]);
    const damage = Math.max(1, Math.round(fc * jitter));

    save.usedTimes += 1;
    save.damage[String(cityId)] = Math.round((save.damage[String(cityId)] ?? 0) + damage);
    player.markDirty('guildWar');

    const g = globalOf(ctx);
    /**
     * ★★★ **只有"真正进入下一场排期"才清空全服占城**（2026-10-09 修）。
     *
     * ## 用户报的现象
     * 「军团战为什么每次我登陆都刷新 次数消耗了我占令的城却没有了」（附地图截图：
     * 「挑战剩余时间 00:26:02」「挑战剩余次数：1」）。
     *
     * ## 根因
     * 原来判据是 `g.phase !== ph.key`，而 `ph.key` 里**带了 GM 后缀**
     * （`effectivePhase` 会拼 `:gm` / `#resetSeq`）⇒
     * 只要 GM 切过一次「开启军团战」再恢复排期，存档里就留下 `"2026-10-09:gm"`，
     * 之后每次算出来的键是 `"2026-10-09"` ⇒ **不等** ⇒ 走一遍 `g.owner = {}`。
     * 而占城**只在"有人再次挑战那座城"时才重算**（见本函数末尾）
     * ⇒ 清掉之后**不会自己恢复** ⇒ 玩家看到的就是"次数扣了、我占的城没了"。
     * （实测存档：`phase="2026-10-09:gm"` 但 `force=""` ⇒ 正是这种残留态。）
     *
     * ## 修法
     * 用**排期起点** `ph.roundStart`（不含 GM 后缀）判断"是不是新的一场"：
     * GM 的开启 / 结束 / 重置次数都**不再**清图，只有跨天进入下一场才清。
     */
    if (g.round === undefined) {
      /**
       * ★★★ **一次性迁移（老存档没有 `round` 字段）**：只补值、**绝不清图**。
       *
       * 不加这一支的话，升级后的**第一次挑战**会走 `g.round !== roundStart`
       * ⇒ 把玩家现有的占城再白清一次（用户库里当时还剩城 3）。
       */
      g.round = String(ph.roundStart);
      g.phase = ph.key;
    } else if (g.round !== String(ph.roundStart)) {
      g.round = String(ph.roundStart);
      g.phase = ph.key;
      g.owner = {};
      g.gDamage = {};
      g.rDamage = {};
    }
    const gid = String(mine.id);
    g.gDamage[String(cityId)] ??= {};
    g.gDamage[String(cityId)][gid] = Math.round((g.gDamage[String(cityId)][gid] ?? 0) + damage);
    g.rDamage[String(cityId)] ??= {};
    g.rDamage[String(cityId)][String(player.rid)] = Math.round(
      (g.rDamage[String(cityId)][String(player.rid)] ?? 0) + damage
    );
    refreshGuildCache(ctx);
    const top = Object.entries(g.gDamage[String(cityId)]).sort((a, b) => b[1] - a[1])[0];
    if (top) {
      g.owner[String(cityId)] = {
        guildId: Number(top[0]),
        guildName: guildNameCache.get(Number(top[0])) ?? mine.name,
      };
    }
    const awardId = rollAward(ctx, awardTypeFor(ctx, now));
    if (awardId > 0) {
      g.seq += 1;
      g.feed.push({ id: g.seq, roleId: player.rid, roleName: player.name, awardId });
      if (g.feed.length > MAX_BOX_SLOTS * 2) g.feed = g.feed.slice(-MAX_BOX_SLOTS);
    }
    saveGlobal(ctx, g);

    ctx.session.send(NProto.R18133, { code: 0, msg: '', damage: BigInt(damage) });
    this.onBoxList(ctx);
    this.onCities(ctx);
    ctx.world.log.info(
      `军团战挑战 rid=${player.rid} 军团=${mine.name} 城=${String(city.city_name ?? cityId)} ` +
        `伤害=${damage}（战力${fc}）第${save.usedTimes}/${maxTimes}次 → 战果#${awardId}`
    );
  }

  /* ------------------------------ 18134 ------------------------------ */

  private onRedState(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const g = globalOf(ctx);
    const feed = g.feed.slice(-MAX_BOX_SLOTS);
    const save = saveOf(player);
    const hasBox = feed.some((f) => f.roleId === player.rid && !save.claimed.includes(f.id));
    ctx.session.send(NProto.R18134, { has_box: hasBox ? 1 : 0, is_before: 1 });
  }

  /* ------------------------------ 18135 ------------------------------ */

  private onZones(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const zone = thisZone(ctx);
    ctx.session.send(NProto.R18135, { my_zone_id: zone, zone_list: [{ zone_id: zone }] });
  }
}
