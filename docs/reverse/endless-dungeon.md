# 过关斩将（无尽副本）面板 —— 协议 11030

> 症状：打开面板**一片空白**，日志里出现 `不是undefined关` → 客户端拿到的关卡数据是 undefined。

## 1. 根因

过关斩将面板**不是**用 `11004`（那是普通副本的类型详情），而是用专门的 **`11030`**：

```
S11030 { sign:int8 }
R11030 { sign, max_id, start_id, status, today_max_count, first_award_ids[{id}], today_pass_ids[id] }
```

客户端 `ETCtrl.rv11030`（bundle 偏移 397881）读这些字段：

```js
i.maxId   = e.max_id;            // setMaxId(...) 面板显示到第几关
i.sId     = e.start_id;          // 起始关
i.status  = e.status;            // ETConst.EState: 1=ready 2=fighting 3=end
i.maxNums = e.today_max_count;   // 今日可通关次数
i.fAwrdIds= e.first_award_ids;   // 已拿首通奖励的关卡（≥1000 时不再显示"下一档奖励"）
i.psIds   = e.today_pass_ids;    // 今日已通关的关卡
if (0 == e.sign) { status==1 → 打开选关界面 }
```

★ **`sign != 0` 时不能返回 `status=1`** —— 进场阶段客户端会用 `sd11030(1)` 预取，
如果那时返回 ready，面板会自己弹出来（错乱）。

## 2. 关卡编号口径 ★★（踩过两次，最终结论）

**`start_id` / `max_id` 必须是「第几关」的序号（1..1000），不是 dungeon id（1010001）。**

客户端 `rv11030` 拿到 `sId` 后立刻做：

```js
var i = this.m_curModel.getTriaGuanKa(e.sId);   // 查 trial_data.sheet2
i && (this.cp19.text = "从" + i.name + "开始");   // trial_data 的名字是「第1关」「第2关」…
```

而 `trial_data.sheet2` 的 key 是 **1..1000 的序号**（名字就是「第N关」）。
发 `1010001` 会查不到 → 面板出现「不是undefined关」+ 空白（用户截图就是这个）。

**正确值**：

| 情况 | `start_id` = `max_id` |
|---|---|
| 一关没打 | **1** |
| 打完 N 关 | **N + 1**（封顶 1000） |

`first_award_ids` 按 `trial_data.sheet3` 的档位口径（每 5 关一档：5,10,15,…1000），
客户端用它算「还差几关」和「首通奖励」。

实测（新号）：`11030 → max_id=1 start_id=1 status=1 today_max=2 首通=0` ✅

> 另一处小坑：协议表 `R11030` 原本没有 `res` 字段，我补上了。不过 JS 里
> `undefined == 0` 为 `false`，所以缺 `res` 并不会让 `rv11030` 中止 —— 真正的元凶是编号口径。

## 2.1 ★ 「过关斩将 0层」是正常的

`11021.pass` 是**真实通关记录数**（`save.his` 里有 count>0 的关卡数）。
用户存档里 `dungeon.his` **是 0 条** —— 因为他打的是**主线关卡 40 关**，从来没打过副本。
所以面板显示 0 层是正确的，打一关就会变成 1。


## 3. 副本类型对照（`dungeon_data.typeConfig`）

| type | 名字 | 关卡数 | 首关 id | 每日次数 | 产出 |
|---|---|---|---|---|---|
| **1** | 试练塔（= 历练里的**过关斩将**） | **1200** | 1010001 | 2 | **进阶丹 1000050**（每层首通 5~604） |
| 2 | 金币副本 | 9 | 1020001 | 2 | 铜钱 |
| 3 | 经验副本 | 9 | 1030001 | 2 | 经验 |
| 4 | 武将副本 | 9 | 1040001 | 2 | 武将 |
| 5 | 神兵副本 | 9 | 1050001 | 2 | 神兵材料 |
| 6 | 锦囊副本 | 9 | 1060001 | 2 | 锦囊 |
| 7 | 秘境副本 | 40 | 1070001 | 10 | 玉石 |
| 8~11 | 大魏/蜀汉/东吴/群雄之路 | 各 600 | 1080001… | 2 | 四国之路（成就 type63 要这个） |

> 注：`typeConfig[1].name` 写的是「试练塔」，但 `baseConfig` 里 type1 的关卡名是
> 「过关斩将N层」—— 同一套配置的两个叫法，都是 type 1。

## 4. 待验证

面板字段已按客户端 `rv11030` 全部对齐，但**用户端是否还空白需要再截一次图**。
若仍空白，下一处排查点是关卡节点列表的数据源（`ETCtrl` 里渲染 `1..maxId` 那段），
需要抓 `ViewConst.eTMainUi` 的数据流（`ETConst.EVT5` 的 payload）。
