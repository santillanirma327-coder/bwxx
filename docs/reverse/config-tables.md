# 《霸王雄心》1.01.92 客户端配置表清单与关键表结构

> 服务端重写 · 数据层设计输入文档
> 生成方式：`tools/analyze_configs.js` + `tools/analyze_relations.js` + `tools/gen_appendix.js`（只读扫描 `server/data/config`）
> 客户端语义来自逆向主包 `apk_src/assets/game/js/main.min_e2686cb9.js`（5,807,469 字节）与 `config/root/default.res.json` 资源清单

---

## 0. 结论速览（TL;DR）

| 项目 | 结论 |
| --- | --- |
| 游戏数值表（原 `config/game/`） | **140 张** + `description.json` |
| 全局常量表（原 `config/global/`） | **2 张**：`DynamicConfig.json`、`InsideListConfig.json` |
| 本次实际可扫描的数值表 | **143 个 JSON 文件 / 21.41 MB** |
| 累计记录数 | **128,147 条**（含扁平常量键；`data_protocol.json` 只算 2 条顶层 sheet） |
| 客户端表现资源（`config/assets/`） | 531 个 JSON / 23.41 MB —— **服务端完全不需要** |
| 资源清单（`config/root/`） | `default.res.json`（名称→文件映射，**含原目录结构**）、`default.thm.json`（主题/字体） |
| 记录数最大表 | `unit_data.json`（41,006 条 / 3.34 MB） |
| 结构最复杂表 | `data_protocol.json`（**1,253 个不同 msg id 字段**，是**协议表**不是数值表）<br>数值表中最复杂：`hero_data.json`（15 sheet / 63 字段） |
| 最重要的单张表 | `data_protocol.json` —— 它就是 `protocol/{send,recv,cmds}.json` 的原始来源 |
| 服务端必须加载 | **约 60 张**（见 §9），合计约 6.5 MB，常驻内存可接受 |
| 服务端可忽略 | `config/assets/`（531）、`effect_data.json`、`hero_data.json` 的 `model/hangupModel/heroQuality` 等表现 sheet、`default.thm.json`、`guide_data.json`、`service_tips_data.json`、`notice_data.json`、`bubble_data.json`、`tips.json`、`language.json` |

**四个必须先知道的坑**

1. **目录名与任务描述不一致**：实际的数值表在 `server/data/config/config/`（不是 `config/game/`）。`default.res.json` 证明原始布局是 `config/game/*.json` + `config/global/*.json` + `config/description.json`，导出时被拍平进了 `config/config/`。`_index.json` 里的逻辑名仍是原始的 `game/xxx.json`、`global/DynamicConfig.json`。
2. **`attr_base_data.json` 不存在于导出结果中**，但 `default.res.json` 明确声明了它（`attr_base_data_json` → `config/game/attr_base_data.json`）。同样缺失的还有 `guild_war_data.json`、`help_data.json`。主包 JS 中也**没有任何代码按名字引用 `attr_base_data`**。→ 见 §10 疑点 1。
3. **配置表有 4 种顶层形态**，`JSON.parse` 后不能假定是 `{"表名":{id:{...}}}`。见 §2。其中「sheet 包裹」形态的顶层键常常是 `"1"`、`"2"`、`"13"` 这类**子表编号**，不是表名。
4. **`unit_data.hero.lev` 大面积越界**：7,761 / 34,526 行敌方单位的等级 > 600，而 `hero_data.lev` 升级曲线只到 600 级。服务端算 PvE 敌人属性必须 `min(lev, 600)` 钳制。→ 见 §6.4、§10 疑点 5。

---

## 1. 数据来源与统计口径

### 1.1 目录实况

```
server/data/config/
├── _index.json          78,900 B   676 条导出索引（逻辑名 → file/hash/bytes）
├── config/             143 × .json  21,410,534 B   ← 游戏数值表（含 global 常量）
│   ├── *.json                       原 config/game/*.json（140）
│   ├── DynamicConfig.json           原 config/global/DynamicConfig.json
│   ├── InsideListConfig.json        原 config/global/InsideListConfig.json
│   └── description.json             原 config/description.json（顶层是数组）
├── root/                 2 × .json     133,603 B
│   ├── default.res.json             Egret RES 资源清单（327 resources / 6 groups）
│   └── default.thm.json             主题（193 styles / 1015 exmls）
└── assets/             531 × .json  23,409,074 B   ← 纯客户端表现资源
    ├── model/ (392) 骨骼动画 *_ske.json / *_tex.json
    ├── ui/    (114) EUI 皮肤布局
    └── effect/ (25) 特效
```

`_index.json`：`{"tables":{...676},"missing":[],"copied":676,"totalBytes":44,953,211}`，`missing` 为空数组 —— 即导出脚本按清单全量复制，清单里有而源树没有的文件被静默跳过了。

### 1.2 顶层形态分布（143 张数值表）

| 形态 | 张数 | 说明 | 例子 |
| --- | --- | --- | --- |
| `sheet_wrapped` | 140 | `{"<sheetKey>":{"<recId>":{...}}}` | `hero_data.json`、`item_data.json` |
| `flat_constants` | 2 | `{"<key>":<scalar>}` | `error_code_data.json`、`task_data.json`（**空表 `{}`**） |
| `array` | 1 | 顶层 JSON 数组 | `description.json`（3 个字符串） |
| 混合扁平（标量+数组） | 1 | `{"key":scalar 或 string[]}` | `DynamicConfig.json`（37 键） |

`sheet_wrapped` 里 sheet 键有两类：

* **数字编号**：`"1"`、`"2"`、`"13"` —— 同一文件内的多张子表，语义只能从字段推断（如 `hero_data.json` 的 `"13"` 是三国阵营加成，`hero_method_data.json` 的 `"3"` 是兵法升级表）。
* **语义命名**：`heroBase`、`skillData`、`buffData`、`get_data`、`baseConfig`、`stageData`、`chinese`、`@1` —— 客户端直接用属性名访问（`getRes("hero_data_json").heroBase[id]`），**服务端可以直接照抄这套键名**。

### 1.3 表清单总览

* 完整机器可读清单：**`docs/reverse/config-tables-full.json`**（每张表：形态 / sheet / 记录数 / 每字段类型分布、出现缺失数、min~max、枚举值、示例、子键）
* 可读附录（全部 143 张 + root 2 张，逐 sheet 逐字段表格）：`docs/reverse/config-tables-appendix.md`
* CSV 清单（按记录数降序）：`docs/reverse/config-tables-inventory.csv`
* 前 60 张（本文件的 §1.4）、外键与枚举：`docs/reverse/config-relations.json`

### 1.4 记录数前 60 张表（完整清单见 CSV）

| # | 文件 | 记录 | 字节 | 形态 | sheet | 字段 | sheet 键 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | `unit_data.json` | 41,006 | 3.34 MB | sheet | 2 | 7 | unit\|hero |
| 2 | `activity_east_han_data.json` | 18,222 | 3.05 MB | sheet | 6 | 37 | 1\|2\|3\|4\|5\|6 |
| 3 | `activity_data.json` | 7,666 | 1.85 MB | sheet | 3 | 14 | 1\|2\|3 |
| 4 | `activity_famous_call_data.json` | 6,146 | 621.9 KB | sheet | 3 | 27 | 1\|2\|5 |
| 5 | `activity_artifact_choose_data.json` | 5,185 | 678.4 KB | sheet | 4 | 21 | 1\|2\|5\|6 |
| 6 | `role_base_exp_data.json` | 4,792 | 112.2 KB | sheet | 8 | 7 | guild_boss\|hotspring\|taofa_task\|xuanshang_task\|guild_task\|tjhc\|zf\|arena |
| 7 | `dungeon_data.json` | 3,724 | 2.45 MB | sheet | 3 | 29 | baseConfig\|typeConfig\|costConfig |
| 8 | `hero_data.json` | 3,514 | 761.9 KB | sheet | 15 | 63 | 13\|heroBase\|heroQuality\|model\|stage\|star\|careerstar\|lev\|careerstage\|hangupModel\|hangupSkill\|lev_limit\|halo\|heroStrategy\|heroWake |
| 9 | `hero_soul_book_data.json` | 2,510 | 883.3 KB | sheet | 6 | 22 | groupInfo\|starInfo\|constInfo\|skillInfo\|cbInfo\|searchInfo |
| 10 | `effect_data.json` | 2,084 | 223.9 KB | sheet | 4 | 14 | skillEffectData\|aniData\|cityEffectData\|hangupmapEffectData |
| 11 | `item_data.json` | 1,777 | 853.1 KB | sheet | 2 | 32 | 2\|get_data |
| 12 | `maze_data.json` | 1,594 | 165.5 KB | sheet | 9 | 37 | maze_data\|maze_event_create\|…\|maze_map |
| 13 | `activity_new_hero_choose_data.json` | 1,352 | 136.2 KB | sheet | 4 | 18 | 1\|2\|5\|6 |
| 14 | `hard_tower_data.json` | 1,323 | 346.9 KB | sheet | 3 | 11 | 2\|3\|4 |
| 15 | `trial_data.json` | 1,206 | 181.1 KB | sheet | 3 | 6 | 2\|3\|4 |
| 16 | `hero_talent_data.json` | 1,086 | 435.1 KB | sheet | 2 | 11 | talent\|talent_level |
| 17 | `god_animal_data.json` | 1,072 | 258.6 KB | sheet | 9 | 33 | 1…10 |
| 18 | `hero_jade_data.json` | 949 | 96.8 KB | sheet | 13 | 24 | 7\|8\|10…14\|hero_jade_* |
| 19 | `activity_new_hero_call_data.json` | 888 | 111.1 KB | sheet | 4 | 34 | 1\|2\|5\|6 |
| 20 | `activity_shu_treasure_data.json` | 815 | 126.8 KB | sheet | 3 | 11 | 1\|3\|4 |
| 21 | `hero_horse_data.json` | 771 | 119.5 KB | sheet | 10 | 38 | hero_horse_* |
| 22 | `hero_seal_data.json` | 767 | 199.7 KB | sheet | 6 | 16 | 1…6 |
| 23 | `main_guard_data.json` | 741 | 850.8 KB | sheet | 3 | 30 | stageData\|chapterData\|bossAwardData |
| 24 | `language.json` | 709 | 79.2 KB | sheet | 1 | 1 | chinese |
| 25 | `activity_luck_beast_data.json` | 649 | 140.5 KB | sheet | 5 | 23 | 1\|2\|4\|5\|6 |
| 26 | `tax_data.json` | 603 | 71.2 KB | sheet | 2 | 9 | 1\|2 |
| 27 | `hero_seal_destiny_data.json` | 590 | 214.2 KB | sheet | 3 | 10 | 2\|3\|4 |
| 28 | `kfdan_data.json` | 548 | 37.3 KB | sheet | 4 | 12 | 1\|2\|3\|5 |
| 29 | `comb_data.json` | 544 | 82.3 KB | sheet | 10 | 24 | 1\|2\|5…12 |
| 30 | `act_kfdan_data.json` | 542 | 24.9 KB | sheet | 4 | 10 | 1\|2\|3\|5 |
| 31 | `charge_fund_data.json` | 542 | 80.2 KB | sheet | 2 | 11 | 1\|2 |
| 32 | `guild_dungeon_data.json` | 524 | 86.4 KB | sheet | 3 | 11 | 1\|2\|3 |
| 33 | `skill_buff_data.json` | 518 | 60.5 KB | sheet | 1 | 5 | buffData |
| 34 | `guild_skill_data.json` | 504 | 66.3 KB | sheet | 3 | 7 | 1\|2\|3 |
| 35 | `city_data.json` | 476 | 32.2 KB | sheet | 1 | 4 | 1 |
| 36 | `activity_artifact_data.json` | 420 | 64.9 KB | sheet | 4 | 33 | 1\|2\|3\|5 |
| 37 | `horse_draw_data.json` | 409 | 42.7 KB | sheet | 4 | 21 | 1\|2\|5\|6 |
| 38 | `achieve_data.json` | 397 | 75.4 KB | sheet | 1 | 5 | achieve |
| 39 | `hero_method_data.json` | 370 | 83.1 KB | sheet | 4 | 14 | 1\|2\|3\|4 |
| 40 | `point_hero_data.json` | 367 | 39.7 KB | sheet | 4 | 22 | 1\|2\|5\|6 |
| 41 | `dragon_vein_data.json` | 345 | 47.5 KB | sheet | 5 | 16 | base\|update\|levelLimit\|slotExtend\|cdLoss |
| 42 | `error_code_data.json` | 330 | 11.7 KB | flat | 1 | 1 | (top) |
| 43 | `activity_jade_draw_data.json` | 328 | 34.7 KB | sheet | 4 | 23 | 1\|2\|3\|6 |
| 44 | `vip_data.json` | 319 | 43.7 KB | sheet | 4 | 22 | 1\|2\|3\|4 |
| 45 | `hero_jinnang_data.json` | 316 | 62.2 KB | sheet | 6 | 16 | infoBase\|pos\|desc\|skillCfg\|spSilkAttr\|costCfg |
| 46 | `charge_data.json` | 292 | 29.1 KB | sheet | 1 | 7 | product |
| 47 | `skill_data.json` | 286 | 123.9 KB | sheet | 1 | 14 | skillData |
| 48 | `activity_active_task_data.json` | 275 | 74.6 KB | sheet | 1 | 12 | 1 |
| 49 | `hero_rune_data.json` | 274 | 41.4 KB | sheet | 5 | 18 | 1\|2\|3\|4\|5 |
| 50 | `guild_boss_data.json` | 273 | 67.4 KB | sheet | 4 | 31 | 1\|2\|3\|4 |
| 51 | `hero_brave_soul_data.json` | 272 | 46.7 KB | sheet | 4 | 13 | soul_info\|soul_data\|soul_buff\|soul_str |
| 52 | `shop_data.json` | 272 | 126.4 KB | sheet | 2 | 25 | 1\|refresh_shop |
| 53 | `hero_weapon_data.json` | 253 | 47.1 KB | sheet | 4 | 8 | base_info\|strengthen\|strengthen_talent\|talent_info |
| 54 | `DynamicConfig.json` | 242 | 4.2 KB | 混合扁平 | 37 | 0 | 见 §7 |
| 55 | `treasure_data.json` | 229 | 21.8 KB | sheet | 5 | 24 | 1\|2\|3\|4\|5 |
| 56 | `guide_data.json` | 228 | 50.5 KB | sheet | 3 | 24 | 1\|2\|3 |
| 57 | `exp_data.json` | 225 | 9.4 KB | sheet | 2 | 8 | 1\|2 |
| 58 | `siege_order_data.json` | 225 | 35.9 KB | sheet | 3 | 16 | 2\|4\|5 |
| 59 | `guild_war_new_data.json` | 223 | 27.1 KB | sheet | 6 | 18 | guild_newwar_* |
| 60 | `welfare_data.json` | 203 | 53.4 KB | sheet | 6 | 23 | 1…6 |

