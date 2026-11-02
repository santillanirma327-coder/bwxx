# 福利拒绝请求的保存边界（2026-11-02）

负责人Codex；基线a765c6a；分支codex/welfare-rejection-boundaries-20261102。本批按用户“我不叫停就一直做”的新指令接续，Codex持续目标active；计划见continuous-development-20261029.md的11月2日执行表。

原WelfareModule.settle无条件提交事务：处理器发送res=0后正常返回，外层仍markDirty并保存全部pending，再推角色资料。因此不存在的月卡、未购买基金、未达条件、重复领取等拒绝请求会保存默认福利/充值档，或把本次跨日/跨月修复和无关pending一起落盘。19项真实SQLite基线测试全部失败。

本批只在福利包装层捕获当前协议res=0，抛内部WelfareRejection触发既有Player事务回滚，恢复缓存、脏标记、角色列并丢弃排队通知，随后只发原拒绝内容。成功路径继续沿用原事务。未修改共享Player服务、奖励数量、付费资格、签到/月卡和基金规则。坏SQL保护与只读查询仍是下一批，不能将本次拒绝回滚当作这两项已完成。

19项新增测试覆盖30102/30103/30104/30107/30114/30115/30117/30119/12304，分别核对首次无档和历史跨期档，SQL全部行、真实缓存、角色列及dirtyCount相等；拒绝后无saveModule调用，原pending可正常重试保存。原有测试同步重取回滚后的真实缓存，并明确拒绝不提交充值跨日修复、正常12301观察仍重置。

验证在server目录、Node.js24.22.1：

```powershell
node --test tests/welfareRejectionBoundaries.test.ts tests/welfareEconomy.test.ts tests/snapupSkuIdentity.test.ts tests/incomingDshAudit.test.ts tests/activityCommonReadBoundaries.test.ts
npm.cmd test
node tools/runOptimizationAcceptance.cjs --welfare-rejection
```

相关135/0（2157.219ms），完整3496/0/0跳过（145857.2961ms）。本机忽略目录data/runtime-verification下保存welfare-rejection-baseline.log、welfare-rejection-focused.log、welfare-rejection-full.log；原生结果另补。工具使用独立20160/20161、新库、隔离客户端覆盖和实际停服同库重启，不操作正式实例。

过程：首个代码草案使用Node strip-only不支持的参数属性，已改显式字段并通过相关和完整回归。原生工具首轮误把支付后额外签到视为应拒绝、报告也未转换BigInt，已修为先合法领取再核重复，并在输出中将BigInt转为字符串；首轮不计验收，且只清理核实属于本次工具的进程树。

最终原生正常2项/实际冷2项通过，NATIVE_OK，日志welfare-rejection-native-release.log；证据目录welfare-rejection/optimization-1793587982562。实际原客户端支付81、签到、额外签到及月卡原领取按钮成功；九种重复/无资格请求保持SQL经济和标记不变，冷恢复welfare/recharge/wallet/bag逐字段相等。正常和冷截图均已实看：月卡已领取，正常拒绝提示可见；页面/资源错误0。报告文件写失败也会finally关闭浏览器，node --check通过。

业务48f7c12；原生工具最终输出清理修改只涉及finally关闭浏览器，运行时与完整回归一致。

合并d35b99c后代码与被测分支运行时差异为空；合并相关135/0（3023.6476ms），日志welfare-rejection-merged.log。协作者fetch仍ac98e01。持续目标不随本批发布结束，下一批福利坏SQL保护。
