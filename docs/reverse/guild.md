# 军团系统（18xxx）—— 基础部分

2026-10-30复核：下方旧协议解释含历史误解，18005实际退出/解散、18015处理申请、18021转让团长、18020发布招募，18014为申请列表查询。以[成员协议复核](guild-member-protocol-audit-20261030.md)及各批验收为准；尚未替换的处理器仍列待修，不能按旧文档恢复错误路径。

> 用户指定顺序的第 3 项。协议 `18000~18025`，配置 7 张表。

## 1. 协议总表（客户端 `GuildCtrl` 的 `send180xxMsg`）

| 协议 | 请求 | 响应 | 作用 |
|---|---|---|---|
| 18000 | `{}` | 军团详情（`guild_id/name/lev/exp/board/leader_*/mem_num/max_mem_num/post/join_*/fc/flag_id/banner/recruit_count/mail_count/rename_cost`） | 打开主界面 |
| 18001 | `{}` | `members[{role_id,name,sex,career,lev,post,enter_time,last_login,status,value,daily_value,fc,active_lev,looks}]` | 成员列表 |
| 18002 | `{name}` | `guild_list[…]` | 按名字搜索 |
| 18003 | `{name,board,join_type,need_lev,flag_id,banner}` | `{res,msg}` | **创建军团** |
| 18004 | `{id}` | `{res,msg}` | **申请加入** |
| 18005 | `{}` | `{res,msg}` | 批准最早的申请 |
| 18006 | `{}` | `guild_list[…]` | 军团列表（推荐） |
| 18008 | `{role_id,post}` | `{res,msg}` | **任免职位** |
| 18009 | `{role_id}` | `{res,msg}` | **踢出成员** |
| 18010 | — | `{flag, members[…]}` | 变更推送 |
| 18012 | `{content}` | `{res,msg,content}` | **改公告** |
| 18013 | `{type,lev}` | `{res,msg,type,lev}` | **升级军团技能** |
| 18014 | `{}` | **`{list[…]}`**（没有 `res/msg`） | **退出军团** |
| 18015 | `{role_id,type}` | `{res,msg,role_id,type}` | 转让团长（`type=1`） |
| 18016 | `{}` | `{type,time,content}` | 军团动态 |
| 18017 | `{}` | `{res,msg}` | 解散军团 |
| 18019 | `{name}` | `{res,msg}` | 军团改名 |

### ★★ 踩坑：`R18014` 的 schema **只有 `list`**

客户端协议表（权威）：

```
18014:[]                                                    ← 入参（空）
18014:[{name:"list",type:"array",fields:[{role_id,name,sex,career,lev,time,looks}]}]   ← 响应
18010:[{name:"flag",type:"uint8"},{name:"members",type:"array",fields:[…和 18001 的 members 完全一致…]}]
```

原来发 `{res:1, msg:''}` → 整包错位、客户端读不到任何字段
（实测 `res=undefined`、网关报 `补齐了 1 个字段: list`）。
**修法**：18014 回**更新后的成员列表**；18010 带上 `members`。

> 抽了个 `memberList()` 复用：**18001 / 18010 / 18014 三个协议的成员结构完全一致**。

## 2. 配置

| 表 | 内容 |
|---|---|
| `guild_data#cfg` | 常量（`创建军团需要元宝`） |
| `guild_data#4` | 等级表 `{exp, member_num}`（30 档，20 人起） |
| `guild_skill_data#1/#2/#3` | 军团技能：`{career,pos,base_attr}` / `{pos,lev,need_lev,loss}` / `{return}` |
| `guild_dungeon_data#1/#2` | 军团副本 65 关 + 455 条奖励 |
| `guild_boss_data#1` | 军团 BOSS（`open_day=2`，5 轮 + 20 轮抢夺） |
| `guild_active_data` | 军团活跃（7 条 + 51 档奖励） |
| `guild_fete_data` / `guild_war_new_data` | 宴会 / 军团战 |

## 3. 存储设计

军团**跨玩家共享**，不能用 `player.get()`（那是每角色一份存档）。做法：

1. **军团本体**放进程内 `Map<guildId, GuildRecord>`（`guild.ts` 顶部）
2. **角色归属**放 `role` 表的 4 个新列：`guild_id / guild_name / guild_job / contribution`

### ★ 数据库自动加列迁移

`CREATE TABLE IF NOT EXISTS` **不会给已存在的表补列** —— 老 `game.db` 里
`role` 表没有军团列，直接 `SELECT` 会报 `no such column`。

