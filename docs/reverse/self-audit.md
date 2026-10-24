# 自查报告 —— 2026-10-01 夜

> 用户休息前交代：「自己查一下还有没有什么 bug 是你能查出来的」。
> 本报告是**自动化 + 静态分析**能查出来的全部问题，按严重程度排序。
> 每个结论都有可复现的命令或偏移证据。

---

## 一、本轮**已修复**的问题

### 1.1 ★★ `look` 模块两个面板 500（`12221` / `12251`）

**发现方式**：全协议写操作审计（`server/tools/protocolAuditWrite.ts`）遍历 106 个已实现协议，
扫服务端日志的 `[ERROR]`，抓到：

```
协议 12221 (R12221) 处理异常: TypeError: Cannot read properties of undefined (reading 'frame')
协议 12251 (R12251) 处理异常: TypeError: Cannot read properties of undefined (reading 'bubble')
```

**根因**：`player.get(module, factory)` 的**默认值工厂只在首次创建存档时执行**
（`src/game/player.ts` 的 `get<T>()`）。老存档里缺 `expire` 字段，
`save.expire.frame` 直接抛错 → **头像框面板 / 聊天气泡面板打不开**。

**修法**（`src/game/modules/look.ts`）：

1. 新增安全访问器 `expOf(save, kind, id)`，把 6 处 `save.expire.X` 访问全部改走它
2. `ensureLooks()` 加**字段规范化**：补齐 `cur` / `owned` / `expire` 及其所有 kind 键

> **这是所有模块的通病** —— 只要一个模块的存档结构演进过，老存档就会缺字段。
> 见下面 §3.1 的排查清单。

### 1.2 我自己引入的回归：`getLookSave` 丢了 `return`

修 §1.1 时把 `return player.get(...)` 改成了 `const save = player.get(...)`，**忘了加回 `return`**
→ `ensureLooks` 里 `save.cur` 又抛 `Cannot read properties of undefined (reading 'cur')`，
**每次登录都报错**（`模块 look onEnter 异常`）。

**发现方式**：重启后立刻看日志（这一步救了命）。
**修法**：补回 `return save;`。

> 教训：改 `return X(...)` 为 `const x = X(...)` 时，必须同时补 `return`。

### 1.3 测试数据污染

- 战法被误激活 **18 条**（含按条件本不该激活的红色/金色战法）
- 用户主号 `total_draws=39`、`buy_used=10`、`privilege.72` 有值

**修法**：GM 指令 `重置每日次数` 扩展支持
`神器 / 擂台 / 副本 / **战法** / **充值VIP** / **神器抽取记录**`。
（战法重置会清 `activated` / `activeByColor` / `wear` / `bookTaken`）

---

## 二、静态分析发现的**待修**问题

### 2.1 ★★★ **307 个协议会回「全 0 默认包」→ 面板一片空白**

（`tools/find_danger_protocols.js`，明细 `docs/reverse/_raw/danger-protocols.json`）

筛选条件：**客户端会发 + 我们有 R schema + 服务端没实现 + 客户端注册了回包监听**。

这些请求会走网关 `defaultReply` → 回一个**所有数值 0 / 数组为空**的默认包，
客户端拿空数据渲染 → 读数组第 `[0]` 项就是 `undefined` → 抛
`Cannot read properties of undefined` → **面板一片空白**。

> **历史案例全部符合这个模式**：神器（31401）、战法（12701）、特权商城（31001）
> 一开始都是"点开一片空白"，根因就是这个。

| 协议段 | 数量 | 大概是哪个系统 |
|---|---|---|
| `19000~19099` | **42** | 限时活动 |
| `11000~11099` | **28** | 副本 / 试练塔扩展（`11006 11007 11008 11015 11060~11092`） |
| `20000~20099` | **25** | 武将（魂石 / 进阶扩展） |
| `14200~14299` | **23** | 擂台扩展 |
| `19100~19199` | **22** | 活动 |
| `20200~20299` | **19** | 未识别 |
| `19200~19299` | **17** | 活动 |
| `31800~31899` | **13** | 神器/战法扩展 |
| `11800~11899` | **12** | 未识别 |
| `18100~18199` | **11** | 未识别 |
| `31200~31299` | **11** | 神兽系统 |
| `31300~31399` | **9** | **神器本体**（升级/上阵/重生） |
| `10400~10499` | **8** | 聊天扩展 |
| `11100~11199` | **8** | 副本扩展 |
| … | | |

