# 神器搜寻 / 战法 —— 从"一片空白"到可用

> 用户截图：神器、战法面板**一片空白**，控制台报
> `TypeError: Cannot read properties of undefined (reading 'num_bas')`（`default.thm` 的 `showView`/`updateView`）。
>
> **根因**：这两个系统的协议**根本没实现**，走的是网关的**默认兜底**
> （`makeDefaultResponse`：数值全填 0、数组填空）→ 客户端拿到的 `progress_list` / `tactics_list`
> 是空数组，渲染时读不到字段就抛异常 → 面板空白。

## 1. 神器（搜寻神器）—— 协议 31401 / 31402

### 客户端用法（bundle @1899686）

```js
var e = this.m_curCtrl.scmd31401Data,                       // R31401
    i = this.m_curModel.getGodAnimalLottoLossConfig();      // search_artifact_data#1
this.numLab.text = StringUtil.format("元宝抽取次数：[0]/[1]", e.left_buy_times, i.gold_times);
this.activeLab.$setVisible(1 != e.active);
```

### 协议

```
S31401 { }                       → R31401 { left_free_times:uint8, next_free_time:int32, left_buy_times:int16, active:int8 }
S31402 { type:uint8, times:uint8 } → R31402 { res, msg, module, times, left_free_times, next_free_time,
                                              left_buy_times, item_list[{base_id,num}] }
```

### ★ 容易搞错的地方：`type` 恒为 1

客户端 `GACtrl.selLtType` 初始值就是 1 **且从不修改**，免费/元宝的区别在**资源**上：

```js
// 客户端按钮逻辑（@1900903 / @1901501）
h = findGoodsNum(1000240)              // 神器罗盘数量
h >= 消耗数量          → m_single_type = 0   // 用罗盘
else left_buy_times > 0 → m_single_type = 1   // 用元宝
```

### 消耗（`search_artifact_data#1`，档位按 `lev_min~lev_max`）

| 项 | 值 |
|---|---|
| `free_times` | 3（每天免费搜寻次数） |
| `gold_times` | 10（每天元宝搜寻次数上限） |
| `single_item_loss` / `multi_item_loss` | 罗盘 `1000240` × 1 / × 10 |
| `single_gold_loss` / `multi_gold_loss` | 元宝 `2` × 220 / × 2000 |

抽取池 = `search_artifact_data#4`（102 行，`prob` 加权）。

### ★ 免费搜寻是正常的（排查记录）

用户反馈「免费次数消耗了却不掉落」。实测（新账号）：

```
抽取前: 免费 3 元宝次数 10
免费单抽 #1: res=1 抽到 锻器石 x30000
免费单抽 #2: res=1 抽到 14040010 x2      ← 神器碎片，真东西
免费单抽 #3: res=1 抽到 锻器石 x20000
抽取后: 免费 0（正常扣减）
背包验证: 锻器石 65000 ✓ 真进背包了
```

**原因**：当天次数已用完 → `res=0 msg=搜寻次数不足`，看起来像"消耗了不掉落"。
GM 指令 **`重置每日次数 [神器|擂台|副本]`** 可以重置。

### ★★ 但发现一个真 bug：抽取池概率合计 **200%**（不是 100%）

`search_artifact_data#4` 的 `prob` 加起来是 200%。原来的实现

```ts
let picked = pool[pool.length - 1];        // 初值 = 池尾
for (const r of pool) { acc += r.prob; if (roll <= acc) { picked = r; break; } }
```

在"没命中任何一条"时会**静默返回池尾那一条** → 把最后一条的概率放大到约 50%，掉落分布全错。

**修法**：逐条累加、命中即止，**累加完还没命中就重摇（最多 3 次）**；
三次都没命中就**不发东西**（而不是白送池尾那条）。

### 实测（`server/tools/artifactTest.ts`）

```
① R31401: left_free_times=3 left_buy_times=10    ← 原来全是 0
② 十连: res=1  抽到 10 件
     14040010 x2 / 14040040 x2 / 14040020 x1 / 14040050 x1（神器碎片）
     63 x30000 / 1000260 x5
③ 抽取后 left_buy_times=10→0（元宝次数正确扣减）
```

## 2. 战法 —— 协议 127xx

客户端 `TacticsCtrl`（@1250443）用到的协议：`sd12701` ~ `sd12710`。

