# 军团捐献 + 技能树

> 本文为早期实现历史记录。当前18031/18032已按原客户端修正为技能升级/重置，不是普通/高级捐献，以下捐献次数、费用和10级上限不能用于继续开发。现行六格轮升、40级上限、累计退款及事务/重启验收见[军团技能当前记录](../architecture/guild-skills-atomic-20261029.md)。DONATE与donateUsed仅残留定义，未恢复旧捐献功能。

> 军团系统里**最日常**的两个功能：捐献（攒贡献 + 军团经验）和技能树升级。

## 1. 协议

| 协议 | 方向 | 结构 |
|---|---|---|
| 18030 | `S{}` → R | `{list:[{career,pos_lev_list:[{pos,lev}]}], reset_count}` **技能树** |
| 18031 | `S{career}` → R`{res,msg}` | **普通捐献**（铜钱） |
| 18032 | `S{career}` → R`{res,msg}` | **高级捐献**（元宝） |
| 18022 | **推送** `{count}` | 剩余捐献次数 |
| 18024 | **推送** `{add_exp}` | 本次加的军团经验 |
| 18027 | **推送** `{lev,exp}` | 军团升级 |

### ★ 技能树结构

**4 个职业（`career` 1~4）× 6 个技能位（`pos` 1~6）**。

客户端 `sd18030Hdr` 就是按 `for career 1..4 { for pos 1..6 }` 双层遍历读的：

```js
for (var n = 1; 4 >= n; n++) {          // career
  for (var a = 1; 6 > a; a++) {         // pos
    var l = {}, h = this.gGdSkillPosCfg(n, a);
    l.pos = a; l.lev = 0; l.need_lev = 0; l.base_attr = h.base_attr; ...
```

存档键用 **`career:pos`**（`g.skills["1:3"] = 5`）。

配置：
- `guild_skill_data#1`（24 行）：`{career, pos, base_attr}` 每个技能位的基础属性
- `guild_skill_data#2`（240 行）：`{pos, lev, need_lev, loss}` 升级消耗（键 = `1000*pos + lev`）

## 2. 数值（`guild.ts` 顶部常量）

| 项 | 普通捐献（18031） | 高级捐献（18032） |
|---|---|---|
| 消耗 | 铜钱 20000 | 元宝 50 |
| 贡献 | +10 | +50 |
| 军团经验 | +20 | +100 |

- 每日上限 **5 次**（两种共用），跨天按 `donateDay` 自动重置
- 捐献给**该职业技能树的 `pos1`** 加一级（上限 10 级）
- 贡献写进 `role.contribution`（`R12011` 会带出去）+ 成员记录的 `value` / `daily_value`

## 3. 实测（`server/tools/donateTest.ts`）

```
① R18030 技能树: 4 个职业  reset_count=3
   career=1 技能位: pos1=Lv2 pos2=Lv0 pos3=Lv0 pos4=Lv0 pos5=Lv0 pos6=Lv0
② 18031 普通捐献(career=1): res=1
   推送 18022: {count:2}   推送 18024: {add_exp:20}
   推送 18010: 成员列表（value=30, daily_value=30, active_lev=1, fc=787617）
③ 18032 高级捐献(career=2): res=1
   推送 18022: {count:1}   推送 18024: {add_exp:100}
   推送 18010: 成员列表（value=80, daily_value=80, active_lev=2）
④ 捐献后技能树: career=1 pos1=Lv3、career=2 pos1=Lv1     ← 真的升级了
⑤ 军团: lev=1 exp=160
```

**处理器数 126 → 129**；写协议审计 **125 个、0 异常**。

## 4. 踩坑记录

### `JSON.stringify` 遇到 BigInt 会抛

成员列表里有 `role_id:int64`（JS 里是 BigInt），
`JSON.stringify(p.data)` 直接抛 `Do not know how to serialize a BigInt`。

```ts
const js = (v: unknown): string =>
  JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? String(x) : x));
```

## 5. 还没做

- **军团副本**（`18020` / `18040`~`18046`：`guild_dungeon_data` 65 关）
- **军团 BOSS**（`18021` / `18050`~`18057`：`guild_boss_data`）
- **军团宴会 / 命运**（`18035`/`18036`/`18037`：`guild_fete_data`）
- **军团招募**（`18026`/`18030` 的 `reset_count` 用途）
- **军团技能属性加成没进 `heroAttrs()`**（升了技能但战力不变）