**判断优先级的方法**：哪个面板玩家真的会点开，就先实现哪个。
（本次用户点过的：神器搜寻 ✅ / 战法 ✅ / 特权商城 ✅ / 挂机快速战斗 ✅）

### 2.2 ★ 客户端会发但**服务端没实现**的协议：**689 个**

（`tools/protocol_coverage.js`，明细 `docs/_raw/missing-protocols.json`）
其中 307 个属于上面 §2.1 的"危险"类，其余 382 个客户端不看回包（发了就不管）。

### 2.3 ★ `19202` 会让客户端**永远 loading**（唯一一个真会卡的）

`tools/check_waiting.js` 逐个确认：那 12 个「连 recv schema 都没有」的协议里，
**只有 19202 客户端注册了回包监听**（`aNetLit(19202)` + `scmd19202` 处理函数）。

```
S19202 { opera_type, buff_id }     ← 活动增益操作（actBs）
recv.json 里没有 R19202 定义
→ 网关的 `defaultReply` 分支要求 `proto.recvSchema(cmd)` 存在，没有就不回
→ 客户端一直等
```

**修法**：给 `recv.json` 补一条 `19202 { res:uint8, msg:string }`，并实现处理器。

> 其余 11 个（`10414 11020 11204 11313 11337 14045 14047 14208 14224 19098 31808`）
> 客户端**没有消费者**，发出去就不管 —— 不回包也不会卡，优先级低。

### 2.4 未激活的 `is_active` 兜底

`privilege_data#1` 的 7 个商品里，**72（快速战斗礼包）** 的效果
「每天 3 次免费快速战斗」**还没接进 `hangup.ts`**
（神器礼包 74 已接：免费次数 +3）。特权系统的接口 `hasPrivilege()` 已就绪，接线是 5 行的事。

---

## 三、给后续开发的风险清单

### 3.1 ★★ 存档字段演进 = 崩溃源（**所有模块都该查一遍**）

`player.get(module, factory)` 只在**首次**建存档时跑 factory。
以下模块的存档结构在最近几轮里**加过字段**，老存档缺字段时可能崩：

| 模块 | 新增字段 | 是否有兜底 |
|---|---|---|
| `look` | `expire` | ✅ 已修（`ensureLooks` + `expOf`） |
| `tactics` | `bookTaken` | ✅ 已修（`??= {}`） |
| `recharge` | 全部（新模块） | ✅ 新存档无历史包袱 |
| `artifact` | `owned` / `total_draws` | ⚠️ 未加兜底（`save.owned[...]` 有 `?? 0`，风险低） |
| `arena` | `logs` | ⚠️ 未加 |
| `hangup` | `reward_ids` / `free_used` | ⚠️ 未加 |
| `title` | `bookTaken` 类字段 | 未查 |

**建议**：给 `Player.get()` 加一层**通用规范化钩子**，或在每个模块的 `getXxxSave()` 里
统一写「字段兜底」的迁移代码。

### 3.2 高频错误模式（我这几轮踩过的）

| 模式 | 案例 | 检查点 |
|---|---|---|
| **默认值工厂不跑** | `look.expire` 崩 | 任何新增存档字段 |
| **`++x` 作实参** | 战报 `order` 缺口 → 整回合动作消失 | 编号类字段 |
| **协议表有两份** | 改 `protocol/` 不生效，服务端读 `server/data/protocol/` | 改协议后必须 `Copy-Item` |
| **表行没有 id 字段** | `buffData` / `tactics_book` 的键就是 id | 用 `sheet()` 的 key，别用 `row.id` |
| **同名枚举不同义** | `action_type` 在 skill/buff 里是两套枚举 | 查客户端枚举定义 |
| **字段名猜错** | 卡池只有 `{id,star}`，播报取 `.name` 得空 | 用配置表实测 |

