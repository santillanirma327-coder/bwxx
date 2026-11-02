# 充值概况、拒绝与日重置边界（2026-11-02）

负责人Codex；基线b881668；分支codex/recharge-state-boundaries-20261102；Codex持续目标active。

原12301概况查询进入写事务，日重置及默认充值/钱包档会落盘，还会提交无关pending。12302拒绝正常返回后同样提交本次日修复和无关pending。rollRechargeDay在读取缓存前未独立检查充值/钱包SQL，正常缓存能覆盖坏持久记录；直接首充领奖也未沿用商品发货已有的背包依赖保护。

本批12301及自动概况推送使用previewPlayer，日重置、旧解锁时间迁移仅在视图投影，不创建真实默认档、不提交pending，也不额外推角色全量。登录仍原子持久重置，真正成功的付款或领奖仍在原事务内重算并提交。12302的res0以内部RechargeRejection触发Player回滚，恢复日修复、真实缓存、脏标记与角色列，再只发送原拒绝内容。

rollRechargeDay前检查实际依赖wallet/recharge的SQL与pending，任何使用该共享入口的登录、支付、福利每日奖及概况投影均不以缓存覆盖坏记录。直接首充奖另外检查bag，避免发奖覆盖坏背包。概况遇坏记录给关闭状态（空领奖列表、零解锁时间），不再在失败处理里创建充值默认档。校验复用上一批经济结构规则，未变更奖励、购买资格、充值六/百元解锁和日18元门槛。

23项新增测试覆盖缺档概况/查询只读、存储写失败下的跨午夜投影、实际支付重置6元、四类拒绝和重复领奖、三种坏SQL根类型的登录/查询和具备资格的直接首充奖、部分SQL失败重试。旧版回放隔离b881668的recharge/rechargeState/welfareValidation/welfare/welfareState五文件，23项22失败/1通过，已有奖励事务未被重复称为新缺陷。

相关349/0（6259.7443ms），日志recharge-state-focused.log；基线recharge-state-baseline.log。既有经济测试更新为显式模拟登录初始化，核对只读查询保留昨日SQL、成功操作或登录仍重置，原重启/精确奖励/拒重断言保留。

Windows/Node.js24.22.1，server目录执行：

```powershell
node --test tests/rechargeStateBoundaries.test.ts tests/activityCommonEconomy.test.ts tests/welfareDependencyState.test.ts tests/welfareQueryBoundaries.test.ts tests/welfareEconomy.test.ts tests/welfareDurableState.test.ts tests/snapupSkuIdentity.test.ts tests/welfareRejectionBoundaries.test.ts tests/incomingDshAudit.test.ts tests/activityCommonReadBoundaries.test.ts
npm.cmd test
node tools/runOptimizationAcceptance.cjs --recharge-state
```

原生套件使用独立20160/20161及recharge-state新库/客户端覆盖，验证正常首充一次/重复拒绝、12301和未知商品拒绝不改SQL、坏依赖下概况关闭和支付拒绝，再实际停服同库重启重复；保留全部福利、坏福利根记录回归。本机忽略目录data/runtime-verification保存证据，不提交账号/数据库。完整与原生最终结果补在下方。

本批不等于其他模块登录、VIP/特权其他协议均完成坏档审查。下一批继续充值其余VIP/特权请求和协作者候选；正式实例、时钟和备份保持，长期稳定性暂缓。

最终完整3687/0/0跳过（158287.4985ms），日志recharge-state-full.log。原生正常9项/实际冷9项通过，NATIVE_OK；日志recharge-state-native.log，目录recharge-state/optimization-1793589798450。首充实际成功一次、冷重复拒绝，四经济模块恢复一致；坏wallet/recharge概况关闭且不改SQL。两张月卡已领取截图已实看，页面/资源错误0。

业务01c6a84；提交前fetch协作者仍ac98e01。

主线合并2a5a8f8；合并后运行时/测试/工具与被测分支差异为空，相关349/0（5873.3844ms），日志recharge-state-merged.log。
