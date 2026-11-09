# 战斗建队复用武将档案与龙脉视图（2026-11-10）

状态：业务提交 `030a749` 已推送工作分支，全量/隔离压测/原生实战验收通过，持续目标 active。工作分支 `codex/continuous-capacity-20261110`，起始提交 `c98adc6`。

## 问题与改动

培养型 300 人混合负载 profile `server/data/runtime-verification/mixed-capacity/run-1794240610379/cpu-mixed-300.cpuprofile` 中，`loadModule` 有 1404 个直接采样；调用链反复出现 `ourUnits → currentHalo → findHero → getHeroes → readValidated` 和逐武将战法属性读取。六人建队的真实来源校验次数回归在改动前为 13，预期为 1，其他数值对照用例通过。

`ourUnits()` 入口仍用 `getHeroes()` 完整校验实际 SQL 和 pending。阵法、战法、同账号助战和空阵容回退复用本次已读取的原始武将；单次建队共享 `createDgnProjection()` 的龙脉视图，仍分别计算有效武将，不保留跨请求结果。

保留原先的边界语义：外部英雄与本地 ID 冲突时阵法优先显式外部数据，站位选人仍先选本地；旧战法属性仍取本地英雄来源，不把外部英雄的 `tactics_list` 当成本地存档。独立 helper 调用保留完整读取路径。

## 验证

- 基线：`node --test tests/battleUnitProjection.test.ts`，改动前 6 通过、1 失败（实际 13 次校验，预期 1）。日志 `server/data/runtime-verification/continuous-20261110-battle-baseline.log`。
- 改后：同一命令 7/0；冻结原算法比较完整 BattleUnit 对象，覆盖空/小/88 人 roster、替代阵容、异常站位、本地助战、外部英雄及 ID 冲突、龙脉、链接、战法、时效、未保存成长与只读隔离；实际坏 SQL 和 pending 均仍拒绝。日志 `continuous-20261110-battle-projection.log`。
- 副本日界快速路径补充来源与上海零点边界，`node --test --test-reporter=tap tests/achieveDungeonState.test.ts`，149/0；日志 `continuous-20261110-day-boundaries.log`。
- 全量回归：`node --test --test-reporter=tap tests/*.test.ts`，13624/0，144038.602ms；日志 `server/data/runtime-verification/continuous-20261110-full.log`。
- 改后性能：同命令 `mixed-capacity/run-1794241065251`，passed=true，0 请求失败、0 服务端错误、SQL 完整性 ok，300/300 角色培养和进度落盘及同库冷恢复，900 场真实战斗。
- 原生实战：修正脚本后的 `dgn/optimization-1794241405910/dgn-arena-1794241407126/report.json` passed=true；真实真人擂台、331 级龙脉驻留及共享装备/神兵、武将面板与战报、完整播放后 HP/死亡/御甲、持久录像自然回放与不重复结算、冷浏览器重登三组通过。errors/nativeErrors/failedRequests 均为空，已实看 `02-playing.png`。

## 性能基线

命令：`node tools/mixedCapacityBench.mjs --levels 300 --seconds 30 --profile --fixture cultivated`。基线证据 `server/data/runtime-verification/mixed-capacity/run-1794240610379/report.json`；源文件 SHA256 清单在报告中，可定位未提交源码版本。

300 个 220 级角色，每人 88 名武将、6 人上阵及 1000 条副本历史；目标阶段 30 秒，实际 30.84 秒，吞吐 324.99 请求/秒，事件循环 p95/p99/max 为 165.94/373.56/1203.77ms，峰值 RSS 873.35MiB。请求失败 0，服务端错误 0，900 场战斗，SQL 完整性 ok，300 角色进度与培养数据持久化核对及 300/300 同库冷恢复通过。

短测不证明长期容量达标。后续比较需同时报告实际工作量，避免把闭环负载变化解释为固定百分比性能收益。

改后同配置、同 900 场战斗，实际混合阶段 30.69 秒，325.95 请求/秒，事件循环 p95/p99/max 为 162.14/340.53/903.87ms，峰值 RSS 863.84MiB。CPU 直接采样 `loadModule` 从 1404 到 662，完整英雄校验从 117 到 82；hero 克隆仍是主要热点。单轮差异受调度和采样噪声影响，不能推导稳定收益百分比。

## 原生验收时序诊断

通过隔离启动器运行 `node tools/dgnBattleAcceptance.cjs`，21300/21301 独立端口及 `runtime-verification/dgn/optimization-*` 独立库/客户端。前两轮保留失败：`optimization-1794241251532/dgn-arena-1794241253579` 与 `optimization-1794241355465/dgn-arena-1794241357402`，武将面板显示 1251560，真实战报为 1264960。

SQL 复核显示新旧建队算法结果完全一致，服务端面板也为 1264960。第二轮记录了完整相关属性包：旧 20000 为 1251560，新 20000 为 1264960，随后才到 14002；客户端 `NetMgr.checkRecvStream()` 每帧只处理一个包。脚本把 WebSocket 收到战报误当作客户端已分发战报，提前读到了旧值。修正为等待真实 `FightCtrl.m_roundFightData` 接收本场类型/英雄/等级，再比较原有面板断言，没有更改游戏属性或绕过数值检查。

## 主线集成

业务与验收记录 `b18f7b0` 已以 `8c6b649` 合并本地主线；主线与实施分支 `server/src` 树均为 `3401be9c32b3fd23ff13f2627e7aacfd8faa7847`。合并后战斗投影/战力/副本来源/龙脉/榜单专项 367/0（3564.1611ms），日志 `server/data/runtime-verification/continuous-20261110-merged.log`，差异检查通过。下一处阵法测试草案单独保留，未计入本批已完成范围。
