# 命格（宝器）系统协议与配置规格

> 客户端里叫 **seal / 宝器**（道具分组 `EItmGp.gp22`），服务端实体是 `hero.seal_list[]` +
> `hero.dragon_seal_list[]`。本文所有结论都标了**依据**（`reference/third-party/main.beautified.js:行号`
> 或 `配置表#sheet`），查不到的直接写"未找到"，没有猜。
>
> 实现落在 `server/src/game/modules/seal.ts`（协议）+ `server/src/game/services/equipSlots.ts`（槽位）
> + `server/src/game/services/fighting.ts: sealAttrOf()`（战力）。

---

## 0. 协议总表（客户端实际发起，20000~20099 里与命格相关的就这 5 个）

| 协议 | 客户端入口 | 请求字段 | 回包 | 说明 |
|---|---|---|---|---|
| `S20040` | `HeroCtrl.send20040` @20016 | `{hero_id, item_id}` | `R20040 {res,msg,hero_id}` | **穿戴**（`item_id` = **背包实例 id**） |
| `S20041` | `send20041` @20024 | `{hero_id, pos}` | `R20041 {res,msg,hero_id}` | **脱下** |
| `S20042` | `sd20042` @20032 | `{hero_id, pos, up_num}` | `R20042 {res,msg,hero_id,pos,new_lev}` | **强化**（`up_num` 缺省 1） |
| `S20043` | `sd20043` @20052 | `{hero_id, pos}` | `R20043 {res,msg,hero_id,pos}` | **精炼** |
| `S20044` | `send20044` @20796 | `{list[{id,num}]}` | `R20044 {res,msg}` | **分解**（返还命魂） |

★ 客户端这些回包**只看 `res`**（`on20040`@20021、`on20042`@20039、`on20043`@20058 都只判 res），
成功路径**必须补推 `R20000`**（服务端用 `markSystemDirty(player,'hero')` 做），否则界面不动。

---

## 1. 数据模型

### 1.1 `seal_list[]` 与 `dragon_seal_list[]`

```
hero.seal_list[]        = { id, base_id, pos, exattr:[{type,target,value,desc}] }
hero.dragon_seal_list[] = { pos, dragon_seal_lev, dragon_destiny_lev }
```

- **`base_id` 必须是 7 位道具 id**（`item_data.get_data` group 22，共 40 个）：
  `6001010`=功曹印(type1/color1)、`6001020`=刀兵鼓(type2/color1)、`6002010`=典军印(type1/color2)…
  - 依据：客户端 `getSealInfoDataByBaseId(base_id)` 拿 `hero_seal_data#1[base_id]` 取 `max_lev`（@20195-20206）；
    `getSealLevUpData(base_id, lev)` 用 `1e4*item.type + 1e3*item.color + lev` 查强化表（@20207-20220）。
  - ⚠️ **`hero_seal_data#6` 的键（`60010105` 这种 8 位）不是道具 id**：它是"某 base_id 升到某品质"的
    记录（`seal_bid*10 + color`，`to_bid` = 该品质对应的道具 id）。往 `seal_list[].base_id`
    里写 8 位 id ⇒ `item_data` / `hero_seal_data#1` 都查不到 ⇒ **面板空白、图标丢失**
    （前几轮 `设命格` 默认值就是这么写的，2026-10-05 已修）。
- **`pos` 1=印(seal1) 2=鼓(seal2)**，由**道具 `type`** 决定：
  `getHeroEquipType(group,type)` @19034-19040：`gp22 && type==1 → equipTypeList.seal1(6)`、
  `type==2 → seal2(7)`；`get20001Data` 里按 `[1,2]` 两个位置装配（@12656-12666）。
- **等级放在两个地方，互为兜底**：
  - `dragon_seal_list[].dragon_seal_lev` = **强化等级**（服务端权威；客户端在道具缺
    `exattr[sealStren]` 时会用它补齐，@20642-20651）；
  - `dragon_seal_list[].dragon_destiny_lev` = **天命等级**（`hero_seal_destiny_data`）；
  - `seal_list[].exattr` 里：**`sealStren=3`** 强化等级、**`sealRefine=4`** 精炼等级、
    `mgLev=11` 命格等级（`hero_seal_destiny_data` 那套，见 §4）、`passNum=12` 本国过关数。
  - 依据：`ComCt.IEquipAttrType` @78945-78947。

### 1.2 我方实现（`equipSlots.ts` + `seal.ts`）

