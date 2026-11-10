# 神器搜寻奖励与费用边界（2026-11-11）

状态：已合main，合并 `0e78c303`。负责人Codex，工作分支 `codex/continuous-capacity-20261110`，起点 `6c4a2ad9`。接续实际31402探针：固定合法100元魂池后堆2147483597→2147483697仍成功；实际160级档缺bonus仍耗次数；负费用-5被Math.max截成1元宝，6000→5999。证据见前批来源验收文档和本机 `continuous-20261111-artifact-search-bounds-probe2.log`。

业务 `4b33e766`、src树 `3445d13ef9d9371f1e1f4b86a5b7e25a9e451746` 与验收分支一致。合并后相同相关命令973/973通过（26142.0832ms，`continuous-20261111-artifact-search-bounds-postmerge.log`）。

本批先补完整配置/数量失败回归，再在既有来源保护及持久事务内校验支付描述符、原102条抽奖池与完整bonus、奖励最终背包signed int32/钱包uint32边界。保留原权重、顺序、随机游标、免费/罗盘/元宝和物理资源入库迁移语义，不借局部修复改奖池或价格。验收包含单抽/十连、配置异常不扣、不丢配额、精确边界、保存失败及原生真实按钮/同库冷恢复。正式环境不在范围内。

## 实现

新增 `artifactSearchRewards.ts`：费用须为完整单条原罗盘1000240或元宝2的loss描述符，数量正整数且不默认截断、忽略后项或换币；当前单/十连两种费用均先验证。完整附赠每条type/label/道具归属/数量/绑定有效；原池102行必须均可读且权重非负、总权重大于0、数量与物品ID有效。没有按坏条目过滤后继续抽、把坏数量变1或把缺bonus忽略。

原循环选取/权重累加/随机序列保持，pool物理道具入库仍沿用原addItem语义，不借修复改变既有登录资源迁移。全部发放后，在原事务内复用钱包上限校验并核所有新增/改量堆数量及实例ID的signed int32；超限连同费用、次数、游标、发奖和无关pending一起回滚。未改量的旧高额堆及安全经验值保持。奖励超限返回明确整理背包提示，内部SQL失败仍统一拒绝，不误导用户把合法上限当坏存档。

## 自动回归

`node --test --test-reporter=tap tests/artifactSearchRewardBounds.test.ts` 初始51项旧3通过/48失败（1096.6519ms，`continuous-20261111-artifact-search-bounds-baseline.log`）；最终57项，包含单/十连精确signed上限、24项四费用坏数量、10项附赠完整性、9项池边界、空池、钱包别名合计/经验、分配器、3处SQL部分写入、额外费用/错误币种和完整102条原种子十连结果。初始3项通过仅原部分写事务回滚，不代表坏配置安全。

相关 `node --test --test-reporter=tap tests/artifact*.test.ts tests/generalEconomy.test.ts tests/heroMethodEconomy.test.ts tests/welfareRewardBounds.test.ts tests/hardTowerRewardBounds.test.ts` **973/973通过**（35551.509ms，`continuous-20261111-artifact-search-bounds-related.log`）。完整 `node --test --test-reporter=tap tests/*.test.ts` 最终 **14036/14036通过，0跳过**（144175.0041ms，`continuous-20261111-artifact-search-bounds-full-final.log`）；前轮14036/0亦通过，末轮另验证玩家可处理的明确超限提示。所有日志在本机忽略的 `server/data/runtime-verification/`。

## 原生暖与实际停服同库冷恢复

`node tools/runOptimizationAcceptance.cjs --artifact-search-reward-bounds` 使用21310/21311、独立库/客户端/输出。最终 `continuous-20261111-artifact-search-bounds-native-final.log`、`artifact-search-reward-bounds/optimization-1794332167459` 完整NATIVE_OK，暖2/真实停服同角色冷1，两个report passed，page/native/request错误空，SQLite完整性ok。前一native轮亦完整通过。已查看最终超限提示和冷保持截图。

- 没有改奖池：累计游标1之后原102条下一抽恰为14040010碎片2个。真实免费鼠标在2147483646时拒绝，SQL、配额、游标、6000元宝及成功通知保持。
- 合法2147483645+2精确2147483647，完整5000锻器石附赠同时进钱包。原R17000/PropsCtrl都精确最大值，free_used2、游标2、元宝6000；不是仅用SQL绕过实际协议。
- 实际停服重启同角色后最大碎片和附赠保持；下一原生免费抽按既有种子发物理锻器石20000及附赠钱包5000，碎片不变、游标3/free_used3，无元宝支出。

前批来源原生补验 `--artifact-search-authority`，`continuous-20261111-artifact-search-bounds-source-native.log`、`artifact-search-authority/optimization-1794331975293` 完整NATIVE_OK，暖2/实际冷2，原三免费/罗盘/220元宝、坏源与冷登录拒绝保持；最终同源码复跑 `continuous-20261111-artifact-search-bounds-source-native-final.log`、`artifact-search-authority/optimization-1794332419146` 再次完整NATIVE_OK，暖2/冷2、错误全空，最终正常退出无遗留测试服务。

## 下一项已复现

实际World/Repo/31401隔离探针在固定存档day=2026-11-11、免费3/元宝10已用完时，将仅该测试World时钟从上海2026-11-11 23:59:59推进至2026-11-12 00:00:00，仍回left_free_times=0/left_buy_times=0，且next_free_time仍为刚过的零点。SQL保持不变，回拨同样未写。脚本 `artifactSearchWorldDayProbe20261111.mjs`、`continuous-20261111-artifact-search-world-day-probe.json/log`，未改宿主时钟、正式实例或存档。后续先补世界上海日界/回拨/旧档迁移失败回归，再统一校验与显示时间，不能称本批已完成世界日界修复。持续目标active。
