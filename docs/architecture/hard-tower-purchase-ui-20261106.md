# 困难塔原生购次与已购扫荡（2026-11-06）

持续目标active。分支`codex/hard-tower-purchase-ui-20261106`，基线`4f74051`。

1. [x] 独立21200/21201和SQLite、600元宝、免费耗尽且尚未购次。真实加号鼠标点击不弹确认；`hard-tower-purchase-baseline.log`失败于确认框超时，保留原生截图及报告`optimization-1793897761931`。旧UI把已购未用`bTime`当作剩余购买额度，首次购买为0而被挡；报价按已消耗而非已购买档位。已购扫荡还会要求再购买。
2. [x] 两份分发客户端适配现有服务端计数。`bTime`继续代表已购未用次数，新增`buyLeft`来自真实困难配置剩余档位；下一报价按`dTimes+1`且超限为0。困难面板扫荡数显示免费加已购，购买数显示剩余档位。加号固定走困难11307，防旧普通关卡配置误导路由；上限不落入普通购买逻辑。普通塔/四国保持现有路径。
3. [x] 困难行和详情：免费/已购次数直接扫荡；无可用次数但仍可购买时才确认报价并走原自动购次；已购次数不再显示付费扫荡文案。完全耗尽时隐藏扫荡入口。服务端协议、计数、价格和原子提交规则不变。
4. [x] 客户端专项36项，连事件隔离70/0；真实控制器查询/扫荡/购买响应、消费次数不影响下一报价、第三档后持有已购次数仍拒再次购买、旧普通配置残留、普通路径、实际行渲染及已购扫荡均覆盖。最终相关266/0，`hard-tower-purchase-related03.log`，26314.9324ms。
5. [x] `hard-tower-purchase-native03.log`暖/同角色停服冷通过。目录`server/data/runtime-verification/hard-tower-purchase/optimization-1793898658630`，暖`purchase-browser-1793898664797`、冷`purchase-browser-1793898688551`。真实加号和确认鼠标购买20/30/50，第四次拒绝；暖真实详情扫荡消耗一次已购、仍500元宝，冷显示2次可扫/0次可购，再真实鼠标扫荡保持500元宝。两份报告errors/nativeErrors/failedRequests空。三档确认、暖扫荡后、冷计数截图已实看。
6. [x] 世界日界原生复验`hard-tower-purchase-clock01.log`，目录`optimization-1793898248833`，暖/冷通过，clockRestored均true，错误数组空。当前面板将2免费加1已购正确显示3次可扫、剩余2次可购；此前日界文档截图是当时客户端显示口径，不是本批最终口径。
7. [x] 最终全仓`hard-tower-purchase-full03.log`13131/0，无跳过，137380.1041ms；文档资源1176/0，工具语法及diff通过。
8. [x] 实施5238896，合并97071c1；均已推送，ls-remote核对实施分支及origin/main。

在server目录运行：

```powershell
node --test tests/hardTowerPurchaseClient.test.ts tests/runningManClientEvents.test.ts tests/hardTowerWorldClock.test.ts tests/hardTower.test.ts tests/dungeonEconomy.test.ts tests/towerSettlement.test.ts tests/towerBuffs.test.ts tests/rank*.test.ts
node --test tests/*.test.ts
node tools/runOptimizationAcceptance.cjs --hard-tower-purchase
node tools/runOptimizationAcceptance.cjs --hard-tower-world-clock
```

正式实例/数据库及系统时钟保持不变，验收产物在忽略目录。本批不是原服字段语义的实证结论，而是现有协议服务端计数与原客户端的可复现兼容修复；自动购次扫荡提示由VM覆盖，完整暖冷原生覆盖显式加号购买和使用已购次数。

最终实看暖/冷详情截图均不再显示元宝价格；所有剩余购买档位耗尽后持有已购次数仍可扫荡。此前全仓初轮13115/0、补行回归后13125/0也全部通过，最终13131包含新增6项详情可用性与文案回归。
