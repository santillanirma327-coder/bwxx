# 培养型负载内存观测（2026-11-10）

状态：工具 `b4c8e99` 验证及 300 角色实测通过，持续目标 active。负责人 Codex，分支 `codex/continuous-capacity-20261110`，起始主线 `06ace80`。

## 目的和实现

前一轮 300 培养型 120 秒负载通过 3600 场战斗及同库冷恢复，峰值 RSS 932.10MiB，但单一 RSS 峰值不足以区分 V8 分配、可回收临时对象、外部缓冲区和长期持有对象。

`mixedCapacityBench.mjs` 在原 100ms RSS 峰值采样中复用同次 `process.memoryUsage()`，按实际单调时间约每秒记录 rss/heapUsed/heapTotal/external/arrayBuffers，统一 MiB。每阶段单独 reset，保留初始与结束采样，不插值补造阻塞期间的数据。最多 601 点，超长阶段报告 droppedSamples 并保留结束点；返回报告是独立副本。服务进程不强制 GC。

`rankMemoryAudit.mjs` 提供独立强制 GC 诊断：仅接受已完成、通过的培养型隔离压测报告及无活动 WAL 的 `mixed-capacity/*/game.db`，复制到新独立目录并禁止覆盖已有目标；加载角色与配置，依次测量战力/称号/完整榜单缓存，再清空缓存测量。报告记录运行提交、诊断脚本 SHA256、夹具来源 SHA256，输出明确标为 MiB。这是合成持有量测量，不是实时服务的泄漏结论。

## 验证

- `node --test --test-reporter=tap tests/capacity*.test.ts`：9/0（518.6755ms），包括采样间隔与阶段首尾、长阶段上界与丢弃计数、跨阶段重置及结果隔离；日志 `server/data/runtime-verification/continuous-20261110-memory-tools.log`。
- `node tools/mixedCapacityBench.mjs --levels 2 --seconds 3 --profile --fixture cultivated`：`mixed-capacity/run-1794242300920/report.json` passed=true，0 请求/服务端错误、2 场战斗、SQL 完整性 ok、2/2 同库冷恢复；登录 2 个采样，混合 5 个采样，首点 elapsed=0、末点精确匹配阶段 elapsed、全部字段有限非负、无丢弃；来源清单包含新增采样模块。
- `node --expose-gc tools/rankMemoryAudit.mjs config.json`：在创建副本之前拒绝非隔离来源。
- `node --expose-gc tools/rankMemoryAudit.mjs data/runtime-verification/mixed-capacity/run-1794241735408/game.db`：`rank-memory/run-1794242339953/report.json` passed=true，300 角色、三类榜单和清空缓存全部完成，SQL 完整性 ok。原始数据与诊断库在本机忽略目录中。
- 300 角色 120 秒带采样混合负载：同一命令改 `--levels 300 --seconds 120`，`mixed-capacity/run-1794242398634/report.json` passed=true。39858 条命令、3600 场真实战斗、0 请求失败、0 服务端错误、SQL 完整性 ok、300/300 培养与进度落盘及同库冷恢复；331.54 请求/秒，事件循环 p99 439.88ms，峰值 RSS 934.82MiB。相对前轮的运行时/配置/协议来源 SHA 无差异，不能把单轮尾延迟波动解释成稳定收益或采样成本。

## 实测内存

登录阶段 91 点、混合阶段 108 点，丢弃计数均为 0；首尾时间精确对应阶段，所有采样字段有限非负并按单调时间递增。阻塞时采样有自然间隔，不补造数据。混合阶段观测到：

| 字段（MiB） | 最低 | 最高 | 开始 | 结束 |
| --- | ---: | ---: | ---: | ---: |
| heapUsed | 157.90 | 663.86 | 200.82 | 465.30 |
| heapTotal | 596.86 | 765.61 | 608.89 | 648.11 |
| external | 18.07 | 30.38 | 18.07 | 23.25 |
| arrayBuffers | 0.70 | 13.08 | 0.70 | 5.89 |

按前四个完整 30 秒窗口，heapUsed 最低值依次为 157.90/184.32/188.96/199.62MiB；期间多次回落，但两分钟不足以区分完整 GC 周期、暂存对象与长期增长。1 秒 RSS 序列最高 900.32MiB，原 100ms 峰值记录为 934.82MiB，二者采样粒度不同，保留两者。

下一步在隔离实例测试 `--max-old-space-size=512`（老生代上限；本机总堆上限实测 704MiB），记录子进程实际参数，核对请求、延迟及冷恢复。参数与验证进展见 [老生代预算验证](heap-budget-validation-20261110.md)。

命令均在 `server/` 下执行。当前第三批只增加诊断工具及其回归，不修改游戏运行时；已有运行时全量 13630/0 的验收仍见 [独立阵法](halo-roster-reuse-20261110.md)。

主线集成：`1d43703` 以 `f43a88a` 合并主线，运行时树仍为 `9641301f4b7f91372445e3e2df4d482e602384b3`。合并后工具专项 9/0（489.4392ms），日志 `server/data/runtime-verification/continuous-20261110-memory-merged.log`，差异检查通过。
