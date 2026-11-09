# 独立阵法查询复用武将档案（2026-11-10）

状态：业务 `82121ff` 全量/原生/120 秒扩大负载验收通过，持续目标 active。负责人 Codex，工作分支 `codex/continuous-capacity-20261110`，起始主线 `354cbc9`。

## 复现与实施

前批战斗建队优化后的 300 人 profile `mixed-capacity/run-1794241065251` 中仍有 `makeBattleRecord → currentHalo → findHero → getHeroes → readValidated → loadModule` 调用链。独立六站位阵法查询对真实 88 武将存档执行 6 次完整 SQL/pending 校验。

`currentHalo()` 在本次同步调用内首次需要本地英雄时完整读取并校验一次；之后各站位复用这份 roster。显式外部英雄仍优先查找；全部站位由外部英雄提供或空阵型时不读取本地档案。未知英雄、重复站位和数值转换保持原先结果；每次新调用重新读取，直接内存成长与替换阵型立即可见。

## 验证记录

- 新增 `haloProjection.test.ts` 六项，冻结原逐站位 lookup 作为数值基线；修改前 5/1，唯一失败为实际校验 6 次而预期 1 次，日志 `server/data/runtime-verification/continuous-20261110-halo-baseline.log`。
- 修改后扩大阵法、建队、战力、武将列表、龙脉、称号和榜单专项 260/0（3377.398ms），命令：`node --test --test-reporter=tap tests/haloProjection.test.ts tests/battleUnitProjection.test.ts tests/fightCapacityProjection.test.ts tests/heroRosterProjection.test.ts tests/dgn*.test.ts tests/title*.test.ts tests/rank*.test.ts`。日志 `continuous-20261110-halo-related.log`。
- 原生实战 `runtime-verification/dgn/optimization-1794241620725/dgn-arena-1794241624713/report.json` passed=true；真人擂台、331 级龙脉/装备/神兵、完整战斗与持久录像的 HP/死亡/御甲、拒绝重复结算和冷浏览器重登三组通过；errors/nativeErrors/failedRequests 均为空，已实看 `03-finished.png`。
- 全量回归：`node --test --test-reporter=tap tests/*.test.ts`，13630/0（143352.3681ms），日志 `server/data/runtime-verification/continuous-20261110-halo-full.log`。
- 业务提交 `82121ff` 已推送工作分支。300 培养型扩大负载：`node tools/mixedCapacityBench.mjs --levels 300 --seconds 120 --profile --fixture cultivated`，证据 `mixed-capacity/run-1794241735408`。整轮 passed=true，120.58 秒、40055 条命令、3600 场真实胜局、0 请求失败、0 服务端错误，SQL 完整性 ok，300/300 进度/培养持久化及同库冷恢复。332.2 请求/秒，事件循环 p95/p99/max 为 111.28/260.05/872.94ms，峰值 RSS 932.10MiB。阶段不同于前批 30 秒，不能直接据此计算优化百分比。

## 内存诊断入口

扩大混合阶段的 RSS 峰值仍需单独定位。使用已完成的隔离压测库 `mixed-capacity/run-1794241065251/game.db` 复制到独立目录，加载 300 角色全部模块、预热配置后，以 `node --expose-gc data/runtime-verification/rankMemoryAudit.mjs data/runtime-verification/mixed-capacity/run-1794241065251/game.db` 测量三类榜单缓存的持有量。没有修改原压测库或运行服务。

本地诊断 `rank-memory/run-1794242002086/report.json` passed=true：预热无缓存 heapUsed 79.42MiB，战力缓存后 95.56MiB，增加称号后 111.83MiB，再增加完整榜单后 158.36MiB，invalidate 后 79.15MiB；三类缓存合计增加 78.94MiB 并可回收。RSS 在诊断中约 361–363MiB，不能用此离线、强制 GC 结果解释实时服务的 932MiB 峰值，也不能据此宣称泄漏。下一步补充压测期间 heapUsed/heapTotal/external/arrayBuffers 时间序列后再决定运行时修改。

## 主线集成

本批 `772b6b6` 以 `4de5d49` 合并主线，主线与实施分支运行时树同为 `9641301f4b7f91372445e3e2df4d482e602384b3`；合并后相同相关专项 260/0（3645.3421ms），日志 `server/data/runtime-verification/continuous-20261110-halo-merged.log`。差异检查通过。
