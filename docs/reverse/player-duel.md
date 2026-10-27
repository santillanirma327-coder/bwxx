# 玩家切磋 14030

2026-10-28，负责人 Codex，分支 `codex/player-duel-audit-20261028`，起点 `1d2254b`，业务 `46c8af1`，合入 `8ed5c29`。业务实现、全量及原生验收完成。

## 范围与原端依据

- 玩家详情 `RoleInfoUi.cp15` 真实按钮调用 `FriendCtrl.send14030Msg(id)`；S14030 只有 int64 id。R14030 返回 res/msg/record_id，成功后原端切回战斗页。
- `main.beautified.js:11690` 的 `ERoundFightType.chanllage`（枚举值2）处理切磋胜负；实时 record_type=0 才进入切磋结果，正值进入录像结果。成功包必须先于14002。
- 复用真实战斗引擎、双方实际主阵容、神兵和PvP属性。在线取内存未落盘状态，离线取同区真实存档；双方投影隔离，不奖励、不扣费、不消耗擂台次数、不修改双方成长/血量存档。
- 原端无在线邀请/同意协议，采用可挑战离线主阵容的本地兼容策略；不额外加入好友/黑名单门槛。不存在、跨区、自身、损坏/空阵容拒绝。协议与可见入口不能证明原服数值或门槛完全相同。
- 预计文件：playerDuel.ts、modules/index.ts、playerDuel.test.ts、playerDuelBrowserAcceptance.cjs及本记录；共享入口文档在合入阶段集中更新。

## 验收条件

专项：安全ID、在线/离线真实双方、阵容和链接互斥、当前PvP属性、真实输赢/动作/血量、双方存档和脏标志无变化、保存失败事务回滚、战报冷恢复/回放/统计/跨区隔离。

原生：独立19470/19471、runtime-verification/player-duel/专用库与客户端。鼠标点详情切磋，自然播放至结果、统计/回放、世界分享可点击录像及重启后战报查询。实际查看截图，核对派发/资源错误，退出后只停止自有服务。

## 实现与发现

- 新增独立PlayerDuelModule，不套用擂台扣次/积分/奖励。线上内存和离线数据库均用previewPlayer隔离，再交原战斗引擎；双方宝器/PvP属性保留，原玩家不脏、不写库。对手ID避开我方所有实例ID，避免双方hero#10或我方#90000共享血量账本。
- 实时战报先在SQLite事务中保存，成功再发14030→14002。注入insert后失败时事务回滚，不产生开始包或残余战报。14009/14013复用既有同区查询；新连接/新world、实际服务重启均保留原回合快照。
- 实看冷查询截图发现统计双方名称空白：14014仅有s_name/t_name，原rd14014却直接交给需要role_list的窗口。双客户端只在该接收函数构造实际双方名称，既有伤害/神器统计数组不改；`node tools/patch_battle_statistics_client.js`可幂等重放。新增双端4项，修前2失败、修后4通过。
- 普通聊天中的qiecuo_share当前沿用普通文本的内存历史，不宣称分享消息重启后持久；记录本体已持久且可按14009/14013冷读。分享鉴权与冷历史留下一批独立审查。

## 自动回归

在server目录：

```powershell
node --test tests/playerDuel.test.ts tests/battleStatisticsClient.test.ts
node --test tests/playerDuel.test.ts tests/playerInspection.test.ts tests/arenaRecords.test.ts tests/heroLinkState.test.ts tests/privateChat.test.ts tests/publicChatProfile.test.ts
node --test tests/*.test.ts
```

- 起点14030缺处理器，新10项全部失败；最终切磋13/0，双端统计4/0，相关65/0。包含不伪造阵容、同区/安全目标、旧session、羁绊互斥、ID冲突、PvP50%实际伤害、双神器、真胜负、双方存档无变化、失败事务和冷记录。
- 完整2242通过/0失败/0跳过，65.84秒，`server/data/runtime-verification/player-duel-full02.log`；合并版相关69/0，`player-duel-merged01.log`。一次误在根目录执行专项因data/config相对路径失败，已按约定在server目录重跑通过，无生产逻辑修改。协议只读审计585已注册/0重复、184静态候选、409发送表未注册；不等于全游戏完成。交付检查191/0。

## 原生证据与复现

服务/工具均用HTTP19470、WS19471、DB_FILE=data/runtime-verification/player-duel/game01.db、GAME_OVERRIDE_ROOT=data/runtime-verification/player-duel/client01、ACCEPTANCE_OUTPUT=data/runtime-verification/player-duel；无GM时钟修改。

```powershell
node tools/prepareAcceptanceClient.mjs --offline
node src/main.ts
# 另一窗口，同一隔离环境变量
node tools/prepareAcceptanceClient.mjs
node tools/playerDuelBrowserAcceptance.cjs
# 实际退出专用服务并用同库重启后
node tools/playerDuelBrowserAcceptance.cjs --cold
```

- 正常四项通过：`server/data/runtime-verification/player-duel/duel-browser-1793128279079/report.json`。原详情cp15真实鼠标、自然胜利和实际12064回查、原统计按钮、原世界分享按钮、真实链接点击/确认14009、第二客户端挑战在线强方自然失败。
- 服务原PID26260已核启动03:07:47/双端口/库后退出，同库重启PID10976。冷验统计修正后`duel-browser-1793128810628/report.json`通过，最终加双方标签精确断言后`duel-browser-1793129158426/report.json`再通过：等EntityMgr真正进入并自然结束，完整回合和持久统计相同，双方名称可见。战斗与统计截图均实际查看，最终page/派发/资源错误0。重启PID亦核03:15:13/双端口/专库后停止，端口空闲。
- 工具修正：int64证据JSON使用字符串保存；统计Node解码为bigint而非客户端int64对象；先打开原世界聊天选定频道以符合真实从聊天进详情的路径；等待实际战斗结束回调，不能把初始化false当结束。
