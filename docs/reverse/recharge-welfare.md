# 充值系统 + 福利面板

> 用户需求（一次说清）：
> 1. 福利里的**每日签到 / 每周礼包 / 每月礼包**是空的
> 2. **超值月卡**点进去是乱的，**成长基金**点了没反应，**特权商店**同理
> 3. **不要跳转外部**，点了弹「是否购买」，确认后**东西直接进包**
> 4. 同时**计算充值钱数**，在**头像框那里显示**
> 5. **军团要 30 块才能开**（没充怎么能开）

## 1. 架构：两条完全不同的路

★★ 排查中发现最关键的一点：**真实货币购买全部走 `12302`，不是 `30109`**。

客户端 `RechargeCtrl.rechargeMoney(id)`：

```js
rechargeMoney = function(t) {
  var e = PlatformMgr.gInst();
  e.isOutside() ? e.pay(t)                                    // 外部平台 → SDK 支付
                : GmCtrl.gInst().send10110Msg("模拟后台充值 " + t)  // 内部 → GM 直充
}
```

**内部环境（我们这种自建服）根本不跳外部** —— 正是用户要的效果。
最终都落回 `S12302 {type, reward_id}`。

| 路径 | 协议 | 谁处理 |
|---|---|---|
| **元宝充值 / 买礼包 / 买月卡 / 买基金** | `12302` | `recharge.ts` → 转 `welfare.deliverChargeProduct()` |
| 签到 / 领月卡每日 / 领基金 | `30101~30115` | `welfare.ts` |
| 特权商店 | `31001` / `31002` | `recharge.ts`（元宝购买，无外部跳转） |

> ⚠️ `S30109` / `S30117` / `S30119` / `S30113` **客户端根本不发**（没有 `send` 方法）。
> 我一开始按「购买礼包走 30109」实现，结果全是死代码。
> `R30113` 是**服务端主动推**的。

## 2. 配置表映射

| 表 | 用途 |
|---|---|
| `charge_data#product` | 商品：`{id, price, gift, gold, name, type}`（292 档） |
| `welfare_data#1` | 签到阶梯：`sign_type` **100**=每日签到(30档) / **101**=连签里程(4档) |
| `welfare_data#2` | 月卡：`{month_id, price, purchase_time, immediately_award, days_award}` |
| `welfare_data#3` | 礼包内容：`{gift_id, gift_type, price, gold, cycle_start, cycle_end, lev, award}` |
| `welfare_data#5` / `#6` | 成长基金档位 / `type → fund_id` |
| `acc_day_charge_data#1` | 累计充值天数奖励 |
| `charge_fund_data#1` | 超值基金 → 月卡映射（`price` → `month_id`） |
| `privilege_data#1` | 特权商店 |

### `gift_type` → 页签

| gift_type | 页签 | 用哪个 cycle |
|---|---|---|
| **100** | 每日充值礼包 | `day_cycle` |
| **101** | 每周礼包 | `week_cycle` |
| **102** | 每月礼包 | `month_cycle` |
| **103** | 成长礼包（`30116`/`30117`） | 固定 1 |
| **104** | 进阶礼包（`30118`/`30119`） | `advance_cycle` |

### `charge_data.type` → 内容表（★ 逐个 type 实测过）

`charge_data#product` 只有 `id/price/gift/gold/name/type`（**没有 award**），
真正的道具内容在**别的表**里，按 `type` 分派：

| type | 商品 | 内容来源 | 状态 |
|---|---|---|---|
| **0** | 普通充值(6~648元) | 无（只有元宝 `gift+gold`） | ✅ |
| **1** | 每日礼包 | `welfare_data#3`（`gift_type=100`） | ✅ |
| **2** | 每周礼包 | `welfare_data#3`（`gift_type=101`） | ✅ |
| **3** | 每月礼包 | `welfare_data#3`（`gift_type=102`） | ✅ |
| **4** | 礼包抢购 | `activity_gift_snap_up_data#2`（按 `price`） | ✅ |
| **5** | 成长基金 | `welfare_data#6` 解锁档位，奖励靠 `30114` | ✅ |
| 6 | 武将礼包(6~188元) | 待挖 | ⚠️ |
| 7 | 招贤令礼包 | `privilege_data`（`recharge.ts` 的 `onBuyPrivilege`） | ⚠️ |
| **8** | 超值基金(128/328) | `charge_fund_data#1` 的 `month_id` → 开月卡 | ✅ |
| **9** | 成长礼包(6~648) | `welfare_data#3`（`gift_type=103`） | ✅ |
| **10** | 五星~十星养成礼 | `charge_time_limit_gift_data#1`（按 `charge_id`） | ✅ |
| **11** | 18~150 级礼包 | 同上 | ✅ |
| 12~27, 33~40 | 限时商市 / 战令 / 时装 / 各活动商店 | 待挖 | ⚠️ |

> ★ **`type=0` 是普通元宝充值**，只有元宝没有道具。
> 一开始没处理它，日志刷了一堆「未知商品类型」警告，
> 看起来像「充了钱没发货」（其实元宝到账了）。现在直接返回空，不报警告。

### 覆盖测试（`server/tools/chargeCoverageTest.ts`）

遍历 `charge_data` 的**全部 37 种 type** 各买一档：

```
✅ type= 0 id=    1 ¥  6 普通充值(6元)        弹窗+1 背包格+0
✅ type= 1 id=   11 ¥  1 每日礼包(1元档)      弹窗+1 背包格+3
✅ type= 2 id=   21 ¥ 30 每周礼包(30元档)     弹窗+1 背包格+4
✅ type= 4 id=   41 ¥ 30 礼包抢购(30元档)     弹窗+1 背包格+2
✅ type= 8 id=   81 ¥128 超值基金(128元档)    弹窗+1 背包格+0
✅ type= 9 id=   91 ¥  6 成长礼包(6元档)      弹窗+1 背包格+2
✅ type=10 id= 1001 ¥ 30 五星养成礼          弹窗+1 背包格+0
✅ type=11 id= 1101 ¥ 18 18级礼包           弹窗+1 背包格+2
✅ type=32 id= 3201 ¥  6 进阶特惠（6元）      弹窗+1 背包格+2
…（共 37 种）
===== 结果: 38 通过 / 0 失败 =====
```

**还没接的 26 种**（各自是独立活动系统，内容表待挖）：
`6 7 12 13 14 15 16 17 18 19 20 21 22 23 24 25 26 27 33 34 35 36 37 38 39 40`

对应商品名（便于下次定位）：
武将礼包 / 招贤令礼包 / 限时商市 / 198战令 / 限时好礼 / 神器特惠 / 荆州商会 /
128段位赛战令 / 时装礼包 / 洛阳商队 / 天工之证 / 珍奇宝阁 / 单骑之证 / 玉石雕琢礼 /
超值礼包 / 限时新装 / 进阶特惠 / 新服限购 / 时装商城 / 霸业之证 / 定制礼包 /
结盟礼包 / 寻龙盘礼包 / 专属升星礼包 / 冥沼凭证 / …

> 目前这些买了只加**元宝 + 累计充值 + VIP**（`onCharge` 的通用部分），
> 不影响玩家主要流程 —— 那些活动界面本身多数还没实现。

## 3. ★ 为什么「每日/每周/每月礼包是空的」

客户端 `getGiftListByType`：

```js
gift_type == t && cycle >= cycle_start && cycle <= cycle_end && roleInfo.lev >= lev
```

**`cycle` 算错 → 列表为空**。

### 致命细节：`cycle` 区间有**空隙**

`welfare_data#3` 里 `gift_type=100`（每日礼包）的 `cycle` 区间：

```
0~55  56~74  75~79  80~99  100~124  125~200      ← 开服前 200 天
9001~9014  9015~9045  9046~9999                  ← 长期档
```

**`201 ~ 9000` 是空的！** 自建服开服第 275 天正好掉进空隙
→ `dayGifts.length === 0` → **每日礼包列表空白**（用户报的就是这个）。

修法（`dayCycle()`）：

```ts
function dayCycle(ctx, now) {
  const real = openDayIndex(ctx, now);
  if (real <= 200 || real >= 9001) return real;   // 能命中就用真实天数
  return LONG_TERM_CYCLE;                          // 掉空隙 → 用 9600（长期档）
}
```

| 字段 | 语义 | 实测值 |
|---|---|---|
| `day_cycle` | 礼包筛选值（避开空隙） | **9600** |
| `week_cycle` | 开服第几周（**真实**） | 40 |
| `month_cycle` | 开服第几月（**真实**） | 10 |
| `advance_cycle` | 用周 | 40 |

> `gift_type=101/102` 的 `cycle` 都是 `1~9999`，任何值都能筛出来，所以周/月礼包本来就不空。
> 只有 **100（每日礼包）** 有这个空隙问题。

修后：`day_cycle=9600` → `day_package_id=11`、`day_pkg_price=1`，列表非空。

## 4. ★★ 排查中抓到的**深层 bug**：`world.now()` 被多除了一次 1000

