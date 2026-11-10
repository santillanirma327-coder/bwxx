# 榜单进度枚举与分配复查（2026-11-10）

状态：测量和契约已合入主线`5a573868`；两个候选均不采用，运行时保持原版，新增10项契约/相关259项及合并后259项通过。负责人Codex，工作分支`codex/continuous-capacity-20261110`，起点主线`25338281`，持续目标active。

四国批已验收：全量13782/0、原生暖13/真实冷11、活跃300定向type21的9953命令/900战斗/900榜单请求/SQL完整性及300冷恢复全部通过，仍有首轮117.27秒、混合事件循环p99 554.70ms、首启/混合RSS峰值969.38MiB。后续不能将功能验收当容量整体达标，也不能为性能跳过必要来源校验。

## 来源与读法

实际负载版本`6e3ea199df5f3bceba6d60208a4926f3c19d907d`，主线运行时src树`a53628042388aae45273ffa186ff5942ea73898d`完全一致；`mixed-capacity/run-1794313916278/report.json`和两份cpuprofile保留在本机忽略目录。复核985来源指纹漂移0。分析脚本`server/data/runtime-verification/cpuProfileAudit20261110.mjs`，紧凑证据`continuous-20261110-country-profile-audit.json`。

按实际timeDeltas加权采样节点，同一调用栈上同一函数只计一次inclusive；登录71676采样/117324.83ms，混合19350采样/31612.27ms，负timeDelta均0。以下是采样时间估计，不是函数调用次数，也不是逐函数实际CPU测量；inclusive存在重叠，不能相加。

| 阶段与函数 | self采样加权毫秒 | inclusive采样加权毫秒 |
| --- | ---: | ---: |
| 登录 Repo.loadModule | 20816.38 | 29763.13 |
| 登录 clonePlainSave.copy | 12651.89 | 12714.77 |
| 登录 endlessFloorsFromSave | 11220.83 | 11220.83 |
| 登录 computeFightCapacity | 647.30 | 37611.52 |
| 登录 settleRankTitles | 71.15 | 61578.93 |
| 混合 clonePlainSave.copy | 7641.60 | 7652.79 |
| 混合 RankSnapshots.project | 2196.00 | 12527.03 |
| 混合 assertDungeonProgressSave | 2096.55 | 2096.55 |
| 混合 getDungeonSave | 9.65 | 9630.81 |

登录称号资格仍占显著投影；`endlessFloorsFromSave`每次以Object.entries枚举历史，会先分配全部键值对数组。当前四国独立投影仍通过必要副本provider克隆/校验完整历史，混合复制也显著。前者可先验证减少枚举中间分配的等价候选，后者另审只读与来源语义，不能直接换成未经校验的raw getter。

## 内存事实与后续验收

登录83点、混合28点，无丢弃，不补造阻塞期间采样；未强制GC。登录heapUsed最低29.99/最高541.11/结束192.52MiB，混合182.02/715.50/287.93MiB；混合heapTotal519.93–794.61MiB，external18.53–26.83MiB。混合RSS一秒采样802.73–964.53MiB，原100ms峰值969.38MiB。回落和30秒采样均不足以判定长期泄漏或稳定上界，正式堆预算保持。

下一步先在冻结/旧/缺省/边界/自有和继承属性等实际存档输入下，对普通塔进度枚举候选与现算法逐值对照及独立微基准；无跨请求缓存，不改榜单资格、标题调度或副本存档。只有证据支持时才改`progress.ts`，补相关/全量/原生、相同活跃300负载及来源指纹，收益不足撤回。四国完整预览复制、数据库来源校验耗时和长期容量保持待办。

## 候选结果：保留现实现

使用同一通过负载数据库的300份只读SQL JSON副本（每份1001条历史）作独立同步基准，Node v24.22.1、execArgv=[]，当前运行时版本`cfc1ccd7`与主线src一致。1轮暖机后6轮交替次序，每样本900次读数，结果全为1000且输入JSON逐字不变；偶数样本中位数按中间两数平均。原实现149.29ms；带兼容守卫的for-in候选209.13ms；省略守卫的诊断循环142.10ms。样本、实际代码SHA256和命令见本机忽略目录`progressEnumerationBench20261110.mjs`及`continuous-20261110-progress-enumeration-bench.json`，命令`node data/runtime-verification/progressEnumerationBench20261110.mjs`（server目录）。微基准不等于服务器吞吐或RSS收益。

守卫候选仅在历史字典和条目均为普通数据对象、字段无getter/Proxy、count为自有number时逐属性取值，其他输入回退原Object.entries；逐项检查成本高于省掉键值对数组的收益，不采用。省检查的版本在8种独立行为对照中有4种不等价：历史getter与count读取先后、无关键getter是否读取、count转换替换后续历史时使用哪个引用、无关键getter异常是否保留。原值0会误成1/1200，或吞掉原异常，不能因微基准稍快就替换。守卫候选8/8相等，证据`progressEnumerationBehavior20261110.mjs`和`continuous-20261110-progress-enumeration-behavior.json`。两个候选均未进入游戏源码。

新增`progressEnumeration.test.ts`10项明确预期的契约回归：冻结1000关、上下界/其他副本/自有与隐藏及继承记录、旧数字键/计数、getter/引用捕获/转换顺序和异常、真实Player未加载时零SQL/不创建，以及显式加载后未标记成长/SQL不变。专项10/0（162.3768ms）、普通塔/榜单/称号/VIP相关259/0（22233.3366ms）；日志`continuous-20261110-progress-enumeration-contract.log`、`...-related.log`。仅新增测试与测量记录，无运行时变化，原已通过13782全量/原生/300证据仍对应相同src树，本批不重跑原生与300，也不把新增测试总量称已执行全量。

下一步转向登录loadModule/来源校验的实际读取次数，先以隔离副本区分SQL读取、JSON解析、离线重建与在线缺失模块重复读取，再选择可保持实时来源守卫的改动；数据库本来已有有界prepared statement缓存，不重复添加。内存及长期容量继续待办。

测试提交`d083a8a6`，主线合并`5a573868286513f431213714b525b38a8fafec85`，src树`a53628042388aae45273ffa186ff5942ea73898d`与前批实测完全相同；合并后同相关命令259/0、0跳过（22489.0653ms），日志`continuous-20261110-progress-enumeration-merged.log`。本批只增加测试和记录，不声称运行时性能改善。
