# 成就主编队来源保护（2026-11-04）

负责人Codex，基线9abde55，分支`codex/achieve-formation-state-20261104`，业务bce6ff1。正式9000/9001、真实玩家数据、时钟和备份不动；后台共享affinity3/Idle，浏览器串行。

## 独立复现与最小边界

两轮八份SQLite `achieve-formation-probe/probe-1793732362316`、`achieve-formation-shape-probe/probe-1793733194861`确认formation坏JSON、字符串武将ID和第7号非法站位暖/冷201仍发100元宝及100000铜钱；旧22308450战力资格被保留，冷坏JSON被默认空编队覆盖。日志`achieve-formation-preflight01.log`/`02.log`。

新增formationProgressValidation，仅约束已有formation必须对象；主pos存在时必须对象，站位1～6，ID为非负安全整数。保留缺失旧pos、合法零占位、trial/bySign及未知metadata，不新增重复ID、武将归属或辅助编队约束。getFormation和computeFightCapacity在默认/计算前检查实际SQL/pending并安装自有Repo保存守卫，成就刷新及创建预览前独立校验真实来源。

原14012查询和直接onEnter在坏档时返回安全空编队；14010明确拒绝且不改原文。LoginModule在绑定/顶号前校验候选Player，坏主编队基础数据无法完整下发时明确10006/10007拒绝，修复后原协议重试。后台/离线/附带事务不能覆盖损坏原文，实际pending修复后精确保存。

## 自动与原生验证

- 101专项正式旧版3通过/98失败（1740.7934ms），`achieve-formation-baseline02.log`；此前隔离草案一致3/98。覆盖JSON/主pos/值/站位错误、暖冷SQL及pending、查询/领奖、五类保存、独立Repo、getter、全奖修复和合法旧字段。
- 后补2项14010/14012/onEnter/真实战力及6项Session/World登录拒绝与修复，共109专项。首轮相关1480/0（35619.8317ms），最终扩大编队、全部成就/英雄/战斗/玉石/活动/攻城/登录/榜单及预览2282/0（138919.1308ms），`achieve-formation-focused02.log`。完整及合并复验收齐后追加。

从server运行`node tools/runOptimizationAcceptance.cjs --achieve-formation-state`，独立20690/20691、新SQLite/客户端覆盖目录；`achieve-formation-native01.log`正常5/真正冷1通过，页面/资源/原派发错误均0。目录`achieve-formation-state/optimization-1793733924743`。

101/201/401三种原按钮真实鼠标拒绝暖坏源，397行零进度；真实第二客户端顶号预检拒绝、26秒后台、无关设置成功与12秒离线均不覆盖坏原文。精确恢复原行后原按钮发500+100元宝及100000+50000铜钱，总600元宝/150000铜钱；六英雄、主队/试练/其他编队、metadata、强化装备和付费记录保持，三项重复拒绝及正常重登保持。真正停服同库重启注入坏编队，online0且原生明确显示编队存档异常；修复后正常进入、保留全奖已领并拒重。原201整奖弹窗及冷拒绝截图已实看。

旧武将来源与原擂台正常/真正冷回归另追加。

## 下一批独立预审

四份SQLite `achieve-tactics-probe/probe-1793734166555`确认tactics坏JSON及activated字符串1暖冷5401仍领奖，冷坏JSON被覆盖为空对象；第二轮另四份SQLite `achieve-tactics-probe/probe-1793734298889`已核对真实背包均增加8000900物品2个。日志`achieve-tactics-preflight01.log`；本批未处理战法源，下一批最小实际消费schema及合法旧字段兼容另验。

原始日志、截图、数据库和探针仅在忽略目录`server/data/runtime-verification`。持续目标active，用户叫停前继续。

旧武将来源`achieve-formation-old-hero-native01.log`正常5/真正冷1通过，目录`achieve-hero-state/optimization-1793734099146`。下一批战法83专项草案仅在忽略目录，对当前编队运行时3通过/80失败（4726.2635ms），`achieve-tactics-baseline01.log`；不计入本批完整测试。

原擂台`achieve-formation-old-arena-native01.log`正常及真正同库冷恢复均通过，两个passed:true、页面/资源错误0；目录`arena-rank/optimization-1793734285938`。真实挑战、战报重播、统计、移动端均通过，已实看冷移动统计截图。文档/资源905项0失败。

## 最终完整验证

完整`achieve-formation-full01.log`7604/0，零跳过/取消（519248.6412ms）；bce6ff1运行时启动后src/tests/tools未修改，最终文档/资源908项0失败。发布实施分支并合并后复验与远端核对另追加。

## 合并交付

实施分支403dd86已发布，主线合并f11aaeb，server/src、tests及tools树一致。合并后相同扩大相关2282/0（89033.804ms），`achieve-formation-merged01.log`；完整7604/0适用于相同运行时代码。最终文档/资源908项0失败，发布主线并核对远端，接续战法来源批，持续目标active。