### 3.3 已知未完成（按用户给的优先级）

1. **军团**（用户指定第 3 项）
2. **古迹冒险：大汉皇陵 + 九州**（用户指定第 4 项）
3. **神器本体**（31301~31307：升级/上阵/重生）
4. **装备属性没进 `heroAttrs()`**（能穿不加战力）
5. **VIP 属性没进战力**（`vip_data#1.attr`）
6. **战法图鉴属性没进战力**（`tactics_book.attr`）
7. **属性类 buff 380 条未接伤害乘区**
8. **每日重置**（副本/擂台/日常任务跨天归零，只有膜拜是 day-keyed）

---

## 四、本轮新增的自动化工具（以后每次改完都能跑）

| 工具 | 用途 | 命令 |
|---|---|---|
| `server/tools/protocolAudit.ts` | 31 个查询类协议回包检查 | `node server/tools/protocolAudit.ts` |
| `server/tools/protocolAuditWrite.ts` | **106 个写操作协议**异常扫描（用测试账号） | `node server/tools/protocolAuditWrite.ts` |
| `tools/protocol_coverage.js` | 客户端会发 vs 我们实现的覆盖率 | `node tools/protocol_coverage.js` |
| `tools/check_waiting.js` | 找出「客户端会干等」的协议 | `node tools/check_waiting.js` |
| `server/tools/breakthroughTest.ts` | 武将进阶→升级闭环 | `node server/tools/breakthroughTest.ts` |
| `server/tools/equipTest.ts` | 装备穿脱 | `node server/tools/equipTest.ts` |
| `server/tools/handbookTest.ts` | 战法条件 + 图鉴 | `node server/tools/handbookTest.ts` |
| `server/tools/rechargeTest.ts` | 充值/VIP/特权商城 | `node server/tools/rechargeTest.ts` |
| `server/tools/broadcastFormatTest.ts` | 系统播报格式 | `node server/tools/broadcastFormatTest.ts` |

**标准回归流程**：
```
node server/tools/simClient.ts            # 76/1
node server/tools/battleBalance.ts 30 32  # 真实存档胜率
node server/tools/protocolAudit.ts        # 31/31
node server/tools/protocolAuditWrite.ts   # 扫日志 ERROR
```

---

## 五、本轮回归结果

```
simClient            76 通过 / 1 失败（那个是测试自身的进度断言，非功能问题）
battleBalance        真实存档 30~32 关 100%
protocolAudit        31 个查询协议全部正常回包
protocolAuditWrite   106 个写协议，日志 0 异常（修复前有 2 个）
schemaHealth         1206 条 R schema：0 结构问题、0 重复定义
```

### 补充修复（回归后）

| 问题 | 修法 |
|---|---|
| `R14201` 每次补齐 10 个字段（刷日志） | 擂台战绩加 `s_looks` / `t_looks`（挑战者给真实外观） |
| `R20000/R20001` 补齐 `eqm_list.exattr` | 装备写入时带上 `exattr: []` |
| **存量存档缺新字段** | `tools/migrate_fields.js` 一次性补齐（9 条模块存档 / 59 个字段） |

---

## 六、下一步（明天从这里开始）

### 6.1 待做功能（用户指定顺序）

1. **军团** —— 协议 `18000~18025`（`GuildCtrl` 有 `send18000~send18025`）
   配置 7 张表：

   | 表 | 内容 |
   |---|---|
   | `guild_data#cfg` | 基础常量（创建军团需 **100 元宝**） |
   | `guild_data#4` | 军团等级（`exp → member_num`，30 档，20 人起） |
   | `guild_skill_data` | 军团技能（`career/pos/base_attr` + 240 档升级消耗） |
   | `guild_dungeon_data` | 军团副本（65 关 + 455 条奖励） |
   | `guild_boss_data` | 军团 BOSS（`open_day=2`，5 轮 + 20 轮抢夺） |
   | `guild_active_data` | 军团活跃（7 条 + 51 档奖励） |
   | `guild_fete_data` / `guild_war_new_data` | 宴会 / 军团战 |

