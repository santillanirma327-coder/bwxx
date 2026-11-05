# 困难过关斩将世界日界计划与验收（2026-11-06）

持续目标active。分支`codex/hard-tower-world-clock-20261106`，基线`1ef90bd`。

1. [x] `getRgmanSave`直接读取宿主年月日且任何day不等就重置，忽略world.now；纯读/榜单快照可能改每日次数，世界日界不能正确推进，较新存档日期也会被回退。新增8项基线全部失败，`hard-tower-clock-baseline.log`。
2. [x] `getRgmanSave(player)`为不推进日界的读取；只有显式world.now可按上海日期推进。所有困难面板/挑战/扫荡/购买/领奖/布阵/录像入口传当前世界时间；缺日期初始化，旧非补零日期只在显式入口规范化，同日不重置，回拨不回退。永久层、宝箱领取、布阵、战报及metadata保留。榜单投影不再受宿主日期触发次数清零。
3. [x] 专项8项、相关196/0，`hard-tower-clock-related01.log`；涵盖UTC/洛杉矶/上海三个进程时区、上海零点前后、购买20元宝及冷读取、旧日期迁移和回拨后满额购买拒绝。经济fixture按已有world.now初始化困难日期，保持故障注入在同一天的原断言。
4. [x] 全仓`hard-tower-clock-full01.log`13061/0，无跳过，117844.2304ms。
5. [x] 原生`--hard-tower-world-clock`独立21190/21191，真实困难面板/原控制器购次、回拨保护、同角色停服冷持久。首轮fixture使用已过去的零点，客户端入场自动查询先在当前真实日正确重置，故“零点前应耗尽”的测试前提不成立；改用隔离实例的下一个上海零点完整重跑，不改生产规则或系统时钟。最新暖/冷日志 `hard-tower-clock-native05.log`，报告目录 `optimization-1793896895563`。
6. [x] 客户端两份分发文件增加 `RunningManUi.updateData` 类型/当前模式过滤，新增34项VM回归；相关230/0、全仓13095/0。原生暖/冷两轮均通过，错误数组和网络失败均为空，隔离世界时间已恢复；关键截图已实看。
7. [x] 文档资源1168/0，工具语法及diff通过（客户端原CRLF需cr-at-eol）；实施226e263/426ff22、合并d132120已推送origin/main并ls-remote核对。

验收命令（在server目录）：

```powershell
node --test tests/hardTowerWorldClock.test.ts tests/hardTower.test.ts tests/dungeonEconomy.test.ts tests/towerSettlement.test.ts tests/towerBuffs.test.ts tests/rank*.test.ts
node --test tests/*.test.ts
node tools/runOptimizationAcceptance.cjs --hard-tower-world-clock
```

日志在忽略的`server/*.log`，SQLite/报告/截图在忽略的`server/data/runtime-verification/`。正式实例、正式数据库及系统时钟保持；时间验收只通过隔离服务的GM世界偏移，并在每轮结束恢复。原生购买按钮的旧字段语义单独待复现；本批只声明原控制器购次通过，不声明已修复该按钮。

原生失败与修复证据：`native02/03`已通过日界业务断言，但购次后的角色刷新会触发秘境type7，`RunningManUi`收到共用EVT1后误改模式并渲染秘境条目，访问缺失first_award抛错。没有用默认空奖励掩盖；两份客户端各增加当前困难模式及普通/四国类型过滤，34项基线全失败后全通过。最终`hard-tower-clock-full02.log`13095/0、131350.9435ms；`hard-tower-clock-related02.log`230/0。

原生最终目录：`server/data/runtime-verification/hard-tower-world-clock/optimization-1793896895563`，暖`hard-clock-browser-1793896901092`、冷`hard-clock-browser-1793896923525`。两份report passed/clockRestored均true，errors/nativeErrors/failedRequests均空；截图已实看零点前0/0、跨日2/0、回拨及冷2/1与580元宝。截图等待异步通知后关闭无关弹窗，并检查困难模式未被秘境通知替换。