症状：月卡 `expire` 一直是 `4382910` 这种**小得离谱的秒数**，`expire < now` 所以月卡永远无效。

根因是我写代码时**误以为 `world.now()` 返回毫秒**：

```ts
// ❌ 错：world.now() 已经返回「秒」
const now = Math.floor(ctx.world.now() / 1000);
```

`world.now()` 的实现本来就是秒：

```ts
/** 服务器当前时间（秒，含 GM 偏移） */
now(): number { return Math.floor(Date.now() / 1000) + this.timeOffset; }
```

所以 `now` 变成了 `1,790,910` 而不是 `1,790,910,178` —— **所有基于它的日期/周期/冷却判断全错**。

### 影响范围（同一个模式被复制到多处）

```
welfare.ts     9 处  ← 本模块
boss.ts        3 处  ← 军团 BOSS 的冷却/战报日期
adventure.ts   2 处  ← 大汉皇陵的 2 天周期结算
recharge.ts    1 处  ← 累计充值天数
共 15 处
```

**全部已修正**，并加了全项目扫描确认没有残留：

```
Select-String -Path src\game\**\*.ts -Pattern 'world\.now\(\)\s*/\s*1000'
（无输出 = 干净）
```

### 附带的数据修复

脏存档（毫秒/小值 `expire`）要清掉，否则 `Math.max(card.expire, now)` 会**一直保留**那个错值。
`getSave()` 里加了单位归一化：

```ts
/** 秒级时间戳到 2286 年才会超过 1e10，所以 > 1e11 必然是毫秒 */
for (const c of s.cards) if (Number(c.expire) > 1e11) c.expire = Math.floor(Number(c.expire) / 1000);
```

## 5. 签到机制（从客户端代码确认）

```js
// scmd30101Handler
var i = this.getSignInListByCycle(101, cont_cycle);   // 连签里程档位
if (cont_days > 3) return;                            // 已超过 → 不能领
else if (3 == cont_days) { if (is_cont_award) …已领取…; this.send30103() }
else this.openSignAwaUi(acc_cycle, 3)                 // 没到 → 只预览
```

| 字段 | 含义 |
|---|---|
| `cont_days` | **连续签到天数**（当月内），连签里程 = **3 / 7 / 14 / 20 天** |
| `acc_days` | **累计签到天数** |
| `is_sign` | 今天是否已签到（0 = 还能签） |
| `charge_time` | 该周期内**充值天数** |
| `is_cont_award` / `is_crg_award` | 连签/充值奖励是否已领 |

跨天结算：昨天签过 → `contDays+1`；否则**断了**归零。换月归零。

## 6. 军团 ¥30 门槛

```ts
// guild.ts
export const GUILD_CREATE_MIN_CHARGE = 30;

const charged = totalChargedYuan(player);   // 读 recharge 存档的 total_yuan
if (charged < GUILD_CREATE_MIN_CHARGE) {
  return fail(`创建军团需要累计充值满 ${GUILD_CREATE_MIN_CHARGE} 元（当前 ${charged} 元）`);
}
```

判定用 `total_yuan` —— 与客户端头像框显示的充值金额**同源**，
不会出现「显示充了但开不了团」。

## 6b. ★★ 月卡面板三个 bug（用户报「点了没反应、不显示剩余天数」）

> 用户原话：「你充值系统还是没有做好，点了还是没有反应……点了只会增加元宝？
> 不会显示剩余几天或者已购买，连弹窗都没有」

三个 bug **叠在一起**，任何一个都足以让月卡面板看起来"没反应"。

### ① `R30105` 只发已拥有的卡 → 客户端渲染**抛异常**

客户端 UI 层渲染月卡（`scmd30105Handler`）：

```js
for (var i = 0; i < this.m_curModel.getMonthCardList().length; i++) {  // ← 读配置，固定 2 张
  var s = this.m_curModel.getMonthCardDataById(e[i].month_id);         // ← 查 card_list，查不到返回 null
  if (s.expire < NetMgr.gInst().getTime()) { … }                       // ← null.expire → TypeError
}
```

而且进度条 `updateProgress()` **硬编码了 `e[0]` / `e[1]`**：

```js
this.chargeProgress1.maximum = e[0].price;
this.chargeProgress1.labelDisplay.text = "当前充值：" + getMonthCardDataById(e[0].month_id).charge + "/" + e[0].price;
this.chargeProgress2.… = e[1]…    // ← 只有 2 个格子，缺一张就崩
```

**服务端原来 `card_list: save.cards.map(...)`（只发买过的卡）** →
没买过的那张查不到 → 崩。实测证据：

```
配置 2 张: 103001, 103002
旧 R30105 只发 1 张: 103002   →  103001 查不到 → 会崩
```

**修法**：按 `welfare_data#2` 配置生成，**未拥有用 `expire=0` 占位**
（`0 < now` → 客户端正确走"未购买：显示价格 + 充值按钮"分支），只发前 2 张。

### ② 买卡后**从不回 `R30106`** → 界面永远不刷新

客户端 `scmd30106andler`：

```js
for (…card_list…) if (i.card_id == t.card_id) { i.buy_times = t.buy_times; i.expire = t.expire }
this.scmd30105andler(this.scmd30105Data)    // ← 重算 UI：显示"剩余X天" + 领取按钮
```

`R30106 {res, msg, card_id, buy_times, expire}` 才是「买卡成功」的专用包，**之前一条都没发过**。

> **为什么不能只靠 `R30105`**：`R30105` 是整表刷新，只在客户端主动发 `S30105` 时才有用。
> 买卡走的是 `S12302`，而客户端 `on12302` 只做 `send12301()`（刷充值/VIP 面板），
> **根本不会重新拉月卡**。所以必须服务端主动推。

**修法**：`buyCard()` 成功时 `send(R30106, {res:1, msg:'', card_id, buy_times, expire})`。

### ③ `deliverChargeProduct` 提前 `return` → 包装函数的刷新被跳过

```ts
deliverChargeProduct(…) {
  const got = deliverChargeProduct(…);   // ← 模块级实现
  this.pushGiftOverview(ctx);
  this.pushCards(ctx);                   // ← 从来没为 type=8 执行过
  return got;
}
```

模块级实现在 `chargeType === 8`（超值基金/月卡）分支 **`return result`**，
但**包装函数该做的事和分支无关** —— 读代码时容易误以为"分支 return 不影响外面"。

**修法**：包装函数无条件推送；基金分支把月卡的「立即奖励」并进 `result`。

### ④ 顺带修掉的**重复弹窗**

`buyCard()` 内部 `pushGainPopup` + `onCharge` 又拼一个「元宝」弹窗 → 玩家连吃 **2 个**弹窗。
现在 `buyCard` 加参数 `ownPopup`（默认 `true` 给面板直购用）；充值路径传 `false`，
把卡奖励交给 `onCharge` **合成一个**弹窗。

### 实测（`server/tools/cardTest.ts`）19 通过 / 0 失败

```
① 新号 S30105 → card_list 正好 2 张: 103001(expire=0) 103002(expire=0)
② 模拟客户端渲染：每张都查得到（崩 0 张）；两张都有 charge 字段
③ 买超值基金 ¥128 → 收到 R30106（card_id=103002 buy_times=1）+ 新的 R30105
④ 再拉列表 → 剩余 30 天，is_award=0（可领）
⑤ 再买一次 → 剩余 59 天（续期累加），buy_times=2
⑥ 领每日奖励 res=1 → is_award=1（按钮变"已领取"）
```

## 6c. ★★ 礼包**限购** `purchase_time`（用户报「永久限购的礼包每次都能再买」）

> 用户原话（配截图，成长礼包页签）：「底下两个是永久限购的，泛游那边一个号就只能购买一次，
> 而不是每次都刷新哦」

### 配置长什么样（实测 `welfare_data#3`）

| gift_type | 礼包 | `purchase_time` | `cycle` |
|---|---|---|---|
| **103** | 成长礼包（截图那个页签） | **8 行全部 = 1** | **全部 `1~9999`（永久）** |
| 104 | 进阶礼包 | `1`；**128/328 档是 6** | 分段（按周期） |
| 100 | 每日礼包 | 1 | 分段（按天） |

**`gift_type=103 + purchase_time=1 + cycle 1~9999` = 一个号只能买一次** ——
正是用户说的"永久限购"。

截图里那个 **68 元**礼包 = `charge_data` id **93**（`成长礼包(68元档)`，`type=9`）
→ `gift_type=103` → `welfare_data#3` 的 `gift_id=93`（`purchase_time=1`）。

### Bug：充值发货**只看价格匹配就发奖，从不校验限购**

```ts
// deliverChargeProduct（模块级）
const row = …find(r => r.gift_type === giftType && r.price === price && r.gift_id > 0);
const giftId = Number(row.gift_id);
const got = grantByDesc(player, row.award);   // ← 直接发奖，没有限购判断
…
save.growGiftBought[String(giftId)] = (save.growGiftBought[String(giftId)] ?? 0) + 1;  // ← 只"记次数"
```

