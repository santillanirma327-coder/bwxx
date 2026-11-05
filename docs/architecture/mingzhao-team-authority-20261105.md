# 冥沼布阵来源保护计划与验收（2026-11-05）

持续目标active。分支`codex/mingzhao-team-authority-20261105`，基线`a8a17bc`。本批检查原两队布阵的真实SQL、pending和冷读取来源。

1. [x] 六份真实SQLite复现`mingzhao-team-probe/probe-1793892694107/report.json`：暖缓存遮蔽null/对象/字符串英雄ID并在saveAll覆盖SQL；冷null被默认空队，字符串ID和跨队重复英雄可读可保存。94项基线全部失败，`mingzhao-team-baseline.log`。
2. [x] 新增`mingzhaoTeamStateValidation.ts`，统一积分/次数/凭证/永久通关/布阵完整守卫。缺失teams兼容；显式数据须为最多两支46/47队，每队最多6位，位置1..6、英雄正int32，严格数字，不允许重复队型/位置/跨队英雄。独立验证SQL与pending，后台保存、登录10006/10007绑定和顶号前同样保护。
3. [x] 布阵允许编辑，不施加历史单调约束；合法部分队、空队、存档空数组、旧档缺字段初始化和metadata保留。守卫不要求英雄仍持有，英雄分解/转移后的旧引用仍由挑战业务拒绝。11157无res/msg，来源坏时记录错误且不发送假空队，不覆写客户端队伍，也不覆写SQL。
4. [x] 新增94项，相关553/0，`mingzhao-team-related02.log`。冷热SQL/pending全部坏shape、查询无异常泄漏/无假成功、保存/购次/挑战/领奖/后台保存保留证据、六种绑定/顶号拒绝和修复重试、合法改阵与缺失字段通过。既有legacy挑战测试改用直接SQL注入，避免测试自身绕过新保存守卫。
5. [x] 全仓`mingzhao-team-full01.log`12965/0，无跳过，120656.9575ms。
6. [x] 原生`--mingzhao-team-authority`独立21170/21171，`mingzhao-team-native01.log`和`mingzhao-team-authority/optimization-1793893290001`暖/同库停服冷两份report passed，errors/nativeErrors/failedRequests为空。原生查询拒绝null/对象/字符串ID/跨队重复且客户端队伍不变，真实鼠标保存拒绝且不触发挑战、扣费或覆盖SQL；修复后真实鼠标保存成功并触发真实败局，两队/次数/600元宝/主阵容保持。冷同角色真实原两队界面/metadata/600元宝保持，坏角色10006在绑定前拒绝。已实看暖重复英雄拒绝、冷原队伍及冷坏登录截图。
7. [x] 原玩法`mingzhao-team-gameplay01.log`和`mingzhao-gameplay/optimization-1793893309611`两轮各6组通过，report passed且errors/nativeEventErrors/failedRequests为空；真实双队三胜/掉落积分/凭证经验及0与3档领奖/榜单/三档购次及第四次拒绝/真实败局及重登通过。第二轮新隔离角色，原角色同库持久由专项验证。
8. [x] 文档资源1153项0失败、git diff --check、CJS工具语法及TypeScript真实模块装载通过；关键截图已实看。
9. [x] 实施`07a9c63`及主线合并`a0024b7`均已推送，`git ls-remote`核对两个远端分支。本流水提交仅补交付记录。

验收命令（在server目录）：

```powershell
node --test tests/shopEconomy.test.ts tests/mingzhao*.test.ts
node --test tests/*.test.ts
node tools/runOptimizationAcceptance.cjs --mingzhao-team-authority
node tools/runOptimizationAcceptance.cjs --mingzhao-gameplay
```

日志在忽略的`server/*.log`，SQLite/报告/截图在忽略的`server/data/runtime-verification/`。正式实例、正式数据库及系统时钟保持。合法SQL布阵与pending不同可来自正常编辑，不以差异本身拒绝。
