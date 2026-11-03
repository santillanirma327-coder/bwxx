# 成就武将星级来源保护（2026-11-04）

负责人Codex，基线9f27cd4，分支`codex/achieve-hero-star-state-20261104`。正式实例、玩家数据、时钟和备份不动；后台共享affinity3/Idle，浏览器串行，持续目标active。

## 独立复现与最小边界

四份真实SQLite `achieve-hero-star-probe/probe-1793737415563`确认hero.star字符串10/负1暖冷4901仍实际发5013020物品1个、持久已领2，损坏hero原文保持；日志`achieve-hero-star-preflight01.log`。

57专项正式旧版3通过/54失败（1191.4292ms），`achieve-hero-star-baseline02.log`。覆盖SQL/pending、查询/领奖、五种保存、独立Repo、getter、精确修复、登录/顶号及历史观察副作用前检查；前一轮忽略目录草案同样3/54。

沿用heroProgressValidation，只补存在的star必须非负安全整数；缺失旧字段、零、metadata、合法数值超配置及903英雄超容量旧档保留。不新增原星级上限、觉醒条件、归属或链接规则；实际SQL/pending和自有Repo保存守卫、默认前/绑定前校验继续复用。

## 验证

新增`--achieve-hero-star-state`，独立20760/20761、新SQLite与客户端覆盖目录；原101/4901/4601真实按钮拒绝损坏星级，修复精确发500元宝、原5013020物品1个及百年杜康5个，检查后台、断线、顶号和真正停服同库重启。相关/完整、实际升星/觉醒及旧英魂原生结果收齐后追加。

原始日志、数据库、截图和探针仅在忽略目录`server/data/runtime-verification`。

业务faa2fde，相关`achieve-hero-star-focused01.log`2329/0（164566.0752ms）。完整运行中，尚不以专项通过替代完整结果；自启动后src/tests保持。

新来源`achieve-hero-star-native01.log`正常5组/真正冷1组通过，目录`achieve-hero-star-state/optimization-1793738564233`，原101/4901/4601按钮拒绝损坏星级，修复精确发500元宝、5013020物品1个及1000080物品5个。顶号、26秒后台、设置事务、拥有者断线及12秒离线保留坏原文；真正停服同库重启先拒坏源、只修原行后保持全部奖励及历史，页面/资源/派发错误0。原4901完整装备弹窗及真正冷拒绝页面已实看；冷拒绝依据原10006协议及未绑定状态，截图仍为原加载页，不称其显示了额外弹窗。

原升星/觉醒`achieve-hero-star-gameplay-native01.log`正常6组/真正冷2组通过，目录`hero-material-choice/optimization-1793738754582`。原材料对话框父刷新、手动取消/重选、精确消耗ID及原费用、重复拒绝均保持；真正停服同库重启后两角色成长/背包/钱包/材料历史精确一致，升星冷结果截图已实看。

旧英魂`achieve-hero-star-old-soul-native01.log`正常5组/真正冷1组通过，目录`achieve-soul-state/optimization-1793738911484`，页面/资源/派发错误0。

## 下一批独立预审

四份SQLite `achieve-tactics-wear-probe`确认wear:null或槽位值字符串0暖冷5701仍发8000900物品5个，冷null还覆盖坏原文，日志`achieve-tactics-wear-preflight01.log`。槽位专项忽略目录第二轮草案113项旧版5通过/108失败（1416.3228ms），`achieve-tactics-wear-baseline02.log`；第一轮草案一个旧历史兼容预期写成4而实际应为原有3，已修正，不计为缺陷证据。后续正式对照，再最小wear对象/槽位边界，保留缺失、空解锁、未知合法数值ID和旧hero列表回退；本批运行时未新增wear限制。

## 最终完整验证

完整`achieve-hero-star-full01.log`7914/0，零跳过/取消（561871.8412ms），自启动后src/tests保持。相关2329/0、新来源5/真正冷1、原升星/觉醒6/冷2、旧英魂5/冷1均通过；文档/资源和合并后复验结果另追加。

交付前文档/资源937项0失败，分支发布后合并并核对运行时树。

实施分支5d8d077已发布，主线合并330c0b3且src/tests/tools树一致；合并后相同扩大相关2329/0（85722.0027ms），`achieve-hero-star-merged01.log`。完整7914/0适用于相同业务和测试树；文档/资源937项0失败。发布主线并核对远端后接续槽位来源，持续目标active。
