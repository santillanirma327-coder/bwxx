# 《霸王雄心》1.01.92 客户端进场自动请求链路 — 服务端实现规格

> 逆向目标：`apk_src/assets/game/js/main.min_e2686cb9.js`（Egret H5，5.7MB minified）。
> 协议字段取自 `protocol/send.json`、`protocol/recv.json`、`protocol/cmds.json`（由 `tools/extract_protocol.js` 从同一份 bundle 导出）。
> 所有行号/偏移均为该 bundle 内的字节偏移，可直接 `ReadAllText` + `Substring` 复核。

## 0. 一句话结论

- 登录链路之后，客户端把状态机切到 `EStateGroup.main`，`enterMain()` **按数组顺序依次**调用 `GlobalConst.REQ_DATA_CTRL_GROUP` 中 **61 个控制器**的 `reqDataBeforeEnter()`。
- 这 61 个控制器实际发出 **114 个不同的 S 协议**（部分带多组参数，例如 S12100 一次发 12 种商店类型、S15001 一次发 14 个榜单类型，实际报文数约 150+ 条）。
- **`S12066`（RoleCtrl）是整个进场链路的闸门**：服务端必须回 `R12011`；不回则 `RoleCtrl.roleData` 为空，绝大多数“等级门控”系统只会挂 `update_role_data` 监听而**永不发请求**。
- 另有 2 个协议只在**断线重连后**补拉（`FINISH_AUTO_DATA_CTRL_GROUP`）：`S11201`(引导)、`S14105`(快速战斗结算)。

### 进场时序（服务端需要保证的顺序）

```
TCP/WS 连接
  C -> S 10012                       （平台/设备信息、cli_ver、pf…）
  S -> C 10012 { now, open_time }
  C -> S 10000                       （登录账号，取角色列表）
  S -> C 10000 { code, msg, roles[], version }
       ├─ 无角色：C -> S 10004  →  S -> C 10004 { code,id,msg,name,pf,zone_id,sex,lev,vip_lev,gold,time }
  C -> S 10006                       （进入游戏）
  S -> C 10006 { code, msg, timestamp, world_lev }
       客户端: recvEnterGame -> StateMgr.setState(EStateGroup.main) -> enterMain()
         enterMain():
           for ctrl of GlobalConst.REQ_DATA_CTRL_GROUP:  ctrl.reqDataBeforeEnter()   // ← 本文件的主角
  C -> S 12066   ★ 闸门：必须先回 R12011(完整角色数据)
  C -> S 14101 / 14120 / 17000 / 20000 / 14012 / ... （其余进场请求，见第 2 节）
  C -> S 10010 每 2 秒心跳  →  S -> C 10010 { now }
```

### 关键代码证据（原文片段）

`enterMain()`（偏移 4635273，line 134）：
```js
t.prototype.enterMain=function(){ViewMgr.gInst().showView(ViewConst.mainUpUi),...;
for(var t=0;t<GlobalConst.REQ_DATA_CTRL_GROUP.length;t++){var e=GlobalConst.REQ_DATA_CTRL_GROUP[t];e&&e.gInst().reqDataBeforeEnter()}}
```
`recvEnterGame`（偏移 958637，line 30）—— 进入主状态的唯一入口：
```js
recvEnterGame=function(t){var e=t.netData;return e.code!=NNetConst.errorCode.success?void ViewMgr.gInst().showTips(e.msg)
:(NetMgr.gInst().setTime(e.timestamp),StateMgr.gInst().setState(EStateGroup.main),ScsmCtrl.gInst().backScsmData(null,null),void this.reqGg())}
```
`CtrlBase` 生命周期空实现（偏移 24924，line 1）—— 各控制器按需覆写：
```js
t.prototype.regNetLit=function(){},t.prototype.cleNetLit=function(){},t.prototype.reqDataBeforeEnter=function(){},t.prototype.clearCtrlState=function(){},
t.prototype.startAutoConnect=function(){},t.prototype.finishAutoConnect=function(){}
```
网络发送（`NetMgr.sendMsg`，偏移 4431322，line 128）—— 未连接或协议表无此号时**静默丢弃**：
```js
sendMsg=function(t,e){var i=this.isSocketConnect();if(i&&GProtoSendMsg&&GProtoSendMsg[t]){...writeUnsignedInt(len+2);writeUnsignedShort(t);writeBytes(body)...}}
```
等级门控 + 延迟补拉 的通用写法（以 AcvCtrl 为例，偏移见 `reqDataBeforeEnter`）：
```js
reqDataBeforeEnter=function(){var t=RoleCtrl.gInst().getRoleInfo();if(t){if(!(t.lev>=GlobalConst.EFunOpenLevel.dailyTask))
return void RoleCtrl.gInst().getCurlModel().addEventListener(GlobalConst.update_role_attribute,this.upRoleAttr,this);this.sendMsg()}
else RoleCtrl.gInst().getCurlModel().addEventListener(GlobalConst.update_role_data,this.upRoleDt,this)}
```

## 控制器注册清单

`GlobalConst` 中与控制器生命周期相关的 5 个数组（偏移 3291253–3301308，line 103）：

| 数组 | 元素数 | 触发时机 | 调用方法 |
|---|---|---|---|
| `REGISTER_CTRL_GROUP` | 76 | 连接建立后 `LoginCtrl.registerAllNetLinstener()` | `ctrl.regNetLit()`（注册 R 监听） |
| `REQ_DATA_CTRL_GROUP` | 61 | `enterMain()`（R10006 之后） | `ctrl.reqDataBeforeEnter()`（**进场主动拉数据**） |
| `START_AUTO_DATA_CTRL_GROUP` | 1 | 断线重连前 `handleBeforeReconnect()` | `ctrl.startAutoConnect()` |
| `FINISH_AUTO_DATA_CTRL_GROUP` | 9 | 断线重连后 `handleAfterReconnect()` | `ctrl.finishAutoConnect()` |
| `CLEAR_DATA_CTRL_GROUP` | 71 | `leaveMain()`（返回登录） | `ctrl.clearCtrlState()` |

```js
// 偏移 953667 / 4635593
e.prototype.registerAllNetLinstener=function(){for(var t=0;t<GlobalConst.REGISTER_CTRL_GROUP.length;t++){var e=GlobalConst.REGISTER_CTRL_GROUP[t];e&&e.gInst().regNetLit()}}
for(var t=0;t<GlobalConst.REQ_DATA_CTRL_GROUP.length;t++){var e=GlobalConst.REQ_DATA_CTRL_GROUP[t];e&&e.gInst().reqDataBeforeEnter()}
```

### 框架级 R 监听（不在 `REGISTER_CTRL_GROUP` 里，勿遗漏）

`NetMgr` 构造函数里额外注册了 2 个 R（偏移 4429661，line 128），它们不属于任何控制器：

| R | handler | 原文 |
|---|---|---|
| R10010 | `NetMgr.recvHeartBack` | `recvHeartBack=function(t){var e=t.netData;this.m_checkCloseTick=egret.getTimer(),"10010"==t.type&&e&&e.now&&this.setTime(e.now)}` |
| R10012 | `NetMgr.on10012` | `on10012=function(t){var e=t.netData;this.open_time=e.open_time}` |

即：**心跳回包 R10010 与开服时间 R10012 是客户端框架层的刚需**，不回 R10010 会让客户端认为连接已断（`checkRecvStream` 超时判离线）。

### `REGISTER_CTRL_GROUP` 全量（idx = 注册顺序 = regNetLit 调用顺序）

| # | 类名 | 系统（中文） | 在 REQ 组 | 该控制器进场即发的 S |
|---|---|---|---|---|
| 0 | `LoginCtrl` | 登录/选服 | — | — |
| 1 | `GlobalCtrl` | 全局公共(常量/特效) | — | — |
| 2 | `BackpackCtrl` | 背包 | ✅ | S17000 |
| 3 | `ShopCtrl` | 商店/集市 | ✅ | S12100 S12110 |
| 4 | `EmailCtrl` | 邮件 | ✅ | S16000 |
| 5 | `FriendCtrl` | 好友 | ✅ | S11801 S11811 |
| 6 | `FightCtrl` | 战斗(帧同步) | — | — |
| 7 | `RoleCtrl` | 角色 | ✅ | S12066 |
| 8 | `ChatCtrl` | 聊天 | ✅ | — |
| 9 | `HeroCtrl` | 武将 | ✅ | S20000 S20063 S20901 S20902 |
| 10 | `GuildCtrl` | 军团 | ✅ | S18000 S18025 S18030 S18035 S18040 S18052 |
| 11 | `CombCtrl` | 合成(装备/锦囊/玉石) | — | — |
| 12 | `HangupCtrl` | 挂机闯关(主线) | ✅ | S14101 S14120 |
| 13 | `DailyDungeonCtrl` | 日常副本(阵营本/跑男/法宝/幻境) | ✅ | S11004 S11021 |
| 14 | `EmbattleCtrl` | 布阵 | ✅ | S14012 |
| 15 | `TravelCtrl` | 游历派遣 | ✅ | S30201 |
| 16 | `ETCtrl` | 远征(无尽试炼 ET) | ✅ | S11030 S14020 |
| 17 | `MarketCtrl` | 交易行 | — | — |
| 18 | `HeroFuseCtrl` | 武将转化/融合 | — | — |
| 19 | `WelfareCtrl` | 福利(签到/月卡/基金) | ✅ | S30101 S30105 S30108 S30112 S30116 S30118 S31001 S31006 |
| 20 | `GnrlCtrl` | 将军府·招贤纳士 | — | — |
| 21 | `RechargeCtrl` | 充值 | ✅ | S12301 S12390 S12406 S19328 |
| 22 | `RecruitCtrl` | 招募 | ✅ | S30401 |
| 23 | `AcvCtrl` | 活动/战令 | ✅ | S12501 S19121 S19122 S30501 |
| 24 | `MzCtrl` | 秘境(maze) | ✅ | S20201 S20220 S20230 |
| 25 | `ChangePowerCtrl` | 战力变化提示 | — | — |
| 26 | `TaxLyCtrl` | 赋税征收 | ✅ | S30701 |
| 27 | `CGCtrl` | CG 系统(30110/30111) | ✅ | S30110 |
| 28 | `RankCtrl` | 排行榜 | ✅ | S15001 |
| 29 | `VipCtrl` | VIP | ✅ | S12401 |
| 30 | `ArenaCtrl` | 竞技场 | ✅ | S14201 |
| 31 | `SeTgtCtrl` | 赛季目标 | ✅ | S30901 |
| 32 | `SevenLoginCtrl` | 七日登录 | ✅ | S30801 |
| 33 | `XunBCtrl` | 寻宝 | ✅ | S30601 |
| 34 | `DesenoActivityCtrl` | 限时活动(Deseno) | ✅ | S19002 S19011 S19101 S19305 S19329 S20305 S30607 S30611 S31501 |
| 35 | `GuideCtrl` | 新手引导 | ✅ | — |
| 36 | `SettingCtrl` | 设置 | ✅ | S11101 |
| 37 | `CityCtrl` | 主城 | — | — |
| 38 | `SurveyCtrl` | 问卷 | ✅ | S11141 |
| 39 | `GldWrCtrl` | 军团战 | ✅ | S18125 S18126 S18131 S18134 |
| 40 | `FundsCtrl` | 基金 | ✅ | S12303 |
| 41 | `MxActCtrl` | 新手活动(MxAct) | ✅ | S31101 |
| 42 | `WarlordsCtrl` | 群雄逐鹿 | ✅ | S14241 S14246 |
| 43 | `GldBsCtrl` | 军团BOSS | ✅ | S31201 |
| 44 | `SwingGiftCtrl` | 摇奖送礼 | ✅ | S19221 |
| 45 | `ScsmCtrl` | SDK/统计(SCSM) | — | — |
| 46 | `MidAutumnActivityCtrl` | 中秋活动 | — | — |
| 47 | `AdvCtrl` | 皇陵探险 | ✅ | S11060 |
| 48 | `PropitiousActivityCtrl` | 祈福活动 | ✅ | — |
| 49 | `WarlordsKfCtrl` | 跨服群雄逐鹿 | ✅ | S14271 S14273 |
| 50 | `CFightCtrl` | 跨服战 | — | — |
| 51 | `GACtrl` | 神兽(神器/战马) | ✅ | S31301 S31302 S31401 |
| 52 | `GzlCtrl` | 战令 | — | — |
| 53 | `ComEmbattleCtrl` | 通用布阵(多队伍) | — | — |
| 54 | `KfLolCtrl` | 跨服段位赛 | ✅ | S14301 S14326 |
| 55 | `VdoCtrl` | 视频/录像 | ✅ | S14046 |
| 56 | `SongliGifCtrl` | 送礼 | ✅ | S20301 S20401 S31601 |
| 57 | `SwdCtrl` | 跨服夺宝竞技(Swd) | ✅ | S14211 |
| 58 | `ActBsCtrl` | 活动BOSS | ✅ | — |
| 59 | `YsEctCtrl` | 异兽活动 | ✅ | S20101 S20110 |
| 60 | `ChatHBCtrl` | 聊天红包 | ✅ | S31701 |
| 61 | `DzrCtrl` | 演武场(Dzr) | ✅ | S31801 |
| 62 | `DiceCtrl` | 骰子/大富翁 | ✅ | S20501 |
| 63 | `DgnCtrl` | 地宫(Dgn) | ✅ | S12601 |
| 64 | `ElrCtrl` | 幻境探索(Elr) | ✅ | S20601 S20612 |
| 65 | `BackRwdCtrl` | 回归奖励 | — | — |
| 66 | `BnqdCtrl` | 节庆活动(Bnqd) | ✅ | S19360 |
| 67 | `TacticsCtrl` | 阵法 | ✅ | S12701 S12708 S12710 |
| 68 | `SiegeCtrl` | 攻城战 | ✅ | S19410 S31881 S31882 S31901 |
| 69 | `HAtticCtrl` | 阁楼·星天赋 | ✅ | S12801 |
| 70 | `SbCtrl` | 神兵(Sb) | ✅ | S20800 |
| 71 | `RgManCtrl` | 过关斩将(跑男) | ✅ | S11301 S11311 |
| 72 | `CombSerCtrl` | 合成助力(CombSer) | ✅ | S19501 S19510 S19515 |
| 73 | `SymbolCtrl` | 兵符(Symbol) | ✅ | S11150 S20920 |
| 74 | `BFaCtrl` | 兵法 | ✅ | S21101 |
| 75 | `YsyjCtrl` | 印记研究(Ysyj) | ✅ | S11330 |

