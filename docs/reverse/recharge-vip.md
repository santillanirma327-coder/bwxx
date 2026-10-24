# 充值 + VIP + 特权商城

> 用户反馈：挂机「快速作战」的**「前往激活」点了没反应**；VIP 面板空白。
>
> **根因**：这套系统（123xx / 124xx / 310xx）**完全没实现**，走网关默认兜底（全 0）。
> 而客户端「快速作战」的按钮逻辑是：
>
> ```js
> // 免费和购买次数都用完时
> if (0 == s && 0 == r)
>   return 0 == this.m_stageBaseInfo.is_active
>     ? (ViewMgr.closeView(hgQuickUi), RechargeCtrl.showRechargeView(tabType.privilegeShop))  // ← 打开充值面板
>     : ViewMgr.showTips("次数已满！");
> ```
>
> 「前往激活」要打开的正是**充值面板（特权商城）**，系统不存在所以毫无反应。

## 1. 协议

```
S12301 {}                    → R12301 { reward_his[{reward_id}], is_reward_dfc, six_time, hundred_time }
S12302 { type, reward_id }   → R12302 { res, msg, reward_id }        执行充值（reward_id = charge_data#product 的 id）
S12310 {}                    → R12310 { is_show, status, record_id, list[{item_id,num}], is_alert, end_time }
S12311 {}                    → R12311 { res, msg }                   购买限时礼包
S12401 {}                    → R12401 { vip_lv, task_list[{task_id,progress,status}], buy_list[{gift_id}] }
S12403 { task_id }           → R12403 { res, msg, task_id }          VIP 任务领奖
S31001 {}                    → R31001 { privilege_list[{gift_id, expire_date}] }   特权商城
S31002 { gift_id }           → R31002 { res, msg, gift_id, expire_date }           购买特权
```

## 2. 配置

| 表 | 行数 | 字段 |
|---|---|---|
| `charge_data#product` | **292** | `id / price / gift / gold / name / type / ios_id`（充值 N 元 → `gift` 元宝 + `gold` 额外） |
| `vip_data#1` | 14 | `lev / attr / task_num / task_list` ← **VIP 等级属性**（11=生命 13=攻击） |
| `vip_data#2` | 239 | `key / lev / remark / logo` 等级特权文案 |
| `vip_data#3` | 52 | `task_id / type / name / value / award` ← VIP 任务 |
| `vip_data#4` | 14 | `gift_id / vip_lev / loss / award` VIP 礼包 |
| `privilege_data#1` | 7 | `id / name / lev / day / loss / award` 特权商品 |

### ★ 特权商城的 7 个商品（`privilege_data#1`，id 从 71 起）

| id | 名称 | 期限 | 效果 |
|---|---|---|---|
| 71 | 招贤令礼包 | 7 天 | 召唤礼包 |
| **72** | **快速战斗礼包** | 30 天 | **每天 3 次免费快速战斗** |
| 73 | 九州秘境礼包 | 30 天 | 每天 +2 次免费（九州用） |
| **74** | **搜寻神器礼包** | 15 天 | **每天 +3 次免费搜寻** |
| 75 | 玉石开采礼包 | 30 天 | 额外激活 2 个 |
| 101 / 102 | 游历高级 / 豪华礼包 | — | 980 / 1980 元宝 |

## 3. 实现（`server/src/game/modules/recharge.ts`）

- `getRechargeSave(player)`：`total_yuan / reward_his / six_time / hundred_time / gift_bought /
  privilege{giftId: 到期时间戳} / task_taken / vip_gift_bought`
- **充值 = 按商品配置直接发元宝**（私服没有真实支付渠道），并累计 `total_yuan`
- **VIP 等级**：`vipLevelOf()` 按累计充值算（等级 N 需 `10*N*(N+1)/2` 元 → 1级10元、2级30元、3级60元），
  提升时 `player.updateRole({vip_lev})` 让客户端刷新
- `hasPrivilege(player, giftId)`：特权是否在有效期内，**供其它模块使用**
- 特权购买按 `day` 累加到 `privilege[giftId]`（可叠加续期）

## 4. 特权效果已接入的模块

| 特权 | 接入点 | 效果 |
|---|---|---|
| **74 搜寻神器** | `artifact.ts` 的 `R31401` + `onDraw` | 免费次数 `+3`，面板显示与校验**都**算上 |

## 5. 实测（`server/tools/rechargeTest.ts`）

```
① R12301:  six_time=1（充值记录生效）
② S12302 充值 6 元: res=1
③ R12401 VIP: vip_lv=1（累计 12 元 → VIP1），4 个任务
④ R31001: 已购特权 0 个
⑤ S31002 买「快速战斗礼包(72)」: res=1  expire_date=1793448885（30 天后）
   购买后: [{"gift_id":72,"expire_date":1793448885}]
```

## 7. ★★ 充值按钮的真实链路（重要）

客户端 `RechargeCtrl.rechargeMoney(t)`：

```js
var i = PlatformMgr.gInst().isOutside();
i ? PlatformMgr.gInst().pay(t)                        // 正式包 -> 原生支付（小游戏里是空实现）
  : GmCtrl.gInst().send10110Msg("模拟后台充值 " + t)   // 非正式包 -> **GM 指令**
```

**所以私服里点充值按钮 = 发一条 `10110` 的 GM 指令 `模拟后台充值 {金额}`**，
而不是走 `S12302`。两条路径都要实现：

- `S12302 { type, reward_id }` —— 协议路径（保留，供其它入口用）
- **`GM 指令「模拟后台充值 {金额}」** —— `gm.ts` 新增 case，调用共用的
  `doRecharge(player, yuan, data)`

`doRecharge` 按金额在 `charge_data#product` 里找同价商品（取 `gift + gold` 作为到账元宝），
找不到就按「1 元 = 10 元宝」的通用汇率发放；每笔累计进 `total_yuan` 并重算 VIP 等级。

### 实测

```
GM 模拟后台充值 100 → 元宝+1000，累计 ¥112，VIP4
```

## 8. 招募播报的 bug（名字为空）

`recruit.ts` 的卡池对象只有 `{id, star}`，播报里取 `pick.name` 得到空字符串：

```
在【名将招募】中获得了 5★ ！          ← 修复前
在【名将招募】中获得了 5★ 黄忠！       ← 修复后
```

修法：卡池类型加上 `name`，从 `hero_data.heroBase` 一并带出
（`pool()` / `roll()` / `pickStar()` 三处签名同步）。

## 9. 还没做

- **`12310`/`12311` 限时礼包**：已实现但没接界面倒计时（`end_time` 是服务端时间戳）
- **`charge_first_acc_data` 首充**：`reward_his` / `is_reward_dfc` 还没按首充表发奖
- **累计充值活动**（`activity_acc_charge_data`）与**每日充值**（`acc_day_charge_data`）
- **充值基金**（`charge_fund_data`）
- **VIP 属性没进战斗**：`vip_data#1.attr` 需要汇入 `heroAttrs()`
- **VIP 任务进度**：现在 `progress` 恒 0（没有按 `trigger_type` 统计）
- **快速战斗礼包（72）次数加成** 还没接进 `hangup.ts`
