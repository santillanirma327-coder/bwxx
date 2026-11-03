# 成就副本进度来源保护（2026-11-04）

负责人Codex，基线43bae9a，分支`codex/achieve-dungeon-state-20261104`，业务ca16ef3。正式9000/9001、玩家数据、系统/游戏时钟及备份不动；后台共享affinity3/Idle两逻辑核心，浏览器串行。

## 独立复现与边界

四份真实SQLite `achieve-dungeon-probe/probe-1793727365707`确认：dungeon坏JSON在暖/冷3301、3401中仍发200元宝和50000铜钱；暖缓存遮蔽原文，冷请求覆盖为默认副本。此前两类来源保护并未覆盖此键。

新增`dungeonProgressValidation.ts`，只约束成就和旧试练迁移实际消费的his、通关count、独立trial.best及endlessAward；不扩展为全部副本字段schema。要求正规范历史编号、非负安全整数次数/最高层/旧首通层，缺少旧trial/endlessAward仍允许原迁移，未知metadata保留。成就刷新在任何默认副作用前独立检查SQL/pending，副本共享getter在默认/迁移/日界之前校验并安装玩家自有Repo保存守卫。

原公共协议包装器每次调用副本日界。坏来源拒绝后须保留原档并继续进入各协议自身的处理逻辑，让12501返回零进度、12503明确拒绝、心跳保持；不能在包装器先抛错导致客户端永久等待。原生首轮证实了这一入口依赖，已补异常隔离，最终结果另记。

第二轮正常流程通过、冷登录超时，进一步定位登录入口自己的提前日界，以及世界心跳的同一调用；两处也隔离日界异常。新增真实World.tick测试验证坏角色保留SQL/pending、健康角色照常保存，修复后原来源精确重试。

扩大回归发现通用预览继承readValidated会多读一次SQL并安装真实Repo守卫，破坏排行榜已有批量查询约束。预览改为仅校验自身独立快照；成就生成预览前明确验证真实成就及全部已保护来源，缓存不能遮蔽坏SQL。新增预览隔离验证，原排行榜单次批量、动态新模块可见性及大旧档投影保持。

副本延迟面板推送也须捕获来源异常并记录日志，避免8秒后异常逃逸；新增真实扫荡、注入坏SQL及模拟计时器验证。原成就日常次数测试的负count夹具改为合法零次，坏count整笔拒绝由新专项覆盖；退出测试会话后不再让延迟推送访问已关闭DB。

## 自动与原生验证

初始139专项对旧43bae9a为2通过/137失败（1582.125ms），`achieve-dungeon-baseline02.log`。新增计时器用例后140/0（1937.9145ms），`achieve-dungeon-special02.log`；覆盖暖SQL/冷SQL/pending、查询/领奖、五类保存、登录次序、独立Repo、来源事务回滚、精确修复拒重、旧档迁移及两种塔分离。

初次相关回归发现负count旧夹具和延迟回调异常，随后修复；第二次只有新增夹具缺少invalidateRank，补齐实际依赖后再次运行。尚未收齐的完整、扩大相关及原生结果不计通过。

`node tools/runOptimizationAcceptance.cjs --achieve-dungeon-state`使用独立20650/20651及新SQLite/客户端目录。验收涵盖101/3301/3401三种原按钮真实鼠标、暖坏来源、真实顶号/26秒后台/设置事务/断线12秒离线、精确修复/完整原奖/拒重、正常重登和真正停服同库重启。

第三轮`achieve-dungeon-native03.log`正常5/真正冷1通过，页面/资源/派发错误均0，目录`achieve-dungeon-state/optimization-1793728783331`。原三笔完整奖励合计900元宝/100000铜钱，原副本历史、独立试练、强化装备、付费记录与metadata保持；已实际查看完整200元宝/50000铜钱、冷坏来源零进度及冷修复截图。

相关成就/Player/经济/预览/排行榜/试练1155/0（48698.9927ms），`achieve-dungeon-focused05.log`；补真实心跳及预览、排行榜169/0（4484.7612ms），`achieve-dungeon-special03.log`。最终新增141项副本专项及1项预览验证。最终扩大、完整与旧套件结果收齐后追加。

## 下一批预审

四份独立SQLite `achieve-adventure-probe/probe-1793728448134`确认adv坏JSON及负layer/字符串bestLayer在暖/冷3601中仍发200元宝。下一批单独验证皇陵来源边界，本批不预称已处理。

原始SQLite、日志、协议及截图只保留于忽略目录`server/data/runtime-verification`。持续目标active，用户叫停前继续。

## 扩大及旧套件结果

最终扩大412/0（131583.6941ms），`achieve-dungeon-focused06.log`，包括普通/困难塔、实际试练波次、四国/九州、VIP/限时礼包、Player/经济后台和全部预览/排行榜；原批量读取及合法大存档投影通过。

旧武将获取来源原生`achieve-dungeon-old-source-native01.log`正常5/真正冷1通过，目录`achieve-acquisition-state/optimization-1793728927323`；旧奖励边界`achieve-dungeon-old-bounds-native01.log`正常5/真正冷1通过，目录`achieve-reward-bounds/optimization-1793729135968`。

完整首轮7211通过/1失败、0跳过（542219.2144ms），achieve-dungeon-full01.log；唯一失败为旧独立battle.test.ts夹具缺少readValidated，未作生产兼容绕过。补夹具30fc2b5后原战斗文件1/0（12435.0164ms），`achieve-dungeon-battle-fixture01.log`。最终完整重跑结果另记。

皇陵下一批94专项已在忽略目录独立准备，当前运行时ca16ef3为1通过/93失败（2019.6571ms），`achieve-adventure-baseline01.log`，未修改皇陵运行时或当前完整测试的文件集合。
原生排行榜`achieve-dungeon-rank-native01.log`正常3/真正冷3通过，目录`rank-query/optimization-1793729267207`。实际15001、原主榜按钮/头像鼠标和12064资料、同队真实战力及真正冷重启均通过，额外验证了本批只读预览调整。

皇陵原模块登录也已另用四份SQLite `achieve-adventure-enter-probe/probe-1793729315015`确认：暖坏JSON/坏层字段被覆为当前轮layer3，冷坏JSON覆为layer1，旧资格仍发200元宝；后续须同时保护皇陵helper及成就真实来源读取。

## 最终完整复验

业务ca16ef3、夹具30fc2b5：node --test --test-concurrency=1 tests/*.test.ts 为7212/0、0跳过/取消（405570.6365ms），achieve-dungeon-full02.log；启动后运行时/测试/工具未再修改。文档/资源875项0失败，主线交付结果随后追加。


## 主线交付

业务ca16ef3、夹具30fc2b5、文档caab33f已发布实施分支；主线合并69edce1，运行时/测试/工具树一致，合并后1156/0（39231.4651ms），achieve-dungeon-merged01.log；最终文档/资源878项0失败。追加本记录后发布主线并核对远端。
