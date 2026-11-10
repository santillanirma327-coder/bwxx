# 称号投影来源读取计数（2026-11-10）

状态：业务`f9c32760`已验收并合入主线`97843baf`；专项14/0、相关853/0、全量13806/0、原生及活跃300通过，合并后853/0。负责人Codex，工作分支`codex/continuous-capacity-20261110`，起点主线`59c3187c`，持续目标active。

前批枚举候选无安全收益，未进入运行时，主线已推送且与origin/main一致。当前src仍`a53628042388aae45273ffa186ff5942ea73898d`。继续针对已通过300负载profile中的loadModule耗时，先区分实际SQL和JSON次数，不能据采样直接断言调用次数或跳过SQL来源守卫。

## 实际计数

`node data/runtime-verification/moduleReadAudit20261110.mjs`在server目录执行。只接受已通过`mixed-capacity/run-1794313916278`且已关闭checkpointed的数据库，复制到全新忽略目录，再使用实际Db（已有256项prepared statement缓存）/Repo/World；固定世界时钟为2026-11-10 12:00上海时间。源DB SHA256前后相同，副本total_changes不增、SQL完整性ok，来源和正式实例均未改。版本`59c3187c93d1e0d43550ac8716f7abeab39a116a`，目录`server/data/runtime-verification/module-read-audit/run-1794315560414`，结果`continuous-20261110-module-read-audit.json`及同名log。

计数为World.rankEntries('titles')组件投影，未运行网络登录/称号写入结算，不把它当协议登录次数或吞吐测量。

| 阶段（300角色） | 单模块get SQL | all SQL | 其中模块批读 | 模块JSON解析字符数 |
| --- | ---: | ---: | ---: | ---: |
| 首次离线投影 | 900 | 301 | 300 | 38276383（含首次配置懒加载） |
| 离线30秒缓存内再读 | 0 | 0 | 0 | 0 |
| 无数据修改但世界失效后重建 | 900 | 301 | 300 | 35805923 |
| 在线Player空模块缓存 | 900 | 301 | 300 | 35805923 |
| 在线Player暖模块缓存 | 0 | 300 | 300 | 0 |

冷读三个单模块分别为dungeon/formation/hero各300；批读是11个现有称号/战力字段。在线暖读剩余300个批SQL用于当前不存在的dgn/animalSoul/heroMethod/heroAttic/horse/rune/soulBook/部分title，现实现刻意不跨请求负缓存，必须保留后来创建模块的即时可见性。在线无标记英雄150→151时总战力211405951→211406727、还原后211405951，仍每次实际重算；各次均300个新鲜缺失模块SQL、零模块JSON解析，全部Player保持dirty=0。

## 下一候选与验收条件

先评估把**实际需要读取的hero**按需纳入既有称号批读的候选，保留原副本→阵容→英雄需求顺序，不因空阵容/先失败的阵容而提前读取英雄；原各模块校验和预览克隆、返回值隔离、坏源拒绝及修复保持。不能简单把hero永久塞进所有批字段，因为无英雄需求时arena仍会触发该批，产生不必要的读取。若调整previewPlayer的显式批读选项，默认调用保持、首次触发仅共享本次同步投影、下一请求缺失模块仍新鲜读取。

先补按需/空阵容/坏源/直接无标记成长/后创建模块/深冻结和缓存隔离回归，对照当前getter结果与实际SQL/解析次数，微基准收益不足撤回；证据支持后再相关/全量/原生暖冷和同工具活跃300，核985来源清单及真实落盘冷恢复。此候选尚未实现，117.27秒登录、969.38MiB峰值和长期容量仍未解决。

## 候选实施与组件验证

新增`previewReadAhead.test.ts`和`titleSourceBatch.test.ts`共14项。改前10通过/4失败（632.6518ms）：按需触发、失败批重试、冻结读批及实际离线hero单SQL减少尚未实现，其余空阵容/坏阵容优先拒绝、坏英雄修复、后创建arena、原fc范围等通过。日志`continuous-20261110-title-source-baseline.log`。候选仅改`previewPlayer.ts`、`rankSnapshots.ts`两文件：显式批读可附一个按需触发字段，首次实际读该字段时纳入本次既有批；其他字段先触发批时不提前取hero。称号范围选择hero，其余调用默认保持，空阵容仍由arena触发原11字段，原副本→阵容→英雄需求顺序不变。改后14/0（531.0089ms），日志`continuous-20261110-title-source-after.log`。

