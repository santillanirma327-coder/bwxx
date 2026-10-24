# 资源栏同步（顶部元宝/铜钱/经验）

> 用户反馈：**「提示获得了铜钱，但上面还显示 0，必须刷新页面才看得见」**

## 1. 原因

客户端顶部的资源栏读的是 **`R12011`（角色全量数据）** 里的字段：

```
gold / gold_bind / coin / coin_bind / money / exp / vip_exp /
hero_soul / exploit / explore / hero_exp / artifact_soul / jade / …
```

而服务端改资源时**只落库、不推包**：

```ts
// wallet.ts（修前）
export function addRes(player, attrId, value) {
  …
  player.markDirty('wallet');   // ← 只是标记存档脏，10 秒后 flush 到数据库
  return cur;                   // ← 没有任何东西告诉客户端
}
```

`world.ts` 的心跳 `setInterval(tick, 10_000)` 只做 `player.flush()`（写库），
**不推任何协议** → 客户端手上的 `roleData` 一直是进场时的旧值。

刷新页面会重新走 `10006` 登录 → `pushRoleData` → 顶栏才更新，这正好解释了用户看到的现象。

## 2. 修法

### ① `wallet.ts` 发变更通知（不知道自己属于哪个会话）

```ts
export type WalletChangeListener = (player: Player) => void;
const walletListeners: WalletChangeListener[] = [];
export function onWalletChange(fn: WalletChangeListener): void { walletListeners.push(fn); }

// addRes / costRes 里都加一行
notifyWalletChange(player);
```

> 为什么用**回调**而不是直接调 `pushRoleData`：
> `wallet.ts` 是底层服务，import `world.ts` / `role.ts` 会绕成**循环依赖**。

### ② `role.ts` 订阅，按 rid 找会话推 `R12011`，并**合并同 tick 的多次变更**

```ts
const pendingSync = new Set<Player>();
let syncScheduled = false;

function flushWalletSync() {
  syncScheduled = false;
  const list = [...pendingSync]; pendingSync.clear();
  const world = worldRef; if (!world) return;
  for (const p of list) {
    const s = world.getOnline(p.rid);
    if (s) pushRoleData(s);          // ← 含 gold/coin/exp 的完整角色包
  }
}

onWalletChange((player) => {
  pendingSync.add(player);
  if (syncScheduled) return;
  syncScheduled = true;
  setTimeout(flushWalletSync, 0);    // 当前同步代码跑完再推 → 天然合并
});
```

**为什么要合并**：一次奖励常常同时给铜钱 + 经验 + 道具，
逐个推会连发好几个 `R12011`（70 多个字段），浪费带宽还可能让客户端闪烁。

`world` 引用由 `RoleModule.onEnter` 捕获（钱包变更必然发生在有玩家的场景里）。

## 3. 覆盖范围

| 操作 | 走的函数 | 是否同步 |
|---|---|---|
| 所有发奖（`grantByDesc` → `addByLabel`） | `addRes` | ✅ |
| 扣费（`costByDesc`） | `costRes` | ✅ |
| 集市/商店购买 | `costByDesc` + `addRes` | ✅ |
| GM 加资源 | `addRes` | ✅ |
| 获得**道具** | `addItem` | 不需要（道具走背包，已有 `bag.pushChange` 推 `17001`） |

## 4. 实测（`server/tools/walletSyncTest.ts`）

```
=== 基线 ===  进场 R12011  gold=47575 coin=4440

① GM 加铜钱 → 新增 1 个 R12011
   ✅ coin: 4440 → 127896
   ✅ 只推了 1 个包（合并生效）

② 连续加元宝 + 铜钱 → 新增 2 个 R12011
   ✅ gold 47575 → 52575    ✅ coin 127896 → 135673
   ✅ 合并生效（≤2 个包）

③ 领成就奖励 → 新增 1 个 R12011  ✅
④ 买集市（消耗）→ 新增 1 个 R12011  ✅

===== 9 通过 / 0 失败 =====
```

## 5. ★ 排查时踩的坑：`获得资源 {id}` 的 id 是**属性 id**

我第一版测试写 `获得资源 4 123456` 想加铜钱，结果**铜钱没动**，
一度以为同步没生效。实际上：

| 资源 | 属性 id |
|---|---|
| 元宝 | **`-3`** |
| 铜钱 | **`-2`** |
| 经验 | `-1` |
| 武将经验 | `-50` |

`获得资源 4` 加的是 `attr_4`（一个战斗属性）。**加资源要用 GM 的专用命令**：

```
获得非绑元宝 {数量}
获得非绑铜钱 {数量}
获得资源 {属性id} {数量}      ← 这个的 id 是 attrs.ts 里的 RES_ATTR
```

（顺带确认：同步机制本身没问题 —— 同一轮测试里 `gold` 从 48575 → 47575，
正是服务端推的真值。）
