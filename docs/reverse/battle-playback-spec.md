# 战报播放引擎规格（协议 14002）—— 客户端消费规则全表

> **逆向对象**：`apk_src/assets/game/js/main.min_e2686cb9.js`（5.8 MB 单行，偏移 = 该文件字符偏移）
> **交叉验证**：`build/_their_main.js`（泛游三国，同引擎旧版；该版**未混淆枚举名**，是本文多处"key 语义"的权威来源）
> **协议表**：客户端自带 14002 schema 在 bundle 偏移 **4192190**；`protocol/recv.json` 与它**逐字段逐类型完全一致**
> **服务端实现对照版本**：`server/src/game/services/battle.ts`（对照时该文件正在被并行编辑：1031 行 / mtime 19:08 → 1096 行 / mtime 19:19。§10 的三条 P0 结论在**两个修订版上都复验过**：`++order` 仍写在第 1002/1006 行、`action_type: 2` 与 `sub_order: i+1` 仍写在缓冲动作组装处。行号会漂移，结论不会。）
> **复现工具**：`tools/re_fc_find.js`（正则+上下文）、`tmp_re/sl.js`（区间原文）、`tmp_re/brace.js`（花括号标注）、`tmp_re/keyscan.js`（key 分支表）、`tmp_re/frameaudit.js` / `tmp_re/evtaudit.js`（帧配置 × 骨骼动画 atk 事件数审计）
> 本文只产出文档，**未改动 server/ 任何代码**。

---

## 2026-10-25 补验：曹仁共用受击特效元数据缺口

- 当前服务配置的865条skillEffectData中，曹仁1050801/2引用的1050800401不存在；本地保留的APK1.00.54原始effect_data（508条，资源哈希90f70886）同样缺行，其aniData仅有1050800101/1050800201两套攻击动画，清单也仅列105080_1_1/105080_2_1真实图集。不能据缺行警告凭空创建受击配置。
- 对运行中1.01.92客户端直接读取RES.getRes('effect_data_json')，确认该表存在、1050800401不存在、两套原攻击aniData均存在。原普攻95%单体和原技能223%纵排/40%眩晕分别在中性属性夹具完成播放，实际扣血950及两人各2230；生命/死亡/怒气/盾账本一致、无页面异常和失败请求。证据：battle-browser-1792870971870/report.json的clientEffectChecks与两张playing截图。
- 这是已验证不会阻塞上述两种播放的原配置元数据缺口，不证明缺失受击视觉与原服完全一致；继续保留审计warning。本次只增加验收夹具和说明，没有补造资源或修改客户端/生产战斗。

## 0. 播放链路与游标模型（全局心智模型）

**规则结论**：客户端把 `round_list` 当成一棵**游标树**来走 —— 外层游标 `parentIndex` 对齐 `order`，内层游标 `childIndex` 对齐 `sub_order`；只有"当前 (order, sub_order) 在 `skill_action_list` **或** `buff_action_list` 里存在"才会产生一帧，否则**该回合提前结束**。

### 调用链（含偏移）

```
NetMgr → EntityMgr.recvFightFrame          448947   ← 收 14002
  └ EntityMgr.executeShowRoundFight        451739   ← 组 role_list / 决定"跳过"按钮
    └ EntityMgr.enterRoundFight            4764689   ← m_maxRoundCount = max_round; m_curRoundIndex = 0
      └ EntityMgr.executeRemainRounds      4768329   ← 每回合把游标重置为 (1, 1)
        └ EntityMgr.executeRemainFrames    4769066   ← 按 order/sub_order 匹配；组 attrGroup
          └ RoundFightAiMgr.executeOneFrame 3939833  ← 状态机入口，定 i（下一状态）
            └ RoundFightAiMgr.aiTick       3942294   ← egret.startTick 每帧轮询的状态机
              └ FightBonesActor.executeSkillEvent 5060174  ← 骨骼动画帧事件 → 回调
                └ executeFrameFloat        3972207  ← atk 伤害分摊 / treat 治疗 / sho 震屏
                  └ FightFloatMgr.showFloatByFrame 4832836  ← 真正创建飘字节点
```

### 每帧的时间成本

**证据**（3965400 / 3967375）：

```js
else if(this.m_status==AiConst.ERoundAiStatus.waitFinish){var gi=this.getIsFrameFinish();if(gi){
  ... this.resetMgr(),egret.Tween.get(this).wait(100).call(_e.executeRemainFrames.bind(_e))}}
```

```js
t.prototype.getIsFrameFinish=function(){return!0}
```

**结论**：`getIsFrameFinish()` **恒为 true** → 每个 (order, sub_order) 播完固定等 **100 ms** 就推进游标；buff 帧额外先等 50 ms（见 §4）。
一个回合 6 打 6、每人 1 个子帧 ≈ 12 帧 ≈ 1.2 s + 动画时长。

**对服务端的约束**：不要靠"多塞 sub_order"来做节奏控制（每帧固定 100 ms），要靠**动作数**。
一回合的 `order` 总数就是动画帧数，回合数直接决定战斗时长；`max_round=20` 且每回合 12 帧时，最长战斗 ≈ 24 s 动画 + 12×20×0.1 s ≈ 48 s。塞太多子帧会让一场战斗拖到几分钟。

---

## 1. `order` 编号空间（`skill_action_list[].order` 与 `buff_action_list[].order`）

**规则结论**：两个 list **共用同一个编号空间**；编号必须从 **1** 开始、**连续无缺口**；缺口会让**本回合提前结束**（不是跳过该动作，是整回合剩下的全不播）。`buff_action_list` 的 `order` 可以和一个技能动作**同号**（此时两者在同一个游标步被同时选中），也可以独占一个新号。

### 证据 1：游标初值 = 1（4768519）

```js
this.m_roundFrameData=this.m_roundFightData[this.m_curRoundIndex],this.m_curFrameParentIndex=1,this.m_curFrameChildIndex=1,this.executeRemainFrames()
```

### 证据 2：两个 list 用同一个 `parentIndex` 比较（4769418 / 4772988）

技能侧（4769418）：

```js
for(var s=0;s<i.length;s++){var r=i[s];if(this.m_curFrameParentIndex==r.order){t=!1;
  for(var n=FightCtrl.gInst(),o=r.skill_play_list,a=o.length-1,l=a;l>=0;l--){var h=o[l];
    if(this.m_curFrameChildIndex==h.sub_order){ ... }}}
```

buff 侧（4772988，注意 `t=!1` 同款）：

```js
var H=null,P=this.m_roundFrameData.buff_action_list;
for(var s=0;s<P.length;s++){var F=P[s];if(this.m_curFrameParentIndex==F.order){t=!1;
  for(var $=F.buff_play_list,l=$.length-1;l>=0;l--){var O=$[l];if(this.m_curFrameChildIndex==O.sub_order){ ... }}}
```

### 证据 3：两者都不匹配 → 回合结束（4773478）

```js
t?(this.m_roundFrameData=void 0,this.m_curRoundIndex++,this.executeRemainRounds()):
  e||H?(this.m_curFrameChildIndex++,e&&e.skillId&&this.loadFirstWaitSkillId(),
        RoundFightAiMgr.gInst().executeOneFrame(e,H)):
       (this.m_curFrameParentIndex++,this.m_curFrameChildIndex=1,this.executeRemainFrames())
```

- `t` 初始 `true`；只要**任一** list 有 `order == parentIndex` 就被置 `false`。
- `t` 仍为 `true` → `m_curRoundIndex++` → **直接进入下一回合，本回合剩余动作全部丢弃**。

### 推论（服务端必读）

| 情形 | 客户端行为 |
|---|---|
| `order` = 1,2,3,… | 全部播放 ✅ |
| `order` = 0,1,2 | 游标=1 时第一个动作 `order=0` 匹配不上 → **整回合 0 帧**，直接跳下一回合 |
| `order` = 1,3,4（缺 2） | 播完 1 后游标=2 匹配不上 → **回合结束，3/4 永不播放** |
| 两个 `skill_action_list[]` 同 `order` | 两段都被累积进同一帧的 attrGroup（**数值叠加**）；`isInit` 只认**倒序扫描时第一个**匹配的 play（即数组里**最后**那个）决定 `skill_id/self_id/self_group` |
| 某 `order` 只有 `buff_action_list` | 合法：`t=false`、`e=null`、`H` 非空 → `executeOneFrame(null,H)` → 走 buff 状态（**不会卡死**，见 §4） |
| 同一 `(order, sub_order)` 同时有 skill_play 和 buff_play | **buff 被静默丢弃**（见 §4.4，最致命的一条） |
| `round_list` 里 `order` 从 1 重新开始 | 正确；`order` 是**每回合局部**编号，不是全局递增 |

**对服务端的约束**

1. 每回合生成动作时，`order` 必须严格 = `1..N`，**N = 该回合实际生成的 action 条数**。
2. **绝不能因为"这个武将这回合不出手"而留下空号** —— 必须先决定"这一手要不要发"，再决定它占几号。
3. 想"跳过某个单位的出手"，正确做法是**不给它发动作**（也不占号），而不是发一个空 action。
4. `buff_action_list[].order` 要么复用某个已存在的技能 order（但同时要保证 `sub_order` 不撞车，见 §4.4），要么**独占一个新号并让整条 order 序列保持连续**（推荐）。

---

## 2. `skill_play_list[].sub_order`

**规则结论**：`sub_order` 从 **1** 开始、逐 1 递增；它是"同一技能的子帧播放顺序"，不是数组下标。**跳号的后果不是"后续永久跳过"，而是"该 order 剩下的子帧全部丢弃"，游标直接进入下一个 order**。重复同一个 `sub_order` 会让数组里**最后**那条决定该帧的 `skill_id/self_id/self_group`，但**两条的 change_effs 都会叠加生效**。

### 证据：倒序扫描 + 子帧找不到就退到下一个 order（4769418 / 4773478）

```js
for(var n=FightCtrl.gInst(),o=r.skill_play_list,a=o.length-1,l=a;l>=0;l--){var h=o[l];
  if(this.m_curFrameChildIndex==h.sub_order){if(!this.m_frameAttkInfo.isInit){ this.m_frameAttkInfo.playerType=h.self_group, ... }}}
```

`childIndex` 只在"前进到下一个 order"时被重置为 1（`this.m_curFrameParentIndex++,this.m_curFrameChildIndex=1`），说明**每个 order 的子帧编号都必须从 1 重新开始**。

`sub_order` 的协议类型是 `uint8`（上限 255）。

### 关键分支表

| 情形 | 行为 |
|---|---|
| `sub_order` = 1..M 连续 | 依次播放，每帧间隔 100 ms ✅ |
| `sub_order` 从 2 开始 | 游标 childIndex=1 时该 order 无匹配 → `e=null`（若该 order 也没有 buff）→ **整个 order 被跳过**，但回合继续 |
| `sub_order` = 1,2,4（缺 3） | 播完 1,2 后 childIndex=3 无匹配 → 丢弃本 order 剩余子帧 → 进入**下一个 order**（不是结束回合） |
| 两条同 `sub_order` | 两条都会累积 attrGroup（数值翻倍！），但帧的 `skill_id/self_id` 取**数组最后一条** |
| 某子帧 `target_change_effs` 为空 | 仍然算一帧（会播动画 + 等 100 ms），只是没有数值 |

**对服务端的约束**

1. `sub_order` 从 1 起、+1 连续、不重复。
2. **一次出手 = 一个 `sub_order`**（见下面的更正）。同一个 `sub_order` 里可以有多条 `skill_play`。
3. `sub_order` 是**帧播放顺序**：要控制"先打 A 再打 B"，就控制 `sub_order`（不同 `sub_order` = 每 100ms 一帧）。
4. ~~一个 skill_play 只有一个 `target_id`，所以"打 3 个人"必须 3 个子帧。~~

### ★★★ 更正（2026-10-04，用户实测「群攻武将打一个一个的、大招打一个放一次动画」）

**上面第 4 条是错的**（我当初只看了 `target_id` 是单值就下了结论）。
看客户端 `main.beautified.js:141929-141984` 的**累加**逻辑就清楚了：

```js
if (this.m_frameAttkInfo.playerType == h.target_group) { ... } else {
  // 敌方：按 target_id 分组累积 —— **同一帧可以有多个目标**
  for (var L = h.target_id, A = 0; A < this.enemyIdGroup.length; A++) {
    var x = this.enemyIdGroup[A];
    if (L == x) { ...把 val 累加到这一组... }
    else { /* 新目标 */ }
  }
  if (没找到) { this.enemyIdGroup.push(L); this.enemyAttrGroup.push([...h.target_change_effs]) }
}
```
而技能动画/特效**只在"本帧第一条"初始化一次**：
```js
if (!this.m_frameAttkInfo.isInit) { this.m_frameAttkInfo.atkActInfo = …; this.m_frameAttkInfo.effectInfo = …; this.m_frameAttkInfo.isInit = true }
```

⇒ **同一个 `(order, sub_order)` 下的多条 play = 一次动画 + 多个目标各自掉血/飘字** ✓✓
（官方表现：群攻一下打一片、只放一次技能动画）

⇒ 反过来，"每个目标占一个 `sub_order`"会变成**每 100ms 放一次技能动画** ✗
—— 这正是 `battle.ts` 之前的写法（`subOrder++` 写在目标循环里），也是用户看到的现象。
**已修**：`buildAction()` 里所有目标的 `sub_order` 都是 `1`，只有 `self_change_effs` 挂在第一条上。

> 疗法自检：`server/tools/skillScopeTest.ts`（离线跑 12 个关卡的战报，断言
> "每次出手只有一个 sub_order" + "各技能实际目标数 = `desc` 文本写的范围"）。
> 相关：技能范围**必须按 `skill_data.desc` 解析**（`攻击敌方前排/纵排/后排/全体/随机N名/生命最少N名/治疗己方…`），
> 位置几何见 `battle.ts: pickTargets()` 的注释（pos 1~3 一列、4~6 一列，`pos` 与 `pos+3` 同一斜排）。

---

## 3. `self_change_effs` / `target_change_effs` 的每个 key（全表）

**规则结论**：key 的语义是 `EntityConst.EFightAttrType`（**主 bundle 里被内联成数字，泛游 bundle 保留了枚举名**）。同一个 key 在不同**消费路径**下行为完全不同 —— 客户端有 **6 条互不相通的消费路径**：

