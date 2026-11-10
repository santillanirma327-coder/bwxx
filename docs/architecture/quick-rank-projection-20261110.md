# 速战榜独立角色信息读取（2026-11-10）

状态：实现、专项、全量、原生暖冷、300定向负载及主线集成复验通过。负责人Codex，分支`codex/continuous-capacity-20261110`，起始主线`139cce0`，持续目标active。

已有实际World/Repo/14105/type10观测：快速作战成功、全局计数1，健康时总数1；无关pending英雄损坏后总数0但自身名次/次数仍1，修复英雄后总数恢复1，查询SQL不变。空速战榜也仍调用一次完整战力/副本投影。证据`server/data/runtime-verification/continuous-20261110-quick-rank-world-baseline.json`。

任务范围：为`rankSnapshots.ts`/`world.ts`增加角色行只读范围，沿用分离视图的按需外观读取，type10仅消费角色信息；无参与者时跳过角色投影。`rankQueryBatch.ts`/`rank.ts`复用同批网络读取，当前活动周期及真实全局参与次数仍由原服务读取，保持top200、分页、自身分值、原缺省形象及膜拜标记，不变更资格、费用、奖励或结算。

先在已有真实World速战测试中补实际14105后的坏英雄、空榜精确包/零角色投影，以及有参与者时只读外观三项失败基线。再补角色快照的行/外观隔离、在线/失败保存保留和离线边界、网络批次，扩展隔离原生快速作战和排名暖冷验收；定向300负载必须有真实14105参与、核全局/个人SQL并逐角色冷查，最终全量和集成后复验通过才同步主线。

改前命令`node --test --test-reporter=tap --test-name-pattern='quick rank keeps|quick rank with no|quick rank after' tests/quickActivity.test.ts`，0/3（555.0006ms），分别失败于合法参与者总数0、空榜投影1、只读限制后总数0；日志`server/data/runtime-verification/continuous-20261110-quick-rank-baseline.log`。

定向工具增加type10（限定cultivated），仅其隔离服务显式OPEN_TIME=0使用原固定上海周本地活动，正式启动配置不变。登录后每角色实际发送一次14105并用19043核个人次数1，不直接种入排名；混合阶段核total=min(人数,200)、自身次数1/真实RID稳定名次，保存后核当前区全局score和个人start/times/claimed，冷登录后逐角色实际查type10。默认type2/3/26行为保持。

工具专项11/0（754.5474ms），包含实际区号和个人/全局计数损坏拒绝。双角色3秒type10烟测passed=true，2次实际14105、2场战斗、SQL完整性ok、个人/全局各2及冷登录/冷榜各2通过，目录`server/data/runtime-verification/mixed-capacity/run-1794278259109`。工具及失败回归提交`7435e39`，尚未将未完成结果合入主线。

## 300改前基线

命令`node tools/mixedCapacityBench.mjs --levels 300 --seconds 30 --profile --fixture cultivated --rank-type 10`，目录`server/data/runtime-verification/mixed-capacity/run-1794278339563`，实际退出1，于`2026-11-10T02:43:45.885Z`结束、passed=false。300次实际14105和19043个人参与核验已完成；随后304项失败：HTTP2、15001超时235、14002超时50、10010超时15、指标控制超时1、优雅停服超时1。serverErrors日志0不能视为通过；没有有效混合阶段、落盘核验或冷恢复，不比较其p99或收益比例。只由工具结束自启隔离服务，正式实例和系统时钟未操作。

## 实现及验证

`profile`范围只捕获分离的角色行，外观按原只读预览机制按需克隆，不触碰战力/副本或其他进度；空参与列表不创建角色投影。type10加入已有同步读取批次，复用同批角色视图，参与次数/周期仍逐查询走原服务，不跨批缓存成绩。原完整/战力快照、资格、费用奖励和结算未改。

