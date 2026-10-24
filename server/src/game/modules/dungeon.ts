/**
 * 副本 / 历练（11021 总览, 11004 类型详情, 11001 进入, 11005 扫荡）。
 *
 *   11021 S{}                 -> R{dungeon_list[{type, enter_count, buy_count, pass, is_open, pass_limit}]}
 *   11004 S{type}             -> R{type, dungeon_list[{dungeon_id}],
 *                                  his_list[{dungeon_id, count, first_time, is_pass_award}],
 *                                  enter_count, buy_count, total_buy_count, today_pass, pass_limit}
 *   11001 S{dungeon_id}       -> R{res, msg}      进入/挑战副本（结算并记录）
 *   11005 S{dungeon_id}       -> R{res, msg}      扫荡（同结算，但要求已通关过一次）
 *
 * 数据来自 dungeon_data:
 *   baseConfig  3685 个副本 {id, name, type, pre_id, next_id, enter_conds, award, first_award, ...}
 *   typeConfig  11 个类型 {name, count, first_dun_id, deduct_type, privilege_count}
 *   costConfig  购买次数花费 {type, min_count, max_count, gold}
 */
import type { GameContext, GameModule, ModuleRegistrar } from '../types.ts';
import { NProto } from '../../protocol/consts.ts';
import type { Session } from '../session.ts';
import type { Player } from '../player.ts';
import { grantByDesc, checkConds, pushGainPopup, pushNotice, type GrantResult } from '../services/rewards.ts';
/** ★ 副本挑战也要打真战斗：战报生成 + 敌方阵容（`unit_data`） */
import { makeBattleRecord, ourUnits } from '../services/battle.ts';
import type { BattleRecord, BattleStageGroup, BattleTeamBonus, BattleUnit } from '../services/battle.ts';
import { unitHeroes, unitName } from '../services/units.ts';
import { findHero, HeroModule } from './hero.ts';
/** ★ 购买次数要扣元宝（`S11007`） */
import { addRes, getRes } from '../services/wallet.ts';
import { RES_ATTR } from '../services/attrs.ts';
/** ★ 日常任务进度上报（任务 11「日常副本」/ 15「九州秘境」） */
import { dailyTaskProgress, DAILY_TASK } from './dailyTask.ts';
/** ★ 助战（`S11031/S11033` 的 `assist_role_id`）：借哪个武将在「助战」面板里选 */
import { resolveSupport, restoreSupport, consumeSupport, type SupportSnapshot } from './help.ts';
import { hasPrivilege, PRIVILEGE } from './recharge.ts';
import { BagModule, StorageType } from './bag.ts';
import { computeFightCapacity } from './role.ts';
import { saveClear } from '../services/dungeonRecords.ts';
import { getTrialFormation } from './formation.ts';
import { dungeonTeam } from '../services/dungeonFormation.ts';
import { getDungeonSave as getSave } from '../services/dungeonState.ts';
import type { DungeonSave, EndlessRun } from '../services/dungeonState.ts';
import { settleTrialRanking, recordTrialRanking } from '../services/trialRanking.ts';
import { markSystemDirty } from '../services/systemSync.ts';
export { getDungeonSave } from '../services/dungeonState.ts';

interface DungeonRow {
  id: number;
  name?: string;
  type: number;
  pre_id?: number;
  next_id?: number;
  enter_conds?: unknown;
  award?: unknown;
  first_award?: unknown;
  pass?: number;
  /** 敌方单位 id（`unit_data.unit` / `unit_data.hero` 的键；**不是** `trial_data#2.unit_id`） */
  unit_id?: number;
  /** 关卡里程碑宝箱（只有 1010010/1010020/… 这些层有） */
  pass_award?: string;
  round?: number;
}

/** 兼容旧名字（`gm.ts` 的「重置每日次数」用） */
export const getDungeonSaveForReset = getSave;

/**
 * 某类型副本**每日可购买次数上限**（`vip_data#2` 的 `*_dungeon_buy` 那一列）。
 *
 * ★ 原来我照参考实现硬写了 99 —— 用户直接质疑「日常副本可以买的次数是 99？」✓ 他说得对。
 * 真实来源是 VIP 等级表（面板提示也写着"**提升 vip 可购买额外次数**"）：
 * ```
 * gold_dungeon_buy   (type 2 金币副本)  vip 0→0  1→0  2→1 … 6→2 … 10~13→3
 * exp_dungeon_buy    (type 3 经验副本)  同上
 * shilian_dungeon_buy(type 1 试练塔)    全等级 = 3   ← 和 hard_tower_data#4 的 3 档一致 ✓
 * jiuzhou_dungeon_buy(type 7 秘境)      全等级 = 2
 * zhenying_dungeon_buy(8~11 四国之路)    全等级 = 3
 * ```
 * 规则：取 `typeConfig[type].vip_buy_privilege` 对应的行里、`lev <= 玩家 VIP` 的**最大 value**
 * （表里每个等级都有行，取该等级的 value 即可；缺行时取更低等级的值兜底）。
 * 表里**没有**对应行 → 0（买不了，与"提升 vip 才能买"一致）。
 */
export function dungeonBuyCap(ctx: GameContext, type: number): number {
  const player = ctx.session.player;
  if (!player) return 0;
  const data = ctx.world.deps.data;
  const flag = String(
    data.sheet<{ vip_buy_privilege?: string }>('dungeon_data', 'typeConfig')[String(type)]
      ?.vip_buy_privilege ?? ''
  );
  if (!flag) return 0;
  const vip = Number(player.row.vip_lev ?? 0);
  let cap = 0;
  for (const row of Object.values(
    data.sheet<{ lev?: unknown; type?: unknown; value?: unknown }>('vip_data', '2')
  )) {
    if (String(row.type ?? '') !== flag) continue;
    if (Number(row.lev ?? 0) > vip) continue;
    cap = Math.max(cap, Number(row.value ?? 0));
  }
  return cap;
}

/**
 * 某类型下的副本 id 列表（按 id 升序）。
 * `过关斩将` 用它取 type=1 的 1200 层（1010001~1011200）。
 */
export function dungeonIdsOfType(ctx: GameContext, type: number): number[] {
  const rows = ctx.world.deps.data.records<{ id?: unknown; type?: unknown }>('dungeon_data', 'baseConfig');
  const out: number[] = [];
  for (const r of rows) {
    if (Number(r.type) !== type) continue;
    const id = Number(r.id ?? 0);
    if (id > 0) out.push(id);
  }
  return out.sort((a, b) => a - b);
}

/**
 * 某类型副本的每日可挑战次数。
 *
 * ★ 配置在 **`count`** 字段（`privilege_count` 是"**购买对应特权后额外**的次数"），
 *   且额外次数**只有持有特权时才加** —— 见 `PRIVILEGE_OF_FLAG`。
 *   `过关斩将` 的困难模式免费次数也按同一口径（`type=1`）对齐，故导出。
 */
export function dungeonDailyLimit(ctx: GameContext, type: number): number {
  const t = ctx.world.deps.data.sheet<{
    count?: number;
    privilege_count?: number;
    vip_buy_privilege?: string;
  }>('dungeon_data', 'typeConfig')[String(type)];
  const base = Number(t?.count ?? 0);
  const player = ctx.session.player;
  const giftId = player ? PRIVILEGE_OF_FLAG[String(t?.vip_buy_privilege ?? '')] : undefined;
  const extra = giftId && player && hasPrivilege(player, giftId) ? Number(t?.privilege_count ?? 0) : 0;
  return base + extra;
}

/**
 * 购买**第 `nth` 次**挑战次数的元宝花费（`costConfig` 的 `min_count~max_count` 档位）。
 *
 * ★ 入参口径是"**第几次购买**"（1 起）——
 *   `costConfig#1` 是 `{1:20, 2:30, 3:40, 4~99:50}`，第 1 次购买就应该是 20 元宝。
 *   档位表没覆盖时兜底 50（与参考实现一致）。
 */
export function dungeonBuyCostOfNth(ctx: GameContext, type: number, nth: number): number {
  const rows = ctx.world.deps.data.sheet<{
    type?: unknown;
    min_count?: unknown;
    max_count?: unknown;
    gold?: unknown;
  }>('dungeon_data', 'costConfig');
  for (const row of Object.values(rows)) {
    if (Number(row.type) !== type) continue;
    const min = Number(row.min_count ?? 0);
    const max = Number(row.max_count ?? 0);
    if (nth >= min && (max === 0 || nth <= max)) return Number(row.gold ?? 0);
  }
  return 50;
}

/**
 * 副本存档。
 *
 * ★★★ **任何一次写操作后都必须 `player.markDirty('dungeon')`**（2026-10-03 补）。
 *
 * ## 原来漏了这个 —— 副本进度**从来没落过盘**（真 bug，用户报的「跳关/进度乱」就是它）
 *
 * `Player.flush()` 只写 `dirty` 里的模块：
 * ```ts
 * flush() { for (const module of this.dirty) { … saveModule … } }
 * ```
 * 而 `dungeon` 模块**只在存档被创建时**被标记脏（`player.get()` 的工厂分支），
 * 之后 `fight()` 里写的 `his` / `todayPass` 全都在内存里，**一次都没写进数据库**。
 *
 * 现象（都能对上）：
 * ```
 * ① 每次重开游戏/刷新页面，副本进度回到上次落盘的状态 → 过关斩将的"当前层"来回跳
 * ② 同一关反复出现「首次=是」（his.count 又是 0）
 * ③ 顶号（login.ts 会 `prev.player.saveAll()` 再踢旧连接）救不回来 —— saveAll 也只写 dirty
 * ④ gm 的「重置每日次数」看起来"有效"，其实只是内存
 * ```
 * 现在所有写点都补了 `markDirty`：`fight()`（挑战/扫荡）、`onClaimPassAward()`、
 * `11307` 的普通购买（在 `rgman.ts` 里）、以及这里的跨天重置。
 */

/** 过关斩将（无尽副本）的 dungeon type —— 面板走 11030 协议 */
const ENDLESS_TYPE = 1;
/**
 * 一次「增益选择」覆盖几关（客户端玩法说明第 7 条 + 首通奖励每 5 关一档，两处都是 5）。
 *
 * ```js
 * // main.beautified.js:10578（ETCtrl.onClickWh，守卫荆州的「玩法说明」弹窗）
 * "7.进入挑战后玩家需要选择一种【增益效果】加强战斗能力，此后【每5关】会提供一次选择机会"
 * ```
 */
const ET_BUFF_SPAN = 5;

/** 客户端 `ETConst.MAXID_SGC`：trial_data 的档位上限（每 5 关一档，到 1000） */
const ET_MAX_ORDER = 1000;
/**
 * 助战类型：守卫荆州/试练塔 = `1`。
 * `EmbattleConst.embattleHelpType = { emdless: 1, expedition: 2, singCamp: 3 }`
 * （`reference/main.beautified.js:78064`）；`help.ts` 按 `type` 各存一份选择。
 */
const HELP_TYPE_ENDLESS = 1;

/**
 * ★★★ **守卫荆州（试练塔）的「增益」= `skill_buff_data.buffData` 的 10001~10009 这 9 条**
 *   （2026-10 从客户端实机截图 + 资源清单定案）。
 *
 * ## 为什么原来的 `[{id:1},{id:2},{id:3}]` 是错的（用户截图：3 张空白卡）
 *
 * 客户端 `ETBfRndr.dataChanged()`（`endlesstrial/ETBfRndrSk.exml` 的卡片渲染器）逐字读：
 * ```js
 * t.bBuff && (this.cp0.textFlow = HtmlUtil.parser(t.bBuff.name)), this.cp1.text = "";
 * var e = "buff/" + t.id + ".png";                     // ★ 图标名 = buff/{buff_id}.png
 * ResMgr.gInst().loadRemoteIcon(e, this.loadFinish, this);
 * ```
 * 而 `bBuff` 来自 `rv11033`：`o.bBuff = FightCtrl.gInst().getCurlModel().getBuffData(n.id)`
 * → `getBuffData` 读的是 **`skill_buff_data_json.buffData[id]`**（`main.beautified.js:78602`）：
 * ```js
 * e.prototype.getBuffData = function(t) {
 *   if (!this.m_buffConfig) { var e = ResMgr.gInst().getDefaultRes("skill_buff_data_json"); … }
 *   return this.m_buffConfig[t.toString()]
 * }
 * ```
 * `buffData` 里**根本没有 1/2/3 这三条**（最小 key = 101）⇒ `bBuff` 是 undefined
 * ⇒ 卡片连名字都不赋值，只剩皮肤 `ETBfRndrSk.exml` 里写死的
 * 「全体攻击 / 效果持续到下次增益项选择 / 选择并挑战」⇒ 三张完全一样的空卡。
 *
 * ## 为什么偏偏是 10001~10009
 * ```
 * 数据：skill_buff_data.buffData['10001'..'10009'] = 全体武将攻击/暴击/暴伤/被治疗/抗暴/
 *       伤害减免/气血回复/命中/防御 各 +10%（`eft_group: ""` = 没有特效组 → 不是战斗技能 buff，
 *       就是试练塔这种「全局增益」用的）
 * 图标：apk 资源清单里 `icon/buff/10001.png` … `icon/buff/10009.png` 一一对应
 *       （`buff/10010.png` 没有，所以 10010 那种「攻击+15%/减伤+15%」不在候选里）
 * ```
 * `ResMgr.loadRemoteIcon(path)` 内部是 `"assets/icon/" + path`（`main.beautified.js:162872`），
 * 所以客户端拼出来的 `buff/10001.png` 正好命中清单里的 `icon/buff/10001.png` ✓
 * 反向验证：`buff/101.png`、`buff/201.png`、`buff/301.png` **在清单里都不存在**
 * （清单里 `contains "buff"` 的只有 `game/skill_buff_data.json` + `effect/buff/1010xxx.*`），
 * 也就是说旧的占位 id **连图标都不可能显示出来**。
 */