| 路径 | 代码位置 | 触发条件 | 消费哪些 key |
|---|---|---|---|
| **A. 骨骼 `atk` 帧事件** | `executeFrameFloat` 3972207 的 `atkHurt` 分支 3972622 | 骨骼动画播到名为 `atk` 的帧事件（`ints[0]`=帧序号） | **1,2,3,10,15,24,37,41** |
| **B. 骨骼 `treat` 帧事件** | 同函数 `treat` 分支 ≈3975590 | 骨骼动画播到 `treat` 帧事件（治疗系武将） | **2,3** |
| **C. 技能帧属性结算** `attrChangeBack` | 3952025（自身）3955227（友方）3956760（敌方） | 该帧没有 `atk`/`treat` 事件，或动画播完后的收尾状态 | **4,5,7,8,9,11,12,13,23,25,26,31,33,34,35,39,42..53** |
| **D. 帧预扫描** | `executeOneFrame` 3939833 + `atk` 状态 3949731 | 帧开始时就读，用来决定状态/标志 | **14,23,29,32,36,40** |
| **E. buff 帧** | `buf` 状态 3959491，按 `action_type` 分 4 支 | 该 `(order,sub_order)` 只有 buff_play | 见 §4.5 |
| **F. 总伤害/总治疗累计** | 3975420 `n.showAllFloat(b,C)` | 只在 `atk`/`treat` 帧路径内 | 由 A/B 的数值累积 |

> ★ **注意 A/B/C 的互斥性**：**key=2/3 只有 `atk`（或 `treat`）帧事件才会消费**。如果该技能的骨骼动画里没有 `atk` 事件（实测 8 个治疗技能就是），那么发多少条 key=2/3 都**不会掉血**。反之，key=5 只在 C 路径消费，A 路径对它**没有分支**（会被 `if(4!=A)if(1!=A)if(10!=A){ if(2==A||…){} }` 静默忽略）。

### 3.1 key 语义总表（`EFightAttrType`，权威来源：泛游 bundle 4209837 的枚举）

```
0=none      1=avoid 闪避      2=hp 伤害        3=crit 暴击伤害   4=anger 怒气
5=otherHp 立即血量            6=passive        7=setMaxHp        8=beHunt 被猎杀
9=hideAnger 隐藏怒气          10=invincible 无敌 11=revive 复活    12=setAnger 怒气绝对值
13=setCurHp 血量绝对值        14=deadUseSkill   15=taoHp 套血      16=clearInvincible
17=untreat                   18=unInvincible   19=immunity 免疫   20=clearImmunity
21=clearPoison               22=clearCont 清控  23=unyield 不屈    24=shareHp 分摊
25=lightning 闪电链           26=lgnHurt        27=bufHp DOT       28=clearDeBuf 清减益
29=suckHp 吸血                30=bufAnger       31=wdHurt 无视防伤  32=wdBanRe
33=xjyHurt                    34=hurtCg 受伤触发 35=redCg 减伤      36=ovDUSki
37=linkHt 链接伤害            38=missInv        39=blhHp           40=blhDie
41=ftkill 斩杀
42..53 = 本版新增（泛游枚举里没有名字），行为见下表
```

### 3.2 逐 key 行为表（`val` 为有符号数；`—` = 该路径无分支）

| key | 名称 | A: `atk` 帧 | B: `treat` 帧 | C: 技能帧结算（attrChangeBack） | 飘字类型 |
|---|---|---|---|---|---|
| **1** | avoid | 只出飘字 **6**（`txt_shabi` 闪避），**不改血** | — | **无分支** | 6 |
| **2** | hp | `U<0` → `skillCutHp(-U)` **按 `frame_count` 分摊** + 飘字 **0**；`U>0` → 不计伤害、不飘字、`b=false` | `addCurHp(U)` + 飘字 **1** | **无分支** | 0 / 1 |
| **3** | crit | 同 key=2 但飘字 **2**（`txt_baoji1`+`fightnum3_fnt`） | `addCurHp(U)` + 飘字 **3** | **无分支** | 2 / 3 |
| **4** | anger | — | — | `changeAnger(val)`；正 → 飘字 **15** + 特效 `1010008`；负 → **下飘** **14** + 特效 `1010009` | 15/14 |
| **5** | otherHp | — | — | `val>0 && !isUnyield` → `addCurHp` + 飘字 **1**（绿）；`val<0` → `skillCutHp(abs(val), **e=false**)` + 飘字 **0**；`val==0` → 无 | 1 / 0 |
| **6** | passive | — | — | **无分支（全客户端唯一完全死掉的 key）** | — |
| **7** | setMaxHp | — | — | `updateFightAttri("maxHp", val)` | — |
| **8** | beHunt | — | — | 按**施法者 `baseId`** 出不同飘字：`205030`→21 / `105050`→22 / `105060`→28 / `305050`→72，其它 baseId **什么都不做** | 21/22/28/72 |
| **9** | hideAnger | — | — | `changeAnger(val)`，**无飘字无特效** | — |
| **10** | invincible | 只出飘字 **8**（`txt_wudi` 无敌），**不改血** | — | **无分支** | 8 |
| **11** | revive | — | — | 飘字 **23**（仅**敌方组**分支有；友方/自身无） | 23 |
| **12** | setAnger | — | — | `updateFightAttri("anger", val)`（**绝对值**，无飘字） | — |
| **13** | setCurHp | — | — | `updateFightAttri("curHp", val)`（**绝对值**，无飘字、不走 shield） | — |
| **14** | deadUseSkill | — | — | **路径 D 预扫描**：`actor.isDeadUseSkill = true`；buff `timeEffect` 支同款 | — |
| **15** | taoHp | `U<0` → 分摊 + `skillCutHp(-U)` + 飘字 **24**（`sys_art_zhandou18`） | — | **无分支** | 24 |
| **16** | clearInvincible | — | — | **无分支**；仅作 buff `clear` 支的 flag（决定特效是否留到下次命中） | — |
| **17** | untreat | — | — | **无分支**；buff `add` 支：仅当 `eff_type==2` 时飘字 **25** | 25 |
| **18** | unInvincible | — | — | **无分支**；buff `add` 支：仅当 `eff_type==8` 时飘字 **26** | 26 |
| **19** | immunity | — | — | **无分支**；buff `addFail` 支 → 飘字 **29** | 29 |
| **20** | clearImmunity | — | — | **无分支**；buff `clear` 支 flag | — |
| **21** | clearPoison | — | — | **无分支**；buff `clear` 支 flag | — |
| **22** | clearCont | — | — | **无分支**；buff `clear` 支 → 飘字 **33** | 33 |
| **23** | unyield | — | — | `val==1` → `isUnyield=true, dyFloatSt=34`（**该单位不会死**，见 §3.4） | 34(延迟) |
| **24** | shareHp | `U<0` → 分摊 + `skillCutHp(-U)` + 飘字 **35**（`fgunqiely`） | — | **无分支** | 35 |
| **25** | lightning | — | — | **仅敌方组**：播放动画 `1010013` + `addLightningEft`；`val==0` 时在预扫描里关掉闪电 | — |
| **26** | lgnHurt | — | — | **仅敌方组**：`val<0` → 播放 `1010014/1010015` 特效 | — |
| **27** | bufHp | — | — | **无分支**；buff `timeEffect` 支：`val<0` → `skillCutHp(abs(val))` + 飘字（`eff_type==2`→16 / `==8`→17 / 其它→0） | 16/17/0 |
| **28** | clearDeBuf | — | — | **无分支**；buff `clear` 支 → 飘字 **5**（`txt_qingchu` 清除） | 5 |
| **29** | suckHp | — | — | **路径 D**（`atk` 状态 3949731）：飘字 **36**（`sys_art_zhandou9` 吸血），**不改血** | 36 |
| **30** | bufAnger | — | — | **无分支**；buff `timeEffect` 支 → `changeAnger(val)` + 飘字 **15/14** + 特效 `1010008/1010009` | 14/15 |
| **31** | wdHurt | — | — | **仅敌方组**：`val<0` → `skillCutHp(-val,false,false)` + 飘字 **39**（`txt_bb`） | 39 |
| **32** | wdBanRe | — | — | 预扫描：`actor.wdBanRe = true` | — |
| **33** | xjyHurt | — | — | **仅自身组**：飘字 **0**(带数值) + 特效 `1010018`（`if(isAniExist)` 判空） | 0 |
| **34** | hurtCg | — | — | 飘字 **30**；`val==0` 时改用 **43** | 30/43 |
| **35** | redCg | — | — | 飘字 **31**；`val==0` 时改用 **42** | 31/42 |
| **36** | ovDUSki | — | — | 预扫描：进入 `ovdus` 状态（放"死亡技"） | — |
| **37** | linkHt | `U<0` → 分摊 + `skillCutHp(-U)` + 飘字 **47**（`txtlinkh`） | — | **无分支** | 47 |
| **38** | missInv | — | — | **无分支**；buff `addFail` 支 → 飘字 **46**（`txtfin`） | 46 |
| **39** | blhHp | — | — | `isBlh=false` + 飘字 **48** + `updateFightAttri("curHp", val)`（**绝对值**）+ 飘字 **1**；buff `timeEffect` 支另有一份 `val>0` → `isBlh=false` 的分支 | 48 + 1 |
| **40** | blhDie | — | — | 预扫描：`actor.isBlh = true`（**不会死**） | — |
| **41** | ftkill | `U<0` → 分摊 + `skillCutHp(-U, true, **false**)`（**无视御甲**）+ 飘字 **50**（`txt_tem` 斩杀） | — | **无分支** | 50 |
| **42** | （御甲/护盾） | — | — | `val>0` → `updateFightAttri("yujia", val)`（**绝对值**）+ 飘字 **51**（`sys_yujia`）；buff `add` 支同款 | 51 |
| **43** | — | — | — | **仅敌方组**：飘字 **52**（`txt_wfbq`） | 52 |
| **44** | — | — | — | `addDef(val)`；`val>0` → 飘字 **51**；`val<0` → 飘字 **62**（`txt_pzdn`）；buff `add` 支同款 | 51/62 |
| **45** | link | — | — | `val<0` → 飘字 **54**（`txt_jjm`）+ `skillCutHp` | 54 |
| **46** | failIn | — | — | `val<0` → `skillCutHp` + 飘字 **55**（`sys_art_zhandou22`） | 55 |
| **47** | — | — | — | **仅自身组**：飘字 **28**（`sys_art_zhandou10`） | 28 |
| **48** | blhHp | — | — | 飘字 **58**（`txt_bja`） | 58 |
| **49** | conf 混乱 | — | — | `val==1` → 飘字 **61**（`txt_fl`）+ 特效 `1010029`；`val==0` → `removeBuffEffect(999)` | 61 |
| **50** | ftkill | — | — | 飘字 **64**（`txt_lzh`） | 64 |
| **51** | — | — | — | 飘字 **63**（`txt_pzef`）；buff `add` 支同款 | 63 |
| **52** | — | — | — | 飘字 **69**（`txt_bpd`） | 69 |
| **53** | — | — | — | 飘字 **66**（`txt_wke`） | 66 |
| **≥54** | — | — | — | 全部无分支 | — |

> **哪些 key 是死代码（客户端任何路径都没有消费分支）**：**只有 `key=6 (passive)` 和 `key≥54`**。
> 其余 key 至少有一条分支，但**很多只在特定阵营分支**（`25/26/31/43` 只在**敌方组**；`33/47` 只在**自身组**；`11` 只在**敌方组**）。
> `16/20/21` 只在 buff `clear` 里被当**标志位**读（`val` 无意义），不发 buff 的话它们是完全无效的。

### 3.3 飘字类型总表（`NFightFloatConst.EAttrType`，权威来源：泛游 bundle 2876894）

```
0  cutHp         伤害数字      (fightnum1_fnt)
1  addHp         治疗数字      (fightnum2_fnt，绿)
2  cutCrit       暴击          (txt_baoji1 + fightnum3_fnt)
3  addCrit       暴击治疗      (txt_baoji2 + fightnum2_fnt)
4  benumb        麻痹          (txt_mabi)
5  clear         清除          (txt_qingchu)
6  avoid         闪避          (txt_shabi)
7  uncontrol     无资源 → showFloatByFrame 会静默丢弃（死）
8  invincible    无敌          (txt_wudi)
9  dizzy         眩晕          (txt_xuanyun)
10 poison        中毒          (txt_zhongdu)
11 burn          灼烧          (txt_zhuoshao)
12 hurtAll       总伤害        (txt_zongshanghai)  ← 只作贴图，不走 showFloatByFrame
13 treatAll      总治疗        (txt_zongzhiliao)  ← 同上
14 cutAngle      减怒          (nuqilan + fightnum4_fnt，下飘)
15 addAngle      加怒          (nuqi + fightnum1_fnt)
16 poisonCutHp   中毒持续掉血  (txt_zhongdu + fightnum1_fnt)
17 burnCutHp     灼烧持续掉血  (txt_zhuoshao + fightnum1_fnt)
18 addAtk (sys_art_zhandou4)   19 enchant (…1)    20 beburn (…7)     21 kindness (…3)
22 saving (…2)                 23 revive (…8)      24 taoCutHp (…18)  25 untreat (…17)
26 unInvincible (…15)          27 silent (…19)     28 hunted (…10)    29 immunity (…13)
30 addHurt (…16)               31 reduceHurt (…21) 32 clearPoison (…22)
33 clearCont (…12)             34 unyield (…23)    35 shareHp (fgunqiely)
36 suckHurt (…9)               37 fightCtl (dikshangh)  38 wdBanRe (txt_bbr)  39 wdHurt (txt_bb)
40 adHit (txtaddatk)           41 weak (txtweak)   42 sRedHurt (txtredhr) 43 sAddHurt (txtredatk)
44 exile (txtexile)            45 link (txtlink)   46 failIn (txtfin)  47 linkHt (txtlinkh)
48 blhHp (txt_bx)              49 conf (txt_conf)  50 ftkill (txt_tem)
51 sys_yujia 御甲              52 txt_wfbq         53 txt_jl          54 txt_jjm
55 sys_art_zhandou22           56 txt_fyz          58 txt_bja         61 txt_fl
62 txt_pzdn                    63 txt_pzef         64 txt_lzh         66 txt_wke
69 txt_bpd                     72 txt_jk          73 txt_feeble
```

