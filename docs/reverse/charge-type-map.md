# `charge_data.type` → 内容表 映射

> 由 `tools/charge_type_map.js` 生成，**不要手改**。
>
> 当前按真实已接路由列示；未接入类型在共享购买入口拒绝，不发空礼包，也不增加充值。
> 12档普通充值、189个元宝商品路由、91个待接入商品；路由数量不替代各SKU资格及验收，原历史活动不会自动重开。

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

## ① 已接（24 种）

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
| 12 | 限时商市 → `activity_data#2` type8的87期rules，奖励取#3；原生19031/19032，精确SKU/等级/限购 |
| 14 | 限时好礼 → activity_data#2 type10的435期单商品rules，奖励取#3；原生19035/19038，精确价格/等级/限购 |
| 15 | 神器特惠 → activity_data#2 type26的76期，原生19076/19077；按原期次3280/1280元宝，80级及原限购 |
| 16 | 荆州商会 → `activity_data#2` activity_id2701/type27 的399期rules，奖励取#3；原生19074/19075，原开闭期与限购 |
| 18 | 时装特惠 → activity_data#2 type30的47期，原生19083/19084；原奖励/英雄皮肤，缺静态战报隐藏按钮 |
| 19 | 洛阳商队 → `luoyang_data#luoyang_basic`，31601/31602真实资格与限时窗口 |
| 20 | 玉矿1303 → `jade_mine_order_data#yszlinfo`，独立凭证权益 |
| 21 | 奇珍宝阁 → `activity_data#2` type39的52期rules，奖励取#3；原生19301/19302，保留type8历史归属 |
| 22 | 秘境1304 → `maze_order_data#order_days/#order_award`，三期双轨领奖 |
| 23 | 玉石雕琢礼 → activity_data#2 type41的1期，原生19091/19092；125级、原期限及限购 |
| 32 | 进阶特惠 → `welfare_data#3` (gift_type 104) |
| 34 | 时装商城 → 精确SKU与原活动时装奖励 |
| 40 | 冥沼1306 → `rune_order_data#order_days`，独立凭证权益 |

## ② 已查明来源、但没接（3 种）

| type | 商品 | 档数 | 内容表 | 依据 | 复核 | 说明 |
|---|---|---|---|---|---|---|
| **13** | 198战令 | 1 | `war_order_data#2` | `charge_id` 外键 | ✅ war_order_data#2 charge_id 命中 3 行 | 战令；同族还有 duan_war_order_data / jade_mine_order_data / maze_order_data / rune_order_data / siege_order_data |
| **17** | 128段位赛战令 | 1 | `duan_war_order_data#phase` | `charge_id` 外键 | ✅ duan_war_order_data#phase charge_id 命中 4 行 | 段位赛战令 |
| **35** | 霸业之证 | 1 | `siege_order_data#2` | `charge_id` 外键 | ✅ siege_order_data#2 charge_id 命中 3 行 | 霸业之证 |

## ③ 来源待核（10 种）

| type | 商品 | 档数 | 价格 | 线索 |
|---|---|---|---|---|
| 6 | 武将礼包(6元档) | 4 | 6/128/328/648 | 武将礼包 —— 疑与 `hero_attic_data`（武将阁）相关 |
| 24 | 超值礼包（30元） | 6 | 30/68/128/198/328/648 | 超值礼包 —— 疑与 `grow_gift_data` / `op_lev_award_data` 相关 |
| 25 | 限时新装 | 1 | 198 | 限时新装 —— 时装类 |
| 26 | 超值礼包（30元） | 24 | 30/68/128/198/328/648 | 超值礼包（多档） |
| 27 | 超值礼包（30元） | 18 | 30/68/128/198/328/648 | 超值礼包（多档） |
| 33 | 新服限购（6元） | 9 | 6/30/68/98/128/198/328/448/648 | 新服限购 —— 疑与 `seven_day_*` / `activity_data` 相关 |
| 36 | 定制礼包(30元) | 6 | 30/68/128/198/328/648 | 定制礼包 —— `activity_data#2` 同名 |
| 37 | 结盟礼包(328元) | 6 | 328/198/448 | 结盟礼包 —— 疑与军团/结盟活动相关 |
| 38 | 寻龙盘礼包(6元) | 7 | 6/30/68/128/198/328/648 | 寻龙盘礼包 —— 仅3804已接activity.type35原5期、19233独立礼包与元宝事务；其余6SKU仍待原奖励和资格依据 |
| 39 | 专属升星礼包(68元) | 7 | 68/198/328/128/648 | 专属升星礼包 —— 疑与武将升星相关 |

## ④ 建议的接入顺序

各商品族有独立活动协议、资格与周期，不能只找到同价奖励就开放。后续按完整原配置及真实依赖推进：

1. **其余完整活动商品** —— 保留原期次、精确价格、资格、奖励和限购；神器特惠已使用正在开放原期次3280/1280元宝，不按当前商品128统一结算。
2. **剩余战令1301/1302/1305** —— 分别核等级奖励表及真实段位赛任务来源；1301/1305缺原等级奖励表，不能从预览倒推逐级奖励。
3. **其余商品** —— 核真实面板、活动期次、选择资格及原奖励；已有原开闭期者不凭空新增循环。

> `buy_preview`与`preview`的用途必须逐凭证核实，不能替代缺失的等级奖励表。荆州商会原表399期在2021年已结束，当前日期保持关闭。