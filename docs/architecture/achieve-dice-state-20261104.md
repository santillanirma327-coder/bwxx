# 成就云游来源保护（2026-11-04）

负责人Codex，基线9e16bd8，分支`codex/achieve-dice-state-20261104`。正式实例、玩家数据、时钟和备份不动；后台共享affinity3/Idle，浏览器串行，持续目标active。

## 独立复现与边界

四份SQLite `achieve-dice-state-probe/probe-1793740303747`确认worldDice坏JSON或completedRounds字符串1暖冷5101仍发1000390及7000201各1、状态2，原文保持。另六份`achieve-dice-legacy-probe/probe-1793741082486`确认缺失累计字段的旧格式round/index/maze_id字符串也仍发同奖；日志`achieve-dice-state-preflight01.log`、`achieve-dice-legacy-preflight01.log`。180草案旧版4通过/176失败（1812.7846ms），`achieve-dice-state-baseline01.log`；正式对照后追加。

预计最小根对象及存在的completedRounds/maze_id/round/index非负安全整数，保留缺失字段、零和metadata，原地图/每日轮次/累计迁移和配额逻辑保持；getter默认前、成就任何刷新/预览和角色绑定前校验真实源，复用自有Repo保存守卫。原浏览器工具依赖固定旧日期及游戏时钟命令，本批另增当前自然日隔离玩法及真正同库重启工具，不执行旧时钟流程；跨日单测使用本地World桩，不改实际时钟。

180正式旧版4通过/176失败（2018.1132ms），`achieve-dice-state-baseline02.log`。首次原生`achieve-dice-state-native01.log`在工具隔离目录断言处失败（新工具字符串误写成achieve-dice-state-state），未创建玩家或执行浏览器业务，不计通过；已修正为实际隔离目录并重跑。

## 当前验证

业务9096efd，扩大相关2779/0（91823.8625ms），`achieve-dice-state-focused01.log`，包含原云游13项、成就/英雄/战法/战斗/编队/预览/登录及历史/献祭。完整运行中，自启动后src/tests保持。

新来源第二轮`achieve-dice-state-native02.log`正常5组/真正冷1组通过，目录`achieve-dice-state/optimization-1793742646074`。隔离20790/20791，原101/5101/5401鼠标拒绝坏累计字段，397行归零；顶号、26秒后台、设置事务、拥有者断线和12秒离线保留坏原文。只修原行精确发500元宝、1000390与7000201各1及8000900物品2个，强化装备/武将/培养历史/云游进度及metadata保持；真正停服同库重启拒坏源、修复正常进场且拒重。页面/资源/派发错误0，截图实际复核后追加。

当前自然日原云游`achieve-dice-state-gameplay-native01.log`正常4组/真正冷1组通过，目录`world-dice-gameplay/optimization-1793742850547`。真实原按钮掷骰逐格奖励与原付费骰子消耗精确，完成一轮后日常16和成就5101原奖各一次，普通重登保持；原重置按钮在当天实际6元条件下进第二轮、免费额度耗尽保持，第二轮首掷精确扣1骰并发每格奖励。真正停服同库重启精确地图/累计/钱包/背包与已领奖保持，重领和未完成轮次重置拒绝；页面/资源错误0。全程当前自然日无GM时钟命令，跨日由已有World桩单测覆盖。截图复核另追加。

## 下一批独立预审

四份SQLite `achieve-attic-state-probe/probe-1793742809276`确认heroAttic坏JSON或武阁star字符串1暖冷5810仍发8001001物品50个、状态2，坏原文保持；日志`achieve-attic-state-preflight01.log`。后续复用已有武阁原配置/seed/成长校验，补真实来源和保存保护，未在本批改变武阁规则。

旧hero战法列表`achieve-dice-state-old-hero-tactics-native01.log`正常5组/真正冷1组通过，目录`achieve-hero-tactics-state/optimization-1793742986389`，页面/资源/派发错误0。新5101完整云游骰子/拂云飞双物品原弹窗，以及真正冷第二轮2/2、25%地图和重复领奖/未完成轮次拒绝截图均已实看正常。文档/资源956项0失败，完整结果后追加。

## 最终完整验证

完整`achieve-dice-state-full01.log`8341/0、零跳过/取消（507819.0577ms），自启动后src/tests保持。相关2779/0，新来源5/真正冷1、当前自然日原玩法4/冷1、旧hero列表5/冷1均通过。下一批武阁125草案旧版3通过/122失败（3214.435ms），`achieve-attic-state-baseline01.log`，不计本批全量。发布及合并复验后追加。

交付前文档/资源960项0失败，分支发布后合并复验。

实施分支174672d已发布，主线合并3f43252且src/tests/tools树一致；合并后相同扩大相关2779/0（90705.6669ms），`achieve-dice-state-merged01.log`。完整8341/0适用于同一业务与测试树，文档/资源960项0失败；发布主线并核对远端后接续武阁来源，持续目标active。