`showFloatByFrame(scene, clientIndex, pos, type, value)`（4832836）分三种处理：

- **纯文字**（代码里显式列出的集合：`6,4,7,8,9,10,11,5,18..23,25..34,37,38,40..46,48,49,51..53,56..73`）→ `initWord(CWordNameGroup[type])`，**`value` 被丢弃**；
  其中 `7`（uncontrol）**在 `CWordNameGroup` 里没有配资源** → `a` 为假 → `o=false` → `resetFloatNode` → **静默丢弃**（其余都有资源）。
- **纯数字**（`0`，`1`）→ `initNum(CNumNameGroup[type], value)`；`1` 额外传 `isGreen=true`（绿字）。
- **文字+数字混合**（`2,3,14,15,16,17,24,35,36,39,47,50,54,55`）→ `initBlend(word, num, value)`；`3/15` 额外传 `isGreen=true`。
- **完全不在任何分支**：`12`（总伤害）、`13`（总治疗）以及 `type>=74` → 静默丢弃（12/13 只作为「总伤害/总治疗」标签的贴图，见 §7.5）。

### 3.4 三个"防死"标志（服务端必须知道）

**证据**（5048143 附近的 `getIsDead`）：

```js
e.prototype.getIsDead=function(){var t=this.getFightAttri("curHp");
  return void 0==t||0!=t||this.isDeadUseSkill||this.isUnyield||this.isBlh?!1:!0}
```

**结论**：`curHp==0` 也**不算死**，只要 `isUnyield`（key=23）、`isBlh`（key=40）、`isDeadUseSkill`（key=14）任一为真。
→ **服务端结算时若把血打到 0 就认为该单位死亡，但它在客户端仍然站着**（还能继续被 `target_id` 指向、还会继续出手）。
所以：**key=23/40 只能给"服务端也认为不死"的单位**，否则服务端/客户端表现不一致。

另外 `skillCutHp`（5048143）：

```js
e.prototype.skillCutHp=function(t,e,i){ if(void 0===e&&(e=!0),void 0===i&&(i=!0),!(0>=t)){
  var s=t; if(i){var r=this.getFightAttri("yujia"); if(void 0!==r&&r>0){var n=r-s;
    n>=0?(r=n,s=0):(r=0,s=Math.abs(n)),this.updateFightAttri("yujia",r)}} if(0!=s){ ... }}
```

**结论**：`yujia`（= 协议 `hp_def`，见 4775638 的 `fightPlayerAppear`）是**护盾**，先扣盾再扣血；`i=false` 时**跳过盾**（只有 key=41 这么做）。
`e=false` 时血条**瞬变**不走路动画；`e=true`（`atk` 帧路径默认）时走 `startHpMoving` 分段掉血。

---

## 4. `buff_action_list` 的完整结构

### 4.1 客户端 schema 与"活/死"字段

**证据**（偏移 4192190 的 14002 表节选）：

```js
{name:"buff_action_list",type:"array",fields:[{name:"order",type:"int32"},{name:"buff_play_list",type:"array",fields:[
 {name:"order",type:"int32"},{name:"sub_order",type:"uint8"},{name:"action_type",type:"uint8"},{name:"auto_id",type:"uint32"},
 {name:"buff_id",type:"uint32"},{name:"stack",type:"uint8"},{name:"duration",type:"uint32"},{name:"duration_left",type:"uint32"},
 {name:"caster_id",type:"uint32"},{name:"caster_group",type:"uint8"},{name:"target_id",type:"uint32"},{name:"target_group",type:"uint8"},
 {name:"target_change_effs",type:"array",fields:[{name:"key",type:"uint8"},{name:"val",type:"int32"}]}]}]}
```

**全 bundle 搜索结论**：

| 字段 | 客户端是否读取 | 说明 |
|---|---|---|
| `buff_action_list[].order` | ✅ | 与 `m_curFrameParentIndex` 比较（共用编号空间） |
| `buff_play_list[].sub_order` | ✅ | 与 `m_curFrameChildIndex` 比较 |
| `buff_play_list[].action_type` | ✅ | **= `EBuffExeType`**，决定这一帧干什么 |
| `buff_play_list[].auto_id` | ✅ | → `j.onlyId`；`addBuff(eff_type, onlyId)` / `removeBuff(eff_type, onlyId)` 的实例 id |
| `buff_play_list[].buff_id` | ✅ | → `j.tagBuffId`；查 `skill_buff_data.buffData[buff_id]` |
| `buff_play_list[].caster_id` | ✅ | → `j.atkId`；**在 `add` 支里用来定位施法者**，在施法者身上飘 19/20（见下） |
| `buff_play_list[].caster_group` | ✅ | → `j.atkType`；与 `atkId` 一起作为 `getHeroById(atkId, atkType)` 的查表键 |
| `buff_play_list[].target_id` | ✅ | → `j.tagId` = `getHeroById(tagId, tagType)` 的目标 |
| `buff_play_list[].target_group` | ✅ | → `j.tagType` |
| `buff_play_list[].target_change_effs` | ✅ | → `j.tagAttrGroup` |
| **`buff_play_list[].order`（内层）** | ❌ **死字段** | 全 bundle 0 处读取 |
| **`buff_play_list[].stack`** | ❌ **死字段** | 0 处读取（**没有层数角标**） |
| **`buff_play_list[].duration`** | ❌ **死字段** | 0 处读取 |
| **`buff_play_list[].duration_left`** | ❌ **死字段** | 0 处读取（**没有倒计时**） |

**证据**（唯一的 buff 读取点，4772988）：

```js
var j={};j.onlyId=O.auto_id,j.tagId=O.target_id,j.tagBuffId=O.buff_id,j.tagType=O.target_group,
j.tagExeType=O.action_type,j.atkId=O.caster_id,j.atkType=O.caster_group;
for(var z=O.target_change_effs,D=[],W=0;W<z.length;W++){var Y=z[W],_={};_.key=Y.key,_.val=Y.val,D.push(_)}
j.tagAttrGroup=D,this.m_frameBuffInfoGroup.push(j)
```

> **服务端约束**：`stack`/`duration`/`duration_left`/内层 `order` 发什么值都**不影响表现**，但为了将来兼容建议发真实值（当前实现是这么做的，无害）。

### 4.2 `action_type` 枚举（`EBuffExeType`，偏移 4726168）

```
0 = clear       移除 buff
1 = add         施加 buff   ← 这才是"加 buff"
2 = timeEffect  持续结算（每回合 DOT / 持续治疗 / 怒气）
3 = addFail     施加失败（免疫/抵抗的提示）
```

**证据**（4726168）：

```js
!function(t){t[t.clear=0]="clear",t[t.add=1]="add",t[t.timeEffect=2]="timeEffect",t[t.addFail=3]="addFail"}(v=t.EBuffExeType||(t.EBuffExeType={}))
```

### 4.3 buff 的图标 / 名称 / 特效怎么取

**规则结论**：**战斗里没有 buff 图标栏、没有 buff 名称、没有层数角标、没有倒计时。** buff 的唯一视觉表现是「挂在该单位身上的特效」+「一次性飘字」。

**证据 1：`getBuffName` 是死代码**（全 bundle 只有定义与一层转发，无调用者）

```js
e.prototype.getBuffName=function(t){return this.m_curModel?this.m_curModel.getBuffName(t):""}   // 428436
e.prototype.getBuffName=function(t){var e=this.getBuffData(t);return e?e.name:""}                // 3279772  ← 无调用者
```

**证据 2：角色头顶节点只有 HP / 怒气 / 技能名**（4007553 / 4021651 / 5064160）

```js
e.SELF_INDEX_GROUP=[0,2,4,1,3,5],e.ENEMY_INDEX_GROUP=[6,8,10,7,9,11]   // 只有站位索引
e.prototype.updateAngerView=function(t){for(var e=0;4>e;e++){var i=this.m_angerGroup[e]; ... }}  // 只画 4 格怒气
```

**证据 3：特效链路**（3279506）

```js
e.prototype.getBuffEffectDatas=function(t){var e=this.getBuffData(t);if(!e)return null;var i=e.eft_group;
  if(""==i)return null;var s=i.split(";");if(0==s.length)return null;
  for(var r=[];s.length>0;){var n=s.pop(),o=this.getEffectData(parseInt(n));r.push(o)}return r}
e.prototype.getBuffActType=function(t){var e=this.getBuffData(t);return e?e.eff_type:0}
e.prototype.getBuffName=function(t){var e=this.getBuffData(t);return e?e.name:""}
```

即：

```
buff_play_list.buff_id
  → skill_buff_data.buffData[buff_id]         （客户端 m_buffConfig = skill_buff_data_json.buffData）
      .eff_type   → 客户端内部的"buff 语义键"（isBuffExist / isBuffEffectExist / 飘字）
      .eft_group  → ";" 分隔的 effect id
          → effect_data.skillEffectData[id]   （客户端 m_effectConfig = effect_data_json.skillEffectData）
              .ani_id / scaleX / scaleY / delay / offsetX / offsetY / blend_type / floor_type / node_type
                  → GlobalCtrl.getAnimation(ani_id) → assets/effect/<res_path>.json|.png
```

**证据 4：特效缺失不卡死**（3972207 的 `executeBuff`）

```js
t.prototype.executeBuff=function(t,e,i){var s=e.ani_id,r=GlobalCtrl.gInst().getAnimation(s,NResMgrConst.EResHttpItemType.roundFightEft);
  if(r){r.$setScaleX(e.scaleX), ... i.addBuffEffect(t,r,!0,e.node_type)}}
```

`getAnimation` 返回空 → `if(r)` 直接跳过。**特效资源缺失 = 静默跳过**（与技能特效同款处理）。

**证据 5：`eff_type` 枚举（`FightConst.EBuffActType`，泛游 3293659）**

```
1=dizzy 眩晕      2=poison 中毒    3=reduceHurt 减伤  4=addHp 持续加血  5=benumb 麻痹
6=silent 沉默     7=invincible 无敌 8=burn 灼烧       14=freeCtl 免控    15=hpInvincible
16=addHurt 增伤   17=addRdcHurt   18=unfreeCtl 解控   20=fightCtl       21=weak 虚弱
22=adAtk 加攻     23=exile 放逐   24=link 链接        26=confuse 混乱
```

**客户端自己的 buff 状态也是由 `buff_action_list` 驱动的**（5046809）：

```js
e.prototype.addBuff=function(t,e){var i=this.m_buffIdGroup[t];i||(i=[],this.m_buffIdGroup[t]=i),i.push(e)}
e.prototype.removeBuff=function(t,e){var i=this.m_buffIdGroup[t];if(!i)return!0;for(var s=0;s<i.length;s++){var r=i[s];if(e==r){i.splice(s,1);break}}return i.length>0?!1:!0}
e.prototype.isBuffExist=function(t){var e=this.m_buffIdGroup;if(e){var i=e[t];return i&&0!=i.length?!0:!1}}
```

- 注册表按 **`eff_type`** 分桶，`auto_id` 是桶里的实例 id。
- `isBuffExist(26)`（混乱）会**左右互换**（3943460）；`isBuffExist` 也参与 `getIsDead` 之外的逻辑。
- **同一 `eff_type` 的第二个 buff 不会再叠特效**（3959491 的 `isBuffEffectExist`）：`if(!si){var ri=e.getBuffEffectDatas(Xe.tagBuffId); ...}`。
- `auto_id` 必须在同一 `eff_type` 内**唯一**，否则 `clear` 会删错实例（`removeBuff` 删第一个匹配项）。
- **`caster_id` / `caster_group` 的唯一用途**（3962737，buff `add` 支开头）：

```js
var hi=e.getBuffCasterType(Qe);                       // buffData[buff_id].caster_eff
if(hi!=FightConst.ECasterEffectType.none){var pi=i.getHeroById(Xe.atkId,Xe.atkType);if(pi){
  ... 在施法者(pi)身上飘字：enchant(1)→19 / beburn(2)→20 ... }}
```

`ECasterEffectType`：`none=0 / enchant=1 / beburn=2`。即：只有当 `skill_buff_data.buffData[buff_id].caster_eff != 0` 时，客户端才会**按 `caster_id + caster_group` 找到施法者**并在其头顶飘一个字（19 = `sys_art_zhandou1`「附魔」/ 20 = `sys_art_zhandou7`「引燃」）。
→ **`caster_id`/`caster_group` 发错不会报错，只会让这个飘字落到错误的角色头上**（或找不到人而静默跳过）。

### 4.4 ★★ 最致命规则：buff 帧只在"该 (order, sub_order) 没有 skill_play"时才被执行

**规则结论**：`executeOneFrame(t,e)` 的顶层是 `if(t){…技能路径…} else if(e){…buff 路径…}`。**当 `t`（skill_play）存在时，`e`（buff 帧）只是被存进 `m_frameBuffInfoGroup`，之后被 `resetMgr/resetFrameInfo` 清空 —— 这条 buff 被彻底丢弃**（不 addBuff、不画特效、不飘字、不生效）。

**证据 1**（3939833）：

```js
executeOneFrame=function(t,e){this.m_frameAttkInfo=t,this.m_frameBuffInfoGroup=e;var i=AiConst.ERoundAiStatus.none,s=EntityMgr.gInst();
  if(t){ ...技能/神器/状态分支... ; if(!t.skillId||0==t.skillId){...i=attrChangeBack/...} }
  else if(e){ ...预扫描 timeEffect 的 key=40...; i=AiConst.ERoundAiStatus.buf }
  else i=AiConst.ERoundAiStatus.waitFinish; this.changeState(i)}
```

**证据 2**：`m_frameBuffInfoGroup` 全 bundle 只有 **4 个**读取点 —— 3939891（赋值）、3959628（`buf` 状态消费）、3967052（`resetMgr` 置 null）、4788681（`resetFrameInfo` 清空）。**没有任何其它地方消费它。**

**证据 3**（4773600）：只有 `e || H` 为真才调 `executeOneFrame(e,H)`，而 `H` 非空时若 `e` 也非空 → 走技能路径 → buff 丢弃。

