# 成就战法付费槽位来源保护（2026-11-04）

负责人Codex，基线9aebd99，分支`codex/achieve-tactics-wear-state-20261104`。正式实例、玩家数据、时钟和备份不动；后台共享affinity3/Idle，浏览器串行，持续目标active。

## 独立复现与边界

四份SQLite `achieve-tactics-wear-probe/probe-1793738682512`确认wear:null和槽位值字符串0暖冷5701仍发8000900物品5个、状态2；冷null覆盖坏原文，日志`achieve-tactics-wear-preflight01.log`。113项第二轮草案旧版5通过/108失败（1416.3228ms），第一轮草案一项历史兼容预期4改回原有3，未把该错误计缺陷。正式对照结果后追加。

预计只扩已有tacticsProgressValidation：存在wear必须对象，每个武将值为槽位对象，位置1～3且值非负安全整数；允许缺失、空对象、零占位、未知合法数值ID，保留根metadata和hero.tactics_list旧回退。复用SQL/pending、所有保存路径及登录绑定前守卫，不新增激活/归属/英雄条件规则。

## 当前验证

业务f503483。113正式旧版5通过/108失败（1551.0145ms），`achieve-tactics-wear-baseline03.log`；补缺失activated坏wear六项后119专项/0（3452.8794ms），`achieve-tactics-wear-extra01.log`。扩大相关2448/0（134592.3771ms），`achieve-tactics-wear-focused01.log`，已包含最终119专项。首轮完整所含旧夹具在其载入后修订，最终以第二轮完整为准。

新增`--achieve-tactics-wear-state`隔离20770/20771，`achieve-tactics-wear-native01.log`正常5组/真正冷1组通过，目录`achieve-tactics-wear-state/optimization-1793739462379`。原101/5701/5401真实鼠标拒绝坏wear，397项零进度；顶号、26秒后台、设置事务、断线和12秒离线都保留原行。只修原行后原奖励精确500元宝、战法令5+2，强化装备、英雄/槽位/进度历史及metadata保持；真正停服同库重启拒坏档、修复正常进入并拒绝重复奖励。页面/资源/派发错误0，5701战法令5个完整原弹窗及冷重复拒绝页面已实看。

原战法`achieve-tactics-wear-gameplay-native01.log`正常3组/真正冷1组通过，目录`tactics-gameplay/optimization-1793739633196`。激活、付费空解锁、穿戴/转移/卸下、图鉴和原装备/属性保持；真正停服同库重启后精确激活/解锁/卸下/图鉴/钱包/背包无重扣重奖。旧星级验收进行中，结果后追加。

## 下一批独立预审

四份SQLite `achieve-hero-tactics-probe/probe-1793739559193`确认旧hero.tactics_list槽位值字符串0或位置4暖冷5701仍发8000900物品5个、状态2，坏hero原文仍在；日志`achieve-hero-tactics-preflight01.log`。wear缺失时原消费者仍回退该列表，后续独立审查列表最小边界和旧档兼容。本批仅验证wear，不提前改变hero列表规则。

原战法真正冷主面板已实看14卡、已激活3/14及对应图标/名字正常。下一批hero旧战法列表专项草案128项旧版7通过/121失败（3156.1916ms），`achieve-hero-tactics-baseline01.log`，包含坏列表/元素/位置/值、保存与绑定前检查以及缺失列表观察兼容；仅预审，不计本批全量。

旧星级`achieve-tactics-wear-old-star-native01.log`正常5组/真正冷1组通过，目录`achieve-hero-star-state/optimization-1793739717178`，页面/资源/派发错误0。完整首轮出现旧gameplayAchievement夹具将4/99非法槽位与合法槽位混写后继续献祭的预期冲突；现将旧测试保留为合法槽位历史/免费默认及不存在英雄不计数，非法槽位由新119项覆盖整源拒绝，并显式检查夹具首次落库成功。运行时不变，补跑原文件/专项及新一轮完整后追加。

夹具修订0d612be，原文件加119专项129/0（4155.0389ms），`achieve-tactics-wear-fixture01.log`。完整第一轮8032通过/1失败、零跳过/取消（462600.1623ms），`achieve-tactics-wear-full01.log`，唯一失败为上述旧夹具。第二轮重新启动，自启动后src/tests保持；业务未改，无需重复已通过原生。

后续候选独立复现：四份SQLite `achieve-dice-state-probe/probe-1793740303747`确认worldDice坏JSON或completedRounds字符串1暖冷5101仍实际发1000390和7000201各1、持久状态2，原文保持，`achieve-dice-state-preflight01.log`；排在旧hero战法列表之后独立审查，不计本批范围。

## 最终完整验证

完整第二轮`achieve-tactics-wear-full02.log`8033/0、零跳过/取消（422727.7341ms），自启动后src/tests保持；运行时f503483、夹具修订0d612be。扩大相关2448/0、夹具及119专项129/0、新来源5/真正冷1、原战法3/冷1及旧星级5/冷1均通过；发布及合并复验结果后追加。

交付前文档/资源944项0失败，发布实施分支后合并复验。

实施分支83a0513已发布，主线合并5921078且src/tests/tools树一致；合并后扩大相关额外纳入原gameplayAchievement十项，共2458/0（86712.4579ms），`achieve-tactics-wear-merged01.log`。完整8033/0适用于同一业务与测试树，文档/资源944项0失败；发布主线并核对远端后接续旧hero战法列表，持续目标active。
