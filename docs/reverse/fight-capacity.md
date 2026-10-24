# 战力（fc）计算 —— 客户端逆向笔记

> 结论摘要（可直接抄给服务端用）:
> ```
> 单武将 fc = floor( dmg*1 + phy_def*3 + spell_def*3 + hp_max*0.15 )
> 角色 fc   = Σ 该玩家所有武将 fc
> 属性       = heroBase.attr + hero_data.lev[10000*career+lev].attr
>              + hero_data.careerstage[{career,stage}].attr + hero_data.careerstar[{career,star}].attr
> ```
> 其它属性（暴击 / 增伤 / 免伤 / 各种百分比）**权重为 0**。

## 1. 权重表出处

客户端 bundle `apk_src/assets/game/js/main.min_e2686cb9.js`，`GlobalCtrl`（偏移 ~491611）：

```js
e.prototype.getAttrCoef = function (t) {
  return t == AttrNameConst.Player_dmg       ? 1    * this.fightFactor
       : t == AttrNameConst.Player_phy_def   ? 3    * this.fightFactor
       : t == AttrNameConst.Player_hp_max    ? .15  * this.fightFactor
       : t == AttrNameConst.Player_spell_def ? 3    * this.fightFactor
       : 0;
};
e.prototype.getAttrFighting = function (t, e) {          // 逐项 floor
  return t == Player_dmg ? Math.floor(this.getAttrCoef(t) * e)
       : t == Player_phy_def ? Math.floor(this.getAttrCoef(t) * e)
       : t == Player_hp_max ? Math.floor(this.getAttrCoef(t) * e)
       : t == Player_spell_def ? Math.floor(this.getAttrCoef(t) * e) : 0;
};
e.prototype.getFighting  = function (t) { /* Σ getAttrFighting(key,val) */ return Math.floor(e); };
e.prototype.getFighting2 = function (t) { /* 数组形态，同上 */ };
```

- `fightFactor` 在构造函数里 `e.fightFactor = 1`，**全局没有第二处赋值**（已用偏移 483369 起全文检索确认）
- 属性 id → 名字见 `server/src/game/services/attrs.ts` 的 `ATTR`（dmg=13, phy_def=29, spell_def=30, hp_max=11）
- 客户端调用点：`HeroCtrl.getIHeroTipsDt` → `s.power = GlobalCtrl.gInst().getFighting2(s.attrList)`、
  背包装备战力 `getFighting(item.attr)` 等 —— 全是同一个函数

## 2. 单武将属性求和（HeroCtrl.gHAttrSum，偏移 ~725779）

```js
gHAttrSum = function (star, stage, lev, career, baseId) {
  n = heroBase[baseId].attr 的拷贝
  h = hero_data.lev[10000 * career + lev]        // ★ 表里是累计值，直接相加，不要再乘等级
  n += h.attr
  c = careerstage[{career, stage}]               // 只加当前阶那一行
  n += c.attr
  u = careerstar[{career, star}]                 // ★ 只有 star>=5 有行；4 星及以下返回 null，直接跳过
  if (u) n += u.attr
  // 天赋（hero_talent_data）未实现，跳过
  // 若天赋带百分比: value = ceil(value * (1 + per/10000 + starRow.hp|dmg/10000))，四个基础属性各自乘
}
```

配置表字段名与 sheet 名的对应（`server/data/config/config/hero_data.json`）：

| 客户端调用 | 表 | sheet | 键 |
|---|---|---|---|
| `getHeroBaseByBaseId` | hero_data | `heroBase` | base_id |
| `getHeroLevDataByCareerAndLev` | hero_data | `lev` | `10000*career + lev` |
| `getHeroStageAttrByCareerAndStage` | hero_data | `careerstage` | `{career, stage}` |
| `getStarUpAttrDataByCareerAndStar` | hero_data | `careerstar` | `{career, star}` |

## 3. 角色总战力从哪来

客户端**不自己算**角色总战力：

- `main.min` 里 `R12011` 处理后，界面大数字直接用服务端下发的 `fc`
  （排行榜页 `myPowerLabel.text = RoleCtrl.gInst().getRoleInfo().fc`）
- 各队伍战力是本地 `Σ hero.fc`：
  `EmbattleCtrl.embattleBackList` → `s.power += o.fc`（o = `getHeroDataByHeroId` 的武将对象）
- 所以服务端 `12011.fc` 必须等于 `Σ 20000.list[].fc`，否则「布阵页」和「武将列表」两个数字会互相打架

## 4. 验证记录

| 数据 | 值 |
|---|---|
| 存档 rid=100000000027 上阵 6 人 | 少女小乔 1806 + 祝融 1800 + 乐进 1800 + 少年吕布 1800 + 步练师 1800 + 吕蒙 1800 = **10806** |
| 修复前服务端显示 | **5401**（旧公式 `Σ(val*0.5)` = 5406，用户看到的 5401 即此数量级） |
| 修复后端到端自测 | `R12011.fc = Σ 武将 fc = 134406`（88 个武将）✅ |

复现命令（服务端跑起来之后）：
```powershell
& $node server\tools\fcCheck.ts ws://127.0.0.1:9001 1
```

**常驻回归**（并入全链路自测，74/75，唯一失败是「1 级号推不过第 1 关」这条预期项）：
```powershell
& $node server\tools\simClient.ts ws://127.0.0.1:9001
#   20001 武将 fc == 客户端公式(attr_list 重算)
#   20004 升级后 20008 属性重算（含等级成长）
#   20004 升级后补推 12011（战力刷新）
#   12011.fc == Σ 20000.list[].fc
```

## 5. 服务端实现位置

| 文件 | 职责 |
|---|---|
| `server/src/game/services/fighting.ts` | 权重表 + `heroAttrs()`（gHAttrSum 等价）+ `heroFightCapacity()` |
| `server/src/game/modules/hero.ts` | 20000/20001 下发的 `fc` 与 `attr_list` |
| `server/src/game/modules/role.ts` | `computeFightCapacity()` = Σ 武将 fc，填进 12011.fc |
| `server/src/game/modules/initialSave.ts` | 新角色初始属性也用武将真实属性，不再写死 |
| `server/tools/fcCheck.ts` | 端到端一致性自测 |

## 6. 还没做（战力相关）

- **天赋**（`hero_talent_data`）：客户端会把激活天赋的属性加进 `attrList`，还带 `dmg_per/hp_max_per/phy_def_per/spell_def_per` 万分比放大。服务端目前没有天赋系统，所以带天赋的武将会比官服低一点。
- **装备 / 神兵 / 锦囊 / 战马 / 龙脉 / 命格** 等属性来源同样没进 `attrList`（战力会低），接各自系统时统一走 `heroAttrs()` 合并即可。
- `armor` 类百分比属性（`dmg_per` 51/53/54 等）在无天赋时对战力无影响，**不要**擅自加权重。