**正确写法（两种，都验证过代码路径）**

```jsonc
// 写法 A（推荐）：buff 独占一个新的 order
"skill_action_list": [ {"order":1, ...}, {"order":2, ...} ],
"buff_action_list":  [ {"order":3, "buff_play_list":[ {"sub_order":1, "action_type":1, ...} ]} ]
// 游标 (3,1)：skill 侧无 order=3 → e=null；buff 侧 order=3/sub_order=1 → H 非空 → executeOneFrame(null,H) → buf 状态 ✅

// 写法 B：挂在技能 order 的"下一个 sub_order"
"skill_action_list": [ {"order":2, "skill_play_list":[{"sub_order":1,...},{"sub_order":2,...}]} ],
"buff_action_list":  [ {"order":2, "buff_play_list":[ {"sub_order":3, "action_type":1, ...} ]} ]
// 游标 (2,3)：skill 侧没有 sub_order=3 → e=null；buff 侧 sub_order=3 → H 非空 ✅
```

**错误写法（当前服务端就是这种，buff 100% 无效）**

```jsonc
// skill 有 order=2/sub_order=1，buff 也有 order=2/sub_order=1 → executeOneFrame(e≠null, H) → 走技能路径 → buff 丢弃 ❌
"skill_action_list": [ {"order":2, "skill_play_list":[{"sub_order":1,...}]} ],
"buff_action_list":  [ {"order":2, "buff_play_list":[ {"sub_order":1, "action_type":2, ...} ]} ]
```

### 4.5 buff 帧消费哪些 key（按 `action_type` 分 4 支）

`buf` 状态入口（3959491）：

```js
}else if(this.m_status==AiConst.ERoundAiStatus.buf){for(var se=0;se<o.length;se++){var g=o[se];if(g){var Ye=g.getIsShowing();if(Ye)return}}
  var qe=this.m_frameBuffInfoGroup;if(qe){for(;qe.length>0;){var Xe=qe.pop(),Ke=i.getHeroById(Xe.tagId,Xe.tagType);if(Ke){var Ze=Ke.isExistBody();
    if(Ze){ ... var Qe=Xe.tagBuffId,Je=Xe.tagAttrGroup;
      if(Xe.tagExeType==EntityConst.EBuffExeType.clear){...}
      else if(Xe.tagExeType==EntityConst.EBuffExeType.add){...}
      else if(Xe.tagExeType==EntityConst.EBuffExeType.timeEffect){...}
      else if(Xe.tagExeType==EntityConst.EBuffExeType.addFail){...}
    }}}}
  }
  this.changeState(AiConst.ERoundAiStatus.none),egret.Tween.get(this).wait(50).call(this.changeState.bind(this,AiConst.ERoundAiStatus.waitFinish))
```

> **不会卡死的证明**：buff-only 帧 → `i=buf` → 处理完 → `changeState(none)` → 50 ms → `waitFinish` → `getIsFrameFinish()` 恒 true → 100 ms → `executeRemainFrames`。
> （旧文档 `battle-record.md` §2 说"某帧只有 buff 没有 skill_play 会永久卡死"是**错的**，本次已证伪。）

| `action_type` | 对 `target_id` 做的事 | 支持的 `target_change_effs` key | eff_type → 飘字 |
|---|---|---|---|
| **0 clear** | `pe=getBuffActType(buff_id)`；`16/17`→`releaseHurtFloor()`，`21`→`remWeakEft()`，`23`→`isFreeze=false`，`32`→`isHalfAlpha=false`；`removeBuff(pe, onlyId)`；若桶空 → `removeBuffEffect(pe)`（`7/15/2/14` 除外，那几种保留特效） | **5**（hp ±；正=`addCurHp`+飘1，负=`skillCutHp`+飘0）、**4**（anger，飘15/14）、**22**（飘33）、**28**（飘5）；**16/20/21** 作 flag：命中则 `nextHitBuffType=pe`（特效留到下次受击），否则移除特效 | — |
| **1 add** | ①若 `buffData[buff_id].caster_eff != 0` → 在 **`caster_id/caster_group` 指向的角色**身上飘 19/20；②`isBuffEffectExist(eff_type)` 为假才 `getBuffEffectDatas(buff_id)` 并逐个 `executeBuff`；③`addBuff(eff_type, onlyId)` | **17**（仅 `eff_type==2`，飘25）、**18**（仅 `eff_type==8`，飘26）、**42**（`yujia=val` 绝对值，飘51）、**44**（`addDef`，飘51/62）、**51**（飘63） | 7→8 无敌 / 2→10 中毒 / 8→11 灼烧 / 1→9 眩晕 / 5→4 麻痹 / 6→27 沉默 / 3→31 / 16,17→受伤地板特效 `1010012`+飘30 / 20→37 / 22→40 / 21→41+特效`1010017` / 23→44 / 24→45 / 26→49 / 29→53 / 31→56 / 32→… |
| **2 timeEffect** | `pe=getBuffActType(buff_id)`；`(pe==2 \|\| pe==8) && key==5` 或 `key==27&&val<0` → `skillCutHp(abs(val))` + 飘 16/17/0；`pe==4 && !isUnyield` → `key==5` 治疗（飘1）/ `key==4` 怒气（飘15/14） | **5, 4, 27, 14, 23, 30** | 见左 |
| **3 addFail** | 只出飘字 | **19** → 飘29（免疫）；**38** → 飘46（`txtfin`） | — |

> `timeEffect` 的 `key==5` 伤害分支还有副作用：会 `playDeadSpecial` + 从 `m_hitActorGroup/enemyIdGroup/enemyAttrGroup` 里剔除该目标 —— 也就是"持续伤害打死人"是**在 buff 帧里结算的**。

**对服务端的约束**

1. `action_type` 必须用对：**加 buff = 1（add）**，**移除 = 0（clear）**，**DOT/持续治疗 = 2（timeEffect）**。
2. buff 帧的 `target_change_effs` 支持面**极窄**（add 支基本不吃 key），所以：**buff 的数值结算要放在技能帧的 key=2/3/5 上，buff 帧只负责"挂状态/挂特效"**。
3. `timeEffect` 帧如果想显示 DOT 数字，必须同时带 `key=5`（且 `eff_type∈{2,8}`）或 `key=27`，否则**一个飘字都不会有**。
4. 御甲（护盾）只能通过 `key=42`（技能帧或 buff add 帧）设置，且是**绝对值**语义（发的是"设成多少"，不是"加多少"）。
5. **不要让 buff 帧的 `target_id` 指向已被打死的单位**（`getHeroById` 仍能查到，但 `getIsDead` 会拦 `key=5` 的正向治疗：`if(!ii&&Je)for(...)`，`ii=getIsDead()`）。

---

## 5. `hero_stat` 的用法

**规则结论**：结算面板的每个头像格读 `hero_stat`：显示值 = **`total_dmg + total_heal`**，进度条 = 该值 / 全场最大值（144 px）；`group=1` 排左侧（绿 `#448822`）、`group=2` 排右侧（红 `#ce4848`）；`base_id` 查不到武将的条目**整条被跳过**；每侧最多 **6** 格。

### 证据 1：主循环（445088）

```js
e.prototype.showFightCountUi=function(t){ ... if(0!=e.length){this.showView(ViewConst.fightCountUi);
for(var r=null,n=null,o=null,a=null,l=0,h=0;h<e.length;h++){var p=e[h],d=HeroCtrl.gInst().getHeroBaseByBaseId(p.base_id);
  if(d){var c={};c.base_id=p.base_id,c.star=p.star,c.lev=p.lev,c.wakeLev=p.wake_lev,c.realm=d.realm; ...
    p.group==EntityConst.EPlayerType.attack?(u.isLeft=!0, ..., g="<font color='#448822' size=20>")
      :(u.isLeft=!1, ..., g="<font color='#ce4848' size=20>");
    var f=HeroCtrl.gInst().getHName(p.wake_lev,p.name); u.heroHeadData=c,u.heroName=f;
    var y=p.total_dmg,v=p.total_heal; y.addition(v), u.hurtValue=y.dataNum, u.starCount=p.star,
    1==p.is_die?u.isDead=!0:u.isDead=!1, u.hurtValue>l&&(l=u.hurtValue), ...
```

### 证据 2：文字行（446190）

```js
p.add_anger&&p.add_anger>0&&(_="加怒"+g+p.add_anger+"</font>点",C||(C=[]),C.push(_)),
p.dec_anger&&p.dec_anger>0&&(_="减怒"+g+p.dec_anger+"</font>点",...),
p.palsy_count&&p.palsy_count>0&&(_="麻痹"+g+p.palsy_count+"</font>次",...),
p.stun_count&&p.stun_count>0&&(_="眩晕"+g+p.stun_count+"</font>次",...),
(!C||C.length<=4)&&p.silence_count&&p.silence_count>0&&(_="沉默"+g+p.silence_count+"</font>次",...)
```

### 证据 3：百分比与渲染（446702 / 3317594）

```js
u.hurtPrecent=u.hurtValue/l
```

```js
var i=this.m_itemView.getChildByName("hurtLabel");i.text=t.hurtValue.toString();
var s=Math.floor(144*t.hurtPrecent);this.m_mask.$setWidth(s);
var r=this.m_itemView.getChildByName("starLabel");if(r.text=t.starCount.toString(),t.isDead){var n=this.m_itemView.getChildByName("deadImage");n.$setVisible(!0)}
```

### 证据 4：皮肤每侧只有 6 格（`default.thm.min_be41dc21.js` 1155253）

```js
i._Component13_i=function(){var e=new eui.Component;return e.name="leftCount1",e.skinName="FightLeftCountSkin", ... }
... leftCount2 .. leftCount6 / rightCount1 .. rightCount6
```

`FightCountItem.setView` / `updateData` 都有 null 保护（`if(this.m_itemView&&t)`）→ **条目多于 6 时静默不显示，不会崩**。

### 字段用途总表

| 字段 | 客户端用法 |
|---|---|
| `id` | 未在结算面板使用（面板用 `base_id`） |
| `group` | `1` = 左侧/绿色，其它 = 右侧/红色（比较对象是 `EPlayerType.attack`=1） |
| `base_id` | `HeroCtrl.getHeroBaseByBaseId`；**查不到 → 整条跳过** |
| `name` | 经 `getHName(wake_lev, name)` 处理；`wake_lev>0` 时可能改前缀 |
| `lev` | 头像上的等级 |
| `star` | `starLabel` |
| **`total_dmg`** | int64 包装对象，`addition(total_heal)` 后 `.dataNum` = 面板主数值；**缺字段 → `y.addition` 抛 TypeError** |
| **`total_heal`** | 同上，与 `total_dmg` **相加**后显示（不是分开显示） |
| `add_anger` | `>0` → 「加怒N点」 |
| `dec_anger` | `>0` → 「减怒N点」 |
| `palsy_count` | `>0` → 「麻痹N次」 |
| `stun_count` | `>0` → 「眩晕N次」 |
| `silence_count` | `>0` → 「沉默N次」（且前面 4 条总数 ≤4 时才追加） |
| `is_die` | `==1` → 显示死亡遮罩 |
| `wake_lev` | 用于 `getHName` 和 `heroHeadData.wakeLev` |
| ~~`is_live`~~ | **客户端协议里没有这个字段**（发了会被解码器忽略） |
| ~~`bleed_count`~~ | **客户端协议里没有** |
| ~~`burn_count`~~ | **客户端协议里没有** |

`ga_stat`（神兵/神器）：`base_id` 在 `change_lev>0` 时 `+1`、`color+1` 后查表；**空数组安全**（`if(i&&i.length>0)`）。

**对服务端的约束**

1. `total_dmg` / `total_heal` **必须存在**（int64），值要真实；全场全 0 → `l=0` → `hurtPrecent=NaN` → 进度条 `$setWidth(NaN)`。
2. `hero_stat` 每侧不要超过 **6** 条（超出的静默丢弃，纯浪费带宽）。
3. 不要发 `is_live` / `bleed_count` / `burn_count`（客户端无此字段；`battle-record.md` 里"固定 8 格会崩"的说法**是错的**，本次已证伪）。
4. 补位条目的 `base_id: 0` 会被跳过 —— 无害，但没有意义。
5. `palsy_count` / `stun_count` / `silence_count` / `dec_anger` 想显示就必须**真实统计**，恒 0 就是不显示。

---

## 6. `record_type` / `result` / `round` / `max_round` / `is_skip` / `type`

**规则结论**：`record_type` **不是布尔值，是一个"录像来源"枚举**（0 = 实时战斗，>0 = 录像/回放，具体值 4/16/17/18/19 在挂机/日常流程里有特判）；它同时影响**跳过按钮的图标、跳过的等级门槛、以及战后 UI 分支**。`type` 会**覆盖**客户端的 `m_fightType` 并决定战后打开哪个界面，必须发对。

### 6.1 `record_type`

**证据 A：它是枚举**（1061192 的 `RgManCtrl`）

```js
e.prototype.remainStage2=function(t){4==t&&this.playRecord()},
e.prototype.remainStage=function(t,e){if(16==e||17==e)return void this.playRecord();var i=this.isStageEmpty(); ...
  void((18==e||19==e)&&this.openRrUi())}
```

**证据 B：`>0` = "这是录像"**（448201 / 448329）

```js
e.prototype.getIsRecord=function(){if(!this.m_roundFightData)return!1;var t=this.m_roundFightData.record_type;return t>0?!0:!1},
e.prototype.getIsJump=function(t){if(void 0===t&&(t=0),this.getIsRecord()||e.gInst().getFightType()==FightConst.ERoundFightType.chanllage)return!0;
  ... r>=30||n?!0:(ViewMgr.gInst().showTips("达到30级或者首充后才能跳过哦"),!1)}
```

**证据 C：跳过按钮的可见性与图标**（452031 / 4010046 / 4001000）

```js
if(t.type==h.hangup){if(0==t.record_type){var p=0,d=RoleCtrl.gInst().getRoleInfo();d&&(p=d.lev),6>p&&(l=!1)}}
else if(0==t.record_type&&t.type!=h.chanllage&&...) if(t.type==h.adventure||t.type==h.actBs||t.type==h.hyBs)
  (1!=t.result||0==t.is_skip)&&(l=!1);
...
s.enterRoundFight(a,t.max_round,l),s.updatePassBtn(t.type,t.record_type)
```

