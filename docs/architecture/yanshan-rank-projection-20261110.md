# 炎山榜独立只读进度投影（2026-11-10）

状态：实现、专项、全量、原生暖冷、300定向负载及主线集成复验通过。负责人Codex，分支`codex/continuous-capacity-20261110`，起始主线`f3a2a99`，持续目标active。

独立World/Repo/type26已观测到：合法难度1/3星正常上榜，pending英雄变坏后整个角色被隐藏，修复英雄后再次上榜，查询SQL不变。本地证据`server/data/runtime-verification/continuous-20261110-yanshan-world-baseline.json`。原因是炎山榜先构建包含战力/副本的完整投影，而实际只消费炎山难度与星数。

现有`yanshanRanking.test.ts`使用手写World跳过了真实投影；本批改用真实World和真实在线/离线来源，并保留原排序、分页、区域、等级、坏分值、只读旧档及真实成功/失败结算测试。补坏英雄与禁止无关模块读取两项公开协议基线。

预期修改：`rankSnapshots.ts`增加仅捕获炎山进度的标量投影，`world.ts`提供对应范围，`rank.ts`只消费该投影，`rankQueryBatch.ts`允许同批网络查询复用。保留正常难度/星数排序、自身分页、185级限制、只读旧档和离线30秒/在线即时刷新及身份隔离契约；不引入跨请求战力缓存。

验证将覆盖真实World/Repo协议、在线/失败保存保留、离线边界、调用者隔离和网络批次；扩充已有隔离原生rank验收，使用原炎山面板按钮与真实客户端榜单，核持久目标与本人进度并实际重启。然后执行全量及针对type26的300培养型负载和冷恢复，通过后才集成主线。

改前命令`node --test --test-reporter=tap tests/yanshanRanking.test.ts`，原6项在真实World上通过，新增2项失败（目标合法1/6进度被坏英雄或无关模块读取限制隐藏），日志`server/data/runtime-verification/continuous-20261110-yanshan-rank-baseline.log`。坏英雄夹具保留合法SQL roster与真实上阵ID，仅pending heroes字段损坏，不把空阵型未触发战力读取算作有效复现。

工具增加`--rank-type 26`（限定cultivated）；仅该选项种入三组难度0/1/2及星数3/6/9的合成炎山进度，默认type2/3夹具不变。混合阶段核实际回包类型、人数、自身难度与星数，落盘核完整炎山JSON且冷重启后逐角色再查询真实type26。此为合成负载存档，不声称真实逐关获得。

工具专项10/0（644.0641ms），双角色3秒type26烟测passed=true、SQL完整性ok且同库冷恢复与冷榜单各2，目录`server/data/runtime-verification/mixed-capacity/run-1794276175444`。工具及真实失败回归提交`e2be355`，主线尚未合入未完成工作。

## 300改前基线

命令`node tools/mixedCapacityBench.mjs --levels 300 --seconds 30 --profile --fixture cultivated --rank-type 26`，目录`server/data/runtime-verification/mixed-capacity/run-1794276217508`，实际退出1，`2026-11-10T02:08:14.479Z`结束且passed=false。303项失败：HTTP2、15001超时232、14002超时52、10010超时15、指标控制超时1、优雅停服超时1。serverErrors日志0不能视为通过，未产生有效混合阶段、持久核验或冷恢复，不据此计算p99和收益比例。只由工具结束其自启隔离子进程，未操作正式实例。

## 实现与验证

`yanshan`独立范围只在185级及以上读取炎山只读快照，使用原`ysyjRankOf`规则，返回difficulty/stars标量；其他模块不参与。未上榜记录保留角色身份，在线直接变化、坏源修复和失败保存保留源沿用已有刷新语义，离线保留30秒缓存与统一失效。type26加入已有同步网络读取批次，不跨批缓存评分，原完整/战力范围及炎山战斗结算未改。

- 相关命令`node --test --test-reporter=tap tests/rank*.test.ts tests/yanshan*.test.ts tests/fightCapacityProjection.test.ts tests/clonePlainSave.test.ts tests/heroPreviewCopy.test.ts tests/hangupChapterProjection.test.ts tests/capacity*.test.ts`，299/0（4173.2042ms），日志`server/data/runtime-verification/continuous-20261110-yanshan-rank-related.log`。覆盖实际坏英雄/禁止无关读取、原排序分页、区域/185级、旧档与坏分值、标量对照、嵌套隔离、未标记成长、29999/30000ms、失败保存及成功释放、所有scope坏源恢复、同批精确自身分值和后续批次即时成长。
- 全量`node --test --test-reporter=tap tests/*.test.ts`实际退出0，13680/0（145043.0542ms），日志`continuous-20261110-yanshan-rank-full.log`。
- 原生`node tools/runOptimizationAcceptance.cjs --rank`实际退出0、NATIVE_OK，隔离目录`server/data/runtime-verification/rank-query/optimization-1794276678752`，暖报告`rank-query-browser-1794276679703`、真实重启冷报告`rank-query-browser-1794276702223`各6项均通过，errors/nativeErrors/resources全空，server.log ERROR行0。
- 已实看冷启动`00-native-flame-rank.png`：原炎山面板真实鼠标按钮打开排行榜，同区榜首难度1/6星、本人难度0/3星且名次2，外区排除。原主线30/12、战力/头像详情、真实40→41成长与冷持久同时通过。

## 300改后定向负载

业务`80d9c76`，运行时树`f202f31118aa82f3a14e388945a74019dc26764a`。使用同命令、工具及夹具，目录`server/data/runtime-verification/mixed-capacity/run-1794276929370`；实际退出0，于`2026-11-10T02:20:11.177Z`完成、passed=true、failures/serverErrors全空。

300角色、10200条命令、900场真实战斗（900胜）、900次type26查询；339.37条/秒，事件循环p95/p99/max为14.11/229.64/842.01ms、峰值RSS821.43MiB、CPU15.344秒。榜单响应p95/p99为979.14/984.25ms。SQL quick_check为ok，核300角色/300关卡/900战斗、每人88武将/6上阵/1000副本历史，300份炎山完整JSON与合成夹具精确一致。

实际同库停服重启后300/300冷登录恢复，并逐角色实际发送type26，共300次冷榜查询，精确核自身难度、星数和名次存在，0失败，冷榜p99为25.81ms。父/首启/冷启进程均默认execArgv空、V8总堆4288MiB。前后985来源仅本次四个运行时文件不同；结束后按报告逐文件核对无差异，来源SHA-256为`b5e678592204f42399f01338940da29e5250199e3404d25f9de363973c0972d0`。

失败基线未形成有效混合指标，不比较收益比例；本轮短测及冷验证不替代长期容量结论。

主线合并`cb0fe3f`，运行时树与已验收实施分支一致；合并后同相关命令299/0（4186.9671ms），日志`server/data/runtime-verification/continuous-20261110-yanshan-rank-merged.log`。

下一批实际World/Repo/14105/type10已复现速战榜类似依赖：真实快速作战成功、全局排名次数1，健康时总数1；无关pending英雄损坏后总数0但自身名次/次数仍为1，修复英雄后总数恢复1，查询SQL不变。无参与者的空速战榜也仍调用1次完整投影。证据`server/data/runtime-verification/continuous-20261110-quick-rank-world-baseline.json`，本地命令`node data/runtime-verification/quickRankWorldBaseline20261110.mjs`；只在内存World固定活动测试时间，未改变系统时钟或正式实例。先补公开协议回归后再实施，此基线不计入本批通过结果。