- 相关命令`node --test --test-reporter=tap tests/rank*.test.ts tests/quickActivity*.test.ts tests/capacity*.test.ts tests/fightCapacityProjection.test.ts tests/clonePlainSave.test.ts tests/heroPreviewCopy.test.ts tests/hangupChapterProjection.test.ts`，318/0（3091.6069ms），日志`server/data/runtime-verification/continuous-20261110-quick-rank-related.log`。涵盖三项原失败、在线未标记行/外观变化与隔离、29999/30000ms离线边界、初次行克隆失败/身份匹配重试、失败保存及成功释放、同批精确自身计数与后续批次刷新、205名参与者的top200/分页/榜外自身名次，以及既有资格/收费/奖励/事务/结算回归。
- 全量`node --test --test-reporter=tap tests/*.test.ts`实际退出0，13690/0（131825.1515ms），日志`continuous-20261110-quick-rank-full.log`。
- 原生`node tools/runOptimizationAcceptance.cjs --rank`最终实际退出0、NATIVE_OK，目录`server/data/runtime-verification/rank-query/optimization-1794279506271`，暖报告`rank-query-browser-1794279507167`8项、真实重启冷报告`rank-query-browser-1794279534006`7项通过；errors/nativeErrors/resources全空，server.log ERROR行0。
- 已实看冷`05-native-quick-rank.png`：实际快速作战鼠标按钮建立owner1/target2，免费/免费/50元宝精确；活动面板真实排行榜按钮显示榜首2次、本人1次、名次2且角色模型/外观正常，查询后个人/全局SQL保持。原战力/主线/炎山/头像/真实成长及冷持久同时通过。

两次原生脚本失败均保留证据：`continuous-20261110-quick-rank-native.log`夹具误将铜钱-2当元宝，第二次付费被正确拒绝；改用RES_ATTR字典补足元宝-3。`continuous-20261110-quick-rank-native-funded.log`已正常显示榜单，但脚本误等两个普通列表项；实际客户端独立展示榜首、普通列表仅1项，按真实源码/截图改为核first_data、榜首标签和自身标签。这两次不计作业务失败基线，不改扣费或客户端来迁就脚本。

## 300改后定向负载

业务`dadf2a7`，运行时树`eb761f69aef1b831d1c7fcef4f37701d89098336`。相同工具/夹具/命令，目录`server/data/runtime-verification/mixed-capacity/run-1794279751381`，实际退出0，于`2026-11-10T03:07:36.896Z`结束，passed=true、failures/serverErrors全空。

300次实际14105及19043参与校验后，混合阶段10192命令、900场真实战斗（900胜）、900次type10查询，336.88条/秒；每次按原top200上限及真实RID稳定名次核自身次数1，包含第201~300名的榜外自身信息。事件循环p95/p99/max为14.11/247.33/837.81ms、RSS峰值825.72MiB、CPU15.765秒；榜单响应p95/p99为539.67/836.38ms。

SQL quick_check为ok，核300角色/300关卡/900战斗，每人88武将/6上阵/1000历史，并核当前区300份个人start/times=1/claimed与全局scores一一一致（周期start=1794153600）。同库真实停服重启后300/300冷登录，并实际逐角色查询type10共300次，精确核总数200、自身次数及原RID稳定名次，0失败，冷榜p99为43.44ms。

父/首启/冷启均默认execArgv空、V8总堆4288MiB，隔离服务有效OPEN_TIME=0。前后985来源仅本次4个运行时文件变化；结束后按报告逐文件核对无差异，来源SHA-256为`67a992d37c777f9b26adc1fe60592a89f16c25faf1f9d73d0983107edf8d8134`。失败基线无有效混合指标，不计算收益比例，也不把短测当作长期容量结论。

主线合并`5d60093`，运行时树与已验收实施分支一致。合并后同相关命令318/0（3196.3143ms），日志`server/data/runtime-verification/continuous-20261110-quick-rank-merged.log`。

下一批实际World/Repo/type6处理器已复现：健康成员查询，两人军团战力始终为41044；仅团长pending副本历史损坏时整个军团被隐藏，修复历史后恢复，SQL不变。战力函数在坏历史时独立核算仍41044，说明榜单依赖了无关副本投影。证据`server/data/runtime-verification/continuous-20261110-guild-rank-leader-baseline.json`，本地命令`node data/runtime-verification/guildRankWorldLeaderBaseline20261110.mjs`；先补公开协议失败回归再确定改动，不将下一批基线计入本批通过项。
