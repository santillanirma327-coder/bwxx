# 军团副本 + 军团 BOSS

2026-10-30复核：下方旧协议解释含历史误解，18005实际退出/解散、18015处理申请、18021转让团长、18020发布招募，18014为申请列表查询。以[成员协议复核](guild-member-protocol-audit-20261030.md)及各批验收为准；尚未替换的处理器仍列待修，不能按旧文档恢复错误路径。

> 军团系统里**最核心的两个日常**。协议 `18040~18046`（副本）与 `18050~18057`（BOSS）。

## 1. 军团副本（`guild_dungeon_data`）

### 玩法

**全团共享一个 BOSS 血池**：每个成员在自己的布阵位上派将挑战，
按累计伤害领 `hurt_award`，**击杀者**额外拿 `kill_award` + 军团经验。
共 **65 章**。

### 配置

| 表 | 内容 |
|---|---|
| `#1`（65 行） | `{id, name, hurt_award, kill_award, kill_guild_exp, unit_id}` |
| `#2`（455 行） | `{dungeon_id, min, max, award}` 伤害排名奖励 |
| `#3`（4 行） | `{gold}` 购买次数价格 |

```
1: {name:"第一章", hurt_award:[贡献10 + 铜钱20000], kill_award:[贡献200], kill_guild_exp:100, unit_id:201001}
2: {name:"第二章", hurt_award:[贡献12 + 铜钱22000], kill_award:[贡献200], kill_guild_exp:100, unit_id:201002}
```

### 协议

| 协议 | 请求 | 响应 | 作用 |
|---|---|---|---|
| 18020 | `{}` | `{res,msg}` | **打开副本面板** |
| **18040** | `{}` | `count/max_count/vip_count/max_vip_count/is_final_reward` + `my_list[{pos,base_id,be_count,max_count,reward_count}]` + `list[{id,name,pos,base_id,be_count,max_count}]` | **副本状态 + 我的/全团布阵** |
| 18041 | `{pos,base_id}` | `{res,msg,pos,base_id}` | **布阵** |
| 18042 | `{id,pos}` | `{res,msg,id,pos,be_count}` | **借将**（借别人的布阵，`be_count` 是已被借次数） |
| 18043 | `{pos}` | `{res,msg,pos}` | **卸下** |
| 18044 | `{}` | `{res,msg}` | 领**章节最终奖励**（`is_final_reward`） |
| 18046 | `{}` | `{res,msg}` | 副本状态 |
| 18050 | `{}` | `{cur_id, list[{id,is_fin}]}` | **副本进度** |
| **18053** | `{id}` | `{res,msg,hurt}` | **挑战**（返回本次伤害）★ 客户端 `id` = 选中的章节，未选时传 0 |
| 18054 | `{id}` | `{res,msg}` | 领进度奖励 |

### 数值（`guild.ts` 顶部常量）

| 项 | 值 |
|---|---|
| 每日挑战次数 | **3** |
| 布阵位上限 | **5** |
| 每将每日可被借 | **3** |
| 章节总数 | **65** |
| 每次挑战贡献 | +10 |
| 章节所需伤害 | `500000 + (章-1) × 250000` |

## 2. 军团 BOSS（`guild_boss_data`）

### 配置

`#1`（1 行，全部是常量）：

```
open_day: 2          开启日
boss_round: 5        BOSS 阶段 5 轮
snatch_round: 20     抢夺阶段 20 轮
boss_start_time: 28800    (08:00)
boss_end_time: 50399      (13:59:59)
snatch_start_time: 50400  (14:00)
snatch_end_time: 72000    (20:00)
boss_times: 3        每轮 3 次
boss_cd: 120         冷却 120 秒
snatch_rate: 2500    抢夺伤害倍率 ×2.5
snatch_times: 3      抢夺 3 次
```

`#2`（144 行）：按**世界等级 + 伤害档**发奖
`#3`（9 行）：按**伤害排名**发奖
`#4`（119 行）：BOSS 属性（`{lower,upper,attr}`）

### 协议

