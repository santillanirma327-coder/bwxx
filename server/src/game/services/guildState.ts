/** guildState: extracted domain helpers; protocol registration stays in modules/guild.ts. */
import { NProto } from '../../protocol/consts.ts';
import type { Player } from '../player.ts';
import { projectGuildActivity, projectGuildActivityClaims } from './guildActivityState.ts';
import type { GameContext } from '../types.ts';
import { getRechargeSave } from './rechargeState.ts';


/**
 * 职位**内部编码**：0 = 成员 1 = 副会长 2 = 团长。
 *
 * ⚠️ **这不是客户端看到的编码！** 客户端 `GuildConst.Positions` 用的是
 * `{ Member: 10, Elder: 60, ScoutLeader: 80, Leader: 100 }`。
 * 凡是**发给客户端**的 `post`/`job` 字段都必须过一遍 `postToClient()`，
 * 收到的（`18008`）过 `postFromClient()`。详见 `postToClient` 的注释。
 */
export const GUILD_POST = { member: 0, vice: 1, leader: 2 } as const;

/**
 * ★★★ **服务端内部职位码 → 客户端 `GuildConst.Positions` 码**（2026-10 修）。
 *
 * ## 为什么需要这个映射
 *
 * 客户端枚举（客户端 @`GuildConst`）：
 * ```js
 * GuildConst.Positions = { Member: 10, Elder: 60, ScoutLeader: 80, Leader: 100 }
 * // 对应名字表 i[10]="团员", i[60]="长老", i[80]="副团长", i[100]="团长"
 * ```
 * 而服务端内部用的是 `{ member: 0, vice: 1, leader: 2 }` —— **两套编码完全不同**。
 *
 * **后果**（用户实测）：团长 `post = 2` 发给客户端 → 客户端在 `{10,60,80,100}` 里
 * 查不到 `2` → **职位显示空白**（截图里"团长：牧冬"但头像下职位是空的）。
 *
 * ⚠️ 客户端**没有"副会长"这一档**，最接近的是 `ScoutLeader = 80`（"副团长"），
 *    所以 `vice → 80`。若以后要加"长老"，可扩成 4 档。
 */
export function postToClient(post: number): number {
  if (post === GUILD_POST.leader) return 100;
  if (post === GUILD_POST.vice) return 80;
  return 10;
}

/** 客户端职位码 → 服务端内部码（`18008` 任免职位用） */
export function postFromClient(code: number): number {
  if (code === 100) return GUILD_POST.leader;
  if (code === 80 || code === 60) return GUILD_POST.vice;
  return GUILD_POST.member;
}
/** 每日捐献次数上限 */
const DONATE_PER_DAY = 5;
/** 普通捐献：消耗铜钱 / 给贡献 / 给军团经验 */
const DONATE_COIN = 20000;
const DONATE_CONTRIB = 10;
const DONATE_EXP = 20;
/** 高级捐献：消耗元宝 / 给贡献 / 给军团经验 */
const DONATE_HIGH_GOLD = 50;
const DONATE_HIGH_CONTRIB = 50;
const DONATE_HIGH_EXP = 100;
/** 技能位等级上限 / 技能树重置次数上限 */
/**
 * 军团技能**每位**的等级上限 = **40**（2026-10-04 用户纠正 + 配置实测）。
 *
 * `guild_skill_data#2` 共 **240 行 = 6 个技能位 × 40 级**（`#3` 是同样行数的返还表），
 * `#1` 是 4 职业 × 6 位，`base_attr` 全是**万分比**（`51`=生命、`53`=攻击、`22`/`23`=…）。
 *
 * ⚠️ 原来写死 `10` 是错的 —— 用户泛游面板里那条「军团技能等级-控制 **lv.220**」是
 * **6 个位的等级之和**（满级 6×40 = **240**，他还没升满）。
 */
export const SKILL_MAX_LEV = 40;
export const SKILL_RESET_MAX = 3;
/**
 * 军团副本：每日挑战次数 / 章节总数（**求援位的个数与上限不在这里**，
 * 走 `guild_data#cfg` 的 `aidCfg()`：求援位 2 个、每位最多被援助 5 次）。
 */
