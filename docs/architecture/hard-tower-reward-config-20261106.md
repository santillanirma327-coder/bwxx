# 困难塔奖励与购买价格配置（2026-11-06）

持续目标active。分支`codex/hard-tower-reward-config-20261106`，基线`85e0556`。

1. [x] 更正钱包夹具后的旧逻辑74项基线72失败/2通过，`hard-tower-reward-config-baseline02.log`23190.2267ms。原宽容奖励解析会跳过缺失/坏描述符，却仍通关、耗扫荡次数或领取标记；缺失/负数/非整数等价格直接Number转换。原高价和Infinity因余额不足被拒绝，本来就通过。首次夹具只设主表gold未设钱包，导致修复重试断言失败，已改成真实钱包1000后重新验证旧逻辑。
2. [x] 新`hardTowerRewards.ts`对困难挑战常规/首次奖励、扫荡奖励及宝箱gain逐条完整验证：必须非空完整gain、已知item或资源、正uint32整数数量、合法物品ID/bind；重复资源别名/同堆叠配置合计不超uint32。保持单条/数组/序号对象及原有数字字符串兼容。发放数必须等于描述符数，异常在原事务回滚，权益保留。挑战在模拟前预检两类奖励；扫荡/宝箱沿用原事务，失败不消耗次数/领取证据、不发奖励弹窗。购买只接受正uint32整数价格，异常不扣款、不增加额度。
3. [x] 最终专项94项；相关612/0，`hard-tower-reward-config-related03.log`38512.82ms。四类奖励入口各20种异常及修复重试、十种价格、全部1200层双类奖励/120宝箱/三真实价格审计，以及三种描述符和资源别名真实冷持久通过。
4. [x] 原生宝箱`hard-tower-reward-config-progress01.log`暖冷通过，目录`hard-tower-progress-authority/optimization-1793908288381`，暖`progress-browser-1793908296476`、冷`progress-browser-1793908335696`；真实领取精确500材料、保留永久历史，冷不重领。原生购买`hard-tower-reward-config-purchase02.log`暖冷通过，目录`hard-tower-purchase/optimization-1793908357267`，暖`purchase-browser-1793908361994`、冷`purchase-browser-1793908390526`；真实加号/确认20/30/50、第四次拒绝、已购扫荡不重扣元宝、冷500元宝及剩余次数精确。四report passed true、errors/nativeErrors/failedRequests全空，暖领取/购次及冷历史/扫荡截图已实看。首次购买命令误写不存在的--hard-tower-purchase-ui被调度器拒绝，未启动实例，改用实际参数重跑。
5. [ ] 首全仓13461/0，`hard-tower-reward-config-full01.log`173493.4683ms。审查补拒绝继承属性资源名（__proto__/toString）、布尔物品ID及无效bind，最终全仓`hard-tower-reward-config-full02.log`13477/0，无跳过，155042.6261ms。
6. [x] 文档资源最终1215/0、diff检查通过。实施08e56d9，合并4579d96；实施分支与origin/main均已推送，ls-remote核对一致。

在server目录：

```powershell
node --test tests/hardTowerRewardConfig.test.ts tests/hardTowerReplayAuthority.test.ts tests/hardTowerTeamAuthority.test.ts tests/hardTowerProgressAuthority.test.ts tests/hardTowerQuotaAuthority.test.ts tests/hardTowerWorldClock.test.ts tests/hardTower.test.ts tests/dungeonEconomy.test.ts tests/rank*.test.ts tests/towerSettlement.test.ts tests/towerBuffs.test.ts tests/hardTowerPurchaseClient.test.ts tests/runningManClientEvents.test.ts
node --test tests/*.test.ts
node tools/runOptimizationAcceptance.cjs --hard-tower-progress-authority
node tools/runOptimizationAcceptance.cjs --hard-tower-purchase
```

本批配置异常在独立内存SQLite的真实113xx处理器注入，不称浏览器注入坏配置；原生回归使用原正常配置与隔离SQLite/端口。未改客户端、实际配置数据、正式实例或系统时间。仅验证当前描述符和配置合计，本批不将其声称为已有背包/钱包余额及最终余额上限的完整保护。
