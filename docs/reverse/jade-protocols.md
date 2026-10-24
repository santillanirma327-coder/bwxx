# 玉石系统（强化 / 升阶 / 提炼 / 洗炼）协议与配置逆向规格

> 目标：《霸王雄心》1.01.92 私服服务端重写。本文只做**只读逆向**，不改任何服务端源码。
> 引用约定：`依据：reference/third-party/main.beautified.js:行号`（行号可直接引用美化版客户端）；
> 配置表引用写作 `表名#sheet名 / 主键`。凡查不到的一律写「未找到」，不确定的标 `❓推测`。
>
> **重要修正（与任务书给的起点不同）**：`S20073/S20074` **不是"提炼"**，而是**洗炼页签的
> 「洗炼」与「替换」**；`S20072` 才是**提炼**。依据：`rv20072 → setYsDt(3)`（提炼页签）、
> `rv20073/rv20074 → setYsDt(4)`（洗炼页签），见 `reference/third-party/main.beautified.js:23289-23309`；
> 页签 `_ysViewType` 编号 1=强化 2=升阶 3=提炼 4=洗炼，见 `reference/third-party/main.beautified.js:90594,90715,90841,23366-23367`。

---

## 0. 协议总表（客户端实际发起）

| 协议 | 语义 | 客户端发送点（宿主函数@行） | 回包客户端处理 |
|---|---|---|---|
| `S20050` | 穿戴一颗玉石到某武将某孔位 | `send20050@21096`（壳 `@21093`）；`autoYsEq@21490`、`@86212` | `on20050@21097`：只用 `res/msg` |
| `S20051` | 从某孔位脱下玉石 | `send20051@21104`（壳 `@21100`）；`putOnYsEq@21495`、`YsTips@74017` | `on20051@21106`：只用 `res/msg` |
| `S20052` | 两个武将的两个孔位玉石**互换** | `send20052@21112`（壳 `@21109`）；`@86212` | `on20052@21113`：只用 `res/msg` |
| `S20053` | 取「其它武将、同一孔位」的玉石列表 | `send20053@21119`（壳 `@21116`）；`@19820` | `on20053@21120`：拼替换候选列表 → `EVT78` |
| `S20054` | 强化（吃材料加经验/升级） | `send20054@21158`、`@21160`（壳 `@21135`） | `on20054@21162`：**只判 `res`** → `EVT16` + `setYsDt(1)` |
| `S20070` | 升阶（**色5** 玉石 → 色6） | `sd20070@23255`；调用点 `cliSjBtn@23335,23338` | `rv20070@23257` → `EVT137` + `setYsDt(2)` |
| `S20071` | 升阶（其它颜色，阶数 1→5） | `sd20071@23266`；调用点 `cliSjBtn@23338` | `rv20071@23268` → `EVT137` + `setYsDt(2)` |
| `S20072` | **提炼**（吃提炼石加提炼经验/等级） | `sd20072@23287`；按钮 `HYsTlUi@90727` | `rv20072@23289` → `EVT138` + `setYsDt(3)` |
| `S20073` | **洗炼**（消耗元宝，重掷待替换属性） | `sd20073@23300`；`cliXlBtn@23647,23649` | `rv20073@23301` → `EVT139` + `setYsDt(4)` |
| `S20074` | **替换**（把已洗炼出的属性换到玉石上） | `sd20074@23306`；`cliXlChangeBtn@23652`、`cloYsXlAlertUi@23654` | `rv20074@23307` → `EVT140` + `setYsDt(4)` |

发送点全量核对：`tools/list_sends.js 20000-20299` + `20055-20099`；玉石相关**仅此 10 个**，
没有别的 20xxx 号段（`S20055~S20065` 是坐骑、`S20080/S20081` 是羁绊、`S20090/S20091` 是英魂，
见 `reference/third-party/main.beautified.js:21622-21721,22430,24083-24093,23995-24009`）。
如按 `NProtoNum` 直查会漏掉 `sd20070~sd20074`（它们用 `snMsg(20070,…)` 简写壳）。

---

## 1. 数据模型：`jade_list[]` 与 `exattr` 编码

### 1.1 下发结构（服务端 → 客户端）

`R20000`（首包武将列表）与 `R20002`（武将增量推送）里每个武将都有 `jade_list`：

```
jade_list: array[ { id:int32, base_id:int32, pos:uint8,
                    exattr: array[ { type:int16, target:int32, value:int32, desc:string } ] } ]
```

依据：`server/data/protocol/recv.json` 的 `20000`/`20002` 字段定义；
客户端解析在 `get20001Data` 里的 `s.ysList = this.getIHEquipDt(t.jade_list, s.id)`
（`reference/third-party/main.beautified.js:18244`），`getIHEquipDt` 逐字段拷贝
`{base_id, exattr[{type,target,value,desc}], id, hero_id, pos}`
（`reference/third-party/main.beautified.js:18245-18260`）。

- `id` = 玉石**实例 id**（与背包实例 id 同一体系，见 §2.1）。
- `pos` = 孔位 1..8。
- `exattr` = 该玉石的全部附加数据（等级/经验/阶/提炼/洗炼属性），客户端**只认 `type` 与 `value`**
  （`getExattrVByK` 见 `reference/third-party/main.beautified.js:4082-4094`，实现是"遍历取最后一个 `type` 匹配的 `value`，找不到返回 0"）。
  `desc`/`target` 客户端**不读**，服务端可发 `""`/`0`。

### 1.2 exattr 类型枚举（玉石相关）

```
7=ysLev, 8=ysExp, 15=ysTlLev, 16=ysTlExp, 17=ysRankNum,
20..24=ysAttr1..ysAttr5, 25..29=ysAttr1_t..ysAttr5_t
```

依据：`reference/third-party/main.beautified.js:78945-78946`（任务书给的枚举**核实无误**）。

语义（见 §3~§6）：

| type | 名称 | 语义 |
|---|---|---|
| 7 | `ysLev` | 强化星级 0..10（上限由 `hero_jade_limit.stren_lev` 决定） |
| 8 | `ysExp` | 当前星级已累积的强化经验（未满级部分） |
| 15 | `ysTlLev` | 提炼等级 0..50 |
| 16 | `ysTlExp` | 提炼经验 |
| 17 | `ysRankNum` | 升阶阶数 0..5 |
| 20..24 | `ysAttr1..5` | **当前生效**的洗炼附加属性条（每条 `value` = 属性池 id 1..10） |
| 25..29 | `ysAttr1_t..5_t` | **已洗炼出、待替换**的候选属性条（同样 `value` = 池 id 1..10） |

`ysAttrN` 与 `ysAttrN_t` 通过下标一一配对；数组顺序即 UI 行序（客户端 `for (var l in r.exattr)` 顺序遍历，
`reference/third-party/main.beautified.js:21275-21288`、`90875-90884`）。**服务端需保持 exattr 数组顺序稳定**，
否则洗炼列表会错位。

### 1.3 孔位数量与孔位类型：8 个

- UI 固定 8 个槽：`for (var i = 1; 9 > i; i++)` / `for (var e = 1; 9 > e; e++)`
  （`reference/third-party/main.beautified.js:21428`、`90316`），`autoYsEq` 用 `for (var e = 0; 8 > e; e++)` + `i = e + 1`
  （`reference/third-party/main.beautified.js:21481-21482`），初始化数组 `[1,2,3,4,5,6,7,8]`（`reference/third-party/main.beautified.js:12668`）。
- 配置 `hero_jade_data#hero_jade_pos` 恰好 8 条 `pos=1..8`，且 `need_type == pos`、`need_star=1`、
  `need_role_lev=125`。⇒ **第 i 个孔位只能放 `item_data.get_data[base_id].type == i` 的玉石**。
