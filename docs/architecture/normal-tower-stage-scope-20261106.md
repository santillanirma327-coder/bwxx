# 普通塔关卡范围与失败响应（2026-11-06）

持续目标active。分支`codex/normal-tower-stage-scope-20261106`，基线`4b33e08`。

1. [x] 新服务端69项基线47失败/22已通过，`normal-tower-stage-scope-baseline.log`2459.5239ms。共享dungeon_data.baseConfig包含每日/九州/四国等type2至11；原11302/11303/11306按任意ID查询，11306可用普通塔预算给其他类型关卡奖励、增加其历史次数，绕开原玩法路径。11308虽然原表其他类型无pass_award，但意外添加后也可错领。
2. [x] normalTowerRow统一校验正安全整数和真实配置type1，普通预览/战绩/扫荡/宝箱共用；错误关卡在任何真实副本读取、日界迁移或消耗前res0。保持合法type1和11006共享宝箱证据；不凭ID前缀猜玩法、不更改困难敌方近似或跨玩法配置。
3. [x] 原客户端sc11302Hdr/sc11306Hdr不检查res，失败的默认空数据会触发假预览或抹零次数。两份原始客户端字节替换加入早拒绝与错误提示，失败保留缓存、面板、预览和红点。新增12项原函数VM验收，真实旧客户端基线0/12，`normal-tower-stage-scope-client-baseline02.log`184.8943ms。首次测试夹具少一层括号，初基线及相关/full01语法失败，已修后重跑，未将语法失败当作行为证据。
4. [x] 最终新增81项（服务端69+客户端12），相关733/0，`normal-tower-stage-scope-related03.log`44634.4758ms；覆盖十种非普通类型四入口、七类坏ID、正常共享奖励/冷持久及客户端两模式和无缓存失败。最终全仓`normal-tower-stage-scope-full02.log`13598/0，无跳过，173071.3166ms。
5. [x] 新原生`--normal-tower-stage-scope`独立21260/21261和SQLite，`normal-tower-stage-scope-native01.log`暖/同角色停服冷通过。目录`server/data/runtime-verification/normal-tower-stage-scope/optimization-1793910280913`，暖`scope-browser-1793910286646`、冷`scope-browser-1793910310262`。原控制器向预览/战绩/扫荡/宝箱发送真实每日1020001与四国1080001，各拒绝且SQL/实际面板不变；正常20层详情真实鼠标扫荡只增加普通预算与目标层次数，元宝600不变；暖真实宝箱鼠标领取，冷原共享领取历史、正常第二次扫荡持久，重复控制器领取拒绝。两report passed true、errors/nativeErrors/failedRequests全空，暖拒绝/真实扫荡详情/领取和冷历史截图已实看。
6. [x] 原困难塔购次/扫荡`normal-tower-stage-scope-hard-purchase01.log`暖冷通过，目录`hard-tower-purchase/optimization-1793910414502`，保持真实20/30/50、第四次拒绝、已购扫荡不重扣和冷500元宝。文档资源最终1230/0、工具语法及diff通过。实施b45d9c0，合并5c496bf；实施分支与origin/main均已推送，ls-remote核对一致。

在server目录：

```powershell
node --test tests/normalTowerStageScope.test.ts tests/rgmanFailureClient.test.ts tests/hardTowerPurchaseClient.test.ts tests/dungeonEconomy.test.ts tests/hardTower*.test.ts tests/runningManClientEvents.test.ts tests/towerSettlement.test.ts tests/towerBuffs.test.ts tests/rank*.test.ts
node --test tests/*.test.ts
node tools/runOptimizationAcceptance.cjs --normal-tower-stage-scope
node tools/runOptimizationAcceptance.cjs --hard-tower-purchase
```

非法请求经原控制器发送，合法扫荡和宝箱经实际鼠标；未声称非法ID有对应的原生UI按钮。正式实例、数据库和系统时间不动。
