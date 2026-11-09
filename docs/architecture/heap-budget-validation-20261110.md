# V8 老生代预算隔离验证（2026-11-10）

状态：参数身份烟测通过，300 角色扩大验证待执行；持续目标 active。负责人 Codex，分支 `codex/continuous-capacity-20261110`，起始主线 `05d96a3`。

## 参数口径

测试候选为 `--max-old-space-size=512`，这是老生代上限，不能称作进程内存或 V8 总堆上限。年轻代还占用额外空间，见 [Node.js 24.22.1 命令行文档](https://nodejs.org/download/release/v24.22.1/docs/api/cli.html#--max-old-space-sizesize-in-mib)。本机 Node 24.22.1 的 `getHeapStatistics().heap_size_limit` 实测为 704MiB；初稿分析中把总堆范围误设为 512–640MiB 的断言已纠正。正式启动配置未作调整。

压测报告增加父进程及每次服务子进程的 `execArgv` 和实际 `heapLimitMB`，分别核对首次启动与同库冷重启，避免只记录父进程命令而假设服务也生效。

## 当前验证

- `node --test --test-reporter=tap tests/capacity*.test.ts`：9/0（519.37ms），日志 `server/data/runtime-verification/continuous-20261110-heap-identity-tools.log`。
- `node --max-old-space-size=512 tools/mixedCapacityBench.mjs --levels 2 --seconds 3 --profile --fixture cultivated`：`mixed-capacity/run-1794242946753/report.json` passed=true；0 请求/服务端错误、2 场战斗、SQL 完整性 ok、2/2 同库冷恢复；父进程和两个服务子进程均有该参数，实际总堆上限均为 704MiB。
- 300 培养型 120 秒候选：待执行。对照使用 [内存观测](capacity-memory-observations-20261110.md) 的同运行时默认参数 120 秒轮次，报告实际工作量、内存曲线、请求与延迟及冷恢复，不单凭 RSS 决定是否采用。