- 客户端筛选用 `if (c.need_type != d.type) continue;`（`reference/third-party/main.beautified.js:19786-19788`）。

### 1.4 玉石物品全貌（`item_data.json`，group 25=玉石、26=材料）

| 类型 type | 名称族 | 颜色 color | base_id 段 |
|---|---|---|---|
| 1 | 生命玉石 | 1..6 | 4000201..4000206 |
| 2 | 攻击玉石 | 1..6 | 4000101..4000106 |
| 3 | 增伤玉石 | 1..6 | 4000301..4000306 |
| 4 | 减伤玉石 | 1..6 | 4000401..4000406 |
| 5 | 青龙·贪狼/紫微/七杀/武曲玉 | 5 | 4000511,4000521,4000531,4000541 |
| 6 | 白虎·巨门/破军/天梁/天同玉 | 5 | 4000611,4000621,4000631,4000641 |
| 7 | 朱雀·禄存/天机/天相/太阳玉 | 5 | 4000711,4000721,4000731,4000741 |
| 8 | 玄武·廉贞/太阴/天府/文曲玉 | 5 | 4000811,4000821,4000831,4000841 |
| 26/type1..8 | 攻击/生命/增伤/减伤/青龙/白虎/朱雀/玄武**粉尘** | 1 | 4000901..4000908 |
| 26/type9 | 初级/中级/高级/顶级**提炼石** | 1..4 | 4001001..4001004 |

依据：`server/data/config/config/item_data.json get_data[base_id]`（group/type/color/name/desc）；
类型中文名另见客户端硬编码 `reference/third-party/main.beautified.js:4140`（`1..4=["生命玉石","攻击玉石","增伤玉石","减伤玉石"]`、
`5..8=["青龙玉石","白虎玉石","朱雀玉石","玄武玉石"]`）。
`颜色 6` 的 4 颗（4000X06 极·X玉石）**不能作为强化材料**，见 `reference/third-party/main.beautified.js:21341`（`6 != n.baseDt.color`）。

---

## 2. 穿戴 / 脱下 / 互换 / 他人列表

### 2.1 `S20050 {hero_id,pos,item_id}` — `item_id` 是**背包实例 id**

- 协议字段：`hero_id:int32, pos:int32, item_id:int32`（`server/data/protocol/send.json` 的 `20050`）。
- 发送壳：`s.hero_id=t; s.pos=e; s.item_id=i`（`reference/third-party/main.beautified.js:21093-21096`）。
- **结论：`item_id` = 背包实例 id（`bag.id`），不是 `base_id`。** 证据两处：
  1. 一键穿戴 `autoYsEq`：`gBestYs` 返回的是 `bagCtrl.GetItemById(a)` 的**背包条目**，随后
     `this.send20050(this.curHDt.id, i, o.id)`（`reference/third-party/main.beautified.js:21477-21490`）。
  2. 选择列表点击派发：`e.send20050(t.target_id, t.target_pos, t.silk_id)`，而 `t.silk_id` 是在
     组装列表时写进去的 `p.silk_id = l.id`（`l` 为背包条目，`reference/third-party/main.beautified.js:86212` + `19816`）。

**回包用法**：`on20050` 只在 `0 == res` 时弹 `msg`，否则关面板（`reference/third-party/main.beautified.js:21097-21099`）；
`R20050` 里还有 `hero_id/pos`（`recv.json`），客户端**不用**。
⇒ 体验上是"服务端发结果 + 主动推送 `R20002`"，客户端面板数据全部来自 `curHDt.ysList`。

**穿戴前客户端校验**（服务端要复刻）：
- 孔位是否开放：`isOpYs(pos)` = `角色等级 >= hero_jade_pos[pos].need_role_lev(125) && 武将 star >= need_star(1)`
  （`reference/third-party/main.beautified.js:21445-21451`）。
- 类型匹配：`need_type == item.type`（`reference/third-party/main.beautified.js:19786-19788`）。
- 「一键穿戴」`autoYsEq`：对 1..8 每个孔位，若当前该位为空或用 `gBestYs` 能找到更优的玉石就发一次 `S20050`
  （`reference/third-party/main.beautified.js:21479-21490`）。
- `gBestYs(pos, cur)` 实现：取 `group==gp25 && type==pos` 的背包玉石，按 **color 先高**、同 color 再比
  **`ysLev`(type 7) 高** 选最优；若最优就是当前已戴的那颗则返回 `null`（`reference/third-party/main.beautified.js:21457-21478`）。

### 2.2 `S20051 {hero_id,pos}` — 脱下

- 字段 `hero_id:int32,pos:int32`（`send.json 20051`），`e.pos = t`（`reference/third-party/main.beautified.js:21100-21104`）。
- `on20051` 同样只用 `res/msg`（`reference/third-party/main.beautified.js:21106-21108`）。
- `putOnYsEq()` 是**一键全部脱下**：遍历 `curHDt.ysList` 逐个 `send20051(pos)`
  （`reference/third-party/main.beautified.js:21491-21496`），UI 按钮在 `HYsIfUi.cp3`（`reference/third-party/main.beautified.js:90323`）；
  玉石 tips 里的"脱下"按钮同样走 `send20051(e.ysDt.pos)`（`reference/third-party/main.beautified.js:74015-74018`）。

### 2.3 `S20052 {src_hero_id,src_pos,tar_hero_id,tar_pos}` — 两武将孔位互换

- 字段见 `send.json 20052`；壳 `reference/third-party/main.beautified.js:21109-21112`。
- **没有 item_id**：服务端按 `(src_hero_id, src_pos)` 找到源玉石、把 `(tar_hero_id, tar_pos)` 的玉石互换位置。
- 触发点：替换候选列表（`pageIndex != 0`）点击 →
  `e.send20052(t.hero_id, t.silk_pos, t.target_id, t.target_pos)`（`reference/third-party/main.beautified.js:86212`）。
- `on20052`：`res==0` 报错，否则关面板（`reference/third-party/main.beautified.js:21113-21115`）。

### 2.4 `S20053 {hero_id}` — **不是"可穿列表"，是"其它武将同一孔位的玉石列表"**

- 请求：`{hero_id}`；壳 `reference/third-party/main.beautified.js:21116-21119`；触发条件：玉石界面切到 `pageIndex != 0`
  时 `e == ICType.ys ? this.send20053(s.id)`（`reference/third-party/main.beautified.js:19820`）。
- 回包 `R20053`：`list[] = {base_id:int32, pos:int8, hero_id:int32, hero_name:string,
  exattr[{type,target,value,desc}]}`（`send.json/recv.json 20053`，**注意没有 `id`**）。
- 客户端处理 `on20053`（`reference/third-party/main.beautified.js:21120-21134`）：
  - 只取 `r.pos == this.silkTarPos`（目标孔位）的条目；
  - 用 `exattr` 取 `ysLev(7)`、`ysTlLev(15)`、`ysRankNum(17)`，再 `gYsBCfgBy(base_id, ysLev)` 取 `desc2` 当描述；
  - 产出条目 `{vType:ys, pageIndex:1, silk_pos, silk_base_id=base_id, target_id, target_base_id,
    silk_desc, target_pos, hero_id, hero_name, is_sy, star=ysLev, tlLev=ysTlLev, stage=ysRankNum, num:1}`；
  - 排序 `silk_base_id` → `star`，发 `EVT78`。
- 用途：这些是**别的武将身上**、能填本孔位的玉石；点击后走 `S20052` 与之互换（§2.3）。
- 由于 `R20053` 无实例 id，服务端只需按 `pos`（=玉石 `type`）聚合所有武将已佩戴的玉石。

---

