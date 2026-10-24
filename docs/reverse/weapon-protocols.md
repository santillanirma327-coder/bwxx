# 神兵（weapon）与武将觉醒协议规格

> 2026-10-05 新增。神兵 = 道具分组 `EItmGp.gp11`，挂在 `hero.weapon_list`（**每武将 1 个孔位**）；
> 武将觉醒 = `hero.wake_lev`（面板 `HeroGodUi`，`viewName = 'herogodui'`）。
> 实现：`server/src/game/modules/weapon.ts`（神兵）+ `hero.ts: onWake()`（觉醒）。

---

## 0. 协议总表

| 协议 | 客户端入口 | 说明 | 状态 |
|---|---|---|---|
| `S20020 {hero_id,item_id}` | `send20020` @18583 | **穿戴神兵**（`item_id` = 背包实例 id） | ✅ |
| `S20021 {hero_id,pos}` | `send20021` @18591 | **脱下** | ✅ |
| `S20022 {hero_id,pos}` | `send20022` @18599 | **强化 +1 级** | ✅ |
| `S20023 {list[{id,num}]}` | `send20023` @18615 | **分解**（按 `strengthen[lev].back` 返还） | ✅ |
| `S20015 {id,loss_list}` | `HeroGodUi.clickBtnHandler` @86941 | **武将觉醒**（`wake_lev + 1`） | ✅ |

### ⚠️ `S20015` 的语义纠正（原来被当成"神兵强化"）

上一轮把 `S20015` 实现成了"神兵强化"，**是错的**。证据链：

1. 发送点只有一处：`HeroGodUi`（`viewName = 'herogodui'`，@86921-86952）：
   ```js
   this.cost_data = this.m_curCtrl.gWakeMaterials(i.base_id, 1);   // 觉醒材料
   s = gHLevLimit(i.star, i.stage, i.wakeLev);                     // 当前等级上限
   r = gHLevLimit(i.star, i.stage, i.wakeLev + 1);                 // 觉醒后等级上限（面板显示 cur → next）
   ```
2. `gWakeMaterials` 读的是 **`hero_data#heroWake`**（`gHeroWakeCfg()` → `hero_data_json.heroWake`，@81455），
   字段是 `wake_item_loss` / `wake_hero_loss` / `decompose`；
3. 回包处理 `scmd20015Handler`（@18558）展示的是「fc / 等级上限 / 天赋解锁（星 6、9、10）」。

⇒ **`S20015` = 武将觉醒**；**神兵强化 = `S20022`**（`send20022`，@56511/@56515 的强化按钮）。

---

## 1. 神兵

### 1.1 数据模型（三条与命格/玉石不同的口径，都踩过）

1. **神兵穿戴后仍留在背包**：客户端面板是 `bagCtrl.gItemData(hero.weapon_list[0])`，
   拿 `weapon_list[0].id` 回**背包**找那件道具读强化等级
   （`R20000.weapon_list` 的 schema 只有 `{id,base_id,pos,exattr}`，**没有 `lev`**）。
   ⇒ 服务端**不能**把道具移出背包，否则客户端读不到等级、也读不到图标。
2. **强化等级写在背包道具的 `lev` 上**（`R17001.items[].lev`），武将条目同步一份做兜底。
3. **每武将 1 个孔位（`pos = 1`）且必须专属**：`hero_weapon_data#base_info[武将base_id] = {weapon_id, need_star}`。

### 1.2 强化消耗（★ 老实现差了一级）

`hero_weapon_data#strengthen[lev]`（0~100）：

| 字段 | 含义 |
|---|---|
| `attr` | **当前等级**的属性（`strengthen[0].attr` 是 `""`） |
| `num` | 需要的**同款神兵个数**（低级 0，高级 4/9/18…） |
| `loss` | 升到 `lev+1` 的**材料**（`""` = 已满级） |
| `back` | 分解/当材料时的返还（`artifact_soul` + 百变神兵 `1000150` + 铜钱） |

依据：客户端 `getShenBingStrengCostList(base_id, lev)`（@19597-19610）读的就是
**`strengthen[lev]` 的 `num` + `loss`**。老代码用 `strengthen[lev + 1].loss` ⇒ **每次多收一级的钱**
（实测：+0→+1 收 4000 才对，老代码收 6000）。

### 1.3 分解

`S20023` 的 `id` = 背包实例 id。返还 = `strengthen[该件等级].back`。
**正被穿戴的那件不能分解**（客户端列表里不会给，但服务端必须自己拦）。

---

## 2. 武将觉醒（`S20015`）

配置 `hero_data#heroWake[目标等级]`：

```json
{"1": {"lev": 1,
       "wake_item_loss": {"0": {"type":"loss","label":"item","base_id":1000050,"num":20000}},
       "wake_hero_loss": "{self_point,6,1},{rand,9,1}",
       "decompose": {...}}}
```

- 只有 `heroBase.wake_lev > 0` 的卡能觉醒（**51 张**；普通卡如曹休 `101010` 的 `wake_lev = 0`）；
- 上限 = `heroBase.wake_lev`（当前表**每张卡只有 1 级**）；
- 消耗 = `wake_item_loss`（**服务端按配置扣**，道具 `1000050` × 20000）
  + 客户端 `loss_list[].ids` 里的**材料武将**（与升星同一套校验：存在、未锁定、不能是自己）；
- 成功后 `hero.wake_lev += 1` ⇒ `lev_limit` 按 `{star, stage, wake_lev}` 提升、解锁星 6/9/10 的天赋。

实现要点：**先 `canAfford()` 检查道具，再删材料武将** —— 顺序反了会在道具不足时白丢武将
（`hero.ts: onWake()` 里留了注释）。

---

## 3. 未找到 / 存疑

1. `hero_data#heroWake` 只有 1 级，**更高级别的消耗口径**未知（表里没数据）。
2. `wake_hero_loss` 的 `"{self_point,6,1},{rand,9,1}"` 语法：客户端 `getlossData` 会解析成
   list1/2/3（本体 / 同国 / 随机），但**具体星级与数量口径**没有服务端旧实现可对照；
   当前实现**信任客户端给的 `loss_list[].ids`**（材料武将），另外按配置扣道具。
3. `loss_list[].item_ids[].id` 的语义（背包实例 id 还是 base_id）仍**未实证**
   ⇒ 当前实现**不用**它（配置里的 `wake_item_loss` 才是权威）。
4. 神兵 `exattr` 在协议里存在，但客户端读等级走背包 `lev`；`exattr` 目前没有明确用途。