`purchase_time` 当时只在两处被用：`onFreeGift()` 和 `pushGiftOverview()` 的列表过滤。
**主购买路径没管** → 永久限购礼包可以无限次买。

### 修法

在发货前加一道判定（顺序：**限购 > 周期 > 等级**）：

```ts
const limit = Math.max(1, Number(row.purchase_time ?? 1));
if (boughtSoFar >= limit) → 拒绝
```

拒绝时：

- **不发道具**、**不弹 `R17021`**（没东西可发，弹空的会让人以为领到了）
- 回**该礼包的专用包**（`R30117` / `R30119` / `R30109`）并带 `res: 0` + 原因
  → 客户端 `on30117` 走 `1 != res → showErrorMsg(e.msg)`，玩家能看到
  「限购 1 次已买满（已买 1 次）」
- 同时把 `buy_times` 同步回去，那格正确显示"已购买"
- **元宝/累计充值/VIP 照给** —— 那部分是真实充值，不退
- 记一条 `WARN` 日志

> ⚠️ 限购是**按 `gift_id` 分开算**的：买了 68 元档不影响 128 元档（测试已验证）。

### 实测（`server/tools/giftLimitTest.ts`）10 通过 / 0 失败

```
目标: id=93 成长礼包(68元档) ¥68 type=9 → gift_type=103 gift_id=93 purchase_time=1 cycle=1~9999
① 列表里 buy_times=0
② 第 1 次买 → R12302 res=1 + 弹「恭喜获得」
③ 列表 buy_times=1
④ ★ 第 2 次买 → R30117 res=0「限购 1 次已买满（已买 1 次）」，
   没多弹窗、buy_times 没涨
⑤ 换 128 元档 → 可买（限购按 gift_id 分开）
```

### 还没处理的关联问题（已知）

**`giftBought`（100/101/102 那套计数）从来不按周期重置。**

`rollover()` 只重置签到（`contDays` / `contAwardGot`），**没有任何按天/周/月清
`giftBought` 的逻辑**。而 `pushGiftOverview()` 用 `purchase_time` 过滤每日礼包：

```ts
const unbought = dayGifts.find(r => (save.giftBought[id] ?? 0) < Number(r.purchase_time ?? 1));
```

→ 每日礼包买过之后，**第二天列表里就不再出现**（本该每天刷新）。
`gift_type=103/104` 因为 `cycle 1~9999` + `purchase_time=1`，"永不重置"正好是对的，
**所以这个 bug 只在 100/101/102（每日/每周/每月礼包）上暴露**。待修。

## 6d. ★★ 特权商店的 `limit` / `day`（用户截图确认的那个）

> 用户原话（配截图）：「底下两个是永久限购的，泛游那边一个号就只能购买一次，
> 而不是每次都刷新哦」

**截图 = 特权商店（`privilege_data#1`）**，不是成长礼包页签 —— 名字对得上：

| id | name | lev | **day** | **limit** | color | loss |
|---|---|---|---|---|---|---|
| 71 | 招贤令礼包 | 1 | 7 | 1 | 3 | — |
| 72 | 快速战斗礼包 | 1 | 30 | 2 | 3 | — |
| 73 | 九州秘境礼包 | 75 | 30 | 2 | 3 | — |
| 74 | **搜寻神器礼包** | 80 | 15 | 3 | 3 | — |
| 75 | 玉石开采礼包 | 125 | 30 | 2 | 3 | — |
| **101** | **游历高级礼包** | 1 | **0** | **0** | 4 | 980 元宝 |
| **102** | **游历豪华礼包** | 1 | **0** | **0** | 5 | 1980 元宝 |

`74` 的 `desc` 是「搜寻神器必备特权礼包！每天增加3次免费搜寻次数，元宝搜寻8折！」
—— 与截图里那行文字**逐字一致**。101/102 就是截图"底下两个"。

### 语义

- **`limit > 0`** = **周期性限购次数**。`71` 的 `desc` 写「每周限购一次」，
  配合 `day=7` → **按 `day` 分桶**，同一档期内买满 `limit` 次就拒。
- **`limit = 0` + `day = 0`** = **永久特权 + 一个号只能买一次**
  —— 正是用户说的"永久限购，而不是每次都刷新"。

### 原来两个 bug

```ts
// ① 完全没读 limit → 任何特权都能无限买
// ② day=0（永久）被硬抬成 1 天
const days = Math.max(1, Number(row.day ?? 1));
save.privilege[String(giftId)] = base + days * 86400;
```

`Math.max(1, 0)` **= 1** → 101/102 这两个"永久"特权变成了
**"可以无限次购买的 1 天特权"**（每次买只加 1 天，还能反复买）。

### 修法

```ts
const day = Math.max(0, Number(row.day ?? 0));      // ★ 不再抬成 1
const limit = Math.max(0, Number(row.limit ?? 0));
const isPermanent = day <= 0;
// 永久档：买过就拒（privilege_bought[id] > 0 或 expire > now）
// 周期档：按 floor(now / (day*86400)) 分桶计数，桶内 >= limit 就拒
```

永久档写 `expire_date = 2147483647`（**int32 上限**，表示永久）。
新增存档字段 `privilege_bought`（`gift_id -> 次数`，另存 `${id}#${bucket}` 做周期分桶），
老存档用 `??= {}` 兜底（`getRechargeSave` 里）。

> ⚠️ 协议 `31001/31002` 的 `expire_date` 是 **`int32`**，写超过 `2147483647`
> 会被编码截断。功能上无影响：客户端 `getPrivilegeGiftSats()` 只看
> "`gift_id` 在不在 `privilege_list` 里"，不拿它算剩余时间。

### 实测（`server/tools/privilegeLimitTest.ts`）10 通过 / 0 失败

```
① 买 id=101（day=0,limit=0）→ res=1，expire_date=2147483647（永久）
② ★ 再买一次 → res=0「该礼包永久限购一次，已经购买过了」
③ id=102 同样：第 1 次成功、第 2 次被拒
④ 周期档 71（day=7,limit=1）：第 1 次成功，第 2 次「本期限购 1 次已买满」
⑤ R31001 列表里有已购特权
```

> 顺带确认：`101` 要 980 元宝、`102` 要 1980 元宝（`loss`）。
> 元宝不够时回「元宝不足」—— 与限购是**两条不同的拒绝路径**，别混。

## 6e. ★★ 充值面板"赠送元宝"（`S12406`）—— 服务端**完全没注册**

> 用户原话：「充值还是没做好，你跟着泛游的学习一下然后按照我之前说的去做吧」

### 症状：充值面板每档看不到"赠送多少元宝"

客户端进充值面板时**必发**这条（`RechargeCtrl.reqDataBeforeEnter`）：

```js
reqDataBeforeEnter = function(){ this.reqRechargeGiftStatus(), this.send12301(), … }
reqRechargeGiftStatus = function(){ sendMsg(NProtoNum.S12406) },
recvRechargeGiftStatus = function(t){
  for (this.m_rechargeGifts = {}; e.reward_list.length > 0;) {
    var s = e.reward_list.pop();
    this.m_rechargeGifts[s.id] = i.getProductGiftMoney(s.id);   // = charge_data[id].gift
  }
  this.updateRechargeGift();          // → sendEvent(RECHARGE_EVT1, m_rechargeGifts)
}
```

监听者正是充值面板本体（`resource/eui_skins/ui/recharge/RechargeMoneyUiSkin.exml`）：

```js
aDEvtLit(RechargeConst.RECHARGE_EVT1, this.updateStatus, this);
for (var e = 1; 7 >= e; e++) { …getChildByName("rechargeBtn" + e)… }   // 恰好 7 档
// updateStatus 里：
void 0 != h && (p = false, l.text = h.toString());   // giveValue<档>.text
```

**服务端从来没注册 `S12406`**（`consts.ts` 里定义了 `S12406`/`R12406`，但没有 `reg.on`）
→ `m_rechargeGifts` 恒为空 → `giveValue1..7` **不显示数字**。

### 修法

```ts
reg.on(NProto.S12406, (ctx) => this.onGiftStatus(ctx));
// 只返回 charge_data.gift > 0 的档：7 个（id 1~7）
// 客户端对不在列表里的档走 `void 0 == h` 分支 → 只显示标题不显示数字，正好
```

实测配置：`charge_data` 292 个商品里**只有 7 个** `gift > 0`，全是 `type=0` 普通充值：

| id | 价格 | `gift`（赠送） | `gold`（基础） |
|---|---|---|---|
| 1 | ¥6 | 6 | 60 |
| 2 | ¥30 | 58 | 300 |
| 3 | ¥68 | 138 | 680 |
| 4 | ¥128 | 258 | 1280 |
| 5 | ¥198 | 398 | 1980 |
| 6 | ¥328 | 658 | 3280 |
| 7 | ¥648 | 1298 | 6480 |

而充值面板恰好也是 **7 档** —— 完全对应。