## 3. `S20054` 强化（吃材料加经验）

### 3.1 材料是什么 / `item_list` 里是实例 id

- 请求字段：`{hero_id:int32, pos:int32, item_list:[{item_id:uint32, num:int32}]}`（`send.json 20054`）。
- 客户端组装（`reference/third-party/main.beautified.js:21135-21161`）：`ysQhMsDt` 是一个
  `{背包实例id: 数量}` 的 map，`a.item_id = parseInt(n)`（n 是 map 的 key）、`a.num = o`。
- `ysQhMsDt` 的 key 来自 `addMaterials(t.id)`，而物料列表来自 `gQhMas` / `gMaterials`，条目的 `id` 是
  `findGoodsByGroupAndType` 返回的**背包条目 id**（`reference/third-party/main.beautified.js:21325-21357, 21500-21509`）。
⇒ **`item_list[].item_id` = 背包实例 id，`num` = 本次要吃掉的个数。**

**可选材料**（`gQhMas(type)`，`reference/third-party/main.beautified.js:21325-21347`）：

1. `group==gp26`(26) 且 `type == 玉石.type` 的粉尘（4000901..4000908，每颗 +10 经验）；
2. `group==gp25`(25) 且 `type == 玉石.type` 且 **`color != 6`** 的玉石（吃玉石会把它的经验全额返还）。

（提炼石是 gp26 但 `type==9`，不会被选进强化材料。）

### 3.2 经验换算（客户端公式）

```js
// 单件材料给多少经验
gYsExp(mat):
  if (mat 是 gp26):  return type==9 ? gTlExp(base_id)          // 提炼石，sheet14
                                   : gFcExp(base_id)           // 粉尘，hero_jade_exp，恒 10
  else:              return gYsExp2(mat.base_id, ysLev, ysExp)  // 玉石

gYsExp2(base_id, lev, exp):
  return hero_jade_lev[jade_type*1000 + color*100 + lev].back_exp + exp
```

依据：`reference/third-party/main.beautified.js:21364-21383`、`21404-21413`、sheet `hero_jade_exp`（`81647-81649`）、
sheet `"14"`（`81754-81756`）。

```js
// 重算星级（纯客户端预览，见 setYsQhExp @23463-23536）
expLs[n] = gYsQhCfg(gYsTypeCfg(type), color, n).exp     // n = 0..maxLev，见 @21267-21270
total    = 已累积 cExp + Σ(选中材料经验)
逐级累加 expLs，找到 total 落在哪一级 → addLev
```

- `gYsQhCfg(jade_type, color, lev) = hero_jade_lev[jade_type*1000 + 100*color + lev]`（`reference/third-party/main.beautified.js:21394-21397`）。
- `jade_type = gYsTypeCfg(item.type)` = `hero_jade_type[type].jade_type`，**type1..4 → 1，type5..8 → 2**
  （`reference/third-party/main.beautified.js:21414-21418` + sheet `hero_jade_type`）。

### 3.3 等级/经验存在哪个 exattr、上限多少

- 等级 = `exattr` 里 `type==7 (ysLev)`，经验 = `type==8 (ysExp)`：
  `a.lev = getExattrVByK(r.exattr, IEquipAttrType.ysLev)`、`a.cExp = …ysExp`
  （`reference/third-party/main.beautified.js:21238`）；背包卡片同样显示这两个（`152483-152492`）。
- **上限** = `gYsQhMLev(type, color)`：遍历 `hero_jade_limit`，匹配 `type` 与 `color` 取 `stren_lev`
  （`reference/third-party/main.beautified.js:21419-21425`）；`hero_jade_limit` 主键 = `type*1000 + color*100 + stren_lev`，
  实测值：type1..4 的 color1..6 → **2/4/6/8/10/10**，type5..8 color5 → **3**。
- 客户端 UI 的上限取 `ysQhUiDt.maxLev`（`reference/third-party/main.beautified.js:21239-21240`，文案 `"该玉石强化上限 N星"`），
  到顶时 `cQhIt`/`atYsQh` 报 `"该玉石强化等级已到达上限"`（`reference/third-party/main.beautified.js:21503`、`21515`）。
- **需要服务端复刻的关键点**：`hero_jade_lev` 里每个 `(jade_type,color)` 的**最后一级 `exp` 是哨兵值 `999999`**
  （如 1102/1204/1306/… 与 2503），表示"到此为止"；`gYsQhMLev` 返回的 `stren_lev` 正好等于该级。
  ⇒ 服务端升级判定应为 `lev < maxLev && exp >= need(lev)`，其中 `need(lev)=hero_jade_lev[…lev].exp`，
  且达到 `maxLev` 时 `exp` 清零（客户端 `expLs` 只用 0..maxLev）。

### 3.4 服务端回包 `R20054 {res,msg,lev,exp}` 客户端怎么用

**只判 `res`**：

```js
on20054: if (!e) return; if (0 == e.res) return showErrorMsg(e.msg);
        清空 ysQhMsDt; if (this.ysQhUiDt) { sendEvent(EVT16); setYsDt(1); }
```

依据：`reference/third-party/main.beautified.js:21162-21170`。⇒ `lev/exp` 字段**当前客户端完全忽略**，
新数据只能通过 `R20002` 武将推送 + `EVT16` 重读生效（`getHYsQhUiDt` 重新从 `curHDt.ysList` 取，
`reference/third-party/main.beautified.js:21218-21312`）。字段还是要按 `recv.json` 填（`lev:uint8, exp:uint16`）。

### 3.5 其它客户端行为（服务端要对齐）

- 高品质玉石确认：若材料里含 `group != gp26` 且 `(color >= 玉石自身 color || color == 5)` 的玉石，
  先弹 `11011"本次消耗的玉石含有高品质玉石，是否确定消耗？"`（`reference/third-party/main.beautified.js:21151-21160`，
  文案 `language.json chinese.11011`）。
- 同类材料数量上限 = 背包该实例的 `quantity`（`cQhIt` 里 `s >= t.allNum` 就报 `11006"数量不足"`，
  `reference/third-party/main.beautified.js:21500-21509`）。
- 一键填满：`atYsQh`/`atOneLev` 反复挑材料直到够升 1 级（`reference/third-party/main.beautified.js:21512-21549`）。
- **溢出经验 → 粉尘**：`hero_jade_exp` 的物品描述写"强化玉石时溢出的经验，可用于同类型玉石强化"
  ⇒ 满级后多余经验应转成对应类型的粉尘（4000901..8）。❓推测（客户端无实现片段，服务端需自行决定）。

---

## 4. `S20070` / `S20071` 升阶

### 4.1 两者的区别 = **色5 的首次升阶** vs **阶数 1→5 的后续升阶**

```js
cliSjBtn: … 5 == this.ysQhUiDt.baseDt.color ? this.sd20070() : this.sd20071()
```

依据：`reference/third-party/main.beautified.js:23335`、`23338`（协议体完全相同，见 `send.json 20070/20071`）。

**为什么单独走一个协议**：因为两段的消耗表是**两张不同的配置 sheet**，且第一段会**替换 `base_id`**
（色5 → 色6），后续段只加阶数：

> 注意两个判据是**分开的**：**发哪个协议**由 `item.color == 5` 决定（客户端硬编码），
> **查哪张表**由 `ysRankNum` 决定（`a.rankNum ? #8 : #7`）。