- 穿戴：`wearEquip(..., pos=0)` → 位置由道具 `type` 推出（1/2）；同位置已有则**先退回背包**再穿新的
  （客户端一键穿戴就是逐个发 `20040`，直接拒绝会让一半格子装不上）。
- 脱下：`takeOffEquip` → **沿用原实例 id** 退回背包（新建 id 客户端会认成"另一件"）。
- 强化：先读 `dragon_seal_list`，没有就读 `exattr[3]`；逐级扣 `#2[...lev].loss`，
  写回 **`dragon_seal_list` 与 `exattr[3]` 两处**（服务端 fc 与客户端面板各读一处）。
- 精炼：`exattr[4] + 1`，扣 `#3[...refine_lev].loss`。
- 分解：按背包实例删除，返还 `#1[base_id].resolve_soul` 点**命魂**（`label:'hero_soul'`）。

---

## 2. 配置表口径（`hero_seal_data.json`）

| sheet | 行数 | 主键 | 字段 | 用途 |
|---|---|---|---|---|
| `1` | 40 | `base_id`（7 位） | `country_type, resolve_soul, max_lev, max_refine_lev` | 单件命格的**强化上限/精炼上限/分解返还** |
| `2` | 310 | `type*10000 + color*1000 + lev` | `type,color,lev,loss,attr,back` | **强化表**：`loss`=器魂(20)+铜钱(4)、`attr`、`back`=降级/分解返还 |
| `3` | 190 | `type*10000 + color*1000 + refine_lev` | `refine_lev,num,loss,attr,return_num,back` | **精炼表**：`loss`=夜明珠(1000230)+铜钱 |
| `4` | 16 | 档位 0..15 | `refine_lev, attr{22,23}` | **精炼大师**：门槛 `refine_lev` 0/2/4…30 |
| `5` | 11 | 档位 0..10 | `stren_lev, attr{11,13}` | **强化大师**：门槛 `stren_lev` 0/5/10…50 |
| `6` | 200 | `seal_bid*10 + color` | `seal_bid,color,to_bid` | 命格品质记录（**不是道具**），`to_bid` = 该品质的道具 id |

- 强化表主键公式来自客户端：`getSealLevUpData` 里 `r = 1e4*i.type + 1e3*i.color + e`（@20207-20215），
  `i` = `item_data[base_id]`。行数核对：color1..5 的 `max_lev` 是 10/20/30/40/50 ⇒
  `(11+21+31+41+51)×2 = 310` ✓；精炼 `max_refine_lev` 6/12/18/24/30 ⇒ `(7+13+19+25+31)×2 = 190` ✓。
- **命格分两系**（同一 lev 的属性不同）：`type1`（印）给**生命** `{11:...}`、
  `type2`（鼓）给**攻击** `{13:...}`。例：`#2[11005]` → 生命 4800；`#2[21005]` → 攻击 480。
- 消耗是**资源伪道具**（`label:'item'` + `base_id` 20 器魂 / 4 铜钱 / 1000230 夜明珠）⇒
  必须走钱包（`services/rewards.ts: costByDesc` 2026-10-05 修了这个：原来当背包道具扣，
  **永远扣不动**，见 §5）。

---

## 3. 强化 / 精炼的等级语义

- **强化等级**（`sealStren`）0 ~ `#1[base_id].max_lev`（10/20/30/40/50，按 color）。
- **精炼等级**（`sealRefine`）0 ~ `#1[base_id].max_refine_lev`（6/12/18/24/30，按 color）。
- 客户端面板（`getSealTipsData` @144787-144799）：
  `强化等级：{streng_lev}/{max_lev}`、精炼同理；`shareqhLev/sharemgLev` 是看**别人**命格时用的共享等级。
- **强化大师/精炼大师**（@20363-20382，逐字核对）：
  ```js
  minStreng = Math.min(pos1 的 sealStren, pos2 的 sealStren);   // 缺一个位置 = 0
  档位      = max{ key : #5[key].stren_lev <= minStreng };       // 返回的是**档位 key**
  属性      = #5[档位].attr
  ```
  **是"两件取最小"，不是求和**——只穿一件时 `min = 0` ⇒ 大师加成不生效。
  精炼大师同理（`#4`，字段 `refine_lev`）。
  ❓注意：`#3` 的 `num`/`return_num`（形如 `"{1,2},{2,1}"`）是"精炼大师进度"的另一种写法，
  客户端 `getSealJlData` 会解析成 `needNumList/returnList`，但**战力口径只看 `#4` 档位**（已按此实现）。

