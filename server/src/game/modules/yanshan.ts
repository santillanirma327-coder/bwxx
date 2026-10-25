/**
 * ★★★ **炎山焰径**（`YsyjCtrl`，协议 `11330 ~ 11337`）—— 2026-10-06 新增。
 *
 * ## 零、它是怎么被认出来的（**逐条出处**）
 *
 * 用户截图上的四段文案在 `language.json` 里**全都能查到**，这就是第一把钥匙：
 * | 截图文案 | `language.json` | 原文 |
 * |---|---|---|
 * | 「已通关卡 0/10」 | **`15207`** | `已通关卡[0]/10` ✓ 一字不差 |
 * | 「难度: 0」 | **`15205`** | `难度：[0]` |
 * | 「规则说明」 | **`15211`** | `规则说明` |
 * | （规则正文）10 个关卡 / 2 支队伍 / 30 颗星 | **`15212`** | 「副本一共10个关卡…每当完美收集10个关卡的30颗星，下次重置时难度就会提升1级」|
 * | 「副本奖励」三段（通关/全通/星数） | **`15213` / `15214`** | — |
 *
 * 拿 `15207` 反查客户端 `main.beautified.js`，**全球唯一命中**：
 * ```
 * :76418   this.cp13.text = StringUtil.format(this.gLang("15207"), i.curNum), this.cp16.text = i.star + "/30"
 * ```
 * 这一行所在的类就是面板 view，`vCtrl = YsyjCtrl`：
 * ```
 * :76354   vSkName = "ysyj/YsyjMnSk.exml", vCtrl = YsyjCtrl.gInst()
 * ```
 * 而 `YsyjCtrl`（`:36742-36967`）的 `regNetLit`（`:36757-36758`）**一次性给出全部协议号**：
 * ```
 * this.aNetLit(11330, this.rv11330, …11331 …11332 …11333 …11334 …11335 …11336)
 * ```
 *
 * ### 1. 层级
 * | 东西 | 类名 | 出处 |
 * |---|---|---|
 * | 控制器 | **`YsyjCtrl`** | `:36742`，`__reflect` 名 `YsyjCtrl`（`:36968`）|
 * | 主面板 | **`YsyjMn`**（`ysyj/YsyjMnSk.exml`）| `:76351-76481` |
 * | 关卡节点 | `YsyjItRd`（`ysyj/YsyjRdSk.exml`）| `:161334`，`itemClick` → `sd11332`（`:161344`）|
 * | 关卡列表（「第N关」+星星）| `YsyjList` / `YsyjListRd` | `:76331` / `:161378` |
 * | 奖励弹窗 | `YsyjAwdUi` / `YsyjTip` | `:76311` / `:76482` |
 * | 数据模型 | **`YsyjMd`** | `:90098`，`getCfg`→分表 `2`、`getConCfg`→分表 `4`（`:90130/90136`）|
 *
 * ### 2. 配置表 = **`dungeon_flame_path_data.json`**（★ 名字里一个字都没有"炎山"）
 * `YsyjMd.getConCfg`（`:90135-90140`）读的就是它：
 * ```
 * gConfData("dungeon_flame_path_data_json", "4")
 * ```
 * 本服 `server/data/config/config/dungeon_flame_path_data.json` 只有 3 张分表：
 * | 分表 | 行数 | 字段（**逐字抄**） | 本模块怎么用 |
 * |---|---|---|---|
 * | `2` | 30（键 1..30）| `barrier` / `unit_id_1` / `unit_id_2` / `award` | `award` = **该难度的「通关奖励」**（`15214` 第 1 条）；`unit_id_1/2` 见 §六.1 |
 * | `3` | 30（键 1..30）| `first_fc` / `pass_award` / `ten_star_award` / `twenty_star_award` / `thirty_star_award` / `conditions_1` / `conditions_2` / `conditions_3` | **一个难度的"奖励 + 星条件池"** ⇒ `R11330.start_award`(10/20/30) + `pass_award` + `R11332.cond_list` |
 * | `4` | 61 | `id` / `type` / `conditions` / `dec` | 星条件真值表（只读 `dec` 给客户端显示，判定见 §五）|
 *
 * ★★ **分表行键 = 难度**（1..30 ⇒ 最高 30 级难度），**不是**关卡：
 *   1. 面板**只要 10 个关卡**（`15212`「一共10个关卡」、`15207`「/10」、`:76419` 的 `for (s=1; 10>s; s++)` 取 `line1..line9` 九条连线 = 10 个节点）；
 *   2. 两个分表都是 **30 行**，且
 *      - 分表 `3` 每行自带 **`ten/twenty/thirty_star_award` + `pass_award` + `first_fc`** ——
 *        面板上**只有一套**（3 个星数宝箱 + 1 个终点宝箱）⇒ 这些量必须**按难度**、不能按关卡；
 *      - 分表 `3` 的 `conditions_2`（8 个 id）/ `conditions_3`（4 个 id）是**可选的池**，不是单条条件；
 *      - 两表的奖励 / 条件难度都是**30 步单调递增**（`620→655→690`…），**没有**在 11/21 行处的台阶
 *        ⇒ 不是「3 个难度 × 10 关」，而是「30 个难度档」。
 *   3. ⚠️ `barrier` 字段 30 行**恒为 1**，无法据此区分关卡 ⇒ 该字段**语义待确认**，本模块**不读它**（§六.2）。
 *
 * ### 3. 协议号 = **`11330 ~ 11337`**（`send.json` / `recv.json` 逐字段对照）
 * | 协议 | 方向 | 载荷 | 客户端出处 |
 * |---|---|---|---|
 * | `S11330` 空 | C→S | 拉面板 | `sd11330` `:36763`；`reqDataBeforeEnter` `:36752`、`exeMain` `:36762` **各发一次** |
 * | → `R11330` | S→C | `difficulty, all_barriers, pass_barriers, reset_time, all_stars, start_award[{star,is_reward,award[]}], barriers_data[{barriers_id,best_star,hero_base_id}], has_reward, pass_award[], notice_type, is_reset` | `rv11330` `:36765-36797` |
 * | `S11331 {barriers_id}` | C→S | **开打并结算**（客户端在 `S11333` 存完布阵后立刻发，`:36881`）| `sd11331` `:36798-36804` |
 * | → `R11331` | S→C | `res, msg, barriers_id, cond_list[{condition_id,has_star}], award[], is_all_win, index_list[]` | `rv11331` `:36805-36846` |
 * | `S11332 {barriers_id}` | C→S | 关卡详情（`YsyjItRd.itemClick` `:161344`、`YsyjListRd.btnClick` `:161395`）| `sd11332` `:36847-36855` |
 * | → `R11332` | S→C | `res, msg, barriers_id, barriers_name, award[], cond_list[{condition_id,is_star}], enemy_index_list[{index,fc,enemy_list[]}]` | `rv11332` `:36856-36875` |
 * | `S11333 {list:[{type,pos_list[{pos,id}]}]}` | C→S | 存两套布阵 | `cs11333` `:36876-36878`（`ComEmbattleCtrl.saveYsyjEmb` `:6538`）|
 * | → `R11333` | S→C | `res, msg` | `rv11333` `:36879-36881` → **成功立刻发 `S11331`** |
 * | `S11334` 空 | C→S | 拉回布阵 | `sd11334` `:36882-36883`（`ComEmbattleCtrl` 的 48/49 分支 `:6616`）|
 * | → `R11334` | S→C | `list[{type,pos_list[]}]` | `rv11334` → `embattleBackList` `:36884-36887` |
 * | `S11335 {id,index}` | C→S | **逐场推进**（打完第 index 场继续）| `sd11335` `:36887-36889`；`remainStage` `:36928` |
 * | → `R11335` | S→C | `res, msg, id, index` | `rv11335` `:36890-36897` → `opFRUi(index)`（复用**过关斩将**的战报界面 `ViewConst.ggzjFrUi`）|
 * | `S11336 {star}` | C→S | **领星数奖励**（`star` = 10/20/30）或**终点宝箱**（`star` = **9999**）| `boxBtnClick` `:76396`、`btnClick` `:76402` |
 * | → `R11336` | S→C | `res, msg, star` | `rv11336` `:36901-36903` |
 * | `S11337` 空 | C→S | 读掉开局提示 | `sd11337` `:36904`，在 `rv11330` 弹完提示后调（`:36796`）|
 *
 * ⚠️ **`R11337` 在 `recv.json` 里不存在，客户端 `regNetLit` 也没注册 11337** ⇒ 本模块
 *   **照样注册 `S11337`（要落"提示已读"这个状态）但绝不回包**（瞎回包会让网关多发一帧没人接的数据）。
 *
 * ### 4. 面板字段逐个对上客户端（★ 这几个是**硬约束**）
 * - `barriers_data`：客户端按 **`barriers_id` = 1..10** 找连线（`r.id == 10 - s`，`s` 走 1..9，`:76427`），
 *   节点文案 = **`难度-关卡`**（`i.text = t.diff + "-" + t.id`，`:161355`），星星按 `best_star` 点亮
 *   （`t.star > 2 / > 1 / > 0`，`:161355`、`:161392`）⇒ **`best_star` ∈ 0..3**。
 * - `all_barriers`：只用于「终点宝箱」判定 `i.curNum == i.allNum`（`:76402`）⇒ = **10**。
 * - `all_stars`：`cp1.height = i.star/30*400`、`cp16.text = i.star + "/30"`（`:76418`）⇒ 满值 30。
 * - `start_award`：**必须是 3 条**，且 `star` 分别为 **10 / 20 / 30** ——
 *   `boxBtnClick(t)` 里按 **数组下标** `t` 去配 `r.star == 10*(t+1)`（`:76393-76397`），
 *   `updateData` 也按**下标**取 `awardBox{o}`（`:76433-76436`）⇒ 顺序错一位就配错宝箱。
 * - `is_reward` / `has_reward`：**`0` = 未达成 / `1` = 可领 / `2` = 已领**，取值来自同族的活动任务枚举
 *   `AcvConst.ETaskState`（`rv11330` 把它们直接丢给 `updateData` 里比较，`:76437-76447`）：
 *   `doing` 亮可点、`finish` 播特效、`gain` 收掉 ⇒ 与 `boxBtnClick` 里 `1 == r.is_reward → sd11336`
 *   完全自洽（只有 `1` 才会去「领」）。
 * - `notice_type`：`1/2/3/4` **不是顺序号**，客户端 `switch` 映射（`:36783-36795`）为
 *   `1→15201`（首次开启）/ `2→15203`（上轮完美通关，难度**提升**至 N）/
 *   `3→15202`（上轮**未**完美通关，难度**仍**为 N）/ `4→15204`（已完美通关最高难度）。
 *   ⚠️ `notice_type = 2` 对应 `15203`「提升」，`3` 对应 `15202`「仍为」——**两个是反的**，别记错。
 * - `is_reset`：为真时客户端**直接关掉面板并 return**（`:36777`）⇒ 只在"本轮刚结束"的那一次查询发 1。
 * - `reset_time`：int32 秒级时间戳，`timerFunc` 每 30 秒算 `reset_time - now` 填 `15206`「[0]后重置」
 *   （`:76389-76392`）⇒ 见 §六.3（**本模块回 0**，理由在那一节）。
 *
 * ### 5. 星条件（每关 3 条 = 3 颗星，10 关共 30 星）
 * 三个星格：`YsyjMn.changeView(2)` 用 `cp5.getChildByName("star" + e)` 按**下标 0,1,2** 取
 * （`:71822-71827`）⇒ **`cond_list` 必须恰好 3 条**（多发一条 `r` 就是 null ⇒ 会崩）。
 *
 * 分表 `4` 的 7 种条件（**逐字**）：
 * | type | `conditions` | `dec` |
 * |---|---|---|
 * | 1 | `num:6` | 每队至少上阵6名武将 |
 * | 2 | `realm:N,num:M` | 每队至少有M名X国武将 |
 * | 3 | `realm:N,num:M` | 两支队伍中至少有M名X国武将 |
 * | 4 | `round:3` | 每队通关回合数都不超过3回合 |
 * | 5 | `num:2` | 两支队伍总死亡数不超过2个 |
 * | 6 | `num:1` | 每队死亡人数都不超过1个 |
 * | 7 | `hp_per:5000` | 每队总血量都高于50% |
 *
 * ★ **type 1/2/3 服务端能真判**（只看布阵）：客户端自己的预览判定就是这三条 ——
 *   `ComEmbattleCtrl.ysyjListCheck`（`:6843-6882`）里 `1 == o.type` 判两队各 6 人，
 *   `2 == o.type` 走 `ysyjConCheck`（**每队**分别数 realm），`3 == o.type` 走 `ysyjConCheck2`
 *   （**两队合并**数 realm），其余 type `a.state = !1`（客户端**判不了**）。
 * ★ **type 4~7 判不了** —— `round`（回合数）/死亡/血量只有**真战斗录像**才有；本服没接真战斗
 *   （§六.4）⇒ **本模块的星条件池里不使用 `conditions_3`**，只用 `conditions_1` + `conditions_2`。
 *   ⚠️ "用池里哪一条"配置里**没有字段** ⇒ §六.2 如实标待确认。
 *
 * ### 6. 是不是既有模块的延伸？—— **不是，是独立系统**（证据）
 * 1. **协议段独立**：`11330~11337` 一个 handler 都没有（`grep S1133x server/src` = 0 命中），
 *    而 `rgman.ts` 管的是相邻的 `11301~11313`（`过关斩将/跑男`），两者的**载荷字段完全不同**
 *    （rgman 有 `is_hard/free_complete_times/draw_list`，本系统有 `difficulty/all_stars/start_award`）。
 * 2. **Ctrl 独立**：`YsyjCtrl`（`:36742`）是独立控制器，`m_curModel = new YsyjMd`（`:36745`），
 *    `ModelBase` 里没有任何继承/复用它。
 * 3. **配置表独立**：`dungeon_flame_path_data`（本系统）vs `hard_tower_data`/`dungeon_data`（rgman）/
 *    `maze_data`（`maze.ts`）/`year_beast_data`（`actBs.ts`）/`dungeon_rune_data`（`mingzhao.ts`）。
 * 4. **只是"借用界面"**（**不是**共用数据）：
 *    - 战报界面：`ViewConst.ggzjFrUi` + `RgManCtrl.sendEvent(DailyDungeonConst.EVT14, …)`（`:36925`）——
 *      与过关斩将共用**播放器**，数据仍走本系统的 `R11331`；
 *    - 挑战界面：`SymbolCtrl.openChanll(s)`（`:36875`、`:36907`）——与**冥沼地道**共用 `SymbolChallUi`，
 *      但同一处 `SymbolChallUi.btnClick`（`:71870`）里用 `this.info.cond_list` 分流：
 *      **有 `cond_list` ⇒ `opYsyjEmb()`（`openComEmbattleUi([48,49])`，`:34363`）**，
 *      没有 ⇒ `opEmb()`（冥沼的 `[46,47]`）⇒ 两条链路在**同一个界面里明确分开**。
 * 5. **布阵类型独立**：`EmbattleConst.embattleType.ysyj = 48`（`:78059`）、`symbol = 46`（同处），
 *    `ComEmbattleCtrl.exeAfterComEmbattleUi` 里 48/49 → `YsyjCtrl.sd11334()`、46/47 → `SymbolCtrl.cs11157()`
 *    （`:6614-6617`）⇒ 布阵存档也是**两套**。
 *
 * ### 7. 排行榜是**另一条链路**（本模块只提供数据，不注册协议）
 * 面板左下「排行榜」→ `YsyjCtrl.opView(1)` → `DailyDungeonCtrl.openFaRaUi(2)`（`:36950`）→
 * `RankCtrl.send15001(RankConst.RankType.ysyj, 1, 100)`（`:7754-7757`）。
 * `RankConst.RankType.ysyj = 26`（`:83510`）；`FaRankUi`（`:47243`）里：
 * ```
 * :47262  cp7.text = "炎山焰径排行榜"; cp3.text = "难度" + i.self_val1.dataNum + "  " + i.self_val2 + "星"
 * :47269  每行 a.type = RankConst.RankType.ysyj
 * ```
 * 行渲染 `FaRankItem`（`:79211`）同理读 `t.val1.dataNum`/`t.val2`
 * ⇒ **`R15001` 的 `val1` = 难度（int64，客户端取 `.dataNum`）、`val2` = 星数（uint32）**。
 * 所以本模块 export 了 `ysyjRankOf()` 给 `world.rankEntries()` / `rank.ts` 用（**只读、不滚动**）。
 *
 * ## 八、**未确认 / 未实现**（照规矩如实列，绝不编）
 * 1. **敌方阵容**：`dungeon_flame_path_data#2` 的 `unit_id_1/unit_id_2`（`1020001~1020030` /
 *    `1020301~1020330`）**在 `unit_data` 里根本不存在**（`unit` 分表 6480 行里 `[1020000,1030000)`
 *    区间 **0 行**；`hero` 分表同样 0 行；全库只有本表引用它们）⇒ **拿不到敌人 ID / 等级 / 星级**。
 *    本模块：`R11332.enemy_index_list[].enemy_list` 回**空数组**、`fc` 回 **0**；
 *    `R11330.barriers_data[].hero_base_id` 用**兜底真实武将**（`FALLBACK_HERO_BASE`，见常量注释）。
 * 2. **"池里哪一条属于哪个关卡"**：`conditions_2` 是 8 个 id 的池，配置里**没有**关卡→条件的映射字段。
 *    本模块的选法写死在 `condIdsOf()` 里并标注为**待确认**（改规则只改那一个函数）。
 * 3. **重置周期**：`15206` 只说"…后重置"、`15212` 只说"下次重置"，**全库没有周期/时间字段**
 *    （`relics_adv_data#relicsAdv[6].desc` 是「**全天开启**」，那是"入口常开"不是"不重置"）
 *    ⇒ 本模块 **`reset_time` 回 0**（客户端 `e > 0` 才刷新倒计时，`:76392`，回 0 就停在默认文案，**不崩**），
 *    并且**不按时间**滚动，只按 `15212` 里唯一写了条件的那条走：
 *    **集满 30 星、且本轮该领的奖都领完 ⇒ 下一次拉面板时难度 +1**（`rollover()`）。
 *    ⚠️ "必须领完"这一步是**本模块的推导**（否则 30 星档与终点宝箱会随难度切换而永远领不到，
 *    冒烟台实测过）——**待确认**，要改成"定时"只需改 `rollover()` 一处；
 *    手动结束本轮用 `resetRound()`（`notice_type = 3` 只有它会产生）。
 * 4. **真战斗**：`R11331.index_list[]` 的 `hero_stat/ga_stat/s_looks/t_looks` 要真录像；
 *    本模块回**空数组**（与 `mingzhao.ts` 同款处理：客户端对空数组是安全的，
 *    `isStageEmpty()` `:36929` 会直接走结算面板）⇒ 胜负判定见 `judgeWin()`（**占位，已标待确认**）。
 * 5. `first_fc`：分表 `3` 的第 1 行是 0、第 2~30 行是 `999999999970 + n`（**明显是占位序列**）
 *    ⇒ **不读、不用**。真"首通战力"要么接真战斗、要么等一次官方抓包。
 * 6. `R11332` 的 `barriers_name`：客户端 `SymbolChallUi.initView`（`:71836`）读的是 **`e.floor_name`**
 *    （本协议 schema 里**没有**这个字段）⇒ 官方自己的标题也会是 `undefined`。本模块照 schema 发
 *    `barriers_name = ''`（配置里本来也没有关卡名字段）。
 * 7. `R11332` 的 `rName`（最低战力通关者名字）schema 里也没有 ⇒ 客户端会走 `gLang 14105/14106`
 *    的兜底文案，本模块不回（回了也不会被读）。
 */
