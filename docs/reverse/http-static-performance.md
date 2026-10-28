# HTTP 静态资源与请求路径优化

2026-10-28 启动、2026-10-29 验证：基于 Gitee `origin/main` / `3251add` 的性能审查与优化。

业务提交 `7ce66da`，主线合并 `2352939`；均已推送并核实远端 main。合并后新增专项21/0、文档资源302/0。后续变更以项目流水为准。

## 发现与修改

- 游戏资源请求原来在事件循环内逐个 `existsSync`、`statSync` 并用 `readFileSync` 读完整文件。现在用异步 `stat` 找文件，并通过 `createReadStream` / `pipeline` 流式发送；大文件由流背压控制，不再一次性复制到 Node 堆内存。
- 资源查找顺序保持为补丁覆盖目录、主资源目录、APK 扁平兜底、既有占位响应。MIME、跨域和 `no-cache, no-store, must-revalidate` 行为保留。未压缩响应提供原文件长度，压缩缓存命中时提供压缩长度；流式 gzip 及 gzip HEAD 不预先声明长度。`HEAD` 返回对应状态和内容类型，不发送文件内容。
- gzip 按 `Accept-Encoding` 协商（`gzip;q=0` 不压缩），只处理至少 1024 bytes 的文本资源。压缩缓存上限 32 MiB / 128 条，单源文件上限 8 MiB；每次请求核验 inode、大小、mtime、ctime，同版本并发复用压缩任务。最多同时缓存压缩 4 个不同版本，超出或大文件改用流式 gzip。缓存不包含玩家数据或动态接口结果。
- 缺失 PNG/JPG 占位文件改为异步读取；合成 `.jmap` 保留成功后缓存、缺文件时后续请求继续重试的语义。缺音频仍为 404，其他缺失资源仍使用既有 notice 或 404 分支。
- 轻量路由不再先等待无用的请求 body。登录仍解析 query/body token，GM 仍解析 JSON body；不读取 body 的业务路由维持原有响应。
- 路径解析使用 `path.relative` 校验根目录边界，拒绝解码后的目录穿越路径。
- `client/index.html` 按manifest顺序并行下载初始脚本，仍按原顺序执行并在全部成功后启动 Egret。
- 服务端为重复的SQLite SQL语句使用有256条上限的连接级LRU缓存，缓存只复用已编译语句，不缓存查询结果。
- 服务器启动器在加载 TypeScript ESM 依赖图前启用 Node 24 编译缓存，首次冷启动仍需编译。默认缓存目录 `server/data/cache/node` 已忽略；`NODE_COMPILE_CACHE` 可指定独立位置，`NODE_DISABLE_COMPILE_CACHE=1` 可关闭，原 `node src/main.ts` 仍可运行。
- `battleSkill.ts`承接纯技能描述解析，`http/staticClient.ts`承接静态文件托管，减少两个热点职责集中在单个大文件中的耦合。服务端WebSocket和游戏协议接收缓冲改用分段队列，避免每个TCP分片都复制此前累积的整段缓冲。

## 性能观测

环境为 Windows、Node.js 24.22.1、同一工作站、本机回环、隔离端口和隔离数据库。基线取最新主线`3251add`的独立worktree；每侧6次启动，首轮视作冷启动、后5次取中位数。HTTP 各侧以 8 个并发任务各请求 6 次，共 48 次客户端主 JS 请求，同时执行健康检查；压缩侧使用相同脚本和请求参数：

| 项目 | 修改前 | 修改后 |
|---|---:|---:|
| 第一轮可用时间（含编译缓存初始化） | 535 ms | 588 ms |
| 后续5轮启动中位数 | 503.60 ms | 293.61 ms |
| 5万次同SQL SQLite读取中位数 | 252.71 ms | 54.59 ms |
| 10万次配置sheet访问 | 20.37 ms | 7.62 ms |
| 48次未压缩主JS总耗时 | 484.07 ms | 497.87 ms |
| 未压缩期间健康检查中位数 | 53.49 ms（7样本） | 7.46 ms（21样本） |
| 48次gzip主JS总耗时 | 479.56 ms | 231.28 ms |
| gzip后每份主JS | 5,820,567 bytes | 1,429,272 bytes |
| 并发gzip峰值RSS | 132.26 MB | 62.70 MB |

在该本机用例中，warm启动中位数约下降42%，重复SQL读取耗时约下降78%，gzip主JS体积约下降75%、48次传输耗时约下降52%。首轮启动慢53 ms，是编译缓存首次建立；单独的未压缩48请求总耗时没有改善，说明静态服务的收益主要在并发期间降低事件循环阻塞，而不是每次单请求都更快。压缩结果会受CPU、盘缓存和其他负载影响；该基准不是生产环境容量测试。基准实现为`server/tools/performanceBench.mjs`，输出保留在本机忽略目录。

## 验证

- `node --test tests/*.test.ts`：2656项通过，0失败，0跳过。
- 独立专项还覆盖压缩协商/缓存淘汰、HTTP客户端中断、数百KB WebSocket分帧、分段TCP头、ping和多包队列；相应文件在`server/tests/`。
- `node tools/checkEnvironment.cjs`：Node/Git/项目目录检查通过。
- `node tools/runOptimizationAcceptance.cjs`：隔离29780/29781及独立数据库运行阶段奖励真实客户端两项、停服同库重启冷验收两项，均通过；截图和报告保留在本机忽略目录。

首轮启动没有更快，后续 warm 启动明显更快。启动模块装载顺序和处理器注册语义未改。`battle.ts` 拆出 356 行纯技能描述解析到 `battleSkill.ts`，保留原测试导出入口，完整战斗回归通过。

本机原始证据（不入库，避免提交账号与数据库）：`server/data/runtime-verification/project-optimization/` 下 `baseline-final.json`、`optimized-final.json`、`full-final.log`、`native.log`。原生首次正常/同库冷验收在 `hangup-stage-award-audit/optimization-1793203126999/`。性能采样完成于网络队列替换前，覆盖完整 HTTP/SQL/启动改动，未以该数据宣称网络队列提速比例。完整测试和冷重启已覆盖最终网络代码。

发布前使用整理后的 `runOptimizationAcceptance.cjs` 从仓库根目录再次执行，最终全部源码的正常两项与冷恢复两项均通过，页面/资源错误为 0；报告根 `hangup-stage-award-audit/optimization-1793204635268/`（正常 `1793204636147`、冷 `1793204714520`），汇总 `project-optimization/native-final.log`。关键冷恢复截图已实际查看，显示新档下一档40、普通20已领取及旧档下一档60。`node tools/checkEnvironment.cjs --browser` 无失败，`node ../tools/verify_handoff.js` 302项检查通过。

## 后续开发

代码结构盘点显示，服务端以单进程按`core`、`db`、`data`、`net`、`game/modules`、`game/services`、`http`分层。`guild.ts`仍有2949行，之后按纯函数/明确职责逐个拆分并以完整回归守行为。身份认证、GM授权和真实支付验证是服务端权威方向尚未完成的安全边界，现状与原则见[服务端权威架构审查](../architecture/server-authoritative.md)。本轮之后按项目流水继续征收活动`19021/19023`，规则缺口见[征收活动迁入前审查](tax-activity-premerge-audit.md)；不要推定固定周循环或修改尚未设计的半周年礼包。
