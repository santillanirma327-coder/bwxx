# 困难塔排行榜独立进度投影（2026-11-10）

状态：已验收并合入主线`af24a61a`，业务`42dc8c03`专项14/0、相关779/0、最终全量13739/0；原生暖12/真实冷10及活跃300容量验收通过，合并后779/0。负责人Codex，工作分支`codex/continuous-capacity-20261110`，起点主线`c057bc8`，持续目标active。

实际World/Repo中，健康12层查询者请求type25，实际榜首为30层；仅榜首pending英雄结构坏时，榜单总数2→1、查询者名次2→1，修复英雄后恢复。独立`getRgmanSave(previewPlayer(target)).hard_pass`在坏英雄时仍为30，查询SQL始终不变。版本`c057bc8b72464044cda0012d5fc59ea138b03f5a`，证据为本机忽略目录`server/data/runtime-verification/hardRankWorldBaseline20261110.mjs`及`continuous-20261110-hard-rank-world-baseline.json`。

当前type25仍通过完整摘要额外读取战力、普通副本、主线与竞技场。下一步先补真实协议失败回归，核困难进度/领取/日额度的既有实际来源守卫，再决定独立只读范围；保留本服正数、排序/分页、自身关数/原空desc及非膜拜契约、30秒离线缓存、在线/失败保存即时成长和成功释放。不能为隔离无关模块而绕过困难塔必要坏源校验，也不顺带修改四国榜。

计划在同一工具中补type25合成合法已存进度，明确预置不代表本次实战赚取；建立正式300改前，再修改运行时，使用同参数显式活跃场景验证真实回包、原进度JSON、SQL完整性及逐角色冷榜。补原生困难塔排行实际入口暖/真实冷、相关与全量。首轮登录/称号重复投影前批已改善，RSS约945.50MiB和长期容量问题仍保留。

已补`hardTowerRankProjection.test.ts`实际World/Repo/RankModule的14项公开入口回归，改前4通过/10失败（624.5603ms）：合法成绩受无关坏英雄隐藏、无关模块读取、网络重复投影，以及排行榜绕过原困难塔已有的异常进度/额度/领奖/日期、永久进度/已领奖回退和暖缓存背后坏SQL拒绝。每项坏源先核原getRgmanSave已拒绝，再核榜单，避免把新造约束误称原契约。旧日界不推进、本服正数/分页自身/非膜拜、在线/失败保存/成功释放及离线30秒通过。日志`continuous-20261110-hard-rank-baseline.log`。

工具增加type25（限定cultivated）和完整合法rgman预置，角色序号对应1..1000真实配置层号，核协议关数/次序/姓名/自身名次/空desc及完整rgman JSON落盘和逐角色冷榜。默认其他场景不变。工具专项17/0（1219.2409ms），双角色3秒显式活跃烟测passed=true、2场真实战斗、SQL完整性ok、完整困难JSON2及冷登录/冷榜各2通过；下一步正式300改前，执行期间保持运行时与负载来源不变。

正式改前版本`371410d028a5d93678ca5636bc6bd26730e17385`（运行时保持主线`c057bc8`）执行`node tools/mixedCapacityBench.mjs --levels 300 --seconds 30 --profile --fixture cultivated --rank-type 25 --simulate-activity`，2026-11-10 09:14:21.680至09:18:31.773 UTC结束，exit1、passed=false、304超时、0有效阶段、0服务端错误，未完成落盘/冷恢复；正式idleTimeoutMs仍300000。证据`server/data/runtime-verification/mixed-capacity/run-1794302061673/report.json`及`continuous-20261110-hard-capacity-before.log`，失败轮不作为延迟收益基数。

运行时仅改`rankSnapshots.ts`、`world.ts`、`rankQueryBatch.ts`、`rank.ts`四文件：type25使用独立hardTower范围，复用原`getRgmanSave(previewPlayer(source))`校验，无时钟不推进日界；原SQL/pending进度、额度、领奖及回退校验保留，同批网络共享读取。没有改困难塔玩法/费用/奖励/四国榜。专项14/0（556.6707ms），相关779/0（29776.5081ms），日志`continuous-20261110-hard-rank-after.log`、`continuous-20261110-hard-rank-related.log`。原生工具补实际困难面板详情鼠标入口和榜首30/本人12层/第2，尚待执行。

第一次全量测试在用户暂停时中断：进程句柄消失、实际进程已退出，日志停在4893且无总结果，不能记通过。恢复后使用独立日志`continuous-20261110-hard-rank-full-resumed.log`重跑；等待最终结果。

恢复轮全量13738通过/1失败（132168.5775ms），失败为前批`titleSettlementBatch`离线转移测试的固定20ms等待：转移已落盘，第一轮投影耗时207ms时，后授予0ms定时器排在已到期的20ms等待之后，观测时仅完成一次投影。仅将此测试改为有5秒上限地等待第二次实际投影，运行时调度未改；称号与困难榜26/0（2877.0648ms），日志`continuous-20261110-hard-title-followup.log`。使用`continuous-20261110-hard-rank-full-final.log`重跑全量，失败原始日志保留。

最终全量13739/0，0跳过，142453.5125ms，日志`continuous-20261110-hard-rank-full-final.log`；正在执行`node tools/runOptimizationAcceptance.cjs --rank`原生暖/真实停服同库冷验收。

原生验收exit0、NATIVE_OK，暖12项/真实停服同库冷10项通过，两报告errors/nativeErrors/resources均0；实际困难塔面板详情鼠标点击发type25（完整榜请求num50），榜首预置30、本人12层/名次2，非膜拜、原空desc及离线SQL保持。两张`00-native-hard-tower-rank.png`已实际查看，显示完整榜首/本人/底部排名。目录`server/data/runtime-verification/rank-query/optimization-1794310611926/`，暖`rank-query-browser-1794310612951`、冷`rank-query-browser-1794310646267`，总日志`continuous-20261110-hard-native.log`。待同工具活跃300负载及集成复验。

业务`42dc8c0372ff424bea8f5b2d53d2ffa2f6a4ffc4`以相同正式命令完成300改后，11:40:23.355至11:43:57.612 UTC，exit0、passed=true：10200有响应命令、900真实战斗、900困难榜查询；0请求失败/服务端错误/下线提示，SQL完整性ok、角色300/主线300/完整rgman JSON300一致，实际停服同库冷登录300及逐角色冷榜300通过。显式活动信号分别582/299/572另计，正式期限仍300000ms。首轮登录91990.29ms，混合事件循环p99 153.22ms，已测首启/混合RSS峰值736.14MiB，只记本场景短时观测，不与失败基线计算百分比、不宣称长期容量达标。目录`server/data/runtime-verification/mixed-capacity/run-1794310823348`，日志`continuous-20261110-hard-capacity-after.log`，紧凑复核`continuous-20261110-hard-capacity-comparison.json`。985来源全部与实测时指纹一致、漂移0，前后恰为上述4运行时文件变化，工具/配置/协议/夹具相同。

主线合并`af24a61a4bb291a68fc3a4ff8a8a4af1ef2a261d`，运行时src树`335faa342f0b73c25cde6356df0fad2be8009383`与实测分支一致；同相关命令合并后779/0、0跳过（28952.8556ms），日志`continuous-20261110-hard-rank-merged.log`。下一步先核四国type21..24完整摘要的无关依赖，必要副本校验、排序/分页和各国进度语义以实际来源为准；内存与长期容量仍待后续，不把此批短测当作整体完成。