> ⚠️ **下面这张表是错的**（我按「180xx 都属于军团」臆断的）。
> **军团 BOSS 走 `31201~31213`**，见文末 §7 的纠正。
> 表里这些 `180xx` handler 目前只在测试脚本直接调用时才会触发，正常客户端不会发。

| 协议 | 请求 | 响应 | 作用 |
|---|---|---|---|
| 18021 | `{}` | `{res,msg}` | 打开 BOSS 面板（客户端确实会发，但随后用的是 312xx） |
| 18051 | `{id}` | `{id,hp,hp_max,is_fin,rank_list[…]}` | ← 实际属于**副本**面板 |
| 18052 | `{}` | `{fight_count,buy_count,max_count,…}` | ← 实际属于**副本**面板 |
| ~~18053~~ | — | — | ❌ **军团副本专属**，与 BOSS 无关 |
| 31201 | `{}` | `{figure_id,challenge_stime/etime,snatch_stime/etime,boss_times,snatch_times,next_*}` | **BOSS 面板主数据** |
| 31202 / 31203 | `{}` | `{rank_list[{nth,name,num,score}],self_guild_nth,self_guild_score,…}` | 公会/个人排行 |
| **31204** | `{}` | — | **挑战 BOSS**（`jgHandler` → `send31204`） |
| **31206** | `{id}` | — | **抢夺**（`qdHandler` → `send31206`） |

### 数值

| 项 | 值 |
|---|---|
| 每日次数 | **3** |
| 轮次上限 | **5** |
| 可购买次数 | **3**（单价 `50 × (已购+1)` 元宝） |
| 抢夺倍率 | **×2.5**（`snatch_rate 2500 ÷ 1000`） |
| 每轮血量 | 从 `#4` 的 `attr['13']`（攻击）推：`攻击 × 400`，取不到则递推 `800000 + (轮-1)×400000` |

## 3. ★ `18053` 是**副本与 BOSS 共用**的

客户端 `send18053Msg(id)`：副本面板里 `guildDungeonId` 有值就传它，否则传参数。

分流规则（`onChallenge53`）：

```
id ∈ [1, 65] 且玩家已布阵  →  走军团副本（onGdFight）
否则                        →  走军团 BOSS（onGbFight）
```

## 4. 实测（`server/tools/guildDungeonTest.ts`）

```
① R18040 军团副本: 剩余次数=3/3  特权次数=0/0  最终奖励=0
② 布阵 pos=1~3 → 我的 3 个 / 全团 3 个
   pos1=100001(被借0/3) pos2=100002(被借0/3) pos3=100003(被借0/3)
③ 挑战副本 id=1: res=1 本次伤害=1728
④ R18050 副本进度: 当前章节=1  已通关 0/65
⑤ 第 2/3 次挑战: 伤害=1728
⑤ 第 4 次挑战: res=0「今日挑战次数已用完」   ← 次数正确消耗 ✅
   进度: 章节=1   剩余次数=0
⑥ R18052 军团 BOSS: 剩余=3/3 已购=0 轮数=5 最高伤害=0
   R18051 第 1 轮: hp=800000/800000 已击杀=0 排行 0 人
⑦ 挑战 BOSS: res=1 伤害=768
   第 1 轮: hp=799232/800000  排行 1 人
     团8193(lev=120) 伤害=768
⑧ 购买 BOSS 次数: res=1
⑨ 抢夺: res=1
```

**处理器数 139 → 155**；写协议审计 **151 个、0 异常**。

## 5. 踩坑

**`grantByDesc is not defined`** —— 新写的副本/BOSS 奖励调用 `grantByDesc`，
但 `guild.ts` 顶部**没有 import 它**，导致每次 `18053` 都抛异常、
客户端收不到 `R18053`（表现为 `res=undefined`，但服务端其实已经扣了次数）。

> 排查方法：**服务端日志里搜 `处理异常`**，比在客户端猜快得多。

## 6. 还没做

