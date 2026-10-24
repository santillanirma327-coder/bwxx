# 日常任务

> 协议段 `305xx`。修了两个 bug：**活跃度算法错** + **进度永远不动**。

## 1. 协议

| 协议 | 方向 | 结构 |
|---|---|---|
| 30501 | `S{}` → R | `{task_list[{task_id,progress,status}], max_active, active_list[{status}], active}` |
| **30502** | **推送** | `{task_id, progress}` ← **进度条的实时刷新来源** |
| 30503 | `S{task_id}` → R`{res,msg,task_id}` | 领任务奖励 |
| 30504 | `S{index}` → R`{res,msg,index}` | 领活跃度宝箱 |
| 30505 | 推送 | `{max_active}` |

**`status`**（`AcvConst.ETaskState`）：`0=doing` 进行中 → `1=finish` 可领取 → `2=gain` 已领取

## 2. 配置（`daily_task_data`）

### `#daily_task`（16 条）`{task_id, name, award, value}`

| id | 任务 | 目标 | 上报点 |
|---|---|---|---|
| 1 | 日常登录 | 1 | `dailyTask.onEnter` |
| 2 | 赠送好友友情点 | 5 | ⚠️ 好友系统未实现 |
| 3 | 进行酒肆招募 | 3 | `recruit.onDraw` |
| 4 | 参与擂台挑战 | 3 | `arena.onChallenge` |
| 5 | 快速作战 | 5 | `hangup.onFastBattle` |
| 6 | 挑战/扫荡过关斩将 | 3 | `dungeon.fight`（`type=1`） |
| 7 | 挑战任意军团副本 | 3 | `guild.onGdFight` |
| 8 | 进行军团祭祀 | 1 | ⚠️ 军团宴会未实现 |
| 9 | 参与守卫荆州 | 1 | ⚠️ 守卫荆州未实现 |
| 10 | 接受游历任务 | 3 | `travel.onDispatch` |
| 11 | 参与日常副本 | 2 | `dungeon.fight`（其它 type） |
| 12 | 军团援助 | 5 | `guild.onDonate`（捐献） |
| 13 | 挑战军团BOSS | 3 | `guild.onGbFight` |
| 14 | 抢夺军团BOSS其他玩家 | 3 | `guild.onGbSnatch` |
| 15 | 成功挑战/扫荡九州秘境 | 10 | `dungeon.fight`（`type=7`） |
| 16 | 云游天下完成 1 轮 | 1 | ⚠️ 云游天下未实现 |

### `#task_preview`（4 个活跃度宝箱）

门槛 **25 / 50 / 75 / 100**。

## 3. ★★ 两个 bug

### 3.1 活跃度算法错：最多只能到 80，**100 的宝箱永远拿不到**

原来：

```ts
/** 当前活跃度 = 已完成任务数 × 5 */
private activeOf(save: DailyTaskSave): number {
  return Object.values(save.tasks).filter((t) => t.status >= 1).length * ACTIVE_PER_TASK;
}
```

两个问题：

1. **16 条 × 5 = 80 < 100**，第 4 个宝箱（100）永远开不了
2. 注释写「已完成」，但实际语义要按客户端的 `doing → finish → gain` 状态机来 —— 
   **达标即 `finish`（可领取）就该计入**，不该等到领取

修后：

```ts
const ACTIVE_PER_TASK = 10;
const ACTIVE_MAX = 100;
/** 达标（status ≥ 1）即计入，16 条 × 10 = 160，但封顶 100 */
private activeOf(save: DailyTaskSave): number {
  const done = Object.values(save.tasks).filter((t) => Number(t.status) >= 1).length;
  return Math.min(ACTIVE_MAX, done * ACTIVE_PER_TASK);
}
```

### 3.2 ★★ 进度永远不动 + **文件名大小写导致模块实例重复**

**现象**（用户反馈）：任务做完了，进度条还是 `0/5`。

**根因有两层：**

#### 第一层：只有「登录」上报过

`progress()` 只在 `onEnter` 里给任务 1 调过，**其它 15 个任务没有任何模块调用** ——
面板永远 `0/5`。现在各玩法都接上了（见上面的表），并**用 `R30502` 实时推送**新进度。

#### 第二层：★★ **文件名大小写不一致 → 模块被加载两遍**

磁盘上的文件是 **`dailytask.ts`**（全小写，历史遗留），而新写的模块都 `import ... from './dailyTask.ts'`（驼峰）。

**Node 在 Windows 上按字符串区分大小写解析 import** —— 两个路径虽然指向同一个物理文件，
却会被加载成**两个独立的模块实例**。实测确认：

```js
const a = await import('./src/game/modules/dailyTask.ts');
const b = await import('./src/game/modules/dailytask.ts');
a === b   // → false ★
```

后果：`instance`（模块级单例）只在其中一个实例里被 `register()` 赋值，
另一个实例里的 `dailyTaskProgress()` 拿到的是 `null` → **静默失效**（连异常都没有）。

**修法**：把唯一还在用小写路径的 `index.ts` 改成 `./dailyTask.ts`，全部统一。

> ★ **教训**：Windows 文件系统大小写不敏感，但 **Node 的模块解析是按字符串的**。
>   同一个文件被两种大小写引用 → 两份模块状态（单例、缓存全失效），
>   而且**不报错**，最难查。
>   建议：**新建文件时就用规范大小写**，不要事后靠 import 去猜。

