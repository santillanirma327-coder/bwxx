# 军团 BOSS（`31201~31213`）

> ★★ 这是对 `guild.ts` 里那套**错误实现**的替换。
>
> 之前我把军团 BOSS 实现成了 `18051/18052/18055/18056/18057`，
> 但那些其实属于 `GuildCtrl`（**军团副本**面板），BOSS 完全不走它们。
> 真正的 BOSS 协议段是 **`31201~31213`**（`GldBsCtrl`）。

## 1. ★ 为什么之前会错

客户端有两个不同的控制器：

| 控制器 | 面板 | 协议段 |
|---|---|---|
| `GuildCtrl` | **军团副本**（`gdDgnUi`） | `18000~18057` |
| `GldBsCtrl` | **军团 BOSS**（`gldBsUi`） | **`31201~31213`** |

`EmbattleCtrl.scmd14010Handler` 用 `embattleSecType` 分流：

```js
m_embattleSgin == embattleSecType.guildDungeon(10) ? GuildCtrl.send18053Msg()  // 副本
: m_embattleSgin == embattleSecType.guildBossJg(14) ? GldBsCtrl.jgHandler()    // 打BOSS → 31204
: m_embattleSgin == embattleSecType.guildBossQd(15) ? GldBsCtrl.qdHandler()    // 抢夺   → 31206
: …
```

我上一版只看到有 BOSS 分支，就**臆断** `18053` 是两者共用 —— 结果玩家点副本挑战被送去打 BOSS。

> **教训**：不要从「有几个相关分支」推断协议共用。
> 搜 `send18053Msg` 的调用点就能看出只有 `GuildCtrl` 在用。

## 2. 协议全表

| 协议 | 方向 | 结构 | 客户端行为 |
|---|---|---|---|
| **31201** | `{}` → R | `{figure_id, challenge_stime/etime, snatch_stime/etime, boss_times, snatch_times, next_boss_time, next_snatch_time}` | 面板时间/次数（`BSINFO_EVT`） |
| **31202** | `{}` → R | `{rank_list[{nth,name,num,score}], self_guild_nth, self_guild_score, num, name}` | **公会排行** |
| **31203** | `{}` → R | `{rank_list[{nth,name,boss_score,snatch_score,vip_lev}], self_nth, self_boss_score, self_snatch_score}` | **个人排行** |
| **31204** | `{}` → R | `{res, msg, damage, get_boss_score, next_boss_time, boss_times}` | **挑战** → 存进 `m_scmd31204` → 切战斗界面 |
| **31205** | `{}` → R | `{snatch_list[{id,vip_lev,name,boss_score,snatch_score,nth,fc,guild_name,pos_list,hero_list}], self_nth, self_boss_score, self_snatch_score, name}` | **抢夺列表** |
| **31206** | `{id}` → R | `{res, msg, id, get_snatch_score, self_snatch_score, next_snatch_time, snatch_times}` | **抢夺** → 存进 `m_scmd31206` → 切战斗界面 |
| **31207** | `{}` → R | `{unit_id, self_guild_nth, world_lv}` | 公会排名奖励（按 `world_lv`+`unit_id` 过滤 `#2`） |
| **31208** | `{}` → R | `{self_nth}` | 个人排名奖励（按 `self_nth` 过滤 `#3`） |
| 31209 | R | `{name, vip_lev, name2, vip_lev2, result, score}` | 抢夺弹幕（给**双方**） |
| 31210 | R | `{list[{name,vip_lev,name2,vip_lev2,result,score}]}` | 抢夺弹幕（给**军团其他人**） |
| 31211 | R | `{list[{name, damage}]}` | 伤害播报（给**别人**） |
| 31212 | R | `{name, damage}` | 伤害播报（给**自己**） |
| **31213** | `{}` → R | `{log_list[{month, day, day_log_list[{log_type,name,vip,score,time}]}]}` | **战报记录** |

### ★★ 关键：伤害是**服务端算好**的

客户端 `scmd31204Handler`：

```js
scmd31204Handler = function(t) {
  var e = t.netData;
  if (0 == e.res) return void showErrorMsg(e.msg);
  this.m_scmd31204 = e;                              // ← 先存起来
  MainCtrl.selectMainFunc(MainConst.funcGroup.fight) // ← 切到战斗界面播动画
}
```

战斗结束（`showExchangSuccessUi`）再读回来填结算面板：

```js
var f = GldBsCtrl.get31204Data();
y.value1 = f.damage.dataNum, y.value2 = f.get_boss_score.dataNum
```