| 阶段 | 判据 | 表 | 取法 | 消耗 | 结果 |
|---|---|---|---|---|---|
| 首次升阶（色5 → 色6） | 协议: `item.color == 5` → `S20070`；表: `ysRankNum == 0` → `#7` | `hero_jade_data#7` | `gYsSpCfg(base_id)`，主键 = **base_id** | `loss[0]` = **同一颗至尊玉（base_id,num=1）** | `id2` = `base_id+1`（4000X05 → 4000X06，**换 base_id**），阶数 → 1 |
| 阶数提升（1→2→3→4→5） | 协议: `item.color != 5` → `S20071`；表: `ysRankNum >= 1` → `#8` | `hero_jade_data#8` | `gYsSjCfg(item.type, ysRankNum)`，主键 = **type*100+stage** | `loss[0]` = 同类型 **至尊玉 4000X05**（num=1） | 阶数 +1，`base_id` 不变 |

依据：`gYsSpCfg@81724-81729`、`gYsSjCfg@81730-81732` + `21313-21320`（查找式 `100*t+e`）、
取值逻辑 `reference/third-party/main.beautified.js:21293-21299`。
`hero_jade_data#7` 实测：`{4000105:{id2:4000106,loss:{0:{base_id:4000105,num:1}}}, 4000205→4000206, 4000305→4000306, 4000405→4000406}`。
`hero_jade_data#8` 实测：`101..104` 的 loss 都指向 `4000205`（生命系），`201..204→4000105`（攻击系）、
`301..304→4000305`（增伤系）、`401..404→4000405`（减伤系）；**`105/205/305/405` 的 `loss` 是空串 `""`** ⇒ 阶数到 5 封顶。

- 客户端的 `sjUseDt` 组装：`needNum/hasNum` 来自 `loss[0].quantity` 与 `PropsCtrl.findGoodsNum(base_id)`
  （`reference/third-party/main.beautified.js:21295-21299`）；`I.loss` 为空（阶5）时 `sjUseDt = null`，升阶按钮隐藏
  （`HYsSjUi.udInfo@90618-90623`）。`gYsSpCfg` 对色1..4 返回 `null` ⇒ **色1..4 的玉石不能升阶**（客户端按钮消失）。
- 升阶前确认：若材料（`base_id == sjUseDt.baseId` 的那颗）带 `ysLev` 或 `ysExp`，弹
  `11012"将会消耗已强化过的红色玉石，确定要进阶吗？消耗已强化的玉石时会返还该玉石强化所消耗的经验（经验转化为粉尘）"`
  （`reference/third-party/main.beautified.js:23317-23336`，文案 `language.json chinese.11012`）。
  ⇒ **服务端消耗整颗玉石实例，并按其 `ysLev/ysExp` 折算返还粉尘（同类型 4000901..8）。**
- 数量不足时提示 `11006"数量不足"`（`reference/third-party/main.beautified.js:23317`）。

### 4.2 `ysRankNum`(17) 怎么变 / 会不会掉阶

- 变化：`0 → 1`（色5→色6，走 `S20070`），`1 → 2 → 3 → 4 → 5`（走 `S20071`），**上限 5**。
  客户端阶数显示 1..5 → 中文"一/二/三/四/五"+"阶"，`default` 也返回 5（`reference/third-party/main.beautified.js:153646-153672`）。
- **失败/掉阶：未找到。** sheet 7/8 里没有任何成功率/失败字段，`R20070/R20071` 也只有 `res/msg/hero_id/pos`。
  ⇒ ❓推测：升阶为**必定成功、不掉阶**，`res==0` 只用于"材料不足/条件不符"。
- 升阶的收益（服务端必须实现）：`11003"升阶后可额外随机增加一条附加属性"`
  （升阶页提示文案，`reference/third-party/main.beautified.js:90600` 设置 `cp12.text`；文案 `language.json chinese.11003`）
  + 客户端在 `sjAttLs.length < 5` 时补一行 `{key:-1,cValue:-1}` 渲染成 `"？？？/？？%"`
  （`reference/third-party/main.beautified.js:21289-21292`、`90580`）
  ⇒ ❓推测：**阶数 = 洗炼附加属性的条数**，每升 1 阶新增 1 条 `ysAttrN`（随机属性池 id），最多 5 条。
  同时 `ysRankNum` 决定提炼上限（§5.2）。

---

## 5. `S20072` 提炼

### 5.1 语义：**不是"把一颗玉石的经验提炼到另一颗"**，而是"用提炼石给这颗玉石加提炼经验/等级"

- 请求：`{hero_id, pos, item_list:[{item_id:uint32,num:int32}]}`（`send.json 20072`），
  与 `S20054` 同构；`item_list` 的 key 来自 `ysTlMsDt`（`sd20072@23274-23288`），
  物料列表 `gTlMas()` = `findGoodsByGroupAndType(gp26, 9)` ⇒ **提炼石 4001001..4001004 的背包实例 id**。
  依据：`reference/third-party/main.beautified.js:23655-23664`（`s.id = i.id`）、`23340-23365`（增删选择）、`90727`（按钮）。
- 提炼经验：每颗提炼石的经验 = `hero_jade_data#"14"[base_id].exp` = **10 / 40 / 100 / 250**
  （`gTlExp@21409-21413` + sheet `"14"`，主键 base_id 4001001..4001004）。
- 升级消耗：`hero_jade_data#"10"[tlLev].exp` = 40,60,80,100,…,240（11 级起恒 240，**50 级 = 999999999999 哨兵**）
  （`gYsTlCfg@81733-81738`）。
- 等级/经验落在 `ysTlLev(15)` / `ysTlExp(16)`（`reference/third-party/main.beautified.js:21300`）。
- 客户端预览 `setYsTlExp`（`reference/third-party/main.beautified.js:23398-23462`）与自动填充 `atYsTl/atTlOneLev`
  （`23537-23574`）逻辑与强化完全对称。

### 5.2 提炼上限由「升阶阶数」决定

`hero_jade_data#"11"`：`{1:10, 2:20, 3:30, 4:40, 5:50}`（主键 = `ysRankNum`，字段 `extract_lev`），
读取 `gYsTlMaxCfg(rankNum).extract_lev`（`reference/third-party/main.beautified.js:23395-23397`）。
`rankNum == 0` 时查不到记录 ⇒ `tlMaxLev = null`（`reference/third-party/main.beautified.js:21300`）
⇒ ❓推测：**色5（阶0）的玉石不能提炼**，服务端应在 `rankNum < 1` 时直接拒绝 `S20072`。
到顶提示 `11005"该玉石提炼等级已到达上限"`（`language.json chinese.11005` + `reference/third-party/main.beautified.js:23540`）。

### 5.3 提炼等级的**唯一作用**：放大洗炼属性

洗炼属性的真实数值不是直接存在 exattr 里的，而是 `gYsTlAttrCfg(tlLev, value)` 查表得到：
主键 = `100000 + 100*tlLev + value`（`reference/third-party/main.beautified.js:23614-23621`），
表 `hero_jade_data#"13"`（主键 100001..105010，字段 `extract_lev/type/attr`）。
即：**提炼等级越高，同一条洗炼属性的数值越大**（例：id2 → `{53:250}` @tlLev0 → `{53:1500}` @tlLev50）。
⇒ 提炼本身**不写** `ysAttrN`，只写 `ysTlLev/ysTlExp`。

### 5.4 回包

`R20072 {res,msg,lev,exp}`；`rv20072` 同样只判 `res`，然后清空选择、`EVT138`、`setYsDt(3)`
（`reference/third-party/main.beautified.js:23289-23297`；`lev/exp` 未使用，与强化同理）。
红色点：`gYsTlRed`（`reference/third-party/main.beautified.js:23575-23595`）；无条件时提示 `11010"请选择提炼材料"`（`23277`、`23287`）。

---

## 6. 洗炼：`S20073`（洗炼）与 `S20074`（替换）

### 6.1 谁发什么（**修正任务书**）