- ★★ **军团 BOSS 需要用 `31201~31213` 重新实现**（现在那套 `180xx` 是错的，见 §7）
- **军团宴会**（`guild_fete_data`：`#1` 3 档捐献 `{loss, contribution, guild_exp}` / `#2` 3 档宴会奖励）
- **军团活跃**（`guild_active_data#1` 7 条任务 + `#2` 51 档奖励，
  例：「军团副本鼓舞」`value=5,limit=1` / 「升级军团技能」`value=10,limit=3`）
- **军团战**（`guild_war_new_data`，26KB 配置）
- **军团技能属性加成进 `heroAttrs()`**（截图里显示「全军团成员攻击力+0%（未激活）」就是这个）

## 7. ★★ 重大纠正：`18053` 是**军团副本专属**，与 BOSS 无关

### 用户实测反馈

> 在军团副本面板点「挑战」**完全没反应**。

### 我上一轮的错误

上一轮看到客户端里有 `embattleSecType.guildBossJg` / `guildBossQd` 两个分支，
就**臆断**「`18053` 是副本与 BOSS 共用」，还写了「按 id 是否落在 1..65 分流」的逻辑：

```ts
// ❌ 错误
const deployed = (st?.deploy[String(player.rid)] ?? []).length > 0;
if (id >= 1 && id <= GD_CHAPTER_MAX && deployed) this.onGdFight(ctx);
else this.onGbFight(ctx);        // ← 玩家点副本挑战，却被送去打 BOSS
```

**后果**：点「挑战」→ 服务端去打 BOSS。日志铁证：

```
21:56:39.575  保存阵型 sign=4 → 击杀军团 BOSS 第 1 轮
21:56:40.300  保存阵型 sign=4 → 击杀军团 BOSS 第 2 轮
21:56:40.482  保存阵型 sign=4 → 击杀军团 BOSS 第 3 轮
```

而「军团副本」的伤害一次都没打出去 → **面板毫无变化 = 没反应**。

### 客户端真实链路

```js
// GdDgnUi.btnClick
if (i == this.cp13) this.m_curCtrl.dgnChallenge(e, this._selId);   // 挑战
if (i == this.cp14) this.m_curCtrl.dgnSweep(e, this._selId);       // 扫荡

// GuildCtrl.dgnChallenge
dgnChallenge(t, e) {
  if (t.max_count - t.fight_count > 0)
    EmbattleCtrl.openEmbattle(embattleType.guildDungeon, embattleSecType.guildDungeon),
    this.saveGuildDungeonFightData(e),      // ← e 是 _selId（章节），初值 0
    this.closeView(ViewConst.gdDgnUi);
}

// EmbattleCtrl.scmd14010Handler —— ★ 只有 sign==guildDungeon(10) 才发挑战
if (m_embattleSgin == embattleSecType.guildDungeon) GuildCtrl.send18053Msg()
else if (m_embattleSgin == embattleSecType.guildBossJg) GldBsCtrl.jgHandler()   // → 31204
else if (m_embattleSgin == embattleSecType.guildBossQd) GldBsCtrl.qdHandler()   // → 31206
```

**`EmbattleConst.embattleSecType`**（权威枚举）：

```
base=1 type2=2 type3=3 type4=4 type5=5 arena=6 trial=7 expedition=8 runningMan=9
guildDungeon=10 key11=11 key12=12 warlords=13
guildBossJg=14 guildBossQd=15
fairyland_wei=16 fairyland_shu=17 fairyland_wu=18 fairyland_qun=19
singCamp_wei=20 ...
```

### 修复后的实测（`server/tools/guildDungeonFlowTest.ts`，完全照客户端时序）

```
① R18040: 剩余次数=3/3  我的布阵=0  全团=0
   推算 fight_count=0  →  可挑战=true
② 布阵后: 我的 3 个  全团 3 个
③ S14012(type=base, sign=guildDungeon=10)
   S14010(sign=10) → res=1 sign=10   ◀ 客户端据此决定是否发 18053
④ S18053 {id:0}（未选章节）→ res=1 本次伤害=1728     ★ 修前会被送去打 BOSS
⑤ S18053 {id:1}（已选第一章）→ res=1 本次伤害=1728
⑥ R18050 进度: 当前章节=1  剩余次数=1/3
⑦ ★ BOSS 未被误打验证: 剩余次数=3/3（满的）          ★ 修前会被打掉 3 轮
```

