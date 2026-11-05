# 困难塔奖励写入上限与经济来源（2026-11-06）

持续目标active。分支`codex/hard-tower-reward-bounds-20261106`，基线`6ed1d29`。

1. [x] 新30项旧逻辑基线28失败/2已拒绝，`hard-tower-reward-bounds-baseline02.log`22147.7107ms。R17000/R17001的实例ID和数量为有符号int32，旧奖励可累加越界，编码器截断；资源余额可超过12011 uint32；原有坏SQL钱包/背包可被暖缓存遮蔽。两项坏钱包购买本来因不足而拒绝。首次冷来源仅卸载单模块，最终基线改为实际新Player冷加载，未以模拟卸载冒充冷会话。
2. [x] 困难挑战/扫荡/宝箱及购买先共用既有assertEconomicState校验真实SQL与pending钱包/背包（购买只查钱包），并绑定后台/其他事务保存守卫。奖励在原事务内做经济后置检查，变更普通资源不得超过uint32、经验仍保留安全整数/int64范围；新增或改量的背包项数量和实例ID不得超过2147483647。未变更的合法旧高资源保留，实例耗尽拒绝新建但仍允许合法现有堆叠，跨两类挑战奖励、战报和永久权益同一事务回滚。
3. [x] 最终新增40项；相关652/0，`hard-tower-reward-bounds-related01.log`37586.3046ms；全仓13517/0，无跳过，`hard-tower-reward-bounds-full01.log`150285.9722ms。含三种奖励实际溢出/精确边界及冷持久、重复资源别名/经验、21组经济坏源、分配器耗尽、9组部分SQL故障及精确重试、未变更旧高余额/不安全经验。
4. [x] 新原生`--hard-tower-reward-bounds`独立21250/21251和SQLite。`hard-tower-reward-bounds-native02.log`暖/同角色停服冷通过，目录`server/data/runtime-verification/hard-tower-reward-bounds/optimization-1793909293850`，暖`bounds-browser-1793909295137`、冷`bounds-browser-1793909312593`。独立超限角色真实宝箱按钮拒绝2147483148+500，SQL/权益不变；正常角色暖坏SQL负堆叠被真实按钮拒绝，不覆盖，修复后原鼠标精确发500至2147483647，真实R17000保留最大值；冷同角色保持600元宝/该数量/10及20历史，重复控制器领取拒绝。两report passed true、错误/原生异常/网络失败数组全空，暖超限/坏源/精确领取和冷历史截图已实看；两report实际17000均含精确最大值。
5. [x] 首原生已通过SQL拒绝/精确值，但工具误期望增量17001；核BagModule实际全量17000后修正抓包断言重跑，未改客户端或放宽数量断言。原购次`hard-tower-reward-bounds-purchase01.log`暖冷通过，目录`hard-tower-purchase/optimization-1793909329374`，继续20/30/50、第四次拒绝、已购扫荡不重扣及冷500元宝。工具删除两条未用旧helper，语法检查后不无故重跑。
6. [x] 文档资源1222/0、工具语法与diff通过。实施fa45e01，合并bf7e120；实施分支与origin/main已推送，ls-remote核对一致。

在server目录：

```powershell
node --test tests/hardTowerRewardBounds.test.ts tests/hardTowerRewardConfig.test.ts tests/hardTowerReplayAuthority.test.ts tests/hardTowerTeamAuthority.test.ts tests/hardTowerProgressAuthority.test.ts tests/hardTowerQuotaAuthority.test.ts tests/hardTowerWorldClock.test.ts tests/hardTower.test.ts tests/dungeonEconomy.test.ts tests/rank*.test.ts tests/towerSettlement.test.ts tests/towerBuffs.test.ts tests/hardTowerPurchaseClient.test.ts tests/runningManClientEvents.test.ts
node --test tests/*.test.ts
node tools/runOptimizationAcceptance.cjs --hard-tower-reward-bounds
node tools/runOptimizationAcceptance.cjs --hard-tower-purchase
```

正式实例、数据库、系统时间和客户端不动；新增边界仅作用于困难塔相关变更，未声称已统一修正所有其他玩法的int32背包上限。
