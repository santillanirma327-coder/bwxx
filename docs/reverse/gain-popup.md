# 「恭喜获得」弹窗

> 用户要求：**获得东西的时候都弹一个「恭喜获得」**，包括神器、购买等。

## 1. 它是哪个协议

**`R17021`（服务端推送，客户端没有 send 方法）**：

```
notice_type:int8
list[{ base_id:int32, num:int32 }]
```

客户端 `BackpackCtrl.scmd17021` 按 `notice_type` 分发：

```js
scmd17021 = function(t) {
  var e = t.netData;
  if (0 != e.notice_type) {
    if (1 == e.notice_type || 9 == e.notice_type) return void this.showAwGUi(e.list);  // ★ 通用弹窗
    if (2 != e.notice_type) {
      if (3 == e.notice_type) { …飘字… return void this.showAwGUi(e.list) }
      if (4 == e.notice_type) return void (this.fightRwData = e);   // 战斗结算面板
      if (5 == e.notice_type) return void (this.genRwData = e);
      …
    }
  }
}
```

而 `showAwGUi` 打开的就是 `ViewConst.backpackGetAwardTipsUi`：

```js
// BackpackCtrl.prototype.showAwGUi(goodsList, type, times)
s.goodsList = t, s.type = e, s.is_again = this.isShowRwUi, s.times = i
this.isShowRwUi || (this.isShowRwUi = !0, this.showView(ViewConst.backpackGetAwardTipsUi))
```

### `notice_type` 语义

| 值 | 行为 |
|---|---|
| **1** | **通用「恭喜获得」弹窗** ← 本页用的就是这个 |
| 2 | 静默（不弹） |
| 3 | 飘字 **+** 弹窗 |
| **4** | **战斗胜利结算面板**（`fightRwData`，`pushNotice` 用） |
| 5 / 6 / 7 | 其它结算（`genRwData` / `heroResRwData` / `combRwData`） |
| 9 | 同 1（通用弹窗） |

> ⚠️ 之前 `rewards.ts` 里只有 `notice_type=4`（战斗结算），
> 所以**抽卡、购买、领奖都不会弹** —— 这就是用户反馈的问题。

## 2. 服务端封装（`services/rewards.ts`）

```ts
/** ★★ 通用「恭喜获得」弹窗 */
export function pushGainPopup(session, got, more = []): void
/** 静默发放（notice_type=2）—— 挂机持续产出之类不该弹的 */
export function pushSilentGain(session, got): void
```

用法（在给出奖励的地方调一次）：

```ts
const got = grantByDesc(player, row.award);
pushGainPopup(ctx.session, got);            // 玩家看到「恭喜获得」
pushGainPopup(ctx.session, got, itemList);  // 额外补充（如抽卡把武将也展示出来）
```

内部会把 `GrantResult`（`{items:[{base_id,num}], assets:[{label,num}]}`）
统一换算成 `17021` 需要的 `{base_id, num}` —— 资源借 `RES_ITEM_ID` 里的**伪道具 id**
（如 `gold→2`、`coin→4`），这样客户端能用 `item_data` 取到图标。

## 3. 已接入的发放点

| 场景 | 文件 | 说明 |
|---|---|---|
| **神器搜寻** | `artifact.ts` | 抽到的神器/碎片 + `single_award`/`multi_award` 保底 |
| **集市购买** | `shop.ts` | `12111` 集市 + 普通商店 |
| **副本通关** | `dungeon.ts` | 首通奖 + 常规奖（含九州秘境） |
| **日常任务领奖** | `dailyTask.ts` | `30503` |
| **活跃度宝箱** | `dailyTask.ts` | `30504` |
| **成就领奖** | `achieve.ts` | `12503` |
| **游历任务领取** | `travel.ts` | `30203` |
| **军团副本击杀** | `guild.ts` | `kill_award` |
| **邮件附件（单独领取）** | `mail.ts` | `16002` |
| **邮件附件（一键领取）** | `mail.ts` | `16007` —— **汇总成一个弹窗**，不逐封弹 |