```js
e.prototype.setPassBtnT=function(t,e){if(this.m_passBtn){var i=void 0;
  i=t==FightConst.ERoundFightType.chanllage||e>0&&-1==this.m_tiaoGuoList.indexOf(t)
    ?ResMgr.gInst().getDefaultRes("zz_icon_tuichu")      // 退出图标
    :ResMgr.gInst().getDefaultRes("y_yh_tb2");           // 跳过图标
  this.m_passBtn.$setTexture(i)}}
```

```js
e.m_tiaoGuoList=[FightConst.ERoundFightType.endlessTrial,FightConst.ERoundFightType.kflol]   // 只有 5 / 18
```

**证据 D：hangup 战后分支**（429346 / 430774）

```js
if(this.m_fightType==FightConst.ERoundFightType.hangup)e?(this.showFightSuccess(),HangupCtrl.gInst().updateChanllageView(3)):(this.showFightFailUi(), ...)
...
this.m_roundFightData&&RgManCtrl.gInst().remainStage2(this.m_roundFightData.record_type)}BackpackCtrl.gInst().showFightEndReward()
```

**结论表（`type=1` = hangup 时）**

| `record_type` | 跳过按钮 | 跳过门槛 | 战后 |
|---|---|---|---|
| **0** | 等级 ≥6 才显示，**图标 = 跳过**（`y_yh_tb2`） | 等级 ≥30 或已首充（`getIsJump`） | `remainStage2(0)` 无动作 |
| 1（当前值） | **恒显示，图标 = 退出**（`zz_icon_tuichu`） | **恒允许**（`getIsRecord()=true` 短路） | `remainStage2(1)` 无动作 |
| **4** | 同上 | 同上 | ❌ **`playRecord()` —— 战斗结束后触发录像重播** |
| 16/17/18/19 | 同上 | 同上 | 挂机/跑男流程里有额外 UI 分支 |

### 6.2 `result` / `round` / `max_round` / `is_skip`

**证据**（448180 / 4768519 / 4764689）

```js
e.prototype.getIsFightSuccess=function(){if(!this.m_roundFightData)return!1;var t=this.m_roundFightData.result;return 1==t?!0:!1}
```

```js
var t=this.m_roundFightData.round,e="第 "+t+"/"+this.m_maxRoundCount+" 回合";this.m_roundFightNode.setRoundText(e);
var i=FightCtrl.gInst(),s=i.isJudgeFightType(FightConst.ERoundFightType.hangup);
!s&&t>2&&this.m_roundFightNode.setPassBtnVisible(!0)
```

```js
enterRoundFight=function(t,e,i){if(this.m_roundFightNode&&t){this.m_isFighting=!0,this.m_maxRoundCount=e, ... 
  var s="第 1/"+this.m_maxRoundCount+" 回合";this.m_roundFightNode.setRoundText(s),this.m_roundFightNode.setPassBtnVisible(i),this.preLoadEffectAndMusic()}}
```

| 字段 | 用途 | 硬约束 |
|---|---|---|
| `result` | 胜负；只有 `==1` 算胜 | 1 / 0 |
| `round`（顶层） | **未发现任何读取点**（客户端只用 `round_list`） | — |
| `round_list[].round` | 顶栏文本「第 N/M 回合」；**`>2` 且非挂机时强制显示跳过按钮** | `uint8`；应与数组下标一致、单调递增 |
| `max_round` | 顶栏分母 `m_maxRoundCount` | `uint8`；**不要发 0**（会显示「第 1/0 回合」）；客户端**不校验**它与 `round_list.length` 的关系 |
| `is_skip` | 只被 `0==t.is_skip` 一处消费（`type∈{adventure,actBs,hyBs}` 时决定跳过按钮）；同时是客户端**上行** `11066/14302/14304` 的字段 | 应**原样回显**客户端请求里的值 |
| `round_list` 顺序 | **就是播放顺序**，按数组下标走（`m_roundFightData[m_curRoundIndex]`） | 数组顺序 = 回合顺序 |

### 6.3 `type`（`FightConst.ERoundFightType`，偏移 3274975）

```
0=test 1=hangup 2=chanllage 3=dungeon 4=guild 5=endlessTrial 6=expedition 7=arena 8=guildWar
9=guildBoss 10=guildBossSnatch 11=warlords 12=adventure 13..16=fairyland_wei/shu/wu/qun 17=warlordsKf
18=kflol 19=gldWr 20=swd 21=actBs 22=maze 23=dzrVd 24=hyBs 25..28=singCamp_* 29=qmbg 30=siege
31=xsDw 32=ggzj 33=symbol 34=ysyj 35=xjsl 99=video 100=share 101..105=kflolVd/xsFsn/dzrfVd/cstCd/xslolVd 10000=none
```

**证据 A：`type` 会覆盖客户端的战斗类型**（452598）

```js
s.enterRoundFight(a,t.max_round,l),s.updatePassBtn(t.type,t.record_type),
(t.type==h.adventure||t.type==h.actBs||t.type==h.maze||t.type==h.hyBs||t.type==h.dungeon)&&MainCtrl.gInst().selectMainFunc(MainConst.funcGroup.fight)
...
return this.m_fightType=t.type,!0}
```

**证据 B：`recvFightFrame` 按 `m_fightType` 决定战后去向**（448947）

```js
if(s)if(this.m_roundFightData=i,this.m_fightType==FightConst.ERoundFightType.endlessTrial)ETCtrl.gInst().opETFightUi(),this.m_isShowEndless=!0;
else if(this.m_fightType==FightConst.ERoundFightType.hangup)EntityMgr.gInst().prepareHangupFight();
else if(this.m_fightType==...expedition/guild/arena/guildWar...)MainCtrl.gInst().selectMainFunc(MainConst.funcGroup.fight);
else if(this.m_fightType==FightConst.ERoundFightType.adventure) ...
```

**服务端该发什么**：本服"主线推关"走的是客户端 **`S14102`（`comfirmChanllage`，偏移 644929）→ `R14102` → 14002** 这条链，客户端自己把战斗类型设成 `hangup`。
→ **`type: 1`（hangup）是正确值，不要改成 `adventure(12)`**（那会去调 `MainCtrl.selectMainFunc(fight)`，界面跳转不对）。

---

## 7. 伤害飘字的驱动方式

**规则结论**：`key=2/3` 的数值**由客户端按 `skill_data[skill_id]` 的 `frame_count/frame_type/frame_param` 自动分摊**到骨骼动画的每一个 `atk` 帧事件上；服务端**只需发一条**含总值的 eff，**绝不能自己拆成 N 条**。

### 7.1 分摊函数与算法

**定位**：`FightBonesActor.executeSkillEvent`（5060174）把骨骼帧事件转成回调：

```js
e.prototype.executeSkillEvent=function(t){if(this.m_isSkiReady&&this.m_skillFrameCb)
  if(t.name==EntityConst.NBoneFrameName.atkHurt){var e=FightConst.EShowType.none;
    t.data.strings.length>0&&(e=parseInt(t.data.strings[0])),this.m_skillFrameCb(t.name,t.data.ints[0],e)}
  else t.name==EntityConst.NBoneFrameName.shock?this.m_skillFrameCb(t.name,t.data.ints[0]): ... }
```

**分摊点**（3973043 的 key 过滤 + 3973140 的公式，都在 `executeFrameFloat` 的 `atkHurt` 分支内）：

```js
var B=T[L],A=B.key;
if(4!=A)if(1!=A)if(10!=A){var x=B.val.dataNum;
  if(2==A||3==A||15==A||24==A||37==A||41==A){var U=0;
    v==FightConst.EFrameType.almost
      ? U = f==_ ? x-Math.floor(x/_)*(_-1) : Math.floor(x/_)
      : v==FightConst.EFrameType.maxLast && (U = f==_ ? x-Math.floor(x*(1-y.param/100)/(_-1))*(_-1)
                                                      : Math.floor(x*(1-y.param/100)/(_-1)));
    2==A&&0>U?(o.showFloatByFrame(D,k,R,0,U),S.skillCutHp(-U),E=!0):3==A&&0>U?(o.showFloatByFrame(D,k,R,2,U),S.skillCutHp(-U),E=!0): ...
    C+=Math.abs(U),U>0&&(b=!1)}}
```

其中 `f = e[0]`（骨骼 `atk` 事件的 `ints[0]`，帧序号），`_ = frameInfo.count`，`v = frameInfo.type`，`y.param = frame_param`。

**前置门槛**（3972622）：

```js
if(t==EntityConst.NBoneFrameName.atkHurt){if("number"!=typeof e[0])return;var f=e[0];
  if(!(a&&a.frameInfo&&d))return;if(f>a.frameInfo.count)return;
```

`frameInfo` 来自（427937）：

```js
e.prototype.getSkillFrameInfo=function(t){var e=this.m_curModel.getSkillData(t);
  if(e){var i={};return i.count=e.frame_count,i.type=e.frame_type,i.param=e.frame_param,i}return null}
```

`EFrameType`（3276167 区）：**`almost=1`，`maxLast=2`**。

### 7.2 两个公式的精确含义

| `frame_type` | 第 1..count-1 帧 | 第 count 帧 |
|---|---|---|
| **1 `almost`**（均分） | `floor(x / count)` | `x − floor(x/count) × (count−1)`（吃余数） |
| **2 `maxLast`**（末帧加权） | `floor(x × (1 − param/100) / (count−1))` | `x − 上述 × (count−1)` ≈ `x × param%` |

→ **`frame_param` = 最后一帧保留的百分比**。例：曹休「扇影七分」`frame_count=7, frame_type=2, frame_param=18` → 前 6 帧各得 `x×0.82/6 ≈ 13.7%`，第 7 帧得 ≈18%。

### 7.3 实测：帧配置 × 骨骼动画事件数（`tmp_re/frameaudit.js` / `tmp_re/evtaudit.js` 输出）

```
技能帧配置 × atk事件数（100 武将 × 普攻/怒气 = 200 条技能）
frame_type/frame_count 分布: {"1/3":27,"2/7":10,"1/1":33,"2/3":6,"1/2":46,"2/5":17,"2/4":4,
                             "2/9":8,"2/11":1,"2/10":7,"2/6":21,"2/8":18,"2/2":1,"1/5":1}
★ atk事件数 != frame_count 的技能数 = 10
★ frame_type=2(maxLast) 且 frame_count<=1 的危险技能数 = 0     ← 没有 NaN 风险
★ 存在 atk 帧序号 > frame_count 的技能数 = 2                     ← 多出的那次命中被丢弃（总值不丢）
帧事件类型分布（技能数）: atk:810  hit:133  sho:29  tre:8  treat:16
★ 没有 atk 帧事件的技能数 = 8
```

**8 个没有 `atk` 事件的技能（4 个奶妈 × 普攻/怒气）**：

| base | 武将 | 技能 | 类型 | frame_count | 事件 |
|---|---|---|---|---|---|
| 105050 | 荀彧 | 1050501 / 1050502 | 普攻 / 怒气 | 1 / 3 | `tre`, `treat(1..n)` |
| 205030 | 刘备 | 2050301 / 2050302 | 普攻 / 怒气 | 1 / 3 | 同上 |
| 305030 | 大乔 | 3050301 / 3050302 | 普攻 / 怒气 | 1 / 3 | 同上 |
| 405030 | 华佗 | 4050301 / 4050302 | 普攻 / 怒气 | 1 / 3 | 同上 |

→ **对这 8 个技能发 `key=2/3` 永远不会有任何效果**（`atk` 分支根本不会触发）。它们的治疗必须走 `key=5`（属性结算，飘字 1 绿字）。

**2 个事件数多 1 的技能**：`4051502`（吕玲绮「戟画无双」，fc=9，事件 1..10）、`5050101`（暗夜魔神普攻，fc=1，事件 1..2）。
→ 第 10 / 第 2 次事件因 `if(f > frameInfo.count) return;` 被丢弃，但**因为第 `count` 帧吃余数，总伤害不会丢**。

### 7.4 `hits` / 连击怎么表现

- 表现 = **`atk` 事件个数 = `frame_count`**（一串飘字 + 血条分段下掉）。
- **客户端没有"连击"文字/计数器**：全 bundle 搜 `连击` **0 命中**，也没有任何 combo counter UI。
- 血条分段动画只在 `skillCutHp(t, e=true)` 时发生（`atk` 帧路径）；`key=5` 路径传的是 `e=false` → **瞬变**。
  这就是"用 key=2 有打击感、用 key=5 很鸡肋"的代码根据。

### 7.5 「总伤害 / 总治疗」计数器（`battle-record.md` §8 的悬案）

**证据**（3975418 与 4010478）：

```js
n.showAllFloat(b,C)}else if(t==EntityConst.NBoneFrameName.hitEffect){ ...      // atk 分支结尾
```

```js
e.prototype.setAllFloatVisible=function(t,e,i){ ... if(t){var s=void 0,r=void 0;
  e?(s="txt_zongshanghai",r="fightnum1_fnt"):(s="txt_zongzhiliao",r="fightnum2_fnt");
  var n=ResMgr.gInst().getDefaultRes(s);this.m_allFloatImage.$setTexture(n), ... 
  var o=this.m_allFloatLabel.text,a=0;o&&""!=o&&(a=parseInt(o));var l=i?i:0;a+=l,
  this.m_allFloatLabel.text=a.toString(), ... }else this.m_allFloatLabel.text=""}
```

`EntityMgr.showAllFloat(t,e)` → `setAllFloatVisible(!0, t, e)`。

**机制**：
- `atk` 分支：`n.showAllFloat(b, C)`，其中 `b` 初值 `true`，只要出现 `U>0`（正数）就置 `false`；`C = Σ|U|`。
  → **`b=true` 走「总伤害」贴图，`b=false` 走「总治疗」贴图**（官方代码自己的怪异写法）。
- `treat` 分支：`n.showAllFloat(!1, C)` → **走「总治疗」**。
- 标签文本**累加**（`parseInt(当前文本) + delta`），只有 `setAllFloatVisible(false)`（即 `hideAllFloat`）才清空。

**为什么可能一直是 0**（对得上 `battle-record.md` §8 的实测现象 —— "伤害飘字正常但总伤害 0"）：