---

## 2. 核心数据模型约定（服务端必须先实现的基础设施）

### 2.1 表 → sheet → 记录 三级访问

客户端访问方式（由 `main.min.js` 3301400~3303500 偏移处证实）：

```js
RES.getRes("hero_data_json").heroBase[heroId]        // 名字型 sheet
ResMgr.gInst().getDefaultRes("item_data_json").get_data[baseId]
GameConfig.gInst().getDynamicValue("bigItemCount")   // DynamicConfig 扁平键
GlobalCtrl.gInst().getGlobalParam(key)               // GameGlobalTable_json[key].value
```

资源名 = 「文件名去掉 `.json` + `_json`」，由 `default.res.json` 的 `resources[].name` 决定。**服务端配置层建议原样保留 `<资源名>.<sheetKey>.<recId>` 三级寻址**，可直接与客户端配置校验逻辑对齐。

### 2.2 ★ 奖励/消耗/条件描述符（全库 94,220 处，最重要的公共结构）

统一形态：`{"<序号0..n>": {"type": ..., ...}}`（键是字符串序号，**不是数组**，解析时不能当数组用）。

全库仅 **3 种 `type`**，共 **4 种键组合**：

| 键组合 | 出现次数 | 语义 |
| --- | --- | --- |
| `type + label + base_id + bind + num` | 65,001 | **给道具**（`label:"item"`） |
| `type + label + num` | 14,127 | **给/扣货币或其它资源**（`label != "item"`） |
| `type + label + target_value` | 12,490 | **条件判断**（`type:"cond"`） |
| `type + label + target + target_value` | 2,602 | 带目标 id 的条件 |

| 字段 | 类型 | 示例 | 含义 |
| --- | --- | --- | --- |
| `type` | string 枚举 | `"gain"` / `"loss"` / `"cond"` | 获得 / 消耗 / 条件 |
| `label` | string 枚举 | `"item"` / `"coin"` / `"hero_exp"` … | 资源种类；`"item"` 时读 `base_id` |
| `base_id` | int | `405020` | **道具 id**，外键 → `item_data.get_data` |
| `bind` | int 0/1 | `1` | 是否绑定（绑定道具不可交易） |
| `num` | int | `50` | 数量 |
| `target` | string/int | `103002` | 条件的目标对象 id（可选） |
| `target_value` | string | `"40000"` | 条件的阈值（**字符串**，注意类型） |

**`label` 全量枚举（配置数据中实际出现的 23 种，按频次）**

| label | 次数 | 含义（结合 `AttrNameConst` 反查） | label | 次数 | 含义 |
| --- | --- | --- | --- | --- | --- |
| `item` | 65,001 | 道具（配合 `base_id`） | `hero_soul` | 17 | 将魂 |
| `coin` | 7,073 | 银币 | `exploit` | 15 | 战功 |
| `hero_exp` | 5,137 | 武将经验 | `reputation` | 14 | 声望 |
| `contribution` | 1,133 | 军团贡献 | `military_exploit` | 14 | 军功（攻城战） |
| `gold` | 293 | 元宝（充值货币） | `sword_door_score` | 11 | 剑门积分 |
| `artifact_soul` | 102 | 神器之魂 | `horse_soul` | 8 | 战马之魂 |
| `strategy` | 84 | 兵法/策略点 | `zl_score` | 7 | 逐鹿积分 |
| `jade` | 78 | 玉石 | `explore` | 6 | 探索值 |
| `prestige` | 35 | 威望 | `vip_exp` | 3 | VIP 经验 |
| `cloth` | 29 | 布料 | `crushed_stone` | 1 | 碎星石 |
| `nether_fruit` | 26 | 幽冥果 | | | |
| `honour` | 21 | 荣誉（跨服） | | | |
| `ancient_iron` | 20 | 玄铁 | | | |

> 客户端 `GlobalCtrl.getAssetsImgByLabel()` 还识别 `energy`（体力）、`travel`（游历值）两个 label 并映射到图标 `tubiao_10` / `tubiao_14`，但**当前配置数据中没有使用**。完整图标映射顺序（偏移 484818）：
> `exp→tubiao_1, gold→tubiao_2, coin→tubiao_4, hero_soul→5, prestige→6, exploit→7, explore→8, contribution→9, energy→10, hero_exp→13, travel→14, artifact_soul→16, strategy→17, jade→18, zl_score→30, ancient_iron→32, honour→38, cloth→40, sword_door_score→42, reputation→47, horse_soul→49, military_exploit→57, nether_fruit→88, crushed_stone→89`

**`cond` 的 label 全量枚举（11 种）**

| label | 次数 | 含义 | label | 次数 | 含义 |
| --- | --- | --- | --- | --- | --- |
| `lev` | 7,423 | 角色等级 ≥ `target_value` | `unlock_skin` | 64 | 已解锁某时装 |
| `week_day` | 4,840 | 星期几 | `realm` | 40 | 阵营 |
| `realm_equal` | 2,400 | 阵营相同 | `dungeon_rune_week_score` | 26 | 副本符文周积分 |
| `hero_guide` | 98 | 引导进度 | `kfdan_level` | 21 | 跨服丹等级 |
| `active_hero` | 98 | 已激活武将 | `active_image` | 2 | 已激活头像 |
| `fight_capacity` | 80 | 战力 ≥ `target_value` | | | |

### 2.3 ★ 属性 ID 字典（解开所有 `attr` 对象的钥匙）

配置表里属性一律写作 `{"<attrId>":"<值>"}`，**键和值都是字符串**（如 `hero_data.heroBase.attr = {"11":"1600","13":"240","29":"80","30":"80"}`）。
字典来自 `main.min.js` 偏移 **3468450–3472550** 的 `AttrNameConst` 枚举 + `roleConst` 映射。

**正向（= 战斗属性，出现在 `attr` 对象里）**

| ID | 名称 | 含义 | ID | 名称 | 含义 |
| --- | --- | --- | --- | --- | --- |
| 11 | `hp_max` | 生命上限 | 78 | `again_crit_per` | 连击（再次暴击）率 |
| 13 | `dmg` | 攻击 | 79 | `evasion_pro_per` | 闪避率 |
| 18 | `critdmg` | 暴击伤害 | 80 | `hit_pro_per` | 命中率 |
| 22 | `dmg_enhance` | 伤害加成 | 81 | `block_pro_per` | 格挡率 |
| 23 | `dmg_reduce` | 伤害减免 | 82 | `hitrate_pro_per` | 命中加成 |
| 27 | `phy_def_per` | 物理防御% | 84 | `cure_pro_per` | 治疗效果% |
| 28 | `spell_def_per` | 法术防御% | 85 | `dosis_curativa_per` | 持续治疗% |
| 29 | `phy_def` | 物理防御 | 86 | `pvp_dmg_enhance` | PVP 伤害加成 |
| 30 | `spell_def` | 法术防御 | 87 | `pvp_dmg_reduce` | PVP 伤害减免 |
| 51 | `hp_max_per` | 生命% | 89 | `fight_dmg_per` | 上阵武将攻击%（原lang13123） |
| 53 | `dmg_per` | 攻击% | 142/143 | `kill_wei`/`kang_wei` | 对魏增伤/魏国减伤 |
| 54 | `defence_per` | 防御% | 144/145 | `kill_shu`/`kang_shu` | 对蜀增伤/蜀国减伤 |
| 70 | `critdmg_reduce` | 暴击伤害减免 | 146/147 | `kill_wu`/`kang_wu` | 对吴增伤/吴国减伤 |
| 77 | `crit_pro_per` | 暴击率 | 148/149 | `kill_qun`/`kang_qun` | 对群增伤/群雄减伤 |
| | | | 1000001~1000004 | `guild_*_lev` | 军团技能等级（输出/控制/肉盾/辅助） |

**负向（= 玩家资源/计数器，出现在协议与 `label` 里，不出现在 `attr`）**

| ID | 键名 | ID | 键名 | ID | 键名 |
| --- | --- | --- | --- | --- | --- |
| -1 | `exp` | -46 | `prestige` | -80 | `attr_assets_ancient_iron` |
| -2 | `coin` | -47 | `exploit` | -81 | `attr_assets_cloth` |
| -3 | `gold` | -48 | `explore` | -82 | `attr_swd` |
| -10 | `lev` | -49 | `contribution` | -83 | `reputation` |
| -11 | `exp_max` | -50 | `hero_exp` | -84 | `attr_hrs` |
| -21 | `fc` | -51 | `travel` | -85 | `attr_hrs_exp` |
| -26 | `energy` | -53 | `artifact_soul` | -86 | `destiny` |
| -32 | `vip_lev` | -54 | `strategy` | -87 | `country_pass_sum` |
| -36 | `guild_id` | -55 | `jade` | -88 | `help_point` |
| -37 | `guild_name` | -56 | `active` | -89 | `military_exploit` |
| -38 | `guild_job` | -57 | `call_score` | -90 | `stargaze_score` |
| -45 | `hero_soul` | -58 | `call_score_max` | -91 | `nether_fruit` |
| -59 | `money` | -61 | `every_day_charge` | -92 | `crushed_stone` |
| -66 | `name` | -69 | `rename_cnt` | -93/-94 | `method_1`/`method_2` |
| -70 | `attr_role_province` | -71 | `attr_role_city` | -109 | `vip_exp` |
| -74 | `attr_assets_secret` | -75 | `attr_assets_devote_score` | -79 | `attr_assets_zl_score` |
| -76 | `ware_soul` | -77 | `knife_stone` | -78 | `honour` |

`AttrNameConst.GETATTRNAME(attrId)` 返回 `"13101"`、`"13102"`… 形式的字符串，是 `language.json` 的文本键。

### 2.4 稀疏字段与类型不一致（必须写防御性代码）

配置表存在大量「同一字段有时是 string、有时是 int/object」的情况，`JSON.parse` 不会报错：

| 表.字段 | 类型分布 | 处理建议 |
| --- | --- | --- |
| `hero_data.heroBase.is_hidden` | `int:95, string:5` | `""` 视作 0 |
| `hero_data.heroBase.point_hero` | `string:37, int:63` | `""` = 无 |
| `item_data.get_data.star` | `string:1260, int:285` | `""` = 无星级 |
| `item_data.get_data.attr` | `string:1267, object:278` | `""` = 无属性 |
| `item_data.get_data.treasure_effect` | `int:1491, string:54` | `""` = 无 |
| `hero_data.lev.loss` | `object:1316, string:1084` | `""` = 无消耗（该等级不开放） |
| 各类 `award`/`loss`/`cost` | `string:""` 或 `object` | **空串代表"无奖励"**，不是空对象 |
| `dungeon_data.baseConfig.fc` | `int:3640, string:45` | 推荐战力可为空 |

**规则：所有 `award` / `loss` / `cost` / `return` / `attr` / `*_award` 字段都必须先判断 `typeof === 'object'`，或 `!== ""`。**

---

## 3. 角色 / 等级相关表

### 3.1 实际存在的表（任务点名的 `attr_base_data.json`、`hero_base_data.json` **不存在**）