// 8827 VERIFICATION.md: S18052 reports used=0/max=2 before free challenges.
export const GD_TIMES_PER_DAY = 2;
/**
 * ★★★ **军团副本战报类型 = 4**（2026-10-04 新增）。
 *
 * 客户端 `FightConst.ERoundFightType`：`none 0 / hangup 1 / chanllage 2 / dungeon 3 / **guild 4** / …`，
 * 军团副本走 `guild` 分支（`executeFinishFight` 里 `m_view_type == guild` →
 * `closeGuildDungeonFightResultView()`）。
 * 原来 `S18053` **只回 R18053、不推 R14002** ⇒ 客户端不播战斗，而次数已经扣掉了。
 */
export const ROUND_FIGHT_TYPE_GUILD = 4;

export const GD_CHAPTER_MAX = 65;
/**
 * 军团副本：购买次数上限 / 鼓舞上限 / 鼓舞单价 / 鼓舞持续时间 / 集结冷却。
 *
 * | 常量 | 值 | 依据 |
 * |---|---|---|
 * | `GD_BUY_MAX` | 4 | `language.json#10015` 文案 `剩余购买次数：[0]`，客户端传 `4 - buy_count`（51258） |
 * | `GD_GW_MAX` | 10 | `10013`「已达鼓舞上限」+ `10002` 第 5 条「最大 20%」= 10 × 2% |
 * | `GD_GW_COST` | 20 | `10014`「是否消耗 **20元宝** 激活全团伤害提升Buff」 |
 * | `GD_GW_DURATION` | 1800 | `10018`「（[1]后失效）」—— 客户端只显示倒计时，服务端给 30 分钟 |
 * | `GD_MASS_CD` | 3600 | `10011`「有 **1 小时内**不可再发出集结（全团）」 |
 */
export const GD_BUY_MAX = 4;
export const GD_GW_MAX = 10;
export const GD_GW_COST = 20;
export const GD_GW_DURATION = 1800;
export const GD_MASS_CD = 3600;
/**
 * ★★★ **军团援助 / 求援（`GdHpUi`，协议 `18040~18044`）的全部数值都来自 `guild_data#cfg`。**
 *
 * 原来这些常量是拍脑袋写的（`GD_POS_MAX=5`、`GD_BE_MAX=3`、次数 3），
 * 与配置对不上 —— 用户截图里的「免费援助次数」「收到援助 x/y」全部显示错值。配置实测：
 *
 * | `remark` | `val` | 用途 |
 * |---|---|---|
 * | 求援位个数 / 求援位置数量 | **2** | 我的求援位只有 2 个（客户端 `GdHpUi` 就是按 2 格渲染的） |
 * | 每天免费援助次数 | **7** | `R18040.max_count`（客户端 `10032`「免费援助次数：剩余/上限」） |
 * | 收费援助次数 | **10** | `R18040.max_vip_count`（`10033`「元宝援助次数」） |
 * | 收费援助需要消耗x元宝 | **10** | 免费次数用完后的单价 |
 * | 援助成功获得军团贡献 | **30** | **援助者**的奖励 |
 * | 求援位被援助次数 | **5** | 每个求援位最多被援助 5 次（= 客户端 `maxBcount`） |
 * | 求援物品列表 | `[100030,100040,100050,100060]` | 能求援的物品 = 5★魏/蜀/吴/群碎片 |
 * | 求援最终奖励 | `[{4,1,50000},{9,1,200}]` | 两个位都满了上面的宝箱（`S18044`） |
 */
export const GD_AID_FALLBACK = {
  slots: 2,
  freePerDay: 7,
  paidPerDay: 10,
  paidCost: 10,
  contribution: 30,
  maxBe: 5,
  items: [100030, 100040, 100050, 100060] as number[],
};
/**
 * ★ 军团副本点「挑战」时客户端打开布阵界面用的 `sign`
 * BWXX main.min_e2686cb9.js: embattleType.guildDungeon=10，
 * embattleSecType.guildDungeon=4；type与sign不可混淆。sign10是四国群雄。
 */
