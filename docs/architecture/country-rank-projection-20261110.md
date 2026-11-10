# 四国排行榜独立进度投影（2026-11-10）

状态：已验收并合入主线`82e04b63`，业务`6e3ea199`最终全量13782/0、原生暖13/真实冷11及活跃300容量验收通过，合并后829/0。负责人Codex，工作分支`codex/continuous-capacity-20261110`，起点主线`f5a5112e`，持续目标active。

实际S15001 type21..24中，健康查询者各国12层、目标各国30层；目标仅pending英雄损坏时，四榜总数均2→1、本人名次2→1。独立`getDungeonSave(previewPlayer(target)).his`仍可正确读各国30层；修复英雄后四榜恢复，SQL角色/模块/全局始终不变。证据`server/data/runtime-verification/countryRankWorldBaseline20261110.mjs`、`continuous-20261110-country-rank-world-baseline.json`和同名log，版本`f5a5112e67d88d639a1104f6ff4c380ce3e94342`。

当前四国type21..24是剩余完整摘要读者，逐角色额外计算战力/主线/竞技场/普通塔/困难塔后再次读取副本历史。先补实际World公开协议失败回归，保留原getDungeonSave必要校验、旧数据迁移、无时钟不推进日界、各国不同的108..111编号段与1..600层、正数/区域/排序/分页/自身空desc/非膜拜契约、在线未标记成长、失败保存保留/成功释放与30秒离线缓存；再决定独立只读范围及跨四榜同批复用。

预计涉及`rankSnapshots.ts`、`world.ts`、`rankQueryBatch.ts`、`rank.ts`，以及对应测试和容量/原生验收工具。先固定type21..24培养型合成通关夹具（不称本次实战赚取），工具烟测后建立正式300改前；运行时改后补相关/全量、原生四国实际按钮暖/真实冷、同参数300真实回包/SQL进度/逐角色冷榜及来源指纹。所有验收实际执行后再标通过，内存与长期容量继续保留。

新增`countryRankProjection.test.ts`真实World/Repo/RankModule公开入口25项，改前16通过/9失败（634.5437ms）：四国分别合法不同成绩受坏英雄隐藏及读取无关模块各4项失败，四国网络查询尚未共享投影1项失败。其余各国不同编号/成绩、本服正数、分页/自身/空desc/非膜拜、必要坏副本pending/SQL及修复、旧稀疏历史/旧日界只读、在线未标记/写后失败保留/成功保存释放、离线30秒缓存均通过。日志`server/data/runtime-verification/continuous-20261110-country-rank-baseline.log`。尚未改运行时，下一步固定容量工具与改前300基线。

补四国各自的1/600层边界、0计数、编号段起点/601越界及无关普通塔历史回归，总29项改前20通过/9失败（644.1301ms），原九项失败保持，日志`continuous-20261110-country-rank-boundary-baseline.log`。工具新增type21..24培养型合成已存通关，按角色序号1..600配置层号、1000原历史加1条本国记录；完整本国记录JSON与其他三国无误入、姓名/次序/自身/空desc及逐角色冷榜核对，默认其他场景保持。工具21/0（1464.2929ms），四种榜型分别双角色3秒显式活跃烟测通过，实际战斗各2/SQL完整性ok/本国JSON各2/冷登录与冷榜各2。烟测日志`continuous-20261110-country-21-smoke.log`至`...-24-smoke.log`。正式容量选择type21（四国共用范围仍以四种实际协议/原生各自验证），待相同工具改前后对照；尚未修改运行时。

工具版本`1c40960ca6f0b0220f13912d4fcc424ecff7dc78`、运行时src保持主线树`335faa342f0b73c25cde6356df0fad2be8009383`，正式改前执行`node tools/mixedCapacityBench.mjs --levels 300 --seconds 30 --profile --fixture cultivated --rank-type 21 --simulate-activity`，11:52:37.769至11:56:49.617 UTC结束，exit1、passed=false、304超时、0有效阶段/服务端错误/下线提示，未完成落盘/冷恢复，正式idleTimeoutMs仍300000。目录`server/data/runtime-verification/mixed-capacity/run-1794311557763`，日志`continuous-20261110-country-capacity-before.log`；失败轮不用于延迟收益百分比。

