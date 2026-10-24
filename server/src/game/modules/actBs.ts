import { pushMailList } from './mail.ts';
/**
 * 「单骑救主」（活动 id **1501**，配置表里叫 `year_beast_data`，`activity_data#1` 的原名是
 * 「单骑救主（原**赤壁之战**）」）—— 协议段 **`19201 ~ 19208`**。
 *
 * ## 一、这到底是什么玩法（证据链）
 *
 * | 证据 | 出处 |
 * |---|---|
 * | 客户端控制器 = **`ActBsCtrl`** / 模型 **`ActBsModel`** / 常量 **`ActBsConst`** | `reference/main.beautified.js:1996` / `150537` / `150529` |
 * | 三个界面：`ActBsUi`(主面板 `actboss/ActBsUiSk.exml`) / `ActBsBf`(增益选择 `ActBsBfSk`) / `ActBsAw`(积分宝箱 `ActBsAwSk`) / `ActBsRank` | `main.beautified.js:37321 / 37271 / 37249 / 37286` |
 * | 标题与规则文案：`GameConfig.getLang("524")~("550")`（历史通关最高难度等级 / 难度等级 / 累计积分 / 挑战次数 / 剩余可购买次数 / 基础规则 / 活动BUFF / 积分规则 / 排行规则 / 相关奖励） | `ActBsUi` (`main.beautified.js:37386-37387`) + `ActBsCtrl.opHelp` (`:2231`) |
 * | 配置表 = **`year_beast_data`**（`ActBsModel` 里 `gConfData("year_beast_data_json", "base"/"buff"/"buy"/"scoreBox"/"rank")`） | `main.beautified.js:150537-150617` |
 * | 城市入口按钮：`system_data.system_icon[28] = {icon_name:"actBoss", lev:10}`，由 `R19201.activity_status` 决定是否 `addAcivityBtn` | `NCityConst.EActivityId.actBs = 28`（`main.beautified.js:8263595`）+ `CityCtrl.addAcivityBtn`（`:5595`） |
 * | 活动排期：`activity_data#2` 里 `activity_id=1501` 的期数（`start_time.open_day` / `end_time.open_day`，如 `1003001` = 第 22~28 天） | `activity_data.json` |
 * | 关联道具：`item_data[7]` 战功（"单骑救主时所获的战功，可以在单骑商城兑换物品"）、`item_data[71]` 单骑救主战令经验、`item_data[4100000]` 神秘药水（恢复武将血量） | `item_data.json` |
 * | 泛游（8827wan）同款客户端**协议号完全一致**（`19201~19208`），只是它那版 `R19201` 少一个 `kf_status` 字段 | `reference/protocol_8827wan.json` + `reference/8827wan_main.beautified.js:122092` |
 *
 * ★ **`15001`（通用排行榜）和本玩法无关**：`RankConst.RankType`（`main.beautified.js` 的枚举，
 *   2~26）里根本没有「单骑救主」这一档；`RankFireUi` 那个写死标题「单骑救主排行榜」的类
 *   实际发的是 `RankType.expedition(12)`（客户端自己抄错的历史遗留），排行榜走的是本模块的 `19206`。
 *
 * ## 二、协议语义（逐条对着客户端读的字段反推）
 *
 * | 协议 | 方向 | 字段 / 语义 |
 * |---|---|---|
 * | `19201` | C→S 空包 / S→C 全量快照 | 面板数据（**客户端 `reqDataBeforeEnter` 是空函数 → 登录时不会自己拉，必须服务端主动推**，否则城市按钮永远不出现） |
 * | `19202 {opera_type, buff_id}` | C→S **单向**（协议表里没有 `R19202`！） | `opera_type`: 1=`ESel.sel` / 0=`ESel.del`；服务端存下选择。★ 客户端不更新本地状态 → **必须回推 `19201` 才能刷新增益格子** |
 * | `19203 {buff_list[]}` | C→S / S→C `{res,msg}` | **开打**：布阵界面保存成功后 `EmbattleCtrl` 的 `actBs` 分支调的就是它（`main.beautified.js:10374`） |
 * | `19204` | S→C **只推不问** | 战斗结算：`{is_win, difficulty_lev, add_lev, add_score, unlock_buff_list[]}` |
 * | `19205` 空包 | C→S / S→C `{res,msg}` | 领取下一个**积分宝箱** |
 * | `19206` 空包 | C→S / S→C `{rank_list[], my_rank, my_score}` | 玩法自己的排行榜（不是 `15001`） |
 * | `19207` 空包 | C→S / S→C `{my_rank}` | 我的排名（点「排行奖励」时用） |
 * | `19208` 空包 | C→S / S→C `{res,msg}` | 花元宝买一次挑战次数 |
 *
 * ## 三、配置口径（`year_beast_data`）
 *
 * - `base`（键值表 `{key,val}`）：
 *   - `fight_max_times=2` 每日挑战次数上限（规则原文 lang 538:「挑战次数上限为2次」）
 *   - `daily_buy_times=5` 每天新增购买次数 / `max_stay_times=10` 可购买次数累计上限
 *   - `base_score=100` 基础通关积分 / `box_times=30` 积分宝箱档数 / `rank_score=1000` 上榜门槛
 *   - `max_round=10` / `show_figure=505010`（BOSS 模型）/ `skill1~4_show=5050101~5050104`（BOSS 技能）
 * - `buff`（42 行、**11 个组**，每组 2~4 档，一组只能选一个）：
 *   `id / buff_id / group / buff_lev / score / skill_name / effect / buff_icon / unlock_lev`
 *   - 组 1 生命损伤(解锁0) / 组 2~3 输出受限·阵营合力(解锁2) / 组 4~6 伤害·血量·回怒强化(解锁6)
 *     / 组 7~9 怒气弱化·初始减怒·治疗压制(解锁12) / 组 10~11 物理·法术压制(解锁18)
 *   - ★ 组号就是**解锁顺序**（`unlock_lev` 随 `group` 单调不减）→ 解锁的组必然是 1..K 的前缀
 * - `scoreBox`（30 档）：`box_type / score_condition / box_award / box_icon`
 * - `rank`（15 行）：`type=1` 本服 / `type=2` 跨服，`low~up` 名次段 + `award`
 * - `buy`（1 行）：`min_count=1,max_count=99,gold=100` → 买一次 **100 元宝**
 *
 * ## 四、★ 三个关键坑（都是客户端读法决定的）
 *
 * 1. **`buff_list` 是「按组下标」的数组，不是「已选清单」**：
 *    客户端 `scmd19201` 里 `for (var o in r) … gFstCfgByGpId(Number(o)+1)`
 *    （`main.beautified.js:2025-2029`）—— 下标 0 = 组 1、下标 10 = 组 11，
 *    且 `id == 0` 表示「这组没选」（客户端拿该组第一档当占位文案）。
 *    所以服务端**必须按组号升序下发「已解锁组」的前缀**，长度 = 已解锁组数。
 * 2. **`difficulty_lev` = 历史通关最高难度**，而「难度等级」= 本场所选 BUFF 的 `buff_lev` 之和
 *    （客户端 `bfDif = gBfADif(buff_list)`，显示在 lang 525）。所以一次通关后
 *    `difficulty_lev = max(旧值, 本场 buff_lev 之和)`、`add_lev` = 提升量（`>0` 才显示）。
 *    `unlock_lev <= difficulty_lev` 才可选 —— 这就是「关卡打得越难、能选的 BUFF 越多」。
 * 3. **`19202` 没有回包**，客户端选完 BUFF 只关了子界面、**不重建主面板**
 *    （`ActBsBfRd.clkConfirm` → `closeView`，`main.beautified.js:93003-93007`），
 *    而 `send19203` 发的是本地 `bsDt.bfDts`。→ **服务端在 `19202` 之后必须主动回推 `19201`**，
 *    否则玩家选了 BUFF 界面上不显示、开打时也带不上（存的服务端值才是准的）。
 *
 * ## 五、战斗
 *
 * - 敌方 = **`unit_data.unit[20001]`「荒山魔主」**（唯一一个 `hero_base_id = base.show_figure = 505010`
 *   的单位；`heroBase[505010]` = 暗夜魔神，`normal_skill=5050101 / anger_skill=5050102`，
 *   正好对上配置的 `skill1~4_show`）。**不是自己编的怪**，是从配置反查出来的。
 * - 战报用 `services/battle.ts: makeBattleRecord`，`type = 21`（`FightConst.ERoundFightType.actBs`，
 *   见 `main.beautified.js` 的枚举 `t[t.actBs = 21]`）。
 * - 「活动BUFF」里 **组 4 伤害强化 / 组 5 血量强化** 是**直接作用在 BOSS 身上**的
 *   （文案原文：「BOSS造成的伤害增加50%」「BOSS的基础血量上升50%」），
 *   伤害强化作用于实际伤害倍率，血量强化作用于首领基础最大生命。
 * - 其余各组分别由真实阵容条件和BattleUnit.challenge局部战斗规则实现，
 *   初怒写入入场快照，周期生命损伤/回怒进入同一战报帧与HP/怒气账本。
 * - 首领被动按5050103/5050104描述执行，不能用神器百分比伤害或控制绕过难度。
 * - ★ 规则原文 lang 538:「挑战失败不扣除次数」→ **只有赢了才扣挑战次数**。
 *
 * ## 六、活动开关
 *
 * `activity_data#2` 里 `activity_id=1501` 的期数用 `open_day` 表示（第 22~28 天、50~56 天…）。
 * ★ 本服 `server/config.json` 的 `openTime = 0`（没配开服时间），客户端的
 *   `NetMgr.getTheServerDay() = floor((now - open_time)/86400) + 1`（`main.beautified.js:135352`）
 *   会算出约 2 万天 → **任何一期排期都对不上 → 玩法永远关闭**。
 * 所以口径：
 *   - `openTime > 0`：严格按排期（当天落在某期内 → `open`；期结束后 1 天结算期 → `end`；其余 → `close2`）
 *   - `openTime <= 0`（本服现状：没有排期锚点）→ **常开**，`end_time` 给一个滚动 7 天的窗口
 */