| 按钮 | 处理函数 | 校验 | 发的协议 | 回包事件 |
|---|---|---|---|---|
| 洗炼页主按钮（文案 `"N洗炼"`，N=元宝消耗） | `cliXlBtn` `reference/third-party/main.beautified.js:23631-23650` | 元宝不足→`11009"元宝不足"`；当前候选有≥3条同 key→`11013"当前已洗炼出3条或3条以上同种属性，是否仍要进行洗炼？"` | **`S20073`** | `EVT139` |
| 替换按钮 | `cliXlChangeBtn` `23651-23652`（确认弹窗 `HYsXlAlert@56294-56306`，文案 `11014"替换后原附加属性将进行更换，确定进行替换吗？"`） | 无候选→`11008"没有可替换的属性"` | **`S20074`** | `EVT140` |

- UI 绑定：`HYsXlUi.cBtn@90885-90886`：`cp8→showSjTip`、`cp9→cliXlChangeBtn`、`cp10→cliXlBtn(this.info)`；
  `cp11.text = xlUseDt.needNum + "洗炼"`（`90881`）。
- 消耗：`hero_jade_data#"12"[ysRankNum].loss[0]` = **元宝（`item_data` base_id 2 = 元宝）**
  **200 / 250 / 300 / 350 / 400**（阶 1..5），读取 `gYsTlConCfg@81748-81753` + `21294-21306`
  （`hasNum` 用 `getNumVlaueByMoneyBaseId`，即货币通道）。
- `S20073/S20074` 请求都只有 `{hero_id, pos}`（`send.json 20073/20074`），
  服务端按 `pos` 找到玉石自行计算消耗与随机。

### 6.2 改哪些 exattr：20..24 vs 25..29

- **20..24 (`ysAttr1..5`)** → 客户端 `sjAttLs`（"当前生效的附加属性"）：
  升阶页展示它（`HYsSjUi.udAttLs@90618,90624-90625`）、提炼页展示它（`HYsTlUi.udInfo@90764`）、
  洗炼页展示为左列 `list1`（`HYsXlUi.udInfo@90879,90883-90884`）。
- **25..29 (`ysAttr1_t..5_t`)** → 客户端 `xlAttLs`（"已洗炼出、待替换的候选"）：洗炼页右列 `list2`
  （`reference/third-party/main.beautified.js:90883-90884`）。
- `_t` 语义 = **待替换（临时）候选**：❓推测（命名 + 流程推定）。**证据链**：
  1. 替换按钮在候选为空时报 `11008"没有可替换的属性"` ⇒ 被检查的 `xlAttLs(25..29)` 是"可用于替换的候选"；
  2. 替换确认文案 `11014"替换后原附加属性将进行更换"` ⇒ 替换 = 把候选**覆盖**原属性（25..29 → 20..24）；
  3. 洗炼按钮的告警 `11013"当前已洗炼出3条或3条以上同种属性…"` 检查的也是 `xlAttLs`，故 25..29 = "已洗炼出的结果"，
     再次洗炼会把它冲掉，所以才有这个确认。
- 两条值都不直接是属性数值，而是**属性池 id 1..10**：客户端一律用
  `gYsTlAttrCfg(ysTlLev, value)` 反查真实 `{attrKey: value}`（`reference/third-party/main.beautified.js:21279-21287`、`23614-23621`）。
  渲染时万分比属性显示为 `value/100 + "%"`（`HYsSjAttRen.dataChanged@90580-90581`，判据 `AttrNameConst.ISSPECIALPROPETRY`）。

### 6.3 洗炼属性池（`hero_jade_data#"13"`）

每个 `提炼等级 extract_lev` 有 **10 个池 id**，key = `100000 + 100*extract_lev + id`：

| 池 id | attr key | 属性名 | 万分比? |
|---|---|---|---|
| 1 | 13 | 攻击（dmg） | 否（绝对值） |
| 2 | 53 | 攻击加成（dmg_per） | 是 |
| 3 | 22 | 伤害加成（dmg_enhance） | 是 |
| 4 | 77 | 暴击几率（crit_pro_per） | 是 |
| 5 | 82 | 命中几率（hitrate_pro_per） | 是 |
| 6 | 11 | 生命（hp_max） | 否（绝对值） |
| 7 | 51 | 生命加成（hp_max_per） | 是 |
| 8 | 23 | 伤害减免（dmg_reduce） | 是 |
| 9 | 78 | 抗暴几率（again_crit_per） | 是 |
| 10 | 79 | 闪避几率（evasion_pro_per） | 是 |

依据：属性 id↔名称 `reference/third-party/main.beautified.js:83313`（`Player_dmg=13, Player_dmg_enhance=22, Player_dmg_reduce=23,
Player_hp_max=11, Player_hp_max_per=51, Player_dmg_per=53, Player_crit_pro_per=77, Player_again_crit_per=78,
Player_evasion_pro_per=79, Player_hitrate_pro_per=82`）；万分比集合 `THOUSAND_ATTR_LIST@83329`。

**池按玉石类型切半**（❓推测，但证据很强）：
- `type 2/3`（攻击玉石/增伤玉石）→ `11001"该玉石可随机到的属性包括：攻击/攻击加成/伤害加成/暴击几率/命中几率"`
  ⇒ 只能用 **id 1..5**；
- `type 1/4`（生命玉石/减伤玉石）→ `11002"…生命/生命加成/伤害减免/抗暴几率/闪避几率"` ⇒ 只能用 **id 6..10**。
- 文案的选用判据在 `showSjTip`：`2 == type || 3 == type → 11001; 1 == type || 4 == type → 11002`
  （`reference/third-party/main.beautified.js:23310-23313`；文案 `language.json chinese.11001/11002`）。
- `type 5..8`（青龙/白虎/朱雀/玄武）没有 11001/11002 分支，且 `gYsTypeCfg` 返回 2 → 无升阶/提炼/洗炼页签（§6.4）。

**随机权重：未找到。** `hero_jade_data#"13"` 没有权重字段，客户端也没有洗炼权重表。
任务书里提到的 `getJadeRandomLibConfig / normal_group / weight` 属于
**`activity_jade_draw_data.json#3`（玉石抽取活动）**，与洗炼无关：
`getJadeRandomLibConfig(group,type)` 读的是 `activity_jade_draw_data_json` 的 `"3"` 表
（`reference/third-party/main.beautified.js:77503-77507`）。
⇒ ❓推测：洗炼按池内**等概率**抽（服务端自定；若要保真需另找服务端旧源码，配置表里没有）。

### 6.4 洗炼/提炼页签的开启条件

页签组：`addTabGroup(["强化","升阶","提炼","洗炼"], …)` + `setTagIsVisible(1..3, false)`
（`reference/third-party/main.beautified.js:56279`）。随后：

```js
if (角色等级 >= HeroConst.HYS_SGC && 1 == ysQhUiDt.sType) {   // sType = gYsTypeCfg(item.type)
  var o = [false,false,false];
  5 == color ? o[0] = true                       // 升阶页签
             : color > 5 && (o[0]=o[1]=o[2]=true); // 升阶+提炼+洗炼
  sendEvent(EVT136, o)
}
```

依据：`reference/third-party/main.beautified.js:23386-23388`；`HeroConst.HYS_SGC = 155`（`reference/third-party/main.beautified.js:81182`）。
⇒ **升阶页签需要 155 级 + 属性玉石(type1..4) + 颜色 ≥ 5；提炼/洗炼还需要颜色 ≥ 6（即已升阶过一次）。**
与 `item_data` 里提炼石描述"可用于155级开启的玉石提炼"一致。

---

## 7. 配置表全貌（`server/data/config/config/hero_jade_data.json`）

13 个顶层 key（`tools/dump_table.js hero_jade_data.json` 核对）：

