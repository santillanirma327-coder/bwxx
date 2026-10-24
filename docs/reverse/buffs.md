# 增益（Buff）系统 —— 从配置挖到战斗落地

> 数据源：**`skill_buff_data.buffData`（518 条 / 34 种 `eff_type`）** —— 我们本地就有，
> 客户端用 `FightModel.getBuffData(id)` 读它（`skill_buff_data_json`）。

## 1. eff_type 分类（决定战斗里怎么处理）

| eff_type | 含义 | 条数 | 服务端处理 |
|---|---|---|---|
| **11** | 属性加成（暴击/攻击等，可叠加） | **320** | 属性类，需接入属性汇总 |
| 16 / 17 | 增伤 / 增伤+减伤 | 46+3 | 伤害公式乘区 |
| **2 / 8** | **DOT（中毒 / 灼烧）** | 8+2 | ✅ 每回合按施法者攻击百分比掉血 |
| **4** | 持续加血 | 23 | ✅ 每回合回血 |
| 3 / 10 / 19 / 25 | 护盾（减伤 / 吸收伤害） | 23+1+19+4 | 待做（吸收盾） |
| **1 / 5 / 6 / 23 / 26** | **控制（眩晕/麻痹/沉默/放逐/混乱）** | 各 1 | ✅ 目标跳过出手 |
| 7 / 13 / 15 | 无敌 | 5+2+2 | 待做 |
| 21 / 22 | 受伤增加 / 攻击力增加 | 12+6 | 属性类 |
| 14 / 18 / 20 / 28 | 免控 / 抵抗控制 | 2+1+1+1 | 待做 |
| 其他 | 特殊机制（链接符/女娲标记/隐身/疲劳…） | 剩余 | 待做 |

配置样例：

```json
"101": { "name": "晕",       "eft_group": "1010004", "eff_type": 1,  "caster_eff": 0, "desc": "眩晕1回合" }
"102": { "name": "中毒",     "eff_type": 2, "desc": "中毒，每回合掉100%攻击气血，2回合" }
"103": { "name": "伤害降低护盾", "eff_type": 3, "desc": "伤害降低20%护盾1回合" }
```

## 2. 服务端实现（`services/battle.ts`）

1. **技能 → 增益的映射**：`findBuffByDesc(ctx, desc)` 用 `skill_data.desc` 里的关键词
   （眩晕/麻痹/沉默/中毒/燃烧/护盾/无敌/放逐/混乱）匹配 `buffData` 的 `eff_type`，
   结果存进 `SkillInfo.buffId`。
2. **施加**：命中后给目标挂 `buffs.set(buffId, {left, src})`，
   持续回合数从 `desc` 里的「N回合」解析。
3. **控制**：`buildAction` 开头检查 `buffs` 里有没有控制类，有就 **`return null`（跳过这一手）**。
4. **DOT / 持续治疗**：每个回合开始时遍历所有单位的 `buffs`，按施法者攻击的百分比结算，
   然后 `left--`，归零移除；死亡单位清空 buff。
5. **统计归属**：DOT 伤害记给施法者（`src.dealt`），持续治疗记 `src.healed`。

## 3. 实测

```
=== 祝融（控制：30%眩晕）(204020)
  我方/敌方单位 buffs 字段: ✅ Map
  战报: 胜 9 回合，动作数 31
=== 吕蒙（燃烧）(305090)
  战报: 胜 9 回合
=== 荀彧（纯治疗）(105050)
  战报: 胜 20 回合（奶妈撑满 20 回合）
```

`battleBalance` 真实存档 30~33 关 100%（改动前后一致，没有打破平衡）。
`heroBattleSweep` 100/100 武将正常出手。

## 4. ✅ `buff_action_list`（客户端表现）已实现

战报里现在会下发增益动作，客户端据此画 buff 图标/特效。结构（与 `skill_action_list` 平行）：