## 4. ★★ 第三个 bug：我**自己引入**的 `R30505` 把活跃度刷成 0

用户第二次反馈：「提示了任务完成但是做完之后显示是 0」，截图里**活跃度条 `0/100`**。

### 根因

我第一版修完之后，顺手多发了一个「活跃度上限」包：

```ts
// ❌ 我加的（已删除）
ctx.session.send(NProto.R30501, { … active });
ctx.session.send(NProto.R30505, { max_active: ACTIVE_MAX });
```

而客户端 `scmd30505` 是这么写的：

```js
scmd30505 = function(t) {
  var e = t.netData;
  if (e) { this.maxActive = e.max_active, this.curActive = e.active, ... }
}                                                   // ↑ 这里！
```

**`R30505` 的 schema 只有 `max_active`，没有 `active`** ——
`this.curActive = undefined`，界面就显示 **0/100**。

而 `scmd30501` 明明已经正确设过 `curActive = 10`，
却被紧跟其后的 `30505` 覆盖掉 —— **数据是对的，被自己的多余包刷没了**。

> 上一张截图显示 `10/100` 是对的，那时我还没加 `30505`。

### 修法

**删掉那行**，活跃度只靠 `30501` 的 `active` 字段传。并在代码里留了醒目注释。

### 实测

```
① R30501: active=20 max_active=100     ← 20 = 2 个达标 × 10（任务1、3 已领取）
② R30505: 修前 0 次，现在 0 次         ✅ 已不再发送
③ 快速作战 res=1 → R30502 推送 #5→1    ✅ 进度实时推送
④ 任务5 快速作战: 1/5                  ✅ 进度真的在动
```

## 5. ★★ 第四个 bug：活跃度宝箱下标 **1-based**

用户第三次反馈：活跃度显示 `30/100`（对了），但点 **25 的宝箱**弹「活跃度不足」。

### 根因

客户端 `AcvCtrl`：

```js
clkTaskBox = function(t) {            // t = 界面上的 0-based 下标
  var i = this.tskStateLs[t];
  i == AcvConst.ETaskState.finish ? this.send30504(t) : this.openTaskPrv(t)
}
send30504 = function(t) { e.index = t + 1, … }   // ★ 发出去时 +1 → 1-based
```

所以**服务端收到的是 1-based**：点第 1 个宝箱发 `index=1`，第 4 个发 `index=4`。

而服务端当 0-based 用：

```ts
const box = boxes[index];    // ❌ index=1 取到的是第 2 档（门槛 50）
```

活跃度 30 < 50 → 弹「活跃度不足」。**点第 1 个箱子实际在申请第 2 个。**

### 修法

```ts
const index = Number(ctx.data.index) || 0;      // 1-based（客户端给的）
const box = boxes[index - 1];                   // 查配置要 -1
const boxIdx = index - 1;                       // 存档里也存 0-based
…
ctx.session.send(NProto.R30504, { res: 1, msg: '', index });   // ★ 回包原样回 index
```

> 回包**必须原样回 1-based 的 `index`** —— 客户端收到后会用未 +1 的下标
> 去更新 `tskStateLs[t]`，回错了会让界面状态错位。

### 实测（`server/tools/dailyBoxTest.ts`）

```
面板: active=30/100
宝箱状态: [0]status=1 [1]0 [2]0 [3]0

① 领取第 1 个宝箱（index=1，门槛 25）→ res=1  ✅
   宝箱状态: [0]2 [1]0 [2]0 [3]0
② 重复领取 → 「宝箱已领取」              ✅
③ 领取第 2 个（index=2，门槛 50，active=30）→ 「活跃度不足」  ✅
④ 越界 index=9 → 「宝箱不存在」          ✅
```

## 6. 实测（`server/tools/dailyTaskTest.ts`）

```
【初始（登录后）】活跃度=10/100  宝箱=0,0,0,0
   #1 日常登录: 1  可领取
   #7 军团副本: 0  进行中

① 军团副本挑战: res=1 伤害=30492

【打军团副本后】
   #7 军团副本: 1  进行中          ← ★ 进度真的动了

② R30502 实时推送:
   task 7(军团副本) → 1            ← ★ 进度条会实时刷新（修前 0 次推送）

达标任务数=1  活跃度=10（= 达标数 × 10，封顶 100）
```

## 7. 还没做

- 任务 **2**（赠送好友友情点）—— 好友系统未实现
- 任务 **8**（军团祭祀）—— 军团宴会 `guild_fete_data` 未实现
- 任务 **9**（守卫荆州）—— 未实现
- 任务 **16**（云游天下）—— 未实现

> 这 4 条对应玩法本身还没做，所以进度会是 0；其余 12 条都已接上。

## 8. 新增 GM 命令

| 命令 | 作用 |
|---|---|
| `重置每日次数` | 全量（神器/擂台/副本/**挂机快速作战**/军团/战法/充值） |
| `重置每日次数 挂机` | 只重置快速作战次数 |

> ⚠️ 注意：`重置每日次数 副本` **不会**重置挂机快速作战
> （关键词是「挂机」/「快速」），要重置请用全量 `重置每日次数`。