import type { GameContext, GameModule, ModuleRegistrar } from '../types.ts';
import type { GameData } from '../../data/configLoader.ts';
import { NProto } from '../../protocol/consts.ts';
import type { Player } from '../player.ts';
import { getHeroes, type HeroEntity } from './hero.ts';
import { grantByDesc, parseDescriptors, pushGainPopup, labelItemId, type GrantResult } from '../services/rewards.ts';
import { labelToAttr } from '../services/attrs.ts';
import { heroFightCapacity } from '../services/fighting.ts';
/** ★ 关卡节点头像：`dungeon_flame_path_data#2.unit_id_1` 是个**不存在的单位 id**，见 §八.1 */
import { unitBossId, unitHeroes } from '../services/units.ts';
import { enemyUnitsFromBriefs, makeBattleRecord, ourUnits, type BattleUnit } from '../services/battle.ts';

/* ------------------------------------------------------------------ */
/* 常量（每个都有出处，改之前先看注释）                                 */
/* ------------------------------------------------------------------ */

/** 配置表名（`server/data/config/config/dungeon_flame_path_data.json`，出自 `YsyjMd.getCfg` `:90130`） */
const TABLE = 'dungeon_flame_path_data';
/** 分表 `2`：难度 -> {barrier, unit_id_1, unit_id_2, award} */
const SHEET_STAGE = '2';
/** 分表 `3`：难度 -> {first_fc, pass_award, ten/twenty/thirty_star_award, conditions_1/2/3} */
const SHEET_DIFF = '3';
/** 分表 `4`：星条件真值表（`YsyjMd.getConCfg` `:90136`） */
const SHEET_COND = '4';