## 6f. ★★ 超值基金（`S12303` / `S12304`）—— 文档里一直标"没接"的那块

### 这是什么

**超值基金** = `charge_data.type=8` 的两个档（¥128 / ¥328），买一次得：
① 一张月卡（`charge_fund_data#1.month_id`）
② **30 天每日奖励**（`charge_fund_data#2`：**540 行 = 2 fund × 9 term × 30 天**）

> ⚠️ 和**成长基金**（`welfare_data#5`，`30112~30115`）是**完全不同的两套**，别混。

### 协议

| 协议 | 方向 | 结构 |
|---|---|---|
| **`S12303`** | `{}` → R | `{fund_list[{id, term_id, day, reward_his[{reward_id}]}], buy_start_time, buy_end_time, status}` |
| **`S12304`** | `{reward_id}` → R | `{res, msg, reward_id}`，`reward_id` = **`charge_fund_data#2.id`**（1~540） |

### ★ `status` 还驱动**主城入口按钮**

```js
// FundsCtrl.sd12303Hdr
if (2 == t.status) e.addAcivityBtn(NCityConst.EActivityId.premiumFund);   // 已购买 → 显示入口
else if (s >= buy_start_time && s < buy_end_time && 0 != status) …addAcivityBtn…
else e.delAcivityBtn(NCityConst.EActivityId.premiumFund);                 // 否则删掉入口
```

### ★★ 必须给出**全部配置 fund** 的条目（哪怕没买）

```js
for (var l in o) {                       // o = getCfg() → charge_fund_data#1，2 个
  var h = {…}; h.id = p.fund_id;
  for (var c = 0; c < i.length; c++) { var u = i[c]; if (u.id == h.id) { d = u; h.termNum = u.term_id; h.isShow = !0 } }
  var m = this.getAwardList(h.id, h.termNum);   // 按 fund_id + term_id 查 #2
}
```

缺条目 → `d` 为 `undefined` → `h.termNum = undefined` →
`getAwardList(fundId, undefined)` 返回**空** → 那个基金页签**整块空白**。

> 和月卡 `R30105` 必须补齐 2 张卡、且 `getMonthCardList()[0]/[1]` 硬编码下标，是**同一类坑**。

### 格子状态（`FundsAwardItem.dataChanged`）

```js
3 != e.status && (…addTapLit…, 2 != e.status ? (…1 == e.status && (cp2 不可点, goods.playEff(), i = "可领取")) : cp4.visible = !0)
```

即 **`1` = 可领取 / `2` = 已领取 / `3` = 未解锁**。

### 实现要点

- **购买登记**：`deliverChargeProduct` 的 `type=8` 分支里把 `fund_id` 记进
  `save.premiumFunds[fundId] = {buyAt, term:0}`（只开月卡不登记 → 玩家进基金面板是空的）
- **进度按已领行数算**，不按自然日 —— 玩家几天不上线不会丢奖励
- **顺序校验**：必须从第 1 天起依次领（不能跳）
- 新增存档字段 `premiumFunds` / `premiumGot`，老存档 `??=` 兜底

### 实测（`server/tools/rechargeFlowTest.ts`）22 通过 / 0 失败

```
① S12406 → reward_list = 1,2,3,4,5,6,7（与 gift>0 的档完全一致）
② 未购买：status=1，fund_list 覆盖全部 2 个 fund，day 全 0
③ 买 ¥128（S12302 type=8）→ status=2（主城入口出现），term_id=0
④ S12304 领第 1 天 → res=1 + 弹「恭喜获得」；day=1，reward_his 有记录
⑤ 重复领同一天 → 「该奖励已领取」
⑥ 跳着领第 3 天 → 「请先领取第 2 天的奖励」
⑦ 按顺序领第 2 天 → res=1
⑧ 未购买的另一档（82）→ 「尚未购买该超值基金」
```

> ⚠️ 踩坑记录：我一开始给 `fund_list` 加了个 `owned` 字段方便调试，
> 但**协议表 `recv.json` 的 `12303` 里没有这个字段** → 编码时被丢弃 →
> 测试拿到 `undefined`。**加字段前先看协议表**，别加协议不认的字段。

## 6g. ★★ VIP 升级任务进度（`S12401` / `S12403`）

> 用户反馈（截图）：上面是大将军(V13)，下面却是**屯长(VIP0)的 4 个任务、进度全 0**，
> 而且**每个都带"可领取"标记**。原话：
> 「进度都是0？这不对吧，你应该同步玩家做了一些什么……让玩家自己点，不要你随便操作」

### Bug：`progress` / `status` 全是写死的

```ts
progress: save.task_taken.includes(tid) ? target : 0,   // ← 没领过永远 0，从不统计
status:   save.task_taken.includes(tid) ? 1 : 0,        // ← 永远 0 → 客户端画成"可领取"
```

**从来没有统计玩家做了什么** → 4 个任务进度全 0、却全带可领取标记（截图里那排绿色箭头）。
而且 `R12403` 只校验"有没有领过"、**不校验进度** → 进度 0 也能把奖励领走。

### 配置结构（`vip_data`）

| 分表 | 内容 |
|---|---|
| `#1` | 14 行，`lev 0~13`（0=屯长 … 13=大将军），各带 `attr`（全体攻/血）+ **`task_list`（4 个任务 id）** |
| `#2` | 239 行展示文案 |
| `#3` | **52 个任务** `{task_id, type, trigger_type, name, target, value, client_value, award}` |
| `#4` | 14 行 VIP 礼包 |

任务**按当前 `vip_lv` 取**：VIP0 看 `1,14,27,40`，VIP1 看 `2,15,28,41` … 阈值逐级递增。

### ★★★ 两种任务形态，别混（我在这踩了一次）

| 形态 | 例子 | `value` | `target` | 该返回 |
|---|---|---|---|---|
| **值型** | 「角色等级达到5级」`t9` | 5 | 5 | 当前值（等级=5） |
| **值型** | 「通关征战关卡3关」`t138` | 3 | 3 | 当前值（已通关数） |
| **值型** | 「总战力达到10万」`t11` | 100000 | 100000 | 当前值（战力） |
| **计数型** | 「1个武将**达到**20级」`t122` | **1** | **20** | 满足条件的**个数** |

⚠️ 我第一版把计数型也当值型，直接返回"武将最高等级" →
**1 级新号得到 `1 >= 1`（`value=1`）直接判定可领**，实测复现。
正确做法：条件阈值看 **`target`**，返回**达标个数**。
（`t123` 合成5星武将同理：统计"星级 ≥ target 的武将个数"。）

### 实现

照 `achieve.ts`（成就系统）的成熟模式 —— **两者 type 编码相同**（1/2/5/9 一致）：

| `trigger_type` | 统计什么 | 怎么算 | 形态 |
|---|---|---|---|
| 138 | 通关征战关卡数 | `hangup.passCount` | 值型 |
| 9 | 角色等级 | `player.row.lev` | 值型 |
| 11 | 总战力 | `computeFightCapacity()` | 值型 |
| 122 | 武将等级 | 「等级 ≥ target」的个数 | **计数型** |
| 123 | 5 星武将 | 「星级 ≥ target」的个数 | **计数型** |
| 130 | 过关斩将层数 | `adv.bestLayer` | 值型 |
| 120 | 名将招募次数 | `save.vip_cum.recruitFamous` | 计数型（累计） |
| 131 | 橙色及以上游历次数 | `save.vip_cum.travelOrange` | 计数型（累计） |
| 50 | 擂台挑战次数 | `save.vip_cum.arenaFight` | 计数型（累计） |
| 116 | 军团副本挑战次数 | `save.vip_cum.guildDungeon` | 计数型（累计） |

**累计计数**由各玩法调 `bumpVipTask(player, key)` 递增（`recharge.ts` 导出），
触发点：`recruit.ts`（名将招募）/ `travel.ts`（橙色游历）/ `arena.ts` / `guild.ts`。

`status` 改为**由进度决定**：`0` 进行中 / `1` 可领取 / `2` 已领取；
`onVipTaskTake` **新增进度校验**（`任务未完成（x/y）`）。

> ⚠️ 循环 import：`recharge.ts` ⇄ `hero.ts`/`role.ts`。
> `getHeroes` / `computeFightCapacity` **只在函数内调用**（不在模块顶层），已实测启动正常。

### 两处**语义存疑**（已按最合理方式实现，未编造）

| 项 | 现状 | 待确认 |
|---|---|---|
| `trigger_type=131`「**橙色**及以上游历」 | `travel_data#1` 只有名字（普通/精良/稀有/史诗/传说/不朽），**没有颜色字段**。按通用品质配色推断第 5 档为橙，现取 `rare_id >= 4` | 阈值对不对（改 `travel.ts` 的 `TRAVEL_ORANGE_RARE_ID` 一个常量） |
| `trigger_type=123`「**合成**1个5星武将」 | 配置里**没有"合成"玩法**，最接近的是升星 → 按"星级 ≥ 5 的武将个数"统计 | 原版指哪个玩法 |