import { NProto } from '../../protocol/consts.ts';
import type { GameContext, GameModule, ModuleRegistrar } from '../types.ts';
import type { Player } from '../player.ts';
import type { World } from '../world.ts';
import type { GameData } from '../../data/configLoader.ts';
import { buildLooks } from './role.ts';
import { randomInt } from 'node:crypto';
import { makeBattleRecord, ourUnits, enemyUnitsFromBriefs } from '../services/battle.ts';
import { getFormationFor } from './formation.ts';
import type { FoeBrief, BattleUnit } from '../services/battle.ts';
import { unitHeroes, unitName } from '../services/units.ts';
import { costByDesc, grantByDesc, pushGainPopup, parseDescriptors } from '../services/rewards.ts';
import { labelToAttr } from '../services/attrs.ts';

/* ------------------------------------------------------------------ */
/* 常量                                                                */
/* ------------------------------------------------------------------ */

/** 战报 `type`：客户端 `FightConst.ERoundFightType.actBs = 21` */
const ROUND_FIGHT_TYPE_ACT_BS = 21;
/** Native embattleType.actBs=24, embattleSecType.actBs=13. */
const ACT_BS_FORMATION_SIGN = 13;

/**
 * 战斗场景。
 * `fight_scene_data.fight_scene` 只定义 **101~109**，101 是"无特效"的素场景
 * —— 与 `dungeon.ts` 的 `DUNGEON_FIGHT_SCENE` 同口径（配置里没有给本玩法指定场景）。
 */
const FIGHT_SCENE = 101;

/** `activity_data#2` 里本活动的 activity id */
const ACTIVITY_ID = 1501;

/** 兜底 BOSS 单位（正常应从 `base.show_figure` 反查出来） */
const FALLBACK_BOSS_UNIT = 20001;

/** `ComCt.activityStatus`：close=0 / open=1 / end=2 / close2=3 */
export const ActivityStatus = { close: 0, open: 1, end: 2, close2: 3 } as const;

/** 常开兜底时的窗口长度（秒） */
const OPEN_FALLBACK_WINDOW = 7 * 86400;
/** 结算期长度（秒）—— 期结束后仍显示"结算中"的时长（配置 `send_award_time=23` 只给了发奖小时，没有给结算天数） */
const SETTLE_WINDOW = 86400;

/* ------------------------------------------------------------------ */
/* 配置表读取                                                          */
/* ------------------------------------------------------------------ */

export interface YbBaseRow {
  key?: unknown;
  val?: unknown;
}
export interface BuffRow {
  id?: unknown;
  buff_id?: unknown;
  group?: unknown;
  buff_lev?: unknown;
  score?: unknown;
  skill_name?: unknown;
  effect?: unknown;
  buff_icon?: unknown;
  unlock_lev?: unknown;
}
export interface ScoreBoxRow {
  box_type?: unknown;
  score_condition?: unknown;
  box_award?: unknown;
  box_name?: unknown;
  box_icon?: unknown;
}
export interface RankRewardRow {
  id?: unknown;
  type?: unknown;
  low?: unknown;
  up?: unknown;
  award?: unknown;
}
export interface BuyRow {
  id?: unknown;
  min_count?: unknown;
  max_count?: unknown;
  gold?: unknown;
}
export interface ActivityTermRow {
  id?: unknown;
  activity_id?: unknown;
  name?: unknown;
  start_time?: unknown;
  end_time?: unknown;
}