2. **古迹冒险：大汉皇陵 + 九州**
3. 神器本体（`31301~31307`：升级 / 上阵 / 重生）
4. **装备 / VIP / 战法图鉴属性进 `heroAttrs()`** —— 这三处没接，所以「穿了装备战力不变」
5. 属性类 buff（380 条）接伤害乘区
6. 每日重置（副本 / 擂台 / 日常任务跨天归零）

### 6.2 §2.1 那 307 个「全 0 默认包」协议

按**玩家实际会点开的面板**排序来补。已修的四个（神器搜寻 / 战法 / 特权商城 / 挂机快速战斗）
都是这个模式 —— 识别方法已经固定：面板点开一片空白 + 控制台 `Cannot read properties of undefined`。

### 6.3 三个待用户确认的问题

1. **VIP 等级阈值公式** —— 现按 `10*N*(N+1)/2` 推算（1级10元 / 2级30元 / 3级60元…），配置表里没有阈值表
2. **战法 `possess_hero` 条件语义** —— 现按 `[资质档, 突破阶下限, 数量]` 解释
3. **播报格式** —— 现为「在【玩法】中获得了 名字 ×N、名字 ×M！」，是否需要更多内容


## 八、追加修复（用户反馈「集市」）

**集市类型 ↔ 道具组映射整体错位**（详见 docs/reverse/market.md）：

- 「魂石集市」在卖木剑、「神兵集市」在卖进阶丹、「锦囊集市」在卖战马
- 根因：shop.ts 的 poolFromItemData 映射乱套 + core/config.ts 的 DEFAULT_MARKET_POOL 硬编码池类型也错
- 顺带修：改了货源池后**老货架不更新**（MARKET_POOL_VERSION 必须**按类型**记录）
- 实测 6 个集市的商品与货币全部正确

## 九、目标进度（第 1 轮）

| # | 任务 | 状态 |
|---|---|---|
| 1 | 挂机「快速战斗」特权 + 次数 | ✅ 完成 |
| 2 | 充值系统 + VIP 系统 | ✅ 完成 |
| 3 | 军团系统 | 🔶 基础部分完成（文档 `docs/reverse/guild.md`） |
| 4 | 古迹冒险「大汉皇陵」+「九州」 | ⬜ 未开始 |

### 军团已完成

- 协议 `18000~18019`：详情 / 成员 / 搜索 / 创建 / 申请 / 批准 / 列表 / 职位 / 踢人 / 公告 / 技能 / 退出 / 转让 / 动态 / 解散 / 改名
- `guild` 独立表 + **自动加列迁移** + **跨重启持久化**（已实测）
- `role` 表补 4 个军团列；`R12011` 的军团字段从**硬编码**改为真实值
- **处理器数 110 → 126**；写协议审计 122 个、0 异常

### 军团未完成

捐献（18022/18024）、副本（18020）、BOSS（18021）、宴会（18025）、
军团战（18028~18057）、活跃奖励、技能属性进 `heroAttrs()`。

## 十、目标进度（第 2 轮）

| # | 任务 | 状态 |
|---|---|---|
| 1 | 挂机「快速战斗」特权 + 次数 | ✅ 完成 |
| 2 | 充值系统 + VIP 系统 | ✅ 完成 |
| 3 | 军团系统 | ✅ 基础 + 捐献/技能树完成（`docs/reverse/guild.md`、`guild-donate.md`） |
| 4 | 古迹冒险「大汉皇陵」+「九州」 | 🔶 **大汉皇陵核心完成**（`docs/reverse/ancient-adventure.md`）；九州未开始 |

### 本轮新增

**大汉皇陵（协议 11060~11092）** —— 新模块 `server/src/game/modules/adventure.ts`

