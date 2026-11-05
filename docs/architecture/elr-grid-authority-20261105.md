# 幻境格子来源滚动计划（2026-11-05）

负责人Codex，分支`codex/elr-grid-authority-20261105`，基线`3d10796`。持续目标active，完成本批继续下一处有证据的问题；正式实例、存档、备份和时钟保持。

1. [x] 8份SQLite `elr-grid-probe/probe-1793834554078/report.json`：坏传送门status/错误cells形状暖冷仍发10进阶丹，坏或缺失event_type暖冷仍发20卦币。
2. [x] 初33项1通过/32失败（748.6671ms），`elr-grid-baseline01.log`；健康原卦币格精确20且拒重对照通过。
3. [x] `assertElrGridSave` 接入共享 elr 验证：25格、1/4/6/4/8/2/1 六类事件配比、事件1/5限定待战状态、传送门固定可见；暖SQL、冷SQL、pending、复合保存、绑定/顶号前均拒绝坏档，缺失和空列表仍按原逻辑初始化。
4. [x] 专项 `node --test tests/elrGridAuthority.test.ts`：82/0；全仓 `node --test tests/*.test.ts`：12529/0；`node ../tools/verify_handoff.js`：1106/0。
5. [x] 原生 `node tools/runOptimizationAcceptance.cjs --elr-grid-authority` 暖/冷均 passed：真实传送门拒绝坏status且不发10进阶丹，卦币格精确+20，修复后传送门精确奖励；资源、通层、商店旧原生回归也均 passed。
6. [x] 实施分支 `5cc64e1` 已推送，主线合并 `6434bcf`；专项82/0、全仓12529/0、原生暖/冷验收均通过，运行时与验收分支一致，交接检查和远端核对完成。

## 本批实现

`server/src/game/services/elrGridStateValidation.ts` 现在在读取、结算、后台写回和登录绑定前共同检查完整原始棋盘。空数组和缺失 `cells` 仍作为旧存档兼容入口；非空棋盘必须保留原始六类事件数量，传送门必须是状态2，状态3只能出现在普通/精英战斗格。非法档在任何奖励、消费、重置或绑定前保留原始证据，不覆盖数据库。

专项与原生输出保留在忽略目录 `server/data/runtime-verification/elr-grid-authority/optimization-1793878418557/`；相关资源、通层和商店回归分别在 `elr-resources-authority/optimization-1793878671646/`、`elr-gate-authority/optimization-1793878822367/`、`elr-shop-authority/optimization-1793878955869/`。本批未改正式实例、账号存档、备份或时钟。

原始SQLite/日志/截图均留在本机忽略目录`server/data/runtime-verification/`。