---

## 4. 天命（destiny）与"命格等级 mgLev"

- `hero_seal_destiny_data#3` 主键 = `color*10000 + lev`（品质 1..5，等级 0..100），
  品质 5 满级给 生命 +660000 / 攻击 +99000 / 物防 +66000 / 法防 +66000 + 万分比 5000（+50%）。
- 客户端属性面板 `getSealInfoDataByBaseId → getMgLevDt(color, mgLev)`（@144788-144792），
  另有 `getMgLevDt` 的"激活条件" `cActivate(key, color, passNum)`（本国过关数）。
- **没有找到"升天命"的协议**：20000~20099 里与 `mgLev` 相关的发送点为零
  （`tools/list_sends.js 20000-20299` 全量核对）。⇒ 天命只能由服务端/活动写入，
  我方目前由 `dragon_seal_list.dragon_destiny_lev` + GM `设命格` 提供。
  **`S20042` 改的是 `dragon_seal_lev`（强化），不是天命**（依据：`sd20042` 发送前
  记录的是 `getHeroSealStrengDsLev`，即强化大师档位）。

---

## 5. 本次实现顺带修掉的坑（都在代码注释里）

1. **`costByDesc` 把资源当背包道具扣**（`services/rewards.ts`）：
   `hero_seal_data#2.loss = {item, base_id:20 器魂} + {item, base_id:4 铜钱}` 是**资源伪道具**
   （`attrs.ts: RES_ITEM_BASE_ID`：1 经验 / 2 元宝 / 4 铜钱 / 13 武将经验…）。
   `grantByDesc()` 一直会转钱包，`costByDesc()` **没有** ⇒ 命格强化、玉石洗炼（元宝）
   这类消耗**永远扣不动**（背包里找不到"铜钱"道具 → 返回 false → 玩家攒够钱也升不了级）。
   现在两边一致：伪道具走钱包，真道具走背包。
2. **`sealAttrOf` 在 `dragon_seal_list` 为空时整个 return** ⇒ "只穿了命格、还没强化"
   的武将**一点命格属性都没有**。现在按 `seal_list ∪ dragon_seal_list` 的位置集合遍历，
   强化等级 `dragon_seal_list` → `exattr[sealStren]` 双向兜底。
3. **品质取错表**：原来只查 `hero_seal_data#6[base_id].color`（8 位键），
   现在优先 `item_data[base_id].color`（客户端口径），6 号表只作旧数据兜底。
4. **精炼属性、强化/精炼大师完全没进战力** ⇒ 已补（`#3` / `#4` / `#5`）。
5. **`设命格` GM 写 8 位 id**（见 §1.1）⇒ 已改为 7 位道具 id + 同步写 `exattr`。

---

## 6. 未找到 / 存疑（不要当成结论）

1. **命格升品（color 1→5）的协议**：`hero_seal_data#6` 有 `{seal_bid,color,to_bid}`，
   但 20000~20099 里**没有**对应发送点（全量扫过）⇒ 配置有、协议没做。
   ❓推测它属于某个活动/龙脉系统（`dragon_seal_list` 的命名暗示"龙脉命格"）。
2. **`back`（`#2/#3` 的"返还"）在什么操作里用**：客户端只在"降级/分解"类界面读它，
   本次实现**没用** `back`（强化不可降级、分解按 `resolve_soul` 返还）。❓
3. **同 `base_id` 是否禁止重复穿戴**：客户端 `gSyYsBoo` 恒 `return false`（@19862-19864，
   本客户端像是被裁剪过）⇒ 原始规则无法确认；我方**允许**（只有 2 个孔位 + 类型约束）。
4. **天命等级的升级协议与消耗**：未找到（见 §4）。
5. **命格"共鸣/激活"条件**（`cActivate` 用的 `passNum` 本国过关数、`base_data[101/102]`）：
   客户端有，但服务端没有对应存档字段 ⇒ 本次未实现。

---

## 7. 自检与验收

- 离线：`node server/tools/jadeSystemTest.ts`（命格强化/精炼/大师口径共 29 项）✓
- 真机：`node server/tools/equipSlotTest.ts ws://127.0.0.1:9001`（穿戴→强化→精炼→分解全链路）✓
- 回归：`fcCheck`（全部 694 个武将 fc 与 `attr_list` 重算一致）、`sealFcTest`、`heroFcTest` 全绿。