export const GD_EMBATTLE_SIGN = 4;

/** 物品名（`item_data#get_data[base_id].name`）—— 只用于提示文案，取不到就回 id */
export function itemName(ctx: GameContext, baseId: number): string {
  const row = ctx.world.deps.data.record<Record<string, unknown>>('item_data', 'get_data', baseId);
  return String(row?.name ?? `物品${baseId}`);
}

/**
 * ★ 把 `guild_data#cfg` 的**紧凑奖励写法**转成 `grantByDesc` 认的描述符：
 * ```
 * "[{4,1,50000},{9,1,200}]"  →  { 0:{type:'gain',label:'item',base_id:4,bind:1,num:50000}, 1:{…} }
 * ```
 * （`{base_id, 未知列, num}`；`4` 是铜钱这类"资源伪道具"，`grantByDesc` 会按 `group=17` 进钱包。）
 */
export function awardFromPairs(val: unknown): Record<string, unknown> | null {
  const text = typeof val === 'string' ? val : JSON.stringify(val ?? '');
  const out: Record<string, unknown> = {};
  let i = 0;
  for (const m of text.matchAll(/\{\s*(\d+)\s*,\s*\d+\s*,\s*(\d+)\s*\}/g)) {
    const baseId = Number(m[1]);
    const num = Number(m[2]);
    if (baseId > 0 && num > 0) out[String(i++)] = { type: 'gain', label: 'item', base_id: baseId, bind: 1, num };
  }
  return i > 0 ? out : null;
}
/**
 * ★★ **创建军团需要的累计充值（元）**。
 *
 * 用户要求：「军团要三十块才能开，既然没有充又怎么能开呢」。
 * 判定用 `recharge` 存档的 `total_yuan` —— 所有充值 / 付费礼包 / 月卡累加，
 * 与客户端头像框处显示的充值金额**同源**，不会出现"显示充了但开不了团"。
 */
export const GUILD_CREATE_MIN_CHARGE = 30;

/** 读玩家的累计充值金额（元）。`getRechargeSave` 会兜底建存档，安全 */
export function totalChargedYuan(player: Player): number {
  try {
    return Math.max(0, Math.trunc(Number(getRechargeSave(player).total_yuan ?? 0)));
  } catch {
    return 0;
  }
}
/**
 * 军团 BOSS 的常量**不在这里** —— BOSS 已迁到 `boss.ts`（协议 `31201~31213`）。
 * `guild.boss` 字段仍然保留，因为**军团副本面板的血条**（`R18051` 的 `hp/hp_max`）
 * 读的就是 `boss.rounds[]`，见 `onGdFight`。
 */
/** 加入方式：0 = 直接加入 1 = 需要审批 */
export const GUILD_JOIN = { free: 0, approve: 1 } as const;

/** 一条入团申请 */
export interface GuildApply {
  rid: number;
  name: string;
  lev: number;
  fc: number;
  time: number;
}

/** 军团成员 */
export interface GuildMember {
  rid: number;
  post: number;
  /** 累计贡献 */
  value: number;
  /** 今日贡献 */
  dailyValue: number;
  enterTime: number;
  lastLogin: number;
}

/** 成员在军团副本里的布阵（`18041 {pos, base_id}`） */
export interface GdDeploy {
  pos: number;
  base_id: number;
  /** 已被借用次数（`be_count`） */
  beCount: number;
  /** 被借用的上限（`max_count`） */
  maxCount: number;
  /** 已发奖励次数（`reward_count`） */
  rewardCount: number;
}

