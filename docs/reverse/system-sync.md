# 系统状态自动同步（「拿了东西立刻可见」）

> 用户反馈：**「我想要每个东西都这样，拿了之后就可以直接在包里或者它应该在的地方，
> 而不是每次都需要刷新才能看见」**

## 1. 根因

客户端手上持有一份**各系统的数据快照**（背包 / 武将 / 神器 / 战法 / 布阵 / 成就…）。
服务端改了数据但**没推协议**，客户端那份快照就是旧的 → 玩家**必须刷新页面**才看得见。

`tools/audit_push.js` 扫出全项目 **51 处**「改了数据但没有推送」的地方：

```
gm.ts        8 处      hero.ts      7 处      recharge.ts  7 处
adventure.ts 4 处      guild.ts     4 处      hangup.ts    4 处
recruit.ts   4 处      artifact.ts  3 处      bag.ts       3 处
…（还有 7 个文件）
```

逐个补推送调用既容易漏、又难维护（新增发放点又会忘）。

## 2. 通用机制（`services/systemSync.ts`）

各模块**声明**「我改了数据要推什么」，由本服务统一推送：

```ts
// ① 模块的 register() 里声明一次
registerSystemPush('hero', (session) => this.pushList(qctx(session)));

// ② 任何地方改完数据后标脏 —— 自动合并 + 只在需要时推
player.markDirty('hero');
markSystemDirty(player, 'hero');
```

服务负责：

| 职责 | 说明 |
|---|---|
| **合并** | 同一 tick 内多次标记只推一次（一次发奖常同时改背包+钱包+武将，连推 3~4 个全量包既费带宽又闪烁） |
| **找会话** | 用 `world.getOnline(rid)` —— 改数据的地方常常没有 `ctx`（例如抽卡时只有 `player`） |
| **只推在线** | 离线时改了数据，下次登录会全量下发 |
| **失败不阻断** | 推送失败只记 `warn` 日志（数据已改），但**一定留日志**，避免又出现「静默不同步」 |

### `qctx(session)` 适配器

各模块现成的推送函数签名都是 `pushXxx(ctx: GameContext)`（因为要 `ctx.world.deps.data` 查配置），
而自动推送这里只有 `session`。与其改十几个函数签名，不如造一个够用的最小 ctx：

```ts
export function qctx(session: Session): GameContext {
  return { session, world: session.world, cmd: 0, data: {}, reply: () => {} };
}
```

### 为什么用 `setTimeout(0)` 合并

```ts
export function markSystemDirty(player, system) {
  pending.get-or-create(player).add(system);
  if (scheduled) return;
  scheduled = true;
  setTimeout(flushSystemPush, 0);   // 当前同步代码跑完再推 → 天然合并
}
```

## 3. 已接入的系统

| 系统 | markDirty 键 | 推送协议 | 说明 |
|---|---|---|---|
| **背包** | `bag` | `R17001` | `item.ts` 的 `addItem`/`removeItem` 统一通知 |
| **资源/货币** | `wallet` | `R12011` | `wallet.ts` 的 `addRes`/`costRes` |
| **武将** | `hero` | `R20000` | 抽卡/升级/进阶/升星/装备 |
| **成就** | `achieve` | `R12501` | |
| **擂台** | `arena` | `R14201` | |
| **神器** | `artifact` | `R31401` | |
| **日常任务** | `dailyTask` | `R30501` | |
| **战法** | `tactics` | `R12701` | |
| **称号** | `title` | `R12211` | |
| **外观** | `look` | `R12201` 等 | |
| **充值/VIP** | `recharge` | `R12301` | |
| **挂机** | `hangup` | `R14101` | |

> `bag` / `wallet` 走的是**各自服务内部的监听器**（`onBagChange` / `onWalletChange`），
> 因为它们的改动点太分散；其余系统走 `markSystemDirty`。

## 4. 包体积实测（`tools/pushSizeTest.ts`）

全量列表推送会不会太大？（该玩家有 **654 个武将**）

```
协议    帧数   总字节     最大帧   平均帧
20000     1       63KB      63KB      63KB   ← 武将全量，最大
12501     1        3KB       3KB       3KB   ← 成就
17000     1        2KB       2KB       2KB   ← 背包
17001     1        1KB       1KB       1KB   ← 背包推送
12011     1        0KB       0KB       0KB   ← 角色
```

最大的武将全量包 **63KB**，远低于 WebSocket 单帧约 1MB 的上限 → **全量推送没问题**，不需要做增量。
（654 个武将 × 约 100 字节/个）

