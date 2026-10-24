# `charge_data.type` → 内容表 映射

> 由 `tools/charge_type_map.js` 生成，**不要手改**。
>
> 服务端 `deliverChargeProduct()` 已接 11 种 type，其余 26 种买了只加
> 元宝 + 累计充值 + VIP，**礼包内容不发**。这张表说明每种该去哪取内容。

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

## ① 已接（11 种）

| type | 内容来源 |
|---|---|
| 0 | 元宝充值（`charge_data.gift+gold`） |
| 1 | 每日礼包 → `welfare_data#3` (gift_type 100) |
| 2 | 每周礼包 → `welfare_data#3` (gift_type 101) |
| 3 | 每月礼包 → `welfare_data#3` (gift_type 102) |
| 4 | 礼包抢购 → `activity_gift_snap_up_data#2` |
| 5 | 成长基金 → `welfare_data#5/#6` |
| 8 | 超值基金 → `charge_fund_data#1` → 月卡 |
| 9 | 成长礼包 → `welfare_data#3` (gift_type 103) |
| 10 | 养成礼 → `charge_time_limit_gift_data#1` (type=1) |
| 11 | 级数礼包 → `charge_time_limit_gift_data#1` (type=2) |
| 32 | 进阶特惠 → `welfare_data#3` (gift_type 104) |

## ② 已查明来源、但没接（9 种）

| type | 商品 | 档数 | 内容表 | 依据 | 复核 | 说明 |
|---|---|---|---|---|---|---|
| **7** | 招贤令礼包 | 5 | `privilege_data#1` | 名字完全一致（招贤令/快速战斗/九州秘境/搜寻神器/玉石开采礼包），且 `id` 就是 charge_data 的 id | ✅ privilege_data#1 name 命中 4 行 | **已由 `recharge.ts` 的特权商店处理**（`S31002`），只是没走 `deliverChargeProduct` |
| **13** | 198战令 | 1 | `war_order_data#2` | `charge_id` 外键 | ✅ war_order_data#2 charge_id 命中 3 行 | 战令；同族还有 duan_war_order_data / jade_mine_order_data / maze_order_data / rune_order_data / siege_order_data |
| **16** | 荆州商会(1元档) | 3 | `activity_tax_data` | ⚠️ **推测**：`activity_data#2` 里 `activity_id=3` 叫「税金征收」，与"荆州商会"未必是同一活动 | ⚠️ activity_tax_data#1 未复核到（需人工确认） | **未复核通过，接之前必须先确认**。表结构：`#2` 任务 `{id,type,name,value,client_value,award}` |
| **17** | 128段位赛战令 | 1 | `duan_war_order_data#phase` | `charge_id` 外键 | ✅ duan_war_order_data#phase charge_id 命中 4 行 | 段位赛战令 |
| **19** | 洛阳商队（6元档） | 16 | `luoyang_data#luoyang_basic` | `charge_id` 外键（16 行全覆盖） | ✅ luoyang_data#luoyang_basic charge_id 命中 16 行 | 字段最全：`gift_id/charge_id/origin/discount/price/limit/condition/time/award/name` |
| **20** | 天工之证 | 1 | `jade_mine_order_data#yszlinfo` | `charge_id` 外键 | ✅ jade_mine_order_data#yszlinfo charge_id 命中 3 行 | 天工之证（玉矿战令） |
| **22** | 单骑之证 | 1 | `maze_order_data#order_days` | `charge_id` 外键 | ✅ maze_order_data#order_days charge_id 命中 3 行 | 单骑之证 |
| **35** | 霸业之证 | 1 | `siege_order_data#2` | `charge_id` 外键 | ✅ siege_order_data#2 charge_id 命中 3 行 | 霸业之证 |
| **40** | 冥沼凭证 | 1 | `rune_order_data#order_days` | `charge_id` 外键 | ✅ rune_order_data#order_days charge_id 命中 1 行 | 冥沼凭证 |

## ③ 来源未定位（17 种）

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
| 34 | 时装商城（破浪船长） | 6 | 128 | 时装商城 —— `shop_data` / `item_data` 有同名 |
| 36 | 定制礼包(30元) | 6 | 30/68/128/198/328/648 | 定制礼包 —— `activity_data#2` 同名 |
| 37 | 结盟礼包(328元) | 6 | 328/198/448 | 结盟礼包 —— 疑与军团/结盟活动相关 |
| 38 | 寻龙盘礼包(6元) | 7 | 6/30/68/128/198/328/648 | 寻龙盘礼包 —— 疑与 `dragon_vein_data` 相关 |
| 39 | 专属升星礼包(68元) | 7 | 68/198/328/128/648 | 专属升星礼包 —— 疑与武将升星相关 |

## ④ 建议的接入顺序

**不要按 type 顺序做。** 这 26 种不是一个功能，而是**26 个独立活动面板**，
各自有协议段 + 经济模型。建议按"表最全、价值最高"排：

1. **`type=19` 洛阳商队** —— `luoyang_data#luoyang_basic` 字段最全
   （`price/limit/condition/time/award/name` 都有），16 档一次接完
2. **战令族**（`13/17/20/22/35/40`）—— 五张表**结构同构**
   （`term_id/charge_id/buy_preview/preview`），可以抽一个通用战令实现
3. **`type=12 限时商市`** —— 走 `activity_data#2.type=8` + `rules`，需先实现活动框架

> ⚠️ 战令族的 `buy_preview` / `preview` 是**两级奖励预览**，
>   与 `grow_gift_data` 的 `show_price/original_price/present_price` 不是一套，别混。