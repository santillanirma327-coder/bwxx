# 武将培养（升级 / 进阶 / 升星）协议语义与等级上限

> 这一页解决一个真实事故：**点「升级」却弹出「武将进阶」面板**。
> 根因是服务端在升级后多推了一条 `R20008`。修复见 `server/src/game/modules/hero.ts`。

## 1. 三条链路（客户端 main.min 偏移已标注）

| 操作 | 客户端请求 | 服务端应答 | 客户端收到应答后 |
|---|---|---|---|
| 升级 | `S20004 {id}` | `R20004 {res,msg,id,lev}` | `HeroCtrl.on20004` 只取 `{id,lev}`，属性由客户端按新等级重算 |
| 进阶 | `S20008 {id,stage}` | `R20008 {id,stage,attr_list}` | `HeroCtrl.on20008` → **`opHPUi()` 弹出「武将进阶」结果面板**（皮肤 `hero/HPUiSk.exml`） |
| 升星 | `S20006 {id,loss_list}` | `R20006 {res,msg,id,star}` | `HeroCtrl.on20006` → 弹「升星/突破成功」结算面板 |
| 升星预览 | `S20009 {id,star}` | `R20009 {id,star,attr_list}` | `HeroCtrl.on20009` → `sendEvent(EVT57)`，升星页的属性预览 |

关键代码位置：

```
693503  send20008 / on20008  -> this.opHPUi(i, e.attr_list)      ★ 收到 R20008 必弹进阶面板
693618  send20009 / on20009  -> sendEvent(HeroConst.EVT57, e)
2162248 HPUi（「武将进阶」面板本体，标题写死在 HPUiSk.exml 里，按钮 label 是「进阶」）
3639868 HeroInfoUi.setDate   按钮状态机（升级 / 最高等级 / 升阶 三态）
```

### ★ 教训

`20004 / 20005 / 20006 / 20007 / 20010` 都是「请求-应答」成对协议，**只有 `20008 / 20009`
是客户端主动推给服务端的**（用来问"进阶/升星后属性是多少"）。服务端把这些号当成
"属性变更通知"乱推，客户端会立刻弹对应面板：

- 升级后推 `R20008` → 弹「武将进阶」（**本次事故**）
- 升级后推 `R20009` → 会走升星事件 `EVT57`（同样不该推）

所以：**升级只回 `R20004`，属性/战力刷新靠 `R12011`**（客户端自己会重算属性）。

## 2. 「升级」按钮为什么会变成「进阶」

`HeroInfoUi.setDate`（偏移 ~3639868）的状态机，三个互斥状态：

```js
n = gHLevLimit(star, stage, wakeLev);        // hero_data.lev_limit 表
d = n.lev_limit;  this.can_up_maxLev = d;
if (lev >= d) {                              // ① 到达等级上限
    m = min(heroBase.max_star, 5);
    if (stage >= m) {                        //   阶段也满了 -> 显示「已达最高等级」
        lvSxLabel.visible = true;  btnGroup.visible = false;  costGroup.visible = false;
    } else {                                 //   阶段没满 -> 显示金色「升阶」按钮
        stageUpBtn.visible = true;  lvSxLabel.visible = true;  // wj_art_zgdj 图
        costGroup.visible = false;  btnGroup.visible = false;
    }
} else {                                     // ② 没到上限 -> 显示「升级 / 升N级」
    stageUpBtn.visible = false;  btnGroup.visible = true;  costGroup.visible = true;
}
```

- 点「升级」→ `clickBtnHandler` → `S20004`
- 点「升阶」→ `clickStageBtnHandler` → `S20008`（然后服务端回 `R20008` → 弹面板）
- 到顶那一下 `can_up_maxLev === lev`，所以点升级也只是静默（不发包）

**官方录屏（`Record_2026-10-01-16-03-34`）实测一致**：
`等级 16/35 + 升5级` → 连点升到 `等级 30/34 + 最高等级 + 升阶` → 点「升阶」弹「武将进阶」
预览（等级上限 30→40、攻击 65160→65988、生命 564278→567398、物防/法防 8485→8585，
材料 7亿/1万 + 7.8万/50）→ 确认后「突破成功」面板：战力 1179160 → 1182782。

## 3. 等级上限表 `hero_data.lev_limit`

键是 `{star, stage, wake_lev}` 三列全等匹配，值是 `lev_limit`（v1.01.92 共 119 行）：

| star | wake_lev | stage0..6 |
|---|---|---|
| 0–6 | 0 | 30 / 40 / 50 / 60 / 80 / 100 / 145 |
| 7 | 0 | …第 7 阶 165 |
| 8 | 0 | …185 |
| 9 | 0 | …205 |
| 10 | 0 | …255 |
| 10–15 | 1（觉醒） | …330 |

服务端 `heroLevelLimit()`（`services/fighting.ts`）逐行对齐这张表，查不到返回 0 = 不限制；
`onLevelUp` 用它拦截升级（到顶回 `res:0, msg:'武将等级已达上限，请先进阶'`），
避免出现"客户端只能升阶、服务端却还能升级"的错位。

自检：`node server/tools/heroFcTest.ts`（19 项，覆盖表逐行一致 + 边界 + 战力公式）。

## 4. 还没做的（进阶/升星相关）

- **进阶材料扣除**：`S20008` 只带 `{id, stage}`，材料在 `hero_data.careerstage.loss`
  （如 `coin 10000` + `item 1000050 x50`）。服务端目前**没有扣**（免费进阶），
  接的时候记得顺手校验 `stage` 不能跳阶、`level 需达到当前上限`（客户端用
  `careerstage.need_lev` / `HeroInfoUi` 的到顶状态做前置，服务端要自己再校验一遍）。
- **升星属性表**：`careerstar` 只覆盖 star 5..15（每次升星是**那一档**的属性，不是累加）；
  star<5 的武将查表为空，所以 1–4 星升星不加属性。
- **天赋**（`hero_talent_data`）与进阶解锁的 `一阶激活：攻击+300` 文案还没实现。