```
S12701 {}                              → R12701 { tactics_list[{base_id,status}],
                                                   progress_list[{color,active_num,active_num_max,progress,target,loss[{base_id,num}]}] }
S12702 { color:int8 }                  → R12702 { res, msg, base_id }        激活一个战法
S12703 { hero_id, pos }                → R12703 { res, msg, hero_id, pos }   切换某武将某位
S12704 { hero_id }                     → R12704 { list[{base_id,hero_id,hero_name,pos,is_suit}] }
S12705 { base_id, hero_id, pos }       → R12705 { res, msg, base_id, hero_id, pos }
```

### 配置（`tactics_data`）

| sheet | 内容 |
|---|---|
| `#base_data` | `open_lev = 95`（战法开启等级） |
| `#tactics_data` | 50 行：`tactics_id / color / suit_hero / max_wear / attr / talent_id / power / desc` |
| `#tactics_room` | 50 行：`tactics_id / color / weight` ← **激活池** |
| `#tactics_wake` | 50 行：`color / active_cond / loss` ← **激活消耗** |
| `#tactics_book` | 14 行：图鉴 |
| `#tactics_lock` | 3 行：解锁条件 |

### 实测（`server/tools/tacticsTest.ts`）

```
① R12701: 进度档位非空（原来 progress_list 是空数组）
② 激活三次 → 8000112 / 8000210 / 8000309
③ 穿戴: res=1  base_id=8000112 pos=1
④ R12704: [{base_id:8000112, hero_id:1, hero_name:"曹休", pos:1, is_suit:1}]
```

## 2.5 ★★ 用户反馈的两个问题（已修）

### 问题 1：「没达成目标也能获取」—— 没校验 `active_cond`

`tactics_wake` 每一档都有激活条件：

```json
"1003": { "color": 4, "active_min": 2, "active_max": 2,
          "active_cond": { "possess_hero": { "0": "9", "1": "0", "2": "3" } },
          "loss": { "0": { "type":"loss", "label":"item", "base_id":8000900, "num":10 } } }
```

`possess_hero` 三个数字（由 50 行配置的取值规律得出）：

| 位 | 含义 |
|---|---|
| `[0]` | 武将**资质档**（9 / 10，对应 `heroBase.star`） |
| `[1]` | **突破阶段下限**（`hero.stage`） |
| `[2]` | **需要的数量**（1 / 3 / 6 / 9 … 逐档递增） |

消耗是**战法石 `8000900`**，逐档 10 → 120。原来两样都没校验，所以点一下就能"全部激活"。

### 问题 2：「图鉴没有」—— 12708/12709 没实现

```
S12708 {}             → R12708 { book_list[{base_id,status,tactics_list[{base_id}]}] }
S12709 { base_id }    → R12709 { res, msg, base_id }
S12710 {}             → R12710 { list[{hero_id}] }   已穿戴战法的武将
```

★ **`tactics_book` 的每行没有 `base_id` 字段**，键名就是 `handbook_id`
（字段只有 `handbook_id / handbook_name / tactics_id_list / attr / power`）
→ `base_id` 必须从 sheet 的 key 取，用行内字段会得到 `NaN`。

`status`：`0` = 未集齐 / `1` = 可领取 / `2` = 已领取。
图鉴奖励是 `attr`（如 `{11:10000, 13:1000, 22:500}`）+ `power`（12000）。

### 问题 3（顺带发现）：`already` 用了全局计数

原来 `const already = Object.keys(save.activated).length` 把**所有品质**的激活数
当成该品质的档位序号 → 一旦激活过 14 条，其它品质就被判成"已全部激活"。
改为只数该品质：`activatedInColor`。

### 实测（`server/tools/handbookTest.ts`）

```
① 激活条件校验（color=5 红色）:
   res=0  msg=需要 4 个「资质10·0阶以上」的武将（当前 0）
② R12708 图鉴 14 条:
   图鉴1: status=1 战法=[8000101,8000102,8000103]
   图鉴5: status=0 战法=[8000201,8000202,8000203]
③ 领取图鉴1: res=1 → status 变 2（已领取）
```

### 播报文案规范（用户反馈"应该写的更清楚"）

**必须说清三件事**：在哪个玩法、抽了什么（名字 + 数量）、单抽还是十连。
而且**一次抽取只播一条**（十连抽到同一样东西会命中多次，逐次播报会刷屏 → 合并同类）。