### 实测（`server/tools/vipTaskTest.ts`）18 通过 / 0 失败

```
① 新号 vip_lv=0，任务 4 个（= VIP0 的 task_list）
② ★ 4 个任务 status 全是 0（不可领）—— 修前是 0,0,1,0
   「角色等级达到5级」进度=1（=角色等级），不是写死的 0
③ 进度没到就领 → 「任务未完成（1/5）」★ 修前会直接发奖
④ 设等级 6 → 进度 5/5，status=1（可领取，等玩家自己点）
⑤ 玩家点领取 → res=1，status 变 2，进度保留不清零
⑥ 再领 → 「该任务奖励已领取」
⑦ 把武将练到 20 级 → 「1个武将达到20级」进度 0 → 1，status=1，可领
```

> 测试里踩到的坑：`S20004`（武将升级）字段**只有 `{id}`**，没有 `times`；
> 升级消耗 `hero_exp` 的属性 id 是 **`-50`**（不是 13）、`coin` 是 **`-2`**
> —— 给错 id 会一直报"升级材料不足"。

## 6h. ★★★ 累计充值 `money` + 成长礼包数据源（用户截图那两个面板）

> 用户反馈（截图）：超值月卡/成长礼包面板「**累计充值0元**」、礼包显示「**该礼包不存在**」、
> 「我买了那些礼包还是已充值0，然后什么都买不了」

**两个独立的真 bug**，叠在一起。

### Bug A：`onCharge` **从来没加过 `RES_ATTR.money`**

客户端 `roleInfo.money` 读的是**资源属性**（`role.ts` 的 `pushRoleData`）：

```ts
money: getRes(player, RES_ATTR.money),     // RES_ATTR.money = -59
charge: getRes(player, RES_ATTR.money),
```

而 `onCharge` 原来只加 `save.total_yuan`（recharge 存档内部字段），
**从来没写 `money` 资源** → 客户端里累计充值**永远是 0**
→ 成长礼包面板 `getGrowGiftList(money)` 的 `t >= show_price` 全不满足 → 面板空/买不了。

> `bag.ts` 用**充值卡**时 `money` 和 `every_day_charge` **两件都加了**，`onCharge` 漏了 —— 两条路要对齐。

**修法**：

```ts
addRes(player, RES_ATTR.money, price);              // -59 累计充值
addRes(player, RES_ATTR.every_day_charge, price);   // -61 当日累计充值
save.total_yuan += price;
```

实测存档：`{"-59":648,"-61":648}`，`R12011.money = 648` ✅

### Bug B：成长礼包面板的数据源是 `grow_gift_data#1`，**不是 `welfare_data#3`**

我一开始把 `S30117`/`S30119` 接到了 `welfare_data#3`（`gift_type=103/104` 的 0/91~97），
**完全接错了**。真实情况：

| 面板 skin | 列表 | 购买 | `gift_id` |
|---|---|---|---|
| `RechargeGrowUpGiftItemSkin`（成长礼包） | `30116` | **`30117`** | **999xxx** |
| `RechargeGrowUpGiftNewItemSkin`（快速成长必备礼包） | `30118` | **`30119`** | **999xxx** |

客户端关键代码：

```js
// RechargeGrowUpGiftNewItem.onBtnClick
if (0 == this.info.gift_id) send30119(this.info.gift_id);           // 免费档
else { if (0 == growUpGiftOpenStatus) return showTips("活动已结束");
       WelfareCtrl.gInst().send30119(this.info.gift_id) }           // ★ 付费档也走 30119
```

`grow_gift_data#1` **28 行 = 两组各 14 行**：

| 组 | id | `opentime_max` | |
|---|---|---|---|
| 1 | 100001~100014 | `1590681599` = **2020-05-28** | 已过期 |
| 2 | 100015~100028 | `1893427200` = **2030-01-01** | 有效 |

两组是同一套档位（`gift_id` 999800/999999/… vs 999973~999986）。
**只发未过期的组**（`opentime_max > now`）。

### 三个校验字段（都能从配置直接读）

| 字段 | 含义 | 客户端显示 |
|---|---|---|
| `price` | **累计充值门槛** | 「累计充值N元（money/N）可购买」 |
| `present_price` | **元宝价格** | 那个金钱图标 + 数字（238/688/988…） |
| `purchase_time` | 限购次数（全部 = 1） | 「已售完」 |

免费档 = `price=0` **且** `present_price=0`（实测 `gift_id=999986`，奖励 `4×20万 13×10万 1000100×2`）。

### 实测（`server/tools/growGiftTest.ts`）14 通过 / 0 失败

```
① S30116 → 14 项，全是 999xxx（未过期组）
② S30118 → 同样 999xxx
③ 买付费档：没钱 → 「累计充值需满 6 元（当前 0 元）」（★ 不再是「该礼包不存在」）
   充 ¥648 后 → res=1 + 弹「恭喜获得」+ buy_times=1
④ 再买 → 「该礼包已售完」（purchase_time=1）
⑤ ★ R12011.money = 648（修前永远 0）
⑥ 免费档直接领 → res=1
```

### ★ 一个测试陷阱（值得记）

读「累计充值」要用 **`S12011`**（`pushRoleData` 发的就是 `R12011`）。
`12020` 在协议表里**没有 schema** —— 拿它读 `money` 只会得到 `undefined`，
而 `Number(undefined)` 打印出来是 `NaN`、`?? 0` 之后看着像 **0**，
**极易误判成"服务端没写入"**。我为此多绕了一圈。

## 6i. ★★ 头像框「使用中」可以同时出现好几个（`S12221`）

> 用户反馈（截图）：头像框列表里 **初出茅庐 / 声名卓著 / 一将功成 / 盛世庆典 四个同时带「使用中」印章**

### 根因：`R12221.arr[].state` 的语义是「**当前是否使用中**」，不是「是否拥有」

服务端原来给的是：

```ts
return { id, time: …, state: owned ? 1 : 0 };   // ★ 错：所有已拥有的都 =1
```

**客户端自己的处理器把语义写得很清楚**：

```js
// 戴上某个头像框后（scmd12222Handler）/ 解锁后（scmd12223Handler）
for (…arr…) { var s = e.arr[i]; s.id == t.id ? s.state = 1 : s.state = 0 }
```

**戴上后会把其它所有项的 `state` 清 0** —— 即 `state` 全程只能有一个 `1`。
而客户端渲染是 `this.setUsingStatus(1 == e.state)`（`ItemSlot.setUseStatus`）→ 直接决定那个绿印章。

> ★ `R12221` 协议里**没有 `cur_id`**（和头像 `12231` / 形象 `12241` 不同，它们带 `cur_id`），
> 所以"哪个在用"**只能靠 `state` 表达** —— 这点别想当然。

**修法**：`state: id === curFrame ? 1 : 0`，`curFrame = save.cur.frame`。

### ★ 顺带补上：头像框的「累计充值N元获得」自动解锁

`image_frame_data#1` 的 25 行里前 13 个（`10000000`~`10000012`）`desc` 是：

```
激活条件：累计充值 0 / 10 / 100 / 300 / 600 / 1000 / 3000 / 8000 / 15000 / 30000 / 50000 / 100000 / 200000 元获得
```

但 `image_frame_data` 的规则是 **`hasCond: false`**（没有 `cond1/cond2` 字段）
→ **服务端原来从来没做这个自动解锁** → 玩家充了钱，头像框还是锁的
（实测：该号 `money=316`，`10000001`(10元)/`10000002`(100元)/`10000003`(300元) 本该解锁，
但 `pushFrame` 只报 `owned`，而 `owned` 里只有活动发的几个）。

**修法**：`pushFrame` 里从 `desc` **解析阈值**（不硬编码），
`money >= 阈值` 就写进 `save.owned.frame`。

> 阈值用正则 `累计充值(\d+)元` 从配置读 —— 改配置就跟着变，不用改代码。

### 实测（`server/tools/lookFrameTest.ts`）3 通过 / 0 失败

```
① R12221 里 state=1 的只有 1 个（修前是 4 个）
② 换到 10000001 → R12222 res=1（修前「尚未解锁」），换后 state=1 的仍只有它
③ 存档核对：owned.frame 新增了 10000001(10元) / 10000004(600元) / 10000005(1000元)
```

> ⚠️ 测试注意：换装后服务端会**异步**经 `registerSystemPush('look', …)` 再推一次 `R12221`
> （`onWear` 里 `markSystemDirty`）。**立刻读会拿到改之前的列表** → 误判。要等一下。

### ★ 关于「钱数不够的应该是灰色的」—— **客户端没有这个灰显 API**

用户要求：「钱数不够的应该是灰色的」。查清了，**这是客户端的缺口，服务端无法用字段控制**：

