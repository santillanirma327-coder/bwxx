/** dungeonRules: extracted domain helpers; protocol registration stays in modules/dungeon.ts. */
import type { GameContext } from '../types.ts';
import { hasPrivilege, PRIVILEGE } from './rechargeState.ts';
import { getDungeonSave as getSave } from './dungeonState.ts';


export interface DungeonRow {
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
export const ENDLESS_TYPE = 1;
/**
 * 一次「增益选择」覆盖几关（客户端玩法说明第 7 条 + 首通奖励每 5 关一档，两处都是 5）。
 *
 * ```js
 * // main.beautified.js:10578（ETCtrl.onClickWh，守卫荆州的「玩法说明」弹窗）
 * "7.进入挑战后玩家需要选择一种【增益效果】加强战斗能力，此后【每5关】会提供一次选择机会"
 * ```
 */
export const ET_BUFF_SPAN = 5;

/** 客户端 `ETConst.MAXID_SGC`：trial_data 的档位上限（每 5 关一档，到 1000） */
export const ET_MAX_ORDER = 1000;
/**
 * 助战类型：守卫荆州/试练塔 = `1`。
 * `EmbattleConst.embattleHelpType = { emdless: 1, expedition: 2, singCamp: 3 }`
 * （`reference/main.beautified.js:78064`）；`help.ts` 按 `type` 各存一份选择。
 */
export const HELP_TYPE_ENDLESS = 1;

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
export const ET_BUFF_IDS: readonly number[] = [10001, 10002, 10003, 10004, 10005, 10006, 10007, 10008, 10009];

/** 上面那 9 条的成员判定（`buff_id` 是否合法 —— 非法就按"无增益"处理，但仍然照常开打） */
export const ET_BUFF_ID_SET = new Set<number>(ET_BUFF_IDS);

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
export function trialStages(ctx: GameContext): Record<string, TrialStageRow> {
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
export const JIUZHOU_TYPE = 7;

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
export const BATTLE_DUNGEON_TYPES = new Set<number>([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
export const isCountryRoad = (type: number): boolean => type >= 8 && type <= 11;

/** 客户端 `FightConst.ERoundFightType.dungeon` */
export const ROUND_FIGHT_TYPE_DUNGEON = 3;

/**
 * 副本战斗用的场景 id。
 * `fight_scene_data.fight_scene` 只定义 **101~109**；101 是"无特效"的素场景，
 * 主线章节用的是 103~106（见 `main_guard_data.chapterData[].scene`）。
 */
export const DUNGEON_FIGHT_SCENE = 101;

/**
 * ★★★ **试练塔（守卫荆州）战报的 `type` = 5 = `FightConst.ERoundFightType.endlessTrial`**。
 *
 * 不能复用 `ROUND_FIGHT_TYPE_DUNGEON`（3）：客户端 `recvFightFrame` 会
 * `this.m_fightType = t.type`，而 `R11031`/`R11034` 这两条协议**不带 type**，
 * 战报是唯一给 `m_fightType` 赋值的地方 —— 发 3 会走 dungeon 分支
 * （切主城 + `RgManCtrl.remainStage2`），永远进不了 endlessTrial 的结算分支。
 * 详见 `onEndlessChallenge` 的长注释。
 */
export const ROUND_FIGHT_TYPE_ENDLESS = 5;