/**
 * 每个难度几个关卡 = **10**。
 * 出处：`language.json:15212`「副本一共10个关卡」+ `language.json:15207`「已通关卡[0]/10」
 *      + `main.beautified.js:76419` `for (s=1; 10>s; s++) cp9.getChildByName("line"+s)`（9 条连线 = 10 节点）
 */
const BARRIERS = 10;

/** 满星 = 30（`main.beautified.js:76418` `cp1.height = i.star/30*400`、`cp16.text = i.star + "/30"`）*/
const STAR_MAX = 30;

/**
 * 每个关卡的星条件条数 = **3**（10 关 × 3 = 30 星）。
 * 出处：`YsyjMn.changeView(2)` `:71822-71827` 按**下标**取 `cp5.getChildByName("star" + e)`
 *      ⇒ 多于 3 条时 `getChildByName` 返回 null，`r.source` 会**直接抛错**。
 */
const COND_SLOTS = 3;

/** 星数奖励的三个档（`boxBtnClick` `:76396` 用 `10 * (t + 1)`，t 走 0..2）*/
const STAR_TIERS = [10, 20, 30] as const;

/** 「终点宝箱」用的伪档位（`main.beautified.js:76402` `e.sd11336(9999)`）*/
const CLAIM_PASS = 9999;

/**
 * 关卡节点头像兜底（`10200xx` 全是空 id，见 §八.1）。
 * ⚠️ **不能回 0**：`YsyjCtrl.rv11330` `:36773-36774` 会 `getHeroBaseByBaseId(id).name`，
 *    而 `HeroCtrl.getHeroBaseByBaseId` 查不到时返回 **null**（`:19203-19207`）⇒ **整包处理抛异常**。
 *    这与 `rgman.ts:78` 的兜底是同一个原因、同一个值（真实存在的武将 base_id）。
 */
const FALLBACK_HERO_BASE = 105010;

/** 两套布阵的队型（`EmbattleConst.embattleType.ysyj = 48` `:78059`；`openComEmbattleUi([48,49])` `:34363`）*/
const EMB_TYPES = [48, 49] as const;

/** 一个队伍最多几个位置（`EmbattleConst.EMBATTLE_MAX_COUNT = 6`，`:78056`）*/
const POS_MAX = 6;

/**
 * 功能开启等级 = **185**。
 * 出处：`relics_adv_data#relicsAdv[6] = {type:6, bgImg:"ll_bg_ysyj", desc:"全天开启", lev:185}`
 *      （`RelicsAdvCtrl.getDataList` `:139565` 用 `e.lev >= n.lev` 决定入口是否可点）
 *      + 客户端常量 `GlobalConst.EFunOpenLevel.ysyj = 185`（`:78962`，`:94069` 用它挡入口）。
 */
const UNLOCK_LEV = 185;

/* ------------------------------------------------------------------ */
/* 存档                                                                */
/* ------------------------------------------------------------------ */

/** 一个难度（"一轮"）里的进度 */
export interface YanshanRound {
  /** 每个关卡的 3 条星条件达成情况（下标 0..2，1 = 已达成过；只增不减）*/
  cond: Record<string, number[]>;
  /** 每个关卡的星数 = `cond` 里 1 的个数（0..3）—— `R11330.barriers_data[].best_star` */
  stars: Record<string, number>;
  /** 每个关卡是否通关过（客户端用 `star > 0` 挡下一关 ⇒ 见 `stars`）*/
  passed: Record<string, number>;
  /** 每个关卡的「通关奖励」是否已发（`15214` 第 1 条：重复挑战不会再次获得）*/
  firstGot: Record<string, number>;
  /** 已领的星数档（10/20/30）*/
  starClaimed: number[];
  /** 终点宝箱（全难度通行奖励）是否已领：0 未领 / 1 已领 */
  passClaimed: number;
}

/** 一组布阵（与 `S11333` 的 `list[]` 同形；`id` = **武将实例 id**，与 `rgman.ts` 口径一致）*/
export interface YanshanTeam {
  type: number;
  pos_list: { pos: number; id: number }[];
}

/** 炎山焰径存档（`player.get('yanshan')`）*/
export interface YanshanSave {
  /** 当前难度（**0 起**：截图「难度: 0」= `language.json:15205` 直接格式化 `i.diff`）*/
  difficulty: number;
  /** 各难度档的进度，key = 难度（0 起，字符串化）*/
  rounds: Record<string, YanshanRound>;
  /** 两套布阵（`S11333`）*/
  teams: YanshanTeam[];
  /** 本轮已集满 30 星（下一次 `S11330` 时难度 +1）*/
  perfect: number;
  /** 待客户端读掉的开局提示（0 = 无；1..4 见 §零.4 的 notice_type 表）*/
  notice: number;
  /** 下一次 `S11330` 需要发 `is_reset = 1`（客户端会关掉面板，`:36777`）*/
  needReset: number;
  /** 是否已经开过一次面板（首次开启才有 notice=1）*/
  opened: number;
}

function emptyRound(): YanshanRound {
  return { cond: {}, stars: {}, passed: {}, firstGot: {}, starClaimed: [], passClaimed: 0 };
}

export function getYanshanSave(player: Player): YanshanSave {
  const s = player.get<YanshanSave>('yanshan', () => ({
    difficulty: 0,
    rounds: {},
    teams: [],
    perfect: 0,
    notice: 0,
    needReset: 0,
    opened: 0,
  }));
  /** 老存档补字段（加字段时不用写迁移脚本）*/
  if (!s.rounds || typeof s.rounds !== 'object') s.rounds = {};
  if (!Array.isArray(s.teams)) s.teams = [];
  if (!Number.isFinite(Number(s.difficulty))) s.difficulty = 0;
  return s;
}

function roundOf(save: YanshanSave, difficulty: number): YanshanRound {
  const key = String(difficulty);
  let r = save.rounds[key];
  if (!r) {
    r = emptyRound();
    save.rounds[key] = r;
  }
  if (!r.cond || typeof r.cond !== 'object') r.cond = {};
  if (!r.stars || typeof r.stars !== 'object') r.stars = {};
  if (!r.passed || typeof r.passed !== 'object') r.passed = {};
  if (!r.firstGot || typeof r.firstGot !== 'object') r.firstGot = {};
  if (!Array.isArray(r.starClaimed)) r.starClaimed = [];
  return r;
}

/**
 * ★★ **排行榜用（只读）**：难度 + 星数。
 *
 * `rank.ts` / `world.rankEntries()` 调它时**绝不能**走 `getYanshanSave()` 之外的东西 ——
 * 尤其**不许**调 `rollover()`：`world.rankEntries()` 对**离线玩家**用的是临时 `Player`，
 * 在那里改存档只会污染内存（`mingzhao.ts` 的 `onRank` 有同款注释）。
 */
export function ysyjRankOf(player: Player): { difficulty: number; stars: number } {
  const s = player.get<YanshanSave>('yanshan', () => ({
    difficulty: 0,
    rounds: {},
    teams: [],
    perfect: 0,
    notice: 0,
    needReset: 0,
    opened: 0,
  }));
  const d = num(s.difficulty);
  const r = s.rounds?.[String(d)];
  let stars = 0;
  if (r?.stars) for (let b = 1; b <= BARRIERS; b++) stars += num(r.stars[String(b)]);
  return { difficulty: d, stars };
}

/* ------------------------------------------------------------------ */
/* 工具                                                                */
/* ------------------------------------------------------------------ */

function num(v: unknown, fallback = 0): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