/** 军团副本状态（**全团共享一个 BOSS 血池**） */
export interface GdState {
  /** Config-derived shared HP. Version zero used an unrelated linear HP pool. */
  hpModelVersion?: number;
  /** Per-role daily challenge and purchase counters; HP/ranking remain shared. */
  roleBudget?: Record<string, { day: string; used: number; buy: number }>;
  /** 当前章节 id（`guild_dungeon_data#1` 的 1~65） */
  chapter: number;
  /** 已对本章节造成的总伤害 */
  hurt: number;
  /** 各成员的材料求援位（rid -> 求援列表，不是战斗布阵） */
  deploy: Record<string, GdDeploy[]>;
  /** 每日已挑战次数 */
  used: number;
  /** 是否已领本章最终奖励（`is_final_reward`） */
  finalReward: number;
  /** 日期标记（跨天重置挑战次数） */
  day: string;
  /**
   * ★★ **本章各成员的累计伤害**（rid -> 伤害）—— `R18051.rank_list`（面板右侧伤害排行）用。
   *   章节推进时清空（新一章从 0 开始）。
   */
  hurtBy?: Record<string, number>;
  /**
   * ★★ **各成员上次真实挑战伤害**（rid -> 伤害）—— `R18052.max_hurt`。
   *   客户端拿它决定「扫荡」能不能点（`max_hurt.dataNum > 0`），
   *   且扫荡就是"按上次挑战的伤害结算"（`language.json` 的 `10005`/`10007`）。
   */
  bestHurt?: Record<string, number>;
  /** 今日已购买挑战次数（`R18052.buy_count`，上限见 `10015` 的 `4 - buy_count`） */
  buy?: number;
  /**
   * ★★ 今日**已用免费援助次数**（`R18040.count`）—— 上限 `guild_data#cfg`「每天免费援助次数」= 7。
   *   ⚠️ 这是**援助别人**的次数，与副本挑战次数（`used`）是**两个独立计数器**。
   */
  aidUsed?: number;
  /** 今日已用**收费援助**次数（`R18040.vip_count`）—— 上限 cfg「收费援助次数」= 10，每次 10 元宝 */
  aidVipUsed?: number;
  /**
   * 鼓舞次数（`R18052.gw_count`）。
   * `language.json#10002` 第 5 条：消耗元宝**激活/提升全团攻击加成，最大 20%**；
   * 客户端按 `2 × gw_count` 显示百分比 ⇒ 每次 +2%，上限 10 次（= 20%）。
   */
  gwCount?: number;
  /** 鼓舞 Buff 到期时间（`R18052.gw_end_time`，客户端显示"[1]后失效"） */
  gwEndTime?: number;
  /** 下次可集结时间（`R18052.next_mass_time`；`10011` 说"1 小时内不可再发出集结"） */
  nextMassTime?: number;
}

/** 军团 BOSS（`guild_boss_data#1`：5 轮 + 20 轮抢夺） */
export interface GbState {
  /** 当前轮次 id（1~5） */
  curId: number;
  /** 各轮的 BOSS 血量 / 是否已击杀（轮次 id -> {hp, isFin}） */
  rounds: Record<string, { hp: number; isFin: number }>;
  /** 各轮的总伤害排行（rid -> 伤害） */
  hurt: Record<string, Record<string, number>>;
  /** 每日已挑战次数 */
  used: number;
  /** 已购买次数 */
  buyCount: number;
  /** 最大单次伤害（`max_hurt`） */
  maxHurt: number;
  /** 日期标记 */
  day: string;
}

/** 军团记录（跨玩家共享） */
/**
 * 军团祭祀状态（见 `GuildRecord.fete` 的注释）。
 *
 * ⚠️ **按"自然日"重置**：`day` 存 `YYYYMMDD`，与当天不符就整个重置
 * （客户端提示"每天只能祭祀一次，每天0点后重置"）。
 */
export type FeteState = import('./guildFeteState.ts').GuildFeteProgress | import('./guildFeteState.ts').LegacyGuildFete;

/** `YYYYMMDD`（按**服务器本地时间**，与"0点重置"一致） */
export function today(): number {
  const d = new Date();
  return d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate();
}

/** 取（并在跨天时重置）祭祀状态 */
export function feteOf(g: GuildRecord): FeteState {
  const t = today();
  if (!g.fete || g.fete.day !== t) {
    g.fete = { day: t, type: 0, num: 0, claimed: [] };
  }
  if (!('version' in g.fete)) g.fete.claimed ??= [];
  return g.fete;
}

/** 军团活跃状态（跨天/跨周重置） */
export interface ActiveState {
  day: number;
  today: number;
  week: number;
  weekDay: number;
  tasks: Record<string, number>;
}