| 任务点名 | 实际情况 |
| --- | --- |
| `base_data.json` | ✅ 存在。**但不是"角色基础属性"**，而是**全局常量表**（21 条 `{value,desc}`），见 §7.3 |
| `exp_data.json` | ✅ 存在。sheet1 = 角色 1→200 级升级经验；sheet2 = 功能开放等级表 |
| `attr_base_data.json` | ❌ **不存在**。`default.res.json` 声明了 `attr_base_data_json` → `config/game/attr_base_data.json`，但导出结果与 `apk_src` 中均无此文件；主包 JS 也**无任何字符串引用**。属性基表的功能实际由 `hero_data.heroBase.attr` / `careerstar` / `careerstage` / `lev` 承担（见 §4.1） |
| `new_data.json` | ✅ 存在。**"新手/开服成长任务"**（sheet1 活动参数，sheet2 任务条目），不是"新角色数值" |
| `role*` | 只有 `role_base_exp_data.json`（8 个系统各自的等级经验曲线），见 §3.4 |
| 其它相关 | `world_level_data.json`（世界等级经验倍率）、`op_lev_award_data.json`（开服等级奖励）、`base_data.json`（全局常量）、`vip_data.json`（VIP） |

### 3.2 `base_data.json` —— 全局常量表（**必须逐字段，服务端硬依赖**）

形态：`{"1":{"<常量id>":{"value":<int|string>,"desc":"<中文说明>"}}}`，**21 条，键稀疏（1..501）**。
客户端读取路径：`GlobalCtrl.gInst().getGlobalParam(id)` → `RES.getRes("GameGlobalTable_json")[id].value`（偏移 3301444）。

| 常量 id | value | desc（原文） | 服务端用途推测 |
| --- | --- | --- | --- |
| 1 | 100 | 单国家副本开启等级 | 国家副本 `enter_conds` 兜底 |
| 2 | 10 | 单国家副本子副本每天可通关层数限制 | 副本日限次 |
| 3 | 12000 | 单国家副本选择助战武将战力万分比上限 | 助战战力上限校验（万分比） |
| 4 | `"10,6,255,1,405080"` | 单笔 648 礼包武将 10 星属性预览数据（星级，品阶，等级，职业，武将id） | 充值预览；**逗号分隔 5 元组** |
| 5 | 1 | 每日助战次数上限 | 每日助战次数 |
| 6 | 190 | 困难模式过关斩将开启等级 | 关卡开放 |
| 11 | 140 | 矿镐合成等级 | 玉石矿 |
| 21 | 50 | 时装商城开启等级 | 功能开放 |
| 31 | 75 | 龙脉共享宝器强化开启等级 | 功能开放 |
| 32 | 100 | 龙脉共享宝器命格开启等级 | 功能开放 |
| 101 | 100 | 宝器命格开启等级 | 功能开放 |
| 102 | 2000 | 宝器命格最后激活的层数 | 上限 |
| 201 | 7 | 神器幻形后最大星级 | 上限校验 |
| 202 | 160 | 神器幻形开启等级 | 功能开放 |
| 203 | 160 | 神器协阵开启等级 | 功能开放 |
| 204 | 80 | 攻城战开启等级 | 功能开放 |
| 301 | 8 | 锦囊盒初始方案数量 | 背包装备方案上限 |
| 302 | 20 | 锦囊盒最大方案数量 | 容量上限 |
| 401 | 9070020 | 红色特殊锦囊 | **道具 id 引用** → `item_data` |
| 402 | 9070010 | 金色特殊锦囊 | **道具 id 引用** → `item_data` |
| 501 | `"506030_50,1000620_12,2000098_1,2000109_1"` | 魔将招募展示用道具（道具id_道具数量,道具id_道具数量） | 展示配置；**`id_num` 逗号分隔元组** |

> ⚠️ **值的类型不统一**：19 个 int + 2 个 string（`4` 与 `501`，格式分别是"逗号分隔 5 元组"和"`id_num` 列表"）。服务端读取必须保留 `value` 的原始类型。
> ⚠️ **key 稀疏且分号段**：`1-11, 21, 31-32, 101-102, 201-204, 301-302, 401-402, 501`，共 21 条，**号段按系统划分**（1x 国家副本 / 2x 时装 / 3x 龙脉 / 10x 宝器命格 / 20x 神器 / 30x 锦囊 / 40x 特殊锦囊 / 50x 魔将招募）。中间大量 id 缺失 —— `base_data` 在原设计里应是完整"全局参数表"，被上游裁剪过，或其余散落在 `DynamicConfig`。

### 3.3 `exp_data.json` —— 角色等级 + 功能开放

| sheet | 记录 | 字段 | 说明 |
| --- | --- | --- | --- |
| `1` | 200（key 1..200） | `exp` int, `gold` int | **角色升级经验表**：`exp` 升到该级所需经验，`gold` 该级获得的银币奖励 |

* `exp`：1 级 120 → 200 级 25,452,000（严格单调递增）
* `gold`：仅 6 档 `{0,10,20,30,40,50}` —— 升级奖励
* **外键**：`hero_data.lev.loss` 里的 `label:"hero_exp"` 用的是**武将**经验，与本表 `exp`（角色经验）是两套数值，勿混用。

| sheet | 记录 | 字段 | 说明 |
| --- | --- | --- | --- |
| `2` | 25（key 1010..1170） | `fun_icon` int, `function` string, `lv_max` int, `lv_min` int, `open_lv` int, `txt` string | **功能开放等级表** |

* `function`：功能名（"排行榜"、"日常任务"、"擂台"、"游历"、"每日挑战"…共 25 个）
* `open_lv`：开放等级（4..175）；`lv_min`/`lv_max`：该功能在"升级引导"面板里对应的等级区间
* `fun_icon`：图标 id（1010..1170，步长 10）
* **服务端必须加载**（功能开关判定）

### 3.4 `role_base_exp_data.json` —— 8 个子系统的等级经验曲线

形态：8 个**语义命名** sheet，key 均为「等级」。

| sheet | 记录 | 字段 | 说明推测 |
| --- | --- | --- | --- |
| `guild_boss` | 199 | `exp` | 军团 BOSS 的等级→经验 |
| `hotspring` | 199 | `sit`, `spoof`, `love`, `throw` | 温泉 4 种互动各自的收益经验 |
| `taofa_task` | 999 | `exp` | 讨伐任务 |
| `xuanshang_task` | 999 | `exp` | 悬赏任务（**全为 0**，未启用） |
| `guild_task` | 999 | `exp` | 军团任务（**全为 0**，未启用） |
| `tjhc` | 199 | `exp` | 天将皇城 |
| `zf` | 199 | `exp`, `exp_purple`, `exp_blue` | 逐服/征服？按品质三档经验 |
| `arena` | 199 | `exp` | 竞技场 |

* 数值存在**极端大值**（`taofa_task.exp` 最大 5,113,901,779,200 ≈ 5.1e12；`arena` 6.4e12）—— 推测是「等级^N × 系数」累积值而非单级值，接入前**必须与客户端对齐算法**。
* `xuanshang_task` / `guild_task` 全零 → 这两个 sheet 是**死数据**，服务端可跳过。
* ⚠️ sheet 名含义为推测（结合 `guild_boss_data`、`tax_data`、`arena_data` 等表交叉），**未见客户端把它们按名字引用**，建议在逆向 `main.min.js` 后再定名。

### 3.5 `new_data.json` —— 新手/开服成长任务

| sheet | 记录 | 字段 | 说明 |
| --- | --- | --- | --- |
| `1` | 1 | `id`, `time`=259200, `task_number`=3, `task_list`="101,102,103", `extra_award` | 活动参数：持续 259200 秒（3 天），每天 3 个任务，任务 id 列表逗号分隔 |
| `2` | 3 | `id`, `type`, `name`, `update_type`, `target`, `value`, `front_ward`, `award` | 任务条目 |

* `type`：22（征战 75 关）/ 30（次日登录）/ 44（激活至尊月卡）—— **任务类型枚举**
* `update_type`：1（一次性）/ 2（累计进度）
* `target`：`string` 或 `int`（条件目标 id，如 `103002` = 月卡商品）；`value` 阈值
* `front_ward` = 前置奖励，`award` = 完成奖励，均为标准描述符

### 3.6 其它角色等级相关表

| 表 | 记录 | 关键字段 | 说明 |
| --- | --- | --- | --- |
| `world_level_data.json` | 78（key 20..97） | `exp_rate` int(20..250) | **世界等级经验倍率**：key=世界等级，值=经验百分比。服务端做经验结算必须查 |
| `op_lev_award_data.json` | 6（key 15,25,35,45,50,55） | `lev`, `num`, `award` | 开服等级冲刺奖励 |
| `client_data.json` | 100 | `value`, `name`, `is_recommend` | 商城/功能分类名表（key 为 10/20/30…步长 10） |
| `error_code_data.json` | 330（扁平 `{"<code>":<value>}`） | — | **错误码 → 文案**。服务端返回码必须与此表对齐 |
| `language.json` | 709（`chinese.<key>.des`） | `des` | 文本表，数值为 0 填充占位符 `[0]` |

---

## 4. 武将 / 英雄相关表

**任务点名的 `hero_base_data.json` 不存在** —— 武将基础数据在 `hero_data.json` 的 **`heroBase` sheet** 里。`hero_data.json` 是一本 **15 sheet 的"武将总册"**。

### 4.1 `hero_data.json`（761,971 B / 15 sheet / 63 字段 / 3,514 条）★

#### sheet `heroBase`（100 条，key = 武将 base_id，101010..506030）

| 字段 | 类型 | 示例 | 含义 |
| --- | --- | --- | --- |
| `name` | string | `"曹休"` | 武将名 |
| `realm` | int 1..5 | `1` | **阵营**（见 §4.2 枚举） |
| `career` | int 1..4 | `1` | **职业**（见 §4.2） |
| `position` | string | `"输出"` / `"肉盾"` / `"控制"` / `"治疗（辅助）"` / `"燃烧（辅助）"` | 定位（7 种） |
| `position2` | string | `"前排 回怒输出"` | 站位+定位补充（67 种） |
| `position3` | string | `"<font color=#ffba00>六星：</font>击杀目标回复2点怒气\n…"` | **星级被动说明文本**（富文本，纯展示） |
| `star` | int 1..5 | `1` | 初始星级 |
| `max_star` | int {1,2,3,5,9,10,15} | `1` | 最高星级（**分档**，常见 15） |
| `wake_lev` | int 0/1 | `0` | 是否开放觉醒 |
| `point_hero` | string\|int | `""` / `105090` | 点将招募时的替换武将 id；**两种类型混用** |
| `manual` | int 0/1 | `1` | 是否在图鉴中 |
| `normal_skill` | int | `1010101` | 普通技能 id → `skill_data.skillData`（规律：`base_id*10+1`） |
| `anger_skill` | int | `1010102` | 怒气技能 id（规律：`base_id*10+2`） |
| `combo_skill` | string | `""` | 合击技能 id（**全表为空，功能未启用**） |
| `attr` | object | `{"11":"1600","13":"240","29":"80","30":"80"}` | **1 星基础属性**，键=属性 id（§2.3），值=字符串 |
| `hangup_skill` | int | `1010104` | 挂机技能 id（规律：`base_id*10+4`） |
| `hangup_modelId` | int | `101010` | 挂机模型 id = `base_id` |
| `combination` | string\|int | `""` / `104010` | 羁绊/组合伙伴武将 id |
| `hangup_atk` | int 1/2 | `1` | 挂机攻击类型（`ELittleAtkType`: 1/2 → 近战/远程） |
| `is_hidden` | int\|"" | `0` | 是否隐藏武将 |

> **属性值规律**：`attr` 只有 4 个键 `11`(生命) `13`(攻击) `29`(物防) `30`(法防)，且随星级递增（1600/240/80/80 → 3000/450/151/151）。**其余属性来自 `careerstar` + `careerstage` + `lev` 三张曲线表叠加**，服务端算战力需要完整实现叠加。

#### 其余 14 个 sheet 概览