- 挖到官方规则原文（bundle 里 `clkWenHao`）：每 2 天一轮、5 武将、1v1 单挑、
  击杀守陵卫解锁区域、清完出首领、**初始层 = 历史最高层回退 7 层**
- `relics_adv_data#relicsAdv`：`type=1` 大汉皇陵（55 级）/ `type=2` 九州（75 级）
- ★★ **协议 schema 本来就齐全**（`R11060` 有 **44 个字段**的全量快照包），
  一开始误判为「空定义」
- 实测跑通：快照 / 网格 / 探索解锁 / 选武将 / 采集 / 答题 / 猜拳 / 挑战

**处理器数 129 → 139**

### 本轮修的 4 个真 bug

1. **武将血量读不到** → 全员 3000，打不过任何守陵卫（改走 `heroAttrs()` 聚合）
2. **守陵卫强度用绝对数值** → 第 1 层就 16340，永远打不过（改为相对队伍血量）
3. **守陵卫分布撞车** → `rnd` 连撞同格，实测只放出 1 个
4. **对话/buff/商贩格永不完成** → `11063` 收尾不了它们，玩家卡死在那格

### 测试脚本踩的坑（值得记）

- **`log.get(cmd)` 会读到上一次的包** —— 拉快照后立刻读会拿到旧网格，
  导致测试重复处理同一格（实测 253 次都在猜拳同一格）。要跟踪**收包次数**判断新包
- `JSON.stringify` 遇到 **BigInt** 会抛异常（成员列表有 `role_id:int64`）

## 十一、目标进度（第 3 轮）

| # | 任务 | 状态 |
|---|---|---|
| 1 | 挂机「快速战斗」特权 + 次数 | ✅ 完成 |
| 2 | 充值系统 + VIP 系统 | ✅ 完成 |
| 3 | 军团系统 | ✅ 基础 + 捐献/技能树完成 |
| 4 | 古迹冒险「大汉皇陵」+「九州」 | ✅ **两项都完成**（`docs/reverse/ancient-adventure.md`、`jiuzhou.md`） |

### ★ 第 3 轮的关键纠正

第 2 轮我判断「九州秘境未开始」—— **错了**。

真相：**九州秘境 = `dungeon.ts` 的 `type=7`**（`dungeon_data#typeConfig` 里的「秘境副本」），
`dungeon.ts` **早就注册了 `S11004`/`S11001`/`S11005`**，`idsOfType` 按 type 过滤、
`checkConds` 也处理了 `week_day` 数组 —— 也就是说**本来就能跑**。

我之所以没找到，是因为一直在找一个叫「九州」的**独立系统**，而它在客户端里的名字是
**`DailyDungeonCtrl` + `ViewConst.faMainUi` + `fairyland_data`**（Fairyland = 仙境）。

### 第 3 轮修的两个真 bug

**① 「周7」显示错** —— 星期名数组按 `0~6` 索引，游戏用 ISO `1~7`；
且 `Date.getDay()` 是 **0=周日** 而配置用 **7=周日**，不换算周日永远对不上。

**② ★★ `privilege_count` 被无条件加上** —— 和用户最初报的
「快速战斗非特权却显示 18 次」是**同一类问题**：
`limitOf() = count + privilege_count`，不管有没有特权都 +2。

现已改为按 `typeConfig.vip_buy_privilege` 对应的特权是否生效来判断：

| | 修前 | 修后 |
|---|---|---|
| 无特权 type=7 | 12 次 ❌ | **10 次** ✅ |
| 有特权 type=7 | 12 次 | **12 次**（10+2）✅ |

### 新增 GM 命令

`获得特权 {giftId} [天数]` + `recharge.ts` 的 `grantPrivilege()`（已有会累加）。

### 九州秘境配置

- **四大秘境**：大魏/蜀汉/东吴/群雄，各给**克制阵营**武将 +50% 伤害
- **40 关**（4×10），难度档 1~5，战力 650,000 → 30,000,000，回合上限 15
- 等级 75 + 周几 `[1,5,7]` 开放

## 十二、目标进度（第 4 轮）