/** Mutating compatibility helper; queries pass a detached guild. Time is always UTC+8. */
export function activeOf(g: GuildRecord, now = Math.floor(Date.now()/1000)): ActiveState {
  return g.active = projectGuildActivity(g.active, now);
}

/**
 * 做一次活跃任务：先按 guild_active_data#1 校验每日次数，再累加活跃值。
 * 任务 id 与 #1 的键一致：1 副本鼓舞 / 2 升级军团技能 / 3 挑战军团副本 /
 * 4 军团商店消费 / 5,6,7 三种祭祀。
 */
export function addActive(
  ctx: GameContext,
  g: GuildRecord,
  taskId: number,
  times = 1
): { ok: boolean; value: number; count: number; limit: number } {
  const row = ctx.world.deps.data.record<{ value?: unknown; limit?: unknown }>(
    'guild_active_data',
    '1',
    taskId
  );
  const value = Number(row && row.value ? row.value : 0);
  const limit = Number(row && row.limit ? row.limit : 0);
  const now=ctx.world.now?.()??ctx.session.player?.now?.()??Math.floor(Date.now()/1000), projected=projectGuildActivity(g.active,now);
  // Stamp/roll over legacy marks before replacing their old shared week's evidence.
  try { g.activeClaimed=projectGuildActivityClaims(g.activeClaimed,g.active,now); } catch { /* Preserve damaged claim marks; tasks cannot repair or erase them. */ }
  const st=g.active=projected;
  if(!Number.isSafeInteger(taskId)||taskId<1||taskId>255||!Number.isSafeInteger(value)||value<0||!Number.isSafeInteger(limit)||limit<0||limit>255||!Number.isSafeInteger(times)||times<=0||times>255)throw Error('活跃任务配置或次数异常');
  const done = Number(st.tasks[String(taskId)] || 0);
  if (limit > 0 && done + times > limit) {
    return { ok: false, value: value, count: done, limit: limit };
  }
  if(![done+times,st.today+value*times,st.week+value*times].every(n=>Number.isSafeInteger(n)&&n>=0)||done+times>255||st.today+value*times>65535||st.week+value*times>65535)throw Error('活跃进度超出协议范围');
  st.tasks[String(taskId)] = done + times;
  st.today += value * times;
  st.week += value * times;
  /** ★ 客户端「军团活跃度+X」提示（`R18024 {add_exp}`，客户端 15886 行读它） */
  if (value > 0) {
    try {
      ctx.session.send(NProto.R18024, { add_exp: value * times });
    } catch {
      /* 会话可能已断，忽略 */
    }
  }
  return { ok: true, value: value, count: st.tasks[String(taskId)], limit: limit };
}

/**
 * 活跃等级的**属性加成**（flat）：guild_active_data#2 每档 { exp 门槛, attr { 11 生命, 13 攻击 } }。
 *
 * 等级 = 「本周已获活跃」达到的最大 exp 门槛对应那一档（面板「活跃等级 x/5」+ 下一档门槛就是 #2 的 exp）。
 * 返回 Record<string, number>（属性 id -> 值），由调用方并进 heroAttrs 的 extraFlat。
 */
export function guildActiveLevelAttr(player: Player, data: GameData): Record<string, number> {
  const out: Record<string, number> = {};
  const g = guildOf(player);
  if (!g) return out;
  let st:ActiveState;
  try { st=activeOf({...g,active:structuredClone(g.active)},player.now?.()??Math.floor(Date.now()/1000)); } catch { return out; }
  const rows = data.records<Record<string, unknown>>('guild_active_data', '2');
  /** 阈值升序（配置本来就是升序，这里保险起见排一次） */
  const sorted = rows
    .map((r) => ({ exp: Number(r.exp ?? 0), attr: (r.attr ?? {}) as Record<string, unknown> }))
    .filter((r) => r.exp > 0)
    .sort((a, b) => a.exp - b.exp);
  let hit: Record<string, unknown> | null = null;
  for (const r of sorted) {
    if (st.week >= r.exp) hit = r.attr;
    else break;
  }
  if (!hit) return out;
  for (const [k, v] of Object.entries(hit)) {
    const val = Number(v) || 0;
    if (val !== 0) out[k] = val;
  }
  return out;
}

