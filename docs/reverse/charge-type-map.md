# `charge_data.type` → 内容表 映射

> 由 `tools/charge_type_map.js` 生成，**不要手改**。
>
> 当前按真实已接路由列示；未接入类型在共享购买入口拒绝，不发空礼包，也不增加充值。
> 12档普通充值、143个元宝商品路由、137个待接入商品；路由数量不替代各SKU资格及验收，原历史活动不会自动重开。

## 关联方式（从客户端代码确认）

**不是**按 `charge_data.type` 分发。两条真实路径：

1. **`charge_id` 外键** —— 活动表里存 `charge_id` 直接指向 `charge_data.id`：
   ```js
   var a = getChargeData(o.charge_id);   // 活动行 → charge_id → charge_data
   n.price = a.price; n.status = o.buy_times < o.limit ? 0 : 1;
   ```
2. **活动总表** —— `activity_data#2.rules` 字符串里编码 `{client_value,id}`，
   `id` → `activity_data#3.award`：
   ```js
   c.client_value = parseInt(d[0]); c.id = parseInt(d[1]);
   c.award = this.getRewardDataByKey(c.id).award;
   ```

## ① 已接（18 种）

| type | 内容来源 |
|---|---|
| 0 | 元宝充值（`charge_data.gift+gold`） |
| 1 | 每日礼包 → `welfare_data#3` (gift_type 100) |
| 2 | 每周礼包 → `welfare_data#3` (gift_type 101) |
| 3 | 每月礼包 → `welfare_data#3` (gift_type 102) |
| 4 | 礼包抢购 → `activity_gift_snap_up_data#2` |
| 5 | 成长基金 → `welfare_data#5/#6` |
| 7 | 特权 → `privilege_data#1`，共享12302真实付费发货；31002只保留元宝特权 |
| 8 | 超值基金 → `charge_fund_data#1` → 月卡 |
| 9 | 成长礼包 → `welfare_data#3` (gift_type 103) |
| 10 | 养成礼 → `charge_time_limit_gift_data#1` (type=1) |
| 11 | 级数礼包 → `charge_time_limit_gift_data#1` (type=2) |
| 16 | 荆州商会 → `activity_data#2` activity_id2701/type27 的399期rules，奖励取#3；原生19074/19075，原开闭期与限购 |
| 19 | 洛阳商队 → `luoyang_data#luoyang_basic`，31601/31602真实资格与限时窗口 |
| 20 | 玉矿1303 → `jade_mine_order_data#yszlinfo`，独立凭证权益 |
| 22 | 秘境1304 → `maze_order_data#order_days/#order_award`，三期双轨领奖 |
| 32 | 进阶特惠 → `welfare_data#3` (gift_type 104) |
| 34 | 时装商城 → 精确SKU与原活动时装奖励 |
| 40 | 冥沼1306 → `rune_order_data#order_days`，独立凭证权益 |

## ② 已查明来源、但没接（3 种）

| type | 商品 | 档数 | 内容表 | 依据 | 复核 | 说明 |
|---|---|---|---|---|---|---|
| **13** | 198战令 | 1 | `war_order_data#2` | `charge_id` 外键 | ✅ war_order_data#2 charge_id 命中 3 行 | 战令；同族还有 duan_war_order_data / jade_mine_order_data / maze_order_data / rune_order_data / siege_order_data |
| **17** | 128段位赛战令 | 1 | `duan_war_order_data#phase` | `charge_id` 外键 | ✅ duan_war_order_data#phase charge_id 命中 4 行 | 段位赛战令 |
| **35** | 霸业之证 | 1 | `siege_order_data#2` | `charge_id` 外键 | ✅ siege_order_data#2 charge_id 命中 3 行 | 霸业之证 |

## ③ 来源待核（16 种）

| type | 商品 | 档数 | 价格 | 线索 |
|---|---|---|---|---|
| 6 | 武将礼包(6元档) | 4 | 6/128/328/648 | 武将礼包 —— 疑与 `hero_attic_data`（武将阁）相关 |
| 12 | 限时商市(198元档A) | 14 | 198/128/328/648/6/30/68 | 限时商市 —— `activity_data#2` 有同名活动（type=8），`rules` 里嵌商品 id |
| 14 | 限时好礼 | 16 | 12/128/68/6/198/30/88/328/98/648/448 | 限时好礼 —— `activity_data#2` 同名 |
| 15 | 神器特惠 | 1 | 128 | 神器特惠 —— `activity_data#2` 同名 |
| 18 | 时装礼包 | 1 | 198 | 时装礼包 —— 疑与 `hero_skin_data` / `shop_data` 相关 |
| 21 | 珍奇宝阁(6元档A) | 13 | 6/30/68/128/328/648/198 | 珍奇宝阁 —— 疑与 `activity_exchange_data` 相关 |
| 23 | 玉石雕琢礼 | 1 | 198 | 玉石雕琢礼 —— `activity_data#2` 同名 |
| 24 | 超值礼包（30元） | 6 | 30/68/128/198/328/648 | 超值礼包 —— 疑与 `grow_gift_data` / `op_lev_award_data` 相关 |
| 25 | 限时新装 | 1 | 198 | 限时新装 —— 时装类 |
| 26 | 超值礼包（30元） | 24 | 30/68/128/198/328/648 | 超值礼包（多档） |
| 27 | 超值礼包（30元） | 18 | 30/68/128/198/328/648 | 超值礼包（多档） |
| 33 | 新服限购（6元） | 9 | 6/30/68/98/128/198/328/448/648 | 新服限购 —— 疑与 `seven_day_*` / `activity_data` 相关 |
| 36 | 定制礼包(30元) | 6 | 30/68/128/198/328/648 | 定制礼包 —— `activity_data#2` 同名 |
| 37 | 结盟礼包(328元) | 6 | 328/198/448 | 结盟礼包 —— 疑与军团/结盟活动相关 |
| 38 | 寻龙盘礼包(6元) | 7 | 6/30/68/128/198/328/648 | 寻龙盘礼包 —— 疑与 `dragon_vein_data` 相关 |
| 39 | 专属升星礼包(68元) | 7 | 68/198/328/128/648 | 专属升星礼包 —— 疑与武将升星相关 |

## ④ 建议的接入顺序

各商品族有独立活动协议、资格与周期，不能只找到同价奖励就开放。后续按完整原配置及真实依赖推进：

1. **`type=12 限时商市`** —— `activity_data#2.type=8`原规则与#3奖励；先核旧/新规则形状、实际开闭期及限购。
2. **剩余战令1301/1302/1305** —— 分别核等级奖励表及真实段位赛任务来源；1301/1305缺原等级奖励表，不能从预览倒推逐级奖励。
3. **其余商品** —— 核真实面板、活动期次、选择资格及原奖励；已有原开闭期者不凭空新增循环。

> `buy_preview`与`preview`的用途必须逐凭证核实，不能替代缺失的等级奖励表。荆州商会原表399期在2021年已结束，当前日期保持关闭。