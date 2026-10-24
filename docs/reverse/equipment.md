# 装备（神兵）系统 —— 穿戴/卸下

> 结论：**`S20010` 不是"合成武将"，而是「穿戴装备」**。我们原来把它实现成了
> 「用一个道具换一个武将」，所以客户端点「一键装备」永远回 **"道具不足"**。

## 1. 协议（客户端权威结构）

```
S20010 { hero_id:int32, item_id:int32 }   ← item_id 是**背包里的实例 id**（不是 base_id）
R20010 { res:int8, msg:string, hero_id:int32 }

S20011 { hero_id:int32, eqm_id:int32 }    ← 卸下（eqm_id 传**装备位 pos**）
R20011 { res:int8, msg:string, hero_id:int32 }
```

客户端 `HeroCtrl`：

```js
sd20010 = function (t) { e.hero_id = this.curHDt.id; e.item_id = t; sendMsg(S20010, e) }
on20010 = function (t) { if (0 == t.netData.res) showErrorMsg(t.netData.msg) }   // 成功时静默
```

→ **成功时客户端什么都不做**，靠服务端推 `R20000`（武将列表）刷新面板。

## 2. 配置

- **装备 = `item_data.get_data[base_id].group === 3`**（共 92 件）
- **装备位 = `.type`**：`1=武器 2=衣服 3=护腿 4=鞋`
  （与客户端 `BackpackConst.EItmGp.gp3` 的分组一致）
- 属性在 `.attr` 里，例如 `木剑 {13:120}`（攻击+120）、`布衣 {29:40}`（物防+40）
- 套装：`hero_eqm_data.suitBase / suitMap / suitAttr`（17 / 68 / 51 行）

## 3. 服务端实现（`server/src/game/modules/hero.ts`）

`onEquip`（S20010）：

1. 按**实例 id** 找背包道具（`findItemById`）
2. 校验 `group === 3`，取 `type` 作装备位
3. 同一位已有装备 → **先卸下回背包**（数量守恒）
4. `removeItemById`（★ 不能用 `removeItem(base_id)`，同 base 多件会删错）
5. 写进 `hero.eqm_list`（`{id, pos, base_id}`）
6. 回 `R20010 {res:1}` + 推 `R20000` / `R20001` / `R12011`

`onUnequip`（S20011）：按 `pos` 或实例 id 找到装备 → 回背包 → 重推列表。

## 4. 实测（`server/tools/equipTest.ts`）

```
武将 id=1
背包里的装备实例: 4 件  5001010(id=1001) 5001020(id=1002) 5001030(id=1003) 5001040(id=1004)
① 穿戴: 成功 4/4   hero.eqm_list = [{pos:1 武器}, {pos:2 衣服}, {pos:3 护腿}, {pos:4 鞋}]
② 卸下武器: res=1  剩余 [{pos:2}, {pos:3}, {pos:4}]
```

## 5. 还没做

- **装备属性没进 `attr_list`**：`heroAttrs()` 目前只汇总 `heroBase.attr` + 等级成长 +
  进阶 + 升星，**没有读 `eqm_list`** → 穿上装备战力不变。需要把
  `item_data.get_data[base_id].attr` 累加进去（按 `pos` 去重，取当前穿戴的那件）。
- **强化/精炼**（`hero_weapon_data`）与**套装效果**（`suitAttr`）未实现
- 神兵（`weapon_list`）是另一套系统，面板上那 2 个格子属于它
