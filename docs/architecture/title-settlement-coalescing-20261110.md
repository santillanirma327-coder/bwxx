# 世界与查询称号结算同批复用（2026-11-10）

状态：业务`d85a3fc`，专项、相关、全量、原生及300活跃容量通过，主线合并`784495d`，合并后391/0。负责人Codex，工作分支`codex/continuous-capacity-20261110`，起点主线`9ff4623`，持续目标active。

容量采样`mixed-capacity/run-1794295648782/cpu-login-300.cpuprofile`中，settleRankTitles同时来自称号查询批flush、World失效定时器、World.tick。调用路径分别有33472、31741、3058个包含子调用的采样点，代表采样开销而非调用次数；分析`continuous-20261110-title-login-control-profile.json`，源profile SHA256为`b67eddc1e4fdd2bca3ed8e30de248c5e18afd626d0b93c9292632304c5217652`。仅凭采样不能判断哪些重算必要，故先补真实逻辑证据。

在主线`9ff462343073264118e18f00dad75e16f2ab6e0f`，实际World、真实Session、两名真实SQL角色及原TitleModule先完成授予并确认存档稳定；然后独立执行World.invalidateRank、两名角色onEnter（deferReadQueries=true）、两者同轮组合。结果：定时结算单独一次titles投影；两人查询单独一次；组合两次。三种场景SQL均不变，组合每人恰好一份12211列表。证据为本机忽略目录`server/data/runtime-verification/titleSettlementOverlapBaseline20261110.mjs`、`continuous-20261110-title-settlement-overlap-baseline.json`及同名log。该基线排除了“刚授予后属性变化必须再算一次”的场景。

计划先建立公开入口回归，再让同一事件循环批次共享世界与查询的结算工作。保留同步榜缓存失效、真实SQL/pending及事务资格、当前focus续期范围、唯一资格转移、授予后必要重算、请求列表恰好一次、连接关闭/角色切换/entryGeneration取消、跨World隔离与停止清理。不能引入跨请求战力结果缓存，也不能为减少次数删除变化后必要的结算。

验收包括无变更暖数据组合次数、授予/失去资格与即时成长、过期/续期、保存写后失败回滚及重试、取消/停服/独立World；相关与全量、原生称号转移/榜单/真实冷恢复，以及显式活跃场景的同工具300负载/冷恢复。容量的登录147.25秒、RSS936.16MiB与事件循环p99 634.91ms仍是前序已观测限制，不预先宣称收益。

已新增`titleSettlementBatch.test.ts`，实际World/Session/TitleModule的9项回归改前6通过/3失败（2124.5869ms）：两种排队顺序和独立World各自组合场景均重复投影。原定时突发、非请求在线角色续期/离线不续期、唯一转移先落盘/授予后重算、写后失败回滚/重试、entryGeneration取消和停止清理通过，日志`continuous-20261110-title-settlement-baseline.log`。

实施范围明确为World.invalidateRank的延迟结算与网络称号查询共用同一批；World.tick原先同步结算的顺序保留，避免把排在tick其他结算之后的查询提前到半个tick中回复。榜缓存仍同步失效，授予/属性更新触发的下一批资格重算保留。

改前容量复用已通过的`839ac386`/`run-1794296022782`：当前改动前985项应用/工具/配置/协议来源逐一重算无漂移，实际运行时相同；相同命令`node tools/mixedCapacityBench.mjs --levels 300 --seconds 30 --profile --fixture cultivated --rank-type 5 --simulate-activity`为9816有响应命令/900战斗/900查询、0错误/下线、SQL完整性ok、trialJSON300、冷登录/冷榜300通过。正式期限300000、活动间隔30000，后续来源不变再执行改后同命令；单轮观测不作长期容量承诺。

实现仅修改World与rankQueryBatch：同步失效榜缓存，系统与查询共享待执行称号批及原在线focus，先移除当前批再结算，保留授予/属性变化触发的新批。系统先发仍使用原0ms定时器，查询先发仍使用原immediate；统一取消和查询引用生命周期，停止时清理待执行称号工作。新增离线全角色、1025请求有界批次与跨角色失败隔离回归，当前共12项。