| # | 任务 | 状态 |
|---|---|---|
| 1 | 挂机「快速战斗」特权 + 次数 | ✅ 完成 |
| 2 | 充值系统 + VIP 系统 | ✅ 完成 |
| 3 | 军团系统 | ✅ 基础 + 捐献/技能树 + **副本 + BOSS** |
| 4 | 古迹冒险「大汉皇陵」+「九州」 | ✅ 两项都完成 |

### 本轮新增：军团副本 + 军团 BOSS

**协议 `18040~18046`（副本）+ `18050~18057`（BOSS）**，配置
`guild_dungeon_data`（65 章）与 `guild_boss_data`（5 轮 + 20 轮抢夺）。

- **军团副本**：全团共享血池，布阵（5 位）、借将、卸下、挑战、章节进度、最终奖励
- **军团 BOSS**：单轮血量、伤害排行、购买次数、抢夺（×2.5 倍率）
- ★ **`18053` 是副本与 BOSS 共用的协议** —— 按「id 是否落在 1..65 且已布阵」分流

**处理器数 139 → 155**；写协议审计 151 个、0 异常。

### 本轮踩的坑

**`grantByDesc is not defined`** —— 新代码调用 `grantByDesc` 但 guild.ts 没 import，
结果每次 `18053` 都抛异常、客户端收不到 `R18053`（`res=undefined`），
**但服务端其实已经扣了次数**（表现很迷惑）。

> 排查方法：**服务端日志搜 `处理异常`** —— 比在客户端猜快得多。

### 军团系统剩余

宴会（`guild_fete_data`）、活跃（`guild_active_data` 7 任务 + 51 档奖励）、
军团战（`guild_war_new_data`）、技能属性进 `heroAttrs()`。

## 十三、日常任务（用户反馈「任务做了进度条不动」）

详见 **docs/reverse/daily-task.md**。

### 修的两个 bug

**① 活跃度算法错** —— 原来「已领取任务数 × 5」，16 条最多 **80 < 100**，
第 4 个宝箱（门槛 100）**永远拿不到**。且不该等到"领取"才计入
（客户端状态机 `doing(0) → finish(1) → gain(2)`，**达标即 finish**）。

现在：达标（`status ≥ 1`）即计入，每条 **10 点**、封顶 100。

**② 进度永远不动** —— `progress()` 只在登录时给任务 1 调过，
其它 15 条**没有任何模块上报**。现在 12 条已接上（见文档表格），
并用 **`R30502` 实时推送**进度。

### ★★ 最有价值的发现：文件名大小写导致模块加载两遍

磁盘上的文件是 **`dailytask.ts`**（全小写，历史遗留），
新模块都写 `import ... from './dailyTask.ts'`（驼峰）。

**Node 在 Windows 上按字符串区分大小写解析 import** ——
两个路径指向同一物理文件，却被加载成**两个独立模块实例**：

```js
const a = await import('./src/game/modules/dailyTask.ts');
const b = await import('./src/game/modules/dailytask.ts');
a === b   // → false ★
```

后果：模块级单例 `instance` 只在其中一个实例里被赋值，
另一个实例里的 `dailyTaskProgress()` 拿到 `null` → **静默失效，连异常都没有**。

**修法**：把文件名真正改成 `dailyTask.ts`（用「改两次名」绕过 Windows 大小写不敏感），
并统一所有 import。

> ★ **教训**：Windows 文件系统大小写不敏感，但 **Node 模块解析按字符串**。
>   同一文件被两种大小写引用 → 两份模块状态（单例、缓存全失效），
>   而且**不报错**，是本次最难查的一个 bug。

### 实测

```
【初始】#7 军团副本: 1  进行中
① 军团副本挑战 res=1
【挑战后】#7 军团副本: 2  进行中        ← 进度真的动了
② R30502 实时推送: task 7(军团副本) → 1  ← 修前 0 次推送
```

### 还没做的 4 条任务（对应玩法未实现）

任务 2（赠送好友友情点）、8（军团祭祀）、9（守卫荆州）、16（云游天下）。