### 教训

**不要从「有几个相关分支」臆断协议共用。**
正确做法是**搜该协议的 send 调用点**，看它到底被哪个面板调用 ——
`grep send18053Msg` 一眼就能看出只有 `GuildCtrl` 在用，根本没有 BOSS 调用点。

## 8. ★★ 两个严重 bug（用户实测反馈后修复）

### 8.1 `18014` 我实现成了「退出军团」—— 实际是**申请列表**

**用户反馈**：每次刷新都要重新加入军团。

**根因**：客户端 `sd18000Hdr`（打开军团面板）里有这么一句：

```js
s.post = e.post, ..., 1 == this._initSend && this.send18014Msg(), this._initSend = !1
```

**每次打开军团面板都会发 `18014`**。而 `sd18014Hdr` 读的是
`e.list[].{role_id,name,sex,career,lev,time,looks}` 并广播 `GuildConst.EVT14`（申请列表事件）；
`sd18015Hdr`（批准加入）成功后也会调 `send18014Msg()` 刷新它 —— 完全自洽。

我把它实现成了「退出军团」，于是**玩家每开一次面板就被踢出军团**。
日志铁证（`R18014` 出现在完全没有退团操作的时刻）：

```
2026-10-01 21:52:47 [WARN] 协议 18014 (R18014) 补齐了 1 个字段: list
2026-10-01 21:53:51 [WARN] 协议 18014 (R18014) 补齐了 1 个字段: list.time
2026-10-01 22:03:16 [WARN] 协议 18014 (R18014) 补齐了 1 个字段: list.time
```

**修法**：`18014` 改为 `pushApplies()`（回申请列表），
新增 `applyList()` 输出 `{role_id,name,sex,career,lev,time,looks}`。

**退团/解散**移到 `18017`（`{res,msg}`，无 send 方法 → 服务端主动应答型），
并抽出 `dismiss()` 供「退出」与「解散」共用（按是不是团长分流）。

> ⚠️ 客户端 `GuildCtrl` 里**没有**独立的退团协议 —— 能发出去的 18xxx 里没有一个是退团，
>   所以退团按钮的真实协议仍未确定，暂用 `18017`。

**实测**（新号）:

```
建团后 R18000: id=1014 name="修复团2449" post=2
★ 连续发 5 次 18014（模拟打开军团面板 5 次）
  第 1 次: 申请列表=0 条 → 军团 还在 ✅ (id=1014)
  ...
  第 5 次: 申请列表=0 条 → 军团 还在 ✅ (id=1014)
```

### 8.2 「请先布阵」—— 只查了副本布阵位，漏了基础阵型

**用户反馈**：布阵界面满员 6 人，点「开始挑战」提示「请先布阵」。

**根因**：布阵数据有**两处来源**，我只查了第一处：

| 来源 | 谁写的 | 用途 |
|---|---|---|
| `GuildRecord.dungeon.deploy` | `S18041` | 军团副本自己的布阵位（借将/被借那套） |
| **`formation.save.pos`** | **`S14010`** | **客户端点「挑战」走的是常规布阵界面，存这里** |

**修法**：两处都查，参战人数优先用副本布阵位、否则用基础阵型上阵数。

```ts
const myDeploy = st.deploy[String(player.rid)] ?? [];
const formation = getFormation(player);
const formationNum = Object.keys(formation.pos ?? {}).length;
if (myDeploy.length === 0 && formationNum === 0) { /* 请先布阵 */ }
const teamNum = myDeploy.length > 0 ? myDeploy.length : formationNum;
```

**实测**：

```
① 挑战（无武将可上阵）→ res=0「请先布阵」   ← 正确拒绝
② 用 18041 布阵 3 个  → res=1 伤害=1728     ← ✅ 通过
③ 剩余次数 3→2                              ← ✅ 正确消耗
```

### 8.3 数据清理

这两个 bug 在测试库里留下了 **3 个脏军团**（团长不在成员列表里）：

