# ★★ 战斗播放引擎规格 —— P0 修复记录

> 完整规格见 `docs/reverse/battle-playback-spec.md`（子代理逆向产出，1292 行）。
> 这里只记录**已落地的 P0 修复**，每条都有明确证据。

## P0-1 `buff_action_list` 之前被客户端**完全丢弃**

**证据**：`RoundFightAiMgr.executeOneFrame(t, e)`（偏移 3939833）顶层是

```js
executeOneFrame = function (t, e) {          // t = 技能帧组, e = buff 帧组
  if (t) { ...技能路径... }
  else if (e) { i = AiConst.ERoundAiStatus.buf }   // 只有这一支会消费 buff
  else i = waitFinish;
}
```

同一个 `(order, sub_order)` 上只要**有技能帧**，`t` 非空 → 走技能分支 →
buff 帧组被赋值后随即清空（`resetMgr` 3967052 / `resetFrameInfo` 4788681）。
全 bundle 只有 4 处引用 `m_frameBuffInfoGroup`，**只有 `buf` 状态消费它**。

**我原来的实现**：buff 用**与技能相同的 order**、`sub_order` 从 1 开始 → 完全重叠 → **每条 buff 都被丢弃**。

**修复**：每个 buff 动作**独占一个新 order**（插在技能动作之后，保持连续）。
校验不变量：不存在任何 `(order, sub_order)` 同时出现在两张表里。

## P0-2 `action_type` 用错了枚举（2 → 1）

- `skill_play_list[].action_type` = **`ERoundAtkType`**：`none=0 / attack=1 / addAtk=2 / addSkill=3`
- `buff_play_list[].action_type` = **`EBuffExeType`**（偏移 4726168）：**`clear=0 / add=1 / timeEffect=2 / addFail=3`**

**同名但语义完全不同**！我原来填 2（以为 `addAtk`），实际是 `timeEffect`：
对中毒/燃烧会**立刻扣一次血**，其它类型什么都不做，而且**永远不会调用 `addBuff`**
→ 客户端 buff 状态建立不起来（`isBuffExist()` 恒为假）。

**修复**：加 buff 用 **1**；清除用 0。

## P0-3 `order` 缺口会让整回合后半段动作**静默消失**

```js
// 错：++order 作为实参，buildAction 返回 null 时号也被消耗
const a = buildAction(..., ++order, ...);
if (a) actions.push(a);
// 对：成功后再自增
const a = buildAction(..., order + 1, ...);
if (a) { order++; actions.push(a); }
```

`buildAction` 返回 null 的情况：眩晕跳过、治疗量为 0、没有目标。
缺口让客户端游标越过后 `m_curRoundIndex++` → **本回合提前结束**（不是跳过该动作）。
校验不变量：每回合 `order` 必须严格 `1..N`。

## P1 `record_type` 从 1 改成 0

- `record_type > 0` → `setPassBtnT`（4010046）把跳过按钮换成 **`zz_icon_tuichu`（退出图标）**，
  且 `getIsRecord()=true` 让 `getIsJump()` 短路返回 true → **任何等级都能跳过战斗**（官方要求 30 级或首充）
- `record_type == 4` 还会触发 `RgManCtrl.remainStage2(4) → playRecord()`（录像重播）

## P0-4 `pos` 必须唯一且 ∈1..6（否则**整场卡死**）

客户端站位由 `pos - 1` 直接当下标（偏移 4777400）：

- `pos-1 > 5` → `m_selfPosGroup[pos-1]` 为 undefined → 读 `o.x` 抛异常
- **同侧 `pos` 重复** → `m_atkActorGroup[pos]` 后写覆盖 → 另一个武将从 `getHeroById` 查不到
  → 那一帧 `i = none` → **之后没人再调 `executeRemainFrames`，整场卡死**

存档里的站位是玩家/客户端写的，可能越界或重复，所以两边都强制规整：

- 我方：逐个占位，越界/重复就找下一个空位；6 个满了就忽略多出来的
- 敌方：数量上限从「>=1」改成 **`min(count, 6)`**

## 已修正的旧结论

- **`hero_stat` 不需要补到 8 条**：`FightCountUiSkin` 每侧只有 `leftCount1..6`/`rightCount1..6`，
  且 `FightCountItem.setView/updateData` 有 null 保护。补位条（`base_id:0`）会被
  `getHeroBaseByBaseId` 判空跳过 → 纯冗余。协议里也**没有** `is_live`/`bleed_count`/`burn_count`。
- **「总伤害 0」的根因确认是 `key=5`**：`key=5` 只在属性结算路径消费，
  `atk` 帧事件路径不认识它，所以动画照播、飘字照出，但累计器恒为 0 → `showAllFloat(true, 0)`。
  改用 `key=2/3` 后正常（我们已改）。

## 验证

```
orderInvariantTest:
  祝融(204020): 胜 9回合  buff动作 10 个  ✅ 校验通过
  吕蒙(305090): 胜 6回合  buff动作 10 个  ✅ 校验通过
  小乔(305050): 胜 9回合  buff动作 11 个  ✅ 校验通过
  荀彧(105050): 胜 20回合  buff动作  9 个  ✅ 校验通过
  合计: buff 动作 40 个，违规 0 处

battleBalance   真实存档 30~36 关 100%
heroBattleSweep 100/100 武将正常出手，0 抛错
```