**所以 `damage` / `get_boss_score` / `get_snatch_score` 都由服务端给**，战斗动画只是演出。

## 3. 配置（`guild_boss_data`）

| 分表 | 行数 | 内容 |
|---|---|---|
| `#1` | 1 | 常量：`open_day=2`、`boss_round=5`、`snatch_round=20`、时间段（28800/50399/50400/72000 = 08:00~13:59 / 14:00~20:00）、`boss_times=3`、`boss_cd=120`、`snatch_rate=2500`、`snatch_times=3` |
| `#2` | 144 | **伤害档奖励** `{id, unit_id, lower, upper, world_lev_lower, world_lev_upper, award}` |
| `#3` | 9 | **排名奖励**（1 / 2 / 3 / 4-10 / 11-20 / 21-50 / 51-100 / 101-200 / 201+） |
| `#4` | 119 | **BOSS 属性** `{lower, upper, attr}`（`attr['11']` = 生命上限） |

## 4. 实现（`server/src/game/modules/boss.ts`）

### 存档分两层

| 层 | 位置 | 内容 |
|---|---|---|
| **个人** | `player.get('boss')` → `BossSave` | `bossUsed` / `snatchUsed` / `bossScore` / `snatchScore` / `lastBossAt` / `lastSnatchAt` / `logs` / `day` |
| **军团共享** | `GuildRecord.boss`（已落库） | `curId`（轮次）/ `rounds`（血量）/ `hurt`（伤害）/ `maxHurt` |

> 个人分数**跨天不重置** —— 它是"本轮"累计，用于排行。

### 数值

| 项 | 值 |
|---|---|
| 挑战伤害 | `战力 × 12`，且不超过 BOSS 剩余血量 |
| 挑战得分 | `伤害 ÷ 100` |
| 抢夺得分 | `min(战力 × snatch_rate/1000, 对手分数)`，对手分数同步扣减 |
| BOSS 血量 | `#4.attr['11']`，取不到用 5,000,000 |
| 世界等级 | 全服角色平均等级（`#2` 的 `world_lev_*` 用它匹配） |

## 5. 实测（`server/tools/bossTest.ts`，两个真实连接）

```
A rid=100000000315   B rid=100000000316
  ✅ 建团 gid=1019    ✅ B 入团

① 31201  figure_id=10001 boss_times=3 snatch_times=3
          challenge=1756800~1778399  snatch=1778400~1800000
② 31204  damage=11520 get_boss_score=115 boss_times=2
③ 31212  自己收到 name=团长8225 damage=11520
          B 收到 31211（list=1）
④ 31203  名次=1 boss_score=11520 榜单=2 人
⑤ 31202  公会名次=1/16 总分=11520
⑥ 31207  unit_id=10001 world_lv=26  |  31208 self_nth=1
⑦ 31205  可抢夺 1 人 团员8225  →  31206 抢到 96 分
          双方收到 31209 弹幕
⑧ 31213  1 天 / 2 条记录
⑨ CD 拦截  res=0 msg=冷却中，还需 120 秒

===== 20 通过 / 0 失败 =====
```

**处理器数 155 → 159**；`simClient` 76 通过 / 1 失败（预期）；查询审计 31/31。

## 6. 实现中踩的两个坑

### ① `this.shared(ctx)?.curId` —— 少传参数 + 层级错

`shared()` 需要 `player` 参数，且返回 `{g, st}`，`curId` 在 **`st`** 里。
写成 `this.shared(ctx)?.curId` 会得到 `undefined` → 后面读 `.row` 抛
`Cannot read properties of undefined (reading 'row')` **且 31201 完全不回包**
（客户端表现为面板空白）。

### ② 抢夺列表被 0 分过滤成空

原来有一行 `if (s.bossScore + s.snatchScore <= 0) continue;` ——
**刚开的活动里所有人都是 0 分，一过滤就变成空列表**（实测：两个新号都在团里却显示 0 人）。

## 7. 还没做

- **31207/31208 的奖励发放** —— 现在只做"预览"（回 `unit_id`/`self_nth`），
  真正的发放需要在活动结算时按 `#2`/`#3` 发奖（`grantBossRankAward` 已备好）
- **`#2` 的伤害档奖励**（`world_lev` + `damage` 双维度）没有实际发
- **Boss 阶段时间判定** —— 配置有 `boss_start_time` / `snatch_start_time`，现在没校验（只校验次数和 CD）
- **`guild_boss_data#1` 的轮次推进** 没有按 `boss_round` 自动开下一轮（靠打死当前轮推进）
