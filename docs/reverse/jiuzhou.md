# 古迹冒险：九州秘境

> 用户指定顺序第 4 项的另一半。**结论：早就实现好了，本轮只修了两个 bug。**

## 1. ★ 它到底是什么

一开始按「古迹冒险 → 九州」去找一个独立系统，绕了不少弯路。**真相**：

九州秘境**不是独立玩法**，而是 **`dungeon.ts`（副本模块）里的 `type=7`**：

| 出处 | 内容 |
|---|---|
| `relics_adv_data#relicsAdv` | `type=2` → 九州秘境（`ra_bg_jz`，每日 0 点重置，**75 级**） |
| `dungeon_data#typeConfig` | `type=7` → **「秘境副本」**，`count=10`，`privilege_count=2` |
| `dungeon_data#baseConfig` | `type=7` 共 **40 关**（`1071001~1074010`） |
| `fairyland_data#secretArea` | **四大秘境**（type 都是 7） |
| 客户端 | `DailyDungeonCtrl.openFaMainUi()` → `ViewConst.faMainUi`（`fairyland.json`） |

> ★ **`dungeon.ts` 已经注册了 `S11004` / `S11001` / `S11005`**，
>   `idsOfType(type)` 会按 `type=7` 过滤，`checkConds` 也处理了 `week_day` 数组 ——
>   也就是说**九州秘境本来就能跑**，我一开始的判断「未开始」是错的。

## 2. 四大秘境（`fairyland_data#secretArea`）

| # | 名称 | 效果 |
|---|---|---|
| 1 | **大魏秘境** | 蜀国武将造成额外 **50%** 伤害 |
| 2 | **蜀汉秘境** | 吴国武将造成额外 **50%** 伤害 |
| 3 | **东吴秘境** | 群雄武将造成额外 **50%** 伤害 |
| 4 | **群雄秘境** | 魏国武将造成额外 **50%** 伤害 |

> 注意是**反克制**：打「大魏秘境」时**蜀国**武将加成，等于鼓励用克制的阵营。

**40 关分布**：每个秘境 10 关，难度档 `1~5`（简单/普通/困难/地狱…）

```
大魏秘境: 1071001(简单1, fc=650000) … 1071010(地狱2, fc=30000000)
蜀汉秘境: 1072001 … 1072010
东吴秘境: 1073001 … 1073010
群雄秘境: 1074001 … 1074010
```

- **回合上限 15**
- **进入条件**：等级 75 + **周几 `[1,5,7]`**（周一/周五/周日）+ 境界
- **奖励**：`award`（`20×100` + `1000230×1`）/ `first_award`（首通 `20×500`）
- **排名奖励** `secretAreaRank`（6 档：第 1 名 2000+300 … ）
- **购买次数**（`costConfig`）：第 1 次 50 元宝 / 2~6 次 100 / 7 次以上 150

## 3. 本轮修的两个 bug

### ① 「周7」显示错误

配置写 `week_day: "[1,5,7]"`，提示却显示 **「周一/周五/周7」**。

根因：星期名数组按 `0~6` 索引写的，而游戏用 **ISO 记法 `1~7`**。

```ts
// 修前
const names = ['周日','周一','周二','周三','周四','周五','周六'];   // 0~6
// 修后
const names = ['', '周一','周二','周三','周四','周五','周六','周日'];  // 1~7
```

**同时修了比较逻辑**：`Date.getDay()` 返回 **0=周日**，配置用 **7=周日**，不换算周日永远对不上：

```ts
const jsDay = new Date(ctx.world.now() * 1000).getDay();
const day = jsDay === 0 ? 7 : jsDay;
```

实测：
```
修前: 仅在 周一/周五/周7 开放
修后: 仅在 周一/周五/周日 开放
```

### ② ★★ `privilege_count` 被无条件加上（**和用户最初报的「非特权却多了次数」是同一类问题**）

`typeConfig` 里 `type=7` 配 `count=10, privilege_count=2`。
`limitOf()` 原来写成 `count + privilege_count` —— **不管有没有特权都 +2**。

```ts
// 修前
const vip = Number(t?.privilege_count ?? 0);
return base + vip;                        // 非特权也 +2 ❌

// 修后
const extra = this.hasTypePrivilege(ctx, type) ? Number(t?.privilege_count ?? 0) : 0;
return base + extra;                      // 只有持特权才 +2 ✅
```

特权映射（`typeConfig.vip_buy_privilege` → `PRIVILEGE` id）：

```ts
const PRIVILEGE_OF_FLAG: Record<string, number> = {
  jiuzhou_dungeon_buy: PRIVILEGE.jiuzhou,   // 73
};
```

### 实测

```
【无特权】type=7 剩余=10 上限=10      ← 修前是 12
【有特权】type=7 剩余=12 上限=12      ← 10 + 2 ✅
   type=2 上限=2 / type=3 上限=2 / type=4 上限=2   ← 其它类型不受影响
```

## 4. 新增 GM 命令

`获得特权 {giftId} [天数]` —— 用来验证「限次类系统只在持有特权时才加额外次数」
（秘境 +2、神器搜寻 +3、快速战斗 +3 都靠它）。

```
获得特权 73 30      → 九州特权 30 天
```

配套在 `recharge.ts` 加了 `grantPrivilege(player, giftId, days)`（已有的会**累加**，不覆盖）。

## 5. 回归

```
simClient        76 通过 / 1 失败（预期：14102 推关进度）
protocolAudit    31/31 通过
```

## 6. 还没做

- **秘境内的阵营加成（+50%）没进战斗数值** —— 需要战斗服务支持「按敌方秘境类型给某阵营加成」
- **秘境排行榜**（`secretAreaRank` 6 档奖励 + 15001 排行榜协议）
- **购买次数**（`costConfig`）虽然 `costOf` 有实现，但没验证过秘境档位
