# 武将进阶 / 突破（advancement）—— 配置与待办

> 面板：武将 → 「升5星」按钮 → 弹出「武将进阶」（皮肤 `hero/HPUiSk.exml`，客户端 `HPUi` 类）
> 协议：`S20005 {id}` → `R20005 {res,msg,id,stage}`，随后 `R20008 {id,stage,attr_list}`

## 1. 配置

| 表 | 含义 |
|---|---|
| `hero_data.stage` | 进阶档位门槛：stage0 需 30 级、1→40、2→50、3→60、**4→80**、5→100、6→999999（封顶） |
| `hero_data.careerstage[{career, stage}]` | **该档的属性**（`attr`）与**升到下一档的消耗**（`loss`） |

`loss` 的语义 = **从本档升到下一档的花费**（0→1 与官方面板显示的 `1万`+`50` 完全一致）：

| 阶 | 升到下一阶需要 | 累计属性增益 |
|---|---|---|
| 0 | 铜钱 10,000 + 进阶丹 ×50 | — |
| 1 | 铜钱 20,000 + 进阶丹 ×100 | 生命+2000 攻击+300 物防+100 法防+100 |
| 2 | 铜钱 40,000 + 进阶丹 ×200 | 生命+5000 攻击+750 … |
| 3 | 铜钱 100,000 + 进阶丹 ×500 | 生命+9400 … |
| 4 | 铜钱 200,000 + 进阶丹 ×1000 | 生命+15600 … |
| 5 | 铜钱 500,000 + 进阶丹 ×2000 | 生命+25100 … |
| 6 | —（封顶） | 生命+39200 … |

进阶还会解锁天赋（`hero_talent_data` 按 `10*star+stage` 索引），官方提示文案如
「一阶激活：攻击+300」。**天赋系统还没实现**。

## 2. 服务端现状（`server/src/game/modules/hero.ts`）✅ **已完整实现**

- ✅ `stage` 上限 6（`hero_data.stage` 只有 0..6 档；原来没上限，能无限进阶）
- ✅ **进阶扣材料已开启**（`HERO_STAGEUP_COST = true`）：按 `careerstage[{career,stage}].loss`
  扣铜钱 + 进阶丹，材料不足时**分类提示**缺什么（"进阶需要铜钱不足、进阶丹不足"）
- ✅ 进阶丹有稳定产地：**「过关斩将」副本**（`dungeon_data` type1，1200 层，
  `first_award` 每层首通给 5~12 个）—— 实测连打 10 层拿到 270 个
- ✅ 属性按 `careerstage` 正确参与战力/面板（`services/fighting.ts` 的 `heroAttrs`）
- ✅ 通用战力公式里 `stage>=4`（80 级突破）让武将**开局满怒 4 格**（见 battle-record.md）

### 实测（`server/tools/tmp_stageup_cost.ts`，连活服务端）

```
① 无材料进阶 → res=0 "进阶需要铜钱不足、进阶丹不足"      ← 正确拦截
② 刷 10 层过关斩将 → 进阶丹 270
③ 进阶 → res=1，stage 0→1，进阶丹 270→220（−50），铜钱 200000→190000（−10000）
```

⚠️ 新号铜钱为 0，而进阶要 1 万铜钱 —— 铜钱来自挂机/副本，属于正常经济循环。


## 2.2 ★★ 两个致命 bug（"进阶后点升级没用"）

### bug 1：`S20008` 没注册 → 进阶点了没反应

客户端点「进阶」发的是 **`S20008 { id, stage }`**（`HeroCtrl.send20008`），
而我原先只注册了 `S20005 { id }` → **服务端根本没处理**。
两个入口都要挂：`reg.on(NProto.S20008, onStageUp)` + `reg.on(NProto.S20005, onStageUp)`。

### bug 2：忽略客户端给的 `stage` → 服务端与客户端**阶段不同步**

客户端发的是**目标阶**（不是"升一阶"）。原实现只做 `hero.stage += 1`，于是：

- 客户端认为在 stage 2（面板显示上限 50）
- 服务端存档还停在 stage 0（上限 30）
- **升级时服务端按 stage 0 判上限 → 直接拒掉**（表现就是"进阶之后点升级没有用"）

修法：`hero.stage = Math.max(hero.stage + 1, 客户端给的 stage)`。

### bug 3：等级消耗表 key 用错 → 消耗从来不扣 + 连点只升一级

```ts
// 错：lev 表的 key 是 10000*career + lev（表里就是 10001/10002…）
const levCfg = data.record('hero_data', 'lev', hero.lev);
// 对：
const career = Number(base.career) || 1;
const levCfg = data.record('hero_data', 'lev', 10000 * career + hero.lev);
```

同时 `base` 在那个作用域里并不存在 → `ReferenceError: base is not defined` → **20004 整条异常**。

## 2.3 完整链路实测（`server/tools/breakthroughTest.ts`）

```
武将 44: lev=30 star=5 stage=1
① 连点升级到上限: lev=40（点了 11 次）     ← 连点正常（原来只升一级）
② 进阶 → res=1  stage 1→2                 ← 进阶正常（原来没反应）
③ 进阶后再连点 5 次: 成功 5  lev 40 → 45   ← 突破上限后能继续升
✅
```

## 2.4 GM 指令补充

`获得资源 {资源id} {数量}` —— 按**资源 id**发放（区别于「获得物品」走背包）。
武将经验是 **-50**（`RES_ATTR.hero_exp`），不是伪道具 13：

```
GM「获得资源 -50 500000」→ 资源 -50 +500000   （武将经验）
GM「获得非绑铜钱 5000000」→ 铜钱 +5000000
```


用户截图：进阶面板出现 **5 行重复的「等级上限：30 → 40」**，消耗显示成 `3000/600`、`8/32`
（官方正常应显示 4 行属性 + `铜钱 x/1万`、`进阶丹 y/50`）。

已定位的线索：

- **`R20008` 就是进阶面板的数据源**：客户端 `on20008` → `opHPUi(hero, attr_list)`
- 客户端对 `attr_list` **只取这 4 个 key**：

```js
if (n.key == AttrNameConst.Player_dmg        // 13 攻击
 || n.key == AttrNameConst.Player_phy_def    // 29 物防
 || n.key == AttrNameConst.Player_spell_def  // 30 法防
 || n.key == AttrNameConst.Player_hp_max)    // 11 生命
```

  → 其它 key 会被丢到另一条分支（`isGai` 等）。我们 `heroAttrs()` 返回的是**全部属性**
  （基础 attr 表 + 等级成长 + 进阶 + 升星），key 远多于 4 个，所以面板会乱。
- `HPUi.updateAttr`（偏移 2162916）还 `unshift` 两条 key=9999 的「等级上限」行
  （当前档 `gHLevLimit(star,stage)` 和下一档 `gHLevLimit(star,stage+1)`）
- 消耗两行的数值由 `updateCost(careerstage.loss)` 渲染，显示 `持有/需求`

**下一步**：`R20008` 的 `attr_list` 只发 `11/13/29/30` 这 4 项（`{key, value}`），
其余交给 `R20001/R20000` 的完整 `attr_list`。同时核对进阶消耗两行的取数。

