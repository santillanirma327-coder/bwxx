# 战马（horse）协议与配置规格

> 2026-10-05 新增。战马 = 道具分组 `EItmGp.gp31`（碎片 = `gp32`），挂在 `hero.horse_list`
> （**最多 2 个孔位**）。实现：`server/src/game/modules/horse.ts`
> + `services/fighting.ts: horseAttrOf()`（属性/战力）。

---

2026-10-26更新：20063/20064已完成只读资格、原子激活、即时刷新/头像所有权和永久加成的[原生验收](horse-handbook-settlement.md)。

## 0. 协议总表

| 协议 | 客户端入口 | 状态 |
|---|---|---|
| `S17056 {pieces_bid,num}` | BackpackCtrl.sd17056 | ✅ 原15碎片配方，独立实例/原子落盘，见[最新验收](horse-fragment-settlement.md) |
| `S20055 {hero_id,pos,item_id}` | `sd20055` @21620 | ✅ 穿戴 |
| `S20056 {hero_id,pos}` | `sd20056` @21626 | ✅ 脱下 |
| `S20057 {src_hero_id,src_pos,tar_hero_id,tar_pos}` | `sd20057` @21632 | ✅ 两武将互换 |
| `S20058 {hero_id,pos}` | `sd20058` @21638 | ✅ 同位置列表（别的武将骑的，带 `exattr`） |
| `S20059 {hero_id,pos}` | @21654 | ✅ 升级 +1（消耗战马青草 `75`） |
| `S20065 {hero_id,pos,up_num}` | @22430 | 非战马，实际属宝器天命（seal）；战马升级为20059 |
| `S20060 {hero_id,pos}` | @21678 | ✅ 升星（消耗该马自己的**碎片** `7001X0Y`） |
| `S20061 {list[{id,num}]}` | @21707 | ✅ 分解（马 → `decompose_return`；碎片 → `hero_horse_piece.award`） |
| `S20062 {list[{id,num}]}` | @21713 | ✅ 重生（花 `reborn_gold` 元宝清零 + 返还 `reborn_return` 碎片） |
| `S20063 {}` | @21725 | ✅ 图鉴（`status` 0 未集齐 / 1 可领 / 2 已领） |
| `S20064 {id}` | @21719 | ✅ **图鉴领奖**（`id` = `handbook_id`；奖励 `attr` + `power`，**全队**） |

---

## 1. 数据模型

```
hero.horse_list[] = { id, base_id, pos(1|2), exattr:[{type,target,value,desc}] }
```

- **战马穿戴后仍留在背包**（与神兵同、与命格/玉石不同）：
  客户端选马列表来自背包（`findGoodsByGroupAndType(gp31)`，@19794 读 `l.quantity/l.color`），
  并用 `chkHrsSy` 把"已骑乘"标出来 ⇒ 道具**不能移出背包**。
- 等级/星级/阶都在**背包实例的 `exattr`** 上（`ComCt.IEquipAttrType`）：
  **`hrsLv = 9`**、**`hrsStar = 10`**、**`hrsStg = 14`**（`hrsStg` = 升星表里的 `stage`）。
- 战马 `color` 取自 `item_data[base_id].color`：`7000101..` → 2、`7000201..` → 3、`7000301..` → 4
  （配置里**没有** color 字段，只有 `item_data` 有）。

### 孔位与限制（全部来自配置）

| 来源 | 内容 |
|---|---|
| `hero_horse_key` | `open_lev = 140`（开系统 + 1 号位）、`second_open_lev = 150` + `second_hero_star = 12`（2 号位）、`max_wear_num = 2`、`max_star = 3`、`reborn_gold = 50` |
| `hero_horse_unlock` | `{140 → unlock_num 1}`、`{150 & star15 → 2}` |
| `hero_horse_wear[horse_id].suit_hero` | 逗号分隔的**武将 base_id 名单**；非空时只有名单里的武将能骑（例：`7000302` 是输出武将专用），空串 = 所有武将 |

---

## 2. 属性与战力口径（客户端 `gHrsAttr`，@22225-22255）

```js
color = item_data[base_id].color
star = exattr[hrsStar], stage = exattr[hrsStg], lev = exattr[hrsLv]
starRow = hero_horse_star [color*1000 + star*100 + stage]    // {fc, attr, attr_per_1, attr_per_2}
levRow  = hero_horse_lev_attr[color*1000 + lev]              // {attr}
mulHpDmg = 1 + starRow.attr_per_1/1e4      // 生命(11)/攻击(13) 用
mulOther = 1 + starRow.attr_per_2/1e4      // 其它属性 用
for (k,v) in levRow.attr:
  k == 11 || k == 13 ? floor((v + starRow.attr[k]) * mulHpDmg) : floor(v * mulOther)
fc += starRow.fc
```

- ⚠️ 客户端**只遍历 `levRow.attr` 的键**：`starRow.attr` 只对"等级表里也存在"的属性生效
  （所以要用 lev 表的键做驱动，而不是把两张表的属性都加起来）。
- `attr_per_*` 是**放大倍率**（`12000` → ×2.2），不是属性值 —— 别和 `levRow.attr` 里的
  `78/79`（抗暴/闪避，本身是属性值）混在一起。
