# 关卡预览存档复制

后续增量：同一兼容复制实现现也用于hero预览，见[英雄预览复制](hero-preview-copy.md)。本文保留当时仅dungeon启用时的测量与边界记录。

2026-10-29，负责人 Codex，分支 `codex/dungeon-preview-copy-20261029`，起点 `076591e`。本批仅优化 `previewPlayer.read('dungeon')` 的深复制，保持服务端权威、真实存档隔离及每次请求即时读取。业务 `8635a4e`、主线合并 `f165f50` 已推送并核实远端。

## 实现与兼容边界

高养成负载每名角色有1000条关卡历史；排行反复复制整个历史图是主要CPU热点之一。新增 `server/src/game/services/clonePlainSave.ts`，普通对象/数组通过自身可枚举字符串属性描述符递归复制，标量直接复制；单次调用的 Map 保持循环和共享引用关系。输出普通对象，保留稀疏数组长度、附加字段、undefined、负零、NaN、Infinity和BigInt；忽略非枚举字段与Symbol键，遵循原生structuredClone规则。

遇到Proxy、访问器、特殊原型、函数/Symbol值、`__proto__` 字段或超过64层嵌套时，放弃中间结果，对**整个根对象**调用原生structuredClone。检查过程中不执行getter，避免回退导致重复读取或改变副作用顺序；不可克隆值继续抛DataCloneError，失败不会进入预览缓存。其他模块、显式overrides和view.set继续使用原生复制。

没有跨请求数据缓存、共享可变对象、真实Player写入或持久化格式变化。旧档trial/endlessAward补齐仍只发生在隔离预览中，未markDirty的在线成长仍立即可见。既有[预览写入隔离](preview-write-boundaries.md)、[模块批读](rank-module-batch.md)及[主表复制](preview-row-copy.md)契约不变。

## 同配置混合负载

server目录运行：

```powershell
node --test tests/dungeonPreviewCopy.test.ts tests/previewRowCopy.test.ts tests/previewPlayer.test.ts tests/playerReadMany.test.ts tests/rankQuery.test.ts tests/dungeonRecords.test.ts tests/dungeonEconomy.test.ts tests/fightCapacityProjection.test.ts tests/rankTitle.test.ts tests/crossRank.test.ts tests/arenaRecords.test.ts
node tools/mixedCapacityBench.mjs --levels 20,50 --seconds 15 --fixture cultivated --profile
node --test tests/*.test.ts
node tools/runOptimizationAcceptance.cjs --rank
```

基线 `mixed-capacity/run-1793214064426`，优化 `run-1793214291690`，位于本机忽略目录 `server/data/runtime-verification`；源码SHA清单仅previewPlayer.ts和新增clonePlainSave.ts不同。Windows / Node24.22.1 / i5-1155G7 / 8逻辑核 / 15.79GiB，同配置info/MAX_FPS300及CPU采样。独立数据库/动态端口，正式9000/9001、正式存档与时钟未改。

两轮均先播种50名高养成角色：88名150级/10星/6阶武将、六人阵容、1000条真实配置历史。20在线阶段另有30离线角色。夹具是合成存档，不是完整养成过程或全装备满养成，不能与starter轮直接横比。详见[高养成负载方法和此前失败](cultivated-capacity-validation.md)。

| 在线数 | 命令/秒 前→后 | CPU秒 前→后 | 心跳p95 ms 前→后 | 排行p95 ms 前→后 | 最大事件循环 ms 前→后 | 峰值RSS MiB 前→后 |
|---|---:|---:|---:|---:|---:|---:|
| 20 | 26.08→26.57 | 4.031→3.391 | 32.81→10.28 | 61.51→40.55 | 68.16→50.23 | 554.01→525.40 |
| 50 | 50.41→50.48 | 8.328→11.781 | 1459.67→915.71 | 3288.16→2994.04 | 3495.95→3003.12 | 559.91→569.96 |

gzip主JS p95：20人1072.81→799.69ms，50人3978.40→3711.42ms。50人排行p95约降8.9%，但CPU和峰值内存上升。闭环阶段实际耗时15.989→19.038秒、完成命令806→961、排行64→100，工作量不同；不得把CPU总量当等工作量对比，也不得声称全面改善。20人完成命令399→400，排行均40次。单轮短测仍含GC/调度噪声。

采样中50人阶段原生structuredClone自身约4579→2026ms，但新增copy自身约3266ms；完成排行数不同，不能简单相减作为净收益。剩余热点包含英雄深复制、历史层数扫描和战力计算。本批未重新验证100/300高养成容量，前批300人超时失败结论仍有效；50人最大阻塞约3秒亦不能称流畅达标。

两轮均0请求失败、0服务端ERROR；50角色SQL进度/夹具结构和真实停服同库冷登录全部通过，140场真实战报，数据库7,802,880 bytes且完整性ok。日志 `project-optimization/dungeon-copy-baseline.log` 与 `dungeon-copy-capacity.log`。

## 功能验证

初始6项用例5过1败，预期失败为大关卡图仍调用原生复制。实现后将特殊键回退和循环/稀疏数组快路径拆成独立用例，共新增7项；相关108通过、0失败、0跳过，21.568秒，覆盖真实排行旧档迁移、深隔离和即时未落盘成长。日志 `project-optimization/dungeon-copy-before.log` / `dungeon-copy-after.log`。

完整2728通过、0失败、0跳过，68.051秒，`project-optimization/dungeon-copy-full.log`。原生正常三项及真正停服同库冷恢复三项通过：`rank-query/optimization-1793214483040`，正常子目录 `1793214483885`、冷子目录 `1793214502115`。真实40→41升级、即时/冷26121战力一致；页面/原包/资源错误全部0，冷头像详情截图实际查看，19510/19511监听已退出。汇总 `project-optimization/dungeon-copy-native.log`。文档资源371项、0失败，差异检查通过；合并专项43/0，日志 `project-optimization/dungeon-copy-merged.log`；工作分支/main已推送，远端核实 `f165f509da62c5a4423b1deddce587d15346524c`。