/** 分表 `3` 的一行 */
interface DiffRow {
  first_fc?: unknown;
  pass_award?: unknown;
  ten_star_award?: unknown;
  twenty_star_award?: unknown;
  thirty_star_award?: unknown;
  conditions_1?: unknown;
  conditions_2?: unknown;
  conditions_3?: unknown;
}

/** 分表 `2` 的一行 */
interface StageRow {
  barrier?: unknown;
  unit_id_1?: unknown;
  unit_id_2?: unknown;
  award?: unknown;
}

/** 分表 `4` 的一行 */
interface CondRow {
  id?: unknown;
  type?: unknown;
  conditions?: unknown;
  dec?: unknown;
}

/**
 * 难度 -> 分表 `2` / `3` 的行。
 * ★ 分表行键 = **难度 + 1**（行键 1..30；难度 0 起，见 §零.2 与 `15205`）。
 */
function rowOf(data: GameData, sheet: string, difficulty: number): Record<string, unknown> | undefined {
  const table = data.sheet<Record<string, unknown>>(TABLE, sheet);
  return table[String(num(difficulty) + 1)];
}

/** 分表 `3` 的最大难度档数（= 行数；本服 30）*/
function maxDifficulty(data: GameData): number {
  const table = data.sheet<Record<string, unknown>>(TABLE, SHEET_DIFF);
  const keys = Object.keys(table)
    .map((k) => Number(k))
    .filter((n) => Number.isFinite(n) && n > 0);
  if (keys.length === 0) return 1;
  return Math.max(...keys);
}

/** 分表 `4`：条件 id -> 行 */
function condRow(data: GameData, id: number): CondRow | undefined {
  return data.sheet<CondRow>(TABLE, SHEET_COND)[String(num(id))];
}

/* ------------------------------------------------------------------ */
/* ★★★ 真战斗：敌方单位解析（2026-10-21 补）                            */
/* ------------------------------------------------------------------ */

/**
 * ★★★ 把 `dungeon_flame_path_data#2.unit_id_1/unit_id_2` 解析成**真实存在的 `unit_data` 单位 id**。
 *
 * ## 原来为什么放弃了
 * 这两列的值长这样：`1020001, 1020301, 1020002, 1020302 …`（30 行 × 2 列 = 60 个）。
 * 直接 `unit_data#unit[1020001]` 查不到 ⇒ 之前结论是「敌方是空 id，拿不到战力」，
 * 于是 `judgeWin()` 直接 `return true`（打赢靠猜 ✗）。
 *
 * ## 实际规律（实测 ✓）
 * 去掉最后一个"层级位"就是真实单位：
 * ```
 *   1020001 → 102001 「铜钱副本 简单」   #hero 6 人（lv10）
 *   1020002 → 102002 「铜钱副本 普通」   #hero 6 人（lv27）
 *   …
 *   1020301 → 102001                    （第二支队伍那一列同族）
 * ```
 * 即 **`102000 + 末两位`**；而且这 9 个单位在 `unit_data#hero` 里**每个都有完整 6 人阵容**、
 * 等级按难度递增（lv10 / lv27 / …）⇒ 正好当"两支队伍各打一场 6v6"的真实敌人 ✓
 *
 * 兜底：先试「当副本 id 查 `dungeon_data.baseConfig[id].unit_id`」（1020001 这类能直接命中 ✓），
 * 再不中就走上面的规律；都拿不到（配置缺失）就返回 `undefined` ⇒ 调用方退回"无敌人"。
 */
function enemyUnitIdOf(data: GameData, raw: unknown): number | undefined {
  const id = Math.trunc(num(raw));
  if (!(id > 0)) return undefined;
  /** ① 直接就是 `unit_data` 单位（万一以后配置修好了）*/
  if (unitHeroes(data, id).length > 0) return id;
  /** ② 当副本 id 解析（`1020001` → `unit_id: 102001`）*/
  const dgn = data.record<Record<string, unknown>>('dungeon_data', 'baseConfig', id);
  const viaDungeon = Math.trunc(num(dgn?.unit_id));
  if (viaDungeon > 0 && unitHeroes(data, viaDungeon).length > 0) return viaDungeon;
  /** ③ 规律：`102000 + 末两位` */
  const derived = 102000 + Number(String(id).slice(-2));
  if (Number.isFinite(derived) && unitHeroes(data, derived).length > 0) return derived;
  return undefined;
}

/** `unit_data#hero` 的 6 人阵容 → `enemyUnitsFromBriefs` 吃的 brief 列表 */
function enemyBriefsOf(
  data: GameData,
  unitId: number | undefined
): { base_id: number; lev: number; star: number; wake_lev: number; pos: number }[] {
  if (!unitId) return [];
  return unitHeroes(data, unitId)
    .map((h, i) => ({
      base_id: Math.trunc(num(h.hero_base_id)),
      lev: Math.max(1, Math.trunc(num(h.lev, 1))),
      star: Math.max(1, Math.trunc(num(h.star, 1))),
      wake_lev: Math.max(0, Math.trunc(num(h.wake_lev))),
      pos: Math.trunc(num(h.pos)) || i + 1,
    }))
    .filter((b) => b.base_id > 0)
    .sort((a, b) => a.pos - b.pos);
}

/** 把 `"1001,1002,…"` 或 `"1"` 拆成数字数组 */
function idList(raw: unknown): number[] {
  return String(raw ?? '')
    .split(',')
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isFinite(n) && n > 0);
}

/** 解析 `conditions` 里的 `key:value`（客户端 `rv11332` `:36868-36871` 只认 `num` 与 `realm`）*/
function condArgs(raw: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  for (const seg of String(raw ?? '').split(',')) {
    const p = seg.split(':');
    if (p.length === 2) out[p[0]!.trim()] = Number(p[1]);
  }
  return out;
}

/**
 * ★★ **一个关卡的 3 条星条件 id**（下标 0/1/2 分别对应 `cp5` 里的 `star0/star1/star2`）。
 *
 * 出处：分表 `3` 每行给了三个**池**（`conditions_1` = 1 个 / `conditions_2` = 8 个 / `conditions_3` = 4 个）。
 *
 * ⚠️⚠️ **"第几个关卡取池里哪一条"配置里没有任何字段** ⇒ **待确认**。
 *   本模块的选法（**要改就改这一个函数**）：
 *   ```
 *   slot0 = conditions_1[0]                     // type 1「每队至少上阵6名武将」（池里只有 1 条）
 *   slot1 = conditions_2[(b-1) % 4]             // 前 4 个 id = type2「每队至少有M名X国武将」
 *   slot2 = conditions_2[4 + (b-1) % 4]         // 后 4 个 id = type3「两支队伍中至少有M名X国武将」
 *   ```
 *   ⇒ 每个关卡盯住**一个势力**（`b=1..10` 按魏/蜀/吴/群轮转），并且 3 条都**服务端判得了**（§零.5）。
 *   **不使用 `conditions_3`**：type 4~7（回合数/死亡数/血量）只有真战斗才算得出，
 *   硬判等于编造"达成"（§八.4）。
 */
function condIdsOf(data: GameData, difficulty: number, barrier: number): number[] {
  const row = rowOf(data, SHEET_DIFF, difficulty) as DiffRow | undefined;
  if (!row) return [];
  const out: number[] = [];
  const c1 = idList(row.conditions_1);
  if (c1.length > 0) out.push(c1[0]!);
  const c2 = idList(row.conditions_2);
  if (c2.length >= 8) {
    const idx = (Math.max(1, num(barrier, 1)) - 1) % 4;
    out.push(c2[idx]!);
    out.push(c2[4 + idx]!);
  } else {
    for (const id of c2.slice(0, 2)) out.push(id);
  }
  /** ★ 客户端只建了 3 个星格，多了会 null 崩（`:71824-71826`）*/
  return out.slice(0, COND_SLOTS);
}

/* ------------------------------------------------------------------ */
/* 布阵 / 条件判定                                                      */
/* ------------------------------------------------------------------ */

/** 一支已解析的队伍成员：武将实例信息 + `realm`（来自 `hero_data#heroBase[base_id].realm`）*/
interface TeamBrief {
  pos: number;
  heroId: number;
  baseId: number;
  realm: number;
  lev: number;
  star: number;
  stage: number;
  wakeLev: number;
}

/**
 * ★ 2026-10-21 一场真战斗的产物（`fightTeam` 的返回值）——
 * 战报本身 + 客户端 `index_list[]` 要的两个阵容列表 + 敌方单位名。
 */
interface YanshanFight {
  record: Record<string, unknown>;
  enemyName: string;
  /** `index_list.s_hero_list`（我方，`briefOf` 形状 ✓）*/
  ourBriefs: Record<string, unknown>[];
  /** `index_list.t_hero_list`（敌方，来自 `unit_data#hero` 的真实 6 人 ✓）*/
  foeBriefs: Record<string, unknown>[];
}

function realmOf(data: GameData, baseId: number): number {
  const base = data.record<Record<string, unknown>>('hero_data', 'heroBase', baseId);
  return num(base?.realm);
}

/**
 * 把存档里的两套布阵解析成"已存在的武将"。
 * ⚠️ 与 `rgman.ts: hardTeams` 同口径：存档里是**武将实例 id**，要过滤掉已没有的武将。
 */