（`LoginCtrl`/`GlobalCtrl`/`FightCtrl`/`CombCtrl`/`MarketCtrl`/`HeroFuseCtrl`/`GnrlCtrl`/`ChangePowerCtrl`/`CityCtrl`/`ScsmCtrl`/`MidAutumnActivityCtrl`/`CFightCtrl`/`GzlCtrl`/`ComEmbattleCtrl`/`BackRwdCtrl` **不在 REQ 组**：它们没有进场主动拉取，只被动收包或由 UI 事件触发。）

### 其余三个数组

| 数组 | 有序内容 |
|---|---|
| `START_AUTO_DATA_CTRL_GROUP` | 0=HangupCtrl |
| `FINISH_AUTO_DATA_CTRL_GROUP` | 0=HangupCtrl, 1=GuideCtrl, 2=GldWrCtrl, 3=CGCtrl, 4=DesenoActivityCtrl, 5=WelfareCtrl, 6=MzCtrl, 7=SymbolCtrl, 8=YsyjCtrl |
| `CLEAR_DATA_CTRL_GROUP` | 71 项（索引 0..70，顺序见 bundle 偏移 3296309 起） |

### `REQ_DATA_CTRL_GROUP` 的精确调用顺序（= 服务端看到的进场请求顺序）

| 序 | 控制器 | 系统 | 立即发出的 S（reqDataBeforeEnter/sendMsg 同步路径，×N = 同号不同参数） | 等级门控延后发（监听 update_role_data / update_role_attribute 后补发） |
|---|---|---|---|---|
| 0 | `BackpackCtrl` | 背包 | S17000 | — |
| 1 | `ShopCtrl` | 商店/集市 | S12100 S12110 | — |
| 2 | `EmailCtrl` | 邮件 | S16000 | — |
| 3 | `FriendCtrl` | 好友 | S11801 S11811 | — |
| 4 | `HeroCtrl` | 武将 | S20000 S20063 S20901 S20902 | — |
| 5 | `GuildCtrl` | 军团 | S18000 S18025 S18030 S18035 S18040 S18052 | — |
| 6 | `HangupCtrl` | 挂机闯关(主线) | S14101 S14120 | — |
| 7 | `TravelCtrl` | 游历派遣 | S30201 | S30201 |
| 8 | `WelfareCtrl` | 福利(签到/月卡/基金) | S30101 S30105 S30108 S30112 S30118 S30116 S31001 S31006 | S30101 S30105 S30108 S30112 S30118 S30116 S31001 |
| 9 | `RechargeCtrl` | 充值 | S12406 S12301 S12390 S19328 | — |
| 10 | `EmbattleCtrl` | 布阵 | S14012 | — |
| 11 | `RecruitCtrl` | 招募 | S30401 | — |
| 12 | `AcvCtrl` | 活动/战令 | S12501 S30501 S19121 S19122 | — |
| 13 | `MzCtrl` | 秘境(maze) | S20201 S20220 S20230 | — |
| 14 | `TaxLyCtrl` | 赋税征收 | S30701 | — |
| 15 | `CGCtrl` | CG 系统(30110/30111) | S30110 | — |
| 16 | `RankCtrl` | 排行榜 | S15001 | — |
| 17 | `VipCtrl` | VIP | S12401 | S12401 |
| 18 | `ArenaCtrl` | 竞技场 | S14201 | — |
| 19 | `SeTgtCtrl` | 赛季目标 | S30901 | — |
| 20 | `SevenLoginCtrl` | 七日登录 | S30801 | — |
| 21 | `DailyDungeonCtrl` | 日常副本(阵营本/跑男/法宝/幻境) | S11004 S11021 | S11004 |
| 22 | `ETCtrl` | 远征(无尽试炼 ET) | S11030 S14020 | — |
| 23 | `DesenoActivityCtrl` | 限时活动(Deseno) | S19011 S19002 S19101 S31501 S20305 S30607 S30611 S19305 S19329 | — |
| 24 | `XunBCtrl` | 寻宝 | S30601 | — |
| 25 | `GuideCtrl` | 新手引导 | —（空实现） | — |
| 26 | `SurveyCtrl` | 问卷 | S11141 | — |
| 27 | `SettingCtrl` | 设置 | S11101 | — |
| 28 | `FundsCtrl` | 基金 | S12303 | — |
| 29 | `GldWrCtrl` | 军团战 | S18125 S18126 S18131 S18134 | — |
| 30 | `MxActCtrl` | 新手活动(MxAct) | S31101 | — |
| 31 | `RoleCtrl` | 角色 | S12066 | — |
| 32 | `GldBsCtrl` | 军团BOSS | S31201 | — |
| 33 | `WarlordsCtrl` | 群雄逐鹿 | S14241 S14246 | — |
| 34 | `SwingGiftCtrl` | 摇奖送礼 | S19221 | — |
| 35 | `ChatCtrl` | 聊天 | —（空实现） | — |
| 36 | `AdvCtrl` | 皇陵探险 | S11060 | S11060 |
| 37 | `PropitiousActivityCtrl` | 祈福活动 | —（空实现） | — |
| 38 | `WarlordsKfCtrl` | 跨服群雄逐鹿 | S14271 S14273 | — |
| 39 | `GACtrl` | 神兽(神器/战马) | S31301 S31302 S31401 | — |
| 40 | `KfLolCtrl` | 跨服段位赛 | S14326 S14301 | S14301 |
| 41 | `VdoCtrl` | 视频/录像 | S14046 | — |
| 42 | `SongliGifCtrl` | 送礼 | S31601 S20301 S20401 | — |
| 43 | `SwdCtrl` | 跨服夺宝竞技(Swd) | S14211 | — |
| 44 | `ActBsCtrl` | 活动BOSS | —（空实现） | — |
| 45 | `YsEctCtrl` | 异兽活动 | S20101 S20110 | — |
| 46 | `ChatHBCtrl` | 聊天红包 | S31701 | S31701 |
| 47 | `DzrCtrl` | 演武场(Dzr) | S31801 | S31801 |
| 48 | `DiceCtrl` | 骰子/大富翁 | S20501 | S20501 |
| 49 | `DgnCtrl` | 地宫(Dgn) | S12601 | — |
| 50 | `ElrCtrl` | 幻境探索(Elr) | S20601 S20612 | — |
| 51 | `BnqdCtrl` | 节庆活动(Bnqd) | S19360 | — |
| 52 | `TacticsCtrl` | 阵法 | S12701 S12708 S12710 | — |
| 53 | `SiegeCtrl` | 攻城战 | S31901 S31881 S31882 S19410 | — |
| 54 | `HAtticCtrl` | 阁楼·星天赋 | S12801 | — |
| 55 | `SbCtrl` | 神兵(Sb) | S20800 | — |
| 56 | `RgManCtrl` | 过关斩将(跑男) | S11301 S11311 | — |
| 57 | `CombSerCtrl` | 合成助力(CombSer) | S19515 S19501 S19510 | — |
| 58 | `SymbolCtrl` | 兵符(Symbol) | S11150 S20920 | — |
| 59 | `BFaCtrl` | 兵法 | S21101 | — |
| 60 | `YsyjCtrl` | 印记研究(Ysyj) | S11330 | — |

`ChatCtrl` / `PropitiousActivityCtrl` / `ActBsCtrl` 三者在 REQ 组内但 `reqDataBeforeEnter` 为**空实现**（数据完全靠服务端推送）：
```js
ChatCtrl:            .prototype.reqDataBeforeEnter=function(){}
PropitiousActivityCtrl: .prototype.reqDataBeforeEnter=function(){}
ActBsCtrl:           .prototype.reqDataBeforeEnter=function(){}
```

## 进场自动请求协议表

说明：

- “请求字段”= `send.json` 的编码结构；“客户端赋值”= 反编译出的实际取值（`XxxConst.xxx` 为客户端枚举名，需按同值语义实现，建议服务端直接按 S 号 + 枚举 int 值处理）。
- “应回协议号”绝大多数与 S 同号；`S12066` 是唯一例外（回 `R12011`，见备注）。
- “不回包后果”：`NetMgr` 只按 R 号派发事件，**不回 = 该 handler 不执行**，客户端数据保持初始值（空数组 / 0）。除少数闸门协议外**不会崩、不会卡帧**，只是对应界面空。

