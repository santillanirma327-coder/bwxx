# 锦囊（silk / jinnang）系统协议与配置规格

> 客户端叫 **silk**（道具分组 `EItmGp.gp5`，85 个道具），服务端实体是 `hero.jinnang_list[]`。
> 本文结论的依据都写在条目后面（`reference/third-party/main.beautified.js:行号` / `配置表#sheet`）；
> 查不到的写"未找到"，推测标 ❓。
>
> 实现落在 `server/src/game/modules/jinnang.ts`。

## 2026-10-24 普通锦囊佩戴规则校准

- `HeroCtrl.getIsSyByHeroBaseIdAnySilkBaseId`（`reference/third-party/main.beautified.js:19839`）先检查同一武将重复，再检查 `HeroConst.HOLIYS_SGC`，最后遍历 `infoBase.limit` 与武将 `base_id` 比较。`limit` 是适配武将白名单，空表表示通用，不是数量上限。
- `HOLIYS_SGC`（同文件81182行）为9060060、9060070、9060085、9060086。每个道具种类分别只能由一个武将佩戴，检查完整武将列表，不限当前上阵队伍；四种不同锦囊可以同时存在。
- `on20033`（同文件18650行）生成其他武将的替换列表时传入第四参数1，跳过上述全局占用检查，保留目标武将适配和重复检查。因此合法转移不能被视作增加一个佩戴者；双向交换都要按交换后的目标检查。
- 服务端在原事务内校验穿戴和双向交换，忽略本次正在替换/移出的孔位，失败不改背包或装备。此批不迁移旧非法装备，也不代表上述锦囊战斗效果已实现。
- 20034/20035的请求 `type` 是来源（1背包、2武将），20038的 `type` 才是品质（3红、4金）。成功前推送背包及 `R20002` 更新武将；下方早期推测与此冲突时，以本节和当前实现为准。

---

## 0. 协议总表

| 协议 | 客户端入口 | 请求 | 回包 | 说明 |
|---|---|---|---|---|
| `S20030` | `send20030` @18626 | `{hero_id,pos,item_id}` | `R20030 {res,msg,hero_id,pos}` | **穿戴**（`item_id` = 背包实例 id） |
| `S20031` | `send20031` @18633 | `{hero_id,pos}` | `R20031 {res,msg,hero_id,pos}` | **脱下** |
| `S20032` | `send20032` @18640 | `{src_hero_id,src_pos,tar_hero_id,tar_pos}` | `R20032 {res,msg}` | 两武将孔位**互换** |
| `S20033` | `send20033` @18647 | `{hero_id}` | `R20033 {list[{base_id,pos,hero_id,hero_name}]}` | **其它武将同一孔位的锦囊列表** |
| `S20034` | `clickCz` @23864 → `sd20034` @23868 | `{hero_id,item_id,type}` | `R20034 {res,msg,hero_id,item_id,type}` | **特殊锦囊洗炼**（`type` 3=红 / 4=金） |
| `S20035` | `clickBc` @23876 → `sd20035` @23880 | `{hero_id,item_id,type}` | `R20035 {res,msg,hero_id,item_id,type}` | **保存洗炼结果**（候选 → 生效） |
| `S20036` | `opXySkillUi` @23800 | `{}` | `R20036 {skill_list[{skill_id}]}` | 读锦囊技能方案 |
| `S20037` | `sd20037` @23914 | `{skill_list[{skill_id}]}` | `R20037 {res,msg,skill_list[{skill_id}]}` | 保存技能方案 |
| `S20038` | `sCzUi` @23812 → `sd20038` @23927 | `{type}` | `R20038 {type,count,max_count,if_free}` | 洗炼消耗查询 |

★ 所有回包客户端**只判 `res`**（`rv20030`…`rv20037`），数据刷新全靠服务端推 `R20000`。
★ `S20033` 的 `pos` **不在请求里**：客户端用 `this.silkTarPos`（选孔位时记下的），
  服务端把"别的武将在各位置上的锦囊"全发下去、客户端自己按 `pos` 过滤（@18654-18660）。

---

## 1. 数据模型

```
hero.jinnang_list[] = { id, base_id, pos, exattr:[{type,target,value,desc}] }
```

- **12 个孔位**：`hero_jinnang_data#pos[1..12] = {need_star, need_role_lev, type}`：
  - pos 1~10：`need_star = 6`，`need_role_lev` 56/70/90/110/130/145/160/175/190/190，`type = 1`；
  - pos 11：`need_star = 13`、pos 12：`need_star = 15`，`type = 2`。
  - ⇒ 这就是客户端提示「**武将 6 星可穿戴锦囊**」的出处（`language.json` / `HeroConst.HSLIKNS_SGC`）。
- 道具：`item_data.get_data[9030010..9070020]`（85 个，`group=5`）：
  `type` 1/2（普通/高级）、**4 = 特殊锦囊**；`color` 3~6（紫/橙/红/金）。
- 锦囊**没有等级**，战力是配置直给的 `hero_jinnang_data#infoBase[base_id].fc`（7200 ~ 216000）。
- `exattr`（`ComCt.IEquipAttrType` @78945-78947）：**技能** `silkSkll1/2 = 34/35`、
  **特殊属性** `spSilkAtt1/2 = 36/37`；**洗炼候选** `silkTSkll1/2 = 30/31`、`spSilkTAtt1/2 = 32/33`。
  - 依据：`gCzDt` @23814-23822 读生效 4 个、@23841-23845 读候选 4 个。

