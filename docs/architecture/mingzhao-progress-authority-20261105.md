# 冥沼永久通关来源保护计划与验收（2026-11-05）

持续目标active。分支`codex/mingzhao-progress-authority-20261105`，基线`f321c77`。本批保护永久通关层、累计通关次数、导航及得分/最近通关字段。

1. [x] 六份真实SQLite复现`mingzhao-progress-probe/probe-1793889974938/report.json`：旧暖缓存遮蔽错误floors/totalPass并覆盖较新永久层和累计次数；冷字符串totalPass/curId被数值化覆盖，坏scoreTime仍成功详情和后台保存。92项基线1通过/91失败，`mingzhao-progress-baseline.log`。
2. [x] 新增`mingzhaoProgressStateValidation.ts`并接入完整冥沼来源/保存守卫。原七类别各24层的canonical key和数值1记录严格校验；curId/lastClearId只允许0或原168层，累计次数非负安全整数，scoreTime非负uint32整数。显式坏字段不默认、不转换，缺失旧字段只在真实模块进入初始化。
3. [x] 永久层集合及累计通关次数不得回退，不受周重置影响；导航并不等于通关，合法返回旧层和新周清导航/时间仍保留。统一积分/次数/凭证/通关完整守卫，登录10006/10007在绑定/顶号前、后台保存、商城及榜单同样检查。
4. [x] 新增92专项、相关459/0，`mingzhao-progress-related01.log`；专项独立92/0。冷热SQL、pending、坏层数组/键/标记、错误导航/总次数/时间及lastClearId、较新永久进度、六种绑定/顶号及修复重试、缺失旧字段和全部168层跨周/metadata保持通过。
5. [x] 全仓`mingzhao-progress-full01.log`12871/0，无跳过，117275.8204ms。
6. [x] 原生`--mingzhao-progress-authority`独立21160/21161，最终`mingzhao-progress-native02.log`及`mingzhao-progress-authority/optimization-1793891567121`暖/同库停服冷两份report passed，errors/nativeErrors/failedRequests空。原生下一层鼠标拒绝坏层、较新永久层、字符串次数和坏时间，SQL字节/库存保持；修复后真实下一层成功，50元宝购买后550元宝。冷同角色保留永久层/累计次数/metadata，真实已通关标记可见，原生下一层不新增进度和收益；坏角色10006在绑定前拒绝。已实看暖较新层拒绝、冷已通关及冷坏登录截图。首轮暖业务通过但冷工具未等入场自动详情刷新、预期4002实际4003失败；工具等待入场请求并显式核显示层后完整重跑通过，未改生产导航规则。
7. [x] 原玩法`mingzhao-progress-gameplay01.log`与`mingzhao-gameplay/optimization-1793891179749`正常6组/停服重启后6组通过，两份report passed，errors/nativeEventErrors/failedRequests空。真实双队三胜/掉落积分/凭证经验/0与3档领取/榜单、三档购次/第四次拒绝及真实败局双录像/重登保持。第二轮创建新隔离角色，旧角色同库持久由本专项验证。
8. [x] 文档资源1145项0失败、差异和工具语法检查通过。
9. [x] 实施`c802b35`及主线合并`89398eb`均已推送，`git ls-remote`核对两个远端分支。本流水提交仅补交付记录。

验收命令（在server目录）：

```powershell
node --test tests/shopEconomy.test.ts tests/mingzhao*.test.ts
node --test tests/*.test.ts
node tools/runOptimizationAcceptance.cjs --mingzhao-progress-authority
node tools/runOptimizationAcceptance.cjs --mingzhao-gameplay
```

日志在忽略的`server/*.log`，SQLite/报告/截图在忽略的`server/data/runtime-verification/`。正式实例、正式数据库及系统时钟保持。布阵和最近战报字段仍按已有模块业务检查，后续若审查来源差异须先独立复现。