`atk` 帧事件照常触发（动画在播），但 `C` 只累加 `key∈{2,3,15,24,37,41}` 的负值。当时的实现把伤害放在 **`key=5`** 上，而 `atk` 分支**不认识 `key=5`**（`if(4!=A)if(1!=A)if(10!=A){ if(2==A||…){} }`）→ 循环跑完 `C=0`、`b=true` → `showAllFloat(true, 0)` → **标签显示「总伤害 0」**；
而 `key=5` 的伤害数字是在另一条路径（`attrChangeBack`，浮字类型 0）出的 —— 所以"飘字正常、总伤害 0"。**根因就是伤害没用 `key=2/3`。**

另有两种情况也会恒 0：
1. 出手单位的技能动画**没有 `atk` 事件**（4 个奶妈：荀彧/刘备/大乔/华佗）；
2. `f > frameInfo.count` 提前 return（帧序号/`frame_count` 配错）。

> 顺带说明：`EAttrType.hurtAll=12` / `treatAll=13` 就是这两个标签的贴图（`txt_zongshanghai` / `txt_zongzhiliao`），它们**不走** `showFloatByFrame`（后者对 12/13 没有分支）。

**对服务端的约束**

1. 伤害**必须**发一条 `key=2`（或暴击 `key=3`）带**负数总值**；不要自己拆成 N 条（拆了会 N 倍累计 `总伤害`、N 次 `skillCutHp`）。
2. 治疗**必须**发 `key=5` 正数（`key=2` 正数会被 atk 分支当成"未命中"吞掉：`U>0&&(b=!1)` 后不出任何飘字）。
3. 对 4 个奶妈的技能**不要**发 `key=2/3`（无效）。
4. 想让「总伤害」正常累计，就必须走 `key=2/3` 且 `skill_id` 对应的骨骼动画有 `atk` 事件（190/200 满足）。
5. `key=41`（斩杀）会**无视御甲**（`skillCutHp(-U,!0,!1)`），别拿它当普通伤害用。

---

## 8. 出手顺序与镜头

### 8.1 播放顺序 = 服务端给的 `order`

**结论**：客户端**不重排**。它按 `parentIndex` 从 1 递增扫描（`for(var s=0;s<i.length;s++)` 找 `order == parentIndex`），因此：

- **服务端给的 `order` 就是播放顺序**；
- `skill_action_list` 的**数组顺序无关**（只按 `order` 查）；
- 同一 `order` 内，**`sub_order` 升序**就是子帧顺序；
- 同 `sub_order` 有两条时，**数组里最后一个**决定该帧的 `skill_id/self_id/self_group/self_type`（倒序扫描 + `isInit` 只初始化一次）。

**服务端该发什么**：按"我方 1..6 号位依次出手 → 敌方 1..5 号位依次出手"分配 `order`（现在的 `for ourAlive` / `for alive(foes)` 顺序就是正确的）；要改出手优先级，改 `order` 即可，不用改数组顺序。

### 8.2 技能名大字（只有怒气技有）

**证据**（3944600）：

```js
}else if(this.m_status==AiConst.ERoundAiStatus.showSkiName){
  if(!this.m_frameAttkInfo.skillId)return void this.changeState(AiConst.ERoundAiStatus.move);
  if(this.m_frameAttkInfo.atkType==EntityConst.ERoundAtkType.addAtk||this.m_frameAttkInfo.atkType==EntityConst.ERoundAtkType.addSkill){ ... 飘 18 ... }
  var d=FightCtrl.gInst().getSkillType(this.m_frameAttkInfo.skillId);
  if(d==FightConst.ESkillType.anger){var N=EntityConst.SKILL_NAME_PRE_PATH+(this.m_frameAttkInfo.skillId+"skill.png"), ...
    P=new PosData(G.x,H.top+G.y),F="skill/"+this.m_frameAttkInfo.skillId+"_0";
    EntityMgr.gInst().showSkillName(N,P,F),this.changeState(AiConst.ERoundAiStatus.none)}
  else this.changeState(AiConst.ERoundAiStatus.move)}
```

- 触发条件：`skill_data[skill_id].type == 2`（`ESkillType.anger`）。
- 资源：`assets/unpack/skillname/<skill_id>skill.png`（`SKILL_NAME_PRE_PATH`）+ 音效 `skill/<skill_id>_0`。
- **图缺失不卡死**（5064662）：

```js
e.prototype.loadSkillNameFinish=function(t){var e=this.isDestroy();if(!e){if(!t){var i=this.m_finishSkiShowCb;
  return this.m_finishSkiShowCb=void 0,void(i&&i())} ... }}
```

→ 加载失败也照常回调 → `finishShowSkillName()` → `changeState(move)`（3942241：`t.prototype.finishShowSkillName=function(){this.changeState(AiConst.ERoundAiStatus.move)}`）。

- **`action_type=2/3`（`addAtk`/`addSkill`）也有用**：会先飘 18（`sys_art_zhandou4`）并把 `atkType` 归零，然后**再走一次** `showSkiName`。也就是说 `action_type≠1` 只影响"技能名前多一个飘字 + 多 50 ms"，不影响技能语义。**普攻和怒气技都用 `action_type=1` 是正确的。**

### 8.3 技能演出（"其他角色压暗"）：受击者必须带 `key∈{1,2,3,10}`

**证据**（3942668）：

```js
if(this.m_status==AiConst.ERoundAiStatus.move){for(;;){if(!l||!n)break;if(n.skillId){
  var d=FightCtrl.gInst().getSkillType(n.skillId);if(d==FightConst.ESkillType.anger){
    var c={},u=l.getFightAttri("stand");c[u]=!0;
    if(this.m_hitActorGroup.length>0)for(var m=0;m<this.m_hitActorGroup.length;m++){var g=this.m_hitActorGroup[m];
      if(g){var f=n.enemyAttrGroup[m];if(!f||0==f.length)continue;
        for(var y=!1,v=0;v<f.length;v++){var _=f[v],C=_.key;if(1==C||10==C||2==C||3==C){y=!0;break}}
        if(y){var b=g.getFightAttri("stand");c[b]=!1}}}
    else if(this.m_friendActorGroup.length>0)for(var m=0;m<this.m_friendActorGroup.length;m++){var I=this.m_friendActorGroup[m];
      if(I){var S=I.getFightAttri("stand");c[S]=!1}}
    EntityMgr.gInst().setIsSkillShow(!0,c)}} ... }}
```

- 只对**怒气技**（`type==2`）触发 `setIsSkillShow(true, map)` → `RoundFightNode.startSkillShow(map)`：把 map 里没点名的角色挪到背景层 + 显示技能演出背景。
- 攻方 `stand` 一定为 `true`；每个受击者只有在其 `change_effs` 里出现 `key∈{1,2,3,10}` 时才会被**点名（stand=false）**。
- 若一个受击者都没有（`m_hitActorGroup` 为空），则把**所有友方**标 `false`（治疗技的效果）。

**对服务端的约束**：治疗/辅助类怒气技如果 `target_change_effs` 为空，受击者不会被压暗 —— 想演出正常就要带 `key=5`（治疗）或 `key=2/3`（伤害）。

### 8.4 走位 / 跳跃 / 震屏 —— 全部由配置驱动，协议无法控制

**证据**（3943700 / 3944547 / 3967375 附近的 `atkActorMove`、`fightShock`）

```js
if(T.atkType==EntityConst.EFightAtkType.middle)return void this.atkActorMove(w,AiConst.ROUND_MID_POS.x,AiConst.ROUND_MID_POS.y);
if(T.atkType==...single||vertical||local){if(D>0){var L=E[D-1],B=i.getHeroById(L,k);if(B)return void this.atkActorMove(w,B.x,B.y)}}
else if(T.atkType==horizontal){ ... var A=B.getFightAttri("pos"),x=AiConst.ROUND_MID_POS.y;A>3&&(x=AiConst.ROUND_SEC_POS_Y), ...}
else if(T.atkType==random&&D>0){var m=CommonUtils.randomArrayIndex(D), ...}
```

```js
var d=FightCtrl.gInst().getSkillType(this.m_frameAttkInfo.skillId);d!=FightConst.ESkillType.anger&&EntityMgr.gInst().fightActorJump(s)
```

```js
e.prototype.fightShock=function(t){0>=t||(this.m_shockTime=t,0==this.m_beginShockTime&&egret.startTick(this.executeShock,this),this.m_beginShockTime=egret.getTimer())}
```

- 走位类型 `EFightAtkType`：`none=0 self=1 middle=2 single=3 horizontal=4 vertical=5 local=6 random=7`，**取自 `skill_data.act_type`**。
  - `single/vertical/local/random` → 走到**最后一个目标**的位置（`E[D-1]`）
  - `horizontal` → 目标 `pos>3` 时停在第二排线
  - `middle` → 走到中间固定点
  - `self` → 原地（`if(0!=T.offset)` 只做偏移）
- **普攻会"跳一下"，怒气技不跳**（`d != anger && fightActorJump`）。
- **没有"暴击镜头"**：全 bundle 战斗中唯一的镜头效果是 `fightShock`（屏幕震动），它由**骨骼 `sho` 帧事件**（`EntityConst.NBoneFrameName.shock="sho"`，`e[0]` = 强度）驱动。**协议发不了震屏**。
- 暴击的视觉就是飘字类型 2（`txt_baoji1` + `fightnum3_fnt`），没有额外镜头。

### 8.5 站位：`pos - 1` 就是站位槽下标（`pos` 必须 1..6）

**证据 1：调用方传的是 `pos - 1`**（`fightPlayerAppear` 4776149 内部）

```js
var C=l.pos;u.updateFightAttri("pos",C); ... var B=C-1;this.m_roundFightNode.addBonesActor(u,B,s),s?this.m_atkActorGroup[C]=u:this.m_defActorGorup[C]=u
```

复活路径同样（`fightActorRevive`，4783099 附近）：

```js
var y=i.pos;h.updateFightAttri("pos",y); ... var w=y-1;return this.m_roundFightNode.addBonesActor(h,w,s),s?this.m_atkActorGroup[y]=h:this.m_defActorGorup[y]=h,h
```

**证据 2：`addBonesActor` 用下标取坐标与 `stand`**（4007553 / 4021651）

```js
e.prototype.addBonesActor=function(t,i,s){if(t){var r,n;s?(r=this.m_selfPosGroup,n=e.SELF_INDEX_GROUP):(r=this.m_enemyPosGroup,n=e.ENEMY_INDEX_GROUP);
  var o=r[i];t.$setX(o.x),t.$setY(o.y),t.updateFightAttri("x",o.x),t.updateFightAttri("y",o.y),this.m_group.addChild(t);
  var a=n[i];this.m_bonesActorGroup[a]=t,t.updateFightAttri("stand",a),this.updateActorZorder()}}
```

```js
e.SELF_INDEX_GROUP=[0,2,4,1,3,5],e.ENEMY_INDEX_GROUP=[6,8,10,7,9,11]
```

**证据 3：位置表只有 6 项，且前 3 项是前排**（4001000）
```js
e.m_tiaoGuoList=[...endlessTrial,kflol], ... for(var i=0;i<NRoundFightNode.MAX_ACTOR_COUNT;i++){
  var s=1-Math.floor(2*i/NRoundFightNode.MAX_ACTOR_COUNT),r=2*i%NRoundFightNode.MAX_ACTOR_COUNT,n=new PosData;
  n.x=-t/2+100+150*s,n.y=90*r-100*s,this.m_selfPosGroup.push(n); ... }        // MAX_ACTOR_COUNT = 6
```

**位置表（`t` = 屏宽）**
| `pos` | `pos-1` | 我方坐标 | 敌方坐标 | 前后排 | 我方 `stand` | 敌方 `stand` |
|---|---|---|---|---|---|---|
| 1 | 0 | `(-t/2+250, -100)` | `(t/2-250, -100)` | **前** | 0 | 6 |
| 2 | 1 | `(-t/2+250, 80)` | `(t/2-250, 80)` | **前** | 2 | 8 |
| 3 | 2 | `(-t/2+250, 260)` | `(t/2-250, 260)` | **前** | 4 | 10 |
| 4 | 3 | `(-t/2+100, 0)` | `(t/2-100, 0)` | **后** | 1 | 7 |
| 5 | 4 | `(-t/2+100, 180)` | `(t/2-100, 180)` | **后** | 3 | 9 |
| 6 | 5 | `(-t/2+100, 360)` | `(t/2-100, 360)` | **后** | 5 | 11 |

**证据 4：`getHeroById` 是按 handler（= `hero_list[].id`）线性查表**（4779490 附近）

```js
e.prototype.getHeroById=function(t,e){if(e==EntityConst.EPlayerType.attack)for(var i in this.m_atkActorGroup){var s=parseInt(i),r=this.m_atkActorGroup[s],n=r.getHandler();if(t==n)return r}
  else if(e==EntityConst.EPlayerType.defend)for(var i in this.m_defActorGorup){ ... }return null}
```

**对服务端的约束**

> 补充易踩点：`FightBonesActor.updateFightAttri`（5044574）里 `else if("pos"==t);` 是**空分支** —— 但 `pos` 在**调用它之前**就已经被用来算下标了（见证据 1），所以别以为"`pos` 没用"。

1. **`pos` 必须落在 1..6**（`uint8` 协议允许更大，但 `pos-1 > 5` → `m_selfPosGroup[pos-1]` 为 `undefined` → `o.x` **抛异常**）。现有实现是安全的。
2. **同一侧 `pos` 不能重复**（两个角色重叠在同一格；`m_atkActorGroup[pos]` 后写覆盖先写 → 其中一个会**从 `getHeroById` 里消失**，被 `target_id` 指向时查不到 → 该帧 `i=none` → **战斗卡住**）。
3. `pos` **可以有洞**（例如只有 1,2,4,5）：每个英雄按自己的 `pos` 定位，不会像"数组下标"那样被压缩。
4. `hero_list` 的**数组顺序不影响站位**（只影响创建顺序与 `hero_stat` 的书写顺序）。
5. 前排 = `pos 1/2/3`、后排 = `pos 4/5/6` —— 与服务端 `pickTargets` 的 `pos<=3` / `pos>=4` 判定**语义一致** ✅。
6. `base_id` 必须能在 `hero_data.heroBase` 查到、且 `getHeroModelRes(base_id, star, skin_id)` 有资源，否则该英雄被 `if(c){...}` **静默跳过**（不出现，但 `hero_stat` 里还在）。

