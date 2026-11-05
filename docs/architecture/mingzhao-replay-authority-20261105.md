# 冥沼最近战报来源保护计划与验收（2026-11-05）

持续目标active。分支`codex/mingzhao-replay-authority-20261105`，基线`7c3b249`。

1. [x] 六份真实SQLite复现`mingzhao-replay-probe/probe-1793893821086/report.json`：暖SQL的null/字符串录像ID被缓存遮蔽，11155仍返回成功和14002，saveAll覆盖证据；冷重复录像可播放，冷null/pending坏值可保存；同角色第二次真实败局经济和进度完全相同时，旧暖缓存仍成功回放并覆盖较新两条战报引用。84项有效基线全部失败，`mingzhao-replay-baseline02.log`。
2. [x] 新增`mingzhaoReplayStateValidation.ts`并接入完整冥沼来源/保存守卫。显式lastBattle为对象、原168层之一、两条不同正安全整数录像ID；缺失旧字段兼容且只读不初始化。battle_record为AUTOINCREMENT，已有引用不得删除、用同ID换层或用旧录像混入新的两条引用；完整新战斗可替换，败局同样保护。未知metadata保留。
3. [x] 11155回放在读缓存前独立校验SQL/pending，来源拒绝返回res0、不发送14002、不保存；仍保留真实录像类型/楼层/场次/角色/非空回合检查。统一守卫覆盖登录10006/10007绑定和顶号前、后台保存、经济与榜单读取。
4. [x] 新增88专项，相关641/0，`mingzhao-replay-related01.log`；坏SQL/pending/冷shape及六种绑定/顶号/修复重试、较新真实败局、删除/换层/混搭旧引用拒绝、修复后两条真实回放、合法新败局和旧字段缺失保持通过。初次测试fixture沿用布阵测试的周四时间却挑战周一，已改固定周一并强制断言初始战斗res1，随后重跑有效基线；生产时钟未改。
5. [x] 全仓`mingzhao-replay-full01.log`13053/0，无跳过，126855.5475ms。
6. [x] 原生`--mingzhao-replay-authority`独立21180/21181：坏SQL真实录像行按钮拒绝、修复后两场回放、同角色停服冷保留和新真实败局引用替换。首轮来源拒绝及第一场回放通过，第二场按钮因结果列表未滚动被鼠标命中检查拒绝；工具补列表滚动后完整重跑：`mingzhao-replay-native02.log`与`mingzhao-replay-authority/optimization-1793894291815`暖/同库停服冷两份report passed，errors/nativeErrors/failedRequests为空。三个坏引用真实鼠标拒绝且不发录像/不覆盖；修复后两条真实录像鼠标播放正确队伍且库存/次数/进度/引用不变。冷同角色保留旧完整引用，下一场真实败局产生两个更大ID，两条原生回放仍通过；坏角色10006绑定前拒绝。已实看暖重复引用拒绝、冷第二场原生回放及冷坏登录截图。
7. [x] `mingzhao-replay-gameplay01.log`与`mingzhao-gameplay/optimization-1793894128250`两轮各6组通过，report passed且errors/nativeEventErrors/failedRequests为空；双队三胜/掉落积分/凭证经验及0与3档领奖/榜单/三档购次及第四次拒绝/真实败局和重登通过。第二轮新隔离角色，同角色跨停服由本专项验证。
8. [x] 文档资源1161项0失败、git diff --check及CJS工具语法检查通过，关键截图已实看。
9. [x] 实施`6e0b5e2`及主线合并`3082a6f`均已推送，`git ls-remote`核对两个远端分支。本流水提交仅补交付记录。

验收命令（在server目录）：

```powershell
node --test tests/shopEconomy.test.ts tests/mingzhao*.test.ts
node --test tests/*.test.ts
node tools/runOptimizationAcceptance.cjs --mingzhao-replay-authority
node tools/runOptimizationAcceptance.cjs --mingzhao-gameplay
```

日志在忽略的`server/*.log`，SQLite/报告/截图在忽略的`server/data/runtime-verification/`。正式实例、正式数据库及系统时钟保持。此批不推测或重写已有录像内容，仅保护最近一战引用及回放来源。