| sheet | 记录 | 字段 | 类型 | 服务端 |
| --- | --- | --- | --- | --- |
| `13` | 8 | `key`,`id`,`number`,`array_id`,`name`,`array` | 三国阵营加成（"一统三国"等 8 组，`array` 是 6 个武将 id） | 需要（阵容加成） |
| `heroQuality` | 266 | `icon`,`modelId`,`fly_params`,`air_params`,`die_params` | 皮肤/品质模型 id → 唯一模型 id（`heroSkinId = 100*base_id + 档位`） | ❌ 纯表现 |
| `model` | 266 | `filePath`,`scale`,`rect`,`free_effects` | 骨骼资源路径与包围盒 | ❌ 纯表现 |
| `stage` | 7（key 0..6） | `need_lev`,`lev_limit` | **武将品阶**晋升所需等级（30/40/50/60/80/100/330） | ✅ **必需** |
| `star` | 15（key 1..15） | `stage_limit`,`lev_limit`,`loss`,`item_loss`,`decompose` | **武将升星**：品阶/等级门槛 + 消耗（`loss` 是 `{self,2},{realm_rand,4,5}` 形式的**碎片引用 DSL**）| ✅ **必需** |
| `careerstar` | 44 | `career`,`star`,`attr`,`hp`,`dmg` | 职业×星级（5..15 星）精英属性 | ✅ **必需** |
| `lev` | 2,400 | `career`,`lev`,`loss`,`return`,`attr` | **武将升级曲线**：4 职业 × 600 级；key = `career*10000 + lev` | ✅ **必需**（核心） |
| `careerstage` | 28 | `career`,`stage`,`loss`,`return`,`attr` | 职业×品阶（0..6）属性 | ✅ **必需** |
| `hangupModel` | 104 | `front_path`,`back_path`,`scale` | 挂机立绘路径 | ❌ 纯表现 |
| `hangupSkill` | 100 | `distance`,`fly_effect`,`down_fix_pos` | 挂机技能飞行参数 | ❌ 纯表现（`distance` 战斗表现） |
| `lev_limit` | 119 | `stage`,`star`,`wake_lev`,`lev_limit`,`star_lev_limit` | **等级上限解锁表**（客户端 `gHLevLimit(star,stage,wakeLev)` 用它校验升级）| ✅ **必需** |
| `halo` | 6 | `id`,`name`,`desc`,`compose`,`buff_desc` | **光环/羁绊**：`compose` 形如 `"2#2#2"` / `"3"` / `"3#3"` = 分国家的上阵人数组合 | ✅ **必需** |
| `heroStrategy` | 50 | `id`,`hero_loc`,`hero_fea`,`bat_1..bat_5` | 武将攻略文本（`bat_N` = "阵容名;id,name\|id,name;说明"） | ❌ 纯展示 |
| `heroWake` | 1 | `lev`,`wake_item_loss`,`wake_hero_loss`,`decompose` | 觉醒消耗（`wake_hero_loss` = 碎片 DSL `{self_point,6,1},{rand,9,1}`） | ✅ **必需** |

**`loss` 碎片 DSL 语法**（`hero_data.star.loss`、`heroWake.wake_hero_loss` 等）：
`{<来源>,<数量>[,<权重>]}` 以逗号连接，例：`{self,2},{realm_rand,4,5},{realm_rand,3,4}`
来源枚举：`self`（本体）、`self_point`（本体点数）、`realm_rand`（同阵营随机）、`realm_point`（同阵营点数）、`rand`（全随机）。**服务端必须实现这套碎片/武将消耗解析器。**

### 4.2 阵营与职业枚举

| `realm` | 含义 | `career` | 含义 |
| --- | --- | --- | --- |
| 1 | 魏 | 1 | 猛将（输出） |
| 2 | 蜀 | 2 | 谋士（法系/控制） |
| 3 | 吴 | 3 | 统帅（肉盾） |
| 4 | 群（群雄） | 4 | 辅助（治疗） |
| 5 | 汉/其它（少数武将） | | |

依据：`hero_data.heroBase` 中 `105010=司马懿(realm 1)`、`205010=赵云(realm 2)`、`305050=小乔(realm 3)`、`405030=华佗(realm 4)`；`careerstar`/`lev` 恰好 4 职业 × 15 星 / 600 级；`item_data.realm` 取值 0..5（0 = 无阵营）。客户端 `getHeroCountry()` 缺省回退 `ECountryType.wei`。
> ⚠️ JS 里 `ECountryType`/`ECareerType` 的枚举定义**未在搜索中定位到明确数字绑定**，上表是按配置数据内容推断；接入前建议用 `GETATTRNAME`/`language.json` 再核对一次。

### 4.3 全部 `hero*` 表清单与结构

| 表 | 字节 | sheet（记录数） | 关键字段 | 服务端 |
| --- | --- | --- | --- | --- |
| `hero_data.json` | 761,971 | 15 sheet / 3,514 | 见 §4.1 | ✅ 核心 |
| `hero_method_data.json` | 83,055 | `1`(1) `2`(3) `3`(351) `4`(15) | **兵法**：`2`=兵法条目(id/name/type/open_star/max_star/desc)；`3`=升级表(key=`type*100000+star*10000+step*100+level`? 实为 100000..105000，字段 `type,star,step,level,cost,attr,cli_attr`)；`4`=星级天赋(`id,star,attr,dec`)；`1`=开放等级 185 | ✅ 必需 |
| `hero_horse_data.json` | 119,533 | 10 sheet / 771 | `hero_horse_data`(`horse_id,name,type,max_lev=100,decompose_return,reborn_return`)、`hero_horse_lev_attr`(303)、`hero_horse_skill`(60,`talent_id`)、`hero_horse_wear`(`suit_hero` 逗号武将列表)、`hero_horse_lev_data`(303)、`hero_horse_star`(39,`fc,attr,attr_per_1/2,reborn_return_num`)、`hero_horse_handbook`(12,`attr,power`)、`hero_horse_key`(7 **常量**: `open_lev=140,max_wear_num=2,reborn_gold=50,max_star=3,second_open_lev=150,second_hero_star=12`)、`hero_horse_unlock`、`hero_horse_piece` | ✅ 必需 |
| `hero_jade_data.json` | 96,840 | 13 sheet / 949 | `hero_jade_data`(248,`item_id,lev,fc,attr,talent_list`)、`hero_jade_pos`(8 槽位)、`hero_jade_lev`(50)、`hero_jade_type`(8)、`hero_jade_limit`(28)、`hero_jade_exp`(8) + 数字 sheet `7,8,10,11,12,13,14` | ✅ 必需 |
| `hero_jinnang_data.json` | 62,201 | 6 sheet / 316 | `infoBase`(85)、`pos`(12)、`desc`(133,`item_id,hero`)、`skillCfg`(64,`skill_id`)、`spSilkAttr`(16)、`costCfg`(6) | ✅ 必需 |
| `hero_rune_data.json` | 41,437 | 5 sheet / 274 | `2`=符文(24,`rune_id,quality,pos_realm_cond,skill`)、`3`=技能(18,`skill_id`)、`4`=图鉴(9)、`5`=符文之魂(220,`soul_id,group,quality,realm,power`) | ✅ 必需 |
| `hero_seal_data.json` | 199,697 | 6 sheet / 767 | `1`=国家类型(40)、`2`=强化(310)、`3`=精炼(190)、`4`=精炼等级(16)、`5`=强化等级(11)、`6`=印记(200,`seal_bid,to_bid`) | ✅ 必需 |
| `hero_seal_destiny_data.json` | 214,225 | 3 sheet / 590 | `2`=命格(80,`min/max_sum_pass_fb`)、`3`=升级(505,`color,lev,loss,return`)、`4`=上限(5) | ✅ 必需 |
| `hero_soul_book_data.json` | 883,284 | 6 sheet / 2,510 | `groupInfo`(4)、`starInfo`(1986,`soul_value,attr,attr_star,att_list`)、`constInfo`(4)、`skillInfo`(32,`skill_id`)、`cbInfo`(470,`group_id`)、`searchInfo`(14) | ✅ 必需 |
| `hero_talent_data.json` | 435,107 | 2 sheet / 1,086 | `talent`(981,`base_id,level,lev_limit,attr,wake_attr,dec`)、`talent_level`(105,`level,stage,star`) | ✅ 必需 |
| `hero_weapon_data.json` | 47,109 | 4 sheet / 253 | `base_info`(66)、`strengthen`(101)、`strengthen_talent`(66)、`talent_info`(20) | ✅ 必需 |
| `hero_skin_data.json` | 17,735 | 1 sheet / 90 | `skin`(90,`hero_id,skin_id,item_id,link,time,title_name`) | ✅ 必需（验证解锁） |
| `hero_eqm_data.json` | 7,013 | 3 sheet / 136 | `suitBase`(17 套装,`color,star`)、`suitMap`(68,`suit_id`)、`suitAttr`(51,`suit_id,num=2/3/4,attr,desc`) | ✅ 必需（套装属性） |
| `hero_attic_data.json` | 17,791 | 5 sheet / 141 | `attic_type/attic_lev/attic_star/attic_value/attic_common`（阁楼/收藏） | ✅ 必需 |
| `hero_brave_soul_data.json` | 46,689 | 4 sheet / 272 | `soul_info`(6 常量)、`soul_data`(50)、`soul_buff`(72)、`soul_str`(144,`career,lev,star,loss,loss_hero_num,power`) | ✅ 必需 |
| `hero_change_data.json` | 5,636 | 1 sheet / 40 | `hero_change_data`(40,`id,realm,star,wake_lev,loss,five_num`) | ✅ 必需（转换） |
| `hero_sbk_draw_data.json` | 30,535 | 4 sheet / 189 | 武将宝库抽奖（`1`=参数/概率组, `2`=概率组, `5`=奖池92, `6`=兑换93） | ✅ 必需（抽卡） |
| `general_data.json` | 6,911 | 3 sheet / 97 | `1`(4 通用兑换 loss/award)、`5`(91,`id,realm,item_id,number,tex`)、`6`(2 loss) | ✅ 需要（`item_id` 外键→道具） |

> `hero_jade_data.json`、`hero_seal_data.json`、`hero_soul_book_data.json` 等大量使用**纯数字 sheet 键**（`"7"`,`"8"`,`"10"`…），语义只能靠字段推断，做服务端时建议**保留原键名 + 加注释**，不要重命名，否则与客户端对不上。

---

## 5. 道具 / 背包相关表

**`bag*` 表不存在**（`config/assets/ui/backpack.json` 只是 EUI 布局）。背包逻辑由 `item_data.json` + 协议 + 服务端内存结构承担。

### 5.1 `item_data.json`（853,068 B / 2 sheet / 1,777 条）★

| sheet | 记录 | 字段 | 说明 |
| --- | --- | --- | --- |
| `2` | 232（key 1..232） | `time` int(60..115200) | **道具"生效时长/冷却"表**：key = 道具 `type`（子类），值 = 秒数（60s=1 分钟 … 115200s=32 小时） |
| `get_data` | 1,545 | 31 字段 | **道具主表**，key = `base_id`（1..1,170,100,039） |

#### `get_data` 逐字段

| 字段 | 类型 | 取值/示例 | 含义 |
| --- | --- | --- | --- |
| `name` | string | `"经验"`, `"元宝"`, `"绑定元宝"` | 道具名（1,545 条中 1,495 个不同名，同名的是不同等级的同种道具） |
| `icon` | int | 1..1170100039 | 图标 id（1,117 个不同值，**不唯一**，多道具公用图标） |
| `group` | int | 1..999（33 种） | 大类分组（38=符文相关 220 条、2=货币、4=武将碎片…） |
| `type` | int | 1..89（47 种） | **道具类型枚举**（1=常规 801 条、2=203、3=268、4=139、8=32…） |
| `color` | int 1..6 | 1..6 | **品质颜色**（白/绿/蓝/紫/橙/红） |
| `overlap` | int | `99999999` / `9999` / `1` | **堆叠上限**（99999999 = 货币类无限） |
| `use_type` | int 0/1 | 1 | 是否可使用 |
| `drop` | int | **全为 0** | 死字段（已废弃） |
| `smelt` | int | **全为 0** | 死字段（已废弃） |
| `lev` | int | 0..190（13 种） | 道具等级/适用等级 |
| `realm` | int 0..5 | 0 = 无阵营 | 适用阵营 |
| `career` | int 0/1 | 0/1 | 适用职业（**只用 0/1，语义可疑**） |
| `career_subtype` | int | **全为 0** | 死字段 |
| `sex` | int | **全为 2** | 死字段（性别限制未启用） |
| `star` | string\|int | `""` / 5 / 4 | 星级（**1260 条为空串**） |
| `condition` | string | **全为 ""** | 死字段 |
| `effect` | string\|object | `""` / `{"charge":"1"}` | 使用效果（`charge` 关联充值档位） |
| `attr` | string\|object | `""` / `{"89":"100"}` / `{"13":"120"}` | 使用后加的属性（属性 id 见 §2.3） |
| `extra` | string\|int\|object | `3403010` | 附加引用 id（**3 种类型混用**，如 3403010/40508022） |
| `rand_attr` | string | **全为 ""** | 死字段 |
| `can_sell` | int 0/1 | — | 可否出售 |
| `sell_prize` | string\|object | `{"0":{"type":"gain","label":"coin","num":100000}}` | 出售所得（标准描述符） |
| `desc` | string | `"人物升级所需…"` | 描述 |
| `desc_output` | string | `""` / `"九州秘境"` | **产出途径说明**（用于"获取途径"弹窗） |
| `openview` | int\|string | 0..10000 | 开启界面 id |
| `isuseall` | int 0/1 | — | 是否支持"一次使用全部" |
| `isredpoint` | int 0/1 | — | 是否显示红点 |
| `sort` | string | **全为 ""** | 死字段 |
| `link` | string | `"200"` / `"410"` / `""` | 跳转链接 id |
| `treasure_effect` | int\|string | `0` / `1000161` / `""` | 寻宝效果关联 |
| `select_items` | object | `{}` 或 `{"9030010":{"item_id":9030010,"bind":1,"num":1},…}` | **自选礼包内容**：键=item_id，值=`{item_id,bind,num}`（69 种不同内容） |

