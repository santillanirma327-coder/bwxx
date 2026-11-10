# 守卫荆州榜独立进度投影（2026-11-10）

状态：业务`e3d0ba8`，专项、相关、最终全量、原生及300活跃场景通过，主线合并`5a245b8`，合并后524/0。负责人Codex，工作分支`codex/continuous-capacity-20261110`，起点主线`a09e2ae`，持续目标active。

健康查询者12关、实际榜首30关：仅榜首pending英雄结构坏时type5由两人榜变成一人，查询者自身名次2→1；修复英雄立即恢复。独立`getDungeonSave(previewPlayer(target)).trial.best`在坏英雄时仍30，真实SQL始终不变。证据为本机忽略目录`server/data/runtime-verification/trialRankWorldBaseline20261110.mjs`及`continuous-20261110-trial-rank-world-baseline.json`，实际版本`a09e2ae61d69cd88e40afce7b78fee0d4406160a`。

当前type5仍通过完整榜单摘要读取战力、主线、竞技场及困难塔；本批先补实际World/协议失败回归，再依据副本实际来源守卫确定独立trialBest投影。保留本服资格、正数过滤、排序、分页及自身关数、膜拜经济、离线30秒、在线/失败保存即时成长和成功释放语义。不能绕过副本本身的坏源或迁移校验，也不修改困难塔及四国榜以扩大范围。

计划验收：公开协议合法30/12及无关坏源、实际SQL/pending副本必要校验、混合查询批次、离线/失败保存/冷恢复；全量回归、原生实际守卫榜入口暖/真实重启冷。容量工具将补type5合成合法已存进度（明确不声称实际战斗赚取），核真实回包、原JSON保持及逐角色冷榜，先建正式300改前再修改运行时，使用同参数改后对照。执行中保持负载来源稳定。

军团批次CPU采样中的称号资格/SQL/复制开销及首轮登录162.71秒另留待测量，不把这项功能修复视为长期容量解决。

已新增`trialRankProjection.test.ts`实际World/Repo协议回归，修正测试对原`desc`空串契约的错误假设及使用Repo正常写入口注入坏存档的错误（正常入口本来会拒绝）。正式改前基线6/9通过、3项失败（537.231ms）：无关坏英雄隐藏、额外模块读取、网络同批未复用；本服正数/分页自身关数、旧副本迁移与不推进日界、必要坏pending/离线SQL拒绝及修复、在线/失败保存/释放和离线30秒原契约通过。在线只读预览保留原缓存语义，不凭此宣称立即重读外部篡改SQL；日志`continuous-20261110-trial-rank-baseline-v2.log`。

工具新增`--rank-type 5`（限定cultivated），合成预存1..角色序号的独立trial进度，核原协议总数/关数/次序/名称/自身名次与空desc、落盘trialJSON精确一致及冷榜。工具相关13/0（1087.1676ms）；双角色3秒烟测passed=true、2场战斗、SQL完整性ok、trialJSON两份及冷登录/冷榜各2通过。下一步同工具300改前基线，执行期间不修改运行时及工具来源。

补实际膜拜经济路径后正式基线6/10通过、4项失败（757.8461ms）：无关坏英雄还会让只有一个合法榜首的守卫榜拒绝正常膜拜。新增测试同时要求实际wallet写后失败整笔回滚、恢复后精确50声望落盘、同榜重复拒绝及目标坏英雄/其他SQL保持；日志`continuous-20261110-trial-rank-baseline-v3.log`。

正式改前来源`1c8647f`：`node tools/mixedCapacityBench.mjs --levels 300 --seconds 30 --profile --fixture cultivated --rank-type 5`，`run-1794288939403`于05:35:39–05:40:31 UTC终止，304失败（HTTP整体期限与R15001超时）、0服务端错误，无有效阶段/落盘/冷恢复；不据此计算性能收益。执行期间负载来源与运行时保持不变，新增测试/原生工具不在来源清单中。

运行时增加仅`trialBest`的`trial`范围，沿用`getDungeonSave(previewPlayer(source))`以保留副本校验、旧迁移及无显式时钟不推进日界；type5评分及膜拜均复用它，网络同批共用一次投影。完整快照和其他榜单契约保留。改后专项10/0（517.9218ms）；相关`node --test --test-reporter=tap tests/trial*.test.ts tests/rank*.test.ts tests/guildRankProjection.test.ts tests/yanshanRanking.test.ts tests/quickActivity*.test.ts tests/previewPlayer.test.ts tests/fightCapacityProjection.test.ts tests/capacity*.test.ts tests/dungeon*.test.ts tests/achieveDungeonState.test.ts`为521/0（21759.0442ms）。日志`continuous-20261110-trial-rank-after.log`/`continuous-20261110-trial-related.log`。