export interface GuildRecord {  id: number;
  name: string;
  lev: number;
  exp: number;
  board: string;
  banner: string;
  flagId: number;
  joinType: number;
  joinLev: number;
  leaderId: number;
  createTime: number;
  /** 成员（rid -> 成员数据） */
  members: Record<string, GuildMember>;
  /** 待审批申请 */
  applies: GuildApply[];
  /** 军团技能：`type`（技能位） -> 等级 */
  skills: Record<string, number>;
  /** 动态日志（最多 40 条） */
  logs: { type: number; time: number; content: string }[];
  /** ★ 军团副本状态 */
  dungeon?: GdState;
  /** ★ 军团 BOSS 状态 */
  boss?: GbState;
  /**
   * ★★★ **军团祭祀状态**（`S18035` / `S18036`）—— 2026-10 补。
   *
   * 用户报「军团祭祀点不了，哪个都没有反应」，并用 `NetMgr.sendMsg` hook 抓到：
   * ```
   * ↑发送协议 18035   ← 打开面板时拉数据
   * ↑发送协议 18036   ← ★ 点祭祀按钮（三次分别是 type=1/2/3）
   * ↑发送协议 18035   ← 成功后客户端再拉一次刷新
   * ```
   *
   * ## 配置 `guild_fete_data`
   * **`#1` 三档祭祀**（`type` → 消耗 / 贡献 / 军团经验）：
   * ```
   * 1 礼宗庙: 铜钱 20000 → contribution +100, guild_exp +50
   * 2 祭地祇: 元宝 100   → contribution +250, guild_exp +100
   * 3 祀天神: 元宝 300   → contribution +800, guild_exp +200
   * ```
   * **`#2` 进度宝箱**（累计进度 `count` → 奖励）：
   * ```
   * 1000 → contribution +50,  coin +10000
   * 2000 → contribution +100, coin +15000
   * 3000 → contribution +200, coin +20000
   * ```
   *
   * `R18035 {fate_type, fate_num, raward_list[].num}`：   * - `fate_type` = **今天用了哪一档**（0 = 还没祭祀；客户端拿它算每档的 `status`：
   *   `0 → 全部 status=0`、`type 相同 → status=1`、其余 `status=2`）
   * - `fate_num` = **军团今日祭祀经验进度**（累加各成员的 `guild_exp`）
   * - `raward_list[].num` = 当前角色今日已经领取的宝箱门槛（个人记录跨换团保留）
   */
  fete?: FeteState | null;
  /**
   * 军团活跃（2026-10-04）：配置 guild_active_data#1（7 条任务：value/limit/clear）
   * 与 #2（51 档活跃等级：exp 门槛 + attr{11 生命,13 攻击} + 贡献/铜钱奖励）。
   * 面板「今日已获活跃 / 本周已获活跃 / 活跃等级」都读这里。
   */
  active?: ActiveState | null;
  /** Highest claimed tier per member and week; legacy maps remain readable, null preserves damaged storage. */
  activeClaimed?: Record<string, number> | import('./guildActivityState.ts').GuildActivityClaims | null;
  /** 今日捐献次数（按 `donateDay` 判断跨天重置） */
  donateUsed?: number;
  donateDay?: string;
  /** 已用技能重置次数 */
  skillReset?: number;
}

/**
 * 全局军团表。
 * ★ 军团是**跨玩家共享**的数据，必须持久化 —— 否则服务端一重启所有军团就没了。
 *   启动/首次访问时从 `guild` 表载入，每次变更写回。
 */
export const guilds = new Map<number, GuildRecord>();
let nextGuildId = 1001;
/** 已载入标记（只真正读库一次） */
let loaded = false;