- 实测（惊帆 `7000101`，color2）：0 级 0 星 → 生命 7200 / 攻击 720 / 抗暴·闪避 400 / 固定战力 12000；
  0 级 1 星 → 生命 18480 / 抗暴 600 / 固定战力 24000；
  100 级 5 星司马懿骑 50 级 2 星战马：**该武将 fc 71728 → 319893**。

---

## 3. 配置表全貌（`hero_horse_data.json`，10 个 sheet）

| sheet | 行数 | 主键 | 用途 |
|---|---|---|---|
| `hero_horse_data` | 15 | `horse_id` | 马名/`max_lev`/`decompose_return`（马魂 74）/`reborn_return`（碎片） |
| `hero_horse_lev_attr` | 303 | `color*1000 + lev` | 等级属性（color 2/3/4 × 0~100 级） |
| `hero_horse_lev_data` | 303 | `color*1000 + lev` | 升级消耗：`item_loss` = 战马青草(75) × N，`return` = 返还 |
| `hero_horse_star` | 39 | `color*1000 + star*100 + stage` | 星级属性 + `fc` + `attr_per_1/2` + `loss_other.pieces`（升星碎片） |
| `hero_horse_skill` | 60 | `horse_id*100 + star` | 星级解锁的战斗技能（战斗侧，未接） |
| `hero_horse_wear` | 15 | `horse_id` | `suit_hero`（骑乘武将名单） |
| `hero_horse_handbook` | 12 | `handbook_id` | 图鉴：`horse_id1`+`horse_id2` 集齐 → `attr`/`power` |
| `hero_horse_key` | 7 | key | 常量（开启等级 / 孔位数 / 重生元宝 / 最高星 …） |
| `hero_horse_unlock` | 2 | `lev` | 孔位解锁表 |
| `hero_horse_piece` | 15 | `item_id`（碎片） | 碎片分解（→ 马魂 74） |

---

## 4. 实现细节与存疑

**升级 / 升星 / 分解 / 重生 / 图鉴领奖的消耗与返还**（全部已实现，`horse.ts`）：

| 操作 | 消耗 | 结果 |
|---|---|---|
| 升级 `20059` / 批量 `20065` | `hero_horse_lev_data[color*1000+lev].item_loss` = 战马青草 `75`（0→1 级 6000，逐级递增） | `exattr[hrsLv=9] += 1`（上限 `max_lev` 100） |
| 升星 `20060` | `hero_horse_star[color*1000+star*100+stage].loss_other.pieces` 个**该马的碎片**（碎片 id 取 `hero_horse_data[horse].reborn_return[0].base_id`） | `exattr[hrsStar=10] += 1`（上限 `max_star` 3） |
| 分解 `20061` | 无 | 马 → `decompose_return`（马魂 `74`，惊帆系 120 / 高阶 9600）；碎片 → `hero_horse_piece.award`（马魂 ×6） |
| 重生 `20062` | `reborn_gold` = **50 元宝**/匹 | 等级/星级/阶清零 + `reborn_return`（该马碎片 ×N） |
| 图鉴领奖 `20064` | 集齐 `horse_id1`+`horse_id2`（**背包里有**即可） | 写入 `horse.handbookTaken`，`attr`+`power` 作为**全队加成**进 fc |

### ★★ 顺手修掉的一个钱包字段 bug（`horse_soul` / `horse_exp`）

客户端 `main.beautified.js:83949`：
```js
this.attr_hrs     = t.horse_soul ? t.horse_soul : 0;   // 马魂
this.attr_hrs_exp = t.horse_exp  ? t.horse_exp  : 0;   // 战马青草
```
`AttrNameConst` 里 `PLAYER_HRS = 'attr_hrs'`（**-84**）、`PLAYER_HRS_EXP = 'attr_hrs_exp'`（**-85**）。
老实现把 R12011 的 `horse_soul` 指到 `ware_soul`(-76)、`horse_exp` 指到**武将经验**(-50)
⇒ 客户端里马魂/青草**永远显示 0**，战马升级"材料够了却升不了"。
现在：`RES_ATTR.attr_hrs → horse_soul`、`attr_hrs_exp → horse_exp`；
`LABEL_ATTR.horse_soul = -84`、新增 `horse_exp = -85`；
`RES_ITEM_BASE_ID` 加 `74: 'horse_soul'`、`75: 'horse_exp'` ⇒
**配置里 `base_id 74/75` 的奖/耗一律走钱包**（`grantByDesc` / `costByDesc` 同一口径）。
⚠️ `shop_data` 里有 8 处用 `label:'horse_soul'` 定价 —— 原来扣的是**兵魂**，现在扣马魂（算修正）。

### 仍存疑

1. **`stage`（`hrsStg=14`）由谁推进**：客户端全量 grep 只有**读**、没有任何写；
   升星表里星 2 却有 `stage 0..9`（`4200~4209`）⇒ 推测是服务端/别的玩法驱动。
   当前实现**不动 stage**，只把 star +1。
2. `hero_horse_skill` 的战斗技能（`skill_id`/`talent_id`）需要战斗侧支持（不影响 fc）。
3. 图鉴 `status = 2`（已领取）是推断值：客户端只区分 `0 / 1 / 其它` 的按钮形态。
4. 重生是否允许"骑乘中"的马：客户端从战马列表发起，**当前实现允许**（只清等级，不脱马）。
