# V8 老生代预算隔离验证（2026-11-10）

状态：工具 `a60581a` 及 300 角色扩大验证通过，持续目标 active。负责人 Codex，分支 `codex/continuous-capacity-20261110`，起始主线 `05d96a3`。

## 参数口径

测试候选为 `--max-old-space-size=512`，这是老生代上限，不能称作进程内存或 V8 总堆上限。年轻代还占用额外空间，见 [Node.js 24.22.1 命令行文档](https://nodejs.org/download/release/v24.22.1/docs/api/cli.html#--max-old-space-sizesize-in-mib)。本机 Node 24.22.1 的 `getHeapStatistics().heap_size_limit` 实测为 704MiB；初稿分析中把总堆范围误设为 512–640MiB 的断言已纠正。正式启动配置未作调整。

压测报告增加父进程及每次服务子进程的 `execArgv` 和实际 `heapLimitMB`，分别核对首次启动与同库冷重启，避免只记录父进程命令而假设服务也生效。

## 当前验证

- `node --test --test-reporter=tap tests/capacity*.test.ts`：9/0（519.37ms），日志 `server/data/runtime-verification/continuous-20261110-heap-identity-tools.log`。
- `node --max-old-space-size=512 tools/mixedCapacityBench.mjs --levels 2 --seconds 3 --profile --fixture cultivated`：`mixed-capacity/run-1794242946753/report.json` passed=true；0 请求/服务端错误、2 场战斗、SQL 完整性 ok、2/2 同库冷恢复；父进程和两个服务子进程均有该参数，实际总堆上限均为 704MiB。
- 300 培养型 120 秒候选：同一命令改 `--levels 300 --seconds 120`，`mixed-capacity/run-1794243052161/report.json` passed=true。39993 条命令、3600 场真实战斗、0 请求失败、0 服务端错误、SQL 完整性 ok、300/300 进度/培养持久化及同库冷恢复。父进程和首启/冷启两个服务子进程均有该参数，总堆上限均为 704MiB。

## 同运行时对照

对照为 `mixed-capacity/run-1794242398634`，两轮均 300 个 220 级角色、每人 88 武将与 1000 副本历史、目标 120 秒及 CPU profiler；运行时/配置/协议文件 SHA 相同。增加的工具元数据不改变游戏逻辑。闭环命令数量略有差异，表中只记录本轮观测，不推导固定收益百分比。

| 指标 | 默认参数 | 老生代 512MiB |
| --- | ---: | ---: |
| 实际混合阶段秒数 | 120.22 | 120.28 |
| 命令数量 | 39858 | 39993 |
| 真实战斗 | 3600 | 3600 |
| 请求/秒 | 331.54 | 332.49 |
| 服务 CPU 秒（user+system） | 101.406 | 99.703 |
| 事件循环 p95 / p99 / max ms | 183.11 / 439.88 / 1012.40 | 160.04 / 314.83 / 797.44 |
| 排行请求 p95 ms | 1154.95 | 1060.96 |
| 峰值 RSS MiB | 934.82 | 533.03 |
| heapUsed 采样区间 MiB | 157.90–663.86 | 147.25–286.51 |
| heapTotal 采样区间 MiB | 596.86–765.61 | 306.14–377.64 |
| external 采样区间 MiB | 18.07–30.38 | 17.97–27.16 |
| 冷恢复 | 300/300 | 300/300 |

候选混合阶段 111 个采样、丢弃 0，结束 heapUsed 211MiB；四个完整 30 秒窗口最低值为 168.08/147.25/155.22/162.14MiB。该候选在当前夹具表现良好，作为可复现启动参数记录；正式启动仍沿用原配置，后续补更大名单及更长运行范围再决定默认预算。接下来优先审查 profile 中实际榜单查询的英雄整档克隆热点，保持对外 Player 快照隔离。

## 主线集成

`11d9b04` 以 `b27edb0` 合并主线，游戏运行时树仍为 `9641301f4b7f91372445e3e2df4d482e602384b3`。合并后工具专项 9/0（579.4ms），日志 `server/data/runtime-verification/continuous-20261110-heap-identity-merged.log`；差异检查通过。