function teamsOf(data: GameData, player: Player, save: YanshanSave): Record<string, TeamBrief[]> {
  const owned = new Map<number, HeroEntity>();
  for (const h of getHeroes(player).heroes) owned.set(num(h.id), h);
  const out: Record<string, TeamBrief[]> = {};
  const usedHeroes = new Set<number>();
  for (const type of EMB_TYPES) {
    const team = save.teams.find((t) => num(t.type) === type);
    const list: TeamBrief[] = [];
    const seen = new Set<number>();
    const positions = new Set<number>();
    for (const p of team?.pos_list ?? []) {
      const pos = num(p.pos);
      const heroId = num(p.id);
      const hero = owned.get(heroId);
      if (!hero || !Number.isSafeInteger(heroId) || !Number.isSafeInteger(pos) || pos < 1 || pos > POS_MAX || seen.has(heroId) || usedHeroes.has(heroId) || positions.has(pos)) continue;
      seen.add(heroId);
      usedHeroes.add(heroId);
      positions.add(pos);
      list.push({
        pos,
        heroId,
        baseId: num(hero.base_id),
        realm: realmOf(data, num(hero.base_id)),
        lev: num(hero.lev, 1),
        star: num(hero.star, 1),
        stage: num(hero.stage),
        wakeLev: num(hero.wake_lev),
      });
    }
    list.sort((a, b) => a.pos - b.pos);
    out[String(type)] = list;
  }
  return out;
}

/**
 * 判一条星条件是否达成。
 *
 * ★★ **严格照客户端 `ComEmbattleCtrl.ysyjListCheck`（`:6843-6882`）的口径**：
 * ```
 * type 1 : 6 == team48.hero_list.length && 6 == team49.hero_list.length          // :6853
 * type 2 : n = 每队各自的 realm 计数; n[realm] >= num  （**每队都要够**）          // :6859-6872
 * type 3 : n = 两队合并的 realm 计数; n[realm] >= num                            // :6873-6882
 * ```
 * type 4~7 客户端 `a.state = !1`（判不了）⇒ 本模块**不会**把它们选进 `cond_list`（见 `condIdsOf`）；
 * 万一配置改了导致选进来，这里也**只回 false**（不编"达成"）。
 */
function condMet(data: GameData, teams: Record<string, TeamBrief[]>, condId: number): boolean {
  const row = condRow(data, condId);
  if (!row) return false;
  const type = num(row.type);
  const args = condArgs(row.conditions);
  const t48 = teams['48'] ?? [];
  const t49 = teams['49'] ?? [];
  if (type === 1) return t48.length >= POS_MAX && t49.length >= POS_MAX;
  const realm = num(args.realm);
  const need = num(args.num);
  if (type === 2) {
    const count = (list: TeamBrief[]): number => list.filter((h) => h.realm === realm).length;
    return count(t48) >= need && count(t49) >= need;
  }
  if (type === 3) {
    return [...t48, ...t49].filter((h) => h.realm === realm).length >= need;
  }
  /** type 4(回合)/5,6(死亡)/7(血量)：只有真战斗能判 ⇒ 一律不算达成（§八.4）*/
  return false;
}

/* ------------------------------------------------------------------ */
/* 奖励                                                                */
/* ------------------------------------------------------------------ */

/** `GrantResult` -> 协议里的 `[{base_id, quantity}]` */
function rewardList(got: GrantResult): { base_id: number; quantity: number }[] {
  const merged = new Map<number, number>();
  for (const it of got.items) merged.set(num(it.base_id), (merged.get(num(it.base_id)) ?? 0) + num(it.num));
  /**
   * ★★ **资源型道具**（`attrs.ts: RES_ITEM_BASE_ID`）走钱包时 `GrantResult.items` 里**没有它**、
   *   只有 `assets: [{label: 'method_1', num}]`。**不能**用 `Number(label)` 当道具 id ——
   *   那样一律变 0 被过滤掉，玩家"打完了奖励清单是空的"。
   *   `兵法残卷 1000140` / `兵法通卷 1000141` **正好都是这一种**
   *   （`attrs.ts:321` `1000140: 'method_1'`、`attrs.ts:225` `method_1: -93 // PLAYER_METHOD1（兵法残卷）`），
   *   所以这里必须走 `labelItemId()` 反查（与 `rgman.ts: rewardList` 同款）。
   *   ⚠️ 冒烟台实测：不反查时 `R11331.award` / `R11330.start_award[].award` 全是 `[]`。
   */
  for (const a of got.assets) {
    const id = labelItemId(a.label);
    if (id > 0) merged.set(id, (merged.get(id) ?? 0) + num(a.num));
  }
  return [...merged.entries()]
    .filter(([id]) => id > 0)
    .map(([base_id, quantity]) => ({ base_id, quantity }));
}

/** 发一串配置奖励描述符（含「恭喜获得」弹窗）*/
function grant(ctx: GameContext, raw: unknown, out: { base_id: number; quantity: number }[]): void {
  const player = ctx.session.player;
  if (!player) return;
  const entries = raw && typeof raw === 'object' ? ('type' in raw ? [raw] : Object.values(raw)) : [];
  const descriptors = parseDescriptors(raw);
  if (descriptors.length === 0 || descriptors.length !== entries.length) throw Error('炎山奖励配置不完整');
  for (const d of descriptors) {
    const amount = Number(d.num), id = Number(d.base_id), attr = labelToAttr(d.label);
    if (d.type !== 'gain' || !Number.isSafeInteger(amount) || amount <= 0 ||
      (d.label === 'item' ? !Number.isSafeInteger(id) || id <= 0 || !ctx.world.deps.data.record('item_data', 'get_data', id)
        : attr === undefined || attr >= 0)) throw Error('炎山奖励配置无效');
  }
  const got = grantByDesc(player, raw);
  if (got.items.length + got.assets.length !== descriptors.length) throw Error('炎山奖励发放不完整');
  out.push(...rewardList(got));
  pushGainPopup(ctx.session, got);
}

/* ------------------------------------------------------------------ */
/* 模块                                                                */
/* ------------------------------------------------------------------ */

export class YanshanModule implements GameModule {
  readonly name = 'yanshan';

  register(reg: ModuleRegistrar): void {
    const mutation = (cmd: number, action: (ctx: GameContext) => void) => reg.on(cmd, ctx => this.mutate(ctx, action));
    mutation(NProto.S11330, (ctx) => this.onPanel(ctx));
    mutation(NProto.S11331, (ctx) => this.onChallenge(ctx));
    reg.on(NProto.S11332, (ctx) => this.onBarrier(ctx));
    mutation(NProto.S11333, (ctx) => this.onSaveTeam(ctx));
    reg.on(NProto.S11334, (ctx) => this.onGetTeam(ctx));
    reg.on(NProto.S11335, (ctx) => this.onStep(ctx));
    mutation(NProto.S11336, (ctx) => this.onClaim(ctx));
    /**
     * ★ `S11337`：客户端在弹完开局提示后发（`sd11337` `:36904`）。
     *   `recv.json` 里**没有** `R11337`，客户端 `regNetLit` 也没注册 ⇒ **只落状态、绝不回包**。
     */
    mutation(NProto.S11337, (ctx) => this.onNoticeRead(ctx));
  }

  private mutate(ctx: GameContext, action: (ctx: GameContext) => void): void {
    const player = ctx.session.player;
    if (!player) return;
    const session = Object.create(ctx.session);
    session.send = (cmd: number, payload: Record<string, unknown>) => {
      const saved = structuredClone(payload);
      player.afterCommit(() => ctx.session.send(cmd, saved));
    };
    try { player.commitMutation(() => action({ ...ctx, session, reply: session.send })); }
    catch (error) {
      ctx.world.log.error(`炎山保存失败 rid=${player.rid} cmd=${ctx.cmd}: ${String(error)}`);
      // Panel and notice have no failure-response schema; never invent an R11337.
      if ([NProto.S11331, NProto.S11333, NProto.S11336].includes(ctx.cmd)) {
        ctx.session.send(ctx.cmd, { ...ctx.data, res: 0, msg: '操作保存失败，请重试', cond_list: [], award: [], is_all_win: 0, index_list: [] });
      }
    }
  }

  /* ----------------------------- 轮次滚动 ----------------------------- */

  /**
   * 难度推进 / 提示处理。
   *
   * ★★ **本模块不按时间滚动**（理由见 §八.3：全库没有重置周期字段）——
   *   只按 `language.json:15212` 里**唯一写了条件**的那条走：
   *   「每当完美收集 10 个关卡的 **30 颗星**，**下次重置时难度就会提升 1 级**」。
   *
   * ⚠️ **"下次重置" 的时点**：官方那句里的"重置"按 `R11330.reset_time` 应该是个**定时**事件，
   *   但本服拿不到周期（§八.3）。退而求其次，本模块把"本轮真正结束"定义成
   *   **本轮已集满 30 星、并且本轮该领的奖都领完了**（3 个星数档 + 终点宝箱）——
   *   这是唯一既不用编周期、又不会让玩家**看不到自己那一轮的奖励**的时点：
   *   如果一集满 30 星就立刻换难度，`R11330.start_award` 的 30 星档和 `pass_award`
   *   会因为 `roundOf(新难度)` 是空的而**永远领不到**（本模块开发时踩过，冒烟台抓到）。
   *   想改成"定时重置"只需在 `rollover` 里换成时间比较；想手动结束本轮用 `resetRound()`。
   *
   * `is_reset`：本轮刚结束的那一次查询发 1（客户端会关掉面板，`:36777`），
   * 玩家再开面板时就能看到提示（`rv11330` 的 `notice_type` 分支 `:36780-36797`）。
   */
  private rollover(ctx: GameContext, player: Player, save: YanshanSave): void {
    const data = ctx.world.deps.data;
    const maxDiff = Math.max(0, maxDifficulty(data) - 1);
    if (num(save.difficulty) > maxDiff) save.difficulty = maxDiff;

    /** 首次进入：`15201`「恭喜您开启了炎山焰径副本」*/
    if (!save.opened) {
      save.opened = 1;
      if (!save.notice) save.notice = 1;
      player.markDirty('yanshan');
    }

    if (!save.perfect) return;
    /** ★ 本轮还有没领的奖 ⇒ 先别结束本轮（见上面那段注释）*/
    if (this.hasUnclaimed(save)) return;
    /** 本轮已集满 30 星且奖励领完 ⇒ 结束本轮 */
    save.perfect = 0;
    save.needReset = 1;
    if (num(save.difficulty) < maxDiff) {
      save.difficulty = num(save.difficulty) + 1;
      /** `notice_type = 2` ⇒ `15203`「上一轮达成完美通关，本轮重置后的难度提升至：难度[0]」*/
      save.notice = 2;
    } else {
      /** `notice_type = 4` ⇒ `15204`「已经完美通关了最高难度，本轮重置后的难度仍为：难度[0]」*/
      save.notice = 4;
    }
    player.markDirty('yanshan');
  }

