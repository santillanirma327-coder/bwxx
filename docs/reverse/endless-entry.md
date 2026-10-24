# 过关斩将（试练塔）入口问题 —— 结论

> 症状：从「历练 → 过关斩将」进去后，面板是空的，点「过关斩将」卡片没反应。

## 1. 决定性证据（服务端 debug 日志）

打开 `server/config.json` 的 `logLevel: "debug"` 后，让用户按不同路径点击，看客户端**实际发了哪些协议**：

| 用户操作 | 客户端发出的协议 | 说明 |
|---|---|---|
| 历练 → 过关斩将 | `11021` | 打开的是**副本总览/四国之路**，不是试练塔 |
| 四国之路面板顶部卡片 | `11021` | 同上，又开了一次四国之路 |
| 征战页 | `11021` `11301` `15001 type=4` | 进的是**跑男（四国之路）** |
| **任何路径** | ❌ **从未出现 `11030`** | **试练塔面板根本没被打开过** |

## 2. 客户端的真实跳转逻辑（bundle）

```js
// SCampCopyUi.btnClick（偏移 2654576）—— 四国之路面板
cp12 → i = 0;                                    // 顶部那张「过关斩将」卡片
i && !this.openArr[i-1] ? showErrorMsg("周"+...)  // i=0 → 跳过校验
: DailyDungeonCtrl.gInst().openRunManUi(i);      // → openRunManUi(0)

// DailyDungeonCtrl.openRunManUi（偏移 272415）
var r = GlobalCtrl.gInst().gConstVByK(1);        // base_data[1] = 单国家副本开启等级 = 100
if (s.lev >= r && !viewIsVisible(sCampCopyUi)) this.opSCpCyUi(t);   // ← 100 级 → 再开四国之路
else { showView(runningManUi, ...) }
```

也就是说：**等级 ≥ 100 的账号，点那张「过关斩将」卡片只会重新打开四国之路面板**，
永远进不去试练塔。这是客户端写死的，服务端改不了。

## 3. 唯一会发 11030 的入口

```js
// ETCtrl.opLessUi（偏移 393850）
opLessUi = function () {
  if (lev < ETConst.OLV_SGC /* 25 */) return showErrorMsg("角色25级开启");
  this.sd11030();                    // ← 全 bundle 里唯一发 11030 的地方
}
```

`opLessUi()` 的调用点（全 bundle 只有 4 处）：

| 偏移 | 触发条件 |
|---|---|
| 53049 | `t == e.heroFar \|\| t == e.heroFar1` —— **历练菜单的某个条目** |
| 55681 | `9 == t` —— 历练菜单分组的下标 9 |
| 3877174 | `t.type == EpncConst.IType.swjz && !isStillEndlessFight()` —— **单骑救主类型任务** |
| 3902949 | `case 26:` —— 某个活动/跳转表里的 26 |

**结论**：试练塔面板没有独立的世界建筑入口，它是挂在**历练菜单/任务跳转**上的。
从「四国之路」或「征战」都进不去。

## 4. 服务端侧的状态（全部正确，无需再改）

```
11030 → res=1  sign=0  max_id=1  start_id=1  status=1  today_max_count=2
11004 type=1 → 1200 关，his_list 1200 条
11001 挑战 1010001 → res=1
11021 type=1 → pass=0 pass_limit=2 enter_count=2 is_open=1
```

编号口径：`start_id`/`max_id` 用**序号**（1..1000，客户端拿它查 `trial_data.sheet2`）。

## 5. ★★ 真正的元凶：我多加了 `res` 字段导致协议包字节错位

用户用 GM 面板执行 `打开过关斩将` 后，**客户端控制台**打出了它解出来的 11030：

```
协议号:11030
协议内容: {"sign":1,"max_id":256,"start_id":256,"status":0,"today_max_count":513,
           "first_award_ids":[],"today_pass_ids":[]}
```

而服务端发的明明是 `{res:1, sign:0, max_id:1, start_id:1, status:1, today_max_count:2}`。
**完全对不上 → 整个包错位了。**