| sheet | 记录数 | 主键公式 | 字段 | 用途 | 客户端读取点 |
|---|---|---|---|---|---|
| `hero_jade_data` | 248 | `item_id*100 + lev`（item_id 40 个 × lev 0..10） | `id, item_id, lev, fc, attr, talent_list, desc, desc2` | 单颗玉石在某星级下的**固定战力 `fc`**、属性 `attr`、特殊玉技能 `talent_list` | `gYsBCfgBy@21388-21390`、`gYsBCfg@81653-81655` |
| `hero_jade_pos` | 8 | `pos` 1..8 | `pos, need_type, need_star=1, need_role_lev=125` | 孔位类型/解锁条件 | `getJadePosCfg@81641-81643`、`isOpYs@21445-21451` |
| `hero_jade_type` | 8 | `type` 1..8 | `type, jade_type(1\|2)` | type1..4→1（属性玉）、type5..8→2（特殊玉） | `getJadeTypeCfg@81650-81652`、`gYsTypeCfg@21414-21418` |
| `hero_jade_limit` | 28 | `type*1000 + color*100 + stren_lev` | `type, color, stren_lev` | **强化星级上限** | `getYsQhMaxCfg@81644-81646`、`gYsQhMLev@21419-21425` |
| `hero_jade_lev` | 50 | `jade_type*1000 + color*100 + lev` | `num, jade_type, color, lev, exp, back_exp` | 每级所需强化经验 `exp`（末级=999999 哨兵）与**作为材料被吃时返还**的 `back_exp` | `getJadeLevCfg@81638-81640`、`gYsQhCfg@21394-21397`、`gYsExp2@21376-21383` |
| `hero_jade_exp` | 8 | `base_id` 4000901..8 | `exp_id, exp=10, type` | **粉尘**经验 | `getJadeExpCfg@81647-81649`、`gFcExp@21404-21408` |
| `"7"` | 4 | `base_id`（仅 4000X05） | `id2, loss` | **升阶第一段**（色5→色6，换 base_id） | `gYsSpCfg@81724-81729`、`21294` |
| `"8"` | 20 | `type*100 + stage`（stage 1..5） | `type, stage, loss` | **升阶第二段**消耗（stage5 的 loss 为 `""`） | `gYsSjCfg@81730-81732`、`21313-21320` |
| `"10"` | 51 | `tlLev` 0..50 | `exp` | 每级**提炼经验**需求（40..240，50=999999999999） | `gYsTlCfg@81733-81738`、`23398-23462` |
| `"11"` | 5 | `ysRankNum` 1..5 | `extract_lev` | **提炼等级上限** 10/20/30/40/50 | `gYsTlMaxCfg@81739-81744`、`23395-23397` |
| `"12"` | 5 | `ysRankNum` 1..5 | `loss`（元宝 200/250/300/350/400） | **洗炼消耗** | `gYsTlConCfg@81748-81753`、`21301-21306` |
| `"13"` | 510 | `100000 + 100*extract_lev + type(1..10)` | `extract_lev, type, attr` | **洗炼属性池**（提炼等级放大） | `gYsTlAttCfg@81745-81747`、`gYsTlAttrCfg@23614-23621` |
| `"14"` | 4 | `base_id` 4001001..4 | `exp` = 10/40/100/250 | **提炼石**经验 | `gTlMsCfg@81754-81756`、`gTlExp@21409-21413` |

字段口径补充：

- `hero_jade_data.attr` 举例：`4000101`(初级攻击,lev0) → `fc=20000, attr={"53":"400"}`（+4% 攻击）；
  `4000201`(初级生命,lev0) → `fc=20000, attr={"51":"600"}`（+6% 生命）。
  `hero_jade_data` 的 `desc/desc2` 形如 `"【0星属性】攻击+4%"`，客户端拿它当列表描述（`gYsBCfgBy(...).desc2`）。
- `talent_list`：type1..4 为 `""`；type5..8 是**技能 id**（如 `4000511` lev0..3 → 3011/3012/3013/3014；
  `4000841` → 3161..3164），这些是**战斗技能**不是属性（该行 `attr` 为空串）。
- `"13"` 数值随 `extract_lev` 线性放大（例 id2：tlLev0→`{53:250}`、25→`{53:875}`、50→`{53:1500}`）。
- `hero_jade_lev` 的 `back_exp` 是从低色到高色递减的"返还池"（color1 lev0 = 10，color6 lev10 = 10380）。
- `activity_jade_draw_data.json#3`（`group/type/weight`）属于**玉石抽取活动**，不是本系统的配置。

---

## 8. 战力口径：客户端公式 vs 服务端现状

### 8.1 客户端公式（权威）

```js
// reference/third-party/main.beautified.js:13108-13112
getAttrCoef(k) = k==13(攻击)      ? 1   * fightFactor
               : k==29(物防)      ? 3   * fightFactor
               : k==11(生命)      ? 0.15* fightFactor
               : k==30(法防)      ? 3   * fightFactor
               : 0
getFighting(attrDict) = floor( Σ getAttrCoef(k)*v(k) )
```

- **只有 11/13/29/30 参与 fc**，其余（含全部万分比属性）系数为 0。
- 万分比（`THOUSAND_ATTR_LIST@83329`：22/23/51/53/54/70/77/78/79/82/84/85/86/87/27/28…）
  走"放大 hp/dmg"通道生效（服务端 `fighting.ts:302-304` 的 `×(1+per/1e4+starHp)` 已对齐）。
- 配置直给的 `fc` 字段（玉石 `hero_jade_data.fc`）是**额外固定战力**，与上面的属性换算相加。

### 8.2 服务端现状（`server/src/game/services/fighting.ts:734-760`）

```ts
jadeAttrOf(data, jadeList): 遍历 hero.jade_list →
  itemId = it.base_id; lev = it.lev;                    // ← 问题①
  row = data.record('hero_jade_data','hero_jade_data', itemId*100+lev);
  fcBonus += row.fc;                                    // ✓ 配置直给战力
  row.attr: k==='51' → hpPer, k==='53' → dmgPer, 其它 → flat   // ✓ 两个万分比走 per，其余走 flat
```

### 8.3 缺什么（必须补）

1. **`lev` 取错字段**。真实存档里星级在 `exattr[type=7]`，服务端却读顶层 `it.lev`
   （只有 `gm.ts:165` 造的 `{id, base_id, pos, lev, exattr: []}` 有）。⇒ 应改为
   `lev = exattr(type=7)?.value ?? it.lev ?? 0`，否则所有强化过的玉石都按 0 星算战斗力。
2. **洗炼属性（`ysAttr1..5` = type 20..24）完全没算**。这是最大的缺口。正确算法：
   先取 `tlLev = exattr(15)`，对每条 `type=20..24` 的条目取 `v = value`，查
   `hero_jade_data["13"][100000 + 100*tlLev + v].attr` → 得到 `{attrKey: value}`，再并入属性集合。
   其中 **13（攻击）与 11（生命）直接影响 fc（系数 1 / 0.15），51/53 走 per，其余（22/23/77/78/79/82）不参与 fc。**
   注意条数 = `ysRankNum`（1..5 条，升阶逐条增加）。
3. **`talent_list`（type5..8 特殊玉技能）未生效**。`fc` 已计入，但 3011..3164 这些技能 id 的战斗效果属于
   战斗侧（Buff/效果）实现；不影响 fc，但影响实际强度。⇒ 需与天赋/技能系统一起做。