const ET_BUFF_IDS: readonly number[] = [10001, 10002, 10003, 10004, 10005, 10006, 10007, 10008, 10009];

/** 上面那 9 条的成员判定（`buff_id` 是否合法 —— 非法就按"无增益"处理，但仍然照常开打） */
const ET_BUFF_ID_SET = new Set<number>(ET_BUFF_IDS);

/**
 * `trial_data` 的三张表（客户端 `trial_data_json`，`apk_src/assets/game/resource/config/b98b2f33.json`，逐字段一致）：
 * ```
 * '2' → 1000 关：{ id, name("第N关"), unit_id, award {coin, hero_exp} }
 * '3' → 200 档首通：{ award {item base_id 13 = 武将经验} }，key = 5,10,15…1000
 * '4' → 排行奖励：{ min, max, award }
 * ```
 * ★ **`trial_data#2` 的 key 是「第几关」序号（1..1000），不是 `dungeon_data` 的 id**
 *   （1 ↔ 1010001、63 ↔ 1010063）。客户端的关卡名/首通档位全按**序号**查（`getTriaGuanKa(sId)`），
 *   所以所有下发给客户端看的"关卡"字段都必须是序号，只有 `unit_data` 的 `unit_id` 是另一套。
 */
interface TrialStageRow {
  id?: unknown;
  name?: unknown;
  unit_id?: unknown;
  award?: unknown;
}

/** trial_data#2 的「第几关」→ 行（`trial_data` 表在配置里是 sheet `2`） */
function trialStages(ctx: GameContext): Record<string, TrialStageRow> {
  return ctx.world.deps.data.sheet<TrialStageRow>('trial_data', '2');
}

/**
 * `typeConfig.vip_buy_privilege` 标识 -> `PRIVILEGE` 里的特权 id。
 * 只有配了映射的类型才会「非特权不给额外次数」。
 * （其它类型的 `privilege_count` 本来就是 0，映射与否结果一样。）
 */
const PRIVILEGE_OF_FLAG: Record<string, number> = {
  jiuzhou_dungeon_buy: PRIVILEGE.jiuzhou,
};

/**
 * ★ **九州秘境 = `type=7`**（`dungeon_data#typeConfig` 里叫「秘境副本」）。
 *   日常任务 15 是「成功挑战或扫荡**九州秘境** 10 次」，所以要用它区分。
 */
const JIUZHOU_TYPE = 7;

/**
 * 哪些副本类型要推**真战报**（`R14002`）。
 *
 * ★ 已开：`1`（过关斩将/试练塔）+ `2~6`（日常副本：铜钱/经验/武将/神兵/锦囊）。
 *
 * 这两组的客户端链路都核对过：
 * ```js
 * // ① 过关斩将：rMFightSta（`executeFinishFight` 的 dungeon 分支里走 `scFightBack()`）
 * // ② 日常副本：dunFightSta → 打完成 `selectMainFunc(lilian)` + `openDDgn(dailyDungeonPage)`
 * on11001(e) { … 1/8/9/10/11 == i.type ? rMFightSta = !0
 *                : (i && 1!=i.type && 7!=i.type && … && (this.dunFightSta = !0)) … }
 * ```
 *
 * 还没开（各自原因）：
 *   `7`   秘境     → 自己的血量/助战流程（`hp_list`），`on11001` 里两个标记都不置；
 *   `8~11` 四国之路 → 带助战（`setScHelper`），战报还要把助战武将一起塞进 `role_list`。
 */
