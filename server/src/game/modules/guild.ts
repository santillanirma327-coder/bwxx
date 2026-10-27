import { pushMailList } from './mail.ts';
/**
 * 军团系统 —— 协议段 18xxx。
 *
 * ## 协议（客户端 `GuildCtrl` 的 `send180xxMsg`）
 *
 * | 协议 | 请求 | 响应 | 作用 |
 * |---|---|---|---|
 * | 18000 | `{}` | 军团详情（`guild_id/name/lev/exp/board/leader` 等信息、`mem_num/max_mem_num/post/join_type/fc/flag_id/banner`） | 打开军团主界面 |
 * | 18001 | `{}` | `members[{role_id,name,sex,career,lev,post,enter_time,last_login,status,value,daily_value,fc,active_lev,looks}]` | 成员列表 |
 * | 18002 | `{name}` | `guild_list[…]` | 按名字搜索军团 |
 * | 18003 | `{name,board,join_type,need_lev,flag_id,banner}` | `{res,msg}` | **创建军团** |
 * | 18004 | `{id}` | `{res,msg}` | **申请加入** |
 * | 18005 | `{}` | `{res,msg}` | 同意入团申请（申请者发） |
 * | 18006 | `{}` | `{}` | 军团列表（推荐） |
 * | 18008 | `{role_id,post}` | `{res,msg}` | **任免职位** |
 * | 18009 | `{role_id}` | `{res,msg}` | **踢出成员** |
 * | 18010 | — | `{flag}` | 军团旗帜变化推送 |
 * | 18012 | `{content}` | `{res,msg,content}` | **改公告** |
 * | 18013 | `{type,lev}` | `{res,msg,type,lev}` | **升级军团技能**（`type` = 技能位） |
 * | 18014 | `{}` | `{list}` | 入团申请列表 |
 * | 18015 | `{role_id,type}` | `{res,msg,role_id,type}` | 转让团长 / 处理申请（`type` 区分） |
 * | 18016 | `{}` | `{type,time,content}` | 军团动态/日志 |
 * | 18017 | `{}` | `{res,msg}` | 解散军团 |
 * | 18019 | `{name}` | — | 改名（消耗元宝） |
 * | 18020 | `{}` | — | 军团副本（`guild_dungeon_data`） |
 * | 18021 | `{role_id}` | — | 军团 BOSS 相关 |
 * | 18025 | `{}` | — | 军团宴会（`guild_fete_data`） |
 *
 * ## 配置
 *
 * - `guild_data#cfg`（21 行）：常量，`创建军团需要元宝 = 100`
 * - `guild_data#4`（30 行）：`{exp, member_num}` 等级表（20 人起）
 * - `guild_skill_data#1`（24 行）`{career,pos,base_attr}` / `#2`（240 行）`{pos,lev,need_lev,loss}` / `#3` `{return}`
 * - `guild_dungeon_data#1`（65 关）/ `#2`（455 条奖励）
 * - `guild_boss_data#1`（1 行，`open_day=2`）
 * - `guild_active_data`（7 条 + 51 档奖励）
 *
 * ## 存储
 *
 * 军团必须**跨玩家共享**，所以不用 `player.get()`（那是每个角色一份存档），
 * 而是在 `world` 上挂一个 `Map<guildId, GuildRecord>`，并把**角色所属军团**写在角色存档里
 * （`role.guildId`，客户端读的是 `R12011.guild_id`）。
 */
import { NProto } from '../../protocol/consts.ts';
import { makeBattleRecord, enemyUnitsFromBriefs } from '../services/battle.ts';
import { unitHeroes, unitName } from '../services/units.ts';
import type { Player } from '../player.ts';
import type { GameContext, GameModule, ModuleRegistrar } from '../types.ts';
import { addRes, getRes, ResType } from '../services/wallet.ts';
/** ★ 军团副本/BOSS 的奖励走 `grantByDesc`（配置里的 `award` 是描述式结构） */
import { grantByDesc, pushGainPopup, costByDesc, parseDescriptors } from '../services/rewards.ts';
/** ★ 军团祭祀要加玩家贡献（`RES_ATTR.contribution = -49`） */
import { RES_ATTR, labelToAttr } from '../services/attrs.ts';
/** ★ 军团副本的「布阵」实际保存在玩家的基础阵型里（客户端走 `S14010`） */
import { getFormationFor } from './formation.ts';
/** ★ 日常任务进度上报（军团副本 7 / 军团援助 12 / BOSS 13 / 抢夺 14） */
import { dailyTaskProgress, DAILY_TASK } from './dailyTask.ts';
/** ★ VIP 任务累计计数（`vip_data#3` 的 trigger_type=116「军团副本挑战次数」） */
import { bumpVipTask } from './recharge.ts';
import { recordGameplayAchievement } from '../services/achievementProgress.ts';
import { pushRoleData, computeFightCapacity, buildLooks } from './role.ts';
/**
 * ★★ **`markSystemDirty` 必须显式导入**（2026-10 踩过两次坑）。
 *
 * 上一次是 `hero.ts` 的 `addRes`，这次是 `guild.ts` 的 `markSystemDirty` ——
 * **用了没导入的函数 → 运行期 `ReferenceError` → 异常发生在 `ctx.session.send()` 之前
 * → 状态已经改了、但响应没发出去**，客户端表现为"点了没反应"，
 * 而日志里只有一行 `协议 XXXX 处理异常: ReferenceError: … is not defined`。
 * **教训：新增依赖后先看 `server.log` 的"处理异常"，它会直接告诉你缺什么。**
 */
import { markSystemDirty } from '../services/systemSync.ts';
/** ★ 创建军团的「累计充值」门槛（与头像框显示的金额同源） */
import { getRechargeSave } from './recharge.ts';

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
const SKILL_MAX_LEV = 40;
const SKILL_RESET_MAX = 3;
/**
 * 军团副本：每日挑战次数 / 章节总数（**求援位的个数与上限不在这里**，
 * 走 `guild_data#cfg` 的 `aidCfg()`：求援位 2 个、每位最多被援助 5 次）。
 */
// 8827 VERIFICATION.md: S18052 reports used=0/max=2 before free challenges.
const GD_TIMES_PER_DAY = 2;
/**
 * ★★★ **军团副本战报类型 = 4**（2026-10-04 新增）。
 *
 * 客户端 `FightConst.ERoundFightType`：`none 0 / hangup 1 / chanllage 2 / dungeon 3 / **guild 4** / …`，
 * 军团副本走 `guild` 分支（`executeFinishFight` 里 `m_view_type == guild` →
 * `closeGuildDungeonFightResultView()`）。
 * 原来 `S18053` **只回 R18053、不推 R14002** ⇒ 客户端不播战斗，而次数已经扣掉了。
 */
const ROUND_FIGHT_TYPE_GUILD = 4;

