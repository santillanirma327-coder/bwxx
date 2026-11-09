# 培养型负载内存观测（2026-11-10）

状态：工具验证通过，300 角色实测待补；持续目标 active。负责人 Codex，分支 `codex/continuous-capacity-20261110`，起始主线 `06ace80`。

## 目的和实现

前一轮 300 培养型 120 秒负载通过 3600 场战斗及同库冷恢复，峰值 RSS 932.10MiB，但单一 RSS 峰值不足以区分 V8 分配、可回收临时对象、外部缓冲区和长期持有对象。

`mixedCapacityBench.mjs` 在原 100ms RSS 峰值采样中复用同次 `process.memoryUsage()`，按实际单调时间约每秒记录 rss/heapUsed/heapTotal/external/arrayBuffers，统一 MiB。每阶段单独 reset，保留初始与结束采样，不插值补造阻塞期间的数据。最多 601 点，超长阶段报告 droppedSamples 并保留结束点；返回报告是独立副本。服务进程不强制 GC。

`rankMemoryAudit.mjs` 提供独立强制 GC 诊断：仅接受已完成、通过的培养型隔离压测报告及无活动 WAL 的 `mixed-capacity/*/game.db`，复制到新独立目录并禁止覆盖已有目标；加载角色与配置，依次测量战力/称号/完整榜单缓存，再清空缓存测量。报告记录运行提交、诊断脚本 SHA256、夹具来源 SHA256，输出明确标为 MiB。这是合成持有量测量，不是实时服务的泄漏结论。

## 验证

- `node --test --test-reporter=tap tests/capacity*.test.ts`：9/0（518.6755ms），包括采样间隔与阶段首尾、长阶段上界与丢弃计数、跨阶段重置及结果隔离；日志 `server/data/runtime-verification/continuous-20261110-memory-tools.log`。
- `node tools/mixedCapacityBench.mjs --levels 2 --seconds 3 --profile --fixture cultivated`：`mixed-capacity/run-1794242300920/report.json` passed=true，0 请求/服务端错误、2 场战斗、SQL 完整性 ok、2/2 同库冷恢复；登录 2 个采样，混合 5 个采样，首点 elapsed=0、末点精确匹配阶段 elapsed、全部字段有限非负、无丢弃；来源清单包含新增采样模块。
- `node --expose-gc tools/rankMemoryAudit.mjs config.json`：在创建副本之前拒绝非隔离来源。
- `node --expose-gc tools/rankMemoryAudit.mjs data/runtime-verification/mixed-capacity/run-1794241735408/game.db`：`rank-memory/run-1794242339953/report.json` passed=true，300 角色、三类榜单和清空缓存全部完成，SQL 完整性 ok。原始数据与诊断库在本机忽略目录中。
- 300 角色 120 秒带采样混合负载及同库冷恢复：待实测。

命令均在 `server/` 下执行。当前第三批只增加诊断工具及其回归，不修改游戏运行时；已有运行时全量 13630/0 的验收仍见 [独立阵法](halo-roster-reuse-20261110.md)。
