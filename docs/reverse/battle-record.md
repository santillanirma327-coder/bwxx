# 战报回放（协议 14002）—— 客户端播放机制与正确写法

> 逆向自 `apk_src/assets/game/js/main.min_e2686cb9.js`（偏移为该文件字符偏移）。
> 实现见 `server/src/game/services/battle.ts`。工具：`node server/tools/battleBalance.ts`。

## 1. 播放链路

```
EntityMgr.recvFightFrame (448947)          ← 收到 14002
 └ executeShowRoundFight (449400)          ← 组角色 fightPlayerAppear / 场景
   └ EnterRoundFight.enterRoundFight (4764689)
     └ executeRemainRounds (4768329)       ← 每回合重置游标为 1
       └ executeRemainFrames (4769066)     ← 逐帧匹配 order / sub_order
         └ RoundFightAiMgr.executeOneFrame (3939833)  ← 真正播动作/特效/飘字
```

## 2. 五个必须遵守的规则（踩过的坑）

| 规则 | 说明 |
|---|---|
| **`order` 从 1 开始且连续** | 游标初值 1；跳号 = 本回合**提前结束**（服务端原来从 0 开始 → 一帧都不播） |
| **`sub_order` 从 1 开始且连续** | 跳号 = 后续子帧**永久跳过**；内层 `order` 字段客户端从不读，填 0 |
| **HP 用 `key=5`** | `key=1` **没有应用分支**（血条不动）。`key=2/3` 是按骨骼动画帧分摊的伤害，依赖 `skill_id`+模型动作，不稳 |
| **怒气用 `key=4`（增减）/ `key=12`（绝对值）** | 客户端**不会**自己涨怒/清零；上限 4 格（`updateAngerView` 硬编码画 4 格） |
| **`buff_action_list` 保持 `[]`** | 若某帧只有 buff 没有 skill_play，`executeOneFrame(null,…)` 什么都不做 → `aiTick` 直接 break → **永久卡死** |

其它枚举（都硬编码在客户端里，没有导出枚举名）：

- `action_type`：none=0 / **attack=1** / addAtk=2 / addSkill=3（普攻用 1；怒气技不靠它区分）
- `self_type`：hero=1 / artifact=2
- `self_group` / `target_group`：**attack=1（我方，左）/ defend=2（敌方，右）**
- `skill_data.type`：normal=1 / **anger=2**（怒气技靠它触发技能名大字、不跳跃、音效从 `_0` 开始）

## 3. `skill_id` —— 战斗「动起来」的钥匙

```
4769980: var p = h.skill_id;
         if (0 != p) {                                  // 0 时整段跳过 → 只有飘字、没有动作/特效
             atkActInfo = getSkillActInfo(p);           // act_type / act_offset
             atkAct     = getSkillAction(p);            // skill_act → 骨骼动作名
             frameInfo  = getSkillFrameInfo(p);         // frame_count / frame_type / frame_param
             effectInfo = getRdSkiEftInfo(p, skinId);   // atk_eft_group / hit_eft_group
         }
```

- 普攻 = `hero_data.heroBase[base_id].normal_skill`；怒气技 = `.anger_skill`（= base×10+2）
- **skill_id 必须存在于 `skill_data.skillData`**，否则 `showSkiName` 之后进 `move` 状态时
  `atkActInfo` 为 undefined → `TypeError: Cannot read properties of undefined (reading 'atkType')` → 卡死
- 特效链路：`atk_eft_group`（`;` 分隔）→ `effect_data.skillEffectData[id].ani_id` → `effect_data.aniData[ani_id].res_path` → `assets/effect/<res_path>.json|.png`
- **特效资源缺失 = 静默跳过**（`if(isAniExist(...))` 判空），只发一个 404 预加载请求，不会卡死
- 骨骼动作名：`skill_data.skill_act` 有 `attack1/attack2/attack`，而客户端 `BONES_ACTION_GROUP` 只列
  `stand/move/hit/dead/attack1/attack2` —— **`attack` 不在列表里**，遇到这种技能要留意