  /** 当前难度是否还有未领取的奖励（见 `rollover` 的说明）*/
  private hasUnclaimed(save: YanshanSave): boolean {
    const round = roundOf(save, num(save.difficulty));
    let allStars = 0;
    let passNum = 0;
    for (let b = 1; b <= BARRIERS; b++) {
      allStars += num(round.stars[String(b)]);
      if (num(round.passed[String(b)]) > 0) passNum += 1;
    }
    if (passNum >= BARRIERS && !round.passClaimed) return true;
    for (const star of STAR_TIERS) {
      if (allStars >= star && !round.starClaimed.includes(star)) return true;
    }
    return false;
  }

  /**
   * ★ **手动结束本轮**（GM / 运维用）—— **故意不看"奖励有没有领完"**，
   *   也是 `notice_type = 3`（`15202`「上轮未达到完美通关，本轮重置后的难度仍为」）
   *   唯一可能的来源：本模块没有定时重置（§八.3）。
   */
  resetRound(player: Player, opts: { upgrade: boolean } = { upgrade: false }): void {
    const save = getYanshanSave(player);
    save.perfect = 0;
    save.needReset = 1;
    if (opts.upgrade) {
      save.difficulty = num(save.difficulty) + 1;
      save.notice = 2;
    } else {
      save.notice = 3;
    }
    player.markDirty('yanshan');
  }

  /* ----------------------------- 11330 面板 ----------------------------- */

  private onPanel(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const save = getYanshanSave(player);
    /** ★ 难度推进只在这里做（`S11330`）—— 打完最后一场时**不**推进，免得把玩家正在看的面板关掉 */
    this.rollover(ctx, player, save);
    this.pushPanel(ctx, save);
  }

  /**
   * 下发 `R11330`。字段顺序 / 口径严格照 `recv.json`（客户端按 schema 顺序解码，**漏字段会错位**）。
   *
   * `is_reset`：仅 `rollover()` 标了 `needReset` 的这一次发 1，发完清掉。
   */
  private pushPanel(ctx: GameContext, save: YanshanSave): void {
    const player = ctx.session.player;
    if (!player) return;
    const data = ctx.world.deps.data;
    const diff = num(save.difficulty);
    const row = rowOf(data, SHEET_DIFF, diff) as DiffRow | undefined;
    const stage = rowOf(data, SHEET_STAGE, diff) as StageRow | undefined;
    const round = roundOf(save, diff);

    /**
     * ★ 关卡上限**恒定 10**（`BARRIERS`），与配置行数无关：配置是按**难度**给行的（§零.2）。
     *   `hero_base_id`：配置的 `unit_id_1` 在 `unit_data` 里不存在 ⇒ 会拿到 0 ⇒ 兜底（§八.1）。
     */
    const barriers: { barriers_id: number; best_star: number; hero_base_id: number }[] = [];
    const unitId = enemyUnitIdOf(data, stage?.unit_id_1) ?? 0;
    const boss = unitId > 0 ? unitBossId(data, unitId) : 0;
    let allStars = 0;
    let passNum = 0;
    for (let b = 1; b <= BARRIERS; b++) {
      const star = num(round.stars[String(b)]);
      if (num(round.passed[String(b)]) > 0) passNum += 1;
      allStars += star;
      barriers.push({
        barriers_id: b,
        best_star: Math.max(0, Math.min(COND_SLOTS, star)),
        hero_base_id: boss || FALLBACK_HERO_BASE,
      });
    }

    /** 三个星数档：0 未达成 / 1 可领 / 2 已领（`AcvConst.ETaskState` 口径，见 §零.4）*/
    const starAward = STAR_TIERS.map((star, i) => ({
      star,
      is_reward: allStars >= star ? (round.starClaimed.includes(star) ? 2 : 1) : 0,
      award: this.rewardOf(row, i),
    }));

    const isReset = num(save.needReset) > 0 ? 1 : 0;
    const notice = num(save.notice);
    if (isReset) {
      save.needReset = 0;
      player.markDirty('yanshan');
    }

    ctx.session.send(NProto.R11330, {
      difficulty: diff,
      all_barriers: BARRIERS,
      pass_barriers: passNum,
      /**
       * ⚠️ `reset_time` = **0**：全库查不到重置周期（§八.3）。
       *   客户端 `timerFunc` `:76390-76392` 只在 `e > 0` 时刷新 `15206`，
       *   回 0 ⇒ 倒计时停在默认文案，**不会崩、也不会显示假时间**。
       */
      reset_time: 0,
      all_stars: allStars,
      start_award: starAward,
      barriers_data: barriers,
      /** 终点宝箱：`curNum == allNum && has_reward == 1` 时客户端才发 `sd11336(9999)`（`:76402`）*/
      has_reward: passNum >= BARRIERS ? (round.passClaimed ? 2 : 1) : 0,
      pass_award: this.flatReward(row?.pass_award),
      notice_type: notice,
      is_reset: isReset,
    });
  }

  /** `ten/twenty/thirty_star_award` 按档取（下标 0/1/2 = 10/20/30 星）*/
  private rewardOf(row: DiffRow | undefined, tierIdx: number): { base_id: number; quantity: number }[] {
    const key = ['ten_star_award', 'twenty_star_award', 'thirty_star_award'][tierIdx];
    return this.flatReward(key ? row?.[key as keyof DiffRow] : undefined);
  }

  /** 配置里的一串 `{type,label,…,num}` -> 协议里的 `[{base_id, quantity}]`（不发奖，只做预览）*/
  private flatReward(raw: unknown): { base_id: number; quantity: number }[] {
    if (!raw || typeof raw !== 'object') return [];
    const out: { base_id: number; quantity: number }[] = [];
    for (const v of Object.values(raw as Record<string, { base_id?: unknown; num?: unknown }>)) {
      const id = num(v?.base_id);
      if (id > 0) out.push({ base_id: id, quantity: num(v?.num) });
    }
    return out;
  }

  /* ----------------------------- 11332 关卡详情 ----------------------------- */

  /**
   * `S11332 {barriers_id}` → 关卡详情（挑战前置界面 `SymbolChallUi` 的数据）。
   *
   * ★★ **硬约束**：`SymbolChallUi.initView`（`:71834-71835`）无条件读
   *   ```
   *   var s = e.enemy_index_list[0].fc, r = e.enemy_index_list[1].fc;
   *   ```
   *   ⇒ `enemy_index_list` **必须至少有 2 条**（本系统的"2 支队伍"），否则整包处理抛异常。
   *   本模块回 2 条、`fc = 0`、`enemy_list = []`（敌人配置是空 id，见 §八.1）。
   */
  private onBarrier(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const data = ctx.world.deps.data;
    const id = num(ctx.data.barriers_id);
    const save = getYanshanSave(player);
    const diff = num(save.difficulty);
    const stage = rowOf(data, SHEET_STAGE, diff) as StageRow | undefined;
    const conds = condIdsOf(data, diff, id);

    const fail = (msg: string): void => {
      ctx.session.send(NProto.R11332, {
        res: 0,
        msg,
        barriers_id: id,
        barriers_name: '',
        award: [],
        cond_list: [],
        /** ★ 客户端无条件读 `[0].fc` / `[1].fc` ⇒ 失败包也要给满 2 条 */
        enemy_index_list: [
          { index: 1, fc: 0, enemy_list: [] },
          { index: 2, fc: 0, enemy_list: [] },
        ],
      });
    };

    if (id < 1 || id > BARRIERS) return fail('关卡不存在');
    if (!stage) return fail('关卡配置不存在');
    const enemies = [stage.unit_id_1, stage.unit_id_2].map((raw, i) => {
      const briefs = enemyBriefsOf(data, enemyUnitIdOf(data, raw));
      return { index: i + 1, fc: briefs.reduce((sum, h) => sum + heroFightCapacity(data, h,
        data.record('hero_data', 'heroBase', h.base_id)), 0),
        enemy_list: briefs.map(h => ({ ...h, stage: 0, weak_lev: h.wake_lev, realm: realmOf(data, h.base_id) })) };
    });
    if (enemies.some(group => group.enemy_list.length === 0)) return fail('敌方阵容配置不存在');
    /** 客户端自己也挡（`sd11332` `:36849-36853`，文案 `15208`），服务端再挡一道 */
    if (id > 1) {
      const round = roundOf(save, diff);
      if (num(round.stars[String(id - 1)]) <= 0) return fail('需要前一个关卡通关后才能进行挑战');
    }

    const round = roundOf(save, diff);
    ctx.session.send(NProto.R11332, {
      res: 1,
      msg: '',
      barriers_id: id,
      /** 配置里没有关卡名字段；客户端读的是 `floor_name`（本协议没有）⇒ 见 §八.6 */
      barriers_name: '',
      /** 奖励预览 = 分表 `2` 的 `award`（该难度的通关奖励）*/
      award: this.flatReward(stage.award),
      /** `is_star` = **该星条件以前达成过没有**（挑战前置界面点亮用，`:71826`）*/
      cond_list: conds.map((condition_id, i) => ({
        condition_id,
        is_star: num((round.cond[String(id)] ?? [])[i]) > 0 ? 1 : 0,
      })),
      enemy_index_list: enemies,
    });
  }

