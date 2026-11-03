# 成就擂台积分及参赛来源保护（2026-11-04）

负责人Codex，基线906b890，分支`codex/achieve-arena-state-20261104`，业务c8ffd64。正式9000/9001、玩家数据、系统/游戏时钟及备份不动；后台共享affinity3/Idle两逻辑核心，浏览器串行。

## 独立复现与实现

四份真实SQLite `achieve-arena-probe/probe-1793730208039`确认arena坏JSON，以及字符串point/负total_count，在暖/冷1501仍发100元宝和100000铜钱。成就旧资格和正常缓存遮蔽损坏来源。

新增`arenaProgressValidation.ts`，使用玩家自有Repo检查实际SQL/pending并安装保存守卫。仅约束成就实际读取的point及total_count，字段存在时必须为非负安全整数；允许零积分、缺失旧字段和未知metadata。getArenaSave在默认/周日迁移之前验证；成就真实刷新及创建预览之前都先验证来源。

原赛季、周挑战计数、真实对手、排名及领取规则保持。坏来源查询返回原397行零进度，积分/排名领奖拒绝并回滚，后台/断线/顶号或附带事务不能覆盖原文；修复原行后精确重试。全服其他角色的排名来源审查不在本批验证范围。

## 自动及原生验证

- 88专项对前批运行时de9bb9f为1通过/87失败（1168.7392ms），`achieve-arena-baseline01.log`；实施基线906b890运行时与其一致。
- 覆盖坏JSON/null/数组、积分及参赛计数的负数/字符串/小数/null/超安全整数，暖SQL/冷SQL/pending、查询/领奖、五类保存、独立Repo、原getter、积分/排名原奖修复拒重和零积分旧字段兼容。
- 全部成就、原擂台、客户端、玩法来源、预览及Player/经济共1388/0（41355.9136ms），`achieve-arena-focused01.log`。完整7394/0，零跳过/取消（475259.195ms），`achieve-arena-full01.log`；合并结果后追加。

从server运行`node tools/runOptimizationAcceptance.cjs --achieve-arena-state`，独立20670/20671、新SQLite及客户端覆盖目录。`achieve-arena-native01.log`正常5/真正冷1通过，页面/资源/原协议派发错误均0，目录`achieve-arena-state/optimization-1793730846272`。

101/1501/2501三种原按钮真实鼠标拒绝暖坏来源，原面板零进度；真实第二客户端顶号、26秒后台、设置事务、断线后12秒离线都保留原文。修复注入行后pending精确保存，再由原按钮完整发500+100+100元宝和两笔100000铜钱，合计700元宝/200000铜钱，积分/参赛记录、原装备、付费记录及metadata精确保留；三项重复拒绝、正常重登不变。

实际停服同库重启，冷坏来源保持，修复后恢复三个原已领及全奖余额，重复不发奖。已实看原100元宝/10万铜钱弹窗、冷坏来源零进度和冷修复截图。原擂台玩法及旧奖励边界回归另记。

## 下一批独立预审

四份真实SQLite `achieve-hero-probe/probe-1793731018904`确认hero坏JSON和字符串lev在暖/冷401仍发50000铜钱；冷坏JSON还被覆盖为空武将记录。下一批验证武将来源最小必要边界，并核验旧档及大阵容兼容，本批不预称已处理。

原始SQLite、日志、协议及截图只保留于忽略目录`server/data/runtime-verification`。持续目标active，用户叫停前继续。

## 旧原生回归

`node tools/runOptimizationAcceptance.cjs --arena`正常及真正同库冷恢复均通过，页面/资源错误0；`achieve-arena-old-gameplay-native01.log`，目录`arena-rank/optimization-1793731057610`。原擂台对手/真实挑战、战报重播、统计及移动端布局通过，已实看真正冷恢复统计截图。

旧成就奖励边界`achieve-arena-old-bounds-native01.log`正常5/真正冷1通过，目录`achieve-reward-bounds/optimization-1793731280692`。文档/资源894项0失败。
## 合并交付

实施分支034de89已发布，主线合并c1de898，server/src、tests及tools树与实施分支一致。合并后相同相关命令1388/0（36470.3425ms），`achieve-arena-merged01.log`；完整7394/0适用于同一运行时代码。最终文档/资源894项0失败。发布主线后核对远端引用；接着执行武将来源批，持续目标保持active。