---

## 9. 协议字节层约束

**规则结论**：本包客户端的 14002 schema 与 `protocol/recv.json` **逐字段完全一致**，服务端编码布局正确；但有几处**类型上限**和**多发字段**需要注意；泛游那份 schema 与本版**不兼容**，不能混用。

### 证据：客户端 schema 与 recv.json 的自动比对（`tmp_re/cmp14002.js`）

```
$ node tmp_re/cmp14002.js
client fields: 113   recv.json fields: 113
★ 完全一致

$ node tmp_re/cmp14002.js build/_their_main.js
client fields: 111   recv.json fields: 113
★ 差异 88 处
```

**本版 vs 泛游 的结构差异**

| 位置 | 本版（1.01.92） | 泛游 |
|---|---|---|
| `role_list[].hero_list[]` | `… hp_max, hp_def(int64), sworn, realm, skin_id, wake_lev, soul_id(uint32)` | `… hp_max, sworn, realm, skin_id, wake_lev, soul_count(int32)`（**没有 `hp_def`**） |
| `round_list[].buff_action_list[].buff_play_list[].target_change_effs[].val` | `int64` | `int32` |
| `hero_stat[]` | `… silence_count, is_die, wake_lev` | `… silence_count, is_die, wake_lev, soul_count(int32)` |
| `ga_stat[].change_lev` | 有 | **没有** |
| `ERoundFightType` 30 号 | `siege` | `heroSoul` |

→ **泛游的封包直接喂给本客户端会整体错位**（`hp_def` 缺失会把 `sworn/realm/...` 全部前移）。

### 关键类型上限（服务端必须 self-check）

| 字段 | 类型 | 上限/注意 |
|---|---|---|
| `skill_play_list[].sub_order` | `uint8` | ≤255；一回合子帧不要爆 |
| `skill_play_list[].self_id` / `target_id` | `uint32` | 我们的 hero id 是自增 uint32 ✅；`90000+i` 也在范围内 ✅ |
| `skill_id` | `uint32` | ✅ |
| `self_change_effs[].key` / `target_change_effs[].key` | `uint8` | key ≤255 ✅ |
| `self_change_effs[].val` / `target_change_effs[].val` | **`int64`** | 伤害/治疗值用 int64；不要超过 2^53 |
| `buff_play_list[].target_change_effs[].val` | **`int32`** | **注意比技能帧窄**，且是 `int32` 不是 `int64` |
| `buff_play_list[].auto_id` / `buff_id` | `uint32` | auto_id 必须 >0 且同 `eff_type` 内唯一 |
| `buff_play_list[].stack` | `uint8` | 死字段，发 1 即可 |
| `anger` | `uint8` | 客户端**不 clamp 上限**（`changeAnger` 只 clamp 下界 `0>e&&(e=0)`），>4 会在怒气条右侧出数字角标（5064160：`t>4?(…m_angreLabelEx.$setText(""+t))`） |
| `round` / `max_round` | `uint8` | ≤255；`max_round` 不要 0 |
| `hp` / `hp_max` / `hp_def` | `int64` | `hp_def` = **御甲护盾**，新手期必须 0 |
| `hero_stat[].total_dmg` / `total_heal` | `int64` | 必填 |
| `hero_stat[].add_anger` 等 count | `uint16` | ≤65535 |
| `type` | `int8` | 1..35 |

### 冗余字段（可发但无意义）

`hero_stat[].is_live` / `bleed_count` / `burn_count` —— 客户端协议里**没有**这三个字段，解码器按 schema 顺序逐个读，未定义字段会被直接忽略（不会错位）。
但它们**有价值的信息量为 0**，建议删掉以免误导后来人。

**同一 `round_list` 内 `skill_action_list[].order` 的类型是 `int32`**（可以有负值/大值），但游标从 1 开始 → **只能填正整数**。

---

## 10. 我们当前战报的逐项对照表

对照目标：`server/src/game/services/battle.ts`（1031 行，mtime 2026-10-01 19:08）+ `modules/hangup.ts:212`（`type:1`）。

| # | 规则（本文出处） | 我们发的值 | 判定 |
|---|---|---|---|
| 1 | `order` 每回合从 1 开始（§1） | `let order=0` 在 `while(round<MAX_ROUND)` 内，`++order` | ✅ |
| 2 | **`order` 无缺口**（§1） | `const a = buildAction(..., ++order, ...)` —— **`buildAction` 返回 `null` 时号已经被消耗**（`hasControl`/治疗 0 值/无目标都会返回 null） | ❌ **P0** |
| 3 | `buff_action_list[].order` 与技能共用连续编号空间（§1） | buff 用**与技能相同的 order** | ✅（编号空间对） |
| 4 | `sub_order` 从 1 连续（§2） | `subOrder++`，每条 skill_play 一个目标 | ✅ |
| 5 | 内层 `skill_play_list[].order` 从不被读（§2） | 填 `0` | ✅ |
| 6 | `buff_play_list[].sub_order` 必须与该 order 下的 skill_play **不撞车**（§4.4） | buff 的 `sub_order = i+1`，**与技能 sub_order 1..N 完全重叠** | ❌ **P0：buff 100% 被丢弃** |
| 7 | `buff_play_list[].action_type` = `EBuffExeType`（§4.2） | 填 `2`（= **timeEffect**，不是 add） | ❌ **P0** |
| 8 | buff 帧 `target_change_effs` 支持面（§4.5） | `[]`（对 add 支无害） | ⚠️ |
| 9 | `buff_play_list[].auto_id` 同 eff_type 内唯一（§4.3） | `++autoIdSeq.v` 全局自增 | ✅ |
| 10 | `stack` / `duration` / `duration_left`（§4.1） | 发真实值 | ⚠️ 死字段（无害） |
| 11 | 出手单位必须**存活**（§4.4 卡死条件） | `ourAlive` / `alive(foes)` 过滤 | ✅ |
| 12 | `self_type` 必须是 1 或 2（§4.4） | 恒 `1` | ✅ |
| 13 | `(self_id, self_group)` 必须能查到单位（§4.4） | 用真实 hero id + 正确 group | ✅ |
| 14 | 伤害 `key=2` / 暴击 `key=3`，**负值**（§3.2/§7） | `{key: isCrit?3:2, val: -Math.max(1,applied)}` | ✅ |
| 15 | 伤害**只发一条**总值（§7.1） | 每个目标一条、内含总值 | ✅ |
| 16 | 治疗 `key=5` **正值**（§3.2） | `{key:5, val:+totalHeal}` | ✅ |
| 17 | 群体治疗的表现（§7、§9） | **只把总量挂在 `healTargets[0]`** → 客户端只给第一个目标加血，其余目标血量与服务端不一致 | ⚠️ **P1** |
| 18 | 治疗技 `key=2/3` 无效（§7.3） | 治疗走 `key=5` | ✅ |
| 19 | 怒气增减 `key=4`（§3.2） | `{key:4, val:ANGER_PER_ACTION}` | ✅ |
| 20 | 怒气清零 `key=12` 绝对值（§3.2） | `{key:12, val:0}` | ✅（无飘字，符合"放完大招清零"） |
| 21 | 怒气上限 4；>4 会出数字角标（§9） | `MAX_ANGER=4`，服务端自己 clamp | ✅ |
| 22 | **被打加怒必须用 `key=4` 下发到被打者**（§3.2） | `target.anger += ANGER_ON_HIT` 只改服务端数值，**没有发 eff** → 客户端怒气条与服务端不一致 | ⚠️ **P1** |
| 23 | `self_change_effs` 只挂第一个子帧（§2） | `subOrder === 1 ? selfEffs : []` | ✅ |
| 24 | `hero_stat.total_dmg / total_heal` 真实且必填（§5） | `dealt` / `healed` 真实累计 | ✅ |
| 25 | `hero_stat` 每侧 ≤6（§5） | 双方全量 + **补到 8 条**（`base_id:0`） | ⚠️ **P2**：补位条全被跳过，纯冗余 |
| 26 | `hero_stat` 不要发 `is_live/bleed_count/burn_count`（§5/§9） | 发了 3 个客户端不存在的字段 | ⚠️ **P2** |
| 27 | `hero_stat.palsy_count/stun_count/silence_count`（§5） | 恒 `0` → 面板不显示控制次数 | ❌ **P2** |
| 28 | `hero_stat.dec_anger`（§5） | 恒 `0` | ❌ **P2** |
| 29 | `hero_stat.add_anger`（§5） | 只统计"自己出手 +2"，**没算被打加怒** | ⚠️ **P2** |
| 30 | `hero_stat.is_die`（§5） | 用终局 `hp` 判定 | ✅ |
| 31 | `hero_stat.base_id` 必须能查到武将（§5） | 我方真实 base_id；补位条 `0`（被跳过，无害） | ✅ |
| 32 | `record_type`（§6.1） | 恒 `1` → 跳过按钮图标变"退出"、任意等级可跳、`getIsRecord()=true` | ❌ **P1：hangup 实时战应发 0** |
| 33 | `type`（§6.3） | `1`（hangup），与 `S14102 → R14102` 链路匹配 | ✅ |
| 34 | `result`（§6.2） | `1` / `0` | ✅ |
| 35 | `round` / `max_round`（§6.2） | `round=1..N`，`max_round=20` | ✅（`max_round` 只是显示分母） |
| 36 | `is_skip`（§6.2） | 恒 `0`；`S14102` 无字段 → 客户端也不会带 | ✅ |
| 37 | `round_list` 顺序 = 播放顺序（§6.2） | 按 `round` 升序 push | ✅ |
| 38 | `role_list[].group`（§8.5） | 我方 `1`、敌方 `2` | ✅ |
| 39 | `hero_list` 数组顺序（§8.5） | `.sort((a,b)=>a.pos-b.pos)` | ✅（不必要但无害；站位看 `pos`） |
| 40 | **同侧 `pos` 唯一且 ∈1..6**（§8.5） | 我方取 `save.pos` 的 key（1..6 ✅）；敌方 `i+1`（1..5 ✅）。**但 `save.pos` 是否保证同侧不重复、不越界需要校验** | ⚠️ **P1：建议加断言** |
| 41 | `hp_def` = 御甲，新手期必须 0（§3.4） | 恒 `0` | ✅ |
| 42 | `base_id` + `star` 必须能取到模型（§8.5） | 用 `heroBase` 真实 id；`star` 取存档 | ✅ |
| 43 | 敌方 `role_list[].name` 显示在右上角（§6） | `'敌军'` | ⚠️ **P2** |
| 44 | `skill_id` 必须在 `skill_data`（§8.2） | `heroBase.normal_skill/anger_skill`，200/200 存在 | ✅ |
| 45 | 怒气技大字靠 `skill_data.type==2`（§8.2） | 用真实 `anger_skill` | ✅ |
| 46 | 受击者要带 `key∈{1,2,3,10}` 才会被技能演出点名（§8.3） | 伤害 `key=2/3`、治疗 `key=5` → **治疗技的受击者不会被点名** | ⚠️ **P2** |
| 47 | 单条 eff 别超过 int64 / buff val int32（§9） | 数值都在范围内 | ✅ |
| 48 | 客户端/服务端协议表一致性（§9） | `recv.json` 与客户端 113 字段完全一致 | ✅ |
| 49 | 敌方人数 ≤6（§8.5） | `count=5` 默认 | ✅ |
| 50 | `scene_id` 必须是 `fight_scene_data` 里的 id（§0/§6） | `chapter.scene`（未验证 fallback） | ⚠️ 待核 |

**合计**：✅ 33 项 / ❌ 6 项 / ⚠️ 11 项。

> 一条无害的好消息：如果某回合 `skill_action_list` 和 `buff_action_list` **都是空数组**（例如全员被控），客户端游标 (1,1) 匹配不到任何东西 → `t` 仍为 `true` → **直接进入下一回合**，不会卡死（只是这一回合"闪一下"）。所以"整回合跳过"是安全的。
>
> 反过来，**回合中途出现 order 缺口**才危险：它会让**后面的动作静默消失**（见第 2 项 ❌）。

---

## 11. 按优先级排序的修复清单

### P0 —— 会导致"整段战报播不出来 / buff 全废"，必须改

1. **`order` 不能在 `buildAction` 返回 `null` 时被消耗**（§1）
   现状 `const a = buildAction(..., ++order, ...)`：一旦某个单位这回合不出手，`order` 出现缺口 → 客户端游标走到缺口处**直接结束本回合**，后面的动作全部丢失。
   **改法**：先算出 action，成功后再自增；或把 `order` 从参数里去掉、由调用方在 push 成功后赋值。
   校验：每回合 `skill_action_list.map(o=>o.order)` 必须严格等于 `1..N`。

2. **`buff_action_list` 必须与 skill_play 错开 `(order, sub_order)`**（§4.4）
   现状 buff 的 `order` 与技能相同、`sub_order` 也从 1 开始 → `executeOneFrame(e≠null, H)` 走技能分支，**buff 被静默丢弃**（不加状态、不画特效、不飘字）。
   **改法（二选一）**：
   - A（推荐）：每个 buff 动作**独占一个新 order**（插在技能动作之后，保持 `order` 连续）；
   - B：挂在技能的**下一个 sub_order**（例如技能占 sub 1..2，buff 占 sub 3）。
   校验：不存在任何 `(order, sub_order)` 同时出现在两个 list 里。

3. **`buff_play_list[].action_type` 改成 `1`（`EBuffExeType.add`）**（§4.2）
   现状填 `2` = `timeEffect`：客户端会走"持续结算"分支 —— 对 `eff_type∈{2,8}`（中毒/燃烧）会**立刻扣一次血**，其它 eff_type 什么都不做，并且**永远不会调用 `addBuff`**，于是 `isBuffExist(eff_type)` 恒为假（客户端自己的 buff 状态完全没建立）。
   配套：`clear` 用 `0`，DOT/持续治疗用 `2`，施加失败用 `3`。
   另外：`caster_id`/`caster_group` 只有在 `buffData[buff_id].caster_eff != 0` 时才被消费（在施法者身上飘 19/20），填错不会报错但飘字会落错人。