| 项 | `ChangeHeadItem`（头像） | `ChangeFigureItem`（形象） | **`ChangeHeadBorderItem`（头像框）** |
|---|---|---|---|
| 灰显调用 | `headSlot.setGray(1==cond1 \|\| 2==cond1)` | `itemSlot.setGray(1==cond1 \|\| 2==cond1)` | **无 `setGray` 调用** |
| 协议字段 | `R12231` 带 **`cond1`/`cond2`** | `R12241` 带 **`cond1`/`cond2`** | `R12221` **只有 `{id, time, state}`** |

`ItemSlot.setGray(t)` 是存在的（作用在 `itemGroup.iconImg`），但头像框的 renderer **从没调它** ——
所以服务端没有任何字段能让某个头像框变灰。

**服务端已有的、能影响头像框显示的两件事**（都已正确）：

1. **`state`** = 是否"使用中" → 控制那个绿印章（本轮已修，只有一个 1）
2. **`time`** → 控制「剩余时间：永久 / N天」
3. 详情区由 **客户端本地配置** 渲染：`名称` / `激活条件(desc)` / `已充值: money元` /
   按钮在「更换」（已拥有）与「充值」（未拥有）之间切换 —— 见 `initHeadBorderInfo`
4. 列表**可见性**由客户端本地 `getHeadBorderList()` 按 **`show`** 过滤（不是灰显）：

   | id | name | `show`（可见门槛） | `desc` 解锁门槛 |
   |---|---|---|---|
   | 10000000 | 初出茅庐 | 0 | 0 |
   | 10000004 | 成王封侯 | 100 | 600 |
   | 10000005 | 出入将相 | 300 | 1000 |
   | 10000006 | 万人之上 | 600 | 3000 |
   | 10000007 | 四海君王 | 1000 | 8000 |
   | 10000009 | 九州至尊 | 8000 | 30000 |

   **`show` 比解锁门槛低一档** —— 所以"能看见但还不能用"是原版设计，不是 bug。

> **要真正做到"钱不够变灰"，只能改客户端本地包**（`ChangeHeadBorderItem.dataChanged` 里加
> `this.iconSlot.setGray(...)`）。客户端补丁机制是现成的（`server/data/client_patch/`），
> 但那属于**改客户端代码**，与"对齐原版行为"冲突，需用户确认后再做。

### ★ 测试污染与恢复工具（我造成的，已修）

为验证「累计充值」修复，我用充值/GM 给测试账号刷过钱 → 把
`money` 推到 **3200**（实际 1776）、`total_yuan` 推到 1490，
**头像框自动解锁按被推高的 money 结算** → 多解锁了 `万人之上`(3000)。

写了恢复工具（按用户规则「钱不够的不该已拥有」重算）：

```powershell
node tools/fix_test_account.js --money 1776          # dry-run，看会改什么
node tools/fix_test_account.js --money 1776 --apply  # 写入（之后要重启服务端）
```

**规则**：保留「非累计充值类」的框（活动送的）+ 阈值 ≤ 真实充值额的框；
撤销阈值超出的。当前佩戴的框若被撤销则退回初始框 `10000000`。

## 6j. ★★ 充值奖励「多领」与「今日再充0却显示可领取」

> 用户反馈（截图）：「你这奖励不对啊，我领取奖励充值变多了」
> + 弹窗显示「**今日再充 0 元宝** 即可领取每日首充豪礼」，却有「领取」可点

### 已确认并修复：`is_crg_award` 恒为「可领取」

```ts
// 原来（错）
private chargeAwardLeft(ctx, save) {
  return rows.filter((r) => !save.crgAwardGot.includes(Number(r.day))).length;
}
// 用法
is_crg_award: this.chargeAwardLeft(ctx, save) > 0 ? 0 : 1,   // 0 = 还有可领
```

`acc_day_charge_data#1` 有 **15 档**，而这个函数**只排除"已领过的"、完全没看门槛** ——
玩家只要没把 15 档全领完就恒 `> 0` → `is_crg_award` **恒为 0**（永远显示可领取/挂红点）。

**实测（测试账号 027）**：

```
chargeDays(累计充值天数) = ["2026-10-02"]  → 只有 1 天
crgAwardGot(已领)        = []
★ 现在真正可领 = 1 档（day=1）
★ 修前会算成  = 15        （恒 > 0 → is_crg_award 恒 = 0）
```

**修法**：与 `onChargeAward` 的实际发放条件对齐 ——

```ts
return rows.filter(
  (r) => save.chargeDays.length >= Number(r.day) && !save.crgAwardGot.includes(Number(r.day))
).length;
```

> 这也解释了一部分「奖励不对」：面板的信号与真实可领状态不一致，
> 玩家在"看起来能领"的时候点了，拿到的是**该档**（按 `chargeDays` 算，其实是对的），
> 但预期与结果错位。

### ⚠️ 尚未定位：那个「每日首充豪礼」弹窗是**独立活动面板**

| 事实 | 说明 |
|---|---|
| 文案「每日首充豪礼」「今日再充」**在客户端 JS 里搜不到** | 说明是**图片文字**（皮肤），不是代码里的字符串 |
| 也不是「每日充值礼包」面板（`RechargeDayGiftUi` / `30108`） | 那个的按钮是 `rechargeMoney(11/12/13)` + `send30115` |
| 与签到面板的 `charge_time`（累计充值**天数**）**不是同一套** | `charge_time` 是"充值过几天"，弹窗说的是"今日再充 N 元宝" |

**已定位的相关配置**：`activity_data#2` 里有
`{activity_id:1201, type:12, name:"累计充值(每日)"}`，
奖励在 `activity_acc_charge_data#1/#2`（按 `lower/upper` 分档 + `task_id_list`）。

**下一步怎么查**（留给下次）：
在浏览器 DevTools 的 WebSocket 帧里，看开这个弹窗时客户端发了哪条 `Sxxxxx`，
再拿那条协议号去客户端搜 `sendNNNNN` —— 这是唯一可靠的定位方式
（别再靠搜文案，文案在图里）。

## 6k. ★★★ 首充面板「领取」= 买 ¥648（我造成的严重 bug，已修）

> 用户反馈：「你这奖励不对啊，我领取奖励充值变多了」+「还是一样 领的元宝 然后我充值的数码又变多了」

### 定位过程（记下来，这是最有效的一次）

用户按我的指引打开了 **F12 → Network → WS → `10.235.33.84` → 消息**，
能看到二进制帧（`↑ Binary message 6 B` / `↓ 1.1 KB`）但 Chrome 不解析二进制。

于是我在网关加了一行**临时精准日志**（只记 `12302/12305/12306/12307/12404/12405`），
让用户点一下按钮 —— 立刻抓到：

```
[诊断] ← S12302 R12302 [已实现] type=3 reward_id=7
```

> ★ **这个手法值得复用**：与其让用户拷 hex，不如在服务端记一条精准日志。
> 网关本来就有 `this.log.debug(\`← ${cmd} …\`)` 全量追踪（`gateway.ts`），
> `LOG_LEVEL=debug` 也能开，但全量刷屏；**精准过滤那条更好用**。

### 根因：`chargeType` 和 `charge_data.type` **是两个东西**

客户端 `RechargeConst`：

```js
t.chargeType = { type1: 1, type2: 2, type3: 3 }      // ← 首充奖励档位
// RechargeFirstUi.btnClick（首充面板的「领取」）
var e = this.m_curModel.getRechargeConfigByType(RechargeConst.chargeType.type3);
this.m_curCtrl.send12302(RechargeConst.chargeType.type3, e.award_id)
```

配置 `charge_first_acc_data#1`：

| type | charge（今日需充） | award_id | 奖励位置 |
|---|---|---|---|
| 1 | 6 元 | `"1,2,3"` | `#2` id 1/2/3（三天） |
| 2 | 100 元 | `"4,5,6"` | `#2` id 4/5/6 |
| **3** | **18 元** | **`7`** | `#2` id=7 |

### ★★ 致命撞车

```
award_id=7  →  撞上 charge_data 的商品 id=7 = 普通充值(648元)
```

`onCharge` 只按 `charge_data` 查 `reward_id` → **把"领首充奖励"当成"购买 ¥648"**，
于是**玩家每点一次「领取」就真买一次 648 元**：元宝 +7778、累计充值 +648。

用户看到的「领的元宝」「充值额又变多了」「今日再充 0 元宝却能领」——
**全部由这一个 bug 解释**。

### 修法

在 `onCharge` **最前面**分流（绝不落到商品购买逻辑）：

## ★★ 第一版修法过头了 —— 判据不能只看 `type`

第一版写成"`type ∈ 1..3` 就拦"，`welfareTest` **立刻抓到回归**：

```
买每周礼包(12302 type=2 id=21 ¥30) → res=0「请领取第 3 天奖励」
```

因为客户端**买礼包**也发 `S12302 {type: <gift_type>, reward_id: <商品id>}`，
而 `gift_type` 的值域和 `chargeType` **重叠**（如 2）。

**正确判据：`(type, reward_id)` 这对是否真的命中首充配置** ——
`reward_id` 必须落在该 `type` 档 `charge_first_acc_data#1.award_id` 列表里：

