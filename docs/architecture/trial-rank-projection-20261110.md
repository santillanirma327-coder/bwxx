# 守卫荆州榜独立进度投影（2026-11-10）

状态：独立进度投影已实现，专项与相关通过，待全量/原生/容量及集成。负责人Codex，工作分支`codex/continuous-capacity-20261110`，起点主线`a09e2ae`，持续目标active。

健康查询者12关、实际榜首30关：仅榜首pending英雄结构坏时type5由两人榜变成一人，查询者自身名次2→1；修复英雄立即恢复。独立`getDungeonSave(previewPlayer(target)).trial.best`在坏英雄时仍30，真实SQL始终不变。证据为本机忽略目录`server/data/runtime-verification/trialRankWorldBaseline20261110.mjs`及`continuous-20261110-trial-rank-world-baseline.json`，实际版本`a09e2ae61d69cd88e40afce7b78fee0d4406160a`。

当前type5仍通过完整榜单摘要读取战力、主线、竞技场及困难塔；本批先补实际World/协议失败回归，再依据副本实际来源守卫确定独立trialBest投影。保留本服资格、正数过滤、排序、分页及自身关数、膜拜经济、离线30秒、在线/失败保存即时成长和成功释放语义。不能绕过副本本身的坏源或迁移校验，也不修改困难塔及四国榜以扩大范围。

计划验收：公开协议合法30/12及无关坏源、实际SQL/pending副本必要校验、混合查询批次、离线/失败保存/冷恢复；全量回归、原生实际守卫榜入口暖/真实重启冷。容量工具将补type5合成合法已存进度（明确不声称实际战斗赚取），核真实回包、原JSON保持及逐角色冷榜，先建正式300改前再修改运行时，使用同参数改后对照。执行中保持负载来源稳定。

军团批次CPU采样中的称号资格/SQL/复制开销及首轮登录162.71秒另留待测量，不把这项功能修复视为长期容量解决。

已新增`trialRankProjection.test.ts`实际World/Repo协议回归，修正测试对原`desc`空串契约的错误假设及使用Repo正常写入口注入坏存档的错误（正常入口本来会拒绝）。正式改前基线6/9通过、3项失败（537.231ms）：无关坏英雄隐藏、额外模块读取、网络同批未复用；本服正数/分页自身关数、旧副本迁移与不推进日界、必要坏pending/离线SQL拒绝及修复、在线/失败保存/释放和离线30秒原契约通过。在线只读预览保留原缓存语义，不凭此宣称立即重读外部篡改SQL；日志`continuous-20261110-trial-rank-baseline-v2.log`。

工具新增`--rank-type 5`（限定cultivated），合成预存1..角色序号的独立trial进度，核原协议总数/关数/次序/名称/自身名次与空desc、落盘trialJSON精确一致及冷榜。工具相关13/0（1087.1676ms）；双角色3秒烟测passed=true、2场战斗、SQL完整性ok、trialJSON两份及冷登录/冷榜各2通过。下一步同工具300改前基线，执行期间不修改运行时及工具来源。

补实际膜拜经济路径后正式基线6/10通过、4项失败（757.8461ms）：无关坏英雄还会让只有一个合法榜首的守卫榜拒绝正常膜拜。新增测试同时要求实际wallet写后失败整笔回滚、恢复后精确50声望落盘、同榜重复拒绝及目标坏英雄/其他SQL保持；日志`continuous-20261110-trial-rank-baseline-v3.log`。

正式改前来源`1c8647f`：`node tools/mixedCapacityBench.mjs --levels 300 --seconds 30 --profile --fixture cultivated --rank-type 5`，`run-1794288939403`于05:35:39–05:40:31 UTC终止，304失败（HTTP整体期限与R15001超时）、0服务端错误，无有效阶段/落盘/冷恢复；不据此计算性能收益。执行期间负载来源与运行时保持不变，新增测试/原生工具不在来源清单中。

运行时增加仅`trialBest`的`trial`范围，沿用`getDungeonSave(previewPlayer(source))`以保留副本校验、旧迁移及无显式时钟不推进日界；type5评分及膜拜均复用它，网络同批共用一次投影。完整快照和其他榜单契约保留。改后专项10/0（517.9218ms）；相关`node --test --test-reporter=tap tests/trial*.test.ts tests/rank*.test.ts tests/guildRankProjection.test.ts tests/yanshanRanking.test.ts tests/quickActivity*.test.ts tests/previewPlayer.test.ts tests/fightCapacityProjection.test.ts tests/capacity*.test.ts tests/dungeon*.test.ts tests/achieveDungeonState.test.ts`为521/0（21759.0442ms）。日志`continuous-20261110-trial-rank-after.log`/`continuous-20261110-trial-related.log`。