**关键枚举：`type` 分布**（用于服务端道具行为分派）
`1:801`（常规材料）`3:268` `2:203`（货币）`4:139`（武将碎片）`8:32` `6:13` `7:11` `9:10` `5:9` `10:7` `11:3` `20:3` `12:2` `13:2` `14:2` `21:2` `52:2` `55:2` `62:2` `82:2` `83:2` `84:2` `89:2` + 单条类型 15..88。

> ⚠️ **`type` 有 47 个不同取值但只有 1,545 条道具**，长尾全是 1~3 条 —— 说明是「活动专用道具」按需新增。服务端**不要对 type 做白名单枚举硬编码**，应做成可扩展的行为分派表。

### 5.2 `item_gift_data.json`（52,693 B / 1 sheet / 119 条）

key 形如 `@1` 的 `record_map`（**键带 `@` 前缀**，注意转义）。

| 字段 | 类型 | 含义 |
| --- | --- | --- |
| `name` | string | 礼包名 |
| `loss` | object | 购买消耗（描述符） |
| `num` | int | 数量 |
| `cond` | string | 购买条件（**DSL 字符串**，非描述符） |
| `original_price` | int | 原价 |
| `discount` | number | 折扣 |
| `rule` | string | 规则说明 |

### 5.3 其它道具/背包相关

| 表 | 记录 | 说明 |
| --- | --- | --- |
| `charge_data.json` | 292（sheet `product`） | **充值商品表**：`id, gold, price, type, gift, name, ios_id`。`ios_id` 被外键分析误判为道具 id（14 个 distinct 恰好落在道具空间）——**实际是 iOS 商品编号** |
| `shop_data.json` | 272 | `1` sheet 266 条：`base_id`(=道具), `bind`, `num`, `price`, `label`, `limit`, `today_buy_loss`, `total_limit`, `week_limit`, `vip_limit`, `vip_buy_limit`, `lv_limit`, `conds`, `opentime_limit`, `page`, `page_name`, `shop_type`, `sort`, `tab`, `goods_tips`；`refresh_shop` 6 条（`shop_type, refresh_loss_1, refresh_loss_2`） |
| `treasure_data.json` | 229 | 寻宝：`1`=参数(13 字段)、`2`=幸运值、`3`=`base_id→color`、`4`=奖池(`box,group,repeat_items,no_repeat_items,weight`)、`5`=展示 |
| `assets_data.json` | 59 | `type` sheet：`type, item_id, desc`（资源类型→展示道具） |
| `open_gift_data.json` | 98 | 开服礼包（16 字段，含 UI 坐标 `x,y`） |

---

## 6. 关卡 / 副本相关表

**`stage*` / `chapter*` 表不存在** —— 主线关卡与章节在 `main_guard_data.json` 里。

### 6.1 ★ 主线章节/关卡模型：`main_guard_data.json`（850,831 B / 3 sheet / 741 条）

| sheet | 记录 | 字段 | 说明 |
| --- | --- | --- | --- |
| `stageData` | **601**（key 1..601） | 15 字段 | **主线关卡** |
| `chapterData` | **60**（key 1..60） | 9 字段 | **主线章节** |
| `bossAwardData` | 80 | 8 字段 | BOSS 奖励展示 |

**`stageData` 逐字段**

| 字段 | 类型 | 示例 | 含义 |
| --- | --- | --- | --- |
| `name` | string | `"桃园结义1"` | 关卡名（章节名 + 序号） |
| `chapter` | int | `1` | **章节 id → `chapterData`（外键）** |
| `lev_limit` | int | `1` | 进入等级 |
| `reward` | object | 描述符集群 | 通关奖励 |
| `show_reward` | object | 描述符集群 | 奖励预览 |
| `city_mon` | int | — | 城池怪物配置 |
| `enemy_shout` / `we_shout` | string | — | 敌方/我方喊话（表现） |
| `mon_dmg` | — | — | 怪物伤害 |
| `mon_warehouse` | — | — | 怪物仓库 |
| `monster_count` | int | — | 怪物数量 |
| `pm_coin` / `pm_hero_exp` / `pm_role_exp` | int | — | **每分钟挂机收益**（银币/武将经验/角色经验）|
| `pm_info` | — | — | 挂机收益说明 |
| `show_reward` | object | — | 展示奖励 |

**数量规律**：60 章 × 10 关 = 600，第 60 章 11 关 = **601**。
**`chapterData` 逐字段**

| 字段 | 类型 | 示例 | 含义 |
| --- | --- | --- | --- |
| `name` | string | `"桃园结义"` | 章节名 |
| `scene` | int | `103` | 场景 id |
| `mon_point` | string | `"1:1555#344;2:2203#675;…"` | **怪物点位**：`序号:坐标X#坐标Y`，`;` 分隔 |
| `adj_point` | string | `"1:2#4;2:1#3#5;…"` | **地图邻接表**：`点:邻居#邻居`，用于寻路/解锁 |
| `born_point` | int | `5` | 出生点 |
| `list` | string | `"1,2,3,4,5,6,7,8,9,10"` | 该章关卡列表 |
| `atk_city_points` | string | `"1236#910;980#750;…"` | 攻城点坐标 |
| `bg_index` | int | `1` | 背景索引 |
| `scene_effect` | string | `"10301;10302;…"` | 场景特效 id 列表（表现） |

> **服务端**：`chapter` 关系 + `adj_point` 邻接表是**关卡推进/扫荡校验的关键**。`mon_point` / `scene_effect` / 喊话 / `pm_info` 是表现层。

### 6.2 ★ 副本/活动副本：`dungeon_data.json`（2,450,239 B / 3 sheet / 3,724 条）

| sheet | 记录 | 字段 | 说明 |
| --- | --- | --- | --- |
| `baseConfig` | **3,685** | 19 字段 | 副本关卡主表 |
| `typeConfig` | 11 | 8 字段 | **11 种副本类型定义** |
| `costConfig` | 28 | 4 字段 | 购买次数消耗 |

#### `baseConfig` 逐字段

| 字段 | 类型 | 取值/示例 | 含义 |
| --- | --- | --- | --- |
| `id` | int | 1010001..1110600 | **副本 id；前 3 位 = 副本类型**（101..111） |
| `name` | string | `"过关斩将1层"` | 名称 |
| `diff` | int 0..5 | — | 难度 |
| `diff_lv` | int 0..3 | — | 难度等级 |
| `pre_id` / `next_id` | int | 0 或相邻 id | **链式前后关卡（外键→自身）**，`0` = 无 |
| `type` | int 1..11 | — | **副本类型 → `typeConfig`** |
| `round` | int | **全为 15** | 战斗回合上限（死值） |
| `unit_id` | int | 101001..812400 | **敌方战斗单位 → `unit_data.unit`（外键，命中率 100%）** |
| `fc` | int\|string | 27,059..276,138,242 | **推荐战力**（45 条为空串） |
| `pass` | int | 1..1200 | 通关所需次数/关卡序号 |
| `enter_conds` | object | `{"0":{"type":"cond","label":"lev","target_value":"16"}}` | **进入条件**（描述符，label ∈ lev/fight_capacity） |
| `auto_conds` | object | 同上 | 自动通关/扫荡条件 |
| `zero_reset` | int | **全为 1** | 每日 0 点重置（死值） |
| `award` | object | 描述符集群 | 通关奖励 |
| `show_award` | string\|object | — | 奖励预览 |
| `first_award` | object\|string | — | **首通奖励**（1965 条为空串） |
| `first_show_award` | string\|object | — | 首通预览 |
| `pass_award` | string\|object | — | 通关进度奖励 |

#### `typeConfig`（11 种副本，**服务端玩法分派核心**）

| type | name | count | privilege_count | deduct_type | first_dun_id | vip_buy_privilege |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 试练塔 | 2 | 0 | 3 | 1010001 | `shilian_dungeon_buy` |
| 2 | 金币副本 | 2 | 0 | 1 | 1020001 | `gold_dungeon_buy` |
| 3 | 经验副本 | 2 | 0 | 1 | 1030001 | `exp_dungeon_buy` |
| 4 | 英雄副本 | 2 | 0 | 1 | 1040001 | `hero_dungeon_buy` |
| 5 | 神器副本 | 2 | 0 | 1 | 1050001 | `weapon_dungeon_buy` |
| 6 | 符文副本 | 2 | 0 | 1 | 1060001 | `rune_dungeon_buy` |
| 7 | 秘境副本 | 10 | 2 | 1 | 1070001 | `jiuzhou_dungeon_buy` |
| 8 | 大魏之路 | 2 | 0 | 3 | 1080001 | `zhenying_dungeon_buy` |
| 9 | 蜀汉之路 | 2 | 0 | 3 | 1090001 | `zhenying_dungeon_buy` |
| 10 | 东吴之路 | 2 | 0 | 3 | 1100001 | `zhenying_dungeon_buy` |
| 11 | 群雄之路 | 2 | 0 | 3 | 1110001 | `zhenying_dungeon_buy` |

* `count` = 每日免费次数；`privilege_count` = 特权额外次数
* `deduct_type`：1 / 3 —— 扣费类型（1 = 普通次数，3 = 特殊/塔层）
* `is_auto_complete` 全为 1；`rank_id` 全为 0（未启用排行榜）
* `vip_buy_privilege` = 购买次数所需特权 key → `privilege_data.json`
* **`first_dun_id` 与 `baseConfig.id` 前 3 位一一对应**

**各类型关卡数**：type1 试练塔 1200 层；type2..6 各 9 层；type7 秘境 40；type8..11 各 600。

#### `costConfig`（28 条）

`type`(1..11 副本类型), `min_count`, `max_count`, `gold`(20..150) —— 购买第 N 次消耗多少元宝。

### 6.3 其它关卡/爬塔表

| 表 | sheet | 记录 | 关键字段 | 说明 |
| --- | --- | --- | --- | --- |
| `hard_tower_data.json` | `2` | 1200 | `id,name,unit_id_1,unit_id_2,fc_1,fc_2,award,first_award` | **困难过关斩将**（双队伍） |
| | `3` | 120 | `id,gain` | 层数奖励 |
| | `4` | 3 | `gold,times` | 购买 |
| `trial_data.json` | `2` | 1000 | `id,name,unit_id,award` | 试炼 |
| | `3` | 200 | `award` | |
| | `4` | 6 | `award,min,max` | |
| `dungeon_flame_path_data.json` | `2` | 30 | `barrier,unit_id_1,unit_id_2,award` | 烽火之路 |
| | `3` | 30 | `conditions_1..3,first_fc,pass_award,ten/twenty/thirty_star_award` | 星级宝箱 |
| | `4` | 61 | `id,type,conditions,dec` | |
| `dungeon_rune_data.json` | `baseCfg`(9) `infoCfg`(168) `rkCfg`(11) `titCfg`(6) `buyCfg`(3) | 197 | `cond_list,designation_id,rank1/2,score` | 副本符文 |
| `guild_dungeon_data.json` | `1`(65 `unit_id`) `2`(455 `dungeon_id,max,min`) `3`(4 `gold`) | 524 | — | 军团副本 |
| `maze_data.json` | 9 sheet / 1594 | `maze_event_data`(`unit_id`), `maze_drop_group`(764), `maze_shop`(300) | — | 迷宫/遗迹 |
| `year_beast_data.json` | 5 sheet / 108 | `buff`(`buff_id,skill_name`) | — | 年兽 |

### 6.4 ★ `unit_data.json` —— 战斗单位表（3,342,933 B / 41,006 条，全库最大）

| sheet | 记录 | 字段 | 说明 |
| --- | --- | --- | --- |
| `unit` | 6,480 | `id`(10001..901020), `name`, `hero_base_id` | **敌方单位定义**。`record_map` 的 key **就是 `id`**，6,480 条 ↔ 6,480 个不同 `id`，**1:1 无重复**。`name` 2,865 个不同值（如 `"军团boss-司马懿"`）；`hero_base_id` 只有 **90** 个不同值（→ `hero_data.heroBase`） |
| `hero` | 34,526 | `id`(=unit.id), `pos`(1..6), `hero_base_id`, `lev`(1..999), `star`(1..10), `wake_lev` | **单位阵容明细**：`record_map` 的 key 是自增序号 1..34,526，而 `id` 字段指向 `unit.id`（6,480 个不同值），即**一个 `unit.id` 平均对应 5.33 行**（`pos` 1..6 站位）。`wake_lev` 有 16,276 行为 `""` |

