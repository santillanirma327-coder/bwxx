# 榜单进度枚举与分配复查（2026-11-10）

状态：CPU/内存实际证据已整理，尚未改运行时。负责人Codex，工作分支`codex/continuous-capacity-20261110`，起点主线`25338281`，持续目标active。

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