---

## 2. 配置表（`hero_jinnang_data.json`，6 个 sheet）

| sheet | 行数 | 主键 | 字段 | 用途 |
|---|---|---|---|---|
| `infoBase` | 85 | `base_id` | `limit, type, fc, desc, desc2` | 单件锦囊的战力/描述（`limit` 是"限定武将"） |
| `pos` | 12 | `pos` | `need_star, need_role_lev, type` | 孔位解锁条件 |
| `desc` | 133 | 1..133 | `item_id, hero, desc` | 特殊锦囊的专属效果文案 |
| `skillCfg` | 64 | 1011..1322 | `skill_id, lev, name, icon, sgin, desc, fc` | 锦囊技能（`lev == 2` 是"高级"版，客户端 `gSilkSkillLs` 只列这些，@23795-23813） |
| `spSilkAttr` | 16 | 1..16 | `attr` | 特殊锦囊洗炼的**属性池** |
| `costCfg` | 6 | 字符串键 | `val` | 洗炼消耗：`special_red_recast_loss`（器魂 300 + 1000151×300）、`special_gold_recast_loss`（1000+1000）、`…_free_loss`、`hero_jinnang_special_recast_free = 0`、`special_wish_count = "{3,10},{4,20}"` |

- `gCostCfg(type)`：`type == 3 → special_red_recast_loss`、`type == 4 → special_gold_recast_loss`
  （@23791-23798）。客户端按 `base_id == base_data[401]` 判定是不是金锦囊（@23811-23812）。

---

## 3. 洗炼（20034 洗炼 / 20035 保存）

- **洗炼**（`clickCz`）：按 `type` 扣 `#costCfg` 的材料，随机出**候选**：
  技能槽（30/31）从 `skillCfg` 的 `lev == 2` 行里抽、属性槽（32/33）从 `spSilkAttr` 1..16 里抽。
  我方写成**一次洗炼把 4 个候选槽全部重掷**（❓官方是否只重掷部分槽位，客户端看不到判定）。
- **保存**（`clickBc`）：把候选 30~33 覆盖到生效 34~37。
- **消耗查询**（`S20038`）：客户端开面板时发一次，用于显示"N洗炼"按钮。
  ⚠️ 配置里**没有每日次数上限**字段，所以服务端如实回 `max_count = 0`（不限次）、
  `if_free = 0`（没有免费次数）——**别自己编个"每天 3 次"**（军团技能那次就是自编上限把玩家卡住了）。
  ❓`…_free_loss` / `hero_jinnang_special_recast_free = 0` 的确切含义未找到（推测与"每日首次免费"有关，
  但值为 0 说明官方也没开免费）。
- 洗炼权重：**未找到**（`activity_jade_draw_data#3` 的 weight 是玉石抽取活动，与本系统无关）⇒ 等概率。

---

## 4. 技能方案（20036 / 20037）

- `S20036 {}` → `R20036 {skill_list[{skill_id}]}`；`S20037 {skill_list}` → `R20037 {res,msg,skill_list}`。
- 技能池 = `hero_jinnang_data#skillCfg` 里 `lev == 2` 的行的**键**（1012/1022/…；客户端
  `gSilkSkill(id)` 也是按键查，@23784-23790）。服务端保存时按池过滤去重。
- 存档：我方新增 `jinnang` 模块存档 `{ skills: number[], recastDate, recastCount }`。
- ❓技能方案**怎么影响战斗**未找到（客户端只把它显示在"锦囊技能"面板里）；
  服务端目前只保存/回读，未接战斗。

---

## 5. 战力口径（现状与缺口）

- 已实现：`services/fighting.ts: jinnangFcBonusOf()` → `#infoBase[base_id].fc` 累加 ✓
  （例 `9030010` → 7200）。
- **缺口**：`exattr` 里的 `spSilkAtt1/2`（36/37 → `spSilkAttr` 的 `attr`）与
  `silkSkll1/2`（34/35 → `skillCfg.fc`，高级技能 36000/144000）**都还没进 fc**。
  ⇒ 下次要把这两块接进 `heroAttrs`（属性类走 flat/per，技能 fc 走固定战力通道），
  并给 `jinnangFcBonusOf` 加上"已穿戴锦囊的 exattr 部分"。

---

## 6. 未找到 / 存疑

1. 洗炼**每日次数**与免费次数（配置无字段，见 §3）。
2. 洗炼是"重掷全部 4 个槽"还是"逐个槽"（客户端只显示结果，不决定随机）。
3. 锦囊技能方案**如何参与战斗**。
4. 同 `base_id` 是否禁止重复穿戴、`is_sy` 红点的生成规则（客户端相关函数被裁剪）。

---

## 7. 自检

- 真机：`node server/tools/equipSlotTest.ts ws://127.0.0.1:9001`（锦囊穿戴/6 星门槛/技能方案/洗炼查询）✓
- 离线：`node server/tools/jadeJinnangFcTest.ts`（`infoBase.fc` 口径）✓