> **刻意没接的**：挂机持续产出（`hangup`）—— 那是每秒都发的，弹窗会刷屏，
> 该用 `notice_type=2` 静默或放到战斗结算面板里。

## 4. 实测（`server/tools/gainPopupTest.ts` + `gainPopupTest2.ts`）

```
=== 「恭喜获得」弹窗覆盖检查 ===
  ✅ 神器搜寻: 弹窗 1 个，道具 2 种 (63×5000 63×30000)
  ✅ 集市购买: 弹窗 1 个，道具 1 种 (3605014×5)
  ✅ 副本通关(id=1020001, res=1): 弹窗 1 个，道具 2 种 (1000050×10 4×100000)

（先执行 GM `重置领取状态`）
  ✅ 日常任务领奖: 弹窗 1 个，道具 2 种 (2×20 19×5)
  ✅ 活跃宝箱: 弹窗 1 个，道具 2 种 (2×20 4×10000)
  ✅ 成就领奖: 弹窗 1 个，道具 1 种 (2×500)
```

> `63` 是**正确**的 —— `search_artifact_data#1` 的 `single_award` 就是
> `{label:"item", base_id:63, num:5000}`（锻器石，`group=17` 的伪道具）。

## 5. 新增 GM 命令

| 命令 | 作用 |
|---|---|
| `重置领取状态` | 日常任务 + 成就的 `status` 从 2 退回 1（**不动进度**），方便反复测领奖弹窗 |
| `重置领取状态 日常` / `成就` | 只重置其中一类 |

## 6. 邮件附件（`mail.ts`）

`grant()` 原来是 `void`，调用方拿不到明细，所以发不了 `17021`。改成**返回发了什么**：

```ts
private grant(player, attach): { items: {base_id,num}[]; assets: {label,num}[] }
```

★★ 三个坑：

### ① `MailAttach.items` 的字段名是 **`quantity`**，不是 `num`

```ts
// ❌ 写成 num 会拿到 undefined，弹窗里数量是 0
got.items.push({ base_id: it.base_id, num: it.num })
// ✅
got.items.push({ base_id: it.base_id, num: it.quantity })
```

### ② `assets` 的 `type` 是**资源 attr id（负数）**，要先反查 label

```ts
// assets: { type: -3, val: 1000 }   →   label = attrName(-3) = 'gold'
for (const a of attach.assets) got.assets.push({ label: attrName(Number(a.type)), num: Number(a.val) });
```

`attrName(-3) = 'gold'` / `attrName(-2) = 'coin'` / `attrName(-1) = 'exp'` 都能正确反查。

> ⚠️ **GM 的「邮件发送测试」原来用 `type: 1`** —— 那是正向属性 `hp_max`，
>   `attrName(1)` 得到 `attr_1`，映射不出伪道具 → **弹窗什么都不显示**。
>   已改成 `-3`（元宝）/ `-2`（铜钱）+ 一个真道具。

### ③ 一键领取要**汇总成一个弹窗**

```ts
// onClaimAll：先累加所有邮件的附件，循环外只调一次 pushGainPopup
const all = { items: [], assets: [] };
for (const m of rows) { const got = this.grant(...); all.items.push(...got.items); … }
pushGainPopup(ctx.session, all);   // ← 循环外
```

否则几十封邮件会弹出一堆窗口。

### 实测（`server/tools/mailPopupTest.ts`）

```
① GM 邮件发送测试 → 邮件数=1
② 单独领取 #17: ✅ 弹窗 1 个 (1000050×10)
③ 再发 2 封后一键领取: ✅ 弹窗 1 个 (1000050×10 ×2)   ← 汇总，不是 2 个
```

> 测试脚本踩坑：`16002 S` 的 schema 是 **`ids[{id:int64}]`（数组里是对象）**，
> 发成 `ids:[BigInt]` 编码就错了、服务端收不到 id。

## 7. 还没接的

- **军团捐献 / 军团 BOSS 奖励** —— 走的是 `addRes`，可以补
- **大汉皇陵的进度奖励** —— `adventure.ts` 里有 `grantByDesc`，待接