## 4. `hp_def` 是「御甲（护盾）」不是防御力

客户端 `fightPlayerAppear`（偏移 4776810）：

```js
u.updateFightAttri("yujia", l.hp_def.dataNum);   // ← 协议的 hp_def 字段 = 御甲
```

而 `skillCutHp`（5047929 附近）会**先扣御甲再扣血**。所以：

- **新手期 `hp_def` 必须发 0** —— 御甲是「神兵 100 级」之后才有的系统，开局给等于白送一层盾
- 服务端算伤害时**不要**再拿 `hp_def` 当防御减伤，否则和客户端的护盾扣减**重复计算一次**，
  等效把该单位的血量翻倍（实测把玩家推进关卡从 38 压到 32）
- **真正的防御属性是 `hero_data.heroBase.attr[29]`**，只用于服务端伤害计算，**不发给客户端**

现在 `battle.ts`：`BattleUnit.def` = attr.29（仅服务端用），协议字段 `hp_def` 恒为 0。

## 5. 服务端的实现选择

### 5.1 ★ 技能语义全靠 `skill_data.desc`（配置里没有结构化的类型字段）

`skill_data` 只有 `type`(1 普攻/2 怒气)、`act_type`、`skill_act`、`desc` —— **没有**「这是治疗/控制/前排」
这类结构化字段，`act_type` 也不表达射程（黄月英是 act_type=3 却打"敌方后排"）。
唯一可靠来源是 `desc` 文本，服务端 `parseSkill()` 从中解析：

| desc 写法 | 解析出的语义 |
|---|---|
| `造成235%物理伤害` | `rate = 23500`（伤害万分比） |
| `恢复90%攻击的生命` + 无"造成伤害" | **纯治疗**，`healRate = 9000` |
| `其中30%比例会吸收为生命` | `drainRate = 3000`（吸血，暂未实现结算） |
| `敌方全体 / 随机3人 / 敌方纵排 / 敌方前排 / 敌方后排 / 单体` | 目标范围 |

统计（100 个武将的怒气技）：**13 个带"恢复/治疗"**、87 个是伤害类。
典型：

- **刘备** `2050302`「治疗己方全体，为其恢复90%攻击的生命」→ 纯治疗、己方全体
- **荀彧** `1050502`「治疗己方生命最少的3名单位，为其恢复175%攻击的生命」→ 纯治疗、残血友军
- **黄月英** `2050602`「攻击敌方后排单体…其中30%吸收为生命治疗己方生命最少的其他武将」→ 伤害 + 吸血
- **祝融** `2040202` 眩晕 / **吕蒙** `3050902` 燃烧 → 控制类（挂在 `buff_action_list`，待做）

治疗动作的写法：`target_group = self_group`（同阵营=友方）+ `target_change_effs=[{key:5, val:+治疗量}]`
（key=5 正数是绿字治疗）。

### 5.3 全武将技能审计（`node server/tools/heroSkillAudit.ts`）

### 5.3.1 全武将**实跑**验证（`node server/tools/heroBattleSweep.ts [关卡]`）

比审计更强的一步：**100 个武将每个都真打一场**，检查有没有人整场不动。

```
=== 全武将战斗试跑（第 60 关，30 级 4 星，1v5）===
正常出手: 100   出手0次: 0   出手但无伤害无治疗: 0   抛错: 0
```

**★ 踩过的坑（务必记住）**：`skillInfoOf()` 的兜底分支少写一个字段，就会让
`info.selfAnger > 0` 抛 TypeError → `buildAction` 整场崩 → **那个武将整场不动**
（大乔不动就是这个原因，不是动画问题）。

### 5.3.2 技能表与参考服（泛游三国）的对比

结论：**不需要照泛游做，本服的表更全**。