  /* ----------------------------- 11333 / 11334 布阵 ----------------------------- */

  /** `S11333 {list}`：存两套布阵。成功后客户端**立刻**发 `S11331`（`rv11333` `:36881`）*/
  private onSaveTeam(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const raw = ctx.data.list;
    const teams: YanshanTeam[] = [];
    const owned = new Set(getHeroes(player).heroes.map(h => h.id));
    const used = new Set<number>(), types = new Set<number>();
    const fail = (msg: string) => ctx.session.send(NProto.R11333, { res: 0, msg });
    if (Array.isArray(raw)) {
      for (const t of raw) {
        const r = t as { type?: unknown; pos_list?: unknown };
        const type = num(r.type);
        if (!(EMB_TYPES as readonly number[]).includes(type)) continue;
        if (types.has(type)) return fail('队伍类型重复');
        types.add(type);
        const posList: { pos: number; id: number }[] = [];
        const positions = new Set<number>();
        if (Array.isArray(r.pos_list)) {
          for (const p of r.pos_list) {
            const q = p as { pos?: unknown; id?: unknown };
            const pos = num(q.pos), id = num(q.id);
            if (!Number.isSafeInteger(pos) || pos < 1 || pos > POS_MAX || positions.has(pos)) return fail('布阵位置无效或重复');
            if (!Number.isSafeInteger(id) || !owned.has(id) || used.has(id)) return fail('武将不存在或重复上阵');
            positions.add(pos); used.add(id); posList.push({ pos, id });
          }
        }
        teams.push({ type, pos_list: posList });
      }
    }
    if (teams.length === 0) {
      ctx.session.send(NProto.R11333, { res: 0, msg: '布阵数据为空' });
      return;
    }
    const save = getYanshanSave(player);
    /** 只留本系统的两个队型（48/49），免得别的界面的 `type` 混进来 */
    save.teams = teams.filter((t) => (EMB_TYPES as readonly number[]).includes(t.type));
    player.markDirty('yanshan');
    ctx.session.send(NProto.R11333, { res: 1, msg: '' });
  }

  /** `S11334`：拉回两套布阵（`ComEmbattleCtrl.embattleBackList`，`:36886`）*/
  private onGetTeam(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const save = getYanshanSave(player);
    ctx.session.send(NProto.R11334, {
      list: EMB_TYPES.map((type) => {
        const t = save.teams.find((x) => num(x.type) === type);
        return {
          type,
          pos_list: (t?.pos_list ?? []).map((p) => ({ pos: num(p.pos), id: num(p.id) })),
        };
      }),
    });
  }

  /* ----------------------------- 11331 挑战结算 ----------------------------- */

  /**
   * `S11331 {barriers_id}`：**开打并结算**。
   *
   * 流程出处：`rv11333`（存布阵成功）→ `sd11331()`（`:36881`）⇒ 服务端必须按**已存的布阵**打。
   * 打完客户端拿 `index_list` 逐场播报（`sd11335`），播完走结算面板。
   *
   * ⚠️ **胜负是占位的**，见 `judgeWin()`；但**星条件是服务端真判的**（只看布阵，见 `condMet`）。
   */
  private onChallenge(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const data = ctx.world.deps.data;
    const id = num(ctx.data.barriers_id);
    const save = getYanshanSave(player);
    const diff = num(save.difficulty);
    const stage = rowOf(data, SHEET_STAGE, diff) as StageRow | undefined;
    const conds = condIdsOf(data, diff, id);

    const fail = (msg: string): void => {
      ctx.session.send(NProto.R11331, {
        res: 0,
        msg,
        barriers_id: id,
        cond_list: [],
        award: [],
        is_all_win: 0,
        index_list: [],
      });
    };

    if (num(player.row.lev, 1) < UNLOCK_LEV) return fail(`等级不足 ${UNLOCK_LEV} 级`);
    if (id < 1 || id > BARRIERS) return fail('关卡不存在');
    if (!stage) return fail('关卡配置不存在');
    const round = roundOf(save, diff);
    /** 与客户端 `sd11332` 同一条门槛（`:36849-36853`，文案 `15208`）*/
    if (id > 1 && num(round.stars[String(id - 1)]) <= 0) {
      return fail('需要前一个关卡通关后才能进行挑战');
    }
    const teams = teamsOf(data, player, save);
    if ((teams['48'] ?? []).length === 0 || (teams['49'] ?? []).length === 0) {
      return fail('请先上阵两支队伍');
    }
    /**
     * ★★ **必须两队各 6 人**才能开打 —— 出处分三处，而且这是唯一能让状态自洽的选择：
     *   1. `15212` 第 1 条：「每个关卡需要上阵 **2 支队伍**进行挑战」；
     *   2. 分表 `4` 的 **type 1** 条件就是「每队至少上阵**6**名武将」（`num:6`），
     *      它**恒定是每个关卡的第 1 条星条件**（`condIdsOf` 的 slot0）；
     *   3. 客户端**用"第 N-1 关的星数 > 0"来放行第 N 关**（`sd11332` `:36851`：
     *      `t - s.id == 1 && 0 == s.star && (e = !1)`）—— 如果允许"打赢了但 0 星"，
     *      客户端就会把玩家**卡死**在下一关（服务端还认为已通关，`pass_barriers` 也涨了）。
     *   ⇒ 打赢必然 ≥ 1 星，两边口径就一致了。
     */
    if ((teams['48'] ?? []).length < POS_MAX || (teams['49'] ?? []).length < POS_MAX) {
      return fail('每队至少上阵6名武将');
    }

    /** 星条件真判（type 1/2/3；见 `condMet` 上方注释）*/
    const met = conds.map((cid) => condMet(data, teams, cid));

    /**
     * ★★★ 2026-10-21 **接真战斗**（原来这里是 `judgeWin() { return true }` 的占位 ✗）
     *
     * 两支队伍各打一场 6v6，敌人来自 `dungeon_flame_path_data#2.unit_id_1/unit_id_2`
     * 解析出的**真实 `unit_data` 单位**（见 `enemyUnitIdOf`：`1020001 → 102001`，
     * 每个单位在 `unit_data#hero` 里都有完整 6 人阵容、等级随难度递增 ✓）。
     *
     * ⇒ `is_all_win` / `index_list[].is_win` / `hero_stat` 全部来自真打 ✓
     *   （原来恒为 1、敌方 `t_hero_list` 是空数组 ⇒ 玩家"没打就赢了" ✓）
     */
    const enemies = [stage.unit_id_1, stage.unit_id_2].map(raw => enemyUnitIdOf(data, raw));
    if (enemies.some(id => id === undefined)) return fail('敌方阵容配置不存在');
    const results = EMB_TYPES.map((type, i) => {
      const team = teams[String(type)] ?? [];
      return this.fightTeam(ctx, player, team, enemies[i]);
    });
    if (results.some(result => !result)) return fail('战斗阵容配置不完整');
    /** **两支队伍都赢**才算通关（`15212` 第 1 条：2 支队伍都要打）*/
    const win = results.every((r) => !!r && Number(r.record.result) === 1);

    /**
     * ⚠️ **只有打赢才记星 / 记通关 / 发通关奖励** ——
     *   原来这三件事在判定胜负**之前**就做了 ⇒ 打输也算通关 ✓（错）。
     *   而且客户端靠"第 N-1 关星数 > 0"放行第 N 关（见 `onChallenge` 上方长注释），
     *   给输的关记星会让客户端与服务端口径不一致 ✓。
     */
    if (win) {
      const slots = (round.cond[String(id)] ?? new Array<number>(COND_SLOTS).fill(0)).slice();
      while (slots.length < COND_SLOTS) slots.push(0);
      for (let i = 0; i < COND_SLOTS; i++) if (met[i]) slots[i] = 1;
      round.cond[String(id)] = slots;
      round.stars[String(id)] = slots.filter((v) => num(v) > 0).length;
      round.passed[String(id)] = 1;
    }

    /** 「通关奖励」：`15214` 第 1 条「重复挑战不会再次获得该奖励」⇒ 每个难度每关只发一次 */
    const awardOut: { base_id: number; quantity: number }[] = [];
    if (win && !round.firstGot[String(id)]) {
      round.firstGot[String(id)] = 1;
      grant(ctx, stage.award, awardOut);
    }

    /** 本轮是否已集满 30 星（真正提升难度在**下一次 `S11330`**，见 `rollover`）*/
    let allStars = 0;
    for (let b = 1; b <= BARRIERS; b++) allStars += num(round.stars[String(b)]);
    if (allStars >= STAR_MAX) save.perfect = 1;
    player.markDirty('yanshan');

    ctx.session.send(NProto.R11331, {
      res: 1,
      msg: '',
      barriers_id: id,
      /** `has_star` = **本次**是否达成（结算界面用；与 `R11332.is_star`「以前达成过」不同）*/
      cond_list: conds.map((condition_id, i) => ({ condition_id, has_star: met[i] ? 1 : 0 })),
      award: awardOut,
      is_all_win: win ? 1 : 0,
      /** 每场都要回（输了也要回，客户端要播"失败"那一场 ✓；原来输了回空数组 ✗）*/
      index_list: results.map((r, i) => this.recordOf(i + 1, results[i])).filter(Boolean),
    });

    player.afterCommit(() => ctx.world.log.info(
      `炎山焰径 rid=${player.rid} 难度${diff} 第${id}关 ${win ? '通关' : '失败'} ` +
        `星${round.stars[String(id)]} 总星${allStars} ` +
        `两场结果=${results.map((r) => (r ? Number(r.record.result) : -1)).join('/')}`
    ));

    /** ★ 面板重推：客户端打完不会自己重拉 `S11330`（`closeRrUi` 只关界面）*/
    this.pushPanel(ctx, save);
  }

