# 预览角色主表复制

2026-10-29，负责人 Codex，分支 `codex/preview-row-copy-20261029`，起点 `dc7c095`。本批只调整预览角色主表的复制方式，不修改模块克隆、真实Player、持久化、战斗或协议。业务 `8111146`、主线合并 `432e622` 已推送并核实远端。

## 定位与兼容约束

前批300人CPU采样 `mixed-capacity/run-1793210698345/cpu-mixed-300.cpuprofile` 中，structuredClone主要仍来自英雄/关卡等模块，角色主表的调用链自身采样约0.92秒。主表SQLite列均为字符串/数字等标量；这些值直接复制已足够形成独立对象。

`previewPlayer` 的内部cloneRow先拒绝Proxy及特殊原型快路径，逐个检查自身可枚举字符串字段的描述符：全部为标量数据字段时复制到新普通对象；遇到访问器、对象、函数、Symbol值或 `__proto__` 键，整个对象回退原生structuredClone。非枚举与Symbol键继续按原生规则忽略。null原型SQLite行也输出普通对象，保持原行为。

访问器在检查阶段不执行，避免回退时读取两次或改变getter顺序；嵌套/循环/Date仍完整深隔离，Proxy与不可克隆字段仍抛DataCloneError。所有模块继续原深克隆；新预览每次重新复制当前主表，不缓存在线身份/VIP/等级。原[预览禁写](preview-write-boundaries.md)、[模块批读](rank-module-batch.md)约束不变。

试验中逐字段defineProperty的通用实现比原生更慢，未采用。最终仅普通标量行使用字段赋值；不以小对象微基准代替真实负载结论。

## 验证

新增6项：标量完整性含负零/NaN/Infinity/BigInt/undefined和零序列化调用、null原型/隐藏字段/Symbol键、嵌套循环与Date隔离、getter一次读取及副作用顺序、特殊原型和原型键、Proxy/函数/Symbol值拒绝。初始6项4过2失败，修后相关87通过、0失败、0跳过，1.688秒。证据 `project-optimization/row-copy-before.log`、`row-copy-after.log`，位于本机忽略目录 `server/data/runtime-verification`。

server目录命令：

```powershell
node --test tests/previewRowCopy.test.ts tests/playerReadMany.test.ts tests/previewPlayer.test.ts tests/rankQuery.test.ts tests/fightCapacityProjection.test.ts tests/rankTitle.test.ts tests/crossRank.test.ts tests/arenaRecords.test.ts
node tools/mixedCapacityBench.mjs --levels 50,100,300 --seconds 30 --profile
node --test tests/*.test.ts
node tools/runOptimizationAcceptance.cjs --rank
```

本轮基线为前批 `mixed-capacity/run-1793210698345`，优化轮 `run-1793211341232`，源码SHA清单唯一变化为previewPlayer.ts，配置/协议/工具相同。同机Windows / Node24.22.1 / i5-1155G7 / 8逻辑核 / 15.79GiB，50/100/300新角色各目标30秒闭环、info/MAX_FPS300及CPU采样；自建数据库/动态端口，不改正式9000/9001、正式存档或时钟。

追加大存档回归：88名150级武将、6人阵容、1000条旧关卡记录；查询内旧档迁移不能写回真实trial，返回结果修改不污染来源，未markDirty成长和身份即时可见，缓存重建仍一致。此为合成真实结构的功能夹具，不宣称已覆盖300个高养成账号容量。最终相关88通过、0失败、0跳过，1.514秒。

## 同负载结果

| 在线数 | 命令/秒 前→后 | CPU秒 前→后 | 心跳p95 ms 前→后 | 排行p95 ms 前→后 | 事件循环最大 ms 前→后 |
|---|---:|---:|---:|---:|---:|
| 50 | 55.45→55.65 | 4.172→4.281 | 1.44→1.47 | 21.72→22.05 | 24.12→39.06 |
| 100 | 111.97→112.18 | 6.828→7.172 | 110.10→103.19 | 206.98→184.70 | 168.95→185.73 |
| 300 | 253.30→263.12 | 27.407→26.609 | 3166.14→3060.71 | 3715.56→3564.07 | 3189.77→3485.47 |

最终0请求失败/0服务端ERROR，300角色SQL进度与真正停服同库冷登录全过，1329份真实战报、数据库13,479,936 bytes且完整性ok；日志 `project-optimization/row-copy-capacity.log`。300阶段命令率约升3.9%，排行p95约降4.1%，RSS峰值510.36→470.91MiB，gzip主JS p95 8848.03→8612.20ms；但最大事件循环阻塞上升，50指标多数退化、100CPU也上升。实际历时34.242→32.912秒、战报1305→1329，不是完全等工作量CPU测量；单轮结果含调度和GC噪声，不能据此称300人流畅。

采样确认主表路径不再调用structuredClone：前轮该路径JS/native自身采样合计约1098ms，本轮cloneRow自身约416ms。所有structuredClone自身采样合计约9442→7961ms；完成量不同，只用于核实调用位置变化。最大的英雄/关卡模块克隆仍保留，后续必须在只读隔离不变的前提下继续审查。


## 完整功能验收

完整2715通过、0失败、0跳过，67.168秒；`project-optimization/row-copy-full.log`。原生正常三项及真正停服同库冷恢复三项通过，`rank-query/optimization-1793211629465`，正常 `1793211630335`、冷 `1793211648507`；真实40→41升级、即时与冷26121战力一致，页面/原包/资源错误全部0，冷资料截图实际查看，19510/19511已退出。汇总 `project-optimization/row-copy-native.log`。合并相关88/0（`project-optimization/row-copy-merged.log`）、文档资源350/0及差异检查通过。工作分支和main均已推送，远端核实 `432e62293dd7df1dea3a1bc0797f351edac0ba49`。
