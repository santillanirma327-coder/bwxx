# 普通塔奖励写入边界（2026-11-06）

持续目标active。分支`codex/normal-tower-reward-bounds-20261106`，基线`dcc33f8`。

1. [x] 普通type1扫荡和里程碑仍直接调用宽松`grantByDesc`，配置或真实背包达到上限时可能截断；新用例先复现普通塔超限扫荡/宝箱。服务端旧行为1项越界失败。
2. [x] 普通塔11306/11308复用困难塔已验证的奖励描述符完整性、真实SQL/pending钱包背包检查、经济后置uint32和新增背包signed-int32限制；全部在原事务内，异常不消耗普通次数/里程碑证据，重试可成功。普通塔奖励仍支持同一单条/数组/序号描述符形式。
3. [x] 专项新增1项；相关548/0，`normal-tower-reward-bounds-related02.log`33455.3699ms；全仓`normal-tower-reward-bounds-full01.log`13599/0，无跳过，142676.0547ms。普通塔范围、困难塔边界/战报/布阵/次数/日界、客户端事件和经济回归全通过。
4. [x] 文档资源1232/0、语法和diff通过。实施67851de，合并c5bc8d8；实施分支与origin/main已推送。

在server目录：

```powershell
node --test tests/normalTowerStageScope.test.ts tests/dungeonEconomy.test.ts tests/hardTower*.test.ts tests/runningManClientEvents.test.ts tests/hardTowerPurchaseClient.test.ts
node --test tests/*.test.ts
```

正式实例、数据库、系统时间和客户端不动；本批仅复用服务端奖励上限守卫，未扩大到其他副本入口。
