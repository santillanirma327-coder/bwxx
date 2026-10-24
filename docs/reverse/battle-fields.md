# 战报（14002）字段消费对照表

> 生成方式：`node tools/battle_field_audit.js`
> 逐字段去客户端 bundle 里找读取点，判断"服务端有没有发 / 客户端有没有用"。

## 0. ★ 官方录屏逐帧分析（用户提供，2026-10-01 17:23 那份）

从泛游线上客户端录的战斗（36.9 秒，第 1/20 回合主要过程）：

| 观察点 | 官方表现 | 我们的实现 |
|---|---|---|
| **底部计数器** | 输出出手时显示「**总伤害: N**」，**奶妈出手时显示「总治疗: N」**（绿色） | ❌ 只有伤害，没有治疗计数器 → 已修（治疗合计下发） |
| 治疗表现 | 飘字在上方（例如 `+93186`），被奶的队友身上有光效；总治疗在底部结算 | 治疗用 `key=5` 正数（绿字）✅ |
| 伤害飘字 | 与动作帧同步、分段出现 | 已改用 `key=2`（按骨骼帧分摊） |
| 怒气 | 怒气用小数字 + 火焰图标（`8` / `16`）+ 第 2 回合起显示 `7`、`6` 递减 | 我们 4 格 ✅（**但官方这里显示的是"怒气值数字"而非 4 格**，见下） |
| 阵型 | 双方各 6 人，站位 2 列 × 3 排 | 一致 |
| 回合 | 顶部「第 1/20 回合」 | 一致 |

### ⚠️ 两个需要你确认的差异

1. **怒气的显示形态**：视频里是**火焰图标 + 数字**（`8`、`16`、`7`、`6`…），
   而不是 4 个格子。客户端 `updateAngerView` 里确实是 4 格 + `>4` 时显示数字，
   所以官方数值很可能远超 4（例如上限 16）。
   你之前给的规则（"一动回 2 点、80 级突破开局满怒、未突破初始 2 格"）
   如果配的是**数字制**（上限可能是 16 或 100），那我的 `MAX_ANGER = 4` 就偏小了。
   **请确认：怒气满是多少点？**（看视频里大招前那一格数字）
2. **「总伤害/总治疗」的取数**：文字是图片字体（`ui/number/mainfightnum*.fnt`），
   全 bundle / 全资源里都搜不到字符串。从表现看是**本次出手的累计值**，
   分别对应我们下发的 `target_change_effs` 总量与治疗总量 —— 现在伤害走 `key=2`
   （分帧）后，客户端会自己累计成那个数字。

## 1. 已经在用、且我们已下发 ✅

`type / result / record_type / start_time / round / max_round / scene_id / role_list
role.id / group / zone_id / name / sex / type / halo_id / looks(key,val)
hero_list: id / base_id / name / lev / star / pos / anger / hp / hp_max / hp_def / sworn / realm / skin_id / wake_lev / soul_id
round_list: round / skill_action_list(order) / skill_play_list(order, sub_order, action_type, skill_id,
  self_type, self_id, self_group, self_change_effs(key,val), target_id, target_group, target_change_effs(key,val))`

## 2. ❌ 我们**没发**的字段（客户端有用）

| 字段 | 用途 | 影响 |
|---|---|---|
| **`buff_action_list`** 整块 | 增益/减益/控制/DOT 的**表现** | ⚠️ 服务端已实现增益效果（见 [buffs.md](buffs.md)），但**表现还没下发** |
| `buff_play_list.auto_id` | buff 实例 id | 同上 |
| `buff_play_list.buff_id` | 取 `skill_buff_data.buffData[buff_id]` 的图标/名称/特效 | 同上 |
| `buff_play_list.stack` / `duration` / `duration_left` | buff 层数与回合数（客户端画 layer 角标/倒计时） | 同上 |
| `buff_play_list.caster_id` / `caster_group` | buff 来源（用于归属与飘字颜色） | 同上 |
| `buff_play_list.target_change_effs` | buff 施加时的即时效果 | 同上 |
| `ga_list.change_lev` | 神将（神器）等级 | 我们没有神将系统，暂不需要 |
| `looks.str` | 外观字符串 | 非战斗关键 |

> 结论：**下一块要做的就是 `buff_action_list`**，它是目前唯一"整块缺失"的字段族，
> 对应 31 个带控制/DOT/护盾的技能。

## 3. change_effs 的 key（客户端硬编码，不是 AttrNameConst）

| key | 作用 | 我们用了吗 |
|---|---|---|
| **2** | 普通伤害（负）/治疗（正），**按骨骼帧分摊** | ✅ 现在用这个 |
| **3** | 暴击伤害，同上（暴击飘字） | ✅ 15% 概率 |
| 4 | 怒气增减（带飘字+特效 1010008/1010009） | ✅ |
| 5 | HP 立即增减（不依赖动画帧，最稳） | ✅ 仅治疗用 |
| 12 | 怒气绝对值（放完大招清零） | ✅ |
| 1 / 10 | **没有应用分支**（别用） | ❌ 早期误用过 |
| 7 / 13 | 设置 maxHp / curHp 绝对值 | ❌ 没用 |
| 11 / 23 / 25 / 33 / 42 / 44 / 45 / 46 … | 复活/不屈/雷击/增伤/御甲/防御…（buff 相关） | ❌ 没用 |

**★ 一个已知错误修正**：早先的记录说"`skillCutHp` 会先扣御甲再扣血"——
对照泛游线上 bundle（`build/_their_main.js` 偏移 3791909）后确认**不对**，
它是直接 `curHp -= t` 并夹到 0。所以 `hp_def` 虽然确实是御甲字段，但不参与减伤；
我们把它恒置 0（神兵 100 级才有）是正确的。

## 4. 待办（按对观感的影响排序）

1. **`buff_action_list`**：燃烧（每回合掉血）、眩晕/麻痹/沉默（跳过出手）、护盾
2. **命中/闪避/暴击率接入属性**（attr 77/78/79/80/18），现在暴击是写死 15%
3. `hero_stat` 的 `add_anger/dec_anger`（结算面板那行文字）
4. `looks.str` / `ga_list`（非战斗关键，最后做）