const BATTLE_DUNGEON_TYPES = new Set<number>([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
const isCountryRoad = (type: number): boolean => type >= 8 && type <= 11;

/** 每日购买挑战次数的上限 —— ★ 不再用固定 99，改成按 VIP 等级算（见 `dungeonBuyCap`） */

/**
 * 通关后「延迟补推面板」的时间表（ms）。
 *
 * ## 为什么要推这么多次（2026-10-03 最终定稿）
 *
 * 塔的滚动是客户端 `showItem2()` 里 `Schedule.onceCall(80, …)` 执行的
 * `this.cp7.viewport.scrollV = a - n`，而**塔隐藏时这个赋值不生效**
 * （正在播战斗 / 结算面板）—— 只有落在"塔已经重新显示出来"的那一次才会真的滚过去。
 *
 * 玩家的节奏不可预测：战斗几秒（回合数决定）+ 结算面板停 0~20 秒。
 * 所以按 2/6/12/20 秒各推一次，把这段窗口整个覆盖住 ✓。
 * 每份 ~15KB 且**幂等**（同一份数据重渲染，不闪屏、不改状态），代价可以忽略。
 *
 * ## 顺带记下控制台实测（用户配合跑的，别再走弯路）
 *
 * ```
 * 格数= 5  首格id= 0  格高= undefined  cont.h= 1003  最大滚动= undefined  当前滚动= 0
 * ```
 * 这是**玩家看到的那个塔**吗？不是 —— `listCollection` 还是界面初始的
 * `new ArrayCollection([0,0,0,0,0])`（5 个 0），`content` 也从没滚过。
 * 真正在屏幕上的是 **`_knCn`(cp8) + 滚动器 `cp7`**，数据源就是 `R11301`
 * （`cur_length` 实测 = 1200 = 11301 的节点数 ✓，而 11004 那条路根本不经过它）。
 */
export const PANEL_REFRESH_DELAYS_MS = [2000, 6000, 12000, 20000];

/** 客户端 `FightConst.ERoundFightType.dungeon` */
const ROUND_FIGHT_TYPE_DUNGEON = 3;

/**
 * 「过关斩将面板刷新」回调 —— 由 `rgman.ts` 在启动时注册（见 `setRgmanRefreshHook`）。
 *
 * ★★★ **为什么必须让服务端主动推 `R11301`**（2026-10-03 用户实测「进去还是 45 层」）：
 *   客户端打完一场后走 `fightTipsEnd()` → `openRunManUi(RmType, true)` **只是把界面显示回来**，
 *   而请求塔数据的 `exeRunMan()`（里面才是 `cs11301` + `send15001`）**只在界面第一次创建时执行**
 *   —— 界面是复用的，所以**塔一直停在上次拉取时的当前层**（玩家已经打到 52 层，塔还停在 46 层）。
 *   用户的原话：「没有随着玩家打的层数变动，每一次都要拉」✓ 就是这个。
 *   服务端每次通关/扫荡/购买后补推一份 `R11301`，客户端 `sc11301Hdr` → `showItem2()`
 *   就会重排塔节点并 `scrollV` 滚到新的当前层 ✓。
 */
let rgmanRefreshHook: ((ctx: GameContext, isHard: number) => void) | null = null;

/** 注册「过关斩将面板刷新」（`rgman.ts` 用；普通模式 = 0，困难模式 = 1） */
export function setRgmanRefreshHook(fn: (ctx: GameContext, isHard: number) => void): void {
  rgmanRefreshHook = fn;
}

/**
 * ★★★ **延迟再推一次**（2026-10-03 用户实测「进去还是 46 层」后补）。
 *
 * ## 为什么要推两次
 *
 * 客户端的塔滚动是在收到 `R11301` 之后 80ms 由 `showItem2()` 里的
 * `Schedule.onceCall(80, …)` 执行的：`this.cp7.viewport.scrollV = a - n`。
 * 而**通关瞬间塔是隐藏的**（正在播战斗 / 结算面板），隐藏状态下给 viewport 赋 scrollV
 * 不生效 —— 于是"数据更新了、位置没动"：卡片/已通关/还差N关都是新的，
 * 塔的视野却停在玩家上次**打开面板**时的层数（用户看到的 46 层）。
 *
 * 打完一场的流程是：播战斗（几秒）→ 结算面板 → 关掉 → `fightTipsEnd()` →
 * `openRunManUi(RmType, true)` 把塔**显示回来**。所以在 +8s 再推一份，
 * 几乎必然落在"塔已经可见"的时刻，滚动就能跟上 ✓。
 *
 * 期间多收一份 15KB 的 `R11301` 是幂等的（同一份数据），没有副作用。
 */
function scheduleRefresh(ctx: GameContext, again: (fresh: GameContext) => void): void {
  const rid = ctx.session.player?.rid ?? 0;
  if (!rid) return;
  for (const delayMs of PANEL_REFRESH_DELAYS_MS) {
    setTimeout(() => {
      const session = ctx.world.getOnline(rid);
      if (!session || !session.player) return;
      again({ ...ctx, session });
    }, delayMs);
  }
}

/**
 * 副本战斗用的场景 id。
 * `fight_scene_data.fight_scene` 只定义 **101~109**；101 是"无特效"的素场景，
 * 主线章节用的是 103~106（见 `main_guard_data.chapterData[].scene`）。
 */
const DUNGEON_FIGHT_SCENE = 101;

/**
 * ★★★ **试练塔（守卫荆州）战报的 `type` = 5 = `FightConst.ERoundFightType.endlessTrial`**。
 *
 * 不能复用 `ROUND_FIGHT_TYPE_DUNGEON`（3）：客户端 `recvFightFrame` 会
 * `this.m_fightType = t.type`，而 `R11031`/`R11034` 这两条协议**不带 type**，
 * 战报是唯一给 `m_fightType` 赋值的地方 —— 发 3 会走 dungeon 分支
 * （切主城 + `RgManCtrl.remainStage2`），永远进不了 endlessTrial 的结算分支。
 * 详见 `onEndlessChallenge` 的长注释。
 */
const ROUND_FIGHT_TYPE_ENDLESS = 5;

export class DungeonModule implements GameModule {
  readonly name = 'dungeon';
  // 缓存绑定在线会话，下一波覆盖；断线会话释放时随之回收。
  private endlessReplays = new WeakMap<Session, Map<string, BattleRecord>>();

  register(reg: ModuleRegistrar): void {
    reg.on(NProto.S11021, (ctx) => this.onOverview(ctx));
    reg.on(NProto.S11004, (ctx) => this.onTypeDetail(ctx));
    reg.on(NProto.S11001, (ctx) => this.onDungeonEnter(ctx));
    reg.on(NProto.S11020, (ctx) => this.onCountryEnter(ctx));
    reg.on(NProto.S11005, (ctx) => this.onSweep(ctx));
    /** ★ 领取关卡里程碑宝箱（`pass_award`）—— 与过关斩将的 `S11308` 共享同一份状态 */
    reg.on(NProto.S11006, (ctx) => this.onClaimPassAward(ctx));
    /** ★ 副本操作：元宝购买挑战次数（挑战/扫荡按钮上的「50 挑战」走的就是它） */
    reg.on(NProto.S11007, (ctx) => this.onOp(ctx));
    reg.on(NProto.S11030, (ctx) => this.onEndlessInfo(ctx));
    /** ★ 守卫荆州「选好增益开始挑战」—— 没有它就等于「点了开始挑战没反应」 */
    reg.on(NProto.S11031, (ctx) => { settleTrialRanking(ctx.world); this.onEndlessChallenge(ctx); });
    reg.on(NProto.S11032, (ctx) => this.onEndlessFirstAward(ctx));
    reg.on(NProto.S11033, (ctx) => this.onEndlessEnter(ctx));
    reg.on(NProto.S11034, (ctx) => this.onEndlessStage(ctx));
    reg.on(NProto.S11035, (ctx) => this.onEndlessQuit(ctx));
  }

  onEnter(ctx: GameContext): void {
    settleTrialRanking(ctx.world);
    if (ctx.session.player) getSave(ctx.session.player, ctx.world.now());
  }

  /* ------------------------- 数据访问 ------------------------- */

  private typeConfig(ctx: GameContext): Record<string, { name?: string; count?: number; first_dun_id?: number; privilege_count?: number }> {
    return ctx.world.deps.data.sheet('dungeon_data', 'typeConfig') as Record<
      string,
      { name?: string; count?: number; first_dun_id?: number; privilege_count?: number }
    >;
  }

  private base(ctx: GameContext): Record<string, DungeonRow> {
    return ctx.world.deps.data.sheet('dungeon_data', 'baseConfig') as unknown as Record<string, DungeonRow>;
  }

  /** 某类型下的副本 id 列表（按 id 升序） */
  private idsOfType(ctx: GameContext, type: number): number[] {
    return dungeonIdsOfType(ctx, type);
  }

  /**
   * 每日可挑战次数。
   *
   * ★ 配置在 **`count`** 字段（`privilege_count` 是"**购买九州特权后额外**的次数"）。
   *   原来读错成 `privilege_count` → 除秘境(2)外全是 0 → **次数上限失效、可以无限刷**。
   *
   * ★★ 但 `privilege_count` **不能无条件加上** —— 那就是"非特权却多了次数"
   *   （和用户报的「快速战斗非特权却显示 18 次」是同一类问题）。
   *   现在按 `typeConfig.vip_buy_privilege` 对应的特权是否生效来判断：
   *   `type=7`（秘境副本）→ `jiuzhou_dungeon_buy` → `PRIVILEGE.jiuzhou`(73)。
   *   实现搬到了模块级 `dungeonDailyLimit()`（`过关斩将` 困难模式要按同一口径算次数）。
   */
  private limitOf(ctx: GameContext, type: number): number {
    return dungeonDailyLimit(ctx, type);
  }

  /* ------------------------- 11021 总览 ------------------------- */

  private onOverview(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const save = getSave(player, ctx.world.now?.() ?? Math.floor(Date.now() / 1000));
    const tc = this.typeConfig(ctx);
    const list = Object.keys(tc)
      .map((k) => Number(k))
      // SCampCopyUi accepts the ordinary tower and four country cards only.
      .filter((n) => n === 1 || isCountryRoad(n))
      .sort((a, b) => a - b)
      .map((type) => {
        const ids = this.idsOfType(ctx, type);
        let pass = 0;
        for (const id of ids) if (save.his[String(id)]) pass++;
        /**
         * ★★ **`enter_count` = 今日【已用】次数**（不是剩余！）—— 2026-10-03 对齐参考实现。
         *
         * 客户端 `upScmd11021`：
         * ```js
         * // 还有次数可打 → 点红点（n.buy_count = 今日已购）
         * o.count + n.buy_count > n.enter_count ? (n.isRed = !0, n.is_open && setRedDic(n.type, !0)) : n.isRed = !1
         * ```
         * 用"已用"代入才对（`count + 已购 > 已用` = 还有剩余）；填"剩余"会让红点逻辑反掉。
         * 参考实现同口径：`'enter_count': dg['today_pass'].get(str(dtype), 0)`。
         */
        const used = Number(save.todayPass[String(type)] ?? 0);
        /** `is_open`：第一关的进入条件（等级等）满足了才算开启（客户端用灰化/红点） */
        const firstRow = ids.length > 0 ? (this.base(ctx)[String(ids[0])] ?? {}) : {};
        const open = type === JIUZHOU_TYPE
          ? ids.some(id => checkConds(ctx, player, this.base(ctx)[String(id)]?.enter_conds).ok)
          : ids.length > 0 && (!firstRow.enter_conds || checkConds(ctx, player, firstRow.enter_conds).ok);
        return {
          type,
          enter_count: used,
          buy_count: save.buyCount[String(type)] ?? 0,
          pass,
          is_open: open ? 1 : 0,
          /**
           * ★ `pass_limit` 是「**可挑战次数**」（客户端 `gLang("8819")` = "可挑战次数：[0]"，四国之路卡片上那个"N层"也用它渲染），
           *   所以这里是**剩余**（含已购）。
           */
          pass_limit: this.enterLeft(ctx, player, type),
        };
      });
    ctx.session.send(NProto.R11021, { dungeon_list: list });
  }

  /** 剩余挑战次数 */
  private enterLeft(ctx: GameContext, player: Player, type: number): number {
    if (isCountryRoad(type)) {
      const cap = Number(ctx.world.deps.data.record<{value:number}>('base_data', '1', 2)?.value ?? 0);
      const save = getSave(player, ctx.world.now());
      const cleared = this.idsOfType(ctx, type).filter(id => {
        const h = save.his[String(id)];
        return h?.count > 0 && h.first_time >= this.dayStart(save.day);
      }).length;
      return Math.max(0, cap - cleared);
    }
    const limit = this.limitOf(ctx, type);
    if (limit <= 0) return 99; // 不限次
    const save = getSave(player, ctx.world.now?.() ?? Math.floor(Date.now() / 1000));
    const used = save.todayPass[String(type)] ?? 0;
    return Math.max(0, limit + (save.buyCount[String(type)] ?? 0) - used);
  }

  /* ------------------------- 11004 类型详情 ------------------------- */

  private onTypeDetail(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const type = Number(ctx.data.type) || 0;
    const save = getSave(player, ctx.world.now?.() ?? Math.floor(Date.now() / 1000));
    const ids = this.idsOfType(ctx, type);

    /**
     * ★★★ `his_list` **只放「已通关」的副本**（2026-10-03 修）。
     *
     * 原来是把该类型**全部 1200 关**都塞进去（没打过的 `count:0` 也在里面），
     * 但客户端的语义是"**这个玩家的通关记录**"，两处都按它取数据：
     * ```js
     * // ① 当前关 = his_list 里**最后一条**的 next_id（不是"第一个没通关的"！）
     * gCurDgnId() { var e = this.m11004data.his_list;
     *               if (0 == e.length) return this.gDgnBase(type)[0].id;
     *               e.sort(by dungeon_id); var i = e[e.length-1].dungeon_id; return gBaseCfg(i).next_id }
     * // ② 是否已通关：在 his_list 里找得到就算通关
     * isPassDgn(id) { for (… his_list …) if (s.dungeon_id == id) return !0 }
     * // ③ 宝箱红点：is_pass_award == 0 -> -2（可领）
     * iGPassAwa(id) { … return 0 == s.is_pass_award ? -2 : s.is_pass_award }
     * ```
     * 塞满 1200 条时 ① 取到的是**最后一关（1011200）**，于是 `过关斩将/试炼塔` 的塔
     * **滚动到 50 多层**那种错位就来了（用户实测截图：明明才第 3 关，地图却停在第 50 层）。
     * ③ 也会让**每一关**都点红点（`is_pass_award=0`）。
     *
     * 参考实现（`reference/theirs/systems/dungeon.py:8`）写得很清楚：
     *   「`R11004.his_list` 只放「已通关」的副本（客户端 `isPassDgn` 按成员判定）」
     */
    const his_list = ids
      .map((dungeon_id) => {
        const h = save.his[String(dungeon_id)];
        if (!h || h.count <= 0) return null;
        const row = this.base(ctx)[String(dungeon_id)] ?? {};
        return {
          dungeon_id,
          count: h.count,
          first_time: h.first_time,
          /** ★ 没有宝箱的关卡一律回 1（"无可领取"）—— 回 0 会让客户端给每层点红点，见 `fight()` */
          is_pass_award: row.pass_award ? (h.is_pass_award ?? 0) : 1,
        };
      })
      .filter((x): x is { dungeon_id: number; count: number; first_time: number; is_pass_award: number } => x !== null);

    let todayPass = 0;
    for (const id of ids) {
      const h = save.his[String(id)];
      if (h && h.first_time >= this.dayStart(save.day)) todayPass++;
    }

    ctx.session.send(NProto.R11004, {
      type,
      dungeon_list: ids.filter(id => type !== JIUZHOU_TYPE || checkConds(ctx, player, this.base(ctx)[String(id)]?.enter_conds).ok)
        .map((dungeon_id) => ({ dungeon_id })),
      his_list,
      /**
       * ★★ `enter_count` = **今日已用次数**（不是剩余）—— 日常副本面板拿它算：
       * ```js
       * var o = i.day_count - i.enter_count;                  // 今日免费剩余
       * o > 0 ? "今日免费次数：" + o
       *       : "今日剩余次数：" + (i.total_buy_count + i.day_count - i.enter_count);
       * ```
       * 填"剩余"会让面板一进去就显示"今日剩余次数：0"并且把挑战按钮变成「50 挑战」（收费）。
       * 参考实现同口径：`'enter_count': dg['today_pass'].get(str(dtype), 0)`。
       */
      enter_count: Number(save.todayPass[String(type)] ?? 0),
      buy_count: save.buyCount[String(type)] ?? 0,
      /** `total_buy_count` = 今日购买**上限**（客户端文案"今日剩余次数"要减它）—— 按 VIP 等级算 */
      total_buy_count: dungeonBuyCap(ctx, type),
      today_pass: todayPass,
      pass_limit: isCountryRoad(type) ? this.enterLeft(ctx, player, type) : this.limitOf(ctx, type),
    });
  }

  /**
   * `S11007` 副本操作（客户端 `on11007`）：
   *
   * ```js
   * // 挑战按钮：还有免费/已购次数 -> send11001；否则（cost_money > 0）-> send11007(id, type, 1)
   * cliTZHdr() { this.m_data.cost_money > 0 ? t.send11007(id, type, 1) : t.send11001(id) }
   * // 扫荡按钮同理 type=2
   * on11007(e) { if (0 == e.res) return showErrorMsg(e.msg);
   *              1 == e.type ? send11001(e.dungeon_id) : 2 == e.type && send11005(e.dungeon_id) }
   * ```
   * 也就是说 **`type=1/2` 是"元宝买一次 + 客户端自己接着挑战/扫荡"**，
   * 所以这里统一按"买 1 次"处理（扣 `costConfig` 档位价、`buy_count+1`），
   * 客户端随后发的 11001/11005 就有次数可用了 —— 否则它会回"今日挑战次数已用完"。
   * `type=0` 是副本总览页那个「+」按钮（只买次数，不接着打）。
   */
  private onOp(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const type = Number(ctx.data.dungeon_type) || 0;
    const dungeonId = Number(ctx.data.dungeon_id) || 0;
    const op = Number(ctx.data.type) || 0;
    const save = getSave(player, ctx.world.now?.() ?? Math.floor(Date.now() / 1000));
    const bought = Number(save.buyCount[String(type)] ?? 0);

    const reply = (res: number, msg: string): void => {
      ctx.session.send(NProto.R11007, { res, msg, dungeon_type: type, dungeon_id: dungeonId, type: op });
    };
    if (op !== 0 && op !== 1 && op !== 2) return reply(0, '不支持的操作');
    /** ★ 上限按 VIP 等级算（`vip_data#2` 的 `*_dungeon_buy`；VIP2 才 +1，见 `dungeonBuyCap`） */
    const cap = dungeonBuyCap(ctx, type);
    if (cap <= 0) return reply(0, 'VIP 等级不足，无法购买次数');
    if (bought >= cap) return reply(0, '本日购买次数已达上限');

    const cost = dungeonBuyCostOfNth(ctx, type, bought + 1);
    if (getRes(player, RES_ATTR.gold) < cost) return reply(0, '元宝不足');
    try {
      player.commitMutation(() => {
        addRes(player, RES_ATTR.gold, -cost);
        save.buyCount[String(type)] = bought + 1;
        player.markDirty('dungeon');
      });
    } catch (error) {
      ctx.world.log.error(`保存副本购买次数失败: ${String(error)}`);
      return reply(0, '购买保存失败，请稍后重试');
    }
    ctx.world.log.info(
      `副本购买次数 rid=${player.rid} type=${type} op=${op} 第${bought + 1}次 花费${cost}元宝`
    );
    reply(1, '');
    /** 次数变了 → 把该类型的 11004 推一遍（面板的「今日免费次数/剩余次数」与按钮状态跟着变） */
    this.pushTypeDetail(ctx, type);
  }

  /** 主动推一份某类型的 11004（`dungeon.panelRefresh` 与购买次数后用） */
  pushTypeDetail(ctx: GameContext, type: number): void {
    const player = ctx.session.player;
    if (!player) return;
    const fake: GameContext = { ...ctx, data: { type } };
    this.onTypeDetail(fake);
  }

  private dayStart(day: string): number {
    return Date.parse(`${day}T00:00:00+08:00`) / 1000;
  }

  /* ------------------------- 11001 / 11005 ------------------------- */

  private onDungeonEnter(ctx: GameContext): void {
    this.fight(ctx, Number(ctx.data.dungeon_id) || 0, false);
  }

  private onCountryEnter(ctx: GameContext): void {
    const id = Number(ctx.data.id);
    if (!Number.isSafeInteger(id) || !isCountryRoad(Number(this.base(ctx)[String(id)]?.type))) {
      ctx.session.send(NProto.R11099, {res:0,msg:'四国之路副本不存在'});
      return;
    }
    this.fight(ctx, id, false);
  }

  private onSweep(ctx: GameContext): void {
    this.fight(ctx, Number(ctx.data.dungeon_id) || 0, true);
  }

  /**
   * 领取「关卡里程碑宝箱」（协议 **11006**）。
   *
   *   `S11006 {dungeon_id} -> R11006 {res, msg, dungeon_id}`
   *
   * ## 为什么 `is_pass_award` 只在**这里**（和过关斩将的 `S11308`）被置 1
   *
   * 客户端 `DailyDungeonCtrl`：
   * ```js
   * iGPassAwa(id)  -> 0 == his.is_pass_award ? -2 : his.is_pass_award   // -2 = 可领（要点红点）
   * on11006        -> 成功后 his_list[i].is_pass_award = 1
   * // 宝箱界面: 已通关 + iGPassAwa == 1 -> 隐藏「领取」按钮
   * ```
   * 而 `dungeon_data.baseConfig` 里 **`pass_award` 只配在每 10 层**（共 120 档），
   * 跟每层都有的 `first_award` **完全不是一回事**。所以：
   *   - `first_award`：首通即发（见 `fight()`）
   *   - `pass_award`：**通关后手动领**，领取状态就是 `his.is_pass_award`
   *
   * ★ 过关斩将面板的「奖励预览」走的是 `S11308`，跟这里是**同一份状态**（参考实现也是这么设计的）。
   */
  private onClaimPassAward(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const dungeonId = Number(ctx.data.dungeon_id) || 0;
    const fail = (msg: string): void => {
      ctx.session.send(NProto.R11006, { res: 0, msg, dungeon_id: dungeonId });
    };
    const row = this.base(ctx)[String(dungeonId)];
    const save = getSave(player, ctx.world.now?.() ?? Math.floor(Date.now() / 1000));
    const his = save.his[String(dungeonId)];
    if (!row || !row.pass_award) return fail('没有可领取的奖励');
    if (!his || his.count <= 0) return fail('尚未通关该关');
    if (his.is_pass_award) return fail('奖励已领取');
    let got: GrantResult;
    try {
      got = player.commitMutation(() => {
        const reward = grantByDesc(player, row.pass_award);
        his.is_pass_award = 1;
        player.markDirty('dungeon');
        return reward;
      });
    } catch (error) {
      ctx.world.log.error(`保存副本宝箱失败: ${String(error)}`);
      return fail('奖励保存失败，请稍后重试');
    }
    pushGainPopup(ctx.session, got);
    ctx.world.log.info(`领取关卡宝箱 rid=${player.rid} ${String(row.name ?? '')}(${dungeonId})`);
    ctx.session.send(NProto.R11006, { res: 1, msg: '', dungeon_id: dungeonId });
  }

  /**
   * 挑战/扫荡结算。
   * isSweep 时要求此前已通关过一次；普通挑战直接结算。
   */
  private fight(ctx: GameContext, dungeonId: number, isSweep: boolean): void {
    const session = ctx.session;
    const player = session.player;
    if (!player) return;
    const reply = isSweep ? NProto.R11005 : ctx.cmd === NProto.S11020 ? NProto.R11099 : NProto.R11001;
    const row = this.base(ctx)[String(dungeonId)];
    if (!row) {
      /**
       * ★★★ **这里是「副本不存在」提示的真正来源**（2026-10 定案）。
       *
       * 排查过程（踩了很多弯路，记下来）：
       * - 服务端日志里**搜不到 `S11001`**，所以一开始误判"服务端没发过这句"
       * - 最后靠**用户侧 hook 抓调用栈**定案：
       *   ```
       *   at v.showTips
       *   at e.showErrorMsg (main.min_e2688cb9.js:16:3388)
       *   at e.on11001 (main.min_e2688cb9.js:9:24478)   ← ★
       *   ```
       *   客户端 `on11001`: `if (0 == e.res) showErrorMsg(e.msg)`
       *
       * 客户端 `send11001` 的调用者：
       * - `inRManFight()`（`sRMFightData` / `runningManId` —— 某个一键挑战）
       * - `on11007` 里 `1 == i.type` 时（`S11007` 的应答分派）
       *
       * → **登录后客户端会自动尝试进入某个 `dungeon_id`**，
       *   而那个 id 不在 `dungeon_data.baseConfig` 里 → 回这句 → 每次登录弹一次。
       *
       * 现在改成：**静默 + 记日志**（把真实 id 打出来，方便下次补配置或改判据）。
       * 弹一个无害提示对玩家没有任何价值，只会刷屏。
       */
      /**
       * ★★ 回 `res: 1`（成功）+ 空 msg —— **这是唯一不弹框的选项**（三条路都实测过）：
       *
       * | 服务端回 | 客户端反应 |
       * |---|---|
       * | `res:0, msg:'副本不存在'` | 弹「副本不存在」 |
       * | `res:0, msg:''` | **弹一个空框** —— `ViewMgr.showTips` 里 `this.showView(recruitTipsUi)` **无条件先开 UI**，跟 `t` 是不是空串无关 |
       * | ✅ `res:1` | 走成功分支 |
       *
       * ## 为什么 `res:1` 是安全的（看过 `on11001` 全文）
       *
       * ```js
       * e.prototype.on11001 = function(t){
       *   var e = t.netData;
       *   if (0 == e.res) return void GlobalCtrl.gInst().showErrorMsg(e.msg);
       *   var i = this.gBaseCfg(this.fightId);          // fightId = 0 → gBaseCfg(0) 返回 null
       *   !i || 1!=i.type && … || (this.rMFightSta = !0, EmbattleCtrl…setScHelper(null));
       *   i && 1!=i.type && … && (this.dunFightSta = !0);
       *   MainCtrl.gInst().selectMainFunc(MainConst.funcGroup.fight);   // 只切到「征战」页
       * }
       * ```
       * `fightId=0` → `gBaseCfg(0)` 返 `null` → **`rMFightSta` / `dunFightSta` 都不会置位**
       * → **不会进入任何战斗状态**，只会把主界面切到「征战」分组。
       *
       * ## 为什么会收到 `dungeon_id = 0`
       *
       * 客户端 `DailyDungeonCtrl` 构造函数里 `e.runningManId = 0`，
       * 若没被 `sRMFightData(id)` 赋值就触发 `inRManFight()` → `send11001(0)`。
       * **这是客户端自身的时序问题**（面板还没拿到 id 就先请求了），
       * 服务端只能选择"怎么回才不打扰玩家"。
       */
      ctx.world.log.warn(
        `副本不存在请求被忽略 rid=${player.rid} S${isSweep ? '11005' : '11001'} dungeon_id=${dungeonId}` +
          `（不在 dungeon_data.baseConfig 里；客户端 DailyDungeonCtrl 的 runningManId 初始值就是 0）`
      );
      // Zero is the client's uninitialized startup probe; other missing stages are real failures.
      if (dungeonId !== 0) session.send(reply, { res: 0, msg: '副本不存在' });
      return;
    }
    const save = getSave(player, ctx.world.now?.() ?? Math.floor(Date.now() / 1000));
    const type = Number(row.type);

    // 扫荡要求先通关过
    if (isSweep && !save.his[String(dungeonId)]) {
      session.send(reply, { res: 0, msg: '请先通关该副本' });
      return;
    }

    // 前置副本
    const pre = Number(row.pre_id ?? 0);
    if (pre > 0 && !save.his[String(pre)]) {
      session.send(reply, { res: 0, msg: '前置副本未通关' });
      return;
    }

    // 进入条件（等级等）
    if (row.enter_conds) {
      const cond = checkConds(ctx, player, row.enter_conds);
      if (!cond.ok) {
        session.send(reply, { res: 0, msg: cond.reason ?? '条件不足' });
        return;
      }
    }

    /**
     * ★★★ **次数口径：过关斩将（type=1）的每日次数是「扫荡次数」，挑战不消耗**（2026-10-03 用户实测口径）。
     *
     * 客户端面板底部写的就是「**剩余扫荡次数** / 剩余购买次数」（`R11301.free_complete_times` /
     * `buy_complete_times`，`gLang 8808/8809`），而"挑战"按钮**没有任何次数门槛**：
     * ```js
     * // GgzjItem 的按钮显隐（`DailyDungeonCtrl` 的塔节点）
     * t.isPass ? (… (0 == fTime && 0 == bTime ? hasPassImg : sweepGroup) …)   // ★ 只有扫荡看次数
     *          : (t.id == t.curId && (challengeBtn.visible = !0, …))         // ★ 挑战不看次数
     * ```
     * 也就是说：**打赢/打输都不该扣次数，扫荡才扣**；否则玩家爬到一半就被"今日挑战次数已用完"卡死
     * （用户实测：一直打到没次数、还把他买的次数也吃掉了）。
     *
     * 于是 type=1 的挑战：
     *   - **不做次数校验**、**不累加 `todayPass`**（`todayPass` 只由 `11005` 扫荡累加）
     *   - 但**只允许打"当前层"**（第一个没通关的层）—— 否则可以无限刷老层的奖励
     *     （客户端本来也不会给老层"挑战"按钮，这里只是服务端兜底）
     *
     * 其它副本类型（每日副本/四国之路…）保持原样：进一次算一次。
     */
    const countryRoad = isCountryRoad(type);
    const LADDER = ENDLESS_TYPE === type || countryRoad;
    const countsAttempt = isSweep || !LADDER;
    if (!isSweep && LADDER) {
      const ids = this.idsOfType(ctx, type);
      const cur = ids.find((id) => !(save.his[String(id)]?.count));
      if (cur === undefined) {
        session.send(reply, { res: 0, msg: '已通关全部关卡' });
        return;
      }
      if (dungeonId !== cur) {
        session.send(reply, { res: 0, msg: '请先通关前面的关卡' });
        return;
      }
      if (countryRoad && this.enterLeft(ctx, player, type) <= 0) {
        session.send(reply, {res:0,msg:'本国今日可通关层数已达上限'});
        return;
      }
    }

    // 次数（只有"要计次"的路径才校验）
    if (countsAttempt) {
      const limit = this.limitOf(ctx, type);
      if (limit > 0) {
        const used = save.todayPass[String(type)] ?? 0;
        const total = limit + (save.buyCount[String(type)] ?? 0);
        if (used >= total) {
          session.send(reply, { res: 0, msg: '今日挑战次数已用完' });
          return;
        }
      }
    }

    // S11007 already charges for purchased attempts; entering only consumes the attempt.

    // 记录并结算奖励
    const h = save.his[String(dungeonId)] ?? {
      dungeon_id: dungeonId,
      count: 0,
      first_time: 0,
      /**
       * ★ 没有 `pass_award` 的关卡直接记 1（"无可领取"）——
       *   客户端 `iGPassAwa()` 对 `is_pass_award == 0` 返回 **-2 = 可领**，
       *   全填 0 会让每一层都点红点。参考实现同口径
       *   （`reference/theirs/systems/dungeon.py`: `'is_pass_award': 0 if row.get('pass_award') else 1`）。
       */
      is_pass_award: row.pass_award ? 0 : 1,
    };
    const firstTime = h.count === 0;

    /**
     * ★★★ **挑战类副本：先打真战斗，赢了才算通关 / 才发奖**（2026-10-04 修「越级也能赢」）
     *
     * 用户原话：「战斗判定也不对，我上一级能打赢对面？不是应该有失败吗」。
     *
     * ## 原来错在哪
     *
     * 原来这里**先无条件发奖 + 记通关**，再生成战报时加 `forceWin: true` ——
     * 注释写的是"否则客户端会弹失败面板而奖励已经进背包（两边说法不一致）"。
     * 结果就是：**只要点得动，就一定赢**，不管敌方是自己的几倍强度（越级屠杀成立）。
     * 正确做法是反过来：**先算战斗**，赢了才发奖/记通关；输了照样推战报（`result=0`），
     * 客户端播完战斗弹失败面板，服务端什么都没发 —— 两边说法一致。
     *
     * ## 失败的代价
     *
     * 次数与元宝**照扣**（挑战已经发出去了，和官服一致），但不记通关、不发奖。
     * `R11001` 仍然回 `res=1`（客户端只有 `res!=0` 才会去播 `R14002` 战报；
     * 回 `res=0` 会变成"弹个错误、战斗没播"——就是之前那个"点了跳到征战页"的坑）。
     */
    const battle = !isSweep && BATTLE_DUNGEON_TYPES.has(type);
    let positions: Record<string, number> | undefined;
    let support: SupportSnapshot | undefined;
    let countryUnits: BattleUnit[] | undefined;
    if (battle && (type === JIUZHOU_TYPE || countryRoad)) {
      try { positions = dungeonTeam(ctx, player, row.enter_conds); }
      catch(error) { session.send(reply, {res:0,msg:String(error instanceof Error ? error.message : error)}); return; }
      if (!positions) { session.send(reply,{res:0,msg:'副本阵容配置缺失'});return; }
      if (countryRoad) {
        countryUnits = ourUnits(ctx, player, undefined, undefined, positions);
        try {
          const roleId = Number(ctx.data.assist_role_id ?? 0), pos = Number(ctx.data.assist_pos ?? 0);
          if (roleId || pos) {
            if (positions[String(pos)] || countryUnits.length >= 6) throw Error('支援位置已被占用');
            support = resolveSupport(ctx, 3, roleId, pos);
            const realm = Number(ctx.world.deps.data.record<{realm:number}>('hero_data','heroBase',support.hero.base_id)?.realm);
            if (realm !== type - 7) throw Error('本国之路只能借用本国武将');
            if (countryUnits.some(u => u.base_id === support!.hero.base_id)) throw Error('同名武将不能重复上阵');
            countryUnits.push(restoreSupport(support));
          }
        } catch(error) {session.send(reply,{res:0,msg:String(error instanceof Error ? error.message : error)});return;}
      }
    }
    let record: ReturnType<typeof makeBattleRecord> | undefined;
    if (battle) {
      /** 敌方阵容 = 这一关的 `unit_data.hero`（`unit_id` 是单位 id，不是 dungeon_id） */
      const unitId = Number(row.unit_id ?? 0);
      if ((type === JIUZHOU_TYPE || countryRoad) && (!unitHeroes(ctx.world.deps.data, unitId).length ||
        unitHeroes(ctx.world.deps.data, unitId).some(u => !ctx.world.deps.data.record('hero_data','heroBase',Number(u.hero_base_id))))) {
        session.send(reply,{res:0,msg:'副本敌军配置缺失，请稍后重试'});return;
      }
      record = makeBattleRecord(ctx, player, {
        // Native completion handlers distinguish Jiuzhou (13..16), country roads (25..28), and daily dungeons (3).
        type: type === JIUZHOU_TYPE ? 12 + Math.floor(dungeonId / 1000) % 10
          : countryRoad ? 25 + type - 8 : ROUND_FIGHT_TYPE_DUNGEON,
        stageId: dungeonId,
        // 普通过关斩将：客户端 embattleType.runningMan=9 / embattleSecType.runningMan=3。
        formationSign: type === 1 ? 3 : undefined,
        positions,
        ourUnits: countryUnits,
        newbieProtection: type === JIUZHOU_TYPE || countryRoad ? false : undefined,
        maxRounds: Number(row.round) || undefined,
        sceneId: DUNGEON_FIGHT_SCENE,
        foes: unitHeroes(ctx.world.deps.data, unitId).map((u) => ({
          base_id: Number(u.hero_base_id ?? 0),
          lev: Number(u.lev ?? 1),
          star: Number(u.star ?? 1),
          wake_lev: Number(u.wake_lev) || 0,
          pos: Number(u.pos ?? 0),
        })),
        foeName: unitName(ctx.world.deps.data, unitId) || '敌军',
        /** ⚠️ **不再 `forceWin`** —— 打不过就是打不过（这一行是本次修复的核心） */
      });
    }
    const won = record ? Number(record.result) === 1 : true;

    let got: GrantResult = { items: [], assets: [] };
    try {
      player.commitMutation(() => {
        if (support) consumeSupport(ctx, 3, support);
        if (won) {
          h.count += 1;
          if (firstTime) h.first_time = ctx.world.now();
          save.his[String(dungeonId)] = h;
          player.afterCommit(() => markSystemDirty(player, 'achieve'));
        }
        if (countsAttempt && (type !== JIUZHOU_TYPE || won)) save.todayPass[String(type)] = (save.todayPass[String(type)] ?? 0) + 1;
        player.markDirty('dungeon');
        // FaSelectItem previews the ordinary reward plus the first-clear bonus.
        const awardDesc = won ? (type === JIUZHOU_TYPE && firstTime
          ? [row.award, row.first_award].flatMap(desc => desc && typeof desc === 'object' ? Object.values(desc) : [])
          : firstTime && row.first_award ? row.first_award : row.award) : null;
        if (awardDesc) got = grantByDesc(player, awardDesc);
        if (record) {
          const recordId = ctx.world.deps.repo.insertBattleRecord(player.row.zone_id, player.rid,
            record as unknown as Record<string, unknown>);
          if (won) saveClear(ctx, 'dungeon', dungeonId, [recordId], computeFightCapacity(player, ctx.world.deps.data));
        }
        if (type === JIUZHOU_TYPE) { if (won) dailyTaskProgress(player, DAILY_TASK.jiuzhou, 1); }
        else if (type === ENDLESS_TYPE) dailyTaskProgress(player, DAILY_TASK.endless, 1);
        else if (!countryRoad) dailyTaskProgress(player, DAILY_TASK.dailyDungeon, 1);
      });
    } catch (error) {
      ctx.world.log.error(`保存副本结算失败: ${String(error)}`);
      session.send(reply, { res: 0, msg: '副本结算保存失败，请稍后重试' });
      return;
    }
    /**
     * ★★★ **挑战要打真战斗**（2026-10-03 晚补，用户报「点击第一关就跳到征战页面」）。
     *
     * ## 客户端流程（`DailyDungeonCtrl`）
     * ```js
     * on11001(e) {
     *   if (0 == e.res) return showErrorMsg(e.msg);
     *   … 1 == i.type && (this.rMFightSta = !0)          // 过关斩将标记
     *   MainCtrl.selectMainFunc(MainConst.funcGroup.fight)   // ★ 只切到「征战」页
     * }
     * ```
     * 也就是说 **`R11001` 只代表"挑战受理"，战斗本身是服务端另外推 `R14002` 战报**
     * （客户端 `recvFightFrame` → `EntityMgr.startRoundFight` → 播完 → `executeFinishFight`）。
     * 原来只回 `R11001` 不推战报 → 玩家看到的就是「跳到征战页、没有战斗」。
     *
     * ## 战报参数
     * - `type = 3`（`ERoundFightType.dungeon`）：客户端的 `executeFinishFight` 在
     *   **dungeon 分支**里用 `rMFightSta` 判断这是过关斩将（32/ggzj 是**困难模式**那条，
     *   走 `RgManCtrl.remainStage`，由 S11304 的 `index_list` 本地播，不需要战报）。
     * - `foes`：这一关的敌方阵容 —— `dungeon_data.unit_id` → `unit_data.hero` 的 6 人。
     * - ⚠️ **不再 `forceWin`**：战报就是真打的结果（`record` 已在上面算好），
     *   输了就推 `result=0` 的战报、且**不发奖/不记通关**（见上面的长注释）。
     */
    if (won && battle) {
      /** 战斗结算面板读的是 `17021 notice_type=4`（客户端 `fightRwData`），不是通用「恭喜获得」 */
      pushNotice(session, [
        ...got.items.map((it) => ({ base_id: it.base_id, num: it.num })),
        ...got.assets.map((a) => ({ label: a.label, num: a.num })),
      ]);
      /**
       * 记一条奖励明细 —— 玩家报"结算面板不显示奖励"时，靠这行确认服务端到底发了什么
       * （面板读 `17021 notice_type=4`，客户端 `showExpeditionFightSuccess()` → `getRealFightReward()`）。
       */
      ctx.world.log.info(
        `副本结算奖励 rid=${player.rid} ${String(row.name ?? '')}(${dungeonId}) ` +
          `17021(notice=4) 道具${got.items.map((i) => `${i.base_id}x${i.num}`).join('+') || '-'} ` +
          `资源${got.assets.map((a) => `${a.label}x${a.num}`).join('+') || '-'}`
      );
    } else if (won) {
      /** ★★ 「恭喜获得」弹窗 —— 扫荡/无战斗的副本奖励 */
      pushGainPopup(session, got);
    }
    if (won) {
      // ★ 副本奖励要推送背包变更（17001），否则客户端看不到到账
      new BagModule().pushChange(ctx, StorageType.backpack);
    }
    /**
     * ★★★ **这里原来还有一行 `if (firstTime && row.first_award) h.is_pass_award = 1;` —— 已删除。**
     *
     * `is_pass_award` 不是"首通奖励已领"，而是「**关卡里程碑宝箱（`pass_award`）已领**」，
     * 依据是客户端自己的代码：
     * ```js
     * // DailyDungeonCtrl.iGPassAwa: 未领 -> -2（可领，且会点红点）
     * if (s.dungeon_id == t) return 0 == s.is_pass_award ? -2 : s.is_pass_award
     * // 宝箱界面: 已通关 + iGPassAwa == 1 -> 隐藏领取按钮；否则显示「领取」
     * 1 == iGPassAwa(id) ? (getBtn.visible = !1, completeImg.visible = !0) : (getBtn.visible = !0, …)
     * ```
     * 而且 `pass_award` 只配在**每 10 层**（`1010010/1010020/…`，共 120 个），
     * `first_award` 每一层都有 —— 两者根本不是一回事。
     *
     * 原实现每次首通就把它置 1，于是：
     *   - 「奖励预览 / 过关斩将宝箱」全部显示**已领取**，玩家永远领不到里程碑宝箱；
     *   - `过关斩将` 的 R11301 `draw_list` status 直接变 2（已领）。
     * 现在它只由**领取动作**（`过关斩将` 的 S11308；客户端另一个宝箱界面走 S11006）来置位。
     */

    session.send(isSweep ? NProto.R11005 : NProto.R11001, { res: 1, msg: '' });
    if (record) {
      /** 先回「受理」再推战报（与 `hangup.ts` 的顺序一致：反过来客户端会边播战斗边收错误响应） */
      session.send(NProto.R14002, record as unknown as Record<string, unknown>);
      ctx.world.log.info(
        `副本战报已推送 rid=${player.rid} ${String(row.name ?? '')}(${dungeonId}) ` +
          `回合=${record.round} 结果=${won ? '胜' : '败'} ` +
          `我方${(record.role_list?.[0] as { hero_list?: unknown[] })?.hero_list?.length ?? 0}人 ` +
          `敌方${(record.role_list?.[1] as { hero_list?: unknown[] })?.hero_list?.length ?? 0}人`
      );
    }
    ctx.world.log.info(
      `副本${isSweep ? '扫荡' : '挑战'} rid=${player.rid} ${row.name ?? ''}(${dungeonId}) type=${type}` +
        ` 结果=${won ? '胜' : '败'} 首次=${firstTime ? '是' : '否'} 道具${got.items.length}种 资源${got.assets.length}种`
    );

    // 通关记录变了，顺手刷新总览，客户端无需再请求
    this.onOverview(ctx);
    /**
     * ★★ **面板也要主动刷新**（客户端只在界面第一次创建时拉一次数据，打完一场不会重拉）：
     *   - 过关斩将（type=1）→ 推 `R11301`（`rgman.ts` 注册的回调，塔会重排并滚到当前层）
     *   - 日常副本（type=2~6）→ 推该类型的 `R11004`（卡片立刻变「已通关」，次数文案跟着变）
     *   用户实测就是这么发现的：「没有随着玩家打的层数变动，每一次都要拉」。
     */
    if (ENDLESS_TYPE === type) {
      /**
       * ★★★ **`R11301` 就是玩家看到的那个塔的数据源**（2026-10-03 最终确认，见上面时间表注释）。
       *
       * 客户端控制台实测：`listCollection` 还是界面初始的 `[0,0,0,0,0]`、`content` 没滚过，
       * 而屏幕上的塔是 `_knCn`(cp8)/`cp7`，`cur_length` = 1200 = 11301 的节点数 ✓。
       * （我中间一度以为普通塔是 11004 那条路 —— 那是**另一个界面**的同名方法，走了弯路。）
       */
      rgmanRefreshHook?.(ctx, 0);
      /** 也顺手刷新一下副本总览（11004 type=1），代价很小 */
      this.pushTypeDetail(ctx, 1);
      /** ★ 隐藏时滚动不生效 —— 按时间表多推几次，保证有一次落在"塔已显示"的时刻 */
      scheduleRefresh(ctx, (fresh) => {
        rgmanRefreshHook?.(fresh, 0);
        this.pushTypeDetail(fresh, 1);
      });
    } else if (type >= 2 && type <= 11) {
      this.pushTypeDetail(ctx, type);
      /** 日常副本面板同理（它的卡片滚动也依赖 visible 状态） */
      scheduleRefresh(ctx, (fresh) => this.pushTypeDetail(fresh, type));
    }
    /** 层数榜（`runningMan`/`endlessTrial`）跟着通关记录走 —— 让榜单缓存立刻失效 */
    ctx.world.invalidateRank();

    /**
     * ★ 日常任务进度上报：
     *   - **type 7（秘境/九州）** → 任务 15「成功挑战或扫荡九州秘境 10 次」
     *   - **type 1（过关斩将/无尽）** → 任务 6「挑战或扫荡过关斩将任意关卡 3 次」
     *   - 其它类型 → 任务 11「参与日常副本 2 次」
     */
  }

  /** 守卫荆州11030：sign只控制客户端是否打开界面，状态独立于sign。 */
  private onEndlessInfo(ctx: GameContext): void {
    this.pushEndlessPanel(ctx, Number(ctx.data.sign) || 0);
  }

  /**
   * 下发试练塔（过关斩将）面板数据。
   *
   * ★ `sign = 0` 时客户端会**直接打开面板**（`rv11030` 里 `0 == e.sign` →
   *   `status == ready` → `opElessTUi()`），所以 GM 指令可以主动推这个包来打开面板
   *   （客户端正常路径只会用 `sd11030(1)` 预取，那时要发 sign=1 避免误弹）。
   */
  pushEndlessPanel(ctx: GameContext, sign = 0): void {
    const player = ctx.session.player;
    if (!player) return;
    const save = getSave(player, ctx.world.now?.() ?? Math.floor(Date.now() / 1000));
    const trial = save.trial;
    const cleared = this.endlessCleared(ctx, save);
    /**
     * ★★★ **已领取的首通档位**（`trial_data#3` 的序号 5,10,…1000）。
     *
     * 原来这里写的是「按已通关数**自动**推算 5,10,…」—— 那是错的：
     * `first_award_ids` 在客户端表示「**已经领过**的首通奖励」
     * （`rv11030` 只把它塞进 `fAwrdIds`；`gNextSTRwId()` 返回**第一个 > 最后已领档位**的档位；
     *  `upRwrd()` 里 `s > t`（档位 > 已通关数）→ 按钮置灰、`s <= t` → 按钮可点 → `sd11032(s)`）。
     * 自动填满的话按钮永远显示"已领完"，玩家一个首通奖励都领不到。
     */
    const awardTiers = save.endlessAward
      .filter((n) => n >= 5 && n <= ET_MAX_ORDER)
      .sort((a, b) => a - b)
      .map((n) => ({ id: n }));

    ctx.session.send(NProto.R11030, {
      sign,
      /**
       * ★★ 这里**不能**加 `res` 字段！
       *   客户端 `R11030` 的结构是 `sign, max_id, start_id, status, today_max_count, …`
       *   （bundle 偏移 4107565 的协议定义，**没有 res**）。
       *   我一度"补"了个 res 上去，结果整个包**字节错位** ——
       *   客户端把 res 当成 sign、把 sign+max_id 的前 3 字节当成 max_id，
       *   解出 `{sign:1, max_id:256, start_id:256, status:0, today_max_count:513}`，
       *   status 错成 0 → 面板不弹（这就是"点了没反应"的真凶）。
       *   虽然 `rv11030` 第一行写着 `if (0 == e.res)`，但 JS 里 `undefined == 0` 为 false，
       *   所以缺 res 不会中止，反而是多发了 res 才会错位。
       */
      max_id: cleared,
      start_id: trial.start,
      status: trial.status,
      today_max_count: trial.passed.length,
      first_award_ids: awardTiers,
      today_pass_ids: trial.passed.map(id => ({ id })),
    });
  }

  /* ------------------------------------------------------------------ */
  /* 守卫荆州（试练塔 / 无尽塔）—— 11031 / 11032 / 11033 / 11034 / 11035      */
  /* ------------------------------------------------------------------ */

  /** 独立守卫荆州历史，只受自身 trial_data 配置上限约束。 */
  private endlessCleared(ctx: GameContext, save: DungeonSave): number {
    const cap = Math.min(ET_MAX_ORDER, Object.keys(trialStages(ctx)).length || ET_MAX_ORDER);
    return Math.min(cap, save.trial.best);
  }

  /** Stable replay scene identifier only; no dependency on normal dungeon data. */
  private endlessDungeonId(order: number): number { return 1010000 + order; }

  /**
   * 这一档可选的增益（★ 3 张卡）。
   *
   * ## 为什么会"三张一模一样 + 图标空白"（用户实机截图）
   * 见 `ET_BUFF_IDS` 的长注释：旧代码发的是不存在的 id 1/2/3。
   * 现在从 `skill_buff_data.buffData` 里**真实存在**的 9 条（10001~10009，图标也在资源清单里）
   * 里按档位轮换取 3 条 —— 每 5 关一组，保证：
   *   - 三张卡**互不相同**（不再出现"三张一样"）
   *   - 名字/描述/图标都能查到（`getBuffData(id)` 命中 + `icon/buff/{id}.png` 存在）
   * ★ 真服是随机 3 条的（每 5 关刷新一次机会），服务端没留种子，这里用**确定性轮换**代替：
   *   同一档位每次进来看到的选项一致（可复现、可测试），代价是没有随机性。
   */
  private endlessBuffChoice(order: number): number[] {
    const group = Math.max(0, Math.floor((Math.max(1, order) - 1) / 5));
    const out: number[] = [];
    for (let i = 0; i < 3; i++) out.push(ET_BUFF_IDS[(group * 3 + i) % ET_BUFF_IDS.length]);
    return out;
  }

  /**
   * 增益 id -> 对我方（全体武将）的加成百分比。
   *
   * ★★★ **增益必须真的生效**（用户要求；`R11031.buff_id` 的语义就是「本场生效的增益」）。
   *
   * 数据来源只有 `skill_buff_data.buffData[id]`，字段形态是**名字/描述里的自然语言**：
   * ```
   * 10001 { name: "全体武将<font color=#448822>攻击增加10%</font>", desc: "全体武将攻击增加10%" }
   * 10006 { name: "全体武将<font color=#448822>伤害减免增加10%</font>", desc: "全体武将伤害减免增加10%" }
   * 10010 { name: "攻击加成15%，伤害减免+15%", desc: "" }        ← 没有图标，不在候选里
   * ```
   * 属性增益使用真实战斗属性号；10007只恢复生命，不提高生命上限。
   * 恢复在新选增益时生效，同一波重入不重复恢复。
   */
  private endlessBuffBonus(ctx: GameContext, buffId: number): BattleTeamBonus {
    const row = ctx.world.deps.data.sheet<{ name?: unknown; desc?: unknown }>('skill_buff_data', 'buffData')[
      String(buffId)
    ];
    if (!row || !ET_BUFF_ID_SET.has(buffId)) return {};
    const text = `${String(row.name ?? '')} ${String(row.desc ?? '')}`;
    const num = Number((text.match(/(\d+(?:\.\d+)?)\s*%/) ?? [])[1] ?? 0);
    if (!Number.isFinite(num) || num <= 0) return {};
    if (buffId === 10001) return { atkPct: num };
    if (buffId === 10007) return { recoverPct: num };
    if (buffId === 10009) return { defensePct: num };
    const attrs: Record<number, number> = { 10002: 77, 10003: 18, 10004: 85, 10005: 78, 10006: 23, 10008: 82 };
    return attrs[buffId] ? { attrs: { [attrs[buffId]]: num * 100 } } : {};
  }

  /* ---------------- 试练塔本轮"续战状态"（血量继承 / buff 覆盖 5 关） ---------------- */

  /**
   * 取本轮的续战状态（没有就建一个满血的）。
   *
   * ★ 这里同时做**存档兼容**：老存档没有 `endlessRun`（这个字段是 2026-10-04 新加的），
   *   就地建一个新的即可 —— 绝不能 `save.endlessRun.hp` 直接点下去（会抛 undefined）。
   */
  private endlessRun(save: DungeonSave): EndlessRun {
    const r = save.endlessRun;
    if (!r || typeof r !== 'object' || typeof r.hp !== 'object' || r.hp === null) {
      save.endlessRun = { buffId: 0, buffUntil: 0, hp: {} };
    }
    const cur = save.endlessRun as EndlessRun;
    if (!Number.isFinite(Number(cur.buffId))) cur.buffId = 0;
    if (!Number.isFinite(Number(cur.buffUntil))) cur.buffUntil = 0;
    return cur;
  }

  /**
   * 清空续战状态（= 下一次进塔**满血**）。
   *
   * 触发点（按客户端语义，别乱加）：
   *   - `S11035` 退出挑战（客户端 `backEndlessQuit`，本轮结束）
   *   - 我方全灭（挑战结束）
   *   - 跨天（`getSave` 里）
   */
  private resetEndlessRun(player: Player, save: DungeonSave): void {
    save.endlessRun = { buffId: 0, buffUntil: 0, hp: {} };
    save.trial.status = 3;
    player.markDirty('dungeon');
  }

  /**
   * 进入试练塔（协议 **11033**）—— 点「开始挑战」，客户端据此打开**增益选择**界面。
   *
   *   S11033 { assist_role_id, assist_pos }（同区好友支援，首次开战冻结快照）
   *   R11033 { enter_id, buff_list[{id}], hero_list[…] }
   *
   * ## ★★★ `enter_id` 必须是「第几关」的**序号**，不是 `dungeon_data` 的 id
   *
   * 客户端 `rv11033` 第一件事就是 `this.setFightId(e.enter_id)`：
   * ```js
   * e.prototype.rv11033 = function(t) { var e = t.netData; if (e.enter_id) {
   *     0 != e.enter_id && this.setFightId(e.enter_id); … } }
   * e.prototype.setFightId = function(t) { this.fightId = t,
   *     this.fightId > this.maxId && this.setMaxId(this.fightId - 1), this.sendEvent(ETConst.EVT10) }
   * ```
   * 而增益界面标题是 **`"守卫荆州" + eId + "关"`**、并且拿 `getTriaGuanKa(fightId)` 查名字
   * （`trial_data#2[fightId].name`，key 是 1..1000 的序号）。
   *
   * 旧实现发的是 `1010063` 这种 dungeon id ⇒ 标题显示成
   * **「守卫荆州1010063关」**（用户实机截图就是这个），而且
   * `setMaxId(1010062)` 会把 `maxId` 顶到一个不存在的关数、首通奖励判定跟着错。
   * 发序号（如 `63`）→ 标题「守卫荆州63关」✓
   *
   * ## ★ `buff_list` 三条的字段只有 `id`（卡片渲染器读 `getBuffData(id).name` + `buff/{id}.png`）
   *
   * ## ★★★ `hero_list` = **上阵武将**（用户实机截图里"空白的地方"，2026-10-04 补）
   *
   * 客户端增益界面 `ETBfUi`（`endlesstrial/ETBfUiSk.exml`）本身就带 **6 个武将格子**：
   * ```js
   * e.prototype.childrenCreated = function() {            // ETBfUi, 46328
   *   …
   *   for (var i = [], s = 1; 6 >= s; s++) {              // ★ 固定 6 个格子
   *     var r = this.cp4.getChildByName("item" + s), n = new ETEmItem(r); i.push(n) }
   *   this.itemLs = i …
   * }
   * e.prototype.upView = function(t) {                    // EVT0（rv11033 里 sendEvent(ETConst.EVT0, i)）
   *   var e = t.getDataArray()[0];
   *   if (e) { this.sBuffs(e.bfLs), this.sHeros(e.heroList), … } }
   * e.prototype.sHeros = function(t) {                    // ★ 第 N 个格子 = hero_list[N]
   *   for (var e = this.itemLs, i = e.length, s = 0; i > s; s++) {
   *     var r = e[s], n = t[s]; r.updateData(n), r.setVisible(null != n && void 0 != n) } }
   * ```
   * 格子渲染器 `ETEmItem.updateData`：`this.slot.updateData(t)`（头像/等级/星级）
   *   + `this.updateProgerss(t.hp, t.hp_max)`（**血条 = hp/hp_max**，`0 == t.hp` 时置灰"阵亡"）。
   * 所以 `hero_list` 必须给**真实的上阵武将 + 当前血量**，否则那 6 个格子永远是空的 ✗
   * （之前发的是空数组 —— 用户看到的"空白"就是它）。
   *
   * ★ 「让玩家选武将」这一步**不是新协议**：客户端点「挑战」时走的是
   *   `EmbattleCtrl.openEmbattle(EmbattleConst.embattleType.trial)`（`main.beautified.js:46605/46610`），
   *   也就是**通用的布阵界面**（trial = type 7），保存仍走 `S14010 {type, sign, list[{pos,id}]}`。
   *   读取独立trial阵容；续战时由endlessRun.positions锁定，主线布阵不影响这里。
   */
  private onEndlessEnter(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const save = getSave(player, ctx.world.now?.() ?? Math.floor(Date.now() / 1000));
    const order = save.trial.status === 3 ? save.trial.start : save.trial.next;
    if (order > ET_MAX_ORDER) {
      /** 1000 关已通关 —— `enter_id = 0` 客户端直接跳过（不会弹增益界面） */
      ctx.session.send(NProto.R11033, { enter_id: 0, buff_list: [], hero_list: [] });
      return;
    }
    const run = this.endlessRun(save);
    /**
     * ★★ **是否沿用本波已选的增益** —— 用"按 5 关对齐的区块"判断（与
     *   `onEndlessChallenge` 完全同一套口径，见那边的长注释）。
     *
     * 不能再用 `run.buffUntil - order + 1 > 0` 那种"相对剩余"判断 ✗：
     * `buffUntil` 一旦过期就永远不会续，进面板会一直以为"还在沿用"，
     * 而挑战侧算出的关卡队列却是空的 ⇒ 玩家看到"推了五关后原地打转"（用户实测）。
     *
     * 沿用时就只回**那一个** id（客户端会画 1 张卡，点它即继续用同一个增益；
     * 真服"每 5 关才给一次选择"的完整体验需要客户端配合，见 `docs/NEXT.md`）。
     */
    const waveEnd = run.buffUntil >= order ? run.buffUntil : order + ET_BUFF_SPAN - 1;
    const reuse = run.buffUntil === waveEnd && run.buffId > 0;
    const buffs = reuse ? [run.buffId] : this.endlessBuffChoice(order);
    let heroList:Record<string,unknown>[];
    try { heroList = this.endlessHeroList(ctx, player, save); }
    catch(error) {
      ctx.world.log.warn(`试练塔支援拒绝 rid=${player.rid}: ${String(error)}`);
      ctx.session.send(NProto.R11033, {enter_id:0,buff_list:[],hero_list:[]});
      return;
    }
    ctx.session.send(NProto.R11033, {
      enter_id: order,
      buff_list: buffs.map((id) => ({ id })),
      /** ★ 助战也一起进这 6 个格子（`S11033` 也带 `assist_role_id`） */
      hero_list: heroList,
    });
    ctx.world.log.info(
      `试练塔进入 rid=${player.rid} order=${order} dungeon_id=${this.endlessDungeonId(order)} ` +
        `buff=${buffs.join('/')}${reuse ? `(沿用 buff=${run.buffId} 到第 ${run.buffUntil} 关)` : '(新选增益)'}`
    );
  }

  /**
   * `R11033.hero_list` —— 增益界面 6 个格子要显示的**上阵武将快照**。
   *
   * ## 字段口径（客户端 `rv11033` 逐字段读，10539 行）
   * ```js
   * for (var r = 0; r < e.hero_list.length; r++) {
   *   var n = e.hero_list[r], o = {};
   *   o.id = n.id, o.base_id = n.base_id, o.realm = n.realm, o.career = n.career,
   *   o.name = n.name, o.lev = n.lev, o.stage = n.stage, o.star = n.star, o.fc = n.fc,
   *   o.hp = n.hp, o.hp_max = n.hp_max, o.wakeLev = n.wake_lev,   // ★ wake_lev → wakeLev
   *   i.heroList.push(o) }
   * ```
   * 战力与进阶等级沿用武将面板数据，避免同一武将在备战页显示另一套数字。
   *
   * ## 血量：把本轮存下来的**剩余血量**写进去（`hp`/`hp_max`）
   *   这样玩家在增益界面就能看到"上一关打剩多少血"，也就是"扣血继承"的表现 ✓
   *   （满血 = 没有续战状态时的默认值）
   */
  private endlessHeroList(
    ctx: GameContext,
    player: Player,
    save: DungeonSave
  ): Record<string, unknown>[] {
    const run = this.endlessRun(save);
    const prepared = this.endlessUnits(ctx, player, run);
    const units = prepared.units;
    return units.map((u) => {
      const hero = findHero(player, u.id);
      const panel = hero ? new HeroModule().heroToProto(hero, ctx.world.deps.data, player)
        : prepared.support?.unit.id === u.id ? {stage:prepared.support.hero.stage,fc:prepared.support.fc} : undefined;
      const base = (ctx.world.deps.data.record<Record<string, unknown>>('hero_data', 'heroBase', u.base_id) ?? {}) as Record<string, unknown>;
      /** 本轮剩余血量（存档里没有 = 满血；<=0 就是阵亡，客户端会把头像置灰） */
      const saved = Number(run.hp[String(u.id)]);
      const hp = Number.isFinite(saved) ? Math.max(0, Math.min(u.hp_max, saved)) : u.hp_max;
      return {
        id: u.id,
        base_id: u.base_id,
        realm: u.realm,
        career: Number(base.career ?? 0),
        name: u.name,
        lev: u.lev,
        stage: Number(panel?.stage ?? 0),
        star: u.star,
        fc: Number(panel?.fc ?? 0),
        hp,
        hp_max: u.hp_max,
        wake_lev: u.wake_lev,
      };
    });
  }
  /**
   * 挑战一波（协议 **11031**）。
   *
   *   S11031 { assist_role_id, assist_pos, buff_id }
   *   R11031 { res, msg, is_win, buff_id, ids[{id}], is_quit }
   *
   * ## 客户端逐字段读法（`main.beautified.js` rv11031，10713~10731 行）
   * ```js
   * e.prototype.rv11031 = function(t) {
   *   this.is_send_11031 = !1;
   *   var e = t.netData;
   *   if (0 == e.res) return void GlobalCtrl.gInst().showErrorMsg(e.msg);   // ① 失败弹提示
   *   this.is_quit = e.is_quit;
   *   1 == e.is_win ? this.isCgeSess = !0 : this.isCgeSess = !1, this.cBuffId = e.buff_id;  // ② 胜负 + 本场增益
   *   var s = e.ids;
   *   if (s.length > 0) { … r.push(a.id) … this.passIdG = r, this.exeStageShow() }   // ③ 通过的战报队列
   *   var l = s[s.length - 1];
   *   i = l.id, this.fResult = {}, this.fResult.bBuff = …getBuffData(e.buff_id),
   *   this.fResult.getAwrdId = i, this.sendEvent(ETConst.EVT9, this.fResult)       // ④ 结算面板
   * }
   * ```
   * ★ **`ids` 一个都不能少**：`s[s.length-1].id` 是**无条件**读的（没有 `length` 保护），
   *   发空数组会在客户端抛 `Cannot read properties of undefined (reading 'id')`
   *   —— 所以**失败也要回一条 `{id: 当前关序号}`**（只是不发奖、不推进）。
   *
   * ## `ids[].id` 是「第几关」序号（与 11033 的 `enter_id` 同一口径）
   * 客户端拿到后会：
   *   - `setFightId` → `setMaxId(fightId - 1)`（**-1 之后才是"已通关数"**，序号才对得上）
   *   - `fightIdLs.push(id)` → 打完 `finishEtFight()` 把它交给 `addHFightId(id)` →
   *     `gAccuRw()` 用 **`getTriaGuanKa(dungeon_id)`** 查每关的铜钱/武将经验
   *     （发 1010063 会查不到 → 结算面板"累计奖励"是 0）
   *   - `rv11034` 里 `var r = s - 1; -1 != this.fightIdLs.indexOf(r)`（拿**上一关序号**判）
   *
   * ## 战斗怎么打
   *   1. 敌方阵容 = 该关 `dungeon_data.unit_id` 指向的 `unit_data.hero` 6 人
   *      （**不是**自己编怪；`trial_data#2` 的 `unit_id` 与 `dungeon_data` 的**不是同一套**，
   *       这里用 `dungeon_data` 的，因为战斗/关卡资源都挂在它下面）
   *   2. `makeBattleRecord` 出战报 → 推 **`R14002`**（`type = 5 = ERoundFightType.endlessTrial`）
   *   3. 判胜负 → 赢了才发奖（`trial_data#2[order].award`）+ 记通关 + 推进层数
   *   4. 回 `R11031` → 补推面板 `R11030`
   *
   * ## ★★ 为什么 `R14002.type` 必须是 **5** 而不是 3（dungeon）
   *   `recvFightFrame` 里 `executeShowRoundFight(t)` / `executeEndlessFight(t)` 都会
   *   `this.m_fightType = t.type`，而 `R11031`/`R11034` 这条链自己不带 `type`
   *   —— 战报就是**唯一**给 `m_fightType` 赋值的地方。
   *   发 3 的话：`executeFinishFight` 会走 **dungeon 分支**（`dunFightSta`/`rMFightSta` 都是 false
   *   → 切到主城、`RgManCtrl.remainStage2`…），**永远不会走 `endlessTrial` 分支**，
   *   也就是塔的战斗结算/返回界面全乱。发 5 → `m_fightType == endlessTrial`
   *   → `executeFinishFight` 走
   *   ```js
   *   } else if (this.m_fightType == FightConst.ERoundFightType.endlessTrial) {
   *       var d = ETCtrl.gInst();
   *       if (t) this.m_isShowEndless = !1, d.finishEtFight();
   *       else { var c = this.isStillEndlessFight(); c || (this.m_isShowEndless = !1), d.exeStageShow() }
   *   }
   *   ```
   *   正好接上 `R11031.ids` 铺好的 `passIdG`/`fightIdLs` ✓
   *   （另：`executeEndlessFight` 不走 `getFightSceneEftDataGroup`，`scene_id` 随便给个 101 即可）
   *
   * ## ★ 次数：**挑战不扣次数**（与 `onEnter` 的 type=1 口径一致）
   *   客户端塔面板底部写的是「剩余**扫荡**次数」，挑战按钮没有任何次数门槛
   *   （见 `onEnter` 里 `LADDER` 那段长注释）；扣次数会把爬到一半的玩家卡死。
   */
  /** Freeze the actual friend's unit at first battle. A synthetic int32 id avoids colliding with local hero ids. */
  private endlessUnits(ctx:GameContext,player:Player,run:EndlessRun):{units:BattleUnit[];support?:SupportSnapshot} {
    const units=ourUnits(ctx,player,undefined,1,run.positions??getTrialFormation(player));
    if(run.positions){
      if(run.support && Object.values(run.positions).includes(run.support.unit.id))units.push(restoreSupport(run.support));
      return {units:units.sort((a,b)=>a.pos-b.pos),support:run.support};
    }
    const roleId=Number(ctx.data.assist_role_id??0);
    if(roleId===0)return {units};
    const pos=Number(ctx.data.assist_pos);
    if(!Number.isSafeInteger(pos)||pos<1||pos>6||units.some(u=>u.pos===pos))throw Error('支援站位无效或已占用');
    const support=resolveSupport(ctx,HELP_TYPE_ENDLESS,roleId,pos);
    units.push(restoreSupport(support));return {units:units.sort((a,b)=>a.pos-b.pos),support};
  }

  private onEndlessChallenge(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    try { player.commitMutation(() => this.settleEndlessChallenge(ctx)); }
    catch (error) {
      ctx.world.log.error(`试练塔结算保存失败 rid=${player.rid}: ${String(error)}`);
      ctx.session.send(NProto.R11031, { res: 0, msg: '保存失败，请重试', is_win: 0, buff_id: 0, ids: [], is_quit: 0 });
    }
  }

  private settleEndlessChallenge(ctx: GameContext): void {
    const session = ctx.session;
    const player = session.player;
    if (!player) return;
    const save = getSave(player, ctx.world.now?.() ?? Math.floor(Date.now() / 1000));
    const data = ctx.world.deps.data;

    const fail = (msg: string): void => {
      session.send(NProto.R11031, { res: 0, msg, is_win: 0, buff_id: 0, ids: [], is_quit: 0 });
    };

    const order = save.trial.status === 3 ? save.trial.start : save.trial.next;
    if (order > ET_MAX_ORDER) {
      fail('已通关全部关卡');
      return;
    }
    const dungeonId = this.endlessDungeonId(order);
    const row = trialStages(ctx)[String(order)];
    if (!row) {
      ctx.world.log.warn(`试练塔配置缺失 rid=${player.rid} order=${order} dungeon_id=${dungeonId}`);
      // rv11031在res=0时立即返回，不会读取ids末项或请求不存在的战报。
      fail('关卡配置缺失，请稍后重试');
      return;
    }

    /** ① 0保留无增益兼容；有增益时必须来自本波实际候选。 */
    const buffId = Number(ctx.data.buff_id ?? 0);

    /**
     * ★★★ **一次增益连推 5 关 + 扣血继承**（2026-10-04 用户实测要求）。
     *
     * 客户端玩法说明原文（`main.beautified.js:10578`，`ETCtrl.onClickWh`）：
     * ```
     * 1.该玩法中，玩家必须用一个队伍（最多6个武将）连续战斗多场，每一关的难度都会比上一关更大…
     * 5.战斗过程中不得更换武将，战斗中【武将血量的消耗】都会被下一关继承；
     *   直到所有武将阵亡，挑战结束
     * 7.进入挑战后玩家需要选择一种【增益效果】，此后【每5关】会提供一次选择机会
     * ```
     *
     * makeBattleRecord({stages})一次模拟五关并继承血量；输出逐关stage_records，
     * 客户端根据11031.ids逐关请求11034，分别播放对应的R14002。
     *
     * ## 血量怎么接上
     * - 进来先用 `run.hp`（上一关打完剩下的血）作为开场血量 → `opts.ourHp`
     * - 打完把战报里的 `our_hp_left` 写回 `run.hp` → 下一关就继承上了 ✓
     * - 本轮结束（退出/全灭）清空 ⇒ 下次满血 ✓
     */
    // 从每日实际起点开始每五关重选，起点不必对齐1/6/11。
    const waveEnd = save.endlessRun && save.endlessRun.buffUntil >= order
      ? save.endlessRun.buffUntil : order + ET_BUFF_SPAN - 1;
    // 在锁队、选增益或发奖之前校验整波。缺怪不能退回随机敌军或无敌人胜利。
    const stages: BattleStageGroup[] = [];
    const stageOrders: number[] = [];
    for (let o = order; o <= Math.min(ET_MAX_ORDER, waveEnd); o++) {
      const did = this.endlessDungeonId(o);
      const stageRow = trialStages(ctx)[String(o)];
      const uid = Number(stageRow?.unit_id ?? 0);
      const enemies = unitHeroes(data, uid);
      if (!stageRow ||
          !Number.isSafeInteger(uid) || uid <= 0 || !enemies.length ||
          enemies.some(u => !data.record('hero_data', 'heroBase', Number(u.hero_base_id ?? 0)))) {
        ctx.world.log.warn(`试练塔配置缺失 rid=${player.rid} order=${o} dungeon_id=${did} unit_id=${uid}`);
        fail('关卡配置缺失，请稍后重试');
        return;
      }
      stages.push({
        foes: enemies.map(u => ({ base_id: Number(u.hero_base_id), lev: Number(u.lev ?? 1),
          star: Number(u.star ?? 1), wake_lev: Number(u.wake_lev) || 0, pos: Number(u.pos ?? 0) })),
        foeName: unitName(data, uid) || '敌军', stageId: did,
      });
      stageOrders.push(o);
    }
    const run = this.endlessRun(save);
    /** 本波的增益：存档里记的正是这一波才沿用；否则用本次请求带的 */
    const reuseBuff = run.buffUntil === waveEnd && run.buffId > 0;
    if (!Number.isSafeInteger(buffId) || buffId < 0 ||
        (!reuseBuff && buffId !== 0 && !this.endlessBuffChoice(order).includes(buffId))) {
      fail('请选择本波提供的增益');
      return;
    }
    if (!run.positions) {
      const {units,support} = this.endlessUnits(ctx, player, run);
      if (!units.some(unit => run.hp[String(unit.id)] === undefined || run.hp[String(unit.id)] > 0)) {
        fail('请先布置可出战武将');
        return;
      }
      run.positions = Object.fromEntries(units.map(unit => [String(unit.pos), unit.id]));
      if (support) { run.support = support; consumeSupport(ctx, HELP_TYPE_ENDLESS, support); }
      run.hpMax = Object.fromEntries(units.map(unit => [String(unit.id), unit.hp_max]));
    }
    save.trial.status = 2;
    dailyTaskProgress(player, DAILY_TASK.guardJingzhou, 1);
    const runBuffId = reuseBuff ? run.buffId : buffId;
    const runBuff = this.endlessBuffBonus(ctx, runBuffId);
    if (reuseBuff) runBuff.recoverPct = 0;
    /** 记下本波（下一关进来就知道"这一波的增益已经选过了"） */
    run.buffUntil = waveEnd;
    // A new wave with buff_id=0 explicitly means no bonus; do not leak the
    // previous wave's id into the persisted run state.
    run.buffId = runBuffId;
    player.markDirty('dungeon');

    const record = makeBattleRecord(ctx, player, {
      type: ROUND_FIGHT_TYPE_ENDLESS,
      stageId: dungeonId,
      sceneId: DUNGEON_FIGHT_SCENE,
      stages,
      /** ★ 有增益时才真的改我方属性（不改敌人的缩放基准，增益才"有效"） */
      ourBuff: runBuff,
      /** ★★ 扣血继承：把上一关剩下的血带进这一关 */
      ourHp: run.hp,
      positions: run.positions,
      ourUnits: this.endlessUnits(ctx, player, run).units,
    });
    const win = Number(record.result) === 1;
    const playback = record.stage_records ?? [record];
    player.afterCommit(() => this.endlessReplays.set(session, new Map(playback.map((r, i) => [`${save.day}:${stageOrders[i] ?? order}`, r]))));
    // 此处直接消费服务端对象，尚未经过协议编码；中途战败不能算作打完全部关卡。
    const stagesFought = Math.max(1, Number(record.stages_fought ?? 1));
    /**
     * ★★ 闯过了几关 = 巨报里"打完的关数"；通关的那一关也要算进去
     *   （`stages_fought` 在最后一关打输时 = N 但 cleared = N-1，见 `battle.ts` 注释）
     */
    const clearedStages = win ? stagesFought : Math.max(0, stagesFought - 1);
    const lastOrder = stageOrders[Math.min(clearedStages, stageOrders.length - 1)] ?? order;

    // role_list 是客户端播放所需的入场快照；结算血量用服务端专用字段保存。
    const hpLeft: Record<string, number> = {};
    for (const [id, hp] of Object.entries(record.our_hp_left ?? {})) {
      if (Number(id) > 0) hpLeft[id] = Math.max(0, Math.round(hp));
    }
    /** ★★ 写回存档 —— 这就是"扣血继承到下一关" */
    run.hp = hpLeft;
    player.markDirty('dungeon');

    /** ③ 逐关发奖 + 推进（连打 5 关 ⇒ 打过的每一关都要发奖、都要记通关） */
    let got: { items: { base_id: number; num: number }[]; assets: { label: string; num: number }[] } = {
      items: [],
      assets: [],
    };
    const wonOrders = stageOrders.slice(0, clearedStages);
    for (const o of wonOrders) {
      const stage = trialStages(ctx)[String(o)];
      if (!save.trial.passed.includes(o) && stage?.award) {
        const g = grantByDesc(player, stage.award);
        got = { items: [...got.items, ...g.items], assets: [...got.assets, ...g.assets] };
      }
      if (!save.trial.passed.includes(o)) save.trial.passed.push(o);
      save.trial.best = Math.max(save.trial.best, o);
    }
    save.trial.next = order + clearedStages;
    if (wonOrders.length > 0) {
      player.afterCommit(() => markSystemDirty(player, 'achieve'));
      recordTrialRanking(ctx.world, player);
      /** ★ 通关记录改了必须落盘（漏了这行 = 进度全丢，见 `getSave` 的长注释） */
      player.markDirty('dungeon');
      /** 层数榜（`endlessTrial`）跟着通关记录走 —— 让榜单缓存立刻失效 */
      player.afterCommit(() => ctx.world.invalidateRank());
      if (got.items.length || got.assets.length) {
        player.afterCommit(() => { pushNotice(session, [
          ...got.items.map((it) => ({ base_id: it.base_id, num: it.num })),
          ...got.assets.map((a) => ({ label: a.label, num: a.num })),
        ]);
        new BagModule().pushChange(ctx, StorageType.backpack); });
      }
    }
    /**
     * ★★ 我方全灭（写回的 `hpLeft` 全是 0）⇒ **本轮结束**，清空续战状态。
     *   玩法说明第 5 条：「直到所有武将阵亡，挑战结束」⇒ 下次进来是满血的新一轮 ✓
     */
    const hpVals = Object.values(hpLeft).map((v) => Number(v));
    const allDead = hpVals.length > 0 && hpVals.every((v) => v <= 0);
    if (!win || allDead || save.trial.next > ET_MAX_ORDER) {
      this.resetEndlessRun(player, save);
      ctx.world.log.info(`试练塔本轮结束（全灭） rid=${player.rid} 打到第 ${lastOrder} 关`);
    }

    player.afterCommit(() => { session.send(NProto.R11031, {
      res: 1,
      msg: '',
      is_win: win ? 1 : 0,
      buff_id: runBuffId,
      /**
       * ★★ `ids` = **这一波打过的每一关序号**（客户端排队逐个播：
       *   `for (…) r.push(a.id)` → `passIdG` → `exeStageShow()`）。
       *   ★ 空数组会被客户端无条件读 `s[s.length-1].id` 抛异常 ⇒ 至少给一条 ✓
       */
      ids: (stageOrders.slice(0, stagesFought).length ? stageOrders.slice(0, stagesFought) : [order]).map((o) => ({ id: o })),
      is_quit: 0,
    });
    // 客户端收到11031后逐关请求11034，再由该处理器发送对应14002。

    ctx.world.log.info(
      `试练塔挑战 rid=${player.rid} order=${order}(${String(row.name ?? '')}/${dungeonId}) ` +
        `buff=${runBuffId} bonus=${JSON.stringify(runBuff)} ${win ? '胜' : '负'} ` +
        `回合=${record.round} 敌方${(record.role_list?.[1] as { hero_list?: unknown[] })?.hero_list?.length ?? 0}人 ` +
        `道具${got.items.length}种 资源${got.assets.length}种`
    );

    /**
     * ④ 补推面板 `R11030`。
     *
     * ## 为什么不复用 `scheduleRefresh()`（那套是给过关斩将的塔/日常副本用的）
     *   - `rgmanRefreshHook` 推的是 `R11301`（**过关斩将**那个塔的数据源），跟试练塔无关；
     *   - 试练塔（守卫荆州）的面板数据源就是 `R11030` 本身，而且要带着**新的 `max_id`**
     *     （= 已通关数 + 1）。
     *
     * ## ★★ 两份都发 `sign = 1`（**绝不能发 `sign = 0`**）
     * `rv11030` 里 `0 == e.sign` 才是"打开界面"的分支：
     * ```js
     * if (0 == e.sign) { var o = ETConst.EState;
     *     e.status == o.ready ? this.opElessTUi() : … }
     * ```
     * 挑战的瞬间玩家要么在看战斗动画、要么在看结算面板 —— 这时主动 `opElessTUi()`
     * 会把塔面板**弹到战斗前面**（用户会看到"打一半跳回塔"）。发 `sign=1` 只更新
     * `endLsData`（`maxId`/`sId`/首通档位），不碰任何界面 ✓
     * 玩家要开塔时会自己发 `S11030{sign:0}`，那时 `pushEndlessPanel` 会带上最新的
     * `endLsData` 并在 `+80ms` 后 `scrollV` 滚到当前层 —— 所以**不存在"界面隐藏时
     * scrollV 不生效"这个坑**（那条坑是 `R11301` 的 `showItem2()`，
     * 试练塔这条链里 `rv11030` 完全不碰 `viewport`）。
     *
     * ## 为什么要推两次
     * 坑 1「客户端只在界面创建时拉数据」：所以必须**服务端主动推**，不能等客户端来问。
     * 第一次立刻推（玩家若正开着塔面板 → 立刻看到新层数）；
     * 第二次 +8s 推（覆盖"战斗刚播完、结算面板刚关掉"的时刻，也是幂等的）。
     *
     * ★ 顺带说明：`rv11030` 每次都会 `this.is_quit_fight = !1`，会把
     *   `clsETFightUi` 里"自动再弹一次增益界面"那条路抹掉 —— 这是该协议自身的副作用，
     *   改不掉（不推面板就等于塔停在旧层数，两害相权取其轻）；但塔面板本身数据是新的，
     *   玩家点「挑战」→ `S11033` 照样会拿到下一关的增益选择 ✓
     */
    this.pushEndlessPanel(ctx, 1);
    const rid = player.rid;
    setTimeout(() => {
      const online = ctx.world.getOnline(rid);
      if (!online?.player) return;
      this.pushEndlessPanel({ ...ctx, session: online }, 1);
    }, 8000); });
  }

  /**
   * 领取首通奖励（协议 **11032**）。
   *
   *   S11032 { id }（= 客户端 `sd11032(this.getRewardId)`，`getRewardId` 是 `gNextSTRwId()`
   *                返回的**档位序号**，5/10/…/1000）
   *   R11032 { res, msg, id }
   *
   * 客户端 `rv11032`：
   * ```js
   * if (0 == e.res) return void GlobalCtrl.gInst().showErrorMsg(e.msg);
   * if (this.endLsData) { var i = {}; i.id = e.id, this.endLsData.fAwrdIds.push(i) }
   * this.sendEvent(ETConst.EVT10)      // 结算面板/塔面板刷新首通奖励行
   * ```
   * ⇒ 服务端要做三件事：**校验（能领才领）**、按 `trial_data#3[id].award` 发奖、回 `{res:1,id}`。
   * ★ 奖励走**通用「恭喜获得」弹窗**（`notice_type=1`）：首通奖励是 30 万武将经验，
   *   不弹窗玩家会以为没到账（战报结算面板的 `notice_type=4` 是给战斗奖励用的）。
   * ★ **重复领取必须拒**（`res:0` + 提示），否则客户端可以改包无限刷 200 档奖励。
   */
  private onEndlessFirstAward(ctx: GameContext): void {
    const session = ctx.session;
    const player = session.player;
    if (!player) return;
    const save = getSave(player, ctx.world.now?.() ?? Math.floor(Date.now() / 1000));
    const id = Number(ctx.data.id ?? 0);
    const deny = (msg: string): void => {
      session.send(NProto.R11032, { res: 0, msg, id });
    };
    /** 档位必须是 5 的倍数且在 1..1000 内 */
    if (id < 5 || id > ET_MAX_ORDER || id % 5 !== 0) {
      deny('首通奖励档位不正确');
      return;
    }
    if (save.endlessAward.includes(id)) {
      deny('该首通奖励已领取');
      return;
    }
    /**
     * ★★ **必须按顺序领**（只能领"下一个还没领的档位"）。
     *
     * 依据是客户端只可能发这一个值：`upRwrd()` 里
     * ```js
     * s = e.gNextSTRwId();          // 第一个 >「已领档位的最大值」的档位
     * this.gRwrdId = s > t ? 0 : s; // t = maxId（已通关数+1）；s > t → 0（按钮置灰）
     * … e == this.cp15 ? i.sd11032(this.getRewardId)   // 只发 gRwrdId
     * ```
     * 而 `gNextSTRwId()` 的实现是「拿 `fAwrdIds`（= 已领档位）的**最后一个**去 `gNextSTRw` 找下一个」：
     * ```js
     * var e = t.fAwrdIds; if (e.length > 0) { var i = e[e.length - 1];
     *     if (i.id >= ETConst.MAXID_SGC) return null; var s = this.gNextSTRw(i.id); return s ? s.id : this.gNextSTRw(0).id }
     * ```
     * ⇒ 从 `0` 开始每 5 关往下推，**不会跳档**。
     * 服务端不做这个校验的话，改包就能"跳着领"：虽然总额不变，
     * 但面板上"已领"的档位会断档（`gNextSTRwId` 只认最后一个），表现和真服不一致。
     *
     * ★ 顺序校验要放在"已通关数"校验**前面**，否则跳档请求会被"还没打到这一档"先拦掉，
     *   永远看不出到底拦的是哪条规则（写测试时踩过一次）。
     */
    const claimed = [...save.endlessAward].sort((a, b) => a - b);
    const nextTier = (claimed[claimed.length - 1] ?? 0) + 5;
    if (id !== nextTier) {
      deny(`请按顺序领取（下一个是第 ${nextTier} 档）`);
      return;
    }
    if (id > this.endlessCleared(ctx, save)) {
      deny('还没打到这一档');
      return;
    }
    const tier = ctx.world.deps.data.sheet<{ award?: unknown }>('trial_data', '3')[String(id)];
    if (!tier?.award) {
      deny('首通奖励配置缺失');
      return;
    }
    let got: GrantResult;
    try { got = player.commitMutation(() => {
      save.endlessAward.push(id);
      save.endlessAward.sort((a, b) => a - b);
      player.markDirty('dungeon');
      return grantByDesc(player, tier.award);
    }); } catch (error) {
      ctx.world.log.error(`试练塔首通保存失败 rid=${player.rid}: ${String(error)}`);
      deny('保存失败，请重试'); return;
    }
    pushGainPopup(session, got);
    new BagModule().pushChange(ctx, StorageType.backpack);
    session.send(NProto.R11032, { res: 1, msg: '', id });
    /** 面板跟着刷新（新的 `first_award_ids` 里就有这一档了） */
    this.pushEndlessPanel(ctx, 1);
    ctx.world.log.info(
      `试练塔首通奖励 rid=${player.rid} tier=${id} 道具${got.items.length}种 资源${got.assets.length}种`
    );
  }

  /**
   * 关卡战报请求（协议 **11034**）—— 客户端 `exeStageShow()` 拿 `passIdG[0]` 发的。
   *
   *   S11034 { id }（= 序号）
   *   R11034 { res, msg, id }
   *
   * ## ★ 这条链路在「一次只打一关」时其实用不到，但必须实现
   * `rv11031` 收到 `ids` 后会 `exeStageShow()`：它先 `isStageEmpty()` 判断
   * —— `passIdG` 是**上一层推上来的**数组，打完一关后已经是空数组（`[]` 是 truthy，
   * 但 `0 != t.length` 为 false）→ **直接 `finishEtFight()`，不会发 11034**。
   * 所以正常路径根本不会进来（这也是参考实现只需要回 `ids` 不用管 11034 的原因）。
   * 但只要哪次 `passIdG` 里还有剩余（比如客户端本地连播多关），
   * 缺了它就会**卡在"播放战斗"界面**（`res != fail` 才会去 `splice`），所以按同样的口径回一条。
   *
   * ★ `R11034` 的 `res` 客户端只判 `== NNetConst.errorCode.fail`（0），
   *   回 `res:1` + 原样回 `id` 即可；**不要**在这里再推进/发奖（11031 已经结算过了）。
   */
  private onEndlessStage(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const order = Number(ctx.data.id ?? 0);
    const day = getSave(player, ctx.world.now?.() ?? Math.floor(Date.now()/1000)).day;
    const record = this.endlessReplays.get(ctx.session)?.get(`${day}:${order}`);
    if (!record) {
      ctx.session.send(NProto.R11034, { res: 0, msg: '战报已失效，请重新挑战', id: order });
      return;
    }
    ctx.session.send(NProto.R11034, { res: 1, msg: '', id: order });
    ctx.session.send(NProto.R14002, record as unknown as Record<string, unknown>);
  }

  /**
   * 退出挑战（协议 **11035**）。
   *
   *   S11035 {}   →   R11035 { res, msg }
   *
   * 客户端 `rv11035`：`0 == e.res ? showErrorMsg(e.msg) : (this.is_quit_fight = !0,
   * EntityMgr.gInst().backEndlessQuit(!0))` —— 它只是让客户端"退回主城"，**结算逻辑在服务端**：
   * 塔的每关奖励在 `11031` 赢的那一刻就已经发了，这里**没有额外奖励可补**
   * （参考实现同口径：退出不额外发奖）。
   * 所以这里只做两件事：回 `res:1`、把面板状态推成 `status=end`
   * （`rv11030` 里 `status == end` 时塔面板显示「今日已通N关」那一行）。
   */
  private onEndlessQuit(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    /**
     * ★★★ **退出 = 本轮结束 ⇒ 清空续战状态（下次进来满血）** —— 2026-10-04 修。
     *
     * 玩法说明第 5 条：「【武将血量的消耗】都会被下一关继承；**直到所有武将阵亡，挑战结束**」，
     * 第 1 条：「玩家必须用一个队伍连续战斗多场」。玩家主动退出 = 主动结束这一轮，
     * 下次进来是**新的一轮**（满血、重新选增益）✓
     *
     * ⚠️ 原来这里**只回包 + 推面板，没有重置** ✗ ⇒ 退出再进还是残血，
     *    玩家永远回不到满血（实测断言「退出后血量回满」失败）。
     *    `DungeonSave.endlessRun` 的注释里写明了三个清空时机，这里是其中之一。
     */
    try {
      player.commitMutation(() => this.resetEndlessRun(player, getSave(player, ctx.world.now?.() ?? Math.floor(Date.now() / 1000))));
    } catch (error) {
      ctx.world.log.error(`试练塔退出保存失败 rid=${player.rid}: ${String(error)}`);
      ctx.session.send(NProto.R11035, { res: 0, msg: '保存失败，请重试' });
      return;
    }
    player.afterCommit(() => this.endlessReplays.delete(ctx.session));
    player.afterCommit(() => ctx.session.send(NProto.R11035, { res: 1, msg: '' }));
    /**
     * ★ 这里用 `sign=0`（会开塔面板）是**故意的**：退出挑战时玩家已经不在战斗里，
     *   客户端的 `rv11035` 紧接着就是 `backEndlessQuit(!0)` 退回主城，
     *   此时把塔面板开出来不会打断任何东西。
     * （★ 挑战后的补推则必须用 `sign=1`，否则会把塔弹到战斗动画前面 —— 见 `onEndlessChallenge`。）
     *
     * ★ 不用 `status=end`：`EState.end` 的分支文案是「今日已通N关」，读的是
     *   `maxNums = today_max_count`（服务端发的是**剩余次数**），文案会对不上。
     */
    player.afterCommit(() => this.pushEndlessPanel(ctx, 0));
    ctx.world.log.info(`试练塔退出挑战 rid=${player.rid}（本轮结束，血量已重置为满血）`);
  }

  /** 过关斩将的关卡 id 列表（按顺序） */  private endlessIds(ctx: GameContext): number[] {
    const rows = ctx.world.deps.data.records<{ id?: unknown; type?: unknown; pre_id?: unknown }>('dungeon_data', 'baseConfig');
    return rows
      .filter((r) => Number(r.type) === ENDLESS_TYPE)
      .map((r) => Number(r.id ?? 0))
      .filter((n) => n > 0)
      .sort((a, b) => a - b);
  }

}