组件改前/后均使用同一已通过负载数据库的独立新副本、实际World/Repo、固定世界时钟、无强制GC；一轮暖机后8次300角色离线重建，数值总和逐次完全一致、源DB hash不变且副本零DML。耗时中位430.17→416.52ms，分布重叠，只作支持性证据，不称稳定加速；实际读取计数明确1201→901条SQL（dungeon/formation各300单SQL，hero并入原300批SQL，另1次role读取）。JSON解析总次数和字符数保持：排除首次配置懒加载仍35805923字符，不声称减少JSON解析。在线暖态仍300新鲜缺失模块批SQL、0 JSON，未标记英雄成长+776及还原保持。

组件命令`node data/runtime-verification/titleProjectionBench20261110.mjs before`及`... after`，结果`continuous-20261110-title-projection-before.json`、`...-after.json`记录源DB及两份运行时代码SHA256，Node v24.22.1/execArgv=[]。计数命令`node data/runtime-verification/moduleReadAudit20261110.mjs --after`，前后结果`continuous-20261110-module-read-before.json`、`...-after.json`，后者副本`module-read-audit/run-1794316328590`。首次源负载985文件已核对与改前运行时完全一致，后续正式300可使用已通过`run-1794313916278`作同输入基线；仍须完成候选相关/全量/原生和相同工具负载，不据组件计数提前验收。

扩大相关853/0、0跳过（28739.6146ms），日志`continuous-20261110-title-source-related.log`。最终全量13806/0、0跳过（128138.1467ms），日志`continuous-20261110-title-source-full.log`。正在原生`--titles`及`--rank`暖/真实停服同库冷验收，之后同工具活跃300；尚未标为最终通过。

原生`--titles`与`--rank`均exit0/NATIVE_OK。称号暖4/真实冷1核实际普通塔胜利、唯一称号转移/旧持有者移除/新持有者佩戴/同库冷保持；排行榜暖13/真实冷11核正常成长、四国/困难塔/守卫/军团/速战等现有流程。四报告errors/nativeErrors/resources均0。已看实际胜利、旧称号移除/新佩戴、冷保持及暖战力24572→26121与冷26121等关键截图。称号目录`rank-title-settlement/optimization-1794316577891`，暖`rank-title-settlement-browser-1794316578789`、冷`...1794316618276`；排行目录`rank-query/optimization-1794316640324`，暖`rank-query-browser-1794316641180`、冷`...1794316679363`。日志`continuous-20261110-title-source-native-titles.log`、`...-native-rank.log`，路径均位于`server/data/runtime-verification/`。待同工具活跃300及主线集成复验。

业务`f9c327609d8e57adb31f7fa231d6c0d824e4cab3`执行`node tools/mixedCapacityBench.mjs --levels 300 --seconds 30 --profile --fixture cultivated --rank-type 21 --simulate-activity`，13:19:25.231至13:23:13.913 UTC，exit0、passed=true。10018有响应命令/900真实战斗/900定向type21查询，0请求失败/服务端错误/下线提示；SQL完整性ok、主线300/本国完整记录JSON300一致，实际停服同库冷登录300/逐角色冷榜300均通过。活动信号另计589/299/674，正式idleTimeoutMs=300000、默认execArgv=[]/V8总堆4288MiB均保持。985来源漂移0、前后仅previewPlayer/rankSnapshots两运行时文件变化，工具/配置/协议/夹具一致。

相同来源基线`run-1794313916278`与本轮`run-1794316765225`的单轮观察：登录117273.78→92155.03ms、首轮服务端CPU134.577→106.937秒、混合事件循环p99 554.70→397.15ms、已测首启/混合RSS峰值969.38→919.66MiB。只记录同输入单轮，不据此承诺稳定收益或长期容量达标；可靠的组件证据仍为实际冷投影SQL1201→901及JSON解析量不变。原始目录与日志`server/data/runtime-verification/mixed-capacity/run-1794316765225`、`continuous-20261110-title-source-capacity-after.log`、紧凑指纹/结果复核`continuous-20261110-title-source-capacity-comparison.json`。待主线集成后继续扩大持续负载时长。

主线合并`97843bafb7031bde5ab47d4a1226fa5b3eac1ca2`，src运行时树`233688659cef8db13c0b4a2a912fd3f6e88dac96`与实测分支一致；合并后同扩大相关853/0、0跳过（28747.5044ms），日志`continuous-20261110-title-source-merged.log`。下一步保持运行时/工具/正式堆预算，扩大到300角色10分钟混合阶段，验证更多GC周期、缺失模块即时性与持续战斗/落盘冷恢复，再决定内存措施。