全量`node --test --test-reporter=tap tests/*.test.ts`：13709/0、0跳过（201262.3072ms），日志`continuous-20261110-trial-full.log`。原生继续既有`node tools/runOptimizationAcceptance.cjs --rank`的19510/19511新库暖/实际停服同库冷流程，新增原始rankGroup3鼠标入口检查预置守卫进度30/12、本人与榜首身份、名次2及原空desc；不声称预置关数为本次实战获得。

原生`optimization-1794289584377`暖11项/实际停服同库冷9项均passed=true，浏览器、协议分发、资源错误均0；两份守卫截图均已实际查看：榜首名称/头像和已通关30、本人12层/名次2、总数2。暖/冷报告`rank-query-browser-1794289585211`/`rank-query-browser-1794289618255`，日志`continuous-20261110-trial-native.log`含最终NATIVE_OK。原战力/主线/炎山/军团/真实升级及速战免费/免费/50元宝与2/1次数验收保留。下一步在来源稳定状态运行相同参数300改后负载。

首轮同参数改后`cc1a674`/`run-1794294618354`于07:10:18–07:17:39 UTC失败：完成300登录后client1连接关闭，0服务端错误、无有效混合阶段/落盘冷恢复，不算通过。旧工具未保留下线提示；新诊断的隔离短期限复核确认仅心跳不续期无操作下线，故补显式活跃机器人场景及暖/冷下线诊断，默认行为和正式期限不变。工具16/0、同5秒期限/双角色12秒的无活动下线与活动成功冷恢复对照通过，详见[活动场景说明](capacity-activity-simulation-20261110.md)。接下来用`--simulate-activity`相同新参数重做旧运行时与修复运行时300对照，不混用旧轮计算收益；本批容量保持待完成。

新活跃模型的旧版控制`138d72e`/`run-1794295648782`：303超时、0服务端错误、0下线提示，无有效阶段/落盘冷恢复；正式idleTimeoutMs300000保持。候选`839ac386`启动前核985来源，只有rank.ts、rankQueryBatch.ts、rankSnapshots.ts、world.ts不同，工具及夹具完全相同。等待该活跃模型改后结果，不合并未完成容量验收的批次。

同新命令候选`839ac386`/`run-1794296022782`于07:33:42–07:39:33 UTC passed=true：9816条有响应混合命令、900真实战斗、900守卫榜查询，0请求失败、0服务端错误、0下线提示；SQL完整性ok、300份trialJSON精确一致、88英雄/6上阵/1000历史及900战报保持，实际停服同库冷登录300、逐角色冷榜300通过。合成活动信号另计登录860/混合291/冷946，不混入有响应请求延迟；正式idleTimeoutMs仍300000。985来源逐项重算漂移0，新正式前后仅预期4运行时文件不同，工具/夹具/配置/协议相同；比较`continuous-20261110-trial-active-capacity-comparison.json`。

本轮首轮登录147245.66ms、混合事件循环p99 634.91ms、守卫榜请求p99 2528.99ms、RSS峰值936.16MiB，仅为活跃机器人短测观测，不宣称长期容量或延迟目标达标，改前无有效阶段也不计算收益。另一次最新登录采样显示称号批查询、World失效定时器和世界心跳都调用settleRankTitles，后续先用无变更暖数据证明重复计算再决定合并调度，不能删掉授予称号后必要的资格重算。

含新增活动模拟工具的最终全量`node --test --test-reporter=tap tests/*.test.ts`：13712/0、0跳过（145007.4722ms），日志`continuous-20261110-trial-final-full.log`；此前13709/0对应原工具阶段，记录均保留。运行时树保持`1b386210f740504d0f95eaac3d4a1bb29270807b`，待主线合并后复验。

集成：工作分支fetch/merge origin/main无新变化；主线`5a245b8`与候选运行时树同为`1b386210f740504d0f95eaac3d4a1bb29270807b`，相同相关命令含新增工具为524/0（22711.1065ms），日志`continuous-20261110-trial-postmerge.log`。流水更新后推送并核远端一致。旧控制分支仅保存实验来源，未合入主线。
