# 英雄预览存档复制

2026-10-29，负责人 Codex，分支 `codex/hero-preview-copy-20261029`，起点 `f245cdf`。本批把已验证的普通数据图复制路径扩展到 `previewPlayer.read('hero')`；不改变英雄养成、装备、属性公式、阵容、协议和持久化。业务 `1e7cc90`、主线合并 `0c6d70d` 已推送并核实远端。

## 实现与边界

复用[关卡预览复制](dungeon-preview-copy.md)的clonePlainSave，不复制另一套实现。英雄数组、装备/印玺附加属性和所有扩展数据均深隔离；循环、别名、稀疏数组和标量保留原生规则，访问器/特殊原型/不可克隆值等仍整根回退原生。bag等其他模块、显式overrides和view.set保持原生structuredClone。每个预览只读一次并缓存自己的复制，新预览立即观察未markDirty的内存成长。

使用上批隔离数据库中的真实结构88英雄存档做500次复制、四轮交替顺序的候选试验：原生138.06/152.90/135.82/132.01ms，普通图102.97/115.93/95.24/88.78ms，输入33,660字符。证据 `project-optimization/hero-copy-candidate.json`。仅证明该输入上的复制耗时下降，不是在线容量或真实网络结论。

新增4项：88英雄全图等价/零原生序列化/装备印玺隔离，多预览即时未保存成长，getter副作用顺序与失败后重读，以及显式overrides/set仍原生复制。初始4项3过1败；实现后相关99项通过、0失败、0跳过，1.616秒。旧关卡用例的“其他模块仍原生”改用bag断言，关卡兼容用例保留。证据 `project-optimization/hero-copy-before.log` / `hero-copy-after.log`。

## 负载方法

server目录运行：

```powershell
node --test tests/heroPreviewCopy.test.ts tests/dungeonPreviewCopy.test.ts tests/previewPlayer.test.ts tests/previewRowCopy.test.ts tests/playerReadMany.test.ts tests/rankQuery.test.ts tests/fightCapacityProjection.test.ts tests/rankTitle.test.ts tests/crossRank.test.ts tests/arenaRecords.test.ts
node tools/mixedCapacityBench.mjs --levels 50,100 --seconds 15 --fixture cultivated --profile
node --test tests/*.test.ts
node tools/runOptimizationAcceptance.cjs --rank
```

基线 `mixed-capacity/run-1793214734833`，优化 `run-1793214916272`，位于本机忽略目录 `server/data/runtime-verification`；源码SHA清单仅previewPlayer.ts改变。先播种100角色，50在线阶段另50离线；88武将/六人阵容/1000历史的合成夹具沿用[高养成负载](cultivated-capacity-validation.md)，不与只有50总角色的前批结果直接比较。Windows / Node24.22.1 / i5-1155G7 / 8逻辑核 / 15.79GiB，info/MAX_FPS300及CPU采样；正式9000/9001、正式数据库和时钟不动。

两轮均通过100角色SQL进度/夹具结构与真正停服同库冷登录，各200战报、数据库15,093,760 bytes、完整性ok，0请求失败/ERROR。日志 `project-optimization/hero-copy-baseline.log` / `hero-copy-capacity.log`。

## 同配置结果与限制

| 在线数 | 命令/秒 前→后 | CPU秒 前→后 | 心跳p95 ms 前→后 | 排行p95 ms 前→后 | 最大事件循环 ms 前→后 | 峰值RSS MiB 前→后 |
|---|---:|---:|---:|---:|---:|---:|
| 50 | 55.40→52.19 | 12.845→11.656 | 1229.25→743.42 | 2000.87→2553.92 | 2342.52→2554.33 | 650.20→636.59 |
| 100 | 31.25→36.46 | 20.703→20.594 | 13934.26→13063.87 | 14036.21→12222.42 | 11056.19→12960.40 | 699.36→681.89 |

gzip主JS p95：50人5006.73→4846.04ms，100人16819.59→15501.62ms。本阶段追加登录50人耗时：首次21629.54→20376.64ms，扩至100人23280.15→21862.93ms。登录阶段有真实心跳与完整初始化，不能将其称为单个请求延迟。

100人排行p95约降12.9%、命令率约升16.7%，但最大事件循环阻塞11.06→12.96秒；50人排行p95和命令率退化。单轮目标15秒闭环的实际耗时：50人17.239→18.470秒，100人19.362→18.375秒；命令完成数955→964 / 605→670，两阶段排行均100次。不得把CPU总量当等工作量比较，不以短测零失败宣布容量达标。此次未重跑300高养成，早先超时失败不能被本轮100人通过覆盖。

下一步应减少排行榜整表投影和不相关进度的重复工作，并继续验证高养成持续负载；保留即时在线成长、时效属性、配置原地修改和返回隔离，不能用无可靠失效的缓存掩盖性能问题。

## 完整验证

完整2732通过、0失败、0跳过，74.667秒，`project-optimization/hero-copy-full.log`。原生正常三项/真正停服同库冷三项通过，`rank-query/optimization-1793215148367`；正常子目录 `1793215149245`、冷 `1793215167521`。真实40→41升级和即时/冷26121战力一致，页面/原包/资源错误全部0，冷头像详情图实际查看，19510/19511监听退出。汇总 `project-optimization/hero-copy-native.log`。文档资源379/0及差异检查通过，合并专项55/0，日志 `project-optimization/hero-copy-merged.log`；工作分支和main均已推送，远端核实 `0c6d70d0bff5705a76793253400320fca71c87a8`。