| 项 | 本服 | 泛游 |
|---|---|---|
| 技能数 | **286** | 248 |
| 独有技能 | **38 个**（霸王雄心专属） | 0 个 |
| desc | 措辞不同（"攻击敌方单体，对其造成100%物理伤害" vs "对敌方单体造成100%的物理伤害"），**数值完全一致** | |
| 关键字段（type/act_type/skill_act/frame_*/eft_group） | 只有 **3 条** act_type 不同：2040202?/徐庶普攻 2051401(5→3)、暗夜魔神 5050101(3→2)、5050102(4→2) | |

所以技能语义**只能从本服的 `skill_data.desc` 解析**（这正是 `parseSkill()` 在做的事，
200/200 解析成功），泛游的表既不更全也不更准。


对 **100 个武将 × (普攻/怒气) = 200 个技能**逐个检查，审计结果：

| 检查项 | 结果 |
|---|---|
| skill_id 是否存在于 `skill_data` | ✅ 200/200（无缺失，不会卡死） |
| 骨骼动作名（`skill_act`） | ✅ 只有 `attack1`(100) / `attack2`(100)，**没有**危险的那个 |
| `act_type` / `frame_count` | ✅ 全部合法 |
| 特效 id 能否在 `effect_data` 查到 | ⚠️ 2 处缺失（曹仁 105080 的 hit 特效）→ 客户端**静默跳过**，不卡死 |
| `desc` 解析成功率 | ✅ 200/200（倍率/射程/治疗/吸血/怒气加成） |
| **按 desc 完全结算** | **160/200 = 80%**，其余 40 个的**伤害/治疗已生效**，缺的是附加效果 |

剩下没结算的附加机制（按技能数）：燃烧 16、怒气类 11（减怒/满怒触发）、眩晕 7、
护盾 3、麻痹 3、中毒 3、沉默 2、暴击/增伤/减防 各 1。

**已实现**：纯治疗（刘备/大乔/华佗/荀彧）、自我恢复（孙坚）、吸血（`drainRate` 已解析）、
自己/己方加怒（乐进/曹操/张辽/张郃/典韦…）、全部射程（单体/纵排/前排/后排/随机3/全体）。

**要接下一批**（推荐顺序）：① 燃烧与中毒（DOT，走 `buff_action_list` 的 `timeEffect`）
② 眩晕/麻痹/沉默（控制，让目标跳过出手）③ 护盾 ④ 减怒。
接 `buff_action_list` 时必须**复用已存在的 `(order, sub_order)` 槽位**，否则客户端卡死（见第 2 节）。


- 普攻用 `NORMAL_SKILL_RATE`；怒气满了（`anger >= 4`）自动改放怒气技并清零
- 目标：单体**集火当前血量最低的敌人**（原来按 order 轮转，6 打 5 时第 5 个目标永远满血 → 打不完）；
  纵排按站位 1↔4 / 2↔5 / 3↔6；前排 pos≤3；后排 pos≥4（治疗则选残血友军）
- 一条 skill_play 只有**一个** target_id，所以多目标的伤害**合并**记在主目标上，
  保证「客户端血条变化」与「服务端结算血量」总数一致
- 伤害 = `atk × 档位系数 − 目标 def × 0.5`，再乘技能倍率，**不吃 hp_def**


## 6. 平衡现状（`battleBalance.ts` 实测）

| 队伍 | 结果 |
|---|---|
| 新手 1 人（单人上阵） | 全 0%（打不过第 1 关 —— 见 `battle-balance.md`，待定） |
| 6 人 1 级 | 1~5 关 100% |
| 真实存档（6 人，2 个 30 级） | 30~32 关 100%，33 关起 0% |

改技能/伤害公式后**一定**重跑这个工具，避免悄悄改坏难度。

## 8. 待查：战斗界面「总伤害: 0」

用户实测（录屏）：伤害飘字正常（`-912`）、怒气飘字正常（`怒气 +1`）、技能动作/特效都出来了，
但战斗界面底部那行「总伤害」一直是 **0**。