* 这是**所有 PvE 战斗的敌人来源**：`dungeon_data.baseConfig.unit_id` / `hard_tower.unit_id_1/2` / `trial_data.unit_id` / `guild_boss_data.2.unit_id` / `maze_event_data.unit_id` / `dungeon_flame_path_data.unit_id_1/2` 全部指向 `unit_data.unit`。
* 服务端必须实现 `unit_id → [ {pos, hero_base_id, lev, star, wake_lev} × 最多6 ]` 的阵容展开，再叠加 `hero_data.lev/careerstar/careerstage` 算属性。
* ⚠️ **6,480 个单位中只有 3,685 个被 `dungeon_data.baseConfig.unit_id` 引用**，其余服务于军团 BOSS / 迷宫 / 年兽 / 活动等；启动期建索引要覆盖全部。
* ⚠️⚠️ **等级越界（重要缺陷）**：`unit_data.hero.lev` 取值 **1..999**，其中 **7,761 行 > 600**（`lev` 分布：0xx 2,365 / 1xx 6,194 / 2xx 7,224 / 3xx 3,632 / 4xx 3,313 / 5xx 4,000 / 6xx 4,000 / 7xx 3,664 / 8xx 127 / 9xx 7），而 **`hero_data.lev` 的升级曲线只到 600 级（4 个职业各 600 级）**，`hero_data.lev_limit.lev_limit` 上限也只有 330。→ 服务端做属性计算时**必须对 `lev` 做 `min(lev, 600)` 钳制**（或复刻客户端的越界回退逻辑），否则这 7,761 行敌人会取到空属性、战力计算直接崩。

---

## 7. 技能 / 战斗相关表

### 7.1 ⚠️ 重大发现：`effect_data.json` **不是战斗数值表**，而是纯特效表现表

| sheet | 记录 | 字段 | 性质 |
| --- | --- | --- | --- |
| `skillEffectData` | 865 | `ani_id, scaleX/Y, bind_type, floor_type, delay, offsetX/Y, node_type, angle, tween, attack_type, blend_type` | **动画播放参数**（挂点、偏移、缩放、缓动、混合模式） |
| `aniData` | 1167 | `res_path`（如 `"ui/1000001"`） | 动画资源路径 |
| `cityEffectData` | 25 | `ani_id, scaleX/Y, offsetX/Y, blend_type` | 城池特效 |
| `hangupmapEffectData` | 27 | 同上 + `angle` | 挂机地图特效 |

→ **服务端完全不需要 `effect_data.json`**。

### 7.2 `skill_data.json`（123,922 B / 1 sheet `skillData` / 286 条）

| 字段 | 类型 | 示例 | 含义 | 服务端 |
| --- | --- | --- | --- | --- |
| `name` | string | `"扇击"` / `"扇影七分"` | 技能名 | ✅ |
| `type` | int 1..4 | 1/2/4 | **技能类型**（1=普攻, 2=怒气/主动, 4=挂机?） | ✅ |
| `act_type` | int 1..5 | — | **动作类型**（1..5，客户端播放哪个攻击动作） | 表现 |
| `act_offset` | int | -75..370 | 动作位移 | ❌ |
| `atk_eft_group` | string | `"1010100101"` | 攻击特效组 → 特效表 | ❌ |
| `hit_eft_group` | string | `"1010100401"` / `""` | 命中特效组 | ❌ |
| `skill_act` | string | `"attack1"` / `"attack2"` / `"attack"` | 动作名 | ❌ |
| `voice_time` | int\|string | `0` / `""` | 语音时间点 | ❌ |
| `icon` | int | 1010101..5060302 | **图标 id = 技能 id**（外键→自身） | ✅ |
| `frame_count` | int 1..11 | — | 帧数 | ❌ |
| `frame_type` | int 1/2 | — | 帧类型 | ❌ |
| `frame_param` | string\|int | `""` / 18 / 39 | 帧参数 | ❌ |
| `desc` | string | `"攻击敌方单体，对其造成100%物理伤害"` | **技能说明（含伤害倍率文本）** | ✅（展示） |
| `change_desc` | string | 长文本 | **觉醒/进阶后的技能描述**（36 条非空） | ✅（展示） |

> ⚠️ **`skill_data.json` 里没有技能伤害倍率的结构化数值** —— 倍率只存在于 `desc` 文本里（"造成235%物理伤害"）。
> 技能 id 命名规律：`<hero_base_id>*10 + 序号`，序号 1=普攻，2=怒气，4=挂机。故 `skillData` 有 286 条 ≈ 100 武将 × 3 类 − 缺失项。

### 7.3 `skill_buff_data.json`（60,491 B / 1 sheet `buffData` / 518 条）

| 字段 | 类型 | 取值/示例 | 含义 | 服务端 |
| --- | --- | --- | --- | --- |
| `name` | string | `"晕"` / `"中毒"` / `"反击中毒"` | buff 名（443 个不同） | ✅ |
| `eft_group` | string | `"1010004"` | 特效组 id（24 种）| ❌ |
| `eff_type` | int **1..43**（42 种） | — | **★ buff 逻辑类型枚举** | ✅ **必需** |
| `caster_eff` | int 0/1/2 | — | 施加者效果 | ✅ |
| `desc` | string | `"眩晕1回合"` / `"中毒，每回合掉100%攻击气血，2回合"` | 说明（**含数值**） | ✅ |

* buff id 空间：101..40999（518 个），非连续。
* ⚠️ **buff 的数值参数（掉血百分比、持续回合）只写在 `desc` 文本里**，没有结构化字段。若要服务端权威计算战斗，必须**自建 buff 数值表**并做 `eff_type` + 参数映射。这是本次重写最大的数值缺口。
* `caster_eff`：0/1/2 三种，推测 0=无、1=施法者相关、2=目标相关。

### 7.4 `comb_data.json` —— ⚠️ 名字像 combat，实际是 **combine（合成/分解/兑换）**

10 个 sheet / 544 条：

| sheet | 记录 | 字段 | 说明 |
| --- | --- | --- | --- |
| `1` | 120 | `type1,type_name1`（武器/衣服/头盔…5 部位）, `type2,type_name2`（装备名 65 种）, `type3,type_name3`, `loss, currency_loss, gain, lev` | **装备合成**：消耗 + 货币 + 产出 |
| `2` | 111 | `hero_id, num` | 武将分解产出 |
| `5` | 34 | `num=3, group=5, type=3, currency_loss` | 按组批量合成 |
| `6` | 12 | `god_animal_id, num` | 神兽合成 |
| `7` | 15 | `horse_id, num` | 战马合成 |
| `8` | 1 | `price, num, comb_id` | 再合成 |
| `9` | 3 | `group=4, color, gain` | 按品质产出 |
| `10` | 4 | `rate` (20/40/70/100) | 成功率 |
| `11` | 24 | `rune_chip, comb_num, return` | 符文碎片合成（`rune_chip`→`return`） |
| `12` | 220 | `comb_soul_id, comb_num, return` | 符文之魂合成 |

### 7.5 其它战斗相关表

| 表 | 记录 | 说明 |
| --- | --- | --- |
| `fight_scene_data.json` | 9（key 101..109） | `id, effect`（场景特效 id 列表）—— **纯表现** |
| `tactics_data.json` | 174（6 sheet） | **兵法/战术**：`tactics_data`(50,`tactics_id,color,max_wear,attr,power,suit_hero,talent_id`)、`tactics_wake`(50)、`tactics_room`(50)、`tactics_book`(14)、`base_data`(7 常量)、`tactics_lock`(3) |
| `fairyland_data.json` | 10 | 秘境：`secretArea`(4,`skill1_id,skill2_id,skill3_id`) |
| `bubble_data.json` | 43 | 气泡表情（表现） |

> **`effect_data.json` + `fight_scene_data.json` + `skillEffectData.offsetX/Y` 全部是表现层** —— 这印证了本作战斗是**客户端权威演出**，服务端只做结果校验。要做服务端权威战斗，必须补建「技能→伤害/目标/系数」与「buff→数值」两张表。

---

## 8. 全局配置表（`config/root/` + 带 `global`/`config` 字样的表）

### 8.1 目录内与 "global"/"config" 相关的表

`config/config/` 下只有 2 个文件名含 `config`：

| 文件 | 索引逻辑名 | 字节 |
| --- | --- | --- |
| `DynamicConfig.json` | `global/DynamicConfig.json` | 4,238 |
| `InsideListConfig.json` | `global/InsideListConfig.json` | 367 |

`config/root/` 下 2 个：

| 文件 | 字节 | 性质 |
| --- | --- | --- |
| `default.res.json` | 60,123 | **Egret RES 资源清单**（见 §8.4） |
| `default.thm.json` | 73,480 | Egret 主题（193 个 `styles` 字体样式 + 1015 个 `exmls` 列表） |

### 8.2 `DynamicConfig.json` —— 客户端运行时开关（**逐字段**）

形态：**扁平常量映射**（标量 + 字符串数组混用），共 37 键。
客户端读取：`GameConfig.gInst().getDynamicValue(key)` → `RES.getRes("DynamicConfig_json")[key]`（偏移 3800142）。

| 键 | 类型 | 值 | 含义（已由 JS 证据确认） |
| --- | --- | --- | --- |
| `resPath` | string | `"resource/"` | 资源根路径（`GlobalConst.RES_SGC` 等拼接用） |
| `platformEx` | string | `"manlingmini"` | **平台实现选择器**：与 `PlatformConst.INSIDE_PF / OUTSIDE_PF / SDK_OUT_PF / SHIYUE_PF` 比较后 new 出对应 `Platform` 类（偏移 4493077） |
| `bigItemCount` | int | `100` | **每个"大服"包含的服务器数量**。用于把扁平服务器列表切分：`bigServerIndex = floor(i/bigItemCount)`，`clientServerIndex = 列表长度 - bigServerIndex*bigItemCount - i`（偏移 946626） |
| `bigNameCount` | int | `1` | **同一大服名重复使用次数**。`name = serverNameGroup[i/bigNameCount]`，i 递增；`a==bigNameCount` 时换下一个名字（偏移 949185） |
| `scale1` | float | `1.5` | 战斗播放速度：解锁速度等级 ≥1 时的倍率 |
| `scale5` | float | `1.8` | 战斗播放速度：解锁速度等级 ≥5 时的倍率（偏移 492865） |
| `guide` | int | `1` | 是否强制新手引导 |
| `serverNameGroup` | string[14] | `["天下归心", …]` | **默认大服名池**（14 个） |
| `ml200260041` | string[14] | `["称霸三国", …]` | **渠道专属大服名池**，键 = 渠道 id |
| `ml200260036` | string[7] | `["雄霸天下", …]` | 同上 |
| `ml200260055` | string[10] | `["翩若惊鸿", …]` | 同上 |
| `ml200260054` | string[4] | `["三足鼎立", …]` | 同上 |
| `ml200260541` | string[10] | `["招兵买马", …]` | 同上 |
| `ml200260554` | string[10] | `["天下大势", …]` | 同上 |
| `ml200260009` | string[10] | `["志在千里", …]` | 同上 |
| `ml200260011` | string[10] | `["志在千里", …]` | 同上 |
| `ml200260012` | string[10] | `["志在千里", …]` | 同上 |
| `ml200260007` | string[10] | `["志在千里", …]` | 同上 |
| `ml200260021` | string[10] | `["志在千里", …]` | 同上 |
| `ml200260013` | string[10] | `["气宇轩昂", …]` | 同上 |
| `ml200260027` | string[10] | `["气宇轩昂", …]` | 同上 |
| `ml200260558` | string[2] | `["爱微游1区", …]` | 同上 |
| `ml200260557` | string[10] | `["气宇轩昂", …]` | 同上 |
| `ml200260001` | string[10] | `["气宇轩昂", …]` | 同上 |
| `ml200260154` | string[1] | `["三国霸业"]` | 同上 |
| `ml200260654` | string[4] | `["三足鼎立", …]` | 同上 |
| `ml200261555` | string[10] | `["翩若惊鸿", …]` | 同上 |
| `ml200260555` | string[10] | `["翩若惊鸿", …]` | 同上 |
| `ml200260060` | string[10] | `["初出茅庐", …]` | 同上 |
| `ml200260062` | string[2] | `["桃园三杰", …]` | 同上 |
| `ml200260063` | string[10] | `["雄才大略", …]` | 同上 |
| `ml200260565` | string[10] | `["日月星辰", …]` | 同上 |
| `ml200260064` | string[10] | `["神机妙算", …]` | 同上 |
| `ml200260162` | string[1] | `["华容让道"]` | 同上 |
| `ml200260067` | string[10] | `["千秋万代", …]` | 同上 |
| `ml200263036` | string[2] | `["雄霸九州", …]` | 同上 |
| `ml200261302` | string[1] | `["雄霸九州"]` | 同上 |

> **★ `ml*` 键的含义已确证**：客户端优先用 `PlatformMgr.getPlatformLoginData().channelId` 去 `getDynamicValue(channelId)` 取渠道专属服名池，取不到才回退 `serverNameGroup`（偏移 949185）。
> **服务端用途**：合服/选服逻辑需要 `bigItemCount` + `bigNameCount` + 服名池；`platformEx` 决定登录/支付通道实现；`resPath`/`scale1`/`scale5`/`guide` 是纯客户端，服务端可忽略。

### 8.3 `InsideListConfig.json` —— 服务器列表快照

```
{ "success": true,
  "message": { "is_white": 0,
    "server_list": [
      {"platform":"release","zone_id":2,"zone_name":"release2服",
       "ip":"s2-release-sgh5.shiyuegame.com","port2":"55017",
       "isnew":0,"recomed":0,"is_maintain":"0"}, … ] } }
```