| 修复前 | 修复后 |
|---|---|
| `在【搜寻神器】中获得了 神器元魂 ×3！`<br>`在【搜寻神器】中获得了 神器元魂 ×3！`<br>`在【名将招募】中获得了 5★ ！` | `在【搜寻神器】十连搜寻中获得了 昆仑镜碎片 ×3、女娲石碎片 ×2！`<br>`在【名将招募】中获得了 5★ 关羽 ×1、5★ 张飞 ×1！` |

两个具体 bug：

1. **招募播报名为空** —— 卡池对象只有 `{id, star}`，`pick.name` 是 `undefined`。
   修法：`pool()` / `roll()` / `pickStar()` 三处签名都加上 `name`，从 `hero_data.heroBase` 带出。
2. **刷屏** —— 神器播报原来在循环内逐条发。改成收集到 `rareGot`（`Map<base_id, {name,num}>`），
   循环结束后**合并成一条**；招募同理（`fiveStars` 数组合并成一条）。

## 3. 系统播报（聊天面板「系统」页签）

用户反馈「抽到整只神器 / 五星武将应该在聊天里播报」。

### 频道号 = **101**

```js
// MsgEumn.ChatChannel（bundle @5565270）
t[t.System=101]="System"   // 另有 Mix=0 World=1 Team=2 Guild=4 Private=5
                           // MixWorld=8 Recruit=13 Province=14 Kfgcz=15 realm=16
```

客户端 `ChatCtrl.On10400` **直接按 `channel` 归类**（`n.prefix = n.channel`），
所以服务端推一条 `R10400 { channel: 101, msg }` 就落在「系统」页签。

### 实现

`chat.ts` 导出：

```ts
export const CHAT_CHANNEL_SYSTEM = 101;
export function broadcastSystem(ctx: GameContext, msg: string, name = ''): void
```

调用点：

| 事件 | 触发条件 | 播报文案 |
|---|---|---|
| 神器搜寻 | 抽到 `item_data.color >= 4` | `在【搜寻神器】中获得了 <font color='#ffba00'>炼妖壶碎片</font> ×2！` |
| 武将招募 | 抽到 **5 星**武将 | `在【战将招募】中获得了 <font color='#ffba00'>5★ 曹操</font>！` |

> 神器那边**只有 4 色及以上才播报**（避免白装刷屏），与客户端 `scmd31402Handler`
> 里 `4 == l.color` 的特殊动画判定一致。

### 实测（`server/tools/broadcastTest.ts`）

```
抽取 #2: res=1 抽到=[{"base_id":14040010,"num":2}]
收到 1 条聊天包:
  channel=101 name=播64965 msg=在【搜寻神器】中获得了 <font color='#ffba00'>炼妖壶碎片</font> ×2！
✅ 系统频道(101)播报已生效
```

## 3.1 「获得物品」弹窗是客户端自己的

客户端 `scmd31402Handler`（@1903016）已经处理了：

```js
var r = e[0].item_list, s = this.m_curCtrl.getLs();
for (...) { if (s.indexOf(a.base_id) > -1 && 4 == l.color) { n = true; i = a.base_id } }
n ? Schedule.gInst().onceCall(900, this.timeFunc2.bind(this, i))   // 升星神器 -> showLtRslt
  : Schedule.gInst().onceCall(900, this.timeFunc, this);           // 普通获得 -> showMidAutumnEndReward
```

`getLs()` 读的是 **`search_artifact_data#1` 的键**（`getBaseInfo()` → `Object.keys`）。
服务端只要正确回 `item_list`，弹窗由客户端自己弹。

## 4. 通用教训

**面板一片空白 + 控制台 `Cannot read properties of undefined`**，几乎都是
「协议走了默认兜底」—— 默认包会把所有标量填 0、所有数组填空，
客户端渲染时读数组里第一条就抛异常。

排查步骤：在客户端 bundle 里找面板用到的 `scmdNNNNNData` / `sdNNNNN` / `rvNNNNN` 方法，
拿到协议号后对照 `protocol/recv.json` 是否只有一份「默认」定义。

## 4. 还没做

- **神器本体系统**：`god_animal_data`（11 件，`max_lev 200` / `soul_score` / `base_attr`）
  + `animal_soul_data`（魂），以及 `31301`~`31307`（上阵/升级/重生）。现在只有**搜寻**能用。
- **战法天赋**：`tactics_data.talent_id` → 天赋效果（`skill_data` 里对不上，需要再挖）
- **战法图鉴** `tactics_book` 的属性加成没进 `heroAttrs()`
- **战法套装**（`suit_hero` 适配判断）现在是硬编码 `is_suit = 1`