4. **升阶/提炼对 fc 的间接影响**：`ysRankNum` 本身不给 fc（不改 `base_id` 时），但会
   （a）解锁更多洗炼属性条、（b）抬高提炼上限 `"11"`；`ysTlLev` 通过 `"13"` 放大洗炼属性数值。
   首次升阶（色5→色6）会换 `base_id`，`fc/attr` 随 `hero_jade_data` 自动变（4000105 → 4000106 的 fc/attr 数值相同，
   但 `hero_jade_limit` 星级上限不同：色5=10 星、色6=10 星；色1..4 分别是 2/4/6/8）。
5. 服务端 `jadeAttrOf` 未校验 `pos`（1..8）与"是否真的装着"，建议在存档写入侧保证。

**建议的目标实现（伪码）**

```
jadeAttrOf(data, jadeList):
  for it in jadeList:
    bid = it.base_id; ex = it.exattr ?? []
    lev    = exv(ex, 7)  ?? it.lev ?? 0
    tlLev  = exv(ex, 15) ?? 0
    row = hero_jade_data[bid*100 + lev]; if(!row) continue
    fcBonus += row.fc
    merge(attrOf(row.attr))                       // 51→hpPer, 53→dmgPer, 其余 flat
    for e in ex where 20 <= e.type <= 24:          // 洗炼生效属性
      r = jade13[100000 + 100*tlLev + e.value]     // ⚠ e.value 是池 id 1..10
      if (r) merge(attrOf(r.attr))
```

（`exv(ex, t) = ex 中 type==t 的最后一条 .value，缺省 0`，与客户端 `getExattrVByK` 一致。）

---

## 9. 红点与限制

| 项 | 规则 | 依据 |
|---|---|---|
| 孔位解锁 | `角色等级 >= hero_jade_pos[pos].need_role_lev(125)` 且 `武将 star >= need_star(1)` | `hero_jade_pos`；`isOpYs@21445-21451` |
| 孔位类型 | 第 `pos` 位只能放 `item.type == pos` 的玉石 | `hero_jade_pos.need_type`；`19786-19788` |
| 升阶/提炼/洗炼页签 | 需 `角色等级 >= 155 (HeroConst.HYS_SGC)`；升阶需 color ≥ 5，提炼/洗炼需 color ≥ 6；仅属性玉石(type1..4, `sType==1`) | `81182`、`23386-23388`、`56279` |
| 升阶红点 | 等级 ≥155、`sType!=2`、有对应 sheet7/8 记录且 `loss` 材料数量足够 | `gYsSjRed@23596-23613` |
| 提炼红点 | `ysTlLev < gYsTlMaxCfg(ysRankNum)` 且现有提炼石经验够下一级 | `gYsTlRed@23575-23595` |
| 强化红点 | `ysLev < gYsQhMLev(type,color)` 且现有材料经验够下一级 | `gYsQhRed@21570-21588` |
| 洗炼消耗 | 元宝 `"12"[rankNum]` = 200/250/300/350/400；不足提示 `11009"元宝不足"` | `21301-21306`；`23633` |
| 强化消耗提示 | 材料含高品质玉（`color>=自身color or color==5`）时二次确认 `11011` | `21151-21160` |
| 升阶消耗提示 | 材料带强化经验时二次确认 `11012`（并声明返还经验→粉尘） | `23317-23336`；`language.json chinese.11012` |
| 材料数量 | 单个实例最多选到背包 `quantity`，超出 `11006"数量不足"` | `21506`、`23362` |
| **每日次数 / 次数上限** | **未找到**（配置无次数字段，客户端无计数逻辑） | — |
| **同一 `base_id` 是否禁止重复穿戴** | **未找到**。客户端 `gSyYsBoo(t,e) = t ? false : false`（**恒 false**，`reference/third-party/main.beautified.js:19862-19864`），因此客户端既不拦同 base_id、也不置 `is_sy`/红点；本客户端该函数像是被裁剪/改写过，**原始规则无法从客户端确认** | `19862-19864`、`21130`、`19792` |
| 是否允许同类型玉在两颗玉石上并存 | 同上，未找到（服务端需自行定规则，建议允许，仅孔位类型约束） | — |

---

## 10. 未找到 / 存疑清单（不要照抄成结论）

1. **升阶成功率与失败惩罚**：sheet 7/8 无任何概率字段，回包无失败分支 ⇒ 未找到；❓推测必定成功、不掉阶。
2. **洗炼随机权重**：客户端与 `hero_jade_data` 均无权重的字段；`activity_jade_draw_data#3` 的 `weight`
   属玉石抽取活动 ⇒ 未找到（❓推测等概率 + 按 type 切半池）。
3. **强化溢出经验自动转粉尘**：只有物品描述文字佐证（`hero_jade_exp` 的 `4000901..8`："强化玉石时溢出的经验"）
   ⇒ ❓推测；服务端需自定实现。
4. **`11013` 告警后是否必须两次洗炼（洗炼→替换）**：客户端流程为"洗炼(20073) → 替换(20074)"两步，
   但服务端是否允许"只洗炼不替换"、候选是否跨登录保留 ⇒ 未找到（建议保存 25..29 直到被替换）。
5. **每日次数限制**、**同 base_id 重复穿戴规则**、**`is_sy` 生成规则**：未找到。
6. **`R20053` 是否需要返回自己武将**：客户端只按 `pos` 过滤并用 `hero_id/hero_name` 显示，
   未看到排除自身的逻辑 ⇒ 未找到（建议只返回其它武将，避免自己替换自己）。
7. **升阶是否重置 `ysExp`**：`S20070` 换 `base_id` 后星级是否保留，客户端未体现 ⇒ 未找到
   （`hero_jade_lev` 里 4000X05 与 4000X06 同级 `exp/back_exp` 完全相同，❓推测保留星级与经验）。
8. **`S20054`/`S20072` 的 `item_list[].item_id` 类型**：协议是 `uint32`（`send.json`），
   客户端传的是背包实例 id（可能溢出 int32 语义）；服务端按 `uint32` 解析即可。

---

## 11. 服务端实现清单（建议）

### 11.1 需要注册的处理器