客户端源码第一层观察曾怀疑详情仍走普通/困难类型；实际原生改前暖13/真实冷11通过，详情请求均为各国type21..24且num50，榜首30/42/18/55、本人12/15/8/21、各名次2/四种标题正确。原`RankCtrl.send15001(...,true)`会按当前RmType转换类型，入口本来正常。漏掉发送器转换的临时VM桩2通过/6失败不代表产品失败，原日志保留但不作为修复基线；最终`countryRankClient.test.ts`执行真实详情→控制器→视图→发送器完整方法链，8/0（192.8643ms），覆盖四国、上个困难页标志、其他显式请求及返回普通/困难。未修改客户端。原生改前目录`rank-query/optimization-1794311824215`、日志`continuous-20261110-country-native-baseline.log`，改后仍需重验并看图。

运行时仅`rankSnapshots.ts`、`world.ts`、`rankQueryBatch.ts`、`rank.ts`四文件：country范围仅预览并复用getDungeonSave无时钟校验/迁移，一次扫描历史得到四国关数，同批四榜共享；所有榜均有明确范围，删除已无调用者的完整打分私有方法，公开完整快照仍保留。原四国离线测试从手写摘要World切为实际World。专项45/0（722.1689ms），日志`continuous-20261110-country-rank-after.log`；扩大回归进行中。

第一轮相关379通过/1失败（23526.5802ms），失败是旧`rankQuery`测试拦截rankEntries时丢弃范围参数，始终返回完整摘要，无法代表新的country投影。只修正测试转发原参数，不给运行时加完整读取回退；补21.5仍为空榜且零来源投影，扩大相关828/0（35039.0662ms），日志`continuous-20261110-country-rank-related-final.log`。复查新增四国数组的对外快照隔离时，补实际离线返回值修改回归，候选30通过/1失败（556.425ms），确实暴露共享数组；返回快照单独复制四个数，下一次查询及缓存不受外部修改影响，原模块预览和SQL保持。修复后31项四国协议及客户端/原榜相关合计122/0（1079.5492ms），日志`continuous-20261110-country-isolation-baseline.log`、`...-after.log`。正在最终全量`continuous-20261110-country-rank-full.log`，随后原生改后与同工具300。

最终全量13782/0、0跳过（129259.419ms），日志`continuous-20261110-country-rank-full.log`。正在`node tools/runOptimizationAcceptance.cjs --rank`改后原生暖/真实同库冷验收，尚未执行改后300。

改后原生exit0、NATIVE_OK，暖13/真实停服同库冷11项通过；两报告errors/nativeErrors/resources均0。四国实际面板详情鼠标分别请求21..24/num50，显示榜首30/42/18/55、本人12/15/8/21及各名次2和正确标题，原非膜拜/空desc、离线SQL保持；暖/冷共8张`00-native-country-21-rank.png`至`...24-rank.png`已实际查看，布局完整。目录`server/data/runtime-verification/rank-query/optimization-1794313739984`，暖`rank-query-browser-1794313740892`、冷`rank-query-browser-1794313778793`，日志`continuous-20261110-country-native-after.log`。待相同工具300改后及主线集成复验。

业务`6e3ea199df5f3bceba6d60208a4926f3c19d907d`相同命令完成改后300，12:31:56.284至12:36:10.387 UTC，exit0、passed=true：9953有响应命令、900实际战斗、900定向type21查询，0请求失败/服务端错误/下线提示；SQL完整性ok、角色/主线进度各300、本国完整通关记录JSON300一致，实际停服同库冷登录300及逐角色冷type21榜300通过。其他三国已有实际协议、各自双角色负载及原生暖/冷验证，不将此定向轮称四国同时300负载。显式活动信号另计775/295/656，正式idleTimeoutMs仍300000。首轮登录117273.78ms、混合事件循环p99 554.70ms、已测首启/混合RSS峰值969.38MiB，性能及内存仍待后续，不对失败改前算收益百分比或宣称长期容量达标。目录`server/data/runtime-verification/mixed-capacity/run-1794313916278`、日志`continuous-20261110-country-capacity-after.log`、紧凑复核`continuous-20261110-country-capacity-comparison.json`。985来源全部与实测指纹一致，漂移0，前后仅4个运行时文件变化，工具/配置/协议/夹具相同。

主线合并`82e04b63fa929099d7d94674a5390a450dcc5fa8`，src运行时树`a53628042388aae45273ffa186ff5942ea73898d`与实测分支一致；合并后同扩大相关命令829/0、0跳过（28728.2177ms），日志`continuous-20261110-country-rank-merged.log`。下一步复查当前已通过300负载的CPU profile与内存序列，先定位117.27秒首轮登录及969.38MiB峰值的实际来源，再决定局部改动；不为短时指标放宽来源校验或改变正式堆预算。
