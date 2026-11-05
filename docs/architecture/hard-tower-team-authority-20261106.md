# 困难塔双队布阵来源与持久保存（2026-11-06）

持续目标active。分支`codex/hard-tower-team-authority-20261106`，基线`18639ba`。

1. [x] 新55项基线50失败/5合法旧档通过，`hard-tower-team-baseline.log`。暖缓存遮蔽坏SQL，冷查询会跳过无效位置/英雄，后续购买可覆盖原档；11309保存未落盘就返回成功，部分SQL故障无法在原保存按钮处拒绝。
2. [x] 新`hardTowerTeamStateValidation.ts`加入统一rgman守卫。emb只能对象、只允许44/45队型；各队只允许1至6的规范位置键、正int32数值英雄、每队至多六位、禁止本队及跨队重复。SQL与pending均先校验，不与当前英雄持有情况混淆；缺字段/空对象/部分队/空队及已不持有英雄身份仍合法，metadata保留。查询无res协议不发假空队，原客户端编辑状态保持；购买/保存/后台及登录绑定前共用完整守卫。
3. [x] 11309更新emb与脏标记在commitMutation内同步事务保存，成功后才发res1；部分写失败回滚SQLite及内存旧队并res0，可重试。合法编辑不受单调限制，允许清空某队和改位置。
4. [x] 专项61项，包含三来源48种组合、同步持久成功、部分写失败/重试、五类合法旧队及六组登录/接管修复重试。最终相关450/0，`hard-tower-team-related02.log`25162.5729ms；初全仓`hard-tower-team-full01.log`13309/0、139289.3633ms。
5. [x] 原生`--hard-tower-team-authority`独立21230/21231，`hard-tower-team-native01.log`暖/同角色停服冷通过。目录`server/data/runtime-verification/hard-tower-team-authority/optimization-1793902915529`，暖`team-browser-1793902919327`、冷`team-browser-1793902966887`。原布阵查询拒四类坏SQL且不替换编辑器，真实保存按钮拒绝不触发挑战/扣款/覆盖；修复后真实保存、两队真实败局不奖；同角色冷保留两队/600元宝/永久数据，坏布阵原登录拒绝。错误/网络失败数组全空，坏源、失败结算、冷队及拒登录截图已实看。
6. [x] 最终全仓`hard-tower-team-full02.log`13315/0，无跳过，136129.4305ms；原进度套件`hard-tower-team-progress01.log`暖冷通过，目录`optimization-1793903912925`。文档资源1200/0、工具语法及diff通过。
7. [x] 实施9292bf6，合并6e5282a；已推送实施分支与origin/main，ls-remote核对一致。

在server目录：

```powershell
node --test tests/hardTowerTeamAuthority.test.ts tests/hardTowerProgressAuthority.test.ts tests/hardTowerQuotaAuthority.test.ts tests/hardTowerWorldClock.test.ts tests/hardTower.test.ts tests/dungeonEconomy.test.ts tests/rank*.test.ts tests/towerSettlement.test.ts tests/towerBuffs.test.ts tests/hardTowerPurchaseClient.test.ts tests/runningManClientEvents.test.ts
node --test tests/*.test.ts
node tools/runOptimizationAcceptance.cjs --hard-tower-team-authority
node tools/runOptimizationAcceptance.cjs --hard-tower-progress-authority
```

本批无客户端改动，原生战斗使用既有本服近似敌方，不将其声称为原服数值实证。正式实例与数据库不动；验收仅隔离SQLite、端口与浏览器。
