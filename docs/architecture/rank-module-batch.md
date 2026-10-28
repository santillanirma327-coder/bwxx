# 排行投影模块批量读取

2026-10-29，负责人 Codex，分支 `codex/rank-module-batch-20261029`，起点 `ebbb539`。业务 `dc1f6aa`、主线合并 `a86ab1c` 已推送并核对远端。

## 问题与实现

前轮300人CPU采样中同步SQL get自身约4.94秒。隔离内存库探针在300在线角色、20次排行调用中发现dgn/animalSoul/horse/soulBook/rgman各6000次缺失读取，title5800次；总排行耗时524.56ms。探针只用于定位，不能代替完整容量测试，证据为本机忽略目录 `project-optimization/rank-read-probe.log`。

`Repo.loadModules` 使用参数化IN查询，每64个去重key分一批；坏JSON按原单读规则视为缺失。`Player.readMany` 优先真实内存值和未保存引用，只有未缓存模块查询SQLite；全部批次成功后才安装已存在的值，失败不会部分污染缓存。不创建默认值、不标脏、不保存，也不对缺失值增加跨请求负缓存。

`World.rankEntry` 在同步投影内选择14个共同读取模块：dungeon、dgn、animalSoul、heroMethod、heroAttic、artifact、tactics、horse、rune、soulBook、title、hangup、arena、rgman。首次访问所选模块才执行批读；已有覆盖值不查询源。其余模块保持原按需读取，不批量加载英雄背包或战报。预取会提前把这些模块的已有值装入真实Player缓存，和普通read采用相同规则；仅适用于本次同步计算，不应在中途修改源状态或跨await持有该预览。

预览的每个实际读取仍深克隆；预取结果只活在当前预览，下一请求重新查缺失模块。预览显式覆盖readMany，避免继承真实Player缓存方法；嵌套预览、本地默认和覆盖值均从当前视图读取，原saveAll/updateRole/事务禁写约束保持。参见[预览写入边界](preview-write-boundaries.md)和[排行快照约束](rank-snapshot-work.md)。

## 回归与性能方法

新增10项：cache/pending优先、去重顺序、空/全缓存零SQL、缺失/坏JSON后续真实保存立即可见、null/false/0/空串一致、参数化和角色隔离、SQL故障、130key分64/64/2、后批失败不安装前批数据、预览覆盖/嵌套隔离，以及真实排行14单读合为1批读并维持即时称号战力。

修改前22项15通过7失败，其中排行开销断言真实复现14次单读；实现后及补边界后相关81通过、0失败、0跳过，1.607秒。证据 `project-optimization/rank-batch-before.log`、`rank-batch-after.log`，均位于 `server/data/runtime-verification`。

server目录执行：

```powershell
node --test tests/playerReadMany.test.ts tests/previewPlayer.test.ts tests/rankQuery.test.ts tests/fightCapacityProjection.test.ts tests/rankTitle.test.ts tests/crossRank.test.ts tests/arenaRecords.test.ts
node tools/mixedCapacityBench.mjs --levels 50,100,300 --seconds 30 --profile
node --test tests/*.test.ts
node tools/runOptimizationAcceptance.cjs --rank
```

混合负载沿用Windows / Node24.22.1 / i5-1155G7 / 8逻辑核 / 15.79GiB，50/100/300新角色、每阶段目标30秒闭环、info/MAX_FPS300及CPU采样。基线 `mixed-capacity/run-1793209483538`，优化 `run-1793210698345`；源码SHA清单仅repo/player/previewPlayer/world四文件不同，配置/协议/工具一致。各轮自建数据库和动态端口，正式9000/9001、正式存档和时钟不动。

| 在线数 | 命令/秒 前→后 | CPU秒 前→后 | 心跳p95 ms 前→后 | 排行p95 ms 前→后 | 事件循环最大 ms 前→后 |
|---|---:|---:|---:|---:|---:|
| 50 | 55.55→55.45 | 3.889→4.172 | 1.61→1.44 | 21.85→21.72 | 38.11→24.12 |
| 100 | 111.76→111.97 | 7.140→6.828 | 99.85→110.10 | 188.24→206.98 | 184.68→168.95 |
| 300 | 251.04→253.30 | 28.860→27.407 | 3178.61→3166.14 | 3672.68→3715.56 | 3229.61→3189.77 |

300阶段CPU约下降5.0%，命令率仅升0.9%，排行p95反而略增1.2%，RSS峰值461.05→510.36MiB；gzip主JS p95 8994.85→8848.03ms。50CPU也上升，100心跳及排行p95退化。单轮短时闭环结果有调度/GC噪声和不同完成量，不能当作固定工作量CPU结论，也不能称300人流畅或全方位性能提升。当前可靠收益是缺失模块SQL调用合并，剩余深克隆/全在线投影仍需继续定位，高等级大存档和持续负载尚待补充。

最终0请求失败、0服务端ERROR；300角色SQL进度及真正停服同库冷登录全部通过，1305份真实战报、数据库13,381,632 bytes且完整性ok。300实际历时34.413→34.242秒、战报1299→1305，未强行把工作量归为完全相同。日志 `project-optimization/rank-batch-capacity.log`。采样中的主要SQL自身调用由get约4.94秒转为all约3.13秒，但structuredClone JS约7.79→8.18秒、native约1.06→1.26秒；这些采样用于定位，不代表独立等工作量改善比例。


## 最终功能验收

完整 `node --test tests/*.test.ts`：2708通过、0失败、0跳过，72.183秒；`project-optimization/rank-batch-full.log`。

原生正常三项及实际停服同库冷恢复三项通过，证据 `rank-query/optimization-1793210950042`，正常 `rank-query-browser-1793210950906`、冷 `rank-query-browser-1793210969112`。原榜单按钮和头像12064、真实20004升级40→41、即时/冷战力26121一致；页面错误、原包派发错误、资源错误全部0。升级后榜单和冷资料截图已实际查看，19510/19511已无监听。汇总 `project-optimization/rank-batch-native.log`。

合并后相关81通过、0失败、0跳过（`project-optimization/rank-batch-merged.log`）；文档/资源链接345项通过，差异检查通过。工作分支与main均已推送，远端已核实 `a86ab1cd9d7794b2f33eadd5c83934d2a0c89f42`。