| 字段 | 类型 | 含义 |
| --- | --- | --- |
| `success` | bool | 请求是否成功 |
| `message.is_white` | int | 是否白名单模式 |
| `message.server_list[]` | array | 服务器条目 |
| └ `platform` | string | 平台标识（`release`） |
| └ `zone_id` | int | 区服 id |
| └ `zone_name` | string | 区服名 |
| └ `ip` | string | 网关地址 |
| └ `port2` | **string** | 端口（**字符串！**） |
| └ `isnew` | int | 是否新服（推荐标记用） |
| └ `recomed` | int | 是否推荐 |
| └ `is_maintain` | **string** | 是否维护中（`"0"`/`"1"`，**字符串！**） |

> **这是客户端内置的兜底服列表**，正式环境由服务端下发。服务端重写时建议**照抄该 JSON schema**（注意 `port2` 与 `is_maintain` 是字符串）。
> 域名 `*.shiyuegame.com` 说明发行商为「十月游戏」。

### 8.4 `default.res.json` —— ★ 资源清单（服务端/运维价值最高的 root 文件）

```
{"groups":[6 项], "resources":[327 项]}
resources[i] = {"url":"config/game/item_data.json","type":"json","name":"item_data_json"}
             | {"url":"assets/ui/shop/shop.json","type":"sheet","name":"shop_json","subkeys":"…"}
```

* **327 个资源项，其中 138 项是 `config/` 下的表**：`config/description.json` 1 + `config/global/` 1 + `config/game/` 136。
* **它暴露了原始目录结构 `config/game/` 与 `config/global/`** —— 这正是任务描述里期望的路径，可用来校正导出脚本。
* `name` 字段就是代码里的资源名（`<文件名>_json`），是「配置表 ↔ 客户端」的唯一权威映射。
* 与导出结果对比，发现 **3 张表在清单里有、导出结果里没有**：
  * `config/game/attr_base_data.json` → `attr_base_data_json`
  * `config/game/guild_war_data.json` → `guild_war_data_json`
  * `config/game/help_data.json` → `help_data_json`
* 反向：**8 个文件存在但不在清单里**（懒加载/热更新表）：`activity_boss_data`、`activity_luoyang_pawn_data`、`data_protocol`、`gm_data`、`InsideListConfig`、`one_gold_gift_data`、`scene_data`、`task_data`。

### 8.5 `default.thm.json`

Egret 主题配置：`skins`(13 扁平常量)、`styles`(193 个字体样式：`bold,fontFamily,size,stroke,strokeColor,textColor`)、`autoGenerateExmlsList`(标量)、`exmls`(1015 个 UI 组件路径)、`path`。**纯前端，服务端忽略。**

### 8.6 其它"常量/开关"型表（虽不含 global 字样，但性质相同）

| 表 | 形态 | 内容 |
| --- | --- | --- |
| `base_data.json` | `{"1":{id:{value,desc}}}` | 21 条全局常量，见 §3.2 |
| `hero_method_data.1.val` | — | 兵法开放等级 = **185** |
| `hero_horse_data.hero_horse_key` | key/val/desc | 战马系统常量：`open_lev=140`, `max_wear_num=2`, `reborn_gold=50`, `max_star=3`, `second_open_lev=150`, `second_hero_star=12`, `notice_id="{350, [1,2,3]}"` |
| `dragon_vein_data.base` | key/val/desc | 10 条龙脉常量 |
| `tactics_data.base_data` | key/val/desc | 7 条兵法常量 |
| `guild_data.cfg` | remark/val | 21 条军团常量 |
| `kf_arena_data.primary` / `kf_multiarena_data.key` | key/val | 跨服竞技常量 |
| `maze_data.maze_data` | key/val | 17 条迷宫常量 |
| `animation_soul_data.1.val` | — | 1 条 |
| `hero_brave_soul_data.soul_info` | — | 6 条 |
| `hero_soul_book_data.constInfo` | — | 4 条 |
| `dungeon_rune_data.baseCfg` | — | 9 条 |
| `year_beast_data.base` | key/val | 20 条年兽常量 |
| `hkfdan_data.1` / `act_kfdan_data.1` | val | 跨服丹常量 |
| `vip_data.2` | key/lev/logo/remark/type/value | **239 条 VIP 权益矩阵** |

---

## 9. 外键关系（自动推断 + 人工确认）

推断方法：为「维度表」建立业务主键集合，然后统计全库 `*id*` 类字段取值与各主键集合的命中率（`config-relations.json` 有完整 486 组候选）。

### 9.1 id 空间

| 空间 | 来源 | 数量 | 范围 | 备注 |
| --- | --- | --- | --- | --- |
| `item` | `item_data.get_data` | 1,545 | 1 .. 1,170,100,039 | **道具/货币** |
| `hero` | `hero_data.heroBase` | 100 | 101010 .. 506030 | **★ 与 `item` 高度重叠** |
| `skill` | `skill_data.skillData` | 286 | 1010101 .. 5060302 | `<hero_id>*10+序号` |
| `buff` | `skill_buff_data.buffData` | 518 | 101 .. 40999 | 非连续 |
| `dungeon` | `dungeon_data.baseConfig` | 3,685 | 1010001 .. 1110600 | 前 3 位 = type |
| `unit` | `unit_data.unit` | 6,480 | 10001 .. 901020 | 敌方单位 |
| `ani` | `effect_data.aniData` | 1,167 | 1000001 .. 130400710602 | 特效 |
| `heroQuality` | `hero_data.heroQuality` | 266 | 10101001 .. 50603003 | = `100*hero_id + 皮肤档` |

### 9.2 已确认的外键（命中率 ≥ 0.98）

| 来源表.sheet.字段 | → 目标 | 命中率 | distinct |
| --- | --- | --- | --- |
| `dungeon_data.baseConfig.unit_id` | `unit_data.unit` | **1.000** | 3,685 |
| `dungeon_data.baseConfig.pre_id` / `next_id` | 自身 | **0.997** | 3,672 |
| `trial_data.2.unit_id` | `unit_data.unit` | **1.000** | 1,000 |
| `guild_boss_data.2.unit_id` | `unit_data.unit` | **1.000** | 12 |
| `unit_data.unit.hero_base_id` | `hero_data.heroBase` | 0.900（另 0.9 命中 item） | 90 |
| `unit_data.hero.hero_base_id` | `hero_data.heroBase` | **1.000**（89% 也命中 item） | 91 |
| `effect_data.skillEffectData.ani_id` | `effect_data.aniData` | **1.000** | 859 |
| `skill_data.skillData.icon` | 自身 | **1.000** | 217 |
| `hero_data.heroQuality.modelId` / `icon` | `hero_data.heroQuality` | **1.000** | 266 / 264 |
| `hero_data.heroBase.normal_skill` / `anger_skill` / `hangup_skill` | `skill_data.skillData` | 命名规律 `id*10+n` | 100 各 |
| `hero_talent_data.talent.base_id` | `hero_data.heroBase` | **1.000** | 83 |
| `tactics_data.tactics_data.suit_hero` | `hero_data.heroBase` | **1.000** | 66 |
| `shop_data.1.base_id` | `item_data.get_data` | **1.000** | 190 |
| `hero_rune_data.5.soul_id` | `item` | **1.000** | 220 |
| `hero_jade_data.hero_jade_data.item_id` | `item` | **1.000** | 40 |
| `hero_jinnang_data.desc.item_id` | `item` | **1.000** | 57 |
| `activity_*_data.*.item_id` / `hero_id` / `artifact_id` | `item` / `hero` | **1.000** | 多 |
| `main_guard_data.stageData.chapter` | `main_guard_data.chapterData` | 1.000（60 章） | 60 |
| `dungeon_data.baseConfig.type` | `dungeon_data.typeConfig` | 1.000（11） | 11 |
| `dungeon_data.costConfig.type` | `dungeon_data.typeConfig` | 1.000 | 11 |
| `hero_seal_data.*.color` / `hero_jade_*` | 品质枚举 | — | — |

### 9.3 ★ 关键歧义：`hero_id` 与 `item_id` 同域

**90 / 100 个 `heroBase` key 同时存在于 `item_data.get_data`**，且名称是「XX碎片」：

```
heroBase["103010"] = 程昱        item_data.get_data["103010"] = {name:"程昱碎片", type:1, group:4, color:2}
```

因此：

* `hero_id` 字段**同时**是合法的 `item_id`（武将卡/碎片道具）。
* 自动外键分析里凡出现 `{"item":…,"hero":…}` 双命中的字段（如 `activity_famous_call_data.5.hero_id`、`unit_data.*.hero_base_id`），**应按语义选 `hero`**（武将本体），而奖励描述符里 `label:"item"` + `base_id:<英雄id>` 则按 `item` 取（碎片/整卡）。
* **服务端实现时必须明确每个字段的语义域**，不能只靠 id 数值范围判断。

### 9.4 命名规律（可用于交叉校验）

| 规律 | 例子 |
| --- | --- |
| 武将 id = `<realm><序号>0<职业>` | 105010=魏·司马懿, 205010=蜀·赵云, 305050=吴·小乔, 405030=群·华佗 |
| 武将技能 = `hero_id*10 + {1:普攻, 2:怒气, 4:挂机}` | 105010 → 1050101 / 1050102 / 1050104 |
| 皮肤/品质模型 = `100*hero_id + 档位(1/2/3)` | 105010 → 10501001 / 10501002 / 10501003 |
| 副本 id = `<type+100><序号6位>` | type1 → 1010001.. |
| 战马 id | 7000101..7000307（品质 1..3） |
| 玉石 id | 4000101..4000841 |
| 神兽 id | 13020010 / 13030010 / 13040010 |

---

## 10. 疑点与风险清单

| # | 疑点 | 证据 | 建议 |
| --- | --- | --- | --- |
| 1 | **`attr_base_data.json` 声明了但不存在** | `default.res.json` 有 `attr_base_data_json` → `config/game/attr_base_data.json`；导出结果无此文件；`apk_src` 全树无此文件名；主包 JS 全文搜索 `attr_base_data` / `getAttrBaseData` / `attrBaseData` **零命中** | 三个可能：① 该表在热更包/CDN，未随主包导出；② 已在 1.01.92 废弃但清单未清理；③ 被压缩进其他表。**属性基表功能实际由 `hero_data` 的 `careerstar`/`careerstage`/`lev` 承担**。服务端不要等这张表，按 §4.1 实现叠加即可；如后续拿到该文件，需重新核对 |
| 2 | **另有 2 张表清单有、文件无** | `guild_war_data.json`、`help_data.json` | 军团战与帮助系统可能未在 1.01.92 开放；相关入口若出现需向发行方索取 |
| 3 | **`task_data.json` 是空表** | 文件仅 2 字节 `{}` | 主任务表**不在客户端**（服务端下发或裁剪掉）。服务端必须自建任务表，或从 `daily_task_data` / `activity_active_task_data` / `seven_day_goal_data` 反推 |
| 4 | **技能与 buff 无结构化数值** | `skill_data` 只有 `desc` 文本（"造成235%物理伤害"）；`skill_buff_data` 只有 `eff_type`(1..43) + `desc`（"每回合掉100%攻击气血，2回合"） | 服务端权威战斗需**新建**「技能数值表」「buff 数值表」，把文本描述结构化。或维持客户端权威 + 服务端只做结果合理性校验（推荐，成本最低） |
| 5 | **`unit_data.hero.lev` 越界 —— 敌方等级超出升级曲线上限** | `unit_data.hero.lev` 取值 1..999，其中 **7,761 行 > 600**（`lev` 分档：0xx 2,365 / 1xx 6,194 / 2xx 7,224 / 3xx 3,632 / 4xx 3,313 / 5xx 4,000 / 6xx 4,000 / 7xx 3,664 / 8xx 127 / 9xx 7）；但 `hero_data.lev` 曲线 **4 个职业各只有 600 级**，`hero_data.lev_limit.lev_limit` 上限 330 | **服务端算 PvE 敌人属性时必须 `min(lev, 600)` 钳制**，或复刻客户端越界回退；否则 7,761 行敌人属性取空、战力直接算错。建议启动自检断言 `hero_data.lev` 覆盖 `unit_data.hero.lev` 的取值域 |
| 6 | **`role_base_exp_data` 的 sheet 名语义未证实** | 8 个 sheet 名为拼音缩写（`tjhc`/`zf`/`taofa_task`），JS 中未见按名引用；`xuanshang_task`/`guild_task` 全为 0 | 拼音推测：`tjhc`=天将皇城、`zf`=征伐/阵法。需要测试环境实测或向策划确认 |
| 7 | **数值异常大** | `role_base_exp_data.taofa_task.exp` 最大 5.11e12；`arena.exp` 最大 6.39e12；`hero_jade_data.10.exp` 最大 999,999,999,999 | 疑为「累积经验」而非「单级经验」，或存在溢出保护值。接入前必须与客户端结算公式对齐 |
| 8 | **大量死字段** | `item_data.get_data`: `drop`/`smelt`/`career_subtype`/`condition`/`rand_attr`/`sort` 恒为 0 或 `""`；`sex` 恒为 2；`dungeon_data.baseConfig.round` 恒 15；`zero_reset` 恒 1；`typeConfig.is_auto_complete` 恒 1、`rank_id` 恒 0；`heroBase.combo_skill` 恒 `""` | 不要为这些字段建模；也不要假设它们"一定有值" |
| 9 | **类型不一致无处不在** | `""` 与 `object`/`int` 混用（见 §2.4 表）；`JSON.parse` 不报错 | 所有解析层必须做 `typeof` / `!==""` 防御；建议写一个 `parseDescriptors(field)` 统一入口 |
| 10 | **`DynamicConfig` 的 `ml*` 键数量会增长** | 37 键中有 26 个 `ml*` 渠道服名池 | 服务端不要硬编码键名，按 `ml` 前缀动态收集 |
| 11 | **`error_code_data.json` 是扁平映射** | `{"<code>":<value>}`，330 条，我的分类器归为 `flat_constants` 并把 key 当"记录" | 服务端错误码必须与此表 1:1 对齐，否则客户端 `getNetErrorMsg` 取不到文案 |
| 12 | **`data_protocol.json` 与 `protocol/*.json` 的关系（已逐条比对确认）** | `config/config/data_protocol.json`(411 KB) 有 `GProtoSendMsg`(994) / `GProtoRecvMsg`(1206)；`protocol/` 下 `send.json`(994) / `recv.json`(1206) / `cmds.json`(1253 = 并集，值形如 `S10000` / `R10000` 两种前缀) / `summary.json`(`bothCount:947`、`onlySend` 47 个、`onlyRecv` 若干)。**逐条比对字段数：SEND 994/994 完全一致；RECV 仅 2 条不一致 → `19454`（protocol 3 字段 vs data_protocol 4）与 `19455`（protocol 15 vs 14）** | 两者同源。**服务端以 `protocol/send.json` + `recv.json` 为准**（`10000` 已含 `pf/zoneid/channel_reg/dispense/device_id/device_type/sign/cli_ver` 共 11 字段，字段更全），`data_protocol.json` 仅作交叉校验，并需处理 `19454/19455` 两处漂移。**注意它不是数值表，别混进配置加载器** |
| 13 | **`config/assets/` 有 531 个 JSON、23.4 MB** | 392 model + 114 ui + 25 effect | 服务端一个都不要加载 |