```ts
const fcRow = data.records('charge_first_acc_data', '1').find((r) => Number(r.type) === chargeType);
const fcIds = String(fcRow?.award_id ?? '').split(',').map((x) => Number(x.trim())).filter((n) => n > 0);
if (fcRow && fcIds.includes(rewardId)) { this.onFirstChargeAward(...); return; }
```

命中不了就**继续走正常商品购买**。实测：`(type=3, reward_id=1)` 不再误判，正常购买成功。

> 💡 **教训**：`S12302` 的 `type` 是**多义字段**（首充档 / `charge_data.type` / `gift_type`），
> 单看一个字段一定会误判 —— 必须用**两个字段的组合**去匹配具体配置表。

```ts
if (chargeType >= 1 && chargeType <= 3) {
  this.onFirstChargeAward(ctx, player, chargeType, rewardId);
  return;
}
```

`onFirstChargeAward` 的四条校验：

1. 该档存在（`charge_first_acc_data#1` 按 `type`）
2. **今日累计充值 `every_day_charge` ≥ `charge`** ← 这是"钱不够不能领"的正解
3. 这条 `#2` 记录没领过（去重记在 `save.reward_his`，客户端 `is_reward_dfc` 也读它）
4. **越权校验**：`reward_id` 必须属于该档的 `award_id` 列表，否则归一到本档第一个

### 实测（`server/tools/firstChargeTest.ts`）11 通过 / 0 失败

```
① 今日未充值点「领取」→「今日累计充值需满 18 元（当前 0 元）」
   ★ 累计充值 0 → 0（修前真买 ¥648）  ★ 元宝 1000 → 1000（修前 +7778）
② 充够 18 元 → 领取成功 + 弹窗；★ 领奖不再加累计充值
③ 重复领 → 「该充值奖励已全部领取」
④ type=2（需100元）未达标 → 被拒，也没偷偷充值
⑤ 越权传别的档 reward_id → 不会发出
```

## 6l. ★★ VIP 任务「4 个全完成但进度条 0/4、也不升级」

> 用户反馈（截图）：4 个任务全部 3/3、5/5、1/1、2/2 且都标「已领取」，
> 但**进度条还是 0/4**、「四个完成应该会有提示让你升级到 VIP1 啊」，
> 而且「头上是大将军、下面却是屯长，对不上」。

### 两个独立的 bug

**① 任务列表按"充值 VIP"取，不是按任务进度取**

```ts
// 原来（错）
const lv = vipLevelOf(save);     // ★ 按累计充值额算出来的充值 VIP
const cfg = data.record('vip_data', '1', lv);
```

充值多的号 `vipLevelOf` 直接给 **13** → 列表变成 `vip_data#1[13]` 的 4 个**高阶**任务，
而 `task_taken` 里全是低阶任务 → **进度条恒 0/4、一个都点不了**。
（这也解释了"上面大将军、下面屯长"：外面那圈官职是充值 VIP，面板里应当显示**任务等级**。）

**② 完全没有"集齐 4 个 → 升下一级"的逻辑**

`onVipTaskTake` 原来只有 `task_taken.push(taskId)` + 发奖，**从来不改等级** →
4 个全领完等级也不动、进度条也不会变成"新一级的 0/4"。

### 修法

新增**独立**的 `save.vip_ach_lev`（任务等级 0~13，老存档 `??= 0`）：

- `onVipInfo` 的 `vip_lv` 改成发 **`vip_ach_lev`**（任务等级），充值 VIP 仍走 `pushRoleData.vip_lev`
- `onVipTaskTake` 末尾判断：本级 `task_list` 全部进过 `task_taken` → `vip_ach_lev += 1`
  （上限 `vip_data#1` 的最大 `lev`），并 `markDirty` + `pushVipAttr` + 记日志
- 升级后紧跟的 `R12401` 会把新等级的新任务列表推给客户端（进度条回到 0/4，但那是**下一级**的）

### 实测（`server/tools/vipLevelUpTest.ts`）7 通过 / 0 失败

```
① vip_lv=0，任务列表 = VIP0 的 1,14,27,40（不是高阶任务）
② 造齐条件后 4 个都变"可领取"(1) —— 进度条不再恒 0
③ 领完 4 个 → vip_lv=1，列表换成 VIP1 的 2,15,28,41，新任务初始 status=0
④ 只领 1 个不会升级（防误升）
```

> 顺带加了 GM 命令 **`设挂机关卡 {N}`**（设 `hangup.cur_id` 并把 `passCount` 补成 `N-1`），
> 用来造"通关 N 关"这类条件 —— 原来 GM 里没有能造通关数的命令。

## 6m. ★★ 武将进阶：60~80 那一段没有丢，但服务端漏了两条硬限制

> 用户反馈：「80级突破后才到五阶然后开始+2怒，你就直接60-100了吗，
> 中间的60-80被你吃掉了吗」

### 先给结论：**用户的观察完全正确，60~80 没被跳过**

`hero_data#lev_limit`（5 星为例，`wake_lev=0`）：

| stage | `lev_limit`（进阶上限） | `star_lev_limit`（星级上限） | 实际 |
|---|---|---|---|
| 0 | 30 | 100 | 30 |
| 1 | 40 | 100 | 40 |
| 2 | 50 | 100 | 50 |
| 3 | **60** | 100 | 60 |
| 4 | **80** | 100 | **80** ← 60 级突破到 stage4，在 60~80 之间练 |
| 5 | **100** | 100 | 100 ← **80 级突破到 stage5（五阶）** |
| 6 | 145 | 100 | 100 ← 星数卡住 |

`hero_data#stage` 的 `need_lev`（**按行序 = 从第 N 阶进阶**）：

```
[30, 40, 50, 60, 80, 100, 999999]
  ↑0   ↑1   ↑2   ↑3   ↑4    ↑5    ↑6
```
即 **stage4→5 需要 80 级** —— 与用户说的"80 级突破后才到五阶"**完全一致**。

天赋阶数由 `hero_talent_data#talent_level[10*star + stage]` 决定：
5 星 stage5 → `lv5` = 「五阶激活：基础怒气+2」✅ 对得上。

**客户端还有一条硬限制**（`getHeroIsCanStageUp`）：

```js
if (t.star == t.stage) return false;      // ★ 阶数不能超过星数
```

→ **5 星最多 5 阶**（所以到不了 stage6 的 145 级）。

### 服务端原来漏了两条

| # | 问题 | 后果 |
|---|---|---|
| ① | **没有 `stage <= star` 限制** | 5 星也能升到 stage6 |
| ② | `heroLevelLimit` **只读 `lev_limit`、没读 `star_lev_limit`** | 5 星 stage6 能练到 **145**（面板显示 100） |

### 修法

- `hero.ts` `onStageUp`：加 `nextStage > hero.star` → 回「进阶阶数不能超过星级（N 星最多 N 阶）」
- `hero.ts` `onStageUp`：加等级门槛 `needLevRows[hero.stage].need_lev`
  （⚠️ **索引是"当前阶"不是"目标阶"**，我第一版写错成 `[nextStage]`，测试立刻抓到）
- `fighting.ts` `heroLevelLimit`：返回 `min(lev_limit, star_lev_limit)`

### 实测（`server/tools/heroStageCapTest.ts`）4 通过 / 0 失败

```
stage 1 → 需 30 级 ✅   stage 2 → 40 ✅   stage 3 → 50 ✅
stage 4 → 需 60 级 ✅   stage 5 → 需 80 级 ✅   ← 用户说的那一步
stage 6 → 「进阶阶数不能超过星级（5 星最多 5 阶）」  ← 新增限制
等级上限 = 100（= min(100, star_lev_limit=100)）
```

### ⚠️ 仍未实现：**天赋加成完全没接**

`fighting.ts` 里写着：

```
+ 天赋 = hero_data.hero_talent_data（本服未实现，跳过）
```

配置和客户端读法都已查明（记在这里以免重复考古）：

- 表：`hero_talent_data`
  - `#talent`：981 行，键 **`100*base_id + level`**；行字段 `lev_limit / attr / wake_attr / dec`
  - `#talent_level`：105 行，键 **`10*star + stage`** → `level`（**天赋阶数**）
- 客户端：`gHTalentLevLs(star, stage)` → 阶数列表；`gHTLsByBidALev(base_id, level)` → 该阶配置；
  `gHTalentDLs` 里还要 `!(roleInfo.lev < h.lev_limit)`（`lev_limit` 多为空，250 行是 150）
- **需要补**：`heroAttrs()` 汇总时按 `(star, stage)` → 阶数 → `#talent[100*base_id+level].attr` 叠加

## 6n. 挂机里程碑奖励「左上角领不了」（配置一直都在，是我没找到）

> 用户反馈：「左上角这个领不了点了没反应」+ 截图显示「通关20关可领取」

### 根因：`reward_ids` 的语义搞反了，而且**根本没发奖励**

原代码（`hangup.ts`）：