interface RepoLike {
  allGuilds(): {
    guild_id: number;
    name: string;
    lev: number;
    exp: number;
    board: string;
    banner: string;
    flag_id: number;
    join_type: number;
    join_lev: number;
    leader_id: number;
    create_time: number;
    members: unknown;
    applies: unknown;
    skills: unknown;
    logs: unknown;
    /** ★ 军团副本 / BOSS 状态（JSON 字符串，可能为空） */
    dungeon: unknown;
    boss: unknown;
    active?: unknown;
    active_claimed?: unknown;
    skill_reset?: number;
    fete?: unknown;
  }[];
  saveGuild(g: unknown): void;
  deleteGuild(id: number): void;
}

/** JSON 反序列化兜底（列里存的是 JSON 字符串） */
function safeParse<T>(raw: unknown, dflt: T): T {
  if (typeof raw !== 'string' || !raw) return dflt;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return dflt;
  }
}

/** 从数据库载入全部军团（幂等） */
export function loadGuilds(ctx: GameContext): void {
  if (loaded) return;
  loaded = true;
  try {
    const repo = ctx.world.deps.repo as unknown as RepoLike;
    for (const r of repo.allGuilds()) {
      const id = Number(r.guild_id);
      guilds.set(id, {
        id,
        name: String(r.name ?? ''),
        lev: Number(r.lev ?? 1),
        exp: Number(r.exp ?? 0),
        board: String(r.board ?? ''),
        banner: String(r.banner ?? ''),
        flagId: Number(r.flag_id ?? 0),
        joinType: Number(r.join_type ?? 0),
        joinLev: Number(r.join_lev ?? 0),
        leaderId: Number(r.leader_id ?? 0),
        createTime: Number(r.create_time ?? 0),
        members: safeParse<GuildRecord['members']>(r.members, {}),
        applies: safeParse<GuildRecord['applies']>(r.applies, []),
        skills: safeParse<GuildRecord['skills']>(r.skills, {}),
        logs: safeParse<GuildRecord['logs']>(r.logs, []),
        /**
         * ★ 军团副本 / BOSS 状态也必须载入 ——
         *   少了这两行：重启后章节回到第 1 章、进度条永远 0%
         *   （因为 `saveGuild` 当时也没有这两列，双重漏掉）。
         */
        dungeon: safeParse<NonNullable<GuildRecord['dungeon']> | undefined>(r.dungeon, undefined),
        boss: safeParse<NonNullable<GuildRecord['boss']> | undefined>(r.boss, undefined),
        active: !r.active ? undefined : safeParse<GuildRecord['active']>(r.active, null),
        // An absent legacy column has no claims. A nonempty, broken JSON value must
        // never become a fresh claim map when the server restarts.
        activeClaimed: !r.active_claimed ? undefined : safeParse<GuildRecord['activeClaimed']>(r.active_claimed, null),
        skillReset: r.skill_reset === undefined ? 0 : r.skill_reset,
        fete: !r.fete ? undefined : safeParse<GuildRecord['fete']>(r.fete, null),
      });
      if (id >= nextGuildId) nextGuildId = id + 1;
    }
    ctx.world.log.info(`军团载入完成: ${guilds.size} 个`);
  } catch (e) {
    ctx.world.log.warn(`军团载入失败: ${(e as Error).message}`);
  }
}

/** 把内存里的军团写回数据库（`gm.ts` 也要用，所以 export） */
export function persistGuild(ctx: GameContext, g: GuildRecord): void {
  try {
    (ctx.world.deps.repo as unknown as RepoLike).saveGuild(g);
  } catch (e) {
    ctx.world.log.warn(`军团存盘失败 ${g.name}: ${(e as Error).message}`);
  }
}

/** 删库里的军团 */
export function dropGuild(ctx: GameContext, id: number): void {
  guilds.delete(id);
  try {
    (ctx.world.deps.repo as unknown as RepoLike).deleteGuild(id);
  } catch {
    /* 忽略 */
  }
}

export function allGuilds(): GuildRecord[] {
  return [...guilds.values()];
}
/* ------------------------------------------------------------------ */
/* 军团技能属性（供 role.ts / hero.ts 算战力时调用）                    */
/* ------------------------------------------------------------------ */