### P1 —— 会造成"服务端与客户端表现/流程不一致"

4. **`record_type` 改 `0`**（§6.1）
   `type=1`（hangup）实时战斗下：
   - `record_type>0` → `setPassBtnT` 把跳过按钮的图标换成 **`zz_icon_tuichu`（退出）**（因为 `m_tiaoGuoList` 只含 `endlessTrial/kflol`）；
   - `getIsRecord()=true` → `getIsJump()` 短路返回 true → **任何等级都能跳过战斗**（官方是 30 级或首充）；
   - `>0` 还让 `record_type==4` 在战后触发 `RgManCtrl.remainStage2(4) → playRecord()`（录像重播）。
   发 `0` 即恢复官方行为（<6 级不显示跳过按钮，≥30 级或首充才能跳）。

5. **校验同侧 `pos` 唯一且 ∈ 1..6**（§8.5）
   站位槽 = `pos - 1`：`pos>6` → `m_selfPosGroup[pos-1]` 为 undefined → `o.x` **抛异常**；同侧 `pos` 重复 → `m_atkActorGroup[pos]` 被后写覆盖 → **其中一个英雄从 `getHeroById` 里消失**，被 `target_id` 指向时那一帧 `i=none` → **整场卡死**。
   `save.pos` 是玩家数据，可能被改包/异常值污染，建议在 `ourUnits` 里做一次 `pos` 归一化（去重 + 裁剪到 1..6），不要直接信任。

6. **群体治疗要拆成多个子帧**（§7 / §9）
   现状把总量合并挂在 `healTargets[0]` 上：客户端**只给第一个目标加血**，其余目标血量与服务端不一致（下次被指向时客户端血条会"跳"）。
   **改法**：每个治疗目标一条 `skill_play`（`sub_order` 1..N，`target_group = selfGroup`，各自的 `key=5` 正值）；`self_change_effs` 仍只挂第一个子帧。

7. **被打加怒要用 `key=4` 下发**（§3.2）
   现在 `target.anger += ANGER_ON_HIT` 只改服务端数字，客户端的怒气条（`updateAngerView`）完全靠 `change_effs` 驱动。
   **改法**：在打到目标的那个子帧上，为**被打者**追加一条 eff（目标侧 `target_change_effs` 里加 `{key:4, val:+2}`；注意 `key=4` 在 `target_change_effs` 里同样会被消费 —— 敌方组分支有 `4==ue`）。

### P2 —— 打磨（结算面板 / 演出细节）

8. `hero_stat`：**删掉 `is_live`/`bleed_count`/`burn_count`**（客户端无这三个字段）、**删掉补到 8 条的循环**（每侧上限 6，超出的条目被静默跳过）。
9. `hero_stat`：真实统计 `palsy_count` / `stun_count` / `silence_count`（控制类 `eff_type∈{1,5,6,23,26}` 的**施加次数**）、`dec_anger`（减怒总量）、`add_anger`（把被打加怒也算进去），否则结算面板永远不显示这几行。
10. 敌方 `role_list[].name` 用真实对手名（如"第 N 关守将"），别用 `'敌军'` —— 它会显示在战斗界面右上角。
11. 治疗/辅助怒气技给受击者带一个 `key∈{1,2,3,10}` 或 `key=5`，让 `startSkillShow` 的"技能演出"能点名到目标（§8.3）。
12. `key=42`（御甲）目前完全没用；等神兵系统上线时，**护盾值是绝对值语义**（`updateFightAttri("yujia", val)`），且 `skillCutHp` 会先扣盾再扣血 —— 服务端结算必须同步扣盾，否则客户端会比服务端"多一层血"。
13. `max_round` 建议发"本场实际的最大可能回合数"而不是恒定 20（客户端只当显示分母）。
14. 确认 `scene_id = chapter.scene` 在 `fight_scene_data` 里存在；不存在时 `getFightSceneEftDataGroup` 返回空 → 战斗背景特效缺失（不卡死）。

### 另需修正的既有文档结论（`docs/reverse/battle-record.md`）

| 旧结论 | 实测结论 |
|---|---|
| §2「`sub_order` 跳号 = 后续子帧**永久跳过**」 | 是"**该 order 剩余子帧丢弃**，然后进入下一个 order" |
| §2「`buff_action_list` 若某帧只有 buff 没有 skill_play → `aiTick` 直接 break → **永久卡死**」 | **错误**。`executeOneFrame(null,H)` 会 `i=buf`，处理完 → `waitFinish` → 100 ms → 继续。buff-only 帧是安全的 |
| §5「HP 用 `key=5`，`key=1` 没有应用分支」 | `key=5` 可用于 hp 增减（负值走 `skillCutHp(-Ie,false)`，**血条瞬变**）；`key=1`=**闪避**（只出文字飘字 6）；**推荐仍是 `key=2/3`**（分段掉血 + 计入"总伤害"） |
| §8「结算面板固定 8 格，数组短了会抛 `.length`」 | `FightCountUiSkin` 每侧 **6** 格；`FightCountItem.setView/updateData` 都有 null 保护 → 多/少都不会崩 |
| §9「`hero_stat` 面板显示 `total_dmg`」 | 显示的是 **`total_dmg + total_heal`**，进度条 = 该值 / 全场最大 |
| §8「总伤害是服务端字段」 | 不是。战斗内的「总伤害 0」标签是**客户端自己累加**的（`setAllFloatVisible`），只在 `atk`/`treat` 帧路径里由 `Σ abs(U)` 累加；恒 0 说明伤害没走 `key=2/3` 的 `atk` 路径（或出手单位动画没有 `atk` 事件） |

---

## 附录 A：偏移索引（本文所有引用点）

| 偏移 | 内容 |
|---|---|
| 4192190 | 客户端 14002 协议表 |
| 448947 | `EntityMgr.recvFightFrame` |
| 451739 | `EntityMgr.executeShowRoundFight`（含 record_type/is_skip 分支、452598 `enterRoundFight` 调用） |
| 448180 / 448201 / 448329 | `getIsFightSuccess` / `getIsRecord` / `getIsJump` |
| 453150 | `showFightSuccess` |
| 429346 / 430774 | hangup 战后分支 / `remainStage2(record_type)` |
| 4764689 | `EntityMgr.enterRoundFight`（`m_maxRoundCount = max_round`） |
| 4768329 / 4768519 | `executeRemainRounds` 起点 / 游标 = (1,1) + `第 N/M 回合` |
| 4769066 / 4769418 | `executeRemainFrames` 起点 / 技能扫描（**倒序** `l=a;l>=0;l--`） |
| 4772988 | `executeRemainFrames` 的 buff 扫描 |
| 4773478 | 三条出口分支（回合结束 / 下一子帧 / 下一 order） |
| 4775638 / 4776928 / 4777400 | `EntityMgr.fightPlayerAppear` / `updateFightAttri("yujia", l.hp_def)` / `pos-1 → addBonesActor` |
| 4788080 / 4788681 | `resetFrameInfo`（清空 attrGroup / buffGroup） |
| 3939833 | `RoundFightAiMgr.executeOneFrame`（`if(t){…}else if(e){…i=buf}`） |
| 3942294 | `RoundFightAiMgr.aiTick`（`if(m_status==none) break;`） |
| 3942668 | `move` 状态（怒气技 `setIsSkillShow`，受击者点名条件 `key∈{1,2,3,10}`） |
| 3943369 / 3946281 | `setIsSkillShow` 调用点 |
| 3943700 / 3944547 | 走位（`EFightAtkType`）/ 状态跳转 |
| 3944600 | `showSkiName`（怒气技大字 `assets/unpack/skillname/<id>skill.png`） |
| 3942241 | `finishShowSkillName` |
| 3949731 | `atk` 状态里的 `key=29` → 飘字 36 |
| 3952025 / 3952402 | `attrChangeBack` 入口 / **自身组 key 派发** |
| 3955227 | **友方组** key 派发 |
| 3956760 | **敌方组** key 派发 |
| 3959491 | `buf` 状态入口（含 `clear` 支） |
| 3960929 | buff `add` 支（eff_type → 飘字） |
| 3962737 | buff `add` 支用 `caster_id/caster_group` 在施法者身上飘 19/20 |
| 3963029 | buff `add` 支的 `tagAttrGroup` 处理 |
| 3963408 | buff `timeEffect` 支 |
| 3965052 | buff `addFail` 支 |
| 3965400 / 3967375 | `waitFinish` 状态（100 ms 推进）/ `getIsFrameFinish=()=>true` |
| 3967052 | `resetMgr` |
| 3972207 | `executeFrameFloat`（帧事件总派发） |
| 3972622 | `atkHurt` 分支（`if(f>count)return`） |
| 3973043 | `atk` 帧的 key 过滤（`if(4!=A)if(1!=A)if(10!=A){…}`） |
| 3973140 | **伤害分摊公式** + 6 个伤害 key 的飘字/扣血（`0/2/24/35/47/50`） |
| 3975418 | `n.showAllFloat(b,C)`（总伤害/总治疗累计） |
| 3976106 | `treat` 分支（治疗帧，`addCurHp` + 飘字 1/3） |
| 3976400 | `treat` 分支内的分摊循环（**正序** `le=0..p.length`，与 `atk` 分支的倒序不同） |
| 3979104 | `executeAppointEffect` |
| 4001000 / 4007553 / 4021651 | `m_selfPosGroup`/`m_enemyPosGroup` / `addBonesActor` / `SELF_INDEX_GROUP` |
| 4010046 / 4010478 | `setPassBtnT` / `setAllFloatVisible`（总伤害标签） |
| 4019183 | `RoundFightNode.loadSkillNameFinish` |
| 427937 | `FightCtrl.getSkillFrameInfo`（`frame_count/frame_type/frame_param`） |
| 428326 / 428436 | `FightCtrl.getBuffEffectDatas` / `getBuffName` |
| 3274975 / 3276147 | `ERoundFightType` / `EFrameType`(almost=1,maxLast=2) |
| 3279506 | `Model.getBuffEffectDatas/getBuffActType/getBuffName`（配置查询） |
| 3317594 | `FightCountItem.updateData`（144 px 血条 / `hurtLabel`） |
| 3871709 | `AiConst.ERoundAiStatus` |
| 445088 | `EntityMgr.showFightCountUi`（**hero_stat 主循环**） |
| 4725572 / 4725815 / 4726168 / 4726689 / 4727320 / 4727507 | `EPlayerType` / `EFightAtkType` / `EBuffExeType` / `ERoundAtkType` / `ERoundObjType` / `NBoneFrameName` |
| 4832836 / 4831250 / 4828804 | `showFloatByFrame` / `CNumNameGroup` / `CWordNameGroup` |
| 5044574 | `FightBonesActor.updateFightAttri`（`anger`→`updateAngerView`、`yujia`→盾条；`pos` 分支为空，站位在**调用前**用 `pos-1` 算好） |
| 5046809 / 5048143 | `addBuff/removeBuff/isBuffExist` / `skillCutHp`（御甲优先扣除） |
| 5060174 | `FightBonesActor.executeSkillEvent`（骨骼帧事件 → 回调） |
| 5060821 / 5064160 / 5064662 | `updateHpView` / `updateAngerView`（4 格）/ `loadSkillNameFinish`（失败也回调） |
| 644929 | `HangupCtrl.comfirmChanllage`（发 `S14102`） |
| 1061192 | `RgManCtrl.remainStage/remainStage2`（record_type 4/16/17/18/19） |

## 附录 B：泛游（`build/_their_main.js`）交叉验证结论

| 项 | 本版（1.01.92） | 泛游 | 结论 |
|---|---|---|---|
| `executeRemainFrames` 游标逻辑 | 4769066 | 5200380 | **逐字符同构**（游标 1/1、`order` 匹配、**倒序**扫 skill_play、buff 扫描）→ §1/§2 规则在旧版同样成立 |
| `executeOneFrame` 的 `if(t)…else if(e)…i=buf` | 3939833 | 4048612 | **同构** → §4.4「buff 与技能同槽会被丢弃」在旧版同样成立 |
| `atkHurt` 分摊公式 | 3973140 | 4083779（`EFightAttrType.hp/crit/taoHp/shareHp/linkHt/ftkill`） | **完全一致**（旧版用枚举名，本版内联数字）→ 交叉验证通过 |
| `change_effs` key 语义 | 内联数字 | **`EntityConst.EFightAttrType` 枚举（1..41 有名）** | 本版 key 42..53 是**新增**，泛游无对应名 |
| 飘字类型语义 | 内联数字 | **`NFightFloatConst.EAttrType` 枚举（0..50 有名）** + `CWordNameGroup`/`CNumNameGroup` | 用旧版命名反推本版数字，逐一吻合 |
| buff `eff_type` 语义 | 内联数字 | **`FightConst.EBuffActType` 枚举** | 用旧版命名反推本版数字，吻合（26 = confuse） |
| `EBuffExeType` | 4726168 | 4209837 | **完全一致**（clear=0/add=1/timeEffect=2/addFail=3） |
| `EFrameType` | almost=1 / maxLast=2 | 同 | 一致 |
| 14002 协议 schema | 与 `recv.json` **113 字段完全一致** | 111 字段，**88 处差异**（hero_list 缺 `hp_def`、多 `soul_count`；buff val `int32`；`ga_stat` 缺 `change_lev`） | **不兼容**，泛游封包不能直接给本客户端 |
| `ERoundFightType` | 30=siege | 30=heroSoul | 枚举尾部不同（本版把 30 改成了 `siege`） |
| `getIsFrameFinish` | 恒 `true`（3967375） | 同（`t.prototype.getIsFrameFinish=function(){return!0}`） | 一致 |
| 技能名大字 | 只看 `skill_data.type==2` | 同 | 一致 |
| 连击提示 | **无** | **无** | 两版都没有"连击"文字 |
| buff 图标栏 / 层数 / 倒计时 | **无**（`getBuffName` 死代码；`stack/duration/duration_left` 死字段） | **无** | 一致 |

**一句话**：引擎的**播放规则**（游标、分摊、key 语义、buff 执行路径）两版完全一致，可以放心用泛游的枚举名来读本版的内联数字；但**协议字节布局**两版不同，必须以本版 bundle 的 14002 表（= `protocol/recv.json`）为准。