---

## 11. 服务端数据层加载建议

### 11.1 分级：必须加载 / 按需加载 / 忽略

**A. 启动即全量加载（常驻内存）—— 约 60 张，合计 ≈ 6.5 MB（解析后约 40~60 MB）**

| 类别 | 表 |
| --- | --- |
| 全局常量 | `base_data.json`, `DynamicConfig.json`, `InsideListConfig.json`, `error_code_data.json`, `world_level_data.json`, `exp_data.json`(sheet2 功能开放) |
| 道具/经济 | `item_data.json`, `item_gift_data.json`, `shop_data.json`, `charge_data.json`, `vip_data.json`, `privilege_data.json`, `op_lev_award_data.json` |
| 武将核心 | `hero_data.json`(**全 15 sheet**), `hero_method_data.json`, `hero_horse_data.json`, `hero_jade_data.json`, `hero_jinnang_data.json`, `hero_rune_data.json`, `hero_seal_data.json`, `hero_seal_destiny_data.json`, `hero_soul_book_data.json`, `hero_talent_data.json`, `hero_weapon_data.json`, `hero_skin_data.json`, `hero_eqm_data.json`, `hero_attic_data.json`, `hero_brave_soul_data.json`, `hero_change_data.json`, `general_data.json` |
| 关卡/战斗 | `main_guard_data.json`, `dungeon_data.json`, `dungeon_flame_path_data.json`, `dungeon_rune_data.json`, `hard_tower_data.json`, `trial_data.json`, `unit_data.json`(**3.3 MB，最大**), `skill_data.json`, `skill_buff_data.json`, `comb_data.json`, `tactics_data.json`, `fight_scene_data.json`(仅 id 列表) |
| 任务/成长 | `achieve_data.json`, `daily_task_data.json`, `new_data.json`, `seven_day_goal_data.json`, `seven_day_login_data.json`, `vip_data.json`, `guild_data.json`, `guild_boss_data.json`, `guild_skill_data.json`, `guild_dungeon_data.json`, `guild_active_data.json` |
| 其它高频 | `system_data.json`, `client_data.json`, `figure_data.json`, `designation_data.json`, `image_data.json`, `image_frame_data.json`, `face_data.json`, `city_data.json`, `rand_name_data.json` |

**B. 按需加载（首次访问某玩法时 lazy load，可 LRU 淘汰）—— 约 40 张**

所有 `activity_*_data.json`（含 3 MB 的 `activity_east_han_data.json`、1.85 MB 的 `activity_data.json`、678 KB 的 `activity_artifact_choose_data.json`、622 KB 的 `activity_famous_call_data.json`）、`maze_data.json`、`treasure_data.json`、`travel_data.json`、`travel_world_data.json`、`god_animal_data.json`、`dragon_vein_data.json`、`animal_soul_data.json`, `year_beast_data.json`, `jade_mine_data.json`, `jade_mine_order_data.json`, `arena_data.json`, `kf_*_data.json`, `warlords_data.json`, `kfwarlords_data.json`, `expedition_data.json`, `tax_data.json`, `war_order_data.json`, `siege_order_data.json`, `duan_war_order_data.json`, `maze_order_data.json`, `rune_order_data.json`, `grow_gift_data.json`, `open_gift_data.json`, `one_gold_gift_data.json`, `charge_fund_data.json`, `charge_time_limit_gift_data.json`, `charge_first_acc_data.json`, `welfare_data.json`, `activity_*` 全族。

> 理由：活动表占全部数值体积的 **约 65%**（`activity_*` 合计 ≈ 9.6 MB / 21.4 MB），但每个活动在同一时间只有 1~3 个开启。按 `activity_data.2.start_time/end_time` 做窗口判定后加载。

**C. 完全不加载**

| 内容 | 体积 | 理由 |
| --- | --- | --- |
| `config/assets/**`（531 个） | 23.4 MB | 骨骼/贴图/UI 布局 |
| `effect_data.json` | 219 KB | 动画挂点/偏移 |
| `default.thm.json` | 72 KB | 主题字体 |
| `fight_scene_data.json` 的 `effect` 字段 | — | 场景特效 |
| `hero_data.json` 的 `model`/`hangupModel`/`heroQuality` sheet | ≈ 200 KB | 模型/动作参数 |
| `hero_data.json` 的 `heroStrategy` sheet | — | 攻略文本 |
| `language.json` | 77 KB | 若服务端不下发文案（客户端已有） |
| `guide_data.json` | 49 KB | 引导脚本 |
| `notice_data.json`, `bubble_data.json`, `tips.json`, `service_tips_data.json`, `video_data.json`, `ip_data.json`, `scene_data.json`, `description.json`, `rand_name_data.json`(可留) | ≈ 120 KB | 表现/公告 |
| `data_protocol.json` | 411 KB | 协议定义，交给 `protocol/` 层 |
| `skin_effect_data.json`, `assets_data.json`, `lua?` | — | 表现映射 |

> **净收益**：忽略 C 类后，服务端真正需要的配置体积约 **6.5 MB / 60 张表**，全量常驻完全可行。

### 11.2 加载方式建议

1. **一次性全量加载 + 只读冻结**
   A 类表在启动时同步/并行读取并 `Object.freeze`，构建索引后常驻。总内存可控（原始 6.5 MB，JS/C# 对象化后约 40~60 MB）。
   建议**不要在请求路径上做 `JSON.parse`**。

2. **按需 + LRU（B 类）**
   活动表用「表名 → 懒加载句柄」；按 `activity_data` 的开启时间窗预取。内存上限建议 64 MB，LRU 淘汰时保留 `id → offset` 索引以支持重载。

3. **索引预构建（启动期，非查询期）**
   必须建索引的字段：
   - `item_data.get_data[base_id]`
   - `hero_data.heroBase[hero_id]`、`hero_data.lev[career*10000+lev]`、`hero_data.star[star]`、`hero_data.stage[stage]`、`hero_data.careerstar[career*100+star]`、`hero_data.lev_limit[stage,star,wake_lev]`
   - `unit_data.unit[unit_id]` → 展开成 `unit_id → [{pos,hero_base_id,lev,star,wake_lev}]`（**启动期展开 34,526 条，避免每次战斗扫描**）
   - `dungeon_data.baseConfig[dungeon_id]`、`dungeon_data.baseConfig` 按 `type` 分组
   - `main_guard_data.stageData[stage_id]`、`chapterData[chapter_id]`、`stageData` 按 `chapter` 分组
   - `skill_data.skillData[skill_id]`、`skill_buff_data.buffData[buff_id]`
   - `shop_data.1` 按 `shop_type`/`page` 分组
   - `charge_data.product[id]`、按 `type` 分组

4. **描述符统一解析层（最重要的一条）**
   写一个 `Descriptor` 模块，覆盖全库 94,220 处：
   ```
   parse(field) -> { kind: gain|loss|cond, label, baseId?, bind?, num?, target?, targetValue? }[]
   ```
   必须处理：`""`（空串 = 无）、`object`（正常）、键是字符串序号（非数组）、`num`/`target_value` 可能缺失、`label` 决定是否读 `base_id`。
   **这是防止服务端出现"奖励发错/漏发"类事故的核心。**

5. **属性计算层**
   实现 §2.3 的属性 ID 字典 + 5 层叠加（`heroBase.attr` → `careerstar` → `careerstage` → `lev.attr` → 装备/符文/…），全库 `attr` 字段出现 11,672 次。建议用 `Map<attrId, number>` 并在边界处做 `String→Int` 转换（配置里值是字符串）。

6. **配置热更新**
   `_index.json` 提供 `hash` 字段（如 `106ccf2`），可直接作为**配置版本号与变更检测依据**。
   建议：启动时校验每个表的 hash，与客户端 `10014/10015`（版本号）协议对齐，避免服务端/客户端配置不一致导致的"数值看着对、算出来不同"。

7. **校验（可选但强烈建议）**
   用配置表自身做启动自检：所有 `label:"item"` 的 `base_id` 必须存在于 `item_data.get_data`；所有 `dungeon_data.unit_id` 必须存在于 `unit_data.unit`；所有 `hero_data.heroBase.*_skill` 必须存在于 `skill_data.skillData`。本仓库已确认上述关系命中率 ~100%，**任何一条不满足即说明配置版本不匹配**。

---

## 12. 交付物与脚本清单

| 文件 | 说明 |
| --- | --- |
| `docs/reverse/config-tables.md` | **本文件**（总览摘要 + 重点表详解 + 数据层建议） |
| `docs/reverse/config-tables-full.json` | **全部 143 + 2 张表的完整字段清单**（机器可读：形态/sheet/记录数/每字段类型分布、缺失数、min-max、枚举值、示例、子键） |
| `docs/reverse/config-tables-appendix.md` | 由 full.json 生成的可读附录（9,444 行，逐 sheet 逐字段表格） |
| `docs/reverse/config-tables-inventory.csv` | 表清单 CSV（按记录数降序） |
| `docs/reverse/config-tables-summary.json` | 摘要数字（形态分布 / Top60 / Top25 字节 / Top25 复杂度） |
| `docs/reverse/config-relations.json` | id 空间、486 组外键候选、200 个高频字段、奖励描述符全量枚举 |
| `tools/analyze_configs.js` | 主扫描器（表清单 + 字段画像，产出 full.json / CSV / summary） |
| `tools/analyze_relations.js` | 外键推断 + 枚举统计 + 描述符画像（产出 relations.json） |
| `tools/gen_appendix.js` | 生成 Markdown 附录与 Top60 CSV；`--map` 输出紧凑结构地图 |
| `tools/dump_table.js` | 单表查看（sheet + 字段画像），避免打印长 JSON |
| `tools/dump_many.js` | 按分组批量导出（hero/dungeon/item/combat/role/global/economy/progress/units/all） |
| `tools/client_ref_lookup.js` | 在 5.7 MB 压缩 JS 中按偏移量安全检索 token |
| `tools/js_slice.js` | 从压缩 JS 截取指定偏移区间并按 150 字符换行 |
| `docs/reverse/_raw/` | 中间证据材料（可删）：`structure_map.txt`（全表紧凑结构地图）、`js_attrenum_body.txt`（`AttrNameConst` 原始片段）、`js_label_body.txt`（`getAssetsImgByLabel` label 链）、`fam_*.txt`（各表族字段画像）、`verify*.txt`（关键数字核对）、`res_config_map.txt`（`default.res.json` 的 config 映射） |

**环境**：Node `C:\Users\21406\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe`
**约束**：全程只读 `server/data/config`，未修改任何配置表文件。
**方法学提示**：本环境（DSH Windows 沙箱）禁止 Node 通过管道捕获子进程输出（`child_process` 默认 `stdio:'pipe'` 会 `EPERM`），因此批量导出采用**单进程内联画像**而非 `spawn` 循环。
