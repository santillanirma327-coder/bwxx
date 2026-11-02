# 福利依赖存档保护（2026-11-02）

负责人Codex；基线157a80b；分支codex/welfare-dependency-state-20261102。接续Codex内active持续目标。

上一批福利本体SQL保护和查询只读已经生效，但钱包/背包/充值模块的正常缓存仍能掩盖这些模块的坏SQL。真实SQLite、具备全部资格的签到/月卡/基金/成长礼包等请求，仍可能成功发奖并覆盖坏依赖记录。旧版90项回放中77失败、13通过；10项资格对照在原版及修复版均真正成功，避免把本来无资格的拒绝请求误当保护生效。

本批在welfareValidation内扩展依赖校验：30108读wallet/recharge，30116/30118读wallet；九类福利发奖/购买校验wallet/bag，30104/30115还校验recharge。共享实际充值商品验证保护wallet/bag/recharge。每个模块分别检查SQL和pending，不用一个掩盖另一个。未使用的模块不影响普通只读面板。原有福利本体保护、事务、查询预览、登录迁移和经济规则保持。

检查钱包非负安全整数；背包列表、正数实例/配置/数量、重复实例和next_id碰撞；充值次数、领取列表、时间/金额及特权计数的结构。缺失旧可选字段保持合法，完整背包metadata不重建。校验失败沿用福利关闭查询或res0及实际充值原回滚，SQL原data/updated_at、全部pending、角色列和脏标记保持。

90项新增测试：10个资格成功对照；69个坏SQL根类型下的真正可领取/可付款场景；四个查询依赖；六种字段坏值；合法pending和完整metadata。旧版回放从git show 157a80b隔离welfare/welfareState/welfareValidation/recharge四文件，日志welfare-dependency-baseline.log；当前相关303/0（2063.0792ms），日志welfare-dependency-focused.log。本机证据在忽略目录server/data/runtime-verification，不提交账号或数据库。

Windows/Node.js24.22.1，server目录执行：

```powershell
node --test tests/welfareDependencyState.test.ts tests/welfareQueryBoundaries.test.ts tests/welfareEconomy.test.ts tests/welfareDurableState.test.ts tests/snapupSkuIdentity.test.ts tests/welfareRejectionBoundaries.test.ts tests/incomingDshAudit.test.ts tests/activityCommonReadBoundaries.test.ts
npm.cmd test
node tools/runOptimizationAcceptance.cjs --welfare-dependency
```

原生套件沿用独立20160/20161和新welfare-dependency库/客户端覆盖，正常领奖、七查询SQL不变及根福利坏档链路保持；额外在已登录正常角色依次注入wallet/bag/recharge坏SQL，用真实12302验证不能付款/发货，wallet/bag还验证原可领取基金12304拒绝；每次比对四模块原始SQL，并在finally只恢复本次注入记录。停服同库重启后再次在线注入重复验证。**这不代表冷登录损坏wallet/bag/recharge已被全项目保护**：其他模块登录读写及充值12301/onEnter尚待下一批审查。

完整/原生最终结果见下方。正式实例、原存档、时钟及备份保持；长期稳定性暂缓。下一批检查充值日重置及直接领奖入口，继续保留未审活动/跨服候选隔离。

完整3664/0/0跳过（136898.0974ms），日志welfare-dependency-full.log。

业务0e2140b；原生正常8项/实际冷8项通过，NATIVE_OK，日志welfare-dependency-native.log，目录welfare-dependency/optimization-1793589364383。正常/冷月卡已领取截图已实看，页面/资源错误0。提交前fetch协作者仍ac98e01。

主线合并379b203；合并后运行时/测试/工具与被测分支差异为空，相关303/0（3937.1876ms），日志welfare-dependency-merged.log。