## 5. 实测（`server/tools/systemSyncTest.ts`）

```
① 招募抽卡 → 自动收到 R20000 ×2，武将数 653 → 654          ✅
② GM 发道具 → 自动收到 R17001                              ✅
③ GM 加资源 → 自动收到 R12011 (coin=337151)                ✅
④ 领成就 → R12501×2 + R12011×1 + R17001×1 全同步           ✅
⑤ 神器搜寻 → 自动收到 R31401                               ✅

===== 8 通过 / 0 失败 =====
```

回归：`simClient` 76 通过 / 1 失败（预期）、审计 31/31、`bossTest` 24/24、`walletSyncTest` 9/9。

## 6. ★ 关于「成就每次刷新都重置」——已查证：**不是 bug**

做了两组实验（`server/tools/achieveStableTest.ts`，只读 + 一次领取）：

```
实验一：数据跨登录稳定性
  第 1 次登录  status=2(已领) 1 条   status=1(可领) 52 条
  等 25 秒落库 → 第 2 次登录  status=2 仍是 1 条
  ✅ 没有丢失：两次登录的已领取集合一致

实验二：领取后是否持久化
  领取 #102 → res=1
  同一会话 status(102) = 2
  断开连接（触发 flush(true) 强制保存）→ 重新登录
  status(102) = 2
  ✅ 已领取状态持久化成功
```

**结论**：成就系统本身没问题。你存档里 `status` 从 2 退回 1，是因为**执行过 GM 命令
`重置领取状态`**（我为了反复测「恭喜获得」弹窗而加的，测试脚本里调用了两次）：

```
10:22  {0:30, 1:44, 2:9}    ← 9 条已领取
（测试脚本执行 `重置领取状态 成就`）
之后    {0:30, 1:52, 2:1}    ← 退回可领取
```

### 已把这条命令改安全

`重置领取状态` 会**破坏正常进度**，所以：

1. **必须显式给参数**（`重置领取状态 成就` / `重置领取状态 日常`）—— 空参数不再全量重置
2. **每次都记 `warn` 日志**：`[GM][破坏性] rid=… 重置领取状态: 成就(N 条)`
   —— 以后再有「进度被重置」的反馈，直接搜这行就能定位是谁在什么时候重置的
3. 改完还会 `markSystemDirty` 推给客户端（不用刷新就能看到变化）

### 恢复命令

误重置之后用这条恢复（把「进度已达标但状态还是可领取」的打成已领取）：

```
标记已完成成就为已领取
```

实测效果：

```
修复前: status 分布: 0(进行中)=344  1(可领取)=48  2(已领取)=5
GM:    已把 48 条「进度达标但未领取」的成就标记为已领取
修复后: status 分布: 0(进行中)=344  1(可领取)=0   2(已领取)=53
```

### 客户端 status 渲染映射

`AchieveCtrl.upAcvPage`：

```js
0 == s.status ? (n.state = AcvConst.EState.doing,  t.push(n))              // 进行中
: 1 == s.status ? (n.state = AcvConst.EState.finish, t.splice(e, 0, n))   // 已完成（可领，排最前）
:                 (n.state = AcvConst.EState.none,   t.push(n))            // status=2 → 已领取
```

`maxValue` 取自**配置的** `client_value`，`curValue` 取自**服务端的** `progress`
（见 `upAcvPage` / `scmd12502`）。所以列表内容由这两个值决定，
`status` 只影响排序与按钮状态。

### 保存时机（确认没有数据丢失窗口）

| 项 | 值 |
|---|---|
| `FLUSH_INTERVAL_MS` | 20 秒（`player.ts`） |
| 定期保存 | `world.tick()` 每 10 秒调 `player.flush()` |
| **断开时** | `Session.cleanup()` 里 `p.flush(true)` **强制保存** |

正常刷新/关闭页面**不会**丢数据。
（例外：服务端进程被 `Stop-Process -Force` 强杀时来不及存 —— 开发期重启会这样。）

## 7. 怎么给新系统加同步

```ts
// 1. import
import { registerSystemPush, markSystemDirty, qctx } from '../services/systemSync.ts';

// 2. register() 里声明
registerSystemPush('mySystem', (session) => this.pushMyData(qctx(session)));

// 3. 每个改数据的地方（通常紧跟 markDirty）
player.markDirty('mySystem');
markSystemDirty(player, 'mySystem');
```

工具：`node tools/register_pushers.js [--apply]` 能批量做第 1、3 步并注入第 2 步。