```ts
// TODO: 里程碑奖励表未在客户端找到（reward_ids 的档位配置缺失），先记录已领取
save.reward_ids.push(id);        // ★ 只标记，什么都没发
```

表其实一直都在：**`main_guard_data#bossAwardData`（80 行）**，
`stage_id` = 通关关卡门槛（`1/5/10/15/20/25/30/40…`），`reward` + `reward_2` 是奖励。
用户截图那个「通关20关可领取」就是 `stage_id=20`。

### 客户端怎么用 `reward_ids`（`HangupCtrl.recvHangupBaseInfo`）

```js
var n = e.reward_ids;
if (n) {
  for (var o = 0; o < n.length; o++) this.m_gainStageIdGroup[n[o].id] = true;   // 已领取
  for (var h = 1; ;) {
    var p = this.m_curModel.getBossItemAwardData(h);      // 配置主键 = 序号 1,2,3…
    if (!p) break;
    var d = p.stage_id;
    if (!(d < e.cur_id || d == e.cur_id && (0 != this.m_needActiveChapterId || 1 == e.pass_all))) break;
    this.m_gainStageIdGroup[d] || (this.m_ungainStageIdGroup[d] = !0), h++;       // 未领取 → 可领
  }
}
```

→ `reward_ids` 装的是**已领取**的 `stage_id`（客户端拿它**排除**），
**不是**"可领取"的。（我一度想反了，记在这里免得再错。）

⚠️ 客户端**从不发 `S14104`**！它注册的是 **`R14104`**（服务端主动推），
由 `recvGetStageAwards` 处理（`res==1` 标记已领，`res==0` → `showErrorMsg`）。

### 修法

`onClaimMilestone` 现在：

1. `id` 必须在 `bossAwardData` 里
2. **`save.cur_id >= stage_id`**（真通关了才能领）
3. 没领过
4. **真正发 `reward` + `reward_2`**，回 `R14104 {res:1}`，重推面板 + `pushRoleData`

### 你号现状（查过存档）

```
cur_id（当前关）= 56
已领里程碑 reward_ids = [1,5,10,15,20,25,30,40,50]
已达标的档位         = [1,5,10,15,20,25,30,40,50]   ← 全都领过了
未领取的档位         = （空）
```

所以**当前无档位可领是正常的**；修复的效果在下次达到 `stage_id=60/70/…` 时会体现。

## 7. 实测

### 福利面板（`server/tools/welfareTest.ts`）23 通过 / 0 失败

```
① 每日签到
   cont_cycle=10 cont_days=0 is_sign=0 → 签到 res=1 → cont_days=1 is_sign=1 ✅
   签到弹了「恭喜获得」✅
② 月卡
   买超值基金(12302 type=8 id=81 ¥128) → 月卡 1 张 expire=1793502318 ✅
   领月卡每日奖励 res=1 + 弹窗 ✅
③ 礼包列表
   day_cycle=275 week_cycle=40 month_cycle=10（都 > 0，列表不再为空）✅
   成长礼包 8 个 / 进阶礼包 6 个 ✅
④ 成长基金
   grade=110 基金 46 档，达标 33 档 → 逐档领取 res=1 + 弹窗 ✅
   一键领取 res=1 ✅
④b 军团门槛
   充值够 30 元后不再被充值门槛拦（只剩「已在军团中」）✅
⑤ 充值发货
   买每周礼包 ¥30 → 弹窗 4 种道具 (2×300 2000135×1 1000080×4 2000022×1) ✅
   gift_list 记录 id=21×1 ✅
```

### 军团门槛（`server/tools/guildChargeGateTest.ts`）3 通过 / 0 失败

```
0 充值  → 「创建军团需要累计充值满 30 元（当前 0 元）」
充 ¥6   → 「（当前 6 元）」
充够后  → 建团成功
```

### 全量回归

```
welfare       23 通过 / 0 失败
freeGift      11 通过 / 0 失败   ← 新增（§9 免费礼包）
guildGate      3 通过 / 0 失败
simClient     76 通过 / 1 失败（预期，14102 推关进度）
systemSync     8 通过 / 0 失败
advAutoOpen    5 通过 / 0 失败
boss          24 通过 / 0 失败
walletSync     8 通过 / 0 失败
achieveStable  ✅ 持久化正常
```

处理器数 **173**（159 → 171 福利 → 173 免费礼包）；已实现协议 **176**，查询审计 32/32。

## 9. ★ 免费礼包（`S30117` / `S30119`）—— 补的缺口

### 症状

成长礼包面板里那一格**点了完全没反应**。

### 根因：服务端只注册了 `S30116` / `S30118`

```ts
reg.on(NProto.S30116, …pushGrowGifts(ctx, 103, R30116));
reg.on(NProto.S30118, …pushGrowGifts(ctx, 104, R30118));
// ★ S30117 / S30119 当时是死代码：只在充值发货后「回」包，从没被注册为「收」
```

客户端 `RechargeGrowUpGiftItem.onBtnClick`（成长礼包格子）：

```js
if (0 == this.info.gift_id) WelfareCtrl.gInst().send30117(this.info.gift_id);  // gift_id=0 → 领取
else { …; RechargeCtrl.gInst().rechargeMoney(this.info.gift_id) }              // 否则 → 充值购买
```

### ★★ 坑：`gift_id` 是**配置行 id**，不是"玩家购买记录 id"

我第一版把它理解成「玩家还没买过」，**错了**。真相在配置里：

| `welfare_data#3`（`gift_type=103`） | gift_id | price | 说明 |
|---|---|---|---|
| 免费档 | **0** | 0 | `cycle 1~9999`、`purchase_time 1`、`lev 1` |
| 付费档 | 91 | 6 | ¥6 / 238 元宝 |
| 付费档 | 92~97 | 30/68/128/328/448/648 | … |

**免费档的配置 `gift_id` 恰好就是 `0`** —— 所以客户端传 `gift_id=0` 是"**要那个 id=0 的礼包**"，
不是"我没买过"。判据是**查配置行**，不是猜状态。

> `gift_type=104`（进阶礼包）**没有免费档**（40 行全是 `price>0`，`gift_id` 3201~3218），
> 所以 `30119` 正常不会进来；仍按同一套逻辑处理，不特判。

### 回包字段（客户端模型层读法）

```js
scmd30117andler = function(t){
  for (…gift_list…) if (s.id == t.gift_id) { e = true; s.buy_times = t.buy_times }
  if (!e) gift_list.push({ id: t.gift_id, buy_times: 1 })
}
```

→ 必须回 `{res, msg, gift_id, buy_times}`。`buy_times` 给到 1，客户端那格就变"已购买"、不再发请求。

### 实现（`welfare.ts` → `onFreeGift()`）

按 `gift_id` 查配置行 → 校验是免费档（`price<=0`）→ 校验 cycle/lev → 按
`purchase_time` 限购 → 发奖 + `pushGainPopup` → 回包。

### 实测（`server/tools/freeGiftTest.ts`）11 通过 / 0 失败

```
① S30116 列表 8 项，含免费档 id=0，buy_times=0
② S30117 {gift_id:0} → res=1 gift_id=0 buy_times=1，弹「恭喜获得」
   奖励 1000100×2  4×200000  13×100000   （与配置 award 一致）
③ 再领一次 → res=0「该礼包已领取」（purchase_time=1）
④ 列表里免费档 buy_times 已变 1
⑤ 付费档 gift_id=91 → res=0「该礼包需要充值购买」（不能走免费通道）
```

## 10. 还没做的

- ~~超值基金 `charge_fund_data` 的 `fund_id=81/82` + 540 行每日奖励没接~~
  → **已完成**，见 §6f
- **限时/进阶礼包的活动时间**（`grow_gift_data#1` 的 `opentime_min/max`）现在是给远期值兜底
- `welfare_data#3` 里 `gift_type=110`（1 档 ¥18）没找到对应页签
- 头像框处的充值金额显示：客户端读 `12011.money`，已随 `total_yuan` 推送（`pushRoleData`）
- ★ **免费档的刷新周期**：`gift_type=103` 免费档 `cycle 1~9999` + `purchase_time=1`，
  目前按**永久一次**处理。若原版是**每日可领**（需看 1.00.87 老包或抓包确认），
  要改成按天重置 `growGiftBought['0']`
- ★ **超值基金的后续档期（`term_id` 1~8）没实现**：`charge_fund_data#2` 有 9 个 term
  （每个 30 天），现在买完固定用 `term_id=0`，**没有到期后切下一个档期的逻辑**。
  玩家领完 30 天后会停在"全部已领"，不会自动开新一期。要接需明确档期推进规则
  （按购买时间 + 30 天？按开服周期？）
- **4 个死处理器**：`look.ts` 的 `S12252/S12233/S12243`、`role.ts` 的 `S12031`
  在 `send.json` 里**没有 schema** → 框架会忽略；客户端也**不发**这几条。
  是历史残留，删掉可减少噪音（本轮没动，避免混入无关改动）