已排查的线索（下一轮从这里接着查）：

- 全 bundle 里 `总伤害` 只有 **3 处**，都在**跨服/军团战** UI 里（偏移 2052555 / 2056563 / 2766856），
  取值来源是协议字段 `sHurt` / `myScore`（**服务端下发**），不是本地累加
- 搜过的累加器名字全部不存在：`m_totalHurt` / `totalHurt` / `allHurt` / `m_hurtNum` / `hurtNum`
- 录屏里那行文字很可能是 `CrossFightUi`（跨服）或军团战皮肤里的标签，需要**先确认录屏那一屏是哪个 UI**
  （在 `ViewConst` 里对照 `hangupUi` / 战斗皮肤），再去它的 `setData` 里找赋值来源
- 若是服务端字段：我们 `14002` 里没有对应字段，需要补（可能在 `role_list[]` 或新增的结算结构里）
- 若是本地累加：说明客户端在某个状态下才统计（例如只有 `record_type=0` 或特定 `type`），
  我们的 `record_type` 恒为 1，**这很可能是原因** —— 下一轮优先验证 `record_type` 的语义
  （客户端 `executeShowRoundFight` 里 `0==t.record_type` 分支会强制 `l=false`，即"不跳过动画"，
  说明 `record_type` 区分的是"回放型/即时型"战报）

## 9. 群体/前后排技能 —— 拆成多个 skill_play（已实现）

一条 `skill_play` 只有**一个** `target_id`，所以多目标技能必须**拆帧**：
每个目标一个 `skill_play`，`sub_order` 从 1 连续编号，各自带自己的 `target_change_effs`。

```json
{ "order": 3, "skill_play_list": [
    { "sub_order": 1, "skill_id": 2050602, "target_id": 90000, "target_change_effs": [{"key":5,"val":-2008}], "self_change_effs": [{"key":4,"val":1}] },
    { "sub_order": 2, "skill_id": 2050602, "target_id": 90001, "target_change_effs": [{"key":5,"val":-2008}], "self_change_effs": [] }
] }
```

要点：
- **自己的变化（加怒/清零）只挂第一个子帧**，否则每个子帧都会重复飘字
- `sub_order` **必须从 1 连续**（跳号会让后续子帧永久跳过）
- 一个子帧最多一个目标；目标数 = `pickTargets()` 的结果（单体/纵排/前排 pos≤3/后排 pos≥4/随机3/全体）

### 9.1 ★ 伤害统计必须写 `hero_stat.total_dmg`

客户端结算面板的伤害/治疗数字**直接读战报的 `hero_stat`**（偏移 445975）：

```js
var y = p.total_dmg, v = p.total_heal;
y.addition(v);
u.hurtValue = y.dataNum;      // 面板显示
u.hurtPrecent = u.hurtValue / l;   // 伤害条百分比（l = 全场最高）
```

所以服务端要**真实累计**每个单位造成的伤害/治疗，不能估（以前是 `atk*3` 的假数据）。
`BattleUnit.dealt / healed / angerAdded` 就是干这个的，战斗结束时填进 `hero_stat`。
`add_anger / dec_anger` 决定结算面板上「加怒N点」那行文字。



## 10. 还没做

- **群体技能的逐个目标表现**（见第 9 节：要拆成多个 skill_play，各自 sub_order 连续）
- **「总伤害」计数**（见第 8 节：先确认那一屏是哪个 UI / record_type 语义）
- `buff_action_list`（增益/减益、控制、DOT）—— 要加必须**复用已存在的 `(order, sub_order)` 槽位**
- 暴击/闪避/命中（`key=3` 暴击伤害、命中判定）
- 御甲系统（神兵 100 级）—— 现在恒为 0，等神兵做出来再加
- 官方怒气规则的精确数值（客户端无常量，目前取「出手 +1、上限 4」）
- `hero_stat.total_dmg / add_anger` 还是估算值（结算面板用）
