# 助战（help）协议规格 —— 守卫荆州 / 单骑救主 / 远征的"借将"

> 2026-10-05 新增。实现：`server/src/game/modules/help.ts`（协议 14020~14023）。
> 这个系统此前一直被认为"客户端没用到"，原因是**反查方式漏了 `snMsg`**（见下文）。

---

## 0. 协议总表

| 协议 | 客户端入口 | 说明 |
|---|---|---|
| `S14020 {type}` | `ETCtrl.sd14020`（@10754-10756，**`snMsg(14020, e)`**） | **助战列表**：`R14020 {type, select_list, friend_list, public_list, use_list}` |
| `S14021 {type,hero_id}` | `sd14021`（@10783） | **派遣**自己的武将进助战池 |
| `S14022 {type,role_id}` | `sd14022`（@10794） | **选择**某个玩家的助战武将（`rv14022`：失败弹 `msg`，成功把该 `role_id` 标 `isSel`） |
| `S14023 {type,role_id}` | `sd14023`（@10826） | **取消选择** |

### ⚠️ 为什么以前漏了它

客户端这两处都用**简写壳**发送：
```js
e.prototype.sd14020 = function(t) { var e = {}; e.type = t; this.snMsg(14020, e) }
```
而 `snMsg(n, data)` 是 `HeroCtrl/ETCtrl` 里的私有发送函数 ——
**只按 `NProtoNum.S14020` 反查会查不到任何发送点**，于是被误判成"客户端不用"。
（`tools/list_sends.js` / `tools/proto_gap_audit.js` 现在都会额外收 `snMsg\((\d+),`。
`aNetLit(14020, this.rv14020, this)`（@10539）是收包侧的注册写法。）

### `type` 取值（`EmbattleConst.embattleHelpType`）

| type | 玩法 | 客户端入口 |
|---|---|---|
| `singCamp` | 单骑救主 | `ETCtrl` 开面板时 `sd14020(singCamp)`（@7188） |
| `emdless` | **守卫荆州（试练塔）** | @10537 / @10546 / @10557 |
| `expedition` | 远征 | 同上 |

**三种玩法各自一份助战选择**（互不影响）。

---

## 1. 列表每行的字段（`R14020.*_list[]`）

```
role_id:int64  role_name:string  id:int32  base_id:int32  realm:uint8  career:uint8
name:string    lev:int16         stage:uint8  star:uint8  fc:uint32   skin_id:int8
wake_lev:uint8 pos:int8          dragon_vein_status:uint8  return_end_time:uint32
soul_id:uint32 card_id:int32
```
客户端 `rv14020`（@10757-10782）把四组映射成 `selLs / broLs / pubLs / useLs`，
其中 `isBack = return_end_time > now`（"该武将正在远征中，不可用"）。

---

## 2. 本服的取舍（★ 一定要跟玩家说明，否则会被当成 bug）

我们**没有好友 / 跨服 / 别的真人玩家**，所以：

| 列表 | 本服口径 |
|---|---|
| `friend_list` | **恒空**（客户端那一页显示"暂无好友"） |
| `select_list` / `public_list` | 用**玩家自己的武将**（**排除已上阵的**）填；一个都没"派遣"过时，退化成"战力最高的 6 个非上阵武将"，保证单人服也能选 |
| `use_list` | 当前选中的助战（每 `type` 一份，存在 `help` 模块存档 `{sel, dispatched}`） |
| `role_id` | 一律是玩家自己的 `rid`；`S14022/S14023` 传别的 role ⇒ `res=0`「本服没有跨服/好友助战」 |

`S14021`（派遣）会做两条校验：武将存在、**不在上阵位**；重复派遣去重。

---

## 3. ★ 助战武将真的进战斗了（2026-10-05 第二段）

改动三处（都是最小侵入）：

| 位置 | 改动 |
|---|---|
| `services/battle.ts: ourUnits(ctx, player, assist?)` | 把原来内联在阵型循环里的"造单位"抽成 `buildUnit(hero, slot)`，**阵型武将和助战武将共用同一个口径**；阵型循环之后再追加助战单位 |
| `services/battle.ts: makeBattleRecord({ assist })` | 新增 `assist?: { heroId?, pos? }` 透传给 `ourUnits` |
| `modules/dungeon.ts` | `S11031`（挑战）与 `S11033`（进入/增益界面）都读 `assist_role_id/assist_pos` → `endlessAssist()` 从 `help` 存档里取出选中的武将；`R11033.hero_list`（增益界面 6 格）也带上助战 |

追加规则：**不在阵型里**、站位优先用客户端的 `assist.pos`、被占了找空位、满 6 个则不追加。

### 实测（`tools/helpTest.ts` 第 ⑤ 节）

```
选中助战（曹操 id=4，未上阵）→ S11033: enter_id=1  hero_list=[1,4]      ← 增益界面 6 格含助战
                            → S11031: R14002 我方单位 id=[1,4]           ← 战报里含助战
不传 assist_role_id 的对照：R14002 我方单位 id=[1]                      ← 不会多出来 ✓
```

⚠️ `R11033` **没有 `res` 字段**（是 `{enter_id, buff_list, hero_list}`），
判断成功要看 `enter_id > 0`。

---

## 4. 自检

```
node server/tools/helpTest.ts ws://127.0.0.1:9001   →  25 通过 / 0 失败
  （列表填池 / 排除上阵 / 派遣 / 选别的玩家被拒 / 选择与取消 / type 互不影响 /
   ★ 选中的助战**真的出现在 R11033 的 6 格与 R14002 战报的我方单位里**，不选时不会多出来）
```
