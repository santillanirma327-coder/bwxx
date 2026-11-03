# 成就皇陵进度来源保护（2026-11-04）

负责人Codex，基线1e34ec3，分支`codex/achieve-adventure-state-20261104`，业务de9bb9f。正式9000/9001、玩家数据、系统/游戏时钟及备份不动；后台共享affinity3/Idle两逻辑核心，浏览器串行。

## 独立复现与实现

四份SQLite `achieve-adventure-probe/probe-1793728448134`确认adv坏JSON及负layer/字符串bestLayer在暖/冷3601仍发200元宝。另四份`achieve-adventure-enter-probe/probe-1793729315015`确认皇陵原模块登录会先把坏历史覆为当前轮layer3或默认layer1，旧资格仍可领奖。

新增`adventureProgressValidation.ts`，在玩家自有Repo检查实际SQL/pending并安装保存守卫。仅约束本批消费的layer/bestLayer：字段存在时必须为正安全整数，缺失旧字段仍走原level1默认，metadata和其他皇陵玩法字段保留。共享getAdvSave在任何默认归一化前验证；成就真实刷新及创建预览前都先验证皇陵来源，不能让缓存或只读默认遮蔽坏SQL。

原两天周期、最高层回退七层、战斗/事件/商人及原奖励不变。损坏来源不触发默认、网格重建或跨期重置，领奖/附带事务/后台/断线/顶号不能覆盖坏原文；修复后保留pending精确重试。

## 自动与原生验证

- 下一批预审时94专项对前批运行时ca16ef3为1通过/93失败（2019.6571ms），`achieve-adventure-baseline01.log`；实施基线1e34ec3运行时与此一致。
- 94项覆盖坏JSON/null/数组、零/负/小数/字符串/null/超安全整数层数，暖SQL/冷SQL/pending、12501/12503、五类保存、登录先后、原helper/独立Repo/来源事务、精确修复拒重和旧字段默认。
- 成就全链、皇陵原玩法、原客户端刷新、通用预览及Player/经济共1258/0（38172.4155ms），`achieve-adventure-focused01.log`。完整及合并结果收齐后追加。

从server运行`node tools/runOptimizationAcceptance.cjs --achieve-adventure-state`，独立20660/20661、新SQLite及客户端目录。`achieve-adventure-native01.log`正常5/真正冷1通过，页面/资源/原协议派发错误均0，目录`achieve-adventure-state/optimization-1793730020571`。

101与3601原按钮真实鼠标拒绝暖坏来源，原397行面板零进度；真实第二客户端顶号、26秒后台、设置事务和真实断线12秒离线均保留损坏原文，修复注入行后pending精确保存。原按钮完整发500/200元宝，合计700元宝且铜钱0，原皇陵网格/最高层/周期/metadata及强化装备、付费记录精确保留，重复拒绝、正常重登不变。

实际停服同库重启，冷坏来源仍保留，修复后恢复两项已领和完整原奖励，不再发奖。已实际查看皇陵原200元宝弹窗、冷坏来源零进度及冷修复截图。旧副本来源及奖励边界原生正在复验，结果另记。

## 下一批预审

四份独立SQLite `achieve-arena-probe/probe-1793730208039`确认arena坏JSON及字符串point/负total_count在暖/冷1501仍发100元宝和100000铜钱。下一批单独验证擂台积分/参赛来源最小边界，现有赛季与真实排名规则保持，本批不预称已处理。

原始SQLite、日志、协议及截图只保留于忽略目录`server/data/runtime-verification`。持续目标active，用户叫停前继续。

## 旧原生回归与下批旧版对照

旧副本来源`achieve-adventure-old-dungeon-native01.log`正常5/真正冷1通过，目录`achieve-dungeon-state/optimization-1793730170798`；旧奖励边界`achieve-adventure-old-bounds-native01.log`正常5/真正冷1通过，目录`achieve-reward-bounds/optimization-1793730388570`。

擂台下一批88专项已在忽略目录准备，对当前de9bb9f为1通过/87失败（1168.7392ms），`achieve-arena-baseline01.log`；没有改动当前完整测试文件集合或运行时。文档/资源883项0失败。

## 完整复验

业务de9bb9f：node --test --test-concurrency=1 tests/*.test.ts 为7306/0、0跳过/取消（460048.0831ms），achieve-adventure-full01.log；启动后运行时/测试/工具未再修改。主线合并结果随后追加。


## 主线交付

业务de9bb9f、文档53dd5fa已发布实施分支，主线合并99b081a且运行时/测试/工具树一致；合并后1258/0（32893.0483ms），achieve-adventure-merged01.log，最终文档/资源886项0失败。追加记录后发布主线并核对远端。