`db.ts` 新增 `migrate()`：读 `PRAGMA table_info` 对比期望列，缺的
`ALTER TABLE ADD COLUMN` 补上。实测生效：

```
[db] 数据库迁移: role 补列 guild_id
[db] 数据库迁移: role 补列 guild_name
[db] 数据库迁移: role 补列 guild_job
[db] 数据库迁移: role 补列 contribution
```

### `R12011` 的军团字段原来是硬编码

`role.ts` 里是 `guild_name: ''` / `guild_id: 0n` / `guild_job: 0` —— **写死的**，
所以即使入了团，主界面也不会显示军团名。已改为读 `player.row.*`。

## 4. 实测（`server/tools/guildTest.ts`，两个真实连接）

```
玩家A rid=100000000249
① 未入团 R18000: guild_id=0 name="" max_mem=20
② 创建军团「测试军团382」: res=1
   创建后 R18000: id=1001 lev=1 人数=1/20 post=2
③ 搜索「测试军团」: 命中 1 个  测试军团382(id=1001)
④ 成员列表: 1 人  团3382(post=2, fc=960)
⑤ 改公告: res=1 content="公告已更新 test"
玩家B rid=100000000250
⑥ B 申请加入(id=1001): res=1     B 的 R18000: guild_id=0（审批制，还没进）
⑦ 团长同意: res=1    成员列表: 团3382(post=2) 员3382(post=0)
⑧ B 退出: R18014 回 list=1 人 ["团3189"]
   退出后人数: 1
```

**处理器数 110 → 126**。

## 5. 还没做（军团的大头）

> 捐献 + 技能树已完成，详见 **docs/reverse/guild-donate.md**。


| 功能 | 协议 | 状态 |
|---|---|---|
| ~~军团捐献~~ | 18031 / 18032 | ✅ **已完成**（见 §7） |
| ~~军团副本（65 章）~~ | 18040~18046 / 18050 / 18053 / 18054 | ✅ **已完成**（见 docs/reverse/guild-dungeon.md） |
| ~~军团 BOSS（5 轮 + 抢夺）~~ | 18051 / 18052 / 18055~18057 | ✅ **已完成**（见 docs/reverse/guild-dungeon.md） |
| 军团宴会 | 18025 | ❌ |
| 军团战 | 18028~18057 | ❌ |
| 军团活跃奖励 | — | ❌ |
| 军团技能属性加成 | — | ❌ 没进 `heroAttrs()` |
| ~~军团存档持久化~~ | — | ✅ **已完成**（见 §6） |

## 6. ★ 持久化（已完成）

军团是**跨玩家共享**数据，必须落库。做法：

1. **`guild` 独立表**（`db.ts` 的 SCHEMA）：

```sql
CREATE TABLE IF NOT EXISTS guild (
  guild_id INTEGER PRIMARY KEY, name TEXT, lev INTEGER, exp INTEGER,
  board TEXT, banner TEXT, flag_id INTEGER, join_type INTEGER, join_lev INTEGER,
  leader_id INTEGER, create_time INTEGER,
  -- 变长结构序列化成 JSON
  members TEXT, applies TEXT, skills TEXT, logs TEXT
);
```

2. **`repo` 三个方法**：`allGuilds()` / `saveGuild(g)` / `deleteGuild(id)`
3. **`guild.ts`**：
   - `loadGuilds(ctx)` —— 进场时幂等载入一次（顺便把 `nextGuildId` 推到最大 id + 1）
   - `persistGuild(ctx, g)` —— **4 个调用点**（创建 / 公告 / 技能 / `notifyGuild` 统一兜底）
   - `dropGuild(ctx, id)` —— 解散、最后一人离开时删库

> ★ 所有成员/职位/公告/技能变更都会走 `notifyGuild()`，
>   所以**在那里统一写回一次**就覆盖了绝大多数路径。

### 实测（`server/tools/guildPersistTest.ts`）

```
# 建团
创建: res=1   军团: id=1001 name="持久军团9178" lev=1 人数=1
# —— 重启服务端 ——
# check
R18000: guild_id=1001 name="持久军团9178" lev=1 board="持久化测试" 人数=1/20
成员列表: 1 人  久99956(post=2)
✅ 军团在重启后仍然存在（持久化生效）
```

> ★ 测试脚本踩了个坑：账号已存在时 `10004` 仍可能返回**新的 rid**，
>   直接用它就登录到别的角色上了（实测 check 时 rid 变成 257，而军团 leader 是 255）。
>   正确顺序是 **state.rid 优先**，没有才用 `10004` 的返回。