| 协议 | 前置校验 | 主要动作 | 回包 + 推送 |
|---|---|---|---|
| `S20050` | 武将存在；`pos∈1..8`；角色 ≥ `hero_jade_pos[pos].need_role_lev`；`武将.star >= need_star`；背包实例存在且 `group==25` 且 `type==pos`；孔位为空或按规则替换；`item` 未被其他武将佩戴 | 从背包移除该实例（记录 `pos/hero_id`），写入 `hero.jade_list[] = {id, base_id, pos, exattr:[]}` | `R20050{res:1,hero_id,pos}` + `R20002{flag:1,list:[该武将]}` |
| `S20051` | 该武将 `pos` 上有玉石 | 从 `jade_list` 移除，实例回背包（保留 `exattr`：星级/阶/提炼/洗炼全保留！） | `R20051` + `R20002` |
| `S20052` | 两个武将/两个 pos 都有玉石（任一为空则视为移动） | `(src)` 与 `(tar)` 的 `jade_list` 条目互换 `pos`/`hero_id` | `R20052{res:1}` + `R20002{flag:1,list:[两武将]}` |
| `S20053` | 武将存在 | 汇总**其它武将**身上 `type == need_type(pos)` … 实际由客户端按 `pos` 过滤，服务端按 `hero_id/pos` 返回所有已佩戴玉石及其 `exattr` | `R20053{list:[{base_id,pos,hero_id,hero_name,exattr}]}`（`exattr` 必须带 7/15/17） |
| `S20054` | 玉石已佩戴于 `(hero_id,pos)`；`item_list` 每个实例存在且数量 ≤ 背包数量；材料 `group==26 && type==玉石.type` 或 `group==25 && type==玉石.type && color!=6` | 计算 `Σ exp`，逐级 `lev++` 扣 `hero_jade_lev[..lev].exp`，封顶 `hero_jade_limit.stren_lev`；写 `exattr(7)=lev`、`exattr(8)=余 exp`；移除材料；满级溢出按 §10.3 处理 | `R20054{res:1,lev,exp}` + `R20002` |
| `S20070` | 角色 ≥155；玉石已佩戴；`ysRankNum==0`；`color==5`；背包有 1 颗 `base_id` 同款的至尊玉 | 消耗 1 颗（若有 `ysLev/ysExp` → 返还同类型粉尘），`base_id = sheet7.id2`，`ysRankNum = 1`，**追加 1 条随机 `ysAttr`(20..24)** | `R20070` + `R20002` |
| `S20071` | 角色 ≥155；`ysRankNum>=1` 且 `<5`；背包有 1 颗 `4000X05`（同 type） | 消耗 1 颗（同上返还），`ysRankNum++`，**追加 1 条随机 `ysAttr`**（上限 5 条） | `R20071` + `R20002` |
| `S20072` | 角色 ≥155；玉石已佩戴；`ysRankNum>=1`（否则上限为 0）；`item_list` 均为 `group==26 && type==9` 的提炼石且数量合法 | 累加 `hero_jade_data#"14"[base_id].exp` → `ysTlExp(16)`；按 `"10"` 逐级升级 `ysTlLev(15)`，封顶 `"11"[rankNum].extract_lev` | `R20072{res:1,lev=ysTlLev,exp=ysTlExp}` + `R20002` |
| `S20073` | 角色 ≥155；玉石已佩戴；`color>=6`；**元宝 ≥ `"12"[rankNum]`** | 扣元宝；为每条已有的 `ysAttrN`(20..24) 生成候选池 id（按 type 切半池 + 等概率）写进 `ysAttrN_t`(25..29) | `R20073{res:1,hero_id,pos}` + `R20002`（客户端靠推送刷新候选列） |
| `S20074` | 存在 `ysAttrN_t`(25..29) 候选 | 把 25..29 的值覆盖到 20..24（配对按下标）；候选可保留或清空（建议保留） | `R20074` + `R20002` |

> 所有回包都必须在 `res==0` 时填 `msg`（客户端直接 `showErrorMsg(msg)`，见 §2/§3.4/§5.4/§6）。
> 所有成功路径都**必须补推 `R20002`**，客户端不会自己重新请求（`on20050~on20054`、`rv2007x` 全都不发新请求）。

### 11.2 需要读写的存档字段

```
hero.jade_list[] = { id, base_id, pos, exattr:[{type,target,value,desc}] }
  exattr 需维护：7(ysLev) 8(ysExp) 15(ysTlLev) 16(ysTlExp) 17(ysRankNum) 20..24(ysAttrN) 25..29(ysAttrN_t)
bag.items[]：玉石实例与其 exattr 必须**跟着实例走**（脱下/换位后星级阶数不能丢）
role.money / 元宝（base_id 2）—— S20073 消耗
```

注意现服务端 `EquipEntry`（`server/src/game/modules/hero.ts:72`）与 `gm.ts:164-165` 写的
`{id, base_id, pos, lev, exattr: []}` 是**非客户端口径**（多了顶层 `lev`、`exattr` 为空），
真实下发必须按 §1.1 的 exattr 结构填，否则客户端星级/阶数/提炼/洗炼全显示 0。

### 11.3 需要的配置 sheet

`hero_jade_data`（`fc/attr/talent_list/desc2`）、`hero_jade_pos`、`hero_jade_type`、`hero_jade_limit`、
`hero_jade_lev`、`hero_jade_exp`、`"7"`、`"8"`、`"10"`、`"11"`、`"12"`、`"13"`、`"14"`（同一文件
`server/data/config/config/hero_jade_data.json`）+ `item_data.json`（group 25/26 的 type/color/name）+ 元宝 base_id 2。

### 11.4 边界条件清单

- 上限：强化 `stren_lev`（色1..6 → 2/4/6/8/10/10；type5..8 → 3）；提炼 `"11"[rankNum]`（10/20/30/40/50）；
  升阶 `ysRankNum` 5；洗炼属性条数 5。
- 材料不足：`11006`；元宝不足：`11009`；未选材料：`11010`（提炼）/`"请选择强化材料"`（强化）；
  提炼到顶：`11005`；无可替换属性：`11008`；孔位未解锁：客户端按 125 级/星级判断（服务端也要拒）。
- 孔位被占：`S20050` 到已占孔位应视为替换（客户端一键穿戴只在空位或更优时发），服务端建议
  "原位玉石回背包（保留 exattr）+ 新玉石装上去"。
- 未穿戴：`S20054/20070/20071/20072/20073/20074` 的 `(hero_id,pos)` 没有玉石 → `res=0`。
- 类型不匹配：`item.type != hero_jade_pos[pos].need_type` → `res=0`。
- `rankNum==0` 时 `S20072` 必拒（提炼上限为 0）；`rankNum==0` 时 `S20071` 必拒（应走 `S20070`）。
- 颜色/阶段越界：色1..4 不能升阶（`sheet7` 无记录）；`rankNum==5` 或 sheet8 的 `loss==""` → 到顶。
- 背包实例不存在 / 数量超过 `quantity` / 材料 `group/type` 不符 → `res=0`。
- 升阶消耗的玉石若带 `ysLev/ysExp`，按 `hero_jade_lev[..].back_exp + ysExp` 折算粉尘返还（§4.1、§3.2）。
- 洗炼候选（25..29）与生效属性（20..24）必须**成对**、`exattr` 数组顺序稳定，否则客户端列表错位（§1.2）。
- 溢出经验转粉尘（§10.3）需同时给背包推送/`R20004` 类道具更新，否则客户端材料数不变。

---

## 12. 汇总

**已确认的协议（10 个）**：`S20050`（穿戴，`item_id` = **背包实例 id**）`S20051`（脱下）`S20052`（两武将孔位互换）
`S20053`（**其它武将同一孔位的玉石列表**，字段 `base_id/pos/hero_id/hero_name/exattr`，无实例 id）
`S20054`（强化，材料 = 同 type 粉尘或同 type 非色6 玉石，经验走 `hero_jade_exp` / `hero_jade_lev.back_exp`）
`S20070`（色5→色6 首次升阶，`hero_jade_data#7`）`S20071`（阶数 1→5，`hero_jade_data#8`）
`S20072`（**提炼**，材料 = 提炼石 4001001-4）`S20073`（**洗炼**，消耗元宝）`S20074`（**替换**，把 25..29 覆盖 20..24）。
玉石共 **8 个孔位**，第 i 位只放 `type==i` 的玉石，125 级 + 武将 1 星解锁。

**缺口**：升阶成功率/失败规则、洗炼随机权重、每日次数、同 `base_id` 重复穿戴规则、溢出经验转粉尘的
具体口径，配置表与客户端都查不到（见 §10）。

**最关键的 3 个坑**：
1. **`S20073/S20074` 是洗炼/替换，不是提炼；`S20072` 才是提炼** —— 按任务书起点实现会把两个页签的功能对调。
2. **星级/经验/阶/提炼全在 `exattr` 里（type 7/8/15/16/17），`exattr` 里 20..24 与 25..29 存的是
   「属性池 id 1..10」而不是属性数值**，真实数值必须用 `hero_jade_data#"13"[100000+100*tlLev+id].attr` 反查；
   服务端 `jadeAttrOf` 现在读顶层 `lev` 且完全没算洗炼属性（§8.3）。
3. **所有操作都是"客户端只判 `res`，数据靠 `R20002` 武将推送"**（`R20054/R20072` 的 `lev/exp` 被忽略）
   —— 服务端若只回包不推送，客户端界面会一直不动。