| 协议号 | 常量 | 控制器 / 系统 | 请求字段 | 客户端赋值 | 应回 | 响应字段（recv.json） | 失败校验 | 不回包后果 |
|---|---|---|---|---|---|---|---|---|
| **S17000** | `S17000` | BackpackCtrl<br>背包 | storagetype:int8 | storagetype=BackpackConst.storageTypeGroup.backpack ; storagetype=BackpackConst.storageTypeGroup.godAnimal | R17000<br>handler=`scmd17000` | storagetype:int8, volume:int16, items:array[id:int32,old_id:int32,pos:int16,base_id:int32,bind:int8,quantity:int32,lev:int16,color:int8,exattr:array] | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S12100** | `S12100` | ShopCtrl<br>商店/集市 | type:int16 | type=ShopConst.shopType.Normal ; type=ShopConst.shopType.Expedition ; type=ShopConst.shopType.Arena ; type=ShopConst.shopType.Guild ; type=ShopConst.shopType.Warlords ; type=ShopConst.shopType.KfLol ; type=ShopConst.shopType.fashion ; type=ShopConst.shopType.swd ; type=ShopConst.shopType.dzr ; type=ShopConst.shopType.Disabled ; type=ShopConst.shopType.siege ; type=ShopConst.shopType.symbolshop | R12100<br>handler=`on12100` | type:int16, goods:array[id:int32,today_buy_count:int32,today_buy_count_max:int32,total_buy_count:int32,total_buy_count_max:int32,week_buy_count:int32,week_buy_count_max:int32,check_cond:int8] | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S12110** | `S12110` | ShopCtrl<br>商店/集市 | type:int8 | type=ShopConst.refreshShopType.Hero ; type=ShopConst.refreshShopType.Treasure ; type=ShopConst.refreshShopType.Spirit ; type=ShopConst.refreshShopType.Weapon ; type=ShopConst.refreshShopType.Kit | R12110<br>handler=`on12110` | type:int8, list:array[pos:int16,base_id:int32,bind:int8,num:int32,lable:string,price:int32,discount:int8,is_buy:int16], refresh_count_left:int16, total_refresh:int16, free__count_left:int16, total_free_refresh:int16, free_refresh_time:int16 | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S16000** | `S16000` | EmailCtrl<br>邮件 | (无参包) | (空包) | R16000<br>handler=`scmd16000` | sign:int8, mails:array[id:int64,send_time:int32,from_rid:int64,from_name:string,to_rid:int64,to_name:string,status:int8,subject:string,content:string,assets:array,items:array,attach_status:int8,is_special:int8,mailtype:int8] | 仅 `if(netData)` 合并数据，无失败校验 | 不回则邮件列表为空。 |
| **S11801** | `S11801` | FriendCtrl<br>好友 | (无参包) | (空包) | R11801<br>handler=`scmd11801Handler` | list:array[id:int64,platform:string,zone_id:uint32,type:uint8,intimacy:uint32,name:string,online:uint8,sex:uint8,classes:uint8,lev:uint16,fc:uint32,total_fc:uint32,face:uint32,glamor:uint32,signature:string,city:string,online_time:uint32,guild:string … | 仅 `if(netData)` 合并数据，无失败校验 | 不回则好友列表为空。 |
| **S11811** | `S11811` | FriendCtrl<br>好友 | (无参包) | (空包) | R11811<br>handler=`scmd11811Handler` | friend_request:array[id:int64,platform:string,zone_id:uint32,name:string,sex:uint8,classes:uint8,lev:uint16,fc:uint32,total_fc:uint32,face:uint32,tx_figure:uint32,online:uint8,online_time:uint32,guild:string,looks:array] | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S12066** | `S12066` | RoleCtrl<br>角色 | (无参包) | (空包) | R12011<br>handler=`on12011（推断）` | rid:int64, name:string, zone_aid:int32, zone_id:int32, reg_pf:string, career:int8, realm:int8, lev:int16, sex:int8, map_id:int64, map_base_id:int32, xpos:int32, ypos:int32, gold:uint32, gold_bind:uint32, coin:uint32, coin_bind:uint32, charge:uint32,  … | on12011 无 res/code 校验，直接 RoleInfo.update() | **关键**：不回则 roleData 为空，几乎所有等级门控系统的 reqDataBeforeEnter 都只挂 update_role_data 监听而不发请求 → 进主城后大面积系统空转。 |
| **S20000** | `S20000` | HeroCtrl<br>武将 | (无参包) | (空包) | R20000<br>handler=`on20000` | list:array[id:int32,base_id:int32,realm:uint8,career:uint8,name:string,lev:int16,stage:uint8,star:uint8,fc:uint32,field_list:array,lock_status:uint8,replace_status:uint8,arena_status:uint8,attr_list:array,eqm_list:array,weapon_list:array,jinnang_list … | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S20063** | `S20063` | HeroCtrl<br>武将 | (无参包) | (空包) | R20063<br>handler=`rv20063` | horse_book_list:array[handbood_id:int16,horse_id:int32,horse_id2:int32,status:int8] | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S20901** | `S20901` | HeroCtrl<br>武将 | (无参包) | (空包) | R20901<br>handler=`rv20901` | rune_list:array[base_id:int32,hero_id:int32] | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S20902** | `S20902` | HeroCtrl<br>武将 | (无参包) | (空包) | R20902<br>handler=`rv20902` | book_list:array[base_id:int32] | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S18000** | `S18000` | GuildCtrl<br>军团 | (无参包) | (空包) | R18000<br>handler=`sd18000Hdr` | guild_id:int64, name:string, lev:uint8, exp:uint16, board:string, leader_name:string, leader_id:int64, leader_lev:uint16, mem_num:uint16, max_mem_num:uint16, create_time:uint32, post:uint8, join_type:uint8, join_lev:uint8, fc:uint32, flag_id:uint8, b … | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S18025** | `S18025` | GuildCtrl<br>军团 | (无参包) | (空包) | R18025<br>handler=`sd18025Hdr` | lev:uint16, exp:uint16, events:array[type:uint8,count:uint8], daily_exp:uint16, week_exp:uint16 | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S18030** | `S18030` | GuildCtrl<br>军团 | (无参包) | (空包) | R18030<br>handler=`sd18030Hdr` | list:array[career:uint8,pos_lev_list:array], reset_count:uint16 | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S18035** | `S18035` | GuildCtrl<br>军团 | (无参包) | (空包) | R18035<br>handler=`sd18035Hdr` | fate_type:uint8, fate_num:uint16, raward_list:array[num:uint32] | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S18040** | `S18040` | GuildCtrl<br>军团 | (无参包) | (空包) | R18040<br>handler=`sd18040Hdr` | count:uint8, max_count:uint8, vip_count:uint8, max_vip_count:uint8, is_final_reward:uint8, my_list:array[pos:uint8,base_id:uint32,be_count:uint8,max_count:uint8,reward_count:uint8], list:array[id:int64,name:string,pos:uint8,base_id:uint32,be_count:ui … | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S18052** | `S18052` | GuildCtrl<br>军团 | (无参包) | (空包) | R18052<br>handler=`sd18052Hdr` | fight_count:uint8, buy_count:uint8, max_count:uint8, next_mass_time:uint32, gw_count:uint8, gw_end_time:uint32, max_hurt:int64 | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S14101** | `S14101` | HangupCtrl<br>挂机闯关(主线) | (无参包) | (空包) | R14101<br>handler=`recvHangupBaseInfo` | cur_id:int16, reward_ids:array[id:int16], last_time:int32, max_minute:int16, left_free_count:int8, left_buy_count:int8, is_active:int8, next_cost:uint16, chapter_ids:array[chapter_id:int16], need_to_active:int16, pass_all:int8, is_activity_open:uint8 … | 仅 `if(netData)` 合并数据，无失败校验 | 不回则 m_stageBaseInfo 为空，挂机主界面拿不到关卡/收益数据，主线推关无法正常显示（属必需）。 |
| **S14120** | `S14120` | HangupCtrl<br>挂机闯关(主线) | (无参包) | (空包) | R14120<br>handler=`rv14120` | end_time:int32, task_list:array[id:int32,name:string,progress:int32,max_progress:int32,status:uint8,award:array,show_type:int8,show_res:int32,show_title:int32,show_name:string,tips:string] | 仅 `if(netData)` 合并数据，无失败校验 | 不回则挂机成长任务列表为空，仅 UI 空列表，不崩。 |
| **S11004** | `S11004` | DailyDungeonCtrl<br>日常副本(阵营本/跑男/法宝/幻境) | type:int16 | type=2 ; type=5 ; type=3 ; type=6 ; type=4 ; type=7 | R11004<br>handler=`on11004` | type:int16, dungeon_list:array[dungeon_id:int32], his_list:array[dungeon_id:int32,count:int16,first_time:int32,is_pass_award:int8], enter_count:int16, buy_count:int16, total_buy_count:int16, today_pass:int16, pass_limit:int8 | 仅 `if(netData)` 合并数据，无失败校验 | 不回则对应副本入口列表为空，仅该入口不可点。 |
| **S11021** | `S11021` | DailyDungeonCtrl<br>日常副本(阵营本/跑男/法宝/幻境) | (无参包) | (空包) | R11021<br>handler=`rv11021` | dungeon_list:array[type:int16,enter_count:int16,buy_count:int16,pass:int16,is_open:int8,pass_limit:int8] | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S14012** | `S14012` | EmbattleCtrl<br>布阵 | type:uint8, sign:uint8 | type=EmbattleConst.embattleType.base, sign=EmbattleConst.embattleSecType.hangup | R14012<br>handler=`scmd14012Handler` | type:uint8, sign:uint8, pos_list:array[pos:int8,id:int32], assist_list:array[role_id:int64,role_name:string,id:int32,base_id:int32,realm:uint8,career:uint8,name:string,lev:int16,stage:uint8,star:uint8,fc:uint32,skin_id:int8,wake_lev:uint8,pos:int8,dr … | 仅 `if(netData)` 合并数据，无失败校验 | 不回则布阵数据为空，出战阵容为空，进战斗无队伍。 |
| **S30201** | `S30201` | TravelCtrl<br>游历派遣 | (无参包) | (空包) | R30201<br>handler=`on30201` | event_list:array[id:uint32,base_id:uint32,cond_list:array,item_list:array,finish_time:int32], exe_id_list:array[id:uint32], left_ref_times:int8, is_activity_open:uint8 | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S11030** | `S11030` | ETCtrl<br>远征(无尽试炼 ET) | sign:int8 | sign=1 | R11030<br>handler=`rv11030` | sign:int8, max_id:int32, start_id:int32, status:int8, today_max_count:int16, first_award_ids:array[id:int32], today_pass_ids:array[id:int32] | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S14020** | `S14020` | ETCtrl<br>远征(无尽试炼 ET) | type:uint8 | type=t.emdless ; type=t.expedition ; type=t.singCamp | R14020<br>handler=`rv14020` | type:uint8, select_list:array[role_id:int64,role_name:string,id:int32,base_id:int32,realm:uint8,career:uint8,name:string,lev:int16,stage:uint8,star:uint8,fc:uint32,skin_id:int8,wake_lev:uint8,pos:int8,dragon_vein_status:uint8,return_end_time:uint32,s … | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S30101** | `S30101` | WelfareCtrl<br>福利(签到/月卡/基金) | (无参包) | (空包) | R30101<br>handler=`on30101` | cont_cycle:uint16, cont_days:int8, is_cont_award:int8, is_sign:int8, acc_cycle:uint16, acc_days:int8, charge_time:int32, is_crg_award:int8 | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S30105** | `S30105` | WelfareCtrl<br>福利(签到/月卡/基金) | (无参包) | (空包) | R30105<br>handler=`on30105` | card_list:array[card_id:uint32,buy_times:int32,expire:int32,is_award:int8,charge:uint32] | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S30108** | `S30108` | WelfareCtrl<br>福利(签到/月卡/基金) | (无参包) | (空包) | R30108<br>handler=`on30108` | is_reward:int8, week_cycle:int32, month_cycle:int32, week_rtime:int32, month_rtime:int32, gift_list:array[id:uint32,buy_times:uint16], day_cycle:int32, day_package_id:int32, day_pkg_price:int32, day_pkg_old_price:int32, advance_cycle:int32, advance_rtime:int32 | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S30112** | `S30112` | WelfareCtrl<br>福利(签到/月卡/基金) | (无参包) | (空包) | R30112<br>handler=`on30112` | grade:uint16, fund_list:array[fund_id:uint32,is_reach:uint8,is_reward:uint8] | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S30116** | `S30116` | WelfareCtrl<br>福利(签到/月卡/基金) | (无参包) | (空包) | R30116<br>handler=`on30116` | gift_list:array[id:uint32,buy_times:uint16], is_test:int8, end_time:int32 | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S30118** | `S30118` | WelfareCtrl<br>福利(签到/月卡/基金) | (无参包) | (空包) | R30118<br>handler=`on30118` | gift_list:array[id:uint32,buy_times:uint16] | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S31001** | `S31001` | WelfareCtrl<br>福利(签到/月卡/基金) | (无参包) | (空包) | R31001<br>handler=`on31001` | privilege_list:array[gift_id:int32,expire_date:int32] | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S31006** | `S31006` | WelfareCtrl<br>福利(签到/月卡/基金) | type:int8 | type=1 | R31006<br>handler=`recv31006` | type:int8, res:int8, msg:string, status:int8 | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S12301** | `S12301` | RechargeCtrl<br>充值 | (无参包) | (空包) | R12301<br>handler=`on12301` | reward_his:array[reward_id:int32], is_reward_dfc:int8, six_time:int32, hundred_time:int32 | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S12390** | `S12390` | RechargeCtrl<br>充值 | (无参包) | (空包) | R12390<br>handler=`rv12390` | stat_list:array[type:int16,today_num:int32,max:int32] | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S12406** | `S12406` | RechargeCtrl<br>充值 | (无参包) | (空包) | R12406<br>handler=`recvRechargeGiftStatus` | reward_list:array[id:int16] | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S19328** | `S19328` | RechargeCtrl<br>充值 | (无参包) | (空包) | R19328<br>handler=`rv19328` | stutas:int8, end_time:int32, show_list:array[gift_id:int32,gift_name:string,buy_num:int16,limit_num:int16,worth:int16,cost:int16,items:array] | `res==errorCode.fail` → `GlobalCtrl.showErrorMsg(msg)`，直接 return（不弹 Tips 框） | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S30401** | `S30401` | RecruitCtrl<br>招募 | (无参包) | (空包) | R30401<br>handler=`recvRecruitInfo` | free_war:uint8, free_famous:uint8, next_war_time:int32, next_famous_time:int32, war_item_count:int32, famous_item_count:int32, flag:int8, init_left_times:int8 | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S12501** | `S12501` | AcvCtrl<br>活动/战令 | (无参包) | (空包) | R12501<br>handler=`scmd12501` | achieve_list:array[id:int32,progress:int32,status:uint8] | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S19121** | `S19121` | AcvCtrl<br>活动/战令 | (无参包) | (空包) | R19121<br>handler=`scmd19121` | id:int32, start_time:uint32, end_time:uint32, status:int8, lev:uint16, exp:uint16, is_adv:int8, is_reward_week:int8, week_end_time:uint32, lev_award_list:array[lev:uint16,exp:uint16,all_exp:uint32,award:array,award2:array] | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S19122** | `S19122` | AcvCtrl<br>活动/战令 | (无参包) | (空包) | R19122<br>handler=`scmd19122` | id:int32, status:int8, lev:uint16, is_adv:int8, lev_award:array[lev:int16,is_reward:int8,is_adv_reward:int8], week_tasks:array[id:int32,value:int32,target_value:int32,status:int8], month_tasks:array[id:int32,value:int32,target_value:int32,status:int8] | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S30501** | `S30501` | AcvCtrl<br>活动/战令 | (无参包) | (空包) | R30501<br>handler=`scmd30501` | task_list:array[task_id:int32,progress:uint16,status:uint8], max_active:uint32, active_list:array[status:uint8], active:uint32 | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S20201** | `S20201` | MzCtrl<br>秘境(maze) | (无参包) | (空包) | R20201<br>handler=`rv20201` | layer:uint8, index:int16, reset_time:int32, is_activity_open:uint8, event_list:array[event_id:int32,index:int16,status:int8,relic_list:array,fc:uint32], relic_list:array[id:int32,num:int16], rent_list:array[id:int32,base_id:int32,realm:uint8,career:u … | `res==errorCode.fail` → `GlobalCtrl.showErrorMsg(msg)`，直接 return（不弹 Tips 框） | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S20220** | `S20220` | MzCtrl<br>秘境(maze) | (无参包) | (空包) | R20220<br>handler=`rv20220` | is_pass:uint8 | `res==errorCode.fail` → `GlobalCtrl.showErrorMsg(msg)`，直接 return（不弹 Tips 框） | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S20230** | `S20230` | MzCtrl<br>秘境(maze) | (无参包) | (空包) | R20230<br>handler=`rd20230` | id:int32, end_time:uint32, status:int8, exp:uint32, is_adv:int8, count_award:array[exp:uint32,is_reward:int8,is_adv_reward:int8] | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S30701** | `S30701` | TaxLyCtrl<br>赋税征收 | (无参包) | (空包) | R30701<br>handler=`sd30701Hdr` | tax_list:array[type:int8,left_times:int8], left_refresh_time:int32 | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S30110** | `S30110` | CGCtrl<br>CG 系统(30110/30111) | (无参包) | (空包) | R30110<br>handler=`scmd30110` | ol_gift_id:uint32, online_time:int32, login_time:int32, reward_id_list:array[id:uint32] | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S15001** | `S15001` | RankCtrl<br>排行榜 | type:int16, page:int8, num:int16 | type=RankConst.RankType.campagin, page=1, num=1 ; type=RankConst.RankType.runningMan, page=1, num=1 ; type=RankConst.RankType.endlessTrial, page=1, num=1 ; type=RankConst.RankType.guild, page=1, num=1 ; type=RankConst.RankType.fc, page=1, num=1 ; type=RankConst.RankType.arena, page=1, num=1 ; type=RankConst.RankType.taxes, page=1, num=1 ; type=RankConst.RankType.quick, page=1, num=1 ; type=RankConst.RankType.travel, page=1, num=1 ; type=RankConst.RankType.expedition, page=1, num=1 ; type=RankConst.RankType.propitious, page=1, num=1 ; type=RankConst.RankType.ggzj, page=1, num=1 ; type=RankConst.RankType.kfHeroTop, page=1, num=1 ; type=RankConst.RankType.kfGodAnimal, page=1, num=1 | R15001<br>handler=`scmd15001Handler` | type:int16, page:int8, num:int16, total:int16, list:array[rank:uint8,id:int64,role_id:int64,name:string,zone_id:int32,platform:string,lev:int16,career:int8,sex:int8,image:int32,looks:array,val1:int64,val2:uint32,val3:uint32,val4:uint32,desc:string,ex … | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S12401** | `S12401` | VipCtrl<br>VIP | (无参包) | (空包) | R12401<br>handler=`scmd12401Handler` | vip_lv:uint8, task_list:array[task_id:int32,progress:int32,status:uint8], buy_list:array[gift_id:int32] | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S14201** | `S14201` | ArenaCtrl<br>竞技场 | (无参包) | (空包) | R14201<br>handler=`recvBaseInfo` | point:int16, pos:int16, enemy_list:array[order:int8,id:int64,is_robot:int8,name:string,image:int32,lev:int16,point:int16,fc:uint32,looks:array], log_list:array[result:int8,s_role_id:int64,s_name:string,s_image:int32,s_lev:string,s_point:int16,s_point … | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S30901** | `S30901` | SeTgtCtrl<br>赛季目标 | (无参包) | (空包) | R30901<br>handler=`scmd30901Handler` | day:int8, finish_num:int16, treasure_list:array[treasure_id:int32], end_time:int32, day_list:array[day:uint8,task_list:array,gift_list:array], deprecate_task_list:array[task_id:int32] | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S30801** | `S30801` | SevenLoginCtrl<br>七日登录 | (无参包) | (空包) | R30801<br>handler=`on30801` | day:int8, day_list:array[day:uint8], is_new:int8 | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S30601** | `S30601` | XunBCtrl<br>寻宝 | (无参包) | (空包) | R30601<br>handler=`sd30601Hdr` | luck_val:int32, advance_luck_val:int32, luck_list:array[luck_id:int32], treasure_list:array[type:int8,item_list:array], left_luck_time:int32, left_advance_time:int32, record_list:array[type:int8,name:string,base_id:int32] | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S19002** | `S19002` | DesenoActivityCtrl<br>限时活动(Deseno) | (无参包) | (空包) | R19002<br>handler=`on19002` | activity_list:array[activity_id:int32,start_time:int32,end_time:int32,close_time:int32,status:int8,entrance:int32] | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S19011** | `S19011` | DesenoActivityCtrl<br>限时活动(Deseno) | (无参包) | (空包) | R19011<br>handler=`on19011` | open:int8, end_time:int32, list:array[lev:int16,left:int16,status:int16] | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S19101** | `S19101` | DesenoActivityCtrl<br>限时活动(Deseno) | (无参包) | (空包) | R19101<br>handler=`on19101` | cycle:int32, days:int16, reward_his:array[id:int32] | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S19305** | `S19305` | DesenoActivityCtrl<br>限时活动(Deseno) | (无参包) | (空包) | R19305<br>handler=`on19305` | status:int8, unique_id:int32, start_time:int32, end_time:int32, cur_stage:int16, max_show_stage:int16, stage_list:array[stage:int16,status:int8,items:array], left_free_times:uint8, next_free_time:int32, remain_draw_num:int8, first_red_status:int8 | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S19329** | `S19329` | DesenoActivityCtrl<br>限时活动(Deseno) | (无参包) | (空包) | R19329<br>handler=`on19329` | status:int8, end_time:int32, total:int32, acc_list:array[task_id:int32,cost:int32,status:int8,items:array] | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S20305** | `S20305` | DesenoActivityCtrl<br>限时活动(Deseno) | (无参包) | (空包) | R20305<br>handler=`rv20305` | is_open:int8, is_charge:int8, end_time:uint32, record_id:uint32, charge_id:int32, item_list:array[item_id:int32,item_num:int32] | `res==errorCode.fail` → `GlobalCtrl.showErrorMsg(msg)`，直接 return（不弹 Tips 框） | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S30607** | `S30607` | DesenoActivityCtrl<br>限时活动(Deseno) | (无参包) | (空包) | R30607<br>handler=`on30607` | term_id:int32, end_time:int32, wish_item_bid:int32, wish_show_list:array[base_id:int32,num:int32,had_times:int32,limit_times:int32], remain_stage:int32, left_free_times:int8, next_free_time:int32, remain_gold_draw_num:int8, remain_draw_num:int16, fir … | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S30611** | `S30611` | DesenoActivityCtrl<br>限时活动(Deseno) | (无参包) | (空包) | R30611<br>handler=`on30611` | status:int8, term_id:int32, end_time:int32, up_list:array[up_item_bid:int32], cur_stage:int16, max_show_stage:int16, stage_list:array[stage:int16,status:int8,items:array], left_free_times:uint8, next_free_time:int32, remain_draw_num:int8 | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S31501** | `S31501` | DesenoActivityCtrl<br>限时活动(Deseno) | (无参包) | (空包) | R31501<br>handler=`on31501` | status:int8, start_time:int32, end_time:int32, gift_list:array[id:int32,day:int8,status:int8,item_list:array] | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S11101** | `S11101` | SettingCtrl<br>设置 | (无参包) | (空包) | R11101<br>handler=`recvGetSysSetInfo` | content:string | 仅 `if(netData)` 合并数据，无失败校验 | 不回则客户端沿用内置默认设置（音量/画质），不崩。 |
| **S11141** | `S11141` | SurveyCtrl<br>问卷 | (无参包) | (空包) | R11141<br>handler=`sd11141Hdr` | open:int8, start_time:int32, end_time:int32, status:int8 | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S18125** | `S18125` | GldWrCtrl<br>军团战 | (无参包) | (空包) | R18125<br>handler=`scmd18125Hdr` | is_cls:int8, status:int8, challenge_stime:int32, challenge_etime:int32, challenge_times:int8, box_etime:int32 | `res==errorCode.fail` → `GlobalCtrl.showErrorMsg(msg)`，直接 return（不弹 Tips 框） | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S18126** | `S18126` | GldWrCtrl<br>军团战 | (无参包) | (空包) | R18126<br>handler=`scmd18126Hdr` | city_occupy:array[city_id:int8,guild_id:int64,guild_name:string,combat_id:int32,zone_id:int32] | `res==errorCode.fail` → `GlobalCtrl.showErrorMsg(msg)`，直接 return（不弹 Tips 框） | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S18131** | `S18131` | GldWrCtrl<br>军团战 | (无参包) | (空包) | R18131<br>handler=`scmd18131Hdr` | all_num:int16, type:int8, award_list:array[pos:int16,role_id:int64,role_name:string,award_id:int32] | `res==errorCode.fail` → `GlobalCtrl.showErrorMsg(msg)`，直接 return（不弹 Tips 框） | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S18134** | `S18134` | GldWrCtrl<br>军团战 | (无参包) | (空包) | R18134<br>handler=`scmd18134Hdr` | has_box:int8, is_before:int8 | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S12303** | `S12303` | FundsCtrl<br>基金 | (无参包) | (空包) | R12303<br>handler=`on12303` | fund_list:array[id:uint32,day:int16,reward_his:array,term_id:int16,active_time:int32,expire_time:int32,fund_status:int8], card_list:array[id:int32], buy_start_time:int32, buy_end_time:int32, status:int8 | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S31101** | `S31101` | MxActCtrl<br>新手活动(MxAct) | (无参包) | (空包) | R31101<br>handler=`on31101` | task_list:array[id:int32,progress:int32,status:uint8], finish_num:int32, reward_extra:int32, end_time:int32 | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S14241** | `S14241` | WarlordsCtrl<br>群雄逐鹿 | (无参包) | (空包) | R14241<br>handler=`on14241` | status:int8, stage:int8, battle_status:int8, battle_status_end_time:int32, trial_loop:int8, battle_loop:int8, end_time:uint32 | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S14246** | `S14246` | WarlordsCtrl<br>群雄逐鹿 | (无参包) | (空包) | R14246<br>handler=`on14246` | rank:int16, max_rank:int16, worship:int32, top_list:array[pos:int8,role_id:int64,name:string,lev:int16,fc:uint32,looks:array,worship:int32,is_worship:int8], is_recent_record:int32 | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S31201** | `S31201` | GldBsCtrl<br>军团BOSS | (无参包) | (空包) | R31201<br>handler=`scmd31201Handler` | figure_id:int32, challenge_stime:int32, challenge_etime:int32, snatch_stime:int32, snatch_etime:int32, boss_times:int8, snatch_times:int8, next_boss_time:int32, next_snatch_time:int32 | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S19221** | `S19221` | SwingGiftCtrl<br>摇奖送礼 | activity_id:int32 | activity_id=3501 | R19221<br>handler=`on19221` | activity_id:int32, unique_id:int32, entrance:int32, status:int8, start_time:int32, end_time:int32, layer:int32, can_enter_next:int8, option_list:array[id:int32,selected:int8,item_id:int32,num:int32,layer:int32,option_limit:int32,option_left:int32,lev … | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S11060** | `S11060` | AdvCtrl<br>皇陵探险 | sign:uint8 | sign=2 | R11060<br>handler=`scmd11060Handler` | sign:uint8, end_time:uint32, cur_layer:uint16, grid_list:array[id:int8,is_open:int8,eid:int32,is_fin:int32,etype:int32,icon:int32,auto_open:int8,unit_id:int32], kill_num:uint16, kill_process_list:array[num:int16,status:int8,award:array], life_potion: … | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S14271** | `S14271` | WarlordsKfCtrl<br>跨服群雄逐鹿 | (无参包) | (空包) | R14271<br>handler=`on14271` | status:int8, stage:int8, battle_status:int8, battle_status_end_time:int32, trial_loop:int8, battle_loop:int8, end_time:uint32 | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S14273** | `S14273` | WarlordsKfCtrl<br>跨服群雄逐鹿 | (无参包) | (空包) | R14273<br>handler=`on14273` | list:array[zone_id:int32,role_id:int64,name:string,lev:int16,fc:uint32,hero_list:array,looks:array,pos_list:array,win:int8], guess_coin:int32, guess_tar_id:int64, guess_tar_coin:int32, record_id:int64 | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S31301** | `S31301` | GACtrl<br>神兽(神器/战马) | (无参包) | (空包) | R31301<br>handler=`on31301` | list:array[pos:int8,id:int32,help_id:int32] | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S31302** | `S31302` | GACtrl<br>神兽(神器/战马) | (无参包) | (空包) | R31302<br>handler=`on31302` | handbook_list:array[handbood_id:int16,god_animal_1:int32,god_animal_2:int32,status:int8] | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S31401** | `S31401` | GACtrl<br>神兽(神器/战马) | (无参包) | (空包) | R31401<br>handler=`on31401` | left_free_times:uint8, next_free_time:int32, left_buy_times:int16, active:int8 | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S14301** | `S14301` | KfLolCtrl<br>跨服段位赛 | sys_type:int8 | sys_type=1?1:this._viewType | R14301<br>handler=`rv14301` | season_id:int16, season_start_time:int32, season_end_time:int32, area_id:int16, level:int16, max_level:int16, level_exp:int16, cache_exp:int16, point:int16, adv_res_list:array[res:int8], level_rewards:array[level:int16], rank:uint8, left_count:uint16 … | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S14326** | `S14326` | KfLolCtrl<br>跨服段位赛 | (无参包) | (空包) | R14326<br>handler=`rv14326` | status:int16, start_time:int32, end_time:int32 | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S14046** | `S14046` | VdoCtrl<br>视频/录像 | (无参包) | (空包) | R14046<br>handler=`rv14046` | like_num:int16 | `res==errorCode.fail` → `GlobalCtrl.showErrorMsg(msg)`，直接 return（不弹 Tips 框） | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S20301** | `S20301` | SongliGifCtrl<br>送礼 | (无参包) | (空包) | R20301<br>handler=`rv20301` | gift_list:array[gift_id:int32,expire:int32,value:int16,charge_limit:int16,desc:string,consume_id:int32,consume_num:int32,item_list:array] | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S20401** | `S20401` | SongliGifCtrl<br>送礼 | (无参包) | (空包) | R20401<br>handler=`rv20401` | gift_list:array[gift_id:int32,charge_id:int32,expire:int32,value:int16,origin_price:int16,price:int16,desc:string,item_list:array] | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S31601** | `S31601` | SongliGifCtrl<br>送礼 | (无参包) | (空包) | R31601<br>handler=`on31601` | gift_list:array[gift_id:int32,expire:int32,buy_times:int16] | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S14211** | `S14211` | SwdCtrl<br>跨服夺宝竞技(Swd) | (无参包) | (空包) | R14211<br>handler=`scmd14211` | my_rank_lev:int16, can_challenge:int8, remain_count:int16, remain_buy_count:int8, next_time:uint32, end_time:uint32 | `res==errorCode.fail` → `GlobalCtrl.showErrorMsg(msg)`，直接 return（不弹 Tips 框） | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S20101** | `S20101` | YsEctCtrl<br>异兽活动 | (无参包) | (空包) | R20101<br>handler=`scmd20101` | is_active_privilege:uint8, list:array[id:uint8,item_id:uint32,shovel_id:uint32,end_time:uint32], is_free:uint8, privilege_expire_time:uint32, frist_award:int8 | `res==errorCode.fail` → `GlobalCtrl.showErrorMsg(msg)`，直接 return（不弹 Tips 框） | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S20110** | `S20110` | YsEctCtrl<br>异兽活动 | (无参包) | (空包) | R20110<br>handler=`scmd20110` | id:int32, end_time:uint32, status:int8, count:uint16, is_adv:int8, count_award:array[count:uint16,is_reward:int8,is_adv_reward:int8] | `res==errorCode.fail` → `GlobalCtrl.showErrorMsg(msg)`，直接 return（不弹 Tips 框） | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S31701** | `S31701` | ChatHBCtrl<br>聊天红包 | (无参包) | (空包) | R31701<br>handler=`on31701` | remain_num_list:array[item_type:int16,remain_num:int8], list:array[id:int64,type:int8,send_id:int64,send_name:string,mark:string,status:int8,item_type:int16] | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S31801** | `S31801` | DzrCtrl<br>演武场(Dzr) | (无参包) | (空包) | R31801<br>handler=`rd31801` | point:uint16, status:int8, open_time:uint32, end_time:uint32, my_rank_lev:int16, history_top_pos:int16, enemy_list:array[index:int8,id:int64,is_robot:int8,name:string,point:int16,zone_id:int16,fc:uint32,looks:array], target_awards:array[num:uint16,st … | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S20501** | `S20501` | DiceCtrl<br>骰子/大富翁 | (无参包) | (空包) | R20501<br>handler=`rd20501` | maze_id:int16, round:uint8, max_round:uint8, index:int16, percent:uint8, left_free_times:uint8, buy_times:int16, treasure_list:array[index:int16,status:uint8], is_show:int8 | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S12601** | `S12601` | DgnCtrl<br>地宫(Dgn) | (无参包) | (空包) | R12601<br>handler=`rv12601` | dragon_level:int32, max_dragon_level:int32, active_status:int8, slot_num:int16, player_unlock_num:int16, envoy_list:array[index:int16,hero_id:int32], slot_hero_list:array[index:int16,hero_id:int32,cd:int32,put_lev:int16], share_weapon_status:int8, we … | `res==errorCode.fail` → `GlobalCtrl.showErrorMsg(msg)`，直接 return（不弹 Tips 框） | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S20601** | `S20601` | ElrCtrl<br>幻境探索(Elr) | (无参包) | (空包) | R20601<br>handler=`rv20601` | max_galing_num:uint32, gualing_num:uint32, end_time:uint32, layer:uint8, is_activity_open:uint8, is_set_mod:uint8, is_set_award:uint8, diff:uint8, event_list:array[index:int16,event_type:int32,status:int8], trigrams_num:int32, eyes_num:int32, trigram … | `res==errorCode.fail` → `GlobalCtrl.showErrorMsg(msg)`，直接 return（不弹 Tips 框） | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S20612** | `S20612` | ElrCtrl<br>幻境探索(Elr) | (无参包) | (空包) | R20612<br>handler=`rv20612` | end_time:int32, status:int8, buy_list:array[shop_id:int32,cost_bid:int32,cost_num:int32,gain_bid:int32,gain_num:int32,min_lev:int16,buy_layer:int16,limit_num:int32,limit_type:int8,had_num:int32] | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S19360** | `S19360` | BnqdCtrl<br>节庆活动(Bnqd) | (无参包) | (空包) | R19360<br>handler=`on19360` | end_time:int32, status:uint8, reward_status:uint8, gift:array[base_id:int32,quantity:int32] | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S12701** | `S12701` | TacticsCtrl<br>阵法 | (无参包) | (空包) | R12701<br>handler=`rv12701` | tactics_list:array[base_id:int32,status:int8], progress_list:array[color:int8,active_num:int16,active_num_max:int16,progress:int16,target:int16,loss:array] | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S12708** | `S12708` | TacticsCtrl<br>阵法 | (无参包) | (空包) | R12708<br>handler=`rv12708` | book_list:array[base_id:int32,status:int8,tactics_list:array] | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S12710** | `S12710` | TacticsCtrl<br>阵法 | (无参包) | (空包) | R12710<br>handler=`rv12710` | list:array[hero_id:int32] | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S19410** | `S19410` | SiegeCtrl<br>攻城战 | activity_id:int32 | activity_id=5401 | R19410<br>handler=`rv19410` | activity_id:int32, unique_id:int32, start_time:int32, end_time:int32, status:int8, entrance:int32, task_list:array[id:int32,name:string,progress:int32,max_progress:int32,status:uint8,award:array,link:int16], finish_num:uint16, finish_num_max:uint16,  … | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S31881** | `S31881` | SiegeCtrl<br>攻城战 | (无参包) | (空包) | R31881<br>handler=`rd31881` | id:int32, start_time:uint32, end_time:uint32, status:int8, lev:uint16, exp:uint16, is_adv:int8, is_reward_week:int8, week_end_time:uint32, daily_end_time:uint32, lev_award_list:array[lev:uint16,exp:uint16,all_exp:uint32,award:array,award2:array] | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S31882** | `S31882` | SiegeCtrl<br>攻城战 | (无参包) | (空包) | R31882<br>handler=`rd31882` | id:int32, status:int8, lev:uint16, is_adv:int8, lev_award:array[lev:int16,is_reward:int8,is_adv_reward:int8], week_tasks:array[id:int32,value:int32,target_value:int32,status:int8], month_tasks:array[id:int32,value:int32,target_value:int32,status:int8 … | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S31901** | `S31901` | SiegeCtrl<br>攻城战 | type:int8 | type=0 | R31901<br>handler=`rd31901` | status:int8, open_time:uint32, end_time:uint32, city_list:array[city_id:int16,realm:int8,city_status_lists:array,war_rest_time:int32,occupation_type:int16,is_flag:int8,role_num:int16,is_hide:int8], annoucement:string, can_see:int8, is_embattle:int8,  … | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S12801** | `S12801` | HAtticCtrl<br>阁楼·星天赋 | (无参包) | (空包) | R12801<br>handler=`rv12801` | is_open:int8, hero_attic_list:array[id:int32,star:int16,progress_list:array] | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S20800** | `S20800` | SbCtrl<br>神兵(Sb) | (无参包) | (空包) | R20800<br>handler=`rd20800` | group_list:array[group_id:int32,soul_book_value:int32,attr_list:array,soul_list:array,skill_list:array,collection_list:array], attr_list:array[key:int16,value:int32] | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S11301** | `S11301` | RgManCtrl<br>过关斩将(跑男) | is_hard:uint8 | is_hard=0 ; is_hard=1 | R11301<br>handler=`sc11301Hdr` | is_hard:uint8, id:int32, free_complete_times:int16, buy_complete_times:int16, day_buy_complete_times:int16, day_free_complete_times:int16, list:array[id:int32,hero_base_id:int32,is_pass:uint8], draw_list:array[id:int32,status:uint8] | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S11311** | `S11311` | RgManCtrl<br>过关斩将(跑男) | (无参包) | (空包) | R11311<br>handler=`sc11311Hdr` | status:uint8 | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S19501** | `S19501` | CombSerCtrl<br>合成助力(CombSer) | (无参包) | (空包) | R19501<br>handler=`rv19501` | start_time:int32, end_time:int32, status:int8, lev:int8, now_exp:int32, max_exp:int32, lev_list:array[lev:int8,status:int8,reward:array], list:array[id:int32,title:string,desc:string,link:int32,value:int32,target_value:int32,status:int8,end_time:int3 … | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S19510** | `S19510` | CombSerCtrl<br>合成助力(CombSer) | (无参包) | (空包) | R19510<br>handler=`rv19510` | start_time:int32, end_time:int32, status:int8, charge:int32, list:array[type:int8,need_charge:int16,day:int32,reward_list:array] | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S19515** | `S19515` | CombSerCtrl<br>合成助力(CombSer) | (无参包) | (空包) | R19515<br>handler=`rv19515` | start_time:int32, end_time:int32, status:int8, state:int8, award_list:array[base_id:int32,quantity:int32] | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S11150** | `S11150` | SymbolCtrl<br>兵符(Symbol) | (无参包) | (空包) | R11150<br>handler=`on11150` | week_day:uint8, cur_id:int32, fight_times:uint8, buy_times:uint8, week_score:int32 | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S20920** | `S20920` | SymbolCtrl<br>兵符(Symbol) | (无参包) | (空包) | R20920<br>handler=`scmd20920` | id:int32, end_time:uint32, status:int8, exp:uint32, is_adv:int8, count_award:array[exp:uint32,is_reward:int8,is_adv_reward:int8] | `res==errorCode.fail` → `GlobalCtrl.showErrorMsg(msg)`，直接 return（不弹 Tips 框） | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S21101** | `S21101` | BFaCtrl<br>兵法 | (无参包) | (空包) | R21101<br>handler=`rv21101` | method_list:array[id:int16,star:int16,step:int16,level:int16] | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |
| **S11330** | `S11330` | YsyjCtrl<br>印记研究(Ysyj) | (无参包) | (空包) | R11330<br>handler=`rv11330` | difficulty:int8, all_barriers:int8, pass_barriers:int8, reset_time:int32, all_stars:int16, start_award:array[star:int16,is_reward:int8,award:array], barriers_data:array[barriers_id:int32,best_star:int16,hero_base_id:int32], has_reward:int8, pass_awar … | 仅 `if(netData)` 合并数据，无失败校验 | 容错：该模块数据保持默认（空列表 / 0），不崩、不卡帧，只是对应界面为空。 |

## 最小可玩闭环清单

按“实现优先级 = 缺失后玩家卡在哪”排序。

### P0 — 连接与登录（不实现直接进不去）

| 协议号 | 方向 | 说明 |
|---|---|---|
| 10012 | C→S / S→C | 平台设备信息 / 回 `{now, open_time}`；客户端用它算服务器时间偏移 |
| 10000 | C→S / S→C | 账号登录 / 回 `{code,msg,roles[],version}`；`code!=1` 会 `showTips(msg)` 并断开 |
| 10004 | C→S / S→C | 无角色时创建角色 / 回 `{code,id,msg,name,pf,zone_id,sex,lev,vip_lev,gold,time}` |
| 10006 | C→S / S→C | 进入游戏 / 回 `{code,msg,timestamp,world_lev}`；**`code==1` 才会切到 main 状态** |
| 10010 | C→S / S→C | 每 2 秒心跳 / 回 `{now}` |
| 12021 | S→C | 顶号踢下线推送（`recvLogout`） |

### P1 — 最小可玩闭环（进主城后能挂机推关）

| 顺序 | 协议号 | 应回 | 为什么必须 |
|---|---|---|---|
| 1 | **S12066** | **R12011** | 角色完整数据。不回 → `RoleCtrl.roleData` 为空，等级门控系统（Acv/Rank/Vip/Siege/Sb/BFa/KfLol/Dice/Dzr/ChatHB/GACtrl…）全部只监听不请求；主城货币/等级也为空 |
| 2 | **S14101** | R14101 | 挂机（主线）基础数据：当前关卡、挂机时长/收益、免费快速战斗次数、章节列表 |
| 3 | **S17000** ×2 | R17000 | 背包（`storagetype`=backpack / godAnimal），装备与道具来源 |
| 4 | **S20000** | R20000 | 武将列表（阵容/战力计算的基础） |
| 5 | **S14012** | R14012 | 布阵数据（`type=base, sign=hangup`），出战阵容为空则战斗无队伍 |
| 6 | **S14120** | R14120 | 挂机成长任务/结束时间（主线节奏与红点） |
| 7 | 10010 | 10010 | 心跳维持（缺失会被服务端判离线） |

> 最小闭环 = `10012 / 10000 / (10004) / 10006 / 10010 / 12066→12011 / 14101 / 17000 / 20000 / 14012 / 14120`。
> 若只做“能站在原地看主城”，则 `12066→12011 / 14101 / 17000 / 20000` 四条即可。

### P2 — 主界面可用性（红点、入口、货币）

| 协议号 | 系统 |
|---|---|
| S16000 | 邮件（红点/附件） |
| S11801 / S11811 | 好友列表 / 好友申请红点 |
| S11101 | 系统设置（音量/画质；不回用客户端默认值） |
| S12100 ×12 / S12110 ×5 | 商店 12 个分页 + 5 个刷新商店 |
| S12401 / S12406 / S12301 / S12390 / S19328 | VIP / 充值礼包状态 / 充值档位 / 累计充值 / 特惠活动 |
| S30401 | 招募基础信息 |
| S30101/S30105/S30108/S30112/S30116/S30118/S31001/S31006 | 福利页 8 个页签（签到/月卡/基金/分享…） |
| S15001 ×14 | 排行榜 14 个榜单（`page=1,num=1`） |
| S14201 | 竞技场基础信息 |
| S11150 / S20920 | 兵符（周积分 & 战令） |
| S11004 ×5（type=2/5/3/6/4）+ 延时 ×1（type=7 幻境，需 75 级） / S11021 | 日常副本 5 种常驻类型 + 幻境 + 总览 |
| S14020 ×3 / S11030 | 远征（无尽/远征/单阵营）+ 远征基础 |
| S30201 | 游历派遣 |

### P3 — 长线/活动系统（按版本需要逐个补）

| 协议号 | 系统 |
|---|---|
| S11301×2 / S11311 | 过关斩将（跑男） |
| S11330 | 印记研究 |
| S12601 / S12701 / S12708 / S12710 / S12801 | 地宫 / 阵法 / 阵法书 / 阵法穿戴 / 阁楼 |
| S14046 / S14211 / S14241 / S14246 / S14271 / S14273 / S14301 / S14326 | 视频点赞 / 夺宝 / 群雄逐鹿 / 跨服群雄 / 跨服段位赛 |
| S18000 / S18025 / S18030 / S18035 / S18040 / S18052 | 军团 6 个模块 |
| S18125 / S18126 / S18131 / S18134 | 军团战 |
| S19011 / S19002 / S19101 / S31501 / S20305 / S30607 / S30611 / S19305 / S19329 | Deseno 限时活动族 |
| S19221 | 摇奖送礼（`activity_id=3501`） |
| S19360 | 节庆活动 |
| S19410（`activity_id=5401`）/ S31881 / S31882 / S31901 | 攻城战 + 活动任务 |
| S19515 / S19501 / S19510 | 合成助力 |
| S20101 / S20110 | 异兽活动 |
| S20201 / S20220 / S20230 | 秘境 |
| S20301 / S20401 / S31601 | 送礼（普通/好友/礼包） |
| S20501 / S20601 / S20612 | 骰子 / 幻境探索 / 探索商店 |
| S20800 | 神兵 |
| S20901 / S20902 / S20063 | 武将符文 / 符文图鉴 / 马书 |
| S21101 | 兵法 |
| S30110 | CG 系统 |
| S30501 / S12501 / S19121 / S19122 | 活动：每日任务 / 成就 / 战令信息 / 战令任务 |
| S30601 / S30701 / S30801 / S30901 / S31001+ | 寻宝 / 赋税 / 七日登录 / 赛季目标 |
| S31101 / S31201 | 新手活动 / 军团BOSS |
| S31301 / S31302 / S31401 | 神兽（上阵/图鉴/抽奖） |
| S31701 / S31801 | 聊天红包 / 演武场 |
| S19158 / S12310 | 二阶：由 R12011 触发的战令信息 / 充值调试信息 |

## 三类归档总表

| 归档 | 判定依据 | 数量 | 详见 |
|---|---|---|---|
| **A. 进场必经** | `reqDataBeforeEnter()` / `sendMsg()` 同步调用（`enterMain()` 一进入就发） | **114 个不同 S 号**（实际报文数 ≈150+，因多参数连发） | §进场自动请求协议表 |
| **A2. 进场条件参数（等级门控补发）** | 与 A 同号协议的**额外参数**，需 `roleData` 存在且等级达标，否则挂 `update_role_data` / `update_role_attribute` 监听，升级后补发 | 典型：`S11004 type=7`(75级幻境)、`S14301 sys_type=2`、`S12401` 的第二/三次 | §REQ_DATA_CTRL_GROUP 调用顺序的“等级门控延后发”列 |
| **B. 仅界面打开/点击时请求（懒加载）** | S 号存在于控制器但不在进场链路 | 675 | §懒加载请求清单 |
| **C. 服务端主动推送** | R 已 `regNetLit()` 注册，但无同号 S 定义 | 见 §服务端主动推送 | §服务端主动推送 |
| **D. 二阶请求** | 由 A/A2 的响应处理函数再次触发 | 13 组 | §二阶请求 |

> 说明：A 是进场同步发出；A2 是**同一批控制器在等级达标后的补发**，不是新协议号。两者的共同前提是服务端已回 `R12011`（角色数据）。

## 懒加载请求清单

这些 S 号在控制器里存在，但**不在** `reqDataBeforeEnter` 调用链上，只在打开具体界面 / 点击按钮时发出。
统计口径：扫描每个控制器类体内所有 `snMsg(...)` / `sendMsg(...)` 的 S 号，减去进场链路的 S 号。共 **675 个不同 S 号**（含全部按钮/界面交互协议）。

| 控制器 | 系统 | 懒加载 S（逗号分隔） |
|---|---|---|
| `LoginCtrl` | 登录/选服 | S10000, S10004, S10006, S10007 |
| `BackpackCtrl` | 背包 | S17008, S17017, S17037, S17051, S17055, S17056 |
| `ShopCtrl` | 商店/集市 | S12101, S12111, S12112 |
| `EmailCtrl` | 邮件 | S16001, S16002, S16004, S16007 |
| `FriendCtrl` | 好友 | S11800, S11802, S11804, S11805, S11806, S11807, S11808, S11809, S11810, S11812, S11813, S14030 |
| `FightCtrl` | 战斗(帧同步) | S14009, S14013, S14047 |
| `RoleCtrl` | 角色 | S12064, S12072 |
| `ChatCtrl` | 聊天 | S10400, S10402, S10403, S10405, S10407, S10409, S10411, S10413, S10414, S10415, S10416, S10417, S10418, S12091 |
| `HeroCtrl` | 武将 | S12901, S12903, S12904, S12905, S12906, S12907, S12908, S12909, S12910, S12911, S17058, S17060, S17061, S17062, S17063, S20001, S20004, S20005, S20006, S20007, S20008, S20009, S20010, S20011, S20012, S20013, S20014, S20015, S20016, S20020, S20021, S20022, S20023, S20030, S20031, S20032, S20033, S20034, S20035, S20036, S20037, S20038, S20040, S20041, S20042, S20043, S20044, S20045, S20046, S20050, S20051, S20052, S20053, S20054, S20055, S20056, S20057, S20058, S20059, S20060, S20061, S20062, S20064, S20065, S20070, S20071, S20072, S20073, S20074, S20080, S20081, S20091, S20700, S20701, S20703, S20704, S20903, S20904, S20905, S20906, S20907, S20908, S20909, S20910, S20911, S20912, S20913 |
| `GuildCtrl` | 军团 | S18001, S18002, S18003, S18004, S18005, S18006, S18008, S18009, S18012, S18013, S18014, S18015, S18019, S18020, S18021, S18026, S18031, S18032, S18036, S18037, S18041, S18042, S18043, S18044, S18046, S18047, S18048, S18050, S18051, S18053, S18054, S18055, S18056, S18057 |
| `CombCtrl` | 合成(装备/锦囊/玉石) | S17050, S17052, S17053, S17054, S17059 |
| `HangupCtrl` | 挂机闯关(主线) | S14102, S14103, S14104, S14108, S14109, S14122 |
| `DailyDungeonCtrl` | 日常副本(阵营本/跑男/法宝/幻境) | S11001, S11005, S11006, S11007, S11008, S11015, S11020, S11022 |
| `EmbattleCtrl` | 布阵 | S14010, S14327, S14328, S14329, S14331 |
| `TravelCtrl` | 游历派遣 | S30202, S30203, S30204, S30205 |
| `ETCtrl` | 远征(无尽试炼 ET) | S11031, S11032, S11033, S11034, S11035, S14021, S14022, S14023 |
| `HeroFuseCtrl` | 武将转化/融合 | S20006, S20048 |
| `WelfareCtrl` | 福利(签到/月卡/基金) | S30102, S30103, S30104, S30107, S30114, S30115, S30117, S30119, S31002 |
| `GnrlCtrl` | 将军府·招贤纳士 | S30301, S30302, S30303, S30304, S30305 |
| `RechargeCtrl` | 充值 | S12302, S12310, S12311, S19420, S19421 |
| `RecruitCtrl` | 招募 | S30402 |
| `AcvCtrl` | 活动/战令 | S12503, S19126, S19127, S19128, S19129, S19130, S19131, S30503, S30504 |
| `MzCtrl` | 秘境(maze) | S20202, S20203, S20204, S20205, S20206, S20207, S20210, S20212, S20213, S20214, S20215, S20216, S20217, S20218, S20219, S20232, S30310 |
| `TaxLyCtrl` | 赋税征收 | S30702 |
| `CGCtrl` | CG 系统(30110/30111) | S30111 |
| `RankCtrl` | 排行榜 | S15005, S15006 |
| `VipCtrl` | VIP | S12403, S12405 |
| `ArenaCtrl` | 竞技场 | S12090, S14202, S14203, S14205, S14208 |
| `SeTgtCtrl` | 赛季目标 | S30904, S30905, S30906 |
| `SevenLoginCtrl` | 七日登录 | S19180, S19181, S30802 |
| `XunBCtrl` | 寻宝 | S30602, S30603, S30604 |
| `DesenoActivityCtrl` | 限时活动(Deseno) | S19012, S19021, S19023, S19024, S19025, S19026, S19028, S19030, S19043, S19045, S19046, S19048, S19049, S19051, S19068, S19070, S19071, S19072, S19073, S19096, S19097, S19098, S19103, S19150, S19151, S19152, S19306, S19307, S19308, S19309, S19310, S19331, S19336, S30608, S30609, S30610, S30612, S30613, S31502 |
| `GuideCtrl` | 新手引导 | S11202, S12071 |
| `SettingCtrl` | 设置 | S11102, S11130, S11131, S12076, S12095, S12211, S12212, S12213, S12221, S12222, S12223, S12231, S12232, S12241, S12242, S12251, S12253 |
| `CityCtrl` | 主城 | S11203, S11204, S19229, S19230, S31005 |
| `SurveyCtrl` | 问卷 | S11142, S11143, S11144 |
| `GldWrCtrl` | 军团战 | S18127, S18128, S18129, S18130, S18132, S18133, S18135 |
| `FundsCtrl` | 基金 | S12304 |
| `MxActCtrl` | 新手活动(MxAct) | S31104, S31105 |
| `WarlordsCtrl` | 群雄逐鹿 | S14242, S14243, S14244, S14245, S14247, S14248, S14249, S14253, S14254 |
| `GldBsCtrl` | 军团BOSS | S31202, S31203, S31204, S31205, S31206, S31207, S31208, S31210, S31211, S31213 |
| `SwingGiftCtrl` | 摇奖送礼 | S19031, S19033, S19034, S19035, S19036, S19037, S19039, S19040, S19042, S19074, S19076, S19078, S19079, S19080, S19081, S19082, S19083, S19085, S19086, S19087, S19088, S19089, S19090, S19091, S19093, S19094, S19170, S19171, S19172, S19222, S19223, S19224, S19225, S19226, S19227, S19228, S19232, S19233, S19301, S19313, S19314, S19315, S19316, S19317, S19325, S19327, S19340, S19341, S19342, S19343, S19370, S19371, S19380, S19381, S19382, S19383, S19385, S19401, S19403, S19404, S19434, S19436, S19441, S19442, S19444, S19451, S19452, S19453, S19454, S19455 |
| `MidAutumnActivityCtrl` | 中秋活动 | S19055, S19056, S19058, S19059, S19145, S19146, S19155, S19156, S19425, S19426, S19430, S19431, S19432, S19433 |
| `AdvCtrl` | 皇陵探险 | S11061, S11062, S11063, S11065, S11066, S11067, S11068, S11069, S11070, S11072, S11073, S11074, S11075, S11077, S11078, S11079, S11080, S11082, S11083, S11084, S11089, S11091, S11092 |
| `PropitiousActivityCtrl` | 祈福活动 | S19060, S19062, S19063, S19064, S19065, S19066, S19067, S19175, S19176, S19177 |
| `WarlordsKfCtrl` | 跨服群雄逐鹿 | S14272, S14274, S14275, S14276, S14277, S14278, S14279, S14283, S14288, S14292, S14294 |
| `GACtrl` | 神兽(神器/战马) | S31303, S31304, S31305, S31306, S31307, S31308, S31309, S31310, S31311, S31312, S31402 |
| `GzlCtrl` | 战令 | S19158, S19160 |
| `ComEmbattleCtrl` | 通用布阵(多队伍) | S14310, S14311 |
| `KfLolCtrl` | 跨服段位赛 | S14302, S14303, S14304, S14307, S14308, S14312, S14313, S14314, S14315, S14316, S14317, S14318, S14319 |
| `VdoCtrl` | 视频/录像 | S14040, S14041, S14042, S14043, S14044, S14045 |
| `SongliGifCtrl` | 送礼 | S20303 |
| `SwdCtrl` | 跨服夺宝竞技(Swd) | S14212, S14213, S14215, S14216, S14217, S14218, S14220, S14221, S14222, S14224 |
| `ActBsCtrl` | 活动BOSS | S19201, S19202, S19203, S19205, S19206, S19207, S19208 |
| `YsEctCtrl` | 异兽活动 | S17057, S20102, S20103, S20104, S20105, S20106, S20112 |
| `ChatHBCtrl` | 聊天红包 | S31700, S31702, S31703, S31704, S31705 |
| `DzrCtrl` | 演武场(Dzr) | S31802, S31804, S31806, S31808, S31809, S31810, S31811, S31812, S31813, S31814, S31815, S31817, S31819, S31820 |
| `DiceCtrl` | 骰子/大富翁 | S20502, S20503 |
| `DgnCtrl` | 地宫(Dgn) | S12604, S12605, S12606, S12607, S12608, S12609 |
| `ElrCtrl` | 幻境探索(Elr) | S20603, S20604, S20605, S20607, S20608, S20609, S20610, S20611, S20613, S20614, S20615 |
| `BackRwdCtrl` | 回归奖励 | S19350, S19351, S19352, S19354, S19355 |
| `BnqdCtrl` | 节庆活动(Bnqd) | S19361 |
| `TacticsCtrl` | 阵法 | S12702, S12703, S12704, S12705, S12706, S12707, S12709 |
| `SiegeCtrl` | 攻城战 | S19412, S19413, S31886, S31887, S31888, S31889, S31890, S31891, S31892, S31902, S31903, S31904, S31905, S31906, S31907, S31908, S31909, S31910, S31911, S31912, S31913, S31914, S31917, S31918, S31919, S31921, S31923, S31925, S31928 |
| `HAtticCtrl` | 阁楼·星天赋 | S12803, S12804 |
| `SbCtrl` | 神兵(Sb) | S20802, S20803, S20804, S20805, S20806, S20807 |
| `RgManCtrl` | 过关斩将(跑男) | S11302, S11303, S11304, S11305, S11306, S11307, S11308, S11309, S11310, S11312, S11313 |
| `CombSerCtrl` | 合成助力(CombSer) | S19502, S19505, S19511, S19512, S19514, S19516 |
| `SymbolCtrl` | 兵符(Symbol) | S11151, S11152, S11153, S11154, S11155, S11156, S11157, S20922 |
| `BFaCtrl` | 兵法 | S21102 |
| `YsyjCtrl` | 印记研究(Ysyj) | S11331, S11332, S11333, S11334, S11335, S11336, S11337 |

只看与进场强相关的“入口打开即请求”典型（供服务端优先排期）：
```
BackpackCtrl  S17001(单格查看) S17002(整理/排序) S17017 S17021 S17037 …
HeroCtrl      S20001…S20015(武将详情/升级/升星) S20020…S20023(装备) S20903…(符文) …
ShopCtrl      S12101(购买) S12111/S12112(刷新商店购买)
HangupCtrl    S14102(挑战) S14103(挂机奖励) S14104 S14106 S14107 S14108 S14109 S14122
EmbattleCtrl  S14010(保存布阵) S14327/S14328/S14329/S14331(推荐/矩阵)
```

## 服务端主动推送（没有对应 S 请求的 R）

判定：该 R 已在 `regNetLit()` 注册，但客户端**从不发**同号 S（`send.json` 里也没有该号），只能由服务端主动推。

| 控制器 | 系统 | 推送专用 R |
|---|---|---|
| `LoginCtrl` | 登录/选服 | R12021 |
| `BackpackCtrl` | 背包 | R17001, R17002, R17021, R17099 |
| `ShopCtrl` | 商店/集市 | R12199 |
| `EmailCtrl` | 邮件 | R16003, R16005, R16006, R16099 |
| `FriendCtrl` | 好友 | R11814, R11899 |
| `FightCtrl` | 战斗(帧同步) | R14002, R14014 |
| `RoleCtrl` | 角色 | R12001, R12002, R12003, R12010, R12067, R12096 |
| `ChatCtrl` | 聊天 | R10410, R10412, R10499 |
| `HeroCtrl` | 武将 | R20002, R20003, R20047, R20049, R20702, R20099, R20066 |
| `GuildCtrl` | 军团 | R18010, R18022, R18024, R18027, R18045, R18023, R18058, R18059, R18099 |
| `HangupCtrl` | 挂机闯关(主线) | R14106, R14107, R14121 |
| `DailyDungeonCtrl` | 日常副本(阵营本/跑男/法宝/幻境) | R11099, R12031 |
| `ETCtrl` | 远征(无尽试炼 ET) | R11099 |
| `WelfareCtrl` | 福利(签到/月卡/基金) | R30106, R30109, R30113, R31003, R31004 |
| `RechargeCtrl` | 充值 | R12391 |
| `AcvCtrl` | 活动/战令 | R12502, R30502, R30505, R19123, R19124, R19125 |
| `MzCtrl` | 秘境(maze) | R20208, R20209, R20211, R20231 |
| `RankCtrl` | 排行榜 | R15007 |
| `VipCtrl` | VIP | R12402 |
| `ArenaCtrl` | 竞技场 | R14204, R14206, R14207 |
| `SeTgtCtrl` | 赛季目标 | R30902, R30903 |
| `DesenoActivityCtrl` | 限时活动(Deseno) | R19003, R19022, R19027, R19029, R19044, R19047, R19050, R19069, R19102, R19231, R19330 |
| `GuideCtrl` | 新手引导 | R12075 |
| `SettingCtrl` | 设置 | R12201, R12202, R12214, R12215, R12224, R12225, R12252 |
| `MxActCtrl` | 新手活动(MxAct) | R31102, R31103 |
| `WarlordsCtrl` | 群雄逐鹿 | R14240, R14250, R14251, R14252 |
| `GldBsCtrl` | 军团BOSS | R31209, R31212 |
| `SwingGiftCtrl` | 摇奖送礼 | R19032, R19038, R19041, R19075, R19077, R19095, R19084, R19092, R19173, R19302, R19318, R19319, R19326, R19344, R19384, R19402, R19435, R19443 |
| `MidAutumnActivityCtrl` | 中秋活动 | R19157 |
| `AdvCtrl` | 皇陵探险 | R11064, R11076, R11081, R11085, R11086, R11087, R11088, R11090 |
| `PropitiousActivityCtrl` | 祈福活动 | R19061 |
| `WarlordsKfCtrl` | 跨服群雄逐鹿 | R14270, R14280, R14282 |
| `GzlCtrl` | 战令 | R19159, R19161 |
| `KfLolCtrl` | 跨服段位赛 | R14306, R14309 |
| `SongliGifCtrl` | 送礼 | R31602, R20302, R20402 |
| `SwdCtrl` | 跨服夺宝竞技(Swd) | R14214, R14219, R14223, R14225 |
| `ActBsCtrl` | 活动BOSS | R19204 |
| `YsEctCtrl` | 异兽活动 | R20111 |
| `DzrCtrl` | 演武场(Dzr) | R31803, R31805, R31807, R31816, R31821 |
| `DgnCtrl` | 地宫(Dgn) | R12602, R12603 |
| `ElrCtrl` | 幻境探索(Elr) | R20602, R20606 |
| `BackRwdCtrl` | 回归奖励 | R19353 |
| `SiegeCtrl` | 攻城战 | R31883, R31884, R31885, R31893, R31920, R31922, R31924, R31926, R31927, R19411 |
| `HAtticCtrl` | 阁楼·星天赋 | R12802 |
| `SbCtrl` | 神兵(Sb) | R20801 |
| `CombSerCtrl` | 合成助力(CombSer) | R19503, R19504, R19513 |
| `SymbolCtrl` | 兵符(Symbol) | R20921 |

> `R12011` 不在上表：它是 `S12066` 的应答（见第 2 节备注）—— `send.json` 里没有 12011 对应的 S 定义，所以按“无同号 S”的判定会误归类为推送。
> `R14101 / R14120` 同理，它们是 `S14101 / S14120` 的应答（`send.json` 也没有定义请求体，属空包请求）。

## 二阶请求（由进场响应的处理函数再次触发的 S）

这类请求**不在** `REQ_DATA_CTRL_GROUP` 的直接链路上，只有服务端回了对应 R 之后才会发出（多数还带等级/状态条件）。服务端按顺序回包即可自然触发，但要知道它们存在，便于验证“包是否发全”。

| 触发条件（R） | 后续 S | 常量 | 条件（逆向结论） |
|---|---|---|---|
| R12011 (RoleCtrl 角色数据) | **S19158** | S19158/R19158 | `reqGzlInfo(lev)`：`lev >= EFunOpenLevel.crossFight(=10)` 且一次性标志 `_sGzl` → `GzlCtrl.sd19158()` 拉战令信息 |
| R12011 | **S12310** | S12310/R12310 | `reqDbgInfo()`：一次性标志 `_sDbg` → `RechargeCtrl.sd12310()` |
| R20000 (HeroCtrl 武将列表) | S20700 | S20700/R20700 | `sd20700`：`lev >= 神器开启等级`(`open_lev` 配置) 且一次性标志 `_reqAS` |
| R14326 (KfLolCtrl 跨服段位赛状态) | S14301 | — | `status` 为真时附加 `send14301(sys_type=2)`；另外 `reqDataBeforeEnter` 已发 `sys_type=1` |
| R20601 (ElrCtrl 幻境探索) | S20612 | — | `reqDataBeforeEnter` 也会直接发，属重复拉取 |
| R31801 (DzrCtrl 演武场) | S31811 | — | 数据合并后补拉 |
| R11150 (SymbolCtrl 兵符周数据) | S11152 | — | 条件：`needDetail` 或兵符界面可见（`floor_id=cur_id`） |
| R11030 (ETCtrl 远征基础) | S11033 | — | 助战位设置链路（`assist_role_id/assist_pos`） |
| R11101 (SettingCtrl 系统设置) | S11102 | — | 存在 `m_settingInfo` 时回存设置（`{content:json}`） |
| R18000 (GuildCtrl 军团基础) | S18014 | — | 军团信息处理后补拉 |
| R11060 (AdvCtrl 皇陵) | S11075 / S11063 | — | 有 `hero_list` 时才继续（`hero_id` 参数） |
| R11801 (FriendCtrl 好友列表) | S10413 | — | 经 `ChatCtrl.send10413`（需 `roleData`），聊天频道相关 |
| R11330 (YsyjCtrl 印记) | S11337 | — | 数据合并后补拉 |

> 说明：以上为静态调用链推导，具体条件分支以对应 handler 的原文为准；服务端无需特殊处理，只要按表回包即可。

## 疑点与实现注意事项

1. **`S12066` 没有定义响应结构（`R12066` 在 `recv.json` 中不存在，也没有任何 `addNetEventListener(R12066)`）**，但 `RoleCtrl.regNetLit` 注册了 `R12001/R12002/R12003/R12011/R12064/R12067/R12072/R12096`。结合 `RoleInfo.update()` 的字段与 `R12011` 完全对应（`rid/name/lev/gold/exp/vip_lev/…`），判定 **S12066 的应答就是 R12011**。这是全链路最关键的推断点，建议抓一次真机包确认。
2. `R12001/R12002/R12003` 都是 `{attrs:array}` 的属性增量同步，且 `RoleCtrl.updateAttr()` 里有 `if(this.roleData)` 保护 —— **在 R12011 之前推属性增量会被直接丢弃**。
3. `S14105`、`S11201` 只在 `FINISH_AUTO_DATA_CTRL_GROUP` 的 `finishAutoConnect()` 链路里出现：`HangupCtrl.finishAutoConnect -> prepareMoveMonsPoint -> executeMoveToMonsPoint -> finishQuickProcess -> sendMsg(S14105)`，属于**断线重连续挂**路径，不是首次进场。
4. `HangupCtrl.regNetLit` 用的是 `aNetLit(...)` 而不是 `addNetEventListener(...)`（同一个方法的不同封装名），`LoginCtrl`/`RoleCtrl` 等用后者。做静态搜索时两种都要扫，否则会漏掉挂机全部 12 个 R。
5. 大量控制器用**等级门控 + 事件补拉**：`reqDataBeforeEnter` 时若 `roleData` 为空只挂 `update_role_data` 监听，若等级不足只挂 `update_role_attribute` 监听。触发的等级来自 `GlobalConst.EFunOpenLevel`（客户端硬编码，服务端不用管），但**触发依赖 R12011 / R12001-12003**。
6. `send.json` / `recv.json` 中 `S14101`、`S14120`、`S12066`、`S12390`、`S14271`、`S14273` 等**没有请求体字段**（空包），但 `recv.json` 里有完整响应结构；服务端实现时按 recv 结构回即可。
7. `ShopCtrl.reqDataBeforeEnter` 会连发 12 条 `S12100`（12 种商店类型）与 5 条 `S12110`；`RankCtrl.sendMsg` 连发 14 条 `S15001`。**服务端必须能承受进场瞬间 ~150 条请求的突发**，且建议都回，否则对应页签空白。
8. `RankCtrl.sendMsg` 用 `this.isSend` 做了一次性保护，`AcvCtrl.sendMsg` 同理；`SiegeCtrl`/`GACtrl`/`SbCtrl`/`BFaCtrl` 的 `sendMsg` 就是它们的进场请求入口（被 `reqDataBeforeEnter` 在等级达标后调用）。
9. `DesenoActivityCtrl` 里 `S30611` 的应答处理带条件：`on30611=function(t){var e=t.netData;e&&0!=e.status&&this.m_curModel.sd30611hdr(e)}` —— `status==0` 时客户端忽略，等于“活动未开启”。
10. `GlobalCtrl` 既不在 REQ 组也没有 `reqDataBeforeEnter`，且 `regNetLit=function(){NetMgr.gInst()}`（空）—— 全局常量（`gConstVByK`、`gConstInfoCfg("open_level")`）不来自 WebSocket，来自本地配置表。
11. 客户端在收到 R10006 后才注册进场请求；`S10006` 之前发任何 S 都会被 `NetMgr.sendMsg` 丢弃（未连接）或无人监听。
12. `DailyDungeonCtrl.reqDataBeforeEnter` 的 `S11004` 分两段：先同步发 `type=2,5,3,6,4`，再按等级决定 `type=7`（`EFunOpenLevel.fairyland=75`）；等级不足时挂 `update_role_attribute`，升级后再补发。
13. `RoleCtrl.on12011` 结尾会调用 `reqGzlInfo(lev)` / `reqDbgInfo()`，它们**不是本地配置读取**而是二阶网络请求（`S19158` 战令、`S12310`），见“二阶请求”一节。
14. `NetMgr` 构造函数自行注册了 `R10010`（心跳回包）与 `R10012`（开服时间），不在任何控制器里；做“R 监听清单”静态扫描时按控制器扫会漏掉这两个。
15. 压缩器把部分大数写成科学计数法：`EmailCtrl.send16000=function(){this.snMsg(16e3)}`（= 16000）。做协议号文本匹配时必须支持 `[0-9]+e[0-9]+` 形式，否则会漏掉 `S16000`。

## 附录 A：进场链路原文片段（每段 ≤300 字符）

| 说明 | 位置 | 原文 |
|---|---|---|
| 12066 闸门 | RoleCtrl.reqDataBeforeEnter -> send12066 | `.prototype.send12066=function(){var t=NetMgr.gInst(),e={};t.sendMsg(NProtoNum.S12066,e)}` |
| 12011 -> 触发 update_role_data | RoleInfo.update 末尾 | `RoleCtrl.gInst().getCurlModel().sendEvent(GlobalConst.update_role_data)` |
| 挂机基础包 | HangupCtrl.reqDataBeforeEnter | `.prototype.reqDataBeforeEnter=function(){this.reqHangupBaseInfo(),this.sd14120()}` |
| 挂机 R 注册（aNetLit 写法） | HangupCtrl.regNetLit | `this.aNetLit(NProtoNum.R14101,this.recvHangupBaseInfo,this),this.aNetLit(NProtoNum.R14103,this.recvHangupAwards,this)` |
| 背包 | BackpackCtrl.reqDataBeforeEnter | `.prototype.reqDataBeforeEnter=function(){this.send17000Msg(BackpackConst.storageTypeGroup.backpack),this.send17000Msg(BackpackConst.storageTypeGroup.godAnimal)}` |
| 背包发送体 | BackpackCtrl.send17000Msg | `send17000Msg=function(t){var e=NetMgr.gInst(),i={};i.storagetype=t,e.sendMsg(NProtoNum.S17000,i)}` |
| 武将 | HeroCtrl.reqDataBeforeEnter | `.prototype.reqDataBeforeEnter=function(){this.send20000(),this.sd20063(),this.sd20901(),this.sd20902()}` |
| 布阵 | EmbattleCtrl.reqDataBeforeEnter | `this.send14012(EmbattleConst.embattleType.base,EmbattleConst.embattleSecType.hangup)` |
| 商店 | ShopCtrl.send12100 | `.prototype.send12100=function(t){var e=NetMgr.gInst(),i={};i.type=t,e.sendMsg(NProtoNum.S12100,i)}` |
| 排行榜 14 连发 | RankCtrl.sendMsg | `this.isSend||(this.isSend=!0,this.send15001(RankConst.RankType.campagin,1,1),this.send15001(RankConst.RankType.runningMan,1,1),...)` |
| 设置 | SettingCtrl.reqDataBeforeEnter | `.prototype.reqDataBeforeEnter=function(){this.reqGetSysSetInfo()}` |
| 断线重连补拉 | LoginCtrl.handleAfterReconnect | `for(var t=0;t<GlobalConst.FINISH_AUTO_DATA_CTRL_GROUP.length;t++){var e=GlobalConst.FINISH_AUTO_DATA_CTRL_GROUP[t];e&&e.gInst().finishAutoConnect()}` |

## 附录 B：复现方法

```powershell
$f="$w\apk_src\assets\game\js\main.min_e2686cb9.js"
$t=[System.IO.File]::ReadAllText($f)
$t.Substring(3291253,10057)   # GlobalConst 全部控制器数组
$t.Substring(4635273,400)     # enterMain()
$t.Substring(953490,180)      # registerAllNetLinstener()
```
本仓库工作目录下的 `tmp_re/` 保留了本次分析的批量提取脚本与中间产物，可直接复跑：

- `tmp_re/lib.js`：加载 5.7MB bundle + 正则上下文/行号工具
- `tmp_re/analyze3.js` → `tmp_re/out/full.json`：控制器 → `regNetLit` 的 R 表 + `reqDataBeforeEnter` 调用链的 S 表（带参数绑定求值）
- `tmp_re/classify.js` → `tmp_re/out/classify.json`：进场 / 重连 / 懒加载三分类
- `tmp_re/analyze5.js` → `tmp_re/out/handlers.txt`：每个 R handler 的校验分支摘要
- `tmp_re/analyze6.js` → `tmp_re/out/chain.txt`：二阶请求（响应触发再发请求）
- `tmp_re/rows2.js` + `tmp_re/makedoc.js`：生成本文档