实现迭代保留两份失败记录：单纯使用未引用immediate使离线授予后的下一次重算延后，恢复原系统0ms定时语义后通过；世界合并范围中非请求角色写入失败会压住健康查询，新增真实失败探针11/12并在原运行时复验该独立查询契约1/0（739.107ms，临时字节备份/恢复核对一致）。现仅在世界合并结算失败时再按原查询focus独立尝试，正常路径仍一次，失败参与者不落盘；日志`continuous-20261110-title-failure-original-contract.log`/`continuous-20261110-title-settlement-failure-isolation.log`。不以减少投影次数改变原失败隔离语义。

专项`node --test --test-reporter=tap tests/titleSettlementBatch.test.ts tests/rankQueryBatch.test.ts tests/rankTitle.test.ts`为43/0（3015.3552ms）；相关`node --test --test-reporter=tap tests/title*.test.ts tests/rank*.test.ts tests/heroCapacity*.test.ts tests/fightCapacityProjection.test.ts tests/preview*.test.ts tests/capacity*.test.ts tests/idle*.test.ts`为391/0（6763.6637ms），日志`continuous-20261110-title-coalescing-related.log`。待全量、原生称号及榜单暖/真实冷、相同活跃300负载。

全量`node --test --test-reporter=tap tests/*.test.ts`：13724/0、0跳过（228912.2765ms），日志`continuous-20261110-title-coalescing-full.log`。原生顺序运行既有`node tools/runOptimizationAcceptance.cjs --titles`（29690/29691）和`--rank`（19510/19511），各用新库并真实停服冷恢复；执行期间保持运行时不变，实际报告/截图完成后才记通过。

原生称号`optimization-1794299250827`暖4/真实冷1 passed=true，实际普通塔2关与3关胜利、同层保留旧低rid、超过后唯一称号自动转移、旧佩戴归0/列表移除、新角色实际鼠标佩戴及冷保持、限时到期只续一次及旁观者SQL/好友图不变通过。已查看暖旧列表移除、新角色佩戴和冷新角色截图。暖/冷报告`rank-title-settlement-browser-1794299251929`/`rank-title-settlement-browser-1794299292571`。

原生排行榜`optimization-1794299314917`暖11/真实冷9 passed=true，原战力/头像/真实升级、主线、守卫、炎山、军团与速战实际免费/免费/50元宝及2/1次数均通过；已查看冷排行榜主界面。两套浏览器、协议分发、资源错误均0，日志`continuous-20261110-title-coalescing-native-titles.log`/`continuous-20261110-title-coalescing-native-rank.log`均含NATIVE_OK。下一步同源、同工具、同参数300活跃负载。

相同命令改后`2ccb466`/`run-1794299809466`于08:36:49–08:40:49 UTC passed=true：10010条有响应混合命令、900真实战斗、900守卫榜查询，0请求失败/服务端错误/下线提示，SQL完整性ok、300份trialJSON精确一致、实际停服冷登录300及逐角色冷榜300通过。活动信号另计登录654/混合288/冷698，正式期限仍300000、间隔30000；985来源逐项核漂移0，前后仅World与rankQueryBatch两文件变化。证据`continuous-20261110-title-coalescing-capacity-comparison.json`及两轮报告。

| 本机单轮观测 | 改前 | 改后 |
| --- | ---: | ---: |
| 300角色首轮登录（秒） | 147.25 | 98.74 |
| 首轮服务端CPU总时间（秒） | 172.13 | 114.67 |
| 混合服务端CPU时间（秒） | 28.64 | 26.67 |
| 混合事件循环p99（毫秒） | 634.91 | 441.71 |
| 混合RSS峰值（MiB） | 936.16 | 945.50 |

固定战斗和守卫查询均900，闭环心跳应答数4116→4310，因此不把总命令数差直接作吞吐收益。首轮CPU及登录耗时下降支持本次去重，内存没有改善，仍不宣称长期容量/延迟达标。精确改前采样中settleRankTitles来自查询flush27440/世界定时器26410/世界tick1890个包含子调用的采样点；改后仅共同flush29770及原tick1498，采样点不是调用次数。完整profile哈希和路径见`continuous-20261110-title-coalescing-login-profiles.json`，必要授予后重算及心跳同步语义保留。

集成：fetch/merge origin/main无新变化；主线`784495d`与验收分支运行时树同为`30c6ab1e22d27eb618e82491833b2eeeb4b4c6f9`，相同相关命令合并后391/0（5973.1501ms），日志`continuous-20261110-title-coalescing-postmerge.log`。流水更新后推送并核远端引用。下一步先核剩余困难塔type25完整摘要对无关模块的依赖，内存和长期容量仍待推进。