const GD_CHAPTER_MAX = 65;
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
const GD_BUY_MAX = 4;
const GD_GW_MAX = 10;
const GD_GW_COST = 20;
const GD_GW_DURATION = 1800;
const GD_MASS_CD = 3600;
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
const GD_AID_FALLBACK = {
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
const GD_EMBATTLE_SIGN = 4;

/** 物品名（`item_data#get_data[base_id].name`）—— 只用于提示文案，取不到就回 id */
function itemName(ctx: GameContext, baseId: number): string {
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
function awardFromPairs(val: unknown): Record<string, unknown> | null {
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
function totalChargedYuan(player: Player): number {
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
export interface FeteState {
  /** 重置标记（`YYYYMMDD`） */
  day: number;
  /** 今天用了哪一档（0 = 还没祭祀） */
  type: number;
  /**
   * 今日献祭进度（`R18035.fate_num`）—— ★ 累加各档的 **`guild_exp`**（50/100/200），
   * **不是** `contribution`（用户 2026-10-04 确认："按军团经验之和"）。
   */
  num: number;
  /** 已领取的宝箱门槛（`count`），防重复领 */
  claimed: number[];
}

/** `YYYYMMDD`（按**服务器本地时间**，与"0点重置"一致） */
function today(): number {
  const d = new Date();
  return d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate();
}

/** 取（并在跨天时重置）祭祀状态 */
function feteOf(g: GuildRecord): FeteState {
  const t = today();
  if (!g.fete || g.fete.day !== t) {
    g.fete = { day: t, type: 0, num: 0, claimed: [] };
  }
  g.fete.claimed ??= [];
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

/** 本周一的 YYYYMMDD（周一为一周第一天） */
function weekStart(): number {
  const d = new Date();
  const dow = (d.getDay() + 6) % 7;
  d.setDate(d.getDate() - dow);
  return d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate();
}

/** 取（并在跨天/跨周时重置）军团活跃状态 */
export function activeOf(g: GuildRecord): ActiveState {
  const t = today();
  const w = weekStart();
  if (!g.active || g.active.day !== t || g.active.weekDay !== w) {
    const sameWeek = !!g.active && g.active.weekDay === w;
    g.active = {
      day: t,
      today: 0,
      week: sameWeek ? Number(g.active && g.active.week ? g.active.week : 0) : 0,
      weekDay: w,
      tasks: {},
    };
  }
  g.active.tasks = g.active.tasks || {};
  return g.active;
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
  const st = activeOf(g);
  const done = Number(st.tasks[String(taskId)] || 0);
  if (limit > 0 && done + times > limit) {
    return { ok: false, value: value, count: done, limit: limit };
  }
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
  const st = activeOf({ ...g, active: structuredClone(g.active) });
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
   * - `fate_num` = **今日祭祀进度**（累加各档的 `contribution`）
   * - `raward_list[].num` = 宝箱门槛（客户端自己用 `fate_num >= num` 算状态）
   */
  fete?: FeteState;
  /**
   * 军团活跃（2026-10-04）：配置 guild_active_data#1（7 条任务：value/limit/clear）
   * 与 #2（51 档活跃等级：exp 门槛 + attr{11 生命,13 攻击} + 贡献/铜钱奖励）。
   * 面板「今日已获活跃 / 本周已获活跃 / 活跃等级」都读这里。
   */
  active?: ActiveState;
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
const guilds = new Map<number, GuildRecord>();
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
function dropGuild(ctx: GameContext, id: number): void {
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
function nameOf(p: Player): string {
  return String(p.name ?? '');
}

export class GuildModule implements GameModule {
  readonly name = 'guild';

  register(reg: ModuleRegistrar): void {
    reg.on(NProto.S18000, (ctx) => this.pushInfo(ctx));
    reg.on(NProto.S18001, (ctx) => this.pushMembers(ctx));
    reg.on(NProto.S18002, (ctx) => this.onSearch(ctx));
    reg.on(NProto.S18003, (ctx) => this.onCreate(ctx));
    reg.on(NProto.S18004, (ctx) => this.onApply(ctx));
    reg.on(NProto.S18005, (ctx) => this.onAgreeApply(ctx));
    reg.on(NProto.S18006, (ctx) => this.pushList(ctx));
    reg.on(NProto.S18008, (ctx) => this.onSetPost(ctx));
    reg.on(NProto.S18009, (ctx) => this.onKick(ctx));
    reg.on(NProto.S18012, (ctx) => this.onSetBoard(ctx));
    reg.on(NProto.S18013, (ctx) => this.onUpSkill(ctx));
    /**
     * ★ 18014 = **申请列表查询**（不是退出军团！）
     *   客户端每次打开军团面板都会发它（`sd18000Hdr` 里的 `send18014Msg()`），
     *   原来实现成退团 → 每开一次面板就被踢出军团（用户实测反馈）。
     */
    reg.on(NProto.S18014, (ctx) => this.pushApplies(ctx));
    reg.on(NProto.S18015, (ctx) => this.onTransferOrDeal(ctx));
    reg.on(NProto.S18016, (ctx) => this.pushLogs(ctx));
    reg.on(NProto.S18017, (ctx) => this.onQuitOrDismiss(ctx));
    reg.on(NProto.S18019, (ctx) => this.onRename(ctx));
    /** 18020 = 打开军团副本（客户端 `send18020Msg` 无参数） */
    reg.on(NProto.S18020, (ctx) => {
      this.pushGdInfo(ctx);
      this.pushGdProgress(ctx);
      ctx.session.send(NProto.R18020, { res: 1, msg: '' });
    });
    /**
     * 18021 = 「打开军团 BOSS」的**入口包**（客户端 `send18021Msg(role_id)`）。
     *
     * ★ 打开后**真正的数据走 `31201`**（`GldBsCtrl.reqDataBeforeEnter`），
     *   这里只回一个成功码 + 让客户端去请求 `31201`。
     *   （原来在这里塞了 `pushGbInfo/pushGbRound`，那是错的 —— 见下面注释）
     */
    reg.on(NProto.S18021, (ctx) => {
      ctx.session.send(NProto.R18021, { res: 1, msg: '' });
    });
    /**
     * 18053 = 军团副本挑战（客户端 `send18053Msg(id)`）。
     *
     * ★★ 它**只属于军团副本**，不是「副本与 BOSS 共用」——
     *   我上一版误判成共用，导致玩家点副本挑战被送去打 BOSS。
     *   军团 BOSS 走 `31201~31213`（见 `boss.ts`）。
     */
    reg.on(NProto.S18053, (ctx) => this.onChallenge53(ctx));
    /** 军团技能树（`R18030 { list[{career,pos_lev_list[{pos,lev}]}], reset_count }`） */
    reg.on(NProto.S18030, (ctx) => this.pushSkills(ctx));
    /**
     * ★★★ **军团祭祀**（2026-10 补）—— 用户报「军团祭祀点不了，哪个都没有反应」。
     *
     * 用户用 `NetMgr.sendMsg` hook 抓到的协议序列：
     * ```
     * ↑发送协议 18035   ← 打开面板时拉数据
     * ↑发送协议 18036   ← ★ 点祭祀按钮（三档 → type=1/2/3）
     * ↑发送协议 18035   ← 成功后客户端再拉一次刷新
     * ```
     * 服务端原来**两个都没注册** → 点了没反应。
     * 配置见 `guild_fete_data`（`#1` 三档消耗/产出、`#2` 进度宝箱）。
     */
    reg.on(NProto.S18035, (ctx) => this.pushFete(ctx));
    /** ★ 军团活跃「升级并领取」（`S18026 {}` → `R18026 {res,msg}`） */
    reg.on(NProto.S18026, (ctx) => this.onActiveAward(ctx));
    /** ★ 军团活跃面板（`S18025 {}` → `R18025`） */
    reg.on(NProto.S18025, (ctx) => this.pushActive(ctx));
    reg.on(NProto.S18036, (ctx) => this.onFete(ctx));    /** 军团捐献：18031 = 普通捐献（铜钱），18032 = 高级捐献（元宝） */
    /**
     * ★★★ **S18031 = 军团技能升级 / S18032 = 重置技能**（2026-10-04 修正）：
     *   原来这两个被当成「捐献」（`onDonate`）⇒ 点升级会弹捐献提示、还会给活跃 +20，
     *   而且技能涨在哪一格完全没按面板的 1→6 顺序走。
     *   客户端依据：51918 行升级按钮发 `send18031Msg(curCareer)`；52012 行重置后 `onHide()` 发 18032。
     */
    reg.on(NProto.S18031, (ctx) => this.onSkillUp(ctx));
    reg.on(NProto.S18032, (ctx) => this.onSkillReset(ctx));
    /* 军团副本 18040~18046 */
    reg.on(NProto.S18040, (ctx) => this.pushGdInfo(ctx));
    reg.on(NProto.S18041, (ctx) => this.onGdDeploy(ctx));
    reg.on(NProto.S18042, (ctx) => this.onGdBorrow(ctx));
    reg.on(NProto.S18043, (ctx) => this.onGdClaim(ctx));
    reg.on(NProto.S18044, (ctx) => this.onGdFinalReward(ctx));
    reg.on(NProto.S18046, (ctx) => this.onGdRank(ctx));
    reg.on(NProto.S18050, (ctx) => this.pushGdProgress(ctx));
    /**
     * ★★★ **`18051`/`18052`/`18055`/`18056`/`18057` 属于「军团副本」面板** ——
     * 2026-10-04 纠正：上一轮把这一组当成"军团 BOSS 的旧协议"**整段删掉了**，
     * 但客户端证据说明它们是 **`GdDgnUi`（军团副本）** 在用的：
     *
     * | 协议 | 客户端调用点（`reference/main.beautified.js`） |
     * |---|---|
     * | `S18051 {id}` | `GdDgnUi.updateSelectItem`（51187）选中章节时发；`sd18051Hdr`（51229）读 `hp/hp_max/is_fin/rank_list`，`r.labelDisplay.text = Math.ceil(hp/hp_max*100)+"%"` |
     * | `S18052 {}` | `GdDgnUi.onShow`（51199）打开面板就发；`sd18052Hdr`（51255）读 `fight_count/buy_count/max_count/max_hurt/gw_*`，**`_gdRoleInfo` 就是它** —— 没有它 `btnClick` 里 `if (e)` 直接 return ⇒ **挑战/扫荡/购买/集结/鼓舞全部点不动** |
     * | `S18055 {}` | `guWu()` 鼓舞（`10014`：消耗 20 元宝，全团攻击 +2%/次，上限 20%） |
     * | `S18056 {}` | `jijie()` 集结（`10011`：提醒全团成员，1 小时内不可再发） |
     * | `S18057 {type}` | `dgnBuyCount/dgnChallenge/dgnSweep` 购买次数（`#3` 的 `gold` 价格；`10015` 上限 = 4 次） |
     * | `S18054 {id}` | `dgnSweep` 扫荡（`10005`/`10007`：**按上次挑战的伤害结算，同样消耗 1 次**） |
     *
     * > 这就是用户报的「军团副本 boss 血量显示 nan」+「面板点不动」的根因：
     * > `S18051` 没人应答 ⇒ `hp_max` 拿不到；`S18052` 没人应答 ⇒ `_gdRoleInfo` 为 undefined。
     * >
     * > ⚠️ 军团 **BOSS** 仍然走 `31201~31213`（`boss.ts`），两边不冲突。
     */
    reg.on(NProto.S18051, (ctx) => this.pushGdBoss(ctx));
    reg.on(NProto.S18052, (ctx) => this.pushGdTimes(ctx));
    reg.on(NProto.S18054, (ctx) => this.onGdSweep(ctx));
    reg.on(NProto.S18055, (ctx) => this.onGdCheer(ctx));
    reg.on(NProto.S18056, (ctx) => this.onGdMass(ctx));
    reg.on(NProto.S18057, (ctx) => this.onGdBuy(ctx));
  }

  onEnter(ctx: GameContext): void {
    /** ★ 首次进场时把军团表从库里载入（幂等） */
    loadGuilds(ctx);
    const player = ctx.session.player;
    if (!player) return;
    /** 进场时把角色所属军团信息补进 `R12011`（客户端主界面要显示军团名） */
    if (guildOf(player)) pushRoleData(ctx.session);
  }

  /* ------------------------- 查询 ------------------------- */

  /** 18000 军团详情 */
  private pushInfo(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const g = guildOf(player);
    if (!g) {
      /** 没军团时回一条空包（客户端据此显示"未加入"界面） */
      ctx.session.send(NProto.R18000, {
        guild_id: 0n,
        name: '',
        lev: 0,
        exp: 0,
        board: '',
        leader_name: '',
        leader_id: 0n,
        leader_lev: 0,
        mem_num: 0,
        max_mem_num: this.maxMember(ctx, 0),
        create_time: 0,
        post: 0,
        join_type: 0,
        join_lev: 0,
        fc: 0,
        flag_id: 0,
        banner: '',
        recruit_count: 0,
        mail_count: 0,
        rename_cost: this.renameCost(ctx),
      });
      return;
    }
    const leader = this.memberInfo(ctx, g, g.leaderId);
    ctx.session.send(NProto.R18000, {
      guild_id: BigInt(g.id),
      name: g.name,
      lev: g.lev,
      exp: g.exp,
      board: g.board,
      leader_name: leader.name,
      leader_id: BigInt(g.leaderId),
      leader_lev: leader.lev,
      mem_num: Object.keys(g.members).length,
      max_mem_num: this.maxMember(ctx, g.lev),
      create_time: g.createTime,
      /** ★ 转成客户端码（10/60/80/100）—— 否则职位显示空白，见 `postToClient` */
      post: postToClient(Number(g.members[String(player.rid)]?.post ?? 0)),
      join_type: g.joinType,
      join_lev: g.joinLev,
      fc: this.guildFc(ctx, g),
      flag_id: g.flagId,
      banner: g.banner,
      recruit_count: g.applies.length,
      mail_count: 0,
      rename_cost: this.renameCost(ctx),
    });
  }

  /**
   * 成员列表数组 —— 18001 / 18010 / 18014 三个协议的响应**都是这个结构**
   * （客户端协议表里 18010 与 18014 的字段和 18001 的 `members` 完全一致）。
   */
  private memberList(ctx: GameContext, g: GuildRecord | undefined): Record<string, unknown>[] {
    if (!g) return [];
    return Object.entries(g.members)
      .map(([rid, m]) => {
        const info = this.memberInfo(ctx, g, Number(rid));
        return {
          role_id: BigInt(Number(rid)),
          name: info.name,
          sex: info.sex,
          career: info.career,
          lev: info.lev,
          /** ★ 成员列表里的职位也要转客户端码（10/60/80/100） */
          post: postToClient(Number(m.post ?? 0)),
          enter_time: Number(m.enterTime ?? 0),
          last_login: Number(m.lastLogin ?? 0),
          /** `status`：1 = 在线（客户端会给在线成员加标记） */
          status: ctx.world.getOnline(Number(rid)) ? 1 : 0,
          value: Number(m.value ?? 0),
          daily_value: Number(m.dailyValue ?? 0),
          fc: info.fc,
          active_lev: this.activeLev(Number(m.dailyValue ?? 0)),
          looks: info.looks,
        };
      })
      /** 团长排最前，其余按职位/贡献排序 */
      .sort((a, b) => Number(b.post) - Number(a.post) || Number(b.value) - Number(a.value));
  }

  /** 18001 成员列表 */
  private pushMembers(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const g = guildOf(player);
    if (!g) {
      ctx.session.send(NProto.R18001, { members: [] });
      return;
    }
    ctx.session.send(NProto.R18001, { members: this.memberList(ctx, g) });
  }

  /** 18006 军团列表（推荐列表 = 全部军团按战力排） */
  private pushList(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const list = allGuilds()
      .map((g) => this.listEntry(ctx, g))
      .sort((a, b) => b.fc - a.fc)
      .slice(0, 50);
    const me = guildOf(player);
    ctx.session.send(NProto.R18006, {
      guild_list: list,
      my_guild_id: me ? BigInt(me.id) : 0n,
      in_apply: me ? 0 : this.myApplyId(ctx, player) > 0 ? 1 : 0,
      apply_id: BigInt(this.myApplyId(ctx, player)),
    } as Record<string, unknown>);
  }

  /** 18002 按名字搜索 */
  private onSearch(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const name = String(ctx.data.name ?? '').trim();
    const list = name
      ? allGuilds()
          .filter((g) => g.name.includes(name))
          .map((g) => this.listEntry(ctx, g))
      : [];
    ctx.session.send(NProto.R18002, { guild_list: list });
  }

  /* ------------------------- 创建 / 加入 / 退出 ------------------------- */

  /** 18003 创建军团 */
  private onCreate(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const fail = (msg: string): void => {
      ctx.session.send(NProto.R18003, { res: 0, msg });
    };
    if (guildOf(player)) return fail('已在军团中');
    const name = String(ctx.data.name ?? '').trim();
    if (name.length < 2 || name.length > 8) return fail('军团名需要 2~8 个字');
    if (findGuildByName(name)) return fail('军团名已存在');
    if (Number(ctx.data.need_lev ?? 0) > player.lev) return fail('入团等级不能高于自己等级');

    /**
     * ★★ **累计充值门槛**（用户要求：军团要充 30 元才能开）。
     *
     *   「没充过钱也能开军团」不合理 —— 开团是社交入口，需要一点门槛。
     *   判定用 `recharge` 存档的 `total_yuan`（所有充值/购买累加），
     *   与客户端在头像框处显示的充值金额**同源**。
     */
    const charged = totalChargedYuan(player);
    if (charged < GUILD_CREATE_MIN_CHARGE) {
      return fail(`创建军团需要累计充值满 ${GUILD_CREATE_MIN_CHARGE} 元（当前 ${charged} 元）`);
    }

    const cost = this.createCost(ctx);
    if (getRes(player, ResType.gold) < cost) return fail(`创建军团需要 ${cost} 元宝`);
    addRes(player, ResType.gold, -cost);

    const id = nextGuildId++;
    const now = Math.floor(Date.now() / 1000);
    const g: GuildRecord = {
      id,
      name,
      lev: 1,
      exp: 0,
      board: String(ctx.data.board ?? ''),
      banner: String(ctx.data.banner ?? ''),
      flagId: Number(ctx.data.flag_id ?? 0),
      joinType: Number(ctx.data.join_type ?? GUILD_JOIN.free),
      joinLev: Number(ctx.data.need_lev ?? 0),
      leaderId: player.rid,
      createTime: now,
      members: {
        [String(player.rid)]: {
          rid: player.rid,
          post: GUILD_POST.leader,          value: 0,
          dailyValue: 0,
          enterTime: now,
          lastLogin: now,
        },
      },
      applies: [],
      skills: {},
      logs: [{ type: 1, time: now, content: `${nameOf(player)} 创建了军团` }],
    };
    guilds.set(id, g);
    persistGuild(ctx, g);
    player.updateRole({ guild_id: id, guild_name: name, guild_job: GUILD_POST.leader });
    markSystemDirty(player, 'achieve');
    ctx.session.send(NProto.R18003, { res: 1, msg: '' });
    pushRoleData(ctx.session);
    this.pushInfo(ctx);
    ctx.world.log.info(`创建军团 rid=${player.rid} ${name}(id=${id})`);
  }

  /** 18004 申请加入 */
  private onApply(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const g = findGuild(Number(ctx.data.id ?? 0));
    if (!g) {
      ctx.session.send(NProto.R18004, { res: 0, msg: '军团不存在' });
      return;
    }
    if (guildOf(player)) {
      ctx.session.send(NProto.R18004, { res: 0, msg: '已在军团中' });
      return;
    }
    if (player.lev < g.joinLev) {
      ctx.session.send(NProto.R18004, { res: 0, msg: `需要 ${g.joinLev} 级才能加入` });
      return;
    }
    if (Object.keys(g.members).length >= this.maxMember(ctx, g.lev)) {
      ctx.session.send(NProto.R18004, { res: 0, msg: '军团人数已满' });
      return;
    }
    /** 直接加入型：立即入团；审批型：进申请列表 */
    if (g.joinType === GUILD_JOIN.free) {
      this.addMember(ctx, g, player);
      ctx.session.send(NProto.R18004, { res: 1, msg: '' });
      pushRoleData(ctx.session);
      this.pushInfo(ctx);
      return;
    }
    if (!g.applies.some((a) => a.rid === player.rid)) {
      g.applies.push({
        rid: player.rid,
        name: nameOf(player),
        lev: player.lev,
        fc: computeFightCapacity(player, ctx.world.deps.data),
        time: Math.floor(Date.now() / 1000),
      });
    }
    ctx.session.send(NProto.R18004, { res: 1, msg: '' });
    /** 通知在线团长/副会长有新的申请 */
    this.notifyGuild(ctx, g, `新的入团申请：${nameOf(player)}`);
  }

  /** 18005 同意入团（申请者在客户端点"同意"时发；这里按直接加入处理） */
  private onAgreeApply(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const g = guildOf(player);
    if (!g) {
      ctx.session.send(NProto.R18005, { res: 0, msg: '没有待处理的申请' });
      return;
    }
    if (Number(g.members[String(player.rid)]?.post ?? 0) < GUILD_POST.vice) {
      ctx.session.send(NProto.R18005, { res: 0, msg: '没有权限' });
      return;
    }
    /** 取最早的一条申请，批准入团 */
    const apply = g.applies.shift();
    if (!apply) {
      ctx.session.send(NProto.R18005, { res: 0, msg: '没有待处理的申请' });
      return;
    }
    const target = ctx.world.getOnline(apply.rid);
    if (!target?.player) {
      ctx.session.send(NProto.R18005, { res: 0, msg: '该玩家不在线' });
      return;
    }
    this.addMember(ctx, g, target.player);
    ctx.session.send(NProto.R18005, { res: 1, msg: '' });
    pushRoleData(target);
    this.pushInfo(ctx);
    this.pushMembers(ctx);
  }

  /**
   * `18014` —— **申请列表**（不是退出军团！）。
   *
   * ★★ 这是一处严重误解导致的 bug（用户反馈「每次刷新都要重新加入军团」）：
   *
   *   客户端 `sd18000Hdr`（打开军团面板）里有一句：
   *   ```js
   *   s.post = e.post, ..., 1 == this._initSend && this.send18014Msg(), this._initSend = !1
   *   ```
   *   —— **每次打开军团面板都会发 `18014`**。
   *   而 `sd18014Hdr` 读的是 `e.list[].{role_id,name,sex,career,lev,time,looks}`，
   *   并把它作为「申请列表」事件（`GuildConst.EVT14`）广播出去；
   *   `sd18015Hdr`（批准加入）成功后也会调 `send18014Msg()` 刷新这个列表。
   *
   *   我原来把它实现成了「退出军团」—— 于是**玩家每打开一次军团面板就被踢出军团**，
   *   表现为「刷新就要重新加入」。日志里那几条 `R18014 补齐了 list` 就是铁证。
   */
  private pushApplies(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const g = guildOf(player);
    if (!g) {
      ctx.session.send(NProto.R18014, { list: [] });
      return;
    }
    ctx.session.send(NProto.R18014, { list: this.applyList(ctx, g) });
  }

  /**
   * 申请列表数组。
   * 字段与 `memberList` 不同 —— 是 `{role_id,name,sex,career,lev,time,looks}`
   * （**没有** `post`/`value`/`fc`，多了申请时间 `time`）。
   */
  private applyList(ctx: GameContext, g: GuildRecord): Record<string, unknown>[] {
    return g.applies.map((a) => {
      const online = ctx.world.getOnline(a.rid)?.player;
      const info = online
        ? { sex: Number(online.row.sex ?? 1), career: Number(online.row.career ?? 0), lev: Number(online.row.lev ?? 1) }
        : { sex: 1, career: 0, lev: Number(a.lev ?? 1) };
      let looks: { key: number; val: number; str: string }[] = [];
      if (online) {
        try {
          looks = buildLooks(online).map((l) => ({ key: Number(l.key), val: Number(l.val), str: String(l.str ?? '') }));
        } catch {
          looks = [];
        }
      }
      return {
        role_id: BigInt(a.rid),
        name: a.name,
        sex: info.sex,
        career: info.career,
        lev: info.lev,
        /** 申请时间（客户端就是显示这个） */
        time: Number(a.time ?? 0),
        looks,
      };
    });
  }

  /**
   * 退出军团。
   *
   * ⚠️ 客户端**没有**独立的「退出军团」协议 —— `GuildCtrl` 里能发出去的 18xxx
   *   一共就这些（`send18000~send18053` 的子集），没有一个是退团。
   *   真正的退团按钮在军团大厅（`cp7`，团长时文案是「解散」），
   *   它走的应当是 `18017`（`{res,msg}`，无 send 方法 → 服务端主动应答型）。
   *
   * 所以这里保留实现，但**不再挂到 `18014` 上** ——
   * 由 `18017` 驱动（退出与解散共用一个协议，按是不是团长分流）。
   */
  private onQuitOrDismiss(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const g = guildOf(player);
    if (!g) {
      ctx.session.send(NProto.R18017, { res: 0, msg: '未加入军团' });
      return;
    }
    /** 团长 = 解散全团；成员 = 自己退出 */
    const isLeader = g.leaderId === player.rid;
    if (isLeader) {
      this.dismiss(ctx, g, player);
      return;
    }
    this.removeMember(ctx, g, player.rid, '退出了军团');
    player.updateRole({ guild_id: 0, guild_name: '', guild_job: 0 });
    ctx.session.send(NProto.R18017, { res: 1, msg: '' });
    pushRoleData(ctx.session);
    this.pushMembers(ctx);
  }

  /** 18017 解散军团（仅团长） */
  private onDismiss(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const g = guildOf(player);
    if (!g || g.leaderId !== player.rid) {
      ctx.session.send(NProto.R18017, { res: 0, msg: '只有团长能解散军团' });
      return;
    }
    this.dismiss(ctx, g, player);
  }

  /** 解散军团（所有在线成员一起退团 + 删库） */
  private dismiss(ctx: GameContext, g: GuildRecord, by: Player): void {
    /** 所有在线成员一起退团 */
    for (const ridStr of Object.keys(g.members)) {
      const rid = Number(ridStr);
      const s = ctx.world.getOnline(rid);
      if (s?.player) {
        s.player.updateRole({ guild_id: 0, guild_name: '', guild_job: 0 });
        pushRoleData(s);
        s.send(NProto.R18017, { res: 1, msg: '军团已解散' });
      }
    }
    dropGuild(ctx, g.id);
    by.updateRole({ guild_id: 0, guild_name: '', guild_job: 0 });
    ctx.session.send(NProto.R18017, { res: 1, msg: '' });
    ctx.world.log.info(`解散军团 rid=${by.rid} ${g.name}(id=${g.id})`);
  }

  /** 18019 军团改名（消耗元宝） */
  private onRename(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const g = guildOf(player);
    /**
     * ★ `persistGuild` 必须调（2026-10-04 扫出来的同类 bug）：军团是世界级对象，
     *   `player.markDirty('guild')` 对不落盘的写法无效 ⇒ 刷新后改动丢失。
     */
    if (g) persistGuild(ctx, g);
    if (!g || g.leaderId !== player.rid) {
      ctx.session.send(NProto.R18019, { res: 0, msg: '只有团长能改名' });
      return;
    }
    const name = String(ctx.data.name ?? '').trim();
    if (name.length < 2 || name.length > 8) {
      ctx.session.send(NProto.R18019, { res: 0, msg: '军团名需要 2~8 个字' });
      return;
    }
    if (findGuildByName(name)) {
      ctx.session.send(NProto.R18019, { res: 0, msg: '军团名已存在' });
      return;
    }
    const cost = this.renameCost(ctx);
    if (getRes(player, ResType.gold) < cost) {
      ctx.session.send(NProto.R18019, { res: 0, msg: `改名需要 ${cost} 元宝` });
      return;
    }
    addRes(player, ResType.gold, -cost);
    const old = g.name;
    g.name = name;
    for (const ridStr of Object.keys(g.members)) {
      const s = ctx.world.getOnline(Number(ridStr));
      if (s?.player) {
        s.player.updateRole({ guild_name: name });
        pushRoleData(s);
      }
    }
    ctx.session.send(NProto.R18019, { res: 1, msg: '' });
    this.notifyGuild(ctx, g, `军团更名为「${name}」（原名 ${old}）`);
  }

  /* ------------------------- 成员管理 ------------------------- */

  /** 18008 任免职位 */
  private onSetPost(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const g = guildOf(player);
    if (!g || g.leaderId !== player.rid) {
      ctx.session.send(NProto.R18008, { res: 0, msg: '只有团长能任免职位' });
      return;
    }
    const rid = Number(ctx.data.role_id ?? 0);
    const m = g.members[String(rid)];
    if (!m) {
      ctx.session.send(NProto.R18008, { res: 0, msg: '该成员不在军团中' });
      return;
    }
    const post = Math.max(0, Math.min(GUILD_POST.vice, Number(ctx.data.post ?? 0)));
    m.post = post;
    const s = ctx.world.getOnline(rid);
    if (s?.player) {
      s.player.updateRole({ guild_job: post });
      pushRoleData(s);
      s.send(NProto.R18010, { flag: 1 });
    }
    ctx.session.send(NProto.R18008, { res: 1, msg: '' });
    this.pushMembers(ctx);
    this.notifyGuild(ctx, g, `${this.memberInfo(ctx, g, rid).name} 的职位已变更`);
  }

  /** 18009 踢出成员 */
  private onKick(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const g = guildOf(player);
    if (!g) {
      ctx.session.send(NProto.R18009, { res: 0, msg: '未加入军团' });
      return;
    }
    const myPost = Number(g.members[String(player.rid)]?.post ?? 0);
    if (myPost < GUILD_POST.vice) {
      ctx.session.send(NProto.R18009, { res: 0, msg: '没有权限' });
      return;
    }
    const rid = Number(ctx.data.role_id ?? 0);
    if (rid === g.leaderId) {
      ctx.session.send(NProto.R18009, { res: 0, msg: '不能踢出团长' });
      return;
    }
    if (!g.members[String(rid)]) {
      ctx.session.send(NProto.R18009, { res: 0, msg: '该成员不在军团中' });
      return;
    }
    this.removeMember(ctx, g, rid, '被移出军团');
    const s = ctx.world.getOnline(rid);
    if (s?.player) {
      s.player.updateRole({ guild_id: 0, guild_name: '', guild_job: 0 });
      pushRoleData(s);
      s.send(NProto.R18009, { res: 1, msg: '你已被移出军团' });
      /** 客户端还要一份"已不在此军团"的成员列表用于刷新界面 */
      s.send(NProto.R18014, { list: this.memberList(ctx, g) });
    }
    ctx.session.send(NProto.R18009, { res: 1, msg: '' });
    this.pushMembers(ctx);
  }

  /** 18015 转让团长 / 处理申请（`type` 区分：1 = 转让） */
  private onTransferOrDeal(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const g = guildOf(player);
    /**
     * ★ `persistGuild` 必须调（2026-10-04 扫出来的同类 bug）：军团是世界级对象，
     *   `player.markDirty('guild')` 对不落盘的写法无效 ⇒ 刷新后改动丢失。
     */
    if (g) persistGuild(ctx, g);
    if (!g) {
      ctx.session.send(NProto.R18015, { res: 0, msg: '未加入军团', role_id: 0n, type: 0 });
      return;
    }
    const rid = Number(ctx.data.role_id ?? 0);
    const type = Number(ctx.data.type ?? 0);
    if (type === 1) {
      if (g.leaderId !== player.rid) {
        ctx.session.send(NProto.R18015, { res: 0, msg: '只有团长能转让', role_id: BigInt(rid), type });
        return;
      }
      if (!g.members[String(rid)]) {
        ctx.session.send(NProto.R18015, { res: 0, msg: '该成员不在军团中', role_id: BigInt(rid), type });
        return;
      }
      g.members[String(player.rid)]!.post = GUILD_POST.member;
      g.members[String(rid)]!.post = GUILD_POST.leader;
      g.leaderId = rid;
      for (const r of [player.rid, rid]) {
        const s = ctx.world.getOnline(r);
        if (s?.player) {
          s.player.updateRole({ guild_job: g.members[String(r)]!.post });
          pushRoleData(s);
        }
      }
      this.pushMembers(ctx);
      this.notifyGuild(ctx, g, `团长已转让给 ${this.memberInfo(ctx, g, rid).name}`);
    }
    ctx.session.send(NProto.R18015, { res: 1, msg: '', role_id: BigInt(rid), type });
  }

  /** 18012 改公告 */
  private onSetBoard(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const g = guildOf(player);
    if (!g) {
      ctx.session.send(NProto.R18012, { res: 0, msg: '未加入军团', content: '' });
      return;
    }
    if (Number(g.members[String(player.rid)]?.post ?? 0) < GUILD_POST.vice) {
      ctx.session.send(NProto.R18012, { res: 0, msg: '没有权限', content: '' });
      return;
    }
    const content = String(ctx.data.content ?? '').slice(0, 200);
    g.board = content;
    persistGuild(ctx, g);
    ctx.session.send(NProto.R18012, { res: 1, msg: '', content });
    this.notifyGuild(ctx, g, '军团公告已更新');
    this.pushInfo(ctx);
  }

  /** 18013 升级军团技能（`type` = 技能位，`lev` = 目标等级） */
  private onUpSkill(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const g = guildOf(player);
    if (!g) {
      ctx.session.send(NProto.R18013, { res: 0, msg: '未加入军团', type: 0, lev: 0 });
      return;
    }
    const type = Number(ctx.data.type ?? 0);
    const lev = Number(ctx.data.lev ?? 0);
    /**
     * ★ 当前等级要读**两种键**（`"1"` 与 `"1:1"`，见 `guildSkillPer` 的说明）：
     *   否则复合键会让这里一直以为"当前 0 级"，可以反复升级。
     */
    const cur = Math.max(
      Number(g.skills[String(type)] ?? 0) || 0,
      ...Object.entries(g.skills)
        .filter(([k]) => Number(String(k).split(':')[0]) === type)
        .map(([, v]) => Number(v ?? 0) || 0),
      0
    );
    if (lev <= cur) {
      ctx.session.send(NProto.R18013, { res: 0, msg: '等级不能低于当前等级', type, lev: cur });
      return;
    }
    /** 消耗：`guild_skill_data#2`（键是 `1000*pos + lev`） */
    /**
     * ★★ **按字段值查消耗行**（2026-10-04 修）：配置 `guild_skill_data#2` 是 240 行
     *   （**6 个技能位 × 40 级**），键格式不保证是 `1000*pos + lev` ——
     *   原来按键查不到 ⇒ `loss` 是 undefined ⇒ **一分钱不扣就升级**（免费升技能）。
     */
    const row = ctx.world.deps.data
      .records<Record<string, unknown>>('guild_skill_data', '2')
      .find((r) => Number(r.pos ?? -1) === type && Number(r.lev ?? -1) === lev);
    const loss = row?.loss;
    if (loss !== undefined && loss !== '' && !this.payGuildCost(ctx, player, loss)) {
      ctx.session.send(NProto.R18013, { res: 0, msg: '贡献或铜钱不足', type, lev: cur });
      return;
    }
    /**
     * ★★★ **升级顺序**（2026-10-04 用户最终口径）：
     *   - 同一个页签内必须**按 1→2→3→4→5→6 轮着升**：一轮把 6 格都 +1，才进下一轮
     *     （用户原话：「第一个 123456 一轮结束后，图片里的数字就变成 2，然后以此类推」）；
     *   - **4 个页签彼此独立**（`guild_skill_data#1` = 4 职业 × 6 位 = 24 行 ⇒ 4 页签 × 6 格）；
     *   - **没有次数上限**（只要有贡献 + 铜钱就能升，`addActive` 只记活跃值）。
     *
     * 页签分组：`group = floor((type - 1) / 6)`（1..6 = 页签1，7..12 = 页签2，…）。
     * 允许升的那一格 = 本页签内「等级最小」且序号最前的那一格。
     */
    const group = Math.floor((type - 1) / 6);
    const groupFirst = group * 6 + 1;
    /** 读某格的等级：兼容 `skills[type]` 与 `skills["type:xxx"]` 两种键 */
    const levelOf = (t: number): number => {
      let lv = Number(g.skills[String(t)] ?? 0) || 0;
      for (const [k, v] of Object.entries(g.skills)) {
        if (Number(String(k).split(':')[0]) === t) lv = Math.max(lv, Number(v ?? 0) || 0);
      }
      return lv;
    };
    let minLev = Number.MAX_SAFE_INTEGER;
    for (let i = 0; i < 6; i++) minLev = Math.min(minLev, levelOf(groupFirst + i));
    let nextType = groupFirst;
    for (let i = 0; i < 6; i++) {
      if (levelOf(groupFirst + i) === minLev) {
        nextType = groupFirst + i;
        break;
      }
    }
    ctx.world.log.info('军团技能升级请求 rid=' + player.rid + ' type=' + type + ' lev=' + lev +
      ' 本页签下一格=' + nextType + ' 各格等级=' + JSON.stringify([0, 1, 2, 3, 4, 5].map((i) => levelOf(groupFirst + i))));
    if (type !== nextType) {
      ctx.session.send(NProto.R18013, {
        res: 0,
        msg: '请按顺序升级（本页签下一格应升 ' + nextType + ' 号）',
        type,
        lev: cur,
      });
      return;
    }
    if (lev !== cur + 1) {
      ctx.session.send(NProto.R18013, { res: 0, msg: '每次只能升 1 级', type, lev: cur });
      return;
    }
    /** 记活跃值（上限只影响活跃奖励，不影响升级） */
    const active = addActive(ctx, g, 2, 1);
    if (!active.ok) {
      ctx.world.log.info('军团活跃：升级军团技能今日已满（升级本身不受限） rid=' + player.rid);
    }
    g.skills[String(type)] = lev;
    persistGuild(ctx, g);
    ctx.session.send(NProto.R18013, { res: 1, msg: '', type, lev });
    ctx.world.log.info(
      '军团技能升级 rid=' + player.rid + ' 位' + type + ' → ' + lev + ' 级，活跃 +' + active.value +
        '（今日 ' + active.count + '/' + active.limit + '）'
    );
    this.notifyGuild(ctx, g, `军团技能已升级（${type} → ${lev} 级）`);
    this.pushInfo(ctx);
  }

  /** 18016 军团动态 */
  private pushLogs(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const g = guildOf(player);
    if (!g) {
      ctx.session.send(NProto.R18016, { type: 0, time: 0, content: '' });
      return;
    }
    const last = g.logs[g.logs.length - 1];
    ctx.session.send(NProto.R18016, {
      type: Number(last?.type ?? 0),
      time: Number(last?.time ?? 0),
      content: g.logs.map((l) => l.content).join('\n').slice(0, 800) || (last?.content ?? ''),
    });
  }

  /* ------------------------- 军团技能树 + 捐献 ------------------------- */

  /**
   * 军团技能树（`S18030` → `R18030`）。
   *
   * 结构：**4 个职业（career 1~4）× 6 个技能位（pos 1~6）**，
   * 客户端 `sd18030Hdr` 就是按 career 1..4 / pos 1..6 双层遍历读的。
   *
   * 配置：
   *   - `guild_skill_data#1`：`{career, pos, base_attr}`  每个技能位的基础属性
   *   - `guild_skill_data#2`：`{pos, lev, need_lev, loss}`  升级消耗（键 = 1000*pos + lev）
   */
  /* ------------------------- 军团祭祀（18035 / 18036） ------------------------- */

  /**
   * `S18035 {}` → `R18035 {fate_type, fate_num, raward_list[].num}`。
   *
   * 客户端 `sd18035Hdr` 用 `fate_type` 算每档按钮的 `status`：
   * `0 → 全 0（都可点）` / `与 fate_type 相同 → 1` / `其余 → 2`；
   * 宝箱状态由客户端自己算（`fate_num >= num`）。
   */
  /**
   * 军团活跃「升级并领取」（`S18026 {}` → `R18026 {res, msg}`）。
   *
   * 规则（配置 `guild_active_data#2`）：活跃等级 N 对应第 N 档（`exp` 升序第 N 行），
   * 奖励就是该档的 `award`（例：等级1 → 贡献100 + 铜钱10000）。
   * 每个成员**每级只能领一次**，记在 `g.activeClaimed[rid]`；领完推 `R18025` 刷面板。
   */
  private onActiveAward(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const g = guildOf(player);
    const reply = (res: number, msg: string): void =>
      ctx.session.send(NProto.R18026, { res, msg });
    if (!g) return reply(0, '你还没有加入军团');
    const st = activeOf(g);
    const rows = ctx.world.deps.data
      .records<Record<string, unknown>>('guild_active_data', '2')
      .map((r) => ({ exp: Number(r.exp ?? 0), award: r.award }))
      .filter((r) => r.exp > 0)
      .sort((a, b) => a.exp - b.exp);
    let lev = 0;
    for (const r of rows) {
      if (st.week >= r.exp) lev += 1;
      else break;
    }
    g.activeClaimed = g.activeClaimed || {};
    const claimed = Number(g.activeClaimed[String(player.rid)] ?? 0) || 0;
    if (lev <= claimed) return reply(0, '暂无可领取的活跃奖励');
    const row = rows[lev - 1];
    const got = row && row.award ? grantByDesc(player, row.award) : { items: [], assets: [] };
    g.activeClaimed[String(player.rid)] = lev;
    persistGuild(ctx, g);
    if (got.items.length > 0 || got.assets.length > 0) pushGainPopup(ctx.session, got);
    reply(1, '');
    ctx.world.log.info(
      '军团活跃奖励领取 rid=' + player.rid + ' 等级 ' + claimed + ' → ' + lev +
        '（贡献/铜钱按 #2 该档 award 发放）'
    );
    this.pushActive(ctx);
  }

  /**
   * ★★★ `S18025 {}` → `R18025 {lev, exp, events[{type,count}], daily_exp, week_exp, …}`
   *
   * 「军团活跃」面板（客户端 `GuildActiveSkin`）的数据源：
   * `lev` = 活跃等级（本周活跃达到 `guild_active_data#2` 的最大 exp 门槛那一档），
   * `events` = 今日各任务已做次数（与 `#1` 的 7 条任务 id 对齐，面板显示「0/3」就是它），
   * `daily_exp` / `week_exp` = 今日 / 本周已获活跃。
   */
  private pushActive(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const g = guildOf(player);
    if (!g) {
      ctx.session.send(NProto.R18025, {
        lev: 0,
        exp: 0,
        events: [],
        daily_exp: 0,
        week_exp: 0,
      });
      return;
    }
    const st = activeOf(g);
    const data = ctx.world.deps.data;
    /** 活跃等级 = 本周活跃达到的最大 exp 门槛那一档 */
    const rows = data
      .records<Record<string, unknown>>('guild_active_data', '2')
      .map((r) => ({ exp: Number(r.exp ?? 0), lev: Number(r.lev ?? r.id ?? 0) }))
      .filter((r) => r.exp > 0)
      .sort((a, b) => a.exp - b.exp);
    let lev = 0;
    for (const r of rows) {
      if (st.week >= r.exp) lev += 1;
      else break;
    }
    ctx.session.send(NProto.R18025, {
      lev,
      exp: st.week,
      events: Object.entries(st.tasks).map(([k, v]) => ({ type: Number(k), count: Number(v) })),
      daily_exp: st.today,
      week_exp: st.week,
    });
  }

  private pushFete(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const g = guildOf(player);
    if (!g) {
      ctx.session.send(NProto.R18035, { fate_type: 0, fate_num: 0, raward_list: [] });
      return;
    }
    const st = feteOf(g);
    const chests = Object.values(
      ctx.world.deps.data.sheet('guild_fete_data', '2') as Record<string, { count?: number }>
    );
    ctx.session.send(NProto.R18035, {
      fate_type: st.type,
      fate_num: st.num,
      raward_list: chests.map((c) => ({ num: Number(c.count ?? 0) })),
    });
  }

  /**
   * `S18036 {type}` → `R18036 {res, msg}` —— **执行一次祭祀**。
   *
   * 规则（`guild_fete_data#1` + `language.json#10001`："每天只能从 3 种祭祀中选择其中 1 种"）：
   * - **一天只能祭一次**（`fete.type != 0` → 拒绝，0 点重置）
   * - 扣 `loss` → 加 `contribution`（**给玩家**）+ `guild_exp`（**给军团**）
   * - ★★★ **`fate_num` 累加 `guild_exp`**（用户 2026-10-04 确认）：
   *   面板文案「今日献祭进度：{fate_num}」，门槛 `#2` = 1000/2000/3000 ——
   *   这个进度是**军团经验**的累计，不是贡献（原来累加 `contribution` 是错的）。
   */
  private onFete(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const type = Number(ctx.data.type ?? 0);
    const fail = (msg: string): void => ctx.session.send(NProto.R18036, { res: 0, msg });
    const g = guildOf(player);
    if (!g) return fail('你还没有加入军团');

    const cfg = ctx.world.deps.data.record<Record<string, unknown>>('guild_fete_data', '1', type);
    if (!cfg) return fail('祭祀档位不存在');

    const st = feteOf(g);
    if (st.type !== 0) return fail('每天只能祭祀一次，明天0点后重置');

    /** 扣消耗：`loss` 是描述符，交给 `costByDesc` 统一处理 */
    const descs = parseDescriptors(cfg.loss);
    if (descs.length > 0 && !costByDesc(player, cfg.loss)) {
      const names: Record<string, string> = { coin: '铜钱', gold: '元宝' };
      const what = descs.map((d) => `${names[d.label] ?? d.label}${d.num}`).join('、');
      return fail(`祭祀需要 ${what}，当前不足`);
    }

    /** 给玩家：贡献（走统一入口 —— 客户端读的是钱包属性，见 `addContribution`） */
    const contribution = Number(cfg.contribution ?? 0);
    if (contribution > 0) this.addContribution(player, contribution);
    /** 给军团：经验 */
    const guildExp = Number(cfg.guild_exp ?? 0);
    if (guildExp > 0) g.exp += guildExp;

    /** ★ 军团活跃：任务 id 与祭祀档位一致（1→5、2→6、3→7；value 5/10/20、limit 1） */
    const feteTaskId = 4 + Math.max(1, Math.min(3, type));
    const actFete = addActive(ctx, g, feteTaskId, 1);
    if (actFete.ok) {
      ctx.world.log.info('军团活跃 +' + actFete.value + '（祭祀档 ' + type + '）' + ' rid=' + player.rid);
    }
    st.type = type;
    /** ★ 今日献祭进度 = 累加**军团经验**（不是 contribution，用户确认） */
    st.num += guildExp;
    /**
     * ★★★ **必须 `persistGuild`**（2026-10-04 修「祭祀每次刷新都会更新」）：
     *   军团是**世界级对象**（所有成员共享），`player.markDirty('guild')` 对它无效；
     *   不落盘 ⇒ 刷新/重登从 DB 读回旧值 ⇒ 祭祀状态又被重置。
     */
    persistGuild(ctx, g);
    player.markDirty('guild');
    markSystemDirty(player, 'guild');

    ctx.session.send(NProto.R18036, { res: 1, msg: '' });
    this.pushFete(ctx);
    pushRoleData(ctx.session);
    ctx.world.log.info(
      `军团祭祀 rid=${player.rid} 军团${g.id} type=${type} → 贡献+${contribution} 军团经验+${guildExp}，今日进度(经验)=${st.num}`
    );
  }

  /**
   * 2026-10-02 补：军团技能的查询/捐献（`18030`/`18031`/`18032`）就在下面。
   */
  private pushSkills(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const g = guildOf(player);
    const list: { career: number; pos_lev_list: { pos: number; lev: number }[] }[] = [];
    for (let career = 1; career <= 4; career++) {
      const posLev: { pos: number; lev: number }[] = [];
      for (let pos = 1; pos <= 6; pos++) posLev.push({ pos, lev: this.skillLev(g, career, pos) });
      list.push({ career, pos_lev_list: posLev });
    }
    ctx.session.send(NProto.R18030, { list, reset_count: Math.max(0, SKILL_RESET_MAX - Number(g?.skillReset ?? 0)) });
  }

  /**
   * 军团捐献（`S18031` / `S18032 { career }`）。
   *
   * - **18031 普通捐献**：花铜钱 → 贡献 + 军团经验
   * - **18032 高级捐献**：花元宝 → 更多贡献 + 更多军团经验
   *
   * 捐献会给**该职业的技能树第 1 位**加一级。
   */
  /**
   * 军团技能**升级**（`S18031 {career}` → `R18031 {res, msg}`）。
   *
   * 规则（2026-10-04 与用户逐条对齐后的最终版）：
   *   1. **同一页签内按 1→2→3→4→5→6 轮着升** —— 永远升「等级最小的那一格」（顺序取第一个），
   *      一轮六格都 +1 后，面板数字自然 +1（用户原话「第一个 123456 一轮结束后数字变成 2」）；
   *   2. **页签（career 1..4 = 输出/控制/肉盾/辅助）彼此独立**；
   *   3. **没有任何次数上限**，只要铜钱 + 军团贡献够就能升；
   *   4. 单格上限 `SKILL_MAX_LEV`（40，见 `guild_skill_data#2` 的 40 级）。
   */
  private onSkillUp(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const reply = (res: number, msg: string): void =>
      ctx.session.send(NProto.R18031, { res, msg });
    const g = guildOf(player);
    if (!g) return reply(0, '你还没有加入军团');
    const career = Number(ctx.data.career ?? 0);
    if (career < 1 || career > 4) return reply(0, '页签不存在');
    /** ① 找本页签「等级最小且顺序最前」的那一格 */
    let nextPos = 1;
    let minLev = Number.MAX_SAFE_INTEGER;
    for (let pos = 1; pos <= 6; pos++) {
      const lv = this.skillLev(g, career, pos);
      if (lv < minLev) {
        minLev = lv;
        nextPos = pos;
      }
    }
    const newLev = minLev + 1;
    if (newLev > SKILL_MAX_LEV) return reply(0, '该页签已满级');
    /** ② 消耗：`guild_skill_data#2` 的 `{pos, lev}` 行（240 行 = 6 格 × 40 级） */
    const row = ctx.world.deps.data
      .records<Record<string, unknown>>('guild_skill_data', '2')
      .find((r) => Number(r.pos ?? -1) === nextPos && Number(r.lev ?? -1) === newLev);
    const loss = row?.loss;
    if (loss !== undefined && loss !== '' && !this.payGuildCost(ctx, player, loss)) {
      return reply(0, '铜钱或军团贡献不足');
    }
    /** ③ 落盘 + 活跃（`guild_active_data#1[2]` 的 limit 只影响活跃奖励，不拦升级） */
    g.skills[career + ':' + nextPos] = newLev;
    const active = addActive(ctx, g, 2, 1);
    persistGuild(ctx, g);
    ctx.world.log.info('军团技能升级 rid=' + player.rid + ' 页签' + career + ' 第' + nextPos +
      ' 格 → ' + newLev + ' 级' + (active.ok ? '（活跃 +' + active.value + '）' : '（活跃今日已满）'));
    reply(1, '');
    this.pushSkills(ctx);
  }

  /**
   * 军团技能**重置**（`S18032 {career}` → `R18032 {res, msg}`）。
   *
   * 客户端 52012 行：确认后发 18032 并 `onHide()`（关闭面板）⇒ 语义是「重置该页签」。
   * 做法：把这 6 格清零，并按每一格**累计消耗**（`guild_skill_data#2` 的 lev=1..当前级）返还资源；
   * 重置次数 +1（上限 `SKILL_RESET_MAX`，`R18030.reset_count` 下发剩余次数）。
   */
  private onSkillReset(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const reply = (res: number, msg: string): void =>
      ctx.session.send(NProto.R18032, { res, msg });
    const g = guildOf(player);
    if (!g) return reply(0, '你还没有加入军团');
    const career = Number(ctx.data.career ?? 0);
    if (career < 1 || career > 4) return reply(0, '页签不存在');
    const used = Number(g.skillReset ?? 0);
    if (used >= SKILL_RESET_MAX) return reply(0, '重置次数已用完');
    const rows = ctx.world.deps.data.records<Record<string, unknown>>('guild_skill_data', '2');
    let coin = 0;
    let contrib = 0;
    let any = false;
    for (let pos = 1; pos <= 6; pos++) {
      const lv = this.skillLev(g, career, pos);
      if (lv <= 0) continue;
      any = true;
      for (let l = 1; l <= lv; l++) {
        const r = rows.find((x) => Number(x.pos ?? -1) === pos && Number(x.lev ?? -1) === l);
        const loss = (r?.loss ?? {}) as Record<string, { label?: unknown; num?: unknown }>;
        for (const v of Object.values(loss)) {
          const label = String(v?.label ?? '');
          const num = Number(v?.num ?? 0) || 0;
          if (label === 'coin') coin += num;
          else if (label === 'contribution') contrib += num;
        }
      }
      delete g.skills[career + ':' + pos];
    }
    if (!any) return reply(0, '该页签还没有升级过');
    g.skillReset = used + 1;
    persistGuild(ctx, g);
    /** 返还（走统一发放入口：贡献进钱包、铜钱进资源） */
    if (coin > 0) addRes(player, ResType.coin, coin);
    if (contrib > 0) this.addContribution(player, contrib);
    const got = { items: [], assets: [] as { type: string; label: string; num: number }[] };
    if (coin > 0) got.assets.push({ type: 'gain', label: 'coin', num: coin });
    if (contrib > 0) got.assets.push({ type: 'gain', label: 'contribution', num: contrib });
    if (got.assets.length > 0) pushGainPopup(ctx.session, got);
    pushRoleData(ctx.session);
    reply(1, '');
    this.pushSkills(ctx);
    ctx.world.log.info('军团技能重置 rid=' + player.rid + ' 页签' + career + ' 返还 铜钱' + coin + ' 贡献' + contrib);
  }
  /** 给军团加经验，够则升级（返回是否升级） */
  private addGuildExp(ctx: GameContext, g: GuildRecord, exp: number): boolean {
    g.exp = Number(g.exp ?? 0) + exp;
    const rows = ctx.world.deps.data
      .records<Record<string, unknown>>('guild_data', '4')
      .map((r) => Number(r.exp ?? 0))
      .sort((a, b) => a - b);
    let lev = g.lev;
    while (lev < rows.length && g.exp >= rows[lev]) lev++;
    const up = lev > g.lev;
    g.lev = lev;
    return up;
  }

  /** 读某职业技能位等级（存档键 career:pos） */
  private skillLev(g: GuildRecord | undefined, career: number, pos: number): number {
    if (!g) return 0;
    return Math.max(0, Number(g.skills?.[career + ':' + pos] ?? 0));
  }
  /* ------------------------- 军团副本（18040~18046） ------------------------- */

  /**
   * ★★★ **军团「援助 / 求援」状态**（`S18040` → `R18040`）—— 面板是 `GdHpUi`
   * （「我的求助 / 军团援助 / 援助记录」，三个 tab）。
   *
   * ## ⚠️ 字段语义（用户截图 + 客户端代码 + `guild_data#cfg` 三方核对后才定的）
   *
   * | 字段 | 真实含义 | 依据 |
   * |---|---|---|
   * | `count` | **已用免费援助次数**（不是剩余！）| `51618`：`t.max_count > t.count ? 显示 "免费援助次数：(max-count)/max" : 显示元宝次数` ⇒ `max-count` 才是剩余 |
   * | `max_count` | 免费援助上限（cfg「每天免费援助次数」= 7）| 同上 |
   * | `vip_count` / `max_vip_count` | 收费援助 已用 / 上限（cfg「收费援助次数」= 10，单价 10 元宝）| `10033`「元宝援助次数：」 |
   * | `my_list[]` | **我的 2 个求援位**（`pos` 1~2、`base_id` = 求援物品 id、`be_count` 已收到援助、`max_count` = cfg「求援位被援助次数」= 5、`reward_count` 已领取）| `51629-51651` 按 `pos==r+1, r<2` 渲染；`GdHpRdr` 显示 `propVo.name` |
   * | `list[]` | 全团所有求援位（「军团援助」tab 里给别人援助用）| `GdHpRdr.btnClick` → `send18042Msg(id, pos)` |
   *
   * 旧实现把 `count` 发成"剩余"、把上限发成 3（副本挑战次数），
   * 于是面板显示「免费援助次数 0/3」「收到援助 0/3」—— 与配置和官服都不一致。
   */
  private pushGdInfo(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const cfg = this.aidCfg(ctx);
    const g = guildOf(player);
    const st = this.gdState(ctx, g);
    if (!g || !st) {
      ctx.session.send(NProto.R18040, {
        count: 0, max_count: cfg.freePerDay, vip_count: 0, max_vip_count: cfg.paidPerDay,
        is_final_reward: 0, my_list: [], list: [],
      });
      return;
    }
    const myDeploy = st.deploy[String(player.rid)] ?? [];
    const budget = this.gdAidBudget(ctx, player, st);
    const list: Record<string, unknown>[] = [];
    for (const [ridStr, arr] of Object.entries(st.deploy)) {
      if (Number(ridStr) === player.rid || !g.members[ridStr]) continue;
      const info = this.memberInfo(ctx, g, Number(ridStr));
      for (const d of arr) {
        if (d.beCount >= d.maxCount) continue;
        list.push({
          id: BigInt(Number(ridStr)),
          name: info.name,
          pos: d.pos,
          base_id: d.base_id,
          be_count: d.beCount,
          max_count: d.maxCount,
        });
      }
    }
    ctx.session.send(NProto.R18040, {
      /** ★ 已用（客户端自己算 `max_count - count` = 剩余） */
      count: budget.used,
      max_count: cfg.freePerDay,
      vip_count: budget.paid,
      max_vip_count: cfg.paidPerDay,
      is_final_reward: budget.finalReward,
      my_list: myDeploy.map((d) => ({
        pos: d.pos, base_id: d.base_id, be_count: d.beCount, max_count: d.maxCount, reward_count: d.rewardCount,
      })),
      list,
    });
  }

  /**
   * ★★ **设置求援位**（`S18041 {pos, base_id}`）。
   *
   * 客户端 `GdHpUi` 里点求援位的「+」→ `openGuildHelpSelectUi(pos, my_list)` → 选一个物品 →
   * `S18041 {pos, base_id}`。所以：
   * - `pos` ∈ **1~求援位个数(2)**（cfg「求援位个数」）
   * - `base_id` 必须是 **求援物品列表** 里的（cfg `[100030,100040,100050,100060]` = 5★魏/蜀/吴/群碎片）
   * - 每个位最多被援助 **5** 次（cfg「求援位被援助次数」）
   */
  private onGdDeploy(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const cfg = this.aidCfg(ctx);
    const g = guildOf(player);
    const st = this.gdState(ctx, g);
    if (!g || !st) {
      ctx.session.send(NProto.R18041, { res: 0, msg: '未加入军团', pos: 0, base_id: 0 });
      return;
    }
    const pos = Number(ctx.data.pos ?? 0);
    const baseId = Number(ctx.data.base_id ?? 0);
    if (!Number.isInteger(pos) || pos < 1 || pos > cfg.slots) {
      ctx.session.send(NProto.R18041, { res: 0, msg: `求援位只有 ${cfg.slots} 个`, pos, base_id: baseId });
      return;
    }
    if (cfg.items.length > 0 && !cfg.items.includes(baseId)) {
      ctx.session.send(NProto.R18041, { res: 0, msg: '该物品不能求援', pos, base_id: baseId });
      return;
    }
    const arr = st.deploy[String(player.rid)] ?? [];
    const hit = arr.find((d) => d.pos === pos);
    if (hit) {
      ctx.session.send(NProto.R18041, { res: 0, msg: '今日该位置已经发起求援', pos, base_id: baseId }); return;
    }
    if (arr.some(d => d.base_id === baseId)) {
      ctx.session.send(NProto.R18041, { res: 0, msg: '两个位置不能求援相同碎片', pos, base_id: baseId }); return;
    }
    try { this.commitGuildMutation(ctx, player, g, () => {
      st.deploy[String(player.rid)] ??= [];
      st.deploy[String(player.rid)].push({ pos, base_id: baseId, beCount: 0, maxCount: cfg.maxBe, rewardCount: 0 });
    }); } catch (error) {
      ctx.world.log.error(`军团求援保存失败 rid=${player.rid}: ${String(error)}`);
      ctx.session.send(NProto.R18041, { res: 0, msg: '保存失败，请重试', pos, base_id: baseId }); return;
    }
    ctx.session.send(NProto.R18041, { res: 1, msg: '', pos, base_id: baseId });
    this.pushGdInfo(ctx);
  }

  /**
   * ★★★ **援助别人**（`S18042 {id, pos}`）—— `id` = 求助者的 rid，`pos` = 他的求援位。
   *
   * 客户端 `GdHpRdr.btnClick`（「军团援助」tab 的每一行）→ `send18042Msg(data.id, data.pos)`。
   *
   * 数值全部来自 `guild_data#cfg`：
   * - 每天**免费援助 7 次**；用完转**收费援助 10 次、每次 10 元宝**
   * - 援助成功**援助者**得 **+30 军团贡献**
   * - 每个求援位最多被援助 **5** 次
   *
   * ⚠️ 原来这里被实现成"借将并复制到我自己的位置"（`GD_BE_MAX = 3` 也是拍脑袋的），
   * 与「援助」的真实语义不符 —— 现在只给**对方**加被援助次数 + 给自己加贡献，不动自己的求援位。
   */
  private onGdBorrow(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const cfg = this.aidCfg(ctx);
    const g = guildOf(player);
    const st = this.gdState(ctx, g);
    const id = Number(ctx.data.id ?? 0);
    const pos = Number(ctx.data.pos ?? 0);
    const reply = (res: number, msg: string, beCount = 0): void => {
      ctx.session.send(NProto.R18042, { res, msg, id: Number.isSafeInteger(id) && id > 0 ? BigInt(id) : 0n, pos: Number.isInteger(pos) ? pos : 0, be_count: beCount });
    };
    if (!g || !st) return reply(0, '未加入军团');
    if (!Number.isSafeInteger(id) || id <= 0 || !Number.isInteger(pos) || pos < 1 || pos > cfg.slots) return reply(0, '求援参数无效');
    if (id === player.rid) return reply(0, '不能援助自己');
    if (!g.members[String(id)]) return reply(0, '该玩家已不在军团中');
    const arr = st.deploy[String(id)] ?? [];
    const src = arr.find((d) => d.pos === pos);
    if (!src) return reply(0, '该求援位不存在');
    if (src.beCount >= src.maxCount) return reply(0, '该求援位已被援助满', src.beCount);
    /** 援助次数：免费优先，用完走收费（每次 `aidPaidCost` 元宝） */
    const budget = this.gdAidBudget(ctx, player, st);
    const free = budget.used < cfg.freePerDay; const cost = free ? 0 : cfg.paidCost;
    if (!free && budget.paid >= cfg.paidPerDay) return reply(0, '今日援助次数已用完');
    if (cost > 0 && getRes(player, ResType.gold) < cost) return reply(0, `援助次数已用完，继续援助需要 ${cost} 元宝`);
    try { this.commitGuildMutation(ctx, player, g, () => {
      if (cost > 0) addRes(player, ResType.gold, -cost);
      if (free) budget.used++; else budget.paid++;
      player.markDirty('guildAid'); src.beCount++;
      this.addContribution(player, cfg.contribution);
      dailyTaskProgress(player, DAILY_TASK.guildHelp, 1);
    }); } catch (error) {
      ctx.world.log.error(`军团援助保存失败 rid=${player.rid}: ${String(error)}`);
      return reply(0, '保存失败，请重试');
    }
    /** ★ 回包带上最新的 `be_count`（schema 有它，客户端虽然只读 res/msg，但别发 0 误导） */
    reply(1, '', src.beCount);
    this.pushGdInfo(ctx);
    pushRoleData(ctx.session);
    ctx.world.log.info(
      `军团援助 rid=${player.rid} → ${id} 位${pos} 已援助 ${src.beCount}/${src.maxCount}` +
        `（贡献+${cfg.contribution}${cost > 0 ? `，元宝-${cost}` : '，免费'}）`
    );
  }

  /**
   * ★★★ **领取求援奖励**（`S18043 {pos}`）。
   *
   * 客户端 `GdHpUi` 里求援位的按钮**只在 `be_count > reward_count` 时可点**
   * （`51651`：`staLab2.text = "可领取:" + (be_count - reward_count)`，其它情况 `m.enabled = !1`），
   * 点击 → `send18043Msg(pos)`；`sd18043Hdr` 还会 `showErrorMsg(e.msg)`
   * ⇒ **成功时 `msg` 必须非空**（否则弹一个空提示框）。
   *
   * 发奖：`(be_count - reward_count)` 个**该位求援的物品**（5★碎片），然后 `reward_count = be_count`。
   */
  private onGdClaim(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const g = guildOf(player);
    const st = this.gdState(ctx, g);
    const pos = Number(ctx.data.pos ?? 0);
    const fail = (msg: string): void => ctx.session.send(NProto.R18043, { res: 0, msg, pos });
    if (!g || !st) return fail('未加入军团');
    const arr = st.deploy[String(player.rid)] ?? [];
    const slot = arr.find((d) => d.pos === pos);
    if (!slot) return fail('该求援位不存在');
    const pending = slot.beCount - slot.rewardCount;
    if (pending <= 0) return fail('还没有可领取的援助');
    const num = pending;
    try { this.commitGuildMutation(ctx, player, g, () => {
      slot.rewardCount = slot.beCount;
      grantByDesc(player, { 0: { type: 'gain', label: 'item', base_id: slot.base_id, bind: 1, num } });
    }); } catch (error) {
      ctx.world.log.error(`军团求援领奖失败 rid=${player.rid}: ${String(error)}`);
      return fail('保存失败，请重试');
    }
    ctx.session.send(NProto.R18043, { res: 1, msg: `领取成功，${itemName(ctx, slot.base_id)} ×${num}`, pos });
    this.pushGdInfo(ctx);
    pushRoleData(ctx.session);
  }

  /** 领**求援最终奖励**（`S18044 {}`）—— 两个求援位都满了才给（cfg「求援最终奖励」） */
  private onGdFinalReward(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const cfg = this.aidCfg(ctx);
    const g = guildOf(player);
    const st = this.gdState(ctx, g);
    if (!g || !st) {
      ctx.session.send(NProto.R18044, { res: 0, msg: '未加入军团' });
      return;
    }
    const budget = this.gdAidBudget(ctx, player, st);
    if (budget.finalReward) {
      ctx.session.send(NProto.R18044, { res: 0, msg: '奖励已领取' });
      return;
    }
    /**
     * ★ 客户端「求援奖励」宝箱的条件：`compNum == 2`（两个位的 `reward_count == maxBcount`）——
     *   见 `sd18040Hdr`（51156）与 `GdHpUi.btnClick` 的 `cp4` 分支。
     */
    const mine = st.deploy[String(player.rid)] ?? [];
    const full = mine.filter((d) => d.maxCount > 0 && d.rewardCount >= d.maxCount).length;
    if (full < cfg.slots) {
      ctx.session.send(NProto.R18044, { res: 0, msg: `两个求援位都满了才能领取（当前 ${full}/${cfg.slots}）` });
      return;
    }
    /** 发 cfg 的「求援最终奖励」：`[{4,1,50000},{9,1,200}]` → `{type:'gain',label:'item',base_id,num}` */
    const desc = awardFromPairs(cfg.finalAward);
    try { this.commitGuildMutation(ctx, player, g, () => {
      budget.finalReward = 1; player.markDirty('guildAid');
      if (desc) { const granted = grantByDesc(player, desc); player.afterCommit(() => pushGainPopup(ctx.session, granted)); }
    }); } catch (error) {
      ctx.world.log.error(`军团求援宝箱保存失败 rid=${player.rid}: ${String(error)}`);
      ctx.session.send(NProto.R18044, { res: 0, msg: '保存失败，请重试' }); return;
    }
    ctx.session.send(NProto.R18044, { res: 1, msg: '' });
    this.pushGdInfo(ctx);
    pushRoleData(ctx.session);
  }

  /**
   * 挑战军团副本（`S18053 {id}`）—— 返回本次伤害 `hurt`。
   *
   * 伤害取真实战报中的敌方净损血，封顶当前章剩余血量：
   *   - 参与者按 `hurt_award`（贡献 + 铜钱）
   *   - 击杀者额外拿 `kill_award` + `kill_guild_exp`
   */
  private onGdFight(ctx: GameContext, chapter?: number): void {
    const player = ctx.session.player;
    if (!player) return;
    const g = guildOf(player);
    const st = this.gdState(ctx, g);
    if (!g || !st) {
      ctx.session.send(NProto.R18053, { res: 0, msg: '未加入军团', hurt: 0n });
      return;
    }
    if (chapter !== undefined && chapter !== st.chapter) {
      ctx.session.send(NProto.R18053, { res: 0, msg: '只能挑战当前章节', hurt: 0n });
      return;
    }
    /**
     * ★ 次数上限 = 基础次数 + **今日已购次数**（`R18052.max_count` 同口径；
     *   客户端 `dgnChallenge` 判的就是 `max_count - fight_count > 0`）。
     */
    const budget = this.gdBudget(ctx, player, st);
    if (budget.used >= GD_TIMES_PER_DAY + budget.buy) {
      ctx.session.send(NProto.R18053, { res: 0, msg: '今日挑战次数已用完', hurt: 0n });
      return;
    }
    // 军团挑战使用原生独立sign4。18041是材料求援，不能当作布阵；
    // 显式清空的副本阵容也不能偷偷回退到主阵容。
    const positions = getFormationFor(player, GD_EMBATTLE_SIGN);
    if (!Object.keys(positions).length) {
      ctx.session.send(NProto.R18053, { res: 0, msg: '请先布阵', hurt: 0n });
      return;
    }
    /**
     * ★★★ **必须推战报**（2026-10-04 修「挑战不进战斗却浪费次数」）：
     *   敌人 = `guild_dungeon_data#1[当前章节].unit_id` → `unit_data.hero` 6 人，与普通副本同一套。
     */
    const chapterRow = ctx.world.deps.data
      .records<Record<string, unknown>>('guild_dungeon_data', '1')
      .find((r) => Number(r.id ?? 0) === Number(st.chapter ?? 1));
    const unitId = Number(chapterRow?.unit_id ?? 0);
    const configuredFoes = unitId > 0 ? this.gdFoes(ctx, st.chapter) : [];
    let record: ReturnType<typeof makeBattleRecord> | undefined;
    if (configuredFoes.length) {
      try {
        // All current guild unit rows contain a single boss. Carry the shared
        // remaining HP into the actual actor, rather than fighting a fresh full
        // boss whose HP is unrelated to the panel. No player-dependent scaling.
        const need = configuredFoes.reduce((sum, u) => sum + u.hp_max, 0);
        let spent = Math.min(need, Math.max(0, st.hurt));
        for (const u of configuredFoes) { const loss = Math.min(u.hp_max, spent); u.hp = u.hp_max - loss; spent -= loss; }
        record = makeBattleRecord(ctx, player, {
          type: ROUND_FIGHT_TYPE_GUILD,
          formationSign: GD_EMBATTLE_SIGN,
          sceneId: 101,
          ourBuff: { atkPct: Math.min(GD_GW_MAX, Number(st.gwCount ?? 0)) * 2 },
          stageId: Number(st.chapter ?? 1),
          foeUnits: configuredFoes,
          foeName: unitName(ctx.world.deps.data, unitId) || '军团敌军',
        });
      } catch (e) {
        ctx.world.log.warn(`军团副本战报生成失败 rid=${player.rid} unit=${unitId}: ${String(e)}`);
      }
    }
    if (!record || !record.role_list[0]?.hero_list?.length || !record.role_list[1]?.hero_list?.length) {
      ctx.session.send(NProto.R18053, { res: 0, msg: '战斗数据不可用，请重新布阵', hurt: 0n });
      return;
    }
    const raw = record.role_list[1].hero_list.reduce((sum, u) =>
      sum + Math.max(0, Number(u.hp) - Number(record.foe_hp_left?.[String(u.id)] ?? u.hp)), 0);
    let hurt: number;
    try { hurt = this.commitGdDamage(ctx, player, g, st, raw, false, true); }
    catch (error) {
      ctx.world.log.error(`军团副本结算失败 rid=${player.rid}: ${String(error)}`);
      ctx.session.send(NProto.R18053, { res: 0, msg: '结算保存失败，请重试', hurt: 0n }); return;
    }
    ctx.session.send(NProto.R18053, { res: 1, msg: '', hurt: BigInt(hurt) });
    ctx.session.send(NProto.R14002, record as unknown as Record<string, unknown>);
    pushRoleData(ctx.session);
    /** ★ 面板血条/伤害排行/次数都要跟着变（客户端只在开面板时拉，必须主动推） */
    this.pushGdBoss(ctx);
    this.pushGdTimes(ctx);
    /** ★ 军团活跃：任务 3「挑战军团副本」（value 5 / limit 3） */
  }

  /** 军团副本进度（`S18050` → `R18050 {cur_id, list[{id,is_fin}]}`） */
  private pushGdProgress(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const g = guildOf(player);
    const st = this.gdState(ctx, g);
    const cur = st?.chapter ?? 1;
    const list: { id: number; is_fin: number }[] = [];
    for (let i = 1; i <= GD_CHAPTER_MAX; i++) {
      list.push({ id: i, is_fin: i < cur ? 1 : i === cur && Number(st?.hurt ?? 0) >= this.gdNeedHurt(ctx, i) ? 1 : 0 });
    }
    ctx.session.send(NProto.R18050, { cur_id: cur, list });
  }

  /* ---------- 军团副本：面板数据（18051/18052）+ 操作（18054~18057） ---------- */

  /**
   * ★★★ `S18051 {id}` → `R18051 {id, hp, hp_max, is_fin, rank_list[]}`。
   *
   * ## 这是「军团副本」面板的血条与伤害排行（**不是**军团 BOSS）
   *
   * 客户端 `GdDgnUi.updateSelectItem`（`main.beautified.js:51187`）在**选中章节**时发它，
   * `sd18051Hdr`（51229）读 `hp/hp_max` 画百分比：
   * ```js
   * r.maximum = e.hp_max.dataNum;
   * r.labelDisplay.text = Math.ceil(e.hp.dataNum / e.hp_max.dataNum * 100) + "%";
   * ```
   * ⇒ **`hp_max` 绝不能是 0 / 缺失**（0 除 → 面板直接显示 `NaN%`，就是用户报的那条）。
   * 这里用 `gdNeedHurt()`（= 500000 + (章-1)×250000，恒 ≥ 500000）当 `hp_max`，
   * `hp` = 剩余伤害（满血 = `hp_max`）。
   *
   * `rank_list` = 本章各成员累计伤害排行（`st.hurtBy`），击杀后清零（新一章从 0 开始）。
   */
  private pushGdBoss(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const g = guildOf(player);
    const st = this.gdState(ctx, g);
    const raw = Number(ctx.data.id ?? 0);
    const chapter = raw >= 1 && raw <= GD_CHAPTER_MAX ? raw : Number(st?.chapter ?? 1);
    const need = this.gdNeedHurt(ctx, chapter);
    if (!g || !st) {
      /** 没军团也给一份"满血"的数据，别让客户端拿到 hp_max=0（NaN%） */
      ctx.session.send(NProto.R18051, { id: chapter, hp: BigInt(need), hp_max: BigInt(need), is_fin: 0, rank_list: [] });
      return;
    }
    const isFin = chapter < st.chapter || (chapter === st.chapter && Number(st.hurt ?? 0) >= need) ? 1 : 0;
    const hp = chapter === st.chapter ? Math.max(0, need - Number(st.hurt ?? 0)) : isFin ? 0 : need;
    const rank_list = Object.entries(st.hurtBy ?? {})
      .map(([ridStr, hurt]) => ({ rid: Number(ridStr), hurt: Number(hurt) || 0 }))
      .filter((x) => x.hurt > 0)
      .sort((a, b) => b.hurt - a.hurt)
      .map((x) => {
        const info = this.memberInfo(ctx, g, x.rid);
        return {
          role_id: BigInt(x.rid),
          role_name: info.name,
          role_lev: info.lev,
          role_vip: info.vip,
          total_hurt: BigInt(x.hurt),
          role_looks: info.looks,
        };
      });
    ctx.session.send(NProto.R18051, {
      id: chapter,
      hp: BigInt(hp),
      hp_max: BigInt(need),
      is_fin: isFin,
      rank_list,
    });
  }

  /**
   * ★★★ `S18052 {}` → `R18052 {fight_count, buy_count, max_count, next_mass_time, gw_count, gw_end_time, max_hurt}`。
   *
   * `GdDgnUi.onShow`（51199）一打开面板就发它，`sd18052Hdr`（51255）把结果存进 `_gdRoleInfo`，
   * 而 `GdDgnUi.btnClick`（51201）**第一句就是 `if (e) { … }`** ——
   * **没有 `R18052` ⇒ 挑战/扫荡/购买/集结/鼓舞全部点不动**（用户报的"面板没反应"）。
   *
   * 字段口径（全部来自客户端代码 + `language.json`）：
   * | 字段 | 含义 | 依据 |
   * |---|---|---|
   * | `fight_count` | 今日**已用**次数 | `max_count - fight_count > 0` 才让挑战/扫荡（51258、51276） |
   * | `max_count` | 次数上限（含购买的） | 同上 |
   * | `buy_count` | 今日已购次数 | `10015` 文案 `4 - buy_count` ⇒ 上限 4 |
   * | `max_hurt` | **我上次挑战的伤害** | `max_hurt.dataNum > 0` 才允许扫荡（51252）；`10005` "按照上次挑战的伤害扫荡" |
   * | `gw_count` | 鼓舞次数 | `10018` 显示 `2 × gw_count`%，上限 10（= 20%，见 `10002` 第 5 条） |
   * | `gw_end_time` | 鼓舞到期时间 | `10018` "（[1]后失效）" |
   * | `next_mass_time` | 下次可集结时间 | `10019` "[0]后可集结"；`10011` 冷却 1 小时 |
   */
  private pushGdTimes(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const g = guildOf(player);
    const st = this.gdState(ctx, g);
    const budget = st ? this.gdBudget(ctx, player, st) : { used: 0, buy: 0 };
    const used = budget.used;
    const buy = budget.buy;
    const maxHurt = Number(st?.bestHurt?.[String(player.rid)] ?? 0);
    ctx.session.send(NProto.R18052, {
      fight_count: used,
      buy_count: buy,
      max_count: GD_TIMES_PER_DAY + buy,
      next_mass_time: Number(st?.nextMassTime ?? 0),
      gw_count: Number(st?.gwCount ?? 0),
      gw_end_time: Number(st?.gwEndTime ?? 0),
      max_hurt: BigInt(Math.max(0, maxHurt)),
    });
  }

  /**
   * ★★ `S18054 {id}` → `R18054 {res, msg}` —— **扫荡**（不是"领进度奖励"，2026-10-04 纠正）。
   *
   * 证据：客户端 `dgnSweep`（51651）与 `sd18057Hdr`（51294）都调 `send18054Msg(id)`，
   * 文案 `10005`「确定按照上次挑战的伤害 [0] 扫荡一次吗？」
   * / `10007`「挑战次数不足，是否花费 [0] 元宝购买 1 点并扫荡？」
   * / `10002` 第 4 条「扫荡会继承上一次挑战的伤害量进行结算，**扫荡同样消耗 1 次挑战次数**」。
   *
   * ⚠️ **原实现（把 18054 当"领 `#2` 排名奖励"）是错的**：客户端一进面板/一买次数就会发它，
   * 于是玩家**白拿一份排名奖励**且进度不动。现在改成真正的扫荡：
   * 用 `bestHurt`（上次挑战伤害）结算、消耗 1 次、正常走击杀/进章/掉落。
   */
  private onGdSweep(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const g = guildOf(player);
    const st = this.gdState(ctx, g);
    if (!g || !st) {
      ctx.session.send(NProto.R18054, { res: 0, msg: '未加入军团' });
      return;
    }
    const maxHurt = Number(st.bestHurt?.[String(player.rid)] ?? 0);
    if (maxHurt <= 0) {
      ctx.session.send(NProto.R18054, { res: 0, msg: '还没有挑战记录，无法扫荡' });
      return;
    }
    const budget = this.gdBudget(ctx, player, st);
    if (budget.used >= GD_TIMES_PER_DAY + budget.buy) {
      ctx.session.send(NProto.R18054, { res: 0, msg: '今日挑战次数已用完' });
      return;
    }
    const id = Number(ctx.data.id ?? 0);
    if (!Number.isInteger(id) || id < 0 || id > GD_CHAPTER_MAX) {
      ctx.session.send(NProto.R18054, { res: 0, msg: '章节参数无效' }); return;
    }
    const chapter = id === 0 ? st.chapter : id;
    if (chapter !== st.chapter) {
      ctx.session.send(NProto.R18054, { res: 0, msg: '只能扫荡当前章节' });
      return;
    }
    try { this.commitGdDamage(ctx, player, g, st, maxHurt, false); }
    catch (error) {
      ctx.world.log.error(`军团副本扫荡失败 rid=${player.rid}: ${String(error)}`);
      ctx.session.send(NProto.R18054, { res: 0, msg: '结算保存失败，请重试' }); return;
    }
    this.pushGdTimes(ctx);
    this.pushGdProgress(ctx);
    /** 扫荡结果也要让客户端刷新血条/排行 */
    this.pushGdBoss(ctx);
    ctx.session.send(NProto.R18054, { res: 1, msg: '' });
  }

  /**
   * ★★ `S18055 {}` → `R18055 {res, msg}` —— **鼓舞**。
   *
   * `language.json`：
   * - `10014`「是否消耗 **20元宝** 激活全团伤害提升Buff（激活后效果为 全团成员攻击力+[0]%）」
   *   （客户端传的 `[0]` = `2 × (已鼓舞次数 + 1)`）
   * - `10013`「当前已达到鼓舞上限」⇒ 上限 **10 次**（10 × 2% = **20%**，与 `10002` 第 5 条一致）
   * - `10017`/`10018`：未激活 / 已激活（显示 `2 × gw_count`% 与失效倒计时）
   *
   * 效果作为真实战斗的攻击加成，不能在结算伤害时再次乘算。
   */
  private onGdCheer(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const g = guildOf(player);
    const st = this.gdState(ctx, g);
    const fail = (msg: string): void => {
      ctx.session.send(NProto.R18055, { res: 0, msg });
    };
    if (!g || !st) return fail('未加入军团');
    const cur = Number(st.gwCount ?? 0);
    if (cur >= GD_GW_MAX) return fail('当前已达到鼓舞上限');
    const cost = GD_GW_COST;
    if (getRes(player, ResType.gold) < cost) return fail(`元宝不足（需要 ${cost}）`);
    try { this.commitGuildMutation(ctx, player, g, () => {
      addRes(player, ResType.gold, -cost); st.gwCount = cur + 1;
      st.gwEndTime = ctx.world.now() + GD_GW_DURATION;
      const txCtx = { ...ctx, session: { ...ctx.session, send: (cmd: number, data: any) => player.afterCommit(() => ctx.session.send(cmd, data)) } } as GameContext;
      addActive(txCtx, g, 1, 1);
    }); } catch (error) {
      ctx.world.log.error(`军团鼓舞保存失败 rid=${player.rid}: ${String(error)}`); return fail('保存失败，请重试');
    }
    ctx.session.send(NProto.R18055, { res: 1, msg: '' });
    this.notifyGuild(ctx, g, `${nameOf(player)} 消耗 ${cost} 元宝鼓舞全军（全团攻击 +${2 * st.gwCount}%）`);
    this.pushGdTimes(ctx);
    pushRoleData(ctx.session);
  }

  /**
   * ★★ `S18056 {}` → `R18056 {res, msg}` —— **集结**。
   *
   * `10011`「发出集结后将会提醒所有军团成员，且有 **1 小时内**不可再发出集结（全团）」
   * ⇒ 冷却写在全团共享状态里（`st.nextMassTime`），并给全团发一条动态。
   */
  private onGdMass(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const g = guildOf(player);
    const st = this.gdState(ctx, g);
    if (!g || !st) {
      ctx.session.send(NProto.R18056, { res: 0, msg: '未加入军团' });
      return;
    }
    const now = Math.floor(Date.now() / 1000);
    const left = Number(st.nextMassTime ?? 0) - now;
    if (left > 0) {
      ctx.session.send(NProto.R18056, { res: 0, msg: `冷却中，还需 ${Math.ceil(left / 60)} 分钟` });
      return;
    }
    st.nextMassTime = now + GD_MASS_CD;
    persistGuild(ctx, g);
    ctx.session.send(NProto.R18056, { res: 1, msg: '' });
    /** `10011`：提醒所有军团成员 */
    this.notifyGuild(ctx, g, `【集结】${nameOf(player)} 发起了集结，全体成员准备挑战军团副本！`);
    this.pushGdTimes(ctx);
  }

  /**
   * ★★ `S18057 {type}` → `R18057 {res, msg, type}` —— **购买挑战次数**。
   *
   * - 价格：`guild_dungeon_data#3`（`{gold}`，按第几次购买取；客户端 `gGdDgnBuyLoss(buy_count + 1)`）
   * - 上限：`language.json#10015` 文案是 `4 - buy_count` ⇒ **每日最多买 4 次**
   * - `type`：0 = 只买次数、1 = 买完继续挑战、2 = 买完继续扫荡
   *   （客户端三种 backFun：`send18057Msg(0/1/2)`，见 51649/51661/51671）
   *
   * 买到的次数直接加进 `max_count`（`R18052` 的 `max_count = 基础次数 + buy_count`）。
   */
  private onGdBuy(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const type = Number(ctx.data.type ?? 0);
    const g = guildOf(player);
    const st = this.gdState(ctx, g);
    const reply = (res: number, msg: string): void => {
      ctx.session.send(NProto.R18057, { res, msg, type });
    };
    if (!g || !st) return reply(0, '未加入军团');
    if (![0,1,2].includes(type)) return reply(0, '购买类型不正确');
    const budget = this.gdBudget(ctx, player, st);
    const buy = budget.buy;
    if (buy >= GD_BUY_MAX) return reply(0, '当前购买次数已达本日上限');
    const row = ctx.world.deps.data.record<{ gold: number }>('guild_dungeon_data', '3', buy + 1);
    const cost = Number(row?.gold);
    if (!Number.isSafeInteger(cost) || cost < 0) return reply(0, '购买配置不可用');
    if (cost > 0 && getRes(player, ResType.gold) < cost) {
      return reply(0, `元宝不足（需要 ${cost}）`);
    }
    const before = structuredClone(g);
    try { player.commitMutation(() => {
      if (cost > 0) addRes(player, ResType.gold, -cost);
      budget.buy = buy + 1;
      ctx.world.deps.repo.saveGuild(g);
    }); } catch (error) {
      for (const key of Object.keys(g)) delete (g as any)[key]; Object.assign(g, before);
      ctx.world.log.error(`军团副本购买失败 rid=${player.rid}: ${String(error)}`);
      return reply(0, '购买保存失败，请重试');
    }
    reply(1, '');
    pushRoleData(ctx.session);
    this.pushGdInfo(ctx);
    this.pushGdTimes(ctx);
  }

  /**
   * ★★★ 军团副本「造成一次伤害」的**唯一实现**（挑战 `18053` 与扫荡 `18054` 共用，
   * 保证两条路的奖励/进章/同步完全一致）。
   *
   * - 伤害 = `min(传入伤害, 本章剩余)`，并叠加**鼓舞加成**（`+2% × gw_count`，上限 20%）
   * - 记 `hurtBy`（本章排行）与 `bestHurt`（我上次挑战的伤害，扫荡要用）
   * - 满额 → 发 `hurt_award` + 贡献；击杀 → `kill_award` + 军团经验 + 弹窗 + 进下一章
   */
  private commitGdDamage(ctx: GameContext, player: Player, g: GuildRecord, st: GdState, rawHurt: number, boost: boolean, challenge = false): number {
    const before = structuredClone(g);
    if (!Number.isFinite(rawHurt) || rawHurt < 0 || Number(st.hurt ?? 0) >= this.gdNeedHurt(ctx, st.chapter))
      throw new Error('副本伤害无效或本章已完成');
    const txCtx = { ...ctx, session: { ...ctx.session, send: (cmd: number, data: any) =>
      player.afterCommit(() => ctx.session.send(cmd, data)) } } as GameContext;
    try {
      return player.commitMutation(() => {
        const hurt = this.applyGdDamage(txCtx, player, g, st, rawHurt, boost, challenge);
        // Both native paths consume one challenge attempt, including a settled zero-damage fight.
        recordGameplayAchievement(player, 'guildDungeonChallenges', 1);
        if (challenge) {
          addActive(txCtx, g, 3, 1);
          dailyTaskProgress(player, DAILY_TASK.guildDungeon, 1);
          bumpVipTask(player, 'guildDungeon');
        }
        ctx.world.deps.repo.saveGuild(g);
        return hurt;
      });
    } catch (error) {
      for (const key of Object.keys(g)) delete (g as any)[key];
      Object.assign(g, before);
      throw error;
    }
  }

  private applyGdDamage(ctx: GameContext, player: Player, g: GuildRecord, st: GdState, rawHurt: number, boost = true, challenge = false): number {
    const need = this.gdNeedHurt(ctx, st.chapter);
    /** 鼓舞：全团攻击 +2%/次（上限 20%），伤害同比例放大 */
    const gwBonus = boost ? 1 + Math.min(GD_GW_MAX, Number(st.gwCount ?? 0)) * 0.02 : 1;
    const boosted = Math.max(0, Math.round(rawHurt * gwBonus));
    const left = Math.max(0, need - Number(st.hurt ?? 0));
    const hurt = Math.min(boosted, left);
    st.hurt = Number(st.hurt ?? 0) + hurt;
    st.hurtBy ??= {};
    st.hurtBy[String(player.rid)] = Number(st.hurtBy[String(player.rid)] ?? 0) + hurt;
    st.bestHurt ??= {};
    // 客户端10005/10002明确按上一次挑战伤害扫荡，不能取历史最高。
    // 扫荡也不能把章节剩余血量封顶后的数值覆盖原始挑战成绩。
    if (challenge) st.bestHurt[String(player.rid)] = rawHurt;
    this.gdBudget(ctx, player, st).used++;
    // g.boss is the separate 312xx event; dungeon damage must never change it.
    const row = ctx.world.deps.data.record<Record<string, unknown>>('guild_dungeon_data', '1', st.chapter);
    const killed = st.hurt >= need;
    if (row) {
      if (row.hurt_award) {
        const contribution = getRes(player, RES_ATTR.contribution);
        grantByDesc(player, row.hurt_award);
        // 配置本身已经含贡献，不能再额外硬加10。同步成员累计贡献，
        // 钱包以grantByDesc实际发放为准。
        this.syncMemberContribution(player, g, getRes(player, RES_ATTR.contribution) - contribution);
      }
      if (killed) {
        this.mailGdRankAwards(ctx, player, g, st);
        if (row.kill_award) {
          const contribution = getRes(player, RES_ATTR.contribution);
          const ka = grantByDesc(player, row.kill_award);
          this.syncMemberContribution(player, g, getRes(player, RES_ATTR.contribution) - contribution);
          pushGainPopup(ctx.session, ka);
        }
        this.addGuildExp(ctx, g, Number(row.kill_guild_exp ?? 100));
        if (st.chapter < GD_CHAPTER_MAX) {
          st.chapter += 1;
          st.hurt = 0;
          /** 进新章：本章排行与我上次伤害都清零（新一章从 0 开始） */
          st.hurtBy = {};
          st.bestHurt = {};
        }
      }
    }
    if (killed && left > 0) {
      recordGameplayAchievement(player, 'guildDungeonKills', 1);
      const content = `${nameOf(player)} 击杀了军团副本第 ${Number(row?.id ?? st.chapter)} 章守卫`;
      player.afterCommit(() => this.notifyGuild(ctx, g, content));
    }
    return hurt;
  }

  private mailGdRankAwards(ctx: GameContext, player: Player, g: GuildRecord, st: GdState): void {
    const rankings = Object.entries(st.hurtBy ?? {}).filter(([rid, hurt]) => Number(hurt) > 0 && !!g.members[rid])
      .sort((a, b) => b[1] - a[1] || Number(a[0]) - Number(b[0]));
    const rows = ctx.world.deps.data.records<Record<string, unknown>>('guild_dungeon_data', '2');
    const now = ctx.world.now();
    rankings.forEach(([rid], index) => {
      const rank = index + 1;
      const row = rows.find(r => Number(r.dungeon_id) === st.chapter && rank >= Number(r.min) && rank <= Number(r.max));
      if (!row) return;
      const attach = { assets: [] as { type: number; val: number }[], items: [] as { base_id: number; bind: number; quantity: number }[] };
      for (const d of parseDescriptors(row.award)) {
        if (d.type !== 'gain') continue;
        if (d.label === 'item') attach.items.push({ base_id: Number(d.base_id), bind: Number(d.bind ?? 1), quantity: Number(d.num) });
        else { const attr = labelToAttr(d.label); if (attr === undefined) throw new Error(`军团排名奖励资源无效: ${d.label}`); attach.assets.push({ type: attr, val: Number(d.num) }); }
      }
      const id = ctx.world.deps.repo.addMail({ rid: Number(rid), title: `军团副本第${st.chapter}章排名奖励`,
        content: `军团已通关第${st.chapter}章，你的累计伤害排名第${rank}名。`, sender: '系统', items: JSON.stringify(attach), created_at: now, expire_at: now + 30 * 86400 });
      player.afterCommit(() => pushMailList(ctx.world,Number(rid)));
    });
  }

  /** 军团副本状态（`S18046`）*/
  private onGdRank(ctx: GameContext): void {
    this.pushGdProgress(ctx);
    ctx.session.send(NProto.R18046, { res: 1, msg: '' });
  }

  private gdFoes(ctx: GameContext, chapter: number) {
    const row = ctx.world.deps.data.record<Record<string, unknown>>('guild_dungeon_data', '1', chapter);
    const unitId = Number(row?.unit_id ?? 0);
    const briefs = unitId > 0 ? unitHeroes(ctx.world.deps.data, unitId).map(u => ({
      base_id: Number(u.hero_base_id ?? 0), lev: Number(u.lev ?? 1), star: Number(u.star ?? 1), wake_lev: Number(u.wake_lev) || 0, pos: Number(u.pos ?? 0),
    })) : [];
    // No newcomer profile: this is a shared boss, its HP must not depend on
    // which member queries the panel or brings a weaker formation.
    return briefs.length ? enemyUnitsFromBriefs(ctx, briefs) : [];
  }

  /** The panel, battle actor and settlement all use the configured boss HP. */
  private gdNeedHurt(ctx: GameContext, chapter: number): number {
    return this.gdFoes(ctx, chapter).reduce((sum, u) => sum + u.hp_max, 0);
  }

  /**
   * ★★★ **援助/求援的全部数值** —— 直接读 `guild_data#cfg`（`remark` → `val`）。
   *
   * | remark | val | 用途 |
   * |---|---|---|
   * | 求援位个数 / 求援位置数量 | 2 | 我的求援位数量 |
   * | 每天免费援助次数 | 7 | `R18040.max_count` |
   * | 收费援助次数 | 10 | `R18040.max_vip_count` |
   * | 收费援助需要消耗x元宝 | 10 | 免费次数用完后的单价 |
   * | 援助成功获得军团贡献 | 30 | 援助者奖励 |
   * | 求援位被援助次数 | 5 | 每个求援位的 `maxCount` |
   * | 求援物品列表 | `[100030,100040,100050,100060]` | 可求援的物品（5★魏/蜀/吴/群碎片） |
   * | 求援最终奖励 | `[{4,1,50000},{9,1,200}]` | 两位都满了的宝箱（`S18044`） |
   */
  private aidCfg(ctx: GameContext): typeof GD_AID_FALLBACK & { finalAward: unknown } {
    const rows = ctx.world.deps.data.records<Record<string, unknown>>('guild_data', 'cfg');
    const get = (remark: string): unknown => rows.find((r) => String(r.remark ?? '').trim() === remark)?.val;
    const num = (remark: string, dflt: number): number => {
      const v = Number(get(remark));
      return Number.isFinite(v) && v > 0 ? v : dflt;
    };
    /** `"[100030,100040,100050,100060]"` → `[100030,100040,100050,100060]` */
    let items = GD_AID_FALLBACK.items;
    const rawItems = String(get('求援物品列表') ?? '');
    const parsed = rawItems
      .replace(/[[\]]/g, '')
      .split(',')
      .map((x) => Number(x.trim()))
      .filter((n) => Number.isFinite(n) && n > 0);
    if (parsed.length > 0) items = parsed;
    return {
      slots: num('求援位个数', num('求援位置数量', GD_AID_FALLBACK.slots)),
      freePerDay: num('每天免费援助次数', GD_AID_FALLBACK.freePerDay),
      paidPerDay: num('收费援助次数', GD_AID_FALLBACK.paidPerDay),
      paidCost: num('收费援助需要消耗x元宝', GD_AID_FALLBACK.paidCost),
      contribution: num('援助成功获得军团贡献', GD_AID_FALLBACK.contribution),
      maxBe: num('求援位被援助次数', GD_AID_FALLBACK.maxBe),
      items,
      finalAward: get('求援最终奖励'),
    };
  }

  /** 取/初始化军团副本状态（跨天重置次数） */
  private gdBudget(ctx: GameContext, player: Player, st: GdState) {
    const d = new Date(ctx.world.now() * 1000);
    const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    st.roleBudget ??= {};
    let budget = st.roleBudget[String(player.rid)];
    if (!budget) {
      // Old counters were shared. Preserve them conservatively only for an
      // evidenced participant; a member who never fought receives a fresh budget.
      const participated = Number(st.hurtBy?.[String(player.rid)] ?? st.bestHurt?.[String(player.rid)] ?? 0) > 0;
      budget = st.roleBudget[String(player.rid)] = { day,
        used: st.day === day && participated ? Number(st.used ?? 0) : 0,
        buy: st.day === day && participated ? Number(st.buy ?? 0) : 0 };
    } else if (budget.day !== day) budget = st.roleBudget[String(player.rid)] = { day, used: 0, buy: 0 };
    return budget;
  }

  private gdAidBudget(ctx: GameContext, player: Player, st: GdState) {
    const d = new Date(ctx.world.now() * 1000);
    const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    // Legacy aid counters were global and have no author identity. Start personal
    // counters once; conservatively retain an old claimed chest until midnight.
    const budget = player.get('guildAid', () => ({ day, used: 0, paid: 0, finalReward: Number(st.finalReward ?? 0) }));
    if (budget.day !== day) { Object.assign(budget, { day, used: 0, paid: 0, finalReward: 0 }); player.markDirty('guildAid'); }
    return budget;
  }

  private commitGuildMutation<T>(ctx: GameContext, player: Player, g: GuildRecord, action: () => T): T {
    const before = structuredClone(g);
    try { return player.commitMutation(() => {
      const result = action(); ctx.world.deps.repo.saveGuild(g); return result;
    }); } catch (error) {
      for (const key of Object.keys(g)) delete (g as any)[key]; Object.assign(g, before); throw error;
    }
  }

  private gdState(ctx: GameContext, g: GuildRecord | undefined): GdState | undefined {
    if (!g) return undefined;
    g.dungeon ??= { chapter: 1, hurt: 0, deploy: {}, used: 0, finalReward: 0, day: '', hpModelVersion: 1 };
    const st = g.dungeon;
    if (st.hpModelVersion !== 1) {
      const oldNeed = 500000 + (st.chapter - 1) * 250000;
      const need = this.gdNeedHurt(ctx, st.chapter);
      if (need > 0) {
        const completed = st.hurt >= oldNeed;
        st.hurt = completed ? need : Math.min(need - 1, Math.max(0, Math.floor(st.hurt / oldNeed * need)));
        // Preserve ranking proportions under the HP model change. Old sweep
        // scores came from a different enemy model; require a fresh challenge.
        for (const rid of Object.keys(st.hurtBy ?? {})) st.hurtBy![rid] = Math.max(0, Math.floor(st.hurtBy![rid] / oldNeed * need));
        st.bestHurt = {}; st.hpModelVersion = 1;
      }
    }
    /** 老存档兜底（新增字段都是可选的，这里补齐默认值 —— 见 HANDOFF §5 第 12 条） */
    st.hurtBy ??= {};
    st.bestHurt ??= {};
    st.buy ??= 0;
    st.aidUsed ??= 0;
    st.aidVipUsed ??= 0;
    st.gwCount ??= 0;
    st.gwEndTime ??= 0;
    if (st.gwCount > 0 && st.gwEndTime <= ctx.world.now()) { st.gwCount = 0; st.gwEndTime = 0; }
    st.nextMassTime ??= 0;
    /**
     * ★★★ **老求援位数据迁移**（2026-10-04，用户截图暴露）
     *
     * 旧的 `onGdDeploy` 接受任意 `base_id`、且把上限写死成 3。用户存档里就是：
     * ```
     * pos1 { base_id: 100001, maxCount: 3 }   ← 100001 不在「求援物品列表」里
     * pos2 { base_id: 100040, maxCount: 5 }   ← 新规则建的，正常
     * ```
     * 客户端照旧渲染 ⇒ 面板显示「收到援助 0/**3**」+ 一个查不到配置的物品名。
     * 新规则只在"新建位"时生效，所以这里**每次读状态时顺手迁移**：
     * - `base_id` 不在 cfg「求援物品列表」里的位**直接删掉**（客户端会回到「+ 点击选择您所需援助」的状态，无损）
     * - 其余位的 `maxCount` 一律对齐 cfg「求援位被援助次数」（= 5）
     */
    const aid = this.aidCfg(ctx);
    let migrated = false;
    for (const ridStr of Object.keys(st.deploy ?? {})) {
      const arr = st.deploy[ridStr] ?? [];
      const kept = arr.filter((d) => aid.items.length === 0 || aid.items.includes(Number(d.base_id)));
      if (kept.length !== arr.length) {
        st.deploy[ridStr] = kept;
        migrated = true;
      }
      for (const d of kept) {
        if (Number(d.maxCount) !== aid.maxBe) {
          d.maxCount = aid.maxBe;
          migrated = true;
        }
        if (d.beCount > d.maxCount) {
          d.beCount = d.maxCount;
          migrated = true;
        }
      }
    }
    if (migrated) persistGuild(ctx, g);
    const d = new Date(ctx.world.now() * 1000);
    const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    if (st.day !== today) {
      st.day = today;
      st.used = 0;
      /** 购买次数、鼓舞次数、援助次数都是每日重置 */
      st.buy = 0;
      st.aidUsed = 0;
      st.aidVipUsed = 0;
      st.finalReward = 0;
      st.gwCount = 0;
      st.gwEndTime = 0;
      // 材料求援是每日两个位置。必须同时清掉旧领取进度；仅清beCount
      // 会留下rewardCount=5，使第二天的援助永远无法领取。
      st.deploy = {};
    }
    return st;
  }

  /**
   * ★★★ **加贡献的唯一入口**（捐献 / 祭祀 / 援助 / 军团副本 全走它）。
   *
   * ## 为什么必须写**两个**地方（2026-10-04 实测的坑）
   *
   * `role.ts: pushRoleData()` 里：
   * ```ts
   * contribution: Number(player.row.contribution ?? 0),   // ← 先按"角色列"填
   * …
   * for (const [attrId, field] of RES_FIELDS) data[field] = getRes(player, attrId);
   * //   ↑ RES_FIELDS 里有 [RES_ATTR.contribution(-49), 'contribution'] —— **又按钱包覆盖了一次**
   * ```
   * ⇒ **客户端看到的贡献 = 钱包属性 `-49`**，`role.contribution` 列根本发不出去。
   *
   * 原来捐献（`onDonate`）、援助、副本挑战都只写列 ⇒ 玩家**捐了半天贡献还是 0**
   * （用户截图里「我的贡献」一直不动就是这个）。
   * 现在统一：**钱包 + 角色列 + 成员记录**三处一起加，谁读都对。
   */
  private addContribution(player: Player, num: number): void {
    if (num <= 0) return;
    /** ① 钱包属性（`R12011.contribution` 的真实来源） */
    addRes(player, RES_ATTR.contribution, num);
    const g = guildOf(player);
    this.syncMemberContribution(player, g, num);
  }

  private syncMemberContribution(player: Player, g: GuildRecord | undefined, num: number): void {
    if (num <= 0) return;
    player.updateRole({ contribution: getRes(player, RES_ATTR.contribution) });
    const me = g?.members[String(player.rid)];
    if (me) {
      me.value = Number(me.value ?? 0) + num;
      me.dailyValue = Number(me.dailyValue ?? 0) + num;
    }
  }

  /* ------------------------- 军团 BOSS（18050~18057） ------------------------- */

  /**
   * `S18053` —— **军团副本专属**（`GuildCtrl.send18053Msg`）。
   *
   * ★★ 上一版这里错写成「副本与 BOSS 共用，按 id 分流」，结果：
   *   玩家在副本面板点「挑战」时 `id` 是章节（未选章节时是 0），
   *   被误判成 BOSS 挑战 → **副本没反应、BOSS 却被打了**（用户实测反馈）。
   *
   * 客户端真实链路（`GuildCtrl.dgnChallenge` → `EmbattleCtrl`）：
   * ```
   * dgnChallenge(roleInfo, _selId)
   *   → openEmbattle(embattleType.guildDungeon, embattleSecType.guildDungeon)
   *   → send14012(base, guildDungeon)        // 取上阵数据
   *   → R14010 回来后 scmd14010Handler 检查 m_embattleSgin == guildDungeon(10)
   *   → send18053Msg()  { id: guildDungeonId || 0 }
   * ```
   *
   * **军团 BOSS 完全不使用 18053** —— 它走 `31201~31213`
   * （`jgHandler` → `send31204`、`qdHandler` → `send31206`）。
   *
   * 所以：`id` 只用来指定章节，**取不到就用当前章节**（`_selId` 初值为 0）。
   */
  private onChallenge53(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const g = guildOf(player);
    const st = this.gdState(ctx, g);
    const id = Number(ctx.data.id ?? 0);
    if (!Number.isInteger(id) || id < 0 || id > GD_CHAPTER_MAX) {
      ctx.session.send(NProto.R18053, { res: 0, msg: '章节参数无效', hurt: 0n }); return;
    }
    /** 客户端没选章节时传 0 → 用当前章节 */
    const chapter = id === 0 ? Number(st?.chapter ?? 1) : id;
    this.onGdFight(ctx, chapter);
  }

  /* ------------------------- 工具 ------------------------- */

  /** 加成员（含首次入团） */
  private addMember(ctx: GameContext, g: GuildRecord, p: Player): void {
    const now = Math.floor(Date.now() / 1000);
    g.members[String(p.rid)] = {
      rid: p.rid,
      post: GUILD_POST.member,
      value: 0,
      dailyValue: 0,
      enterTime: now,
      lastLogin: now,
    };
    g.applies = g.applies.filter((a) => a.rid !== p.rid);
    p.updateRole({ guild_id: g.id, guild_name: g.name, guild_job: GUILD_POST.member });
    markSystemDirty(p, 'achieve');
    this.notifyGuild(ctx, g, `${nameOf(p)} 加入了军团`);
  }

  /** 移除成员；团长离开且还有人就自动传给贡献最高者 */
  private removeMember(ctx: GameContext, g: GuildRecord, rid: number, reason: string): void {
    const wasLeader = g.leaderId === rid;
    delete g.members[String(rid)];
    this.notifyGuild(ctx, g, `${g.name}：有成员${reason}`);
    const rest = Object.values(g.members);
    if (rest.length === 0) {
      dropGuild(ctx, g.id);
      return;
    }
    if (wasLeader) {
      const next = rest.sort((a, b) => b.value - a.value)[0];
      next.post = GUILD_POST.leader;
      g.leaderId = next.rid;
      const s = ctx.world.getOnline(next.rid);
      if (s?.player) {
        s.player.updateRole({ guild_job: GUILD_POST.leader });
        pushRoleData(s);
      }
      this.notifyGuild(ctx, g, `团长已移交给 ${this.memberInfo(ctx, g, next.rid).name}`);
    }
  }

  /** 给军团里所有在线成员推通知（走军团动态 + 一条提示） */
  private notifyGuild(ctx: GameContext, g: GuildRecord, content: string): void {
    const now = Math.floor(Date.now() / 1000);
    g.logs.push({ type: 2, time: now, content });
    if (g.logs.length > 40) g.logs.splice(0, g.logs.length - 40);
    const members = this.memberList(ctx, g);
    for (const ridStr of Object.keys(g.members)) {
      const s = ctx.world.getOnline(Number(ridStr));
      /** ★ `R18010` 的 schema 是 `{flag, members[]}`（客户端协议表），不带 members 会整包解码失败 */
      if (s) s.send(NProto.R18010, { flag: 1, members });
    }
    /** ★ 所有变更（入团/退团/职位/公告/技能）都会走这里，统一写回一次 */
    persistGuild(ctx, g);
    ctx.world.log.info(`[军团 ${g.name}] ${content}`);
  }

  /** 申请中的军团 id（没有则 0） */
  private myApplyId(ctx: GameContext, player: Player): number {
    for (const g of allGuilds()) {
      if (g.applies.some((a) => a.rid === player.rid)) return g.id;
    }
    return 0;
  }

  /** 列表条目 */
  private listEntry(ctx: GameContext, g: GuildRecord): Record<string, unknown> {
    const leader = this.memberInfo(ctx, g, g.leaderId);
    return {
      guild_id: BigInt(g.id),
      name: g.name,
      lev: g.lev,
      board: g.board,
      leader_name: leader.name,
      leader_id: BigInt(g.leaderId),
      leader_lev: leader.lev,
      mem_num: Object.keys(g.members).length,
      max_mem_num: this.maxMember(ctx, g.lev),
      in_apply: 0,
      join_type: g.joinType,
      join_lev: g.joinLev,
      fc: this.guildFc(ctx, g),
      flag_id: g.flagId,
      banner: g.banner,
    };
  }

  /** 军团总战力 */
  private guildFc(ctx: GameContext, g: GuildRecord): number {
    let sum = 0;
    for (const ridStr of Object.keys(g.members)) {
      const online = ctx.world.getOnline(Number(ridStr));
      if (online?.player) {
        try {
          sum += computeFightCapacity(online.player, ctx.world.deps.data);
        } catch {
          /* 单个玩家数据异常不影响合计 */
        }
      }
    }
    return Math.min(0xffffffff, sum);
  }

  /** 成员基础信息（在线用会话，离线用角色行） */
  private memberInfo(
    ctx: GameContext,
    g: GuildRecord,
    rid: number
  ): {
    name: string;
    lev: number;
    sex: number;
    career: number;
    fc: number;
    /** VIP 等级（`R18051.rank_list[].role_vip` 用；口径同 `recharge.ts: vipLevel`） */
    vip: number;
    looks: { key: number; val: number; str: string }[];
  } {
    void g;
    const online = ctx.world.getOnline(rid);
    if (online?.player) {
      const p = online.player;
      return {
        name: nameOf(p),
        lev: Number(p.row.lev ?? 1),
        sex: Number(p.row.sex ?? 1),
        career: Number(p.row.career ?? 0),
        vip: Number(p.row.vip_lev ?? 0),
        fc: (() => {
          try {
            return computeFightCapacity(p, ctx.world.deps.data);
          } catch {
            return 0;
          }
        })(),
        looks: (() => {
          try {
            return buildLooks(p).map((l) => ({ key: Number(l.key), val: Number(l.val), str: String(l.str ?? '') }));
          } catch {
            return [];
          }
        })(),
      };
    }
    /** 离线：从角色表读一行 */
    const row = ctx.world.deps.repo.allRoles().find((r) => r.rid === rid);
    return {
      name: String(row?.name ?? ''),
      lev: Number(row?.lev ?? 1),
      sex: Number(row?.sex ?? 1),
      career: Number(row?.career ?? 0),
      vip: Number(row?.vip_lev ?? 0),
      fc: 0,
      looks: [],
    };
  }

  /** 军团人数上限（`guild_data#4`：`exp -> member_num`，取不超过当前经验的最大档） */
  private maxMember(ctx: GameContext, lev: number): number {
    const rows = ctx.world.deps.data
      .records<Record<string, unknown>>('guild_data', '4')
      .map((r) => ({ exp: Number(r.exp ?? 0), member_num: Number(r.member_num ?? 20) }))
      .sort((a, b) => a.exp - b.exp);
    if (rows.length === 0) return 20;
    const idx = Math.max(0, Math.min(rows.length - 1, Math.max(0, lev - 1)));
    return rows[idx].member_num;
  }

  /** 活跃等级（按今日贡献粗分，客户端只用来显示小图标） */
  private activeLev(dailyValue: number): number {
    if (dailyValue >= 1000) return 5;
    if (dailyValue >= 500) return 4;
    if (dailyValue >= 200) return 3;
    if (dailyValue >= 50) return 2;
    return dailyValue > 0 ? 1 : 0;
  }

  /** 创建军团消耗（`guild_data#cfg` 里 `创建军团需要元宝`） */
  private createCost(ctx: GameContext): number {
    return this.cfg(ctx, '创建军团需要元宝', 100);
  }
  private renameCost(ctx: GameContext): number {
    return this.cfg(ctx, '军团改名需要元宝', 200);
  }
  private cfg(ctx: GameContext, remark: string, dflt: number): number {
    const rows = ctx.world.deps.data.records<Record<string, unknown>>('guild_data', 'cfg');
    const hit = rows.find((r) => String(r.remark ?? '').includes(remark.replace('军团', '')));
    const val = Number(hit?.val ?? 0);
    return val > 0 ? val : dflt;
  }

  /** 支付军团升级消耗（`{type:'loss', label, num}`，label 可能是 contribution/coin） */
  private payGuildCost(ctx: GameContext, player: Player, raw: unknown): boolean {
    void ctx;
    let ok = true;
    const list = Array.isArray(raw) ? raw : Object.values((raw ?? {}) as Record<string, unknown>);
    for (const d of list) {
      const o = d as Record<string, unknown>;
      if (o.type !== 'loss') continue;
      const num = Math.trunc(Number(o.num ?? 0));
      if (num <= 0) continue;
      const label = String(o.label ?? '');
      const attr = label === 'contribution' ? -49 : label === 'coin' ? -2 : null;
      if (attr === null) continue;
      if (getRes(player, attr) < num) {
        ok = false;
      } else {
        addRes(player, attr, -num);
      }
    }
    return ok;
  }
}