客户端真实结构（bundle 偏移 4107565，从客户端自己的协议表现在导出）：

```js
11030: [{sign:int8}, {max_id:int32}, {start_id:int32}, {status:int8},
        {today_max_count:int16}, {first_award_ids:[{id:int32}]}, {today_pass_ids:[{id:int32}]}]
```

**没有 `res`**。我先前看到 `rv11030` 第一行是 `if (0 == e.res) { 弹错; return; }`
就"补"了个 `res` 上去，于是客户端把 `res` 当 `sign`（读到 1）、
把随后的 3 个字节当 `max_id` 高位（256）、`status` 读成 0 → **面板永远不弹**。

> 关键点：JS 里 `undefined == 0` 是 **false**，所以**缺 `res` 不会中止**；
> 反倒是**多发了 `res` 才会错位**。这个字段是客户端的死代码。

### 修正与验证

1. 两份协议表的 `R11030` 都改回客户端结构（`tools/fix_11030_schema.js`）
2. `dungeon.ts` 的下发去掉 `res`
3. 用一个**硬编码客户端结构**的解码器交叉验证字节：

```
原始 payload 字节: 0 1 0 0 0 1 0 0 0 1 2 0 0 0 0 0
服务端结构解出:    {"sign":0,"max_id":1,"start_id":1,"status":1,"today_max_count":2}
★ 客户端结构解出:  {"sign":0,"max_id":1,"start_id":1,"status":1,"today_max_count":2}
✅ 字节对齐
```

## 5.1 GM 指令「打开试练塔」

客户端没有可达入口，所以让服务端主动推面板包：

```ts
case '打开试练塔':
case '打开过关斩将': {
  // 找到 dungeon 模块 → pushEndlessPanel(ctx, 0)
}
```

`sign = 0` → 客户端 `rv11030` 里 `0 == e.sign` + `status == ready` → `opElessTUi()` 打开面板；
`sign = 1` 只更新数据不弹面板（客户端进场预取用）。

## 5.2 ✅ 面板已通 + 增益选择（11033）已实现

修好字节错位后，用户 GM 执行 `打开过关斩将`，面板**正常弹出**：

> 「首通奖励(第5关)」「4关后可领」「从第1关开始」「开始挑战」—— 全部正确

点「开始挑战」后客户端发 `11033` 并打开**增益选择**界面（无尽试炼206层 / 必须选择一个Buff才能继续挑战）。

### 11033 = 进入试练塔（增益选择）

```
S11033 { assist_role_id:int64, assist_pos:int8 }
R11033 { enter_id:int32, buff_list[{id:int32}], hero_list[{id,base_id,realm,career,name,lev,stage,star,fc,hp,hp_max,wake_lev}] }
```

★ **`enter_id` 必须非 0** —— 客户端 `rv11033` 里 `if (e.enter_id) {...}` 为假就直接跳过，
界面空白。这里给**下一关的真实 dungeon id**（如 1010001），客户端 `setFightId(enter_id)` 用它。

已实现（`dungeon.ts` 的 `onEndlessEnter`）：返回下一关 id + 3 个通用增益选项。

### 还没做

- **增益（buff）系统本身**：`buff_list` 只是 6 个格子，客户端用 `getBuffData(id)` 查名字/图标；
  配置里没有专门的 buff 表，需要找出真正的增益数据源（可能是 `skill_buff_data`）
- `11031`（选助战武将）/ `11032`（确认 buff）/ `11034`（领首通奖）/ `11035`（扫荡）
- 「无尽试炼206层」那个层数来自客户端自己的换算，需要核对与 `start_id` 的口径是否一致

## 6. 待办

- [ ] 四国之路（跑男）的 `11301` 服务端没实现（日志里 `[默认兜底]`）—— 另一套玩法，
      排行榜 `type=4` 倒是接了
- [ ] ★ **教训**：给任何协议"补字段"前，先拿**客户端自己的协议表**核对结构
      （bundle 里形如 `11030:[{name:"sign",type:"int8"},...]`），不要凭 `rvXXX` 的读法推断 ——
      二进制协议多一个字段就会整体错位，而且不报错。