/**
 * 军团技能的**万分比**加成（`{hpPer, dmgPer}`），已按等级放大。
 *
 * 依据（用户泛游面板实证）：6 个技能位各 40 级 ⇒ 每项 +20%；
 * 配置 `guild_skill_data#1[{career,pos}].base_attr` = `50`（万分比）⇒ **50 × 40 = 2000 = 20%**。
 * 所以 `per = base_attr[key] × 该位等级`。
 *
 * 只返回影响 **fc** 的两项：`51`(生命加成) / `53`(攻击加成)；
 * 其它（22 伤害加成 / 23 伤害减免 / 暴击 / 暴伤）是战斗属性，不进战力。
 */
export function guildSkillPer(player: Player, data: GameData): { hpPer: number; dmgPer: number } {
  const out = { hpPer: 0, dmgPer: 0 };
  const g = guildOf(player);
  if (!g) return out;
  const skills = (g.skills ?? {}) as Record<string, unknown>;
  const myCareer = Number(player.row.career ?? 0) || 1;
  /**
   * ★★★ **键是 `career:pos`（页签:格）**（2026-10-04 修正）：
   *   实测 `S18031 {career}` = 升级该页签，服务端把它记成 `skills["页签:格"]`（见 onSkillUp）。
   *   原来这里 `split(':')[0]` 只取到**页签**当 pos、又只匹配玩家自己的职业 ⇒
   *   ① 位置全错位 ② 另外 3 个页签的加成完全没算 ⇒ fc 严重少算。
   *
   *   现在按 (career, pos) 二元组取**每格最大等级**（同一格可能有旧键残留），
   *   再把 4 个页签的 `base_attr`（51 生命 / 53 攻击，万分比）**全部累加**。
   *   兼容旧键：无冒号的键按「玩家职业 + 该键作 pos」解释。
   */
  const levByCell = new Map<string, { career: number; pos: number; lev: number }>();
  for (const [key, raw] of Object.entries(skills)) {
    const lev = Math.max(0, Number(raw ?? 0) || 0);
    if (lev <= 0) continue;
    const parts = String(key).split(':');
    const career = parts.length > 1 ? Number(parts[0]) : myCareer;
    const pos = parts.length > 1 ? Number(parts[1]) : Number(parts[0]);
    if (!Number.isFinite(career) || career <= 0) continue;
    if (!Number.isFinite(pos) || pos <= 0) continue;
    const k = career + ':' + pos;
    const prev = levByCell.get(k);
    if (!prev || lev > prev.lev) levByCell.set(k, { career, pos, lev });
  }
  const rows = data.records<Record<string, unknown>>('guild_skill_data', '1');
  for (const cell of levByCell.values()) {
    /**
     * 职业编码容错：配置 `career` 是 1~4，玩家存档可能是 0~3；
     * 精确匹配不到就试 `career+1`，再不行退化成"同 pos 的第一行"（保底不丢加成）。
     */
    const row =
      rows.find((r) => Number(r.career ?? 0) === cell.career && Number(r.pos ?? 0) === cell.pos) ??
      rows.find((r) => Number(r.career ?? 0) === cell.career + 1 && Number(r.pos ?? 0) === cell.pos) ??
      rows.find((r) => Number(r.pos ?? 0) === cell.pos);
    const attr = (row?.base_attr ?? {}) as Record<string, unknown>;
    for (const [k, v] of Object.entries(attr)) {
      const per = (Number(v) || 0) * cell.lev;
      if (k === '51') out.hpPer += per;
      else if (k === '53') out.dmgPer += per;
    }
  }
  return out;
}

export function findGuild(id: number): GuildRecord | undefined {
  return guilds.get(Number(id));
}
export function findGuildByName(name: string): GuildRecord | undefined {
  const n = String(name ?? '').trim();
  return [...guilds.values()].find((g) => g.name === n);
}
/** 角色所在的军团（读角色存档的 `guild_id`） */
export function guildOf(player: Player): GuildRecord | undefined {
  return findGuild(Number(player.row.guild_id) || 0);
}

/** 从玩家行取名字（`Player` 上有 `name`） */
export function nameOf(p: Player): string {
  return String(p.name ?? '');
}

export function allocateGuildId(): number { return nextGuildId++; }
