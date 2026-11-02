# 福利持久坏记录保护（2026-11-02）

负责人Codex；基线5cf79d5；分支codex/welfare-durable-state-20261102。继续执行Codex内active持续目标，不随本批完成结束。

福利包装层原先只相信Player缓存，SQL中的坏JSON、null或数组会被正常缓存遮蔽，查询或签到成功时写回覆盖原记录。普通充值的月卡累计同样会写福利。本批在福利协议/进场/系统推送及共享充值商品验证中独立检查SQL和pending，先验证后默认建档/跨期修复/奖励；不以坏SQL替换合法pending，也不以合法pending掩盖坏SQL。

新welfareValidation服务验证根结构、签到次数/领取数组、购买次数、月卡、基金、成长礼包和日期字段类型；缺失的旧字段保持合法。合法毫秒到期时间继续由旧迁移归一化。查询遇坏档返回可编码的关闭/空结果，签到已领标记和基金关闭状态明确；九类福利写操作及实际充值拒绝，原SQL数据和updated_at保持。既有成功事务、奖励规则、查询跨期持久化规则未改。本批没有宣称所有查询已只读，也未完成其他模块坏档审查。

旧版回放使用git show 5cf79d5的welfare.ts、welfareState.ts和recharge.ts，并重写依赖到隔离目录；58项中33失败、25通过。通过项包含原有拒绝回滚保护，未将其重复称为新缺陷。当前60项新增测试覆盖坏SQL三根类型下七查询/九写入/实际充值，六种字段坏记录、合法pending、坏pending、旧缺字段与毫秒时间迁移。原始日志位于本机忽略目录server/data/runtime-verification，不提交数据库和账号。

命令在server目录执行，Node.js24.22.1：

```powershell
node --test tests/welfareDurableState.test.ts tests/welfareRejectionBoundaries.test.ts tests/welfareEconomy.test.ts tests/snapupSkuIdentity.test.ts tests/incomingDshAudit.test.ts tests/activityCommonReadBoundaries.test.ts
npm.cmd test
node tools/runOptimizationAcceptance.cjs --welfare-durable
```

相关195/0（4757.8946ms），日志welfare-durable-release-focused.log。首次完整3554/0/0跳过（141433.7788ms），随后增加两项旧档/pending专项，最终完整及原生结果见后续记录。旧版回放日志welfare-durable-baseline.log。

原生套件复用原福利原生工具，并新增隔离模式：20160/20161、welfare-durable目录、新库和独立客户端覆盖。正常角色实际支付81、签到、额外签到、月卡原按钮领取和重复拒绝；坏JSON/null两角色实际登录、七查询、十写入拒绝，停服后同库冷重复。首轮工具对30107等漏传客户端必填id，导致Missing30107；已补原字段，不修改运行时来迁就工具。

下一批继续福利只读查询和依赖模块持久记录边界；未审核活动/跨服候选仍隔离，正式实例/备份不动，长期稳定性暂缓。

原生最终正常4项/实际冷4项通过，NATIVE_OK；日志welfare-durable-native-final.log，目录welfare-durable/optimization-1793588445042。正常精确发奖及冷恢复四模块相等，坏JSON/null原始data和updated_at均保持。冷月卡已领取截图已实看，原拒绝提示可见；页面/资源错误0。

业务9b8f0e6；最终完整3556/0/0跳过（134224.1109ms），日志welfare-durable-release-full.log，包含最终60项新增测试。

主线合并4704e03，合并后运行时/测试/工具与被测分支差异为空；合并相关195/0（3848.315ms），日志welfare-durable-merged.log。fetch协作者仍ac98e01。