const toNum = (v: unknown): number => {
  if (typeof v === 'bigint') return Number(v);
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

/** `year_beast_data#base`（键值表：`daily_enter_times` 之类） */
function baseOf(data: GameData): Record<string, YbBaseRow> {
  return data.sheet<YbBaseRow>('year_beast_data', 'base');
}

/** 取 `base` 里某个键的数值 */
function baseVal(data: GameData, key: string, dft = 0): number {
  const row = baseOf(data)[key];
  return row ? toNum(row.val) : dft;
}

/** `year_beast_data#buff`（42 行，键是 buff id 字符串） */
function buffsOf(data: GameData): Record<string, BuffRow> {
  return data.sheet<BuffRow>('year_beast_data', 'buff');
}

/** `year_beast_data#scoreBox`（30 档，键是 `box_type` 字符串） */
function scoreBoxOf(data: GameData): Record<string, ScoreBoxRow> {
  return data.sheet<ScoreBoxRow>('year_beast_data', 'scoreBox');
}

function buyRowsOf(data: GameData): BuyRow[] {
  return data.records<BuyRow>('year_beast_data', 'buy');
}

/** 按组号升序取出全部 `group`（用于判断解锁前缀） */
function groupOrder(data: GameData): { group: number; unlockLev: number }[] {
  const byGroup = new Map<number, number>();
  for (const row of Object.values(buffsOf(data))) {
    const g = toNum(row.group);
    if (g <= 0) continue;
    /** 同组各档 `unlock_lev` 相同；取最小更稳 */
    const lev = toNum(row.unlock_lev);
    byGroup.set(g, byGroup.has(g) ? Math.min(byGroup.get(g) as number, lev) : lev);
  }
  return [...byGroup.entries()]
    .map(([group, unlockLev]) => ({ group, unlockLev }))
    .sort((a, b) => a.group - b.group);
}

/* ------------------------------------------------------------------ */
/* 存档                                                                */
/* ------------------------------------------------------------------ */

export interface ActBsSave {
  /** 当前期数 id（`activity_data#2` 的期数；常开兜底时取第一期） */
  uniqueId: number;
  /** 累计积分（规则 lang 542:「累计积分…不会被消耗」） */
  score: number;
  /** 历史通关最高难度等级（= 通关过的最高「所选 BUFF 等级之和」） */
  difficultyLev: number;
  /** 已领取的积分宝箱数（客户端 `box_type` / `hAwLv`） */
  boxType: number;
  /** 今日剩余挑战次数 */
  remainEnter: number;
  /** 剩余可购买次数（跨天累加，上限 `max_stay_times`） */
  remainBuy: number;
  /** 已选 BUFF：组号 -> buff id（缺省 = 没选） */
  buffs: Record<string, number>;
  /** 上次每日重置的日期 key */
  dayKey: string;
  /** 最近一次积分上涨的时间（秒）—— 榜单同分时「先达成者靠前」（规则 lang 544） */
  scoreTime: number;
}

/** 本地日历日的 key（`artifact.ts` 同口径；规则原文 lang 538「每天23:59重置」） */
function todayKey(now: number): string {
  // Native rule 538 resets at 23:59, one minute before the next calendar day.
  const d = new Date((now + 60) * 1000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function getActBsSave(player: Player): ActBsSave {
  const save = player.get<ActBsSave>('actBs', () => ({
    uniqueId: 0,
    score: 0,
    difficultyLev: 0,
    boxType: 0,
    remainEnter: -1,
    remainBuy: -1,
    buffs: {},
    dayKey: '',
    scoreTime: 0,
  }));
  /** ★ 老存档兜底（`player.get` 的工厂只在首次建档时跑） */
  save.buffs ??= {};
  save.score = Math.max(0, toNum(save.score));
  save.difficultyLev = Math.max(0, toNum(save.difficultyLev));
  save.boxType = Math.max(0, toNum(save.boxType));
  save.remainEnter = toNum(save.remainEnter);
  save.remainBuy = toNum(save.remainBuy);
  save.scoreTime = toNum(save.scoreTime);
  return save;
}

/* ------------------------------------------------------------------ */
/* 活动排期                                                            */
/* ------------------------------------------------------------------ */

export interface TermInfo {
  uniqueId: number;
  /** `ComCt.activityStatus` */
  status: number;
  /** 活动结束时间（秒） */
  endTime: number;
  /** 结算结束时间（秒） */
  closeTime: number;
}

/** `{0:"22",1:"0"}` -> 第 22 天的第 0 秒；拿不到返回 -1 */
function openDayOf(raw: unknown): { day: number; sec: number } | null {
  if (!raw || typeof raw !== 'object') return null;
  const od = (raw as { open_day?: unknown }).open_day;
  if (!od || typeof od !== 'object') return null;
  const map = od as Record<string, unknown>;
  const day = toNum(map['0'] ?? map[0]);
  const sec = toNum(map['1'] ?? map[1]);
  if (day <= 0) return null;
  return { day, sec };
}

/**
 * 解析本活动当前期数与开关状态。
 * 依据见文件头「六、活动开关」。
 */
export function resolveTerm(ctx: GameContext): TermInfo {
  const data = ctx.world.deps.data;
  const now = ctx.world.now();
  const openTime = toNum(ctx.world.deps.config.openTime);
  const terms = data
    .records<ActivityTermRow>('activity_data', '2')
    .filter((t) => toNum(t.activity_id) === ACTIVITY_ID)
    .map((t) => ({ id: toNum(t.id), start: openDayOf(t.start_time), end: openDayOf(t.end_time) }))
    .filter((t) => t.start && t.end)
    .sort((a, b) => (a.start as { day: number }).day - (b.start as { day: number }).day);

  const firstId = terms.length > 0 ? terms[0].id : 0;

  /**
   * ★ 没有开服时间锚点 → **常开**（本服现状，理由见文件头）。
   *   不这么做的话 `getTheServerDay()` ≈ 2 万天，任何一期都对不上，玩法永远关闭。
   */
  if (openTime <= 0) {
    return {
      uniqueId: firstId,
      status: ActivityStatus.open,
      endTime: now + OPEN_FALLBACK_WINDOW,
      closeTime: now + OPEN_FALLBACK_WINDOW + SETTLE_WINDOW,
    };
  }

  const tsOf = (d: { day: number; sec: number }): number => openTime + (d.day - 1) * 86400 + d.sec;
  for (const t of terms) {
    const start = tsOf(t.start as { day: number; sec: number });
    const end = tsOf(t.end as { day: number; sec: number });
    if (now >= start && now <= end) {
      return { uniqueId: t.id, status: ActivityStatus.open, endTime: end, closeTime: end + SETTLE_WINDOW };
    }
    /** 期结束后 1 天 = 结算期（客户端显示 `close_time` 倒计时） */
    if (now > end && now <= end + SETTLE_WINDOW) {
      return { uniqueId: t.id, status: ActivityStatus.end, endTime: end, closeTime: end + SETTLE_WINDOW };
    }
  }
  const previous = terms.filter(t => tsOf(t.end!) < now).at(-1);
  return { uniqueId: previous?.id ?? firstId, status: ActivityStatus.close2,
    endTime: previous ? tsOf(previous.end!) : 0, closeTime: previous ? tsOf(previous.end!) + SETTLE_WINDOW : 0 };
}

/** Real scheduled terms only: no rolling-window rewards in the openTime=0 fallback. */
export function settleActBs(world: World): void {
  const opened = toNum(world.deps.config.openTime);
  if (opened <= 0) return;
  const repo = world.deps.repo, data = world.deps.data, now = world.now();
  const ended = new Set(data.records<ActivityTermRow>('activity_data', '2')
    .filter(t => toNum(t.activity_id) === ACTIVITY_ID && openDayOf(t.end_time))
    .filter(t => { const end = openDayOf(t.end_time)!; return now > opened + (end.day - 1) * 86400 + end.sec; })
    .map(t => toNum(t.id)));
  if (!ended.size) return;
  const groups = new Map<string, { term: number; zone: number; rows: { rid: number; score: number; time: number }[] }>();
  for (const row of repo.allRoles(toNum(world.deps.config.zoneId) || 1)) {
    const player = world.getOnline(row.rid)?.player;
    const save = player?.peek<ActBsSave>('actBs') ?? repo.loadModule<Partial<ActBsSave>>(row.rid, 'actBs', {});
    const term = toNum(save.uniqueId), zone = toNum(row.zone_id) || 1;
    const key = `actBs:settled:${term}:${zone}`;
    if (!ended.has(term) || repo.getGlobal(key) || toNum(save.score) < baseVal(data, 'rank_score', 1000)) continue;
    const group = groups.get(key) ?? { term, zone, rows: [] };
    group.rows.push({ rid: row.rid, score: toNum(save.score), time: toNum(save.scoreTime) });
    groups.set(key, group);
  }
  const rewards = data.records<RankRewardRow>('year_beast_data', 'rank').filter(r => toNum(r.type) === 1);
  for (const [key, group] of groups) {
    const notices: { rid: number; id: number }[] = [];
    repo.transaction(() => {
      if (repo.getGlobal(key)) return;
      group.rows.sort((a, b) => b.score - a.score || a.time - b.time || a.rid - b.rid);
      group.rows.forEach((row, index) => {
        const rank = index + 1, reward = rewards.find(r => rank >= toNum(r.low) && rank <= toNum(r.up));
        if (!reward) return;
        const attach = { assets: [] as { type: number; val: number }[], items: [] as { base_id: number; bind: number; quantity: number }[] };
        for (const desc of parseDescriptors(reward.award)) {
          if (desc.type !== 'gain') continue;
          if (desc.label === 'item') attach.items.push({ base_id: Number(desc.base_id), bind: Number(desc.bind ?? 1), quantity: Number(desc.num) });
          else { const attr = labelToAttr(desc.label); if (attr === undefined) throw new Error(`单骑救主奖励资源无效: ${desc.label}`); attach.assets.push({ type: attr, val: Number(desc.num) }); }
        }
        if (!attach.assets.length && !attach.items.length) return;
        const id = repo.addMail({ rid: row.rid, title: `单骑救主排名奖励 第${group.term}期`,
          content: `本次单骑救主本服积分排名第${rank}名，获得${row.score}积分。`, sender: '系统',
          items: JSON.stringify(attach), created_at: now, expire_at: now + 30 * 86400 });
        notices.push({ rid: row.rid, id });
      });
      repo.setGlobal(key, JSON.stringify({ at: now, participants: group.rows.length }));
    });
    for (const notice of notices) pushMailList(world,notice.rid);
  }
}

/* ------------------------------------------------------------------ */
/* BUFF 选择                                                           */
/* ------------------------------------------------------------------ */

/** 已解锁的组（1..K 前缀；`unlock_lev <= difficultyLev`） */
function unlockedGroups(data: GameData, difficultyLev: number): number[] {
  const out: number[] = [];
  for (const g of groupOrder(data)) {
    if (g.unlockLev > difficultyLev) break;
    out.push(g.group);
  }
  return out;
}

/**
 * `R19201.buff_list` —— ★ **按组下标**的数组（下标 0 = 组 1）。
 * 只下发「已解锁的组」前缀；`id = 0` 表示该组没选。
 */
function buffListProto(data: GameData, save: ActBsSave): { id: number }[] {
  const groups = unlockedGroups(data, save.difficultyLev);
  const out: { id: number }[] = [];
  for (const g of groups) {
    const sel = toNum(save.buffs[String(g)]);
    const row = sel > 0 ? buffsOf(data)[String(sel)] : undefined;
    /** 校验：buff 存在、组号对得上、已解锁（配置改了也不会串档） */
    const valid = row && toNum(row.group) === g && toNum(row.unlock_lev) <= save.difficultyLev;
    out.push({ id: valid ? sel : 0 });
  }
  return out;
}

/** 把「组 -> 已选 buff id」整理成 `{group, row}` 列表（只含合法项） */
function selectedRows(data: GameData, save: ActBsSave): { group: number; row: BuffRow }[] {
  const out: { group: number; row: BuffRow }[] = [];
  for (const g of unlockedGroups(data, save.difficultyLev)) {
    const id = toNum(save.buffs[String(g)]);
    if (id <= 0) continue;
    const row = buffsOf(data)[String(id)];
    if (row && toNum(row.group) === g) out.push({ group: g, row });
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* BOSS                                                                */
/* ------------------------------------------------------------------ */

/** 从 `base.show_figure`（hero_base_id）反查 `unit_data.unit` 里的 BOSS 单位 id */
function bossUnitId(data: GameData): number {
  const figure = baseVal(data, 'show_figure', 505010);
  const units = data.sheet<{ id?: unknown; hero_base_id?: unknown }>('unit_data', 'unit');
  for (const row of Object.values(units)) {
    if (toNum(row.hero_base_id) === figure) return toNum(row.id);
  }
  return FALLBACK_BOSS_UNIT;
}

/** 从配置文案里取百分比：`"BOSS造成的伤害增加50%"` -> 50 */
function pctFromEffect(row: BuffRow): number {
  const m = String(row.effect ?? '').match(/(\d+)\s*%/);
  return m ? toNum(m[1]) : 0;
}

export interface BossBuffPlan {
  damagePct: number;
  hpPct: number;
  maxOutputs: number;
  minRealm: number;
  initialAngerCount: number;
  ours: NonNullable<BattleUnit['challenge']>;
  boss: NonNullable<BattleUnit['challenge']>;
}

/** Every configured group has a real restriction or simulation effect. */
export function bossBuffPlan(data: GameData, save: ActBsSave): BossBuffPlan {
  const plan: BossBuffPlan = { damagePct: 0, hpPct: 0, maxOutputs: 6, minRealm: 0, initialAngerCount: 0,
    ours: { buffIds: [] }, boss: { buffIds: [] } };
  for (const { group, row } of selectedRows(data, save)) {
    const effect = String(row.effect ?? '');
    const pct = pctFromEffect(row);
    const count = toNum(effect.match(/(\d+)名/)?.[1]);
    switch (group) {
      case 1: plan.ours.roundHpLossPct = pct; break;
      case 2: plan.maxOutputs = count; break;
      case 3: plan.minRealm = count; break;
      case 4: plan.damagePct = pct; plan.boss.damagePct = pct; break;
      case 5: plan.hpPct = pct; break;
      case 6: plan.boss.roundAnger = toNum(effect.match(/怒气\+(\d+)/)?.[1]); break;
      case 7: plan.ours.normalAngerCut = toNum(effect.match(/回复-(\d+)/)?.[1]); break;
      case 8: plan.initialAngerCount = count; break;
      case 9: plan.ours.healCutPct = pct; break;
      case 10: plan.ours.physicalCutPct = pct; break;
      case 11: plan.ours.magicCutPct = pct; break;
      default: throw new Error(`未实现的单骑救主难度组 ${group}`);
    }
    const bid = toNum(row.buff_id);
    if (bid > 0 && group !== 8) (group === 4 || group === 6 ? plan.boss : plan.ours).buffIds!.push(bid);
  }
  return plan;
}

export function challengeFormationError(data: GameData, units: BattleUnit[], plan: BossBuffPlan): string {
  if (!units.length) return '请先设置挑战阵容';
  // Native career names: 1=输出, 2=控制, 3=肉盾, 4=辅助.
  const bases = data.sheet<{ career?: unknown }>('hero_data', 'heroBase');
  if (units.filter(u => toNum(bases[String(u.base_id)]?.career) === 1).length > plan.maxOutputs)
    return `当前难度最多上阵${plan.maxOutputs}名输出武将`;
  const realms = new Map<number, number>();
  for (const u of units) if (u.realm > 0) realms.set(u.realm, (realms.get(u.realm) ?? 0) + 1);
  if (Math.max(0, ...realms.values()) < plan.minRealm) return `当前难度至少上阵${plan.minRealm}名同一阵营武将`;
  return '';
}

/* ------------------------------------------------------------------ */
/* 排行榜                                                              */
/* ------------------------------------------------------------------ */

export interface ActBsRankRow {
  rank: number;
  roleId: number;
  name: string;
  lev: number;
  zoneId: number;
  score: number;
  scoreTime: number;
  looks: { key: number; val: number; str: string }[];
}

/**
 * 本服排行（含离线玩家）。
 * 规则 lang 544:「积分达到 1000 分才会上榜」→ 门槛 = `base.rank_score`；
 * 同分按「先达成时间」靠前 → 用 `save.scoreTime` 升序兜底。
 */
export function collectRank(ctx: GameContext): { rows: ActBsRankRow[]; mine: number } {
  const data = ctx.world.deps.data;
  const threshold = baseVal(data, 'rank_score', 1000);
  const limit = Math.max(1, baseVal(data, 'show_rank_num', 100));
  const all: ActBsRankRow[] = [];
  const term = resolveTerm(ctx);
  const zone = toNum(ctx.session.player?.row.zone_id) || 1;
  for (const e of ctx.world.rankEntries()) {
    const p = e.player;
    /** ★ 只读、不 rollover（离线玩家是临时 Player，rollover 会写内存脏数据） */
    const save = p.peek<ActBsSave>('actBs') ?? ctx.world.deps.repo.loadModule<Partial<ActBsSave>>(p.rid, 'actBs', {});
    if (toNum(p.row.zone_id) !== zone || toNum(save.uniqueId) !== term.uniqueId || toNum(save.score) < threshold) continue;
    all.push({
      rank: 0,
      roleId: p.rid,
      name: p.name,
      lev: toNum(p.row.lev) || 1,
      zoneId: toNum(p.row.zone_id) || 1,
      score: toNum(save.score),
      scoreTime: toNum(save.scoreTime),
      looks: buildLooks(p),
    });
  }
  all.sort((a, b) => (b.score - a.score) || (a.scoreTime - b.scoreTime) || (a.roleId - b.roleId));
  const mine = ctx.session.player
    ? all.findIndex((r) => r.roleId === (ctx.session.player as Player).rid) + 1
    : 0;
  const rows = all.slice(0, limit);
  rows.forEach((r, i) => (r.rank = i + 1));
  return { rows, mine };
}

/* ------------------------------------------------------------------ */
/* 模块                                                                */
/* ------------------------------------------------------------------ */

export class ActBsModule implements GameModule {
  /** 存档 key（同时是 `player.markDirty` 的模块名） */
  readonly name = 'actBs';

  register(reg: ModuleRegistrar): void {
    const on = (cmd: number, handler: (ctx: GameContext) => void) => reg.on(cmd, ctx => { settleActBs(ctx.world); handler(ctx); });
    /** 面板数据（空包） */
    on(NProto.S19201, (ctx) => this.onInfo(ctx));
    /** 选择 / 取消 BUFF（★ 没有回包，服务端存完要主动回推 19201） */
    on(NProto.S19202, (ctx) => this.onSelectBuff(ctx));
    /** 开打（布阵保存成功后客户端发它） */
    on(NProto.S19203, (ctx) => this.onChallenge(ctx));
    /** 领积分宝箱 */
    on(NProto.S19205, (ctx) => this.onClaimBox(ctx));
    /** 排行 */
    on(NProto.S19206, (ctx) => this.onRank(ctx));
    /** 我的排名 */
    on(NProto.S19207, (ctx) => this.onMyRank(ctx));
    /** 买挑战次数 */
    on(NProto.S19208, (ctx) => this.onBuyEnter(ctx));
  }

  /**
   * 进场：只做每日重置 + **主动推 `19201`**。
   *
   * ★★ 必须主动推：客户端 `ActBsCtrl.reqDataBeforeEnter = function () {}`（空函数），
   *    登录时**不会**自己拉数据；而城市里的「单骑救主」按钮只在 `scmd19201` 里
   *    `addAcivityBtn(NCityConst.EActivityId.actBs)` 才会出现。
   *    不推 = 按钮永不出现 = 玩家说"打不开"。
   */
  onEnter(ctx: GameContext): void {
    settleActBs(ctx.world);
    const player = ctx.session.player;
    if (!player) return;
    const save = getActBsSave(player);
    this.rollover(ctx, player, save);
    this.pushInfo(ctx, save);
  }

  /* ----------------------------- 19201 ----------------------------- */

  private onInfo(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const save = getActBsSave(player);
    this.rollover(ctx, player, save);
    this.pushInfo(ctx, save);
  }

  /** 组 `R19201` 全量快照（字段顺序/口径严格照协议表，别加客户端不读的字段） */
  private pushInfo(ctx: GameContext, save: ActBsSave): void {
    const data = ctx.world.deps.data;
    const term = resolveTerm(ctx);
    ctx.session.send(NProto.R19201, {
      unique_id: save.uniqueId,
      activity_status: term.status,
      end_time: term.endTime,
      close_time: term.closeTime,
      score: save.score,
      difficulty_lev: save.difficultyLev,
      remain_enter_num: save.remainEnter,
      remain_buy_num: save.remainBuy,
      buff_list: buffListProto(data, save),
      box_type: save.boxType,
      /**
       * `kf_status`：1 = 跨服模式（客户端 `opRankRw` 据此选 `rank.type=2` 的跨服奖励）。
       * 本服没有跨服组（`base.kf_*` 那几个开服天数/DAU 条件也无从判定）→ 固定 **0 = 本服**，
       * 正好对应规则 lang 544 第 2 条「若区服未满足进入跨服组匹配条件，则参与为本服排行榜」。
       */
      kf_status: 0,
    });
  }

  /* ----------------------------- 19202 ----------------------------- */

  private onSelectBuff(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const data = ctx.world.deps.data;
    const current = getActBsSave(player);
    this.rollover(ctx, player, current);
    const save = structuredClone(current);

    /** `ActBsConst.ESel`：1 = sel / 0 = del */
    const opera = toNum(ctx.data.opera_type);
    const id = toNum(ctx.data.buff_id);
    const row = buffsOf(data)[String(id)];
    if (!row || !Number.isSafeInteger(id) || (opera !== 0 && opera !== 1) || resolveTerm(ctx).status !== ActivityStatus.open) {
      ctx.session.send(NProto.R19202, { res: 0, msg: '难度选择无效或活动未开启' });
      this.pushInfo(ctx, current);
      return;
    } else {
      const group = toNum(row.group);
      const unlocked = toNum(row.unlock_lev) <= save.difficultyLev;
      if (!unlocked) {
        ctx.session.send(NProto.R19202, { res: 0, msg: '尚未解锁该难度' });
        this.pushInfo(ctx, current);
        return;
      } else if (opera === 1) {
        /** 一组只能选一个 → 直接覆盖 */
        save.buffs[String(group)] = id;
      } else if (toNum(save.buffs[String(group)]) === id) {
        delete save.buffs[String(group)];
      }
    }
    /**
     * ★★★ **必须回 `R19202`**（2026-10-04 补：协议表原来根本没有这条 ⇒ 客户端永远 loading）。
     *
     * 客户端原文（`main.beautified.js` ActBsCtrl）：
     * ```js
     * this.aNetLit(19202, this.scmd19202)                     // ★ 注册了回包监听
     * e.prototype.scmd19202 = function (t) { var e = t.netData;
     *     if (e) return e.res == NNetConst.errorCode.fail … }  // ★ 会读 res
     * ```
     * 而网关的 `defaultReply` 要求 `proto.recvSchema(19202)` 存在，不存在就**不回包**
     * ⇒ 客户端一直等 ⇒ **永远 loading**（`docs/re/self-audit.md` §2.3 专门记过这一条）。
     * 已给 `recv.json` 补上 `19202 {res,msg}`（字段口径与同族 `19203/19205/19208` 一致）✓
     */
    try { player.commitMutation(() => player.set('actBs', save)); }
    catch (error) {
      ctx.world.log.error(`单骑救主选择保存失败 rid=${player.rid}: ${String(error)}`);
      ctx.session.send(NProto.R19202, { res: 0, msg: '选择保存失败，请重试' });
      return;
    }
    ctx.session.send(NProto.R19202, { res: 1, msg: '' });
    /**
     * ★★ 主动回推 `19201`：客户端选完只关了增益子界面、不重建主面板
     *    （`ActBsBfRd.clkConfirm` → `closeView`），本地 `bsDt.bfDts` 也不会变
     *    → 不回推的话增益格子不刷新、开打时也带不上。
     */
    this.pushInfo(ctx, save);
  }

  /* ----------------------------- 19203 ----------------------------- */

  /**
   * 开打。
   *
   * 流程：校验活动/次数 → 定选择 → 造 BOSS → `makeBattleRecord` →
   *       按胜负结算（★ 输了不扣次数）→ 推 `19203`(受理) + `19204`(结算) + `19201`(刷新) + `14002`(战报)。
   *
   * ★ 顺序：`19204` 必须**在 `14002` 之前**——客户端的 `opActBsSucc()` 在战报播完后
   *   立刻读 `ActBsCtrl._rslDt`（由 `scmd19204` 填），晚了结算面板就是空的。
   */
  private onChallenge(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const data = ctx.world.deps.data;
    const current = getActBsSave(player);
    this.rollover(ctx, player, current);
    const save = structuredClone(current);

    const term = resolveTerm(ctx);
    if (term.status !== ActivityStatus.open) {
      ctx.session.send(NProto.R19203, { res: 0, msg: '活动未开启' });
      return;
    }
    if (save.remainEnter <= 0) {
      /** lang 547「挑战次数不足」（客户端本地也会拦一次，这里兜底） */
      ctx.session.send(NProto.R19203, { res: 0, msg: '挑战次数不足' });
      return;
    }

    /** 客户端本次提交的 BUFF 清单（下标 = 组号-1；见文件头坑 1）。服务端已存的选择为准，提交值做覆盖/清除 */
    if (!this.mergeSubmitted(data, save, ctx.data.buff_list as { id?: unknown }[] | undefined)) {
      ctx.session.send(NProto.R19203, { res: 0, msg: '提交的难度选择无效' });
      return;
    }

    const selected = selectedRows(data, save);
    const runLev = selected.reduce((a, s) => a + toNum(s.row.buff_lev), 0);
    const runScore = baseVal(data, 'base_score', 100) + selected.reduce((a, s) => a + toNum(s.row.score), 0);
    const plan = bossBuffPlan(data, save);
    const positions = getFormationFor(player, ACT_BS_FORMATION_SIGN);
    const ours = ourUnits(ctx, player, undefined, ACT_BS_FORMATION_SIGN, positions);
    const formationError = challengeFormationError(data, ours, plan);
    if (formationError) { ctx.session.send(NProto.R19203, { res: 0, msg: formationError }); return; }
    for (const unit of ours) unit.challenge = structuredClone(plan.ours);
    // Sample without replacement; the selected actors and opening anger are in the record.
    const candidates = [...ours];
    for (let n = 0; n < plan.initialAngerCount && candidates.length; n++) {
      const unit = candidates.splice(randomInt(candidates.length), 1)[0];
      unit.anger = Math.max(0, unit.anger - 2);
      unit.challenge!.buffIds!.push(31027);
    }

    /** 敌方 = `unit_data.unit[20001]` 荒山魔主（从 `base.show_figure` 反查，见文件头「五、战斗」） */
    const unitId = bossUnitId(data);
    const foes: FoeBrief[] = unitHeroes(data, unitId).map((u) => ({
      base_id: toNum(u.hero_base_id),
      lev: toNum(u.lev) || 1,
      star: toNum(u.star) || 1,
      wake_lev: toNum(u.wake_lev),
      pos: toNum(u.pos) || 1,
      hpPct: plan.hpPct,
    }));
    const enemies = enemyUnitsFromBriefs(ctx, foes);
    if (!enemies.length) { ctx.session.send(NProto.R19203, { res: 0, msg: '首领配置不可用' }); return; }
    for (const unit of enemies) unit.challenge = structuredClone(plan.boss);

    const record = makeBattleRecord(ctx, player, {
      type: ROUND_FIGHT_TYPE_ACT_BS,
      formationSign: ACT_BS_FORMATION_SIGN,
      positions,
      maxRounds: baseVal(data, 'max_round', 10),
      ourUnits: ours,
      foeUnits: enemies,
      /** 给了 `foes` 就不读它（只有没给 foes 时才去主线 `main_guard_data` 取怪） */
      stageId: 0,
      sceneId: FIGHT_SCENE,
      foes,
      foeName: unitName(data, unitId) || '荒山魔主',
    });
    const win = toNum(record.result) === 1;

    const oldLev = save.difficultyLev;
    let addLev = 0;
    let addScore = 0;
    const unlockIds: number[] = [];
    if (win) {
      /** lang 538:「挑战失败不扣除次数」→ 只有赢了才扣 */
      save.remainEnter = Math.max(0, save.remainEnter - 1);
      addScore = runScore;
      const newLev = Math.max(oldLev, runLev);
      addLev = newLev - oldLev;
      save.difficultyLev = newLev;
      save.score += addScore;
      save.scoreTime = ctx.world.now();
      /** 新解锁的 BUFF（`unlock_lev` 落在 (旧, 新] 区间）→ 客户端结算面板「解锁BUFF」 */
      for (const row of Object.values(buffsOf(data))) {
        const ul = toNum(row.unlock_lev);
        if (ul > oldLev && ul <= save.difficultyLev) unlockIds.push(toNum(row.id));
      }
    }
    try { player.commitMutation(() => player.set('actBs', save)); }
    catch (error) {
      ctx.world.log.error(`单骑救主结算保存失败 rid=${player.rid}: ${String(error)}`);
      ctx.session.send(NProto.R19203, { res: 0, msg: '结算保存失败，请重试' });
      return;
    }

    /** 受理（`R19203` 只有 res/msg；客户端 `scmd19203` 失败才弹错） */
    ctx.session.send(NProto.R19203, { res: 1, msg: '' });
    /** 结算（先于战报，见方法头注释） */
    ctx.session.send(NProto.R19204, {
      is_win: win ? 1 : 0,
      difficulty_lev: save.difficultyLev,
      add_lev: addLev,
      add_score: addScore,
      unlock_buff_list: unlockIds.map((id) => ({ id })),
    });
    /**
     * ★ 主动补推 `19201`：客户端打完战斗回到本面板时**不会重新拉数据**
     *   （`ActBsCtrl.exeActBsUi` 只在界面创建时跑），不补推的话
     *   挑战次数 / 累计积分 / 宝箱红点全是旧的。
     */
    this.pushInfo(ctx, save);
    /** 战报最后推（与 `dungeon.ts` 同口径：先回"受理"再推战报） */
    ctx.session.send(NProto.R14002, record as unknown as Record<string, unknown>);

    ctx.world.log.info(
      `单骑救主挑战 rid=${player.rid} ${win ? '胜' : '负'} 难度${oldLev}->${save.difficultyLev}` +
        `(+${addLev}) 积分+${addScore}(累计${save.score}) 剩余次数${save.remainEnter} ` +
        `选BUFF[${selected.map((s) => `${s.group}:${toNum(s.row.id)}`).join(',') || '-'}] ` +
        `BOSS加成[伤害+${plan.damagePct}% 血+${plan.hpPct}%] ` +
        `回合=${toNum(record.round)} 敌${toNum((record.role_list?.[1] as { hero_list?: unknown[] })?.hero_list?.length)}人`
    );
  }

  /**
   * 把客户端提交的 `buff_list` 合并进存档。
   *
   * 下标 `i` 对应组 `i+1`（客户端 `scmd19201` 就是这么解释服务端下发的数组的）：
   *   - `id > 0` 且该 buff 合法+已解锁 → 覆盖它所在组
   *   - `id == 0` → 清空组 `i+1`（客户端没选/已取消；最后一个下标是"下一档待解锁"的占位行，清了也无害）
   */
  private mergeSubmitted(data: GameData, save: ActBsSave, list: { id?: unknown }[] | undefined): boolean {
    if (list === undefined) return true;
    if (!Array.isArray(list) || list.length > groupOrder(data).length) return false;
    const unlocked = new Set(unlockedGroups(data, save.difficultyLev));
    const sheet = buffsOf(data);
    const next: Record<string, number> = { ...save.buffs };
    for (const [i, it] of list.entries()) {
      const id = Number(it?.id);
      const group = i + 1;
      if (!Number.isSafeInteger(id) || id < 0) return false;
      if (id > 0) {
        const row = sheet[String(id)];
        if (!row || toNum(row.group) !== group || !unlocked.has(group)) return false;
        next[String(group)] = id;
      } else if (unlocked.has(group)) {
        delete next[String(group)];
      }
    }
    save.buffs = next;
    return true;
  }

  /* ----------------------------- 19205 ----------------------------- */

  /**
   * 领积分宝箱。
   *
   * 客户端 `ActBsCtrl.opAwBox`：
   * ```js
   * if (this.bsDt.isGot) this.send19205();        // isGot = score >= 下一档 score_condition
   * else { showView(actBsAw) … }                  // 不满足只是打开列表看（点格子提示 lang 535）
   * ```
   * `box_type` = **已领取档数**（`cAwCfg = gAwCfgByBoxLv(box_type)`、`nAwCfg = gAwCfgByBoxLv(box_type+1)`）。
   */
  private onClaimBox(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const data = ctx.world.deps.data;
    const save = getActBsSave(player);
    this.rollover(ctx, player, save);

    const nextIdx = save.boxType + 1;
    const row = scoreBoxOf(data)[String(nextIdx)];
    if (!row) {
      ctx.session.send(NProto.R19205, { res: 0, msg: '积分奖励已全部领取' });
      return;
    }
    if (save.score < toNum(row.score_condition)) {
      /** lang 535「当前累计积分不足」 */
      ctx.session.send(NProto.R19205, { res: 0, msg: '当前累计积分不足' });
      return;
    }
    let got: ReturnType<typeof grantByDesc>;
    try {
      got = player.commitMutation(() => {
        save.boxType = nextIdx;
        player.markDirty('actBs');
        return grantByDesc(player, row.box_award);
      });
    } catch (error) {
      ctx.world.log.error(`单骑救主宝箱保存失败 rid=${player.rid}: ${String(error)}`);
      ctx.session.send(NProto.R19205, { res: 0, msg: '奖励保存失败，请重试' });
      return;
    }
    ctx.session.send(NProto.R19205, { res: 1, msg: '' });
    pushGainPopup(ctx.session, got);
    /** 主动刷新：`box_type`/`isGot` 变了，客户端不会自己重拉 */
    this.pushInfo(ctx, save);
    ctx.world.log.info(
      `单骑救主领宝箱 rid=${player.rid} 第${nextIdx}档(需${toNum(row.score_condition)}分) ` +
        `道具${got.items.map((i) => `${i.base_id}x${i.num}`).join('+') || '-'} ` +
        `资源${got.assets.map((a) => `${a.label}x${a.num}`).join('+') || '-'}`
    );
  }

  /* ----------------------------- 19206/19207 ----------------------------- */

  private onRank(ctx: GameContext): void {
    if (ctx.session.player) this.rollover(ctx, ctx.session.player, getActBsSave(ctx.session.player));
    const { rows, mine } = collectRank(ctx);
    const me = ctx.session.player;
    ctx.session.send(NProto.R19206, {
      rank_list: rows.map((r) => ({
        rank: r.rank,
        zone_id: r.zoneId,
        role_id: r.roleId,
        name: r.name,
        lev: r.lev,
        score: r.score,
        looks: r.looks,
      })),
      my_rank: mine,
      my_score: me ? getActBsSave(me).score : 0,
    });
  }

  private onMyRank(ctx: GameContext): void {
    if (ctx.session.player) this.rollover(ctx, ctx.session.player, getActBsSave(ctx.session.player));
    const { mine } = collectRank(ctx);
    ctx.session.send(NProto.R19207, { my_rank: mine });
  }

  /* ----------------------------- 19208 ----------------------------- */

  /**
   * 花元宝买一次挑战次数。
   *
   * 客户端 `addNums`：
   * ```js
   * if (resBC <= 0) shLang("533");              // 剩余可购买次数不足
   * if (resFC >= maxFC) shLang("534");          // 挑战次数已达上限
   * str = format(gLang("532"), 100)             // 提示文案里**写死 100**，与 buy.gold 一致
   * 确认后 send19208()
   * ```
   * `scmd19208` 成功后客户端自己 `resBC-- / resFC++`（不回包也给），这里以服务端为准再回推一次。
   */
  private onBuyEnter(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const data = ctx.world.deps.data;
    const save = getActBsSave(player);
    this.rollover(ctx, player, save);
    if (resolveTerm(ctx).status !== ActivityStatus.open) {
      ctx.session.send(NProto.R19208, { res: 0, msg: '活动未开启' });
      return;
    }

    const maxFC = baseVal(data, 'fight_max_times', 2);
    if (save.remainBuy <= 0) {
      ctx.session.send(NProto.R19208, { res: 0, msg: '剩余可购买次数不足' });
      return;
    }
    if (save.remainEnter >= maxFC) {
      ctx.session.send(NProto.R19208, { res: 0, msg: '挑战次数已达上限' });
      return;
    }
    /** 第 n 次购买的价格：`buy` 表只有 `1~99 -> 100 元宝` 一行（客户端提示也写死 100） */
    const dailyBuy = baseVal(data, 'daily_buy_times', 5);
    const nth = Math.max(1, dailyBuy - save.remainBuy + 1);
    const row = buyRowsOf(data).find(
      (b) => nth >= toNum(b.min_count) && nth <= toNum(b.max_count)
    );
    const cost = toNum(row?.gold);
    if (cost <= 0) {
      ctx.session.send(NProto.R19208, { res: 0, msg: '购买配置缺失' });
      return;
    }
    let paid = false;
    try {
      paid = player.commitMutation(() => {
        if (!costByDesc(player, [{ type: 'loss', label: 'gold', num: cost }])) return false;
        save.remainBuy -= 1;
        save.remainEnter += 1;
        player.markDirty('actBs');
        return true;
      });
    } catch (error) {
      ctx.world.log.error(`单骑救主购买保存失败 rid=${player.rid}: ${String(error)}`);
      ctx.session.send(NProto.R19208, { res: 0, msg: '购买保存失败，请重试' });
      return;
    }
    if (!paid) {
      ctx.session.send(NProto.R19208, { res: 0, msg: '元宝不足' });
      return;
    }
    ctx.session.send(NProto.R19208, { res: 1, msg: '' });
    this.pushInfo(ctx, save);
    ctx.world.log.info(
      `单骑救主买次数 rid=${player.rid} 第${nth}次 -${cost}元宝 ` +
        `剩余购买${save.remainBuy} 挑战${save.remainEnter}/${maxFC}`
    );
  }

  /* ----------------------------- 每日重置 ----------------------------- */

  /**
   * 跨天重置（规则 lang 538）：
   * - 挑战次数 = `fight_max_times`（每天 2 次）
   * - 购买次数 = min(`max_stay_times`, 旧值 + `daily_buy_times`)（每天 +5，最多累计 10）
   * - 累计积分/难度/宝箱/已选 BUFF **不重置**（规则 lang 542:「累计积分…不会被消耗」）
   */
  private rollover(ctx: GameContext, player: Player, save: ActBsSave): boolean {
    const data = ctx.world.deps.data;
    const term = resolveTerm(ctx);
    if (term.uniqueId > 0 && save.uniqueId !== term.uniqueId && term.status !== ActivityStatus.close2) {
      player.commitMutation(() => {
        if (save.uniqueId > 0) Object.assign(save, { score: 0, difficultyLev: 0, boxType: 0, buffs: {}, scoreTime: 0, dayKey: '', remainEnter: -1, remainBuy: -1 });
        save.uniqueId = term.uniqueId;
        player.markDirty('actBs');
      });
    }
    const key = todayKey(ctx.world.now());
    const maxFC = baseVal(data, 'fight_max_times', 2);
    const maxStay = baseVal(data, 'max_stay_times', 10);
    const dailyBuy = baseVal(data, 'daily_buy_times', 5);
    /** 首次建档：直接给满 */
    if (save.dayKey === '' && save.remainEnter < 0) {
      save.dayKey = key;
      save.remainEnter = maxFC;
      save.remainBuy = dailyBuy;
      player.markDirty('actBs');
      return true;
    }
    if (save.dayKey === key) {
      /** 老存档兜底：次数为负说明没初始化过 */
      if (save.remainEnter < 0) {
        save.remainEnter = maxFC;
        player.markDirty('actBs');
      }
      if (save.remainBuy < 0) {
        save.remainBuy = dailyBuy;
        player.markDirty('actBs');
      }
      return false;
    }
    const dayNumber = (date: string) => {
      const [y, m, d] = date.split('-').map(Number);
      return /^\d{4}-\d{2}-\d{2}$/.test(date) ? Date.UTC(y, m - 1, d) / 86400000 : NaN;
    };
    const gap = dayNumber(key) - dayNumber(save.dayKey);
    const days = Number.isFinite(gap) && gap > 0 ? gap : 1;
    save.dayKey = key;
    save.remainEnter = maxFC;
    save.remainBuy = Math.min(maxStay, Math.max(0, save.remainBuy) + dailyBuy * days);
    player.markDirty('actBs');
    ctx.world.log.info(`单骑救主每日重置 rid=${player.rid} 挑战${save.remainEnter} 可购买${save.remainBuy}`);
    return true;
  }
}
