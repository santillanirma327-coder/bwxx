# 战斗建队复用武将档案与龙脉视图（2026-11-10）

状态：实施中，持续目标 active。工作分支 `codex/continuous-capacity-20261110`，起始提交 `c98adc6`。

## 问题与改动

培养型 300 人混合负载 profile `server/data/runtime-verification/mixed-capacity/run-1794240610379/cpu-mixed-300.cpuprofile` 中，`loadModule` 有 1404 个直接采样；调用链反复出现 `ourUnits → currentHalo → findHero → getHeroes → readValidated` 和逐武将战法属性读取。六人建队的真实来源校验次数回归在改动前为 13，预期为 1，其他数值对照用例通过。

`ourUnits()` 入口仍用 `getHeroes()` 完整校验实际 SQL 和 pending。阵法、战法、同账号助战和空阵容回退复用本次已读取的原始武将；单次建队共享 `createDgnProjection()` 的龙脉视图，仍分别计算有效武将，不保留跨请求结果。

保留原先的边界语义：外部英雄与本地 ID 冲突时阵法优先显式外部数据，站位选人仍先选本地；旧战法属性仍取本地英雄来源，不把外部英雄的 `tactics_list` 当成本地存档。独立 helper 调用保留完整读取路径。

## 验证

- 基线：`node --test tests/battleUnitProjection.test.ts`，改动前 6 通过、1 失败（实际 13 次校验，预期 1）。日志 `server/data/runtime-verification/continuous-20261110-battle-baseline.log`。
- 改后：同一命令 7/0；冻结原算法比较完整 BattleUnit 对象，覆盖空/小/88 人 roster、替代阵容、异常站位、本地助战、外部英雄及 ID 冲突、龙脉、链接、战法、时效、未保存成长与只读隔离；实际坏 SQL 和 pending 均仍拒绝。日志 `continuous-20261110-battle-projection.log`。
- 副本日界快速路径补充来源与上海零点边界，`node --test --test-reporter=tap tests/achieveDungeonState.test.ts`，149/0；日志 `continuous-20261110-day-boundaries.log`。
- 全量回归：`node --test --test-reporter=tap tests/*.test.ts`，13624/0，144038.602ms；日志 `server/data/runtime-verification/continuous-20261110-full.log`。
- 改后性能与原生实战：待本轮执行后补录。

## 性能基线

命令：`node tools/mixedCapacityBench.mjs --levels 300 --seconds 30 --profile --fixture cultivated`。基线证据 `server/data/runtime-verification/mixed-capacity/run-1794240610379/report.json`；源文件 SHA256 清单在报告中，可定位未提交源码版本。

300 个 220 级角色，每人 88 名武将、6 人上阵及 1000 条副本历史；目标阶段 30 秒，实际 30.84 秒，吞吐 324.99 请求/秒，事件循环 p95/p99/max 为 165.94/373.56/1203.77ms，峰值 RSS 873.35MiB。请求失败 0，服务端错误 0，900 场战斗，SQL 完整性 ok，300 角色进度与培养数据持久化核对及 300/300 同库冷恢复通过。

短测不证明长期容量达标。后续比较需同时报告实际工作量，避免把闭环负载变化解释为固定百分比性能收益。
