# 困难塔战报来源与分场持久（2026-11-06）

持续目标active。分支`codex/hard-tower-replay-authority-20261106`，基线`1556216`。

1. [x] 新58项基线全部失败，`hard-tower-replay-baseline.log`。暖缓存可遮蔽坏SQL战报引用，引用及已播放进度可被旧缓存覆盖，11305先确认但未同步保存，11312未核录像归属和玩法。
2. [x] 新`hardTowerReplayStateValidation.ts`加入完整rgman来源守卫：最近战斗必须合法层、两个不同正安全整数ID、严格前缀played；历史通关只允许规范层键、两录像和正uint32战力。历史引用/战力不可删改，最近确认不可回退，新战斗引用必须大于旧记录最大ID。SQL、pending、后台保存、登录及接管均保护；缺战报旧档兼容。
3. [x] 11305新分场确认在commitMutation内同步保存，成功后才发res1及14002；部分写失败SQL和内存回滚、res0、不播放，重试及冷重复不二次播放。11305/11312共同校验battle_record真实SQL归属、type32、首角色身份、非空round_list；坏JSON拒绝。新战斗存服务端hardTower层/场次元数据，回放核匹配，不更改14002协议。旧真实记录无此元数据仍兼容，不能据此验证旧记录的层/场次；本批未声称完整验证战斗记录schema。
4. [x] 根据真实协议修正11302/11303坏源返回res0；11301/11310确无res，继续静默拒绝假空数据。专项最终68项，相关518/0，`hard-tower-replay-related03.log`28866.0314ms；最终全仓`hard-tower-replay-full03.log`13383/0，无跳过，152656.0376ms。
5. [x] 原生`--hard-tower-replay-authority`独立21240/21241、隔离SQLite。`hard-tower-replay-native03.log`暖/同角色停服冷通过；目录`server/data/runtime-verification/hard-tower-replay-authority/optimization-1793907378477`，暖`replay-browser-1793907381835`、冷`replay-browser-1793907450069`。原布阵真实保存触发两场真实败局，played已落盘；暖坏battle/null/重复ID/字符串层/坏played经原控制器拒绝、不播放、不覆盖；修复后原结果行真实鼠标两场回放只读。停服冷保留原完整状态/600元宝，再败局产生更大两ID、两确认持久，两行真实鼠标回放仍只读；坏battle原登录拒绝、SQL保留后恢复。两report passed true，errors/nativeErrors/failedRequests全空；坏源、两回放后、冷原对/新对和拒登录截图已实看。
6. [x] 原生工具首次残留else语法错误已修；第二次发现第一场回放后原结果面板正常关闭，工具改用原控制器重新打开后再真实鼠标点第二行，未改客户端或压制异常。原布阵复验`hard-tower-replay-team01.log`暖冷通过，目录`optimization-1793907487349`。
7. [x] 文档资源1208/0、工具语法和diff通过。实施88a4788，合并e3dc0ec；实施分支与origin/main均已推送，ls-remote核对一致。

在server目录：

```powershell
node --test tests/hardTowerReplayAuthority.test.ts tests/hardTowerTeamAuthority.test.ts tests/hardTowerProgressAuthority.test.ts tests/hardTowerQuotaAuthority.test.ts tests/hardTowerWorldClock.test.ts tests/hardTower.test.ts tests/dungeonEconomy.test.ts tests/rank*.test.ts tests/towerSettlement.test.ts tests/towerBuffs.test.ts tests/hardTowerPurchaseClient.test.ts tests/runningManClientEvents.test.ts
node --test tests/*.test.ts
node tools/runOptimizationAcceptance.cjs --hard-tower-replay-authority
node tools/runOptimizationAcceptance.cjs --hard-tower-team-authority
```

本批无客户端改动，原生战斗使用既有本服近似敌方，不声称原服数值实证。正式实例、数据库、系统时间不动。