  /**
   * ★★★ 2026-10-21 **一支队伍真打一场**（替换原来的 `judgeWin(){return true}` 占位 ✓）
   *
   * ## 为什么现在能真打了
   * 之前放弃的理由是"敌方是空 id、拿不到战力"。但实测规律是：
   * `unit_id_1/2` 去掉层级位就是真实单位（`1020001 → 102001`），而 `unit_data#hero` 里
   * **每个单位都有完整 6 人阵容**（lv10 / lv27 / …，随难度递增 ✓）⇒ 敌人是现成的 ✓。
   * 分表 `3` 的 `first_fc`（0 / `99999999997x`）确实是占位 —— 那个**仍然不读** ✓，
   * 因为现在不需要"按战力比大小"，而是**真跑一场战斗** ✓。
   *
   * @param team 玩家为该队型（48/49）存的 6 个武将（`YanshanTeam.pos_list`）
   * @param enemyUnitId 解析出来的敌方 `unit_data` 单位 id（拿不到时为 `undefined`）
   */
  private fightTeam(
    ctx: GameContext,
    player: Player,
    team: TeamBrief[],
    enemyUnitId: number | undefined
  ): YanshanFight | undefined {
    const data = ctx.world.deps.data;
    const heroIds = team.map((h) => h.heroId).filter((n2) => n2 > 0);
    if (heroIds.length === 0) return undefined;
    /** 我方 = **玩家存的这 6 个武将**（不是阵型！见 `makeBattleRecord` 的 `ourUnits` 参数说明）*/
    const positions = Object.fromEntries(team.map(h => [String(h.pos), h.heroId]));
    const ours: BattleUnit[] = ourUnits(ctx, player, undefined, 1, positions);
    if (ours.length !== POS_MAX) return undefined;
    const ourCount = ours.length;
    const ourHpTotal = ours.reduce((a, u) => a + u.hp_max, 0);
    const ourAtkAvg = Math.round(ours.reduce((a, u) => a + u.atk, 0) / ourCount);
    const briefs = enemyBriefsOf(data, enemyUnitId);
    if (briefs.length === 0) return undefined;
    /** 敌方 = 配置里的真实 6 人；配置缺失时 `foeUnits` 留空 ⇒ 战报只有我方（不编敌人 ✓）*/
    const foes: BattleUnit[] =
      briefs.length > 0 ? enemyUnitsFromBriefs(ctx, briefs, ourCount, ourHpTotal, ourAtkAvg) : [];
    const record = makeBattleRecord(ctx, player, {
      /** `ERoundFightType.adventure = 12`（客户端战斗类型枚举，见 `recvFightFrame`）*/
      type: 12,
      stageId: 0,
      sceneId: 101,
      ourUnits: ours,
      positions,
      foeUnits: foes,
    });
    const unitName = enemyUnitId
      ? String(data.record<Record<string, unknown>>('unit_data', 'unit', enemyUnitId)?.name ?? '')
      : '';
    return {
      record,
      enemyName: unitName,
      ourBriefs: team.map((h) => briefOf(h)),
      foeBriefs: briefs.map((b) => ({
        pos: b.pos,
        base_id: b.base_id,
        lev: b.lev,
        star: b.star,
        stage: 0,
        weak_lev: b.wake_lev,
        realm: 0,
      })),
    };
  }

  /**
   * `R11331.index_list[]` 的一条：**一场真实战斗的播报**（`hero_stat`/`ga_stat` 直接用战斗记录的统计 ✓）。
   *
   * 字段顺序严格照 `recv.json[11331].index_list`：
   * `s_hero_list` = 我方 6 人的位置信息；`t_hero_list` = **真实敌人**（原来恒为空数组 ✗）；
   * `t_name` = 敌方单位名（`unit_data#unit[102001].name` = 「铜钱副本 简单」✓）。
   */
  private recordOf(index: number, r: YanshanFight | undefined): Record<string, unknown> | undefined {
    if (!r) return undefined;
    const record = r.record as unknown as Record<string, unknown>;
    const roleList = (record.role_list ?? []) as Record<string, unknown>[];
    const mine = roleList.find((x) => num(x.group) === 1);
    const theirs = roleList.find((x) => num(x.group) === 2);
    return {
      index,
      is_win: Number(record.result) === 1 ? 1 : 0,
      s_zone_id: num(mine?.zone_id, 1),
      s_name: String(mine?.name ?? ''),
      t_zone_id: num(theirs?.zone_id),
      t_name: r.enemyName || String(theirs?.name ?? ''),
      hero_stat: record.hero_stat ?? [],
      ga_stat: record.ga_stat ?? [],
      s_looks: mine?.looks ?? [],
      s_hero_list: r.ourBriefs,
      t_looks: theirs?.looks ?? [],
      t_hero_list: r.foeBriefs,
    };
  }

  /* ----------------------------- 11335 逐场推进 ----------------------------- */

  /** `S11335 {id,index}`：客户端的播报推进确认（同 `rgman.ts: onFightStep`）*/
  private onStep(ctx: GameContext): void {
    if (!ctx.session.player) return;
    const id = num(ctx.data.id);
    const index = num(ctx.data.index);
    /** 合法场次只有 1/2（`battleRecords` 只发 2 场）*/
    const ok = index >= 1 && index <= 2;
    ctx.session.send(NProto.R11335, {
      res: ok ? 1 : 0,
      msg: ok ? '' : '场次越界',
      id,
      index,
    });
  }

  /* ----------------------------- 11336 领奖 ----------------------------- */

  /**
   * `S11336 {star}`：领星数奖励（`star` = 10/20/30）或终点宝箱（`star` = **9999**）。
   *
   * 出处：`boxBtnClick` `:76396`（星数档，`10 * (t + 1)`，且**只在 `is_reward == 1` 时发**）
   *      与 `btnClick` `:76402`（终点宝箱，`curNum == allNum && aWard_state == 1` 时发 9999）。
   * ⚠️ 客户端**不会**因为领成功而刷新面板（`rv11336` 只处理失败）：`res` 非 0 就什么都不做
   *   （`:36901-36903`）⇒ 服务端必须自己补推 `R11330`。
   */
  private onClaim(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const data = ctx.world.deps.data;
    const star = num(ctx.data.star);
    const save = getYanshanSave(player);
    const diff = num(save.difficulty);
    const row = rowOf(data, SHEET_DIFF, diff) as DiffRow | undefined;
    const round = roundOf(save, diff);

    const reply = (res: number, msg: string): void => {
      ctx.session.send(NProto.R11336, { res, msg, star });
    };
    if (!row) return reply(0, '配置不存在');

    let allStars = 0;
    let passNum = 0;
    for (let b = 1; b <= BARRIERS; b++) {
      allStars += num(round.stars[String(b)]);
      if (num(round.passed[String(b)]) > 0) passNum += 1;
    }

    if (star === CLAIM_PASS) {
      if (passNum < BARRIERS) return reply(0, '尚未通关全部关卡');
      if (round.passClaimed) return reply(0, '奖励已领取');
      round.passClaimed = 1;
      const got: { base_id: number; quantity: number }[] = [];
      grant(ctx, row.pass_award, got);
      player.markDirty('yanshan');
      reply(1, '');
      this.pushPanel(ctx, save);
      return;
    }

    const tierIdx = (STAR_TIERS as readonly number[]).indexOf(star);
    if (tierIdx < 0) return reply(0, '奖励档不存在');
    if (allStars < star) return reply(0, `星数不足 ${star}`);
    if (round.starClaimed.includes(star)) return reply(0, '奖励已领取');
    round.starClaimed.push(star);
    const got: { base_id: number; quantity: number }[] = [];
    grant(ctx, this.rewardRaw(row, tierIdx), got);
    player.markDirty('yanshan');
    reply(1, '');
    this.pushPanel(ctx, save);
  }

  /** `ten/twenty/thirty_star_award` 的**原始描述符**（发奖用，不能用 `flatReward` 那种摘要）*/
  private rewardRaw(row: DiffRow, tierIdx: number): unknown {
    const key = ['ten_star_award', 'twenty_star_award', 'thirty_star_award'][tierIdx];
    return key ? row[key as keyof DiffRow] : undefined;
  }

  /* ----------------------------- 11337 提示已读 ----------------------------- */

  /** `S11337`：提示已读 —— **只清状态，不回包**（无 `R11337`，见 §零.3）*/
  private onNoticeRead(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const save = getYanshanSave(player);
    if (save.notice) {
      save.notice = 0;
      player.markDirty('yanshan');
    }
  }

  /**
   * ★ 进场**不主动推**：客户端自己会发 `S11330`（`reqDataBeforeEnter` `:36752` + `exeMain` `:36762`），
   *   主动推会绕过它自己的时机（与 `dice.ts` 的理由相同）。
   */
  onEnter(_ctx: GameContext): void {
    /* 不推 */
  }
}

/** `s_hero_list` / `t_hero_list` 的一条（字段与 schema 对齐；`:36825-36829` 按 `pos` 落位）*/
function briefOf(h: TeamBrief): Record<string, unknown> {
  return {
    pos: h.pos,
    base_id: h.baseId,
    lev: h.lev,
    star: h.star,
    stage: h.stage,
    weak_lev: h.wakeLev,
    realm: h.realm,
  };
}