```
round_list[].buff_action_list[] = {
  order,                       // ★ 与 skill_action_list **共用同一编号空间**
  buff_play_list[] = {
    order: 0, sub_order,       // sub_order 从 1 连续
    action_type: 2,            // ERoundAtkType.addAtk（1=attack 0=none 3=addSkill）
    auto_id,                   // 增益实例 id（自增）
    buff_id, stack, duration, duration_left,
    caster_id, caster_group,   // 施加者
    target_id, target_group,   // 承受者
    target_change_effs: [],
  }
}
```

实测（祝融 204020 打第 30 关）：

```
第 2 回合: 技能动作 4 个（order 1,3,4,6）
  buff order=1(与技能动作同 order ✅) sub=1 action_type=2 buff=101(晕) duration=1 caster=1→target=90000
  buff order=1(与技能动作同 order ✅) sub=2 action_type=2 buff=101(晕) duration=1 caster=1→target=90003
第 3 回合:
  buff order=4(与技能动作同 order ✅) sub=1 action_type=2 buff=501(麻痹) caster=90004→target=1   ← 敌方也会挂
```

> 注意技能 order 会出现 `1,3,4,6` 这样的**跳号** —— 那是被控单位跳过出手导致服务端不生成动作，
> 属于正常（`order` 只要求单调递增，不要求连续）。

## 4.1 ★ 踩坑：`buffData` 每行**没有 `id` 字段**

```ts
// 错：records() 拿表行，行里没有 id → Number(undefined) = NaN
const rows = data.records('skill_buff_data', 'buffData');
const hit = rows.find(r => Number(r.eff_type) === effType);
return Number(hit.id);          // → NaN → 增益永远挂不上
// 对：从 sheet() 的 **key** 取 id
const sheet = data.sheet('skill_buff_data', 'buffData');
for (const [idStr, row] of Object.entries(sheet)) {
  if (Number(row?.eff_type) === effType) return Number(idStr);
}
```

`buffData` 的字段只有 `name / eft_group / eff_type / caster_eff / desc`，**id 就是 JSON 的 key**。

## 4.2 ✅ 护盾 / 减伤 / 无敌已实现（56 条配置）

★ 配置里是**三种不同机制**，一开始我把它们混成一种，实测后纠正：

| `eff_type` | 真实机制 | 例子 | 服务端处理 |
|---|---|---|---|
| **3** | **伤害降低 N%**（不是护盾！） | `伤害降低20%护盾1回合` | 伤害公式乘 `(1 - N%)`，上限 90% |
| **10 / 19 / 25** | **吸收伤害护盾** | `吸收伤害护盾（6%生命上限）` | 累加到 `unit.shield`，先扣盾再扣血 |
| **7 / 13 / 15** | **无敌** | `无敌1回合` | 置 `unit.invincible`，伤害归 0 |

- 护盾量：`eff_type 19` 按 `目标生命上限 × N%`；10/25 未标百分比时按 `施法者攻击 × 50%`
- 到期自动撤销：`invincible=false` / `shield=0`（在回合开始的 buff 递减里处理）

**注意**：配置里**没有任何技能的 desc 提到「无敌」**（11 个技能提到「护盾」），
所以无敌路径目前是配置驱动的兜底，等有对应技能时自然生效。

## 5. 还没做

1. **护盾 / 无敌**：吸收伤害、免疫（`eff_type` 3/10/19/25/7/13/15，共 56 条）
2. **属性类 buff**（`eff_type` 11/16/17/21/22，占 **387 条**）：接入伤害公式乘区，
   让「暴击概率+20%」「增伤10%」这类真正生效
3. **免控 / 抵抗控制**（14/18/20/28）
4. **buff 层数（stack）**：现在恒为 1，可叠加的 buff（`eff_type 11` 的 320 条）需要累加
5. **`buffData.eft_group` → 特效**：客户端用 `eft_group` 找 `effect_data` 播放 buff 特效，
   需要核对 `eft_group` 的值是否有效