```
id=1002 "捐献团2702" 成员数=0 团长在成员里=false
id=1003 "测试"       成员数=0 团长在成员里=false
id=1009 "测试1"      成员数=0 团长在成员里=false
```

已用 `tools/fix_guild_orphans.js --apply` 删除，并清空真实账号指向它们的 `role.guild_id`。

> **教训**：协议语义不能靠「名字看起来像」推断。
> `18014` 的 schema 只有 `list`，我按「退出军团」实现时还专门改了响应格式 —— 
> 但**正确的做法是先找它的 send 调用点**，看客户端在什么时机发它。
> `grep send18014Msg` 一眼就能看到它在 `sd18000Hdr`（打开面板）里被调用。

## 9. 进度不落库 + 血量口径（用户反馈「血量为 0 / 不能开下一关」）

### 9.1 ★★ `dungeon` / `boss` 两列**根本不存在** → 副本进度从不落库

`guild` 表建表时就建了 `members / applies / skills / logs`，
但我后来加 `GdState` / `GbState`（军团副本、BOSS 状态）时**忘了给表加列**：

```
guild 表的列: guild_id name lev exp board banner flag_id join_type
             join_lev leader_id create_time members applies skills logs
                                          ↑ 没有 dungeon / boss
```

而 `saveGuild()` 也只 INSERT/UPDATE 了那些字段 —— 所以
**副本进度（`st.chapter` / `st.hurt`）从来没写过数据库**，服务端一重启就回到第 1 章。

**修法**（三处一起改）：

1. `db.ts` 的 `SCHEMA` 加 `dungeon TEXT` / `boss TEXT`
2. `db.ts` 的 `migrate()` 的 `WANT` 加 `guild: [dungeon, boss]`（老库自动补列）
3. `repo.ts` 的 `allGuilds()` / `saveGuild()` 带上这两列；`guild.ts` 的 `loadGuilds()` 解析它们

实测（重启后）：

```
[db] 数据库迁移: guild 补列 dungeon
[db] 数据库迁移: guild 补列 boss

② ★ 重启后副本进度: 当前章节=2  已通关=1/65
   ✅ 章节跨重启保留（不再回到第 1 章）
```

### 9.2 血量条：`R18051` 的 `hp / hp_max`

客户端 `sd18051Hdr` 里的百分比文本：

```js
Display.text = Math.ceil(e.hp.dataNum / e.hp_max.dataNum * 100) + "%"
r.value = e.hp.dataNum
```

所以那个 `0%` / `100%` 就是 **`hp / hp_max`**。
有两个坑：

**① `hp=0` 会显示 0%** —— `gbState()` 只在首次或跨天初始化 `rounds[]`，
某个 id 没被 `onGbFight` 打过时 `rounds[id]` 不存在 → 原来回 `hp=0` → 显示 0%。
已加兜底：没有记录就按"满血"下发。

**② 副本伤害没同步到 `rounds[].hp`** —— `onGdFight` 只累加 `dungeon.hurt`，
而 `18051` 读的是 `boss.rounds[].hp`。所以**伤害打出去了、血条却不动**（实测踩过）。
已在 `onGdFight` 里同步：`br.hp = max(0, need - st.hurt)`。

### 9.3 新增两个 GM 命令

| 命令 | 作用 |
|---|---|
| `重置每日次数 军团` | 军团副本 + BOSS 的已用/已购次数清零（跨玩家共享，所以单独处理） |
| `重置军团副本 [章号]` | 副本进度回到第 N 章（默认 1），并清 `rounds` |

### 9.4 实测

```
③ GM 重置每日次数 军团 → 剩余次数 3/3
④ R18051 第2章: hp=306400 hp_max=306400 → 100%
   挑战: res=1 伤害=140246
   挑战后: 章节=3（第 2 章打够 306400 伤害即通关）
```

> ⚠️ **仍需确认**：`hp_max` 到底是"已造成伤害上限"还是"剩余血量上限"。
> 现在按"剩余血量"下发（满血=100%）。如果你期望的是**已造成伤害进度**
> （满血=0%、打完=100%），把 `R18051` 改成 `hp = st.hurt`、`hp_max = need` 即可。
